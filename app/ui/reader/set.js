// Sets a book's blocks as a page. Takes the shapes the importers write and returns elements; knows nothing of
// themes, servers or scrolling. The text of a block is never changed: `el._text` is the book's, letter for letter.
import { figureWords } from './annotation-ranges.js';
import { orWords } from '../js/dom.js';
import { SHY } from './hyphenate.js';
import { canRun, capitals as legible, differing, directionOf, fitOf, together } from '../js/script.js';

export function h(tag, attrs, ...kids) {
  const el = document.createElement(tag); if (tag === 'textarea' || tag === 'input') el.dir = 'auto';   // what you write runs the way of its first letter
  for (const [k, v] of Object.entries(attrs || {})) {
    if (v == null || v === false) continue;
    if (k.startsWith('on')) el.addEventListener(k.slice(2), v);
    else if (k === 'class') el.className = v;
    else el.setAttribute(k, v === true ? '' : v);
  }
  el.append(...kids.flat().filter((k) => k != null && k !== false));
  return el;
}

const TINY_GIF = 'data:image/gif;base64,R0lGODlhAQABAIAAAAAAAP///yH5BAEAAAAALAAAAAABAAEAAAIBRAA7';

// Some blocks say what they are in `type` and call themselves a plain paragraph in `kind`: the more exact one counts.
const NAMES = { para: 'p', heading: 'h', stanza: 'verse', blockquote: 'quote' }, named = (k) => NAMES[k] || k || 'p';
export const kindOf = (b) => named(b.kind) !== 'p' ? named(b.kind) : named(b.type);
export const textOf = (b) => Array.isArray(b.lines) ? b.lines.map((l) => typeof l === 'string' ? l : l.text || '').join('\n') : String(b.text || '');

// Its words, or those of its cells and its caption: they say which way it runs and what language it is in.
export const wordsOf = (b) => textOf(b).trim() ? textOf(b) : [b.headers, b.rows, b.caption].flat(3).filter(Boolean).join('\n');

// Styled runs of text[from, to). `spans` are { s, e, tag, cls, data, as }, `points` are { at, el } put between letters.
// as: what is drawn in place of those words. They stay behind it without any width, and are counted, so every mark keeps its place.
// readings are [from, to, reading]: small letters over those words, which are not the book's own and never counted.
// Of the spans, those that hold (a dash with its letter) are never cut: what else begins or ends in them stands inside.
function runsInto(parent, text, from, to, spans, points, soften, readings = []) {
  if (!spans.length && !points.length && !readings.length) {
    if (to > from) parent.append(document.createTextNode(soften(text.slice(from, to))));   // an empty line holds nothing: a place in it is after it
    return;
  }
  readings = readings.filter(([s, e]) => s >= from && e <= to && e > s); for (const [s, e] of readings) spans = [...spans.filter((q) => !q.holds || q.e <= s || q.s >= e || (q.s >= s && q.e <= e)), { s, e }];
  const cuts = new Set([from, to]);
  for (const x of spans) { if (x.s > from && x.s < to) cuts.add(x.s); if (x.e > from && x.e < to) cuts.add(x.e); }
  for (const p of points) if (p.at > from && p.at < to) cuts.add(p.at);
  const at = [...cuts].sort((a, b) => a - b);
  let over = null, held = null;                      // the reading these words stand under, and the dash they stand with
  const drop = (i) => points.filter((p) => p.at === i && !p.done).forEach((p) => { p.done = true; (held?.el || over?.el || parent).append(p.el); });
  // Words are broken over the whole stretch first, so a mark that ends inside a word does not change where it breaks.
  const soft = soften(text.slice(from, to));
  const pos = (i) => { let n = from, k = 0; while (k < soft.length && n < i) { if (soft[k] !== SHY || text.includes(SHY)) n++; k++; } return k; };
  for (let i = 0; i < at.length - 1; i++) {
    const s = at[i], e = at[i + 1];
    const on = spans.filter((q) => q.tag && !q.holds && q.s <= s && e <= q.e).sort((a, b) => a.rank - b.rank), part = soft.slice(pos(s), pos(e));
    // In small capitals some faces draw a hyphen wherever a word may be broken: those words are left whole.
    let node = document.createTextNode(on.some((x) => x.cls === 'sc' || x.cls === 'says') && !text.includes(SHY) ? part.replaceAll(SHY, '') : part);
    for (const x of on) {
      node = x.as ? h(x.tag, { class: x.cls, 'data-as': x.s === s ? x.as : null }, h('span', { 'aria-hidden': 'true' }, node)) : h(x.tag, { class: x.cls, ...x.data }, node);
    }
    if (text.includes(SHY) && on.some((x) => x.cls === 'sc' || x.cls === 'says')) entire(node, Infinity, true);
    const r = readings.find((x) => x[0] === s); if (r) parent.append((over = { el: h('ruby'), r }).el);
    const d = spans.find((q) => q.holds && q.s === s); if (d) (over?.el || parent).append((held = { el: h(d.tag, { class: d.cls }), d }).el);
    (held?.el || over?.el || parent).append(node); if (held?.d.e === e) held = null; if (over && over.r[1] === e) { over.el.append(h('rt', { 'data-x': '' }, over.r[2])); over = null; } drop(e);
  }
}

const STYLES = [['em', 'em', null, 1], ['strong', 'strong', null, 2], ['sc', 'span', 'sc', 3], ['u', 'u', null, 3], ['strike', 's', null, 3], ['mark', 'mark', 'tx-mark', 4], ['sup', 'sup', null, 3], ['sub', 'sub', null, 3]];

function spansFor(b, marks, textLen = 0, keys = null) {
  const out = [];
  for (const [key, tag, cls, rank] of STYLES) for (const [s, e] of b[key] || []) {
    const was = keys && key === 'strong' ? textOf(b).slice(s, e) : '', as = was && keys(was);
    out.push(as !== was ? { s, e, tag, cls: 'key', rank, as } : { s, e, tag, cls, rank });
  }
  // Words the machine was unsure of get a faint dotted line and point back to that part of the printed page.
  const ocr = b.ocr;
  if (ocr && ocr.reason !== 'no-text-recognised') {
    const uSpans = Array.isArray(ocr.uncertainSpans) ? ocr.uncertainSpans : [];
    const uBoxes = Array.isArray(ocr.uncertainBoxes) ? ocr.uncertainBoxes : [];
    const addUnsure = (s, e, box) => {
      const from = Math.max(0, Math.min(textLen, s)), to = Math.max(from, Math.min(textLen, e));
      if (to <= from) return;
      out.push({
        s: from, e: to, tag: 'span', cls: 'ocr-unsure', rank: 4,
        data: {
          tabindex: '0',
          'data-ocr-page': b.page != null ? String(b.page) : null,
          'data-ocr-box': Array.isArray(box) && box.length === 4 ? box.join(',') : null,
        },
      });
    };
    if (uSpans.length) uSpans.forEach((sp, i) => { if (Array.isArray(sp) && sp.length >= 2) addUnsure(sp[0], sp[1], uBoxes[i] || ocr.box || null); });
    else if (ocr.uncertain && textLen > 0) addUnsure(0, textLen, ocr.box || null);
  }
  // A printed note mark that is still among the words: it links, and counts as text.
  for (const r of b.own || []) out.push({ s: r.start, e: r.end, tag: 'a', cls: 'fnref', rank: 8, data: { href: '#', 'data-note': r.id, role: 'doc-noteref' } });
  // Marks that overlap are cut into stretches, each naming every mark on it.
  const cuts = [...new Set(marks.flatMap((m) => [m.start, m.end]))].sort((a, z) => a - z);
  for (let i = 0; i < cuts.length - 1; i++) {
    const on = marks.filter((m) => m.start <= cuts[i] && cuts[i + 1] <= m.end); if (!on.length) continue;
    const lead = on.find((m) => m.note) || on[0];
    out.push({ s: cuts[i], e: cuts[i + 1], tag: 'mark', cls: `hl k-${lead.kind || 'mark'}${on.some((m) => m.note) ? ' noted' : ''}`, rank: 9, data: { 'data-a': on.map((m) => m.id).join(' ') } });
  }
  return out;
}

// Who speaks, when a paragraph of a dialogue begins with it in capitals: SOCRATES: My dear Phaedrus.
const SAYS = /^(?=\P{Lu}*\p{Lu}{3})(\p{Lu}[\p{Lu}’' .-]{1,28})(?=:\s)/u;

// A play: a good part of its paragraphs are speeches, and begin with who speaks, in small capitals, before a point or a wide space (as the importer
// sets a table of them), or in capitals or in bold before a point. Then each speech hangs from its name, and what stands in brackets is a direction.
const CALLS = /^\p{Lu}[\p{Lu}’' -]{1,28}\.(?=\s+\S)/u, STAGE = /^\s*(?:\[[^\]]*\]|\([^)]*\))\.?\s*$/u;
// The name a paragraph begins with, or null.
function speaker(b, text) {
  const own = [...(b.sc || []), ...(b.strong || [])].find(([s, e]) => s === 0 && e < 40 && (/[.:]\s*$/.test(text.slice(0, e)) || /^(?:[.:]|\u2003)/u.test(text.slice(e)))); return own ? text.slice(0, own[1]).replace(/[.:\s]+$/, '') : CALLS.exec(text)?.[0].slice(0, -1) ?? null;
}
export function markPlay(all) {   // [[block, element], …]
  const said = all.filter(([b]) => kindOf(b) === 'p').map(([b, el]) => [b, el, textOf(b)]), speeches = new Map(said.map(([b, el, text]) => [el, speaker(b, text)]).filter(([, name]) => name)), names = new Set(speeches.values());
  if (speeches.size < 6 || speeches.size < said.length * .4 || names.size > speeches.size * .75) return false;   // they speak in turn: a list of words and their meanings has each name once
  for (const [b, el, text] of said) { el.classList.toggle('speech', speeches.has(el)); el.classList.toggle('stage', STAGE.test(text)); } return true;
}

// An opening quotation mark stands out into the margin, so that the letters stand under each other.
const OPENS = /^\s*([“"«„]|[‘'])/, hangs = (t) => { const m = OPENS.exec(t); return !m ? '' : /[‘']/.test(m[1]) ? ' quoted one' : ' quoted'; };

// A dash ends a line and does not begin one: it stands with the word before it. One that brings in a name (… upon the sea. —Hackluyt)
// stands with the name, and in a note also one that follows a quotation (“… our own wealth.”—EMERSON). From one year to another is one word.
const DASH = /(?<=\s)[—―]+["'“‘«]?[\p{L}\p{N}]|[^\s—―][—―]+|\d+–\d+[—―]*/gu, NAMED = /(?<=[\s"'”’])[—―]+["'“‘«]?[\p{L}\p{N}]|[^\s—―"'”’][—―]+|\d+–\d+[—―]*/gu;
const dashes = (text, re = DASH) => [...text.matchAll(re)].map((m) => ({ s: m.index, e: m.index + m[0].length, tag: 'span', cls: 'dash', holds: true }));

// Whoever typed a book in may have cut its long lines of verse at some seventy letters and set the rest in: that is no line of the poet's. It is so in a
// chapter where nearly every line that stands in comes after one that had no room for its first word, and some begin with a small letter. Those are drawn as the one line they are.
const FULL = 60, SMALL = /^\s*[^\p{L}]?\p{Ll}/u, bareOf = (l) => (typeof l === 'string' ? l : l.text || ''), inOf = (l) => (typeof l === 'object' && l.indent) || 0;
const overOf = (lines) => { const out = []; for (let i = 1; i < lines.length; i++) { const is = inOf(lines[i]), was = inOf(lines[i - 1]); if (is > was || (is && is === was && out.includes(i - 1))) if (bareOf(lines[i - 1]).length + 1 + /^\S*/.exec(bareOf(lines[i]).trim())[0].length > FULL) out.push(i); } return out; };
export function cutVerse(blocks) {
  let set = 0, over = 0, low = 0; for (const { lines } of blocks) if (Array.isArray(lines)) { const cut = overOf(lines); over += cut.length; low += cut.filter((i) => SMALL.test(bareOf(lines[i]))).length; set += lines.filter((l, i) => i && inOf(l) > inOf(lines[i - 1])).length; }
  return low > 0 && over >= set * .8;
}
/** Which lines of a stanza go on with the one before. A capital begins a line, unless the one before has not come to a pause. */
const goesOver = (lines) => new Set(overOf(lines).filter((i) => SMALL.test(bareOf(lines[i])) || !/[.,;:!?—–][”’"')\]]*\s*$/u.test(bareOf(lines[i - 1]))));

// If a mark ends in the middle of a word, return the offset right after the whole word so a note's sign never splits a word.
const WORD_CHAR = /[\p{L}\p{M}\p{N}]/u;
const UNSPACED_CHAR = /[\p{Script=Han}\p{Script=Hiragana}\p{Script=Katakana}\p{Script=Thai}\p{Script=Lao}\p{Script=Khmer}\p{Script=Myanmar}]/u;
function isWordJoin(t, i) {
  if (i <= 0 || i >= t.length) return false;
  const a = t[i - 1], b = t[i];
  if (UNSPACED_CHAR.test(a) || UNSPACED_CHAR.test(b)) return false;
  const w = (j) => WORD_CHAR.test(t[j]) || ((/['’]/.test(t[j]) || t[j] === SHY) && WORD_CHAR.test(t[j - 1] || '') && WORD_CHAR.test(t[j + 1] || ''));
  return w(i - 1) && w(i);
}
export function wordEndAt(text, at) {
  if (!isWordJoin(text, at)) return null;
  let i = at;
  while (isWordJoin(text, i)) i++;
  return i;
}

// b: a block. o: { cut: its chapter has lines of verse that were cut (cutVerse), marks, soften, lang: that of the chapter (a typewriter's marks are drawn as a printer's), asset(src), n, leaves: [{ at, page, label }], where a printed page begins in it,
//   keys: in the guide, where what is strong is a key, how this computer's keyboard writes it }
export function setBlock(b, o = {}) {
  const kind = kindOf(b), text = figureWords(b) ?? textOf(b), as = (t) => o.lang && t ? printed(t, b.lang || o.way?.lang || o.lang) : t, shown = as(text), marks = (o.marks || []).filter((m) => m.end > m.start && m.end <= text.length);
  const soften = kind === 'verse' || kind === 'h' || text.includes(SHY) ? (t) => t : o.soften || ((t) => t);
  const spans = spansFor(b, marks, text.length, o.keys), says = kind === 'p' && SAYS.exec(text); if (says) spans.push({ s: 0, e: says[1].length, tag: 'span', cls: 'says', rank: 3 });
  const spaced = kind === 'h' ? spacedCapitals(text) : null;
  if (spaced) {
    for (const [s, e] of spaced.wordRanges) spans.push({ s, e, tag: 'span', cls: 'sp-word', holds: true });
    for (const at of spaced.spaces) spans.push({ s: at, e: at + 1, tag: 'span', cls: 'sp-zero', rank: 5 });
  }
  spans.push(...dashes(shown));
  const points = (b.refs || []).map((r, i, all) => ({ at: r.at, el: h('a', { class: 'fnref' + (all[i - 1]?.at === r.at ? ' also' : /[.,]/.test(text[r.at - 1] || '') ? ' snug' : ''), href: '#', 'data-x': '', 'data-note': r.id, role: 'doc-noteref', 'aria-label': 'Note ' + (r.mark || '') }, r.mark || '*') }));
  for (const l of o.leaves || []) points.push({ at: Math.min(l.at, text.length), el: h('button', { type: 'button', class: 'leaf-no', tabindex: '-1', 'data-x': '', 'data-leaf': l.page, title: 'The printed page (O)', 'aria-label': `Page ${l.label} as it was printed` }, 'p.\u00a0' + l.label) });
  for (const m of marks) {
    if (m.cont) continue;
    const end = wordEndAt(text, m.end);
    if (end != null) points.push({ at: end, el: h('span', { class: 'mark-sign', 'data-x': '', 'data-sign': m.id }) });
  }
  const put = (el, from = 0, to = text.length) => { points.filter((p) => p.at === from && !p.done).forEach((p) => { p.done = true; el.append(p.el); }); runsInto(el, shown, from, to, spans, points, soften, b.ruby); return el; };
  let el;
  if (kind === 'h') {
    const headText = spaced ? spaced.joined : text;
    el = put(h('h' + Math.min(6, Math.max(2, (b.level || 2))), {
      class: 'blk blk-h' + (b.foundHeading ? ' found-ch' : '') + (capitals(headText) ? ' capitals' : ''),
      'aria-level': Math.min(6, Math.max(2, (b.level || 2)) + 1),
      ...(spaced ? { 'aria-label': spaced.joined } : null),
      ...legible(headText),
    }));
  }
  else if (kind === 'verse') {
    el = h('div', { class: 'blk stanza' + (text.split('\n').length > 11 ? ' long' : '') });
    let from = 0; const over = o.cut && Array.isArray(b.lines) ? goesOver(b.lines) : null;
    text.split('\n').forEach((line, i) => {
      if (over?.has(i)) { const on = el.lastElementChild; on.append(h('br', { hidden: true }), h('span', { 'data-x': '' }, ' ')); put(on, from, from + line.length); from += line.length + 1; return; }
      const src = Array.isArray(b.lines) ? b.lines[i] : null, own = /^[ \u00A0\t]*/.exec(line)[0].length;
      const indent = src && typeof src === 'object' && src.indent != null ? src.indent : Math.min(6, own / 2);
      el.append(put(h('span', { class: 'line' + hangs(shown.slice(from, from + line.length)), style: indent ? `--in:${indent}` : null }), from, from + line.length));
      from += line.length + 1;
    });
  } else if (kind === 'quote') {
    el = put(h('blockquote', { class: 'blk blk-quote' }));
    if (b.attribution) el.append(h('footer', { class: 'attribution', 'data-x': '' }, as(b.attribution)));
  } else if (kind === 'speech') {
    el = h('p', { class: 'blk speech' });
    if (b.speaker) el.append(h('span', { class: 'speaker', 'data-x': '' }, as(b.speaker) + ' '));
    put(el);
  } else if (kind === 'letter') {
    el = h('div', { class: 'blk letter' });
    // Its date, its greeting and its signature are among its lines, or beside them. The same words may stand in the letter
    // itself: the first are its date and its greeting, the last its signature.
    const said = text.split('\n'), lines = said.map((l) => l.trim()), known = new Map(), beside = { dateline: [], salutation: [], signature: [] };
    for (const k in beside) for (const v of String(b[k] || '').split('\n').map((l) => l.trim()).filter(Boolean)) { const i = k === 'signature' ? lines.lastIndexOf(v) : lines.indexOf(v); if (i < 0) beside[k].push(v); else if (!known.has(i)) known.set(i, k); }
    const side = (k) => el.append(...beside[k].map((v) => h('div', { class: k, 'data-x': '' }, as(k === 'salutation' ? v : v.replaceAll(SHY, '')))));
    side('dateline'); side('salutation');
    let from = 0, begun = false;
    for (const [i, p] of said.entries()) { const k = known.get(i), cls = k || (!p.trim() ? 'gap' : begun ? 'para' : 'para begins'); begun ||= cls === 'para begins'; const line = put(h('span', { class: 'line ' + cls }), from, from + p.length); if (k && k !== 'salutation') entire(line, Infinity, text.includes(SHY)); el.append(line); from += p.length + 1; }
    side('signature');
  } else if (kind === 'pdf-page' && b.picture) {   // among typed pages: the page itself, or the picture on it (crop), drawn when you come near (original.js)
    el = h('figure', { class: 'blk plate sized leaf-plate' + (b.crop ? ' part' : ''), style: `--pic-w:${b.width * 1.4}px;--pic-form:${(b.width / b.height).toFixed(4)}` }, h('button', { type: 'button', 'data-leaf': b.page, 'data-part': b.crop ? b.crop.join(' ') : null, 'aria-label': b.crop ? `Picture on page ${b.pageLabel || b.page}${b.alt ? ': ' + b.alt.slice(0, 300) : ''}` : `Page ${b.pageLabel || b.page} as it was printed` }));
  } else if (kind === 'pdf-page') el = h('div', { class: 'blk scanned' }, h('button', { type: 'button', 'data-leaf': b.page, 'aria-label': 'Page ' + (b.pageLabel || b.page) }, b.pageLabel || b.page));
  else if (kind === 'image') {
    const room = b.width > 0 && b.height > 0 ? `--pic-w:${b.width}px;--pic-form:${(b.width / b.height).toFixed(4)}` : null;
    if (o.measure) {
      const pic = h('img', {
        src: TINY_GIF,
        alt: '',
        ...(room ? { width: b.width, height: b.height } : { style: 'width:100%;height:calc(var(--pic-h) * 0.72);' }),
      });
      el = h('figure', { class: 'blk plate' + (room ? ' sized' : ''), style: room }, pic, b.caption ? put(h('figcaption')) : null);
    } else {
      const src = o.asset ? o.asset(b.src) : b.src, bring = globalThis.__alexandriaLoadImage;   // the app's own fetch, which carries the archive's key
      const pic = orWords(h('img', { src: bring ? null : src, alt: b.alt || '', width: b.width, height: b.height, loading: bring ? null : 'lazy', decoding: 'async' }), b.alt); bring?.(pic, src);
      // It has its room before it has come: a picture above the place you go to does not push you away from it.
      // A photograph taken upright may lie on its side in the file: its real shape is known once it is there.
      pic.addEventListener('load', () => { const { naturalWidth: w, naturalHeight: t } = pic; if (room && w && t && Math.abs(w / t / (b.width / b.height) - 1) > .02) { el.style.setProperty('--pic-w', w + 'px'); el.style.setProperty('--pic-form', (w / t).toFixed(4)); } }, { once: true });
      // There is more of it to see than the column shows: it can be brought nearer (plate.js). An ornament stays an ornament.
      const drawn = /\.svgz?$/i.test(b.src || '');
      pic.addEventListener('load', () => { if (drawn ? !(b.width > 0 && b.width < 200) : Math.max(pic.naturalWidth, pic.naturalHeight) > 640) { if (drawn) pic.dataset.drawn = ''; pic.tabIndex = 0; pic.setAttribute('role', 'button'); pic.setAttribute('aria-haspopup', 'dialog'); if (!b.alt) pic.setAttribute('aria-label', b.caption || 'Picture'); } });
      el = h('figure', { class: 'blk plate' + (room ? ' sized' : ''), style: room }, pic, b.caption ? put(h('figcaption')) : null);
    }
  } else if (kind === 'table') {
    let at = 0;
    const cell = (c, tag) => {
      const el = h(tag, { dir: directionOf(String(c)) });
      el._cell = at;
      put(el, at, at + String(c).length);
      at += String(c).length + 1;
      return el;
    };
    const row = (cells, tag) => h('tr', null, cells.map(c => cell(c, tag)));
    el = h('figure', { class: 'blk table', tabindex: '0' }, h('table', null,
      b.caption ? cell(b.caption, 'caption') : null,
      b.headers?.length ? h('thead', null, b.headers.map((r) => row(r, 'th'))) : null,
      h('tbody', null, (b.rows || []).map((r) => row(r, 'td')))));
  } else if (kind === 'break') el = h('div', { class: 'blk break' + (text ? '' : ' bare'), role: 'separator' }, text ? put(h('span')) : '');
  else {
    el = put(h('p', { class: 'blk' + hangs(shown) }));
  }
  if (text.includes(SHY)) el.dataset.shy = 'own';
  turn(el, b, o.way);
  if (b.breaks) el.classList.add('broken');   // its line breaks were typed, and stay
  if (b.id) el.dataset.block = b.id;
  el._text = kind === 'pdf-page' ? '' : text;   // what cannot be marked by its letters
  // The number goes in front: after the last word it makes Chromium justify the last line too.
  if (!o.measure && o.n != null && !['h', 'break', 'image', 'pdf-page', 'table'].includes(kind)) el.prepend(h('span', { class: 'pn', 'data-x': '', 'aria-hidden': 'true' }, String(o.n)));
  return el;
}

// Words set wholly in capitals, as old books name their chapters: they are given room between the letters, and a smaller size (.capitals).
export const capitals = (text) => /\p{Lu}[^\p{L}]*\p{Lu}/u.test(text) && !/[\p{Ll}\p{Lo}]/u.test(text);

// A scanned heading set in letter-spaced capitals ("M A R L O W", "A N N A  G R E Y"):
// nothing but single capitals with one space between each (at least three letters; two or more spaces stay a word space).
export function spacedCapitals(text) {
  const s = String(text || '');
  const trimmed = s.trim();
  if (!trimmed) return null;
  const groups = trimmed.split(/[ \u00A0]{2,}/);
  if (!groups.every((g) => /^\p{Lu}(?:[ \u00A0]\p{Lu})*$/u.test(g))) return null;
  const letters = groups.reduce((n, g) => n + Math.ceil(g.length / 2), 0);
  if (letters < 3 || !groups.some((g) => g.length >= 3)) return null;
  const lead = s.length - s.trimStart().length;
  const spaces = [];
  const extraSpaces = [];
  const words = [];
  const wordRanges = [];
  let pos = lead;
  for (let gi = 0; gi < groups.length; gi++) {
    const g = groups[gi];
    let w = '';
    for (let i = 0; i < g.length; i++) {
      if (i % 2 === 1) spaces.push(pos + i);
      else w += g[i];
    }
    words.push(w);
    if (g.length > 1) wordRanges.push([pos, pos + g.length]);
    pos += g.length;
    if (gi + 1 < groups.length) {
      const sep = /^[ \u00A0]{2,}/.exec(s.slice(pos));
      const len = sep ? sep[0].length : 0;
      for (let k = 1; k < len; k++) extraSpaces.push(pos + k);
      pos += len;
    }
  }
  return { spaces, extraSpaces, wordRanges, joined: words.join(' ') };
}

/** Writes on a block which way it runs and in what language: what is stored with it, or what the paragraphs round it say (way). */
export function turn(el, b, way) {
  const lang = b.lang || way?.lang, dir = b.dir && canRun(b.dir, wordsOf(b)) ? b.dir : way?.dir;
  if (lang) el.lang = lang; else el.removeAttribute('lang');
  if (dir) el.dir = dir; else el.removeAttribute('dir');
}

// The opening of a chapter: its number, its name, then the text. Nothing else stands between them.
// The first page of a book also says whose it is and what it is called, above, unless the book says so there itself (bookOn).
// Where it brings a picture of its own, that is its opening, and none is drawn (theirs).
export const theirs = (blocks) => { const i = blocks.findIndex((b) => !['h', 'image'].includes(b.kind || 'p')); return blocks.slice(0, i < 0 ? 1 : i).some((b) => b.kind === 'image'); };
export function bookOn(book, { blocks }, title) {
  const plain = (s) => (s || '').toLowerCase().replace(/[^\p{L}\p{N}]+/gu, ''), [, main = book?.title?.trim(), rest] = /^(.{3,}?)[;:]\s+(.+)$/su.exec(book?.title?.trim() || '') || [], name = plain(main); if (!name || theirs(blocks)) return null;
  if (blocks.slice(0, 8).some((b) => { const t = plain(textOf(b)); return t.length < 160 && t.startsWith(name); })) return null;
  return { by: book.author, ...(plain(title) !== name && plain(title) !== plain(book.title) && { main, rest }) };
}
// A sign as wide as it is high is so in every face: the theme's own width of a letter is not asked.
const SIGN = /[\p{sc=Han}\p{sc=Hira}\p{sc=Kana}]/gu, fitted = (name) => `--fit: ${fitOf(name)}` + ((name.match(SIGN)?.length || 0) > [...name].length / 2 ? '; --title-face: .465' : '');
const lined = (name) => together(name).map(([s, one]) => one ? h('span', { class: 'one' }, s) : s);
export function setOpening({ label, title, lang, way, book, drawn = true, bookHref = null, onBookOpen = null, scanTitle = false }) {
  if (lang) [label, title] = [label, title].map((x) => x && printed(x, way?.lang || lang));
  const same = label && title && label.trim().toLowerCase() === title.trim().toLowerCase();
  const name = title || label || '', caps = capitals(name);
  const linked = (nodes) => (bookHref ? [h('a', {
    class: 'book-title-link',
    href: bookHref,
    onclick: (e) => {
      if (e.button || e.ctrlKey || e.metaKey || e.altKey || e.shiftKey) return;
      if (getSelection && !getSelection().isCollapsed) { e.preventDefault(); return; }
      if (onBookOpen) { e.preventDefault(); onBookOpen(); }
    },
  }, ...nodes)] : nodes);
  return h('header', { class: 'text-head' + (label && !same ? '' : ' unnumbered'), style: fitted(name), ...way },
    drawn ? h('div', { class: 'opens', 'aria-hidden': 'true' }) : null,
    book?.by ? h('div', { class: 'chap label book-by', 'data-x': '' }, book.by) : null,
    book?.main ? h('div', { class: 'book-title' + (capitals(book.main) ? ' capitals' : ''), 'data-x': '', style: fitted(book.main), ...legible(book.main) }, ...linked(lined(book.main))) : null,
    book?.rest ? h('div', { class: 'book-rest', 'data-x': '' }, book.rest) : null,
    label && !same ? h('div', { class: 'chap label' }, label) : null,
    h('h1', { class: 'text-title' + (caps ? ' capitals' : ''), 'aria-level': 2, ...legible(name) }, ...(scanTitle ? linked(lined(name)) : lined(name))));
}
// In small capitals some faces draw a hyphen wherever a word may be broken: there words are left whole. So in the first words,
// and in the date and the signature of a letter. Soft hyphens of the book's own are letters of its text: they stay, unseen.
const lettersOf = (el) => document.createTreeWalker(el, NodeFilter.SHOW_TEXT, (n) => (n.parentElement.closest('[data-x]') ? NodeFilter.FILTER_REJECT : NodeFilter.FILTER_ACCEPT));
function entire(el, left = Infinity, own = el.dataset.shy === 'own') {
  const walk = lettersOf(el), all = [], upTo = (s) => { let i = 0; for (; i < s.length && left > 0; i++) if (own || s[i] !== SHY) left--; return i; };
  for (let n; left > 0 && (n = walk.nextNode());) { const i = upTo(n.data); if (!n.parentNode.hidden) all.push([n, n.data.slice(0, i), n.data.slice(i)]); }
  for (const [n, s, rest] of all) if (s.includes(SHY)) { if (own) n.replaceWith(...s.split(SHY).flatMap((x, i) => i ? [h('span', { hidden: '' }, SHY), x] : [x]).concat(rest).filter((x) => x !== '')); else n.data = s.replaceAll(SHY, '') + rest; }
}
// A drop capital is never wrapped in a mark: lift its initial (and any space after a one-letter word) out before any mark that covers it.
const DROP_LEAD = /^\p{Lu}\p{M}*(?:[’'][ \u00A0]*|[ \u00A0]+)?/u;
export function dropSkip(el) {
  if (!el?.matches?.('p.drop')) return 0;
  return DROP_LEAD.exec(el._text || '')?.[0].length || 0;
}
function passInitial(el) {
  const skip = dropSkip(el); if (!skip) return;
  const own = el.dataset.shy === 'own';
  for (let guard = 0; guard < 16; guard++) {
    const walk = lettersOf(el); let at = 0, hit = null;
    for (let n; at < skip && (n = walk.nextNode());) {
      const len = own ? n.data.length : n.data.replaceAll(SHY, '').length;
      const mark = n.parentElement?.closest('mark.hl, mark.tx-mark');
      if (len && mark && el.contains(mark)) {
        let k = 0, left = skip - at;
        for (; k < n.data.length && left > 0; k++) if (own || n.data[k] !== SHY) left--;
        hit = { mark, n, k }; break;
      }
      at += len;
    }
    if (!hit) break;
    const { mark, n, k } = hit, r = document.createRange();
    r.setStart(mark, 0); r.setEnd(n, k);
    const frag = r.extractContents();
    mark.before(frag);
    while (mark.firstChild?.nodeType === 1 && !mark.firstChild.matches('[data-x]') && !mark.firstChild.childNodes.length) mark.firstChild.remove();
    if (!mark.childNodes.length) mark.remove();
  }
}
export function opening(el, ...is) {
  el.classList.add(...is);
  if (el.matches('p') && is.includes('drop')) passInitial(el);
  if (el.matches('p') && is.includes('first')) lead(el);
}
// A chapter begins in small capitals, after its first letter. Old books have those words in capitals (CERTAINLY that man was): then it is
// those. Not a number (IV. Of), not initials (J. R.), and not what is in capitals to its end.
const LED = /^\P{L}{0,3}\p{Lu}[\p{Lu}\p{M}’'-]*(?:,? \p{Lu}[\p{Lu}\p{M}’'-]*)*(?![\p{L}\p{M}])/u;
export function led(text) {
  const run = LED.exec(text)?.[0].replace(/(?:,? \p{Lu})+$/u, ''), from = run?.search(/\p{L}/u); if (!run || run.length > 60 || !/^\p{Lu}(?:\p{Lu}|[ ’']\p{Lu}{2})/u.test(run.slice(from)) || capitals(text)) return null;
  return /^[IVXLCDM]+$/.test(run.slice(from)) && /^[.)]/.test(text.slice(run.length)) ? null : [from + 1, run.length];
}
// Otherwise its first five, and fewer when a sentence ends before, or, behind the second, a part of one: Call me Ishmael. The phantoms, for so
// they then seemed. Long words make fewer: left whole, they would drive the words of a narrow first line apart. A name goes in as a whole or not
// at all (When on board H.M.S. Beagle), and what is short for something (Mr. Bennet, J. R. Smith) ends nothing.
const WORD = /[\p{L}\p{N}\p{M}][^\s—―]*/gu, SHORT = /^(?:(?:\p{L}\.)*\p{L}|[ivxlcdm]+|m(?:rs?|me|lle|essrs)|dr|st|sect?|prof|rev|hon|capt|col|gen|lieut|lt|sgt|vol|ch(?:ap)?)\.$/iu, ENDS = /[.!?…][”’"')\]]*$/u, PAUSE = /[,;:][”’"')\]]*$/u;
export function begins(text) {
  const own = led(text); if (own) return own; const a = text.search(/\p{L}/u); if (a < 0 || a > 6 || capitals(text) || /[\n]/.test(text.slice(0, a))) return null;
  const ends = [], large = /^\p{Lu}/u; for (const { 0: w, index } of text.slice(a).matchAll(WORD)) {
    if (ends.length === 5 || /\p{Lo}/u.test(w) || (ends.length && index + w.length > 25)) { while (large.test(w) && ends.length > 1 && large.test(ends.at(-1)[1])) ends.pop(); break; }
    ends.push([a + index + w.replace(/[^\p{L}\p{N}\p{M}]+$/u, '').length, w]); const end = a + index + w.length;
    if ((ENDS.test(w) && !SHORT.test(w)) || (ends.length > 1 && (PAUSE.test(w) || /[—―]/.test(text[end] || '')))) break;
  }
  const to = ends.at(-1)?.[0] || 0, from = /\p{Lu}/u.test(text[a]) ? a + 1 : a; return to > from ? [from, to] : null;
}
function lead(el) {
  const text = el._text || '', [from, to] = begins(text) || []; if (!to || el.querySelector('.says')) return; entire(el, to); const cls = 'led' + (led(text) ? ' caps' : '');
  const walk = lettersOf(el), all = []; for (let n, at = 0; at < to && (n = walk.nextNode()); at += n.data.length) all.push([n, at]);
  for (const [n, at] of all) { const a = Math.max(from - at, 0), b = Math.min(to - at, n.data.length); if (b <= a) continue; const own = a ? n.splitText(a) : n; if (b - a < own.data.length) own.splitText(b - a); const s = h('span', { class: cls }); own.replaceWith(s); s.append(own); }
}
// Where the text itself begins: only prose long enough to carry it takes a large first letter, and only a letter that
// stands alone (no quotation mark before it, no comma after it, which would grow with it).
export function markOpening(blocks) {
  let first = blocks.find((el) => el.matches('p.blk:not(.speech), .stanza')); if (!first || blocks.slice(0, blocks.indexOf(first)).some((el) => el.matches('p.speech, .pdf-page'))) return;   // a scene that opens with a speech, or a mid-book OCR page before earlier pages are read
  if (first.matches('.stanza') && first.querySelectorAll('.line').length > 5) first.classList.add('long');   // else the name would stand alone on its page
  // What stands over it, a motto or a few verses, is not where it begins.
  const at = blocks.indexOf(first), i = blocks.findIndex((el, i) => i >= at && el.matches('p.blk:not(.speech)') && el._text.length > 220), above = i < 0 ? [] : blocks.slice(at, i);
  if (above.length && above.length < 9 && above.some((el) => el.matches('.stanza, .blk-quote')) && above.every((el) => el.matches('.stanza, .blk-quote, .attribution, .break') || (el._text?.length || 0) < 90)) first = blocks[i];
  const drop = !blocks.slice(0, blocks.indexOf(first)).some((el) => el.matches('.plate')) && first.matches('p') && first._text.length > 220 && /^\p{Lu}[\p{L} ’']/u.test(first._text);
  opening(first, 'first', ...(drop ? ['drop'] : []));
}

// A footnote, beside its line or under it.
export function setNote(f, o = {}) {
  const paras = f.paragraphs || [f.text || ''], as = (t, lang) => o.lang ? printed(t, lang || o.lang) : t, page = o.page || {}, [first] = differing([paras.join('\n')], page), own = { dir: page.dir, ...first }, ways = differing(paras, { ...page, ...own });
  return h('aside', { class: 'fnote', 'data-note': f.id, role: 'doc-footnote', ...own },
    paras.map((p, i) => { const el = h('p', { class: 'fpara' + (p.includes('\n') ? ' broken' : ''), ...ways[i] });
      if (i === 0) el.append(h('span', { class: 'fnmark', 'data-x': '' }, (f.mark || '*') + ' '));
      const pick = (k) => { const v = f[k]; return v && Array.isArray(v[i]) && Array.isArray(v[i][0]) ? v[i] : i === 0 && v && typeof v[0]?.[0] === 'number' ? v : []; };
      const shown = as(p, ways[i]?.lang || own.lang);
      runsInto(el, shown, 0, p.length, [...spansFor({ em: pick('em'), strong: pick('strong'), sc: pick('sc'), u: pick('u'), strike: pick('strike'), mark: pick('highlight'), sup: pick('sup'), sub: pick('sub') }, []), ...dashes(shown, NAMED)], [], o.soften || ((t) => t), pick('ruby'));
      return el; }));
}

// ---- the marks of a typewriter ----
// The marks of a typewriter, shown as a printer sets them: " and ' as “ ” ‘ ’, and 1803-1882 as 1803–1882. Only the page is drawn with them. The book keeps
// its own letters, and since one mark stands for one mark no place in the text moves. Where it is not certain what a mark is
// (feet and inches, a mark between two spaces) it stays as it was.
const CLIPPED = /^(?:tis|twas|twere|twill|twould|twon|tisn|twasn|em|er|im|til|till|cause|bout|round|neath|tween|twixt|gainst|mong|mongst|mid|midst|cos|coz|fraid|spect|nother|stead|scuse|change|igh|d|ll|ve|s|re|t|n)(?![\p{L}\p{N}])/iu;
const LETTER = /[\p{L}\p{N}]/u, BEFORE = /[\s([{<\u2010-\u2015\-/*_“‘«„¿¡]/u, CLOSED = /\S'(?![\p{L}\p{N}])/u;

// From one year or page to another. Not a date (2026-12-23, 1999-05), a part (F-16, 3-ply), a long number or that of a telephone (555-1234).
const SPAN = /(?<![\p{L}\p{N}.,/\-])(\d{1,4})-(\d{1,4})(?![\p{L}\p{N}/\-]|[.,]\d)(?=(\s*B\.?\s?C)?)/gu;
function goesOn(a, b, before) {
  const more = b.length - a.length, to = more < 0 ? a.slice(0, -b.length) + b : b;   // 1854-5 goes to 1855
  if (more > 1 || (more === 1 && a.length === 3 && !(a > '8' && b < '2'))) return false;
  return +to > +a || (!more && (a.length > 2 || !!before));                    // 429-347, before Christ
}

// Whether the next mark after this one closes what was said: then this one, after a number, stands for inches ("He was 6' 2" tall.").
const shuts = (text, i) => { const n = text.indexOf('"', i + 1); return n > 0 && !BEFORE.test(text[n - 1]); };

export function printed(text, lang = 'en') {
  if (text.includes('-')) text = text.replace(SPAN, (m, a, b, before) => goesOn(a, b, before) ? a + '–' + b : m);
  if (!/["']/.test(text)) return text;
  const english = /^en\b/i.test(lang || 'en'), out = text.split(''); let double = 0, single = 0, begun = 0;
  for (let i = 0; i < out.length; i++) {
    const c = text[i]; if (c === '“') double++; else if (c === '”') double = Math.max(0, double - 1);
    if (c !== '"' && c !== "'") continue;
    const before = out[i - 1] || ' ', after = text[i + 1] || ' ', starts = BEFORE.test(before), dash = /[\u2010-\u2015]/u.test(after), ends = dash || /[\s)\]}]/u.test(after);
    if (c === "'") {
      if (/\s/.test(before) && /\s/.test(after)) continue;                                    // nobody can say to which of the two it belongs
      if (/\p{L}/u.test(before) && LETTER.test(after)) { out[i] = '’'; continue; }
      if (!english) { if (starts) begun++; else if (begun) begun--; else if (/\p{L}/u.test(before)) out[i] = '’'; continue; }   // l'eau and un po', everywhere; other marks differ from language to language
      if (/\d/.test(before) && !single) { if (after === 's') out[i] = '’'; continue; }        // 6' 2, but the 1860's
      if (!starts) { out[i] = '’'; if (single && !LETTER.test(after)) single--; continue; }
      const rest = text.slice(i + 1);   // a word that has lost its first letters: a known one, or a small letter with no closing mark to come
      if (/^\d\d(?!\d|'(?!\p{L}))/u.test(rest) || CLIPPED.test(rest) || (/^\p{Ll}/u.test(rest) && !CLOSED.test(rest)) || (ends && !dash)) out[i] = '’'; else { out[i] = '‘'; single++; }
      continue;
    }
    if (!english || (/\d/.test(before) && (!double || shuts(text, i))) || (/\s/.test(before) && ends && !dash && !double)) continue;   // 6' 2"
    if (starts && (!ends || (dash && !double)) && !(double && /[\u2010-\u2015-]/u.test(before) && !LETTER.test(after))) { out[i] = '“'; double++; } else { out[i] = '”'; double = Math.max(0, double - 1); }
  }
  return out.join('');
}
