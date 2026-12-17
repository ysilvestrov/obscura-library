import type { DatabaseSync } from 'node:sqlite';
import { Hono } from 'hono';
import { HTTPException } from 'hono/http-exception';
import type { Logger } from 'pino';
import type { Config } from './config.js';
import { registerPublishRoutes } from './publish/routes.js';
import { isCorePath } from './site/headers.js';
import { registerSite } from './site/index.js';
import { renderServerError } from './site/pages.js';
import type { FileStore } from './storage/files.js';

export interface AppDeps {
  config: Config;
  db: DatabaseSync;
  files: FileStore;
  log: Logger;
  now(): Date;
  // Directory with the files /static serves (site.css, icons); defaults to dist/public next to the compiled site.
  publicDir?: string;
}

export function createApp(deps: AppDeps): Hono {
  const app = new Hono();
  // An HTTPException is a deliberate answer and keeps its response. Any other error a
  // handler did not answer itself: the message only in the log, a fixed JSON body for the
  // API and /health, the HTML error page for the site.
  app.onError((err, c) => {
    if (err instanceof HTTPException) return err.getResponse();
    deps.log.error({ event: 'request_failed', error: err.message });
    return isCorePath(c.req.path) ? c.json({ error: 'internal' }, 500) : renderServerError(c);
  });
  app.get('/health', (c) => c.json({ status: 'ok', sha: deps.config.releaseSha }));
  registerPublishRoutes(app, deps);
  registerSite(app, deps);
  return app;
}
