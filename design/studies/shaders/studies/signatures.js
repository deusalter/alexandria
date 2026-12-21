// signatures.js — one screen per agent, density as confidence.
// agent = 0 draws the comparison plate; agent = 1..3 fills the canvas with that agent's screen at `confidence`,
// which is the form a prototype actually uses: size a canvas to a rule, a bar or a plate and mount it frozen.
const LAY = { mx: 0.06, gap: 0.035, formTop: 0.17, formBot: 0.66, stripTop: 0.725, stripBot: 0.825 };
const frag = /* glsl */ `
// ink (0/1) of an agent's screen at ink coverage cov
float screenInk(int agent, vec2 px, float cov){
  float cs = max(1.0, floor(uCell + 0.5));
  vec2 cell = floor(px / cs);
  if (agent == 1) return step(bayer8(ivec2(cell)), cov);                       // Claude Code — ordered lattice
  if (agent == 2) {                                                            // Codex — ruled screen, engraver's hatch
    float period = cs * 3.0, aa = 1.0 / period;
    vec2 n = rot(radians(uAngle)) * vec2(0.0, 1.0);
    float f = abs(fract(dot(px, n) / period) - 0.5) * 2.0;
    return 1.0 - smoothstep(cov * (1.0 + 2.0 * aa) - 2.0 * aa, cov * (1.0 + 2.0 * aa), f);
  }
  float t = texelFetch(uBlue, ivec2(cell) & 63, 0).r * (255.0 / 256.0) + 0.5 / 256.0;   // Antigravity — stipple
  return step(t, cov);
}
// a lit body on a ground: returns ink coverage (dark = more ink)
float form(vec2 c){
  float L = mix(0.86, 0.6, smoothstep(-0.5, 0.5, c.y));
  vec2 m = c - vec2(0.0, -0.04); float r = 0.3, d = length(m);
  L -= 0.42 * exp(-sq((c.y - 0.30) / 0.045)) * exp(-sq((c.x - 0.07) / 0.3));          // cast shadow
  if (d < r) {
    vec3 n = vec3(m / r, sqrt(max(1.0 - d * d / (r * r), 0.0)));
    float lam = dot(n, normalize(vec3(-0.5, -0.55, 0.67)));
    float body = 0.07 + 0.93 * sat(lam * 0.85 + 0.12) + 0.10 * sq(1.0 - n.z) * step(lam, 0.1);
    L = mix(L, body, smoothstep(r, r - 0.008, d));
  }
  return 1.0 - pow(sat(L), 2.2);
}
vec4 shade(vec2 px){
  vec2 uv = px / uRes;
  int agent = int(uAgent + 0.5);
  float ink = 0.0;
  if (agent > 0) {
    ink = screenInk(agent, px, uConfidence * mix(1.0, uv.x, uRamp));
  } else {
    float mx = ${LAY.mx}, gap = ${LAY.gap}, pw = (1.0 - 2.0 * mx - 2.0 * gap) / 3.0;
    float fx = (uv.x - mx) / (pw + gap), k = floor(fx), lx = (fx - k) * (pw + gap) / pw;
    if (k >= 0.0 && k <= 2.0 && lx >= 0.0 && lx <= 1.0) {
      int ag = int(k) + 1;
      if (uv.y > ${LAY.formTop} && uv.y < ${LAY.formBot}) {
        vec2 c = vec2((lx - 0.5) * pw * uRes.x, (uv.y - ${(LAY.formTop + LAY.formBot) / 2}) * uRes.y) / min(pw * uRes.x, ${LAY.formBot - LAY.formTop} * uRes.y);
        ink = screenInk(ag, px, form(c));
      } else if (uv.y > ${LAY.stripTop} && uv.y < ${LAY.stripBot}) {
        float i = floor(lx * 5.0), inner = fract(lx * 5.0);
        float edge = 0.035;
        if (inner > edge && inner < 1.0 - edge) ink = screenInk(ag, px, (i + 1.0) / 5.0 * uConfidence);
      }
    }
    ink = max(ink, texture(uLabels, uv).r);
  }
  return vec4(duotone(uPaper, uInk, sat(ink)), 1.0);
}`;

export default {
  id: 'signatures',
  title: 'Agent signatures',
  group: 'Screens',
  job: 'provenance · confidence',
  note: 'Whose words are these? Each agent owns one screen, in any ink: Claude Code an ordered Bayer lattice, Codex a ruled line at a fixed angle, Antigravity a blue-noise stipple. They stay distinguishable in one colour, in print and for colour-blind readers. Coverage is the stated confidence of a claim: 0.2 is sparse, a confirmed finding is solid. The number is always printed beside it.',
  legible: 'Use as rules, bars and plates at least 24 px clear of body text; cell 2. Mid densities (40–60%) are the busiest — keep large fields sparse or solid.',
  params: {
    agent: { type: 'select', value: 0, options: ['comparison plate', 'Claude Code — lattice', 'Codex — ruled line', 'Antigravity — stipple'] },
    confidence: { value: 1, min: 0, max: 1, step: 0.01 },
    ramp: { value: 0, min: 0, max: 1, step: 1, label: 'ramp left→right' },
    cell: { value: 2, min: 1, max: 6, step: 1, label: 'cell · device px' },
    angle: { value: 28, min: 0, max: 90, step: 1, label: 'Codex angle°' },
    ink: { type: 'color', value: '#272B3B' },
    paper: { type: 'color', value: '#F4F1E8' },
  },
  presets: {
    safe: { agent: 3, confidence: 0.2, cell: 2 },
    'Claude bar 0.62': { agent: 1, confidence: 0.62, ramp: 0 },
    'Codex ramp': { agent: 2, confidence: 1, ramp: 1 },
    night: { ink: '#D4CDB9', paper: '#101312' },
  },
  thumb: { cell: 1 },
  textures: {
    uBlue: { type: 'blueNoise', size: 64 },
    uLabels: {
      type: 'canvas', mips: false, filter: 'nearest',
      draw(c, { w, h, dpr }) {
        c.fillStyle = '#000'; c.fillRect(0, 0, w, h);
        c.fillStyle = '#fff'; c.textBaseline = 'alphabetic';
        const pw = (1 - 2 * LAY.mx - 2 * LAY.gap) / 3 * w, small = pw < 300;
        const px = Math.max(1, Math.round((small ? 11 : 11) * dpr)) / dpr;        // Departure Mono's grid is 11 px/em
        const names = [['CLAUDE CODE', 'ordered lattice · Bayer 8×8'], ['CODEX', 'ruled screen · fixed angle'], ['ANTIGRAVITY', 'stipple · blue noise']];
        const snap = (v) => Math.round(v * dpr) / dpr;
        names.forEach(([n, d], i) => {
          const x = snap(LAY.mx * w + i * (pw + LAY.gap * w));
          c.font = `400 ${px * (small ? 1 : 2)}px "Departure Mono", "IBM Plex Mono", monospace`;
          c.textAlign = 'left';
          c.fillText(n, x, snap(LAY.formTop * h - (small ? 10 : 34)));
          c.font = `400 ${px}px "Departure Mono", "IBM Plex Mono", monospace`;
          if (!small) c.fillText(d, x, snap(LAY.formTop * h - 13));
          for (let j = 0; j < 5; j++) {
            if (small && j % 2) continue;
            c.fillText(((j + 1) / 5).toFixed(1), snap(x + (j + 0.035) * pw / 5), snap(LAY.stripBot * h + 20));
          }
          if (!small) { c.textAlign = 'right'; c.fillText('confidence →', snap(x + pw), snap(LAY.stripTop * h - 9)); }
        });
      },
    },
  },
  fonts: ['400 11px "Departure Mono"'],
  frag,
};
