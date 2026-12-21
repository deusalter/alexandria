// riso.js — three drums, three spot inks, real multiply overprint in linear light, and registration that is never
// quite true. The three plates arrive as the R, G and B channels of one canvas.
const frag = /* glsl */ `
float plate(int i, vec2 p){
  // this drum's registration error: an offset and a hair of rotation, re-rolled at every pull of the press
  float pull = floor(uTime * uPull * 0.6);
  vec3 h = hash23(vec2(float(i) * 7.0 + 3.0, pull));
  vec2 off = (h.xy - 0.5) * 2.0 * uMisregister * (i == 2 ? 0.4 : 1.0);
  vec2 q = rot((h.z - 0.5) * 0.003 * uMisregister) * (p - uCss * 0.5) + uCss * 0.5 + off;
  vec3 t = texture(uPlates, q / uCss).rgb;
  float tone = i == 0 ? t.r : (i == 1 ? t.g : t.b);
  // halftone, each drum at its own angle
  vec2 f = fract(rot(i == 0 ? 0.26 : (i == 1 ? 1.31 : 0.79)) * q / uScreen) - 0.5;
  float rad = sqrt(tone / PI) * (1.0 + 0.25 * tone * tone), aa = 0.8 / (uScreen * uDpr);
  float ink = mix(1.0 - smoothstep(rad - aa, rad + aa, length(f)), 1.0, smoothstep(0.93, 0.99, tone)) * step(0.004, tone);
  // the film: soy ink on uncoated stock — mottled, banded by the drum, pin-holed
  float fi = float(i);
  float mott = fbm(q / 7.0 + fi * 31.0, 3) * 0.5 + gnoise(q * 1.1 + fi * 9.0) * 0.25;
  float band = gnoise(vec2(fi * 5.0, q.y / 38.0));
  float hole = smoothstep(0.72, 0.95, vnoise(q * 0.9 + fi * 13.0));
  return ink * sat(uDensity * (1.0 - uGrain * (0.30 * sat(0.5 + mott) + 0.08 * band + 0.34 * hole)));
}
vec4 shade(vec2 px){
  vec2 p = cssOf(px);
  float tooth = gnoise(p * 0.9) * 0.6 + gnoise(p * 2.3 + 4.0) * 0.4;
  vec3 w = worley(p / 11.0);
  vec3 paper = uPaper * (1.0 + tooth * 0.02) * (1.0 - 0.10 * smoothstep(0.2, 0.05, w.x) * step(w.z, 0.06));
  vec3 lin = toLinear(paper);
  lin *= mix(vec3(1.0), toLinear(uInkC), plate(2, p));          // lightest ink first, as on the press
  lin *= mix(vec3(1.0), toLinear(uInkA), plate(0, p));
  lin *= mix(vec3(1.0), toLinear(uInkB), plate(1, p));
  return vec4(toSrgb(lin), 1.0);
}`;

function drawPlates(c, { w, h, thumb }) {
  c.fillStyle = '#000'; c.fillRect(0, 0, w, h);
  c.globalCompositeOperation = 'lighter';
  const u = Math.min(w, h);
  // drum C (blue channel): a sun with a tonal falloff, so the screen has something to do
  const cx = w * 0.63, cy = h * 0.43, r = u * (thumb ? 0.36 : 0.33);
  const g = c.createRadialGradient(cx - r * 0.35, cy - r * 0.35, r * 0.05, cx, cy, r);
  g.addColorStop(0, 'rgb(0,0,70)'); g.addColorStop(0.75, 'rgb(0,0,215)'); g.addColorStop(1, 'rgb(0,0,255)');
  c.fillStyle = g; c.beginPath(); c.arc(cx, cy, r, 0, 7); c.fill();
  // drum A (red channel) and drum B (green channel): two words that share a vowel
  const fs = u * (thumb ? 0.5 : 0.46);
  c.textBaseline = 'alphabetic'; c.textAlign = 'left';
  c.font = `italic 400 ${fs}px "Instrument Serif", "Source Serif 4", serif`;
  c.fillStyle = 'rgb(255,0,0)'; c.fillText('echo', w * 0.5 - fs * 1.06, h * 0.5 + fs * 0.02);
  c.fillStyle = 'rgb(0,255,0)'; c.fillText('rhyme', w * 0.5 - fs * 0.72, h * 0.5 + fs * 0.62);
  if (!thumb) {
    // a tint block on drum B and a rule on drum A, to show flat tints and hairline registration
    c.fillStyle = 'rgb(0,96,0)'; c.fillRect(w * 0.07, h * 0.12, w * 0.2, h * 0.2);
    c.fillStyle = 'rgb(255,0,0)'; c.fillRect(w * 0.07, h * 0.36, w * 0.2, 2); c.fillRect(w * 0.07, h * 0.36 + 7, w * 0.2, 1);
    c.fillStyle = 'rgb(0,255,0)'; c.fillRect(w * 0.07, h * 0.36 + 3, w * 0.2, 1);
    c.font = `500 ${Math.max(10, u * 0.014)}px "IBM Plex Mono", monospace`;
    c.fillStyle = 'rgb(255,255,0)'; c.fillText('A × B = BOTH VOICES', w * 0.07, h * 0.36 + 30);
    // registration crosses, cut on every drum
    c.strokeStyle = 'rgb(255,255,255)'; c.lineWidth = 1;
    for (const [x, y] of [[w * 0.035, h * 0.06], [w * 0.965, h * 0.06], [w * 0.035, h * 0.94], [w * 0.965, h * 0.94]]) {
      c.beginPath(); c.moveTo(x - 9, y); c.lineTo(x + 9, y); c.moveTo(x, y - 9); c.lineTo(x, y + 9); c.stroke();
      c.beginPath(); c.arc(x, y, 5, 0, 7); c.stroke();
    }
  }
}

export default {
  id: 'riso',
  title: 'Overprint',
  group: 'Impressions',
  job: 'two voices on one sheet',
  note: 'Three spot inks from three drums. Each plate is screened at its own angle, inked unevenly, and lands a little off from the others; where two inks overlap they multiply in linear light, so the third colour is not chosen, it is earned. That is the rule worth taking: in Alexandria a mixed colour means both voices — the passage where the writer’s ink and an agent’s ink coincide is literally their overprint. The registration re-rolls at every pull, at press speed, not at 60 Hz.',
  legible: 'Plates and display type only. Misregister ≤ 2 px for anything under 28 px; pull = 0 near reading. Pick ink pairs that differ in lightness (pink × teal vibrate at small sizes).',
  params: {
    misregister: { value: 5, min: 0, max: 16, step: 0.1, label: 'misregistration · px' },
    screen: { value: 5.5, min: 3, max: 14, step: 0.1, label: 'screen pitch · px' },
    grain: { value: 0.7, min: 0, max: 1, step: 0.01, label: 'uneven inking' },
    density: { value: 0.92, min: 0.4, max: 1, step: 0.01, label: 'ink load' },
    pull: { value: 0.5, min: 0, max: 2, step: 0.01, label: 'pulls per second ×0.6' },
    inkA: { type: 'color', value: '#FF48B0' },
    inkB: { type: 'color', value: '#00838A' },
    inkC: { type: 'color', value: '#FFE100' },
    paper: { type: 'color', value: '#EFEAD8' },
  },
  presets: {
    safe: { misregister: 1.2, grain: 0.4, pull: 0 },
    'pressroom': { inkA: '#D4372C', inkB: '#1F4FA3', inkC: '#E3B92A', paper: '#F2EDE1' },
    'lichen': { inkA: '#6A2F8F', inkB: '#2F4A3A', inkC: '#C6F432', paper: '#E9EBDD' },
    'in register': { misregister: 0, pull: 0 },
  },
  textures: { uPlates: { type: 'canvas', draw: drawPlates } },
  fonts: ['italic 400 40px "Instrument Serif"', '500 12px "IBM Plex Mono"'],
  still: 3,
  frag,
};
