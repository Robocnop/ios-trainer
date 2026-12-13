import { fmtIp, lenToMask, maskLen, networkOf, parseIp } from '../engine/ip';

/**
 * Calculs IPv4 du cours « Adressage IPv4 » (A. Chapaux) : méthode de l'octet intéressant et de la taille de
 * bloc, qualification des adresses, découpage, VLSM, agrégation, route la plus spécifique.
 * Tout est pur : la vue « Calcul IP », les questions générées, le panneau de la console et l'examen s'en servent.
 */

export { fmtIp, lenToMask, maskLen, parseIp };

export interface Cidr {
  ip: number;
  prefix: number;
}

export const wildcardOf = (prefix: number): number => ~lenToMask(prefix) >>> 0;
export const sizeOf = (prefix: number): number => 2 ** (32 - prefix);
export const fmtCidr = (net: number, prefix: number): string => `${fmtIp(net)}/${prefix}`;
export const maskStr = (prefix: number): string => fmtIp(lenToMask(prefix));

/** Octet en binaire sur 8 bits. */
export const octetBin = (n: number): string => n.toString(2).padStart(8, '0');
/** Adresse en binaire pointé : 11000000.10101000.00000001.10000010 */
export const ipBin = (n: number): string => [24, 16, 8, 0].map((s) => octetBin((n >>> s) & 255)).join('.');

/** Préfixe à partir de « /26 », « 26 » ou d'un masque décimal pointé ; null si invalide ou non contigu. */
export function parsePrefix(raw: string): number | null {
  const s = raw.trim().replace(/^\//, '');
  if (/^\d{1,2}$/.test(s)) {
    const n = Number(s);
    return n <= 32 ? n : null;
  }
  const m = parseIp(s);
  return m === null ? null : maskLen(m);
}

/** « 192.168.1.130/26 », « 192.168.1.130 255.255.255.192 » ou « 192.168.1.130/255.255.255.192 ». */
export function parseCidr(raw: string): Cidr | string {
  const parts = raw.trim().split(/\s*\/\s*|\s+/).filter(Boolean);
  if (parts.length !== 2) return 'Écris une adresse et son masque : 192.168.1.130/26 ou 192.168.1.130 255.255.255.192.';
  const ip = parseIp(parts[0]);
  if (ip === null) return `« ${parts[0]} » n'est pas une adresse IPv4 (4 octets de 0 à 255).`;
  const maskIp = parseIp(parts[1]);
  if (maskIp !== null && maskLen(maskIp) === null) {
    return `Le masque ${parts[1]} est invalide : ses bits à 1 doivent être contigus à gauche (octets possibles : 255, 254, 252, 248, 240, 224, 192, 128, 0).`;
  }
  const prefix = parsePrefix(parts[1]);
  if (prefix === null) return `« ${parts[1]} » n'est ni un préfixe (/0 à /32) ni un masque valide.`;
  return { ip, prefix };
}

/* ---------- Qualification (§4) ---------- */

export type AddressKind =
  | 'privee'
  | 'publique'
  | 'loopback'
  | 'apipa'
  | 'multicast'
  | 'broadcast-limite'
  | 'indeterminee'
  | 'reservee'
  | 'documentation';

export const KIND_LABEL: Record<AddressKind, string> = {
  privee: 'privée (RFC 1918)',
  publique: 'publique',
  loopback: 'loopback',
  apipa: 'link-local / APIPA',
  multicast: 'multicast',
  'broadcast-limite': 'broadcast limité',
  indeterminee: 'indéterminée',
  reservee: 'réservée (classe E)',
  documentation: 'documentation',
};

const inNet = (ip: number, net: string, prefix: number) => networkOf(ip, lenToMask(prefix)) === parseIp(net);

export function qualify(ip: number): { kind: AddressKind; range: string } {
  if (ip === 0) return { kind: 'indeterminee', range: '0.0.0.0' };
  if (ip === 0xffffffff) return { kind: 'broadcast-limite', range: '255.255.255.255' };
  if (inNet(ip, '10.0.0.0', 8)) return { kind: 'privee', range: '10.0.0.0/8' };
  if (inNet(ip, '172.16.0.0', 12)) return { kind: 'privee', range: '172.16.0.0/12' };
  if (inNet(ip, '192.168.0.0', 16)) return { kind: 'privee', range: '192.168.0.0/16' };
  if (inNet(ip, '127.0.0.0', 8)) return { kind: 'loopback', range: '127.0.0.0/8' };
  if (inNet(ip, '169.254.0.0', 16)) return { kind: 'apipa', range: '169.254.0.0/16' };
  if (inNet(ip, '224.0.0.0', 4)) return { kind: 'multicast', range: '224.0.0.0/4' };
  if (inNet(ip, '240.0.0.0', 4)) return { kind: 'reservee', range: '240.0.0.0/4' };
  for (const doc of ['192.0.2.0', '198.51.100.0', '203.0.113.0']) if (inNet(ip, doc, 24)) return { kind: 'documentation', range: `${doc}/24` };
  if (inNet(ip, '0.0.0.0', 8)) return { kind: 'indeterminee', range: '0.0.0.0/8' };
  return { kind: 'publique', range: 'hors plages privées et spéciales' };
}

export type HistoricClass = 'A' | 'B' | 'C' | 'D' | 'E';

/** Classe historique et préfixe classful (§4.1). */
export function historicClass(ip: number): { cls: HistoricClass; prefix: number | null } {
  const first = ip >>> 24;
  if (first < 128) return { cls: 'A', prefix: 8 };
  if (first < 192) return { cls: 'B', prefix: 16 };
  if (first < 224) return { cls: 'C', prefix: 24 };
  if (first < 240) return { cls: 'D', prefix: null };
  return { cls: 'E', prefix: null };
}

/* ---------- Analyse complète (§6) ---------- */

export type Role = 'reseau' | 'broadcast' | 'hote' | 'p2p' | 'hote-unique';

export const ROLE_LABEL: Record<Role, (rank: number | null) => string> = {
  reseau: () => 'adresse réseau, non assignable à un hôte',
  broadcast: () => 'adresse de broadcast, non assignable à un hôte',
  hote: (r) => `hôte valide (${r === 1 ? 'premier' : `${r}e`} hôte utilisable)`,
  p2p: () => 'adresse utilisable d’un lien /31',
  'hote-unique': () => 'adresse d’hôte unique (/32)',
};

export interface Step {
  titre: string;
  detail: string;
}

export interface Analysis {
  ip: number;
  prefix: number;
  mask: number;
  wildcard: number;
  network: number;
  broadcast: number;
  /** Première et dernière adresse assignable (les deux adresses en /31, l'adresse elle-même en /32). */
  first: number;
  last: number;
  hostBits: number;
  total: number;
  usable: number;
  /** Index (0-3) de l'octet intéressant. */
  octet: number;
  /** Taille de bloc dans l'octet intéressant : 256 − valeur du masque dans cet octet. */
  block: number;
  /** Début et fin du bloc de l'adresse, dans l'octet intéressant. */
  blockStart: number;
  blockEnd: number;
  role: Role;
  /** Rang de l'adresse parmi les hôtes utilisables (1 = premier), null si ce n'est pas un hôte. */
  hostRank: number | null;
  cls: HistoricClass;
  classfulPrefix: number | null;
  /** Bits empruntés par rapport au masque classful (négatif : sur-réseau). */
  borrowed: number | null;
  kind: AddressKind;
  range: string;
  steps: Step[];
}

const ORD = ['premier', 'deuxième', 'troisième', 'quatrième'];
export const octetName = (i: number): string => `${ORD[i]} octet`;
export const octetOf = (n: number, i: number): number => (n >>> (24 - 8 * i)) & 255;

/** Octet intéressant : premier octet du masque différent de 255 et de 0 ; pour /8, /16, /24, /32, dernier octet à 255 (bloc de 1). */
export const interestingOctet = (prefix: number): number => (prefix === 0 ? 0 : prefix % 8 === 0 ? prefix / 8 - 1 : Math.floor(prefix / 8));

export function analyse(ip: number, prefix: number): Analysis {
  const mask = lenToMask(prefix);
  const wildcard = wildcardOf(prefix);
  const network = networkOf(ip, mask);
  const broadcast = (network | wildcard) >>> 0;
  const hostBits = 32 - prefix;
  const total = sizeOf(prefix);
  const usable = prefix === 32 ? 1 : prefix === 31 ? 2 : total - 2;
  const first = prefix >= 31 ? network : network + 1;
  const last = prefix >= 31 ? broadcast : broadcast - 1;
  const octet = interestingOctet(prefix);
  const maskO = octetOf(mask, octet);
  const block = 256 - maskO;
  const blockStart = octetOf(network, octet);
  const blockEnd = blockStart + block - 1;
  const role: Role =
    prefix === 32 ? 'hote-unique' : prefix === 31 ? 'p2p' : ip === network ? 'reseau' : ip === broadcast ? 'broadcast' : 'hote';
  const hostRank = role === 'hote' || role === 'p2p' ? ip - first + 1 : role === 'hote-unique' ? 1 : null;
  const { cls, prefix: classfulPrefix } = historicClass(ip);
  const borrowed = classfulPrefix === null ? null : prefix - classfulPrefix;
  const { kind, range } = qualify(ip);

  const ipO = octetOf(ip, octet);
  const multiples = Array.from({ length: 256 / block }, (_, i) => i * block);
  const shown: (number | string)[] =
    multiples.length > 8 ? [...multiples.filter((m) => m >= blockStart - 2 * block).slice(0, 5), '…'] : multiples;
  const head = [0, 1, 2, 3].slice(0, octet).map((i) => octetOf(ip, i));
  const after = (v: number) => Array.from({ length: 3 - octet }, () => v);
  const steps: Step[] = [
    { titre: 'Identifier le préfixe', detail: `/${prefix} : ${prefix} bits réseau, ${hostBits} bits hôte.` },
    { titre: 'Écrire le masque', detail: `${ipBin(mask)} = ${fmtIp(mask)}` },
    {
      titre: 'Repérer l’octet intéressant',
      detail:
        prefix % 8 === 0
          ? `Le masque ne contient que des 255 et des 0 : la coupure tombe entre deux octets (bloc de 1 dans le ${octetName(octet)}).`
          : `Premier octet du masque différent de 255 et de 0 : le ${octetName(octet)} (${maskO} = ${octetBin(maskO)}).`,
    },
    { titre: 'Calculer la taille de bloc', detail: `256 − ${maskO} = ${block}.` },
    { titre: 'Trouver le multiple de bloc', detail: `Multiples de ${block} : ${shown.join(', ')}. ${ipO} est dans le bloc ${blockStart}–${blockEnd}.` },
    {
      titre: 'Former l’adresse réseau',
      detail: `${[...head, blockStart, ...after(0)].join('.')} : octets réseau recopiés, ${blockStart} dans l'octet intéressant, 0 après. Vérification : IP ET masque = ${fmtIp(network)}.`,
    },
    {
      titre: 'Former le broadcast',
      detail: `${blockStart} + ${block} − 1 = ${blockEnd} dans l'octet intéressant, 255 après : ${fmtIp(broadcast)}. Vérification : réseau OU wildcard ${fmtIp(wildcard)}.`,
    },
    {
      titre: 'Déduire les hôtes',
      detail:
        prefix === 32
          ? '/32 : une seule adresse (route vers un hôte, loopback de routeur).'
          : prefix === 31
            ? `/31 : lien point à point, les deux adresses ${fmtIp(network)} et ${fmtIp(broadcast)} sont utilisables.`
            : `De ${fmtIp(first)} à ${fmtIp(last)} : 2^${hostBits} − 2 = ${usable} hôtes utilisables.`,
    },
    {
      titre: 'Qualifier l’adresse',
      detail: `${KIND_LABEL[kind]} (${range}) · classe historique ${cls}${
        borrowed !== null && borrowed > 0 ? ` · ${borrowed} bit${borrowed > 1 ? 's' : ''} emprunté${borrowed > 1 ? 's' : ''} au /${classfulPrefix}, soit ${2 ** borrowed} sous-réseaux` : ''
      } · ${ROLE_LABEL[role](hostRank)}.`,
    },
  ];
  return {
    ip, prefix, mask, wildcard, network, broadcast, first, last, hostBits, total, usable,
    octet, block, blockStart, blockEnd, role, hostRank, cls, classfulPrefix, borrowed, kind, range, steps,
  };
}

/* ---------- Méthode du pas (5 étapes) ---------- */

export type CalcMethod = 'bloc' | 'pas';

export const METHODS: { id: CalcMethod; label: string; detail: string }[] = [
  { id: 'bloc', label: 'Octet intéressant', detail: 'Méthode du cours : taille de bloc = 256 − masque, puis le multiple de bloc inférieur ou égal.' },
  { id: 'pas', label: 'Méthode du pas', detail: 'En 5 étapes : le pas par doublement depuis /30, masque = 256 − pas, octet ÷ pas tronqué × pas, puis vérification.' },
];

const fmtDiv = (n: number) => n.toLocaleString('fr-FR', { maximumFractionDigits: 2 });

/** Doublement du pas depuis /30 (ou la fin de l'octet de travail) jusqu'au préfixe : « /30=4 /29=8 /28=16 ». */
export function pasChain(prefix: number, octet: number): string {
  const top = 8 * (octet + 1);
  const parts: string[] = [];
  for (let p = Math.min(30, top - 1); p >= prefix; p--) parts.push(`/${p}=${2 ** (top - p)}`);
  return parts.join(' ');
}

/** Étapes de la méthode du pas : pas, masque, octet de travail, réseau, puis les 3 autres adresses et la vérification. */
export function stepsPas(a: Analysis): Step[] {
  const { prefix, octet, block: pas, ip, mask, network, broadcast, first, last, blockStart, blockEnd } = a;
  if (prefix >= 31) {
    return [
      { titre: 'Cas particulier', detail: prefix === 32 ? '/32 : une seule adresse, pas de calcul.' : `/31 : lien point à point, les deux adresses ${fmtIp(network)} et ${fmtIp(broadcast)} sont utilisables.` },
    ];
  }
  const ipO = octetOf(ip, octet);
  const maskO = octetOf(mask, octet);
  const head = [0, 1, 2, 3].slice(0, octet).map((i) => octetOf(ip, i));
  const verif = `VÉRIF : ${blockStart} ≤ ${ipO} ≤ ${blockEnd} ✓`;
  const hosts: Step = { titre: 'Hôtes utilisables', detail: `2^${a.hostBits} − 2 = ${a.usable.toLocaleString('fr-FR')}.` };
  if (prefix % 8 === 0) {
    return [
      { titre: 'Trouver le pas', detail: `/${prefix} tombe pile sur une frontière d'octet : pas de 256, aucun calcul.` },
      { titre: 'Écrire le masque', detail: `${fmtIp(mask)} : que des 255 et des 0.` },
      { titre: 'Repérer l’octet de travail', detail: 'Aucun : les octets à 255 se recopient, ceux à 0 disparaissent.' },
      { titre: 'Trouver le réseau', detail: `${fmtIp(network)} : octets recopiés, 0 derrière.` },
      { titre: 'Déduire les 3 autres, puis vérifier', detail: `Première ${fmtIp(first)}, broadcast ${fmtIp(broadcast)} (255 derrière), dernière ${fmtIp(last)}.` },
      hosts,
    ];
  }
  const top = 8 * (octet + 1);
  const chain = pasChain(prefix, octet);
  const q = Math.floor(ipO / pas);
  const last4 = octet === 3;
  return [
    {
      titre: 'Trouver le pas',
      detail: last4
        ? `Pars de 4 pour /30 et double à chaque cran : ${chain} → pas = ${pas}.`
        : `/${top}=256 : l'octet est plein, on change d'octet et on repart à 2 : ${chain} → pas = ${pas}.`,
    },
    { titre: 'Écrire le masque', detail: `256 − ${pas} = ${maskO}, posé dans le ${octetName(octet)} : ${fmtIp(mask)}.` },
    {
      titre: 'Repérer l’octet de travail',
      detail: `Le seul octet du masque ni 255 ni 0 : le ${octetName(octet)}. Je calcule sur ${ipO}${head.length ? ` ; ${head.join('.')} se recopie` : ''}${last4 ? '' : ', les octets suivants ne servent à rien'}.`,
    },
    {
      titre: 'Trouver le réseau',
      detail: `${ipO} ÷ ${pas} = ${fmtDiv(ipO / pas)} → ${q} (tronquer, jamais arrondir) → ${q} × ${pas} = ${blockStart}. Réseau = ${fmtIp(network)}. On divise par le pas, jamais par le masque.`,
    },
    {
      titre: 'Déduire les 3 autres, puis vérifier',
      detail: last4
        ? `Première = ${blockStart} + 1 = ${blockStart + 1} ; broadcast = ${blockStart} + ${pas} − 1 = ${blockEnd} ; dernière = ${blockEnd} − 1 = ${blockEnd - 1}. ${verif}`
        : `Bornes du ${octetName(octet)} : ${blockStart} + ${pas} − 1 = ${blockEnd}. Première ${fmtIp(first)} (+1 sur le 4e octet), broadcast ${fmtIp(broadcast)} (255 derrière), dernière ${fmtIp(last)}. ${verif}`,
    },
    hosts,
  ];
}

export const stepsFor = (a: Analysis, m: CalcMethod): Step[] => (m === 'pas' ? stepsPas(a) : a.steps);

/* ---------- Dimensionnement (§5, §7) ---------- */

/** Préfixe le plus long offrant au moins `hosts` hôtes utilisables (2^h − 2). */
export function prefixForHosts(hosts: number): number | null {
  for (let h = 2; h <= 32; h++) if (2 ** h - 2 >= hosts) return 32 - h;
  return null;
}

/** Bits à emprunter pour obtenir au moins `count` sous-réseaux (2^s ≥ count). */
export function bitsForSubnets(count: number): number {
  let s = 0;
  while (2 ** s < count) s++;
  return s;
}

/** Découpe net/prefix en au moins `count` sous-réseaux de même taille. */
export function split(net: number, prefix: number, count: number): { prefix: number; subnets: number[] } | null {
  const newPrefix = prefix + bitsForSubnets(count);
  if (newPrefix > 30) return null;
  const size = sizeOf(newPrefix);
  const base = networkOf(net, lenToMask(prefix));
  return { prefix: newPrefix, subnets: Array.from({ length: 2 ** (newPrefix - prefix) }, (_, i) => base + i * size) };
}

export interface VlsmNeed {
  name: string;
  hosts: number;
}

export interface VlsmAlloc extends VlsmNeed {
  network: number;
  prefix: number;
  broadcast: number;
  first: number;
  last: number;
  usable: number;
}

/**
 * VLSM (§7.2) : besoins triés du plus grand au plus petit (ordre d'origine à égalité), chacun reçoit le préfixe
 * minimal à la première frontière libre. Null si la plage ne suffit pas.
 */
export function vlsm(net: number, prefix: number, needs: VlsmNeed[]): { allocs: VlsmAlloc[]; next: number } | null {
  const sorted = needs.map((n, i) => ({ n, i })).sort((a, b) => b.n.hosts - a.n.hosts || a.i - b.i);
  const start = networkOf(net, lenToMask(prefix));
  const end = start + sizeOf(prefix);
  let cursor = start;
  const allocs: VlsmAlloc[] = [];
  for (const { n } of sorted) {
    const p = prefixForHosts(n.hosts);
    if (p === null || p < prefix) return null;
    const size = sizeOf(p);
    cursor = Math.ceil(cursor / size) * size;
    if (cursor + size > end) return null;
    allocs.push({ ...n, network: cursor, prefix: p, broadcast: cursor + size - 1, first: cursor + 1, last: cursor + size - 2, usable: size - 2 });
    cursor += size;
  }
  return { allocs, next: cursor };
}

/* ---------- Relations entre réseaux (§5.4, §7.4, §8) ---------- */

export const contains = (net: number, prefix: number, ip: number): boolean =>
  networkOf(ip, lenToMask(prefix)) === networkOf(net, lenToMask(prefix));

export function overlaps(a: Cidr, b: Cidr): boolean {
  return contains(a.ip, Math.min(a.prefix, b.prefix), b.ip);
}

/** Agrégation exacte : réseaux contigus, sans trou, alignés sur une frontière binaire. Null sinon. */
export function aggregate(nets: Cidr[]): Cidr | null {
  if (!nets.length) return null;
  const blocks = nets
    .map((n) => ({ start: networkOf(n.ip, lenToMask(n.prefix)), size: sizeOf(n.prefix) }))
    .sort((x, y) => x.start - y.start);
  let cursor = blocks[0].start;
  for (const b of blocks) {
    if (b.start !== cursor) return null;
    cursor += b.size;
  }
  const total = cursor - blocks[0].start;
  const prefix = 32 - Math.log2(total);
  if (!Number.isInteger(prefix) || blocks[0].start % total !== 0) return null;
  return { ip: blocks[0].start, prefix };
}

/** Plus petit préfixe couvrant toutes les adresses (même avec des trous). */
export function coveringPrefix(nets: Cidr[]): Cidr {
  let p = Math.min(...nets.map((n) => n.prefix));
  while (p > 0 && !nets.every((n) => contains(nets[0].ip, p, n.ip))) p--;
  return { ip: networkOf(nets[0].ip, lenToMask(p)), prefix: p };
}

/** Deux postes communiquent-ils sans routeur ? Chacun calcule le réseau de l'autre avec SON masque (§8.1). */
export function direct(a: Cidr, b: Cidr): { ok: boolean; aSeesB: boolean; bSeesA: boolean } {
  const aSeesB = contains(a.ip, a.prefix, b.ip);
  const bSeesA = contains(b.ip, b.prefix, a.ip);
  return { ok: aSeesB && bSeesA, aSeesB, bSeesA };
}

export interface RouteLike {
  net: number;
  prefix: number;
}

/** Route la plus spécifique : plus long préfixe parmi les routes qui contiennent la destination. */
export function longestMatch<T extends RouteLike>(routes: T[], dest: number): T | null {
  let best: T | null = null;
  for (const r of routes) if (contains(r.net, r.prefix, dest) && (!best || r.prefix > best.prefix)) best = r;
  return best;
}

/* ---------- Configuration d'un poste (§8.2, §11.15) ---------- */

export type PcProblem = 'ok' | 'passerelle-hors-reseau' | 'adresse-reseau' | 'adresse-broadcast' | 'apipa' | 'passerelle-egale';

export const PC_PROBLEM_LABEL: Record<PcProblem, string> = {
  ok: 'Configuration correcte',
  'passerelle-hors-reseau': 'La passerelle n’est pas dans le réseau du poste',
  'adresse-reseau': 'L’adresse du poste est l’adresse réseau',
  'adresse-broadcast': 'L’adresse du poste est l’adresse de broadcast',
  apipa: 'Pas de bail DHCP (adresse APIPA)',
  'passerelle-egale': 'Le poste a la même adresse que sa passerelle',
};

export function pcProblem(ip: number, prefix: number, gateway: number | null): PcProblem {
  if (qualify(ip).kind === 'apipa') return 'apipa';
  const a = analyse(ip, prefix);
  if (a.role === 'reseau') return 'adresse-reseau';
  if (a.role === 'broadcast') return 'adresse-broadcast';
  if (gateway !== null && gateway === ip) return 'passerelle-egale';
  if (gateway !== null && !contains(ip, prefix, gateway)) return 'passerelle-hors-reseau';
  return 'ok';
}
