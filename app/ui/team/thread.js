// The thread of what you pointed at, through the whole draft, as the theme draws a name; with a knot at every place an agent
// has been. It stands in a margin, so it is a small one: from where it enters to where it is last seen.
import { h, shape } from '../js/dom.js';

const seedOf = (s) => { let n = 7; for (const c of s) n = (n * 31 + c.codePointAt(0)) % 997; return n; };
const APART = 13;
let kit = null; const fetched = () => import('../studio/strand.js').then((m) => { kit = m; });      // with the first thread, and not before

// o: { slot(name, el, ctx, plain), coming(name), press(id), go() }. draw(line, { name, wide, knots: [{ id, f, by, state, label, here, further }], working, eye: { has: [{ from, to }], now, writes } }).
export function makeThread(o) {
  const strand = shape('svg', { class: 'thr-strand', 'aria-hidden': 'true' }), knots = h('div', { class: 'thr-knots' }), eyes = h('div', { class: 'thr-eyes', 'aria-hidden': 'true' }), el = h('div', { class: 'thr-line' }, strand, eyes, knots); let drew = '', at = () => 0, last = null;
  function draw(line, { name = '', wide, knots: list = [], working = false, eye = null }) {
    if (!line || !(wide > 20)) return; last = [line, { name, wide, knots: list, working, eye }]; const coming = o.coming?.('strand'); if (coming) coming.then(() => { drew = ''; draw(...last); }, () => {});      // a theme you have just changed to: its own line, when it is here
    const whole = line.to - line.from < .04, from = whole ? 0 : line.from, to = whole ? 1 : line.to, x0 = 3, x1 = wide - 7, X = (f) => x0 + (Math.min(to, Math.max(from, f)) - from) / (to - from) * (x1 - x0); at = X;
    const key = JSON.stringify([line, name, Math.round(wide), document.documentElement.dataset.theme]); if (!kit) fetched().then(() => draw(...last), () => {}); else if (key !== drew) {
      drew = key; strand.replaceChildren(); strand.setAttribute('width', wide); strand.setAttribute('height', 30); const g = shape('g', { transform: 'translate(0 15)' }); strand.append(g);
      const hits = line.hits.map(X), dens = kit.thickness(hits, (x1 - x0) * .012 + 3), half = (x) => Math.min(6, .6 + 1.7 * dens(x)); o.slot('strand', g, { from: x0, to: x1, hits, half, seed: seedOf(name), unit: 1, kind: 'people', scale: 1 }, kit.yarn);
    }
    // While it is at work: under the thread every chapter it has read, and at the one it is in now it moves.
    const part = (x, cls) => { const a = X(x.from), b = X(x.to); return x.to <= from || x.from >= to ? null : h('span', { class: cls, 'data-at': x.from, style: { left: a + 'px', width: Math.max(3, b - a - 1.5) + 'px' } }); }, at_ = working && eye?.now && part(eye.now, 'thr-shuttle at' + (eye.writes ? ' writes' : '')), old = new Set([...eyes.children].map((x) => x.dataset.at));
    eyes.replaceChildren(...(working && eye ? eye.has.map((x) => part(x, 'thr-read' + (old.has(String(x.from)) ? '' : ' new'))).filter(Boolean) : []));
    // Knots never lie on one another: those that would are moved along the thread, and all of them stay on it.
    const row = [...list].sort((a, b) => a.f - b.f), gap = Math.min(APART, (x1 - x0) / Math.max(1, row.length)), xs = row.map((k) => X(k.f)); for (let i = 1; i < xs.length; i++) xs[i] = Math.max(xs[i], xs[i - 1] + gap); let ceil = x1; for (let i = xs.length - 1; i >= 0; i--) { xs[i] = Math.min(xs[i], ceil); ceil = xs[i] - gap; }
    const held = knots.contains(document.activeElement) && document.activeElement.dataset.id;
    knots.replaceChildren(...row.map((k, i) => h('button', { type: 'button', class: 'thr-knot is-' + k.state + (k.further ? ' further' : '') + (k.here ? ' here' : ''), 'data-id': k.id, ...(k.by && { 'data-agent': k.by }), 'aria-label': k.label, title: k.label, 'aria-pressed': String(!!k.here), style: { left: xs[i] + 'px' }, onmousedown: (e) => e.preventDefault(), onclick: () => o.press(k.id) })), at_ || (working && !eye?.now ? h('span', { class: 'thr-shuttle', style: { '--from': x0 + 'px', '--to': x1 + 'px' } }) : '')); if (held) knots.querySelector(`[data-id="${held}"]`)?.focus({ preventScroll: true });
  }
  return { el, draw, at: (f) => at(f) };
}
