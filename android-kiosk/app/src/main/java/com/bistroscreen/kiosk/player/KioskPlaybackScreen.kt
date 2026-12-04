package com.bistroscreen.kiosk.player

import android.net.Uri
import androidx.compose.foundation.background
import androidx.compose.foundation.clickable
import androidx.compose.foundation.interaction.MutableInteractionSource
import androidx.compose.foundation.layout.*
import androidx.compose.material3.Button
import androidx.compose.material3.Text
import androidx.compose.runtime.*
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.layout.ContentScale
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.unit.dp
import androidx.compose.ui.viewinterop.AndroidView
import androidx.media3.common.MediaItem
import androidx.media3.common.Player
import androidx.media3.exoplayer.ExoPlayer
import androidx.media3.ui.PlayerView
import coil.compose.AsyncImage
import com.bistroscreen.kiosk.sync.DeviceManifestDto
import com.bistroscreen.kiosk.sync.ManifestItemDto
import kotlinx.coroutines.delay
import kotlinx.serialization.json.Json
import java.io.File

@Composable
fun KioskPlaybackScreen(onManualSync: () -> Unit) {
    val context = LocalContext.current
    val json = remember { Json { ignoreUnknownKeys = true } }
    var items by remember { mutableStateOf<List<ManifestItemDto>>(emptyList()) }
    var index by remember { mutableIntStateOf(0) }
    var showAdminMenu by remember { mutableStateOf(false) }
    val tapTimes = remember { mutableStateListOf<Long>() }

    LaunchedEffect(Unit) {
        while (true) {
            val file = File(context.filesDir, "manifest_active.json")
            if (file.exists()) {
                runCatching {
                    val parsed = json.decodeFromString<DeviceManifestDto>(file.readText())
                    val firstPl = parsed.playlistsById.values.firstOrNull()
                    if (firstPl != null) items = firstPl.items
                }
            }
            delay(10_000)
        }
    }

    val currentItem = items.getOrNull(index)

    LaunchedEffect(currentItem, index) {
        if (currentItem != null && currentItem.mediaType != "video") {
            delay((currentItem.durationSec.coerceAtLeast(2)) * 1000L)
            if (items.isNotEmpty()) index = (index + 1) % items.size
        }
    }

    Box(
        modifier = Modifier
            .fillMaxSize()
            .background(Color.Black)
    ) {
        if (currentItem != null) {
            val localFile = File(context.filesDir, "signage_media/${currentItem.mediaId}.bin")
            if (currentItem.mediaType == "video" && localFile.exists()) {
                val exoPlayer = remember(currentItem.itemId) {
                    ExoPlayer.Builder(context).build().apply {
                        setMediaItem(MediaItem.fromUri(Uri.fromFile(localFile)))
                        prepare()
                        playWhenReady = true
                    }
                }
                DisposableEffect(exoPlayer) {
                    val listener = object : Player.Listener {
                        override fun onPlaybackStateChanged(state: Int) {
                            if (state == Player.STATE_ENDED && items.isNotEmpty()) {
                                index = (index + 1) % items.size
                            }
                        }
                    }
                    exoPlayer.addListener(listener)
                    onDispose {
                        exoPlayer.removeListener(listener)
                        exoPlayer.release()
                    }
                }
                AndroidView(
                    factory = { ctx ->
                        PlayerView(ctx).apply {
                            useController = false
                            player = exoPlayer
                        }
                    },
                    modifier = Modifier.fillMaxSize()
                )
            } else if (localFile.exists()) {
                AsyncImage(
                    model = localFile,
                    contentDescription = currentItem.title,
                    contentScale = ContentScale.Crop,
                    modifier = Modifier.fillMaxSize()
                )
            }
        }

        // Hidden 5-tap top-right corner hotspot
        Box(
            modifier = Modifier
                .align(Alignment.TopEnd)
                .size(88.dp)
                .clickable(
                    interactionSource = remember { MutableInteractionSource() },
                    indication = null
                ) {
                    val now = System.currentTimeMillis()
                    tapTimes.removeAll { now - it > 3000 }
                    tapTimes.add(now)
                    if (tapTimes.size >= 5) {
                        tapTimes.clear()
                        showAdminMenu = true
                    }
                }
        )

        if (showAdminMenu) {
            Column(
                modifier = Modifier
                    .align(Alignment.Center)
                    .background(Color(0xFF0F172A))
                    .padding(24.dp),
                verticalArrangement = Arrangement.spacedBy(12.dp)
            ) {
                Text("Kiosk Diagnostics", color = Color.White)
                Button(onClick = {
                    onManualSync()
                    showAdminMenu = false
                }) {
                    Text("Manual Sync")
                }
                Button(onClick = { showAdminMenu = false }) {
                    Text("Resume Playback")
                }
            }
        }
    }
}
