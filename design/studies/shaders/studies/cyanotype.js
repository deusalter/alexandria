// cyanotype.js — a sun-print. Any mask laid on sensitised paper is exposed to Prussian blue; where the specimen
// lifts off the sheet its shadow softens, light creeps under its edges, and over-exposure bronzes the open ground.
import { rng } from '../textures.js';

const frag = /* glsl */ `
float M(vec2 uv, float blurCss){ return textureLod(uMask, uv, log2(max(blurCss * uDpr, 1.0))).r; }

vec4 shade(vec2 px){
  vec2 uv = px / uRes, p = cssOf(px);
  float tooth = gnoise(p * 0.8) * 0.6 + gnoise(p * 2.0 + 5.0) * 0.4;

  // the sun: the pointer when it is over the sheet, otherwise high and a little to the left
  vec2 sun = uPointerActive > 0.5 ? uPointer : uCss * vec2(0.3, -0.4);
  vec2 away = normalize(p - sun + 1e-3);
  // how far the specimen stands off the paper here (it never lies flat)
  float lift = smoothstep(-0.35, 0.6, fbm(p / 180.0 + 4.0, 3)) * uLift;
  vec2 off = away * lift * 7.0 / uCss;
  float contact = M(uv, 1.0);
  float raised = M(uv + off, 2.0 + 11.0 * lift);
  float shadow = mix(contact, raised, sat(lift * 1.3 + 0.1));
  float wide = M(uv + off, 22.0);
  // light scattered in the paper creeps under every edge
  float T = 1.0 - shadow * 0.96;
  T = mix(T, 1.0 - wide * 0.9, uBloom * 0.45);
  T += uBloom * 0.25 * (1.0 - wide) * shadow;

  // the sensitiser was brushed on: streaky, ragged at the ends of each stroke, thin at the sheet's edge
  float mx = min(uCss.x, uCss.y) * 0.075 * uCoat;
  float ragX = fbm(vec2(p.y / 16.0, 1.0), 3) * 16.0 + fbm(vec2(p.y / 70.0, 5.0), 2) * 26.0 
             + pow(abs(gnoise(vec2(p.y / 1.9, 3.0))), 1.5) * 30.0 * (0.4 + 0.6 * vnoise(vec2(p.y / 40.0, 8.0)));   // dry-brush bristle fingers
  float ragY = fbm(vec2(p.x / 80.0, 9.0), 3) * 12.0;
  float ex = min(p.x, uCss.x - p.x) - mx - ragX * step(0.001, uCoat), ey = min(p.y, uCss.y - p.y) - mx * 0.9 - ragY * step(0.001, uCoat);
  float coat = smoothstep(0.0, 6.0, ex) * smoothstep(0.0, 5.0, ey);
  float streak = gnoise(vec2(p.x / 340.0, p.y / 5.0)) * 0.5 + gnoise(vec2(p.x / 120.0, p.y / 1.9) + 3.0) * 0.3;
  float band = cos(p.y / 96.0 * TAU + gnoise(vec2(p.x / 300.0, 2.0)) * 1.5);            // brush-loads overlap
  coat *= 0.86 + 0.09 * streak + 0.05 * band + tooth * 0.05;

  // dose → Prussian blue. Too much and the blue reverses toward bronze-grey
  float dose = uExposure * T * coat;
  float density = 1.0 - exp(-dose * 2.3);
  float bronze = smoothstep(1.55, 2.6, dose);
  // unwashed specks and dust on the glass
  vec3 w = worley(p / 9.0);
  density *= 1.0 - smoothstep(0.2, 0.05, w.x) * step(w.z, 0.02);
  density += smoothstep(0.16, 0.04, w.x) * step(0.985, w.z) * 0.3 * coat;

  vec3 paper = uPaper * (1.0 + tooth * 0.016);
  vec3 blue = toLinear(uBlue);
  vec3 lin = toLinear(paper) * pow(blue, vec3(density * 1.25)) ;
  lin = mix(lin, lin * vec3(1.9, 1.7, 1.25) + vec3(0.012, 0.012, 0.008), bronze * 0.55);
  // a faint yellow-green stain where sensitiser was never washed out of the shadows
  lin *= mix(vec3(1.0), vec3(0.985, 0.99, 0.94), shadow * coat * 0.6);
  return vec4(toSrgb(lin) + deband(px), 1.0);
}`;

// A pressed alga, drawn fresh from the seed: a dichotomous ribbon weed and a feathery red weed, with a slip.
function drawSpecimen(c, { w, h, seed, thumb }) {
  c.fillStyle = '#000'; c.fillRect(0, 0, w, h);
  const R = rng(seed + 7), u = Math.min(w, h);
  c.lineCap = 'round'; c.lineJoin = 'round';
  c.globalCompositeOperation = 'source-over';
  // 1. ribbon weed (after Dictyota): forks in two again and again
  const ribbon = (x, y, a, len, wd, depth) => {
    if (depth > 8 || len < u * 0.012) return;
    const bend = (R() - 0.5) * 0.5, x2 = x + Math.cos(a + bend) * len, y2 = y + Math.sin(a + bend) * len;
    const mx = x + Math.cos(a) * len * 0.5, my = y + Math.sin(a) * len * 0.5;
    c.strokeStyle = '#fff'; c.lineWidth = wd;
    c.beginPath(); c.moveTo(x, y); c.quadraticCurveTo(mx, my, x2, y2); c.stroke();
    const sp = 0.22 + R() * 0.26, k = 0.74 + R() * 0.16;
    if (depth < 2 || R() > 0.08) ribbon(x2, y2, a + bend - sp, len * k, wd * 0.86, depth + 1);
    if (depth < 2 || R() > 0.12) ribbon(x2, y2, a + bend + sp, len * (k - 0.05 + R() * 0.1), wd * 0.86, depth + 1);
  };
  // 2. feather weed (after Plocamium): an axis with alternate branches, each combed on one side
  const feather = (x, y, a, len, depth) => {
    const n = Math.round(9 + R() * 6), seg = len / n;
    let px = x, py = y, ang = a;
    for (let i = 0; i < n; i++) {
      ang += (R() - 0.5) * 0.22 + (depth ? 0.05 : 0);
      const nx = px + Math.cos(ang) * seg, ny = py + Math.sin(ang) * seg;
      c.strokeStyle = '#fff'; c.lineWidth = Math.max(0.8, u * 0.0042 * (1 - i / n) * (depth ? 0.55 : 1));
      c.beginPath(); c.moveTo(px, py); c.lineTo(nx, ny); c.stroke();
      const side = i % 2 ? 1 : -1, t = 1 - i / n;
      if (depth < 2 && i > 0) feather(nx, ny, ang + side * (0.75 + R() * 0.3), len * (0.16 + 0.3 * t) * (depth ? 0.6 : 1) * (0.7 + 0.5 * R()), depth + 1);
      else if (depth === 2) { c.lineWidth = 0.9; c.strokeStyle = '#fff'; c.beginPath(); c.moveTo(nx, ny); c.lineTo(nx + Math.cos(ang + side * 1.0) * seg * 1.6, ny + Math.sin(ang + side * 1.0) * seg * 1.6); c.stroke(); }
      px = nx; py = ny;
    }
  };
  const base = h * 0.9;
  if (thumb) { ribbon(w * 0.42, h * 1.02, -Math.PI / 2 + 0.1, u * 0.2, u * 0.03, 0); feather(w * 0.78, h * 1.0, -Math.PI / 2 - 0.15, u * 0.85, 0); }
  else {
    ribbon(w * 0.36, base, -Math.PI / 2 - 0.05, u * 0.14, u * 0.016, 0);
    feather(w * 0.66, base * 0.98, -Math.PI / 2 + 0.08, u * 0.68, 0);
    // holdfasts
    c.fillStyle = 'rgba(255,255,255,0.8)';
    c.beginPath(); c.ellipse(w * 0.36, base + u * 0.004, u * 0.018, u * 0.008, 0, 0, 7); c.fill();
    c.beginPath(); c.ellipse(w * 0.66, base * 0.98 + u * 0.004, u * 0.012, u * 0.006, 0, 0, 7); c.fill();
    // the slip: written on translucent paper, so the words print white
    c.globalCompositeOperation = 'source-over';
    c.fillStyle = '#fff'; c.textAlign = 'center';
    c.font = `italic ${Math.max(15, u * 0.03)}px "IM Fell Double Pica", "EB Garamond", serif`;
    c.fillText('Dictyota dichotoma', w * 0.36, base + u * 0.052);
    c.fillText('Plocamium coccineum', w * 0.66, base + u * 0.052);
  }
}

export default {
  id: 'cyanotype',
  title: 'Cyanotype',
  group: 'Impressions',
  job: 'specimens · contact with a source',
  note: 'Anna Atkins made the first photographic book by laying seaweed on sensitised paper in the sun. A photogram is a contact print: the image is exactly the size and shape of the thing, because the thing was there. Feed the shader any mask — a pressed alga drawn from the seed, a page silhouette, a paragraph — and it returns a sun-print with a brushed edge, soft shadows where the specimen lifted, and bronzing in the open ground. In Alexandria it marks material that entered by direct contact: an ingested repository, a scanned leaf, a passage pasted whole.',
  legible: 'Reversed (white) text on the exposed blue reads at ≈ 9:1 at exposure 1; keep bloom ≤ 0.3 where glyphs are the mask and lift = 0 so their edges stay sharp. Never place dark text on the blue.',
  pointer: true,
  params: {
    exposure: { value: 1, min: 0.15, max: 2.6, step: 0.01, label: 'exposure' },
    bloom: { value: 0.5, min: 0, max: 1, step: 0.01, label: 'light creep' },
    lift: { value: 0.7, min: 0, max: 1, step: 0.01, label: 'specimen lift' },
    coat: { value: 1, min: 0, max: 1.6, step: 0.01, label: 'brushed margin' },
    blue: { type: 'color', value: '#123A63' },
    paper: { type: 'color', value: '#EFEBDD' },
  },
  presets: {
    safe: { exposure: 1.1, bloom: 0.2, lift: 0, coat: 0 },
    'under-exposed': { exposure: 0.4, bloom: 0.7 },
    'bronzed': { exposure: 2.4, bloom: 0.8 },
    'full bleed': { coat: 0 },
  },
  textures: { uMask: { type: 'canvas', draw: drawSpecimen } },
  fonts: ['italic 20px "IM Fell Double Pica"'],
  frag,
};
