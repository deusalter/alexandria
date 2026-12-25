// yours.js — your notes are the Milky Way of this sky. The books are its constellations; what you write is the river of
// small stars that runs between them from page to page, a stretch of it for each folder. They are the stars you found yourself:
// drawn by hand, and named by hand.
import { riverOf } from './plate.js';
const TAU = Math.PI * 2, FIRST = 0.055, LAST = 0.945, GAP = 0.012;
const rnd = (k, salt) => { const x = Math.sin(k * 12.9898 + salt * 78.233) * 43758.5453; return x - Math.floor(x); };

/* sky: what buildSky returned. project(x, y, z, out) → { x, y, th } in the window; edge(): how far from the middle of the
   view the sky is drawn; bring(points, free): turns the view to them. light(): { ink, halo } to write with on paper or
   on a light sky an agent composed, null at night. */
export const milkyWay = ({ sky, project, edge, view, bring, light = () => null }) => (notes) => {
  const { count, folders, weight, x, y, r, seen } = notes;
  const river = sky.river || riverOf(1280, 736, 37), dir = river.at;
  // A stretch for each folder; the small ones get more than their share, or nobody could read their names.
  const share = folders.map((f) => Math.sqrt(f.notes.length) + 2), all = share.reduce((a, b) => a + b, 0), room = LAST - FIRST - GAP * (folders.length - 1), gap = room > 0.5 ? GAP : 0, arcs = [];
  const place = new Float32Array(count * 3); let from = FIRST;
  folders.forEach((f, k) => {
    const span = (LAST - FIRST - gap * (folders.length - 1)) * share[k] / all; arcs.push({ from, span, mid: from + span / 2, name: f.name, thick: Math.min(1, 0.35 + Math.sqrt(f.notes.length) / 22) });
    const held = Math.min(1, (0.14 + 0.09 * f.notes.length) / (span * river.long));   // a few alone in a long stretch keep near their name
    f.notes.forEach((n, q) => {
      // thicker in the middle of the river than at its banks
      const along = 0.5 + ((q + 0.5 + (rnd(n, 1) - 0.5) * 0.9) / f.notes.length - 0.5) * held, g = (rnd(n, 2) + rnd(n, 3) + rnd(n, 4)) / 1.5 - 1;
      const under = f.notes.length <= 3 || Math.abs(along - 0.5) * span * river.long < 0.0068 * f.name.length + 0.02;   // where the name is written
      const off = under ? (g < 0 ? -1 : 1) * (0.5 + 0.55 * Math.abs(g)) : g * 1.05;
      place.set(dir(from + span * (0.04 + 0.92 * along), off), n * 3);
    });
    from += span + gap;
  });
  const puffs = []; for (const a of arcs) { const m = Math.max(8, Math.round(a.span * river.long / 0.018)); for (let q = 0; q < m; q++) { const t = (q + 0.5) / m, salt = arcs.indexOf(a) * 310 + q; puffs.push({ f: arcs.indexOf(a), at: dir(a.from + a.span * t, (rnd(salt, 7) - 0.5) * 1.5), size: river.half * (0.45 + rnd(salt, 8) ** 2 * 1.2), a: a.thick * Math.min(1, 6 * Math.min(t, 1 - t) + 0.25) * (0.6 + 0.4 * rnd(salt, 9)) }); } }
  const spot = (stops) => { const s = document.createElement('canvas'); s.width = s.height = 128; const c = s.getContext('2d'), g = c.createRadialGradient(64, 64, 0, 64, 64, 64); for (const [at, colour] of stops) g.addColorStop(at, colour); c.fillStyle = g; c.fillRect(0, 0, 128, 128); return s; };
  const glow = spot([[0, 'rgba(226, 232, 255, .5)'], [0.35, 'rgba(196, 208, 246, .26)'], [0.7, 'rgba(160, 176, 232, .08)'], [1, 'rgba(150, 168, 230, 0)']]);
  const wash = spot([[0, 'rgba(94, 132, 158, .34)'], [0.6, 'rgba(94, 132, 158, .2)'], [0.86, 'rgba(94, 132, 158, .1)'], [1, 'rgba(94, 132, 158, 0)']]);
  const P = { x: 0, y: 0, th: 0 }, size = Math.max(0.85, Math.min(2.5, 10 / Math.pow(count, 0.34))); let last = '', scale = 1;
  const curve = (a, off, out) => { const [dx, dy, dz] = dir(a, off); return project(dx, dy, dz, out); };
  return {
    get ink() { return light()?.ink || '#fff8e8'; }, get halo() { return light()?.halo || 'rgba(5, 8, 18, .85)'; }, get thread() { return light()?.ink || '#ffeecb'; }, titleSize: 20,
    font: (px) => `400 ${px}px "La Belle Aurore", "IM Fell English", cursive`,
    step(dt, wind, win) {
      const v = view(), now = v.key + win.w + 'x' + win.h + (light()?.ink || ''); if (now === last) return false; last = now; scale = v.scale;
      const grow = Math.min(2.6, Math.pow(v.zoom, 0.45)), far = edge() - 0.03;
      for (let k = 0; k < count; k++) { project(place[k * 3], place[k * 3 + 1], place[k * 3 + 2], P); x[k] = P.x; y[k] = P.y; r[k] = size * grow * (0.62 + 0.9 * Math.sqrt(weight[k])); seen[k] = P.th < far && P.x > -20 && P.x < win.w + 20 && P.y > -20 && P.y < win.h + 20 ? 1 : 0; }
      return true;
    },
    under(pen, dim) {
      const day = light(), far = edge() - 0.05; if (day && !day.wash) return;
      pen.globalCompositeOperation = day ? 'source-over' : 'lighter';
      for (const p of puffs) { project(p.at[0], p.at[1], p.at[2], P); if (P.th > far) continue; const s = p.size * scale * 1.9; pen.globalAlpha = p.a * (day ? 0.30 - 0.14 * dim : 0.21 - 0.12 * dim) * notes.begun[p.f]; pen.drawImage(day ? wash : glow, P.x - s, P.y - s, 2 * s, 2 * s); }
      pen.globalCompositeOperation = 'source-over'; pen.globalAlpha = 1;
    },
    dots(pen, shade) {
      const day = light();
      for (let k = 0; k < count; k++) {
        if (!seen[k]) continue; const s = shade(k), big = r[k] > size * 1.15;
        if (big && s > 0.5 && !day) { pen.globalAlpha = 0.55 * s; const q = r[k] * 4.2; pen.drawImage(glow, x[k] - q, y[k] - q, 2 * q, 2 * q); }
        pen.globalAlpha = s * (0.7 + 0.3 * rnd(k, 5)); pen.fillStyle = pen.strokeStyle = day ? day.ink : rnd(k, 6) > 0.72 ? '#ffe3b8' : '#fffaf0'; pen.beginPath();
        if (r[k] < 1.7) { pen.arc(x[k], y[k], r[k], 0, TAU); pen.fill(); continue; }
        // a star as a hand makes it: three strokes over each other, none quite like the next
        for (let t = 0; t < 3; t++) { const a = (t + rnd(k, 11) + 0.24 * rnd(k, 12 + t)) * Math.PI / 3, l = r[k] * (1.35 + 0.5 * rnd(k, 15 + t)), dx = Math.cos(a) * l, dy = Math.sin(a) * l; pen.moveTo(x[k] - dx, y[k] - dy); pen.lineTo(x[k] + dx * 0.9, y[k] + dy * 0.9); }
        pen.lineWidth = Math.max(0.9, r[k] * 0.42); pen.lineCap = 'round'; pen.stroke();
      }
      pen.globalAlpha = 1;
    },
    names(pen, shade) {
      const large = Math.round(Math.max(20, Math.min(34, 21 * Math.sqrt(view().zoom)))); pen.textBaseline = 'alphabetic'; pen.lineJoin = 'round';
      const a0 = {}, a1 = {};
      arcs.forEach((arc, f) => {
        // written along the river, letter by letter, the way it is read from here
        let px = large; pen.font = this.font(px); const letters = [...arc.name]; let widths = letters.map((c) => pen.measureText(c).width), full = widths.reduce((s, w) => s + w, 0);
        curve(arc.mid, 0, a0); curve(arc.mid + 0.004, 0, a1); const speed = Math.hypot(a1.x - a0.x, a1.y - a0.y) / 0.004; if (speed < 1 || a0.th > edge() - 0.1) return;
        const way = a1.x < a0.x ? -1 : 1, fits = speed * arc.span * 1.04 / full;
        if (fits < 1) { if (px * fits < 14) return; px *= fits; widths = widths.map((w) => w * fits); full *= fits; pen.font = this.font(px); }   // a short stretch has a small name
        let t = arc.mid - way * full / speed / 2; const glyphs = [];
        for (let k = 0; k < letters.length; k++) { const step = way * widths[k] / speed; curve(t + step / 2, 0, a0); curve(t + step / 2 + way * 0.002, 0, a1); glyphs.push([letters[k], a0.x, a0.y, Math.atan2(a1.y - a0.y, a1.x - a0.x), widths[k]]); t += step; }
        for (const pass of [0, 1]) for (const [c, gx, gy, rot, w] of glyphs) {
          pen.save(); pen.translate(gx, gy); pen.rotate(rot); pen.globalAlpha = shade(f);
          if (pass) { pen.fillStyle = light()?.ink || '#fff3d6'; pen.fillText(c, -w / 2, px * 0.3); } else { pen.strokeStyle = light()?.halo || 'rgba(6, 9, 20, .78)'; pen.lineWidth = px * 0.24; pen.strokeText(c, -w / 2, px * 0.3); }
          pen.restore();
        }
      });
      pen.globalAlpha = 1;
    },
    world: true,
    bring(list, free, books) { const of = (v, k) => [v[3 * k], v[3 * k + 1], v[3 * k + 2]]; bring([...list.map((k) => of(place, k)), ...books.map((i) => of(sky.pos, i))], free); },
    view: () => null, giveBack() {},
  };
};
