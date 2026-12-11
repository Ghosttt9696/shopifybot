(() => {
  'use strict';

  const tg = window.Telegram?.WebApp || null;

  const state = {
    authMode: 'demo',
    user: null,
    meta: null,
    products: [],
    orders: [],
    currency: 'RUB',
    activeTab: 'catalog',
    category: 'all',
    region: 'all',
    searchQuery: '',
    // Checkout sheet state
    selectedProduct: null,
    selectedSku: null,
    selectedPaymentMethod: 'demo',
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
      case 'TON':
        return `${Number(prices.TON).toFixed(3)} TON`;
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
      ...options,
      headers,
    });

    const data = await response.json().catch(() => ({}));
    if (!response.ok) {
      throw new Error(data.error || `Ошибка сервера (${response.status})`);
    }
    return data;
  }

  // --- Data Loading ---
  async function loadBootstrap() {
    const data = await apiFetch('/api/bootstrap');
    state.authMode = data.authMode;
    state.user = data.user;
    state.meta = data.meta;
    state.products = data.products;
    state.orders = data.orders;

    renderHeader();
    renderCatalog();
    renderOrders();
    renderProfile();

    const adminTabBtn = document.getElementById('nav-admin');
    if (adminTabBtn) {
      adminTabBtn.hidden = !state.user?.is_admin;
    }
  }

  async function loadAdminStats() {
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
      envLabel.textContent = state.authMode === 'telegram' ? 'Telegram Mini App' : 'Sandbox Preview';
    }
    const balEl = document.getElementById('headerBalanceValue');
    if (balEl && state.user) {
      balEl.textContent = formatUsdInSelected(state.user.demo_balance_usd);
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
    const listEl = document.getElementById('ordersList');
    const emptyEl = document.getElementById('emptyOrders');
    const badge = document.getElementById('ordersCountBadge');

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

  function renderProfile() {
    if (!state.user) return;
    const u = state.user;

    document.getElementById('profileAvatar').textContent = (u.first_name || 'U').charAt(0).toUpperCase();
    document.getElementById('profileName').textContent = `${u.first_name} ${u.last_name || ''}`.trim();
    document.getElementById('profileMeta').textContent = `@${u.username || 'guest'} · ID ${u.telegram_id}`;
    document.getElementById('profileBalance').textContent = `$${Number(u.demo_balance_usd).toFixed(2)}`;
    document.getElementById('profileBalanceSub').textContent = `≈ ${formatUsdInSelected(u.demo_balance_usd)} · для теста покупок`;

    document.getElementById('refPctBadge').textContent = `+${state.meta?.referralBonusPct || 3}% с заказа`;
    document.getElementById('refCountValue').textContent = String(u.referral_count || 0);
    document.getElementById('refEarningsValue').textContent = `$${Number(u.referral_earnings_usd || 0).toFixed(2)}`;
    document.getElementById('refLinkInput').value = u.referral_link || '';

    const gw = state.meta?.gateways || {};
    const statusList = document.getElementById('gatewayStatusList');
    statusList.innerHTML = `
      <li>
        <span>Демо-кошелёк (Sandbox)</span>
        <span class="status-pill status-delivered">Активен</span>
      </li>
      <li>
        <span>Telegram Stars (XTR)</span>
        <span class="status-pill ${gw.stars?.live ? 'status-delivered' : 'status-pending_payment'}">
          ${gw.stars?.live ? 'Live Bot API' : 'Sandbox (нужен BOT_TOKEN)'}
        </span>
      </li>
      <li>
        <span>CryptoBot (USDT / TON)</span>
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

  function renderAdmin() {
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
    state.selectedPaymentMethod = 'demo';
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
    updatePaymentMethodButtons();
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

  function updatePaymentMethodButtons() {
    document.querySelectorAll('.pay-option').forEach((btn) => {
      btn.classList.toggle('active', btn.dataset.method === state.selectedPaymentMethod);
    });
  }

  async function refreshQuote() {
    if (!state.selectedProduct || !state.selectedSku) return;
    try {
      const { quote, promoError } = await apiFetch('/api/quote', {
        method: 'POST',
        body: JSON.stringify({
          productId: state.selectedProduct.id,
          skuId: state.selectedSku.id,
          promoCode: state.appliedPromoCode || null,
        }),
      });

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

      // Update payment prices
      document.getElementById('payPriceDemo').textContent = `$${quote.finalUsd.toFixed(2)}`;
      document.getElementById('payDemoSub').textContent = `Доступно: $${Number(state.user?.demo_balance_usd || 0).toFixed(2)}`;
      document.getElementById('payPriceStars').textContent = `${quote.prices.XTR} ★`;
      document.getElementById('payPriceUsdt').textContent = `${quote.prices.USDT.toFixed(2)} USDT`;
      document.getElementById('payPriceTon').textContent = `${quote.prices.TON.toFixed(3)} TON`;

      const gw = state.meta?.gateways || {};
      document.getElementById('payStarsSub').textContent = gw.stars?.live
        ? 'Нативный инвойс Telegram'
        : 'Sandbox-инвойс (тестовая оплата)';
      document.getElementById('payUsdtSub').textContent = gw.cryptobot?.live
        ? 'Инвойс CryptoBot (USDT)'
        : 'Sandbox-инвойс CryptoBot';
      document.getElementById('payTonSub').textContent = gw.cryptobot?.live
        ? 'Инвойс CryptoBot (TON)'
        : 'Sandbox-инвойс CryptoBot';

      // Summary box
      document.getElementById('summaryItemLabel').textContent = `${state.selectedProduct.title} · ${state.selectedSku.label}`;
      const discRow = document.getElementById('summaryDiscountRow');
      if (quote.discountUsd > 0) {
        discRow.hidden = false;
        document.getElementById('summaryDiscountVal').textContent = `-$${quote.discountUsd.toFixed(2)}`;
      } else {
        discRow.hidden = true;
      }

      const methodTotalText = getActiveMethodTotalText(quote);
      document.getElementById('summaryTotalVal').textContent = methodTotalText;
      document.getElementById('submitOrderBtn').textContent = `Оплатить ${methodTotalText}`;
    } catch (err) {
      showToast(err.message);
    }
  }

  function getActiveMethodTotalText(quote) {
    switch (state.selectedPaymentMethod) {
      case 'demo':
        return `$${quote.finalUsd.toFixed(2)} (≈ ${quote.prices.RUB.toLocaleString('ru-RU')} ₽)`;
      case 'stars':
        return `${quote.prices.XTR} ★`;
      case 'cryptobot_usdt':
        return `${quote.prices.USDT.toFixed(2)} USDT`;
      case 'cryptobot_ton':
        return `${quote.prices.TON.toFixed(3)} TON`;
      default:
        return `$${quote.finalUsd.toFixed(2)}`;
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

    const targetPayload = collectTargetPayload();
    btn.disabled = true;
    const prevText = btn.textContent;
    btn.textContent = 'Обрабатываем заказ...';

    try {
      const result = await apiFetch('/api/orders', {
        method: 'POST',
        body: JSON.stringify({
          productId: state.selectedProduct.id,
          skuId: state.selectedSku.id,
          targetPayload,
          paymentMethod: state.selectedPaymentMethod,
          promoCode: state.appliedPromoCode || null,
        }),
      });

      if (result.wallet && state.user) {
        state.user.demo_balance_usd = result.wallet.demo_balance_usd;
        renderHeader();
        renderProfile();
      }

      // Add or update order in state
      upsertLocalOrder(result.order);
      renderOrders();

      closeCheckout();

      // If Live Telegram Stars invoice URL is available inside Telegram WebApp, open native invoice!
      if (result.payment?.method === 'stars' && result.payment?.invoiceUrl && tg?.openInvoice) {
        tg.openInvoice(result.payment.invoiceUrl, async (status) => {
          if (status === 'paid') {
            haptic('success');
            await refreshSingleOrderAndOpen(result.order.id);
          } else {
            showToast(`Статус оплаты Stars: ${status}`);
            openReceiptModal(result.order, result.payment);
          }
        });
        return;
      }

      // If Live CryptoBot invoice URL is returned
      if (result.payment?.invoiceUrl && result.payment?.mode === 'live') {
        if (tg?.openTelegramLink && result.payment.invoiceUrl.startsWith('https://t.me/')) {
          tg.openTelegramLink(result.payment.invoiceUrl);
        } else {
          window.open(result.payment.invoiceUrl, '_blank', 'noopener');
        }
      }

      haptic(result.order.status === 'delivered' ? 'success' : 'light');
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
          <span class="receipt-status-sub">Выдано поставщиком ${escapeHtml(order.supplier_name || 'KamilPay')}</span>
        </div>
        ${codeBlock}
        <div class="receipt-details">
          <div class="receipt-row"><span>Товар</span><span>${escapeHtml(order.product_title)} · ${escapeHtml(order.sku_label)}</span></div>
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
      const isSandbox =
        String(order.external_payment_id || '').startsWith('stars_sim_') ||
        String(order.external_payment_id || '').startsWith('cb_sim_');

      body.innerHTML = `
        <div class="receipt-status-banner pending">
          <span class="receipt-status-title">Ожидает подтверждения оплаты</span>
          <span class="receipt-status-sub">Сумма: ${escapeHtml(order.payment_amount)} ${escapeHtml(order.payment_currency)}</span>
        </div>
        <div class="receipt-details">
          <div class="receipt-row"><span>Товар</span><span>${escapeHtml(order.product_title)} · ${escapeHtml(order.sku_label)}</span></div>
          <div class="receipt-row"><span>Способ</span><span>${escapeHtml(order.payment_method)}</span></div>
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
            <p>Оплатите счёт в открывшемся окне Telegram / CryptoBot. Как только платёж подтвердится, товар появится здесь и придёт сообщением от бота.</p>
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
    } else if (tabName === 'orders') {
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

    // Header balance -> Profile
    document.getElementById('headerBalanceBtn').addEventListener('click', () => switchTab('profile'));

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

    // Payment method select
    document.getElementById('paymentMethodsContainer').addEventListener('click', (e) => {
      const opt = e.target.closest('.pay-option');
      if (!opt) return;
      state.selectedPaymentMethod = opt.dataset.method;
      updatePaymentMethodButtons();
      if (state.activeQuote) {
        const totalText = getActiveMethodTotalText(state.activeQuote);
        document.getElementById('summaryTotalVal').textContent = totalText;
        document.getElementById('submitOrderBtn').textContent = `Оплатить ${totalText}`;
      }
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
      const data = await apiFetch('/api/orders');
      state.orders = data.orders;
      renderOrders();
      showToast('Список заказов обновлён');
    });

    document.getElementById('goCatalogFromOrdersBtn').addEventListener('click', () => switchTab('catalog'));

    // Profile actions
    document.getElementById('demoTopupBtn').addEventListener('click', async () => {
      const data = await apiFetch('/api/wallet/demo-topup', {
        method: 'POST',
        body: JSON.stringify({ amount: 100 }),
      });
      state.user.demo_balance_usd = data.demo_balance_usd;
      renderHeader();
      renderProfile();
      haptic('success');
      showToast('Демо-баланс пополнен на +$100');
    });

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
