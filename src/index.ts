import { mkdirSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { serve } from '@hono/node-server';
import pino from 'pino';
import { createApp } from './app.js';
import { loadConfig } from './config.js';
import { readReleaseSha } from './release.js';
import { openDb } from './storage/db.js';

const log = pino();

const releaseFile = fileURLToPath(new URL('../release.json', import.meta.url));
const config = loadConfig({ ...process.env, RELEASE_SHA: process.env.RELEASE_SHA ?? readReleaseSha(releaseFile) });
mkdirSync(config.dataDir, { recursive: true });
const db = openDb(path.join(config.dataDir, 'library.db'));
const app = createApp({ config, db, now: () => new Date() });

const server = serve({ fetch: app.fetch, hostname: '127.0.0.1', port: config.port }, (info) => {
  log.info({ port: info.port, sha: config.releaseSha }, 'listening');
});

process.on('SIGTERM', () => {
  if ('closeIdleConnections' in server) server.closeIdleConnections();
  server.close(() => {
    db.close();
    process.exit(0);
  });
});
