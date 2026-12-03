import { CONFIG } from '../config';
import type { ProgressData } from '../learn/progress';
import { currentToken } from './auth';

export interface Me {
  id: string;
  username: string;
  globalName: string | null;
  avatar: string | null;
  createdAt: number;
  lastSeen: number;
  isAdmin: boolean;
}

export interface AdminUser extends Omit<Me, 'isAdmin'> {
  isAdmin: boolean;
  lastIp: string | null;
  progress: ProgressData | null;
  updatedAt: number | null;
}

export interface LeaderboardEntry {
  id: string;
  name: string;
  avatar: string | null;
  points: number;
  parfaitsSansPlan: number;
  reussis: number;
  updatedAt: number;
}

export interface GuestVisit {
  id: number;
  ip: string;
  country: string | null;
  userAgent: string | null;
  createdAt: number;
  lastSeen: number;
}

export interface Ban {
  ip: string;
  reason: string | null;
  createdAt: number;
}

export type TargetType = 'guest' | 'user';

export interface SystemCommand {
  kind: 'kick' | 'message';
  text: string | null;
}

export interface PingResult {
  cursor: number;
  commands: SystemCommand[];
}

export class AuthError extends Error {}
export class OfflineError extends Error {}
/** L'adresse IP du visiteur est bannie par un admin. */
export class BannedError extends Error {}

async function check(res: Response): Promise<void> {
  if (res.status === 401) throw new AuthError('Session expirée');
  if (res.status === 403) {
    const body = (await res.json().catch(() => null)) as { error?: string } | null;
    if (body?.error === 'banned') throw new BannedError('Adresse IP bannie');
  }
  if (!res.ok) throw new Error(`Erreur serveur ${res.status}`);
}

async function call<T>(path: string, init: RequestInit = {}): Promise<T> {
  const token = currentToken();
  if (!token) throw new AuthError('Pas de session');
  let res: Response;
  try {
    res = await fetch(CONFIG.apiUrl + path, {
      ...init,
      headers: { authorization: `Bearer ${token}`, 'content-type': 'application/json' },
    });
  } catch {
    throw new OfflineError('Serveur injoignable');
  }
  await check(res);
  return (await res.json()) as T;
}

const post = (body: unknown): RequestInit => ({ method: 'POST', body: JSON.stringify(body) });

export const api = {
  me: () => call<Me>('/me'),
  getProgress: () => call<{ data: ProgressData | null; updatedAt: number | null }>('/progress'),
  putProgress: (data: ProgressData) => call<{ ok: true }>('/progress', { method: 'PUT', body: JSON.stringify(data) }),
  leaderboard: () => call<{ entries: LeaderboardEntry[] }>('/leaderboard'),
  adminUsers: () => call<{ users: AdminUser[] }>('/admin/users'),
  adminGuests: () => call<{ guests: GuestVisit[] }>('/admin/guests'),
  adminBans: () => call<{ bans: Ban[] }>('/admin/bans'),
  ban: (ip: string, reason: string) => call<{ ok: true }>('/admin/bans', post({ ip, reason })),
  unban: (ip: string) => call<{ ok: true }>(`/admin/bans?ip=${encodeURIComponent(ip)}`, { method: 'DELETE' }),
  kick: (targetType: TargetType, targetId: string | number) =>
    call<{ ok: true }>('/admin/commands', post({ targetType, targetId, kind: 'kick' })),
  message: (targetType: TargetType, targetId: string | number, text: string) =>
    call<{ ok: true }>('/admin/commands', post({ targetType, targetId, kind: 'message', text })),
};

/* ---------- Session invité ---------- */

let guestId: string | null = null;

/**
 * Ouvre une session invité. Sans jeton ; si le serveur est injoignable on laisse entrer quand même
 * (sans modération possible), seule une IP bannie est refusée.
 */
export async function startGuest(): Promise<'ok' | 'banned'> {
  if (!CONFIG.apiUrl) return 'ok';
  try {
    const res = await fetch(CONFIG.apiUrl + '/guest', { method: 'POST' });
    await check(res);
    guestId = ((await res.json()) as { guestId?: string }).guestId ?? null;
  } catch (e) {
    if (e instanceof BannedError) return 'banned';
  }
  return 'ok';
}

/** Signale que l'onglet est ouvert et récupère les ordres de l'admin (invité ou compte Discord). */
export async function ping(since: number | null): Promise<PingResult | null> {
  const body = JSON.stringify(since === null ? {} : { since });
  if (guestId) {
    let res: Response;
    try {
      res = await fetch(CONFIG.apiUrl + '/ping', {
        method: 'POST',
        headers: { 'x-guest-id': guestId, 'content-type': 'application/json' },
        body,
      });
    } catch {
      return null;
    }
    await check(res);
    return (await res.json()) as PingResult;
  }
  if (!currentToken()) return null;
  try {
    return await call<PingResult>('/ping', { method: 'POST', body });
  } catch (e) {
    if (e instanceof OfflineError) return null;
    throw e;
  }
}

/** Le CDN Discord refuse (400) toute taille qui n'est pas une puissance de 2 entre 16 et 4096. */
const cdnSize = (size: number): number => Math.min(4096, Math.max(16, 2 ** Math.ceil(Math.log2(Math.max(1, size)))));

export function defaultAvatarUrl(id: string): string {
  let index = 0;
  try {
    index = Number((BigInt(id) >> 22n) % 6n);
  } catch {
    /* identifiant non numérique (donnée corrompue) : avatar par défaut n° 0 */
  }
  return `https://cdn.discordapp.com/embed/avatars/${index}.png`;
}

export function avatarUrl(u: { id: string; avatar: string | null }, size = 64): string {
  if (u.avatar) return `https://cdn.discordapp.com/avatars/${u.id}/${u.avatar}.png?size=${cdnSize(size)}`;
  return defaultAvatarUrl(u.id);
}

export const displayName = (u: { username: string; globalName: string | null }): string => u.globalName || u.username;
