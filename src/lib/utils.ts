import { clsx, type ClassValue } from 'clsx';
import { twMerge } from 'tailwind-merge';

export function cn(...inputs: ClassValue[]) {
  return twMerge(clsx(inputs));
}

export function formatBytes(bytes: number): string {
  if (!Number.isFinite(bytes) || bytes <= 0) return '0 B';
  const units = ['B', 'KB', 'MB', 'GB'];
  const idx = Math.min(Math.floor(Math.log(bytes) / Math.log(1024)), units.length - 1);
  const val = bytes / Math.pow(1024, idx);
  return `${val.toFixed(idx === 0 ? 0 : 1)} ${units[idx]}`;
}

export function formatDuration(seconds: number | null | undefined): string {
  if (!seconds || seconds <= 0) return '—';
  const mins = Math.floor(seconds / 60);
  const secs = Math.round(seconds % 60);
  if (mins === 0) return `${secs}s`;
  return `${mins}m ${secs.toString().padStart(2, '0')}s`;
}

export function formatRelativeTime(iso: string | null | undefined): string {
  if (!iso) return 'Never';
  const diffSec = Math.round((Date.now() - new Date(iso).getTime()) / 1000);
  if (diffSec < 5) return 'Just now';
  if (diffSec < 60) return `${diffSec}s ago`;
  const mins = Math.floor(diffSec / 60);
  if (mins < 60) return `${mins}m ago`;
  const hrs = Math.floor(mins / 60);
  if (hrs < 24) return `${hrs}h ago`;
  return new Date(iso).toLocaleDateString();
}

export interface ExtractedMediaMeta {
  width: number | null;
  height: number | null;
  durationSec: number | null;
  thumbnailBlob: Blob | null;
}

export async function extractMediaFileMetadata(file: File): Promise<ExtractedMediaMeta> {
  const url = URL.createObjectURL(file);
  try {
    if (file.type.startsWith('image/')) {
      return await new Promise<ExtractedMediaMeta>((resolve) => {
        const img = new Image();
        img.onload = () => {
          const canvas = document.createElement('canvas');
          const maxW = 480;
          const scale = img.naturalWidth > maxW ? maxW / img.naturalWidth : 1;
          canvas.width = Math.max(1, Math.round(img.naturalWidth * scale));
          canvas.height = Math.max(1, Math.round(img.naturalHeight * scale));
          const ctx = canvas.getContext('2d');
          ctx?.drawImage(img, 0, 0, canvas.width, canvas.height);
          canvas.toBlob(
            (blob) => {
              resolve({
                width: img.naturalWidth,
                height: img.naturalHeight,
                durationSec: null,
                thumbnailBlob: blob,
              });
            },
            'image/jpeg',
            0.8
          );
        };
        img.onerror = () => resolve({ width: null, height: null, durationSec: null, thumbnailBlob: null });
        img.src = url;
      });
    }

    if (file.type.startsWith('video/')) {
      return await new Promise<ExtractedMediaMeta>((resolve) => {
        const video = document.createElement('video');
        video.preload = 'metadata';
        video.muted = true;
        video.playsInline = true;

        const finishFallback = () =>
          resolve({
            width: video.videoWidth || null,
            height: video.videoHeight || null,
            durationSec: Number.isFinite(video.duration) ? Math.round(video.duration) : null,
            thumbnailBlob: null,
          });

        const timer = window.setTimeout(finishFallback, 6000);

        video.onloadeddata = () => {
          const seekTo = Number.isFinite(video.duration) && video.duration > 1 ? Math.min(1, video.duration / 2) : 0;
          video.currentTime = seekTo;
        };

        video.onseeked = () => {
          window.clearTimeout(timer);
          try {
            const canvas = document.createElement('canvas');
            const w = video.videoWidth || 640;
            const h = video.videoHeight || 360;
            const scale = w > 480 ? 480 / w : 1;
            canvas.width = Math.max(1, Math.round(w * scale));
            canvas.height = Math.max(1, Math.round(h * scale));
            const ctx = canvas.getContext('2d');
            ctx?.drawImage(video, 0, 0, canvas.width, canvas.height);
            canvas.toBlob(
              (blob) => {
                resolve({
                  width: video.videoWidth || null,
                  height: video.videoHeight || null,
                  durationSec: Number.isFinite(video.duration) ? Math.round(video.duration) : null,
                  thumbnailBlob: blob,
                });
              },
              'image/jpeg',
              0.8
            );
          } catch {
            finishFallback();
          }
        };

        video.onerror = () => {
          window.clearTimeout(timer);
          resolve({ width: null, height: null, durationSec: null, thumbnailBlob: null });
        };

        video.src = url;
      });
    }

    return { width: null, height: null, durationSec: null, thumbnailBlob: null };
  } finally {
    window.setTimeout(() => URL.revokeObjectURL(url), 10000);
  }
}
