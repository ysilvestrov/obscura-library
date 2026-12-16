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
