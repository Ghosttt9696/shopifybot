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

function parseAdminEmails(raw) {
  return new Set(
    String(raw || '')
      .split(',')
      .map((s) => s.trim().toLowerCase())
      .filter(Boolean)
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

  auth: {
    adminEmails: parseAdminEmails(process.env.ADMIN_EMAILS),
    sessionTtlDays: Number(process.env.SESSION_TTL_DAYS || 30),
    cookieName: 'kamilpay_session',
  },

  cryptoBot: {
    token: (process.env.CRYPTOBOT_TOKEN || '').trim(),
    apiUrl: (process.env.CRYPTOBOT_API_URL || 'https://testnet-pay.crypt.bot/api').replace(/\/$/, ''),
    acceptedAssets: (process.env.CRYPTOBOT_ACCEPTED_ASSETS || 'USDT,TON,BTC,ETH,LTC,BNB,TRX,USDC').trim(),
  },

  usdtGateway: {
    provider: (process.env.USDT_GATEWAY_PROVIDER || 'heleket').trim().toLowerCase(),
    merchantId: (process.env.USDT_GATEWAY_MERCHANT_ID || '').trim(),
    apiKey: (process.env.USDT_GATEWAY_API_KEY || '').trim(),
    ipnSecret: (process.env.USDT_GATEWAY_IPN_SECRET || '').trim(),
    apiUrl: (process.env.USDT_GATEWAY_API_URL || '').trim().replace(/\/$/, ''),
    network: (process.env.USDT_NETWORK || 'TRC20').trim().toUpperCase(),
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
  },

  referralBonusRate: Number(process.env.REFERRAL_BONUS_RATE || 0.03),
};
