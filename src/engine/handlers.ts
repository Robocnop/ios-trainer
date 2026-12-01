import { defaultVlanName, fmtVlanList, parseVlanList } from './device';
import { fmtIp, maskHex, maskLen, networkOf, parseIp } from './ip';
import type { Handler, HandlerCtx } from './session';
import * as show from './show';

const ip = (s: string): number => parseIp(s)!;

function lines(c: HandlerCtx, apply: (l: { password: string | null; login: 'none' | 'login' | 'local'; transport: string | null }) => void) {
  for (const l of c.s.currentLines()) apply(l);
}

function generateRsa(c: HandlerCtx): void {
  const { s, d } = c;
  if (d.hostname === d.defaultHostname) {
    c.out.push(`% Please define a hostname other than ${d.defaultHostname}.`, '');
    return;
  }
  if (!d.domainName) {
    c.out.push('% Please define a domain-name first.', '');
    return;
  }
  const keyName = `${d.hostname}.${d.domainName}`;
  const intro = [
    `The name for the keys will be: ${keyName}`,
    'Choose the size of the key modulus in the range of 360 to 2048 for your',
    '  General Purpose Keys. Choosing a key modulus greater than 512 may take',
    '  a few minutes.',
    '',
  ];
  const askBits = () =>
    s.ask('How many bits in the modulus [512]: ', false, (input) => {
      const n = input.trim() === '' ? 512 : Number(input.trim());
      if (!Number.isInteger(n) || n < 360 || n > 2048) {
        askBits();
        return ['% A decimal number between 360 and 2048.'];
      }
      const first = d.rsaBits === null;
      d.rsaBits = n;
      const out = [`% Generating ${n} bit RSA keys, keys will be non-exportable...[OK]`, ''];
      if (first) out.push(`${s.timestamp()}: %SSH-5-ENABLED: SSH 1.99 has been enabled`);
      return out;
    });
  if (d.rsaBits !== null) {
    c.out.push(`% You already have RSA keys defined named ${keyName} .`);
    s.ask('% Do you really want to replace them? [yes/no]: ', false, (input) => {
      if (!/^y(es?)?$/i.test(input.trim())) return [];
      askBits();
      return intro;
    });
    return;
  }
  c.out.push(...intro);
  askBits();
}

function setIp(c: HandlerCtx): void {
  const i = c.s.currentIface()!;
  if (c.negated) {
    i.ip = null;
    return;
  }
  const addr = ip(c.args[0]);
  const mask = ip(c.args[1]);
  if (i.kind === 'subif' && i.encapsulation === null) {
    c.out.push(
      '% Configuring IP routing on a LAN subinterface is only allowed if that',
      'subinterface is already configured as part of an IEEE 802.10, IEEE 802.1Q,',
      'or ISL vLAN.',
      '',
    );
    return;
  }
  const len = maskLen(mask);
  if (len === null) {
    c.out.push(`Bad mask ${maskHex(mask)} for address ${c.args[0]}`);
    return;
  }
  const host = addr & ~mask;
  if (len < 31 && (host === 0 || (host | mask) >>> 0 === 0xffffffff)) {
    c.out.push(`Bad mask /${len} for address ${c.args[0]}`);
    return;
  }
  const other = c.d.overlapping(i, addr, mask);
  if (other) {
    c.out.push(`% ${fmtIp(networkOf(addr, mask))} overlaps with ${other.name}`);
    return;
  }
  i.ip = { addr, mask };
  i.ipMethod = 'manual';
}

function ipRoute(c: HandlerCtx): void {
  const [net, mask, nextHop] = c.args.map(ip);
  if (maskLen(mask) === null || (net & ~mask) !== 0) {
    c.out.push('%Inconsistent address and mask', '');
    return;
  }
  const same = (r: { net: number; mask: number; nextHop: number }) =>
    r.net === net && r.mask === mask && r.nextHop === nextHop;
  if (c.negated) {
    if (!c.d.routes.some(same)) c.out.push('%No matching route to delete');
    c.d.routes = c.d.routes.filter((r) => !same(r));
    return;
  }
  if (c.d.ownsIp(nextHop)) {
    c.out.push("%Invalid next hop address (it's this router)");
    return;
  }
  if (!c.d.routes.some(same)) c.d.routes.push({ net, mask, nextHop });
}

function enterInterface(c: HandlerCtx, name: string): void {
  const { d, s } = c;
  let i = d.find(name);
  const vlan = /^vlan(\d+)$/i.exec(name);
  if (vlan && d.kind === 'switch') {
    const id = Number(vlan[1]);
    if (id < 1 || id > 4094) {
      c.out.push('%Invalid interface type and number');
      return;
    }
    i = d.ensureSvi(id);
  }
  if (!i || i.kind === 'subif' || (d.kind === 'router' && i.kind === 'svi')) {
    c.out.push('%Invalid interface type and number');
    return;
  }
  s.enterIface(i.name, 'if');
}

const SHOW: Record<string, (c: HandlerCtx) => string[]> = {
  'show-ip-interface-brief': (c) => show.ipInterfaceBrief(c.d),
  'show-ip-route': (c) => show.ipRoute(c.d),
  'show-running-config': (c) => show.runningConfig(c.d),
  'show-startup-config': (c) => show.startupConfig(c.d),
  'show-vlan': (c) => show.vlanFull(c.d),
  'show-vlan-brief': (c) => show.vlanBrief(c.d),
  'show-interfaces-trunk': (c) => show.interfacesTrunk(c.d),
  'show-ip-nat-translations': (c) => show.natTranslations(c.d),
  'show-interfaces-status': (c) => show.interfacesStatus(c.d),
  'show-interfaces-switchport': (c) => {
    const i = c.d.find(c.args[0]);
    if (!i || i.kind !== 'switchport') return ['%Invalid interface type and number'];
    return show.interfaceSwitchport(c.d, i);
  },
};

export const HANDLERS: Record<string, Handler> = {
  enable: (c) => c.s.requestEnable(),
  disable: (c) => c.s.enterMode('user'),
  'configure-terminal': (c) => {
    c.out.push('Enter configuration commands, one per line.  End with CNTL/Z.');
    c.s.enterMode('global');
  },
  interface: (c) => enterInterface(c, c.args[0]),
  'interface-vlan': (c) => {
    if (c.negated) {
      if (c.args[0] !== '1') c.d.removeIface(`Vlan${c.args[0]}`);
      return;
    }
    enterInterface(c, `Vlan${c.args[0]}`);
  },
  'interface-sub': (c) => {
    const name = c.args[0];
    const parent = c.d.find(name.slice(0, name.indexOf('.')));
    if (!parent || parent.kind !== 'routed') {
      c.out.push('%Invalid interface type and number');
      return;
    }
    if (c.negated) {
      c.d.removeIface(parent.name + name.slice(name.indexOf('.')));
      return;
    }
    c.s.enterIface(c.d.ensureSub(name, parent).name, 'subif');
  },
  'line-vty': (c) => {
    const from = Number(c.args[0]);
    const to = c.args[1] !== undefined ? Number(c.args[1]) : from;
    if (to < from) {
      c.invalidAtLast();
      return;
    }
    c.s.enterLines({ kind: 'vty', from, to });
  },
  'line-console': (c) => c.s.enterLines({ kind: 'con' }),
  vlan: (c) => {
    const id = Number(c.args[0]);
    if (c.negated) {
      if (id === 1 || (id >= 1002 && id <= 1005)) {
        c.out.push(`%Default VLAN ${id} may not be deleted.`);
        return;
      }
      c.d.vlans.delete(id);
      return;
    }
    c.d.ensureVlan(id);
    c.s.enterVlan(id);
  },
  exit: (c) => c.s.exitMode(c.out),
  end: (c) => c.s.endConfig(),
  do: () => undefined,
  hostname: (c) => {
    c.d.hostname = c.negated ? c.d.defaultHostname : c.args[0];
  },
  'enable-secret': (c) => {
    c.d.enableSecret = c.negated ? null : c.args[0];
  },
  'enable-password': (c) => {
    c.d.enablePassword = c.negated ? null : c.args[0];
  },
  'ip-domain-name': (c) => {
    c.d.domainName = c.negated ? null : c.args[0];
  },
  'crypto-key-generate-rsa': generateRsa,
  'ip-ssh-version': (c) => {
    if (c.negated) {
      c.d.sshVersion = null;
      return;
    }
    const v = Number(c.args[0]);
    if (v === 2 && (c.d.rsaBits ?? 0) < 768) {
      c.out.push('Please create RSA keys (of atleast 768 bits size) to enable SSH v2.');
      return;
    }
    c.d.sshVersion = v;
  },
  'username-password': (c) => {
    if (c.negated) c.d.users.delete(c.args[0]);
    else c.d.users.set(c.args[0], c.args[1]);
  },
  'login-local': (c) => lines(c, (l) => (l.login = c.negated ? 'none' : 'local')),
  login: (c) => {
    lines(c, (l) => (l.login = c.negated ? 'none' : 'login'));
    if (!c.negated && c.s.lines?.kind === 'con' && !c.d.con.password) {
      c.out.push("% Login disabled on line 0, until 'password' is set");
    }
  },
  'line-password': (c) => lines(c, (l) => (l.password = c.negated ? null : c.args[0])),
  'transport-input-ssh': (c) => lines(c, (l) => (l.transport = c.negated ? null : 'ssh')),
  'ip-address': setIp,
  description: (c) => {
    c.s.currentIface()!.description = c.negated ? null : c.args[0];
  },
  shutdown: (c) => {
    c.s.currentIface()!.shutdown = !c.negated;
  },
  'ip-route': ipRoute,
  'access-list-standard': (c) => {
    const n = Number(c.args[0]);
    if (c.negated) {
      c.d.acls.delete(n);
      return;
    }
    const wildcard = c.args[2] ? ip(c.args[2]) : 0;
    const net = (ip(c.args[1]) & ~wildcard) >>> 0;
    const list = c.d.acls.get(n) ?? [];
    if (!list.some((e) => e.net === net && e.wildcard === wildcard)) list.push({ net, wildcard });
    c.d.acls.set(n, list);
  },
  'ip-nat-inside': (c) => {
    const i = c.s.currentIface()!;
    i.natInside = !c.negated;
    if (!c.negated) i.natOutside = false;
  },
  'ip-nat-outside': (c) => {
    const i = c.s.currentIface()!;
    i.natOutside = !c.negated;
    if (!c.negated) i.natInside = false;
  },
  'ip-nat-inside-source-overload': (c) => {
    const list = Number(c.args[0]);
    const iface = c.d.find(c.args[1])?.name ?? c.args[1];
    c.d.nat = c.d.nat.filter((n) => n.list !== list);
    if (!c.negated) c.d.nat.push({ list, iface, overload: c.words.includes('overload') });
  },
  'encapsulation-dot1q': (c) => {
    c.s.currentIface()!.encapsulation = c.negated ? null : Number(c.args[0]);
  },
  speed: (c) => {
    const i = c.s.currentIface()!;
    const value = c.negated ? 'auto' : c.words[c.words.length - 1];
    if (value !== 'auto' && Number(value) > i.maxSpeed) {
      c.invalidAtLast();
      return;
    }
    i.speed = value;
  },
  duplex: (c) => {
    c.s.currentIface()!.duplex = c.negated ? 'auto' : c.words[c.words.length - 1];
  },
  'power-inline-auto': () => undefined,
  'switchport-mode-access': (c) => {
    c.s.currentIface()!.sw!.mode = c.negated ? 'dynamic' : 'access';
  },
  'switchport-mode-trunk': (c) => {
    c.s.currentIface()!.sw!.mode = c.negated ? 'dynamic' : 'trunk';
  },
  'switchport-access-vlan': (c) => {
    const sw = c.s.currentIface()!.sw!;
    if (c.negated) {
      sw.accessVlan = 1;
      return;
    }
    const id = Number(c.args[0]);
    if (!c.d.vlans.has(id)) {
      c.out.push(`% Access VLAN does not exist. Creating vlan ${id}`);
      c.d.ensureVlan(id);
    }
    sw.accessVlan = id;
  },
  'switchport-trunk-allowed-vlan': (c) => {
    const sw = c.s.currentIface()!.sw!;
    sw.allowed = c.negated ? null : fmtVlanList([...parseVlanList(c.args[0])]);
  },
  'vlan-name': (c) => {
    const id = c.s.vlan!;
    c.d.vlans.set(id, c.negated ? defaultVlanName(id) : c.args[0]);
  },
  'copy-run-start': (c) =>
    c.s.ask('Destination filename [startup-config]? ', false, () => {
      c.s.saveConfig();
      return ['Building configuration...', '[OK]'];
    }),
  'write-memory': (c) => {
    c.s.saveConfig();
    c.out.push('Building configuration...', '[OK]');
  },
  ping: (c) => {
    const addr = parseIp(c.args[0]);
    if (addr === null) {
      c.out.push('% Unrecognized host or address, or protocol not running.', '');
      return;
    }
    c.out.push(...show.ping(c.d, addr));
  },
  ...Object.fromEntries(Object.entries(SHOW).map(([id, f]) => [id, (c: HandlerCtx) => c.out.push(...f(c))])),
};
