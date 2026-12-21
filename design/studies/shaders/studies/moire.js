// moire.js — two real gratings, one figure. Nothing here draws the interference: each field is a plain family of
// lines, band-limited so it cannot alias against the pixel grid, and the figure appears only where they overprint.
const frag = /* glsl */ `
// a ruled grating: ink where the triangle wave of the phase is under the stroke weight; fades to its mean
// coverage where the lines get finer than the pixels, so every beat you see is between the two fields
float grating(float ph){
  float w = fwidth(ph), f = abs(fract(ph) - 0.5) * 2.0, aa = w * 1.1;
  float g = 1.0 - smoothstep(uWeight - aa, uWeight + aa, f);
  return mix(g, uWeight, smoothstep(0.3, 0.62, w));
}
vec4 shade(vec2 px){
  vec2 p = cssOf(px); float u = min(uCss.x, uCss.y);
  float t = uTime * uDrift;
  vec2 cA = uCss * vec2(0.39, 0.5) + vec2(cos(t * 0.21), sin(t * 0.17)) * u * 0.02;
  vec2 cB = uPointerActive > 0.5 ? uPointer : uCss * vec2(0.61, 0.5) + vec2(cos(t * 0.13 + 2.0), sin(t * 0.19 + 1.0)) * u * 0.07;
  int fig = int(uFigure + 0.5);
  float pa = uPitch, pb = uPitch * uRatio, phA, phB;
  vec2 dA = rot(radians(8.0)) * vec2(1.0, 0.0), dB = rot(radians(8.0 + uAngle)) * vec2(1.0, 0.0);
  if (fig == 0)      { phA = length(p - cA) / pa;                  phB = length(p - cB) / pb; }                 // rings × rings
  else if (fig == 1) { phA = dot(p - cA, p - cA) / (pa * u * 0.5); phB = dot(p - cB, p - cB) / (pb * u * 0.5); }  // zone plates
  else if (fig == 2) { phA = dot(p - cA, dA) / pa;                 phB = length(p - cB) / pb; }                 // lines × rings
  else               { phA = dot(p - cA, dA) / pa;                 phB = dot(p - cB, dB) / pb; }                // lines × lines
  // each field keeps to its own territory; the figure exists only in the lens where they meet
  float R = u * uReach;
  float tA = smoothstep(R, R - 1.5, length(p - cA)), tB = smoothstep(R, R - 1.5, length(p - cB));
  float a = grating(phA) * tA, b = grating(phB) * tB;
  vec3 lin = toLinear(uPaper * (1.0 + gnoise(p * 0.8) * 0.012));
  // an optional analytic aid: tint the beat term cos 2π(φA − φB). Labelled as an aid; off by default.
  float beat = 0.5 + 0.5 * cos(TAU * (phA - phB));
  lin *= mix(vec3(1.0), toLinear(uSignal), uReveal * beat * tA * tB * 0.55);
  lin *= mix(vec3(1.0), toLinear(uInkA), a);
  lin *= mix(vec3(1.0), toLinear(uInkB), b);
  return vec4(toSrgb(lin), 1.0);
}`;

export default {
  id: 'moire',
  title: 'Interference',
  group: 'Screens',
  job: 'discovery · disagreement',
  note: 'A discovery in Alexandria is not a badge that lights up. It is what happens when two readings are laid over each other. Each field here is a plain grating — one idea, one agent’s screen — and the figure in the lens where they overlap is drawn by nobody: it is their beat. Closely matched pitches give broad, slow fringes (a deep agreement); a small rotation gives tight ones. Move the pointer to carry the second field across the first. The same overprint is the sign of two agents contesting a claim.',
  legible: 'Plate-sized only, never a ground: fine gratings at 40–60% coverage are the most fatiguing pattern there is. Keep weight ≤ 0.35 or reach ≤ 0.3, drift 0 beside text, and honour prefers-reduced-motion (the runtime freezes it).',
  pointer: true,
  autoPointer: false,          // only a real visitor carries the second field; with nobody there it drifts on its own
  params: {
    figure: { type: 'select', value: 0, options: ['rings × rings', 'zone plates', 'lines × rings', 'lines × lines'] },
    pitch: { value: 7, min: 4, max: 18, step: 0.1, label: 'pitch · css px' },
    ratio: { value: 1.06, min: 0.8, max: 1.25, step: 0.002, label: 'pitch ratio B/A' },
    angle: { value: 4, min: -20, max: 20, step: 0.1, label: 'angle between°' },
    weight: { value: 0.38, min: 0.1, max: 0.6, step: 0.01, label: 'stroke weight' },
    reach: { value: 0.44, min: 0.15, max: 1.2, step: 0.01, label: 'reach of each field' },
    reveal: { value: 0, min: 0, max: 1, step: 0.01, label: 'tint the beat (aid)' },
    drift: { value: 1, min: 0, max: 3, step: 0.01 },
    inkA: { type: 'color', value: '#1A2BD9' },
    inkB: { type: 'color', value: '#D4372C' },
    signal: { type: 'color', value: '#E3B92A' },
    paper: { type: 'color', value: '#F4F1E8' },
  },
  presets: {
    safe: { weight: 0.22, reach: 0.3, drift: 0 },
    'zone plates': { figure: 1, pitch: 9, ratio: 1 },
    'two screens disagree': { figure: 3, pitch: 5, ratio: 1.04, angle: 5, reach: 0.5 },
    'night': { inkA: '#6FD0C5', inkB: '#E4572E', paper: '#101314', weight: 0.3 },
  },
  frag,
};
