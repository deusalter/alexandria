// A page that another program saved in an older lettering has all its words, and the app reads some of its letters
// wrongly. It can be written again in the lettering used here, letter for letter. That is offered only where nothing
// is guessed: damage in a page of today's lettering, or another lettering, would make other words of it.

// A page of words holds none of these. Bytes that mean nothing in a lettering come out as one of them.
const NONE = /[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f-\u009f\ufffd\ufffe\uffff]/;
const PIECES = /[\p{L}\p{M}]+|[^\u0000-\u007f]/gu;

/**
 * The words of such a page, or null. `sure`: its first bytes say which lettering it is in (UTF-16). Without that it is
 * read as Western Windows letters, which nearly any bytes can be: then `knownFrom` has to say so as well.
 */
export function readOlderLetters(buf) {
  const said = buf[0] === 0xff && buf[1] === 0xfe ? 'utf-16le' : buf[0] === 0xfe && buf[1] === 0xff ? 'utf-16be' : null;
  try {
    const text = new TextDecoder(said || 'windows-1252', { fatal: true }).decode(buf);
    return NONE.test(text) || !/\p{L}/u.test(text) ? null : { text, sure: Boolean(said) };
  } catch { return null; }
}

/** Whether every word with such a letter, and every such sign, stood in the page on an earlier day too. */
export function knownFrom(text, earlier) {
  const pieces = (s) => s.normalize('NFC').toLowerCase().match(PIECES) || [];
  const had = new Set(pieces(earlier));
  return pieces(text).every((piece) => /^[\u0000-\u007f]+$/.test(piece) || had.has(piece));
}
