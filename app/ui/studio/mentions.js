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

// Reject impossible matches cheaply, then confirm every candidate with
// the original Unicode expression. Only long s and the Kelvin sign fold
// onto ASCII letters under /iu. Treat all other non-ASCII code points
// alike here so this filter never has to decide their case or boundaries.
function outline(text) {
  return text.replace(/[^\x00-\x7f]/gu, ch => ch === 'ſ' ? 's' : ch === 'K' ? 'k' : '\0').toLowerCase();
}

export function mentionsIn(text) {
  if (text.length > 250000) return name => mentionsName(text, name);
  const lower = outline(text);
  const words = new Map();
  for (const match of lower.matchAll(/[a-z]+/g)) {
    const word = match[0];
    if (!words.has(word)) words.set(word, []);
    words.get(word).push(match.index);
  }
  return name => {
    const clean = String(name || '').trim();
    if (clean.length < 3) return false;
    const wanted = outline(clean);
    const word = /^[a-z]+/.exec(wanted);
    if (word) {
      if (!words.get(word[0])?.some(at => lower.startsWith(wanted, at))) return false;
    } else if (!lower.includes(wanted)) return false;
    return mentionsName(text, clean);
  };
}
