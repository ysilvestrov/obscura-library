import { describe, expect, it } from 'vitest';
import { labelQuery, readOrigin } from '../../src/stats/source.js';

const SITE = 'https://obscurabooks.com';
const origin = (q: { source?: string; campaign?: string }, referer?: string) => readOrigin(q, referer, SITE);

describe('readOrigin', () => {
  it.each([
    ['a plain label', 'facebook', 'rizdvo-2026', { via: 'utm', source: 'facebook', campaign: 'rizdvo-2026' }],
    ['spaces around and capitals', ' FaceBook ', ' Post.1 ', { via: 'utm', source: 'facebook', campaign: 'post.1' }],
    ['no campaign', 'x', undefined, { via: 'utm', source: 'x', campaign: '' }],
    ['a campaign in Cyrillic', 'x', 'різдво', { via: 'utm', source: 'x', campaign: '' }],
    ['a source in Cyrillic', 'фейсбук', 'post', { via: 'other', source: '', campaign: '' }],
    ['a source with markup', 'a<b>', 'post', { via: 'other', source: '', campaign: '' }],
    ['a source that starts with a hyphen', '-a', undefined, { via: 'other', source: '', campaign: '' }],
    ['a campaign without a source', undefined, 'post', { via: 'direct', source: '', campaign: '' }],
    ['a blank source', '  ', 'post', { via: 'direct', source: '', campaign: '' }],
  ])('%s', (_name, source, campaign, expected) => {
    expect(origin({ source, campaign })).toEqual(expected);
  });

  it('takes a source of 32 characters and refuses 33', () => {
    expect(origin({ source: 'a'.repeat(32) })).toEqual({ via: 'utm', source: 'a'.repeat(32), campaign: '' });
    expect(origin({ source: 'a'.repeat(33) })).toEqual({ via: 'other', source: '', campaign: '' });
  });

  it('takes a campaign of 64 characters and drops 65', () => {
    expect(origin({ source: 'x', campaign: 'b'.repeat(64) }).campaign).toBe('b'.repeat(64));
    expect(origin({ source: 'x', campaign: 'b'.repeat(65) }).campaign).toBe('');
  });

  it.each([
    ['another site', 'https://www.Example.com:8443/a?b=c', { via: 'ref', source: 'example.com', campaign: '' }],
    ['this site', 'https://obscurabooks.com/books/1', { via: 'site', source: '', campaign: '' }],
    ['a look-alike host', 'https://obscurabooks.com.evil.test/', { via: 'ref', source: 'obscurabooks.com.evil.test', campaign: '' }],
    ['a host over 64 characters', `https://${'a'.repeat(60)}.${'b'.repeat(10)}/`, { via: 'other', source: '', campaign: '' }],
    ['an IPv6 host', 'http://[::1]/', { via: 'other', source: '', campaign: '' }],
    ['an application', 'android-app://org.telegram.messenger/', { via: 'direct', source: '', campaign: '' }],
    ['no address at all', 'nonsense', { via: 'direct', source: '', campaign: '' }],
    ['nothing', undefined, { via: 'direct', source: '', campaign: '' }],
  ])('a Referer of %s', (_name, referer, expected) => {
    expect(origin({}, referer)).toEqual(expected);
  });

  it('a label outweighs the Referer, an invalid one too', () => {
    expect(origin({ source: 'x' }, 'https://t.co/a').via).toBe('utm');
    expect(origin({ source: '<' }, 'https://t.co/a').via).toBe('other');
  });
});

describe('labelQuery', () => {
  it('carries only a label of a link', () => {
    expect(labelQuery({ via: 'utm', source: 'x', campaign: 'post' })).toBe('?utm_source=x&utm_campaign=post');
    expect(labelQuery({ via: 'utm', source: 'x', campaign: '' })).toBe('?utm_source=x');
    expect(labelQuery({ via: 'ref', source: 'example.com', campaign: '' })).toBe('');
    expect(labelQuery({ via: 'other', source: '', campaign: '' })).toBe('');
  });
});
