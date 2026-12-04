CREATE TABLE "activity_logs" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid(),
	"actor_user_id" uuid,
	"actor_email" text,
	"device_id" uuid,
	"action" text NOT NULL,
	"entity_type" text NOT NULL,
	"entity_id" text,
	"details" jsonb,
	"ip_address" text,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "application_settings" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid(),
	"key" text NOT NULL UNIQUE,
	"value" jsonb NOT NULL,
	"description" text,
	"updated_by" uuid,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "device_commands" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid(),
	"device_id" uuid NOT NULL,
	"command_type" text NOT NULL,
	"payload" jsonb,
	"status" text DEFAULT 'queued' NOT NULL,
	"issued_by" uuid,
	"delivered_at" timestamp with time zone,
	"acknowledged_at" timestamp with time zone,
	"result_message" text,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "device_sync_logs" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid(),
	"device_id" uuid NOT NULL,
	"publish_job_id" uuid,
	"playlist_id" uuid,
	"target_version" integer NOT NULL,
	"status" text DEFAULT 'started' NOT NULL,
	"files_total" integer DEFAULT 0 NOT NULL,
	"files_downloaded" integer DEFAULT 0 NOT NULL,
	"bytes_downloaded" bigint DEFAULT 0 NOT NULL,
	"error_message" text,
	"started_at" timestamp with time zone DEFAULT now() NOT NULL,
	"completed_at" timestamp with time zone
);
--> statement-breakpoint
CREATE TABLE "device_tokens" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid(),
	"device_id" uuid NOT NULL,
	"token_hash" text NOT NULL UNIQUE,
	"token_prefix" text NOT NULL,
	"is_revoked" boolean DEFAULT false NOT NULL,
	"revoked_at" timestamp with time zone,
	"last_used_at" timestamp with time zone,
	"expires_at" timestamp with time zone,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "devices" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid(),
	"device_code" text NOT NULL UNIQUE,
	"pairing_code" text,
	"pairing_expires_at" timestamp with time zone,
	"pairing_status" text DEFAULT 'pending' NOT NULL,
	"name" text NOT NULL,
	"outlet_id" uuid,
	"assigned_playlist_id" uuid,
	"emergency_playlist_id" uuid,
	"emergency_expires_at" timestamp with time zone,
	"android_version" text,
	"screen_resolution" text,
	"orientation" text DEFAULT 'landscape' NOT NULL,
	"app_version" text,
	"available_storage_mb" integer,
	"used_storage_mb" integer,
	"current_playlist_version" integer DEFAULT 0 NOT NULL,
	"current_media_item" text,
	"sync_status" text DEFAULT 'idle' NOT NULL,
	"last_sync_error" text,
	"last_heartbeat_at" timestamp with time zone,
	"last_synced_at" timestamp with time zone,
	"is_online" boolean DEFAULT false NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	"deleted_at" timestamp with time zone
);
--> statement-breakpoint
CREATE TABLE "media" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid(),
	"title" text NOT NULL,
	"original_filename" text NOT NULL,
	"mime_type" text NOT NULL,
	"media_type" text NOT NULL,
	"category" text DEFAULT 'Promotions' NOT NULL,
	"storage_provider" text DEFAULT 'local' NOT NULL,
	"storage_key" text NOT NULL,
	"thumbnail_key" text,
	"file_size_bytes" bigint NOT NULL,
	"width" integer,
	"height" integer,
	"duration_sec" integer,
	"checksum_sha256" text NOT NULL,
	"uploaded_by" uuid,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	"deleted_at" timestamp with time zone
);
--> statement-breakpoint
CREATE TABLE "outlets" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid(),
	"name" text NOT NULL,
	"code" text NOT NULL UNIQUE,
	"timezone" text DEFAULT 'Asia/Male' NOT NULL,
	"address" text,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	"deleted_at" timestamp with time zone
);
--> statement-breakpoint
CREATE TABLE "playlist_items" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid(),
	"playlist_id" uuid NOT NULL,
	"media_id" uuid NOT NULL,
	"sort_order" integer NOT NULL,
	"duration_sec" integer,
	"play_to_completion" boolean DEFAULT true NOT NULL,
	"transition_type" text,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "playlists" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid(),
	"name" text NOT NULL,
	"description" text,
	"outlet_id" uuid,
	"current_version" integer DEFAULT 1 NOT NULL,
	"default_image_duration_sec" integer DEFAULT 10 NOT NULL,
	"transition_type" text DEFAULT 'fade' NOT NULL,
	"is_active" boolean DEFAULT true NOT NULL,
	"created_by" uuid,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	"deleted_at" timestamp with time zone
);
--> statement-breakpoint
CREATE TABLE "publish_jobs" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid(),
	"playlist_id" uuid NOT NULL,
	"playlist_version" integer NOT NULL,
	"outlet_id" uuid,
	"target_device_ids" jsonb DEFAULT '[]' NOT NULL,
	"status" text DEFAULT 'pending' NOT NULL,
	"notes" text,
	"published_by" uuid,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "roles" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid(),
	"name" text NOT NULL UNIQUE,
	"description" text,
	"permissions" jsonb DEFAULT '[]' NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "schedules" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid(),
	"name" text NOT NULL,
	"outlet_id" uuid NOT NULL,
	"playlist_id" uuid NOT NULL,
	"device_id" uuid,
	"start_date" text NOT NULL,
	"end_date" text,
	"start_time" text NOT NULL,
	"end_time" text NOT NULL,
	"days_of_week" jsonb DEFAULT '[0,1,2,3,4,5,6]' NOT NULL,
	"priority" integer DEFAULT 10 NOT NULL,
	"is_active" boolean DEFAULT true NOT NULL,
	"timezone" text DEFAULT 'Asia/Male' NOT NULL,
	"created_by" uuid,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	"deleted_at" timestamp with time zone
);
--> statement-breakpoint
CREATE TABLE "users" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid(),
	"uid" text NOT NULL UNIQUE,
	"email" text NOT NULL,
	"display_name" text,
	"role_id" uuid NOT NULL,
	"outlet_id" uuid,
	"is_active" boolean DEFAULT true NOT NULL,
	"last_login_at" timestamp with time zone,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE INDEX "idx_activity_logs_created_at" ON "activity_logs" ("created_at");--> statement-breakpoint
CREATE INDEX "idx_activity_logs_entity" ON "activity_logs" ("entity_type","entity_id");--> statement-breakpoint
CREATE INDEX "idx_device_commands_device_status" ON "device_commands" ("device_id","status");--> statement-breakpoint
CREATE INDEX "idx_device_sync_logs_device_id" ON "device_sync_logs" ("device_id");--> statement-breakpoint
CREATE INDEX "idx_device_sync_logs_job_id" ON "device_sync_logs" ("publish_job_id");--> statement-breakpoint
CREATE INDEX "idx_device_tokens_device_id" ON "device_tokens" ("device_id");--> statement-breakpoint
CREATE INDEX "idx_device_tokens_hash" ON "device_tokens" ("token_hash");--> statement-breakpoint
CREATE INDEX "idx_devices_outlet_id" ON "devices" ("outlet_id");--> statement-breakpoint
CREATE INDEX "idx_devices_pairing_status" ON "devices" ("pairing_status");--> statement-breakpoint
CREATE INDEX "idx_devices_is_online" ON "devices" ("is_online");--> statement-breakpoint
CREATE INDEX "idx_devices_deleted_at" ON "devices" ("deleted_at");--> statement-breakpoint
CREATE INDEX "idx_media_type" ON "media" ("media_type");--> statement-breakpoint
CREATE INDEX "idx_media_category" ON "media" ("category");--> statement-breakpoint
CREATE INDEX "idx_media_deleted_at" ON "media" ("deleted_at");--> statement-breakpoint
CREATE INDEX "idx_outlets_deleted_at" ON "outlets" ("deleted_at");--> statement-breakpoint
CREATE INDEX "idx_playlist_items_playlist_id" ON "playlist_items" ("playlist_id");--> statement-breakpoint
CREATE INDEX "idx_playlist_items_media_id" ON "playlist_items" ("media_id");--> statement-breakpoint
CREATE INDEX "idx_playlist_items_sort" ON "playlist_items" ("playlist_id","sort_order");--> statement-breakpoint
CREATE INDEX "idx_playlists_outlet_id" ON "playlists" ("outlet_id");--> statement-breakpoint
CREATE INDEX "idx_playlists_deleted_at" ON "playlists" ("deleted_at");--> statement-breakpoint
CREATE INDEX "idx_publish_jobs_playlist_id" ON "publish_jobs" ("playlist_id");--> statement-breakpoint
CREATE INDEX "idx_publish_jobs_created_at" ON "publish_jobs" ("created_at");--> statement-breakpoint
CREATE INDEX "idx_schedules_outlet_id" ON "schedules" ("outlet_id");--> statement-breakpoint
CREATE INDEX "idx_schedules_playlist_id" ON "schedules" ("playlist_id");--> statement-breakpoint
CREATE INDEX "idx_schedules_device_id" ON "schedules" ("device_id");--> statement-breakpoint
CREATE INDEX "idx_schedules_active" ON "schedules" ("is_active","deleted_at");--> statement-breakpoint
CREATE INDEX "idx_users_uid" ON "users" ("uid");--> statement-breakpoint
CREATE INDEX "idx_users_email" ON "users" ("email");--> statement-breakpoint
CREATE INDEX "idx_users_role_id" ON "users" ("role_id");--> statement-breakpoint
ALTER TABLE "activity_logs" ADD CONSTRAINT "activity_logs_actor_user_id_users_id_fkey" FOREIGN KEY ("actor_user_id") REFERENCES "users"("id");--> statement-breakpoint
ALTER TABLE "activity_logs" ADD CONSTRAINT "activity_logs_device_id_devices_id_fkey" FOREIGN KEY ("device_id") REFERENCES "devices"("id");--> statement-breakpoint
ALTER TABLE "application_settings" ADD CONSTRAINT "application_settings_updated_by_users_id_fkey" FOREIGN KEY ("updated_by") REFERENCES "users"("id");--> statement-breakpoint
ALTER TABLE "device_commands" ADD CONSTRAINT "device_commands_device_id_devices_id_fkey" FOREIGN KEY ("device_id") REFERENCES "devices"("id") ON DELETE CASCADE;--> statement-breakpoint
ALTER TABLE "device_commands" ADD CONSTRAINT "device_commands_issued_by_users_id_fkey" FOREIGN KEY ("issued_by") REFERENCES "users"("id");--> statement-breakpoint
ALTER TABLE "device_sync_logs" ADD CONSTRAINT "device_sync_logs_device_id_devices_id_fkey" FOREIGN KEY ("device_id") REFERENCES "devices"("id") ON DELETE CASCADE;--> statement-breakpoint
ALTER TABLE "device_sync_logs" ADD CONSTRAINT "device_sync_logs_publish_job_id_publish_jobs_id_fkey" FOREIGN KEY ("publish_job_id") REFERENCES "publish_jobs"("id");--> statement-breakpoint
ALTER TABLE "device_sync_logs" ADD CONSTRAINT "device_sync_logs_playlist_id_playlists_id_fkey" FOREIGN KEY ("playlist_id") REFERENCES "playlists"("id");--> statement-breakpoint
ALTER TABLE "device_tokens" ADD CONSTRAINT "device_tokens_device_id_devices_id_fkey" FOREIGN KEY ("device_id") REFERENCES "devices"("id") ON DELETE CASCADE;--> statement-breakpoint
ALTER TABLE "devices" ADD CONSTRAINT "devices_outlet_id_outlets_id_fkey" FOREIGN KEY ("outlet_id") REFERENCES "outlets"("id");--> statement-breakpoint
ALTER TABLE "devices" ADD CONSTRAINT "devices_assigned_playlist_id_playlists_id_fkey" FOREIGN KEY ("assigned_playlist_id") REFERENCES "playlists"("id");--> statement-breakpoint
ALTER TABLE "devices" ADD CONSTRAINT "devices_emergency_playlist_id_playlists_id_fkey" FOREIGN KEY ("emergency_playlist_id") REFERENCES "playlists"("id");--> statement-breakpoint
ALTER TABLE "media" ADD CONSTRAINT "media_uploaded_by_users_id_fkey" FOREIGN KEY ("uploaded_by") REFERENCES "users"("id");--> statement-breakpoint
ALTER TABLE "playlist_items" ADD CONSTRAINT "playlist_items_playlist_id_playlists_id_fkey" FOREIGN KEY ("playlist_id") REFERENCES "playlists"("id") ON DELETE CASCADE;--> statement-breakpoint
ALTER TABLE "playlist_items" ADD CONSTRAINT "playlist_items_media_id_media_id_fkey" FOREIGN KEY ("media_id") REFERENCES "media"("id");--> statement-breakpoint
ALTER TABLE "playlists" ADD CONSTRAINT "playlists_outlet_id_outlets_id_fkey" FOREIGN KEY ("outlet_id") REFERENCES "outlets"("id");--> statement-breakpoint
ALTER TABLE "playlists" ADD CONSTRAINT "playlists_created_by_users_id_fkey" FOREIGN KEY ("created_by") REFERENCES "users"("id");--> statement-breakpoint
ALTER TABLE "publish_jobs" ADD CONSTRAINT "publish_jobs_playlist_id_playlists_id_fkey" FOREIGN KEY ("playlist_id") REFERENCES "playlists"("id");--> statement-breakpoint
ALTER TABLE "publish_jobs" ADD CONSTRAINT "publish_jobs_outlet_id_outlets_id_fkey" FOREIGN KEY ("outlet_id") REFERENCES "outlets"("id");--> statement-breakpoint
ALTER TABLE "publish_jobs" ADD CONSTRAINT "publish_jobs_published_by_users_id_fkey" FOREIGN KEY ("published_by") REFERENCES "users"("id");--> statement-breakpoint
ALTER TABLE "schedules" ADD CONSTRAINT "schedules_outlet_id_outlets_id_fkey" FOREIGN KEY ("outlet_id") REFERENCES "outlets"("id");--> statement-breakpoint
ALTER TABLE "schedules" ADD CONSTRAINT "schedules_playlist_id_playlists_id_fkey" FOREIGN KEY ("playlist_id") REFERENCES "playlists"("id");--> statement-breakpoint
ALTER TABLE "schedules" ADD CONSTRAINT "schedules_device_id_devices_id_fkey" FOREIGN KEY ("device_id") REFERENCES "devices"("id");--> statement-breakpoint
ALTER TABLE "schedules" ADD CONSTRAINT "schedules_created_by_users_id_fkey" FOREIGN KEY ("created_by") REFERENCES "users"("id");--> statement-breakpoint
ALTER TABLE "users" ADD CONSTRAINT "users_role_id_roles_id_fkey" FOREIGN KEY ("role_id") REFERENCES "roles"("id");--> statement-breakpoint
ALTER TABLE "users" ADD CONSTRAINT "users_outlet_id_outlets_id_fkey" FOREIGN KEY ("outlet_id") REFERENCES "outlets"("id");