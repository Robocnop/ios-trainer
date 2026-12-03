import { describe, expect, it } from 'vitest';
// @ts-expect-error module JavaScript sans types, exécuté tel quel par Cloudflare
import { createApp } from '../worker/worker.js';

const ADMIN = '564871522750300160';
const ORIGIN = 'https://robocnop.github.io';

function memoryStore() {
  const users = new Map<string, Record<string, unknown>>();
  const progress = new Map<string, { data: string; updated_at: number }>();
  const tokens = new Map<string, { user_id: string; expires_at: number }>();
  return {
    users,
    async cachedUser(hash: string, now: number) {
      const t = tokens.get(hash);
      return t && t.expires_at > now ? t.user_id : null;
    },
    async cacheToken(hash: string, userId: string, expiresAt: number) {
      tokens.set(hash, { user_id: userId, expires_at: expiresAt });
    },
    async upsertUser(u: { id: string; username: string }, now: number) {
      users.set(u.id, { id: u.id, username: u.username, global_name: null, avatar: null, created_at: now, last_seen: now });
    },
    async touch() {},
    async getUser(id: string) {
      return users.get(id);
    },
    async getProgress(id: string) {
      return progress.get(id) ?? null;
    },
    async putProgress(id: string, data: string, now: number) {
      progress.set(id, { data, updated_at: now });
    },
    async listProgress() {
      return [...progress.entries()].map(([id, p]) => ({ ...users.get(id), data: p.data, updated_at: p.updated_at }));
    },
    async listUsers() {
      return [...users.values()].map((u) => ({ ...u, data: progress.get(u.id as string)?.data ?? null, updated_at: null }));
    },
  };
}

function setup() {
  const store = memoryStore();
  let discordCalls = 0;
  const accounts: Record<string, { id: string; username: string }> = {
    'tok-admin': { id: ADMIN, username: 'admin' },
    'tok-eleve': { id: '42', username: 'eleve' },
    'tok-autre': { id: '43', username: 'autre' },
  };
  const app = createApp({
    store,
    adminIds: [ADMIN],
    origins: [ORIGIN],
    fetchUser: async (t: string) => {
      discordCalls++;
      return accounts[t] ?? null;
    },
  });
  const call = (method: string, path: string, token?: string, body?: unknown) =>
    app(
      new Request(`https://api.example${path}`, {
        method,
        headers: { origin: ORIGIN, ...(token ? { authorization: `Bearer ${token}` } : {}) },
        body: body === undefined ? undefined : JSON.stringify(body),
      }),
    ) as Promise<Response>;
  return { call, store, calls: () => discordCalls };
}

const progress = { version: 1, level: 'guide', commands: { enable: { box: 1 } } };

describe('API du Worker', () => {
  it('refuse les requêtes sans jeton ou avec un jeton Discord invalide', async () => {
    const { call } = setup();
    expect((await call('GET', '/me')).status).toBe(401);
    expect((await call('GET', '/me', 'faux')).status).toBe(401);
  });

  it('identifie l’utilisateur et le rôle admin, avec CORS pour le site', async () => {
    const { call } = setup();
    const r = await call('GET', '/me', 'tok-admin');
    expect(r.headers.get('access-control-allow-origin')).toBe(ORIGIN);
    expect(await r.json()).toMatchObject({ id: ADMIN, isAdmin: true });
    expect(await (await call('GET', '/me', 'tok-eleve')).json()).toMatchObject({ id: '42', isAdmin: false });
  });

  it('ne réinterroge pas Discord tant que le jeton est en cache', async () => {
    const { call, calls } = setup();
    await call('GET', '/me', 'tok-eleve');
    await call('GET', '/progress', 'tok-eleve');
    expect(calls()).toBe(1);
  });

  it('enregistre et relit la progression, refuse un contenu invalide', async () => {
    const { call } = setup();
    expect((await call('PUT', '/progress', 'tok-eleve', { foo: 1 })).status).toBe(400);
    expect((await call('PUT', '/progress', 'tok-eleve', progress)).status).toBe(200);
    expect((await (await call('GET', '/progress', 'tok-eleve')).json()).data).toEqual(progress);
  });

  it('seul l’admin voit la liste des utilisateurs et leur progression', async () => {
    const { call } = setup();
    await call('PUT', '/progress', 'tok-eleve', progress);
    expect((await call('GET', '/admin/users', 'tok-eleve')).status).toBe(403);
    await call('GET', '/me', 'tok-admin');
    const body = await (await call('GET', '/admin/users', 'tok-admin')).json();
    const eleve = body.users.find((u: { id: string }) => u.id === '42');
    expect(eleve.progress).toEqual(progress);
    expect(body.users.find((u: { id: string }) => u.id === ADMIN).isAdmin).toBe(true);
  });

  it('classement : accessible à un non-admin, trié, sans fuite de la progression', async () => {
    const { call } = setup();
    const ex = (best: number, bestMode: string, status = 'reussi') => ({ status, attempts: 1, at: 1, best, bestMode });
    await call('PUT', '/progress', 'tok-eleve', { ...progress, exercises: { a: ex(100, 'libre'), b: ex(100, 'plan') } });
    await call('PUT', '/progress', 'tok-autre', { ...progress, exercises: { a: ex(100, 'plan'), f: { status: 'reussi', attempts: 1, at: 1 } } });
    await call('PUT', '/progress', 'tok-admin', progress);
    const r = await call('GET', '/leaderboard', 'tok-eleve');
    expect(r.status).toBe(200);
    const { entries } = await r.json();
    expect(entries.map((e: { id: string }) => e.id)).toEqual(['42', '43', ADMIN]);
    expect(entries[0]).toMatchObject({ name: 'eleve', points: 150, parfaitsSansPlan: 1, reussis: 2 });
    expect(entries[1]).toMatchObject({ points: 50, parfaitsSansPlan: 0, reussis: 2 });
    expect(JSON.stringify(entries)).not.toContain('commands');
    expect(entries[0]).not.toHaveProperty('progress');
  });

  it('classement : 401 sans jeton, égalité départagée par updatedAt', async () => {
    const { call } = setup();
    expect((await call('GET', '/leaderboard')).status).toBe(401);
    await call('PUT', '/progress', 'tok-eleve', progress);
    await call('PUT', '/progress', 'tok-autre', progress);
    const { entries } = await (await call('GET', '/leaderboard', 'tok-eleve')).json();
    expect(entries.every((e: { points: number }) => e.points === 0)).toBe(true);
    expect(entries[0].updatedAt).toBeLessThanOrEqual(entries[1].updatedAt);
  });
});
