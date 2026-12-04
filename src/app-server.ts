import http from 'node:http';
import express from 'express';
import rateLimit from 'express-rate-limit';
import adminRouter from './routes/admin.ts';
import playerRouter from './routes/player.ts';
import { initRealtimeServer } from './services/realtime.ts';
import { streamLocalSignedMedia } from './services/storage.ts';

export function createApiServer({ onNetlify = false } = {}) {
  const app = express();
  app.set('trust proxy', onNetlify ? false : 1);
  app.locals.requireAdminAllowlist = onNetlify;

  app.use((_req, res, next) => {
    res.setHeader('X-Content-Type-Options', 'nosniff');
    res.setHeader('Referrer-Policy', 'strict-origin-when-cross-origin');
    next();
  });

  app.use(express.json({ limit: '5mb' }));
  app.use('/api', rateLimit({
    windowMs: 60 * 1000,
    max: 300,
    standardHeaders: true,
    legacyHeaders: false,
    validate: { xForwardedForHeader: !onNetlify },
  }));

  app.get('/api/health', (_req, res) => {
    res.json({
      status: 'ok',
      service: 'BistroScreen Signage CMS',
      timestamp: new Date().toISOString(),
    });
  });

  app.get('/api/storage/signed/:token', streamLocalSignedMedia);
  app.use('/api/admin', adminRouter);
  app.use('/api/player', playerRouter);

  const httpServer = http.createServer(app);
  initRealtimeServer(httpServer, { onNetlify });
  return { app, httpServer };
}
