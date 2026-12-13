import { describe, expect, it } from 'vitest';
import {
  aggregate,
  analyse,
  direct,
  fmtIp,
  longestMatch,
  octetBin,
  overlaps,
  parseCidr,
  parseIp,
  pasChain,
  stepsPas,
  pcProblem,
  prefixForHosts,
  qualify,
  split,
  vlsm,
  wildcardOf,
  type Cidr,
} from '../src/ipcalc/calc';

const ip = (s: string) => parseIp(s)!;
const cidr = (s: string) => parseCidr(s) as Cidr;
const a = (s: string) => {
  const c = cidr(s);
  return analyse(c.ip, c.prefix);
};

/** Les exercices corrigés du cours « Adressage IPv4 » (§11) servent de référence. */
describe('exercices corrigés du cours', () => {
  it('11.1 conversion binaire', () => {
    expect([192, 168, 1, 254, 224, 240, 252].map(octetBin)).toEqual([
      '11000000', '10101000', '00000001', '11111110', '11100000', '11110000', '11111100',
    ]);
  });

  it('11.2 identifier les plages', () => {
    const k = (s: string) => qualify(ip(s)).kind;
    expect(k('10.4.5.6')).toBe('privee');
    expect(k('172.20.1.1')).toBe('privee');
    expect(k('172.32.1.1')).toBe('publique');
    expect(k('192.168.5.10')).toBe('privee');
    expect(k('8.8.8.8')).toBe('publique');
    expect(k('127.0.0.1')).toBe('loopback');
    expect(k('169.254.8.9')).toBe('apipa');
    expect(k('224.0.0.1')).toBe('multicast');
    expect(k('255.255.255.255')).toBe('broadcast-limite');
  });

  it('11.3 192.168.10.34/27', () => {
    const r = a('192.168.10.34/27');
    expect(r.cls).toBe('C');
    expect(fmtIp(r.mask)).toBe('255.255.255.224');
    expect(r.block).toBe(32);
    expect(fmtIp(r.network)).toBe('192.168.10.32');
    expect(fmtIp(r.broadcast)).toBe('192.168.10.63');
    expect([fmtIp(r.first), fmtIp(r.last)]).toEqual(['192.168.10.33', '192.168.10.62']);
    expect([r.total, r.usable]).toEqual([32, 30]);
    expect(r.kind).toBe('privee');
  });

  it('11.4 192.168.1.130/26 : deuxième hôte utilisable', () => {
    const r = a('192.168.1.130/26');
    expect(fmtIp(r.network)).toBe('192.168.1.128');
    expect(fmtIp(r.broadcast)).toBe('192.168.1.191');
    expect(r.role).toBe('hote');
    expect(r.hostRank).toBe(2);
    expect(r.borrowed).toBe(2);
  });

  it('11.5 172.16.18.45/20', () => {
    const r = a('172.16.18.45/20');
    expect(r.cls).toBe('B');
    expect(r.borrowed).toBe(4);
    expect(fmtIp(r.mask)).toBe('255.255.240.0');
    expect(r.octet).toBe(2);
    expect(r.block).toBe(16);
    expect(fmtIp(r.network)).toBe('172.16.16.0');
    expect(fmtIp(r.broadcast)).toBe('172.16.31.255');
    expect([fmtIp(r.first), fmtIp(r.last)]).toEqual(['172.16.16.1', '172.16.31.254']);
    expect(r.usable).toBe(4094);
  });

  it('11.6 10.12.5.200/13', () => {
    const r = a('10.12.5.200/13');
    expect(r.borrowed).toBe(5);
    expect(fmtIp(r.mask)).toBe('255.248.0.0');
    expect(r.octet).toBe(1);
    expect(r.block).toBe(8);
    expect(fmtIp(r.network)).toBe('10.8.0.0');
    expect(fmtIp(r.broadcast)).toBe('10.15.255.255');
    expect([r.total, r.usable]).toEqual([524288, 524286]);
  });

  it('11.7 même réseau ou routeur ?', () => {
    const d = (x: string, y: string) => direct(cidr(x), cidr(y)).ok;
    expect(d('192.168.1.10/24', '192.168.1.200/24')).toBe(true);
    expect(d('192.168.1.10/25', '192.168.1.200/25')).toBe(false);
    expect(d('10.0.4.10/22', '10.0.7.200/22')).toBe(true);
    expect(d('10.0.4.10/23', '10.0.7.200/23')).toBe(false);
  });

  it('11.8 découpage en 8 sous-réseaux', () => {
    const s = split(ip('192.168.20.0'), 24, 8)!;
    expect(s.prefix).toBe(27);
    expect(s.subnets.slice(0, 2).map(fmtIp)).toEqual(['192.168.20.0', '192.168.20.32']);
  });

  it('11.9 préfixe pour 500 hôtes', () => {
    expect(prefixForHosts(500)).toBe(23);
    expect(prefixForHosts(254)).toBe(24);
    expect(prefixForHosts(2)).toBe(30);
  });

  it('11.10 VLSM complet', () => {
    const r = vlsm(ip('192.168.100.0'), 24, [
      { name: 'A', hosts: 60 },
      { name: 'B', hosts: 30 },
      { name: 'C', hosts: 12 },
      { name: 'D', hosts: 2 },
    ])!;
    expect(r.allocs.map((x) => `${fmtIp(x.network)}/${x.prefix}`)).toEqual([
      '192.168.100.0/26', '192.168.100.64/27', '192.168.100.96/28', '192.168.100.112/30',
    ]);
    expect(fmtIp(r.next)).toBe('192.168.100.116');
  });

  it('7.3 VLSM : le plus grand d’abord, même si les besoins sont donnés dans le désordre', () => {
    const r = vlsm(ip('192.168.50.0'), 24, [
      { name: 'lien', hosts: 2 },
      { name: 'C', hosts: 25 },
      { name: 'A', hosts: 100 },
      { name: 'B', hosts: 50 },
    ])!;
    expect(r.allocs.map((x) => `${x.name} ${fmtIp(x.network)}/${x.prefix}`)).toEqual([
      'A 192.168.50.0/25', 'B 192.168.50.128/26', 'C 192.168.50.192/27', 'lien 192.168.50.224/30',
    ]);
    expect(vlsm(ip('192.168.50.0'), 24, [{ name: 'X', hosts: 300 }])).toBeNull();
  });

  it('11.11 adresse spéciale ou hôte valide', () => {
    expect(a('192.168.40.64/26').role).toBe('reseau');
    expect(a('192.168.40.65/26').role).toBe('hote');
    expect(a('192.168.40.126/26').role).toBe('hote');
    expect(a('192.168.40.127/26').role).toBe('broadcast');
  });

  it('11.12 agrégation', () => {
    const r = aggregate(['192.168.8.0/24', '192.168.9.0/24', '192.168.10.0/24', '192.168.11.0/24'].map(cidr))!;
    expect(`${fmtIp(r.ip)}/${r.prefix}`).toBe('192.168.8.0/22');
    expect(aggregate(['192.168.9.0/24', '192.168.10.0/24'].map(cidr))).toBeNull();
    expect(aggregate(['192.168.8.0/24', '192.168.10.0/24'].map(cidr))).toBeNull();
    const s = aggregate(['10.10.0.0/24', '10.10.1.0/24', '10.10.2.0/24', '10.10.3.0/24'].map(cidr))!;
    expect(`${fmtIp(s.ip)}/${s.prefix}`).toBe('10.10.0.0/22');
  });

  it('11.13 192.168.200.14/28 : dernier hôte avant le broadcast', () => {
    const r = a('192.168.200.14/28');
    expect(fmtIp(r.network)).toBe('192.168.200.0');
    expect(fmtIp(r.broadcast)).toBe('192.168.200.15');
    expect(r.role).toBe('hote');
    expect(r.last).toBe(r.ip);
  });

  it('11.14 /31 : les deux adresses sont utilisables', () => {
    const r = a('10.0.0.0/31');
    expect(r.usable).toBe(2);
    expect([fmtIp(r.first), fmtIp(r.last)]).toEqual(['10.0.0.0', '10.0.0.1']);
    expect(r.role).toBe('p2p');
  });

  it('11.15 diagnostic DHCP', () => {
    expect(pcProblem(ip('169.254.23.8'), 16, null)).toBe('apipa');
  });

  it('11.16 chevauchement', () => {
    expect(overlaps(cidr('192.168.10.0/25'), cidr('192.168.10.64/26'))).toBe(true);
    expect(overlaps(cidr('192.168.10.0/26'), cidr('192.168.10.64/26'))).toBe(false);
  });

  it('8.4 route la plus spécifique', () => {
    const routes = [
      { net: ip('10.0.0.0'), prefix: 8, via: 'R1' },
      { net: ip('10.10.0.0'), prefix: 16, via: 'R2' },
      { net: ip('10.10.20.0'), prefix: 24, via: 'R3' },
      { net: 0, prefix: 0, via: 'Internet' },
    ];
    expect(longestMatch(routes, ip('10.10.20.45'))!.via).toBe('R3');
    expect(longestMatch(routes, ip('10.11.0.1'))!.via).toBe('R1');
    expect(longestMatch(routes, ip('8.8.8.8'))!.via).toBe('Internet');
  });
});

describe('saisie et cas limites', () => {
  it('accepte /n, masque pointé et les deux séparateurs', () => {
    for (const s of ['192.168.1.130/26', '192.168.1.130 255.255.255.192', '192.168.1.130/255.255.255.192', ' 192.168.1.130 / 26 ']) {
      expect(parseCidr(s)).toEqual({ ip: ip('192.168.1.130'), prefix: 26 });
    }
  });

  it('refuse un masque non contigu et explique pourquoi', () => {
    expect(parseCidr('10.0.0.1 255.0.255.0')).toMatch(/contigus/);
    expect(parseCidr('10.0.0.256/8')).toMatch(/n'est pas une adresse/);
    expect(parseCidr('10.0.0.1/33')).toMatch(/ni un préfixe/);
  });

  it('wildcard = complément du masque', () => {
    expect(fmtIp(wildcardOf(24))).toBe('0.0.0.255');
    expect(fmtIp(wildcardOf(27))).toBe('0.0.0.31');
    expect(fmtIp(wildcardOf(20))).toBe('0.0.15.255');
    expect(fmtIp(wildcardOf(32))).toBe('0.0.0.0');
  });

  it('préfixes alignés sur un octet : bloc de 1 dans le dernier octet à 255', () => {
    const r = a('172.16.5.9/16');
    expect(r.octet).toBe(1);
    expect(r.block).toBe(1);
    expect(fmtIp(r.network)).toBe('172.16.0.0');
    expect(a('192.168.1.7/32').role).toBe('hote-unique');
  });

  it('la méthode affiche 9 étapes cohérentes avec le résultat', () => {
    const r = a('192.168.1.130/26');
    expect(r.steps).toHaveLength(9);
    expect(r.steps[3].detail).toBe('256 − 192 = 64.');
    expect(r.steps[4].detail).toContain('128–191');
  });

  it('pour toute adresse, réseau et broadcast encadrent l’adresse et respectent le bloc', () => {
    let x = 99;
    for (let i = 0; i < 2000; i++) {
      x = (x * 1103515245 + 12345) >>> 0;
      const p = 1 + (i % 31);
      const r = analyse(x, p);
      expect(r.network <= x && x <= r.broadcast).toBe(true);
      expect(r.broadcast - r.network + 1).toBe(r.total);
      expect(r.blockEnd - r.blockStart + 1).toBe(r.block);
    }
  });
});

describe('méthode du pas (5 étapes)', () => {
  const steps = (cidr: string) => {
    const c = parseCidr(cidr) as { ip: number; prefix: number };
    return stepsPas(analyse(c.ip, c.prefix)).map((s) => s.detail);
  };

  it('au-dessus de /24 : 172.19.246.91/27', () => {
    const d = steps('172.19.246.91/27');
    expect(d[0]).toContain('/30=4 /29=8 /28=16 /27=32');
    expect(d[0]).toContain('pas = 32');
    expect(d[1]).toContain('256 − 32 = 224');
    expect(d[2]).toContain('Je calcule sur 91');
    expect(d[3]).toContain('91 ÷ 32 = 2,84 → 2');
    expect(d[3]).toContain('2 × 32 = 64');
    expect(d[3]).toContain('172.19.246.64');
    expect(d[4]).toContain('64 + 32 − 1 = 95');
    expect(d[4]).toContain('95 − 1 = 94');
    expect(d[4]).toContain('64 ≤ 91 ≤ 95');
  });

  it('en dessous de /24 : 10.14.201.6/22', () => {
    const d = steps('10.14.201.6/22');
    expect(d[0]).toContain('/24=256');
    expect(d[0]).toContain('/23=2 /22=4');
    expect(d[1]).toContain('256 − 4 = 252');
    expect(d[1]).toContain('255.255.252.0');
    expect(d[3]).toContain('201 ÷ 4 = 50,25 → 50');
    expect(d[3]).toContain('10.14.200.0');
    expect(d[4]).toContain('200 + 4 − 1 = 203');
    expect(d[4]).toContain('10.14.200.1');
    expect(d[4]).toContain('10.14.203.255');
    expect(d[4]).toContain('10.14.203.254');
    expect(d[4]).toContain('200 ≤ 201 ≤ 203');
  });

  it('/24 et /16 : aucun calcul ; /31 et /32 : cas particuliers', () => {
    expect(steps('192.168.1.10/24')[0]).toContain('aucun calcul');
    expect(steps('172.16.4.1/16')[3]).toContain('172.16.0.0');
    expect(steps('10.0.0.1/31')).toHaveLength(1);
    expect(steps('10.0.0.1/32')[0]).toContain('/32');
  });

  it('le pas vaut toujours la taille de bloc de l’autre méthode', () => {
    for (let p = 9; p <= 30; p++) {
      if (p % 8 === 0) continue;
      const a = analyse(parseIp('10.123.201.77')!, p);
      expect(pasChain(p, a.octet).endsWith(`/${p}=${a.block}`), `/${p}`).toBe(true);
    }
  });
});
