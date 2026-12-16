// Ukrainian → Latin, Cabinet of Ministers Resolution No. 55 (2010). The second form
// is used at the start of a word.
const KMU: Record<string, readonly [string, string?]> = {
  а: ['a'], б: ['b'], в: ['v'], г: ['h'], ґ: ['g'], д: ['d'], е: ['e'], є: ['ie', 'ye'],
  ж: ['zh'], з: ['z'], и: ['y'], і: ['i'], ї: ['i', 'yi'], й: ['i', 'y'], к: ['k'], л: ['l'],
  м: ['m'], н: ['n'], о: ['o'], п: ['p'], р: ['r'], с: ['s'], т: ['t'], у: ['u'], ф: ['f'],
  х: ['kh'], ц: ['ts'], ч: ['ch'], ш: ['sh'], щ: ['shch'], ь: [''], ю: ['iu', 'yu'], я: ['ia', 'ya'],
};
const APOSTROPHES = new Set(["'", '’', 'ʼ', '`']);

/**
 * Lower-case KMU-2010 transliteration, words joined by "-"; empty when nothing is left.
 * Each kind of slug adds its own fallback for the empty case.
 */
export function transliterate(text: string): string {
  const s = text.toLowerCase();
  let out = '';
  let wordStart = true;
  for (let i = 0; i < s.length; i++) {
    const ch = s.charAt(i);
    if (APOSTROPHES.has(ch)) continue;
    const kmu = KMU[ch];
    if (kmu) {
      out += ch === 'г' && s.charAt(i - 1) === 'з' ? 'gh' : wordStart ? (kmu[1] ?? kmu[0]) : kmu[0];
      wordStart = false;
      continue;
    }
    const latin = ch.normalize('NFD').replace(/[\u0300-\u036f]/g, '');
    if (/^[a-z0-9]$/.test(latin)) {
      out += latin;
      wordStart = false;
      continue;
    }
    out += '-';
    wordStart = true;
  }
  return out.replace(/-+/g, '-').replace(/^-|-$/g, '');
}
