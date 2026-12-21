// nebula.js — a night ground: a faint galactic band, gas and dust by domain-warped noise, and stars in three
// magnitudes. Built to sit *behind* a star-chart graph, so every dial is a restraint.
const frag = /* glsl */ `
// one layer of stars: at most one per cell, kept clear of the cell walls so no neighbour search is needed
vec3 stars(vec2 p, float cell, float prob, float size, float tw){
  vec2 g = p / cell, i = floor(g); vec3 h = hash23(i); vec3 k = hash23(i + 91.7);
  if (h.z > prob) return vec3(0.0);
  float mag = pow(k.x, 5.0);                                      // many faint, few bright
  float r = size * (0.55 + 1.2 * mag);
  float d = length((fract(g) - (0.2 + 0.6 * h.xy)) * cell);
  float core = exp(-d * d / (r * r * 0.5));
  float twinkle = 1.0 + tw * 0.35 * sin(uTime * (0.6 + 2.0 * k.z) + k.y * 40.0);
  vec3 tint = mix(vec3(1.0, 0.82, 0.62), vec3(0.72, 0.84, 1.0), k.y);        // 3000 K … 10000 K
  return tint * core * (0.25 + 0.75 * mag) * twinkle;
}
vec4 shade(vec2 px){
  vec2 p = cssOf(px); float u = min(uCss.x, uCss.y);
  vec2 c = (p - 0.5 * uCss) / u;
  float t = uTime * uDrift * 0.012;
  vec2 q = rot(-0.48) * c;
  float band = exp(-sq((q.y + 0.08 * gnoise(vec2(q.x * 1.4, 2.0))) / 0.24));

  vec2 w = c * 1.5 + vec2(t, t * 0.4) + 5.0;
  vec2 warp = vec2(fbm(w * 1.3 + 3.0, 4), fbm(w * 1.3 + 11.0, 4));
  float gas = fbm(w * 1.9 + warp * 1.2, 5) * 0.5 + 0.5;
  float dust = fbm(w * 3.3 - warp * 0.9 + 20.0, 5) * 0.5 + 0.5;
  float dens = smoothstep(0.42, 1.0, gas * (0.5 + 0.8 * band));
  float lane = smoothstep(0.52, 0.8, dust) * (0.3 + 0.7 * band);
  float hue = smoothstep(0.3, 0.7, fbm(w * 0.9 + 40.0, 3) * 0.5 + 0.5);

  vec3 lin = toLinear(uGround) * (1.0 + 0.6 * band * uNebula);
  lin += mix(toLinear(uGasA), toLinear(uGasB), hue) * dens * dens * uNebula * 0.55;
  lin += toLinear(uGasB) * pow(gas, 3.0) * band * uNebula * 0.06;                 // unresolved starlight in the band
  lin *= 1.0 - lane * 0.7 * sat(uNebula * 1.5);

  float crowd = 0.35 + 0.65 * band;
  vec3 s = stars(p, 7.0, 0.16 * uStars * crowd, 0.55, uTwinkle) * 0.5
         + stars(p + 31.0, 19.0, 0.34 * uStars * crowd, 0.8, uTwinkle)
         + stars(p + 77.0, 67.0, 0.5 * uStars, 1.25, uTwinkle) * 1.5;
  lin += s * (1.0 - lane * 0.6) * 0.9;

  // restraint: the middle of the field is kept dark for the chart
  float calm = 1.0 - uCalm * smoothstep(0.8, 0.2, length(c * vec2(0.85, 1.1)));
  lin = mix(toLinear(uGround), lin, calm);
  return vec4(toSrgb(lin) + deband(px), 1.0);
}`;

export default {
  id: 'nebula',
  title: 'Night ground',
  group: 'Grounds',
  job: 'graph ground · the dark page',
  note: 'The dark field behind a star-plate graph. A faint band, gas in two dusty hues, dark lanes, and three magnitudes of star. It is deliberately not the purple-blue of every “AI” backdrop: the gas is ochre and oxidised teal on blue-black, closer to a toned photographic plate. Honesty rule: these stars are decoration, so they are never brighter than a real node’s dimmest state, never labelled, and they twinkle only if you ask. Real nodes should be drawn solid and larger than the 1.25 px ceiling used here.',
  legible: 'Under labels and marginalia: nebula ≤ 0.5, stars ≤ 0.6, twinkle 0, calm ≥ 0.6. Silver text #C9CED6 on the ground measures ≥ 11:1 in the calm field; the brightest decorative star is a 2–3 px event.',
  demo: { type: 'reading', passage: 'whiteness', inkNight: '#C9CED6' },
  params: {
    nebula: { value: 0.8, min: 0, max: 1.6, step: 0.01, label: 'gas & dust' },
    stars: { value: 0.8, min: 0, max: 1.6, step: 0.01 },
    twinkle: { value: 0.3, min: 0, max: 1, step: 0.01 },
    drift: { value: 1, min: 0, max: 4, step: 0.01 },
    calm: { value: 0.7, min: 0, max: 1, step: 0.01, label: 'calm field at centre' },
    ground: { type: 'color', value: '#090C14' },
    gasA: { type: 'color', value: '#B7773A' },
    gasB: { type: 'color', value: '#2F7F86' },
  },
  presets: {
    safe: { nebula: 0.4, stars: 0.5, twinkle: 0, calm: 0.9, drift: 0 },
    'indigo vellum': { ground: '#0E1524', gasA: '#C8A24A', gasB: '#3A4E8C', nebula: 0.6 },
    'stars only': { nebula: 0, stars: 1.2, calm: 0 },
  },
  thumb: { calm: 0, nebula: 1.1 },
  still: 0,
  frag,
};
