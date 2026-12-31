// The contents of a book: a fish hangs down them by its tail. Each chapter is one of its bones, as long as the chapter is,
// in the pencil of the book's kind as far as you have read. Its head comes at the end of the book, and has its colour when
// you have read it.
import { on } from '../../js/bus.js';
import { sheet } from '../../js/nothing.js';
import { tell } from '../../js/read.js';
import * as kit from '../../js/theme-kit.js';
import { hand, inSight } from './hand.js';

const SPINE = 15, HEAD = 130, LEAST = 16; // how far the spine is from the edge, how much room the head has under the last chapter, and the shortest bone

/** What one row has of the fish. it: { i, long: its bone, from 0 to 1, read: how much of it is read, first, last, done, colours } */
function bone(row, it, u) {
  // Leave the page numbers to the right of the tail, in their own column with clear breathing room.
  const W = row.offsetWidth - (row.querySelector('.pp-p') ? Math.round(62 * u) : 0), H = row.offsetHeight, left = parseFloat(getComputedStyle(row).paddingLeft), up = 10 * u, down = (it.last ? HEAD : 14) * u;
  const el = kit.h('div', { class: 'lg-bone', 'aria-hidden': 'true', style: { top: -up + 'px', width: W + 'px', height: H + up + down + 'px' } });
  const g = sheet(el, { w: W, h: H + up + down }), { c, line, curve, ring, shape, wipe, pencil, r } = hand(row, g, u, 97 + it.i * 131), paint = (pts) => pencil(pts, ...it.colours), x = W - SPINE * u; g.translate(0, up);

  // The bone lies between this name and the next one.
  const room = x - left, long = LEAST * u + (room - LEAST * u) * it.long, tip = x - long, y = H, root = H - 13 * u, bow = Math.min(46 * u, long * .55);
  const top = curve([[x, root - 5 * u], [x - 9 * u, root - 1 * u], [x - 15 * u, y - 7 * u], [x - bow, y - 6 * u], [x - bow - (long - bow) * .4, y - 5.2 * u], [tip + (long - bow) * .3, y - 4 * u], [tip, y - 2 * u]], 14), low = curve([[tip, y - 2 * u], [tip + (long - bow) * .3, y - .2 * u], [x - bow - (long - bow) * .4, y + 1.2 * u], [x - bow, y + 1.2 * u], [x - 13 * u, y + 1.2 * u], [x - 5 * u, y - 3.5 * u], [x, root + 4 * u]], 14), whole = [...top, ...low];
  if (it.read > 0) { const to = tip + long * (1 - it.read); g.save(); g.beginPath(); g.rect(to, -up, W, H + up + down); g.clip(); paint(whole); g.restore(); }
  line(whole, 1.5, .45);

  // Its spine, a joint every few steps.
  const n = Math.max(2, Math.round(H / (12.7 * u)));
  for (let k = 0; k < n; k++) {
    const a = H * k / n + 1.4 * u, b = H * (k + 1) / n - 1.4 * u, m = (a + b) / 2, joint = [...curve([[x - 5 * u, a], [x - 2.4 * u, m - 1.5 * u], [x - 2.4 * u, m + 1.5 * u], [x - 5 * u, b]], 6), ...curve([[x + 5 * u, b], [x + 2.4 * u, m + 1.5 * u], [x + 2.4 * u, m - 1.5 * u], [x + 5 * u, a]], 6)];
    wipe(joint); if ((k + .5) / n <= it.read) paint(joint); line([...joint, joint[0]], 1.5, .35);
    line([[x + 3.4 * u, m], [x + (9 + 2 * r()) * u, m - 4 * u]], 1.3, .3);
  }
  if (it.first) for (const [dx, dy] of [[-12, -7], [-6, -9], [0, -7], [6, -9], [11, -7]]) line(curve([[x, 5 * u], [x + dx * .3 * u, 2 * u], [x + dx * .7 * u, (dy + 5) * u], [x + dx * u, dy * u]], 7), 1.7, .3);

  // Its head looks down, the way you read.
  if (it.last) {
    const hx = x - 46 * u, p = (a, b) => [hx + a * u, H + 14 * u + b * u];
    // The gill cover, the back at the right, the mouth below, and the jaw at the left, as its bones are.
    const cover = curve([p(-46, 10), p(-28, -4), p(20, -12), p(44, 4)], 20), back = curve([p(44, 4), p(56, 34), p(48, 62), p(22, 90), p(16, 97), p(6, 101), p(-2, 96)], 14), lip = curve([p(-2, 96), p(-1, 86), p(-5, 78), p(-13, 70)], 8), jaw = curve([p(-13, 70), p(-10, 80), p(-13, 90), p(-21, 91), p(-31, 90), p(-40, 74), p(-46, 60), p(-54, 40), p(-54, 24), p(-46, 10)], 12), skull = [...cover, ...back, ...lip, ...jaw];
    for (const a of [0, 1, 2, 3, 4]) { const f = p(-50, 20 + a * 5); line(curve([f, [f[0] - 8 * u, f[1] - 2 * u], [f[0] - 17 * u, f[1] - (7 - a * 2) * u], [f[0] - (24 - Math.abs(a - 2) * 3) * u, f[1] + (a * 7 - 16) * u]], 8), 1.8, .4); }
    wipe(skull); if (it.done) paint(skull); line([...skull, skull[0]], 3, .8);
    line(curve([p(-51, 26), p(-26, 14), p(26, 8), p(51, 22)], 20), 2.2, .6); line(curve([p(-52, 33), p(-26, 21), p(26, 15), p(52, 30)], 20), 1.3, .5);
    const eye = p(15, 54), out = ring(...eye, 11 * u); wipe(out); line(out, 2.5, .4); g.globalAlpha = 1; g.fillStyle = c('--p-you'); g.fill(shape(ring(eye[0] - 2 * u, eye[1] + 3 * u, 4.8 * u)));
    line(curve([p(30, 46), p(27, 36), p(12, 34), p(3, 42)], 10), 2, .4); line(ring(...p(9, 87), 1.5 * u, 8), 1.6, .2);
  }
  return el;
}

const held = new WeakMap();
const live = new Set();
let wired = false;
let sweepTimer = 0;
function sweep() {
  sweepTimer = 0;
  for (const ref of [...live]) {
    const el = ref.deref();
    if (!el) { live.delete(ref); continue; }
    if (!el.isConnected) {
      live.delete(ref);
      held.get(el)?.stop();
    }
  }
}
function wire() {
  if (wired) return;
  wired = true;
  on('theme', () => {
    sweep();
    for (const ref of [...live]) {
      const el = ref.deref();
      if (!el) { live.delete(ref); continue; }
      const ctl = held.get(el);
      if (!ctl) continue;
      if (kit.state.theme === 'legenda' && el.isConnected) requestAnimationFrame(() => ctl.redraw());
      else { live.delete(ref); ctl.stop(); }
    }
  });
  on('route', () => {
    sweep();
    if (sweepTimer) clearTimeout(sweepTimer);
    sweepTimer = setTimeout(sweep, 0);
  });
}

/** For the panel beside this page, each time its chapters are listed. */
export function contents(host, coloursOf) {
  const list = host?.querySelector(':scope > .page-panel:not(.desk-panel) > .pp-list');
  if (!list || held.has(list)) return;
  wire();
  let rows = new Map(), wide = 0, pending = [];
  const flush = () => {
    const batch = pending; pending = [];
    for (const [row, it, el] of batch) {
      if (rows.get(row) !== it || !row.isConnected) continue;
      row.querySelector('.lg-bone')?.remove();
      row.append(el);
    }
  };
  const near = inSight(list, (row) => {
    const it = rows.get(row); if (!it || it.drawn === wide || !row.offsetWidth) return;
    it.drawn = wide;
    const el = bone(row, it, kit.scale);
    if (!pending.length) queueMicrotask(flush);
    pending.push([row, it, el]);
  }, (row) => { const it = rows.get(row); if (it) it.drawn = null; row.querySelector('.lg-bone')?.remove(); });
  const clear = () => { near.stop(); pending = []; for (const row of rows.keys()) row.querySelector('.lg-bone')?.remove(); rows = new Map(); list.classList.remove('lg-fish'); };
  const sameBone = (a, b) => Boolean(a && a.i === b.i && a.first === b.first && a.last === b.last && a.done === b.done && Math.abs(a.long - b.long) < 1e-4 && Math.abs(a.read - b.read) < 1e-4 && a.colours.length === b.colours.length && a.colours.every((x, i) => x === b.colours[i]));
  function draw(force = false) {
    const all = [...list.children], texts = all.map((x) => kit.A.get(x._place?.textId)), work = kit.A.get(texts[0]?.workId);
    if (list.getAttribute('aria-label') !== 'Chapters' || !work || !texts.every((t) => t?.workId === work.id)) { clear(); return; }
    tell(work); const chars = texts.map((t) => t.chars || (t.words || 1) * 6), sum = chars.reduce((a, b) => a + b, 0), most = Math.max(...chars), far = Math.max(0, Math.min(1, work.progress || 0)) * sum, colours = coloursOf(work);
    const reuse = !force && list.classList.contains('lg-fish') && all.length === rows.size && all.every((row) => rows.has(row));
    if (!reuse) clear();
    let before = 0;
    all.forEach((row, i) => {
      const next = { i, long: Math.sqrt(chars[i] / most), read: Math.max(0, Math.min(1, (far - before) / chars[i])), first: !i, last: i === all.length - 1, done: far >= sum, colours };
      before += chars[i];
      if (reuse) {
        const prev = rows.get(row);
        if (sameBone(prev, next)) { if (prev.drawn !== wide || !row.querySelector('.lg-bone')) near.again(row); return; }
        rows.set(row, next);
        near.again(row);
      } else {
        rows.set(row, next);
      }
    });
    if (!reuse) { list.classList.add('lg-fish'); for (const row of all) near.watch(row); }
  }
  let dead = false;
  const ref = new WeakRef(list);
  const stop = () => {
    if (dead) return;
    dead = true;
    live.delete(ref);
    held.delete(list);
    listed.disconnect();
    sized.disconnect();
    clear();
  };
  const listed = new MutationObserver(() => { if (!list.isConnected) { stop(); return; } draw(false); });
  const sized = new ResizeObserver(() => { if (!list.isConnected) { stop(); return; } wide = list.clientWidth; for (const row of rows.keys()) near.again(row); });
  listed.observe(list, { childList: true }); sized.observe(list);
  held.set(list, {
    stop,
    redraw: () => { if (!dead && list.isConnected) draw(true); },
  });
  live.add(ref);
  draw(false);
}
