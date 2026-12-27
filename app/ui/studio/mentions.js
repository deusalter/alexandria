const escRe = (s) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
export function mentionsName(haystack, name) {
  const clean = String(name || '').trim();
  if (clean.length < 3 || !haystack) return false;
  try {
    return new RegExp(`(?<!\\p{L})${escRe(clean)}(?!\\p{L})`, 'iu').test(haystack);
  } catch {
    return haystack.toLowerCase().includes(clean.toLowerCase());
  }
}

// A name beginning with letters can only match at the start of a word.
// Index those positions once per chapter. Confirm hits with the original
// Unicode boundary check, and use it directly for other scripts or very
// long chapters. Long s and the Kelvin sign need Unicode case folding.
export function mentionsIn(text) {
  if (text.length > 250000 || /[^\x00-\x7f\u2000-\u206f]/.test(text)) return name => mentionsName(text, name);
  const lower = text.toLowerCase();
  const words = new Map();
  for (const match of lower.matchAll(/[a-z]+/g)) {
    const word = match[0];
    if (!words.has(word)) words.set(word, []);
    words.get(word).push(match.index);
  }
  return name => {
    const clean = String(name || '').trim();
    const word = /^[a-z]+/i.exec(clean);
    if (word && !/[^\x00-\x7f]/.test(clean)) {
      const wanted = clean.toLowerCase();
      if (!words.get(word[0].toLowerCase())?.some(at => lower.startsWith(wanted, at))) return false;
    }
    return mentionsName(text, clean);
  };
}
