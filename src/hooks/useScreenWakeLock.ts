import { useCallback, useEffect, useRef, useState } from 'react';

export type ScreenWakeStatus = 'wake-lock' | 'video-fallback' | 'pending-gesture' | 'inactive';

/**
 * Keeps the device display awake continuously while Kiosk Mode is active.
 * Primary: Web Screen Wake Lock API (auto-reacquired on visibility/focus/resume).
 * Fallback: Tiny muted, playsInline MediaStream loop for browsers/PWAs where
 * Wake Lock is unavailable or blocked before a gesture.
 */
export function useScreenWakeLock(enabled: boolean): ScreenWakeStatus {
  const [status, setStatus] = useState<ScreenWakeStatus>(enabled ? 'pending-gesture' : 'inactive');
  const sentinelRef = useRef<WakeLockSentinel | null>(null);
  const videoRef = useRef<HTMLVideoElement | null>(null);
  const streamRef = useRef<MediaStream | null>(null);
  const drawTimerRef = useRef<number | null>(null);
  const mountedRef = useRef(true);

  const stopVideoFallback = useCallback(() => {
    if (drawTimerRef.current !== null) {
      window.clearInterval(drawTimerRef.current);
      drawTimerRef.current = null;
    }
    if (videoRef.current) {
      try {
        videoRef.current.pause();
        videoRef.current.srcObject = null;
        videoRef.current.remove();
      } catch {
        // Ignore cleanup errors
      }
      videoRef.current = null;
    }
    if (streamRef.current) {
      for (const track of streamRef.current.getTracks()) {
        track.stop();
      }
      streamRef.current = null;
    }
  }, []);

  const releaseWakeLock = useCallback(async () => {
    const sentinel = sentinelRef.current;
    sentinelRef.current = null;
    if (sentinel) {
      try {
        await sentinel.release();
      } catch {
        // Ignore release errors
      }
    }
  }, []);

  const startVideoFallback = useCallback(async (): Promise<boolean> => {
    if (videoRef.current && !videoRef.current.paused) {
      return true;
    }

    try {
      if (!videoRef.current) {
        const canvas = document.createElement('canvas');
        canvas.width = 2;
        canvas.height = 2;
        const ctx = canvas.getContext('2d');
        let tick = 0;
        const paintFrame = () => {
          if (!ctx) return;
          tick = (tick + 1) % 2;
          ctx.fillStyle = tick === 0 ? '#000000' : '#010101';
          ctx.fillRect(0, 0, 2, 2);
        };
        paintFrame();

        const captureFn =
          (canvas as HTMLCanvasElement & { captureStream?: (fps?: number) => MediaStream })
            .captureStream ||
          (canvas as HTMLCanvasElement & { mozCaptureStream?: (fps?: number) => MediaStream })
            .mozCaptureStream;

        if (!captureFn) {
          return false;
        }

        const stream = captureFn.call(canvas, 1);
        streamRef.current = stream;
        drawTimerRef.current = window.setInterval(paintFrame, 1000);

        const video = document.createElement('video');
        video.setAttribute('playsinline', '');
        video.setAttribute('webkit-playsinline', '');
        video.setAttribute('muted', '');
        video.setAttribute('aria-hidden', 'true');
        video.muted = true;
        video.playsInline = true;
        video.loop = true;
        video.autoplay = true;
        video.srcObject = stream;
        video.style.position = 'fixed';
        video.style.width = '1px';
        video.style.height = '1px';
        video.style.bottom = '0';
        video.style.right = '0';
        video.style.opacity = '0.001';
        video.style.pointerEvents = 'none';
        video.style.zIndex = '-1';
        document.body.appendChild(video);
        videoRef.current = video;
      }

      await videoRef.current.play();
      if (mountedRef.current) {
        setStatus('video-fallback');
      }
      return true;
    } catch {
      return false;
    }
  }, []);

  const ensureAwake = useCallback(async () => {
    if (!enabled || !mountedRef.current) return;
    if (document.visibilityState !== 'visible') return;

    if ('wakeLock' in navigator && navigator.wakeLock && (!sentinelRef.current || sentinelRef.current.released)) {
      try {
        const sentinel = await navigator.wakeLock.request('screen');
        if (!mountedRef.current || !enabled) {
          await sentinel.release().catch(() => undefined);
          return;
        }

        sentinelRef.current = sentinel;
        stopVideoFallback();
        setStatus('wake-lock');

        sentinel.addEventListener(
          'release',
          () => {
            if (sentinelRef.current === sentinel) {
              sentinelRef.current = null;
            }
            if (mountedRef.current && enabled && document.visibilityState === 'visible') {
              void ensureAwake();
            }
          },
          { once: true }
        );
        return;
      } catch {
        // Wake Lock blocked or unsupported; fall back to silent video loop
      }
    }

    if (sentinelRef.current && !sentinelRef.current.released) {
      setStatus('wake-lock');
      return;
    }

    const fallbackOk = await startVideoFallback();
    if (!fallbackOk && mountedRef.current) {
      setStatus('pending-gesture');
    }
  }, [enabled, startVideoFallback, stopVideoFallback]);

  useEffect(() => {
    mountedRef.current = true;
    if (!enabled) {
      setStatus('inactive');
      void releaseWakeLock();
      stopVideoFallback();
      return;
    }

    void ensureAwake();

    const handleVisibilityOrFocus = () => {
      if (document.visibilityState === 'visible') {
        void ensureAwake();
      }
    };

    const handleGesture = () => {
      if (!sentinelRef.current || sentinelRef.current.released) {
        void ensureAwake();
      } else if (videoRef.current && videoRef.current.paused) {
        void ensureAwake();
      }
    };

    document.addEventListener('visibilitychange', handleVisibilityOrFocus);
    window.addEventListener('focus', handleVisibilityOrFocus);
    window.addEventListener('pageshow', handleVisibilityOrFocus);
    window.addEventListener('pointerdown', handleGesture, { passive: true });
    window.addEventListener('touchstart', handleGesture, { passive: true });
    window.addEventListener('keydown', handleGesture);

    const watchdog = window.setInterval(() => {
      if (
        document.visibilityState === 'visible' &&
        (!sentinelRef.current || sentinelRef.current.released)
      ) {
        void ensureAwake();
      }
    }, 25000);

    return () => {
      mountedRef.current = false;
      window.clearInterval(watchdog);
      document.removeEventListener('visibilitychange', handleVisibilityOrFocus);
      window.removeEventListener('focus', handleVisibilityOrFocus);
      window.removeEventListener('pageshow', handleVisibilityOrFocus);
      window.removeEventListener('pointerdown', handleGesture);
      window.removeEventListener('touchstart', handleGesture);
      window.removeEventListener('keydown', handleGesture);
      void releaseWakeLock();
      stopVideoFallback();
    };
  }, [enabled, ensureAwake, releaseWakeLock, stopVideoFallback]);

  return status;
}
