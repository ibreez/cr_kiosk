import crypto from 'node:crypto';
import { count, eq } from 'drizzle-orm';
import { db } from './index.ts';
import { applicationSettings, outlets, roles, users } from './schema.ts';

let seedPromise: Promise<void> | null = null;

export async function ensureSeeded(): Promise<void> {
  if (!seedPromise) {
    seedPromise = runSeed().catch((err) => {
      seedPromise = null;
      throw err;
    });
  }
  return seedPromise;
}

async function runSeed(): Promise<void> {
  try {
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

    for (const r of defaultRoles) {
      await db
        .insert(roles)
        .values(r)
        .onConflictDoUpdate({
          target: roles.name,
          set: { description: r.description, permissions: r.permissions, updatedAt: new Date() },
        });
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
  } catch (error) {
    console.error('Database seed failed:', error);
    throw new Error('Failed to initialize default database records.', { cause: error });
  }
}

export async function getOrCreateUser(uid: string, email: string, displayName?: string) {
  try {
    await ensureSeeded();

    const existing = await db.select().from(users).where(eq(users.uid, uid)).limit(1);
    if (existing[0]) {
      const updated = await db
        .update(users)
        .set({
          email,
          displayName: displayName || existing[0].displayName,
          lastLoginAt: new Date(),
          updatedAt: new Date(),
        })
        .where(eq(users.uid, uid))
        .returning();
      const roleRow = await db.select().from(roles).where(eq(roles.id, updated[0].roleId)).limit(1);
      return { ...updated[0], role: roleRow[0] };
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
        email,
        displayName: displayName || email.split('@')[0],
        roleId: roleRow.id,
        lastLoginAt: new Date(),
      })
      .onConflictDoUpdate({
        target: users.uid,
        set: {
          email,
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
