package com.bistroscreen.kiosk.network

import android.content.Context
import com.bistroscreen.kiosk.BuildConfig
import com.bistroscreen.kiosk.sync.MediaSyncWorker
import com.bistroscreen.kiosk.sync.TokenStorage
import io.socket.client.IO
import io.socket.client.Socket
import org.json.JSONObject

class SocketManager(private val context: Context) {
    private var socket: Socket? = null

    fun connect() {
        val token = TokenStorage.encryptedPrefs(context).getString("device_token", null) ?: return
        val opts = IO.Options().apply {
            path = "/socket.io"
            reconnection = true
            auth = mapOf("role" to "device", "deviceToken" to token)
        }

        val client = IO.socket(BuildConfig.CMS_BASE_URL, opts)
        client.on("playlist:publish") {
            MediaSyncWorker.enqueueImmediate(context)
        }
        client.on("device:command") { args ->
            val obj = args.firstOrNull() as? JSONObject ?: return@on
            val type = obj.optString("commandType")
            val commandId = obj.optString("commandId")
            if (type == "sync" || type == "emergency_promo" || type == "clear_emergency") {
                MediaSyncWorker.enqueueImmediate(context)
            }
            client.emit(
                "device:command_ack",
                JSONObject().put("commandId", commandId).put("status", "acknowledged")
            )
        }
        client.on("device:token_revoked") {
            TokenStorage.encryptedPrefs(context).edit().remove("device_token").apply()
            disconnect()
        }
        client.connect()
        socket = client
    }

    fun disconnect() {
        socket?.disconnect()
        socket = null
    }
}
