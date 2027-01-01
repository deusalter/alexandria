// Mordant's colour: watercolour painted by one shared WebGL2 context and handed to ordinary canvases.
// Pigment pools at the wet edge, settles in the tooth of the paper, runs back, and lies over other colour as a glaze.
//
//   Each job: { x, y, w, h,              the part of the sheet this canvas shows, in CSS pixels
//     dpr, night, seed, sheet: [r, g, b],
//     layers: [{ color: [r, g, b], night, edge, gran, dens, soft, bloom, wob, seed,
//                blobs: [[cx, cy, half width, half height, falloff, turn, strength], …] }] }
//
//   Wash.away([what, …], done, options)  the same without holding the page still: making a context and drawing wait for
//                                        the graphics card, which may be busy with something else for seconds.
//                                        done(pictures) comes later, or never without WebGL2. Returns how to call it off.
//                                        With bare: true only the colour comes, without the sheet it was laid on.
//                                        options.wanted() skips obsolete work. options.failed() can draw a flat fill.

const NOISE = `
float hash(vec2 p){ uvec2 q=uvec2(ivec2(p))*uvec2(1597334673u,3812015801u); uint n=(q.x^q.y)*1597334673u; return float(n>>8)*(1./16777215.); }
float vnoise(vec2 p){ vec2 i=floor(p), f=fract(p); f=f*f*(3.-2.*f);
  return mix(mix(hash(i),hash(i+vec2(1,0)),f.x), mix(hash(i+vec2(0,1)),hash(i+vec2(1,1)),f.x), f.y); }
float fbm(vec2 p){ float a=.5,s=0.; for(int i=0;i<4;i++){ s+=a*vnoise(p); p=p*2.03+vec2(17.1,9.2); a*=.5; } return s/.9375; }
float fbm3(vec2 p){ return (vnoise(p)*.5+vnoise(p*2.03+vec2(17.1,9.2))*.3+vnoise(p*4.1+vec2(3.3,41.7))*.2); }
float tooth(vec2 p){ return fbm3(p*.21)*.66 + vnoise(p*.93+vec2(7.7,1.3))*.34; }
`;

const VS_QUAD = `#version 300 es
layout(location=0) in vec2 aPos; void main(){ gl_Position=vec4(aPos,0.,1.); }`;

const VS_BLOB = `#version 300 es
layout(location=0) in vec2 aCorner;
layout(location=1) in vec4 aGeom;   // cx, cy, hx, hy  (css px, tile space)
layout(location=2) in vec2 aFall;   // falloff radius, rotation
layout(location=3) in vec4 aW;      // channel weights
uniform vec2 uRes;
out vec2 vLocal; out vec4 vW; out vec2 vHalf; out float vR;
void main(){
  float r=aFall.x; float c=cos(aFall.y), s=sin(aFall.y);
  vec2 l=aCorner*(aGeom.zw+r);
  vLocal=l; vHalf=aGeom.zw; vR=r; vW=aW;
  vec2 p=aGeom.xy+vec2(c*l.x-s*l.y, s*l.x+c*l.y);
  vec2 ndc=p/uRes*2.-1.;
  gl_Position=vec4(ndc.x,-ndc.y,0.,1.);
}`;
const FS_BLOB = `#version 300 es
precision highp float; in vec2 vLocal; in vec4 vW; in vec2 vHalf; in float vR; out vec4 o;
void main(){ vec2 q=abs(vLocal)-vHalf; float d=length(max(q,0.)); float t=clamp(1.-d/vR,0.,1.); o=vW*(t*t*(3.-2.*t)); }`;

const FS_PAPER = `#version 300 es
precision highp float; out vec4 o;
uniform vec2 uOrigin; uniform float uDpr; uniform float uH; uniform int uNight;
uniform vec3 uSheet; uniform vec4 uPlate[6]; uniform vec3 uTone[6]; uniform int uNP;
uniform vec4 uCalm[4]; uniform int uNC;
${NOISE}
float sdBox(vec2 p, vec4 r){ vec2 c=(r.xy+r.zw)*.5, h=(r.zw-r.xy)*.5; vec2 q=abs(p-c)-h; return length(max(q,0.))+min(max(q.x,q.y),0.); }
void main(){
  vec2 p=vec2(gl_FragCoord.x, uH-gl_FragCoord.y)/uDpr+uOrigin;
  float t=tooth(p);
  float calm=0.;
  for(int i=0;i<4;i++){ if(i>=uNC) break; float d=sdBox(p,uCalm[i]); calm=max(calm,1.-smoothstep(-30.,24.,d)); }
  vec3 col=uSheet;
  float amp = uNight==1 ? .045 : .026;
  float fib = uNP==0 ? 0. : vnoise(vec2(p.x*.05+fbm(p*.01)*4., p.y*.9))*.5 + vnoise(p*vec2(.9,.06))*.5;   // long fibres, only seen on a plate
  for(int i=0;i<6;i++){ if(i>=uNP) break;
    float d=sdBox(p,uPlate[i]);
    float inside=1.-smoothstep(-.6,.6,d);
    vec3 tone=uTone[i];
    if(uNight==1){
      float streak=vnoise(vec2(p.x*.012, p.y*.6))*.6+vnoise(vec2(p.x*.05,p.y*1.7))*.4;       // burnisher streaks in copper
      tone*= .9+.2*streak*(1.-calm*.75);
      tone+= vec3(.045,.028,.016)*fbm(p*.004+3.)*(1.-calm*.6);
      float bev=smoothstep(2.6,.8,abs(d+1.6));                                              // the bevel catches the lamp
      tone=mix(tone, vec3(.62,.40,.24), bev*.55);
    } else {
      float lip=smoothstep(3.,0.,abs(d+1.2));                                                // plate-mark: a pressed lip
      tone*=1.-.085*lip;
      tone*=1.-.03*smoothstep(-26.,0.,d);                                                    // plate tone gathers at the edge
      tone*=1.-.016*(fib-.5)*(1.-calm);
    }
    col=mix(col,tone,inside);
    if(uNight==0){ float out_=smoothstep(4.,0.,d)*step(0.,d); col*=1.+.022*out_; }
  }
  col*=1.-amp*(t-.5)*2.*(1.-calm);
  o=vec4(col,1.);
}`;

const FS_COMP = `#version 300 es
precision highp float; out vec4 o;
uniform sampler2D uField; uniform vec2 uRes; uniform vec2 uOrigin; uniform float uDpr; uniform float uH;
uniform vec3 uK[4]; uniform vec4 uP[4]; uniform vec4 uQ[4]; uniform float uSeed; uniform int uNight;
uniform vec4 uBurn[6]; uniform int uNB;
${NOISE}
float sdB(vec2 p, vec4 r){ vec2 c=(r.xy+r.zw)*.5, h=(r.zw-r.xy)*.5; vec2 q=abs(p-c)-h; return length(max(q,0.))+min(max(q.x,q.y),0.); }
void main(){
  vec2 lp=vec2(gl_FragCoord.x, uH-gl_FragCoord.y)/uDpr;      // tile-local css px
  vec2 p=lp+uOrigin;
  float t=tooth(p);
  float bu=0.;                                                // burnished: scraped flat under the words, grain kept in the border band
  for(int i=0;i<6;i++){ if(i>=uNB) break; bu=max(bu, smoothstep(0.,-16.,sdB(p,uBurn[i]))); }
  vec3 absorb=vec3(0.); vec3 acc=vec3(0.); float A=0.;
  for(int c=0;c<4;c++){
    float edge=uP[c].x, gran=uP[c].y, dens=uP[c].z, soft=uP[c].w;
    float bloom=uQ[c].x, wob=uQ[c].y, sd=uQ[c].z;
    if(dens<=0.) continue;
    vec2 pc=p+vec2(sd*53.7+uSeed, -sd*31.3-uSeed*.7);
    vec2 warp=(vec2(fbm(pc*.017), fbm(pc*.017+vec2(31.4,7.7)))-.5)*wob*2.;
    warp+=(vec2(vnoise(pc*.11), vnoise(pc*.11+19.))-.5)*wob*.22;
    vec2 q=(lp+warp)/uRes; q.y=1.-q.y;
    vec4 F=texture(uField,q);
    float f = c==0?F.r : c==1?F.g : c==2?F.b : F.a;
    float e=f+((fbm(pc*.055)-.5)*.26+(t-.5)*.34)*(1.-bu);
    float cov=smoothstep(.5-soft,.5+soft,e);
    float ring=cov*(1.-smoothstep(.5+soft,.5+soft+.17,e));
    float pool=mix(fbm(pc*.0105+3.3),.56,bu);
    float back=smoothstep(.05,0.,abs(e-(1.02+(fbm(pc*.026+8.)-.5)*.95)));
    float d=cov*dens*(.66+.68*pool)+(edge*ring+bloom*back*cov)*(1.-bu);
    d*=1.+gran*(1.-bu)*((.5-t)*2.4);
    d=max(d,0.);
    if(uNight==1){
      float ret=mix(abs(fbm(pc*.09)-.5)*2.,.5,bu);                      // reticulated colour-printing
      float a=clamp(d*.85*(.72+.5*ret),0.,.93);
      acc=acc*(1.-a)+uK[c]*a; A=A*(1.-a)+a;
    } else absorb+=uK[c]*d;
  }
  if(uNight==1) o=vec4(acc,A); else o=vec4(exp(-absorb),1.);
}`;

let gl, cv, beside = null, seen = 0, made = false, none = false, spoilt = false, progBlob, progPaper, progComp, quadVAO, blobVAO, instBuf, fbo, fieldTex, fieldW = 0, fieldH = 0, floatOK = false;
const U = {};

function compile(vs, fs) {
  const p = gl.createProgram();
  for (const [type, src] of [[gl.VERTEX_SHADER, vs], [gl.FRAGMENT_SHADER, fs]]) {
    const s = gl.createShader(type); gl.shaderSource(s, src); gl.compileShader(s); gl.attachShader(p, s);
  }
  gl.linkProgram(p); return p;
}
function check(p) { if (!gl.getProgramParameter(p, gl.LINK_STATUS) && !gl.isContextLost()) throw new Error('wash: ' + [gl.getProgramInfoLog(p), ...gl.getAttachedShaders(p).map((s) => gl.getShaderInfoLog(s))].filter(Boolean).join(' ')); }
function loc(p, names) { const o = {}; for (const n of names) o[n] = gl.getUniformLocation(p, n); return o; }

// The first time, the graphics card has to be told how the colours are mixed, which can take seconds. It does that beside the
// page, as long as nobody asks whether it came out well: that waits for it. Where it cannot say that it is done, it does one
// after another, with a breath for the page in between.
const MAKE = [() => { progBlob = compile(VS_BLOB, FS_BLOB); }, () => { progPaper = compile(VS_QUAD, FS_PAPER); }, () => { progComp = compile(VS_QUAD, FS_COMP); }];
function begin() {
  if (spoilt) return false; if (gl && !gl.isContextLost()) return true;
  fieldW = fieldH = seen = 0; made = false; progBlob = progPaper = progComp = null;
  cv = new OffscreenCanvas(1, 1);
  gl = cv.getContext('webgl2', { alpha: false, antialias: false, preserveDrawingBuffer: true, premultipliedAlpha: false });
  if (!gl || gl.isContextLost()) { gl = null; return false; }
  floatOK = !!gl.getExtension('EXT_color_buffer_float') || !!gl.getExtension('EXT_color_buffer_half_float');
  beside = gl.getExtension('KHR_parallel_shader_compile');
  for (const make of beside ? MAKE : MAKE.slice(0, 1)) make();
  return true;
}
const all = () => [progBlob, progPaper, progComp], mixed = () => (beside ? all().every((p) => gl.getProgramParameter(p, beside.COMPLETION_STATUS_KHR)) : seen === 3);
/** Whether a wash can be painted without a wait, or never. */
const ready = () => none || (!!gl && !gl.isContextLost() && (made || mixed()));
/** Whether these came out well. If not, nothing is painted with the card any more, and the boards are filled flat. */
function sound(...programs) { try { programs.forEach(check); return true; } catch (e) { console.error(e); spoilt = true; return false; } }
let waiting = null;
/** Calls back when that is so. */
function soon(fn) {
  if (waiting) { waiting.push(fn); return; } waiting = [fn];
  const look = () => {
    const begun = gl && !gl.isContextLost(); none = !begin(); if (begun && !none && !made && !beside && seen < 3 && sound(all()[seen]) && ++seen < 3) MAKE[seen](); none ||= spoilt;
    if (!ready()) { setTimeout(look, 40); return; } const now = waiting; waiting = null; for (const f of now) f();
  };
  if (globalThis.requestIdleCallback) globalThis.requestIdleCallback(look, { timeout: 500 }); else setTimeout(look);
}
function init() {
  if (!begin()) return false; if (made) return true;
  all().forEach((p, i) => { if (!p) MAKE[i](); }); if (!sound(...all())) return false;
  U.blob = loc(progBlob, ['uRes']);
  U.paper = loc(progPaper, ['uOrigin', 'uDpr', 'uH', 'uNight', 'uSheet', 'uPlate', 'uTone', 'uNP', 'uCalm', 'uNC']);
  U.comp = loc(progComp, ['uField', 'uRes', 'uOrigin', 'uDpr', 'uH', 'uK', 'uP', 'uQ', 'uSeed', 'uNight', 'uBurn', 'uNB']);
  quadVAO = gl.createVertexArray(); gl.bindVertexArray(quadVAO);
  const qb = gl.createBuffer(); gl.bindBuffer(gl.ARRAY_BUFFER, qb);
  gl.bufferData(gl.ARRAY_BUFFER, new Float32Array([-1, -1, 1, -1, -1, 1, 1, 1]), gl.STATIC_DRAW);
  gl.enableVertexAttribArray(0); gl.vertexAttribPointer(0, 2, gl.FLOAT, false, 0, 0);
  blobVAO = gl.createVertexArray(); gl.bindVertexArray(blobVAO);
  gl.bindBuffer(gl.ARRAY_BUFFER, qb); gl.enableVertexAttribArray(0); gl.vertexAttribPointer(0, 2, gl.FLOAT, false, 0, 0);
  instBuf = gl.createBuffer(); gl.bindBuffer(gl.ARRAY_BUFFER, instBuf);
  const st = 40;
  gl.enableVertexAttribArray(1); gl.vertexAttribPointer(1, 4, gl.FLOAT, false, st, 0); gl.vertexAttribDivisor(1, 1);
  gl.enableVertexAttribArray(2); gl.vertexAttribPointer(2, 2, gl.FLOAT, false, st, 16); gl.vertexAttribDivisor(2, 1);
  gl.enableVertexAttribArray(3); gl.vertexAttribPointer(3, 4, gl.FLOAT, false, st, 24); gl.vertexAttribDivisor(3, 1);
  gl.bindVertexArray(null);
  fbo = gl.createFramebuffer(); fieldTex = gl.createTexture();
  return made = true;
}

// The sheet with its tooth and its plates.
function paper(o, dpr, W, H, night, sheet) {
  gl.useProgram(progPaper); gl.bindVertexArray(quadVAO);
  gl.uniform2f(U.paper.uOrigin, o.x, o.y); gl.uniform1f(U.paper.uDpr, dpr); gl.uniform1f(U.paper.uH, H); gl.uniform1i(U.paper.uNight, night);
  gl.uniform3fv(U.paper.uSheet, sheet);
  const plates = (o.plates || []).slice(0, 6), pr = new Float32Array(24), pt = new Float32Array(18);
  plates.forEach((p, i) => { pr.set([p.x0, p.y0, p.x1, p.y1], i * 4); pt.set(p.tone || (night ? [0.11, 0.082, 0.07] : [0.958, 0.952, 0.928]), i * 3); });
  gl.uniform4fv(U.paper.uPlate, pr); gl.uniform3fv(U.paper.uTone, pt); gl.uniform1i(U.paper.uNP, plates.length);
  const calm = (o.calm || []).slice(0, 4), cr = new Float32Array(16);
  calm.forEach((c, i) => cr.set([c.x0, c.y0, c.x1, c.y1], i * 4));
  gl.uniform4fv(U.paper.uCalm, cr); gl.uniform1i(U.paper.uNC, calm.length);
  gl.drawArrays(gl.TRIANGLE_STRIP, 0, 4);
}

function ensureField(w, h) {
  if (w === fieldW && h === fieldH) return;
  fieldW = w; fieldH = h;
  gl.bindTexture(gl.TEXTURE_2D, fieldTex);
  if (floatOK) gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA16F, w, h, 0, gl.RGBA, gl.HALF_FLOAT, null);
  else gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA8, w, h, 0, gl.RGBA, gl.UNSIGNED_BYTE, null);
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR); gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR);
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE); gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
  gl.bindFramebuffer(gl.FRAMEBUFFER, fbo);
  gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0, gl.TEXTURE_2D, fieldTex, 0);
  gl.bindFramebuffer(gl.FRAMEBUFFER, null);
}

const DEF = { edge: 0.55, gran: 0.5, dens: 0.8, soft: 0.035, bloom: 0.18, wob: 9 };
const absorb = (c) => c.map((v) => -Math.log(Math.max(0.03, Math.min(0.995, v))));
const nightOf = (c) => { const l = 0.3 * c[0] + 0.59 * c[1] + 0.11 * c[2]; return c.map((v) => Math.min(1, (v * 0.86 + l * 0.14) * 0.78 + 0.05)); };

// Where a layer can leave colour, in CSS pixels of the tile. Nothing is worked out elsewhere: without a graphics card
// that takes seconds, and the page stands still meanwhile.
function reachOf(b, l, o) {
  const pad = (l.wob ?? DEF.wob) * 1.2 + 4, r = Math.max(1, b[4]), c = Math.abs(Math.cos(b[5] || 0)), s = Math.abs(Math.sin(b[5] || 0)), x = c * (b[2] + r) + s * (b[3] + r) + pad, y = s * (b[2] + r) + c * (b[3] + r) + pad;
  const box = [Math.max(0, b[0] - o.x - x), Math.max(0, b[1] - o.y - y), Math.min(o.w, b[0] - o.x + x), Math.min(o.h, b[1] - o.y + y)]; return box[0] < box[2] && box[1] < box[3] ? box : null;
}
// Boxes that meet become one, so that no pixel is painted twice. Each knows which layers reach into it.
function apart(boxes) {
  const out = [];
  for (let b of boxes) { for (let i = 0; i < out.length; i++) { const a = out[i]; if (a.box[0] > b.box[2] || b.box[0] > a.box[2] || a.box[1] > b.box[3] || b.box[1] > a.box[3]) continue; b = { box: [Math.min(a.box[0], b.box[0]), Math.min(a.box[1], b.box[1]), Math.max(a.box[2], b.box[2]), Math.max(a.box[3], b.box[3])], in: new Set([...a.in, ...b.in]) }; out.splice(i, 1); i = -1; } out.push(b); }
  return out;
}

// Measure a strip on the card, not the time it takes to submit it.
// After typing, let the compositor use the card between strips of colour.
async function finishStrip() {
  const fence = gl.fenceSync(gl.SYNC_GPU_COMMANDS_COMPLETE, 0);
  if (!fence) return;
  gl.flush();
  try {
    if (globalThis.scheduler?.yield) await globalThis.scheduler.yield();
    while (gl.clientWaitSync(fence, 0, 0) === gl.TIMEOUT_EXPIRED) {
      await new Promise(done => setTimeout(done, 2));
    }
  } finally { gl.deleteSync(fence); }
}
async function draw(o) {
  if (!init()) return false;
  const dpr = o.dpr || 1, W = Math.max(1, Math.round(o.w * dpr)), H = Math.max(1, Math.round(o.h * dpr));
  if (cv.width !== W || cv.height !== H) { cv.width = W; cv.height = H; }
  const night = o.night ? 1 : 0;
  gl.disable(gl.DEPTH_TEST); gl.disable(gl.SCISSOR_TEST);
  // 1. paper; when only the colour is wanted, one even tone to lay it on
  gl.bindFramebuffer(gl.FRAMEBUFFER, null); gl.viewport(0, 0, W, H); gl.disable(gl.BLEND);
  const sheet = o.sheet || (night ? [0.075, 0.058, 0.05] : [0.969, 0.965, 0.945]);
  if (o.bare) { gl.clearColor(...sheet, 1); gl.clear(gl.COLOR_BUFFER_BIT); } else paper(o, dpr, W, H, night, sheet);

  // 2. washes, four pigments at a time
  const layers = (o.layers || []).filter((l) => l && l.blobs && l.blobs.length);
  const fw = Math.max(2, Math.round(o.w * Math.min(1, dpr) * 0.5)), fh = Math.max(2, Math.round(o.h * Math.min(1, dpr) * 0.5));
  for (let g = 0; g < layers.length; g += 4) {
    const group = layers.slice(g, g + 4);
    let n = 0; for (const l of group) n += l.blobs.length;
    const data = new Float32Array(n * 10), boxes = []; let k = 0;
    group.forEach((l, ci) => {
      const pad = (l.wob ?? DEF.wob) * 2 + 4;
      for (const b of l.blobs) {
        const ext = Math.max(b[2], b[3]) + b[4] + pad;
        if (b[0] + ext < o.x || b[0] - ext > o.x + o.w || b[1] + ext < o.y || b[1] - ext > o.y + o.h) continue;
        const a = b[6] ?? 1; if (a <= 0.001) continue; const box = reachOf(b, l, o); if (box) boxes.push({ box, in: new Set([ci]) });
        data[k++] = b[0] - o.x; data[k++] = b[1] - o.y; data[k++] = b[2]; data[k++] = b[3]; data[k++] = Math.max(1, b[4]); data[k++] = b[5] || 0;
        data[k++] = ci === 0 ? a : 0; data[k++] = ci === 1 ? a : 0; data[k++] = ci === 2 ? a : 0; data[k++] = ci === 3 ? a : 0;
      }
    });
    const count = k / 10; if (!count) continue;
    ensureField(fw, fh);
    gl.bindFramebuffer(gl.FRAMEBUFFER, fbo); gl.viewport(0, 0, fw, fh);
    gl.clearColor(0, 0, 0, 0); gl.clear(gl.COLOR_BUFFER_BIT);
    gl.enable(gl.BLEND); gl.blendFunc(gl.ONE, gl.ONE);
    gl.useProgram(progBlob); gl.bindVertexArray(blobVAO);
    gl.bindBuffer(gl.ARRAY_BUFFER, instBuf); gl.bufferData(gl.ARRAY_BUFFER, data.subarray(0, k), gl.DYNAMIC_DRAW);
    gl.uniform2f(U.blob.uRes, o.w, o.h);
    gl.drawArraysInstanced(gl.TRIANGLE_STRIP, 0, 4, count);

    gl.bindFramebuffer(gl.FRAMEBUFFER, null); gl.viewport(0, 0, W, H);
    gl.useProgram(progComp); gl.bindVertexArray(quadVAO);
    if (night) gl.blendFunc(gl.ONE, gl.ONE_MINUS_SRC_ALPHA); else gl.blendFunc(gl.DST_COLOR, gl.ZERO);
    gl.activeTexture(gl.TEXTURE0); gl.bindTexture(gl.TEXTURE_2D, fieldTex); gl.uniform1i(U.comp.uField, 0);
    gl.uniform2f(U.comp.uRes, o.w, o.h); gl.uniform2f(U.comp.uOrigin, o.x, o.y); gl.uniform1f(U.comp.uDpr, dpr); gl.uniform1f(U.comp.uH, H);
    gl.uniform1f(U.comp.uSeed, o.seed || 0); gl.uniform1i(U.comp.uNight, night);
    const burn = (o.burn || []).slice(0, 6), br = new Float32Array(24); burn.forEach((b, i) => br.set(b, i * 4)); gl.uniform4fv(U.comp.uBurn, br); gl.uniform1i(U.comp.uNB, burn.length);
    const K = new Float32Array(12), P = new Float32Array(16), Q = new Float32Array(16);
    group.forEach((l, ci) => {
      K.set(night ? (l.night || nightOf(l.color)) : absorb(l.color), ci * 3);
      P.set([l.edge ?? DEF.edge, l.gran ?? DEF.gran, l.dens ?? DEF.dens, l.soft ?? DEF.soft], ci * 4);
      Q.set([l.bloom ?? DEF.bloom, l.wob ?? DEF.wob, (g + ci) * 1.37 + (l.seed || 0), 0], ci * 4);
    });
    gl.uniform3fv(U.comp.uK, K); gl.uniform4fv(U.comp.uQ, Q);
    gl.enable(gl.SCISSOR_TEST);
    for (const { box, in: has } of apart(boxes)) {
      const x = Math.floor(box[0] * dpr), y = Math.floor(H - box[3] * dpr), w = Math.ceil(box[2] * dpr) - x, end = Math.ceil(H - box[1] * dpr);
      gl.uniform4fv(U.comp.uP, P.map((v, i) => (has.has(i >> 2) ? v : 0)));
      // Give the compositor a turn between strips of a large wash.
      const area = o.writing ? 1024 : o.shelf ? 65536 : 0;
      let rows = area ? Math.max(1, Math.floor(area / (w * has.size))) : end - y;
      for (let top = y; top < end;) {
        const start = performance.now();
        gl.scissor(x, top, w, Math.min(rows, end - top));
        gl.drawArrays(gl.TRIANGLE_STRIP, 0, 4);
        top += rows;
        if (top < end) {
          await finishStrip();
          if (gl.isContextLost()) return false;
          if (performance.now() - start < 8) rows = o.writing ? rows * 2 : end - top;
        }
      }
    }
    gl.disable(gl.SCISSOR_TEST);
  }
  gl.disable(gl.BLEND); gl.bindVertexArray(null);
  return !gl.isContextLost();
}
const picture = async (o) => (await draw(o) ? cv.transferToImageBitmap() : null); // worker or offline icon maker
// One hand paints for all, one thing after the other: each new one would need a context of its own, and the same paints mixed again.
// What is called off before its turn is never begun. When there has been nothing to do for a while, the hand goes.
const asked = new Map(); let hand = null, busy = 0, count = 0, idle = 0;
let held, scheduled = false, deadline;
// Keep shader compilation clear of the first draw and a change of page.
// In Studio the next word takes precedence even when the previous frame was quick.
let quietAt = 0, checking = false, writing = false;
let page = globalThis.location?.hash, wake;
function arrive() {
  if (page === location.hash) return; // redrawing the current page keeps its typing pause
  page = location.hash;
  writing = false;
  for (const [n, job] of asked) {
    if (n !== busy && job.wanted && !job.wanted()) asked.delete(n);
  }
  if (!busy && !asked.size && hand) { clearTimeout(idle); idle = 0; rest(); }
  quietAt = performance.now() + (hand && !/^#studio(?:[/?]|$)/.test(page) ? 250 : 1000);
  if (wake != null) {
    clearTimeout(wake);
    wake = null;
    scheduled = false;
    next();
  }
}
function usingPage(event) {
  if ((event.type === 'input' || event.type === 'keydown') && event.target?.closest?.('.writing-page')) {
    writing = true;
    quietAt = performance.now() + 1000;
    return;
  }
  if (checking || held || !asked.size) return;
  checking = true;
  const start = performance.now();
  requestAnimationFrame(() => {
    checking = false;
    if (performance.now() - start > 24) quietAt = Math.max(quietAt, performance.now() + (hand ? 200 : 1000));
  });
}
if (globalThis.document) {
  for (const event of ['input', 'keydown', 'click']) addEventListener(event, usingPage, true);
}
function next() {
  clearTimeout(idle);
  if (busy || held || scheduled) return;
  if (!asked.size) { idle = setTimeout(rest, 4000); return; }
  scheduled = true;
  if (!hand) {
    requestAnimationFrame(() => requestAnimationFrame(() => {
      quietAt = Math.max(quietAt, performance.now() + 250);
      paintNext();
    }));
  } else requestAnimationFrame(paintNext);
}
function paintNext() {
  wake = null;
  scheduled = false;
  // Search makes the page inert. Finish the current job, then let Search
  // use the graphics card. Closing it may take you to a different page.
  const main = document.getElementById('main');
  if (main?.inert && asked.size) {
    held = new MutationObserver(() => {
      if (main.inert) return;
      held.disconnect();
      held = null; next();
    });
    held.observe(main, { attributes: true, attributeFilter: ['inert'] });
    return;
  }
  if (asked.size && quietAt > performance.now()) {
    scheduled = true;
    wake = setTimeout(paintNext, quietAt - performance.now());
    return;
  }
  for (const [n, job] of asked) {
    if (job.wanted && !job.wanted()) { asked.delete(n); continue; }
    if (!hand) {
      try { hand = new Worker(new URL('./wash-worker.js', import.meta.url), { type: 'module' }); }
      catch { failed(); return; }
      hand.onmessage = ({ data }) => {
        clearTimeout(deadline);
        busy = 0;
        const it = asked.get(data.n);
        asked.delete(data.n);
        next();
        if (it && data.pictures.every(Boolean)) it.done(data.pictures, data.painted);
        else { data.pictures.forEach((p) => p?.close()); it?.failed?.(); }
      };
      hand.onerror = (e) => { e.preventDefault(); failed(); };
    }
    // A lost context can leave the worker waiting for its shaders forever.
    // Only time an actual job, never the queue paused behind Search.
    deadline = setTimeout(failed, 10000);
    busy = n; hand.postMessage({ n, all: job.all, writing });
    return;
  }
  idle = setTimeout(rest, 4000);
}
function failed() {
  const pending = [...asked.values()];
  asked.clear(); rest();
  for (const it of pending) it.failed?.();
}
function rest() { clearTimeout(deadline); hand?.terminate(); hand = null; busy = 0; }
function away(all, done, { wanted, failed } = {}) { const n = ++count; asked.set(n, { all, done, wanted, failed }); next(); return () => { asked.delete(n); }; }

/** What was painted on a white sheet, or by night on a black one, without the sheet: it lies on the paper that is there. */
export function glaze(canvas, picture, night) {
  canvas.width = picture.width; canvas.height = picture.height;
  const pen = canvas.getContext('2d', { willReadFrequently: true }); pen.drawImage(picture, 0, 0);
  const img = pen.getImageData(0, 0, canvas.width, canvas.height), d = img.data;
  for (let i = 0; i < d.length; i += 4) {
    const a = night ? Math.max(d[i], d[i + 1], d[i + 2]) : 255 - Math.min(d[i], d[i + 1], d[i + 2]);
    if (a) for (let k = 0; k < 3; k++) d[i + k] = night ? d[i + k] * 255 / a : 255 - (255 - d[i + k]) * 255 / a;
    d[i + 3] = a;
  }
  pen.putImageData(img, 0, 0);
}

export const Wash = { picture, away, soon, arrive };
