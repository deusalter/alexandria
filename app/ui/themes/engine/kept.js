// The index of your discoveries: at either end of a row its book is a wheel, cut into its chapters, each as wide as it is long and
// ruled as far as you have read. The chapter the passage stands in is filled in the colour of who found it, and an arrow stands at it.
import * as kit from '../../js/theme-kit.js';
import { wholeOf } from '../../js/mind/join.js';

const NS = 'http://www.w3.org/2000/svg', TAU = Math.PI * 2, f = (x) => Math.round(x * 100) / 100, INDEX = /^(new|kept|contested|dismissed)$/;

/** The chapters of a book or a draft, in their order: [{ id, long }]. A part may go by the text of its first chapter and be as long as
    all of them, and a chapter may have its headings under it, in the same text: each text counts once, by its own length. */
export function chaptersOf(whole) {
  if (whole?.chapters) return whole.chapters.map((c) => ({ id: c.id, long: c.words || 0 }));
  const all = new Map(), walk = (list) => { for (const x of list || []) { const under = x.children || [], part = under.some((c) => c.textId === x.textId) && under.some((c) => c.textId !== x.textId); if (x.textId && !part && !all.has(x.textId)) all.set(x.textId, x.chars || 0); walk(under); } };
  walk(whole?.toc); return [...all].map(([id, long]) => ({ id, long }));
}
/** Where on the wheel each chapter begins and ends, as parts of the whole round: { cuts: [[from, to]], at } with at the one of this ref, or -1. */
export function round(ref) {
  const id = String(ref || '').split(/[:#]/)[0], whole = wholeOf(ref), all = chaptersOf(whole), sum = all.reduce((s, c) => s + c.long, 0);
  if (!sum) return null;
  let from = 0; return { cuts: all.map((c) => [from, from += c.long / sum]), at: all.findIndex((c) => c.id === id), read: Math.max(0, Math.min(1, whole.progress || 0)) };
}

/** How large a wheel is in a row of this height, or 0 where a small one stands; and how far its hole goes. */
const large = (ix, high, u) => { const size = Math.min(140 * u, high - 12 * u); return ix.classList.contains('few') && size >= 96 * u ? size : 0; }, inner = (size, u) => size / 2 - 21 * u;
let ink = {}, prints = new Map(); // of this light and this size of the window
/** The picture of a small wheel. Two passages of one chapter have the same. */
function print(rim, lines, here, agent, size, u) {
  const key = [agent, here, lines].join(); if (prints.has(key)) return prints.get(key);
  const el = document.createElement('canvas'), sharp = window.devicePixelRatio || 1, pen = el.getContext('2d'); el.width = el.height = Math.ceil(size * sharp); pen.scale(sharp, sharp);
  const disc = new Path2D(rim); pen.fillStyle = ink.leaf; pen.fill(disc); pen.strokeStyle = ink.ink; pen.globalAlpha = .75; pen.lineWidth = .5 * u; pen.stroke(new Path2D(lines)); pen.globalAlpha = 1;
  if (here) { pen.fillStyle = ink[agent] || ink.accent; pen.fill(new Path2D(here), 'evenodd'); } pen.lineWidth = .9 * u; pen.stroke(disc); prints.set(key, el.toDataURL()); return prints.get(key);
}
/** size: across, in pixels; u: one pixel, scaled. Small ones have no teeth and no ruling. */
function wheel({ cuts, at, read }, size, u, agent) {
  const c = size / 2, small = size < 60 * u, R = c - u, root = small ? R : R - 4 * u, out = small ? R : root - 3 * u, inn = small ? R * .55 : inner(size, u), D = (p) => p * TAU - TAU / 4;
  const pt = (r, p) => `${f(c + r * Math.cos(D(p)))} ${f(c + r * Math.sin(D(p)))}`, cut = (r0, r1, p) => `M${pt(r0, p)}L${pt(r1, p)}`, ring = (r) => `M${f(c + r)} ${f(c)}A${f(r)} ${f(r)} 0 1 1 ${f(c - r)} ${f(c)}A${f(r)} ${f(r)} 0 1 1 ${f(c + r)} ${f(c)}Z`;
  const piece = (r0, r1, a, b) => b - a > .999 ? ring(r1) + ring(r0) : `M${pt(r1, a)}A${f(r1)} ${f(r1)} 0 ${b - a > .5 ? 1 : 0} 1 ${pt(r1, b)}L${pt(r0, b)}A${f(r0)} ${f(r0)} 0 ${b - a > .5 ? 1 : 0} 0 ${pt(r0, a)}Z`;
  let rim = '', lines = '', ruled = '';
  if (small) rim = ring(R); else { const n = Math.round(TAU * R / (11 * u)); for (let i = 0; i < n; i++) for (const [t, r] of [[0, root], [.16, R], [.46, R], [.62, root]]) rim += (rim ? 'L' : 'M') + pt(r, (i + t) / n); rim += 'Z'; }
  // Cuts closer than two pixels would be a grey: of those only every so many is drawn, and the lengths stay what they are.
  let last = -1; const least = (small ? 3 : 2) * u / (TAU * out); if (cuts.length > 1) for (const [a] of cuts) if (a - last >= least) { lines += cut(inn, out, a); last = a; }
  if (!small) for (let p = 0, d = 2.6 * u / (TAU * out); p < read; p += d) ruled += cut(inn, out, p);
  let here = '';
  if (at >= 0) {
    const [a, b] = cuts[at], mid = (a + b) / 2, wide = Math.max(b - a, 2.5 * u / (TAU * out)), tip = inn - 1.5 * u, base = tip - 7 * u, side = 3.4 * u / (TAU * base);
    here = piece(inn, out, mid - wide / 2, mid + wide / 2) + (small ? '' : `M${pt(tip, mid)}L${pt(base, mid - side)}L${pt(base, mid + side)}Z`);
  }
  const data = { agent, cuts: cuts.length, from: at < 0 ? null : f(cuts[at][0] * 360), to: at < 0 ? null : f(cuts[at][1] * 360), read: f(read) }, dress = (el) => { for (const k in data) if (data[k] != null) el.dataset[k] = data[k]; el.setAttribute('aria-hidden', 'true'); return el; };
  if (small) return dress(kit.h('img', { class: 'pe-book small', alt: '', src: print(rim, lines + ring(inn), here, agent, size, u), style: { width: size + 'px', height: size + 'px' } })); // a picture, not a drawing: there may be hundreds of them
  const el = document.createElementNS(NS, 'svg'); for (const [k, v] of [['class', 'pe-book'], ['width', f(size)], ['height', f(size)]]) el.setAttribute(k, v);
  el.innerHTML = `<path class="k-disc" d="${rim}"/><path class="k-hair" d="${ruled}"/><path class="k-ln" d="${lines + ring(out) + ring(inn)}"/><path class="k-here" fill-rule="evenodd" d="${here}"/>`; dress(el);
  return el;
}

export function kept(main) {
  const drawn = new Map(), beside = kit.h('div', { class: 'pe-beside', 'aria-hidden': 'true' }); let ix = null, list = null, now = '', big = false; // list: the one the wheels were last drawn for, also while another theme is worn
  const placed = new Map(), tops = new Set(); // id → where its row stands, for the small ones that are on the page
  const root = parseFloat(getComputedStyle(document.documentElement).fontSize) / 16;
  const here = () => main.isConnected && document.documentElement.dataset.theme === 'engine' && kit.state.route.surface === 'discovery' && INDEX.test(kit.state.route.arg || '');
  /** The wheel of one side of a row: drawn once. */
  const of = (id, side, size, k) => {
    const key = id + '\n' + side; if (!drawn.has(key)) { const d = kit.A.discoveries.find((x) => x.id === id), r = d && round(d.nodes[side]?.ref); drawn.set(key, r ? wheel(r, size, k, d.agent) : null); }
    return drawn.get(key);
  };
  /** While you scroll the wheels are drawn between two pictures: a row comes long before it is in sight. */
  let idle = 0; const soon = () => { if (!here()) return list?.isConnected ? undefined : stop(); if (!ix?.isConnected || !beside.firstChild) return look(); idle ||= window.requestIdleCallback(() => { idle = 0; look(); }, { timeout: 120 }); };
  const clear = () => { placed.clear(); tops.clear(); beside.replaceChildren(); };
  function look() {
    if (!here()) return stop();
    const is = main.querySelector('.ix'), rows = is ? [...is.querySelectorAll('.ix-body > .ix-row')] : []; if (!rows.length) return clear();
    const k = kit.scale * root, high = parseFloat(rows[0].style.height), size = large(is, high, k), key = [high, k, is.className, innerWidth, window.devicePixelRatio, kit.state.light, rows[0].parentElement.style.height].join(), other = is !== ix || key !== now;
    if (other) { drawn.clear(); prints = new Map(); const css = getComputedStyle(document.documentElement); ink = Object.fromEntries(['leaf', 'ink', 'accent', 'p-claude', 'p-codex', 'p-antigravity'].map((x) => [x.replace('p-', ''), css.getPropertyValue('--' + x).trim()])); clear(); ix = list = is; now = key; is.querySelector('.ix-view').append(beside); }
    // Large ones hold the names of their books, where all of them have room in one.
    const bare = size ? rows.filter((r) => !r.querySelector('.pe-book')) : [], names = bare.flatMap((r) => [...r.querySelectorAll('.ix-book')]);
    if (!size) big = false; else if (other) { for (const n of names) n.classList.add('in-wheel'); big = names.every((n) => { const t = document.createRange(); t.selectNodeContents(n); const b = t.getBoundingClientRect(); return Math.hypot(b.width, b.height) <= 2 * inner(size, k) - 14 * k; }); }
    if (big) { names.forEach((name, i) => { const it = of(bare[i >> 1].dataset.id, i % 2, size, k); name.classList.toggle('in-wheel', !!it); if (it) name.append(it); }); return; }
    for (const n of names) n.classList.remove('in-wheel');
    // Else a small one stands at the edge, beside each name. It lies in the page that scrolls, so it goes along by itself: only a row that
    // was never in sight has something done for it. When what you look for puts another row in its place, all are laid anew.
    let fresh = rows.filter((r) => placed.get(r.dataset.id) !== r.style.top); if (!fresh.length) return;
    if (fresh.some((r) => placed.has(r.dataset.id) || tops.has(r.style.top))) { clear(); fresh = rows; }
    const some = []; for (const row of fresh) { placed.set(row.dataset.id, row.style.top); tops.add(row.style.top); for (const side of [0, 1]) { const it = of(row.dataset.id, side, 26 * k, k); if (it) { it.style.top = parseFloat(row.style.top) + high / 2 - 13 * k + 'px'; it.dataset.id = row.dataset.id; it.classList.toggle('far', !!side); some.push(it); } } }
    beside.append(...some);
    // Those that are far away go: hundreds of them would be asked at every step of a scroll whether they are in sight.
    if (beside.childElementCount > 160) { const mid = parseFloat(rows[rows.length >> 1].style.top); for (const it of [...beside.children]) if (Math.abs(parseFloat(it.style.top) - mid) > 30 * high) { const top = placed.get(it.dataset.id); placed.delete(it.dataset.id); tops.delete(top); it.remove(); } }
  }
  const watch = new MutationObserver(soon), stop = () => { watch.disconnect(); worn.disconnect(); window.cancelIdleCallback(idle); beside.remove(); if (going === stop) going = null; };
  // While you type in Find the page itself waits with another theme: the wheels go at once, and come back with this one. It is asked of
  // the document, for the theme is told before its sheet is there.
  const worn = new MutationObserver(() => { if (here()) return look(); beside.remove(); for (const x of main.querySelectorAll('.pe-book')) { x.parentElement.classList.remove('in-wheel'); x.remove(); } ix = null; });
  worn.observe(document.documentElement, { attributes: true, attributeFilter: ['data-theme', 'data-light'] });
  going?.(); going = stop; watch.observe(main, { childList: true, subtree: true }); look();
}
let going = null; // the one that looks after the page
