import { and, asc, desc, eq, inArray, isNull } from 'drizzle-orm';
import { db } from '../db/index.ts';
import {
  applicationSettings,
  devices,
  deviceSyncLogs,
  media,
  outlets,
  playlistItems,
  playlists,
  publishJobs,
  schedules,
} from '../db/schema.ts';
import { recordActivity } from './audit.ts';
import { resolveActiveScheduleForDevice, type SchedulableRule } from './scheduler.ts';
import { getSignedDownloadUrl } from './storage.ts';
import { normalizeTransitionType, type SlideTransitionType } from '../lib/transitions.ts';

export interface ManifestMediaItem {
  itemId: string;
  mediaId: string;
  title: string;
  mediaType: 'image' | 'video';
  mimeType: string;
  durationSec: number;
  playToCompletion: boolean;
  transitionType: SlideTransitionType;
  sortOrder: number;
  checksumSha256: string;
  fileSizeBytes: number;
  width: number | null;
  height: number | null;
  downloadUrl: string;
  proxyUrl: string;
}

export interface ManifestPlaylist {
  id: string;
  name: string;
  version: number;
  defaultImageDurationSec: number;
  transitionType: SlideTransitionType;
  items: ManifestMediaItem[];
}

export interface DeviceManifestPayload {
  manifestVersion: string;
  generatedAt: string;
  timezone: string;
  device: {
    id: string;
    deviceCode: string;
    name: string;
    outletId: string | null;
    outletName: string | null;
    orientation: string;
    assignedPlaylistId: string | null;
    emergencyPlaylistId: string | null;
    emergencyExpiresAt: string | null;
  };
  effective: {
    source: 'emergency' | 'schedule' | 'assigned' | 'none';
    playlistId: string | null;
    scheduleId: string | null;
    scheduleName: string | null;
  };
  schedules: SchedulableRule[];
  playlistsById: Record<string, ManifestPlaylist>;
  security: {
    kioskPinSha256: string;
    heartbeatIntervalSec: number;
    maxDownloadConcurrency: number;
  };
}

export async function buildDeviceManifest(deviceId: string): Promise<DeviceManifestPayload | null> {
  const deviceRows = await db
    .select()
    .from(devices)
    .where(and(eq(devices.id, deviceId), isNull(devices.deletedAt)))
    .limit(1);

  const device = deviceRows[0];
  if (!device) return null;

  let outletName: string | null = null;
  let timezone = process.env.DEFAULT_TIMEZONE || 'Asia/Male';
  if (device.outletId) {
    const outletRows = await db
      .select()
      .from(outlets)
      .where(and(eq(outlets.id, device.outletId), isNull(outlets.deletedAt)))
      .limit(1);
    if (outletRows[0]) {
      outletName = outletRows[0].name;
      timezone = outletRows[0].timezone || timezone;
    }
  }

  const securityRow = await db
    .select()
    .from(applicationSettings)
    .where(eq(applicationSettings.key, 'kiosk_security'))
    .limit(1);
  const securityVal = (securityRow[0]?.value as Record<string, unknown>) || {};
  const signedUrlTtlSec = Number(securityVal.signedUrlTtlSec || 900);
  const kioskPinSha256 = String(securityVal.pinSha256 || '');
  const maxDownloadConcurrency = Number(securityVal.maxDownloadConcurrency || 2);

  // Load all active schedules applicable to this device or its outlet
  const allScheduleRows = await db
    .select()
    .from(schedules)
    .where(and(eq(schedules.isActive, true), isNull(schedules.deletedAt)));

  const deviceSchedules: SchedulableRule[] = allScheduleRows
    .filter(
      (s) =>
        s.deviceId === device.id ||
        (s.deviceId === null && device.outletId !== null && s.outletId === device.outletId)
    )
    .map((s) => ({
      id: s.id,
      name: s.name,
      outletId: s.outletId,
      playlistId: s.playlistId,
      deviceId: s.deviceId,
      startDate: s.startDate,
      endDate: s.endDate,
      startTime: s.startTime,
      endTime: s.endTime,
      daysOfWeek: s.daysOfWeek,
      priority: s.priority,
      isActive: s.isActive,
      timezone: s.timezone || timezone,
      updatedAt: s.updatedAt,
    }));

  const effective = resolveActiveScheduleForDevice({
    deviceId: device.id,
    outletId: device.outletId,
    assignedPlaylistId: device.assignedPlaylistId,
    emergencyPlaylistId: device.emergencyPlaylistId,
    emergencyExpiresAt: device.emergencyExpiresAt,
    schedules: deviceSchedules,
    fallbackTimezone: timezone,
  });

  // Gather every referenced playlist ID (assigned + emergency + all active schedules)
  const playlistIdSet = new Set<string>();
  if (device.assignedPlaylistId) playlistIdSet.add(device.assignedPlaylistId);
  if (device.emergencyPlaylistId) playlistIdSet.add(device.emergencyPlaylistId);
  for (const s of deviceSchedules) {
    playlistIdSet.add(s.playlistId);
  }

  const playlistIds = Array.from(playlistIdSet);
  const playlistsById: Record<string, ManifestPlaylist> = {};

  if (playlistIds.length > 0) {
    const playlistRows = await db
      .select()
      .from(playlists)
      .where(and(inArray(playlists.id, playlistIds), isNull(playlists.deletedAt)));

    const itemRows = await db
      .select({
        item: playlistItems,
        media: media,
      })
      .from(playlistItems)
      .innerJoin(media, eq(playlistItems.mediaId, media.id))
      .where(and(inArray(playlistItems.playlistId, playlistIds), isNull(media.deletedAt)))
      .orderBy(asc(playlistItems.sortOrder));

    for (const pl of playlistRows) {
      const itemsForPl = itemRows.filter((r) => r.item.playlistId === pl.id);
      const signedItems: ManifestMediaItem[] = await Promise.all(
        itemsForPl.map(async ({ item, media: m }) => {
          const downloadUrl = await getSignedDownloadUrl(
            m.storageProvider,
            m.storageKey,
            m.mimeType,
            signedUrlTtlSec
          );
          return {
            itemId: item.id,
            mediaId: m.id,
            title: m.title,
            mediaType: m.mediaType === 'video' ? 'video' : 'image',
            mimeType: m.mimeType,
            durationSec:
              m.mediaType === 'video'
                ? m.durationSec || 0
                : item.durationSec || pl.defaultImageDurationSec || 10,
            playToCompletion: m.mediaType === 'video' ? item.playToCompletion : false,
            transitionType: normalizeTransitionType(
              item.transitionType,
              normalizeTransitionType(pl.transitionType, 'fade')
            ),
            sortOrder: item.sortOrder,
            checksumSha256: m.checksumSha256,
            fileSizeBytes: m.fileSizeBytes,
            width: m.width,
            height: m.height,
            downloadUrl,
            proxyUrl: `/api/player/media/${m.id}`,
          };
        })
      );

      playlistsById[pl.id] = {
        id: pl.id,
        name: pl.name,
        version: pl.currentVersion,
        defaultImageDurationSec: pl.defaultImageDurationSec,
        transitionType: normalizeTransitionType(pl.transitionType, 'fade'),
        items: signedItems,
      };
    }
  }

  const versionComposite = [
    device.assignedPlaylistId || 'none',
    device.emergencyPlaylistId || 'none',
    ...Object.values(playlistsById)
      .sort((a, b) => a.id.localeCompare(b.id))
      .map((p) => `${p.id}:v${p.version}`),
    ...deviceSchedules
      .sort((a, b) => a.id.localeCompare(b.id))
      .map((s) => `${s.id}:${s.startTime}-${s.endTime}:p${s.priority}`),
  ].join('|');

  return {
    manifestVersion: versionComposite,
    generatedAt: new Date().toISOString(),
    timezone,
    device: {
      id: device.id,
      deviceCode: device.deviceCode,
      name: device.name,
      outletId: device.outletId,
      outletName,
      orientation: device.orientation,
      assignedPlaylistId: device.assignedPlaylistId,
      emergencyPlaylistId: device.emergencyPlaylistId,
      emergencyExpiresAt: device.emergencyExpiresAt
        ? device.emergencyExpiresAt.toISOString()
        : null,
    },
    effective: {
      source: effective.source,
      playlistId: effective.playlistId,
      scheduleId: effective.matchedSchedule?.id ?? null,
      scheduleName: effective.matchedSchedule?.name ?? null,
    },
    schedules: deviceSchedules,
    playlistsById,
    security: {
      kioskPinSha256,
      heartbeatIntervalSec: 30,
      maxDownloadConcurrency,
    },
  };
}

export async function createPublishJob(params: {
  playlistId: string;
  deviceIds: string[];
  assignAsDefault?: boolean;
  notes?: string;
  actorUserId: string;
  actorEmail: string;
  ipAddress?: string;
}) {
  const plRows = await db
    .select()
    .from(playlists)
    .where(and(eq(playlists.id, params.playlistId), isNull(playlists.deletedAt)))
    .limit(1);

  const pl = plRows[0];
  if (!pl) {
    throw new Error('Playlist not found.');
  }

  const newVersion = pl.currentVersion + 1;
  await db
    .update(playlists)
    .set({ currentVersion: newVersion, updatedAt: new Date() })
    .where(eq(playlists.id, pl.id));

  const targetDevices = await db
    .select()
    .from(devices)
    .where(and(inArray(devices.id, params.deviceIds), isNull(devices.deletedAt)));

  if (targetDevices.length === 0) {
    throw new Error('No valid target devices selected.');
  }

  const validDeviceIds = targetDevices.map((d) => d.id);

  const jobRows = await db
    .insert(publishJobs)
    .values({
      playlistId: pl.id,
      playlistVersion: newVersion,
      outletId: pl.outletId,
      targetDeviceIds: validDeviceIds,
      status: 'in_progress',
      notes: params.notes || null,
      publishedBy: params.actorUserId,
    })
    .returning();

  const job = jobRows[0];

  for (const dev of targetDevices) {
    const updatePatch: Record<string, unknown> = {
      syncStatus: 'syncing',
      lastSyncError: null,
      updatedAt: new Date(),
    };
    if (params.assignAsDefault !== false) {
      updatePatch.assignedPlaylistId = pl.id;
    }

    await db.update(devices).set(updatePatch).where(eq(devices.id, dev.id));

    await db.insert(deviceSyncLogs).values({
      deviceId: dev.id,
      publishJobId: job.id,
      playlistId: pl.id,
      targetVersion: newVersion,
      status: 'started',
      filesTotal: 0,
      filesDownloaded: 0,
    });
  }

  await recordActivity({
    actorUserId: params.actorUserId,
    actorEmail: params.actorEmail,
    action: 'playlist.published',
    entityType: 'publish_job',
    entityId: job.id,
    details: {
      playlistId: pl.id,
      playlistName: pl.name,
      playlistVersion: newVersion,
      targetDeviceCount: validDeviceIds.length,
    },
    ipAddress: params.ipAddress,
  });

  return { job, playlist: { ...pl, currentVersion: newVersion }, targetDevices };
}

export async function getRecentPublishJobs(limit = 25) {
  const jobs = await db
    .select({
      job: publishJobs,
      playlistName: playlists.name,
    })
    .from(publishJobs)
    .leftJoin(playlists, eq(publishJobs.playlistId, playlists.id))
    .orderBy(desc(publishJobs.createdAt))
    .limit(limit);

  const jobIds = jobs.map((j) => j.job.id);
  const logs =
    jobIds.length > 0
      ? await db
          .select({
            log: deviceSyncLogs,
            deviceName: devices.name,
            deviceCode: devices.deviceCode,
          })
          .from(deviceSyncLogs)
          .leftJoin(devices, eq(deviceSyncLogs.deviceId, devices.id))
          .where(inArray(deviceSyncLogs.publishJobId, jobIds))
      : [];

  return jobs.map(({ job, playlistName }) => ({
    ...job,
    playlistName: playlistName || 'Deleted Playlist',
    deviceLogs: logs
      .filter((l) => l.log.publishJobId === job.id)
      .map((l) => ({
        ...l.log,
        deviceName: l.deviceName || 'Unknown Device',
        deviceCode: l.deviceCode || '',
      })),
  }));
}
