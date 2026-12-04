import type { Device } from '../engine/device';
import { shortName } from '../engine/show';
import { analyse, fmtCidr, fmtIp, maskLen, octetName, parseIp, ROLE_LABEL } from './calc';

/**
 * Pont entre la console IOS et les calculs : explication des erreurs d'adressage renvoyées par IOS
 * et lecture du plan d'adressage d'un équipement.
 */

export interface Explanation {
  titre: string;
  lignes: string[];
  /** Saisie à ouvrir dans la calculatrice. */
  calc?: string;
}

const ips = (line: string) => line.split(/\s+/).map((t) => parseIp(t)).filter((n): n is number => n !== null);

/** Explique la dernière erreur d'adressage IOS (Bad mask, overlaps, Inconsistent), null sinon. */
export function explainIosError(input: string, output: string[], device?: Device): Explanation | null {
  const text = output.join('\n');
  const [addr, mask] = ips(input);

  const badLen = /Bad mask \/(\d+) for address (\S+)/.exec(text);
  if (badLen) {
    const ip = parseIp(badLen[2])!;
    const a = analyse(ip, Number(badLen[1]));
    return {
      titre: `Pourquoi « Bad mask /${a.prefix} » ?`,
      lignes: [
        `${fmtIp(ip)}/${a.prefix} : bloc de ${a.block} dans le ${octetName(a.octet)}, réseau ${fmtCidr(a.network, a.prefix)}, broadcast ${fmtIp(a.broadcast)}.`,
        `${fmtIp(ip)} est l'${ROLE_LABEL[a.role](null)} : IOS refuse de la mettre sur une interface.`,
        `Adresses utilisables : ${fmtIp(a.first)} à ${fmtIp(a.last)}. Par exemple : ip address ${fmtIp(a.first)} ${fmtIp(a.mask)}`,
      ],
      calc: fmtCidr(ip, a.prefix),
    };
  }

  const badHex = /Bad mask (0x[0-9A-F]+) for address (\S+)/i.exec(text);
  if (badHex) {
    const m = Number(badHex[1]) >>> 0;
    return {
      titre: `Pourquoi « Bad mask ${badHex[1]} » ?`,
      lignes: [
        `${fmtIp(m)} n'est pas un masque valide : ses bits à 1 doivent être contigus à partir de la gauche.`,
        'Valeurs possibles par octet : 255, 254, 252, 248, 240, 224, 192, 128, 0 (et après un octet < 255, que des 0).',
      ],
    };
  }

  const overlap = /% (\S+) overlaps with (\S+)/.exec(text);
  if (overlap && addr !== undefined && mask !== undefined) {
    const prefix = maskLen(mask)!;
    const mine = analyse(addr, prefix);
    const other = device?.find(overlap[2]);
    const lignes = [`Réseau demandé : ${fmtCidr(mine.network, prefix)} (${fmtIp(mine.network)} à ${fmtIp(mine.broadcast)}).`];
    if (other?.ip) {
      const p = maskLen(other.ip.mask)!;
      const o = analyse(other.ip.addr, p);
      lignes.push(`${shortName(other.name)} est déjà dans ${fmtCidr(o.network, p)} (${fmtIp(o.network)} à ${fmtIp(o.broadcast)}).`);
    }
    lignes.push('Deux interfaces d’un routeur doivent être dans des réseaux distincts, sans adresse commune : choisis un autre sous-réseau.');
    return { titre: `Pourquoi « overlaps with ${overlap[2]} » ?`, lignes, calc: fmtCidr(addr, prefix) };
  }

  if (/%Inconsistent address and mask/.test(text) && addr !== undefined && mask !== undefined) {
    const prefix = maskLen(mask);
    if (prefix === null) {
      return { titre: 'Pourquoi « Inconsistent address and mask » ?', lignes: [`${fmtIp(mask)} n'est pas un masque contigu.`] };
    }
    const a = analyse(addr, prefix);
    return {
      titre: 'Pourquoi « Inconsistent address and mask » ?',
      lignes: [
        `Une route vise un réseau : avec /${prefix}, les bits hôte de l'adresse doivent valoir 0.`,
        `${fmtIp(addr)} ET ${fmtIp(a.mask)} = ${fmtIp(a.network)}.`,
        `Écris plutôt : ip route ${fmtIp(a.network)} ${fmtIp(a.mask)} …`,
      ],
      calc: fmtCidr(addr, prefix),
    };
  }
  return null;
}

export interface IfaceAddressing {
  iface: string;
  cidr: string;
  network: string;
  broadcast: string;
  range: string;
}

/** Réseau, broadcast et plage de chaque interface adressée de l'équipement. */
export function deviceAddressing(device: Device): IfaceAddressing[] {
  return device.ifaces
    .filter((i) => i.ip)
    .map((i) => {
      const p = maskLen(i.ip!.mask)!;
      const a = analyse(i.ip!.addr, p);
      return {
        iface: shortName(i.name),
        cidr: fmtCidr(i.ip!.addr, p),
        network: fmtCidr(a.network, p),
        broadcast: fmtIp(a.broadcast),
        range: `${fmtIp(a.first)} – ${fmtIp(a.last)}`,
      };
    });
}
