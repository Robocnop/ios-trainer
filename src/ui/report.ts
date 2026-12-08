/** Rapport d'examen imprimable (export PDF via la boîte d'impression du navigateur). */

import { seedLabel } from '../exam/generator';

export interface ReportItem {
  texte: string;
  ok: boolean;
  manque?: string | null;
}

export interface ReportGroup {
  titre: string | null;
  /** Verdict de la compétence ; absent pour une liste d'exigences sans regroupement. */
  acquis?: boolean;
  items: ReportItem[];
}

export interface ReportDevice {
  id: string;
  lines: string[];
}

export interface ReportData {
  kind: 'situationnel' | 'resultat';
  seed: number;
  topics: string[];
  date: Date;
  student: string;
  help: string;
  abandoned: boolean;
  /** Note sur 100 (examen au résultat uniquement). */
  score: number | null;
  elapsedMs: number;
  acquired: number;
  total: number;
  /** Nom de l'unité comptée : « exigence » ou « compétence ». */
  unit: string;
  groups: ReportGroup[];
  /** SVG de la topologie dans l'état final, déjà sérialisé. */
  topologySvg: string | null;
  config: ReportDevice[];
  pcConfig: string[];
  solution: ReportDevice[];
  solutionPcs: string[];
  solutionNote: string;
}

export const REPORT_URL = 'https://robocnop.github.io/ios-trainer/';

export const escapeHtml = (s: string): string =>
  s.replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]!);

const pad = (n: number) => String(n).padStart(2, '0');
const day = (d: Date) => `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;

function duration(ms: number): string {
  const s = Math.max(0, Math.floor(ms / 1000));
  return `${Math.floor(s / 60)} min ${pad(s % 60)} s`;
}

/** Nom de fichier proposé à l'enregistrement, sans extension. */
export function reportFilename(d: ReportData): string {
  const type = d.kind === 'resultat' ? 'examen-resultat' : 'examen-situationnel';
  return `IOS-Trainer_${type}_sujet-${seedLabel(d.seed).replace('n° ', '')}_${day(d.date)}`;
}

const CSS = `
@page { size: A4; margin: 15mm 14mm; }
* { box-sizing: border-box; }
html, body { background: #fff; color: #111; margin: 0; }
body { font: 10.5pt/1.45 "Segoe UI", Arial, sans-serif; padding: 0; }
h1 { font-size: 20pt; margin: 0 0 4px; }
h2 { font-size: 13pt; margin: 18px 0 8px; padding-bottom: 3px; border-bottom: 2px solid #111; break-after: avoid; }
h3 { font-size: 11pt; margin: 12px 0 4px; break-after: avoid; }
.sub { color: #444; margin: 0 0 10px; }
table.meta { border-collapse: collapse; width: 100%; }
table.meta th { text-align: left; width: 32%; font-weight: 600; padding: 2px 8px 2px 0; vertical-align: top; }
table.meta td { padding: 2px 0; }
.score { display: inline-block; border: 2px solid #111; border-radius: 6px; padding: 6px 14px; margin: 6px 0; font-size: 15pt; font-weight: 700; }
.abandon { border: 2px dashed #111; padding: 6px 10px; font-weight: 700; margin: 6px 0; }
.fig { break-inside: avoid; text-align: center; }
.fig svg { width: 100%; height: auto; max-height: 95mm; }
.group { break-inside: avoid; margin-bottom: 8px; }
ul.items { list-style: none; margin: 0; padding: 0; }
ul.items li { display: flex; gap: 8px; align-items: baseline; padding: 3px 6px; border-left: 4px solid #999; margin-bottom: 2px; break-inside: avoid; }
ul.items li.ok { border-left-color: #0a6b2d; background: #eaf6ee; }
ul.items li.ko { border-left-color: #a40e0e; background: #fbeaea; }
.mark { font-weight: 700; width: 1.2em; flex: none; }
.ok .mark { color: #0a6b2d; }
.ko .mark { color: #a40e0e; }
.txt { flex: 1; }
.verdict { font-size: 9pt; font-weight: 700; white-space: nowrap; border: 1px solid currentColor; border-radius: 3px; padding: 0 5px; }
.ok .verdict { color: #0a6b2d; }
.ko .verdict { color: #a40e0e; }
.missing { display: block; font-size: 9pt; color: #a40e0e; }
pre { font: 8.5pt/1.3 Consolas, "Courier New", monospace; background: #f4f4f4; border: 1px solid #bbb; padding: 6px 8px; margin: 4px 0 10px; white-space: pre-wrap; word-break: break-all; color: #111; }
.dev { break-inside: avoid-page; }
.note { font-style: italic; color: #333; }
footer { margin-top: 22px; padding-top: 6px; border-top: 1px solid #999; font-size: 9pt; color: #333; text-align: center; }
.topology { background: #fff; }
.topo-link { stroke-width: 2.5; fill: none; }
.topo-link.up { stroke: #111; }
.topo-link.down { stroke: #777; stroke-dasharray: 6 5; }
.topo-led { stroke: #fff; stroke-width: 2; }
.topo-led.up { fill: #1a9e4a; }
.topo-led.down { fill: #d33; stroke: #111; stroke-width: 1; }
.topo-port, .topo-sub { font-family: Consolas, monospace; font-size: 14px; fill: #333; text-anchor: middle; }
.topo-label { font-size: 17px; font-weight: 700; fill: #111; text-anchor: middle; }
.topo-hit { fill: none; stroke: none; }
.topo-body { stroke-width: 2; }
.topo-router .topo-body, .topo-switch .topo-body { fill: #4a7fa8; stroke: #111; }
.topo-router .topo-top, .topo-switch .topo-top { fill: #8fbfe3; stroke: #111; stroke-width: 2; }
.topo-pc .topo-body { fill: #999; stroke: #111; }
.topo-screen { fill: #fff; }
.topo-glyph { fill: none; stroke: #111; stroke-width: 2.2; stroke-linecap: round; stroke-linejoin: round; }
`;

const block = (lines: string[]) => `<pre>${escapeHtml(lines.join('\n'))}</pre>`;

function devices(list: ReportDevice[], empty: string): string {
  if (!list.length) return `<p class="note">${escapeHtml(empty)}</p>`;
  return list.map((d) => `<div class="dev"><h3>${escapeHtml(d.id)}</h3>${block(d.lines)}</div>`).join('');
}

function group(g: ReportGroup): string {
  const items = g.items
    .map((x) => {
      const verdict = x.ok ? '✓ Acquis' : '✗ Non acquis';
      const manque = x.manque ? `<span class="missing">Manque : ${escapeHtml(x.manque)}</span>` : '';
      return `<li class="${x.ok ? 'ok' : 'ko'}"><span class="mark">${x.ok ? '✓' : '✗'}</span><span class="txt">${escapeHtml(x.texte)}${manque}</span><span class="verdict">${verdict}</span></li>`;
    })
    .join('');
  const head =
    g.titre === null
      ? ''
      : `<h3>${escapeHtml(g.titre)}${g.acquis === undefined ? '' : ` — ${g.acquis ? '✓ acquis' : '✗ non acquis'}`}</h3>`;
  return `<div class="group">${head}<ul class="items">${items}</ul></div>`;
}

/** Document HTML complet du rapport ; tout texte issu de l'utilisateur ou de la copie est échappé. */
export function buildReportHtml(d: ReportData): string {
  const type = d.kind === 'resultat' ? 'Au résultat (libre)' : 'Situationnel (plan imposé)';
  const acq = d.acquired > 1 ? 's' : '';
  const when = `${d.date.toLocaleDateString('fr-FR')} à ${pad(d.date.getHours())}:${pad(d.date.getMinutes())}`;

  const summary = d.abandoned
    ? `<div class="abandon">Examen abandonné : la copie n’a pas été remise ni notée.</div>`
    : `${d.score === null ? '' : `<div class="score">Note : ${d.score} / 100</div>`}
<p>${d.acquired} ${escapeHtml(d.unit)}${acq} acquise${acq} sur ${d.total} · temps : ${escapeHtml(duration(d.elapsedMs))}</p>`;

  const correction = d.abandoned
    ? '<p class="note">Aucune correction : l’examen a été abandonné.</p>'
    : d.groups.map(group).join('');

  const pcs = d.pcConfig.length ? `<div class="dev"><h3>PC (IP Configuration)</h3>${block(d.pcConfig)}</div>` : '';
  const solPcs = d.solutionPcs.length ? `<div class="dev"><h3>PC (IP Configuration)</h3>${block(d.solutionPcs)}</div>` : '';
  const figure = d.topologySvg
    ? `<div class="fig">${d.topologySvg}</div>`
    : '<p class="note">Schéma indisponible.</p>';

  return `<!DOCTYPE html>
<html lang="fr"><head><meta charset="utf-8"><title>${escapeHtml(reportFilename(d))}</title>
<style>${CSS}</style></head><body>
<h1>IOS Trainer — Résultat d’examen</h1>
<p class="sub">${escapeHtml(type)} · sujet ${escapeHtml(seedLabel(d.seed))}</p>
<table class="meta">
<tr><th>Élève</th><td>${escapeHtml(d.student)}</td></tr>
<tr><th>Date</th><td>${escapeHtml(when)}</td></tr>
<tr><th>Type d’examen</th><td>${escapeHtml(type)}</td></tr>
<tr><th>Thèmes</th><td>${escapeHtml(d.topics.join(', '))}</td></tr>
<tr><th>Niveau d’aide</th><td>${escapeHtml(d.help)}</td></tr>
</table>
<h2>Résultat</h2>
${summary}
<h2>Schéma (état final de la copie)</h2>
${figure}
<h2>Détail de la correction</h2>
${correction}
<h2>Ta configuration</h2>
${devices(d.config, 'Aucun équipement configurable.')}${pcs}
<h2>Proposition de solution</h2>
<p class="note">${escapeHtml(d.solutionNote)}</p>
${devices(d.solution, 'Aucune solution disponible.')}${solPcs}
<footer>Généré par IOS Trainer — ${REPORT_URL} — Cours : chapal.be</footer>
</body></html>`;
}

/**
 * Ouvre le rapport dans une iframe cachée et lance l'impression (choisir « Enregistrer au format PDF »).
 * Renvoie false si le navigateur ne permet pas l'impression.
 */
export function printReport(html: string, filename: string): boolean {
  const frame = document.createElement('iframe');
  frame.setAttribute('aria-hidden', 'true');
  frame.style.cssText = 'position:fixed;right:0;bottom:0;width:0;height:0;border:0;visibility:hidden';
  document.body.append(frame);
  const win = frame.contentWindow;
  const doc = frame.contentDocument;
  if (!win || !doc) {
    frame.remove();
    return false;
  }
  const previous = document.title;
  const done = () => {
    document.title = previous;
    window.setTimeout(() => frame.remove(), 500);
  };
  doc.open();
  doc.write(html);
  doc.close();
  // Le navigateur propose le titre de la page imprimée comme nom de fichier.
  document.title = filename;
  win.addEventListener('afterprint', done, { once: true });
  window.setTimeout(done, 300_000);
  window.setTimeout(() => {
    try {
      win.focus();
      win.print();
    } catch {
      done();
    }
  }, 150);
  return true;
}
