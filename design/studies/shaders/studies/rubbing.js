// rubbing.js — an ink-squeeze from a cut stone: paper pressed into the incisions stays white, the face is tamped black.
import { PASSAGES, typeset, fitSize } from '../textures.js';

const frag = /* glsl */ `
float M(vec2 uv, float blurCss){ return textureLod(uText, uv, log2(max(blurCss * uDpr, 1.0))).r; }

// the ink pad: many overlapping dabs at two sizes, summed (a pad is beaten over the same place again and again),
// then soft-saturated, so the black is nearly even with a faint cloud of lighter passes
float tamping(vec2 p){
  float t = 0.0;
  for (int s = 0; s < 2; s++) {
    float G = s == 0 ? 46.0 : 19.0, o = float(s) * 31.0; vec2 ci = floor(p / G);
    for (int y = -1; y <= 1; y++) for (int x = -1; x <= 1; x++) {
      vec2 c = ci + vec2(float(x), float(y)); vec3 h = hash23(c + o); vec3 k = hash23(c + o + 19.7);
      float d = length(p - (c + h.xy) * G);
      t += exp(-d * d / (G * G * (0.30 + 0.25 * k.x))) * (0.4 + 0.6 * k.y) * (s == 0 ? 0.8 : 0.35);
    }
  }
  return 1.0 - exp(-t * 1.6);
}
vec4 shade(vec2 px){
  vec2 uv = px / uRes, p = cssOf(px);
  float tooth = gnoise(p * 0.9) * 0.6 + gnoise(p * 2.2 + 5.0) * 0.4;                   // the paper's own fibre
  float weather = fbm(p / 70.0 + 2.0, 4);                                               // the stone's face
  // the cut: a V-section, so its lips take a little ink and its edge is never clean
  float m0 = M(uv, 1.0), m1 = M(uv, 3.0);
  float cut = smoothstep(0.34, 0.66, m0 + (gnoise(p * 0.55) * 0.5 + gnoise(p * 1.5 + 3.0) * 0.3) * 0.16 * (0.4 + uWear));
  float lip = sat(m1 * 1.6) * (1.0 - cut);
  // damage: pits, spalls and one or two cracks that run across the inscription
  vec3 pw = worley(p / 6.5 + 3.0);
  float pits = smoothstep(0.16, 0.06, pw.x + gnoise(p * 0.9) * 0.05) * step(pw.z, 0.05 * uWear);
  vec3 sw = worley(p / 44.0 + 11.0);
  float spall = smoothstep(0.26, 0.16, sw.x + gnoise(p / 6.0) * 0.12 + gnoise(p / 2.5) * 0.04) * step(sw.z, 0.03 * uWear);
  vec2 wq = p + vec2(fbm(p / 80.0, 3), fbm(p / 80.0 + 9.0, 3)) * 34.0;
  float cn = gnoise(wq / 380.0 + 2.0);
  float crack = smoothstep(1.4, 0.2, abs(cn) / max(fwidth(cn), 1e-5)) * smoothstep(0.35, 0.65, vnoise(p / 420.0 + 7.0)) * sat(uWear * 1.5);

  // ink reaches only the high points of the paper: load × pad × tooth
  float load = uTamp * (0.5 + 0.5 * tamping(p)) + weather * 0.12;
  float dep = smoothstep(0.30, 0.78, load + tooth * 0.26 * (1.25 - uTamp * 0.6));
  dep *= 1.0 - 0.35 * lip * (1.0 - uTamp * 0.5);
  dep *= (1.0 - cut) * (1.0 - pits) * (1.0 - spall) * (1.0 - crack * 0.92);

  // creases: the sheet was folded to be carried home
  float crease = 0.0, fold = 0.0;
  for (int i = 0; i < 3; i++) {
    float fi = float(i);
    float a = (hash11(fi + 3.0) - 0.5) * 0.22 + (i == 1 ? PI * 0.5 : 0.0);
    vec2 n = vec2(-sin(a), cos(a));
    float off = dot(uCss, abs(n)) * (0.25 + 0.5 * hash11(fi + 9.0));
    float d = dot(p, n) - off + gnoise(vec2(dot(p, vec2(n.y, -n.x)) / 90.0, fi)) * 2.5;
    crease = max(crease, exp(-d * d / 0.9));
    fold += exp(-d * d / 260.0) * sign(d) * 0.5;
  }
  dep *= 1.0 - crease * 0.85 * uCrease;

  vec3 paper = uPaper * (1.0 + tooth * 0.022 + fold * 0.035 * uCrease);
  vec3 col = overprint(paper, uInk, sat(dep) * 0.975);
  col += tooth * 0.012 * dep;                                                            // a dry sheen on the black
  return vec4(col, 1.0);
}`;

export default {
  id: 'rubbing',
  title: 'Stone rubbing',
  group: 'Impressions',
  job: 'quotation · the library’s inscriptions',
  note: 'A rubbing reverses the page: the words are the paper, the ground is ink. Damp paper is beaten into the incisions and the face of the stone is tamped with a pad, so every dab, every pit and crack of the stone, and every fold of the sheet is on record. In Alexandria it is the mark of a thing taken directly from a source — an epigraph, a verbatim quotation — never paraphrased: white-on-black reversal means “this is exactly what the stone says”.',
  legible: 'Inscriptional capitals at ≥ 22 px, wear ≤ 0.4, tamp ≥ 0.75; contrast of the cut against a full tamp is ≈ 14:1. For a ground with no text, mount with opts.textures.uText as an empty canvas.',
  params: {
    tamp: { value: 0.82, min: 0.3, max: 1, step: 0.01, label: 'ink load' },
    wear: { value: 0.5, min: 0, max: 1, step: 0.01, label: 'stone wear' },
    crease: { value: 0.6, min: 0, max: 1, step: 0.01, label: 'creases' },
    ink: { type: 'color', value: '#15120F' },
    paper: { type: 'color', value: '#EFE8D8' },
  },
  presets: {
    safe: { tamp: 0.95, wear: 0.2, crease: 0 },
    'cicada wing': { tamp: 0.45, wear: 0.6, crease: 0.8 },
    'vermilion squeeze': { ink: '#A3271F', tamp: 0.8, wear: 0.4 },
  },
  textures: {
    uText: {
      type: 'canvas',
      draw(c, { w, h, thumb }) {
        c.fillStyle = '#000'; c.fillRect(0, 0, w, h);
        const text = (thumb ? 'Time which antiquates Antiquities' : PASSAGES.antiquities).toUpperCase().replace(/[.,]/g, ' ·').replace(/ ·$/, '');
        const width = w * (thumb ? 0.84 : 0.74), x = (w - width) / 2;
        const o = { x, width, family: '"Cinzel", "Libre Caslon Text", serif', weight: 500, maxLines: thumb ? 3 : 5, lead: 1.42, align: 'center', tracking: 3 };
        const size = fitSize(c, text, o, 14, 120);
        const r = typeset(c, text, { ...o, size, leading: size * 1.42, dry: true, y: 0 });
        typeset(c, text, { ...o, size, leading: size * 1.42, y: (h - r.height) / 2, color: '#fff' });
      },
    },
  },
  fonts: ['500 40px "Cinzel"'],
  frag,
};
