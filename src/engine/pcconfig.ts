import { fmtIp, lenToMask, maskLen, networkOf, parseIp } from './ip';
import type { PcHost } from './network';

export interface PcInput {
  ip: string;
  mask: string;
  gateway: string;
}

export interface PcConfig {
  ip: number | null;
  mask: number;
  gateway: number | null;
}

export type PcErrors = Partial<Record<keyof PcInput, string>>;

export type PcValidation = { ok: true; config: PcConfig } | { ok: false; errors: PcErrors };

const DEFAULT_MASK = lenToMask(24);

/** Masque par défaut proposé selon la classe de l'adresse, comme dans Packet Tracer. */
export function suggestMask(ip: string): string | null {
  const a = parseIp(ip.trim());
  if (a === null) return null;
  const first = a >>> 24;
  return fmtIp(lenToMask(first < 128 ? 8 : first < 192 ? 16 : 24));
}

function hostAddressError(addr: number, mask: number, label: string): string | null {
  const first = addr >>> 24;
  if (first === 0) return `${label} invalide : le premier octet ne peut pas être 0.`;
  if (first === 127) return `${label} invalide : 127.x.x.x est réservé au bouclage.`;
  if (first >= 224) return `${label} invalide : les adresses à partir de 224.0.0.0 sont réservées.`;
  const len = maskLen(mask);
  if (len !== null && len < 31) {
    if (addr === networkOf(addr, mask)) return `${label} invalide : c’est l’adresse du réseau.`;
    if (addr === ((networkOf(addr, mask) | ~mask) >>> 0)) return `${label} invalide : c’est l’adresse de diffusion du réseau.`;
  }
  return null;
}

export function validatePcConfig(input: PcInput): PcValidation {
  const ipText = input.ip.trim();
  const maskText = input.mask.trim();
  const gwText = input.gateway.trim();
  const errors: PcErrors = {};

  if (!ipText) {
    if (gwText) errors.ip = 'Renseigne l’adresse IP du poste avant la passerelle.';
    else if (!maskText || parseIp(maskText) !== null) {
      const mask = parseIp(maskText);
      if (mask !== null && maskLen(mask) === null) errors.mask = 'Masque invalide : les bits à 1 doivent être contigus.';
      else return { ok: true, config: { ip: null, mask: mask ?? DEFAULT_MASK, gateway: null } };
    } else errors.mask = 'Masque invalide (exemple : 255.255.255.0).';
    return { ok: false, errors };
  }

  const ip = parseIp(ipText);
  if (ip === null) errors.ip = 'Adresse IPv4 invalide (exemple : 192.168.1.10).';

  let mask: number | null = null;
  if (!maskText) errors.mask = 'Renseigne le masque de sous-réseau.';
  else {
    mask = parseIp(maskText);
    if (mask === null) errors.mask = 'Masque invalide (exemple : 255.255.255.0).';
    else {
      const len = maskLen(mask);
      if (len === null) errors.mask = 'Masque invalide : les bits à 1 doivent être contigus.';
      else if (len === 0) errors.mask = 'Masque invalide : 0.0.0.0 ne définit aucun réseau.';
      else if (len > 30) errors.mask = 'Masque trop long pour un poste : /30 au maximum.';
    }
  }
  if (errors.mask) mask = null;

  if (ip !== null && mask !== null) {
    const e = hostAddressError(ip, mask, 'Adresse IP');
    if (e) errors.ip = e;
  }

  let gateway: number | null = null;
  if (gwText) {
    gateway = parseIp(gwText);
    if (gateway === null) errors.gateway = 'Passerelle invalide (exemple : 192.168.1.1).';
    else if (ip !== null && mask !== null) {
      if (gateway === ip) errors.gateway = 'La passerelle ne peut pas être l’adresse du poste.';
      else if (networkOf(gateway, mask) !== networkOf(ip, mask)) errors.gateway = 'La passerelle doit être dans le même réseau que le poste.';
      else {
        const g = hostAddressError(gateway, mask, 'Passerelle');
        if (g) errors.gateway = g;
      }
    }
  }

  if (Object.keys(errors).length || ip === null || mask === null) return { ok: false, errors };
  return { ok: true, config: { ip, mask, gateway } };
}

export function applyPcConfig(host: PcHost, config: PcConfig): void {
  host.ip = config.ip;
  host.mask = config.mask;
  host.gateway = config.gateway;
}

export function pcInputOf(host: PcHost): PcInput {
  return {
    ip: host.ip === null ? '' : fmtIp(host.ip),
    mask: fmtIp(host.mask),
    gateway: host.gateway === null ? '' : fmtIp(host.gateway),
  };
}
