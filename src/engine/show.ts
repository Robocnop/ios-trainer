import { Device, fmtVlanList, parseVlanList, type Iface, type LineCfg } from './device';
import { classfulLen, fmtIp, lenToMask, maskLen, networkOf } from './ip';

export const shortName = (n: string): string =>
  n.replace(/^FastEthernet/, 'Fa').replace(/^GigabitEthernet/, 'Gig').replace(/^Vlan/, 'Vl');

// Empreinte factice : IOS stocke un MD5-crypt, inutile de le reproduire pour l'entraînement.
function fakeMd5(secret: string): string {
  const chars = './0123456789ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz';
  let h = 2166136261;
  let out = '';
  for (let k = 0; k < 22; k++) {
    for (const ch of secret + k) h = Math.imul(h ^ ch.charCodeAt(0), 16777619) >>> 0;
    out += chars[h % 64];
  }
  return `$1$mERr$${out}`;
}

function ifaceLines(i: Iface): string[] {
  const out: string[] = [];
  if (i.description) out.push(` description ${i.description}`);
  const ip = i.ip ? ` ip address ${fmtIp(i.ip.addr)} ${fmtIp(i.ip.mask)}` : ' no ip address';
  const nat = [...(i.natInside ? [' ip nat inside'] : []), ...(i.natOutside ? [' ip nat outside'] : [])];
  switch (i.kind) {
    case 'routed':
      out.push(ip, ...nat, ` duplex ${i.duplex}`, ` speed ${i.speed}`);
      break;
    case 'subif':
      if (i.encapsulation !== null) out.push(` encapsulation dot1Q ${i.encapsulation}`);
      out.push(ip, ...nat);
      break;
    case 'switchport': {
      const sw = i.sw!;
      if (sw.accessVlan !== 1) out.push(` switchport access vlan ${sw.accessVlan}`);
      if (sw.allowed !== null) out.push(` switchport trunk allowed vlan ${sw.allowed}`);
      if (sw.mode !== 'dynamic') out.push(` switchport mode ${sw.mode}`);
      if (i.duplex !== 'auto') out.push(` duplex ${i.duplex}`);
      if (i.speed !== 'auto') out.push(` speed ${i.speed}`);
      break;
    }
    case 'svi':
      out.push(ip);
      break;
  }
  if (i.shutdown) out.push(' shutdown');
  return out;
}

function lineLines(c: LineCfg): string[] {
  const out: string[] = [];
  if (c.password) out.push(` password ${c.password}`);
  if (c.login === 'login') out.push(' login');
  if (c.login === 'local') out.push(' login local');
  if (c.transport) out.push(` transport input ${c.transport}`);
  return out;
}

const sameLine = (a: LineCfg, b: LineCfg): boolean =>
  a.password === b.password && a.login === b.login && a.transport === b.transport;

const isDefaultVty = (c: LineCfg): boolean => !c.password && c.login === 'login' && !c.transport;

function vtyBlocks(d: Device): string[] {
  const out: string[] = [];
  for (const [from, to] of [
    [0, 4],
    [5, 15],
  ]) {
    const group = d.vty.slice(from, to + 1);
    if (d.kind === 'router' && from === 5 && group.every(isDefaultVty)) continue;
    let start = from;
    for (let n = from; n <= to; n++) {
      if (n === to || !sameLine(d.vty[n], d.vty[n + 1])) {
        out.push(start === n ? `line vty ${start}` : `line vty ${start} ${n}`, ...lineLines(d.vty[start]));
        start = n + 1;
      }
    }
  }
  return out;
}

const sortedRoutes = (d: Device) =>
  [...d.routes].sort((a, b) => a.net - b.net || b.mask - a.mask || a.nextHop - b.nextHop);

export function configBody(d: Device): string[] {
  const isR = d.kind === 'router';
  const L: string[] = [];
  const bang = (n = 1) => {
    for (let k = 0; k < n; k++) L.push('!');
  };
  L.push(
    '!',
    `version ${isR ? '15.1' : '15.0'}`,
    'no service timestamps log datetime msec',
    'no service timestamps debug datetime msec',
    'no service password-encryption',
  );
  bang();
  L.push(`hostname ${d.hostname}`);
  bang(3);
  if (d.enableSecret) L.push(`enable secret 5 ${fakeMd5(d.enableSecret)}`);
  if (d.enablePassword) L.push(`enable password ${d.enablePassword}`);
  bang(isR ? 6 : 2);
  if (isR) {
    L.push('no ip cef', 'no ipv6 cef');
    bang(3);
  }
  for (const [u, p] of d.users) L.push(`username ${u} password 0 ${p}`);
  bang(2);
  if (isR) {
    L.push('license udi pid CISCO2911/K9 sn FTX1524R1A2-');
    bang(2);
  }
  if (d.sshVersion) L.push(`ip ssh version ${d.sshVersion}`);
  if (d.domainName) L.push(`ip domain-name ${d.domainName}`);
  bang(2);
  L.push('spanning-tree mode pvst');
  if (!isR) L.push('spanning-tree extend system-id');
  bang(isR ? 3 : 1);
  for (const i of d.ifaces) {
    L.push(`interface ${i.name}`, ...ifaceLines(i));
    bang();
  }
  if (isR) {
    for (const n of d.nat) {
      L.push(`ip nat inside source list ${n.list} interface ${n.iface}${n.overload ? ' overload' : ''}`);
    }
    L.push('ip classless');
    for (const r of sortedRoutes(d)) L.push(`ip route ${fmtIp(r.net)} ${fmtIp(r.mask)} ${fmtIp(r.nextHop)}`);
    bang();
    L.push('ip flow-export version 9');
    bang();
  }
  bang();
  for (const [n, entries] of [...d.acls].sort((a, b) => a[0] - b[0])) {
    for (const e of entries) {
      L.push(`access-list ${n} permit ${fmtIp(e.net)}${e.wildcard ? ' ' + fmtIp(e.wildcard) : ''}`);
    }
  }
  bang(2);
  L.push('line con 0', ...lineLines(d.con));
  bang();
  if (isR) {
    L.push('line aux 0');
    bang();
  }
  L.push(...vtyBlocks(d));
  bang(3);
  L.push('end');
  return L;
}

const byteCount = (lines: string[]): number => lines.reduce((n, l) => n + l.length + 1, 0);

export function runningConfig(d: Device): string[] {
  const body = configBody(d);
  return ['Building configuration...', '', `Current configuration : ${byteCount(body)} bytes`, ...body, ''];
}

export function startupConfig(d: Device): string[] {
  if (!d.startup) return ['startup-config is not present'];
  return [`Using ${byteCount(d.startup)} bytes`, ...d.startup, ''];
}

export function ipInterfaceBrief(d: Device): string[] {
  const row = (a: string, b: string, c: string, m: string, s: string, p: string) =>
    `${a.padEnd(23)}${b.padEnd(16)}${c.padEnd(4)}${m.padEnd(7)}${s.padEnd(22)}${p} `;
  const out = [row('Interface', 'IP-Address', 'OK?', 'Method', 'Status', 'Protocol')];
  for (const i of d.ifaces) {
    const st = d.state(i);
    const method = d.kind === 'switch' ? 'manual' : i.ipMethod;
    out.push(row(i.name, i.ip ? fmtIp(i.ip.addr) : 'unassigned', 'YES', method, st.status, st.protocol));
  }
  return out;
}

interface RouteEntry {
  code: string;
  net: number;
  len: number;
  text: string;
}

export function routeEntries(d: Device): RouteEntry[] {
  const out: RouteEntry[] = [];
  const connected: { net: number; mask: number }[] = [];
  for (const i of d.ifaces) {
    if (!i.ip || d.state(i).protocol !== 'up') continue;
    const len = maskLen(i.ip.mask)!;
    const net = networkOf(i.ip.addr, i.ip.mask);
    connected.push({ net, mask: i.ip.mask });
    out.push({ code: 'C', net, len, text: `is directly connected, ${i.name}` });
    out.push({ code: 'L', net: i.ip.addr, len: 32, text: `is directly connected, ${i.name}` });
  }
  for (const r of sortedRoutes(d)) {
    if (!connected.some((c) => networkOf(r.nextHop, c.mask) === c.net)) continue;
    const len = maskLen(r.mask)!;
    out.push({ code: len === 0 ? 'S*' : 'S', net: r.net, len, text: `[1/0] via ${fmtIp(r.nextHop)}` });
  }
  return out.sort((a, b) => a.net - b.net || a.len - b.len);
}

export function ipRoute(d: Device): string[] {
  const out = [
    'Codes: L - local, C - connected, S - static, R - RIP, M - mobile, B - BGP',
    '       D - EIGRP, EX - EIGRP external, O - OSPF, IA - OSPF inter area',
    '       N1 - OSPF NSSA external type 1, N2 - OSPF NSSA external type 2',
    '       E1 - OSPF external type 1, E2 - OSPF external type 2, E - EGP',
    '       i - IS-IS, L1 - IS-IS level-1, L2 - IS-IS level-2, ia - IS-IS inter area',
    '       * - candidate default, U - per-user static route, o - ODR',
    '       P - periodic downloaded static route',
    '',
  ];
  const entries = routeEntries(d);
  const def = entries.find((e) => e.code === 'S*');
  out.push(
    def
      ? `Gateway of last resort is ${def.text.replace('[1/0] via ', '')} to network 0.0.0.0`
      : 'Gateway of last resort is not set',
    '',
  );
  const groups = new Map<string, RouteEntry[]>();
  for (const e of entries) {
    const major = e.len === 0 || e.len < classfulLen(e.net) ? `flat:${e.net}/${e.len}` : String(networkOf(e.net, lenToMask(classfulLen(e.net))));
    groups.set(major, [...(groups.get(major) ?? []), e]);
  }
  for (const [key, list] of groups) {
    const first = list[0];
    const cl = classfulLen(first.net);
    if (key.startsWith('flat:') || (list.length === 1 && first.len === cl)) {
      for (const e of list) out.push(`${e.code.padEnd(5)}${fmtIp(e.net)}/${e.len} ${e.text}`);
      continue;
    }
    const masks = new Set(list.map((e) => e.len));
    const major = fmtIp(networkOf(first.net, lenToMask(cl)));
    if (masks.size === 1) {
      out.push(`     ${major}/${first.len} is subnetted, ${list.length} subnets`);
      for (const e of list) out.push(`${e.code.padEnd(8)}${fmtIp(e.net)} ${e.text}`);
    } else {
      out.push(`     ${major}/${cl} is variably subnetted, ${list.length} subnets, ${masks.size} masks`);
      for (const e of list) out.push(`${e.code.padEnd(8)}${fmtIp(e.net)}/${e.len} ${e.text}`);
    }
  }
  return out;
}

function accessPortsByVlan(d: Device): Map<number, string[]> {
  const map = new Map<number, string[]>();
  for (const i of d.ifaces) {
    if (i.kind !== 'switchport' || i.sw!.mode === 'trunk') continue;
    map.set(i.sw!.accessVlan, [...(map.get(i.sw!.accessVlan) ?? []), shortName(i.name)]);
  }
  return map;
}

function vlanTable(d: Device): string[] {
  const out = [
    'VLAN Name                             Status    Ports',
    '---- -------------------------------- --------- -------------------------------',
  ];
  const ports = accessPortsByVlan(d);
  for (const [id, name] of d.vlans) {
    const list = ports.get(id) ?? [];
    const chunks: string[] = [];
    for (let k = 0; k < list.length; k += 4) chunks.push(list.slice(k, k + 4).join(', '));
    out.push(`${String(id).padEnd(5)}${name.padEnd(33)}${'active'.padEnd(10)}${chunks[0] ?? ''}`);
    for (const c of chunks.slice(1)) out.push(' '.repeat(48) + c);
  }
  return out;
}

export const vlanBrief = (d: Device): string[] => [...vlanTable(d), ''];

export function vlanFull(d: Device): string[] {
  const out = [...vlanTable(d), ''];
  out.push(
    'VLAN Type  SAID       MTU   Parent RingNo BridgeNo Stp  BrdgMode Trans1 Trans2',
    '---- ----- ---------- ----- ------ ------ -------- ---- -------- ------ ------',
  );
  const types: Record<number, [string, string]> = {
    1002: ['fddi', '-'],
    1003: ['tr', '-'],
    1004: ['fdnet', 'ieee'],
    1005: ['trnet', 'ibm'],
  };
  for (const id of d.vlans.keys()) {
    const [type, stp] = types[id] ?? ['enet', '-'];
    const said = String(100000 + id);
    out.push(
      `${String(id).padEnd(5)}${type.padEnd(6)}${said.padEnd(11)}1500  -      -      -        ${stp.padEnd(5)}-        0      0`,
    );
  }
  out.push(
    '',
    'Remote SPAN VLANs',
    '------------------------------------------------------------------------------',
    '',
    '',
    'Primary Secondary Type              Ports',
    '------- --------- ----------------- ------------------------------------------',
    '',
  );
  return out;
}

export function interfacesTrunk(d: Device): string[] {
  const trunks = d.ifaces.filter(
    (i) => i.kind === 'switchport' && i.sw!.mode === 'trunk' && d.state(i).protocol === 'up',
  );
  if (!trunks.length) return [];
  const existing = [...d.vlans.keys()].filter((v) => v < 1002);
  const out = ['Port        Mode         Encapsulation  Status        Native vlan'];
  for (const t of trunks) {
    out.push(`${shortName(t.name).padEnd(12)}${'on'.padEnd(13)}${'802.1q'.padEnd(15)}${'trunking'.padEnd(14)}1`);
  }
  const section = (title: string, f: (i: Iface) => string) => {
    out.push('', `Port        ${title}`);
    for (const t of trunks) out.push(`${shortName(t.name).padEnd(12)}${f(t)}`);
  };
  const active = (i: Iface) => fmtVlanList(existing.filter((v) => parseVlanList(i.sw!.allowed).has(v)));
  section('Vlans allowed on trunk', (i) => i.sw!.allowed ?? '1-1005');
  section('Vlans allowed and active in management domain', active);
  section('Vlans in spanning tree forwarding state and not pruned', active);
  out.push('');
  return out;
}

export function interfacesStatus(d: Device): string[] {
  const out = ['Port      Name               Status       Vlan       Duplex  Speed Type'];
  for (const i of d.ifaces.filter((x) => x.kind === 'switchport')) {
    const st = d.state(i);
    const status = i.shutdown ? 'disabled' : st.protocol === 'up' ? 'connected' : 'notconnect';
    const vlan = i.sw!.mode === 'trunk' ? 'trunk' : String(i.sw!.accessVlan);
    const up = status === 'connected';
    const duplex = i.duplex === 'auto' ? (up ? 'a-full' : 'auto') : i.duplex;
    const speed = i.speed === 'auto' ? (up ? `a-${i.maxSpeed}` : 'auto') : i.speed;
    const type = i.maxSpeed === 1000 ? '10/100/1000BaseTX' : '10/100BaseTX';
    out.push(
      `${shortName(i.name).padEnd(10)}${(i.description ?? '').slice(0, 18).padEnd(19)}${status.padEnd(13)}${vlan.padEnd(11)}${duplex.padEnd(8)}${speed.padEnd(speed.length >= 6 ? 7 : 6)}${type}`,
    );
  }
  return out;
}

export function interfaceSwitchport(d: Device, i: Iface): string[] {
  const sw = i.sw!;
  const up = d.state(i).protocol === 'up';
  const admin = sw.mode === 'dynamic' ? 'dynamic auto' : sw.mode === 'access' ? 'static access' : 'trunk';
  const oper = !up ? 'down' : sw.mode === 'trunk' ? 'trunk' : 'static access';
  const vlanName = sw.accessVlan === 1 ? 'default' : d.vlans.get(sw.accessVlan) ?? 'Inactive';
  return [
    `Name: ${shortName(i.name)}`,
    'Switchport: Enabled',
    `Administrative Mode: ${admin}`,
    `Operational Mode: ${oper}`,
    'Administrative Trunking Encapsulation: dot1q',
    `Operational Trunking Encapsulation: ${oper === 'trunk' ? 'dot1q' : 'native'}`,
    'Negotiation of Trunking: On',
    `Access Mode VLAN: ${sw.accessVlan} (${vlanName})`,
    'Trunking Native Mode VLAN: 1 (default)',
    'Voice VLAN: none',
    'Administrative private-vlan host-association: none',
    'Administrative private-vlan mapping: none',
    'Administrative private-vlan trunk native VLAN: none',
    'Administrative private-vlan trunk encapsulation: dot1q',
    'Administrative private-vlan trunk normal VLANs: none',
    'Administrative private-vlan trunk private VLANs: none',
    'Operational private-vlan: none',
    `Trunking VLANs Enabled: ${sw.allowed ?? 'ALL'}`,
    'Pruning VLANs Enabled: 2-1001',
    'Capture Mode Disabled',
    'Capture VLANs Allowed: ALL',
    '',
    'Protected: false',
    'Appliance trust: none',
  ];
}

export function ping(d: Device, addr: number): string[] {
  let result = { ok: false, newArp: false };
  if (d.network) {
    result = d.network.pingFrom(d, addr);
  } else {
    const own = d.ownsIp(addr);
    result.ok = !!own && d.state(own).protocol === 'up';
  }
  // Packet Tracer perd le premier écho pendant la résolution ARP d'un nouveau voisin.
  const marks = !result.ok ? '.....' : result.newArp ? '.!!!!' : '!!!!!';
  const received = [...marks].filter((c) => c === '!').length;
  return [
    'Type escape sequence to abort.',
    `Sending 5, 100-byte ICMP Echos to ${fmtIp(addr)}, timeout is 2 seconds:`,
    marks,
    received
      ? `Success rate is ${received * 20} percent (${received}/5), round-trip min/avg/max = 0/0/1 ms`
      : 'Success rate is 0 percent (0/5)',
    '',
  ];
}

export function natTranslations(d: Device): string[] {
  if (!d.natTable.length) return [];
  const out = ['Pro  Inside global     Inside local       Outside local      Outside global'];
  for (const t of d.natTable) {
    const g = `${fmtIp(t.insideGlobal)}:${t.id}`;
    const l = `${fmtIp(t.insideLocal)}:${t.id}`;
    const o = `${fmtIp(t.outside)}:${t.id}`;
    out.push(`icmp ${g.padEnd(18)}${l.padEnd(19)}${o.padEnd(19)}${o}`);
  }
  out.push('');
  return out;
}
