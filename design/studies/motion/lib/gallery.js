// gallery.js — one tile per study. Each tile is the study itself (an iframe in solo+tile mode),
// resting on its poster frame; it plays once when it first comes into view and loops while hovered.
import { el } from './kit.js';
import { score, fmt } from './spec.js';

const PRINCIPLES = [
  ['Only what changes owner, place or meaning moves.', 'Body text being read never moves, never fades and never reflows under the eye.'],
  ['Motion has a voice.', 'Her gestures follow the hand (ink). Claude settles on a critical spring, Codex steps, and Antigravity alone overshoots.'],
  ['Leaving is quick and returning is slow.', 'This holds wherever attention is at stake. Wherever information is at stake, the way back is quicker.'],
  ['Things travel as themselves.', 'Glyphs, washes and edges become the next thing. Nothing is replaced by a copy that fades in.'],
  ['Every motion has a still.', 'Reduced motion turns travel into a cut at the midpoint and keeps a 180 ms dissolve, so the meaning survives.'],
];

export function gallery(studies) {
  document.body.className = 'mode-gallery';
  document.title = 'Motion studies — Alexandria';
  const reduce = matchMedia('(prefers-reduced-motion: reduce)').matches;
  const page = el(document.body, 'div', 'g');
  const head = el(page, 'header', 'g-head');
  head.innerHTML = `<p class="g-kicker">Alexandria · design studies · motion</p>
    <h1>How things move in a<br>house of reading</h1>
    <p class="g-lede">Twelve short, replayable studies, each one a single question about motion, answered with the corpus itself. Every frame is a pure function of time, so a study can be frozen, stepped or slowed exactly. A tile plays once when it comes into view and loops while you hover over it. Open a tile to see its full score.</p>`;
  const pr = el(head, 'ol', 'g-principles');
  PRINCIPLES.forEach(([a, b]) => { el(pr, "li").innerHTML = `<b>${a}</b> ${b}`; });

  const grid = el(page, 'main', 'g-grid');
  const tiles = studies.map((s) => {
    const a = el(grid, 'a', 'tile'); a.href = `?study=${s.id}`;
    const frame = el(a, 'div', 'tile-frame');
    const ifr = el(frame, 'iframe'); ifr.loading = 'lazy'; ifr.tabIndex = -1; ifr.title = s.title;
    ifr.src = `index.html?solo=${s.id}&tile=1`;
    const tm = el(frame, 'span', 'tile-t', fmt(s.duration));
    const meta = el(a, 'div', 'tile-meta');
    meta.innerHTML = `<div class="tile-h"><span class="tile-n">${s.n}</span><h2>${s.title}</h2></div>
      <p class="tile-q">${s.question}</p><p class="tile-a">${s.short || s.answer}</p>`;
    const sc = el(a, 'div', 'tile-score');
    const t = { s, a, ifr, sc, ready: false, want: null, seen: false, tm };
    return t;
  });
  const send = (t, m) => { t.want = m; if (t.ready) t.ifr.contentWindow.postMessage({ motion: m }, '*'); };
  addEventListener('message', (e) => {
    if (e.data && e.data.motionT) { const u = tiles.find((x) => x.s.id === e.data.motionT); if (u && u.score) u.score.setTime(e.data.t); return; }
    const id = e.data && e.data.motionReady; if (!id) return;
    const t = tiles.find((x) => x.s.id === id); if (!t) return;
    t.ready = true; if (t.want) send(t, t.want);
  });
  // compact scores, drawn once the grid has a width
  requestAnimationFrame(() => tiles.forEach((t) => {
    const s = score(t.s, { width: t.sc.clientWidth || 640, compact: true }); t.sc.appendChild(s.el); t.score = s; s.setTime(t.s.poster ?? 0);
  }));
  const io = new IntersectionObserver((es) => es.forEach((e) => {
    const t = tiles.find((x) => x.a === e.target);
    if (e.isIntersecting && e.intersectionRatio > 0.6 && !t.seen) { t.seen = true; if (!reduce) send(t, 'once'); }
  }), { threshold: [0, 0.6] });
  tiles.forEach((t) => {
    io.observe(t.a);
    t.a.addEventListener('mouseenter', () => send(t, 'play'));
    t.a.addEventListener('mouseleave', () => send(t, 'rest'));
  });
  const foot = el(page, 'footer', 'g-foot');
  foot.innerHTML = `<span><kbd>Space</kbd> or click to replay</span><span><kbd>←</kbd><kbd>→</kbd> step through phases</span><span><kbd>M</kbd> reduced motion</span><span><kbd>S</kbd> spec (solo)</span>
    <span class="g-q">?loop=1 · ?speed=0.25 · ?t=2400 · ?solo=&lt;id&gt; · ?reduced=1</span>`;
}
