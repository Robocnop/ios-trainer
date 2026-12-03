// API d'IOS Trainer (Cloudflare Worker + D1).
// Aucun secret côté serveur : le navigateur obtient un jeton Discord (flux implicite, scope « identify »)
// et le Worker vérifie ce jeton auprès de Discord, puis garde l'association en cache sous forme d'empreinte.

const JSON_HEADERS = { 'content-type': 'application/json; charset=utf-8' };
const MAX_BODY = 256 * 1024;
const TOKEN_TTL = 10 * 60 * 1000;
const GUEST_RETENTION = 90 * 24 * 3600 * 1000;
const GUEST_LIST_LIMIT = 500;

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
    async logGuest(g, now) {
      await db.batch([
        db.prepare('DELETE FROM guests WHERE created_at <= ?').bind(now - GUEST_RETENTION),
        db.prepare('INSERT INTO guests (ip, country, user_agent, created_at) VALUES (?, ?, ?, ?)').bind(g.ip, g.country, g.userAgent, now),
      ]);
    },
    async listGuests() {
      const r = await db
        .prepare('SELECT ip, country, user_agent, created_at FROM guests ORDER BY created_at DESC LIMIT ?')
        .bind(GUEST_LIST_LIMIT)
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
          'access-control-allow-methods': 'GET, PUT, POST, OPTIONS',
          'access-control-max-age': '86400',
          vary: 'origin',
        }
      : {};
    const reply = (status, body) => new Response(JSON.stringify(body), { status, headers: { ...JSON_HEADERS, ...cors } });

    if (request.method === 'OPTIONS') return new Response(null, { status: 204, headers: cors });

    const path = new URL(request.url).pathname.replace(/\/+$/, '');

    // Accès invité : pas de compte ni de progression, on garde seulement une trace de la visite pour l'admin.
    if (request.method === 'POST' && path === '/guest') {
      if (!origins.includes(origin)) return reply(403, { error: 'forbidden_origin' });
      await store.logGuest(
        {
          ip: request.headers.get('cf-connecting-ip') ?? 'inconnue',
          country: request.cf?.country ?? request.headers.get('cf-ipcountry') ?? null,
          userAgent: (request.headers.get('user-agent') ?? '').slice(0, 300) || null,
        },
        now(),
      );
      return reply(200, { ok: true });
    }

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

    if (request.method === 'GET' && path === '/admin/users') {
      if (!isAdmin) return reply(403, { error: 'forbidden' });
      const rows = await store.listUsers();
      return reply(200, {
        users: rows.map((r) => ({ ...publicUser(r), isAdmin: adminIds.includes(r.id), progress: parse(r.data), updatedAt: r.updated_at })),
      });
    }

    if (request.method === 'GET' && path === '/admin/guests') {
      if (!isAdmin) return reply(403, { error: 'forbidden' });
      const rows = await store.listGuests();
      return reply(200, {
        guests: rows.map((r) => ({ ip: r.ip, country: r.country, userAgent: r.user_agent, createdAt: r.created_at })),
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
