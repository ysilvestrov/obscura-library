import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import pino from 'pino';
import { createApp } from '../../src/app.js';
import { loadConfig } from '../../src/config.js';
import { openDb } from '../../src/storage/db.js';
import { FileStore } from '../../src/storage/files.js';

export const REPO_PUBLIC = fileURLToPath(new URL('../../public', import.meta.url));

const hex64 = 'ef'.repeat(32);
export const PUBLISH_TOKEN = hex64;
// DATA_DIR is set by siteApp to its own temporary directory.
export const ENV = {
  PUBLISH_TOKEN,
  AGE_SECRET: hex64,
  PUBLIC_BASE_URL: 'https://obscurabooks.com',
};

export interface LogLine {
  event: string;
  error: string;
}

// A site app over an empty in-memory database, with the repository's public/, files in a
// temporary directory and a log that records each error line. The clock starts at the epoch
// and moves only through tick() (a minute unless told otherwise), which publish() in fixtures.ts calls before each request, so
// the publish rate limit (10 a minute) never trips and each book gets its own published_at.
export function siteApp(env: Record<string, string> = ENV) {
  const db = openDb(':memory:');
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'obscura-site-'));
  const lines: LogLine[] = [];
  const log = pino({ level: 'error' }, { write: (s: string) => lines.push(JSON.parse(s)) });
  let clock = 0;
  const files = new FileStore(path.join(dir, 'files'));
  const app = createApp({
    config: loadConfig({ ...env, DATA_DIR: dir }),
    db,
    files,
    log,
    now: () => new Date(clock),
    publicDir: REPO_PUBLIC,
  });
  const tick = (ms = 60_000) => {
    clock += ms;
  };
  const close = () => {
    db.close();
    fs.rmSync(dir, { recursive: true, force: true });
  };
  return { app, db, files, lines, tick, close };
}
