// The marks of a typewriter, shown as a printer sets them: " and ' as “ ” ‘ ’, and 1803-1882 as 1803–1882. Only the page is drawn with them. The book keeps
// its own letters, and since one mark stands for one mark no place in the text moves. Where it is not certain what a mark is
// (feet and inches, a mark between two spaces) it stays as it was.
const SHORT = /^(?:tis|twas|twere|twill|twould|twon|tisn|twasn|em|er|im|til|till|cause|bout|round|neath|tween|twixt|gainst|mong|mongst|mid|midst|cos|coz|fraid|spect|nother|stead|scuse|change|igh|d|ll|ve|s|re|t|n)(?![\p{L}\p{N}])/iu;
const LETTER = /[\p{L}\p{N}]/u, OPENS = /[\s([{<\u2010-\u2015\-/*_“‘«„¿¡]/u, CLOSED = /\S'(?![\p{L}\p{N}])/u;

// From one year or page to another. Not a date (2026-12-23, 1999-05), a part (F-16, 3-ply), a long number or that of a telephone (555-1234).
const SPAN = /(?<![\p{L}\p{N}.,/\-])(\d{1,4})-(\d{1,4})(?![\p{L}\p{N}/\-]|[.,]\d)(?=(\s*B\.?\s?C)?)/gu;
function goesOn(a, b, before) {
  const more = b.length - a.length, to = more < 0 ? a.slice(0, -b.length) + b : b;   // 1854-5 goes to 1855
  if (more > 1 || (more === 1 && a.length === 3 && !(a > '8' && b < '2'))) return false;
  return +to > +a || (!more && (a.length > 2 || !!before));                    // 429-347, before Christ
}

// Whether the next mark after this one closes what was said: then this one, after a number, stands for inches ("He was 6' 2" tall.").
const shuts = (text, i) => { const n = text.indexOf('"', i + 1); return n > 0 && !OPENS.test(text[n - 1]); };

export function printed(text, lang = 'en') {
  if (text.includes('-')) text = text.replace(SPAN, (m, a, b, before) => goesOn(a, b, before) ? a + '–' + b : m);
  if (!/["']/.test(text)) return text;
  const english = /^en\b/i.test(lang || 'en'), out = text.split(''); let double = 0, single = 0, begun = 0;
  for (let i = 0; i < out.length; i++) {
    const c = text[i]; if (c === '“') double++; else if (c === '”') double = Math.max(0, double - 1);
    if (c !== '"' && c !== "'") continue;
    const before = out[i - 1] || ' ', after = text[i + 1] || ' ', starts = OPENS.test(before), dash = /[\u2010-\u2015]/u.test(after), ends = dash || /[\s)\]}]/u.test(after);
    if (c === "'") {
      if (/\s/.test(before) && /\s/.test(after)) continue;                                    // nobody can say to which of the two it belongs
      if (/\p{L}/u.test(before) && LETTER.test(after)) { out[i] = '’'; continue; }
      if (!english) { if (starts) begun++; else if (begun) begun--; else if (/\p{L}/u.test(before)) out[i] = '’'; continue; }   // l'eau and un po', everywhere; other marks differ from language to language
      if (/\d/.test(before) && !single) { if (after === 's') out[i] = '’'; continue; }        // 6' 2, but the 1860's
      if (!starts) { out[i] = '’'; if (single && !LETTER.test(after)) single--; continue; }
      const rest = text.slice(i + 1);   // a word that has lost its first letters: a known one, or a small letter with no closing mark to come
      if (/^\d\d(?!\d|'(?!\p{L}))/u.test(rest) || SHORT.test(rest) || (/^\p{Ll}/u.test(rest) && !CLOSED.test(rest)) || (ends && !dash)) out[i] = '’'; else { out[i] = '‘'; single++; }
      continue;
    }
    if (!english || (/\d/.test(before) && (!double || shuts(text, i))) || (/\s/.test(before) && ends && !dash && !double)) continue;   // 6' 2"
    if (starts && (!ends || (dash && !double)) && !(double && /[\u2010-\u2015-]/u.test(before) && !LETTER.test(after))) { out[i] = '“'; double++; } else { out[i] = '”'; double = Math.max(0, double - 1); }
  }
  return out.join('');
}
