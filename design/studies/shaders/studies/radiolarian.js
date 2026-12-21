// radiolarian.js — a generator of silica skeletons (radiolarians and centric diatoms) seen under a dark-field
// condenser. Nothing is lit directly: glass shows only where it scatters, so every edge glows and every wall is dark
// glass you can see through. Layers are therefore *added*, not composited — the back of a shell shows through its
// pores, dimmer, exactly as on the slide.
//
// The latticed sphere: pores are the points of a spherical Fibonacci set, found per pixel in closed form with the
// inverse mapping of Keinert, Innmann, Sänger & Stamminger, "Spherical Fibonacci Mapping", ACM TOG 34(6), 2015.
// That set is near-hexagonal everywhere and has no seams or poles, so a shell turns in 3D without the lattice ever
// tearing, and because its count n enters the formula continuously, n can be *morphed*: the pores slide, crowd and
// re-divide rather than cross-fade.
const frag = /* glsl */ `
const float PHI = 1.618033988749895;

// nearest point of an n-point spherical Fibonacci set to the unit vector p → (chord distance, index)
vec2 sfNearest(vec3 p, float n){
  float m = 1.0 - 1.0 / n;
  float phi = min(atan(p.y, p.x), PI), cosT = p.z;
  float k = max(2.0, floor(log(n * PI * sqrt(5.0) * (1.0 - cosT * cosT) + 1e-6) / log(PHI * PHI)));
  float Fk = pow(PHI, k) / sqrt(5.0);
  vec2 F = vec2(floor(Fk + 0.5), floor(Fk * PHI + 0.5));
  vec2 ka = 2.0 * F / n;
  vec2 kb = TAU * (fract((F + 1.0) * PHI) - (PHI - 1.0));
  mat2 iB = mat2(ka.y, -ka.x, kb.y, -kb.x) / (ka.y * kb.x - ka.x * kb.y);
  vec2 c = floor(iB * vec2(phi, cosT - m));
  float d = 8.0, j = 0.0, top = floor(n - 0.5);
  for (int s = 0; s < 4; s++) {
    vec2 o = vec2(float(s - 2 * (s / 2)), float(s / 2));
    float i = clamp(dot(F, o + c), 0.0, top);
    float ph = TAU * fract(i * PHI), ct = clamp(m - 2.0 * i / n, -1.0, 1.0), st = sqrt(1.0 - ct * ct);
    vec3 q = vec3(cos(ph) * st, sin(ph) * st, ct);
    float dd = dot(q - p, q - p);
    if (dd < d) { d = dd; j = i; }
  }
  return vec2(sqrt(d), j);
}
vec3 sfPoint(float i, float n){
  float ph = TAU * fract(i * PHI), ct = clamp(1.0 - (2.0 * i + 1.0) / n, -1.0, 1.0), st = sqrt(1.0 - ct * ct);
  return vec3(cos(ph) * st, sin(ph) * st, ct);
}
mat3 turn(float a, float b, float c){
  float ca = cos(a), sa = sin(a), cb = cos(b), sb = sin(b), cc = cos(c), sc = sin(c);
  return mat3(ca, sa, 0.0, -sa, ca, 0.0, 0.0, 0.0, 1.0) * mat3(1.0, 0.0, 0.0, 0.0, cb, sb, 0.0, -sb, cb) * mat3(cc, 0.0, -sc, 0.0, 1.0, 0.0, sc, 0.0, cc);
}

struct Spec { float pores; float size; float shells; float spines; float len; float form; float spin; float tilt; };

// signed field of one latticed shell (> 0 on silica), seen from the front (sgn = 1) or through it (sgn = −1)
float shell(vec2 q, float R, float sgn, mat3 M, float n, float size){
  float r2 = dot(q, q);
  vec3 p = vec3(q, sgn * sqrt(max(R * R - r2, 0.0))) / R;
  float spacing = sqrt(8.0 * PI / (sqrt(3.0) * n));
  return sfNearest(M * p, n).x - 0.5 * spacing * size;
}
// a centric diatom valve: areolae in radial rows grouped into fascicles, a clear central area, a hyaline rim
float valve(vec2 q, float R, float rows, float size, float fasc){
  float r = length(q), th = atan(q.y, q.x);
  float dr = R * 0.9 / rows, jf = r / dr - 0.5, best = 1e3;
  for (int dj = 0; dj <= 1; dj++) {
    float j = max(floor(jf) + float(dj), 0.0), rj = (j + 0.5) * dr;
    float cnt = max(fasc, floor(TAU * (j + 0.5) / fasc + 0.5) * fasc), off = 0.5 * mod(j, 2.0);
    float i = floor(th / TAU * cnt - off + 0.5);
    best = min(best, length(vec2(r - rj, rj * (th - (i + off) / cnt * TAU))));
  }
  float f = best - 0.42 * dr * size;
  f = max(f, 1.6 * dr - r);                       // the central area is clear silica
  f = max(f, r - R * 0.9);                        // the hyaline rim
  return f;
}

// tapered spine from a to b → signed field (> 0 inside), with a pair of thorns a little past half way
float spine(vec2 q, vec2 a, vec2 b, float w){
  vec2 ba = b - a, pa = q - a; float h = clamp(dot(pa, ba) / max(dot(ba, ba), 1e-9), 0.0, 1.0);
  float f = w * pow(1.0 - h, 0.85) + 0.0006 - length(pa - ba * h);
  float L = length(ba);
  if (L > w * 6.0) {
    vec2 t = ba / L, nn = vec2(-t.y, t.x), c = a + ba * 0.58;
    for (int s = -1; s <= 1; s += 2) {
      vec2 tip = c + (t * 0.35 + nn * float(s)) * L * 0.085, tb = tip - c, tq = q - c;
      float th = clamp(dot(tq, tb) / dot(tb, tb), 0.0, 1.0);
      f = max(f, w * 0.5 * (1.0 - th) - length(tq - tb * th));
    }
  }
  return f;
}

// glass in the dark field: a faint body, a bright scattering edge; too-fine lattice resolves to its mean
float BODY = 0.09;
float glassP(float px, float w, float fine){
  float lit = smoothstep(-0.8, 0.8, px) * BODY + exp(-abs(px) / w) * 0.95;
  return mix(0.2, lit, fine);
}
float glass(float f, float w, float fine){ return glassP(f / max(fwidth(f), 1e-6), w, fine); }
float PXS;   // size of one device pixel in specimen units (analytic: safe across the cells of a plate)

Spec relative(Spec S, float k){
  vec3 h = hash23(vec2(k, 3.0)), g = hash23(vec2(k, 8.0));
  S.pores = 40.0 + 260.0 * h.x * h.x; S.size = 0.55 + 0.38 * h.y; S.shells = floor(1.0 + g.x * 2.99);
  S.spines = floor(g.y * 4.0) * 6.0 + (g.y > 0.25 ? 2.0 : 0.0); S.len = 0.3 + 0.7 * g.z; S.spin += h.z * 6.0; S.tilt = 0.3 + h.z;
  return S;
}

// one specimen, centred, outer radius 0.30 → light
float specimen(vec2 q, Spec S, float t, float w){
  float R1 = 0.30, r = length(q), light = 0.0;
  if (S.form > 0.5) {
    // diatom: flat, turning slowly in its own plane
    vec2 v = rot(S.spin + t * 0.05) * q;
    float rows = floor(4.0 + S.pores / 30.0), fasc = 4.0 + floor(S.size * 6.0);
    float f = valve(v, R1, rows, S.size, fasc);
    float inside = smoothstep(R1 + 0.002, R1 - 0.002, r);
    float fine = smoothstep(1.5, 4.0, (R1 * 0.9 / rows) * 0.8 / PXS);
    BODY = 0.035;
    light += glass(f, w, fine) * inside;
    // striae: the ribs between fascicles, and a faint rosette in the central area
    float fa = atan(v.y, v.x), sec = TAU / fasc;
    float rib = abs(mod(fa + sec * 0.5, sec) - sec * 0.5) * r;
    light += exp(-rib / (PXS * w * 0.9)) * 0.28 * smoothstep(R1 * 0.12, R1 * 0.3, r) * inside;
    light += exp(-abs(r - R1 * 0.11) / (PXS * w)) * 0.4;
    BODY = 0.09;
    float rim = (R1 - r) / PXS;
    light += exp(-abs(rim) / (w * 1.4)) * 1.1;
    float rim2 = (R1 * 0.9 - r) / PXS;
    light += exp(-abs(rim2) / w) * 0.5;
    // marginal spinules
    float a = atan(v.y, v.x), nS = max(S.spines, 12.0) * 4.0;
    float sa = abs(fract(a / TAU * nS) - 0.5) * TAU / nS * r;
    float sl = 0.035 * S.len + 1e-4;
    float sp = min(0.0032 * (1.0 - (r - R1) / sl) - sa, min(r - R1, R1 + sl - r));
    light += glassP(sp / PXS, w, 1.0) * 0.8;
    return light;
  }
  mat3 M = turn(S.spin + t * 0.11, S.tilt + 0.15 * sin(t * 0.07), t * 0.05);
  float inside = step(r, R1);
  float res = PXS;
  float spacing = sqrt(8.0 * PI / (sqrt(3.0) * S.pores)) * R1;
  float fine = smoothstep(1.5, 4.5, spacing * S.size / max(res, 1e-6));
  // cortical shell: front, and its far wall seen through the pores
  light += glass(shell(q, R1, 1.0, M, S.pores, S.size), w, fine) * inside;
  light += glass(shell(q, R1, -1.0, M, S.pores, S.size), w * 0.8, fine) * inside * 0.42;
  // medullary shells, nested, with their own coarser lattices
  float R2 = R1 * 0.52, R3 = R1 * 0.22;
  if (S.shells > 1.5) {
    float in2 = step(r, R2), n2 = max(12.0, S.pores * 0.3), sp2 = sqrt(8.0 * PI / (sqrt(3.0) * n2)) * R2;
    float fine2 = smoothstep(1.5, 4.5, sp2 * S.size / max(res, 1e-6));
    light += glass(shell(q, R2, 1.0, M, n2, S.size * 0.9), w, fine2) * in2 * 0.6;
    light += glass(shell(q, R2, -1.0, M, n2, S.size * 0.9), w, fine2) * in2 * 0.3;
    light += exp(-abs((R2 - r) / max(res, 1e-6)) / (w * 1.3)) * 0.55;
  }
  if (S.shells > 2.5) {
    float in3 = step(r, R3);
    light += glass(shell(q, R3, 1.0, M, 10.0, 0.7), w, 1.0) * in3 * 0.5;
    light += exp(-abs((R3 - r) / max(res, 1e-6)) / (w * 1.3)) * 0.5;
  }
  // the limb, where the shell wall is seen edge on and scatters most
  float limb = (R1 - r) / max(res, 1e-6);
  light += exp(-abs(limb) / (w * 1.6)) * 1.25 + exp(-max(limb, 0.0) / (w * 9.0)) * 0.12 * inside;
  // radial spines (and the beams that carry the inner shells), in 3D, projected
  float sf = -1e3, sb = -1e3, beams = -1e3;
  float L = S.len * R1 * 0.95;
  for (int i = 0; i < 40; i++) {
    float fi = float(i);
    if (fi >= S.spines) break;
    vec3 d = transpose(M) * sfPoint(fi, S.spines);
    vec2 a = d.xy * R1, b = d.xy * (R1 + L * (0.85 + 0.3 * hash11(fi + 7.0 * S.spines)));
    float f = spine(q, a, b, 0.0075);
    if (d.z >= 0.0) sf = max(sf, f); else sb = max(sb, f);
    if (S.shells > 1.5) beams = max(beams, 0.0022 - length(q - d.xy * clamp(dot(q, d.xy) / max(dot(d.xy, d.xy), 1e-6), R2, R1)));
  }
  if (S.spines > 0.5) {
    light += glassP(sf / PXS, w, 1.0);
    light += glassP(sb / PXS, w, 1.0) * mix(1.0, 0.5, inside);
    if (S.shells > 1.5) light += glassP(beams / PXS, w * 0.8, 1.0) * 0.35 * inside;
  }
  return light;
}

vec4 shade(vec2 px){
  vec2 p = cssOf(px); float u = min(uCss.x, uCss.y);
  vec2 c = (p - 0.5 * uCss) / u;
  float t = uTime * uDrift;
  float w = 1.15 * uGlow * uDpr;
  Spec A = Spec(uPores, uPoreSize, floor(uShells + 0.5), floor(uSpines + 0.5), uLength, uForm > 0.5 && uForm < 1.5 ? 1.0 : 0.0, hash11(3.0) * 6.0, 0.55);
  Spec B = relative(A, 11.0);
  B.form = A.form;
  // morph: the specimen grows into its seeded relative; continuous numbers blend, counts slide
  float m = sat(uMorph);
  Spec S = A;
  S.pores = mix(A.pores, B.pores, m); S.size = mix(A.size, B.size, m); S.len = mix(A.len, B.len, m);
  S.spines = floor(mix(A.spines, B.spines, m) + 0.5); S.shells = m > 0.5 ? B.shells : A.shells;
  vec2 q = c; float sc = 1.0, k = 0.0;
  if (uForm > 1.5) {
    // a plate of seven, set as on a lithographic stone: one large, six attendants, radiolaria and diatoms alternate
    float asp = min(uCss.x / uCss.y, 1.7);
    vec2 best = vec2(0.0); float bd = length(c) / 0.52; sc = 0.52;
    for (int i = 0; i < 6; i++) {
      float an = float(i) * TAU / 6.0;
      vec2 o = vec2(cos(an) * 0.30 * asp, sin(an) * 0.335);
      float d = length(c - o) / 0.3;
      if (d < bd) { bd = d; best = o; k = float(i) + 1.0; sc = 0.3; }
    }
    q = (c - best) / sc;
    if (k > 0.5) { S = relative(A, k); S.form = mod(k, 2.0); }
  }
  PXS = 1.0 / (u * sc * uDpr);
  float light = specimen(q, S, t, w);
  // dark-field stage: a faint cone of stray light round the specimen, motes in the medium far out of focus
  vec3 silica = toLinear(uSilica), ground = toLinear(uField);
  vec3 lin = ground * (1.0 + 1.6 * exp(-dot(c, c) * 5.0));
  float r = length(q);
  vec3 tint = mix(vec3(0.75, 0.88, 1.0), vec3(1.0, 0.86, 0.62), smoothstep(0.1, 0.32, r) * 0.35 * uIris);   // a little dispersion at the rim
  vec2 mp = p / 170.0 + vec2(t * 0.011, t * 0.006); vec3 mh = hash23(floor(mp));
  float md = length(fract(mp) - 0.2 - 0.6 * mh.xy) * 170.0, mr = 5.0 + 12.0 * mh.z;
  float motes = (exp(-sq((md - mr) / 1.8)) * 0.012 + smoothstep(mr, mr - 3.0, md) * 0.004) * step(0.8, mh.z) * 0.6;
  // scattered light adds to the field; on a pale field (the negative) the same law darkens toward the silica colour
  float L = light * 0.9 + motes;
  lin = max(lin + (silica * tint - ground) * min(L, 1.6), 0.0);
  return vec4(toSrgb(lin) + deband(px), 1.0);
}`;

export default {
  id: 'radiolarian',
  title: 'Radiolarian',
  group: 'Living margins',
  job: 'graph node · a work’s portrait',
  note: 'A generator of silica skeletons under a dark-field condenser: glass is invisible except where it scatters, so every pore rim and spine glows and the far wall of the shell shows through the near one. The latticed sphere is a true sphere — its pores are a spherical Fibonacci set found per pixel in closed form, so it turns in 3D without a seam — and its pore count is continuous, so morph slides one form into its seeded relative: pores crowd and re-divide instead of cross-fading. A centric-diatom valve and a plate of seven (radiolaria and diatoms alternating, as on a lithographic stone) are the other forms. This is the form-grammar for nodes in a Dark-Field graph: a work’s skeleton is its data — pores from the passages it holds, shells from its drafts, spines from its outward citations — so similar works look alike before a label is read.',
  legible: 'A figure, never a ground. As a node at 24–64 px: shells ≤ 2, pores ≤ 120, scatter ≤ 0.8 (the lattice fades to its mean below ~4 px per pore instead of aliasing). Set labels outside the spines; silica #DDEBFA on the field is ≈ 15:1.',
  params: {
    form: { type: 'select', value: 0, options: ['radiolarian (latticed sphere)', 'centric diatom', 'plate of seven'] },
    pores: { value: 150, min: 24, max: 420, step: 1, label: 'pore count' },
    poreSize: { value: 0.8, min: 0.4, max: 0.97, step: 0.01, label: 'pore size' },
    shells: { value: 2, min: 1, max: 3, step: 1 },
    spines: { value: 20, min: 0, max: 40, step: 1 },
    length: { value: 0.75, min: 0, max: 1.4, step: 0.01, label: 'spine length' },
    morph: { value: 0, min: 0, max: 1, step: 0.01, label: 'morph to its relative' },
    glow: { value: 1, min: 0.3, max: 2.2, step: 0.01, label: 'scatter' },
    iris: { value: 0.6, min: 0, max: 1, step: 0.01, label: 'dispersion' },
    drift: { value: 1, min: 0, max: 4, step: 0.01, label: 'turn' },
    silica: { type: 'color', value: '#DDEBFA' },
    field: { type: 'color', value: '#04070B' },
  },
  presets: {
    safe: { shells: 2, pores: 90, glow: 0.7, drift: 0 },
    'plate of seven': { form: 2 },
    'centric diatom': { form: 1, pores: 240, poreSize: 0.85, spines: 24, length: 0.6 },
    'Müller’s law (20 spines, 1 shell)': { shells: 1, spines: 20, length: 1.2, pores: 90, poreSize: 0.88 },
    'amber, warm stage': { silica: '#FFE3B0', field: '#0B0705' },
    'on paper (negative)': { silica: '#1F2D3A', field: '#E8E2CF', iris: 0 },
  },
  thumb: { form: 0 },
  frag,
};
