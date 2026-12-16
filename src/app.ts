import type { DatabaseSync } from 'node:sqlite';
import { Hono } from 'hono';
import type { Config } from './config.js';

export interface AppDeps {
  config: Config;
  db: DatabaseSync | null;
  now(): Date;
}

export function createApp(deps: AppDeps): Hono {
  const app = new Hono();
  app.get('/health', (c) => c.json({ status: 'ok', sha: deps.config.releaseSha }));
  return app;
}
