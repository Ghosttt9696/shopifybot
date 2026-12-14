import crypto from 'node:crypto';
import { config } from '../../config.js';

/**
 * Verifies Crypto Pay API webhook signature according to:
 * https://help.crypt.bot/crypto-pay-api#verifying-webhook-updates
 * secret = SHA256(API_TOKEN), expected = HMAC-SHA256(secret, rawBody)
 */
export function verifyCryptoBotSignature(rawBody, signatureHeader, token = config.cryptoBot.token) {
  if (!token || !signatureHeader || !rawBody) {
    return false;
  }
  const secret = crypto.createHash('sha256').update(token).digest();
  const checkHmac = crypto
    .createHmac('sha256', secret)
    .update(typeof rawBody === 'string' ? rawBody : rawBody.toString('utf8'))
    .digest('hex');

  const sigBuf = Buffer.from(String(signatureHeader), 'hex');
  const expBuf = Buffer.from(checkHmac, 'hex');
  if (sigBuf.length !== expBuf.length) {
    return false;
  }
  return crypto.timingSafeEqual(sigBuf, expBuf);
}

/**
 * CryptoBot (Crypto Pay API) integration — creates a unified USD invoice
 * allowing the customer to pay in any accepted cryptocurrency (USDT, TON, BTC, ETH, etc.).
 */
export const cryptoBotPayment = {
  isLiveConfigured() {
    return Boolean(config.cryptoBot.token);
  },

  async createInvoice({ order, product, sku, amount }) {
    const acceptedAssets = config.cryptoBot.acceptedAssets;

    if (!this.isLiveConfigured()) {
      return {
        mode: 'sandbox',
        externalPaymentId: `cb_sim_${order.id}`,
        invoiceUrl: null,
        amount: Number(amount),
        currency: 'USD',
        acceptedAssets,
        note: 'CRYPTOBOT_TOKEN не задан — доступен режим симуляции оплаты CryptoBot.',
      };
    }

    const res = await fetch(`${config.cryptoBot.apiUrl}/createInvoice`, {
      method: 'POST',
      headers: {
        'Crypto-Pay-API-Token': config.cryptoBot.token,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({
        currency_type: 'fiat',
        fiat: 'USD',
        accepted_assets: acceptedAssets,
        amount: String(amount),
        description: `KämilPay: ${product.title} — ${sku.label} (${order.id})`,
        payload: JSON.stringify({ orderId: order.id, userId: order.user_id }),
        paid_btn_name: 'openBot',
        paid_btn_url: `https://t.me/${config.telegram.botUsername}`,
        expires_in: 1800,
      }),
    });

    const data = await res.json();
    if (!res.ok || !data.ok) {
      throw new Error(`CryptoBot createInvoice failed: ${data.error?.name || res.statusText}`);
    }

    return {
      mode: 'live',
      externalPaymentId: String(data.result.invoice_id),
      invoiceUrl: data.result.mini_app_invoice_url || data.result.bot_invoice_url || data.result.pay_url,
      amount: Number(data.result.amount),
      currency: data.result.fiat || data.result.asset || 'USD',
      acceptedAssets,
    };
  },
};
