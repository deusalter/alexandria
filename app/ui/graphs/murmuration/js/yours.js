// yours.js — your notes are the lights on the water, nearest to you. The books are the flocks in the sky; what you write
// lies under them as lanterns set afloat, a flotilla for each folder, smaller and closer together towards the far shore.
const rnd = (k, salt) => { const x = Math.sin(k * 12.9898 + salt * 78.233) * 43758.5453; return x - Math.floor(x); };
const TAU = Math.PI * 2, HOME = Math.tan(19.5 * Math.PI / 180);

/* sky(): { fwd, right, up, tanH, horizon } of the camera; home(): the same where all the flocks are in view; there(): where it is going. The water is
   a plane one unit under the eye. night(): from 0 to 1, how much farther the light of a lantern carries. corner: how much of the lower left the app keeps for itself, [w, h]. years(): the boxes of the years on the shore. */
export const lanterns = ({ sky, home, there = home, reduced, corner = [0, 0], night = () => 0, dusk = () => ['46, 30, 66', '22, 16, 44'], years = () => [] }) => (notes) => {
  const { count, folders, weight, x, y, r, seen } = notes;
  const px = new Float32Array(count), pd = new Float32Array(count), size = Math.max(1.9, Math.min(6.4, 24 / Math.pow(count, 0.33)));
  const share = folders.map((f) => Math.sqrt(f.notes.length) + 3), all = share.reduce((a, b) => a + b, 0);
  let order = [], names = [], named = [], laid = '', last = '', swell = 0, W = 0, H = 0;
  let off = 0, near = 1, to = { off: 0, near: 1 };   // the current: it carries them all aside, and closer together, so that what you follow comes into sight
  // where a place in the window lies on the water when all the flocks are in view
  const onWater = (sx, sy, h) => {
    const a = (sx - W / 2) / (H / 2) * h.tanH, b = (H / 2 - sy) / (H / 2) * h.tanH, d = [0, 1, 2].map((q) => h.fwd[q] + h.right[q] * a + h.up[q] * b);
    return [d[0] / -d[1], d[2] / d[1]];   // to the right, and away
  };
  const measure = document.createElement('canvas').getContext('2d');
  function lay(font) {
    const h = home(), top = h.horizon + Math.max(Math.min(34, (H - h.horizon) * 0.3), H * 0.045), deep = H - 10 - top, letters = Math.round(Math.max(20, Math.min(30, H * 0.029)));
    names = []; let from = 18; measure.font = font(letters);
    folders.forEach((f, k) => {
      const wide = (W - 36) * share[k] / all, mid = from + wide / 2, text = f.name, atSep = text.indexOf(' · ');
      const pre = atSep > 0 ? text.slice(0, atSep).trim() : '', main = atSep > 0 ? text.slice(atSep + 3).trim() : text;
      const prePx = Math.max(13, Math.round(letters * 0.78));
      let textW = 0, twoLines = false;
      if (pre) {
        measure.font = font(prePx); const pw = measure.measureText(`${pre} · `).width, pw2 = measure.measureText(`${pre} ·`).width;
        measure.font = font(letters); const mw = measure.measureText(main).width;
        if (pw + mw <= wide * 0.94) { textW = pw + mw; twoLines = false; }
        else { textW = Math.max(pw2, mw); twoLines = true; }
      } else {
        measure.font = font(letters); textW = measure.measureText(text).width;
      }
      const half = Math.min(wide / 2, textW / 2 + 10);
      const under = mid - half < corner[0] && top + deep * 0.62 + letters > H - corner[1], at = top + deep * (k % 2 && !under ? 0.62 : 0.4);
      const held = Math.min(wide, 150 + 70 * f.notes.length), left = mid - held / 2;   // a few alone on a wide water keep near their name
      names.push({ text, pre, main, prePx, twoLines, unnamed: Boolean(f.unnamed), px: letters, at: onWater(mid, at, h), fits: !f.unnamed && textW / 2 + 6 < wide / 2 + 8 });
      let q = 0, n = 0;
      while (n < f.notes.length) {
        q++; const room = q < f.notes.length * 5 + 60;   // in a very small window they lie where they can
        const u = (0.5 + q * 0.7548776662466927) % 1, v = ((0.5 + q * 0.5698402909980532) % 1) ** 1.18, away = Math.min(26, held * 0.09), sx = left + away / 2 + u * (held - away) + (rnd(q, 1) + rnd(q, 2) - 1) * away * (0.5 + v), sy = top + Math.max(0, Math.min(1, v + (rnd(q, 3) - 0.5) * 0.05)) * deep;
        if (room && Math.abs(sx - mid) < half && Math.abs(sy - at + letters * 0.12) < letters * 0.62) continue;   // calm water around its name
        if (room && sx < corner[0] && sy > H - corner[1]) continue;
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
    ink: '#fff6e2', halo: 'rgba(34, 20, 44, .8)', thread: '#ffd79a', titleSize: 22,
    font: (n) => `500 ${n}px "Caveat", cursive`,
    moving: () => off !== to.off || near !== to.near,
    step(dt, wind, win) {
      W = win.w; H = win.h; if (!reduced) swell += dt * wind;
      const go = reduced ? 1 : 1 - Math.exp(-dt / 0.3); off += (to.off - off) * go; near += (to.near - near) * go;
      if (Math.abs(to.off - off) < 0.3 && Math.abs(to.near - near) < 1e-3) { off = to.off; near = to.near; }
      const S = sky(), now = [W, H, S.horizon.toFixed(1), S.tanH.toFixed(4), S.fwd[0].toFixed(4), swell.toFixed(2), off.toFixed(1), near.toFixed(4), night().toFixed(2)].join(); if (now === last) return false; last = now;
      if (laid !== W + 'x' + H) { laid = W + 'x' + H; lay(this.font); }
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
    names(pen, shade) {
      named = []; const S = sky(); pen.textBaseline = 'middle'; pen.lineJoin = 'round';
      names.forEach((n, f) => {
        if (n.unnamed || !n.fits || !project(S, n.at[0], n.at[1], o) || o[1] > H - 8) return;
        o[0] = off + near * o[0]; pen.strokeStyle = 'rgba(34, 20, 44, .6)'; pen.fillStyle = '#fff3d8';
        if (n.pre && n.twoLines) {
          pen.textAlign = 'center';
          const y1 = o[1] - n.px * 0.46, y2 = o[1] + n.px * 0.44;
          pen.font = this.font(n.prePx); pen.globalAlpha = shade(f) * 0.86; pen.lineWidth = 4;
          pen.strokeText(`${n.pre} ·`, o[0], y1); pen.fillText(`${n.pre} ·`, o[0], y1);
          const w1 = pen.measureText(`${n.pre} ·`).width;
          pen.font = this.font(n.px); pen.globalAlpha = shade(f); pen.lineWidth = 5;
          pen.strokeText(n.main, o[0], y2); pen.fillText(n.main, o[0], y2);
          const half = Math.max(w1, pen.measureText(n.main).width) / 2;
          named.push([o[0] - half, y1 - n.prePx * 0.55, o[0] + half, y2 + n.px * 0.55]);
        } else if (n.pre) {
          pen.textAlign = 'left';
          pen.font = this.font(n.prePx); const w1 = pen.measureText(`${n.pre} · `).width;
          pen.font = this.font(n.px); const w2 = pen.measureText(n.main).width;
          const x0 = o[0] - (w1 + w2) / 2;
          pen.font = this.font(n.prePx); pen.globalAlpha = shade(f) * 0.86; pen.lineWidth = 4;
          pen.strokeText(`${n.pre} · `, x0, o[1] + n.px * 0.04); pen.fillText(`${n.pre} · `, x0, o[1] + n.px * 0.04);
          pen.font = this.font(n.px); pen.globalAlpha = shade(f); pen.lineWidth = 5;
          pen.strokeText(n.main, x0 + w1, o[1]); pen.fillText(n.main, x0 + w1, o[1]);
          named.push([x0, o[1] - n.px * 0.6, x0 + w1 + w2, o[1] + n.px * 0.6]);
        } else {
          pen.textAlign = 'center'; pen.font = this.font(n.px); pen.globalAlpha = shade(f); pen.lineWidth = 5;
          pen.strokeText(n.text, o[0], o[1]); pen.fillText(n.text, o[0], o[1]);
          const half = pen.measureText(n.text).width / 2; named.push([o[0] - half, o[1] - n.px * 0.6, o[0] + half, o[1] + n.px * 0.6]);
        }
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
