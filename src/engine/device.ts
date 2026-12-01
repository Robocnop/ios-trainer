import { sameSubnet } from './ip';
import type { DeviceKind, PortKind } from './types';

export interface IpAddr {
  addr: number;
  mask: number;
}

export interface SwitchportCfg {
  mode: 'dynamic' | 'access' | 'trunk';
  accessVlan: number;
  allowed: string | null;
}

export interface Iface {
  name: string;
  kind: PortKind;
  ip: IpAddr | null;
  ipMethod: 'unset' | 'manual';
  description: string | null;
  shutdown: boolean;
  connected: boolean;
  natInside: boolean;
  natOutside: boolean;
  speed: string;
  duplex: string;
  maxSpeed: number;
  encapsulation: number | null;
  sw: SwitchportCfg | null;
  parent: string | null;
}

export interface LineCfg {
  password: string | null;
  login: 'none' | 'login' | 'local';
  transport: string | null;
}

export interface Route {
  net: number;
  mask: number;
  nextHop: number;
}

export interface AclEntry {
  net: number;
  wildcard: number;
}

export interface NatRule {
  list: number;
  iface: string;
  overload: boolean;
}

export type LinkStatus = 'up' | 'down' | 'administratively down';

export interface IfaceState {
  status: LinkStatus;
  protocol: 'up' | 'down';
}

export interface NatTranslation {
  insideLocal: number;
  insideGlobal: number;
  outside: number;
  id: number;
}

export interface PingResult {
  ok: boolean;
  newArp: boolean;
}

export interface NetworkLike {
  pingFrom(d: Device, addr: number): PingResult;
}

export interface DeviceOptions {
  hostname?: string;
  connected?: string[];
}

export const DEFAULT_VLANS: [number, string][] = [
  [1, 'default'],
  [1002, 'fddi-default'],
  [1003, 'token-ring-default'],
  [1004, 'fddinet-default'],
  [1005, 'trnet-default'],
];

export const defaultVlanName = (id: number): string => `VLAN${String(id).padStart(4, '0')}`;

export function parseVlanList(s: string | null): Set<number> {
  const out = new Set<number>();
  if (s === null) {
    for (let v = 1; v <= 4094; v++) out.add(v);
    return out;
  }
  for (const part of s.split(',')) {
    const [a, b] = part.split('-').map(Number);
    for (let v = a; v <= (b ?? a); v++) out.add(v);
  }
  return out;
}

export function fmtVlanList(ids: number[]): string {
  const sorted = [...new Set(ids)].sort((a, b) => a - b);
  const parts: string[] = [];
  for (let i = 0; i < sorted.length; i++) {
    let j = i;
    while (j + 1 < sorted.length && sorted[j + 1] === sorted[j] + 1) j++;
    parts.push(j > i ? `${sorted[i]}-${sorted[j]}` : String(sorted[i]));
    i = j;
  }
  return parts.join(',');
}

function newIface(name: string, kind: PortKind, over: Partial<Iface> = {}): Iface {
  return {
    name,
    kind,
    ip: null,
    ipMethod: 'unset',
    description: null,
    shutdown: false,
    connected: false,
    natInside: false,
    natOutside: false,
    speed: 'auto',
    duplex: 'auto',
    maxSpeed: 1000,
    encapsulation: null,
    sw: kind === 'switchport' ? { mode: 'dynamic', accessVlan: 1, allowed: null } : null,
    parent: null,
    ...over,
  };
}

const ifaceOrder = (name: string): number[] => {
  const type = name.startsWith('Fast') ? 0 : name.startsWith('Gigabit') ? 1 : 2;
  return [type, ...(name.match(/\d+/g) ?? []).map(Number)];
};

function compareIfaces(a: Iface, b: Iface): number {
  const x = ifaceOrder(a.name);
  const y = ifaceOrder(b.name);
  for (let i = 0; i < Math.max(x.length, y.length); i++) {
    const d = (x[i] ?? -1) - (y[i] ?? -1);
    if (d) return d;
  }
  return 0;
}

export class Device {
  hostname: string;
  enableSecret: string | null = null;
  enablePassword: string | null = null;
  domainName: string | null = null;
  rsaBits: number | null = null;
  sshVersion: number | null = null;
  users = new Map<string, string>();
  routes: Route[] = [];
  acls = new Map<number, AclEntry[]>();
  nat: NatRule[] = [];
  vlans = new Map<number, string>();
  ifaces: Iface[] = [];
  con: LineCfg = { password: null, login: 'none', transport: null };
  vty: LineCfg[] = Array.from({ length: 16 }, () => ({ password: null, login: 'login' as const, transport: null }));
  startup: string[] | null = null;
  natTable: NatTranslation[] = [];
  network: NetworkLike | null = null;
  /** Renseigné par la topologie : vrai si l'équipement en face du câble n'est pas éteint. */
  peerUp: ((iface: string) => boolean) | null = null;

  private constructor(
    readonly kind: DeviceKind,
    readonly model: string,
    readonly defaultHostname: string,
  ) {
    this.hostname = defaultHostname;
  }

  static router(opts: DeviceOptions = {}): Device {
    const d = new Device('router', 'CISCO2911/K9', 'Router');
    const connected = opts.connected ?? ['GigabitEthernet0/0', 'GigabitEthernet0/1', 'GigabitEthernet0/2'];
    for (let p = 0; p < 3; p++) {
      const name = `GigabitEthernet0/${p}`;
      d.ifaces.push(newIface(name, 'routed', { shutdown: true, connected: connected.includes(name) }));
    }
    d.ifaces.push(newIface('Vlan1', 'svi', { shutdown: true }));
    if (opts.hostname) d.hostname = opts.hostname;
    return d;
  }

  static switch(opts: DeviceOptions = {}): Device {
    const d = new Device('switch', 'WS-C2960-24TT-L', 'Switch');
    const connected = opts.connected ?? ['FastEthernet0/1', 'FastEthernet0/2', 'GigabitEthernet0/1'];
    const add = (name: string, maxSpeed: number) =>
      d.ifaces.push(newIface(name, 'switchport', { maxSpeed, connected: connected.includes(name) }));
    for (let p = 1; p <= 24; p++) add(`FastEthernet0/${p}`, 100);
    for (let p = 1; p <= 2; p++) add(`GigabitEthernet0/${p}`, 1000);
    d.ifaces.push(newIface('Vlan1', 'svi', { shutdown: true }));
    for (const [id, name] of DEFAULT_VLANS) d.vlans.set(id, name);
    if (opts.hostname) d.hostname = opts.hostname;
    return d;
  }

  find(name: string): Iface | undefined {
    const low = name.toLowerCase();
    return this.ifaces.find((i) => i.name.toLowerCase() === low);
  }

  private insertSorted(i: Iface): Iface {
    this.ifaces.push(i);
    this.ifaces.sort(compareIfaces);
    return i;
  }

  ensureSvi(id: number): Iface {
    return this.find(`Vlan${id}`) ?? this.insertSorted(newIface(`Vlan${id}`, 'svi'));
  }

  ensureSub(name: string, parent: Iface): Iface {
    const canonical = parent.name + name.slice(name.indexOf('.'));
    return this.find(canonical) ?? this.insertSorted(newIface(canonical, 'subif', { parent: parent.name }));
  }

  removeIface(name: string): void {
    this.ifaces = this.ifaces.filter((i) => i.name.toLowerCase() !== name.toLowerCase());
  }

  ensureVlan(id: number): void {
    if (!this.vlans.has(id)) {
      this.vlans.set(id, defaultVlanName(id));
      this.vlans = new Map([...this.vlans].sort((a, b) => a[0] - b[0]));
    }
  }

  carries(i: Iface, vlan: number): boolean {
    if (!i.sw) return false;
    return i.sw.mode === 'trunk' ? parseVlanList(i.sw.allowed).has(vlan) : i.sw.accessVlan === vlan;
  }

  vlanActive(vlan: number): boolean {
    return this.ifaces.some(
      (i) => i.kind === 'switchport' && this.state(i).protocol === 'up' && this.carries(i, vlan),
    );
  }

  state(i: Iface): IfaceState {
    if (i.shutdown) return { status: 'administratively down', protocol: 'down' };
    const up: IfaceState = { status: 'up', protocol: 'up' };
    const down: IfaceState = { status: 'down', protocol: 'down' };
    switch (i.kind) {
      case 'subif': {
        const parent = this.find(i.parent!);
        return parent && this.state(parent).status === 'up' ? up : down;
      }
      case 'svi': {
        const v = Number(i.name.slice(4));
        if (this.kind === 'router' || !this.vlans.has(v)) return down;
        return { status: 'up', protocol: this.vlanActive(v) ? 'up' : 'down' };
      }
      default:
        return this.linkUp(i) ? up : down;
    }
  }

  linkUp(i: Iface): boolean {
    return i.connected && (this.peerUp ? this.peerUp(i.name) : true);
  }

  snapshot(): Map<string, IfaceState> {
    return new Map(this.ifaces.map((i) => [i.name, this.state(i)]));
  }

  linkMessages(before: Map<string, IfaceState>): string[] {
    const out: string[] = [];
    for (const i of this.ifaces) {
      const now = this.state(i);
      const prev = before.get(i.name);
      if (!prev) {
        if (now.status === 'up') out.push(`%LINK-5-CHANGED: Interface ${i.name}, changed state to up`);
        if (now.protocol === 'up') {
          out.push(`%LINEPROTO-5-UPDOWN: Line protocol on Interface ${i.name}, changed state to up`);
        }
        continue;
      }
      if (prev.status !== now.status) {
        out.push(`%LINK-5-CHANGED: Interface ${i.name}, changed state to ${now.status}`);
      }
      if (prev.protocol !== now.protocol) {
        out.push(`%LINEPROTO-5-UPDOWN: Line protocol on Interface ${i.name}, changed state to ${now.protocol}`);
      }
    }
    return out;
  }

  ownsIp(addr: number): Iface | undefined {
    return this.ifaces.find((i) => i.ip?.addr === addr);
  }

  overlapping(target: Iface, addr: number, mask: number): Iface | undefined {
    return this.ifaces.find(
      (i) => i !== target && i.ip && sameSubnet(i.ip.addr, i.ip.mask, addr, mask),
    );
  }
}
