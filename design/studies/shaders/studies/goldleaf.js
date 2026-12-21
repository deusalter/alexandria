// goldleaf.js — water-gilded leaf and shell gold over red bole. The pointer is the lamp: move it and the glint
// travels, stretched across the burnisher's strokes (Ward's anisotropic reflection model, 1992).
const frag = /* glsl */ `
float M(vec2 uv, float blurCss){ return textureLod(uSeal, uv, log2(max(blurCss * uDpr, 1.0))).r; }
float crinkleH(vec2 p){ return (1.0 - abs(gnoise(p / 26.0))) * 0.55 + (1.0 - abs(gnoise(p / 9.5 + 7.0))) * 0.3 + gnoise(p / 3.4 + 3.0) * 0.15; }

vec4 shade(vec2 px){
  vec2 uv = px / uRes, p = cssOf(px);
  bool field = uField > 0.5;
  float m0 = field ? 1.0 : M(uv, 1.0), m1 = field ? 1.0 : M(uv, 5.0);
  vec3 ground = uGround * (1.0 + gnoise(p * 0.8) * 0.04 + fbm(p / 130.0, 3) * 0.07);

  // leaves are 80 mm squares laid edge over edge; the overlap is a doubled, brighter hairline
  vec2 lq = rot(0.035) * p / 86.0 + 0.37; vec2 li = floor(lq), lf = fract(lq);
  float seam = min(min(lf.x, 1.0 - lf.x), min(lf.y, 1.0 - lf.y)) * 86.0;
  float lap = exp(-seam * seam / 3.0);
  float tilt = hash21(li) - 0.5;

  // normal: crinkles of the leaf, the burnisher's micro-scratches, the facets of powdered gold, the dome of the gesso
  float e = 0.8, h0 = crinkleH(p);
  vec2 gcr = vec2(crinkleH(p + vec2(e, 0.0)) - h0, crinkleH(p + vec2(0.0, e)) - h0) / e * 6.0 * uCrinkle * (1.0 - 0.75 * uBurnish);
  vec2 td = vec2(cos(0.35), sin(0.35)), bd = vec2(-td.y, td.x);
  float scr = gnoise(vec2(dot(p, bd) * 1.7, dot(p, td) / 70.0)) * 0.5 + gnoise(vec2(dot(p, bd) * 4.1, dot(p, td) / 40.0) + 9.0) * 0.3;
  vec2 grain = (hash22(floor(px / max(1.0, floor(uDpr * 1.3)))) - 0.5) * 1.5 * uShell;
  vec2 du = vec2(1.5 / uCss.x, 0.0), dv = vec2(0.0, 1.5 / uCss.y);
  vec2 gd = field ? vec2(0.0) : vec2(M(uv + du, 3.0) - M(uv - du, 3.0), M(uv + dv, 3.0) - M(uv - dv, 3.0));
  vec3 n = normalize(vec3(-gcr + bd * scr * 0.10 * uBurnish + grain - gd * 1.6 + tilt * vec2(0.02, -0.015), 1.0));

  // the lamp
  vec2 lp = uPointerActive > 0.5 ? uPointer : uCss * 0.5 + vec2(cos(uTime * 0.45), sin(uTime * 0.36)) * uCss * 0.3;
  vec3 l = normalize(vec3(lp - p, uHeight * min(uCss.x, uCss.y))), hv = normalize(l + vec3(0.0, 0.0, 1.0));
  vec3 t3 = normalize(vec3(td, 0.0) - n * dot(n, vec3(td, 0.0))), b3 = cross(n, t3);
  float nh = max(dot(n, hv), 1e-3), nl = max(dot(n, l), 0.0);
  float ax = mix(mix(0.38, 0.07, uBurnish), 0.5, uShell), ay = mix(mix(0.42, 0.30, uBurnish), 0.5, uShell);
  float ward = exp(-(sq(dot(hv, t3) / ax) + sq(dot(hv, b3) / ay)) / (nh * nh));
  // a metal shows the room: it is dark wherever it faces darkness
  float env = 0.09 + 0.20 * sat(0.5 + 0.5 * dot(n.xy * 6.0, normalize(lp - p + 1e-3))) + 0.22 * pow(nl, 3.0);
  vec3 gold = toLinear(uGold);
  vec3 lin = gold * env + mix(gold, vec3(1.0), 0.35) * ward * 1.7 * nl + gold * lap * 0.05;

  // wear: on the high spots the leaf rubs through to the bole
  float wearN = vnoise(p / 4.0) * 0.45 + fbm(p / 38.0, 3) * 0.5 + 0.3 + (h0 - 0.5) * 0.5;
  float worn = smoothstep(1.02 - uWear * 0.75, 1.12 - uWear * 0.75, wearN);
  lin = mix(lin, toLinear(uBole) * (0.35 + 0.65 * nl), worn);

  float a = smoothstep(0.42, 0.58, m0 + gnoise(p / 2.2) * 0.07);
  vec3 col = mix(ground, toSrgb(lin), a);
  // skewings: loose flecks of leaf caught beside the edge
  float fleck = step(0.992 - 0.05 * sat(m1 * 2.5), hash21(floor(px / max(1.0, uDpr)) + 3.0)) * (1.0 - a) * step(0.03, m1);
  col = mix(col, toSrgb(gold * (0.25 + ward * 1.5)), fleck);
  return vec4(col + deband(px), 1.0);
}`;

function drawSeal(c, { w, h }) {
  c.fillStyle = '#000'; c.fillRect(0, 0, w, h);
  const u = Math.min(w, h), cx = w / 2, cy = h / 2, R = u * 0.38;
  c.strokeStyle = c.fillStyle = '#fff';
  c.lineWidth = u * 0.014; c.beginPath(); c.arc(cx, cy, R, 0, 7); c.stroke();
  c.lineWidth = u * 0.004; c.beginPath(); c.arc(cx, cy, R * 0.925, 0, 7); c.stroke();
  c.beginPath(); c.arc(cx, cy, R * 0.70, 0, 7); c.stroke();
  // legend, set on the circle
  const txt = 'SEALED BY THE HAND · NOT TO BE REWRITTEN · ', fs = R * 0.118, rr = R * 0.812;
  c.font = `600 ${fs}px "Cinzel", "Libre Caslon Text", serif`; c.textAlign = 'center'; c.textBaseline = 'middle';
  const widths = [...txt].map((ch) => c.measureText(ch).width), total = widths.reduce((a, b) => a + b, 0);
  let a = -Math.PI / 2 - (widths[0] / total) * Math.PI;
  [...txt].forEach((ch, i) => {
    const da = (widths[i] / total) * Math.PI * 2; a += da / 2;
    c.save(); c.translate(cx + Math.cos(a) * rr, cy + Math.sin(a) * rr); c.rotate(a + Math.PI / 2); c.fillText(ch, 0, 0); c.restore();
    a += da / 2;
  });
  // the device: a solid disc, rays cut out of it, and the initial
  c.beginPath(); c.arc(cx, cy, R * 0.60, 0, 7); c.fill();
  c.strokeStyle = '#000'; c.lineWidth = R * 0.022;
  for (let i = 0; i < 24; i++) {
    const t = (i / 24) * Math.PI * 2, r0 = R * 0.34, r1 = R * (i % 2 ? 0.47 : 0.55);
    c.beginPath(); c.moveTo(cx + Math.cos(t) * r0, cy + Math.sin(t) * r0); c.lineTo(cx + Math.cos(t) * r1, cy + Math.sin(t) * r1); c.stroke();
  }
  c.fillStyle = '#000'; c.beginPath(); c.arc(cx, cy, R * 0.30, 0, 7); c.fill();
  c.fillStyle = '#fff'; c.font = `500 ${R * 0.46}px "Cinzel", serif`; c.fillText('A', cx, cy + R * 0.02);
}

export default {
  id: 'goldleaf',
  title: 'Gold leaf',
  group: 'Impressions',
  job: 'sealed by the human',
  note: 'Gold is the one material in Alexandria that only a person can lay. Leaf over red bole: squares laid edge over edge, crinkled, burnished along one direction so the highlight stretches across the strokes, rubbed through to the clay on the high spots. Slide toward shell gold and it becomes powder in gum — matt, every grain its own facet. It does nothing until the pointer moves; then the glint travels. Use it for the act of sealing: a passage confirmed, a discovery accepted, a memory declared not to be rewritten.',
  legible: 'A mark, not a ground: ≤ 2% of any reading surface. As a rule or initial beside text use field = 1, crinkle ≤ 0.4, wear ≤ 0.2. Frozen, it is a still warm metal; let it move only under the pointer.',
  pointer: true,
  params: {
    shell: { value: 0, min: 0, max: 1, step: 0.01, label: 'leaf ↔ shell gold' },
    burnish: { value: 0.7, min: 0, max: 1, step: 0.01 },
    crinkle: { value: 0.6, min: 0, max: 1.5, step: 0.01 },
    wear: { value: 0.35, min: 0, max: 1, step: 0.01, label: 'wear to the bole' },
    height: { value: 0.3, min: 0.08, max: 1, step: 0.01, label: 'lamp height' },
    field: { value: 0, min: 0, max: 1, step: 1, label: 'full field (no seal)' },
    gold: { type: 'color', value: '#E6B446' },
    bole: { type: 'color', value: '#8E2F2A' },
    ground: { type: 'color', value: '#17130F' },
  },
  presets: {
    safe: { field: 1, crinkle: 0.3, wear: 0.1, burnish: 0.8 },
    'shell gold': { shell: 1, burnish: 0, crinkle: 0.2, wear: 0.05 },
    'worn icon': { wear: 0.8, crinkle: 1.1, burnish: 0.3 },
    'on vellum': { ground: '#EBE2CC', wear: 0.2 },
  },
  textures: { uSeal: { type: 'canvas', draw: drawSeal } },
  fonts: ['600 20px "Cinzel"'],
  frag,
};
