import crypto from 'node:crypto';
import type { NextFunction, Request, Response } from 'express';
import { and, eq, isNull } from 'drizzle-orm';
import { db } from '../db/index.ts';
import { devices, deviceTokens, roles, users } from '../db/schema.ts';
import { getOrCreateUser } from '../db/seed.ts';
import { adminAuth, isAllowedAdmin } from '../lib/firebase-admin.ts';

export interface AuthenticatedUser {
  id: string;
  uid: string;
  email: string;
  displayName: string | null;
  roleId: string;
  roleName: string;
  permissions: string[];
  outletId: string | null;
}

export interface AuthRequest extends Request {
  authUser?: AuthenticatedUser;
}

export interface DeviceRecord {
  id: string;
  deviceCode: string;
  name: string;
  outletId: string | null;
  assignedPlaylistId: string | null;
  emergencyPlaylistId: string | null;
  emergencyExpiresAt: Date | null;
  pairingStatus: string;
  orientation: string;
  currentPlaylistVersion: number;
}

export interface DeviceRequest extends Request {
  device?: DeviceRecord;
  deviceTokenId?: string;
}

export function hashToken(rawToken: string): string {
  return crypto.createHash('sha256').update(rawToken).digest('hex');
}

export const requireAuth = async (req: AuthRequest, res: Response, next: NextFunction) => {
  const authHeader = req.headers.authorization;
  if (!authHeader || !authHeader.startsWith('Bearer ')) {
    return res.status(401).json({ error: 'Unauthorized: Missing bearer token' });
  }

  const token = authHeader.slice('Bearer '.length).trim();
  if (!token) {
    return res.status(401).json({ error: 'Unauthorized: Empty bearer token' });
  }

  const decoded = await adminAuth.verifyIdToken(token).catch(() => null);
  if (!decoded) {
    return res.status(401).json({ error: 'Unauthorized: Invalid or expired session token' });
  }
  if (req.app.locals.requireAdminAllowlist && !isAllowedAdmin(decoded)) {
    return res.status(403).json({ error: 'This Google account is not authorized to access the admin dashboard.' });
  }

  try {
    const email = decoded.email || `${decoded.uid}@unknown.local`;
    const dbUser = await getOrCreateUser(decoded.uid, email, decoded.name);
    if (!dbUser.isActive) {
      return res.status(403).json({ error: 'Account is deactivated. Contact an administrator.' });
    }

    const roleRows = await db.select().from(roles).where(eq(roles.id, dbUser.roleId)).limit(1);
    const role = roleRows[0];

    req.authUser = {
      id: dbUser.id,
      uid: dbUser.uid,
      email: dbUser.email,
      displayName: dbUser.displayName,
      roleId: dbUser.roleId,
      roleName: role?.name ?? 'viewer',
      permissions: role?.permissions ?? [],
      outletId: dbUser.outletId,
    };

    next();
  } catch (error) {
    console.error('Administrator profile lookup failed:', error);
    return res.status(500).json({ error: 'Unable to load administrator account' });
  }
};

export const requirePermission = (permission: string) => {
  return (req: AuthRequest, res: Response, next: NextFunction) => {
    const authUser = req.authUser;
    if (!authUser) {
      return res.status(401).json({ error: 'Unauthorized' });
    }
    if (
      authUser.roleName === 'super_admin' ||
      authUser.permissions.includes('*') ||
      authUser.permissions.includes(permission)
    ) {
      return next();
    }
    return res.status(403).json({ error: `Forbidden: Missing permission ${permission}` });
  };
};

export async function verifyDeviceBearerToken(rawToken: string): Promise<{
  device: DeviceRecord;
  tokenId: string;
} | null> {
  if (!rawToken || !rawToken.startsWith('ksk_')) {
    return null;
  }

  const tokenHash = hashToken(rawToken);
  const rows = await db
    .select({
      tokenId: deviceTokens.id,
      isRevoked: deviceTokens.isRevoked,
      expiresAt: deviceTokens.expiresAt,
      device: devices,
    })
    .from(deviceTokens)
    .innerJoin(devices, eq(deviceTokens.deviceId, devices.id))
    .where(
      and(
        eq(deviceTokens.tokenHash, tokenHash),
        eq(deviceTokens.isRevoked, false),
        isNull(devices.deletedAt)
      )
    )
    .limit(1);

  const match = rows[0];
  if (!match) return null;
  if (match.expiresAt && match.expiresAt.getTime() < Date.now()) return null;
  if (match.device.pairingStatus !== 'approved') return null;

  await db
    .update(deviceTokens)
    .set({ lastUsedAt: new Date() })
    .where(eq(deviceTokens.id, match.tokenId));

  return {
    tokenId: match.tokenId,
    device: {
      id: match.device.id,
      deviceCode: match.device.deviceCode,
      name: match.device.name,
      outletId: match.device.outletId,
      assignedPlaylistId: match.device.assignedPlaylistId,
      emergencyPlaylistId: match.device.emergencyPlaylistId,
      emergencyExpiresAt: match.device.emergencyExpiresAt,
      pairingStatus: match.device.pairingStatus,
      orientation: match.device.orientation,
      currentPlaylistVersion: match.device.currentPlaylistVersion,
    },
  };
}

export const requireDeviceAuth = async (
  req: DeviceRequest,
  res: Response,
  next: NextFunction
) => {
  const authHeader = req.headers.authorization;
  const rawToken =
    authHeader && authHeader.startsWith('Bearer ')
      ? authHeader.slice('Bearer '.length).trim()
      : '';

  if (!rawToken) {
    return res.status(401).json({ error: 'Device authentication required' });
  }

  try {
    const verified = await verifyDeviceBearerToken(rawToken);
    if (!verified) {
      return res.status(401).json({ error: 'Invalid, revoked, or unapproved device token' });
    }
    req.device = verified.device;
    req.deviceTokenId = verified.tokenId;
    next();
  } catch (error) {
    console.error('Device auth error:', error);
    return res.status(500).json({ error: 'Device authentication verification failed' });
  }
};

export async function getUserById(userId: string) {
  const rows = await db.select().from(users).where(eq(users.id, userId)).limit(1);
  return rows[0] ?? null;
}
