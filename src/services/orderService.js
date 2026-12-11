import crypto from 'node:crypto';
import { config } from '../config.js';
import { getDb } from '../db/database.js';
import { calculateQuote, getPaymentAmountForMethod, round2 } from './pricing.js';
import { getActiveSupplier } from './suppliers/index.js';
import { telegramStarsPayment } from './payments/telegramStars.js';
import { cryptoBotPayment } from './payments/cryptoBot.js';

let orderNotificationHandler = null;

export function setOrderNotificationHandler(fn) {
  orderNotificationHandler = fn;
}

function generateOrderId() {
  const now = new Date();
  const ymd = `${now.getUTCFullYear()}${String(now.getUTCMonth() + 1).padStart(2, '0')}${String(
    now.getUTCDate()
  ).padStart(2, '0')}`;
  const suffix = crypto.randomBytes(3).toString('hex').toUpperCase();
  return `KP-${ymd}-${suffix}`;
}

export function hydrateProduct(db, productRow) {
  const skus = db
    .prepare('SELECT * FROM skus WHERE product_id = ? ORDER BY sort_order ASC, wholesale_usd ASC')
    .all(productRow.id);

  const hydratedSkus = skus.map((sku) => {
    const quote = calculateQuote({ sku, product: productRow });
    return {
      ...sku,
      retail_usd: quote.finalUsd,
      net_profit_usd: quote.netProfitUsd,
      prices: quote.prices,
    };
  });

  const minPrices = hydratedSkus.length
    ? hydratedSkus.reduce((acc, s) => (s.retail_usd < acc.retail_usd ? s : acc), hydratedSkus[0]).prices
    : null;

  return {
    ...productRow,
    input_schema: JSON.parse(productRow.input_schema_json || '[]'),
    min_prices: minPrices,
    skus: hydratedSkus,
  };
}

export function hydrateOrder(row) {
  if (!row) return null;
  return {
    ...row,
    target_payload: JSON.parse(row.target_payload_json || '{}'),
    delivery_result: row.delivery_result_json ? JSON.parse(row.delivery_result_json) : null,
  };
}

export function validateTargetPayload(inputSchema, targetPayload = {}) {
  const clean = {};
  for (const field of inputSchema) {
    const rawVal = targetPayload[field.name];
    const value = typeof rawVal === 'string' ? rawVal.trim() : '';

    if (field.required && !value) {
      throw Object.assign(new Error(`Заполните поле «${field.label}»`), { statusCode: 400 });
    }
    if (value && field.pattern) {
      const regex = new RegExp(field.pattern);
      if (!regex.test(value)) {
        throw Object.assign(new Error(`Некорректный формат поля «${field.label}»`), { statusCode: 400 });
      }
    }
    if (value && field.type === 'select' && Array.isArray(field.options) && !field.options.includes(value)) {
      throw Object.assign(new Error(`Выберите допустимое значение для «${field.label}»`), { statusCode: 400 });
    }
    if (value) {
      clean[field.name] = value;
    }
  }
  return clean;
}

export function validatePromoCode(db, code, retailUsd = 0) {
  if (!code) return null;
  const normalized = String(code).trim().toUpperCase();
  const promo = db.prepare('SELECT * FROM promo_codes WHERE code = ?').get(normalized);
  if (!promo || !promo.is_active) {
    throw Object.assign(new Error('Промокод не найден или неактивен'), { statusCode: 404 });
  }
  if (promo.used_count >= promo.max_uses) {
    throw Object.assign(new Error('Лимит активаций промокода исчерпан'), { statusCode: 400 });
  }
  if (retailUsd > 0 && retailUsd < promo.min_order_usd) {
    throw Object.assign(
      new Error(`Промокод действует при заказе от $${promo.min_order_usd.toFixed(2)}`),
      { statusCode: 400 }
    );
  }
  return promo;
}

export async function createOrder({
  user,
  productId,
  skuId,
  targetPayload,
  paymentMethod,
  promoCode = null,
}) {
  const db = getDb();

  const product = db.prepare('SELECT * FROM products WHERE id = ? AND is_active = 1').get(productId);
  if (!product) {
    throw Object.assign(new Error('Товар не найден'), { statusCode: 404 });
  }

  const sku = db.prepare('SELECT * FROM skus WHERE id = ? AND product_id = ?').get(skuId, productId);
  if (!sku) {
    throw Object.assign(new Error('Выбранный номинал не найден'), { statusCode: 404 });
  }

  const inputSchema = JSON.parse(product.input_schema_json || '[]');
  const validatedPayload = validateTargetPayload(inputSchema, targetPayload);

  const baseQuote = calculateQuote({ sku, product });
  const promo = promoCode ? validatePromoCode(db, promoCode, baseQuote.baseRetailUsd) : null;
  const quote = calculateQuote({ sku, product, promo });
  const paymentSpec = getPaymentAmountForMethod(quote, paymentMethod);

  if (paymentMethod === 'demo') {
    const freshUser = db.prepare('SELECT * FROM users WHERE telegram_id = ?').get(user.telegram_id);
    if (!freshUser || freshUser.demo_balance_usd < quote.finalUsd) {
      throw Object.assign(
        new Error('Недостаточно средств на демо-балансе. Пополните его в разделе «Профиль».'),
        { statusCode: 400 }
      );
    }
  }

  const orderId = generateOrderId();

  db.prepare(`
    INSERT INTO orders (
      id, user_id, product_id, sku_id, product_title, sku_label, delivery_type,
      target_payload_json, payment_method, payment_currency, payment_amount,
      wholesale_usd, retail_usd, discount_usd, net_profit_usd, promo_code, status
    ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'pending_payment')
  `).run(
    orderId,
    user.telegram_id,
    product.id,
    sku.id,
    product.title,
    sku.label,
    product.delivery_type,
    JSON.stringify(validatedPayload),
    paymentMethod,
    paymentSpec.currency,
    paymentSpec.amount,
    quote.wholesaleUsd,
    quote.finalUsd,
    quote.discountUsd,
    quote.netProfitUsd,
    quote.appliedPromo
  );

  let orderRow = db.prepare('SELECT * FROM orders WHERE id = ?').get(orderId);

  // Method 1: Instant Demo Wallet Payment
  if (paymentMethod === 'demo') {
    db.prepare(`
      UPDATE users
      SET demo_balance_usd = ROUND(demo_balance_usd - ?, 2), updated_at = datetime('now')
      WHERE telegram_id = ?
    `).run(quote.finalUsd, user.telegram_id);

    const deliveredOrder = await completePaymentAndFulfill(orderId, `demo_${orderId}`);
    return {
      order: deliveredOrder,
      payment: {
        method: 'demo',
        mode: 'instant',
        paid: true,
      },
    };
  }

  // Method 2: Telegram Stars (XTR)
  if (paymentMethod === 'stars') {
    const invoice = await telegramStarsPayment.createInvoice({
      order: orderRow,
      product,
      sku,
      starsAmount: paymentSpec.amount,
    });

    db.prepare(`
      UPDATE orders
      SET external_payment_id = ?, payment_url = ?, updated_at = datetime('now')
      WHERE id = ?
    `).run(invoice.externalPaymentId, invoice.invoiceUrl, orderId);

    orderRow = db.prepare('SELECT * FROM orders WHERE id = ?').get(orderId);
    return {
      order: hydrateOrder(orderRow),
      payment: {
        method: 'stars',
        ...invoice,
      },
    };
  }

  // Method 3: CryptoBot (USDT / TON)
  if (paymentMethod === 'cryptobot_usdt' || paymentMethod === 'cryptobot_ton') {
    const asset = paymentMethod === 'cryptobot_ton' ? 'TON' : 'USDT';
    const invoice = await cryptoBotPayment.createInvoice({
      order: orderRow,
      product,
      sku,
      asset,
      amount: paymentSpec.amount,
    });

    db.prepare(`
      UPDATE orders
      SET external_payment_id = ?, payment_url = ?, updated_at = datetime('now')
      WHERE id = ?
    `).run(invoice.externalPaymentId, invoice.invoiceUrl, orderId);

    orderRow = db.prepare('SELECT * FROM orders WHERE id = ?').get(orderId);
    return {
      order: hydrateOrder(orderRow),
      payment: {
        method: paymentMethod,
        ...invoice,
      },
    };
  }

  throw Object.assign(new Error('Неизвестный способ оплаты'), { statusCode: 400 });
}

/**
 * Idempotently transitions a pending order to paid -> fulfilling -> delivered,
 * runs the active supplier adapter, credits CPA referral bonus, and notifies via bot.
 */
export async function completePaymentAndFulfill(orderId, externalPaymentId = null) {
  const db = getDb();
  const order = db.prepare('SELECT * FROM orders WHERE id = ?').get(orderId);
  if (!order) {
    throw Object.assign(new Error(`Заказ ${orderId} не найден`), { statusCode: 404 });
  }

  // Idempotency guard
  if (order.status === 'delivered') {
    return hydrateOrder(order);
  }

  db.prepare(`
    UPDATE orders
    SET status = 'fulfilling',
        external_payment_id = COALESCE(?, external_payment_id),
        updated_at = datetime('now')
    WHERE id = ?
  `).run(externalPaymentId, orderId);

  if (order.promo_code) {
    db.prepare('UPDATE promo_codes SET used_count = used_count + 1 WHERE code = ?').run(order.promo_code);
  }

  const product = db.prepare('SELECT * FROM products WHERE id = ?').get(order.product_id);
  const sku = db.prepare('SELECT * FROM skus WHERE id = ?').get(order.sku_id);
  const targetPayload = JSON.parse(order.target_payload_json || '{}');
  const supplier = getActiveSupplier();

  try {
    const fulfillment = await supplier.fulfillOrder({
      order,
      product,
      sku,
      targetPayload,
    });

    db.prepare(`
      UPDATE orders
      SET status = 'delivered',
          supplier_name = ?,
          supplier_tx_id = ?,
          delivery_result_json = ?,
          updated_at = datetime('now')
      WHERE id = ?
    `).run(
      fulfillment.supplierName,
      fulfillment.supplierTxId,
      JSON.stringify(fulfillment.deliveryResult),
      orderId
    );

    // Credit CPA / referral bonus if the buyer was referred
    const buyer = db.prepare('SELECT * FROM users WHERE telegram_id = ?').get(order.user_id);
    if (buyer && buyer.referred_by) {
      const bonusUsd = round2(order.retail_usd * config.referralBonusRate);
      if (bonusUsd > 0) {
        const insertRef = db.prepare(`
          INSERT OR IGNORE INTO referral_ledger (referrer_id, referred_user_id, order_id, bonus_usd)
          VALUES (?, ?, ?, ?)
        `);
        const info = insertRef.run(buyer.referred_by, buyer.telegram_id, orderId, bonusUsd);
        if (info.changes > 0) {
          db.prepare(`
            UPDATE users
            SET referral_balance_usd = ROUND(referral_balance_usd + ?, 2),
                demo_balance_usd = ROUND(demo_balance_usd + ?, 2),
                updated_at = datetime('now')
            WHERE telegram_id = ?
          `).run(bonusUsd, bonusUsd, buyer.referred_by);
        }
      }
    }

    const finalOrder = hydrateOrder(db.prepare('SELECT * FROM orders WHERE id = ?').get(orderId));

    if (orderNotificationHandler) {
      Promise.resolve(orderNotificationHandler(finalOrder)).catch((err) => {
        console.error('[OrderNotification] Failed:', err.message);
      });
    }

    return finalOrder;
  } catch (err) {
    db.prepare(`
      UPDATE orders
      SET status = 'failed',
          delivery_result_json = ?,
          updated_at = datetime('now')
      WHERE id = ?
    `).run(JSON.stringify({ error: err.message }), orderId);
    throw err;
  }
}
