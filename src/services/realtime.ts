import type { Server as HttpServer } from 'node:http';
import { and, eq, isNull, lt } from 'drizzle-orm';
import { Server as SocketIOServer, type Socket } from 'socket.io';
import { db } from '../db/index.ts';
import {
  applicationSettings,
  deviceCommands,
  devices,
  deviceSyncLogs,
  publishJobs,
} from '../db/schema.ts';
import { adminAuth, isAllowedAdmin } from '../lib/firebase-admin.ts';
import { verifyDeviceBearerToken } from '../middleware/auth.ts';

let ioInstance: SocketIOServer | null = null;
let sweeperInterval: NodeJS.Timeout | null = null;

export function getIO(): SocketIOServer | null {
  return ioInstance;
}

export function initRealtimeServer(httpServer: HttpServer, { onNetlify = false } = {}): SocketIOServer {
  const io = new SocketIOServer(httpServer, {
    path: '/socket.io',
    destroyUpgrade: false,
    cors: {
      origin: true,
      credentials: true,
    },
    transports: ['websocket', 'polling'],
  });

  io.use(async (socket, next) => {
    try {
      const auth = socket.handshake.auth as {
        role?: 'admin' | 'device';
        token?: string;
        deviceToken?: string;
      };

      if (auth?.role === 'device' && auth.deviceToken) {
        const verified = await verifyDeviceBearerToken(auth.deviceToken);
        if (!verified) {
          return next(new Error('Unauthorized device socket token'));
        }
        socket.data.clientType = 'device';
        socket.data.device = verified.device;
        return next();
      }

      if (auth?.token) {
        const decoded = await adminAuth.verifyIdToken(auth.token);
        if (onNetlify && !isAllowedAdmin(decoded)) {
          return next(new Error('Unauthorized admin socket token'));
        }
        socket.data.clientType = 'admin';
        socket.data.uid = decoded.uid;
        socket.data.email = decoded.email;
        return next();
      }

      return next(new Error('Socket authentication required'));
    } catch (error) {
      console.error('Socket authentication error:', error);
      return next(new Error('Authentication failed'));
    }
  });

  io.on('connection', async (socket: Socket) => {
    if (socket.data.clientType === 'admin') {
      socket.join('admins');
      return;
    }

    if (socket.data.clientType === 'device' && socket.data.device) {
      const device = socket.data.device as { id: string; outletId: string | null; deviceCode: string };
      socket.join(`device:${device.id}`);
      if (device.outletId) {
        socket.join(`outlet:${device.outletId}`);
      }

      // Mark device online immediately on socket connect
      await db
        .update(devices)
        .set({
          isOnline: true,
          lastHeartbeatAt: new Date(),
          updatedAt: new Date(),
        })
        .where(eq(devices.id, device.id));

      io.to('admins').emit('device:updated', {
        deviceId: device.id,
        isOnline: true,
        lastHeartbeatAt: new Date().toISOString(),
      });

      // Deliver any queued commands immediately
      const queuedCommands = await db
        .select()
        .from(deviceCommands)
        .where(and(eq(deviceCommands.deviceId, device.id), eq(deviceCommands.status, 'queued')));

      for (const cmd of queuedCommands) {
        socket.emit('device:command', {
          commandId: cmd.id,
          commandType: cmd.commandType,
          payload: cmd.payload ?? {},
          issuedAt: cmd.createdAt.toISOString(),
        });
        await db
          .update(deviceCommands)
          .set({ status: 'delivered', deliveredAt: new Date(), updatedAt: new Date() })
          .where(eq(deviceCommands.id, cmd.id));
      }

      // Device heartbeat handler
      socket.on(
        'device:heartbeat',
        async (payload: {
          currentMediaItem?: string;
          currentPlaylistVersion?: number;
          availableStorageMb?: number;
          usedStorageMb?: number;
          androidVersion?: string;
          screenResolution?: string;
          orientation?: string;
          appVersion?: string;
        }) => {
          try {
            const now = new Date();
            await db
              .update(devices)
              .set({
                isOnline: true,
                lastHeartbeatAt: now,
                currentMediaItem: payload.currentMediaItem ?? undefined,
                currentPlaylistVersion:
                  typeof payload.currentPlaylistVersion === 'number'
                    ? payload.currentPlaylistVersion
                    : undefined,
                availableStorageMb:
                  typeof payload.availableStorageMb === 'number'
                    ? payload.availableStorageMb
                    : undefined,
                usedStorageMb:
                  typeof payload.usedStorageMb === 'number' ? payload.usedStorageMb : undefined,
                androidVersion: payload.androidVersion ?? undefined,
                screenResolution: payload.screenResolution ?? undefined,
                orientation: payload.orientation ?? undefined,
                appVersion: payload.appVersion ?? undefined,
                updatedAt: now,
              })
              .where(eq(devices.id, device.id));

            io.to('admins').emit('device:updated', {
              deviceId: device.id,
              isOnline: true,
              lastHeartbeatAt: now.toISOString(),
              ...payload,
            });
          } catch (err) {
            console.error('Failed handling socket heartbeat:', err);
          }
        }
      );

      // Device sync status handler
      socket.on(
        'device:sync_status',
        async (payload: {
          publishJobId?: string;
          playlistId?: string;
          targetVersion: number;
          status: 'started' | 'downloading' | 'verifying' | 'completed' | 'failed';
          filesTotal?: number;
          filesDownloaded?: number;
          bytesDownloaded?: number;
          errorMessage?: string;
        }) => {
          try {
            await recordDeviceSyncUpdate(device.id, payload);
          } catch (err) {
            console.error('Failed handling socket sync_status:', err);
          }
        }
      );

      // Device command ack handler
      socket.on(
        'device:command_ack',
        async (payload: { commandId: string; status: 'acknowledged' | 'failed'; resultMessage?: string }) => {
          try {
            await db
              .update(deviceCommands)
              .set({
                status: payload.status,
                acknowledgedAt: new Date(),
                resultMessage: payload.resultMessage || null,
                updatedAt: new Date(),
              })
              .where(and(eq(deviceCommands.id, payload.commandId), eq(deviceCommands.deviceId, device.id)));

            io.to('admins').emit('device:command_updated', {
              deviceId: device.id,
              ...payload,
            });
          } catch (err) {
            console.error('Failed handling command ack:', err);
          }
        }
      );

      socket.on('disconnect', async () => {
        // Only mark offline if no other sockets remain in this device's room
        const socketsInRoom = await io.in(`device:${device.id}`).fetchSockets();
        if (socketsInRoom.length === 0) {
          await db
            .update(devices)
            .set({ isOnline: false, updatedAt: new Date() })
            .where(eq(devices.id, device.id));

          io.to('admins').emit('device:updated', {
            deviceId: device.id,
            isOnline: false,
          });
        }
      });
    }
  });

  // Periodic stale heartbeat sweeper
  if (!onNetlify && !sweeperInterval) {
    sweeperInterval = setInterval(async () => {
      try {
        const settingRow = await db
          .select()
          .from(applicationSettings)
          .where(eq(applicationSettings.key, 'kiosk_security'))
          .limit(1);
        const val = (settingRow[0]?.value as Record<string, unknown>) || {};
        const timeoutSec = Number(val.heartbeatTimeoutSec || process.env.HEARTBEAT_TIMEOUT_SEC || 90);
        const cutoff = new Date(Date.now() - timeoutSec * 1000);

        const staleDevices = await db
          .update(devices)
          .set({ isOnline: false, updatedAt: new Date() })
          .where(
            and(
              eq(devices.isOnline, true),
              lt(devices.lastHeartbeatAt, cutoff),
              isNull(devices.deletedAt)
            )
          )
          .returning({ id: devices.id });

        for (const d of staleDevices) {
          io.to('admins').emit('device:updated', {
            deviceId: d.id,
            isOnline: false,
          });
        }
      } catch {
        // Ignore transient sweeper errors when DB is cold/idle
      }
    }, 30000);
    sweeperInterval.unref();
  }

  ioInstance = io;
  return io;
}

export async function recordDeviceSyncUpdate(
  deviceId: string,
  payload: {
    publishJobId?: string;
    playlistId?: string;
    targetVersion: number;
    status: 'started' | 'downloading' | 'verifying' | 'completed' | 'failed';
    filesTotal?: number;
    filesDownloaded?: number;
    bytesDownloaded?: number;
    errorMessage?: string;
  }
) {
  const now = new Date();
  const mappedDeviceStatus =
    payload.status === 'completed'
      ? 'synced'
      : payload.status === 'failed'
        ? 'error'
        : 'syncing';

  await db
    .update(devices)
    .set({
      syncStatus: mappedDeviceStatus,
      lastSyncError: payload.status === 'failed' ? payload.errorMessage || 'Sync failed' : null,
      lastSyncedAt: payload.status === 'completed' ? now : undefined,
      currentPlaylistVersion:
        payload.status === 'completed' ? payload.targetVersion : undefined,
      updatedAt: now,
    })
    .where(eq(devices.id, deviceId));

  if (payload.publishJobId) {
    const existingLogs = await db
      .select()
      .from(deviceSyncLogs)
      .where(
        and(
          eq(deviceSyncLogs.deviceId, deviceId),
          eq(deviceSyncLogs.publishJobId, payload.publishJobId)
        )
      )
      .limit(1);

    if (existingLogs[0]) {
      await db
        .update(deviceSyncLogs)
        .set({
          status: payload.status,
          filesTotal: payload.filesTotal ?? existingLogs[0].filesTotal,
          filesDownloaded: payload.filesDownloaded ?? existingLogs[0].filesDownloaded,
          bytesDownloaded: payload.bytesDownloaded ?? existingLogs[0].bytesDownloaded,
          errorMessage: payload.errorMessage ?? null,
          completedAt:
            payload.status === 'completed' || payload.status === 'failed' ? now : null,
        })
        .where(eq(deviceSyncLogs.id, existingLogs[0].id));
    }

    // Recompute parent publish_job status
    const allJobLogs = await db
      .select()
      .from(deviceSyncLogs)
      .where(eq(deviceSyncLogs.publishJobId, payload.publishJobId));

    if (allJobLogs.length > 0) {
      const allCompleted = allJobLogs.every((l) => l.status === 'completed');
      const allDone = allJobLogs.every((l) => l.status === 'completed' || l.status === 'failed');
      const anyFailed = allJobLogs.some((l) => l.status === 'failed');

      let jobStatus = 'in_progress';
      if (allCompleted) jobStatus = 'completed';
      else if (allDone && anyFailed) {
        const anySucceeded = allJobLogs.some((l) => l.status === 'completed');
        jobStatus = anySucceeded ? 'partial' : 'failed';
      }

      await db
        .update(publishJobs)
        .set({ status: jobStatus, updatedAt: now })
        .where(eq(publishJobs.id, payload.publishJobId));
    }
  } else {
    await db.insert(deviceSyncLogs).values({
      deviceId,
      playlistId: payload.playlistId ?? null,
      targetVersion: payload.targetVersion,
      status: payload.status,
      filesTotal: payload.filesTotal ?? 0,
      filesDownloaded: payload.filesDownloaded ?? 0,
      bytesDownloaded: payload.bytesDownloaded ?? 0,
      errorMessage: payload.errorMessage ?? null,
      completedAt:
        payload.status === 'completed' || payload.status === 'failed' ? now : null,
    });
  }

  ioInstance?.to('admins').emit('device:updated', {
    deviceId,
    syncStatus: mappedDeviceStatus,
    lastSyncedAt: payload.status === 'completed' ? now.toISOString() : undefined,
    lastSyncError: payload.errorMessage ?? null,
  });

  if (payload.publishJobId) {
    ioInstance?.to('admins').emit('publish:progress', {
      publishJobId: payload.publishJobId,
      deviceId,
      ...payload,
    });
  }
}

export function notifyDevicePublish(
  deviceIds: string[],
  payload: { publishJobId: string; playlistId: string; playlistVersion: number }
) {
  if (!ioInstance) return;
  for (const deviceId of deviceIds) {
    ioInstance.to(`device:${deviceId}`).emit('playlist:publish', {
      ...payload,
      timestamp: new Date().toISOString(),
    });
  }
}

export async function dispatchDeviceCommand(params: {
  deviceId: string;
  commandType: string;
  payload?: Record<string, unknown>;
  issuedBy: string;
}) {
  const inserted = await db
    .insert(deviceCommands)
    .values({
      deviceId: params.deviceId,
      commandType: params.commandType,
      payload: params.payload ?? {},
      status: 'queued',
      issuedBy: params.issuedBy,
    })
    .returning();

  const cmd = inserted[0];

  if (ioInstance) {
    const sockets = await ioInstance.in(`device:${params.deviceId}`).fetchSockets();
    if (sockets.length > 0) {
      ioInstance.to(`device:${params.deviceId}`).emit('device:command', {
        commandId: cmd.id,
        commandType: cmd.commandType,
        payload: cmd.payload ?? {},
        issuedAt: cmd.createdAt.toISOString(),
      });
      await db
        .update(deviceCommands)
        .set({ status: 'delivered', deliveredAt: new Date(), updatedAt: new Date() })
        .where(eq(deviceCommands.id, cmd.id));
    }
  }

  return cmd;
}

export function notifyDeviceTokenRevoked(deviceId: string, reason = 'Token revoked by administrator') {
  if (!ioInstance) return;
  ioInstance.to(`device:${deviceId}`).emit('device:token_revoked', { reason });
  ioInstance.in(`device:${deviceId}`).disconnectSockets(true);
}

export function broadcastAdminEvent(event: string, data: Record<string, unknown>) {
  ioInstance?.to('admins').emit(event, data);
}
