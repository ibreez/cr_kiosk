import 'dotenv/config';
import http from 'node:http';
import path from 'node:path';
import express from 'express';
import rateLimit from 'express-rate-limit';
import { createServer as createViteServer } from 'vite';
import adminRouter from './src/routes/admin.ts';
import playerRouter from './src/routes/player.ts';
import { initRealtimeServer } from './src/services/realtime.ts';
import { streamLocalSignedMedia } from './src/services/storage.ts';

const PORT = Number(process.env.PORT || 3000);
const isProduction = process.env.NODE_ENV === 'production';

export async function createAppServer() {
  const app = express();
  app.set('trust proxy', 1);

  // Global security headers
  app.use((_req, res, next) => {
    res.setHeader('X-Content-Type-Options', 'nosniff');
    res.setHeader('Referrer-Policy', 'strict-origin-when-cross-origin');
    next();
  });

  app.use(express.json({ limit: '5mb' }));

  const apiLimiter = rateLimit({
    windowMs: 60 * 1000,
    max: 300,
    standardHeaders: true,
    legacyHeaders: false,
  });
  app.use('/api', apiLimiter);

  app.get('/api/health', (_req, res) => {
    res.json({
      status: 'ok',
      service: 'BistroScreen Signage CMS',
      timestamp: new Date().toISOString(),
    });
  });

  // Short-lived HMAC-signed local storage media delivery with HTTP Range support
  app.get('/api/storage/signed/:token', streamLocalSignedMedia);

  // Domain API routers
  app.use('/api/admin', adminRouter);
  app.use('/api/player', playerRouter);

  const httpServer = http.createServer(app);
  initRealtimeServer(httpServer);

  if (!isProduction) {
    const vite = await createViteServer({
      server: {
        middlewareMode: true,
        allowedHosts: true,
        hmr: false,
        ws: {
          server: httpServer,
          path: '/vite-hmr',
        },
        watch: null,
      },
      appType: 'spa',
    });
    app.use(vite.middlewares);
  } else {
    const distDir = path.resolve(process.cwd(), 'dist');
    app.use(express.static(distDir, { index: false }));
    app.get('*', (req, res, next) => {
      if (req.path.startsWith('/api/') || req.path.startsWith('/socket.io/')) {
        return next();
      }
      res.sendFile(path.join(distDir, 'index.html'));
    });
  }

  return { app, httpServer };
}

const isMainModule =
  typeof process !== 'undefined' &&
  process.argv[1] &&
  path.resolve(process.argv[1]) === path.resolve(new URL(import.meta.url).pathname);

if (isMainModule) {
  createAppServer()
    .then(({ httpServer }) => {
      httpServer.listen(PORT, '0.0.0.0', () => {
        console.log(`BistroScreen Signage CMS & Kiosk Server listening on http://0.0.0.0:${PORT}`);
      });
    })
    .catch((err) => {
      console.error('Failed to start server:', err);
      process.exit(1);
    });
}
