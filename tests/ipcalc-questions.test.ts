import { describe, expect, it } from 'vitest';
import { Device } from '../src/engine/device';
import { Session } from '../src/engine/session';
import { analyse, octetOf, parseCidr } from '../src/ipcalc/calc';
import { checkAnswers, fieldOk, generateQuestion, generateSeries, QTYPES, type QType } from '../src/ipcalc/questions';

const SEEDS = Array.from({ length: 300 }, (_, i) => 1 + i * 7919);

function router(): Session {
  const s = new Session(Device.router({ hostname: 'R1' }), { booted: true });
  for (const l of ['enable', 'configure terminal']) s.submit(l);
  return s;
}

describe('questions de calcul IP générées', () => {
  it.each(QTYPES.map((t) => t.id))('%s : reproductible, réponses cohérentes et acceptées', (type: QType) => {
    const statements = new Set<string>();
    for (const seed of SEEDS) {
      const q = generateQuestion(type, seed);
      expect(generateQuestion(type, seed).statement).toBe(q.statement);
      statements.add(q.statement + (q.pre ?? []).join());
      expect(q.fields.length).toBeGreaterThan(0);
      expect(q.explanation.length).toBeGreaterThan(0);
      for (const f of q.fields) {
        if (f.choices) expect(f.choices, `${type} ${seed} ${f.id}`).toContain(f.answer);
        expect(fieldOk(f, f.answer), `${type} ${seed} ${f.id} : ${f.answer}`).toBe(true);
        expect(fieldOk(f, '')).toBe(false);
      }
      const all = checkAnswers(q, Object.fromEntries(q.fields.map((f) => [f.id, f.answer])));
      expect(all.every((r) => r.ok)).toBe(true);
    }
    // Assez de variété pour ne presque jamais retomber sur la même question.
    expect(statements.size).toBeGreaterThan(['binaire', 'plage', 'prefixe'].includes(type) ? 100 : 250);
  });

  it.each(QTYPES.map((t) => t.id))('%s : méthode du pas, mêmes questions et réponses acceptées', (type: QType) => {
    for (const seed of SEEDS.slice(0, 100)) {
      const a = generateQuestion(type, seed);
      const b = generateQuestion(type, seed, 'pas');
      expect(b.statement).toBe(a.statement);
      expect(b.fields.map((f) => f.answer)).toEqual(a.fields.map((f) => f.answer));
      expect(b.explanation.length).toBeGreaterThan(0);
      expect(checkAnswers(b, Object.fromEntries(b.fields.map((f) => [f.id, f.answer]))).every((r) => r.ok)).toBe(true);
    }
  });

  it('méthode du pas : indices sur l’arrondi et la division par le masque', () => {
    let rounded = 0;
    let byMask = 0;
    for (const seed of SEEDS) {
      const q = generateQuestion('analyse', seed, 'pas');
      const c = parseCidr(q.calc!) as { ip: number; prefix: number };
      const a = analyse(c.ip, c.prefix);
      if (a.prefix % 8 === 0) continue;
      const net = q.fields.find((f) => f.id === 'network')!;
      const parts = net.answer.split('.').map(Number);
      const ipO = octetOf(a.ip, a.octet);
      const maskO = 256 - a.block;
      if (a.blockEnd < 255) {
        expect(net.hint!([...parts.slice(0, a.octet), a.blockStart + a.block, ...parts.slice(a.octet + 1)].join('.'))).toMatch(/arrondi/);
        rounded++;
      }
      const byM = Math.floor(ipO / maskO) * maskO;
      if (maskO !== a.block && byM !== a.blockStart && byM !== a.blockStart + a.block && byM !== ipO) {
        expect(net.hint!([...parts.slice(0, a.octet), byM, ...parts.slice(a.octet + 1)].join('.'))).toMatch(/divisé par le masque/);
        byMask++;
      }
    }
    expect(rounded).toBeGreaterThan(50);
    expect(byMask).toBeGreaterThan(20);
  });

  it('les indices pointent l’étape fautive', () => {
    const q = generateQuestion('analyse', 42);
    const net = q.fields.find((f) => f.id === 'network')!;
    const usable = q.fields.find((f) => f.id === 'usable')!;
    expect(usable.hint!(String(Number(usable.answer) + 2))).toMatch(/réseau et le broadcast/);
    expect(net.hint!('pas une ip')).toMatch(/décimal pointé/);
  });

  it('accepte les variantes de saisie : masque ou /n, abréviations IOS, casse et espaces', () => {
    for (const seed of SEEDS.slice(0, 80)) {
      const q = generateQuestion('prefixe', seed);
      const p = q.fields[0];
      expect(fieldOk(p, p.answer.replace('/', ''))).toBe(true);
      expect(fieldOk(p, q.fields[1].answer)).toBe(true);
      const c = generateQuestion('config', seed).fields[0];
      const short = c.answer.replace(/^ip address/, 'ip add').replace(/^ip route/, 'ip rou').replace(/^access-list/, 'access');
      expect(fieldOk(c, `  ${short.toUpperCase()} `), c.answer).toBe(true);
      expect(fieldOk(c, c.answer.replace(/ \d+\.\d+\.\d+\.\d+$/, ' /24'))).toBe(false);
    }
  });

  it('chaque commande attendue est acceptée par le moteur IOS du simulateur', () => {
    for (const seed of SEEDS) {
      const q = generateQuestion('config', seed);
      const cmd = q.fields[0].answer;
      const s = router();
      if (cmd.startsWith('ip address')) s.submit('interface GigabitEthernet0/0');
      const out = s.submit(cmd);
      expect(out.filter((l) => /%|Bad mask/.test(l)), `${seed} ${cmd}`).toEqual([]);
    }
  });

  it('chaque erreur IOS annoncée est bien celle que renvoie le simulateur', () => {
    for (const seed of SEEDS) {
      const q = generateQuestion('erreur-ios', seed);
      const [, cmd, expected] = /Tu tapes `([^`]+)` et IOS répond `([^`]+)`/.exec(q.statement)!;
      const s = router();
      const g00 = q.pre?.find((l) => l.startsWith(' ip address'));
      if (g00) {
        s.submit('interface GigabitEthernet0/0');
        expect(s.submit(g00.trim())).toEqual([]);
        s.submit('exit');
      }
      if (cmd.startsWith('ip address')) s.submit('interface GigabitEthernet0/1');
      const out = s.submit(cmd);
      expect(out.join('\n'), `${seed} ${cmd}`).toContain(expected);
    }
  });

  it('une série couvre tous les types choisis', () => {
    const types: QType[] = ['analyse', 'wildcard', 'route'];
    const series = generateSeries(types, 77, 10);
    expect(series).toHaveLength(10);
    expect(new Set(series.map((q) => q.type))).toEqual(new Set(types));
    expect(generateSeries(types, 77, 10).map((q) => q.statement)).toEqual(series.map((q) => q.statement));
  });
});
