// Finding a passage again in a text that goes on being written, and telling which of its words another wording changes.
// Used by the page and by the server.
export const NEAR = 48;
const MAX_NEAR = 2000;
const WORD = /[\p{L}\p{N}]/u;
const same = (a, b) => { let n = 0; const most = Math.min(a.length, b.length); while (n < most && a[n] === b[n]) n++; return n; };
const sameEnd = (a, b) => { let n = 0; const most = Math.min(a.length, b.length); while (n < most && a.at(-1 - n) === b.at(-1 - n)) n++; return n; };
const once = (text, s) => { if (!s) return false; const i = text.indexOf(s); return i >= 0 && text.indexOf(s, i + 1) < 0; };
const hasDupLeft = (s, dup) => dup >= 6 && (/\n/.test(s.slice(-dup)) || dup >= 16) && WORD.test(s.slice(-dup));
const hasDupRight = (s, dup) => dup >= 6 && (/\n/.test(s.slice(0, dup)) || dup >= 16) && WORD.test(s.slice(0, dup));
const crossesLeft = (before, n) => /\n\n/.test(before.slice(-n));
const crossesRight = (after, n) => /\n\n|\n#/.test(after.slice(0, n));

/** Whether a single surviving side may stand for both when the other side no longer matches. */
export function singleSideAllowed(before, after, need, side) {
  const [needB = 0, needA = 0, dupB = 0, dupA = 0] = need;
  const dupL = hasDupLeft(before, dupB), dupR = hasDupRight(after, dupA);
  if (side === 'left') {
    if (!needA) return true;
    const rightInBlock = !crossesRight(after, needA);
    if (rightInBlock && dupL && crossesLeft(before, needB)) return false;
    if (dupL && dupR && rightInBlock) return false;
    return true;
  }
  if (!needB) return true;
  if (/\n#/.test(after.slice(0, needA)) && dupL) return false;
  const leftInBlock = !crossesLeft(before, needB);
  if (crossesRight(after, needA) && dupL && (leftInBlock || dupR)) return false;
  if (dupL && dupR && leftInBlock) return false;
  return true;
}

function uniqueLeft(text, from, altText) {
  const limit = Math.min(from, MAX_NEAR);
  if (!limit) return { need: 0, dup: 0 };
  const isOnce = (s) => once(text, s) && (!altText || once(altText, s));
  const full = text.slice(from - limit, from);
  if (!WORD.test(full) || !isOnce(full)) return { need: 0, dup: limit };
  let lo = 1, hi = limit;
  while (lo < hi) { const mid = (lo + hi) >> 1; if (isOnce(text.slice(from - mid, from))) hi = mid; else lo = mid + 1; }
  const dup = lo - 1;
  let need = lo;
  while (need < limit && !WORD.test(text.slice(from - need, from))) need++;
  if (!WORD.test(text[from - need])) {
    let k = need;
    while (k < limit && !WORD.test(text[from - k])) k++;
    if (WORD.test(text[from - k])) need = k;
  }
  while (need < limit && WORD.test(text[from - need - 1])) need++;
  return { need, dup };
}

function uniqueRight(text, to, altText) {
  const limit = Math.min(text.length - to, MAX_NEAR);
  if (!limit) return { need: 0, dup: 0 };
  const isOnce = (s) => once(text, s) && (!altText || once(altText, s));
  const full = text.slice(to, to + limit);
  if (!WORD.test(full) || !isOnce(full)) return { need: 0, dup: limit };
  let lo = 1, hi = limit;
  while (lo < hi) { const mid = (lo + hi) >> 1; if (isOnce(text.slice(to, to + mid))) hi = mid; else lo = mid + 1; }
  const dup = lo - 1;
  let need = lo;
  while (need < limit && !WORD.test(text.slice(to, to + need))) need++;
  if (!WORD.test(text[to + need - 1])) {
    let k = need;
    while (k < limit && !WORD.test(text[to + k - 1])) k++;
    if (WORD.test(text[to + k - 1])) need = k;
  }
  while (need < limit && WORD.test(text[to + need])) need++;
  return { need, dup };
}

// p: { words, before, after, at, need? }. Where its words stand, or -1. The same words somewhere else are not it: what stood
// beside them has to tell this place apart from every other place in the text, both when it was anchored and now. The empty
// lines a file ends with are not among it: the page does not have them.
export function locate(text, p) {
  if (!p.words) return -1;
  const before = p.before || '', after = (p.after || '').replace(/\s+$/, '');
  if (Array.isArray(p.need)) {
    const [needB = 0, needA = 0] = p.need;
    if (needB < 0 && needA < 0) return -1;
    const matches = [];
    for (let i = text.indexOf(p.words); i >= 0; i = text.indexOf(p.words, i + 1)) {
      const lb = sameEnd(before, text.slice(Math.max(0, i - before.length), i));
      const la = same(after, text.slice(i + p.words.length, i + p.words.length + after.length));
      if (!needB && !needA) {
        if (lb === before.length && la === after.length && (before || after ? once(text, before + p.words + after) : text.trim() === p.words.trim())) matches.push(i);
        continue;
      }
      const leftHit = lb ? before.slice(before.length - lb) : '';
      const rightHit = la ? after.slice(0, la) : '';
      const leftOk = needB > 0 && lb >= needB && once(text, leftHit);
      const rightOk = needA > 0 && la >= needA && once(text, rightHit);
      if (!leftOk && !rightOk) continue;
      const floor = Math.min(12, before.length + after.length);
      if (leftOk && rightOk) {
        if (lb + la >= floor) matches.push(i);
      } else if (leftOk) {
        if (lb >= Math.min(12, before.length) && singleSideAllowed(before, after, p.need, 'left')) matches.push(i);
      } else if (la >= Math.min(12, after.length) && singleSideAllowed(before, after, p.need, 'right')) {
        matches.push(i);
      }
    }
    return matches.length === 1 ? matches[0] : -1;
  }
  // Legacy / manual anchor without `need`: bare `{ words }` (no context) is used only to point at a selection;
  // any anchor with context still refuses ties and look-alike headings.
  if (!before && !after) return text.indexOf(p.words);
  const minChars = Math.min(20, before.length + after.length), matches = [];
  for (let i = text.indexOf(p.words); i >= 0; i = text.indexOf(p.words, i + 1)) {
    const lb = sameEnd(before, text.slice(Math.max(0, i - before.length), i));
    const la = same(after, text.slice(i + p.words.length, i + p.words.length + after.length));
    if (lb + la < minChars) continue;
    const missedHead = /(?:^|\n)#/.test(before.slice(0, before.length - lb));
    if (missedHead && (la < after.length || /(?:^|\n)#/.test(after))) continue;
    const leftHit = before.slice(before.length - lb), rightHit = after.slice(0, la);
    const uniqueNow = (lb >= Math.min(12, before.length) && once(text, leftHit))
      || (la >= Math.min(12, after.length) && once(text, rightHit))
      || once(text, leftHit + p.words + rightHit);
    if (uniqueNow) matches.push(i);
  }
  return matches.length === 1 ? matches[0] : -1;
}
// The same, but not where a letter or a hyphen has come to an end of it that was none before: twenty is not in twenty-one.
const GOES_ON = /[\p{L}\p{M}\p{N}-]/u;
export function stands(text, p) {
  const i = locate(text, p), grown = (now, was) => GOES_ON.test(now || ' ') && !GOES_ON.test(was || ' '); return i < 0 || grown(text[i - 1], (p.before || '').at(-1)) || grown(text[i + p.words.length], (p.after || '')[0]) ? -1 : i;
}
export function anchor(text, from, to, alt = null) {
  const words = text.slice(from, to);
  const altText = typeof alt === 'string' && alt !== words ? text.slice(0, from) + alt + text.slice(to) : null;
  const L = uniqueLeft(text, from, altText);
  const R = uniqueRight(text, to, altText);
  let leftLen = Math.min(from, MAX_NEAR, Math.max(NEAR, L.need ? L.need + 16 : NEAR));
  let rightLen = Math.min(text.length - to, MAX_NEAR, Math.max(NEAR, R.need ? R.need + 16 : NEAR));
  let need = [L.need, R.need, L.dup, R.dup];
  if (!L.need && !R.need) {
    if (!words && !from && to === text.length) {
      need = [0, 0, 0, 0];
    } else {
      const maxL = Math.min(from, MAX_NEAR), maxR = Math.min(text.length - to, MAX_NEAR);
      const fits = (l, r) => {
        const b = text.slice(from - l, from), a = text.slice(to, to + r);
        return once(text, b + words + a) && (!altText || once(altText, b + alt + a));
      };
      if (fits(leftLen, rightLen)) {
        need = [0, 0, L.dup, R.dup];
      } else if (fits(maxL, maxR)) {
        let lo = Math.max(leftLen, rightLen), hi = Math.max(maxL, maxR);
        while (lo < hi) { const mid = (lo + hi) >> 1; if (fits(Math.min(maxL, mid), Math.min(maxR, mid))) hi = mid; else lo = mid + 1; }
        leftLen = Math.min(maxL, lo);
        rightLen = Math.min(maxR, lo);
        need = [0, 0, L.dup, R.dup];
      } else {
        need = [-1, -1, L.dup, R.dup];
      }
    }
  }
  return { before: text.slice(from - leftLen, from), words, after: text.slice(to, to + rightLen), at: from, need };
}

const TOKEN = /[\p{L}\p{N}]+(?:['’][\p{L}\p{N}]+)*|\s+|[^\p{L}\p{N}\s]/gu, isWord = (t) => /[\p{L}\p{N}]/u.test(t);
// What another wording changes: [{ from, to, insert }], counted from the beginning of the words. Changes with only a word or
// two between them are one change: that is how a hand would strike it.
export function runs(words, instead) {
  if (words === instead) return []; const a = words.match(TOKEN) || [], b = instead.match(TOKEN) || []; if (a.length * b.length > 1e6) return [{ from: 0, to: words.length, insert: instead }];
  const L = Array.from({ length: a.length + 1 }, () => new Uint16Array(b.length + 1)); for (let i = a.length - 1; i >= 0; i--) for (let j = b.length - 1; j >= 0; j--) L[i][j] = a[i] === b[j] ? L[i + 1][j + 1] + 1 : Math.max(L[i + 1][j], L[i][j + 1]);
  const out = []; let i = 0, j = 0, at = 0, now = null, kept = '', keptWords = 0;
  const change = () => { if (now && keptWords < 3 && kept) { now.to = at; now.insert += kept; } else if (!now || kept) out.push(now = { from: at, to: at, insert: '' }); kept = ''; keptWords = 0; };
  while (i < a.length || j < b.length) {
    if (i < a.length && j < b.length && a[i] === b[j]) { kept += a[i]; if (isWord(a[i])) keptWords++; at += a[i].length; i++; j++; }
    else if (i < a.length && (j >= b.length || L[i + 1][j] >= L[i][j + 1])) { change(); at += a[i++].length; now.to = at; }
    else { change(); now.insert += b[j++]; }
  }
  return out;
}
export const reworded = (words, list) => { let out = '', at = 0; for (const r of list) { out += words.slice(at, r.from) + r.insert; at = r.to; } return out + words.slice(at); };

/** A claim you took from an errand or from two agents is kept among the notes agents proposed, with its passage from there.
    It is no such note. */
export const ofErrand = p => !p.source && /^[es]-\d+: /.test(p.reason || '');
