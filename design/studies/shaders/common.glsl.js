// common.glsl.js — the shared GLSL ES 3.00 library injected ahead of every study.
// Everything here is written for this project. Known algorithms are credited inline.
export const COMMON = /* glsl */ `
#define PI 3.141592653589793
#define TAU 6.283185307179586

float sat(float x){ return clamp(x, 0.0, 1.0); }
vec2  sat(vec2 x){ return clamp(x, 0.0, 1.0); }
vec3  sat(vec3 x){ return clamp(x, 0.0, 1.0); }
vec4  sat(vec4 x){ return clamp(x, 0.0, 1.0); }
mat2  rot(float a){ float c = cos(a), s = sin(a); return mat2(c, s, -s, c); }
float sq(float x){ return x * x; }

// CSS-pixel position of a fragment, valid in the image pass and in every simulation pass.
vec2 cssOf(vec2 px){ return px / uTarget * uCss; }

// ── hashing. PCG output permutation: Jarzynski & Olano, "Hash Functions for GPU Rendering", JCGT 9(3), 2020.
// Integer hashes are identical on every GPU, so a seed reproduces the same material everywhere.
uint pcg(uint v){ uint s = v * 747796405u + 2891336453u; uint w = ((s >> ((s >> 28u) + 4u)) ^ s) * 277803737u; return (w >> 22u) ^ w; }
uint seedU(){ return uint(int(uSeed)) * 2654435761u; }
uint hashU(ivec2 p){ return pcg(uint(p.x) + pcg(uint(p.y) + seedU())); }
uint hashU(ivec3 p){ return pcg(uint(p.x) + pcg(uint(p.y) + pcg(uint(p.z) + seedU()))); }
float u2f(uint h){ return float(h >> 8) * (1.0 / 16777216.0); }
float hash11(float x){ return u2f(pcg(uint(int(floor(x))) + seedU())); }
float hash21(vec2 p){ return u2f(hashU(ivec2(floor(p)))); }
vec2  hash22(vec2 p){ uint h = hashU(ivec2(floor(p))); return vec2(u2f(h), u2f(pcg(h))); }
vec3  hash23(vec2 p){ uint h = hashU(ivec2(floor(p))); uint g = pcg(h); return vec3(u2f(h), u2f(g), u2f(pcg(g))); }
float hash31(vec3 p){ return u2f(hashU(ivec3(floor(p)))); }

// ── noise. Value noise and Perlin gradient noise with the quintic fade (Perlin, "Improving Noise", 2002).
float vnoise(vec2 p){
  vec2 i = floor(p), f = fract(p), u = f * f * f * (f * (f * 6.0 - 15.0) + 10.0);
  return mix(mix(hash21(i), hash21(i + vec2(1, 0)), u.x), mix(hash21(i + vec2(0, 1)), hash21(i + vec2(1, 1)), u.x), u.y);
}
vec2 grad2(vec2 i){ float a = hash21(i) * TAU; return vec2(cos(a), sin(a)); }
float gnoise(vec2 p){                       // ≈ [-1, 1]
  vec2 i = floor(p), f = fract(p), u = f * f * f * (f * (f * 6.0 - 15.0) + 10.0);
  float a = dot(grad2(i), f), b = dot(grad2(i + vec2(1, 0)), f - vec2(1, 0));
  float c = dot(grad2(i + vec2(0, 1)), f - vec2(0, 1)), d = dot(grad2(i + vec2(1, 1)), f - vec2(1, 1));
  return mix(mix(a, b, u.x), mix(c, d, u.x), u.y) * 1.4142;
}
vec3 grad3(vec3 i){ uint h = hashU(ivec3(i)); uint g = pcg(h); return normalize(vec3(u2f(h), u2f(g), u2f(pcg(g))) * 2.0 - 1.0 + 1e-4); }
float gnoise3(vec3 p){                      // ≈ [-1, 1]; use z for time so a field evolves without sliding
  vec3 i = floor(p), f = fract(p), u = f * f * f * (f * (f * 6.0 - 15.0) + 10.0);
  float n000 = dot(grad3(i), f),                    n100 = dot(grad3(i + vec3(1, 0, 0)), f - vec3(1, 0, 0));
  float n010 = dot(grad3(i + vec3(0, 1, 0)), f - vec3(0, 1, 0)), n110 = dot(grad3(i + vec3(1, 1, 0)), f - vec3(1, 1, 0));
  float n001 = dot(grad3(i + vec3(0, 0, 1)), f - vec3(0, 0, 1)), n101 = dot(grad3(i + vec3(1, 0, 1)), f - vec3(1, 0, 1));
  float n011 = dot(grad3(i + vec3(0, 1, 1)), f - vec3(0, 1, 1)), n111 = dot(grad3(i + vec3(1, 1, 1)), f - vec3(1, 1, 1));
  return mix(mix(mix(n000, n100, u.x), mix(n010, n110, u.x), u.y), mix(mix(n001, n101, u.x), mix(n011, n111, u.x), u.y), u.z) * 1.6;
}
float fbm(vec2 p, int oct){                 // ≈ [-1, 1]
  float s = 0.0, a = 0.5; mat2 m = mat2(0.8, 0.6, -0.6, 0.8);
  for (int i = 0; i < oct; i++) { s += a * gnoise(p); p = m * p * 2.03 + 17.31; a *= 0.5; }
  return s;
}
float fbm3(vec3 p, int oct){
  float s = 0.0, a = 0.5;
  for (int i = 0; i < oct; i++) { s += a * gnoise3(p); p = p * 2.03 + vec3(17.31, 5.7, 3.1); a *= 0.5; }
  return s;
}
// Cellular (Worley, 1996) distances over a jittered grid: x = F1, y = F2, z = id of the nearest cell.
vec3 worley(vec2 p){
  vec2 i = floor(p), f = fract(p); float f1 = 9.0, f2 = 9.0, id = 0.0;
  for (int y = -1; y <= 1; y++) for (int x = -1; x <= 1; x++) {
    vec2 g = vec2(float(x), float(y)); vec3 h = hash23(i + g);
    float d = length(g + h.xy - f);
    if (d < f1) { f2 = f1; f1 = d; id = h.z; } else if (d < f2) f2 = d;
  }
  return vec3(f1, f2, id);
}

// ── ordered-dither thresholds: exact Bayer matrices by bit interleaving (Bayer, 1973), in (0,1).
float bayer(ivec2 p, int n){
  int v = 0;
  for (int i = 0; i < n; i++) { v = (v << 2) | (((p.x ^ p.y) & 1) << 1) | (p.y & 1); p >>= 1; }
  return (float(v) + 0.5) / float(1 << (2 * n));
}
float bayer4(ivec2 p){ return bayer(p & 3, 2); }
float bayer8(ivec2 p){ return bayer(p & 7, 3); }

// ── colour. All uniforms and outputs are sRGB-encoded; convert when light has to add up.
vec3 toLinear(vec3 c){ return mix(c / 12.92, pow((c + 0.055) / 1.055, vec3(2.4)), step(0.04045, c)); }
vec3 toSrgb(vec3 c){ c = max(c, 0.0); return mix(c * 12.92, 1.055 * pow(c, vec3(1.0 / 2.4)) - 0.055, step(0.0031308, c)); }
float luma(vec3 lin){ return dot(lin, vec3(0.2126, 0.7152, 0.0722)); }
// Two-ink mapper in linear light: coverage 0 = paper, 1 = ink.
vec3 duotone(vec3 paper, vec3 ink, float k){ return toSrgb(mix(toLinear(paper), toLinear(ink), k)); }
// A transparent ink laid over a ground (multiply in linear light) — real overprint.
vec3 overprint(vec3 ground, vec3 ink, float k){ return toSrgb(toLinear(ground) * mix(vec3(1.0), toLinear(ink), k)); }
// ±½ LSB of triangular noise: add to smooth dark gradients so 8-bit output never bands.
vec3 deband(vec2 px){ float n = u2f(pcg(uint(px.x) + pcg(uint(px.y)))) + u2f(pcg(uint(px.x) * 3u + pcg(uint(px.y) + 77u))) - 1.0; return vec3(n / 255.0); }
float aastep(float edge, float x){ float w = fwidth(x) * 0.7 + 1e-6; return smoothstep(edge - w, edge + w, x); }
`;
