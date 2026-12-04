import { Device, parseVlanList } from '../engine/device';
import { fmtIp, parseIp } from '../engine/ip';
import { applyPcConfig } from '../engine/pcconfig';
import { PcHost } from '../engine/network';
import { evaluate } from '../exercises/checks';
import { examScore } from '../exercises/score';
import type { DeviceSpec, Exercise } from '../exercises/types';
import type { World } from '../exercises/world';
import {
  AddressPlan,
  CITIES,
  DOMAINS,
  Dice,
  EXAM_TOPICS,
  PASSWORDS,
  PUBLIC_RANGES,
  ROUTER_PORTS,
  SERVERS,
  USERS,
  VLAN_NAMES,
  host,
  layout,
  maskOf,
  octets,
  short,
  wildcardOf,
  type TopicId,
} from './generator';

/**
 * Examen « au résultat » : le sujet ne donne qu'un cahier des charges fonctionnel (topologie câblée, adresse
 * fournie par l'opérateur). Adresses, masques, noms, VLANs et ACL sont libres ; seul le fonctionnement final
 * est noté, exigence par exigence. Le sujet porte aussi deux solutions complètes, utilisées pour la
 * correction affichée et pour les tests.
 */

/** Thèmes proposés : « Vérifications » n'a pas de sens sans plan de correction par commandes. */
export const RESULT_TOPICS = EXAM_TOPICS.filter((t) => t.id !== 'verification' && t.id !== 'calcul');

export interface PcSetting {
  ip: string;
  mask: string;
  gateway: string | null;
}

export interface Solution {
  /** Lignes à taper, par équipement (de `enable` jusqu'à la sauvegarde éventuelle). */
  devices: Record<string, string[]>;
  pcs: Record<string, PcSetting>;
}

export interface Requirement {
  id: string;
  topic: TopicId | 'connectivite';
  /** Phrase du cahier des charges. */
  texte: string;
  /** `null` si l'exigence est remplie, sinon ce qui manque (court, sans donner la solution). */
  verify: (world: World) => string | null;
}

export interface ResultSubject {
  seed: number;
  topics: TopicId[];
  exercise: Exercise;
  requirements: Requirement[];
  /** Deux configurations valides et différentes (adresses, noms, VLANs, ACL). */
  solutions: [Solution, Solution];
  /** Exécuté avant la notation : vrais pings pour remplir les tables NAT. */
  prepare: (world: World) => void;
}

export interface RequirementResult {
  id: string;
  topic: Requirement['topic'];
  texte: string;
  ok: boolean;
  manque: string | null;
}

export function gradeResult(subject: ResultSubject, world: World): RequirementResult[] {
  subject.prepare(world);
  return subject.requirements.map((r) => {
    const manque = r.verify(world);
    return { id: r.id, topic: r.topic, texte: r.texte, ok: manque === null, manque };
  });
}

export const resultScore = (results: RequirementResult[]): number => examScore(results.map((r) => r.ok));

/** Rejoue une solution dans un monde neuf : lignes de CLI (retourne les sorties) et paramètres IP des PC. */
export function applySolution(world: World, solution: Solution): { device: string; line: string; output: string[] }[] {
  const log: { device: string; line: string; output: string[] }[] = [];
  for (const [device, lines] of Object.entries(solution.devices)) {
    const session = world.sessions.get(device)!;
    for (const line of lines) log.push({ device, line, output: session.submit(line) });
  }
  for (const [id, s] of Object.entries(solution.pcs)) {
    applyPcConfig(world.nodes.get(id) as PcHost, { ip: parseIp(s.ip), mask: parseIp(s.mask)!, gateway: s.gateway ? parseIp(s.gateway) : null });
  }
  return log;
}

interface Group {
  dept: string | null;
  pcs: string[];
  router: 'R1' | 'R2' | null;
}

const NETWORK_TOPICS: TopicId[] = ['adressage', 'routage', 'nat', 'vlan', 'trunk', 'roas', 'gestion'];
const joint = (n: number) => (n > 1 ? 'joignent' : 'joint');
const list = (items: string[]) => (items.length > 1 ? `${items.slice(0, -1).join(', ')} et ${items[items.length - 1]}` : items[0]);

export function generateResultExam(selected: TopicId[], seed: number): ResultSubject {
  const topics = EXAM_TOPICS.map((t) => t.id).filter((t) => t !== 'verification' && selected.includes(t));
  const want = (t: TopicId) => topics.includes(t);
  const d = new Dice(seed);

  /* --- Structure du réseau --- */
  const hasSwitch = want('vlan') || want('trunk') || want('roas') || want('ports') || want('gestion') || d.chance(0.4);
  const vlanMode = hasSwitch && (want('vlan') || want('trunk') || want('roas'));
  const needRouter = want('adressage') || want('routage') || want('nat');
  const routed = vlanMode && (want('roas') || want('trunk') || needRouter);
  const hasR1 = !hasSwitch || routed || needRouter;
  const hasR2 = want('routage');
  const hasIsp = want('nat');

  const [lanPort, r2Port, ispPort] = d.shuffle(ROUTER_PORTS);
  const [r2Wan, r2Lan] = d.shuffle(ROUTER_PORTS);
  const [ispWan, ispLan] = d.shuffle(ROUTER_PORTS);
  const uplink = d.pick(['GigabitEthernet0/1', 'GigabitEthernet0/2']);
  const pcPorts = d.take(Array.from({ length: 24 }, (_, i) => `FastEthernet0/${i + 1}`), 3);
  const [deptA, deptB] = d.take(VLAN_NAMES, 2);

  const groups: Group[] = [];
  if (!hasSwitch) groups.push({ dept: null, pcs: ['PC1'], router: 'R1' });
  else if (!vlanMode) groups.push({ dept: null, pcs: ['PC1', 'PC2'], router: hasR1 ? 'R1' : null });
  else {
    const router = routed ? 'R1' : null;
    groups.push({ dept: deptA, pcs: ['PC1', 'PC2'], router }, { dept: deptB, pcs: ['PC3'], router });
  }
  const switchPcs = groups.flatMap((g) => g.pcs);
  if (hasR2) groups.push({ dept: null, pcs: [`PC${switchPcs.length + 1}`], router: 'R2' });
  const allPcs = groups.flatMap((g) => g.pcs);
  const pcPort = Object.fromEntries(switchPcs.map((id, i) => [id, pcPorts[i]]));

  const specs: DeviceSpec[] = [];
  const links: [string, string][] = [];
  if (hasR1) specs.push({ id: 'R1', kind: 'router' });
  if (hasSwitch) specs.push({ id: 'S1', kind: 'switch' });
  if (hasR2) specs.push({ id: 'R2', kind: 'router' });
  if (hasR1) links.push(hasSwitch ? [`R1:${lanPort}`, `S1:${uplink}`] : [`R1:${lanPort}`, 'PC1:FastEthernet0']);
  if (hasSwitch) for (const id of switchPcs) links.push([`S1:${pcPort[id]}`, `${id}:FastEthernet0`]);
  if (hasR2) {
    links.push([`R1:${r2Port}`, `R2:${r2Wan}`], [`R2:${r2Lan}`, `${groups[groups.length - 1].pcs[0]}:FastEthernet0`]);
  }

  // Valeurs imposées par l'opérateur : adresse publique de R1, passerelle du FAI et serveur.
  let wanIp = '';
  let ispIp = '';
  let server = '';
  if (hasIsp) {
    const wan = new AddressPlan(d).p2p(octets(...d.pick(PUBLIC_RANGES)));
    const r1First = d.chance(0.5);
    wanIp = host(wan, r1First ? 1 : 2);
    ispIp = host(wan, r1First ? 2 : 1);
    server = d.pick(SERVERS);
    const serverGw = server.replace(/\.\d+$/, '.1');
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
    specs.push({ id: 'Serveur', kind: 'pc', ip: server, mask: '255.255.255.0', gateway: serverGw, verrouille: true });
    links.push([`R1:${ispPort}`, `FAI:${ispWan}`], [`FAI:${ispLan}`, 'Serveur:FastEthernet0']);
  }
  for (const id of allPcs) specs.push({ id, kind: 'pc' });

  const configurable = specs.filter((s) => s.kind !== 'pc' && !s.verrouille).map((s) => s.id);
  const sshDev = want('ssh') ? d.pick(configurable) : null;

  /* --- Solutions (deux tirages indépendants) --- */
  const solve = (sd: Dice): Solution => {
    const plan = new AddressPlan(sd);
    const out: Record<string, string[]> = {};
    const lines = (id: string) => (out[id] ??= []);
    const pcs: Record<string, PcSetting> = {};
    const [c1, c2] = sd.take(CITIES, 2);
    const names: Record<string, string> = { R1: `R-${c1}`, S1: `SW-${c1}`, R2: `R-${c2}` };
    const vlanIds = sd.take(Array.from({ length: 90 }, (_, i) => i + 10), 2).sort((a, b) => a - b);

    const lans = groups.map((g) => {
      const subnet = plan.lan();
      const gwN = sd.chance(0.6) ? 1 : subnet.size - 2;
      const hs = plan.hosts(subnet, g.pcs.length + 1, [gwN]);
      return {
        subnet,
        mask: maskOf(subnet.len),
        gw: host(subnet, gwN),
        ips: hs.slice(0, g.pcs.length).map((h) => host(subnet, h)),
        spare: host(subnet, hs[g.pcs.length]),
      };
    });
    groups.forEach((g, i) => g.pcs.forEach((id, k) => (pcs[id] = { ip: lans[i].ips[k], mask: lans[i].mask, gateway: g.router ? lans[i].gw : null })));

    for (const id of configurable) lines(id).push(`hostname ${names[id]}`);
    if (want('base')) for (const id of configurable) lines(id).push(`enable secret ${sd.pick(PASSWORDS)}`);

    const link = plan.p2p();
    const r1First = sd.chance(0.5);
    const r1ToR2 = host(link, r1First ? 1 : 2);
    const r2ToR1 = host(link, r1First ? 2 : 1);

    if (hasR1) {
      const r1 = lines('R1');
      const inside: string[] = [];
      if (routed) {
        r1.push(`interface ${lanPort}`, 'no shutdown', 'exit');
        [0, 1].forEach((i) => {
          const sub = `${lanPort}.${vlanIds[i]}`;
          inside.push(sub);
          r1.push(`interface ${sub}`, `encapsulation dot1Q ${vlanIds[i]}`, `ip address ${lans[i].gw} ${lans[i].mask}`, 'exit');
        });
      } else {
        inside.push(lanPort);
        r1.push(`interface ${lanPort}`, `ip address ${lans[0].gw} ${lans[0].mask}`, 'no shutdown', 'exit');
      }
      if (hasR2) {
        const lan2 = lans[lans.length - 1];
        inside.push(r2Port);
        r1.push(`interface ${r2Port}`, `ip address ${r1ToR2} 255.255.255.252`, 'no shutdown', 'exit');
        r1.push(`ip route ${fmtIp(lan2.subnet.net)} ${lan2.mask} ${r2ToR1}`);
        const r2 = lines('R2');
        r2.push(
          `interface ${r2Wan}`, `ip address ${r2ToR1} 255.255.255.252`, 'no shutdown', 'exit',
          `interface ${r2Lan}`, `ip address ${lan2.gw} ${lan2.mask}`, 'no shutdown', 'exit',
        );
        if (hasIsp || sd.chance(0.5)) r2.push(`ip route 0.0.0.0 0.0.0.0 ${r1ToR2}`);
        else for (const l of lans.slice(0, -1)) r2.push(`ip route ${fmtIp(l.subnet.net)} ${l.mask} ${r1ToR2}`);
      }
      if (hasIsp) {
        const acl = sd.int(1, 99);
        r1.push(`interface ${ispPort}`, `ip address ${wanIp} 255.255.255.252`, 'no shutdown', 'exit', `ip route 0.0.0.0 0.0.0.0 ${ispIp}`);
        for (const l of lans) r1.push(`access-list ${acl} permit ${fmtIp(l.subnet.net)} ${wildcardOf(l.subnet.len)}`);
        for (const i of inside) r1.push(`interface ${i}`, 'ip nat inside', 'exit');
        r1.push(`interface ${ispPort}`, 'ip nat outside', 'exit', `ip nat inside source list ${acl} interface ${ispPort} overload`);
      }
    }

    if (hasSwitch) {
      const s1 = lines('S1');
      if (vlanMode) {
        groups.slice(0, 2).forEach((g, i) => {
          s1.push(`vlan ${vlanIds[i]}`, `name ${g.dept}`, 'exit');
          for (const pc of g.pcs) s1.push(`interface ${pcPort[pc]}`, 'switchport mode access', `switchport access vlan ${vlanIds[i]}`, 'exit');
        });
        if (routed) {
          s1.push(`interface ${uplink}`, 'switchport mode trunk');
          if (sd.chance(0.5)) s1.push(`switchport trunk allowed vlan ${vlanIds.join(',')}`);
          s1.push('exit');
        }
      }
      if (want('gestion')) s1.push(`interface vlan ${vlanMode ? vlanIds[0] : 1}`, `ip address ${lans[0].spare} ${lans[0].mask}`, 'no shutdown', 'exit');
      if (want('ports')) s1.push(`interface ${pcPort.PC1}`, 'speed 100', 'duplex full', 'exit');
    }

    if (sshDev) {
      const bits = sd.pick([1024, 1024, 2048]);
      const vtyLast = sd.pick([4, 15]);
      lines(sshDev).push(
        `ip domain-name ${sd.pick(DOMAINS)}`, 'crypto key generate rsa', String(bits), 'ip ssh version 2',
        `username ${sd.pick(USERS)} password ${sd.pick(PASSWORDS)}`, `line vty 0 ${vtyLast}`, 'login local', 'transport input ssh', 'exit',
      );
    }

    const devices: Record<string, string[]> = {};
    for (const id of configurable) {
      devices[id] = ['enable', 'configure terminal', ...(out[id] ?? []), 'end', ...(want('sauvegarde') ? ['write memory'] : [])];
    }
    return { devices, pcs };
  };

  /* --- Exigences --- */
  const requirements: Requirement[] = [];
  const need = (topic: Requirement['topic'], texte: string, verify: Requirement['verify']) =>
    requirements.push({ id: `e${requirements.length + 1}`, topic, texte, verify });

  const pc = (w: World, id: string) => w.nodes.get(id) as PcHost;
  const dev = (w: World, id: string) => w.nodes.get(id) as Device;
  const addressed = (w: World, ids: string[]) => ids.find((id) => pc(w, id).ip === null);
  const unaddressed = (w: World, ids: string[]): string | null => {
    const id = addressed(w, ids);
    return id ? `${id} n’a pas d’adresse IP` : null;
  };
  const talk = (w: World, a: string, b: string): string | null =>
    unaddressed(w, [a, b]) ?? (w.network!.ping(a, pc(w, b).ip!, true).ok ? null : `${a} ne joint pas ${b}`);
  const talkAll = (w: World, pairs: [string, string][]): string | null => {
    const bad = pairs.map(([a, b]) => talk(w, a, b)).filter((m): m is string => m !== null);
    return bad.length ? [...new Set(bad)].join(' ; ') : null;
  };
  const reachRouter = (w: World, from: string, router: string): string | null => {
    const none = unaddressed(w, [from]);
    if (none) return none;
    const ips = dev(w, router).ifaces.filter((i) => i.ip).map((i) => i.ip!.addr);
    return ips.some((ip) => w.network!.ping(from, ip, true).ok) ? null : `${from} ne joint pas ${router}`;
  };
  const net = NETWORK_TOPICS.some(want);

  if (vlanMode) {
    const [a, b] = groups;
    const portVlan = (w: World, id: string) => {
      const sw = dev(w, 'S1').find(pcPort[id])?.sw;
      return sw && sw.mode === 'access' ? sw.accessVlan : null;
    };
    const vlanOf = (w: World, g: Group): number | string => {
      const ids = g.pcs.map((id) => portVlan(w, id));
      if (ids.some((v) => v === null)) return `les ports de ${g.pcs.join(' et ')} ne sont pas en mode accès`;
      if (new Set(ids).size > 1) return `${g.pcs.join(' et ')} ne sont pas dans le même VLAN`;
      const v = ids[0]!;
      if (v === 1) return `${g.pcs.join(' et ')} sont encore dans le VLAN 1`;
      if (!dev(w, 'S1').vlans.has(v)) return `le VLAN ${v} n’est pas créé sur S1`;
      return v;
    };
    need('vlan', `${list(a.pcs)} (service ${a.dept}) sont dans un même VLAN dédié, autre que le VLAN 1.`, (w) => {
      const v = vlanOf(w, a);
      return typeof v === 'number' ? null : v;
    });
    need('vlan', `${b.pcs[0]} (service ${b.dept}) est dans un VLAN dédié, différent de celui du service ${a.dept}.`, (w) => {
      const va = vlanOf(w, a);
      const vb = vlanOf(w, b);
      if (typeof vb !== 'number') return vb;
      return va === vb ? `les deux services sont dans le même VLAN (${vb})` : null;
    });
    need('vlan', `Chaque VLAN porte le nom de son service (${a.dept} et ${b.dept}).`, (w) => {
      const wrong = [a, b].filter((g) => {
        const v = vlanOf(w, g);
        return typeof v !== 'number' || dev(w, 'S1').vlans.get(v)?.toLowerCase() !== g.dept!.toLowerCase();
      });
      return wrong.length ? `nom de VLAN incorrect pour ${wrong.map((g) => g.dept).join(' et ')}` : null;
    });
    if (routed) {
      need('trunk', 'La liaison entre S1 et R1 transporte les deux VLANs (trunk).', (w) => {
        const sw = dev(w, 'S1').find(uplink)?.sw;
        if (sw?.mode !== 'trunk') return `${short(uplink)} de S1 n’est pas en mode trunk`;
        const vs = [vlanOf(w, a), vlanOf(w, b)];
        if (vs.some((v) => typeof v !== 'number')) return 'les VLANs des services ne sont pas encore en place';
        const allowed = parseVlanList(sw.allowed);
        return vs.every((v) => allowed.has(v as number)) ? null : 'un des deux VLANs est filtré sur le trunk';
      });
      need('roas', `${a.pcs[0]} (${a.dept}) et ${b.pcs[0]} (${b.dept}) communiquent malgré leurs VLANs différents, grâce à R1.`, (w) => talk(w, a.pcs[0], b.pcs[0]));
    } else {
      need('vlan', `Les services ${a.dept} et ${b.dept} restent isolés : ${a.pcs[0]} ne peut pas joindre ${b.pcs[0]}.`, (w) => {
        const none = unaddressed(w, [a.pcs[0], b.pcs[0]]);
        if (none) return none;
        const [va, vb] = [portVlan(w, a.pcs[0]), portVlan(w, b.pcs[0])];
        if (va === null || vb === null || va === vb) return 'les deux postes ne sont pas dans des VLANs d’accès différents';
        return w.network!.ping(a.pcs[0], pc(w, b.pcs[0]).ip!, true).ok ? 'le ping entre les deux services aboutit' : null;
      });
    }
  }
  if (net) {
    for (const g of groups.filter((x) => x.pcs.length > 1)) {
      need('connectivite', `${list(g.pcs)} communiquent entre eux${g.dept ? ` (service ${g.dept})` : ''}.`, (w) => talkAll(w, [[g.pcs[0], g.pcs[1]]]));
    }
  }
  if (want('adressage') && hasR1) {
    const mine = (r: string) => groups.filter((g) => g.router === r).flatMap((g) => g.pcs);
    for (const r of ['R1', 'R2'].filter((x) => specs.some((s) => s.id === x))) {
      need('adressage', `${list(mine(r))} ${joint(mine(r).length)} le routeur ${r}.`, (w) => {
        const bad = mine(r).map((p) => reachRouter(w, p, r)).filter((m): m is string => m !== null);
        return bad.length ? bad.join(' ; ') : null;
      });
    }
    need('adressage', `Toutes les liaisons câblées de ${list(['R1', ...(hasR2 ? ['R2'] : [])])} sont opérationnelles.`, (w) => {
      const down = ['R1', ...(hasR2 ? ['R2'] : [])].flatMap((id) =>
        dev(w, id).ifaces.filter((i) => i.connected && dev(w, id).state(i).protocol !== 'up').map((i) => `${id} ${short(i.name)}`),
      );
      return down.length ? `liaison(s) inactive(s) : ${down.join(', ')}` : null;
    });
  }
  if (hasR2) {
    const far = groups[groups.length - 1].pcs[0];
    const near = groups.slice(0, -1).flatMap((g) => g.pcs);
    need('routage', `${list(near)} ${joint(near.length)} ${far} (derrière R2), et inversement.`, (w) => talkAll(w, near.map((p) => [p, far] as [string, string])));
  }
  if (hasIsp) {
    need('nat', `${list(allPcs)} joignent le serveur Internet ${server}.`, (w) => {
      const none = unaddressed(w, allPcs);
      if (none) return none;
      const bad = allPcs.filter((p) => !w.network!.ping(p, parseIp(server)!, true).ok);
      return bad.length ? `${bad.join(', ')} ne ${joint(bad.length)} pas ${server}` : null;
    });
    need('nat', `Les postes sortent sur Internet derrière une seule adresse publique : celle de R1 côté FAI (NAT overload).`, (w) => {
      const r1 = dev(w, 'R1');
      if (!r1.nat.some((n) => n.overload)) return 'aucune règle de NAT en surcharge (overload) sur R1';
      const outside = new Set(r1.ifaces.filter((i) => i.natOutside && i.ip).map((i) => i.ip!.addr));
      if (!outside.size) return 'aucune interface de R1 n’est déclarée « outside »';
      const seen = allPcs.map((p) => ({ p, t: r1.natTable.find((e) => e.insideLocal === pc(w, p).ip && e.outside === parseIp(server)) }));
      const missing = seen.filter((s) => !s.t).map((s) => s.p);
      if (missing.length) return `aucune traduction NAT observée pour ${missing.join(', ')}`;
      const globals = new Set(seen.map((s) => s.t!.insideGlobal));
      return globals.size === 1 && outside.has([...globals][0]) ? null : 'les postes ne sont pas traduits vers l’adresse publique de R1';
    });
  }
  if (want('gestion')) {
    need('gestion', `S1 est joignable à distance depuis PC1 (adresse de gestion).`, (w) => {
      const svis = dev(w, 'S1').ifaces.filter((i) => i.kind === 'svi' && i.ip);
      if (!svis.length) return 'S1 n’a aucune interface VLAN avec une adresse IP';
      const none = unaddressed(w, ['PC1']);
      if (none) return none;
      return svis.some((i) => w.network!.ping('PC1', i.ip!.addr, true).ok) ? null : 'aucune adresse de S1 n’est joignable depuis PC1 (réseau, activation de l’interface)';
    });
  }
  if (want('ports')) {
    need('ports', `Le port ${short(pcPort.PC1)} de S1 (vers PC1) est forcé à 100 Mb/s en full duplex.`, (w) => {
      const i = dev(w, 'S1').find(pcPort.PC1)!;
      const bad = [...(i.speed === '100' ? [] : ['vitesse']), ...(i.duplex === 'full' ? [] : ['duplex'])];
      return bad.length ? `${bad.join(' et ')} non forcé${bad.length > 1 ? 's' : ''}` : null;
    });
  }
  if (want('base')) {
    need('base', `Chaque équipement configurable (${list(configurable)}) a un nom distinct, différent du nom par défaut.`, (w) => {
      const names = configurable.map((id) => dev(w, id));
      const all = [...names, ...(hasIsp ? [dev(w, 'FAI')] : [])].map((x) => x.hostname.toLowerCase());
      const bad = configurable.filter((id) => dev(w, id).hostname === dev(w, id).defaultHostname);
      if (bad.length) return `nom par défaut conservé sur ${bad.join(', ')}`;
      return new Set(all).size === all.length ? null : 'deux équipements portent le même nom';
    });
    need('base', `Le mode privilégié de chaque équipement configurable est protégé par un mot de passe chiffré.`, (w) => {
      const bad = configurable.filter((id) => !dev(w, id).enableSecret);
      return bad.length ? `pas d’enable secret sur ${bad.join(', ')}` : null;
    });
  }
  if (sshDev) {
    need('ssh', `${sshDev} est administrable uniquement en SSH version 2, avec un compte local.`, (w) => {
      const x = dev(w, sshDev);
      const missing = [
        ...(x.domainName ? [] : ['nom de domaine']),
        ...((x.rsaBits ?? 0) >= 768 ? [] : ['clés RSA (768 bits minimum)']),
        ...(x.sshVersion === 2 ? [] : ['SSH version 2']),
        ...(x.users.size ? [] : ['compte local']),
        ...(x.vty.slice(0, 5).every((l) => l.login === 'local') ? [] : ['login local sur les vty']),
        ...(x.vty.slice(0, 5).every((l) => l.transport === 'ssh') ? [] : ['transport SSH uniquement sur les vty']),
      ];
      return missing.length ? `manque : ${missing.join(', ')}` : null;
    });
  }
  if (want('sauvegarde')) {
    need('sauvegarde', `La configuration de ${list(configurable)} survit à un redémarrage.`, (w) => {
      const bad = configurable.filter((id) => !evaluate(w, { type: 'saved', device: id }));
      return bad.length ? `configuration non sauvegardée (ou modifiée depuis) sur ${bad.join(', ')}` : null;
    });
  }

  layout(specs, hasSwitch, hasR2, hasIsp);

  /* --- Énoncé --- */
  const out: string[] = ['**Topologie** (câblage imposé)', ''];
  const label = (e: string) => {
    const [id, port] = e.split(':');
    return port.startsWith('FastEthernet0') && !port.includes('/') ? id : `${id} \`${short(port)}\``;
  };
  out.push(links.map(([a, b]) => `- ${label(a)} — ${label(b)}`).join('\n'), '');
  if (hasIsp) {
    out.push(
      '**Fournis par l’opérateur**', '',
      `- adresse publique de R1 sur \`${short(ispPort)}\` : \`${wanIp}\` /30 ; passerelle du FAI : \`${ispIp}\``,
      `- serveur Internet de test : \`${server}\` (le FAI est préconfiguré et ne connaît pas tes réseaux privés)`, '',
    );
  }
  out.push('**Cahier des charges** (seul le résultat compte)', '', requirements.map((r) => `- ${r.texte}`).join('\n') || '- aucune exigence', '');
  out.push(
    'Tu choisis librement les adresses IP, les masques, les noms, les numéros de VLAN et d’ACL. ' +
      'Clique sur un PC pour régler son adresse, son masque et sa passerelle. Quand tu as fini, **remets ta copie**.',
  );

  const prepare = (w: World) => {
    if (!hasIsp) return;
    for (const p of allPcs) {
      const h = pc(w, p);
      if (h.ip !== null) w.network!.ping(p, parseIp(server)!);
    }
  };

  const solutions: [Solution, Solution] = [solve(new Dice(seed ^ 0x9e3779b1)), solve(new Dice((seed * 31 + 7) ^ 0x51ed270b))];
  return {
    seed,
    topics: topics as TopicId[],
    exercise: {
      id: `resultat-${seed}`,
      type: 'scenario',
      titre: `Sujet au résultat n° ${seed}`,
      theme: 'examen',
      source: '',
      consigne: out.join('\n'),
      devices: specs,
      links,
      objectifs: [],
      correction: {},
      explication: '',
    },
    requirements,
    solutions,
    prepare,
  };
}
