// A manuscript laid out on the table as small as it has to be. Every page is made from your own words: each line is as
// long as yours, a chapter begins lower down, stars and pictures stand where you put them. A short text lies there page
// by page; in a long one the pages of a chapter lie on each other as a gathering, which opens under the hand.
import { directionOf } from '../js/script.js';
import { h } from '../reader/set.js';
import { pictureIn } from './picture.js';
import { pieces, shownName } from './inline.js';
import { markOf } from './basics.js';

export const WIDE = 58, LONG = 31, SUNK = 7, TALL = 1.44;   // letters in a line, lines on a page, lines above a chapter's name, how much higher than wide
const LOOSE = [92, 78, 66, 56, 47, 40], GATHERED = [78, 66, 56, 50, 44, 40], SMALL = [34, 29, 24, 20], EDGES = [9, 7, 5, 4, 3], OPEN = 13;   // how wide a page may be, and in a very long text; how much of the next one looks out from under it, and in a gathering that is open
const BREAK = /^\s*(?:(?:\*\s*){3,}|(?:-\s*){3,}|(?:_\s*){3,})$/, DEF = /^\[\^[^\]\s]+\]:/, LEAD = /^\s*(#{1,6}\s+|>\s?|[-*+]\s+|\d{1,9}[.)]\s+)?/;
const RULED = /^(?=.*\|)(?=.*-)[\s:|-]+$/, FROM_RIGHT = /[\u0590-\u08ff\ufb1d-\ufdff\ufe70-\ufeff\ud83a]/;   // the line under the head of a table; letters that may run from the right
const east = (c) => c >= 0x3040 && (c <= 0x30ff || (c >= 0x3400 && c <= 0x9fff) || (c >= 0xf900 && c <= 0xfaff));   // written without spaces, and twice as wide
const plain = (t) => shownName(t);
// Signs that are not read are \u0001 here, and your notes to yourself \0: they take no room, and every letter stays where it is counted from.
export const quiet = (t) => {
  if (!/[*_=~<[\\]/.test(t)) return t;
  const a = t.split('');
  for (const p of pieces(t, 0, [], { open: true })) {
    if (p.kind === 'esc') a[p.from] = '\u0001';
    else if (p.kind === 'note' || p.kind === 'ref') for (let i = p.from; i < p.to; i++) a[i] = '\u0001';
    else if (p.a || p.b) {
      for (let i = p.from; i < p.from + p.a; i++) a[i] = '\u0001';
      for (let i = p.to - p.b; i < p.to; i++) a[i] = '\u0001';
    }
  }
  return a.join('');
};
export const unsaid = (text) => text.replace(/<!--[\s\S]*?(?:-->|$)/g, (m) => '\0'.repeat(m.length));

// The words of a chapter -> its pages: [{ from: where in the words it begins, lines: [{ in, words: [lengths], at, to: where they stand, kind }] }]
export function leaves(title, text) {
  const pages = [{ from: 0, lines: [] }], put = (line, from) => { let p = pages.at(-1); if (p.lines.length >= LONG) { p = { from, lines: [] }; pages.push(p); } p.lines.push(line); }, space = () => { const l = pages.at(-1).lines; if (l.length && l.length < LONG) l.push(null); };
  for (let i = 0; i < (title ? SUNK : SUNK - 3); i++) pages[0].lines.push(null); if (title) pages[0].lines.push({ title }, null, null);
  let at = 0, open = false, note = false, over = false;   // open: after another paragraph; over: right under a line of the same one
  for (const line of unsaid(text).split('\n')) {
    const from = at, under = over; at += line.length + 1; over = false; if (!/[^\s\0]/.test(line)) continue;
    if (DEF.test(line)) { note = true; continue; } if (note && /^(?: {4}|\t)/.test(line)) continue; note = false;   // footnotes stand in the margin, not on the page
    if (line.includes('|') && RULED.test(line)) continue;
    if (BREAK.test(line)) { space(); put({ stars: true }, from); space(); open = false; continue; }
    if (pictureIn(line)) { space(); if (pages.at(-1).lines.length > LONG - 9) pages.push({ from, lines: [] }); put({ picture: 8, at: from }, from); for (let i = 0; i < 7; i++) put(null, from); space(); open = false; continue; }
    const [all, sign] = LEAD.exec(line), lead = sign ? all : '', head = sign?.[0] === '#', quote = sign?.[0] === '>', item = !!lead && !head && !quote, side = quote ? 5 : item ? 4 : 0, most = WIDE - side * (quote ? 2 : 1), right = FROM_RIGHT.test(line) && directionOf(line) === 'rtl', begins = from + lead.length;
    const fresh = (a, more) => ({ in: side, words: [], head, right, quote, at: a, ...more }); if (head) space();
    let now = fresh(begins, { in: side + (!lead && open && !under ? 3 : 0), item }), x = now.in - side, start = from; over = !lead;
    const turn = (a) => { now.goes = true; now.to = a; put(now, start); now = fresh(a); x = 0; start = a; };
    const word = (n, a, wide) => {
      while (n > most || (x && x + n > most)) { const part = wide > 1 || n > most ? Math.floor((most - x) / wide) * wide : 0; if (part > 0) { now.words.push(part); n -= part; for (let k = part / wide; k > 0; a++) if (words.charCodeAt(a) !== 1) k--; } turn(begins + a); }   // signs take no room
      if (n) { now.words.push(n); x += n + 1; }
    };
    const words = quiet(line.slice(lead.length)); let n = 0, a = 0, wide = 1;
    for (let i = 0; i <= words.length; i++) { const c = i < words.length ? words.charCodeAt(i) : 32; if (c === 1) continue; if (c <= 32 || c === 124 || c === 160 || c === 0x3000) { if (n) word(n * wide, a, wide); n = 0; a = i + 1; wide = 1; continue; } if (c >= 0x3040 && east(c)) wide = 2; n++; }
    now.to = from + line.length; if (now.words.length) put(now, start); open = !lead;
  }
  return pages;
}

const known = new WeakMap(), bodies = new WeakMap();
export const bodyOf = (c) => { const raw = c.rawText ?? (c.text || []).join('\n\n'), k = bodies.get(c); if (k?.raw === raw) return k.text; const text = String(raw).replace(/\r\n?/g, '\n').trimEnd(); bodies.set(c, { raw, text }); return text; };
const pagesOf = (c) => { const text = bodyOf(c), k = known.get(c); if (k?.text === text && k.title === c.title) return k.pages; const pages = leaves(c.title || '', text); known.set(c, { text, title: c.title, pages }); return pages; };
export const nameOf = (c) => plain(c.title || '').trim();
/** Where a place in a chapter's words is counted from the line of its name, as the Studio keeps it. */
export const placeIn = (c, from) => ({ n: c.n, kind: 'chapter', at: markOf('chapter', c.n).length + String(c.title || '').length + 1 + from });

// Where the page k of a gathering lies: step after step; the one where you stopped lies open, beside those before it.
const along = (k, step, w, stop) => k * step + (stop && k >= stop ? w - step + 3 : 0);
// How wide, { w: a page, step: from one to the next }, your place { c: which chapter, k: which page of it } -> every page
// with its place, and how high it all is. A chapter stays together in one row where it can.
function lay(chapters, width, { w, step }, stop) {
  const px = Math.round, tall = px(w * TALL), loose = step > w, apart = px(loose ? w * .62 : Math.max(8, w * .34)), down = px(Math.max(6, w * (loose ? .34 : .28))), all = [], bunches = []; let x = 0, y = 0;
  chapters.forEach((c, i) => {
    const pages = pagesOf(c), mine = stop?.c === c && !loose ? stop.k : 0, long = along(pages.length - 1, step, w, mine) + w; let bunch = null; if (x && x + long > width + .5 && long < width * (loose ? .4 : 1)) { x = 0; y += tall + down; }
    pages.forEach((p, k) => {
      let at = bunch ? bunch.x + along(k - bunch.k, step, w, bunch.stop) : x; if (at && at + w > width + .5) { at = 0; y += tall + down; bunch = null; }
      if (!bunch) bunches.push(bunch = { first: all.length, n: 0, k, x: at, y, stop: Math.max(0, mine - k) }); bunch.n++; all.push({ c, i, k, of: pages.length, p, x: at, y, bunch, top: !loose && (k === bunch.k || (mine > 0 && k === mine)) }); x = at + w + apart;
    });
  });
  return { all, bunches, w, tall, step, loose, high: y + tall };
}
/** How each of them is laid out so that none is higher than `high`: on paper of one size, only a very long one on a smaller; loose where it can be, or else gathered, more closely the longer it is. works: [{ chapters, stop }] */
export function fitting(works, width, high, u = 1) {
  const px = (n) => Math.round(n * u), fits = (x, how) => how.w < width && lay(x.chapters, width, how, x.stop).high <= high, loose = (w) => ({ w, step: Math.round(w * 1.16) }), gathered = (w, edges) => edges.map((e) => ({ w, step: px(e) }));
  const all = [...LOOSE.map((s) => loose(px(s))), ...GATHERED.flatMap((s) => gathered(px(s), EDGES)), ...SMALL.flatMap((s) => gathered(px(s), EDGES.slice(-2)))], least = px(GATHERED.at(-1)), own = works.map((x) => all.find((how) => fits(x, how)) || all.at(-1));
  const w = Math.max(least, Math.min(...own.map((how) => how.w))), same = [loose(w), ...gathered(w, EDGES)]; return works.map((x, i) => (own[i].w < least ? own[i] : same.find((how) => fits(x, how)) || same.at(-1)));
}
/** The page of your place: { c: the chapter, k: which page of it }, or null. */
export function stopIn(chapters, kept) { const c = kept?.kind === 'chapter' && chapters.find((c) => c.n === kept.n); return c ? { c, k: Math.max(0, pagesOf(c).findLastIndex((p) => p.from <= kept.at - placeIn(c, 0).at)) } : null; }

// A chapter's name in as many lines as there is room for above its words, broken between words where it can be.
function named(g, name, width) {
  const rows = [''], fits = (t) => g.measureText(t).width <= width;
  for (let word of name.trim().split(/\s+/)) { const on = rows.at(-1) ? rows.at(-1) + ' ' + word : word; if (fits(on)) { rows[rows.length - 1] = on; continue; } if (rows.length === 3) break; while (word && !fits(word)) word = word.slice(0, -1); if (rows.at(-1)) rows.push(word); else rows[rows.length - 1] = word; }
  return rows;
}
// One page at x, y; from: how much of its left side lies under another and is not drawn; no lines: only its paper.
function drawn(g, css, { w, tall }, lines, x, y, from = 0) {
  const side = w * .13, head = tall * .1, pitch = tall * .78 / LONG, letter = (w - 2 * side) / WIDE, step = Math.max(1, Math.ceil(1.45 / pitch)), thick = Math.max(.7, pitch * step * .42), first = x + from;
  g.globalAlpha = .1; g.fillStyle = css.color; g.fillRect(first + 1, y + 1.5, w - from, tall); g.globalAlpha = 1; g.fillStyle = css.textDecorationColor; g.fillRect(first, y, w - from, tall); g.strokeStyle = css.outlineColor; g.lineWidth = 1; if (from) { g.beginPath(); g.moveTo(first, y + .5); g.lineTo(x + w - .5, y + .5); g.lineTo(x + w - .5, y + tall - .5); g.lineTo(first, y + tall - .5); g.stroke(); } else g.strokeRect(x + .5, y + .5, w - 1, tall - 1); g.fillStyle = css.color;
  const bar = (a, top, long, high, right) => { if (right) a = 2 * x + w - a - long; if (a + long > first + 1) { const b = Math.max(a, first + 1); g.fillRect(b, top, a + long - b, high); } };
  if (from) { g.globalAlpha = .07; g.fillRect(first, y, Math.min(3, (w - from) / 3), tall); g.globalAlpha = 1; }   // in the shade of the one above
  lines?.forEach((l, i) => {
    if (!l) return; const top = y + head + i * pitch, a = x + side + (l.in || 0) * letter;
    if (l.title) {
      const size = pitch * 2.7, right = FROM_RIGHT.test(l.title) && directionOf(l.title) === 'rtl'; g.globalAlpha = .95; if (size < 5.5) { bar(x + side, top, Math.min(w - 2 * side, plain(l.title).length * letter * 2), Math.max(1.2, pitch * 1.5), right); return; }
      g.font = `${css.fontStyle} ${css.fontWeight} ${size}px ${css.fontFamily}`; g.textAlign = right ? 'right' : 'left'; const rows = named(g, plain(l.title), w - 2 * side - w * .02); rows.forEach((t, k) => g.fillText(t, right ? x + w - side : x + side, top + pitch * .8 - (rows.length - 1 - k) * size * 1.08)); return;
    }
    if (l.stars) { g.globalAlpha = .75; for (const k of [-1, 0, 1]) bar(x + w / 2 + k * w * .09 - thick / 2, top, Math.max(1, thick), Math.max(1, thick)); return; }
    if (l.picture) { g.globalAlpha = .28; bar(x + side, top, w - 2 * side, l.picture * pitch); return; }
    if (i % step && !l.head) return; g.globalAlpha = l.head ? .9 : .56; const high = l.head ? thick * 1.5 : thick;
    if (pitch >= 1.8) { let at = a; if (l.item) bar(x + side + letter, top, letter * 1.6, high, l.right); for (const n of l.words) { bar(at, top, n * letter - .15, high, l.right); at += (n + 1) * letter; } } else bar(a, top, (l.words.reduce((n, k) => n + k + 1, 0) - 1) * letter, high, l.right);
  });
  g.globalAlpha = 1;
}

// o: { id, chapters, name, kept: your place { n, at }, open(chapter, from), said(chapter or null): which one it is about,
//      hold(chapter, page, x: the middle of it in the window, now) and hold(null): the page to be read }
export function laid(o) {
  const canvas = (cls) => h('canvas', { class: cls, 'aria-hidden': 'true', hidden: !!cls }), paper = canvas(null), fan = canvas('laid-open'), mark = canvas('laid-on'), el = h('div', { class: 'laid-out', role: 'listbox', tabindex: '0', 'aria-label': 'Pages of ' + o.name }, paper, fan, mark);
  let set = null, broad = 0, yours = -1, on = 0, over = null, late = 0, open = null, rest = 0, moving = 0, hand = false;   // hand: it is being pressed; open: the gathering that is open, { bunch, left, step, t: how far, from 0 to 1 }
  const focused = () => document.activeElement === el, dpr = () => Math.min(2, window.devicePixelRatio || 1), size = (c, wide, high) => { c.width = Math.round(wide * dpr()); c.height = Math.round(high * dpr()); c.style.width = wide + 'px'; c.style.height = high + 'px'; const g = c.getContext('2d'); g.scale(dpr(), dpr()); return g; };
  const inks = () => { const { color, textDecorationColor, outlineColor, caretColor, fontStyle, fontWeight, fontFamily } = getComputedStyle(paper); return { color, textDecorationColor, outlineColor, caretColor, fontStyle, fontWeight, fontFamily }; };
  const optionOf = (i) => el.querySelector(`#${o.id}-${i}`), closed = () => !!set && !set.loose;
  // Where a page lies now: in its row, or in its gathering while that is open.
  const spot = (p) => { if (open?.bunch !== p.bunch) return p.x; const { left, step, t } = open, to = left + along(p.k - p.bunch.k, step, set.w, p.bunch.stop); return p.x + (to - p.x) * t; };
  // It opens on both sides of the page that was asked for, which stays where it was as far as there is room.
  function unfold(p) {
    if (!closed() || !p || p.bunch.n < 2) { fold(); return; } if (open?.bunch === p.bunch) return; const b = p.bunch, last = (step) => along(b.n - 1, step, set.w, b.stop) + set.w, u = set.w / 40, step = Math.max(set.step, Math.min(OPEN * Math.max(1, u), (broad - set.w - (b.stop ? set.w + 3 : 0)) / (b.n - 1)));
    const left = Math.max(0, Math.min(broad - last(step), p.x - along(p.k - b.k, step, set.w, b.stop))); cancelAnimationFrame(moving); open = { bunch: b, left, step, t: 1 };
    if (matchMedia('(prefers-reduced-motion: reduce)').matches) { spread(); return; } const from = performance.now(), go = (now) => { if (!open) return; const t = Math.min(1, Math.max(0, (now - from) / 130)); open.t = 1 - (1 - t) ** 3; spread(); show(); if (t < 1) moving = requestAnimationFrame(go); }; open.t = 0; spread(); moving = requestAnimationFrame(go);
  }
  function fold() { clearTimeout(rest); cancelAnimationFrame(moving); if (open) { open = null; fan.hidden = true; } }
  function spread() {
    const b = open.bunch, its = set.all.slice(b.first, b.first + b.n), xs = its.map(spot), g = size(fan, xs.at(-1) - xs[0] + set.w, set.tall), css = inks(); fan.hidden = false; fan.style.left = xs[0] + 'px'; fan.style.top = b.y + 'px';
    for (let i = its.length - 1; i >= 0; i--) drawn(g, css, set, its[i].p.lines, xs[i] - xs[0], 0, its[i].top ? 0 : Math.max(0, xs[i - 1] + set.w - xs[i])); const mine = its.indexOf(set.all[yours]); if (mine >= 0) ribbon(g, css, xs[mine] - xs[0], 0, 0);
  }
  const ribbon = (g, css, x, y, up) => { const { w, tall } = set, b = Math.max(3, w * .08); g.fillStyle = css.caretColor; g.fillRect(Math.round(x + w * .95 - b), y - up, b, tall * .36 + up); };   // in the margin of the page, never over its words
  // The page you are on, by hand or by keyboard, lies over the others, and is the one that can be read.
  function show() {
    const p = over || (focused() && set?.all[on]); o.said(over ? over.c : focused() || yours >= 0 ? set?.all[on].c : null); mark.hidden = !p; el.classList.toggle('on', !!over); if (!p) return;
    mark.style.left = spot(p) + 'px'; mark.style.top = p.y + 'px'; if (mark._p !== p) { mark._p = p; drawn(size(mark, set.w, set.tall), inks(), set, p.p.lines, 0, 0); }
  }
  const lift = (p, now) => (p ? o.hold?.(p.c, p.p, el.getBoundingClientRect().left + spot(p) + set.w / 2, now) : o.hold?.(null));
  function choose(i) { optionOf(on)?.setAttribute('aria-selected', 'false'); on = Math.max(0, Math.min(set.all.length - 1, i)); optionOf(on)?.setAttribute('aria-selected', 'true'); el.setAttribute('aria-activedescendant', `${o.id}-${on}`); if (focused()) unfold(set.all[on]); show(); }
  function place(width, how) {
    const was = set?.all[on], stop = stopIn(o.chapters, o.kept); fold(); mark._p = null; broad = width; set = lay(o.chapters, width, how, stop); el.style.height = set.high + 'px'; yours = stop ? set.all.findIndex((x) => x.c === stop.c && x.k === stop.k) : -1;
    const groups = o.chapters.map((c) => h('div', { role: 'group', 'aria-label': nameOf(c) || 'Chapter' })); set.all.forEach((x, i) => groups[x.i].append(h('i', { role: 'option', id: `${o.id}-${i}`, 'aria-selected': 'false', 'aria-label': `${nameOf(x.c) || 'Chapter ' + (x.i + 1)}, page ${x.k + 1} of ${x.of}`, style: `left:${x.x}px;top:${x.y}px;width:${set.w}px;height:${set.tall}px` })));
    el.replaceChildren(paper, fan, mark, ...groups); over = null; choose(was ? set.all.findIndex((x) => x.i === was.i && x.k === was.k) : Math.max(0, yours)); draw();
  }
  function draw() {
    if (!set || !el.isConnected) return; const up = Math.ceil(Math.min(5, set.w * .14)) + 1, g = size(paper, broad + 8, set.high + up + 8), css = inks(), { all, w, step } = set, mine = all[yours]; paper.style.top = -up + 'px'; g.translate(0, up);
    if (mine) { const b = mine.bunch, wide = set.loose ? w : along(b.n - 1, step, w, b.stop) + w, x = set.loose ? mine.x : b.x; g.save(); g.shadowColor = css.color; g.shadowBlur = 14 * dpr(); g.shadowOffsetY = 3 * dpr(); g.globalAlpha = .5; g.fillStyle = css.textDecorationColor; g.fillRect(x + 2, mine.y + 2, wide - 4, set.tall - 4); g.restore(); }   // what you were in lies a little higher than the rest
    for (let i = all.length - 1; i >= 0; i--) { const x = all[i], whole = set.loose || x.top; drawn(g, css, set, whole ? x.p.lines : null, x.x, x.y, whole ? 0 : w - step); }   // of a gathering that is closed only the edges are seen
    if (mine) ribbon(g, css, mine.x, mine.y, up - 1); mark._p = null; if (open) spread(); if (!mark.hidden) show();
  }
  const later = () => { cancelAnimationFrame(late); late = requestAnimationFrame(draw); };
  const under = (e) => { const b = el.getBoundingClientRect(), x = e.clientX - b.left, y = e.clientY - b.top, g = set?.loose ? set.w * .08 : 0; if (open && y >= open.bunch.y && y <= open.bunch.y + set.tall) { const f = open.bunch, its = set.all.slice(f.first, f.first + f.n), at = (p) => open.left + along(p.k - f.k, open.step, set.w, f.stop), p = its.find((p) => x >= at(p) && x <= at(p) + set.w); if (p) return p; } return set?.all.find((p) => x >= p.x - g && x <= p.x + set.w + g && y >= p.y && y <= p.y + set.tall) || null; };   // the first of them lies on top
  const shut = () => { fold(); if (focused()) unfold(set?.all[on]); };
  el.addEventListener('pointermove', (e) => {
    if (e.pointerType === 'touch') return; const p = under(e); if (p === over) return; over = p; if (open && open.bunch !== p?.bunch) fold();
    if (p && closed() && open?.bunch !== p.bunch) { const { clientX, clientY } = e; clearTimeout(rest); rest = setTimeout(() => { if (!over || !el.isConnected) return; unfold(over); over = under({ clientX, clientY }) || over; show(); lift(over); }, 40); } show(); lift(p);   // a hand that only passes opens nothing
  });
  el.addEventListener('pointerleave', (e) => { hand = false; if (e.pointerType === 'touch') return; over = null; shut(); show(); lift(null); });
  el.addEventListener('pointerdown', () => { hand = true; }); el.addEventListener('focus', () => { if (hand) return; unfold(set?.all[on]); show(); });   // what the hand has opened stays open under it
  el.addEventListener('blur', () => { if (!set) return; fold(); choose(Math.max(0, yours)); lift(null); });
  // By touch the first tap opens a gathering, and the next one goes to a page.
  el.addEventListener('click', (e) => { const p = under(e); hand = false; if (!p) return; if (e.pointerType === 'touch' && closed() && p.bunch.n > 1 && open?.bunch !== p.bunch) { over = null; choose(set.all.indexOf(p)); unfold(p); return; } o.open(p.c, p.p.from); });
  // Page after page, or up and down a chapter at a time.
  el.addEventListener('keydown', (e) => {
    if (e.ctrlKey || e.metaKey || e.altKey || !set) return; const now = set.all[on], first = (i) => { const k = set.all.findIndex((x) => x.i === i); return k < 0 ? null : k; }, done = () => { e.preventDefault(); e.stopPropagation(); };
    const to = { ArrowRight: () => on + 1, ArrowLeft: () => on - 1, ArrowDown: () => first(now.i + 1), ArrowUp: () => first(now.k ? now.i : now.i - 1), Home: () => 0, End: () => Infinity }[e.key];
    if (to) { done(); const i = to(); if (i != null) { over = null; choose(i); optionOf(on).scrollIntoView({ block: 'nearest' }); lift(set.all[on], true); } }
    else if (e.key === 'Enter' || e.key === ' ') { done(); o.open(now.c, on === yours ? null : now.p.from); } else if (e.key === 'Escape') lift(null);
  });
  /** Which page is chosen, and the same one again when they are laid out anew. */
  const at = (p) => { if (!p) return set && on !== yours ? { n: set.all[on].c.n, k: set.all[on].k } : null; const i = set.all.findLastIndex((x) => x.c.n === p.n && x.k <= p.k); if (i >= 0) choose(i); };
  return { el, place, at, draw: later };
}
