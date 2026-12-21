// plates.js — a small WebGL2 layer that renders procedural pictures and screens them live.
// One hidden GL canvas; results are copied into ordinary 2D canvases. Luminance is computed in
// linear light, sampled once per cell (so a coarse cell is also a coarse picture) and thresholded
// against one of the four maps from screens.js. Screen 4 is "none": continuous tone, for the hand.
(function () {
  'use strict';
  const P = (window.PLATES = {});
  let gl, prog, loc = {}, glc, tex = {};

  const VS = `#version 300 es
  layout(location=0) in vec2 a; void main(){ gl_Position = vec4(a, 0., 1.); }`;

  const FS = `#version 300 es
  precision highp float;
  uniform vec2  uRes;      // target size, device px
  uniform vec4  uRect;     // plate rect in target px, origin top-left
  uniform vec4  uWorld;    // world rect shown by the plate: x0 y0 x1 y1
  uniform float uCell;     // cell, device px
  uniform int   uScreen;   // 0 bayer 1 dot 2 line 3 stipple 4 continuous
  uniform float uSeed, uTime, uGain, uLift;
  uniform vec3  uInk, uPaper;
  uniform vec4  uA, uB;    // scene parameters
  uniform sampler2D uT0, uT1, uT2, uT3;
  out vec4 o;

  float hash(vec2 p){ p = fract(p * vec2(123.34, 456.21)); p += dot(p, p + 45.32); return fract(p.x * p.y); }
  float vn(vec2 p){ vec2 i = floor(p), f = fract(p); f = f*f*(3.-2.*f);
    return mix(mix(hash(i), hash(i+vec2(1,0)), f.x), mix(hash(i+vec2(0,1)), hash(i+vec2(1,1)), f.x), f.y); }
  float fbm(vec2 p){ float a = .5, s = 0.; for (int i = 0; i < 5; i++){ s += a*vn(p); p = p*2.03 + 17.; a *= .5; } return s; }
  float sdBox(vec2 p, vec2 b){ vec2 d = abs(p) - b; return length(max(d, 0.)) + min(max(d.x, d.y), 0.); }

  // ---- scene 0: a coast seen from the sea. world x 0..A, y 0 (zenith) .. 1 (the deep)
  float coast(vec2 uv){
    float hz = uA.x;                              // horizon
    vec2 sun = uA.yz; float sr = uA.w;
    float night = uB.x, fog = uB.y;
    float l;
    float d = distance(uv, sun);
    if (uv.y < hz) {
      float t = uv.y / hz;
      l = mix(0.36, 0.70, pow(t, 0.9));
      float c = fbm(vec2(uv.x*1.3 + uSeed, uv.y*10.0));
      l -= 0.30 * smoothstep(0.46, 0.72, c) * (1.0 - t*0.45);
      float c2 = fbm(vec2(uv.x*3.1 - 4.0, uv.y*26.0 + uSeed));
      l += 0.10 * smoothstep(0.55, 0.8, c2) * t;
      l += 0.17 * exp(-d*d / (sr*sr*7.0));
      l -= 0.30 * smoothstep(0.004, 0.0, abs(d - sr - 0.002));
      l -= 0.22 * smoothstep(0.0045, 0.0, abs(d - sr*1.55));
      l -= 0.12 * smoothstep(0.0035, 0.0, abs(d - sr*2.3));
      l = mix(l, 1.0, smoothstep(sr, sr - 0.003, d));
    } else {
      float t = (uv.y - hz) / (1.0 - hz);
      float persp = 1.0 / (t + 0.035);
      float w = sin(persp*1.9 + fbm(vec2(uv.x*5.0, persp*0.5 + uSeed))*7.0);
      l = mix(0.64, 0.13, pow(t, 0.62));
      l += 0.13 * w * (1.0 - t*0.7);
      float gx = abs(uv.x - sun.x);
      float g = exp(-gx*gx / (0.0035 + 0.06*t));
      float sp = step(0.42, fract(persp*0.8 + vn(vec2(uv.x*46., persp*1.3))*1.6));
      l += g * sp * (0.75*(1.0 - t) + 0.08);
      // soundings: a few points of light a long way down
      float st = step(0.9965, hash(floor(uv * vec2(260., 260.)))) * smoothstep(0.35, 0.9, t);
      l += st * 0.9;
    }
    // far headland (pale), near island (dark), skerries
    float far = hz - 0.045 * smoothstep(1.55, 1.95, uv.x) * (0.6 + fbm(vec2(uv.x*7., 3.)));
    if (uv.y > far && uv.y < hz) l = mix(l, 0.52, 0.85);
    float e = smoothstep(0.16, 0.36, uv.x) * smoothstep(1.02, 0.62, uv.x);
    float ridge = hz - e * (0.075 + 0.19 * fbm(vec2(uv.x*4.2 + uSeed*0.3, 1.7))) ;
    if (uv.y > ridge && uv.y < hz + 0.004) {
      float shade = 0.05 + 0.16 * smoothstep(0.0, 0.05, uv.y - ridge) * fbm(vec2(uv.x*30., uv.y*60.));
      l = shade;
    }
    float sk = hz - 0.016 * smoothstep(0.012, 0.0, abs(uv.x - 1.16)) - 0.011 * smoothstep(0.02, 0.0, abs(uv.x - 1.23));
    if (uv.y > sk && uv.y < hz + 0.003) l = 0.06;
    // the light, unlit: a tower on the island's seaward end
    vec2 tp = uv - vec2(0.905, hz - 0.060);
    float tw = sdBox(tp, vec2(0.0042 + 0.0016*smoothstep(-0.05, 0.05, tp.y), 0.050));
    float lantern = sdBox(uv - vec2(0.905, hz - 0.116), vec2(0.0062, 0.006));
    if (min(tw, lantern) < 0.0) l = 0.04;
    l = mix(l, 1.0 - l*0.9, night);
    l = mix(l, 0.86, fog * smoothstep(hz - 0.25, hz + 0.1, uv.y) * (0.6 + 0.4*fbm(uv*vec2(2., 9.))));
    return l;
  }

  // ---- scene 1: white-out. One mark, nothing behind it to say how far.
  float whiteout(vec2 uv){
    float l = 0.93 - 0.05*fbm(uv*vec2(1.2, 5.0) + uSeed) - 0.07*uv.y;
    l -= 0.035 * smoothstep(0.012, 0.0, abs(uv.y - 0.57 - 0.02*fbm(vec2(uv.x*2.0, 4.))));
    vec2 p = uv - uA.xy;
    float fig = sdBox(p, vec2(0.004, 0.022)) - 0.004;
    l = mix(l, 0.05, smoothstep(0.002, 0.0, fig));
    l = mix(l, 0.05, smoothstep(0.002, 0.0, length(p - vec2(0., -0.034)) - 0.0065));
    return l;
  }

  // ---- scene 2: tide-gauge hut on a quay (a photograph: continuous tone)
  float hut(vec2 uv){
    float hz = 0.60;
    float l = uv.y < hz ? mix(0.62, 0.88, uv.y/hz) - 0.12*smoothstep(0.45,0.7,fbm(uv*vec2(2.,7.)+uSeed))
                        : mix(0.50, 0.30, (uv.y-hz)/(1.-hz)) + 0.05*sin(90.0/(uv.y-hz+0.05) + fbm(uv*9.)*6.);
    float quay = smoothstep(0.0, 0.004, uv.y - (0.69 + 0.012*uv.x));
    l = mix(l, 0.20 + 0.10*fbm(uv*vec2(60., 14.)), quay * step(uv.x, 1.02));
    vec2 p = uv - vec2(0.56, 0.615);
    float body = sdBox(p, vec2(0.075, 0.075));
    float roof = max(abs(p.x)*0.62 + (p.y + 0.075) + 0.0, -(p.y + 0.16)) ;
    roof = abs(p.x)*0.55 + p.y + 0.118;
    if (roof > 0.0 && p.y < -0.075 && abs(p.x) < 0.095) l = 0.14;
    if (body < 0.0) l = 0.74 - 0.10*fbm(uv*vec2(8., 90.)) - 0.28*step(0.0, p.x - 0.02)*0.0;
    if (sdBox(p - vec2(-0.022, 0.022), vec2(0.018, 0.052)) < 0.0) l = 0.12;      // door
    if (sdBox(p - vec2(0.038, -0.02), vec2(0.012, 0.014)) < 0.0) l = 0.20;        // window
    if (sdBox(uv - vec2(0.80, 0.52), vec2(0.003, 0.17)) < 0.0) l = 0.16;         // tide pole
    float vig = smoothstep(1.25, 0.35, distance(uv, vec2(0.7, 0.5)));
    return l * mix(0.62, 1.0, vig);
  }

  // ---- scene 3: a rock lighthouse at half tide
  float rock(vec2 uv){
    float hz = 0.66;
    float l = uv.y < hz ? mix(0.78, 0.93, uv.y/hz) - 0.16*smoothstep(0.5,0.78,fbm(uv*vec2(1.6,6.)+uSeed))
                        : mix(0.58, 0.22, (uv.y-hz)/(1.-hz)) + 0.07*sin(60.0/(uv.y-hz+0.04) + fbm(uv*7.)*7.);
    vec2 p = uv - vec2(0.70, hz - 0.20);
    float wdt = 0.016 + 0.022*pow(smoothstep(-0.2, 0.2, p.y), 2.2);
    if (abs(p.x) < wdt && abs(p.y) < 0.2) l = 0.80 - 0.5*smoothstep(-wdt, wdt, p.x) - 0.25*step(0.5, fract(p.y*14.));
    if (sdBox(uv - vec2(0.70, hz - 0.418), vec2(0.022, 0.016)) < 0.0) l = 0.12;
    if (sdBox(uv - vec2(0.70, hz - 0.445), vec2(0.012, 0.012)) < 0.0) l = 0.08;
    float vig = smoothstep(1.3, 0.3, distance(uv, vec2(0.7, 0.5)));
    return l * mix(0.6, 1.0, vig);
  }

  // ---- scene 4: a page of a register, one row left empty
  float ledger(vec2 uv){
    float l = 0.86 - 0.06*fbm(uv*3.0 + uSeed);
    float row = fract(uv.y * 13.0), ri = floor(uv.y * 13.0);
    l -= 0.30 * smoothstep(0.035, 0.0, abs(row - 0.92));
    float colx = min(min(abs(uv.x - 0.16), abs(uv.x - 0.46)), min(abs(uv.x - 0.98), abs(uv.x - 1.22)));
    l -= 0.25 * smoothstep(0.003, 0.0, colx);
    if (ri != 7.0 && ri > 0.0 && uv.x > 0.05 && uv.x < 1.36) {
      float wl = fbm(vec2(uv.x*38. + ri*9.1, ri));
      float stroke = smoothstep(0.16, 0.0, abs(row - 0.52 - 0.22*(vn(vec2(uv.x*120., ri*3.)) - 0.5)));
      float gaps = step(0.38, vn(vec2(uv.x*17. + ri*4., ri)));
      float cols = step(0.012, colx) * step(hash(vec2(ri, floor(uv.x*3.))), 0.82);
      l -= 0.62 * stroke * gaps * cols * step(0.3, wl);
    }
    float vig = smoothstep(1.2, 0.3, distance(uv, vec2(0.7, 0.5)));
    return l * mix(0.66, 1.0, vig);
  }

  // ---- scene 5: a plain field at one tone (for step wedges)
  float flatf(vec2 uv){ return 1.0 - mix(uA.x, uA.y, uv.x); }


  // ---- scene 6: the whale, breaching. world x 0..1.6, y 0 (top of the sky) .. 1 (the deep).
  // uA = head tip (x, y) and the point where the body meets the deep (x, y).
  float whale(vec2 uv){
    float hz = 0.66;
    float l;
    if (uv.y < hz) {
      float t = uv.y / hz;
      l = mix(0.44, 0.88, pow(t, 0.8));                          // a storm overhead, light at the horizon
      float c = fbm(vec2(uv.x*1.6 + uSeed, uv.y*4.0));
      l -= 0.30 * smoothstep(0.45, 0.80, c) * (1.0 - t*0.3);
      l += 0.10 * smoothstep(0.62, 0.86, fbm(vec2(uv.x*5., uv.y*14.) + 3.));
    } else {
      float t = (uv.y - hz) / (1.0 - hz);
      float persp = 1.0 / (t + 0.04);
      float w = sin(persp*2.4 + fbm(vec2(uv.x*7.0, persp*0.7 + uSeed))*8.0);
      l = mix(0.50, 0.08, pow(t, 0.55));
      l += 0.20 * w * (1.0 - t*0.6);
      l += 0.55 * step(0.80, w) * step(0.52, fbm(vec2(uv.x*40., persp*3.))) * (1.0 - t*0.8);
    }
    vec2 hd = uA.xy, tl = uA.zw;
    vec2 ax = normalize(tl - hd), nr = vec2(-ax.y, ax.x);
    float L = length(tl - hd);
    vec2 d = uv - hd;
    float s = dot(d, ax) / L, r = dot(d, nr);
    float W = 0.105 * L;
    float hw = W * (s < 0.34 ? 0.86 + 0.14*smoothstep(0.0, 0.34, s) : 1.0 - 0.42*smoothstep(0.34, 1.0, s));
    float cap = clamp(s / 0.07, 0.0, 1.0); hw *= sqrt(1.0 - (1.0 - cap) * (1.0 - cap));   // the rounded brow
    float sea = hz + 0.012*sin(uv.x*30.0 + fbm(uv*6.)*5.);
    if (s > 0.0 && abs(r) < hw && uv.y < sea + 0.006) {
      float side = r / hw;                                       // +1 the lit flank (left), -1 the shadow
      float lit = clamp(0.55 + 0.5*side, 0.0, 1.0);
      float wr = sin(s*L*150.0 + side*2.5 + fbm(vec2(s*14.0, side*3.0) + uSeed)*14.0);   // wrinkled skin
      float tone = mix(0.04, 0.80, pow(lit, 1.5));
      tone += 0.07 * wr * (0.2 + lit) * smoothstep(0.30, 0.6, s);
      tone += 0.25 * step(0.70, fbm(vec2(s*26.0, side*7.0) + 7.)) * step(s, 0.42) * lit;  // scars on the head
      if (s > 0.10 && s < 0.40 && side > 0.40 + s*0.3 && side < 0.50 + s*0.3) tone = 0.05;   // the line of the jaw
      vec2 e = hd + ax*(0.36*L) + nr*(0.28*W);
      float de = distance(uv, e);
      if (de < 0.010) tone = 0.03;
      if (de < 0.0035) tone = 0.92;
      tone += 0.35 * smoothstep(0.80, 0.97, side);               // rim of light
      l = tone;
    }
    float xs = hd.x + (tl.x - hd.x) * ((sea - hd.y) / (tl.y - hd.y));
    float nearw = exp(-pow((uv.x - xs) / (W*2.8), 2.0));
    float band = exp(-pow((uv.y - sea) / 0.05, 2.0));
    float foam = nearw * band * smoothstep(0.32, 0.68, fbm(uv*vec2(26.0, 34.0) + uSeed));
    l = mix(l, 0.98, clamp(foam*1.7, 0.0, 1.0));
    float spray = nearw * smoothstep(sea, sea - 0.3, uv.y) * step(uv.y, sea) * step(0.972, hash(floor(uv*vec2(420.0))));
    l = mix(l, 0.97, spray);
    return l;
  }

  float scene(vec2 uv){
    if (uScene == 0) return coast(uv);
    if (uScene == 1) return whiteout(uv);
    if (uScene == 2) return hut(uv);
    if (uScene == 3) return rock(uv);
    if (uScene == 4) return ledger(uv);
    if (uScene == 6) return whale(uv);
    return flatf(uv);
  }

  float thr(ivec2 c){
    if (uScreen == 0) return texelFetch(uT0, c & 7, 0).r;
    if (uScreen == 1) return texelFetch(uT1, c & 7, 0).r;
    if (uScreen == 2) return texelFetch(uT2, c & 7, 0).r;
    return texelFetch(uT3, c & 63, 0).r;
  }
  vec3 lin(vec3 c){ return pow(c, vec3(2.2)); }

  void main(){
    vec2 p = vec2(gl_FragCoord.x, uRes.y - gl_FragCoord.y) - uRect.xy;
    vec2 cell = floor(p / uCell);
    vec2 q = (uScreen == 4) ? p / uRect.zw : (cell + 0.5) * uCell / uRect.zw;
    float l = clamp(scene(mix(uWorld.xy, uWorld.zw, q)) * uGain + uLift, 0., 1.);
    if (uScreen == 4) {
      float g = (hash(p + uSeed) - 0.5) * 0.035;                 // static grain, drawn once
      o = vec4(pow(mix(lin(uInk), lin(uPaper), clamp(l + g, 0., 1.)), vec3(1./2.2)), 1.);
    } else {
      float ink = step(thr(ivec2(cell)), 1.0 - l);
      o = vec4(uInk, 1.) * ink;                                   // premultiplied: paper shows through
    }
  }`;

  // One small program per scene, compiled in parallel at boot (KHR_parallel_shader_compile), so no
  // surface ever waits on one large shader. A scene that is not ready yet is linked on first use.
  const FN = ['coast', 'whiteout', 'hut', 'rock', 'ledger', 'flatf', 'whale'];
  let progs = [], par = null;
  function sourceFor(n) {
    const s0 = FS.indexOf('  // ---- scene 0'), sEnd = FS.indexOf('  float scene(vec2 uv){'), tail = FS.slice(FS.indexOf('  float thr('));
    const chunk = FS.slice(s0, sEnd).split(/(?=  \/\/ ---- scene \d)/).find(c => c.startsWith(`  // ---- scene ${n}:`));
    return FS.slice(0, s0) + chunk + `  float scene(vec2 uv){ return ${FN[n]}(uv); }\n` + tail;
  }
  function compile(n) {
    const vs = gl.createShader(gl.VERTEX_SHADER), fs = gl.createShader(gl.FRAGMENT_SHADER), pr = gl.createProgram();
    gl.shaderSource(vs, VS); gl.compileShader(vs); gl.shaderSource(fs, sourceFor(n)); gl.compileShader(fs);
    gl.attachShader(pr, vs); gl.attachShader(pr, fs); gl.linkProgram(pr);
    return progs[n] = { pr, vs, fs, loc: null };
  }
  function use(n) {
    const p = progs[n] || compile(n);
    if (!p.loc) {
      if (!gl.getProgramParameter(p.pr, gl.LINK_STATUS)) throw new Error(gl.getShaderInfoLog(p.fs) || gl.getProgramInfoLog(p.pr));
      p.loc = {};
      for (const k of ['uRes', 'uRect', 'uWorld', 'uCell', 'uScreen', 'uSeed', 'uTime', 'uGain', 'uLift', 'uInk', 'uPaper', 'uA', 'uB', 'uT0', 'uT1', 'uT2', 'uT3']) p.loc[k] = gl.getUniformLocation(p.pr, k);
      gl.useProgram(p.pr);
      for (let i = 0; i < 4; i++) gl.uniform1i(p.loc['uT' + i], i);
    }
    gl.useProgram(p.pr); loc = p.loc;
    return p;
  }
  // resolves when a scene's program has finished compiling (immediately where the extension is absent)
  P.ready = function (scene) {
    if (!init()) return Promise.resolve(false);
    const n = SCENE[scene || 'coast'], p = progs[n] || compile(n);
    if (!par) return Promise.resolve(true);
    return new Promise(res => { const poll = () => gl.getProgramParameter(p.pr, par.COMPLETION_STATUS_KHR) ? res(true) : setTimeout(poll, 30); poll(); });
  };
  function init() {
    if (gl) return true;
    glc = document.createElement('canvas');
    gl = glc.getContext('webgl2', { antialias: false, premultipliedAlpha: true, preserveDrawingBuffer: true });
    if (!gl) return false;
    par = gl.getExtension('KHR_parallel_shader_compile');
    for (let n = 0; n < FN.length; n++) compile(n);
    const buf = gl.createBuffer(); gl.bindBuffer(gl.ARRAY_BUFFER, buf);
    gl.bufferData(gl.ARRAY_BUFFER, new Float32Array([-1, -1, 3, -1, -1, 3]), gl.STATIC_DRAW);
    gl.enableVertexAttribArray(0); gl.vertexAttribPointer(0, 2, gl.FLOAT, false, 0, 0);
    ['bayer', 'dot', 'line', 'stipple'].forEach((name, i) => {
      const m = SCR.maps[name], data = new Uint8Array(m.n * m.n);
      for (let k = 0; k < data.length; k++) data[k] = Math.min(255, Math.round(m.t[k] * 255));
      const t = gl.createTexture(); gl.activeTexture(gl.TEXTURE0 + i); gl.bindTexture(gl.TEXTURE_2D, t);
      gl.pixelStorei(gl.UNPACK_ALIGNMENT, 1);
      gl.texImage2D(gl.TEXTURE_2D, 0, gl.R8, m.n, m.n, 0, gl.RED, gl.UNSIGNED_BYTE, data);
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.NEAREST);
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.NEAREST);
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.REPEAT);
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.REPEAT);
      tex[name] = t;
    });
    gl.enable(gl.SCISSOR_TEST);
    return true;
  }
  P.warm = () => init();

  const SCREEN = { bayer: 0, dot: 1, line: 2, stipple: 3, none: 4 };
  const SCENE = { coast: 0, whiteout: 1, hut: 2, rock: 3, ledger: 4, flat: 5, whale: 6 };
  const hex = h => { h = h.trim().replace('#', ''); if (h.length === 3) h = h.replace(/./g, '$&$&');
    return [0, 2, 4].map(i => parseInt(h.slice(i, i + 2), 16) / 255); };
  P.hex = hex;
  P.ink = name => getComputedStyle(document.body).getPropertyValue(name).trim();

  // The world of the coast: one picture, A = 2.15 wide. Shared by the library, the frontispieces
  // and the imposition so that a spine and the plate it opens into are the same piece of sea.
  P.COAST = { A: [0.62, 1.52, 0.455, 0.072], B: [0, 0, 0, 0], aspect: 2.3 };

  P.WHALE = { A: [0.60, 0.10, 0.98, 1.22], aspect: 1.6 };

  // Develop a plate coarse to fine: 8, 4, 2 ... down to its own cell, one step per 12 fps frame.
  // Pictures resolve; text never does. A newer call cancels an older one on the same canvas.
  P.develop = async function (canvas, wCss, hCss, opts, from = 8) {
    P.size(canvas, wCss, hCss);
    const target = opts.cell || 1, seq = [16, 8, 4, 2].filter(c => c > target && c <= from).concat([target]);
    const token = canvas._dev = (canvas._dev || 0) + 1;
    for (let i = SCR.reduced ? seq.length - 1 : 0; i < seq.length; i++) {
      if (canvas._dev !== token) return;
      P.render(canvas, [Object.assign({ rect: [0, 0, wCss, hCss] }, opts, { cell: seq[i] })]);
      if (i < seq.length - 1) await SCR.wait(1000 / 12);
    }
  };

  // Size a 2D canvas in whole device pixels. Returns device size.
  P.size = function (canvas, wCss, hCss) {
    const dpr = SCR.dpr(), W = Math.max(1, Math.round(wCss * dpr)), H = Math.max(1, Math.round(hCss * dpr));
    if (canvas.width !== W || canvas.height !== H) { canvas.width = W; canvas.height = H; }
    canvas.style.width = W / dpr + 'px'; canvas.style.height = H / dpr + 'px';
    return [W, H];
  };

  // Render a list of plates into a 2D canvas (already sized). Each plate:
  // { rect:[x,y,w,h] css px, world:[x0,y0,x1,y1], scene, screen, cell (design px), ink, paper, A, B, seed, gain, lift }
  P.render = function (canvas, plates, { clear = true } = {}) {
    if (!init()) return;
    const W = canvas.width, H = canvas.height, dpr = SCR.dpr(), u = SCR.u();
    if (glc.width !== W || glc.height !== H) { glc.width = W; glc.height = H; }
    gl.viewport(0, 0, W, H);
    gl.scissor(0, 0, W, H); gl.clearColor(0, 0, 0, 0); gl.clear(gl.COLOR_BUFFER_BIT);
    for (const p of plates) {
      use(SCENE[p.scene || 'coast']);
      gl.uniform2f(loc.uRes, W, H);
      const x = Math.round(p.rect[0] * dpr), y = Math.round(p.rect[1] * dpr);
      const w = Math.round((p.rect[0] + p.rect[2]) * dpr) - x, h = Math.round((p.rect[1] + p.rect[3]) * dpr) - y;
      if (w <= 0 || h <= 0) continue;
      gl.scissor(x, H - y - h, w, h);
      // the pattern is anchored to the plate's own origin unless told otherwise (anchor in css px)
      const ax = p.anchor ? Math.round(p.anchor[0] * dpr) : x, ay = p.anchor ? Math.round(p.anchor[1] * dpr) : y;
      const aw = p.anchorSize ? p.anchorSize[0] * dpr : w, ah = p.anchorSize ? p.anchorSize[1] * dpr : h;
      gl.uniform4f(loc.uRect, ax, ay, aw, ah);
      gl.uniform4fv(loc.uWorld, p.world || [0, 0, 1, 1]);
      gl.uniform1f(loc.uCell, Math.max(1, Math.round((p.cell || 1) * u)));
      gl.uniform1i(loc.uScreen, SCREEN[p.screen || 'bayer']);
      gl.uniform1f(loc.uSeed, p.seed || 0); gl.uniform1f(loc.uTime, p.time || 0);
      gl.uniform1f(loc.uGain, p.gain == null ? 1 : p.gain); gl.uniform1f(loc.uLift, p.lift || 0);
      gl.uniform3fv(loc.uInk, hex(p.ink || P.ink('--k')));
      gl.uniform3fv(loc.uPaper, hex(p.paper || P.ink('--paper')));
      gl.uniform4fv(loc.uA, p.A || P.COAST.A); gl.uniform4fv(loc.uB, p.B || P.COAST.B);
      gl.drawArrays(gl.TRIANGLES, 0, 3);
    }
    const g = canvas.getContext('2d');
    if (clear) g.clearRect(0, 0, W, H);
    g.drawImage(glc, 0, 0);
  };

  // One plate filling one canvas.
  P.plate = function (canvas, wCss, hCss, opts) {
    P.size(canvas, wCss, hCss);
    P.render(canvas, [Object.assign({ rect: [0, 0, wCss, hCss] }, opts)]);
  };
})();
