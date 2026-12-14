import crypto from 'node:crypto';
import { getDb } from '../db/database.js';
import { round2 } from './pricing.js';
import { getFxRates } from './settingsService.js';
import { telegramStarsPayment } from './payments/telegramStars.js';
import { usdtGatewayPayment } from './payments/usdtGateway.js';
import { cryptoBotPayment } from './payments/cryptoBot.js';

function generateTxId(prefix = 'TOP') {
  const now = new Date();
  const ymd = `${now.getUTCFullYear()}${String(now.getUTCMonth() + 1).padStart(2, '0')}${String(
    now.getUTCDate()
  ).padStart(2, '0')}`;
  const suffix = crypto.randomBytes(3).toString('hex').toUpperCase();
  return `${prefix}-${ymd}-${suffix}`;
}

export function getWalletSummary(db, userId) {
  const user = db
    .prepare('SELECT balance_usd, referral_balance_usd FROM users WHERE telegram_id = ?')
    .get(userId);
  const transactions = db
    .prepare('SELECT * FROM wallet_transactions WHERE user_id = ? ORDER BY created_at DESC LIMIT 30')
    .all(userId);

  return {
    balance_usd: round2(user?.balance_usd || 0),
    referral_balance_usd: round2(user?.referral_balance_usd || 0),
    transactions,
  };
}

/**
 * Calculates exact payment amount (XTR / USDT / USD) and USD balance credit
 * using the owner's live exchange rates from `app_settings`.
 */
export function calculateTopupQuote({ paymentMethod, payAmount = null, starsAmount = null, amountUsd = null }, fx = getFxRates()) {
  if (!['stars', 'usdt', 'cryptobot'].includes(paymentMethod)) {
    throw Object.assign(
      new Error('Пополнение баланса доступно через Telegram Stars, USDT или CryptoBot.'),
      { statusCode: 400 }
    );
  }

  if (paymentMethod === 'stars') {
    let stars;
    const rawStars = starsAmount ?? payAmount;
    if (rawStars !== null && rawStars !== undefined && rawStars !== '') {
      stars = Math.round(Number(rawStars));
    } else if (amountUsd !== null && amountUsd !== undefined && amountUsd !== '') {
      const targetUsd = Number(amountUsd);
      if (!Number.isFinite(targetUsd) || targetUsd <= 0) {
        throw Object.assign(new Error('Укажите корректную сумму пополнения'), { statusCode: 400 });
      }
      stars = Math.max(1, Math.ceil(targetUsd * fx.XTR));
    } else {
      throw Object.assign(new Error('Укажите количество Telegram Stars'), { statusCode: 400 });
    }

    if (!Number.isFinite(stars) || stars < 1 || stars > 100000) {
      throw Object.assign(new Error('Количество Stars должно быть от 1 до 100 000 ★'), { statusCode: 400 });
    }

    const creditUsd = round2(stars / fx.XTR);
    if (creditUsd < 0.01) {
      throw Object.assign(new Error('Слишком малое количество Stars для конвертации в $'), { statusCode: 400 });
    }

    return {
      paymentMethod: 'stars',
      paymentCurrency: 'XTR',
      paymentAmount: stars,
      creditUsd,
      rateApplied: fx.XTR,
      description: `Пополнение: ${stars} ★ → +$${creditUsd.toFixed(2)} (курс ${fx.XTR} ★/$)`,
    };
  }

  if (paymentMethod === 'usdt') {
    let usdtAmount;
    let creditUsd;
    if (payAmount !== null && payAmount !== undefined && payAmount !== '') {
      usdtAmount = round2(Number(payAmount));
      if (!Number.isFinite(usdtAmount) || usdtAmount < 1 || usdtAmount > 5000) {
        throw Object.assign(new Error('Сумма пополнения в USDT должна быть от 1 до 5000 USDT'), { statusCode: 400 });
      }
      creditUsd = round2(usdtAmount / fx.USDT);
    } else {
      creditUsd = round2(Number(amountUsd));
      if (!Number.isFinite(creditUsd) || creditUsd < 1 || creditUsd > 5000) {
        throw Object.assign(new Error('Сумма пополнения должна быть от $1 до $5000'), { statusCode: 400 });
      }
      usdtAmount = round2(creditUsd * fx.USDT);
    }

    return {
      paymentMethod: 'usdt',
      paymentCurrency: 'USDT',
      paymentAmount: usdtAmount,
      creditUsd,
      rateApplied: fx.USDT,
      description: `Пополнение: ${usdtAmount.toFixed(2)} USDT → +$${creditUsd.toFixed(2)}`,
    };
  }

  // CryptoBot (USD fiat invoice -> multi-crypto inside @CryptoBot)
  const rawUsd = payAmount !== null && payAmount !== undefined && payAmount !== '' ? payAmount : amountUsd;
  const creditUsd = round2(Number(rawUsd));
  if (!Number.isFinite(creditUsd) || creditUsd < 1 || creditUsd > 5000) {
    throw Object.assign(new Error('Сумма пополнения через CryptoBot должна быть от $1 до $5000'), { statusCode: 400 });
  }

  return {
    paymentMethod: 'cryptobot',
    paymentCurrency: 'USD',
    paymentAmount: creditUsd,
    creditUsd,
    rateApplied: 1,
    description: `Пополнение через CryptoBot: +$${creditUsd.toFixed(2)}`,
  };
}

export async function createBalanceTopup({
  user,
  paymentMethod,
  payAmount = null,
  starsAmount = null,
  amountUsd = null,
}) {
  const db = getDb();
  const fx = getFxRates(db);
  const spec = calculateTopupQuote({ paymentMethod, payAmount, starsAmount, amountUsd }, fx);
  const txId = generateTxId('TOP');

  db.prepare(`
    INSERT INTO wallet_transactions (
      id, user_id, type, amount_usd, payment_method, payment_currency, payment_amount, status, description
    ) VALUES (?, ?, 'topup', ?, ?, ?, ?, 'pending', ?)
  `).run(
    txId,
    user.telegram_id,
    spec.creditUsd,
    spec.paymentMethod,
    spec.paymentCurrency,
    spec.paymentAmount,
    spec.description
  );

  const syntheticOrder = { id: txId, user_id: user.telegram_id };
  const product = { title: 'Баланс KämilPay' };
  const sku = { label: `+$${spec.creditUsd.toFixed(2)}` };

  let invoice;
  if (spec.paymentMethod === 'stars') {
    invoice = await telegramStarsPayment.createInvoice({
      order: syntheticOrder,
      product,
      sku,
      starsAmount: spec.paymentAmount,
    });
  } else if (spec.paymentMethod === 'usdt') {
    invoice = await usdtGatewayPayment.createInvoice({
      order: syntheticOrder,
      product,
      sku,
      amount: spec.paymentAmount,
    });
  } else {
    invoice = await cryptoBotPayment.createInvoice({
      order: syntheticOrder,
      product,
      sku,
      amount: spec.paymentAmount,
    });
  }

  db.prepare(`
    UPDATE wallet_transactions
    SET external_payment_id = ?, payment_url = ?, updated_at = datetime('now')
    WHERE id = ?
  `).run(invoice.externalPaymentId, invoice.invoiceUrl, txId);

  const transaction = db.prepare('SELECT * FROM wallet_transactions WHERE id = ?').get(txId);
  return {
    transaction,
    conversion: {
      creditUsd: spec.creditUsd,
      paymentAmount: spec.paymentAmount,
      paymentCurrency: spec.paymentCurrency,
      rateApplied: spec.rateApplied,
    },
    payment: {
      method: spec.paymentMethod,
      ...invoice,
    },
  };
}

export function completeBalanceTopup(txId, externalPaymentId = null) {
  const db = getDb();
  const tx = db.prepare('SELECT * FROM wallet_transactions WHERE id = ?').get(txId);
  if (!tx) {
    throw Object.assign(new Error(`Операция ${txId} не найдена`), { statusCode: 404 });
  }

  if (tx.status === 'completed') {
    const user = db.prepare('SELECT balance_usd, referral_balance_usd FROM users WHERE telegram_id = ?').get(tx.user_id);
    return {
      transaction: tx,
      balance_usd: round2(user?.balance_usd || 0),
      referral_balance_usd: round2(user?.referral_balance_usd || 0),
    };
  }

  db.prepare(`
    UPDATE wallet_transactions
    SET status = 'completed',
        external_payment_id = COALESCE(?, external_payment_id),
        updated_at = datetime('now')
    WHERE id = ?
  `).run(externalPaymentId, txId);

  db.prepare(`
    UPDATE users
    SET balance_usd = ROUND(balance_usd + ?, 2), updated_at = datetime('now')
    WHERE telegram_id = ?
  `).run(tx.amount_usd, tx.user_id);

  const updatedTx = db.prepare('SELECT * FROM wallet_transactions WHERE id = ?').get(txId);
  const user = db.prepare('SELECT balance_usd, referral_balance_usd FROM users WHERE telegram_id = ?').get(tx.user_id);
  return {
    transaction: updatedTx,
    balance_usd: round2(user?.balance_usd || 0),
    referral_balance_usd: round2(user?.referral_balance_usd || 0),
  };
}

export function transferReferralToBalance(db, userId) {
  const user = db
    .prepare('SELECT balance_usd, referral_balance_usd FROM users WHERE telegram_id = ?')
    .get(userId);
  const bonus = round2(user?.referral_balance_usd || 0);
  if (bonus <= 0) {
    throw Object.assign(new Error('Нет доступных реферальных бонусов для перевода'), { statusCode: 400 });
  }

  const txId = generateTxId('REF');
  db.prepare(`
    UPDATE users
    SET balance_usd = ROUND(balance_usd + ?, 2),
        referral_balance_usd = 0,
        updated_at = datetime('now')
    WHERE telegram_id = ?
  `).run(bonus, userId);

  db.prepare(`
    INSERT INTO wallet_transactions (
      id, user_id, type, amount_usd, payment_currency, payment_amount, status, description
    ) VALUES (?, ?, 'referral_transfer', ?, 'USD', ?, 'completed', ?)
  `).run(txId, userId, bonus, bonus, 'Перевод партнёрских бонусов на основной баланс');

  const updatedUser = db
    .prepare('SELECT balance_usd, referral_balance_usd FROM users WHERE telegram_id = ?')
    .get(userId);
  const transaction = db.prepare('SELECT * FROM wallet_transactions WHERE id = ?').get(txId);

  return {
    balance_usd: round2(updatedUser?.balance_usd || 0),
    referral_balance_usd: round2(updatedUser?.referral_balance_usd || 0),
    transaction,
  };
}
