// ink.js — writing ink on paper: feathering along fibres, wet sheen, rim-darkening as it dries, iron-gall browning.
// The text is real: it is set on a 2D canvas, uploaded with mipmaps, and the shader reads it at several blur radii.
import { PASSAGES, typeset, fitSize } from '../textures.js';

const frag = /* glsl */ `
float M(vec2 uv, float blurCss){ return textureLod(uText, uv, log2(max(blurCss * uDpr, 1.0))).r; }

vec4 shade(vec2 px){
  vec2 uv = px / uRes, p = cssOf(px);
  // the sheet: three families of long fibres; ink wicks along them
  float f1 = gnoise(rot(0.5) * p * vec2(0.55, 0.06)), f2 = gnoise(rot(-0.8) * p * vec2(0.5, 0.055) + 31.0), f3 = gnoise(rot(1.9) * p * vec2(0.52, 0.06) + 77.0);
  // a fibre is a thin ridge of anisotropic noise; only some ridges are long enough to wick (the vnoise gate)
  float hair = max(max(pow(1.0 - abs(f1), 14.0), pow(1.0 - abs(f2), 14.0)), pow(1.0 - abs(f3), 14.0)) * smoothstep(0.45, 0.7, vnoise(p / 9.0));
  float tooth = gnoise(p * 0.7) * 0.6 + gnoise(p * 1.9 + 9.0) * 0.4;
  float B = uBleed, W = uWet, A = uAge;

  float m0 = M(uv, 1.0), m1 = M(uv, 2.0 + 3.0 * B), m2 = M(uv, 5.0 + 9.0 * B), m3 = M(uv, 14.0 + 18.0 * B);
  // body: the stroke swells with bleed (more while wet) and its edge takes the tooth of the sheet
  float body = smoothstep(0.42, 0.58, mix(m0, m1, 0.55 * B) + B * (0.2 + 0.12 * W) * m1 + tooth * 0.10 * B * step(0.02, m1));
  // feathering: near a stroke the ink runs out along single fibres
  float feather = smoothstep(0.35, 0.8, hair) * smoothstep(0.02, 0.3, m2) * B * (1.0 - body) * 1.2;
  float halo = m3 * (1.0 - body);

  // density: dry ink is darkest at its rim (the stain a drying drop leaves), wet ink is even and deeper
  float rim = sat((m0 - M(uv, 3.0)) * 2.2) * body;
  float dens = body * (0.86 + 0.3 * mix(rim, 0.6, W) - tooth * 0.07 * (1.0 - W)) + feather * 0.5;
  dens *= mix(1.0, 1.12, W);
  // age: iron-gall ink oxidises from blue-black to brown, thins, and at the end flakes from the heaviest strokes
  vec3 inkC = mix(uInk, vec3(0.36, 0.22, 0.10), smoothstep(0.0, 1.0, A) * 0.88);
  dens *= 1.0 - 0.32 * A * (0.6 + 0.4 * vnoise(p * 0.35));
  float flake = smoothstep(0.60, 0.72, vnoise(p * 0.9 + 3.0)) * smoothstep(0.55, 1.0, A) * body;
  dens *= 1.0 - flake * 0.65;

  vec3 col = uPaper * (1.0 + tooth * 0.013 + (f1 + f2) * 0.006);
  col *= mix(vec3(1.0), vec3(0.95, 0.90, 0.78), A * 0.55 * (0.7 + 0.3 * fbm(p / 160.0, 3)));      // the sheet tones with the ink
  col = overprint(col, vec3(0.60, 0.42, 0.22), sat(halo * (0.10 * B + 0.75 * A)));                 // vehicle, then acid, migrates
  // ink is a dye in a film: absorbance adds (Beer–Lambert), so half a film is far more than half as dark
  col = toSrgb(toLinear(col) * pow(max(toLinear(inkC), vec3(1e-4)), vec3(dens * 0.92)));

  if (W > 0.01) {                                  // wet ink stands on the sheet and shines; the light is the pointer
    vec2 du = vec2(1.5 / uCss.x, 0.0), dv = vec2(0.0, 1.5 / uCss.y);
    vec2 g = vec2(M(uv + du, 2.5) - M(uv - du, 2.5), M(uv + dv, 2.5) - M(uv - dv, 2.5));
    vec3 n = normalize(vec3(-g * 2.4, 1.0));
    vec2 lp = uPointerActive > 0.5 ? uPointer : uCss * vec2(0.3, 0.12);
    vec3 l = normalize(vec3(lp - p, 240.0)), hv = normalize(l + vec3(0.0, 0.0, 1.0));
    float nh = max(dot(n, hv), 0.0);
    col += (pow(nh, 110.0) * 0.6 + pow(nh, 14.0) * 0.07) * body * W * vec3(1.0, 0.98, 0.94);
  }
  return vec4(col, 1.0);
}`;

export default {
  id: 'ink',
  title: 'Ink',
  group: 'Impressions',
  job: 'the human hand · a note’s ageing',
  note: 'Real glyphs, bled in the shader. The stroke swells, takes the tooth of the sheet and feathers out along single fibres; while wet it stands proud and catches the light of the pointer; as it dries the pigment gathers at the rim. Turn age up and the iron-gall chemistry runs: blue-black to brown, a halo of acid in the paper, flaking in the heaviest strokes. For Alexandria this is the person’s own writing: a note is wet for the minute after it is written, dry for years, and browns only in the Human Memory, where age is the point.',
  legible: 'This is text, not a ground. For running text keep bleed ≤ 0.25 and age ≤ 0.5 at sizes ≥ 18 px; the wet state is for the moment of writing only. Do not bleed body text under 16 px.',
  pointer: true,
  params: {
    bleed: { value: 0.55, min: 0, max: 1, step: 0.01 },
    wet: { value: 0, min: 0, max: 1, step: 0.01, label: 'wet ↔ dry' },
    age: { value: 0.3, min: 0, max: 1, step: 0.01, label: 'age (iron-gall)' },
    ink: { type: 'color', value: '#1B1F33' },
    paper: { type: 'color', value: '#F1ECDF' },
  },
  presets: {
    safe: { bleed: 0.2, wet: 0, age: 0 },
    'just written': { bleed: 0.5, wet: 1 },
    'a century on': { bleed: 0.6, wet: 0, age: 0.85, paper: '#EADFC6' },
    'blotting paper': { bleed: 1, wet: 0.2 },
  },
  thumb: { bleed: 0.5, age: 0.45 },
  textures: {
    uText: {
      type: 'canvas',
      draw(c, { w, h, thumb }) {
        c.fillStyle = '#000'; c.fillRect(0, 0, w, h);
        const text = thumb ? 'What Song the Syrens sang' : PASSAGES.antiquities;
        const width = Math.min(w * 0.82, 1100), x = (w - width) / 2;
        const o = { x, width, family: '"IM Fell Double Pica", "EB Garamond", serif', style: 'italic', maxLines: thumb ? 2 : 4, lead: 1.2 };
        const size = fitSize(c, text, o, 16, 150);
        const r = typeset(c, text, { ...o, size, leading: size * 1.2, dry: true, y: 0 });
        typeset(c, text, { ...o, size, leading: size * 1.2, y: (h - r.height) / 2 - size * 0.06, color: '#fff' });
      },
    },
  },
  fonts: ['italic 40px "IM Fell Double Pica"'],
  frag,
};
