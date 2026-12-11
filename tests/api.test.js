import { describe, it, before, after } from 'node:test';
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import { getDb, setDbForTests } from '../src/db/database.js';
import { verifyTelegramInitData } from '../src/middleware/telegramAuth.js';
import { verifyCryptoBotSignature } from '../src/services/payments/cryptoBot.js';
import { createApp } from '../src/server.js';

let server;
let baseUrl;
let testDb;

before(async () => {
  testDb = getDb(':memory:');
  setDbForTests(testDb);
  const app = createApp();
  await new Promise((resolve) => {
    server = app.listen(0, '127.0.0.1', () => {
      const addr = server.address();
      baseUrl = `http://127.0.0.1:${addr.port}`;
      resolve();
    });
  });
});

after(async () => {
  await new Promise((resolve) => server.close(resolve));
  testDb.close();
});

async function jsonReq(path, options = {}) {
  const res = await fetch(`${baseUrl}${path}`, {
    ...options,
    headers: {
      'Content-Type': 'application/json',
      ...(options.headers || {}),
    },
  });
  const body = await res.json();
  return { status: res.status, body };
}

describe('KämilPay MVP — Security, Storefront, Checkout, Referrals & Admin', () => {
  it('validates Telegram WebApp initData HMAC-SHA256 signatures accurately', () => {
    const botToken = '123456:ABC-DEF1234ghIkl-zyx57W2v1u123ew11';
    const userJson = JSON.stringify({ id: 777001, first_name: 'Ivan', username: 'ivan_tg' });
    const authDate = String(Math.floor(Date.now() / 1000));
    const params = new URLSearchParams({
      auth_date: authDate,
      query_id: 'AAHdF6IQAAAAAN0XohDhrOrc',
      user: userJson,
    });

    const entries = [...params.entries()].sort(([a], [b]) => a.localeCompare(b));
    const dataCheckString = entries.map(([k, v]) => `${k}=${v}`).join('\n');
    const secret = crypto.createHmac('sha256', 'WebAppData').update(botToken).digest();
    const hash = crypto.createHmac('sha256', secret).update(dataCheckString).digest('hex');
    params.set('hash', hash);

    const ok = verifyTelegramInitData(params.toString(), botToken);
    assert.equal(ok.valid, true);
    assert.equal(ok.user.id, 777001);

    // Tampered hash must fail
    params.set('hash', '0'.repeat(64));
    const tampered = verifyTelegramInitData(params.toString(), botToken);
    assert.equal(tampered.valid, false);
  });

  it('verifies CryptoBot webhook HMAC-SHA256 signatures', () => {
    const token = 'test-cryptobot-api-token';
    const rawBody = JSON.stringify({ update_type: 'invoice_paid', payload: { invoice_id: 42 } });
    const secret = crypto.createHash('sha256').update(token).digest();
    const validSig = crypto.createHmac('sha256', secret).update(rawBody).digest('hex');

    assert.equal(verifyCryptoBotSignature(rawBody, validSig, token), true);
    assert.equal(verifyCryptoBotSignature(rawBody, 'deadbeef', token), false);
  });

  it('bootstraps storefront with seeded products and demo user', async () => {
    const { status, body } = await jsonReq('/api/bootstrap');
    assert.equal(status, 200);
    assert.equal(body.authMode, 'demo');
    assert.equal(body.user.telegram_id, 1000001);
    assert.equal(body.user.is_admin, true);
    assert.ok(body.products.length >= 8);

    const steam = body.products.find((p) => p.id === 'steam-wallet');
    assert.ok(steam);
    assert.ok(steam.skus.length >= 4);
    assert.ok(steam.min_prices.RUB > 0);
    assert.ok(steam.min_prices.XTR > 0);
  });

  it('validates quote and promo code discounts', async () => {
    const { status, body } = await jsonReq('/api/quote', {
      method: 'POST',
      body: JSON.stringify({
        productId: 'ps-store-tr',
        skuId: 'psn-tr-500',
        promoCode: 'GAMER10',
      }),
    });
    assert.equal(status, 200);
    assert.equal(body.promoError, null);
    assert.equal(body.quote.appliedPromo, 'GAMER10');
    assert.equal(body.quote.discountPct, 10);
    assert.ok(body.quote.discountUsd > 0);
    assert.ok(body.quote.finalUsd < body.quote.baseRetailUsd);
  });

  it('rejects invalid account payload on game top-up', async () => {
    const { status, body } = await jsonReq('/api/orders', {
      method: 'POST',
      body: JSON.stringify({
        productId: 'pubg-mobile',
        skuId: 'pubg-660',
        targetPayload: { playerId: 'not-a-uid' },
        paymentMethod: 'demo',
      }),
    });
    assert.equal(status, 400);
    assert.match(body.error, /формат|Player ID/i);
  });

  it('completes instant demo checkout for a gift card and delivers redeem code', async () => {
    const { status, body } = await jsonReq('/api/orders', {
      method: 'POST',
      body: JSON.stringify({
        productId: 'ps-store-tr',
        skuId: 'psn-tr-500',
        targetPayload: { email: 'buyer@example.com' },
        paymentMethod: 'demo',
        promoCode: 'WELCOME5',
      }),
    });

    assert.equal(status, 201);
    assert.equal(body.order.status, 'delivered');
    assert.equal(body.order.delivery_result.type, 'redeem_code');
    assert.match(body.order.delivery_result.code, /^[A-Z0-9]{4}-[A-Z0-9]{4}-[A-Z0-9]{4}$/);
    assert.ok(body.wallet.demo_balance_usd < 250);
  });

  it('creates sandbox Telegram Stars invoice and delivers on simulated payment', async () => {
    const created = await jsonReq('/api/orders', {
      method: 'POST',
      body: JSON.stringify({
        productId: 'steam-wallet',
        skuId: 'steam-1000',
        targetPayload: { login: 'alex_steam99' },
        paymentMethod: 'stars',
      }),
    });

    assert.equal(created.status, 201);
    assert.equal(created.body.order.status, 'pending_payment');
    assert.equal(created.body.payment.currency, 'XTR');
    assert.equal(created.body.payment.mode, 'sandbox');

    const orderId = created.body.order.id;
    const paid = await jsonReq(`/api/orders/${orderId}/simulate-pay`, { method: 'POST' });
    assert.equal(paid.status, 200);
    assert.equal(paid.body.order.status, 'delivered');
    assert.equal(paid.body.order.delivery_result.type, 'account_topup');
    assert.equal(paid.body.order.delivery_result.targetAccount, 'alex_steam99');
  });

  it('credits CPA referral bonus when a referred friend completes an order', async () => {
    // Referrer is 1000001; new user 2000002 arrives with startapp=ref_1000001
    const refBoot = await jsonReq('/api/bootstrap?startapp=ref_1000001', {
      headers: { 'X-Demo-User-Id': '2000002' },
    });
    assert.equal(refBoot.status, 200);
    assert.equal(refBoot.body.user.telegram_id, 2000002);

    const friendOrder = await jsonReq('/api/orders', {
      method: 'POST',
      headers: { 'X-Demo-User-Id': '2000002' },
      body: JSON.stringify({
        productId: 'apple-gift-us',
        skuId: 'apple-us-25',
        targetPayload: {},
        paymentMethod: 'demo',
      }),
    });
    assert.equal(friendOrder.status, 201);
    assert.equal(friendOrder.body.order.status, 'delivered');

    const referrerBoot = await jsonReq('/api/bootstrap');
    assert.equal(referrerBoot.body.user.referral_count, 1);
    assert.ok(referrerBoot.body.user.referral_earnings_usd > 0);
  });

  it('allows admin to view GMV/profit stats and update live product markup', async () => {
    const statsRes = await jsonReq('/api/admin/stats');
    assert.equal(statsRes.status, 200);
    assert.ok(statsRes.body.metrics.delivered_orders >= 3);
    assert.ok(statsRes.body.metrics.gmv_usd > 0);
    assert.ok(statsRes.body.metrics.net_profit_usd > 0);

    const patchRes = await jsonReq('/api/admin/products/steam-wallet/markup', {
      method: 'PATCH',
      body: JSON.stringify({ markup_pct: 12.5 }),
    });
    assert.equal(patchRes.status, 200);
    assert.equal(patchRes.body.product.markup_pct, 12.5);
  });
});
