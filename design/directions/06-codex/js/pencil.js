/* Legenda — pencil.js
 * A coloured-pencil manner for canvas 2D.
 *
 *   pigment is laid in parallel strokes, one direction per form;
 *   pressure is a gradient of alpha across the form;
 *   overlapping pigments mix (the layer is multiplied onto the paper);
 *   the paper has a fixed tooth: the same specks stay white under every layer.
 *
 * A drawing is a list of PARTS, painted back to front. Each part may be filled (hatched),
 * outlined (graphite contour), or both; a closed part hides what is behind it.
 *
 *   { pts:[[x,y],…], closed:true, smooth:true,
 *     fills:[{ color, angle, gap, w, alpha, grad }],   // grad: { x0,y0,x1,y1,a0,a1 } | { cx,cy,r0,r1,a0,a1 }
 *     upto:{ y } | { x },                               // colour only below y / left of x  (colouring-in = read)
 *     line:{ color, w, alpha } | false, erase:true }
 */
(function () {
  'use strict';
  const LG = window.LG;
  let toothCanvas = null;

  function makeTooth() {
    const N = 256, c = document.createElement('canvas');
    c.width = c.height = N;
    const x = c.getContext('2d'), img = x.createImageData(N, N), r = LG.rng(7741);
    const G = 64, low = new Float32Array(G * G);
    for (let i = 0; i < low.length; i++) low[i] = r();
    for (let j = 0; j < N; j++) for (let i = 0; i < N; i++) {
      const gx = (i / N) * G, gy = (j / N) * G, x0 = gx | 0, y0 = gy | 0, fx = gx - x0, fy = gy - y0;
      const a = low[(y0 % G) * G + (x0 % G)], b = low[(y0 % G) * G + ((x0 + 1) % G)], cc = low[((y0 + 1) % G) * G + (x0 % G)], d = low[((y0 + 1) % G) * G + ((x0 + 1) % G)];
      const l = a * (1 - fx) * (1 - fy) + b * fx * (1 - fy) + cc * (1 - fx) * fy + d * fx * fy;
      const v = r() * 0.62 + l * 0.38;
      const al = LG.clamp((v - 0.4) * 3.4, 0, 1);
      const k = (j * N + i) * 4;
      img.data[k + 3] = al * 255;
    }
    x.putImageData(img, 0, 0);
    return c;
  }

  /* points -> Path2D (Catmull-Rom when smooth) */
  function pathOf(pts, closed, smooth) {
    const p = new Path2D();
    const n = pts.length;
    if (!n) return p;
    if (!smooth || n < 3) {
      p.moveTo(pts[0][0], pts[0][1]);
      for (let i = 1; i < n; i++) p.lineTo(pts[i][0], pts[i][1]);
      if (closed) p.closePath();
      return p;
    }
    const at = (i) => (closed ? pts[(i + n) % n] : pts[LG.clamp(i, 0, n - 1)]);
    p.moveTo(pts[0][0], pts[0][1]);
    const m = closed ? n : n - 1;
    for (let i = 0; i < m; i++) {
      const p0 = at(i - 1), p1 = at(i), p2 = at(i + 1), p3 = at(i + 2);
      p.bezierCurveTo(p1[0] + (p2[0] - p0[0]) / 6, p1[1] + (p2[1] - p0[1]) / 6, p2[0] - (p3[0] - p1[0]) / 6, p2[1] - (p3[1] - p1[1]) / 6, p2[0], p2[1]);
    }
    if (closed) p.closePath();
    return p;
  }
  function boxOf(pts) {
    let x0 = 1e9, y0 = 1e9, x1 = -1e9, y1 = -1e9;
    for (const p of pts) { if (p[0] < x0) x0 = p[0]; if (p[0] > x1) x1 = p[0]; if (p[1] < y0) y0 = p[1]; if (p[1] > y1) y1 = p[1]; }
    return [x0, y0, x1, y1];
  }
  function ellipse(cx, cy, rx, ry, rot, n, wob, seed) {
    const o = [], r = LG.rng(seed || 1);
    n = n || 18; rot = rot || 0;
    const ph = r() * 6;
    for (let i = 0; i < n; i++) {
      const a = (i / n) * Math.PI * 2, k = 1 + (wob || 0) * Math.sin(a * 3 + ph) + (wob || 0) * 0.6 * Math.sin(a * 5 + ph * 2);
      const x = Math.cos(a) * rx * k, y = Math.sin(a) * ry * k;
      o.push([cx + x * Math.cos(rot) - y * Math.sin(rot), cy + x * Math.sin(rot) + y * Math.cos(rot)]);
    }
    return o;
  }

  function hatch(c, path, box, f, seed) {
    const r = LG.rng(seed);
    const ang = f.angle == null ? -0.9 : f.angle, gap = f.gap || 2.3, w = f.w || 1.7, alpha = f.alpha == null ? 0.55 : f.alpha;
    const cx = (box[0] + box[2]) / 2, cy = (box[1] + box[3]) / 2;
    const R = Math.hypot(box[2] - box[0], box[3] - box[1]) / 2 + 4;
    c.save();
    c.clip(path);
    c.translate(cx, cy); c.rotate(ang);
    c.strokeStyle = f.color; c.lineCap = 'butt';
    for (let y = -R; y <= R; y += gap * (0.72 + r() * 0.56)) {
      c.globalAlpha = alpha * (0.62 + r() * 0.5);
      c.lineWidth = w * (0.75 + r() * 0.6);
      c.beginPath();
      // f.curve bends every stroke the same way, so hatching follows a rounded form (cross-contour)
      const bow = f.curve ? f.curve * R * (0.9 + r() * 0.2) * (1 - Math.abs(y / R) * 0.5) : (r() - 0.5) * 3.2, tilt = (r() - 0.5) * 0.02 * R;
      let x = -R - r() * 6;
      c.moveTo(x, y - tilt);
      // a stroke is laid in two or three pulls of the hand
      const mid = (r() - 0.5) * R * 0.6;
      c.quadraticCurveTo(mid, y + bow, R + r() * 6, y + tilt);
      c.stroke();
    }
    c.restore();
    if (f.grad) { // pressure
      const g = f.grad;
      let gr;
      if (g.r1 != null) gr = c.createRadialGradient(g.cx, g.cy, g.r0 || 0, g.cx, g.cy, g.r1);
      else gr = c.createLinearGradient(g.x0, g.y0, g.x1, g.y1);
      gr.addColorStop(0, 'rgba(0,0,0,' + (1 - g.a0) + ')'); gr.addColorStop(1, 'rgba(0,0,0,' + (1 - g.a1) + ')');
      c.save(); c.clip(path); c.globalCompositeOperation = 'destination-out'; c.fillStyle = gr;
      c.fillRect(box[0] - 4, box[1] - 4, box[2] - box[0] + 8, box[3] - box[1] + 8); c.restore();
    }
  }

  function contour(c, pts, closed, smooth, ln, seed) {
    const r = LG.rng(seed);
    const passes = ln.passes || 2;
    c.strokeStyle = ln.color; c.lineCap = 'round'; c.lineJoin = 'round';
    for (let k = 0; k < passes; k++) {
      const amp = ln.wob == null ? 0.55 : ln.wob;
      const q = pts.map((p) => [p[0] + (r() - 0.5) * amp * 2, p[1] + (r() - 0.5) * amp * 2]);
      c.globalAlpha = (ln.alpha == null ? 0.86 : ln.alpha) * (k === 0 ? 0.95 : 0.5);
      c.lineWidth = (ln.w || 1.15) * (k === 0 ? 1 : 0.7);
      if (ln.dash) c.setLineDash(ln.dash); else c.setLineDash([]);
      c.stroke(pathOf(q, closed, smooth));
    }
    c.setLineDash([]);
    c.globalAlpha = 1;
  }

  /* A sheet wraps a canvas: handles device pixels, scratch layer, tooth and mixing. */
  function sheet(canvas, wCss, hCss, opts) {
    opts = opts || {};
    const dpr = opts.dpr || Math.min(2.5, window.devicePixelRatio || 1);
    canvas.width = Math.round(wCss * dpr); canvas.height = Math.round(hCss * dpr);
    canvas.style.width = wCss + 'px'; canvas.style.height = hCss + 'px';
    const ctx = canvas.getContext('2d');
    const scratch = document.createElement('canvas');
    scratch.width = canvas.width; scratch.height = canvas.height;
    const sc = scratch.getContext('2d');
    const tmp = document.createElement('canvas'); tmp.width = canvas.width; tmp.height = canvas.height;
    const tc = tmp.getContext('2d');
    if (!toothCanvas) toothCanvas = makeTooth();
    const pat = sc.createPattern(toothCanvas, 'repeat');
    const night = opts.night == null ? LG.isNight() : opts.night;

    function layer(fn, o) {
      o = o || {};
      sc.setTransform(1, 0, 0, 1, 0, 0);
      sc.globalCompositeOperation = 'source-over'; sc.globalAlpha = 1;
      sc.clearRect(0, 0, scratch.width, scratch.height);
      sc.setTransform(dpr, 0, 0, dpr, 0, 0);
      fn(sc);
      // the paper's tooth
      const t = o.tooth == null ? 0.8 : o.tooth;
      if (t > 0) {
        sc.setTransform(1, 0, 0, 1, 0, 0);
        sc.globalCompositeOperation = 'destination-out'; sc.globalAlpha = t;
        const s = Math.max(1, dpr * 0.95);
        pat.setTransform(new DOMMatrix().scale(s, s));
        sc.fillStyle = pat; sc.fillRect(0, 0, scratch.width, scratch.height);
      }
      sc.globalCompositeOperation = 'source-over'; sc.globalAlpha = 1;
      ctx.save(); ctx.setTransform(1, 0, 0, 1, 0, 0);
      ctx.globalCompositeOperation = night ? 'source-over' : (o.mode || 'multiply');
      ctx.globalAlpha = o.alpha == null ? 1 : o.alpha;
      ctx.drawImage(scratch, 0, 0);
      ctx.restore();
    }

    /* paint a list of parts: all pigment, then all graphite */
    function render(parts, o) {
      o = o || {};
      const seed0 = o.seed || 11;
      const prep = parts.map((p, i) => {
        const closed = p.closed !== false, smooth = p.smooth !== false;
        const pts = p.pts || [[0, 0]];
        return { p, closed: closed && !!p.pts, smooth, path: p.path || pathOf(pts, closed, smooth), box: p.box || boxOf(pts), seed: seed0 + i * 131 };
      });
      layer((c) => {
        for (const q of prep) {
          const p = q.p;
          if (q.closed && p.erase !== false) { c.save(); c.globalCompositeOperation = 'destination-out'; c.fill(q.path); c.restore(); }
          if (p.stip) { // stipple: grains of pigment, for sediment, rock, salt
            const st = p.stip, b = q.box, rr = LG.rng(q.seed + 9);
            const n = st.n || Math.round(((b[2] - b[0]) * (b[3] - b[1])) * (st.density || 0.08));
            c.save(); c.clip(q.path); c.fillStyle = st.color;
            for (let k = 0; k < n; k++) {
              const x = b[0] + rr() * (b[2] - b[0]), y = b[1] + rr() * (b[3] - b[1]);
              if (st.bias && rr() > Math.pow((y - b[1]) / Math.max(1, b[3] - b[1]), st.bias)) continue;
              c.globalAlpha = (st.alpha || 0.8) * (0.5 + rr() * 0.5);
              c.beginPath(); c.arc(x, y, (st.r || 0.8) * (0.5 + rr()), 0, 6.283); c.fill();
            }
            c.restore();
          }
          if (!p.fills) continue;
          c.save();
          if (p.upto) { // colouring-in stops at a ragged edge
            c.beginPath();
            const b = q.box, rr = LG.rng(q.seed + 5);
            if (p.upto.y != null) { c.moveTo(b[0] - 6, b[3] + 6); c.lineTo(b[0] - 6, p.upto.y); for (let x = b[0] - 6; x <= b[2] + 6; x += 5) c.lineTo(x, p.upto.y + (rr() - 0.5) * 5); c.lineTo(b[2] + 6, b[3] + 6); }
            else { c.moveTo(b[0] - 6, b[1] - 6); c.lineTo(p.upto.x, b[1] - 6); for (let y = b[1] - 6; y <= b[3] + 6; y += 5) c.lineTo(p.upto.x + (rr() - 0.5) * 5, y); c.lineTo(b[0] - 6, b[3] + 6); }
            c.closePath(); c.clip();
          }
          p.fills.forEach((f, fi) => {
            if (!f.grad) return hatch(c, q.path, q.box, f, q.seed + fi * 17);
            // pressure gradients are cut out of the stroke layer alone, on a side canvas
            const b = q.box, pad = 6;
            const bx = Math.max(0, Math.floor((b[0] - pad) * dpr)), by = Math.max(0, Math.floor((b[1] - pad) * dpr));
            const bw = Math.min(tmp.width - bx, Math.ceil((b[2] - b[0] + pad * 2) * dpr)), bh = Math.min(tmp.height - by, Math.ceil((b[3] - b[1] + pad * 2) * dpr));
            if (bw <= 0 || bh <= 0) return;
            tc.setTransform(1, 0, 0, 1, 0, 0); tc.globalCompositeOperation = 'source-over'; tc.globalAlpha = 1; tc.clearRect(bx, by, bw, bh);
            tc.setTransform(dpr, 0, 0, dpr, 0, 0);
            hatch(tc, q.path, q.box, f, q.seed + fi * 17);
            c.save(); c.setTransform(1, 0, 0, 1, 0, 0); c.drawImage(tmp, bx, by, bw, bh, bx, by, bw, bh); c.restore();
          });
          c.restore();
        }
      }, { tooth: o.tooth == null ? 0.66 : o.tooth });
      layer((c) => {
        for (const q of prep) {
          const p = q.p;
          if (p.glyph) { // a written mark (asemic word path, in px, baseline at 0)
            const g = p.glyph;
            c.save(); c.translate(g.x, g.y); c.rotate(g.rot || 0); if (g.s) c.scale(g.s, g.s);
            c.globalAlpha = g.alpha == null ? 0.9 : g.alpha; c.fillStyle = g.color; c.strokeStyle = g.color; c.lineWidth = g.hair || 0.4; c.lineJoin = 'round';
            const P2 = new Path2D(g.d); c.fill(P2); if (g.hair) c.stroke(P2);
            c.restore(); continue;
          }
          if (p.dot) { const d = p.dot; c.save(); c.globalAlpha = d.alpha == null ? 0.9 : d.alpha; c.fillStyle = d.color; c.beginPath(); c.arc(d.x, d.y, d.r, 0, 6.283); c.fill(); c.restore(); continue; }
          if (q.closed && p.erase !== false) { c.save(); c.globalCompositeOperation = 'destination-out'; c.fill(q.path); c.restore(); }
          if (p.line === false) continue;
          const ln = Object.assign({ color: o.graphite || LG.css('--graphite') || '#5b5966' }, p.line || {});
          contour(c, p.pts, q.closed, q.smooth, ln, q.seed + 3);
        }
      }, { tooth: 0.42 });
    }
    function clear() { ctx.setTransform(1, 0, 0, 1, 0, 0); ctx.clearRect(0, 0, canvas.width, canvas.height); }
    return { canvas, ctx, dpr, layer, render, clear, w: wCss, h: hCss, night };
  }

  /* pigments: read from CSS so night gets pastels */
  function pig() {
    const c = LG.css;
    return {
      graphite: c('--graphite'), ink: c('--ink'), blue: c('--blue'), rose: c('--rose'), viridian: c('--viridian'), orange: c('--orange'),
      yolk: c('--yolk'), cerulean: c('--cerulean'), lilac: c('--lilac'), leaf: c('--leaf'), tomato: c('--tomato'), pink: c('--pink'), sepia: c('--sepia'),
    };
  }

  LG.Pencil = { sheet, pathOf, boxOf, ellipse, hatch, contour, pig };
})();
