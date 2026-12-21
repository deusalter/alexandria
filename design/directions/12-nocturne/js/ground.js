// Lucubration — the ground, round two. One WebGL2 pass over a rocked mezzotint plate dyed indigo.
// The lamp rakes across the burr: relief, penumbra, warm bounce, cold indigo fill. Directly behind the words the
// plate is burnished (the "wells", a mask drawn from the DOM): flat, dark and still, so reading contrast is fixed
// whatever the light does around it. Each voice brings its own kind of light to the plate:
//   lamp (the book) · flame (Ines) · moon (Claude Code) · slit (Codex) · phosphor (Antigravity) · burn (a focus).
// By day the same plate is a limewashed wall in north light from a window; wells become shade.
// The shared noise library is the shaders study's COMMON (design/studies/shaders/common.glsl.js).
import { COMMON } from '/design/studies/shaders/common.glsl.js';

const MAXL = 8;
export const KIND = { lamp: 0, flame: 1, moon: 2, slit: 3, phosphor: 4, burn: 5, ray: 6, coldray: 7 };
// a ray is given as { kind:'ray', x, y (its source), rx, ry (where it ends), a: width at the source, b: aberration in px }

const VS = `#version 300 es
in vec2 p; void main(){ gl_Position = vec4(p,0.,1.); }`;
const FS = `#version 300 es
precision highp float;
precision highp int;
precision highp sampler2D;
uniform vec2 uRes, uCss, uTarget, uPan;
uniform float uDpr, uTime, uDt, uFrame, uSeed, uInit, uFlip;
uniform vec2 uPointer, uPointerPrev;
uniform float uPointerDown, uPointerActive;
uniform float uDay;
uniform vec4 uL[${MAXL}];   // x, y, rx, ry (CSS px)
uniform vec4 uK[${MAXL}];   // intensity, kind, angle (ray: width), spare (ray: aberration)
uniform sampler2D uMask;
uniform float uHasMask;
out vec4 o;
${COMMON}

// The plate. Broad cockle, scraped mid-tones and the rocker's burr (three rocked directions, about 2 px pits).
float burr(vec2 q){
  return (vnoise(q * 0.55) + vnoise(rot(1.05) * q * 0.47 + 7.0) + vnoise(rot(2.1) * q * 0.51 + 13.0)) / 3.0;
}
float hgt(vec2 q, float flt){
  float h = fbm(q / 460.0, 3) * 9.0 + vnoise(q / 41.0) * 1.6 + burr(q) * 1.15;
  return h * (1.0 - flt);
}
vec3 lampCol(){ return toLinear(vec3(1.0, 0.70, 0.40)); }

void main(){
  vec2 q = vec2(gl_FragCoord.x, uTarget.y - gl_FragCoord.y) / uDpr;     // CSS px, top-left
  float m = uHasMask > 0.5 ? smoothstep(0.04, 0.5, texture(uMask, q / uCss).r) : 0.0;   // 1 = burnished well behind words
  float flt = smoothstep(0.0, 0.85, m) * 0.97;
  float h0 = hgt(q, flt), hx = hgt(q + vec2(1.0, 0.0), flt), hy = hgt(q + vec2(0.0, 1.0), flt);
  vec3 n = normalize(vec3(-(hx - h0) * 0.9, -(hy - h0) * 0.9, 1.0));
  float grain = burr(q * 0.6);

  // ---------- night ----------
  vec3 dye = toLinear(vec3(0.062, 0.074, 0.180));          // indigo, the Blue Qur'an's ground, in shadow
  vec3 fillDir = normalize(vec3(0.55, -0.65, 0.55));       // cold fill from the far side (the window's moon)
  vec3 night = dye * (0.55 + 0.75 * max(dot(n, fillDir), 0.0));
  float lampSum = 0.0;
  for (int i = 0; i < ${MAXL}; i++){
    vec4 L = uL[i], K = uK[i]; float I = K.x; if (I <= 0.0) continue;
    int kind = int(K.y + 0.5);
    vec2 d = (q - L.xy) / max(L.zw, vec2(1.0));
    float r = length(d);
    if (kind == 0 || kind == 1 || kind == 5){
      // lamp / flame / burning point: a shaded source above the plate, low enough to rake
      float flick = kind == 1 ? 1.0 + 0.05 * sin(uTime * 11.0) + 0.035 * sin(uTime * 17.3 + 1.7) : 1.0;
      float pen = kind == 1 ? 0.75 : 0.42;
      float cone = smoothstep(1.0, 1.0 - pen, r);                        // the shade's edge: a real penumbra
      float fall = 1.0 / (1.0 + sq(r * 1.7));
      vec3 lp = vec3(L.xy, (kind == 5 ? 0.18 : 0.42) * min(L.z, L.w));
      vec3 ld = normalize(vec3(lp.xy - q, lp.z));
      float dif = max(dot(n, ld), 0.0);
      vec3 col = kind == 1 ? toLinear(vec3(1.0, 0.62, 0.30)) : lampCol();
      float E = I * flick * cone * fall;
      night += col * E * (0.16 + 1.25 * pow(dif, 1.4)) * 0.30;
      night += col * I * 0.035 * exp(-r * r * 0.55);                    // warm bounce beyond the cone
      if (kind == 5) night += toLinear(vec3(1.0, 0.82, 0.55)) * I * (exp(-r * r * 220.0) * 2.2 + exp(-r * r * 26.0) * 0.30);
      lampSum += E;
    } else if (kind == 2){
      // moon: cold, broad, parallel; lit from high on the right, with a faint corona
      float pool = smoothstep(1.0, 0.55, r);
      vec3 md = normalize(vec3(0.45, -0.55, 0.70));
      float dif = max(dot(n, md), 0.0);
      vec3 mc = toLinear(vec3(0.70, 0.79, 0.95));
      night += mc * I * pool * (0.10 + 1.6 * pow(dif, 1.6)) * 0.30;      // parallel light: relief reads as silver
      night += mc * I * 0.020 * exp(-sq((r - 1.05) * 5.0));             // the corona at the pool's rim
    } else if (kind == 3){
      // slit: a hard-edged blade of light, dispersed at its edges into a spectrum
      vec2 p = rot(-K.z) * (q - L.xy);
      float w = max(L.w, 1.0), across = abs(p.y);
      float along = smoothstep(1.0, 0.55, abs(p.x) / max(L.z, 1.0));
      float core = 1.0 - smoothstep(w - 1.2, w + 1.2, across);
      vec3 spec = vec3(smoothstep(w + 7.0, w + 2.0, across) - smoothstep(w + 2.0, w - 0.5, across),
                       smoothstep(w + 5.0, w + 1.0, across) - smoothstep(w + 1.0, w - 1.5, across),
                       smoothstep(w + 3.0, w + 0.0, across) - smoothstep(w + 0.0, w - 2.5, across));
      vec3 bd = normalize(vec3(cos(K.z), sin(K.z), 0.35));
      float dif = max(dot(n, bd), 0.0);
      night += toLinear(vec3(0.90, 0.89, 0.98)) * I * along * core * (0.45 + 1.4 * dif) * 0.55;
      night += toLinear(vec3(1.0, 0.75, 1.0)) * max(spec, 0.0) * I * along * 0.30;
      night += toLinear(vec3(0.80, 0.80, 0.95)) * I * along * 0.05 * exp(-sq(across / (w * 6.0 + 12.0)));   // scatter in the air of the blade
    } else if (kind == 6 || kind == 7){
      // a ray to a burning point: a beam narrowing as it goes, so it grows brighter (the same light in less width);
      // aberration splits it into its colours, which is what a contested focus looks like
      vec2 A0 = L.xy, ab = L.zw - L.xy; float len = max(length(ab), 1.0);
      vec2 u = ab / len, nr = vec2(-u.y, u.x);
      float t = dot(q - A0, u) / len, ac = dot(q - A0, nr);
      float inside = smoothstep(-0.03, 0.05, t) * smoothstep(1.03, 0.985, t);
      float tc = clamp(t, 0.0, 1.0), w = mix(max(K.z, 2.0), 1.6, tc), conc = max(K.z, 2.0) / w, ab2 = K.w * tc;
      vec3 prof = vec3(exp(-sq((ac - ab2) / w)), exp(-sq(ac / w)), exp(-sq((ac + ab2) / w)));
      vec3 rc = kind == 6 ? toLinear(vec3(1.0, 0.80, 0.52)) : toLinear(vec3(0.45, 0.90, 0.70));
      vec3 bd = normalize(vec3(u, 0.45)); float dif = max(dot(n, bd), 0.0);
      night += rc * prof * I * inside * (0.05 + 0.075 * sqrt(conc)) * (0.6 + 0.8 * dif);
      night += rc * I * inside * 0.018 * exp(-sq(ac / (w * 3.5 + 10.0)));                 // the beam in the dust
    } else if (kind == 4){
      // phosphor: the plate's own grains holding light, sea-green, densest at the centre
      float pool = smoothstep(1.0, 0.15, r);
      float g = smoothstep(0.66, 0.80, grain) * (0.6 + 0.4 * vnoise(q / 9.0));
      night += toLinear(vec3(0.42, 0.86, 0.66)) * I * pool * (0.02 + 0.32 * g);
    }
  }
  night = mix(night, night * vec3(1.0, 0.96, 0.92), 0.0);
  // the burnished well: lamp-black #15120E under the lamp, indigo-black away from it; flat, never animated
  // Round two: the well is not a hole. The light carries on behind the words in its own hue, held down to a
  // ceiling luminance (Y <= 0.020, so body text keeps >= 7:1 and labels >= 4.5:1), like a lamp seen through a hand.
  vec3 wellBase = mix(toLinear(vec3(0.050, 0.055, 0.115)), toLinear(vec3(0.0824, 0.0706, 0.0549)), smoothstep(0.02, 0.35, lampSum));
  float Yn = dot(night, vec3(0.2126, 0.7152, 0.0722));
  vec3 held = night * min(1.0, 0.020 / max(Yn, 1e-5));
  vec3 wellN = max(wellBase * 0.8, held * 0.92);
  wellN *= min(1.0, 0.020 / max(dot(wellN, vec3(0.2126, 0.7152, 0.0722)), 1e-5));

  // ---------- day ----------
  vec3 lime = toLinear(vec3(0.905, 0.890, 0.855));
  vec3 win = normalize(vec3(-0.85, -0.25, 0.48));          // north light raking from a window on the left
  float dd = max(dot(n, win), 0.0);
  vec2 s = q / uCss;
  // the window's light on the wall: a skewed rectangle with a cross of glazing bars, soft-edged (penumbra)
  vec2 wq = vec2(s.x + s.y * 0.32, s.y);
  float pane = smoothstep(-0.02, 0.10, wq.x) * smoothstep(0.86, 0.70, wq.x) * smoothstep(-0.04, 0.08, wq.y) * smoothstep(1.06, 0.90, wq.y);
  float bars = 1.0 - 0.55 * (1.0 - smoothstep(0.004, 0.011, abs(wq.x - 0.40))) - 0.55 * (1.0 - smoothstep(0.006, 0.016, abs(wq.y - 0.46)));
  // the sash's shadow: the bars of the window fall across the wall as two soft dark lines inside the pane
  vec3 day = lime * (0.66 + 0.24 * dd) + toLinear(vec3(1.0, 0.985, 0.95)) * 0.24 * pane * bars;
  for (int i = 0; i < ${MAXL}; i++){
    vec4 L = uL[i], K = uK[i]; float I = K.x; if (I <= 0.0) continue;
    int kind = int(K.y + 0.5);
    vec2 d = (q - L.xy) / max(L.zw, vec2(1.0)); float r = length(d);
    if (kind == 0 || kind == 1){ day *= 1.0 - 0.10 * I * smoothstep(1.0, 0.45, r) * vec3(0.9, 1.0, 1.15); }
    else if (kind == 5){
      // by day a burning point is what it is: sunlight gathered by a lens, a hot spot with the lens's shade around it
      day *= 1.0 - 0.16 * I * smoothstep(0.9, 0.15, r) * smoothstep(0.0, 0.12, r);
      day += toLinear(vec3(1.0, 0.86, 0.58)) * I * (exp(-r * r * 260.0) * 1.4 + exp(-r * r * 30.0) * 0.10);
    } else if (kind == 6 || kind == 7){
      vec2 A0 = L.xy, ab = L.zw - L.xy; float len = max(length(ab), 1.0); vec2 u = ab / len, nr = vec2(-u.y, u.x);
      float t = dot(q - A0, u) / len, ac = dot(q - A0, nr), inside = smoothstep(-0.03, 0.05, t) * smoothstep(1.03, 0.985, t);
      float tc = clamp(t, 0.0, 1.0), w = mix(max(K.z, 2.0), 1.6, tc), ab2 = K.w * tc;
      vec3 prof = vec3(exp(-sq((ac - ab2) / w)), exp(-sq(ac / w)), exp(-sq((ac + ab2) / w)));
      vec3 rc = kind == 6 ? toLinear(vec3(1.0, 0.88, 0.62)) : toLinear(vec3(0.62, 0.95, 0.80));
      day += rc * prof * I * inside * (0.05 + 0.05 * sqrt(max(K.z, 2.0) / w));
      day *= 1.0 - 0.06 * I * inside * exp(-sq(ac / (w * 4.0 + 14.0))) * (1.0 - prof.g);   // the beam's edge is a little shade
    }
    else if (kind == 2){ day *= mix(vec3(1.0), vec3(0.88, 0.93, 1.05), I * smoothstep(1.0, 0.5, r)); }
    else if (kind == 3){
      vec2 p = rot(-K.z) * (q - L.xy); float w = max(L.w, 1.0), across = abs(p.y);
      float along = smoothstep(1.0, 0.55, abs(p.x) / max(L.z, 1.0));
      float core = 1.0 - smoothstep(w - 1.2, w + 1.2, across);
      vec3 spec = vec3(smoothstep(w + 7.0, w + 2.0, across) - smoothstep(w + 2.0, w - 0.5, across),
                       smoothstep(w + 5.0, w + 1.0, across) - smoothstep(w + 1.0, w - 1.5, across),
                       smoothstep(w + 3.0, w + 0.0, across) - smoothstep(w + 0.0, w - 2.5, across));
      day += vec3(0.12) * I * along * core;
      day *= 1.0 - 0.28 * I * along * max(vec3(1.0) - max(spec, 0.0) * 3.0, 0.0) * (smoothstep(w + 7.0, w + 1.0, across) - core) ;
    } else if (kind == 4){
      float g = smoothstep(0.66, 0.80, grain);
      day *= 1.0 - I * smoothstep(1.0, 0.2, r) * g * vec3(0.30, 0.10, 0.20);
    }
  }
  vec3 wellD = toLinear(vec3(0.863, 0.843, 0.792));        // #DCD7CA, the shade behind the words

  vec3 cN = mix(night, wellN, smoothstep(0.0, 1.0, m));
  vec3 cD = mix(day, wellD, smoothstep(0.0, 1.0, m));
  vec3 c = toSrgb(mix(cN, cD, uDay));
  c += deband(gl_FragCoord.xy);
  o = vec4(c, 1.0);
}`;

export function createGround(canvas) {
  const gl = canvas.getContext('webgl2', { antialias: false, alpha: false, preserveDrawingBuffer: true });
  if (!gl) { canvas.style.background = '#15120E'; return { set() { }, day() { }, snapDay() { }, wells() { }, lights: () => [] }; }
  const sh = (t, s) => { const x = gl.createShader(t); gl.shaderSource(x, s); gl.compileShader(x); if (!gl.getShaderParameter(x, gl.COMPILE_STATUS)) console.warn(gl.getShaderInfoLog(x)); return x; };
  const pr = gl.createProgram(); gl.attachShader(pr, sh(gl.VERTEX_SHADER, VS)); gl.attachShader(pr, sh(gl.FRAGMENT_SHADER, FS)); gl.linkProgram(pr); gl.useProgram(pr);
  const b = gl.createBuffer(); gl.bindBuffer(gl.ARRAY_BUFFER, b); gl.bufferData(gl.ARRAY_BUFFER, new Float32Array([-1, -1, 3, -1, -1, 3]), gl.STATIC_DRAW);
  const loc = gl.getAttribLocation(pr, 'p'); gl.enableVertexAttribArray(loc); gl.vertexAttribPointer(loc, 2, gl.FLOAT, false, 0, 0);
  const U = n => gl.getUniformLocation(pr, n);
  const u = { css: U('uCss'), target: U('uTarget'), dpr: U('uDpr'), day: U('uDay'), time: U('uTime'), seed: U('uSeed'), L: U('uL'), K: U('uK'), mask: U('uMask'), hasMask: U('uHasMask') };
  const tex = gl.createTexture(); gl.bindTexture(gl.TEXTURE_2D, tex);
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR); gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR);
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE); gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
  gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, 1, 1, 0, gl.RGBA, gl.UNSIGNED_BYTE, new Uint8Array([0, 0, 0, 255]));
  gl.uniform1i(u.mask, 0); gl.uniform1f(u.seed, 7);
  let hasMask = 0;
  let cur = [], target = [], from = [], t0 = 0, dur = 1, dayV = 0, dayT = 0, dirty = true;
  const KN = k => typeof k === 'number' ? k : (KIND[k] ?? 0);
  const norm = ls => { const a = ls.slice(0, MAXL).map(l => ({ x: l.x, y: l.y, rx: l.rx, ry: l.ry ?? l.rx, i: l.i ?? 1, kind: KN(l.kind), a: l.a ?? 0, b: l.b ?? 0 })); while (a.length < MAXL) a.push({ x: 0, y: 0, rx: 1, ry: 1, i: 0, kind: 0, a: 0, b: 0 }); return a; };
  const reduced = matchMedia('(prefers-reduced-motion: reduce)').matches;
  function resize() {
    const dpr = Math.min(devicePixelRatio || 1, 2);
    canvas.width = Math.round(innerWidth * dpr); canvas.height = Math.round(innerHeight * dpr); dirty = true;
  }
  addEventListener('resize', resize); resize();
  function draw(now) {
    const dpr = canvas.width / innerWidth;
    gl.viewport(0, 0, canvas.width, canvas.height);
    gl.uniform2f(u.css, innerWidth, innerHeight); gl.uniform2f(u.target, canvas.width, canvas.height); gl.uniform1f(u.dpr, dpr);
    gl.uniform1f(u.day, dayV); gl.uniform1f(u.time, reduced ? 0 : now / 1000); gl.uniform1f(u.hasMask, hasMask);
    const L = new Float32Array(MAXL * 4), K = new Float32Array(MAXL * 4);
    cur.forEach((l, k) => { L.set([l.x, l.y, l.rx, l.ry], k * 4); K.set([l.i, l.kind, l.a, l.b], k * 4); });
    gl.uniform4fv(u.L, L); gl.uniform4fv(u.K, K);
    gl.activeTexture(gl.TEXTURE0); gl.bindTexture(gl.TEXTURE_2D, tex);
    gl.drawArrays(gl.TRIANGLES, 0, 3);
  }
  function frame(now) {
    let busy = false;
    if (t0) {
      const t = Math.min(1, (now - t0) / dur), e = t < .5 ? 2 * t * t : 1 - Math.pow(-2 * t + 2, 2) / 2;
      cur = target.map((b, k) => { const a = from[k]; const kind = b.i > 0 ? b.kind : a.kind, sameKind = a.kind === b.kind || a.i === 0 || b.i === 0;
        const ai = sameKind ? a.i : a.i * Math.max(0, 1 - 2 * e), bi = sameKind ? b.i : b.i * Math.max(0, 2 * e - 1);
        return { x: a.i ? a.x + (b.x - a.x) * e : b.x, y: a.i ? a.y + (b.y - a.y) * e : b.y, rx: a.i ? a.rx + (b.rx - a.rx) * e : b.rx, ry: a.i ? a.ry + (b.ry - a.ry) * e : b.ry,
          i: ai + (bi - ai) * e, kind: sameKind ? kind : (e < .5 ? a.kind : b.kind), a: a.a + (b.a - a.a) * e, b: a.b + (b.b - a.b) * e }; });
      if (t >= 1) t0 = 0; busy = true;
    }
    if (Math.abs(dayV - dayT) > .001) { dayV += (dayT - dayV) * .12; if (Math.abs(dayV - dayT) < .002) dayV = dayT; busy = true; }
    const flame = !reduced && cur.some(l => l.i > 0 && l.kind === 1);
    if (busy || dirty || flame) { draw(now); dirty = false; }
    requestAnimationFrame(frame);
  }
  requestAnimationFrame(frame);
  return {
    set(lights, ms = 700) { from = cur.length ? cur : norm([]); target = norm(lights); if (!ms) { cur = target; t0 = 0; dirty = true; } else { t0 = performance.now(); dur = ms; } },
    day(on) { dayT = on ? 1 : 0; },
    snapDay(on) { dayT = dayV = on ? 1 : 0; dirty = true; },
    // the wells: a canvas (any size, stretched over the window) whose red channel is 1 where the plate is burnished
    wells(cv) { gl.bindTexture(gl.TEXTURE_2D, tex); gl.pixelStorei(gl.UNPACK_FLIP_Y_WEBGL, false); gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, gl.RGBA, gl.UNSIGNED_BYTE, cv); hasMask = 1; dirty = true; },
    lights: () => cur
  };
}
