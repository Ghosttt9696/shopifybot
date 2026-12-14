import crypto from 'node:crypto';
import { config } from '../../config.js';

const DEFAULT_API_URLS = {
  heleket: 'https://api.heleket.hk/v1',
  cryptomus: 'https://api.cryptomus.com/v1',
  nowpayments: 'https://api.nowpayments.io/v1',
};

const PROVIDER_LABELS = {
  heleket: 'Heleket',
  cryptomus: 'Cryptomus',
  nowpayments: 'NOWPayments',
};

const NOWPAYMENTS_USDT_MAP = {
  TRC20: 'usdttrc20',
  TON: 'usdtton',
  BEP20: 'usdtbep20',
  ERC20: 'usdterc20',
  SOL: 'usdtsol',
  POLYGON: 'usdtmatic',
};

const HELEKET_NETWORK_MAP = {
  TRC20: 'TRON',
  TON: 'TON',
  BEP20: 'BSC',
  ERC20: 'ETH',
  SOL: 'SOL',
  POLYGON: 'POLYGON',
};

function getProviderName(provider = config.usdtGateway.provider) {
  const normalized = String(provider || 'heleket').trim().toLowerCase();
  return DEFAULT_API_URLS[normalized] ? normalized : 'heleket';
}

function getApiBaseUrl(provider) {
  return config.usdtGateway.apiUrl || DEFAULT_API_URLS[provider] || DEFAULT_API_URLS.heleket;
}

function sortObjectRecursively(value) {
  if (Array.isArray(value)) {
    return value.map(sortObjectRecursively);
  }
  if (value && typeof value === 'object') {
    return Object.keys(value)
      .sort()
      .reduce((acc, key) => {
        acc[key] = sortObjectRecursively(value[key]);
        return acc;
      }, {});
  }
  return value;
}

function timingSafeHexCompare(a, b) {
  if (!a || !b || typeof a !== 'string' || typeof b !== 'string') {
    return false;
  }
  const bufA = Buffer.from(a.toLowerCase(), 'utf8');
  const bufB = Buffer.from(b.toLowerCase(), 'utf8');
  if (bufA.length !== bufB.length) {
    return false;
  }
  return crypto.timingSafeEqual(bufA, bufB);
}

/**
 * Generates MD5(base64(jsonBody) + apiKey) signature used by Heleket and Cryptomus APIs.
 */
export function signMerchantPayload(bodyString, apiKey) {
  const base64Body = Buffer.from(bodyString, 'utf8').toString('base64');
  return crypto.createHash('md5').update(`${base64Body}${apiKey}`).digest('hex');
}

/**
 * Verifies incoming USDT crypto gateway webhook signatures for:
 * - Heleket / Cryptomus: `sign` field in JSON body = MD5(base64(jsonWithoutSign) + apiKey)
 * - NOWPayments: `x-nowpayments-sig` header = HMAC-SHA512(ipnSecret, JSON.stringify(recursivelySortedBody))
 */
export function verifyUsdtWebhookSignature({
  payload,
  headers = {},
  provider = config.usdtGateway.provider,
  apiKey = config.usdtGateway.apiKey,
  ipnSecret = config.usdtGateway.ipnSecret,
}) {
  const activeProvider = getProviderName(provider);
  if (!payload || typeof payload !== 'object') {
    return false;
  }

  if (activeProvider === 'nowpayments') {
    const signature = headers['x-nowpayments-sig'] || headers['X-Nowpayments-Sig'];
    if (!ipnSecret || !signature) {
      return false;
    }
    const sortedJson = JSON.stringify(sortObjectRecursively(payload));
    const expected = crypto.createHmac('sha512', ipnSecret).update(sortedJson).digest('hex');
    return timingSafeHexCompare(String(signature), expected);
  }

  // Heleket & Cryptomus share the same Merchant API webhook format
  const receivedSign = payload.sign;
  if (!apiKey || !receivedSign) {
    return false;
  }

  const unsigned = { ...payload };
  delete unsigned.sign;

  const standardJson = JSON.stringify(unsigned);
  const phpEscapedJson = standardJson.replace(/\//g, '\\/');

  const expectedStandard = signMerchantPayload(standardJson, apiKey);
  const expectedPhp = signMerchantPayload(phpEscapedJson, apiKey);

  return (
    timingSafeHexCompare(String(receivedSign), expectedStandard) ||
    timingSafeHexCompare(String(receivedSign), expectedPhp)
  );
}

/**
 * Extracts normalized payment completion fields from a verified USDT gateway webhook.
 */
export function parseUsdtWebhookEvent(payload, provider = config.usdtGateway.provider) {
  const activeProvider = getProviderName(provider);

  if (activeProvider === 'nowpayments') {
    const status = String(payload?.payment_status || '').toLowerCase();
    return {
      provider: activeProvider,
      isPaid: status === 'finished',
      orderId: payload?.order_id ? String(payload.order_id) : null,
      externalPaymentId: payload?.payment_id ? String(payload.payment_id) : payload?.invoice_id ? String(payload.invoice_id) : null,
      status,
    };
  }

  // Heleket / Cryptomus
  const status = String(payload?.status || '').toLowerCase();
  return {
    provider: activeProvider,
    isPaid: status === 'paid' || status === 'paid_over',
    orderId: payload?.order_id ? String(payload.order_id) : null,
    externalPaymentId: payload?.uuid ? String(payload.uuid) : null,
    status,
  };
}

/**
 * Dedicated USDT Crypto Gateway integration (Heleket / Cryptomus / NOWPayments).
 */
export const usdtGatewayPayment = {
  getProvider() {
    return getProviderName();
  },

  getProviderLabel() {
    return PROVIDER_LABELS[this.getProvider()] || 'Heleket';
  },

  getNetwork() {
    return config.usdtGateway.network || 'TRC20';
  },

  isLiveConfigured() {
    const provider = this.getProvider();
    if (provider === 'nowpayments') {
      return Boolean(config.usdtGateway.apiKey);
    }
    return Boolean(config.usdtGateway.merchantId && config.usdtGateway.apiKey);
  },

  async createInvoice({ order, product, sku, amount }) {
    const provider = this.getProvider();
    const providerLabel = this.getProviderLabel();
    const network = this.getNetwork();

    if (!this.isLiveConfigured()) {
      return {
        mode: 'sandbox',
        provider,
        providerLabel,
        network,
        externalPaymentId: `usdt_sim_${order.id}`,
        invoiceUrl: null,
        amount: Number(amount),
        currency: 'USDT',
        note: `Ключи USDT-шлюза (${providerLabel}) не заданы в .env — доступен режим симуляции оплаты USDT.`,
      };
    }

    const baseUrl = getApiBaseUrl(provider);
    const callbackUrl = `${config.webappUrl.replace(/\/$/, '')}/webhooks/usdt`;

    if (provider === 'nowpayments') {
      const payCurrency = NOWPAYMENTS_USDT_MAP[network] || 'usdttrc20';
      const res = await fetch(`${baseUrl}/invoice`, {
        method: 'POST',
        headers: {
          'x-api-key': config.usdtGateway.apiKey,
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({
          price_amount: Number(amount),
          price_currency: 'usd',
          pay_currency: payCurrency,
          order_id: order.id,
          order_description: `KämilPay: ${product.title} — ${sku.label} (${order.id})`,
          ipn_callback_url: callbackUrl,
          success_url: config.webappUrl,
          cancel_url: config.webappUrl,
        }),
      });

      const data = await res.json();
      if (!res.ok || !data?.invoice_url) {
        throw new Error(`NOWPayments createInvoice failed: ${data?.message || res.statusText}`);
      }

      return {
        mode: 'live',
        provider,
        providerLabel,
        network,
        externalPaymentId: String(data.id),
        invoiceUrl: data.invoice_url,
        amount: Number(amount),
        currency: 'USDT',
      };
    }

    // Heleket & Cryptomus Merchant API
    const payload = {
      amount: String(amount),
      currency: 'USDT',
      order_id: order.id,
      url_callback: callbackUrl,
      url_return: config.webappUrl,
      url_success: config.webappUrl,
      to_currency: 'USDT',
      additional_data: JSON.stringify({ orderId: order.id, userId: order.user_id }),
    };

    const mappedNetwork = HELEKET_NETWORK_MAP[network];
    if (mappedNetwork) {
      payload.network = mappedNetwork;
    }

    const bodyString = JSON.stringify(payload);
    const sign = signMerchantPayload(bodyString, config.usdtGateway.apiKey);

    const res = await fetch(`${baseUrl}/payment`, {
      method: 'POST',
      headers: {
        merchant: config.usdtGateway.merchantId,
        sign,
        'Content-Type': 'application/json',
      },
      body: bodyString,
    });

    const data = await res.json();
    if (!res.ok || data?.state !== 0 || !data?.result?.url) {
      throw new Error(`${providerLabel} createInvoice failed: ${data?.message || res.statusText}`);
    }

    return {
      mode: 'live',
      provider,
      providerLabel,
      network,
      externalPaymentId: String(data.result.uuid),
      invoiceUrl: data.result.url,
      amount: Number(amount),
      currency: 'USDT',
    };
  },
};
