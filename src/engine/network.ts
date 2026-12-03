import { Device, parseVlanList, type NatTranslation, type PingResult } from './device';
import { maskLen, networkOf } from './ip';

export class PcHost {
  readonly kind = 'pc';
  constructor(
    readonly id: string,
    public ip: number | null,
    public mask: number,
    public gateway: number | null,
  ) {}
}

export type NetNode = Device | PcHost;

export interface Endpoint {
  node: string;
  iface: string;
}

interface L3If {
  node: string;
  name: string;
  ip: number;
  mask: number;
  seg: string;
  natInside: boolean;
  natOutside: boolean;
}

interface Delivery {
  ok: boolean;
  node?: string;
  src?: number;
  /** Adresse source avant toute traduction NAT. */
  origin?: number;
  newArp: boolean;
}

const PC_IFACE = 'FastEthernet0';

export class Network {
  private readonly arp = new Set<string>();
  private icmpId = 0;

  constructor(
    readonly nodes: Map<string, NetNode>,
    readonly links: [Endpoint, Endpoint][],
  ) {
    for (const [id, n] of nodes) {
      if (n instanceof Device) {
        n.network = this;
        n.peerUp = (iface) => this.peerUp(id, iface);
      }
    }
  }

  private idOf(d: NetNode): string {
    for (const [id, n] of this.nodes) if (n === d) return id;
    throw new Error('Équipement absent de la topologie');
  }

  peerOf(node: string, iface: string): Endpoint | undefined {
    const low = iface.toLowerCase();
    for (const [a, b] of this.links) {
      if (a.node === node && a.iface.toLowerCase() === low) return b;
      if (b.node === node && b.iface.toLowerCase() === low) return a;
    }
    return undefined;
  }

  private adminUp(e: Endpoint): boolean {
    const n = this.nodes.get(e.node);
    if (!n) return false;
    if (n instanceof PcHost) return true;
    const i = n.find(e.iface);
    return !!i && !i.shutdown;
  }

  peerUp(node: string, iface: string): boolean {
    const peer = this.peerOf(node, iface);
    return !!peer && this.adminUp(peer);
  }

  private l3(): L3If[] {
    const parent = new Map<string, string>();
    const find = (k: string): string => {
      let r = k;
      while (parent.has(r) && parent.get(r) !== r) r = parent.get(r)!;
      parent.set(k, r);
      return r;
    };
    const union = (a: string, b: string) => {
      const ra = find(a);
      const rb = find(b);
      if (ra !== rb) parent.set(ra, rb);
    };
    const tags = new Set<number>([0]);
    for (const n of this.nodes.values()) {
      if (!(n instanceof Device)) continue;
      for (const v of n.vlans.keys()) tags.add(v);
      for (const i of n.ifaces) if (i.encapsulation !== null) tags.add(i.encapsulation);
    }
    for (const [a, b] of this.links) {
      if (!this.adminUp(a) || !this.adminUp(b)) continue;
      for (const v of tags) union(`${a.node}|${a.iface.toLowerCase()}|${v}`, `${b.node}|${b.iface.toLowerCase()}|${v}`);
    }
    for (const [id, n] of this.nodes) {
      if (!(n instanceof Device) || n.kind !== 'switch') continue;
      for (const i of n.ifaces) {
        if (i.kind !== 'switchport' || n.state(i).protocol !== 'up') continue;
        const port = `${id}|${i.name.toLowerCase()}`;
        if (i.sw!.mode === 'trunk') {
          union(`${port}|0`, `${id}|vlan|1`);
          const allowed = parseVlanList(i.sw!.allowed);
          for (const v of n.vlans.keys()) if (allowed.has(v)) union(`${port}|${v}`, `${id}|vlan|${v}`);
        } else if (n.vlans.has(i.sw!.accessVlan)) {
          union(`${port}|0`, `${id}|vlan|${i.sw!.accessVlan}`);
        }
      }
    }
    const out: L3If[] = [];
    for (const [id, n] of this.nodes) {
      if (n instanceof PcHost) {
        if (n.ip !== null) {
          out.push({ node: id, name: PC_IFACE, ip: n.ip, mask: n.mask, seg: find(`${id}|${PC_IFACE.toLowerCase()}|0`), natInside: false, natOutside: false });
        }
        continue;
      }
      for (const i of n.ifaces) {
        if (!i.ip || n.state(i).protocol !== 'up') continue;
        let key: string;
        if (i.kind === 'subif') {
          if (i.encapsulation === null) continue;
          key = `${id}|${i.parent!.toLowerCase()}|${i.encapsulation}`;
        } else if (i.kind === 'svi') {
          key = `${id}|vlan|${i.name.slice(4)}`;
        } else {
          key = `${id}|${i.name.toLowerCase()}|0`;
        }
        out.push({ node: id, name: i.name, ip: i.ip.addr, mask: i.ip.mask, seg: find(key), natInside: i.natInside, natOutside: i.natOutside });
      }
    }
    return out;
  }

  private route(node: string, dst: number, l3: L3If[]): { egress: L3If; nextHop: number } | null {
    const mine = l3.filter((x) => x.node === node);
    const onLink = (addr: number) => mine.find((x) => networkOf(addr, x.mask) === networkOf(x.ip, x.mask));
    let best: { len: number; egress: L3If; nextHop: number } | null = null;
    const offer = (len: number, egress: L3If | undefined, nextHop: number) => {
      if (egress && (!best || len > best.len)) best = { len, egress, nextHop };
    };
    for (const x of mine) {
      if (networkOf(dst, x.mask) === networkOf(x.ip, x.mask)) offer(maskLen(x.mask)!, x, dst);
    }
    const n = this.nodes.get(node)!;
    if (n instanceof PcHost) {
      if (n.gateway !== null) offer(-1, onLink(n.gateway), n.gateway);
    } else if (n.kind === 'router') {
      for (const r of n.routes) {
        if (networkOf(dst, r.mask) === r.net) offer(maskLen(r.mask)!, onLink(r.nextHop), r.nextHop);
      }
    }
    return best;
  }

  private forward(from: string, dst: number, dryRun: boolean, scratch: Map<string, NatTranslation[]>, local?: number): Delivery {
    const l3 = this.l3();
    const table = (id: string, d: Device) => (dryRun ? (scratch.get(id) ?? scratch.set(id, [...d.natTable]).get(id)!) : d.natTable);
    let node = from;
    let ingress: L3If | null = null;
    let src: number | null = null;
    let origin: number | null = null;
    let target = dst;
    let newArp = false;
    for (let ttl = 0; ttl < 16; ttl++) {
      const n = this.nodes.get(node)!;
      if (n instanceof Device && ingress?.natOutside) {
        const t = table(node, n).find((e) => e.insideGlobal === target && (local === undefined || e.insideLocal === local));
        if (t) target = t.insideLocal;
      }
      if (l3.some((x) => x.node === node && x.ip === target)) return { ok: true, node, src: src ?? target, origin: origin ?? target, newArp };
      const r = this.route(node, target, l3);
      if (!r) return { ok: false, newArp };
      src ??= r.egress.ip;
      origin ??= r.egress.ip;
      if (n instanceof Device && ingress?.natInside && r.egress.natOutside) {
        const rule = n.nat.find((x) => x.iface.toLowerCase() === r.egress.name.toLowerCase());
        const acl = rule ? n.acls.get(rule.list) : undefined;
        if (acl?.some((e) => ((src! & ~e.wildcard) >>> 0) === e.net)) {
          const id = dryRun ? 0 : ++this.icmpId;
          table(node, n).push({ insideLocal: src, insideGlobal: r.egress.ip, outside: target, id });
          src = r.egress.ip;
        }
      }
      const next = l3.find((x) => x.seg === r.egress.seg && x.ip === r.nextHop && x.node !== node);
      if (!next) return { ok: false, newArp };
      const key = `${node}|${r.nextHop}`;
      if (!this.arp.has(key)) {
        newArp = true;
        if (!dryRun) this.arp.add(key);
      }
      node = next.node;
      ingress = next;
    }
    return { ok: false, newArp };
  }

  ping(from: string, dst: number, dryRun = false): PingResult {
    const scratch = new Map<string, NatTranslation[]>();
    const req = this.forward(from, dst, dryRun, scratch);
    if (!req.ok) return { ok: false, newArp: req.newArp };
    if (req.node === from) return { ok: true, newArp: false };
    const rep = this.forward(req.node!, req.src!, dryRun, scratch, req.origin);
    return { ok: rep.ok && rep.node === from, newArp: req.newArp || rep.newArp };
  }

  pingFrom(d: Device, addr: number): PingResult {
    return this.ping(this.idOf(d), addr);
  }
}
