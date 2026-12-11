import 'dotenv/config';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const ROOT_DIR = path.resolve(__dirname, '..');

function parseAdminIds(raw) {
  return new Set(
    String(raw || '1000001')
      .split(',')
      .map((s) => s.trim())
      .filter(Boolean)
      .map((s) => Number(s))
      .filter((n) => Number.isFinite(n))
  );
}

export const config = {
  rootDir: ROOT_DIR,
  port: Number(process.env.PORT || 3000),
  nodeEnv: process.env.NODE_ENV || 'development',
  dbPath: path.resolve(ROOT_DIR, process.env.DATABASE_PATH || './data/kamilpay.sqlite'),
  webappUrl: process.env.WEBAPP_URL || `http://localhost:${process.env.PORT || 3000}`,

  telegram: {
    botToken: (process.env.BOT_TOKEN || '').trim(),
    botUsername: (process.env.BOT_USERNAME || 'kamilpay_demo_bot').replace(/^@/, ''),
    adminIds: parseAdminIds(process.env.ADMIN_IDS),
    allowDemoAuth: process.env.ALLOW_DEMO_AUTH !== 'false',
  },

  cryptoBot: {
    token: (process.env.CRYPTOBOT_TOKEN || '').trim(),
    apiUrl: (process.env.CRYPTOBOT_API_URL || 'https://testnet-pay.crypt.bot/api').replace(/\/$/, ''),
  },

  supplier: {
    mode: (process.env.SUPPLIER_MODE || 'mock').toLowerCase(),
    reloadlyClientId: (process.env.RELOADLY_CLIENT_ID || '').trim(),
    reloadlyClientSecret: (process.env.RELOADLY_CLIENT_SECRET || '').trim(),
    reloadlySandbox: process.env.RELOADLY_SANDBOX !== 'false',
  },

  fx: {
    // 1 USD in target units
    USD: 1,
    RUB: Number(process.env.FX_USD_RUB || 96.5),
    XTR: Number(process.env.FX_USD_XTR || 52),
    USDT: 1,
    TON: Number(process.env.FX_USD_TON || 0.185),
  },

  referralBonusRate: Number(process.env.REFERRAL_BONUS_RATE || 0.03),
};
