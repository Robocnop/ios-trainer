import { parseIp } from './ip';
import type { ArgDef, DeviceKind } from './types';

export interface Tok {
  text: string;
  start: number;
  end: number;
}

export interface IfaceType {
  name: string;
  help: string;
  vlan: boolean;
}

export const IFACE_TYPES: Record<DeviceKind, IfaceType[]> = {
  router: [{ name: 'GigabitEthernet', help: 'GigabitEthernet IEEE 802.3z', vlan: false }],
  switch: [
    { name: 'FastEthernet', help: 'FastEthernet IEEE 802.3', vlan: false },
    { name: 'GigabitEthernet', help: 'GigabitEthernet IEEE 802.3z', vlan: false },
    { name: 'Vlan', help: 'Catalyst Vlans', vlan: true },
  ],
};

export type ArgMatch =
  | { ok: true; consumed: number; value: string }
  | { ok: false; pos: number; incomplete?: IfaceType };

const ok = (consumed: number, value: string): ArgMatch => ({ ok: true, consumed, value });
const fail = (pos: number): ArgMatch => ({ ok: false, pos });

export function argLabel(a: ArgDef): string {
  switch (a.type) {
    case 'ipv4':
    case 'mask':
    case 'wildcard':
      return 'A.B.C.D';
    case 'line':
      return 'LINE';
    case 'vlanId':
      return `<${a.min ?? 1}-${a.max ?? 4094}>`;
    case 'aclStd':
    case 'number':
      return `<${a.min ?? 0}-${a.max ?? 4294967295}>`;
    default:
      return 'WORD';
  }
}

export function ifaceTypesFor(device: DeviceKind, prefix: string): IfaceType[] {
  const p = prefix.toLowerCase();
  return IFACE_TYPES[device].filter((t) => t.name.toLowerCase().startsWith(p));
}

function matchIface(
  toks: Tok[],
  i: number,
  device: DeviceKind,
  sub: boolean,
): ArgMatch {
  const t = toks[i];
  const m = /^([A-Za-z-]+)(.*)$/.exec(t.text);
  if (!m) return fail(t.start);
  const types = ifaceTypesFor(device, m[1]);
  if (types.length !== 1) return fail(t.start);
  const type = types[0];
  if (sub && type.vlan) return fail(t.start);
  let num = m[2];
  let numStart = t.start + m[1].length;
  let consumed = 1;
  if (num === '') {
    const next = toks[i + 1];
    if (!next) return { ok: false, pos: t.end, incomplete: type };
    num = next.text;
    numStart = next.start;
    consumed = 2;
  }
  const re = sub ? /^\d+\/\d+\.\d+$/ : type.vlan ? /^\d+$/ : /^\d+\/\d+$/;
  if (!re.test(num)) return fail(numStart);
  return ok(consumed, type.name + num);
}

export function matchArg(
  arg: ArgDef,
  toks: Tok[],
  i: number,
  device: DeviceKind,
  line: string,
): ArgMatch {
  const t = toks[i];
  switch (arg.type) {
    case 'ipv4':
    case 'mask':
    case 'wildcard':
      return parseIp(t.text) !== null ? ok(1, t.text) : fail(t.start);
    case 'word':
    case 'host':
      return ok(1, t.text);
    case 'line':
      return ok(toks.length - i, line.slice(t.start).trimEnd());
    case 'vlanList':
      return validVlanList(t.text) ? ok(1, t.text) : fail(t.start);
    case 'number':
    case 'vlanId':
    case 'aclStd': {
      if (!/^\d+$/.test(t.text)) return fail(t.start);
      const n = Number(t.text);
      const min = arg.min ?? (arg.type === 'vlanId' ? 1 : 0);
      const max = arg.max ?? (arg.type === 'vlanId' ? 4094 : Number.MAX_SAFE_INTEGER);
      return n >= min && n <= max ? ok(1, String(n)) : fail(t.start);
    }
    case 'interface':
      return matchIface(toks, i, device, false);
    case 'subinterface':
      return matchIface(toks, i, device, true);
  }
}

/** Liste de VLANs bien formée : numéros de 1 à 4094, plages croissantes (évite aussi les boucles géantes en aval). */
function validVlanList(text: string): boolean {
  if (!/^\d+(-\d+)?(,\d+(-\d+)?)*$/.test(text)) return false;
  return text.split(',').every((part) => {
    const [a, b = a] = part.split('-').map(Number);
    return a >= 1 && b <= 4094 && a <= b;
  });
}

export function couldStartArg(arg: ArgDef, prefix: string): boolean {
  switch (arg.type) {
    case 'ipv4':
    case 'mask':
    case 'wildcard':
      return /^[\d.]+$/.test(prefix);
    case 'number':
    case 'vlanId':
    case 'aclStd':
      return /^\d+$/.test(prefix);
    case 'vlanList':
      return /^[\d,-]+$/.test(prefix);
    case 'interface':
    case 'subinterface':
      return false;
    default:
      return true;
  }
}
