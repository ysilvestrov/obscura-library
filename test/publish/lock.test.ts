import { describe, expect, it } from 'vitest';
import { Mutex } from '../../src/publish/lock.js';
import { RateLimit } from '../../src/publish/rate-limit.js';

describe('Mutex', () => {
  it('runs tasks strictly one after another, in call order', async () => {
    const mutex = new Mutex();
    const events: string[] = [];
    const task = (name: string) => async () => {
      events.push(`${name} start`);
      await new Promise((r) => setTimeout(r, 5));
      events.push(`${name} end`);
      return name;
    };
    expect(await Promise.all([mutex.run(task('a')), mutex.run(task('b'))])).toEqual(['a', 'b']);
    expect(events).toEqual(['a start', 'a end', 'b start', 'b end']);
  });

  it('releases the lock after a task rejects', async () => {
    const mutex = new Mutex();
    const failed = mutex.run(async () => {
      throw new Error('boom');
    });
    const next = mutex.run(async () => 'ran');
    await expect(failed).rejects.toThrow('boom');
    expect(await next).toBe('ran');
  });
});

describe('RateLimit', () => {
  it('allows `limit` hits per fixed window', () => {
    let t = 1_000;
    const rl = new RateLimit(2, 100, () => new Date(t));
    expect([rl.hit(), rl.hit(), rl.hit()]).toEqual([true, true, false]);
    t = 1_099;
    expect(rl.hit()).toBe(false);
    t = 1_100;
    expect([rl.hit(), rl.hit(), rl.hit()]).toEqual([true, true, false]);
  });

  it('defaults to 10 per minute', () => {
    const rl = new RateLimit(undefined, undefined, () => new Date(0));
    expect([rl.limit, rl.windowMs]).toEqual([10, 60_000]);
  });
});
