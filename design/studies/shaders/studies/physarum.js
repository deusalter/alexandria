// physarum.js — a mycelial margin. Agents in the manner of Jeff Jones's slime-mould model ("Characteristics of
// pattern formation and evolution in approximations of Physarum transport networks", Artificial Life 16, 2010):
// each senses the trail ahead-left, ahead and ahead-right, turns toward the strongest, steps, and deposits.
// Here they are born at spores on the fore-edge, are drawn to the reader's annotations, and may not enter the text.
//   uAgents (RGBA32F, N×N): xy position (0..1) · z heading · w life        uTrail (half-res RGBA16F): r trail
import { PASSAGES, typeset, clamp } from '../textures.js';

const NOTES = [
  { x: 0.80, y: 0.20, t: 'snow-blindness — journal, Feb. 2019' },
  { x: 0.83, y: 0.47, t: 'cf. the blank map, ch. 7' },
  { x: 0.79, y: 0.76, t: 'Browne: “the iniquity of oblivion”' },
  { x: 0.12, y: 0.27, t: 'absence as a colour?' },
  { x: 0.07, y: 0.70, t: 'ask Codex: Farbenlehre §§ 18–20' },
];
const SPORES = [[0.012, 0.16], [0.012, 0.52], [0.012, 0.88], [0.988, 0.34], [0.988, 0.66]];
function layout({ w, h, thumb }) {
  const size = thumb ? 10.5 : clamp(h * 0.021, 14, 20), lead = size * 1.62;
  const bw = Math.min(w * (thumb ? 0.42 : 0.36), size * 30), lines = thumb ? 7 : 12, bh = lines * lead;
  return { size, lead, bw, bh, bx: (w - bw) / 2, by: (h - bh) / 2, lines };
}
function drawText(c, env) {
  const L = layout(env), { w, h } = env;
  c.fillStyle = '#000'; c.fillRect(0, 0, w, h);
  c.globalCompositeOperation = 'lighter';
  typeset(c, PASSAGES.whiteness + ' ' + PASSAGES.urn, { x: L.bx, y: L.by, width: L.bw, size: L.size, leading: L.lead, family: '"Source Serif 4", serif', color: 'rgb(255,0,0)', maxLines: L.lines, align: 'justify' });
  // the reader's notes, in her hand, each with its anchor mark
  const ns = env.thumb ? 15 : clamp(h * 0.03, 19, 28);
  c.font = `400 ${ns}px "Reenie Beanie", "Caveat", cursive`; c.fillStyle = 'rgb(0,255,0)'; c.textBaseline = 'middle';
  for (const n of NOTES) {
    const x = n.x * w, y = n.y * h, left = n.x < 0.5;
    c.beginPath(); c.arc(x, y, 3.2, 0, 7); c.fill();
    if (!env.thumb) { c.textAlign = left ? 'left' : 'right'; c.fillText(n.t, left ? Math.max(14, x - 30) : Math.min(w - 14, x + 30), y - ns * 0.75); }
  }
}
function drawMask(c, env) {
  const L = layout(env), pad = L.size * 1.5;
  c.fillStyle = '#000'; c.fillRect(0, 0, env.w, env.h);
  c.filter = `blur(${L.size * 0.5}px)`;
  c.fillStyle = '#fff'; c.fillRect(L.bx - pad, L.by - pad, L.bw + pad * 2, L.bh + pad * 2);
}

const SHARED = /* glsl */ `
float food(vec2 pc){
  float f = 0.0;
  for (int i = 0; i < 8; i++) {
    vec4 a = uFood[i]; if (a.z <= 0.0) continue;
    float d = length(pc - a.xy * uCss) / min(uCss.x, uCss.y);
    f += a.z * (exp(-d * d / 0.0018) * 1.6 + 0.07 / (0.05 + d));      // a sharp core and a long scent
  }
  return f;
}`;

const agents = SHARED + /* glsl */ `
float sense(vec2 pc){
  vec2 uv = pc / uCss;
  if (uv.x < 0.0 || uv.y < 0.0 || uv.x > 1.0 || uv.y > 1.0) return -1.0;
  return min(texture(uTrail, uv).r, 2.4) + food(pc) * uAppetite - texture(uMask, uv).r * 20.0;   // sensing saturates, or every agent ends up on one road
}
vec4 shade(vec2 px){
  ivec2 id = ivec2(px);
  vec4 a = texelFetch(uAgents, id, 0);
  vec3 rnd = hash23(vec2(id) + uFrame * vec2(7.13, 3.71));
  vec2 pc = a.xy * uCss; float hd = a.z, life = a.w;
  bool dead = uInit > 0.5 || life <= 0.0;
  if (!dead) {
    float sa = radians(uSensor), sd = 5.0 + 14.0 * uReach;
    float F = sense(pc + sd * vec2(cos(hd), sin(hd)));
    float L = sense(pc + sd * vec2(cos(hd - sa), sin(hd - sa)));
    float R = sense(pc + sd * vec2(cos(hd + sa), sin(hd + sa)));
    float turn = radians(uSensor) * 0.9;
    if (F >= L && F >= R) hd += (rnd.x - 0.5) * 0.3;
    else if (F < L && F < R) hd += (rnd.x < 0.5 ? -turn : turn);
    else hd += L > R ? -turn : turn;
    pc += vec2(cos(hd), sin(hd)) * 1.15;
    vec2 uv = pc / uCss;
    // wanderers on bare ground starve sooner; anything near a note is fed
    life -= 0.0022 * mix(1.0, 1.0 - 0.8 * sat(food(pc) * 0.55), sat(uAppetite));
    if (uv.x < 0.0 || uv.y < 0.0 || uv.x > 1.0 || uv.y > 1.0 || texture(uMask, uv).r > 0.5) dead = true;
  }
  if (dead) {
    // reborn: a quarter at the spores on the fore-edge, a quarter at a note, the rest broadcast over the margin
    vec3 r2 = hash23(vec2(id) * 1.7 + uFrame * vec2(1.31, 9.17) + 5.0);
    float pick = hash21(vec2(id) * 0.37 + uFrame * 0.61 + 11.0);
    hd = rnd.y * TAU;
    if (pick < 0.25) { vec4 sp = uSpore[int(r2.x * 4.999)]; pc = sp.xy * uCss + (r2.yz - 0.5) * 10.0; hd = (sp.x < 0.5 ? 0.0 : PI) + (rnd.y - 0.5) * 2.6; }
    else if (pick < 0.25 + 0.25 * sat(uAppetite)) { vec4 fd = uFood[int(r2.x * 4.999)]; pc = fd.xy * uCss + (r2.yz - 0.5) * 16.0; }
    else pc = r2.xy * uCss;
    life = 0.35 + 0.65 * rnd.z;
    if (uInit > 0.5) life *= rnd.x;                                     // stagger the first generation
  }
  return vec4(pc / uCss, hd, life);
}`;

const depositVert = /* glsl */ `
void main(){
  int n = textureSize(uAgents, 0).x;
  vec4 a = texelFetch(uAgents, ivec2(gl_VertexID % n, gl_VertexID / n), 0);
  gl_Position = vec4(a.xy * 2.0 - 1.0, 0.0, 1.0);
  gl_PointSize = 1.0;
}`;
const depositFrag = /* glsl */ `
out vec4 fragColor;
void main(){ fragColor = vec4(uDeposit, 0.0, 0.0, 0.0); }`;

const trail = /* glsl */ `
vec4 shade(vec2 px){
  if (uInit > 0.5) return vec4(0.0);
  vec2 uv = px / uTarget, tx = 1.0 / uTarget;
  float c = texture(uTrail, uv).r, s = 0.0;
  for (int y = -1; y <= 1; y++) for (int x = -1; x <= 1; x++) s += texture(uTrail, uv + vec2(float(x), float(y)) * tx).r;
  float t = mix(c, s / 9.0, 0.32) * mix(0.84, 0.97, uMemory);
  t *= 1.0 - smoothstep(0.3, 0.7, texture(uMask, uv).r);
  return vec4(min(t, 4.0), 0.0, 0.0, 1.0);
}`;

const frag = SHARED + /* glsl */ `
vec4 shade(vec2 px){
  vec2 uv = px / uRes, p = cssOf(px);
  float t = texture(uTrail, uv).r;
  float v = t * uGain / 1.9, dens = v * v / (1.0 + v * v);
  float vein = smoothstep(0.55, 0.92, dens);
  vec3 lin = toLinear(uPaper * (1.0 + gnoise(p * 0.75) * 0.014 + fbm(p / 160.0, 3) * 0.012));
  bool night = luma(lin) < 0.1;
  vec3 ink = toLinear(uMycelium);
  if (night) lin += ink * (dens * 0.35 + vein * 0.7);
  else { lin *= mix(vec3(1.0), ink, dens * 0.42); lin = mix(lin, ink * 0.85, vein * 0.7); }
  vec4 tx = texture(uText, uv);
  lin = mix(lin, toLinear(uInk), tx.r);
  lin = mix(lin, toLinear(uHand), tx.g);
  return vec4(toSrgb(lin), 1.0);
}`;

const count = ({ css, thumb }) => { const n = clamp(Math.round(Math.sqrt(css[0] * css[1] / (thumb ? 8 : 11))), 64, 448); return [n, n]; };

export default {
  id: 'physarum',
  title: 'Mycelial margin',
  group: 'Living margins',
  job: 'margin · an agent reading toward your notes',
  note: 'The margin as a living thing. Tens of thousands of blind agents leave the fore-edge, each smelling only what is just ahead of it; they lay trail, follow trail, and die where there is none, and what survives is a network of the shortest good paths between the places that feed them. Here the food is the reader’s own annotations, and the text block is closed to them. It is how an agent’s attention should look: it does not light up the page, it grows toward what you marked, thickens where several notes agree, and lets the rest of the margin go bare.',
  legible: 'The text block is masked (trail is zeroed there every step) and a 1.5 em moat is kept clear, so body contrast is untouched. Beside text keep gain ≤ 0.6; the handwriting must stay darker than the mycelium.',
  pointer: true,
  params: {
    appetite: { value: 1, min: 0, max: 3, step: 0.01, label: 'pull of annotations' },
    sensor: { value: 28, min: 10, max: 60, step: 1, label: 'sensor angle°' },
    reach: { value: 0.32, min: 0, max: 1, step: 0.01, label: 'sensor reach' },
    memory: { value: 0.5, min: 0, max: 1, step: 0.01, label: 'trail memory' },
    deposit: { value: 0.5, min: 0.05, max: 1.5, step: 0.01 },
    gain: { value: 1, min: 0.2, max: 3, step: 0.01, label: 'ink gain' },
    mycelium: { type: 'color', value: '#6B5A2E' },
    ink: { type: 'color', value: '#26221E' },
    hand: { type: 'color', value: '#A3271F' },
    paper: { type: 'color', value: '#EFEADB' },
  },
  presets: {
    safe: { gain: 0.5, deposit: 0.35, memory: 0.6 },
    'night soil': { paper: '#101312', mycelium: '#C6F432', ink: '#D4CDB9', hand: '#FFB000' },
    'no notes (free growth)': { appetite: 0 },
  },
  uniforms: { uFood: 'vec4[8]', uSpore: 'vec4[5]' },
  textures: {
    uText: { type: 'canvas', draw: drawText },
    uMask: { type: 'canvas', scale: 0.5, draw: drawMask },
  },
  buffers: {
    uAgents: { size: count, format: 'rgba32f', filter: 'nearest' },
    uTrail: { scale: 0.5, format: 'rgba16f', filter: 'linear' },
  },
  passes: [
    { to: 'uAgents', frag: agents },
    { to: 'uTrail', points: (b) => b.uAgents.w * b.uAgents.h, vert: depositVert, frag: depositFrag },
    { to: 'uTrail', frag: trail },
  ],
  stepsPerFrame: 2,
  warmup: 520, warmChunk: 52,
  update(api) {
    const st = api.state;
    if (!st.food) { st.food = new Float32Array(32); st.spore = new Float32Array(20); SPORES.forEach(([x, y], i) => st.spore.set([x, y, 0, 0], i * 4)); }
    st.food.fill(0);
    NOTES.forEach((n, i) => st.food.set([n.x, n.y, 1, 0], i * 4));
    const P = api.pointer;                                   // the pointer is one more thing worth growing toward
    if (P.active && !P.auto) st.food.set([P.x / api.css[0], P.y / api.css[1], 1.4, 0], NOTES.length * 4);
    api.uniform('uFood', st.food); api.uniform('uSpore', st.spore);
  },
  fonts: ['400 16px "Source Serif 4"', '400 22px "Reenie Beanie"'],
  frag,
};
