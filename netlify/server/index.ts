import type { Config } from '@netlify/server';
import { createApiServer } from '../../src/app-server.ts';

export const config: Config = {
  path: ['/api/*', '/socket.io/*'],
};

export default createApiServer({ onNetlify: true }).httpServer;
