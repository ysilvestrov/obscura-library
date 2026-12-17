import type { AiInvolvement, AgeRating } from '../storage/manifest-types.js';

export const AGE_LABELS: Record<AgeRating, string> = { '0+': '0+', '16+': '16+', '18+': '18+' };

export const AI_LABELS: Record<AiInvolvement, string> = {
  manual: 'Власноруч',
  assisted: 'З допомогою ШІ',
  ai_edited: 'ШІ з правками людини',
  generated: 'Згенеровано ШІ',
  unknown: 'Невідомо',
};

// The site does not verify AI involvement; it repeats what the author declared.
export function aiStatement(ai: AiInvolvement): string {
  return `Участь ШІ (за словами автора): ${AI_LABELS[ai]}`;
}
