// yours.js — your notes are the lights on the water, nearest to you. The books are the flocks in the sky; what you write
// lies under them as lanterns set afloat, a flotilla for each folder, smaller and closer together towards the far shore.
const rnd = (k, salt) => { const x = Math.sin(k * 12.9898 + salt * 78.233) * 43758.5453; return x - Math.floor(x); };
const TAU = Math.PI * 2, HOME = Math.tan(19.5 * Math.PI / 180);

/* sky(): { fwd, right, up, tanH, horizon } of the camera; home(): the same where all the flocks are in view; there(): where it is going. The water is
   a plane one unit under the eye. night(): from 0 to 1, how much farther the light of a lantern carries. corner: how much of the lower left the app keeps for itself, [w, h]. years(): the boxes of the years on the shore. */
export const lanterns = ({ sky, home, there = home, reduced, corner = [0, 0], night = () => 0, dusk = () => ['46, 30, 66', '22, 16, 44'], foldersDrawn = () => {}, years = () => [] }) => (notes) => {
  const { count, folders, weight, x, y, r, seen } = notes;
  const px = new Float32Array(count), pd = new Float32Array(count), size = count <= 4 ? 9.2 : count <= 16 ? 6.6 : Math.max(1.9, Math.min(6.4, 24 / Math.pow(count, 0.33)));
  const share = folders.map((f) => Math.sqrt(f.notes.length) + 3), all = share.reduce((a, b) => a + b, 0);
  let order = [], names = [], named = [], drawnNames = [], laid = '', last = '', swell = 0, W = 0, H = 0;
  let off = 0, near = 1, to = { off: 0, near: 1 };   // the current: it carries them all aside, and closer together, so that what you follow comes into sight
  // where a place in the window lies on the water when all the flocks are in view
  const onWater = (sx, sy, h) => {
    const a = (sx - W / 2) / (H / 2) * h.tanH, b = (H / 2 - sy) / (H / 2) * h.tanH, d = [0, 1, 2].map((q) => h.fwd[q] + h.right[q] * a + h.up[q] * b);
    return [d[0] / -d[1], d[2] / d[1]];   // to the right, and away
  };
  const measure = document.createElement('canvas').getContext('2d');
  const getCorner = () => (typeof corner === 'function' ? corner() : corner) || [0, 0];
  function lay(font) {
    const [cW, cH] = getCorner();
    const h = home(), top = h.horizon + Math.min(Math.max(44, H * 0.062), Math.max(12, (H - h.horizon) * 0.34)), deep = Math.max(24, H - 12 - top), letters = Math.round(Math.max(20, Math.min(30, H * 0.029)));
    names = []; let from = 18;
    const rows = folders.length > 8 ? [0.30, 0.54, 0.76] : count <= 16 ? [0.16, 0.46, 0.76] : [0.40, 0.62];
    const smallDepths = [0.46, 0.74, 0.88, 0.26];
    folders.forEach((f, k) => {
      const wide = (W - 36) * share[k] / all, mid = from + wide / 2, text = f.name, atSep = text.indexOf(' · ');
      const pre = atSep > 0 ? text.slice(0, atSep).trim() : '', main = atSep > 0 ? text.slice(atSep + 3).trim() : text;
      const roomW = Math.max(wide * 1.18, Math.min(W * 0.16, wide * 1.65));
      let fpx = letters, prePx = Math.max(11, Math.round(fpx * 0.78)), textW = 0, twoLines = false;
      const measureAt = (sz) => {
        const ps = Math.max(10, Math.round(sz * 0.78));
        if (pre) {
          measure.font = font(ps); const pw = measure.measureText(`${pre} · `).width, pw2 = measure.measureText(`${pre} ·`).width;
          measure.font = font(sz); const mw = measure.measureText(main).width;
          if (pw + mw <= wide * 0.94) return { w: pw + mw, two: false, ps };
          return { w: Math.max(pw2, mw), two: true, ps };
        }
        measure.font = font(sz);
        return { w: measure.measureText(text).width, two: false, ps };
      };
      for (let sz = letters; sz >= 13; sz -= 2) {
        const m = measureAt(sz);
        fpx = sz; prePx = m.ps; textW = m.w; twoLines = m.two;
        if (textW <= roomW) break;
      }
      const half = Math.min(roomW / 2, textW / 2 + 8);
      const halfH = twoLines ? fpx * 1.05 : fpx * 0.65;
      const rowFrac = count <= 6 && folders.length === 1 ? 0.14 : rows[k % rows.length];
      let at = top + deep * rowFrac;
      if (cW > 0 && cH > 0 && mid - half < cW && at + halfH > H - cH) {
        at = Math.max(top + halfH + 4, Math.min(top + deep * 0.24, H - cH - halfH - 8));
      }
      const held = Math.min(wide, count <= 6 ? Math.min(wide * 0.72, 220 * f.notes.length) : 150 + 70 * f.notes.length), left = mid - held / 2;
      names.push({ text, pre, main, prePx, twoLines, wide, unnamed: Boolean(f.unnamed), px: fpx, at: onWater(mid, at, h) });
      let q = 0, n = 0;
      if (f.notes.length <= 6 && count <= 16) {
        // With few notes, use the full depth of the water so lanterns and names breathe cleanly and stay off the tide marks and footer bar.
        f.notes.forEach((i, idx) => {
          const frac = (idx + 0.5) / f.notes.length;
          const sx = left + held * (0.12 + 0.76 * frac);
          const depthFrac = smallDepths[(idx + k * 2) % smallDepths.length];
          let sy = top + deep * depthFrac;
          if (cW > 0 && cH > 0 && sx < cW + 76 && sy > H - cH - 42) sy = top + deep * (0.42 + 0.14 * (idx % 2));
          if (Math.abs(sy - at) < 28) sy = at + (at > top + deep * 0.5 ? -36 : 36);
          sy = Math.max(top + 6, Math.min(H - 12, sy));
          const [a, d] = onWater(sx, sy, h); px[i] = a; pd[i] = d;
        });
      } else while (n < f.notes.length) {
        q++; const room = q < f.notes.length * 5 + 60;   // in a very small window they lie where they can
        const u = (0.5 + q * 0.7548776662466927) % 1, v = ((0.5 + q * 0.5698402909980532) % 1) ** 1.18, away = Math.min(26, held * 0.09), sx = left + away / 2 + u * (held - away) + (rnd(q, 1) + rnd(q, 2) - 1) * away * (0.5 + v), sy = top + Math.max(0, Math.min(1, v + (rnd(q, 3) - 0.5) * 0.05)) * deep;
        if (room && Math.abs(sx - mid) < half && Math.abs(sy - at + fpx * 0.12) < fpx * 0.62) continue;   // calm water around its name
        if (room && cW > 0 && cH > 0 && sx < cW && sy > H - cH) continue;
        const [a, d] = onWater(sx, sy, h), i = f.notes[n++]; px[i] = a; pd[i] = d;
      }
      from += wide;
    });
    order = [...pd.keys()].sort((a, b) => pd[b] - pd[a]);
  }
  const lamp = document.createElement('canvas'); lamp.width = 96; lamp.height = 144;
  {
    const c = lamp.getContext('2d'); let g = c.createRadialGradient(48, 48, 3, 48, 48, 47);
    g.addColorStop(0, 'rgba(255, 214, 130, .95)'); g.addColorStop(0.3, 'rgba(255, 158, 72, .42)'); g.addColorStop(0.65, 'rgba(255, 118, 60, .11)'); g.addColorStop(1, 'rgba(255, 100, 60, 0)'); c.fillStyle = g; c.fillRect(0, 0, 96, 96);
    for (const [at, wide, a] of [[69, 10, .5], [77, 7.5, .36], [86, 8.5, .24], [97, 5.5, .15], [109, 6.5, .08]]) { c.fillStyle = `rgba(255, 186, 104, ${a})`; c.beginPath(); c.ellipse(48, at, wide, 2.6, 0, 0, TAU); c.fill(); }   // its light on the ripples
    g = c.createLinearGradient(0, 34, 0, 62); g.addColorStop(0, '#fff6d8'); g.addColorStop(0.55, '#ffe09a'); g.addColorStop(1, '#ff9d45'); c.fillStyle = g; c.beginPath(); c.roundRect(37, 34, 22, 26, [7, 7, 3, 3]); c.fill();
  }
  // by night its light carries: around it, and over the water before it
  const shine = document.createElement('canvas'); shine.width = shine.height = 256;
  {
    const c = shine.getContext('2d'), pool = (y, wide, high, a) => {
      c.save(); c.translate(128, y); c.scale(wide, high); const g = c.createRadialGradient(0, 0, 0, 0, 0, 1);
      g.addColorStop(0, `rgba(255, 176, 88, ${a})`); g.addColorStop(0.35, `rgba(255, 146, 66, ${a * 0.42})`); g.addColorStop(1, 'rgba(255, 120, 56, 0)');
      c.fillStyle = g; c.beginPath(); c.arc(0, 0, 1, 0, TAU); c.fill(); c.restore();
    };
    pool(112, 112, 104, .5); pool(150, 124, 26, .5); pool(178, 26, 74, .55);
  }
  const project = (S, a, d, out) => {
    const f = a * S.fwd[0] - S.fwd[1] - d * S.fwd[2], q = a * S.right[0] - S.right[1] - d * S.right[2], u = a * S.up[0] - S.up[1] - d * S.up[2], k = H / 2 / S.tanH / Math.max(f, 1e-4);
    out[0] = W / 2 + q * k; out[1] = H / 2 - u * k; out[2] = k / (H / 2 / HOME); return f > 0.05;
  };
  const o = [0, 0, 1];
  return {
    ink: '#fffaf0', halo: 'rgba(48, 28, 62, .36)', haloWidth: 1.5, shadow: { color: 'rgba(34, 18, 48, .62)', blur: 8 }, thread: '#ffe3ad', titleSize: 20,
    font: (n) => `500 ${n}px "Caveat", cursive`,
    moving: () => off !== to.off || near !== to.near,
    step(dt, wind, win) {
      W = win.w; H = win.h; if (!reduced) swell += dt * wind;
      const go = reduced ? 1 : 1 - Math.exp(-dt / 0.3); off += (to.off - off) * go; near += (to.near - near) * go;
      if (Math.abs(to.off - off) < 0.3 && Math.abs(to.near - near) < 1e-3) { off = to.off; near = to.near; }
      const [cW, cH] = getCorner();
      const S = sky(), now = [W, H, cW, cH, S.horizon.toFixed(1), S.tanH.toFixed(4), S.fwd[0].toFixed(4), swell.toFixed(2), off.toFixed(1), near.toFixed(4), night().toFixed(2)].join(); if (now === last) return false; last = now;
      const layKey = `${W}x${H}:${cW}x${cH}`;
      if (laid !== layKey) { laid = layKey; lay(this.font); }
      for (let k = 0; k < count; k++) {
        const ok = project(S, px[k], pd[k], o); x[k] = off + near * o[0] + Math.sin(swell * 0.5 + k * 2.4) * 1.5 * o[2]; y[k] = o[1] + Math.sin(swell * 0.8 + k) * 0.8 * o[2];
        r[k] = size * (0.75 + 0.6 * Math.sqrt(weight[k])) * Math.min(3, Math.pow(o[2] * 4.6, 0.62)); seen[k] = ok && x[k] > -30 && x[k] < W + 30 && y[k] < H + 30 ? 1 : 0;
      }
      return true;
    },
    under(pen, dim) {
      const top = sky().horizon; if (top > H) return;   // near you the water is deep, and shows what floats on it
      const [far, by] = dusk(), g = pen.createLinearGradient(0, top, 0, H); g.addColorStop(0, `rgba(${far}, 0)`); g.addColorStop(0.22, `rgba(${far}, .3)`); g.addColorStop(1, `rgba(${by}, .8)`); pen.fillStyle = g; pen.fillRect(0, top, W, H - top);
    },
    dots(pen, shade) {
      if (night() > 0) {
        pen.globalCompositeOperation = 'lighter';
        for (const k of order) { if (!seen[k]) continue; const q = r[k] * 6; pen.globalAlpha = shade(k) * night(); pen.drawImage(shine, x[k] - q, y[k] - q * 0.875, 2 * q, 2 * q); }
        pen.globalCompositeOperation = 'source-over';
      }
      for (const k of order) { if (!seen[k]) continue; const q = r[k] * 3.4; pen.globalAlpha = shade(k); pen.drawImage(lamp, x[k] - q, y[k] - q, 2 * q, 3 * q); }
      pen.globalAlpha = 1;
    },
    others: () => [...named, ...years()],
    drawn: () => drawnNames.slice(),
    names(pen, shade) {
      named = []; foldersDrawn(named); drawnNames = []; const S = sky(); pen.textBaseline = 'middle'; pen.lineJoin = 'round';
      const [cW, cH] = getCorner();
      const footBox = cW > 0 && cH > 0 ? [0, H - cH, cW, H] : null;
      const hitsRect = (a, b) => b[0] < a[2] + 4 && a[0] < b[2] + 4 && b[1] < a[3] + 2 && a[1] < b[3] + 2;
      const hits = (b) => named.some((a) => hitsRect(a, b)) || (footBox && hitsRect(footBox, b));
      const liftClear = (box, y) => {
        if (!footBox || !hitsRect(footBox, box)) return y;
        const halfH = (box[3] - box[1]) / 2;
        const lifted = H - cH - halfH - 8;
        return lifted > S.horizon + halfH + 8 ? lifted : null;
      };
      names.forEach((n, f) => {
        if (n.unnamed || !project(S, n.at[0], n.at[1], o) || o[1] > H - 8) return;
        o[0] = off + near * o[0];
        if (o[0] < -40 || o[0] > W + 40) return;
        const slotW = Math.max(48, n.wide * near * 1.65);
        const cx = Math.max(12 + Math.min(slotW / 2, 60), Math.min(W - 12 - Math.min(slotW / 2, 60), o[0]));
        pen.save();
        pen.shadowColor = 'rgba(34, 18, 48, .58)'; pen.shadowBlur = 8; pen.shadowOffsetY = 1;
        pen.strokeStyle = 'rgba(48, 28, 62, .36)'; pen.fillStyle = '#fff9eb';
        const lpx = near > 1.15 ? Math.min(30, Math.round(n.px * Math.min(1.25, near))) : n.px;
        const ppx = Math.max(10, Math.round(lpx * 0.78));
        if (n.pre && n.twoLines) {
          pen.textAlign = 'center';
          pen.font = this.font(ppx); const w1 = Math.min(slotW, pen.measureText(`${n.pre} ·`).width);
          pen.font = this.font(lpx); const w2 = Math.min(slotW, pen.measureText(n.main).width);
          const half = Math.max(w1, w2) / 2;
          let cy = o[1], y1 = cy - lpx * 0.46, y2 = cy + lpx * 0.44;
          let box = [cx - half, y1 - ppx * 0.55, cx + half, y2 + lpx * 0.55];
          const lifted = liftClear(box, cy);
          if (lifted === null) { pen.restore(); return; }
          if (lifted !== cy) { cy = lifted; y1 = cy - lpx * 0.46; y2 = cy + lpx * 0.44; box = [cx - half, y1 - ppx * 0.55, cx + half, y2 + lpx * 0.55]; }
          if (hits(box)) { pen.restore(); return; }
          pen.font = this.font(ppx); pen.globalAlpha = shade(f) * 0.88; pen.lineWidth = 1.4;
          pen.strokeText(`${n.pre} ·`, cx, y1, slotW); pen.fillText(`${n.pre} ·`, cx, y1, slotW);
          pen.font = this.font(lpx); pen.globalAlpha = shade(f); pen.lineWidth = 1.6;
          pen.strokeText(n.main, cx, y2, slotW); pen.fillText(n.main, cx, y2, slotW);
          named.push(box); drawnNames.push(n.text);
        } else if (n.pre) {
          pen.textAlign = 'left';
          pen.font = this.font(ppx); const w1 = pen.measureText(`${n.pre} · `).width;
          pen.font = this.font(lpx); const w2 = pen.measureText(n.main).width;
          let cy = o[1];
          const x0 = cx - (w1 + w2) / 2;
          let box = [x0, cy - lpx * 0.6, x0 + w1 + w2, cy + lpx * 0.6];
          const lifted = liftClear(box, cy);
          if (lifted === null) { pen.restore(); return; }
          if (lifted !== cy) { cy = lifted; box = [x0, cy - lpx * 0.6, x0 + w1 + w2, cy + lpx * 0.6]; }
          if (hits(box)) { pen.restore(); return; }
          pen.font = this.font(ppx); pen.globalAlpha = shade(f) * 0.88; pen.lineWidth = 1.4;
          pen.strokeText(`${n.pre} · `, x0, cy + lpx * 0.04); pen.fillText(`${n.pre} · `, x0, cy + lpx * 0.04);
          pen.font = this.font(lpx); pen.globalAlpha = shade(f); pen.lineWidth = 1.6;
          pen.strokeText(n.main, x0 + w1, cy); pen.fillText(n.main, x0 + w1, cy);
          named.push(box); drawnNames.push(n.text);
        } else {
          pen.textAlign = 'center'; pen.font = this.font(lpx);
          const half = Math.min(slotW, pen.measureText(n.text).width) / 2;
          let cy = o[1];
          let box = [cx - half, cy - lpx * 0.6, cx + half, cy + lpx * 0.6];
          const lifted = liftClear(box, cy);
          if (lifted === null) { pen.restore(); return; }
          if (lifted !== cy) { cy = lifted; box = [cx - half, cy - lpx * 0.6, cx + half, cy + lpx * 0.6]; }
          if (hits(box)) { pen.restore(); return; }
          pen.globalAlpha = shade(f); pen.lineWidth = 1.6;
          pen.strokeText(n.text, cx, cy, slotW); pen.fillText(n.text, cx, cy, slotW);
          named.push(box); drawnNames.push(n.text);
        }
        pen.restore();
      });
      pen.textAlign = 'start'; pen.globalAlpha = 1;
    },
    bring(list, free, books, also = list) {
      const going = there(), at = (k) => (project(going, px[k], pd[k], o), o[0]), all = list.map(at), a = Math.min(...all), b = Math.max(...all), edge = Math.min(40, free.w * 0.12), wide = free.w - 2 * edge;
      // What is tied to them and lies as low as the line at the foot comes to the right of where that ends, if there is room.
      const from = free.line + size * 3, end = free.x + free.w - edge, first = Math.min(...[...also].map((k) => { const v = at(k); return o[1] + size * 3 > free.y + free.h ? v : Infinity; }));
      const beside = b > first ? Math.max(0, end - from) / (b - first) : 1, clear = first < Infinity && beside > 0.5;
      const n = Math.min(1, wide / Math.max(1, b - a), clear ? beside : 1), inside = (v) => Math.max(free.x + edge, Math.min(v, free.x + free.w - edge - (b - a) * n));
      const off = inside(a * n + W * (1 - n) / 2) - a * n;   // no further than it has to be
      to = { near: n, off: clear ? Math.max(off, from - first * n) : off };
    },
    view: () => to, giveBack: (v) => { to = v || { off: 0, near: 1 }; },
  };
};
