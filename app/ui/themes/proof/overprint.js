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

/** What one ink prints of a cover: (x, y) → 0 to 1. Drawn first by the book's name, then by its picture once that is here. */
function plate(ref, w, h, then) {
  const work = wholeOf(ref), own = sheet(work?.id || ref, w, h), one = (say) => (x, y) => { const [a, b] = say(x, y); return Math.max(a, b * .9); };
  if (work && kit.hasPicture(work)) kit.picture(kit.coverOf(work), { onload() { then(one(tonesOf(this, w, h, false))); } });
  return one(own);
}

const has = new WeakSet(); // a place that is drawn twice before this file is here asks twice for the same page
export function overprint(main) {
  const page = main.querySelector('.page.finds'); if (!page || has.has(page)) return; has.add(page);
  const root = document.documentElement, here = () => page.isConnected && root.dataset.theme === 'proof', prints = new Map(), missed = new Set(); let all = new Map(), coming = false, form = '';

  /** The sheet of one discovery, kept: the page draws its rows afresh whenever it is scrolled. */
  function printed(d) {
    if (prints.has(d.id)) return prints.get(d.id);
    const u = kit.scale, [w, h] = (form === 'few' ? [72, 108] : [32, 48]).map((v) => Math.round(v * u)), share = over(d.strength), step = Math.round(w * (1 - share)), down = Math.round(h * .07), W = w + step, H = h + down;
    const c = kit.h('canvas', { class: 'p-two', 'aria-hidden': 'true', width: W, height: H, style: { width: W + 'px', height: H + 'px' } }), night = root.dataset.light === 'night', g = c.getContext('2d'), look = colours(root), blue = hex(look('--p-you')), red = hex(look('--s-claude'));
    const both = night ? red : blue.map((v, i) => Math.round(v * red[i] / 255 * .7 + 14)), says = []; // by night the two together would be pink
    const draw = () => {
      if (says.length < 2) return; const img = g.createImageData(W, H);
      for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) {
        const a = x < w && y < h && says[0](x, y) > bayer(x, y), b = x >= step && y >= down && says[1](x - step, y - down) > bayer(x + 3, y + 5); if (!a && !b) continue;
        img.data.set([...(a && b ? both : a ? blue : red), 255], (y * W + x) * 4);
      }
      g.putImageData(img, 0, 0);
    };
    d.nodes.slice(0, 2).forEach((n, i) => { says[i] = plate(n.ref, w, h, (say) => { says[i] = say; draw(); }); }); c.share = share; draw();
    prints.set(d.id, c); return c;
  }
  async function ask() {
    const found = new Map(); let cursor = '';
    do { const some = await api('GET', '/api/discoveries?limit=200' + (cursor ? '&cursor=' + encodeURIComponent(cursor) : '')); for (const d of some.items) found.set(d.id, d); cursor = some.nextCursor; } while (cursor);
    all = found; coming = false; look();
  }
  function look() {
    if (!here()) return stop();
    const ix = page.querySelector('.ix'), now = ix ? ix.classList.contains('few') ? 'few' : 'many' : ''; if (!now) return;
    if (now !== form) { form = now; prints.clear(); }
    let unknown = false;
    for (const row of ix.querySelectorAll('.ix-body > .ix-row')) {
      const title = row.querySelector('.ix-title'), { id } = row.dataset, d = all.get(id);
      if (d) { if (!title.querySelector('.p-two')) title.prepend(printed(d)); } else if (!missed.has(id)) unknown = true;
    }
    if (!unknown || coming) return; // one that came since is asked for once
    coming = true; ask().catch(() => { coming = false; }).finally(() => { for (const row of ix.querySelectorAll('.ix-row')) if (!all.has(row.dataset.id)) missed.add(row.dataset.id); });
  }
  const again = () => { page.querySelectorAll('.p-two').forEach((c) => c.remove()); prints.clear(); };
  const watch = new MutationObserver(look), light = new MutationObserver(() => { if (!here()) return stop(); again(); look(); });
  let wide = kit.scale; const size = new ResizeObserver(() => { if (kit.scale !== wide) { wide = kit.scale; again(); } look(); });
  function stop() { has.delete(page); watch.disconnect(); light.disconnect(); size.disconnect(); again(); }
  watch.observe(page, { childList: true, subtree: true }); watch.observe(main, { childList: true }); size.observe(page); light.observe(root, { attributeFilter: ['data-light', 'data-theme'] });
  look();
}
