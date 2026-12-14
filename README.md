# KämilPay — Telegram Mini App для пополнения игр и подарочных карт

Полноценный рабочий MVP агрегатора цифровых товаров в Telegram: витрина Telegram Mini App, REST API, база данных SQLite, бот на `grammY`, платежи **Telegram Stars (XTR)**, **USDT (Heleket / Cryptomus / NOWPayments)** и **CryptoBot**, адаптер поставщиков (**Sandbox** + готовый клиент **Reloadly API**), реферальная CPA-программа и админ-панель управления наценкой.

---

## Возможности MVP

- **5 разделов приложения (`public/`)**:
  - **Магазин (Витрина)** — 8 категорийных позиций (Steam, PUBG Mobile UC, PlayStation Store TR, Genshin Impact, Apple Gift Card US, Xbox Game Pass Ultimate, Roblox, Valorant VP) и 31 номинал (SKU), поиск, фильтры, промокоды (`WELCOME5`, `GAMER10`, `VIP15`), светлая/тёмная тема.
  - **Заказы** — личная история покупок, статусы оплаты и выданные цифровые коды.
  - **Баланс** — личный счёт в `$`, пополнение через **Telegram Stars**, **USDT** и **CryptoBot** с автоматической конвертацией в `$` по курсу владельца, перевод партнёрских бонусов и история операций.
  - **Профиль** — вход/регистрация по Email + пароль (`scrypt` + `HttpOnly`-сессии) в браузере или автоматический вход по `Telegram.WebApp.initData` в Mini App, партнёрская программа (CPA), промокоды и выход.
  - **Управление** — панель владельца (GMV, чистая прибыль, маржа, настройка курсов конвертации `★ / USDT / RUB → $`, живое редактирование наценок %, статус платёжных шлюзов, последние заказы).
- **Платёжная модель (`src/services/payments/`, `src/services/walletService.js`)**:
  - **Покупки в магазине — строго с внутреннего баланса (`$`)**: мгновенное атомарное списание, запись в историю операций и автоматический возврат при сбое выдачи. При нехватке средств чекаут в 1 клик переводит в раздел **Баланс** с предзаполненной недостающей суммой.
  - **Telegram Stars (`XTR`)**: пополнение баланса на произвольное количество звёзд (например `100 ★` → конвертация в `$` по курсу владельца из раздела **Управление**), генерация ссылок `createInvoiceLink`, обработка `pre_checkout_query` и `successful_payment` в боте.
  - **USDT (`Heleket` / `Cryptomus` / `NOWPayments`)**: пополнение баланса через внешний крипто-шлюз (настраивается через `USDT_GATEWAY_PROVIDER` и `USDT_NETWORK`) + криптографическая проверка подписи webhook (`/webhooks/usdt`).
  - **CryptoBot (`Crypto Pay API`)**: пополнение баланса через `@CryptoBot` (`USDT`, `TON`, `BTC`, `ETH` и др.) + проверка подписи webhook (`crypto-pay-api-signature` HMAC-SHA256).
  - **Sandbox-режим**: при отсутствии боевых токенов в `.env` для каждого шлюза доступна кнопка симуляции пополнения баланса.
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

Откройте `http://localhost:3000` — приложение сразу работает в **Sandbox Preview** (с правами администратора и симуляцией оплаты через Stars, USDT и CryptoBot).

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
4. **USDT (Heleket / Cryptomus / NOWPayments)**:
   - Выберите провайдера в `USDT_GATEWAY_PROVIDER` (`heleket`, `cryptomus` или `nowpayments`) и сеть в `USDT_NETWORK` (например, `TRC20`, `TON`, `BEP20`).
   - Для **Heleket / Cryptomus** укажите `USDT_GATEWAY_MERCHANT_ID` и `USDT_GATEWAY_API_KEY`.
   - Для **NOWPayments** укажите `USDT_GATEWAY_API_KEY` и `USDT_GATEWAY_IPN_SECRET`.
   - Укажите Webhook / IPN URL: `https://your-domain.com/webhooks/usdt`.
5. **CryptoBot (Crypto Pay API)**:
   - Создайте приложение в `@CryptoBot` (или `@CryptoTestnetBot`), вставьте токен в `CRYPTOBOT_TOKEN`.
   - При необходимости настройте список доступных криптовалют в `CRYPTOBOT_ACCEPTED_ASSETS`.
   - Укажите Webhook URL: `https://your-domain.com/webhooks/cryptobot`.
6. **Подключение боевого поставщика (Reloadly)**:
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
│   ├── payments/               # Telegram Stars (XTR), USDT Gateway и CryptoBot
│   └── suppliers/              # Mock-поставщик и адаптер Reloadly API
├── routes/
│   ├── api.js                  # Storefront, Checkout и Admin API
│   └── webhooks.js             # Вебхуки CryptoBot и USDT-шлюза с проверкой подписи
└── bot/
    └── bot.js                  # grammY бот (/start, /orders, /admin, Stars)
public/                         # Telegram Mini App (HTML + Vanilla CSS + JS)
tests/                          # Автотесты (node --test)
```
