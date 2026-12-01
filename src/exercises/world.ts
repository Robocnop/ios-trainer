import { Device } from '../engine/device';
import { parseIp } from '../engine/ip';
import { Network, PcHost, type Endpoint, type NetNode } from '../engine/network';
import { Session } from '../engine/session';
import type { DeviceSpec, Exercise } from './types';

export interface World {
  exercise: Exercise;
  specs: DeviceSpec[];
  nodes: Map<string, NetNode>;
  sessions: Map<string, Session>;
  network: Network | null;
}

export function deviceSpecs(ex: Exercise): DeviceSpec[] {
  if (ex.devices?.length) return ex.devices;
  const kind = ex.appareil ?? 'router';
  return [{ id: kind === 'router' ? 'R1' : 'S1', kind, setup: ex.setup }];
}

const endpoint = (s: string): Endpoint => {
  const [node, iface] = s.split(':');
  return { node, iface };
};

export function buildWorld(ex: Exercise): World {
  const specs = deviceSpecs(ex);
  const links = (ex.links ?? []).map(([a, b]) => [endpoint(a), endpoint(b)] as [Endpoint, Endpoint]);
  const nodes = new Map<string, NetNode>();
  const sessions = new Map<string, Session>();
  for (const spec of specs) {
    if (spec.kind === 'pc') {
      nodes.set(
        spec.id,
        new PcHost(spec.id, spec.ip ? parseIp(spec.ip) : null, parseIp(spec.mask ?? '255.255.255.0')!, spec.gateway ? parseIp(spec.gateway) : null),
      );
      continue;
    }
    const connected = ex.links
      ? links.flatMap(([a, b]) => [a, b]).filter((e) => e.node === spec.id).map((e) => e.iface)
      : undefined;
    const opts = { hostname: spec.hostname, connected };
    nodes.set(spec.id, spec.kind === 'router' ? Device.router(opts) : Device.switch(opts));
  }
  const network = ex.links ? new Network(nodes, links) : null;
  for (const spec of specs) {
    const n = nodes.get(spec.id);
    if (!(n instanceof Device)) continue;
    const session = new Session(n, { booted: true });
    for (const line of spec.setup ?? []) session.submit(line);
    session.events.length = 0;
    session.lastOutcome = null;
    sessions.set(spec.id, session);
  }
  return { exercise: ex, specs, nodes, sessions, network };
}

/** Rejoue la correction officielle dans un monde neuf (utilisé par les tests et l'affichage « solution »). */
export function correctionLines(ex: Exercise): Record<string, string[]> {
  if (Array.isArray(ex.correction)) return { [deviceSpecs(ex).find((s) => s.kind !== 'pc')!.id]: ex.correction };
  return ex.correction;
}
