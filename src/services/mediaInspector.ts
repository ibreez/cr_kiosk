import crypto from 'node:crypto';
import path from 'node:path';

export const ALLOWED_MEDIA_MIME_TYPES: Record<
  string,
  { mediaType: 'image' | 'video'; ext: string }
> = {
  'image/jpeg': { mediaType: 'image', ext: '.jpg' },
  'image/jpg': { mediaType: 'image', ext: '.jpg' },
  'image/png': { mediaType: 'image', ext: '.png' },
  'image/webp': { mediaType: 'image', ext: '.webp' },
  'video/mp4': { mediaType: 'video', ext: '.mp4' },
  'video/webm': { mediaType: 'video', ext: '.webm' },
};

const ALLOWED_EXTENSIONS = new Set(['.jpg', '.jpeg', '.png', '.webp', '.mp4', '.webm']);

export function validateMediaFileHeader(
  buffer: Buffer,
  mimeType: string,
  originalName: string
): { valid: boolean; normalizedMime: string; mediaType: 'image' | 'video'; ext: string; reason?: string } {
  const normalizedMime = mimeType.toLowerCase().trim();
  const mapped = ALLOWED_MEDIA_MIME_TYPES[normalizedMime];
  const ext = path.extname(originalName).toLowerCase();

  if (!mapped || !ALLOWED_EXTENSIONS.has(ext)) {
    return {
      valid: false,
      normalizedMime,
      mediaType: 'image',
      ext,
      reason: 'Unsupported file type. Allowed formats: MP4, WebM, JPG, JPEG, PNG, WebP.',
    };
  }

  if (buffer.length < 12) {
    return {
      valid: false,
      normalizedMime,
      mediaType: mapped.mediaType,
      ext: mapped.ext,
      reason: 'File is empty or corrupted.',
    };
  }

  // Magic-byte signature verification
  if (mapped.ext === '.png') {
    const isPng =
      buffer[0] === 0x89 && buffer[1] === 0x50 && buffer[2] === 0x4e && buffer[3] === 0x47;
    if (!isPng) {
      return { valid: false, normalizedMime, mediaType: 'image', ext: '.png', reason: 'Invalid PNG signature.' };
    }
  } else if (mapped.ext === '.jpg') {
    const isJpeg = buffer[0] === 0xff && buffer[1] === 0xd8 && buffer[2] === 0xff;
    if (!isJpeg) {
      return { valid: false, normalizedMime, mediaType: 'image', ext: '.jpg', reason: 'Invalid JPEG signature.' };
    }
  } else if (mapped.ext === '.webp') {
    const isWebp =
      buffer.subarray(0, 4).toString('ascii') === 'RIFF' &&
      buffer.subarray(8, 12).toString('ascii') === 'WEBP';
    if (!isWebp) {
      return { valid: false, normalizedMime, mediaType: 'image', ext: '.webp', reason: 'Invalid WebP signature.' };
    }
  } else if (mapped.ext === '.mp4') {
    const hasFtyp = buffer.subarray(4, 8).toString('ascii') === 'ftyp';
    if (!hasFtyp) {
      return { valid: false, normalizedMime, mediaType: 'video', ext: '.mp4', reason: 'Invalid MP4 container signature.' };
    }
  } else if (mapped.ext === '.webm') {
    const isEbml =
      buffer[0] === 0x1a && buffer[1] === 0x45 && buffer[2] === 0xdf && buffer[3] === 0xa3;
    if (!isEbml) {
      return { valid: false, normalizedMime, mediaType: 'video', ext: '.webm', reason: 'Invalid WebM container signature.' };
    }
  }

  return {
    valid: true,
    normalizedMime: normalizedMime === 'image/jpg' ? 'image/jpeg' : normalizedMime,
    mediaType: mapped.mediaType,
    ext: mapped.ext,
  };
}

export function computeSha256(buffer: Buffer): string {
  return crypto.createHash('sha256').update(buffer).digest('hex');
}

export function parseImageDimensions(
  buffer: Buffer,
  ext: string
): { width: number | null; height: number | null } {
  try {
    if (ext === '.png' && buffer.length >= 24) {
      return {
        width: buffer.readUInt32BE(16),
        height: buffer.readUInt32BE(20),
      };
    }

    if (ext === '.jpg') {
      let offset = 2;
      while (offset + 9 < buffer.length) {
        if (buffer[offset] !== 0xff) break;
        const marker = buffer[offset + 1];
        if (marker === 0xc0 || marker === 0xc1 || marker === 0xc2) {
          return {
            height: buffer.readUInt16BE(offset + 5),
            width: buffer.readUInt16BE(offset + 7),
          };
        }
        const segLen = buffer.readUInt16BE(offset + 2);
        if (segLen < 2) break;
        offset += 2 + segLen;
      }
    }

    if (ext === '.webp' && buffer.length >= 30) {
      const chunkHeader = buffer.subarray(12, 16).toString('ascii');
      if (chunkHeader === 'VP8 ' && buffer.length >= 30) {
        return {
          width: buffer.readUInt16LE(26) & 0x3fff,
          height: buffer.readUInt16LE(28) & 0x3fff,
        };
      }
      if (chunkHeader === 'VP8L' && buffer.length >= 25) {
        const b0 = buffer[21];
        const b1 = buffer[22];
        const b2 = buffer[23];
        const b3 = buffer[24];
        return {
          width: 1 + (((b1 & 0x3f) << 8) | b0),
          height: 1 + (((b3 & 0x0f) << 10) | (b2 << 2) | ((b1 & 0xc0) >> 6)),
        };
      }
      if (chunkHeader === 'VP8X' && buffer.length >= 30) {
        return {
          width: 1 + (buffer[24] | (buffer[25] << 8) | (buffer[26] << 16)),
          height: 1 + (buffer[27] | (buffer[28] << 8) | (buffer[29] << 16)),
        };
      }
    }
  } catch {
    return { width: null, height: null };
  }
  return { width: null, height: null };
}
