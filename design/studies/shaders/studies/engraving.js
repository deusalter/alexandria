// engraving.js — burin hatching. A luminance field (procedural, or any canvas) becomes swelling parallel lines that
// bend over the form, cross-hatch in the darks, and break into flicks and dots in the lights. A stipple mode too.
const frag = /* glsl */ `
// The demonstration subject, cut as an engraver would: every form has its own system of lines. A globe in
// latitude and longitude, an aureole of rings crossed by rays, a floor ruled in perspective. Returns
// (luminance, phase of the first system, phase of the second) — phases in lines, so 1.0 = one line pitch.
vec3 subject(vec2 q){
  float u = min(uCss.x, uCss.y), P = uPitch / u;
  vec2 c = (q - uCss * vec2(0.5, 0.5)) / u;
  float hz = 0.17, R = 0.25;
  vec2 g0 = vec2(0.0, -0.06), m = c - g0;
  float d = length(m);
  // sky: a glory of concentric rings round the globe, darkening outward; rays cross it in the dark
  vec3 e = vec3(mix(0.95, 0.3, smoothstep(R * 1.02, 1.05, d)), (d - R) / P, atan(m.y, m.x) / TAU * floor(TAU * 0.55 / P));
  // the floor, ruled in perspective toward the horizon; the globe's shadow lies on it
  if (c.y > hz) {
    float y = c.y - hz;
    float sh = smoothstep(0.24, 0.16, length((c - vec2(0.05, hz + 0.08)) * vec2(0.8, 3.4)));
    e = vec3(mix(0.88, 0.5, smoothstep(0.0, 0.32, y)) * (1.0 - 0.7 * sh), 2.0 * sqrt(y) / (P * 3.16), c.x / sqrt(y) * 0.09 / P);
  }
  if (d < R) {
    // the globe turns; its lines are its own parallels and meridians, so they wrap the form
    vec3 n = vec3(m / R, sqrt(max(1.0 - d * d / (R * R), 0.0)));
    float sp = uTime * 0.05 * uTurn;
    mat3 tilt = mat3(1.0, 0.0, 0.0, 0.0, cos(0.4), sin(0.4), 0.0, -sin(0.4), cos(0.4));
    vec3 b = tilt * n; b.xz = rot(sp) * b.xz;
    float lam = dot(n, normalize(vec3(-0.6, -0.55, 0.6)));
    float land = smoothstep(0.02, 0.12, fbm(b.xy * 1.6 + b.z * 1.3 + 4.0, 4) + 0.05 * b.y);
    float L = (0.06 + 0.94 * sat(lam * 0.95 + 0.08)) * mix(1.0, 0.62, land);
    L += 0.12 * pow(1.0 - n.z, 3.0) * step(lam, 0.05);                       // reflected light at the dark limb
    float lines = 0.55 * PI * R / P;                                          // parallels across the globe at ≈ pitch
    vec3 g = vec3(L, asin(clamp(b.y, -1.0, 1.0)) / PI * 2.0 * lines * 0.5, atan(b.x, b.z) / TAU * lines * 2.0);
    float a = smoothstep(R, R - 1.5 * P / 4.0, d);
    e = d < R - P * 0.3 ? g : mix(e, g, a);
  }
  return e;
}
// one system of engraved lines: width swells with the darkness; in the lights the burin lifts into flicks;
// where lines crowd below ≈ 2 px they resolve to their mean tone instead of aliasing
float cut(float ph, float w, float seed){
  float aa = fwidth(ph);
  float f = abs(fract(ph) - 0.5) * 2.0;
  float line = 1.0 - smoothstep(w - aa, w + aa, f);
  return mix(line, w, smoothstep(0.35, 0.6, aa)) * smoothstep(0.0, 0.06, w);
}
float dashes(float along, float id, float w){
  float k = abs(fract(along * 0.09 + hash11(id) * 7.0) - 0.5) * 2.0;
  return mix(1.0, smoothstep(0.15, 0.55, k), uFlick * (1.0 - smoothstep(0.1, 0.4, w)));
}
vec2 imageSrc(vec2 px){
  vec2 uv = px / uRes;
  float L = dot(texture(uImage, uv).rgb, vec3(0.2126, 0.7152, 0.0722));
  float H = dot(textureLod(uImage, uv, 4.5).rgb, vec3(0.2126, 0.7152, 0.0722));        // blurred tone stands in for relief
  return vec2(L, H);
}
vec4 shade(vec2 px){
  vec2 p = cssOf(px);
  float L, pa, pb;
  if (uSource > 0.5) {
    vec2 s = imageSrc(px);
    L = s.x;
    vec2 n = rot(radians(uAngle)) * vec2(0.0, 1.0);
    pa = dot(p, n) / uPitch + s.y * uFollow * 5.0;
    pb = dot(p, rot(1.02) * n) / uPitch + s.y * uFollow * 3.0;
  } else {
    vec3 e = subject(p); L = e.x; pa = e.y; pb = e.z;
  }
  float D = 1.0 - pow(sat(L), 1.0 / max(uGamma, 0.2));     // darkness wanted
  float ink;
  if (uMode > 0.5) {
    // stipple: one dot per jittered cell, its area the darkness — the crayon manner
    vec2 g = rot(radians(uAngle)) * p / uPitch; vec2 gi = floor(g), gf = fract(g); ink = 0.0;
    float aa = 0.9 / (uPitch * uDpr);
    for (int y = -1; y <= 1; y++) for (int x = -1; x <= 1; x++) {
      vec2 o = vec2(float(x), float(y)); vec3 h = hash23(gi + o);
      float rad = sqrt(D * uSwell / PI) * 1.02 * (0.8 + 0.4 * h.z);
      ink = max(ink, 1.0 - smoothstep(rad - aa, rad + aa, length(o + 0.5 + (h.xy - 0.5) * 0.8 - gf)));
    }
  } else {
    float w1 = sat(D * 1.15) * uSwell;
    // the first system carries the tone; flicks only where it is thin
    ink = cut(pa, w1 * dashes(pb * 3.0, floor(pa), w1), 0.0);
    float c1 = sat((D - 0.45) / 0.55) * uCross;
    ink = max(ink, cut(pb, c1 * 0.8 * uSwell, 3.0));
    // a third, diagonal entry in the deepest shadow
    float c2 = sat((D - 0.78) / 0.22) * sat(uCross * 2.0 - 1.0);
    ink = max(ink, cut(pa + pb, c2 * 0.7 * uSwell, 5.0));
  }
  vec3 paper = uPaper * (1.0 + gnoise(p * 0.7) * 0.012);
  return vec4(duotone(paper, uInk, sat(ink)), 1.0);
}`;

export default {
  id: 'engraving',
  title: 'Burin hatching',
  group: 'Impressions',
  job: 'plates · agent idealisation',
  note: 'An engraver’s tone: one ink, no greys. Parallel lines swell where the subject darkens, bend over its relief, take a second and third direction in the shadows, and break into flicks where the burin lifts in the light. Any luminance field will do — the built-in globe, or a canvas you pass in. Alexandria uses it for plates and frontispieces, and as the Kircher rule for the graph: depth is hatch density, nothing is blurred, nothing casts a shadow.',
  legible: 'A plate, never a ground. Beside text: pitch ≥ 4, swell ≤ 0.8; keep a 24 px gutter. At pitch < 3 on a 1× display the lines alias into grey — the shader fades them rather than moiré.',
  params: {
    mode: { type: 'select', value: 0, options: ['burin lines', 'stipple'] },
    pitch: { value: 5.5, min: 2.5, max: 14, step: 0.1, label: 'line pitch · css px' },
    swell: { value: 0.92, min: 0.2, max: 1.2, step: 0.01 },
    cross: { value: 1, min: 0, max: 1, step: 0.01, label: 'cross-hatching' },
    follow: { value: 1, min: 0, max: 2.5, step: 0.01, label: 'follow the relief (image)' },
    turn: { value: 1, min: 0, max: 4, step: 0.01, label: 'globe turns' },
    flick: { value: 0.8, min: 0, max: 1, step: 0.01, label: 'flicks in the lights' },
    angle: { value: 24, min: -90, max: 90, step: 1, label: 'angle° (image, stipple)' },
    gamma: { value: 1, min: 0.4, max: 2.2, step: 0.01 },
    source: { type: 'select', value: 0, options: ['procedural globe', 'canvas texture uImage'] },
    ink: { type: 'color', value: '#1F1B18' },
    paper: { type: 'color', value: '#EFE9DA' },
  },
  presets: {
    safe: { pitch: 6, swell: 0.7, cross: 0.5 },
    'banknote': { pitch: 3.6, follow: 2.2, cross: 0.6, flick: 0.2, ink: '#1F3D33' },
    stipple: { mode: 1, pitch: 4.4, swell: 1 },
    'from canvas': { source: 1, pitch: 4.6, follow: 1.4 },
    'night': { ink: '#D9D2BF', paper: '#121316', gamma: 0.8 },
  },
  textures: {
    uImage: {
      type: 'canvas', scale: 0.5,
      draw(c, { w, h }) {                    // placeholder: a soft still-life of tones. Pass your own with opts.textures.uImage
        const g = c.createLinearGradient(0, 0, 0, h); g.addColorStop(0, '#d8d8d8'); g.addColorStop(1, '#505050');
        c.fillStyle = g; c.fillRect(0, 0, w, h);
        const u = Math.min(w, h);
        c.filter = `blur(${u * 0.012}px)`;
        const ball = (x, y, r) => { const b = c.createRadialGradient(x - r * 0.4, y - r * 0.45, r * 0.05, x, y, r); b.addColorStop(0, '#fff'); b.addColorStop(0.6, '#8a8a8a'); b.addColorStop(1, '#111'); c.fillStyle = b; c.beginPath(); c.arc(x, y, r, 0, 7); c.fill(); };
        c.fillStyle = 'rgba(0,0,0,0.55)'; c.beginPath(); c.ellipse(w * 0.55, h * 0.78, u * 0.42, u * 0.06, 0, 0, 7); c.fill();
        ball(w * 0.42, h * 0.52, u * 0.26); ball(w * 0.66, h * 0.63, u * 0.14);
        c.filter = 'none';
        c.fillStyle = '#0c0c0c'; c.textAlign = 'center'; c.font = `italic ${u * 0.36}px "Instrument Serif", serif`;
        c.fillText('&', w * 0.8, h * 0.4);
      },
    },
  },
  fonts: ['italic 40px "Instrument Serif"'],
  frag,
};
