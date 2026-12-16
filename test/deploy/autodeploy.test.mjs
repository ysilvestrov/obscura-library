import { it, expect } from 'vitest';
import { readFileSync } from 'node:fs';
import { deployCandidate } from '../../scripts/autodeploy.mjs';

const sha = 'a'.repeat(40);
const old = 'b'.repeat(40);
const previous = 'c'.repeat(40);
const baseline = () => ({ settledSHA: old, previousSHA: null, failedSHA: null, phase: 'idle' });

// Every dependency records its name and arguments; the deps object has no resetCache,
// so any attempt by deployCandidate to reset data would throw a TypeError.
function harness(overrides = {}, initial = baseline()) {
  let state = structuredClone(initial);
  const calls = [];
  const args = [];
  const impl = {
    lock: async () => true,
    unlock: async () => {},
    paused: async () => false,
    readState: async () => structuredClone(state),
    saveState: async (s) => {
      state = structuredClone(s);
    },
    main: async () => sha,
    approved: async () => true,
    stage: async () => {},
    switchCurrent: async () => {},
    restart: async () => {},
    stop: async () => {},
    observe: async () => true,
    prune: async () => {},
    ...overrides,
  };
  const deps = Object.fromEntries(
    Object.entries(impl).map(([name, fn]) => [
      name,
      async (...a) => {
        calls.push(name);
        args.push([name, ...a]);
        return fn(...a);
      },
    ]),
  );
  return { deps, calls, args, state: () => structuredClone(state) };
}

const queue = (answers) => async () => answers.shift();

const head = ['lock', 'readState', 'paused', 'prune', 'main', 'approved', 'stage', 'main', 'saveState'];

it('deploys with only lock, state, CI, stage, switch, restart, observe and prune effects', async () => {
  const h = harness();
  expect(await deployCandidate(h.deps)).toBe('deployed');
  expect(h.calls).toEqual([...head, 'switchCurrent', 'restart', 'observe', 'saveState', 'prune', 'unlock']);
  expect(h.state()).toEqual({ settledSHA: sha, previousSHA: old, failedSHA: null, phase: 'idle' });
  expect(h.args.filter(([n]) => n === 'prune').at(-1)).toEqual(['prune', [sha, old]]);
});

it('has no data-reset dependency in the deployer or the installed entry point', () => {
  const autodeploy = readFileSync(new URL('../../scripts/autodeploy.mjs', import.meta.url), 'utf8');
  const runDeploy = readFileSync(new URL('../../scripts/run-deploy.mjs', import.meta.url), 'utf8');
  expect(autodeploy.match(/reset/gi)).toBe(null);
  expect(runDeploy.match(/reset/gi)).toBe(null);
  expect(autodeploy).toContain('відкат не чистить даних: схема library.db мігрує лише вперед сумісно');
});

it('rolls back a failed candidate with stop, switch, restart and baseline observation only', async () => {
  const h = harness({ observe: queue([false, true]) });
  expect(await deployCandidate(h.deps)).toBe('rolled-back');
  expect(h.calls).toEqual([
    ...head,
    'switchCurrent',
    'restart',
    'observe',
    'saveState',
    'stop',
    'switchCurrent',
    'restart',
    'observe',
    'saveState',
    'prune',
    'unlock',
  ]);
  expect(h.args.filter(([n]) => n === 'switchCurrent')).toEqual([
    ['switchCurrent', sha],
    ['switchCurrent', old],
  ]);
  expect(h.args.filter(([n]) => n === 'observe')).toEqual([
    ['observe', sha],
    ['observe', old],
  ]);
  expect(h.state()).toEqual({ settledSHA: old, previousSHA: null, failedSHA: sha, phase: 'idle' });
});

it('clears an earlier failedSHA when a new release deploys', async () => {
  const h = harness({}, { ...baseline(), failedSHA: previous });
  expect(await deployCandidate(h.deps)).toBe('deployed');
  expect(h.state()).toEqual({ settledSHA: sha, previousSHA: old, failedSHA: null, phase: 'idle' });
});

it('holds a rolled-back SHA on the next tick', async () => {
  const h = harness({}, { settledSHA: old, previousSHA: null, failedSHA: sha, phase: 'idle' });
  expect(await deployCandidate(h.deps)).toBe('held');
  expect(h.calls).toEqual(['lock', 'readState', 'paused', 'prune', 'main', 'unlock']);
});

it('holds an unapproved SHA without staging', async () => {
  const h = harness({ approved: async () => false });
  expect(await deployCandidate(h.deps)).toBe('held');
  expect(h.calls).toEqual(['lock', 'readState', 'paused', 'prune', 'main', 'approved', 'unlock']);
});

it('propagates a staging failure without activation or state change', async () => {
  const h = harness({
    stage: async () => {
      throw Error('wrong checksum');
    },
  });
  await expect(deployCandidate(h.deps)).rejects.toThrow('wrong checksum');
  expect(h.calls).toEqual(['lock', 'readState', 'paused', 'prune', 'main', 'approved', 'stage', 'unlock']);
  expect(h.state()).toEqual(baseline());
});

it('records a permanently invalid artifact as failed', async () => {
  const h = harness({
    stage: async () => {
      throw Object.assign(Error('bad archive'), { permanent: true });
    },
  });
  await expect(deployCandidate(h.deps)).rejects.toThrow('bad archive');
  expect(h.state()).toEqual({ ...baseline(), failedSHA: sha });
});

it('defers activation when main moves during staging', async () => {
  const heads = [sha, old];
  const h = harness({ main: async () => heads.shift() });
  expect(await deployCandidate(h.deps)).toBe('held');
  expect(h.calls).toEqual(['lock', 'readState', 'paused', 'prune', 'main', 'approved', 'stage', 'main', 'prune', 'unlock']);
  expect(h.state()).toEqual(baseline());
});

it('does nothing when the lock is taken', async () => {
  const h = harness({ lock: async () => false });
  expect(await deployCandidate(h.deps)).toBe('noop');
  expect(h.calls).toEqual(['lock']);
});

it('does nothing when paused', async () => {
  const h = harness({ paused: async () => true });
  expect(await deployCandidate(h.deps)).toBe('noop');
  expect(h.calls).toEqual(['lock', 'readState', 'paused', 'unlock']);
});

it('reconciles orphan releases on an otherwise no-op tick', async () => {
  const h = harness({ main: async () => old }, { ...baseline(), previousSHA: previous });
  expect(await deployCandidate(h.deps)).toBe('noop');
  expect(h.args).toEqual([['lock'], ['readState'], ['paused'], ['prune', [old, previous]], ['main'], ['unlock']]);
});

it('recovers an interrupted activation even when paused', async () => {
  const h = harness(
    { paused: async () => true },
    { ...baseline(), phase: 'activating', candidateSHA: sha, baselineSHA: old },
  );
  expect(await deployCandidate(h.deps)).toBe('rolled-back');
  expect(h.calls).toEqual([
    'lock',
    'readState',
    'saveState',
    'stop',
    'switchCurrent',
    'restart',
    'observe',
    'saveState',
    'prune',
    'unlock',
  ]);
  expect(h.state()).toEqual({ settledSHA: old, previousSHA: null, failedSHA: sha, phase: 'idle' });
});

it('stops a failed first release without a healthy baseline', async () => {
  const h = harness({ observe: async () => false }, { ...baseline(), settledSHA: null });
  expect(await deployCandidate(h.deps)).toBe('rolled-back');
  expect(h.args.filter(([n]) => n === 'switchCurrent')).toEqual([
    ['switchCurrent', sha],
    ['switchCurrent', null],
  ]);
  expect(h.calls.slice(head.length)).toEqual([
    'switchCurrent',
    'restart',
    'observe',
    'saveState',
    'stop',
    'switchCurrent',
    'saveState',
    'prune',
    'unlock',
  ]);
  expect(h.state()).toEqual({ settledSHA: null, previousSHA: null, failedSHA: sha, phase: 'idle' });
});

it('keeps the recovery phase when the baseline is not ready after rollback', async () => {
  const h = harness({ observe: async () => false });
  await expect(deployCandidate(h.deps)).rejects.toThrow('Rollback readiness failed');
  expect(h.state()).toEqual({ ...baseline(), phase: 'rollback', failedSHA: sha, candidateSHA: sha, baselineSHA: old });
  expect(h.calls.at(-1)).toBe('unlock');
});

it('prunes a failed release, keeping settled and previous', async () => {
  const h = harness({ observe: queue([false, true]) }, { ...baseline(), previousSHA: previous });
  expect(await deployCandidate(h.deps)).toBe('rolled-back');
  expect(h.args.filter(([n]) => n === 'prune').at(-1)).toEqual(['prune', [old, previous]]);
});

it('grants the deployer only restart and stop through the fixed helper', () => {
  const sudoers = readFileSync(new URL('../../deploy/sudoers', import.meta.url), 'utf8');
  expect(sudoers).toBe(
    'obscura-library-deploy ALL=(root) NOPASSWD: /usr/local/sbin/obscura-library-control restart, /usr/local/sbin/obscura-library-control stop\n',
  );
});

it('lets the control helper act only on obscura-library.service with restart and stop', () => {
  const helper = readFileSync(new URL('../../deploy/control-helper.sh', import.meta.url), 'utf8');
  expect(helper.match(/^\s*[a-z*-]+\)/gm)).toEqual(['  restart)', '  stop)', '  *)']);
  expect(helper.match(/\/usr\/bin\/systemctl \S+ \S+/g)).toEqual([
    '/usr/bin/systemctl restart obscura-library.service',
    '/usr/bin/systemctl stop obscura-library.service',
  ]);
});
