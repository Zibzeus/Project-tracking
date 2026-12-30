import crypto from 'node:crypto';
import { config } from './config.mjs';
import { runInTransaction } from './db.mjs';
import { HttpError, newId, nowIso, readJsonBody, sendJson } from './utils.mjs';

export const USER_ROLES = ['administrator', 'leader_team', 'presales', 'postsales', 'hybrid_se'];
const SESSION_COOKIE = 'pm_session';

export function hasRole(user, role) {
  return user?.role === role || user?.secondaryRole === role;
}

export function isAdmin(user) {
  return hasRole(user, 'administrator');
}

export function isLeaderOrAdmin(user) {
  return hasRole(user, 'administrator') || hasRole(user, 'leader_team');
}

function normalizeSecondaryRole(primaryRole, rawSecondary) {
  if (rawSecondary === null || rawSecondary === undefined || rawSecondary === '') return null;
  const val = String(rawSecondary);
  if (!USER_ROLES.includes(val)) {
    throw new HttpError(400, 'Role kedua tidak valid.');
  }
  return val === primaryRole ? null : val;
}

export function hashPassword(password) {
  const salt = crypto.randomBytes(16).toString('hex');
  const derived = crypto.scryptSync(password, salt, 64).toString('hex');
  return `${salt}:${derived}`;
}

export function verifyPassword(password, storedHash) {
  if (typeof storedHash !== 'string' || !storedHash.includes(':')) return false;
  const [salt, keyHex] = storedHash.split(':');
  if (!salt || !keyHex) return false;
  const expected = Buffer.from(keyHex, 'hex');
  const actual = crypto.scryptSync(password, salt, 64);
  if (expected.length !== actual.length) return false;
  return crypto.timingSafeEqual(expected, actual);
}

function hashToken(rawToken) {
  return crypto.createHash('sha256').update(rawToken).digest('hex');
}

function parseCookies(headerValue) {
  const cookies = {};
  if (!headerValue) return cookies;
  for (const part of headerValue.split(';')) {
    const idx = part.indexOf('=');
    if (idx <= 0) continue;
    const key = part.slice(0, idx).trim();
    const val = part.slice(idx + 1).trim();
    cookies[key] = decodeURIComponent(val);
  }
  return cookies;
}

function extractToken(req) {
  const auth = req.headers.authorization;
  if (typeof auth === 'string' && auth.startsWith('Bearer ')) {
    const token = auth.slice(7).trim();
    if (token) return token;
  }
  const cookies = parseCookies(req.headers.cookie);
  return cookies[SESSION_COOKIE] || null;
}

function sessionCookieHeader(rawToken, maxAgeSeconds) {
  const parts = [
    `${SESSION_COOKIE}=${encodeURIComponent(rawToken)}`,
    'Path=/',
    'HttpOnly',
    'SameSite=Lax',
    `Max-Age=${maxAgeSeconds}`,
  ];
  if (config.cookieSecure) parts.push('Secure');
  return parts.join('; ');
}

export function sanitizeUser(row) {
  if (!row) return null;
  return {
    id: row.id,
    name: row.name,
    email: row.email,
    role: row.role,
    secondaryRole: row.secondary_role || null,
    isActive: Boolean(row.is_active),
    maxLoadCapacity: Number(row.max_load_capacity ?? 5.0),
    createdAt: row.created_at,
    updatedAt: row.updated_at,
  };
}

function validateCapacity(value) {
  const num = Number(value);
  if (!Number.isFinite(num) || num < 1 || num > 20) {
    throw new HttpError(400, 'Kapasitas beban maksimal harus antara 1 sampai 20 poin.');
  }
  return Math.round(num * 10) / 10;
}

function replaceUserProducts(db, userId, productsInput, now) {
  db.prepare('DELETE FROM user_products WHERE user_id = ?').run(userId);
  const insert = db.prepare(`
    INSERT OR REPLACE INTO user_products (user_id, product_id, proficiency, created_at)
    VALUES (?, ?, ?, ?)
  `);
  for (const item of productsInput) {
    const productId = typeof item === 'string' ? item : item?.productId;
    if (!productId || typeof productId !== 'string') continue;
    const exists = db.prepare('SELECT id FROM products WHERE id = ?').get(productId);
    if (!exists) continue;
    const prof = item?.proficiency === 'secondary' ? 'secondary' : 'primary';
    insert.run(userId, productId, prof, now);
  }
}

export function createSession(db, userId) {
  const rawToken = crypto.randomBytes(32).toString('hex');
  const tokenHash = hashToken(rawToken);
  const now = new Date();
  const expires = new Date(now.getTime() + config.sessionTtlDays * 24 * 60 * 60 * 1000);
  db.prepare(`
    INSERT INTO sessions (token_hash, user_id, expires_at, created_at)
    VALUES (?, ?, ?, ?)
  `).run(tokenHash, userId, expires.toISOString(), now.toISOString());
  return {
    token: rawToken,
    maxAgeSeconds: config.sessionTtlDays * 24 * 60 * 60,
  };
}

export function getAuthenticatedUser(db, req) {
  const token = extractToken(req);
  if (!token) return null;
  const tokenHash = hashToken(token);
  const row = db.prepare(`
    SELECT u.id, u.name, u.email, u.role, u.secondary_role, u.is_active, u.max_load_capacity, u.created_at, u.updated_at, s.expires_at
    FROM sessions s
    JOIN users u ON u.id = s.user_id
    WHERE s.token_hash = ?
  `).get(tokenHash);
  if (!row) return null;
  if (new Date(row.expires_at).getTime() <= Date.now()) {
    db.prepare('DELETE FROM sessions WHERE token_hash = ?').run(tokenHash);
    return null;
  }
  if (!row.is_active) return null;
  return { user: sanitizeUser(row), tokenHash };
}

export function requireAuth(db, req) {
  const auth = getAuthenticatedUser(db, req);
  if (!auth) {
    throw new HttpError(401, 'Sesi berakhir atau belum login. Silakan masuk kembali.');
  }
  return auth;
}

export function requireAdmin(user) {
  if (!isAdmin(user)) {
    throw new HttpError(403, 'Aksi ini khusus untuk Administrator.');
  }
}

export function requireLeaderOrAdmin(user) {
  if (!isLeaderOrAdmin(user)) {
    throw new HttpError(403, 'Aksi ini khusus untuk Administrator atau Leader Team.');
  }
}

export function validateEmail(email) {
  const normalized = String(email || '').trim().toLowerCase();
  if (!normalized || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(normalized)) {
    throw new HttpError(400, 'Format email tidak valid.');
  }
  return normalized;
}

export function validatePassword(password) {
  if (typeof password !== 'string' || password.length < 8) {
    throw new HttpError(400, 'Password minimal 8 karakter.');
  }
  if (password.length > 200) {
    throw new HttpError(400, 'Password terlalu panjang.');
  }
  return password;
}

export function validateUserName(name) {
  const trimmed = String(name || '').trim();
  if (trimmed.length < 2 || trimmed.length > 100) {
    throw new HttpError(400, 'Nama wajib 2–100 karakter.');
  }
  return trimmed;
}

export function userCount(db) {
  return db.prepare('SELECT COUNT(*) AS count FROM users').get().count;
}

export async function handleAuthRoutes(db, req, res, pathname) {
  if (req.method === 'GET' && pathname === '/api/auth/status') {
    const auth = getAuthenticatedUser(db, req);
    sendJson(res, 200, {
      needsSetup: userCount(db) === 0,
      user: auth ? auth.user : null,
    });
    return true;
  }

  if (req.method === 'POST' && pathname === '/api/auth/setup') {
    if (userCount(db) > 0) {
      throw new HttpError(409, 'Setup awal sudah selesai. Silakan login.');
    }
    const body = await readJsonBody(req);
    const name = validateUserName(body.name);
    const email = validateEmail(body.email);
    const password = validatePassword(body.password);
    const id = newId();
    const now = nowIso();
    db.prepare(`
      INSERT INTO users (id, name, email, role, secondary_role, password_hash, is_active, max_load_capacity, created_at, updated_at)
      VALUES (?, ?, ?, 'administrator', 'leader_team', ?, 1, 5.0, ?, ?)
    `).run(id, name, email, hashPassword(password), now, now);
    const user = sanitizeUser(db.prepare('SELECT * FROM users WHERE id = ?').get(id));
    const session = createSession(db, id);
    sendJson(res, 201, { token: session.token, user }, {
      'Set-Cookie': sessionCookieHeader(session.token, session.maxAgeSeconds),
    });
    return true;
  }

  if (req.method === 'POST' && pathname === '/api/auth/login') {
    const body = await readJsonBody(req);
    const email = validateEmail(body.email);
    const password = typeof body.password === 'string' ? body.password : '';
    if (!password) {
      throw new HttpError(400, 'Password wajib diisi.');
    }
    const row = db.prepare('SELECT * FROM users WHERE email = ?').get(email);
    if (!row || !row.is_active || !verifyPassword(password, row.password_hash)) {
      throw new HttpError(401, 'Email atau password salah.');
    }
    const session = createSession(db, row.id);
    sendJson(res, 200, { token: session.token, user: sanitizeUser(row) }, {
      'Set-Cookie': sessionCookieHeader(session.token, session.maxAgeSeconds),
    });
    return true;
  }

  if (req.method === 'POST' && pathname === '/api/auth/logout') {
    const token = extractToken(req);
    if (token) {
      db.prepare('DELETE FROM sessions WHERE token_hash = ?').run(hashToken(token));
    }
    sendJson(res, 200, { ok: true }, {
      'Set-Cookie': sessionCookieHeader('', 0),
    });
    return true;
  }

  if (req.method === 'PATCH' && pathname === '/api/auth/profile') {
    const { user } = requireAuth(db, req);
    const body = await readJsonBody(req);
    const row = db.prepare('SELECT * FROM users WHERE id = ?').get(user.id);
    const nextName = body.name !== undefined ? validateUserName(body.name) : row.name;
    let nextPasswordHash = row.password_hash;

    if (body.newPassword) {
      if (!body.currentPassword || !verifyPassword(String(body.currentPassword), row.password_hash)) {
        throw new HttpError(400, 'Password saat ini tidak cocok.');
      }
      nextPasswordHash = hashPassword(validatePassword(body.newPassword));
    }

    const now = nowIso();
    db.prepare(`
      UPDATE users SET name = ?, password_hash = ?, updated_at = ? WHERE id = ?
    `).run(nextName, nextPasswordHash, now, user.id);

    sendJson(res, 200, { user: sanitizeUser(db.prepare('SELECT * FROM users WHERE id = ?').get(user.id)) });
    return true;
  }

  return false;
}

export async function handleTeamRoutes(db, req, res, pathname) {
  if (req.method === 'GET' && pathname === '/api/users') {
    requireAuth(db, req);
    const rows = db.prepare(`
      SELECT
        u.id, u.name, u.email, u.role, u.secondary_role, u.is_active, u.max_load_capacity, u.created_at, u.updated_at,
        SUM(CASE WHEN p.status IN ('planned','in_progress','blocked','on_hold') AND pm.assignment_role = 'pic' THEN 1 ELSE 0 END) AS pic_active_count,
        SUM(CASE WHEN p.status IN ('planned','in_progress','blocked','on_hold') AND pm.assignment_role = 'sub_pic' THEN 1 ELSE 0 END) AS sub_pic_active_count,
        SUM(CASE WHEN p.status = 'blocked' THEN 1 ELSE 0 END) AS blocked_count
      FROM users u
      LEFT JOIN project_members pm ON pm.user_id = u.id
      LEFT JOIN projects p ON p.id = pm.project_id
      GROUP BY u.id
      ORDER BY u.is_active DESC,
               CASE u.role WHEN 'administrator' THEN 1 WHEN 'leader_team' THEN 2 ELSE 3 END,
               u.name ASC
    `).all();

    const userProdRows = db.prepare(`
      SELECT up.user_id, up.proficiency, pr.id AS product_id, pr.name, pr.vendor, pr.category
      FROM user_products up
      JOIN products pr ON pr.id = up.product_id
      ORDER BY up.proficiency = 'primary' DESC, pr.name ASC
    `).all();
    const prodMap = new Map();
    for (const r of userProdRows) {
      if (!prodMap.has(r.user_id)) prodMap.set(r.user_id, []);
      prodMap.get(r.user_id).push({
        productId: r.product_id,
        name: r.name,
        vendor: r.vendor,
        category: r.category,
        proficiency: r.proficiency,
      });
    }

    sendJson(res, 200, {
      users: rows.map((row) => ({
        ...sanitizeUser(row),
        picActiveCount: Number(row.pic_active_count || 0),
        subPicActiveCount: Number(row.sub_pic_active_count || 0),
        blockedCount: Number(row.blocked_count || 0),
        products: prodMap.get(row.id) || [],
      })),
    });
    return true;
  }

  if (req.method === 'POST' && pathname === '/api/users') {
    const { user } = requireAuth(db, req);
    requireAdmin(user);
    const body = await readJsonBody(req);
    const name = validateUserName(body.name);
    const email = validateEmail(body.email);
    const password = validatePassword(body.password);
    const role = String(body.role || '');
    if (!USER_ROLES.includes(role)) {
      throw new HttpError(400, 'Role tim tidak valid.');
    }
    const maxCap = body.maxLoadCapacity !== undefined ? validateCapacity(body.maxLoadCapacity) : 5.0;
    const secondaryRole = normalizeSecondaryRole(role, body.secondaryRole);
    const existing = db.prepare('SELECT id FROM users WHERE email = ?').get(email);
    if (existing) {
      throw new HttpError(409, 'Email tersebut sudah terdaftar.');
    }
    const id = newId();
    const now = nowIso();
    runInTransaction(db, () => {
      db.prepare(`
        INSERT INTO users (id, name, email, role, secondary_role, password_hash, is_active, max_load_capacity, created_at, updated_at)
        VALUES (?, ?, ?, ?, ?, ?, 1, ?, ?, ?)
      `).run(id, name, email, role, secondaryRole, hashPassword(password), maxCap, now, now);
      if (Array.isArray(body.products)) {
        replaceUserProducts(db, id, body.products, now);
      }
    });
    sendJson(res, 201, { user: sanitizeUser(db.prepare('SELECT * FROM users WHERE id = ?').get(id)) });
    return true;
  }

  const userMatch = pathname.match(/^\/api\/users\/([^/]+)$/);
  if (req.method === 'PATCH' && userMatch) {
    const { user } = requireAuth(db, req);
    requireLeaderOrAdmin(user);
    const targetId = decodeURIComponent(userMatch[1]);
    const existing = db.prepare('SELECT * FROM users WHERE id = ?').get(targetId);
    if (!existing) {
      throw new HttpError(404, 'Anggota tim tidak ditemukan.');
    }
    const body = await readJsonBody(req);
    const admin = isAdmin(user);
    const targetIsAdmin = existing.role === 'administrator' || existing.secondary_role === 'administrator';
    if (!admin) {
      if (targetIsAdmin) {
        throw new HttpError(403, 'Leader Team tidak dapat mengubah akun Administrator.');
      }
      if (
        body.name !== undefined ||
        body.role !== undefined ||
        body.secondaryRole !== undefined ||
        body.isActive !== undefined ||
        body.resetPassword !== undefined
      ) {
        throw new HttpError(403, 'Hanya Administrator yang dapat mengubah nama, role, status aktif, atau password anggota.');
      }
    }
    const nextName = admin && body.name !== undefined ? validateUserName(body.name) : existing.name;
    const nextRole = admin && body.role !== undefined ? String(body.role) : existing.role;
    if (!USER_ROLES.includes(nextRole)) {
      throw new HttpError(400, 'Role tim tidak valid.');
    }
    const nextSecondaryRole = admin && body.secondaryRole !== undefined
      ? normalizeSecondaryRole(nextRole, body.secondaryRole)
      : (existing.secondary_role === nextRole ? null : existing.secondary_role || null);
    const nextActive = admin && body.isActive !== undefined ? (body.isActive ? 1 : 0) : existing.is_active;
    if (targetId === user.id && !nextActive) {
      throw new HttpError(400, 'Tidak bisa menonaktifkan akun Anda sendiri.');
    }
    const nextCap = body.maxLoadCapacity !== undefined
      ? validateCapacity(body.maxLoadCapacity)
      : Number(existing.max_load_capacity ?? 5.0);
    const nextHash = admin && body.resetPassword ? hashPassword(validatePassword(body.resetPassword)) : existing.password_hash;
    const now = nowIso();
    runInTransaction(db, () => {
      db.prepare(`
        UPDATE users SET name = ?, role = ?, secondary_role = ?, is_active = ?, max_load_capacity = ?, password_hash = ?, updated_at = ? WHERE id = ?
      `).run(nextName, nextRole, nextSecondaryRole, nextActive, nextCap, nextHash, now, targetId);
      if (Array.isArray(body.products)) {
        replaceUserProducts(db, targetId, body.products, now);
      }
      if (!nextActive) {
        db.prepare('DELETE FROM sessions WHERE user_id = ?').run(targetId);
      }
    });
    sendJson(res, 200, { user: sanitizeUser(db.prepare('SELECT * FROM users WHERE id = ?').get(targetId)) });
    return true;
  }

  return false;
}
