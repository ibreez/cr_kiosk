# BistroScreen Digital Signage Platform — Deployment, Android Migration & API Reference

## 1. Architecture Overview

- **Admin CMS (Web & Mobile Browser)**: React 19 + TypeScript + Vite + Tailwind CSS + Express + PostgreSQL + Socket.IO.
- **PWA Kiosk Player (`/player`)**: Installable offline-capable Android/Chrome Progressive Web App using Browser Cache API + IndexedDB + SHA-256 checksum verification + local `Asia/Male` schedule resolution.
- **Native Android Kiosk Player (`/android-kiosk`)**: Kotlin + Jetpack Compose + Media3 ExoPlayer + WorkManager + `EncryptedSharedPreferences` + `BOOT_COMPLETED` receiver. (Note: APK compilation requires Android SDK/Gradle in Android Studio or CI; the `/player` PWA runs immediately on Android hardware today while `/android-kiosk` provides the drop-in native APK source.)

---

## 2. Production Deployment & Object Storage (Cloudflare R2 / AWS S3)

1. Set environment variables in production (never commit secrets):
   - `STORAGE_PROVIDER=r2` (or `s3`)
   - `S3_ENDPOINT=https://<account_id>.r2.cloudflarestorage.com`
   - `S3_REGION=auto`
   - `S3_BUCKET=bistroscreen-media`
   - `S3_ACCESS_KEY_ID=...`
   - `S3_SECRET_ACCESS_KEY=...`
   - `MEDIA_SIGNING_SECRET=<64-char random hex>`
   - `DEFAULT_TIMEZONE=Asia/Male`
2. Run database migrations:
   ```bash
   npx drizzle-kit push --config=src/db/drizzle.config.ts
   ```
3. Build & start:
   ```bash
   npm run build
   npm start
   ```
4. Always terminate TLS/HTTPS via reverse proxy (Cloud Run, Nginx, Caddy, or Cloudflare) so Service Workers, Cache API, and Device Bearer Tokens operate strictly over HTTPS.

### Netlify Serverless Deployment Checklist
- **API Routing**: `netlify.toml` routes `/api/*` to `netlify/functions/api.ts` (bundled with `esbuild`). Socket.IO is automatically bypassed in serverless mode in favor of 12–15s HTTP polling and on-read stale-device checks.
- **Required Netlify Environment Variables**:
  - `DATABASE_URL` (publicly reachable PostgreSQL URL, e.g., Neon/Supabase/Cloud SQL public IP with `?sslmode=require`) or `SQL_HOST`, `SQL_USER`, `SQL_PASSWORD`, `SQL_DB_NAME`, `SQL_SSL=true`.
  - `MEDIA_SIGNING_SECRET` (64-char random hex) so signed URLs and device pairing handoffs stay valid across serverless invocations.
  - `STORAGE_PROVIDER=r2` (or `s3`), `S3_ENDPOINT`, `S3_REGION=auto`, `S3_BUCKET`, `S3_ACCESS_KEY_ID`, `S3_SECRET_ACCESS_KEY` (required for persistent media and direct presigned uploads >4 MB; enable `PUT`/`GET` CORS on your bucket for your Netlify domain).
- **Firebase Console**: Add your `*.netlify.app` and custom domains under **Authentication → Settings → Authorized domains** and ensure **Google** sign-in provider is enabled.

---

## 3. PostgreSQL Backup & Recovery

- **Automated Daily Backup**:
  ```bash
  pg_dump -h "$SQL_HOST" -U "$SQL_ADMIN_USER" -Fc "$SQL_DB_NAME" > "backup_$(date +%F).dump"
  ```
- **Restore**:
  ```bash
  pg_restore -h "$SQL_HOST" -U "$SQL_ADMIN_USER" -d "$SQL_DB_NAME" --clean --if-exists backup_YYYY-MM-DD.dump
  ```
- Note: Media binaries reside in Cloudflare R2 / S3 (or `/app/storage`), never inside PostgreSQL, keeping database backups fast and compact.

---

## 4. Native Android APK Build & Kiosk Lock-Task Setup

1. Open `/android-kiosk` in **Android Studio Ladybug+**.
2. Set `CMS_BASE_URL` in `app/build.gradle.kts` to your HTTPS production domain.
3. Build signed release APK (`./gradlew assembleRelease`).
4. For dedicated restaurant displays, provision as Device Owner via ADB (`adb shell dpm set-device-owner com.bistroscreen.kiosk/.AdminReceiver`) and set BistroScreen as the Home Launcher so Android boots directly into fullscreen playback.

---

## 5. REST & Socket.IO API Summary

### Admin Endpoints (`Authorization: Bearer <Firebase ID Token>`)
- `GET /api/admin/me` — Current user, RBAC role, outlets, storage status
- `GET /api/admin/overview` — Live DB counts, device sync statuses, recent uploads, activity
- `GET /api/admin/media`, `POST /api/admin/media`, `PATCH /api/admin/media/:id`, `POST /api/admin/media/:id/replace`, `DELETE /api/admin/media/:id`
- `POST /api/admin/media/bulk-delete`, `POST /api/admin/media/bulk-category`
- `GET /api/admin/playlists`, `POST /api/admin/playlists`, `PATCH /api/admin/playlists/:id`, `PUT /api/admin/playlists/:id/items`, `POST /api/admin/playlists/:id/duplicate`, `DELETE /api/admin/playlists/:id`
- `GET /api/admin/schedules`, `POST /api/admin/schedules`, `PATCH /api/admin/schedules/:id`, `DELETE /api/admin/schedules/:id`
- `GET /api/admin/devices`, `POST /api/admin/devices/pre-register`, `POST /api/admin/devices/:id/approve`, `POST /api/admin/devices/:id/rotate-token`, `POST /api/admin/devices/:id/revoke`, `POST /api/admin/devices/:id/commands`, `GET /api/admin/devices/:id/logs`
- `GET /api/admin/publish/jobs`, `POST /api/admin/publish`
- `GET /api/admin/settings`, `POST /api/admin/outlets`, `PATCH /api/admin/settings/profile`, `PATCH /api/admin/settings/kiosk`, `PATCH /api/admin/users/:id/role`, `GET /api/admin/activity`

### Device Kiosk Endpoints
- `POST /api/player/register` — Public rate-limited registration returning `deviceCode` & 6-char `pairingCode`
- `POST /api/player/claim-token` — One-time claim of `deviceToken` after admin approval
- `GET /api/player/manifest` (`Bearer <Device Token>`) — Complete offline-ready manifest + 15-min signed media URLs + SHA-256 checksums + schedules
- `POST /api/player/heartbeat`, `POST /api/player/sync-status`, `GET /api/player/commands`, `POST /api/player/commands/:id/ack`

### Socket.IO Events (`/socket.io`)
- **Server -> Device**: `playlist:publish`, `device:command`, `device:token_revoked`
- **Device -> Server**: `device:heartbeat`, `device:sync_status`, `device:command_ack`
- **Server -> Admins**: `device:updated`, `device:registered`, `device:command_updated`, `publish:progress`, `publish:created`, `media:updated`
