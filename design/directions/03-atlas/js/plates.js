/* Zwischenraum — plates: the procedural photograph.
   Everything pictorial in the atlas is generated here and passed through one gelatin-silver pipeline
   (tone curve, luminance-dependent grain, vignette, dust). No external images. */
(function () {
  'use strict';
  const Z = window.Z, A = Z.A;
  const P = Z.plates = {};
  const cache = new Map();
  const DPR = () => Math.min(2, Math.max(1, window.devicePixelRatio || 1));

  /* ---------- noise ---------- */
  function noise2(seed) {
    const r = Z.rng(seed), p = new Uint8Array(512), g = new Float32Array(256);
    for (let i = 0; i < 256; i++) { p[i] = i; g[i] = r(); }
    for (let i = 255; i > 0; i--) { const j = (r() * (i + 1)) | 0; const t = p[i]; p[i] = p[j]; p[j] = t; }
    for (let i = 0; i < 256; i++) p[i + 256] = p[i];
    return (x, y) => {
      const xi = Math.floor(x), yi = Math.floor(y), xf = x - xi, yf = y - yi;
      const u = xf * xf * (3 - 2 * xf), v = yf * yf * (3 - 2 * yf), X = xi & 255, Y = yi & 255;
      const a = g[p[p[X] + Y]], b = g[p[p[X + 1] + Y]], c = g[p[p[X] + Y + 1]], d = g[p[p[X + 1] + Y + 1]];
      return a + (b - a) * u + (c - a) * v + (a - b - c + d) * u * v;
    };
  }
  function fbm(n, x, y, oct) { let s = 0, a = 0.5, f = 1, t = 0; for (let i = 0; i < oct; i++) { s += a * n(x * f, y * f); t += a; a *= 0.5; f *= 2.03; } return s / t; }

  /* ---------- the silver pipeline ---------- */
  /* L: Float32Array of luminance 0..1 (w*h). Writes a toned, grained print into ctx. */
  function develop(ctx, L, w, h, o) {
    o = Object.assign({ grain: 0.085, vig: 0.32, contrast: 1.18, seed: 1, dust: 5, paper: [232, 227, 214], black: [20, 19, 18], halftone: 0, negative: false }, o);
    const img = ctx.createImageData(w, h), d = img.data, r = Z.rng(o.seed * 7919 + 3);
    const cx = w * (0.5 + (o.vx || 0)), cy = h * (0.5 + (o.vy || 0)), md = Math.hypot(w, h) / 2;
    const c = o.contrast, pa = o.paper, bl = o.black;
    /* clumped grain: a coarse layer and a fine one */
    const cw = Math.ceil(w / 2) + 1, coarse = new Float32Array(cw * (Math.ceil(h / 2) + 1));
    for (let i = 0; i < coarse.length; i++) coarse[i] = r() - 0.5;
    const ht = o.halftone;
    for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
      const i = y * w + x; let l = L[i];
      l = l < 0.5 ? 0.5 * Math.pow(2 * l, c) : 1 - 0.5 * Math.pow(2 * (1 - l), c);
      const dd = Math.hypot(x - cx, y - cy) / md; l *= 1 - o.vig * Math.pow(dd, 2.4);
      if (ht) {                                          // a coarse dot screen at 45 degrees
        const u = (x + y) / ht, v = (x - y) / ht, fu = u - Math.floor(u) - 0.5, fv = v - Math.floor(v) - 0.5;
        const rad = Math.sqrt(1 - l) * 0.72, dist = Math.hypot(fu, fv);
        l = Z.clamp((dist - rad) * ht * 0.9 + 0.5, 0, 1) * 0.92 + 0.04;
      }
      const gn = ((r() - 0.5) * 0.7 + coarse[(y >> 1) * cw + (x >> 1)] * 0.9) * o.grain * (0.45 + 2.2 * l * (1 - l) + (1 - l) * 0.25);
      l = Z.clamp(l + gn, 0, 1);
      if (o.negative) l = 1 - l;
      d[i * 4] = bl[0] + (pa[0] - bl[0]) * l; d[i * 4 + 1] = bl[1] + (pa[1] - bl[1]) * l; d[i * 4 + 2] = bl[2] + (pa[2] - bl[2]) * l; d[i * 4 + 3] = 255;
    }
    ctx.putImageData(img, 0, 0);
    /* dust and one hair */
    ctx.save();
    for (let k = 0; k < o.dust; k++) { ctx.fillStyle = `rgba(245,242,232,${0.25 + r() * 0.5})`; const s = 0.4 + r() * 1.1; ctx.beginPath(); ctx.arc(r() * w, r() * h, s, 0, 7); ctx.fill(); }
    if (o.dust > 2) { ctx.strokeStyle = 'rgba(245,242,232,.22)'; ctx.lineWidth = 0.6; ctx.beginPath(); const x0 = r() * w, y0 = r() * h; ctx.moveTo(x0, y0); ctx.bezierCurveTo(x0 + 14 * r(), y0 + 10, x0 - 9, y0 + 22 * r(), x0 + 12 * r(), y0 + 34 * r()); ctx.stroke(); }
    ctx.restore();
  }
  /* read a drawn canvas back as luminance */
  function lumaOf(ctx, w, h) {
    const d = ctx.getImageData(0, 0, w, h).data, L = new Float32Array(w * h);
    for (let i = 0; i < w * h; i++) L[i] = (0.299 * d[i * 4] + 0.587 * d[i * 4 + 1] + 0.114 * d[i * 4 + 2]) / 255;
    return L;
  }
  function mk(w, h) { const c = document.createElement('canvas'); c.width = Math.max(2, Math.round(w)); c.height = Math.max(2, Math.round(h)); return c; }
  function softened(c, px) { const o = mk(c.width, c.height), x = o.getContext('2d'); x.filter = `blur(${px}px)`; x.drawImage(c, 0, 0); return o; }

  /* ---------- scenes ---------- */
  const scenes = {
    /* the sea, with a horizon; optional silhouettes: reef (Bell Rock at half tide), hut (tide-gauge), flash (still water) */
    sea(w, h, o) {
      const n = noise2(o.seed), n2 = noise2(o.seed + 9), L = new Float32Array(w * h), hz = Math.round(h * (o.horizon || 0.44));
      const still = o.still ? 0.25 : 1;
      for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
        let l;
        if (y < hz) {                                    // sky
          const t = y / hz; l = 0.62 + 0.2 * t + (fbm(n, x / w * 3, y / hz * 2.2, 5) - 0.5) * 0.42 * (1 - t * 0.6);
        } else {                                         // water, compressed toward the horizon
          const t = (y - hz) / (h - hz), z = 1 / (0.04 + t);
          const wv = fbm(n2, x / w * 14 * (0.25 + z * 0.1), z * 3.2, 4);
          l = 0.5 - t * 0.22 + (wv - 0.5) * (0.5 * still) * (0.35 + t) + Math.exp(-t * 9) * 0.2;
          const sp = n(x * 0.9, y * 0.9 + 40); if (sp > 0.82 && !o.still) l += (sp - 0.82) * 1.6 * (1 - t * 0.6);
        }
        L[y * w + x] = l;
      }
      const dark = (x, y, v) => { if (x >= 0 && x < w && y >= 0 && y < h) L[(y | 0) * w + (x | 0)] = Math.min(L[(y | 0) * w + (x | 0)], v); };
      if (o.reef) {                                      // a low black reef and a tower on it
        const x0 = w * 0.34, x1 = w * 0.78;
        for (let x = x0; x < x1; x++) { const u = (x - x0) / (x1 - x0), ht = (Math.sin(u * Math.PI) * 0.6 + fbm(n, u * 9, 3, 3) * 0.7) * h * 0.035; for (let y = hz - ht; y < hz + 2; y++) dark(x, y, 0.07 + n(x * 0.3, y * 0.3) * 0.08); }
        const tx = w * 0.6, tw = w * 0.014, th = h * 0.2;
        for (let y = hz - th; y < hz; y++) { const u = (hz - y) / th, hw = tw * (1 - u * 0.5); for (let x = tx - hw; x < tx + hw; x++) dark(x, y, 0.1 + (x > tx ? 0.1 : 0)); }
        for (let y = hz - th - h * 0.025; y < hz - th; y++) for (let x = tx - tw * 0.75; x < tx + tw * 0.75; x++) dark(x, y, 0.05);
        for (let y = hz + 2; y < hz + th * 0.5; y++) for (let x = tx - tw; x < tx + tw; x++) if (n(x * 0.25, y * 0.9) > 0.45) dark(x, y, 0.2 + (y - hz) / th * 0.4);
      }
      if (o.hut) {                                       // a small hut on piles at the end of a pier
        const bx = w * 0.3, bw = w * 0.2, by = hz - h * 0.02, bh = h * 0.2;
        for (let y = by - bh; y < by; y++) for (let x = bx; x < bx + bw; x++) dark(x, y, 0.16 + (x - bx) / bw * 0.16 + n(x * 0.4, y * 0.1) * 0.07);
        for (let y = by - bh - h * 0.07; y < by - bh; y++) { const u = (by - bh - y) / (h * 0.07); for (let x = bx - 4 + u * bw * 0.5; x < bx + bw + 4 - u * bw * 0.5; x++) dark(x, y, 0.08); }
        for (let k = 0; k < 5; k++) { const px = bx + bw * (0.06 + k * 0.22); for (let y = by; y < by + h * 0.24; y++) for (let x = px; x < px + w * 0.012; x++) dark(x, y, 0.12 + (y - by) / h * 0.5); }
        for (let x = bx + bw; x < w; x++) for (let y = by - 3; y < by + 3; y++) dark(x, y, 0.14);
        for (let x = bx + bw; x < w; x += w * 0.06) for (let y = by - h * 0.07; y < by; y++) dark(x, y, 0.18);
        for (let x = bx + bw; x < w; x++) dark(x, by - h * 0.07, 0.2);
      }
      return L;
    },
    /* white-out: no horizon, one dark mark hung in it */
    whiteout(w, h, o) {
      const n = noise2(o.seed), L = new Float32Array(w * h);
      for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) L[y * w + x] = 0.86 + (fbm(n, x / w * 2.2, y / h * 2.2, 4) - 0.5) * 0.16 - (y / h) * 0.03;
      if (o.figure !== false) {
        const fx = w * 0.63, fy = h * 0.5, fh = h * 0.075, fw = fh * 0.3;
        for (let y = -fh; y < fh; y++) for (let x = -fw * 1.6; x < fw * 1.6; x++) {
          const u = y / fh, bw = u < -0.6 ? fw * 0.42 : (u < 0.25 ? fw : fw * 0.6), a = Math.abs(x) < bw ? 1 : Math.max(0, 1 - (Math.abs(x) - bw) / 3);
          if (a > 0) { const i = ((fy + y) | 0) * w + ((fx + x) | 0); L[i] = L[i] * (1 - a * 0.55) + 0.3 * a * 0.55; }
        }
      }
      return L;
    },
    /* nothing: paper and grain */
    blank(w, h, o) { const n = noise2(o.seed), L = new Float32Array(w * h); for (let i = 0; i < w * h; i++) { const x = i % w, y = (i / w) | 0; L[i] = 0.9 + (fbm(n, x / w * 5, y / h * 5, 3) - 0.5) * 0.07; } return L; },
    /* lens: the rings of a dioptric apparatus */
    lens(w, h, o) {
      const n = noise2(o.seed), L = new Float32Array(w * h), cx = w / 2, cy = h * 0.52;
      for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
        const dx = (x - cx) / (w * 0.36), dy = (y - cy) / (h * 0.46), rr = Math.hypot(dx, dy);
        let l = 0.07 + n(x * 0.02, y * 0.02) * 0.05;
        if (rr < 1) { const ring = Math.sin(rr * rr * 34), bull = rr < 0.22; l = bull ? 0.75 - rr * 1.6 + n(x * 0.05, y * 0.05) * 0.2 : 0.28 + ring * 0.24 * (1 - rr * 0.4) + Math.max(0, -dx - dy) * 0.3; }
        L[y * w + x] = l;
      }
      return L;
    },
  };

  /* drawings (made with canvas strokes, then photographed) */
  const drawn = {
    /* an Admiralty fair sheet: east side in ink, west side not observed */
    chart(ctx, w, h, o) {
      const r = Z.rng(o.seed), n = noise2(o.seed);
      ctx.fillStyle = '#e9e5d8'; ctx.fillRect(0, 0, w, h);
      const u = w / 100;
      ctx.strokeStyle = 'rgba(40,38,34,.28)'; ctx.lineWidth = Math.max(0.5, u * 0.08);
      for (let i = 1; i < 5; i++) { ctx.beginPath(); ctx.moveTo(w * i / 5, 0); ctx.lineTo(w * i / 5, h); ctx.stroke(); ctx.beginPath(); ctx.moveTo(0, h * i / 4); ctx.lineTo(w, h * i / 4); ctx.stroke(); }
      /* the island: a spine running north-south; ink east of it, nothing west */
      const cx = w * (o.cx || 0.5), cy = h * 0.5, R = Math.min(w, h) * 0.3, pts = [];
      for (let a = 0; a < 200; a++) { const t = a / 200 * Math.PI * 2, rr = R * (0.72 + fbm(n, Math.cos(t) * 1.4 + 3, Math.sin(t) * 1.4 + 3, 4) * 0.7) * (1 + 0.35 * Math.abs(Math.sin(t))); pts.push([cx + Math.cos(t) * rr * 0.62, cy + Math.sin(t) * rr]); }
      ctx.lineJoin = 'round'; ctx.strokeStyle = '#1c1b19'; ctx.lineWidth = u * 0.42;
      ctx.beginPath(); pts.forEach((p, i) => { const east = p[0] >= cx - u; if (east) { if (i && pts[i - 1][0] >= cx - u) ctx.lineTo(p[0], p[1]); else ctx.moveTo(p[0], p[1]); } }); ctx.stroke();
      if (o.pecked) { ctx.setLineDash([u * 0.9, u * 1.1]); ctx.lineWidth = u * 0.22; ctx.beginPath(); pts.forEach((p, i) => { const west = p[0] < cx - u; if (west) { if (i && pts[i - 1][0] < cx - u) ctx.lineTo(p[0], p[1]); else ctx.moveTo(p[0], p[1]); } }); ctx.stroke(); ctx.setLineDash([]); }
      /* hachures on the east fall */
      ctx.lineWidth = u * 0.14; ctx.strokeStyle = 'rgba(28,27,25,.8)';
      for (let k = 0; k < 150; k++) { const t = (r() - 0.5) * Math.PI * 0.9, p = pts[((t / (Math.PI * 2) + 1) % 1 * 200) | 0]; if (!p || p[0] < cx) continue; const q = r() * 0.5 + 0.2; ctx.beginPath(); ctx.moveTo(p[0] - (p[0] - cx) * q, p[1] - (p[1] - cy) * q * 0.2); ctx.lineTo(p[0] - (p[0] - cx) * (q + 0.1), p[1] - (p[1] - cy) * (q + 0.1) * 0.2); ctx.stroke(); }
      /* soundings: only where a boat could lie */
      ctx.fillStyle = '#1c1b19'; ctx.font = `${u * 2.1}px "Brygada 1918"`; ctx.textAlign = 'center';
      const sd = []; for (let k = 0; k < (o.soundings || 70); k++) { const x = cx + u * 4 + r() * (w - cx - u * 8), y = u * 6 + r() * (h - u * 12); if (sd.some((q) => Math.abs(q[0] - x) < u * 4.2 && Math.abs(q[1] - y) < u * 2.6)) continue; let inside = false; for (let a = 0, b = pts.length - 1; a < pts.length; b = a++) { const A1 = pts[a], B1 = pts[b]; if ((A1[1] > y) !== (B1[1] > y) && x < (B1[0] - A1[0]) * (y - A1[1]) / (B1[1] - A1[1]) + A1[0]) inside = !inside; } if (inside) continue; sd.push([x, y]); ctx.fillText(String(Math.round(2 + Math.pow(r(), 0.6) * 38)), x, y); }
      /* neat line and title */
      ctx.strokeStyle = '#1c1b19'; ctx.lineWidth = u * 0.5; ctx.strokeRect(u * 2.2, u * 2.2, w - u * 4.4, h - u * 4.4); ctx.lineWidth = u * 0.12; ctx.strokeRect(u * 3, u * 3, w - u * 6, h - u * 6);
      if (o.title) { ctx.textAlign = 'left'; ctx.font = `italic ${u * 2.4}px "Brygada 1918"`; ctx.fillText(o.title, u * 5.5, h - u * 6); }
    },
    /* Chart 5011: symbols and abbreviations */
    symbols(ctx, w, h, o) {
      ctx.fillStyle = '#e8e4d7'; ctx.fillRect(0, 0, w, h);
      const u = w / (o.only ? 24 : 100), ink = '#1b1a18'; ctx.strokeStyle = ink; ctx.fillStyle = ink; ctx.lineWidth = u * 0.28; ctx.lineCap = 'round';
      const cols = o.cols || (o.only ? 1 : 4), rows = o.rows || (o.only ? 1 : 3), cw = w / cols, ch = h / rows;
      const sy = {
        nobottom(x, y) { ctx.font = `${u * 5.2}px "Brygada 1918"`; ctx.textAlign = 'center'; ctx.fillText('110', x, y + u * 1.6); ctx.beginPath(); ctx.moveTo(x - u * 4.6, y - u * 3.2); ctx.lineTo(x + u * 4.6, y - u * 3.2); ctx.stroke(); ctx.beginPath(); ctx.arc(x, y - u * 4.6, u * 0.45, 0, 7); ctx.fill(); },
        awash(x, y) { ctx.beginPath(); ctx.moveTo(x - u * 2.4, y); ctx.lineTo(x + u * 2.4, y); ctx.moveTo(x, y - u * 2.4); ctx.lineTo(x, y + u * 2.4); ctx.stroke(); [[-1, -1], [1, -1], [-1, 1], [1, 1]].forEach(([a, b]) => { ctx.beginPath(); ctx.arc(x + a * u * 1.7, y + b * u * 1.7, u * 0.32, 0, 7); ctx.fill(); }); },
        wreck(x, y) { ctx.beginPath(); ctx.moveTo(x - u * 3.6, y); ctx.lineTo(x + u * 3.6, y); for (let k = -1; k <= 1; k++) { ctx.moveTo(x + k * u * 1.9, y - u * 1.7); ctx.lineTo(x + k * u * 1.9, y + u * 1.7); } ctx.stroke(); },
        pd(x, y) { ctx.font = `italic ${u * 4.4}px "Brygada 1918"`; ctx.textAlign = 'center'; ctx.fillText('P.D.', x, y + u * 1.4); },
        ed(x, y) { ctx.font = `italic ${u * 4.4}px "Brygada 1918"`; ctx.textAlign = 'center'; ctx.fillText('E.D.', x, y + u * 1.4); },
        pecked(x, y) { ctx.setLineDash([u * 1.1, u * 1.2]); ctx.beginPath(); ctx.moveTo(x - u * 6, y + u * 1.5); ctx.bezierCurveTo(x - u * 2, y - u * 4, x + u * 2, y + u * 3.4, x + u * 6, y - u * 1.4); ctx.stroke(); ctx.setLineDash([]); },
        light(x, y) { ctx.beginPath(); for (let k = 0; k < 10; k++) { const a = k * Math.PI / 5 - Math.PI / 2, rr = k % 2 ? u * 1.1 : u * 2.6; ctx[k ? 'lineTo' : 'moveTo'](x + Math.cos(a) * rr, y + Math.sin(a) * rr); } ctx.closePath(); ctx.fill(); ctx.beginPath(); ctx.arc(x, y, u * 0.5, 0, 7); ctx.fillStyle = '#e8e4d7'; ctx.fill(); ctx.fillStyle = ink; },
        vigia(x, y) { ctx.setLineDash([u * 0.5, u * 0.7]); ctx.beginPath(); ctx.ellipse(x, y, u * 3.6, u * 2.2, 0, 0, 7); ctx.stroke(); ctx.setLineDash([]); ctx.beginPath(); ctx.moveTo(x - u * 1.2, y); ctx.lineTo(x + u * 1.2, y); ctx.moveTo(x, y - u * 1.2); ctx.lineTo(x, y + u * 1.2); ctx.stroke(); },
        sounded(x, y) { ctx.font = `${u * 3.3}px "Brygada 1918"`; ctx.textAlign = 'center'; [['7', -3, -1.2], ['9', 0.4, 1.6], ['12', 3.4, -1.6], ['14', -1.4, 3.4]].forEach(([t, a, b]) => ctx.fillText(t, x + a * u, y + b * u)); },
        breakers(x, y) { ctx.beginPath(); for (let k = -2; k <= 2; k++) { ctx.moveTo(x + k * u * 1.8 - u * 0.8, y + u * 0.6); ctx.quadraticCurveTo(x + k * u * 1.8, y - u * 1.5, x + k * u * 1.8 + u * 0.8, y + u * 0.6); } ctx.stroke(); },
        datum(x, y) { ctx.beginPath(); ctx.moveTo(x - u * 4.4, y + u * 1.6); ctx.lineTo(x + u * 4.4, y + u * 1.6); ctx.moveTo(x, y + u * 1.6); ctx.lineTo(x - u * 1.5, y - u * 1.6); ctx.lineTo(x + u * 1.5, y - u * 1.6); ctx.closePath(); ctx.stroke(); },
        blankc(x, y) { ctx.setLineDash([u * 0.3, u * 0.9]); ctx.strokeRect(x - u * 4.4, y - u * 2.8, u * 8.8, u * 5.6); ctx.setLineDash([]); },
      };
      const order = o.only ? [o.only] : ['nobottom', 'awash', 'wreck', 'pd', 'sounded', 'pecked', 'light', 'vigia', 'ed', 'breakers', 'datum', 'blankc'];
      const lab = { nobottom: 'No bottom found at depth shown', awash: 'Rock awash', wreck: 'Wreck', pd: 'Position doubtful', sounded: 'Soundings', pecked: 'Approximate coast', light: 'Light', vigia: 'Reported; unexamined', ed: 'Existence doubtful', breakers: 'Breakers', datum: 'Bench mark', blankc: 'Unsurveyed' };
      order.slice(0, cols * rows).forEach((k, i) => {
        const x = cw * (i % cols + 0.5), y = ch * (((i / cols) | 0) + (o.only ? 0.56 : 0.44)); sy[k](x, y);
        if (!o.only) { ctx.font = `${u * 1.55}px "IBM Plex Sans"`; ctx.textAlign = 'center'; ctx.globalAlpha = 0.75; ctx.fillText(lab[k].toUpperCase(), x, y + ch * 0.36); ctx.globalAlpha = 1; ctx.font = `${u * 1.5}px "Brygada 1918"`; ctx.fillText(String(i + 1), cw * (i % cols) + u * 3, ch * ((i / cols) | 0) + u * 4); }
      });
      if (!o.only) { ctx.lineWidth = u * 0.1; for (let i = 1; i < cols; i++) { ctx.beginPath(); ctx.moveTo(cw * i, u * 2); ctx.lineTo(cw * i, h - u * 2); ctx.stroke(); } for (let i = 1; i < rows; i++) { ctx.beginPath(); ctx.moveTo(u * 2, ch * i); ctx.lineTo(w - u * 2, ch * i); ctx.stroke(); } }
    },
    /* a levelling book: back sight, fore sight, rise, fall, reduced level */
    levels(ctx, w, h, o) {
      const r = Z.rng(o.seed), u = w / 100;
      ctx.fillStyle = '#e4dfcf'; ctx.fillRect(0, 0, w, h);
      ctx.strokeStyle = 'rgba(60,70,90,.5)'; ctx.lineWidth = u * 0.1;
      const rows = 15, top = h * 0.14, rh = (h - top) / rows, cols = [0.04, 0.2, 0.36, 0.5, 0.64, 0.82, 0.98];
      for (let i = 0; i <= rows; i++) { ctx.beginPath(); ctx.moveTo(0, top + i * rh); ctx.lineTo(w, top + i * rh); ctx.stroke(); }
      ctx.strokeStyle = 'rgba(120,40,30,.55)'; cols.forEach((c) => { ctx.beginPath(); ctx.moveTo(w * c, h * 0.04); ctx.lineTo(w * c, h); ctx.stroke(); });
      ctx.fillStyle = '#2a2826'; ctx.font = `${u * 2}px "IBM Plex Sans"`; ctx.textAlign = 'center';
      ['B.S.', 'F.S.', 'RISE', 'FALL', 'R.L.', 'REMARKS'].forEach((t, i) => ctx.fillText(t, w * (cols[i] + cols[i + 1]) / 2, top - u * 1.6));
      ctx.font = `${u * 4.2}px "Reenie Beanie"`; ctx.fillStyle = '#34322f';
      let rl = 24.61;
      for (let i = 0; i < rows; i++) {
        const y = top + (i + 0.78) * rh, bs = 0.3 + r() * 2.6, fs = 0.3 + r() * 2.6, dv = bs - fs; rl += dv;
        ctx.fillText(bs.toFixed(3), w * 0.12, y); ctx.fillText(fs.toFixed(3), w * 0.28, y);
        ctx.fillText(dv > 0 ? dv.toFixed(3) : '', w * 0.43, y); ctx.fillText(dv <= 0 ? (-dv).toFixed(3) : '', w * 0.57, y); ctx.fillText(rl.toFixed(3), w * 0.73, y);
        if (i % 4 === 1) { ctx.textAlign = 'left'; ctx.fillText(['T.B.M. kerb', 'chapel step', 'flash, N. edge', 'C.P. 4'][(i / 4) | 0] || '', w * 0.83, y); ctx.textAlign = 'center'; }
      }
    },
    /* a tide curve on squared paper */
    tide(ctx, w, h, o) {
      const u = w / 100; ctx.fillStyle = '#e6e2d4'; ctx.fillRect(0, 0, w, h);
      ctx.strokeStyle = 'rgba(40,60,60,.25)'; ctx.lineWidth = u * 0.08;
      for (let x = 0; x < w; x += u * 2.5) { ctx.beginPath(); ctx.moveTo(x, 0); ctx.lineTo(x, h); ctx.stroke(); }
      for (let y = 0; y < h; y += u * 2.5) { ctx.beginPath(); ctx.moveTo(0, y); ctx.lineTo(w, y); ctx.stroke(); }
      ctx.strokeStyle = '#1a1917'; ctx.lineWidth = u * 0.38; ctx.beginPath();
      for (let x = 0; x <= w; x += 2) { const t = x / w * 30, y = h * 0.5 - (Math.sin(t) * 0.24 + Math.sin(t * 0.932 + 1) * 0.1 + Math.sin(t * 0.5 + 2) * 0.05) * h * (0.75 + 0.25 * Math.sin(t * 0.07)); ctx[x ? 'lineTo' : 'moveTo'](x, y); }
      ctx.stroke();
    },
    /* an accession register: one page of entries, and a gap in it */
    register(ctx, w, h, o) {
      const r = Z.rng(o.seed), u = w / 100; ctx.fillStyle = '#e2dccb'; ctx.fillRect(0, 0, w, h);
      ctx.strokeStyle = 'rgba(60,80,110,.45)'; ctx.lineWidth = u * 0.1; const rows = 17, rh = h / (rows + 1);
      for (let i = 1; i <= rows; i++) { ctx.beginPath(); ctx.moveTo(0, i * rh); ctx.lineTo(w, i * rh); ctx.stroke(); }
      ctx.strokeStyle = 'rgba(130,40,30,.5)'; [0.13, 0.27, 0.8].forEach((c) => { ctx.beginPath(); ctx.moveTo(w * c, 0); ctx.lineTo(w * c, h); ctx.stroke(); });
      ctx.fillStyle = '#2d2b28'; ctx.font = `${u * 3.9}px "Reenie Beanie"`;
      const titles = ['The Sea Around Us', 'Tide tables, Liverpool', 'Kidnapped', 'Flora Gallega', 'A Child’s Garden of Verses', 'Rosalía de Castro', 'Atlas, school ed.', 'Treasure Island', 'Salt and the land', 'Poems, Machado', 'Cheshire Brine Board', 'The Water-Babies', 'Longitude'];
      for (let i = 1; i <= rows; i++) {
        if (i >= 9 && i <= 11) continue;                 // the gap
        const y = i * rh + rh * 0.76; ctx.textAlign = 'left';
        ctx.fillText(String(4108 + i), w * 0.02, y); ctx.fillText(`${1 + ((i * 3) % 27)}.${1 + (i % 9)}.9${i % 8}`, w * 0.14, y); ctx.fillText(titles[i % titles.length], w * 0.29, y); ctx.fillText(['M', 'G', 'don.', 'M'][i % 4], w * 0.83, y);
      }
    },
  };

  /* ---------- public: a scenic or drawn plate ---------- */
  /* P.get('sea', {seed, reef:true}, cssW, cssH) -> canvas (cached). */
  P.get = (kind, o, cw, ch) => {
    o = o || {}; const dpr = o.dpr || DPR();
    const key = kind + JSON.stringify(o) + cw + 'x' + ch + '@' + dpr;
    if (cache.has(key)) return cloneCanvas(cache.get(key), cw, ch);
    const w = Math.round(cw * dpr), h = Math.round(ch * dpr), c = mk(w, h), ctx = c.getContext('2d', { willReadFrequently: true });
    const opt = Object.assign({ seed: 1 }, o);
    let L;
    if (scenes[kind]) L = scenes[kind](w, h, opt);
    else { drawn[kind](ctx, w, h, opt); const s = softened(c, 0.35 * dpr); L = lumaOf(s.getContext('2d'), w, h); }
    const tune = { sea: { grain: 0.1, vig: 0.42, contrast: 1.25 }, whiteout: { grain: 0.075, vig: 0.2, contrast: 1.0, dust: 3 }, blank: { grain: 0.09, vig: 0.26, contrast: 1, dust: 6 }, lens: { grain: 0.1, vig: 0.5, contrast: 1.2 }, chart: { grain: 0.05, vig: 0.22, contrast: 1.12 }, symbols: { grain: 0.055, vig: 0.24, contrast: 1.15 }, levels: { grain: 0.06, vig: 0.3, contrast: 1.1 }, tide: { grain: 0.055, vig: 0.26, contrast: 1.12 }, register: { grain: 0.065, vig: 0.34, contrast: 1.12 } }[kind] || {};
    develop(ctx, L, w, h, Object.assign({ seed: opt.seed }, tune, o.dev || {}));
    cache.set(key, c);
    return cloneCanvas(c, cw, ch);
  };
  function cloneCanvas(src, cw, ch) { const c = mk(src.width, src.height); c.getContext('2d').drawImage(src, 0, 0); c.style.width = cw + 'px'; c.style.height = ch + 'px'; c.className = 'plate'; return c; }

  /* ---------- spines: a run of books photographed on the shelf ---------- */
  const SPINE_FACES = ['"Brygada 1918"', '"IBM Plex Sans"', '"Instrument Serif"', '"Bodoni Moda"', '"Bricolage Grotesque"'];
  const lum = (hex) => { const v = parseInt(hex.slice(1), 16); return (0.3 * (v >> 16 & 255) + 0.55 * (v >> 8 & 255) + 0.15 * (v & 255)) / 255; };
  /* works: array of work objects (null = an empty slot of opts.slotMm). k: px per mm. Returns {canvas, rects, w, h}. */
  P.spines = (works, opts) => {
    opts = Object.assign({ k: 0.7, pad: 10, top: 16, shelf: 7, slotMm: 40, grain: 0.085, vig: 0.3, bare: false }, opts);
    const dpr = opts.dpr || DPR(), k = opts.k;
    const maxH = Math.max(...works.filter(Boolean).map((w) => w.heightMm), 200) * k;
    const widths = works.map((w) => w ? Math.max(5, (w.spineMm || 26) * k) : opts.slotMm * k);
    const W = Math.round(widths.reduce((a, b) => a + b, 0) + opts.pad * 2), H = Math.round(maxH + opts.top + opts.shelf + 8);
    const key = 'sp' + works.map((w) => w ? w.id : '_').join(',') + JSON.stringify(opts) + dpr;
    const rects = []; let x = opts.pad; const base = H - opts.shelf - 2;
    works.forEach((w, i) => { const bw = widths[i]; if (w) { const bh = (w.spineMm ? w.heightMm : 64) * k; rects.push({ id: w.id, x, y: base - bh, w: bw, h: bh }); } else rects.push({ id: null, x, y: opts.top, w: bw, h: base - opts.top }); x += bw; });
    if (cache.has(key)) return { canvas: cloneCanvas(cache.get(key), W, H), rects, w: W, h: H };
    const c = mk(W * dpr, H * dpr), ctx = c.getContext('2d', { willReadFrequently: true }); ctx.scale(dpr, dpr);
    /* the shadow behind the books and the shelf board */
    const bg = ctx.createLinearGradient(0, 0, 0, H); bg.addColorStop(0, '#1d1c1a'); bg.addColorStop(0.7, '#0c0c0b'); bg.addColorStop(1, '#070707'); ctx.fillStyle = bg; ctx.fillRect(0, 0, W, H);
    ctx.fillStyle = '#5d5a54'; ctx.fillRect(0, base, W, opts.shelf + 2); ctx.fillStyle = '#8a867d'; ctx.fillRect(0, base, W, 1.2); ctx.fillStyle = '#22211f'; ctx.fillRect(0, base + opts.shelf - 1, W, 4);
    works.forEach((w, i) => {
      const R = rects[i]; if (!w) { ctx.fillStyle = 'rgba(0,0,0,.55)'; ctx.fillRect(R.x, R.y, R.w, R.h); return; }
      const r = Z.rng(w.id), abandoned = w.status === 'abandoned', scans = !w.spineMm;
      let l = abandoned || scans ? 0.72 : Z.clamp(lum(w.spineColor) * 0.95 + 0.06, 0.07, 0.9);
      /* the body: a rounded spine, lit from the upper left */
      const g = ctx.createLinearGradient(R.x, 0, R.x + R.w, 0), v = (t) => { const q = Math.round(255 * Z.clamp(l * t, 0, 1)); return `rgb(${q},${q},${q})`; };
      g.addColorStop(0, v(0.62)); g.addColorStop(0.16, v(1.06)); g.addColorStop(0.5, v(0.98)); g.addColorStop(0.86, v(0.8)); g.addColorStop(1, v(0.5));
      ctx.fillStyle = g; ctx.fillRect(R.x, R.y, R.w, R.h);
      const light = l < 0.46, ink = light ? 'rgba(236,232,220,.9)' : 'rgba(20,19,18,.88)';
      if (abandoned) {                                   // shelved fore-edge out: the page block
        ctx.strokeStyle = 'rgba(40,38,34,.35)'; ctx.lineWidth = 0.5; for (let xx = R.x + 1.5; xx < R.x + R.w - 1; xx += 1.6 + r()) { ctx.beginPath(); ctx.moveTo(xx, R.y + 2); ctx.lineTo(xx + (r() - 0.5), R.y + R.h); ctx.stroke(); }
        ctx.fillStyle = '#2a2927'; ctx.fillRect(R.x, R.y, 1.4, R.h); ctx.fillRect(R.x + R.w - 1.4, R.y, 1.4, R.h); ctx.fillRect(R.x, R.y, R.w, 1.6);
      } else if (scans) {
        ctx.fillStyle = '#34322f'; ctx.fillRect(R.x, R.y, R.w, R.h); ctx.fillStyle = '#c9c4b6'; ctx.fillRect(R.x + R.w * 0.15, R.y + R.h * 0.28, R.w * 0.7, R.h * 0.4);
        ctx.fillStyle = '#1b1a18'; ctx.font = `600 ${Math.max(4, R.w * 0.2)}px "IBM Plex Sans"`; ctx.textAlign = 'center'; ctx.textBaseline = 'middle'; ctx.fillText('SCANS', R.x + R.w / 2, R.y + R.h * 0.48);
      } else {
        /* bands, a label patch, the lettering */
        const hb = /hardback|folio|boxed/.test(w.format);
        if (hb) { ctx.fillStyle = light ? 'rgba(255,255,255,.16)' : 'rgba(0,0,0,.2)'; [0.07, 0.1, 0.9, 0.93].forEach((t) => ctx.fillRect(R.x, R.y + R.h * t, R.w, Math.max(0.7, k * 1.1))); }
        const patch = r() < 0.34 && R.w > 9; let tink = ink;
        if (patch) { const pl = light ? 0.8 : 0.16, q = Math.round(pl * 255); ctx.fillStyle = `rgb(${q},${q},${q})`; ctx.fillRect(R.x + R.w * 0.12, R.y + R.h * 0.14, R.w * 0.76, R.h * 0.5); tink = light ? 'rgba(20,19,18,.9)' : 'rgba(236,232,220,.9)'; }
        const face = SPINE_FACES[(r() * SPINE_FACES.length) | 0], caps = r() < 0.6, title = caps ? w.short.toUpperCase() : w.short;
        const author = w.authorSort.split(',')[0].toUpperCase();
        ctx.save(); ctx.translate(R.x + R.w / 2, R.y + R.h * 0.16); ctx.rotate(Math.PI / 2); ctx.fillStyle = tink; ctx.textBaseline = 'middle'; ctx.textAlign = 'left';
        let fs = Math.min(R.w * 0.62, 15 * k + 3); const weight = face.includes('Sans') || face.includes('Bricolage') ? 600 : 500;
        ctx.font = `${face.includes('Instrument') ? '' : weight + ' '}${fs}px ${face}`;
        ctx.save(); ctx.font = `500 ${Math.min(fs * 0.62, R.w * 0.42)}px "IBM Plex Sans"`; const aw0 = ctx.measureText(author).width; ctx.restore();
        const room = Math.max(R.h * 0.3, Math.min(R.h * (patch ? 0.46 : 0.6), R.h * 0.76 - aw0 - fs * 0.7)); let tw = ctx.measureText(title).width; if (tw > room) { fs *= room / tw; ctx.font = `${face.includes('Instrument') ? '' : weight + ' '}${fs}px ${face}`; }
        if (caps) { try { ctx.letterSpacing = (fs * 0.06) + 'px'; } catch (e) { /* older engines */ } }
        ctx.fillText(title, 0, fs * 0.04); try { ctx.letterSpacing = '0px'; } catch (e) { /* */ }
        ctx.fillStyle = ink; const afs = Math.min(fs * 0.62, R.w * 0.42); ctx.font = `500 ${afs}px "IBM Plex Sans"`; ctx.textAlign = 'right'; ctx.globalAlpha = 0.8; ctx.fillText(author, R.h * 0.76, 0); ctx.restore();
        /* a publisher's device at the foot */
        ctx.fillStyle = ink; ctx.globalAlpha = 0.55; const dv = Math.min(R.w * 0.3, 5 * k + 1); if (r() < 0.5) { ctx.beginPath(); ctx.arc(R.x + R.w / 2, R.y + R.h * 0.955, dv / 2, 0, 7); ctx.fill(); } else ctx.fillRect(R.x + R.w / 2 - dv / 2, R.y + R.h * 0.94, dv, dv * 0.7); ctx.globalAlpha = 1;
      }
      /* slips of paper standing out of the top: her notes in this book */
      if (!scans) { const ns = Math.min(7, Math.round(w.annotationCount / 28)); for (let s = 0; s < ns; s++) { const sw = Math.max(1.2, (1.5 + r() * 2.2) * k * 1.4), sh = (5 + r() * 15) * k * 1.3, sx = R.x + 2 + r() * Math.max(1, R.w - sw - 4); const q = 200 + ((r() * 40) | 0); ctx.fillStyle = `rgb(${q},${q - 4},${q - 16})`; ctx.fillRect(sx, R.y - sh, sw, sh + 1); } }
      /* the dark between books; wear at the head */
      ctx.fillStyle = 'rgba(0,0,0,.6)'; ctx.fillRect(R.x + R.w - 0.6, R.y, 0.9, R.h); ctx.fillStyle = 'rgba(255,255,255,.1)'; ctx.fillRect(R.x, R.y, R.w, 0.8);
    });
    const s = softened(c, opts.k > 1.6 ? 0.5 * dpr : 0.3 * dpr), L = lumaOf(s.getContext('2d'), c.width, c.height);
    ctx.setTransform(1, 0, 0, 1, 0, 0);
    develop(ctx, L, c.width, c.height, { seed: Z.hash(key) % 9973, grain: opts.grain, vig: opts.vig, contrast: 1.16, dust: 4 });
    cache.set(key, c);
    return { canvas: cloneCanvas(c, W, H), rects, w: W, h: H };
  };

  /* ---------- the page-fragment: a page photographed close, with a shallow depth of field ----------
     The quoted line lies in the focal plane; the lines above and below fall away by their distance from it.
     A book's page curls into its gutter; her typing paper lies flat; a letter from Tobias is written on the
     back of a cancelled chart, and the chart shows through. Then the one silver pipeline. */
  const STOCK = {
    book: { face: '"Brygada 1918"', paper: [226, 222, 210], black: [21, 20, 18], lh: 1.46, ink: 0.1 },
    ines: { face: '"Alegreya"', paper: [230, 216, 180], black: [42, 35, 25], lh: 1.42, ink: 0.12 },
    corr: { face: '"Xanh Mono"', italic: true, paper: [206, 210, 206], black: [26, 28, 29], lh: 1.55, ink: 0.16 },
  };
  P.fragment = (o) => {
    const dpr = o.dpr || DPR(), W = Math.max(8, Math.round(o.w * dpr)), H = Math.max(8, Math.round(o.h * dpr));
    const key = 'fr' + o.kind + o.quote + o.w + 'x' + o.h + '@' + dpr + (o.fs || 0);
    if (cache.has(key)) return cloneCanvas(cache.get(key), o.w, o.h);
    const st = STOCK[o.kind] || STOCK.book, c = mk(W, H), ctx = c.getContext('2d', { willReadFrequently: true }), r = Z.rng(o.quote);
    const fs = (o.fs || 12) * dpr, lh = fs * st.lh, pad = Math.max(fs * 1.2, W * 0.07);
    /* the page */
    const g = ctx.createLinearGradient(0, 0, W, 0);
    if (o.kind === 'book') { const left = r() < 0.5; g.addColorStop(left ? 0 : 1, 'rgb(70,70,70)'); g.addColorStop(left ? 0.1 : 0.9, 'rgb(205,205,205)'); g.addColorStop(left ? 0.32 : 0.68, 'rgb(238,238,238)'); g.addColorStop(left ? 1 : 0, 'rgb(214,214,214)'); }
    else { g.addColorStop(0, 'rgb(228,228,228)'); g.addColorStop(0.55, 'rgb(240,240,240)'); g.addColorStop(1, 'rgb(222,222,222)'); }
    ctx.fillStyle = g; ctx.fillRect(0, 0, W, H);
    if (o.kind === 'corr') {                              // the cancelled chart on the back, showing through, mirrored
      ctx.save(); ctx.translate(W, 0); ctx.scale(-1, 1); ctx.strokeStyle = 'rgba(0,0,0,.07)'; ctx.lineWidth = dpr * 0.8;
      for (let k = 0; k < 4; k++) { ctx.beginPath(); ctx.moveTo(0, H * (0.2 + k * 0.22)); ctx.lineTo(W, H * (0.16 + k * 0.23)); ctx.stroke(); }
      ctx.fillStyle = 'rgba(0,0,0,.08)'; ctx.font = `${fs * 0.8}px "Brygada 1918"`; for (let k = 0; k < 26; k++) ctx.fillText(String(3 + ((r() * 40) | 0)), r() * W, r() * H);
      ctx.beginPath(); ctx.lineWidth = dpr * 1.3; ctx.strokeStyle = 'rgba(0,0,0,.09)'; for (let x = 0; x < W; x += 3) { const y = H * 0.62 + Math.sin(x / W * 9 + 1) * H * 0.05 + Math.sin(x / W * 23) * H * 0.02; x ? ctx.lineTo(x, y) : ctx.moveTo(x, y); } ctx.stroke(); ctx.restore();
      ctx.fillStyle = 'rgba(0,0,0,.08)'; ctx.fillRect(0, H * 0.66, W, dpr * 1.2); ctx.fillStyle = 'rgba(255,255,255,.4)'; ctx.fillRect(0, H * 0.66 + dpr * 1.2, W, dpr);
    }
    /* wrap the words, knowing which lines hold the quote */
    ctx.font = `${st.italic ? 'italic ' : ''}400 ${fs}px ${st.face}`; ctx.textBaseline = 'alphabetic';
    const words = [], push = (txt, q) => txt.split(/(\s+)/).filter((w) => w.trim()).forEach((w) => words.push({ w, q }));
    push(o.before || '', false); push(o.quote, true); push(o.after || '', false);
    const maxW = W - pad * 2, sp = ctx.measureText(' ').width, lines = []; let cur = [], cw = 0;
    words.forEach((wd) => { const ww = ctx.measureText(wd.w).width; if (cur.length && cw + sp + ww > maxW) { lines.push({ ws: cur, width: cw }); cur = []; cw = 0; } cur.push(Object.assign(wd, { ww })); cw += (cur.length > 1 ? sp : 0) + ww; });
    if (cur.length) lines.push({ ws: cur, width: cw, last: true });
    const qi = lines.map((l, i) => (l.ws.some((w) => w.q) ? i : -1)).filter((i) => i >= 0), qm = qi.length ? (qi[0] + qi[qi.length - 1]) / 2 : 0;
    const focusY = H * 0.5, y0 = focusY - qm * lh + fs * 0.35;
    const tilt = (r() - 0.5) * 0.5;                       // the focal plane is not quite parallel to the page
    lines.forEach((l, i) => {
      const y = y0 + i * lh; if (y < -lh || y > H + lh) return;
      const d = Math.abs(y - fs * 0.35 - focusY) / H; let x = pad;
      const gapx = !l.last && l.ws.length > 1 && o.kind !== 'corr' ? (maxW - l.width) / (l.ws.length - 1) : 0;
      l.ws.forEach((wd) => {
        const xx = (x + wd.ww / 2) / W - 0.5, dd = Math.max(0, d + xx * tilt * d * 2);
        const b = Math.min(4.2 * dpr, Math.pow(dd * 7, 1.35) * dpr * (fs / (13 * dpr)) * 1.2);
        ctx.filter = b > 0.25 ? `blur(${b.toFixed(2)}px)` : 'none';
        const v = Math.round(255 * (st.ink + Math.min(0.42, dd * 1.1))); ctx.fillStyle = `rgb(${v},${v},${v})`;
        ctx.fillText(wd.w, x, y); x += wd.ww + sp + gapx;
      });
    });
    ctx.filter = 'none';
    /* her pencil: the quoted span is underlined on her own leaves, as it is in the archive */
    if (o.kind === 'ines' && qi.length) { ctx.strokeStyle = 'rgba(60,60,60,.55)'; ctx.lineWidth = dpr * 0.9; qi.forEach((i) => { const y = y0 + i * lh + fs * 0.18; const l = lines[i], a = l.ws.findIndex((w) => w.q), b = l.ws.length - 1 - l.ws.slice().reverse().findIndex((w) => w.q); let x = pad, xa = pad, xb = pad; l.ws.forEach((w, k) => { if (k === a) xa = x; x += w.ww + sp; if (k === b) xb = x - sp; }); ctx.beginPath(); ctx.moveTo(xa, y); ctx.lineTo(xb, y + dpr * 0.6); ctx.stroke(); }); }
    const L = lumaOf(ctx, W, H);
    develop(ctx, L, W, H, { seed: Z.hash(key) % 9973, paper: st.paper, black: st.black, grain: 0.075, vig: 0.34, contrast: 1.08, dust: 4, vx: (r() - 0.5) * 0.2, vy: -0.04 });
    cache.set(key, c);
    return cloneCanvas(c, o.w, o.h);
  };
  /* an enlargement: a few words blown up until the ink's edge breaks into grain */
  P.enlarge = (o) => {
    const dpr = o.dpr || DPR(), W = Math.max(8, Math.round(o.w * dpr)), H = Math.max(8, Math.round(o.h * dpr));
    const key = 'en' + o.word + o.w + 'x' + o.h + '@' + dpr + o.fs;
    if (cache.has(key)) return cloneCanvas(cache.get(key), o.w, o.h);
    const c = mk(W, H), ctx = c.getContext('2d', { willReadFrequently: true }), n = noise2(Z.hash(o.word) % 999);
    const gr = ctx.createRadialGradient(W * 0.45, H * 0.4, 0, W * 0.45, H * 0.4, Math.max(W, H)); gr.addColorStop(0, '#eee'); gr.addColorStop(1, '#bbb'); ctx.fillStyle = gr; ctx.fillRect(0, 0, W, H);
    ctx.fillStyle = '#111'; ctx.font = `400 ${o.fs * dpr}px ${o.face || '"Brygada 1918"'}`; ctx.textBaseline = 'alphabetic';
    ctx.filter = `blur(${(o.fs * dpr * 0.018).toFixed(2)}px)`; ctx.fillText(o.word, o.dx * dpr, o.dy * dpr); ctx.filter = 'none';
    const L = lumaOf(ctx, W, H), sc = 0.9 / dpr;
    for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) { const i = y * W + x, l = L[i]; if (l > 0.05 && l < 0.95) { const t = l + (fbm(n, x * sc * 0.35, y * sc * 0.35, 3) - 0.5) * 0.7; L[i] = Z.clamp((t - 0.42) * 3.2 + 0.5, 0, 1) * 0.85 + l * 0.15; } }
    develop(ctx, L, W, H, { seed: 3, paper: [228, 225, 215], grain: 0.15, vig: 0.42, contrast: 1.2, dust: 6 });
    cache.set(key, c);
    return cloneCanvas(c, o.w, o.h);
  };

  /* ---------- the manuscript seen edge-on: one sliver per chapter ---------- */
  /* length = words, tone = status. Used on Tafel B and beside the studio leaf. */
  P.foreEdge = (ms, opts) => {
    opts = Object.assign({ w: 120, row: 9, gap: 2, current: null }, opts);
    const maxW = Math.max(...ms.chapters.map((c) => c.words), 1);
    const wrap = Z.h('.fore-edge', { data: { ms: ms.id } });
    ms.chapters.forEach((c) => {
      const len = c.words ? 0.22 + 0.78 * Math.sqrt(c.words / maxW) : 0.2;
      const el = Z.h('a.sliver.st-' + c.status + (opts.current === c.id ? '.cur' : '') + (c.hasFullText || c.opening ? '' : '.closed'), {
        href: '#studio/' + c.id, title: `${c.n} · ${c.title} · ${c.status} · ${Z.words(c.words)} words`, style: { width: Math.round(len * opts.w) + 'px', height: opts.row + 'px', marginBottom: opts.gap + 'px' }, data: { n: c.n },
      });
      wrap.append(el);
    });
    return wrap;
  };
})();
