// How the words of a manuscript look while they are written: set as they will print. Paragraphs are parted by an empty
// line in the text and by an indent on the page; the signs behind italics and the rest show only where the caret is. So do
// the brackets of a link, the sign of a callout and the properties above a chapter. Only the drawing: the text stays.
import { signedNote } from './word-note.js';
import { Facet, RangeSet, RangeSetBuilder, RangeValue, StateEffect, Transaction } from '../vendor/codemirror/state.js';
import { Decoration, EditorView, keymap, ViewPlugin, WidgetType } from '../vendor/codemirror/view.js';
import { capitals, directionOf, EAST, fitOf, languageOf } from '../js/script.js';
import { again, places, indexAt, onset, propsEnd, section } from './text.js';
import { captioned, pictureIn } from './picture.js';

// ---- what each line is ----
export const DEF = /^\[\^([^\]\s]+)\]:(\s|$)/, LI = /^\s*(?:([-*+])|(\d{1,9})[.)])\s+/;
// As print reads them: a number inside a paragraph begins no list unless it is 1, a row of dashes is a break, and only under another item may one stand further in.
export const item = (t, goesOn, within) => { const m = LI.exec(t); return !!m && (!!m[1] || !goesOn || m[2] === '1') && (within || !/^\s{4}/.test(t)) && !/^\s*(?:[-*]\s*){3,}$/.test(t); };
export const UNDER = /^(?: {2,4}|\t)\S/;                  // a line that goes on with the item above it
// Lines from one position to another, each with its kind. Hidden lines are the empty ones between paragraphs and the
// words of footnotes, which stand in the margin. An empty one shows while the caret stands in it (own): you have just
// broken it off, and your next letter makes it a line like any other.
//   picture (its caption stands in the line)
//   part  opening  p (a paragraph)  line (goes on after a single break)  h  q  li  break  blank (an empty paragraph)  gap  def
//   again (the name of the chapter once more, as a heading)
export function lines(state, from, to, own = state.selection.main.empty ? state.selection.main.head : -1) {
  const doc = state.doc, at = state.field(places), out = [], isOpening = (l) => { const e = at[indexAt(state, l.from)]; return e && e.pos === l.from ? e : null; };
  const twice = (l) => again(state, section(state, indexAt(state, l.from)))?.from ?? -1; let line = doc.lineAt(from), named = twice(line), under = -1, full = false, most = 60;   // back to where a paragraph begins, for what a line is hangs on those above it
  while (line.number > 1 && !isOpening(line)) { const above = doc.line(line.number - 1); if (full && line.from !== named && (--most < 0 || !(above.text.trim() || /^\s/.test(line.text)))) break; line = above; full = !!line.text.trim() && !DEF.test(line.text); }
  let run = 0, prev = null;                          // empty lines since the last full one; the last line that shows
  const propsAt = (pos) => propsEnd(state, section(state, indexAt(state, pos))); let props = propsAt(line.from);
  const more = (n) => { for (let l; n <= doc.lines && !isOpening(l = doc.line(n)); n++) if (l.text.trim() && !DEF.test(l.text)) return true; return false; };   // words after this, in the same chapter
  // What comes after the properties: '' for words, 'empty' lines, 'notes' that stand in the margin, or 'none' at all.
  let after = ''; const rest = (n) => { let found = 'none'; for (let l; n <= doc.lines && !isOpening(l = doc.line(n)); n++) if (DEF.test(l.text)) return more(n) ? '' : 'notes'; else if (l.text.trim()) return ''; else found = 'empty'; return found; };
  for (;; line = doc.line(line.number + 1)) {
    const e = isOpening(line), t = line.text; let kind, hidden = false, extra = {};
    if (e) { kind = e.kind === 'part' ? 'part' : 'opening'; extra = { e }; run = 0; named = twice(line); props = propsAt(line.from); after = ''; }
    else if (props && line.from <= props) { kind = 'props'; run = 0; after = line.to === props ? rest(line.number + 1) : ''; if (after === 'none' || after === 'notes') extra = { lone: true }; }   // lone: no line for words comes after it, so they begin at its end
    else if (after === 'empty' && !(own >= line.from && own <= line.to)) { const last = line.number === doc.lines || isOpening(doc.line(line.number + 1)); kind = last ? 'blank' : 'gap'; hidden = !last; run = 0; }   // of the empty lines below them one is there to write in
    else if (line.from === named && !(own >= line.from && own <= line.to)) { kind = 'again'; hidden = true; run = 0; under = onset(state, section(state, indexAt(state, line.from))); }
    else if (line.from < under && !t.trim()) { kind = 'gap'; hidden = true; }   // the empty lines after it, however many: nothing is written there
    else if (line.from === under && !t.trim()) { kind = 'blank'; run = 0; }   // but here, when the chapter has no words
    else if (!t.trim() && prev?.e && line.from < named && !state.doc.sliceString(line.to, named).trim() && !(own >= named && own <= doc.lineAt(named).to) && !(own >= line.from && own <= line.to)) { kind = 'gap'; hidden = true; }   // nor above it, when nothing else is there; but where you have just taken something away you may put something else
    else if (!t.trim()) {
      const near = prev?.line.number === line.number - 1, begins = run === 0 && (prev?.kind === 'opening' || prev?.kind === 'part') && (near || (!DEF.test(doc.line(line.number - 1).text) && !more(line.number + 1))); run++;
      hidden = run % 2 === 1 && !begins; kind = hidden ? 'gap' : 'blank'; if (begins) run = 0;
      if (hidden && own >= line.from && own <= line.to) { hidden = false; kind = near && !['opening', 'part', 'h', 'break', 'picture', 'props'].includes(prev.kind) ? 'line' : 'p'; run = 0; }
    }
    else if (DEF.test(t)) { kind = 'def'; hidden = true; run = 0; }
    else {
      const close = prev && line.number - prev.line.number === 1 && !['opening', 'part', 'h', 'break', 'picture', 'props'].includes(prev.kind), p = pictureIn(t); run = 0;
      if (p) extra = { p };
      kind = p ? 'picture' : /^#{1,3}\s/.test(t) ? 'h' : /^\s*(\*\s?\*\s?\*|#)\s*$/.test(t) ? 'break' : /^>\s?/.test(t) ? 'q' : item(t, close && !prev.li, prev?.li) ? 'li' : close && (!prev.li || UNDER.test(t)) ? 'line' : 'p';
      if (kind === 'li' || (kind === 'line' && prev.li)) extra.li = true;
    }
    const it = { line, kind, hidden, prev: prev?.li ? 'li' : prev?.kind || null, ...extra }; if (!hidden) prev = it; out.push(it);
    if (line.to >= to || line.number === doc.lines) return out;
  }
}

// ---- which way each runs ----
// A paragraph runs the way of its first letter, and the lines after a single break run with it. One without letters
// (empty, or a number) runs as the one before it; the first of all as the first that has letters.
const joins = (x) => x.kind === 'line' || (x.kind === 'q' && x.prev === 'q');
const FAR = 400;                                    // how many lines are looked through, up or down
function begins(state, line) {
  const doc = state.doc; let found = null, n = line.number - 1;
  for (const least = Math.max(1, n - FAR); n >= least; n--) { const t = doc.line(n).text; if (!t.trim()) { if (found) return found; } else if (!DEF.test(t)) found = directionOf(t) || found; }
  if (found) return found;
  for (n = line.number; n <= Math.min(doc.lines, line.number + FAR); n++) { const t = doc.line(n).text; found = DEF.test(t) ? null : directionOf(t); if (found) return found; }
  return 'ltr';
}
// Characters alone could be Chinese or Japanese: they are of the language of what stands above them, or else below.
function around(state, line) {
  const doc = state.doc, tell = (n) => { const lang = languageOf(doc.line(n).text); return EAST.test(lang) ? lang : null; }; let found = null;
  for (let n = line.number - 1; !found && n >= Math.max(1, line.number - FAR); n--) found = tell(n);
  for (let n = line.number + 1; !found && n <= Math.min(doc.lines, line.number + FAR); n++) found = tell(n);
  return found || 'zh';
}
// all: what lines() gave. Fills in x.dir and x.lang for each that shows.
export function directions(state, all) {
  if (!all.length) return all; const first = all[0].line, over = first.number > 1 && state.doc.line(first.number - 1); let was = begins(state, first);
  const whole = !!over && !all[0].e && !!over.text.trim() && !DEF.test(over.text) && !state.field(places).some((e) => e.pos === over.from);   // it goes on from the line above
  let own = whole ? was : null;                     // the way of the paragraph we are in, once a letter has told it
  for (const x of all) { if (x.hidden) continue; if (!(joins(x) || (x === all[0] && whole))) own = null; own ||= directionOf(x.e ? x.line.text.slice(x.e.len) : x.p ? x.p.caption : x.line.text); x.dir = own || was; was = x.dir; x.lang = languageOf(x.e ? x.line.text.slice(x.e.len) : x.p ? x.p.caption : x.line.text); if (x.lang === 'zh') x.lang = around(state, x.line); }
  return all;
}
// The way the paragraph at a position runs.
export const directionAt = (state, pos) => directions(state, lines(state, pos, pos)).findLast((x) => !x.hidden)?.dir || 'ltr';

// ---- what stands inside a line ----
// em, strong, both, u, mark, strike, link: { from, to, a, b } with the signs a long before and b after; note, ref, cite: whole pieces.
// Emphasis opened at the start of a paragraph (*, **, ***, _) and not closed runs to the end of that paragraph (b = 0, open = true).
const TAG_KIND = { u: 'u', mark: 'mark', i: 'em', em: 'em', b: 'strong', strong: 'strong', s: 'strike', span: 'sc' };
const OPEN_TAG = /^<(u|mark|i|em|b|strong|s)(?:\s[^<>\n]*)?>/i, OPEN_SC = /^<span\s+[^<>\n]*\bclass=(?:"[^"]*\b(?:smallcaps|small-caps|sc)\b[^"]*"|'[^']*\b(?:smallcaps|small-caps|sc)\b[^']*')[^<>\n]*>/i, CLOSE_TAG = /^<\/(u|mark|i|em|b|strong|s|span)\s*>/i;
const NOTE_RE = /^<!--[\s\S]*?-->/, WIKI_RE = /^\[\[[^\[\]\n]+\]\]/, MD_LINK_RE = /^\[(?!\^)(?<words>[^\[\]\n]+)\]\((?<url>(?:[^()\s]|\([^()\s]*\))+)(?:\s+"[^"\n]*")?\)/, REF_RE = /^\[\^[^\]\s]+\]/, CITE_RE = /^\[(?:[^\[\]]*?\s)?-?@[^\[\]]+\]/, ESC_RE = /^\\[*_\\[\]<>#=~]/;
const PUNCT = /[\p{P}\p{S}]/u, FMT = new Set(['em', 'strong', 'both', 'u', 'mark', 'strike', 'sc']), HAS_SIGN = /[*_=~<]/;
const CACHE_LIMIT = 512, parsedCache = new Map();
let scanCount = 0;
export const _scanStats = () => ({ scans: scanCount, cached: parsedCache.size });
function flank(prev, next) {
  const ps = !prev || /\s/.test(prev), ns = !next || /\s/.test(next), pp = !ps && PUNCT.test(prev), np = !ns && PUNCT.test(next);
  return { left: !ns && (!np || ps || pp), right: !ps && (!pp || ns || np), pp, np };
}
function scanInline(text, open) {
  scanCount++;
  const len = text.length, raw = [], stack = [];
  let i = 0, prevEsc = false;
  while (i < len) {
    const ch = text[i];
    if (ch === '\\') {
      const m = ESC_RE.exec(text.slice(i));
      if (m) { raw.push({ kind: 'esc', from: i, to: i + 2 }); i += 2; prevEsc = true; continue; }
      i++; prevEsc = false; continue;
    }
    if (ch === '<') {
      if (text.startsWith('<!--', i)) {
        const m = NOTE_RE.exec(text.slice(i));
        if (m) { raw.push({ kind: 'note', from: i, to: i + m[0].length, text: m[0].slice(4, -3).trim() }); i += m[0].length; prevEsc = false; continue; }
      }
      if (text[i + 1] === '/') {
        const m = CLOSE_TAG.exec(text.slice(i));
        if (m) {
          const tag = m[1].toLowerCase(), cl = m[0].length;
          let k = stack.length - 1;
          while (k >= 0 && !(stack[k].type === 'tag' && stack[k].tag === tag)) k--;
          if (k >= 0) {
            const f = stack[k];
            if (i > f.pos + f.len) raw.push({ kind: f.kind, from: f.pos, to: i + cl, a: f.len, b: cl });
            stack.length = k; i += cl; prevEsc = false; continue;
          }
        }
      } else {
        const sub = text.slice(i), m = OPEN_TAG.exec(sub) || OPEN_SC.exec(sub);
        if (m) {
          const tag = m[1] ? m[1].toLowerCase() : 'span';
          stack.push({ type: 'tag', tag, kind: TAG_KIND[tag], pos: i, len: m[0].length });
          i += m[0].length; prevEsc = false; continue;
        }
      }
      i++; prevEsc = false; continue;
    }
    if (ch === '[') {
      const bang = i > 0 && text[i - 1] === '!' && !prevEsc, sub = text.slice(i);
      let m;
      if (!bang && (m = WIKI_RE.exec(sub))) {
        const l = linked({ wiki: m[0] });
        if (l) { raw.push({ kind: 'link', from: i, to: i + m[0].length, a: l.a, b: l.b, target: l.target }); pieces(m[0].slice(l.a, -l.b), i + l.a, raw); i += m[0].length; prevEsc = false; continue; }
      }
      if (!bang && (m = MD_LINK_RE.exec(sub))) {
        const l = linked({ md: m[0], words: m.groups.words, url: m.groups.url });
        if (l) { raw.push({ kind: 'link', from: i, to: i + m[0].length, a: l.a, b: l.b, target: l.target }); pieces(m[0].slice(l.a, -l.b), i + l.a, raw); i += m[0].length; prevEsc = false; continue; }
      }
      if ((m = REF_RE.exec(sub))) { raw.push({ kind: 'ref', from: i, to: i + m[0].length, id: m[0].slice(2, -1) }); i += m[0].length; prevEsc = false; continue; }
      if ((m = CITE_RE.exec(sub))) { raw.push({ kind: 'cite', from: i, to: i + m[0].length, text: m[0] }); i += m[0].length; prevEsc = false; continue; }
      i++; prevEsc = false; continue;
    }
    if ((ch === '=' || ch === '~') && text[i + 1] === ch) {
      let n = 2; while (i + n < len && text[i + n] === ch) n++;
      if (n !== 2) { i += n; prevEsc = false; continue; }
      const { left, right } = flank(i > 0 ? text[i - 1] : '', i + 2 < len ? text[i + 2] : ''), type = ch === '=' ? 'eq' : 'tilde';
      let matched = false;
      if (right) {
        let k = stack.length - 1;
        while (k >= 0 && stack[k].type !== type) k--;
        if (k >= 0 && i > stack[k].pos + 2) {
          raw.push({ kind: ch === '=' ? 'mark' : 'strike', from: stack[k].pos, to: i + 2, a: 2, b: 2 });
          stack.length = k; matched = true;
        }
      }
      if (!matched && left) stack.push({ type, pos: i, len: 2 });
      i += 2; prevEsc = false; continue;
    }
    if (ch === '_') {
      let n = 1; while (i + n < len && text[i + n] === '_') n++;
      if (n !== 1) { i += n; prevEsc = false; continue; }
      const { left, right, pp, np } = flank(i > 0 ? text[i - 1] : '', i + 1 < len ? text[i + 1] : '');
      const canOpen = left && (!right || pp), canClose = right && (!left || np);
      let matched = false;
      if (canClose) {
        let k = stack.length - 1;
        while (k >= 0 && stack[k].type !== 'under') k--;
        if (k >= 0 && i > stack[k].pos + 1) {
          raw.push({ kind: 'em', from: stack[k].pos, to: i + 1, a: 1, b: 1 });
          stack.length = k; matched = true;
        }
      }
      if (!matched && canOpen) stack.push({ type: 'under', pos: i, len: 1 });
      i += 1; prevEsc = false; continue;
    }
    if (ch === '*') {
      let n = 1; while (i + n < len && text[i + n] === '*') n++;
      if (n > 3) { i += n; prevEsc = false; continue; }
      const prev = i > 0 ? text[i - 1] : '', next = i + n < len ? text[i + n] : '';
      if (/\d/.test(prev) && /\d/.test(next)) { i += n; prevEsc = false; continue; }
      const { left: canOpen, right: canClose } = flank(prev, next);
      let rem = n, closePos = i;
      if (canClose) {
        while (rem > 0) {
          let k = -1, any = -1;
          for (let j = stack.length - 1; j >= 0; j--) {
            const f = stack[j];
            if (f.type !== 'star' || closePos <= f.pos + f.len) continue;
            if (any < 0) any = j;
            if (f.len === rem || (rem === 3 && f.len < 3) || f.len === 3) { k = j; break; }
          }
          if (k < 0) k = any;
          if (k < 0) break;
          const f = stack[k], u = Math.min(rem, f.len);
          const openAt = f.pos + f.len - u;
          raw.push({ kind: u === 1 ? 'em' : u === 2 ? 'strong' : 'both', from: openAt, to: closePos + u, a: u, b: u });
          if (f.len === u) stack.length = k; else { f.len -= u; stack.length = k + 1; }
          rem -= u; closePos += u;
        }
      }
      if (rem > 0 && canOpen) stack.push({ type: 'star', pos: closePos, len: rem });
      i += n; prevEsc = false; continue;
    }
    i++; prevEsc = false;
  }
  if (open && stack.length) {
    const f = stack[0];
    if (f.pos === 0 && (f.type === 'star' || f.type === 'under') && len > f.len && /\S/.test(text.slice(f.len))) {
      raw.push({ kind: f.len === 1 ? 'em' : f.len === 2 ? 'strong' : 'both', from: 0, to: len, a: f.len, b: 0, open: true });
    }
  }
  raw.sort((a, b) => a.from - b.from || b.to - a.to);
  return raw;
}
function cachedPieces(text, open) {
  const key = (open ? '1' : '0') + text;
  const hit = parsedCache.get(key);
  if (hit) { parsedCache.delete(key); parsedCache.set(key, hit); return hit; }
  const res = scanInline(text, open);
  parsedCache.set(key, res);
  if (parsedCache.size > CACHE_LIMIT) parsedCache.delete(parsedCache.keys().next().value);
  return res;
}
export function pieces(text, base = 0, out = [], { open = false } = {}) {
  if (!text || !/[*_=~<\[\\]/.test(text)) return out;
  const list = cachedPieces(text, open);
  for (const p of list) out.push(base ? { ...p, from: p.from + base, to: p.to + base } : { ...p });
  return out;
}
// Formatting that goes on over the end of a line, as in verse: what of it stands in each line, [{ i, kind, from, to, a, b, whole }]
// counted in that line, with the signs only where it begins and ends; null when none does. rows: the lines of one paragraph.
export function across(rows) {
  if (rows.length < 2 || !rows.some((r) => HAS_SIGN.test(r))) return null;
  const at = []; let n = 0; for (const r of rows) { at.push(n); n += r.length + 1; }
  const out = []; let over = false;
  for (const p of pieces(rows.join('\n'), 0, [], { open: true })) {
    const first = at.findLastIndex((x) => x <= p.from), last = at.findLastIndex((x) => x < p.to);
    if (first === last) { out.push({ ...p, i: first, from: p.from - at[first], to: p.to - at[first] }); continue; }
    if (!FMT.has(p.kind)) continue; over = true;
    for (let i = first; i <= last; i++) {
      const from = i === first ? p.from - at[i] : 0, to = i === last ? p.to - at[i] : rows[i].length, a = i === first ? p.a : 0, b = i === last ? p.b : 0;
      if (to > from) out.push({ i, kind: p.kind, from, to, a, b, ...(p.open && { open: true }), whole: [p.from, p.to] });
    }
  }
  return over ? out : null;
}
// The same words with multi-line or unclosed paragraph-opening formatting closed at the end of each line and begun again in the next, for those who read line by line.
const LEADS = /^(?:\s*>\s?)*(?:#{1,3}\s+|\s*(?:[-*+]|\d{1,9}[.)])\s+|\s+)?/;
const WRAP = { em: ['*', '*'], strong: ['**', '**'], both: ['***', '***'], u: ['<u>', '</u>'], mark: ['==', '=='], strike: ['~~', '~~'], sc: ['<span class="smallcaps">', '</span>'] };
export const closed = (text) => text.replace(/[^\n]*\S[^\n]*(?:\n[^\n]*\S[^\n]*)*/g, (whole) => {
  const ls = whole.split('\n'), leads = ls.map((l) => LEADS.exec(l)[0]), rows = ls.map((l, i) => l.slice(leads[i].length));
  if (ls.length === 1) {
    if (!HAS_SIGN.test(rows[0]) || /^#{1,3}\s/.test(ls[0]) || DEF.test(ls[0]) || pictureIn(ls[0])) return whole;
    const p = pieces(rows[0], 0, [], { open: true }).find((x) => x.open);
    if (!p) return whole;
    let end = rows[0].length; while (end > p.a && /\s/.test(rows[0][end - 1])) end--;
    return leads[0] + rows[0].slice(0, end) + WRAP[p.kind][1] + rows[0].slice(end);
  }
  const all = across(rows)?.filter((p) => p.whole); if (!all) return whole;
  const opens = rows.map(() => new Map()), closes = rows.map(() => new Map());
  const add = (map, k, v) => { const a = map.get(k); if (a) a.push(v); else map.set(k, [v]); };
  for (const p of all) {
    const [o, c] = WRAP[p.kind], r = rows[p.i];
    let from = p.from, to = p.to;
    if (!p.a) while (from < to - p.b && /\s/.test(r[from])) from++;
    if (!p.b) while (to > from + p.a && /\s/.test(r[to - 1])) to--;
    if (to <= from) continue;
    if (!p.a) add(opens[p.i], from, o);
    if (!p.b) add(closes[p.i], to, c);
  }
  return rows.map((r, i) => {
    const spots = [...new Set([...opens[i].keys(), ...closes[i].keys()])].sort((a, b) => b - a);
    let s = r;
    for (const k of spots) {
      const ins = (closes[i].get(k)?.toReversed().join('') || '') + (opens[i].get(k)?.join('') || '');
      s = s.slice(0, k) + ins + s.slice(k);
    }
    return leads[i] + s;
  }).join('\n');
});
// Of [[target|words]] the words are read, of [[Folder/Note]] the name, of [words](address) the words. a and b: what stands
// before and after them. Nothing to read between them is no link: it stays as written.
function linked(g) {
  if (g.md) return g.words.trim() ? { a: 1, b: g.md.length - 1 - g.words.length, target: g.url } : null;
  const inner = g.wiki.slice(2, -2), bar = inner.indexOf('|');
  if (bar >= 0) return inner.slice(0, bar).trim() && inner.slice(bar + 1).trim() ? { a: bar + 3, b: 2, target: inner.slice(0, bar).replace(/\\$/, '') } : null;
  const folder = inner.split('#')[0].lastIndexOf('/') + 1, block = /#\^[\w-]+$/.exec(inner)?.[0].length || 0, a = inner[0] === '#' ? (inner[1] === '^' ? 2 : 1) : folder, b = block && block < inner.length ? block : 0;
  return inner.slice(a, inner.length - b).trim() ? { a: 2 + a, b: 2 + b, target: inner } : null;
}
// "> [!note] Before revising" begins a callout, which goes on as long as the quotation does.
export const CALL = /^>[ \t]?\[!([\w-]+)\][+-]?[ \t]*/;
function calloutAt(doc, n) {
  let head = n, end = n; const quoted = (k) => /^>/.test(doc.line(k).text);
  while (head > 1 && n - head < 200 && !CALL.test(doc.line(head).text) && quoted(head - 1)) head--;
  if (!CALL.test(doc.line(head).text)) return null;
  while (end < doc.lines && end - head < 400 && quoted(end + 1) && !CALL.test(doc.line(end + 1).text)) end++;
  return { head, end, from: doc.line(head).from, to: doc.line(end).to };
}
// What the properties of a chapter say that is worth a line: "revised · Ilse Varnham".
const WORTH = ['status', 'pov', 'point of view', 'point-of-view', 'location', 'place', 'setting', 'date', 'when', 'summary', 'synopsis'];
export function summaryOf(text) {
  const found = new Map(); let key = null;
  const bare = (v) => v.trim().replace(/^(["'])([\s\S]*)\1$/, '$2').replace(/\[\[(?:[^\[\]|]*\|)?([^\[\]|]+)\]\]/g, (m, w) => w.slice(w.split('#')[0].lastIndexOf('/') + 1)).trim();
  const take = (v) => { const t = bare(v); if (t && !/^[|>~]|^null$/.test(t)) found.set(key, [...(found.get(key) || []), t]); };
  for (const line of text.split('\n')) {
    const m = /^([A-Za-z_][\w -]{0,40}):(.*)$/.exec(line), item = /^\s*- (.*)$/.exec(line);
    if (m) { key = m[1].trim().toLowerCase(); const v = m[2].trim(); if (/^\[(?!\[)[\s\S]*\]$/.test(v)) v.slice(1, -1).split(',').forEach(take); else take(v); } else if (item && key) take(item[1]);
  }
  const all = WORTH.flatMap((k) => found.has(k) ? [found.get(k).join(', ')] : []).join(' · ');
  return all.length > 90 ? all.slice(0, 89).trimEnd() + '…' : all;
}
export const LEAD = { h: /^#{1,3}\s+/, q: /^(?:>\s?)+/, li: LI };
// What of a line the page does not show, as [from, to]: the signs of italics, of a quotation, a heading, a dash, the stroke
// before a sign that is meant, notes and the numbers of footnotes. name: it is a chapter's, so nothing in front is a sign.
export function unseen(text, name) {
  const lead = name ? '' : (DEF.exec(text) || Object.values(LEAD).map((re) => re.exec(text)).find(Boolean))?.[0] || '', off = [[0, LI.exec(text)?.[2] ? 0 : lead.length]];
  for (const p of pieces(text.slice(lead.length), lead.length, [], { open: !name && !/^#{1,3}\s/.test(text) && !DEF.test(text) })) {
    if (p.kind === 'esc') off.push([p.from, p.from + 1]);
    else if (p.a || p.b) { if (p.a) off.push([p.from, p.from + p.a]); if (p.b) off.push([p.to - p.b, p.to]); }
    else if (p.kind !== 'cite') off.push([p.from, p.to]);
  }
  return off.sort((x, y) => x[0] - y[0]);
}
export function shown(text, off = unseen(text), from = 0, to = text.length) {
  let out = '', at = from; for (const [a, b] of off) { if (a > at) out += text.slice(at, Math.min(a, to)); at = Math.max(at, b); if (at >= to) return out; }
  return out + text.slice(at, to);
}
export const shownName = (title) => shown(title, unseen(title, true)).trim();
// The words of a text without any of its signs: of a picture its caption, of a table its cells, of a link what it is called by.
// The words of a footnote stand in the margin, and name nothing.
const RULED = /^\s*\|?\s*:?-{3,}[\s|:-]*$/;
export const unnoted = (t) => t.replace(/^\[\^[^\]\s]+\]:.*(?:\n(?:[ \t]*\n)*(?: {4}|\t).*)*/gm, '');
export const spoken = (text) => closed(unnoted(captioned(text.replace(/<!--[\s\S]*?(?:-->|$)/g, '')))).split('\n').map((l, i, all) => {
  l = l.replace(CALL, ''); if (RULED.test(l)) return ''; const row = /^\s*\|/.test(l) || (l.includes('|') && all.some((x, k) => x.includes('|') && RULED.test(x) && (k === i + 1 || (k < i && all.slice(k, i).every((y) => y.includes('|')))))), t = l.replace(/^\s*(?:(?:#{1,3}|[-*+])\s+|>\s?)+/, ''), cited = pieces(t, 0).filter((p) => p.kind === 'cite').map((p) => [p.from, p.to]);
  const out = shown(t, [...unseen(t, true), ...cited].sort((x, y) => x[0] - y[0])).replace(/!?\[([^\]]*)\]\([^()\s]*\)/g, '$1'); return row ? out.replace(/\|/g, ' ') : out;
}).join(' ').replace(/\s+/g, ' ').trim();

// ---- drawing ----
class Sign extends WidgetType {
  constructor(cls, text, data) { super(); this.cls = cls; this.text = text; this.data = data; }
  eq(o) { return o.cls === this.cls && o.text === this.text && o.data === this.data; }
  toDOM() { const s = document.createElement('span'); s.className = this.cls; s.textContent = this.text; if (this.data) s.dataset.id = this.data; return s; }
  ignoreEvent() { return false; }
}
class Picture extends WidgetType {
  constructor(name, draw) { super(); this.name = name; this.draw = draw; }
  eq(o) { return o.name === this.name; }
  toDOM(view) { return this.draw(this.name, view); }
  ignoreEvent() { return false; }
}
const HIDE = Decoration.replace({}), TALL = Decoration.mark({ class: 'ed-tall' }), EM = Decoration.mark({ class: 'ed-em' }), STRONG = Decoration.mark({ class: 'ed-strong' }), U = Decoration.mark({ class: 'ed-u' }), HL = Decoration.mark({ class: 'ed-hl' }), STRIKE = Decoration.mark({ class: 'ed-strike' }), SC = Decoration.mark({ class: 'ed-sc' }), SIGN = Decoration.mark({ class: 'ed-sign' }), SPACE = Decoration.mark({ class: 'ed-sp' }), BEFORE = Decoration.mark({ class: 'ed-before', inclusiveStart: true }), IN = Decoration.mark({ class: 'ed-indent' }), DOT = Decoration.replace({ widget: new Sign('ed-dot', '•') });
// The end of the last word and what closes it; one letter where a line may end between any two.
const LAST = /(?:[^\s\p{sc=Han}\p{sc=Hira}\p{sc=Kana}\p{sc=Hang}\p{sc=Thai}\p{sc=Laoo}\p{sc=Khmr}\p{sc=Mymr}]{1,16}|\S\p{M}*[\u0E33\u0EB3]?[^\s\p{L}\p{N}]{0,3})$/u, STOPS = /^[^\s\p{L}\p{N}[*_<@\\=~]{0,4}/u;
const KEEP = Decoration.mark({ class: 'ed-keep', inclusiveStart: true, inclusiveEnd: true });
// What goes on behind a sign without a space: the rest of a word, and one letter where a line may end between any two.
const NEXT = /^(?:(?:(?![\p{sc=Han}\p{sc=Hira}\p{sc=Kana}\p{sc=Hang}\p{sc=Thai}\p{sc=Laoo}\p{sc=Khmr}\p{sc=Mymr}])[\p{L}\p{M}\p{N}’']){1,16}|[\p{L}\p{N}]\p{M}*)?/u;
// The signs of emphasis are hidden, and a line could end at them in the middle of a word, or before its stop.
export const tight = (text, p) => (p.a || p.b ? [[p.from, p.from + p.a], [p.to - p.b, p.to]].filter(([a, b]) => b > a && /\S/.test(text[b] || '')) : p.kind === 'esc' ? [[p.from, p.to]] : []).filter(([a]) => /[^\s–—]/.test(text[a - 1] || '')).map(([from, to]) => ({ from, to, on: true }));
// Where a line does not end: from the last word through its stops and every sign that follows without a space. One stretch
// for all of them, since two that meet could part there. signs: { from, to, own, on } as they stand; own: it brings its own words; on: the word can go on behind it.
export function holds(text, begin, signs) {
  const out = [];
  for (const s of signs) {
    const last = out.at(-1), before = text.slice(Math.max(begin, last?.[1] ?? 0), s.from), from = s.from - (s.own ? 0 : LAST.exec(before)?.[0].length || 0), on = s.to + (s.on ? NEXT.exec(text.slice(s.to))[0].length : 0), to = on + STOPS.exec(text.slice(on))[0].length;
    if (last && (from <= last[1] || /^[^\s\p{L}\p{N}]*$/u.test(before))) last[1] = to; else out.push([from, to]);
  }
  return out;
}
// Signs that others draw in the line: (state) => [{ from, to, own }], as they stand.
export const signs = Facet.define();
// The paragraphs among these lines in which formatting goes on from one line to the next: line number → what stands in it, by its places in the text.
function woven(doc, all) {
  const found = new Map(), goes = (kind, l) => (kind === 'q' ? /^>\s?\S/.test(l.text) && !CALL.test(l.text) : kind === 'li' ? UNDER.test(l.text) && !LI.test(l.text) : /\S/.test(l.text) && !/^(?:#{1,3}\s|>|\[\^[^\]\s]+\]:|\uE000)/.test(l.text) && !item(l.text, true, false) && !/^\s*\*\s?\*\s?\*\s*$/.test(l.text) && !pictureIn(l.text));
  const lead = (kind, l) => (kind === 'q' || kind === 'li' ? LEAD[kind].exec(l.text)?.[0].length || 0 : 0);
  let own = [], kind = null;
  const end = () => {
    if (own.length && own.some((x) => HAS_SIGN.test(x.l.text))) {
      for (let n = own.at(-1).l.number + 1, most = 60; n <= doc.lines && most--; n++) { const l = doc.line(n); if (!goes(kind, l)) break; own.push({ l, lead: lead(kind === 'q' ? 'q' : 'line', l) }); }
      const parts = across(own.map((x) => x.l.text.slice(x.lead))); if (parts) { const at = own.map((x) => x.l.from + x.lead), sum = []; let n = 0; for (const x of own) { sum.push(n); n += x.l.length - x.lead + 1; } const place = (k) => { const i = sum.findLastIndex((s) => s <= k); return at[i] + k - sum[i]; };
        own.forEach((x) => found.set(x.l.number, [])); for (const { i, ...p } of parts) found.get(own[i].l.number).push({ ...p, from: at[i] + p.from, to: at[i] + p.to, ...(p.whole && { whole: p.whole.map(place) }) }); }
    }
    own = [];
  };
  for (const x of all) {
    if (x.hidden || !['p', 'line', 'q', 'li'].includes(x.kind) || !x.line.text.trim() || (x.kind === 'q' && !goes('q', x.line))) { end(); kind = null; continue; }
    const on = own.length && x.line.number === own.at(-1).l.number + 1 && (x.kind === 'line' ? kind !== 'q' : x.kind === 'q' && kind === 'q'); if (!on) { end(); kind = x.kind; }
    own.push({ l: x.line, lead: lead(x.kind, x.line) });
  }
  end(); return found;
}
class Whole extends RangeValue {} const WHOLE = new Whole();

// The link at a place in the text, or null.
export function linkAt(state, pos) { const l = state.doc.lineAt(pos); return pieces(l.text, l.from).find((p) => p.kind === 'link' && p.from <= pos && p.to >= pos) || null; }
const redraw = StateEffect.define();

// o: { label(index, state) what stands over a chapter's name, unnamed(index, state) what stands there while it has none, titled(index, state, here) the title of the whole when that stands there; here: the caret is in it, cite(text, state), refs(id, from, state),
// picture(name, view) the picture itself, follow(target) opens what a link names, still: it is only read, so no sign ever shows }
export function setting(o = {}) {
  let naming = null;                                 // the name you are in: it keeps its size until you leave it
  // sel: the selection the signs show for. live: whether a caret counts. It does once you put it somewhere yourself; where
  // the app has put it (a chapter you have just opened) the page reads as prose. Chosen words always count.
  const draw = (view, sel, live) => {
    const st = view.state, deco = [], held = [], atoms = new RangeSetBuilder(), over = (at, all) => o.still ? () => false : (a, b) => at.ranges.some((r) => (all || !r.empty) && r.from <= b && r.to >= a), touch = over(st.selection, true), placed = over(sel, live);   // placed: what only a caret you put there opens, and not while the button is down
    const near = view.visibleRanges, from = near[0]?.from ?? 0, to = near.at(-1)?.to ?? 0, all = directions(st, lines(st, from, to)), spread = woven(st.doc, all), others = st.facet(signs).flatMap((f) => f(st));
    const wordAnchor = (p) => p.kind === 'note' && /^ax-word-(start|end) \d+\b/.test(p.text);
    const wordStarts = new Map();
    let hang = [];                                   // how far in the last item stands: its class, and the room for its number
    let start = -1;                                  // the end of the last line that shows, while hidden ones follow it
    let fold = null, call = null;                    // the properties of the chapter we are in, the callout we are in
    for (const x of all) {
      const { line, kind } = x, cls = ['ed-' + kind], attributes = {};
      if (kind === 'p' && ['p', 'line', 'picture'].includes(x.prev)) cls.push('ind'); if (x.prev === 'opening' && !x.hidden) attributes['data-first'] = '';
      const li = kind === 'li' && LI.exec(line.text)[0], deep = li ? Math.min(3, li.slice(0, li.search(/\S/)).replace(/\t/g, '  ').length >> 1) : 0; if (li) { const n = /\d+/.exec(li)?.[0].length || 0; hang = [deep && 'deep' + deep, n > 2 ? `--sign: calc(${n}ch + .62em)` : n && '--sign: 1.8em']; } const goesOn = kind === 'line' && x.li; if (goesOn) cls.push('in-li'); if (li || goesOn) { if (hang[0]) cls.push(hang[0]); if (hang[1]) attributes.style = hang[1]; }
      const own = (k) => k === 'q' || k === 'li'; if (own(kind) ? x.prev !== kind && ['p', 'line', 'h', 'q', 'li'].includes(x.prev) : kind === 'p' && own(x.prev)) cls.push('apart');   // a list and a quotation stand clear of what is round them
      if (kind === 'opening' || kind === 'part') {
        const name = line.from + x.e.len, i = st.field(places).indexOf(x.e), label = o.label?.(i, st) || ''; attributes.role = 'heading'; attributes['aria-level'] = '2'; if (label) attributes['data-label'] = label;
        const touched = touch(line.from, line.to), called = name === line.to ? o.titled?.(i, st, touched) : null, words = line.text.slice(x.e.len) || called || o.unnamed?.(i, st) || '', here = !o.still && st.selection.main.head >= line.from && st.selection.main.head <= line.to; if (here ? naming?.i !== i : naming?.i === i) naming = here ? { i, words } : null; Object.assign(attributes, capitals(here ? line.text.slice(x.e.len) : words)); if (attributes['data-capitals'] == null) delete attributes['data-capitals'];
        attributes.style = `--fit: ${fitOf(here ? naming.words : words)}`;
        if (i > 0 && st.field(places)[i - 1].kind !== 'part') attributes['data-after'] = '';   // behind the words of another chapter
        if (name === line.to) { cls.push('unnamed'); if (called && !touched) cls.push('titled'); attributes['data-name'] = called || o.unnamed?.(i, st) || ''; }
        atoms.add(start >= 0 ? start : Math.max(0, line.from - 1), name, WHOLE); deco.push(HIDE.range(line.from, name));
      } else if (start >= 0 && !x.hidden) atoms.add(start, line.from, WHOLE);
      const pic = o.picture && x.p; if (pic && touch(line.from, line.to)) cls.push('ed-at', ...(pic.caption ? [] : ['uncaptioned']));
      if (kind === 'props') {
        if (!fold || line.from > fold.end) { const s = section(st, indexAt(st, line.from)), end = propsEnd(st, s), open = placed(s.body, all.some((y) => y.lone && y.line.to === end) ? end - 1 : end); fold = { body: s.body, end, open, says: open ? '' : summaryOf(st.sliceDoc(s.body, end)) }; }
        if (!fold.open && x.lone) { cls[0] = 'ed-p'; deco.push(HIDE.range(line.from, line.to)); atoms.add(line.from, line.to, WHOLE); }   // an empty line, as in any chapter without words
        else if (!fold.open) { if (line.from === fold.body && fold.says) { cls.push('ed-fold'); deco.push(Decoration.replace({ widget: new Sign('ed-says', fold.says) }).range(line.from, line.to)); } else { cls.push('ed-hidden'); attributes['aria-hidden'] = 'true'; } }
      }
      let remark = null;                             // a callout, and whether this is its first line
      if (kind === 'q') { if (!call || line.number > call.end || line.number < call.head) call = calloutAt(st.doc, line.number); if (call) { remark = call; cls.push('ed-callout'); if (line.number === call.head) cls.push('ed-callout-head'); } } else call = null;
      if (x.hidden) { if (start < 0 && line.from > 0) start = line.from - 1; cls.push('ed-hidden'); } else start = -1;
      attributes.class = cls.join(' '); if (x.dir) attributes.dir = x.dir; if (x.lang) attributes.lang = x.lang; deco.push(Decoration.line({ attributes }).range(line.from));
      // The editor takes one short line of bare text for the measure of all it has not drawn yet. Stars, and a line with room
      // above it, are taller than the rest: with a mark round them they are not taken, and the page does not jump.
      if (!x.hidden && line.length && (kind === 'break' || (kind === 'p' && cls.includes('apart')))) deco.push(TALL.range(line.from, line.to));
      if (x.hidden || kind === 'blank' || kind === 'break' || kind === 'props') continue;   // properties are shown as written
      if (pic) { deco.push(Decoration.replace({ widget: new Picture(pic.name, o.picture) }).range(line.from, line.from + pic.a), HIDE.range(line.from + pic.b, line.to)); atoms.add(line.from, line.from + pic.a, WHOLE); start = line.from + pic.b; }
      const lead = LEAD[kind]?.exec(line.text)?.[0].length || 0;
      const called = remark && line.number === remark.head ? CALL.exec(line.text)[0].length : 0, off = x.e?.len || pic?.a || (called ? called - lead : 0);
      if (called > lead) deco.push((placed(remark.from, remark.to) ? SIGN : HIDE).range(line.from + lead, line.from + called));
      if (li) {                                        // its sign stands before it; a dash shows as the dot it prints as, until the caret comes
        const a = line.from + li.search(/\S/); if (a > line.from) deco.push(IN.range(line.from, a)); deco.push(BEFORE.range(a, line.from + lead)); if (!/\d/.test(li)) deco.push((touch(line.from, line.to) ? SIGN : DOT).range(a, a + 1));
      } else if (lead) deco.push((touch(line.from, line.to) || (called && placed(remark.from, remark.to)) ? SIGN : HIDE).range(line.from, line.from + lead));
      const openPara = !x.e && !pic && !remark && (kind === 'p' || kind === 'li' || (kind === 'q' && x.prev !== 'q'));
      const parts = spread.get(line.number) || pieces(line.text.slice(lead + off, pic ? pic.b : undefined), line.from + lead + off, [], { open: openPara }), raised = [...parts.filter((p) => (p.kind === 'note' && !wordAnchor(p)) || p.kind === 'ref'), ...others.filter((s) => s.from >= line.from + lead + off && s.to <= line.to)].map((s) => ({ from: s.from - line.from, to: s.to - line.from, own: s.own }));
      for (const p of parts) if (p.a || p.b || p.kind === 'esc') raised.push(...tight(line.text, { ...p, from: p.from - line.from, to: p.to - line.from }));
      if (raised.length) for (const [a, b] of holds(line.text, lead + off, raised.sort((p, q) => p.from - q.from))) held.push(KEEP.range(line.from + a, line.from + b));
      const spaced = new Set(), markSpace = (at) => { const k = at - line.from; if (!spaced.has(at) && line.text[k] === ' ' && line.text[k + 1] !== ' ') { spaced.add(at); deco.push(SPACE.range(at, at + 1)); } };
      for (const p of parts) {
        if (wordAnchor(p)) {
          const [, side, id] = /^ax-word-(start|end) (\d+)/.exec(p.text);
          if (side === 'start') wordStarts.set(id, p.to); else wordStarts.delete(id);
          atoms.add(p.from, p.to, WHOLE); deco.push(HIDE.range(p.from, p.to)); markSpace(p.to); continue;
        }
        if (p.kind === 'note' && p.text.startsWith('Word')) {
          const signed = signedNote(p.text, line.text.slice(p.to - line.from));
          if (signed?.parent != null) { atoms.add(p.from, p.to, WHOLE); deco.push(HIDE.range(p.from, p.to)); markSpace(p.to); continue; }
          const began = signed && wordStarts.get(signed.key);
          if (began != null && began < p.from) deco.push(Decoration.mark({ class: 'ed-commented' }).range(began, p.from));
        }
        if ((p.kind === 'note' && !p.text.startsWith('ax-')) || p.kind === 'ref') atoms.add(p.from, p.to, WHOLE);   // the caret goes past it in one step
        if (p.kind === 'note') { deco.push(Decoration.replace({ widget: new Sign('ed-mark', '', String(p.from)) }).range(p.from, p.to)); markSpace(p.to); }
        else if (p.kind === 'ref') { deco.push(Decoration.replace({ widget: new Sign('ed-ref' + (/\[\^[^\]\s]+\]$/.test(line.text.slice(0, p.from - line.from)) ? ' ed-and' : ''), o.refs?.(p.id, p.from, st) || p.id, p.id) }).range(p.from, p.to)); markSpace(p.to); }
        else if (p.kind === 'cite') { if (!touch(p.from, p.to)) { const s = o.cite?.(p.text, st); if (s) { deco.push(Decoration.replace({ widget: new Sign('ed-cite', s, p.text) }).range(p.from, p.to)); markSpace(p.to); } } }
        else if (p.kind === 'esc') { if (!placed(p.from, p.to)) deco.push(HIDE.range(p.from, p.from + 1)); }
        else if (p.kind === 'link') {
          const on = placed(p.from, p.to), sign = on ? SIGN : HIDE, a = p.from + p.a, b = p.to - p.b;
          deco.push(Decoration.mark({ class: 'ed-link wl', attributes: { 'data-link': p.target } }).range(a, b), sign.range(p.from, a), sign.range(b, p.to));
          if (!on) markSpace(p.to);
          const at = !on && st.sliceDoc(p.from, p.from + 2) === '[[' && st.sliceDoc(a, b).indexOf('#'); if (at > 0) deco.push(Decoration.replace({ widget: new Sign('ed-sub', ' › ') }).range(a + at, a + at + (st.sliceDoc(a + at + 1, a + at + 2) === '^' ? 2 : 1)));
        }
        else {
          const on = placed(...(p.whole || [p.from, p.to])), sign = on ? SIGN : HIDE, a = p.from + p.a, b = p.to - p.b;
          if (b > a) {
            if (p.kind === 'em' || p.kind === 'both') deco.push(EM.range(a, b));
            if (p.kind === 'strong' || p.kind === 'both') deco.push(STRONG.range(a, b));
            if (p.kind === 'u') deco.push(U.range(a, b));
            if (p.kind === 'mark') deco.push(HL.range(a, b));
            if (p.kind === 'strike') deco.push(STRIKE.range(a, b));
            if (p.kind === 'sc') deco.push(SC.range(a, b));
          }
          if (p.a) deco.push(sign.range(p.from, a));
          if (p.b) { deco.push(sign.range(b, p.to)); if (!on) markSpace(p.to); }
        }
      }
    }
    if (start >= 0) { const last = all.at(-1).line.to; if (last > start) atoms.add(start, last, WHOLE); }
    return { deco: Decoration.set(deco, true), held: Decoration.set(held), atoms: atoms.finish() };
  };
  const drawn = ViewPlugin.fromClass(class {
    constructor(view) {
      this.sel = view.state.selection; this.live = this.yours = this.down = this.waits = false;
      Object.assign(this, draw(view, this.sel, this.live)); const page = view.dom.ownerDocument.defaultView;
      this.up = () => { if (!this.down) return; this.down = false; if (this.waits) { this.waits = false; page.setTimeout(() => view.dom.isConnected && view.dispatch({ effects: redraw.of(null) })); } };
      for (const e of ['pointerup', 'pointercancel', 'dragend']) page.addEventListener(e, this.up, true); page.addEventListener('blur', this.up); this.page = page;
    }
    update(u) {
      if (!(u.docChanged || u.selectionSet || u.viewportChanged || u.transactions.some((t) => t.reconfigured || t.effects.length))) return;
      if (u.selectionSet) this.yours = u.transactions.some((t) => t.annotation(Transaction.userEvent) !== undefined);
      // While the button is down nothing opens or closes: what you press must not move away under the pointer.
      if (!this.down) { this.sel = u.state.selection; this.live = this.yours; } else { if (u.docChanged) this.sel = this.sel.map(u.changes); if (u.selectionSet) this.waits = true; }
      Object.assign(this, draw(u.view, this.sel, this.live));
    }
    destroy() { for (const e of ['pointerup', 'pointercancel', 'dragend']) this.page.removeEventListener(e, this.up, true); this.page.removeEventListener('blur', this.up); }
  }, { eventObservers: { pointerdown(e) { if (e.button === 0) { this.down = true; if (!this.yours) { this.yours = true; this.waits = true; } } } }, decorations: (v) => v.deco, provide: (plugin) => [EditorView.atomicRanges.of((view) => view.plugin(plugin)?.atoms || RangeSet.empty), EditorView.outerDecorations.of((view) => view.plugin(plugin)?.held || Decoration.none)] }); // round what every layer draws, so that none of it parts what is held
  if (!o.follow) return drawn;
  // Alt Enter, or a press with Ctrl (⌘), opens what the link names.
  const open = (view, pos) => { const p = linkAt(view.state, pos); if (p) o.follow(p.target); return !!p; };
  return [drawn, keymap.of([{ key: 'Alt-Enter', run: (view) => open(view, view.state.selection.main.head) }]), EditorView.domEventHandlers({
    mousedown(e, view) { if (e.button !== 0 || !(e.ctrlKey || e.metaKey) || !e.target.closest?.('.ed-link')) return false; if (!open(view, view.posAtDOM(e.target.closest('.ed-link')))) return false; e.preventDefault(); return true; },
  })];
}

// The paragraph you write in, or all you have chosen: its lines are marked, and the page dims the others when you ask for it.
const HERE = Decoration.line({ class: 'ed-here' });
const ends = (line) => !line.text.trim() || line.text.startsWith('\uE000');   // an empty line, or the name of a chapter
function mark(view) {
  const { doc, selection: { main } } = view.state; let a = doc.lineAt(main.from), b = main.empty ? a : doc.lineAt(main.to);
  if (!ends(a)) while (a.number > 1 && a.from > view.viewport.from) { const l = doc.line(a.number - 1); if (ends(l)) break; a = l; }
  if (!ends(b)) while (b.number < doc.lines && b.to < view.viewport.to) { const l = doc.line(b.number + 1); if (ends(l)) break; b = l; }
  const out = []; for (const { from, to } of view.visibleRanges) for (let at = Math.max(from, a.from); at <= Math.min(to, b.to);) { const l = doc.lineAt(at); out.push(HERE.range(l.from)); at = l.to + 1; }
  return Decoration.set(out, true);
}
export const lone = ViewPlugin.fromClass(class {
  constructor(view) { this.deco = mark(view); }
  update(u) { if (u.docChanged || u.selectionSet || u.viewportChanged) this.deco = mark(u.view); }
}, { provide: (plugin) => EditorView.decorations.of((view) => view.plugin(plugin)?.deco || Decoration.none) });
