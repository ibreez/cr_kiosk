import express, { type NextFunction, type Request, type Response } from 'express';
import rateLimit, { ipKeyGenerator } from 'express-rate-limit';
import multer from 'multer';
import { getDatabaseStatusSummary, pool } from './db/index.ts';
import { requireAuth, requirePermission } from './middleware/auth.ts';
import adminRouter from './routes/admin.ts';
import playerRouter from './routes/player.ts';
import {
  getStorageStatusSummary,
  streamLocalSignedMedia,
  verifyS3BucketConnection,
} from './services/storage.ts';

export interface ExpressAppOptions {
  serverless?: boolean;
}

export function createExpressApp(options: ExpressAppOptions = {}) {
  const isServerless = Boolean(options.serverless);
  const app = express();
  app.set('trust proxy', 1);

  // Normalize Netlify Function prefix when invoked via /.netlify/functions/api/*
  app.use((req, _res, next) => {
    if (req.url === '/.netlify/functions/api' || req.url === '/.netlify/functions/api/') {
      req.url = '/api';
    } else if (req.url.startsWith('/.netlify/functions/api/')) {
      req.url = '/api' + req.url.slice('/.netlify/functions/api'.length);
    }
    next();
  });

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
    keyGenerator: (req) => {
      const nfIp = req.headers['x-nf-client-connection-ip'];
      if (typeof nfIp === 'string' && nfIp.trim()) return ipKeyGenerator(nfIp.trim());
      const fwd = req.headers['x-forwarded-for'];
      if (typeof fwd === 'string' && fwd.trim()) return ipKeyGenerator(fwd.split(',')[0].trim());
      return req.ip ? ipKeyGenerator(req.ip) : req.socket?.remoteAddress || 'unknown';
    },
    validate: { ip: false, xForwardedForHeader: false, keyGeneratorIpFallback: false },
  });
  app.use('/api', apiLimiter);

  app.get('/api/health', async (req, res) => {
    const dbSummary = getDatabaseStatusSummary();
    let dbCheck:
      | {
          connected: boolean;
          schemaReady: boolean;
          canCreateSchema?: boolean;
          missingTables?: string[];
          hint: string | null;
        }
      | undefined;

    if (req.query.db === '1') {
      if (!dbSummary.configured) {
        dbCheck = { connected: false, schemaReady: false, hint: dbSummary.warning };
      } else {
        try {
          const expectedTables = [
            'roles',
            'outlets',
            'users',
            'playlists',
            'media',
            'playlist_items',
            'devices',
            'device_tokens',
            'schedules',
            'publish_jobs',
            'device_sync_logs',
            'device_commands',
            'activity_logs',
            'application_settings',
          ];
          const [privRes, tblRes, colRes] = await Promise.all([
            pool.query<{ can_create: boolean }>(
              "SELECT has_schema_privilege(current_user, 'public', 'CREATE') AS can_create"
            ),
            pool.query<{ table_name: string }>(
              "SELECT table_name FROM information_schema.tables WHERE table_schema = 'public'"
            ),
            pool.query<{ column_name: string; data_type: string }>(
              "SELECT column_name, data_type FROM information_schema.columns WHERE table_schema = 'public' AND table_name = 'users' AND column_name IN ('id', 'uid')"
            ),
          ]);
          const existingSet = new Set(tblRes.rows.map((r) => r.table_name));
          const missingTables = expectedTables.filter((t) => !existingSet.has(t));
          const usersIdCol = colRes.rows.find((c) => c.column_name === 'id');
          const usersHasUid = colRes.rows.some((c) => c.column_name === 'uid');
          const incompatibleUsersId =
            usersIdCol && usersIdCol.data_type !== 'uuid' ? usersIdCol.data_type : null;
          const schemaReady =
            missingTables.length === 0 && !incompatibleUsersId && (usersHasUid || !existingSet.has('users'));
          const canCreateSchema = Boolean(privRes.rows[0]?.can_create);
          dbCheck = {
            connected: true,
            schemaReady,
            canCreateSchema,
            ...(missingTables.length > 0 ? { missingTables } : {}),
            hint: incompatibleUsersId
              ? `Existing "users" table has "id" type "${incompatibleUsersId}" instead of "uuid". Use a clean Neon database/branch.`
              : schemaReady
                ? null
                : canCreateSchema
                  ? `Schema needs initialization (${missingTables.length} missing table(s)); will auto-initialize on first request.`
                  : 'Schema tables are missing and the current database user lacks CREATE privilege on schema public.',
          };
        } catch (err) {
          const msg = err instanceof Error ? err.message : String(err);
          const hint = /password authentication/i.test(msg)
            ? 'Password authentication failed'
            : /ssl|tls|pg_hba/i.test(msg)
              ? 'SSL required (set ?sslmode=require or SQL_SSL=true)'
              : /enotfound|eai_again/i.test(msg)
                ? 'Database host unreachable'
                : `Database connection failed: ${msg.slice(0, 120)}`;
          dbCheck = { connected: false, schemaReady: false, hint };
        }
      }
    }

    res.json({
      status: 'ok',
      service: 'BistroScreen Signage CMS',
      realtime: !isServerless,
      serverless: isServerless,
      database: {
        ...dbSummary,
        ...(dbCheck ? { check: dbCheck } : {}),
      },
      storage: getStorageStatusSummary(),
      timestamp: new Date().toISOString(),
    });
  });

  // Authenticated S3/R2 storage connectivity diagnostic (performs ListObjectsV2)
  app.get(
    '/api/diagnostics/storage',
    requireAuth,
    requirePermission('media:write'),
    async (_req, res) => {
      try {
        const result = await verifyS3BucketConnection();
        res.json(result);
      } catch (error) {
        console.error('GET /api/diagnostics/storage unexpected error:', error);
        res.status(500).json({
          ok: false,
          errorName: 'DiagnosticFailure',
          errorMessage: error instanceof Error ? error.message : 'Storage diagnostic check failed',
        });
      }
    }
  );

  // Short-lived HMAC-signed local storage media delivery with HTTP Range support
  app.get('/api/storage/signed/:token', streamLocalSignedMedia);

  // Domain API routers
  app.use('/api/admin', adminRouter);
  app.use('/api/player', playerRouter);

  // Structured JSON error handler for Multer & API middleware errors
  app.use((err: unknown, req: Request, res: Response, next: NextFunction) => {
    if (!req.path.startsWith('/api/')) {
      return next(err);
    }
    if (err instanceof multer.MulterError) {
      const status = err.code === 'LIMIT_FILE_SIZE' ? 413 : 400;
      return res.status(status).json({ error: err.message });
    }
    const message = err instanceof Error ? err.message : 'Internal server error';
    console.error('Unhandled API error:', err);
    return res.status(500).json({ error: message });
  });

  return app;
}
