import express from 'express';
import { config } from '../config.js';
import { getDb } from '../db/database.js';
import {
  telegramAuthMiddleware,
  requireAuthMiddleware,
  requireAdminMiddleware,
  extractSessionToken,
} from '../middleware/telegramAuth.js';
import {
  registerWebUser,
  authenticateWebUser,
  createSession,
  deleteSession,
  setSessionCookie,
  clearSessionCookie,
} from '../services/authService.js';
import { calculateQuote, round2 } from '../services/pricing.js';
import {
  createOrder,
  completePaymentAndFulfill,
  hydrateOrder,
  hydrateProduct,
  validatePromoCode,
} from '../services/orderService.js';
import {
  getWalletSummary,
  createBalanceTopup,
  completeBalanceTopup,
  transferReferralToBalance,
} from '../services/walletService.js';
import { telegramStarsPayment } from '../services/payments/telegramStars.js';
import { usdtGatewayPayment } from '../services/payments/usdtGateway.js';
import { cryptoBotPayment } from '../services/payments/cryptoBot.js';
import { getActiveSupplier } from '../services/suppliers/index.js';

export const apiRouter = express.Router();

apiRouter.use(telegramAuthMiddleware);

function serializeUser(db, user) {
  if (!user) return null;
  const referralEarnings = db
    .prepare('SELECT COALESCE(SUM(bonus_usd), 0) AS total FROM referral_ledger WHERE referrer_id = ?')
    .get(user.telegram_id);

  const referralLink = user.telegram_linked
    ? `https://t.me/${config.telegram.botUsername}?startapp=ref_${user.telegram_id}`
    : `${config.webappUrl.replace(/\/$/, '')}/?startapp=ref_${user.telegram_id}`;

  return {
    telegram_id: user.telegram_id,
    email: user.email || '',
    username: user.username || '',
    first_name: user.first_name || 'Пользователь',
    last_name: user.last_name || '',
    auth_provider: user.auth_provider || (user.telegram_linked ? 'telegram' : 'web'),
    telegram_linked: Boolean(user.telegram_linked),
    balance_usd: round2(user.balance_usd || 0),
    referral_balance_usd: round2(user.referral_balance_usd || 0),
    referral_count: user.referral_count || 0,
    referral_earnings_usd: round2(referralEarnings?.total || 0),
    is_admin: Boolean(user.is_admin),
    referral_link: referralLink,
  };
}

/**
 * Web personal account registration (Email + Password).
 */
apiRouter.post('/auth/register', (req, res) => {
  try {
    const db = getDb();
    const { email, password, firstName } = req.body || {};
    const startParam = req.headers['x-start-param'] || req.query.startapp || req.body?.startParam || '';

    const user = registerWebUser(db, {
      email,
      password,
      firstName,
      startParam: String(startParam),
    });

    const session = createSession(db, user.telegram_id);
    setSessionCookie(res, session.token);

    res.status(201).json({
      authenticated: true,
      authMode: 'web',
      user: serializeUser(db, user),
    });
  } catch (err) {
    res.status(err.statusCode || 500).json({ error: err.message });
  }
});

/**
 * Web personal account login (Email + Password).
 */
apiRouter.post('/auth/login', (req, res) => {
  try {
    const db = getDb();
    const { email, password } = req.body || {};
    const user = authenticateWebUser(db, { email, password });

    const session = createSession(db, user.telegram_id);
    setSessionCookie(res, session.token);

    res.json({
      authenticated: true,
      authMode: 'web',
      user: serializeUser(db, user),
    });
  } catch (err) {
    res.status(err.statusCode || 500).json({ error: err.message });
  }
});

/**
 * Logout current web session.
 */
apiRouter.post('/auth/logout', (req, res) => {
  const db = getDb();
  const token = req.sessionToken || extractSessionToken(req);
  if (token) {
    deleteSession(db, token);
  }
  clearSessionCookie(res);
  res.json({ ok: true });
});

/**
 * Current session user info.
 */
apiRouter.get('/auth/me', (req, res) => {
  const db = getDb();
  res.json({
    authenticated: Boolean(req.user),
    authMode: req.authMode,
    user: serializeUser(db, req.user),
  });
});

/**
 * Initial payload for Mini App / Web startup: user profile (if signed in), catalog, FX rates, payment gateway status.
 */
apiRouter.get('/bootstrap', (req, res) => {
  const db = getDb();
  const productRows = db
    .prepare('SELECT * FROM products WHERE is_active = 1 ORDER BY popularity DESC, title ASC')
    .all();

  const products = productRows.map((p) => hydrateProduct(db, p));
  const recentOrders = req.user
    ? db
        .prepare('SELECT * FROM orders WHERE user_id = ? ORDER BY created_at DESC LIMIT 20')
        .all(req.user.telegram_id)
        .map(hydrateOrder)
    : [];

  const walletTransactions = req.user ? getWalletSummary(db, req.user.telegram_id).transactions : [];

  res.json({
    authenticated: Boolean(req.user),
    authMode: req.authMode,
    user: serializeUser(db, req.user),
    meta: {
      fx: config.fx,
      referralBonusPct: Math.round(config.referralBonusRate * 100),
      supplierName: getActiveSupplier().name,
      gateways: {
        stars: { enabled: true, live: telegramStarsPayment.isLiveConfigured() },
        usdt: {
          enabled: true,
          live: usdtGatewayPayment.isLiveConfigured(),
          provider: usdtGatewayPayment.getProvider(),
          providerLabel: usdtGatewayPayment.getProviderLabel(),
          network: usdtGatewayPayment.getNetwork(),
        },
        cryptobot: {
          enabled: true,
          live: cryptoBotPayment.isLiveConfigured(),
          acceptedAssets: config.cryptoBot.acceptedAssets,
        },
        balance: { enabled: true, live: true },
      },
    },
    products,
    orders: recentOrders,
    walletTransactions,
  });
});

/**
 * Live catalog fetch with optional category/region/search filters.
 */
apiRouter.get('/products', (req, res) => {
  const db = getDb();
  const { category, region, q } = req.query;
  let sql = 'SELECT * FROM products WHERE is_active = 1';
  const params = [];

  if (category && category !== 'all') {
    sql += ' AND category = ?';
    params.push(String(category));
  }
  if (region && region !== 'all') {
    sql += ' AND region = ?';
    params.push(String(region));
  }
  if (q && String(q).trim()) {
    sql += ' AND (LOWER(title) LIKE ? OR LOWER(subtitle) LIKE ?)';
    const term = `%${String(q).trim().toLowerCase()}%`;
    params.push(term, term);
  }

  sql += ' ORDER BY popularity DESC, title ASC';
  const rows = db.prepare(sql).all(...params);
  res.json({ products: rows.map((p) => hydrateProduct(db, p)) });
});

/**
 * Quote calculator + promo code validator (supports GET and POST).
 */
function handleQuote(req, res) {
  try {
    const db = getDb();
    const source = req.method === 'GET' ? req.query || {} : req.body || {};
    const { productId, skuId, promoCode } = source;
    const product = db.prepare('SELECT * FROM products WHERE id = ? AND is_active = 1').get(productId);
    if (!product) {
      return res.status(404).json({ error: 'Товар не найден' });
    }
    const sku = db.prepare('SELECT * FROM skus WHERE id = ? AND product_id = ?').get(skuId, productId);
    if (!sku) {
      return res.status(404).json({ error: 'Номинал не найден' });
    }

    const baseQuote = calculateQuote({ sku, product });
    let promo = null;
    let promoError = null;
    if (promoCode && String(promoCode).trim()) {
      try {
        promo = validatePromoCode(db, promoCode, baseQuote.baseRetailUsd);
      } catch (err) {
        promoError = err.message;
      }
    }

    const quote = calculateQuote({ sku, product, promo });
    res.json({ quote, promoError });
  } catch (err) {
    res.status(err.statusCode || 500).json({ error: err.message });
  }
}

apiRouter.get('/quote', handleQuote);
apiRouter.post('/quote', handleQuote);

/**
 * Create a new order and initiate payment (Telegram Stars / USDT Gateway / CryptoBot).
 */
apiRouter.post('/orders', requireAuthMiddleware, async (req, res) => {
  try {
    const { productId, skuId, targetPayload, paymentMethod, promoCode } = req.body || {};
    const result = await createOrder({
      user: req.user,
      productId,
      skuId,
      targetPayload,
      paymentMethod: paymentMethod || 'stars',
      promoCode: promoCode || null,
    });

    res.status(201).json(result);
  } catch (err) {
    res.status(err.statusCode || 500).json({ error: err.message });
  }
});

/**
 * Sandbox payment completion endpoint (only allowed for sandbox invoices when live gateway token is absent).
 */
apiRouter.post('/orders/:orderId/simulate-pay', requireAuthMiddleware, async (req, res) => {
  try {
    const db = getDb();
    const order = db
      .prepare('SELECT * FROM orders WHERE id = ? AND user_id = ?')
      .get(req.params.orderId, req.user.telegram_id);

    if (!order) {
      return res.status(404).json({ error: 'Заказ не найден' });
    }

    const extId = String(order.external_payment_id || '');
    const isSandboxInvoice =
      extId.startsWith('stars_sim_') ||
      extId.startsWith('usdt_sim_') ||
      extId.startsWith('cb_sim_');

    if (!isSandboxInvoice) {
      return res.status(403).json({
        error: 'Симуляция доступна только для тестовых инвойсов без подключённого боевого токена.',
      });
    }

    const deliveredOrder = await completePaymentAndFulfill(order.id, order.external_payment_id);
    res.json({ order: deliveredOrder });
  } catch (err) {
    res.status(err.statusCode || 500).json({ error: err.message });
  }
});

/**
 * List current user's orders.
 */
apiRouter.get('/orders', requireAuthMiddleware, (req, res) => {
  const db = getDb();
  const rows = db
    .prepare('SELECT * FROM orders WHERE user_id = ? ORDER BY created_at DESC LIMIT 50')
    .all(req.user.telegram_id);
  res.json({ orders: rows.map(hydrateOrder) });
});

/**
 * Get single order by ID (owned by user or admin).
 */
apiRouter.get('/orders/:orderId', requireAuthMiddleware, (req, res) => {
  const db = getDb();
  const order = db.prepare('SELECT * FROM orders WHERE id = ?').get(req.params.orderId);
  if (!order) {
    return res.status(404).json({ error: 'Заказ не найден' });
  }
  if (order.user_id !== req.user.telegram_id && !req.user.is_admin) {
    return res.status(403).json({ error: 'Нет доступа к этому заказу' });
  }
  res.json({ order: hydrateOrder(order) });
});

/**
 * Wallet: Personal balance summary and transaction history.
 */
apiRouter.get('/wallet', requireAuthMiddleware, (req, res) => {
  const db = getDb();
  res.json(getWalletSummary(db, req.user.telegram_id));
});

/**
 * Wallet: Initiate balance top-up via Telegram Stars, USDT Gateway, or CryptoBot.
 */
apiRouter.post('/wallet/topup', requireAuthMiddleware, async (req, res) => {
  try {
    const { amountUsd, paymentMethod } = req.body || {};
    const result = await createBalanceTopup({
      user: req.user,
      amountUsd,
      paymentMethod: paymentMethod || 'stars',
    });
    res.status(201).json(result);
  } catch (err) {
    res.status(err.statusCode || 500).json({ error: err.message });
  }
});

/**
 * Wallet: Complete sandbox top-up invoice when live gateway keys are not configured.
 */
apiRouter.post('/wallet/topup/:txId/simulate-pay', requireAuthMiddleware, (req, res) => {
  try {
    const db = getDb();
    const tx = db
      .prepare('SELECT * FROM wallet_transactions WHERE id = ? AND user_id = ?')
      .get(req.params.txId, req.user.telegram_id);

    if (!tx) {
      return res.status(404).json({ error: 'Операция пополнения не найдена' });
    }

    const extId = String(tx.external_payment_id || '');
    const isSandboxInvoice =
      extId.startsWith('stars_sim_') ||
      extId.startsWith('usdt_sim_') ||
      extId.startsWith('cb_sim_');

    if (!isSandboxInvoice) {
      return res.status(403).json({
        error: 'Симуляция доступна только для тестовых счетов без боевого токена.',
      });
    }

    const result = completeBalanceTopup(tx.id, tx.external_payment_id);
    res.json(result);
  } catch (err) {
    res.status(err.statusCode || 500).json({ error: err.message });
  }
});

/**
 * Wallet: Move accumulated CPA referral bonuses into main balance.
 */
apiRouter.post('/wallet/transfer-referral', requireAuthMiddleware, (req, res) => {
  try {
    const db = getDb();
    const result = transferReferralToBalance(db, req.user.telegram_id);
    res.json(result);
  } catch (err) {
    res.status(err.statusCode || 500).json({ error: err.message });
  }
});

/**
 * Admin: Storefront analytics (GMV, net profit, conversion, margin settings).
 */
apiRouter.get('/admin/stats', requireAdminMiddleware, (req, res) => {
  const db = getDb();
  const totals = db
    .prepare(`
      SELECT
        COUNT(*) AS total_orders,
        SUM(CASE WHEN status = 'delivered' THEN 1 ELSE 0 END) AS delivered_orders,
        COALESCE(SUM(CASE WHEN status = 'delivered' THEN retail_usd ELSE 0 END), 0) AS gmv_usd,
        COALESCE(SUM(CASE WHEN status = 'delivered' THEN wholesale_usd ELSE 0 END), 0) AS cogs_usd,
        COALESCE(SUM(CASE WHEN status = 'delivered' THEN net_profit_usd ELSE 0 END), 0) AS net_profit_usd
      FROM orders
    `)
    .get();

  const usersCount = db.prepare('SELECT COUNT(*) AS cnt FROM users').get().cnt;
  const referralPaid = db.prepare('SELECT COALESCE(SUM(bonus_usd), 0) AS total FROM referral_ledger').get().total;
  const products = db
    .prepare('SELECT id, title, category, region, markup_pct, is_active FROM products ORDER BY popularity DESC')
    .all();

  const recentOrders = db
    .prepare(`
      SELECT o.*, u.username, u.first_name
      FROM orders o
      LEFT JOIN users u ON u.telegram_id = o.user_id
      ORDER BY o.created_at DESC
      LIMIT 15
    `)
    .all()
    .map(hydrateOrder);

  res.json({
    metrics: {
      total_orders: totals.total_orders || 0,
      delivered_orders: totals.delivered_orders || 0,
      gmv_usd: round2(totals.gmv_usd || 0),
      cogs_usd: round2(totals.cogs_usd || 0),
      net_profit_usd: round2(totals.net_profit_usd || 0),
      referral_paid_usd: round2(referralPaid || 0),
      avg_margin_pct:
        totals.gmv_usd > 0 ? round2(((totals.net_profit_usd || 0) / totals.gmv_usd) * 100) : 0,
      users_count: usersCount,
    },
    products,
    recentOrders,
  });
});

/**
 * Admin: Live markup % editor per product — instantly recalculates storefront prices.
 */
apiRouter.patch('/admin/products/:productId/markup', requireAdminMiddleware, (req, res) => {
  const db = getDb();
  const markupPct = Number(req.body?.markup_pct);
  if (!Number.isFinite(markupPct) || markupPct < 0 || markupPct > 100) {
    return res.status(400).json({ error: 'Наценка должна быть числом от 0 до 100%' });
  }

  const info = db
    .prepare('UPDATE products SET markup_pct = ? WHERE id = ?')
    .run(round2(markupPct), req.params.productId);

  if (info.changes === 0) {
    return res.status(404).json({ error: 'Товар не найден' });
  }

  const updated = db.prepare('SELECT * FROM products WHERE id = ?').get(req.params.productId);
  res.json({ product: hydrateProduct(db, updated) });
});
