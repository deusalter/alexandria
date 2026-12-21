// impression.js — one text, two printings: letterpress relief (ink on a debossed face) and white-line on a toned,
// bitten ground; with a brushed stop-out varnish that shines under the pointer.
import { typeset, fitSize } from '../textures.js';

const frag = /* glsl */ `
float M(vec2 uv, float blurCss){ return textureLod(uText, uv, log2(max(blurCss * uDpr, 1.0))).r; }
float sdBox(vec2 p, vec2 a, vec2 b){ vec2 c = (a + b) * 0.5, h = (b - a) * 0.5, d = abs(p - c) - h; return length(max(d, 0.0)) + min(max(d.x, d.y), 0.0); }

vec4 shade(vec2 px){
  vec2 uv = px / uRes, p = cssOf(px);
  int mode = int(uMode + 0.5);
  float split = mode == 0 ? uSplit * uCss.x : (mode == 1 ? 1e6 : -1e6);
  vec2 L2 = vec2(cos(radians(uLight)), sin(radians(uLight)));        // where the light comes from, on the sheet
  vec2 du = vec2(1.5 / uCss.x, 0.0), dv = vec2(0.0, 1.5 / uCss.y);
  vec2 g = vec2(M(uv + du, 2.5) - M(uv - du, 2.5), M(uv + dv, 2.5) - M(uv - dv, 2.5));   // points into the glyph
  float bevel = dot(g, L2);
  float tooth = gnoise(p * 0.6) * 0.6 + gnoise(p * 1.7 + 9.0) * 0.4;
  float m0 = M(uv, 1.0), m1 = M(uv, 3.0), m2 = M(uv, 8.0);
  vec3 paper = uPaper * (1.0 + tooth * 0.014);

  // ── relief: the face is pressed into the sheet; ink squashes out to the edge of the face and a little beyond
  vec3 rel = paper * (1.0 + bevel * 0.55 * uDepth) * (1.0 - m2 * 0.035 * uDepth);
  float cov = smoothstep(0.45, 0.55, m0 + uSquash * 0.35 * (m1 - 0.35) + tooth * 0.05);
  float rim = sat(1.0 - abs(m1 - 0.5) * 3.0) * cov;
  float salt = smoothstep(0.42, 0.85, vnoise(p * 1.3 + 4.0) * 0.6 + vnoise(p * 3.1) * 0.4) * (1.0 - rim);
  float ghost = sat(m1 * 1.4) * (1.0 - cov) * 0.10 * uSquash;
  float k = sat(cov * (0.92 + 0.08 * rim * uSquash - salt * 0.16) + ghost);
  rel = toSrgb(toLinear(rel) * pow(max(toLinear(uInk), vec3(1e-4)), vec3(k * 0.8)));   // Beer–Lambert: a film of ink

  // ── white-line: an inked ground with the words left as bare paper, their edges bitten ragged by the acid
  float margin = uMargin * 0.11 * min(uCss.x, uCss.y);
  float pd = sdBox(p, vec2(max(split, margin), margin), uCss - vec2(margin));
  float plate = smoothstep(0.6, -0.6, pd);
  float streak = gnoise(vec2(p.x / 260.0, p.y / 5.5)) * 0.5 + gnoise(vec2(p.x / 90.0, p.y / 2.2) + 7.0) * 0.3;   // the roller
  vec3 wr = worley(p * 0.045); float retic = smoothstep(0.0, 0.5, wr.y - wr.x);
  float film = 0.90 + streak * 0.07 - (1.0 - retic) * 0.03 + tooth * 0.05;
  film *= 1.0 - 0.12 * exp(pd / 9.0);                                            // plate tone wiped thin at the edge
  float bite = m0 + (gnoise(p * 0.8) * 0.5 + gnoise(p * 2.2 + 5.0) * 0.35) * uBite * 0.45 - uBite * 0.06;
  float white = smoothstep(0.45, 0.55, bite);
  vec3 pit = worley(p * 0.33 + 9.0);
  white = max(white, smoothstep(0.10, 0.03, pit.x) * step(pit.z, 0.10 * uBite));  // foul biting
  vec3 wl = overprint(paper, uGround, sat(film) * (1.0 - white) * plate);
  wl *= 1.0 - bevel * 0.38 * uDepth * plate;                                      // here the paper stands proud
  // the plate mark: a bevel pressed into the sheet around the ground
  vec2 pg = vec2(sdBox(p + vec2(1.0, 0.0), vec2(max(split, margin), margin), uCss - vec2(margin)) - sdBox(p - vec2(1.0, 0.0), vec2(max(split, margin), margin), uCss - vec2(margin)),
                 sdBox(p + vec2(0.0, 1.0), vec2(max(split, margin), margin), uCss - vec2(margin)) - sdBox(p - vec2(0.0, 1.0), vec2(max(split, margin), margin), uCss - vec2(margin))) * 0.5;
  wl *= 1.0 + dot(pg, L2) * exp(-sq(pd / 2.2)) * 0.22 * uDepth * step(0.001, uMargin);

  vec3 col = mix(rel, wl, smoothstep(-0.5, 0.5, p.x - split));

  // ── stop-out varnish: one brush-load of asphaltum laid over the attribution — the protected passage. Translucent
  // brown, streaked by the bristles, pooled darker at its rim where the brush lifted, glossy under the pointer
  if (uVarnish > 0.001) {
    vec2 bq = rot(0.02) * (p - uCss * vec2(0.5, 0.733));
    float bw = uCss.y * 0.036;
    float S = smoothstep(0.0, 5.0, bw + fbm(vec2(bq.x / 55.0, bq.y / 400.0) + 3.0, 3) * bw * 0.4 - abs(bq.y));
    S *= smoothstep(0.0, 30.0, uCss.x * 0.36 - abs(bq.x) + fbm(vec2(bq.y / 26.0, 1.0), 3) * 60.0 + gnoise(vec2(bq.y / 3.0, 2.0)) * 5.0);
    float br = gnoise(vec2(bq.y * 0.9, bq.x / 170.0)) * 0.6 + gnoise(vec2(bq.y * 2.6, bq.x / 90.0) + 4.0) * 0.4;
    S *= 0.72 + 0.28 * smoothstep(-0.5, 0.2, br);
    vec3 n = normalize(vec3(rot(-0.06) * vec2(0.0, br * 0.55), 1.0));
    vec2 lp = uPointerActive > 0.5 ? uPointer : uCss * vec2(0.36, 0.3);
    vec3 l = normalize(vec3(lp - p, 230.0)), hv = normalize(l + vec3(0.0, 0.0, 1.0));
    float nh = max(dot(n, hv), 0.0);
    float pool = sat(S * (1.0 - S) * 4.0) * smoothstep(0.2, 0.9, S + 0.3);
    vec3 asph = vec3(0.66, 0.47, 0.27);
    col *= mix(vec3(1.0), asph, (S * 0.5 + pool * 0.3) * uVarnish);
    col += (pow(nh, 60.0) * 0.5 + pow(nh, 9.0) * 0.06) * S * uVarnish * vec3(1.0, 0.95, 0.84);
  }
  return vec4(col, 1.0);
}`;

export default {
  id: 'impression',
  title: 'Relief & white-line',
  group: 'Impressions',
  job: 'provenance · whose voice',
  note: 'The same words printed two ways. Left: letterpress relief — the face bites into the sheet, ink squashes to its rim and ghosts a little past it. Right: white-line — a rolled, toned ground in which the words are bare paper, their edges eaten ragged by acid. This is the provenance grammar from the Blake dossier made physical: the person’s words stand in relief in earth ink; an agent’s words are bitten out of its own ground. The brushed varnish is stop-out, the resist that protects copper from the acid: Alexandria’s mark for a passage the agents may not touch.',
  legible: 'Relief with depth ≤ 0.5 and squash ≤ 0.4 is a text treatment and stays crisp from 16 px. White-line needs ≥ 18 px, weight ≥ 500, bite ≤ 0.4 and a ground at least 7:1 against the paper. Keep the varnish off running text.',
  pointer: true,
  params: {
    mode: { type: 'select', value: 0, options: ['both, split', 'relief only', 'white-line only'] },
    split: { value: 0.5, min: 0.1, max: 0.9, step: 0.01 },
    depth: { value: 0.8, min: 0, max: 1.5, step: 0.01, label: 'impression depth' },
    squash: { value: 0.6, min: 0, max: 1, step: 0.01, label: 'ink squash' },
    bite: { value: 0.5, min: 0, max: 1, step: 0.01, label: 'acid bite' },
    varnish: { value: 0.8, min: 0, max: 1, step: 0.01, label: 'stop-out varnish' },
    margin: { value: 0.6, min: 0, max: 1, step: 0.01, label: 'plate margin' },
    light: { value: 225, min: 0, max: 360, step: 1, label: 'light from°' },
    ink: { type: 'color', value: '#2A2018' },
    ground: { type: 'color', value: '#1D3B3A' },
    paper: { type: 'color', value: '#F1ECDF' },
  },
  presets: {
    safe: { mode: 1, depth: 0.4, squash: 0.3, varnish: 0 },
    'agent gloss': { mode: 2, bite: 0.3, varnish: 0, margin: 0, ground: '#1A2BD9' },
    'earth relief': { mode: 1, ink: '#6B3A22', varnish: 0 },
    'stopped out': { mode: 2, varnish: 1, margin: 0.6, ground: '#3A2A1C' },
  },
  textures: {
    uText: {
      type: 'canvas',
      draw(c, { w, h, thumb }) {
        c.fillStyle = '#000'; c.fillRect(0, 0, w, h);
        const text = thumb ? 'Without Contraries' : 'Without Contraries is no progression.';
        const width = w * (thumb ? 0.86 : 0.8), x = (w - width) / 2;
        const o = { x, width, family: '"Libre Caslon Text", "Source Serif 4", serif', weight: 400, maxLines: 2, lead: 1.16, align: 'center' };
        const size = fitSize(c, text, o, 16, 190);
        const r = typeset(c, text, { ...o, size, leading: size * 1.16, dry: true, y: 0 });
        typeset(c, text, { ...o, size, leading: size * 1.16, y: (h - r.height) / 2 - size * 0.04, color: '#fff' });
        if (!thumb && h > 500) {
          const s2 = Math.max(13, size * 0.16);
          typeset(c, 'WILLIAM BLAKE · THE MARRIAGE OF HEAVEN AND HELL · PLATE 3', { x, width, y: (h + r.height) / 2 + size * 0.42, size: s2, family: '"Libre Caslon Text", serif', align: 'center', tracking: s2 * 0.16, color: '#fff' });
        }
      },
    },
  },
  fonts: ['400 40px "Libre Caslon Text"'],
  frag,
};
