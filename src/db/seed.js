import { getDb } from './database.js';

export const SEED_PRODUCTS = [
  {
    id: 'steam-wallet',
    title: 'Steam Пополнение',
    subtitle: 'Мгновенное зачисление по логину без входа в аккаунт',
    category: 'topup',
    region: 'RU/CIS',
    badge: 'Хит',
    accent_color: '#1B2838',
    image_url: '/assets/card-steam.jpg',
    delivery_type: 'account_topup',
    delivery_eta: '30–90 сек',
    markup_pct: 7.5,
    popularity: 100,
    input_schema: [
      {
        name: 'login',
        label: 'Логин Steam',
        type: 'text',
        placeholder: 'например, alex_gamer99',
        hint: 'Именно логин для входа в аккаунт, не отображаемый никнейм.',
        required: true,
        pattern: '^[a-zA-Z0-9_.-]{3,32}$',
      },
    ],
    instructions:
      'Средства поступают напрямую на баланс кошелька Steam для аккаунтов РФ, Казахстана и СНГ. Если аккаунт новый, убедитесь, что валюта кошелька уже задана.',
    skus: [
      { id: 'steam-500', label: '500 ₽', face_value: 500, face_currency: 'RUB', wholesale_usd: 5.18, external_sku_id: 'RL-STEAM-500', badge: '' },
      { id: 'steam-1000', label: '1 000 ₽', face_value: 1000, face_currency: 'RUB', wholesale_usd: 10.36, external_sku_id: 'RL-STEAM-1000', badge: 'Популярно' },
      { id: 'steam-2500', label: '2 500 ₽', face_value: 2500, face_currency: 'RUB', wholesale_usd: 25.9, external_sku_id: 'RL-STEAM-2500', badge: '' },
      { id: 'steam-5000', label: '5 000 ₽', face_value: 5000, face_currency: 'RUB', wholesale_usd: 51.4, external_sku_id: 'RL-STEAM-5000', badge: 'Выгодно' },
    ],
  },
  {
    id: 'pubg-mobile',
    title: 'PUBG Mobile UC',
    subtitle: 'Официальное пополнение Unknown Cash по Player ID',
    category: 'topup',
    region: 'Global',
    badge: 'Мгновенно',
    accent_color: '#D97706',
    image_url: '/assets/card-pubg.jpg',
    delivery_type: 'account_topup',
    delivery_eta: '15–60 сек',
    markup_pct: 9.0,
    popularity: 92,
    input_schema: [
      {
        name: 'playerId',
        label: 'Player ID (UID)',
        type: 'text',
        placeholder: '5148291042',
        hint: 'Откройте профиль в PUBG Mobile — ID указан под вашим аватаром (8–12 цифр).',
        required: true,
        pattern: '^[0-9]{7,13}$',
      },
    ],
    instructions:
      'UC зачисляются автоматически по Player ID. Работает для Global-версии игры (не подходит для серверов Японии, Кореи и Китая).',
    skus: [
      { id: 'pubg-60', label: '60 UC', face_value: 60, face_currency: 'UC', wholesale_usd: 0.92, external_sku_id: 'RL-PUBG-60', badge: '' },
      { id: 'pubg-325', label: '325 UC', face_value: 325, face_currency: 'UC', wholesale_usd: 4.55, external_sku_id: 'RL-PUBG-325', badge: '' },
      { id: 'pubg-660', label: '660 UC', face_value: 660, face_currency: 'UC', wholesale_usd: 8.9, external_sku_id: 'RL-PUBG-660', badge: 'Хит' },
      { id: 'pubg-1800', label: '1 800 UC', face_value: 1800, face_currency: 'UC', wholesale_usd: 22.8, external_sku_id: 'RL-PUBG-1800', badge: 'Выгодно' },
    ],
  },
  {
    id: 'ps-store-tr',
    title: 'PlayStation Store (Турция)',
    subtitle: 'Официальные карты оплаты PSN в турецких лирах (TL)',
    category: 'giftcard',
    region: 'TR',
    badge: 'Топ продаж',
    accent_color: '#00439C',
    image_url: '/assets/card-psn.jpg',
    delivery_type: 'redeem_code',
    delivery_eta: 'Моментально',
    markup_pct: 10.5,
    popularity: 96,
    input_schema: [
      {
        name: 'email',
        label: 'Email для дублирования чека (опционально)',
        type: 'email',
        placeholder: 'name@example.com',
        hint: 'Код появится прямо в Mini App и придёт сообщением от бота.',
        required: false,
      },
    ],
    instructions:
      'Откройте PlayStation Store на консоли или сайте с турецкого аккаунта → «Погашение кодов» → введите 12-значный ваучер.',
    skus: [
      { id: 'psn-tr-250', label: '250 TL', face_value: 250, face_currency: 'TRY', wholesale_usd: 7.45, external_sku_id: 'RL-PSN-TR-250', badge: '' },
      { id: 'psn-tr-500', label: '500 TL', face_value: 500, face_currency: 'TRY', wholesale_usd: 14.8, external_sku_id: 'RL-PSN-TR-500', badge: 'Хит' },
      { id: 'psn-tr-1000', label: '1 000 TL', face_value: 1000, face_currency: 'TRY', wholesale_usd: 29.4, external_sku_id: 'RL-PSN-TR-1000', badge: '' },
      { id: 'psn-tr-2500', label: '2 500 TL', face_value: 2500, face_currency: 'TRY', wholesale_usd: 72.9, external_sku_id: 'RL-PSN-TR-2500', badge: 'Выгодно' },
    ],
  },
  {
    id: 'genshin-impact',
    title: 'Genshin Impact',
    subtitle: 'Кристаллы Сотворения и Благословение Полой Луны по UID',
    category: 'topup',
    region: 'Global',
    badge: '2x бонус',
    accent_color: '#0E7490',
    image_url: '/assets/card-genshin.jpg',
    delivery_type: 'account_topup',
    delivery_eta: '30–90 сек',
    markup_pct: 8.5,
    popularity: 88,
    input_schema: [
      {
        name: 'uid',
        label: 'Genshin UID',
        type: 'text',
        placeholder: '701234567',
        hint: '9-значный UID в правом нижнем углу экрана игры.',
        required: true,
        pattern: '^[0-9]{9,10}$',
      },
      {
        name: 'server',
        label: 'Сервер',
        type: 'select',
        options: ['Europe', 'America', 'Asia', 'TW/HK/MO'],
        required: true,
      },
    ],
    instructions:
      'Двойной бонус первой покупки в игре сохраняется. Если вы покупаете Полую Луну, оставшийся срок действия не должен превышать 179 дней.',
    skus: [
      { id: 'gi-welkin', label: 'Полая Луна (30 дн.)', face_value: 1, face_currency: 'PASS', wholesale_usd: 4.15, external_sku_id: 'RL-GI-WELKIN', badge: 'Хит' },
      { id: 'gi-300', label: '300 + 30 Кристаллов', face_value: 330, face_currency: 'GC', wholesale_usd: 4.15, external_sku_id: 'RL-GI-300', badge: '' },
      { id: 'gi-980', label: '980 + 110 Кристаллов', face_value: 1090, face_currency: 'GC', wholesale_usd: 12.6, external_sku_id: 'RL-GI-980', badge: '' },
      { id: 'gi-3280', label: '3 280 + 600 Кристаллов', face_value: 3880, face_currency: 'GC', wholesale_usd: 41.2, external_sku_id: 'RL-GI-3280', badge: 'Выгодно' },
    ],
  },
  {
    id: 'apple-gift-us',
    title: 'Apple Gift Card (US)',
    subtitle: 'Пополнение Apple ID (США) для App Store, iCloud+ и Apple Music',
    category: 'giftcard',
    region: 'US',
    badge: 'Моментально',
    accent_color: '#111827',
    image_url: '/assets/card-apple.jpg',
    delivery_type: 'redeem_code',
    delivery_eta: 'Моментально',
    markup_pct: 6.5,
    popularity: 90,
    input_schema: [
      {
        name: 'email',
        label: 'Email для копии кода (опционально)',
        type: 'email',
        placeholder: 'name@icloud.com',
        hint: 'Подходит только для Apple ID с регионом United States.',
        required: false,
      },
    ],
    instructions:
      'Откройте App Store → нажмите на иконку профиля → «Погасить подарочную карту или код» → введите полученный 16-значный код.',
    skus: [
      { id: 'apple-us-10', label: '$10 USD', face_value: 10, face_currency: 'USD', wholesale_usd: 9.85, external_sku_id: 'RL-APPLE-US-10', badge: '' },
      { id: 'apple-us-25', label: '$25 USD', face_value: 25, face_currency: 'USD', wholesale_usd: 24.5, external_sku_id: 'RL-APPLE-US-25', badge: 'Популярно' },
      { id: 'apple-us-50', label: '$50 USD', face_value: 50, face_currency: 'USD', wholesale_usd: 48.9, external_sku_id: 'RL-APPLE-US-50', badge: '' },
      { id: 'apple-us-100', label: '$100 USD', face_value: 100, face_currency: 'USD', wholesale_usd: 97.5, external_sku_id: 'RL-APPLE-US-100', badge: 'Выгодно' },
    ],
  },
  {
    id: 'xbox-gamepass',
    title: 'Xbox Game Pass Ultimate',
    subtitle: 'Ключ активации подписки для Xbox Series X|S, One и PC',
    category: 'subscription',
    region: 'Global',
    badge: 'Подписка',
    accent_color: '#107C10',
    image_url: '/assets/card-xbox.jpg',
    delivery_type: 'redeem_code',
    delivery_eta: 'Моментально',
    markup_pct: 12.0,
    popularity: 84,
    input_schema: [
      {
        name: 'email',
        label: 'Email для копии ключа (опционально)',
        type: 'email',
        placeholder: 'gamer@outlook.com',
        hint: '25-значный цифровой ключ для redeem.microsoft.com.',
        required: false,
      },
    ],
    instructions:
      'Перейдите на redeem.microsoft.com, войдите в учётную запись Microsoft и активируйте 25-значный ключ. Доступ к сотням игр откроется сразу.',
    skus: [
      { id: 'xgpu-1m', label: '1 месяц', face_value: 1, face_currency: 'MO', wholesale_usd: 8.9, external_sku_id: 'RL-XGPU-1M', badge: '' },
      { id: 'xgpu-3m', label: '3 месяца', face_value: 3, face_currency: 'MO', wholesale_usd: 23.5, external_sku_id: 'RL-XGPU-3M', badge: 'Хит' },
      { id: 'xgpu-6m', label: '6 месяцев', face_value: 6, face_currency: 'MO', wholesale_usd: 44.0, external_sku_id: 'RL-XGPU-6M', badge: '' },
      { id: 'xgpu-12m', label: '12 месяцев', face_value: 12, face_currency: 'MO', wholesale_usd: 82.0, external_sku_id: 'RL-XGPU-12M', badge: 'Выгодно' },
    ],
  },
  {
    id: 'roblox-card',
    title: 'Roblox Gift Card',
    subtitle: 'Подарочная карта на Robux с эксклюзивным виртуальным предметом',
    category: 'giftcard',
    region: 'Global',
    badge: 'Подарок',
    accent_color: '#DC2626',
    image_url: '/assets/card-roblox.jpg',
    delivery_type: 'redeem_code',
    delivery_eta: 'Моментально',
    markup_pct: 9.5,
    popularity: 86,
    input_schema: [
      {
        name: 'email',
        label: 'Email для копии PIN-кода (опционально)',
        type: 'email',
        placeholder: 'parent@example.com',
        hint: 'Активируется на сайте roblox.com/redeem.',
        required: false,
      },
    ],
    instructions:
      'Войдите на roblox.com/redeem, введите полученный PIN-код и обменяйте зачисленный баланс на Robux или подписку Roblox Premium.',
    skus: [
      { id: 'rblx-10', label: '$10 (~800 Robux)', face_value: 10, face_currency: 'USD', wholesale_usd: 9.6, external_sku_id: 'RL-RBLX-10', badge: '' },
      { id: 'rblx-25', label: '$25 (~2 000 Robux)', face_value: 25, face_currency: 'USD', wholesale_usd: 23.8, external_sku_id: 'RL-RBLX-25', badge: 'Хит' },
      { id: 'rblx-50', label: '$50 (~4 500 Robux)', face_value: 50, face_currency: 'USD', wholesale_usd: 47.4, external_sku_id: 'RL-RBLX-50', badge: '' },
    ],
  },
  {
    id: 'valorant-vp',
    title: 'Valorant Points (VP)',
    subtitle: 'Подарочные коды Riot Access для серверов EU и TR',
    category: 'topup',
    region: 'TR',
    badge: 'Низкая цена',
    accent_color: '#E11D48',
    image_url: '/assets/card-valorant.jpg',
    delivery_type: 'redeem_code',
    delivery_eta: 'Моментально',
    markup_pct: 10.0,
    popularity: 80,
    input_schema: [
      {
        name: 'riotId',
        label: 'Riot ID (для привязки в чеке)',
        type: 'text',
        placeholder: 'AgentName#TR1',
        hint: 'Вы получите официальный Riot PIN-код для активации в клиенте Valorant.',
        required: true,
      },
    ],
    instructions:
      'Откройте клиент Valorant → значок VP в верхнем правом углу → «Предоплаченные карты и коды» → вставьте код и нажмите «Отправить».',
    skus: [
      { id: 'val-475', label: '475 VP (TR)', face_value: 475, face_currency: 'VP', wholesale_usd: 3.3, external_sku_id: 'RL-VAL-TR-475', badge: '' },
      { id: 'val-1000', label: '1 000 VP (TR)', face_value: 1000, face_currency: 'VP', wholesale_usd: 6.75, external_sku_id: 'RL-VAL-TR-1000', badge: 'Популярно' },
      { id: 'val-2050', label: '2 050 VP (TR)', face_value: 2050, face_currency: 'VP', wholesale_usd: 13.4, external_sku_id: 'RL-VAL-TR-2050', badge: '' },
      { id: 'val-5350', label: '5 350 VP (TR)', face_value: 5350, face_currency: 'VP', wholesale_usd: 33.8, external_sku_id: 'RL-VAL-TR-5350', badge: 'Выгодно' },
    ],
  },
];

export const SEED_PROMOS = [
  { code: 'WELCOME5', discount_pct: 5, max_uses: 5000, min_order_usd: 0 },
  { code: 'GAMER10', discount_pct: 10, max_uses: 1000, min_order_usd: 10 },
  { code: 'VIP15', discount_pct: 15, max_uses: 200, min_order_usd: 30 },
];

export function seedDatabase(db = getDb()) {
  const existingCount = db.prepare('SELECT COUNT(*) AS cnt FROM products').get().cnt;

  const insertProduct = db.prepare(`
    INSERT INTO products (
      id, title, subtitle, category, region, badge, accent_color,
      image_url, delivery_type, delivery_eta, input_schema_json,
      instructions, markup_pct, popularity, is_active
    ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 1)
    ON CONFLICT(id) DO UPDATE SET
      title = excluded.title,
      subtitle = excluded.subtitle,
      category = excluded.category,
      region = excluded.region,
      badge = excluded.badge,
      accent_color = excluded.accent_color,
      image_url = excluded.image_url,
      delivery_type = excluded.delivery_type,
      delivery_eta = excluded.delivery_eta,
      input_schema_json = excluded.input_schema_json,
      instructions = excluded.instructions,
      popularity = excluded.popularity
  `);

  const insertSku = db.prepare(`
    INSERT INTO skus (
      id, product_id, label, face_value, face_currency,
      wholesale_usd, external_sku_id, badge, sort_order
    ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)
    ON CONFLICT(id) DO UPDATE SET
      label = excluded.label,
      face_value = excluded.face_value,
      face_currency = excluded.face_currency,
      wholesale_usd = excluded.wholesale_usd,
      external_sku_id = excluded.external_sku_id,
      badge = excluded.badge,
      sort_order = excluded.sort_order
  `);

  const insertPromo = db.prepare(`
    INSERT OR IGNORE INTO promo_codes (code, discount_pct, max_uses, min_order_usd, is_active)
    VALUES (?, ?, ?, ?, 1)
  `);

  for (const product of SEED_PRODUCTS) {
    insertProduct.run(
      product.id,
      product.title,
      product.subtitle,
      product.category,
      product.region,
      product.badge,
      product.accent_color,
      product.image_url,
      product.delivery_type,
      product.delivery_eta,
      JSON.stringify(product.input_schema),
      product.instructions,
      product.markup_pct,
      product.popularity
    );

    product.skus.forEach((sku, idx) => {
      insertSku.run(
        sku.id,
        product.id,
        sku.label,
        sku.face_value,
        sku.face_currency,
        sku.wholesale_usd,
        sku.external_sku_id,
        sku.badge || '',
        idx
      );
    });
  }

  for (const promo of SEED_PROMOS) {
    insertPromo.run(promo.code, promo.discount_pct, promo.max_uses, promo.min_order_usd);
  }

  return {
    seededProducts: SEED_PRODUCTS.length,
    wasEmpty: existingCount === 0,
  };
}

// Allow running `npm run seed` directly
if (process.argv[1] && process.argv[1].endsWith('seed.js')) {
  const result = seedDatabase();
  console.log(`Seed complete: ${result.seededProducts} products synced (wasEmpty=${result.wasEmpty})`);
}
