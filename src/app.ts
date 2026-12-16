import type { DatabaseSync } from 'node:sqlite';
import { Hono } from 'hono';
import type { Logger } from 'pino';
import type { Config } from './config.js';
import { registerPublishRoutes } from './publish/routes.js';
import type { FileStore } from './storage/files.js';

export interface AppDeps {
  config: Config;
  db: DatabaseSync;
  files: FileStore;
  log: Logger;
  now(): Date;
}

export function createApp(deps: AppDeps): Hono {
  const app = new Hono();
  app.get('/health', (c) => c.json({ status: 'ok', sha: deps.config.releaseSha }));
  registerPublishRoutes(app, deps);
  return app;
}
