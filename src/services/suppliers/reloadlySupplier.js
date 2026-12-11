import { config } from '../../config.js';

let cachedToken = null;
let cachedTokenExpiresAt = 0;

/**
 * Production-ready Reloadly Gift Cards REST API adapter.
 * Docs: https://docs.reloadly.com/giftcards
 */
async function getAccessToken() {
  const now = Date.now();
  if (cachedToken && now < cachedTokenExpiresAt - 60_000) {
    return cachedToken;
  }

  const audience = config.supplier.reloadlySandbox
    ? 'https://giftcards-sandbox.reloadly.com'
    : 'https://giftcards.reloadly.com';

  const res = await fetch('https://auth.reloadly.com/oauth/token', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      client_id: config.supplier.reloadlyClientId,
      client_secret: config.supplier.reloadlyClientSecret,
      grant_type: 'client_credentials',
      audience,
    }),
  });

  if (!res.ok) {
    const body = await res.text();
    throw new Error(`Reloadly auth failed (${res.status}): ${body}`);
  }

  const data = await res.json();
  cachedToken = data.access_token;
  cachedTokenExpiresAt = now + (data.expires_in || 3600) * 1000;
  return cachedToken;
}

export const reloadlySupplier = {
  name: 'reloadly-api',

  isConfigured() {
    return Boolean(config.supplier.reloadlyClientId && config.supplier.reloadlyClientSecret);
  },

  async fulfillOrder({ order, product, sku, targetPayload }) {
    if (!this.isConfigured()) {
      throw new Error('Reloadly credentials are not configured in .env');
    }

    const token = await getAccessToken();
    const baseUrl = config.supplier.reloadlySandbox
      ? 'https://giftcards-sandbox.reloadly.com'
      : 'https://giftcards.reloadly.com';

    const orderRes = await fetch(`${baseUrl}/orders`, {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${token}`,
        Accept: 'application/com.reloadly.giftcards-v1+json',
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({
        productId: Number(sku.external_sku_id) || sku.external_sku_id,
        quantity: 1,
        unitPrice: sku.face_value,
        customIdentifier: order.id,
        senderName: 'KämilPay Store',
        recipientEmail: targetPayload.email || `order-${order.id}@kamilpay.local`,
      }),
    });

    if (!orderRes.ok) {
      const errText = await orderRes.text();
      throw new Error(`Reloadly order failed (${orderRes.status}): ${errText}`);
    }

    const tx = await orderRes.json();

    // Fetch redeem codes for gift card orders
    let redeemCode = null;
    let pinCode = null;
    if (tx.transactionId) {
      const codeRes = await fetch(`${baseUrl}/orders/transactions/${tx.transactionId}/cards`, {
        headers: {
          Authorization: `Bearer ${token}`,
          Accept: 'application/com.reloadly.giftcards-v1+json',
        },
      });
      if (codeRes.ok) {
        const cards = await codeRes.json();
        const firstCard = Array.isArray(cards) ? cards[0] : null;
        redeemCode = firstCard?.cardNumber || null;
        pinCode = firstCard?.pinCode || null;
      }
    }

    return {
      success: true,
      supplierName: this.name,
      supplierTxId: String(tx.transactionId),
      deliveryResult: {
        type: product.delivery_type,
        code: redeemCode,
        pin: pinCode,
        skuLabel: sku.label,
        region: product.region,
        instructions: product.instructions,
        deliveredAt: new Date().toISOString(),
      },
    };
  },
};
