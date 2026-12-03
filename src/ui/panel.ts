import type { Session } from '../engine/session';
import { displaySyntax, LEVEL_INFO, type Coach } from '../learn/coach';
import { MASTERED_BOX, type Status } from '../learn/progress';

export const STATUS_LABEL: Record<Status, string> = {
  nouveau: 'Jamais pratiquée',
  'en-cours': 'En cours',
  'a-revoir': 'À revoir',
  maitrise: 'Maîtrisée',
};

export function el<K extends keyof HTMLElementTagNameMap>(
  tag: K,
  props: { class?: string; text?: string } = {},
  ...children: (Node | string)[]
): HTMLElementTagNameMap[K] {
  const node = document.createElement(tag);
  if (props.class) node.className = props.class;
  if (props.text !== undefined) node.textContent = props.text;
  node.append(...children);
  return node;
}

/** Étiquette de source d'une commande : « hors cours » pour tous, la page du PDF seulement pour l'APM. */
export function courseRef(show: boolean, horsCours: boolean, source: string | null): HTMLElement[] {
  if (horsCours) return [el('span', { text: 'hors cours' })];
  return show && source ? [el('span', { text: `PDF ${source}` })] : [];
}

export function statusChip(status: Status): HTMLElement {
  return el('span', { class: `chip chip-${status}`, text: STATUS_LABEL[status] });
}

const SHORTCUTS: [string, string][] = [
  ['Entrée', 'démarrer la console / valider'],
  ['Tab', 'compléter un mot (si un seul choix possible)'],
  ['?', 'aide contextuelle (?, sh?, show ?)'],
  ['→', 'accepter la suggestion grise (mode Guidé)'],
  ['↑ ↓', 'historique (séparé EXEC / configuration)'],
  ['Ctrl+A / Ctrl+E', 'début / fin de ligne'],
  ['Ctrl+Z', 'retour en mode privilégié'],
  ['--More--', 'Espace : page suivante · Entrée : ligne suivante'],
];

function shortcuts(): HTMLElement {
  const dl = el('dl');
  for (const [k, v] of SHORTCUTS) dl.append(el('dt', { text: k }), el('dd', { text: v }));
  return el('div', {}, el('h2', { text: 'Raccourcis' }), dl);
}

export function renderPanel(root: HTMLElement, coach: Coach, session: Session, line: string): void {
  const level = coach.level;
  const head = el('div', { class: 'panel-level' }, el('h2', { text: `Mode ${LEVEL_INFO[level].label}` }));
  head.append(el('p', { class: 'muted', text: LEVEL_INFO[level].detail }));
  if (level !== 'guide') {
    root.replaceChildren(head, shortcuts());
    return;
  }
  const body = el('div', { class: 'panel-guide' }, el('h2', { text: 'Commandes possibles' }));
  if (!session.booted) {
    body.append(el('p', { class: 'muted', text: 'Appuie sur Entrée dans la console pour démarrer.' }));
  } else if (session.pending) {
    body.append(el('p', { class: 'muted', text: 'L’équipement attend une réponse à sa question.' }));
  } else if (coach.masteredOnly(session, line)) {
    body.append(el('p', { class: 'muted', text: 'Aide masquée : tu maîtrises déjà cette commande. Tape-la de mémoire.' }));
  } else {
    const list = el('ul', { class: 'candidates' });
    const ranked = coach.ranked(session, line).filter((s) => !coach.progress.helpHidden(s.cmd.id));
    for (const s of ranked.slice(0, 5)) {
      const p = coach.progress.get(s.cmd.id);
      const meta = el(
        'div',
        { class: 'meta' },
        statusChip(coach.progress.status(s.cmd.id)),
        el('span', { text: `maîtrise ${Math.min(p?.box ?? 0, MASTERED_BOX)}/${MASTERED_BOX}` }),
        ...courseRef(coach.progress.showCourseRefs, s.cmd.horsCours, s.cmd.source),
      );
      list.append(
        el(
          'li',
          {},
          el('code', { text: displaySyntax(s.cmd, s.negated) }),
          el('p', { text: s.cmd.description }),
          meta,
        ),
      );
    }
    if (!ranked.length) body.append(el('p', { class: 'muted', text: 'Aucune commande ne correspond à cette saisie.' }));
    else body.append(list);
    if (ranked.length > 5) body.append(el('p', { class: 'muted', text: `… et ${ranked.length - 5} autres.` }));
  }
  root.replaceChildren(head, body, shortcuts());
}
