import crypto from 'node:crypto';
import { count, eq } from 'drizzle-orm';
import { databaseConfigWarning, db, pool } from './index.ts';
import { applicationSettings, outlets, roles, users } from './schema.ts';

let seedPromise: Promise<void> | null = null;
let schemaVerified = false;

const BOOTSTRAP_SCHEMA_SQL = `
CREATE TABLE IF NOT EXISTS "roles" (
  "id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
  "name" text NOT NULL UNIQUE,
  "description" text,
  "permissions" jsonb DEFAULT '[]'::jsonb NOT NULL,
  "created_at" timestamp with time zone DEFAULT now() NOT NULL,
  "updated_at" timestamp with time zone DEFAULT now() NOT NULL
);

CREATE TABLE IF NOT EXISTS "outlets" (
  "id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
  "name" text NOT NULL,
  "code" text NOT NULL UNIQUE,
  "timezone" text DEFAULT 'Asia/Male' NOT NULL,
  "address" text,
  "created_at" timestamp with time zone DEFAULT now() NOT NULL,
  "updated_at" timestamp with time zone DEFAULT now() NOT NULL,
  "deleted_at" timestamp with time zone
);
CREATE INDEX IF NOT EXISTS "idx_outlets_deleted_at" ON "outlets" ("deleted_at");

CREATE TABLE IF NOT EXISTS "users" (
  "id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
  "uid" text NOT NULL UNIQUE,
  "email" text NOT NULL,
  "display_name" text,
  "role_id" uuid NOT NULL REFERENCES "roles"("id"),
  "outlet_id" uuid REFERENCES "outlets"("id"),
  "is_active" boolean DEFAULT true NOT NULL,
  "last_login_at" timestamp with time zone,
  "created_at" timestamp with time zone DEFAULT now() NOT NULL,
  "updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
CREATE INDEX IF NOT EXISTS "idx_users_uid" ON "users" ("uid");
CREATE INDEX IF NOT EXISTS "idx_users_email" ON "users" ("email");
CREATE INDEX IF NOT EXISTS "idx_users_role_id" ON "users" ("role_id");

CREATE TABLE IF NOT EXISTS "playlists" (
  "id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
  "name" text NOT NULL,
  "description" text,
  "outlet_id" uuid REFERENCES "outlets"("id"),
  "current_version" integer DEFAULT 1 NOT NULL,
  "default_image_duration_sec" integer DEFAULT 10 NOT NULL,
  "transition_type" text DEFAULT 'fade' NOT NULL,
  "is_active" boolean DEFAULT true NOT NULL,
  "created_by" uuid REFERENCES "users"("id"),
  "created_at" timestamp with time zone DEFAULT now() NOT NULL,
  "updated_at" timestamp with time zone DEFAULT now() NOT NULL,
  "deleted_at" timestamp with time zone
);
CREATE INDEX IF NOT EXISTS "idx_playlists_outlet_id" ON "playlists" ("outlet_id");
CREATE INDEX IF NOT EXISTS "idx_playlists_deleted_at" ON "playlists" ("deleted_at");

CREATE TABLE IF NOT EXISTS "media" (
  "id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
  "title" text NOT NULL,
  "original_filename" text NOT NULL,
  "mime_type" text NOT NULL,
  "media_type" text NOT NULL,
  "category" text DEFAULT 'Promotions' NOT NULL,
  "storage_provider" text DEFAULT 'local' NOT NULL,
  "storage_key" text NOT NULL,
  "thumbnail_key" text,
  "file_size_bytes" bigint NOT NULL,
  "width" integer,
  "height" integer,
  "duration_sec" integer,
  "checksum_sha256" text NOT NULL,
  "uploaded_by" uuid REFERENCES "users"("id"),
  "created_at" timestamp with time zone DEFAULT now() NOT NULL,
  "updated_at" timestamp with time zone DEFAULT now() NOT NULL,
  "deleted_at" timestamp with time zone
);
CREATE INDEX IF NOT EXISTS "idx_media_type" ON "media" ("media_type");
CREATE INDEX IF NOT EXISTS "idx_media_category" ON "media" ("category");
CREATE INDEX IF NOT EXISTS "idx_media_deleted_at" ON "media" ("deleted_at");

CREATE TABLE IF NOT EXISTS "playlist_items" (
  "id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
  "playlist_id" uuid NOT NULL REFERENCES "playlists"("id") ON DELETE CASCADE,
  "media_id" uuid NOT NULL REFERENCES "media"("id"),
  "sort_order" integer NOT NULL,
  "duration_sec" integer,
  "play_to_completion" boolean DEFAULT true NOT NULL,
  "transition_type" text,
  "created_at" timestamp with time zone DEFAULT now() NOT NULL,
  "updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
CREATE INDEX IF NOT EXISTS "idx_playlist_items_playlist_id" ON "playlist_items" ("playlist_id");
CREATE INDEX IF NOT EXISTS "idx_playlist_items_media_id" ON "playlist_items" ("media_id");
CREATE INDEX IF NOT EXISTS "idx_playlist_items_sort" ON "playlist_items" ("playlist_id", "sort_order");

CREATE TABLE IF NOT EXISTS "devices" (
  "id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
  "device_code" text NOT NULL UNIQUE,
  "pairing_code" text,
  "pairing_expires_at" timestamp with time zone,
  "pairing_status" text DEFAULT 'pending' NOT NULL,
  "name" text NOT NULL,
  "outlet_id" uuid REFERENCES "outlets"("id"),
  "assigned_playlist_id" uuid REFERENCES "playlists"("id"),
  "emergency_playlist_id" uuid REFERENCES "playlists"("id"),
  "emergency_expires_at" timestamp with time zone,
  "android_version" text,
  "screen_resolution" text,
  "orientation" text DEFAULT 'landscape' NOT NULL,
  "app_version" text,
  "available_storage_mb" integer,
  "used_storage_mb" integer,
  "current_playlist_version" integer DEFAULT 0 NOT NULL,
  "current_media_item" text,
  "sync_status" text DEFAULT 'idle' NOT NULL,
  "last_sync_error" text,
  "last_heartbeat_at" timestamp with time zone,
  "last_synced_at" timestamp with time zone,
  "is_online" boolean DEFAULT false NOT NULL,
  "created_at" timestamp with time zone DEFAULT now() NOT NULL,
  "updated_at" timestamp with time zone DEFAULT now() NOT NULL,
  "deleted_at" timestamp with time zone
);
CREATE INDEX IF NOT EXISTS "idx_devices_outlet_id" ON "devices" ("outlet_id");
CREATE INDEX IF NOT EXISTS "idx_devices_pairing_status" ON "devices" ("pairing_status");
CREATE INDEX IF NOT EXISTS "idx_devices_is_online" ON "devices" ("is_online");
CREATE INDEX IF NOT EXISTS "idx_devices_deleted_at" ON "devices" ("deleted_at");

CREATE TABLE IF NOT EXISTS "device_tokens" (
  "id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
  "device_id" uuid NOT NULL REFERENCES "devices"("id") ON DELETE CASCADE,
  "token_hash" text NOT NULL UNIQUE,
  "token_prefix" text NOT NULL,
  "is_revoked" boolean DEFAULT false NOT NULL,
  "revoked_at" timestamp with time zone,
  "last_used_at" timestamp with time zone,
  "expires_at" timestamp with time zone,
  "created_at" timestamp with time zone DEFAULT now() NOT NULL
);
CREATE INDEX IF NOT EXISTS "idx_device_tokens_device_id" ON "device_tokens" ("device_id");
CREATE INDEX IF NOT EXISTS "idx_device_tokens_hash" ON "device_tokens" ("token_hash");

CREATE TABLE IF NOT EXISTS "schedules" (
  "id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
  "name" text NOT NULL,
  "outlet_id" uuid NOT NULL REFERENCES "outlets"("id"),
  "playlist_id" uuid NOT NULL REFERENCES "playlists"("id"),
  "device_id" uuid REFERENCES "devices"("id"),
  "start_date" text NOT NULL,
  "end_date" text,
  "start_time" text NOT NULL,
  "end_time" text NOT NULL,
  "days_of_week" jsonb DEFAULT '[0,1,2,3,4,5,6]'::jsonb NOT NULL,
  "priority" integer DEFAULT 10 NOT NULL,
  "is_active" boolean DEFAULT true NOT NULL,
  "timezone" text DEFAULT 'Asia/Male' NOT NULL,
  "created_by" uuid REFERENCES "users"("id"),
  "created_at" timestamp with time zone DEFAULT now() NOT NULL,
  "updated_at" timestamp with time zone DEFAULT now() NOT NULL,
  "deleted_at" timestamp with time zone
);
CREATE INDEX IF NOT EXISTS "idx_schedules_outlet_id" ON "schedules" ("outlet_id");
CREATE INDEX IF NOT EXISTS "idx_schedules_playlist_id" ON "schedules" ("playlist_id");
CREATE INDEX IF NOT EXISTS "idx_schedules_device_id" ON "schedules" ("device_id");
CREATE INDEX IF NOT EXISTS "idx_schedules_active" ON "schedules" ("is_active", "deleted_at");

CREATE TABLE IF NOT EXISTS "publish_jobs" (
  "id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
  "playlist_id" uuid NOT NULL REFERENCES "playlists"("id"),
  "playlist_version" integer NOT NULL,
  "outlet_id" uuid REFERENCES "outlets"("id"),
  "target_device_ids" jsonb DEFAULT '[]'::jsonb NOT NULL,
  "status" text DEFAULT 'pending' NOT NULL,
  "notes" text,
  "published_by" uuid REFERENCES "users"("id"),
  "created_at" timestamp with time zone DEFAULT now() NOT NULL,
  "updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
CREATE INDEX IF NOT EXISTS "idx_publish_jobs_playlist_id" ON "publish_jobs" ("playlist_id");
CREATE INDEX IF NOT EXISTS "idx_publish_jobs_created_at" ON "publish_jobs" ("created_at");

CREATE TABLE IF NOT EXISTS "device_sync_logs" (
  "id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
  "device_id" uuid NOT NULL REFERENCES "devices"("id") ON DELETE CASCADE,
  "publish_job_id" uuid REFERENCES "publish_jobs"("id"),
  "playlist_id" uuid REFERENCES "playlists"("id"),
  "target_version" integer NOT NULL,
  "status" text DEFAULT 'started' NOT NULL,
  "files_total" integer DEFAULT 0 NOT NULL,
  "files_downloaded" integer DEFAULT 0 NOT NULL,
  "bytes_downloaded" bigint DEFAULT 0 NOT NULL,
  "error_message" text,
  "started_at" timestamp with time zone DEFAULT now() NOT NULL,
  "completed_at" timestamp with time zone
);
CREATE INDEX IF NOT EXISTS "idx_device_sync_logs_device_id" ON "device_sync_logs" ("device_id");
CREATE INDEX IF NOT EXISTS "idx_device_sync_logs_job_id" ON "device_sync_logs" ("publish_job_id");

CREATE TABLE IF NOT EXISTS "device_commands" (
  "id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
  "device_id" uuid NOT NULL REFERENCES "devices"("id") ON DELETE CASCADE,
  "command_type" text NOT NULL,
  "payload" jsonb,
  "status" text DEFAULT 'queued' NOT NULL,
  "issued_by" uuid REFERENCES "users"("id"),
  "delivered_at" timestamp with time zone,
  "acknowledged_at" timestamp with time zone,
  "result_message" text,
  "created_at" timestamp with time zone DEFAULT now() NOT NULL,
  "updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
CREATE INDEX IF NOT EXISTS "idx_device_commands_device_status" ON "device_commands" ("device_id", "status");

CREATE TABLE IF NOT EXISTS "activity_logs" (
  "id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
  "actor_user_id" uuid REFERENCES "users"("id"),
  "actor_email" text,
  "device_id" uuid REFERENCES "devices"("id"),
  "action" text NOT NULL,
  "entity_type" text NOT NULL,
  "entity_id" text,
  "details" jsonb,
  "ip_address" text,
  "created_at" timestamp with time zone DEFAULT now() NOT NULL
);
CREATE INDEX IF NOT EXISTS "idx_activity_logs_created_at" ON "activity_logs" ("created_at");
CREATE INDEX IF NOT EXISTS "idx_activity_logs_entity" ON "activity_logs" ("entity_type", "entity_id");

CREATE TABLE IF NOT EXISTS "application_settings" (
  "id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
  "key" text NOT NULL UNIQUE,
  "value" jsonb NOT NULL,
  "description" text,
  "updated_by" uuid REFERENCES "users"("id"),
  "created_at" timestamp with time zone DEFAULT now() NOT NULL,
  "updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
`;

const BOOTSTRAP_STATEMENTS = BOOTSTRAP_SCHEMA_SQL.split(/;\s*(?:\r?\n|$)/)
  .map((s) => s.trim())
  .filter(Boolean);

const CORE_COLUMN_UPGRADE_STATEMENTS = [
  'ALTER TABLE "roles" ADD COLUMN IF NOT EXISTS "description" text',
  'ALTER TABLE "roles" ADD COLUMN IF NOT EXISTS "permissions" jsonb DEFAULT \'[]\'::jsonb NOT NULL',
  'ALTER TABLE "roles" ADD COLUMN IF NOT EXISTS "created_at" timestamp with time zone DEFAULT now() NOT NULL',
  'ALTER TABLE "roles" ADD COLUMN IF NOT EXISTS "updated_at" timestamp with time zone DEFAULT now() NOT NULL',
  'CREATE UNIQUE INDEX IF NOT EXISTS "roles_name_uidx" ON "roles" ("name")',
  'ALTER TABLE "outlets" ADD COLUMN IF NOT EXISTS "code" text',
  'ALTER TABLE "outlets" ADD COLUMN IF NOT EXISTS "timezone" text DEFAULT \'Asia/Male\' NOT NULL',
  'ALTER TABLE "outlets" ADD COLUMN IF NOT EXISTS "address" text',
  'ALTER TABLE "outlets" ADD COLUMN IF NOT EXISTS "created_at" timestamp with time zone DEFAULT now() NOT NULL',
  'ALTER TABLE "outlets" ADD COLUMN IF NOT EXISTS "updated_at" timestamp with time zone DEFAULT now() NOT NULL',
  'ALTER TABLE "outlets" ADD COLUMN IF NOT EXISTS "deleted_at" timestamp with time zone',
  'CREATE UNIQUE INDEX IF NOT EXISTS "outlets_code_uidx" ON "outlets" ("code")',
  'ALTER TABLE "users" ADD COLUMN IF NOT EXISTS "uid" text',
  'ALTER TABLE "users" ADD COLUMN IF NOT EXISTS "email" text',
  'ALTER TABLE "users" ADD COLUMN IF NOT EXISTS "display_name" text',
  'ALTER TABLE "users" ADD COLUMN IF NOT EXISTS "role_id" uuid REFERENCES "roles"("id")',
  'ALTER TABLE "users" ADD COLUMN IF NOT EXISTS "outlet_id" uuid REFERENCES "outlets"("id")',
  'ALTER TABLE "users" ADD COLUMN IF NOT EXISTS "is_active" boolean DEFAULT true NOT NULL',
  'ALTER TABLE "users" ADD COLUMN IF NOT EXISTS "last_login_at" timestamp with time zone',
  'ALTER TABLE "users" ADD COLUMN IF NOT EXISTS "created_at" timestamp with time zone DEFAULT now() NOT NULL',
  'ALTER TABLE "users" ADD COLUMN IF NOT EXISTS "updated_at" timestamp with time zone DEFAULT now() NOT NULL',
  'CREATE UNIQUE INDEX IF NOT EXISTS "users_uid_uidx" ON "users" ("uid")',
];

async function runStatementWithContext(stmt: string) {
  try {
    await pool.query(stmt);
  } catch (err) {
    const preview = stmt.split('\n')[0]?.slice(0, 80) || 'DDL statement';
    const msg = err instanceof Error ? err.message : String(err);
    throw new Error(`Schema bootstrap failed at "${preview}": ${msg}`, { cause: err });
  }
}

async function ensureDatabaseSchema(): Promise<void> {
  if (schemaVerified) return;
  const [tblCheck, colCheck] = await Promise.all([
    pool.query<{ cnt: number }>(
      `SELECT count(*)::int AS cnt FROM information_schema.tables
       WHERE table_schema = 'public'
         AND table_name IN (
           'roles','outlets','users','playlists','media','playlist_items',
           'devices','device_tokens','schedules','publish_jobs',
           'device_sync_logs','device_commands','activity_logs','application_settings'
         )`
    ),
    pool.query<{ table_name: string; column_name: string; data_type: string }>(
      `SELECT table_name, column_name, data_type FROM information_schema.columns
       WHERE table_schema = 'public'
         AND table_name IN ('roles', 'outlets', 'users')
         AND column_name IN ('id', 'uid', 'role_id')`
    ),
  ]);

  const usersHasUid = colCheck.rows.some(
    (r) => r.table_name === 'users' && r.column_name === 'uid'
  );
  const usersHasRoleId = colCheck.rows.some(
    (r) => r.table_name === 'users' && r.column_name === 'role_id'
  );

  for (const row of colCheck.rows) {
    if (row.column_name === 'id' && row.data_type !== 'uuid') {
      throw new Error(
        `Pre-existing table "public.${row.table_name}" has column "id" of type "${row.data_type}" instead of "uuid". Connect a clean Neon database/branch for BistroScreen.`
      );
    }
  }

  if ((tblCheck.rows[0]?.cnt ?? 0) < 14 || !usersHasUid || !usersHasRoleId) {
    console.warn('[db] Initializing or upgrading database schema tables...');
    // First ensure roles, outlets, users tables & missing columns exist before indexes or FK tables
    for (const stmt of BOOTSTRAP_STATEMENTS.slice(0, 4)) {
      await runStatementWithContext(stmt);
    }
    for (const patchStmt of CORE_COLUMN_UPGRADE_STATEMENTS) {
      await runStatementWithContext(patchStmt);
    }
    for (const stmt of BOOTSTRAP_STATEMENTS) {
      await runStatementWithContext(stmt);
    }
  }
  schemaVerified = true;
}

export async function ensureSeeded(): Promise<void> {
  if (!seedPromise) {
    seedPromise = runSeed().catch((err) => {
      seedPromise = null;
      throw err;
    });
  }
  return seedPromise;
}

async function withDbRetry<T>(fn: () => Promise<T>, maxAttempts = 4): Promise<T> {
  if (databaseConfigWarning) {
    throw new Error(databaseConfigWarning);
  }
  let lastError: unknown;
  for (let attempt = 1; attempt <= maxAttempts; attempt++) {
    try {
      return await fn();
    } catch (err) {
      lastError = err;
      const msg = err instanceof Error ? `${err.message} ${String((err as { cause?: unknown }).cause || '')}` : String(err);
      const isTransient =
        /ECONNREFUSED|ENOENT|ETIMEDOUT|ECONNRESET|57P03|08001|08006|Connection terminated|starting up|timeout/i.test(
          msg
        );
      if (!isTransient || attempt === maxAttempts) {
        throw err;
      }
      await new Promise((resolve) => setTimeout(resolve, attempt * 1000));
    }
  }
  throw lastError;
}

async function runSeed(): Promise<void> {
  try {
    await withDbRetry(async () => {
      await ensureDatabaseSchema();

      const defaultRoles = [
        {
          name: 'super_admin',
          description: 'Full access to outlets, media, playlists, schedules, devices, users, and security settings.',
          permissions: ['*'],
        },
        {
          name: 'manager',
          description: 'Manage media, playlists, schedules, device approvals, and publishing.',
          permissions: [
            'media:read',
            'media:write',
            'playlists:read',
            'playlists:write',
            'schedules:read',
            'schedules:write',
            'devices:read',
            'devices:write',
            'publish:execute',
          ],
        },
        {
          name: 'editor',
          description: 'Upload media and organize playlists and schedules.',
          permissions: ['media:read', 'media:write', 'playlists:read', 'playlists:write', 'schedules:read'],
        },
        {
          name: 'viewer',
          description: 'Read-only access to screens, playlists, and activity logs.',
          permissions: ['media:read', 'playlists:read', 'schedules:read', 'devices:read'],
        },
      ];

      const existingRolesCount = await db.select({ total: count() }).from(roles);
      if ((existingRolesCount[0]?.total ?? 0) < defaultRoles.length) {
        for (const r of defaultRoles) {
          await db
            .insert(roles)
            .values(r)
            .onConflictDoUpdate({
              target: roles.name,
              set: { description: r.description, permissions: r.permissions, updatedAt: new Date() },
            });
        }
      }

      const existingOutlets = await db.select({ total: count() }).from(outlets);
      if ((existingOutlets[0]?.total ?? 0) === 0) {
        await db
          .insert(outlets)
          .values({
            name: 'Flagship Restaurant — Malé',
            code: 'MLE-MAIN',
            timezone: process.env.DEFAULT_TIMEZONE || 'Asia/Male',
            address: 'Boduthakurufaanu Magu, Malé',
          })
          .onConflictDoNothing({ target: outlets.code });
      }

      const defaultPinHash = crypto.createHash('sha256').update('2580').digest('hex');

      const defaults: Array<{ key: string; value: Record<string, unknown>; description: string }> = [
        {
          key: 'restaurant_profile',
          value: {
            brandName: 'BistroScreen Hospitality',
            timezone: process.env.DEFAULT_TIMEZONE || 'Asia/Male',
            defaultImageDurationSec: 10,
            defaultTransition: 'fade',
          },
          description: 'Global restaurant signage defaults and timezone configuration.',
        },
        {
          key: 'kiosk_security',
          value: {
            pinSha256: defaultPinHash,
            heartbeatTimeoutSec: Number(process.env.HEARTBEAT_TIMEOUT_SEC || 90),
            signedUrlTtlSec: 900,
            maxDownloadConcurrency: 2,
          },
          description: 'Kiosk hidden menu PIN hash and synchronization parameters.',
        },
      ];

      for (const item of defaults) {
        await db
          .insert(applicationSettings)
          .values(item)
          .onConflictDoNothing({ target: applicationSettings.key });
      }
    });
  } catch (error) {
    console.error('Database seed failed:', error);
    throw new Error('Failed to initialize default database records.', { cause: error });
  }
}

export async function getOrCreateUser(
  uid: string,
  email: string,
  displayName?: string,
  emailVerified = false
) {
  try {
    await ensureSeeded();

    const normalizedEmail = email.trim().toLowerCase();
    const existing = await db.select().from(users).where(eq(users.uid, uid)).limit(1);
    if (existing[0]) {
      const updated = await db
        .update(users)
        .set({
          email: normalizedEmail,
          displayName: displayName || existing[0].displayName,
          lastLoginAt: new Date(),
          updatedAt: new Date(),
        })
        .where(eq(users.uid, uid))
        .returning();
      const roleRow = await db.select().from(roles).where(eq(roles.id, updated[0].roleId)).limit(1);
      return { ...updated[0], role: roleRow[0] };
    }

    // If the user switched Firebase projects, re-link verified email to preserve existing RBAC role & audit links
    if (emailVerified && normalizedEmail && !normalizedEmail.endsWith('@unknown.local')) {
      const existingByEmail = await db
        .select()
        .from(users)
        .where(eq(users.email, normalizedEmail))
        .limit(1);
      if (existingByEmail[0]) {
        const migrated = await db
          .update(users)
          .set({
            uid,
            displayName: displayName || existingByEmail[0].displayName,
            lastLoginAt: new Date(),
            updatedAt: new Date(),
          })
          .where(eq(users.id, existingByEmail[0].id))
          .returning();
        const roleRow = await db
          .select()
          .from(roles)
          .where(eq(roles.id, migrated[0].roleId))
          .limit(1);
        return { ...migrated[0], role: roleRow[0] };
      }
    }

    // First user registered becomes super_admin automatically; subsequent users default to manager
    const userCountRows = await db.select({ total: count() }).from(users);
    const isFirstUser = (userCountRows[0]?.total ?? 0) === 0;
    const targetRoleName = isFirstUser ? 'super_admin' : 'manager';
    const roleRows = await db.select().from(roles).where(eq(roles.name, targetRoleName)).limit(1);
    const fallbackRoleRows = roleRows.length
      ? roleRows
      : await db.select().from(roles).limit(1);

    const roleRow = fallbackRoleRows[0];
    if (!roleRow) {
      throw new Error('System roles not initialized.');
    }

    const inserted = await db
      .insert(users)
      .values({
        uid,
        email: normalizedEmail,
        displayName: displayName || normalizedEmail.split('@')[0],
        roleId: roleRow.id,
        lastLoginAt: new Date(),
      })
      .onConflictDoUpdate({
        target: users.uid,
        set: {
          email: normalizedEmail,
          lastLoginAt: new Date(),
          updatedAt: new Date(),
        },
      })
      .returning();

    return { ...inserted[0], role: roleRow };
  } catch (error) {
    console.error('getOrCreateUser failed:', error);
    throw new Error('Failed to synchronize authenticated user profile.', { cause: error });
  }
}
