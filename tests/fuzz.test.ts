import { describe, expect, it } from 'vitest';
import { maskLen } from '../src/engine/ip';
import { Device } from '../src/engine/device';
import { COMMANDS } from '../src/engine/data';
import { Session } from '../src/engine/session';
import { configBody } from '../src/engine/show';
import type { ArgDef, CommandDef, DeviceKind, ModeId } from '../src/engine/types';

const PROMPT = /^[A-Za-z0-9_.-]+(>|#|\(config(-if|-subif|-line|-vlan)?\)#)$/;

const SAMPLE: Record<string, (kind: DeviceKind, a: ArgDef) => string> = {
  ipv4: () => '10.1.1.1',
  mask: () => '255.255.255.0',
  wildcard: () => '0.0.0.255',
  interface: (k) => (k === 'router' ? 'g0/1' : 'f0/2'),
  subinterface: () => 'g0/0.10',
  vlanId: () => '10',
  vlanList: () => '10,20-30',
  aclStd: () => '1',
  number: (_k, a) => String(a.min ?? 1),
  word: () => 'abc',
  line: () => 'une description',
  host: () => 'h1',
};

const INVALID: Record<string, string> = {
  ipv4: '999.1.1.1',
  mask: '255.0.255.0',
  wildcard: 'x.y',
  interface: 'g9/9',
  subinterface: 'g0/0',
  vlanId: '5000',
  vlanList: '10,,x',
  aclStd: '500',
  number: '99999',
  word: '',
  line: '',
  host: '',
};

const ENTER: Record<ModeId, Record<DeviceKind, string[]>> = {
  user: { router: [], switch: [] },
  priv: { router: ['enable'], switch: ['enable'] },
  global: { router: ['enable', 'conf t'], switch: ['enable', 'conf t'] },
  if: { router: ['enable', 'conf t', 'int g0/1'], switch: ['enable', 'conf t', 'int f0/2'] },
  subif: { router: ['enable', 'conf t', 'int g0/0.10'], switch: [] },
  line: { router: ['enable', 'conf t', 'line vty 0 4'], switch: ['enable', 'conf t', 'line vty 0 4'] },
  vlan: { router: [], switch: ['enable', 'conf t', 'vlan 10'] },
};

function lineFor(c: CommandDef, kind: DeviceKind, syntax = c.syntaxe, overrides: Record<number, string> = {}): string {
  let k = 0;
  const words: string[] = [];
  for (const raw of syntax.match(/\{[^}]*\}|\[[^\]]*\]|\S+/g) ?? []) {
    let t = raw;
    if (t.startsWith('[')) t = t.slice(1, -1).trim();
    if (t.startsWith('{')) words.push(t.slice(1, -1).split('|')[0].trim());
    else if (t.startsWith('<')) {
      const a = c.arguments[k];
      words.push(overrides[k] ?? SAMPLE[a.type](kind, a));
      k++;
    } else words.push(t);
  }
  return words.join(' ');
}

function variants(c: CommandDef, kind: DeviceKind): string[] {
  const full = lineFor(c, kind);
  const out = [full];
  out.push(full.split(' ').map((w) => (/^[a-z]+$/.test(w) ? w.slice(0, 3) : w)).join(' '));
  out.push(full.replace(/ /g, '   ').toUpperCase());
  const toks = full.split(' ');
  out.push(toks.slice(0, -1).join(' '));
  out.push(full + ' extra');
  out.push(full + ' ?');
  out.push(full + '\t');
  c.arguments.forEach((a, i) => out.push(lineFor(c, kind, c.syntaxe, { [i]: INVALID[a.type] })));
  if (c.no) {
    const no = c.no.startsWith('no ') ? lineFor(c, kind, c.no) : c.no;
    out.push(c.no.startsWith('no ') ? no : lineFor(c, kind, c.no), 'no ' + full, 'NO ' + toks.slice(0, 2).join(' '));
  }
  return out;
}

function open(kind: DeviceKind, mode: ModeId): Session {
  const s = new Session(kind === 'router' ? Device.router() : Device.switch(), { booted: true });
  for (const l of ENTER[mode][kind]) s.submit(l);
  return s;
}

function coherent(s: Session): boolean {
  const d = s.device;
  if ((s.mode === 'if' || s.mode === 'subif') && !s.currentIface()) return false;
  if (s.mode === 'vlan' && (s.vlan === null || !d.vlans.has(s.vlan))) return false;
  if (s.mode === 'line' && !s.lines) return false;
  const names = d.ifaces.map((i) => i.name.toLowerCase());
  if (new Set(names).size !== names.length) return false;
  for (const i of d.ifaces) {
    if (i.ip && maskLen(i.ip.mask) === null) return false;
    if (i.kind === 'subif' && !d.find(i.parent ?? '')) return false;
    if (i.kind === 'switchport' && !i.sw) return false;
  }
  return true;
}

const MODES: ModeId[] = ['user', 'priv', 'global', 'if', 'subif', 'line', 'vlan'];

describe('fuzz du moteur CLI', () => {
  for (const kind of ['router', 'switch'] as DeviceKind[]) {
    for (const mode of MODES) {
      if (!ENTER[mode][kind].length && mode !== 'user') continue;
      it(`${kind} / ${mode} : aucune exception, prompt cohérent`, () => {
        const cmds = COMMANDS.filter((c) => c.appareils.includes(kind));
        for (const c of cmds) {
          for (const line of variants(c, kind)) {
            const s = open(kind, mode);
            const ctx = `${kind}/${mode}: ${JSON.stringify(line)}`;
            const act = () => {
              if (line.endsWith('?')) s.help(line.slice(0, -1));
              else if (line.endsWith('\t')) s.complete(line.slice(0, -1));
              else s.submit(line);
              s.suggestions(line);
              s.ctrlZ();
              s.submit('');
              s.help('');
              s.complete('s');
            };
            expect(act, ctx).not.toThrow();
            expect(s.prompt(), ctx).toMatch(PROMPT);
            expect(() => configBody(s.device), ctx).not.toThrow();
          }
        }
      });
    }
  }

  for (const kind of ['router', 'switch'] as DeviceKind[]) {
    it(`${kind} : séquences aléatoires reproductibles, état toujours affichable`, () => {
      const pool = COMMANDS.filter((c) => c.appareils.includes(kind)).flatMap((c) => variants(c, kind));
      pool.push('exit', 'end', 'exit', 'int g0/0', 'int f0/1', 'int vlan 10', 'int g0/0.10', 'vlan 10', 'line vty 0 4', 'enable', 'conf t', '');
      let seed = kind === 'router' ? 7 : 11;
      const rand = () => {
        seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0;
        return seed / 4294967296;
      };
      for (let run = 0; run < 120; run++) {
        const s = new Session(kind === 'router' ? Device.router() : Device.switch(), { booted: true });
        const trace: string[] = [];
        for (let n = 0; n < 40; n++) {
          const line = pool[Math.floor(rand() * pool.length)];
          trace.push(line);
          const act = () => {
            if (line.endsWith('?')) s.help(line.slice(0, -1));
            else if (line.endsWith('	')) s.complete(line.slice(0, -1));
            else s.submit(line);
          };
          expect(act, trace.join(' | ')).not.toThrow();
          expect(s.prompt() === '' || PROMPT.test(s.prompt()) || s.pending !== null, trace.join(' | ')).toBe(true);
          expect(coherent(s), trace.join(' | ')).toBe(true);
        }
        expect(() => configBody(s.device), trace.join(' | ')).not.toThrow();
      }
    });
  }
});
