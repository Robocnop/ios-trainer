import { describe, expect, it } from 'vitest';
import { generateResultExam, applySolution } from '../src/exam/result';
import { parseIp } from '../src/engine/ip';
import { EXERCISES } from '../src/exercises/data';
import { buildWorld, correctionLines } from '../src/exercises/world';

function solved(id: string) {
  const ex = EXERCISES.find((e) => e.id === id)!;
  const world = buildWorld(ex);
  for (const [dev, lines] of Object.entries(correctionLines(ex))) {
    for (const l of lines) world.sessions.get(dev)!.submit(l);
  }
  return world;
}

describe('simulation réseau', () => {
  it('une interface reste down tant que l’autre extrémité est shutdown', () => {
    const ex = EXERCISES.find((e) => e.id === 's-deux-routeurs')!;
    const w = buildWorld(ex);
    const r1 = w.sessions.get('R1')!;
    for (const l of ['enable', 'conf t', 'int g0/1', 'ip add 10.0.0.1 255.255.255.252']) r1.submit(l);
    const out = r1.submit('no shutdown');
    expect(out).toContain('%LINK-5-CHANGED: Interface GigabitEthernet0/1, changed state to down');
  });

  it('ping de bout en bout après les routes statiques, premier écho perdu (ARP)', () => {
    const w = solved('s-deux-routeurs');
    const r1 = w.sessions.get('R1')!;
    r1.submit('end');
    const first = r1.submit('ping 192.168.2.10');
    expect(first).toContain('.!!!!');
    expect(r1.submit('ping 192.168.2.10')).toContain('!!!!!');
  });

  it('sans route retour, le ping échoue', () => {
    const ex = EXERCISES.find((e) => e.id === 's-deux-routeurs')!;
    const w = buildWorld(ex);
    const lines = correctionLines(ex);
    for (const l of lines.R1) w.sessions.get('R1')!.submit(l);
    for (const l of lines.R2.slice(0, -1)) w.sessions.get('R2')!.submit(l);
    expect(w.network!.ping('PC1', 0xc0a8020a, true).ok).toBe(false);
  });

  it('router-on-a-stick : le trafic inter-VLAN passe par le trunk', () => {
    const w = solved('s-router-on-a-stick');
    expect(w.network!.ping('PC1', 0xc0a8140a, true).ok).toBe(true);
    const s1 = w.sessions.get('S1')!;
    s1.submit('interface GigabitEthernet0/1');
    s1.submit('switchport trunk allowed vlan 10');
    expect(w.network!.ping('PC1', 0xc0a8140a, true).ok).toBe(false);
  });

  it('NAT overload : traduction visible dans show ip nat translations', () => {
    const w = solved('s-nat-internet');
    expect(w.network!.ping('PC1', 0x08080808).ok).toBe(true);
    const r1 = w.sessions.get('R1')!;
    r1.submit('end');
    const out = r1.submit('show ip nat translations');
    expect(out[0]).toBe('Pro  Inside global     Inside local       Outside local      Outside global');
    expect(out[1]).toBe('icmp 203.0.113.1:1     192.168.1.10:1     8.8.8.8:1          8.8.8.8:1');
  });

  it('sans NAT, le serveur ne peut pas répondre à une adresse privée', () => {
    const ex = EXERCISES.find((e) => e.id === 's-nat-internet')!;
    const w = buildWorld(ex);
    const lines = correctionLines(ex).R1.filter((l) => !l.includes('nat'));
    for (const l of lines) w.sessions.get('R1')!.submit(l);
    expect(w.network!.ping('PC1', 0x08080808, true).ok).toBe(false);
  });
});

describe('NAT overload avec plusieurs postes', () => {
  it('chaque poste reçoit sa propre réponse malgré l’adresse publique unique', () => {
    const subject = generateResultExam(['nat', 'routage'], 21);
    const w = buildWorld(subject.exercise);
    applySolution(w, subject.solutions[0]);
    const server = parseIp(subject.exercise.devices!.find((d) => d.id === 'Serveur')!.ip!)!;
    const pcs = subject.exercise.devices!.filter((d) => d.kind === 'pc' && !d.verrouille).map((d) => d.id);
    expect(pcs.length).toBeGreaterThanOrEqual(2);
    for (const pc of pcs) expect(w.network!.ping(pc, server).ok, pc).toBe(true);
    const globals = new Set(w.sessions.get('R1')!.device.natTable.map((t) => t.insideGlobal));
    expect(globals.size).toBe(1);
  });
});
