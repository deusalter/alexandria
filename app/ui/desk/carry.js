// Carrying a changed passage from the text it stood in to the text of today using only the changed line(s)
// and a one-way hash of each line (never keeping whole copies of notes or chapters).
// Used by Step back, putting a change in, and shown suggestions, on both server and browser.

const HEADING = /^[ \t]*(#{1,6})[ \t]+(.+?)(?:[ \t]+#+[ \t]*)?$/;
const BOLD_HEADING = /^[ \t]*(\*\*|__)([^*\n_]{1,80})\1[ \t]*$/;
const ID_FIELD = /^[ \t]*(?:[-*+][ \t]+)?(?:Name|Character|Person|Title|Subject|Id)[ \t]*:[ \t]+\S/i;
const FIELD = /^[ \t]*[A-Za-z][A-Za-z0-9 _-]{0,28}:[ \t]+\S/;
const FIELD_CONT = /^[ \t]*(?:[A-Za-z][A-Za-z0-9 _-]{0,28}:|[-*+])[ \t]+\S/;
const BARE_NAME = /^[ \t]*[\p{L}\p{N}][^\n]{0,58}$/u;
const FENCE = /^[ \t]*(`{3,}|~{3,})/;
const WORD = /[\p{L}\p{N}]+(?:['’][\p{L}\p{N}]+)*/gu;
const WORD_CHAR = /[\p{L}\p{N}]/u;
const COMMENT = /<!--[\s\S]*?-->/g;
const MAX_D = 2000;
const MAX_MAPS = 512;

// In-memory cache of line-hash arrays keyed by 16-hex document hash (holds ONLY one-way hashes, never text).
const lineMaps = new Map();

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

const lineHash = (path, lineText) => snapHash(path.length ? path.join('\0') + '\0' + lineText : lineText).slice(0, 12);
const pathHashOf = (path) => (path.length ? snapHash(path.join('\0')).slice(0, 12) : '');
const samePath = (a, b) => a.length === b.length && a.every((x, i) => x === b[i]);

function putLineMap(id, lines) {
  if (lineMaps.has(id)) lineMaps.delete(id);
  lineMaps.set(id, lines);
  if (lineMaps.size > MAX_MAPS) lineMaps.delete(lineMaps.keys().next().value);
}

/** Looks up a line-hash array by document hash from an optional override map/object or the in-memory cache. */
export function readLineMap(id, extra = null) {
  if (!id || typeof id !== 'string') return null;
  if (extra) {
    const hit = extra instanceof Map ? extra.get(id) : Object.hasOwn(extra, id) ? extra[id] : undefined;
    if (Array.isArray(hit)) return hit;
  }
  const hit = lineMaps.get(id);
  return Array.isArray(hit) ? hit : null;
}

/** Hydrates the in-memory line-hash cache from a Map or plain object `{ [hash]: string[] }`. */
export function loadLineMaps(entries) {
  if (!entries) return;
  const pairs = entries instanceof Map ? entries.entries() : Object.entries(entries);
  for (const [id, lines] of pairs) {
    if (typeof id === 'string' && Array.isArray(lines)) putLineMap(id, lines);
  }
}

/** Removes a cached line-hash array by id. */
export function forgetLineMap(id) {
  if (id) lineMaps.delete(id);
}

/**
 * Builds a section-path lookup for `text`:
 * - ATX headings (`#`..`######`, levels 1..6)
 * - Standalone bold sheet headings (`**Name**`, level 0 when top-level else 7)
 * - Standalone plain sheet name lines (`Name` followed by `Key: val`, `- item`, or `## Sub`, level 0 when before `##` else 8)
 * - Identity field lines (`Name: Mira`, `- Name: Mira`, etc., level 8) and first `Key: val` of an unheaded block.
 */
function makePathLookup(text) {
  const sections = [];
  const stack = [];
  let pos = 0, fence = null, prevBlank = true;
  const fm = /^---\n[\s\S]*?\n(?:---|\.\.\.)(?:\n|$)/.exec(text);
  if (fm) {
    sections.push({ start: 0, end: fm[0].length, path: [] });
    pos = fm[0].length;
  }
  const peekNextNonBlank = (afterPos) => {
    let look = afterPos;
    let nextNl = text.indexOf('\n', look);
    let nextLine = text.slice(look, nextNl < 0 ? text.length : nextNl);
    if (!nextLine.trim() && nextNl >= 0) {
      look = nextNl + 1;
      nextNl = text.indexOf('\n', look);
      nextLine = text.slice(look, nextNl < 0 ? text.length : nextNl);
    }
    return nextLine;
  };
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
        let hdr = null;
        if (hm) {
          hdr = { lvl: hm[1].length, kind: 'atx', label: `${hm[1]} ${hm[2].trim()}` };
        } else if (ID_FIELD.test(line)) {
          hdr = { lvl: 8, kind: 'field', label: line.trim() };
        } else if (prevBlank) {
          const b = BOLD_HEADING.exec(line);
          if (b && !/[.!?…]$/.test(b[2].trim())) {
            const hasAtx = stack.some((h) => h.kind === 'atx');
            hdr = { lvl: hasAtx ? 7 : 0, kind: 'bold', label: `**${b[2].trim()}**` };
          } else if (nl >= 0) {
            const nextLine = peekNextNonBlank(end);
            if (FIELD.test(line) && FIELD_CONT.test(nextLine)) {
              hdr = { lvl: 8, kind: 'field', label: line.trim() };
            } else if (BARE_NAME.test(line) && !/^[ \t]*[-*+>#]/.test(line) && !/[.!?…,:;]$/.test(line.trim())) {
              if (HEADING.test(nextLine) && !stack.some((h) => h.kind === 'atx')) {
                hdr = { lvl: 0, kind: 'name', label: line.trim() };
              } else if (FIELD_CONT.test(nextLine)) {
                hdr = { lvl: 8, kind: 'name', label: line.trim() };
              }
            }
          }
        }
        if (hdr) {
          const prePath = stack.map((h) => h.label);
          while (stack.length && stack.at(-1).lvl >= hdr.lvl) stack.pop();
          sections.push({ start: pos, end, path: stack.map((h) => h.label), prePath });
          stack.push(hdr);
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

/** Binary search for the line index containing character offset `offset`. */
function lineAt(lines, offset) {
  let lo = 0, hi = lines.length - 1;
  while (lo <= hi) {
    const mid = (lo + hi) >> 1;
    if (offset < lines[mid].start) hi = mid - 1;
    else if (offset >= lines[mid].fullEnd && mid < lines.length - 1) lo = mid + 1;
    else return mid;
  }
  return Math.max(0, lines.length - 1);
}

/** Strips HTML comments (`<!-- ... -->`) outside `[keepFrom, keepTo)` from a single line, adjusting `[keepFrom, keepTo)`. */
function stripHiddenOutside(line, keepFrom, keepTo) {
  if (!line.includes('<!--')) return { text: line, from: keepFrom, to: keepTo };
  let out = '', last = 0, dFrom = 0, dTo = 0;
  for (const m of line.matchAll(COMMENT)) {
    const s = m.index, e = s + m[0].length;
    if (s < keepTo && e > keepFrom) continue;
    out += line.slice(last, s);
    if (e <= keepFrom) { dFrom += e - s; dTo += e - s; }
    else if (e <= keepTo) dTo += e - s;
    last = e;
  }
  out += line.slice(last);
  return { text: out, from: keepFrom - dFrom, to: keepTo - dTo };
}

// Two-slot transient parse cache for batched `anchor()`/`buildTrace()` calls on the same string (never persisted).
let parsedA = null, parsedB = null;
function parsedOf(text) {
  if (parsedA?.text === text) return parsedA;
  if (parsedB?.text === text) return parsedB;
  const entry = { text, A: splitLines(text), pathA: makePathLookup(text) };
  parsedB = parsedA;
  parsedA = entry;
  return entry;
}

/** Computes and caches the line-hash array for `text`, returning its 16-hex document hash. */
export function rememberLineMap(text) {
  if (typeof text !== 'string') return null;
  const id = snapHash(text);
  if (lineMaps.has(id)) {
    putLineMap(id, lineMaps.get(id));
    return id;
  }
  const { A, pathA } = parsedOf(text);
  const lines = A.map((l) => lineHash(pathA(l.start), l.text));
  putLineMap(id, lines);
  return id;
}

/**
 * Builds a compact, self-contained trace for `[from, to)` inside `text`.
 * Stores ONLY the changed line(s) (with any hidden comments outside the span stripped) and the document's line-map id.
 */
export function buildTrace(text, from, to, mapId = null) {
  if (typeof text !== 'string' || from < 0 || to < from || to > text.length) return null;
  const id = (typeof mapId === 'string' && /^[0-9a-f]{16}$/.test(mapId) && lineMaps.has(mapId))
    ? mapId
    : rememberLineMap(text);
  const { A, pathA } = parsedOf(text);
  const l0 = lineAt(A, from);
  const l1 = to > from ? lineAt(A, to - 1) : l0;
  const c0 = from - A[l0].start;
  const tnl = to > from && text[to - 1] === '\n';
  const c1 = to > from ? (tnl ? A[l1].text.length : to - A[l1].start) : c0;
  let oc0 = c0, oc1 = c1;
  const leadNl = to > from && from === A[l0].end && l0 < l1;
  const eof = to === from && !A[l0].text && l0 === A.length - 1 && l0 > 0;
  const eol = to === from && from === A[l0].end;
  const own = [];
  for (let i = l0; i <= l1; i++) {
    const kFrom = i === l0 ? c0 : 0;
    const kTo = i === l1 ? c1 : A[i].text.length;
    const clean = stripHiddenOutside(A[i].text, kFrom, kTo);
    if (i === l0) oc0 = clean.from;
    if (i === l1) oc1 = clean.to;
    own.push(clean.text);
  }
  const ph = pathHashOf(pathA(leadNl ? A[l0 + 1].start : from, false));
  const pph = pathHashOf(pathA(from, true));
  return {
    map: id,
    l0,
    ...(l1 !== l0 && { l1 }),
    c0,
    c1,
    ...(oc0 !== c0 && { oc0 }),
    ...(oc1 !== c1 && { oc1 }),
    ...(leadNl && { nl: 1 }),
    ...(tnl && { tnl: 1 }),
    ...(eof && { eof: 1 }),
    ...(eol && { eol: 1 }),
    own,
    ...(ph && { ph }),
    ...(pph && pph !== ph && { pph }),
  };
}

/** Exact Myers O((N+M)D) LCS over `[a0, a1)` x `[b0, b1)`, writing matched indices into `map`. */
function myersRange(a, a0, a1, b, b0, b1, map) {
  let loA = a0, hiA = a1, loB = b0, hiB = b1;
  while (loA < hiA && loB < hiB && a[loA] === b[loB]) map[loA++] = loB++;
  while (loA < hiA && loB < hiB && a[hiA - 1] === b[hiB - 1]) map[--hiA] = --hiB;
  const n = hiA - loA, m = hiB - loB;
  if (n <= 0 || m <= 0) return;

  const maxD = Math.min(n + m, MAX_D);
  const off = maxD;
  const v = new Int32Array(2 * maxD + 1);
  const trace = [];
  let foundD = -1;

  for (let d = 0; d <= maxD; d++) {
    trace.push(v.slice(off - d, off + d + 1));
    for (let k = -d; k <= d; k += 2) {
      let x;
      if (k === -d || (k !== d && v[off + k - 1] < v[off + k + 1])) x = v[off + k + 1];
      else x = v[off + k - 1] + 1;
      let y = x - k;
      while (x < n && y < m && a[loA + x] === b[loB + y]) { x++; y++; }
      v[off + k] = x;
      if (x >= n && y >= m) { foundD = d; break; }
    }
    if (foundD >= 0) break;
  }

  if (foundD >= 0) {
    let x = n, y = m;
    for (let d = foundD; d > 0; d--) {
      const prev = trace[d];
      const k = x - y;
      const pk = (k === -d || (k !== d && prev[d + k - 1] < prev[d + k + 1])) ? k + 1 : k - 1;
      const px = prev[d + pk], py = px - pk;
      while (x > px && y > py) { x--; y--; map[loA + x] = loB + y; }
      x = px; y = py;
    }
    while (x > 0 && y > 0) { x--; y--; map[loA + x] = loB + y; }
    return;
  }

  // Fallback for huge diffs (D > MAX_D): unique-element patience LIS anchors, then recurse on sub-ranges.
  const countA = new Map(), countB = new Map();
  for (let i = loA; i < hiA; i++) countA.set(a[i], (countA.get(a[i]) || 0) + 1);
  for (let j = loB; j < hiB; j++) countB.set(b[j], (countB.get(b[j]) || 0) + 1);
  const posB = new Map();
  for (let j = loB; j < hiB; j++) if (countB.get(b[j]) === 1) posB.set(b[j], j);
  const pairs = [];
  for (let i = loA; i < hiA; i++) {
    if (countA.get(a[i]) === 1 && posB.has(a[i])) pairs.push([i, posB.get(a[i])]);
  }
  if (!pairs.length) return;
  const tails = [], prevIdx = new Int32Array(pairs.length).fill(-1);
  for (let i = 0; i < pairs.length; i++) {
    const val = pairs[i][1];
    let lo = 0, hi = tails.length;
    while (lo < hi) {
      const mid = (lo + hi) >> 1;
      if (pairs[tails[mid]][1] < val) lo = mid + 1;
      else hi = mid;
    }
    if (lo > 0) prevIdx[i] = tails[lo - 1];
    tails[lo] = i;
  }
  const anchors = [];
  for (let idx = tails.at(-1); idx >= 0; idx = prevIdx[idx]) anchors.push(pairs[idx]);
  anchors.reverse();
  let curA = loA, curB = loB;
  for (const [ai, bi] of anchors) {
    map[ai] = bi;
    if (ai > curA && bi > curB) myersRange(a, curA, ai, b, curB, bi, map);
    curA = ai + 1; curB = bi + 1;
  }
  if (hiA > curA && hiB > curB) myersRange(a, curA, hiA, b, curB, hiB, map);
}

/** Computes both leftmost (`fwd`) and rightmost (`rev`) optimal LCS alignments between sequences `a` and `b`. */
function alignSeq(a, b) {
  const n = a.length, m = b.length;
  const fwd = new Int32Array(n).fill(-1), rev = new Int32Array(n).fill(-1);
  if (!n || !m) return { fwd, rev };
  if (n === m) {
    let eq = true;
    for (let i = 0; i < n; i++) if (a[i] !== b[i]) { eq = false; break; }
    if (eq) {
      for (let i = 0; i < n; i++) { fwd[i] = i; rev[i] = i; }
      return { fwd, rev };
    }
  }
  myersRange(a, 0, n, b, 0, m, fwd);
  const ra = a.slice().reverse(), rb = b.slice().reverse();
  const rmap = new Int32Array(n).fill(-1);
  myersRange(ra, 0, n, rb, 0, m, rmap);
  for (let i = 0; i < n; i++) if (rmap[i] >= 0) rev[n - 1 - i] = m - 1 - rmap[i];
  return { fwd, rev };
}

/** Builds (or retrieves from `cache`) the line-hash alignment between `linesA` (string[]) and `now` (string). */
function getLineAlignment(linesA, now, cache) {
  let byNow = cache?.get(linesA);
  if (byNow && byNow.has(now)) return byNow.get(now);
  const B = splitLines(now);
  const pathB = makePathLookup(now);
  const keysB = B.map((l) => lineHash(pathB(l.start), l.text));
  const { fwd, rev } = alignSeq(linesA, keysB);
  const data = { B, fwd, rev, pathB };
  if (cache) {
    if (!byNow) cache.set(linesA, (byNow = new Map()));
    byNow.set(now, data);
  }
  return data;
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

const wordsOf = (s) => (s.replace(COMMENT, '').match(WORD) || []);

/** True when every word in `need` appears in `hay` in the exact same order. */
function isWordSubseq(need, hay) {
  let j = 0;
  for (let i = 0; i < need.length; i++) {
    while (j < hay.length && hay[j] !== need[i]) j++;
    if (j >= hay.length) return false;
    j++;
  }
  return true;
}

/** Extracts the sentence bounds `[from, to]` around `[col0, col1)` inside a single prose line. */
function sentenceSlice(line, col0, col1) {
  const END_RE = /[.!?…]["”’»)\]*_]*(?=\s|$)/g;
  let from = 0, to = line.length;
  for (const m of line.matchAll(END_RE)) {
    const end = m.index + m[0].length;
    if (end <= col0) {
      let s = end;
      while (s < col0 && /\s/.test(line[s])) s++;
      from = s;
    } else if (end >= col1) {
      to = end;
      break;
    }
  }
  return { from, to };
}

/**
 * Rule 1: a line that is not byte-equal to what the agent left is recognised ONLY when:
 * - ALL of the changed line's other words (outside the agent's own change) are still there in the same order
 *   (or, in a multi-sentence paragraph with no `:` field label, ALL of the changed sentence's other words — at
 *   least two — remain in the same order in that sentence),
 * - any field label before `:` is identical, and
 * - the immediate non-space neighbours and word boundaries around the change are intact.
 */
function sameLineCarry(lineA, lineB, col0, col1, rep, now, lineBStart) {
  const leftA = lineA.slice(0, col0);
  const want = lineA.slice(col0, col1);
  const rightA = lineA.slice(col1);
  if (!want) return -1;

  const leftWords = wordsOf(leftA), rightWords = wordsOf(rightA);
  if (!leftWords.length && !rightWords.length) return -1;

  const colonA = lineA.indexOf(':');
  const hasLabel = colonA >= 0 && colonA < col0;
  const labelA = hasLabel ? lineA.slice(0, colonA).trim() : null;
  const wantLeftWord = col0 > 0 && WORD_CHAR.test(lineA[col0 - 1]);
  const wantRightWord = col1 < lineA.length && WORD_CHAR.test(lineA[col1]);
  const wantEndsSent = /[.!?…]["”’»)\]*_]*$/.test(want);

  // Sentence-level context for multi-sentence paragraphs (only when no ':' field label).
  const sentA = !hasLabel && colonA < 0 ? sentenceSlice(lineA, col0, col1) : null;
  const multiSent = sentA && (sentA.from > 0 || sentA.to < lineA.length);
  const sLeftWords = multiSent ? wordsOf(lineA.slice(sentA.from, col0)) : null;
  const sRightWords = multiSent ? wordsOf(lineA.slice(col1, sentA.to)) : null;
  const canSentFallback = Boolean(multiSent && (sLeftWords.length + sRightWords.length) >= 2);

  const hits = [];
  for (let p = lineB.indexOf(want); p >= 0; p = lineB.indexOf(want, p + 1)) {
    const endP = p + want.length;
    if (p > 0 && WORD_CHAR.test(lineB[p - 1]) !== wantLeftWord) continue;
    if (endP < lineB.length && WORD_CHAR.test(lineB[endP]) !== wantRightWord) continue;
    if (hasLabel) {
      const colonB = lineB.indexOf(':');
      if (colonB < 0 || colonB >= p || lineB.slice(0, colonB).trim() !== labelA) continue;
    }
    const beforeB = lineB.slice(0, p), afterB = lineB.slice(endP);
    const wordsBeforeB = wordsOf(beforeB), wordsAfterB = wordsOf(afterB);
    let wordsOk = isWordSubseq(leftWords, wordsBeforeB) && isWordSubseq(rightWords, wordsAfterB);
    if (!wordsOk && canSentFallback) {
      const sentB = sentenceSlice(lineB, p, endP);
      const sbLeft = wordsOf(lineB.slice(sentB.from, p));
      const sbRight = wordsOf(lineB.slice(endP, sentB.to));
      wordsOk = isWordSubseq(sLeftWords, sbLeft) && isWordSubseq(sRightWords, sbRight)
        && (!sLeftWords.length || sbLeft.at(-1) === sLeftWords.at(-1))
        && (!sRightWords.length || sbRight[0] === sRightWords[0]);
    }
    if (!wordsOk) continue;
    if (leftWords.length && wordsBeforeB.at(-1) !== leftWords.at(-1)) continue;
    if (rightWords.length && wordsAfterB[0] !== rightWords[0]) continue;
    if (rightA === '') {
      if (afterB && !/^[.!?…]["”’»)\]*_]*(?:\s|$)/.test(afterB) && !(wantEndsSent && /^\s+/.test(afterB))) continue;
    } else if (/^[^\p{L}\p{N}\s]/u.test(rightA) && !afterB.startsWith(rightA[0])) {
      continue;
    }
    if (leftA === '' && beforeB && !/(?:^|[.!?…]["”’»)\]*_]*)\s+$/.test(beforeB)) continue;
    hits.push(lineBStart + p);
  }
  if (!hits.length) return -1;
  if (hits.length === 1) return hits[0];
  return resolvePair(now, hits[0], want.length, hits.at(-1), want.length, rep);
}

/**
 * Rule 1 for a whole-line neighbour of a deleted line (e.g. `- Eyes: brown` -> `- Eyes: brown, mostly.`):
 * all words of `lineA` must still stand in `lineB` in the same order, and any label before `:` must be identical.
 */
function sameLineWords(lineA, lineB) {
  const wA = wordsOf(lineA);
  if (!wA.length) return false;
  const colonA = lineA.indexOf(':');
  if (colonA >= 0) {
    const labelA = lineA.slice(0, colonA).trim();
    if (labelA && !lineB.includes(labelA + ':')) return false;
  }
  return isWordSubseq(wA, wordsOf(lineB));
}

/** Rule 1 for an inline empty span inside an edited line `lineA -> lineB`. */
function sameLineEmpty(lineA, lineB, col0, rep, now, lineBStart) {
  const leftA = lineA.slice(0, col0), rightA = lineA.slice(col0);
  const leftWords = wordsOf(leftA), rightWords = wordsOf(rightA);
  if (!leftWords.length && !rightWords.length) return -1;
  const colonA = lineA.indexOf(':');
  if (colonA >= 0) {
    const colonB = lineB.indexOf(':');
    if (colonB < 0 || lineB.slice(0, colonB).trim() !== lineA.slice(0, colonA).trim()) return -1;
  }
  const wB = [];
  for (const m of lineB.matchAll(WORD)) wB.push({ text: m[0], start: m.index, end: m.index + m[0].length });
  const wTexts = wB.map((x) => x.text);
  const allA = [...leftWords, ...rightWords];
  if (!isWordSubseq(allA, wTexts)) return -1;

  if (!leftWords.length) {
    // Anchor at start of line before first right word.
    if (col0 === 0 && wB.length && wB[0].text === rightWords[0]) return lineBStart;
    return -1;
  }
  if (!rightWords.length) {
    // Anchor at end of line after last left word.
    if (col0 === lineA.length && wB.length && wB.at(-1).text === leftWords.at(-1)) return lineBStart + lineB.length;
    return -1;
  }
  // Anchor strictly between last word of leftWords and first word of rightWords when still adjacent.
  const lLast = leftWords.at(-1), rFirst = rightWords[0];
  const sep = lineA.slice(leftA.lastIndexOf(lLast) + lLast.length, col0 + rightA.indexOf(rFirst));
  const sepBefore = lineA.slice(leftA.lastIndexOf(lLast) + lLast.length, col0);
  const hits = [];
  for (let i = 0; i + 1 < wB.length; i++) {
    if (wB[i].text !== lLast || wB[i + 1].text !== rFirst) continue;
    if (lineB.slice(wB[i].end, wB[i + 1].start) !== sep) continue;
    if (!isWordSubseq(leftWords, wTexts.slice(0, i + 1))) continue;
    if (!isWordSubseq(rightWords, wTexts.slice(i + 1))) continue;
    hits.push(lineBStart + wB[i].end + sepBefore.length);
  }
  if (!hits.length) return -1;
  if (hits.length === 1) return hits[0];
  return resolvePair(now, hits[0], 0, hits.at(-1), 0, rep);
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

const sameGap = (gF, gR) => gF.prevA === gR.prevA && gF.nextA === gR.nextA && gF.prevB === gR.prevB && gF.nextB === gR.nextB;

/** Extracts the exact span string from `trace` (`own`, `oc0`/`c0`, `oc1`/`c1`, `tnl`). */
export function traceWords(tr) {
  if (!tr || !Array.isArray(tr.own) || !tr.own.length) return '';
  const c0 = tr.oc0 ?? tr.c0, c1 = tr.oc1 ?? tr.c1;
  const body = tr.own.length === 1
    ? tr.own[0].slice(c0, c1)
    : [tr.own[0].slice(c0), ...tr.own.slice(1, -1), tr.own.at(-1).slice(0, c1)].join('\n');
  return tr.tnl ? body + '\n' : body;
}

/**
 * Carries a span described by `trace` (plus its line-hash array `linesA`) into `now`.
 * Returns the exact character offset in `now`, or -1 if edited, moved, cut, or ambiguous.
 */
export function carryTrace(tr, linesA, now, rep = null, cache = null) {
  if (!tr || !Array.isArray(linesA) || typeof now !== 'string') return -1;
  const l0 = tr.l0, l1 = tr.l1 ?? l0, col0 = tr.c0, col1 = tr.c1;
  const ocol0 = tr.oc0 ?? col0, ocol1 = tr.oc1 ?? col1;
  if (l0 < 0 || l1 < l0 || l1 >= linesA.length) return -1;

  const words = traceWords(tr);
  const nonEmpty = words.length > 0;
  const al = getLineAlignment(linesA, now, cache);
  const { B, fwd, rev, pathB } = al;
  const wantPh = tr.ph || '';
  const wantPph = tr.pph ?? wantPh;
  const headingOk = (offB, pre = false) => {
    const need = pre ? wantPph : wantPh;
    if (!need) return true;
    return pathHashOf(pathB(offB, pre)) === need;
  };

  // ---- Non-empty span ----
  if (nonEmpty) {
    // Deleted whole line/paragraph whose span begins on the preceding newline (e.g. "\n- Hair: red"):
    if (tr.nl && l0 < l1) {
      const c0 = l0 + 1;
      const checkLead = (map) => {
        const j0 = map[c0];
        if (j0 <= 0) return -1;
        for (let k = c0; k <= l1; k++) if (map[k] !== j0 + (k - c0)) return -1;
        const pos = B[j0].start - 1;
        if (pos < 0 || !now.startsWith(words, pos)) return -1;
        return headingOk(B[j0].start) ? pos : -1;
      };
      return resolvePair(now, checkLead(fwd), words.length, checkLead(rev), words.length, rep);
    }

    const checkContig = (map) => {
      const j0 = map[l0];
      if (j0 < 0) return -1;
      for (let k = l0; k <= l1; k++) if (map[k] !== j0 + (k - l0)) return -1;
      const pos = B[j0].start + col0;
      if (!now.startsWith(words, pos)) return -1;
      return headingOk(pos) ? pos : -1;
    };
    const posF = checkContig(fwd), posR = checkContig(rev);
    if (posF >= 0 || posR >= 0) return resolvePair(now, posF, words.length, posR, words.length, rep);

    // Single line was edited: Rule 1 + Rule 2 (never pair by first-in-gap; require agreed gap + same sheet + all other words in order + same label before ':').
    if (l0 === l1 && fwd[l0] < 0 && rev[l0] < 0 && tr.own?.[0]) {
      const gF = gapOf(fwd, l0, B.length), gR = gapOf(rev, l0, B.length);
      if (sameGap(gF, gR)) {
        const bCount = gF.nextB - gF.prevB - 1;
        if (bCount >= 1 && bCount <= 12) {
          const hits = [];
          for (let j = gF.prevB + 1; j < gF.nextB; j++) {
            if (!headingOk(B[j].start)) continue;
            const pos = sameLineCarry(tr.own[0], B[j].text, ocol0, ocol1, rep, now, B[j].start);
            if (pos >= 0 && headingOk(pos)) hits.push(pos);
          }
          if (hits.length === 1) return hits[0];
          if (hits.length > 1) return resolvePair(now, hits[0], words.length, hits.at(-1), words.length, rep);
        }
      }
    }
    return -1;
  }

  // ---- Empty span (undoing a deletion or putting in a pure insertion) ----
  const r = typeof rep === 'string' ? rep : '';
  if (r && carryTraceStandsAs(tr, linesA, now, r, cache)) return -1;

  // Deleted whole line/paragraph attached to the end of line `l0` (e.g. "\n- Hair: red").
  if (r.startsWith('\n') && (tr.eol || (tr.own?.[0] !== undefined && ocol0 === tr.own[0].length))) {
    const checkEnd = (map) => {
      const j = map[l0];
      if (j < 0) return -1;
      const pos = B[j].end;
      return headingOk(pos, true) ? pos : -1;
    };
    const posF = checkEnd(fwd), posR = checkEnd(rev);
    if (posF >= 0 || posR >= 0) return resolvePair(now, posF, 0, posR, 0, r);
    if (fwd[l0] < 0 && rev[l0] < 0 && tr.own[0]) {
      const gF = gapOf(fwd, l0, B.length), gR = gapOf(rev, l0, B.length);
      if (sameGap(gF, gR) && gF.nextB - gF.prevB - 1 >= 1 && gF.nextB - gF.prevB - 1 <= 12) {
        const hits = [];
        for (let j = gF.prevB + 1; j < gF.nextB; j++) {
          if (sameLineWords(tr.own[0], B[j].text) && headingOk(B[j].end, true)) hits.push(B[j].end);
        }
        if (hits.length === 1) return hits[0];
        if (hits.length > 1) return resolvePair(now, hits[0], 0, hits.at(-1), 0, r);
      }
    }
    return -1;
  }

  // Deleted whole line/paragraph attached to the start of line `l0` (e.g. "- Eyes: grey\n").
  if (r.endsWith('\n') && col0 === 0) {
    if (tr.eof && l0 > 0) {
      const checkEof = (map) => {
        const j = map[l0 - 1];
        if (j < 0) return -1;
        const pos = B[j].fullEnd;
        return headingOk(pos, true) ? pos : -1;
      };
      return resolvePair(now, checkEof(fwd), 0, checkEof(rev), 0, r);
    }
    const checkStart = (map) => {
      const j = map[l0];
      if (j < 0) return -1;
      const pos = B[j].start;
      return headingOk(pos, true) ? pos : -1;
    };
    const posF = checkStart(fwd), posR = checkStart(rev);
    if (posF >= 0 || posR >= 0) return resolvePair(now, posF, 0, posR, 0, r);
    if (fwd[l0] < 0 && rev[l0] < 0 && tr.own?.[0]) {
      const gF = gapOf(fwd, l0, B.length), gR = gapOf(rev, l0, B.length);
      if (sameGap(gF, gR) && gF.nextB - gF.prevB - 1 >= 1 && gF.nextB - gF.prevB - 1 <= 12) {
        const hits = [];
        for (let j = gF.prevB + 1; j < gF.nextB; j++) {
          if (sameLineWords(tr.own[0], B[j].text) && headingOk(B[j].start, true)) hits.push(B[j].start);
        }
        if (hits.length === 1) return hits[0];
        if (hits.length > 1) return resolvePair(now, hits[0], 0, hits.at(-1), 0, r);
      }
    }
    return -1;
  }

  // Inline empty span inside line `l0`.
  const checkInline = (map) => {
    const j = map[l0];
    if (j < 0) return -1;
    const pos = B[j].start + col0;
    return headingOk(pos, true) ? pos : -1;
  };
  const posF = checkInline(fwd), posR = checkInline(rev);
  if (posF >= 0 || posR >= 0) return resolvePair(now, posF, 0, posR, 0, r);

  if (fwd[l0] < 0 && rev[l0] < 0 && tr.own?.[0]) {
    const gF = gapOf(fwd, l0, B.length), gR = gapOf(rev, l0, B.length);
    if (sameGap(gF, gR) && gF.nextB - gF.prevB - 1 >= 1 && gF.nextB - gF.prevB - 1 <= 12) {
      const hits = [];
      for (let j = gF.prevB + 1; j < gF.nextB; j++) {
        if (!headingOk(B[j].start, true)) continue;
        const pos = sameLineEmpty(tr.own[0], B[j].text, ocol0, r, now, B[j].start);
        if (pos >= 0 && headingOk(pos, true)) hits.push(pos);
      }
      if (hits.length === 1) return hits[0];
      if (hits.length > 1) return resolvePair(now, hits[0], 0, hits.at(-1), 0, r);
    }
  }
  return -1;
}

/**
 * Whether `now` already holds `want` in the exact place described by `trace` (e.g. an older version was restored),
 * computed directly from the trace + line hashes without needing the full original text.
 */
export function carryTraceStandsAs(tr, linesA, now, want, cache = null) {
  if (!tr || !Array.isArray(linesA) || typeof now !== 'string' || typeof want !== 'string') return false;
  const old = traceWords(tr);
  const l0 = tr.l0, l1 = tr.l1 ?? l0;
  if (!Array.isArray(tr.own) || !tr.own.length) return false;

  const oc0 = tr.oc0 ?? tr.c0, oc1 = tr.oc1 ?? tr.c1;
  const joinedOwn = tr.own.join('\n') + (tr.tnl ? '\n' : '');
  const startInOwn = oc0;
  const endInOwn = tr.own.slice(0, -1).reduce((n, s) => n + s.length + 1, 0) + oc1 + (tr.tnl ? 1 : 0);
  const revOwnText = joinedOwn.slice(0, startInOwn) + want + joinedOwn.slice(endInOwn);
  if (tr.tnl && !want.length && !startInOwn) {
    // Removing whole line(s) `[l0..l1]` together with their trailing newline leaves zero replacement lines.
    const alNow = getLineAlignment(linesA, now, cache);
    const { B, pathB } = alNow;
    const keysB = B.map((l) => lineHash(pathB(l.start), l.text));
    const synLines = [...linesA.slice(0, l0), ...linesA.slice(l1 + 1)];
    if (synLines.length !== keysB.length) return false;
    for (let i = 0; i < synLines.length; i++) if (synLines[i] !== keysB[i]) return false;
    return true;
  }
  const revOwnLines = revOwnText.split('\n');

  const alNow = getLineAlignment(linesA, now, cache);
  const { B, pathB } = alNow;
  const wantPh = tr.ph || '';
  const wantPph = tr.pph ?? wantPh;
  const keysB = B.map((l) => lineHash(pathB(l.start), l.text));

  // Candidate character offsets `p` where `want` could stand in `now`.
  const candidates = [];
  if (want.length) {
    for (let p = now.indexOf(want); p >= 0; p = now.indexOf(want, p + 1)) candidates.push(p);
  } else {
    for (let j = 0; j < B.length; j++) {
      const clean = stripHiddenOutside(B[j].text, 0, 0);
      if (clean.text === revOwnLines[0] && startInOwn <= clean.text.length) {
        candidates.push(B[j].start + Math.min(tr.c0, B[j].text.length));
      }
    }
  }

  for (const p of candidates) {
    const j0 = lineAt(B, p);
    const j1 = (!want.length || want.endsWith('\n')) ? lineAt(B, p + want.length) : lineAt(B, p + want.length - 1);
    const revLeadNl = want.length > 0 && p === B[j0].end && j0 < j1;
    const refOff = revLeadNl ? B[j0 + 1].start : p;
    const pAt = pathB(refOff, !want.length);
    if ((want.length ? wantPh : wantPph) && pathHashOf(pAt) !== (want.length ? wantPh : wantPph)) continue;

    // Check that the line(s) containing `want` match `revOwnLines` (ignoring untouched hidden comments outside the span),
    // or pass Rule 1 when single line edited.
    let singleEdited = false;
    const lineHashesRev = [];
    if (revOwnLines.length === 1 && j0 === j1) {
      const colB0 = p - B[j0].start;
      const clean = stripHiddenOutside(B[j0].text, colB0, colB0 + want.length);
      const exactLine = clean.text === revOwnLines[0] && clean.from === startInOwn;
      const editedOk = !exactLine && want.length > 0
        && sameLineCarry(revOwnLines[0], B[j0].text, startInOwn, startInOwn + want.length, old, now, B[j0].start) === p;
      if (!exactLine && !editedOk) continue;
      singleEdited = !exactLine;
      lineHashesRev.push(exactLine ? keysB[j0] : lineHash(pathB(B[j0].start), revOwnLines[0]));
    } else {
      if (j1 - j0 + 1 !== revOwnLines.length) continue;
      let matchAll = true;
      for (let k = 0; k < revOwnLines.length; k++) {
        const line = B[j0 + k].text;
        const kFrom = k === 0 ? p - B[j0].start : 0;
        const kTo = k === revOwnLines.length - 1
          ? (want.endsWith('\n') ? 0 : p + want.length - B[j1].start)
          : line.length;
        const clean = stripHiddenOutside(line, kFrom, kTo);
        if (clean.text !== revOwnLines[k] || (k === 0 && clean.from !== startInOwn)) { matchAll = false; break; }
        lineHashesRev.push(keysB[j0 + k]);
      }
      if (!matchAll) continue;
    }

    // Check that the surrounding lines (`linesA[0..l0-1]` and `linesA[l1+1..]`) still align cleanly around `[j0..j1]`.
    const synLines = [
      ...linesA.slice(0, l0),
      ...lineHashesRev,
      ...linesA.slice(l1 + 1),
    ];
    const { fwd, rev } = alignSeq(synLines, keysB);
    const revL1 = l0 + revOwnLines.length - 1;
    let aligned = true;
    if (singleEdited) {
      const gF = gapOf(fwd, l0, B.length), gR = gapOf(rev, l0, B.length);
      aligned = sameGap(gF, gR) && j0 > gF.prevB && j0 < gF.nextB;
    } else {
      const cStart = revLeadNl ? l0 + 1 : l0;
      const bStart = revLeadNl ? j0 + 1 : j0;
      for (let k = cStart; k <= revL1; k++) {
        if (fwd[k] !== bStart + (k - cStart) || rev[k] !== bStart + (k - cStart)) { aligned = false; break; }
      }
    }
    if (!aligned) continue;

    // When `want` is shorter than `old` (e.g. `old` appended/prepended extra text to `want`), verify that
    // edited remnants of `old` do not still sit directly at the grown seam(s).
    if (want.length && want.length < old.length) {
      const endInRev = startInOwn + want.length;
      const endB = p + want.length;
      if (!old.startsWith(want)) {
        if (startInOwn === 0) {
          if (p !== B[j0].start) continue;
          if (l0 === 0 ? j0 !== 0 : (fwd[l0 - 1] !== j0 - 1 || rev[l0 - 1] !== j0 - 1)) continue;
        } else if (singleEdited) {
          const prevA = revOwnLines[0].slice(Math.max(0, startInOwn - 12), startInOwn);
          if (prevA && !now.slice(B[j0].start, p).endsWith(prevA)) continue;
        }
      }
      if (!old.endsWith(want)) {
        const lastRevLine = revOwnLines.at(-1);
        const endColInLast = revOwnLines.length === 1 ? endInRev : (endInRev - (revOwnLines.slice(0, -1).reduce((n, s) => n + s.length + 1, 0)));
        if (endColInLast === lastRevLine.length) {
          if (endB !== B[j1].end) continue;
          if (revL1 === synLines.length - 1) { if (j1 !== B.length - 1) continue; }
          else if (tr.eof || (revL1 === synLines.length - 2 && linesA[l1 + 1] === lineHash([], ''))) {
            if (j1 !== B.length - 2 || B[j1 + 1].text) continue;
          } else if (fwd[revL1 + 1] !== j1 + 1 || rev[revL1 + 1] !== j1 + 1) continue;
        } else if (singleEdited) {
          const nextA = lastRevLine.slice(endColInLast, Math.min(lastRevLine.length, endColInLast + 12));
          if (nextA && !now.slice(endB, B[j1].end).startsWith(nextA)) continue;
        }
      }
    }
    return true;
  }
  return false;
}

/** Convenience wrapper for tests / direct callers with full `was` and `now` strings. */
export function carrySpan(was, now, from, to, rep = null, cache = null) {
  if (typeof was !== 'string' || typeof now !== 'string') return -1;
  if (from < 0 || to < from || to > was.length) return -1;
  if (was === now) return from;
  const tr = buildTrace(was, from, to);
  const linesA = readLineMap(tr.map);
  return carryTrace(tr, linesA, now, rep, cache);
}

/** Convenience wrapper for tests / direct callers with full `was` and `now` strings. */
export function carryStandsAs(was, now, from, to, want, cache = null) {
  if (typeof was !== 'string' || typeof now !== 'string' || typeof want !== 'string') return false;
  if (from < 0 || to < from || to > was.length) return false;
  if (was.slice(0, from) + want + was.slice(to) === now) return true;
  const tr = buildTrace(was, from, to);
  const linesA = readLineMap(tr.map);
  return carryTraceStandsAs(tr, linesA, now, want, cache);
}
