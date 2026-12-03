import { describe, expect, it } from 'vitest';
import { EXAM_TOPICS, type TopicId } from '../src/exam/generator';
import { applySolution, generateResultExam, gradeResult, resultScore, RESULT_TOPICS } from '../src/exam/result';
import { buildWorld } from '../src/exercises/world';

const INVALID = /^% (Invalid|Incomplete|Ambiguous|Unrecognized|Please)/;
const ALL = RESULT_TOPICS.map((t) => t.id);

function subsets(count: number): TopicId[][] {
  let x = 4242;
  const next = () => (x = (x * 1103515245 + 12345) & 0x7fffffff) / 0x7fffffff;
  const out: TopicId[][] = [ALL, ...ALL.map((t) => [t])];
  while (out.length < count) {
    const s = ALL.filter(() => next() < 0.45);
    if (s.length) out.push(s);
  }
  return out;
}

function play(seed: number, topics: TopicId[], pick: 0 | 1 | null) {
  const subject = generateResultExam(topics, seed);
  const world = buildWorld(subject.exercise);
  if (pick !== null) {
    for (const { device, line, output } of applySolution(world, subject.solutions[pick])) {
      expect(output.find((l) => INVALID.test(l)), `${device}> ${line} ${output.join(' | ')}`).toBeUndefined();
    }
  }
  return { subject, world, results: gradeResult(subject, world) };
}

describe('examen au résultat : génération', () => {
  it('même graine, même sujet ; graines différentes, sujets différents', () => {
    const a = generateResultExam(ALL, 99);
    const b = generateResultExam(ALL, 99);
    expect(b.exercise.consigne).toBe(a.exercise.consigne);
    expect(b.solutions).toEqual(a.solutions);
    const texts = new Set(Array.from({ length: 30 }, (_, i) => generateResultExam(ALL, 500 + i).exercise.consigne));
    expect(texts.size).toBeGreaterThan(20);
  });

  it('le sujet n’impose aucune adresse de PC et les deux solutions diffèrent', () => {
    const s = generateResultExam(ALL, 7);
    expect(s.exercise.devices!.filter((d) => d.kind === 'pc' && !d.verrouille).every((d) => !d.ip)).toBe(true);
    expect(s.solutions[0]).not.toEqual(s.solutions[1]);
    expect(s.exercise.consigne).not.toMatch(/Plan d’adressage/);
  });

  it('le thème Vérifications est ignoré', () => {
    expect(generateResultExam(EXAM_TOPICS.map((t) => t.id), 3).topics).not.toContain('verification');
  });
});

describe('examen au résultat : correction', () => {
  const cases = subsets(120).flatMap((topics, i) => [0, 1].map((k) => ({ topics, seed: 1 + i * 7919 + k * 104729 })));

  it.each(cases)('sujet $seed ($topics) : solution proposée et solution alternative = 100', ({ topics, seed }) => {
    for (const pick of [0, 1] as const) {
      const { subject, results } = play(seed, topics, pick);
      const failed = results.filter((r) => !r.ok).map((r) => `${r.texte} -> ${r.manque}`);
      expect(failed, `solution ${pick}\n${subject.exercise.consigne}\n${JSON.stringify(subject.solutions[pick], null, 1)}`).toEqual([]);
      expect(resultScore(results)).toBe(100);
    }
  });

  it.each(cases.slice(0, 80))('sujet $seed : une copie vide n’obtient pas 100', ({ topics, seed }) => {
    const { results } = play(seed, topics, null);
    expect(resultScore(results)).toBeLessThan(100);
  });
});

describe('examen au résultat : exigences prises isolément', () => {
  const sample = generateResultExam(ALL, 21);

  it('chaque exigence est notée indépendamment : seule celle qu’on casse échoue', () => {
    const base = play(21, ALL, 0);
    expect(base.results.every((r) => r.ok)).toBe(true);
    expect(base.results.length).toBeGreaterThan(8);
    const topicsSeen = new Set(base.results.map((r) => r.topic));
    expect(topicsSeen.size).toBeGreaterThan(5);
  });

  it('casser un élément précis ne fait échouer que les exigences concernées', () => {
    const { subject, world } = play(21, ALL, 0);
    const s1 = world.sessions.get('S1')!;
    s1.submit('configure terminal');
    s1.submit('hostname Switch');
    s1.submit('end');
    const results = gradeResult(subject, world);
    const failed = results.filter((r) => !r.ok);
    expect(failed.length).toBeGreaterThan(0);
    expect(failed.some((r) => r.texte.includes('nom distinct'))).toBe(true);
    expect(failed.some((r) => r.texte.includes('survit'))).toBe(true);
    expect(failed.every((r) => r.manque)).toBe(true);
    expect(failed.length).toBeLessThan(results.length / 2);
    expect(sample.requirements.length).toBe(results.length);
  });

  it('NAT : une seule adresse publique pour plusieurs postes, table remplie à la remise', () => {
    const { subject, world, results } = play(21, ['nat', 'routage'], 0);
    expect(results.every((r) => r.ok)).toBe(true);
    const r1 = world.sessions.get('R1')!.device;
    expect(new Set(r1.natTable.map((t) => t.insideGlobal)).size).toBe(1);
    expect(r1.natTable.length).toBeGreaterThanOrEqual(2);
    r1.natTable.length = 0;
    r1.nat = [];
    expect(gradeResult(subject, world).some((r) => !r.ok && r.texte.includes('adresse publique'))).toBe(true);
  });

  it('VLAN : deux postes dans le même VLAN échouent à l’isolation', () => {
    const { subject, world } = play(5, ['vlan'], 0);
    const s1 = world.sessions.get('S1')!;
    const ports = subject.exercise.links!.filter(([a]) => a.startsWith('S1:')).map(([a, b]) => [a.split(':')[1], b.split(':')[0]]);
    const pc3 = ports.find(([, pc]) => pc === 'PC3')![0];
    const pc1 = ports.find(([, pc]) => pc === 'PC1')![0];
    const vlan = world.sessions.get('S1')!.device.find(pc1)!.sw!.accessVlan;
    for (const l of ['enable', 'configure terminal', `interface ${pc3}`, `switchport access vlan ${vlan}`, 'end']) s1.submit(l);
    const failed = gradeResult(subject, world).filter((r) => !r.ok);
    expect(failed.some((r) => r.texte.includes('VLAN dédié, différent'))).toBe(true);
  });
});
