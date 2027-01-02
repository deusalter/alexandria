/* Three-way text merge for an open note: lays unsaved edits over a server-side change when they touch different places.
   Returns null when both sides changed the same words, so the caller keeps both versions. */
import { carry, endsOf, plain, withEnds } from './line-ends.js';

const MAX_D = 1200;
const sameItems = (a, b) => a.length === b.length && a.every((x, i) => x === b[i]);

/** Shortest edit script of `a -> b` as non-overlapping hunks `{ a0, a1, rep }` in ascending order of `a0`. */
function diffHunks(a, b) {
  const least = Math.min(a.length, b.length);
  let head = 0, tail = 0;
  while (head < least && a[head] === b[head]) head++;
  while (tail < least - head && a[a.length - 1 - tail] === b[b.length - 1 - tail]) tail++;
  const n = a.length - head - tail, m = b.length - head - tail;
  if (!n && !m) return [];
  if (!n || !m) return [{ a0: head, a1: head + n, rep: b.slice(head, head + m) }];

  const max = Math.min(n + m, MAX_D), offset = max;
  const v = new Int32Array(2 * max + 1);
  const trace = [];
  let foundD = -1;
  for (let d = 0; d <= max; d++) {
    trace.push(v.slice(offset - d, offset + d + 1));
    for (let k = -d; k <= d; k += 2) {
      let x = k === -d || (k !== d && v[offset + k - 1] < v[offset + k + 1]) ? v[offset + k + 1] : v[offset + k - 1] + 1;
      let y = x - k;
      while (x < n && y < m && a[head + x] === b[head + y]) { x++; y++; }
      v[offset + k] = x;
      if (x >= n && y >= m) { foundD = d; break; }
    }
    if (foundD >= 0) break;
  }
  if (foundD < 0) return [{ a0: head, a1: head + n, rep: b.slice(head, head + m) }];

  const matches = [];
  let x = n, y = m;
  for (let d = foundD; d > 0; d--) {
    const prevV = trace[d], k = x - y;
    const prevK = k === -d || (k !== d && prevV[k - 1 + d] < prevV[k + 1 + d]) ? k + 1 : k - 1;
    const prevX = prevV[prevK + d], prevY = prevX - prevK;
    const midX = prevK === k + 1 ? prevX : prevX + 1, midY = midX - k;
    while (x > midX && y > midY) matches.push([--x, --y]);
    x = prevX; y = prevY;
  }
  while (x > 0 && y > 0) matches.push([--x, --y]);
  matches.reverse();

  const hunks = [];
  let ai = 0, bi = 0;
  for (const [mi, mj] of matches) {
    if (mi > ai || mj > bi) hunks.push({ a0: head + ai, a1: head + mi, rep: b.slice(head + bi, head + mj) });
    ai = mi + 1; bi = mj + 1;
  }
  if (n > ai || m > bi) hunks.push({ a0: head + ai, a1: head + n, rep: b.slice(head + bi, head + m) });
  return hunks;
}

const TOKEN_RE = /[\p{L}\p{N}]+|[^\S\n]+|\n|./gu;
const tokenize = s => (s ? s.match(TOKEN_RE) || [] : []);
const safeGap = gap => /[\p{L}\p{N}]/u.test(gap) || gap.includes(']]') || gap.includes('[[') || gap.includes('](') || gap.includes(')') || gap.includes(']') || gap.includes('\n');
const TASK_BOX_RE = /^([ \t]*(?:[-*+]|\d+[.)])[ \t]+\[)([ xX])(\][ \t].*)$/;
const INLINE_LINK_RE = /!?\[\[[^\]\n]+\]\]|!?\[[^\]\n]*\]\([^)\n]+\)/g;

/** True when `baseStr -> theirsStr` only toggled a task checkbox or rewrote link targets on the line (never freeform prose). */
function isStructuralLineEdit(baseStr, theirsStr) {
  const bTask = TASK_BOX_RE.exec(baseStr);
  const tTask = TASK_BOX_RE.exec(theirsStr);
  if (bTask && tTask && bTask[1] === tTask[1] && bTask[3] === tTask[3] && bTask[2] !== tTask[2]) {
    return true;
  }
  const bLinks = baseStr.match(INLINE_LINK_RE);
  const tLinks = theirsStr.match(INLINE_LINK_RE);
  if (bLinks && tLinks && bLinks.length === tLinks.length) {
    const bParts = baseStr.split(INLINE_LINK_RE);
    const tParts = theirsStr.split(INLINE_LINK_RE);
    if (sameItems(bParts, tParts)) return true;
  }
  return false;
}

/** Merges two edits to a single base line (allowing `mine` to have inserted newlines). Returns `{ text, segments }` or null on overlap. */
function mergeLine(baseStr, theirsStr, mineStr, mBase, oBase, wordLevel = false) {
  // If `mine` only appended new lines after `baseStr`, `theirs`'s edit to `baseStr` lives on a separate paragraph.
  if (mineStr.startsWith(baseStr + '\n')) {
    const tail = mineStr.slice(baseStr.length);
    return {
      text: theirsStr + tail,
      segments: [{ m0: mBase + baseStr.length, m1: mBase + mineStr.length, o0: oBase + theirsStr.length, o1: oBase + theirsStr.length + tail.length }],
    };
  }
  // Unless wordLevel is requested (e.g. Step back restoring a cut), never mash two separate prose edits
  // together inside the same line; only merge intra-line structural updates (links/checkboxes).
  if (!wordLevel && !isStructuralLineEdit(baseStr, theirsStr)) return null;
  const bTok = tokenize(baseStr), tTok = tokenize(theirsStr), mTok = tokenize(mineStr);
  const T = diffHunks(bTok, tTok), M = diffHunks(bTok, mTok);
  // Check strict separation and safe gap between any cross-side hunks, keeping identical hunks once.
  const ops = [];
  let ti = 0, mi = 0;
  while (ti < T.length || mi < M.length) {
    const t = T[ti], m = M[mi];
    if (t && m && t.a0 === m.a0 && t.a1 === m.a1 && sameItems(t.rep, m.rep)) {
      ops.push({ side: 'both', a0: t.a0, a1: t.a1, rep: t.rep });
      ti++; mi++;
      continue;
    }
    if (!m || (t && (t.a0 < m.a0 || (t.a0 === m.a0 && t.a1 < m.a1)))) {
      ops.push({ side: 'theirs', ...t });
      ti++;
    } else {
      ops.push({ side: 'mine', ...m });
      mi++;
    }
  }
  for (let i = 1; i < ops.length; i++) {
    const prev = ops[i - 1], cur = ops[i];
    if (prev.a1 > cur.a0) return null;
    if (prev.side !== cur.side && prev.side !== 'both' && cur.side !== 'both') {
      if (prev.a1 === cur.a0) return null;
      const gap = bTok.slice(prev.a1, cur.a0).join('');
      if (!safeGap(gap)) return null;
    }
  }

  let out = '', cur = 0, mPos = mBase, oPos = oBase;
  const segments = [];
  const pushSame = len => {
    if (len >= 0) segments.push({ m0: mPos, m1: mPos + len, o0: oPos, o1: oPos + len });
    mPos += len; oPos += len;
  };
  for (const op of ops) {
    if (op.a0 > cur) {
      const kept = bTok.slice(cur, op.a0).join('');
      out += kept;
      pushSame(kept.length);
    }
    const oldLen = bTok.slice(op.a0, op.a1).join('').length;
    const repStr = op.rep.join('');
    out += repStr;
    if (op.side === 'theirs') {
      mPos += oldLen;
      oPos += repStr.length;
    } else {
      // 'mine' or 'both': `repStr` is literally what stands in `mine` here.
      pushSame(repStr.length);
    }
    cur = op.a1;
  }
  if (cur < bTok.length) {
    const rest = bTok.slice(cur).join('');
    out += rest;
    pushSame(rest.length);
  }
  return { text: out, segments };
}

function makeShift(segments, mergedLen) {
  return pos => {
    if (pos == null) return null;
    for (const s of segments) {
      if (pos >= s.m0 && pos <= s.m1) return s.o0 + (pos - s.m0);
      if (pos < s.m0) return s.o0;
    }
    return mergedLen;
  };
}

const HEAD_RE = /^#{1,6}\s/;

/** Returns true when `theirs` reordered/swapped section headers around identical lines that `mine` edited,
    so a line-based merge would silently leave `mine`'s edit under the swapped heading. */
function hasReorderedSectionConflict(baseL, T, M) {
  if (T.length < 2 || !M.length) return false;
  const removedIn = new Map();
  const addedIn = new Map();
  T.forEach((t, idx) => {
    for (let i = t.a0; i < t.a1; i++) {
      const s = baseL[i].trim();
      if (s) {
        let set = removedIn.get(s);
        if (!set) removedIn.set(s, (set = new Set()));
        set.add(idx);
      }
    }
    for (const line of t.rep) {
      const s = line.trim();
      if (s) {
        let set = addedIn.get(s);
        if (!set) addedIn.set(s, (set = new Set()));
        set.add(idx);
      }
    }
  });
  const reorderedHunks = new Set();
  for (const [s, rem] of removedIn) {
    const add = addedIn.get(s);
    if (!add) continue;
    for (const r of rem) for (const a of add) if (r !== a) { reorderedHunks.add(r); reorderedHunks.add(a); }
  }
  if (!reorderedHunks.size) return false;
  const reorderedLines = new Set();
  for (const idx of reorderedHunks) {
    const t = T[idx];
    for (let i = t.a0; i < t.a1; i++) reorderedLines.add(i);
  }
  const freq = new Map();
  for (const l of baseL) {
    const s = l.trim();
    if (s) freq.set(s, (freq.get(s) || 0) + 1);
  }
  for (const m of M) {
    for (let i = Math.min(m.a0, baseL.length - 1); i >= 0; i--) {
      if (HEAD_RE.test(baseL[i])) {
        if (reorderedLines.has(i)) return true;
        break;
      }
    }
    for (let i = Math.min(m.a0, baseL.length) - 1; i >= 0; i--) {
      if (reorderedLines.has(i)) return true;
      const s = baseL[i].trim();
      if (s && freq.get(s) === 1) break;
    }
  }
  return false;
}

/**
 * Three-way merge of `baseRaw`, `theirsRaw` (server/disk), and `mineRaw` (unsaved editor text).
 * Returns `{ text, changed, shift }` when the two sides touch different places, or `null` on real overlap.
 * `shift(pos)` maps a character offset in `plain(mineRaw)` to the matching offset in `plain(text)`.
 */
export function mergeText(baseRaw, theirsRaw, mineRaw, { wordLevel = false } = {}) {
  const base = plain(baseRaw), theirs = plain(theirsRaw), mine = plain(mineRaw);
  if (theirs === base) return { text: mineRaw, changed: false, shift: pos => pos };
  if (mine === base) return { text: theirsRaw, changed: true, shift: null };
  if (mine === theirs) return { text: theirsRaw, changed: false, shift: pos => pos };
  // Never silently merge over a file that was emptied completely on either side.
  if ((!theirs.trim() || !mine.trim()) && base.trim()) return null;

  const baseL = base.split('\n'), theirsL = theirs.split('\n'), mineL = mine.split('\n');
  const T = diffHunks(baseL, theirsL), M = diffHunks(baseL, mineL);
  if (hasReorderedSectionConflict(baseL, T, M)) return null;

  const outLines = [];
  const segments = [];
  let cursor = 0, ti = 0, mi = 0, mPos = 0, oPos = 0;

  const emitUnchanged = to => {
    for (let i = cursor; i < to; i++) {
      const line = baseL[i];
      outLines.push(line);
      segments.push({ m0: mPos, m1: mPos + line.length, o0: oPos, o1: oPos + line.length });
      mPos += line.length + 1;
      oPos += line.length + 1;
    }
    cursor = to;
  };
  const linesLen = lines => lines.reduce((sum, l) => sum + l.length + 1, 0);
  const emitMine = h => {
    for (const line of h.rep) {
      outLines.push(line);
      segments.push({ m0: mPos, m1: mPos + line.length, o0: oPos, o1: oPos + line.length });
      mPos += line.length + 1;
      oPos += line.length + 1;
    }
    cursor = h.a1;
  };
  const emitTheirs = h => {
    for (const line of h.rep) outLines.push(line);
    mPos += linesLen(baseL.slice(h.a0, h.a1));
    oPos += linesLen(h.rep);
    cursor = h.a1;
  };

  while (ti < T.length || mi < M.length) {
    const t = T[ti], m = M[mi];
    if (!m) {
      emitUnchanged(t.a0);
      emitTheirs(t);
      ti++;
      continue;
    }
    if (!t) {
      emitUnchanged(m.a0);
      emitMine(m);
      mi++;
      continue;
    }
    // Identical hunk on both sides.
    if (t.a0 === m.a0 && t.a1 === m.a1 && sameItems(t.rep, m.rep)) {
      emitUnchanged(t.a0);
      emitMine(m);
      ti++; mi++;
      continue;
    }
    // Both inserted different lines at the exact same line boundary -> conflict.
    if (t.a0 === t.a1 && m.a0 === m.a1 && t.a0 === m.a0) return null;
    // Strictly ordered: `t` before `m`.
    if (t.a1 < m.a0 || (t.a1 === m.a0 && (t.a0 < t.a1 ? (t.rep.length > 0 || m.a0 < m.a1) : m.a0 < m.a1))) {
      emitUnchanged(t.a0);
      emitTheirs(t);
      ti++;
      continue;
    }
    // Strictly ordered: `m` before `t`.
    if (m.a1 < t.a0 || (m.a1 === t.a0 && (m.a0 < m.a1 ? (m.rep.length > 0 || t.a0 < t.a1) : t.a0 < t.a1))) {
      emitUnchanged(m.a0);
      emitMine(m);
      mi++;
      continue;
    }
    // Single-line overlap: merge intra-line only when the edits are strictly separated by untouched content.
    if (t.a0 === m.a0 && t.a1 === m.a1 && t.a1 - t.a0 === 1 && (t.rep.length === 1 || m.rep.length === 1)) {
      emitUnchanged(t.a0);
      const merged = mergeLine(baseL[t.a0], t.rep.join('\n'), m.rep.join('\n'), mPos, oPos, wordLevel);
      if (!merged) return null;
      const mergedLines = merged.text.split('\n');
      for (const line of mergedLines) outLines.push(line);
      segments.push(...merged.segments);
      mPos += linesLen(m.rep);
      oPos += linesLen(mergedLines);
      cursor = t.a1;
      ti++; mi++;
      continue;
    }
    return null;
  }
  emitUnchanged(baseL.length);

  const mergedPlain = outLines.join('\n');
  const ends = carry(endsOf(theirsRaw), theirs, mergedPlain);
  const text = withEnds(mergedPlain, ends);
  return { text, changed: text !== mineRaw, shift: makeShift(segments, mergedPlain.length) };
}
