import { defineConfig } from 'drizzle-kit';
import * as dotenv from 'dotenv';

dotenv.config();

const rawDatabaseUrl = process.env.DATABASE_URL?.trim().replace(/^psql\s+/i, '').replace(/^['"]|['"]$/g, '');
let usableDatabaseUrl: string | undefined;
if (rawDatabaseUrl) {
  try {
    const parsed = new URL(rawDatabaseUrl);
    const pwd = decodeURIComponent(parsed.password || '');
    if (pwd && !/^\*+$/.test(pwd) && !/^<.*>$/.test(pwd)) {
      usableDatabaseUrl = rawDatabaseUrl;
    }
  } catch {
    // Ignore unparseable URL if SQL_* fallback is present
  }
}

const sqlHost = process.env.SQL_HOST;
const sqlDbName = process.env.SQL_DB_NAME;
const user = process.env.SQL_ADMIN_USER || process.env.SQL_USER;
const password = process.env.SQL_ADMIN_PASSWORD || process.env.SQL_PASSWORD;

if (!usableDatabaseUrl && (!sqlHost || !sqlDbName || !user || !password)) {
  throw new Error(
    'Set a valid unmasked DATABASE_URL or SQL_HOST, SQL_DB_NAME, SQL_ADMIN_USER, and SQL_ADMIN_PASSWORD in environment variables.'
  );
}

const isUnixSocket = !usableDatabaseUrl && Boolean(sqlHost?.startsWith('/'));
const useSsl =
  !isUnixSocket &&
  (process.env.SQL_SSL === 'true' ||
    Boolean(usableDatabaseUrl && /sslmode=(require|verify-full|verify-ca)/i.test(usableDatabaseUrl)));

export default defineConfig({
  schema: './src/db/schema.ts',
  out: './drizzle',
  dialect: 'postgresql',
  schemaFilter: ['public'],
  dbCredentials: usableDatabaseUrl
    ? {
        url: usableDatabaseUrl,
        ssl: useSsl ? 'require' : false,
      }
    : {
        host: sqlHost!,
        port: process.env.SQL_PORT ? Number(process.env.SQL_PORT) : 5432,
        user: user!,
        password: password!,
        database: sqlDbName!,
        ssl: useSsl ? 'require' : false,
      },
  verbose: true,
});
