import { drizzle } from 'drizzle-orm/node-postgres';
import { Pool } from 'pg';
import * as schema from './schema.ts';

declare global {
  var _postgresPool: Pool | undefined;
}

export const isServerlessRuntime = Boolean(
  process.env.NETLIFY ||
    process.env.AWS_LAMBDA_FUNCTION_NAME ||
    process.env.VERCEL
);

function parseUsableDatabaseUrl(rawUrl: string | undefined): {
  url: string | null;
  reason: string | null;
} {
  if (!rawUrl || !rawUrl.trim()) {
    return { url: null, reason: null };
  }
  const cleaned = rawUrl
    .trim()
    .replace(/^psql\s+/i, '')
    .replace(/^['"]|['"]$/g, '');
  try {
    const parsed = new URL(cleaned);
    const pwd = decodeURIComponent(parsed.password || '');
    if (!pwd || /^\*+$/.test(pwd) || /^<.*>$/.test(pwd) || pwd === 'MY_PASSWORD') {
      return {
        url: null,
        reason: 'DATABASE_URL contains a masked or placeholder password (such as ********).',
      };
    }
    return { url: cleaned, reason: null };
  } catch {
    return {
      url: null,
      reason: 'DATABASE_URL is not a valid PostgreSQL connection string.',
    };
  }
}

const parsedDbUrl = parseUsableDatabaseUrl(process.env.DATABASE_URL);
const hasSqlVars = Boolean(process.env.SQL_HOST && process.env.SQL_DB_NAME && process.env.SQL_USER);

export const hasDatabaseConfig = Boolean(parsedDbUrl.url || hasSqlVars);

const isManagedCloudPostgres = Boolean(
  parsedDbUrl.url &&
    /(neon\.tech|supabase\.co|render\.com|rds\.amazonaws\.com)/i.test(parsedDbUrl.url) &&
    !/sslmode=disable/i.test(parsedDbUrl.url)
);

const connectionString = parsedDbUrl.url;
const isUnixSocket = !connectionString && Boolean(process.env.SQL_HOST?.startsWith('/'));
const effectiveSsl =
  !isUnixSocket &&
  (process.env.SQL_SSL === 'true' ||
    Boolean(connectionString && /sslmode=(require|verify-full|verify-ca)/i.test(connectionString)) ||
    (process.env.SQL_SSL !== 'false' && isManagedCloudPostgres));

export const databaseConfigWarning: string | null = parsedDbUrl.reason
  ? hasSqlVars
    ? null
    : `${parsedDbUrl.reason} Reveal the unmasked password in your database dashboard before setting DATABASE_URL.`
  : !hasDatabaseConfig
    ? 'No PostgreSQL connection configured. Set DATABASE_URL (or SQL_HOST, SQL_USER, SQL_DB_NAME).'
    : null;

export function getDatabaseStatusSummary() {
  return {
    configured: hasDatabaseConfig && !databaseConfigWarning,
    mode: connectionString ? ('url' as const) : hasSqlVars ? ('sql_host' as const) : ('none' as const),
    ssl: effectiveSsl,
    warning: databaseConfigWarning,
  };
}

export const createPool = () => {
  if (!global._postgresPool) {
    if (parsedDbUrl.reason && hasSqlVars) {
      console.warn(`[db] ${parsedDbUrl.reason} Falling back to SQL_HOST Cloud SQL configuration.`);
    } else if (databaseConfigWarning) {
      console.warn(`[db] ${databaseConfigWarning}`);
    }

    const basePoolOptions = {
      ssl: effectiveSsl ? { rejectUnauthorized: false } : undefined,
      max: isServerlessRuntime ? 3 : 15,
      idleTimeoutMillis: isServerlessRuntime ? 5000 : 10000,
      connectionTimeoutMillis: 30000,
      keepAlive: true,
      keepAliveInitialDelayMillis: 10000,
      allowExitOnIdle: true,
    };

    global._postgresPool = new Pool(
      connectionString
        ? {
            connectionString,
            ...basePoolOptions,
          }
        : {
            host: process.env.SQL_HOST,
            port: process.env.SQL_PORT ? Number(process.env.SQL_PORT) : 5432,
            user: process.env.SQL_USER,
            password: process.env.SQL_PASSWORD,
            database: process.env.SQL_DB_NAME,
            ...basePoolOptions,
          }
    );

    global._postgresPool.on('error', (err) => {
      const pgCode = (err as Error & { code?: unknown }).code;
      const code = typeof pgCode === 'string' ? pgCode : '';
      const message = err instanceof Error ? err.message : String(err);
      const isTransientIdleDisconnect =
        /Connection terminated|ECONNRESET|EPIPE|ETIMEDOUT|terminating connection due to administrator command/i.test(
          message
        ) || ['57P01', '57P02', '57P03', '08006', '08003', 'ECONNRESET', 'EPIPE', 'ETIMEDOUT'].includes(code);

      if (isTransientIdleDisconnect) {
        console.warn(`[db] Idle SQL client closed (${message}); pool will reconnect on next query.`);
        return;
      }

      console.error(`[db] SQL pool error: ${message}`);
    });
  }
  return global._postgresPool;
};

export const pool = createPool();
export const db = drizzle(pool, { schema });
