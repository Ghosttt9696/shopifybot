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

describe('KämilPay MVP — Per-User Personal Accounts, Auth, Payments (Stars/USDT/CryptoBot), Referrals & Admin', () => {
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

  it('verifies CryptoBot webhook HMAC-SHA256 signatures', () => {
    const token = 'test-cryptobot-api-token';
    const rawBody = JSON.stringify({ update_type: 'invoice_paid', payload: { invoice_id: 42 } });
    const secret = crypto.createHash('sha256').update(token).digest();
    const validSig = crypto.createHmac('sha256', secret).update(rawBody).digest('hex');

    assert.equal(verifyCryptoBotSignature(rawBody, validSig, token), true);
    assert.equal(verifyCryptoBotSignature(rawBody, 'deadbeef', token), false);
  });

  it('verifies USDT gateway webhook signatures for Heleket/Cryptomus and NOWPayments', () => {
    const merchantKey = 'test-heleket-api-key';
    const basePayload = {
      uuid: 'inv-uuid-1',
      order_id: 'KP-TEST-001',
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

    const ipnSecret = 'test-nowpayments-ipn-secret';
    const npPayload = {
      payment_status: 'finished',
      order_id: 'KP-TEST-002',
      payment_id: 987654,
      pay_currency: 'usdttrc20',
    };
    const sortedJson = JSON.stringify({
      order_id: 'KP-TEST-002',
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
    assert.equal(
      verifyUsdtWebhookSignature({
        payload: npPayload,
        headers: { 'x-nowpayments-sig': '0'.repeat(128) },
        provider: 'nowpayments',
        ipnSecret,
      }),
      false
    );
  });

  it('serves storefront catalog to guests without sharing an account and blocks guest orders', async () => {
    const { status, body } = await jsonReq('/api/bootstrap');
    assert.equal(status, 200);
    assert.equal(body.authenticated, false);
    assert.equal(body.authMode, 'guest');
    assert.equal(body.user, null);
    assert.deepEqual(body.orders, []);
    assert.ok(body.products.length >= 8);
    assert.deepEqual(Object.keys(body.meta.gateways).sort(), ['balance', 'cryptobot', 'stars', 'usdt']);

    const ordersAttempt = await jsonReq('/api/orders');
    assert.equal(ordersAttempt.status, 401);
    assert.equal(ordersAttempt.body.code, 'AUTH_REQUIRED');

    const createAttempt = await jsonReq('/api/orders', {
      method: 'POST',
      body: JSON.stringify({
        productId: 'steam-wallet',
        skuId: 'steam-1000',
        targetPayload: { login: 'guest_user' },
        paymentMethod: 'stars',
      }),
    });
    assert.equal(createAttempt.status, 401);
  });

  it('validates public quote and promo code discounts via GET and POST', async () => {
    const postRes = await jsonReq('/api/quote', {
      method: 'POST',
      body: JSON.stringify({
        productId: 'ps-store-tr',
        skuId: 'psn-tr-500',
        promoCode: 'GAMER10',
      }),
    });
    assert.equal(postRes.status, 200);
    assert.equal(postRes.body.promoError, null);
    assert.equal(postRes.body.quote.appliedPromo, 'GAMER10');
    assert.equal(postRes.body.quote.discountPct, 10);

    const getRes = await jsonReq('/api/quote?productId=ps-store-tr&skuId=psn-tr-500&promoCode=GAMER10');
    assert.equal(getRes.status, 200);
    assert.equal(getRes.body.quote.finalUsd, postRes.body.quote.finalUsd);
  });

  it('registers User A with email/password, creates isolated session, and rejects duplicate email', async () => {
    const reg = await jsonReq('/api/auth/register', {
      method: 'POST',
      body: JSON.stringify({
        email: 'alice@example.com',
        password: 'password123',
        firstName: 'Алиса',
      }),
    });
    assert.equal(reg.status, 201);
    assert.equal(reg.body.authenticated, true);
    assert.equal(reg.body.authMode, 'web');
    assert.equal(reg.body.user.email, 'alice@example.com');
    assert.equal(reg.body.user.first_name, 'Алиса');
    assert.match(reg.setCookie, /kamilpay_session=/);
    assert.match(reg.setCookie, /HttpOnly/i);

    userACookie = extractCookiePair(reg.setCookie);
    userAId = reg.body.user.telegram_id;

    // Duplicate email rejected with 409
    const dup = await jsonReq('/api/auth/register', {
      method: 'POST',
      body: JSON.stringify({
        email: 'ALICE@example.com',
        password: 'anotherpassword',
        firstName: 'Дубль',
      }),
    });
    assert.equal(dup.status, 409);

    // Authenticated bootstrap loads User A's personal cabinet
    const bootA = await jsonReq('/api/bootstrap', {
      headers: { Cookie: userACookie },
    });
    assert.equal(bootA.status, 200);
    assert.equal(bootA.body.authenticated, true);
    assert.equal(bootA.body.user.email, 'alice@example.com');
  });

  it('rejects unsupported payment methods and invalid account payloads for authenticated users', async () => {
    for (const badMethod of ['demo', 'cryptobot_ton', 'cryptobot_usdt']) {
      const { status, body } = await jsonReq('/api/orders', {
        method: 'POST',
        headers: { Cookie: userACookie },
        body: JSON.stringify({
          productId: 'ps-store-tr',
          skuId: 'psn-tr-500',
          targetPayload: { email: 'alice@example.com' },
          paymentMethod: badMethod,
        }),
      });
      assert.equal(status, 400);
      assert.match(body.error, /Неподдерживаемый способ оплаты/i);
    }

    const badPayload = await jsonReq('/api/orders', {
      method: 'POST',
      headers: { Cookie: userACookie },
      body: JSON.stringify({
        productId: 'pubg-mobile',
        skuId: 'pubg-660',
        targetPayload: { playerId: 'not-a-uid' },
        paymentMethod: 'stars',
      }),
    });
    assert.equal(badPayload.status, 400);
    assert.match(badPayload.body.error, /формат|Player ID/i);
  });

  it('creates sandbox Telegram Stars invoice for User A and delivers on simulated payment', async () => {
    const created = await jsonReq('/api/orders', {
      method: 'POST',
      headers: { Cookie: userACookie },
      body: JSON.stringify({
        productId: 'steam-wallet',
        skuId: 'steam-1000',
        targetPayload: { login: 'alice_steam99' },
        paymentMethod: 'stars',
      }),
    });

    assert.equal(created.status, 201);
    assert.equal(created.body.order.status, 'pending_payment');
    assert.equal(created.body.payment.method, 'stars');
    assert.equal(created.body.payment.currency, 'XTR');
    userAOrderId = created.body.order.id;

    const paid = await jsonReq(`/api/orders/${userAOrderId}/simulate-pay`, {
      method: 'POST',
      headers: { Cookie: userACookie },
    });
    assert.equal(paid.status, 200);
    assert.equal(paid.body.order.status, 'delivered');
    assert.equal(paid.body.order.delivery_result.targetAccount, 'alice_steam99');
  });

  it('strictly isolates User B personal cabinet from User A orders and supports logout/login', async () => {
    // Register User B via User A's referral link
    const regB = await jsonReq(`/api/auth/register?startapp=ref_${userAId}`, {
      method: 'POST',
      body: JSON.stringify({
        email: 'bob@example.com',
        password: 'bobsecret99',
        firstName: 'Боб',
      }),
    });
    assert.equal(regB.status, 201);
    assert.notEqual(regB.body.user.telegram_id, userAId);
    userBCookie = extractCookiePair(regB.setCookie);

    // User B sees 0 orders (does NOT see User A's order)
    const ordersB = await jsonReq('/api/orders', {
      headers: { Cookie: userBCookie },
    });
    assert.equal(ordersB.status, 200);
    assert.equal(ordersB.body.orders.length, 0);

    // User B cannot view User A's order directly
    const snoop = await jsonReq(`/api/orders/${userAOrderId}`, {
      headers: { Cookie: userBCookie },
    });
    assert.equal(snoop.status, 403);

    // Logout revokes User B's session cookie
    const logoutRes = await jsonReq('/api/auth/logout', {
      method: 'POST',
      headers: { Cookie: userBCookie },
    });
    assert.equal(logoutRes.status, 200);

    const afterLogout = await jsonReq('/api/orders', {
      headers: { Cookie: userBCookie },
    });
    assert.equal(afterLogout.status, 401);

    // Wrong password rejected
    const badLogin = await jsonReq('/api/auth/login', {
      method: 'POST',
      body: JSON.stringify({ email: 'bob@example.com', password: 'wrongpassword' }),
    });
    assert.equal(badLogin.status, 401);

    // Correct login issues fresh session cookie
    const goodLogin = await jsonReq('/api/auth/login', {
      method: 'POST',
      body: JSON.stringify({ email: 'bob@example.com', password: 'bobsecret99' }),
    });
    assert.equal(goodLogin.status, 200);
    assert.equal(goodLogin.body.user.email, 'bob@example.com');
    userBCookie = extractCookiePair(goodLogin.setCookie);
  });

  it('fulfills User B USDT order via signed /webhooks/usdt and credits CPA referral bonus to User A', async () => {
    const created = await jsonReq('/api/orders', {
      method: 'POST',
      headers: { Cookie: userBCookie },
      body: JSON.stringify({
        productId: 'ps-store-tr',
        skuId: 'psn-tr-500',
        targetPayload: { email: 'bob@example.com' },
        paymentMethod: 'usdt',
        promoCode: 'WELCOME5',
      }),
    });
    assert.equal(created.status, 201);
    assert.equal(created.body.payment.currency, 'USDT');

    const prevProvider = config.usdtGateway.provider;
    const prevApiKey = config.usdtGateway.apiKey;
    config.usdtGateway.provider = 'heleket';
    config.usdtGateway.apiKey = 'heleket-secret-key';
    try {
      const unsigned = {
        uuid: 'heleket-tx-777',
        order_id: created.body.order.id,
        status: 'paid',
        currency: 'USDT',
      };
      const sign = signMerchantPayload(JSON.stringify(unsigned), config.usdtGateway.apiKey);

      const whRes = await jsonReq('/webhooks/usdt', {
        method: 'POST',
        body: JSON.stringify({ ...unsigned, sign }),
      });
      assert.equal(whRes.status, 200);
      assert.equal(whRes.body.ok, true);
    } finally {
      config.usdtGateway.provider = prevProvider;
      config.usdtGateway.apiKey = prevApiKey;
    }

    const orderCheck = await jsonReq(`/api/orders/${created.body.order.id}`, {
      headers: { Cookie: userBCookie },
    });
    assert.equal(orderCheck.body.order.status, 'delivered');
    assert.match(orderCheck.body.order.delivery_result.code, /^[A-Z0-9]{4}-[A-Z0-9]{4}-[A-Z0-9]{4}$/);

    // User A received CPA referral bonus
    const bootA = await jsonReq('/api/bootstrap', {
      headers: { Cookie: userACookie },
    });
    assert.equal(bootA.body.user.referral_count, 1);
    assert.ok(bootA.body.user.referral_earnings_usd > 0);
    assert.ok(bootA.body.user.referral_balance_usd > 0);
  });

  it('creates sandbox CryptoBot unified invoice and delivers via signed webhook', async () => {
    const created = await jsonReq('/api/orders', {
      method: 'POST',
      headers: { Cookie: userACookie },
      body: JSON.stringify({
        productId: 'apple-gift-us',
        skuId: 'apple-us-25',
        targetPayload: {},
        paymentMethod: 'cryptobot',
      }),
    });

    assert.equal(created.status, 201);
    assert.equal(created.body.payment.method, 'cryptobot');
    assert.equal(created.body.payment.currency, 'USD');

    const prevToken = config.cryptoBot.token;
    config.cryptoBot.token = 'cb-webhook-test-token';
    try {
      const webhookPayload = {
        update_type: 'invoice_paid',
        payload: {
          invoice_id: 55501,
          payload: JSON.stringify({ orderId: created.body.order.id }),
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

      const orderRes = await jsonReq(`/api/orders/${created.body.order.id}`, {
        headers: { Cookie: userACookie },
      });
      assert.equal(orderRes.body.order.status, 'delivered');
      assert.equal(orderRes.body.order.external_payment_id, '55501');
    } finally {
      config.cryptoBot.token = prevToken;
    }
  });

  it('blocks non-admin users from Admin API and allows admin to view GMV/profit and update markup', async () => {
    // Non-admin web user gets 403
    const denied = await jsonReq('/api/admin/stats', {
      headers: { Cookie: userACookie },
    });
    assert.equal(denied.status, 403);

    // Admin Telegram user (1000001) gets stats and updates markup
    const statsRes = await jsonReq('/api/admin/stats', {
      headers: { 'X-Demo-User-Id': '1000001' },
    });
    assert.equal(statsRes.status, 200);
    assert.ok(statsRes.body.metrics.delivered_orders >= 3);
    assert.ok(statsRes.body.metrics.gmv_usd > 0);
    assert.ok(statsRes.body.metrics.net_profit_usd > 0);

    const patchRes = await jsonReq('/api/admin/products/steam-wallet/markup', {
      method: 'PATCH',
      headers: { 'X-Demo-User-Id': '1000001' },
      body: JSON.stringify({ markup_pct: 12.5 }),
    });
    assert.equal(patchRes.status, 200);
    assert.equal(patchRes.body.product.markup_pct, 12.5);
  });

  it('supports per-user Balance top-ups via Stars/USDT/CryptoBot, bonus transfer, and strict wallet isolation', async () => {
    // Guest cannot access wallet
    const guestWallet = await jsonReq('/api/wallet');
    assert.equal(guestWallet.status, 401);

    // User A creates a $25 USDT top-up invoice
    const topup = await jsonReq('/api/wallet/topup', {
      method: 'POST',
      headers: { Cookie: userACookie },
      body: JSON.stringify({ amountUsd: 25, paymentMethod: 'usdt' }),
    });
    assert.equal(topup.status, 201);
    assert.match(topup.body.transaction.id, /^TOP-/);
    assert.equal(topup.body.transaction.status, 'pending');
    assert.equal(topup.body.payment.currency, 'USDT');

    // User B cannot confirm User A's top-up
    const foreignConfirm = await jsonReq(`/api/wallet/topup/${topup.body.transaction.id}/simulate-pay`, {
      method: 'POST',
      headers: { Cookie: userBCookie },
    });
    assert.equal(foreignConfirm.status, 404);

    // User A confirms sandbox top-up -> credited +$25
    const confirmed = await jsonReq(`/api/wallet/topup/${topup.body.transaction.id}/simulate-pay`, {
      method: 'POST',
      headers: { Cookie: userACookie },
    });
    assert.equal(confirmed.status, 200);
    assert.equal(confirmed.body.transaction.status, 'completed');
    assert.equal(confirmed.body.balance_usd, 25);

    // User A transfers accumulated referral bonus to main balance
    const transfer = await jsonReq('/api/wallet/transfer-referral', {
      method: 'POST',
      headers: { Cookie: userACookie },
    });
    assert.equal(transfer.status, 200);
    assert.ok(transfer.body.balance_usd > 25);
    assert.equal(transfer.body.referral_balance_usd, 0);

    // User B's wallet remains isolated at $0
    const walletB = await jsonReq('/api/wallet', {
      headers: { Cookie: userBCookie },
    });
    assert.equal(walletB.status, 200);
    assert.equal(walletB.body.balance_usd, 0);
    assert.equal(walletB.body.transactions.length, 0);
  });

  it('pays for orders instantly from internal balance and rejects insufficient balance', async () => {
    // User B has $0 balance -> must fail with 400
    const brokeRes = await jsonReq('/api/orders', {
      method: 'POST',
      headers: { Cookie: userBCookie },
      body: JSON.stringify({
        productId: 'ps-store-tr',
        skuId: 'psn-tr-250',
        targetPayload: { email: 'bob@example.com' },
        paymentMethod: 'balance',
      }),
    });
    assert.equal(brokeRes.status, 400);
    assert.match(brokeRes.body.error, /Недостаточно средств на балансе/i);

    // User A has >$25 -> instant delivery & balance deduction
    const beforeWallet = await jsonReq('/api/wallet', {
      headers: { Cookie: userACookie },
    });
    const balanceBefore = beforeWallet.body.balance_usd;

    const paidRes = await jsonReq('/api/orders', {
      method: 'POST',
      headers: { Cookie: userACookie },
      body: JSON.stringify({
        productId: 'ps-store-tr',
        skuId: 'psn-tr-250',
        targetPayload: { email: 'alice@example.com' },
        paymentMethod: 'balance',
      }),
    });
    assert.equal(paidRes.status, 201);
    assert.equal(paidRes.body.order.status, 'delivered');
    assert.equal(paidRes.body.payment.method, 'balance');
    assert.equal(paidRes.body.payment.paid, true);
    assert.match(paidRes.body.order.delivery_result.code, /^[A-Z0-9]{4}-[A-Z0-9]{4}-[A-Z0-9]{4}$/);

    const expectedAfter = Math.round((balanceBefore - paidRes.body.order.retail_usd) * 100) / 100;
    assert.equal(paidRes.body.wallet.balance_usd, expectedAfter);

    const afterWallet = await jsonReq('/api/wallet', {
      headers: { Cookie: userACookie },
    });
    assert.equal(afterWallet.body.balance_usd, expectedAfter);
    const purchaseTx = afterWallet.body.transactions.find((t) => t.id === `PAY-${paidRes.body.order.id}`);
    assert.ok(purchaseTx);
    assert.equal(purchaseTx.type, 'purchase');
    assert.equal(purchaseTx.amount_usd, -paidRes.body.order.retail_usd);
  });
});
