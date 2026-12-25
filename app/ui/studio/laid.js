// A manuscript laid out on the table, page by page and as small as it has to be. Every page is made from your own words:
// each line is as long as yours, a chapter begins lower down, stars and pictures stand where you put them.
import { h } from '../reader/set.js';
import { directionOf } from '../js/script.js';
import { pictureIn } from './picture.js';
import { markOf, nn } from './text.js';

export const WIDE = 58, LONG = 31, SUNK = 7, TALL = 1.44;   // letters in a line, lines on a page, lines above a chapter's name, how much higher than wide
const SIZES = [92, 78, 66, 56, 47, 40, 34, 29, 24.5, 21, 18, 15, 13, 11];
const BREAK = /^\s*(?:(?:\*\s*){3,}|(?:-\s*){3,}|(?:_\s*){3,})$/, DEF = /^\[\^[^\]\s]+\]:/, LEAD = /^\s*(#{1,6}\s+|>\s?|[-*+]\s+|\d{1,9}[.)]\s+)?/;
const RULED = /^(?=.*\|)(?=.*-)[\s:|-]+$/, EAST = /[\u3040-\u30ff\u3400-\u9fff\uf900-\ufaff]/;   // the line under the head of a table; letters that are written without spaces and are twice as wide
// Signs that are not read are \u0001 here: they take no room, and every letter stays where it is counted from.
export const quiet = (t) => t.replace(/\[([^[\]]*)\]\([^()\s]*\)/g, (m, said) => said && '\u0001' + said + '\u0001'.repeat(m.length - said.length - 1) || m).replace(/\[\^[^\]\s]+\]|\*+|\\(?=[^\w\s])/g, (m) => '\u0001'.repeat(m.length)), read = (word) => word.replaceAll('\u0001', '').length;
const plain = (t) => t.replace(/\[\^[^\]\s]+\]|\*+|\\(?=[^\w\s])/g, '');

export const unsaid = (text) => text.replace(/<!--[\s\S]*?(?:-->|$)/g, (m) => '\0'.repeat(m.length));   // your notes to yourself

// The words of a chapter -> its pages: [{ from: where in the words it begins, lines: [{ in, words: [lengths], at, to: where they stand, kind }] }]
export function leaves(title, text) {
  const pages = [{ from: 0, lines: [] }], put = (line, from) => { let p = pages.at(-1); if (p.lines.length >= LONG) { p = { from, lines: [] }; pages.push(p); } p.lines.push(line); }, space = (n) => { for (let i = 0; i < n; i++) if (pages.at(-1).lines.length && pages.at(-1).lines.length < LONG) pages.at(-1).lines.push(null); };
  for (let i = 0; i < (title ? SUNK : SUNK - 3); i++) pages[0].lines.push(null); if (title) pages[0].lines.push({ title }, null, null);
  const seen = unsaid(text); let at = 0, open = false, note = false, over = false;   // over: right under another line of the same paragraph
  for (const line of seen.split('\n')) {
    const from = at; at += line.length + 1; const under = over; over = false; if (!/[^\s\0]/.test(line)) { if (!line.includes('\0')) open = false; continue; }
    if (DEF.test(line)) { note = true; continue; } if (note && /^(?: {4}|\t)/.test(line)) continue; note = false;   // footnotes stand in the margin, not on the page
    if (RULED.test(line)) continue;
    if (BREAK.test(line)) { space(1); put({ stars: true }, from); space(1); open = false; continue; }
    if (pictureIn(line)) { space(1); if (pages.at(-1).lines.length > LONG - 9) pages.push({ from, lines: [] }); put({ picture: 8, at: from }, from); for (let i = 0; i < 7; i++) put(null, from); space(1); open = false; continue; }
    const lead = LEAD.exec(line)[1] || '', head = lead[0] === '#', quote = lead[0] === '>', item = lead && !head && !quote, side = quote ? 5 : item ? 4 : 0, most = WIDE - side * (quote ? 2 : 1);
    const right = directionOf(line) === 'rtl'; if (head) space(1); let now = { in: side + (!lead && open && !under ? 3 : 0), words: [], head, right, quote, item: !!item, at: from + lead.length }, x = now.in - side, start = from; over = !lead;
    for (const m of quiet(line.slice(lead.length)).matchAll(/[^\s\0|]+/g)) {
      const wide = EAST.test(m[0]) ? 2 : 1; let n = read(m[0]) * wide, at = m.index; if (!n) continue;
      while (n > most || (x && x + n > most)) { const part = wide > 1 || n > most ? Math.floor((most - x) / wide) * wide : 0; if (part > 0) { now.words.push(part); n -= part; at += part / wide; } now.goes = true; now.to = from + lead.length + at; put(now, start); now = { in: side, words: [], head, right, quote, at: now.to }; x = 0; start = now.at; }
      if (n) { now.words.push(n); x += n + 1; }
    }
    now.to = from + line.length; if (now.words.length) put(now, start); if (!lead) open = true; else if (head) { open = false; }
  }
  return pages;
}

const known = new WeakMap();
export const bodyOf = (c) => String(c.rawText ?? (c.text || []).join('\n\n')).replace(/\r\n?/g, '\n').trimEnd();
const pagesOf = (c) => { const text = bodyOf(c), k = known.get(c); if (k?.text === text && k.title === c.title) return k.pages; const pages = leaves(c.title || '', text); known.set(c, { text, title: c.title, pages }); return pages; };
export const nameOf = (c) => plain(c.title || '').trim();
/** Where a place in a chapter's words is counted from the line of its name, as the Studio keeps it. */
export const placeIn = (c, from) => ({ n: c.n, kind: 'chapter', at: markOf('chapter', c.n).length + String(c.title || '').length + 1 + from });

// width, the size of a page -> every page with its place, and how high it all is. A chapter that is not long stays together in one row.
function lay(chapters, width, w) {
  const tall = w * TALL, gap = Math.max(2, w * .16), apart = Math.max(4, w * .62), down = Math.max(5, w * .34), out = []; let x = 0, y = 0;
  chapters.forEach((c, i) => { const pages = pagesOf(c), long = pages.length * (w + gap) - gap; if (x) { x += apart - gap; if (long < width * .4 && x + long > width + .5) { x = 0; y += tall + down; } } pages.forEach((p, k) => { if (x + w > width + .5) { x = 0; y += tall + down; } out.push({ c, i, k, p, x, y }); x += w + gap; }); });
  return { all: out, w, tall, high: y + tall };
}
// A chapter's name in as many lines as there is room for above its words, broken between words where it can be.
function named(g, name, width) {
  const rows = [''], fits = (t) => g.measureText(t).width <= width;
  for (let word of name.trim().split(/\s+/)) { const on = rows.at(-1) ? rows.at(-1) + ' ' + word : word; if (fits(on)) { rows[rows.length - 1] = on; continue; } if (rows.length === 3) break; while (word && !fits(word)) word = word.slice(0, -1); if (rows.at(-1)) rows.push(word); else rows[rows.length - 1] = word; }
  return rows;
}
/** One size for all of them, so that long looks long: the largest with which the first fits the window whole, and the others do not go on for ever. */
export function fitting(works, width, room, u = 1) { for (const s of SIZES) { const w = s * u; if (w < width && lay(works[0], width, w).high <= room && works.reduce((n, c) => n + lay(c, width, w).high, 0) <= room * 4) return w; } return SIZES.at(-1) * u; }

// o: { chapters, name, kept: your place { n, at }, open(chapter, from), said(chapter or null): which one it is about,
//      hold(chapter, page, x: the middle of it in the window, now) and hold(null): the page to be read }
export function laid(o) {
  const paper = h('canvas', { 'aria-hidden': 'true' }), mark = h('b', { hidden: true }), el = h('div', { class: 'laid-out', role: 'listbox', tabindex: '0', 'aria-label': 'Chapters of ' + o.name }, paper, mark);
  let set = null, on = 0, over = null, late = 0; const yours = Math.max(0, o.chapters.findIndex((c) => c.n === o.kept?.n)); on = yours;
  const here = () => { const c = o.chapters[yours], at = c && o.kept ? o.kept.at - placeIn(c, 0).at : -1; return at < 0 ? null : set.all.filter((x) => x.i === yours && x.p.from <= at).at(-1); };
  function choose(i) { on = Math.max(0, Math.min(o.chapters.length - 1, i)); for (const x of el.querySelectorAll('[role=option]')) x.setAttribute('aria-selected', String(+x.dataset.i === on)); el.setAttribute('aria-activedescendant', `${o.id}-${on}`); tell(); }
  const tell = () => o.said(over || o.kept || document.activeElement === el ? o.chapters[on] : null);
  function place(width, w) {
    set = lay(o.chapters, width, w); el.style.height = set.high + 'px'; const runs = [];
    for (const x of set.all) { const r = runs.at(-1); if (r && r.i === x.i && r.y === x.y) r.to = x.x + w; else runs.push({ i: x.i, y: x.y, x: x.x, to: x.x + w }); }
    const boxes = o.chapters.map((c, i) => h('div', { role: 'option', id: `${o.id}-${i}`, 'data-i': i, 'aria-label': [nameOf(c) || 'Chapter ' + (i + 1), `${set.all.filter((x) => x.i === i).length} pages`].join(', ').replace(/\b1 pages$/, '1 page'), 'aria-selected': 'false' }, runs.filter((r) => r.i === i).map((r) => h('i', { style: `left:${r.x}px;top:${r.y}px;width:${r.to - r.x}px;height:${set.tall}px` }))));
    el.replaceChildren(paper, ...boxes, mark); point(null); choose(on); draw();
  }
  function draw() {
    if (!set || !el.isConnected) return; const width = el.clientWidth, dpr = Math.min(2, window.devicePixelRatio || 1), up = Math.ceil(set.w * .16) + 2; paper.width = Math.round((width + 8) * dpr); paper.height = Math.round((set.high + up + 8) * dpr); paper.style.cssText = `width:${width + 8}px;height:${set.high + up + 8}px;top:${-up}px`;
    const css = getComputedStyle(paper), ink = css.color, leaf = css.textDecorationColor, edge = css.outlineColor, red = css.caretColor, g = paper.getContext('2d'), { w, tall } = set, side = w * .13, head = tall * .1, pitch = tall * .78 / LONG, letter = (w - 2 * side) / WIDE, mine = here(), step = Math.max(1, Math.ceil(1.45 / pitch)), thick = Math.max(.7, pitch * step * .42), words = pitch >= 1.8;
    g.scale(dpr, dpr); g.translate(0, up); g.lineWidth = 1; g.textBaseline = 'alphabetic';
    for (const { p, x, y } of set.all) {
      g.globalAlpha = .1; g.fillStyle = ink; g.fillRect(x + 1, y + 1.5, w, tall); g.globalAlpha = 1; g.fillStyle = leaf; g.fillRect(x, y, w, tall); g.strokeStyle = edge; g.strokeRect(x + .5, y + .5, w - 1, tall - 1); g.fillStyle = ink;
      p.lines.forEach((l, i) => {
        if (!l) return; const top = y + head + i * pitch, a = x + side + (l.in || 0) * letter, right = l.right || (l.title && directionOf(l.title) === 'rtl'), bar = (a, top, long, high) => g.fillRect(right ? 2 * x + w - a - long : a, top, long, high);
        if (l.title) { const size = pitch * 2.7; g.globalAlpha = .95; if (size >= 5.5) { g.font = `${css.fontStyle} ${css.fontWeight} ${size}px ${css.fontFamily}`; const rows = named(g, plain(l.title), w - 2 * side + 1); g.textAlign = right ? 'right' : 'left'; rows.forEach((t, k) => g.fillText(t, right ? x + w - side : x + side, top + pitch * .8 - (rows.length - 1 - k) * size * 1.08)); } else bar(x + side, top, Math.min(w - 2 * side, plain(l.title).length * letter * 2), Math.max(1.2, pitch * 1.5)); return; }
        if (l.stars) { g.globalAlpha = .75; for (const k of [-1, 0, 1]) g.fillRect(x + w / 2 + k * w * .09 - thick / 2, top, Math.max(1, thick), Math.max(1, thick)); return; }
        if (l.picture) { g.globalAlpha = .28; g.fillRect(x + side, top, w - 2 * side, l.picture * pitch); return; }
        if (i % step && !l.head) return; g.globalAlpha = l.head ? .9 : .56; const high = l.head ? thick * 1.5 : thick;
        if (words) { let at = a; if (l.item) bar(x + side + letter, top, letter * 1.6, high); for (const n of l.words) { bar(at, top, n * letter - .15, high); at += (n + 1) * letter; } } else bar(a, top, (l.words.reduce((n, k) => n + k + 1, 0) - 1) * letter, high);
      });
    }
    g.globalAlpha = 1; if (mine) { g.fillStyle = red; const b = Math.max(2, w * .07), out = Math.min(5, w * .14); g.fillRect(Math.round(mine.x + w * .94 - b), mine.y - out, b, tall * .3 + out); }   // in the margin of the page, never over its words
  }
  const later = () => { cancelAnimationFrame(late); late = requestAnimationFrame(draw); };
  const under = (e) => { const b = el.getBoundingClientRect(), x = e.clientX - b.left, y = e.clientY - b.top, g = set.w * .08; return set?.all.find((p) => x >= p.x - g && x <= p.x + set.w + g && y >= p.y && y <= p.y + set.tall) || null; };
  function point(p) { over = p; mark.hidden = !p; el.classList.toggle('on', !!p); if (p) mark.style.cssText = `left:${p.x}px;top:${p.y}px;width:${set.w}px;height:${set.tall}px`; }
  const lift = (p, now) => { if (p) o.hold?.(p.c, p.p, el.getBoundingClientRect().left + p.x + set.w / 2, now); else o.hold?.(null); };
  el.addEventListener('pointermove', (e) => { const p = under(e); if (p === over) return; point(p); if (p) choose(p.i); else tell(); if (e.pointerType !== 'touch') lift(p); });
  el.addEventListener('pointerleave', () => { point(null); choose(yours); lift(null); }); el.addEventListener('focus', tell); el.addEventListener('blur', () => { choose(yours); lift(null); });
  el.addEventListener('click', (e) => { const p = under(e); if (p) o.open(p.c, p.p.from); });
  el.addEventListener('keydown', (e) => { const to = { ArrowRight: on + 1, ArrowDown: on + 1, ArrowLeft: on - 1, ArrowUp: on - 1, Home: 0, End: Infinity }[e.key]; if (e.ctrlKey || e.metaKey || e.altKey) return; if (to !== undefined) { e.preventDefault(); e.stopPropagation(); choose(to); el.querySelector('[aria-selected=true] i')?.scrollIntoView({ block: 'nearest' }); lift(set.all.find((x) => x.i === on), true); } else if (e.key === 'Escape') lift(null); if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); e.stopPropagation(); const c = o.chapters[on]; if (on === yours && o.kept) o.open(c, null); else o.open(c, 0); } });
  return { el, place, draw: later };
}
