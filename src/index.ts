import { existsSync, readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { serve } from '@hono/node-server';
import pino from 'pino';
import { createApp } from './app.js';
import { loadConfig } from './config.js';

const log = pino();

function readReleaseSha(): string | undefined {
  const file = fileURLToPath(new URL('../release.json', import.meta.url));
  if (!existsSync(file)) return undefined;
  const parsed: unknown = JSON.parse(readFileSync(file, 'utf8'));
  if (typeof parsed === 'object' && parsed !== null && 'sha' in parsed && typeof parsed.sha === 'string') {
    return parsed.sha;
  }
  return undefined;
}

const config = loadConfig({ ...process.env, RELEASE_SHA: process.env.RELEASE_SHA ?? readReleaseSha() });
const app = createApp({ config, db: null, now: () => new Date() });

const server = serve({ fetch: app.fetch, hostname: '127.0.0.1', port: config.port }, (info) => {
  log.info({ port: info.port, sha: config.releaseSha }, 'listening');
});

process.on('SIGTERM', () => {
  server.close(() => process.exit(0));
});
