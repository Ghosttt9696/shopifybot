import fs from 'node:fs';
import path from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { config } from '../config.js';

let dbInstance = null;

export function getDb(customPath = null) {
  if (dbInstance && !customPath) {
    return dbInstance;
  }

  const targetPath = customPath || config.dbPath;
  if (targetPath !== ':memory:') {
    fs.mkdirSync(path.dirname(targetPath), { recursive: true });
  }

  const db = new DatabaseSync(targetPath);
  db.exec('PRAGMA journal_mode = WAL;');
  db.exec('PRAGMA foreign_keys = ON;');
  initSchema(db);

  if (!customPath) {
    dbInstance = db;
  }
  return db;
}

export function setDbForTests(db) {
  dbInstance = db;
}

export function closeDb() {
  if (dbInstance) {
    dbInstance.close();
    dbInstance = null;
  }
}

export function initSchema(db) {
  db.exec(`
    CREATE TABLE IF NOT EXISTS users (
      telegram_id INTEGER PRIMARY KEY,
      username TEXT DEFAULT '',
      first_name TEXT DEFAULT 'Гость',
      last_name TEXT DEFAULT '',
      demo_balance_usd REAL NOT NULL DEFAULT 250.0,
      referral_balance_usd REAL NOT NULL DEFAULT 0.0,
      referred_by INTEGER DEFAULT NULL,
      referral_count INTEGER NOT NULL DEFAULT 0,
      is_admin INTEGER NOT NULL DEFAULT 0,
      created_at TEXT NOT NULL DEFAULT (datetime('now')),
      updated_at TEXT NOT NULL DEFAULT (datetime('now'))
    );

    CREATE TABLE IF NOT EXISTS products (
      id TEXT PRIMARY KEY,
      title TEXT NOT NULL,
      subtitle TEXT NOT NULL,
      category TEXT NOT NULL CHECK (category IN ('topup', 'giftcard', 'subscription')),
      region TEXT NOT NULL,
      badge TEXT DEFAULT '',
      accent_color TEXT NOT NULL DEFAULT '#0066FF',
      image_url TEXT NOT NULL,
      delivery_type TEXT NOT NULL CHECK (delivery_type IN ('account_topup', 'redeem_code')),
      delivery_eta TEXT NOT NULL DEFAULT '1–3 мин',
      input_schema_json TEXT NOT NULL DEFAULT '[]',
      instructions TEXT NOT NULL DEFAULT '',
      markup_pct REAL NOT NULL DEFAULT 8.0,
      popularity INTEGER NOT NULL DEFAULT 50,
      is_active INTEGER NOT NULL DEFAULT 1
    );

    CREATE TABLE IF NOT EXISTS skus (
      id TEXT PRIMARY KEY,
      product_id TEXT NOT NULL REFERENCES products(id) ON DELETE CASCADE,
      label TEXT NOT NULL,
      face_value REAL NOT NULL,
      face_currency TEXT NOT NULL,
      wholesale_usd REAL NOT NULL,
      external_sku_id TEXT DEFAULT '',
      badge TEXT DEFAULT '',
      sort_order INTEGER NOT NULL DEFAULT 0
    );

    CREATE TABLE IF NOT EXISTS promo_codes (
      code TEXT PRIMARY KEY,
      discount_pct REAL NOT NULL,
      max_uses INTEGER NOT NULL DEFAULT 1000,
      used_count INTEGER NOT NULL DEFAULT 0,
      min_order_usd REAL NOT NULL DEFAULT 0,
      is_active INTEGER NOT NULL DEFAULT 1
    );

    CREATE TABLE IF NOT EXISTS orders (
      id TEXT PRIMARY KEY,
      user_id INTEGER NOT NULL REFERENCES users(telegram_id),
      product_id TEXT NOT NULL,
      sku_id TEXT NOT NULL,
      product_title TEXT NOT NULL,
      sku_label TEXT NOT NULL,
      delivery_type TEXT NOT NULL,
      target_payload_json TEXT NOT NULL DEFAULT '{}',
      payment_method TEXT NOT NULL,
      payment_currency TEXT NOT NULL,
      payment_amount REAL NOT NULL,
      wholesale_usd REAL NOT NULL,
      retail_usd REAL NOT NULL,
      discount_usd REAL NOT NULL DEFAULT 0,
      net_profit_usd REAL NOT NULL DEFAULT 0,
      promo_code TEXT DEFAULT NULL,
      status TEXT NOT NULL DEFAULT 'pending_payment',
      external_payment_id TEXT DEFAULT NULL,
      payment_url TEXT DEFAULT NULL,
      supplier_name TEXT DEFAULT NULL,
      supplier_tx_id TEXT DEFAULT NULL,
      delivery_result_json TEXT DEFAULT NULL,
      created_at TEXT NOT NULL DEFAULT (datetime('now')),
      updated_at TEXT NOT NULL DEFAULT (datetime('now'))
    );

    CREATE TABLE IF NOT EXISTS referral_ledger (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      referrer_id INTEGER NOT NULL,
      referred_user_id INTEGER NOT NULL,
      order_id TEXT NOT NULL UNIQUE,
      bonus_usd REAL NOT NULL,
      created_at TEXT NOT NULL DEFAULT (datetime('now'))
    );

    CREATE TABLE IF NOT EXISTS user_sessions (
      token_hash TEXT PRIMARY KEY,
      user_id INTEGER NOT NULL REFERENCES users(telegram_id) ON DELETE CASCADE,
      expires_at TEXT NOT NULL,
      created_at TEXT NOT NULL DEFAULT (datetime('now'))
    );

    CREATE TABLE IF NOT EXISTS wallet_transactions (
      id TEXT PRIMARY KEY,
      user_id INTEGER NOT NULL REFERENCES users(telegram_id) ON DELETE CASCADE,
      type TEXT NOT NULL CHECK (type IN ('topup', 'referral_bonus', 'referral_transfer', 'purchase', 'refund')),
      amount_usd REAL NOT NULL,
      payment_method TEXT DEFAULT NULL,
      payment_currency TEXT DEFAULT NULL,
      payment_amount REAL DEFAULT NULL,
      status TEXT NOT NULL DEFAULT 'pending',
      external_payment_id TEXT DEFAULT NULL,
      payment_url TEXT DEFAULT NULL,
      description TEXT NOT NULL DEFAULT '',
      created_at TEXT NOT NULL DEFAULT (datetime('now')),
      updated_at TEXT NOT NULL DEFAULT (datetime('now'))
    );

    CREATE TABLE IF NOT EXISTS app_settings (
      key TEXT PRIMARY KEY,
      value TEXT NOT NULL,
      updated_at TEXT NOT NULL DEFAULT (datetime('now'))
    );

    CREATE INDEX IF NOT EXISTS idx_skus_product ON skus(product_id, sort_order);
    CREATE INDEX IF NOT EXISTS idx_orders_user ON orders(user_id, created_at DESC);
    CREATE INDEX IF NOT EXISTS idx_orders_external_pay ON orders(external_payment_id);
    CREATE INDEX IF NOT EXISTS idx_sessions_user ON user_sessions(user_id);
    CREATE INDEX IF NOT EXISTS idx_sessions_expires ON user_sessions(expires_at);
    CREATE INDEX IF NOT EXISTS idx_wallet_tx_user ON wallet_transactions(user_id, created_at DESC);
  `);

  // Non-destructive migration if existing wallet_transactions CHECK lacks 'purchase'
  const walletTableSql = db
    .prepare("SELECT sql FROM sqlite_master WHERE type = 'table' AND name = 'wallet_transactions'")
    .get()?.sql;
  if (walletTableSql && !walletTableSql.includes("'purchase'")) {
    db.exec(`
      BEGIN;
      ALTER TABLE wallet_transactions RENAME TO wallet_transactions_old;
      CREATE TABLE wallet_transactions (
        id TEXT PRIMARY KEY,
        user_id INTEGER NOT NULL REFERENCES users(telegram_id) ON DELETE CASCADE,
        type TEXT NOT NULL CHECK (type IN ('topup', 'referral_bonus', 'referral_transfer', 'purchase', 'refund')),
        amount_usd REAL NOT NULL,
        payment_method TEXT DEFAULT NULL,
        payment_currency TEXT DEFAULT NULL,
        payment_amount REAL DEFAULT NULL,
        status TEXT NOT NULL DEFAULT 'pending',
        external_payment_id TEXT DEFAULT NULL,
        payment_url TEXT DEFAULT NULL,
        description TEXT NOT NULL DEFAULT '',
        created_at TEXT NOT NULL DEFAULT (datetime('now')),
        updated_at TEXT NOT NULL DEFAULT (datetime('now'))
      );
      INSERT INTO wallet_transactions SELECT * FROM wallet_transactions_old;
      DROP TABLE wallet_transactions_old;
      CREATE INDEX IF NOT EXISTS idx_wallet_tx_user ON wallet_transactions(user_id, created_at DESC);
      COMMIT;
    `);
  }

  // Non-destructive column migrations for existing databases
  const userCols = new Set(db.prepare('PRAGMA table_info(users)').all().map((c) => c.name));
  if (!userCols.has('email')) {
    db.exec('ALTER TABLE users ADD COLUMN email TEXT DEFAULT NULL;');
  }
  if (!userCols.has('password_hash')) {
    db.exec('ALTER TABLE users ADD COLUMN password_hash TEXT DEFAULT NULL;');
  }
  if (!userCols.has('auth_provider')) {
    db.exec("ALTER TABLE users ADD COLUMN auth_provider TEXT NOT NULL DEFAULT 'telegram';");
  }
  if (!userCols.has('telegram_linked')) {
    db.exec('ALTER TABLE users ADD COLUMN telegram_linked INTEGER NOT NULL DEFAULT 1;');
  }
  if (!userCols.has('balance_usd')) {
    db.exec('ALTER TABLE users ADD COLUMN balance_usd REAL NOT NULL DEFAULT 0.0;');
  }

  db.exec(`
    CREATE UNIQUE INDEX IF NOT EXISTS idx_users_email_unique
    ON users(LOWER(email))
    WHERE email IS NOT NULL AND email != '';
  `);
}

export function resolveReferrerId(db, startParam = '', selfId = null) {
  const match = String(startParam || '').match(/^ref_(\d+)$/);
  if (!match) return null;
  const candidateId = Number(match[1]);
  if (!Number.isFinite(candidateId) || candidateId === selfId) return null;
  const refUser = db.prepare('SELECT telegram_id FROM users WHERE telegram_id = ?').get(candidateId);
  return refUser ? candidateId : null;
}

export function upsertUser(db, tgUser, startParam = '') {
  const telegramId = Number(tgUser.id);
  const existing = db.prepare('SELECT * FROM users WHERE telegram_id = ?').get(telegramId);
  const isAdmin = config.telegram.adminIds.has(telegramId) ? 1 : 0;

  if (existing) {
    db.prepare(`
      UPDATE users
      SET username = ?, first_name = ?, last_name = ?, is_admin = MAX(is_admin, ?), telegram_linked = 1, updated_at = datetime('now')
      WHERE telegram_id = ?
    `).run(
      tgUser.username || existing.username || '',
      tgUser.first_name || existing.first_name || 'Гость',
      tgUser.last_name || existing.last_name || '',
      isAdmin,
      telegramId
    );
    return db.prepare('SELECT * FROM users WHERE telegram_id = ?').get(telegramId);
  }

  const referredBy = resolveReferrerId(db, startParam, telegramId);

  db.prepare(`
    INSERT INTO users (telegram_id, username, first_name, last_name, referred_by, is_admin, auth_provider, telegram_linked)
    VALUES (?, ?, ?, ?, ?, ?, 'telegram', 1)
  `).run(
    telegramId,
    tgUser.username || '',
    tgUser.first_name || 'Гость',
    tgUser.last_name || '',
    referredBy,
    isAdmin
  );

  if (referredBy) {
    db.prepare('UPDATE users SET referral_count = referral_count + 1 WHERE telegram_id = ?').run(referredBy);
  }

  return db.prepare('SELECT * FROM users WHERE telegram_id = ?').get(telegramId);
}
