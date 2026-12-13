import crypto from 'node:crypto';
import path from 'node:path';
import { and, asc, count, desc, eq, inArray, isNull, sql } from 'drizzle-orm';
import { Router } from 'express';
import multer from 'multer';
import { z } from 'zod';
import { db } from '../db/index.ts';
import {
  activityLogs,
  applicationSettings,
  deviceCommands,
  devices,
  deviceSyncLogs,
  deviceTokens,
  media,
  outlets,
  playlistItems,
  playlists,
  publishJobs,
  roles,
  schedules,
  users,
} from '../db/schema.ts';
import { ensureSeeded } from '../db/seed.ts';
import { SLIDE_TRANSITION_VALUES } from '../lib/transitions.ts';
import { hashToken, requireAuth, requirePermission, type AuthRequest } from '../middleware/auth.ts';
import { recordActivity } from '../services/audit.ts';
import { createPublishJob, getRecentPublishJobs } from '../services/manifest.ts';
import {
  computeSha256,
  parseImageDimensions,
  validateMediaFileHeader,
} from '../services/mediaInspector.ts';
import {
  generatePairingCode,
  generateRawDeviceToken,
  storeTokenHandoff,
  clearTokenHandoff,
} from '../services/pairingHandoff.ts';
import {
  broadcastAdminEvent,
  dispatchDeviceCommand,
  notifyDevicePublish,
  notifyDeviceTokenRevoked,
  sweepStaleDevices,
} from '../services/realtime.ts';
import { getLocalTimeParts } from '../services/scheduler.ts';
import {
  createPresignedUploadUrl,
  deleteMediaObject,
  getSignedDownloadUrl,
  getStorageStatusSummary,
  readS3ObjectHeader,
  StorageConfigError,
  storeMediaObject,
} from '../services/storage.ts';

const router = Router();
router.use(requireAuth);

const maxUploadMb = Math.max(10, Number(process.env.MAX_UPLOAD_MB || 250));
const upload = multer({
  storage: multer.memoryStorage(),
  limits: {
    fileSize: maxUploadMb * 1024 * 1024,
    files: 20,
  },
});

function getClientIp(req: AuthRequest): string | null {
  const fwd = req.headers['x-forwarded-for'];
  if (typeof fwd === 'string') return fwd.split(',')[0].trim();
  return req.socket?.remoteAddress || null;
}

// ---------------------------------------------------------------------------
// Profile & Overview
// ---------------------------------------------------------------------------

router.get('/me', async (req: AuthRequest, res) => {
  try {
    await ensureSeeded();
    const allOutlets = await db
      .select()
      .from(outlets)
      .where(isNull(outlets.deletedAt))
      .orderBy(asc(outlets.name));

    res.json({
      user: req.authUser,
      outlets: allOutlets,
      storage: getStorageStatusSummary(),
      timezone: process.env.DEFAULT_TIMEZONE || 'Asia/Male',
    });
  } catch (error) {
    console.error('GET /api/admin/me failed:', error);
    res.status(500).json({ error: 'Failed to load administrator profile' });
  }
});

router.get('/overview', async (_req: AuthRequest, res) => {
  try {
    await ensureSeeded();
    await sweepStaleDevices();
    const [
      deviceRows,
      mediaCountRows,
      playlistCountRows,
      scheduleCountRows,
      recentMediaRows,
      recentJobs,
      recentActivityRows,
    ] = await Promise.all([
      db.select().from(devices).where(isNull(devices.deletedAt)).orderBy(desc(devices.updatedAt)),
      db.select({ total: count() }).from(media).where(isNull(media.deletedAt)),
      db
        .select({ total: count() })
        .from(playlists)
        .where(and(eq(playlists.isActive, true), isNull(playlists.deletedAt))),
      db
        .select({ total: count() })
        .from(schedules)
        .where(and(eq(schedules.isActive, true), isNull(schedules.deletedAt))),
      db
        .select()
        .from(media)
        .where(isNull(media.deletedAt))
        .orderBy(desc(media.createdAt))
        .limit(6),
      getRecentPublishJobs(6),
      db.select().from(activityLogs).orderBy(desc(activityLogs.createdAt)).limit(12),
    ]);

    const outletRows = await db.select().from(outlets).where(isNull(outlets.deletedAt));
    const playlistRows = await db.select().from(playlists).where(isNull(playlists.deletedAt));
    const outletMap = new Map(outletRows.map((o) => [o.id, o.name]));
    const playlistMap = new Map(playlistRows.map((p) => [p.id, p.name]));

    const approvedDevices = deviceRows.filter((d) => d.pairingStatus === 'approved');
    const onlineCount = approvedDevices.filter((d) => d.isOnline).length;
    const offlineCount = approvedDevices.filter((d) => !d.isOnline).length;
    const pendingCount = deviceRows.filter((d) => d.pairingStatus === 'pending').length;

    const recentUploads = await Promise.all(
      recentMediaRows.map(async (m) => ({
        ...m,
        previewUrl: await getSignedDownloadUrl(m.storageProvider, m.storageKey, m.mimeType, 900),
        thumbnailUrl: m.thumbnailKey
          ? await getSignedDownloadUrl(m.storageProvider, m.thumbnailKey, 'image/jpeg', 900)
          : null,
      }))
    );

    res.json({
      metrics: {
        totalDevices: deviceRows.length,
        approvedDevices: approvedDevices.length,
        onlineDevices: onlineCount,
        offlineDevices: offlineCount,
        pendingDevices: pendingCount,
        totalMedia: mediaCountRows[0]?.total ?? 0,
        activePlaylists: playlistCountRows[0]?.total ?? 0,
        activeSchedules: scheduleCountRows[0]?.total ?? 0,
        publishedCampaigns: recentJobs.length,
      },
      devices: deviceRows.slice(0, 10).map((d) => ({
        id: d.id,
        deviceCode: d.deviceCode,
        name: d.name,
        outletName: d.outletId ? outletMap.get(d.outletId) || null : null,
        assignedPlaylistName: d.assignedPlaylistId
          ? playlistMap.get(d.assignedPlaylistId) || null
          : null,
        pairingStatus: d.pairingStatus,
        isOnline: d.isOnline,
        syncStatus: d.syncStatus,
        currentPlaylistVersion: d.currentPlaylistVersion,
        currentMediaItem: d.currentMediaItem,
        lastHeartbeatAt: d.lastHeartbeatAt,
        lastSyncedAt: d.lastSyncedAt,
      })),
      recentUploads,
      recentPublishJobs: recentJobs,
      recentActivity: recentActivityRows,
      localClock: getLocalTimeParts(new Date(), process.env.DEFAULT_TIMEZONE || 'Asia/Male'),
    });
  } catch (error) {
    console.error('GET /api/admin/overview failed:', error);
    res.status(500).json({ error: 'Failed to load dashboard overview metrics' });
  }
});

// ---------------------------------------------------------------------------
// Media Library
// ---------------------------------------------------------------------------

router.get('/media', async (req: AuthRequest, res) => {
  try {
    const search = typeof req.query.search === 'string' ? req.query.search.trim().toLowerCase() : '';
    const category = typeof req.query.category === 'string' ? req.query.category.trim() : '';
    const mediaType = typeof req.query.mediaType === 'string' ? req.query.mediaType.trim() : '';

    const rows = await db
      .select()
      .from(media)
      .where(isNull(media.deletedAt))
      .orderBy(desc(media.createdAt));

    const filtered = rows.filter((item) => {
      if (category && category !== 'all' && item.category !== category) return false;
      if (mediaType && mediaType !== 'all' && item.mediaType !== mediaType) return false;
      if (
        search &&
        !item.title.toLowerCase().includes(search) &&
        !item.originalFilename.toLowerCase().includes(search) &&
        !item.category.toLowerCase().includes(search)
      ) {
        return false;
      }
      return true;
    });

    const enriched = await Promise.all(
      filtered.map(async (m) => ({
        ...m,
        previewUrl: await getSignedDownloadUrl(m.storageProvider, m.storageKey, m.mimeType, 900),
        thumbnailUrl: m.thumbnailKey
          ? await getSignedDownloadUrl(m.storageProvider, m.thumbnailKey, 'image/jpeg', 900)
          : null,
      }))
    );

    res.json({
      items: enriched,
      storageWarning: getStorageStatusSummary().credentialWarning,
    });
  } catch (error) {
    console.error('GET /api/admin/media failed:', error);
    res.status(500).json({ error: 'Failed to fetch media library' });
  }
});

router.post(
  '/media',
  requirePermission('media:write'),
  upload.fields([
    { name: 'files', maxCount: 20 },
    { name: 'thumbnails', maxCount: 20 },
  ]),
  async (req: AuthRequest, res) => {
    try {
      const filesMap = req.files as Record<string, Express.Multer.File[]> | undefined;
      const uploadedFiles = filesMap?.files || [];
      const uploadedThumbs = filesMap?.thumbnails || [];

      if (uploadedFiles.length === 0) {
        return res.status(400).json({ error: 'No media files provided for upload.' });
      }

      let metaList: Array<{
        title?: string;
        category?: string;
        width?: number | null;
        height?: number | null;
        durationSec?: number | null;
        hasThumbnail?: boolean;
      }> = [];

      if (typeof req.body.metadata === 'string') {
        try {
          metaList = JSON.parse(req.body.metadata);
        } catch {
          metaList = [];
        }
      }

      const defaultCategory =
        typeof req.body.category === 'string' && req.body.category.trim()
          ? req.body.category.trim()
          : 'Promotions';

      const createdItems = [];
      let thumbCursor = 0;

      for (let i = 0; i < uploadedFiles.length; i++) {
        const file = uploadedFiles[i];
        const meta = metaList[i] || {};
        const check = validateMediaFileHeader(file.buffer, file.mimetype, file.originalname);
        if (!check.valid) {
          return res.status(400).json({ error: `${file.originalname}: ${check.reason}` });
        }

        const checksumSha256 = computeSha256(file.buffer);
        const assetId = crypto.randomUUID();
        const storageKey = `media/${assetId}${check.ext}`;

        const stored = await storeMediaObject(storageKey, file.buffer, check.normalizedMime);

        let thumbnailKey: string | null = null;
        if (meta.hasThumbnail && uploadedThumbs[thumbCursor]) {
          const thumbFile = uploadedThumbs[thumbCursor++];
          const thumbKey = `thumbnails/${assetId}.jpg`;
          await storeMediaObject(thumbKey, thumbFile.buffer, 'image/jpeg');
          thumbnailKey = thumbKey;
        }

        const parsedDims =
          check.mediaType === 'image'
            ? parseImageDimensions(file.buffer, check.ext)
            : { width: null, height: null };

        const width =
          typeof meta.width === 'number' && meta.width > 0 ? Math.round(meta.width) : parsedDims.width;
        const height =
          typeof meta.height === 'number' && meta.height > 0
            ? Math.round(meta.height)
            : parsedDims.height;
        const durationSec =
          check.mediaType === 'video' && typeof meta.durationSec === 'number' && meta.durationSec > 0
            ? Math.round(meta.durationSec)
            : null;

        const baseName = path.basename(file.originalname, path.extname(file.originalname));
        const title = (meta.title && meta.title.trim()) || baseName;
        const category = (meta.category && meta.category.trim()) || defaultCategory;

        const inserted = await db
          .insert(media)
          .values({
            id: assetId,
            title,
            originalFilename: file.originalname,
            mimeType: check.normalizedMime,
            mediaType: check.mediaType,
            category,
            storageProvider: stored.provider,
            storageKey: stored.storageKey,
            thumbnailKey,
            fileSizeBytes: file.size,
            width,
            height,
            durationSec,
            checksumSha256,
            uploadedBy: req.authUser!.id,
          })
          .returning();

        const record = inserted[0];
        createdItems.push({
          ...record,
          previewUrl: await getSignedDownloadUrl(record.storageProvider, record.storageKey, record.mimeType, 900),
          thumbnailUrl: record.thumbnailKey
            ? await getSignedDownloadUrl(record.storageProvider, record.thumbnailKey, 'image/jpeg', 900)
            : null,
        });
      }

      await recordActivity({
        actorUserId: req.authUser!.id,
        actorEmail: req.authUser!.email,
        action: 'media.uploaded',
        entityType: 'media',
        entityId: createdItems.map((m) => m.id).join(','),
        details: { count: createdItems.length, titles: createdItems.map((m) => m.title) },
        ipAddress: getClientIp(req),
      });

      broadcastAdminEvent('media:updated', { count: createdItems.length });
      res.status(201).json({ items: createdItems });
    } catch (error) {
      if (error instanceof StorageConfigError) {
        console.warn('POST /api/admin/media rejected:', error.message);
        return res.status(400).json({ error: error.message });
      }
      console.error('POST /api/admin/media failed:', error);
      const message = error instanceof Error ? error.message : 'Media upload failed';
      res.status(500).json({ error: message });
    }
  }
);

const presignUploadSchema = z.object({
  filename: z.string().min(1).max(240),
  mimeType: z.string().min(1).max(120),
  fileSizeBytes: z.number().int().min(1).max(maxUploadMb * 1024 * 1024),
  hasThumbnail: z.boolean().optional(),
});

router.post('/media/presign', requirePermission('media:write'), async (req: AuthRequest, res) => {
  try {
    const parsed = presignUploadSchema.safeParse(req.body);
    if (!parsed.success) {
      return res.status(400).json({ error: parsed.error.issues[0]?.message || 'Invalid presign request' });
    }

    const ext = path.extname(parsed.data.filename).toLowerCase();
    const allowedExt = new Set(['.mp4', '.webm', '.jpg', '.jpeg', '.png', '.webp']);
    if (!allowedExt.has(ext)) {
      return res.status(400).json({ error: 'Unsupported media file extension.' });
    }

    const assetId = crypto.randomUUID();
    const storageKey = `media/${assetId}${ext}`;
    const mediaPresign = await createPresignedUploadUrl(storageKey, parsed.data.mimeType, 900);
    if (!mediaPresign) {
      return res.json({ mode: 'multipart' });
    }

    let thumbnailKey: string | null = null;
    let thumbnailUploadUrl: string | null = null;
    if (parsed.data.hasThumbnail) {
      thumbnailKey = `thumbnails/${assetId}.jpg`;
      const thumbPresign = await createPresignedUploadUrl(thumbnailKey, 'image/jpeg', 900);
      thumbnailUploadUrl = thumbPresign?.uploadUrl || null;
    }

    res.json({
      mode: 'presigned',
      assetId,
      provider: mediaPresign.provider,
      storageKey,
      uploadUrl: mediaPresign.uploadUrl,
      thumbnailKey,
      thumbnailUploadUrl,
    });
  } catch (error) {
    if (error instanceof StorageConfigError) {
      console.warn('POST /api/admin/media/presign rejected:', error.message);
      return res.status(400).json({ error: error.message });
    }
    console.error('POST /api/admin/media/presign failed:', error);
    res.status(500).json({ error: 'Failed to prepare direct storage upload' });
  }
});

const completeUploadSchema = z.object({
  assetId: z.string().uuid(),
  storageKey: z.string().min(6).max(200),
  thumbnailKey: z.string().min(6).max(200).nullable().optional(),
  originalFilename: z.string().min(1).max(240),
  mimeType: z.string().min(1).max(120),
  title: z.string().min(1).max(160),
  category: z.string().min(1).max(80).default('Promotions'),
  width: z.number().int().positive().nullable().optional(),
  height: z.number().int().positive().nullable().optional(),
  durationSec: z.number().int().positive().nullable().optional(),
  checksumSha256: z.string().regex(/^[a-f0-9]{64}$/i),
});

router.post('/media/complete', requirePermission('media:write'), async (req: AuthRequest, res) => {
  try {
    const parsed = completeUploadSchema.safeParse(req.body);
    if (!parsed.success) {
      return res.status(400).json({ error: parsed.error.issues[0]?.message || 'Invalid upload completion payload' });
    }

    const expectedPrefix = `media/${parsed.data.assetId}`;
    if (!parsed.data.storageKey.startsWith(expectedPrefix)) {
      return res.status(400).json({ error: 'Invalid storageKey for assetId' });
    }

    const inspected = await readS3ObjectHeader(parsed.data.storageKey);
    if (!inspected || inspected.contentLength <= 0) {
      return res.status(400).json({ error: 'Uploaded media object not found in bucket' });
    }

    const check = validateMediaFileHeader(
      inspected.headerBytes,
      parsed.data.mimeType,
      parsed.data.originalFilename
    );
    if (!check.valid) {
      await deleteMediaObject(getStorageStatusSummary().provider, parsed.data.storageKey);
      return res.status(400).json({ error: check.reason || 'Invalid media file header' });
    }

    const provider = getStorageStatusSummary().provider;
    const inserted = await db
      .insert(media)
      .values({
        id: parsed.data.assetId,
        title: parsed.data.title.trim(),
        originalFilename: parsed.data.originalFilename,
        mimeType: check.normalizedMime,
        mediaType: check.mediaType,
        category: parsed.data.category.trim(),
        storageProvider: provider,
        storageKey: parsed.data.storageKey,
        thumbnailKey: parsed.data.thumbnailKey || null,
        fileSizeBytes: inspected.contentLength,
        width: parsed.data.width ?? null,
        height: parsed.data.height ?? null,
        durationSec: check.mediaType === 'video' ? (parsed.data.durationSec ?? null) : null,
        checksumSha256: parsed.data.checksumSha256.toLowerCase(),
        uploadedBy: req.authUser!.id,
      })
      .returning();

    const record = inserted[0];
    const enriched = {
      ...record,
      previewUrl: await getSignedDownloadUrl(record.storageProvider, record.storageKey, record.mimeType, 900),
      thumbnailUrl: record.thumbnailKey
        ? await getSignedDownloadUrl(record.storageProvider, record.thumbnailKey, 'image/jpeg', 900)
        : null,
    };

    await recordActivity({
      actorUserId: req.authUser!.id,
      actorEmail: req.authUser!.email,
      action: 'media.uploaded',
      entityType: 'media',
      entityId: record.id,
      details: { count: 1, titles: [record.title], directUpload: true },
      ipAddress: getClientIp(req),
    });

    broadcastAdminEvent('media:updated', { count: 1 });
    res.status(201).json({ item: enriched });
  } catch (error) {
    if (error instanceof StorageConfigError) {
      console.warn('POST /api/admin/media/complete rejected:', error.message);
      return res.status(400).json({ error: error.message });
    }
    console.error('POST /api/admin/media/complete failed:', error);
    res.status(500).json({ error: 'Failed to finalize direct media upload' });
  }
});

const updateMediaSchema = z.object({
  title: z.string().min(1).max(160).optional(),
  category: z.string().min(1).max(80).optional(),
});

router.patch('/media/:id', requirePermission('media:write'), async (req: AuthRequest, res) => {
  try {
    const parsed = updateMediaSchema.safeParse(req.body);
    if (!parsed.success) {
      return res.status(400).json({ error: parsed.error.issues[0]?.message || 'Invalid input' });
    }

    const updated = await db
      .update(media)
      .set({
        ...(parsed.data.title ? { title: parsed.data.title.trim() } : {}),
        ...(parsed.data.category ? { category: parsed.data.category.trim() } : {}),
        updatedAt: new Date(),
      })
      .where(and(eq(media.id, String(req.params.id)), isNull(media.deletedAt)))
      .returning();

    if (!updated[0]) {
      return res.status(404).json({ error: 'Media asset not found' });
    }

    await recordActivity({
      actorUserId: req.authUser!.id,
      actorEmail: req.authUser!.email,
      action: 'media.updated',
      entityType: 'media',
      entityId: updated[0].id,
      details: parsed.data,
      ipAddress: getClientIp(req),
    });

    res.json({ item: updated[0] });
  } catch (error) {
    console.error('PATCH /api/admin/media/:id failed:', error);
    res.status(500).json({ error: 'Failed to update media asset' });
  }
});

router.post(
  '/media/:id/replace',
  requirePermission('media:write'),
  upload.fields([
    { name: 'file', maxCount: 1 },
    { name: 'thumbnail', maxCount: 1 },
  ]),
  async (req: AuthRequest, res) => {
    try {
      const existingRows = await db
        .select()
        .from(media)
        .where(and(eq(media.id, String(req.params.id)), isNull(media.deletedAt)))
        .limit(1);
      const existing = existingRows[0];
      if (!existing) {
        return res.status(404).json({ error: 'Media asset not found' });
      }

      const filesMap = req.files as Record<string, Express.Multer.File[]> | undefined;
      const file = filesMap?.file?.[0];
      if (!file) {
        return res.status(400).json({ error: 'Replacement file is required' });
      }

      const check = validateMediaFileHeader(file.buffer, file.mimetype, file.originalname);
      if (!check.valid) {
        return res.status(400).json({ error: check.reason });
      }

      const checksumSha256 = computeSha256(file.buffer);
      const newKey = `media/${existing.id}-${Date.now()}${check.ext}`;
      const stored = await storeMediaObject(newKey, file.buffer, check.normalizedMime);
      await deleteMediaObject(existing.storageProvider, existing.storageKey);

      let thumbnailKey = existing.thumbnailKey;
      const thumbFile = filesMap?.thumbnail?.[0];
      if (thumbFile) {
        const newThumbKey = `thumbnails/${existing.id}-${Date.now()}.jpg`;
        await storeMediaObject(newThumbKey, thumbFile.buffer, 'image/jpeg');
        if (existing.thumbnailKey) {
          await deleteMediaObject(existing.storageProvider, existing.thumbnailKey);
        }
        thumbnailKey = newThumbKey;
      }

      const parsedDims =
        check.mediaType === 'image'
          ? parseImageDimensions(file.buffer, check.ext)
          : { width: null, height: null };

      const width = req.body.width ? Number(req.body.width) : parsedDims.width;
      const height = req.body.height ? Number(req.body.height) : parsedDims.height;
      const durationSec =
        check.mediaType === 'video' && req.body.durationSec
          ? Math.round(Number(req.body.durationSec))
          : null;

      const updated = await db
        .update(media)
        .set({
          originalFilename: file.originalname,
          mimeType: check.normalizedMime,
          mediaType: check.mediaType,
          storageProvider: stored.provider,
          storageKey: stored.storageKey,
          thumbnailKey,
          fileSizeBytes: file.size,
          width,
          height,
          durationSec,
          checksumSha256,
          updatedAt: new Date(),
        })
        .where(eq(media.id, existing.id))
        .returning();

      // Bump version of any playlists referencing this replaced asset
      const referencingItems = await db
        .select({ playlistId: playlistItems.playlistId })
        .from(playlistItems)
        .where(eq(playlistItems.mediaId, existing.id));

      const affectedPlaylistIds = Array.from(new Set(referencingItems.map((r) => r.playlistId)));
      if (affectedPlaylistIds.length > 0) {
        await db
          .update(playlists)
          .set({
            currentVersion: sql`${playlists.currentVersion} + 1`,
            updatedAt: new Date(),
          })
          .where(inArray(playlists.id, affectedPlaylistIds));
      }

      await recordActivity({
        actorUserId: req.authUser!.id,
        actorEmail: req.authUser!.email,
        action: 'media.replaced',
        entityType: 'media',
        entityId: existing.id,
        details: { filename: file.originalname, affectedPlaylists: affectedPlaylistIds.length },
        ipAddress: getClientIp(req),
      });

      res.json({
        item: {
          ...updated[0],
          previewUrl: await getSignedDownloadUrl(
            updated[0].storageProvider,
            updated[0].storageKey,
            updated[0].mimeType,
            900
          ),
          thumbnailUrl: updated[0].thumbnailKey
            ? await getSignedDownloadUrl(
                updated[0].storageProvider,
                updated[0].thumbnailKey,
                'image/jpeg',
                900
              )
            : null,
        },
      });
    } catch (error) {
      if (error instanceof StorageConfigError) {
        console.warn('POST /api/admin/media/:id/replace rejected:', error.message);
        return res.status(400).json({ error: error.message });
      }
      console.error('POST /api/admin/media/:id/replace failed:', error);
      const message = error instanceof Error ? error.message : 'Failed to replace media file';
      res.status(500).json({ error: message });
    }
  }
);

router.delete('/media/:id', requirePermission('media:write'), async (req: AuthRequest, res) => {
  try {
    const id = String(req.params.id);
    const existingRows = await db
      .select()
      .from(media)
      .where(and(eq(media.id, id), isNull(media.deletedAt)))
      .limit(1);
    const existing = existingRows[0];
    if (!existing) {
      return res.status(404).json({ error: 'Media asset not found' });
    }

    await db.delete(playlistItems).where(eq(playlistItems.mediaId, id));
    await db
      .update(media)
      .set({ deletedAt: new Date(), updatedAt: new Date() })
      .where(eq(media.id, id));

    await deleteMediaObject(existing.storageProvider, existing.storageKey);
    if (existing.thumbnailKey) {
      await deleteMediaObject(existing.storageProvider, existing.thumbnailKey);
    }

    await recordActivity({
      actorUserId: req.authUser!.id,
      actorEmail: req.authUser!.email,
      action: 'media.deleted',
      entityType: 'media',
      entityId: id,
      details: { title: existing.title },
      ipAddress: getClientIp(req),
    });

    res.json({ deleted: true });
  } catch (error) {
    console.error('DELETE /api/admin/media/:id failed:', error);
    res.status(500).json({ error: 'Failed to delete media asset' });
  }
});

const bulkIdsSchema = z.object({
  ids: z.array(z.string().uuid()).min(1),
});

router.post('/media/bulk-delete', requirePermission('media:write'), async (req: AuthRequest, res) => {
  try {
    const parsed = bulkIdsSchema.safeParse(req.body);
    if (!parsed.success) {
      return res.status(400).json({ error: 'Invalid media ID list' });
    }

    const targets = await db
      .select()
      .from(media)
      .where(and(inArray(media.id, parsed.data.ids), isNull(media.deletedAt)));

    if (targets.length === 0) {
      return res.json({ deletedCount: 0 });
    }

    await db.delete(playlistItems).where(inArray(playlistItems.mediaId, parsed.data.ids));
    await db
      .update(media)
      .set({ deletedAt: new Date(), updatedAt: new Date() })
      .where(inArray(media.id, parsed.data.ids));

    for (const item of targets) {
      await deleteMediaObject(item.storageProvider, item.storageKey);
      if (item.thumbnailKey) {
        await deleteMediaObject(item.storageProvider, item.thumbnailKey);
      }
    }

    await recordActivity({
      actorUserId: req.authUser!.id,
      actorEmail: req.authUser!.email,
      action: 'media.bulk_deleted',
      entityType: 'media',
      details: { count: targets.length },
      ipAddress: getClientIp(req),
    });

    res.json({ deletedCount: targets.length });
  } catch (error) {
    console.error('POST /api/admin/media/bulk-delete failed:', error);
    res.status(500).json({ error: 'Failed to bulk delete media assets' });
  }
});

const bulkCategorySchema = z.object({
  ids: z.array(z.string().uuid()).min(1),
  category: z.string().min(1).max(80),
});

router.post('/media/bulk-category', requirePermission('media:write'), async (req: AuthRequest, res) => {
  try {
    const parsed = bulkCategorySchema.safeParse(req.body);
    if (!parsed.success) {
      return res.status(400).json({ error: 'Invalid bulk category request' });
    }

    await db
      .update(media)
      .set({ category: parsed.data.category.trim(), updatedAt: new Date() })
      .where(and(inArray(media.id, parsed.data.ids), isNull(media.deletedAt)));

    res.json({ updatedCount: parsed.data.ids.length });
  } catch (error) {
    console.error('POST /api/admin/media/bulk-category failed:', error);
    res.status(500).json({ error: 'Failed to categorize media items' });
  }
});

// ---------------------------------------------------------------------------
// Playlists
// ---------------------------------------------------------------------------

router.get('/playlists', async (_req: AuthRequest, res) => {
  try {
    const playlistRows = await db
      .select()
      .from(playlists)
      .where(isNull(playlists.deletedAt))
      .orderBy(desc(playlists.updatedAt));

    const itemRows = await db
      .select({
        item: playlistItems,
        media: media,
      })
      .from(playlistItems)
      .innerJoin(media, eq(playlistItems.mediaId, media.id))
      .where(isNull(media.deletedAt))
      .orderBy(asc(playlistItems.sortOrder));

    const outletRows = await db.select().from(outlets).where(isNull(outlets.deletedAt));
    const outletMap = new Map(outletRows.map((o) => [o.id, o.name]));

    const result = await Promise.all(
      playlistRows.map(async (pl) => {
        const itemsForPl = itemRows.filter((r) => r.item.playlistId === pl.id);
        const enrichedItems = await Promise.all(
          itemsForPl.map(async ({ item, media: m }) => ({
            ...item,
            media: {
              ...m,
              previewUrl: await getSignedDownloadUrl(m.storageProvider, m.storageKey, m.mimeType, 900),
              thumbnailUrl: m.thumbnailKey
                ? await getSignedDownloadUrl(m.storageProvider, m.thumbnailKey, 'image/jpeg', 900)
                : null,
            },
          }))
        );

        const totalDurationSec = enrichedItems.reduce((acc, row) => {
          if (row.media.mediaType === 'video') {
            return acc + (row.media.durationSec || 15);
          }
          return acc + (row.durationSec || pl.defaultImageDurationSec || 10);
        }, 0);

        return {
          ...pl,
          outletName: pl.outletId ? outletMap.get(pl.outletId) || null : null,
          itemCount: enrichedItems.length,
          totalDurationSec,
          items: enrichedItems,
        };
      })
    );

    res.json({ playlists: result });
  } catch (error) {
    console.error('GET /api/admin/playlists failed:', error);
    res.status(500).json({ error: 'Failed to load playlists' });
  }
});

const createPlaylistSchema = z.object({
  name: z.string().min(1).max(140),
  description: z.string().max(500).optional().nullable(),
  outletId: z.string().uuid().optional().nullable(),
  defaultImageDurationSec: z.number().int().min(2).max(300).default(10),
  transitionType: z.enum(SLIDE_TRANSITION_VALUES).default('fade'),
});

router.post('/playlists', requirePermission('playlists:write'), async (req: AuthRequest, res) => {
  try {
    const parsed = createPlaylistSchema.safeParse(req.body);
    if (!parsed.success) {
      return res.status(400).json({ error: parsed.error.issues[0]?.message || 'Invalid playlist input' });
    }

    const inserted = await db
      .insert(playlists)
      .values({
        name: parsed.data.name.trim(),
        description: parsed.data.description || null,
        outletId: parsed.data.outletId || null,
        defaultImageDurationSec: parsed.data.defaultImageDurationSec,
        transitionType: parsed.data.transitionType,
        createdBy: req.authUser!.id,
      })
      .returning();

    await recordActivity({
      actorUserId: req.authUser!.id,
      actorEmail: req.authUser!.email,
      action: 'playlist.created',
      entityType: 'playlist',
      entityId: inserted[0].id,
      details: { name: inserted[0].name },
      ipAddress: getClientIp(req),
    });

    res.status(201).json({ playlist: inserted[0] });
  } catch (error) {
    console.error('POST /api/admin/playlists failed:', error);
    res.status(500).json({ error: 'Failed to create playlist' });
  }
});

const updatePlaylistSchema = z.object({
  name: z.string().min(1).max(140).optional(),
  description: z.string().max(500).optional().nullable(),
  outletId: z.string().uuid().optional().nullable(),
  defaultImageDurationSec: z.number().int().min(2).max(300).optional(),
  transitionType: z.enum(SLIDE_TRANSITION_VALUES).optional(),
  isActive: z.boolean().optional(),
});

router.patch('/playlists/:id', requirePermission('playlists:write'), async (req: AuthRequest, res) => {
  try {
    const parsed = updatePlaylistSchema.safeParse(req.body);
    if (!parsed.success) {
      return res.status(400).json({ error: parsed.error.issues[0]?.message || 'Invalid playlist input' });
    }

    const updated = await db
      .update(playlists)
      .set({
        ...parsed.data,
        ...(parsed.data.name ? { name: parsed.data.name.trim() } : {}),
        updatedAt: new Date(),
      })
      .where(and(eq(playlists.id, String(req.params.id)), isNull(playlists.deletedAt)))
      .returning();

    if (!updated[0]) {
      return res.status(404).json({ error: 'Playlist not found' });
    }

    await recordActivity({
      actorUserId: req.authUser!.id,
      actorEmail: req.authUser!.email,
      action: 'playlist.updated',
      entityType: 'playlist',
      entityId: updated[0].id,
      details: parsed.data,
      ipAddress: getClientIp(req),
    });

    res.json({ playlist: updated[0] });
  } catch (error) {
    console.error('PATCH /api/admin/playlists/:id failed:', error);
    res.status(500).json({ error: 'Failed to update playlist' });
  }
});

const savePlaylistItemsSchema = z.object({
  items: z.array(
    z.object({
      mediaId: z.string().uuid(),
      durationSec: z.number().int().min(2).max(600).nullable().optional(),
      playToCompletion: z.boolean().default(true),
      transitionType: z.enum(SLIDE_TRANSITION_VALUES).nullable().optional(),
    })
  ),
});

router.put('/playlists/:id/items', requirePermission('playlists:write'), async (req: AuthRequest, res) => {
  try {
    const playlistId = String(req.params.id);
    const parsed = savePlaylistItemsSchema.safeParse(req.body);
    if (!parsed.success) {
      return res.status(400).json({ error: 'Invalid playlist items payload' });
    }

    const existing = await db
      .select()
      .from(playlists)
      .where(and(eq(playlists.id, playlistId), isNull(playlists.deletedAt)))
      .limit(1);

    if (!existing[0]) {
      return res.status(404).json({ error: 'Playlist not found' });
    }

    await db.delete(playlistItems).where(eq(playlistItems.playlistId, playlistId));

    if (parsed.data.items.length > 0) {
      await db.insert(playlistItems).values(
        parsed.data.items.map((item, index) => ({
          playlistId,
          mediaId: item.mediaId,
          sortOrder: index,
          durationSec: item.durationSec ?? null,
          playToCompletion: item.playToCompletion,
          transitionType: item.transitionType ?? null,
        }))
      );
    }

    const updatedPl = await db
      .update(playlists)
      .set({
        currentVersion: existing[0].currentVersion + 1,
        updatedAt: new Date(),
      })
      .where(eq(playlists.id, playlistId))
      .returning();

    await recordActivity({
      actorUserId: req.authUser!.id,
      actorEmail: req.authUser!.email,
      action: 'playlist.items_saved',
      entityType: 'playlist',
      entityId: playlistId,
      details: { itemCount: parsed.data.items.length, version: updatedPl[0].currentVersion },
      ipAddress: getClientIp(req),
    });

    res.json({ playlist: updatedPl[0] });
  } catch (error) {
    console.error('PUT /api/admin/playlists/:id/items failed:', error);
    res.status(500).json({ error: 'Failed to save playlist order and items' });
  }
});

router.post('/playlists/:id/duplicate', requirePermission('playlists:write'), async (req: AuthRequest, res) => {
  try {
    const sourceId = String(req.params.id);
    const sourceRows = await db
      .select()
      .from(playlists)
      .where(and(eq(playlists.id, sourceId), isNull(playlists.deletedAt)))
      .limit(1);

    const src = sourceRows[0];
    if (!src) {
      return res.status(404).json({ error: 'Source playlist not found' });
    }

    const duplicated = await db
      .insert(playlists)
      .values({
        name: `${src.name} (Copy)`,
        description: src.description,
        outletId: src.outletId,
        defaultImageDurationSec: src.defaultImageDurationSec,
        transitionType: src.transitionType,
        isActive: src.isActive,
        createdBy: req.authUser!.id,
      })
      .returning();

    const sourceItems = await db
      .select()
      .from(playlistItems)
      .where(eq(playlistItems.playlistId, src.id))
      .orderBy(asc(playlistItems.sortOrder));

    if (sourceItems.length > 0) {
      await db.insert(playlistItems).values(
        sourceItems.map((it) => ({
          playlistId: duplicated[0].id,
          mediaId: it.mediaId,
          sortOrder: it.sortOrder,
          durationSec: it.durationSec,
          playToCompletion: it.playToCompletion,
          transitionType: it.transitionType,
        }))
      );
    }

    await recordActivity({
      actorUserId: req.authUser!.id,
      actorEmail: req.authUser!.email,
      action: 'playlist.duplicated',
      entityType: 'playlist',
      entityId: duplicated[0].id,
      details: { sourcePlaylistId: src.id },
      ipAddress: getClientIp(req),
    });

    res.status(201).json({ playlist: duplicated[0] });
  } catch (error) {
    console.error('POST /api/admin/playlists/:id/duplicate failed:', error);
    res.status(500).json({ error: 'Failed to duplicate playlist' });
  }
});

router.delete('/playlists/:id', requirePermission('playlists:write'), async (req: AuthRequest, res) => {
  try {
    const id = String(req.params.id);
    const updated = await db
      .update(playlists)
      .set({ deletedAt: new Date(), isActive: false, updatedAt: new Date() })
      .where(and(eq(playlists.id, id), isNull(playlists.deletedAt)))
      .returning();

    if (!updated[0]) {
      return res.status(404).json({ error: 'Playlist not found' });
    }

    await recordActivity({
      actorUserId: req.authUser!.id,
      actorEmail: req.authUser!.email,
      action: 'playlist.deleted',
      entityType: 'playlist',
      entityId: id,
      details: { name: updated[0].name },
      ipAddress: getClientIp(req),
    });

    res.json({ deleted: true });
  } catch (error) {
    console.error('DELETE /api/admin/playlists/:id failed:', error);
    res.status(500).json({ error: 'Failed to delete playlist' });
  }
});

// ---------------------------------------------------------------------------
// Scheduling
// ---------------------------------------------------------------------------

router.get('/schedules', async (_req: AuthRequest, res) => {
  try {
    const rows = await db
      .select()
      .from(schedules)
      .where(isNull(schedules.deletedAt))
      .orderBy(desc(schedules.priority), asc(schedules.startTime));

    const [outletRows, playlistRows, deviceRows] = await Promise.all([
      db.select().from(outlets).where(isNull(outlets.deletedAt)),
      db.select().from(playlists).where(isNull(playlists.deletedAt)),
      db.select().from(devices).where(isNull(devices.deletedAt)),
    ]);

    const outletMap = new Map(outletRows.map((o) => [o.id, o.name]));
    const playlistMap = new Map(playlistRows.map((p) => [p.id, p.name]));
    const deviceMap = new Map(deviceRows.map((d) => [d.id, d.name]));

    res.json({
      schedules: rows.map((s) => ({
        ...s,
        outletName: outletMap.get(s.outletId) || 'Unknown Outlet',
        playlistName: playlistMap.get(s.playlistId) || 'Unknown Playlist',
        deviceName: s.deviceId ? deviceMap.get(s.deviceId) || 'Unknown Device' : 'All Outlet Screens',
      })),
      localClock: getLocalTimeParts(new Date(), process.env.DEFAULT_TIMEZONE || 'Asia/Male'),
    });
  } catch (error) {
    console.error('GET /api/admin/schedules failed:', error);
    res.status(500).json({ error: 'Failed to fetch schedules' });
  }
});

const scheduleSchema = z.object({
  name: z.string().min(1).max(140),
  outletId: z.string().uuid(),
  playlistId: z.string().uuid(),
  deviceId: z.string().uuid().optional().nullable(),
  startDate: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
  endDate: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).optional().nullable(),
  startTime: z.string().regex(/^\d{2}:\d{2}$/),
  endTime: z.string().regex(/^\d{2}:\d{2}$/),
  daysOfWeek: z.array(z.number().int().min(0).max(6)).min(1),
  priority: z.number().int().min(1).max(1000).default(10),
  isActive: z.boolean().default(true),
  timezone: z.string().default('Asia/Male'),
});

router.post('/schedules', requirePermission('schedules:write'), async (req: AuthRequest, res) => {
  try {
    const parsed = scheduleSchema.safeParse(req.body);
    if (!parsed.success) {
      return res.status(400).json({ error: parsed.error.issues[0]?.message || 'Invalid schedule input' });
    }

    const inserted = await db
      .insert(schedules)
      .values({
        name: parsed.data.name.trim(),
        outletId: parsed.data.outletId,
        playlistId: parsed.data.playlistId,
        deviceId: parsed.data.deviceId || null,
        startDate: parsed.data.startDate,
        endDate: parsed.data.endDate || null,
        startTime: parsed.data.startTime,
        endTime: parsed.data.endTime,
        daysOfWeek: parsed.data.daysOfWeek,
        priority: parsed.data.priority,
        isActive: parsed.data.isActive,
        timezone: parsed.data.timezone || 'Asia/Male',
        createdBy: req.authUser!.id,
      })
      .returning();

    // Notify impacted devices to refresh their schedule manifest
    const targetDevices = await db
      .select({ id: devices.id })
      .from(devices)
      .where(
        and(
          parsed.data.deviceId
            ? eq(devices.id, parsed.data.deviceId)
            : eq(devices.outletId, parsed.data.outletId),
          eq(devices.pairingStatus, 'approved'),
          isNull(devices.deletedAt)
        )
      );

    if (targetDevices.length > 0) {
      notifyDevicePublish(
        targetDevices.map((d) => d.id),
        {
          publishJobId: inserted[0].id,
          playlistId: inserted[0].playlistId,
          playlistVersion: Date.now() % 100000,
        }
      );
    }

    await recordActivity({
      actorUserId: req.authUser!.id,
      actorEmail: req.authUser!.email,
      action: 'schedule.created',
      entityType: 'schedule',
      entityId: inserted[0].id,
      details: { name: inserted[0].name, window: `${inserted[0].startTime}-${inserted[0].endTime}` },
      ipAddress: getClientIp(req),
    });

    res.status(201).json({ schedule: inserted[0] });
  } catch (error) {
    console.error('POST /api/admin/schedules failed:', error);
    res.status(500).json({ error: 'Failed to create schedule' });
  }
});

router.patch('/schedules/:id', requirePermission('schedules:write'), async (req: AuthRequest, res) => {
  try {
    const parsed = scheduleSchema.partial().safeParse(req.body);
    if (!parsed.success) {
      return res.status(400).json({ error: parsed.error.issues[0]?.message || 'Invalid schedule update' });
    }

    const updated = await db
      .update(schedules)
      .set({
        ...parsed.data,
        ...(parsed.data.name ? { name: parsed.data.name.trim() } : {}),
        updatedAt: new Date(),
      })
      .where(and(eq(schedules.id, String(req.params.id)), isNull(schedules.deletedAt)))
      .returning();

    if (!updated[0]) {
      return res.status(404).json({ error: 'Schedule not found' });
    }

    const targetDevices = await db
      .select({ id: devices.id })
      .from(devices)
      .where(
        and(
          updated[0].deviceId
            ? eq(devices.id, updated[0].deviceId)
            : eq(devices.outletId, updated[0].outletId),
          eq(devices.pairingStatus, 'approved'),
          isNull(devices.deletedAt)
        )
      );

    if (targetDevices.length > 0) {
      notifyDevicePublish(
        targetDevices.map((d) => d.id),
        {
          publishJobId: updated[0].id,
          playlistId: updated[0].playlistId,
          playlistVersion: Date.now() % 100000,
        }
      );
    }

    res.json({ schedule: updated[0] });
  } catch (error) {
    console.error('PATCH /api/admin/schedules/:id failed:', error);
    res.status(500).json({ error: 'Failed to update schedule' });
  }
});

router.delete('/schedules/:id', requirePermission('schedules:write'), async (req: AuthRequest, res) => {
  try {
    const id = String(req.params.id);
    const updated = await db
      .update(schedules)
      .set({ deletedAt: new Date(), isActive: false, updatedAt: new Date() })
      .where(and(eq(schedules.id, id), isNull(schedules.deletedAt)))
      .returning();

    if (!updated[0]) {
      return res.status(404).json({ error: 'Schedule not found' });
    }

    await recordActivity({
      actorUserId: req.authUser!.id,
      actorEmail: req.authUser!.email,
      action: 'schedule.deleted',
      entityType: 'schedule',
      entityId: id,
      details: { name: updated[0].name },
      ipAddress: getClientIp(req),
    });

    res.json({ deleted: true });
  } catch (error) {
    console.error('DELETE /api/admin/schedules/:id failed:', error);
    res.status(500).json({ error: 'Failed to delete schedule' });
  }
});

// ---------------------------------------------------------------------------
// Devices & Pairing & Commands
// ---------------------------------------------------------------------------

router.get('/devices', async (_req: AuthRequest, res) => {
  try {
    await sweepStaleDevices();
    const [deviceRows, outletRows, playlistRows, tokenRows] = await Promise.all([
      db.select().from(devices).where(isNull(devices.deletedAt)).orderBy(desc(devices.createdAt)),
      db.select().from(outlets).where(isNull(outlets.deletedAt)),
      db.select().from(playlists).where(isNull(playlists.deletedAt)),
      db
        .select({
          deviceId: deviceTokens.deviceId,
          tokenPrefix: deviceTokens.tokenPrefix,
          lastUsedAt: deviceTokens.lastUsedAt,
          createdAt: deviceTokens.createdAt,
        })
        .from(deviceTokens)
        .where(eq(deviceTokens.isRevoked, false)),
    ]);

    const outletMap = new Map(outletRows.map((o) => [o.id, o.name]));
    const playlistMap = new Map(playlistRows.map((p) => [p.id, p.name]));
    const tokenMap = new Map(tokenRows.map((t) => [t.deviceId, t]));

    res.json({
      devices: deviceRows.map((d) => {
        const activeToken = tokenMap.get(d.id);
        return {
          id: d.id,
          deviceCode: d.deviceCode,
          pairingCode: d.pairingStatus === 'pending' ? d.pairingCode : null,
          pairingExpiresAt: d.pairingStatus === 'pending' ? d.pairingExpiresAt : null,
          pairingStatus: d.pairingStatus,
          name: d.name,
          outletId: d.outletId,
          outletName: d.outletId ? outletMap.get(d.outletId) || null : null,
          assignedPlaylistId: d.assignedPlaylistId,
          assignedPlaylistName: d.assignedPlaylistId
            ? playlistMap.get(d.assignedPlaylistId) || null
            : null,
          emergencyPlaylistId: d.emergencyPlaylistId,
          emergencyExpiresAt: d.emergencyExpiresAt,
          androidVersion: d.androidVersion,
          screenResolution: d.screenResolution,
          orientation: d.orientation,
          appVersion: d.appVersion,
          availableStorageMb: d.availableStorageMb,
          usedStorageMb: d.usedStorageMb,
          currentPlaylistVersion: d.currentPlaylistVersion,
          currentMediaItem: d.currentMediaItem,
          syncStatus: d.syncStatus,
          lastSyncError: d.lastSyncError,
          lastHeartbeatAt: d.lastHeartbeatAt,
          lastSyncedAt: d.lastSyncedAt,
          isOnline: d.isOnline,
          // Never expose sensitive raw tokens or hashes—only non-sensitive prefix metadata
          tokenPrefix: activeToken?.tokenPrefix || null,
          createdAt: d.createdAt,
        };
      }),
    });
  } catch (error) {
    console.error('GET /api/admin/devices failed:', error);
    res.status(500).json({ error: 'Failed to load devices' });
  }
});

const preRegisterSchema = z.object({
  name: z.string().min(1).max(120),
  outletId: z.string().uuid().optional().nullable(),
  assignedPlaylistId: z.string().uuid().optional().nullable(),
  orientation: z.enum(['landscape', 'portrait']).default('landscape'),
});

router.post('/devices/pre-register', requirePermission('devices:write'), async (req: AuthRequest, res) => {
  try {
    const parsed = preRegisterSchema.safeParse(req.body);
    if (!parsed.success) {
      return res.status(400).json({ error: parsed.error.issues[0]?.message || 'Invalid device input' });
    }

    const deviceCode = `KSK-${crypto.randomBytes(3).toString('hex').toUpperCase()}`;
    const pairingCode = generatePairingCode();
    const expiresAt = new Date(Date.now() + 15 * 60 * 1000);

    const inserted = await db
      .insert(devices)
      .values({
        deviceCode,
        pairingCode,
        pairingExpiresAt: expiresAt,
        pairingStatus: 'pending',
        name: parsed.data.name.trim(),
        outletId: parsed.data.outletId || null,
        assignedPlaylistId: parsed.data.assignedPlaylistId || null,
        orientation: parsed.data.orientation,
      })
      .returning();

    await recordActivity({
      actorUserId: req.authUser!.id,
      actorEmail: req.authUser!.email,
      deviceId: inserted[0].id,
      action: 'device.pre_registered',
      entityType: 'device',
      entityId: inserted[0].id,
      details: { deviceCode, name: inserted[0].name },
      ipAddress: getClientIp(req),
    });

    res.status(201).json({ device: inserted[0] });
  } catch (error) {
    console.error('POST /api/admin/devices/pre-register failed:', error);
    res.status(500).json({ error: 'Failed to pre-register device' });
  }
});

const approveDeviceSchema = z.object({
  name: z.string().min(1).max(120),
  outletId: z.string().uuid().optional().nullable(),
  assignedPlaylistId: z.string().uuid().optional().nullable(),
  orientation: z.enum(['landscape', 'portrait']).optional(),
});

router.post('/devices/:id/approve', requirePermission('devices:write'), async (req: AuthRequest, res) => {
  try {
    const deviceId = String(req.params.id);
    const parsed = approveDeviceSchema.safeParse(req.body);
    if (!parsed.success) {
      return res.status(400).json({ error: parsed.error.issues[0]?.message || 'Invalid approval payload' });
    }

    const rows = await db
      .select()
      .from(devices)
      .where(and(eq(devices.id, deviceId), isNull(devices.deletedAt)))
      .limit(1);
    const dev = rows[0];
    if (!dev) {
      return res.status(404).json({ error: 'Device not found' });
    }

    const pairingCode = dev.pairingCode || generatePairingCode();

    // Revoke any previous tokens for this device
    await db
      .update(deviceTokens)
      .set({ isRevoked: true, revokedAt: new Date() })
      .where(and(eq(deviceTokens.deviceId, dev.id), eq(deviceTokens.isRevoked, false)));

    const rawToken = generateRawDeviceToken();
    const tokenHash = hashToken(rawToken);
    const tokenPrefix = rawToken.slice(0, 10);

    await db.insert(deviceTokens).values({
      deviceId: dev.id,
      tokenHash,
      tokenPrefix,
      isRevoked: false,
    });

    // Place raw token in encrypted one-time handoff for the kiosk to claim
    await storeTokenHandoff(dev.deviceCode, pairingCode, rawToken);

    const updated = await db
      .update(devices)
      .set({
        name: parsed.data.name.trim(),
        outletId: parsed.data.outletId ?? dev.outletId,
        assignedPlaylistId: parsed.data.assignedPlaylistId ?? dev.assignedPlaylistId,
        orientation: parsed.data.orientation ?? dev.orientation,
        pairingStatus: 'approved',
        pairingCode,
        pairingExpiresAt: new Date(Date.now() + 15 * 60 * 1000),
        updatedAt: new Date(),
      })
      .where(eq(devices.id, dev.id))
      .returning();

    await recordActivity({
      actorUserId: req.authUser!.id,
      actorEmail: req.authUser!.email,
      deviceId: dev.id,
      action: 'device.approved',
      entityType: 'device',
      entityId: dev.id,
      details: { deviceCode: dev.deviceCode, name: updated[0].name },
      ipAddress: getClientIp(req),
    });

    broadcastAdminEvent('device:updated', { deviceId: dev.id, pairingStatus: 'approved' });
    res.json({
      device: {
        ...updated[0],
        pairingCode: null,
        tokenPrefix,
      },
    });
  } catch (error) {
    console.error('POST /api/admin/devices/:id/approve failed:', error);
    res.status(500).json({ error: 'Failed to approve device pairing' });
  }
});

router.post('/devices/:id/rotate-token', requirePermission('devices:write'), async (req: AuthRequest, res) => {
  try {
    const deviceId = String(req.params.id);
    const rows = await db
      .select()
      .from(devices)
      .where(and(eq(devices.id, deviceId), isNull(devices.deletedAt)))
      .limit(1);
    const dev = rows[0];
    if (!dev) {
      return res.status(404).json({ error: 'Device not found' });
    }

    await db
      .update(deviceTokens)
      .set({ isRevoked: true, revokedAt: new Date() })
      .where(and(eq(deviceTokens.deviceId, dev.id), eq(deviceTokens.isRevoked, false)));

    await clearTokenHandoff(dev.deviceCode);
    notifyDeviceTokenRevoked(dev.id, 'Token rotated by administrator; re-pair device with new code.');

    const newPairingCode = generatePairingCode();
    const updated = await db
      .update(devices)
      .set({
        pairingStatus: 'pending',
        pairingCode: newPairingCode,
        pairingExpiresAt: new Date(Date.now() + 15 * 60 * 1000),
        isOnline: false,
        updatedAt: new Date(),
      })
      .where(eq(devices.id, dev.id))
      .returning();

    await recordActivity({
      actorUserId: req.authUser!.id,
      actorEmail: req.authUser!.email,
      deviceId: dev.id,
      action: 'device.token_rotated',
      entityType: 'device',
      entityId: dev.id,
      details: { deviceCode: dev.deviceCode },
      ipAddress: getClientIp(req),
    });

    res.json({ device: updated[0] });
  } catch (error) {
    console.error('POST /api/admin/devices/:id/rotate-token failed:', error);
    res.status(500).json({ error: 'Failed to rotate device token' });
  }
});

router.post('/devices/:id/revoke', requirePermission('devices:write'), async (req: AuthRequest, res) => {
  try {
    const deviceId = String(req.params.id);
    const rows = await db
      .select()
      .from(devices)
      .where(and(eq(devices.id, deviceId), isNull(devices.deletedAt)))
      .limit(1);
    const dev = rows[0];
    if (!dev) {
      return res.status(404).json({ error: 'Device not found' });
    }

    await db
      .update(deviceTokens)
      .set({ isRevoked: true, revokedAt: new Date() })
      .where(and(eq(deviceTokens.deviceId, dev.id), eq(deviceTokens.isRevoked, false)));

    await clearTokenHandoff(dev.deviceCode);

    const updated = await db
      .update(devices)
      .set({
        pairingStatus: 'revoked',
        isOnline: false,
        updatedAt: new Date(),
      })
      .where(eq(devices.id, dev.id))
      .returning();

    notifyDeviceTokenRevoked(dev.id);

    await recordActivity({
      actorUserId: req.authUser!.id,
      actorEmail: req.authUser!.email,
      deviceId: dev.id,
      action: 'device.revoked',
      entityType: 'device',
      entityId: dev.id,
      details: { deviceCode: dev.deviceCode },
      ipAddress: getClientIp(req),
    });

    res.json({ device: updated[0] });
  } catch (error) {
    console.error('POST /api/admin/devices/:id/revoke failed:', error);
    res.status(500).json({ error: 'Failed to revoke device' });
  }
});

const patchDeviceSchema = z.object({
  name: z.string().min(1).max(120).optional(),
  outletId: z.string().uuid().optional().nullable(),
  assignedPlaylistId: z.string().uuid().optional().nullable(),
  orientation: z.enum(['landscape', 'portrait']).optional(),
});

router.patch('/devices/:id', requirePermission('devices:write'), async (req: AuthRequest, res) => {
  try {
    const parsed = patchDeviceSchema.safeParse(req.body);
    if (!parsed.success) {
      return res.status(400).json({ error: parsed.error.issues[0]?.message || 'Invalid device update' });
    }

    const updated = await db
      .update(devices)
      .set({
        ...parsed.data,
        ...(parsed.data.name ? { name: parsed.data.name.trim() } : {}),
        updatedAt: new Date(),
      })
      .where(and(eq(devices.id, String(req.params.id)), isNull(devices.deletedAt)))
      .returning();

    if (!updated[0]) {
      return res.status(404).json({ error: 'Device not found' });
    }

    if (parsed.data.assignedPlaylistId !== undefined) {
      await dispatchDeviceCommand({
        deviceId: updated[0].id,
        commandType: 'sync',
        payload: { assignedPlaylistId: parsed.data.assignedPlaylistId },
        issuedBy: req.authUser!.id,
      });
    }

    res.json({ device: updated[0] });
  } catch (error) {
    console.error('PATCH /api/admin/devices/:id failed:', error);
    res.status(500).json({ error: 'Failed to update device' });
  }
});

const deviceCommandSchema = z.object({
  commandType: z.enum([
    'sync',
    'restart_playback',
    'clear_cache',
    'reboot_app',
    'test_command',
    'emergency_promo',
    'clear_emergency',
    'change_playlist',
  ]),
  playlistId: z.string().uuid().optional(),
  durationMinutes: z.number().int().min(1).max(1440).optional(),
  message: z.string().max(240).optional(),
});

router.post('/devices/:id/commands', requirePermission('devices:write'), async (req: AuthRequest, res) => {
  try {
    const deviceId = String(req.params.id);
    const parsed = deviceCommandSchema.safeParse(req.body);
    if (!parsed.success) {
      return res.status(400).json({ error: parsed.error.issues[0]?.message || 'Invalid command payload' });
    }

    const rows = await db
      .select()
      .from(devices)
      .where(and(eq(devices.id, deviceId), isNull(devices.deletedAt)))
      .limit(1);
    const dev = rows[0];
    if (!dev) {
      return res.status(404).json({ error: 'Device not found' });
    }

    if (parsed.data.commandType === 'emergency_promo') {
      if (!parsed.data.playlistId) {
        return res.status(400).json({ error: 'playlistId is required for emergency promotion' });
      }
      const mins = parsed.data.durationMinutes || 60;
      await db
        .update(devices)
        .set({
          emergencyPlaylistId: parsed.data.playlistId,
          emergencyExpiresAt: new Date(Date.now() + mins * 60 * 1000),
          updatedAt: new Date(),
        })
        .where(eq(devices.id, dev.id));
    } else if (parsed.data.commandType === 'clear_emergency') {
      await db
        .update(devices)
        .set({
          emergencyPlaylistId: null,
          emergencyExpiresAt: null,
          updatedAt: new Date(),
        })
        .where(eq(devices.id, dev.id));
    } else if (parsed.data.commandType === 'change_playlist' && parsed.data.playlistId) {
      await db
        .update(devices)
        .set({
          assignedPlaylistId: parsed.data.playlistId,
          updatedAt: new Date(),
        })
        .where(eq(devices.id, dev.id));
    }

    const cmd = await dispatchDeviceCommand({
      deviceId: dev.id,
      commandType: parsed.data.commandType,
      payload: {
        playlistId: parsed.data.playlistId,
        message: parsed.data.message,
      },
      issuedBy: req.authUser!.id,
    });

    await recordActivity({
      actorUserId: req.authUser!.id,
      actorEmail: req.authUser!.email,
      deviceId: dev.id,
      action: `device.command.${parsed.data.commandType}`,
      entityType: 'device_command',
      entityId: cmd.id,
      details: parsed.data,
      ipAddress: getClientIp(req),
    });

    res.status(201).json({ command: cmd });
  } catch (error) {
    console.error('POST /api/admin/devices/:id/commands failed:', error);
    res.status(500).json({ error: 'Failed to dispatch device command' });
  }
});

router.get('/devices/:id/logs', async (req: AuthRequest, res) => {
  try {
    const deviceId = String(req.params.id);
    const [syncLogs, commands] = await Promise.all([
      db
        .select()
        .from(deviceSyncLogs)
        .where(eq(deviceSyncLogs.deviceId, deviceId))
        .orderBy(desc(deviceSyncLogs.startedAt))
        .limit(20),
      db
        .select()
        .from(deviceCommands)
        .where(eq(deviceCommands.deviceId, deviceId))
        .orderBy(desc(deviceCommands.createdAt))
        .limit(20),
    ]);

    res.json({ syncLogs, commands });
  } catch (error) {
    console.error('GET /api/admin/devices/:id/logs failed:', error);
    res.status(500).json({ error: 'Failed to load device logs' });
  }
});

router.delete('/devices/:id', requirePermission('devices:write'), async (req: AuthRequest, res) => {
  try {
    const deviceId = String(req.params.id);
    await db
      .update(deviceTokens)
      .set({ isRevoked: true, revokedAt: new Date() })
      .where(eq(deviceTokens.deviceId, deviceId));

    const updated = await db
      .update(devices)
      .set({
        deletedAt: new Date(),
        pairingStatus: 'revoked',
        isOnline: false,
        updatedAt: new Date(),
      })
      .where(and(eq(devices.id, deviceId), isNull(devices.deletedAt)))
      .returning();

    if (!updated[0]) {
      return res.status(404).json({ error: 'Device not found' });
    }

    notifyDeviceTokenRevoked(deviceId, 'Device removed from workspace');
    res.json({ deleted: true });
  } catch (error) {
    console.error('DELETE /api/admin/devices/:id failed:', error);
    res.status(500).json({ error: 'Failed to remove device' });
  }
});

// ---------------------------------------------------------------------------
// Remote Publishing
// ---------------------------------------------------------------------------

router.get('/publish/jobs', async (_req: AuthRequest, res) => {
  try {
    const jobs = await getRecentPublishJobs(30);
    res.json({ jobs });
  } catch (error) {
    console.error('GET /api/admin/publish/jobs failed:', error);
    res.status(500).json({ error: 'Failed to load publishing history' });
  }
});

const publishSchema = z.object({
  playlistId: z.string().uuid(),
  deviceIds: z.array(z.string().uuid()).min(1),
  assignAsDefault: z.boolean().default(true),
  notes: z.string().max(300).optional(),
});

router.post('/publish', requirePermission('publish:execute'), async (req: AuthRequest, res) => {
  try {
    const parsed = publishSchema.safeParse(req.body);
    if (!parsed.success) {
      return res.status(400).json({ error: parsed.error.issues[0]?.message || 'Invalid publish payload' });
    }

    const { job, playlist, targetDevices } = await createPublishJob({
      playlistId: parsed.data.playlistId,
      deviceIds: parsed.data.deviceIds,
      assignAsDefault: parsed.data.assignAsDefault,
      notes: parsed.data.notes,
      actorUserId: req.authUser!.id,
      actorEmail: req.authUser!.email,
      ipAddress: getClientIp(req) || undefined,
    });

    notifyDevicePublish(
      targetDevices.map((d) => d.id),
      {
        publishJobId: job.id,
        playlistId: playlist.id,
        playlistVersion: playlist.currentVersion,
      }
    );

    broadcastAdminEvent('publish:created', { jobId: job.id, playlistId: playlist.id });
    res.status(201).json({ job, playlistVersion: playlist.currentVersion });
  } catch (error: unknown) {
    console.error('POST /api/admin/publish failed:', error);
    const message = error instanceof Error ? error.message : 'Publishing failed';
    res.status(400).json({ error: message });
  }
});

// ---------------------------------------------------------------------------
// Settings, Outlets, RBAC & Audit Activity
// ---------------------------------------------------------------------------

router.get('/settings', async (_req: AuthRequest, res) => {
  try {
    await ensureSeeded();
    const [outletRows, roleRows, userRows, settingRows] = await Promise.all([
      db.select().from(outlets).where(isNull(outlets.deletedAt)).orderBy(asc(outlets.name)),
      db.select().from(roles).orderBy(asc(roles.name)),
      db.select().from(users).orderBy(asc(users.createdAt)),
      db.select().from(applicationSettings),
    ]);

    const roleMap = new Map(roleRows.map((r) => [r.id, r.name]));
    const profileSetting = settingRows.find((s) => s.key === 'restaurant_profile')?.value as
      | Record<string, unknown>
      | undefined;
    const kioskSetting = settingRows.find((s) => s.key === 'kiosk_security')?.value as
      | Record<string, unknown>
      | undefined;

    res.json({
      outlets: outletRows,
      roles: roleRows,
      users: userRows.map((u) => ({
        id: u.id,
        email: u.email,
        displayName: u.displayName,
        roleId: u.roleId,
        roleName: roleMap.get(u.roleId) || 'viewer',
        outletId: u.outletId,
        isActive: u.isActive,
        lastLoginAt: u.lastLoginAt,
      })),
      profile: profileSetting || {
        brandName: 'BistroScreen Hospitality',
        timezone: 'Asia/Male',
        defaultImageDurationSec: 10,
        defaultTransition: 'fade',
      },
      kioskSecurity: {
        heartbeatTimeoutSec: Number(kioskSetting?.heartbeatTimeoutSec || 90),
        signedUrlTtlSec: Number(kioskSetting?.signedUrlTtlSec || 900),
        maxDownloadConcurrency: Number(kioskSetting?.maxDownloadConcurrency || 2),
        pinConfigured: Boolean(kioskSetting?.pinSha256),
      },
      storage: getStorageStatusSummary(),
    });
  } catch (error) {
    console.error('GET /api/admin/settings failed:', error);
    res.status(500).json({ error: 'Failed to load settings' });
  }
});

const outletSchema = z.object({
  name: z.string().min(1).max(120),
  code: z.string().min(2).max(24),
  timezone: z.string().default('Asia/Male'),
  address: z.string().max(240).optional().nullable(),
});

router.post('/outlets', requirePermission('*'), async (req: AuthRequest, res) => {
  try {
    const parsed = outletSchema.safeParse(req.body);
    if (!parsed.success) {
      return res.status(400).json({ error: parsed.error.issues[0]?.message || 'Invalid outlet input' });
    }

    const inserted = await db
      .insert(outlets)
      .values({
        name: parsed.data.name.trim(),
        code: parsed.data.code.trim().toUpperCase(),
        timezone: parsed.data.timezone,
        address: parsed.data.address || null,
      })
      .returning();

    res.status(201).json({ outlet: inserted[0] });
  } catch (error) {
    console.error('POST /api/admin/outlets failed:', error);
    res.status(500).json({ error: 'Failed to create outlet (ensure outlet code is unique)' });
  }
});

router.patch('/settings/profile', requirePermission('*'), async (req: AuthRequest, res) => {
  try {
    const schema = z.object({
      brandName: z.string().min(1).max(120),
      timezone: z.string().min(1).max(64),
      defaultImageDurationSec: z.number().int().min(2).max(300),
      defaultTransition: z.enum(['fade', 'none']),
    });
    const parsed = schema.safeParse(req.body);
    if (!parsed.success) {
      return res.status(400).json({ error: 'Invalid profile settings' });
    }

    await db
      .insert(applicationSettings)
      .values({
        key: 'restaurant_profile',
        value: parsed.data,
        updatedBy: req.authUser!.id,
      })
      .onConflictDoUpdate({
        target: applicationSettings.key,
        set: { value: parsed.data, updatedBy: req.authUser!.id, updatedAt: new Date() },
      });

    res.json({ profile: parsed.data });
  } catch (error) {
    console.error('PATCH /api/admin/settings/profile failed:', error);
    res.status(500).json({ error: 'Failed to update restaurant profile' });
  }
});

router.patch('/settings/kiosk', requirePermission('*'), async (req: AuthRequest, res) => {
  try {
    const schema = z.object({
      newPin: z.string().regex(/^\d{4,8}$/).optional(),
      heartbeatTimeoutSec: z.number().int().min(30).max(600),
      maxDownloadConcurrency: z.number().int().min(1).max(6),
    });
    const parsed = schema.safeParse(req.body);
    if (!parsed.success) {
      return res.status(400).json({ error: 'PIN must be 4-8 digits; timeout 30-600s' });
    }

    const currentRow = await db
      .select()
      .from(applicationSettings)
      .where(eq(applicationSettings.key, 'kiosk_security'))
      .limit(1);
    const prev = (currentRow[0]?.value as Record<string, unknown>) || {};

    const nextValue = {
      ...prev,
      heartbeatTimeoutSec: parsed.data.heartbeatTimeoutSec,
      maxDownloadConcurrency: parsed.data.maxDownloadConcurrency,
      signedUrlTtlSec: Number(prev.signedUrlTtlSec || 900),
      pinSha256: parsed.data.newPin
        ? crypto.createHash('sha256').update(parsed.data.newPin).digest('hex')
        : prev.pinSha256,
    };

    await db
      .insert(applicationSettings)
      .values({
        key: 'kiosk_security',
        value: nextValue,
        updatedBy: req.authUser!.id,
      })
      .onConflictDoUpdate({
        target: applicationSettings.key,
        set: { value: nextValue, updatedBy: req.authUser!.id, updatedAt: new Date() },
      });

    await recordActivity({
      actorUserId: req.authUser!.id,
      actorEmail: req.authUser!.email,
      action: 'settings.kiosk_updated',
      entityType: 'application_settings',
      details: {
        heartbeatTimeoutSec: parsed.data.heartbeatTimeoutSec,
        pinUpdated: Boolean(parsed.data.newPin),
      },
      ipAddress: getClientIp(req),
    });

    res.json({ updated: true });
  } catch (error) {
    console.error('PATCH /api/admin/settings/kiosk failed:', error);
    res.status(500).json({ error: 'Failed to update kiosk security settings' });
  }
});

router.patch('/users/:id/role', requirePermission('*'), async (req: AuthRequest, res) => {
  try {
    const schema = z.object({
      roleId: z.string().uuid(),
      isActive: z.boolean().optional(),
    });
    const parsed = schema.safeParse(req.body);
    if (!parsed.success) {
      return res.status(400).json({ error: 'Invalid role assignment' });
    }

    const updated = await db
      .update(users)
      .set({
        roleId: parsed.data.roleId,
        ...(parsed.data.isActive !== undefined ? { isActive: parsed.data.isActive } : {}),
        updatedAt: new Date(),
      })
      .where(eq(users.id, String(req.params.id)))
      .returning();

    if (!updated[0]) {
      return res.status(404).json({ error: 'User not found' });
    }

    res.json({ user: updated[0] });
  } catch (error) {
    console.error('PATCH /api/admin/users/:id/role failed:', error);
    res.status(500).json({ error: 'Failed to update user role' });
  }
});

router.get('/activity', async (_req: AuthRequest, res) => {
  try {
    const logs = await db
      .select()
      .from(activityLogs)
      .orderBy(desc(activityLogs.createdAt))
      .limit(100);
    res.json({ logs });
  } catch (error) {
    console.error('GET /api/admin/activity failed:', error);
    res.status(500).json({ error: 'Failed to load activity audit log' });
  }
});

export default router;
