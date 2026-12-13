import type { SlideTransitionType } from '../lib/transitions';

export type AdminSection =
  | 'overview'
  | 'media'
  | 'playlists'
  | 'scheduling'
  | 'devices'
  | 'publishing'
  | 'settings';

export interface Outlet {
  id: string;
  name: string;
  code: string;
  timezone: string;
  address: string | null;
}

export interface AuthUser {
  id: string;
  uid: string;
  email: string;
  displayName: string | null;
  roleId: string;
  roleName: string;
  permissions: string[];
  outletId: string | null;
}

export interface MediaAsset {
  id: string;
  title: string;
  originalFilename: string;
  mimeType: string;
  mediaType: 'image' | 'video';
  category: string;
  storageProvider: string;
  fileSizeBytes: number;
  width: number | null;
  height: number | null;
  durationSec: number | null;
  checksumSha256: string;
  createdAt: string;
  updatedAt: string;
  previewUrl: string;
  thumbnailUrl: string | null;
}

export interface PlaylistItemRecord {
  id: string;
  playlistId: string;
  mediaId: string;
  sortOrder: number;
  durationSec: number | null;
  playToCompletion: boolean;
  transitionType: SlideTransitionType | null;
  media: MediaAsset;
}

export interface PlaylistRecord {
  id: string;
  name: string;
  description: string | null;
  outletId: string | null;
  outletName?: string | null;
  currentVersion: number;
  defaultImageDurationSec: number;
  transitionType: SlideTransitionType;
  isActive: boolean;
  itemCount: number;
  totalDurationSec: number;
  items: PlaylistItemRecord[];
  updatedAt: string;
}

export interface ScheduleRecord {
  id: string;
  name: string;
  outletId: string;
  outletName?: string;
  playlistId: string;
  playlistName?: string;
  deviceId: string | null;
  deviceName?: string;
  startDate: string;
  endDate: string | null;
  startTime: string;
  endTime: string;
  daysOfWeek: number[];
  priority: number;
  isActive: boolean;
  timezone: string;
  updatedAt: string;
}

export interface DeviceInfo {
  id: string;
  deviceCode: string;
  pairingCode: string | null;
  pairingExpiresAt: string | null;
  pairingStatus: 'pending' | 'approved' | 'revoked';
  name: string;
  outletId: string | null;
  outletName: string | null;
  assignedPlaylistId: string | null;
  assignedPlaylistName: string | null;
  emergencyPlaylistId: string | null;
  emergencyExpiresAt: string | null;
  androidVersion: string | null;
  screenResolution: string | null;
  orientation: 'landscape' | 'portrait';
  appVersion: string | null;
  availableStorageMb: number | null;
  usedStorageMb: number | null;
  currentPlaylistVersion: number;
  currentMediaItem: string | null;
  syncStatus: 'idle' | 'syncing' | 'synced' | 'error';
  lastSyncError: string | null;
  lastHeartbeatAt: string | null;
  lastSyncedAt: string | null;
  isOnline: boolean;
  tokenPrefix: string | null;
  createdAt: string;
}

export interface PublishJobDeviceLog {
  id: string;
  deviceId: string;
  deviceName: string;
  deviceCode: string;
  targetVersion: number;
  status: 'started' | 'downloading' | 'verifying' | 'completed' | 'failed';
  filesTotal: number;
  filesDownloaded: number;
  bytesDownloaded: number;
  errorMessage: string | null;
  startedAt: string;
  completedAt: string | null;
}

export interface PublishJobRecord {
  id: string;
  playlistId: string;
  playlistName: string;
  playlistVersion: number;
  targetDeviceIds: string[];
  status: string;
  notes: string | null;
  createdAt: string;
  deviceLogs: PublishJobDeviceLog[];
}

export interface ActivityLogRecord {
  id: string;
  actorEmail: string | null;
  action: string;
  entityType: string;
  entityId: string | null;
  details: Record<string, unknown> | null;
  createdAt: string;
}

export interface OverviewResponse {
  metrics: {
    totalDevices: number;
    approvedDevices: number;
    onlineDevices: number;
    offlineDevices: number;
    pendingDevices: number;
    totalMedia: number;
    activePlaylists: number;
    activeSchedules: number;
    publishedCampaigns: number;
  };
  devices: Array<{
    id: string;
    deviceCode: string;
    name: string;
    outletName: string | null;
    assignedPlaylistName: string | null;
    pairingStatus: string;
    isOnline: boolean;
    syncStatus: string;
    currentPlaylistVersion: number;
    currentMediaItem: string | null;
    lastHeartbeatAt: string | null;
    lastSyncedAt: string | null;
  }>;
  recentUploads: MediaAsset[];
  recentPublishJobs: PublishJobRecord[];
  recentActivity: ActivityLogRecord[];
  localClock: {
    dateStr: string;
    timeStr: string;
    weekday: number;
    timezone: string;
  };
}
