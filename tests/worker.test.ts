import { describe, expect, it } from 'vitest';
// @ts-expect-error module JavaScript sans types, exécuté tel quel par Cloudflare
import { createApp } from '../worker/worker.js';

const ADMIN = '564871522750300160';
const ORIGIN = 'https://robocnop.github.io';

function memoryStore() {
  const users = new Map<string, Record<string, unknown>>();
  const progress = new Map<string, { data: string; updated_at: number }>();
  const tokens = new Map<string, { user_id: string; expires_at: number }>();
  const guests: { ip: string; country: string | null; user_agent: string | null; created_at: number }[] = [];
  return {
    users,
    guests,
    async logGuest(g: { ip: string; country: string | null; userAgent: string | null }, now: number) {
      guests.push({ ip: g.ip, country: g.country, user_agent: g.userAgent, created_at: now });
    },
    async listGuests() {
      return [...guests].reverse();
    },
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
  const call = (method: string, path: string, token?: string, body?: unknown, extra: Record<string, string> = {}) =>
    app(
      new Request(`https://api.example${path}`, {
        method,
        headers: { origin: ORIGIN, ...(token ? { authorization: `Bearer ${token}` } : {}), ...extra },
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

  it('enregistre une visite invité sans jeton, avec l’IP, et seul l’admin la voit', async () => {
    const { call, store } = setup();
    const r = await call('POST', '/guest', undefined, undefined, { 'cf-connecting-ip': '203.0.113.7', 'user-agent': 'Mozilla/5.0 Firefox/130.0' });
    expect(r.status).toBe(200);
    expect(store.guests).toHaveLength(1);
    expect(store.guests[0].ip).toBe('203.0.113.7');
    expect((await call('GET', '/admin/guests', 'tok-eleve')).status).toBe(403);
    expect((await call('GET', '/admin/guests')).status).toBe(401);
    const body = await (await call('GET', '/admin/guests', 'tok-admin')).json();
    expect(body.guests[0]).toMatchObject({ ip: '203.0.113.7', userAgent: 'Mozilla/5.0 Firefox/130.0' });
  });

  it('refuse une visite invité venant d’un autre site', async () => {
    const { call, store } = setup();
    const r = await call('POST', '/guest', undefined, undefined, { origin: 'https://ailleurs.example' });
    expect(r.status).toBe(403);
    expect(store.guests).toHaveLength(0);
  });
});
