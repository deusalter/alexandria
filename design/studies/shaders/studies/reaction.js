// reaction.js — an illuminated border that grows itself. Gray–Scott reaction–diffusion (Gray & Scott 1984; the
// feed/kill map is Pearson's, "Complex Patterns in a Simple System", Science 261, 1993), seeded from the initial
// letter and a bar in the margin, and forbidden — by a mask — from ever entering the text block.
// State (RGBA16F, ping-pong): r = A · g = B · b = how long B has lived here (capped).
import { clamp } from '../textures.js';

const VERSE = [
  'idway upon the journey of our life',
  'I found myself within a forest dark,',
  'For the straightforward pathway had been lost.',
  'Ah me! how hard a thing it is to say',
  'What was this forest savage, rough, and stern,',
  'Which in the very thought renews the fear.',
  'So bitter is it, death is little more;',
  'But of the good to treat, which there I found,',
  'Speak will I of the other things I saw there.',
];
const FACE = '"Junicode", "EB Garamond", "Source Serif 4", serif';
function layout({ w, h, thumb }) {
  const size = thumb ? clamp(h * 0.05, 11, 15) : clamp(h * 0.026, 15, 26), lead = size * 1.62;
  const lines = thumb ? VERSE.slice(0, 5) : VERSE;
  const bw = size * 21.5, bh = lines.length * lead, cap = lead * 2.85;
  const bx = (w - bw) / 2 + cap * 0.35, by = (h - bh) / 2;
  return { size, lead, lines, bw, bh, bx, by, cap };
}
function drawText(c, env) {
  const L = layout(env);
  c.fillStyle = '#000'; c.fillRect(0, 0, env.w, env.h);
  c.globalCompositeOperation = 'lighter'; c.textBaseline = 'alphabetic';
  c.fillStyle = 'rgb(255,0,0)'; c.font = `400 ${L.size}px ${FACE}`;
  L.lines.forEach((t, i) => c.fillText(t, L.bx + (i < 2 ? L.cap * 0.78 : 0), L.by + i * L.lead + L.size * 0.95));
  c.fillStyle = 'rgb(0,255,0)'; c.font = `400 ${L.cap * 1.12}px ${FACE}`;
  c.fillText('M', L.bx - L.cap * 0.22, L.by + L.cap * 0.80);
  if (!env.thumb) { c.fillStyle = 'rgb(255,0,0)'; c.font = `italic 400 ${L.size * 0.7}px ${FACE}`; c.fillText('Inferno I · Longfellow', L.bx, L.by + L.bh + L.lead * 1.1); }
}
function drawMask(c, env) {
  const L = layout(env), pad = L.size * 0.9;
  c.fillStyle = '#000'; c.fillRect(0, 0, env.w, env.h);
  c.globalCompositeOperation = 'lighter';
  // red: the protected block (the text, its caption, and breathing room)
  c.fillStyle = 'rgb(255,0,0)';
  c.fillRect(L.bx - L.cap * 0.32, L.by - pad, L.bw + L.cap * 0.32 + pad * 1.4, L.bh + pad * 2 + (env.thumb ? 0 : L.lead * 1.2));
  // blue: nearness to the block — 32 nested rounded rectangles summed, 1 at the block falling to 0 half a sheet away
  const bxm = L.bx - L.cap * 0.32, bym = L.by - pad, bwm = L.bw + L.cap * 0.32 + pad * 1.4, bhm = L.bh + pad * 2 + (env.thumb ? 0 : L.lead * 1.2), md = Math.max(env.w, env.h) * 0.5;
  c.fillStyle = 'rgb(0,0,8)';
  for (let i = 0; i < 32; i++) { const e = (i / 32) * md; c.beginPath(); c.roundRect(bxm - e, bym - e, bwm + 2 * e, bhm + 2 * e, e + 1); c.fill(); }
  // green: where growth begins — a bar down the margin, a foot, and buds at the far corners
  c.fillStyle = 'rgb(0,255,0)';
  const x0 = L.bx - L.cap * 0.32 - pad * 0.9, y0 = L.by - pad * 1.7, y1 = L.by + L.bh + pad * (env.thumb ? 1.7 : 3.2);
  const t = 14;
  c.fillRect(x0 - t, y0, t, y1 - y0);
  c.fillRect(x0 - t, y1 - t, L.bw * 0.5, t);
  c.fillRect(x0 - t, y0, L.bw * 0.28, t);
  for (const [x, y] of [[L.bx + L.bw + pad * 2.6, L.by - pad * 1.9], [L.bx + L.bw + pad * 2.6, y1 - 3]]) { c.beginPath(); c.arc(x, y, 12, 0, 7); c.fill(); }
}

const sim = /* glsl */ `
vec4 shade(vec2 px){
  vec2 uv = px / uTarget, tx = 1.0 / uTarget;
  vec4 mk = texture(uMask, uv);
  if (uInit > 0.5) { float s = step(0.4, mk.g) * step(0.25, hash21(floor(px / 3.0))); return vec4(1.0 - 0.5 * s, 0.45 * s, 0.0, 0.0); }
  vec4 c = texture(uRD, uv);
  // nine-point Laplacian: edges 0.2, corners 0.05, centre −1
  vec2 lap = -c.rg
    + 0.2 * (texture(uRD, uv + vec2(tx.x, 0.0)).rg + texture(uRD, uv - vec2(tx.x, 0.0)).rg + texture(uRD, uv + vec2(0.0, tx.y)).rg + texture(uRD, uv - vec2(0.0, tx.y)).rg)
    + 0.05 * (texture(uRD, uv + tx).rg + texture(uRD, uv - tx).rg + texture(uRD, uv + vec2(tx.x, -tx.y)).rg + texture(uRD, uv + vec2(-tx.x, tx.y)).rg);
  float prot = smoothstep(0.2, 0.6, mk.r);
  // habitat: fertile near the block, barren far from it; 'reach' moves the frontier out to the edge of the sheet
  float near = textureLod(uMask, uv, 2.0).b;
  float lim = 1.0 - pow(uReach, 1.5) + fbm(px / 46.0, 3) * 0.10;
  float hab = max(smoothstep(lim - 0.02, lim + 0.02, near), step(0.99, uReach));
  // the kill rate wanders a little across the sheet, so some stretches fork into mazes and others bead into berries
  float f = uFeed, k = uKill + gnoise(px / 34.0 + 7.0) * 0.0022 + (1.0 - hab) * 0.012 + prot * 0.03;
  float A = c.r, B = c.g, r = A * B * B;
  A += uScale * lap.x - r + f * (1.0 - A);
  B += 0.5 * uScale * lap.y + r - (k + f) * B;
  B *= 1.0 - prot;                                   // the guarantee: nothing lives inside the text block
  // age in units of 512 steps, capped at 4: half-float still resolves 1/512 just below 4
  float age = B > 0.05 ? min(c.b + 0.001953125, 4.0) : 0.0;
  return vec4(sat(A), sat(B), age, 0.0);
}`;

const frag = /* glsl */ `
vec4 shade(vec2 px){
  vec2 uv = px / uRes, p = cssOf(px);
  vec2 tx = 1.0 / vec2(textureSize(uRD, 0));
  vec4 s = texture(uRD, uv);
  float B = s.g;
  float body = smoothstep(0.165, 0.225, B), core = smoothstep(0.30, 0.37, B);
  float pen = smoothstep(0.085, 0.165, B) - body;                         // the drawn outline round every shoot
  float gen = sat(1.0 - s.b / 3.6);                                        // 1 = just grown, 0 = older than ~1800 steps
  vec2 g = vec2(texture(uRD, uv + vec2(tx.x, 0.0)).g - texture(uRD, uv - vec2(tx.x, 0.0)).g, texture(uRD, uv + vec2(0.0, tx.y)).g - texture(uRD, uv - vec2(0.0, tx.y)).g);
  vec3 n = normalize(vec3(-g * 5.0, 1.0)), l = normalize(vec3(-0.5, -0.6, 0.62));
  float dif = sat(dot(n, l)), spec = pow(sat(dot(n, normalize(l + vec3(0.0, 0.0, 1.0)))), 28.0);
  float far = 1.0 - textureLod(uMask, uv, 2.0).b + fbm(p / 70.0, 2) * 0.08;
  vec3 leaf = mix(uStem, uTip, smoothstep(0.0, 0.05, far - 0.5 * pow(uReach, 1.5)));
  leaf = mix(leaf, uGold * 1.08, smoothstep(0.0, 0.8, gen) * 0.9);   // the newest growth is still gold size, not yet painted
  leaf = leaf * (0.86 + 0.2 * dif) + spec * 0.05;
  leaf = mix(leaf, mix(leaf, vec3(0.98, 0.95, 0.86), 0.55), core * 0.55);  // white penwork along the heart of a shoot

  vec3 col = uGround * (1.0 + gnoise(p * 0.7) * 0.014 + fbm(p / 150.0, 3) * 0.02);
  col = mix(col, uOutline, pen * 0.8);
  col = mix(col, leaf, body);
  vec4 t = texture(uText, uv);
  col = mix(col, uInk, t.r);
  // the initial: gold, domed, with a drawn edge
  float m1 = textureLod(uText, uv, 1.5 + log2(uDpr)).g;
  vec3 gold = uGold * (0.78 + 0.5 * sat(1.0 - m1) + 0.25 * sat((uv.y - 0.5) * -2.0));
  col = mix(col, uOutline, smoothstep(0.08, 0.4, m1) * (1.0 - t.g) * 0.85);
  col = mix(col, gold, t.g);
  return vec4(col, 1.0);
}`;

export default {
  id: 'reaction',
  title: 'Growing illumination',
  group: 'Living margins',
  job: 'margin ornament · a discovery taking hold',
  note: 'A border nobody drew. Two chemicals, one feeding and one consuming, are let loose from the initial letter and a bar in the margin; the pattern they settle into creeps outward as shoots, forks, and fills what room it is given. A mask makes the text block uninhabitable, so the ornament grows round the words and can never grow into them. The newest growth is one colour, the old wood another, so the border shows its own history. In Alexandria it marks a connection taking hold: a discovery, once accepted, begins to illuminate the margin of the passage it started from, and stops where its reach ends.',
  legible: 'The text block is flat by construction (the mask zeroes the pattern there every step), so body contrast is that of ink on the plain ground: 12.4:1 as set. Keep reach ≤ 0.6 so the ornament stays a border, and freeze it once grown.',
  params: {
    feed: { value: 0.037, min: 0.02, max: 0.08, step: 0.0005, label: 'feed (F)' },
    kill: { value: 0.06, min: 0.045, max: 0.07, step: 0.0005, label: 'kill (k)' },
    scale: { value: 0.6, min: 0.35, max: 1, step: 0.01, label: 'shoot thickness' },
    reach: { value: 0.4, min: 0, max: 1, step: 0.01, label: 'reach into the margin' },
    stem: { type: 'color', value: '#1E4E8C' },
    tip: { type: 'color', value: '#B3202A' },
    gold: { type: 'color', value: '#C9A03A' },
    outline: { type: 'color', value: '#2A1D14' },
    ink: { type: 'color', value: '#26221E' },
    ground: { type: 'color', value: '#EFE6D0' },
  },
  presets: {
    safe: { reach: 0.22 },
    'berries (mitosis)': { feed: 0.0367, kill: 0.0649, reach: 0.6 },
    'coral': { feed: 0.0545, kill: 0.062, reach: 0.6 },
    'whole sheet': { feed: 0.029, kill: 0.057, reach: 1 },
    'night': { ground: '#12141D', ink: '#D9D5C8', stem: '#C8A24A', tip: '#6FD0C5', outline: '#05060A', gold: '#E9E4D6' },
  },
  textures: {
    uText: { type: 'canvas', draw: drawText },
    uMask: { type: 'canvas', scale: 0.5, draw: drawMask },
  },
  buffers: { uRD: { scale: 0.5, max: 1000, format: 'rgba16f', filter: 'linear' } },
  passes: [{ to: 'uRD', frag: sim }],
  stepsPerFrame: 12,
  warmup: 4200, warmChunk: 120,
  resetOn: ['reach'],
  fonts: ['400 20px "Junicode"', 'italic 400 14px "Junicode"'],
  frag,
};
