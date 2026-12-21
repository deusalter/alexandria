// vellum.js — calfskin: follicle rows on the hair side, veins, cockle, horn-like translucent patches.
// Static (no time term). Dimensions in CSS px.
const frag = /* glsl */ `
// nearest follicle on a jittered lattice laid along the hair's grain; returns distance in cells and a presence hash
vec2 follicle(vec2 q){
  vec2 i = floor(q), f = fract(q); float best = 9.0, id = 0.0;
  for (int y = -1; y <= 1; y++) for (int x = -1; x <= 1; x++) {
    vec2 g = vec2(float(x), float(y)); vec3 h = hash23(i + g);
    float d = length(g + 0.5 + (h.xy - 0.5) * 0.7 - f);
    if (d < best) { best = d; id = h.z; }
  }
  return vec2(best, id);
}
vec4 shade(vec2 px){
  vec2 pc = cssOf(px), p = pc + vec2(uSeed * 31.0, uSeed * 17.0);
  float dark = 1.0 - smoothstep(0.08, 0.35, luma(toLinear(uTone)));      // dyed (night) vellum flips the marks
  float gain = mix(1.0, 2.6, dark);

  // cockle: the skin never lies flat; broad swells catch a light from the left
  float c0 = fbm(p / 230.0, 3), c1 = fbm((p - vec2(9.0, 5.0)) / 230.0, 3);
  float cockle = (c0 - c1) * 2.2 * uCockle;
  // horny, greasy patches: greyer and more translucent
  float patch_ = smoothstep(0.1, 0.7, fbm(p / 150.0 + 9.0, 4) * 0.5 + 0.5 + c0 * 0.3);
  // the hair side is yellower and carries follicles; it grades across the sheet from the spine
  float spine = (pc.x - uCss.x * 0.62 - gnoise(vec2(pc.y / 520.0, 3.0)) * 70.0) / max(uCss.x, 1.0);
  float hair = sat(uSide * (0.75 + 0.5 * fbm(p / 300.0 + 2.0, 3)) + exp(-sq(spine / 0.16)) * 0.25 * uSide);

  // follicles in loose curving rows, in clusters; denser near the spine
  float ang = fbm(p / 460.0 + 4.0, 2) * 1.2 + 0.35;
  vec2 fo = follicle(rot(ang) * p / vec2(3.6, 2.7));
  float dens = smoothstep(-0.25, 0.45, fbm(p / 120.0 + 20.0, 3)) * (0.45 + 0.55 * exp(-sq(spine / 0.3)));
  float dot_ = smoothstep(0.34, 0.10, fo.x) * step(fo.y, dens * 0.8);
  float ring = smoothstep(0.52, 0.36, fo.x) * (1.0 - dot_) * step(fo.y, dens * 0.8);

  // veins: faint branching vessels, thin and discontinuous
  vec2 wp = p + vec2(fbm(p / 90.0, 3), fbm(p / 90.0 + 7.0, 3)) * 26.0;
  float v1 = abs(gnoise(wp / 190.0 + 1.0)), v2 = abs(gnoise(wp / 74.0 + 11.0));
  float veinMask = smoothstep(0.35, 0.7, vnoise(p / 310.0 + 5.0));
  float vein = (smoothstep(0.030, 0.0, v1) + smoothstep(0.022, 0.0, v2) * 0.55 * smoothstep(0.02, 0.2, v1)) * veinMask;

  // the lunellum's scrape: long shallow arcs from the parchment-maker's knife
  float arc = sin(length(pc - vec2(uCss.x * 1.6, -uCss.y * 0.8)) / 5.5 + fbm(p / 60.0, 2) * 2.0) * smoothstep(0.2, 0.8, vnoise(p / 200.0 + 30.0));

  // pores and fine grain
  float grain = gnoise(p * 0.9) * 0.6 + gnoise(p * 2.3 + 3.0) * 0.4;

  float m = cockle * 0.05 + grain * 0.010 * (0.5 + uFollicle) + arc * 0.004 * uCockle;
  m -= dot_ * 0.085 * uFollicle * hair;
  m += ring * 0.018 * uFollicle * hair;
  m -= vein * 0.05 * uVeins;
  m += (u2f(pcg(uint(px.x) + pcg(uint(px.y) + 5u))) - 0.5) * 0.008;
  m *= gain;

  vec3 col = uTone;
  col *= mix(vec3(1.0), vec3(0.985, 0.955, 0.88), hair * (1.0 - dark));                 // hair side: warmer, a little darker
  col *= mix(vec3(1.0), vec3(0.955, 0.965, 0.955), patch_ * 0.6 * (1.0 - dark));        // horn patches: cool and grey
  col *= mix(vec3(1.0), vec3(0.96, 0.80, 0.74), vein * uVeins * 0.25 * (1.0 - dark));   // a trace of blood in the vessels
  col = col * (1.0 + m) + m * 0.03 * dark;
  // edges: darker, yellower, a little shiny where the skin was stretched on the frame
  float e = min(min(pc.x, pc.y), min(uCss.x - pc.x, uCss.y - pc.y));
  float edge = exp(-e / (70.0 + 50.0 * fbm(p / 160.0 + 8.0, 2))) * uEdge;
  col *= mix(vec3(1.0), vec3(0.90, 0.82, 0.66), edge * (1.0 - dark * 0.6));
  return vec4(col, 1.0);
}`;

export default {
  id: 'vellum',
  title: 'Vellum',
  group: 'Grounds',
  job: 'human memory · the sacred ground',
  note: 'Calfskin, not paper: follicles run in curving rows on the hair side and vanish on the flesh side, veins ghost through, the sheet cockles, and horny patches go grey and translucent. Vellum is the most durable writing surface Europe had, which is why it is the ground of Human Memory — the one store no machine rewrites. Dye the tone dark and the same skin becomes the night page of a Black Hours, waiting for silver ink.',
  legible: 'The “behind text” preset (follicle 0.35, veins 0.15, cockle 0.3, edge 0) keeps the 1st-percentile pixel within 5% of flat contrast. Keep veins under 0.3 inside the measure; follicle dots are 1–2 px and read as tooth.',
  demo: { type: 'reading', passage: 'memory' },
  params: {
    side: { value: 0.7, min: 0, max: 1, step: 0.01, label: 'flesh ↔ hair side' },
    follicle: { value: 0.7, min: 0, max: 1.5, step: 0.01 },
    veins: { value: 0.45, min: 0, max: 1.5, step: 0.01 },
    cockle: { value: 0.6, min: 0, max: 1.5, step: 0.01 },
    edge: { value: 0.4, min: 0, max: 1, step: 0.01, label: 'edge toning' },
    tone: { type: 'color', value: '#EBE2CC' },
  },
  presets: {
    safe: { side: 0.5, follicle: 0.35, veins: 0.15, cockle: 0.3, edge: 0 },
    'flesh side': { side: 0.05, follicle: 0.3, veins: 0.7, cockle: 0.5, tone: '#F0EADB' },
    'black hours': { tone: '#17130F', side: 0.8, follicle: 0.8, veins: 0.5, cockle: 0.8, edge: 0.2 },
    'blue qur’an': { tone: '#0E1524', side: 0.6, follicle: 0.6, veins: 0.3, cockle: 0.7, edge: 0.1 },
  },
  thumb: { follicle: 1.2, veins: 0.9, cockle: 1.0, edge: 0.7 },
  frag,
};
