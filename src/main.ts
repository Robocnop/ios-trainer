import '@xterm/xterm/css/xterm.css';
import './style.css';
import { Device } from './engine/device';
import { Session } from './engine/session';
import { Coach } from './learn/coach';
import { Progress, type Level } from './learn/progress';
import { renderDashboard } from './ui/dashboard';
import { ExercisesView } from './ui/exercises';
import { renderPanel } from './ui/panel';
import { CliTerminal } from './ui/terminal';

interface Slot {
  id: string;
  model: string;
  session: Session;
  term?: CliTerminal;
  pane?: HTMLElement;
}

type View = 'console' | 'exercises' | 'progress';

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
  { id: 'Router0', model: '2911', session: new Session(Device.router()) },
  { id: 'Switch0', model: '2960', session: new Session(Device.switch()) },
];
let active = slots[0];
let lastLine = '';
let view: View = 'console';

const $ = <T extends HTMLElement>(sel: string) => document.querySelector<T>(sel)!;
const tabs = $('#device-tabs');
const host = $('#terminal-host');
const panel = $('#panel');
const dashboard = $('#dashboard');
const levelInputs = [...document.querySelectorAll<HTMLInputElement>('input[name="level"]')];
const navButtons = [...document.querySelectorAll<HTMLButtonElement>('[data-view]')];
const exercises = new ExercisesView($('#ex-list'), $('#ex-work'), coach, progress);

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
  progress.level = level;
  for (const i of levelInputs) i.checked = i.value === level;
  for (const s of slots) s.term?.refresh();
  exercises.refreshTerminals();
  refreshPanel();
}

function setView(next: View): void {
  view = next;
  for (const b of navButtons) b.setAttribute('aria-current', String(b.dataset.view === next));
  for (const v of ['console', 'exercises', 'progress'] as View[]) $(`#view-${v}`).classList.toggle('hidden', v !== next);
  if (next === 'progress') renderDashboard(dashboard, progress);
  if (next === 'console') select(active);
  if (next === 'exercises') {
    exercises.renderList();
    exercises.focus();
  }
}

for (const slot of slots) {
  const b = document.createElement('button');
  b.type = 'button';
  b.setAttribute('role', 'tab');
  b.dataset.id = slot.id;
  b.innerHTML = `${slot.id} <small>${slot.model}</small>`;
  b.addEventListener('click', () => select(slot));
  tabs.append(b);
}
for (const i of levelInputs) i.addEventListener('change', () => setLevel(i.value as Level));
for (const b of navButtons) b.addEventListener('click', () => setView(b.dataset.view as View));

progress.onChange(() => {
  if (view === 'progress') renderDashboard(dashboard, progress);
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
    exercises.renderList();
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
  exercises.renderList();
  $('#io-status').textContent = 'Progression remise à zéro.';
});

setLevel(progress.level);
setView('console');
