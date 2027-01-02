/* Draws the Atlas: the lands as one soft ground under everything, the ways between notes, and the notes. Where a note is comes from
   one small picture (`places`), so that moving five thousand of them is one upload and nothing else. */
const V = `#version 300 es
precision highp float; precision highp int;
uniform sampler2D uPlaces, uMarks; uniform vec4 uCam; uniform vec2 uSize; uniform float uDpr;
vec2 at(int i) { return texelFetch(uPlaces, ivec2(i & 127, i >> 7), 0).xy; }
vec4 mark(int i) { return texelFetch(uMarks, ivec2(i & 127, i >> 7), 0); }
vec2 seenAt(vec2 w) { return (w - uCam.xy) * uCam.z + uSize * .5; }
vec4 clip(vec2 px) { return vec4(px.x / uSize.x * 2. - 1., 1. - px.y / uSize.y * 2., 0., 1.); }
`;
const SPLAT_V = V + `
layout(location=0) in vec2 q; layout(location=1) in vec4 a; layout(location=2) in vec3 tint; layout(location=3) in vec3 top;
out vec2 p; out vec3 col; out float w; uniform float uWide, uLeast, uTop;
void main() {
  vec4 m = mark(gl_InstanceID);
  if (m.g < .01) { gl_Position = vec4(2.); return; }
  vec2 c = seenAt(at(gl_InstanceID));
  float r = max(uWide * uCam.z, uLeast);
  if (c.x + r < 0. || c.x - r > uSize.x || c.y + r < 0. || c.y - r > uSize.y) { gl_Position = vec4(2.); return; }
  p = q; col = mix(tint, top, uTop); w = m.g * (1. + min(a.x, 14.) * .035);
  gl_Position = clip(c + q * r);
}`;
const SPLAT_F = `#version 300 es
precision highp float; in vec2 p; in vec3 col; in float w; out vec4 o;
void main() { float d = 1. - dot(p, p); if (d <= 0.) discard; d = d * d * w; o = vec4(col * d, d); }`;
const FULL_V = `#version 300 es
precision highp float; layout(location=0) in vec2 q; out vec2 uv; void main() { uv = q * .5 + .5; gl_Position = vec4(q, 0., 1.); }`;
const LAND_HEAD = `#version 300 es
precision highp float; in vec2 uv; out vec4 o;
uniform sampler2D uField, uBroad; uniform vec2 uGrid, uGrid2, uSize; uniform vec4 uCam; uniform vec3 uGround, uInk; uniform float uLand, uNight, uDim, uDpr;
vec4 smooth4(sampler2D uField, vec2 uGrid, vec2 c) { // four soft looks for one, so that a coast drawn small is still a fine line
  vec2 g = c * uGrid - .5, i = floor(g), f = g - i, b0 = (1. - f) * (1. - f) * (1. - f) / 6., b1 = (4. - 6. * f * f + 3. * f * f * f) / 6., b2 = (1. + 3. * f + 3. * f * f - 3. * f * f * f) / 6., b3 = f * f * f / 6.;
  vec2 s0 = b0 + b1, s1 = b2 + b3, t0 = (i + .5 + b1 / s0 - 1.) / uGrid, t1 = (i + .5 + b3 / s1 + 1.) / uGrid;
  return (texture(uField, vec2(t0.x, t0.y)) * s0.x + texture(uField, vec2(t1.x, t0.y)) * s1.x) * s0.y + (texture(uField, vec2(t0.x, t1.y)) * s0.x + texture(uField, vec2(t1.x, t1.y)) * s1.x) * s1.y; }
float line(float h, float at, float px) { float w = max(fwidth(h), 1e-4); return 1. - smoothstep(px - .7, px + .7, abs(h - at) / w); }
/* How high the land is: 0 at the coast, below it the water. A whole land is one broad low country, and where notes lie close it rises. */
float heightFrom(float fa, float ga) { float b = log2(max(ga, 1e-4) / 2.6), n = log2(max(fa, 1e-4) / .52); return b < 0. ? b : min(b, 1.) * .55 + max(n, 0.) * .85; }
`;
const LAND_BODY = {
  1: `// a printer's screen: the higher, the larger the dot
    float pitch = 5.; mat2 r = mat2(.966, -.259, .259, .966); vec2 g = r * home / pitch, cell = fract(g) - .5;
    float cover = land * (.10 + .30 * high), rad = sqrt(cover / 3.1416);
    float dot_ = 1. - smoothstep(rad - .11, rad + .11, length(cell));
    c = mix(c, col, dot_ * s * land); c = mix(c, col, .07 * land * s); c = mix(c, col, line(h, 0., .7) * .75 * s * (1. - uDim * .4));`,
  2: `// sheets, each cut a little smaller and laid on the last, with the light from above left
    vec3 sheet = c;
    float hs = height(uv + vec2(-3.5, 4.5) / uSize);
    for (int k = 0; k < 4; k++) { float at = float(k) * .95, on = smoothstep(at - .02, at + .05, h), shade = smoothstep(at - .25, at + .55, hs) * (1. - on);
      sheet *= 1. - shade * (uNight > .5 ? .34 : .17) * s * 1.5; vec3 paper = mix(uGround, col, (.13 + .13 * float(k)) * s * 1.6); paper = mix(paper, vec3(1.), uNight > .5 ? .015 * float(k) : .03);
      sheet = mix(sheet, paper, on); sheet += line(h, at + .06, .5) * (uNight > .5 ? .05 : .09) * s; }
    c = sheet;`,
  3: `// engraved: level lines that climb where the land does
    float pitch = 5.2, y = (home.y + min(max(h, 0.), 1.2) * 2.5 + max(h - 1.2, 0.) * 6.) / pitch, fy = abs(fract(y) - .5) * 2., thick = land * (.13 + .26 * high);
    float cut = 1. - smoothstep(thick - .2, thick + .2, 1. - fy); cut *= smoothstep(.0, .3, h);
    c = mix(c, col, .07 * land * s); c = mix(c, col, cut * s * .72);
    c = mix(c, mix(col, uInk, .25), line(h, 0., .8) * .8 * s); c = mix(c, col, (line(h, -.62, .4) * .34 + line(h, -1.35, .4) * .2) * s);`,
  4: `// light: no edge, only where it is brighter
    float g = smoothstep(-2.4, 4.2, h); g *= g; vec3 lit = uNight > .5 ? c + col * g * .34 * s * 1.7 : mix(c, col, g * .42 * s * 1.7);
    c = lit; c = mix(c, col, (line(h, 0., .45) * .22 + line(h, 1.3, .4) * .12 + line(h, 2.4, .4) * .10) * s * 1.6);`,
  5: `// cloth: warp over weft
    vec2 g = home / 4., i = floor(g), t = abs(fract(g) - .5) * 2.; float over = mod(i.x + i.y, 2.);
    float thread = over > .5 ? 1. - t.x * t.x * .75 : 1. - t.y * t.y * .75; float body = land * (.16 + .30 * high);
    c = mix(c, mix(col, uGround, over > .5 ? .0 : .28), thread * body * s * 1.6);
    float stitch = step(.42, fract((home.x + home.y) / 9.)); c = mix(c, col, line(h, .12, .9) * stitch * .9 * s);`,
  6: `// stone, grained by hand
    vec2 g = home / 2.6, i = floor(g); float n = hash(mod(i, 517.)), cover = land * (.10 + .34 * high);
    float dot_ = (1. - smoothstep(.30, .52, length(fract(g) - .5 - (vec2(hash(mod(i + 7., 517.)), hash(mod(i + 13., 517.))) - .5) * .5))) * step(1. - cover * 1.25, n);
    c = mix(c, col, dot_ * s * 1.25); c = mix(c, col, .06 * land * s); c = mix(c, mix(col, uInk, .3), line(h, 0., .65) * .7 * s);`,
  0: `// a chart: its coast, its heights, and the water lines along the shore
    c = mix(c, col, land * (.22 + .30 * floor(high * 4.) / 4.) * s * 1.35);
    c = mix(c, col, (line(h, .95, .35) + line(h, 1.9, .35) + line(h, 2.85, .35)) * .34 * s * 1.6);
    c = mix(c, col, line(h, 0., .75) * .85); c = mix(c, col, (line(h, -.55, .35) * .4 + line(h, -1.15, .35) * .25 + line(h, -1.8, .35) * .13) * min(1., s * 2.2));`,
};
function landFrag(lay) {
  const k = LAND_BODY[lay] ? lay : 0;
  const helper = k === 2
    ? 'float height(vec2 at) { return heightFrom(smooth4(uField, uGrid, at).a, smooth4(uBroad, uGrid2, at).a); }\n'
    : k === 6
      ? 'float hash(vec2 p) { p = fract(p * vec2(123.34, 456.21)); p += dot(p, p + 45.32); return fract(p.x * p.y); }\n'
      : '';
  return `${LAND_HEAD}${helper}void main() {
  vec4 f = smooth4(uField, uGrid, uv), g_ = smooth4(uBroad, uGrid2, uv); float d = f.a; vec3 broad = g_.a > 1e-3 ? g_.rgb / g_.a : uGround, col = mix(broad, d > 1e-3 ? f.rgb / d : broad, smoothstep(.1, 1.2, d));
  float h = heightFrom(f.a, g_.a);
  float land = smoothstep(-.06, .06, h), high = clamp(h / 3.6, 0., 1.);
  vec2 px = vec2(uv.x, 1. - uv.y) * uSize, home = px - ((-uCam.xy) * uCam.z + uSize * .5);
  float s = uLand * (1. - .55 * uDim);
  vec3 c = uGround;
  ${LAND_BODY[k]}
  o = vec4(c, 1.);
}`;
}
const WAY_V = V + `
layout(location=0) in vec2 q; layout(location=1) in ivec4 ends; layout(location=2) in vec4 how; layout(location=3) in vec3 ca; layout(location=4) in vec3 cb;
out vec3 col; out float side, wide, lit, t, far, seen, soft; flat out float kind, phase; uniform float uWay; uniform int uFocus;
vec2 bundleAt(float tt, vec2 A, vec2 B, vec2 a, vec2 b, vec2 S) {
  float uu = 1. - tt;
  vec2 sp = uu * uu * a + 2. * uu * tt * S + tt * tt * b;
  float wA = 1. - smoothstep(0., .42, tt);
  float wB = smoothstep(.58, 1., tt);
  return sp + (A - a) * wA + (B - b) * wB;
}
void main() {
  vec4 ma = mark(ends.x), mb = mark(ends.y);
  seen = ma.g * mb.g;
  if (seen < .01) { gl_Position = vec4(2.); return; }
  vec2 A = seenAt(at(ends.x)), B = seenAt(at(ends.y)), d = B - A; float len = max(length(d), .001); vec2 n = vec2(-d.y, d.x) / len;
  float bend = how.x * min(len, 900.);
  vec2 p, g;
  if (ends.z >= 0) {
    vec2 a = seenAt(at(ends.z)), b = seenAt(at(ends.w)), gd = b - a; float l = max(length(gd), .001);
    vec2 S = (a + b) * .5 + vec2(-gd.y, gd.x) / l * how.x * min(l, 900.) * 1.6;
    // Converge cross-land bundles into one calm curved band through the strait, opening softly near both ends.
    float pad = 40.;
    float minX = min(min(A.x, B.x), min(min(a.x, b.x), S.x));
    float maxX = max(max(A.x, B.x), max(max(a.x, b.x), S.x));
    float minY = min(min(A.y, B.y), min(min(a.y, b.y), S.y));
    float maxY = max(max(A.y, B.y), max(max(a.y, b.y), S.y));
    if (maxX < -pad || minX > uSize.x + pad || maxY < -pad || minY > uSize.y + pad) {
      gl_Position = vec4(2.); return;
    }
    t = q.x;
    p = bundleAt(t, A, B, a, b, S);
    vec2 p0 = bundleAt(max(0., t - .01), A, B, a, b, S);
    vec2 p1 = bundleAt(min(1., t + .01), A, B, a, b, S);
    g = normalize(p1 - p0 + 1e-5);
  } else {
    vec2 M = (A + B) * .5 + n * bend * 2.;
    float pad = 16.;
    if (max(max(A.x, B.x), M.x) < -pad || min(min(A.x, B.x), M.x) > uSize.x + pad
        || max(max(A.y, B.y), M.y) < -pad || min(min(A.y, B.y), M.y) > uSize.y + pad) {
      gl_Position = vec4(2.); return;
    }
    t = q.x;
    p = mix(mix(A, M, t), mix(M, B, t), t);
    g = normalize(mix(M - A, B - M, t) + 1e-5);
  }
  n = vec2(-g.y, g.x);
  lit = min(ma.r, mb.r); soft = how.w; bool own = uFocus < 0 || ends.x == uFocus || ends.y == uFocus; if (!own) lit *= .25;
  kind = how.z; wide = (how.y + lit * (kind > 1.5 ? .1 : .8)) * uWay; side = q.y * (wide * .5 + 1.); far = len;
  if (uFocus == ends.y) t = 1. - t; phase = fract(float(gl_InstanceID) * .61803);
  col = mix(ca, cb, q.x); gl_Position = clip(p + n * side); }`;
const WAY_F = `#version 300 es
precision highp float; in vec3 col; in float side, wide, lit, t, far, seen, soft; flat in float kind, phase; out vec4 o;
uniform float uDim, uTime, uThin, uAny, uMany; uniform vec3 uInk;
void main() { float a = 1. - smoothstep(wide * .5 - .4, wide * .5 + .8, abs(side));
  float base = (kind > 1.5 ? .26 : kind > .5 ? .60 : .34) * uThin * soft; if (kind > 1.5) a *= mix(step(.45, fract(t * far / 7. + phase)), 1., lit * uDim);
  float few = min(1., pow((kind > 1.5 ? 16. : 70.) / max(uMany, 1.), .5)); // many at once are each quieter
  float run = uAny * lit * smoothstep(.72, 1., fract(t * far / 130. - uTime * .55 + phase * .35)) ;
  float k = mix(base, base * .16, uDim * (1. - lit)); k = mix(k, (kind > 1.5 ? .6 : .92) * few, lit * uDim); vec3 c = mix(col, uInk, .10 + .35 * run);
  o = vec4(c, 1.) * a * min(1., k + run * .5 * few) * seen;
  // Thousands of faint ways are each less than one step of a colour: rounded one by one they would end in pure red or green.
  if (o.a > 0.) o += (fract(sin(dot(gl_FragCoord.xy + phase * 97., vec2(12.9898, 78.233))) * 43758.5453) - .5) / 255.; }`;
const NOTE_V = V + `
layout(location=0) in vec2 q; layout(location=1) in vec4 a; layout(location=2) in vec3 tint;
out vec2 p; out vec3 col; out float r, lit, ring; flat out int kind; uniform float uNear;
void main() {
  vec4 m = mark(gl_InstanceID);
  if (m.g < .01) { gl_Position = vec4(2.); return; }
  r = max(a.x * uNear, .95) * (1. + .22 * m.b) * mix(.2, 1., m.g);
  float box = r * 1.5 + 6.;
  vec2 c = seenAt(at(gl_InstanceID));
  if (c.x + box < 0. || c.x - box > uSize.x || c.y + box < 0. || c.y - box > uSize.y) { gl_Position = vec4(2.); return; }
  lit = m.r; ring = m.b; kind = int(a.y); col = tint; p = q * box;
  gl_Position = clip(c + q * box);
}`;
const NOTE_F = `#version 300 es
precision highp float; in vec2 p; in vec3 col; in float r, lit, ring; flat in int kind; out vec4 o; uniform vec3 uGround, uInk, uAccent; uniform float uDim, uNight;
float box(vec2 p, vec2 b, float c) { vec2 d = abs(p) - b + c; return length(max(d, 0.)) + min(max(d.x, d.y), 0.) - c; }
void main() {
  float d = length(p) - r; vec3 c = col;
  if (kind == 1 && r > 2.2) { d = box(p, vec2(r * .74, r), r * .10); float back = smoothstep(.0, .8, p.x + r * .50); c = mix(col * .62, col, back); // a book: its back, its title
    if (r > 5.) { float bar = step(abs(p.x - r * .12), r * .34) * (step(abs(p.y + r * .42), r * .07) + step(abs(p.y + r * .18), r * .045)); c = mix(c, uGround, bar * .9); } }
  else if (kind == 2 && r > 2.2) { d = max(box(p, vec2(r * .78, r), r * .05), (p.x - p.y - r * 1.36) * .7071); c = mix(uGround, col, .22); // a sheet, its corner turned
    c = mix(c, col, smoothstep(-1.7, -.7, d)); if (r > 6.) { float l = step(abs(p.x), r * .48) * step(abs(fract((p.y / r + .5) * 3.) - .5), .10) * step(abs(p.y + r * .05), r * .62); c = mix(c, col, l * .7); } }
  else if (kind == 3 && r > 2.) { d = abs(d + r * .18) - r * .18; } // a passage: a ring
  float a = 1. - smoothstep(-.6, .6, d), gap = 1. - smoothstep(.4, 1.8, d);
  float k = mix(1., .13, uDim * (1. - lit));
  vec4 under = vec4(uGround, 1.) * gap * .75 * k; vec4 dot_ = vec4(c, 1.) * a * k; o = dot_ + under * (1. - dot_.a);
  float halo = ring * (1. - smoothstep(.7, 1.7, abs(length(p) - r - 3.6))); o = mix(o, vec4(uInk, 1.), halo * .9);
  if (uNight > .5) o.rgb += col * exp(-max(d, 0.) * .55) * .16 * k * (1. - a) * step(.0, d) * min(1., r * .22);
}`;

const WIDE = 128;
export function createDraw(canvas) {
  const gl = canvas.getContext('webgl2', { antialias: false, alpha: false, preserveDrawingBuffer: false, powerPreference: 'high-performance' });
  if (!gl) return null;
  const float = gl.getExtension('EXT_color_buffer_float') || gl.getExtension('EXT_color_buffer_half_float');
  // Compile and link programs without eager synchronous status queries so the GPU/ANGLE compiles them in parallel.
  const startShader = (type, text) => {
    const s = gl.createShader(type);
    gl.shaderSource(s, text);
    gl.compileShader(s);
    return s;
  };
  const startProgram = (v, f) => {
    const p = gl.createProgram();
    const vs = startShader(gl.VERTEX_SHADER, v);
    const fs = startShader(gl.FRAGMENT_SHADER, f);
    gl.attachShader(p, vs);
    gl.attachShader(p, fs);
    gl.linkProgram(p);
    return { p, vs, fs, u: null };
  };
  const readyProgram = prog => {
    if (prog.u) return prog;
    if (!gl.getProgramParameter(prog.p, gl.LINK_STATUS) && !gl.isContextLost()) {
      const msg = [gl.getShaderInfoLog(prog.vs), gl.getShaderInfoLog(prog.fs), gl.getProgramInfoLog(prog.p)].filter(Boolean).join('\n');
      throw new Error(msg || 'WebGL program link failed');
    }
    const u = {};
    for (let i = gl.getProgramParameter(prog.p, gl.ACTIVE_UNIFORMS) - 1; i >= 0; i--) {
      const { name } = gl.getActiveUniform(prog.p, i);
      u[name] = gl.getUniformLocation(prog.p, name);
    }
    gl.deleteShader(prog.vs);
    gl.deleteShader(prog.fs);
    prog.vs = prog.fs = null;
    prog.u = u;
    return prog;
  };
  let P, landProgs = new Map(), quad, strip, notes, ways, waysVao, notesVao, fullVao, places, marks, fieldTiers = [], broadTiers = [], grid = [0, 0], placesRows = 0, marksRows = 0, n = 0, m = 0, look = null, rows = 1, buffers = null;
  const STEPS = 20;
  const FIELD_DIVS = [3, 6, 12];
  const BROAD_DIVS = [9, 18];
  const ensureLand = lay => {
    const k = LAND_BODY[lay] ? lay : 0;
    let prog = landProgs.get(k);
    if (!prog) {
      prog = startProgram(FULL_V, landFrag(k));
      landProgs.set(k, prog);
    }
    return prog;
  };
  const ensureWay = () => {
    if (!P.way) P.way = startProgram(WAY_V, WAY_F);
    return P.way;
  };
  function build() {
    landProgs = new Map();
    P = { splat: startProgram(SPLAT_V, SPLAT_F), way: null, note: startProgram(NOTE_V, NOTE_F) };
    if (look) ensureLand(look.lay);
    quad = gl.createBuffer();
    gl.bindBuffer(gl.ARRAY_BUFFER, quad);
    gl.bufferData(gl.ARRAY_BUFFER, new Float32Array([-1, -1, 1, -1, -1, 1, 1, 1]), gl.STATIC_DRAW);
    const s = [];
    for (let i = 0; i <= STEPS; i++) s.push(i / STEPS, -1, i / STEPS, 1);
    strip = gl.createBuffer();
    gl.bindBuffer(gl.ARRAY_BUFFER, strip);
    gl.bufferData(gl.ARRAY_BUFFER, new Float32Array(s), gl.STATIC_DRAW);
    const small = filter => {
      const t = gl.createTexture();
      gl.bindTexture(gl.TEXTURE_2D, t);
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, filter);
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, filter);
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
      return t;
    };
    places = small(gl.NEAREST);
    marks = small(gl.NEAREST);
    fieldTiers = FIELD_DIVS.map(div => ({ div, tex: small(gl.LINEAR), fb: gl.createFramebuffer(), w: 1, h: 1 }));
    broadTiers = BROAD_DIVS.map(div => ({ div, tex: small(gl.LINEAR), fb: gl.createFramebuffer(), w: 1, h: 1 }));
    fullVao = gl.createVertexArray();
    gl.bindVertexArray(fullVao);
    gl.bindBuffer(gl.ARRAY_BUFFER, quad);
    gl.enableVertexAttribArray(0);
    gl.vertexAttribPointer(0, 2, gl.FLOAT, false, 0, 0);
    gl.bindVertexArray(null);
    grid = [0, 0];
    placesRows = 0;
    marksRows = 0;
  }
  build();
  const put = (data, usage = gl.STATIC_DRAW) => {
    const b = gl.createBuffer();
    gl.bindBuffer(gl.ARRAY_BUFFER, b);
    gl.bufferData(gl.ARRAY_BUFFER, data, usage);
    return b;
  };
  const each = (loc, size, type = gl.FLOAT, norm = false, stride = 0, off = 0) => {
    gl.enableVertexAttribArray(loc);
    if (type === gl.INT) gl.vertexAttribIPointer(loc, size, type, stride, off);
    else gl.vertexAttribPointer(loc, size, type, norm, stride, off);
    gl.vertexAttribDivisor(loc, 1);
  };
  const api = {
    /** how: [size, kind, 0, 0, …] and tint: [r, g, b, …] of every note; ends, way and the two colours of every way. */
    set({ how, tint, top, ends, way, from, to }) {
      buffers = { how, tint, top, ends, way, from, to };
      n = how.length / 4;
      m = ends.length / 4;
      rows = Math.max(1, Math.ceil(n / WIDE));
      notesVao = gl.createVertexArray();
      gl.bindVertexArray(notesVao);
      gl.bindBuffer(gl.ARRAY_BUFFER, quad);
      gl.enableVertexAttribArray(0);
      gl.vertexAttribPointer(0, 2, gl.FLOAT, false, 0, 0);
      put(how); each(1, 4);
      put(tint); each(2, 3);
      put(top); each(3, 3);
      waysVao = gl.createVertexArray();
      gl.bindVertexArray(waysVao);
      gl.bindBuffer(gl.ARRAY_BUFFER, strip);
      gl.enableVertexAttribArray(0);
      gl.vertexAttribPointer(0, 2, gl.FLOAT, false, 0, 0);
      put(ends); each(1, 4, gl.INT);
      put(way); each(2, 4);
      put(from); each(3, 3);
      put(to); each(4, 3);
      gl.bindVertexArray(null);
      if (m > 0) ensureWay();
    },
    dress(d) { look = d; if (d) ensureLand(d.lay); },
    lost: () => gl.isContextLost(),
    again() { build(); if (buffers) api.set(buffers); },
    software: /swiftshader|software|basic render/i.test(String(gl.getParameter(gl.getExtension('WEBGL_debug_renderer_info')?.UNMASKED_RENDERER_WEBGL ?? gl.RENDERER))),
    /** at: Float32Array [x, y, …] as long as rows of 128; seen: Uint8Array [lit, seen, ringed, 0, …] likewise */
    frame({ at, seen, cam, w, h, dpr, dim, time, focus = -1, near, any, thin, many = 1, atDirty = true, marksDirty = true }) {
      if (gl.isContextLost()) return;
      const W = canvas.width, H = canvas.height;
      gl.activeTexture(gl.TEXTURE0);
      gl.bindTexture(gl.TEXTURE_2D, places);
      if (rows !== placesRows) {
        gl.texImage2D(gl.TEXTURE_2D, 0, gl.RG32F, WIDE, rows, 0, gl.RG, gl.FLOAT, at);
        placesRows = rows;
      } else if (atDirty) {
        gl.texSubImage2D(gl.TEXTURE_2D, 0, 0, 0, WIDE, rows, gl.RG, gl.FLOAT, at);
      }
      gl.activeTexture(gl.TEXTURE1);
      gl.bindTexture(gl.TEXTURE_2D, marks);
      if (rows !== marksRows) {
        gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA8, WIDE, rows, 0, gl.RGBA, gl.UNSIGNED_BYTE, seen);
        marksRows = rows;
      } else if (marksDirty) {
        gl.texSubImage2D(gl.TEXTURE_2D, 0, 0, 0, WIDE, rows, gl.RGBA, gl.UNSIGNED_BYTE, seen);
      }
      const anew = w !== grid[0] || h !== grid[1];
      if (anew) {
        grid = [w, h];
        for (const tier of [...fieldTiers, ...broadTiers]) {
          tier.w = Math.max(2, Math.ceil(w / tier.div));
          tier.h = Math.max(2, Math.ceil(h / tier.div));
          gl.activeTexture(gl.TEXTURE2);
          gl.bindTexture(gl.TEXTURE_2D, tier.tex);
          if (float) gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA16F, tier.w, tier.h, 0, gl.RGBA, gl.HALF_FLOAT, null);
          else gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA8, tier.w, tier.h, 0, gl.RGBA, gl.UNSIGNED_BYTE, null);
          gl.bindFramebuffer(gl.FRAMEBUFFER, tier.fb);
          gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0, gl.TEXTURE_2D, tier.tex, 0);
        }
      }
      // At deeper zoom each density splat covers dozens of pixels; downscaling the smooth density FBO keeps
      // bicubic contours identical while bounding RGBA16F overdraw to a small constant per note.
      const fR = 42 * cam.k, bR = 150 * cam.k;
      const ft = fR <= 28 ? fieldTiers[0] : fR <= 64 ? fieldTiers[1] : fieldTiers[2];
      const bt = bR <= 72 ? broadTiers[0] : broadTiers[1];
      gl.activeTexture(gl.TEXTURE2);
      gl.bindTexture(gl.TEXTURE_2D, null);
      gl.activeTexture(gl.TEXTURE3);
      gl.bindTexture(gl.TEXTURE_2D, null);
      const common = prog => {
        const { p, u } = readyProgram(prog);
        gl.useProgram(p);
        if (u.uPlaces) gl.uniform1i(u.uPlaces, 0);
        if (u.uMarks) gl.uniform1i(u.uMarks, 1);
        if (u.uField) gl.uniform1i(u.uField, 2);
        if (u.uBroad) gl.uniform1i(u.uBroad, 3);
        if (u.uCam) gl.uniform4f(u.uCam, cam.x, cam.y, cam.k, 0);
        if (u.uSize) gl.uniform2f(u.uSize, w, h);
        if (u.uDpr) gl.uniform1f(u.uDpr, dpr);
        if (u.uGround) gl.uniform3fv(u.uGround, look.ground);
        if (u.uInk) gl.uniform3fv(u.uInk, look.ink);
        if (u.uAccent) gl.uniform3fv(u.uAccent, look.accent);
        if (u.uNight) gl.uniform1f(u.uNight, look.night ? 1 : 0);
        if (u.uDim) gl.uniform1f(u.uDim, dim);
        return u;
      };
      gl.disable(gl.DEPTH_TEST);
      gl.enable(gl.BLEND);
      // the ground of the lands: where notes lie close, and the broad country around them
      gl.clearColor(0, 0, 0, 0);
      gl.blendFunc(gl.ONE, gl.ONE);
      let u = common(P.splat);
      gl.bindVertexArray(notesVao);
      for (const [b, x, y, wide, least, top] of [[ft.fb, ft.w, ft.h, 42, 4, 0], [bt.fb, bt.w, bt.h, 150, 16, 1]]) {
        gl.bindFramebuffer(gl.FRAMEBUFFER, b);
        gl.viewport(0, 0, x, y);
        gl.clear(gl.COLOR_BUFFER_BIT);
        gl.uniform1f(u.uWide, wide);
        gl.uniform1f(u.uLeast, least);
        gl.uniform1f(u.uTop, top);
        if (n) gl.drawArraysInstanced(gl.TRIANGLE_STRIP, 0, 4, n);
      }
      gl.bindFramebuffer(gl.FRAMEBUFFER, null);
      gl.activeTexture(gl.TEXTURE2);
      gl.bindTexture(gl.TEXTURE_2D, ft.tex);
      gl.activeTexture(gl.TEXTURE3);
      gl.bindTexture(gl.TEXTURE_2D, bt.tex);
      gl.viewport(0, 0, W, H);
      gl.disable(gl.BLEND);
      u = common(ensureLand(look.lay));
      gl.uniform2f(u.uGrid, ft.w, ft.h);
      gl.uniform2f(u.uGrid2, bt.w, bt.h);
      gl.uniform1f(u.uLand, look.land);
      gl.bindVertexArray(fullVao);
      gl.drawArrays(gl.TRIANGLE_STRIP, 0, 4);
      gl.enable(gl.BLEND);
      gl.blendFunc(gl.ONE, gl.ONE_MINUS_SRC_ALPHA);
      if (m) {
        u = common(ensureWay());
        gl.uniform1f(u.uWay, 1);
        gl.uniform1i(u.uFocus, focus);
        gl.uniform1f(u.uTime, time);
        gl.uniform1f(u.uThin, thin);
        gl.uniform1f(u.uAny, any);
        gl.uniform1f(u.uMany, many);
        gl.bindVertexArray(waysVao);
        gl.drawArraysInstanced(gl.TRIANGLE_STRIP, 0, 2 * (STEPS + 1), m);
      }
      u = common(P.note);
      gl.uniform1f(u.uNear, near);
      gl.bindVertexArray(notesVao);
      if (n) gl.drawArraysInstanced(gl.TRIANGLE_STRIP, 0, 4, n);
      gl.bindVertexArray(null);
    },
  };
  return api;
}
