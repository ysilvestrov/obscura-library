import { it, expect } from 'vitest';
import { observeReadiness, healthProbe, HEALTH_URL } from '../../scripts/observe.mjs';

const sha = 'a'.repeat(40);
const other = 'b'.repeat(40);

// A clock that advances only when the observer sleeps; probe and restart answers come from queues.
function run({ probes, restarts }) {
  let time = 0;
  let probeCalls = 0;
  const result = observeReadiness({
    probe: async () => {
      probeCalls++;
      return probes.shift()();
    },
    restarts: async () => restarts.shift(),
    now: () => time,
    sleep: async (ms) => {
      time += ms;
    },
    startupMs: 30,
    stableMs: 60,
    intervalMs: 10,
  });
  return result.then((value) => ({ value, time, probeCalls }));
}

const refused = () => {
  throw Error('connection refused');
};
const up = () => true;
const down = () => false;
const steady = Array(20).fill(0);

it('allows delayed listening, then requires a continuous healthy window', async () => {
  const probes = [refused, refused, ...Array(8).fill(up)];
  expect(await run({ probes, restarts: [...steady] })).toEqual({ value: true, time: 80, probeCalls: 10 });
});

it('rejects a service that never becomes healthy within startup', async () => {
  expect(await run({ probes: Array(10).fill(down), restarts: [...steady] })).toEqual({ value: false, time: 30, probeCalls: 4 });
});

it('rejects an outage inside the healthy window', async () => {
  const probes = [down, down, up, up, up, down];
  expect(await run({ probes, restarts: [...steady] })).toEqual({ value: false, time: 40, probeCalls: 6 });
});

it('rejects a restart during startup', async () => {
  const restarts = [0, 0, 1];
  expect(await run({ probes: Array(10).fill(down), restarts })).toEqual({ value: false, time: 10, probeCalls: 1 });
});

// A probe that itself takes time: it moves the clock to `at` before it answers.
function slowFirstProbe(at) {
  let time = 0;
  let calls = 0;
  const result = observeReadiness({
    probe: async () => {
      calls++;
      if (calls === 1) time = at;
      return true;
    },
    restarts: async () => 0,
    now: () => time,
    sleep: async (ms) => {
      time += ms;
    },
    startupMs: 30,
    stableMs: 60,
    intervalMs: 10,
  });
  return result.then((value) => ({ value, calls }));
}

it('does not count a healthy answer that arrives after the startup deadline', async () => {
  expect(await slowFirstProbe(31)).toEqual({ value: false, calls: 1 });
});

it('counts a healthy answer that arrives exactly at the startup deadline', async () => {
  expect(await slowFirstProbe(30)).toEqual({ value: true, calls: 8 });
});

function fakeFetch(response) {
  const requests = [];
  const fetch = async (url) => {
    requests.push(url);
    return response();
  };
  return { fetch, requests };
}

it('probes the local health endpoint without credentials', async () => {
  const f = fakeFetch(() => Response.json({ status: 'ok', sha }));
  expect(await healthProbe(sha, { fetch: f.fetch })()).toBe(true);
  expect(f.requests).toEqual(['http://127.0.0.1:8789/health']);
  expect(HEALTH_URL).toBe('http://127.0.0.1:8789/health');
});

it('rejects health that reports another release', async () => {
  const f = fakeFetch(() => Response.json({ status: 'ok', sha: other }));
  expect(await healthProbe(sha, { fetch: f.fetch })()).toBe(false);
});

it('rejects health of a release with unknown SHA', async () => {
  const f = fakeFetch(() => Response.json({ status: 'ok', sha: null }));
  expect(await healthProbe(sha, { fetch: f.fetch })()).toBe(false);
});

it('rejects health whose status is not ok', async () => {
  const f = fakeFetch(() => Response.json({ status: 'starting', sha }));
  expect(await healthProbe(sha, { fetch: f.fetch })()).toBe(false);
});

it('rejects a non-200 health response', async () => {
  const f = fakeFetch(() => Response.json({ status: 'ok', sha }, { status: 503 }));
  expect(await healthProbe(sha, { fetch: f.fetch })()).toBe(false);
});

it('rejects a health body that is not JSON', async () => {
  const f = fakeFetch(() => new Response('<html>', { status: 200 }));
  expect(await healthProbe(sha, { fetch: f.fetch })()).toBe(false);
});
