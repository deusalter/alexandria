// yours.js — your notes are the Milky Way of this sky. The books are its constellations; what you write is the river of
// small stars that runs between them, all the way round the middle, a stretch of it for each folder.
const TAU = Math.PI * 2, GAP = 0.05, STEPS = 144;
// Where the name of a folder may stand in its stretch of the river: stays on or directly at its own cloud, never drifting outside it.
const PLACES = [0, 0.25, -0.25, 0.5, -0.5, 0.75, -0.75].flatMap((off) => [0, 0.2, -0.2, 0.45, -0.45, 0.7, -0.7].map((on) => [on, off])).sort((a, b) => Math.hypot(a[0], a[1] * 1.15) - Math.hypot(b[0], b[1] * 1.15));
const PLACES_RIM = [0.78, -0.78, 0.92, -0.92, 0.55, -0.55, 0].flatMap((off) => [0, 0.25, -0.25, 0.5, -0.5].map((on) => [on, off]));
const rnd = (k, salt) => { const x = Math.sin(k * 12.9898 + salt * 78.233) * 43758.5453; return x - Math.floor(x); };

/* sky: what buildSky returned. project(x, y, z, out) → { x, y, th } in the window; edge(): how far from the middle of the
   view the sky is drawn; bring(points, free): turns the view to them. light(): { ink, halo } to write with on a light sky
   an agent composed, null at night. taken(): the boxes in the window where other names
   stand already, letter by letter; stand(): told the same of your folders; river: is told where the notes are. */
export const milkyWay = ({ sky, project, edge, view, bring, light = () => null, taken = () => [], stand = () => {}, river = {} }) => (notes) => {
  const { count, folders, weight, x, y, r, seen } = notes; Object.assign(river, { count, folders, x, y, seen });
  // The bed of the river: an evenly wide band all round the pole, clear of the nearest constellation figures.
  const fewNotes = count > 0 && count <= 20;
  const inner = sky.C ? Math.max(fewNotes && count >= 5 ? 0.36 : 0.26, sky.rho[sky.pole] * (fewNotes && count >= 5 ? 1.62 : fewNotes ? 1.38 : 1.15)) : 0.34, bed = new Float32Array(STEPS), wide = new Float32Array(STEPS), outers = new Float32Array(STEPS);
  for (let s = 0; s < STEPS; s++) {
    const a = s / STEPS * TAU; let outer = fewNotes && sky.C <= 6 ? inner + (count >= 5 ? 0.68 : 0.48) : 1.75;
    for (let c = 0; c < sky.C; c++) {
      if (c === sky.pole) continue;
      const [cx, cy, cz] = sky.centre[c], th = Math.acos(Math.max(-1, Math.min(1, cz))), R = sky.rho[c] * 1.36;
      let d = Math.abs(Math.atan2(cy, cx) - a) % TAU; if (d > Math.PI) d = TAU - d;
      const reach = R / Math.max(0.2, Math.sin(th)); if (d < reach) outer = Math.min(outer, th - R * Math.sqrt(1 - (d / reach) ** 2));
    }
    outers[s] = Math.max(outer, inner + (fewNotes && count >= 5 ? 0.34 : 0.24));
  }
  let minOuter = Infinity;
  for (let s = 0; s < STEPS; s++) if (outers[s] < minOuter) minOuter = outers[s];
  const bandRoom = Math.max(fewNotes && count >= 5 ? 0.32 : 0.22, minOuter - inner);
  const uniformWide = fewNotes && count >= 5
    ? Math.max(0.16, Math.min(0.23, bandRoom * 0.42))
    : Math.max(0.10, Math.min(0.155, bandRoom * 0.34));
  for (let s = 0; s < STEPS; s++) {
    const capOuter = Math.min(outers[s], inner + bandRoom * 1.25);
    bed[s] = inner + (capOuter - inner) * 0.5;
    wide[s] = uniformWide;
  }
  const smooth = (v, times) => { for (let t = 0; t < times; t++) { const o = v.slice(); for (let s = 0; s < STEPS; s++) v[s] = (o[(s + STEPS - 1) % STEPS] + 2 * o[s] + o[(s + 1) % STEPS]) / 4; } };
  smooth(bed, 60);
  const read = (v, a) => { const t = ((a / TAU) % 1 + 1) % 1 * STEPS, s = Math.floor(t); return v[s % STEPS] + (v[(s + 1) % STEPS] - v[s % STEPS]) * (t - s); };
  river.band = { inner, read: (a) => [read(bed, a) - read(wide, a) * 1.28, read(bed, a) + read(wide, a) * 1.28] };
  const dir = (a, off) => { const th = read(bed, a) + off * read(wide, a), s = Math.sin(th); return [Math.cos(a) * s, Math.sin(a) * s, Math.cos(th)]; };
  // A stretch for each folder; the small ones get more than their share, or nobody could read their names.
  const share = folders.map((f) => Math.sqrt(f.notes.length) + 2), all = share.reduce((a, b) => a + b, 0), arcs = [];
  const place = new Float32Array(count * 3); let from = -2.2;
  folders.forEach((f, k) => {
    const span = TAU * share[k] / all - GAP; arcs.push({ from, span, mid: from + span / 2, name: f.name, unnamed: Boolean(f.unnamed), notes: f.notes, thick: Math.min(1, 0.35 + Math.sqrt(f.notes.length) / 22) });
    const held = f.notes.length <= 6 ? Math.min(0.86, 0.44 + 0.16 * f.notes.length) : Math.min(1, (0.4 + 0.35 * f.notes.length) / span);
    f.notes.forEach((n, q) => {
      // With few notes, spread each star cleanly so its title and links have room; with many, thicken the river.
      const along = f.notes.length <= 6
        ? 0.5 + ((q + 0.5) / f.notes.length - 0.5) * held
        : 0.5 + ((q + 0.5 + (rnd(n, 1) - 0.5) * 0.9) / f.notes.length - 0.5) * held;
      const g = (rnd(n, 2) + rnd(n, 3) + rnd(n, 4)) / 1.5 - 1;
      const off = f.notes.length <= 6
        ? (q % 2 ? 0.64 : -0.54)
        : f.notes.length > 3 ? g * 1.05 : (g < 0 ? -1 : 1) * (0.4 + 0.6 * Math.abs(g));
      place.set(dir(from + span * (0.04 + 0.92 * along), off), n * 3);
    });
    from += span + GAP;
  });
  const puffs = []; for (const a of arcs) { const m = Math.max(8, Math.round(a.span / 0.022)); for (let q = 0; q < m; q++) { const t = (q + 0.5) / m, salt = arcs.indexOf(a) * 310 + q; puffs.push({ f: arcs.indexOf(a), at: dir(a.from + a.span * t, (rnd(salt, 7) - 0.5) * 1.3), size: read(wide, a.from + a.span * t) * (0.4 + rnd(salt, 8) ** 2 * 1.3), a: a.thick * Math.min(1, 6 * Math.min(t, 1 - t) + 0.25) * (0.6 + 0.4 * rnd(salt, 9)) }); } }
  const glow = document.createElement('canvas'); glow.width = glow.height = 128;
  { const c = glow.getContext('2d'), g = c.createRadialGradient(64, 64, 0, 64, 64, 64); g.addColorStop(0, 'rgba(255, 238, 214, .5)'); g.addColorStop(0.35, 'rgba(236, 214, 214, .24)'); g.addColorStop(0.7, 'rgba(190, 186, 226, .07)'); g.addColorStop(1, 'rgba(180, 180, 230, 0)'); c.fillStyle = g; c.fillRect(0, 0, 128, 128); }
  const P = { x: 0, y: 0, th: 0 }, size = count <= 4 ? 5.2 : count <= 14 ? 3.8 : Math.max(0.85, Math.min(2.5, 10 / Math.pow(count, 0.34))); let last = '', scale = 1, named = [];   // the letters of your folders
  document.fonts?.load('20px "La Belle Aurore"').then(() => { last = ''; }).catch(() => {});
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
      if (light()) return;
      const far = edge() - 0.05, clear = 1 / (1 + 0.7 * (view().zoom - 1)); pen.globalCompositeOperation = 'lighter';   // from near the haze is thin, and the notes stand on the night
      for (const p of puffs) { project(p.at[0], p.at[1], p.at[2], P); if (P.th > far) continue; const s = p.size * scale * 1.9; pen.globalAlpha = p.a * (0.13 - 0.07 * dim) * clear * notes.begun[p.f]; pen.drawImage(glow, P.x - s, P.y - s, 2 * s, 2 * s); }
      pen.globalCompositeOperation = 'source-over'; pen.globalAlpha = 1;
    },
    dots(pen, shade) {
      const day = light();
      for (let k = 0; k < count; k++) {
        if (!seen[k]) continue; const s = shade(k), big = count <= 20 || r[k] > size * 1.15;
        if (big && s > 0.5 && !day) { pen.globalAlpha = (count <= 20 ? 0.72 : 0.55) * s; const q = r[k] * 4.2; pen.drawImage(glow, x[k] - q, y[k] - q, 2 * q, 2 * q); }
        pen.globalAlpha = s * (count <= 20 ? 0.96 : (0.62 + 0.38 * rnd(k, 5))); pen.fillStyle = day ? day.ink : (count <= 20 || rnd(k, 6) > 0.72 ? '#ffe3b8' : '#fffaf0'); pen.beginPath(); pen.arc(x[k], y[k], r[k], 0, TAU); pen.fill();
      }
      pen.globalAlpha = 1;
    },
    others: () => [...taken(), ...named],
    names(pen, shade) {
      const basePx = Math.round(Math.max(19, Math.min(34, scale * 0.115))); pen.textBaseline = 'alphabetic'; pen.lineJoin = 'round';
      const a0 = {}, a1 = {}, full = [], mine = [];
      const measureRun = (name, px) => {
        const at = name.indexOf(' · '), preEnd = at > 0 ? at + 3 : 0;
        const prePx = Math.max(12, Math.round(px * 0.78)), mainFont = this.font(px), preFont = this.font(prePx);
        const letters = [...name], widths = [], extents = [], isPre = [];
        let seenChars = 0;
        for (let i = 0; i < letters.length; i++) {
          const pre = preEnd > 0 && seenChars < preEnd;
          isPre.push(pre);
          const lpx = pre ? prePx : px;
          pen.font = pre ? preFont : mainFont;
          const m = pen.measureText(letters[i]);
          const w = m.width;
          widths.push(w);
          const leftOver = Math.max(0, m.actualBoundingBoxLeft || 0);
          const rightExtent = Math.max(w, m.actualBoundingBoxRight || 0, lpx * 0.35);
          const asc = Math.max(m.actualBoundingBoxAscent || 0, lpx * 0.62);
          const desc = Math.max(m.actualBoundingBoxDescent || 0, lpx * 0.28);
          extents.push([leftOver, rightExtent, asc, desc]);
          seenChars += letters[i].length;
        }
        return { letters, widths, extents, isPre, px, prePx, mainFont, preFont };
      };
      const rotatedBox = (gx, gy, rot, w, ext, lpx, halo) => {
        // fillText(c, -w / 2, lpx * 0.3): compute the true rotated ink + halo AABB.
        const [leftOver, rightExtent, asc, desc] = ext;
        const x0 = -w / 2 - leftOver - halo;
        const x1 = -w / 2 + rightExtent + halo;
        const y0 = lpx * 0.3 - asc - halo;
        const y1 = lpx * 0.3 + desc + halo;
        const c = Math.cos(rot), s = Math.sin(rot);
        let minX = Infinity, minY = Infinity, maxX = -Infinity, maxY = -Infinity;
        for (const [lx, ly] of [[x0, y0], [x1, y0], [x0, y1], [x1, y1]]) {
          const px = gx + lx * c - ly * s, py = gy + lx * s + ly * c;
          if (px < minX) minX = px;
          if (px > maxX) maxX = px;
          if (py < minY) minY = py;
          if (py > maxY) maxY = py;
        }
        return [minX, minY, maxX, maxY];
      };
      const writtenLine = (arc, run, on, off, maxSpanMul = 0.96, stayInArc = true) => {
        const { letters, widths, extents, isPre, px, prePx } = run;
        const all = widths.reduce((s, w) => s + w, 0), pace = (at) => { curve(at, off, a0); curve(at + 0.02, off, a1); return Math.hypot(a1.x - a0.x, a1.y - a0.y) / 0.02; };
        const mid = arc.mid + on * Math.max(0, arc.span - all / Math.max(1, pace(arc.mid))) / 2;
        const speed = pace(mid); if (speed < 1 || a0.th > edge() - 0.1) return null;
        const way = a1.x < a0.x ? -1 : 1; if (all > speed * arc.span * maxSpanMul) return null;
        let t = mid - way * all / speed / 2; const glyphs = [], boxes = [];
        for (let k = 0; k < letters.length; k++) {
          const step = way * widths[k] / speed, atT = t + step / 2;
          if (stayInArc && (atT < arc.from || atT > arc.from + arc.span)) return null;
          curve(atT, off, a0); curve(atT + way * 0.01, off, a1);
          const lpx = isPre[k] ? prePx : px, rot = Math.atan2(a1.y - a0.y, a1.x - a0.x);
          const halo = (isPre[k] ? 2.5 : 3) + 1.5;
          glyphs.push([letters[k], a0.x, a0.y, rot, widths[k], isPre[k], lpx]);
          boxes.push(rotatedBox(a0.x, a0.y, rot, widths[k], extents[k], lpx, halo));
          t += step;
        }
        return { glyphs, boxes, run };
      };
      const writtenStacked = (arc, preText, mainText, px, on, off, stayInArc = true) => {
        const prePx = Math.max(11, Math.round(px * 0.78));
        const r1 = measureRun(preText, prePx);
        r1.isPre.fill(true);
        const r2 = measureRun(mainText, px);
        const topOff = Math.max(-0.82, Math.min(0.82, off - 0.32));
        const botOff = Math.max(-0.82, Math.min(0.82, off + 0.32));
        // Order inner/outer so the parent line reads above the main line in screen space
        curve(arc.mid, topOff, a0); curve(arc.mid, botOff, a1);
        const firstOff = a0.y <= a1.y ? topOff : botOff;
        const secondOff = a0.y <= a1.y ? botOff : topOff;
        const w1 = writtenLine(arc, r1, on, firstOff, stayInArc ? 0.96 : 1.25, stayInArc);
        const w2 = writtenLine(arc, r2, on, secondOff, stayInArc ? 0.96 : 1.25, stayInArc);
        if (!w1 || !w2) return null;
        return { glyphs: [...w1.glyphs, ...w2.glyphs], boxes: [...w1.boxes, ...w2.boxes], run: { preFont: this.font(prePx), mainFont: this.font(px) } };
      };
      const books = taken(), on = (boxes, others) => boxes.reduce((many, a) => many + others.some((b) => a[0] < b[2] && a[2] > b[0] && a[1] < b[3] && a[3] > b[1]), 0);
      const starBoxes = fewNotes
        ? Array.from({ length: count }, (_, m) => seen[m] > 0 && [x[m] - r[m] - 8, y[m] - r[m] - 8, x[m] + r[m] + 8, y[m] + r[m] + 8]).filter(Boolean)
        : [];
      // With very few notes (e.g. 2 linked notes in one folder), also keep the folder heading off the chord between them.
      if (fewNotes && count <= 6) {
        for (let a = 0; a < count; a++) {
          for (let b = a + 1; b < count; b++) {
            if (!seen[a] || !seen[b]) continue;
            for (const frac of [0.3, 0.5, 0.7]) {
              const mx = x[a] + (x[b] - x[a]) * frac, my = y[a] + (y[b] - y[a]) * frac;
              starBoxes.push([mx - 12, my - 12, mx + 12, my + 12]);
            }
          }
        }
      }
      const spotList = fewNotes ? PLACES_RIM : PLACES;
      // Place larger folders first so a small neighbour never crowds out a larger one;
      // a folder the person is pointing at goes first so its waiting name appears cleanly.
      const pointed = notes.pointed ? notes.pointed() : -1;
      const order = arcs.map((_, f) => f).sort((a, b) => (b === pointed) - (a === pointed) || arcs[b].notes.length - arcs[a].notes.length || a - b);
      for (const f of order) {
        const arc = arcs[f];
        if (arc.unnamed) continue;
        const isPointed = f === pointed;
        const atSep = arc.name.indexOf(' · ');
        const prePart = atSep > 0 ? `${arc.name.slice(0, atSep).trim()} ·` : '';
        const mainPart = atSep > 0 ? arc.name.slice(atSep + 3).trim() : arc.name;
        let best = null, least = Infinity;
        const spanMul = isPointed ? 1.45 : 0.96;
        for (const kSize of [1, 0.88, 0.76, 0.66]) {
          const tryPx = Math.max(13, Math.round(basePx * kSize));
          const run = measureRun(arc.name, tryPx);
          for (const at of [arc.at || spotList[0], ...spotList]) {
            const cands = prePart
              ? [writtenLine(arc, run, ...at, spanMul, !isPointed), writtenStacked(arc, prePart, mainPart, tryPx, ...at, !isPointed)]
              : [writtenLine(arc, run, ...at, spanMul, !isPointed)];
            for (const w of cands) {
              if (!w) continue;
              const cost = on(w.boxes, books) + on(w.boxes, full) * 4 + (starBoxes.length ? on(w.boxes, starBoxes) * 2 : 0);
              if (cost < least) { least = cost; best = w; arc.at = at; }
              if (!cost) break;
            }
            if (least === 0) break;
          }
          if (best && least === 0) break;
        }
        if (!best || least > 0) continue;
        // Leave clear dark sky between neighbouring folder names and their halos.
        full.push(...best.boxes.map(([l, t, r, b]) => [l - 6, t - 6, r + 6, b + 6])); mine.push({ name: arc.name, boxes: best.boxes });
        for (const pass of [0, 1]) for (const [c, gx, gy, rot, w, isPre, lpx] of best.glyphs) {
          pen.save(); pen.translate(gx, gy); pen.rotate(rot); pen.globalAlpha = shade(f) * (isPre ? 0.86 : 1);
          pen.font = isPre ? best.run.preFont : best.run.mainFont;
          if (pass) { pen.fillStyle = light()?.ink || '#fff3d6'; pen.fillText(c, -w / 2, lpx * 0.3); } else { pen.strokeStyle = light()?.halo || 'rgba(6, 9, 20, .78)'; pen.lineWidth = isPre ? 4 : 5; pen.strokeText(c, -w / 2, lpx * 0.3); }
          pen.restore();
        }
      }
      pen.globalAlpha = 1; named = full; stand(mine);
    },
    world: true,
    bring(list, free, books) { const of = (v, k) => [v[3 * k], v[3 * k + 1], v[3 * k + 2]]; bring([...list.map((k) => of(place, k)), ...books.map((i) => of(sky.pos, i))], free); },
    view: () => null, giveBack() {},
  };
};
