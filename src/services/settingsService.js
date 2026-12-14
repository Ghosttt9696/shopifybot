import { config } from '../config.js';
import { getDb } from '../db/database.js';

const SETTING_KEYS = {
  XTR: 'fx_usd_xtr',
  USDT: 'fx_usd_usdt',
  RUB: 'fx_usd_rub',
};

function parsePositive(raw, fallback) {
  const n = Number(raw);
  return Number.isFinite(n) && n > 0 ? n : fallback;
}

/**
 * Returns live exchange rates (units per 1 USD), reading owner overrides from SQLite `app_settings`
 * and falling back to `.env` defaults in `config.fx`.
 */
export function getFxRates(db = getDb()) {
  const rows = db
    .prepare('SELECT key, value FROM app_settings WHERE key IN (?, ?, ?)')
    .all(SETTING_KEYS.XTR, SETTING_KEYS.USDT, SETTING_KEYS.RUB);

  const map = new Map(rows.map((r) => [r.key, r.value]));

  return {
    USD: 1,
    XTR: parsePositive(map.get(SETTING_KEYS.XTR), config.fx.XTR),
    USDT: parsePositive(map.get(SETTING_KEYS.USDT), config.fx.USDT || 1),
    RUB: parsePositive(map.get(SETTING_KEYS.RUB), config.fx.RUB),
  };
}

/**
 * Persists owner-configured exchange rates (units per 1 USD) in `app_settings`.
 */
export function updateFxRates(db = getDb(), { XTR, USDT, RUB } = {}) {
  const upsert = db.prepare(`
    INSERT INTO app_settings (key, value, updated_at)
    VALUES (?, ?, datetime('now'))
    ON CONFLICT(key) DO UPDATE SET
      value = excluded.value,
      updated_at = datetime('now')
  `);

  if (XTR !== undefined) {
    const val = Number(XTR);
    if (!Number.isFinite(val) || val < 1 || val > 10000) {
      throw Object.assign(new Error('Курс Stars должен быть числом от 1 до 10000 ★ за $1'), {
        statusCode: 400,
      });
    }
    upsert.run(SETTING_KEYS.XTR, String(val));
  }

  if (USDT !== undefined) {
    const val = Number(USDT);
    if (!Number.isFinite(val) || val < 0.1 || val > 100) {
      throw Object.assign(new Error('Курс USDT должен быть числом от 0.1 до 100 USDT за $1'), {
        statusCode: 400,
      });
    }
    upsert.run(SETTING_KEYS.USDT, String(val));
  }

  if (RUB !== undefined) {
    const val = Number(RUB);
    if (!Number.isFinite(val) || val < 1 || val > 10000) {
      throw Object.assign(new Error('Курс RUB должен быть числом от 1 до 10000 ₽ за $1'), {
        statusCode: 400,
      });
    }
    upsert.run(SETTING_KEYS.RUB, String(val));
  }

  return getFxRates(db);
}
