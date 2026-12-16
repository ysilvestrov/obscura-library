// One publication lock per process (PUBLISH-001/002): publications and removals run
// strictly one after another, in call order. A rejected task releases the lock.
export class Mutex {
  private tail: Promise<unknown> = Promise.resolve();

  run<T>(fn: () => Promise<T>): Promise<T> {
    const result = this.tail.then(fn);
    this.tail = result.catch(() => undefined);
    return result;
  }
}
