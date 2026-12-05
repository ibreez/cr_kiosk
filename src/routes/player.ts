import crypto from 'node:crypto';
import { and, asc, eq, isNull } from 'drizzle-orm';
import { Router } from 'express';
import rateLimit, { ipKeyGenerator } from 'express-rate-limit';
import { z } from 'zod';
import { db } from '../db/index.ts';
import { deviceCommands, devices, media } from '../db/schema.ts';
import { ensureSeeded } from '../db/seed.ts';
import { requireDeviceAuth, type DeviceRequest } from '../middleware/auth.ts';
import { buildDeviceManifest } from '../services/manifest.ts';
import { claimTokenHandoff, generatePairingCode } from '../services/pairingHandoff.ts';
import { broadcastAdminEvent, recordDeviceSyncUpdate } from '../services/realtime.ts';
import { deliverMediaObjectToResponse } from '../services/storage.ts';

const router = Router();

const pairingLimiter = rateLimit({
  windowMs: 60 * 1000,
  max: 30,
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
  message: { error: 'Too many pairing requests, please slow down.' },
});

// ---------------------------------------------------------------------------
// Public Device Registration & Pairing Claim Endpoints
// ---------------------------------------------------------------------------

const registerSchema = z.object({
  deviceCode: z.string().min(4).max(40).optional(),
  name: z.string().max(120).optional(),
  androidVersion: z.string().max(80).optional(),
  screenResolution: z.string().max(40).optional(),
  orientation: z.enum(['landscape', 'portrait']).optional(),
  appVersion: z.string().max(40).optional(),
});

router.post('/register', pairingLimiter, async (req, res) => {
  try {
    await ensureSeeded();
    const parsed = registerSchema.safeParse(req.body);
    if (!parsed.success) {
      return res.status(400).json({ error: 'Invalid device registration payload' });
    }

    const requestedCode = parsed.data.deviceCode
      ? parsed.data.deviceCode.trim().toUpperCase()
      : `KSK-${crypto.randomBytes(3).toString('hex').toUpperCase()}`;

    const existingRows = await db
      .select()
      .from(devices)
      .where(and(eq(devices.deviceCode, requestedCode), isNull(devices.deletedAt)))
      .limit(1);

    const pairingCode = generatePairingCode();
    const expiresAt = new Date(Date.now() + 15 * 60 * 1000);

    if (existingRows[0]) {
      const dev = existingRows[0];
      if (dev.pairingStatus === 'approved') {
        return res.json({
          deviceCode: dev.deviceCode,
          pairingStatus: dev.pairingStatus,
          pairingCode: dev.pairingCode,
          message: 'Device is approved. Claim token if awaiting activation.',
        });
      }

      const updated = await db
        .update(devices)
        .set({
          pairingCode,
          pairingExpiresAt: expiresAt,
          pairingStatus: 'pending',
          androidVersion: parsed.data.androidVersion || dev.androidVersion,
          screenResolution: parsed.data.screenResolution || dev.screenResolution,
          orientation: parsed.data.orientation || dev.orientation,
          appVersion: parsed.data.appVersion || dev.appVersion,
          updatedAt: new Date(),
        })
        .where(eq(devices.id, dev.id))
        .returning();

      broadcastAdminEvent('device:updated', {
        deviceId: updated[0].id,
        pairingStatus: 'pending',
      });

      return res.json({
        deviceCode: updated[0].deviceCode,
        pairingCode: updated[0].pairingCode,
        pairingExpiresAt: updated[0].pairingExpiresAt,
        pairingStatus: updated[0].pairingStatus,
      });
    }

    const inserted = await db
      .insert(devices)
      .values({
        deviceCode: requestedCode,
        pairingCode,
        pairingExpiresAt: expiresAt,
        pairingStatus: 'pending',
        name: parsed.data.name?.trim() || `Kiosk ${requestedCode}`,
        androidVersion: parsed.data.androidVersion || null,
        screenResolution: parsed.data.screenResolution || null,
        orientation: parsed.data.orientation || 'landscape',
        appVersion: parsed.data.appVersion || 'PWA-1.0.0',
      })
      .returning();

    broadcastAdminEvent('device:registered', {
      deviceId: inserted[0].id,
      deviceCode: inserted[0].deviceCode,
    });

    res.status(201).json({
      deviceCode: inserted[0].deviceCode,
      pairingCode: inserted[0].pairingCode,
      pairingExpiresAt: inserted[0].pairingExpiresAt,
      pairingStatus: inserted[0].pairingStatus,
    });
  } catch (error) {
    console.error('POST /api/player/register failed:', error);
    res.status(500).json({ error: 'Device registration failed' });
  }
});

const claimSchema = z.object({
  deviceCode: z.string().min(4).max(40),
  pairingCode: z.string().min(4).max(12),
});

router.post('/claim-token', pairingLimiter, async (req, res) => {
  try {
    const parsed = claimSchema.safeParse(req.body);
    if (!parsed.success) {
      return res.status(400).json({ error: 'deviceCode and pairingCode are required' });
    }

    const code = parsed.data.deviceCode.trim().toUpperCase();
    const pairCode = parsed.data.pairingCode.trim().toUpperCase();

    const rows = await db
      .select()
      .from(devices)
      .where(and(eq(devices.deviceCode, code), isNull(devices.deletedAt)))
      .limit(1);

    const dev = rows[0];
    if (!dev) {
      return res.status(404).json({ error: 'Unknown device code' });
    }
    if (dev.pairingStatus !== 'approved') {
      return res.status(202).json({ pairingStatus: dev.pairingStatus, claimed: false });
    }

    const rawToken = await claimTokenHandoff(code, pairCode);
    if (!rawToken) {
      return res.status(409).json({
        error: 'Pairing token already claimed or expired. Ask an administrator to rotate the device token.',
      });
    }

    // Clear one-time pairingCode from DB once claimed
    await db
      .update(devices)
      .set({ pairingCode: null, pairingExpiresAt: null, updatedAt: new Date() })
      .where(eq(devices.id, dev.id));

    res.json({
      claimed: true,
      deviceId: dev.id,
      deviceCode: dev.deviceCode,
      deviceName: dev.name,
      deviceToken: rawToken,
    });
  } catch (error) {
    console.error('POST /api/player/claim-token failed:', error);
    res.status(500).json({ error: 'Failed to claim device token' });
  }
});

// ---------------------------------------------------------------------------
// Authenticated Device Endpoints (Bearer Device Token)
// ---------------------------------------------------------------------------

router.get('/manifest', requireDeviceAuth, async (req: DeviceRequest, res) => {
  try {
    const manifest = await buildDeviceManifest(req.device!.id);
    if (!manifest) {
      return res.status(404).json({ error: 'Device manifest unavailable' });
    }
    res.json(manifest);
  } catch (error) {
    console.error('GET /api/player/manifest failed:', error);
    res.status(500).json({ error: 'Failed to build device manifest' });
  }
});

router.get('/media/:mediaId', requireDeviceAuth, async (req: DeviceRequest, res) => {
  try {
    const mediaId = String(req.params.mediaId || '').trim();
    if (!mediaId) {
      return res.status(400).json({ error: 'Missing mediaId' });
    }

    const rows = await db
      .select()
      .from(media)
      .where(and(eq(media.id, mediaId), isNull(media.deletedAt)))
      .limit(1);

    const asset = rows[0];
    if (!asset) {
      return res.status(404).json({ error: 'Media asset not found' });
    }

    return await deliverMediaObjectToResponse(
      asset.storageProvider,
      asset.storageKey,
      asset.mimeType,
      asset.fileSizeBytes,
      req,
      res
    );
  } catch (error) {
    console.error('GET /api/player/media/:mediaId failed:', error);
    if (!res.headersSent) {
      res.status(500).json({ error: 'Failed to stream media asset' });
    }
  }
});

const heartbeatSchema = z.object({
  currentMediaItem: z.string().max(200).optional(),
  currentPlaylistVersion: z.number().int().min(0).optional(),
  availableStorageMb: z.number().int().min(0).optional(),
  usedStorageMb: z.number().int().min(0).optional(),
  androidVersion: z.string().max(80).optional(),
  screenResolution: z.string().max(40).optional(),
  orientation: z.enum(['landscape', 'portrait']).optional(),
  appVersion: z.string().max(40).optional(),
});

router.post('/heartbeat', requireDeviceAuth, async (req: DeviceRequest, res) => {
  try {
    const parsed = heartbeatSchema.safeParse(req.body);
    if (!parsed.success) {
      return res.status(400).json({ error: 'Invalid heartbeat payload' });
    }

    const now = new Date();
    await db
      .update(devices)
      .set({
        isOnline: true,
        lastHeartbeatAt: now,
        ...parsed.data,
        updatedAt: now,
      })
      .where(eq(devices.id, req.device!.id));

    broadcastAdminEvent('device:updated', {
      deviceId: req.device!.id,
      isOnline: true,
      lastHeartbeatAt: now.toISOString(),
      ...parsed.data,
    });

    res.json({ ok: true, serverTime: now.toISOString() });
  } catch (error) {
    console.error('POST /api/player/heartbeat failed:', error);
    res.status(500).json({ error: 'Failed to record heartbeat' });
  }
});

const syncStatusSchema = z.object({
  publishJobId: z.string().uuid().optional(),
  playlistId: z.string().uuid().optional(),
  targetVersion: z.number().int().min(0),
  status: z.enum(['started', 'downloading', 'verifying', 'completed', 'failed']),
  filesTotal: z.number().int().min(0).optional(),
  filesDownloaded: z.number().int().min(0).optional(),
  bytesDownloaded: z.number().int().min(0).optional(),
  errorMessage: z.string().max(500).optional(),
});

router.post('/sync-status', requireDeviceAuth, async (req: DeviceRequest, res) => {
  try {
    const parsed = syncStatusSchema.safeParse(req.body);
    if (!parsed.success) {
      return res.status(400).json({ error: 'Invalid sync status payload' });
    }

    await recordDeviceSyncUpdate(req.device!.id, parsed.data);
    res.json({ ok: true });
  } catch (error) {
    console.error('POST /api/player/sync-status failed:', error);
    res.status(500).json({ error: 'Failed to record sync status' });
  }
});

router.get('/commands', requireDeviceAuth, async (req: DeviceRequest, res) => {
  try {
    const queued = await db
      .select()
      .from(deviceCommands)
      .where(and(eq(deviceCommands.deviceId, req.device!.id), eq(deviceCommands.status, 'queued')))
      .orderBy(asc(deviceCommands.createdAt));

    for (const cmd of queued) {
      await db
        .update(deviceCommands)
        .set({ status: 'delivered', deliveredAt: new Date(), updatedAt: new Date() })
        .where(eq(deviceCommands.id, cmd.id));
    }

    res.json({ commands: queued });
  } catch (error) {
    console.error('GET /api/player/commands failed:', error);
    res.status(500).json({ error: 'Failed to fetch pending commands' });
  }
});

const commandAckSchema = z.object({
  status: z.enum(['acknowledged', 'failed']),
  resultMessage: z.string().max(300).optional(),
});

router.post('/commands/:id/ack', requireDeviceAuth, async (req: DeviceRequest, res) => {
  try {
    const parsed = commandAckSchema.safeParse(req.body);
    if (!parsed.success) {
      return res.status(400).json({ error: 'Invalid acknowledgement payload' });
    }

    await db
      .update(deviceCommands)
      .set({
        status: parsed.data.status,
        acknowledgedAt: new Date(),
        resultMessage: parsed.data.resultMessage || null,
        updatedAt: new Date(),
      })
      .where(
        and(
          eq(deviceCommands.id, String(req.params.id)),
          eq(deviceCommands.deviceId, req.device!.id)
        )
      );

    res.json({ ok: true });
  } catch (error) {
    console.error('POST /api/player/commands/:id/ack failed:', error);
    res.status(500).json({ error: 'Failed to acknowledge command' });
  }
});

export default router;
