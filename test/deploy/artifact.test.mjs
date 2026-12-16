import { it, expect } from 'vitest';
import { trustedRun, compatibleManifest, REPO } from '../../scripts/artifact.mjs';

const sha = 'a'.repeat(40);
const run = {
  id: 1,
  workflow_id: 7,
  head_sha: sha,
  head_branch: 'main',
  event: 'push',
  status: 'completed',
  conclusion: 'success',
  head_repository: { full_name: 'ysilvestrov/obscura-library' },
};
const jobs = ['test', 'typecheck', 'build', 'package'].map((name) => ({
  name,
  status: 'completed',
  conclusion: 'success',
}));

it('pins the repository the deployer trusts', () => {
  expect(REPO).toBe('ysilvestrov/obscura-library');
});

it('trusts a pinned-workflow main push of the exact SHA with every required job', () => {
  expect(trustedRun(run, jobs, sha, 7)).toBe(true);
});

it.each([
  ['another workflow', { workflow_id: 8 }],
  ['another SHA', { head_sha: 'b'.repeat(40) }],
  ['an unfinished run', { status: 'in_progress' }],
  ['a failed run', { conclusion: 'failure' }],
  ['a pull request', { event: 'pull_request' }],
  ['another branch', { head_branch: 'feature' }],
  ['a fork', { head_repository: { full_name: 'someone/obscura-library' } }],
])('rejects %s', (_label, change) => {
  expect(trustedRun({ ...run, ...change }, jobs, sha, 7)).toBe(false);
});

it('rejects an invalid SHA even when the run matches it', () => {
  expect(trustedRun({ ...run, head_sha: 'A'.repeat(40) }, jobs, 'A'.repeat(40), 7)).toBe(false);
});

it('rejects a run missing a required job', () => {
  expect(trustedRun(run, jobs.slice(1), sha, 7)).toBe(false);
});

it('rejects a run with a duplicated required job', () => {
  expect(trustedRun(run, [...jobs, { name: 'test', status: 'completed', conclusion: 'failure' }], sha, 7)).toBe(false);
});

it('rejects a run with no jobs', () => {
  expect(trustedRun(run, [], sha, 7)).toBe(false);
});

const manifest = {
  sha,
  platform: 'linux',
  nodeMajor: 24,
  arch: 'x64',
  nodeAbi: '137',
  libc: 'glibc',
  glibcVersion: '2.39',
  schemaVersion: 1,
};
const host = { arch: 'x64', nodeAbi: '137', glibcVersion: '2.39' };

it('accepts a manifest built for this host', () => {
  expect(compatibleManifest(manifest, sha, host)).toBe(true);
});

it('accepts a release built against an older glibc', () => {
  expect(compatibleManifest({ ...manifest, glibcVersion: '2.35' }, sha, host)).toBe(true);
});

it.each([
  ['another SHA', { sha: 'b'.repeat(40) }],
  ['another platform', { platform: 'win32' }],
  ['another Node major', { nodeMajor: 25 }],
  ['another CPU', { arch: 'arm64' }],
  ['another ABI', { nodeAbi: '138' }],
  ['another libc', { libc: 'musl' }],
  ['a newer glibc', { glibcVersion: '2.40' }],
  ['a malformed glibc', { glibcVersion: '2' }],
  ['another schema', { schemaVersion: 2 }],
  ['a missing schema', { schemaVersion: undefined }],
])('rejects a manifest with %s', (_label, change) => {
  expect(compatibleManifest({ ...manifest, ...change }, sha, host)).toBe(false);
});
