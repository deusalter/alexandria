// 08 — Hyperfocus. Writing begins: the world recedes from the outside in. A pause: it returns from the inside out, later and slower.
import { el, svg, put, op, fonts, INK, clamp, lerp, rectIn } from '../lib/kit.js';

const DUR = 12600;
const TYPED = 'A master did not look at white paper on a chart and think *paper*. He thought *deep water*.';
// keystroke schedule: two bursts with a hesitation between, then a long pause
const BURSTS = [{ at: 700, from: 0, to: 47 }, { at: 4700, from: 47, to: TYPED.replace(/\*/g, '').length }];
const LAYERS = [
  { id: 'chrome', name: 'furniture', floor: 0, tauOut: 170, tauIn: 900, delay: 1500 },
  { id: 'margin', name: 'margins', floor: 0.0, tauOut: 260, tauIn: 700, delay: 900 },
  { id: 'prev', name: 'earlier paragraphs', floor: 0.26, tauOut: 420, tauIn: 520, delay: 300 },
  { id: 'para', name: 'this paragraph', floor: 0.55, tauOut: 650, tauIn: 320, delay: 0 },
];
const GRACE = 1200, KEYHOLD = 260;

function keyTimes() {
  const R = (i) => ((Math.sin(i * 12.9898) * 43758.5453) % 1 + 1) % 1;
  const out = []; let i = 0;
  for (const b of BURSTS) { let t = b.at; for (let c = b.from; c < b.to; c++) { out.push(t); t += 30 + R(++i) * 46 + (R(i + 99) > 0.94 ? 140 : 0); } }
  return out;
}

export default {
  id: 'hyperfocus', n: '08', title: 'Hyperfocus',
  question: 'When writing begins, how does everything that is not the sentence recede, and how does it come back when she stops?',
  answer: 'Writing pushes the world away from the outside in: the furniture goes in 170 ms and this paragraph last. When she stops, nothing happens for 1.2 s. Then the world returns from the inside out, the nearest things first, and the furniture only after 2.7 s. The return is slower than the leaving, so a hesitation never makes the room flicker. The sentence being written never changes.',
  ground: 'paper', duration: DUR, poster: 3000,
  frames: [500, 1000, 2600, 4600, 5600, 8200, 9400, 12400],
  phases: [{ at: 0, name: 'at rest' }, { at: 700, name: 'writing' }, { at: 3300, name: 'hesitation' }, { at: 4700, name: 'writing' }, { at: 6900, name: 'pause' }],
  spec: [
    ...LAYERS.map((L) => ({ name: `Recede · ${L.name} → ${Math.round(L.floor * 100)}%`, at: 700, dur: L.tauOut * 3, ease: 'settle', note: `exponential, τ = ${L.tauOut} ms` })),
    { name: 'Grace: nothing happens', at: 3300, dur: GRACE, ease: 'linear', note: 'a pause shorter than this is part of writing' },
    ...[...LAYERS].reverse().map((L) => ({ name: `Return · ${L.name}`, at: 6900 + GRACE + L.delay, dur: L.tauIn * 3, ease: 'dusk', note: `after ${GRACE + L.delay} ms idle; τ = ${L.tauIn} ms` })),
  ],
  css: `
  [data-study=hyperfocus] .col { position:absolute; left:520px; top:150px; width:580px; font:400 20px/1.62 "Newsreader"; color:#2b2823; font-variant-numeric:oldstyle-nums; }
  [data-study=hyperfocus] .col p { margin:0; text-indent:1.4em; }
  [data-study=hyperfocus] .ty { opacity:0; }
  [data-study=hyperfocus] .caret { position:absolute; width:1.5px; height:23px; background:#2b2823; }
  [data-study=hyperfocus] .chrome { position:absolute; inset:0; pointer-events:none; }
  [data-study=hyperfocus] .rh { position:absolute; left:520px; top:84px; width:580px; display:flex; justify-content:space-between; font:400 14px "EB Garamond"; letter-spacing:.1em; font-variant-caps:all-small-caps; color:#7a7265; }
  [data-study=hyperfocus] .toc { position:absolute; left:96px; top:150px; width:300px; font:400 14px/1.9 "EB Garamond"; color:#6d655a; }
  [data-study=hyperfocus] .toc b { display:block; font:400 11px "Departure Mono"; letter-spacing:.12em; text-transform:uppercase; color:#958c7d; margin-bottom:10px; font-weight:400; }
  [data-study=hyperfocus] .toc span { display:block; }
  [data-study=hyperfocus] .toc span.on { color:#2b2823; }
  [data-study=hyperfocus] .toc span i { font:400 10px "Departure Mono"; font-style:normal; color:#a59b8a; margin-left:8px; }
  [data-study=hyperfocus] .status { position:absolute; left:96px; top:900px; font:400 10.5px "Departure Mono"; letter-spacing:.08em; color:#958c7d; }
  [data-study=hyperfocus] .gl { position:absolute; left:1170px; width:300px; font:italic 400 15px/1.45 "Source Serif 4"; }
  [data-study=hyperfocus] .gl small { display:block; font:400 11.5px "EB Garamond"; font-style:normal; letter-spacing:.12em; font-variant-caps:all-small-caps; margin-top:4px; }
  [data-study=hyperfocus] .gl.codex { font:400 13px/1.5 "IBM Plex Mono"; }
  [data-study=hyperfocus] .gl.human { font:italic 400 17px/1.35 "Alegreya"; }
  [data-study=hyperfocus] svg.seis { position:absolute; left:1170px; top:850px; overflow:visible; }
  [data-study=hyperfocus] svg.seis path { fill:none; stroke-width:1.2; }
  [data-study=hyperfocus] svg.seis text { font:400 9px "Departure Mono"; fill:#a59b8a; letter-spacing:.06em; }
  `,
  async mount(stage, ctx) {
    await fonts(['400 20px Newsreader', 'italic 400 20px Newsreader', '400 14px "EB Garamond"', 'italic 400 15px "Source Serif 4"', '400 13px "IBM Plex Mono"', 'italic 400 17px Alegreya', '400 10px "Departure Mono"']);
    const A = ctx.A; const ch = A.get('ms-unlit/07');
    const md = (s) => s.replace(/\*([^*]+)\*/g, '<em>$1</em>');
    // layers
    const chrome = el(stage, 'div', 'chrome');
    const rh = el(chrome, 'div', 'rh'); rh.innerHTML = '<span>The Unlit Coast</span><span>vii · The White on the Sheet</span>';
    const toc = el(chrome, 'div', 'toc');
    toc.innerHTML = '<b>Part One</b>' + A.get('ms-unlit').chapters.slice(0, 9).map((c) => `<span class="${c.n === 7 ? 'on' : ''}">${c.n} · ${c.title}<i>${c.words.toLocaleString('en-GB')}</i></span>`).join('');
    el(chrome, 'div', 'status').textContent = 'The Unlit Coast · 79,830 words · main @ c41e9a7 · Monday 14 December 2026';
    const margin = el(stage, 'div', 'chrome');
    const col = el(stage, 'div', 'col');
    const pPrev = [17, 18].map((i) => { const p = el(col, 'p'); p.innerHTML = md(ch.text[i]); return p; });
    const cur = el(col, 'p');
    const head = 'But it would be read. That was what Wybrow understood and he had been slow to. ';
    const headSpan = el(cur, 'span', '', head);
    const now = el(cur, 'span');
    // typed characters, with italics as in the manuscript
    let em = null; const chars = [];
    for (const c of TYPED) {
      if (c === '*') { em = em ? null : el(now, 'em'); continue; }
      chars.push(el(em || now, 'span', 'ty', c));
    }
    const caret = el(stage, 'div', 'caret');
    const cr = chars.map((c) => rectIn(c, stage));
    const g1 = el(margin, 'div', 'gl claude'); g1.style.color = INK.claude; g1.style.top = '160px';
    g1.innerHTML = 'The paragraph turns the blank from an absence into an exhibit; it earns its place. <small>— Claude · 2 Jun 2026</small>';
    const g2 = el(margin, 'div', 'gl codex'); g2.style.color = INK.codex; g2.style.top = '330px';
    g2.innerHTML = '“blank” → “white”: 31 replacements, 2022-11-03, all in Garrow’s chapters. <small style="font-family:EB Garamond">— Codex · e41c9d2</small>';
    const g3 = el(margin, 'div', 'gl human'); g3.style.color = INK.human; g3.style.top = '520px';
    g3.innerHTML = 'Stole this today. Not the words. The white on the sheet “would be read”. <small>— 14 Feb 2021, on Melville ch. 42</small>';
    // simulate the four layer levels once, deterministically
    const keys = keyTimes(); const STEP = 10; const N = Math.ceil(DUR / STEP) + 1;
    const lev = LAYERS.map(() => new Float32Array(N));
    const x = LAYERS.map(() => 1); let ki = 0, last = -1e9;
    for (let s = 0; s < N; s++) {
      const t = s * STEP;
      while (ki < keys.length && keys[ki] <= t) last = keys[ki++];
      const idle = t - last;
      LAYERS.forEach((L, i) => {
        let target = null, tau = 1;
        if (idle < KEYHOLD) { target = L.floor; tau = L.tauOut; }
        else if (idle > GRACE + L.delay) { target = 1; tau = L.tauIn; }
        if (target != null) x[i] += (target - x[i]) * (1 - Math.exp(-STEP / tau));
        lev[i][s] = x[i];
      });
    }
    const level = (i, t) => lev[i][Math.max(0, Math.min(N - 1, Math.round(t / STEP)))];
    // the seismograph: one trace per layer
    const W = 290, H = 56;
    const seis = svg(stage, 'svg', { class: 'seis', width: W, height: H + 14 });
    const cols = ['#a59b8a', INK.claude, '#5c554b', '#2b2823'];
    LAYERS.forEach((L, i) => {
      let d = ''; for (let s = 0; s < N; s += 4) d += `${s ? 'L' : 'M'}${((s * STEP) / DUR * W).toFixed(1)},${(H - lev[i][s] * H).toFixed(1)}`;
      svg(seis, 'path', { d, stroke: cols[i], opacity: 0.75 });
    });
    keys.forEach((k) => svg(seis, 'line', { x1: (k / DUR) * W, x2: (k / DUR) * W, y1: H + 4, y2: H + 8, stroke: INK.human, 'stroke-width': 0.6 }));
    const lab = svg(seis, 'text', { x: 0, y: -8 }); lab.textContent = 'LEVEL BY LAYER';
    const lab2 = svg(seis, 'text', { x: 0, y: H + 22 }); lab2.textContent = 'KEYSTROKES';
    const head2 = svg(seis, 'line', { x1: 0, x2: 0, y1: -4, y2: H + 10, stroke: '#e6553a', 'stroke-width': 1 });
    return {
      render(t) {
        // under reduced motion the levels still change, but in two steps instead of curves
        const L = (i) => (ctx.reduced ? (level(i, t) < 0.75 ? LAYERS[i].floor : 1) : level(i, t));
        op(chrome, L(0)); op(margin, L(1));
        pPrev.forEach((p) => op(p, L(2))); op(headSpan, L(3));
        const typed = keys.filter((k) => k <= t).length;
        chars.forEach((c, i) => { const v = i < typed ? '1' : '0'; if (c._v !== v) { c.style.opacity = v; c._v = v; } });
        const lastC = typed ? cr[typed - 1] : rectIn(headSpan, stage);
        const idle = t - (typed ? keys[typed - 1] : 0);
        const blink = idle < 500 ? 1 : Math.floor(idle / 530) % 2 ? 0 : 1;
        put(caret, (typed ? lastC.x + lastC.w : cr[0].x) + 1, (typed ? lastC.y : cr[0].y) + 4, 1, blink);
        const hx = (t / DUR) * W; head2.setAttribute('x1', hx); head2.setAttribute('x2', hx);
      },
    };
  },
};
