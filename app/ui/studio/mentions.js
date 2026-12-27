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
