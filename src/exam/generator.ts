import type { DeviceCheck, DeviceSpec, Exercise } from '../exercises/types';
import { CHAPAL_NAME, CHAPAL_SEED, chapalExam } from './chapal';

/**
 * Examen situationnel : un sujet complet (topologie, plan d'adressage, cahier des charges) tiré au hasard
 * à partir d'une graine. Les parties exclues par l'étudiant mais nécessaires au réseau sont préconfigurées.
 */

export type TopicId =
  | 'base'
  | 'ssh'
  | 'adressage'
  | 'routage'
  | 'nat'
  | 'vlan'
  | 'trunk'
  | 'roas'
  | 'ports'
  | 'gestion'
  | 'verification'
  | 'sauvegarde'
  | 'calcul';

export const EXAM_TOPICS: { id: TopicId; label: string; detail: string }[] = [
  { id: 'base', label: 'Configuration de base', detail: 'hostname, enable secret, mot de passe console, description' },
  { id: 'ssh', label: 'Accès SSH', detail: 'domaine, clés RSA, SSH v2, compte local, lignes vty' },
  { id: 'adressage', label: 'Adressage des routeurs', detail: 'ip address et no shutdown sur les interfaces' },
  { id: 'routage', label: 'Routage statique', detail: 'routes statiques et route par défaut' },
  { id: 'nat', label: 'NAT Overload', detail: 'access-list, inside / outside, overload' },
  { id: 'vlan', label: 'VLANs', detail: 'création, nom, ports en accès' },
  { id: 'trunk', label: 'Trunk du switch', detail: 'switchport mode trunk, VLANs autorisés' },
  { id: 'roas', label: 'Sous-interfaces', detail: 'router-on-a-stick, encapsulation dot1Q' },
  { id: 'ports', label: 'Vitesse et duplex', detail: 'speed et duplex sur un port du switch' },
  { id: 'gestion', label: 'Gestion du switch', detail: 'interface VLAN, adresse de gestion' },
  { id: 'verification', label: 'Vérifications', detail: 'show ip interface brief, show ip route, ping…' },
  { id: 'sauvegarde', label: 'Sauvegarde', detail: 'write memory / copy running-config startup-config' },
  { id: 'calcul', label: 'Calcul d’adressage', detail: 'passerelles, réseaux des routes et wildcards à calculer (plan non fourni)' },
];

/** Thèmes dont « calcul » peut cacher les valeurs ; sans l'un d'eux, « calcul » ajoute l'adressage. */
const CALC_TOPICS: TopicId[] = ['adressage', 'roas', 'routage', 'nat', 'gestion'];

/** Compétences évaluées : les thèmes, plus la connectivité finale (pings entre équipements). */
export type Competence = TopicId | 'connectivite';

export const COMPETENCE_LABEL: Record<Competence, string> = {
  ...(Object.fromEntries(EXAM_TOPICS.map((t) => [t.id, t.label])) as Record<TopicId, string>),
  connectivite: 'Connectivité de bout en bout',
};

export type ExamCheck = DeviceCheck | { type: 'used'; cmds: string[]; device?: undefined };

export interface Criterion {
  competence: Competence;
  device?: string;
  texte: string;
  check: ExamCheck;
}

export interface ExamSubject {
  seed: number;
  topics: TopicId[];
  exercise: Exercise;
  criteria: Criterion[];
  /** Ce que l'étudiant devait taper, par équipement. */
  correction: Record<string, string[]>;
  /** PC à configurer par l'étudiant (sinon ils sont déjà configurés) : configuration attendue. */
  pcs?: Record<string, { ip: string; mask: string; gateway: string }>;
}

/* ---------- Hasard reproductible ---------- */

export function randomSeed(): number {
  return 1 + Math.floor(Math.random() * 999_999);
}

/** Numéro de sujet saisi : partie entière comprise entre 1 et 2^32 - 1, sinon tirage au hasard (vide, négatif, infini, texte…). */
export function parseSeed(raw: string): number {
  if (raw.trim().toLowerCase() === CHAPAL_NAME) return CHAPAL_SEED;
  const n = Math.floor(Number(raw.trim() === '' ? NaN : raw));
  return n >= 1 && n <= 0xffffffff ? n : randomSeed();
}

/** Désignation du sujet à l'affichage : « n° 42 », ou le nom d'un sujet fixe. */
export function seedLabel(seed: number): string {
  return seed === CHAPAL_SEED ? CHAPAL_NAME : `n° ${seed}`;
}

function mulberry32(seed: number): () => number {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

export class Dice {
  private readonly r: () => number;
  constructor(seed: number) {
    this.r = mulberry32(seed);
  }
  chance(p: number): boolean {
    return this.r() < p;
  }
  int(min: number, max: number): number {
    return min + Math.floor(this.r() * (max - min + 1));
  }
  pick<T>(list: readonly T[]): T {
    return list[Math.floor(this.r() * list.length)];
  }
  shuffle<T>(list: readonly T[]): T[] {
    const a = [...list];
    for (let i = a.length - 1; i > 0; i--) {
      const j = Math.floor(this.r() * (i + 1));
      [a[i], a[j]] = [a[j], a[i]];
    }
    return a;
  }
  /** Tire `n` éléments sans remise. */
  take<T>(list: readonly T[], n: number): T[] {
    return this.shuffle(list).slice(0, n);
  }
}

/* ---------- Adresses ---------- */

export const fmt = (n: number) => [24, 16, 8, 0].map((s) => (n >>> s) & 255).join('.');
export const maskOf = (len: number) => fmt(len === 0 ? 0 : (0xffffffff << (32 - len)) >>> 0);
export const wildcardOf = (len: number) => fmt(len === 32 ? 0 : (0xffffffff >>> len) >>> 0);
export const octets = (a: number, b: number, c: number) => ((a << 24) | (b << 16) | (c << 8)) >>> 0;

export interface Subnet {
  net: number;
  len: number;
  size: number;
}

export const host = (s: Subnet, n: number) => fmt(s.net + n);
export const cidr = (s: Subnet) => `${fmt(s.net)}/${s.len}`;

export class AddressPlan {
  private readonly used = new Set<number>();
  constructor(private readonly d: Dice) {}

  private fresh(make: () => number): number {
    let base = make();
    while (this.used.has(base)) base = make();
    this.used.add(base);
    return base;
  }

  /** Un LAN privé de /24 à /28, jamais deux fois dans le même /24. */
  lan(): Subnet {
    const d = this.d;
    const len = d.pick([24, 24, 24, 25, 26, 27, 28]);
    const base = this.fresh(() => {
      const f = d.int(0, 9);
      if (f < 5) return octets(192, 168, d.int(1, 254));
      if (f < 8) return octets(10, d.int(0, 254), d.int(0, 254));
      return octets(172, d.int(16, 31), d.int(0, 254));
    });
    const size = 2 ** (32 - len);
    return { net: base + d.int(0, 256 / size - 1) * size, len, size };
  }

  /** Une liaison point à point en /30, dans `base24` ou dans un 10.x.y.0 libre. */
  p2p(base24?: number): Subnet {
    const base = base24 ?? this.fresh(() => octets(10, this.d.int(0, 254), this.d.int(0, 254)));
    return { net: base + this.d.int(0, 63) * 4, len: 30, size: 4 };
  }

  /** Numéros d'hôtes distincts (ni réseau, ni broadcast, ni ceux de `exclude`). */
  hosts(s: Subnet, n: number, exclude: number[] = []): number[] {
    const out = new Set<number>();
    while (out.size < n) {
      const h = this.d.int(1, s.size - 2);
      if (!exclude.includes(h)) out.add(h);
    }
    return [...out];
  }
}

/* ---------- Vocabulaire ---------- */

export const CITIES = ['LYON', 'PARIS', 'NANTES', 'LILLE', 'BREST', 'NICE', 'METZ', 'TOURS', 'DIJON', 'PAU', 'REIMS', 'ANGERS', 'CAEN', 'ROUEN', 'AMIENS', 'ORLEANS'];
export const VLAN_NAMES = ['Ventes', 'Compta', 'RH', 'Direction', 'Technique', 'Logistique', 'Marketing', 'Accueil', 'Profs', 'Eleves', 'Admin', 'Invites', 'Atelier', 'Labo'];
export const PASSWORDS = ['class', 'cisco', 'sesame', 'azerty', 'reseau', 'motdepasse', 'secret', 'tpcisco', 'network', 'admin1'];
export const USERS = ['admin', 'tech', 'netadmin', 'prof', 'operateur', 'support'];
export const DOMAINS = ['lycee.local', 'entreprise.lan', 'cisco.lab', 'sio.local', 'reseau.net', 'campus.local', 'agence.fr'];
export const SERVERS = ['8.8.8.8', '9.9.9.9', '208.67.222.222', '4.2.2.2'];
export const PUBLIC_RANGES: [number, number, number][] = [
  [203, 0, 113],
  [198, 51, 100],
  [192, 0, 2],
];
export const ROUTER_PORTS = ['GigabitEthernet0/0', 'GigabitEthernet0/1', 'GigabitEthernet0/2'];
export const short = (p: string) => p.replace('GigabitEthernet', 'G').replace('FastEthernet', 'Fa');

/* ---------- Génération ---------- */

interface Task {
  competence: TopicId;
  device: string;
  /** Lignes en mode configuration globale (commencent et finissent en mode global). */
  lines: string[];
  /** Puces du cahier des charges (Markdown). */
  bullets: string[];
  /** `calc` : valeur cachée dans l'énoncé (à calculer) quand le thème « calcul » est choisi. */
  criteria: { texte: string; check: DeviceCheck; calc?: boolean }[];
  /** Indispensable au fonctionnement du réseau : préconfiguré si le thème est exclu. */
  required: boolean;
}

interface Lan {
  subnet: Subnet;
  gateway: string;
  vlan: number;
  name: string | null;
  pcs: { id: string; ip: string; port: string }[];
}

export function generateExam(chosen: TopicId[], seed: number): ExamSubject {
  if (seed === CHAPAL_SEED) return chapalExam();
  const topics = chosen.includes('calcul') && !CALC_TOPICS.some((t) => chosen.includes(t)) ? [...chosen, 'adressage' as const] : chosen;
  const want = (t: TopicId) => topics.includes(t);
  const calc = want('calcul');
  /** Position d'une adresse dans son réseau, en toutes lettres (« la première adresse utilisable »). */
  const rank = (s: Subnet, n: number) =>
    n === 1 ? 'la **première** adresse utilisable' : n === s.size - 2 ? 'la **dernière** adresse utilisable' : `l'hôte n° ${n}`;
  const gwRank = (lan: Lan) => rank(lan.subnet, Number(lan.gateway.split('.')[3]) - (lan.subnet.net & 255));
  const d = new Dice(seed);
  const plan = new AddressPlan(d);
  const tasks: Task[] = [];
  const specs: DeviceSpec[] = [];
  const links: [string, string][] = [];
  const add = (t: Omit<Task, 'required'>, required = true) => tasks.push({ ...t, required });

  /* --- Topologie --- */
  const hasSwitch = want('vlan') || want('trunk') || want('roas') || want('ports') || want('gestion') || d.chance(0.4);
  const roas = hasSwitch && (want('roas') || want('trunk') || d.chance(want('vlan') ? 0.6 : 0.3));
  let hasR2 = d.chance(want('routage') ? 0.7 : 0.25);
  const hasIsp = want('nat') || d.chance(want('routage') ? 0.5 : 0.25);
  if (want('routage') && !hasR2 && !hasIsp) hasR2 = true;

  const [city1, city2] = d.take(CITIES, 2);
  const names: Record<string, string> = { R1: `R-${city1}`, S1: `SW-${city1}`, R2: `R-${city2}` };
  const [lanPort, r2Port, ispPort] = d.shuffle(ROUTER_PORTS);

  specs.push({ id: 'R1', kind: 'router', hostname: 'R1' });
  if (hasSwitch) specs.push({ id: 'S1', kind: 'switch', hostname: 'S1' });

  /* --- LAN(s) derrière R1 --- */
  const lans: Lan[] = [];
  let pcCount = 0;
  const pcPorts = d.take(Array.from({ length: 24 }, (_, i) => `FastEthernet0/${i + 1}`), 3);
  const uplink = d.pick(['GigabitEthernet0/1', 'GigabitEthernet0/2']);
  const vlanIds = d.take(Array.from({ length: 90 }, (_, i) => i + 10), 3);
  const vlanNames = d.take(VLAN_NAMES, 3);

  const makeLan = (vlan: number, name: string | null, pcs: number, firstPort: number): Lan => {
    const subnet = plan.lan();
    const gw = d.chance(0.6) ? 1 : subnet.size - 2;
    return {
      subnet,
      gateway: host(subnet, gw),
      vlan,
      name,
      pcs: plan.hosts(subnet, pcs, [gw]).map((h, i) => ({ id: `PC${++pcCount}`, ip: host(subnet, h), port: pcPorts[firstPort + i] })),
    };
  };

  if (!hasSwitch) {
    lans.push(makeLan(1, null, 1, 0));
    links.push([`R1:${lanPort}`, `${lans[0].pcs[0].id}:FastEthernet0`]);
  } else if (!roas) {
    const named = want('vlan') || d.chance(0.5);
    lans.push(makeLan(named ? vlanIds[0] : 1, named ? vlanNames[0] : null, d.int(2, 3), 0));
  } else {
    const count = d.chance(0.35) ? 3 : 2;
    for (let i = 0; i < count; i++) lans.push(makeLan(vlanIds[i], vlanNames[i], 1, i));
  }
  if (hasSwitch) {
    links.push([`R1:${lanPort}`, `S1:${uplink}`]);
    for (const lan of lans) for (const pc of lan.pcs) links.push([`S1:${pc.port}`, `${pc.id}:FastEthernet0`]);
  }

  /* --- Adressage ou sous-interfaces du LAN sur R1 --- */
  const insideIfaces: string[] = [];
  if (!roas) {
    const lan = lans[0];
    insideIfaces.push(lanPort);
    add({
      competence: 'adressage',
      device: 'R1',
      lines: [`interface ${lanPort}`, `ip address ${lan.gateway} ${maskOf(lan.subnet.len)}`, 'no shutdown', 'exit'],
      bullets: [
        calc
          ? `\`${short(lanPort)}\` (LAN) : ${gwRank(lan)} du réseau des PC, avec leur masque, **activée**`
          : `\`${short(lanPort)}\` (LAN) : \`${lan.gateway}\` /${lan.subnet.len}, **activée**`,
      ],
      criteria: [
        { texte: `R1 ${short(lanPort)} : ${lan.gateway}/${lan.subnet.len}`, check: { device: 'R1', type: 'ifaceIp', iface: lanPort, ip: lan.gateway, mask: maskOf(lan.subnet.len) }, calc: true },
        { texte: `R1 ${short(lanPort)} activée (no shutdown)`, check: { device: 'R1', type: 'ifaceUp', iface: lanPort } },
      ],
    });
  } else {
    const lines = [`interface ${lanPort}`, 'no shutdown', 'exit'];
    const bullets = [`interface physique \`${short(lanPort)}\` **activée** (sans adresse)`];
    const criteria: Task['criteria'] = [{ texte: `R1 ${short(lanPort)} activée (no shutdown)`, check: { device: 'R1', type: 'ifaceUp', iface: lanPort } }];
    for (const lan of lans) {
      const sub = `${lanPort}.${lan.vlan}`;
      insideIfaces.push(sub);
      lines.push(`interface ${sub}`, `encapsulation dot1Q ${lan.vlan}`, `ip address ${lan.gateway} ${maskOf(lan.subnet.len)}`, 'exit');
      bullets.push(
        calc
          ? `sous-interface \`${short(sub)}\` : VLAN ${lan.vlan}, ${gwRank(lan)} du réseau du VLAN ${lan.vlan}`
          : `sous-interface \`${short(sub)}\` : VLAN ${lan.vlan}, \`${lan.gateway}\` /${lan.subnet.len}`,
      );
      criteria.push(
        { texte: `R1 ${short(sub)} en dot1Q ${lan.vlan}`, check: { device: 'R1', type: 'encap', iface: sub, vlan: lan.vlan } },
        { texte: `R1 ${short(sub)} : ${lan.gateway}/${lan.subnet.len}`, check: { device: 'R1', type: 'ifaceIp', iface: sub, ip: lan.gateway, mask: maskOf(lan.subnet.len) }, calc: true },
      );
    }
    add({ competence: 'roas', device: 'R1', lines, bullets, criteria });
  }

  /* --- Switch : VLANs, trunk, gestion, ports --- */
  let mgmtIp: string | null = null;
  if (hasSwitch) {
    const vlans = lans.filter((l) => l.vlan !== 1);
    if (vlans.length) {
      const lines: string[] = [];
      const bullets: string[] = [];
      const criteria: Task['criteria'] = [];
      for (const lan of vlans) {
        lines.push(`vlan ${lan.vlan}`, `name ${lan.name}`, 'exit');
        bullets.push(`VLAN **${lan.vlan}** nommé \`${lan.name}\``);
        criteria.push({ texte: `S1 : VLAN ${lan.vlan} « ${lan.name} »`, check: { device: 'S1', type: 'vlan', id: lan.vlan, name: lan.name! } });
      }
      const access = vlans.flatMap((lan) => lan.pcs.map((pc) => ({ port: pc.port, vlan: lan.vlan, who: pc.id })));
      if (!roas) access.push({ port: uplink, vlan: vlans[0].vlan, who: 'R1' });
      for (const p of access) {
        lines.push(`interface ${p.port}`, 'switchport mode access', `switchport access vlan ${p.vlan}`, 'exit');
        bullets.push(`\`${short(p.port)}\` (vers ${p.who}) en **accès** dans le VLAN ${p.vlan}`);
        criteria.push({ texte: `S1 ${short(p.port)} en accès VLAN ${p.vlan}`, check: { device: 'S1', type: 'access', iface: p.port, vlan: p.vlan } });
      }
      add({ competence: 'vlan', device: 'S1', lines, bullets, criteria });
    }
    if (roas) {
      const allowed = d.chance(0.6) ? lans.map((l) => l.vlan).sort((x, y) => x - y).join(',') : null;
      add({
        competence: 'trunk',
        device: 'S1',
        lines: [`interface ${uplink}`, 'switchport mode trunk', ...(allowed ? [`switchport trunk allowed vlan ${allowed}`] : []), 'exit'],
        bullets: [`\`${short(uplink)}\` (vers R1) en **trunk**${allowed ? `, limité aux VLANs ${allowed.replace(/,/g, ', ')}` : ''}`],
        criteria: [
          {
            texte: `S1 ${short(uplink)} en trunk${allowed ? ` (VLANs ${allowed})` : ''}`,
            check: { device: 'S1', type: 'trunk', iface: uplink, ...(allowed ? { allowed } : {}) },
          },
        ],
      });
    }
    if (want('gestion') || d.chance(0.3)) {
      const lan = lans[0];
      const taken = [lan.gateway, ...lan.pcs.map((p) => p.ip)].map((a) => Number(a.split('.')[3]) - (lan.subnet.net & 255));
      mgmtIp = host(lan.subnet, plan.hosts(lan.subnet, 1, taken)[0]);
      const svi = `Vlan${lan.vlan}`;
      add(
        {
          competence: 'gestion',
          device: 'S1',
          lines: [`interface vlan ${lan.vlan}`, `ip address ${mgmtIp} ${maskOf(lan.subnet.len)}`, 'no shutdown', 'exit'],
          bullets: [
            calc
              ? `adresse de gestion \`${mgmtIp}\` sur l'interface **VLAN ${lan.vlan}**, avec le masque du LAN, activée`
              : `adresse de gestion \`${mgmtIp}\` /${lan.subnet.len} sur l'interface **VLAN ${lan.vlan}**, activée`,
          ],
          criteria: [
            { texte: `S1 interface VLAN ${lan.vlan} : ${mgmtIp}/${lan.subnet.len}`, check: { device: 'S1', type: 'ifaceIp', iface: svi, ip: mgmtIp, mask: maskOf(lan.subnet.len) }, calc: true },
            { texte: `S1 interface VLAN ${lan.vlan} activée (no shutdown)`, check: { device: 'S1', type: 'ifaceUp', iface: svi } },
          ],
        },
        false,
      );
    }
    if (want('ports') || d.chance(0.25)) {
      const onUplink = d.chance(0.5);
      const port = onUplink ? uplink : lans[0].pcs[0].port;
      const speed = onUplink ? '1000' : '100';
      add(
        {
          competence: 'ports',
          device: 'S1',
          lines: [`interface ${port}`, `speed ${speed}`, 'duplex full', 'exit'],
          bullets: [`\`${short(port)}\` forcé à **${speed} Mb/s** en **full duplex**`],
          criteria: [
            { texte: `S1 ${short(port)} à ${speed} Mb/s`, check: { device: 'S1', type: 'speed', iface: port, value: speed } },
            { texte: `S1 ${short(port)} en full duplex`, check: { device: 'S1', type: 'duplex', iface: port, value: 'full' } },
          ],
        },
        false,
      );
    }
  }

  /* --- R2 et son LAN --- */
  let lan2: Lan | null = null;
  let r1ToR2 = '';
  let r2ToR1 = '';
  if (hasR2) {
    specs.push({ id: 'R2', kind: 'router', hostname: 'R2' });
    const [r2Wan, r2Lan] = d.shuffle(ROUTER_PORTS);
    const link = plan.p2p();
    const r1First = d.chance(0.5);
    r1ToR2 = host(link, r1First ? 1 : 2);
    r2ToR1 = host(link, r1First ? 2 : 1);
    lan2 = makeLan(1, null, 1, 0);
    links.push([`R1:${r2Port}`, `R2:${r2Wan}`], [`R2:${r2Lan}`, `${lan2.pcs[0].id}:FastEthernet0`]);
    add({
      competence: 'adressage',
      device: 'R1',
      lines: [`interface ${r2Port}`, `ip address ${r1ToR2} 255.255.255.252`, 'no shutdown', 'exit'],
      bullets: [
        calc
          ? `\`${short(r2Port)}\` (vers R2) : ${rank(link, r1First ? 1 : 2)} de la liaison \`${cidr(link)}\`, **activée**`
          : `\`${short(r2Port)}\` (vers R2) : \`${r1ToR2}\` /30, **activée**`,
      ],
      criteria: [
        { texte: `R1 ${short(r2Port)} : ${r1ToR2}/30`, check: { device: 'R1', type: 'ifaceIp', iface: r2Port, ip: r1ToR2, mask: '255.255.255.252' }, calc: true },
        { texte: `R1 ${short(r2Port)} activée (no shutdown)`, check: { device: 'R1', type: 'ifaceUp', iface: r2Port } },
      ],
    });
    add({
      competence: 'adressage',
      device: 'R2',
      lines: [
        `interface ${r2Wan}`, `ip address ${r2ToR1} 255.255.255.252`, 'no shutdown', 'exit',
        `interface ${r2Lan}`, `ip address ${lan2.gateway} ${maskOf(lan2.subnet.len)}`, 'no shutdown', 'exit',
      ],
      bullets: calc
        ? [
            `\`${short(r2Wan)}\` (vers R1) : ${rank(link, r1First ? 2 : 1)} de la liaison \`${cidr(link)}\`, **activée**`,
            `\`${short(r2Lan)}\` (LAN) : ${gwRank(lan2)} du réseau de ${lan2.pcs[0].id}, avec son masque, **activée**`,
          ]
        : [
            `\`${short(r2Wan)}\` (vers R1) : \`${r2ToR1}\` /30, **activée**`,
            `\`${short(r2Lan)}\` (LAN) : \`${lan2.gateway}\` /${lan2.subnet.len}, **activée**`,
          ],
      criteria: [
        { texte: `R2 ${short(r2Wan)} : ${r2ToR1}/30`, check: { device: 'R2', type: 'ifaceIp', iface: r2Wan, ip: r2ToR1, mask: '255.255.255.252' }, calc: true },
        { texte: `R2 ${short(r2Wan)} activée (no shutdown)`, check: { device: 'R2', type: 'ifaceUp', iface: r2Wan } },
        { texte: `R2 ${short(r2Lan)} : ${lan2.gateway}/${lan2.subnet.len}`, check: { device: 'R2', type: 'ifaceIp', iface: r2Lan, ip: lan2.gateway, mask: maskOf(lan2.subnet.len) }, calc: true },
        { texte: `R2 ${short(r2Lan)} activée (no shutdown)`, check: { device: 'R2', type: 'ifaceUp', iface: r2Lan } },
      ],
    });
  }

  /* --- FAI préconfiguré --- */
  let ispIp = '';
  let server = '';
  if (hasIsp) {
    const wan = plan.p2p(octets(...d.pick(PUBLIC_RANGES)));
    const r1First = d.chance(0.5);
    const wanIp = host(wan, r1First ? 1 : 2);
    ispIp = host(wan, r1First ? 2 : 1);
    server = d.pick(SERVERS);
    const serverGw = server.replace(/\.\d+$/, '.1');
    const [ispWan, ispLan] = d.shuffle(ROUTER_PORTS);
    specs.push({
      id: 'FAI',
      kind: 'router',
      hostname: 'FAI',
      verrouille: true,
      setup: [
        'enable', 'configure terminal',
        `interface ${ispWan}`, `ip address ${ispIp} 255.255.255.252`, 'no shutdown',
        `interface ${ispLan}`, `ip address ${serverGw} 255.255.255.0`, 'no shutdown',
        'end', 'disable',
      ],
    });
    specs.push({ id: 'Serveur', kind: 'pc', ip: server, mask: '255.255.255.0', gateway: serverGw });
    links.push([`R1:${ispPort}`, `FAI:${ispWan}`], [`FAI:${ispLan}`, 'Serveur:FastEthernet0']);
    add({
      competence: 'adressage',
      device: 'R1',
      lines: [`interface ${ispPort}`, `ip address ${wanIp} 255.255.255.252`, 'no shutdown', 'exit'],
      bullets: [
        calc
          ? `\`${short(ispPort)}\` (vers le FAI) : l'autre adresse utilisable du /30 où le FAI a \`${ispIp}\`, **activée**`
          : `\`${short(ispPort)}\` (vers le FAI) : \`${wanIp}\` /30, **activée**`,
      ],
      criteria: [
        { texte: `R1 ${short(ispPort)} : ${wanIp}/30`, check: { device: 'R1', type: 'ifaceIp', iface: ispPort, ip: wanIp, mask: '255.255.255.252' }, calc: true },
        { texte: `R1 ${short(ispPort)} activée (no shutdown)`, check: { device: 'R1', type: 'ifaceUp', iface: ispPort } },
      ],
    });
  }

  /* --- Routage --- */
  const route = (device: string, net: string, mask: string, via: string, texte: string, bullet: string) =>
    add({
      competence: 'routage',
      device,
      lines: [`ip route ${net} ${mask} ${via}`],
      bullets: [bullet],
      criteria: [{ texte, check: { device, type: 'route', net, mask, nextHop: via }, calc: true }],
    });
  if (hasIsp) route('R1', '0.0.0.0', '0.0.0.0', ispIp, `R1 : route par défaut via ${ispIp}`, `route **par défaut** vers le FAI (\`${ispIp}\`)`);
  if (lan2) {
    const net2 = fmt(lan2.subnet.net);
    if (hasIsp || d.chance(0.6)) {
      route(
        'R1', net2, maskOf(lan2.subnet.len), r2ToR1, `R1 : route vers ${cidr(lan2.subnet)} via ${r2ToR1}`,
        calc ? `route statique vers le LAN de R2 (réseau de ${lan2.pcs[0].id}, à calculer)` : `route statique vers le LAN de R2 (\`${cidr(lan2.subnet)}\`)`,
      );
    } else {
      route('R1', '0.0.0.0', '0.0.0.0', r2ToR1, `R1 : route par défaut via ${r2ToR1}`, 'route **par défaut** vers R2');
    }
    if (hasIsp || d.chance(0.5)) {
      route('R2', '0.0.0.0', '0.0.0.0', r1ToR2, `R2 : route par défaut via ${r1ToR2}`, 'route **par défaut** vers R1');
    } else {
      for (const lan of lans) {
        route(
          'R2', fmt(lan.subnet.net), maskOf(lan.subnet.len), r1ToR2, `R2 : route vers ${cidr(lan.subnet)} via ${r1ToR2}`,
          calc ? `route statique vers le réseau de ${lan.pcs.map((p) => p.id).join(', ')} (LAN de R1, à calculer)` : `route statique vers \`${cidr(lan.subnet)}\` (LAN de R1)`,
        );
      }
    }
  }

  /* --- NAT --- */
  if (hasIsp) {
    const acl = d.int(1, 99);
    const natLans = [...lans, ...(lan2 ? [lan2] : [])];
    const inside = [...insideIfaces, ...(lan2 ? [r2Port] : [])];
    const lines = natLans.map((l) => `access-list ${acl} permit ${fmt(l.subnet.net)} ${wildcardOf(l.subnet.len)}`);
    for (const i of inside) lines.push(`interface ${i}`, 'ip nat inside', 'exit');
    lines.push(`interface ${ispPort}`, 'ip nat outside', 'exit', `ip nat inside source list ${acl} interface ${ispPort} overload`);
    add({
      competence: 'nat',
      device: 'R1',
      lines,
      bullets: [
        calc
          ? `access-list standard **${acl}** autorisant ${natLans.map((l) => `le réseau de ${l.pcs.map((p) => p.id).join(', ')}`).join(', ')} (adresse réseau et wildcard à calculer)`
          : `access-list standard **${acl}** autorisant ${natLans.map((l) => `\`${cidr(l.subnet)}\``).join(', ')}`,
        `NAT : ${inside.map((i) => `\`${short(i)}\``).join(', ')} en **inside**, \`${short(ispPort)}\` en **outside**`,
        `**NAT Overload** de l'ACL ${acl} sur l'adresse de \`${short(ispPort)}\``,
      ],
      criteria: [
        ...natLans.map((l) => ({
          texte: `R1 : ACL ${acl} autorise ${cidr(l.subnet)}`,
          check: { device: 'R1', type: 'acl' as const, list: acl, net: fmt(l.subnet.net), wildcard: wildcardOf(l.subnet.len) },
          calc: true,
        })),
        ...inside.map((i) => ({ texte: `R1 ${short(i)} : ip nat inside`, check: { device: 'R1', type: 'nat' as const, iface: i, side: 'inside' as const } })),
        { texte: `R1 ${short(ispPort)} : ip nat outside`, check: { device: 'R1', type: 'nat', iface: ispPort, side: 'outside' } },
        { texte: `R1 : NAT Overload (liste ${acl}, ${short(ispPort)})`, check: { device: 'R1', type: 'natOverload', list: acl, iface: ispPort } },
      ],
    });
  }

  /* --- Configuration de base et SSH (seulement si le thème est choisi) --- */
  const configurable = specs.filter((s) => s.kind !== 'pc' && !s.verrouille).map((s) => s.id);
  if (want('base')) {
    for (const id of [...configurable].reverse()) {
      const secret = d.pick(PASSWORDS);
      const con = d.pick(PASSWORDS.filter((p) => p !== secret));
      const lines = [`hostname ${names[id]}`, `enable secret ${secret}`, 'line console 0', `password ${con}`, 'login', 'exit'];
      const bullets = [`nom d'hôte **${names[id]}**`, `mot de passe du mode privilégié **chiffré** \`${secret}\``, `mot de passe console \`${con}\`, demandé à la connexion`];
      const criteria: Task['criteria'] = [
        { texte: `${id} : hostname ${names[id]}`, check: { device: id, type: 'hostname', value: names[id] } },
        { texte: `${id} : enable secret ${secret}`, check: { device: id, type: 'enablePass', value: secret } },
        { texte: `${id} : mot de passe console + login`, check: { device: id, type: 'console', password: con } },
      ];
      const wan = id === 'R1' ? (hasIsp ? { port: ispPort, to: 'FAI' } : hasR2 ? { port: r2Port, to: names.R2 } : null) : null;
      if (wan) {
        lines.push(`interface ${wan.port}`, `description Lien vers ${wan.to}`, 'exit');
        bullets.push(`une **description** sur \`${short(wan.port)}\` (lien vers ${wan.to})`);
        criteria.push({ texte: `R1 ${short(wan.port)} : description`, check: { device: 'R1', type: 'description', iface: wan.port } });
      }
      tasks.unshift({ competence: 'base', device: id, required: false, lines, bullets, criteria });
    }
  }
  if (want('ssh')) {
    const id = configurable.includes('S1') && d.chance(0.3) ? 'S1' : 'R1';
    const domain = d.pick(DOMAINS);
    const bits = d.pick([1024, 1024, 2048]);
    const user = d.pick(USERS);
    const pass = d.pick(PASSWORDS);
    const vtyLast = d.pick([4, 15]);
    const named = !want('base');
    tasks.push({
      competence: 'ssh',
      device: id,
      required: false,
      lines: [
        ...(named ? [`hostname ${names[id]}`] : []),
        `ip domain-name ${domain}`, 'crypto key generate rsa', String(bits), 'ip ssh version 2',
        `username ${user} password ${pass}`, `line vty 0 ${vtyLast}`, 'login local', 'transport input ssh', 'exit',
      ],
      bullets: [
        ...(named ? [`nom d'hôte **${names[id]}**`] : []),
        `**SSH** : domaine \`${domain}\`, clés RSA de **${bits} bits**, SSH **version 2**`,
        `compte local \`${user}\` / \`${pass}\`, lignes \`vty 0 ${vtyLast}\` en **login local** et **SSH uniquement**`,
      ],
      criteria: [
        ...(named ? [{ texte: `${id} : hostname ${names[id]}`, check: { device: id, type: 'hostname' as const, value: names[id] } }] : []),
        { texte: `${id} : domaine ${domain}`, check: { device: id, type: 'domain', value: domain } },
        { texte: `${id} : clés RSA ≥ ${bits} bits`, check: { device: id, type: 'rsa', min: bits } },
        { texte: `${id} : SSH version 2`, check: { device: id, type: 'sshVersion', value: 2 } },
        { texte: `${id} : compte ${user}`, check: { device: id, type: 'user', name: user, password: pass } },
        { texte: `${id} : vty en login local, SSH uniquement`, check: { device: id, type: 'vty', login: 'local', transport: 'ssh' } },
      ],
    });
  }

  /* --- Tri : à faire (noté), préconfiguré (nécessaire mais exclu) ou absent --- */
  const graded = tasks.filter((t) => want(t.competence));
  const preset = tasks.filter((t) => !want(t.competence) && t.required);
  // Avec « calcul », les valeurs cachées dans l'énoncé sont notées dans la compétence de calcul.
  const criteria: Criterion[] = graded.flatMap((t) =>
    t.criteria.map(({ calc: hidden, ...c }) => ({ competence: calc && hidden ? ('calcul' as const) : t.competence, device: t.device, ...c })),
  );

  const correction: Record<string, string[]> = {};
  for (const id of configurable) {
    const own = graded.filter((t) => t.device === id).flatMap((t) => t.lines);
    if (!own.length && !want('sauvegarde')) continue;
    correction[id] = ['enable', 'configure terminal', ...own, 'end', ...(want('sauvegarde') ? ['write memory'] : [])];
    if (want('sauvegarde')) criteria.push({ competence: 'sauvegarde', device: id, texte: `${id} : configuration sauvegardée`, check: { device: id, type: 'saved' } });
  }
  for (const spec of specs) {
    const lines = preset.filter((t) => t.device === spec.id).flatMap((t) => t.lines);
    if (lines.length) spec.setup = ['enable', 'configure terminal', ...lines, 'end', 'disable'];
  }
  for (const lan of [...lans, ...(lan2 ? [lan2] : [])]) {
    for (const pc of lan.pcs) specs.push({ id: pc.id, kind: 'pc', ip: pc.ip, mask: maskOf(lan.subnet.len), gateway: lan.gateway });
  }

  /* --- Vérifications et connectivité --- */
  if (want('verification')) {
    const used = (texte: string, cmds: string[]) => criteria.push({ competence: 'verification', texte, check: { type: 'used', cmds } });
    used('show ip interface brief', ['show-ip-interface-brief']);
    used('show running-config', ['show-running-config']);
    if (hasR2 || hasIsp) used('show ip route', ['show-ip-route']);
    if (lans.some((l) => l.vlan !== 1)) used('show vlan (brief)', ['show-vlan', 'show-vlan-brief']);
    if (roas) used('show interfaces trunk', ['show-interfaces-trunk']);
    if (hasIsp) used('show ip nat translations', ['show-ip-nat-translations']);
    used('ping depuis un routeur ou un switch', ['ping']);
  }
  const networkTopics: TopicId[] = ['adressage', 'routage', 'nat', 'vlan', 'trunk', 'roas', 'gestion', 'ports'];
  const pings: { to: string; texte: string }[] = [];
  if (networkTopics.some(want)) {
    const pc1 = lans[0].pcs[0];
    pings.push({ to: lans[0].gateway, texte: calc ? `${pc1.id} joint sa passerelle` : `${pc1.id} joint sa passerelle (${lans[0].gateway})` });
    for (const lan of lans) for (const pc of lan.pcs) if (pc !== pc1) pings.push({ to: pc.ip, texte: `${pc1.id} joint ${pc.id} (${pc.ip})` });
    if (mgmtIp && want('gestion')) pings.push({ to: mgmtIp, texte: `${pc1.id} joint S1 (${mgmtIp})` });
    if (lan2) pings.push({ to: lan2.pcs[0].ip, texte: `${pc1.id} joint ${lan2.pcs[0].id} (${lan2.pcs[0].ip})` });
    if (hasIsp) pings.push({ to: server, texte: `${pc1.id} joint le serveur ${server} (Internet)` });
    for (const p of pings) criteria.push({ competence: 'connectivite', texte: p.texte, check: { type: 'ping', from: pc1.id, to: p.to } });
  }

  layout(specs, hasSwitch, hasR2, hasIsp);

  const statement = consigne({ lans, lan2, hasIsp, server, graded, preset, specs, pings: pings.map((p) => p.texte), want, gwRank });
  return {
    seed,
    topics: EXAM_TOPICS.map((t) => t.id).filter(want),
    exercise: {
      id: `examen-${seed}`,
      type: 'scenario',
      titre: `Sujet n° ${seed}`,
      theme: 'examen',
      source: '',
      consigne: statement,
      devices: specs,
      links,
      objectifs: [],
      correction,
      explication: '',
      ...(calc ? { passerellesCachees: true } : {}),
    },
    criteria,
    correction,
  };
}

/* ---------- Mise en page de la topologie ---------- */

export function layout(specs: DeviceSpec[], hasSwitch: boolean, hasR2: boolean, hasIsp: boolean): void {
  const at = (id: string | null, x: number, y: number) => {
    const s = specs.find((sp) => sp.id === id);
    if (s) Object.assign(s, { x, y });
  };
  const pcs = specs.filter((s) => s.kind === 'pc' && s.id !== 'Serveur').map((s) => s.id);
  const r2Pc = hasR2 ? pcs.pop()! : null;
  const mid = 160;
  if (hasSwitch) {
    const ys = pcs.length === 1 ? [mid] : pcs.length === 2 ? [80, 250] : [50, 170, 290];
    pcs.forEach((id, i) => at(id, 70, ys[i]));
    at('S1', 230, mid);
    at('R1', 410, mid);
  } else {
    at(pcs[0], 90, mid);
    at('R1', 300, mid);
  }
  const yR2 = hasIsp ? 80 : mid;
  const yIsp = hasR2 ? 250 : mid;
  at('R2', 590, yR2);
  at(r2Pc, 735, yR2);
  at('FAI', 590, yIsp);
  at('Serveur', 735, yIsp);
}

/* ---------- Énoncé ---------- */

function consigne(o: {
  lans: Lan[];
  lan2: Lan | null;
  hasIsp: boolean;
  server: string;
  graded: Task[];
  preset: Task[];
  specs: DeviceSpec[];
  pings: string[];
  want: (t: TopicId) => boolean;
  gwRank: (lan: Lan) => string;
}): string {
  const out: string[] = [];
  const plan: string[] = [];
  const calc = o.want('calcul');
  // En mode calcul, le masque est donné tantôt en /n, tantôt en décimal pointé, pour entraîner la conversion.
  const pcList = (lan: Lan) =>
    lan.pcs.map((p) => `${p.id} \`${p.ip}\` ${lan.subnet.len % 2 ? `/${lan.subnet.len}` : `masque \`${maskOf(lan.subnet.len)}\``}`).join(', ');
  const line = (label: string, lan: Lan) =>
    calc
      ? `- ${label} : ${pcList(lan)} ; passerelle = ${o.gwRank(lan)} du réseau`
      : `- ${label} : \`${cidr(lan.subnet)}\`, passerelle \`${lan.gateway}\`, ${lan.pcs.map((p) => `${p.id} \`${p.ip}\``).join(', ')}`;
  for (const lan of o.lans) plan.push(line(lan.vlan !== 1 ? `VLAN **${lan.vlan}** « ${lan.name} »` : 'LAN de R1', lan));
  if (o.lan2) plan.push(line('LAN de R2', o.lan2));
  if (o.hasIsp) plan.push(`- Internet : le FAI est **préconfiguré** et ne connaît pas tes réseaux privés ; serveur de test \`${o.server}\``);
  out.push(
    calc
      ? '**Plan d’adressage à calculer** (les PC sont déjà configurés : déduis réseaux, masques, passerelles et wildcards)'
      : '**Plan d’adressage** (les PC sont déjà configurés)',
    '',
    plan.join('\n'),
    '',
  );

  for (const spec of o.specs.filter((s) => s.kind !== 'pc' && !s.verrouille)) {
    const bullets = o.graded.filter((t) => t.device === spec.id).flatMap((t) => t.bullets);
    if (o.want('sauvegarde')) bullets.push('**sauvegarde** la configuration');
    if (bullets.length) out.push(`**À configurer sur ${spec.id}**`, '', bullets.map((b) => `- ${b}`).join('\n'), '');
  }
  if (o.want('verification')) out.push('**Vérifications** : contrôle ton travail avec les commandes `show` adaptées et des `ping`.', '');
  if (o.pings.length) out.push('**Résultat attendu**', '', o.pings.map((p) => `- ${p}`).join('\n'), '');
  if (o.preset.length) {
    out.push('**Déjà en place** (thèmes exclus)', '', o.preset.flatMap((t) => t.bullets.map((b) => `- ${t.device} : ${b}`)).join('\n'), '');
  }
  out.push('Clique sur un équipement pour ouvrir sa CLI. Quand tu as fini, **remets ta copie**.');
  return out.join('\n');
}
