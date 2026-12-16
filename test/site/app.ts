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
export const ENV = {
  DATA_DIR: '/tmp/x',
  PUBLISH_TOKEN: hex64,
  AGE_SECRET: hex64,
  PUBLIC_BASE_URL: 'https://obscurabooks.com',
};

export interface LogLine {
  event: string;
  error: string;
}

// A site app over an empty in-memory database, with the repository's public/ and a log
// that records each error line. No book is published, so the files directory stays empty
// and close() removes it and its parent one level at a time.
export function siteApp(env: Record<string, string> = ENV) {
  const db = openDb(':memory:');
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'obscura-site-'));
  const filesDir = path.join(dir, 'files');
  const lines: LogLine[] = [];
  const log = pino({ level: 'error' }, { write: (s: string) => lines.push(JSON.parse(s)) });
  const app = createApp({
    config: loadConfig(env),
    db,
    files: new FileStore(filesDir),
    log,
    now: () => new Date(0),
    publicDir: REPO_PUBLIC,
  });
  const close = () => {
    db.close();
    fs.rmdirSync(filesDir);
    fs.rmdirSync(dir);
  };
  return { app, lines, close };
}
