// A page that another program saved in an older lettering has all its words, and the app reads some of its letters
// wrongly. It can be written again in the lettering used here, letter for letter.
const HIGH = /[^\u0000-\u007f]/g;

/** Whole letters of more than one byte, as UTF-8 writes them, and the bytes that are none. */
function weigh(buf) {
  let whole = 0;
  let stray = 0;
  for (let i = 0; i < buf.length; i++) {
    if (buf[i] < 0x80) continue;
    const n = buf[i] >= 0xf0 && buf[i] < 0xf5 ? 3 : buf[i] >= 0xe0 ? 2 : buf[i] >= 0xc2 && buf[i] < 0xe0 ? 1 : 0;
    if (n && buf[i] < 0xf5 && i + n < buf.length && [...buf.subarray(i + 1, i + 1 + n)].every((b) => b >= 0x80 && b < 0xc0)) { whole++; i += n; } else stray++;
  }
  return { whole, stray };
}

/**
 * The words of such a page, or null when they cannot be told for certain enough: a page of UTF-8 with damage in it, or
 * one whose letters are mostly outside ASCII (Cyrillic, Greek, Japanese), where a guess would make other words of it.
 */
export function readOlderLetters(buf) {
  if (buf[0] === 0xff && buf[1] === 0xfe) return decode('utf-16le', buf);
  if (buf[0] === 0xfe && buf[1] === 0xff) return decode('utf-16be', buf);
  const { whole, stray } = weigh(buf);
  if (!stray || whole || buf.includes(0)) return null;
  const text = decode('windows-1252', buf);
  if (text === null || /[\u0001-\u0008\u000b\u000c\u000e-\u001f\u007f-\u009f]/.test(text)) return null;
  const letters = (text.match(/\p{L}/gu) || []).length;
  const high = text.match(HIGH) || [];
  // In a page of Western words they stand among plain letters, and few are signs that no sentence has.
  if (high.length * 3 > letters || high.filter((c) => /[\p{L}‘’“”–—…«»‹›„‚¿¡°§·€£©®™•½¼¾²³×\u00a0]/u.test(c)).length < high.length) return null;
  return text;
}

function decode(name, buf) {
  try { return new TextDecoder(name, { fatal: true }).decode(buf); } catch { return null; }
}
