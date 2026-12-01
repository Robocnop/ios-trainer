import '@xterm/xterm/css/xterm.css';
import './style.css';
import { Device } from './engine/device';
import { Session } from './engine/session';
import { Coach } from './learn/coach';
import { Progress, type Level } from './learn/progress';
import { renderDashboard } from './ui/dashboard';
import { renderPanel } from './ui/panel';
import { CliTerminal } from './ui/terminal';

interface Slot {
  id: string;
  model: string;
  session: Session;
  term?: CliTerminal;
  pane?: HTMLElement;
}

function storage(): Storage | null {
  try {
    return window.localStorage;
  } catch {
    return null;
  }
}

const progress = new Progress(storage());
const coach = new Coach(progress);

const slots: Slot[] = [
  { id: 'Router0', model: 'Cisco 2911', session: new Session(Device.router()) },
  { id: 'Switch0', model: 'Cisco 2960', session: new Session(Device.switch()) },
];
let active = slots[0];
let lastLine = '';

const $ = <T extends HTMLElement>(sel: string) => document.querySelector<T>(sel)!;
const tabs = $('#device-tabs');
const host = $('#terminal-host');
const title = $('#window-title');
const panel = $('#panel');
const dashboard = $('#dashboard');
const levelButtons = [...document.querySelectorAll<HTMLButtonElement>('[data-level]')];
const viewButtons = [...document.querySelectorAll<HTMLButtonElement>('[data-view]')];

const refreshPanel = () => renderPanel(panel, coach, active.session, lastLine);

function select(slot: Slot): void {
  active = slot;
  for (const s of slots) {
    s.pane?.classList.toggle('hidden', s !== slot);
    tabs.querySelector(`[data-id="${s.id}"]`)?.setAttribute('aria-selected', String(s === slot));
  }
  title.textContent = slot.id;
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
}

function setLevel(level: Level): void {
  progress.level = level;
  for (const b of levelButtons) b.setAttribute('aria-pressed', String(b.dataset.level === level));
  for (const s of slots) s.term?.refresh();
  refreshPanel();
  active.term?.focus();
}

function setView(view: string): void {
  for (const b of viewButtons) b.setAttribute('aria-selected', String(b.dataset.view === view));
  $('#view-console').classList.toggle('hidden', view !== 'console');
  $('#view-progress').classList.toggle('hidden', view !== 'progress');
  if (view === 'progress') renderDashboard(dashboard, progress);
  else select(active);
}

for (const slot of slots) {
  const b = document.createElement('button');
  b.type = 'button';
  b.setAttribute('role', 'tab');
  b.dataset.id = slot.id;
  b.innerHTML = `<strong>${slot.id}</strong><span>${slot.model}</span>`;
  b.addEventListener('click', () => select(slot));
  tabs.append(b);
}
for (const b of levelButtons) b.addEventListener('click', () => setLevel(b.dataset.level as Level));
for (const b of viewButtons) b.addEventListener('click', () => setView(b.dataset.view!));

progress.onChange(() => {
  if (!$('#view-progress').classList.contains('hidden')) renderDashboard(dashboard, progress);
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
  $('#io-status').textContent = 'Progression remise à zéro.';
});

setLevel(progress.level);
setView('console');
