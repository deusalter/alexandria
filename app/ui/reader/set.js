// Sets a book's blocks as a page. Takes the shapes the importers write and returns elements; knows nothing of
// themes, servers or scrolling. The text of a block is never changed: `el._text` is the book's, letter for letter.
import { capitals } from '../js/script.js';
import { SHY } from './hyphenate.js';
import { canRun, differing, directionOf } from '../js/script.js';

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

// Some blocks say what they are in `type` and call themselves a plain paragraph in `kind`: the more exact one counts.
const NAMES = { para: 'p', heading: 'h', stanza: 'verse', blockquote: 'quote' }, named = (k) => NAMES[k] || k || 'p';
export const kindOf = (b) => named(b.kind) !== 'p' ? named(b.kind) : named(b.type);
export const textOf = (b) => Array.isArray(b.lines) ? b.lines.map((l) => typeof l === 'string' ? l : l.text || '').join('\n') : String(b.text || '');

// Its words, or those of its cells and its caption: they say which way it runs and what language it is in.
export const wordsOf = (b) => textOf(b).trim() ? textOf(b) : [b.headers, b.rows, b.caption].flat(3).filter(Boolean).join('\n');

// Styled runs of text[from, to). `spans` are { s, e, tag, cls, data, as }, `points` are { at, el } put between letters.
// as: what is drawn in place of those words. They stay behind it without any width, and are counted, so every mark keeps its place.
// readings are [from, to, reading]: small letters over those words, which are not the book's own and never counted.
function runsInto(parent, text, from, to, spans, points, soften, readings = []) {
  readings = readings.filter(([s, e]) => s >= from && e <= to && e > s); for (const [s, e] of readings) spans = [...spans, { s, e }];
  const cuts = new Set([from, to]);
  for (const x of spans) { if (x.s > from && x.s < to) cuts.add(x.s); if (x.e > from && x.e < to) cuts.add(x.e); }
  for (const p of points) if (p.at > from && p.at < to) cuts.add(p.at);
  const at = [...cuts].sort((a, b) => a - b);
  let over = null;                                   // the reading these words stand under
  const drop = (i) => points.filter((p) => p.at === i && !p.done).forEach((p) => { p.done = true; (over?.el || parent).append(p.el); });
  // Words are broken over the whole stretch first, so a mark that ends inside a word does not change where it breaks.
  const soft = soften(text.slice(from, to));
  const pos = (i) => { let n = from, k = 0; while (k < soft.length && n < i) { if (soft[k] !== SHY || text.includes(SHY)) n++; k++; } return k; };
  for (let i = 0; i < at.length - 1; i++) {
    const s = at[i], e = at[i + 1];
    const on = spans.filter((q) => q.tag && q.s <= s && e <= q.e).sort((a, b) => a.rank - b.rank), part = soft.slice(pos(s), pos(e));
    // In small capitals some faces draw a hyphen wherever a word may be broken: those words are left whole.
    let node = document.createTextNode(on.some((x) => x.cls === 'sc') && !text.includes(SHY) ? part.replaceAll(SHY, '') : part);
    for (const x of on) {
      node = x.as ? h(x.tag, { class: x.cls, 'data-as': x.s === s ? x.as : null }, h('span', { 'aria-hidden': 'true' }, node)) : h(x.tag, { class: x.cls, ...x.data }, node);
    }
    if (text.includes(SHY) && on.some((x) => x.cls === 'sc')) entire(node, Infinity, true);
    const r = readings.find((x) => x[0] === s); if (r) parent.append((over = { el: h('ruby'), r }).el);
    (over?.el || parent).append(node); if (over && over.r[1] === e) { over.el.append(h('rt', { 'data-x': '' }, over.r[2])); over = null; } drop(e);
  }
}

const STYLES = [['em', 'em', null, 1], ['strong', 'strong', null, 2], ['sc', 'span', 'sc', 3]];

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

// b: a block. o: { marks, soften, asset(src), n, leaves: [{ at, page, label }], where a printed page begins in it,
//   keys: in the guide, where what is strong is a key, how this computer's keyboard writes it }
export function setBlock(b, o = {}) {
  const kind = kindOf(b), text = textOf(b), marks = (o.marks || []).filter((m) => m.end > m.start && m.end <= text.length);
  const soften = kind === 'verse' || kind === 'h' || text.includes(SHY) ? (t) => t : o.soften || ((t) => t);
  const spans = spansFor(b, marks, text.length, o.keys);
  const points = (b.refs || []).map((r) => ({ at: r.at, el: h('a', { class: 'fnref', href: '#', 'data-x': '', 'data-note': r.id, role: 'doc-noteref', 'aria-label': 'Note ' + (r.mark || '') }, r.mark || '*') }));
  for (const l of o.leaves || []) points.push({ at: Math.min(l.at, text.length), el: h('button', { type: 'button', class: 'leaf-no', tabindex: '-1', 'data-x': '', 'data-leaf': l.page, title: 'The printed page (O)', 'aria-label': `Page ${l.label} as it was printed` }, 'p. ' + l.label) });
  const put = (el, from = 0, to = text.length) => { points.filter((p) => p.at === from && !p.done).forEach((p) => { p.done = true; el.append(p.el); }); runsInto(el, text, from, to, spans, points, soften, b.ruby); return el; };
  let el;
  if (kind === 'h') el = put(h('h' + Math.min(6, Math.max(2, (b.level || 2))), { class: 'blk blk-h', 'aria-level': Math.min(6, Math.max(2, (b.level || 2)) + 1), ...capitals(text) }));
  else if (kind === 'verse') {
    el = h('div', { class: 'blk stanza' });
    let from = 0;
    text.split('\n').forEach((line, i) => {
      const src = Array.isArray(b.lines) ? b.lines[i] : null, own = /^[ \u00A0\t]*/.exec(line)[0].length;
      const indent = src && typeof src === 'object' && src.indent != null ? src.indent : Math.min(6, own / 2);
      el.append(put(h('span', { class: 'line', style: indent ? `--in:${indent}` : null }), from, from + line.length));
      from += line.length + 1;
    });
  } else if (kind === 'quote') {
    el = put(h('blockquote', { class: 'blk blk-quote' }));
    if (b.attribution) el.append(h('footer', { class: 'attribution', 'data-x': '' }, b.attribution));
  } else if (kind === 'speech') {
    el = h('p', { class: 'blk speech' });
    if (b.speaker) el.append(h('span', { class: 'speaker', 'data-x': '' }, b.speaker + ' '));
    put(el);
  } else if (kind === 'letter') {
    el = h('div', { class: 'blk letter' });
    // Its date, its greeting and its signature are among its lines, or beside them. The same words may stand in the letter
    // itself: the first are its date and its greeting, the last its signature.
    const said = text.split('\n'), lines = said.map((l) => l.trim()), known = new Map(), beside = { dateline: [], salutation: [], signature: [] };
    for (const k in beside) for (const v of String(b[k] || '').split('\n').map((l) => l.trim()).filter(Boolean)) { const i = k === 'signature' ? lines.lastIndexOf(v) : lines.indexOf(v); if (i < 0) beside[k].push(v); else if (!known.has(i)) known.set(i, k); }
    const side = (k) => el.append(...beside[k].map((v) => h('div', { class: k, 'data-x': '' }, k === 'salutation' ? v : v.replaceAll(SHY, ''))));
    side('dateline'); side('salutation');
    let from = 0, begun = false;
    for (const [i, p] of said.entries()) { const k = known.get(i), cls = k || (!p.trim() ? 'gap' : begun ? 'para' : 'para begins'); begun ||= cls === 'para begins'; const line = put(h('span', { class: 'line ' + cls }), from, from + p.length); if (k && k !== 'salutation') entire(line, Infinity, text.includes(SHY)); el.append(line); from += p.length + 1; }
    side('signature');
  } else if (kind === 'pdf-page') el = h('div', { class: 'blk scanned' }, h('button', { type: 'button', 'data-leaf': b.page, 'aria-label': 'Page ' + (b.pageLabel || b.page) }, b.pageLabel || b.page));
  else if (kind === 'image') {
    const src = o.asset ? o.asset(b.src) : b.src, bring = globalThis.__alexandriaLoadImage;   // the app's own fetch, which carries the archive's key
    const pic = h('img', { src: bring ? null : src, alt: b.alt || '', width: b.width, height: b.height, loading: bring ? null : 'lazy', decoding: 'async' }); bring?.(pic, src);
    // It has its room before it has come: a picture above the place you go to does not push you away from it.
    // A photograph taken upright may lie on its side in the file: its real shape is known once it is there.
    pic.addEventListener('load', () => { const { naturalWidth: w, naturalHeight: t } = pic; if (room && w && t && Math.abs(w / t / (b.width / b.height) - 1) > .02) { el.style.setProperty('--pic-w', w + 'px'); el.style.setProperty('--pic-form', (w / t).toFixed(4)); } }, { once: true });
    const room = b.width > 0 && b.height > 0 ? `--pic-w:${b.width}px;--pic-form:${(b.width / b.height).toFixed(4)}` : null;
    // There is more of it to see than the column shows: it can be brought nearer (plate.js). An ornament stays an ornament.
    const drawn = /\.svgz?$/i.test(b.src || '');
    pic.addEventListener('load', () => { if (drawn ? !(b.width < 200) : Math.max(pic.naturalWidth, pic.naturalHeight) > 640) { if (drawn) pic.dataset.drawn = ''; pic.tabIndex = 0; pic.setAttribute('role', 'button'); pic.setAttribute('aria-haspopup', 'dialog'); if (!b.alt) pic.setAttribute('aria-label', b.caption || 'Picture'); } });
    el = h('figure', { class: 'blk plate' + (room ? ' sized' : ''), style: room }, pic, b.caption ? h('figcaption', { 'data-x': '' }, b.caption) : null);
  } else if (kind === 'table') {
    const row = (cells, tag) => h('tr', null, cells.map((c) => h(tag, { dir: directionOf(String(c)) }, c)));
    el = h('figure', { class: 'blk table', tabindex: '0' }, h('table', null,
      b.caption ? h('caption', { 'data-x': '' }, b.caption) : null,
      b.headers?.length ? h('thead', null, b.headers.map((r) => row(r, 'th'))) : null,
      h('tbody', null, (b.rows || []).map((r) => row(r, 'td')))));
  } else if (kind === 'break') el = h('div', { class: 'blk break' + (text ? '' : ' bare'), role: 'separator' }, text ? put(h('span')) : '');
  else {
    el = put(h('p', { class: 'blk' + (/^[“‘"'«]/.test(text) ? ' quoted' : '') }));
  }
  if (text.includes(SHY)) el.dataset.shy = 'own';
  turn(el, b, o.way);
  if (b.id) el.dataset.block = b.id;
  el._text = kind === 'table' || kind === 'image' || kind === 'pdf-page' ? '' : text;   // what cannot be marked by its letters
  // The number goes in front: after the last word it makes Chromium justify the last line too.
  if (o.n != null && !['h', 'break', 'image', 'pdf-page', 'table'].includes(kind)) el.prepend(h('span', { class: 'pn', 'data-x': '', 'aria-hidden': 'true' }, String(o.n)));
  return el;
}

/** Writes on a block which way it runs and in what language: what is stored with it, or what the paragraphs round it say (way). */
export function turn(el, b, way) {
  const lang = b.lang || way?.lang, dir = b.dir && canRun(b.dir, wordsOf(b)) ? b.dir : way?.dir;
  if (lang) el.lang = lang; else el.removeAttribute('lang');
  if (dir) el.dir = dir; else el.removeAttribute('dir');
}

// The opening of a chapter: its number, its name, then the text. Nothing else stands between them.
export function setOpening({ label, title, way }) {
  const same = label && title && label.trim().toLowerCase() === title.trim().toLowerCase();
  return h('header', { class: 'text-head' + (label && !same ? '' : ' unnumbered'), ...way },
    label && !same ? h('div', { class: 'chap label' }, label) : null,
    h('h1', { class: 'text-title', 'aria-level': 2, ...capitals(title || label) }, title || label || ''));
}

// In small capitals some faces draw a hyphen wherever a word may be broken: there words are left whole. So in the first line,
// and in the date and the signature of a letter. Soft hyphens of the book's own are letters of its text: they stay, unseen.
const LINE = 90;
function entire(el, left = Infinity, own = el.dataset.shy === 'own') {
  const walk = document.createTreeWalker(el, NodeFilter.SHOW_TEXT), all = []; for (let n; left > 0 && (n = walk.nextNode()); left -= n.length) if (!n.parentNode.hidden) all.push([n, n.data.slice(0, left), n.data.slice(left)]);
  for (const [n, s, rest] of all) if (s.includes(SHY)) { if (own) n.replaceWith(...s.split(SHY).flatMap((x, i) => i ? [h('span', { hidden: '' }, SHY), x] : [x]).concat(rest).filter((x) => x !== '')); else n.data = s.replaceAll(SHY, '') + rest; }
}
export function opening(el, ...is) { el.classList.add(...is); entire(el, LINE); }
// Where the text itself begins: only prose long enough to carry it takes a large first letter, and only a letter that
// stands alone (no quotation mark before it, no comma after it, which would grow with it).
export function markOpening(blocks) {
  const first = blocks.find((el) => el.matches('p.blk:not(.speech), .stanza')); if (!first) return;
  opening(first, 'first');
  if (first.matches('p') && first._text.length > 220 && /^\p{Lu}[\p{L} ’]/u.test(first._text)) first.classList.add('drop');
}

// A footnote, beside its line or under it.
export function setNote(f, o = {}) {
  const paras = f.paragraphs || [f.text || ''], page = o.page || {}, [first] = differing([paras.join('\n')], page), own = { dir: page.dir, ...first }, ways = differing(paras, { ...page, ...own });
  return h('aside', { class: 'fnote', 'data-note': f.id, role: 'doc-footnote', ...own },
    paras.map((p, i) => { const el = h('p', { class: 'fpara', ...ways[i] });
      if (i === 0) el.append(h('span', { class: 'fnmark', 'data-x': '' }, (f.mark || '*') + ' '));
      const pick = (k) => { const v = f[k]; return v && Array.isArray(v[i]) && Array.isArray(v[i][0]) ? v[i] : i === 0 && v && typeof v[0]?.[0] === 'number' ? v : []; };
      runsInto(el, p, 0, p.length, spansFor({ em: pick('em'), strong: pick('strong'), sc: pick('sc') }, []), [], o.soften || ((t) => t), pick('ruby'));
      return el; }));
}
