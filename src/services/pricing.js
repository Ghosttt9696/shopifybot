import { getFxRates } from './settingsService.js';

export function round2(value) {
  return Math.round((Number(value) + Number.EPSILON) * 100) / 100;
}

export function round4(value) {
  return Math.round((Number(value) + Number.EPSILON) * 10000) / 10000;
}

export function convertFromUsd(usdAmount, fx = getFxRates()) {
  const usd = round2(usdAmount);
  return {
    USD: usd,
    RUB: Math.ceil(usd * fx.RUB),
    XTR: Math.max(1, Math.ceil(usd * fx.XTR)),
    USDT: round2(usd * fx.USDT),
  };
}

/**
 * Computes full commercial breakdown for a SKU + product markup + optional promo code.
 */
export function calculateQuote({ sku, product, promo = null }) {
  const wholesaleUsd = round2(sku.wholesale_usd);
  const markupPct = Number(product.markup_pct || 0);
  const baseRetailUsd = round2(wholesaleUsd * (1 + markupPct / 100));

  let discountPct = 0;
  let discountUsd = 0;
  let appliedPromo = null;

  if (promo && promo.is_active && promo.used_count < promo.max_uses && baseRetailUsd >= promo.min_order_usd) {
    discountPct = Number(promo.discount_pct || 0);
    discountUsd = round2(baseRetailUsd * (discountPct / 100));
    appliedPromo = promo.code;
  }

  const finalUsd = round2(Math.max(0.5, baseRetailUsd - discountUsd));
  const netProfitUsd = round2(finalUsd - wholesaleUsd);

  return {
    wholesaleUsd,
    markupPct,
    baseRetailUsd,
    discountPct,
    discountUsd,
    finalUsd,
    netProfitUsd,
    appliedPromo,
    prices: convertFromUsd(finalUsd),
    originalPrices: convertFromUsd(baseRetailUsd),
  };
}

export function getPaymentAmountForMethod(quote, paymentMethod) {
  switch (paymentMethod) {
    case 'stars':
      return { currency: 'XTR', amount: quote.prices.XTR };
    case 'usdt':
      return { currency: 'USDT', amount: quote.prices.USDT };
    case 'cryptobot':
      return { currency: 'USD', amount: quote.finalUsd };
    case 'balance':
      return { currency: 'USD', amount: quote.finalUsd };
    default:
      throw Object.assign(
        new Error('Неподдерживаемый способ оплаты. Доступны: Telegram Stars, USDT, CryptoBot и Баланс.'),
        { statusCode: 400 }
      );
  }
}
