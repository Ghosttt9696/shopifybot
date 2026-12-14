import express from 'express';
import { verifyCryptoBotSignature } from '../services/payments/cryptoBot.js';
import {
  verifyUsdtWebhookSignature,
  parseUsdtWebhookEvent,
} from '../services/payments/usdtGateway.js';
import { completePaymentAndFulfill } from '../services/orderService.js';
import { completeBalanceTopup } from '../services/walletService.js';

export const webhooksRouter = express.Router();

async function handlePaidReference(referenceId, externalPaymentId) {
  if (String(referenceId).startsWith('TOP-')) {
    return completeBalanceTopup(referenceId, externalPaymentId);
  }
  return completePaymentAndFulfill(referenceId, externalPaymentId);
}

/**
 * CryptoBot (Crypto Pay API) webhook handler.
 * Expects raw JSON body to verify `crypto-pay-api-signature` HMAC-SHA256 header.
 */
webhooksRouter.post('/cryptobot', async (req, res) => {
  try {
    const signature = req.headers['crypto-pay-api-signature'];
    const rawBody = req.rawBody || JSON.stringify(req.body || {});

    if (!verifyCryptoBotSignature(rawBody, signature)) {
      return res.status(401).json({ ok: false, error: 'Invalid CryptoBot signature' });
    }

    const update = req.body;
    if (update?.update_type === 'invoice_paid' && update?.payload) {
      const invoice = update.payload;
      let orderId = null;

      try {
        const parsed = JSON.parse(invoice.payload || '{}');
        orderId = parsed.orderId;
      } catch {
        orderId = null;
      }

      if (orderId) {
        await handlePaidReference(orderId, String(invoice.invoice_id));
      }
    }

    res.json({ ok: true });
  } catch (err) {
    console.error('[CryptoBot Webhook] Error:', err);
    res.status(500).json({ ok: false, error: err.message });
  }
});

/**
 * Dedicated USDT Crypto Gateway webhook handler (Heleket / Cryptomus / NOWPayments).
 */
webhooksRouter.post('/usdt', async (req, res) => {
  try {
    const payload = req.body || {};
    const valid = verifyUsdtWebhookSignature({
      payload,
      headers: req.headers,
    });

    if (!valid) {
      return res.status(401).json({ ok: false, error: 'Invalid USDT gateway signature' });
    }

    const event = parseUsdtWebhookEvent(payload);
    if (event.isPaid && event.orderId) {
      await handlePaidReference(event.orderId, event.externalPaymentId);
    }

    res.json({ ok: true });
  } catch (err) {
    console.error('[USDT Gateway Webhook] Error:', err);
    res.status(500).json({ ok: false, error: err.message });
  }
});
