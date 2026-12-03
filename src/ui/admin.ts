import { avatarUrl, displayName, type AdminUser, type GuestVisit } from '../cloud/api';
import { COMMANDS } from '../engine/data';
import { EXERCISES } from '../exercises/data';
import { LEVEL_INFO } from '../learn/coach';
import { Progress, type Status } from '../learn/progress';
import { renderDashboard } from './dashboard';
import { el, STATUS_LABEL } from './panel';

const dateFmt = new Intl.DateTimeFormat('fr-FR', { dateStyle: 'short', timeStyle: 'short' });

function relative(ts: number | null): string {
  if (!ts) return '—';
  const min = Math.round((Date.now() - ts) / 60000);
  if (min < 1) return 'à l’instant';
  if (min < 60) return `il y a ${min} min`;
  const h = Math.round(min / 60);
  if (h < 24) return `il y a ${h} h`;
  const d = Math.round(h / 24);
  return d < 30 ? `il y a ${d} j` : dateFmt.format(ts);
}

interface Summary {
  counts: Record<Status, number>;
  exercises: number;
  level: string;
}

function summarize(u: AdminUser): Summary {
  const p = Progress.fromData(u.progress);
  const counts: Record<Status, number> = { maitrise: 0, 'en-cours': 0, 'a-revoir': 0, nouveau: 0 };
  for (const c of COMMANDS) counts[p.status(c.id)]++;
  const exercises = EXERCISES.filter((e) => p.exerciseStatus(e.id) === 'reussi').length;
  return { counts, exercises, level: u.progress ? LEVEL_INFO[p.level].label : '—' };
}

function identity(u: AdminUser, size: number): HTMLElement {
  const img = el('img', { class: 'avatar' });
  img.src = avatarUrl(u, size * 2);
  img.alt = '';
  img.width = size;
  img.height = size;
  img.loading = 'lazy';
  return el(
    'div',
    { class: 'identity' },
    img,
    el(
      'div',
      {},
      el('strong', { text: displayName(u) }),
      el('span', { class: 'muted small', text: `@${u.username}${u.isAdmin ? ' · admin' : ''}` }),
    ),
  );
}

/** Résumé lisible d'un user-agent : navigateur et système. */
export function describeAgent(ua: string | null): string {
  if (!ua) return '—';
  const browser = /Edg\//.test(ua)
    ? 'Edge'
    : /OPR\//.test(ua)
      ? 'Opera'
      : /Firefox\//.test(ua)
        ? 'Firefox'
        : /Chrome\//.test(ua)
          ? 'Chrome'
          : /Safari\//.test(ua)
            ? 'Safari'
            : 'Autre';
  const os = /Android/.test(ua)
    ? 'Android'
    : /iPhone|iPad/.test(ua)
      ? 'iOS'
      : /Windows/.test(ua)
        ? 'Windows'
        : /Mac OS X/.test(ua)
          ? 'macOS'
          : /Linux/.test(ua)
            ? 'Linux'
            : '';
  return os ? `${browser} · ${os}` : browser;
}

function guestsCard(guests: GuestVisit[] | null): HTMLElement {
  const card = el('section', { class: 'card' }, el('h2', { text: 'Invités' }));
  if (!guests) {
    card.append(el('p', { class: 'muted', text: 'Journal des invités indisponible (le Worker n’est peut-être pas encore à jour).' }));
    return card;
  }
  if (!guests.length) {
    card.append(el('p', { class: 'muted', text: 'Aucune visite en invité pour l’instant.' }));
    return card;
  }
  const rows = el('tbody');
  for (const g of guests) {
    const agent = el('td', { text: describeAgent(g.userAgent) });
    if (g.userAgent) agent.title = g.userAgent;
    rows.append(
      el(
        'tr',
        {},
        el('td', { text: dateFmt.format(g.createdAt) }),
        el('td', { class: 'mono', text: g.ip }),
        el('td', { text: g.country ?? '—' }),
        agent,
      ),
    );
  }
  const head = el('tr', {}, ...['Date', 'Adresse IP', 'Pays', 'Navigateur'].map((t) => el('th', { text: t })));
  card.append(
    el('p', { class: 'muted small', text: `${guests.length} visite(s), les plus récentes en premier. Conservées 90 jours.` }),
    el('div', { class: 'table-wrap' }, el('table', { class: 'admin-table' }, el('thead', {}, head), rows)),
  );
  return card;
}

export function renderAdminList(
  root: HTMLElement,
  users: AdminUser[],
  guests: GuestVisit[] | null,
  onOpen: (u: AdminUser) => void,
): void {
  const total = users.length;
  const active7 = users.filter((u) => Date.now() - u.lastSeen < 7 * 86400000).length;
  const guests7 = guests ? String(guests.filter((g) => Date.now() - g.createdAt < 7 * 86400000).length) : '—';
  const stats = el(
    'div',
    { class: 'stat-grid' },
    ...[
      ['Utilisateurs', String(total)],
      ['Actifs sur 7 jours', String(active7)],
      ['Exercices réussis (total)', String(users.reduce((n, u) => n + summarize(u).exercises, 0))],
      ['Visites invité sur 7 jours', guests7],
    ].map(([label, value]) =>
      el('div', { class: 'stat' }, el('span', { class: 'stat-label', text: label }), el('span', { class: 'stat-value', text: value })),
    ),
  );

  const rows = el('tbody');
  for (const u of users) {
    const s = summarize(u);
    const tr = el(
      'tr',
      { class: 'clickable' },
      el('td', {}, identity(u, 32)),
      el('td', { class: 'mono small', text: u.id }),
      el('td', { text: relative(u.lastSeen) }),
      el('td', { text: s.level }),
      el('td', { class: 'num' }, el('span', { class: 'ok-text', text: String(s.counts.maitrise) })),
      el('td', { class: 'num', text: String(s.counts['en-cours']) }),
      el('td', { class: 'num' }, el('span', { class: 'warn-text', text: String(s.counts['a-revoir']) })),
      el('td', { class: 'num', text: `${s.exercises}/${EXERCISES.length}` }),
    );
    tr.tabIndex = 0;
    tr.addEventListener('click', () => onOpen(u));
    tr.addEventListener('keydown', (e) => {
      if (e.key === 'Enter') onOpen(u);
    });
    rows.append(tr);
  }
  const head = el(
    'tr',
    {},
    ...['Utilisateur', 'ID Discord', 'Dernière visite', 'Niveau', STATUS_LABEL.maitrise, STATUS_LABEL['en-cours'], STATUS_LABEL['a-revoir'], 'Exercices'].map(
      (t, i) => el('th', { class: i >= 4 ? 'num' : '', text: t }),
    ),
  );
  const table = el('table', { class: 'admin-table' }, el('thead', {}, head), rows);
  const card = el(
    'section',
    { class: 'card' },
    el('h2', { text: 'Utilisateurs' }),
    total ? el('div', { class: 'table-wrap' }, table) : el('p', { class: 'muted', text: 'Personne ne s’est encore connecté.' }),
  );
  root.replaceChildren(stats, card, guestsCard(guests));
}

export function renderAdminDetail(root: HTMLElement, u: AdminUser, onBack: () => void): void {
  const back = el('button', { class: 'btn', text: '← Tous les utilisateurs' });
  back.type = 'button';
  back.addEventListener('click', onBack);
  const header = el(
    'section',
    { class: 'card admin-user' },
    identity(u, 56),
    el(
      'dl',
      { class: 'facts' },
      el('dt', { text: 'ID Discord' }),
      el('dd', { class: 'mono', text: u.id }),
      el('dt', { text: 'Première connexion' }),
      el('dd', { text: dateFmt.format(u.createdAt) }),
      el('dt', { text: 'Dernière visite' }),
      el('dd', { text: relative(u.lastSeen) }),
      el('dt', { text: 'Progression enregistrée' }),
      el('dd', { text: u.updatedAt ? relative(u.updatedAt) : 'jamais' }),
    ),
  );
  const dash = el('div', { class: 'dashboard' });
  if (u.progress) renderDashboard(dash, Progress.fromData(u.progress));
  else dash.append(el('p', { class: 'muted', text: 'Aucune progression enregistrée pour cet utilisateur.' }));
  root.replaceChildren(el('div', { class: 'actions' }, back), header, dash);
}
