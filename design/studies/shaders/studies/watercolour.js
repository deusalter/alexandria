// watercolour.js — a wash that behaves: water spreads through the sheet, carries pigment with it by a conservative
// upwind flux (so pigment really piles up at the drying edge), settles into the valleys of the tooth, and blooms
// back when fresh water runs into a damp passage. Paint with the pointer held down.
// State (half-res RGBA16F): r water · g pigment in suspension · b pigment settled · a hue (A↔B) of what is here.
const SHARED = /* glsl */ `
// a cold-pressed sheet: rounded bumps about 8 px across (inverted Worley F1) over a slow felt undulation. + = a peak.
float toothAt(vec2 p){
  float bumps = gnoise(p / 5.5) * 0.55 + gnoise(rot(0.7) * p / 3.1 + 5.0) * 0.3 + (0.3 - worley(p / 9.0).x) * 0.45;
  return bumps + gnoise(p / 1.7) * 0.06 + fbm(p / 46.0, 2) * 0.3;
}
`;
const sim = SHARED + /* glsl */ `
float segDist(vec2 p, vec2 a, vec2 b){ vec2 pa = p - a, ba = b - a; return length(pa - ba * clamp(dot(pa, ba) / max(dot(ba, ba), 1e-6), 0.0, 1.0)); }
// one loaded stroke with a ragged, absorbent edge
float band(vec2 p, vec2 a, vec2 b, float r){ return smoothstep(r, r * 0.6, segDist(p, a, b) + fbm(p / 42.0, 3) * r * 0.45); }
vec4 shade(vec2 px){
  vec2 uv = px / uTarget, tx = 1.0 / uTarget, p = cssOf(px);
  float tooth = toothAt(p);
  if (uInit > 0.5) {                        // two washes laid before you arrive, so a frozen sheet is never blank
    // a loose graded ribbon laid left to right, and a pool of the second pigment dropped into its tail while wet:
    // shapes come from warped noise so the sim, not a primitive, makes the edges
    float H = uCss.y, asp = uCss.x / uCss.y; vec2 q = p / H;
    vec2 wq = q + 0.18 * vec2(fbm(q * 1.7 + 3.0, 4), fbm(q * 1.7 + 11.0, 4));
    float ribbon = 0.15 + 0.05 * sin(wq.x * 3.1) - abs(wq.y - 0.36 - 0.10 * sin(wq.x * 1.9 + 0.6) - 0.07 * wq.x);
    ribbon = min(ribbon, min(wq.x - 0.06 * asp, 0.74 * asp - wq.x) * 0.6);
    float a = smoothstep(0.0, 0.004, ribbon + 0.06 * fbm(q * 5.0, 4));
    float pool = 0.19 - length((wq - vec2(0.66 * asp, 0.63)) * vec2(0.62, 1.0));
    float b = smoothstep(0.0, 0.004, pool + 0.07 * fbm(q * 4.0 + 9.0, 4));
    float splash = smoothstep(0.0, 0.004, 0.045 - length(wq - vec2(0.87 * asp, 0.3)) + 0.02 * fbm(q * 9.0, 3));
    b = max(b, splash);
    float w = max(a, b);
    float grade = mix(1.25, 0.45, sat((q.x - 0.06 * asp) / (0.68 * asp)));       // a graded wash: heavy where the brush landed
    float load = mix(grade, 1.0, b / (a + b + 1e-4)) * (0.7 + 0.6 * (fbm(q * 3.0 + 5.0, 3) * 0.5 + 0.5));
    return vec4(w * 0.9, w * 0.2 * uLoad * load, 0.0, b / (a + b + 1e-4));
  }
  vec4 s = texture(uSim, uv);
  vec4 l = texture(uSim, uv - vec2(tx.x, 0.0)), r = texture(uSim, uv + vec2(tx.x, 0.0));
  vec4 u = texture(uSim, uv - vec2(0.0, tx.y)), d = texture(uSim, uv + vec2(0.0, tx.y));
  float w = s.r, g = s.g, b = s.b, hue = s.a;

  // water: diffuses, faster where the sheet is more absorbent, so the wet front is ragged
  float absorb = 0.45 + 0.55 * (fbm(p / 31.0, 3) * 0.5 + 0.5);
  // the edge pins: dry paper takes water from a wet neighbour only slowly (both sides of a face agree, so water
  // is conserved), so a wash keeps its shape while the water inside it moves
  vec4 nb = vec4(l.r, r.r, u.r, d.r);
  vec4 fl = (nb - w) * 0.17 * absorb * uFlow;
  float dryHere = 1.0 - smoothstep(0.012, 0.05, w);
  vec4 dryN = 1.0 - smoothstep(0.012, 0.05, nb);
  vec4 gate = mix(vec4(1.0), vec4(0.08), max(vec4(dryHere), dryN));
  float wn = w + dot(fl * gate, vec4(1.0));

  // pigment rides the water down its gradient. Face fluxes, upwind, gated by the wetness of the receiving cell:
  // what leaves one cell arrives in the next, and nothing can enter dry paper — hence the dark drying edge.
  float k = 0.5 * uFlow, wetS = sat(w * 12.0);
  vec4 f = clamp(k * (w - vec4(l.r, r.r, u.r, d.r)), -0.24, 0.24);
  vec4 outF = max(f, 0.0) * sat(vec4(l.r, r.r, u.r, d.r) * 12.0);
  vec4 inF = max(-f, 0.0) * wetS;
  float gOut = g * (outF.x + outF.y + outF.z + outF.w);
  vec4 gin = vec4(l.g, r.g, u.g, d.g) * inF;
  float gIn = gin.x + gin.y + gin.z + gin.w;
  float hIn = dot(gin, vec4(l.a, r.a, u.a, d.a));
  float keep = g - gOut + b;
  float hn = (hue * keep + hIn) / (keep + gIn + 1e-5);
  // pigment also diffuses a little — but only between wet cells, or the edge of a wash would leak pigment into dry paper
  vec4 wetN = sat(vec4(l.r, r.r, u.r, d.r) * 12.0) * wetS;
  float gn = g - gOut + gIn + 0.04 * dot(wetN, vec4(l.g, r.g, u.g, d.g) - g);

  // settling: quicker in shallow water, and into the valleys of the paper (granulation)
  float settle = (0.010 + 0.07 * sat(1.0 - w * 3.0)) * (1.0 + uGranulate * 1.8 * max(-tooth, 0.0));
  float dep = max(gn, 0.0) * sat(settle); gn -= dep; float bn = b + dep;
  // backrun: fresh water arriving in a damp passage lifts what had settled and pushes it on
  float inflow = max(wn - w, 0.0);
  float damp = smoothstep(0.0, 0.04, w) * (1.0 - smoothstep(0.12, 0.4, w));
  float lift = bn * sat(inflow * 60.0) * (0.15 + 0.85 * damp) * 0.6;
  bn -= lift; gn += lift;
  // evaporation, fastest at the thin edge
  wn = max(0.0, wn - uDry * 0.0010 * (1.0 + 2.0 * sat(1.0 - w * 4.0)));
  if (wn < 0.003) { bn += gn; gn = 0.0; }

  // the brush: a loaded round along the pointer's last move
  float rad = (12.0 + 58.0 * uBrush) * mix(1.15, 0.6, smoothstep(2.0, 14.0, length(uPointer - uPointerPrev)));
  float bd = segDist(p, uPointerPrev, uPointer);
  float kB = smoothstep(rad, rad * 0.3, bd + tooth * rad * 0.14) * uPointerDown * uPointerActive;
  // a fast stroke is a dry one: the brush skips over the valleys and leaves pigment only on the peaks of the tooth
  float dryB = smoothstep(5.0, 16.0, length(uPointer - uPointerPrev));
  kB *= mix(1.0, smoothstep(0.05, 0.45, tooth), dryB);
  wn = min(1.3, wn + kB * 0.22 * uWater * (1.0 - 0.8 * dryB));
  float addp = kB * max(0.0, 0.3 * uLoad - (gn + bn)) * 0.10;        // a brush gives up pigment until the paper holds as much as it does
  float bh = sat(uHue + 0.42 * sin(uTime * 0.21));
  hn = mix(hn, bh, sat(addp / (gn + bn * 0.5 + addp + 1e-4)));
  gn += addp;
  return vec4(wn, max(gn, 0.0), max(bn, 0.0), sat(hn));
}`;

const frag = SHARED + /* glsl */ `
vec4 shade(vec2 px){
  vec2 uv = px / uRes, p = cssOf(px);
  vec4 s = texture(uSim, uv);
  float tooth = toothAt(p);
  // the sheet's relief, lit from the upper left, so the paper reads as paper before any paint is on it
  float tx = toothAt(p + vec2(0.8, 0.0)) - toothAt(p - vec2(0.8, 0.0)), ty = toothAt(p + vec2(0.0, 0.8)) - toothAt(p - vec2(0.0, 0.8));
  float relief = -tx * 0.55 - ty * 0.45;
  // the edge of a wash, rebuilt at full resolution: the half-res density is read as a signed distance (value over
  // gradient), roughened by the tooth, so a dried edge is crisp and carries its thin dark tide-line
  float raw = s.b + s.g + tooth * 0.006;
  float thr = 0.014, gr = length(vec2(dFdx(raw), dFdy(raw))) + 1e-5;
  float dpx = (raw - thr) / gr;
  float inside = smoothstep(-0.8, 0.8, dpx);
  float tide = exp(-max(dpx, 0.0) / (2.2 * uDpr)) * inside * smoothstep(0.004, 0.03, gr * uDpr * 40.0);
  float dens = max(raw, 0.0) * inside + tide * (0.05 + 0.35 * max(raw, 0.0)) * uEdge;
  // granulation: heavy pigment settles into the valleys and flocculates into clumps of a few particles
  float valley = smoothstep(0.25, -0.35, tooth);
  float floc = step(0.7, hash21(floor(p / 1.4))) * valley;
  float k = smoothstep(0.0, 0.12, dens) * uGranulate;
  dens = max(0.0, dens * (1.0 + k * (valley * 0.55 - 0.2 + floc * 0.35)));
  vec3 pig = mix(toLinear(uPigmentA), toLinear(uPigmentB), smoothstep(0.08, 0.92, s.a));
  vec3 lin = toLinear(uPaper * (0.985 + relief * 0.05 + fbm(p / 140.0, 3) * 0.012));
  lin *= pow(pig, vec3(dens * 2.6));                         // a transparent wash: Beer–Lambert through the layer
  float wet = sat(s.r * 3.0);
  lin *= 1.0 - 0.045 * wet;                                  // wet paper is a little darker…
  lin += 0.035 * wet * sat(relief * 3.0) * vec3(1.0);        // …and glints on the peaks of the tooth
  return vec4(toSrgb(lin) + deband(px), 1.0);
}`;

export default {
  id: 'watercolour',
  title: 'Watercolour wash',
  group: 'Living margins',
  job: 'highlight · a thought still wet',
  note: 'A wash you can paint. Water spreads through the sheet with a ragged front; pigment is carried down the water’s gradient and cannot enter dry paper, so it gathers in a dark line at the drying edge; it granulates into the valleys of the tooth; and when new water touches a half-dry passage it lifts the pigment and pushes it out in a bloom. For Alexandria this is the highlight that is not a yellow bar: a mark laid in the margin that is wet while the thought is new, and dries, edge first, into a permanent stain of where the reading went.',
  legible: 'As a highlight over text use load ≤ 0.35 (a wash of density ≈ 0.15 keeps body contrast above 9:1) and pale pigments. Let it dry before it sits under reading: mount frozen, or wait for the water to go.',
  pointer: true,
  autoLift: 0.45,
  params: {
    brush: { value: 0.45, min: 0, max: 1, step: 0.01, label: 'brush size' },
    load: { value: 0.8, min: 0, max: 1.5, step: 0.01, label: 'pigment load' },
    water: { value: 0.8, min: 0.1, max: 1.5, step: 0.01 },
    flow: { value: 1, min: 0.2, max: 1.4, step: 0.01 },
    edge: { value: 1, min: 0, max: 2, step: 0.01, label: 'tide-line' },
    granulate: { value: 0.4, min: 0, max: 1.5, step: 0.01, label: 'granulation' },
    dry: { value: 1, min: 0, max: 4, step: 0.01, label: 'drying speed' },
    hue: { value: 0.5, min: 0, max: 1, step: 0.01, label: 'pigment A ↔ B' },
    pigmentA: { type: 'color', value: '#1D4E89' },
    pigmentB: { type: 'color', value: '#B5562B' },
    paper: { type: 'color', value: '#F3EFE4' },
  },
  presets: {
    safe: { load: 0.3, granulate: 0.4, pigmentA: '#D8C27A', pigmentB: '#C98B6A' },
    'indigo & madder': { pigmentA: '#27408B', pigmentB: '#A3271F' },
    'verdigris': { pigmentA: '#3B5A57', pigmentB: '#C9A03A', granulate: 1.2 },
    'very wet': { water: 1.4, flow: 1.3, dry: 0.4 },
  },
  buffers: { uSim: { scale: 0.5, format: 'rgba16f', filter: 'linear' } },
  passes: [{ to: 'uSim', frag: sim }],
  stepsPerFrame: 3,
  warmup: 420, warmChunk: 70,
  resetOn: [],
  frag,
};
