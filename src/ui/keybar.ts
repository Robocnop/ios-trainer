import { el } from './panel';
import type { CliTerminal } from './terminal';

// Touches absentes des claviers de téléphone mais indispensables dans une CLI IOS.
const KEYS: [string, string, string][] = [
  ['Tab', '\t', 'Compléter (Tab)'],
  ['?', '?', 'Aide contextuelle'],
  ['↑', '\x1b[A', 'Commande précédente'],
  ['↓', '\x1b[B', 'Commande suivante'],
  ['←', '\x1b[D', 'Curseur à gauche'],
  ['→', '\x1b[C', 'Curseur à droite / accepter la suggestion'],
  ['Ctrl+Z', '\x1a', 'Retour en mode privilégié'],
  ['Ctrl+C', '\x03', 'Annuler la ligne'],
];

export function createKeybar(target: () => CliTerminal | undefined): HTMLElement {
  const bar = el('div', { class: 'keybar' });
  bar.setAttribute('role', 'toolbar');
  bar.setAttribute('aria-label', 'Touches de la console');
  for (const [label, data, title] of KEYS) {
    const b = el('button', { text: label });
    b.type = 'button';
    b.title = title;
    b.setAttribute('aria-label', title);
    b.addEventListener('pointerdown', (e) => e.preventDefault());
    b.addEventListener('click', () => target()?.press(data));
    bar.append(b);
  }
  return bar;
}
