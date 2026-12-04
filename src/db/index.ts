import { getDatabase } from '@netlify/database';
import { drizzle } from 'drizzle-orm/node-postgres';
import { drizzle as drizzleNetlify } from 'drizzle-orm/netlify-db';
import { Pool } from 'pg';
import * as schema from './schema.ts';

declare global {
  var _postgresPool: Pool | undefined;
}

export const createPool = () => {
  if (!global._postgresPool) {
    global._postgresPool = new Pool({
      host: process.env.SQL_HOST,
      user: process.env.SQL_USER,
      password: process.env.SQL_PASSWORD,
      database: process.env.SQL_DB_NAME,
      max: 15,
      connectionTimeoutMillis: 15000,
    });

    global._postgresPool.on('error', (err) => {
      console.error('Unexpected error on idle SQL pool client:', err);
    });
  }
  return global._postgresPool;
};

export const db = process.env.NETLIFY_DB_URL
  ? drizzleNetlify({ client: getDatabase(), schema })
  : drizzle({ client: createPool(), schema });
