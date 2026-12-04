import { once } from 'node:events';
import type { AddressInfo } from 'node:net';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import netlifyServer, { config } from '../netlify/server/index.ts';
import { adminAuth } from '../src/lib/firebase-admin.ts';

describe('Netlify API server', () => {
  let baseUrl: string;

  beforeAll(async () => {
    netlifyServer.listen(0, '127.0.0.1');
    await once(netlifyServer, 'listening');
    baseUrl = `http://127.0.0.1:${(netlifyServer.address() as AddressInfo).port}`;
  });

  afterAll(async () => {
    await new Promise<void>((resolve, reject) => {
      netlifyServer.close((error) => error ? reject(error) : resolve());
    });
  });

  it('serves health checks and requires authentication on the profile route', async () => {
    expect(config.path).toEqual(['/api/*', '/socket.io/*']);

    const health = await fetch(`${baseUrl}/api/health`);
    expect(health.status).toBe(200);
    expect(await health.json()).toMatchObject({ status: 'ok' });

    const profile = await fetch(`${baseUrl}/api/admin/me`);
    expect(profile.status).toBe(401);
    expect(await profile.json()).toMatchObject({ error: 'Unauthorized: Missing bearer token' });
  });

  it('rejects unverified accounts before provisioning an administrator profile', async () => {
    const verifyIdToken = vi.spyOn(adminAuth, 'verifyIdToken').mockResolvedValue({
      aud: 'test-project',
      auth_time: 1,
      exp: 2,
      firebase: { identities: {}, sign_in_provider: 'google.com' },
      iat: 1,
      iss: 'test-project',
      sub: 'test-user',
      uid: 'test-user',
      email: 'admin@example.test',
      email_verified: false,
    });

    try {
      const profile = await fetch(`${baseUrl}/api/admin/me`, {
        headers: { Authorization: 'Bearer test-token' },
      });
      expect(profile.status).toBe(403);
    } finally {
      verifyIdToken.mockRestore();
    }
  });
});
