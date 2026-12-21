// bioluminescence.js — disturbed water glows and forgets. A small velocity field is stirred by the pointer; where
// the water shears, dinoflagellates flash, tire, and recover. State (half-res RGBA16F, ping-pong):
//   rg velocity (texels/step) · b light · a fatigue of the organisms here.
const sim = /* glsl */ `
float segDist(vec2 p, vec2 a, vec2 b){ vec2 pa = p - a, ba = b - a; return length(pa - ba * clamp(dot(pa, ba) / max(dot(ba, ba), 1e-6), 0.0, 1.0)); }
vec4 shade(vec2 px){
  if (uInit > 0.5) return vec4(0.0);
  vec2 uv = px / uTarget, tx = 1.0 / uTarget, p = cssOf(px);
  vec4 s = texture(uSim, uv);
  vec4 a = texture(uSim, uv - s.rg * tx);                              // semi-Lagrangian self-advection
  vec4 l = texture(uSim, uv - vec2(tx.x, 0.0)), r = texture(uSim, uv + vec2(tx.x, 0.0));
  vec4 u = texture(uSim, uv - vec2(0.0, tx.y)), d = texture(uSim, uv + vec2(0.0, tx.y));
  vec4 avg = (l + r + u + d) * 0.25;
  vec2 v = mix(a.rg, avg.rg, 0.22) * 0.986;                            // viscosity and drag
  // the pointer drags the water with it
  vec2 mv = uPointer - uPointerPrev;                                    // css px this step
  float rad = 18.0 + 60.0 * uRadius;
  float k = exp(-sq(segDist(p, uPointerPrev, uPointer) / rad)) * uPointerActive;
  float texel = uCss.x / uTarget.x;
  v += clamp(mv, -60.0, 60.0) / texel * k * 0.35;
  // a slow ambient current, so the sea is never perfectly still
  vec2 cq = p / 190.0;
  v += vec2(gnoise3(vec3(cq, uTime * 0.07)), gnoise3(vec3(cq + 31.0, uTime * 0.07))) * 0.004;

  // fast water breaks into eddies: its velocity is turned by a drifting noise angle — a rotation, so it bends the
  // flow without ever adding energy (the ambient current is too slow to be affected)
  float spd = length(v);
  v = rot(gnoise3(vec3(p / 30.0, uTime * 0.4)) * 0.16 * uTurbulence * smoothstep(0.4, 2.0, spd)) * v;
  // stimulus is shear alone: how differently the neighbours are moving — the edges of a wake, the eddies in it
  float shear = length(r.rg - l.rg) + length(d.rg - u.rg);
  float thr = mix(0.5, 0.03, sat(uSensitivity));
  // graded, not a switch: the flanks of a wake (most shear) blaze, its centre line (none) stays nearly dark
  float stim = sat((shear - thr) / (thr * 9.0 + 0.1));
  stim *= stim;
  float fat = a.a;
  float flash = stim * (1.0 - fat);
  float glow = mix(a.b, avg.b, 0.12) * mix(0.90, 0.992, sat(uPersistence)) + flash * 0.30;
  fat = min(1.0, fat + flash * 0.055) * 0.9975;                          // they tire, then slowly recover
  return vec4(v, min(glow, 4.0), fat);
}`;

const frag = /* glsl */ `
// plankton: one organism per jittered cell; it reads the light field at its own position, so it flashes whole
vec3 plankton(vec2 p, float cell, float prob){
  vec2 g = p / cell, i = floor(g); vec3 h = hash23(i); vec3 k = hash23(i + 57.3);
  if (h.z > prob) return vec3(0.0);
  vec2 c = (i + 0.2 + 0.6 * h.xy) * cell;
  float e = texture(uSim, c / uCss).b;
  float lit = smoothstep(k.x * 0.5, k.x * 0.5 + 0.35, e) * (0.4 + 0.6 * k.y);
  // a rare spontaneous flash, so resting water is not dead
  float ph = uTime * (0.12 + 0.2 * k.z) + k.x * 50.0;
  lit += step(0.9985 - 0.004 * uIdle, hash21(i + floor(ph) * 7.0)) * sq(sin(fract(ph) * PI)) * uIdle;
  float d = length(p - c), r = 0.6 + 0.9 * k.y * k.y;
  return vec3(exp(-d * d / (r * r)) * lit, e, lit);
}
vec4 shade(vec2 px){
  vec2 uv = px / uRes, p = cssOf(px);
  vec2 c = (p - 0.5 * uCss) / min(uCss.x, uCss.y);
  vec4 s = texture(uSim, uv);
  vec3 deep = toLinear(uDeep), glowC = toLinear(uGlow);
  vec3 lin = deep * (0.72 + 0.28 * fbm(p / 260.0 + uTime * 0.01, 3)) * (1.0 - 0.45 * dot(c, c));
  float sparks = plankton(p, 4.6, 0.62 * uDensity).x + plankton(p + 13.0, 9.0, 0.5 * uDensity).x * 1.6 + plankton(p + 41.0, 23.0, 0.4 * uDensity).x * 2.4;
  float milk = pow(sat(s.b * 0.5), 1.4);                                 // the unresolved crowd
  lin += glowC * (milk * 0.5 * uBloom + sparks * 1.15);
  lin += vec3(0.75, 1.0, 0.95) * pow(sat(sparks * 0.9), 3.0) * 0.6;      // the hottest points go white-green
  return vec4(toSrgb(lin) + deband(px), 1.0);
}`;

export default {
  id: 'bioluminescence',
  title: 'Bioluminescence',
  group: 'Living margins',
  job: 'an agent’s presence · recent attention',
  note: 'Dark water that answers only when disturbed. The pointer stirs a small velocity field; where the water shears, the plankton in it flash blue-green, tire, and recover, so a fast pass leaves a bright wake and a second pass through the same water is dimmer. In Alexandria this is presence without a spinner: the place an agent was just summoned to glows and fades over seconds, and the trail of where you have just been reading is briefly visible on the dark. It is honest about being a trace — it only ever shows where something moved.',
  legible: 'Night grounds only. Under text: density ≤ 0.5, bloom ≤ 0.3, idle 0 — the resting water is then a flat #07131B and silver text keeps ≥ 12:1; a wake passing under a line drops it to ≈ 6:1 for under two seconds.',
  pointer: true,
  params: {
    sensitivity: { value: 0.75, min: 0, max: 1, step: 0.01 },
    persistence: { value: 0.75, min: 0, max: 1, step: 0.01, label: 'afterglow' },
    turbulence: { value: 1, min: 0, max: 2, step: 0.01 },
    radius: { value: 0.4, min: 0, max: 1, step: 0.01, label: 'wake width' },
    density: { value: 1, min: 0.1, max: 1.5, step: 0.01, label: 'plankton density' },
    bloom: { value: 0.7, min: 0, max: 1.5, step: 0.01, label: 'milky glow' },
    idle: { value: 0.5, min: 0, max: 1, step: 0.01, label: 'idle sparks' },
    deep: { type: 'color', value: '#06121A' },
    glow: { type: 'color', value: '#2FE0D2' },
  },
  presets: {
    safe: { density: 0.45, bloom: 0.25, idle: 0, persistence: 0.5 },
    'milky sea': { bloom: 1.4, density: 1.3, persistence: 0.95 },
    'ember (kiln)': { deep: '#19120F', glow: '#F0683F' },
  },
  buffers: { uSim: { scale: 0.5, format: 'rgba16f', filter: 'linear' } },
  passes: [{ to: 'uSim', frag: sim }],
  stepsPerFrame: 1,
  frag,
};
