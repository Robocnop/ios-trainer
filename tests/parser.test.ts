import { describe, expect, it } from 'vitest';
import { COMMANDS } from '../src/engine/data';
import { getTree, type GNode } from '../src/engine/grammar';
import { HANDLERS } from '../src/engine/handlers';
import { complete, help, parse } from '../src/engine/parser';

const priv = getTree({ device: 'router', mode: 'priv' });
const user = getTree({ device: 'router', mode: 'user' });
const global = getTree({ device: 'router', mode: 'global' });
const routedIf = getTree({ device: 'router', mode: 'if', port: 'routed' });
const swPort = getTree({ device: 'switch', mode: 'if', port: 'switchport' });

describe('abréviations', () => {
  it.each([
    ['conf t', 'configure-terminal'],
    ['sh ip int br', 'show-ip-interface-brief'],
    ['sh run', 'show-running-config'],
    ['wr', 'write-memory'],
    ['copy run start', 'copy-run-start'],
    ['sh ip ro', 'show-ip-route'],
  ])('%s → %s', (line, id) => {
    const r = parse(priv, line, 'router');
    expect(r.kind).toBe('ok');
    if (r.kind === 'ok') expect(r.cmd.id).toBe(id);
  });

  it('int g0/0 et interface GigabitEthernet 0/0 donnent la même interface', () => {
    for (const line of ['int g0/0', 'interface GigabitEthernet 0/0', 'in gi0/0']) {
      const r = parse(global, line, 'router');
      expect(r.kind).toBe('ok');
      if (r.kind === 'ok') expect(r.args[0]).toBe('GigabitEthernet0/0');
    }
  });

  it('sous-interface reconnue', () => {
    const r = parse(global, 'int g0/0.10', 'router');
    expect(r.kind === 'ok' && r.cmd.id).toBe('interface-sub');
  });

  it('no sh → no shutdown', () => {
    const r = parse(routedIf, 'no sh', 'router');
    expect(r.kind).toBe('ok');
    if (r.kind === 'ok') {
      expect(r.cmd.id).toBe('shutdown');
      expect(r.negated).toBe(true);
    }
  });

  it('ip add avec IP et masque', () => {
    const r = parse(routedIf, 'ip add 192.168.1.1 255.255.255.0', 'router');
    expect(r.kind === 'ok' && r.args).toEqual(['192.168.1.1', '255.255.255.0']);
  });

  it('switchport abrégé', () => {
    const r = parse(swPort, 'sw mo acc', 'switch');
    expect(r.kind === 'ok' && r.cmd.id).toBe('switchport-mode-access');
  });
});

describe('ambiguïtés', () => {
  it.each(['s', 'con', 'e', 'dis'])('« %s » est ambigu en mode privilégié', (line) => {
    expect(parse(priv, line, 'router').kind).toBe('ambiguous');
  });

  it('« en » est ambigu en configuration globale (enable / end)', () => {
    expect(parse(global, 'en', 'router').kind).toBe('ambiguous');
  });

  it('le texte de l’ambiguïté reprend la saisie', () => {
    const r = parse(priv, 'show i', 'router');
    expect(r).toEqual({ kind: 'ambiguous', text: 'show i' });
  });
});

describe('position du ^', () => {
  it('sous le premier caractère du mot invalide', () => {
    const line = 'show ip intx brief';
    const r = parse(priv, line, 'router');
    expect(r).toEqual({ kind: 'invalid', pos: line.indexOf('intx') });
  });

  it('sur une adresse IP invalide', () => {
    const line = 'ip address 192.168.1.300 255.255.255.0';
    const r = parse(routedIf, line, 'router');
    expect(r).toEqual({ kind: 'invalid', pos: line.indexOf('192') });
  });

  it('show running-config refusé en mode utilisateur', () => {
    const r = parse(user, 'show running-config', 'router');
    expect(r).toEqual({ kind: 'invalid', pos: 5 });
  });

  it('ip address refusé sur un port de switch', () => {
    const r = parse(swPort, 'ip address 1.1.1.1 255.0.0.0', 'switch');
    expect(r).toEqual({ kind: 'invalid', pos: 3 });
  });
});

describe('commandes incomplètes et non simulées', () => {
  it.each(['configure t', 'ip route 10.0.0.0', 'interface'])('%s', (line) => {
    const tree = line === 'configure t' ? priv : global;
    const expected = line === 'configure t' ? 'ok' : 'incomplete';
    expect(parse(tree, line, 'router').kind).toBe(expected);
  });

  it('un vrai mot-clé IOS hors cours est signalé comme non simulé', () => {
    expect(parse(priv, 'reload', 'router').kind).toBe('unsimulated');
  });
});

describe('aide ? et tabulation', () => {
  it('sh? liste les mots qui commencent par sh', () => {
    expect(help(priv, 'sh', 'router')).toEqual({ kind: 'words', words: ['show'] });
  });

  it('show ? contient running-config avec son aide IOS', () => {
    const r = help(priv, 'show ', 'router');
    expect(r.kind).toBe('list');
    if (r.kind === 'list') {
      expect(r.entries).toContainEqual(['running-config', 'Current operating configuration']);
    }
  });

  it('ip address ? propose A.B.C.D', () => {
    const r = help(routedIf, 'ip address ', 'router');
    expect(r.kind === 'list' && r.entries[0]).toEqual(['A.B.C.D', 'IP address']);
  });

  it('ip ? sur un port de switch liste les sous-mots connus', () => {
    const r = help(swPort, 'ip ', 'switch');
    expect(r.kind === 'list' && r.entries.map(([w]) => w)).toEqual(['access-group', 'dhcp']);
  });

  it('<cr> quand la commande est complète', () => {
    const r = help(priv, 'show running-config ', 'router');
    expect(r.kind === 'list' && r.cr).toBe(true);
  });

  it('Tab complète un mot unique et ajoute un espace', () => {
    expect(complete(priv, 'sh', 'router')).toBe('show ');
    expect(complete(priv, 'conf', 'router')).toBe('configure ');
  });

  it('Tab ne fait rien si c’est ambigu', () => {
    expect(complete(priv, 'con', 'router')).toBeNull();
  });

  it('Tab complète le type d’interface', () => {
    expect(complete(global, 'int g', 'router')).toBe('int GigabitEthernet');
  });
});

describe('cohérence des données', () => {
  it('chaque commande a un handler', () => {
    for (const c of COMMANDS) expect(HANDLERS[c.id], c.id).toBeTypeOf('function');
  });

  it('chaque mot-clé simulé a son aide IOS', () => {
    const missing: string[] = [];
    const visit = (nodes: GNode[], path: string, ctx: string) => {
      for (const n of nodes) {
        if (n.kind === 'kw') {
          const p = `${path} ${n.word}`.trim();
          if (!n.help && p !== 'no') missing.push(`${ctx}: ${p}`);
          visit(n.children, p, ctx);
        } else {
          visit(n.children, `${path} <${n.arg.type}>`, ctx);
        }
      }
    };
    const ctxs = [
      { device: 'router', mode: 'user' },
      { device: 'router', mode: 'priv' },
      { device: 'router', mode: 'global' },
      { device: 'router', mode: 'if', port: 'routed' },
      { device: 'router', mode: 'subif' },
      { device: 'router', mode: 'line' },
      { device: 'switch', mode: 'priv' },
      { device: 'switch', mode: 'global' },
      { device: 'switch', mode: 'if', port: 'switchport' },
      { device: 'switch', mode: 'if', port: 'svi' },
      { device: 'switch', mode: 'vlan' },
    ] as const;
    for (const ctx of ctxs) {
      const tree = getTree({ ...ctx });
      visit(tree.children, '', `${ctx.device}/${ctx.mode}`);
    }
    expect(missing).toEqual([]);
  });
});
