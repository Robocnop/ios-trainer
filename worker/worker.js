// API d'IOS Trainer (Cloudflare Worker + D1).
// Aucun secret côté serveur : le navigateur obtient un jeton Discord (flux implicite, scope « identify »)
// et le Worker vérifie ce jeton auprès de Discord, puis garde l'association en cache sous forme d'empreinte.
// Modération : chaque onglet ouvert appelle POST /ping toutes les 15 s et reçoit les ordres de l'admin
// (expulsion, message système). Les IP bannies sont refusées partout, sauf pour les comptes admin.

import { computeScore } from './scoring.js';

const JSON_HEADERS = { 'content-type': 'application/json; charset=utf-8' };
const MAX_BODY = 256 * 1024;
const LEADERBOARD_LIMIT = 100;
const TOKEN_TTL = 10 * 60 * 1000;
const GUEST_RETENTION = 90 * 24 * 3600 * 1000;
const GUEST_LIST_LIMIT = 500;
const COMMAND_RETENTION = 24 * 3600 * 1000;
const MAX_MESSAGE = 500;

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
    async upsertUser(u, now, ip) {
      await db
        .prepare(
          `INSERT INTO users (id, username, global_name, avatar, created_at, last_seen, last_ip) VALUES (?, ?, ?, ?, ?, ?, ?)
           ON CONFLICT(id) DO UPDATE SET username = excluded.username, global_name = excluded.global_name,
           avatar = excluded.avatar, last_seen = excluded.last_seen, last_ip = excluded.last_ip`,
        )
        .bind(u.id, u.username, u.global_name ?? null, u.avatar ?? null, now, now, ip)
        .run();
    },
    async touch(id, now, ip) {
      await db.prepare('UPDATE users SET last_seen = ?, last_ip = ? WHERE id = ?').bind(now, ip, id).run();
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
    async logGuest(g, sessionId, now) {
      await db.batch([
        db.prepare('DELETE FROM guests WHERE created_at <= ?').bind(now - GUEST_RETENTION),
        db
          .prepare('INSERT INTO guests (ip, country, user_agent, created_at, session_id, last_seen) VALUES (?, ?, ?, ?, ?, ?)')
          .bind(g.ip, g.country, g.userAgent, now, sessionId, now),
      ]);
    },
    async guestBySession(sessionId) {
      return db.prepare('SELECT id, ip FROM guests WHERE session_id = ?').bind(sessionId).first();
    },
    async touchGuest(id, now) {
      await db.prepare('UPDATE guests SET last_seen = ? WHERE id = ?').bind(now, id).run();
    },
    async listGuests() {
      const r = await db
        .prepare('SELECT id, ip, country, user_agent, created_at, last_seen FROM guests ORDER BY created_at DESC LIMIT ?')
        .bind(GUEST_LIST_LIMIT)
        .all();
      return r.results;
    },
    async listUsers() {
      const r = await db
        .prepare(
          `SELECT u.id, u.username, u.global_name, u.avatar, u.created_at, u.last_seen, u.last_ip, p.data, p.updated_at
           FROM users u LEFT JOIN progress p ON p.user_id = u.id ORDER BY u.last_seen DESC`,
        )
        .all();
      return r.results;
    },
    async isBanned(ip) {
      return !!(await db.prepare('SELECT 1 FROM bans WHERE ip = ?').bind(ip).first());
    },
    async listBans() {
      return (await db.prepare('SELECT ip, reason, created_at FROM bans ORDER BY created_at DESC').all()).results;
    },
    async addBan(ip, reason, now) {
      await db.prepare('INSERT OR REPLACE INTO bans (ip, reason, created_at) VALUES (?, ?, ?)').bind(ip, reason, now).run();
    },
    async removeBan(ip) {
      await db.prepare('DELETE FROM bans WHERE ip = ?').bind(ip).run();
    },
    async addCommand(targetType, targetId, kind, text, now) {
      await db.batch([
        db.prepare('DELETE FROM commands WHERE created_at <= ?').bind(now - COMMAND_RETENTION),
        db
          .prepare('INSERT INTO commands (target_type, target_id, kind, text, created_at) VALUES (?, ?, ?, ?, ?)')
          .bind(targetType, targetId, kind, text, now),
      ]);
    },
    async lastCommandId() {
      const r = await db.prepare('SELECT MAX(id) AS id FROM commands').first();
      return r?.id ?? 0;
    },
    async commandsSince(targetType, targetId, since) {
      const r = await db
        .prepare('SELECT id, kind, text FROM commands WHERE target_type = ? AND target_id = ? AND id > ? ORDER BY id')
        .bind(targetType, targetId, since)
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

async function readJson(request) {
  const text = await request.text();
  return text.length > MAX_BODY ? null : parse(text);
}

/** Ordres en attente pour une cible. Premier appel (since absent) : on renvoie seulement le curseur. */
async function pendingCommands(store, targetType, targetId, since) {
  if (typeof since !== 'number' || since < 0) return { cursor: await store.lastCommandId(), commands: [] };
  const rows = await store.commandsSince(targetType, String(targetId), since);
  return {
    cursor: rows.length ? rows[rows.length - 1].id : since,
    commands: rows.map((r) => ({ kind: r.kind, text: r.text })),
  };
}

export function createApp({ store, adminIds, origins, fetchUser, now = Date.now }) {
  return async (request) => {
    const origin = request.headers.get('origin') ?? '';
    const cors = origins.includes(origin)
      ? {
          'access-control-allow-origin': origin,
          'access-control-allow-headers': 'authorization, content-type, x-guest-id',
          'access-control-allow-methods': 'GET, PUT, POST, DELETE, OPTIONS',
          'access-control-max-age': '86400',
          vary: 'origin',
        }
      : {};
    const reply = (status, body) => new Response(JSON.stringify(body), { status, headers: { ...JSON_HEADERS, ...cors } });

    if (request.method === 'OPTIONS') return new Response(null, { status: 204, headers: cors });

    const path = new URL(request.url).pathname.replace(/\/+$/, '');
    const ip = request.headers.get('cf-connecting-ip') ?? 'inconnue';
    const t = now();

    // Accès invité : pas de compte ni de progression, on garde une trace de la visite pour l'admin.
    if (request.method === 'POST' && path === '/guest') {
      if (!origins.includes(origin)) return reply(403, { error: 'forbidden_origin' });
      if (await store.isBanned(ip)) return reply(403, { error: 'banned' });
      const guestId = crypto.randomUUID();
      await store.logGuest(
        {
          ip,
          country: request.cf?.country ?? request.headers.get('cf-ipcountry') ?? null,
          userAgent: (request.headers.get('user-agent') ?? '').slice(0, 300) || null,
        },
        guestId,
        t,
      );
      return reply(200, { guestId });
    }

    const guestHeader = request.headers.get('x-guest-id');
    if (request.method === 'POST' && path === '/ping' && guestHeader) {
      const g = await store.guestBySession(guestHeader);
      if (!g) return reply(401, { error: 'unknown_guest' });
      if (await store.isBanned(ip)) return reply(403, { error: 'banned' });
      await store.touchGuest(g.id, t);
      const body = await readJson(request);
      return reply(200, await pendingCommands(store, 'guest', g.id, body?.since));
    }

    const auth = request.headers.get('authorization') ?? '';
    const token = auth.startsWith('Bearer ') ? auth.slice(7).trim() : '';
    if (!token) return reply(401, { error: 'unauthenticated' });

    const hash = await sha256(token);
    let userId = await store.cachedUser(hash, t);
    if (userId) {
      await store.touch(userId, t, ip);
    } else {
      const u = await fetchUser(token);
      if (!u || !u.id) return reply(401, { error: 'invalid_token' });
      await store.upsertUser(u, t, ip);
      await store.cacheToken(hash, u.id, t + TOKEN_TTL, t);
      userId = u.id;
    }
    const isAdmin = adminIds.includes(userId);
    if (!isAdmin && (await store.isBanned(ip))) return reply(403, { error: 'banned' });

    if (request.method === 'GET' && path === '/me') {
      const u = await store.getUser(userId);
      return reply(200, { ...publicUser(u), isAdmin });
    }

    if (request.method === 'POST' && path === '/ping') {
      const body = await readJson(request);
      return reply(200, await pendingCommands(store, 'user', userId, body?.since));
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
        const commands = data?.commands;
        if (!data || data.version !== 1 || !commands || typeof commands !== 'object' || Array.isArray(commands)) {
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

    if (!path.startsWith('/admin/')) return reply(404, { error: 'not_found' });
    if (!isAdmin) return reply(403, { error: 'forbidden' });

    if (request.method === 'GET' && path === '/admin/users') {
      const rows = await store.listUsers();
      return reply(200, {
        users: rows.map((r) => ({
          ...publicUser(r),
          isAdmin: adminIds.includes(r.id),
          lastIp: r.last_ip ?? null,
          progress: parse(r.data),
          updatedAt: r.updated_at,
        })),
      });
    }

    if (request.method === 'GET' && path === '/admin/guests') {
      const rows = await store.listGuests();
      return reply(200, {
        guests: rows.map((r) => ({
          id: r.id,
          ip: r.ip,
          country: r.country,
          userAgent: r.user_agent,
          createdAt: r.created_at,
          lastSeen: r.last_seen ?? r.created_at,
        })),
      });
    }

    if (path === '/admin/bans') {
      if (request.method === 'GET') {
        const rows = await store.listBans();
        return reply(200, { bans: rows.map((r) => ({ ip: r.ip, reason: r.reason, createdAt: r.created_at })) });
      }
      if (request.method === 'POST') {
        const body = await readJson(request);
        const target = typeof body?.ip === 'string' ? body.ip.trim() : '';
        if (!target || target.length > 64 || target === 'inconnue') return reply(400, { error: 'invalid_ip' });
        const reason = typeof body.reason === 'string' ? body.reason.slice(0, MAX_MESSAGE) : null;
        await store.addBan(target, reason || null, t);
        return reply(200, { ok: true });
      }
      if (request.method === 'DELETE') {
        const target = new URL(request.url).searchParams.get('ip') ?? '';
        if (!target) return reply(400, { error: 'invalid_ip' });
        await store.removeBan(target);
        return reply(200, { ok: true });
      }
    }

    if (request.method === 'POST' && path === '/admin/commands') {
      const body = await readJson(request);
      const targetType = body?.targetType;
      const targetId = body?.targetId;
      const kind = body?.kind;
      const text = typeof body?.text === 'string' ? body.text.trim().slice(0, MAX_MESSAGE) : '';
      if (!['guest', 'user'].includes(targetType) || targetId === undefined || targetId === null || targetId === '') {
        return reply(400, { error: 'invalid_target' });
      }
      if (!['kick', 'message'].includes(kind) || (kind === 'message' && !text)) return reply(400, { error: 'invalid_command' });
      await store.addCommand(targetType, String(targetId), kind, kind === 'message' ? text : null, t);
      return reply(200, { ok: true });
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
