// Carrying a changed passage from the text it stood in to the text of today by comparing the two texts
// line by line (and by words inside a single changed line), instead of guessing from look-alike surroundings.
// Used by Step back, putting a change in, and shown suggestions, on both server and browser.

const HEADING = /^[ \t]*(#{1,6})[ \t]+(.+?)(?:[ \t]+#+[ \t]*)?$/;
const BOLD_HEADING = /^[ \t]*(\*\*|__)([^*\n_]{1,80})\1[ \t]*$/;
const FIELD = /^[ \t]*[A-Za-z][A-Za-z0-9 _-]{0,28}:[ \t]+\S/;
const FIELD_CONT = /^[ \t]*(?:[A-Za-z][A-Za-z0-9 _-]{0,28}:|[-*+])[ \t]+\S/;
const FENCE = /^[ \t]*(`{3,}|~{3,})/;
const TOKEN = /[\p{L}\p{N}]+|[^\S\n]+|./gu;
const SPACE = /^\s+$/;
const MAX_D = 2000;
const MAX_SNAPS = 512;

const snaps = new Map();

/** Fast deterministic 64-bit hex hash of a string, synchronous in both Node and browser. */
export function snapHash(text) {
  let h1 = 0xdeadbeef ^ text.length, h2 = 0x41c6ce57 ^ text.length;
  for (let i = 0; i < text.length; i++) {
    const ch = text.charCodeAt(i);
    h1 = Math.imul(h1 ^ ch, 2654435761);
    h2 = Math.imul(h2 ^ ch, 1597334677);
  }
  h1 = Math.imul(h1 ^ (h1 >>> 16), 2246822507) ^ Math.imul(h2 ^ (h2 >>> 13), 3266489909);
  h2 = Math.imul(h2 ^ (h2 >>> 16), 2246822507) ^ Math.imul(h1 ^ (h1 >>> 13), 3266489909);
  return (h2 >>> 0).toString(16).padStart(8, '0') + (h1 >>> 0).toString(16).padStart(8, '0');
}

/** Remembers `text` under its content hash in the in-memory cache and returns that 16-hex-char hash. */
export function rememberSnap(text) {
  if (typeof text !== 'string') return null;
  const h = snapHash(text);
  if (snaps.has(h)) {
    snaps.delete(h);
    snaps.set(h, text);
    return h;
  }
  snaps.set(h, text);
  if (snaps.size > MAX_SNAPS) snaps.delete(snaps.keys().next().value);
  return h;
}

/** Looks up a snapshot text by hash from an optional override map/object or the in-memory cache. */
export function readSnap(hash, extra = null) {
  if (!hash || typeof hash !== 'string') return null;
  if (extra) {
    const hit = extra instanceof Map ? extra.get(hash) : Object.hasOwn(extra, hash) ? extra[hash] : undefined;
    if (typeof hit === 'string') return hit;
  }
  const hit = snaps.get(hash);
  return typeof hit === 'string' ? hit : null;
}

/** Hydrates the in-memory snapshot cache from a Map or plain object `{ [hash]: text }`. */
export function loadSnaps(entries) {
  if (!entries) return;
  const pairs = entries instanceof Map ? entries.entries() : Object.entries(entries);
  for (const [h, text] of pairs) {
    if (typeof h === 'string' && typeof text === 'string') {
      if (snaps.has(h)) snaps.delete(h);
      snaps.set(h, text);
      if (snaps.size > MAX_SNAPS) snaps.delete(snaps.keys().next().value);
    }
  }
}

const samePath = (a, b) => a.length === b.length && a.every((x, i) => x === b[i]);

/** Builds a heading-section lookup so `pathAt(offset, beforeHeading)` gives the section path (ATX heading, standalone bold heading, or key-value record header) above `offset`. */
function makePathLookup(text) {
  const sections = [];
  const stack = [];
  let pos = 0, fence = null, prevBlank = true;
  const fm = /^---\n[\s\S]*?\n(?:---|\.\.\.)(?:\n|$)/.exec(text);
  if (fm) {
    sections.push({ start: 0, end: fm[0].length, path: [] });
    pos = fm[0].length;
  }
  while (pos <= text.length) {
    const nl = text.indexOf('\n', pos);
    const end = nl < 0 ? text.length : nl + 1;
    const line = text.slice(pos, nl < 0 ? text.length : nl);
    const blank = !line.trim();
    const f = FENCE.exec(line);
    if (f) {
      if (!fence) fence = f[1][0];
      else if (f[1][0] === fence) fence = null;
      sections.push({ start: pos, end, path: stack.map((h) => h.label) });
    } else if (!fence) {
      if (blank) {
        const cur = stack.map((h) => h.label), prev = sections.at(-1);
        if (prev && !prev.prePath && samePath(prev.path, cur)) prev.end = end;
        else sections.push({ start: pos, end, path: cur });
      } else {
        const hm = HEADING.exec(line);
        let bm = null, isFieldRec = false;
        if (!hm && prevBlank) {
          const b = BOLD_HEADING.exec(line);
          if (b && !/[.!?…]$/.test(b[2].trim())) bm = b;
          else if (FIELD.test(line) && nl >= 0) {
            let look = end;
            let nextNl = text.indexOf('\n', look);
            let nextLine = text.slice(look, nextNl < 0 ? text.length : nextNl);
            if (!nextLine.trim() && nextNl >= 0) {
              look = nextNl + 1;
              nextNl = text.indexOf('\n', look);
              nextLine = text.slice(look, nextNl < 0 ? text.length : nextNl);
            }
            if (FIELD_CONT.test(nextLine)) isFieldRec = true;
          }
        }
        if (hm || bm || isFieldRec) {
          const prePath = stack.map((h) => h.label);
          const lvl = hm ? hm[1].length : bm ? 7 : 8;
          const label = hm ? `${hm[1]} ${hm[2].trim()}` : bm ? `**${bm[2].trim()}**` : line.trim();
          while (stack.length && stack.at(-1).lvl >= lvl) stack.pop();
          sections.push({ start: pos, end, path: stack.map((h) => h.label), prePath });
          stack.push({ lvl, label });
        } else {
          if (prevBlank && stack.length && stack.at(-1).lvl === 8 && !FIELD_CONT.test(line)) stack.pop();
          const cur = stack.map((h) => h.label), prev = sections.at(-1);
          if (prev && !prev.prePath && samePath(prev.path, cur)) prev.end = end;
          else sections.push({ start: pos, end, path: cur });
        }
      }
    } else {
      const cur = stack.map((h) => h.label), prev = sections.at(-1);
      if (prev && !prev.prePath && samePath(prev.path, cur)) prev.end = end;
      else sections.push({ start: pos, end, path: cur });
    }
    prevBlank = blank;
    if (nl < 0) break;
    pos = end;
  }
  return (offset, beforeHeading = false) => {
    const at = Math.max(0, Math.min(offset, text.length));
    let lo = 0, hi = sections.length - 1;
    while (lo <= hi) {
      const mid = (lo + hi) >> 1, s = sections[mid];
      if (at < s.start) hi = mid - 1;
      else if (at >= s.end && mid < sections.length - 1) lo = mid + 1;
      else return beforeHeading && s.prePath && at === s.start ? s.prePath : s.path;
    }
    return sections.at(-1)?.path || [];
  };
}

/** Splits `text` into `{ text, start, end, fullEnd }` line records. */
function splitLines(text) {
  const out = [];
  let pos = 0;
  for (;;) {
    const nl = text.indexOf('\n', pos);
    if (nl < 0) {
      out.push({ text: text.slice(pos), start: pos, end: text.length, fullEnd: text.length });
      break;
    }
    out.push({ text: text.slice(pos, nl), start: pos, end: nl, fullEnd: nl + 1 });
    pos = nl + 1;
  }
  return out;
}

/** Binary search: index of line containing `offset` (inclusive of line's trailing `\n`). */
function lineAt(lines, offset) {
  let lo = 0, hi = lines.length - 1;
  while (lo <= hi) {
    const mid = (lo + hi) >> 1, l = lines[mid];
    if (offset < l.start) hi = mid - 1;
    else if (offset >= l.fullEnd && mid < lines.length - 1) lo = mid + 1;
    else return mid;
  }
  return lines.length - 1;
}

/** Exact Myers LCS alignment for slices `a[a0..a1)` vs `b[b0..b1)`. Writes `map[i] = j` (or leaves -1).
    Prefers earlier (leftmost) matches on ties. Falls back to Patience unique anchors when edit distance > MAX_D. */
function myersRange(a, a0, a1, b, b0, b1, map) {
  // Trim equal prefix first, then equal suffix.
  while (a0 < a1 && b0 < b1 && a[a0] === b[b0]) { map[a0++] = b0++; }
  while (a0 < a1 && b0 < b1 && a[a1 - 1] === b[b1 - 1]) { map[--a1] = --b1; }
  const n = a1 - a0, m = b1 - b0;
  if (!n || !m) return;

  const max = Math.min(n + m, MAX_D);
  const v = new Int32Array(2 * max + 1);
  const trace = [];
  let found = -1;
  for (let d = 0; d <= max; d++) {
    trace.push(v.slice(max - d, max + d + 1));
    for (let k = -d; k <= d; k += 2) {
      let x = k === -d || (k !== d && v[max + k - 1] < v[max + k + 1]) ? v[max + k + 1] : v[max + k - 1] + 1;
      let y = x - k;
      while (x < n && y < m && a[a0 + x] === b[b0 + y]) { x++; y++; }
      v[max + k] = x;
      if (x >= n && y >= m) { found = d; break; }
    }
    if (found >= 0) break;
  }

  if (found < 0) {
    // Huge edit distance (> MAX_D): anchor on lines unique to both ranges via Patience LIS, then align gaps.
    const posA = new Map(), posB = new Map();
    for (let i = a0; i < a1; i++) posA.set(a[i], posA.has(a[i]) ? -1 : i);
    for (let j = b0; j < b1; j++) posB.set(b[j], posB.has(b[j]) ? -1 : j);
    const pairs = [];
    for (const [s, i] of posA) {
      if (i < 0) continue;
      const j = posB.get(s);
      if (j !== undefined && j >= 0) pairs.push([i, j]);
    }
    if (!pairs.length) return;
    pairs.sort((p, q) => p[0] - q[0]);
    // Longest increasing subsequence on j
    const tails = [], prev = new Int32Array(pairs.length).fill(-1);
    for (let idx = 0; idx < pairs.length; idx++) {
      const j = pairs[idx][1];
      let lo = 0, hi = tails.length;
      while (lo < hi) { const mid = (lo + hi) >> 1; if (pairs[tails[mid]][1] < j) lo = mid + 1; else hi = mid; }
      if (lo > 0) prev[idx] = tails[lo - 1];
      tails[lo] = idx;
    }
    const anchors = [];
    for (let idx = tails.at(-1); idx >= 0; idx = prev[idx]) anchors.push(pairs[idx]);
    anchors.reverse();
    let curA = a0, curB = b0;
    for (const [ia, jb] of anchors) {
      if (ia > curA && jb > curB) myersRange(a, curA, ia, b, curB, jb, map);
      map[ia] = jb;
      curA = ia + 1; curB = jb + 1;
    }
    if (curA < a1 && curB < b1) myersRange(a, curA, a1, b, curB, b1, map);
    return;
  }

  let x = n, y = m;
  for (let d = found; d > 0; d--) {
    const prevV = trace[d], k = x - y;
    const prevK = k === -d || (k !== d && prevV[k - 1 + d] < prevV[k + 1 + d]) ? k + 1 : k - 1;
    const prevX = prevV[prevK + d], prevY = prevX - prevK;
    const midX = prevK === k + 1 ? prevX : prevX + 1, midY = midX - k;
    while (x > midX && y > midY) { x--; y--; map[a0 + x] = b0 + y; }
    x = prevX; y = prevY;
  }
  while (x > 0 && y > 0) { x--; y--; map[a0 + x] = b0 + y; }
}

/** Computes both leftmost (`fwd`) and rightmost (`rev`) optimal LCS index mappings from `a` to `b`. */
function alignSeq(a, b) {
  const n = a.length, m = b.length;
  const fwd = new Int32Array(n).fill(-1);
  const rev = new Int32Array(n).fill(-1);
  let same = n === m;
  if (same) { for (let i = 0; i < n; i++) if (a[i] !== b[i]) { same = false; break; } }
  if (same) {
    for (let i = 0; i < n; i++) { fwd[i] = i; rev[i] = i; }
    return { fwd, rev };
  }
  myersRange(a, 0, n, b, 0, m, fwd);
  const ra = a.slice().reverse(), rb = b.slice().reverse();
  const rmap = new Int32Array(n).fill(-1);
  myersRange(ra, 0, n, rb, 0, m, rmap);
  for (let i = 0; i < n; i++) if (rmap[i] >= 0) rev[n - 1 - i] = m - 1 - rmap[i];
  return { fwd, rev };
}

/** Builds (or retrieves from `cache`) the line-level alignment and heading lookups between `was` and `now`. */
function getAlignment(was, now, cache) {
  let byNow = cache?.get(was);
  if (byNow && byNow.has(now)) return byNow.get(now);
  const A = splitLines(was), B = splitLines(now);
  const pathA = makePathLookup(was), pathB = makePathLookup(now);
  // Key each line under an ATX heading with its heading path so lines from one section (e.g. ## Mira)
  // never align onto identical lines appended under another heading (e.g. ## Sal).
  const keyOf = (lines, pathFn) => lines.map((l) => {
    const p = pathFn(l.start);
    return p.length ? p.join('\0') + '\0' + l.text : l.text;
  });
  const { fwd, rev } = alignSeq(keyOf(A, pathA), keyOf(B, pathB));
  const data = { A, B, fwd, rev, pathA, pathB };
  if (cache) {
    if (!byNow) cache.set(was, (byNow = new Map()));
    byNow.set(now, data);
  }
  return data;
}

/** Tokenizes a line into `{ text, start, end }` word/space/punctuation tokens. */
function tokenizeLine(line) {
  const out = [];
  if (!line) return out;
  for (const m of line.matchAll(TOKEN)) out.push({ text: m[0], start: m.index, end: m.index + m[0].length });
  return out;
}

/** Resolves a `(fwd, rev)` candidate pair: returns the unique offset, or either offset when both give the exact same resulting text, else -1. */
function resolvePair(now, posF, lenF, posR, lenR, rep) {
  if (posF < 0 || posR < 0) return -1;
  if (posF === posR && lenF === lenR) return posF;
  if (typeof rep !== 'string') return -1;
  const textF = now.slice(0, posF) + rep + now.slice(posF + lenF);
  const textR = now.slice(0, posR) + rep + now.slice(posR + lenR);
  return textF === textR ? posF : -1;
}

/** Collapses every contiguous occurrence of `span` tokens into one atomic token so punctuation ties (like a trailing '.') cannot split the span. */
function collapseSpan(tokens, span) {
  const k = span.length;
  if (k <= 1) return tokens;
  const out = [];
  for (let i = 0; i < tokens.length; ) {
    let hit = i + k <= tokens.length;
    for (let j = 0; hit && j < k; j++) if (tokens[i + j].text !== span[j]) hit = false;
    if (hit) {
      out.push({ text: '\0' + span.join(''), start: tokens[i].start, end: tokens[i + k - 1].end, isSpan: true });
      i += k;
    } else {
      out.push(tokens[i++]);
    }
  }
  return out;
}

/** Carries a non-empty span `[col0, col1)` inside one edited line `lineA -> lineB` by word-level LCS. */
function carryInLine(lineA, lineB, col0, col1, rep, now, lineBStart) {
  const want = lineA.slice(col0, col1);
  const rawA = tokenizeLine(lineA), rawB = tokenizeLine(lineB);
  if (!rawA.length || !rawB.length) return -1;
  let r0 = -1, r1 = -1;
  for (let i = 0; i < rawA.length; i++) {
    if (rawA[i].end > col0 && rawA[i].start < col1) {
      if (r0 < 0) r0 = i;
      r1 = i + 1;
    }
  }
  if (r0 < 0) return -1;
  const leadCut = col0 - rawA[r0].start;
  const tailCut = rawA[r1 - 1].end - col1;
  const span = rawA.slice(r0, r1).map((t) => t.text);
  const tokA = collapseSpan(rawA, span), tokB = collapseSpan(rawB, span);
  const t0 = tokA.findIndex((t) => t.start === rawA[r0].start && t.end === rawA[r1 - 1].end);
  if (t0 < 0) return -1;
  const { fwd, rev } = alignSeq(tokA.map((t) => t.text), tokB.map((t) => t.text));

  // Nearest non-whitespace neighbour tokens inside `lineA` outside `t0`.
  let leftTok = t0 - 1;
  while (leftTok >= 0 && SPACE.test(tokA[leftTok].text)) leftTok--;
  let rightTok = t0 + 1;
  while (rightTok < tokA.length && SPACE.test(tokA[rightTok].text)) rightTok++;

  const checkDir = (map) => {
    const u0 = map[t0];
    if (u0 < 0) return -1;
    // Require at least one directly adjacent non-space token in `lineA` to remain directly adjacent in `lineB`
    // (no inserted words between them), so rewriting the stretch and reusing the same word later in the line stays refused.
    if (leftTok >= 0 || rightTok >= 0) {
      const noNonSpaceBetween = (fromIdx, toIdx) => {
        for (let k = fromIdx; k < toIdx; k++) if (!SPACE.test(tokB[k].text)) return false;
        return true;
      };
      const leftAdj = leftTok >= 0 && map[leftTok] >= 0 && map[leftTok] < u0 && noNonSpaceBetween(map[leftTok] + 1, u0);
      const rightAdj = rightTok < tokA.length && map[rightTok] >= 0 && map[rightTok] > u0 && noNonSpaceBetween(u0 + 1, map[rightTok]);
      if (!leftAdj && !rightAdj) return -1;
    }
    const newCol0 = tokB[u0].start + leadCut;
    const newCol1 = tokB[u0].end - tailCut;
    if (newCol1 - newCol0 !== want.length || lineB.slice(newCol0, newCol1) !== want) return -1;
    return lineBStart + newCol0;
  };

  const posF = checkDir(fwd), posR = checkDir(rev);
  return resolvePair(now, posF, want.length, posR, want.length, rep);
}

/** Whether a single unmatched line `lineA` still has its words present in `lineB` (e.g. user appended ", mostly." to a line). */
function lineStillStands(lineA, lineB) {
  const tokA = tokenizeLine(lineA).filter((t) => !SPACE.test(t.text));
  if (!tokA.length) return false;
  const tokB = tokenizeLine(lineB).filter((t) => !SPACE.test(t.text));
  if (!tokB.length) return false;
  const { fwd } = alignSeq(tokA.map((t) => t.text), tokB.map((t) => t.text));
  let matched = 0;
  for (let i = 0; i < fwd.length; i++) if (fwd[i] >= 0) matched++;
  return matched >= Math.max(1, Math.ceil(tokA.length * 0.6));
}

/** Finds the unmatched gap `(prevA, nextA) -> (prevB, nextB)` enclosing line `l0` in alignment `map`. */
function gapOf(map, l0, nB) {
  let prevA = l0 - 1;
  while (prevA >= 0 && map[prevA] < 0) prevA--;
  let nextA = l0 + 1;
  while (nextA < map.length && map[nextA] < 0) nextA++;
  const prevB = prevA >= 0 ? map[prevA] : -1;
  const nextB = nextA < map.length ? map[nextA] : nB;
  return { prevA, nextA, prevB, nextB };
}

/** Pairs an unmatched line `l0` with the unique corresponding edited line `j` in `B` when both alignments agree on the gap boundary. */
function gapPair(fwd, rev, l0, nB) {
  const gF = gapOf(fwd, l0, nB), gR = gapOf(rev, l0, nB);
  if (gF.nextA - gF.prevA === 2 && gR.nextA - gR.prevA === 2 && gF.prevB === gR.prevB && gF.nextB === gR.nextB && gF.nextB - gF.prevB === 2) return gF.prevB + 1;
  if (gF.prevA === gR.prevA && gF.prevB === gR.prevB && l0 === gF.prevA + 1 && gF.prevB + 1 < gF.nextB && gF.prevB + 1 < gR.nextB) return gF.prevB + 1;
  if (gF.nextA === gR.nextA && gF.nextB === gR.nextB && l0 === gF.nextA - 1 && gF.nextB - 1 > gF.prevB && gF.nextB - 1 > gR.prevB) return gF.nextB - 1;
  return -1;
}

/**
 * Carries span `[from, to)` from `was` into `now` (with intended replacement `rep` used only to break genuine ties
 * when both choices yield the exact same resulting text). Returns the exact offset in `now`, or -1 if edited, moved,
 * cut, or ambiguous.
 */
export function carrySpan(was, now, from, to, rep = null, cache = null) {
  if (typeof was !== 'string' || typeof now !== 'string') return -1;
  if (from < 0 || to < from || to > was.length) return -1;
  if (was === now) return from;

  const al = getAlignment(was, now, cache);
  const { A, B, fwd, rev } = al;
  const headingOk = (offA, offB, pre = false) => {
    const pA = al.pathA(offA, pre);
    if (!pA.length) return true;
    return samePath(pA, al.pathB(offB, pre));
  };

  // ---- Non-empty span ----
  if (to > from) {
    const words = was.slice(from, to);
    const l0 = lineAt(A, from), l1 = lineAt(A, to - 1);

    // A deleted whole line/paragraph whose span begins on the preceding newline (e.g. "\n- Hair: red"):
    // carry its own content lines `[l0 + 1 .. l1]` so editing the line above does not block putting it in.
    if (from === A[l0].end && l0 < l1) {
      const c0 = l0 + 1;
      const checkLead = (map) => {
        const j0 = map[c0];
        if (j0 <= 0) return -1;
        for (let k = c0; k <= l1; k++) if (map[k] !== j0 + (k - c0)) return -1;
        const pos = B[j0].start - 1;
        if (pos < 0 || !now.startsWith(words, pos)) return -1;
        return headingOk(A[c0].start, B[j0].start) ? pos : -1;
      };
      return resolvePair(now, checkLead(fwd), words.length, checkLead(rev), words.length, rep);
    }

    const col0 = from - A[l0].start;
    const checkContig = (map) => {
      const j0 = map[l0];
      if (j0 < 0) return -1;
      for (let k = l0; k <= l1; k++) if (map[k] !== j0 + (k - l0)) return -1;
      const pos = B[j0].start + col0;
      if (!now.startsWith(words, pos)) return -1;
      return headingOk(from, pos) ? pos : -1;
    };
    const posF = checkContig(fwd), posR = checkContig(rev);
    if (posF >= 0 || posR >= 0) return resolvePair(now, posF, words.length, posR, words.length, rep);

    // Single line was edited (e.g. a sentence added at the end of the paragraph): compare by words inside that one line.
    if (l0 === l1 && fwd[l0] < 0 && rev[l0] < 0) {
      const gF = gapOf(fwd, l0, B.length), gR = gapOf(rev, l0, B.length);
      const jOne = gapPair(fwd, rev, l0, B.length);
      if (jOne >= 0) {
        const pos = carryInLine(A[l0].text, B[jOne].text, col0, to - A[l0].start, rep, now, B[jOne].start);
        if (pos >= 0 && headingOk(from, pos)) return pos;
      }
      if (gF.nextA - gF.prevA === 2 && gR.nextA - gR.prevA === 2 && gF.prevB === gR.prevB && gF.nextB === gR.nextB) {
        const bCount = gF.nextB - gF.prevB - 1;
        // User edited this line AND inserted line(s) right beside it in the same gap (no blank line between):
        // find a unique candidate line in the gap where word-level carry succeeds.
        if (bCount > 1 && bCount <= 8) {
          const hits = [];
          for (let j = gF.prevB + 1; j < gF.nextB; j++) {
            const pos = carryInLine(A[l0].text, B[j].text, col0, to - A[l0].start, rep, now, B[j].start);
            if (pos >= 0 && headingOk(from, pos)) hits.push(pos);
          }
          if (hits.length === 1) return hits[0];
          if (hits.length > 1) return resolvePair(now, hits[0], words.length, hits.at(-1), words.length, rep);
        }
      }
    }
    return -1;
  }

  // ---- Empty span (undoing a deletion or putting in a pure insertion) ----
  const l0 = lineAt(A, from), col0 = from - A[l0].start;
  const r = typeof rep === 'string' ? rep : '';
  // Never re-insert words that already stand in that exact place (e.g. an older version was restored).
  if (r && carryStandsAs(was, now, from, to, r, cache)) return -1;

  // Deleted whole line/paragraph attached to the end of line `l0` (e.g. "\n- Hair: red").
  if (r.startsWith('\n') && from === A[l0].end) {
    const checkEnd = (map) => {
      const j = map[l0];
      if (j < 0) return -1;
      const pos = B[j].end;
      return headingOk(from, pos, true) ? pos : -1;
    };
    const posF = checkEnd(fwd), posR = checkEnd(rev);
    if (posF >= 0 || posR >= 0) return resolvePair(now, posF, 0, posR, 0, r);
    // Line `l0` itself was edited (e.g. "- Eyes: brown" -> "- Eyes: brown, mostly."): restore as its own line after it.
    if (fwd[l0] < 0 && rev[l0] < 0) {
      const gF = gapOf(fwd, l0, B.length), gR = gapOf(rev, l0, B.length);
      if (gF.nextA - gF.prevA === 2 && gR.nextA - gR.prevA === 2 && gF.prevB === gR.prevB && gF.nextB === gR.nextB && gF.nextB - gF.prevB === 2) {
        const j = gF.prevB + 1;
        if (lineStillStands(A[l0].text, B[j].text) && headingOk(from, B[j].end, true)) return B[j].end;
      }
    }
    return -1;
  }

  // Deleted whole line/paragraph attached to the start of line `l0` (e.g. "- Eyes: grey\n").
  if (r.endsWith('\n') && from === A[l0].start) {
    // Trailing empty line at EOF after a final newline: anchor to the line before it if that line survived.
    if (!A[l0].text && l0 === A.length - 1 && l0 > 0) {
      const checkEof = (map) => {
        const j = map[l0 - 1];
        if (j < 0) return -1;
        const pos = B[j].fullEnd;
        return headingOk(from, pos, true) ? pos : -1;
      };
      return resolvePair(now, checkEof(fwd), 0, checkEof(rev), 0, r);
    }
    const checkStart = (map) => {
      const j = map[l0];
      if (j < 0) return -1;
      const pos = B[j].start;
      return headingOk(from, pos, true) ? pos : -1;
    };
    const posF = checkStart(fwd), posR = checkStart(rev);
    if (posF >= 0 || posR >= 0) return resolvePair(now, posF, 0, posR, 0, r);
    if (fwd[l0] < 0 && rev[l0] < 0) {
      const gF = gapOf(fwd, l0, B.length), gR = gapOf(rev, l0, B.length);
      if (gF.nextA - gF.prevA === 2 && gR.nextA - gR.prevA === 2 && gF.prevB === gR.prevB && gF.nextB === gR.nextB && gF.nextB - gF.prevB === 2) {
        const j = gF.prevB + 1;
        if (lineStillStands(A[l0].text, B[j].text) && headingOk(from, B[j].start, true)) return B[j].start;
      }
    }
    return -1;
  }

  // Inline empty span inside line `l0`.
  const checkInline = (map) => {
    const j = map[l0];
    if (j < 0) return -1;
    const pos = B[j].start + col0;
    return headingOk(from, pos, true) ? pos : -1;
  };
  const posF = checkInline(fwd), posR = checkInline(rev);
  if (posF >= 0 || posR >= 0) return resolvePair(now, posF, 0, posR, 0, r);

  if (fwd[l0] < 0 && rev[l0] < 0) {
    const j = gapPair(fwd, rev, l0, B.length);
    if (j >= 0) {
      const tokA = tokenizeLine(A[l0].text), tokB = tokenizeLine(B[j].text);
      const { fwd: tf, rev: tr } = alignSeq(tokA.map((t) => t.text), tokB.map((t) => t.text));
      let beforeIdx = -1, afterIdx = -1;
      for (let i = 0; i < tokA.length; i++) {
        if (tokA[i].end <= col0) beforeIdx = i;
        if (afterIdx < 0 && tokA[i].start >= col0) afterIdx = i;
      }
      const mapPoint = (tmap) => {
        if (beforeIdx >= 0 && afterIdx >= 0) {
          if (tmap[beforeIdx] >= 0 && tmap[afterIdx] === tmap[beforeIdx] + 1) return B[j].start + tokB[tmap[beforeIdx]].end;
          return -1;
        }
        if (beforeIdx >= 0 && tmap[beforeIdx] >= 0 && tmap[beforeIdx] === tokB.length - 1) return B[j].end;
        if (afterIdx >= 0 && tmap[afterIdx] === 0) return B[j].start;
        return -1;
      };
      const pF = mapPoint(tf), pR = mapPoint(tr);
      const pos = resolvePair(now, pF, 0, pR, 0, r);
      return pos >= 0 && headingOk(from, pos, true) ? pos : -1;
    }
  }
  return -1;
}

/** Whether `now` already holds `want` in the exact place where `was` had `[from, to)` (e.g. an older version was restored). */
export function carryStandsAs(was, now, from, to, want, cache = null) {
  if (typeof was !== 'string' || typeof now !== 'string' || typeof want !== 'string') return false;
  if (from < 0 || to < from || to > was.length) return false;
  const old = was.slice(from, to);
  const reverted = was.slice(0, from) + want + was.slice(to);
  if (reverted === now) return true;
  const pos = carrySpan(reverted, now, from, from + want.length, old, cache);
  if (pos < 0) return false;
  if (!want.length || want.length >= old.length) return true;
  // When `want` is shorter than `old`, verify that edited remnants of `old` do not sit directly at the grown seam(s).
  const al = getAlignment(reverted, now, cache);
  const { A, B, fwd, rev } = al;
  const endA = from + want.length, endB = pos + want.length;
  const l0 = lineAt(A, from), l1 = lineAt(A, endA - 1);
  const j0 = lineAt(B, pos), j1 = lineAt(B, endB - 1);
  if (!old.startsWith(want)) {
    if (from === A[l0].start) {
      if (pos !== B[j0].start) return false;
      if (l0 === 0 ? j0 !== 0 : (fwd[l0 - 1] !== j0 - 1 || rev[l0 - 1] !== j0 - 1)) return false;
    } else if (fwd[l0] !== j0 || rev[l0] !== j0) {
      const prevA = reverted.slice(Math.max(A[l0].start, from - 12), from);
      if (prevA && !now.slice(B[j0].start, pos).endsWith(prevA)) return false;
    }
  }
  if (!old.endsWith(want)) {
    if (endA === A[l1].end) {
      if (endB !== B[j1].end) return false;
      if (l1 === A.length - 1) { if (j1 !== B.length - 1) return false; }
      else if (l1 === A.length - 2 && !A[l1 + 1].text) { if (j1 !== B.length - 2 || B[j1 + 1].text) return false; }
      else if (fwd[l1 + 1] !== j1 + 1 || rev[l1 + 1] !== j1 + 1) return false;
    } else if (fwd[l1] !== j1 || rev[l1] !== j1) {
      const nextA = reverted.slice(endA, Math.min(A[l1].end, endA + 12));
      if (nextA && !now.slice(endB, B[j1].end).startsWith(nextA)) return false;
    }
  }
  return true;
}
