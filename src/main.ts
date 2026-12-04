import '@xterm/xterm/css/xterm.css';
import './style.css';
import {
  api,
  AuthError,
  avatarUrl, defaultAvatarUrl,
  BannedError,
  displayName,
  ping,
  startGuest as openGuestSession,
  type AdminUser,
  type Ban,
  type GuestVisit,
  type LeaderboardEntry,
  type Me,
  type TargetType,
} from './cloud/api';
import { consumeRedirect, currentToken, loginUrl, logout } from './cloud/auth';
import { isConfigured } from './config';
import { Device } from './engine/device';
import { Session } from './engine/session';
import { Coach } from './learn/coach';
import { expiringStore, Progress, shouldAskApm, STORAGE_KEY, type Level } from './learn/progress';
import { renderAdminDetail, renderAdminList, type AdminActions } from './ui/admin';
import { renderDashboard } from './ui/dashboard';
import { ExamView } from './ui/exam';
import { ExercisesView } from './ui/exercises';
import { IpCalcView } from './ui/ipcalc';
import { renderLeaderboard } from './ui/leaderboard';
import { createKeybar } from './ui/keybar';
import { el, renderPanel } from './ui/panel';
import { CliTerminal } from './ui/terminal';

interface Slot {
  id: string;
  model: string;
  session: Session;
  term?: CliTerminal;
  pane?: HTMLElement;
}

type View = 'console' | 'exercises' | 'exam' | 'ip' | 'progress' | 'leaderboard' | 'admin';
const VIEWS: View[] = ['console', 'exercises', 'exam', 'ip', 'progress', 'leaderboard', 'admin'];
type SyncState = 'sync' | 'ok' | 'offline' | 'local' | 'guest' | 'merged';

const $ = <T extends HTMLElement>(sel: string) => document.querySelector<T>(sel)!;

function storage(): Storage | null {
  try {
    return window.localStorage;
  } catch {
    return null;
  }
}

// Créés au démarrage : en invité, la progression reste sur l'appareil 24 h puis est effacée.
const GUEST_TTL = 24 * 3600 * 1000;
const GUEST_PREFIX = 'ios-trainer:guest:';
let progress: Progress;
let coach: Coach;
let me: Me | null = null;
let guest = false;

const slots: Slot[] = [
  { id: 'Router0', model: '2911', session: new Session(Device.router()) },
  { id: 'Switch0', model: '2960', session: new Session(Device.switch()) },
];
let active = slots[0];
let lastLine = '';
let view: View = 'console';

const tabs = $('#device-tabs');
const host = $('#terminal-host');
const panel = $('#panel');
const dashboard = $('#dashboard');
const levelInputs = [...document.querySelectorAll<HTMLInputElement>('input[name="level"]')];
const navButtons = [...document.querySelectorAll<HTMLButtonElement>('[data-view]')];
let exercises: ExercisesView | null = null;
let exam: ExamView | null = null;
let ipcalc: IpCalcView | null = null;

/** Ouvre la calculatrice IP sur une saisie (bouton « Pourquoi ? » de la console). */
function openCalc(input: string): void {
  ipcalc?.openCalc(input);
  setView('ip');
}

const refreshPanel = () => renderPanel(panel, coach, active.session, lastLine, openCalc);

function select(slot: Slot): void {
  active = slot;
  for (const s of slots) {
    s.pane?.classList.toggle('hidden', s !== slot);
    tabs.querySelector(`[data-id="${s.id}"]`)?.setAttribute('aria-selected', String(s === slot));
  }
  $('#window-title').textContent = slot.id;
  if (!slot.pane) {
    slot.pane = document.createElement('div');
    slot.pane.className = 'terminal-pane';
    host.append(slot.pane);
    slot.term = new CliTerminal(
      slot.pane,
      slot.session,
      coach,
      (line) => {
        if (slot !== active) return;
        lastLine = line;
        refreshPanel();
      },
      () => slot === active && refreshPanel(),
    );
  }
  slot.term!.fit();
  slot.term!.refresh();
  slot.term!.focus();
  refreshPanel();
}

function setLevel(level: Level): void {
  if (progress.level !== level) progress.level = level;
  for (const i of levelInputs) i.checked = i.value === level;
  for (const s of slots) s.term?.refresh();
  exercises?.refreshTerminals();
  refreshPanel();
}

function setView(next: View): void {
  view = next;
  for (const b of navButtons) b.setAttribute('aria-current', String(b.dataset.view === next));
  for (const v of VIEWS) {
    $(`#view-${v}`).classList.toggle('hidden', v !== next);
  }
  if (next === 'progress') renderDashboard(dashboard, progress);
  if (next === 'console') select(active);
  if (next === 'exercises') {
    exercises!.renderList();
    exercises!.focus();
  }
  if (next === 'leaderboard') void loadLeaderboard();
  if (next === 'exam') exam!.focus();
  if (next === 'ip') ipcalc!.focus();
  if (next === 'admin') void loadAdmin();
  saveRoute();
}

/* ---------- Dernière page visitée (restaurée après un rafraîchissement) ---------- */

const ROUTE_KEY = 'ios-trainer:route';
let pendingAdmin = false;

/** Mémorise la page courante dans l'URL (#exercises/s-nat-internet) et sur l'appareil. */
function saveRoute(): void {
  const id = view === 'exercises' ? exercises?.currentId : null;
  const route = id ? `${view}/${id}` : view;
  history.replaceState(null, '', `${location.pathname}${location.search}#${route}`);
  try {
    storage()?.setItem(ROUTE_KEY, route);
  } catch {
    /* stockage indisponible : l'URL suffit */
  }
}

function restoreRoute(): void {
  let raw = location.hash.slice(1);
  if (!VIEWS.includes(raw.split('/')[0] as View)) {
    try {
      raw = storage()?.getItem(ROUTE_KEY) ?? '';
    } catch {
      raw = '';
    }
  }
  const [name, id] = raw.split('/') as [View, string | undefined];
  if (name === 'exercises') {
    setView('exercises');
    if (id) exercises!.openById(id);
    return;
  }
  if (name === 'ip') {
    if (id) ipcalc!.openCalc(decodeURIComponent(id));
    setView('ip');
    return;
  }
  // L'admin n'est accessible qu'une fois le compte vérifié par le serveur (voir connect()).
  pendingAdmin = name === 'admin';
  setView(name === 'progress' || name === 'exam' ? name : 'console');
}

/* ---------- Compte et synchronisation ---------- */

function renderUser(state: SyncState): void {
  const chip = $('#user-chip');
  const labels: Record<SyncState, string> = {
    sync: 'Synchronisation…',
    ok: 'Progression enregistrée',
    merged: 'Progression invité ajoutée à ton compte',
    offline: 'Hors ligne — enregistrée sur cet appareil',
    local: 'Mode local (sans compte)',
    guest: 'Invité — progression gardée 24 h',
  };
  const status = el('span', { class: `sync sync-${state}`, text: labels[state] });
  if (state === 'guest' && guestExpiry) {
    status.title = `Effacée le ${new Date(guestExpiry).toLocaleString('fr-FR', { dateStyle: 'short', timeStyle: 'short' })}`;
  }
  const apm = el('label', { class: 'apm-toggle' });
  const apmBox = el('input');
  apmBox.type = 'checkbox';
  apmBox.checked = progress.showCourseRefs;
  apmBox.addEventListener('change', () => (progress.apm = apmBox.checked));
  apm.append(apmBox, ' Je fais partie de l’APM');
  apm.title = 'Affiche les pages du cours PDF dans les exercices et les commandes';
  if (state === 'guest') {
    const login = el('button', { class: 'link', text: 'Se connecter avec Discord' });
    login.type = 'button';
    login.addEventListener('click', () => location.reload());
    chip.replaceChildren(status, apm, login);
    return;
  }
  if (!me) {
    chip.replaceChildren(status, apm);
    return;
  }
  const img = el('img', { class: 'avatar' });
  img.src = avatarUrl(me, 64);
  const fallback = defaultAvatarUrl(me.id);
  img.addEventListener('error', () => (img.src = fallback), { once: true });
  img.alt = '';
  img.width = 32;
  img.height = 32;
  const out = el('button', { class: 'link', text: 'Se déconnecter' });
  out.type = 'button';
  out.addEventListener('click', () => {
    logout();
    location.reload();
  });
  chip.replaceChildren(
    el('div', { class: 'identity' }, img, el('div', {}, el('strong', { text: displayName(me) }), status)),
    apm,
    out,
  );
}

let applyingRemote = false;
let pushTimer: number | undefined;

async function pushNow(): Promise<void> {
  window.clearTimeout(pushTimer);
  pushTimer = undefined;
  try {
    await api.putProgress(progress.data);
    renderUser('ok');
  } catch (e) {
    if (e instanceof BannedError) return endSession(BANNED_MESSAGE);
    if (e instanceof AuthError) return expireSession();
    renderUser('offline');
  }
}

function schedulePush(): void {
  if (applyingRemote || !me || guest) return;
  window.clearTimeout(pushTimer);
  pushTimer = window.setTimeout(() => void pushNow(), 1500);
}

function expireSession(): void {
  logout();
  showLogin('Ta session Discord a expiré : reconnecte-toi.');
}

/* ---------- Modération : ping, expulsion, messages système ---------- */

const PING_INTERVAL = 15000;
const FLASH_KEY = 'ios-trainer:flash';
const BANNED_MESSAGE = 'Accès refusé : ton adresse IP a été bannie par un administrateur.';
const KICKED_MESSAGE = 'Tu as été déconnecté par un administrateur.';
let pingCursor: number | null = null;
let pingTimer: number | undefined;

/** Ferme la session (expulsion ou bannissement) et revient à la page de connexion avec un message. */
function endSession(message: string): void {
  window.clearInterval(pingTimer);
  if (!guest) logout();
  try {
    sessionStorage.setItem(FLASH_KEY, message);
  } catch {
    /* stockage indisponible : le message ne sera pas affiché */
  }
  location.reload();
}

function showSystemMessage(text: string): void {
  const ok = el('button', { class: 'btn btn-primary', text: 'OK' });
  ok.type = 'button';
  const dialog = el(
    'dialog',
    { class: 'system-message' },
    el('h2', { text: 'Message de l’administrateur' }),
    el('p', { text }),
    el('div', { class: 'actions' }, ok),
  );
  ok.addEventListener('click', () => dialog.close());
  dialog.addEventListener('close', () => dialog.remove());
  document.body.append(dialog);
  dialog.showModal();
}

/** Demande une seule fois si la personne fait partie de l'APM ; Échap la repousse à la prochaine connexion. */
function askApm(): void {
  const yes = el('button', { class: 'btn btn-primary', text: 'Oui, je suis à l’APM' });
  const no = el('button', { class: 'btn', text: 'Non' });
  yes.type = no.type = 'button';
  const dialog = el(
    'dialog',
    { class: 'system-message' },
    el('h2', { text: 'Fais-tu partie de l’APM ?' }),
    el('p', { text: 'Si oui, les exercices indiquent la page du cours PDF où trouver chaque notion. Tu pourras changer ce choix plus tard.' }),
    el('div', { class: 'actions' }, no, yes),
  );
  dialog.setAttribute('aria-labelledby', 'apm-title');
  dialog.querySelector('h2')!.id = 'apm-title';
  const answer = (value: boolean) => {
    progress.apm = value;
    dialog.close();
  };
  yes.addEventListener('click', () => answer(true));
  no.addEventListener('click', () => answer(false));
  dialog.addEventListener('close', () => dialog.remove());
  document.body.append(dialog);
  dialog.showModal();
  yes.focus();
}

async function heartbeat(): Promise<void> {
  try {
    const r = await ping(pingCursor);
    if (!r) return;
    pingCursor = r.cursor;
    for (const c of r.commands) {
      if (c.kind === 'kick') return endSession(KICKED_MESSAGE);
      if (c.kind === 'message' && c.text) showSystemMessage(c.text);
    }
  } catch (e) {
    if (e instanceof BannedError) return endSession(BANNED_MESSAGE);
    if (e instanceof AuthError && !guest) return expireSession();
  }
}

function startHeartbeat(): void {
  if (pingTimer !== undefined) return;
  void heartbeat();
  pingTimer = window.setInterval(() => void heartbeat(), PING_INTERVAL);
  document.addEventListener('visibilitychange', () => {
    if (document.visibilityState === 'visible') void heartbeat();
  });
}

const guestStore = () => {
  const store = storage();
  return store ? expiringStore(store, GUEST_PREFIX, GUEST_TTL) : null;
};

/**
 * Ajoute au compte la progression invité encore valide sur cet appareil. Elle n'est effacée
 * qu'une fois le compte enregistré sur le serveur : un échec réseau la refusionnera au prochain essai.
 */
function mergeGuestProgress(): boolean {
  try {
    const raw = guestStore()?.getItem(STORAGE_KEY);
    if (!raw) return false;
    applyingRemote = true;
    try {
      progress.merge(JSON.parse(raw));
    } finally {
      applyingRemote = false;
    }
    setLevel(progress.level);
    exercises?.renderList();
    if (view === 'progress') renderDashboard(dashboard, progress);
    return true;
  } catch {
    return false;
  }
}

async function connect(): Promise<void> {
  renderUser('sync');
  try {
    me = await api.me();
    $('#nav-admin').classList.toggle('hidden', !me.isAdmin);
    if (pendingAdmin && me.isAdmin && view === 'console') setView('admin');
    pendingAdmin = false;
    const remote = await api.getProgress();
    if (remote.data) {
      applyingRemote = true;
      try {
        progress.replace(remote.data);
      } finally {
        applyingRemote = false;
      }
      setLevel(progress.level);
      exercises?.renderList();
      if (view === 'progress') renderDashboard(dashboard, progress);
    }
    const merged = mergeGuestProgress();
    if (merged || !remote.data) await api.putProgress(progress.data);
    if (merged) guestStore()?.removeItem(STORAGE_KEY);
    renderUser(merged ? 'merged' : 'ok');
    startHeartbeat();
    if (shouldAskApm(progress.data, guest)) askApm();
  } catch (e) {
    if (e instanceof BannedError) return endSession(BANNED_MESSAGE);
    if (e instanceof AuthError) return expireSession();
    renderUser('offline');
  }
}

/* ---------- Classement ---------- */

let leaderboardEntries: LeaderboardEntry[] = [];

async function loadLeaderboard(): Promise<void> {
  const body = $('#leaderboard-body');
  const status = $('#leaderboard-status');
  if (!me) {
    status.textContent = 'Connecte-toi avec Discord pour apparaître au classement.';
    body.replaceChildren();
    return;
  }
  status.textContent = 'Chargement…';
  try {
    if (pushTimer !== undefined) await pushNow();
    leaderboardEntries = (await api.leaderboard()).entries;
    status.textContent = `Mis à jour à ${new Date().toLocaleTimeString('fr-FR')}.`;
    renderLeaderboard(body, leaderboardEntries, me.id);
  } catch (e) {
    if (e instanceof BannedError) return endSession(BANNED_MESSAGE);
    if (e instanceof AuthError) return expireSession();
    status.textContent = 'Impossible de charger le classement (serveur injoignable).';
    body.replaceChildren();
  }
}

/* ---------- Administration ---------- */

let adminUsers: AdminUser[] = [];
let adminGuests: GuestVisit[] | null = null;
let adminBans: Ban[] | null = null;

async function loadAdmin(): Promise<void> {
  const body = $('#admin-body');
  const status = $('#admin-status');
  status.textContent = 'Chargement…';
  try {
    const optional = (e: unknown) => {
      if (e instanceof AuthError) throw e;
      return null;
    };
    const [users, guests, bans] = await Promise.all([
      api.adminUsers(),
      api.adminGuests().catch(optional),
      api.adminBans().catch(optional),
    ]);
    adminUsers = users.users;
    adminGuests = guests?.guests ?? null;
    adminBans = bans?.bans ?? null;
    status.textContent = `Mis à jour à ${new Date().toLocaleTimeString('fr-FR')}.`;
    showAdminList();
  } catch (e) {
    if (e instanceof AuthError) return expireSession();
    status.textContent = 'Impossible de charger les utilisateurs (serveur injoignable ou accès refusé).';
    body.replaceChildren();
  }
}

/** Exécute une action admin puis affiche le résultat dans la ligne d'état. */
async function adminAction(label: string, run: () => Promise<unknown>, reload = false): Promise<void> {
  const status = $('#admin-status');
  try {
    await run();
    status.textContent = `${label} (${new Date().toLocaleTimeString('fr-FR')}).`;
    if (reload) await loadAdmin();
  } catch (e) {
    if (e instanceof AuthError) return expireSession();
    status.textContent = `Échec : ${label.toLowerCase()} impossible (serveur injoignable ou Worker pas à jour).`;
  }
}

const adminActions: AdminActions = {
  kick(type: TargetType, id: string | number, name: string) {
    if (!confirm(`Expulser ${name} ? Il sera renvoyé à la page de connexion dans les 15 secondes.`)) return;
    void adminAction(`Expulsion envoyée à ${name}`, () => api.kick(type, id));
  },
  message(type: TargetType, id: string | number, name: string) {
    const text = prompt(`Message système pour ${name} :`)?.trim();
    if (!text) return;
    void adminAction(`Message envoyé à ${name}`, () => api.message(type, id, text));
  },
  ban(ip: string) {
    const reason = prompt(`Bannir l’adresse IP ${ip} ?\nRaison (facultatif) :`);
    if (reason === null) return;
    void adminAction(`IP ${ip} bannie`, () => api.ban(ip, reason.trim()), true);
  },
  unban(ip: string) {
    if (!confirm(`Débannir l’adresse IP ${ip} ?`)) return;
    void adminAction(`IP ${ip} débannie`, () => api.unban(ip), true);
  },
};

function showAdminList(): void {
  renderAdminList($('#admin-body'), adminUsers, adminGuests, adminBans, adminActions, (u) =>
    renderAdminDetail($('#admin-body'), u, adminBans, adminActions, () => showAdminList()),
  );
}

/* ---------- Démarrage ---------- */

function showLogin(message = ''): void {
  $('#app').classList.add('hidden');
  $('#login').classList.remove('hidden');
  $('#login-message').textContent = message;
  const button = $<HTMLAnchorElement>('#login-button');
  if (!isConfigured()) {
    button.classList.add('disabled');
    button.removeAttribute('href');
    $('#login-message').textContent = 'La connexion Discord n’est pas encore configurée sur ce site.';
    return;
  }
  button.onclick = (e) => {
    e.preventDefault();
    location.href = loginUrl();
  };
}

async function startGuest(): Promise<void> {
  const button = $<HTMLButtonElement>('#guest-button');
  button.disabled = true;
  const result = await openGuestSession();
  button.disabled = false;
  if (result === 'banned') {
    $('#login-message').textContent = BANNED_MESSAGE;
    return;
  }
  startApp(true);
  renderUser('guest');
  startHeartbeat();
}

let guestExpiry: number | null = null;

function guestStorage(): ReturnType<typeof expiringStore> | null {
  const store = guestStore();
  try {
    guestExpiry = store?.expiresAt(STORAGE_KEY) ?? null;
  } catch {
    guestExpiry = null;
  }
  return store;
}

function startApp(asGuest = false): void {
  guest = asGuest;
  progress = new Progress(asGuest ? guestStorage() : storage());
  coach = new Coach(progress);
  $('#login').classList.add('hidden');
  $('#app').classList.remove('hidden');
  exercises = new ExercisesView($('#ex-list'), $('#ex-work'), coach, progress, saveRoute);
  exam = new ExamView($('#exam-root'), progress, () => (me ? displayName(me) : 'Invité / mode local'));
  ipcalc = new IpCalcView($('#ipcalc-root'), progress);
  // Un examen en cours est perdu au rechargement : le navigateur demande confirmation.
  window.addEventListener('beforeunload', (e) => {
    if (exam?.inProgress) e.preventDefault();
  });

  for (const slot of slots) {
    const b = document.createElement('button');
    b.type = 'button';
    b.setAttribute('role', 'tab');
    b.dataset.id = slot.id;
    b.innerHTML = `${slot.id} <small>${slot.model}</small>`;
    b.addEventListener('click', () => select(slot));
    tabs.append(b);
  }
  $('#console-keys').replaceWith(createKeybar(() => active.term));
  for (const i of levelInputs) i.addEventListener('change', () => setLevel(i.value as Level));
  for (const b of navButtons) b.addEventListener('click', () => setView(b.dataset.view as View));
  $('#leaderboard-refresh').addEventListener('click', () => void loadLeaderboard());
  $('#admin-refresh').addEventListener('click', () => void loadAdmin());

  let shownRefs = progress.showCourseRefs;
  progress.onChange(() => {
    if (progress.showCourseRefs !== shownRefs) {
      shownRefs = progress.showCourseRefs;
      exercises?.refreshCourseRefs();
      refreshPanel();
      const box = document.querySelector<HTMLInputElement>('.apm-toggle input');
      if (box) box.checked = shownRefs;
    }
    if (view === 'progress') renderDashboard(dashboard, progress);
    if (guest && guestExpiry === null) {
      guestExpiry = Date.now() + GUEST_TTL;
      renderUser('guest');
    }
    schedulePush();
  });

  $('#export').addEventListener('click', () => {
    const blob = new Blob([progress.exportJson()], { type: 'application/json' });
    const a = document.createElement('a');
    a.href = URL.createObjectURL(blob);
    a.download = `ios-trainer-progression-${new Date().toISOString().slice(0, 10)}.json`;
    a.click();
    URL.revokeObjectURL(a.href);
  });

  const importInput = $<HTMLInputElement>('#import-file');
  $('#import').addEventListener('click', () => importInput.click());
  importInput.addEventListener('change', async () => {
    const file = importInput.files?.[0];
    importInput.value = '';
    if (!file) return;
    const status = $('#io-status');
    try {
      progress.importJson(await file.text());
      setLevel(progress.level);
      exercises?.renderList();
      status.textContent = 'Progression importée.';
    } catch {
      status.textContent = 'Ce fichier n’est pas une progression IOS Trainer valide.';
    }
  });

  const resetBtn = $<HTMLButtonElement>('#reset');
  resetBtn.addEventListener('click', () => {
    if (resetBtn.dataset.confirm !== 'yes') {
      resetBtn.dataset.confirm = 'yes';
      resetBtn.textContent = 'Confirmer la remise à zéro';
      setTimeout(() => {
        resetBtn.dataset.confirm = '';
        resetBtn.textContent = 'Remettre à zéro';
      }, 4000);
      return;
    }
    resetBtn.dataset.confirm = '';
    resetBtn.textContent = 'Remettre à zéro';
    progress.reset();
    exercises?.renderList();
    $('#io-status').textContent = 'Progression remise à zéro.';
  });

  window.addEventListener('online', schedulePush);
  setLevel(progress.level);
  restoreRoute();
}

function boot(): void {
  $('#guest-button').addEventListener('click', () => void startGuest());
  const redirect = consumeRedirect();
  let flash = '';
  try {
    flash = sessionStorage.getItem(FLASH_KEY) ?? '';
    sessionStorage.removeItem(FLASH_KEY);
  } catch {
    /* stockage indisponible */
  }
  if (!isConfigured() && import.meta.env.DEV) {
    startApp();
    renderUser('local');
    return;
  }
  if (!currentToken()) {
    showLogin(flash || (redirect === 'denied' ? 'Connexion annulée ou refusée par Discord.' : ''));
    return;
  }
  startApp();
  void connect();
}

if ('serviceWorker' in navigator && import.meta.env.PROD) {
  window.addEventListener('load', () => {
    navigator.serviceWorker.register('./sw.js').catch(() => undefined);
  });
}

boot();
