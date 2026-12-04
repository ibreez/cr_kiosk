import crypto from 'node:crypto';

interface PendingTokenHandoff {
  rawToken: string;
  pairingCode: string;
  expiresAt: number;
}

// Ephemeral in-memory one-time handoff store so raw device tokens are never persisted in DB
// or exposed in Admin CMS responses; devices claim the token once using deviceCode + pairingCode.
const handoffStore = new Map<string, PendingTokenHandoff>();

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

export function storeTokenHandoff(deviceCode: string, pairingCode: string, rawToken: string, ttlMs = 15 * 60 * 1000) {
  handoffStore.set(deviceCode.toUpperCase(), {
    rawToken,
    pairingCode: pairingCode.toUpperCase(),
    expiresAt: Date.now() + ttlMs,
  });
}

export function claimTokenHandoff(deviceCode: string, pairingCode: string): string | null {
  const key = deviceCode.toUpperCase();
  const entry = handoffStore.get(key);
  if (!entry) return null;
  if (Date.now() > entry.expiresAt) {
    handoffStore.delete(key);
    return null;
  }
  if (entry.pairingCode !== pairingCode.toUpperCase()) {
    return null;
  }
  handoffStore.delete(key);
  return entry.rawToken;
}

export function clearTokenHandoff(deviceCode: string) {
  handoffStore.delete(deviceCode.toUpperCase());
}
