import '@xterm/xterm/css/xterm.css';
import './style.css';
import { api, AuthError, avatarUrl, displayName, type AdminUser, type LeaderboardEntry, type Me } from './cloud/api';
import { consumeRedirect, currentToken, loginUrl, logout } from './cloud/auth';
import { isConfigured } from './config';
import { Device } from './engine/device';
import { Session } from './engine/session';
import { Coach } from './learn/coach';
import { Progress, type Level } from './learn/progress';
import { renderAdminDetail, renderAdminList } from './ui/admin';
import { renderDashboard } from './ui/dashboard';
import { ExercisesView } from './ui/exercises';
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

type View = 'console' | 'exercises' | 'progress' | 'leaderboard' | 'admin';
type SyncState = 'sync' | 'ok' | 'offline' | 'local';

const $ = <T extends HTMLElement>(sel: string) => document.querySelector<T>(sel)!;

function storage(): Storage | null {
  try {
    return window.localStorage;
  } catch {
    return null;
  }
}

const progress = new Progress(storage());
const coach = new Coach(progress);
let me: Me | null = null;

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

const refreshPanel = () => renderPanel(panel, coach, active.session, lastLine);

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
    slot.term = new CliTerminal(slot.pane, slot.session, coach, (line) => {
      if (slot !== active) return;
      lastLine = line;
      refreshPanel();
    });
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
  for (const v of ['console', 'exercises', 'progress', 'leaderboard', 'admin'] as View[]) {
    $(`#view-${v}`).classList.toggle('hidden', v !== next);
  }
  if (next === 'progress') renderDashboard(dashboard, progress);
  if (next === 'console') select(active);
  if (next === 'exercises') {
    exercises!.renderList();
    exercises!.focus();
  }
  if (next === 'leaderboard') void loadLeaderboard();
  if (next === 'admin') void loadAdmin();
}

/* ---------- Compte et synchronisation ---------- */

function renderUser(state: SyncState): void {
  const chip = $('#user-chip');
  const labels: Record<SyncState, string> = {
    sync: 'Synchronisation…',
    ok: 'Progression enregistrée',
    offline: 'Hors ligne — enregistrée sur cet appareil',
    local: 'Mode local (sans compte)',
  };
  const status = el('span', { class: `sync sync-${state}`, text: labels[state] });
  if (!me) {
    chip.replaceChildren(status);
    return;
  }
  const img = el('img', { class: 'avatar' });
  img.src = avatarUrl(me, 64);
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
    if (e instanceof AuthError) return expireSession();
    renderUser('offline');
  }
}

function schedulePush(): void {
  if (applyingRemote || !me) return;
  window.clearTimeout(pushTimer);
  pushTimer = window.setTimeout(() => void pushNow(), 1500);
}

function expireSession(): void {
  logout();
  showLogin('Ta session Discord a expiré : reconnecte-toi.');
}

async function connect(): Promise<void> {
  renderUser('sync');
  try {
    me = await api.me();
    $('#nav-admin').classList.toggle('hidden', !me.isAdmin);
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
    } else {
      await api.putProgress(progress.data);
    }
    renderUser('ok');
  } catch (e) {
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
    if (e instanceof AuthError) return expireSession();
    status.textContent = 'Impossible de charger le classement (serveur injoignable).';
    body.replaceChildren();
  }
}

/* ---------- Administration ---------- */

let adminUsers: AdminUser[] = [];

async function loadAdmin(): Promise<void> {
  const body = $('#admin-body');
  const status = $('#admin-status');
  status.textContent = 'Chargement…';
  try {
    adminUsers = (await api.adminUsers()).users;
    status.textContent = `Mis à jour à ${new Date().toLocaleTimeString('fr-FR')}.`;
    showAdminList();
  } catch (e) {
    if (e instanceof AuthError) return expireSession();
    status.textContent = 'Impossible de charger les utilisateurs (serveur injoignable ou accès refusé).';
    body.replaceChildren();
  }
}

function showAdminList(): void {
  renderAdminList($('#admin-body'), adminUsers, (u) =>
    renderAdminDetail($('#admin-body'), u, () => showAdminList()),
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
  button.addEventListener('click', (e) => {
    e.preventDefault();
    location.href = loginUrl();
  });
}

function startApp(): void {
  $('#login').classList.add('hidden');
  $('#app').classList.remove('hidden');
  exercises = new ExercisesView($('#ex-list'), $('#ex-work'), coach, progress);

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

  progress.onChange(() => {
    if (view === 'progress') renderDashboard(dashboard, progress);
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
  setView('console');
}

function boot(): void {
  const redirect = consumeRedirect();
  if (!isConfigured() && import.meta.env.DEV) {
    startApp();
    renderUser('local');
    return;
  }
  if (!currentToken()) {
    showLogin(redirect === 'denied' ? 'Connexion annulée ou refusée par Discord.' : '');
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
