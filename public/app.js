(() => {
  'use strict';

  const tg = window.Telegram?.WebApp || null;

  const state = {
    authenticated: false,
    authMode: 'guest',
    user: null,
    meta: null,
    products: [],
    orders: [],
    walletTransactions: [],
    currency: 'RUB',
    activeTab: 'catalog',
    category: 'all',
    region: 'all',
    searchQuery: '',
    // Auth form state
    authFormMode: { profile: 'login', modal: 'login' },
    // Balance top-up state
    topupPayAmount: 100,
    topupMethod: 'stars',
    // Checkout sheet state
    selectedProduct: null,
    selectedSku: null,
    selectedPaymentMethod: 'balance',
    appliedPromoCode: '',
    activeQuote: null,
    // Admin state
    adminData: null,
  };

  // --- Telegram SDK Initialization ---
  function initTelegramSdk() {
    if (!tg) return;
    try {
      tg.ready();
      tg.expand();
      if (tg.colorScheme === 'dark') {
        setTheme('dark', false);
      }
    } catch {
      // Safe fallback outside Telegram WebView
    }
  }

  function haptic(type = 'light') {
    try {
      if (tg?.HapticFeedback) {
        if (type === 'success' || type === 'error') {
          tg.HapticFeedback.notificationOccurred(type);
        } else {
          tg.HapticFeedback.impactOccurred(type);
        }
      }
    } catch {
      // ignore
    }
  }

  // --- Theme Management ---
  function setTheme(theme, persist = true) {
    document.documentElement.setAttribute('data-theme', theme);
    const sun = document.getElementById('themeIconSun');
    const moon = document.getElementById('themeIconMoon');
    if (sun && moon) {
      sun.hidden = theme !== 'dark';
      moon.hidden = theme === 'dark';
    }
    if (persist) {
      try {
        localStorage.setItem('kamilpay_theme', theme);
      } catch {
        // ignore
      }
    }
  }

  function initTheme() {
    let saved = null;
    try {
      saved = localStorage.getItem('kamilpay_theme');
    } catch {
      // ignore
    }
    setTheme(saved === 'dark' ? 'dark' : 'light', false);
  }

  // --- Formatting Helpers ---
  function formatMoney(prices, currency = state.currency) {
    if (!prices) return '—';
    switch (currency) {
      case 'RUB':
        return `${Number(prices.RUB).toLocaleString('ru-RU')} ₽`;
      case 'USD':
        return `$${Number(prices.USD).toFixed(2)}`;
      case 'XTR':
        return `${Number(prices.XTR).toLocaleString('ru-RU')} ★`;
      case 'USDT':
        return `${Number(prices.USDT).toFixed(2)} USDT`;
      default:
        return `$${Number(prices.USD).toFixed(2)}`;
    }
  }

  function formatUsdInSelected(usd) {
    const fx = state.meta?.fx || { RUB: 96.5, XTR: 52, USD: 1 };
    if (state.currency === 'RUB') {
      return `${Math.round(Number(usd) * fx.RUB).toLocaleString('ru-RU')} ₽`;
    }
    if (state.currency === 'XTR') {
      return `${Math.round(Number(usd) * fx.XTR).toLocaleString('ru-RU')} ★`;
    }
    return `$${Number(usd).toFixed(2)}`;
  }

  function formatDate(isoStr) {
    if (!isoStr) return '';
    const d = new Date(isoStr.includes('T') ? isoStr : `${isoStr.replace(' ', 'T')}Z`);
    return d.toLocaleString('ru-RU', {
      day: '2-digit',
      month: 'short',
      hour: '2-digit',
      minute: '2-digit',
    });
  }

  function statusLabel(status) {
    switch (status) {
      case 'delivered':
        return 'Доставлено';
      case 'pending_payment':
        return 'Ожидает оплаты';
      case 'fulfilling':
        return 'Выдаётся...';
      case 'failed':
        return 'Ошибка';
      default:
        return status;
    }
  }

  function paymentMethodLabel(method) {
    const gw = state.meta?.gateways || {};
    switch (method) {
      case 'stars':
        return 'Telegram Stars ★';
      case 'usdt':
        return `USDT (${gw.usdt?.providerLabel || 'Heleket'} · ${gw.usdt?.network || 'TRC20'})`;
      case 'cryptobot':
        return 'CryptoBot';
      case 'balance':
        return 'Внутренний баланс';
      default:
        return method;
    }
  }

  function escapeHtml(str) {
    return String(str ?? '')
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;');
  }

  let toastTimer = null;
  function showToast(message) {
    const el = document.getElementById('toast');
    if (!el) return;
    el.textContent = message;
    el.hidden = false;
    clearTimeout(toastTimer);
    toastTimer = setTimeout(() => {
      el.hidden = true;
    }, 2600);
  }

  async function copyText(text, successMsg = 'Скопировано') {
    try {
      await navigator.clipboard.writeText(text);
      haptic('light');
      showToast(successMsg);
    } catch {
      const ta = document.createElement('textarea');
      ta.value = text;
      document.body.appendChild(ta);
      ta.select();
      document.execCommand('copy');
      ta.remove();
      showToast(successMsg);
    }
  }

  // --- API Client ---
  async function apiFetch(path, options = {}) {
    const headers = {
      'Content-Type': 'application/json',
      ...(options.headers || {}),
    };

    if (tg?.initData) {
      headers['X-Telegram-Init-Data'] = tg.initData;
    }

    const urlParams = new URLSearchParams(window.location.search);
    const startParam = tg?.initDataUnsafe?.start_param || urlParams.get('startapp') || '';
    if (startParam) {
      headers['X-Start-Param'] = startParam;
    }

    const response = await fetch(path, {
      credentials: 'same-origin',
      ...options,
      headers,
    });

    const data = await response.json().catch(() => ({}));
    if (!response.ok) {
      const err = new Error(data.error || `Ошибка сервера (${response.status})`);
      err.status = response.status;
      err.code = data.code || null;
      throw err;
    }
    return data;
  }

  // --- Data Loading ---
  async function loadBootstrap() {
    const data = await apiFetch('/api/bootstrap');
    state.authenticated = Boolean(data.authenticated && data.user);
    state.authMode = data.authMode || 'guest';
    state.user = data.user || null;
    state.meta = data.meta;
    state.products = data.products;
    state.orders = data.orders || [];
    state.walletTransactions = data.walletTransactions || [];

    renderHeader();
    renderCatalog();
    renderOrders();
    renderBalance();
    renderProfile();
    renderAdminAccess();
  }

  async function loadWallet() {
    if (!state.authenticated) return;
    try {
      const data = await apiFetch('/api/wallet');
      if (state.user) {
        state.user.balance_usd = data.balance_usd;
        state.user.referral_balance_usd = data.referral_balance_usd;
      }
      state.walletTransactions = data.transactions || [];
      renderHeader();
      renderBalance();
      renderProfile();
    } catch (err) {
      showToast(err.message);
    }
  }

  async function loadAdminStats() {
    renderAdminAccess();
    if (!state.user?.is_admin) return;
    try {
      state.adminData = await apiFetch('/api/admin/stats');
      renderAdmin();
    } catch (err) {
      showToast(err.message);
    }
  }

  // --- Renderers ---
  function renderHeader() {
    const envLabel = document.getElementById('authModeLabel');
    if (envLabel) {
      if (state.authMode === 'telegram') {
        envLabel.textContent = 'Telegram Mini App';
      } else if (state.authenticated) {
        envLabel.textContent = 'Личный кабинет';
      } else {
        envLabel.textContent = 'Гостевой режим';
      }
    }
    const labelEl = document.getElementById('headerBalanceLabel');
    const balEl = document.getElementById('headerBalanceValue');
    if (labelEl && balEl) {
      if (state.authenticated && state.user) {
        labelEl.textContent = 'Баланс';
        balEl.textContent = formatUsdInSelected(state.user.balance_usd || 0);
      } else {
        labelEl.textContent = 'Кабинет';
        balEl.textContent = 'Войти';
      }
    }
  }

  function getFilteredProducts() {
    const q = state.searchQuery.trim().toLowerCase();
    return state.products.filter((p) => {
      if (state.category !== 'all' && p.category !== state.category) return false;
      if (state.region !== 'all' && p.region !== state.region) return false;
      if (q && !`${p.title} ${p.subtitle} ${p.region}`.toLowerCase().includes(q)) return false;
      return true;
    });
  }

  function renderCatalog() {
    const grid = document.getElementById('productGrid');
    const empty = document.getElementById('emptyCatalog');
    const list = getFilteredProducts();

    if (!list.length) {
      grid.innerHTML = '';
      empty.hidden = false;
      return;
    }

    empty.hidden = true;
    grid.innerHTML = list
      .map(
        (p) => `
      <button type="button" class="product-card" data-product-id="${escapeHtml(p.id)}" id="product-${escapeHtml(p.id)}">
        <div class="product-media">
          <img src="${escapeHtml(p.image_url)}" alt="${escapeHtml(p.title)}" class="product-img" loading="lazy" />
          <span class="product-region-tag">${escapeHtml(p.region)}</span>
          ${p.badge ? `<span class="product-badge">${escapeHtml(p.badge)}</span>` : ''}
        </div>
        <div class="product-body">
          <h3 class="product-title">${escapeHtml(p.title)}</h3>
          <span class="product-eta">${p.delivery_type === 'account_topup' ? 'Пополнение' : 'Цифровой код'} · ${escapeHtml(p.delivery_eta)}</span>
          <div class="product-price-row">
            <span class="product-price">от ${formatMoney(p.min_prices)}</span>
            <span class="product-action-arrow" aria-hidden="true">→</span>
          </div>
        </div>
      </button>
    `
      )
      .join('');
  }

  function renderOrders() {
    const guestEl = document.getElementById('ordersGuestState');
    const listEl = document.getElementById('ordersList');
    const emptyEl = document.getElementById('emptyOrders');
    const refreshBtn = document.getElementById('refreshOrdersBtn');
    const badge = document.getElementById('ordersCountBadge');

    if (!state.authenticated) {
      if (guestEl) guestEl.hidden = false;
      if (refreshBtn) refreshBtn.hidden = true;
      listEl.innerHTML = '';
      emptyEl.hidden = true;
      if (badge) badge.hidden = true;
      return;
    }

    if (guestEl) guestEl.hidden = true;
    if (refreshBtn) refreshBtn.hidden = false;

    if (badge) {
      badge.textContent = String(state.orders.length);
      badge.hidden = state.orders.length === 0;
    }

    if (!state.orders.length) {
      listEl.innerHTML = '';
      emptyEl.hidden = false;
      return;
    }

    emptyEl.hidden = true;
    listEl.innerHTML = state.orders
      .map(
        (o) => `
      <button type="button" class="order-card" data-order-id="${escapeHtml(o.id)}">
        <div class="order-top">
          <span class="mono-id">${escapeHtml(o.id)}</span>
          <span class="status-pill status-${escapeHtml(o.status)}">${statusLabel(o.status)}</span>
        </div>
        <div class="order-mid">
          <span class="order-name">${escapeHtml(o.product_title)} · ${escapeHtml(o.sku_label)}</span>
          <span class="order-amount">${escapeHtml(o.payment_amount)} ${escapeHtml(o.payment_currency)}</span>
        </div>
        <div class="order-foot">
          <span>${formatDate(o.created_at)}</span>
          <span>${o.delivery_result?.code ? 'Открыть код →' : 'Детали чека →'}</span>
        </div>
      </button>
    `
      )
      .join('');
  }

  function txTypeLabel(type) {
    switch (type) {
      case 'topup':
        return 'Пополнение баланса';
      case 'referral_bonus':
        return 'Реферальный бонус';
      case 'referral_transfer':
        return 'Перевод бонусов';
      case 'purchase':
        return 'Оплата заказа';
      case 'refund':
        return 'Возврат за заказ';
      default:
        return type;
    }
  }

  function txStatusLabel(tx) {
    if (tx.status === 'pending') return 'Ожидает оплаты';
    if (tx.type === 'purchase') return 'Списано';
    return tx.status === 'completed' ? 'Зачислено' : tx.status;
  }

  function renderBalance() {
    const guestEl = document.getElementById('balanceGuestState');
    const authedEl = document.getElementById('balanceAuthedView');
    const refreshBtn = document.getElementById('refreshBalanceBtn');

    if (!state.authenticated || !state.user) {
      if (guestEl) guestEl.hidden = false;
      if (authedEl) authedEl.hidden = true;
      if (refreshBtn) refreshBtn.hidden = true;
      return;
    }

    if (guestEl) guestEl.hidden = true;
    if (authedEl) authedEl.hidden = false;
    if (refreshBtn) refreshBtn.hidden = false;

    const u = state.user;
    const mainBal = Number(u.balance_usd || 0);
    const bonusBal = Number(u.referral_balance_usd || 0);

    document.getElementById('balanceMainAmount').textContent = `$${mainBal.toFixed(2)}`;
    document.getElementById('balanceMainSub').textContent = `≈ ${formatUsdInSelected(mainBal)}`;
    document.getElementById('balanceBonusAmount').textContent = `$${bonusBal.toFixed(2)}`;

    const transferBtn = document.getElementById('transferBonusBtn');
    if (transferBtn) {
      transferBtn.hidden = bonusBal <= 0;
    }

    updateTopupPreview();

    const listEl = document.getElementById('walletTxList');
    const emptyEl = document.getElementById('emptyWalletTx');
    if (!state.walletTransactions.length) {
      listEl.innerHTML = '';
      emptyEl.hidden = false;
      return;
    }

    emptyEl.hidden = true;
    listEl.innerHTML = state.walletTransactions
      .map((tx) => {
        const amt = Number(tx.amount_usd || 0);
        const isDebit = amt < 0;
        const formattedAmt = isDebit ? `−$${Math.abs(amt).toFixed(2)}` : `+$${amt.toFixed(2)}`;
        return `
      <button type="button" class="tx-row" data-tx-id="${escapeHtml(tx.id)}">
        <div class="tx-left">
          <span class="tx-title">${escapeHtml(tx.description || txTypeLabel(tx.type))}</span>
          <span class="tx-meta">${escapeHtml(tx.id)} · ${formatDate(tx.created_at)}</span>
        </div>
        <div class="tx-right">
          <span class="tx-amount ${isDebit ? 'debit' : ''}">${formattedAmt}</span>
          <span class="status-pill ${tx.status === 'completed' ? 'status-delivered' : 'status-pending_payment'}">
            ${txStatusLabel(tx)}
          </span>
        </div>
      </button>
    `;
      })
      .join('');
  }

  const TOPUP_PRESETS = {
    stars: [50, 100, 250, 500],
    usdt: [5, 10, 25, 50],
    cryptobot: [5, 10, 25, 50],
  };

  function setTopupMethod(method, customPayAmount = null) {
    state.topupMethod = method;
    if (customPayAmount !== null && Number.isFinite(customPayAmount) && customPayAmount > 0) {
      state.topupPayAmount = customPayAmount;
    } else {
      state.topupPayAmount = method === 'stars' ? 100 : 10;
    }
    const input = document.getElementById('topupAmountInput');
    if (input) {
      input.value = String(state.topupPayAmount);
    }
    updateTopupPreview();
  }

  function prefillTopupForUsd(missingUsd) {
    const fx = state.meta?.fx || { RUB: 96.5, XTR: 52, USD: 1, USDT: 1 };
    const needed = Math.max(0.5, Number(missingUsd || 1));
    let payAmt;
    if (state.topupMethod === 'stars') {
      payAmt = Math.max(1, Math.ceil(needed * fx.XTR));
    } else if (state.topupMethod === 'usdt') {
      payAmt = Math.max(1, Math.ceil(needed * fx.USDT * 100) / 100);
    } else {
      payAmt = Math.max(1, Math.ceil(needed * 100) / 100);
    }
    setTopupMethod(state.topupMethod, payAmt);
  }

  function updateTopupPreview() {
    const fx = state.meta?.fx || { RUB: 96.5, XTR: 52, USD: 1, USDT: 1 };
    const method = state.topupMethod || 'stars';
    const rawPay = Number(state.topupPayAmount || (method === 'stars' ? 100 : 10));
    const payAmt = Number.isFinite(rawPay) && rawPay > 0 ? rawPay : method === 'stars' ? 100 : 10;

    // Rate badges on the 3 top-up gateway cards
    const rateStarsEl = document.getElementById('topupRateStars');
    const rateUsdtEl = document.getElementById('topupRateUsdt');
    if (rateStarsEl) rateStarsEl.textContent = `${fx.XTR} ★ / $1`;
    if (rateUsdtEl) rateUsdtEl.textContent = `${fx.USDT} USDT / $1`;

    const gw = state.meta?.gateways || {};
    const usdtProviderLabel = gw.usdt?.providerLabel || 'Heleket';
    const usdtNetwork = gw.usdt?.network || 'TRC20';

    const starsSub = document.getElementById('topupStarsSub');
    const usdtSub = document.getElementById('topupUsdtSub');
    const cbSub = document.getElementById('topupCryptoBotSub');
    if (starsSub) starsSub.textContent = gw.stars?.live ? 'Нативный инвойс Telegram Stars' : 'Sandbox-инвойс Telegram Stars';
    if (usdtSub) usdtSub.textContent = gw.usdt?.live ? `${usdtProviderLabel} · сеть ${usdtNetwork}` : `Sandbox (${usdtProviderLabel} · ${usdtNetwork})`;
    if (cbSub) cbSub.textContent = gw.cryptobot?.live ? 'USDT, TON, BTC и др. в @CryptoBot' : 'Sandbox-инвойс CryptoBot';

    document.querySelectorAll('#topupMethodsContainer .pay-option').forEach((btn) => {
      btn.classList.toggle('active', btn.dataset.topupMethod === method);
    });

    // Dynamic presets for current method
    const presetsEl = document.getElementById('topupPresets');
    const presets = TOPUP_PRESETS[method] || TOPUP_PRESETS.stars;
    if (presetsEl) {
      presetsEl.innerHTML = presets
        .map((val) => {
          const label = method === 'stars' ? `${val} ★` : method === 'usdt' ? `${val} USDT` : `$${val}`;
          return `<button type="button" class="preset-chip ${Number(payAmt) === val ? 'active' : ''}" data-amount="${val}">${label}</button>`;
        })
        .join('');
    }

    // Update input constraints & label
    const labelEl = document.getElementById('topupAmountLabel');
    const inputEl = document.getElementById('topupAmountInput');
    let creditUsd = 0;
    let payText = '';
    let rateNote = '';

    if (method === 'stars') {
      const stars = Math.max(1, Math.round(payAmt));
      creditUsd = Math.round((stars / fx.XTR + Number.EPSILON) * 100) / 100;
      payText = `${stars.toLocaleString('ru-RU')} ★`;
      rateNote = `Курс: ${fx.XTR} ★ = $1.00 (1 ★ ≈ $${(1 / fx.XTR).toFixed(4)})`;
      if (labelEl) labelEl.textContent = 'Количество Telegram Stars (★)';
      if (inputEl) {
        inputEl.min = '1';
        inputEl.max = '100000';
        inputEl.step = '1';
      }
    } else if (method === 'usdt') {
      const usdt = Math.max(1, Math.round((payAmt + Number.EPSILON) * 100) / 100);
      creditUsd = Math.round((usdt / fx.USDT + Number.EPSILON) * 100) / 100;
      payText = `${usdt.toFixed(2)} USDT`;
      rateNote = `Курс: ${fx.USDT} USDT = $1.00`;
      if (labelEl) labelEl.textContent = 'Сумма в USDT (1 – 5000)';
      if (inputEl) {
        inputEl.min = '1';
        inputEl.max = '5000';
        inputEl.step = '1';
      }
    } else {
      const usd = Math.max(1, Math.round((payAmt + Number.EPSILON) * 100) / 100);
      creditUsd = usd;
      payText = `$${usd.toFixed(2)} (CryptoBot)`;
      rateNote = 'Зачисление 1:1 в $ (оплата в USDT, TON, BTC и др. внутри @CryptoBot)';
      if (labelEl) labelEl.textContent = 'Сумма пополнения в USD ($1 – $5000)';
      if (inputEl) {
        inputEl.min = '1';
        inputEl.max = '5000';
        inputEl.step = '1';
      }
    }

    const payPrevEl = document.getElementById('topupPayPreview');
    const credPrevEl = document.getElementById('topupCreditPreview');
    const noteEl = document.getElementById('topupRateNote');
    if (payPrevEl) payPrevEl.textContent = payText;
    if (credPrevEl) credPrevEl.textContent = `+$${creditUsd.toFixed(2)} на баланс`;
    if (noteEl) noteEl.textContent = rateNote;

    const submitBtn = document.getElementById('submitTopupBtn');
    if (submitBtn) {
      submitBtn.textContent = `Пополнить за ${payText} (+$${creditUsd.toFixed(2)})`;
    }
  }

  function openTopupModal(tx, paymentInfo = null) {
    document.getElementById('receiptOrderId').textContent = tx.id;
    const body = document.getElementById('receiptBody');

    if (tx.status === 'completed') {
      const amt = Number(tx.amount_usd || 0);
      const isDebit = amt < 0;
      const bannerTitle = isDebit ? 'Оплата с баланса выполнена' : 'Баланс пополнен';
      const bannerSub = isDebit ? `Списано −$${Math.abs(amt).toFixed(2)}` : `Зачислено +$${amt.toFixed(2)}`;
      body.innerHTML = `
        <div class="receipt-status-banner delivered">
          <span class="receipt-status-title">${bannerTitle}</span>
          <span class="receipt-status-sub">${bannerSub}</span>
        </div>
        <div class="receipt-details">
          <div class="receipt-row"><span>Операция</span><span>${escapeHtml(tx.description || txTypeLabel(tx.type))}</span></div>
          ${tx.payment_method ? `<div class="receipt-row"><span>Способ</span><span>${escapeHtml(paymentMethodLabel(tx.payment_method))}</span></div>` : ''}
          <div class="receipt-row"><span>Сумма</span><span>${escapeHtml(tx.payment_amount || Math.abs(amt))} ${escapeHtml(tx.payment_currency || 'USD')}</span></div>
        </div>
      `;
    } else {
      const extId = String(tx.external_payment_id || '');
      const isSandbox =
        extId.startsWith('stars_sim_') ||
        extId.startsWith('usdt_sim_') ||
        extId.startsWith('cb_sim_');

      body.innerHTML = `
        <div class="receipt-status-banner pending">
          <span class="receipt-status-title">Ожидает подтверждения пополнения</span>
          <span class="receipt-status-sub">${escapeHtml(tx.payment_amount)} ${escapeHtml(tx.payment_currency)} → +$${Number(tx.amount_usd).toFixed(2)} на баланс</span>
        </div>
        <div class="receipt-details">
          <div class="receipt-row"><span>Операция</span><span>${escapeHtml(tx.description)}</span></div>
          <div class="receipt-row"><span>Способ</span><span>${escapeHtml(paymentMethodLabel(tx.payment_method))}</span></div>
        </div>
        ${
          isSandbox
            ? `
          <div class="sandbox-box">
            <p>${escapeHtml(paymentInfo?.note || 'Шлюз работает в Sandbox-режиме. Нажмите кнопку ниже, чтобы сэмулировать оплату и зачислить $ на баланс.')}</p>
            <button type="button" class="btn btn-emerald btn-block" id="simulateTopupPayBtn">
              Подтвердить оплату ${escapeHtml(tx.payment_amount)} ${escapeHtml(tx.payment_currency)} (+$${Number(tx.amount_usd).toFixed(2)})
            </button>
          </div>
        `
            : `
          <div class="sandbox-box">
            <p>Оплатите счёт в открывшемся окне Telegram / USDT-шлюза / CryptoBot. После подтверждения баланс обновится автоматически.</p>
            ${
              tx.payment_url
                ? `<a href="${escapeHtml(tx.payment_url)}" target="_blank" rel="noopener" class="btn btn-primary btn-block" style="text-decoration:none;margin-bottom:8px;">Открыть счёт на оплату</a>`
                : ''
            }
            <button type="button" class="btn btn-secondary btn-block" id="refreshTopupStatusBtn">Проверить пополнение</button>
          </div>
        `
        }
      `;

      const simBtn = document.getElementById('simulateTopupPayBtn');
      if (simBtn) {
        simBtn.addEventListener('click', async () => {
          simBtn.disabled = true;
          simBtn.textContent = 'Зачисляем на баланс...';
          try {
            const res = await apiFetch(`/api/wallet/topup/${encodeURIComponent(tx.id)}/simulate-pay`, {
              method: 'POST',
            });
            await loadWallet();
            haptic('success');
            openTopupModal(res.transaction);
            showToast(`Баланс пополнен на +$${Number(res.transaction.amount_usd).toFixed(2)}`);
          } catch (err) {
            showToast(err.message);
            simBtn.disabled = false;
          }
        });
      }

      const checkBtn = document.getElementById('refreshTopupStatusBtn');
      if (checkBtn) {
        checkBtn.addEventListener('click', async () => {
          await loadWallet();
          const updated = state.walletTransactions.find((x) => x.id === tx.id);
          if (updated) openTopupModal(updated);
        });
      }
    }

    document.getElementById('receiptBackdrop').hidden = false;
  }

  async function submitTopup() {
    if (!state.authenticated) {
      openAuthModal('login', 'Войдите в личный кабинет, чтобы пополнить баланс.');
      return;
    }

    const payAmount = Number(document.getElementById('topupAmountInput').value);
    if (!Number.isFinite(payAmount) || payAmount < 1) {
      showToast('Укажите корректную сумму пополнения');
      return;
    }

    const btn = document.getElementById('submitTopupBtn');
    btn.disabled = true;
    const prevText = btn.textContent;
    btn.textContent = 'Создаём счёт...';

    try {
      const payload =
        state.topupMethod === 'stars'
          ? { paymentMethod: 'stars', starsAmount: Math.round(payAmount) }
          : { paymentMethod: state.topupMethod, payAmount };

      const result = await apiFetch('/api/wallet/topup', {
        method: 'POST',
        body: JSON.stringify(payload),
      });

      state.walletTransactions.unshift(result.transaction);
      renderBalance();

      if (result.payment?.method === 'stars' && result.payment?.invoiceUrl && tg?.openInvoice) {
        tg.openInvoice(result.payment.invoiceUrl, async (status) => {
          if (status === 'paid') {
            haptic('success');
            await loadWallet();
            showToast('Баланс успешно пополнен!');
          } else {
            openTopupModal(result.transaction, result.payment);
          }
        });
        return;
      }

      if (result.payment?.invoiceUrl && result.payment?.mode === 'live') {
        if (tg?.openTelegramLink && result.payment.invoiceUrl.startsWith('https://t.me/')) {
          tg.openTelegramLink(result.payment.invoiceUrl);
        } else if (tg?.openLink) {
          tg.openLink(result.payment.invoiceUrl);
        } else {
          window.open(result.payment.invoiceUrl, '_blank', 'noopener');
        }
      }

      haptic('light');
      openTopupModal(result.transaction, result.payment);
    } catch (err) {
      haptic('error');
      showToast(err.message);
    } finally {
      btn.disabled = false;
      btn.textContent = prevText;
    }
  }

  async function transferReferralBonus() {
    try {
      const res = await apiFetch('/api/wallet/transfer-referral', { method: 'POST' });
      await loadWallet();
      haptic('success');
      showToast(`Переведено $${Number(res.transaction.amount_usd).toFixed(2)} на основной баланс`);
    } catch (err) {
      showToast(err.message);
    }
  }

  function renderProfile() {
    const guestView = document.getElementById('profileGuestView');
    const authedView = document.getElementById('profileAuthedView');

    if (!state.authenticated || !state.user) {
      if (guestView) guestView.hidden = false;
      if (authedView) authedView.hidden = true;
      return;
    }

    if (guestView) guestView.hidden = true;
    if (authedView) authedView.hidden = false;

    const u = state.user;
    const identity = u.email ? u.email : u.username ? `@${u.username}` : 'Telegram';

    document.getElementById('profileAvatar').textContent = (u.first_name || 'U').charAt(0).toUpperCase();
    document.getElementById('profileName').textContent = `${u.first_name} ${u.last_name || ''}`.trim();
    document.getElementById('profileMeta').textContent = `${identity} · ID ${u.telegram_id}`;

    const badgeEl = document.getElementById('profileAuthBadge');
    if (badgeEl) {
      badgeEl.textContent = u.auth_provider === 'telegram' || state.authMode === 'telegram' ? 'Telegram' : 'Email';
    }

    const logoutBtn = document.getElementById('logoutBtn');
    if (logoutBtn) {
      logoutBtn.hidden = state.authMode !== 'web';
    }

    document.getElementById('profileBalance').textContent = `$${Number(u.balance_usd || 0).toFixed(2)}`;
    document.getElementById('profileBalanceSub').textContent = `≈ ${formatUsdInSelected(u.balance_usd || 0)} · подробнее во вкладке «Баланс»`;

    document.getElementById('refPctBadge').textContent = `+${state.meta?.referralBonusPct || 3}% с заказа`;
    document.getElementById('refCountValue').textContent = String(u.referral_count || 0);
    document.getElementById('refEarningsValue').textContent = `$${Number(u.referral_earnings_usd || 0).toFixed(2)}`;
    document.getElementById('refLinkInput').value = u.referral_link || '';
  }

  function renderGatewayStatusList() {
    const gw = state.meta?.gateways || {};
    const usdtProviderLabel = gw.usdt?.providerLabel || 'Heleket';
    const usdtNetwork = gw.usdt?.network || 'TRC20';
    const statusList = document.getElementById('gatewayStatusList');
    if (!statusList) return;

    statusList.innerHTML = `
      <li>
        <span>Telegram Stars (XTR)</span>
        <span class="status-pill ${gw.stars?.live ? 'status-delivered' : 'status-pending_payment'}">
          ${gw.stars?.live ? 'Live Bot API' : 'Sandbox (нужен BOT_TOKEN)'}
        </span>
      </li>
      <li>
        <span>USDT (${escapeHtml(usdtProviderLabel)} · ${escapeHtml(usdtNetwork)})</span>
        <span class="status-pill ${gw.usdt?.live ? 'status-delivered' : 'status-pending_payment'}">
          ${gw.usdt?.live ? `Live ${escapeHtml(usdtProviderLabel)}` : 'Sandbox (нужны ключи USDT)'}
        </span>
      </li>
      <li>
        <span>CryptoBot (Crypto Pay API)</span>
        <span class="status-pill ${gw.cryptobot?.live ? 'status-delivered' : 'status-pending_payment'}">
          ${gw.cryptobot?.live ? 'Live Crypto Pay' : 'Sandbox (нужен CRYPTOBOT_TOKEN)'}
        </span>
      </li>
      <li>
        <span>Поставщик выдачи</span>
        <span class="mono-id">${escapeHtml(state.meta?.supplierName || 'mock')}</span>
      </li>
    `;
  }

  function updateAdminRateHints() {
    const xtr = Number(document.getElementById('adminRateXtr')?.value || state.meta?.fx?.XTR || 52);
    const usdt = Number(document.getElementById('adminRateUsdt')?.value || state.meta?.fx?.USDT || 1);
    const xtrHint = document.getElementById('adminRateXtrHint');
    const usdtHint = document.getElementById('adminRateUsdtHint');
    if (xtrHint && Number.isFinite(xtr) && xtr > 0) {
      xtrHint.textContent = `100 ★ = $${(100 / xtr).toFixed(2)} на баланс`;
    }
    if (usdtHint && Number.isFinite(usdt) && usdt > 0) {
      usdtHint.textContent = `10 USDT = $${(10 / usdt).toFixed(2)} на баланс`;
    }
  }

  function renderAdminRates() {
    const fx = state.adminData?.fx || state.meta?.fx || { XTR: 52, USDT: 1, RUB: 96.5 };
    const xtrInput = document.getElementById('adminRateXtr');
    const usdtInput = document.getElementById('adminRateUsdt');
    const rubInput = document.getElementById('adminRateRub');
    if (xtrInput) xtrInput.value = String(fx.XTR);
    if (usdtInput) usdtInput.value = String(fx.USDT);
    if (rubInput) rubInput.value = String(fx.RUB);
    updateAdminRateHints();
  }

  function renderAdminAccess() {
    const deniedEl = document.getElementById('adminAccessDenied');
    const authedEl = document.getElementById('adminAuthedView');
    const refreshBtn = document.getElementById('refreshAdminBtn');
    const loginBtn = document.getElementById('openAuthFromAdminBtn');
    const deniedText = document.getElementById('adminDeniedText');

    const isAdmin = Boolean(state.authenticated && state.user?.is_admin);
    if (deniedEl) deniedEl.hidden = isAdmin;
    if (authedEl) authedEl.hidden = !isAdmin;
    if (refreshBtn) refreshBtn.hidden = !isAdmin;

    if (!isAdmin) {
      if (loginBtn) loginBtn.hidden = state.authenticated;
      if (deniedText) {
        deniedText.textContent = state.authenticated
          ? 'У вашего аккаунта нет прав администратора. Добавьте свой email в ADMIN_EMAILS или Telegram ID в ADMIN_IDS в файле .env.'
          : 'Войдите под аккаунтом администратора (укажите Telegram ID в ADMIN_IDS или email в ADMIN_EMAILS в .env), чтобы управлять курсами, наценками и статистикой.';
      }
      return;
    }

    renderAdminRates();
    renderGatewayStatusList();
  }

  function renderAdmin() {
    renderAdminAccess();
    if (!state.adminData) return;
    const { metrics, products, recentOrders } = state.adminData;

    document.getElementById('kpiGmv').textContent = `$${Number(metrics.gmv_usd).toFixed(2)}`;
    document.getElementById('kpiProfit').textContent = `$${Number(metrics.net_profit_usd).toFixed(2)}`;
    document.getElementById('kpiOrders').textContent = String(metrics.delivered_orders);
    document.getElementById('kpiMargin').textContent = `${Number(metrics.avg_margin_pct).toFixed(1)}%`;

    const markupList = document.getElementById('adminMarkupList');
    markupList.innerHTML = products
      .map(
        (p) => `
      <div class="markup-row">
        <div class="markup-info">
          <div class="markup-name">${escapeHtml(p.title)}</div>
          <div class="markup-sub">${escapeHtml(p.region)} · ${escapeHtml(p.category)}</div>
        </div>
        <div class="markup-controls">
          <input type="number" min="0" max="100" step="0.5" value="${p.markup_pct}" class="markup-input" data-markup-input="${escapeHtml(p.id)}" aria-label="Наценка для ${escapeHtml(p.title)}" />
          <button type="button" class="btn btn-secondary btn-sm" data-save-markup="${escapeHtml(p.id)}">Ок</button>
        </div>
      </div>
    `
      )
      .join('');

    const ordersEl = document.getElementById('adminOrdersList');
    if (!recentOrders.length) {
      ordersEl.innerHTML = '<p class="muted-note">Заказов пока нет — оформите тестовую покупку на витрине.</p>';
      return;
    }

    ordersEl.innerHTML = recentOrders
      .map(
        (o) => `
      <div class="admin-order-row">
        <div>
          <strong>${escapeHtml(o.product_title)}</strong> (${escapeHtml(o.sku_label)})<br/>
          <span class="mono-id">${escapeHtml(o.id)} · ${escapeHtml(o.first_name || o.user_id)}</span>
        </div>
        <div style="text-align:right">
          <strong>$${Number(o.retail_usd).toFixed(2)}</strong><br/>
          <span class="text-emerald">+$${Number(o.net_profit_usd).toFixed(2)} маржа</span>
        </div>
      </div>
    `
      )
      .join('');
  }

  // --- Checkout Sheet Logic ---
  async function openCheckout(productId) {
    const product = state.products.find((p) => p.id === productId);
    if (!product || !product.skus.length) return;

    haptic('light');
    state.selectedProduct = product;
    state.selectedSku = product.skus[Math.min(1, product.skus.length - 1)] || product.skus[0];
    state.selectedPaymentMethod = 'balance';
    state.appliedPromoCode = '';
    state.activeQuote = null;

    document.getElementById('sheetRegion').textContent = product.region;
    document.getElementById('sheetImage').src = product.image_url;
    document.getElementById('sheetImage').alt = product.title;
    document.getElementById('sheetProductTitle').textContent = product.title;
    document.getElementById('sheetProductSubtitle').textContent = product.subtitle;
    document.getElementById('sheetDeliveryType').textContent =
      product.delivery_type === 'account_topup' ? 'Прямое пополнение аккаунта' : 'Официальный цифровой код';
    document.getElementById('sheetDeliveryEta').textContent = product.delivery_eta;
    document.getElementById('sheetInstructions').textContent = product.instructions;

    const promoInput = document.getElementById('promoInput');
    promoInput.value = '';
    const promoFeedback = document.getElementById('promoFeedback');
    promoFeedback.hidden = true;

    renderSkuGrid();
    renderDynamicInputs(product);
    await refreshQuote();

    document.getElementById('checkoutBackdrop').hidden = false;
  }

  function closeCheckout() {
    document.getElementById('checkoutBackdrop').hidden = true;
  }

  function renderSkuGrid() {
    const product = state.selectedProduct;
    if (!product) return;
    const grid = document.getElementById('skuGrid');
    grid.innerHTML = product.skus
      .map(
        (sku) => `
      <button type="button" class="sku-btn ${state.selectedSku?.id === sku.id ? 'active' : ''}" data-sku-id="${escapeHtml(sku.id)}">
        ${sku.badge ? `<span class="sku-tag">${escapeHtml(sku.badge)}</span>` : ''}
        <span class="sku-label">${escapeHtml(sku.label)}</span>
        <span class="sku-price">${formatMoney(sku.prices)}</span>
      </button>
    `
      )
      .join('');
  }

  function renderDynamicInputs(product) {
    const container = document.getElementById('dynamicInputsContainer');
    const schema = product.input_schema || [];
    container.innerHTML = schema
      .map((field) => {
        const inputId = `field-${field.name}`;
        if (field.type === 'select') {
          const opts = (field.options || [])
            .map((opt) => `<option value="${escapeHtml(opt)}">${escapeHtml(opt)}</option>`)
            .join('');
          return `
            <div class="input-group">
              <label for="${inputId}">${escapeHtml(field.label)}</label>
              <select id="${inputId}" name="${escapeHtml(field.name)}" class="select-input">${opts}</select>
              ${field.hint ? `<p class="input-hint">${escapeHtml(field.hint)}</p>` : ''}
            </div>
          `;
        }
        return `
          <div class="input-group">
            <label for="${inputId}">${escapeHtml(field.label)}${field.required ? ' *' : ''}</label>
            <input
              type="${escapeHtml(field.type || 'text')}"
              id="${inputId}"
              name="${escapeHtml(field.name)}"
              class="text-input"
              placeholder="${escapeHtml(field.placeholder || '')}"
              ${field.required ? 'required' : ''}
            />
            ${field.hint ? `<p class="input-hint">${escapeHtml(field.hint)}</p>` : ''}
          </div>
        `;
      })
      .join('');
  }

  async function refreshQuote() {
    if (!state.selectedProduct || !state.selectedSku) return;
    try {
      const qs = new URLSearchParams({
        productId: state.selectedProduct.id,
        skuId: state.selectedSku.id,
      });
      if (state.appliedPromoCode) {
        qs.set('promoCode', state.appliedPromoCode);
      }
      const { quote, promoError } = await apiFetch(`/api/quote?${qs.toString()}`);

      state.activeQuote = quote;

      const fb = document.getElementById('promoFeedback');
      if (promoError) {
        fb.textContent = promoError;
        fb.className = 'field-feedback err';
        fb.hidden = false;
      } else if (quote.appliedPromo) {
        fb.textContent = `Промокод ${quote.appliedPromo} применён (−${quote.discountPct}%)`;
        fb.className = 'field-feedback ok';
        fb.hidden = false;
      } else {
        fb.hidden = true;
      }

      // Balance checkout card
      document.getElementById('payPriceBalance').textContent = `$${quote.finalUsd.toFixed(2)}`;
      const cardEl = document.getElementById('balanceCheckoutCard');
      const balSub = document.getElementById('payBalanceSub');
      const submitBtn = document.getElementById('submitOrderBtn');

      if (!state.authenticated || !state.user) {
        if (cardEl) cardEl.classList.remove('insufficient');
        if (balSub) balSub.textContent = 'Войдите в кабинет — баланс пополняется через Stars, USDT и CryptoBot';
        submitBtn.textContent = `Войти и оплатить ($${quote.finalUsd.toFixed(2)})`;
      } else {
        const available = Number(state.user.balance_usd || 0);
        const missing = Math.round((quote.finalUsd - available + Number.EPSILON) * 100) / 100;
        if (missing <= 0) {
          if (cardEl) cardEl.classList.remove('insufficient');
          if (balSub) balSub.textContent = `Доступно: $${available.toFixed(2)} · мгновенная выдача`;
          submitBtn.textContent = `Оплатить с баланса ($${quote.finalUsd.toFixed(2)})`;
        } else {
          if (cardEl) cardEl.classList.add('insufficient');
          if (balSub) balSub.textContent = `На балансе $${available.toFixed(2)} · не хватает $${missing.toFixed(2)}`;
          submitBtn.textContent = `Пополнить баланс на $${missing.toFixed(2)}`;
        }
      }

      // Summary box
      document.getElementById('summaryItemLabel').textContent = `${state.selectedProduct.title} · ${state.selectedSku.label}`;
      const discRow = document.getElementById('summaryDiscountRow');
      if (quote.discountUsd > 0) {
        discRow.hidden = false;
        document.getElementById('summaryDiscountVal').textContent = `-$${quote.discountUsd.toFixed(2)}`;
      } else {
        discRow.hidden = true;
      }

      document.getElementById('summaryTotalVal').textContent = `$${quote.finalUsd.toFixed(2)} (≈ ${quote.prices.RUB.toLocaleString('ru-RU')} ₽)`;
    } catch (err) {
      showToast(err.message);
    }
  }

  function collectTargetPayload() {
    const payload = {};
    const container = document.getElementById('dynamicInputsContainer');
    container.querySelectorAll('input, select').forEach((el) => {
      if (el.name) {
        payload[el.name] = el.value.trim();
      }
    });
    return payload;
  }

  async function submitOrder() {
    const btn = document.getElementById('submitOrderBtn');
    if (!state.selectedProduct || !state.selectedSku) return;

    if (!state.authenticated) {
      openAuthModal('register', 'Войдите или зарегистрируйтесь, чтобы оформить заказ с внутреннего баланса.');
      return;
    }

    // If user balance is below order total, jump directly to Balance tab pre-filled with shortfall!
    if (state.activeQuote && state.user) {
      const available = Number(state.user.balance_usd || 0);
      const missing = Math.round((state.activeQuote.finalUsd - available + Number.EPSILON) * 100) / 100;
      if (missing > 0) {
        closeCheckout();
        prefillTopupForUsd(missing);
        switchTab('balance');
        showToast(`Пополните баланс на $${missing.toFixed(2)} через Stars, USDT или CryptoBot`);
        return;
      }
    }

    const targetPayload = collectTargetPayload();
    btn.disabled = true;
    const prevText = btn.textContent;
    btn.textContent = 'Списываем с баланса...';

    try {
      const result = await apiFetch('/api/orders', {
        method: 'POST',
        body: JSON.stringify({
          productId: state.selectedProduct.id,
          skuId: state.selectedSku.id,
          targetPayload,
          paymentMethod: 'balance',
          promoCode: state.appliedPromoCode || null,
        }),
      });

      if (result.wallet && state.user) {
        state.user.balance_usd = result.wallet.balance_usd;
        state.user.referral_balance_usd = result.wallet.referral_balance_usd;
        renderHeader();
        renderBalance();
        renderProfile();
        loadWallet();
      }

      upsertLocalOrder(result.order);
      renderOrders();

      closeCheckout();
      haptic('success');
      openReceiptModal(result.order, result.payment);
    } catch (err) {
      haptic('error');
      showToast(err.message);
    } finally {
      btn.disabled = false;
      btn.textContent = prevText;
    }
  }

  function upsertLocalOrder(order) {
    const idx = state.orders.findIndex((o) => o.id === order.id);
    if (idx >= 0) {
      state.orders[idx] = order;
    } else {
      state.orders.unshift(order);
    }
  }

  async function refreshSingleOrderAndOpen(orderId) {
    const { order } = await apiFetch(`/api/orders/${encodeURIComponent(orderId)}`);
    upsertLocalOrder(order);
    renderOrders();
    openReceiptModal(order);
  }

  // --- Receipt & Sandbox Confirmation Modal ---
  function openReceiptModal(order, paymentInfo = null) {
    document.getElementById('receiptOrderId').textContent = order.id;
    const body = document.getElementById('receiptBody');
    const res = order.delivery_result || {};

    if (order.status === 'delivered') {
      const codeBlock =
        res.type === 'redeem_code' && res.code
          ? `
          <div class="code-vault">
            <span class="code-vault-label">Ваш цифровой код (${escapeHtml(res.region || '')})</span>
            <span class="code-vault-value" id="deliveredCodeText">${escapeHtml(res.code)}</span>
            <button type="button" class="btn btn-primary btn-sm" id="copyDeliveredCodeBtn">Скопировать код</button>
          </div>
        `
          : `
          <div class="code-vault">
            <span class="code-vault-label">Зачисление выполнено</span>
            <span class="code-vault-value">${escapeHtml(res.creditedValue || order.sku_label)}</span>
            <span class="muted-note">Аккаунт: <code>${escapeHtml(res.targetAccount || '—')}</code>${res.server ? ` (${escapeHtml(res.server)})` : ''}</span>
          </div>
        `;

      body.innerHTML = `
        <div class="receipt-status-banner delivered">
          <span class="receipt-status-title">Заказ успешно выполнен</span>
          <span class="receipt-status-sub">Выдано поставщиком ${escapeHtml(order.supplier_name || 'KämilPay')}</span>
        </div>
        ${codeBlock}
        <div class="receipt-details">
          <div class="receipt-row"><span>Товар</span><span>${escapeHtml(order.product_title)} · ${escapeHtml(order.sku_label)}</span></div>
          <div class="receipt-row"><span>Способ</span><span>${escapeHtml(paymentMethodLabel(order.payment_method))}</span></div>
          <div class="receipt-row"><span>Оплата</span><span>${escapeHtml(order.payment_amount)} ${escapeHtml(order.payment_currency)}</span></div>
          ${order.promo_code ? `<div class="receipt-row"><span>Промокод</span><span>${escapeHtml(order.promo_code)}</span></div>` : ''}
          ${order.supplier_tx_id ? `<div class="receipt-row"><span>ID транзакции</span><span class="mono-id">${escapeHtml(order.supplier_tx_id)}</span></div>` : ''}
        </div>
        ${res.instructions ? `<p class="instructions-note">${escapeHtml(res.instructions)}</p>` : ''}
      `;

      const copyBtn = document.getElementById('copyDeliveredCodeBtn');
      if (copyBtn && res.code) {
        copyBtn.addEventListener('click', () => copyText(res.code, 'Код активации скопирован'));
      }
    } else {
      const extId = String(order.external_payment_id || '');
      const isSandbox =
        extId.startsWith('stars_sim_') ||
        extId.startsWith('usdt_sim_') ||
        extId.startsWith('cb_sim_');

      body.innerHTML = `
        <div class="receipt-status-banner pending">
          <span class="receipt-status-title">Ожидает подтверждения оплаты</span>
          <span class="receipt-status-sub">Сумма: ${escapeHtml(order.payment_amount)} ${escapeHtml(order.payment_currency)}</span>
        </div>
        <div class="receipt-details">
          <div class="receipt-row"><span>Товар</span><span>${escapeHtml(order.product_title)} · ${escapeHtml(order.sku_label)}</span></div>
          <div class="receipt-row"><span>Способ</span><span>${escapeHtml(paymentMethodLabel(order.payment_method))}</span></div>
        </div>
        ${
          isSandbox
            ? `
          <div class="sandbox-box">
            <p>${escapeHtml(paymentInfo?.note || 'Шлюз работает в Sandbox-режиме (без боевого токена в .env). Нажмите кнопку ниже, чтобы сэмулировать успешный webhook/оплату и сразу получить товар.')}</p>
            <button type="button" class="btn btn-emerald btn-block" id="simulatePayBtn" data-order-id="${escapeHtml(order.id)}">
              Подтвердить тестовую оплату (${escapeHtml(order.payment_amount)} ${escapeHtml(order.payment_currency)})
            </button>
          </div>
        `
            : `
          <div class="sandbox-box">
            <p>Оплатите счёт в открывшемся окне Telegram / USDT-шлюза / CryptoBot. Как только платёж подтвердится, товар появится здесь и придёт сообщением от бота.</p>
            ${
              order.payment_url
                ? `<a href="${escapeHtml(order.payment_url)}" target="_blank" rel="noopener" class="btn btn-primary btn-block" style="text-decoration:none;margin-bottom:8px;">Открыть счёт на оплату</a>`
                : ''
            }
            <button type="button" class="btn btn-secondary btn-block" id="checkOrderStatusBtn" data-order-id="${escapeHtml(order.id)}">
              Проверить статус оплаты
            </button>
          </div>
        `
        }
      `;

      const simBtn = document.getElementById('simulatePayBtn');
      if (simBtn) {
        simBtn.addEventListener('click', async () => {
          simBtn.disabled = true;
          simBtn.textContent = 'Подтверждаем и выдаём товар...';
          try {
            const { order: delivered } = await apiFetch(`/api/orders/${encodeURIComponent(order.id)}/simulate-pay`, {
              method: 'POST',
            });
            upsertLocalOrder(delivered);
            renderOrders();
            haptic('success');
            openReceiptModal(delivered);
          } catch (err) {
            showToast(err.message);
            simBtn.disabled = false;
          }
        });
      }

      const checkBtn = document.getElementById('checkOrderStatusBtn');
      if (checkBtn) {
        checkBtn.addEventListener('click', () => refreshSingleOrderAndOpen(order.id));
      }
    }

    document.getElementById('receiptBackdrop').hidden = false;
  }

  function closeReceiptModal() {
    document.getElementById('receiptBackdrop').hidden = true;
  }

  // --- Auth (Login / Register / Logout) ---
  function setAuthFormMode(scope, mode) {
    state.authFormMode[scope] = mode;
    const isRegister = mode === 'register';

    document.querySelectorAll(`.auth-tab[data-auth-scope="${scope}"]`).forEach((btn) => {
      btn.classList.toggle('active', btn.dataset.authMode === mode);
    });

    const prefix = scope === 'modal' ? 'modalAuth' : 'profileAuth';
    const nameGroup = document.getElementById(`${prefix}NameGroup`);
    const passInput = document.getElementById(`${prefix}Password`);
    const submitBtn = document.getElementById(`${prefix}SubmitBtn`);
    const errEl = document.getElementById(`${prefix}Error`);

    if (nameGroup) nameGroup.hidden = !isRegister;
    if (passInput) passInput.autocomplete = isRegister ? 'new-password' : 'current-password';
    if (submitBtn) submitBtn.textContent = isRegister ? 'Создать личный кабинет' : 'Войти в кабинет';
    if (errEl) errEl.hidden = true;
  }

  function openAuthModal(mode = 'login', subtitle = '') {
    setAuthFormMode('modal', mode);
    const subEl = document.getElementById('authModalSubtitle');
    if (subEl && subtitle) {
      subEl.textContent = subtitle;
    }
    const errEl = document.getElementById('modalAuthError');
    if (errEl) errEl.hidden = true;
    document.getElementById('authBackdrop').hidden = false;
  }

  function closeAuthModal() {
    document.getElementById('authBackdrop').hidden = true;
  }

  async function handleAuthSubmit(scope, event) {
    event.preventDefault();
    const mode = state.authFormMode[scope] || 'login';
    const prefix = scope === 'modal' ? 'modalAuth' : 'profileAuth';

    const email = document.getElementById(`${prefix}Email`).value.trim();
    const password = document.getElementById(`${prefix}Password`).value;
    const firstName = document.getElementById(`${prefix}Name`)?.value.trim() || '';
    const errEl = document.getElementById(`${prefix}Error`);
    const submitBtn = document.getElementById(`${prefix}SubmitBtn`);

    errEl.hidden = true;
    submitBtn.disabled = true;
    const prevText = submitBtn.textContent;
    submitBtn.textContent = mode === 'register' ? 'Создаём аккаунт...' : 'Выполняем вход...';

    try {
      const endpoint = mode === 'register' ? '/api/auth/register' : '/api/auth/login';
      const payload = mode === 'register' ? { email, password, firstName } : { email, password };
      const res = await apiFetch(endpoint, {
        method: 'POST',
        body: JSON.stringify(payload),
      });

      document.getElementById(`${prefix}Password`).value = '';
      closeAuthModal();
      await loadBootstrap();
      haptic('success');
      showToast(
        mode === 'register'
          ? `Личный кабинет создан, ${res.user.first_name}!`
          : `С возвращением, ${res.user.first_name}!`
      );
    } catch (err) {
      haptic('error');
      errEl.textContent = err.message;
      errEl.hidden = false;
    } finally {
      submitBtn.disabled = false;
      submitBtn.textContent = prevText;
    }
  }

  async function handleLogout() {
    try {
      await apiFetch('/api/auth/logout', { method: 'POST' });
      state.authenticated = false;
      state.authMode = 'guest';
      state.user = null;
      state.orders = [];
      state.walletTransactions = [];
      state.adminData = null;
      await loadBootstrap();
      haptic('light');
      showToast('Вы вышли из личного кабинета');
    } catch (err) {
      showToast(err.message);
    }
  }

  // --- Navigation ---
  function switchTab(tabName) {
    state.activeTab = tabName;
    document.querySelectorAll('.tab-view').forEach((sec) => {
      sec.hidden = sec.id !== `view-${tabName}`;
    });
    document.querySelectorAll('.nav-item').forEach((btn) => {
      btn.classList.toggle('active', btn.dataset.tab === tabName);
    });
    haptic('light');

    if (tabName === 'admin') {
      loadAdminStats();
    } else if (tabName === 'balance') {
      renderBalance();
      if (state.authenticated) {
        loadWallet();
      }
    } else if (tabName === 'orders' && state.authenticated) {
      apiFetch('/api/orders')
        .then((d) => {
          state.orders = d.orders;
          renderOrders();
        })
        .catch(() => {});
    }
  }

  // --- Event Listeners ---
  function bindEvents() {
    // Currency switcher
    document.querySelectorAll('.cur-btn').forEach((btn) => {
      btn.addEventListener('click', () => {
        state.currency = btn.dataset.currency;
        document.querySelectorAll('.cur-btn').forEach((b) => b.classList.toggle('active', b === btn));
        renderHeader();
        renderCatalog();
        renderBalance();
        renderProfile();
        if (!document.getElementById('checkoutBackdrop').hidden) {
          renderSkuGrid();
        }
      });
    });

    // Theme toggle
    document.getElementById('themeToggleBtn').addEventListener('click', () => {
      const current = document.documentElement.getAttribute('data-theme');
      setTheme(current === 'dark' ? 'light' : 'dark');
    });

    // Header balance/account chip -> Balance tab or Login modal
    document.getElementById('headerBalanceBtn').addEventListener('click', () => {
      if (state.authenticated) {
        switchTab('balance');
      } else {
        openAuthModal('login', 'Войдите или создайте личный аккаунт, чтобы оформлять заказы и управлять балансом.');
      }
    });

    // Auth tabs & forms
    document.querySelectorAll('.auth-tab').forEach((btn) => {
      btn.addEventListener('click', () => {
        setAuthFormMode(btn.dataset.authScope, btn.dataset.authMode);
      });
    });

    document.getElementById('profileAuthForm').addEventListener('submit', (e) => handleAuthSubmit('profile', e));
    document.getElementById('modalAuthForm').addEventListener('submit', (e) => handleAuthSubmit('modal', e));
    document.getElementById('closeAuthModalBtn').addEventListener('click', closeAuthModal);
    document.getElementById('authBackdrop').addEventListener('click', (e) => {
      if (e.target.id === 'authBackdrop') closeAuthModal();
    });
    document.getElementById('openAuthFromOrdersBtn').addEventListener('click', () => {
      openAuthModal('login', 'Войдите в свой аккаунт, чтобы увидеть историю заказов и купленные коды.');
    });
    document.getElementById('openAuthFromBalanceBtn').addEventListener('click', () => {
      openAuthModal('login', 'Войдите в свой аккаунт, чтобы пополнить баланс и видеть историю операций.');
    });
    document.getElementById('openAuthFromAdminBtn').addEventListener('click', () => {
      openAuthModal('login', 'Войдите в аккаунт администратора для доступа к разделу «Управление».');
    });
    document.getElementById('logoutBtn').addEventListener('click', handleLogout);

    // Balance tab actions
    document.getElementById('refreshBalanceBtn').addEventListener('click', async () => {
      await loadWallet();
      showToast('Баланс обновлён');
    });
    document.getElementById('transferBonusBtn').addEventListener('click', transferReferralBonus);
    document.getElementById('goBalanceFromProfileBtn').addEventListener('click', () => switchTab('balance'));

    document.getElementById('topupPresets').addEventListener('click', (e) => {
      const btn = e.target.closest('.preset-chip');
      if (!btn) return;
      const val = Number(btn.dataset.amount);
      if (!Number.isFinite(val)) return;
      state.topupPayAmount = val;
      document.getElementById('topupAmountInput').value = String(val);
      updateTopupPreview();
    });

    document.getElementById('topupAmountInput').addEventListener('input', (e) => {
      const val = Number(e.target.value);
      if (Number.isFinite(val) && val > 0) {
        state.topupPayAmount = val;
        updateTopupPreview();
      }
    });

    document.getElementById('topupMethodsContainer').addEventListener('click', (e) => {
      const btn = e.target.closest('.pay-option');
      if (!btn) return;
      setTopupMethod(btn.dataset.topupMethod);
    });

    document.getElementById('submitTopupBtn').addEventListener('click', submitTopup);

    document.getElementById('walletTxList').addEventListener('click', (e) => {
      const row = e.target.closest('.tx-row');
      if (!row) return;
      const tx = state.walletTransactions.find((x) => x.id === row.dataset.txId);
      if (tx) openTopupModal(tx);
    });

    // Search
    document.getElementById('searchInput').addEventListener('input', (e) => {
      state.searchQuery = e.target.value;
      renderCatalog();
    });

    // Category tabs
    document.getElementById('categoryTabs').addEventListener('click', (e) => {
      const btn = e.target.closest('.filter-chip');
      if (!btn) return;
      state.category = btn.dataset.category;
      document.querySelectorAll('.filter-chip').forEach((b) => b.classList.toggle('active', b === btn));
      renderCatalog();
    });

    // Region filters
    document.getElementById('regionFilters').addEventListener('click', (e) => {
      const btn = e.target.closest('.region-chip');
      if (!btn) return;
      state.region = btn.dataset.region;
      document.querySelectorAll('.region-chip').forEach((b) => b.classList.toggle('active', b === btn));
      renderCatalog();
    });

    // Reset filters
    document.getElementById('resetFiltersBtn').addEventListener('click', () => {
      state.category = 'all';
      state.region = 'all';
      state.searchQuery = '';
      document.getElementById('searchInput').value = '';
      document.querySelectorAll('.filter-chip').forEach((b) => b.classList.toggle('active', b.dataset.category === 'all'));
      document.querySelectorAll('.region-chip').forEach((b) => b.classList.toggle('active', b.dataset.region === 'all'));
      renderCatalog();
    });

    // Product card click -> Open Checkout Sheet
    document.getElementById('productGrid').addEventListener('click', (e) => {
      const card = e.target.closest('.product-card');
      if (!card) return;
      openCheckout(card.dataset.productId);
    });

    // Checkout SKU selection
    document.getElementById('skuGrid').addEventListener('click', (e) => {
      const btn = e.target.closest('.sku-btn');
      if (!btn || !state.selectedProduct) return;
      const sku = state.selectedProduct.skus.find((s) => s.id === btn.dataset.skuId);
      if (!sku) return;
      state.selectedSku = sku;
      renderSkuGrid();
      refreshQuote();
    });

    // Promo apply
    document.getElementById('applyPromoBtn').addEventListener('click', () => {
      state.appliedPromoCode = document.getElementById('promoInput').value.trim().toUpperCase();
      refreshQuote();
    });

    // Submit order
    document.getElementById('submitOrderBtn').addEventListener('click', submitOrder);

    // Close modals
    document.getElementById('closeCheckoutBtn').addEventListener('click', closeCheckout);
    document.getElementById('checkoutBackdrop').addEventListener('click', (e) => {
      if (e.target.id === 'checkoutBackdrop') closeCheckout();
    });
    document.getElementById('closeReceiptBtn').addEventListener('click', closeReceiptModal);
    document.getElementById('receiptBackdrop').addEventListener('click', (e) => {
      if (e.target.id === 'receiptBackdrop') closeReceiptModal();
    });

    // Bottom navigation
    document.querySelectorAll('.nav-item').forEach((btn) => {
      btn.addEventListener('click', () => switchTab(btn.dataset.tab));
    });

    // Orders list click -> open receipt
    document.getElementById('ordersList').addEventListener('click', (e) => {
      const card = e.target.closest('.order-card');
      if (!card) return;
      const order = state.orders.find((o) => o.id === card.dataset.orderId);
      if (order) openReceiptModal(order);
    });

    document.getElementById('refreshOrdersBtn').addEventListener('click', async () => {
      if (!state.authenticated) return;
      const data = await apiFetch('/api/orders');
      state.orders = data.orders;
      renderOrders();
      showToast('Список заказов обновлён');
    });

    document.getElementById('goCatalogFromOrdersBtn').addEventListener('click', () => switchTab('catalog'));

    // Profile actions
    document.getElementById('copyRefLinkBtn').addEventListener('click', () => {
      copyText(document.getElementById('refLinkInput').value, 'Реферальная ссылка скопирована');
    });

    document.querySelectorAll('.promo-pill').forEach((btn) => {
      btn.addEventListener('click', () => {
        copyText(btn.dataset.promo, `Промокод ${btn.dataset.promo} скопирован`);
      });
    });

    // Admin actions
    document.getElementById('refreshAdminBtn').addEventListener('click', loadAdminStats);
    document.getElementById('adminRateXtr').addEventListener('input', updateAdminRateHints);
    document.getElementById('adminRateUsdt').addEventListener('input', updateAdminRateHints);
    document.getElementById('adminRatesForm').addEventListener('submit', async (e) => {
      e.preventDefault();
      const btn = document.getElementById('saveRatesBtn');
      btn.disabled = true;
      try {
        const XTR = Number(document.getElementById('adminRateXtr').value);
        const USDT = Number(document.getElementById('adminRateUsdt').value);
        const RUB = Number(document.getElementById('adminRateRub').value);
        const { fx } = await apiFetch('/api/admin/settings/rates', {
          method: 'PATCH',
          body: JSON.stringify({ XTR, USDT, RUB }),
        });
        if (state.meta) state.meta.fx = fx;
        if (state.adminData) state.adminData.fx = fx;
        await loadBootstrap();
        haptic('success');
        showToast(`Курсы сохранены: ${fx.XTR} ★ = $1`);
      } catch (err) {
        haptic('error');
        showToast(err.message);
      } finally {
        btn.disabled = false;
      }
    });
    document.getElementById('adminMarkupList').addEventListener('click', async (e) => {
      const btn = e.target.closest('[data-save-markup]');
      if (!btn) return;
      const productId = btn.dataset.saveMarkup;
      const input = document.querySelector(`[data-markup-input="${CSS.escape(productId)}"]`);
      if (!input) return;

      btn.disabled = true;
      try {
        const { product } = await apiFetch(`/api/admin/products/${encodeURIComponent(productId)}/markup`, {
          method: 'PATCH',
          body: JSON.stringify({ markup_pct: Number(input.value) }),
        });

        const idx = state.products.findIndex((p) => p.id === product.id);
        if (idx >= 0) state.products[idx] = product;
        renderCatalog();
        haptic('success');
        showToast(`Наценка для «${product.title}» обновлена до ${product.markup_pct}%`);
      } catch (err) {
        showToast(err.message);
      } finally {
        btn.disabled = false;
      }
    });
  }

  // --- Boot ---
  async function boot() {
    initTheme();
    initTelegramSdk();
    bindEvents();
    try {
      await loadBootstrap();
    } catch (err) {
      showToast(`Ошибка загрузки: ${err.message}`);
    }
  }

  boot();
})();
