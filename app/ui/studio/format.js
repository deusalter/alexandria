// Formatting words in the Studio: italic (*), bold (**), underline (<u>…</u>), mark (==…==).
// Operates directly on the document's signs, keeping spaces outside, merging overlaps,
// splitting longer spans cleanly, using or removing unclosed openers, and preserving undo as one step.
import { ended } from '../js/mind/markdown.js';
import { EditorSelection } from '../vendor/codemirror/state.js';
import { across, LEAD, lines, pieces } from './setting.js';

export const FORMATS = [
  { kind: 'em', label: 'Italic', glyph: 'I', key: 'Ctrl I', open: '*', close: '*' },
  { kind: 'strong', label: 'Bold', glyph: 'B', key: 'Ctrl B', open: '**', close: '**' },
  { kind: 'underline', label: 'Underline', glyph: 'U', key: 'Ctrl U', open: '<u>', close: '</u>' },
  { kind: 'mark', label: 'Mark', glyph: 'M', key: 'Ctrl Shift H', open: '==', close: '==' },
];

// ---- token scanner: single source of truth for protected inline syntax ----
// Escapes, comments, inline code, real math (not money), images, links, footnotes, bare URLs, non-<u> HTML tags, table pipes.
const TOKEN_RE = /\\.|<!--[\s\S]*?-->|(`+)(?!`)(?:(?!\1)[^\n])+?\1(?!`)|%%(?:(?!%%)[^\n])+?%%|(?<!\\)\$\$[^$\n]+?\$\$|(?<!\\|\$)\$(?!\s)(?:\\\$|[^$\n])+?(?<!\s|\\)\$(?!\$|\d)|!\[\[[^\]\n]+\]\]|!\[[^\]\n]*\]\((?:[^()\n]|\([^()\n]*\))*\)|\[\[[^\]\n]+\]\]|\[[^\]\n]*\]\((?:[^()\n]|\([^()\n]*\))*\)|\[\^[^\]\s]+\]|https?:\/\/[^\s<>\]]+|<\/?(?!u>)[a-z][^>\n]*>|(?<!\\)\|/gi;
const divider = /^\s*(?:\|\s*:?-+:?\s*(?:\|\s*:?-+:?\s*)*\|?|:?-+:?\s*(?:\|\s*:?-+:?\s*)+\|?)\s*$/;

function scanTokens(text, base = 0, out = []) {
  for (const m of text.matchAll(TOKEN_RE)) {
    const t = m[0], lo = base + m.index, hi = lo + t.length;
    if (t[0] === '\\') { out.push({ kind: 'escape', lo, hi }); continue; }
    if (t === '|') { out.push({ kind: 'pipe', lo, hi }); continue; }
    if (t.startsWith('<!--') || t.startsWith('%%') || t.startsWith('[^')) { out.push({ kind: 'bridge', lo, hi }); continue; }
    if (t.startsWith('[[') && !t.startsWith('![[')) {
      const bar = t.indexOf('|');
      if (bar >= 0) {
        const labelLo = lo + bar + 1, labelHi = hi - 2;
        out.push({ kind: 'wikialias', lo, hi, labelLo, labelHi });
        if (labelHi > labelLo) scanTokens(text.slice(m.index + bar + 1, m.index + t.length - 2), labelLo, out);
      } else {
        out.push({ kind: 'wiki', lo, hi });
      }
      continue;
    }
    if (t[0] === '[' && t.includes('](')) {
      const close = t.indexOf('](');
      const labelLo = lo + 1, labelHi = lo + close;
      out.push({ kind: 'mdlink', lo, hi, labelLo, labelHi });
      if (labelHi > labelLo) scanTokens(text.slice(m.index + 1, m.index + close), labelLo, out);
      continue;
    }
    out.push({ kind: 'hard', lo, hi, url: /^https?:\/\//i.test(t) });
  }
  return out;
}

function tokenMasks(text) {
  const hardRanges = [], bridgeRanges = [], wikiRanges = [], opaqueRanges = [];
  for (const tok of scanTokens(text)) {
    if (tok.kind === 'escape') { opaqueRanges.push([tok.lo, tok.hi]); }
    else if (tok.kind === 'hard' || tok.kind === 'pipe') { hardRanges.push([tok.lo, tok.hi]); opaqueRanges.push([tok.lo, tok.hi]); }
    else if (tok.kind === 'bridge') { bridgeRanges.push([tok.lo, tok.hi]); opaqueRanges.push([tok.lo, tok.hi]); }
    else if (tok.kind === 'wiki') { wikiRanges.push([tok.lo, tok.hi]); opaqueRanges.push([tok.lo, tok.hi]); }
    else if (tok.kind === 'wikialias' || tok.kind === 'mdlink') {
      hardRanges.push([tok.lo, tok.labelLo], [tok.labelHi, tok.hi]);
      opaqueRanges.push([tok.lo, tok.labelLo], [tok.labelHi, tok.hi]);
    }
  }
  return { hardRanges, bridgeRanges, wikiRanges, opaqueRanges };
}

const PROTECTED = (text) => tokenMasks(text).opaqueRanges;
const insideOpaque = (ranges, pos, end = pos + 1) => ranges.some(([a, b]) => pos < b && end > a);
const widenWikis = (wikiRanges, a, b) => {
  for (const [lo, hi] of wikiRanges) {
    if (a < hi && b > lo) { a = Math.min(a, lo); b = Math.max(b, hi); }
  }
  return [a, b];
};
function charKinds(len, { hardRanges, bridgeRanges }) {
  const kind = new Uint8Array(len); // 0 = editable prose, 1 = hard-excluded, 2 = bridgeable
  for (const [lo, hi] of bridgeRanges) for (let i = lo; i < hi; i++) kind[i] = 2;
  for (const [lo, hi] of hardRanges) for (let i = lo; i < hi; i++) kind[i] = 1;
  return kind;
}

// ---- star spans (*, **, ***) and _ spans on a single line ----
function parseStars(text) {
  const opaque = PROTECTED(text);
  const runs = [];
  for (const m of text.matchAll(/\*+/g)) {
    const pos = m.index, len = m[0].length;
    if (insideOpaque(opaque, pos, pos + len)) continue;
    const prev = pos > 0 ? text[pos - 1] : '', next = pos + len < text.length ? text[pos + len] : '';
    const canOpen = !!next && !/\s/.test(next);
    const canClose = !!prev && !/\s/.test(prev);
    if (!canOpen && !canClose) continue;
    runs.push({ pos, len, open: len, close: len, canOpen, canClose });
  }
  const stack = [], spans = [];
  for (const r of runs) {
    let k = r.len, usedClose = 0;
    if (r.canClose && stack.length) {
      for (let i = stack.length - 1; i >= 0 && k > 0; i--) {
        const o = stack[i];
        // Match bold (2) with 2 or 3, italic (1) with 1 or 3.
        while (k > 0 && o.left > 0) {
          const take = k >= 2 && o.left >= 2 ? 2 : 1;
          const kind = take === 2 ? 'strong' : 'em';
          // Inner edge of opener, outer edge of closer.
          const openStart = o.pos + o.left - take, openEnd = o.pos + o.left;
          const closeStart = r.pos + usedClose, closeEnd = closeStart + take;
          spans.push({ kind, openStart, openEnd, closeStart, closeEnd, delim: '*' });
          o.left -= take;
          k -= take;
          usedClose += take;
          if (o.left === 0) stack.splice(i, 1);
        }
      }
    }
    if (k > 0 && r.canOpen) {
      stack.push({ pos: r.pos + usedClose, left: k });
    }
  }
  // Unclosed openers at the start of a paragraph cover through the end of the line (matching setting.js).
  for (const o of stack) {
    if (o.pos !== 0) continue;
    let left = o.left, at = o.pos;
    while (left > 0) {
      const take = left >= 2 ? 2 : 1;
      spans.push({
        kind: take === 2 ? 'strong' : 'em',
        openStart: at, openEnd: at + take,
        closeStart: text.length, closeEnd: text.length,
        delim: '*', unclosed: true,
      });
      at += take;
      left -= take;
    }
  }
  // Also recognize _..._ italic spans when not intraword.
  for (const m of text.matchAll(/(?<![\p{L}\p{N}_])_(?=[^\s_])([^_\n]+?)(?<=[^\s\\])_(?![\p{L}\p{N}_])/gu)) {
    const pos = m.index, end = pos + m[0].length;
    if (insideOpaque(opaque, pos, pos + 1) || insideOpaque(opaque, end - 1, end)) continue;
    spans.push({ kind: 'em', openStart: pos, openEnd: pos + 1, closeStart: end - 1, closeEnd: end, delim: '_' });
  }
  return spans;
}

// ---- paired delimiter spans: <u>…</u> and ==…== ----
function parsePaired(text, kind, openAny = false) {
  const opaque = PROTECTED(text);
  const spans = [];
  if (kind === 'underline') {
    const stack = [];
    for (const m of text.matchAll(/<(\/?)u>/gi)) {
      const pos = m.index, end = pos + m[0].length;
      if (insideOpaque(opaque, pos, end)) continue;
      if (!m[1]) {
        stack.push({ pos, end });
      } else if (stack.length) {
        const o = stack.pop();
        spans.push({ kind: 'underline', openStart: o.pos, openEnd: o.end, closeStart: pos, closeEnd: end });
      }
    }
    for (const o of stack) {
      if (!openAny && o.pos !== 0) continue;
      spans.push({ kind: 'underline', openStart: o.pos, openEnd: o.end, closeStart: text.length, closeEnd: text.length, unclosed: true });
    }
  } else if (kind === 'mark') {
    let open = null;
    for (const m of text.matchAll(/==/g)) {
      const pos = m.index, end = pos + 2;
      if (insideOpaque(opaque, pos, end)) continue;
      const prev = pos > 0 ? text[pos - 1] : '', next = end < text.length ? text[end] : '';
      if (open && prev && !/\s/.test(prev)) {
        spans.push({ kind: 'mark', openStart: open.pos, openEnd: open.end, closeStart: pos, closeEnd: end });
        open = null;
      } else if (!open && next && !/\s/.test(next)) {
        open = { pos, end };
      }
    }
    if (open && (openAny || open.pos === 0)) {
      spans.push({ kind: 'mark', openStart: open.pos, openEnd: open.end, closeStart: text.length, closeEnd: text.length, unclosed: true });
    }
  }
  return spans;
}

const isStar = (kind) => kind === 'em' || kind === 'strong';
const allSpansOf = (text) => [...parseStars(text), ...parsePaired(text, 'underline'), ...parsePaired(text, 'mark')];
const sameFamily = (a, b) => a === b || (isStar(a) && isStar(b));

// Check whether every editable non-whitespace content char in [a, b] on a line has `kind`.
function lineHas(text, a, b, kind) {
  const masks = tokenMasks(text);
  [a, b] = widenWikis(masks.wikiRanges, a, b);
  const prot = charKinds(text.length, masks);
  const allSpans = allSpansOf(text);
  const delims = new Uint8Array(text.length);
  const on = new Uint8Array(text.length);
  for (const s of allSpans) {
    for (let i = s.openStart; i < s.openEnd; i++) delims[i] = 1;
    for (let i = s.closeStart; i < s.closeEnd; i++) delims[i] = 1;
    if (s.kind === kind) {
      for (let i = s.openEnd; i < s.closeStart; i++) on[i] = 1;
    }
  }
  let saw = false;
  for (let i = a; i < b; i++) {
    if (delims[i] || prot[i] || /\s/.test(text[i])) continue;
    saw = true;
    if (!on[i]) return false;
  }
  return saw;
}

// Trim leading/trailing whitespace out of every true run so spaces always stay outside delimiters.
function trimWs(plain, arr) {
  const out = Uint8Array.from(arr);
  for (let i = 0; i < plain.length;) {
    if (!out[i]) { i++; continue; }
    let j = i;
    while (j < plain.length && out[j]) j++;
    let s = i, e = j;
    while (s < e && /\s/.test(plain[s])) out[s++] = 0;
    while (e > s && /\s/.test(plain[e - 1])) out[--e] = 0;
    i = j;
  }
  return out;
}

const PUNCT = /[\p{P}\p{S}]/u;
const WORD_CHAR = /[\p{L}\p{N}\p{M}'’]/u;
const FMT_KINDS = new Set(['em', 'strong', 'both', 'u', 'mark']);

function canFlank(prev, next) {
  const ps = !prev || /\s/.test(prev), ns = !next || /\s/.test(next), pp = !ps && PUNCT.test(prev), np = !ns && PUNCT.test(next);
  return { left: !ns && (!np || ps || pp), right: !ps && (!pp || ns || np) };
}

// Verify emitted text round-trips cleanly through setting.js (matching CommonMark/Obsidian/Pandoc):
// zero leaked delimiter signs, no 4+ star or 3+ equals runs, and every editable plain char has the exact expected styles.
function verifyEmit(cand, prevCh, nextCh, plain, em, strong, u, mk) {
  const probe = prevCh + cand + nextCh;
  const off = prevCh.length, end = off + cand.length;
  const probeMasks = tokenMasks(probe);
  const probeProt = charKinds(probe.length, probeMasks);
  // Mask formatting delimiter chars inside opaque tokens (code, math, URLs, comments, links, tags)
  // so setting.js does not misread literal signs inside them while keeping exact punctuation boundaries.
  const maskChars = probe.split('');
  for (const [lo, hi] of probeMasks.hardRanges) {
    for (let i = lo; i < hi; i++) if (/[*_=~<>\\]/.test(maskChars[i])) maskChars[i] = 'x';
  }
  for (const [lo, hi] of probeMasks.bridgeRanges) {
    for (let i = lo; i < hi; i++) if (/[*_=~<>\\]/.test(maskChars[i])) maskChars[i] = 'x';
  }
  for (const [lo, hi] of probeMasks.wikiRanges) {
    for (let i = lo; i < hi; i++) if (/[*_=~<>\\]/.test(maskChars[i])) maskChars[i] = 'x';
  }
  const maskedProbe = maskChars.join('');
  if (/\*{4,}|={3,}/.test(maskedProbe.slice(off, end))) return false;
  const parts = pieces(maskedProbe, 0, [], { open: false });
  const hidden = new Uint8Array(probe.length);
  const gotEm = new Uint8Array(probe.length);
  const gotSt = new Uint8Array(probe.length);
  const gotU = new Uint8Array(probe.length);
  const gotMk = new Uint8Array(probe.length);
  for (const p of parts) {
    if (!FMT_KINDS.has(p.kind)) continue;
    for (let i = p.from; i < p.from + (p.a || 0); i++) hidden[i] = 1;
    for (let i = p.to - (p.b || 0); i < p.to; i++) hidden[i] = 1;
    const a = p.from + (p.a || 0), b = p.to - (p.b || 0);
    for (let i = a; i < b; i++) {
      if (p.kind === 'em' || p.kind === 'both') gotEm[i] = 1;
      if (p.kind === 'strong' || p.kind === 'both') gotSt[i] = 1;
      if (p.kind === 'u') gotU[i] = 1;
      if (p.kind === 'mark') gotMk[i] = 1;
    }
  }
  let pi = 0;
  for (let i = off; i < end; i++) {
    if (hidden[i]) continue;
    if (pi >= plain.length || probe[i] !== plain[pi]) return false;
    if (!probeProt[i] && !/\s/.test(plain[pi])) {
      if (gotEm[i] !== em[pi] || gotSt[i] !== strong[pi] || gotU[i] !== u[pi] || gotMk[i] !== mk[pi]) return false;
    }
    pi++;
  }
  return pi === plain.length;
}

// Emit plain text with all four formats (`*`, `**`, `<u>…</u>`, `==…==`) strictly nested and flank-safe
// for setting.js, Obsidian, and Pandoc: never crossing tags, never `****`, never leaking literal markup.
function emitAll(plain, emArr, strongArr, uArr, mkArr, emDelim = '*', prevCh = '', nextCh = '') {
  const em = trimWs(plain, emArr);
  const strong = trimWs(plain, strongArr);
  const u = trimWs(plain, uArr);
  const mk = trimWs(plain, mkArr);
  const n = plain.length;

  const runsOf = (arr) => {
    const out = [];
    for (let i = 0; i < n;) {
      if (!arr[i]) { i++; continue; }
      let j = i;
      while (j < n && arr[j]) j++;
      out.push([i, j]);
      i = j;
    }
    return out;
  };
  const emRuns = runsOf(em), stRuns = runsOf(strong), uRuns = runsOf(u), mkRuns = runsOf(mk);

  // Check em/strong nesting, avoiding `***a* b**` so Obsidian, Pandoc, CommonMark, and setting.js agree.
  const starsNest = () => {
    for (const [ea, eb] of emRuns) {
      for (const [sa, sb] of stRuns) {
        if (eb <= sa || sb <= ea) continue;
        if (ea === sa && eb === sb) continue;
        const emInSt = sa < ea && eb <= sb;
        const stInEm = ea < sa && sb <= eb;
        if (!emInSt && !stInEm) return false;
      }
    }
    return true;
  };

  // Detect colliding adjacent close+open delimiters (e.g. `*` + `*`, `==` + `==`, or splitting one word
  // into two adjacent differently-formatted markup runs like `*wa*<u>*ter*</u>`).
  const hasBoundaryCollision = (closeStrsAt, openStrsAt) => {
    for (let i = 0; i <= n; i++) {
      const cs = closeStrsAt[i], os = openStrsAt[i];
      if (!cs.length || !os.length) continue;
      const lastClose = cs.at(-1).at(-1), firstOpen = os[0][0];
      if ((lastClose === '*' && firstOpen === '*') || (lastClose === '=' && firstOpen === '=')) return true;
      if (i > 0 && i < n && WORD_CHAR.test(plain[i - 1]) && WORD_CHAR.test(plain[i])) return true;
    }
    return false;
  };

  // Try strictly nested emission with a given underline priority (default: stars > u > mark; intraword fallback: u outermost).
  const tryNested = (uPrio) => {
    if (!starsNest() || (emDelim === '_' && stRuns.length)) return null;
    const events = [];
    const stKey = new Set(stRuns.map(([a, b]) => a + ':' + b));
    const bothKey = new Set();
    if (emDelim === '*') {
      for (const [a, b] of emRuns) {
        if (stKey.has(a + ':' + b)) {
          bothKey.add(a + ':' + b);
          events.push({ a, b, len: b - a, open: '***', close: '***', prio: 4, flank: true });
        }
      }
    }
    for (const [a, b] of stRuns) if (!bothKey.has(a + ':' + b)) events.push({ a, b, len: b - a, open: '**', close: '**', prio: 3, flank: true });
    for (const [a, b] of emRuns) if (!bothKey.has(a + ':' + b)) events.push({ a, b, len: b - a, open: emDelim, close: emDelim, prio: 2, flank: true });
    for (const [a, b] of uRuns) events.push({ a, b, len: b - a, open: '<u>', close: '</u>', prio: uPrio, flank: false });
    for (const [a, b] of mkRuns) events.push({ a, b, len: b - a, open: '==', close: '==', prio: 0, flank: true });

    // Every pair of overlapping events must strictly nest (one contains the other, or identical bounds).
    for (let i = 0; i < events.length; i++) {
      const A = events[i];
      for (let j = i + 1; j < events.length; j++) {
        const B = events[j];
        if (A.b <= B.a || B.b <= A.a) continue;
        const aInB = B.a <= A.a && A.b <= B.b;
        const bInA = A.a <= B.a && B.b <= A.b;
        if (!aInB && !bInA) return null;
      }
    }

    const openAt = Array.from({ length: n + 1 }, () => []);
    const closeAt = Array.from({ length: n + 1 }, () => []);
    for (const ev of [...events].sort((x, y) => x.a - y.a || y.len - x.len || y.prio - x.prio)) openAt[ev.a].push(ev);
    for (const ev of [...events].sort((x, y) => x.b - y.b || x.len - y.len || x.prio - y.prio)) closeAt[ev.b].push(ev);

    // Verify every flank-checked delimiter (*, **, ***, _, ==) is left/right flanking in the emitted context.
    for (let i = 0; i <= n; i++) {
      const closes = closeAt[i], opens = openAt[i];
      for (let k = 0; k < closes.length; k++) {
        if (!closes[k].flank) continue;
        const before = k > 0 ? closes[k - 1].close.at(-1) : plain[i - 1];
        const after = k + 1 < closes.length ? closes[k + 1].close[0] : opens.length ? opens[0].open[0] : (i < n ? plain[i] : nextCh);
        if (!canFlank(before, after).right) return null;
      }
      for (let k = 0; k < opens.length; k++) {
        if (!opens[k].flank) continue;
        const before = k > 0 ? opens[k - 1].open.at(-1) : closes.length ? closes.at(-1).close.at(-1) : (i > 0 ? plain[i - 1] : prevCh);
        const after = k + 1 < opens.length ? opens[k + 1].open[0] : plain[i];
        if (!canFlank(before, after).left) return null;
      }
    }

    const closeStrs = closeAt.map((list) => list.map((x) => x.close));
    const openStrs = openAt.map((list) => list.map((x) => x.open));
    if (hasBoundaryCollision(closeStrs, openStrs)) return null;

    let out = '';
    const map = new Array(n);
    for (let i = 0; i < n; i++) {
      for (const c of closeStrs[i]) out += c;
      for (const o of openStrs[i]) out += o;
      map[i] = out.length;
      out += plain[i];
    }
    for (const c of closeStrs[n]) out += c;
    if (!verifyEmit(out, prevCh, nextCh, plain, em, strong, u, mk)) return null;
    return { text: out, map, clean: true };
  };

  const nested = tryNested(1) || tryNested(5);
  if (nested) return nested;

  // Fallback for crossing runs (e.g. italic on "one two" + underline on "two three"):
  // emit maximal uniform-state segments, trimming whitespace from each segment so tags never cross.
  const openAt = Array.from({ length: n + 1 }, () => []);
  const closeAt = Array.from({ length: n + 1 }, () => []);
  for (let i = 0; i < n;) {
    const e = em[i], s = strong[i], un = u[i], m = mk[i];
    if (!e && !s && !un && !m) { i++; continue; }
    let j = i;
    while (j < n && em[j] === e && strong[j] === s && u[j] === un && mk[j] === m) j++;
    let a = i, b = j;
    while (a < b && /\s/.test(plain[a])) a++;
    while (b > a && /\s/.test(plain[b - 1])) b--;
    if (a < b) {
      const before = a > 0 ? plain[a - 1] : prevCh;
      const after = b < n ? plain[b] : nextCh;
      const intraword = (before && /[\p{L}\p{N}]/u.test(before)) || (after && /[\p{L}\p{N}]/u.test(after));
      const star = e && s ? '***' : s ? '**' : e ? (intraword ? '*' : emDelim) : '';
      const opens = [], closes = [];
      // Put <u> outermost on intraword edges so inner */== sit next to >/< (punctuation) instead of letters.
      if (un && intraword) { opens.push('<u>'); closes.unshift('</u>'); }
      if (star) { opens.push(star); closes.unshift(star); }
      if (un && !intraword) { opens.push('<u>'); closes.unshift('</u>'); }
      if (m) { opens.push('=='); closes.unshift('=='); }
      openAt[a].push(...opens);
      closeAt[b].push(...closes);
    }
    i = j;
  }

  let out = '';
  const map = new Array(n);
  for (let i = 0; i < n; i++) {
    for (const c of closeAt[i]) out += c;
    for (const o of openAt[i]) out += o;
    map[i] = out.length;
    out += plain[i];
  }
  for (const c of closeAt[n]) out += c;
  const clean = !hasBoundaryCollision(closeAt, openAt) && verifyEmit(out, prevCh, nextCh, plain, em, strong, u, mk);
  return { text: out, map, clean };
}

// Expand `[a, b]` outward to whole word boundaries in `lineText`, stepping across inline format delimiters
// inside a partially formatted word (e.g. `foo*bar*baz` or `*water* flows`) without crossing protected tokens.
function widenToWords(lineText, a, b, spans) {
  const prot = charKinds(lineText.length, tokenMasks(lineText));
  const delims = new Uint8Array(lineText.length);
  for (const s of spans) {
    for (let i = s.openStart; i < s.openEnd; i++) delims[i] = 1;
    for (let i = s.closeStart; i < s.closeEnd; i++) delims[i] = 1;
  }
  let wa = a, wb = b;
  while (wa > 0) {
    let k = wa;
    while (k > 0 && delims[k - 1]) k--;
    if (k > 0 && !prot[k - 1] && WORD_CHAR.test(lineText[k - 1])) wa = k - 1;
    else break;
  }
  while (wb < lineText.length) {
    let k = wb;
    while (k < lineText.length && delims[k]) k++;
    if (k < lineText.length && !prot[k] && WORD_CHAR.test(lineText[k])) wb = k + 1;
    else break;
  }
  return [wa, wb];
}

// Reconcile protected tokens in `arr` after editing: hard-excluded syntax (code, math, URLs, link wrappers,
// images, non-<u> tags) stays unformatted; bridgeable tokens (footnotes, comments) bridge only when formatted
// prose stands on both sides without an unformatted editable char or hard barrier between them.
function reconcileProtected(plain, arr, masks, pkind, bridgeWs = true, other = null) {
  for (const [lo, hi] of masks.hardRanges) {
    for (let i = lo; i < hi; i++) arr[i] = 0;
  }
  for (const [lo, hi] of masks.bridgeRanges) {
    let leftOn = false, rightOn = false;
    for (let i = lo - 1; i >= 0; i--) {
      if (pkind[i] === 1) break;
      if (pkind[i] === 2 || /\s/.test(plain[i])) continue;
      leftOn = !!arr[i];
      break;
    }
    for (let i = hi; i < plain.length; i++) {
      if (pkind[i] === 1) break;
      if (pkind[i] === 2 || /\s/.test(plain[i])) continue;
      rightOn = !!arr[i];
      break;
    }
    const v = leftOn && rightOn ? 1 : 0;
    for (let i = lo; i < hi; i++) arr[i] = v;
  }
  if (!bridgeWs) return;
  // Bridge pure whitespace (and bridged tokens) between two active runs of the same kind so
  // re-toggling a split span (e.g. `**one** *two* **three**`) merges cleanly back to `**one *two* three**`.
  for (let i = 0; i < plain.length;) {
    if (!/\s/.test(plain[i]) || arr[i]) { i++; continue; }
    let j = i;
    while (j < plain.length && /\s/.test(plain[j]) && !arr[j]) j++;
    let li = -1, ri = -1;
    for (let k = i - 1; k >= 0; k--) {
      if (pkind[k] === 1) break;
      if (pkind[k] === 2 || /\s/.test(plain[k])) continue;
      li = k;
      break;
    }
    for (let k = j; k < plain.length; k++) {
      if (pkind[k] === 1) break;
      if (pkind[k] === 2 || /\s/.test(plain[k])) continue;
      ri = k;
      break;
    }
    if (li >= 0 && ri >= 0 && arr[li] && arr[ri] && (!other || !!other[li] !== !!other[ri])) {
      for (let k = i; k < j; k++) arr[k] = 1;
    }
    i = j;
  }
}

// Apply `kind` -> `want` (true = turn on, false = turn off) on a single line's content slice `[a, b]`
// (all coordinates relative to `lineText`, which starts at `contentOffset` past any block lead).
function rewriteLine(lineText, a, b, kind, want, widened = false) {
  const lineToks = scanTokens(lineText);
  const lineMasks = tokenMasks(lineText);
  [a, b] = widenWikis(lineMasks.wikiRanges, a, b);
  const spans = allSpansOf(lineText);
  const lineDelims = new Uint8Array(lineText.length);
  for (const s of spans) {
    for (let i = s.openStart; i < s.openEnd; i++) lineDelims[i] = 1;
    for (let i = s.closeStart; i < s.closeEnd; i++) lineDelims[i] = 1;
  }
  const linePkind = charKinds(lineText.length, lineMasks);
  const gapOnlySpaceOrBridge = (from, to) => {
    if (from >= to) return true;
    for (let i = from; i < to; i++) if (!lineDelims[i] && linePkind[i] !== 2 && !/\s/.test(lineText[i])) return false;
    return true;
  };
  // Find the minimal window [winFrom, winTo] containing [a, b], every overlapping span of ANY kind
  // (so tags never cross), every touching span of the same family (so adjacent spans merge),
  // and every overlapping inline token (so links, code, comments, footnotes are never sliced in half).
  let winFrom = a, winTo = b, grew = true;
  while (grew) {
    grew = false;
    for (const s of spans) {
      const hit = sameFamily(s.kind, kind)
        ? (s.openStart <= winTo && s.closeEnd >= winFrom)
        : (s.openStart < winTo && s.closeEnd > winFrom);
      const mergeSame = (want ? s.kind === kind : kind === 'em' && s.kind === 'strong') && (
        (s.closeEnd <= winFrom && gapOnlySpaceOrBridge(s.closeEnd, winFrom)) ||
        (s.openStart >= winTo && gapOnlySpaceOrBridge(winTo, s.openStart))
      );
      if (hit || mergeSame) {
        if (s.openStart < winFrom) { winFrom = s.openStart; grew = true; }
        if (s.closeEnd > winTo) { winTo = s.closeEnd; grew = true; }
      }
    }
    for (const tok of lineToks) {
      if (tok.kind === 'escape' || tok.kind === 'pipe') continue;
      if (tok.lo < winTo && tok.hi > winFrom) {
        if (tok.lo < winFrom) { winFrom = tok.lo; grew = true; }
        if (tok.hi > winTo) { winTo = tok.hi; grew = true; }
      }
    }
  }
  // Absorb immediately adjacent star or mark delimiters to avoid `****` or `====`.
  while (winFrom > 0 && (lineText[winFrom - 1] === '*' || lineText.slice(winFrom - 2, winFrom) === '==')) {
    const s = spans.find((x) => x.openStart < winFrom && x.closeEnd >= winFrom - 1);
    if (s) { winFrom = s.openStart; continue; }
    break;
  }
  while (winTo < lineText.length && (lineText[winTo] === '*' || lineText.slice(winTo, winTo + 2) === '==')) {
    const s = spans.find((x) => x.openStart <= winTo + 1 && x.closeEnd > winTo);
    if (s) { winTo = s.closeEnd; continue; }
    break;
  }

  const sub = lineText.slice(winFrom, winTo);
  const localSpans = spans.filter((s) => s.openStart >= winFrom && s.closeEnd <= winTo);
  const delims = new Uint8Array(sub.length);
  const emRaw = new Uint8Array(sub.length);
  const stRaw = new Uint8Array(sub.length);
  const uRaw = new Uint8Array(sub.length);
  const mkRaw = new Uint8Array(sub.length);
  let sawUnder = false, sawStar = false;

  for (const s of localSpans) {
    const os = s.openStart - winFrom, oe = s.openEnd - winFrom;
    const cs = s.closeStart - winFrom, ce = s.closeEnd - winFrom;
    for (let i = os; i < oe; i++) delims[i] = 1;
    for (let i = cs; i < ce; i++) delims[i] = 1;
    if (s.kind === 'em') {
      if (s.delim === '_') sawUnder = true; else sawStar = true;
      for (let i = oe; i < cs; i++) emRaw[i] = 1;
    } else if (s.kind === 'strong') {
      sawStar = true;
      for (let i = oe; i < cs; i++) stRaw[i] = 1;
    } else if (s.kind === 'underline') {
      for (let i = oe; i < cs; i++) uRaw[i] = 1;
    } else if (s.kind === 'mark') {
      for (let i = oe; i < cs; i++) mkRaw[i] = 1;
    }
  }

  // Extract plain characters and all four bit arrays inside the window, tracking raw -> plain mapping.
  let plain = '';
  const em = [], st = [], u = [], mk = [], rawToPlain = new Array(sub.length + 1);
  for (let i = 0; i < sub.length; i++) {
    rawToPlain[i] = plain.length;
    if (delims[i]) continue;
    em.push(emRaw[i]);
    st.push(stRaw[i]);
    u.push(uRaw[i]);
    mk.push(mkRaw[i]);
    plain += sub[i];
  }
  rawToPlain[sub.length] = plain.length;

  let pa = rawToPlain[a - winFrom], pb = rawToPlain[b - winFrom];
  while (pa < pb && /\s/.test(plain[pa])) pa++;
  while (pb > pa && /\s/.test(plain[pb - 1])) pb--;
  if (pa >= pb) return null;

  const plainMasks = tokenMasks(plain);
  const pkind = charKinds(plain.length, plainMasks);
  let hasEditable = false;
  for (let i = pa; i < pb; i++) {
    if (pkind[i] === 0 && !/\s/.test(plain[i])) { hasEditable = true; break; }
  }
  if (!hasEditable) return null;

  const target = kind === 'em' ? em : kind === 'strong' ? st : kind === 'underline' ? u : mk;
  for (let i = pa; i < pb; i++) if (pkind[i] === 0) target[i] = want ? 1 : 0;
  reconcileProtected(plain, target, plainMasks, pkind, want);
  if (kind === 'em' && !want) reconcileProtected(plain, st, plainMasks, pkind, true, em);

  // Only preserve `_` if no resulting italic run starts/ends intraword (where `_` is not valid Markdown).
  const prevCh = winFrom > 0 ? lineText[winFrom - 1] : '';
  const nextCh = winTo < lineText.length ? lineText[winTo] : '';
  const trimmedEm = trimWs(plain, em);
  let intraword = false;
  for (let i = 0; i < plain.length; i++) {
    if (!trimmedEm[i]) continue;
    const before = i > 0 ? plain[i - 1] : prevCh;
    const after = i + 1 < plain.length ? plain[i + 1] : nextCh;
    if ((i === 0 || !trimmedEm[i - 1]) && before && /[\p{L}\p{N}_]/u.test(before)) intraword = true;
    if ((i === plain.length - 1 || !trimmedEm[i + 1]) && after && /[\p{L}\p{N}_]/u.test(after)) intraword = true;
  }
  const emDelim = !want && sawUnder && !sawStar && !intraword ? '_' : '*';
  let emitted = emitAll(plain, em, st, u, mk, emDelim, prevCh, nextCh);
  if (!emitted.clean && !widened) {
    const [wa, wb] = widenToWords(lineText, a, b, spans);
    if (wa < a || wb > b) return rewriteLine(lineText, wa, wb, kind, want, true);
  }
  // If an existing partial-word format inside a widened word still collides with the requested format
  // (e.g. `*water* fl*ows*` + bold), widen that colliding partial-word format to its whole word too.
  if (!emitted.clean) {
    const arrays = [em, st, u, mk];
    for (let i = 0; i < plain.length;) {
      if (pkind[i] !== 0 || !WORD_CHAR.test(plain[i])) { i++; continue; }
      let j = i;
      while (j < plain.length && pkind[j] === 0 && WORD_CHAR.test(plain[j])) j++;
      if (j > pa && i < pb) {
        const activeCount = arrays.filter((arr) => {
          for (let k = i; k < j; k++) if (arr[k]) return true;
          return false;
        }).length;
        if (activeCount > 1) {
          for (const arr of arrays) {
            let has1 = false, has0 = false;
            for (let k = i; k < j; k++) { if (arr[k]) has1 = true; else has0 = true; }
            if (has1 && has0) for (let k = i; k < j; k++) arr[k] = 1;
          }
        }
      }
      i = j;
    }
    reconcileProtected(plain, target, plainMasks, pkind);
    emitted = emitAll(plain, em, st, u, mk, '*', prevCh, nextCh);
  }
  if (!emitted.clean) return null;

  let sa = pa, sb = pb;
  while (sa < sb && (pkind[sa] !== 0 || /\s/.test(plain[sa]))) sa++;
  while (sb > sa && (pkind[sb - 1] !== 0 || /\s/.test(plain[sb - 1]))) sb--;
  const newFrom = winFrom + emitted.map[sa];
  const newTo = winFrom + emitted.map[sb - 1] + 1;
  const mapPlain = (pi) => (pi < plain.length ? winFrom + emitted.map[pi] : winFrom + (plain.length ? emitted.map[plain.length - 1] + 1 : 0));
  return {
    from: winFrom,
    to: winTo,
    insert: emitted.text,
    selFrom: newFrom,
    selTo: newTo,
    mapCaret: (rawPos) => mapPlain(rawToPlain[Math.max(0, Math.min(sub.length, rawPos - winFrom))]),
  };
}

// ---- ended() for <u>…</u> and ==…== while typing with nothing selected ----
function endedPaired(before, after, kind) {
  const def = FORMATS.find((f) => f.kind === kind);
  const close = def.close;
  const isU = kind === 'underline';
  const afterClose = isU ? /^<\/u>/i.exec(after)?.[0] : after.startsWith('==') ? '==' : null;
  if (afterClose) {
    // Find the last unmatched opener in `before` (including an empty `==|==` just opened).
    let unclosed = parsePaired(before, kind, true).findLast((s) => s.unclosed);
    if (!unclosed && !isU && before.endsWith('==')) {
      const closed = parsePaired(before, kind, true).some((s) => !s.unclosed && s.closeEnd === before.length);
      if (!closed) unclosed = { openStart: before.length - 2, openEnd: before.length, unclosed: true };
    }
    if (unclosed) {
      const words = before.slice(unclosed.openEnd);
      const rest = /\s*$/.exec(words)[0];
      if (!words) return { back: unclosed.openEnd - unclosed.openStart, ahead: afterClose.length, insert: '', caret: -(unclosed.openEnd - unclosed.openStart) };
      if (rest.length === words.length) return { back: (unclosed.openEnd - unclosed.openStart) + rest.length, ahead: afterClose.length, insert: rest, caret: -(unclosed.openEnd - unclosed.openStart) };
      return { back: rest.length, ahead: afterClose.length, insert: close + rest, caret: close.length };
    }
  }
  // Straight after closing tag/sign: step back inside to keep writing with it.
  const closedBefore = isU ? /<\/u>$/i.exec(before)?.[0] : before.endsWith('==') ? '==' : null;
  if (closedBefore && !/^[\p{L}\p{N}]/u.test(after)) {
    const spans = parsePaired(before, kind);
    if (spans.some((s) => !s.unclosed && s.closeEnd === before.length)) {
      return { back: 0, ahead: 0, insert: '', caret: -closedBefore.length };
    }
  }
  return null;
}

// ---- collect formattable line segments for a range [from, to] ----
// Only unescaped table pipes split a line into independent cells; inline protected tokens stay
// inside their line so outer formatting spans (*, **, <u>, ==) wrapping them are never severed.
function protectedCaret(text, pos) {
  if (divider.test(text)) return true;
  for (const tok of scanTokens(text)) {
    if (tok.kind === 'escape' || tok.kind === 'pipe' || tok.kind === 'wiki') continue;
    if (tok.kind === 'wikialias' || tok.kind === 'mdlink') {
      if (pos > tok.lo && pos < tok.labelLo) return true;
      if (pos > tok.labelHi && pos < tok.hi) return true;
      continue;
    }
    if (tok.url) {
      if (pos >= tok.lo && pos <= tok.hi) return true;
      continue;
    }
    if (pos > tok.lo && pos < tok.hi) return true;
  }
  return false;
}

function hasEditableIn(text, a, b) {
  const masks = tokenMasks(text);
  [a, b] = widenWikis(masks.wikiRanges, a, b);
  const prot = charKinds(text.length, masks);
  for (let i = a; i < b; i++) if (prot[i] === 0 && !/\s/.test(text[i])) return true;
  return false;
}

function prose(out, x, base, text, a, b) {
  if (divider.test(text)) return;
  const cuts = [0];
  for (const tok of scanTokens(text)) {
    if (tok.kind === 'pipe') cuts.push(tok.lo, tok.hi);
  }
  cuts.push(text.length);
  for (let i = 0; i < cuts.length; i += 2) {
    const lo = cuts[i], hi = cuts[i + 1];
    if (hi <= lo) continue;
    let left = Math.max(lo, a), right = Math.min(hi, b);
    while (left < right && /\s/.test(text[left])) left++;
    while (right > left && /\s/.test(text[right - 1])) right--;
    if (left >= right) continue;
    const cell = text.slice(lo, hi);
    if (!hasEditableIn(cell, left - lo, right - lo)) continue;
    out.push({ x, contentFrom: base + lo, content: cell,
      a: left - lo, b: right - lo, fragment: lo !== 0 || hi !== text.length });
  }
}

function fencedLines(doc, to) {
  const skip = new Set();
  let fence = '';
  const last = doc.lineAt(to).number;
  for (let n = 1; n <= last; n++) {
    const t = doc.line(n).text;
    const run = /^\s*(`{3,}|~{3,})(.*)$/.exec(t);
    if (!fence) {
      if (!run) continue;
      if (run[1][0] === '`' && run[2].includes('`')) continue; // inline triple-backtick code span, not a fence
      skip.add(n);
      fence = run[1];
    } else {
      skip.add(n);
      if (run && run[1][0] === fence[0] && run[1].length >= fence.length && !run[2].trim()) fence = '';
    }
  }
  return skip;
}

function segments(st, from, to) {
  const skip = fencedLines(st.doc, to);
  const out = [];
  for (const x of lines(st, from, to)) {
    if (skip.has(x.line.number) || x.hidden || x.e || x.line.to < from || x.line.from > to || ['blank', 'break', 'props', 'picture'].includes(x.kind)) continue;
    const lead = LEAD[x.kind]?.exec(x.line.text)?.[0].length || 0;
    const contentFrom = x.line.from + lead;
    let a = Math.max(from, contentFrom), b = Math.min(to, x.line.to);
    const content = x.line.text.slice(lead);
    let la = a - contentFrom, lb = b - contentFrom;
    while (la < lb && /\s/.test(content[la])) la++;
    while (lb > la && /\s/.test(content[lb - 1])) lb--;
    if (la >= lb) continue;
    prose(out, x, contentFrom, content, la, lb);
  }
  return out;
}

// Normalize any cross-line spans (*a\nb*, **a\nb**, <u>a\nb</u>, ==a\nb==, or unclosed openers)
// touched by `segs` into per-line closed pairs so every line can be inspected and rewritten cleanly.
// Returns { segs: mappedSegs, extraLines: Map<lineNumber, { contentFrom, origContent, normContent }> }.
function expandCrossLine(st, segs) {
  const mapped = segs.map((s) => ({ ...s, origContent: s.content, origToNorm: (pos) => pos, normalized: false }));
  const extraLines = new Map();
  if (!segs.length) return { segs: mapped, extraLines };

  const doc = st.doc;
  const hasPipe = (s) => scanTokens(s).some((tok) => tok.kind === 'pipe');
  const okLine = (l) => !divider.test(l.text) && !hasPipe(l.text) && /\S/.test(l.text) && !/^(?:#{1,3}\s|\[\^[^\]\s]+\]:|\uE000)/.test(l.text) && !/^\s*\*\s?\*\s?\*\s*$/.test(l.text);
  const visited = new Set();

  for (let idx = 0; idx < mapped.length; idx++) {
    const seg = mapped[idx];
    const lineNo = seg.x.line.number;
    if (seg.fragment || visited.has(lineNo) || !okLine(seg.x.line)) continue;
    const qMode = seg.x.kind === 'q';
    const sameKind = (l) => okLine(l) && (qMode ? /^>\s?\S/.test(l.text) : !/^>/.test(l.text));
    let top = lineNo, bot = lineNo;
    while (top > 1 && sameKind(doc.line(top - 1))) top--;
    while (bot < doc.lines && sameKind(doc.line(bot + 1))) bot++;
    for (let n = top; n <= bot; n++) visited.add(n);
    if (bot <= top) continue;

    const para = [];
    for (let n = top; n <= bot; n++) {
      const l = doc.line(n);
      const lead = qMode ? (/^>\s?/.exec(l.text)?.[0].length || 0) : (LEAD.li.exec(l.text)?.[0].length || 0);
      para.push({ line: l, contentFrom: l.from + lead, content: l.text.slice(lead) });
    }
    const parts = across(para.map((p) => p.content));
    if (!parts) continue;

    // Group cross-line spans by their whole [from, to] identity (outermost-first).
    const groups = [];
    const byWhole = new Map();
    for (const p of parts) {
      if (!p.whole) continue;
      const key = p.whole[0] + ':' + p.whole[1] + ':' + p.kind;
      let g = byWhole.get(key);
      if (!g) { g = []; byWhole.set(key, g); groups.push(g); }
      g.push(p);
    }
    if (!groups.length) continue;

    const paraSegs = mapped.filter((s) => s.x.line.number >= top && s.x.line.number <= bot);
    const touched = new Set();
    for (let gi = 0; gi < groups.length; gi++) {
      const g = groups[gi];
      const hit = g.some((p) => paraSegs.some((s) => s.x.line.number === top + p.i && p.from <= s.b + 1 && p.to >= s.a - 1));
      if (hit) touched.add(gi);
    }
    if (!touched.size) continue;

    // Transitively include any cross-line span overlapping a touched cross-line span so tags never cross.
    let grew = true;
    while (grew) {
      grew = false;
      for (let gi = 0; gi < groups.length; gi++) {
        if (touched.has(gi)) continue;
        const overlapsTouched = groups[gi].some((p) => [...touched].some((ti) => groups[ti].some((q) => q.i === p.i && p.from <= q.to && p.to >= q.from)));
        if (overlapsTouched) { touched.add(gi); grew = true; }
      }
    }

    const lineIns = para.map(() => []);
    for (let gi = 0; gi < groups.length; gi++) {
      if (!touched.has(gi)) continue;
      const g = groups[gi];
      const first = g[0];
      const rawOpen = first.a ? para[first.i].content.slice(first.from, first.from + first.a) : '';
      const pair = first.kind === 'em' ? (rawOpen === '_' ? ['_', '_'] : ['*', '*'])
        : first.kind === 'strong' ? ['**', '**']
        : first.kind === 'both' ? ['***', '***']
        : first.kind === 'u' ? ['<u>', '</u>']
        : first.kind === 'mark' ? ['==', '==']
        : first.kind === 'strike' ? ['~~', '~~']
        : first.kind === 'sc' ? ['<span class="smallcaps">', '</span>']
        : null;
      if (!pair) continue;
      const [o, c] = pair;
      for (const p of g) {
        const r = para[p.i].content;
        let pf = p.from, pt = p.to;
        if (!p.a) while (pf < pt - p.b && /\s/.test(r[pf])) pf++;
        if (!p.b) while (pt > pf + p.a && /\s/.test(r[pt - 1])) pt--;
        if (pt <= pf + p.a + p.b) continue;
        if (!p.a) lineIns[p.i].push({ pos: pf, side: 'open', text: o });
        if (!p.b) lineIns[p.i].push({ pos: pt, side: 'close', text: c });
      }
    }

    const segByLine = new Map(paraSegs.map((s) => [s.x.line.number, s]));
    for (let i = 0; i < para.length; i++) {
      const ins = lineIns[i];
      if (!ins.length) continue;
      const orig = para[i].content;
      const byPos = new Map();
      for (const item of ins) {
        let bucket = byPos.get(item.pos);
        if (!bucket) { bucket = { opens: [], closes: [] }; byPos.set(item.pos, bucket); }
        (item.side === 'open' ? bucket.opens : bucket.closes).push(item.text);
      }
      const spots = [...byPos.keys()].sort((a, b) => a - b);
      let norm = '', last = 0;
      const chunks = [];
      for (const pos of spots) {
        norm += orig.slice(last, pos);
        const { opens, closes } = byPos.get(pos);
        // Inner closes first (reverse of outermost-first), then outer opens first.
        const added = closes.toReversed().join('') + opens.join('');
        chunks.push({ pos, len: added.length });
        norm += added;
        last = pos;
      }
      norm += orig.slice(last);
      const origToNorm = (pos, bias = 0) => {
        let shift = 0;
        for (const ch of chunks) {
          if (ch.pos < pos || (ch.pos === pos && bias > 0)) shift += ch.len;
        }
        return pos + shift;
      };

      const targetSeg = segByLine.get(top + i);
      if (targetSeg) {
        targetSeg.content = norm;
        targetSeg.a = origToNorm(targetSeg.a, 1);
        targetSeg.b = origToNorm(targetSeg.b, -1);
        targetSeg.origToNorm = origToNorm;
        targetSeg.normalized = true;
      } else {
        extraLines.set(top + i, { contentFrom: para[i].contentFrom, origContent: orig, normContent: norm });
      }
    }
  }
  return { segs: mapped, extraLines };
}

/** Which formats are currently active across the whole selection. */
export function activeFormats(st) {
  const { from, to } = st.selection.main;
  const out = { em: false, strong: false, underline: false, mark: false };
  if (from === to) return out;
  const rawSegs = segments(st, from, to);
  if (!rawSegs.length) return out;
  const { segs } = expandCrossLine(st, rawSegs);
  for (const { kind } of FORMATS) {
    out[kind] = segs.every((s) => lineHas(s.content, s.a, s.b, kind));
  }
  return out;
}

/** Toggles a format ('em' | 'strong' | 'underline' | 'mark') on the selection or the word at the caret. */
export function toggleFormat(kind) {
  const def = FORMATS.find((f) => f.kind === kind);
  return ({ state: st, dispatch }) => {
    const main = st.selection.main;
    let { from, to } = main;
    const wasEmpty = from === to;
    const origCaret = from;

    if (wasEmpty) {
      const all = lines(st, from, from), here = all.at(-1);
      if (protectedCaret(here.line.text, from - here.line.from) || fencedLines(st.doc, from).has(here.line.number)) return true;
      const lead = LEAD[here.kind]?.exec(here.line.text)?.[0].length || 0;
      const inBody = !here.e && !here.hidden && !['break', 'props', 'picture'].includes(here.kind) && from >= here.line.from + lead;
      if (inBody) {
        const l = here.line;
        const before = l.text.slice(lead, from - l.from), after = l.text.slice(from - l.from);
        const e = isStar(kind)
          ? ended(l.text.slice(0, from - l.from), after, kind === 'strong' ? 2 : 1)
          : endedPaired(before, after, kind);
        if (e) {
          const changed = e.back > 0 || (e.ahead > 0 && e.insert !== after.slice(0, e.ahead));
          const changes = { from: from - e.back, to: from + e.ahead, insert: e.insert };
          dispatch(st.update({
            ...(changed ? { changes } : {}),
            selection: { anchor: from + e.caret },
            scrollIntoView: true,
            userEvent: changed ? 'input.format' : 'select',
          }));
          return true;
        }
      }
      const w = st.wordAt(from);
      if (w && inBody && w.from >= here.line.from + lead) {
        ({ from, to } = w);
      } else {
        if (!inBody) return true;
        dispatch(st.update({
          changes: { from, insert: def.open + def.close },
          selection: { anchor: from + def.open.length },
          scrollIntoView: true,
          userEvent: 'input.format',
        }));
        return true;
      }
    }

    const rawSegs = segments(st, from, to);
    if (!rawSegs.length) return true;

    const { segs, extraLines } = expandCrossLine(st, rawSegs);
    const allOn = segs.every((s) => lineHas(s.content, s.a, s.b, kind));
    const want = !allOn;

    // Collect every line touched (both selected segments and companion lines normalized from a cross-line span)
    // in document order so edits are disjoint and selection offsets stay exact.
    const entries = [];
    for (const [lineNo, extra] of extraLines) {
      entries.push({ lineNo, extra });
    }
    for (const s of segs) {
      entries.push({ lineNo: s.x.line.number, s, res: rewriteLine(s.content, s.a, s.b, kind, want) });
    }
    entries.sort((a, b) => a.lineNo - b.lineNo);

    const specs = [];
    let delta = 0, firstSel = null, lastSel = null, caretSel = null;

    for (const entry of entries) {
      if (entry.extra) {
        const { contentFrom, origContent, normContent } = entry.extra;
        if (normContent !== origContent) {
          specs.push({ from: contentFrom, to: contentFrom + origContent.length, insert: normContent });
          delta += normContent.length - origContent.length;
        }
        continue;
      }
      const { s, res } = entry;
      const base = s.contentFrom + delta;
      if (s.normalized) {
        const finalContent = res
          ? s.content.slice(0, res.from) + res.insert + s.content.slice(res.to)
          : s.content;
        if (wasEmpty) {
          const normCaret = s.origToNorm(origCaret - s.contentFrom, 1);
          caretSel = base + (res ? res.mapCaret(normCaret) : normCaret);
        } else {
          if (firstSel === null) firstSel = base + (res ? res.selFrom : s.a);
          lastSel = base + (res ? res.selTo : s.b);
        }
        if (finalContent !== s.origContent) {
          specs.push({ from: s.contentFrom, to: s.contentFrom + s.origContent.length, insert: finalContent });
          delta += finalContent.length - s.origContent.length;
        }
      } else if (res) {
        const changed = res.insert !== s.content.slice(res.from, res.to);
        if (wasEmpty) {
          caretSel = base + res.mapCaret(origCaret - s.contentFrom);
        } else {
          if (firstSel === null) firstSel = base + res.selFrom;
          lastSel = base + res.selTo;
        }
        if (changed) {
          specs.push({ from: s.contentFrom + res.from, to: s.contentFrom + res.to, insert: res.insert });
          delta += res.insert.length - (res.to - res.from);
        }
      }
    }
    if (!specs.length) return true;

    const selection = wasEmpty
      ? EditorSelection.cursor(caretSel)
      : EditorSelection.range(main.anchor <= main.head ? firstSel : lastSel, main.anchor <= main.head ? lastSel : firstSel);

    dispatch(st.update({ changes: specs, selection, userEvent: 'input.format' }));
    return true;
  };
}
