import type { DeviceSpec } from '../exercises/types';
import type { Criterion, ExamSubject } from './generator';

/**
 * Sujet fixe « decnop août 2026 », ouvert en tapant le nom du sujet à la place du numéro.
 * Le Home Router du TP (R5) devient un 2911 configuré en CLI ; le Wi-Fi, le DHCP, le DNS et le HTTP
 * ne sont pas simulés : la connectivité est vérifiée par des ping sur les adresses.
 */

export const CHAPAL_NAME = 'chapal';
/** Graine réservée : jamais produite par un numéro saisi ni par un tirage (toujours ≥ 1). */
export const CHAPAL_SEED = 0;

const G0 = 'GigabitEthernet0/0';
const G1 = 'GigabitEthernet0/1';
const G2 = 'GigabitEthernet0/2';
const fa = (n: number) => `FastEthernet0/${n}`;
const PC = 'FastEthernet0';

const M24 = '255.255.255.0';
const M23 = '255.255.254.0';
const M22 = '255.255.252.0';
const M28 = '255.255.255.240';
const M30 = '255.255.255.252';

/** Configuration attendue des PC et serveurs (Desktop > IP Configuration). */
const HOSTS: Record<string, { ip: string; mask: string; gateway: string }> = {
  PC1: { ip: '192.168.44.1', mask: M24, gateway: '192.168.44.254' },
  PC3: { ip: '192.168.44.2', mask: M24, gateway: '192.168.44.254' },
  PC2: { ip: '192.168.45.1', mask: M24, gateway: '192.168.45.254' },
  PC4: { ip: '192.168.45.2', mask: M24, gateway: '192.168.45.254' },
  SRV1: { ip: '192.168.32.116', mask: M28, gateway: '192.168.32.113' },
  PC5: { ip: '192.168.224.1', mask: M23, gateway: '192.168.225.254' },
  PC6: { ip: '192.168.227.1', mask: M24, gateway: '192.168.227.254' },
  PC7: { ip: '192.168.128.1', mask: M22, gateway: '192.168.131.254' },
  SRV2: { ip: '201.59.77.8', mask: M24, gateway: '201.59.77.254' },
  SRV3: { ip: '201.59.77.12', mask: M24, gateway: '201.59.77.254' },
  PC8: { ip: '201.59.77.223', mask: M24, gateway: '201.59.77.254' },
};

const ROUTES: Record<string, [string, string, string][]> = {
  R1: [
    ['0.0.0.0', '0.0.0.0', '192.168.32.126'],
    ['192.168.224.0', M23, '192.168.32.114'],
    ['192.168.227.0', M24, '192.168.32.114'],
    ['192.168.128.0', M22, '192.168.32.115'],
  ],
  R2: [
    ['0.0.0.0', '0.0.0.0', '192.168.32.126'],
    ['192.168.44.0', M24, '192.168.32.113'],
    ['192.168.45.0', M24, '192.168.32.113'],
    ['192.168.128.0', M22, '192.168.32.115'],
    ['192.168.227.0', M24, '192.168.224.254'],
  ],
  R3: [['0.0.0.0', '0.0.0.0', '192.168.225.254']],
  R4: [
    ['0.0.0.0', '0.0.0.0', '192.168.32.126'],
    ['192.168.44.0', M24, '192.168.32.113'],
    ['192.168.45.0', M24, '192.168.32.113'],
    ['192.168.224.0', M23, '192.168.32.114'],
    ['192.168.227.0', M24, '192.168.32.114'],
  ],
  R5: [
    ['0.0.0.0', '0.0.0.0', '188.25.53.190'],
    ['192.168.44.0', M24, '192.168.32.113'],
    ['192.168.45.0', M24, '192.168.32.113'],
    ['192.168.224.0', M23, '192.168.32.114'],
    ['192.168.227.0', M24, '192.168.32.114'],
    ['192.168.128.0', M22, '192.168.32.115'],
  ],
};

/** Adresses des routeurs : [interface, ip, masque]. Celles de R3 sont déjà en place. */
const ROUTER_IPS: Record<string, [string, string, string][]> = {
  R1: [[G1, '192.168.32.113', M28]],
  R2: [
    [G1, '192.168.32.114', M28],
    [G0, '192.168.225.254', M23],
  ],
  R3: [
    [G0, '192.168.224.254', M23],
    [G1, '192.168.227.254', M24],
  ],
  R4: [
    [G1, '192.168.32.115', M28],
    [G0, '192.168.131.254', M22],
  ],
  R5: [
    [G1, '192.168.32.126', M28],
    [G0, '188.25.53.189', M30],
  ],
  R6: [
    [G0, '188.25.53.190', M30],
    [G1, '201.59.77.254', M24],
  ],
};

const SUBIFS: [number, string][] = [
  [14, '192.168.44.254'],
  [15, '192.168.45.254'],
];

const PINGS: [string, string, string][] = [
  ['PC1', 'PC3', '192.168.44.2'],
  ['PC2', 'PC4', '192.168.45.2'],
  ['PC1', 'PC2', '192.168.45.1'],
  ['PC1', 'PC7', '192.168.128.1'],
  ['PC6', 'PC1', '192.168.44.1'],
  ['PC5', 'SRV1', '192.168.32.116'],
  ['PC4', 'SRV3', '201.59.77.12'],
  ['PC7', 'SRV2', '201.59.77.8'],
  ['PC6', 'PC8', '201.59.77.223'],
  ['SRV1', 'SRV3', '201.59.77.12'],
];

const short = (p: string) => p.replace('GigabitEthernet', 'G').replace('FastEthernet', 'Fa');
const len = (mask: string) => mask.split('.').reduce((n, o) => n + Number(o).toString(2).replace(/0/g, '').length, 0);

const CONSIGNE = `**TP decnop · août 2026** : configurer tout, tout doit communiquer.

**Plan d’adressage** (règle du TP : passerelle = **dernière** adresse utilisable du réseau, comme sur R3 déjà configuré)

- VLAN **14** \`192.168.44.0/24\` : PC1 \`192.168.44.1\`, PC3 \`192.168.44.2\` (port Fa0/1 de SW1 et SW2)
- VLAN **15** \`192.168.45.0/24\` : PC2 \`192.168.45.1\`, PC4 \`192.168.45.2\` (port Fa0/11 de SW1 et SW2)
- Réseau central \`192.168.32.112/28\` : R1 \`.113\`, R2 \`.114\`, R4 \`.115\`, SRV1 (nova) \`.116\` avec R1 pour passerelle ; R5 est la passerelle du réseau
- \`192.168.224.0/23\` (entre R2 et R3) : R3 \`192.168.224.254\` (déjà en place), PC5 \`192.168.224.1\`
- \`192.168.227.0/24\` (derrière R3) : PC6 \`192.168.227.1\`
- \`192.168.128.0/22\` (derrière R4) : PC7 \`192.168.128.1\`
- R5 ↔ R6 \`188.25.53.188/30\` : R5 \`.189\`, R6 \`.190\`
- Internet \`201.59.77.0/24\` : SRV2 (DNS) \`.8\`, SRV3 (www) \`.12\`, PC8 \`.223\`

**À configurer**

- **SW1 et SW2** : VLANs 14 et 15, Fa0/1 en accès VLAN 14, Fa0/11 en accès VLAN 15, liens vers R1 et entre switchs en **trunk**
- **R1** : routage inter-VLAN sur \`G0/0\` (sous-interfaces \`G0/0.14\` et \`G0/0.15\` en dot1Q), \`G0/1\` sur le réseau central
- **R2, R4, R6** : adresses des interfaces, **activées**
- **R3** : adresses déjà en place, interfaces à **activer**
- **R5** (le Home Router du TP, ici en CLI) : adresses, **NAT Overload** avec l’ACL standard **1** \`192.168.0.0 0.0.255.255\`, \`G0/1\` en inside et \`G0/0\` en outside
- **Routage statique** : sur R1, R2, R4 et R5, une route vers chaque réseau privé distant (via le routeur qui y mène) ; route **par défaut** vers R5 (R1, R2, R4), vers R2 (R3) et vers R6 (R5). R6 ne connaît pas les réseaux privés (NAT)
- **PC et serveurs** : clique dessus pour régler IP, masque et passerelle
- **Sauvegarde** de la configuration de chaque routeur et de SW1, SW2
- SW3 à SW7 : rien à faire

**Non simulé** : Wi-Fi (AP1, TAB1, TAB2), DHCP, DNS et HTTP. Les tests « par les noms » deviennent des ping sur les adresses.

**Résultat attendu**

${PINGS.map(([from, to, ip]) => `- ${from} joint ${to} (${ip})`).join('\n')}

Clique sur un équipement pour ouvrir sa CLI. Quand tu as fini, **remets ta copie**.`;

export function chapalExam(): ExamSubject {
  const specs: DeviceSpec[] = [
    { id: 'PC1', kind: 'pc', x: 50, y: 50 },
    { id: 'PC2', kind: 'pc', x: 210, y: 50 },
    { id: 'SRV1', kind: 'pc', x: 450, y: 50 },
    { id: 'SW1', kind: 'switch', hostname: 'SW1', x: 130, y: 185 },
    { id: 'R1', kind: 'router', hostname: 'R1', x: 290, y: 185 },
    { id: 'SW3', kind: 'switch', hostname: 'SW3', verrouille: true, x: 450, y: 185 },
    { id: 'R5', kind: 'router', hostname: 'R5', x: 600, y: 185 },
    { id: 'R6', kind: 'router', hostname: 'R6', x: 750, y: 185 },
    { id: 'SW2', kind: 'switch', hostname: 'SW2', x: 130, y: 320 },
    { id: 'R2', kind: 'router', hostname: 'R2', x: 340, y: 320 },
    { id: 'R4', kind: 'router', hostname: 'R4', x: 540, y: 320 },
    { id: 'SW7', kind: 'switch', hostname: 'SW7', verrouille: true, x: 700, y: 320 },
    { id: 'PC3', kind: 'pc', x: 50, y: 455 },
    { id: 'PC4', kind: 'pc', x: 210, y: 455 },
    { id: 'SW4', kind: 'switch', hostname: 'SW4', verrouille: true, x: 340, y: 455 },
    { id: 'SW6', kind: 'switch', hostname: 'SW6', verrouille: true, x: 540, y: 455 },
    { id: 'SRV2', kind: 'pc', x: 630, y: 455 },
    { id: 'SRV3', kind: 'pc', x: 760, y: 455 },
    { id: 'PC6', kind: 'pc', x: 45, y: 590 },
    { id: 'SW5', kind: 'switch', hostname: 'SW5', verrouille: true, x: 170, y: 590 },
    {
      id: 'R3',
      kind: 'router',
      hostname: 'R3',
      x: 300,
      y: 590,
      setup: ['enable', 'configure terminal', ...ROUTER_IPS.R3.flatMap(([i, ip, m]) => [`interface ${i}`, `ip address ${ip} ${m}`, 'exit']), 'end', 'disable'],
    },
    { id: 'PC5', kind: 'pc', x: 420, y: 590 },
    { id: 'PC7', kind: 'pc', x: 540, y: 590 },
    { id: 'PC8', kind: 'pc', x: 700, y: 590 },
  ];

  const links: [string, string][] = [
    [`PC1:${PC}`, `SW1:${fa(1)}`],
    [`PC2:${PC}`, `SW1:${fa(11)}`],
    [`SW1:${G1}`, `R1:${G0}`],
    [`SW1:${G2}`, `SW2:${G1}`],
    [`SW2:${fa(1)}`, `PC3:${PC}`],
    [`SW2:${fa(11)}`, `PC4:${PC}`],
    [`R1:${G1}`, `SW3:${fa(1)}`],
    [`SW3:${fa(2)}`, `R2:${G1}`],
    [`SW3:${fa(3)}`, `R4:${G1}`],
    [`SW3:${fa(4)}`, `SRV1:${PC}`],
    [`SW3:${G1}`, `R5:${G1}`],
    [`R5:${G0}`, `R6:${G0}`],
    [`R6:${G1}`, `SW7:${G1}`],
    [`SW7:${fa(1)}`, `SRV2:${PC}`],
    [`SW7:${fa(2)}`, `SRV3:${PC}`],
    [`SW7:${fa(3)}`, `PC8:${PC}`],
    [`R2:${G0}`, `SW4:${G1}`],
    [`SW4:${fa(1)}`, `PC5:${PC}`],
    [`SW4:${fa(24)}`, `R3:${G0}`],
    [`R3:${G1}`, `SW5:${G1}`],
    [`SW5:${fa(1)}`, `PC6:${PC}`],
    [`R4:${G0}`, `SW6:${G1}`],
    [`SW6:${fa(1)}`, `PC7:${PC}`],
  ];

  const criteria: Criterion[] = [];
  const correction: Record<string, string[]> = {};
  const lines = (id: string) => (correction[id] ??= []);

  /* --- Switchs d'accès : VLANs et trunks --- */
  const trunks: Record<string, string[]> = { SW1: [G1, G2], SW2: [G1] };
  for (const sw of ['SW1', 'SW2']) {
    for (const vlan of [14, 15]) {
      lines(sw).push(`vlan ${vlan}`, 'exit');
      criteria.push({ competence: 'vlan', device: sw, texte: `${sw} : VLAN ${vlan}`, check: { device: sw, type: 'vlan', id: vlan } });
    }
    for (const [port, vlan] of [[fa(1), 14], [fa(11), 15]] as const) {
      lines(sw).push(`interface ${port}`, 'switchport mode access', `switchport access vlan ${vlan}`, 'exit');
      criteria.push({ competence: 'vlan', device: sw, texte: `${sw} ${short(port)} en accès VLAN ${vlan}`, check: { device: sw, type: 'access', iface: port, vlan } });
    }
  }
  for (const [sw, ports] of Object.entries(trunks)) {
    for (const port of ports) {
      lines(sw).push(`interface ${port}`, 'switchport mode trunk', 'exit');
      criteria.push({ competence: 'trunk', device: sw, texte: `${sw} ${short(port)} en trunk`, check: { device: sw, type: 'trunk', iface: port } });
    }
  }

  /* --- R1 : router-on-a-stick --- */
  lines('R1').push(`interface ${G0}`, 'no shutdown', 'exit');
  criteria.push({ competence: 'roas', device: 'R1', texte: 'R1 G0/0 activée (no shutdown)', check: { device: 'R1', type: 'ifaceUp', iface: G0 } });
  for (const [vlan, ip] of SUBIFS) {
    const sub = `${G0}.${vlan}`;
    lines('R1').push(`interface ${sub}`, `encapsulation dot1Q ${vlan}`, `ip address ${ip} ${M24}`, 'exit');
    criteria.push(
      { competence: 'roas', device: 'R1', texte: `R1 ${short(sub)} en dot1Q ${vlan}`, check: { device: 'R1', type: 'encap', iface: sub, vlan } },
      { competence: 'roas', device: 'R1', texte: `R1 ${short(sub)} : ${ip}/24`, check: { device: 'R1', type: 'ifaceIp', iface: sub, ip, mask: M24 } },
    );
  }

  /* --- Adresses des routeurs (R3 : seulement l'activation) --- */
  for (const [r, ifaces] of Object.entries(ROUTER_IPS)) {
    for (const [iface, ip, mask] of ifaces) {
      const nat = r === 'R5' ? [iface === G1 ? 'ip nat inside' : 'ip nat outside'] : [];
      lines(r).push(`interface ${iface}`, ...(r === 'R3' ? [] : [`ip address ${ip} ${mask}`]), ...nat, 'no shutdown', 'exit');
      if (r !== 'R3') {
        criteria.push({ competence: 'adressage', device: r, texte: `${r} ${short(iface)} : ${ip}/${len(mask)}`, check: { device: r, type: 'ifaceIp', iface, ip, mask } });
      }
      criteria.push({ competence: 'adressage', device: r, texte: `${r} ${short(iface)} activée (no shutdown)`, check: { device: r, type: 'ifaceUp', iface } });
    }
  }

  /* --- Routage statique --- */
  for (const [r, routes] of Object.entries(ROUTES)) {
    for (const [net, mask, via] of routes) {
      lines(r).push(`ip route ${net} ${mask} ${via}`);
      const what = net === '0.0.0.0' ? 'route par défaut' : `route vers ${net}/${len(mask)}`;
      criteria.push({ competence: 'routage', device: r, texte: `${r} : ${what} via ${via}`, check: { device: r, type: 'route', net, mask, nextHop: via } });
    }
  }

  /* --- NAT Overload sur R5 --- */
  lines('R5').push('access-list 1 permit 192.168.0.0 0.0.255.255', `ip nat inside source list 1 interface ${G0} overload`);
  criteria.push(
    { competence: 'nat', device: 'R5', texte: 'R5 : ACL 1 autorise 192.168.0.0 0.0.255.255', check: { device: 'R5', type: 'acl', list: 1, net: '192.168.0.0', wildcard: '0.0.255.255' } },
    { competence: 'nat', device: 'R5', texte: 'R5 G0/1 : ip nat inside', check: { device: 'R5', type: 'nat', iface: G1, side: 'inside' } },
    { competence: 'nat', device: 'R5', texte: 'R5 G0/0 : ip nat outside', check: { device: 'R5', type: 'nat', iface: G0, side: 'outside' } },
    { competence: 'nat', device: 'R5', texte: 'R5 : NAT Overload (liste 1, G0/0)', check: { device: 'R5', type: 'natOverload', list: 1, iface: G0 } },
  );

  /* --- Sauvegarde, et enveloppe enable / configure terminal --- */
  const wrapped: Record<string, string[]> = {};
  for (const id of ['SW1', 'SW2', 'R1', 'R2', 'R3', 'R4', 'R5', 'R6']) {
    wrapped[id] = ['enable', 'configure terminal', ...correction[id], 'end', 'write memory'];
    criteria.push({ competence: 'sauvegarde', device: id, texte: `${id} : configuration sauvegardée`, check: { device: id, type: 'saved' } });
  }

  for (const [from, to, ip] of PINGS) {
    criteria.push({ competence: 'connectivite', texte: `${from} joint ${to} (${ip})`, check: { type: 'ping', from, to: ip } });
  }

  return {
    seed: CHAPAL_SEED,
    topics: ['adressage', 'routage', 'nat', 'vlan', 'trunk', 'roas', 'sauvegarde'],
    exercise: {
      id: `examen-${CHAPAL_NAME}`,
      type: 'scenario',
      titre: `Sujet ${CHAPAL_NAME}`,
      theme: 'examen',
      source: '',
      consigne: CONSIGNE,
      devices: specs,
      links,
      objectifs: [],
      correction: wrapped,
      explication: '',
      passerellesCachees: true,
    },
    criteria,
    correction: wrapped,
    pcs: HOSTS,
  };
}
