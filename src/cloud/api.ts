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
  progress: ProgressData | null;
  updatedAt: number | null;
}

export interface GuestVisit {
  ip: string;
  country: string | null;
  userAgent: string | null;
  createdAt: number;
}

export class AuthError extends Error {}
export class OfflineError extends Error {}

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
  if (res.status === 401) throw new AuthError('Session expirée');
  if (!res.ok) throw new Error(`Erreur serveur ${res.status}`);
  return (await res.json()) as T;
}

export const api = {
  me: () => call<Me>('/me'),
  getProgress: () => call<{ data: ProgressData | null; updatedAt: number | null }>('/progress'),
  putProgress: (data: ProgressData) => call<{ ok: true }>('/progress', { method: 'PUT', body: JSON.stringify(data) }),
  adminUsers: () => call<{ users: AdminUser[] }>('/admin/users'),
  adminGuests: () => call<{ guests: GuestVisit[] }>('/admin/guests'),
};

/** Signale une visite en mode invité. Sans jeton ; un échec ne bloque jamais l'accès. */
export async function logGuestVisit(): Promise<void> {
  if (!CONFIG.apiUrl) return;
  try {
    await fetch(CONFIG.apiUrl + '/guest', { method: 'POST' });
  } catch {
    /* serveur injoignable : on laisse entrer quand même */
  }
}

export function avatarUrl(u: { id: string; avatar: string | null }, size = 64): string {
  if (u.avatar) return `https://cdn.discordapp.com/avatars/${u.id}/${u.avatar}.png?size=${size}`;
  const index = Number((BigInt(u.id) >> 22n) % 6n);
  return `https://cdn.discordapp.com/embed/avatars/${index}.png`;
}

export const displayName = (u: { username: string; globalName: string | null }): string => u.globalName || u.username;
