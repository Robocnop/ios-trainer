export function parseIp(s: string): number | null {
  const m = /^(\d{1,3})\.(\d{1,3})\.(\d{1,3})\.(\d{1,3})$/.exec(s);
  if (!m) return null;
  const p = m.slice(1).map(Number);
  if (p.some((x) => x > 255)) return null;
  return ((p[0] << 24) >>> 0) + (p[1] << 16) + (p[2] << 8) + p[3];
}

export const fmtIp = (n: number): string =>
  [n >>> 24, (n >>> 16) & 255, (n >>> 8) & 255, n & 255].join('.');

export function maskLen(mask: number): number | null {
  let len = 0;
  let seenZero = false;
  for (let i = 31; i >= 0; i--) {
    if ((mask >>> i) & 1) {
      if (seenZero) return null;
      len++;
    } else {
      seenZero = true;
    }
  }
  return len;
}

export const lenToMask = (len: number): number => (len === 0 ? 0 : (0xffffffff << (32 - len)) >>> 0);
export const networkOf = (addr: number, mask: number): number => (addr & mask) >>> 0;

export function classfulLen(addr: number): number {
  const first = addr >>> 24;
  if (first < 128) return 8;
  if (first < 192) return 16;
  return 24;
}

export const maskHex = (mask: number): string =>
  '0x' + mask.toString(16).toUpperCase().padStart(8, '0');

export function sameSubnet(a: number, ma: number, b: number, mb: number): boolean {
  const m = (ma & mb) >>> 0;
  return networkOf(a, m) === networkOf(b, m);
}
