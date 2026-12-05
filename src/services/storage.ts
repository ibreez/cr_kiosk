import crypto from 'node:crypto';
import fs from 'node:fs';
import fsp from 'node:fs/promises';
import path from 'node:path';
import {
  DeleteObjectCommand,
  GetObjectCommand,
  HeadObjectCommand,
  ListObjectsV2Command,
  PutObjectCommand,
  S3Client,
} from '@aws-sdk/client-s3';
import { getSignedUrl } from '@aws-sdk/s3-request-presigner';
import type { Request, Response } from 'express';

export type StorageProviderKind = 'local' | 'r2' | 's3';

const isServerless = Boolean(
  process.env.NETLIFY ||
    process.env.AWS_LAMBDA_FUNCTION_NAME ||
    process.env.VERCEL
);

const SIGNING_SECRET =
  process.env.MEDIA_SIGNING_SECRET && process.env.MEDIA_SIGNING_SECRET.length >= 16
    ? process.env.MEDIA_SIGNING_SECRET
    : crypto.randomBytes(32).toString('hex');

const LOCAL_BASE_DIR = process.env.LOCAL_STORAGE_DIR
  ? path.resolve(process.cwd(), process.env.LOCAL_STORAGE_DIR)
  : isServerless
    ? '/tmp/bistroscreen-storage'
    : path.resolve(process.cwd(), './storage');

export class StorageConfigError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'StorageConfigError';
  }
}

export function getConfiguredProvider(): StorageProviderKind {
  const p = (process.env.STORAGE_PROVIDER || 'local').toLowerCase().trim();
  if (p === 'r2' || p === 's3') return p;
  return 'local';
}

function getNormalizedS3Config() {
  const provider = getConfiguredProvider();
  const bucket = process.env.S3_BUCKET?.trim() || '';
  const accessKeyId = process.env.S3_ACCESS_KEY_ID?.trim() || '';
  const secretAccessKey = process.env.S3_SECRET_ACCESS_KEY?.trim() || '';
  let endpoint = process.env.S3_ENDPOINT?.trim() || '';

  const isR2 = provider === 'r2' || endpoint.includes('.r2.cloudflarestorage.com');
  if (endpoint) {
    try {
      const parsed = new URL(endpoint);
      if (isR2 && parsed.pathname && parsed.pathname !== '/') {
        // Cloudflare R2 S3 endpoints must be origin-only (without trailing /<bucket>)
        endpoint = parsed.origin;
      }
    } catch {
      // Leave invalid endpoint as-is so SDK or validation reports it
    }
  }

  return { provider, bucket, accessKeyId, secretAccessKey, endpoint, isR2 };
}

export function getStorageCredentialWarning(): string | null {
  const cfg = getNormalizedS3Config();
  if (cfg.provider === 'local') return null;
  if (!cfg.bucket || !cfg.accessKeyId || !cfg.secretAccessKey) {
    return 'S3_BUCKET, S3_ACCESS_KEY_ID, or S3_SECRET_ACCESS_KEY is missing.';
  }
  if (cfg.isR2) {
    const problems: string[] = [];
    if (cfg.accessKeyId.length !== 32) {
      problems.push(`S3_ACCESS_KEY_ID must be 32 characters (currently ${cfg.accessKeyId.length})`);
    }
    if (cfg.secretAccessKey.length !== 64) {
      problems.push(
        `S3_SECRET_ACCESS_KEY must be 64 characters (currently ${cfg.secretAccessKey.length})`
      );
    }
    if (problems.length > 0) {
      return `Invalid Cloudflare R2 S3 credentials in this environment: ${problems.join(' and ')}. Update the environment secret(s) with the S3 credentials from Cloudflare R2 → Manage R2 API Tokens (not the 53-char Cloudflare API Token value).`;
    }
    if (cfg.accessKeyId === cfg.secretAccessKey) {
      return 'S3_ACCESS_KEY_ID and S3_SECRET_ACCESS_KEY are identical; set each to its separate R2 S3 credential.';
    }
  }
  return null;
}

function createS3Client(requireValid = true): S3Client | null {
  const cfg = getNormalizedS3Config();
  if (cfg.provider === 'local') return null;

  if (!cfg.accessKeyId || !cfg.secretAccessKey || !cfg.bucket) {
    return null;
  }

  if (requireValid) {
    const warning = getStorageCredentialWarning();
    if (warning) {
      throw new StorageConfigError(warning);
    }
  }

  return new S3Client({
    region: process.env.S3_REGION?.trim() || 'auto',
    endpoint: cfg.endpoint || undefined,
    credentials: {
      accessKeyId: cfg.accessKeyId,
      secretAccessKey: cfg.secretAccessKey,
    },
    forcePathStyle: cfg.isR2,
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
  const cfg = getNormalizedS3Config();
  const s3 = createS3Client(true);

  if (s3 && (cfg.provider === 'r2' || cfg.provider === 's3') && cfg.bucket) {
    await s3.send(
      new PutObjectCommand({
        Bucket: cfg.bucket,
        Key: storageKey,
        Body: buffer,
        ContentType: contentType,
      })
    );
    return { provider: cfg.provider, storageKey };
  }

  const targetPath = safeLocalPath(storageKey);
  await fsp.mkdir(path.dirname(targetPath), { recursive: true });
  await fsp.writeFile(targetPath, buffer);
  return { provider: 'local', storageKey };
}

export async function createPresignedUploadUrl(
  storageKey: string,
  contentType: string,
  ttlSec = 900
): Promise<{ provider: StorageProviderKind; uploadUrl: string } | null> {
  const cfg = getNormalizedS3Config();
  const s3 = createS3Client(true);
  if (!s3 || cfg.provider === 'local' || !cfg.bucket) {
    return null;
  }
  const cmd = new PutObjectCommand({
    Bucket: cfg.bucket,
    Key: storageKey,
    ContentType: contentType,
  });
  const uploadUrl = await getSignedUrl(s3, cmd, { expiresIn: ttlSec });
  return { provider: cfg.provider, uploadUrl };
}

export async function readS3ObjectHeader(
  storageKey: string
): Promise<{ contentLength: number; headerBytes: Buffer } | null> {
  const cfg = getNormalizedS3Config();
  const s3 = createS3Client(true);
  if (!s3 || !cfg.bucket) return null;

  const head = await s3.send(
    new HeadObjectCommand({
      Bucket: cfg.bucket,
      Key: storageKey,
    })
  );
  const contentLength = Number(head.ContentLength || 0);

  const obj = await s3.send(
    new GetObjectCommand({
      Bucket: cfg.bucket,
      Key: storageKey,
      Range: 'bytes=0-63',
    })
  );

  const bytes = obj.Body ? await obj.Body.transformToByteArray() : new Uint8Array(0);
  return {
    contentLength,
    headerBytes: Buffer.from(bytes),
  };
}

export async function deleteMediaObject(
  provider: string,
  storageKey: string | null | undefined
): Promise<void> {
  if (!storageKey) return;

  const cfg = getNormalizedS3Config();
  if ((provider === 'r2' || provider === 's3') && cfg.bucket) {
    const s3 = createS3Client(true);
    if (s3) {
      await s3.send(
        new DeleteObjectCommand({
          Bucket: cfg.bucket,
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
  const cfg = getNormalizedS3Config();
  if ((provider === 'r2' || provider === 's3') && cfg.bucket) {
    const s3 = createS3Client(false);
    if (s3) {
      const cmd = new GetObjectCommand({
        Bucket: cfg.bucket,
        Key: storageKey,
        ResponseContentType: mimeType,
      });
      return getSignedUrl(s3, cmd, { expiresIn: ttlSec });
    }
  }

  const token = createLocalSignedToken(storageKey, mimeType, ttlSec);
  return `/api/storage/signed/${encodeURIComponent(token)}`;
}

async function streamFileWithRange(
  filePath: string,
  mimeType: string,
  req: Request,
  res: Response
) {
  let stat: fs.Stats;
  try {
    stat = await fsp.stat(filePath);
  } catch {
    return res.status(404).json({ error: 'Media asset not found in storage' });
  }

  const totalSize = stat.size;
  const range = req.headers.range;

  res.setHeader('Accept-Ranges', 'bytes');
  res.setHeader('Content-Type', mimeType);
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

  return streamFileWithRange(filePath, verified.mimeType, req, res);
}

export async function deliverMediaObjectToResponse(
  provider: string,
  storageKey: string,
  mimeType: string,
  fileSizeBytes: number,
  req: Request,
  res: Response
) {
  const cfg = getNormalizedS3Config();
  if ((provider === 'r2' || provider === 's3') && cfg.bucket) {
    if (isServerless && fileSizeBytes > 4 * 1024 * 1024) {
      if (req.query.proxy === '1') {
        return res.status(413).json({
          error:
            'File exceeds serverless 4 MB proxy limit. Enable GET/HEAD CORS on your R2/S3 bucket for direct kiosk caching.',
        });
      }
      const signedUrl = await getSignedDownloadUrl(provider, storageKey, mimeType, 900);
      return res.redirect(302, signedUrl);
    }

    const s3 = createS3Client(true);
    if (!s3) {
      return res.status(503).json({ error: 'Cloud storage client is not configured.' });
    }

    const range = typeof req.headers.range === 'string' ? req.headers.range : undefined;
    const obj = await s3.send(
      new GetObjectCommand({
        Bucket: cfg.bucket,
        Key: storageKey,
        ...(range ? { Range: range } : {}),
      })
    );

    const bytes = obj.Body ? await obj.Body.transformToByteArray() : new Uint8Array(0);
    const buffer = Buffer.from(bytes);

    res.setHeader('Accept-Ranges', 'bytes');
    res.setHeader('Content-Type', mimeType || obj.ContentType || 'application/octet-stream');
    res.setHeader('Cache-Control', 'private, max-age=300');

    if (range && obj.ContentRange) {
      res.status(206);
      res.setHeader('Content-Range', obj.ContentRange);
      res.setHeader('Content-Length', String(buffer.byteLength));
    } else {
      res.status(200);
      res.setHeader('Content-Length', String(buffer.byteLength));
    }
    return res.send(buffer);
  }

  let filePath: string;
  try {
    filePath = safeLocalPath(storageKey);
  } catch {
    return res.status(400).json({ error: 'Invalid media key' });
  }
  return streamFileWithRange(filePath, mimeType, req, res);
}

export interface StorageDiagnosticResult {
  ok: boolean;
  provider: StorageProviderKind;
  bucket: string | null;
  endpoint: string | null;
  region: string;
  credentialWarning: string | null;
  keyCountSample: number | null;
  isTruncated: boolean | null;
  latencyMs: number;
  errorName: string | null;
  errorCode: string | null;
  httpStatusCode: number | null;
  errorMessage: string | null;
  checkedAt: string;
}

export async function verifyS3BucketConnection(): Promise<StorageDiagnosticResult> {
  const cfg = getNormalizedS3Config();
  const region = process.env.S3_REGION?.trim() || 'auto';
  const credentialWarning = getStorageCredentialWarning();
  const checkedAt = new Date().toISOString();

  if (cfg.provider === 'local') {
    return {
      ok: true,
      provider: 'local',
      bucket: null,
      endpoint: null,
      region: 'local',
      credentialWarning: null,
      keyCountSample: null,
      isTruncated: null,
      latencyMs: 0,
      errorName: null,
      errorCode: null,
      httpStatusCode: null,
      errorMessage: null,
      checkedAt,
    };
  }

  if (!cfg.bucket || !cfg.accessKeyId || !cfg.secretAccessKey) {
    return {
      ok: false,
      provider: cfg.provider,
      bucket: cfg.bucket || null,
      endpoint: cfg.endpoint || null,
      region,
      credentialWarning,
      keyCountSample: null,
      isTruncated: null,
      latencyMs: 0,
      errorName: 'MissingConfiguration',
      errorCode: 'MISSING_CONFIG',
      httpStatusCode: null,
      errorMessage: credentialWarning || 'S3_BUCKET, S3_ACCESS_KEY_ID, or S3_SECRET_ACCESS_KEY is missing.',
      checkedAt,
    };
  }

  const s3 = createS3Client(false);
  if (!s3) {
    return {
      ok: false,
      provider: cfg.provider,
      bucket: cfg.bucket,
      endpoint: cfg.endpoint || null,
      region,
      credentialWarning,
      keyCountSample: null,
      isTruncated: null,
      latencyMs: 0,
      errorName: 'ClientInitializationError',
      errorCode: 'CLIENT_INIT_FAILED',
      httpStatusCode: null,
      errorMessage: 'Unable to initialize S3 client with the configured settings.',
      checkedAt,
    };
  }

  const startedAt = Date.now();
  try {
    const response = await s3.send(
      new ListObjectsV2Command({
        Bucket: cfg.bucket,
        MaxKeys: 5,
      }),
      { abortSignal: AbortSignal.timeout(10000) }
    );
    return {
      ok: true,
      provider: cfg.provider,
      bucket: cfg.bucket,
      endpoint: cfg.endpoint || null,
      region,
      credentialWarning,
      keyCountSample: response.KeyCount ?? response.Contents?.length ?? 0,
      isTruncated: Boolean(response.IsTruncated),
      latencyMs: Date.now() - startedAt,
      errorName: null,
      errorCode: null,
      httpStatusCode: response.$metadata?.httpStatusCode ?? 200,
      errorMessage: null,
      checkedAt,
    };
  } catch (err: unknown) {
    const sdkErr = err as {
      name?: unknown;
      Code?: unknown;
      code?: unknown;
      message?: unknown;
      $metadata?: { httpStatusCode?: number };
    };
    const errorName = typeof sdkErr?.name === 'string' ? sdkErr.name : 'S3ConnectionError';
    const rawCode = sdkErr?.Code ?? sdkErr?.code;
    const errorCode = typeof rawCode === 'string' ? rawCode : null;
    const httpStatusCode =
      typeof sdkErr?.$metadata?.httpStatusCode === 'number'
        ? sdkErr.$metadata.httpStatusCode
        : null;
    const errorMessage =
      typeof sdkErr?.message === 'string'
        ? sdkErr.message
        : err instanceof Error
          ? err.message
          : 'Unknown S3 connection error';

    return {
      ok: false,
      provider: cfg.provider,
      bucket: cfg.bucket,
      endpoint: cfg.endpoint || null,
      region,
      credentialWarning,
      keyCountSample: null,
      isTruncated: null,
      latencyMs: Date.now() - startedAt,
      errorName,
      errorCode,
      httpStatusCode,
      errorMessage,
      checkedAt,
    };
  }
}

export function getStorageStatusSummary() {
  const cfg = getNormalizedS3Config();
  const bucketConfigured = cfg.provider !== 'local' ? Boolean(cfg.bucket) : true;
  const credentialWarning = getStorageCredentialWarning();
  return {
    provider: cfg.provider,
    bucketConfigured,
    localDir: cfg.provider === 'local' ? LOCAL_BASE_DIR : null,
    serverless: isServerless,
    persistentMediaReady: !isServerless || (cfg.provider !== 'local' && bucketConfigured && !credentialWarning),
    signingSecretConfigured: Boolean(
      process.env.MEDIA_SIGNING_SECRET && process.env.MEDIA_SIGNING_SECRET.length >= 16
    ),
    credentialWarning,
  };
}
