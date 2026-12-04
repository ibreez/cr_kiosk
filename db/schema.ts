import { relations } from 'drizzle-orm/_relations';
import {
  bigint,
  boolean,
  index,
  integer,
  jsonb,
  pgTable,
  text,
  timestamp,
  uuid,
} from 'drizzle-orm/pg-core';

// 1. roles
export const roles = pgTable('roles', {
  id: uuid('id').defaultRandom().primaryKey(),
  name: text('name').notNull().unique(), // 'super_admin' | 'manager' | 'editor' | 'viewer'
  description: text('description'),
  permissions: jsonb('permissions').$type<string[]>().notNull().default([]),
  createdAt: timestamp('created_at', { withTimezone: true }).defaultNow().notNull(),
  updatedAt: timestamp('updated_at', { withTimezone: true }).defaultNow().notNull(),
});

// 2. outlets
export const outlets = pgTable(
  'outlets',
  {
    id: uuid('id').defaultRandom().primaryKey(),
    name: text('name').notNull(),
    code: text('code').notNull().unique(),
    timezone: text('timezone').notNull().default('Asia/Male'),
    address: text('address'),
    createdAt: timestamp('created_at', { withTimezone: true }).defaultNow().notNull(),
    updatedAt: timestamp('updated_at', { withTimezone: true }).defaultNow().notNull(),
    deletedAt: timestamp('deleted_at', { withTimezone: true }),
  },
  (table) => [index('idx_outlets_deleted_at').on(table.deletedAt)]
);

// 3. users
export const users = pgTable(
  'users',
  {
    id: uuid('id').defaultRandom().primaryKey(),
    uid: text('uid').notNull().unique(), // Firebase Auth UID
    email: text('email').notNull(),
    displayName: text('display_name'),
    roleId: uuid('role_id')
      .references(() => roles.id)
      .notNull(),
    outletId: uuid('outlet_id').references(() => outlets.id),
    isActive: boolean('is_active').notNull().default(true),
    lastLoginAt: timestamp('last_login_at', { withTimezone: true }),
    createdAt: timestamp('created_at', { withTimezone: true }).defaultNow().notNull(),
    updatedAt: timestamp('updated_at', { withTimezone: true }).defaultNow().notNull(),
  },
  (table) => [
    index('idx_users_uid').on(table.uid),
    index('idx_users_email').on(table.email),
    index('idx_users_role_id').on(table.roleId),
  ]
);

// 4. playlists
export const playlists = pgTable(
  'playlists',
  {
    id: uuid('id').defaultRandom().primaryKey(),
    name: text('name').notNull(),
    description: text('description'),
    outletId: uuid('outlet_id').references(() => outlets.id),
    currentVersion: integer('current_version').notNull().default(1),
    defaultImageDurationSec: integer('default_image_duration_sec').notNull().default(10),
    transitionType: text('transition_type').notNull().default('fade'), // 'fade' | 'none'
    isActive: boolean('is_active').notNull().default(true),
    createdBy: uuid('created_by').references(() => users.id),
    createdAt: timestamp('created_at', { withTimezone: true }).defaultNow().notNull(),
    updatedAt: timestamp('updated_at', { withTimezone: true }).defaultNow().notNull(),
    deletedAt: timestamp('deleted_at', { withTimezone: true }),
  },
  (table) => [
    index('idx_playlists_outlet_id').on(table.outletId),
    index('idx_playlists_deleted_at').on(table.deletedAt),
  ]
);

// 5. media
export const media = pgTable(
  'media',
  {
    id: uuid('id').defaultRandom().primaryKey(),
    title: text('title').notNull(),
    originalFilename: text('original_filename').notNull(),
    mimeType: text('mime_type').notNull(),
    mediaType: text('media_type').notNull(), // 'image' | 'video'
    category: text('category').notNull().default('Promotions'),
    storageProvider: text('storage_provider').notNull().default('local'), // 'local' | 'r2' | 's3'
    storageKey: text('storage_key').notNull(),
    thumbnailKey: text('thumbnail_key'),
    fileSizeBytes: bigint('file_size_bytes', { mode: 'number' }).notNull(),
    width: integer('width'),
    height: integer('height'),
    durationSec: integer('duration_sec'),
    checksumSha256: text('checksum_sha256').notNull(),
    uploadedBy: uuid('uploaded_by').references(() => users.id),
    createdAt: timestamp('created_at', { withTimezone: true }).defaultNow().notNull(),
    updatedAt: timestamp('updated_at', { withTimezone: true }).defaultNow().notNull(),
    deletedAt: timestamp('deleted_at', { withTimezone: true }),
  },
  (table) => [
    index('idx_media_type').on(table.mediaType),
    index('idx_media_category').on(table.category),
    index('idx_media_deleted_at').on(table.deletedAt),
  ]
);

// 6. playlist_items
export const playlistItems = pgTable(
  'playlist_items',
  {
    id: uuid('id').defaultRandom().primaryKey(),
    playlistId: uuid('playlist_id')
      .references(() => playlists.id, { onDelete: 'cascade' })
      .notNull(),
    mediaId: uuid('media_id')
      .references(() => media.id)
      .notNull(),
    sortOrder: integer('sort_order').notNull(),
    durationSec: integer('duration_sec'), // custom duration for images; null for video play-to-completion
    playToCompletion: boolean('play_to_completion').notNull().default(true),
    transitionType: text('transition_type'), // optional override 'fade' | 'none'
    createdAt: timestamp('created_at', { withTimezone: true }).defaultNow().notNull(),
    updatedAt: timestamp('updated_at', { withTimezone: true }).defaultNow().notNull(),
  },
  (table) => [
    index('idx_playlist_items_playlist_id').on(table.playlistId),
    index('idx_playlist_items_media_id').on(table.mediaId),
    index('idx_playlist_items_sort').on(table.playlistId, table.sortOrder),
  ]
);

// 7. devices
export const devices = pgTable(
  'devices',
  {
    id: uuid('id').defaultRandom().primaryKey(),
    deviceCode: text('device_code').notNull().unique(),
    pairingCode: text('pairing_code'),
    pairingExpiresAt: timestamp('pairing_expires_at', { withTimezone: true }),
    pairingStatus: text('pairing_status').notNull().default('pending'), // 'pending' | 'approved' | 'revoked'
    name: text('name').notNull(),
    outletId: uuid('outlet_id').references(() => outlets.id),
    assignedPlaylistId: uuid('assigned_playlist_id').references(() => playlists.id),
    emergencyPlaylistId: uuid('emergency_playlist_id').references(() => playlists.id),
    emergencyExpiresAt: timestamp('emergency_expires_at', { withTimezone: true }),
    androidVersion: text('android_version'),
    screenResolution: text('screen_resolution'),
    orientation: text('orientation').notNull().default('landscape'),
    appVersion: text('app_version'),
    availableStorageMb: integer('available_storage_mb'),
    usedStorageMb: integer('used_storage_mb'),
    currentPlaylistVersion: integer('current_playlist_version').notNull().default(0),
    currentMediaItem: text('current_media_item'),
    syncStatus: text('sync_status').notNull().default('idle'), // 'idle' | 'syncing' | 'synced' | 'error'
    lastSyncError: text('last_sync_error'),
    lastHeartbeatAt: timestamp('last_heartbeat_at', { withTimezone: true }),
    lastSyncedAt: timestamp('last_synced_at', { withTimezone: true }),
    isOnline: boolean('is_online').notNull().default(false),
    createdAt: timestamp('created_at', { withTimezone: true }).defaultNow().notNull(),
    updatedAt: timestamp('updated_at', { withTimezone: true }).defaultNow().notNull(),
    deletedAt: timestamp('deleted_at', { withTimezone: true }),
  },
  (table) => [
    index('idx_devices_outlet_id').on(table.outletId),
    index('idx_devices_pairing_status').on(table.pairingStatus),
    index('idx_devices_is_online').on(table.isOnline),
    index('idx_devices_deleted_at').on(table.deletedAt),
  ]
);

// 8. device_tokens
export const deviceTokens = pgTable(
  'device_tokens',
  {
    id: uuid('id').defaultRandom().primaryKey(),
    deviceId: uuid('device_id')
      .references(() => devices.id, { onDelete: 'cascade' })
      .notNull(),
    tokenHash: text('token_hash').notNull().unique(),
    tokenPrefix: text('token_prefix').notNull(),
    isRevoked: boolean('is_revoked').notNull().default(false),
    revokedAt: timestamp('revoked_at', { withTimezone: true }),
    lastUsedAt: timestamp('last_used_at', { withTimezone: true }),
    expiresAt: timestamp('expires_at', { withTimezone: true }),
    createdAt: timestamp('created_at', { withTimezone: true }).defaultNow().notNull(),
  },
  (table) => [
    index('idx_device_tokens_device_id').on(table.deviceId),
    index('idx_device_tokens_hash').on(table.tokenHash),
  ]
);

// 9. schedules
export const schedules = pgTable(
  'schedules',
  {
    id: uuid('id').defaultRandom().primaryKey(),
    name: text('name').notNull(),
    outletId: uuid('outlet_id')
      .references(() => outlets.id)
      .notNull(),
    playlistId: uuid('playlist_id')
      .references(() => playlists.id)
      .notNull(),
    deviceId: uuid('device_id').references(() => devices.id),
    startDate: text('start_date').notNull(), // YYYY-MM-DD
    endDate: text('end_date'), // nullable YYYY-MM-DD
    startTime: text('start_time').notNull(), // HH:mm
    endTime: text('end_time').notNull(), // HH:mm
    daysOfWeek: jsonb('days_of_week').$type<number[]>().notNull().default([0, 1, 2, 3, 4, 5, 6]),
    priority: integer('priority').notNull().default(10),
    isActive: boolean('is_active').notNull().default(true),
    timezone: text('timezone').notNull().default('Asia/Male'),
    createdBy: uuid('created_by').references(() => users.id),
    createdAt: timestamp('created_at', { withTimezone: true }).defaultNow().notNull(),
    updatedAt: timestamp('updated_at', { withTimezone: true }).defaultNow().notNull(),
    deletedAt: timestamp('deleted_at', { withTimezone: true }),
  },
  (table) => [
    index('idx_schedules_outlet_id').on(table.outletId),
    index('idx_schedules_playlist_id').on(table.playlistId),
    index('idx_schedules_device_id').on(table.deviceId),
    index('idx_schedules_active').on(table.isActive, table.deletedAt),
  ]
);

// 10. publish_jobs
export const publishJobs = pgTable(
  'publish_jobs',
  {
    id: uuid('id').defaultRandom().primaryKey(),
    playlistId: uuid('playlist_id')
      .references(() => playlists.id)
      .notNull(),
    playlistVersion: integer('playlist_version').notNull(),
    outletId: uuid('outlet_id').references(() => outlets.id),
    targetDeviceIds: jsonb('target_device_ids').$type<string[]>().notNull().default([]),
    status: text('status').notNull().default('pending'), // 'pending' | 'in_progress' | 'completed' | 'partial' | 'failed'
    notes: text('notes'),
    publishedBy: uuid('published_by').references(() => users.id),
    createdAt: timestamp('created_at', { withTimezone: true }).defaultNow().notNull(),
    updatedAt: timestamp('updated_at', { withTimezone: true }).defaultNow().notNull(),
  },
  (table) => [
    index('idx_publish_jobs_playlist_id').on(table.playlistId),
    index('idx_publish_jobs_created_at').on(table.createdAt),
  ]
);

// 11. device_sync_logs
export const deviceSyncLogs = pgTable(
  'device_sync_logs',
  {
    id: uuid('id').defaultRandom().primaryKey(),
    deviceId: uuid('device_id')
      .references(() => devices.id, { onDelete: 'cascade' })
      .notNull(),
    publishJobId: uuid('publish_job_id').references(() => publishJobs.id),
    playlistId: uuid('playlist_id').references(() => playlists.id),
    targetVersion: integer('target_version').notNull(),
    status: text('status').notNull().default('started'), // 'started' | 'downloading' | 'verifying' | 'completed' | 'failed'
    filesTotal: integer('files_total').notNull().default(0),
    filesDownloaded: integer('files_downloaded').notNull().default(0),
    bytesDownloaded: bigint('bytes_downloaded', { mode: 'number' }).notNull().default(0),
    errorMessage: text('error_message'),
    startedAt: timestamp('started_at', { withTimezone: true }).defaultNow().notNull(),
    completedAt: timestamp('completed_at', { withTimezone: true }),
  },
  (table) => [
    index('idx_device_sync_logs_device_id').on(table.deviceId),
    index('idx_device_sync_logs_job_id').on(table.publishJobId),
  ]
);

// 12. device_commands
export const deviceCommands = pgTable(
  'device_commands',
  {
    id: uuid('id').defaultRandom().primaryKey(),
    deviceId: uuid('device_id')
      .references(() => devices.id, { onDelete: 'cascade' })
      .notNull(),
    commandType: text('command_type').notNull(), // 'sync' | 'restart_playback' | 'clear_cache' | 'reboot_app' | 'test_command' | 'emergency_promo' | 'clear_emergency' | 'change_playlist'
    payload: jsonb('payload').$type<Record<string, unknown>>(),
    status: text('status').notNull().default('queued'), // 'queued' | 'delivered' | 'acknowledged' | 'failed'
    issuedBy: uuid('issued_by').references(() => users.id),
    deliveredAt: timestamp('delivered_at', { withTimezone: true }),
    acknowledgedAt: timestamp('acknowledged_at', { withTimezone: true }),
    resultMessage: text('result_message'),
    createdAt: timestamp('created_at', { withTimezone: true }).defaultNow().notNull(),
    updatedAt: timestamp('updated_at', { withTimezone: true }).defaultNow().notNull(),
  },
  (table) => [
    index('idx_device_commands_device_status').on(table.deviceId, table.status),
  ]
);

// 13. activity_logs
export const activityLogs = pgTable(
  'activity_logs',
  {
    id: uuid('id').defaultRandom().primaryKey(),
    actorUserId: uuid('actor_user_id').references(() => users.id),
    actorEmail: text('actor_email'),
    deviceId: uuid('device_id').references(() => devices.id),
    action: text('action').notNull(),
    entityType: text('entity_type').notNull(),
    entityId: text('entity_id'),
    details: jsonb('details').$type<Record<string, unknown>>(),
    ipAddress: text('ip_address'),
    createdAt: timestamp('created_at', { withTimezone: true }).defaultNow().notNull(),
  },
  (table) => [
    index('idx_activity_logs_created_at').on(table.createdAt),
    index('idx_activity_logs_entity').on(table.entityType, table.entityId),
  ]
);

// 14. application_settings
export const applicationSettings = pgTable('application_settings', {
  id: uuid('id').defaultRandom().primaryKey(),
  key: text('key').notNull().unique(),
  value: jsonb('value').$type<Record<string, unknown> | string | number | boolean>().notNull(),
  description: text('description'),
  updatedBy: uuid('updated_by').references(() => users.id),
  createdAt: timestamp('created_at', { withTimezone: true }).defaultNow().notNull(),
  updatedAt: timestamp('updated_at', { withTimezone: true }).defaultNow().notNull(),
});

// Relations
export const rolesRelations = relations(roles, ({ many }) => ({
  users: many(users),
}));

export const outletsRelations = relations(outlets, ({ many }) => ({
  users: many(users),
  devices: many(devices),
  playlists: many(playlists),
  schedules: many(schedules),
}));

export const usersRelations = relations(users, ({ one }) => ({
  role: one(roles, { fields: [users.roleId], references: [roles.id] }),
  outlet: one(outlets, { fields: [users.outletId], references: [outlets.id] }),
}));

export const playlistsRelations = relations(playlists, ({ one, many }) => ({
  outlet: one(outlets, { fields: [playlists.outletId], references: [outlets.id] }),
  items: many(playlistItems),
  schedules: many(schedules),
}));

export const playlistItemsRelations = relations(playlistItems, ({ one }) => ({
  playlist: one(playlists, { fields: [playlistItems.playlistId], references: [playlists.id] }),
  media: one(media, { fields: [playlistItems.mediaId], references: [media.id] }),
}));

export const devicesRelations = relations(devices, ({ one, many }) => ({
  outlet: one(outlets, { fields: [devices.outletId], references: [outlets.id] }),
  assignedPlaylist: one(playlists, {
    fields: [devices.assignedPlaylistId],
    references: [playlists.id],
  }),
  tokens: many(deviceTokens),
  syncLogs: many(deviceSyncLogs),
  commands: many(deviceCommands),
}));
