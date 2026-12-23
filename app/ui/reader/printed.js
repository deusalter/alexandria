// The marks of a typewriter, shown as a printer sets them: " and ' as “ ” ‘ ’, and 1803-1882 as 1803–1882. Only the page is drawn with them. The book keeps
// its own letters, and since one mark stands for one mark no place in the text moves. Where it is not certain what a mark is
// (feet and inches, a mark between two spaces) it stays as it was.
const SHORT = /^(?:tis|twas|twere|twill|twould|twon|tisn|twasn|em|er|im|til|till|cause|bout|round|neath|tween|twixt|gainst|mong|mongst|mid|midst|cos|coz|fraid|spect|nother|stead|scuse|change|igh|d|ll|ve|s|re|t|n)(?![\p{L}\p{N}])/iu;
const LETTER = /[\p{L}\p{N}]/u, OPENS = /[\s([{<\u2010-\u2015\-/*_“‘«„¿¡]/u, CLOSED = /\S'(?![\p{L}\p{N}])/u;

// From one year or page to another. Not a date (2026-12-23), a part (F-16, 3-ply) or a long number.
const SPAN = /(?<![\p{L}\p{N}.,/\-])(\d{1,4})-(?=\d{1,4}(?![\p{L}\p{N}/\-]))/gu;

export function printed(text, lang = 'en') {
  if (text.includes('-')) text = text.replace(SPAN, '$1–');
  if (!/["']/.test(text)) return text;
  const english = /^en\b/i.test(lang || 'en'), out = text.split(''); let double = 0, single = 0;
  for (let i = 0; i < out.length; i++) {
    const c = text[i]; if (c === '“') double++; else if (c === '”') double = Math.max(0, double - 1);
    if (c !== '"' && c !== "'") continue;
    const before = out[i - 1] || ' ', after = text[i + 1] || ' ', starts = OPENS.test(before), ends = /[\s\u2010-\u2015)\]}]/u.test(after);
    if (c === "'") {
      if (/\p{L}/u.test(before) && LETTER.test(after)) { out[i] = '’'; continue; }
      if (!english) { if (/\p{L}/u.test(before) && !single) out[i] = '’'; continue; }        // l'eau, everywhere; other marks differ from language to language
      if (/\d/.test(before) && !single) { if (after === 's') out[i] = '’'; continue; }        // 6' 2, but the 1860's
      if (!starts) { out[i] = '’'; if (single && !LETTER.test(after)) single--; continue; }
      const rest = text.slice(i + 1);   // a word that has lost its first letters: a known one, or a small letter with no closing mark to come
      if (/^\d\d/.test(rest) || SHORT.test(rest) || (/^\p{Ll}/u.test(rest) && !CLOSED.test(rest)) || (ends && !/["']/.test(after))) out[i] = '’'; else { out[i] = '‘'; single++; }
      continue;
    }
    if (!english || (/\d/.test(before) && !double) || (/\s/.test(before) && ends && !double)) continue;   // 6' 2"
    if (starts && !ends && !(double && /[\u2010-\u2015-]/u.test(before) && !LETTER.test(after))) { out[i] = '“'; double++; } else { out[i] = '”'; double = Math.max(0, double - 1); }
  }
  return out.join('');
}
