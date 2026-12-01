import '@xterm/xterm/css/xterm.css';
import './style.css';
import { Device } from './engine/device';
import { Session } from './engine/session';
import { CliTerminal } from './ui/terminal';

interface Slot {
  id: string;
  label: string;
  model: string;
  session: Session;
  term?: CliTerminal;
  pane?: HTMLElement;
}

const slots: Slot[] = [
  { id: 'Router0', label: 'Router0', model: 'Cisco 2911', session: new Session(Device.router()) },
  { id: 'Switch0', label: 'Switch0', model: 'Cisco 2960', session: new Session(Device.switch()) },
];

const tabs = document.querySelector<HTMLElement>('#device-tabs')!;
const host = document.querySelector<HTMLElement>('#terminal-host')!;
const title = document.querySelector<HTMLElement>('#window-title')!;

function select(slot: Slot): void {
  for (const s of slots) {
    s.pane?.classList.toggle('hidden', s !== slot);
    tabs.querySelector(`[data-id="${s.id}"]`)?.setAttribute('aria-selected', String(s === slot));
  }
  title.textContent = slot.label;
  if (!slot.pane) {
    slot.pane = document.createElement('div');
    slot.pane.className = 'terminal-pane';
    host.append(slot.pane);
    slot.term = new CliTerminal(slot.pane, slot.session);
  }
  slot.term!.fit();
  slot.term!.focus();
}

for (const slot of slots) {
  const b = document.createElement('button');
  b.type = 'button';
  b.role = 'tab';
  b.dataset.id = slot.id;
  b.innerHTML = `<strong>${slot.label}</strong><span>${slot.model}</span>`;
  b.addEventListener('click', () => select(slot));
  tabs.append(b);
}

select(slots[0]);
