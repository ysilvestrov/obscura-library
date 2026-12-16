import type { Manifest } from '../../src/storage/manifest-types.js';

export const EPUB_SHA = '1'.repeat(64);
export const PDF_SHA = '2'.repeat(64);
export const COVER_SHA = '3'.repeat(64);

// Two authors, two genres, two parts of two sections each. The word «відьма»
// appears only in the text of section 3, so a search hit proves the body is indexed.
export function makeManifest(overrides: Partial<Manifest> = {}): Manifest {
  return {
    schema: 1,
    title: 'Нічний ліс',
    language: 'uk',
    annotation: 'Історія про місто біля лісу.',
    authors: [{ display_name: 'Олена Щербань' }, { display_name: 'Андрій Їжакевич' }],
    genres: [
      { code: 'sf_fantasy', label_uk: 'Фентезі', label_en: 'Fantasy' },
      { code: 'thriller', label_uk: 'Трилер', label_en: 'Thriller' },
    ],
    age_rating: '16+',
    ai_involvement: 'assisted',
    cycle_title: 'Ліси',
    cycle_number: 2,
    word_count: 1234,
    parts: [
      {
        title: 'Частина перша',
        sections: [
          { title: 'Розділ 1', paragraphs: [[{ text: 'Був ' }, { text: 'вечір', italic: true }]] },
          { title: 'Розділ 2', paragraphs: [[{ text: 'Йшов дощ.' }], [{ text: 'Світло згасло.' }]] },
        ],
      },
      {
        title: 'Частина друга',
        sections: [
          { title: 'Розділ 3', paragraphs: [[{ text: 'Прийшла ' }, { text: 'відьма', bold: true }]] },
          { title: 'Розділ 4', paragraphs: [[{ text: 'Кінець.' }]] },
        ],
      },
    ],
    files: {
      epub: { sha256: EPUB_SHA, size: 10 },
      pdf: { sha256: PDF_SHA, size: 20 },
      cover: { sha256: COVER_SHA, size: 30 },
    },
    ...overrides,
  };
}
