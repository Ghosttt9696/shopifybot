import crypto from 'node:crypto';
import { getDb } from '../db/database.js';
import { convertFromUsd, getPaymentAmountForMethod, round2 } from './pricing.js';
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

export async function createBalanceTopup({ user, amountUsd, paymentMethod }) {
  const db = getDb();
  const cleanAmount = round2(Number(amountUsd));
  if (!Number.isFinite(cleanAmount) || cleanAmount < 1 || cleanAmount > 1000) {
    throw Object.assign(new Error('Сумма пополнения должна быть от $1 до $1000'), { statusCode: 400 });
  }

  if (!['stars', 'usdt', 'cryptobot'].includes(paymentMethod)) {
    throw Object.assign(
      new Error('Пополнение баланса доступно через Telegram Stars, USDT или CryptoBot.'),
      { statusCode: 400 }
    );
  }

  const quote = {
    finalUsd: cleanAmount,
    prices: convertFromUsd(cleanAmount),
  };
  const paymentSpec = getPaymentAmountForMethod(quote, paymentMethod);
  const txId = generateTxId('TOP');

  db.prepare(`
    INSERT INTO wallet_transactions (
      id, user_id, type, amount_usd, payment_method, payment_currency, payment_amount, status, description
    ) VALUES (?, ?, 'topup', ?, ?, ?, ?, 'pending', ?)
  `).run(
    txId,
    user.telegram_id,
    cleanAmount,
    paymentMethod,
    paymentSpec.currency,
    paymentSpec.amount,
    `Пополнение баланса на $${cleanAmount.toFixed(2)}`
  );

  const syntheticOrder = { id: txId, user_id: user.telegram_id };
  const product = { title: 'Баланс KämilPay' };
  const sku = { label: `$${cleanAmount.toFixed(2)}` };

  let invoice;
  if (paymentMethod === 'stars') {
    invoice = await telegramStarsPayment.createInvoice({
      order: syntheticOrder,
      product,
      sku,
      starsAmount: paymentSpec.amount,
    });
  } else if (paymentMethod === 'usdt') {
    invoice = await usdtGatewayPayment.createInvoice({
      order: syntheticOrder,
      product,
      sku,
      amount: paymentSpec.amount,
    });
  } else if (paymentMethod === 'cryptobot') {
    invoice = await cryptoBotPayment.createInvoice({
      order: syntheticOrder,
      product,
      sku,
      amount: paymentSpec.amount,
    });
  } else {
    throw Object.assign(new Error('Неподдерживаемый способ оплаты'), { statusCode: 400 });
  }

  db.prepare(`
    UPDATE wallet_transactions
    SET external_payment_id = ?, payment_url = ?, updated_at = datetime('now')
    WHERE id = ?
  `).run(invoice.externalPaymentId, invoice.invoiceUrl, txId);

  const transaction = db.prepare('SELECT * FROM wallet_transactions WHERE id = ?').get(txId);
  return {
    transaction,
    payment: {
      method: paymentMethod,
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
