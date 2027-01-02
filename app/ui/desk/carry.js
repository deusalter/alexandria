// Carrying a changed passage from the text it stood in to the text of today using only salted
// neighbourhood hashes (no whole copies, no full-file maps, no heading-shape heuristics).
// Used by Step back, putting a change in, and shown suggestions, on both server and browser.
import { NOTES, struck } from './withheld.js';

const RULE_LINE = /^[ \t]*(?:---+|\*\*\*+|___+)[ \t]*$/;
const LIST_ITEM_PRE = /^[ \t]*(?:[-*+•](?:[ \t]+\[[ xX]\])?)[ \t]+$/;
const NOTE_AFTER_ITEM = /^(?:\.\s+\S|[。！？]\S|;\s+\S|\s+[—–]\s+\S|\s+\(\S)/;
const NOTE_AFTER_STOP = /^(?:\s+\S|;\s+\S|\s+[—–]\s+\S|\s+\(\S)/;
const WORD_CHAR = /[\p{L}\p{N}]/u;
const TOKEN_RE = /([\p{Script=Han}\p{Script=Hiragana}\p{Script=Katakana}\p{Script=Hangul}]+)|([\p{L}\p{N}]+(?:['’][\p{L}\p{N}]+)*)/gu;
const HOOD_MAX = 6;
const OTHER_MAX = 12;
const TOKENS_MAX = 24;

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

function randomSalt() {
  const bytes = new Uint8Array(6);
  globalThis.crypto.getRandomValues(bytes);
  let out = '';
  for (const b of bytes) out += b.toString(16).padStart(2, '0');
  return out;
}

const sHash = (salt, str) => snapHash(salt + '\0' + str).slice(0, 12);
const tHash = (salt, str) => snapHash(salt + '\x01' + str).slice(0, 8);
const isSepLine = (vis) => !vis.trim() || RULE_LINE.test(vis);

/**
 * Splits `text` into line records with all hidden notes (`<!-- ... -->`, `%% ... %%`, single- or multi-line)
 * stripped using `ui/desk/withheld.js`. Maps raw offsets <-> visible offsets cleanly.
 */
function parseLines(text) {
  const masked = text.includes('<!--') || text.includes('%%') ? struck(text, NOTES) : text;
  const lines = [];
  const lineFreq = new Map();
  const byVis = new Map();
  let pos = 0;
  for (;;) {
    const nl = text.indexOf('\n', pos);
    const end = nl < 0 ? text.length : nl;
    const raw = text.slice(pos, end);
    const m = masked.slice(pos, end);
    const hasHidden = m.includes('\0');
    const vis = hasHidden ? m.replace(/\0+/g, '') : raw;
    const idx = lines.length;
    lines.push({ text: raw, masked: m, vis, hasHidden, start: pos, end, fullEnd: nl < 0 ? text.length : nl + 1 });
    if (!isSepLine(vis)) {
      lineFreq.set(vis, (lineFreq.get(vis) || 0) + 1);
      let arr = byVis.get(vis);
      if (!arr) byVis.set(vis, (arr = []));
      arr.push(idx);
    }
    if (nl < 0) break;
    pos = nl + 1;
  }
  return { text, masked, lines, lineFreq, byVis, docHash: null };
}

function docHashOf(parsed) {
  if (parsed.docHash === null) parsed.docHash = snapHash(parsed.text);
  return parsed.docHash;
}

// Two-slot transient parse cache for batched calls on the same string (never persisted).
let parsedA = null, parsedB = null;
function parsedOf(text) {
  if (parsedA?.text === text) return parsedA;
  if (parsedB?.text === text) return parsedB;
  const entry = parseLines(text);
  parsedB = parsedA;
  parsedA = entry;
  return entry;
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

/** Converts a raw column in `line` to its column in `line.vis` (skipping hidden `\0` characters). */
function rawToVisCol(line, rawCol) {
  if (!line.hasHidden) return Math.min(rawCol, line.vis.length);
  let v = 0;
  const lim = Math.min(rawCol, line.masked.length);
  for (let i = 0; i < lim; i++) if (line.masked[i] !== '\0') v++;
  return v;
}

/** Converts a column in `line.vis` back to a raw column in `line.text`. */
function visToRawCol(line, visCol) {
  if (!line.hasHidden) return Math.min(visCol, line.text.length);
  if (visCol <= 0) {
    let i = 0;
    while (i < line.masked.length && line.masked[i] === '\0') i++;
    return i;
  }
  let v = 0;
  for (let i = 0; i < line.masked.length; i++) {
    if (line.masked[i] !== '\0') {
      if (v === visCol) return i;
      v++;
    }
  }
  return line.text.length;
}

/** Script-independent tokens: words in spaced scripts, overlapping 2-char bigrams (or 1 char) in CJK runs. */
function lineTokens(str) {
  const out = [];
  TOKEN_RE.lastIndex = 0;
  for (const m of str.matchAll(TOKEN_RE)) {
    if (m[1]) {
      const run = m[1];
      if (run.length === 1) out.push(run);
      else for (let i = 0; i + 1 < run.length; i++) out.push(run.slice(i, i + 2));
    } else {
      out.push(m[2]);
    }
  }
  return out;
}

/** Samples up to `TOKENS_MAX` evenly spaced tokens so very long lines stay compact and fast. */
function sampleTokens(tokens) {
  if (tokens.length <= TOKENS_MAX) return tokens;
  const out = [];
  for (let i = 0; i < TOKENS_MAX; i++) {
    out.push(tokens[Math.floor((i * tokens.length) / TOKENS_MAX)]);
  }
  return out;
}

/** Extracts any field label before `:` or fullwidth `：` preceding `visCol` on a line. */
function labelBefore(vis, visCol) {
  const sub = vis.slice(0, visCol);
  const idx = sub.search(/[:：]/);
  if (idx < 0) return null;
  const lbl = sub.slice(0, idx).trim();
  return lbl || null;
}

/** Length of the longest common subsequence between two short hash arrays (<= 24 items). */
function lcsLen(a, b) {
  const n = a.length, m = b.length;
  if (!n || !m) return 0;
  const dp = new Uint16Array(m + 1);
  for (let i = 0; i < n; i++) {
    let prev = 0;
    const ai = a[i];
    for (let j = 0; j < m; j++) {
      const cur = dp[j + 1];
      if (ai === b[j]) dp[j + 1] = prev + 1;
      else if (dp[j] > dp[j + 1]) dp[j + 1] = dp[j];
      prev = cur;
    }
  }
  return dp[m];
}

/**
 * Collects directional neighbourhood hashes for span lines `[l0 .. l1]` inside `lines`:
 * up to `HOOD_MAX` non-blank, non-rule lines above `l0` and below `l1`, stopping before any line
 * that satisfies `stopAt(line, idx)`. Tracks `abIn` / `blIn` (count before first blank line or `---`).
 */
function hoodOf(lines, l0, l1, stopAt, salt, lineFreq = null) {
  const ab = [], bl = [], abUniq = [], blUniq = [];
  let abIn = 0, blIn = 0, crossedAb = false, crossedBl = false;
  for (let i = l0 - 1; i >= 0 && ab.length < HOOD_MAX; i--) {
    const vis = lines[i].vis;
    if (isSepLine(vis)) { crossedAb = true; continue; }
    if (stopAt(lines[i], i)) break;
    ab.push(sHash(salt, vis));
    if (lineFreq) abUniq.push(lineFreq.get(vis) === 1);
    if (!crossedAb) abIn++;
  }
  for (let i = l1 + 1; i < lines.length && bl.length < HOOD_MAX; i++) {
    const vis = lines[i].vis;
    if (isSepLine(vis)) { crossedBl = true; continue; }
    if (stopAt(lines[i], i)) break;
    bl.push(sHash(salt, vis));
    if (lineFreq) blUniq.push(lineFreq.get(vis) === 1);
    if (!crossedBl) blIn++;
  }
  return { ab, bl, abIn, blIn, abUniq, blUniq };
}

/** Visible string of `text.slice(from, to)` using `withheld.js` masking. */
function visibleSpan(masked, from, to) {
  const slice = masked.slice(from, to);
  return slice.includes('\0') ? slice.replace(/\0+/g, '') : slice;
}

/** True when `tr` has the shape of a valid salted neighbourhood trace. */
export function isTrace(tr) {
  return Boolean(
    tr && typeof tr === 'object' && !Array.isArray(tr)
    && typeof tr.s === 'string' && /^[0-9a-f]{12}$/.test(tr.s)
    && Array.isArray(tr.lh) && tr.lh.length > 0 && tr.lh.every((x) => typeof x === 'string')
    && typeof tr.wh === 'string'
    && Number.isInteger(tr.c0) && tr.c0 >= 0
    && Number.isInteger(tr.c1) && tr.c1 >= 0
    && Array.isArray(tr.ab) && Array.isArray(tr.bl)
  );
}

/**
 * Builds a compact, self-contained salted neighbourhood trace for `[from, to)` inside `text`.
 * Stores NO plain text of any line and NO full-file line map — only salted hashes of the changed
 * line(s) and up to 6 non-blank lines above and below.
 */
export function buildTrace(text, from, to, otherText = null) {
  if (typeof text !== 'string' || from < 0 || to < from || to > text.length) return null;
  const parsed = parsedOf(text);
  const { masked, lines, lineFreq, byVis } = parsed;
  const salt = randomSalt();
  const l0 = lineAt(lines, from);
  const l1 = to > from ? lineAt(lines, to - 1) : l0;
  const rawC0 = from - lines[l0].start;
  const tnl = to > from && text[to - 1] === '\n';
  const rawC1 = to > from ? (tnl ? lines[l1].text.length : to - lines[l1].start) : rawC0;
  const vc0 = rawToVisCol(lines[l0], rawC0);
  const vc1 = rawToVisCol(lines[l1], rawC1);
  const leadNl = to > from && from === lines[l0].end && l0 < l1;
  const eof = to === from && !lines[l0].text && l0 === lines.length - 1 && l0 > 0;
  const eol = to === from && from === lines[l0].end;

  const anchorL0 = eof ? l0 - 1 : (leadNl ? l0 + 1 : l0);
  const anchorL1 = eof ? l0 - 1 : l1;
  const lh = [];
  for (let i = anchorL0; i <= anchorL1; i++) lh.push(sHash(salt, lines[i].vis));
  const wordsVis = visibleSpan(masked, from, to);
  const wh = sHash(salt, wordsVis);

  const singleVis = anchorL0 === anchorL1 ? lines[anchorL0].vis : null;
  const anchorVis0 = lines[anchorL0].vis;
  // Visible text of the line with the change reverted (when `otherText` is known), so
  // neighbourhood walking also stops before other blocks holding the reverted value.
  let revVis = null;
  if (typeof otherText === 'string' && singleVis !== null && !leadNl && !tnl && !otherText.includes('\n')) {
    const rv = singleVis.slice(0, vc0) + otherText + singleVis.slice(vc1);
    if (rv !== singleVis) revVis = rv;
  }

  const revAdjacentUnique = revVis !== null && lineFreq.get(revVis) === 1;
  const isLikeLine = (line, idx) => {
    if (idx >= anchorL0 && idx <= anchorL1) return false;
    if (line.vis === anchorVis0) return true;
    return revVis !== null && line.vis === revVis && !(revAdjacentUnique && (idx === anchorL0 - 1 || idx === anchorL1 + 1));
  };

  const { ab, bl, abIn, blIn, abUniq, blUniq } = hoodOf(lines, anchorL0, anchorL1, isLikeLine, salt, lineFreq);

  // Detect other lines in `text` matching this changed line (or its reverted value) in O(k) via `byVis`:
  // - Lines shared in the same direction with another copy do NOT distinguish them (strip from `ab`/`bl`).
  // - Distinguishing lines of other copies go into `oab`/`obl` so those other blocks are vetoed even if ours is cut.
  let dup = false;
  const sharedAb = new Set(), sharedBl = new Set();
  const oabSet = new Set(), oblSet = new Set();
  const abOwnSet = new Set(ab), blOwnSet = new Set(bl);
  const spanLen = anchorL1 - anchorL0 + 1;
  const otherStarts = [];
  const sameIdxs = byVis.get(anchorVis0) || [];
  let ldup = false;
  for (const i of sameIdxs) {
    if (i >= anchorL0 && i <= anchorL1) continue;
    if (i + spanLen > lines.length) continue;
    let same = true;
    for (let k = 1; k < spanLen; k++) if (lines[i + k].vis !== lines[anchorL0 + k].vis) { same = false; break; }
    if (same) { dup = true; ldup = true; otherStarts.push(i); }
  }
  if (revVis !== null && spanLen === 1) {
    for (const i of byVis.get(revVis) || []) {
      if (i !== anchorL0 && !(revAdjacentUnique && (i === anchorL0 - 1 || i === anchorL0 + 1))) otherStarts.push(i);
    }
  }
  for (const i of otherStarts) {
    const oh = hoodOf(lines, i, i + spanLen - 1, (ln, idx) => idx !== i && ln.vis === anchorVis0, salt);
    const oAbLim = oh.abIn > 0 ? oh.abIn : oh.ab.length;
    const oBlLim = oh.blIn > 0 ? oh.blIn : oh.bl.length;
    for (let k = 0; k < oAbLim; k++) {
      if (abOwnSet.has(oh.ab[k])) sharedAb.add(oh.ab[k]);
      else if (oabSet.size < OTHER_MAX) oabSet.add(oh.ab[k]);
    }
    for (let k = 0; k < oBlLim; k++) {
      if (blOwnSet.has(oh.bl[k])) sharedBl.add(oh.bl[k]);
      else if (oblSet.size < OTHER_MAX) oblSet.add(oh.bl[k]);
    }
  }
  const nlhSet = new Set();
  if (wordsVis.length >= 2) {
    const rawWords = text.slice(from, to);
    for (let k = text.indexOf(rawWords); k >= 0; k = text.indexOf(rawWords, k + 1)) {
      const lk = lineAt(lines, k);
      if (lk < anchorL0 || lk > anchorL1) {
        dup = true;
        if (nlhSet.size < OTHER_MAX) nlhSet.add(sHash(salt, lines[lk].vis));
      }
    }
  }

  // Filter shared/repeated non-distinguishing lines (and `revVis` itself) out of `ab`/`bl` while keeping `abIn`/`blIn` accurate.
  const revHash = revVis !== null ? sHash(salt, revVis) : null;
  const keepAb = [], keepBl = [];
  let keepAbIn = 0, keepBlIn = 0;
  for (let i = 0; i < ab.length; i++) {
    if (sharedAb.has(ab[i]) || !abUniq[i] || ab[i] === revHash) continue;
    keepAb.push(ab[i]);
    if (i < abIn) keepAbIn++;
  }
  for (let i = 0; i < bl.length; i++) {
    if (sharedBl.has(bl[i]) || !blUniq[i] || bl[i] === revHash) continue;
    keepBl.push(bl[i]);
    if (i < blIn) keepBlIn++;
  }

  // Salted token hashes of the immediate non-blank line above `anchorL0` and below `anchorL1`
  // (only when that line is unique in `text`, for recognizing a renamed heading or lightly edited neighbour).
  let abt = null, blt = null;
  for (let i = anchorL0 - 1; i >= 0; i--) {
    const vis = lines[i].vis;
    if (isSepLine(vis)) continue;
    if (!isLikeLine(lines[i], i) && lineFreq.get(vis) === 1) {
      const toks = sampleTokens(lineTokens(vis)).slice(0, 12);
      if (toks.length) abt = toks.map((t) => tHash(salt, t));
    }
    break;
  }
  for (let i = anchorL1 + 1; i < lines.length; i++) {
    const vis = lines[i].vis;
    if (isSepLine(vis)) continue;
    if (!isLikeLine(lines[i], i) && lineFreq.get(vis) === 1) {
      const toks = sampleTokens(lineTokens(vis)).slice(0, 12);
      if (toks.length) blt = toks.map((t) => tHash(salt, t));
    }
    break;
  }
  const hasColon = singleVis !== null && /[:：]/.test(singleVis);
  const tight = abIn > 0 || blIn > 0;
  const emptyLine = to === from && !lines[anchorL0].vis.trim();
  let pb = 0, nb = 0;
  if (emptyLine) {
    for (let i = anchorL0 - 1; i >= 0 && !lines[i].vis.trim(); i--) pb++;
    const lastReal = lines.length - (lines.length > 1 && !lines.at(-1).text ? 1 : 0);
    for (let i = anchorL0 + 1; i < lastReal && !lines[i].vis.trim(); i++) nb++;
  }

  const out = {
    s: salt,
    lh,
    wh,
    dh: sHash(salt, docHashOf(parsed)),
    dl: text.length,
    at: from,
    c0: vc0,
    c1: vc1,
    ...(leadNl && { nl: 1 }),
    ...(tnl && { tnl: 1 }),
    ...(eof && { eof: 1 }),
    ...(eol && { eol: 1 }),
    ...(emptyLine && { el: 1 }),
    ...(pb && { pb }),
    ...(nb && { nb }),
    ab: keepAb,
    bl: keepBl,
    ...(keepAbIn && { abIn: keepAbIn }),
    ...(keepBlIn && { blIn: keepBlIn }),
    ...(tight && { tight: 1 }),
    ...(ab.length && { hadAb: 1 }),
    ...(bl.length && { hadBl: 1 }),
    ...(abt && { abt }),
    ...(blt && { blt }),
    ...(hasColon && { col: 1 }),
    ...(dup && { dup: 1 }),
    ...(ldup && { ldup: 1 }),
    ...(oabSet.size && { oab: [...oabSet] }),
    ...(oblSet.size && { obl: [...oblSet] }),
    ...(nlhSet.size && { nlh: [...nlhSet] }),
  };

  // Single-line metadata (strictly salted hashes + boundary flags) for recognizing the same line when other words change.
  if (singleVis !== null && !leadNl && !tnl) {
    const leftVis = singleVis.slice(0, vc0);
    const rightVis = singleVis.slice(vc1);
    if (leftVis) out.pre = sHash(salt, leftVis);
    if (rightVis) out.suf = sHash(salt, rightVis);
    const lbl = labelBefore(singleVis, vc0);
    if (lbl) out.lb = sHash(salt, lbl);
    const lToks = lineTokens(leftVis), rToks = lineTokens(rightVis);
    if (lToks.length) out.lw = tHash(salt, lToks.at(-1));
    if (rToks.length) out.rw = tHash(salt, rToks[0]);
    const otherToks = sampleTokens([...lToks, ...rToks]);
    if (otherToks.length) out.tk = otherToks.map((t) => tHash(salt, t));
    if (!otherToks.length && leftVis && LIST_ITEM_PRE.test(leftVis)) out.lip = 1;
    if (vc0 > 0 && WORD_CHAR.test(singleVis[vc0 - 1])) out.wlw = 1;
    if (vc1 < singleVis.length && WORD_CHAR.test(singleVis[vc1])) out.wrw = 1;
    if (rightVis && /^[^\p{L}\p{N}\s]/u.test(rightVis)) out.rp = sHash(salt, rightVis[0]);
    const rTrim = !rToks.length ? rightVis.trimEnd() : '';
    if (rTrim) {
      out.sp = sHash(salt, rTrim);
      out.spl = rTrim.length;
      if (/\.$/.test(rTrim)) out.ses = 1;
      else if (/[。！？]$/.test(rTrim)) out.ses = 2;
    }
    if (wordsVis && /[.!?…]["”’»)\]*_]*$/.test(wordsVis)) out.wes = 1;
  }

  return out;
}

/** True when `tr`'s stored span hash matches `words` (with hidden text stripped). */
export function traceMatchesWords(tr, words) {
  if (!isTrace(tr) || typeof words !== 'string') return false;
  const vis = words.includes('<!--') || words.includes('%%') ? struck(words, NOTES).replace(/\0+/g, '') : words;
  return sHash(tr.s, vis) === tr.wh;
}

/** Resolves a pair of candidate positions when both yield the exact same resulting text. */
function resolveSameResult(now, hits, len, rep) {
  if (!hits.length) return -1;
  if (hits.length === 1) return hits[0];
  if (typeof rep !== 'string') return -1;
  const first = now.slice(0, hits[0]) + rep + now.slice(hits[0] + len);
  for (let i = 1; i < hits.length; i++) {
    if (now.slice(0, hits[i]) + rep + now.slice(hits[i] + len) !== first) return -1;
  }
  return hits[0];
}

/**
 * Checks whether a non-byte-equal line `line` in `now` is still the same line as `tr` with other words changed:
 * - any field label before `:` / `：` must be identical,
 * - word boundaries around `words` must match, and
 * - either one full side (`pre` or `suf`) is intact with its adjacent boundary, OR both immediate neighbours
 *   around `words` are intact and >= 60% of the line's other tokens/bigrams survive in order.
 */
function matchEditedLine(tr, line, words, rep, now) {
  if (!words || (!tr.tk?.length && !tr.lip)) return -1;
  const salt = tr.s;
  const vis = line.vis;
  const wantLeftWord = Boolean(tr.wlw);
  const wantRightWord = Boolean(tr.wrw);
  const hits = [];

  for (let p = line.text.indexOf(words); p >= 0; p = line.text.indexOf(words, p + 1)) {
    // Never match inside hidden text.
    if (line.hasHidden && line.masked.slice(p, p + words.length).includes('\0')) continue;
    const vp = rawToVisCol(line, p);
    const vEnd = rawToVisCol(line, p + words.length);
    if (vp > 0 && WORD_CHAR.test(vis[vp - 1]) !== wantLeftWord) continue;
    if (vEnd < vis.length && WORD_CHAR.test(vis[vEnd]) !== wantRightWord) continue;

    if (tr.lb) {
      const lblB = labelBefore(vis, vp);
      if (!lblB || sHash(salt, lblB) !== tr.lb) continue;
    }

    const beforeVis = vis.slice(0, vp);
    const afterVis = vis.slice(vEnd);
    const lToks = lineTokens(beforeVis);
    const rToks = lineTokens(afterVis);

    const preExact = Boolean(tr.pre) && sHash(salt, beforeVis) === tr.pre;
    const sufExact = Boolean(tr.suf) && sHash(salt, afterVis) === tr.suf;
    const leftAdjOk = !tr.lw || (lToks.length > 0 && tHash(salt, lToks.at(-1)) === tr.lw);
    const rightAdjOk = !tr.rw || (rToks.length > 0 && tHash(salt, rToks[0]) === tr.rw);

    // Punctuation / sentence-end guards when the change originally stood at the start or end of the line.
    if (!tr.suf && afterVis) {
      const endOk = /^(?:[.!?…]["”’»)\]*_]*(?:\s|$)|[。！？]["”’»）」』]*|;\s+|\s+[—–]\s+|\s+\()/.test(afterVis)
        || (Boolean(tr.wes) && /^\s+/.test(afterVis));
      if (!endOk) continue;
    }
    if (tr.rp && afterVis && sHash(salt, afterVis[0]) !== tr.rp) continue;
    if (tr.sp && tr.spl > 0 && (!afterVis || afterVis.length < tr.spl || sHash(salt, afterVis.slice(0, tr.spl)) !== tr.sp)) continue;
    if (!tr.pre && beforeVis && !/(?:^|[.!?…]["”’»)\]*_]*)\s+$/.test(beforeVis)) continue;

    let ok = false;
    const tkLen = tr.tk?.length || 0;
    if (tkLen === 0) {
      if (preExact && tr.lip && rightAdjOk && afterVis) {
        const tail = tr.sp && tr.spl > 0 ? afterVis.slice(tr.spl) : afterVis;
        if (tr.sp && tr.spl > 0) {
          ok = tr.ses === 2 ? /^\S/.test(tail) : tr.ses === 1 ? NOTE_AFTER_STOP.test(tail) : NOTE_AFTER_ITEM.test(tail);
        } else {
          ok = NOTE_AFTER_ITEM.test(tail) || (Boolean(tr.wes) && /^\s+\S/.test(tail));
        }
      }
    } else if (preExact && rightAdjOk && (lToks.length >= 2 || lToks.length >= tkLen)) {
      ok = true;
    } else if (sufExact && leftAdjOk && (rToks.length >= 2 || rToks.length >= tkLen)) {
      ok = true;
    } else if (leftAdjOk && rightAdjOk) {
      const otherB = [...lToks, ...rToks].map((t) => tHash(salt, t));
      const need = tkLen <= 2 ? tkLen : Math.max(2, Math.ceil(tkLen * 0.6));
      if (lcsLen(tr.tk, otherB) >= need) ok = true;
    }
    if (ok) hits.push(line.start + p);
  }
  return resolveSameResult(now, hits, words.length, rep);
}

/** Checks whether a non-byte-equal anchor line (for a deleted whole line above/below) still has >= 60% of its tokens and identical field label. */
function matchEditedAnchorLine(tr, line) {
  if (!tr.tk?.length) return false;
  const salt = tr.s;
  const vis = line.vis;
  if (tr.lb) {
    // Anchor line had a label before ':' / '：' — keep it intact (also allowing a prefix like "Note: - Hair: black").
    const allToks = lineTokens(vis).map((t) => tHash(salt, t));
    const need = tr.tk.length <= 2 ? tr.tk.length : Math.max(2, Math.ceil(tr.tk.length * 0.6));
    if (lcsLen(tr.tk, allToks) < need) return false;
    // Verify the exact label before ':' or '：' still appears somewhere before a colon on the line.
    let labelFound = false;
    for (let i = 0; i < vis.length; i++) {
      if (vis[i] !== ':' && vis[i] !== '：') continue;
      const before = vis.slice(0, i);
      if (sHash(salt, before.trim()) === tr.lb) { labelFound = true; break; }
      const colonPrev = before.search(/[:：]/);
      if (colonPrev >= 0 && sHash(salt, before.slice(colonPrev + 1).trim()) === tr.lb) { labelFound = true; break; }
    }
    return labelFound;
  }
  const allToks = lineTokens(vis).map((t) => tHash(salt, t));
  const need = tr.tk.length <= 2 ? tr.tk.length : Math.max(2, Math.ceil(tr.tk.length * 0.6));
  return lcsLen(tr.tk, allToks) >= need;
}

/**
 * Selects the unique candidate from `candidates` using Rules 2–4:
 * - Never uses position, line diffs, or "stayed in place".
 * - Veto any candidate whose immediate neighbourhood matches another original copy (`oab`/`obl`) without matching ours.
 * - Prefer same-block neighbourhood when the changed line stood inside a multi-line block in `then`.
 * - Take a candidate ONLY when it has a distinguishing neighbour (in `then`'s neighbourhood and in no other candidate's)
 *   and NO other candidate has one (or the file had zero neighbours in `then` and 1 candidate).
 */
function pickByNeighbourhood(tr, lines, candidates, now, spanLen, rep, altTr = null) {
  if (!candidates.length) return -1;
  const salt = tr.s;
  const exactLineSet = new Set();
  for (const c of candidates) if (c.exact) for (let i = c.l0; i <= c.l1; i++) exactLineSet.add(i);
  const likeSet = new Set([tr.lh[0]]);
  const stopAt = (ln, idx) => exactLineSet.has(idx) || likeSet.has(sHash(salt, ln.vis));

  // Directional same-block scope: only slice a direction to same-block lines when that direction actually had
  // same-block lines in `then` (so e.g. `## Mira\n\n- Eyes: grey\n- Hair: black` keeps `## Mira` above while
  // keeping below scoped to `- Hair: black`).
  const useAbIn = (tr.abIn || 0) > 0;
  const useBlIn = (tr.blIn || 0) > 0;
  const thenAb = useAbIn ? tr.ab.slice(0, tr.abIn) : tr.ab;
  const thenBl = useBlIn ? tr.bl.slice(0, tr.blIn) : tr.bl;
  const thenAbSet = new Set(thenAb);
  const thenBlSet = new Set(thenBl);
  const oabSet = new Set(tr.oab || []);
  const oblSet = new Set(tr.obl || []);
  const abtSet = tr.abt?.length ? new Set(tr.abt) : null;
  const bltSet = tr.blt?.length ? new Set(tr.blt) : null;

  const firstAboveVis = (l0) => {
    for (let i = l0 - 1; i >= 0; i--) {
      if (isSepLine(lines[i].vis)) continue;
      return stopAt(lines[i], i) ? null : lines[i].vis;
    }
    return null;
  };
  const firstBelowVis = (l1) => {
    for (let i = l1 + 1; i < lines.length; i++) {
      if (isSepLine(lines[i].vis)) continue;
      return stopAt(lines[i], i) ? null : lines[i].vis;
    }
    return null;
  };

  const enriched = candidates.map((c) => {
    const h = hoodOf(lines, c.l0, c.l1, stopAt, salt);
    const hasAbIn = h.abIn > 0 && (() => {
      for (let i = 0; i < h.abIn; i++) {
        if (oabSet.has(h.ab[i])) return false;
        if (thenAbSet.has(h.ab[i])) return true;
      }
      return false;
    })();
    const hasBlIn = h.blIn > 0 && (() => {
      for (let i = 0; i < h.blIn; i++) {
        if (oblSet.has(h.bl[i])) return false;
        if (thenBlSet.has(h.bl[i])) return true;
      }
      return false;
    })();
    const rawAb = (useAbIn && (h.abIn > 0 || tr.col || !hasBlIn)) ? h.ab.slice(0, h.abIn) : h.ab;
    const rawBl = (useBlIn && (h.blIn > 0 || tr.col || !hasAbIn)) ? h.bl.slice(0, h.blIn) : h.bl;
    // Scan outward from the candidate: any distinguishing line of another original copy (`oab`/`obl`)
    // encountered before our own lines vetoes the candidate (and cuts off walking past another block).
    const abEff = [], blEff = [];
    let otherAbCloser = false, otherBlCloser = false;
    for (const x of rawAb) {
      if (oabSet.has(x)) { if (!abEff.some((y) => thenAbSet.has(y))) otherAbCloser = true; break; }
      abEff.push(x);
    }
    for (const x of rawBl) {
      if (oblSet.has(x)) { if (!blEff.some((y) => thenBlSet.has(y))) otherBlCloser = true; break; }
      blEff.push(x);
    }
    const ownAbHit = abEff.some((x) => thenAbSet.has(x));
    const ab0Match = abEff.length > 0 && thenAbSet.has(abEff[0]);
    const vetoed = otherAbCloser || (otherBlCloser && (!ab0Match || !thenBl.length));
    let headSimilar = false;
    if (!ownAbHit && !vetoed && abtSet) {
      const aboveVis = firstAboveVis(c.l0);
      if (aboveVis) {
        const toks = new Set(lineTokens(aboveVis).map((t) => tHash(salt, t)));
        let all = true;
        for (const t of abtSet) if (!toks.has(t)) { all = false; break; }
        headSimilar = all;
      }
    }
    return { ...c, h, abEff, blEff, abSet: new Set(abEff), blSet: new Set(blEff), vetoed, headSimilar };
  });

  // Adjacent duplicate-copy pair guard: when the anchor line stood only once in `then` (`!tr.ldup`), if two
  // non-vetoed exact candidates now stand right beside each other with no distinguishing line between them
  // (every non-blank line between them also appears in the second's `bl` or the first's `ab`), they are
  // duplicated copies of the same block -> share their outer context so neither falsely wins alone.
  if (!tr.ldup) {
    const exactSorted = enriched.filter((c) => c.exact && !c.vetoed).sort((a, b) => a.l0 - b.l0);
    for (let i = 0; i + 1 < exactSorted.length; i++) {
      const a = exactSorted[i], b = exactSorted[i + 1];
      const between = [];
      for (let k = a.l1 + 1; k < b.l0; k++) {
        if (!isSepLine(lines[k].vis)) between.push(sHash(salt, lines[k].vis));
      }
      if (between.length <= HOOD_MAX && (between.length === 0 || between.every((h) => b.blSet.has(h)) || between.every((h) => a.abSet.has(h)))) {
        for (const x of a.abSet) b.abSet.add(x);
        for (const x of b.blSet) a.blSet.add(x);
      }
    }
  }

  const alive = enriched.filter((c) => !c.vetoed);
  if (!alive.length) return -1;

  // Zero-neighbour file (a 1-line text with no other content lines in `then`): unique candidate wins.
  if (enriched.length === 1 && !tr.dup && !tr.hadAb && !tr.hadBl && !tr.ab.length && !tr.bl.length) {
    return alive[0].pos;
  }

  // Rule 3: count distinguishing neighbourhood lines (directional: above vs below) across ALL candidates.
  const standaloneProse = !tr.tight && !tr.col;
  const winners = [];
  for (const c of alive) {
    const others = enriched.filter((o) => o !== c);
    let uniqAb = 0, uniqBl = 0;
    for (const x of c.abSet) {
      if (thenAbSet.has(x) && !others.some((o) => o.abSet.has(x))) uniqAb++;
    }
    for (const y of c.blSet) {
      if (thenBlSet.has(y) && !others.some((o) => o.blSet.has(y))) uniqBl++;
    }
    // If there was a line above in `then` and 0 distinguishing lines above match now, allow a below-match when:
    // - nothing stood above originally, OR
    // - the line above still carries all its original tokens (renamed heading) AND immediate line below is intact, OR
    // - this is a standalone unlabelled prose paragraph separated by blank lines (never a tight sheet or key:value line).
    const immediateBlMatch = c.blEff.length > 0 && thenBl.length > 0 && c.blEff[0] === thenBl[0] && !others.some((o) => o.blSet.has(c.blEff[0]));
    const blAllowed = !tr.hadAb || (c.headSimilar && immediateBlMatch) || standaloneProse;
    if (uniqAb > 0 || (uniqBl > 0 && blAllowed)) {
      winners.push(c);
    }
  }

  if (winners.length === 1) return winners[0].pos;
  if (winners.length > 1) {
    const exactWinners = winners.filter((w) => w.exact);
    if (exactWinners.length === 1) return exactWinners[0].pos;
    return resolveSameResult(now, (exactWinners.length ? exactWinners : winners).map((w) => w.pos), spanLen, rep);
  }

  // If sibling changes from the same batch altered `tr`'s neighbours, try the paired post/pre-batch trace `altTr`
  // (using the exact same directional + veto rules on the same candidate set).
  if (altTr && isTrace(altTr) && altTr !== tr) {
    const altRes = pickByNeighbourhood(altTr, lines, candidates, now, spanLen, rep, null);
    if (altRes >= 0) return altRes;
  }

  // Standalone unlabelled prose paragraph whose immediate neighbour was lightly edited (e.g. a few words changed in
  // the paragraph above or below, while this paragraph itself stands exact, once in `then` and once in `now`).
  if (standaloneProse && enriched.length === 1 && alive.length === 1 && alive[0].exact && !tr.dup && !tr.oab?.length && !tr.obl?.length) {
    const c = alive[0];
    const neighbourSimilar = (vis, refToks) => {
      if (!vis || !refToks || refToks.size < 2) return false;
      const toks = lineTokens(vis).map((t) => tHash(salt, t));
      const matched = lcsLen([...refToks], toks);
      return matched >= 2 && matched * 2 >= refToks.size;
    };
    if (neighbourSimilar(firstAboveVis(c.l0), abtSet) || neighbourSimilar(firstBelowVis(c.l1), bltSet)) {
      return c.pos;
    }
  }

  return -1;
}

/**
 * Carries a span described by `tr` (for `words`) into `now`.
 * Returns the exact character offset in `now`, or -1 if edited, moved without distinguishing context, cut, or ambiguous.
 */
export function carryTrace(tr, words, now, rep = null, altTr = null) {
  if (!isTrace(tr) || typeof words !== 'string' || typeof now !== 'string') return -1;
  if (!traceMatchesWords(tr, words)) return -1;

  const salt = tr.s;
  const parsed = parsedOf(now);
  // Unedited document fast path: when the salted whole-document hash still matches verbatim,
  // the exact offset recorded with the trace is guaranteed (including in fully repetitive texts).
  if (tr.dh && Number.isInteger(tr.at) && tr.at >= 0 && tr.at + words.length <= now.length && (!tr.dl || now.length === tr.dl) && sHash(salt, docHashOf(parsed)) === tr.dh && now.startsWith(words, tr.at)) {
    return tr.at;
  }

  const { lines } = parsed;
  const knownNeighbours = new Set([...(tr.ab || []), ...(tr.bl || []), ...(tr.oab || []), ...(tr.obl || []), ...(tr.nlh || [])]);

  // ---- Non-empty span ----
  if (words.length > 0) {
    const candidates = [];
    const spanLines = tr.lh.length;

    if (tr.nl) {
      // Leading newline span (e.g. "\n- Hair: red"): find occurrences of `words` directly via `indexOf` instead of hashing every line.
      for (let pos = now.indexOf(words); pos >= 0; pos = now.indexOf(words, pos + 1)) {
        const j = lineAt(lines, pos + 1);
        if (j <= 0 || lines[j].start - 1 !== pos || j + spanLines > lines.length) continue;
        let eq = true;
        for (let k = 0; k < spanLines; k++) {
          if (sHash(salt, lines[j + k].vis) !== tr.lh[k]) { eq = false; break; }
        }
        if (eq) candidates.push({ l0: j, l1: j + spanLines - 1, pos, exact: true });
      }
      return pickByNeighbourhood(tr, lines, candidates, now, words.length, rep, altTr);
    }

    if (spanLines > 1) {
      for (let pos = now.indexOf(words); pos >= 0; pos = now.indexOf(words, pos + 1)) {
        const j = lineAt(lines, pos);
        if (j + spanLines > lines.length || lines[j].start + visToRawCol(lines[j], tr.c0) !== pos) continue;
        let eq = true;
        for (let k = 0; k < spanLines; k++) {
          if (sHash(salt, lines[j + k].vis) !== tr.lh[k]) { eq = false; break; }
        }
        if (eq) candidates.push({ l0: j, l1: j + spanLines - 1, pos, exact: true });
      }
      return pickByNeighbourhood(tr, lines, candidates, now, words.length, rep, altTr);
    }

    // Single-line span: jump directly to lines containing `words` (O(hits), never hashing unrelated lines).
    const seenLines = new Set();
    const probe = tr.tnl ? words.slice(0, -1) : words;
    if (probe) {
      for (let hit = now.indexOf(probe); hit >= 0; hit = now.indexOf(probe, hit + 1)) {
        const j = lineAt(lines, hit);
        if (seenLines.has(j)) continue;
        seenLines.add(j);
        const jh = sHash(salt, lines[j].vis);
        if (jh === tr.lh[0]) {
          const pos = lines[j].start + visToRawCol(lines[j], tr.c0);
          if (now.startsWith(words, pos)) {
            candidates.push({ l0: j, l1: j, pos, exact: true });
            continue;
          }
        }
        // A line whose exact hash was already a known neighbour in `then` is never an edited version of the changed line.
        if (!tr.tnl && !knownNeighbours.has(jh)) {
          const pos = matchEditedLine(tr, lines[j], words, rep, now);
          if (pos >= 0) candidates.push({ l0: j, l1: j, pos, exact: false });
        }
      }
    } else {
      for (let j = 0; j < lines.length; j++) {
        if (sHash(salt, lines[j].vis) !== tr.lh[0]) continue;
        const pos = lines[j].start + visToRawCol(lines[j], tr.c0);
        if (now.startsWith(words, pos)) candidates.push({ l0: j, l1: j, pos, exact: true });
      }
    }
    return pickByNeighbourhood(tr, lines, candidates, now, words.length, rep, altTr);
  }

  // ---- Empty span (undoing a deletion or putting in a pure insertion) ----
  const r = typeof rep === 'string' ? rep : '';
  if (r && carryTraceStandsAs(tr, now, r)) return -1;

  // Empty/blank document where the deleted paragraph was the entire content.
  if (!now.trim() && sHash(salt, '') === tr.lh[0] && !tr.hadAb && !tr.hadBl) {
    return 0;
  }

  const isTrailingSentinel = (j) => j === lines.length - 1 && !lines[j].text && j > 0;
  const lastReal = lines.length - (lines.length > 1 && !lines.at(-1).text ? 1 : 0);
  const emptyLineOk = (j) => {
    if (!tr.el) return true;
    let hasPb = 0, hasNb = 0;
    for (let i = j - 1; i >= 0 && !lines[i].vis.trim(); i--) hasPb++;
    for (let i = j + 1; i < lastReal && !lines[i].vis.trim(); i++) hasNb++;
    return (tr.pb || 0) === hasPb && (tr.nb || 0) === hasNb;
  };
  const candidates = [];
  // Deleted whole line/paragraph attached to the end of line `l0` (e.g. "\n- Hair: red").
  if (r.startsWith('\n') && tr.eol) {
    for (let j = 0; j < lines.length; j++) {
      if (isTrailingSentinel(j) || !emptyLineOk(j)) continue;
      if (sHash(salt, lines[j].vis) === tr.lh[0]) {
        candidates.push({ l0: j, l1: j, pos: lines[j].end, exact: true });
      } else if (matchEditedAnchorLine(tr, lines[j])) {
        candidates.push({ l0: j, l1: j, pos: lines[j].end, exact: false });
      }
    }
    return pickByNeighbourhood(tr, lines, candidates, now, 0, r, altTr);
  }

  // Deleted whole line/paragraph attached to the start of line `l0` (e.g. "- Eyes: grey\n").
  if (r.endsWith('\n') && tr.c0 === 0) {
    if (tr.eof) {
      for (let j = 0; j < lines.length; j++) {
        if (isTrailingSentinel(j)) continue;
        if (sHash(salt, lines[j].vis) === tr.lh[0]) {
          candidates.push({ l0: j, l1: j, pos: lines[j].fullEnd, exact: true });
        } else if (matchEditedAnchorLine(tr, lines[j])) {
          candidates.push({ l0: j, l1: j, pos: lines[j].fullEnd, exact: false });
        }
      }
      return pickByNeighbourhood(tr, lines, candidates, now, 0, r, altTr);
    }
    for (let j = 0; j < lines.length; j++) {
      if (isTrailingSentinel(j) || !emptyLineOk(j)) continue;
      if (sHash(salt, lines[j].vis) === tr.lh[0]) {
        candidates.push({ l0: j, l1: j, pos: lines[j].start, exact: true });
      } else if (matchEditedAnchorLine(tr, lines[j])) {
        candidates.push({ l0: j, l1: j, pos: lines[j].start, exact: false });
      }
    }
    return pickByNeighbourhood(tr, lines, candidates, now, 0, r, altTr);
  }

  // Inline empty span inside line `l0`.
  for (let j = 0; j < lines.length; j++) {
    if (!tr.eof && isTrailingSentinel(j)) continue;
    if (sHash(salt, lines[j].vis) !== tr.lh[0] || !emptyLineOk(j)) continue;
    candidates.push({ l0: j, l1: j, pos: lines[j].start + visToRawCol(lines[j], tr.c0), exact: true });
  }
  return pickByNeighbourhood(tr, lines, candidates, now, 0, r, altTr);
}

/**
 * Whether `now` already holds `want` at the exact neighbourhood described by `tr`
 * (e.g. an older version was restored, or a suggestion was already taken).
 */
export function carryTraceStandsAs(tr, now, want) {
  if (!isTrace(tr) || typeof now !== 'string' || typeof want !== 'string') return false;
  if (!want.length) return false;
  const { lines } = parsedOf(now);
  const salt = tr.s;
  const useAbIn = (tr.abIn || 0) > 0;
  const useBlIn = (tr.blIn || 0) > 0;
  const thenAbSet = new Set(useAbIn ? tr.ab.slice(0, tr.abIn) : tr.ab);
  const thenBlSet = new Set(useBlIn ? tr.bl.slice(0, tr.blIn) : tr.bl);
  const noHood = !tr.ab.length && !tr.bl.length;
  const stopAt = () => false;

  for (let p = now.indexOf(want); p >= 0; p = now.indexOf(want, p + 1)) {
    const j0 = lineAt(lines, p);
    const j1 = want.endsWith('\n') ? lineAt(lines, p + want.length) : lineAt(lines, p + want.length - 1);
    const leadNl = p === lines[j0].end && j0 < j1;

    // For a deleted line attached to end of line `j0` (want = "\n- Hair: red"), line `j0` itself must match `tr.lh[0]`.
    if (leadNl && tr.eol) {
      if (sHash(salt, lines[j0].vis) !== tr.lh[0] && !matchEditedAnchorLine(tr, lines[j0])) continue;
      const h = hoodOf(lines, j0, j1, stopAt, salt);
      if (!tr.hadBl && h.bl.length > 0) continue;
      if (noHood) return true;
      const ab = useAbIn ? h.ab.slice(0, h.abIn) : h.ab;
      const bl = useBlIn ? h.bl.slice(0, h.blIn) : h.bl;
      if (ab.some((x) => thenAbSet.has(x)) || bl.some((x) => thenBlSet.has(x))) return true;
      continue;
    }

    // For a deleted line attached to start of line `j1` (want = "- Eyes: grey\n"), line `j1` must match `tr.lh[0]` (or `j0 - 1` when `tr.eof`).
    if (want.endsWith('\n') && tr.c0 === 0) {
      if (tr.eof) {
        if (j0 <= 0) continue;
        if (sHash(salt, lines[j0 - 1].vis) !== tr.lh[0] && !matchEditedAnchorLine(tr, lines[j0 - 1])) continue;
        return true;
      }
      if (sHash(salt, lines[j1].vis) !== tr.lh[0] && !matchEditedAnchorLine(tr, lines[j1])) continue;
      if (noHood) return true;
      const h = hoodOf(lines, j0, j1, stopAt, salt);
      const ab = useAbIn ? h.ab.slice(0, h.abIn) : h.ab;
      const bl = useBlIn ? h.bl.slice(0, h.blIn) : h.bl;
      if (ab.some((x) => thenAbSet.has(x)) || bl.some((x) => thenBlSet.has(x))) return true;
      continue;
    }

    // General non-empty `want`: verify prefix/suffix on the line (for single-line) and neighbourhood agreement.
    if (j0 === j1 && tr.lh.length === 1) {
      const vp = rawToVisCol(lines[j0], p - lines[j0].start);
      const vEnd = rawToVisCol(lines[j0], p + want.length - lines[j0].start);
      const preOk = tr.pre ? sHash(salt, lines[j0].vis.slice(0, vp)) === tr.pre : vp === 0;
      const sufOk = tr.suf ? sHash(salt, lines[j0].vis.slice(vEnd)) === tr.suf : vEnd === lines[j0].vis.length;
      if (!preOk || !sufOk) continue;
    }
    const h = hoodOf(lines, j0, j1, stopAt, salt);
    if (!tr.hadBl && h.bl.length > 0) continue;
    if (!tr.hadAb && h.ab.length > 0) continue;
    if (noHood) return true;
    const ab = useAbIn ? h.ab.slice(0, h.abIn) : h.ab;
    const bl = useBlIn ? h.bl.slice(0, h.blIn) : h.bl;
    if (ab.some((x) => thenAbSet.has(x)) || bl.some((x) => thenBlSet.has(x))) return true;
  }
  return false;
}

/** Convenience wrapper for tests / direct callers with full `was` and `now` strings. */
export function carrySpan(was, now, from, to, rep = null) {
  if (typeof was !== 'string' || typeof now !== 'string') return -1;
  if (from < 0 || to < from || to > was.length) return -1;
  if (was === now) return from;
  const tr = buildTrace(was, from, to, rep);
  return carryTrace(tr, was.slice(from, to), now, rep);
}

/** Convenience wrapper for tests / direct callers with full `was` and `now` strings. */
export function carryStandsAs(was, now, from, to, want) {
  if (typeof was !== 'string' || typeof now !== 'string' || typeof want !== 'string') return false;
  if (from < 0 || to < from || to > was.length) return false;
  if (was.slice(0, from) + want + was.slice(to) === now) return true;
  const tr = buildTrace(was, from, to, want);
  return carryTraceStandsAs(tr, now, want);
}
