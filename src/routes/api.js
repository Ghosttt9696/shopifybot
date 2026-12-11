import express from 'express';
import { config } from '../config.js';
import { getDb } from '../db/database.js';
import { telegramAuthMiddleware, requireAdminMiddleware } from '../middleware/telegramAuth.js';
import { calculateQuote, round2 } from '../services/pricing.js';
import {
  createOrder,
  completePaymentAndFulfill,
  hydrateOrder,
  hydrateProduct,
  validatePromoCode,
} from '../services/orderService.js';
import { telegramStarsPayment } from '../services/payments/telegramStars.js';
import { cryptoBotPayment } from '../services/payments/cryptoBot.js';
import { getActiveSupplier } from '../services/suppliers/index.js';

export const apiRouter = express.Router();

apiRouter.use(telegramAuthMiddleware);

/**
 * Initial payload for Mini App startup: user profile, catalog, FX rates, payment gateway status.
 */
apiRouter.get('/bootstrap', (req, res) => {
  const db = getDb();
  const productRows = db
    .prepare('SELECT * FROM products WHERE is_active = 1 ORDER BY popularity DESC, title ASC')
    .all();

  const products = productRows.map((p) => hydrateProduct(db, p));
  const recentOrders = db
    .prepare('SELECT * FROM orders WHERE user_id = ? ORDER BY created_at DESC LIMIT 20')
    .all(req.user.telegram_id)
    .map(hydrateOrder);

  const referralEarnings = db
    .prepare('SELECT COALESCE(SUM(bonus_usd), 0) AS total FROM referral_ledger WHERE referrer_id = ?')
    .get(req.user.telegram_id);

  res.json({
    authMode: req.authMode,
    user: {
      telegram_id: req.user.telegram_id,
      username: req.user.username,
      first_name: req.user.first_name,
      last_name: req.user.last_name,
      demo_balance_usd: req.user.demo_balance_usd,
      referral_balance_usd: req.user.referral_balance_usd,
      referral_count: req.user.referral_count,
      referral_earnings_usd: round2(referralEarnings?.total || 0),
      is_admin: Boolean(req.user.is_admin),
      referral_link: `https://t.me/${config.telegram.botUsername}?startapp=ref_${req.user.telegram_id}`,
    },
    meta: {
      fx: config.fx,
      referralBonusPct: Math.round(config.referralBonusRate * 100),
      supplierName: getActiveSupplier().name,
      gateways: {
        demo: { enabled: true, live: true },
        stars: { enabled: true, live: telegramStarsPayment.isLiveConfigured() },
        cryptobot: { enabled: true, live: cryptoBotPayment.isLiveConfigured() },
      },
    },
    products,
    orders: recentOrders,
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
 * Quote calculator + promo code validator.
 */
apiRouter.post('/quote', (req, res) => {
  try {
    const db = getDb();
    const { productId, skuId, promoCode } = req.body || {};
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
});

/**
 * Create a new order and initiate payment (Demo Wallet / Telegram Stars / CryptoBot).
 */
apiRouter.post('/orders', async (req, res) => {
  try {
    const { productId, skuId, targetPayload, paymentMethod, promoCode } = req.body || {};
    const result = await createOrder({
      user: req.user,
      productId,
      skuId,
      targetPayload,
      paymentMethod: paymentMethod || 'demo',
      promoCode: promoCode || null,
    });

    const db = getDb();
    const updatedUser = db.prepare('SELECT demo_balance_usd, referral_balance_usd FROM users WHERE telegram_id = ?').get(req.user.telegram_id);

    res.status(201).json({
      ...result,
      wallet: updatedUser,
    });
  } catch (err) {
    res.status(err.statusCode || 500).json({ error: err.message });
  }
});

/**
 * Sandbox payment completion endpoint (only allowed for sandbox invoices when live gateway token is absent).
 */
apiRouter.post('/orders/:orderId/simulate-pay', async (req, res) => {
  try {
    const db = getDb();
    const order = db
      .prepare('SELECT * FROM orders WHERE id = ? AND user_id = ?')
      .get(req.params.orderId, req.user.telegram_id);

    if (!order) {
      return res.status(404).json({ error: 'Заказ не найден' });
    }

    const isSandboxInvoice =
      String(order.external_payment_id || '').startsWith('stars_sim_') ||
      String(order.external_payment_id || '').startsWith('cb_sim_');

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
apiRouter.get('/orders', (req, res) => {
  const db = getDb();
  const rows = db
    .prepare('SELECT * FROM orders WHERE user_id = ? ORDER BY created_at DESC LIMIT 50')
    .all(req.user.telegram_id);
  res.json({ orders: rows.map(hydrateOrder) });
});

/**
 * Get single order by ID (owned by user or admin).
 */
apiRouter.get('/orders/:orderId', (req, res) => {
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
 * Refill sandbox demo wallet balance for testing.
 */
apiRouter.post('/wallet/demo-topup', (req, res) => {
  const db = getDb();
  const amount = Math.min(500, Math.max(10, Number(req.body?.amount || 100)));
  db.prepare(`
    UPDATE users
    SET demo_balance_usd = ROUND(demo_balance_usd + ?, 2), updated_at = datetime('now')
    WHERE telegram_id = ?
  `).run(amount, req.user.telegram_id);

  const user = db.prepare('SELECT demo_balance_usd FROM users WHERE telegram_id = ?').get(req.user.telegram_id);
  res.json({ demo_balance_usd: user.demo_balance_usd });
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
