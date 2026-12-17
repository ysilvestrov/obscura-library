// Shape of a publication manifest (`schema: 1`, PUBLISH-001). The zod schema in
// src/publish/manifest.ts validates into this type.

export interface ManifestRun {
  text: string;
  bold?: boolean | undefined;
  italic?: boolean | undefined;
}

export type ManifestParagraph = ManifestRun[];

export interface ManifestSection {
  title: string;
  paragraphs: ManifestParagraph[];
}

export interface ManifestPart {
  title?: string | undefined;
  sections: ManifestSection[];
}

export interface ManifestFile {
  sha256: string;
  size: number;
}

export type AgeRating = '0+' | '16+' | '18+';
export type AiInvolvement = 'manual' | 'assisted' | 'ai_edited' | 'generated' | 'unknown';

export interface Manifest {
  schema: 1;
  title: string;
  language: string;
  annotation: string;
  authors: { display_name: string }[];
  genres: { code: string; label_uk: string; label_en: string }[];
  age_rating: AgeRating;
  ai_involvement: AiInvolvement;
  ai_share?: unknown;
  cycle_title?: string | undefined;
  cycle_number?: number | undefined;
  word_count: number;
  parts: ManifestPart[];
  files: { epub: ManifestFile; pdf: ManifestFile; cover: ManifestFile };
}
