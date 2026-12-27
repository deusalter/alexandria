// yours.js — your notes are the Milky Way of this sky. The books are its constellations; what you write is the river of
// small stars that runs between them, all the way round the middle, a stretch of it for each folder.
const TAU = Math.PI * 2, GAP = 0.05, STEPS = 144;
// Where the name of a folder may stand in its stretch of the river: so much of the room it leaves there on from the middle, and so far to a bank.
const PLACES = [0, 0.35, -0.35, 0.75, -0.75, 1.15, -1.15, 1.6, -1.6, 2.1, -2.1].flatMap((off) => [0, 0.25, -0.25, 0.5, -0.5, 0.75, -0.75, 1, -1].map((on) => [on, off])).sort((a, b) => Math.hypot(...a) - Math.hypot(...b));
const rnd = (k, salt) => { const x = Math.sin(k * 12.9898 + salt * 78.233) * 43758.5453; return x - Math.floor(x); };

/* sky: what buildSky returned. project(x, y, z, out) → { x, y, th } in the window; edge(): how far from the middle of the
   view the sky is drawn; bring(points, free): turns the view to them. light(): { ink, halo } to write with on a light sky
   an agent composed, null at night. taken(): the boxes in the window where other names
   stand already, letter by letter; stand(): told the same of your folders; river: is told where the notes are. */
export const milkyWay = ({ sky, project, edge, view, bring, light = () => null, taken = () => [], stand = () => {}, river = {} }) => (notes) => {
  const { count, folders, weight, x, y, r, seen } = notes; Object.assign(river, { count, x, y, seen });
  // The bed of the river: between the figure at the pole and the figures around it, wherever there is most room.
  const inner = sky.C ? sky.rho[sky.pole] * 1.12 : 0.3, bed = new Float32Array(STEPS), wide = new Float32Array(STEPS);
  for (let s = 0; s < STEPS; s++) {
    const a = s / STEPS * TAU; let outer = 1.75;
    for (let c = 0; c < sky.C; c++) {
      if (c === sky.pole) continue;
      const [cx, cy, cz] = sky.centre[c], th = Math.acos(Math.max(-1, Math.min(1, cz))), R = sky.rho[c] * 1.12;
      let d = Math.abs(Math.atan2(cy, cx) - a) % TAU; if (d > Math.PI) d = TAU - d;
      const reach = R / Math.max(0.2, Math.sin(th)); if (d < reach) outer = Math.min(outer, th - R * Math.sqrt(1 - (d / reach) ** 2));
    }
    outer = Math.max(outer, inner + 0.16); bed[s] = inner + (outer - inner) * 0.5; wide[s] = (outer - inner) * 0.3;
  }
  const smooth = (v, times) => { for (let t = 0; t < times; t++) { const o = v.slice(); for (let s = 0; s < STEPS; s++) v[s] = (o[(s + STEPS - 1) % STEPS] + 2 * o[s] + o[(s + 1) % STEPS]) / 4; } };
  smooth(bed, 40); smooth(wide, 30);
  const read = (v, a) => { const t = ((a / TAU) % 1 + 1) % 1 * STEPS, s = Math.floor(t); return v[s % STEPS] + (v[(s + 1) % STEPS] - v[s % STEPS]) * (t - s); };
  const dir = (a, off) => { const th = read(bed, a) + off * read(wide, a), s = Math.sin(th); return [Math.cos(a) * s, Math.sin(a) * s, Math.cos(th)]; };
  // A stretch for each folder; the small ones get more than their share, or nobody could read their names.
  const share = folders.map((f) => Math.sqrt(f.notes.length) + 2), all = share.reduce((a, b) => a + b, 0), arcs = [], subArcs = [];
  const place = new Float32Array(count * 3); let from = -2.2;
  folders.forEach((f, k) => {
    const span = TAU * share[k] / all - GAP;
    arcs.push({ from, span, mid: from + span / 2, name: f.name, unnamed: Boolean(f.unnamed), count: f.notes.length, thick: Math.min(1, 0.35 + Math.sqrt(f.notes.length) / 22) });
    // Group notes by real subfolder name (`subName`) so zooming nearer reveals the folders inside each region in order along the river.
    const bySub = new Map();
    for (const n of f.notes) {
      const sn = (notes.subName ? notes.subName(n) : '') || '';
      if (!bySub.has(sn)) bySub.set(sn, []);
      bySub.get(sn).push(n);
    }
    const groups = [...bySub.entries()].sort((a, b) => b[1].length - a[1].length || (a[0] < b[0] ? -1 : 1));
    const held = Math.min(1, (0.4 + 0.35 * f.notes.length) / span);   // a few alone in a long stretch keep near their name
    let cursor = 0;
    for (const [sn, list] of groups) {
      const gStart = cursor;
      for (let i = 0; i < list.length; i++) {
        const n = list[i], q = cursor++;
        const along = 0.5 + ((q + 0.5 + (rnd(n, 1) - 0.5) * 0.7) / f.notes.length - 0.5) * held;
        const g = (rnd(n, 2) + rnd(n, 3) + rnd(n, 4)) / 1.5 - 1;
        const off = f.notes.length > 3 ? g * 1.05 : (g < 0 ? -1 : 1) * (0.4 + 0.6 * Math.abs(g));
        place.set(dir(from + span * (0.04 + 0.92 * along), off), n * 3);
      }
      if (sn && list.length >= 4 && groups.length > 1) {
        const s0 = from + span * (0.04 + 0.92 * (0.5 + (gStart / f.notes.length - 0.5) * held));
        const s1 = from + span * (0.04 + 0.92 * (0.5 + (cursor / f.notes.length - 0.5) * held));
        const subSpan = Math.max(0.03, s1 - s0);
        subArcs.push({ f: k, from: s0, span: subSpan, mid: (s0 + s1) / 2, name: sn, count: list.length });
      }
    }
    from += span + GAP;
  });
  subArcs.sort((a, b) => b.count - a.count || (a.name < b.name ? -1 : 1));
  const puffs = []; for (const a of arcs) { const m = Math.max(8, Math.round(a.span / 0.022)); for (let q = 0; q < m; q++) { const t = (q + 0.5) / m, salt = arcs.indexOf(a) * 310 + q; puffs.push({ f: arcs.indexOf(a), at: dir(a.from + a.span * t, (rnd(salt, 7) - 0.5) * 1.3), size: read(wide, a.from + a.span * t) * (0.4 + rnd(salt, 8) ** 2 * 1.3), a: a.thick * Math.min(1, 6 * Math.min(t, 1 - t) + 0.25) * (0.6 + 0.4 * rnd(salt, 9)) }); } }
  const glow = document.createElement('canvas'); glow.width = glow.height = 128;
  { const c = glow.getContext('2d'), g = c.createRadialGradient(64, 64, 0, 64, 64, 64); g.addColorStop(0, 'rgba(255, 238, 214, .5)'); g.addColorStop(0.35, 'rgba(236, 214, 214, .24)'); g.addColorStop(0.7, 'rgba(190, 186, 226, .07)'); g.addColorStop(1, 'rgba(180, 180, 230, 0)'); c.fillStyle = g; c.fillRect(0, 0, 128, 128); }
  const P = { x: 0, y: 0, th: 0 }, size = Math.max(0.85, Math.min(2.5, 10 / Math.pow(count, 0.34))); let last = '', scale = 1, winW = 1280, winH = 800, named = [];   // the letters of your folders
  const curve = (a, off, out) => { const [dx, dy, dz] = dir(a, off); return project(dx, dy, dz, out); };
  return {
    get ink() { return light()?.ink || '#fff8e8'; }, get halo() { return light()?.halo || 'rgba(5, 8, 18, .85)'; }, get thread() { return light()?.ink || '#ffeecb'; }, titleSize: 20,
    font: (px) => `400 ${px}px "La Belle Aurore", "IM Fell English", cursive`,
    step(dt, wind, win) {
      const v = view(), now = v.key + win.w + 'x' + win.h + (light()?.ink || ''); if (now === last) return false; last = now; scale = v.scale; winW = win.w; winH = win.h;
      const grow = Math.min(2.6, Math.pow(v.zoom, 0.45)), far = edge() - 0.03;
      for (let k = 0; k < count; k++) { project(place[k * 3], place[k * 3 + 1], place[k * 3 + 2], P); x[k] = P.x; y[k] = P.y; r[k] = size * grow * (0.62 + 0.9 * Math.sqrt(weight[k])); seen[k] = P.th < far && P.x > -20 && P.x < win.w + 20 && P.y > -20 && P.y < win.h + 20 ? 1 : 0; }
      return true;
    },
    under(pen, dim) {
      if (light()) return;
      const far = edge() - 0.05, clear = 1 / (1 + 0.7 * (view().zoom - 1)); pen.globalCompositeOperation = 'lighter';   // from near the haze is thin, and the notes stand on the night
      for (const p of puffs) { project(p.at[0], p.at[1], p.at[2], P); if (P.th > far) continue; const s = p.size * scale * 1.9; pen.globalAlpha = p.a * (0.13 - 0.09 * dim) * clear * notes.begun[p.f]; pen.drawImage(glow, P.x - s, P.y - s, 2 * s, 2 * s); }
      pen.globalCompositeOperation = 'source-over'; pen.globalAlpha = 1;
    },
    dots(pen, shade) {
      const day = light();
      for (let k = 0; k < count; k++) {
        if (!seen[k]) continue; const s = shade(k), big = r[k] > size * 1.15;
        if (big && s > 0.5 && !day) { pen.globalAlpha = 0.55 * s; const q = r[k] * 4.2; pen.drawImage(glow, x[k] - q, y[k] - q, 2 * q, 2 * q); }
        pen.globalAlpha = s * (0.62 + 0.38 * rnd(k, 5)); pen.fillStyle = day ? day.ink : rnd(k, 6) > 0.72 ? '#ffe3b8' : '#fffaf0'; pen.beginPath(); pen.arc(x[k], y[k], r[k], 0, TAU); pen.fill();
      }
      pen.globalAlpha = 1;
    },
    others: () => [...taken(), ...named],
    names(pen, shade) {
      const zoom = view().zoom || 1;
      const nearer = zoom >= 1.55 && subArcs.length > 0;
      const px = Math.round(Math.max(nearer ? 16 : 19, Math.min(nearer ? 26 : 34, scale * (nearer ? 0.08 : 0.115))));
      pen.font = this.font(px); pen.textBaseline = 'alphabetic'; pen.lineJoin = 'round';
      const a0 = {}, a1 = {}, full = [], mine = [];
      /** Written along the river, letter by letter, the way it is read from here: so far on from the middle, so far off to a bank. */
      const written = (arc, letters, widths, on, off, stretchMul = 1.25) => {
        const all = widths.reduce((s, w) => s + w, 0), pace = (at) => { curve(at, off, a0); curve(at + 0.02, off, a1); return Math.hypot(a1.x - a0.x, a1.y - a0.y) / 0.02; };
        const mid = arc.mid + on * Math.max(0, arc.span - all / Math.max(1, pace(arc.mid))) / 2;   // it does not leave its stretch
        const speed = pace(mid); if (speed < 1 || a0.th > edge() - 0.1) return null;
        if (a0.x < 12 || a0.x > winW - 12 || a0.y < 12 || a0.y > winH - 12) return null;
        const way = a1.x < a0.x ? -1 : 1;
        if (stretchMul > 0 ? all > speed * arc.span * stretchMul : all > speed * 0.65) return null;
        let t = mid - way * all / speed / 2; const glyphs = [], boxes = [], h = px * 0.56;
        for (let k = 0; k < letters.length; k++) {
          const step = way * widths[k] / speed; curve(t + step / 2, off, a0); curve(t + step / 2 + way * 0.01, off, a1);
          if (a0.th > edge() - 0.06 || a0.x < 8 || a0.x > winW - 8 || a0.y < 8 || a0.y > winH - 8) return null;
          glyphs.push([letters[k], a0.x, a0.y, Math.atan2(a1.y - a0.y, a1.x - a0.x), widths[k]]); boxes.push([a0.x - h, a0.y - h, a0.x + h, a0.y + h]); t += step;
        }
        return { glyphs, boxes };
      };
      const books = taken(), hits = (boxes, others) => boxes.some((a) => others.some((b) => a[0] < b[2] && a[2] > b[0] && a[1] < b[3] && a[3] > b[1]));
      const drawArc = (arc, fIdx, stretchMul = 1.25) => {
        if (arc.unnamed || !arc.name) return false;
        const alpha = shade(fIdx);
        if (alpha < 0.05) return false;
        const letters = [...arc.name], widths = letters.map((c) => pen.measureText(c).width);
        // STRICT zero-overlap: no two names may ever touch. Whatever finds no free room waits for the next step nearer.
        let best = null;
        for (const at of [arc.at || PLACES[0], ...PLACES]) {
          const w = written(arc, letters, widths, ...at, stretchMul);
          if (!w) continue;
          if (!hits(w.boxes, books) && !hits(w.boxes, full)) {
            best = w;
            arc.at = at;
            break;
          }
        }
        if (!best) return false;
        full.push(...best.boxes); mine.push({ name: arc.name, boxes: best.boxes });
        for (const pass of [0, 1]) for (const [c, gx, gy, rot, w] of best.glyphs) {
          pen.save(); pen.translate(gx, gy); pen.rotate(rot); pen.globalAlpha = alpha;
          if (pass) { pen.fillStyle = light()?.ink || '#fff3d6'; pen.fillText(c, -w / 2, px * 0.3); } else { pen.strokeStyle = light()?.halo || 'rgba(6, 9, 20, .78)'; pen.lineWidth = 5; pen.strokeText(c, -w / 2, px * 0.3); }
          pen.restore();
        }
        return true;
      };
      if (nearer) {
        let shown = 0;
        for (const sa of subArcs) {
          if (shown >= 22) break;
          if (drawArc(sa, sa.f, 0)) shown++;
        }
        if (shown === 0) arcs.forEach((arc, f) => drawArc(arc, f, 1.25));
      } else {
        arcs.forEach((arc, f) => drawArc(arc, f, 1.25));
      }
      pen.globalAlpha = 1; named = full; stand(mine);
    },
    world: true,
    bring(list, free, books) { const of = (v, k) => [v[3 * k], v[3 * k + 1], v[3 * k + 2]]; bring([...list.map((k) => of(place, k)), ...books.map((i) => of(sky.pos, i))], free); },
    view: () => null, giveBack() {},
  };
};
