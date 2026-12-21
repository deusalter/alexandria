// chart.js — an engraved chart from a height field: isobaths with index lines, water-lining along the coast,
// shoal stipple, and Lehmann-style hachures on the land (stroke weight = steepness). One ink and two washes.
const frag = /* glsl */ `
float Hgt(vec2 q){ float s = 320.0 * uScale; return fbm(q / s, 5) * 0.85 + gnoise(q / (s * 3.1) + 3.0) * 0.35 - 0.10; }
// lines at the integers of v, about 'width' device pixels wide; they fade out before they can alias
float contour(float v, float fw, float width){
  float d = abs(fract(v - 0.5) - 0.5);
  return (1.0 - smoothstep(width * fw * 0.5, width * fw * 0.5 + fw, d)) * (1.0 - smoothstep(0.3, 0.55, fw));
}
vec4 shade(vec2 px){
  vec2 p = cssOf(px);
  vec2 q = p + vec2(uTime * uDrift * 5.0, uTime * uDrift * 1.6);
  float h = Hgt(q), e = 2.0;
  vec2 g = vec2(Hgt(q + vec2(e, 0.0)) - Hgt(q - vec2(e, 0.0)), Hgt(q + vec2(0.0, e)) - Hgt(q - vec2(0.0, e))) / (2.0 * e);
  float gl = max(length(g), 1e-6), slope = gl * 320.0 * uScale;
  float sea = step(h, 0.0), iv = uInterval;
  float shore = abs(h) / gl;                                   // ≈ distance to the coast, css px

  // ── sea
  float c = -h / iv, c5 = c / 5.0, wl = pow(max(shore, 0.0) / 3.4, 0.72);
  float isob = max(contour(c, fwidth(c), 1.0) * 0.6, contour(c5, fwidth(c5), 1.7));
  float lining = contour(wl, fwidth(wl), 1.0) * smoothstep(8.5, 3.5, wl) * uWaterline * 0.85;
  float shoal = smoothstep(uShoal * 0.13, 0.0, -h) * sea;
  vec2 sg = q / 5.2; vec3 sh = hash23(floor(sg));
  float stip = smoothstep(0.26, 0.14, length(fract(sg) - 0.25 - 0.5 * sh.xy)) * step(sh.z, shoal * 0.7);
  float seaInk = max(max(isob, lining), stip);

  // ── land: hachures run downhill in rows between form lines; four stroke directions cross-fade with the aspect
  float rows = h / (iv * 1.7), bf = fract(rows), row = floor(rows);
  float a = atan(g.y, g.x), acc = 0.0;
  float wd = sat(slope * 0.5) * 0.78;
  for (int k = 0; k < 4; k++) {
    float th = float(k) * PI * 0.25;
    float dA = abs(mod(a - th + PI * 0.5, PI) - PI * 0.5);
    vec2 across = vec2(-sin(th), cos(th));
    float s = abs(fract(dot(q, across) / 3.7 + hash11(row * 4.0 + float(k))) - 0.5) * 2.0;
    acc += max(0.0, 1.0 - dA / (PI * 0.25)) * (1.0 - smoothstep(wd - 0.28, wd + 0.04, s));
  }
  float rowMask = smoothstep(0.05, 0.16, bf) * smoothstep(0.99, 0.80, bf);
  float landInk = sat(acc * 1.15) * rowMask * uHachure * smoothstep(0.06, 0.3, slope);

  float coast = 1.0 - smoothstep(0.7, 1.7, shore);
  // graticule, with a tick every fifth of a cell
  vec2 gq = q / 260.0;
  float grat = max(contour(gq.x, fwidth(gq.x), 1.0), contour(gq.y, fwidth(gq.y), 1.0)) * 0.3;

  float ink = max(max(mix(landInk, seaInk, sea), coast), grat);
  vec3 lin = toLinear(uPaper * (1.0 + gnoise(p * 0.8) * 0.014 + fbm(p / 170.0, 3) * 0.014));
  lin *= mix(vec3(1.0), toLinear(uShoalTint), (0.16 + 0.5 * shoal) * sea * 0.55);      // the sea takes a thin wash
  lin *= mix(vec3(1.0), toLinear(uLand), (1.0 - sea) * 0.42);
  lin = mix(lin, toLinear(uInk), sat(ink) * 0.94);
  return vec4(toSrgb(lin), 1.0);
}`;

export default {
  id: 'chart',
  title: 'Chart ocean',
  group: 'Grounds',
  job: 'graph ground · library as coastline',
  note: 'A height field drawn the way a hydrographer would: depth contours with a heavier index line every fifth, water-lining that hugs the coast and thins away from it, stipple on the shoals, and hachures on the land whose stroke weight is the steepness of the slope. It gives the knowledge graph a chart to sit on — clusters as islands, the unread as open water — and every mark is a measurement of the field underneath: nothing is drawn that the heights do not say.',
  legible: 'Under graph labels: hachure ≤ 0.5, waterline ≤ 0.4, drift 0 and put labels on the sea, where coverage is under 6%. Body ink on the sea wash measures ≈ 11:1. Not a ground for running text.',
  params: {
    scale: { value: 1, min: 0.4, max: 2.5, step: 0.01, label: 'map scale' },
    interval: { value: 0.07, min: 0.03, max: 0.2, step: 0.001, label: 'contour interval' },
    hachure: { value: 0.9, min: 0, max: 1, step: 0.01, label: 'hachures' },
    waterline: { value: 0.8, min: 0, max: 1, step: 0.01, label: 'water-lining' },
    shoal: { value: 0.6, min: 0, max: 1.5, step: 0.01, label: 'shoal stipple' },
    drift: { value: 0.5, min: 0, max: 3, step: 0.01 },
    ink: { type: 'color', value: '#1F2D3A' },
    paper: { type: 'color', value: '#E8E2CF' },
    shoalTint: { type: 'color', value: '#3E7C8A' },
    land: { type: 'color', value: '#D8C27A' },
  },
  presets: {
    safe: { hachure: 0.4, waterline: 0.3, shoal: 0.3, drift: 0 },
    'night chart': { ink: '#9DB4C0', paper: '#0B1A24', shoalTint: '#FFFFFF', land: '#FFFFFF' },
    'bare soundings': { hachure: 0, waterline: 0, shoal: 0 },
  },
  seed: 4,
  frag,
};
