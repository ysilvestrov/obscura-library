import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import pino from 'pino';
import { afterAll, describe, expect, it } from 'vitest';
import { createApp } from '../src/app.js';
import { loadConfig } from '../src/config.js';
import { openDb } from '../src/storage/db.js';
import { FileStore } from '../src/storage/files.js';
import { REPO_PUBLIC } from './site/app.js';

const hex64 = 'cd'.repeat(32);
const env = {
  DATA_DIR: '/tmp/x',
  PUBLISH_TOKEN: hex64,
  AGE_SECRET: hex64,
  PUBLIC_BASE_URL: 'https://obscurabooks.com',
};

const db = openDb(':memory:');
const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'obscura-health-'));
const files = new FileStore(path.join(dir, 'files'));
const log = pino({ enabled: false });
afterAll(() => {
  db.close();
  fs.rmSync(dir, { recursive: true, force: true });
});

describe('GET /health', () => {
  it('reports ok and the release sha', async () => {
    const config = loadConfig({ ...env, RELEASE_SHA: 'a'.repeat(40) });
    const app = createApp({ config, db, files, log, now: () => new Date(0), publicDir: REPO_PUBLIC });
    const res = await app.request('/health');
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({ status: 'ok', sha: 'a'.repeat(40) });
  });

  it('reports a null sha when the release is unknown', async () => {
    const app = createApp({ config: loadConfig(env), db, files, log, now: () => new Date(0), publicDir: REPO_PUBLIC });
    const res = await app.request('/health');
    expect(await res.json()).toEqual({ status: 'ok', sha: null });
  });
});
