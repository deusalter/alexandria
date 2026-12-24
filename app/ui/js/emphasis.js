// Ctrl B and Ctrl I as you type: once for bold, your words, once more and you go on plain. The Studio and the notes ask here.
// n: how many stars, 1 or 2. before, after: the line on both sides of the caret.
// -> what goes in for so many letters back and ahead, and how far the caret moves; or null: there is nothing to end here.
const WHOLE = /(?<![*\\])(\*{1,3})(?=[^\s*])[^*]*[^\s*\\]\1(?!\*)/g;
export function ended(before, after, n) {
  const signs = '*'.repeat(n), fits = (k) => k === n || k === 3;
  const plain = (s) => { for (let was; was !== s;) { was = s; s = s.replace(WHOLE, (x) => ' '.repeat(x.length - 1) + 'x'); } return s; };
  const half = /(?<![*\\])\*{3}(?=[^\s*])[^*]*[^\s*\\](\*{1,2})([^*]*)$/.exec(before);               // bold and italic, and one of the two has ended
  const [, open = '', words = ''] = half ? [half, '*'.repeat(3 - half[1].length), 'x' + half[2]] : /(?<!\\)(\*+)([^*]*)$/.exec(plain(before)) || [], close = /^\*+/.exec(after)?.[0].length || 0;
  if (fits(open.length) && close >= n && (n === 2 || close !== 2)) {
    if (!words) return { back: n, ahead: n, insert: '', caret: -n };                              // nothing written: they go again
    const air = /\s*$/.exec(words)[0]; if (air.length === words.length) return { back: n + air.length, ahead: n, insert: air, caret: -n };
    return { back: air.length, ahead: n, insert: signs + air, caret: n };                          // the space after the last word is plain
  }
  // Straight after bold words, once more: you go on with them.
  const last = [...before.matchAll(WHOLE)].at(-1); return last && last.index + last[0].length === before.length && fits(last[1].length) && !/^[*\p{L}\p{N}]/u.test(after) ? { back: 0, ahead: 0, insert: '', caret: -n } : null;
}
