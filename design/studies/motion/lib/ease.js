// ease.js — the curve vocabulary of Alexandria's motion studies.
// Pure module (no DOM): imported by the browser studies and by the node tools that write README/meta.
//
// Every curve is a function p(x) on [0,1] with three properties for the spec panel and for production:
//   .id     short name used in specs
//   .label  how to read it ("cubic-bezier(.2,.8,.2,1)", "spring ζ=1.0")
//   .css    a CSS timing function that reproduces it (cubic-bezier(), steps(), or linear() sampled)

const clamp01 = (x) => (x < 0 ? 0 : x > 1 ? 1 : x);

export function bezier(x1, y1, x2, y2) {
  // Standard cubic-bezier solve (Newton, falling back to bisection), as browsers do.
  const cx = 3 * x1, bx = 3 * (x2 - x1) - cx, ax = 1 - cx - bx;
  const cy = 3 * y1, by = 3 * (y2 - y1) - cy, ay = 1 - cy - by;
  const sx = (t) => ((ax * t + bx) * t + cx) * t;
  const sy = (t) => ((ay * t + by) * t + cy) * t;
  const dx = (t) => (3 * ax * t + 2 * bx) * t + cx;
  function solve(x) {
    let t = x;
    for (let i = 0; i < 8; i++) {
      const e = sx(t) - x; if (Math.abs(e) < 1e-6) return t;
      const d = dx(t); if (Math.abs(d) < 1e-6) break; t -= e / d;
    }
    let lo = 0, hi = 1; t = x;
    for (let i = 0; i < 30; i++) { const v = sx(t); if (Math.abs(v - x) < 1e-6) break; if (x > v) lo = t; else hi = t; t = (lo + hi) / 2; }
    return t;
  }
  const f = (x) => { x = clamp01(x); if (x === 0 || x === 1) return x; return sy(solve(x)); };
  const n = (v) => String(+v.toFixed(3)).replace(/^0\./, '.').replace(/^-0\./, '-.');
  f.css = `cubic-bezier(${n(x1)},${n(y1)},${n(x2)},${n(y2)})`;
  f.label = f.css;
  return f;
}

// A damped harmonic oscillator from 0 to 1, normalised so that it has settled (|error| < 0.2%) at x = 1.
// zeta = 1 is critically damped (no overshoot); zeta < 1 overshoots.
export function spring(zeta = 1, settle = 1) {
  // choose omega so that the envelope e^(-zeta*omega*x) has decayed to ~0.0015 at x = 1
  const omega = (zeta >= 1 ? 9.2 : 6.5 / zeta) * settle;
  let f;
  if (zeta >= 1) {
    f = (x) => { x = clamp01(x); if (x === 1) return 1; return 1 - (1 + omega * x) * Math.exp(-omega * x); };
  } else {
    const wd = omega * Math.sqrt(1 - zeta * zeta);
    f = (x) => {
      x = clamp01(x); if (x === 1) return 1;
      return 1 - Math.exp(-zeta * omega * x) * (Math.cos(wd * x) + (zeta * omega / wd) * Math.sin(wd * x));
    };
  }
  f.label = `spring ζ=${zeta.toFixed(2)}`;
  f.css = linearCss(f, 24);
  return f;
}

export function steps(n, pos = 'end') {
  const f = (x) => { x = clamp01(x); if (x === 1) return 1; return pos === 'start' ? Math.min(1, Math.ceil(x * n) / n) : Math.floor(x * n) / n; };
  f.css = `steps(${n}, ${pos === 'start' ? 'jump-start' : 'jump-end'})`;
  f.label = f.css;
  return f;
}

export function linear() { const f = (x) => clamp01(x); f.css = 'linear'; f.label = 'linear'; return f; }

// Gravity: a slack thing let go. Quadratic ease-in with a small final bounce-free landing.
export function fall() { const f = (x) => { x = clamp01(x); return x * x * (1.25 - 0.25 * x); }; f.label = 'fall (x²)'; f.css = linearCss(f, 12); return f; }

// Reading pace: punctuation-free version is linear; studies that read at word level build their own schedule.
export function linearCss(f, n = 20) {
  const pts = []; for (let i = 0; i <= n; i++) pts.push(+f(i / n).toFixed(3));
  return `linear(${pts.join(', ')})`;
}

// ── The named curves. Keep this list short; every study draws from it. ─────────────────────────────
export const E = {
  linear: linear(),
  // An arrival: fast out of the gate, long quiet landing. Used for things that come *to* the reader.
  settle: bezier(0.16, 1, 0.3, 1),
  // A lift: slow to leave the page (so the eye can see what is leaving), then committed.
  lift: bezier(0.55, 0, 0.2, 1),
  // A departure: accelerates away, no landing (exits do not need to be watched).
  depart: bezier(0.5, 0, 0.9, 0.4),
  // The ink stroke: a line being drawn by a steady hand (soft start and stop, near-constant middle).
  ink: bezier(0.4, 0.05, 0.4, 1),
  // Breath: symmetric, for dims and returns of the world.
  breath: bezier(0.45, 0, 0.55, 1),
  // Dusk: very slow start, the return of the world after a pause.
  dusk: bezier(0.7, 0, 0.3, 1),
  // Springs: critically damped (no overshoot) for anything that carries text; underdamped only for Antigravity.
  crit: spring(1),
  soft: spring(0.62),
  loose: spring(0.42),
  // Codex's quantised time.
  steps4: steps(4),
  steps8: steps(8),
  fall: fall(),
};
for (const [k, f] of Object.entries(E)) f.id = k;

export const ease = (e) => (typeof e === 'function' ? e : E[e] || E.settle);

// Sample a curve for drawing: returns [[x,y],…]
export function sample(e, n = 48) {
  const f = ease(e); const out = [];
  for (let i = 0; i <= n; i++) { const x = i / n; out.push([x, f(x)]); }
  return out;
}
