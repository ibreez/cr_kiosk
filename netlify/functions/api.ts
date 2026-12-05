import serverless from 'serverless-http';
import { createExpressApp } from '../../src/app.ts';

let cachedHandler: ReturnType<typeof serverless> | null = null;

function getHandler() {
  if (!cachedHandler) {
    const app = createExpressApp({ serverless: true });
    cachedHandler = serverless(app, {
      binary: ['image/*', 'video/*', 'audio/*', 'application/octet-stream'],
    });
  }
  return cachedHandler;
}

export const handler = async (event: unknown, context: unknown) => {
  const fn = getHandler();
  return fn(event as Parameters<typeof fn>[0], context as Parameters<typeof fn>[1]);
};
