# KämilPay — Telegram Mini App для пополнения игр и подарочных карт

Полноценный рабочий MVP агрегатора цифровых товаров в Telegram: витрина Telegram Mini App, REST API, база данных SQLite, бот на `grammY`, платежи **Telegram Stars (XTR)**, **CryptoBot (USDT / TON)** и **Демо-кошелёк**, адаптер поставщиков (**Sandbox** + готовый клиент **Reloadly API**), реферальная CPA-программа и админ-панель управления наценкой.

---

## Возможности MVP

- **Витрина Telegram Mini App (`public/`)**:
  - 8 категорийных позиций (Steam, PUBG Mobile UC, PlayStation Store TR, Genshin Impact, Apple Gift Card US, Xbox Game Pass Ultimate, Roblox, Valorant VP) и 31 номинал (SKU).
  - Поиск, фильтрация по категориям и регионам (`RU/CIS`, `Global`, `TR`, `US`), переключение валюты (`₽`, `$`, `★`), светлая и тёмная тема.
  - Динамическая валидация полей аккаунта (логин Steam, Player ID PUBG, UID + сервер Genshin Impact, Riot ID).
  - Промокоды (`WELCOME5`, `GAMER10`, `VIP15`) с пересчётом цены и маржи в реальном времени.
- **Платёжные шлюзы (`src/services/payments/`)**:
  - **Демо-баланс**: работает сразу из коробки без API-ключей для мгновенного тестирования всей воронки.
  - **Telegram Stars (`XTR`)**: генерация ссылок `createInvoiceLink`, обработка `pre_checkout_query` и `successful_payment` в боте, нативное открытие через `Telegram.WebApp.openInvoice`.
  - **CryptoBot (`USDT` / `TON`)**: создание счетов через Crypto Pay API + криптографическая проверка подписи webhook (`crypto-pay-api-signature` HMAC-SHA256).
- **Поставщики выдачи (`src/services/suppliers/`)**:
  - `mockSupplier.js` — мгновенная выдача реалистичных кодов активации и квитанций пополнения в Sandbox-режиме.
  - `reloadlySupplier.js` — готовый OAuth2 + REST адаптер под **Reloadly Gift Cards API** (переключается через `SUPPLIER_MODE=reloadly`).
- **Монетизация и аналитика**:
  - Настраиваемая наценка (%) по каждому товару в реальном времени прямо из вкладки **Админ**.
  - Автоматический расчёт себестоимости (`wholesale_usd`), выручки (`retail_usd`) и чистой прибыли (`net_profit_usd`) по каждому заказу.
  - Партнёрская CPA-программа (`?startapp=ref_<userId>`) с начислением бонуса рефереру за оплаченные заказы друзей.

---

## Быстрый старт (локально)

Требуется **Node.js 22+**.

```bash
npm install
cp .env.example .env
npm start
```

Откройте `http://localhost:3000` — приложение сразу работает в **Sandbox Preview** (с тестовым балансом `$250`, правами администратора и симуляцией Stars / CryptoBot).

Запуск автотестов:

```bash
npm test
```

---

## Подключение к реальному Telegram-боту и платежам

1. Создайте бота через `@BotFather`, получите `BOT_TOKEN` и настройте Menu Button / Web App на ваш HTTPS-домен (`WEBAPP_URL`).
2. Пропишите в `.env`:
   ```env
   BOT_TOKEN=123456:ваш-токен
   BOT_USERNAME=ваш_бот
   WEBAPP_URL=https://your-domain.com
   ADMIN_IDS=ваш_telegram_id
   ALLOW_DEMO_AUTH=false
   ```
3. **Telegram Stars (XTR)** заработают автоматически при наличии `BOT_TOKEN` (`provider_token` для цифровых товаров в Stars пустой — это уже настроено).
4. **CryptoBot (USDT / TON)**:
   - Создайте приложение в `@CryptoBot` (или `@CryptoTestnetBot`), вставьте токен в `CRYPTOBOT_TOKEN`.
   - Укажите Webhook URL: `https://your-domain.com/webhooks/cryptobot`.
5. **Подключение боевого поставщика (Reloadly)**:
   - Получите `RELOADLY_CLIENT_ID` и `RELOADLY_CLIENT_SECRET`, установите `SUPPLIER_MODE=reloadly` и пропишите реальные ID товаров в поле `external_sku_id` таблицы `skus`.

---

## Структура проекта

```text
src/
├── config.js                   # Конфигурация, курсы валют, настройки шлюзов
├── server.js                   # Express-сервер, статика Mini App, запуск бота
├── db/
│   ├── database.js             # SQLite (node:sqlite), миграции, upsert пользователей
│   └── seed.js                 # Каталог товаров, SKU и промокоды
├── middleware/
│   └── telegramAuth.js         # Проверка HMAC-SHA256 initData + демо-режим
├── services/
│   ├── pricing.js              # Наценка, промокоды, конвертация валют, чистая прибыль
│   ├── orderService.js         # Жизненный цикл заказа, выдача, реферальный бонус
│   ├── payments/               # Telegram Stars (XTR) и CryptoBot (USDT/TON)
│   └── suppliers/              # Mock-поставщик и адаптер Reloadly API
├── routes/
│   ├── api.js                  # Storefront, Checkout, Wallet и Admin API
│   └── webhooks.js             # Webhook CryptoBot с проверкой подписи
└── bot/
    └── bot.js                  # grammY бот (/start, /orders, /admin, Stars)
public/                         # Telegram Mini App (HTML + Vanilla CSS + JS)
tests/                          # Автотесты (node --test)
```
