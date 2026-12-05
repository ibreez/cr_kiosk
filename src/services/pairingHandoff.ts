import crypto from 'node:crypto';
import { eq } from 'drizzle-orm';
import { db, hasDatabaseConfig } from '../db/index.ts';
import { applicationSettings } from '../db/schema.ts';

interface PendingTokenHandoff {
  rawToken: string;
  pairingCode: string;
  expiresAt: number;
}

interface EncryptedHandoffRecord {
  iv: string;
  tag: string;
  cipher: string;
  pairingCodeHash: string;
  expiresAt: number;
}

// In-memory fallback for environments without DB config (e.g. unit tests)
const handoffStore = new Map<string, PendingTokenHandoff>();
const EPHEMERAL_FALLBACK_KEY = crypto.randomBytes(32).toString('hex');

function getEncryptionKey(): Buffer {
  const secret =
    process.env.MEDIA_SIGNING_SECRET && process.env.MEDIA_SIGNING_SECRET.length >= 16
      ? process.env.MEDIA_SIGNING_SECRET
      : EPHEMERAL_FALLBACK_KEY;
  return crypto.createHash('sha256').update(secret).digest();
}

function hashPairingCode(code: string): string {
  return crypto.createHash('sha256').update(code.toUpperCase()).digest('hex');
}

function encryptToken(rawToken: string): { iv: string; tag: string; cipher: string } {
  const iv = crypto.randomBytes(12);
  const cipher = crypto.createCipheriv('aes-256-gcm', getEncryptionKey(), iv);
  const encrypted = Buffer.concat([cipher.update(rawToken, 'utf8'), cipher.final()]);
  const tag = cipher.getAuthTag();
  return {
    iv: iv.toString('base64url'),
    tag: tag.toString('base64url'),
    cipher: encrypted.toString('base64url'),
  };
}

function decryptToken(record: EncryptedHandoffRecord): string | null {
  try {
    const decipher = crypto.createDecipheriv(
      'aes-256-gcm',
      getEncryptionKey(),
      Buffer.from(record.iv, 'base64url')
    );
    decipher.setAuthTag(Buffer.from(record.tag, 'base64url'));
    const decrypted = Buffer.concat([
      decipher.update(Buffer.from(record.cipher, 'base64url')),
      decipher.final(),
    ]);
    return decrypted.toString('utf8');
  } catch {
    return null;
  }
}

export function generatePairingCode(): string {
  const chars = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
  let out = '';
  for (let i = 0; i < 6; i++) {
    out += chars[crypto.randomInt(0, chars.length)];
  }
  return out;
}

export function generateRawDeviceToken(): string {
  return `ksk_${crypto.randomBytes(24).toString('base64url')}`;
}

export async function storeTokenHandoff(
  deviceCode: string,
  pairingCode: string,
  rawToken: string,
  ttlMs = 15 * 60 * 1000
): Promise<void> {
  const normalizedDeviceCode = deviceCode.toUpperCase();
  const normalizedPairingCode = pairingCode.toUpperCase();
  const expiresAt = Date.now() + ttlMs;

  handoffStore.set(normalizedDeviceCode, {
    rawToken,
    pairingCode: normalizedPairingCode,
    expiresAt,
  });

  if (!hasDatabaseConfig) {
    return;
  }

  const encrypted = encryptToken(rawToken);
  const record: EncryptedHandoffRecord = {
    ...encrypted,
    pairingCodeHash: hashPairingCode(normalizedPairingCode),
    expiresAt,
  };
  const dbKey = `pairing_handoff:${normalizedDeviceCode}`;

  await db
    .insert(applicationSettings)
    .values({
      key: dbKey,
      value: record as unknown as Record<string, unknown>,
      description: 'Ephemeral encrypted one-time kiosk pairing handoff',
    })
    .onConflictDoUpdate({
      target: applicationSettings.key,
      set: {
        value: record as unknown as Record<string, unknown>,
        updatedAt: new Date(),
      },
    });
}

export async function claimTokenHandoff(
  deviceCode: string,
  pairingCode: string
): Promise<string | null> {
  const normalizedDeviceCode = deviceCode.toUpperCase();
  const normalizedPairingCode = pairingCode.toUpperCase();

  if (!hasDatabaseConfig) {
    const entry = handoffStore.get(normalizedDeviceCode);
    if (!entry) return null;
    if (Date.now() > entry.expiresAt) {
      handoffStore.delete(normalizedDeviceCode);
      return null;
    }
    if (entry.pairingCode !== normalizedPairingCode) {
      return null;
    }
    handoffStore.delete(normalizedDeviceCode);
    return entry.rawToken;
  }

  const dbKey = `pairing_handoff:${normalizedDeviceCode}`;
  const rows = await db
    .select()
    .from(applicationSettings)
    .where(eq(applicationSettings.key, dbKey))
    .limit(1);

  const row = rows[0];
  if (!row) {
    // Fallback to in-memory store if DB didn't have it
    const entry = handoffStore.get(normalizedDeviceCode);
    if (!entry || Date.now() > entry.expiresAt || entry.pairingCode !== normalizedPairingCode) {
      return null;
    }
    handoffStore.delete(normalizedDeviceCode);
    return entry.rawToken;
  }

  const record = row.value as unknown as EncryptedHandoffRecord;
  if (!record || !record.expiresAt || Date.now() > record.expiresAt) {
    await db.delete(applicationSettings).where(eq(applicationSettings.key, dbKey));
    handoffStore.delete(normalizedDeviceCode);
    return null;
  }

  const incomingHash = hashPairingCode(normalizedPairingCode);
  const a = Buffer.from(incomingHash, 'utf8');
  const b = Buffer.from(record.pairingCodeHash || '', 'utf8');
  if (a.length !== b.length || !crypto.timingSafeEqual(a, b)) {
    return null;
  }

  // Atomic single-use deletion
  const deleted = await db
    .delete(applicationSettings)
    .where(eq(applicationSettings.key, dbKey))
    .returning();

  handoffStore.delete(normalizedDeviceCode);
  if (!deleted[0]) {
    return null;
  }

  return decryptToken(record);
}

export async function clearTokenHandoff(deviceCode: string): Promise<void> {
  const normalizedDeviceCode = deviceCode.toUpperCase();
  handoffStore.delete(normalizedDeviceCode);

  if (!hasDatabaseConfig) {
    return;
  }

  const dbKey = `pairing_handoff:${normalizedDeviceCode}`;
  await db.delete(applicationSettings).where(eq(applicationSettings.key, dbKey));
}
