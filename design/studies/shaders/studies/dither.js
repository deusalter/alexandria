// dither.js — a family of seven 1-bit screens over any luminance field, with a two-ink mapper.
const frag = /* glsl */ `
vec2 gPan;
float gRampX = -1.0;      // sampler: x within the column (0..1) for the tone ramp, < 0 when not in the ramp

// The demonstration plate: a lit sphere over water. Returns display-referred luminance.
float field(vec2 q){
  float u = min(uCss.x, uCss.y);
  vec2 c = (q - uCss * vec2(0.5, 0.47)) / u;
  float hz = 0.17;
  vec2 m = c - vec2(-0.06, -0.1); float r = 0.2, d = length(m);
  float L = mix(0.03, 0.40, smoothstep(-0.62, hz, c.y));
  L += exp(-max(d - r, 0.0) * 5.5) * 0.36;
  float cl = fbm(vec2(c.x * 2.2 + uTime * 0.012, c.y * 7.0) + 3.0, 4);
  L += smoothstep(0.05, 0.6, cl) * 0.2 * smoothstep(-0.7, 0.1, c.y);
  if (d < r + 0.01) {
    vec3 n = vec3(m / r, sqrt(max(1.0 - d * d / (r * r), 0.0)));
    float lam = max(dot(n, normalize(vec3(-0.55, -0.5, 0.65))), 0.0);
    float moon = (0.08 + 0.92 * pow(lam, 0.8)) * (0.9 + 0.1 * fbm(m * 22.0, 3));
    L = mix(L, moon, smoothstep(r + 0.004, r - 0.004, d));
  }
  if (c.y > hz) {
    float y = c.y - hz;
    float sea = mix(0.30, 0.03, smoothstep(0.0, 0.45, y));
    float rip = gnoise(vec2(c.x * 5.0 / (0.15 + y * 2.0), y * 90.0 - uTime * 0.3));
    float col = exp(-sq((c.x + 0.06) / (0.05 + y * 0.9)));
    sea += col * smoothstep(-0.1, 0.7, rip) * 0.75 * (1.0 - smoothstep(0.0, 0.5, y) * 0.5);
    L = sea;
  }
  return sat(L);
}

// linear luminance of the content under a device pixel
float lum(vec2 dpx){
  vec2 q = (dpx - gPan) / uDpr;
  if (gRampX >= 0.0) return gRampX;                 // the ramp is already linear
  float L = uSource > 0.5 ? dot(texture(uImage, q / uCss).rgb, vec3(0.2126, 0.7152, 0.0722)) : field(q);
  return pow(sat((L - 0.5) * uContrast + 0.5), 2.2);
}

vec4 shade(vec2 px){
  float cs = max(1.0, floor(uCell + 0.5));
  // the content sways; with anchor = content the screen travels with it (stable), otherwise it swims
  gPan = uPan + vec2(floor(sin(uTime * 0.35) * uDrift * 36.0 * uDpr + 0.5), 0.0);
  vec2 a = uAnchor > 0.5 ? gPan : vec2(0.0);
  vec2 pp = px - a;
  vec2 cell = floor(pp / cs);
  vec2 centre = (cell + 0.5) * cs + a;
  int s = int(uScreen + 0.5);
  // sampler: the same plate under all seven screens, side by side, so a screen is chosen by eye
  float lab = 0.0, gap = 0.0;
  if (uLayout > 0.5) {
    float bw = uRes.x / 7.0, b = floor(px.x / bw);
    s = int(b);
    gPan.x += b * bw - (uRes.x * 0.47 - bw * 0.5);           // every column is centred on the moon
    if (px.y < uRes.y * 0.13) gRampX = sat((px.x - b * bw - 10.0 * uDpr) / (bw - 20.0 * uDpr));
    gap = max(gap, step(abs(px.y - uRes.y * 0.13), 1.5 * uDpr));
    float e = min(px.x - b * bw, (b + 1.0) * bw - px.x);
    gap = 1.0 - step(3.0 * uDpr, e) * step(px.x, uRes.x - 1.0);
    if (px.y < uRes.y * 0.13) gap = max(gap, 1.0 - step(10.0 * uDpr, e));
    lab = texture(uLabels, px / uRes).r;
  }
  float lv = max(2.0, floor(uLevels + 0.5));
  float ink;
  if (s == 3) {                                   // line screen: stroke width carries the tone
    float period = max(cs * 2.0, 3.0), aa = 1.0 / period;
    vec2 n = rot(radians(uAngle)) * vec2(0.0, 1.0);
    float f = abs(fract(dot(pp, n) / period) - 0.5) * 2.0;
    float w = 1.0 - lum(px);
    ink = 1.0 - smoothstep(w * (1.0 + 2.0 * aa) - 2.0 * aa, w * (1.0 + 2.0 * aa), f);
  } else if (s == 4) {                            // halftone dots on a rotated lattice: dot area = ink coverage
    float period = max(cs * 2.0, 5.0);
    mat2 R = rot(radians(uAngle));
    vec2 g = R * pp / period;
    vec2 c = (transpose(R) * (floor(g) + 0.5)) * period + a;
    float cov = 1.0 - lum(c);
    float rad = sqrt(cov / PI) * (1.0 + 0.25 * cov * cov);
    float d = length(fract(g) - 0.5), aa = 0.75 / period;
    ink = 1.0 - smoothstep(rad - aa, rad + aa, d);
  } else {
    float t;
    if (s == 0) t = bayer4(ivec2(cell));
    else if (s == 1) t = bayer8(ivec2(cell));
    else if (s == 5) t = u2f(pcg(uint(int(cell.x)) + pcg(uint(int(cell.y)) + 9u))) * 0.98 + 0.01;
    else t = texelFetch(uBlue, ivec2(cell) & 63, 0).r * (255.0 / 256.0) + 0.5 / 256.0;
    float L = lum(centre);
    // "Atkinson look": Atkinson's kernel discards 2/8 of the error, which clips the ends of the scale to clean
    // paper and solid ink. True error diffusion is sequential and cannot run per-fragment; this reproduces its
    // tone behaviour over a blue-noise threshold and holds still under motion, which the real one cannot.
    if (s == 6) L = sat((L - 0.125) / 0.75);
    ink = 1.0 - floor(L * (lv - 1.0) + t) / (lv - 1.0);
  }
  // the label strip sits on a band of clean paper at the foot of each column
  float strip = uLayout > 0.5 ? step(uRes.y - 46.0 * uDpr, px.y) : 0.0;
  ink = mix(ink, lab, strip);
  ink *= 1.0 - gap;
  return vec4(duotone(uPaper, uInk, sat(ink)), 1.0);
}`;

export default {
  id: 'dither',
  title: 'Dither screens',
  group: 'Screens',
  job: 'provenance · quoted image · bit-depth',
  note: 'Seven 1-bit screens over one luminance field, thresholded in linear light and mapped to two inks. In Alexandria the screen is a rendering regime: anything an agent made, or any image quoted from elsewhere, is shown quantised, while the book and the person stay continuous. Anchor = content makes the pattern travel with what it draws, so it never swims under pan.',
  legible: 'Never behind body text. As a plate or rule beside text: cell 2–3, drift 0, levels 2; keep large fields at ≤25% or ≥75% coverage (mid densities glare).',
  params: {
    layout: { type: 'select', value: 0, options: ['one screen', 'sampler: all seven side by side'] },
    screen: { type: 'select', value: 1, options: ['Bayer 4×4', 'Bayer 8×8', 'Blue noise (void-and-cluster)', 'Line screen', 'Halftone dots', 'Stochastic grain', 'Atkinson look'] },
    cell: { value: 3, min: 1, max: 8, step: 1, label: 'cell · device px' },
    levels: { value: 2, min: 2, max: 5, step: 1, label: 'tone levels' },
    angle: { value: 28, min: 0, max: 90, step: 1, label: 'screen angle°' },
    contrast: { value: 1, min: 0.5, max: 1.6, step: 0.01 },
    drift: { value: 0.5, min: 0, max: 1, step: 0.01, label: 'content sway' },
    anchor: { type: 'select', value: 1, options: ['screen (swims)', 'content (stable)'] },
    source: { type: 'select', value: 0, options: ['procedural plate', 'canvas texture uImage'] },
    ink: { type: 'color', value: '#1A2BD9' },
    paper: { type: 'color', value: '#F4F1E8' },
  },
  presets: {
    safe: { screen: 1, cell: 2, levels: 2, drift: 0 },
    'night amber': { ink: '#FFB000', paper: '#101312', screen: 2, cell: 2 },
    engraved: { screen: 3, cell: 3, angle: 28, ink: '#26221E', paper: '#EFEAD8' },
    halftone: { screen: 4, cell: 4, angle: 45, ink: '#D4372C', paper: '#F2EDE1' },
    'sampler (all seven)': { layout: 1, cell: 2, drift: 0.3 },
  },
  textures: {
    uBlue: { type: 'blueNoise', size: 64 },
    uLabels: {
      type: 'canvas', mips: false,
      draw(c, { w, h }) {
        c.fillStyle = '#000'; c.fillRect(0, 0, w, h);
        const names = ['Bayer 4×4', 'Bayer 8×8', 'blue noise', 'line screen', 'halftone', 'grain', 'Atkinson look'];
        c.fillStyle = '#fff'; c.font = '500 11px "IBM Plex Mono", monospace'; c.textBaseline = 'alphabetic';
        if ('letterSpacing' in c) c.letterSpacing = '1.5px';
        names.forEach((n, i) => { c.fillText(String(i).padStart(2, '0') + '  ' + n.toUpperCase(), (i * w) / 7 + 12, h - 18); });
      },
    },
    uImage: {
      type: 'canvas', scale: 0.5,
      draw(c, { w, h }) {            // placeholder picture; pass your own with opts.textures.uImage
        const g = c.createRadialGradient(w * 0.42, h * 0.4, 0, w * 0.5, h * 0.5, Math.max(w, h) * 0.7);
        g.addColorStop(0, '#fff'); g.addColorStop(1, '#000');
        c.fillStyle = g; c.fillRect(0, 0, w, h);
        c.fillStyle = '#000'; c.textAlign = 'center'; c.textBaseline = 'middle';
        c.font = `italic ${Math.min(w, h) * 0.7}px "Instrument Serif", serif`;
        c.fillText('&', w * 0.5, h * 0.52);
      },
    },
  },
  fonts: ['italic 40px "Instrument Serif"', '500 11px "IBM Plex Mono"'],
  frag,
};
