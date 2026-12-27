// A discovery is where two books meet, and here it is printed so: the cover of the one in blue and that of the other in vermilion, on one
// sheet. The surer the agent was, the further the one plate lies over the other: a quarter for a guess, half for fairly sure,
// three quarters for sure. What is no book, a note of yours, has the sheet its name gives it, as a book without a cover has.
import { api } from '../../js/archive.js';
import * as kit from '../../js/theme-kit.js';
import { sureWord, wholeOf } from '../../js/mind/join.js';
import { colours } from '../../js/nothing.js';
import { bayer, sheet, tonesOf } from './theme.js';

export const over = (strength) => ({ sure: .75, 'fairly sure': .5 })[sureWord(strength)] || .25;
const hex = (v) => [1, 3, 5].map((i) => parseInt(v.slice(i, i + 2), 16));

/** What one ink prints of a cover, as a table of 0 to 1: by the book's name first, then by its picture. Kept, for the same few books come
    again and again. then: called when the picture is there. */
const plates = new Map();
function plate(ref, w, h, then) {
  const work = wholeOf(ref), id = work?.id || ref, key = [id, w, h, work && kit.hasPicture(work) ? kit.coverOf(work) : ''].join(' '); let it = plates.get(key);
  if (!it) {
    const table = (say) => Float32Array.from({ length: w * h }, (_, i) => { const [a, b] = say(i % w, Math.floor(i / w)); return Math.max(a, b * .9); });
    if (plates.size > 300) plates.clear(); plates.set(key, it = { tones: table(sheet(id, w, h)), waits: work && kit.hasPicture(work) ? [] : null });
    if (it.waits) { const done = (tones) => { if (tones) it.tones = tones; const all = it.waits; it.waits = null; all.forEach((f) => f()); }; kit.picture(kit.coverOf(work), { onload() { done(table(tonesOf(this, w, h, false))); }, onerror() { done(); } }); }
  }
  it.waits?.push(then); return it;
}
const idle = window.requestIdleCallback || ((f) => setTimeout(() => f({ timeRemaining: () => 4 }), 30));

// What was read and what was printed outlives the page, which is drawn afresh whenever an answer comes.
let all = new Map(), prints = new Map();
const has = new WeakSet(); // a place that is drawn twice before this file is here asks twice for the same page
export function overprint(main) {
  const page = main.querySelector('.page.finds'); if (!page || has.has(page)) return; has.add(page);
  const root = document.documentElement, here = () => page.isConnected && root.dataset.theme === 'proof', missed = new Set(); const waiting = []; let coming = false, high = 0, turn = false, tried = '', ready = '', failed = 0;

  const keyOf = (d) => [d.id, d.strength, ...d.nodes.map((n) => n.ref), high, root.dataset.light].join(' ');
  /** The sheet of one discovery: a canvas that is there at once, and printed when there is time. */
  function printed(d) {
    const key = keyOf(d); if (prints.has(key)) return prints.get(key);
    const h = high, w = Math.round(h / 1.5), share = over(d.strength), step = Math.round(w * (1 - share)), down = Math.round(h * .07), W = w + step, H = h + down;
    const c = kit.h('canvas', { class: 'p-two', 'aria-hidden': 'true', width: W, height: H, style: { width: W + 'px', height: H + 'px' } }), night = root.dataset.light === 'night', look = colours(root), blue = hex(look('--p-you')), red = hex(look('--s-claude'));
    const both = night ? red : blue.map((v, i) => Math.round(v * red[i] / 255 * .7 + 14)); // by night the two together would be pink
    const draw = () => {
      const says = d.nodes.slice(0, 2).map((n) => plate(n.ref, w, h, () => soon(draw))), g = c.getContext('2d'), img = g.createImageData(W, H), p = img.data;
      if (says.some((s) => s.waits)) return; // its pictures are on their way
      for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) {
        const a = x < w && y < h && says[0].tones[y * w + x] > bayer(x, y), b = x >= step && y >= down && says[1].tones[(y - down) * w + x - step] > bayer(x + 3, y + 5); if (!a && !b) continue;
        const ink = a && b ? both : a ? blue : red, i = (y * W + x) * 4; p[i] = ink[0]; p[i + 1] = ink[1]; p[i + 2] = ink[2]; p[i + 3] = 255;
      }
      g.putImageData(img, 0, 0); c.dataset.printed = '';
    };
    if (prints.size > 1200) prints = new Map(); prints.set(key, c); soon(draw); return c;
  }
  /** In idle time, a few at a time: never while you scroll. */
  function soon(draw) { if (!waiting.includes(draw)) waiting.push(draw); if (!turn) { turn = true; idle(work, { timeout: 1500 }); } }
  function work(time) { turn = false; do waiting.shift()?.(); while (waiting.length && time.timeRemaining() > 3); if (waiting.length) { turn = true; idle(work, { timeout: 1500 }); } }

  async function ask() {
    const found = new Map(); let cursor = '';
    do { const some = await api('GET', '/api/discoveries?limit=200' + (cursor ? '&cursor=' + encodeURIComponent(cursor) : '')); for (const d of some.items) found.set(d.id, d); cursor = some.nextCursor; } while (cursor);
    all = found; failed = 0;
  }
  /** How high a sheet can be: as the room over a title says (theme.css), or as a row of a long list. 0: there is no room. */
  function room(ix) {
    const u = kit.scale; if (!ix.matches('.few')) return innerWidth < 1100 ? 0 : Math.round(48 * u);
    const title = ix.querySelector('.ix-body .ix-title'), free = title ? parseFloat(getComputedStyle(title).paddingTop) : 0; return free < 68 * u ? 0 : Math.round(free - 24 * u);
  }
  function look() {
    if (!here()) return stop();
    const ix = page.querySelector('.ix'), rows = ix ? [...ix.querySelectorAll('.ix-body > .ix-row')] : []; if (!rows.length) return;
    // A few stand whole, as without the sheets: where they do not, or the room over a title is too small for one, they get none.
    const as = [innerWidth, innerHeight, rows.length < 5 && !ix.querySelector('.ix-find').value && rows.map((r) => r.dataset.id)].join(), bare = page.classList.contains('no-sheets');
    if (bare && tried !== as) { page.classList.remove('no-sheets'); return; } // the page measures its rows again
    if (rows.length < 5 && !bare && tried !== as && !ix.querySelector('.ix-find').value && (!ix.matches('.few') || !room(ix))) { tried = as; page.classList.add('no-sheets'); return; }
    high = bare && ix.matches('.few') ? 0 : room(ix); let unknown = false;
    for (const row of rows) {
      const title = row.querySelector('.ix-title'), { id } = row.dataset, d = all.get(id), was = title.querySelector('.p-two');
      if (!d) { if (!missed.has(id)) unknown = true; continue; }
      const now = high ? printed(d) : null; if (was !== now) { was?.remove(); if (now) title.prepend(now); }
    }
    const next = [high, root.dataset.light, kindOf(rows), all.size].join(); if (high && next !== ready && all.size) { ready = next; for (const d of ahead(kindOf(rows))) printed(d); }
    if (!unknown || coming) return; // one that came since is asked for once
    coming = true; ask().then(() => { for (const row of page.querySelectorAll('.ix-row')) if (!all.has(row.dataset.id)) missed.add(row.dataset.id); }).then(() => { coming = false; look(); }, () => { setTimeout(() => { coming = false; look(); }, Math.min(30000, 1000 * 2 ** failed++)); });
  }
  /** Those of the same kind, so that their sheets are ready when you come to them. */
  const kindOf = (rows) => all.get(rows[0]?.dataset.id)?.status, ahead = (kind) => [...all.values()].filter((d) => d.status === kind).slice(0, 600);
  const watch = new MutationObserver(look), light = new MutationObserver(look), size = new ResizeObserver(look);
  // What waits for idle time is printed all the same: the sheets are kept, and you may come back.
  function stop() { has.delete(page); watch.disconnect(); light.disconnect(); size.disconnect(); page.classList.remove('no-sheets'); page.querySelectorAll('.p-two').forEach((c) => c.remove()); }
  watch.observe(page, { childList: true, subtree: true }); watch.observe(main, { childList: true }); size.observe(page); light.observe(root, { attributeFilter: ['data-light', 'data-theme'] });
  look();
}
