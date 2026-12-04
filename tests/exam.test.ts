import { describe, expect, it } from 'vitest';
import { EXAM_TOPICS, generateExam, type TopicId } from '../src/exam/generator';
import { gradeExam } from '../src/exam/grade';
import { buildWorld } from '../src/exercises/world';

const INVALID = /^% (Invalid|Incomplete|Ambiguous|Unrecognized|Please)/;
const ALL = EXAM_TOPICS.map((t) => t.id);

/** Petite suite pseudo-aléatoire pour tirer des combinaisons de thèmes reproductibles. */
function subsets(count: number): TopicId[][] {
  let x = 12345;
  const next = () => (x = (x * 1103515245 + 12345) & 0x7fffffff) / 0x7fffffff;
  const out: TopicId[][] = [ALL, ...ALL.map((t) => [t])];
  while (out.length < count) {
    const s = ALL.filter(() => next() < 0.45);
    if (s.length) out.push(s);
  }
  return out;
}

const SHOW: Record<string, [string, string]> = {
  'show-ip-interface-brief': ['R1', 'show ip interface brief'],
  'show-running-config': ['R1', 'show running-config'],
  'show-ip-route': ['R1', 'show ip route'],
  'show-vlan': ['S1', 'show vlan brief'],
  'show-interfaces-trunk': ['S1', 'show interfaces trunk'],
  'show-ip-nat-translations': ['R1', 'show ip nat translations'],
  ping: ['R1', 'ping 127.0.0.1'],
};

describe('examen situationnel', () => {
  it('un même numéro de sujet donne toujours le même sujet, deux numéros des sujets différents', () => {
    const a = generateExam(ALL, 4242);
    expect(generateExam(ALL, 4242).exercise.consigne).toBe(a.exercise.consigne);
    const texts = new Set(Array.from({ length: 30 }, (_, i) => generateExam(ALL, 1000 + i).exercise.consigne));
    expect(texts.size).toBe(30);
  });

  it('noter, wr, no shutdown : tous les critères attendus apparaissent', () => {
    const s = generateExam(ALL, 7);
    const texts = s.criteria.map((c) => c.texte).join('\n');
    expect(texts).toMatch(/no shutdown/);
    expect(texts).toMatch(/sauvegardée/);
    expect(s.criteria.some((c) => c.competence === 'connectivite')).toBe(true);
  });

  it('calcul d’adressage : l’énoncé ne donne ni passerelle, ni réseau de route, ni wildcard', () => {
    for (let seed = 1; seed < 400; seed += 3) {
      const s = generateExam(ALL, seed);
      const text = s.exercise.consigne;
      expect(text).toContain('Plan d’adressage à calculer');
      expect(s.exercise.passerellesCachees).toBe(true);
      const hidden = s.criteria.filter((c) => c.competence === 'calcul');
      expect(hidden.length).toBeGreaterThan(0);
      for (const c of hidden) {
        const ck = c.check;
        if (ck.type === 'ifaceIp' && ck.mask !== '255.255.255.252' && !ck.iface.startsWith('Vlan')) expect(text, `${seed} ${c.texte}`).not.toContain(`\`${ck.ip}\``);
        if (ck.type === 'route' && ck.net !== '0.0.0.0') expect(text, `${seed} ${c.texte}`).not.toContain(`${ck.net}/`);
        if (ck.type === 'acl') expect(text, `${seed} ${c.texte}`).not.toContain(ck.wildcard);
      }
    }
    // Choisi seul, le calcul ajoute l'adressage pour avoir quelque chose à calculer.
    expect(generateExam(['calcul'], 5).topics).toEqual(['adressage', 'calcul']);
  });

  const cases = subsets(140).flatMap((topics, i) => [0, 1].map((k) => ({ topics, seed: 1 + i * 7919 + k * 104729 })));
  it.each(cases)('sujet $seed ($topics) : faisable et noté correctement', ({ topics, seed }) => {
    const subject = generateExam(topics, seed);
    const world = buildWorld(subject.exercise);
    const before = gradeExam(subject, world);
    const hasWork = subject.criteria.some((c) => c.check.type !== 'used');
    if (hasWork && subject.criteria.some((c) => c.competence !== 'connectivite')) {
      expect(before.every((r) => r.acquis), subject.exercise.consigne).toBe(false);
    }

    for (const [id, lines] of Object.entries(subject.correction)) {
      const session = world.sessions.get(id)!;
      for (const line of lines) {
        const out = session.submit(line);
        expect(out.find((l) => INVALID.test(l)), `${id}> ${line}\n${out.join('\n')}`).toBeUndefined();
      }
    }
    for (const c of subject.criteria) {
      if (c.check.type !== 'used') continue;
      const [dev, cmd] = SHOW[c.check.cmds[0]];
      const session = world.sessions.get(dev) ?? world.sessions.get('R1')!;
      if (session.prompt().endsWith('>')) session.submit('enable');
      const out = session.submit(cmd);
      expect(out.find((l) => INVALID.test(l)), `${dev}> ${cmd}`).toBeUndefined();
    }
    const after = gradeExam(subject, world);
    const failed = after.flatMap((r) => r.criteria.filter((c) => !c.ok).map((c) => c.texte));
    expect(failed, `${subject.exercise.consigne}\n\n${JSON.stringify(subject.correction, null, 1)}`).toEqual([]);
  });
});
