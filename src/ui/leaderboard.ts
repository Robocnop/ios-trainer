import { avatarUrl, type LeaderboardEntry } from '../cloud/api';
import { el } from './panel';

function identity(e: LeaderboardEntry): HTMLElement {
  const img = el('img', { class: 'avatar' });
  img.src = avatarUrl(e, 64);
  img.alt = '';
  img.width = 32;
  img.height = 32;
  img.loading = 'lazy';
  return el('div', { class: 'identity' }, img, el('strong', { text: e.name }));
}

export function renderLeaderboard(root: HTMLElement, entries: LeaderboardEntry[], meId: string | null): void {
  if (!entries.length) {
    root.replaceChildren(el('section', { class: 'card' }, el('p', { class: 'muted', text: 'Aucun score pour le moment.' })));
    return;
  }
  const rows = el('tbody');
  entries.forEach((e, i) => {
    rows.append(
      el(
        'tr',
        { class: e.id === meId ? 'me-row' : '' },
        el('td', { class: 'num', text: String(i + 1) }),
        el('td', {}, identity(e)),
        el('td', { class: 'num' }, el('strong', { text: String(e.points) })),
        el('td', { class: 'num', text: String(e.parfaitsSansPlan) }),
        el('td', { class: 'num', text: String(e.reussis) }),
      ),
    );
  });
  const head = el(
    'tr',
    {},
    ...['Rang', 'Joueur', 'Points', 'Parfaits sans plan', 'Réussis'].map((t, i) =>
      el('th', { class: i === 1 ? '' : 'num', text: t }),
    ),
  );
  root.replaceChildren(
    el(
      'section',
      { class: 'card' },
      el('div', { class: 'table-wrap' }, el('table', { class: 'admin-table' }, el('thead', {}, head), rows)),
    ),
  );
}
