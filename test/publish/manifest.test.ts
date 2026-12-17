import { describe, expect, it } from 'vitest';
import { ManifestSchema, packageSha256 } from '../../src/publish/manifest.js';
import { makeManifest } from '../fixtures/manifest.js';

const parse = (value: unknown) => ManifestSchema.safeParse(value).success;
const author = { display_name: 'Автор' };

describe('ManifestSchema', () => {
  it('accepts the sample manifest unchanged', () => {
    const m = makeManifest();
    expect(ManifestSchema.parse(m)).toEqual(m);
  });

  it('accepts a title of 300 characters and rejects 301', () => {
    expect(parse(makeManifest({ title: 'а'.repeat(300) }))).toBe(true);
    expect(parse(makeManifest({ title: 'а'.repeat(301) }))).toBe(false);
  });

  it('rejects an empty title', () => {
    expect(parse(makeManifest({ title: '' }))).toBe(false);
  });

  it('accepts 1 and 20 authors and rejects 0 and 21', () => {
    expect(parse(makeManifest({ authors: [] }))).toBe(false);
    expect(parse(makeManifest({ authors: [author] }))).toBe(true);
    expect(parse(makeManifest({ authors: Array.from({ length: 20 }, () => author) }))).toBe(true);
    expect(parse(makeManifest({ authors: Array.from({ length: 21 }, () => author) }))).toBe(false);
  });

  it('accepts a one-character display_name and rejects an empty one', () => {
    expect(parse(makeManifest({ authors: [{ display_name: 'А' }] }))).toBe(true);
    expect(parse(makeManifest({ authors: [{ display_name: '' }] }))).toBe(false);
  });

  it('rejects a whitespace-only display_name and trims the stored one', () => {
    expect(parse(makeManifest({ authors: [{ display_name: ' \t ' }] }))).toBe(false);
    expect(ManifestSchema.parse(makeManifest({ authors: [{ display_name: '  Автор \n' }] })).authors).toEqual([
      { display_name: 'Автор' },
    ]);
  });

  it('accepts a one-character genre code and rejects an empty one', () => {
    expect(parse(makeManifest({ genres: [{ code: 'a', label_uk: 'Ж', label_en: 'G' }] }))).toBe(true);
    expect(parse(makeManifest({ genres: [{ code: '', label_uk: 'Ж', label_en: 'G' }] }))).toBe(false);
  });

  it('rejects a whitespace-only genre code and stores a padded one trimmed', () => {
    expect(parse(makeManifest({ genres: [{ code: ' \t ', label_uk: 'Ж', label_en: 'G' }] }))).toBe(false);
    const r = ManifestSchema.parse(makeManifest({ genres: [{ code: ' thriller ', label_uk: 'Т', label_en: 'T' }] }));
    expect(r.genres.map((g) => g.code)).toEqual(['thriller']);
  });

  it('rejects the genre codes . and .., padded or not, and accepts ...', () => {
    expect(parse(makeManifest({ genres: [{ code: '.', label_uk: 'Ж', label_en: 'G' }] }))).toBe(false);
    expect(parse(makeManifest({ genres: [{ code: '..', label_uk: 'Ж', label_en: 'G' }] }))).toBe(false);
    expect(parse(makeManifest({ genres: [{ code: ' .. ', label_uk: 'Ж', label_en: 'G' }] }))).toBe(false);
    expect(parse(makeManifest({ genres: [{ code: '...', label_uk: 'Ж', label_en: 'G' }] }))).toBe(true);
  });

  it('stores genre labels trimmed of spaces, tabs and line breaks', () => {
    const r = ManifestSchema.parse(makeManifest({ genres: [{ code: 'drama', label_uk: ' \tДрама\n', label_en: '\t\n' }] }));
    expect(r.genres).toEqual([{ code: 'drama', label_uk: 'Драма', label_en: '' }]);
  });

  it('accepts 0 and 10 genres and rejects 11', () => {
    const genre = (i: number) => ({ code: `g${i}`, label_uk: 'Ж', label_en: 'G' });
    expect(parse(makeManifest({ genres: [] }))).toBe(true);
    expect(parse(makeManifest({ genres: Array.from({ length: 10 }, (_, i) => genre(i)) }))).toBe(true);
    expect(parse(makeManifest({ genres: Array.from({ length: 11 }, (_, i) => genre(i)) }))).toBe(false);
  });

  it('rejects duplicate genre codes', () => {
    const g = { code: 'thriller', label_uk: 'Трилер', label_en: 'Thriller' };
    const r = ManifestSchema.safeParse(makeManifest({ genres: [g, { ...g, label_en: 'Other' }] }));
    expect(r.error?.issues.map((i) => ({ path: i.path, message: i.message }))).toEqual([
      { path: ['genres', 1, 'code'], message: 'duplicate genre code' },
    ]);
  });

  it('accepts an annotation of 5000 characters and rejects 5001', () => {
    expect(parse(makeManifest({ annotation: 'а'.repeat(5000) }))).toBe(true);
    expect(parse(makeManifest({ annotation: 'а'.repeat(5001) }))).toBe(false);
  });

  it.each([['uk'], ['en'], ['pt-BR'], ['zh-Hant']])('accepts language %s', (language) => {
    expect(parse(makeManifest({ language }))).toBe(true);
  });

  it.each([[''], ['u'], ['ukrainian'], ['uk_UA'], ['en-US-x1']])('rejects language %j', (language) => {
    expect(parse(makeManifest({ language }))).toBe(false);
  });

  it('rejects schema 2', () => {
    expect(parse({ ...makeManifest(), schema: 2 })).toBe(false);
  });

  it('rejects an unknown top-level key', () => {
    expect(parse({ ...makeManifest(), foo: 1 })).toBe(false);
  });

  it('keeps ai_share as given', () => {
    expect(ManifestSchema.parse({ ...makeManifest(), ai_share: { model: 0.3 } }).ai_share).toEqual({ model: 0.3 });
  });

  it.each([['0+'], ['16+'], ['18+']])('accepts age rating %s', (age_rating) => {
    expect(parse({ ...makeManifest(), age_rating })).toBe(true);
  });

  it.each([['manual'], ['assisted'], ['ai_edited'], ['generated'], ['unknown']])(
    'accepts ai_involvement %s',
    (ai_involvement) => {
      expect(ManifestSchema.parse({ ...makeManifest(), ai_involvement }).ai_involvement).toBe(ai_involvement);
    },
  );

  it('rejects ai_involvement spelled ai-edited or AI_EDITED', () => {
    expect(parse({ ...makeManifest(), ai_involvement: 'ai-edited' })).toBe(false);
    expect(parse({ ...makeManifest(), ai_involvement: 'AI_EDITED' })).toBe(false);
  });

  it('rejects age rating 12+ and an unknown ai_involvement', () => {
    expect(parse({ ...makeManifest(), age_rating: '12+' })).toBe(false);
    expect(parse({ ...makeManifest(), ai_involvement: 'some' })).toBe(false);
  });

  it('accepts cycle_number 1 and rejects 0 and 1.5', () => {
    expect(parse(makeManifest({ cycle_number: 1 }))).toBe(true);
    expect(parse(makeManifest({ cycle_number: 0 }))).toBe(false);
    expect(parse(makeManifest({ cycle_number: 1.5 }))).toBe(false);
  });

  it('accepts word_count 0 and rejects -1', () => {
    expect(parse(makeManifest({ word_count: 0 }))).toBe(true);
    expect(parse(makeManifest({ word_count: -1 }))).toBe(false);
  });

  it('rejects a manifest without parts', () => {
    expect(parse(makeManifest({ parts: [] }))).toBe(false);
  });

  it('rejects parts that hold no section at all', () => {
    expect(parse(makeManifest({ parts: [{ title: 'А', sections: [] }, { sections: [] }] }))).toBe(false);
  });

  it('accepts an empty part next to a part with one section', () => {
    const parts = [{ sections: [] }, { sections: [{ title: 'Р', paragraphs: [] }] }];
    expect(parse(makeManifest({ parts }))).toBe(true);
  });

  it('rejects a sha256 that is not 64 lower-case hex digits', () => {
    const files = makeManifest().files;
    expect(parse(makeManifest({ files: { ...files, epub: { sha256: 'A'.repeat(64), size: 1 } } }))).toBe(false);
    expect(parse(makeManifest({ files: { ...files, epub: { sha256: 'a'.repeat(63), size: 1 } } }))).toBe(false);
  });

  it('accepts file size 1 and rejects 0', () => {
    const files = makeManifest().files;
    expect(parse(makeManifest({ files: { ...files, pdf: { sha256: 'a'.repeat(64), size: 1 } } }))).toBe(true);
    expect(parse(makeManifest({ files: { ...files, pdf: { sha256: 'a'.repeat(64), size: 0 } } }))).toBe(false);
  });
});

describe('packageSha256', () => {
  it('is the hex sha256 of the bytes as received', () => {
    expect(packageSha256(new TextEncoder().encode('{"schema":1}'))).toBe(
      '67d6291b301412df4a6ca7808aeafac9d0587b06ece3c68e72bab0157cd9d52c',
    );
  });

  it('hashes empty input', () => {
    expect(packageSha256(new Uint8Array(0))).toBe('e3b0c44298fc1c149afbf4c8996fb92427ae41e4649b934ca495991b7852b855');
  });
});
