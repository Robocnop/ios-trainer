import { describe, expect, it } from 'vitest';
import { CHAPAL_SEED } from '../src/exam/chapal';
import { EXAM_TOPICS, generateExam, parseSeed, seedLabel } from '../src/exam/generator';
import { gradeExam } from '../src/exam/grade';
import { parseIp } from '../src/engine/ip';
import { PcHost } from '../src/engine/network';
import { buildWorld } from '../src/exercises/world';

const INVALID = /^% (Invalid|Incomplete|Ambiguous|Unrecognized|Please)/;
const ALL = EXAM_TOPICS.map((t) => t.id);

describe('sujet chapal', () => {
  it('s’ouvre par son nom, quelle que soit la casse, sans gêner les numéros', () => {
    expect(parseSeed('chapal')).toBe(CHAPAL_SEED);
    expect(parseSeed('  Chapal ')).toBe(CHAPAL_SEED);
    expect(parseSeed('42')).toBe(42);
    expect(parseSeed('0')).not.toBe(CHAPAL_SEED);
    expect(seedLabel(CHAPAL_SEED)).toBe('chapal');
    expect(seedLabel(42)).toBe('n° 42');
  });

  it('donne le même sujet fixe quels que soient les thèmes cochés', () => {
    const a = generateExam(ALL, CHAPAL_SEED);
    expect(generateExam(['base'], CHAPAL_SEED).exercise.consigne).toBe(a.exercise.consigne);
    expect(a.exercise.titre).toBe('Sujet chapal');
  });

  it('rien n’est préconfiguré : aucun équipement verrouillé, aucune commande jouée, aucun PC configuré', () => {
    const { exercise, pcs } = generateExam(ALL, CHAPAL_SEED);
    for (const s of exercise.devices!) {
      expect(s.verrouille, s.id).toBeFalsy();
      expect(s.setup, s.id).toBeUndefined();
      expect(s.ip, s.id).toBeUndefined();
    }
    expect(Object.keys(pcs!).sort()).toEqual(exercise.devices!.filter((s) => s.kind === 'pc').map((s) => s.id).sort());
  });

  it('rien n’est acquis au départ ; la correction et la config des PC remplissent tous les critères', () => {
    const subject = generateExam(ALL, CHAPAL_SEED);
    const world = buildWorld(subject.exercise);
    expect(gradeExam(subject, world).some((r) => r.acquis)).toBe(false);

    for (const [id, lines] of Object.entries(subject.correction)) {
      const session = world.sessions.get(id)!;
      for (const line of lines) {
        const out = session.submit(line);
        expect(out.find((l) => INVALID.test(l)), `${id}> ${line}\n${out.join('\n')}`).toBeUndefined();
      }
    }
    for (const [id, p] of Object.entries(subject.pcs!)) {
      const pc = world.nodes.get(id) as PcHost;
      pc.ip = parseIp(p.ip);
      pc.mask = parseIp(p.mask)!;
      pc.gateway = parseIp(p.gateway);
    }

    const failed = gradeExam(subject, world).flatMap((r) => r.criteria.filter((c) => !c.ok).map((c) => c.texte));
    expect(failed).toEqual([]);
  });

  it('sans NAT sur R5, Internet est injoignable depuis les réseaux privés', () => {
    const subject = generateExam(ALL, CHAPAL_SEED);
    const world = buildWorld(subject.exercise);
    for (const [id, lines] of Object.entries(subject.correction)) {
      const session = world.sessions.get(id)!;
      for (const line of lines.filter((l) => !/nat inside source/.test(l))) session.submit(line);
    }
    for (const [id, p] of Object.entries(subject.pcs!)) {
      const pc = world.nodes.get(id) as PcHost;
      Object.assign(pc, { ip: parseIp(p.ip), mask: parseIp(p.mask), gateway: parseIp(p.gateway) });
    }
    expect(world.network!.ping('PC4', parseIp('201.59.77.12')!, true).ok).toBe(false);
    expect(world.network!.ping('PC1', parseIp('192.168.128.1')!, true).ok).toBe(true);
  });
});
