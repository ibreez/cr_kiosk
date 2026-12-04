import crypto from 'node:crypto';
import fs from 'node:fs';
import fsp from 'node:fs/promises';
import path from 'node:path';
import {
  DeleteObjectCommand,
  GetObjectCommand,
  PutObjectCommand,
  S3Client,
} from '@aws-sdk/client-s3';
import { getSignedUrl } from '@aws-sdk/s3-request-presigner';
import type { Request, Response } from 'express';

export type StorageProviderKind = 'local' | 'r2' | 's3';

const SIGNING_SECRET =
  process.env.MEDIA_SIGNING_SECRET && process.env.MEDIA_SIGNING_SECRET.length >= 16
    ? process.env.MEDIA_SIGNING_SECRET
    : crypto.randomBytes(32).toString('hex');

const LOCAL_BASE_DIR = path.resolve(process.cwd(), process.env.LOCAL_STORAGE_DIR || './storage');

function getConfiguredProvider(): StorageProviderKind {
  const p = (process.env.STORAGE_PROVIDER || 'local').toLowerCase();
  if (p === 'r2' || p === 's3') return p;
  return 'local';
}

function createS3Client(): S3Client | null {
  const provider = getConfiguredProvider();
  if (provider === 'local') return null;

  const accessKeyId = process.env.S3_ACCESS_KEY_ID;
  const secretAccessKey = process.env.S3_SECRET_ACCESS_KEY;
  const bucket = process.env.S3_BUCKET;
  if (!accessKeyId || !secretAccessKey || !bucket) {
    return null;
  }

  return new S3Client({
    region: process.env.S3_REGION || 'auto',
    endpoint: process.env.S3_ENDPOINT || undefined,
    credentials: {
      accessKeyId,
      secretAccessKey,
    },
    forcePathStyle: provider === 'r2',
  });
}

function safeLocalPath(storageKey: string): string {
  const cleaned = storageKey.replace(/^\/+/, '');
  const resolved = path.resolve(LOCAL_BASE_DIR, cleaned);
  if (!resolved.startsWith(LOCAL_BASE_DIR + path.sep)) {
    throw new Error('Invalid storage path traversal attempt.');
  }
  return resolved;
}

export async function storeMediaObject(
  storageKey: string,
  buffer: Buffer,
  contentType: string
): Promise<{ provider: StorageProviderKind; storageKey: string }> {
  const provider = getConfiguredProvider();
  const s3 = createS3Client();

  if (s3 && (provider === 'r2' || provider === 's3')) {
    await s3.send(
      new PutObjectCommand({
        Bucket: process.env.S3_BUCKET!,
        Key: storageKey,
        Body: buffer,
        ContentType: contentType,
      })
    );
    return { provider, storageKey };
  }

  const targetPath = safeLocalPath(storageKey);
  await fsp.mkdir(path.dirname(targetPath), { recursive: true });
  await fsp.writeFile(targetPath, buffer);
  return { provider: 'local', storageKey };
}

export async function deleteMediaObject(
  provider: string,
  storageKey: string | null | undefined
): Promise<void> {
  if (!storageKey) return;

  if ((provider === 'r2' || provider === 's3') && process.env.S3_BUCKET) {
    const s3 = createS3Client();
    if (s3) {
      await s3.send(
        new DeleteObjectCommand({
          Bucket: process.env.S3_BUCKET,
          Key: storageKey,
        })
      );
      return;
    }
  }

  const targetPath = safeLocalPath(storageKey);
  await fsp.rm(targetPath, { force: true });
}

export function createLocalSignedToken(
  storageKey: string,
  mimeType: string,
  ttlSec = 900
): string {
  const exp = Math.floor(Date.now() / 1000) + ttlSec;
  const payload = Buffer.from(JSON.stringify({ k: storageKey, m: mimeType, exp })).toString(
    'base64url'
  );
  const sig = crypto.createHmac('sha256', SIGNING_SECRET).update(payload).digest('base64url');
  return `${payload}.${sig}`;
}

export function verifyLocalSignedToken(
  token: string
): { storageKey: string; mimeType: string } | null {
  const parts = token.split('.');
  if (parts.length !== 2) return null;
  const [payload, sig] = parts;
  const expectedSig = crypto
    .createHmac('sha256', SIGNING_SECRET)
    .update(payload)
    .digest('base64url');

  const a = Buffer.from(sig);
  const b = Buffer.from(expectedSig);
  if (a.length !== b.length || !crypto.timingSafeEqual(a, b)) {
    return null;
  }

  try {
    const decoded = JSON.parse(Buffer.from(payload, 'base64url').toString('utf8')) as {
      k: string;
      m: string;
      exp: number;
    };
    if (!decoded.k || !decoded.exp || decoded.exp < Math.floor(Date.now() / 1000)) {
      return null;
    }
    return { storageKey: decoded.k, mimeType: decoded.m || 'application/octet-stream' };
  } catch {
    return null;
  }
}

export async function getSignedDownloadUrl(
  provider: string,
  storageKey: string,
  mimeType: string,
  ttlSec = 900
): Promise<string> {
  if ((provider === 'r2' || provider === 's3') && process.env.S3_BUCKET) {
    const s3 = createS3Client();
    if (s3) {
      const cmd = new GetObjectCommand({
        Bucket: process.env.S3_BUCKET,
        Key: storageKey,
        ResponseContentType: mimeType,
      });
      return getSignedUrl(s3, cmd, { expiresIn: ttlSec });
    }
  }

  const token = createLocalSignedToken(storageKey, mimeType, ttlSec);
  return `/api/storage/signed/${encodeURIComponent(token)}`;
}

export async function streamLocalSignedMedia(req: Request, res: Response) {
  const rawToken = String(req.params.token || '');
  const verified = verifyLocalSignedToken(rawToken);
  if (!verified) {
    return res.status(403).json({ error: 'Invalid or expired media download signature' });
  }

  let filePath: string;
  try {
    filePath = safeLocalPath(verified.storageKey);
  } catch {
    return res.status(400).json({ error: 'Invalid media key' });
  }

  let stat: fs.Stats;
  try {
    stat = await fsp.stat(filePath);
  } catch {
    return res.status(404).json({ error: 'Media asset not found in storage' });
  }

  const totalSize = stat.size;
  const range = req.headers.range;

  res.setHeader('Accept-Ranges', 'bytes');
  res.setHeader('Content-Type', verified.mimeType);
  res.setHeader('Cache-Control', 'private, max-age=300');

  if (range) {
    const match = /^bytes=(\d*)-(\d*)$/.exec(range);
    if (!match) {
      res.status(416).setHeader('Content-Range', `bytes */${totalSize}`).end();
      return;
    }
    const start = match[1] ? parseInt(match[1], 10) : 0;
    const end = match[2] ? Math.min(parseInt(match[2], 10), totalSize - 1) : totalSize - 1;
    if (start >= totalSize || start > end) {
      res.status(416).setHeader('Content-Range', `bytes */${totalSize}`).end();
      return;
    }

    res.status(206);
    res.setHeader('Content-Range', `bytes ${start}-${end}/${totalSize}`);
    res.setHeader('Content-Length', String(end - start + 1));
    fs.createReadStream(filePath, { start, end }).pipe(res);
    return;
  }

  res.status(200);
  res.setHeader('Content-Length', String(totalSize));
  fs.createReadStream(filePath).pipe(res);
}

export function getStorageStatusSummary() {
  const provider = getConfiguredProvider();
  return {
    provider,
    bucketConfigured: provider !== 'local' ? Boolean(process.env.S3_BUCKET) : true,
    localDir: provider === 'local' ? LOCAL_BASE_DIR : null,
  };
}
