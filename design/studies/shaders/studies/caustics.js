// caustics.js — light on a sea floor. The surface is a sum of travelling waves with a known Hessian; the floor
// brightness is the ray density under refraction, I = 1 / |det(I + k·∇∇h)| — bright where the rays converge.
// Analytic, so the whole material is a dozen sines per pixel.
const frag = /* glsl */ `
// second derivatives of the wave field (hxx, hyy, hxy); 11 waves, directions by the golden angle,
// each moving at the deep-water phase speed ω = √(g·k)
vec3 hessian(vec2 q, float t){
  vec3 H = vec3(0.0);
  float a = 0.6, k = 1.0;
  for (int i = 0; i < 11; i++) {
    float fi = float(i), th = fi * 2.39996 + hash11(fi + 3.0) * 0.6;
    vec2 d = vec2(cos(th), sin(th)) * k;
    float s = sin(dot(d, q) + t * sqrt(k) * 1.6 + fi * 1.7) * a;
    H -= s * vec3(d.x * d.x, d.y * d.y, d.x * d.y);
    a *= 0.80; k *= 1.21;
  }
  return H;
}
float focus(vec3 H, float k, float soft){
  float det = (1.0 + k * H.x) * (1.0 + k * H.y) - k * k * H.z * H.z;
  return 1.0 / (abs(det) + soft);
}
vec4 shade(vec2 px){
  vec2 p = cssOf(px); float u = min(uCss.x, uCss.y);
  vec2 c = (p - 0.5 * uCss) / u;
  float t = uTime * uSpeed;
  // a slow, large swell bends the whole pattern so it never looks like a lattice
  vec2 q = c * (9.0 / uScale);
  q += vec2(gnoise(c * 1.3 + vec2(t * 0.03, 0.0)), gnoise(c * 1.3 + vec2(7.0, t * 0.025))) * 0.9;
  float soft = mix(0.015, 0.6, uDepth * uDepth);
  vec3 H = hessian(q, t);
  // dispersion: red, green and blue refract by slightly different amounts
  vec3 I = vec3(focus(H, 0.55, soft), focus(H, 0.585, soft), focus(H, 0.62, soft));
  // a second, deeper, slower sheet under the first
  vec3 H2 = hessian(q * 0.57 + 11.0, t * 0.7 + 30.0);
  float I2 = focus(H2, 0.6, soft * 2.0 + 0.2);
  I = I * 0.85 + I2 * 0.12;
  I = pow(I * 0.5, vec3(2.3));                                 // keep the floor dark, let the folds carry the light
  I = I / (1.0 + I * 0.25);                                     // soft shoulder: no clipped whites

  // restraint: a calm pool where the content sits, and a general ceiling
  float calm = 1.0 - uCalm * smoothstep(0.75, 0.15, length(c * vec2(0.9, 1.15)));
  float fall = mix(1.0, smoothstep(1.2, 0.0, c.y + 0.5 + 0.2 * gnoise(c * 2.0)), 0.5);   // light fades with depth
  vec3 deep = toLinear(uDeep), lite = toLinear(uLight);
  vec3 lin = deep * (0.55 + 0.45 * fall) + lite * I * uIntensity * 0.42 * calm * (0.4 + 0.6 * fall);
  // marine snow: a few slow motes, out of focus
  vec2 sp = p / 46.0 + vec2(t * 0.02, -t * 0.035); vec3 hh = hash23(floor(sp));
  float mote = smoothstep(0.09, 0.0, length(fract(sp) - 0.15 - 0.7 * hh.xy)) * step(0.82, hh.z);
  lin += lite * mote * 0.05 * uIntensity * calm;
  return vec4(toSrgb(lin) + deband(px), 1.0);
}`;

export default {
  id: 'caustics',
  title: 'Deep water',
  group: 'Grounds',
  job: 'graph ground · ambient mode',
  note: 'A subordinate ground for the knowledge graph in its sea state: light folded by a moving surface on to the floor. It is physically derived — the brightness is the density of refracted rays under a sum of waves — so it has the long, connected filaments of the real thing and none of the plaid of the usual trick. The honesty rule is built in: caustics are never dot-shaped and never straight, so nothing here can be taken for a node or an edge. Calm clears a pool in the middle for whatever is being read.',
  legible: 'Under graph labels: intensity ≤ 0.45, depth ≥ 0.5, calm ≥ 0.6, speed ≤ 0.5. Measured: labels #D8D2C2 at 13 px keep ≥ 9:1 in the calm pool with these settings. Never under running text.',
  demo: { type: 'reading', passage: 'circles', inkNight: '#D8D2C2', preset: 'safe' },
  params: {
    intensity: { value: 0.75, min: 0, max: 1.6, step: 0.01 },
    scale: { value: 1, min: 0.4, max: 2.5, step: 0.01 },
    depth: { value: 0.3, min: 0, max: 1, step: 0.01, label: 'depth (softness)' },
    speed: { value: 0.6, min: 0, max: 2, step: 0.01 },
    calm: { value: 0.55, min: 0, max: 1, step: 0.01, label: 'calm pool at centre' },
    deep: { type: 'color', value: '#07202B' },
    light: { type: 'color', value: '#8FE3D0' },
  },
  presets: {
    safe: { intensity: 0.4, depth: 0.6, calm: 0.85, speed: 0.35 },
    'night chart': { deep: '#0B1A24', light: '#5FA8C8', intensity: 0.6, depth: 0.45 },
    shallows: { deep: '#1C5A5E', light: '#F2F5D0', intensity: 1.1, depth: 0.1, scale: 0.7, calm: 0.2 },
  },
  thumb: { calm: 0, scale: 1.7 },
  still: 14,
  frag,
};
