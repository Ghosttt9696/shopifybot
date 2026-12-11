import crypto from 'node:crypto';
import { config } from '../config.js';
import { getDb, upsertUser } from '../db/database.js';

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

/**
 * Express middleware authenticating requests from Telegram WebApp or local demo sandbox.
 */
export function telegramAuthMiddleware(req, res, next) {
  const db = getDb();
  const initData = req.headers['x-telegram-init-data'] || '';
  const startParamHeader = req.headers['x-start-param'] || req.query.startapp || '';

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

  if (!config.telegram.allowDemoAuth) {
    return res.status(401).json({
      error: 'Telegram WebApp authentication required',
    });
  }

  const demoUserId = Number(req.headers['x-demo-user-id'] || 1000001);
  const safeId = Number.isFinite(demoUserId) && demoUserId > 0 ? demoUserId : 1000001;
  const demoUser = {
    id: safeId,
    username: safeId === 1000001 ? 'demo_gamer' : `user_${safeId}`,
    first_name: safeId === 1000001 ? 'Алексей' : `Игрок ${safeId}`,
    last_name: safeId === 1000001 ? '(Demo)' : '',
  };

  req.authMode = 'demo';
  req.user = upsertUser(db, demoUser, String(startParamHeader));
  return next();
}

export function requireAdminMiddleware(req, res, next) {
  if (!req.user || !req.user.is_admin) {
    return res.status(403).json({ error: 'Admin access required' });
  }
  return next();
}
