import { describe, expect, it } from 'vitest';
import { Device } from '../src/engine/device';
import { Session } from '../src/engine/session';
import { deviceAddressing, explainIosError } from '../src/ipcalc/explain';

function r1(...lines: string[]): Session {
  const s = new Session(Device.router({ hostname: 'R1' }), { booted: true });
  for (const l of ['enable', 'configure terminal', ...lines]) s.submit(l);
  return s;
}

const explain = (s: Session) => explainIosError(s.lastInput, s.lastOutput, s.device);

describe('explication des erreurs d’adressage IOS', () => {
  it('Bad mask /26 sur une adresse réseau : propose la première adresse utilisable', () => {
    const e = explain(r1('interface g0/0', 'ip address 192.168.1.64 255.255.255.192'))!;
    expect(e.titre).toContain('Bad mask /26');
    expect(e.lignes.join('\n')).toContain('adresse réseau');
    expect(e.lignes.join('\n')).toContain('ip address 192.168.1.65 255.255.255.192');
    expect(e.calc).toBe('192.168.1.64/26');
  });

  it('Bad mask /27 sur un broadcast', () => {
    const e = explain(r1('interface g0/0', 'ip add 10.0.0.63 255.255.255.224'))!;
    expect(e.lignes.join('\n')).toContain('broadcast');
  });

  it('masque non contigu', () => {
    const e = explain(r1('interface g0/0', 'ip address 10.0.0.1 255.0.255.0'))!;
    expect(e.titre).toMatch(/Bad mask 0x/);
    expect(e.lignes[0]).toContain('contigus');
  });

  it('chevauchement : montre les deux réseaux', () => {
    const e = explain(r1('interface g0/0', 'ip address 192.168.1.1 255.255.255.0', 'interface g0/1', 'ip address 192.168.1.130 255.255.255.128'))!;
    expect(e.titre).toContain('overlaps');
    expect(e.lignes.join('\n')).toContain('est déjà dans 192.168.1.0/24');
  });

  it('route vers une adresse d’hôte : donne le réseau à écrire', () => {
    const e = explain(r1('ip route 172.16.5.9 255.255.255.0 10.0.0.2'))!;
    expect(e.lignes.join('\n')).toContain('ip route 172.16.5.0 255.255.255.0');
  });

  it('rien à expliquer pour une commande acceptée', () => {
    expect(explain(r1('interface g0/0', 'ip address 192.168.1.65 255.255.255.192'))).toBeNull();
  });

  it('plan d’adressage de l’équipement', () => {
    const s = r1('interface g0/0', 'ip address 192.168.1.130 255.255.255.192');
    const rows = deviceAddressing(s.device);
    expect(rows).toHaveLength(1);
    expect(rows[0]).toMatchObject({ cidr: '192.168.1.130/26', network: '192.168.1.128/26', broadcast: '192.168.1.191', range: '192.168.1.129 – 192.168.1.190' });
  });
});
