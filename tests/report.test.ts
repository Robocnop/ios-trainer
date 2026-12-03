import { describe, expect, it } from 'vitest';
import { generateExam, EXAM_TOPICS } from '../src/exam/generator';
import { generateResultExam } from '../src/exam/result';
import { buildReportHtml, escapeHtml, reportFilename, type ReportData } from '../src/ui/report';

const ALL = EXAM_TOPICS.map((t) => t.id);

const base = (over: Partial<ReportData> = {}): ReportData => ({
  kind: 'resultat',
  seed: 123456,
  topics: ['VLANs', 'Routage statique'],
  date: new Date(2026, 11, 3, 14, 5),
  student: 'Robo',
  help: 'Packet Tracer',
  abandoned: false,
  score: 67,
  elapsedMs: 754_000,
  acquired: 2,
  total: 3,
  unit: 'exigence',
  groups: [
    {
      titre: null,
      items: [
        { texte: 'PC1 joint PC2', ok: true },
        { texte: 'Le NAT fonctionne', ok: false, manque: 'aucune traduction' },
      ],
    },
  ],
  topologySvg: '<svg viewBox="0 0 10 10"><text>R1</text></svg>',
  config: [{ id: 'R1', lines: ['hostname R1', 'interface Gi0/0'] }],
  pcConfig: ['PC1 : 10.0.0.2  255.255.255.0  passerelle 10.0.0.1'],
  solution: [{ id: 'R1', lines: ['enable', 'configure terminal'] }],
  solutionPcs: ['PC1 : 10.0.0.2  255.255.255.0  passerelle 10.0.0.1'],
  solutionNote: 'Une configuration possible parmi d’autres.',
  ...over,
});

describe('rapport d’examen', () => {
  it('contient note, exigences, configs, solution, schéma et pied de page', () => {
    const html = buildReportHtml(base());
    for (const s of [
      'Résultat d’examen',
      'Note : 67 / 100',
      '2 exigences acquises sur 3',
      '12 min 34 s',
      'Robo',
      'Au résultat (libre)',
      'sujet n° 123456',
      'PC1 joint PC2',
      'Manque : aucune traduction',
      '✓ Acquis',
      '✗ Non acquis',
      'hostname R1',
      'configure terminal',
      '<svg viewBox',
      'Proposition de solution',
      'https://robocnop.github.io/ios-trainer/',
      'chapal.be',
    ]) {
      expect(html).toContain(s);
    }
    expect(html).toContain('<title>IOS-Trainer_examen-resultat_sujet-123456_2026-12-03</title>');
  });

  it('échappe nom d’élève, hostname, description et explication', () => {
    const evil = '<img src=x onerror=alert(1)>"\'&';
    const html = buildReportHtml(
      base({
        student: evil,
        config: [{ id: evil, lines: [`hostname ${evil}`, `description ${evil}`] }],
        groups: [{ titre: evil, acquis: false, items: [{ texte: evil, ok: false, manque: evil }] }],
        topics: [evil],
      }),
    );
    expect(html).not.toContain('<img');
    expect(html).toContain(escapeHtml(evil));
  });

  it('cas abandon : pas de note, pas de correction', () => {
    const html = buildReportHtml(base({ abandoned: true, score: null, groups: [], acquired: 0 }));
    expect(html).toContain('Examen abandonné');
    expect(html).not.toContain('/ 100');
    expect(html).toContain('Aucune correction');
    expect(html).toContain('Ta configuration');
  });

  it('examen situationnel : compétences et nom de fichier', () => {
    const d = base({
      kind: 'situationnel',
      score: null,
      unit: 'compétence',
      groups: [{ titre: 'VLANs', acquis: true, items: [{ texte: 'vlan 10 créé', ok: true }] }],
      acquired: 1,
      total: 1,
    });
    const html = buildReportHtml(d);
    expect(html).toContain('Situationnel (plan imposé)');
    expect(html).toContain('VLANs — ✓ acquis');
    expect(html).toContain('1 compétence acquise sur 1');
    expect(html).not.toContain('Note :');
    expect(reportFilename(d)).toBe('IOS-Trainer_examen-situationnel_sujet-123456_2026-12-03');
  });

  it('accepte de vraies solutions de sujets générés', () => {
    const sit = generateExam(ALL, 7);
    const res = generateResultExam(ALL.filter((t) => t !== 'verification'), 7);
    const html = buildReportHtml(
      base({
        solution: [
          ...Object.entries(sit.correction).map(([id, lines]) => ({ id, lines })),
          ...Object.entries(res.solutions[0].devices).map(([id, lines]) => ({ id, lines })),
        ],
      }),
    );
    expect(html).toContain('hostname');
  });
});
