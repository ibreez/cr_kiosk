package com.bistroscreen.kiosk.sync

import android.content.Context
import androidx.work.BackoffPolicy
import androidx.work.Constraints
import androidx.work.CoroutineWorker
import androidx.work.ExistingPeriodicWorkPolicy
import androidx.work.NetworkType
import androidx.work.OneTimeWorkRequestBuilder
import androidx.work.PeriodicWorkRequestBuilder
import androidx.work.WorkManager
import androidx.work.WorkerParameters
import com.bistroscreen.kiosk.BuildConfig
import kotlinx.serialization.Serializable
import kotlinx.serialization.json.Json
import okhttp3.MediaType.Companion.toMediaType
import okhttp3.OkHttpClient
import okhttp3.Request
import okhttp3.RequestBody.Companion.toRequestBody
import java.io.File
import java.security.MessageDigest
import java.util.concurrent.TimeUnit

@Serializable
data class ManifestItemDto(
    val itemId: String,
    val mediaId: String,
    val title: String,
    val mediaType: String,
    val mimeType: String,
    val durationSec: Int,
    val playToCompletion: Boolean,
    val transitionType: String,
    val checksumSha256: String,
    val downloadUrl: String
)

@Serializable
data class ManifestPlaylistDto(
    val id: String,
    val name: String,
    val version: Int,
    val defaultImageDurationSec: Int,
    val transitionType: String,
    val items: List<ManifestItemDto>
)

@Serializable
data class DeviceManifestDto(
    val manifestVersion: String,
    val timezone: String,
    val playlistsById: Map<String, ManifestPlaylistDto>
)

class MediaSyncWorker(
    appContext: Context,
    params: WorkerParameters
) : CoroutineWorker(appContext, params) {

    private val client = OkHttpClient.Builder()
        .connectTimeout(15, TimeUnit.SECONDS)
        .readTimeout(60, TimeUnit.SECONDS)
        .build()

    private val json = Json { ignoreUnknownKeys = true }

    override suspend fun doWork(): Result {
        val prefs = TokenStorage.encryptedPrefs(applicationContext)
        val deviceToken = prefs.getString("device_token", null) ?: return Result.failure()

        val baseUrl = BuildConfig.CMS_BASE_URL.trimEnd('/')
        val manifestReq = Request.Builder()
            .url("$baseUrl/api/player/manifest")
            .header("Authorization", "Bearer $deviceToken")
            .get()
            .build()

        val response = client.newCall(manifestReq).execute()
        if (response.code == 401) {
            prefs.edit().remove("device_token").apply()
            return Result.failure()
        }
        if (!response.isSuccessful) {
            return Result.retry()
        }

        val bodyStr = response.body?.string() ?: return Result.retry()
        val manifest = json.decodeFromString<DeviceManifestDto>(bodyStr)

        val mediaDir = File(applicationContext.filesDir, "signage_media").apply { mkdirs() }
        val stagingDir = File(applicationContext.filesDir, "signage_staging").apply { mkdirs() }

        val allItems = manifest.playlistsById.values.flatMap { it.items }.distinctBy { it.mediaId }

        for (item in allItems) {
            val targetFile = File(mediaDir, "${item.mediaId}.bin")
            if (targetFile.exists() && sha256Hex(targetFile) == item.checksumSha256) {
                continue
            }

            val downloadUrl = if (item.downloadUrl.startsWith("http")) {
                item.downloadUrl
            } else {
                "$baseUrl${item.downloadUrl}"
            }

            val dlReq = Request.Builder().url(downloadUrl).get().build()
            val dlResp = client.newCall(dlReq).execute()
            if (!dlResp.isSuccessful) return Result.retry()

            val tempFile = File(stagingDir, "${item.mediaId}.tmp")
            dlResp.body?.byteStream()?.use { input ->
                tempFile.outputStream().use { output -> input.copyTo(output) }
            }

            if (sha256Hex(tempFile) != item.checksumSha256) {
                tempFile.delete()
                return Result.retry()
            }

            if (!tempFile.renameTo(targetFile)) {
                tempFile.copyTo(targetFile, overwrite = true)
                tempFile.delete()
            }
        }

        // Commit manifest atomically only after 100% of files pass SHA-256 verification
        val manifestFile = File(applicationContext.filesDir, "manifest_active.json")
        val manifestTemp = File(applicationContext.filesDir, "manifest_staging.json")
        manifestTemp.writeText(bodyStr)
        manifestTemp.renameTo(manifestFile)

        // Report completion
        val ackReq = Request.Builder()
            .url("$baseUrl/api/player/sync-status")
            .header("Authorization", "Bearer $deviceToken")
            .post(
                """{"targetVersion":1,"status":"completed"}"""
                    .toRequestBody("application/json".toMediaType())
            )
            .build()
        runCatching { client.newCall(ackReq).execute().close() }

        return Result.success()
    }

    private fun sha256Hex(file: File): String {
        val digest = MessageDigest.getInstance("SHA-256")
        file.inputStream().use { input ->
            val buf = ByteArray(8192)
            while (true) {
                val read = input.read(buf)
                if (read <= 0) break
                digest.update(buf, 0, read)
            }
        }
        return digest.digest().joinToString("") { "%02x".format(it) }
    }

    companion object {
        fun enqueueImmediate(context: Context) {
            val req = OneTimeWorkRequestBuilder<MediaSyncWorker>()
                .setConstraints(Constraints.Builder().setRequiredNetworkType(NetworkType.CONNECTED).build())
                .setBackoffCriteria(BackoffPolicy.EXPONENTIAL, 15, TimeUnit.SECONDS)
                .build()
            WorkManager.getInstance(context).enqueue(req)
        }

        fun schedulePeriodicFallback(context: Context) {
            val req = PeriodicWorkRequestBuilder<MediaSyncWorker>(15, TimeUnit.MINUTES)
                .setConstraints(Constraints.Builder().setRequiredNetworkType(NetworkType.CONNECTED).build())
                .build()
            WorkManager.getInstance(context).enqueueUniquePeriodicWork(
                "signage_periodic_sync",
                ExistingPeriodicWorkPolicy.KEEP,
                req
            )
        }
    }
}
