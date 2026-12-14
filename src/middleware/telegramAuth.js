import crypto from 'node:crypto';
import { config } from '../config.js';
import { getDb, upsertUser } from '../db/database.js';
import { getUserBySessionToken, parseCookies } from '../services/authService.js';

/**
 * Verifies Telegram Mini App `initData` according to Telegram WebApp documentation:
 * https://core.telegram.org/bots/webapps#validating-data-received-via-the-mini-app
 */
export function verifyTelegramInitData(initData, botToken, maxAgeSec = 86400) {
  if (!initData || !botToken) {
    return { valid: false, reason: 'missing_credentials' };
  }

  const params = new URLSearchParams(initData);
  const providedHash = params.get('hash');
  if (!providedHash) {
    return { valid: false, reason: 'missing_hash' };
  }

  const authDate = Number(params.get('auth_date') || 0);
  if (maxAgeSec > 0 && authDate > 0) {
    const nowSec = Math.floor(Date.now() / 1000);
    if (nowSec - authDate > maxAgeSec) {
      return { valid: false, reason: 'expired_init_data' };
    }
  }

  const entries = [];
  for (const [key, value] of params.entries()) {
    if (key !== 'hash') {
      entries.push([key, value]);
    }
  }
  entries.sort(([a], [b]) => a.localeCompare(b));
  const dataCheckString = entries.map(([k, v]) => `${k}=${v}`).join('\n');

  const secretKey = crypto.createHmac('sha256', 'WebAppData').update(botToken).digest();
  const expectedHash = crypto.createHmac('sha256', secretKey).update(dataCheckString).digest('hex');

  const aBuf = Buffer.from(providedHash, 'hex');
  const bBuf = Buffer.from(expectedHash, 'hex');
  if (aBuf.length !== bBuf.length || !crypto.timingSafeEqual(aBuf, bBuf)) {
    return { valid: false, reason: 'invalid_signature' };
  }

  let user = null;
  try {
    const rawUser = params.get('user');
    user = rawUser ? JSON.parse(rawUser) : null;
  } catch {
    return { valid: false, reason: 'malformed_user_json' };
  }

  if (!user || !user.id) {
    return { valid: false, reason: 'missing_user' };
  }

  return {
    valid: true,
    user,
    startParam: params.get('start_param') || '',
    authMode: 'telegram',
  };
}

export function extractSessionToken(req) {
  const cookies = parseCookies(req.headers.cookie || '');
  if (cookies[config.auth.cookieName]) {
    return cookies[config.auth.cookieName];
  }
  const authHeader = String(req.headers.authorization || '');
  if (authHeader.toLowerCase().startsWith('bearer ')) {
    return authHeader.slice(7).trim();
  }
  return '';
}

/**
 * Express middleware resolving the current user from:
 * 1) Verified Telegram Mini App `initData`
 * 2) Web account `HttpOnly` session cookie (or Bearer token)
 * 3) Explicit dev/test `X-Demo-User-Id` header (only when ALLOW_DEMO_AUTH=true)
 * Otherwise sets `req.user = null` and `req.authMode = 'guest'` so guests can browse
 * the catalog without sharing a single account.
 */
export function telegramAuthMiddleware(req, res, next) {
  const db = getDb();
  const initData = req.headers['x-telegram-init-data'] || '';
  const startParamHeader = req.headers['x-start-param'] || req.query.startapp || '';

  // 1. Telegram Mini App authenticated session
  if (initData && config.telegram.botToken) {
    const verification = verifyTelegramInitData(String(initData), config.telegram.botToken);
    if (!verification.valid) {
      return res.status(401).json({
        error: 'Unauthorized Telegram WebApp session',
        reason: verification.reason,
      });
    }
    req.authMode = 'telegram';
    req.user = upsertUser(db, verification.user, verification.startParam || String(startParamHeader));
    return next();
  }

  // 2. Web personal account session (Email + Password)
  const sessionToken = extractSessionToken(req);
  if (sessionToken) {
    const sessionUser = getUserBySessionToken(db, sessionToken);
    if (sessionUser) {
      req.authMode = 'web';
      req.sessionToken = sessionToken;
      req.user = sessionUser;
      return next();
    }
  }

  // 3. Explicit dev/test user header (never auto-used by regular browser visitors)
  const explicitDemoId = req.headers['x-demo-user-id'];
  if (config.telegram.allowDemoAuth && explicitDemoId) {
    const parsedId = Number(explicitDemoId);
    if (Number.isFinite(parsedId) && parsedId > 0) {
      const demoUser = {
        id: parsedId,
        username: parsedId === 1000001 ? 'demo_gamer' : `user_${parsedId}`,
        first_name: parsedId === 1000001 ? 'Алексей' : `Игрок ${parsedId}`,
        last_name: parsedId === 1000001 ? '(Demo)' : '',
      };
      req.authMode = 'demo';
      req.user = upsertUser(db, demoUser, String(startParamHeader));
      return next();
    }
  }

  // 4. Unauthenticated guest
  req.authMode = 'guest';
  req.user = null;
  return next();
}

export function requireAuthMiddleware(req, res, next) {
  if (!req.user) {
    return res.status(401).json({
      error: 'Войдите в личный кабинет или зарегистрируйтесь',
      code: 'AUTH_REQUIRED',
    });
  }
  return next();
}

export function requireAdminMiddleware(req, res, next) {
  if (!req.user || !req.user.is_admin) {
    return res.status(403).json({ error: 'Admin access required' });
  }
  return next();
}
