// Formatting words in the Studio: italic (*), bold (**), underline (<u>…</u>), mark (==…==).
// Operates directly on the document's signs, keeping spaces outside, merging overlaps,
// splitting longer spans cleanly, using or removing unclosed openers, and preserving undo as one step.
import { ended } from '../js/mind/markdown.js';
import { EditorSelection } from '../vendor/codemirror/state.js';
import { across, LEAD, lines } from './setting.js';

export const FORMATS = [
  { kind: 'em', label: 'Italic', glyph: 'I', key: 'Ctrl I', open: '*', close: '*' },
  { kind: 'strong', label: 'Bold', glyph: 'B', key: 'Ctrl B', open: '**', close: '**' },
  { kind: 'underline', label: 'Underline', glyph: 'U', key: 'Ctrl U', open: '<u>', close: '</u>' },
  { kind: 'mark', label: 'Mark', glyph: 'M', key: 'Ctrl Shift H', open: '==', close: '==' },
];

// Regions whose characters are opaque to inline formatting (escaped signs, comments, footnote refs, code, link URLs).
const OPAQUE = /\\.|<!--[\s\S]*?-->|\[\^[^\]\s]+\]|`+[^`\n]+`+|\]\((?:[^()\s]|\([^()\s]*\))+\)/g;
const PROTECTED = (text) => {
  const ranges = [];
  for (const m of text.matchAll(OPAQUE)) ranges.push([m.index, m.index + m[0].length]);
  return ranges;
};
const insideOpaque = (ranges, pos, end = pos + 1) => ranges.some(([a, b]) => pos < b && end > a);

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
  // Unclosed openers still on the stack cover through the end of the line.
  for (const o of stack) {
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
function parsePaired(text, kind) {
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
    if (open) {
      spans.push({ kind: 'mark', openStart: open.pos, openEnd: open.end, closeStart: text.length, closeEnd: text.length, unclosed: true });
    }
  }
  return spans;
}

const isStar = (kind) => kind === 'em' || kind === 'strong';
const spansFor = (text, kind) => (isStar(kind) ? parseStars(text) : parsePaired(text, kind));

// Check whether every non-whitespace content char in [a, b] on a line has `kind`.
function lineHas(text, a, b, kind) {
  const spans = spansFor(text, kind);
  const delims = new Uint8Array(text.length);
  const on = new Uint8Array(text.length);
  for (const s of spans) {
    for (let i = s.openStart; i < s.openEnd; i++) delims[i] = 1;
    for (let i = s.closeStart; i < s.closeEnd; i++) delims[i] = 1;
    if (s.kind === kind) {
      for (let i = s.openEnd; i < s.closeStart; i++) on[i] = 1;
    }
  }
  let saw = false;
  for (let i = a; i < b; i++) {
    if (delims[i] || /\s/.test(text[i])) continue;
    saw = true;
    if (!on[i]) return false;
  }
  return saw;
}

// Trim leading/trailing whitespace out of every true run, drop runs containing only foreign signs,
// and push unmatched edge foreign signs outside the run so tags never cross (e.g. `<u>Hello *</u>world*`).
const ONLY_SIGNS = /^(?:\s|\*{1,3}|<\/?u>|==)*$/i;
function trimRuns(plain, arr) {
  const out = Uint8Array.from(arr);
  let i = 0;
  while (i < plain.length) {
    if (!out[i]) { i++; continue; }
    let j = i;
    while (j < plain.length && out[j]) j++;
    let s = i, e = j;
    while (s < e && /\s/.test(plain[s])) out[s++] = 0;
    while (e > s && /\s/.test(plain[e - 1])) out[--e] = 0;
    if (s < e && ONLY_SIGNS.test(plain.slice(s, e))) {
      while (s < e) out[s++] = 0;
    } else if (s < e) {
      // Push any unmatched leading closer (e.g. `</u>`, `*`, `==`) or trailing opener (e.g. `<u>`, `*`, `==`) out of the run.
      for (let moved = true; moved && s < e;) {
        moved = false;
        const slice = plain.slice(s, e);
        const leadClose = /^(?:<\/u>|==|\*{1,3})/i.exec(slice)?.[0];
        if (leadClose && (leadClose.toLowerCase() === '</u>' ? !/<u>/i.test(slice) : (slice.split(leadClose).length - 1) % 2 === 1)) {
          for (let k = 0; k < leadClose.length; k++) out[s++] = 0;
          while (s < e && /\s/.test(plain[s])) out[s++] = 0;
          moved = true;
        }
        const slice2 = plain.slice(s, e);
        const trailOpen = /(?:<u>|==|\*{1,3})$/i.exec(slice2)?.[0];
        if (trailOpen && (trailOpen.toLowerCase() === '<u>' ? !/<\/u>/i.test(slice2) : (slice2.split(trailOpen).length - 1) % 2 === 1)) {
          for (let k = 0; k < trailOpen.length; k++) out[--e] = 0;
          while (e > s && /\s/.test(plain[e - 1])) out[--e] = 0;
          moved = true;
        }
      }
      if (s < e && ONLY_SIGNS.test(plain.slice(s, e))) while (s < e) out[s++] = 0;
    }
    i = j;
  }
  return out;
}

// Emit plain text with * and ** (and *** when bounds match, never ****, and never ***a* b**).
function emitStars(plain, emArr, strongArr, emDelim = '*') {
  const em = trimRuns(plain, emArr);
  const strong = trimRuns(plain, strongArr);
  const n = plain.length;
  const openAt = Array.from({ length: n + 1 }, () => []);
  const closeAt = Array.from({ length: n + 1 }, () => []);

  // Build maximal runs of em and strong.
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
  const emRuns = runsOf(em), stRuns = runsOf(strong);

  // Check if emRuns and stRuns strictly nest (no crossing AND no shared-start with different-end,
  // because setting.js cannot parse `***a* b**` whereas `***a*** **b**` and `**a *b***` work cleanly).
  const canNest = () => {
    for (const [ea, eb] of emRuns) {
      for (const [sa, sb] of stRuns) {
        if (eb <= sa || sb <= ea) continue;
        if (ea === sa && eb === sb) continue;
        // Strictly inside (or ending at the same point while starting later): valid in both CommonMark and setting.js.
        const emInSt = sa < ea && eb <= sb;
        const stInEm = ea < sa && sb <= eb;
        if (!emInSt && !stInEm) return false;
      }
    }
    return true;
  };

  if (canNest() && emDelim === '*') {
    // Emit nested runs: outer opens first and closes last.
    const events = [];
    for (const [a, b] of stRuns) events.push({ a, b, len: b - a, sign: '**', prio: 2 });
    for (const [a, b] of emRuns) events.push({ a, b, len: b - a, sign: '*', prio: 1 });
    // Opening: longer (outer) first; closing: shorter (inner) first.
    for (const ev of [...events].sort((x, y) => x.a - y.a || y.len - x.len || y.prio - x.prio)) {
      openAt[ev.a].push(ev.sign);
    }
    for (const ev of [...events].sort((x, y) => x.b - y.b || x.len - y.len || x.prio - y.prio)) {
      closeAt[ev.b].push(ev.sign);
    }
  } else if (emDelim === '_' && !stRuns.length) {
    for (const [a, b] of emRuns) {
      openAt[a].push('_');
      closeAt[b].push('_');
    }
  } else {
    // Emit by uniform (em, strong) state segments, trimming whitespace from each segment so
    // adjacent segments with a space between them become e.g. `***one*** **two**` or `*one* ***two*** **three**`.
    let i = 0;
    while (i < n) {
      const e = em[i], s = strong[i];
      if (!e && !s) { i++; continue; }
      let j = i;
      while (j < n && em[j] === e && strong[j] === s) j++;
      let a = i, b = j;
      while (a < b && /\s/.test(plain[a])) a++;
      while (b > a && /\s/.test(plain[b - 1])) b--;
      if (a < b) {
        const sign = e && s ? '***' : s ? '**' : emDelim;
        openAt[a].push(sign);
        closeAt[b].push(sign);
      }
      i = j;
    }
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
  return { text: out, map };
}

// Emit plain text with a single paired tag (`<u>` / `</u>` or `==` / `==`).
function emitPaired(plain, onArr, open, close) {
  const on = trimRuns(plain, onArr);
  const n = plain.length;
  let out = '';
  const map = new Array(n);
  let active = false;
  for (let i = 0; i < n; i++) {
    if (on[i] && !active) { out += open; active = true; }
    else if (!on[i] && active) { out += close; active = false; }
    map[i] = out.length;
    out += plain[i];
  }
  if (active) out += close;
  return { text: out, map };
}

// Apply `kind` -> `want` (true = turn on, false = turn off) on a single line's content slice `[a, b]`
// (all coordinates relative to `lineText`, which starts at `contentOffset` past any block lead).
function rewriteLine(lineText, a, b, kind, want) {
  const spans = spansFor(lineText, kind);
  // Find the minimal window [winFrom, winTo] containing [a, b] and every overlapping or touching span.
  let winFrom = a, winTo = b, grew = true;
  while (grew) {
    grew = false;
    for (const s of spans) {
      if (s.openStart <= winTo && s.closeEnd >= winFrom) {
        if (s.openStart < winFrom) { winFrom = s.openStart; grew = true; }
        if (s.closeEnd > winTo) { winTo = s.closeEnd; grew = true; }
      }
    }
  }
  // If turning ON stars, also absorb any immediately adjacent star delimiter to avoid `****`.
  if (isStar(kind)) {
    while (winFrom > 0 && lineText[winFrom - 1] === '*') {
      const s = spans.find((x) => x.openStart < winFrom && x.closeEnd >= winFrom - 1);
      if (s) { winFrom = s.openStart; continue; }
      break;
    }
    while (winTo < lineText.length && lineText[winTo] === '*') {
      const s = spans.find((x) => x.openStart <= winTo + 1 && x.closeEnd > winTo);
      if (s) { winTo = s.closeEnd; continue; }
      break;
    }
  }

  const sub = lineText.slice(winFrom, winTo);
  const localSpans = spans.filter((s) => s.openStart >= winFrom && s.closeEnd <= winTo);
  const delims = new Uint8Array(sub.length);
  const emRaw = new Uint8Array(sub.length);
  const stRaw = new Uint8Array(sub.length);
  const pairRaw = new Uint8Array(sub.length);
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
    } else {
      for (let i = oe; i < cs; i++) pairRaw[i] = 1;
    }
  }

  // Extract plain characters and bit arrays inside the window, tracking raw -> plain mapping.
  let plain = '';
  const em = [], st = [], pair = [], rawToPlain = new Array(sub.length + 1);
  for (let i = 0; i < sub.length; i++) {
    rawToPlain[i] = plain.length;
    if (delims[i]) continue;
    em.push(emRaw[i]);
    st.push(stRaw[i]);
    pair.push(pairRaw[i]);
    plain += sub[i];
  }
  rawToPlain[sub.length] = plain.length;

  let pa = rawToPlain[a - winFrom], pb = rawToPlain[b - winFrom];
  while (pa < pb && /\s/.test(plain[pa])) pa++;
  while (pb > pa && /\s/.test(plain[pb - 1])) pb--;
  if (pa >= pb) return null;

  const target = kind === 'em' ? em : kind === 'strong' ? st : pair;
  for (let i = pa; i < pb; i++) target[i] = want ? 1 : 0;

  let emitted;
  if (isStar(kind)) {
    // Only preserve `_` if no resulting italic run starts/ends intraword (where `_` is not valid Markdown).
    const trimmedEm = trimRuns(plain, em);
    let intraword = false;
    for (let i = 0; i < plain.length; i++) {
      if (!trimmedEm[i]) continue;
      if ((i === 0 || !trimmedEm[i - 1]) && i > 0 && /[\p{L}\p{N}_]/u.test(plain[i - 1])) intraword = true;
      if ((i === plain.length - 1 || !trimmedEm[i + 1]) && i + 1 < plain.length && /[\p{L}\p{N}_]/u.test(plain[i + 1])) intraword = true;
    }
    const emDelim = !want && sawUnder && !sawStar && !intraword ? '_' : '*';
    emitted = emitStars(plain, em, st, emDelim);
  } else {
    const def = FORMATS.find((f) => f.kind === kind);
    emitted = emitPaired(plain, pair, def.open, def.close);
  }

  const newFrom = winFrom + emitted.map[pa];
  const newTo = winFrom + emitted.map[pb - 1] + 1;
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
    let unclosed = parsePaired(before, kind).findLast((s) => s.unclosed);
    if (!unclosed && !isU && before.endsWith('==')) {
      const closed = parsePaired(before, kind).some((s) => !s.unclosed && s.closeEnd === before.length);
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
function segments(st, from, to) {
  const out = [];
  for (const x of lines(st, from, to)) {
    if (x.hidden || x.e || x.line.to < from || x.line.from > to || ['blank', 'break', 'props', 'picture'].includes(x.kind)) continue;
    const lead = LEAD[x.kind]?.exec(x.line.text)?.[0].length || 0;
    const contentFrom = x.line.from + lead;
    let a = Math.max(from, contentFrom), b = Math.min(to, x.line.to);
    const content = x.line.text.slice(lead);
    let la = a - contentFrom, lb = b - contentFrom;
    while (la < lb && /\s/.test(content[la])) la++;
    while (lb > la && /\s/.test(content[lb - 1])) lb--;
    if (la >= lb) continue;
    out.push({ x, contentFrom, content, a: la, b: lb });
  }
  return out;
}

// Detect cross-line emphasis (*a\nb*) that encloses the selection inside a soft-broken paragraph.
function crossLineHit(st, segs, kind) {
  if (!isStar(kind) || !segs.length) return null;
  // Walk up and down from segs to gather the full contiguous soft-broken paragraph (p/line/q/li).
  const firstNo = segs[0].x.line.number, lastNo = segs.at(-1).x.line.number;
  for (let i = 1; i < segs.length; i++) {
    if (segs[i].x.line.number !== segs[i - 1].x.line.number + 1) return null;
  }
  const doc = st.doc;
  const okLine = (l) => /\S/.test(l.text) && !/^(?:#{1,3}\s|\[\^[^\]\s]+\]:|\uE000)/.test(l.text) && !/^\s*\*\s?\*\s?\*\s*$/.test(l.text);
  const qMode = segs[0].x.kind === 'q';
  const sameKind = (l) => okLine(l) && (qMode ? /^>\s?\S/.test(l.text) : !/^>/.test(l.text));
  let top = firstNo, bot = lastNo;
  while (top > 1 && sameKind(doc.line(top - 1))) top--;
  while (bot < doc.lines && sameKind(doc.line(bot + 1))) bot++;
  if (bot <= top) return null;

  const para = [];
  for (let n = top; n <= bot; n++) {
    const l = doc.line(n);
    const lead = qMode ? (/^>\s?/.exec(l.text)?.[0].length || 0) : (LEAD.li.exec(l.text)?.[0].length || 0);
    para.push({ line: l, contentFrom: l.from + lead, content: l.text.slice(lead) });
  }
  const parts = across(para.map((p) => p.content));
  if (!parts) return null;
  // Check whether every selected segment lies inside the same cross-line span of `kind`.
  const segStartIdx = firstNo - top;
  const firstHit = parts.find((p) => p.whole && p.i === segStartIdx && (p.kind === kind || p.kind === 'both') && p.from <= segs[0].a && p.to >= segs[0].b);
  if (!firstHit) return null;
  const involved = parts.filter((p) => p.whole && p.whole[0] === firstHit.whole[0] && p.whole[1] === firstHit.whole[1]);
  for (let k = 0; k < segs.length; k++) {
    const p = involved.find((x) => x.i === segStartIdx + k);
    if (!p || segs[k].a < p.from || segs[k].b > p.to) return null;
  }
  return { para, involved, segStartIdx, n: kind === 'strong' ? 2 : 1 };
}

/** Which formats are currently active across the whole selection. */
export function activeFormats(st) {
  const { from, to } = st.selection.main;
  const out = { em: false, strong: false, underline: false, mark: false };
  if (from === to) return out;
  const segs = segments(st, from, to);
  if (!segs.length) return out;
  for (const { kind } of FORMATS) {
    if (crossLineHit(st, segs, kind)) { out[kind] = true; continue; }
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

    const segs = segments(st, from, to);
    if (!segs.length) return true;

    // Unwrapping or splitting an existing multi-line *a\nb* emphasis span.
    const cross = crossLineHit(st, segs, kind);
    if (cross) {
      const { para, involved, segStartIdx, n } = cross;
      const sign = '*'.repeat(n);
      const firstPart = involved[0], lastPart = involved.at(-1);
      const specs = [];
      // Remove outer opening and closing stars of the cross-line span, and close/reopen any kept prefix/suffix per line.
      const selMap = new Map(segs.map((s, k) => [segStartIdx + k, s]));
      for (const p of involved) {
        const row = para[p.i];
        const s = selMap.get(p.i);
        const start = p.from + (p === firstPart ? p.a : 0);
        const end = p.to - (p === lastPart ? p.b : 0);
        if (!s) {
          // Entire line stays formatted: ensure it has its own closed pair.
          let a = start, b = end;
          while (a < b && /\s/.test(row.content[a])) a++;
          while (b > a && /\s/.test(row.content[b - 1])) b--;
          if (a < b) {
            if (!p.a) specs.push({ from: row.contentFrom + a, insert: sign });
            if (!p.b) specs.push({ from: row.contentFrom + b, insert: sign });
          } else {
            if (p.a) specs.push({ from: row.contentFrom + p.from, to: row.contentFrom + p.from + n, insert: '' });
            if (p.b) specs.push({ from: row.contentFrom + p.to - n, to: row.contentFrom + p.to, insert: '' });
          }
          continue;
        }
        // Selected line: remove its outer delimiter(s) and wrap any unselected prefix/suffix on this line.
        let preA = start, preB = Math.max(start, s.a);
        while (preA < preB && /\s/.test(row.content[preA])) preA++;
        while (preB > preA && /\s/.test(row.content[preB - 1])) preB--;
        let sufA = Math.min(end, s.b), sufB = end;
        while (sufA < sufB && /\s/.test(row.content[sufA])) sufA++;
        while (sufB > sufA && /\s/.test(row.content[sufB - 1])) sufB--;
        if (preA < preB) {
          if (!p.a) specs.push({ from: row.contentFrom + preA, insert: sign });
          specs.push({ from: row.contentFrom + preB, insert: sign });
        } else if (p.a) {
          specs.push({ from: row.contentFrom + p.from, to: row.contentFrom + p.from + n, insert: '' });
        }
        if (sufA < sufB) {
          specs.push({ from: row.contentFrom + sufA, insert: sign });
          if (!p.b) specs.push({ from: row.contentFrom + sufB, insert: sign });
        } else if (p.b) {
          specs.push({ from: row.contentFrom + p.to - n, to: row.contentFrom + p.to, insert: '' });
        }
      }
      specs.sort((x, y) => x.from - y.from);
      const tr = st.update({ changes: specs });
      dispatch(st.update({
        changes: specs,
        selection: wasEmpty ? { anchor: tr.changes.mapPos(origCaret, 1) } : st.selection.map(tr.changes),
        userEvent: 'input.format',
      }));
      return true;
    }

    const allOn = segs.every((s) => lineHas(s.content, s.a, s.b, kind));
    const want = !allOn;
    const specs = [];
    const results = [];

    for (const s of segs) {
      const res = rewriteLine(s.content, s.a, s.b, kind, want);
      if (!res) continue;
      if (res.insert !== s.content.slice(res.from, res.to)) {
        specs.push({ from: s.contentFrom + res.from, to: s.contentFrom + res.to, insert: res.insert });
      }
      results.push({ s, res });
    }
    if (!specs.length) return true;

    // Compute exact mapped selection after all edits (tracking cumulative offset delta).
    let delta = 0, firstSel = null, lastSel = null, caretSel = null;
    for (const { s, res } of results) {
      const oldLen = res.to - res.from;
      const newLen = res.insert.length;
      const changed = res.insert !== s.content.slice(res.from, res.to);
      const base = s.contentFrom + delta;
      if (wasEmpty) {
        caretSel = base + res.mapCaret(origCaret - s.contentFrom);
      } else {
        if (firstSel === null) firstSel = base + res.selFrom;
        lastSel = base + res.selTo;
      }
      if (changed) delta += newLen - oldLen;
    }

    const selection = wasEmpty
      ? EditorSelection.cursor(caretSel)
      : EditorSelection.range(main.anchor <= main.head ? firstSel : lastSel, main.anchor <= main.head ? lastSel : firstSel);

    dispatch(st.update({ changes: specs, selection, userEvent: 'input.format' }));
    return true;
  };
}
