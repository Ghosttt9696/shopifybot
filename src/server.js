import path from 'node:path';
import express from 'express';
import { config } from './config.js';
import { getDb, closeDb } from './db/database.js';
import { seedDatabase } from './db/seed.js';
import { apiRouter } from './routes/api.js';
import { webhooksRouter } from './routes/webhooks.js';
import { startTelegramBot } from './bot/bot.js';

export function createApp() {
  const db = getDb();
  seedDatabase(db);

  const app = express();
  app.disable('x-powered-by');

  // Capture rawBody for webhook cryptographic HMAC verification
  app.use(
    express.json({
      limit: '256kb',
      verify: (req, _res, buf) => {
        req.rawBody = buf.toString('utf8');
      },
    })
  );

  app.get('/health', (_req, res) => {
    res.json({
      ok: true,
      service: 'kamilpay-tma',
      supplierMode: config.supplier.mode,
      botConfigured: Boolean(config.telegram.botToken),
      usdtGatewayProvider: config.usdtGateway.provider,
      usdtGatewayConfigured: Boolean(
        config.usdtGateway.provider === 'nowpayments'
          ? config.usdtGateway.apiKey
          : config.usdtGateway.merchantId && config.usdtGateway.apiKey
      ),
      cryptoBotConfigured: Boolean(config.cryptoBot.token),
      timestamp: new Date().toISOString(),
    });
  });

  app.use('/api', apiRouter);
  app.use('/webhooks', webhooksRouter);

  const publicDir = path.join(config.rootDir, 'public');
  app.use(express.static(publicDir, { extensions: ['html'] }));

  app.get('/{*splat}', (_req, res) => {
    res.sendFile(path.join(publicDir, 'index.html'));
  });

  return app;
}

const isDirectExecution = process.argv[1] && process.argv[1].endsWith('server.js');
if (isDirectExecution) {
  const app = createApp();
  const server = app.listen(config.port, '0.0.0.0', () => {
    console.log(`[KämilPay] Server listening on http://localhost:${config.port}`);
    console.log(`[KämilPay] Supplier mode: ${config.supplier.mode} | Demo auth: ${config.telegram.allowDemoAuth}`);
  });

  let botInstance = null;
  startTelegramBot()
    .then((b) => {
      botInstance = b;
    })
    .catch((err) => {
      console.error('[KämilPay] Bot failed to start:', err.message);
    });

  const shutdown = () => {
    console.log('[KämilPay] Shutting down gracefully...');
    if (botInstance) {
      botInstance.stop();
    }
    server.close(() => {
      closeDb();
      process.exit(0);
    });
  };

  process.on('SIGINT', shutdown);
  process.on('SIGTERM', shutdown);
}
