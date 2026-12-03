import { describe, expect, it } from 'vitest';
// @ts-expect-error module JavaScript sans types, exécuté tel quel par Cloudflare
import { createApp } from '../worker/worker.js';

const ADMIN = '564871522750300160';
const ORIGIN = 'https://robocnop.github.io';

function memoryStore() {
  const users = new Map<string, Record<string, unknown>>();
  const progress = new Map<string, { data: string; updated_at: number }>();
  const tokens = new Map<string, { user_id: string; expires_at: number }>();
  type GuestRow = {
    id: number;
    ip: string;
    country: string | null;
    user_agent: string | null;
    created_at: number;
    session_id: string;
    last_seen: number;
  };
  const guests: GuestRow[] = [];
  const bans = new Map<string, { ip: string; reason: string | null; created_at: number }>();
  const commands: { id: number; target_type: string; target_id: string; kind: string; text: string | null }[] = [];
  return {
    users,
    guests,
    bans,
    async logGuest(g: { ip: string; country: string | null; userAgent: string | null }, sessionId: string, now: number) {
      guests.push({
        id: guests.length + 1,
        ip: g.ip,
        country: g.country,
        user_agent: g.userAgent,
        created_at: now,
        session_id: sessionId,
        last_seen: now,
      });
    },
    async guestBySession(sessionId: string) {
      return guests.find((g) => g.session_id === sessionId) ?? null;
    },
    async touchGuest(id: number, now: number) {
      const g = guests.find((x) => x.id === id);
      if (g) g.last_seen = now;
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
    async upsertUser(u: { id: string; username: string }, now: number, ip: string) {
      users.set(u.id, { id: u.id, username: u.username, global_name: null, avatar: null, created_at: now, last_seen: now, last_ip: ip });
    },
    async touch(id: string, now: number, ip: string) {
      const u = users.get(id);
      if (u) Object.assign(u, { last_seen: now, last_ip: ip });
    },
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
    async isBanned(ip: string) {
      return bans.has(ip);
    },
    async listBans() {
      return [...bans.values()];
    },
    async addBan(ip: string, reason: string | null, now: number) {
      bans.set(ip, { ip, reason, created_at: now });
    },
    async removeBan(ip: string) {
      bans.delete(ip);
    },
    async addCommand(targetType: string, targetId: string, kind: string, text: string | null) {
      commands.push({ id: commands.length + 1, target_type: targetType, target_id: targetId, kind, text });
    },
    async lastCommandId() {
      return commands.length;
    },
    async commandsSince(targetType: string, targetId: string, since: number) {
      return commands.filter((c) => c.target_type === targetType && c.target_id === targetId && c.id > since);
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
  const call = (method: string, path: string, token?: string, body?: unknown, extra: Record<string, string> = {}) =>
    app(
      new Request(`https://api.example${path}`, {
        method,
        headers: { origin: ORIGIN, ...(token ? { authorization: `Bearer ${token}` } : {}), ...extra },
        body: body === undefined ? undefined : JSON.stringify(body),
      }),
    ) as Promise<Response>;
  const raw = (method: string, path: string, token: string | undefined, text: string) =>
    app(
      new Request(`https://api.example${path}`, {
        method,
        headers: { origin: ORIGIN, ...(token ? { authorization: `Bearer ${token}` } : {}) },
        body: text,
      }),
    ) as Promise<Response>;
  return { call, raw, store, calls: () => discordCalls };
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

  it('le ping invité ne renvoie que les ordres envoyés après l’ouverture, kick et message compris', async () => {
    const { call } = setup();
    await call('POST', '/admin/commands', 'tok-admin', { targetType: 'guest', targetId: 1, kind: 'message', text: 'trop tôt' });
    const { guestId } = await (await call('POST', '/guest', undefined, undefined, { 'cf-connecting-ip': '203.0.113.7' })).json();
    const guest = (since?: number) =>
      call('POST', '/ping', undefined, since === undefined ? {} : { since }, { 'x-guest-id': guestId });
    const first = await (await guest()).json();
    expect(first.commands).toEqual([]);

    expect((await call('POST', '/admin/commands', 'tok-eleve', { targetType: 'guest', targetId: 1, kind: 'kick' })).status).toBe(403);
    await call('POST', '/admin/commands', 'tok-admin', { targetType: 'guest', targetId: 1, kind: 'message', text: 'Bonjour' });
    await call('POST', '/admin/commands', 'tok-admin', { targetType: 'guest', targetId: 1, kind: 'kick' });
    const next = await (await guest(first.cursor)).json();
    expect(next.commands).toEqual([
      { kind: 'message', text: 'Bonjour' },
      { kind: 'kick', text: null },
    ]);
    expect((await (await guest(next.cursor)).json()).commands).toEqual([]);
  });

  it('envoie un message à un compte Discord via son propre ping', async () => {
    const { call } = setup();
    const first = await (await call('POST', '/ping', 'tok-eleve', {})).json();
    await call('POST', '/admin/commands', 'tok-admin', { targetType: 'user', targetId: '42', kind: 'message', text: 'Salut' });
    const next = await (await call('POST', '/ping', 'tok-eleve', { since: first.cursor })).json();
    expect(next.commands).toEqual([{ kind: 'message', text: 'Salut' }]);
    const empty = await call('POST', '/admin/commands', 'tok-admin', { targetType: 'user', targetId: '42', kind: 'message', text: '  ' });
    expect(empty.status).toBe(400);
  });

  it('une IP bannie est refusée en invité et sur un compte, mais jamais pour l’admin', async () => {
    const { call } = setup();
    const ip = { 'cf-connecting-ip': '198.51.100.9' };
    const { guestId } = await (await call('POST', '/guest', undefined, undefined, ip)).json();
    expect((await call('POST', '/admin/bans', 'tok-eleve', { ip: '198.51.100.9' })).status).toBe(403);
    expect((await call('POST', '/admin/bans', 'tok-admin', { ip: '198.51.100.9', reason: 'spam' })).status).toBe(200);

    const banned = await call('POST', '/guest', undefined, undefined, ip);
    expect(banned.status).toBe(403);
    expect(await banned.json()).toEqual({ error: 'banned' });
    expect((await call('POST', '/ping', undefined, {}, { ...ip, 'x-guest-id': guestId })).status).toBe(403);
    expect((await call('GET', '/me', 'tok-eleve', undefined, ip)).status).toBe(403);
    expect((await call('GET', '/me', 'tok-admin', undefined, ip)).status).toBe(200);

    const list = await (await call('GET', '/admin/bans', 'tok-admin')).json();
    expect(list.bans).toMatchObject([{ ip: '198.51.100.9', reason: 'spam' }]);
    await call('DELETE', '/admin/bans?ip=198.51.100.9', 'tok-admin');
    expect((await call('POST', '/guest', undefined, undefined, ip)).status).toBe(200);
  });

  it('expose la dernière IP des comptes et la présence des invités à l’admin', async () => {
    const { call } = setup();
    await call('GET', '/me', 'tok-eleve', undefined, { 'cf-connecting-ip': '192.0.2.5' });
    await call('POST', '/guest', undefined, undefined, { 'cf-connecting-ip': '192.0.2.6' });
    const users = await (await call('GET', '/admin/users', 'tok-admin')).json();
    expect(users.users.find((u: { id: string }) => u.id === '42').lastIp).toBe('192.0.2.5');
    const guests = await (await call('GET', '/admin/guests', 'tok-admin')).json();
    expect(guests.guests[0]).toMatchObject({ id: 1, ip: '192.0.2.6' });
    expect(typeof guests.guests[0].lastSeen).toBe('number');
  });

  it('refuse une progression dont « commands » est nul ou n’est pas un objet', async () => {
    const { call } = setup();
    for (const bad of [null, [], 'x', 3]) {
      const r = await call('PUT', '/progress', 'tok-eleve', { version: 1, level: 'guide', commands: bad });
      expect(r.status, JSON.stringify(bad)).toBe(400);
    }
    expect((await call('GET', '/progress', 'tok-eleve').then((r) => r.json())).data).toBeNull();
  });

  it('corps JSON invalide ou trop gros : 400 / 413, jamais d’erreur 500', async () => {
    const { call, raw } = setup();
    expect((await raw('PUT', '/progress', 'tok-eleve', '{pas du json')).status).toBe(400);
    expect((await raw('PUT', '/progress', 'tok-eleve', 'null')).status).toBe(400);
    expect((await raw('PUT', '/progress', 'tok-eleve', 'x'.repeat(300 * 1024))).status).toBe(413);
    expect((await raw('POST', '/admin/bans', 'tok-admin', '{cassé')).status).toBe(400);
    expect((await raw('POST', '/admin/commands', 'tok-admin', '[1,2]')).status).toBe(400);
    expect((await raw('POST', '/ping', 'tok-eleve', '{cassé')).status).toBe(200);
    expect((await call('POST', '/ping', 'tok-eleve', { since: 'abc' })).status).toBe(200);
    expect((await call('POST', '/ping', 'tok-eleve', { since: -5 })).status).toBe(200);
  });

  it('méthodes non prévues, chemins inconnus et barre oblique finale', async () => {
    const { call } = setup();
    expect((await call('DELETE', '/progress', 'tok-eleve')).status).toBe(404);
    expect((await call('POST', '/me', 'tok-eleve', {})).status).toBe(404);
    expect((await call('GET', '/inconnu', 'tok-eleve')).status).toBe(404);
    expect((await call('GET', '/admin/inconnu', 'tok-admin')).status).toBe(404);
    expect((await call('GET', '/me/', 'tok-eleve')).status).toBe(200);
    expect((await call('GET', '/leaderboard/', 'tok-eleve')).status).toBe(200);
    expect((await call('GET', '/admin/bans/', 'tok-admin')).status).toBe(200);
    expect((await call('GET', '/admin/bans//', 'tok-eleve')).status).toBe(403);
  });

  it('CORS : aucune autorisation pour une origine inconnue, y compris au préflight', async () => {
    const { call } = setup();
    const evil = { origin: 'https://evil.example' };
    const r = await call('GET', '/me', 'tok-eleve', undefined, evil);
    expect(r.headers.get('access-control-allow-origin')).toBeNull();
    const pre = await call('OPTIONS', '/progress', undefined, undefined, evil);
    expect(pre.status).toBe(204);
    expect(pre.headers.get('access-control-allow-origin')).toBeNull();
    expect((await call('POST', '/guest', undefined, undefined, evil)).status).toBe(403);
    const ok = await call('OPTIONS', '/progress', undefined, undefined, { origin: ORIGIN });
    expect(ok.headers.get('access-control-allow-origin')).toBe(ORIGIN);
  });

  it('classement : valeurs extrêmes ou forgées, noms vides', async () => {
    const { call } = setup();
    const rec = (over: Record<string, unknown>) => ({ status: 'reussi', attempts: 1, at: 1, ...over });
    await call('PUT', '/progress', 'tok-eleve', {
      ...progress,
      exercises: {
        a: rec({ best: 1e308, bestMode: 'libre' }),
        b: rec({ best: -50, bestMode: 'libre' }),
        c: rec({ bestByMode: { libre: { score: '100' }, plan: { score: null } } }),
        d: null,
        e: 'texte',
        f: rec({ bestByMode: { libre: { score: 100.4 } } }),
      },
    });
    await call('PUT', '/progress', 'tok-autre', { ...progress, exercises: 'x' });
    const r = await call('GET', '/leaderboard', 'tok-eleve');
    expect(r.status).toBe(200);
    const { entries } = await r.json();
    expect(entries.find((e: { id: string }) => e.id === '42')).toMatchObject({ points: 200, parfaitsSansPlan: 2 });
    expect(entries.find((e: { id: string }) => e.id === '43')).toMatchObject({ points: 0, reussis: 0 });
  });
});
