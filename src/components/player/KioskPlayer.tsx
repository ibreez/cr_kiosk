import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Maximize2, RefreshCw, Tv, Wifi, WifiOff } from 'lucide-react';
import { io, type Socket } from 'socket.io-client';
import { useOnlineStatus } from '../../hooks/useOnlineStatus';
import { useScreenWakeLock } from '../../hooks/useScreenWakeLock';
import {
  clearAllKioskMediaCache,
  clearKioskCredentials,
  estimateStorageUsageMb,
  getCachedManifest,
  getCachedMediaObjectUrl,
  getKioskCredentials,
  getStoredDeviceCode,
  saveKioskCredentials,
  setStoredDeviceCode,
  sha256HexFromBuffer,
  synchronizeManifestAtomically,
  type KioskCredentials,
} from '../../services/kioskCache';
import type { DeviceManifestPayload, ManifestMediaItem, ManifestPlaylist } from '../../services/manifest';
import { resolveActiveScheduleForDevice } from '../../services/scheduler';
import { PWAInstallButton } from '../PWAInstallButton';
import { Button, Card, Input } from '../ui/Primitives';

export const KioskPlayer: React.FC<{ onExitKiosk: () => void }> = ({ onExitKiosk }) => {
  const isOnline = useOnlineStatus();
  const wakeLockStatus = useScreenWakeLock(true);
  const [credentials, setCredentials] = useState<KioskCredentials | null>(null);
  const [booting, setBooting] = useState(true);

  // Pairing UI state
  const [deviceCode, setDeviceCode] = useState('');
  const [pairingCode, setPairingCode] = useState('');
  const [manualDeviceCode, setManualDeviceCode] = useState('');
  const [manualPairingCode, setManualPairingCode] = useState('');
  const [pairingError, setPairingError] = useState<string | null>(null);

  // Active manifest & playback state
  const [manifest, setManifest] = useState<DeviceManifestPayload | null>(null);
  const [activePlaylist, setActivePlaylist] = useState<ManifestPlaylist | null>(null);
  const [currentIndex, setCurrentIndex] = useState(0);
  const [resolvedUrls, setResolvedUrls] = useState<Record<string, string>>({});
  const [fadeVisible, setFadeVisible] = useState(true);

  // Sync & Socket telemetry (never rendered during normal playback)
  const [socketConnected, setSocketConnected] = useState(false);
  const [syncingNow, setSyncingNow] = useState(false);
  const [lastSyncText, setLastSyncText] = useState<string>('Never');
  const [storageStats, setStorageStats] = useState<{ usedMb: number; availableMb: number } | null>(null);

  // Hidden 5-tap admin menu state
  const tapTimestampsRef = useRef<number[]>([]);
  const [pinPromptOpen, setPinPromptOpen] = useState(false);
  const [pinInput, setPinInput] = useState('');
  const [pinError, setPinError] = useState<string | null>(null);
  const [adminMenuOpen, setAdminMenuOpen] = useState(false);

  const socketRef = useRef<Socket | null>(null);
  const syncInFlightRef = useRef(false);
  const objectUrlsRef = useRef<string[]>([]);
  const activePlaylistRef = useRef<ManifestPlaylist | null>(null);
  const currentIndexRef = useRef(0);
  const lastSyncedManifestVersionRef = useRef<string | null>(null);
  const lastSyncSucceededRef = useRef(false);
  const [mediaReloadNonce, setMediaReloadNonce] = useState(0);

  useEffect(() => {
    activePlaylistRef.current = activePlaylist;
  }, [activePlaylist]);

  useEffect(() => {
    currentIndexRef.current = currentIndex;
  }, [currentIndex]);

  // Cleanup blob URLs on unmount
  useEffect(() => {
    return () => {
      for (const u of objectUrlsRef.current) {
        URL.revokeObjectURL(u);
      }
    };
  }, []);

  // Load saved credentials + cached manifest immediately for instant offline startup
  useEffect(() => {
    let mounted = true;
    (async () => {
      try {
        const [creds, cached, storedCode] = await Promise.all([
          getKioskCredentials(),
          getCachedManifest(),
          getStoredDeviceCode(),
        ]);
        if (!mounted) return;
        setDeviceCode(creds?.deviceCode || storedCode);
        if (creds) setCredentials(creds);
        if (cached) setManifest(cached);
      } finally {
        if (mounted) setBooting(false);
      }
    })();
    return () => {
      mounted = false;
    };
  }, []);

  // Auto-register unpaired device & poll claim-token until admin approves
  useEffect(() => {
    if (booting || credentials) return;
    let cancelled = false;
    let currentPairCode = pairingCode;
    let currentDevCode = deviceCode;

    const registerIfNeeded = async () => {
      try {
        const res = await fetch('/api/player/register', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            deviceCode: currentDevCode || undefined,
            androidVersion: navigator.userAgent.slice(0, 75),
            screenResolution: `${window.screen.width}x${window.screen.height}`,
            orientation: window.innerWidth >= window.innerHeight ? 'landscape' : 'portrait',
            appVersion: 'PWA-1.0.0',
          }),
        });
        if (!res.ok) return;
        const data = await res.json();
        if (cancelled) return;
        if (data.deviceCode) {
          currentDevCode = data.deviceCode;
          setDeviceCode(data.deviceCode);
          await setStoredDeviceCode(data.deviceCode);
        }
        if (data.pairingCode) {
          currentPairCode = data.pairingCode;
          setPairingCode(data.pairingCode);
        }
      } catch {
        // Offline while unpaired; retry on next poll tick
      }
    };

    const pollClaim = async () => {
      if (!currentDevCode || !currentPairCode) {
        await registerIfNeeded();
        return;
      }
      try {
        const res = await fetch('/api/player/claim-token', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ deviceCode: currentDevCode, pairingCode: currentPairCode }),
        });
        const data = await res.json();
        if (cancelled) return;
        if (res.ok && data.claimed && data.deviceToken) {
          const creds: KioskCredentials = {
            deviceId: data.deviceId,
            deviceCode: data.deviceCode,
            deviceName: data.deviceName,
            deviceToken: data.deviceToken,
          };
          await saveKioskCredentials(creds);
          setCredentials(creds);
          setPairingError(null);
        }
      } catch {
        // Ignore transient offline errors
      }
    };

    registerIfNeeded();
    const interval = window.setInterval(pollClaim, 4000);
    return () => {
      cancelled = true;
      window.clearInterval(interval);
    };
  }, [booting, credentials, deviceCode, pairingCode]);

  const handleManualPairSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setPairingError(null);
    try {
      const code = manualDeviceCode.trim().toUpperCase();
      const pair = manualPairingCode.trim().toUpperCase();
      const res = await fetch('/api/player/claim-token', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ deviceCode: code, pairingCode: pair }),
      });
      const data = await res.json();
      if (!res.ok || !data.claimed || !data.deviceToken) {
        throw new Error(data.error || 'Device not yet approved or pairing code invalid.');
      }
      const creds: KioskCredentials = {
        deviceId: data.deviceId,
        deviceCode: data.deviceCode,
        deviceName: data.deviceName,
        deviceToken: data.deviceToken,
      };
      await setStoredDeviceCode(code);
      await saveKioskCredentials(creds);
      setCredentials(creds);
    } catch (err) {
      setPairingError(err instanceof Error ? err.message : 'Pairing failed');
    }
  };

  // Report sync status via Socket.IO or HTTP fallback
  const reportSyncStatus = useCallback(
    async (
      creds: KioskCredentials,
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
    ) => {
      if (socketRef.current?.connected) {
        socketRef.current.emit('device:sync_status', payload);
      } else {
        await fetch('/api/player/sync-status', {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
            Authorization: `Bearer ${creds.deviceToken}`,
          },
          body: JSON.stringify(payload),
        }).catch(() => undefined);
      }
    },
    []
  );

  // Sync manifest atomically without interrupting current playback
  const syncManifest = useCallback(
    async (publishJobId?: string, forceReport = false) => {
      if (!credentials || syncInFlightRef.current) return;
      syncInFlightRef.current = true;
      setSyncingNow(true);

      let targetPlaylistId: string | undefined;
      let targetVersion = 0;

      try {
        const res = await fetch('/api/player/manifest', {
          headers: { Authorization: `Bearer ${credentials.deviceToken}` },
          cache: 'no-store',
        });

        if (res.status === 401) {
          // Token was revoked by administrator
          await clearKioskCredentials();
          setCredentials(null);
          return;
        }
        if (!res.ok) {
          throw new Error(`Manifest fetch returned ${res.status}`);
        }

        const nextManifest = (await res.json()) as DeviceManifestPayload;
        const targetPl = nextManifest.effective.playlistId
          ? nextManifest.playlistsById[nextManifest.effective.playlistId]
          : null;
        targetPlaylistId = targetPl?.id;
        targetVersion = targetPl?.version ?? 0;

        const manifestChanged =
          nextManifest.manifestVersion !== lastSyncedManifestVersionRef.current;

        const stats = await synchronizeManifestAtomically(
          nextManifest,
          (prog) => {
            reportSyncStatus(credentials, {
              publishJobId,
              playlistId: targetPlaylistId,
              targetVersion,
              status: 'downloading',
              ...prog,
            });
          },
          credentials.deviceToken
        );

        // Always commit manifest so cached items and online streams play immediately
        setManifest(nextManifest);

        if (stats.failedCount > 0) {
          lastSyncSucceededRef.current = false;
          setLastSyncText('Partial (Online)');
          await reportSyncStatus(credentials, {
            publishJobId,
            playlistId: targetPlaylistId,
            targetVersion,
            status: 'failed',
            filesTotal: stats.filesTotal,
            filesDownloaded: stats.filesDownloaded,
            bytesDownloaded: stats.bytesDownloaded,
            errorMessage: stats.errors
              .map((e) => `${e.title}: ${e.error}`)
              .join('; ')
              .slice(0, 480),
          });
        } else {
          const shouldReportCompleted =
            forceReport ||
            Boolean(publishJobId) ||
            manifestChanged ||
            !lastSyncSucceededRef.current ||
            stats.filesDownloaded > 0;

          lastSyncedManifestVersionRef.current = nextManifest.manifestVersion;
          lastSyncSucceededRef.current = true;
          setLastSyncText(new Date().toLocaleTimeString());

          if (shouldReportCompleted) {
            await reportSyncStatus(credentials, {
              publishJobId,
              playlistId: targetPlaylistId,
              targetVersion,
              status: 'completed',
              filesTotal: stats.filesTotal,
              filesDownloaded: stats.filesDownloaded,
              bytesDownloaded: stats.bytesDownloaded,
            });
          }
        }
      } catch (err) {
        lastSyncSucceededRef.current = false;
        await reportSyncStatus(credentials, {
          publishJobId,
          playlistId: targetPlaylistId,
          targetVersion,
          status: 'failed',
          errorMessage: err instanceof Error ? err.message : 'Sync failed',
        });
      } finally {
        syncInFlightRef.current = false;
        setSyncingNow(false);
        estimateStorageUsageMb().then(setStorageStats);
      }
    },
    [credentials, reportSyncStatus]
  );

  // Resolve cached media object URLs whenever manifest changes
  useEffect(() => {
    if (!manifest) return;
    let active = true;
    (async () => {
      const nextMap: Record<string, string> = {};
      for (const pl of Object.values(manifest.playlistsById)) {
        for (const item of pl.items) {
          if (!nextMap[item.mediaId]) {
            const cachedUrl = await getCachedMediaObjectUrl(item.mediaId);
            if (cachedUrl) {
              objectUrlsRef.current.push(cachedUrl);
              nextMap[item.mediaId] = cachedUrl;
            } else {
              nextMap[item.mediaId] = item.downloadUrl;
            }
          }
        }
      }
      if (active) setResolvedUrls(nextMap);
    })();
    return () => {
      active = false;
    };
  }, [manifest]);

  // Evaluate schedule locally (works completely offline in Asia/Male timezone!)
  const evaluateSchedule = useCallback(() => {
    if (!manifest) {
      setActivePlaylist(null);
      return;
    }
    const resolved = resolveActiveScheduleForDevice({
      deviceId: manifest.device.id,
      outletId: manifest.device.outletId,
      assignedPlaylistId: manifest.device.assignedPlaylistId,
      emergencyPlaylistId: manifest.device.emergencyPlaylistId,
      emergencyExpiresAt: manifest.device.emergencyExpiresAt,
      schedules: manifest.schedules,
      fallbackTimezone: manifest.timezone || 'Asia/Male',
    });

    const chosen = resolved.playlistId ? manifest.playlistsById[resolved.playlistId] || null : null;
    setActivePlaylist((prev) => {
      if (prev?.id === chosen?.id && prev?.version === chosen?.version) {
        return prev;
      }
      setCurrentIndex(0);
      return chosen;
    });
  }, [manifest]);

  useEffect(() => {
    evaluateSchedule();
    const timer = window.setInterval(evaluateSchedule, 15000);
    return () => window.clearInterval(timer);
  }, [evaluateSchedule]);

  // Execute remote device commands
  const executeCommand = useCallback(
    async (cmd: { commandId: string; commandType: string; payload?: Record<string, unknown> }) => {
      if (!credentials) return;
      let status: 'acknowledged' | 'failed' = 'acknowledged';
      let resultMessage = 'Executed';
      let shouldReloadAfterAck = false;

      try {
        if (
          cmd.commandType === 'sync' ||
          cmd.commandType === 'change_playlist' ||
          cmd.commandType === 'emergency_promo' ||
          cmd.commandType === 'clear_emergency'
        ) {
          await syncManifest(undefined, true);
        } else if (cmd.commandType === 'restart_playback') {
          setCurrentIndex(0);
          setMediaReloadNonce((n) => n + 1);
        } else if (cmd.commandType === 'clear_cache') {
          await clearAllKioskMediaCache();
          lastSyncedManifestVersionRef.current = null;
          lastSyncSucceededRef.current = false;
          await syncManifest(undefined, true);
        } else if (cmd.commandType === 'reboot_app') {
          shouldReloadAfterAck = true;
          resultMessage = 'Reloading kiosk application';
        } else if (cmd.commandType === 'test_command') {
          resultMessage = String(cmd.payload?.message || 'Test command acknowledged');
        }
      } catch (err) {
        status = 'failed';
        resultMessage = err instanceof Error ? err.message : 'Command execution failed';
      }

      if (socketRef.current?.connected) {
        socketRef.current.emit('device:command_ack', {
          commandId: cmd.commandId,
          status,
          resultMessage,
        });
      } else {
        await fetch(`/api/player/commands/${cmd.commandId}/ack`, {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
            Authorization: `Bearer ${credentials.deviceToken}`,
          },
          body: JSON.stringify({ status, resultMessage }),
        }).catch(() => undefined);
      }

      if (shouldReloadAfterAck) {
        if ('serviceWorker' in navigator) {
          const reg = await navigator.serviceWorker.getRegistration().catch(() => undefined);
          await reg?.update().catch(() => undefined);
        }
        window.location.reload();
      }
    },
    [credentials, syncManifest]
  );

  // Connect Socket.IO (when supported) + HTTP fallback polling + Heartbeat
  useEffect(() => {
    if (!credentials) return;

    let cancelled = false;
    let socket: Socket | null = null;
    let hbInterval: number | null = null;

    const runHttpPollCycle = async () => {
      const storage = await estimateStorageUsageMb();
      if (storage) setStorageStats(storage);
      const pl = activePlaylistRef.current;
      const idx = currentIndexRef.current;
      const currentItemTitle = pl?.items[idx]?.title;

      const hbPayload = {
        currentMediaItem: currentItemTitle,
        currentPlaylistVersion: pl?.version ?? 0,
        availableStorageMb: storage?.availableMb,
        usedStorageMb: storage?.usedMb,
        screenResolution: `${window.screen.width}x${window.screen.height}`,
        orientation: window.innerWidth >= window.innerHeight ? 'landscape' : 'portrait',
        appVersion: 'PWA-1.0.0',
      };

      if (socket?.connected) {
        socket.emit('device:heartbeat', hbPayload);
      } else if (navigator.onLine) {
        await fetch('/api/player/heartbeat', {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
            Authorization: `Bearer ${credentials.deviceToken}`,
          },
          body: JSON.stringify(hbPayload),
        }).catch(() => undefined);

        let syncedViaCommand = false;
        const cmdRes = await fetch('/api/player/commands', {
          headers: { Authorization: `Bearer ${credentials.deviceToken}` },
        }).catch(() => null);
        if (cmdRes?.ok) {
          const cmdData = await cmdRes.json();
          for (const cmd of cmdData.commands || []) {
            if (
              cmd.commandType === 'sync' ||
              cmd.commandType === 'change_playlist' ||
              cmd.commandType === 'emergency_promo' ||
              cmd.commandType === 'clear_emergency' ||
              cmd.commandType === 'clear_cache'
            ) {
              syncedViaCommand = true;
            }
            await executeCommand({
              commandId: cmd.id,
              commandType: cmd.commandType,
              payload: cmd.payload,
            });
          }
        }
        if (!syncedViaCommand) {
          await syncManifest();
        }
      }
    };

    (async () => {
      let realtimeSupported = true;
      try {
        const healthRes = await fetch('/api/health', { cache: 'no-store' });
        if (healthRes.ok) {
          const health = (await healthRes.json()) as { realtime?: boolean };
          realtimeSupported = health.realtime !== false;
        }
      } catch {
        realtimeSupported = false;
      }

      if (cancelled) return;

      if (realtimeSupported) {
        socket = io({
          path: '/socket.io',
          auth: {
            role: 'device',
            deviceToken: credentials.deviceToken,
          },
          reconnection: true,
          reconnectionDelay: 2000,
        });

        socketRef.current = socket;

        socket.on('connect', () => {
          setSocketConnected(true);
          syncManifest();
        });

        socket.on('disconnect', () => {
          setSocketConnected(false);
        });

        socket.on('playlist:publish', (payload: { publishJobId?: string }) => {
          syncManifest(payload?.publishJobId);
        });

        socket.on(
          'device:command',
          (cmd: { commandId: string; commandType: string; payload?: Record<string, unknown> }) => {
            executeCommand(cmd);
          }
        );

        socket.on('device:token_revoked', async () => {
          await clearKioskCredentials();
          setCredentials(null);
          setManifest(null);
        });
      }

      // Initial sync & heartbeat
      await runHttpPollCycle();

      // Poll every 15s in serverless mode, or 30s when Socket.IO is active
      hbInterval = window.setInterval(runHttpPollCycle, realtimeSupported ? 30000 : 15000);
    })();

    return () => {
      cancelled = true;
      if (hbInterval !== null) window.clearInterval(hbInterval);
      socket?.disconnect();
      socketRef.current = null;
    };
  }, [credentials, executeCommand, syncManifest]);

  // Slide advancement for images
  const playlistItems = useMemo(() => activePlaylist?.items || [], [activePlaylist]);
  const currentItem: ManifestMediaItem | null = playlistItems[currentIndex] || null;
  const nextItem: ManifestMediaItem | null =
    playlistItems.length > 1 ? playlistItems[(currentIndex + 1) % playlistItems.length] : null;

  const advanceSlide = useCallback(() => {
    if (playlistItems.length === 0) return;
    const useFade = (currentItem?.transitionType || activePlaylist?.transitionType || 'fade') === 'fade';
    if (useFade) {
      setFadeVisible(false);
      window.setTimeout(() => {
        setCurrentIndex((prev) => (prev + 1) % playlistItems.length);
        setFadeVisible(true);
      }, 280);
    } else {
      setCurrentIndex((prev) => (prev + 1) % playlistItems.length);
    }
  }, [activePlaylist?.transitionType, currentItem?.transitionType, playlistItems.length]);

  useEffect(() => {
    if (!currentItem || currentItem.mediaType === 'video') return;
    const sec = currentItem.durationSec || activePlaylist?.defaultImageDurationSec || 10;
    const timer = window.setTimeout(advanceSlide, sec * 1000);
    return () => window.clearTimeout(timer);
  }, [currentItem, activePlaylist?.defaultImageDurationSec, advanceSlide]);

  // Hidden 5-tap gesture in top-right corner
  const handleSecretCornerTap = () => {
    const now = Date.now();
    const recent = tapTimestampsRef.current.filter((t) => now - t < 3000);
    recent.push(now);
    tapTimestampsRef.current = recent;
    if (recent.length >= 5) {
      tapTimestampsRef.current = [];
      setPinInput('');
      setPinError(null);
      setPinPromptOpen(true);
    }
  };

  const handlePinVerify = async (e: React.FormEvent) => {
    e.preventDefault();
    const enteredHash = await sha256HexFromBuffer(new TextEncoder().encode(pinInput.trim()).buffer);
    const expectedHash = manifest?.security.kioskPinSha256;
    // If offline before first sync, verify against default '2580' hash
    const fallbackHash = await sha256HexFromBuffer(new TextEncoder().encode('2580').buffer);
    if (enteredHash === (expectedHash || fallbackHash)) {
      setPinPromptOpen(false);
      setAdminMenuOpen(true);
    } else {
      setPinError('Incorrect administrator PIN');
    }
  };

  const requestFullscreen = () => {
    if (document.documentElement.requestFullscreen && !document.fullscreenElement) {
      document.documentElement.requestFullscreen().catch(() => undefined);
    }
  };

  if (booting) {
    return <div className="fixed inset-0 bg-black" />;
  }

  // Pairing Screen (shown only when device is not yet paired)
  if (!credentials) {
    return (
      <div className="bs-ink-login min-h-screen text-slate-100 flex flex-col justify-between p-6">
        <header className="flex items-center justify-between gap-4">
          <div className="flex items-center gap-3">
            <div className="flex h-10 w-10 items-center justify-center rounded-xl bg-teal-600 text-white -rotate-6 shadow-[3px_3px_0_0_rgba(255,255,255,0.2)]">
              <Tv className="h-5 w-5" />
            </div>
            <span className="font-display text-lg font-bold tracking-tight text-white">BistroScreen Kiosk Player</span>
          </div>
          <div className="flex items-center gap-3">
            <PWAInstallButton variant="dark" />
            <Button variant="outline" size="sm" onClick={onExitKiosk}>
              Admin CMS
            </Button>
          </div>
        </header>

        <main className="mx-auto my-auto w-full max-w-xl py-10">
          <Card className="bs-card-dark bs-rise !border-white/10 p-9 text-slate-100">
            <h1 className="font-display text-3xl font-bold leading-tight tracking-tight text-white">Pair This Display</h1>
            <p className="mt-2 text-xs text-slate-400 leading-relaxed">
              Approve this display inside the Admin CMS under <strong>Devices</strong> using the
              pairing code below. Once approved, playback starts automatically and caches media for
              offline use.
            </p>

            <div className="mt-6 grid grid-cols-1 gap-4 sm:grid-cols-2">
              <div className="rounded-xl border border-slate-800 bg-slate-950 p-4">
                <p className="bs-eyebrow text-slate-400">Device ID</p>
                <p className="mt-1 font-mono text-lg font-semibold text-white">
                  {deviceCode || 'Generating...'}
                </p>
              </div>
              <div className="rounded-xl border border-slate-800 bg-slate-950 p-4">
                <p className="bs-eyebrow text-slate-400">Pairing Code</p>
                <p className="mt-1 font-mono text-3xl font-bold tracking-[0.3em] text-teal-400 [text-shadow:0_0_24px_rgba(255,127,54,0.55)]">
                  {pairingCode || '••••••'}
                </p>
              </div>
            </div>

            <form
              onSubmit={handleManualPairSubmit}
              className="mt-6 space-y-3 border-t border-slate-800 pt-5"
            >
              <p className="text-xs font-medium text-slate-300">
                Or connect to a pre-registered device code:
              </p>
              <div className="grid grid-cols-2 gap-3">
                <Input
                  placeholder="Device ID (e.g. KSK-1A2B3C)"
                  value={manualDeviceCode}
                  onChange={(e) => setManualDeviceCode(e.target.value)}
                  className="border-slate-700 bg-slate-950 text-white placeholder:text-slate-500"
                />
                <Input
                  placeholder="Pairing Code"
                  value={manualPairingCode}
                  onChange={(e) => setManualPairingCode(e.target.value)}
                  className="border-slate-700 bg-slate-950 text-white placeholder:text-slate-500"
                />
              </div>
              {pairingError && <p className="text-xs text-red-400">{pairingError}</p>}
              <Button type="submit" variant="primary" size="sm">
                Connect Pre-Registered Display
              </Button>
            </form>
          </Card>
        </main>

        <footer className="bs-eyebrow text-center !text-[10px] text-slate-500">
          Android PWA Kiosk Mode · Offline Cache Enabled
        </footer>
      </div>
    );
  }

  // Fullscreen Playback Surface (Zero UI chrome, zero cursor, hidden 5-tap corner)
  return (
    <div
      onClick={requestFullscreen}
      className={`fixed inset-0 bg-black select-none overflow-hidden ${
        pinPromptOpen || adminMenuOpen ? '' : 'kiosk-cursor-hidden'
      }`}
    >
      {/* Hidden 5-tap Admin Access Hotspot (Top-Right Corner) */}
      <button
        type="button"
        aria-label="Kiosk administrator access"
        onClick={(e) => {
          e.stopPropagation();
          handleSecretCornerTap();
        }}
        className="fixed right-0 top-0 z-40 h-20 w-20 bg-transparent opacity-0 focus:outline-none"
      />

      {/* Preload next image invisibly so transitions have zero black gap */}
      {nextItem && nextItem.mediaType === 'image' && (
        <img
          src={resolvedUrls[nextItem.mediaId] || nextItem.downloadUrl}
          alt=""
          referrerPolicy="no-referrer"
          className="hidden"
        />
      )}

      {currentItem ? (
        <div
          className={`h-full w-full flex items-center justify-center transition-opacity duration-300 ${
            fadeVisible ? 'opacity-100' : 'opacity-0'
          }`}
        >
          {currentItem.mediaType === 'video' ? (
            <video
              key={`${currentItem.itemId}-${currentIndex}-${mediaReloadNonce}`}
              src={resolvedUrls[currentItem.mediaId] || currentItem.downloadUrl}
              autoPlay
              muted
              playsInline
              onEnded={advanceSlide}
              onError={() => {
                if (playlistItems.length > 1) {
                  advanceSlide();
                } else {
                  window.setTimeout(() => setMediaReloadNonce((n) => n + 1), 4000);
                }
              }}
              className="h-full w-full object-cover"
            />
          ) : (
            <img
              key={`${currentItem.itemId}-${currentIndex}-${mediaReloadNonce}`}
              src={resolvedUrls[currentItem.mediaId] || currentItem.downloadUrl}
              alt=""
              referrerPolicy="no-referrer"
              onError={() => {
                if (playlistItems.length > 1) {
                  advanceSlide();
                } else {
                  window.setTimeout(() => setMediaReloadNonce((n) => n + 1), 4000);
                }
              }}
              className="h-full w-full object-cover"
            />
          )}
        </div>
      ) : (
        <div className="flex h-full w-full flex-col items-center justify-center text-center text-slate-500 p-8">
          <Tv className="h-14 w-14 text-teal-600/60" />
          <p className="mt-4 text-sm font-medium text-slate-400">
            {credentials.deviceName} ({credentials.deviceCode})
          </p>
          <p className="mt-1 text-xs text-slate-600">
            {syncingNow
              ? 'Synchronizing assigned playlist...'
              : 'Waiting for playlist assignment or scheduled campaign.'}
          </p>
        </div>
      )}

      {/* Hidden PIN Verification Modal */}
      {pinPromptOpen && (
        <div
          onClick={(e) => e.stopPropagation()}
          className="bs-fade fixed inset-0 z-50 flex items-center justify-center bg-slate-950/85 p-4 backdrop-blur-sm cursor-default"
        >
          <Card className="bs-card-dark bs-rise w-full max-w-sm !border-white/10 p-6 text-slate-100">
            <h2 className="font-display text-xl font-semibold text-white">Kiosk Administrator PIN</h2>
            <p className="mt-1 text-xs text-slate-400">
              Enter the kiosk PIN to inspect device status or exit playback.
            </p>
            <form onSubmit={handlePinVerify} className="mt-4 space-y-3">
              <Input
                type="password"
                inputMode="numeric"
                autoFocus
                placeholder="Enter PIN (default 2580)"
                value={pinInput}
                onChange={(e) => setPinInput(e.target.value)}
                className="border-slate-700 bg-slate-950 text-white text-center font-mono text-lg tracking-widest"
              />
              {pinError && <p className="text-xs text-red-400">{pinError}</p>}
              <div className="flex justify-end gap-2 pt-2">
                <Button
                  type="button"
                  variant="outline"
                  onClick={() => setPinPromptOpen(false)}
                >
                  Cancel
                </Button>
                <Button type="submit" variant="primary">
                  Unlock
                </Button>
              </div>
            </form>
          </Card>
        </div>
      )}

      {/* Hidden Kiosk Admin Diagnostics Menu */}
      {adminMenuOpen && (
        <div
          onClick={(e) => e.stopPropagation()}
          className="bs-fade fixed inset-0 z-50 flex items-center justify-center bg-slate-950/85 p-4 backdrop-blur-sm cursor-default"
        >
          <Card className="bs-card-dark bs-rise w-full max-w-md !border-white/10 p-6 text-slate-100 space-y-5">
            <div className="flex items-start justify-between border-b border-slate-800 pb-3">
              <div>
                <h2 className="font-display text-xl font-semibold text-white">{credentials.deviceName}</h2>
                <p className="font-mono text-xs text-slate-400">{credentials.deviceCode}</p>
              </div>
              <span className="inline-flex items-center gap-1.5 text-xs font-medium">
                {isOnline ? (
                  <>
                    <Wifi className="h-3.5 w-3.5 text-emerald-400" />
                    <span className="text-emerald-400">
                      {socketConnected ? 'Connected (Live)' : 'Online (Polling)'}
                    </span>
                  </>
                ) : (
                  <>
                    <WifiOff className="h-3.5 w-3.5 text-amber-400" />
                    <span className="text-amber-400">Offline Playback</span>
                  </>
                )}
              </span>
            </div>

            <div className="grid grid-cols-2 gap-3 text-xs">
              <div className="rounded-lg border border-slate-800 bg-slate-950 p-3">
                <p className="bs-eyebrow !text-[10px] text-slate-400">Current Playlist</p>
                <p className="mt-1 font-medium text-white truncate">
                  {activePlaylist ? `${activePlaylist.name} (v${activePlaylist.version})` : 'None'}
                </p>
              </div>
              <div className="rounded-lg border border-slate-800 bg-slate-950 p-3">
                <p className="bs-eyebrow !text-[10px] text-slate-400">Last Sync</p>
                <p className="mt-1 font-mono text-white">{lastSyncText}</p>
              </div>
              <div className="rounded-lg border border-slate-800 bg-slate-950 p-3">
                <p className="bs-eyebrow !text-[10px] text-slate-400">Cache Used</p>
                <p className="mt-1 font-mono text-white">
                  {storageStats ? `${storageStats.usedMb} MB` : '—'}
                </p>
              </div>
              <div className="rounded-lg border border-slate-800 bg-slate-950 p-3">
                <p className="bs-eyebrow !text-[10px] text-slate-400">Available Space</p>
                <p className="mt-1 font-mono text-white">
                  {storageStats ? `${storageStats.availableMb} MB` : '—'}
                </p>
              </div>
              <div className="col-span-2 rounded-lg border border-slate-800 bg-slate-950 p-3 flex items-center justify-between">
                <span className="bs-eyebrow !text-[10px] text-slate-400">Screen Wake Lock</span>
                <span className="font-mono text-white">
                  {wakeLockStatus === 'wake-lock'
                    ? 'Active (Native Wake Lock)'
                    : wakeLockStatus === 'video-fallback'
                      ? 'Active (Playback Keep-Awake)'
                      : wakeLockStatus === 'pending-gesture'
                        ? 'Tap screen once to activate'
                        : 'Inactive'}
                </span>
              </div>
            </div>

            <div className="flex flex-wrap gap-2">
              <Button
                type="button"
                variant="primary"
                size="sm"
                disabled={syncingNow || !isOnline}
                onClick={() => syncManifest()}
              >
                <RefreshCw className="h-3.5 w-3.5" />
                {syncingNow ? 'Syncing...' : 'Manual Sync'}
              </Button>
              <Button
                type="button"
                variant="outline"
                size="sm"
                onClick={requestFullscreen}
              >
                <Maximize2 className="h-3.5 w-3.5" />
                Fullscreen
              </Button>
              <Button
                type="button"
                variant="outline"
                size="sm"
                onClick={async () => {
                  await clearAllKioskMediaCache();
                  await syncManifest();
                }}
              >
                Clear Cache
              </Button>
            </div>

            <div className="flex items-center justify-between border-t border-slate-800 pt-4">
              <Button
                type="button"
                variant="danger"
                size="sm"
                onClick={async () => {
                  await clearAllKioskMediaCache();
                  await clearKioskCredentials();
                  setCredentials(null);
                  setManifest(null);
                  setAdminMenuOpen(false);
                }}
              >
                Unpair Device
              </Button>
              <div className="flex items-center gap-2">
                <Button
                  type="button"
                  variant="outline"
                  size="sm"
                  onClick={() => setAdminMenuOpen(false)}
                >
                  Resume Playback
                </Button>
                <Button
                  type="button"
                  variant="secondary"
                  size="sm"
                  onClick={onExitKiosk}
                >
                  Exit Kiosk
                </Button>
              </div>
            </div>
          </Card>
        </div>
      )}
    </div>
  );
};
