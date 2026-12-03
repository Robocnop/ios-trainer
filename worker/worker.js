// API d'IOS Trainer (Cloudflare Worker + D1).
// Aucun secret côté serveur : le navigateur obtient un jeton Discord (flux implicite, scope « identify »)
// et le Worker vérifie ce jeton auprès de Discord, puis garde l'association en cache sous forme d'empreinte.

import { computeScore } from './scoring.js';

const JSON_HEADERS = { 'content-type': 'application/json; charset=utf-8' };
const MAX_BODY = 256 * 1024;
const LEADERBOARD_LIMIT = 100;
const TOKEN_TTL = 10 * 60 * 1000;

export function d1Store(db) {
  return {
    async cachedUser(hash, now) {
      const r = await db.prepare('SELECT user_id FROM tokens WHERE hash = ? AND expires_at > ?').bind(hash, now).first();
      return r ? r.user_id : null;
    },
    async cacheToken(hash, userId, expiresAt, now) {
      await db.batch([
        db.prepare('DELETE FROM tokens WHERE expires_at <= ?').bind(now),
        db.prepare('INSERT OR REPLACE INTO tokens (hash, user_id, expires_at) VALUES (?, ?, ?)').bind(hash, userId, expiresAt),
      ]);
    },
    async upsertUser(u, now) {
      await db
        .prepare(
          `INSERT INTO users (id, username, global_name, avatar, created_at, last_seen) VALUES (?, ?, ?, ?, ?, ?)
           ON CONFLICT(id) DO UPDATE SET username = excluded.username, global_name = excluded.global_name,
           avatar = excluded.avatar, last_seen = excluded.last_seen`,
        )
        .bind(u.id, u.username, u.global_name ?? null, u.avatar ?? null, now, now)
        .run();
    },
    async touch(id, now) {
      await db.prepare('UPDATE users SET last_seen = ? WHERE id = ?').bind(now, id).run();
    },
    async getUser(id) {
      return db.prepare('SELECT id, username, global_name, avatar, created_at, last_seen FROM users WHERE id = ?').bind(id).first();
    },
    async getProgress(id) {
      return db.prepare('SELECT data, updated_at FROM progress WHERE user_id = ?').bind(id).first();
    },
    async putProgress(id, data, now) {
      await db.prepare('INSERT OR REPLACE INTO progress (user_id, data, updated_at) VALUES (?, ?, ?)').bind(id, data, now).run();
    },
    async listProgress() {
      const r = await db
        .prepare(
          `SELECT u.id, u.username, u.global_name, u.avatar, p.data, p.updated_at
           FROM progress p JOIN users u ON u.id = p.user_id`,
        )
        .all();
      return r.results;
    },
    async listUsers() {
      const r = await db
        .prepare(
          `SELECT u.id, u.username, u.global_name, u.avatar, u.created_at, u.last_seen, p.data, p.updated_at
           FROM users u LEFT JOIN progress p ON p.user_id = u.id ORDER BY u.last_seen DESC`,
        )
        .all();
      return r.results;
    },
  };
}

export async function discordUser(token, fetchImpl) {
  const r = await fetchImpl('https://discord.com/api/v10/users/@me', { headers: { authorization: `Bearer ${token}` } });
  return r.ok ? r.json() : null;
}

async function sha256(text) {
  const digest = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(text));
  return [...new Uint8Array(digest)].map((b) => b.toString(16).padStart(2, '0')).join('');
}

const parse = (text) => {
  try {
    return text ? JSON.parse(text) : null;
  } catch {
    return null;
  }
};

const publicUser = (u) => ({
  id: u.id,
  username: u.username,
  globalName: u.global_name,
  avatar: u.avatar,
  createdAt: u.created_at,
  lastSeen: u.last_seen,
});

export function createApp({ store, adminIds, origins, fetchUser, now = Date.now }) {
  return async (request) => {
    const origin = request.headers.get('origin') ?? '';
    const cors = origins.includes(origin)
      ? {
          'access-control-allow-origin': origin,
          'access-control-allow-headers': 'authorization, content-type',
          'access-control-allow-methods': 'GET, PUT, OPTIONS',
          'access-control-max-age': '86400',
          vary: 'origin',
        }
      : {};
    const reply = (status, body) => new Response(JSON.stringify(body), { status, headers: { ...JSON_HEADERS, ...cors } });

    if (request.method === 'OPTIONS') return new Response(null, { status: 204, headers: cors });

    const auth = request.headers.get('authorization') ?? '';
    const token = auth.startsWith('Bearer ') ? auth.slice(7).trim() : '';
    if (!token) return reply(401, { error: 'unauthenticated' });

    const t = now();
    const hash = await sha256(token);
    let userId = await store.cachedUser(hash, t);
    if (userId) {
      await store.touch(userId, t);
    } else {
      const u = await fetchUser(token);
      if (!u || !u.id) return reply(401, { error: 'invalid_token' });
      await store.upsertUser(u, t);
      await store.cacheToken(hash, u.id, t + TOKEN_TTL, t);
      userId = u.id;
    }
    const isAdmin = adminIds.includes(userId);
    const path = new URL(request.url).pathname.replace(/\/+$/, '');

    if (request.method === 'GET' && path === '/me') {
      const u = await store.getUser(userId);
      return reply(200, { ...publicUser(u), isAdmin });
    }

    if (path === '/progress') {
      if (request.method === 'GET') {
        const p = await store.getProgress(userId);
        return reply(200, { data: p ? parse(p.data) : null, updatedAt: p ? p.updated_at : null });
      }
      if (request.method === 'PUT') {
        const text = await request.text();
        if (text.length > MAX_BODY) return reply(413, { error: 'too_large' });
        const data = parse(text);
        if (!data || typeof data !== 'object' || data.version !== 1 || typeof data.commands !== 'object') {
          return reply(400, { error: 'invalid_progress' });
        }
        await store.putProgress(userId, JSON.stringify(data), t);
        return reply(200, { ok: true, updatedAt: t });
      }
    }

    if (request.method === 'GET' && path === '/leaderboard') {
      const rows = await store.listProgress();
      const entries = rows.map((r) => ({
        id: r.id,
        name: r.global_name || r.username,
        avatar: r.avatar,
        ...computeScore(parse(r.data)),
        updatedAt: r.updated_at,
      }));
      entries.sort((a, b) => b.points - a.points || a.updatedAt - b.updatedAt);
      return reply(200, { entries: entries.slice(0, LEADERBOARD_LIMIT) });
    }

    if (request.method === 'GET' && path === '/admin/users') {
      if (!isAdmin) return reply(403, { error: 'forbidden' });
      const rows = await store.listUsers();
      return reply(200, {
        users: rows.map((r) => ({ ...publicUser(r), isAdmin: adminIds.includes(r.id), progress: parse(r.data), updatedAt: r.updated_at })),
      });
    }

    return reply(404, { error: 'not_found' });
  };
}

const list = (s) =>
  (s ?? '')
    .split(',')
    .map((x) => x.trim())
    .filter(Boolean);

export default {
  async fetch(request, env) {
    const app = createApp({
      store: d1Store(env.DB),
      adminIds: list(env.ADMIN_IDS),
      origins: list(env.ALLOWED_ORIGINS),
      fetchUser: (token) => discordUser(token, fetch),
    });
    try {
      return await app(request);
    } catch {
      return new Response(JSON.stringify({ error: 'internal' }), { status: 500, headers: JSON_HEADERS });
    }
  },
};
