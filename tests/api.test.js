import { describe, it, before, after } from 'node:test';
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import { config } from '../src/config.js';
import { getDb, setDbForTests } from '../src/db/database.js';
import { verifyTelegramInitData } from '../src/middleware/telegramAuth.js';
import { verifyCryptoBotSignature } from '../src/services/payments/cryptoBot.js';
import {
  signMerchantPayload,
  verifyUsdtWebhookSignature,
} from '../src/services/payments/usdtGateway.js';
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
  const setCookie = res.headers.get('set-cookie') || '';
  return { status: res.status, body, setCookie };
}

function extractCookiePair(setCookieHeader) {
  return String(setCookieHeader || '').split(';')[0].trim();
}

describe('KämilPay MVP — Balance-Only Purchases, Custom FX Rates, Stars/USDT/CryptoBot Top-ups & Per-User Cabinets', () => {
  let userACookie = '';
  let userAId = null;
  let userAOrderId = null;
  let userBCookie = '';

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

    params.set('hash', '0'.repeat(64));
    const tampered = verifyTelegramInitData(params.toString(), botToken);
    assert.equal(tampered.valid, false);
  });

  it('verifies CryptoBot and USDT gateway (Heleket/Cryptomus/NOWPayments) webhook signatures', () => {
    // CryptoBot HMAC-SHA256
    const cbToken = 'test-cryptobot-api-token';
    const rawBody = JSON.stringify({ update_type: 'invoice_paid', payload: { invoice_id: 42 } });
    const secret = crypto.createHash('sha256').update(cbToken).digest();
    const validSig = crypto.createHmac('sha256', secret).update(rawBody).digest('hex');
    assert.equal(verifyCryptoBotSignature(rawBody, validSig, cbToken), true);
    assert.equal(verifyCryptoBotSignature(rawBody, 'deadbeef', cbToken), false);

    // Heleket / Cryptomus MD5
    const merchantKey = 'test-heleket-api-key';
    const basePayload = {
      uuid: 'inv-uuid-1',
      order_id: 'TOP-TEST-001',
      status: 'paid',
      currency: 'USDT',
      amount: '15.00',
    };
    const validSign = signMerchantPayload(JSON.stringify(basePayload), merchantKey);
    assert.equal(
      verifyUsdtWebhookSignature({
        payload: { ...basePayload, sign: validSign },
        provider: 'heleket',
        apiKey: merchantKey,
      }),
      true
    );
    assert.equal(
      verifyUsdtWebhookSignature({
        payload: { ...basePayload, sign: 'bad-sign' },
        provider: 'cryptomus',
        apiKey: merchantKey,
      }),
      false
    );

    // NOWPayments HMAC-SHA512
    const ipnSecret = 'test-nowpayments-ipn-secret';
    const npPayload = {
      payment_status: 'finished',
      order_id: 'TOP-TEST-002',
      payment_id: 987654,
      pay_currency: 'usdttrc20',
    };
    const sortedJson = JSON.stringify({
      order_id: 'TOP-TEST-002',
      pay_currency: 'usdttrc20',
      payment_id: 987654,
      payment_status: 'finished',
    });
    const npSig = crypto.createHmac('sha512', ipnSecret).update(sortedJson).digest('hex');
    assert.equal(
      verifyUsdtWebhookSignature({
        payload: npPayload,
        headers: { 'x-nowpayments-sig': npSig },
        provider: 'nowpayments',
        ipnSecret,
      }),
      true
    );
  });

  it('serves storefront catalog to guests without sharing an account and blocks guest orders/wallet', async () => {
    const { status, body } = await jsonReq('/api/bootstrap');
    assert.equal(status, 200);
    assert.equal(body.authenticated, false);
    assert.equal(body.authMode, 'guest');
    assert.equal(body.user, null);
    assert.deepEqual(body.orders, []);
    assert.ok(body.products.length >= 8);
    assert.deepEqual(Object.keys(body.meta.gateways).sort(), ['balance', 'cryptobot', 'stars', 'usdt']);

    assert.equal((await jsonReq('/api/orders')).status, 401);
    assert.equal((await jsonReq('/api/wallet')).status, 401);
  });

  it('allows admin to configure custom Stars/USDT/RUB exchange rates persisted in SQLite', async () => {
    const patch = await jsonReq('/api/admin/settings/rates', {
      method: 'PATCH',
      headers: { 'X-Demo-User-Id': '1000001' },
      body: JSON.stringify({ XTR: 50, USDT: 1, RUB: 95 }),
    });
    assert.equal(patch.status, 200);
    assert.equal(patch.body.fx.XTR, 50);
    assert.equal(patch.body.fx.USDT, 1);
    assert.equal(patch.body.fx.RUB, 95);

    const boot = await jsonReq('/api/bootstrap');
    assert.equal(boot.body.meta.fx.XTR, 50);
    assert.equal(boot.body.meta.fx.RUB, 95);
  });

  it('registers User A, rejects duplicate email, and enforces balance-only product purchases', async () => {
    const reg = await jsonReq('/api/auth/register', {
      method: 'POST',
      body: JSON.stringify({
        email: 'alice@example.com',
        password: 'password123',
        firstName: 'Алиса',
      }),
    });
    assert.equal(reg.status, 201);
    assert.match(reg.setCookie, /kamilpay_session=/);
    assert.match(reg.setCookie, /HttpOnly/i);
    userACookie = extractCookiePair(reg.setCookie);
    userAId = reg.body.user.telegram_id;

    // Duplicate email rejected
    const dup = await jsonReq('/api/auth/register', {
      method: 'POST',
      body: JSON.stringify({ email: 'ALICE@example.com', password: 'password456' }),
    });
    assert.equal(dup.status, 409);

    // Direct non-balance order methods rejected (must top up balance first)
    for (const nonBalance of ['stars', 'usdt', 'cryptobot', 'demo']) {
      const res = await jsonReq('/api/orders', {
        method: 'POST',
        headers: { Cookie: userACookie },
        body: JSON.stringify({
          productId: 'ps-store-tr',
          skuId: 'psn-tr-250',
          targetPayload: { email: 'alice@example.com' },
          paymentMethod: nonBalance,
        }),
      });
      assert.equal(res.status, 400);
      assert.match(res.body.error, /внутреннего баланса/i);
    }

    // Balance purchase with $0 rejected with insufficient funds
    const broke = await jsonReq('/api/orders', {
      method: 'POST',
      headers: { Cookie: userACookie },
      body: JSON.stringify({
        productId: 'ps-store-tr',
        skuId: 'psn-tr-250',
        targetPayload: { email: 'alice@example.com' },
        paymentMethod: 'balance',
      }),
    });
    assert.equal(broke.status, 400);
    assert.match(broke.body.error, /Недостаточно средств на балансе/i);
  });

  it('converts 100 Telegram Stars into $2.00 on User A balance at admin rate (50 ★ = $1)', async () => {
    const topup = await jsonReq('/api/wallet/topup', {
      method: 'POST',
      headers: { Cookie: userACookie },
      body: JSON.stringify({ paymentMethod: 'stars', starsAmount: 100 }),
    });
    assert.equal(topup.status, 201);
    assert.equal(topup.body.payment.currency, 'XTR');
    assert.equal(topup.body.payment.amount, 100);
    assert.equal(topup.body.conversion.creditUsd, 2);
    assert.equal(topup.body.conversion.rateApplied, 50);

    const paid = await jsonReq(`/api/wallet/topup/${topup.body.transaction.id}/simulate-pay`, {
      method: 'POST',
      headers: { Cookie: userACookie },
    });
    assert.equal(paid.status, 200);
    assert.equal(paid.body.transaction.status, 'completed');
    assert.equal(paid.body.balance_usd, 2);
  });

  it('credits User A balance via signed CryptoBot webhook and purchases product from balance', async () => {
    const topup = await jsonReq('/api/wallet/topup', {
      method: 'POST',
      headers: { Cookie: userACookie },
      body: JSON.stringify({ paymentMethod: 'cryptobot', payAmount: 20 }),
    });
    assert.equal(topup.status, 201);
    assert.equal(topup.body.conversion.creditUsd, 20);

    const prevToken = config.cryptoBot.token;
    config.cryptoBot.token = 'cb-webhook-test-token';
    try {
      const webhookPayload = {
        update_type: 'invoice_paid',
        payload: {
          invoice_id: 55501,
          payload: JSON.stringify({ orderId: topup.body.transaction.id }),
        },
      };
      const rawBody = JSON.stringify(webhookPayload);
      const secret = crypto.createHash('sha256').update(config.cryptoBot.token).digest();
      const sig = crypto.createHmac('sha256', secret).update(rawBody).digest('hex');

      const whRes = await jsonReq('/webhooks/cryptobot', {
        method: 'POST',
        headers: { 'crypto-pay-api-signature': sig },
        body: rawBody,
      });
      assert.equal(whRes.status, 200);
      assert.equal(whRes.body.ok, true);
    } finally {
      config.cryptoBot.token = prevToken;
    }

    // User A balance is now $2 + $20 = $22
    const walletA = await jsonReq('/api/wallet', { headers: { Cookie: userACookie } });
    assert.equal(walletA.body.balance_usd, 22);

    // User A buys Steam 1000 RUB from internal balance
    const orderRes = await jsonReq('/api/orders', {
      method: 'POST',
      headers: { Cookie: userACookie },
      body: JSON.stringify({
        productId: 'steam-wallet',
        skuId: 'steam-1000',
        targetPayload: { login: 'alice_steam99' },
      }),
    });
    assert.equal(orderRes.status, 201);
    assert.equal(orderRes.body.order.status, 'delivered');
    assert.equal(orderRes.body.order.payment_method, 'balance');
    assert.equal(orderRes.body.order.delivery_result.targetAccount, 'alice_steam99');
    userAOrderId = orderRes.body.order.id;

    const expectedBal = Math.round((22 - orderRes.body.order.retail_usd) * 100) / 100;
    assert.equal(orderRes.body.wallet.balance_usd, expectedBal);
  });

  it('isolates User B cabinet, tops up via USDT webhook, buys from balance, and credits CPA referral bonus to User A', async () => {
    const regB = await jsonReq(`/api/auth/register?startapp=ref_${userAId}`, {
      method: 'POST',
      body: JSON.stringify({
        email: 'bob@example.com',
        password: 'bobsecret99',
        firstName: 'Боб',
      }),
    });
    assert.equal(regB.status, 201);
    userBCookie = extractCookiePair(regB.setCookie);

    // User B cannot see User A's orders
    assert.equal((await jsonReq('/api/orders', { headers: { Cookie: userBCookie } })).body.orders.length, 0);
    assert.equal((await jsonReq(`/api/orders/${userAOrderId}`, { headers: { Cookie: userBCookie } })).status, 403);

    // Logout & re-login verification
    assert.equal((await jsonReq('/api/auth/logout', { method: 'POST', headers: { Cookie: userBCookie } })).status, 200);
    assert.equal((await jsonReq('/api/orders', { headers: { Cookie: userBCookie } })).status, 401);
    assert.equal(
      (
        await jsonReq('/api/auth/login', {
          method: 'POST',
          body: JSON.stringify({ email: 'bob@example.com', password: 'wrong' }),
        })
      ).status,
      401
    );
    const loginB = await jsonReq('/api/auth/login', {
      method: 'POST',
      body: JSON.stringify({ email: 'bob@example.com', password: 'bobsecret99' }),
    });
    assert.equal(loginB.status, 200);
    userBCookie = extractCookiePair(loginB.setCookie);

    // User B tops up 25 USDT via Heleket webhook -> +$25.00
    const usdtTopup = await jsonReq('/api/wallet/topup', {
      method: 'POST',
      headers: { Cookie: userBCookie },
      body: JSON.stringify({ paymentMethod: 'usdt', payAmount: 25 }),
    });
    assert.equal(usdtTopup.status, 201);
    assert.equal(usdtTopup.body.payment.currency, 'USDT');

    const prevProvider = config.usdtGateway.provider;
    const prevApiKey = config.usdtGateway.apiKey;
    config.usdtGateway.provider = 'heleket';
    config.usdtGateway.apiKey = 'heleket-secret-key';
    try {
      const unsigned = {
        uuid: 'heleket-topup-999',
        order_id: usdtTopup.body.transaction.id,
        status: 'paid',
        currency: 'USDT',
      };
      const sign = signMerchantPayload(JSON.stringify(unsigned), config.usdtGateway.apiKey);
      const whRes = await jsonReq('/webhooks/usdt', {
        method: 'POST',
        body: JSON.stringify({ ...unsigned, sign }),
      });
      assert.equal(whRes.status, 200);
    } finally {
      config.usdtGateway.provider = prevProvider;
      config.usdtGateway.apiKey = prevApiKey;
    }

    // User B buys PSN 500 TL gift card with promo WELCOME5 from internal balance
    const orderB = await jsonReq('/api/orders', {
      method: 'POST',
      headers: { Cookie: userBCookie },
      body: JSON.stringify({
        productId: 'ps-store-tr',
        skuId: 'psn-tr-500',
        targetPayload: { email: 'bob@example.com' },
        promoCode: 'WELCOME5',
      }),
    });
    assert.equal(orderB.status, 201);
    assert.equal(orderB.body.order.status, 'delivered');
    assert.match(orderB.body.order.delivery_result.code, /^[A-Z0-9]{4}-[A-Z0-9]{4}-[A-Z0-9]{4}$/);

    // User A received CPA referral bonus and transfers it to main balance
    const bootA = await jsonReq('/api/bootstrap', { headers: { Cookie: userACookie } });
    assert.equal(bootA.body.user.referral_count, 1);
    assert.ok(bootA.body.user.referral_balance_usd > 0);

    const beforeTransfer = bootA.body.user.balance_usd;
    const transfer = await jsonReq('/api/wallet/transfer-referral', {
      method: 'POST',
      headers: { Cookie: userACookie },
    });
    assert.equal(transfer.status, 200);
    assert.ok(transfer.body.balance_usd > beforeTransfer);
    assert.equal(transfer.body.referral_balance_usd, 0);
  });

  it('blocks non-admin from Admin API and allows admin to view stats & edit markup', async () => {
    assert.equal((await jsonReq('/api/admin/stats', { headers: { Cookie: userACookie } })).status, 403);
    assert.equal(
      (
        await jsonReq('/api/admin/settings/rates', {
          method: 'PATCH',
          headers: { Cookie: userACookie },
          body: JSON.stringify({ XTR: 10 }),
        })
      ).status,
      403
    );

    const statsRes = await jsonReq('/api/admin/stats', {
      headers: { 'X-Demo-User-Id': '1000001' },
    });
    assert.equal(statsRes.status, 200);
    assert.ok(statsRes.body.metrics.delivered_orders >= 2);
    assert.equal(statsRes.body.fx.XTR, 50);

    const patchRes = await jsonReq('/api/admin/products/steam-wallet/markup', {
      method: 'PATCH',
      headers: { 'X-Demo-User-Id': '1000001' },
      body: JSON.stringify({ markup_pct: 12.5 }),
    });
    assert.equal(patchRes.status, 200);
    assert.equal(patchRes.body.product.markup_pct, 12.5);
  });
});
