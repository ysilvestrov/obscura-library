import { existsSync, readFileSync } from 'node:fs';

// Reads `sha` from release.json. A missing, unreadable or corrupt file means the
// release is unknown (`/health` reports `sha: null`); it never stops the server.
export function readReleaseSha(file: string): string | undefined {
  if (!existsSync(file)) return undefined;
  let parsed: unknown;
  try {
    parsed = JSON.parse(readFileSync(file, 'utf8'));
  } catch {
    return undefined;
  }
  if (typeof parsed === 'object' && parsed !== null && 'sha' in parsed && typeof parsed.sha === 'string') {
    return parsed.sha;
  }
  return undefined;
}

// release.json, written by CI into the artifact, is authoritative: the deployer's readiness
// check compares /health's sha with the candidate. RELEASE_SHA is a fallback only when the
// file is absent (a dev checkout); a present but corrupt file still means unknown.
export function resolveReleaseSha(file: string, env: NodeJS.ProcessEnv): string | undefined {
  return existsSync(file) ? readReleaseSha(file) : env.RELEASE_SHA;
}
