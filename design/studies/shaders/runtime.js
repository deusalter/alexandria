// runtime.js — Alexandria procedural-materials runtime (WebGL2, no dependencies).
//
//   import { mount } from '/design/studies/shaders/runtime.js';
//   import paper from '/design/studies/shaders/studies/paper.js';
//   const m = mount(document.querySelector('canvas'), paper, { tooth: 0.3 }, { frozen: true });
//
// A "study" is a plain object:
//   { id, title, note, params, presets, frag,            // frag defines  vec4 shade(vec2 px)
//     textures: { uName: { type:'canvas', draw(ctx, env) } | { type:'blueNoise' } },
//     buffers:  { uName: { scale, format, filter, wrap } },          // ping-pong FBOs (sampler name = key)
//     passes:   [ { to:'uName', frag } | { to:'uName', points:N, vert, frag } ],
//     stepsPerFrame, warmup, uniforms:{ uOps:'vec4[64]' }, update(api), fonts:[...], still }
//
// Conventions every shader can rely on
//   px            device pixels of the current target, origin TOP-LEFT (matches the DOM)
//   uRes / uCss   canvas size in device px / in CSS px;   uDpr = uRes.x / uCss.x
//   uTarget       size of the target being drawn (== uRes for the image pass, the buffer size in a sim pass)
//   uPointer(+Prev) pointer in CSS px, top-left origin;  uPointerDown, uPointerActive in {0,1}
//   uTime (s), uDt (s), uFrame, uSeed, uInit (1 on the first sim step after a reset), uPan (device px)
//   every parameter `foo` is the uniform `uFoo` (float, or vec3 for colours, vec2 for pairs)
//   textures and buffers are sampled with uv = px / uTarget: (0,0) is the top-left of the canvas.

import { COMMON } from './common.glsl.js';
import { blueNoise } from './textures.js';

const VERT = `#version 300 es
void main(){ vec2 p = vec2(float((gl_VertexID << 1) & 2), float(gl_VertexID & 2)); gl_Position = vec4(p * 2.0 - 1.0, 0.0, 1.0); }`;

const HEADER = `#version 300 es
precision highp float;
precision highp int;
precision highp sampler2D;
uniform vec2 uRes, uCss, uTarget, uPan;
uniform float uDpr, uTime, uDt, uFrame, uSeed, uInit, uFlip;
uniform vec2 uPointer, uPointerPrev;
uniform float uPointerDown, uPointerActive;
`;
const MAIN = `
out vec4 fragColor;
void main(){
  vec2 px = vec2(gl_FragCoord.x, uFlip > 0.5 ? uTarget.y - gl_FragCoord.y : gl_FragCoord.y);
  fragColor = shade(px);
}`;

export const uniformName = (k) => (/^u[A-Z]/.test(k) ? k : 'u' + k[0].toUpperCase() + k.slice(1));
const GLSL_TYPE = { color: 'vec3', vec2: 'vec2' };

export function hexToRgb(hex) {
  if (Array.isArray(hex)) return hex;
  let h = String(hex).replace('#', '');
  if (h.length === 3) h = h.split('').map((c) => c + c).join('');
  const n = parseInt(h, 16);
  return [((n >> 16) & 255) / 255, ((n >> 8) & 255) / 255, (n & 255) / 255];
}

function declarations(study) {
  let s = '';
  for (const [k, p] of Object.entries(study.params || {})) s += `uniform ${GLSL_TYPE[p.type] || 'float'} ${uniformName(k)};\n`;
  for (const [k, t] of Object.entries(study.uniforms || {})) {
    const m = /^(\w+)(\[\d+\])?$/.exec(t);
    s += `uniform ${m[1]} ${k}${m[2] || ''};\n`;
  }
  for (const k of Object.keys(study.textures || {})) s += `uniform sampler2D ${k};\n`;
  for (const k of Object.keys(study.buffers || {})) s += `uniform sampler2D ${k};\n`;
  return s;
}

function annotate(log, src) {
  const lines = src.split('\n');
  const bad = new Set();
  String(log).replace(/ERROR: \d+:(\d+)/g, (_, n) => bad.add(+n));
  let out = String(log).trim();
  for (const n of [...bad].slice(0, 4)) out += `\n   ${n}: ${(lines[n - 1] || '').trim()}`;
  return out;
}

// ───────────────────────────────────────────────────────────── GL context wrapper
class Ctx {
  constructor(canvas, attrs = {}) {
    this.canvas = canvas;
    const gl = (this.gl = canvas.getContext('webgl2', {
      antialias: false, alpha: !!attrs.alpha, depth: false, stencil: false, premultipliedAlpha: true,
      preserveDrawingBuffer: false, powerPreference: 'high-performance',
    }));
    if (!gl) throw new Error('[materials] WebGL2 is not available');
    this.mounts = new Set();
    this._caps();
    canvas.addEventListener('webglcontextlost', (e) => { e.preventDefault(); this.lost = true; });
    canvas.addEventListener('webglcontextrestored', () => {
      this.lost = false; this._caps();
      for (const m of this.mounts) m._build();
    });
  }
  _caps() {
    const gl = this.gl;
    this.floatRT = !!gl.getExtension('EXT_color_buffer_float');
    this.halfRT = this.floatRT || !!gl.getExtension('EXT_color_buffer_half_float');
    this.floatLinear = !!gl.getExtension('OES_texture_float_linear');
    this.timer = gl.getExtension('EXT_disjoint_timer_query_webgl2');
    this.vao = gl.createVertexArray();
    this.programs = new Map();
    this.sharedTex = new Map();
    this.pending = [];
  }
  _shader(type, src, label) {
    const gl = this.gl, sh = gl.createShader(type);
    gl.shaderSource(sh, src); gl.compileShader(sh);
    if (!gl.getShaderParameter(sh, gl.COMPILE_STATUS)) {
      console.error(`[materials] shader error in ${label}\n` + annotate(gl.getShaderInfoLog(sh), src));
      gl.deleteShader(sh); return null;
    }
    return sh;
  }
  program(frag, vert = VERT, label = 'study') {
    const key = vert + '\u0000' + frag;
    if (this.programs.has(key)) return this.programs.get(key);
    const gl = this.gl;
    const vs = this._shader(gl.VERTEX_SHADER, vert, label + ' (vertex)');
    const fs = this._shader(gl.FRAGMENT_SHADER, frag, label);
    let prog = null;
    if (vs && fs) {
      const p = gl.createProgram();
      gl.attachShader(p, vs); gl.attachShader(p, fs); gl.linkProgram(p);
      if (!gl.getProgramParameter(p, gl.LINK_STATUS)) console.error(`[materials] link error in ${label}\n` + gl.getProgramInfoLog(p));
      else {
        const u = {};
        const n = gl.getProgramParameter(p, gl.ACTIVE_UNIFORMS);
        for (let i = 0; i < n; i++) {
          const info = gl.getActiveUniform(p, i);
          u[info.name.replace(/\[0\]$/, '')] = { loc: gl.getUniformLocation(p, info.name), type: info.type };
        }
        prog = { p, u };
      }
    }
    this.programs.set(key, prog);
    return prog;
  }
  blueNoise(size = 64) {
    const key = 'blue' + size;
    if (!this.sharedTex.has(key)) {
      const gl = this.gl, rank = blueNoise(size), data = new Uint8Array(size * size);
      for (let i = 0; i < data.length; i++) data[i] = Math.min(255, Math.floor(rank[i] * 256));
      const tex = gl.createTexture();
      gl.bindTexture(gl.TEXTURE_2D, tex);
      gl.pixelStorei(gl.UNPACK_ALIGNMENT, 1);
      gl.texImage2D(gl.TEXTURE_2D, 0, gl.R8, size, size, 0, gl.RED, gl.UNSIGNED_BYTE, data);
      gl.pixelStorei(gl.UNPACK_ALIGNMENT, 4);
      for (const [k, v] of [[gl.TEXTURE_MIN_FILTER, gl.NEAREST], [gl.TEXTURE_MAG_FILTER, gl.NEAREST], [gl.TEXTURE_WRAP_S, gl.REPEAT], [gl.TEXTURE_WRAP_T, gl.REPEAT]]) gl.texParameteri(gl.TEXTURE_2D, k, v);
      this.sharedTex.set(key, tex);
    }
    return this.sharedTex.get(key);
  }
}

let sharedCtx = null;
function getShared() {
  if (!sharedCtx) {
    const c = document.createElement('canvas'); c.width = 16; c.height = 16;
    sharedCtx = new Ctx(c);
  }
  return sharedCtx;
}

// ───────────────────────────────────────────────────────────── global clock + pointer
const mounts = new Set();
let raf = 0;
const mouse = { x: -1e5, y: -1e5, down: 0, t: -1e9 };
let listening = false;
function listen() {
  if (listening) return; listening = true;
  const mv = (e) => { mouse.x = e.clientX; mouse.y = e.clientY; mouse.t = performance.now(); };
  addEventListener('pointermove', mv, { passive: true });
  addEventListener('pointerdown', (e) => { mv(e); mouse.down = 1; }, { passive: true });
  addEventListener('pointerup', () => { mouse.down = 0; }, { passive: true });
  addEventListener('pointercancel', () => { mouse.down = 0; }, { passive: true });
  document.addEventListener('visibilitychange', wake);
}
function loop(now) {
  raf = 0;
  let again = false;
  for (const m of mounts) again = m._tick(now) || again;
  if (again) raf = requestAnimationFrame(loop);
}
function wake() { if (!raf && !document.hidden) raf = requestAnimationFrame(loop); }

const FORMATS = (gl) => ({
  rgba8: [gl.RGBA8, gl.RGBA, gl.UNSIGNED_BYTE],
  rgba16f: [gl.RGBA16F, gl.RGBA, gl.HALF_FLOAT],
  rgba32f: [gl.RGBA32F, gl.RGBA, gl.FLOAT],
});

// ───────────────────────────────────────────────────────────── a mounted material
class Mount {
  constructor(canvas, study, params, opts) {
    this.canvas = canvas; this.study = study; this.opts = opts;
    this.params = {};
    for (const [k, p] of Object.entries(study.params || {})) this.params[k] = p.value;
    Object.assign(this.params, params);
    this.seed = opts.seed ?? study.seed ?? 1;
    this.speed = opts.speed ?? 1;
    this.frozen = !!opts.frozen;
    if (!this.frozen && opts.respectReducedMotion !== false && matchMedia('(prefers-reduced-motion: reduce)').matches) this.frozen = true;
    this.time = opts.time ?? (this.frozen ? (study.still ?? 0) : 0);
    this.frame = 0; this.pan = [0, 0]; this.extra = {}; this.state = {};
    this.pointer = { x: -1e4, y: -1e4, px: -1e4, py: -1e4, down: 0, active: 0, manual: false };
    this.visible = true; this.dirty = true; this.ready = false; this.destroyed = false;
    this.stats = { gpuMs: null, cpuMs: 0, frames: 0 };
    this.acc = 0; this.last = 0; this.w = 0; this.h = 0; this.css = [1, 1]; this.dpr = 1;
    this.shared = !!opts.shared;
    this.ctx = this.shared ? getShared() : new Ctx(canvas, { alpha: opts.alpha });
    this.ctx.mounts.add(this);
    if (this.shared) this.c2d = canvas.getContext('2d');
    this.gl = this.ctx.gl;
    listen();
    this._io = new IntersectionObserver((es) => { this.visible = es[es.length - 1].isIntersecting; if (this.visible) wake(); }, { rootMargin: '80px' });
    this._io.observe(canvas);
    this._ro = new ResizeObserver(() => { this.sizeDirty = true; this.dirty = true; wake(); });
    this._ro.observe(canvas);
    this.whenReady = this._fonts().then(() => { if (!this.destroyed) { this._build(); this.ready = true; this.dirty = true; wake(); } });
    mounts.add(this);
  }

  async _fonts() {
    const fonts = this.study.fonts || [];
    if (!fonts.length || !document.fonts) return;
    const all = Promise.all(fonts.map((f) => document.fonts.load(f).catch(() => null)));
    await Promise.race([all, new Promise((r) => setTimeout(r, this.opts.fontTimeout ?? 2500))]);
  }

  _measure() {
    const c = this.canvas;
    const cw = c.clientWidth || c.width, ch = c.clientHeight || c.height;
    const dpr = Math.min(window.devicePixelRatio || 1, this.opts.maxDpr ?? 2) * (this.opts.scale ?? this.study.scale ?? 1);
    const w = Math.max(1, Math.round(cw * dpr)), h = Math.max(1, Math.round(ch * dpr));
    const changed = w !== this.w || h !== this.h;
    this.w = w; this.h = h; this.css = [Math.max(1, cw), Math.max(1, ch)]; this.dpr = w / Math.max(1, cw);
    if (changed && (this.canvas.width !== w || this.canvas.height !== h)) { this.canvas.width = w; this.canvas.height = h; }
    return changed;
  }

  _source(body, label) { return HEADER + this._decl + COMMON + '\n' + body + (/void\s+main\s*\(/.test(body) ? '' : MAIN); }

  _build() {
    const { gl, ctx, study } = this;
    this._decl = declarations(study);
    this.prog = ctx.program(this._source(study.frag), VERT, study.id);
    this.passes = (study.passes || []).map((p, i) => ({
      ...p,
      prog: p.points
        ? ctx.program(HEADER + this._decl + COMMON + '\n' + p.frag, HEADER + this._decl + '\n' + p.vert, `${study.id} pass ${i}`)   // COMMON uses derivatives: fragment only
        : ctx.program(this._source(p.frag), VERT, `${study.id} pass ${i}`),
    }));
    this.textures = {}; this.buffers = {};
    this._measure();
    this._alloc();
    this.sizeDirty = false;
  }

  _alloc() {
    const { gl, ctx, study } = this;
    // ping-pong buffers
    for (const b of Object.values(this.buffers)) { b.tex.forEach((t) => gl.deleteTexture(t)); b.fbo.forEach((f) => gl.deleteFramebuffer(f)); }
    this.buffers = {};
    const F = FORMATS(gl);
    for (const [k, spec] of Object.entries(study.buffers || {})) {
      let fmt = spec.format || 'rgba16f';
      if (fmt === 'rgba32f' && !ctx.floatRT) fmt = 'rgba16f';
      if (fmt === 'rgba16f' && !ctx.halfRT) fmt = 'rgba8';
      const max = spec.max || 1400;
      let w, h;
      const fixed = typeof spec.size === 'function' ? spec.size({ css: this.css, thumb: !!this.opts.thumb }) : spec.size;
      if (fixed) [w, h] = fixed;
      else {
        const s = spec.scale ?? 0.5;
        w = Math.round(this.css[0] * s); h = Math.round(this.css[1] * s);
        const k2 = Math.min(1, max / Math.max(w, h)); w = Math.max(2, Math.round(w * k2)); h = Math.max(2, Math.round(h * k2));
      }
      const filter = spec.filter === 'nearest' || (fmt === 'rgba32f' && !ctx.floatLinear) ? gl.NEAREST : gl.LINEAR;
      const wrap = spec.wrap === 'repeat' ? gl.REPEAT : gl.CLAMP_TO_EDGE;
      const buf = { w, h, i: 0, tex: [], fbo: [], fmt };
      for (let j = 0; j < 2; j++) {
        const t = gl.createTexture();
        gl.bindTexture(gl.TEXTURE_2D, t);
        gl.texImage2D(gl.TEXTURE_2D, 0, F[fmt][0], w, h, 0, F[fmt][1], F[fmt][2], null);
        gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, filter); gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, filter);
        gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, wrap); gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, wrap);
        const f = gl.createFramebuffer();
        gl.bindFramebuffer(gl.FRAMEBUFFER, f);
        gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0, gl.TEXTURE_2D, t, 0);
        gl.clearColor(0, 0, 0, 0); gl.clear(gl.COLOR_BUFFER_BIT);
        buf.tex.push(t); buf.fbo.push(f);
      }
      this.buffers[k] = buf;
    }
    gl.bindFramebuffer(gl.FRAMEBUFFER, null);
    this.init = 1; this.warm = this.opts.warmup ?? study.warmup ?? 0; this.acc = 0;
    // canvas / generated textures
    for (const t of Object.values(this.textures)) if (t.own) gl.deleteTexture(t.tex);
    this.textures = {};
    for (const [k, spec] of Object.entries(study.textures || {})) {
      if (spec.type === 'blueNoise') this.textures[k] = { tex: ctx.blueNoise(spec.size || 64), own: false };
      else this.textures[k] = { tex: gl.createTexture(), own: true, spec, dirty: true };
    }
  }

  _drawTextures() {
    const { gl } = this;
    for (const [k, t] of Object.entries(this.textures)) {
      if (!t.own || !t.dirty) continue;
      t.dirty = false;
      const spec = t.spec, override = this.opts.textures && this.opts.textures[k];
      let src;
      if (override && typeof override !== 'function') src = override;                 // a canvas / image / ImageBitmap / video
      else {
        const s = spec.scale ?? 1, max = spec.max || 4096;
        let w = spec.size ? spec.size[0] : Math.round(this.w * s), h = spec.size ? spec.size[1] : Math.round(this.h * s);
        const k2 = Math.min(1, max / Math.max(w, h)); w = Math.max(2, Math.round(w * k2)); h = Math.max(2, Math.round(h * k2));
        const cv = t.cv || (t.cv = document.createElement('canvas'));
        cv.width = w; cv.height = h;
        const c2 = cv.getContext('2d', { willReadFrequently: false });
        const dpr = w / this.css[0];
        c2.setTransform(dpr, 0, 0, dpr, 0, 0);
        const env = { w: this.css[0], h: this.css[1], dpr, params: this.params, seed: this.seed, pw: w, ph: h, thumb: !!this.opts.thumb };
        (typeof override === 'function' ? override : spec.draw)(c2, env);
        src = cv;
      }
      gl.bindTexture(gl.TEXTURE_2D, t.tex);
      gl.pixelStorei(gl.UNPACK_FLIP_Y_WEBGL, false);
      gl.pixelStorei(gl.UNPACK_PREMULTIPLY_ALPHA_WEBGL, false);
      gl.pixelStorei(gl.UNPACK_COLORSPACE_CONVERSION_WEBGL, gl.NONE);
      gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA8, gl.RGBA, gl.UNSIGNED_BYTE, src);
      const mips = spec.mips !== false;
      if (mips) gl.generateMipmap(gl.TEXTURE_2D);
      const lin = spec.filter !== 'nearest';
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, mips ? (lin ? gl.LINEAR_MIPMAP_LINEAR : gl.NEAREST_MIPMAP_NEAREST) : (lin ? gl.LINEAR : gl.NEAREST));
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, lin ? gl.LINEAR : gl.NEAREST);
      const wrap = spec.wrap === 'repeat' ? gl.REPEAT : gl.CLAMP_TO_EDGE;
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, wrap); gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, wrap);
    }
  }

  _uniforms(prog, tw, th, flip, skipBuffer) {
    const { gl } = this, u = prog.u, P = this.pointer;
    const f1 = (n, v) => u[n] && gl.uniform1f(u[n].loc, v);
    const f2 = (n, a, b) => u[n] && gl.uniform2f(u[n].loc, a, b);
    f2('uRes', this.w, this.h); f2('uCss', this.css[0], this.css[1]); f2('uTarget', tw, th); f2('uPan', this.pan[0], this.pan[1]);
    f1('uDpr', this.dpr); f1('uTime', this.time); f1('uDt', this.dt || 1 / 60); f1('uFrame', this.frame); f1('uSeed', this.seed);
    f1('uInit', this.init); f1('uFlip', flip);
    f2('uPointer', P.x, P.y); f2('uPointerPrev', P.px, P.py); f1('uPointerDown', P.down); f1('uPointerActive', P.active);
    for (const [k, spec] of Object.entries(this.study.params || {})) {
      const un = u[uniformName(k)]; if (!un) continue;
      const v = this.params[k];
      if (spec.type === 'color') { const c = hexToRgb(v); gl.uniform3f(un.loc, c[0], c[1], c[2]); }
      else if (spec.type === 'vec2') gl.uniform2f(un.loc, v[0], v[1]);
      else gl.uniform1f(un.loc, typeof v === 'boolean' ? +v : +v);
    }
    for (const [k, v] of Object.entries(this.extra)) {
      const un = u[k]; if (!un) continue;
      if (un.type === gl.FLOAT) (v.length ? gl.uniform1fv(un.loc, v) : gl.uniform1f(un.loc, v));
      else if (un.type === gl.FLOAT_VEC2) gl.uniform2fv(un.loc, v);
      else if (un.type === gl.FLOAT_VEC3) gl.uniform3fv(un.loc, v);
      else if (un.type === gl.FLOAT_VEC4) gl.uniform4fv(un.loc, v);
      else if (un.type === gl.INT) gl.uniform1i(un.loc, v);
    }
    let unit = 0;
    for (const [k, t] of Object.entries(this.textures)) if (u[k]) { gl.activeTexture(gl.TEXTURE0 + unit); gl.bindTexture(gl.TEXTURE_2D, t.tex); gl.uniform1i(u[k].loc, unit++); }
    for (const [k, b] of Object.entries(this.buffers)) if (u[k] && k !== skipBuffer) { gl.activeTexture(gl.TEXTURE0 + unit); gl.bindTexture(gl.TEXTURE_2D, b.tex[b.i]); gl.uniform1i(u[k].loc, unit++); }
  }

  _step() {
    const { gl } = this;
    for (const pass of this.passes) {
      const buf = this.buffers[pass.to];
      if (!pass.prog || !buf) continue;
      gl.useProgram(pass.prog.p);
      gl.viewport(0, 0, buf.w, buf.h);
      if (pass.points) {
        gl.bindFramebuffer(gl.FRAMEBUFFER, buf.fbo[buf.i]);
        this._uniforms(pass.prog, buf.w, buf.h, 0, pass.to);
        gl.enable(gl.BLEND); gl.blendFunc(gl.ONE, gl.ONE);
        gl.drawArrays(gl.POINTS, 0, typeof pass.points === 'function' ? pass.points(this.buffers) : pass.points);
        gl.disable(gl.BLEND);
      } else {
        const w = 1 - buf.i;
        gl.bindFramebuffer(gl.FRAMEBUFFER, buf.fbo[w]);
        this._uniforms(pass.prog, buf.w, buf.h, 0);
        gl.drawArrays(gl.TRIANGLES, 0, 3);
        buf.i = w;
      }
    }
    this.init = 0;
    this.pointer.px = this.pointer.x; this.pointer.py = this.pointer.y;
  }

  _pointer(now) {
    const P = this.pointer;
    if (P.manual) return;
    const r = this.canvas.getBoundingClientRect();
    const x = mouse.x - r.left, y = mouse.y - r.top;
    const inside = x >= 0 && y >= 0 && x <= r.width && y <= r.height;
    const auto = this.opts.autoPointer && (!inside || now - mouse.t > 2500);
    if (auto) {
      // a slow seeded wander with occasional lifts, so simulations read as alive without a visitor
      const t = this.time * 0.55 + this.seed * 3.1, w = this.css[0], h = this.css[1];
      P.x = w * (0.5 + 0.34 * Math.sin(t * 1.0 + 1.3) * Math.cos(t * 0.37) + 0.1 * Math.sin(t * 2.3));
      P.y = h * (0.5 + 0.3 * Math.sin(t * 0.83 + 0.4) + 0.12 * Math.cos(t * 1.9 + 2.0));
      P.down = Math.sin(t * 0.6 + (this.study.autoPhase || 0)) > (this.study.autoLift ?? -0.55) ? 1 : 0; P.active = 1; P.auto = true;
    } else {
      P.x = x * (this.css[0] / Math.max(1, r.width)); P.y = y * (this.css[1] / Math.max(1, r.height));
      P.down = inside ? mouse.down : 0; P.active = inside ? 1 : 0; P.auto = false;
    }
    if (P.px < -9000) { P.px = P.x; P.py = P.y; }
  }

  _api() {
    const m = this;
    return this._apiObj || (this._apiObj = {
      get time() { return m.time; }, get dt() { return m.dt || 1 / 60; }, get frame() { return m.frame; },
      get params() { return m.params; }, get css() { return m.css; }, get dpr() { return m.dpr; }, get seed() { return m.seed; },
      get pointer() { return m.pointer; }, get frozen() { return m.frozen; }, state: m.state,
      uniform(name, value) { m.extra[name] = value; },
    });
  }

  // one full frame: update hook → sim steps → image pass (→ blit when on the shared context)
  _frame(steps) {
    const { gl, ctx, study } = this;
    if (!this.prog || ctx.lost) return;
    this._drawTextures();
    if (study.update) study.update(this._api());
    gl.bindVertexArray(ctx.vao);
    gl.disable(gl.BLEND);
    for (let i = 0; i < steps; i++) this._step();
    gl.bindFramebuffer(gl.FRAMEBUFFER, null);
    if (this.shared) {
      const c = ctx.canvas;
      if (c.width < this.w || c.height < this.h) { c.width = Math.max(c.width, this.w); c.height = Math.max(c.height, this.h); }
    }
    gl.viewport(0, 0, this.w, this.h);
    gl.useProgram(this.prog.p);
    this._uniforms(this.prog, this.w, this.h, 1);
    gl.drawArrays(gl.TRIANGLES, 0, 3);
    if (this.shared) {
      const c = ctx.canvas;
      this.c2d.drawImage(c, 0, c.height - this.h, this.w, this.h, 0, 0, this.w, this.h);
    }
    this.frame++; this.stats.frames++;
  }

  _tick(now) {
    if (this.destroyed || !this.ready) return false;
    if (!this.visible || document.hidden) return false;
    const playing = !this.frozen;
    if (!playing && !this.dirty && this.warm <= 0) return false;
    const interval = 1000 / (this.opts.fps || 60);
    if (playing && !this.dirty && now - this.last < interval - 3) return true;
    let dt = this.last ? Math.min(0.1, (now - this.last) / 1000) : 1 / 60;
    this.last = now;
    if (this.sizeDirty) {
      this.sizeDirty = false;
      if (this._measure()) this._alloc();
    }
    if (this.w < 2 || this.h < 2) return playing;
    this._pointer(now);
    let steps = 0;
    if (this.passes.length) {
      const spf = this.study.stepsPerFrame || 1;
      if (this.warm > 0) { steps = Math.min(this.warm, this.opts.warmChunk || this.study.warmChunk || 60); this.warm -= steps; }
      else if (playing) {
        this.acc += dt * 60;
        const n = Math.min(3, Math.floor(this.acc + 0.5)); this.acc = Math.max(0, Math.min(2, this.acc - n));
        steps = Math.max(0, n) * spf;
      }
    }
    if (playing) { this.dt = dt * this.speed; this.time += this.dt; }
    const q = this._beginQuery();
    const t0 = performance.now();
    this._frame(steps);
    this.stats.cpuMs += (performance.now() - t0 - this.stats.cpuMs) * 0.1;
    this._endQuery(q);
    this.dirty = false;
    if (this.opts.onFrame) this.opts.onFrame(this);
    return playing || this.warm > 0;
  }

  _beginQuery() {
    const { gl, ctx } = this, ext = ctx.timer;
    if (!this.opts.measure || !ext) return null;
    // collect finished queries
    ctx.pending = ctx.pending.filter((p) => {
      if (!gl.getQueryParameter(p.q, gl.QUERY_RESULT_AVAILABLE)) return true;
      const disjoint = gl.getParameter(ext.GPU_DISJOINT_EXT);
      if (!disjoint) { const ms = gl.getQueryParameter(p.q, gl.QUERY_RESULT) / 1e6; p.m.stats.gpuMs = p.m.stats.gpuMs == null ? ms : p.m.stats.gpuMs * 0.9 + ms * 0.1; (p.m.stats.samples ||= []).push(ms); }
      gl.deleteQuery(p.q); return false;
    });
    if (ctx.pending.length > 8) return null;
    const q = gl.createQuery(); gl.beginQuery(ext.TIME_ELAPSED_EXT, q); return q;
  }
  _endQuery(q) { if (!q) return; this.gl.endQuery(this.ctx.timer.TIME_ELAPSED_EXT); this.ctx.pending.push({ q, m: this }); }

  // ── public API
  set(key, value) {
    const patch = typeof key === 'object' ? key : { [key]: value };
    Object.assign(this.params, patch);
    for (const t of Object.values(this.textures || {})) if (t.own && t.spec.deps && t.spec.deps.some((d) => d in patch)) t.dirty = true;
    if (this.study.resetOn && this.study.resetOn.some((d) => d in patch)) this.reset();
    this.dirty = true; wake(); return this;
  }
  setSeed(n) { this.seed = n; for (const t of Object.values(this.textures || {})) if (t.own) t.dirty = true; this.reset(); return this; }
  setPan(x, y) { this.pan = [Math.round(x), Math.round(y)]; this.dirty = true; wake(); return this; }
  setPointer(x, y, down = 0) { const P = this.pointer; P.manual = true; P.x = x; P.y = y; P.down = down; P.active = 1; if (P.px < -9000) { P.px = x; P.py = y; } this.dirty = true; wake(); return this; }
  releasePointer() { this.pointer.manual = false; return this; }
  redrawTextures() { for (const t of Object.values(this.textures || {})) if (t.own) t.dirty = true; this.dirty = true; wake(); return this; }
  reset() { if (this.ready) { this.state = {}; if (this._apiObj) this._apiObj.state = this.state; this.extra = {}; this._alloc(); this.frame = 0; } this.dirty = true; wake(); return this; }
  freeze(time) { this.frozen = true; if (time != null) this.time = time; this.dirty = true; wake(); return this; }
  play() { this.frozen = false; this.last = 0; wake(); return this; }
  resize() { this.sizeDirty = true; this.dirty = true; wake(); return this; }
  /** Render one frame right now (synchronously) — for capture and measurement. */
  renderNow(steps = 0) { if (!this.ready) return this; if (this.sizeDirty) { this.sizeDirty = false; if (this._measure()) this._alloc(); } this._frame(steps); return this; }
  /** RGBA bytes of a CSS-px rectangle of the last image, read from a fresh synchronous render. */
  readPixels(x, y, w, h) {
    if (!this.ready) return null;
    const { gl } = this, d = this.dpr;
    const X = Math.max(0, Math.round(x * d)), W = Math.max(1, Math.min(this.w - X, Math.round(w * d)));
    const Yt = Math.max(0, Math.round(y * d)), H = Math.max(1, Math.min(this.h - Yt, Math.round(h * d)));
    this.renderNow(0);
    gl.bindFramebuffer(gl.FRAMEBUFFER, null);
    const out = new Uint8Array(W * H * 4);
    gl.readPixels(X, this.h - Yt - H, W, H, gl.RGBA, gl.UNSIGNED_BYTE, out);
    return { data: out, width: W, height: H };
  }
  /**
   * Wall-clock cost of `frames` full frames (sim steps included) drawn back-to-back and forced to completion
   * with a 1-px readPixels. Use when EXT_disjoint_timer_query_webgl2 is unavailable. Returns ms per frame.
   */
  bench(frames = 40) {
    if (!this.ready) return null;
    const { gl } = this, px = new Uint8Array(4);
    const spf = this.passes.length ? (this.study.stepsPerFrame || 1) : 0;
    const run = (n) => {
      const t0 = performance.now();
      for (let i = 0; i < n; i++) { this.time += 1 / 60; this._frame(spf); }
      gl.bindFramebuffer(gl.FRAMEBUFFER, null);
      gl.readPixels(0, 0, 1, 1, gl.RGBA, gl.UNSIGNED_BYTE, px);
      return performance.now() - t0;
    };
    run(3);                                       // warm caches / shader first-use
    const a = run(Math.max(2, frames >> 2)), b = run(frames);
    return Math.max(0, (b - a) / (frames - Math.max(2, frames >> 2)));   // slope: removes the fixed readback cost
  }
  destroy() {
    this.destroyed = true; mounts.delete(this); this.ctx.mounts.delete(this);
    this._io.disconnect(); this._ro.disconnect();
    const { gl } = this;
    for (const b of Object.values(this.buffers || {})) { b.tex.forEach((t) => gl.deleteTexture(t)); b.fbo.forEach((f) => gl.deleteFramebuffer(f)); }
    for (const t of Object.values(this.textures || {})) if (t.own) gl.deleteTexture(t.tex);
    if (!this.shared) { const ext = gl.getExtension('WEBGL_lose_context'); if (ext) ext.loseContext(); }
  }
}

/**
 * mount(canvas, study, params?, opts?) → handle
 *   opts.frozen        render once and hold still (re-renders on resize / set()); sims run their warm-up first
 *   opts.time          the time (s) to freeze at (default study.still)
 *   opts.seed          integer seed
 *   opts.shared        draw through one shared GL context and blit to this canvas (for walls of many small tiles)
 *   opts.maxDpr (2)    cap on devicePixelRatio;  opts.scale (1) extra resolution multiplier (0.5 = half-res)
 *   opts.fps (60)      frame-rate cap;  opts.speed (1) time scale
 *   opts.autoPointer   synthesise a wandering pointer while nobody is touching the canvas
 *                      (study.autoLift in [-1,1] sets how much of the time it is pressed: higher = less)
 *   opts.textures      { uName: canvas | image | (ctx2d, env) => void }  — replace a study's generated texture
 *   opts.measure       record GPU time per frame in handle.stats.gpuMs (needs EXT_disjoint_timer_query_webgl2)
 *   opts.alpha         create the context with alpha (premultiplied) so the page shows through
 */
export function mount(canvas, study, params = {}, opts = {}) {
  if (!study || !study.frag) throw new Error('[materials] mount() needs a study object');
  const m = new Mount(canvas, study, params, opts);
  wake();
  return m;
}

/** Load a study by id: `const study = await load('marbling')`. */
export async function load(id) { return (await import(`./studies/${id}.js`)).default; }

export const capabilities = () => { const c = getShared(); return { floatRT: c.floatRT, halfRT: c.halfRT, timerQuery: !!c.timer, renderer: (() => { const e = c.gl.getExtension('WEBGL_debug_renderer_info'); return e ? c.gl.getParameter(e.UNMASKED_RENDERER_WEBGL) : 'unknown'; })() }; };
