import { Bot, InlineKeyboard } from 'grammy';
import { config } from '../config.js';
import { getDb, upsertUser } from '../db/database.js';
import {
  completePaymentAndFulfill,
  hydrateOrder,
  setOrderNotificationHandler,
} from '../services/orderService.js';
import { completeBalanceTopup } from '../services/walletService.js';

let activeBot = null;

function formatOrderMessage(order) {
  const res = order.delivery_result || {};
  const lines = [
    `✅ <b>Заказ ${order.id} выполнен!</b>`,
    ``,
    `🎮 <b>Товар:</b> ${order.product_title} — ${order.sku_label}`,
    `💳 <b>Оплачено:</b> ${order.payment_amount} ${order.payment_currency}`,
  ];

  if (res.type === 'redeem_code' && res.code) {
    lines.push(``);
    lines.push(`🔑 <b>Код активации:</b> <code>${res.code}</code>`);
    if (res.serial) {
      lines.push(`🧾 <b>Серийный номер:</b> <code>${res.serial}</code>`);
    }
  } else if (res.type === 'account_topup') {
    lines.push(`👤 <b>Аккаунт:</b> <code>${res.targetAccount}</code>`);
    if (res.server) {
      lines.push(`🌐 <b>Сервер:</b> ${res.server}`);
    }
    if (res.receiptNumber) {
      lines.push(`🧾 <b>Транзакция:</b> <code>${res.receiptNumber}</code>`);
    }
  }

  if (res.instructions) {
    lines.push(``);
    lines.push(`ℹ️ ${res.instructions}`);
  }

  return lines.join('\n');
}

export function createTelegramBot() {
  if (!config.telegram.botToken) {
    console.log('[Bot] BOT_TOKEN is not set — running in Mini App Sandbox mode (bot polling disabled).');
    return null;
  }

  const bot = new Bot(config.telegram.botToken);

  bot.command('start', async (ctx) => {
    const db = getDb();
    const startParam = ctx.match || '';
    const user = upsertUser(db, ctx.from, startParam);

    const keyboard = new InlineKeyboard();
    if (config.webappUrl.startsWith('https://')) {
      keyboard.webApp('🛍 Открыть витрину KämilPay', config.webappUrl);
    } else {
      keyboard.url('🛍 Открыть витрину (требуется HTTPS)', config.webappUrl);
    }

    const welcomeText = [
      `Привет, <b>${user.first_name}</b>! 👋`,
      ``,
      `<b>KämilPay</b> — моментальное пополнение игровых аккаунтов и официальные подарочные карты прямо в Telegram.`,
      ``,
      `• Steam, PUBG Mobile, Genshin Impact, Valorant`,
      `• PlayStation Store (TR), Apple (US), Xbox Game Pass, Roblox`,
      `• Пополнение баланса через Telegram Stars ⭐, USDT и CryptoBot — мгновенная покупка с баланса`,
      `• Реферальная программа: <b>${Math.round(config.referralBonusRate * 100)}%</b> с каждой покупки друзей`,
    ].join('\n');

    await ctx.reply(welcomeText, {
      parse_mode: 'HTML',
      reply_markup: keyboard,
    });
  });

  bot.command('orders', async (ctx) => {
    const db = getDb();
    const rows = db
      .prepare('SELECT * FROM orders WHERE user_id = ? ORDER BY created_at DESC LIMIT 5')
      .all(ctx.from.id)
      .map(hydrateOrder);

    if (!rows.length) {
      return ctx.reply('У вас пока нет заказов. Откройте витрину KämilPay, чтобы сделать первую покупку!');
    }

    const lines = rows.map((o) => {
      const statusIcon = o.status === 'delivered' ? '✅' : o.status === 'pending_payment' ? '⏳' : '❌';
      const codeSnippet = o.delivery_result?.code ? ` | Код: <code>${o.delivery_result.code}</code>` : '';
      return `${statusIcon} <b>${o.id}</b> — ${o.product_title} (${o.sku_label})${codeSnippet}`;
    });

    await ctx.reply(`<b>Ваши последние заказы:</b>\n\n${lines.join('\n')}`, { parse_mode: 'HTML' });
  });

  bot.command('admin', async (ctx) => {
    if (!config.telegram.adminIds.has(ctx.from.id)) {
      return ctx.reply('Доступ только для администраторов.');
    }

    const db = getDb();
    const stats = db
      .prepare(`
        SELECT
          COUNT(*) AS total_orders,
          SUM(CASE WHEN status = 'delivered' THEN 1 ELSE 0 END) AS delivered_orders,
          COALESCE(SUM(CASE WHEN status = 'delivered' THEN retail_usd ELSE 0 END), 0) AS gmv_usd,
          COALESCE(SUM(CASE WHEN status = 'delivered' THEN net_profit_usd ELSE 0 END), 0) AS profit_usd
        FROM orders
      `)
      .get();

    const usersCount = db.prepare('SELECT COUNT(*) AS cnt FROM users').get().cnt;

    const msg = [
      `📊 <b>KämilPay — Сводка администратора</b>`,
      ``,
      `👥 Пользователей: <b>${usersCount}</b>`,
      `📦 Заказов всего / выполнено: <b>${stats.total_orders} / ${stats.delivered_orders || 0}</b>`,
      `💰 Оборот (GMV): <b>$${Number(stats.gmv_usd || 0).toFixed(2)}</b>`,
      `📈 Чистая прибыль: <b>$${Number(stats.profit_usd || 0).toFixed(2)}</b>`,
    ].join('\n');

    await ctx.reply(msg, { parse_mode: 'HTML' });
  });

  // Telegram Stars (XTR) pre-checkout validation
  bot.on('pre_checkout_query', async (ctx) => {
    try {
      const payload = JSON.parse(ctx.preCheckoutQuery.invoice_payload || '{}');
      const db = getDb();

      if (String(payload.orderId || '').startsWith('TOP-')) {
        const tx = db.prepare('SELECT * FROM wallet_transactions WHERE id = ?').get(payload.orderId);
        if (!tx) {
          return ctx.answerPreCheckoutQuery(false, {
            error_message: 'Счёт на пополнение не найден или устарел.',
          });
        }
        if (tx.status === 'completed') {
          return ctx.answerPreCheckoutQuery(false, {
            error_message: 'Этот счёт уже оплачен.',
          });
        }
        return ctx.answerPreCheckoutQuery(true);
      }

      const order = db.prepare('SELECT * FROM orders WHERE id = ?').get(payload.orderId);

      if (!order) {
        return ctx.answerPreCheckoutQuery(false, {
          error_message: 'Заказ не найден или устарел. Попробуйте оформить заново.',
        });
      }

      if (order.status === 'delivered') {
        return ctx.answerPreCheckoutQuery(false, {
          error_message: 'Этот заказ уже оплачен и доставлен.',
        });
      }

      return ctx.answerPreCheckoutQuery(true);
    } catch (err) {
      console.error('[Bot] pre_checkout_query error:', err);
      return ctx.answerPreCheckoutQuery(false, {
        error_message: 'Внутренняя ошибка проверки заказа.',
      });
    }
  });

  // Telegram Stars (XTR) successful payment fulfillment
  bot.on('message:successful_payment', async (ctx) => {
    try {
      const sp = ctx.message.successful_payment;
      const payload = JSON.parse(sp.invoice_payload || '{}');
      if (!payload.orderId) return;

      if (String(payload.orderId).startsWith('TOP-')) {
        const result = completeBalanceTopup(payload.orderId, sp.telegram_payment_charge_id);
        await ctx.reply(
          `✅ <b>Баланс пополнен на $${Number(result.transaction.amount_usd).toFixed(2)}!</b>\nТекущий баланс: <b>$${Number(result.balance_usd).toFixed(2)}</b>`,
          { parse_mode: 'HTML' }
        );
        return;
      }

      await completePaymentAndFulfill(payload.orderId, sp.telegram_payment_charge_id);
    } catch (err) {
      console.error('[Bot] successful_payment error:', err);
      await ctx.reply('Оплата получена, но при выдаче возникла ошибка. Поддержка уже уведомлена.');
    }
  });

  bot.catch((err) => {
    console.error('[Bot] Unhandled grammY error:', err.message);
  });

  // Wire delivery notification hook so orders completed from Mini App also message the user in Telegram
  setOrderNotificationHandler(async (order) => {
    if (!activeBot || !order?.user_id) return;
    const db = getDb();
    const owner = db.prepare('SELECT telegram_linked FROM users WHERE telegram_id = ?').get(order.user_id);
    if (!owner || !owner.telegram_linked) return;
    await activeBot.api.sendMessage(order.user_id, formatOrderMessage(order), {
      parse_mode: 'HTML',
    });
  });

  activeBot = bot;
  return bot;
}

export async function startTelegramBot() {
  const bot = createTelegramBot();
  if (!bot) return null;

  bot.start({
    onStart: (botInfo) => {
      console.log(`[Bot] Connected as @${botInfo.username}`);
    },
  });

  return bot;
}
