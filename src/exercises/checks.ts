import { Device, parseVlanList } from '../engine/device';
import { parseIp } from '../engine/ip';
import { PcHost } from '../engine/network';
import type { Outcome } from '../engine/session';
import { configBody } from '../engine/show';
import type { DeviceCheck, Exercise, Expected } from './types';
import type { World } from './world';

const ip = (s: string) => parseIp(s)!;
const sameRoute = (r: { net: number; mask: number; nextHop: number }, c: { net: string; mask: string; nextHop: string }) =>
  r.net === ip(c.net) && r.mask === ip(c.mask) && r.nextHop === ip(c.nextHop);

function check(d: Device, c: DeviceCheck, world: World): boolean {
  const iface = 'iface' in c ? d.find(c.iface) : undefined;
  switch (c.type) {
    case 'hostname':
      return d.hostname === c.value;
    case 'ifaceIp':
      return !!iface?.ip && iface.ip.addr === ip(c.ip) && iface.ip.mask === ip(c.mask);
    case 'ifaceUp':
      return !!iface && !iface.shutdown;
    case 'enablePass':
      return d.enableSecret === c.value || (d.enableSecret === null && d.enablePassword === c.value);
    case 'console':
      return d.con.password === c.password && d.con.login === 'login';
    case 'description':
      return !!iface?.description?.trim();
    case 'domain':
      return d.domainName?.toLowerCase() === c.value.toLowerCase();
    case 'rsa':
      return (d.rsaBits ?? 0) >= c.min;
    case 'sshVersion':
      return d.sshVersion === c.value;
    case 'user':
      return d.users.get(c.name) === c.password;
    case 'vty':
      return d.vty.slice(0, 5).every((l) => (!c.login || l.login === c.login) && (!c.transport || l.transport === c.transport));
    case 'route':
      return d.routes.some((r) => sameRoute(r, c));
    case 'noRoute':
      return !d.routes.some((r) => sameRoute(r, c));
    case 'acl':
      return (d.acls.get(c.list) ?? []).some((e) => e.net === ip(c.net) && e.wildcard === ip(c.wildcard));
    case 'nat':
      return !!iface && (c.side === 'inside' ? iface.natInside : iface.natOutside);
    case 'natOverload':
      return d.nat.some((n) => n.list === c.list && n.overload && n.iface.toLowerCase() === c.iface.toLowerCase());
    case 'encap':
      return iface?.encapsulation === c.vlan;
    case 'vlan':
      return d.vlans.has(c.id) && (!c.name || d.vlans.get(c.id) === c.name);
    case 'access':
      return !!iface?.sw && iface.sw.mode === 'access' && iface.sw.accessVlan === c.vlan;
    case 'trunk':
      return (
        !!iface?.sw &&
        iface.sw.mode === 'trunk' &&
        (!c.allowed || [...parseVlanList(iface.sw.allowed)].join() === [...parseVlanList(c.allowed)].join())
      );
    case 'speed':
      return iface?.speed === c.value;
    case 'duplex':
      return iface?.duplex === c.value;
    case 'saved':
      return !!d.startup && d.startup.join('\n') === configBody(d).join('\n');
    case 'ping':
      return !!world.network && world.network.ping(c.from, ip(c.to), true).ok;
  }
}

export function evaluate(world: World, c: DeviceCheck): boolean {
  if (c.type === 'ping') return !!world.network && world.network.ping(c.from, ip(c.to), true).ok;
  const id = c.device ?? world.specs.find((s) => s.kind !== 'pc')!.id;
  const node = world.nodes.get(id);
  if (!node || node instanceof PcHost) return false;
  return check(node, c, world);
}

export function objectiveStates(world: World): boolean[] {
  return (world.exercise.objectifs ?? []).map((o) => evaluate(world, o.check));
}

export function flashResult(ex: Exercise, outcome: Outcome | null): boolean {
  if (outcome?.kind !== 'ok') return false;
  return (ex.attendu ?? []).some(
    (e: Expected) =>
      e.cmd === outcome.cmd.id &&
      !!e.negated === outcome.negated &&
      Object.entries(e.args ?? {}).every(([k, v]) => outcome.args[Number(k)]?.toLowerCase() === v.toLowerCase()) &&
      (e.words ?? []).every((w) => outcome.words.some((x) => x.toLowerCase() === w.toLowerCase())),
  );
}
