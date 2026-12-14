import crypto from 'node:crypto';
import { config } from '../config.js';
import { resolveReferrerId } from '../db/database.js';

const WEB_USER_ID_START = 9000000001;
const EMAIL_REGEX = /^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/;

export function hashPassword(password) {
  const salt = crypto.randomBytes(16).toString('hex');
  const derived = crypto.scryptSync(String(password), salt, 64).toString('hex');
  return `scrypt$${salt}$${derived}`;
}

export function verifyPassword(password, storedHash) {
  if (!storedHash || typeof storedHash !== 'string') return false;
  const parts = storedHash.split('$');
  if (parts.length !== 3 || parts[0] !== 'scrypt') return false;
  const [, salt, expectedHex] = parts;
  const derivedBuf = crypto.scryptSync(String(password), salt, 64);
  const expectedBuf = Buffer.from(expectedHex, 'hex');
  if (derivedBuf.length !== expectedBuf.length) return false;
  return crypto.timingSafeEqual(derivedBuf, expectedBuf);
}

function hashSessionToken(rawToken) {
  return crypto.createHash('sha256').update(String(rawToken)).digest('hex');
}

export function parseCookies(cookieHeader = '') {
  const cookies = {};
  if (!cookieHeader) return cookies;
  for (const part of String(cookieHeader).split(';')) {
    const idx = part.indexOf('=');
    if (idx <= 0) continue;
    const key = part.slice(0, idx).trim();
    const val = part.slice(idx + 1).trim();
    try {
      cookies[key] = decodeURIComponent(val);
    } catch {
      cookies[key] = val;
    }
  }
  return cookies;
}

export function setSessionCookie(res, rawToken) {
  const maxAgeSec = Math.max(3600, Math.round(config.auth.sessionTtlDays * 86400));
  const parts = [
    `${config.auth.cookieName}=${encodeURIComponent(rawToken)}`,
    'Path=/',
    'HttpOnly',
    'SameSite=Lax',
    `Max-Age=${maxAgeSec}`,
  ];
  if (config.nodeEnv === 'production' || config.webappUrl.startsWith('https://')) {
    parts.push('Secure');
  }
  res.setHeader('Set-Cookie', parts.join('; '));
}

export function clearSessionCookie(res) {
  const parts = [
    `${config.auth.cookieName}=`,
    'Path=/',
    'HttpOnly',
    'SameSite=Lax',
    'Max-Age=0',
  ];
  if (config.nodeEnv === 'production' || config.webappUrl.startsWith('https://')) {
    parts.push('Secure');
  }
  res.setHeader('Set-Cookie', parts.join('; '));
}

export function createSession(db, userId) {
  const rawToken = crypto.randomBytes(32).toString('hex');
  const tokenHash = hashSessionToken(rawToken);
  const ttlMs = Math.max(1, config.auth.sessionTtlDays) * 86400 * 1000;
  const expiresAt = new Date(Date.now() + ttlMs).toISOString().replace('T', ' ').slice(0, 19);

  db.prepare(`
    INSERT INTO user_sessions (token_hash, user_id, expires_at)
    VALUES (?, ?, ?)
  `).run(tokenHash, userId, expiresAt);

  // Opportunistic cleanup of expired sessions
  db.prepare("DELETE FROM user_sessions WHERE expires_at <= datetime('now')").run();

  return { token: rawToken, expiresAt };
}

export function getUserBySessionToken(db, rawToken) {
  if (!rawToken) return null;
  const tokenHash = hashSessionToken(rawToken);
  const row = db
    .prepare(`
      SELECT u.*
      FROM user_sessions s
      JOIN users u ON u.telegram_id = s.user_id
      WHERE s.token_hash = ? AND s.expires_at > datetime('now')
    `)
    .get(tokenHash);
  return row || null;
}

export function deleteSession(db, rawToken) {
  if (!rawToken) return;
  const tokenHash = hashSessionToken(rawToken);
  db.prepare('DELETE FROM user_sessions WHERE token_hash = ?').run(tokenHash);
}

function allocateNextWebUserId(db) {
  const row = db
    .prepare('SELECT MAX(telegram_id) AS max_id FROM users WHERE telegram_id >= ?')
    .get(WEB_USER_ID_START);
  return row && row.max_id >= WEB_USER_ID_START ? Number(row.max_id) + 1 : WEB_USER_ID_START;
}

export function registerWebUser(db, { email, password, firstName = '', startParam = '' }) {
  const normalizedEmail = String(email || '').trim().toLowerCase();
  if (!EMAIL_REGEX.test(normalizedEmail)) {
    throw Object.assign(new Error('Введите корректный email'), { statusCode: 400 });
  }

  const rawPassword = String(password || '');
  if (rawPassword.length < 6) {
    throw Object.assign(new Error('Пароль должен содержать минимум 6 символов'), { statusCode: 400 });
  }

  const existing = db.prepare('SELECT telegram_id FROM users WHERE LOWER(email) = ?').get(normalizedEmail);
  if (existing) {
    throw Object.assign(new Error('Аккаунт с таким email уже зарегистрирован'), { statusCode: 409 });
  }

  const cleanName = String(firstName || '').trim() || normalizedEmail.split('@')[0].slice(0, 32);
  const userId = allocateNextWebUserId(db);
  const referredBy = resolveReferrerId(db, startParam, userId);
  const isAdmin = config.auth.adminEmails.has(normalizedEmail) ? 1 : 0;
  const passwordHash = hashPassword(rawPassword);

  db.prepare(`
    INSERT INTO users (
      telegram_id, username, first_name, last_name, email, password_hash,
      auth_provider, telegram_linked, referred_by, is_admin
    ) VALUES (?, ?, ?, '', ?, ?, 'web', 0, ?, ?)
  `).run(userId, '', cleanName, normalizedEmail, passwordHash, referredBy, isAdmin);

  if (referredBy) {
    db.prepare('UPDATE users SET referral_count = referral_count + 1 WHERE telegram_id = ?').run(referredBy);
  }

  return db.prepare('SELECT * FROM users WHERE telegram_id = ?').get(userId);
}

export function authenticateWebUser(db, { email, password }) {
  const normalizedEmail = String(email || '').trim().toLowerCase();
  if (!normalizedEmail || !password) {
    throw Object.assign(new Error('Введите email и пароль'), { statusCode: 400 });
  }

  const user = db.prepare('SELECT * FROM users WHERE LOWER(email) = ?').get(normalizedEmail);
  if (!user || !verifyPassword(password, user.password_hash)) {
    throw Object.assign(new Error('Неверный email или пароль'), { statusCode: 401 });
  }

  if (config.auth.adminEmails.has(normalizedEmail) && !user.is_admin) {
    db.prepare("UPDATE users SET is_admin = 1, updated_at = datetime('now') WHERE telegram_id = ?").run(
      user.telegram_id
    );
    return db.prepare('SELECT * FROM users WHERE telegram_id = ?').get(user.telegram_id);
  }

  return user;
}
