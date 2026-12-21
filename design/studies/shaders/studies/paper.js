// paper.js — laid, wove and stone-grained stock: formation, tooth, chain lines, fibres, flecks, foxing, deckle.
// All dimensions are CSS px, so the sheet is the same at any DPR. Static: there is no time term in this shader.
const frag = /* glsl */ `
float toothH(vec2 p, int stock){
  if (stock == 2) {                       // lithographic stone grain: a pitted, sandy surface
    vec3 w = worley(p * 0.36);
    return (w.y - w.x) * 0.9 + gnoise(p * 1.7) * 0.35 - 0.3;
  }
  return gnoise(p * 0.55) * 0.55 + gnoise(p * 1.35 + 40.0) * 0.45;
}
// one loose fibre per cell: a slightly bowed hair, pale or dark
float fibres(vec2 p, float density, out float tone){
  const float G = 38.0; float acc = 0.0; tone = 0.0;
  vec2 ci = floor(p / G);
  for (int y = -1; y <= 1; y++) for (int x = -1; x <= 1; x++) {
    vec2 c = ci + vec2(float(x), float(y));
    vec3 h = hash23(c); vec3 k = hash23(c + 71.3);
    if (k.z > density) continue;
    vec2 q = rot(h.z * PI) * (p - (c + h.xy) * G);
    float len = 5.0 + 15.0 * k.x;
    q.y += (k.y - 0.5) * 0.045 * q.x * q.x;
    float d = length(vec2(max(abs(q.x) - len, 0.0), q.y));
    float a = smoothstep(0.85, 0.15, d);
    if (a > acc) { acc = a; tone = k.x > 0.62 ? -1.0 : 1.0; }
  }
  return acc;
}
vec4 shade(vec2 px){
  vec2 p = cssOf(px) + vec2(uSeed * 13.7, uSeed * 7.1);
  vec2 pc = cssOf(px);
  int stock = int(uStock + 0.5);
  float T = uTooth;

  // look-through formation: slow clouds of thicker and thinner pulp
  float formation = fbm(p / 95.0, 4) * 0.65 + fbm(p / 21.0 + 5.0, 3) * 0.35;
  // tooth, lit by a raking light from the upper left (a directional derivative of the height)
  float h0 = toothH(p, stock), h1 = toothH(p - vec2(1.1, 0.9), stock);
  float rake = h0 - h1;
  float m = formation * 0.016 * (0.4 + T) + rake * (stock == 2 ? 0.085 : 0.05) * T;

  if (stock == 0) {
    // laid lines ≈ 23 to the inch, chain lines ≈ 24 mm apart; both wander a little, as wires do
    float wob = gnoise(vec2(p.x / 320.0, p.y / 45.0)) * 1.3;
    float laid = cos(TAU * (p.y + wob) / 4.2) * (0.6 + 0.4 * vnoise(p / 70.0));
    float cx = p.x + gnoise(vec2(p.y / 420.0, 9.0)) * 2.2;
    float cd = abs(fract(cx / 92.0 + 0.5) - 0.5) * 92.0;
    float chain = exp(-cd * cd / 2.6) - 0.45 * exp(-sq(cd - 2.6) / 3.0);
    m += (laid * 0.011 + chain * 0.022) * (0.35 + T);
  }
  // a breath of per-device-pixel grain keeps flat areas from looking synthetic
  m += (u2f(pcg(uint(px.x) + pcg(uint(px.y) + 5u))) - 0.5) * 0.012 * T;

  vec3 col = uPaper * (1.0 + m) + m * 0.02;

  // fibres and shives
  float tone; float f = fibres(p, uFibre, tone);
  col *= 1.0 + f * tone * 0.055 * (0.4 + uFibre);
  vec3 w = worley(p / 15.0);
  float fleck = smoothstep(0.16, 0.05, w.x) * step(w.z, 0.035 * uFibre);
  col = mix(col, col * vec3(0.62, 0.52, 0.4), fleck * 0.55);

  // foxing: rust-brown blooms that cluster, each with a darker core; and toning that creeps in from the edges
  if (uFoxing > 0.001) {
    float cluster = smoothstep(0.25 - uFoxing * 0.5, 0.75 - uFoxing * 0.4, fbm(p / 240.0 + 3.0, 3) * 0.5 + 0.5);
    vec3 s = worley(p / 46.0 + fbm(p / 30.0, 2) * 0.25);
    float r = 0.1 + 0.32 * s.z;
    float spot = smoothstep(r, r * 0.25, s.x + gnoise(p / 5.0) * 0.05) * step(0.45, s.z + cluster * 0.5) * cluster;
    vec3 t = worley(p / 13.0 + 20.0);
    spot += smoothstep(0.2, 0.05, t.x) * step(0.8, t.z + cluster * 0.2) * cluster * 0.6;
    float e = min(min(pc.x, pc.y), min(uCss.x - pc.x, uCss.y - pc.y));
    float toning = exp(-e / (90.0 + 60.0 * fbm(p / 140.0, 2))) * 0.5;
    col *= mix(vec3(1.0), vec3(0.80, 0.66, 0.44), sat(spot) * uFoxing * 0.75);
    col *= mix(vec3(1.0), vec3(0.93, 0.86, 0.72), sat(toning + cluster * 0.25) * uFoxing);
  }

  // deckle: the feathered edge of a hand-made sheet, lying on a ground
  if (uDeckle > 0.001) {
    float e = min(min(pc.x, pc.y), min(uCss.x - pc.x, uCss.y - pc.y));
    float rag = fbm(p / 34.0, 4) * 1.1 + fbm(p / 6.0, 3) * 0.35 + gnoise(p / 1.7) * 0.1;
    float de = e - uDeckle * 26.0 * (1.0 + rag);
    float inside = smoothstep(-0.8, 0.8, de);
    float thin = exp(-max(de, 0.0) / 7.0);                       // pulp thins toward the edge
    vec3 sheet = mix(col, mix(col, uGround, 0.28), thin * inside);
    float shadow = smoothstep(-11.0, 0.0, e - uDeckle * 26.0 * (1.0 + fbm((p - vec2(3.0, 4.0)) / 34.0, 4) * 1.1) + 1.0);
    vec3 ground = uGround * (1.0 - 0.32 * shadow);
    col = mix(ground, sheet, inside);
  }
  return vec4(col, 1.0);
}`;

export default {
  id: 'paper',
  title: 'Paper',
  group: 'Grounds',
  job: 'page ground · the book’s voice',
  note: 'The reading ground. Laid stock carries chain and laid lines from the mould; wove is plain formation and tooth; stone grain is the sandy tooth of a lithographic plate. Fibres, shives and foxing are separate dials, so a sheet can be new, handled or a century old. In Alexandria the stock says whose page this is: laid for the library’s books, wove for the writer’s own manuscript, and foxing is honest age — it grows only on what has not been opened in years.',
  legible: 'The “behind text” preset (tooth 0.25, fibre 0.2, foxing 0, deckle 0) costs under 4% of body contrast; measured live below the specimen. Foxing above 0.3 and any deckle belong outside the measure.',
  demo: { type: 'reading', passage: 'whiteness' },
  params: {
    stock: { type: 'select', value: 0, options: ['laid', 'wove', 'stone grain'] },
    tooth: { value: 0.45, min: 0, max: 1.5, step: 0.01 },
    fibre: { value: 0.35, min: 0, max: 1, step: 0.01 },
    foxing: { value: 0, min: 0, max: 1, step: 0.01 },
    deckle: { value: 0, min: 0, max: 1, step: 0.01 },
    paper: { type: 'color', value: '#F1ECDF' },
    ground: { type: 'color', value: '#23211E' },
  },
  presets: {
    safe: { tooth: 0.25, fibre: 0.2, foxing: 0, deckle: 0 },
    'old sheet': { tooth: 0.7, fibre: 0.6, foxing: 0.62, deckle: 0.55, paper: '#EADFC6' },
    'manuscript wove': { stock: 1, tooth: 0.35, fibre: 0.15, paper: '#F4F1E8' },
    'litho proof': { stock: 2, tooth: 0.9, fibre: 0.1, paper: '#E9E6DC' },
    night: { stock: 1, tooth: 0.5, fibre: 0.3, paper: '#17181B' },
  },
  thumb: { tooth: 0.9, fibre: 0.7, foxing: 0.5, deckle: 0.5, paper: '#EADFC6' },
  frag,
};
