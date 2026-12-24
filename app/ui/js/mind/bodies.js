/* Agents' memory as three bodies. What an agent is sure of lies on its body, large; what it only supposes lies outside it,
   small. Here is found how large the words can be and how wide each part is, so that a few claims fill the page and many
   still fit on it; the theme draws what they lie on (its slot `minds`, docs/THEMES.md). */
import { shape, wander } from '../dom.js';
import { scale, textZoom } from '../scale.js';
import { state } from '../state.js';
import { coming, slot } from '../themes.js';

const LEAST = .9, MOST = 2.4; // how far the words may shrink and grow
const unit = () => scale * textZoom(); // --u, in pixels: with larger letters everything here is larger
export const MANY = 5; // more guesses than this may stand in two columns
const CROWD = [0, .42, .5, .56], SHARE = { sure: .32, fair: .21, guess: .16 }, WANTS = { sure: 3.4, fair: 2.1, guess: 2 }; // of the width of a mind; and what a letter wants of the rest

/** An edge that was torn, cut or drawn by hand: a closed line round a box. amp: how far it strays; step: how finely. */
export function edge([x0, y0, x1, y1], seed, { amp = 5, step = 6, skew = 0 } = {}) {
  const a = wander(seed), b = wander(seed + 37), at = (d) => (a(d / 41) * .62 + b(d / 11) * .28 + b(d / 3.7 + 9) * .16) * amp, s = (n) => a(n * 7.3) * skew;
  const corners = [[x0 + s(1), y0 + s(2)], [x1 + s(3), y0 + s(4)], [x1 + s(5), y1 + s(6)], [x0 + s(7), y1 + s(8)]], out = []; let gone = seed * 100;
  corners.forEach(([ax, ay], i) => {
    const [bx, by] = corners[(i + 1) % 4], long = Math.hypot(bx - ax, by - ay), n = Math.max(2, Math.round(long / step)), nx = (by - ay) / long, ny = (ax - bx) / long;
    for (let k = 0; k < n; k++) { const t = k / n, d = at(gone + t * long); out.push(`${(ax + (bx - ax) * t + nx * d).toFixed(1)} ${(ay + (by - ay) * t + ny * d).toFixed(1)}`); }
    gone += long + 50;
  });
  return `M${out.join('L')}Z`;
}

/** Lays the page out and has it drawn, again whenever its room changes. Returns how to stop. */
export function bodies(page) {
  const minds = [...page.querySelectorAll('.vc')], ground = shape('svg', { class: 'vc-ground', 'aria-hidden': 'true' }), over = shape('svg', { class: 'vc-over', 'aria-hidden': 'true' });
  page.prepend(ground); page.append(over);
  const parts = minds.map((m) => [...m.querySelectorAll('.vz')].map((z) => ({ z, name: z.dataset.part, words: z.firstElementChild, said: [...z.querySelectorAll('.cl')].map((c) => c.textContent.length) })));
  const front = minds[page.dataset.front - 1], none = page.classList.contains('none');
  const narrow = () => page.clientWidth < 860 * unit(); // there what is less sure stands under what is surer, beside the body
  const claims = [...page.querySelectorAll('.cl')], cut = () => claims.filter((c) => !('long' in c.dataset) && c.scrollWidth > c.clientWidth + 1); // a word is longer than its part is wide
  const tight = () => page.scrollHeight > page.clientHeight + 1;
  /** Each part has a share of the width, and of what is left as much as its words want. Many guesses may be given more (CROWD). */
  function wide(crowds = []) {
    page.toggleAttribute('data-narrow', narrow());
    parts.forEach((p, i) => {
      const want = p.map((x) => x.said.reduce((n, long) => n + 40 + long * WANTS[x.name], 0)), all = want.reduce((x, y) => x + y);
      const share = p.map((x) => (none ? { sure: .6, guess: .4 }[x.name] : x.name === 'sure' && !x.said.length ? .14 : SHARE[x.name])), left = 1 - share.reduce((x, y) => x + y), crowd = CROWD[crowds[i]];
      const parts = narrow() ? [none ? .6 : .55, none ? .4 : .45] : crowd ? p.map((x, k) => (x.name === 'guess' ? crowd : (1 - crowd) * share[k] / (1 - left - SHARE.guess))) : share.map((x, k) => x + (all ? left * want[k] / all : k === share.length - 1 ? left : 0));
      minds[i].style.setProperty('--parts', parts.map((x, k) => `minmax(${p[k].said.length || narrow() ? 0 : 'min-content'}, ${x.toFixed(3)}fr)`).join(' '));
    });
  }
  /** How large the words are. The mind you brought forward takes all the room there is; the other two keep to what they need. */
  let k = 1; const of = (mind) => (front && mind !== front ? Math.min(k, 1) : k), size = (to) => { k = to; for (const m of minds) m.style.setProperty('--k', of(m).toFixed(3)); };
  /** A claim with a word that is longer than its part is wide is smaller than the others; only when that is not enough is the word broken. */
  const long = () => { for (const c of cut()) { c.dataset.long = ''; if (![.9, .8, .7].some((k) => { c.style.setProperty('--k', k); return c.scrollWidth <= c.clientWidth + 1; })) { c.dataset.long = 'broken'; c.style.setProperty('--k', LEAST); } } };
  /** The words of a part grow until they fill the height their mind has, whichever part has made it so high. */
  function fill() {
    const grow = parts.flatMap((p, i) => p.filter((x) => x.said.length && x.name !== 'guess').map((x) => ({ x, lo: of(minds[i]), hi: Math.min(MOST, of(minds[i]) * (x.name === 'sure' ? 2 : 1.5)) }))), put = (g, v) => g.x.z.style.setProperty('--k', v.toFixed(3));
    for (const g of grow) { const css = getComputedStyle(g.x.z); g.high = g.x.z.clientHeight - parseFloat(css.paddingTop) - parseFloat(css.paddingBottom) - 8 * unit(); }
    for (let i = 0; i < 6; i++) {
      for (const g of grow) put(g, g.now = (g.lo + g.hi) / 2);
      for (const g of grow) g.over = g.x.words.offsetHeight > g.high || g.x.words.scrollWidth > g.x.words.clientWidth;
      for (const g of grow) if (g.over) g.hi = g.now; else g.lo = g.now;
    }
    for (const g of grow) put(g, g.lo);
  }
  let was = ''; const room = () => [page.clientWidth, page.clientHeight, ...minds.map((m) => m.offsetHeight)].join();
  function fit() {
    if (!page.isConnected) return;
    ground.replaceChildren(); over.replaceChildren(); ground.style.height = over.style.height = '0';
    for (const x of parts.flat()) x.z.style.removeProperty('--k');
    for (const c of claims) { delete c.dataset.long; c.style.removeProperty('--k'); }
    wide(); size(1); long(); let lo = LEAST, hi = MOST; const large = () => tight() || cut().length; size(hi);
    if (large()) { for (let i = 0; i < 6; i++) { const at = (lo + hi) / 2; size(at); if (large()) hi = at; else lo = at; } size(lo); }
    if (tight()) { // they will not all fit: each mind takes the widths with which it is least high
      const best = parts.map(() => [Infinity, 0]);
      CROWD.forEach((_, n) => { wide(parts.map((p) => (p.at(-1).said.length > MANY ? n : 0))); parts.forEach((p, i) => { const high = Math.max(...p.map((x) => x.words.offsetHeight)); if (high < best[i][0]) best[i] = [high, n]; }); });
      wide(best.map((x) => x[1]));
    }
    long(); fill(); draw(); was = room();
  }
  function draw() {
    const o = page.getBoundingClientRect(), up = page.scrollTop, box = (r) => [r.left - o.left, r.top - o.top + up, r.right - o.left, r.bottom - o.top + up], w = page.clientWidth, h = page.scrollHeight;
    for (const s of [ground, over]) { s.setAttribute('width', w); s.setAttribute('height', h); s.style.height = h + 'px'; }
    const add = (to, tag, attrs) => { const e = shape(tag, attrs); to.append(e); return e; }, defs = add(ground, 'defs');
    const ctx = { w, h, u: unit(), light: state.light, add, defs, wander, edge, minds: minds.map((el, i) => { const all = box(el.getBoundingClientRect()), parts = Object.fromEntries([...el.querySelectorAll('.vz')].map((z) => [z.dataset.part, box(z.getBoundingClientRect())])), [, a, , b] = narrow() && parts.fair || all; return {
      el, agent: el.dataset.agent, seed: i + 1, box: all, parts, reach: [a, b],
      claims: [...el.querySelectorAll('.cl')].map((c) => ({ part: c.closest('.vz').dataset.part, contested: c.dataset.status === 'contested', box: box(c.getBoundingClientRect()), words: box(wordsOf(c)), lines: [...c.querySelector('.cl-say span').getClientRects()].map(box) })),
    }; }) };
    page.toggleAttribute('data-drawn', !coming('minds') && slot('minds', ground, ctx)); // until its drawing has come: ink on the bare ground
    for (const m of ctx.minds) m.claims.forEach((c, n) => { if (c.contested) cross(over, c, m.seed * 50 + n); });
  }
  const wait = coming('minds'); if (wait) wait.then(fit, () => {});
  fit(); document.fonts.ready.then(fit);
  if (front) requestAnimationFrame(() => setTimeout(() => { if (page.isConnected && !page.scrollTop && tight()) page.scrollTop = front.offsetTop - 24 * unit(); })); // the one you brought forward is in sight
  const watch = new ResizeObserver(() => requestAnimationFrame(() => { if (room() !== was) fit(); })); for (const e of [page, ...minds]) watch.observe(e);
  return () => watch.disconnect();
}

/** The box the words of a claim fill, with what you said to it. */
function wordsOf(c) { const r = document.createRange(); r.selectNodeContents(c); const all = [...r.getClientRects()]; return { left: Math.min(...all.map((x) => x.left)), top: Math.min(...all.map((x) => x.top)), right: Math.max(...[...c.querySelectorAll('span, .cl-reply')].flatMap((e) => { r.selectNodeContents(e); return [...r.getClientRects()].map((x) => x.right); })), bottom: Math.max(...all.map((x) => x.bottom)) }; }
/** What you contested, crossed out by hand: a stroke through each line. */
function cross(over, { lines }, seed) {
  const r = wander(seed), u = unit();
  lines.forEach(([x0, y0, x1, y1], i) => {
    const y = (y0 + y1) / 2 + 2 * u, long = x1 - x0, lean = (2 + r(i + .5) * 3) * u, d = [`M${x0 - 5 * u} ${y + lean}`];
    for (let k = 1; k <= 4; k++) { const x = x0 - 5 * u + (long + (12 + 5 * r(i)) * u) * k / 4; d.push(`Q${(x - long / 8).toFixed(1)} ${(y + r(i * 9 + k) * 3.4 * u).toFixed(1)} ${x.toFixed(1)} ${(y + lean * (1 - k / 2) + r(i * 5 + k + .3) * 1.6 * u).toFixed(1)}`); }
    over.append(shape('path', { d: d.join(''), class: 'vc-cross', 'stroke-width': 2.6 * u }));
  });
}
