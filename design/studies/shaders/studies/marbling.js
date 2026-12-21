// marbling.js — ebru by the book. Every operation a marbler performs on the bath is a closed-form map of the plane
// (Lu, Jaffer, Jin, Zhao & Mao, "Mathematical Marbling", IEEE CG&A 32(6), 2012; A. Jaffer's marbling notes):
//   ink drop of radius r at C:        P' = C + (P − C)·√(1 + r²/|P − C|²)
//   tine drawn along M through A:     P' = P + z·2^(−d/c)·M,   d = distance from the tine's line
//   comb:                             the same, with d measured to the nearest of many parallel tines
//   stylus circle (curl) round C:     P' = C + Rot(z·2^(−| |P−C| − r |/c) / |P−C|)·(P − C)
// Each has an exact inverse, so the picture is rendered backwards: a pixel is carried through the inverses, last
// operation first, until it lands inside a drop (that ink) or reaches the untouched bath. Nothing is simulated,
// nothing blurs, and it is exact at any zoom. The choreography is a pure function of (seed, time).
import { rng } from '../textures.js';
import { hexToRgb } from '../runtime.js';

const MAX = 64;
const frag = /* glsl */ `
vec4 shade(vec2 px){
  vec2 P = cssOf(px) / uCss.y;
  vec3 col = vec3(0.0); float A = 0.0;
  int n = int(uCount + 0.5);
  for (int k = 0; k < ${MAX}; k++) {
    int i = n - 1 - k; if (i < 0) break;
    vec4 a = uOpA[i], b = uOpB[i];
    int type = int(a.x + 0.5);
    if (type == 1) {
      vec2 d = P - a.yz; float l = length(d), r = a.w;
      float w = fwidth(l) * 0.75 + 1e-5;
      float cov = smoothstep(w, -w, l - r);
      vec3 c = uPal[int(b.w + 0.5)];
      c *= 1.0 - 0.22 * sq(sq(sat(l / r)));                    // pigment gathers at the rim of a drop
      col += (1.0 - A) * cov * c; A += (1.0 - A) * cov;
      P = a.yz + d * sqrt(max(1.0 - r * r / max(l * l, 1e-9), 0.0));
    } else if (type == 2 || type == 3) {
      vec2 m = b.xy; float dd = dot(P - a.yz, vec2(-m.y, m.x));
      if (type == 3) dd = mod(dd + b.w * 0.5, b.w) - b.w * 0.5;
      P -= m * b.z * exp2(-abs(dd) / a.w);
    } else if (type == 4) {
      vec2 d = P - a.yz; float l = max(length(d), 1e-5);
      P = a.yz + rot(-b.z * exp2(-abs(l - a.w) / b.w) / l) * d;
    }
  }
  // the bath itself: sized water carrying the first fine sprinkle, which is combed along with everything else
  float fw = length(fwidth(P));
  vec3 base = uPal[0];
  vec3 w1 = worley(P * 23.0), w2 = worley(P * 55.0 + 9.0);
  float r1 = 0.10 + 0.22 * fract(w1.z * 7.3), r2 = 0.12 + 0.2 * fract(w2.z * 5.1);
  float s1 = smoothstep(r1 + fw * 23.0, r1 - fw * 23.0, w1.x) * step(w1.z, 0.5 * uSpeckle);
  float s2 = smoothstep(r2 + fw * 55.0, r2 - fw * 55.0, w2.x) * step(w2.z, 0.7 * uSpeckle);
  base = mix(base, uPal[1 + int(fract(w2.z * 13.7) * 4.0)], s2 * 0.85);
  base = mix(base, uPal[1 + int(fract(w1.z * 17.3) * 4.0)], s1);
  col += (1.0 - A) * base;
  // lifted on to paper: the sheet's tooth, and alum's slight unevenness
  vec2 p = cssOf(px);
  col *= 1.0 + gnoise(p * 0.7) * 0.02 + fbm(p / 120.0, 3) * 0.02;
  col = mix(col, uPal[0] * 1.02, uFade);
  return vec4(col, 1.0);
}`;

const ease = (x) => { x = Math.max(0, Math.min(1, x)); return x * x * (3 - 2 * x); };

// The marbler's programme for one sheet: stones first, then the combing that names the pattern.
function plan(seed, pattern, asp) {
  const R = rng(seed * 13 + pattern * 5 + 1), ops = [];
  let t = 0.25, ci = Math.floor(R() * 4);
  const centres = 8;
  for (let i = 0; i < centres; i++) {
    const cx = asp * (0.07 + 0.86 * ((i + R()) / centres)), cy = 0.12 + 0.76 * R();
    const rings = 2 + Math.floor(R() * 2.4), r0 = 0.075 + 0.085 * R();
    for (let j = 0; j < rings; j++) {
      ops.push({ type: 1, t0: t, dur: 0.85, x: cx + (R() - 0.5) * 0.025, y: cy + (R() - 0.5) * 0.025, r: r0 * (1 - j * 0.24), col: 1 + (ci++ % 4) });
      t += 0.17;
    }
    t += 0.07;
  }
  for (let i = 0; i < 9; i++) { ops.push({ type: 1, t0: t, dur: 0.6, x: asp * R(), y: R(), r: 0.018 + 0.03 * R(), col: i % 3 === 0 ? 5 : 1 + (ci++ % 4) }); t += 0.06; }
  t += 0.9;
  const comb = (mx, my, spacing, z, c, off, dur) => { ops.push({ type: 3, t0: t, dur, x: off * (-my), y: off * mx, mx, my, z, c, spacing }); t += dur + 0.25; };
  if (pattern === 1 || pattern === 2) {            // gel-git: there and back, the second pass between the tines of the first
    comb(1, 0, 0.25, 0.20, 0.035, 0, 1.7);
    comb(-1, 0, 0.25, 0.20, 0.035, 0.125, 1.7);
  }
  if (pattern === 2) comb(0, 1, 0.052, 0.085, 0.011, 0, 2.2);          // nonpareil: a fine comb straight across
  if (pattern === 3) {                              // French curl: a stylus turned once at each point of a staggered grid
    const sp = 0.34; let row = 0;
    for (let y = 0.17; y < 1.0; y += sp, row++) for (let x = (row % 2 ? 0.17 : 0.34); x < asp; x += sp) {
      if (ops.length > 54) break;
      ops.push({ type: 4, t0: t, dur: 0.9, x, y, r: 0.06, z: (row % 2 ? -1 : 1) * 0.26, c: 0.035 }); t += 0.2;
    }
    t += 0.6;
  }
  return { ops, end: t };
}

export default {
  id: 'marbling',
  title: 'Marbling',
  group: 'Living margins',
  job: 'endpapers · threshold between surfaces',
  note: 'Ebru, done with its real mathematics. Each drop pushes everything already on the bath outward; each stroke of a tine or comb drags it; and because every one of those moves has an exact inverse, the sheet is rendered by carrying each pixel backwards through them — no fluid solver, no blur, sharp at any size. It runs the marbler’s own programme: stones, then gel-git, nonpareil or French curl, then the sheet is lifted. Click to drop ink, drag to draw a tine. Alexandria binds its volumes in it: marbled endpapers are the threshold between the library and a book, and each work’s sheet is seeded from its text, so no two are alike and each is always the same.',
  legible: 'An endpaper and a threshold, never a ground for text. Frozen (opts.frozen) it is a still sheet; behind a title use a pale palette and speckle ≤ 0.3, or lay the title on a plain label as binders do.',
  pointer: true,
  params: {
    pattern: { type: 'select', value: 4, options: ['stones (battal)', 'gel-git (there and back)', 'nonpareil', 'French curl', 'all four in turn'] },
    comb: { value: 1, min: 0, max: 1.6, step: 0.01, label: 'comb travel' },
    sharp: { value: 1, min: 0.4, max: 2.5, step: 0.01, label: 'tine sharpness' },
    speckle: { value: 0.6, min: 0, max: 1, step: 0.01, label: 'first sprinkle' },
    speed: { value: 1, min: 0, max: 3, step: 0.01 },
    ink1: { type: 'color', value: '#1F2A44' },
    ink2: { type: 'color', value: '#A3271F' },
    ink3: { type: 'color', value: '#D9A441' },
    ink4: { type: 'color', value: '#3E6B62' },
    bath: { type: 'color', value: '#EDE4CF' },
  },
  presets: {
    safe: { ink1: '#C9CCD3', ink2: '#E3C9BE', ink3: '#EADDB5', ink4: '#C8D6CF', speckle: 0.2 },
    'Turkish red': { ink1: '#16161A', ink2: '#B3202A', ink3: '#E9E4D6', ink4: '#1E5AA8', bath: '#EFE8D8' },
    'night bath': { ink1: '#C9CED6', ink2: '#C8A24A', ink3: '#3A4E8C', ink4: '#8E2F2A', bath: '#0E1524' },
    'one sheet: nonpareil': { pattern: 2 },
  },
  uniforms: { uOpA: `vec4[${MAX}]`, uOpB: `vec4[${MAX}]`, uPal: 'vec3[6]', uCount: 'float', uFade: 'float' },
  still: 15.5,
  update(api) {
    const st = api.state, P = api.params, asp = api.css[0] / api.css[1];
    if (!st.A) { st.A = new Float32Array(MAX * 4); st.B = new Float32Array(MAX * 4); st.pal = new Float32Array(18); st.user = []; st.stall = 0; st.plans = {}; st.cyc = -1; st.ink = 0; }
    const order = [1, 3, 2, 0];
    const T = 25;
    const t = api.time * P.speed - st.stall;
    const pat = Math.round(P.pattern);
    let cyc = Math.floor(t / T), lt = t - cyc * T;
    if (api.frozen) { cyc = 0; lt = Math.min(api.time, T - 2); }
    // a visitor's marks hold the sheet on the bath: the clock waits while they are fresh
    if (st.user.length && lt > T - 3 && api.time - st.touched < 14) { st.stall += api.dt * P.speed; lt = T - 3; }
    if (cyc !== st.cyc) { st.cyc = cyc; st.user.length = 0; }
    const which = pat === 4 ? order[((cyc % 4) + 4) % 4] : pat;
    const key = `${api.seed}:${cyc}:${which}:${asp.toFixed(2)}`;
    const pl = st.plans[key] || (st.plans = { [key]: plan(api.seed + cyc * 7, which, asp) })[key];

    // the pointer: a click drops ink, a drag draws a tine (the synthetic wandering pointer is ignored)
    const ptr = api.pointer, ux = ptr.x / api.css[1], uy = ptr.y / api.css[1];
    const real = ptr.active && !ptr.auto;
    if (real && ptr.down && !st.drag) st.drag = { x: ux, y: uy };
    let live = null;
    if (st.drag) {
      const dx = ux - st.drag.x, dy = uy - st.drag.y, len = Math.hypot(dx, dy);
      const tine = len > 0.03 ? { type: 2, x: st.drag.x, y: st.drag.y, mx: dx / len, my: dy / len, z: Math.min(0.5, len * 0.8), c: 0.05, t0: -1e9, dur: 1 } : null;
      if (real && ptr.down) live = tine;
      else {
        st.user.push(tine || { type: 1, x: st.drag.x, y: st.drag.y, r: 0.075, col: 1 + (st.ink++ % 4), t0: lt, dur: 0.6 });
        st.drag = null; st.touched = api.time;
        if (st.user.length > 12) st.user.shift();
      }
    }
    let n = 0;
    const put = (o) => {
      if (n >= MAX) return;
      const k = ease((lt - o.t0) / o.dur);
      if (k <= 0) return;
      const i = n * 4;
      if (o.type === 1) { st.A[i] = 1; st.A[i + 1] = o.x; st.A[i + 2] = o.y; st.A[i + 3] = o.r * k; st.B[i + 3] = o.col; }
      else if (o.type === 4) { st.A[i] = 4; st.A[i + 1] = o.x; st.A[i + 2] = o.y; st.A[i + 3] = o.r; st.B[i] = 0; st.B[i + 1] = 0; st.B[i + 2] = o.z * k * P.comb; st.B[i + 3] = o.c / P.sharp; }
      else { st.A[i] = o.type; st.A[i + 1] = o.x; st.A[i + 2] = o.y; st.A[i + 3] = o.c / P.sharp; st.B[i] = o.mx; st.B[i + 1] = o.my; st.B[i + 2] = o.z * k * P.comb; st.B[i + 3] = o.spacing || 1; }
      n++;
    };
    for (const o of pl.ops) put(o);
    for (const o of st.user) put(o);
    if (live) put(live);
    [P.bath, P.ink1, P.ink2, P.ink3, P.ink4, '#F4EFE2'].forEach((c, i) => st.pal.set(hexToRgb(c), i * 3));
    api.uniform('uOpA', st.A); api.uniform('uOpB', st.B); api.uniform('uPal', st.pal);
    api.uniform('uCount', n);
    api.uniform('uFade', api.frozen ? 0 : ease((lt - (T - 1.3)) / 1.1));
  },
  frag,
};
