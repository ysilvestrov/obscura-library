import { randomBytes } from 'node:crypto';
import { existsSync, mkdirSync } from 'node:fs';
import { open, readdir, rename, unlink } from 'node:fs/promises';
import path from 'node:path';

// Content-addressed files (SERVER-001): `<sha256>.<ext>`. Written under a temporary
// name, fsynced and renamed, so a reader never sees a half-written file.
export type FileExt = 'epub' | 'pdf' | 'jpg' | 'png';

const SHA = /^[a-f0-9]{64}$/;
const EXTS: ReadonlySet<string> = new Set<FileExt>(['epub', 'pdf', 'jpg', 'png']);
const STORED = /^[a-f0-9]{64}\.(epub|pdf|jpg|png)$/;
const TMP = /^\..*\.tmp$/;

export class FileStore {
  constructor(readonly dir: string) {
    mkdirSync(dir, { recursive: true });
  }

  path(sha: string, ext: FileExt): string {
    if (!SHA.test(sha)) throw new Error('invalid sha256');
    if (!EXTS.has(ext)) throw new Error('invalid extension');
    return path.join(this.dir, `${sha}.${ext}`);
  }

  has(sha: string, ext: FileExt): boolean {
    return existsSync(this.path(sha, ext));
  }

  async put(bytes: Uint8Array, sha256: string, ext: FileExt): Promise<void> {
    const target = this.path(sha256, ext);
    if (existsSync(target)) return;
    const tmp = path.join(this.dir, `.${sha256}.${randomBytes(8).toString('hex')}.tmp`);
    try {
      const fh = await open(tmp, 'wx');
      try {
        await fh.writeFile(bytes);
        await fh.sync();
      } finally {
        await fh.close();
      }
      await rename(tmp, target);
    } catch (err) {
      await unlink(tmp).catch(() => undefined);
      throw err;
    }
  }

  // Removes stored files outside `referenced` and every leftover `.tmp`. Must run
  // under the publication lock, when no put is in flight. Other names are left alone.
  async gc(referenced: ReadonlySet<string>): Promise<string[]> {
    const removed: string[] = [];
    for (const name of await readdir(this.dir)) {
      const orphan = (STORED.test(name) && !referenced.has(name)) || TMP.test(name);
      if (!orphan) continue;
      await unlink(path.join(this.dir, name));
      removed.push(name);
    }
    return removed.sort();
  }
}
