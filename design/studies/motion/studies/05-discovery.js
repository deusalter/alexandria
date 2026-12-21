// 05 — A discovery announces itself (no badge), then keep / contest / dismiss as physical gestures.
import { el, svg, split, rectIn, put, op, fonts, INK, clamp, lerp, mix } from '../lib/kit.js';

const Y = 500; // the shared horizon
const T = {
  pulse: 700, pulseDur: 2200,
  align: 2700, alignDur: 1100,
  horizon: 2900, horizonDur: 1000,
  tighten: 4000, tightenDur: 900,
  thesis: 4700, thesisDur: 600,
  keep: 6200, keepDur: 1500,
  rw1: 7900, rwDur: 400,
  contest: 8500, contestDur: 1500,
  rw2: 10200,
  dismiss: 10800, dismissDur: 1600,
  end: 13400,
};
const FR = [
  { ref: 'ms-unlit/07', q: 'But it would be read.', cap: 'The Unlit Coast · ch. 7 · drafted 14 Feb 2021', cls: 'ms', x: 1050, y: 150, w: 420, order: 2 },
  { ref: 't-moby-dick-42:26', q: 'a dumb blankness, full of meaning', cap: 'Moby-Dick · ch. 42 · ¶26 · 1851', cls: 'bk', x: 120, y: 250, w: 440, order: 0 },
  { ref: 'h-2019-03-17', q: 'It felt like too much.', cap: 'journal · 17 Mar 2019 · dictated, eyes bandaged', cls: 'hm', x: 580, y: 700, w: 430, order: 1 },
];

export default {
  id: 'discovery', n: '05', title: 'A discovery announces itself',
  question: 'How does a connection between three distant things make itself known without a badge, a toast or a notification?',
  answer: 'Through relation and nothing else. The three quoted lines brighten in phase, like a rhyme heard before it is understood. Then they come onto one horizon and tighten into a single line in the order of their dates. Keeping presses a seal and stiffens the line. Contesting kinks the line and pulls the three apart against its tension. Dismissing lets the line go slack, and each thing falls home.',
  ground: 'paper', duration: T.end, poster: 5600,
  frames: [1700, 3200, 4300, 5600, 7000, 9300, 11600, 12600],
  phases: [
    { at: 0, name: 'apart' }, { at: T.pulse, name: 'interference' }, { at: T.align, name: 'horizon' }, { at: T.tighten, name: 'tightening' },
    { at: T.keep, name: 'keep' }, { at: T.contest, name: 'contest' }, { at: T.dismiss, name: 'dismiss' },
  ],
  spec: [
    { name: 'Interference: in-phase brightening', at: T.pulse, dur: T.pulseDur, ease: 'breath', voice: 'claude', note: 'two slow beats (1100 ms period) on all three quotes at once; nothing else on screen changes' },
    { name: 'Contexts dim', at: T.align, dur: 700, ease: 'breath' },
    { name: 'Lines come onto one horizon', at: T.align, dur: T.alignDur, ease: 'crit', stagger: { each: 120, count: 3 }, note: 'only the y of each fragment changes; nearest first' },
    { name: 'Horizon draws from the centre', at: T.horizon, dur: T.horizonDur, ease: 'ink' },
    { name: 'Tightening into one line', at: T.tighten, dur: T.tightenDur, ease: 'settle', note: 'ordered by date: 1851 · 2019 · 2021' },
    { name: 'Thesis, in the agent’s ink', at: T.thesis, dur: T.thesisDur, ease: 'breath', voice: 'claude' },
    { name: 'Keep: seal pressed', at: T.keep, dur: 420, ease: 'crit', voice: 'human', note: 'scale 1.35 → 1, a ring spreads and goes; the line stiffens from hairline to 1.5 px' },
    { name: 'Contest: line kinks, things pull apart', at: T.contest, dur: 900, ease: 'soft', voice: 'human', note: 'ζ = 0.62: the tension is visible as one small recoil' },
    { name: 'Dismiss: the line goes slack', at: T.dismiss, dur: 700, ease: 'fall', voice: 'human' },
    { name: 'Dismiss: each thing falls home', at: T.dismiss + 300, dur: 1200, ease: 'settle', stagger: { each: 90, count: 3 } },
  ],
  css: `
  [data-study=discovery] .fr { position:absolute; left:0; top:0; will-change:transform; }
  [data-study=discovery] .fr .cap { font:400 10px/1 "Departure Mono"; letter-spacing:.08em; color:#958c7d; margin-bottom:12px; text-transform:uppercase; }
  [data-study=discovery] .fr .tx { font-size:18px; line-height:1.6; color:#3a342c; }
  [data-study=discovery] .fr.ms .tx { font-family:"Newsreader"; }
  [data-study=discovery] .fr.bk .tx { font-family:"Literata"; font-size:17px; }
  [data-study=discovery] .fr.hm .tx { font-family:"Alegreya"; font-style:italic; color:${INK.human}; font-size:19px; }
  [data-study=discovery] .q { position:relative; white-space:nowrap; color:#1f1b17; }
  [data-study=discovery] .fr.hm .q { color:#7d2a12; }
  [data-study=discovery] .q .wash { position:absolute; left:-3px; right:-3px; top:3px; bottom:2px; background:${INK.claude}; opacity:0; z-index:-1; }
  [data-study=discovery] svg.hz { position:absolute; left:0; top:0; overflow:visible; }
  [data-study=discovery] svg.hz path { fill:none; stroke:#3a342c; }
  [data-study=discovery] .sep { position:absolute; width:1px; height:22px; background:#a59b8a; }
  [data-study=discovery] .yr { position:absolute; font:400 10px "Departure Mono"; letter-spacing:.1em; color:#958c7d; transform:translateX(-50%); }
  [data-study=discovery] .th { position:absolute; left:400px; width:800px; text-align:center; font:italic 400 19px/1.45 "Source Serif 4"; color:${INK.claude}; }
  [data-study=discovery] .th small { display:block; margin-top:8px; font:400 10px "Departure Mono"; font-style:normal; letter-spacing:.1em; color:#b08a55; text-transform:uppercase; }
  [data-study=discovery] .seal { position:absolute; width:58px; height:58px; border-radius:50%; border:1.5px solid ${INK.human}; color:${INK.human};
      font:400 19px/55px "EB Garamond"; text-align:center; letter-spacing:.08em; font-variant-caps:all-small-caps; }
  [data-study=discovery] .seal::after { content:""; position:absolute; inset:4px; border-radius:50%; border:.75px solid ${INK.human}; }
  [data-study=discovery] .ring { position:absolute; width:58px; height:58px; border-radius:50%; border:1px solid ${INK.human}; }
  [data-study=discovery] .qm { position:absolute; font:italic 400 38px "Alegreya"; color:${INK.human}; }
  [data-study=discovery] .out { position:absolute; left:0; width:1600px; text-align:center; font:400 11px "Departure Mono"; letter-spacing:.16em; text-transform:uppercase; color:${INK.human}; }
  `,
  async mount(stage, ctx) {
    await fonts(['400 18px Newsreader', '400 17px Literata', 'italic 400 19px Alegreya', 'italic 400 19px "Source Serif 4"', '400 10px "Departure Mono"', '400 19px "EB Garamond"']);
    const A = ctx.A;
    const frs = FR.map((f) => {
      const full = A.textOf(f.ref).split('\n\n').find((p) => p.includes(f.q));
      const i = full.indexOf(f.q);
      // a window of context around the quote: back to a sentence start, forward ~ 260 characters
      let a = i > 190 ? full.indexOf(" ", i - 190) + 1 : 0;
      let b = Math.min(full.length, i + f.q.length + 150); if (b < full.length) b = full.lastIndexOf(" ", b);
      const e = el(stage, 'div', 'fr ' + f.cls, null, { width: f.w + 'px' });
      e.innerHTML = `<div class="cap">${f.cap}</div><div class="tx"><span class="ctx">${(a > 0 ? '… ' : '') + full.slice(a, i)}</span><span class="q"><span class="wash"></span>${f.q}</span><span class="ctx">${full.slice(i + f.q.length, b).replace(/\*/g, '')}${b < full.length ? ' …' : ''}</span></div>`;
      put(e, f.x, f.y);
      const q = e.querySelector('.q'); const qr = rectIn(q, stage);
      return { ...f, e, q, qr, wash: q.querySelector('.wash'), ctx: [...e.querySelectorAll('.ctx, .cap')] };
    });
    // final row, in date order, scaled up a little
    const RS = 1.18, GAP = 74;
    const ord = [...frs].sort((a, b) => a.order - b.order);
    const total = ord.reduce((s, f) => s + f.qr.w * RS, 0) + GAP * 2;
    let x = 800 - total / 2;
    ord.forEach((f) => { f.rx = x; x += f.qr.w * RS + GAP; });
    const seps = [0, 1].map((i) => el(stage, 'div', 'sep', null, { left: ord[i].rx + ord[i].qr.w * RS + GAP / 2 + 'px', top: Y - 30 + 'px' }));
    const yrs = ['1851', '2019', '2021'].map((y, i) => el(stage, 'div', 'yr', y, { left: ord[i].rx + (ord[i].qr.w * RS) / 2 + 'px', top: Y + 18 + 'px' }));
    const hz = svg(stage, 'svg', { class: 'hz', width: 1600, height: 1000 });
    const path = svg(hz, 'path', {});
    const path2 = svg(hz, 'path', {});
    const d01 = A.get('d-01');
    const th = el(stage, 'div', 'th'); th.innerHTML = `${d01.thesis.split(': ')[1]}<small>Claude · d-01 “${d01.title}” · strength ${d01.strength}</small>`;
    th.style.top = Y + 56 + 'px';
    const seal = el(stage, 'div', 'seal', 'iv');
    const ring = el(stage, 'div', 'ring');
    const sealX = ord[2].rx + ord[2].qr.w * RS + 30, sealY = Y - 48;
    put(seal, sealX, sealY, 1, 0); put(ring, sealX, sealY, 1, 0);
    const qm = el(stage, 'div', 'qm', '?');
    const kinkX = ord[1].rx + ord[1].qr.w * RS + GAP / 2;
    const outs = ['kept · 14 dec 2026', 'contested · 14 dec 2026', 'dismissed · 14 dec 2026'].map((s, i) => el(stage, 'div', 'out', s, { top: (i === 2 ? 70 : Y + 150) + 'px' }));
    const P = ctx.p, O = ctx.o;
    // baseline-ish anchor of each quote inside its fragment
    frs.forEach((f) => { f.dy = Y - (f.qr.y + f.qr.h * 0.5); });
    return {
      render(t) {
        // which gesture is on stage; between them a quick rewind to the aligned state
        const inKeep = t >= T.keep && t < T.rw1 + T.rwDur, inCon = t >= T.contest && t < T.rw2 + T.rwDur, inDis = t >= T.dismiss;
        const rw1 = O(t, T.rw1, T.rwDur), rw2 = O(t, T.rw2, T.rwDur);
        const keepK = t < T.rw1 ? P(t, T.keep, 420, 'crit') : 1 - rw1;
        const conK = t < T.rw2 ? P(t, T.contest, 900, 'soft') : 1 - rw2;
        const slack = P(t, T.dismiss, 700, 'fall');
        const pulse = t > T.pulse && t < T.pulse + T.pulseDur ? 0.5 - 0.5 * Math.cos(((t - T.pulse) / 1100) * Math.PI * 2) : 0;
        const dim = O(t, T.align, 700);
        const tight = P(t, T.tighten, T.tightenDur, 'settle');
        frs.forEach((f, i) => {
          const near = [1, 0, 2][i];
          const al = P(t, T.align + near * 120, T.alignDur, 'crit');
          const home = P(t, T.dismiss + 300 + near * 90, 1200, 'settle');
          const fy = f.y + f.dy * al * (1 - home);
          put(f.e, f.x, fy);
          // contexts dim, then go, then return on dismissal
          const ctxO = lerp(1, 0.22, dim) * (1 - O(t, T.tighten, 500)) + O(t, T.dismiss + 400, 900);
          f.ctx.forEach((c) => op(c, Math.min(1, ctxO)));
          // the quote travels along the horizon into the row
          const bx = f.x + (f.qr.x - f.x); // quote's x on the page
          let qx = (f.rx - bx) * tight;
          if (conK > 0) qx += (f.order - 1) * 46 * conK;
          const qs = lerp(1, RS, tight);
          const ry = (1 - home) * tight * 0; // y already aligned by the fragment
          f.q.style.display = 'inline-block';
          f.q.style.transformOrigin = '0 50%';
          f.q.style.transform = `translate(${(qx * (1 - home)).toFixed(2)}px, ${(ry + (conK > 0 && f.order === 2 ? 9 * conK : 0)).toFixed(2)}px) scale(${lerp(qs, 1, home).toFixed(4)})`;
          op(f.wash, 0.24 * pulse + 0.06 * dim * (1 - home));
        });
        // horizon
        const hd = P(t, T.horizon, T.horizonDur, 'ink');
        const half = 760 * hd;
        const x0 = 800 - half, x1 = 800 + half;
        const sag = 140 * slack;
        const sw = 1 + 0.6 * keepK;
        if (conK > 0.001) {
          path.setAttribute('d', `M${x0},${Y + 14} L${kinkX - 6},${Y + 14}`);
          path2.setAttribute('d', `M${kinkX + 6},${Y + 14 + 9 * conK} L${x1},${Y + 14 + 9 * conK}`);
          op(path2, 1);
        } else {
          path.setAttribute('d', `M${x0},${Y + 14} Q800,${Y + 14 + sag} ${x1},${Y + 14}`);
          op(path2, 0);
        }
        path.setAttribute('stroke-width', sw.toFixed(2)); path2.setAttribute('stroke-width', sw.toFixed(2));
        op(hz, hd > 0 ? 0.85 * (1 - O(t, T.dismiss + 200, 700)) : 0);
        seps.forEach((s, i) => op(s, O(t, T.tighten + 500, 400) * (1 - O(t, T.dismiss, 300)) * (i === 1 && conK > 0 ? 1 - conK : 1)));
        yrs.forEach((s) => op(s, O(t, T.tighten + 600, 400) * (1 - O(t, T.dismiss, 300))));
        op(th, O(t, T.thesis, T.thesisDur) * (1 - O(t, T.dismiss, 400)));
        // keep: the seal
        const sp = P(t, T.keep, 420, 'crit');
        put(seal, sealX, sealY, lerp(1.35, 1, sp), inKeep ? (t < T.rw1 ? Math.min(1, sp * 3) : 1 - rw1) : 0, ' rotate(-8deg)');
        const rp = ctx.r(t, T.keep + 120, 700, 'settle');
        put(ring, sealX, sealY, 1 + 0.7 * rp, inKeep && rp > 0 && rp < 1 && !ctx.reduced ? 0.6 * (1 - rp) : 0);
        // contest: her question mark at the kink
        put(qm, kinkX - 9, Y - 78, 1, inCon ? O(t, T.contest + 200, 300) * (1 - rw2) : 0);
        op(outs[0], inKeep ? O(t, T.keep + 300, 400) * (1 - rw1) : 0);
        op(outs[1], inCon ? O(t, T.contest + 300, 400) * (1 - rw2) : 0);
        op(outs[2], inDis ? O(t, T.dismiss + 900, 500) : 0);
      },
    };
  },
};
