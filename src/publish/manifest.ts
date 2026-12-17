import { createHash } from 'node:crypto';
import { z } from 'zod';
import type { Manifest } from '../storage/manifest-types.js';

// Publication manifest, `schema: 1` (PUBLISH-001). Unknown top-level keys are
// rejected; `ai_share` is accepted as is and kept for the future.

const sha256 = z.string().regex(/^[a-f0-9]{64}$/);
const fileRef = z.object({ sha256, size: z.int().min(1) });

const run = z.object({ text: z.string(), bold: z.boolean().optional(), italic: z.boolean().optional() });
const section = z.object({ title: z.string(), paragraphs: z.array(z.array(run)) });
const part = z.object({ title: z.string().optional(), sections: z.array(section) });

export const ManifestSchema = z
  .strictObject({
    schema: z.literal(1),
    title: z.string().min(1).max(300),
    language: z.string().max(8).regex(/^[A-Za-z]{2,3}(-[A-Za-z0-9]{2,4})?$/),
    annotation: z.string().max(5000),
    authors: z.array(z.object({ display_name: z.string().trim().min(1) })).min(1).max(20),
    // "." and ".." would be dot segments in /genres/{code}: browsers drop them from the path
    // even percent-encoded, so such a genre page could not be linked to.
    genres: z
      .array(
        z.object({
          code: z
            .string()
            .trim()
            .min(1)
            .refine((c) => c !== '.' && c !== '..', 'genre code cannot be . or ..'),
          label_uk: z.string().trim(),
          label_en: z.string().trim(),
        }),
      )
      .max(10),
    age_rating: z.enum(['0+', '16+', '18+']),
    ai_involvement: z.enum(['manual', 'assisted', 'ai_edited', 'generated', 'unknown']),
    ai_share: z.unknown().optional(),
    cycle_title: z.string().optional(),
    cycle_number: z.int().min(1).optional(),
    word_count: z.int().min(0),
    parts: z.array(part).min(1),
    files: z.object({ epub: fileRef, pdf: fileRef, cover: fileRef }),
  })
  .superRefine((m, ctx) => {
    const seen = new Set<string>();
    m.genres.forEach((g, i) => {
      if (seen.has(g.code)) ctx.addIssue({ code: 'custom', path: ['genres', i, 'code'], message: 'duplicate genre code' });
      seen.add(g.code);
    });
    if (!m.parts.some((p) => p.sections.length > 0)) {
      ctx.addIssue({ code: 'custom', path: ['parts'], message: 'at least one section is required' });
    }
  }) satisfies z.ZodType<Manifest>;

/**
 * sha256 of the `manifest` part exactly as received. The manifest already carries
 * the sha256 of every file, so this covers the whole package (canonical for PR 3).
 */
export function packageSha256(manifestBytes: Uint8Array): string {
  return createHash('sha256').update(manifestBytes).digest('hex');
}
