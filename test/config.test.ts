import { describe, expect, it } from 'vitest';
import { loadConfig } from '../src/config.js';

const hex64 = 'ab'.repeat(32);
const full = {
  PORT: '8789',
  DATA_DIR: '/var/lib/obscura-library',
  PUBLISH_TOKEN: hex64,
  AGE_SECRET: hex64,
  PUBLIC_BASE_URL: 'https://obscurabooks.com',
};

describe('loadConfig', () => {
  it('reads a full environment', () => {
    expect(loadConfig(full)).toEqual({
      host: '127.0.0.1',
      port: 8789,
      dataDir: '/var/lib/obscura-library',
      publishToken: hex64,
      ageSecret: hex64,
      publicBaseUrl: 'https://obscurabooks.com',
      releaseSha: null,
    });
  });

  it('requires PUBLISH_TOKEN', () => {
    const { PUBLISH_TOKEN: _omit, ...env } = full;
    expect(() => loadConfig(env)).toThrow(new Error('PUBLISH_TOKEN must be at least 32 characters'));
  });

  it('rejects an AGE_SECRET of 31 characters', () => {
    expect(() => loadConfig({ ...full, AGE_SECRET: 'a'.repeat(31) })).toThrow(
      new Error('AGE_SECRET must be at least 32 characters'),
    );
  });

  it('accepts an AGE_SECRET of 32 characters', () => {
    expect(loadConfig({ ...full, AGE_SECRET: 'a'.repeat(32) }).ageSecret).toBe('a'.repeat(32));
  });

  it.each(['abc', '0', '65536', '80.5', ''])('rejects PORT=%j', (port) => {
    expect(() => loadConfig({ ...full, PORT: port })).toThrow(new Error('PORT must be an integer 1..65535'));
  });

  it('defaults PORT to 8789', () => {
    const { PORT: _omit, ...env } = full;
    expect(loadConfig(env).port).toBe(8789);
  });

  it('ignores HOST from the environment', () => {
    expect(loadConfig({ ...full, HOST: '0.0.0.0' }).host).toBe('127.0.0.1');
  });

  it('takes releaseSha from RELEASE_SHA when it is 40 hex', () => {
    expect(loadConfig({ ...full, RELEASE_SHA: 'a'.repeat(40) }).releaseSha).toBe('a'.repeat(40));
  });

  it.each(['a'.repeat(39), 'g'.repeat(40), 'A'.repeat(40), ''])('gives null releaseSha for %j', (sha) => {
    expect(loadConfig({ ...full, RELEASE_SHA: sha }).releaseSha).toBeNull();
  });
});
