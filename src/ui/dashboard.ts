import { COMMANDS, THEMES } from '../engine/data';
import { EXERCISES, TYPE_INFO } from '../exercises/data';
import { QTYPES } from '../ipcalc/questions';
import { commandLabel } from '../learn/coach';
import { MASTERED_BOX, type Progress, type Status } from '../learn/progress';
import { el, STATUS_LABEL, statusChip } from './panel';

const ORDER: Status[] = ['maitrise', 'en-cours', 'a-revoir', 'nouveau'];

function bar(counts: Record<Status, number>, total: number): HTMLElement {
  const b = el('div', { class: 'bar' });
  for (const s of ORDER) {
    if (!counts[s]) continue;
    const seg = el('span', { class: `seg seg-${s}` });
    seg.style.width = `${(counts[s] / total) * 100}%`;
    seg.title = `${STATUS_LABEL[s]} : ${counts[s]}`;
    b.append(seg);
  }
  return b;
}

function countBy(progress: Progress, ids: string[]): Record<Status, number> {
  const c: Record<Status, number> = { maitrise: 0, 'en-cours': 0, 'a-revoir': 0, nouveau: 0 };
  for (const id of ids) c[progress.status(id)]++;
  return c;
}

function legend(counts: Record<Status, number>): HTMLElement {
  const l = el('div', { class: 'legend' });
  for (const s of ORDER) l.append(el('span', { class: `dot dot-${s}`, text: `${STATUS_LABEL[s]} : ${counts[s]}` }));
  return l;
}

export function renderDashboard(root: HTMLElement, progress: Progress): void {
  const open = new Set(
    [...root.querySelectorAll<HTMLDetailsElement>('details[data-theme]')].filter((d) => d.open).map((d) => d.dataset.theme),
  );
  const all = COMMANDS.map((c) => c.id);
  const totals = countBy(progress, all);
  const summary = el(
    'section',
    { class: 'card' },
    el('h2', { text: 'Vue d’ensemble' }),
    bar(totals, all.length),
    legend(totals),
    el('p', {
      class: 'muted',
      text: `Une commande devient « maîtrisée » après ${MASTERED_BOX} réussites sans Tab ni ? (mode Entraînement ou Examen), espacées dans le temps. Elle repasse « à revoir » après une erreur ou quand sa date de révision arrive.`,
    }),
  );

  const exGrid = el('div', { class: 'stat-grid' });
  for (const [type, info] of Object.entries(TYPE_INFO)) {
    const items = EXERCISES.filter((e) => e.type === type);
    const ok = items.filter((e) => progress.exerciseStatus(e.id) === 'reussi').length;
    const ko = items.filter((e) => progress.exerciseStatus(e.id) === 'echoue').length;
    exGrid.append(
      el(
        'div',
        { class: 'stat' },
        el('span', { class: 'stat-label', text: info.label }),
        el('span', { class: 'stat-value', text: `${ok}/${items.length}` }),
        el('span', { class: 'muted small', text: ko ? `${ko} à refaire` : 'réussis' }),
      ),
    );
  }
  const exCard = el('section', { class: 'card' }, el('h2', { text: 'Exercices' }), exGrid);

  const ipIds = QTYPES.map((t) => `ip:${t.id}`);
  const ipCounts = countBy(progress, ipIds);
  const ipRows = el('div', { class: 'stat-grid' });
  for (const t of QTYPES) {
    const p = progress.get(`ip:${t.id}`);
    ipRows.append(
      el(
        'div',
        { class: 'stat' },
        el('span', { class: 'stat-label', text: t.label }),
        statusChip(progress.status(`ip:${t.id}`)),
        el('span', { class: 'muted small', text: p ? `${p.ok + p.helped} réussies · ${p.errors} erreurs` : 'jamais fait' }),
      ),
    );
  }
  const best = progress.bestScore('ipcalc-serie');
  const ipCard = el(
    'section',
    { class: 'card' },
    el('h2', { text: 'Calcul IP' }),
    bar(ipCounts, ipIds.length),
    el('p', { class: 'muted small', text: `${ipCounts.maitrise}/${ipIds.length} types maîtrisés${best === undefined ? '' : ` · meilleure série complète : ${best}/100`}` }),
    ipRows,
  );

  const refs = progress.showCourseRefs;
  const themes = THEMES.map((t) => {
    const cmds = COMMANDS.filter((c) => c.theme === t.id);
    const counts = countBy(progress, cmds.map((c) => c.id));
    const rows = el('tbody');
    for (const c of cmds) {
      const p = progress.get(c.id);
      rows.append(
        el(
          'tr',
          {},
          el('td', {}, el('code', { text: commandLabel(c) })),
          el('td', { text: c.description }),
          ...(refs ? [el('td', { text: c.horsCours ? 'hors cours' : c.source ?? '' })] : []),
          el('td', {}, statusChip(progress.status(c.id))),
          el('td', { class: 'num', text: p ? `${p.ok} / ${p.helped} / ${p.errors}` : '—' }),
        ),
      );
    }
    const table = el(
      'table',
      {},
      el(
        'thead',
        {},
        el(
          'tr',
          {},
          el('th', { text: 'Commande' }),
          el('th', { text: 'Rôle' }),
          ...(refs ? [el('th', { text: 'Source' })] : []),
          el('th', { text: 'État' }),
          el('th', { class: 'num', text: 'Sans aide / avec aide / erreurs' }),
        ),
      ),
      rows,
    );
    const details = el('details', { class: 'card theme' });
    details.dataset.theme = t.id;
    details.open = open.has(t.id);
    details.append(
      el(
        'summary',
        {},
        el('span', { class: 'theme-title', text: t.titre }),
        ...(refs ? [el('span', { class: 'muted', text: `PDF p. ${t.pages.join(', ')}` })] : []),
        bar(counts, cmds.length),
        el('span', { class: 'muted', text: `${counts.maitrise}/${cmds.length} maîtrisées` }),
      ),
      el('div', { class: 'table-wrap' }, table),
    );
    return details;
  });

  root.replaceChildren(summary, exCard, ipCard, ...themes);
}
