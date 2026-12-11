import { config } from '../../config.js';

/**
 * Telegram Stars (XTR) invoice link generator using Bot API `createInvoiceLink`.
 * For digital goods in Telegram, provider_token MUST be empty string "" and currency "XTR".
 */
export const telegramStarsPayment = {
  isLiveConfigured() {
    return Boolean(config.telegram.botToken);
  },

  async createInvoice({ order, product, sku, starsAmount }) {
    if (!this.isLiveConfigured()) {
      return {
        mode: 'sandbox',
        externalPaymentId: `stars_sim_${order.id}`,
        invoiceUrl: null,
        amount: starsAmount,
        currency: 'XTR',
        note: 'BOT_TOKEN не задан — доступен режим симуляции оплаты Telegram Stars.',
      };
    }

    const endpoint = `https://api.telegram.org/bot${config.telegram.botToken}/createInvoiceLink`;
    const response = await fetch(endpoint, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        title: `${product.title} — ${sku.label}`,
        description: `Заказ ${order.id}. Моментальная цифровая доставка в KämilPay.`,
        payload: JSON.stringify({ orderId: order.id, userId: order.user_id }),
        provider_token: '',
        currency: 'XTR',
        prices: [{ label: `${product.title} (${sku.label})`, amount: Math.max(1, Math.round(starsAmount)) }],
      }),
    });

    const data = await response.json();
    if (!response.ok || !data.ok) {
      throw new Error(`Telegram Stars invoice error: ${data.description || response.statusText}`);
    }

    return {
      mode: 'live',
      externalPaymentId: `stars_${order.id}`,
      invoiceUrl: data.result,
      amount: Math.max(1, Math.round(starsAmount)),
      currency: 'XTR',
    };
  },
};
