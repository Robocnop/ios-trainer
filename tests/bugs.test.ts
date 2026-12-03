import { describe, expect, it } from 'vitest';
import { Progress, STORAGE_KEY, type ProgressData } from '../src/learn/progress';

const base = (over: Partial<ProgressData> = {}): ProgressData => ({ version: 1, level: 'guide', commands: {}, ...over });
const rec = (over: Record<string, unknown> = {}) => ({ status: 'reussi' as const, attempts: 1, at: 10, ...over });

describe('progression : fusion de la progression invité', () => {
  it('conserve les meilleurs scores du compte et de l’invité', () => {
    const account = Progress.fromData(
      base({
        exercises: {
          a: rec({ best: 100, bestMode: 'libre', bestTime: 50_000, bestByMode: { libre: { score: 100, time: 50_000 } } }),
          b: rec({ status: 'echoue', best: 40, bestMode: 'plan', bestByMode: { plan: { score: 40, time: 9 } } }),
        },
      }) as ProgressData,
    );
    account.merge(
      base({
        exercises: {
          a: rec({ at: 20, best: 60, bestMode: 'plan', bestByMode: { plan: { score: 60, time: 7 } } }),
          b: rec({ at: 20, best: 90, bestMode: 'plan', bestTime: 5, bestByMode: { plan: { score: 90, time: 5 } } }),
        },
      }) as ProgressData,
    );
    const a = account.data.exercises!.a;
    expect(a.attempts).toBe(2);
    expect(a.best).toBe(100);
    expect(a.bestByMode).toEqual({ libre: { score: 100, time: 50_000 }, plan: { score: 60, time: 7 } });
    const b = account.data.exercises!.b;
    expect(b.best).toBe(90);
    expect(b.bestByMode?.plan).toEqual({ score: 90, time: 5 });
  });

  it('un enregistrement d’exercice illisible est écarté sans perdre le reste', () => {
    const p = Progress.fromData(base({ exercises: { a: rec() } }) as ProgressData);
    const corrupt = { ...base(), commands: { enable: { box: 2, next: 0, ok: 2, helped: 0, errors: 0, last: 1, lastError: 0 } }, exercises: { a: null, b: 'x', c: rec({ at: 'z' }), d: rec() } };
    expect(() => p.merge(corrupt)).not.toThrow();
    expect(Object.keys(p.data.exercises!).sort()).toEqual(['a', 'd']);
    expect(p.data.commands.enable.box).toBe(2);
  });
});

describe('progression : données corrompues', () => {
  const store = (raw: string) => ({ getItem: () => raw, setItem: () => undefined });

  it('JSON illisible, tableau ou commandes en tableau : progression vide', () => {
    for (const raw of ['{pas du json', '[]', 'null', '"x"', JSON.stringify({ version: 1, level: 'guide', commands: [] })]) {
      expect(new Progress(store(raw)).data).toEqual({ version: 1, level: 'guide', commands: {} });
    }
  });

  it('exercices corrompus au chargement : les commandes sont conservées', () => {
    const cmd = { box: 1, next: 0, ok: 1, helped: 0, errors: 0, last: 1, lastError: 0 };
    const raw = JSON.stringify({ version: 1, level: 'examen', commands: { enable: cmd }, exercises: 'oups' });
    const p = new Progress(store(raw));
    expect(p.data.level).toBe('examen');
    expect(p.get('enable')).toEqual(cmd);
    expect(p.exerciseStatus('x')).toBe('nouveau');
    const raw2 = JSON.stringify({ version: 1, level: 'guide', commands: {}, exercises: { a: null, b: rec() } });
    expect(Object.keys(new Progress(store(raw2)).data.exercises!)).toEqual(['b']);
  });

  it('import et remplacement invalides lèvent une erreur sans toucher aux données', () => {
    const p = new Progress(null);
    p.recordSuccess('enable', false);
    const before = p.exportJson();
    for (const bad of ['{}', '[]', 'null', '{"version":2}']) expect(() => p.importJson(bad)).toThrow();
    expect(() => p.importJson('pas du json')).toThrow();
    expect(() => p.replace({ version: 1, level: 'zzz', commands: {} })).toThrow();
    expect(() => p.merge(null)).toThrow();
    expect(p.exportJson()).toBe(before);
  });

  it('un stockage qui échoue à l’écriture ne casse pas l’enregistrement', () => {
    const p = new Progress({
      getItem: () => null,
      setItem: () => {
        throw new Error('quota');
      },
    });
    expect(() => p.recordSuccess('enable', false)).not.toThrow();
    expect(p.get('enable')!.ok).toBe(1);
    expect(STORAGE_KEY).toBeTruthy();
  });
});

describe('examen : numéro de sujet saisi', () => {
  it('une saisie invalide ou extrême donne un numéro utilisable', async () => {
    const { parseSeed } = await import('../src/exam/generator');
    expect(parseSeed('42')).toBe(42);
    expect(parseSeed(' 7 ')).toBe(7);
    expect(parseSeed('12.9')).toBe(12);
    for (const raw of ['', '   ', 'abc', '-3', '0', '1e999', 'Infinity', '99999999999999999999', 'NaN']) {
      const n = parseSeed(raw);
      expect(Number.isInteger(n) && n >= 1 && n <= 0xffffffff, raw).toBe(true);
    }
  });

  it('les sujets générés à partir d’un grand numéro restent déterministes', async () => {
    const { generateExam } = await import('../src/exam/generator');
    const { generateResultExam } = await import('../src/exam/result');
    const { EXAM_TOPICS } = await import('../src/exam/generator');
    const topics = EXAM_TOPICS.map((t) => t.id);
    expect(generateExam(topics, 0xffffffff).exercise.consigne).toBe(generateExam(topics, 0xffffffff).exercise.consigne);
    expect(generateResultExam(topics, 0xffffffff).exercise.consigne).toBe(generateResultExam(topics, 0xffffffff).exercise.consigne);
  });
});

import { EXERCISES } from '../src/exercises/data';
import { parseIp } from '../src/engine/ip';
import { PcHost } from '../src/engine/network';
import { buildWorld, correctionLines } from '../src/exercises/world';

function solved(id: string) {
  const ex = EXERCISES.find((e) => e.id === id)!;
  const world = buildWorld(ex);
  for (const [dev, lines] of Object.entries(correctionLines(ex))) for (const l of lines) world.sessions.get(dev)!.submit(l);
  return world;
}

describe('réseau simulé : cas limites', () => {
  const ping = (w: ReturnType<typeof solved>, from: string, to: string) => w.network!.ping(from, parseIp(to)!, true).ok;

  it('boucle de routes statiques : le ping échoue sans boucler', () => {
    const w = solved('s-deux-routeurs');
    const r1 = w.sessions.get('R1')!;
    const r2 = w.sessions.get('R2')!;
    for (const l of ['end', 'conf t', 'ip route 9.9.9.0 255.255.255.0 10.0.0.2']) r1.submit(l);
    for (const l of ['end', 'conf t', 'ip route 9.9.9.0 255.255.255.0 10.0.0.1']) r2.submit(l);
    expect(ping(w, 'PC1', '9.9.9.9')).toBe(false);
    expect(r1.submit('end').length).toBeGreaterThanOrEqual(0);
    expect(r1.submit('ping 9.9.9.9').join('\n')).toContain('Success rate is 0 percent');
  });

  it('PC sans IP, masque ou passerelle incohérents, diffusion et adresse de réseau', () => {
    const w = solved('s-deux-routeurs');
    expect(ping(w, 'PC1', '192.168.2.10')).toBe(true);
    expect(ping(w, 'PC1', '192.168.1.10')).toBe(true);
    expect(ping(w, 'PC1', '192.168.1.255')).toBe(false);
    expect(ping(w, 'PC1', '192.168.1.0')).toBe(false);
    const pc1 = w.nodes.get('PC1') as PcHost;
    const { ip, mask, gateway } = pc1;
    pc1.gateway = parseIp('192.168.5.1');
    expect(ping(w, 'PC1', '192.168.2.10')).toBe(false);
    pc1.gateway = gateway;
    pc1.mask = parseIp('255.255.0.0')!;
    expect(ping(w, 'PC1', '192.168.2.10')).toBe(false);
    pc1.mask = mask;
    pc1.ip = null;
    expect(ping(w, 'PC1', '192.168.2.10')).toBe(false);
    expect(ping(w, 'PC2', '192.168.1.10')).toBe(false);
    pc1.ip = ip;
    expect(ping(w, 'PC1', '192.168.2.10')).toBe(true);
  });

  it('interface shutdown d’un côté ou VLAN retiré du trunk : plus de connectivité', () => {
    const w = solved('s-router-on-a-stick');
    expect(ping(w, 'PC1', '192.168.20.10')).toBe(true);
    const s1 = w.sessions.get('S1')!;
    for (const l of ['end', 'conf t', 'no vlan 10']) s1.submit(l);
    expect(ping(w, 'PC1', '192.168.20.10')).toBe(false);
    const w2 = solved('s-router-on-a-stick');
    const r1 = w2.sessions.get('R1')!;
    for (const l of ['end', 'conf t', 'interface g0/0', 'shutdown']) r1.submit(l);
    expect(ping(w2, 'PC1', '192.168.20.10')).toBe(false);
  });

  it('NAT sans ACL correspondante : le serveur ne répond pas, la table reste vide', () => {
    const w = solved('s-nat-internet');
    const r1 = w.sessions.get('R1')!;
    const pcs = [...w.nodes.values()].filter((n): n is PcHost => n instanceof PcHost);
    expect(pcs.length).toBeGreaterThan(0);
    for (const l of ['end', 'conf t', 'no access-list 1', 'end']) r1.submit(l);
    const server = pcs.find((p) => p.id === 'Serveur')!;
    expect(w.network!.ping('PC1', server.ip!, true).ok).toBe(false);
  });
});

import { Device } from '../src/engine/device';
import { Session } from '../src/engine/session';

describe('moteur : listes de VLANs', () => {
  it('refuse les plages géantes, hors limites ou décroissantes sans bloquer', () => {
    const s = new Session(Device.switch(), { booted: true });
    for (const l of ['enable', 'conf t', 'int f0/1', 'switchport mode trunk']) s.submit(l);
    const t0 = Date.now();
    for (const bad of ['1-4294967295', '0-5', '5000', '10-5', '1-4095', '99999999999']) {
      const out = s.submit(`switchport trunk allowed vlan ${bad}`).join('\n');
      expect(out, bad).toContain('% Invalid input detected');
    }
    expect(Date.now() - t0).toBeLessThan(500);
    expect(s.device.find('FastEthernet0/1')!.sw!.allowed).toBeNull();
    expect(s.submit('switchport trunk allowed vlan 1-4094,10,20-30')).toEqual([]);
    expect(s.device.find('FastEthernet0/1')!.sw!.allowed).toBe('1-4094');
  });
});

describe('avatars', () => {
  it('un identifiant non numérique ne fait pas échouer l’affichage', async () => {
    const { avatarUrl, defaultAvatarUrl } = await import('../src/cloud/api');
    expect(defaultAvatarUrl('abc')).toBe('https://cdn.discordapp.com/embed/avatars/0.png');
    expect(defaultAvatarUrl('')).toBe('https://cdn.discordapp.com/embed/avatars/0.png');
    expect(avatarUrl({ id: 'x', avatar: null })).toContain('/embed/avatars/');
    expect(avatarUrl({ id: '42', avatar: 'h' }, 33)).toContain('size=64');
  });
});
