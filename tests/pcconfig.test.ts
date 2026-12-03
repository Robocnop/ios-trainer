import { describe, expect, it } from 'vitest';
import { parseIp } from '../src/engine/ip';
import { PcHost } from '../src/engine/network';
import { applyPcConfig, pcInputOf, suggestMask, validatePcConfig } from '../src/engine/pcconfig';

const v = (ip: string, mask: string, gateway = '') => validatePcConfig({ ip, mask, gateway });
const errorsOf = (ip: string, mask: string, gateway = '') => {
  const r = v(ip, mask, gateway);
  return r.ok ? {} : r.errors;
};

describe('configuration IP d’un PC', () => {
  it('accepte une configuration valide', () => {
    const r = v('192.168.1.10', '255.255.255.0', '192.168.1.1');
    expect(r.ok).toBe(true);
    if (r.ok) expect(r.config).toEqual({ ip: parseIp('192.168.1.10'), mask: parseIp('255.255.255.0'), gateway: parseIp('192.168.1.1') });
  });

  it('la passerelle est facultative', () => {
    expect(v('10.0.0.5', '255.0.0.0').ok).toBe(true);
  });

  it('refuse une adresse mal formée', () => {
    for (const bad of ['192.168.1', '192.168.1.256', 'abc', '1.2.3.4.5', '192.168.1.-1']) {
      expect(errorsOf(bad, '255.255.255.0').ip, bad).toMatch(/invalide/);
    }
  });

  it('refuse les adresses réservées', () => {
    expect(errorsOf('0.1.2.3', '255.255.255.0').ip).toMatch(/0/);
    expect(errorsOf('127.0.0.1', '255.0.0.0').ip).toMatch(/bouclage/);
    expect(errorsOf('224.0.0.5', '255.255.255.0').ip).toMatch(/réservées/);
  });

  it('refuse l’adresse du réseau et celle de diffusion', () => {
    expect(errorsOf('192.168.1.0', '255.255.255.0').ip).toMatch(/réseau/);
    expect(errorsOf('192.168.1.255', '255.255.255.0').ip).toMatch(/diffusion/);
    expect(errorsOf('192.168.1.63', '255.255.255.192').ip).toMatch(/diffusion/);
    expect(v('192.168.1.65', '255.255.255.192').ok).toBe(true);
  });

  it('refuse un masque non contigu, vide ou inadapté', () => {
    expect(errorsOf('192.168.1.10', '255.0.255.0').mask).toMatch(/contigus/);
    expect(errorsOf('192.168.1.10', '').mask).toMatch(/Renseigne/);
    expect(errorsOf('192.168.1.10', '255.255.255').mask).toMatch(/invalide/);
    expect(errorsOf('192.168.1.10', '0.0.0.0').mask).toMatch(/0\.0\.0\.0/);
    expect(errorsOf('192.168.1.10', '255.255.255.252'.replace('252', '254')).mask).toMatch(/trop long/);
  });

  it('contrôle la passerelle', () => {
    expect(errorsOf('192.168.1.10', '255.255.255.0', '192.168.2.1').gateway).toMatch(/même réseau/);
    expect(errorsOf('192.168.1.10', '255.255.255.0', '192.168.1.10').gateway).toMatch(/adresse du poste/);
    expect(errorsOf('192.168.1.10', '255.255.255.0', 'x').gateway).toMatch(/invalide/);
    expect(errorsOf('192.168.1.10', '255.255.255.0', '192.168.1.255').gateway).toMatch(/diffusion/);
  });

  it('une passerelle sans adresse est refusée, tout vide efface la configuration', () => {
    expect(errorsOf('', '255.255.255.0', '192.168.1.1').ip).toMatch(/IP/);
    const r = v('', '', '');
    expect(r.ok && r.config.ip).toBe(null);
  });

  it('propose le masque de la classe', () => {
    expect(suggestMask('10.1.2.3')).toBe('255.0.0.0');
    expect(suggestMask('172.16.0.1')).toBe('255.255.0.0');
    expect(suggestMask('192.168.0.1')).toBe('255.255.255.0');
    expect(suggestMask('nope')).toBeNull();
  });

  it('applique la configuration à l’hôte et la relit', () => {
    const pc = new PcHost('PC1', null, parseIp('255.255.255.0')!, null);
    const r = v('172.16.5.9', '255.255.0.0', '172.16.0.1');
    if (!r.ok) throw new Error('attendu valide');
    applyPcConfig(pc, r.config);
    expect(pcInputOf(pc)).toEqual({ ip: '172.16.5.9', mask: '255.255.0.0', gateway: '172.16.0.1' });
  });
});
