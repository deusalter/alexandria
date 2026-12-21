// derez.js — memory de-resolution. A plate loses spatial resolution in octaves (each coarse cell is exactly four of
// the finer ones, so nothing swims) and tonal levels with it, until only a 1-bit silhouette is left. The pointer
// is a lens of attention that develops the plate back.
import { PASSAGES, typeset } from '../textures.js';

const frag = /* glsl */ `
float src(vec2 dpx, float cell){               // ink coverage of the source, averaged over a cell of that size
  return textureLod(uPlate, dpx / uRes, log2(max(cell, 1.0))).r;
}
float quant(float v, float levels, float t){ return floor(v * (levels - 1.0) + t) / (levels - 1.0); }

vec4 shade(vec2 px){
  vec2 p = cssOf(px), uv = px / uRes;
  // age across the sheet: a base, a sweep from left (fresh) to right (old), slow unevenness, minus attention
  float lens = uPointerActive * exp(-dot(p - uPointer, p - uPointer) / (2.0 * sq(uFocus * 260.0 + 1.0)));
  float a = uAge * mix(1.0, sat(uv.x * 1.25), uSweep) * (1.0 + 0.3 * fbm(p / 260.0, 3));
  a = sat(a - lens * 1.4 * step(0.001, uFocus));

  float base = max(1.0, floor(uDpr + 0.5));                       // the finest cell is one CSS pixel
  float lv = a * uDepth, l0 = floor(lv), fr = lv - l0;
  float c0 = base * exp2(l0), c1 = c0 * 2.0;
  vec2 i0 = floor(px / c0), i1 = floor(px / c1);
  float levels = max(2.0, floor(mix(9.0, 2.0, smoothstep(0.1, 0.8, a)) + 0.5));
  float q0 = quant(src((i0 + 0.5) * c0, c0), levels, bayer8(ivec2(i0)));
  float q1 = quant(src((i1 + 0.5) * c1, c1), levels, bayer8(ivec2(i1)));
  // dissolve between octaves through an ordered pattern, so the step is a stable 1-bit event, not a fade
  float v = bayer4(ivec2(i0)) < fr ? q1 : q0;
  v = mix(texture(uPlate, uv).r, v, smoothstep(0.0, 0.06, a));
  return vec4(duotone(uPaper, uInk, sat(v)), 1.0);
}`;

function drawPlate(c, { w, h, thumb }) {
  c.fillStyle = '#000'; c.fillRect(0, 0, w, h);
  const u = Math.min(w, h);
  if (thumb) {
    typeset(c, 'they will not use their memories', { x: w * 0.07, y: h * 0.12, width: w * 0.9, size: u * 0.2, leading: u * 0.24, family: '"Instrument Serif", serif', color: '#fff' });
    return;
  }
  // a picture with real tones: a sphere on a ground, so the bit-depth has something to lose
  const cx = w * 0.2, cy = h * 0.5, r = u * 0.2;
  const g = c.createRadialGradient(cx - r * 0.4, cy - r * 0.45, r * 0.05, cx, cy, r);
  g.addColorStop(0, '#111'); g.addColorStop(0.55, '#777'); g.addColorStop(1, '#f4f4f4');
  c.fillStyle = g; c.beginPath(); c.arc(cx, cy, r, 0, 7); c.fill();
  const sh = c.createRadialGradient(cx + r * 0.1, cy + r * 1.06, 0, cx + r * 0.1, cy + r * 1.06, r * 1.2);
  sh.addColorStop(0, 'rgba(255,255,255,0.75)'); sh.addColorStop(1, 'rgba(255,255,255,0)');
  c.save(); c.translate(0, cy + r * 1.06); c.scale(1, 0.14); c.translate(0, -(cy + r * 1.06)); c.fillStyle = sh; c.beginPath(); c.arc(cx + r * 0.1, cy + r * 1.06, r * 1.2, 0, 7); c.fill(); c.restore();
  const x = w * 0.4, width = w * 0.52, size = Math.max(18, Math.min(u * 0.046, width / 23));
  const head = typeset(c, 'CX-HYPOTHESIS 14 · UNVERIFIED · LAST EXAMINED 412 DAYS AGO', { x, y: h * 0.5 - size * 5.4, width, size: Math.max(11, size * 0.36), family: '"IBM Plex Mono", monospace', weight: 500, tracking: 1.6, color: '#fff' });
  typeset(c, PASSAGES.phaedrus, { x, y: head.bottom + size * 0.7, width, size, leading: size * 1.42, family: '"Source Serif 4", serif', color: '#fff', maxLines: 8 });
}

export default {
  id: 'derez',
  title: 'Memory de-rez',
  group: 'Screens',
  job: 'an agent memory’s ageing · transition',
  note: 'An agent’s unverified claim does not stay sharp for ever. As it ages unexamined it loses resolution in octaves and tone in levels — nine greys, four, two — until it is a bare 1-bit silhouette asking to be looked at again. Each coarse cell is exactly four finer ones and the octaves dissolve through a fixed ordered pattern, so the decay is a sequence of stable frames with no shimmer and no CRT costume. Move the pointer over it: attention develops the plate back. Human memory never passes through this shader.',
  legible: 'At age ≤ 0.2 body text is intact (cell = 1 px, 8 levels). By 0.5 it is a texture, not text — always keep the plain words one click away. Use sweep = 1 to show the whole life of a memory in one strip.',
  pointer: true,
  params: {
    age: { value: 1, min: 0, max: 1, step: 0.01 },
    sweep: { value: 1, min: 0, max: 1, step: 0.01, label: 'sweep fresh → old' },
    depth: { value: 4.2, min: 1, max: 6, step: 0.1, label: 'octaves lost' },
    focus: { value: 0.6, min: 0, max: 1.5, step: 0.01, label: 'attention lens' },
    ink: { type: 'color', value: '#1A2BD9' },
    paper: { type: 'color', value: '#F4F1E8' },
  },
  presets: {
    safe: { age: 0.18, sweep: 0 },
    'whole plate, old': { age: 0.85, sweep: 0 },
    'night': { ink: '#FFB000', paper: '#101312' },
  },
  thumb: { depth: 3.2 },
  textures: { uPlate: { type: 'canvas', draw: drawPlate } },
  fonts: ['400 20px "Source Serif 4"', '500 12px "IBM Plex Mono"', '400 20px "Instrument Serif"'],
  frag,
};
