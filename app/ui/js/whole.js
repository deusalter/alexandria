/* A whole book as one line, from its first page to its last, in the hand of the theme: thick where your words stand, and
   in the colour of the chapter you are at. The arrows go along it from one place to the next, a press goes to the nearest. */
import { h, shape } from './dom.js';
import { scale as uiScale } from './scale.js';
import { coming, slot } from './themes.js';

let hand = null; // the plain line, and how thick one is. It comes with the first line that is drawn, not with the app.
/** What is still to come before a line can be drawn, the theme's own when it has one. */
const toCome = plain => (!hand ? import('../studio/strand.js').then(m => { hand = m; }) : !plain && coming('strand'));

const HIGH = 3.6; // how much larger the hand is here than on the People page, where many lines stand below each other
const seedOf = s => [...String(s)].reduce((n, c) => (n * 31 + c.codePointAt(0)) % 9973, 7);
let nth = 0;

/** hits: [{ f: how far into it (0 to 1), n: how often, block, chapter }] in order; chapters: [{ f, id, title }];
    here: { block, chapter }; go(hit): one of them was chosen. */
export function wholeLine({ name, words, hits, chapters, here, go }) {
  const id = 'whole-' + ++nth, svg = shape('svg', { class: 'whole-line', 'aria-hidden': 'true' }), mark = h('i', { class: 'whole-at' });
  const el = h('div', { class: 'whole-book', role: 'slider', tabindex: '0', 'aria-label': `${words} in ${name}`, 'aria-valuemin': '1', 'aria-valuemax': String(hits.length) }, svg, mark);
  let at = 0, wide = 0, drawn = null; // drawn: { X, pad, u, H, own, lit, cuts }, for the width it was drawn in
  const chapterOf = hit => chapters.findIndex(c => c.id === hit?.chapter);
  function draw(plain = false) {
    const W = el.clientWidth; if (!W) return; wide = W;
    const wait = toCome(plain); if (wait) { wait.then(() => draw(plain), () => hand && draw(true)); return; } // a theme's own line comes the first time it is asked for
    const u = HIGH * (uiScale || 1), pad = 2 * u, X = f => pad + f * (W - 2 * pad), H = el.clientHeight;
    const xs = hits.flatMap(x => Array(Math.min(4, x.n || 1)).fill(X(x.f))), dens = hand.thickness(xs, Math.max((W - 2 * pad) * .0036, 1.3 * u));
    let most = 0; for (const x of xs) most = Math.max(most, dens(x));
    const gain = Math.max(1.25, Math.min(3.4, 6.2 / Math.pow(Math.max(1, most), .62))) * u, g = shape('g'), own = shape('g', { class: 'whole-own', transform: `translate(0 ${H / 2})` }); own.append(g);
    slot('strand', g, { from: X(0), to: X(1), hits: xs, half: x => Math.min(6.4 * u, gain * Math.pow(dens(x), .62)), seed: seedOf(name + words), unit: u, kind: 'words', scale: u }, hand.yarn);
    const lit = own.cloneNode(true), cut = shape('clipPath', { id }), rest = shape('clipPath', { id: id + 'r' }), cuts = [shape('rect'), shape('rect'), shape('rect')]; lit.setAttribute('class', 'whole-here');
    cut.append(cuts[0]); rest.append(cuts[1], cuts[2]); lit.setAttribute('clip-path', `url(#${id})`); own.setAttribute('clip-path', `url(#${id}r)`);
    svg.replaceChildren(cut, rest, own, lit); handMark(mark, H + 2 * u); drawn = { X, pad, u, H, W, cuts }; place();
  }
  /** The chapter you are at has the colour, and a line stands where you are in it. */
  function place() {
    if (!drawn) return; const { X, pad, u, H, W, cuts } = drawn, i = chapterOf(here), from = X(chapters[i]?.f ?? 0), to = X(chapters[i + 1]?.f ?? 1), more = Math.max(0, 5 * u - (to - from)) / 2; // never so narrow that it is not seen
    const a = i < 0 ? 0 : from - more - (i ? 0 : pad), b = i < 0 ? 0 : to + more + (chapters[i + 1] ? 0 : pad);
    [[a, b], [-pad, a], [b, W + pad]].forEach(([x, y], k) => { for (const [key, v] of Object.entries({ x, y: -H, width: Math.max(0, y - x), height: 2 * H })) cuts[k].setAttribute(key, v); });
    mark.hidden = i < 0; mark.style.left = (at >= 0 ? X(hits[at].f) : from) + 'px';
  }
  function tell() {
    at = here ? hits.findIndex(x => x.chapter === here.chapter && x.block === here.block) : -1; /* a paragraph of a piece is known by its number, in its chapter */ const c = chapters[chapterOf(here || hits[0])];
    el.setAttribute('aria-valuenow', String(Math.max(0, at) + 1)); el.setAttribute('aria-valuetext', [c?.title, `${Math.max(0, at) + 1} of ${hits.length}`].filter(Boolean).join(', '));
  }
  const to = i => { const hit = hits[Math.max(0, Math.min(hits.length - 1, i))]; if (hit) go(hit); };
  const nearest = x => { const f = (x - el.getBoundingClientRect().left) / el.clientWidth; let best = 0; hits.forEach((hit, i) => { if (Math.abs(hit.f - f) < Math.abs(hits[best].f - f)) best = i; }); return best; };
  el.addEventListener('click', e => to(nearest(e.clientX)));
  el.addEventListener('keydown', e => {
    const step = { ArrowRight: 1, ArrowLeft: -1 }[e.key], first = here && at < 0 ? hits.findIndex(x => x.f >= (chapters[chapterOf(here)]?.f ?? 0)) : -1;
    if (step) to(at >= 0 ? at + step : first < 0 ? (step > 0 ? 0 : hits.length - 1) : step > 0 ? first : first - 1); else if (e.key === 'Home') to(0); else if (e.key === 'End') to(hits.length - 1); else return;
    e.preventDefault(); e.stopPropagation();
  });
  tell();
  const ro = new ResizeObserver(() => {
    if (!el.isConnected) { ro.disconnect(); return; }
    if (el.clientWidth && el.clientWidth !== wide) draw();
  });
  ro.observe(el);
  return { el, again: () => draw(), at(next) { here = next; tell(); place(); }, stop: () => ro.disconnect() };
}

/** Where you are on such a line, in the same hand: a bud, a needle, a bar. `el` stands in the middle of the line, and has no width. */
export function handMark(el, height, plain = false) {
  const wait = !plain && coming('here'); if (wait) { wait.then(() => handMark(el, height), () => handMark(el, height, true)); return; }
  const unit = uiScale || 1, g = shape('g'), bar = () => g.append(shape('path', { d: `M0 ${-height / 2}V${height / 2}`, stroke: 'currentColor', 'stroke-width': 1.5 * unit }));
  if (plain) bar(); else slot('here', g, { height, unit }, bar); const svg = shape('svg', { 'aria-hidden': 'true', width: 1, height: 1 }); svg.append(g); el.replaceChildren(svg);
}

const laid = new WeakMap(), watching = new Set(); let sized = null; // a line is drawn for one width: where it stands gets another, it is drawn again
export function pruneLines() {
  if (!sized) return;
  for (const x of watching) {
    if (!x.isConnected || !x.querySelector('svg')) { sized.unobserve(x); watching.delete(x); laid.delete(x); }
  }
}
function follows(el, again) {
  sized ||= new ResizeObserver(all => {
    for (const { target: x } of all) {
      if (!x.isConnected || !x.querySelector('svg')) { sized.unobserve(x); watching.delete(x); laid.delete(x); continue; } /* it was taken away */
      const was = laid.get(x), wide = x.getBoundingClientRect().width;
      if (was && wide && Math.abs(wide - was.wide) > 1) was.again();
    }
  }); // hidden, it stays as it is
  pruneLines();
  laid.set(el, { wide: el.getBoundingClientRect().width, again }); watching.add(el); sized.observe(el);
}
/** A line in the same hand under what is chosen: a thread, a stem, a rule. It swells under the words of `under`, or at the places `at` (parts of its length), or where the line ends. size: how large the hand is. */
export function handLine(el, name, { under = [], at: places = null, size = 2.1 } = {}, plain = false) {
  const how = { under, at: places, size };
  const wait = toCome(plain); if (wait) { wait.then(() => el.isConnected && handLine(el, name, how, plain), () => hand && handLine(el, name, how, true)); return; }
  follows(el, () => handLine(el, name, how));
  const svg = shape('svg', { 'aria-hidden': 'true' }), g = shape('g'); el.querySelector('svg')?.remove(); el.append(svg); const { left, width: W, height: H } = svg.getBoundingClientRect(); if (!W) return;
  const scale = uiScale || 1, u = Math.min(size, Math.max(1.1, W / scale / 70)) * scale, at = W - 16 * u, said = under.map(m => m.getBoundingClientRect()).map(r => [r.left - left, r.right - left]).filter(([a, b]) => b > 0 && a < W).map(([a, b]) => [Math.max(0, a), Math.min(W, b)]), // a mark stands a little out of its word
    hits = places ? places.map(f => f * W) : said.length ? said.flatMap(([a, b]) => { const n = Math.max(1, Math.ceil((b - a) / (5 * u))); return Array.from({ length: n + 1 }, (_, i) => a + (b - a) * i / n); }).sort((a, b) => a - b) : [at - 7 * u, at, at, at + 5 * u], dens = hand.thickness(hits, 4 * u);
  g.setAttribute('transform', `translate(0 ${H / 2})`); svg.append(g);
  slot('strand', g, { from: 0, to: W, hits, half: x => Math.min(size > 2 ? 5 * u : 3.4 * u, 2.6 * u * Math.pow(dens(x), .62)), seed: seedOf(name), unit: u, kind: 'words', scale: u }, hand.yarn);
}
