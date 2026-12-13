import { Device } from '../engine/device';
import { Session } from '../engine/session';
import { ipRoute } from '../engine/show';
import { Dice } from '../exam/generator';
import {
  aggregate,
  analyse,
  bitsForSubnets,
  coveringPrefix,
  direct,
  fmtCidr,
  fmtIp,
  KIND_LABEL,
  lenToMask,
  longestMatch,
  maskStr,
  octetBin,
  octetName,
  octetOf,
  overlaps,
  parseIp,
  parsePrefix,
  PC_PROBLEM_LABEL,
  pcProblem,
  prefixForHosts,
  qualify,
  sizeOf,
  split,
  stepsFor,
  vlsm,
  type AddressKind,
  type Analysis,
  type CalcMethod,
  type PcProblem,
} from './calc';

/**
 * Questions de calcul IP générées à partir d'une graine (même graine, même question), sur le modèle des
 * exercices corrigés du cours. Le groupe « Côté Cisco » relie les calculs à la configuration IOS.
 */

export type QType =
  | 'binaire'
  | 'plage'
  | 'analyse'
  | 'hote'
  | 'direct'
  | 'prefixe'
  | 'decoupage'
  | 'vlsm'
  | 'agregation'
  | 'chevauchement'
  | 'wildcard'
  | 'config'
  | 'route'
  | 'erreur-ios'
  | 'poste';

export type QGroup = 'bases' | 'calculs' | 'decoupage' | 'cisco';

export const QGROUPS: { id: QGroup; label: string }[] = [
  { id: 'bases', label: 'Bases' },
  { id: 'calculs', label: 'Analyse d’une adresse' },
  { id: 'decoupage', label: 'Découpage et plans' },
  { id: 'cisco', label: 'Côté Cisco' },
];

export const QTYPES: { id: QType; group: QGroup; label: string; detail: string }[] = [
  { id: 'binaire', group: 'bases', label: 'Binaire', detail: 'convertir un octet' },
  { id: 'plage', group: 'bases', label: 'Plages', detail: 'privée, publique, spéciale' },
  { id: 'analyse', group: 'calculs', label: 'Analyse complète', detail: 'masque, réseau, broadcast, plage, hôtes' },
  { id: 'hote', group: 'calculs', label: 'Hôte valide ?', detail: 'réseau, broadcast ou hôte' },
  { id: 'direct', group: 'calculs', label: 'Même réseau ?', detail: 'communication directe ou routeur' },
  { id: 'prefixe', group: 'calculs', label: 'Préfixe pour N hôtes', detail: '2^h − 2 ≥ N' },
  { id: 'decoupage', group: 'decoupage', label: 'Découpage', detail: 'N sous-réseaux de même taille' },
  { id: 'vlsm', group: 'decoupage', label: 'VLSM', detail: 'plan d’adressage sans chevauchement' },
  { id: 'agregation', group: 'decoupage', label: 'Agrégation', detail: 'résumer des réseaux contigus' },
  { id: 'chevauchement', group: 'decoupage', label: 'Chevauchement', detail: 'deux préfixes peuvent-ils coexister ?' },
  { id: 'wildcard', group: 'cisco', label: 'Wildcard', detail: 'masque inversé des ACL' },
  { id: 'config', group: 'cisco', label: 'Calcul → commande', detail: 'ip address, ip route, access-list' },
  { id: 'route', group: 'cisco', label: 'show ip route', detail: 'route la plus spécifique' },
  { id: 'erreur-ios', group: 'cisco', label: 'Erreurs IOS', detail: 'Bad mask, overlaps, Inconsistent' },
  { id: 'poste', group: 'cisco', label: 'Dépannage d’un poste', detail: 'adresse, masque, passerelle' },
];

export type FieldKind = 'ip' | 'prefix' | 'number' | 'binary' | 'choice' | 'cmd';

export interface Field {
  id: string;
  label: string;
  kind: FieldKind;
  /** Réponse affichée en correction. */
  answer: string;
  choices?: string[];
  placeholder?: string;
  /** Validation propre (commandes IOS, préfixe) ; sinon comparaison selon `kind`. */
  accept?: (raw: string) => boolean;
  /** Indice ciblé sur l'erreur commise. */
  hint?: (raw: string) => string | undefined;
}

export interface Question {
  type: QType;
  seed: number;
  statement: string;
  /** Bloc affiché tel quel (sortie IOS ou ipconfig). */
  pre?: string[];
  fields: Field[];
  /** Correction pas à pas (Markdown en ligne). */
  explanation: string[];
  /** Saisie à ouvrir dans la calculatrice pour revoir la méthode. */
  calc?: string;
}

export interface FieldResult {
  id: string;
  ok: boolean;
  expected: string;
  hint?: string;
}

/* ---------- Saisie ---------- */

const clean = (raw: string) => raw.trim().replace(/\s+/g, ' ');
const digits = (raw: string) => raw.replace(/[\s\u202f.,']/g, '');

export function fieldOk(f: Field, raw: string): boolean {
  if (f.accept) return f.accept(raw);
  const v = clean(raw);
  switch (f.kind) {
    case 'ip': {
      const p = parseIp(v);
      return p !== null && p === parseIp(f.answer);
    }
    case 'prefix': {
      const p = parsePrefix(v);
      return p !== null && p === parsePrefix(f.answer);
    }
    case 'number':
      return /^\d+$/.test(digits(v)) && Number(digits(v)) === Number(digits(f.answer));
    case 'binary':
      return v.replace(/[\s.]/g, '') === f.answer.replace(/[\s.]/g, '');
    case 'choice':
    case 'cmd':
      return v.toLowerCase() === f.answer.toLowerCase();
  }
}

export function checkAnswers(q: Question, answers: Record<string, string>): FieldResult[] {
  return q.fields.map((f) => {
    const raw = answers[f.id] ?? '';
    const ok = fieldOk(f, raw);
    return { id: f.id, ok, expected: f.answer, hint: ok || !raw.trim() ? undefined : f.hint?.(raw) };
  });
}

/* ---------- Tirages ---------- */

const oct = (a: number, b: number, c: number, e: number) => ((a << 24) | (b << 16) | (c << 8) | e) >>> 0;

/** Une adresse vraisemblable : surtout privée, parfois publique. */
function randomIp(d: Dice): number {
  const f = d.int(0, 9);
  const o = () => d.int(0, 255);
  if (f < 4) return oct(192, 168, o(), o());
  if (f < 6) return oct(10, o(), o(), o());
  if (f < 8) return oct(172, d.int(16, 31), o(), o());
  return oct(d.pick([81, 85, 91, 109, 145, 176, 193, 195, 212, 217]), o(), o(), o());
}

/** Un hôte utilisable du réseau (rang tiré au hasard, ou imposé). */
function hostIn(d: Dice, a: Analysis, rank?: number): number {
  return a.first + (rank ?? d.int(0, Math.min(a.usable, 4000) - 1));
}

/** Indice pour une adresse réseau fausse : dit à quelle étape de la méthode l'erreur se situe. */
function networkHint(a: Analysis, m: CalcMethod = 'bloc') {
  return (raw: string) => {
    const v = parseIp(clean(raw));
    if (v === null) return 'Écris une adresse en décimal pointé.';
    const vo = octetOf(v, a.octet);
    const ipO = octetOf(a.ip, a.octet);
    if (m === 'pas') {
      const maskO = 256 - a.block;
      if (a.block > 1 && vo === ipO && ipO !== a.blockStart) return `Tu as recopié ${ipO} : ${ipO} ÷ ${a.block}, tronque, puis × ${a.block} = ${a.blockStart}.`;
      if (a.block > 1 && vo === a.blockStart + a.block) return 'Le réseau trouvé dépasse ton octet : tu as arrondi au lieu de tronquer, recule d’un bloc.';
      if (a.block > 1 && maskO !== a.block && vo === Math.floor(ipO / maskO) * maskO) return `Tu as divisé par le masque (${maskO}) : on divise par le pas (${a.block}), toujours le petit nombre.`;
      if (vo % a.block !== 0) return `Sur le ${octetName(a.octet)} : ${ipO} ÷ ${a.block} tronqué, × ${a.block}.`;
      return 'Avant l’octet de travail on recopie l’adresse ; après, tous les octets du réseau valent 0.';
    }
    if (vo === ipO && a.block > 1 && ipO !== a.blockStart) return `Tu as recopié l'octet intéressant (${ipO}) : il faut le multiple de ${a.block} inférieur ou égal, soit ${a.blockStart}.`;
    if (vo % a.block === 0 && vo !== a.blockStart) return `Bonne taille de bloc (${a.block}) mais mauvais multiple : ${ipO} est dans le bloc ${a.blockStart}–${a.blockEnd}.`;
    if (vo % a.block !== 0) return `Dans le ${octetName(a.octet)}, le réseau est un multiple de la taille de bloc (256 − ${256 - a.block} = ${a.block}).`;
    return 'Avant l’octet intéressant on recopie l’adresse ; après, tous les octets du réseau valent 0.';
  };
}

function broadcastHint(a: Analysis, m: CalcMethod = 'bloc') {
  return (raw: string) => {
    const v = parseIp(clean(raw));
    if (v === null) return 'Écris une adresse en décimal pointé.';
    const unit = m === 'pas' ? 'pas' : 'bloc';
    if (v === a.broadcast + 1) return `C’est l’adresse du réseau suivant : le broadcast vaut réseau + ${unit} − 1.`;
    if (v === a.network) return 'C’est l’adresse réseau (bits hôte à 0) ; le broadcast a tous ses bits hôte à 1.';
    if (m === 'pas') return `Broadcast : ${a.blockStart} + ${a.block} − 1 = ${a.blockEnd} sur le ${octetName(a.octet)}, puis 255 derrière.`;
    return `Broadcast : ${a.blockStart} + ${a.block} − 1 = ${a.blockEnd} dans le ${octetName(a.octet)}, puis 255 dans les octets suivants.`;
  };
}

function maskHint(prefix: number) {
  return (raw: string) => {
    const v = parseIp(clean(raw));
    if (v !== null && v === ~lenToMask(prefix) >>> 0) return 'C’est la wildcard (masque inversé des ACL), pas le masque.';
    return `/${prefix} : ${prefix} bits à 1 en partant de la gauche.`;
  };
}

function usableHint(a: Analysis) {
  return (raw: string) => {
    const n = Number(digits(raw));
    if (n === a.total) return 'Ça, c’est le nombre d’adresses : retire l’adresse réseau et le broadcast (2^h − 2).';
    if (n === a.total - 1) return 'Il faut retirer DEUX adresses : réseau et broadcast.';
    return `h = 32 − ${a.prefix} = ${a.hostBits} bits hôte, puis 2^h − 2.`;
  };
}

const ipField = (id: string, label: string, v: number, hint?: (raw: string) => string | undefined): Field => ({
  id, label, kind: 'ip', answer: fmtIp(v), placeholder: 'a.b.c.d', hint,
});

/* ---------- Bases ---------- */

function binaire(d: Dice, seed: number): Question {
  const pool = [0, 1, 10, 34, 64, 127, 128, 168, 172, 192, 200, 224, 240, 248, 252, 254, 255];
  const n = d.chance(0.5) ? d.pick(pool) : d.int(0, 255);
  const decomposition = [128, 64, 32, 16, 8, 4, 2, 1].filter((w) => n & w);
  const explanation = ['Poids des bits : 128, 64, 32, 16, 8, 4, 2, 1.', `${n} = ${decomposition.join(' + ') || '0'} → ${octetBin(n)}.`];
  if (d.chance(0.5)) {
    return {
      type: 'binaire', seed,
      statement: `Convertis l'octet **${n}** en binaire (8 bits).`,
      fields: [{ id: 'bin', label: 'Binaire', kind: 'binary', answer: octetBin(n), placeholder: '8 bits', hint: () => 'Teste chaque poids de 128 à 1 : si tu peux le soustraire, le bit vaut 1.' }],
      explanation,
    };
  }
  return {
    type: 'binaire', seed,
    statement: `Convertis l'octet **${octetBin(n)}** en décimal.`,
    fields: [{ id: 'dec', label: 'Décimal', kind: 'number', answer: String(n), hint: () => 'Additionne seulement les poids dont le bit vaut 1.' }],
    explanation,
  };
}

const PLAGE_CHOICES: AddressKind[] = ['privee', 'publique', 'loopback', 'apipa', 'multicast', 'broadcast-limite'];

function plage(d: Dice, seed: number): Question {
  const o = () => d.int(0, 255);
  const kind = d.pick<AddressKind>([...PLAGE_CHOICES, 'privee', 'publique']);
  let ip: number;
  switch (kind) {
    case 'privee':
      ip = d.pick([oct(10, o(), o(), o()), oct(172, d.int(16, 31), o(), o()), oct(192, 168, o(), o())]);
      break;
    case 'publique':
      // Pièges classiques : 172.15 et 172.32, 192.167 et 192.169, 11.x
      ip = d.pick([oct(172, d.pick([15, 32, 33, 40]), o(), o()), oct(192, d.pick([167, 169]), o(), o()), oct(d.pick([8, 11, 81, 193, 212]), o(), o(), o())]);
      break;
    case 'loopback':
      ip = oct(127, d.chance(0.5) ? 0 : o(), d.chance(0.5) ? 0 : o(), d.int(1, 254));
      break;
    case 'apipa':
      ip = oct(169, 254, o(), d.int(1, 254));
      break;
    case 'multicast':
      ip = oct(d.int(224, 239), d.chance(0.5) ? 0 : o(), 0, d.int(1, 255));
      break;
    default:
      ip = 0xffffffff;
  }
  const q = qualify(ip);
  return {
    type: 'plage', seed,
    statement: `Qualifie l'adresse **${fmtIp(ip)}**.`,
    fields: [{ id: 'kind', label: 'Type', kind: 'choice', answer: KIND_LABEL[q.kind], choices: PLAGE_CHOICES.map((k) => KIND_LABEL[k]) }],
    explanation: [
      `${fmtIp(ip)} appartient à ${q.range}.`,
      'Privées RFC 1918 : 10.0.0.0/8, 172.16.0.0/12 (172.16 à 172.31), 192.168.0.0/16. Spéciales : 127/8 loopback, 169.254/16 APIPA, 224/4 multicast, 255.255.255.255 broadcast limité.',
    ],
  };
}

/* ---------- Analyse d'une adresse ---------- */

function analyseQ(d: Dice, seed: number, m: CalcMethod): Question {
  const prefix = d.pick([12, 13, 16, 19, 20, 21, 22, 23, 24, 25, 26, 26, 27, 27, 28, 28, 29, 30]);
  const base = analyse(randomIp(d), prefix);
  const ip = base.role === 'hote' ? base.ip : base.first + 1;
  const r = analyse(ip, prefix);
  const withMask = d.chance(0.3);
  return {
    type: 'analyse', seed,
    statement: withMask ? `Analyse l'adresse **${fmtIp(ip)}** avec le masque **${maskStr(prefix)}**.` : `Analyse l'adresse **${fmtCidr(ip, prefix)}**.`,
    fields: [
      withMask
        ? { id: 'prefix', label: 'Préfixe', kind: 'prefix', answer: `/${prefix}`, placeholder: '/n', hint: () => 'Compte les bits à 1 du masque (255 = 8, 254 = 7, 252 = 6, 248 = 5, 240 = 4, 224 = 3, 192 = 2, 128 = 1).' }
        : { id: 'mask', label: 'Masque', kind: 'ip', answer: maskStr(prefix), placeholder: 'a.b.c.d', hint: maskHint(prefix) },
      ipField('network', 'Adresse réseau', r.network, networkHint(r, m)),
      ipField('broadcast', 'Broadcast', r.broadcast, broadcastHint(r, m)),
      ipField('first', 'Premier hôte', r.first, () => 'Premier hôte = adresse réseau + 1.'),
      ipField('last', 'Dernier hôte', r.last, () => 'Dernier hôte = broadcast − 1.'),
      { id: 'usable', label: 'Hôtes utilisables', kind: 'number', answer: String(r.usable), hint: usableHint(r) },
    ],
    explanation: stepsFor(r, m).map((s) => `**${s.titre}** — ${s.detail}`),
    calc: fmtCidr(ip, prefix),
  };
}

const ROLE_CHOICES = ['Adresse réseau', 'Hôte utilisable', 'Broadcast', 'Hors de ce réseau'];

function hote(d: Dice, seed: number, m: CalcMethod): Question {
  const prefix = d.pick([20, 22, 23, 24, 25, 26, 27, 28, 29]);
  const net = analyse(randomIp(d), prefix);
  const ip = [net.network, net.broadcast, (net.broadcast + 1) >>> 0, net.first, net.last, hostIn(d, net)][d.int(0, 5)];
  const outside = ip > net.broadcast;
  const answer = outside ? ROLE_CHOICES[3] : ip === net.network ? ROLE_CHOICES[0] : ip === net.broadcast ? ROLE_CHOICES[2] : ROLE_CHOICES[1];
  return {
    type: 'hote', seed,
    statement: `Dans le réseau **${fmtCidr(net.network, prefix)}**, que représente l'adresse **${fmtIp(ip)}** ?`,
    fields: [{ id: 'role', label: 'Réponse', kind: 'choice', answer, choices: ROLE_CHOICES }],
    explanation: [
      `/${prefix} : ${m === 'pas' ? (prefix % 8 === 0 ? 'pas de 256, aucun calcul' : `pas de ${net.block} sur le ${octetName(net.octet)}`) : `bloc de ${net.block} dans le ${octetName(net.octet)}`}. ${fmtCidr(net.network, prefix)} couvre ${fmtIp(net.network)} à ${fmtIp(net.broadcast)}.`,
      `Hôtes utilisables : ${fmtIp(net.first)} à ${fmtIp(net.last)}.`,
      outside ? `${fmtIp(ip)} dépasse le broadcast : c'est déjà le réseau suivant.` : `${fmtIp(ip)} → ${answer.toLowerCase()}.`,
    ],
    calc: fmtCidr(net.network, prefix),
  };
}

const DIRECT_CHOICES = ['Communication directe', 'Routeur nécessaire'];

/** Méthode du pas : octets avant l'octet de travail identiques ? Puis même bloc (octet ÷ pas tronqué × pas) ? */
function directPas(a: Analysis, ipA: number, ipB: number): string[] {
  const o = a.octet;
  const head = (ip: number) => [0, 1, 2, 3].slice(0, o).map((i) => octetOf(ip, i)).join('.');
  if (a.prefix % 8 === 0) {
    const n = a.prefix / 8;
    const h = (ip: number) => [0, 1, 2, 3].slice(0, n).map((i) => octetOf(ip, i)).join('.');
    return [`/${a.prefix} : aucun calcul, on compare les ${n} premiers octets : ${h(ipA)} et ${h(ipB)}.`];
  }
  const lines = [`Pas de ${a.block} sur le ${octetName(o)}.`];
  if (head(ipA) !== head(ipB)) return [...lines, `1. Octets avant l'octet de travail : ${head(ipA)} et ${head(ipB)} sont différents.`];
  const blk = (ip: number) => {
    const v = octetOf(ip, o);
    const q = Math.floor(v / a.block);
    return `${v} ÷ ${a.block} → ${q} → ${q * a.block}`;
  };
  return [
    ...lines,
    `1. Octets avant l'octet de travail${head(ipA) ? ` : ${head(ipA)} des deux côtés` : ''}, identiques.`,
    `2. Même bloc ? PC-A : ${blk(ipA)} ; PC-B : ${blk(ipB)}.`,
  ];
}

function directQ(d: Dice, seed: number, m: CalcMethod): Question {
  const prefix = d.pick([20, 21, 22, 23, 24, 25, 26, 27, 28]);
  const a = analyse(randomIp(d), prefix);
  const ipA = hostIn(d, a);
  // Autre poste : même réseau, ou réseau voisin (plus piégeux qu'une adresse au hasard).
  const neighbour = d.chance(0.5) ? a.broadcast + 1 + d.int(1, Math.min(a.usable, 200)) : a.network - d.int(2, Math.min(a.total, 200));
  const ipB = (d.chance(0.5) ? hostIn(d, a) : neighbour) >>> 0;
  const res = direct({ ip: ipA, prefix }, { ip: ipB, prefix });
  return {
    type: 'direct', seed,
    statement: `PC-A **${fmtCidr(ipA, prefix)}** et PC-B **${fmtCidr(ipB, prefix)}** sont branchés sur le même switch, dans le même VLAN. Peuvent-ils communiquer sans routeur ?`,
    fields: [{ id: 'direct', label: 'Réponse', kind: 'choice', answer: DIRECT_CHOICES[res.ok ? 0 : 1], choices: DIRECT_CHOICES }],
    explanation: [
      ...(m === 'pas' ? directPas(a, ipA, ipB) : [
        `Bloc de ${a.block} dans le ${octetName(a.octet)}.`,
        `PC-A : ${fmtIp(ipA)} ET ${maskStr(prefix)} = ${fmtIp(a.network)}.`,
        `PC-B : ${fmtIp(ipB)} ET ${maskStr(prefix)} = ${fmtIp(analyse(ipB, prefix).network)}.`,
      ]),
      res.ok ? 'Même réseau : ARP puis trame directe.' : 'Réseaux différents : chaque PC envoie à sa passerelle, il faut un routeur.',
    ],
    calc: fmtCidr(ipA, prefix),
  };
}

function prefixe(d: Dice, seed: number): Question {
  const hosts = d.pick([d.int(3, 14), d.int(15, 62), d.int(63, 254), d.int(255, 1022), d.int(1023, 4094), d.pick([30, 62, 126, 254, 510, 500, 1000])]);
  const p = prefixForHosts(hosts)!;
  const h = 32 - p;
  return {
    type: 'prefixe', seed,
    statement: `Quel est le préfixe **minimal** (le réseau le plus petit) pour **${hosts} hôtes** ? Donne aussi le masque.`,
    fields: [
      {
        id: 'prefix', label: 'Préfixe', kind: 'prefix', answer: `/${p}`, placeholder: '/n',
        hint: (raw) => {
          const v = parsePrefix(clean(raw));
          if (v === p + 1) return `/${p + 1} n'offre que ${2 ** (h - 1) - 2} hôtes : n'oublie pas de retirer réseau et broadcast.`;
          if (v !== null && v < p) return 'Ça marche, mais ce n’est pas le plus petit réseau possible : on gaspille des adresses.';
          return `Cherche le plus petit h tel que 2^h − 2 ≥ ${hosts}.`;
        },
      },
      { id: 'mask', label: 'Masque', kind: 'ip', answer: maskStr(p), hint: maskHint(p) },
    ],
    explanation: [
      `2^${h - 1} − 2 = ${2 ** (h - 1) - 2} < ${hosts} : insuffisant.`,
      `2^${h} − 2 = ${2 ** h - 2} ≥ ${hosts} : il faut ${h} bits hôte.`,
      `Préfixe = 32 − ${h} = /${p}, masque ${maskStr(p)}.`,
    ],
  };
}

/* ---------- Découpage et plans ---------- */

function decoupage(d: Dice, seed: number, m: CalcMethod): Question {
  const base = d.pick([24, 24, 24, 16, 22, 23]);
  const count = d.pick([2, 3, 4, 5, 6, 8, 10, 12, 16]);
  const net = analyse(randomIp(d), base).network;
  const s = split(net, base, count)!;
  const n = d.int(2, Math.min(4, s.subnets.length));
  const target = analyse(s.subnets[n - 1], s.prefix);
  const bits = bitsForSubnets(count);
  return {
    type: 'decoupage', seed,
    statement: `Découpe **${fmtCidr(net, base)}** en **au moins ${count}** sous-réseaux de même taille. Donne le nouveau préfixe, puis l'adresse et le broadcast du **sous-réseau n° ${n}** (le n° 1 commence à ${fmtIp(net)}).`,
    fields: [
      {
        id: 'prefix', label: 'Nouveau préfixe', kind: 'prefix', answer: `/${s.prefix}`, placeholder: '/n',
        hint: (raw) => {
          const v = parsePrefix(clean(raw));
          if (v !== null && v >= base && 2 ** (v - base) < count) return `/${v} ne donne que ${2 ** (v - base)} sous-réseaux.`;
          return `Emprunte s bits avec 2^s ≥ ${count}.`;
        },
      },
      ipField('network', `Sous-réseau n° ${n}`, target.network, () => `Chaque sous-réseau fait ${sizeOf(s.prefix)} adresses : le n° ${n} commence à ${fmtIp(net)} + ${n - 1} × ${sizeOf(s.prefix)}.`),
      ipField('broadcast', `Broadcast du n° ${n}`, target.broadcast, broadcastHint(target, m)),
    ],
    explanation: [
      `2^${bits} = ${2 ** bits} ≥ ${count} : on emprunte ${bits} bit${bits > 1 ? 's' : ''}, /${base} → /${s.prefix} (${maskStr(s.prefix)}).`,
      `Chaque sous-réseau : ${sizeOf(s.prefix)} adresses, ${sizeOf(s.prefix) - 2} hôtes.`,
      `Sous-réseaux : ${s.subnets.slice(0, 4).map(fmtIp).join(', ')}${s.subnets.length > 4 ? ', …' : ''}.`,
      `N° ${n} : ${fmtCidr(target.network, s.prefix)}, broadcast ${fmtIp(target.broadcast)}.`,
    ],
    calc: fmtCidr(target.network, s.prefix),
  };
}

const LAN_NAMES = ['Ventes', 'Compta', 'RH', 'Direction', 'Atelier', 'Labo', 'WiFi-Invites', 'Profs', 'Eleves', 'Serveurs'];
const LINK = 'Lien R1-R2';

function vlsmQ(d: Dice, seed: number): Question {
  const base = oct(192, 168, d.int(0, 255), 0);
  const names = d.take(LAN_NAMES, 3);
  const needs = [
    { name: names[0], hosts: d.int(33, 110) },
    { name: names[1], hosts: d.int(13, 60) },
    { name: names[2], hosts: d.int(3, 28) },
    { name: LINK, hosts: 2 },
  ];
  const order = d.shuffle(needs);
  // 128 + 64 + 32 + 4 au plus : un /24 suffit toujours.
  const res = vlsm(base, 24, order)!;
  const fields = res.allocs.flatMap((al): Field[] => {
    const key = al.name === LINK ? 'lien' : `l${names.indexOf(al.name)}`;
    return [
      ipField(`${key}-net`, `${al.name} : réseau`, al.network, () => `Réserve les besoins du plus grand au plus petit, sans trou, depuis ${fmtIp(base)}.`),
      { id: `${key}-prefix`, label: `${al.name} : préfixe`, kind: 'prefix', answer: `/${al.prefix}`, placeholder: '/n', hint: () => `Plus petit préfixe avec 2^h − 2 ≥ ${al.hosts}.` },
    ];
  });
  return {
    type: 'vlsm', seed,
    statement: `Dans **${fmtCidr(base, 24)}**, crée un plan VLSM sans chevauchement pour : ${order.map((n) => `**${n.name}** (${n.hosts} hôtes)`).join(', ')}. Méthode du cours : du plus grand au plus petit, à partir de ${fmtIp(base)}.`,
    fields,
    explanation: [
      `Ordre de réservation : ${res.allocs.map((x) => `${x.name} (${x.hosts})`).join(' → ')}.`,
      ...res.allocs.map((x) => `${x.name} : /${x.prefix} (${x.usable} hôtes) → ${fmtCidr(x.network, x.prefix)}, broadcast ${fmtIp(x.broadcast)}, hôtes ${fmtIp(x.first)} à ${fmtIp(x.last)}.`),
      `Réserve libre à partir de ${fmtIp(res.next)}.`,
    ],
  };
}

const YES_NO = ['Oui', 'Non'];

function agregation(d: Dice, seed: number): Question {
  const count = d.pick([2, 4, 4, 8]);
  const p = d.pick([23, 24, 24, 24, 25]);
  const size = sizeOf(p);
  const groupPrefix = p - Math.log2(count);
  const aligned = analyse(randomIp(d), groupPrefix).network;
  const start = d.chance(0.65) ? aligned : aligned + size; // décalé d'un réseau : non aligné
  const nets = Array.from({ length: count }, (_, i) => ({ ip: (start + i * size) >>> 0, prefix: p }));
  const agg = aggregate(nets);
  const cover = coveringPrefix(nets);
  return {
    type: 'agregation', seed,
    statement: `Peut-on résumer **exactement** ces réseaux en une seule route ? ${nets.map((n) => `\`${fmtCidr(n.ip, p)}\``).join(', ')}. Si oui, donne la route agrégée.`,
    fields: [
      { id: 'ok', label: 'Agrégeable exactement ?', kind: 'choice', answer: agg ? 'Oui' : 'Non', choices: YES_NO },
      ...(agg
        ? [
            ipField('net', 'Réseau agrégé', agg.ip, () => 'Le réseau agrégé commence au premier réseau de la liste.'),
            { id: 'prefix', label: 'Préfixe agrégé', kind: 'prefix' as const, answer: `/${agg.prefix}`, placeholder: '/n', hint: () => `${count} × ${size} = ${count * size} adresses = 2^${Math.log2(count * size)}.` },
          ]
        : []),
    ],
    explanation: agg
      ? [
          `${count} réseaux /${p} contigus = ${count * size} adresses = 2^${32 - agg.prefix} → /${agg.prefix}.`,
          `${fmtIp(agg.ip)} est aligné sur une frontière de ${count * size} adresses.`,
          `Route : ${fmtCidr(agg.ip, agg.prefix)} (${fmtIp(agg.ip)} à ${fmtIp(agg.ip + count * size - 1)}).`,
        ]
      : [
          `${count} × ${size} = ${count * size} adresses donnerait un /${groupPrefix}, mais ${fmtIp(start)} n'est pas aligné sur une frontière de ${count * size} adresses.`,
          `Le plus petit préfixe qui les couvre est ${fmtCidr(cover.ip, cover.prefix)} : il inclurait des réseaux en trop.`,
        ],
  };
}

function chevauchement(d: Dice, seed: number): Question {
  const pa = d.pick([22, 23, 24, 25, 26]);
  const a = analyse(randomIp(d), pa).network;
  const pb = Math.min(30, pa + d.int(1, 3));
  const b = (d.chance(0.5) ? a + d.int(0, 2 ** (pb - pa) - 1) * sizeOf(pb) : a + sizeOf(pa) + d.int(0, 3) * sizeOf(pb)) >>> 0;
  const [x, y] = d.shuffle([{ ip: a, prefix: pa }, { ip: b, prefix: pb }]);
  const ov = overlaps(x, y);
  const end = (c: { ip: number; prefix: number }) => fmtIp(c.ip + sizeOf(c.prefix) - 1);
  return {
    type: 'chevauchement', seed,
    statement: `Les réseaux **${fmtCidr(x.ip, x.prefix)}** et **${fmtCidr(y.ip, y.prefix)}** peuvent-ils être attribués à deux VLAN différents ?`,
    fields: [{ id: 'ok', label: 'Réponse', kind: 'choice', answer: ov ? 'Non' : 'Oui', choices: YES_NO }],
    explanation: [
      `${fmtCidr(x.ip, x.prefix)} couvre ${fmtIp(x.ip)} à ${end(x)}.`,
      `${fmtCidr(y.ip, y.prefix)} couvre ${fmtIp(y.ip)} à ${end(y)}.`,
      ov ? 'Les plages se recouvrent : routage ambigu. Sur un routeur, IOS refuse avec « overlaps with ».' : 'Aucune adresse commune : ils peuvent coexister.',
    ],
  };
}

/* ---------- Côté Cisco ---------- */

function wildcard(d: Dice, seed: number, m: CalcMethod): Question {
  const prefix = d.pick([8, 12, 16, 20, 22, 23, 24, 24, 25, 26, 27, 28, 29, 30]);
  const a = analyse(randomIp(d), prefix);
  const acl = d.int(1, 99);
  return {
    type: 'wildcard', seed,
    statement: `Pour autoriser tout le réseau du poste **${fmtCidr(hostIn(d, a), prefix)}** dans l'ACL standard ${acl}, quelle adresse réseau et quelle **wildcard** faut-il écrire ?`,
    fields: [
      ipField('net', 'Adresse réseau', a.network, networkHint(a, m)),
      {
        ...ipField('wild', 'Wildcard', a.wildcard),
        hint: (raw) => {
          if (parseIp(clean(raw)) === a.mask) return 'Ça, c’est le masque. Une ACL attend la wildcard : 255 − chaque octet du masque.';
          return `Wildcard = 255.255.255.255 − masque, octet par octet (${m === 'pas' ? 'pas' : 'bloc'} ${a.block} → ${a.block - 1} dans le ${octetName(a.octet)}).`;
        },
      },
    ],
    explanation: [
      `Masque /${prefix} = ${fmtIp(a.mask)}.`,
      `Wildcard = 255.255.255.255 − ${fmtIp(a.mask)} = ${fmtIp(a.wildcard)} (bit à 0 : doit correspondre ; bit à 1 : peu importe).`,
      `Commande : \`access-list ${acl} permit ${fmtIp(a.network)} ${fmtIp(a.wildcard)}\``,
    ],
    calc: fmtCidr(a.network, prefix),
  };
}

const tokens = (raw: string) => clean(raw).toLowerCase().split(' ');
/** Mot-clé IOS abrégé : au moins `min` lettres, préfixe du mot complet. */
const kw = (t: string | undefined, word: string, min: number) => !!t && t.length >= min && word.startsWith(t);

function cmdHint(expect: { ip?: number; net?: number; mask?: number; wildcard?: number }) {
  return (raw: string) => {
    const t = tokens(raw);
    if (t.some((x) => x.includes('/'))) return 'IOS n’accepte pas la notation /n : écris le masque en décimal pointé.';
    const vals = t.map((x) => parseIp(x));
    if (expect.wildcard !== undefined && vals.includes(~expect.wildcard >>> 0)) return 'Une ACL attend une wildcard, pas un masque.';
    if (expect.mask !== undefined && expect.mask !== 0 && vals.includes(~expect.mask >>> 0)) return 'C’est une wildcard : ici IOS attend le masque.';
    if (expect.net !== undefined && !vals.includes(expect.net)) return 'Il faut l’adresse du réseau (bits hôte à 0), pas celle d’un hôte : sinon IOS répond « %Inconsistent address and mask ».';
    if (expect.ip !== undefined && !vals.includes(expect.ip)) return 'Vérifie l’adresse demandée (première ou dernière adresse utilisable).';
    return 'Vérifie la syntaxe et l’ordre des arguments.';
  };
}

function config(d: Dice, seed: number, m: CalcMethod): Question {
  const prefix = d.pick([22, 23, 24, 25, 26, 27, 28, 29]);
  const a = analyse(randomIp(d), prefix);
  const pc = hostIn(d, a, d.int(1, Math.max(1, a.usable - 2)));
  const variant = d.int(0, 2);
  if (variant === 0) {
    const last = d.chance(0.5);
    const ip = last ? a.last : a.first;
    const port = d.pick(['GigabitEthernet0/0', 'GigabitEthernet0/1', 'GigabitEthernet0/2']);
    const answer = `ip address ${fmtIp(ip)} ${fmtIp(a.mask)}`;
    return {
      type: 'config', seed,
      statement: `Le PC du LAN est en **${fmtCidr(pc, prefix)}**. Sur R1, tu es dans \`interface ${port}\` : écris la commande qui donne à l'interface la **${last ? 'dernière' : 'première'} adresse utilisable** du réseau du PC (elle servira de passerelle).`,
      fields: [{
        id: 'cmd', label: 'R1(config-if)#', kind: 'cmd', answer, placeholder: 'ip address …',
        accept: (raw) => {
          const t = tokens(raw);
          return t.length === 4 && kw(t[0], 'ip', 2) && kw(t[1], 'address', 3) && parseIp(t[2]) === ip && parseIp(t[3]) === a.mask;
        },
        hint: cmdHint({ ip, mask: a.mask }),
      }],
      explanation: [
        ...(m === 'pas' ? stepsFor(a, m).slice(0, 5) : a.steps.slice(3, 8)).map((s) => `**${s.titre}** — ${s.detail}`),
        `${last ? 'Dernière' : 'Première'} adresse utilisable : ${fmtIp(ip)}. IOS veut le masque en décimal pointé : \`${answer}\``,
      ],
      calc: fmtCidr(pc, prefix),
    };
  }
  if (variant === 1) {
    const hop = oct(10, d.int(0, 255), d.int(0, 255), d.int(0, 63) * 4 + d.int(1, 2));
    const answer = `ip route ${fmtIp(a.network)} ${fmtIp(a.mask)} ${fmtIp(hop)}`;
    return {
      type: 'config', seed,
      statement: `Derrière R2 (joignable en **${fmtIp(hop)}**) se trouve le PC **${fmtCidr(pc, prefix)}**. Écris sur R1 la **route statique** vers tout le LAN de ce PC.`,
      fields: [{
        id: 'cmd', label: 'R1(config)#', kind: 'cmd', answer, placeholder: 'ip route …',
        accept: (raw) => {
          const t = tokens(raw);
          return t.length === 5 && kw(t[0], 'ip', 2) && kw(t[1], 'route', 3) && parseIp(t[2]) === a.network && parseIp(t[3]) === a.mask && parseIp(t[4]) === hop;
        },
        hint: cmdHint({ net: a.network, mask: a.mask }),
      }],
      explanation: [
        `Réseau du PC : ${fmtIp(pc)} ET ${fmtIp(a.mask)} = ${fmtIp(a.network)}.`,
        `\`ip route <réseau> <masque> <prochain saut>\` : \`${answer}\``,
      ],
      calc: fmtCidr(pc, prefix),
    };
  }
  const acl = d.int(1, 99);
  const answer = `access-list ${acl} permit ${fmtIp(a.network)} ${fmtIp(a.wildcard)}`;
  return {
    type: 'config', seed,
    statement: `Pour le NAT, écris l'**ACL standard ${acl}** qui autorise tout le LAN du PC **${fmtCidr(pc, prefix)}**.`,
    fields: [{
      id: 'cmd', label: 'R1(config)#', kind: 'cmd', answer, placeholder: 'access-list …',
      accept: (raw) => {
        const t = tokens(raw);
        return t.length === 5 && kw(t[0], 'access-list', 3) && Number(t[1]) === acl && kw(t[2], 'permit', 3) && parseIp(t[3]) === a.network && parseIp(t[4]) === a.wildcard;
      },
      hint: cmdHint({ net: a.network, wildcard: a.wildcard }),
    }],
    explanation: [
      `Réseau : ${fmtIp(a.network)} ; masque ${fmtIp(a.mask)} → wildcard ${fmtIp(a.wildcard)}.`,
      `Commande : \`${answer}\``,
    ],
    calc: fmtCidr(pc, prefix),
  };
}

const CONNECTED = 'G0/0 (directement connecté)';

/** La table est produite par le vrai moteur IOS du simulateur (show ip route). */
function route(d: Dice, seed: number): Question {
  const r1 = new Session(Device.router({ hostname: 'R1' }), { booted: true });
  const lanPrefix = d.pick([24, 25, 26]);
  const lan = analyse(oct(192, 168, d.int(0, 255), d.int(0, 255)), lanPrefix);
  const l1 = oct(10, d.int(0, 127), d.int(0, 255), d.int(0, 63) * 4);
  const l2 = (l1 + (1 << 16)) >>> 0;
  const hopA = l1 + 2;
  const hopB = l2 + 2;
  const big = oct(172, d.int(16, 31), 0, 0);
  const midPrefix = d.pick([20, 22, 24]);
  const mid = (big + d.int(0, 2 ** (midPrefix - 16) - 1) * sizeOf(midPrefix)) >>> 0;
  const smallPrefix = midPrefix + d.pick([2, 3, 4]);
  const small = (mid + d.int(0, 2 ** (smallPrefix - midPrefix) - 1) * sizeOf(smallPrefix)) >>> 0;
  const [hBig, hMid] = d.shuffle([hopA, hopB]);
  const statics = [
    { net: big, prefix: 16, hop: hBig },
    { net: mid, prefix: midPrefix, hop: hMid },
    { net: small, prefix: smallPrefix, hop: hBig },
    ...(d.chance(0.6) ? [{ net: 0, prefix: 0, hop: d.pick([hopA, hopB]) }] : []),
  ];
  for (const line of [
    'enable', 'configure terminal',
    'interface GigabitEthernet0/0', `ip address ${fmtIp(lan.first)} ${fmtIp(lan.mask)}`, 'no shutdown',
    'interface GigabitEthernet0/1', `ip address ${fmtIp(l1 + 1)} 255.255.255.252`, 'no shutdown',
    'interface GigabitEthernet0/2', `ip address ${fmtIp(l2 + 1)} 255.255.255.252`, 'no shutdown', 'exit',
    ...statics.map((s) => `ip route ${fmtIp(s.net)} ${maskStr(s.prefix)} ${fmtIp(s.hop)}`),
    'end',
  ]) r1.submit(line);
  const table = [
    { net: lan.network, prefix: lanPrefix, via: CONNECTED },
    { net: l1, prefix: 30, via: 'G0/1 (directement connecté)' },
    { net: l2, prefix: 30, via: 'G0/2 (directement connecté)' },
    ...statics.map((s) => ({ net: s.net, prefix: s.prefix, via: fmtIp(s.hop) })),
  ];
  const dest = d.pick([
    small + d.int(1, sizeOf(smallPrefix) - 2),
    mid + d.int(1, sizeOf(midPrefix) - 2),
    big + d.int(1, 65534),
    hostIn(d, lan),
    oct(d.pick([8, 9, 81, 193]), d.int(0, 255), d.int(0, 255), d.int(1, 254)),
  ]) >>> 0;
  const best = longestMatch(table, dest);
  const none = 'Paquet rejeté (aucune route)';
  const matching = table.filter((t) => longestMatch([t], dest));
  return {
    type: 'route', seed,
    statement: `Voici \`show ip route\` sur R1. Un paquet arrive pour **${fmtIp(dest)}** : par où R1 l'envoie-t-il ?`,
    pre: ['R1#show ip route', ...ipRoute(r1.device)],
    fields: [{ id: 'via', label: 'Sortie', kind: 'choice', answer: best ? best.via : none, choices: [CONNECTED, fmtIp(hopA), fmtIp(hopB), none] }],
    explanation: [
      matching.length
        ? `Routes qui contiennent ${fmtIp(dest)} : ${matching.map((m) => fmtCidr(m.net, m.prefix)).join(', ')}.`
        : `Aucune route ne contient ${fmtIp(dest)} et il n'y a pas de route par défaut.`,
      best ? `La plus spécifique (préfixe le plus long) : ${fmtCidr(best.net, best.prefix)} → ${best.via}.` : 'R1 rejette le paquet.',
      'La route par défaut 0.0.0.0/0 ne sert que si rien de plus précis ne correspond.',
    ],
  };
}

const IOS_CHOICES = [
  'L’adresse est l’adresse réseau',
  'L’adresse est le broadcast',
  'Le masque n’est pas contigu',
  'Le réseau chevauche une autre interface',
  'Une adresse d’hôte au lieu du réseau',
];

const hex = (m: number) => '0x' + m.toString(16).toUpperCase().padStart(8, '0');

function erreurIos(d: Dice, seed: number, m: CalcMethod): Question {
  const prefix = d.pick([24, 25, 26, 27, 28, 29, 30]);
  const a = analyse(randomIp(d), prefix);
  const kind = d.int(0, 4);
  let cmd: string;
  let out: string;
  let pre: string[] | undefined;
  let fix: Field;
  let why: string;
  if (kind <= 1) {
    const bad = kind === 0 ? a.network : a.broadcast;
    cmd = `ip address ${fmtIp(bad)} ${fmtIp(a.mask)}`;
    out = `Bad mask /${prefix} for address ${fmtIp(bad)}`;
    fix = ipField('fix', 'Première adresse utilisable', a.first, () => 'Adresse réseau + 1.');
    why = kind === 0
      ? `${fmtIp(bad)} a tous ses bits hôte à 0 : c'est l'adresse du réseau ${fmtCidr(a.network, prefix)}, IOS la refuse sur une interface.`
      : `${fmtIp(bad)} a tous ses bits hôte à 1 : c'est le broadcast de ${fmtCidr(a.network, prefix)}.`;
  } else if (kind === 2) {
    // Un bit à 1 isolé dans la partie hôte : masque non contigu.
    const bad = (a.mask | 1) >>> 0;
    cmd = `ip address ${fmtIp(a.first)} ${fmtIp(bad)}`;
    out = `Bad mask ${hex(bad)} for address ${fmtIp(a.first)}`;
    fix = { id: 'fix', label: `Masque correct pour /${prefix}`, kind: 'ip', answer: maskStr(prefix), placeholder: 'a.b.c.d', hint: maskHint(prefix) };
    why = 'Les bits à 1 d’un masque doivent être contigus à gauche : par octet, 255, 254, 252, 248, 240, 224, 192, 128 ou 0.';
  } else if (kind === 3) {
    const other = analyse(a.first, Math.max(16, prefix - d.int(1, 3)));
    pre = [
      'R1#show running-config interface GigabitEthernet0/0',
      'interface GigabitEthernet0/0',
      ` ip address ${fmtIp(other.first)} ${fmtIp(other.mask)}`,
    ];
    cmd = `ip address ${fmtIp(a.last)} ${fmtIp(a.mask)}`;
    out = `% ${fmtIp(a.network)} overlaps with GigabitEthernet0/0`;
    fix = { ...ipField('fix', 'Réseau de G0/0', other.network, networkHint(other, m)) };
    why = `Deux interfaces d'un routeur ne peuvent pas être dans des réseaux qui se recouvrent : G0/0 est dans ${fmtCidr(other.network, other.prefix)}, qui contient ${fmtCidr(a.network, prefix)}.`;
  } else {
    const h = hostIn(d, a);
    cmd = `ip route ${fmtIp(h)} ${fmtIp(a.mask)} 10.0.0.2`;
    out = '%Inconsistent address and mask';
    fix = ipField('fix', 'Réseau à écrire', a.network, networkHint(analyse(h, prefix), m));
    why = 'Une route vise un réseau : avec ce masque, l’adresse doit avoir tous ses bits hôte à 0.';
  }
  return {
    type: 'erreur-ios', seed,
    statement: `Tu tapes \`${cmd}\` et IOS répond \`${out}\`. Pourquoi ? Puis corrige.`,
    pre,
    fields: [{ id: 'why', label: 'Cause', kind: 'choice', answer: IOS_CHOICES[kind], choices: IOS_CHOICES }, fix],
    explanation: [why, `Réponse attendue : ${fix.answer}.`],
    calc: fmtCidr(a.first, prefix),
  };
}

const POSTE_CASES: PcProblem[] = ['ok', 'passerelle-hors-reseau', 'adresse-reseau', 'adresse-broadcast', 'apipa', 'passerelle-egale'];

function poste(d: Dice, seed: number): Question {
  const prefix = d.pick([22, 23, 24, 25, 26, 27, 28]);
  const a = analyse(randomIp(d), prefix);
  const want = d.pick<PcProblem>([...POSTE_CASES, 'ok', 'passerelle-hors-reseau']);
  const gw = d.chance(0.5) ? a.first : a.last;
  let ip = hostIn(d, a);
  if (ip === gw) ip = gw === a.first ? a.first + 1 : a.last - 1;
  let mask = prefix;
  let gateway: number | null = gw;
  switch (want) {
    case 'passerelle-hors-reseau':
      if (d.chance(0.5)) {
        gateway = (a.broadcast + 1 + d.int(1, 5)) >>> 0;
      } else {
        // Masque trop long : la passerelle sort du réseau du poste.
        mask = Math.min(30, prefix + d.int(1, 3));
        const sub = analyse(ip, mask);
        if (sub.network <= gw && gw <= sub.broadcast) gateway = gw === a.first ? a.last : a.first;
      }
      break;
    case 'adresse-reseau':
      ip = a.network;
      break;
    case 'adresse-broadcast':
      ip = a.broadcast;
      break;
    case 'apipa':
      ip = oct(169, 254, d.int(0, 255), d.int(1, 254));
      mask = 16;
      gateway = null;
      break;
    case 'passerelle-egale':
      ip = gw;
      break;
  }
  const problem = pcProblem(ip, mask, gateway);
  const r = analyse(ip, mask);
  return {
    type: 'poste', seed,
    statement: 'Un utilisateur n’accède à rien. Voici sa configuration :',
    pre: [
      'C:\\>ipconfig',
      '',
      `   IPv4 Address. . . . . . . . . . . : ${fmtIp(ip)}`,
      `   Subnet Mask . . . . . . . . . . . : ${maskStr(mask)}`,
      `   Default Gateway . . . . . . . . . : ${gateway === null ? '' : fmtIp(gateway)}`,
    ],
    fields: [{ id: 'problem', label: 'Diagnostic', kind: 'choice', answer: PC_PROBLEM_LABEL[problem], choices: POSTE_CASES.map((p) => PC_PROBLEM_LABEL[p]) }],
    explanation: [
      `Réseau du poste : ${fmtIp(ip)} ET ${maskStr(mask)} = ${fmtCidr(r.network, mask)} (hôtes ${fmtIp(r.first)} à ${fmtIp(r.last)}).`,
      problem === 'apipa'
        ? '169.254.x.x : le poste n’a pas obtenu de bail DHCP. Vérifier câble, VLAN, serveur ou relais DHCP.'
        : problem === 'passerelle-hors-reseau'
          ? `${fmtIp(gateway!)} n'est pas dans ce réseau : le poste ne peut pas joindre sa passerelle (vérifie aussi le masque).`
          : problem === 'ok'
            ? 'Adresse, masque et passerelle sont cohérents : chercher plus loin (câble, VLAN, DNS, pare-feu).'
            : `${PC_PROBLEM_LABEL[problem]}.`,
    ],
    calc: fmtCidr(ip, mask),
  };
}

const GENERATORS: Record<QType, (d: Dice, seed: number, m: CalcMethod) => Question> = {
  binaire,
  plage,
  analyse: analyseQ,
  hote,
  direct: directQ,
  prefixe,
  decoupage,
  vlsm: vlsmQ,
  agregation,
  chevauchement,
  wildcard,
  config,
  route,
  'erreur-ios': erreurIos,
  poste,
};

/** Le tirage ne dépend que de la graine ; la méthode ne change que les corrections et les indices. */
export function generateQuestion(type: QType, seed: number, method: CalcMethod = 'bloc'): Question {
  return GENERATORS[type](new Dice(seed), seed, method);
}

/** Série : les types choisis sont tirés à tour de rôle pour tous les couvrir. */
export function generateSeries(types: QType[], seed: number, count = 10, method: CalcMethod = 'bloc'): Question[] {
  const d = new Dice(seed);
  const order: QType[] = [];
  while (order.length < count) order.push(...d.shuffle(types));
  return order.slice(0, count).map((t, i) => generateQuestion(t, (seed * 31 + i * 7919) >>> 0 || 1, method));
}
