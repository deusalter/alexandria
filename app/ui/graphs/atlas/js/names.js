/* Everything the Atlas writes: the names of the lands, set into the land like on a map and growing with it, and the titles of the
   notes, which come as you go nearer and never lie on one another. */
import { hex, mix } from './dress.js';

const MOST = 150, // titles at once
  CELL = 7,
  KEPT = 900; // titles kept as small pictures
const ease = (v, goal, dt, s) => { const x = v + (goal - v) * (1 - Math.exp(-dt / s)); return Math.abs(x - goal) < 0.02 ? goal : x; };
const step = (a, b, x) => { const t = Math.min(1, Math.max(0, (x - a) / (b - a))); return t * t * (3 - 2 * t); };
/** A long title ends after a whole word, unless that would leave next to nothing of it. */
const cut = (s, n) => {
  if (s.length <= n) return s;
  const whole = s.slice(0, n - 1).replace(/[\s,·:;—-]+\S*$/, '');
  return (whole.length > n * 0.55 ? whole : s.slice(0, n - 1)) + '…';
};

export function createNames(canvas, init) {
  let { nodes, lands, size, rank, edges = [], landOf = null } = init;
  const pen = canvas.getContext('2d');
  let look = null, inks = null, w = 1, h = 1, dpr = 1, unit = 1;
  // Precompute inter-land outgoing edges per top-level land so titles sit on the side with fewest lines.
  const topOf = k => { while (k >= 0 && lands[k].parent >= 0) k = lands[k].parent; return k; };
  let extEdges = [], shown = new Float32Array(0), landShown = new Float32Array(0), said = [], order = [];
  function rebuild(next, preserve = false) {
    const oldShownById = preserve ? new Map(nodes.map((n, i) => [n.id, shown[i] || 0])) : null;
    const oldLandShownById = preserve ? new Map(lands.map((l, k) => [l.id, landShown[k] || 0])) : null;
    const oldSaidById = preserve ? new Map(lands.map((l, k) => [l.id, said[k]])) : null;
    nodes = next.nodes;
    lands = next.lands;
    size = next.size;
    rank = next.rank;
    edges = next.edges || [];
    landOf = next.landOf || null;
    extEdges = lands.map(() => []);
    if (landOf && edges.length) {
      for (const e of edges) {
        if (e.source === e.target) continue;
        const ta = topOf(landOf[e.source]), tb = topOf(landOf[e.target]);
        if (ta >= 0 && tb >= 0 && ta !== tb) {
          extEdges[ta].push([e.source, e.target]);
          extEdges[tb].push([e.target, e.source]);
        }
      }
    }
    shown = new Float32Array(nodes.length);
    if (oldShownById) nodes.forEach((n, i) => { const v = oldShownById.get(n.id); if (v) shown[i] = v; });
    landShown = new Float32Array(lands.length);
    if (oldLandShownById) lands.forEach((l, k) => { const v = oldLandShownById.get(l.id); if (v) landShown[k] = v; });
    said = lands.map(l => (oldSaidById?.get(l.id) ? { ...oldSaidById.get(l.id) } : { px: 0, dx: NaN, dy: NaN, side: null }));
    order = nodes.map((_, i) => i).sort((a, b) => rank[b] - rank[a] || a - b);
    measured.clear();
  }
  const sprites = new Map();
  const NEW_ONES = 48; // titles written anew in one picture: all visible opening titles arrive within 1-2 frames
  let fresh = 0, firstFrame = true;
  const boxes = []; // of the names of lands as they stand now: [land, left, top, right, bottom]
  const landTexts = new Map(); // land index -> rendered label string (for tests & inspection)
  let taken = new Uint8Array(1), tw = 1, th = 1;
  const block = (l, t, r, b) => {
    for (let y = Math.max(0, t / CELL | 0); y <= Math.min(th - 1, b / CELL | 0); y++) taken.fill(1, y * tw + Math.max(0, l / CELL | 0), y * tw + Math.min(tw - 1, r / CELL | 0) + 1);
  };
  const free = (l, t, r, b) => {
    for (let y = Math.max(0, t / CELL | 0); y <= Math.min(th - 1, b / CELL | 0); y++) for (let x = Math.max(0, l / CELL | 0), e = Math.min(tw - 1, r / CELL | 0); x <= e; x++) if (taken[y * tw + x]) return false;
    return true;
  };
  const faceOf = i => (nodes[i].type === 'work' ? look.faces.book : look.faces.note);
  /** A title as a small picture: written once, then only laid down. */
  function sprite(i, full, px, strong) {
    const title = nodes[i].label || '';
    const key = `${nodes[i].id}|${title}|${full ? 1 : 0}|${px}|${strong ? 1 : 0}`;
    let s = sprites.get(key);
    if (s) return sprites.delete(key), sprites.set(key, s), s;
    if (!strong && fresh >= NEW_ONES) return null;
    fresh++;
    const said = full ? cut(title, 90) : cut(title, 30);
    const font = `${nodes[i].type === 'work' ? 'italic ' : ''}${strong ? 600 : 500} ${px}px ${faceOf(i)}`;
    pen.font = font;
    const wide = Math.ceil(pen.measureText(said).width), pad = 5, high = Math.ceil(px * 1.35);
    const c = document.createElement('canvas');
    c.width = Math.ceil((wide + 2 * pad) * dpr); c.height = Math.ceil((high + 2 * pad) * dpr);
    const p = c.getContext('2d');
    p.scale(dpr, dpr); p.font = font; p.textBaseline = 'alphabetic'; p.lineJoin = 'round';
    p.strokeStyle = inks.halo; p.lineWidth = 4.5; p.strokeText(said, pad, pad + px * 1.02);
    p.fillStyle = strong ? inks.ink : inks.title; p.fillText(said, pad, pad + px * 1.02);
    s = { c, w: wide + 2 * pad, h: high + 2 * pad, pad };
    sprites.set(key, s);
    if (sprites.size > KEPT) sprites.delete(sprites.keys().next().value);
    return s;
  }
  const measured = new Map(); // how wide a land's name is at 100 px
  rebuild(init, false);
  const SMALL = 19; // from here on the letters of the theme's titles can be read; below it the letters you write in are clearer
  const landFont = (l, px, small = px < SMALL) => `${look.theme === 'selvedge' || l.depth ? 500 : 400} ${px}px ${small ? look.faces.note : look.faces.land}`;
  const spaced = l => (l.depth ? 0.02 : 0.09);
  const landWide = (l, small = false) => {
    const key = (small ? 's ' : 'l ') + l.id;
    if (!measured.has(key)) {
      pen.font = landFont(l, 100, small); pen.letterSpacing = `${spaced(l) * 100}px`;
      measured.set(key, pen.measureText(l.name).width / 100);
      pen.letterSpacing = '0px';
    }
    return measured.get(key);
  };
  /** The names of the lands at this zoom, each right above what lies on its land: { px, x, y } in the world, y the middle of the
      line. A land's name stands above the names in it. */
  function lay(at, k, n0) {
    const all = [], n = 12;
    for (let i = lands.length - 1; i >= 0; i--) {
      const l = lands[i], full = l.name ? landWide(l) : 0, half = (l.reach || l.r) * k;
      const least = (l.depth ? 11.5 : 14) * unit, named = !l.depth || ((l.depth === 1 || l.r > 60) && half > 24);
      const px = l.name ? Math.max(named ? least : 0, Math.min(Math.min(l.em, (1.7 * l.inner) / full) * k, 92)) : 0, wide = l.name && px < SMALL ? landWide(l, true) : full;
      let left = Infinity, right = -Infinity, topMin = Infinity, botMax = -Infinity;
      const own = l.own, kids = l.kids.map(c => all[c]);
      for (const j of own) {
        const x = at[2 * j], y = at[2 * j + 1];
        if (x < left) left = x; if (x > right) right = x;
        if (y - size[j] < topMin) topMin = y - size[j];
        if (y + size[j] > botMax) botMax = y + size[j];
      }
      for (const c of kids) {
        if (c.left < left) left = c.left; if (c.right > right) right = c.right;
        if (c.topMin < topMin) topMin = c.topMin; if (c.botMax > botMax) botMax = c.botMax;
      }
      if (left > right) left = right = at[2 * (n0 + i)];
      if (topMin > botMax) topMin = botMax = at[2 * (n0 + i) + 1];
      // The upper and lower edges of the land, in twelve steps from left to right.
      const edge = new Float32Array(n).fill(Infinity), botEdge = new Float32Array(n).fill(-Infinity), span = Math.max(1, right - left);
      const put = (x0, x1, y) => { for (let s = Math.max(0, Math.floor(((x0 - left) / span) * n)), e = Math.min(n - 1, Math.floor(((x1 - left) / span) * n)); s <= e; s++) if (y < edge[s]) edge[s] = y; };
      const putB = (x0, x1, y) => { for (let s = Math.max(0, Math.floor(((x0 - left) / span) * n)), e = Math.min(n - 1, Math.floor(((x1 - left) / span) * n)); s <= e; s++) if (y > botEdge[s]) botEdge[s] = y; };
      for (const j of own) { put(at[2 * j], at[2 * j], at[2 * j + 1] - size[j]); putB(at[2 * j], at[2 * j], at[2 * j + 1] + size[j]); }
      for (const c of kids) {
        for (let s = 0; s < n; s++) {
          if (c.edge[s] < Infinity) put(c.left + ((c.right - c.left) * s) / n, c.left + ((c.right - c.left) * (s + 0.9)) / n, c.edge[s]);
          if (c.botEdge[s] > -Infinity) putB(c.left + ((c.right - c.left) * s) / n, c.left + ((c.right - c.left) * (s + 0.9)) / n, c.botEdge[s]);
        }
        if (c.shown) put(c.x - c.w / 2, c.x + c.w / 2, c.y - (c.px * 0.62) / k);
      }
      const w = (wide * px) / k;
      let x = (left + right) / 2, top = Infinity, bot = -Infinity;
      for (let s = 0; s < n; s++) {
        if (left + (span * (s + 1)) / n >= x - w / 2 && left + (span * s) / n <= x + w / 2) {
          if (edge[s] < top) top = edge[s];
          if (botEdge[s] > bot) bot = botEdge[s];
        }
      }
      if (top === Infinity) top = topMin;
      if (bot === -Infinity) bot = botMax;
      // Keep top-level land titles just outside the outer contour, scaled so tiny groups keep their names close.
      const shore = l.depth ? 10 : Math.max(22, Math.min(58, 16 + Math.sqrt(Math.max(1, l.all)) * 9));
      let y = top - shore - (px * 0.55) / k;
      if (!l.depth && l.name && extEdges[i].length > 0) {
        const cx = (left + right) / 2, cy = (topMin + botMax) / 2;
        const counts = { top: 0, bottom: 0, right: 0, left: 0 };
        const list = extEdges[i], stride = Math.max(1, Math.floor(list.length / 48));
        for (let idx = 0; idx < list.length; idx += stride) {
          const dst = list[idx][1];
          const dx = at[2 * dst] - cx, dy = at[2 * dst + 1] - cy;
          if (Math.abs(dy) >= Math.abs(dx)) {
            if (dy < 0) counts.top++; else counts.bottom++;
          } else {
            if (dx > 0) counts.right++; else counts.left++;
          }
        }
        const prev = said[i].side;
        const sides = [
          { side: 'top', score: counts.top + (prev === 'top' ? -2.5 : 0), x: cx, y: top - shore - (px * 0.55) / k },
          { side: 'bottom', score: counts.bottom + 0.35 + (prev === 'bottom' ? -2.5 : 0), x: cx, y: bot + shore + (px * 0.55) / k },
          { side: 'right', score: counts.right + 0.85 + (prev === 'right' ? -2.5 : 0), x: right + shore + w / 2, y: cy },
          { side: 'left', score: counts.left + 0.85 + (prev === 'left' ? -2.5 : 0), x: left - shore - w / 2, y: cy },
        ];
        sides.sort((a, b) => a.score - b.score);
        said[i].side = sides[0].side;
        x = sides[0].x;
        y = sides[0].y;
      }
      all[i] = { px, x, w, y, side: said[i].side || 'top', left, right, topMin, botMax, edge, botEdge, named, half, shown: !!l.name && (named || px > 11) };
    }
    return all;
  }
  return {
    boxes, landTexts, lay,
    update(next) { rebuild(next, true); },
    shownTitles: () => shown,
    shownLands: () => landShown,
    dress(d) {
      look = d; sprites.clear(); measured.clear();
      inks = { paper: hex(d.ground), halo: hex(d.ground) + 'e0', ink: hex(d.ink), title: hex(mix(d.ink, d.ground, 0.12)), soft: hex(d.soft) };
    },
    size(W, H, D) {
      w = W; h = H; dpr = D; unit = Math.max(1, Math.min(1.35, H / 950));
      canvas.width = Math.round(W * D); canvas.height = Math.round(H * D);
      tw = Math.ceil(W / CELL) + 1; th = Math.ceil(H / CELL) + 1; taken = new Uint8Array(tw * th);
      sprites.clear();
    },
    fontsCame() { sprites.clear(); measured.clear(); },
    /** How wide and high the name of a land is in the world, for the place it keeps free. */
    ofLand(l) { return [Math.min(l.em * landWide(l), 1.7 * l.inner), l.em]; },
    /** Returns true while something still comes or goes. */
    frame({ at, cam, near, lit, seen, dim, focus, hoverLand, dt, tint, n0, keep, close = [], right: end = w, notes = [], fading = [], reduced = false }) {
      let moving = false;
      pen.setTransform(1, 0, 0, 1, 0, 0);
      pen.clearRect(0, 0, canvas.width, canvas.height);
      pen.setTransform(dpr, 0, 0, dpr, 0, 0);
      if (fading.length) {
        pen.save();
        for (const f of fading) {
          const sx = (f.x - cam.x) * cam.k + w / 2, sy = (f.y - cam.y) * cam.k + h / 2;
          if (sx < -20 || sx > w + 20 || sy < -20 || sy > h + 20) continue;
          const a = Math.max(0, Math.min(1, f.t));
          const rad = Math.max(1, f.r * near * (0.35 + 0.65 * a));
          pen.globalAlpha = a * a * 0.85;
          pen.fillStyle = f.col || inks.soft;
          pen.beginPath();
          pen.arc(sx, sy, rad, 0, Math.PI * 2);
          pen.fill();
        }
        pen.restore();
      }
      taken.fill(0);
      fresh = 0;
      for (const [l, t, r, b] of keep) block(l, t, r, b);
      const laying = lay(at, cam.k, n0);
      const X = i => (at[2 * i] - cam.x) * cam.k + w / 2, Y = i => (at[2 * i + 1] - cam.y) * cam.k + h / 2;
      // The title you are looking at comes first: no other name lies in its way.
      const titlePx = i => Math.round((nodes[i].type === 'work' ? 14 : rank[i] > 6 ? 14 : 12.5) * unit * 2) / 2;
      // At the edge of the window a title moves inwards, so that none is cut off.
      const inside = (x, s) => Math.max(4 - s.pad, Math.min(end + s.pad - 4 - s.w, x - s.w / 2));
      if (focus >= 0) {
        const s = sprite(focus, true, titlePx(focus), true), top = Y(focus) + size[focus] * near + 1, left = inside(X(focus), s);
        block(left + 1, top + 2, left + s.w - 1, top + s.h - 4);
      }
      // ---------- plan agent marks first (block their words before lands/notes so nothing lies over anything)
      const plannedMarks = [];
      const islandBoxes = [];
      if (notes.length) {
        const agentInk = by => {
          const k = by === 'codex' ? 'codex' : by === 'antigravity' ? 'antigravity' : 'claude';
          const fallback = look.night
            ? { claude: '#ed9470', codex: '#78d4bd', antigravity: '#a3b5fa' }[k]
            : { claude: '#a8452b', codex: '#2e7061', antigravity: '#4757ad' }[k];
          try {
            const doc = window.parent !== window ? window.parent.document.documentElement : document.documentElement;
            const v = doc.ownerDocument.defaultView.getComputedStyle(doc).getPropertyValue(`--p-${k}`).trim();
            return v || fallback;
          } catch { return fallback; }
        };
        const pointsOf = item => {
          const pts = [];
          const pushLand = k => {
            if (k < 0 || k >= lands.length) return;
            const go = x => { for (const i of lands[x].own) pts.push([X(i), Y(i)]); for (const c of lands[x].kids) go(c); };
            go(k);
            if (!pts.length) pts.push([X(n0 + k), Y(n0 + k)]);
          };
          if (Array.isArray(item.nodes)) for (const i of item.nodes) pts.push([X(i), Y(i)]);
          else if (typeof item.node === 'number' && item.node >= 0) pts.push([X(item.node), Y(item.node)]);
          else if (typeof item.land === 'number' && item.land >= 0) pushLand(item.land);
          else if (Array.isArray(item.lands)) for (const k of item.lands) pushLand(k);
          return pts;
        };
        const organicHull = (pts, pad) => {
          if (pts.length === 1) {
            const [cx, cy] = pts[0], out = [];
            for (let a = 0; a < 12; a++) out.push([cx + Math.cos((a / 12) * Math.PI * 2) * pad, cy + Math.sin((a / 12) * Math.PI * 2) * pad]);
            return out;
          }
          if (pts.length === 2) {
            const [ax, ay] = pts[0], [bx, by] = pts[1], dx = bx - ax, dy = by - ay, d = Math.hypot(dx, dy) || 1;
            const ux = dx / d, uy = dy / d, nx = -uy, ny = ux, out = [];
            for (let a = 0; a < 6; a++) { const t = -Math.PI / 2 + (a / 5) * Math.PI; out.push([bx + (ux * Math.cos(t) + nx * Math.sin(t)) * pad, by + (uy * Math.cos(t) + ny * Math.sin(t)) * pad]); }
            for (let a = 0; a < 6; a++) { const t = Math.PI / 2 + (a / 5) * Math.PI; out.push([ax + (ux * Math.cos(t) + nx * Math.sin(t)) * pad, ay + (uy * Math.cos(t) + ny * Math.sin(t)) * pad]); }
            return out;
          }
          const s = pts.slice().sort((a, b) => a[0] - b[0] || a[1] - b[1]);
          const cross = (o, a, b) => (a[0] - o[0]) * (b[1] - o[1]) - (a[1] - o[1]) * (b[0] - o[0]);
          const lo = [], hi = [];
          for (const p of s) { while (lo.length >= 2 && cross(lo[lo.length - 2], lo[lo.length - 1], p) <= 0) lo.pop(); lo.push(p); }
          for (let i = s.length - 1; i >= 0; i--) { const p = s[i]; while (hi.length >= 2 && cross(hi[hi.length - 2], hi[hi.length - 1], p) <= 0) hi.pop(); hi.push(p); }
          lo.pop(); hi.pop();
          const hull = lo.concat(hi);
          if (hull.length < 3) return organicHull([s[0], s[s.length - 1]], pad);
          let cx = 0, cy = 0;
          for (const [x, y] of hull) { cx += x; cy += y; }
          cx /= hull.length; cy /= hull.length;
          return hull.map(([x, y]) => {
            const dx = x - cx, dy = y - cy, d = Math.hypot(dx, dy) || 1;
            return [x + (dx / d) * pad, y + (dy / d) * pad];
          });
        };
        const clampBox = (l, t, tw_, th_) => {
          const clean = l >= 6 && l + tw_ <= end - 6 && t >= 6 && t + th_ <= h - 6;
          const cl = Math.max(6, Math.min(Math.max(6, end - tw_ - 6), l));
          const ct = Math.max(6, Math.min(Math.max(6, h - th_ - 6), t));
          return { box: [cl, ct, cl + tw_, ct + th_], clean };
        };
        const pickFreeBox = cands => {
          for (const c of cands) if (c.clean && free(c.box[0], c.box[1], c.box[2], c.box[3])) return c;
          for (const c of cands) if (free(c.box[0], c.box[1], c.box[2], c.box[3])) return c;
          for (const c of cands) if (c.clean) return c;
          return cands[0];
        };
        for (const item of notes) {
          if (item.kind === 'island' && typeof item.land === 'number' && item.land >= 0) {
            const x = X(n0 + item.land), y = Y(n0 + item.land);
            const alpha = item.alpha != null ? item.alpha : 1;
            if (alpha < 0.02) continue;
            const px = Math.round(13 * unit);
            const label = cut(item.text || '', 22);
            pen.font = `500 ${px}px ${look.faces.note}`;
            const textHalf = Math.ceil(pen.measureText(label).width / 2) + 12;
            const rad = Math.max(24, Math.min(68, Math.max(18 + Math.sqrt(Math.max(1, item.count || 1)) * 4.5, textHalf)));
            if (x + rad < 0 || x - rad > end || y + rad < 0 || y - rad > h) continue;
            const box = [item.land, x - rad, y - rad, x + rad, y + rad];
            islandBoxes.push(box);
            block(box[1] - 3, box[2] - 3, box[3] + 3, box[4] + 3);
            plannedMarks.push({ kind: 'island', item, label, px, x, y, rad, alpha });
            continue;
          }
          const col = agentInk(item.by);
          const pts = pointsOf(item);
          if (!pts.length) continue;
          if (item.kind === 'ring' || item.kind === 'name') {
            const hull = organicHull(pts, item.kind === 'ring' ? 20 : 16);
            let minX = Infinity, minY = Infinity, maxX = -Infinity, maxY = -Infinity;
            for (const [hx, hy] of hull) { if (hx < minX) minX = hx; if (hx > maxX) maxX = hx; if (hy < minY) minY = hy; if (hy > maxY) maxY = hy; }
            const cx = (minX + maxX) / 2, cy = (minY + maxY) / 2;
            let labelPlan = null;
            if (item.text) {
              const txt = cut(item.text, 60);
              const px = Math.round(13 * unit);
              pen.font = `600 ${px}px ${look.faces.note}`;
              const tw_ = Math.ceil(pen.measureText(txt).width) + 8, th_ = Math.ceil(px * 1.35) + 4;
              const cands = [
                clampBox(cx - tw_ / 2, minY - th_ - 5, tw_, th_), // above
                clampBox(cx - tw_ / 2, maxY + 5, tw_, th_),       // below
                clampBox(maxX + 7, cy - th_ / 2, tw_, th_),       // right
                clampBox(minX - tw_ - 7, cy - th_ / 2, tw_, th_), // left
              ];
              const chosen = pickFreeBox(cands);
              block(chosen.box[0], chosen.box[1], chosen.box[2], chosen.box[3]);
              labelPlan = { txt, px, box: chosen.box };
            }
            plannedMarks.push({ kind: item.kind, item, col, hull, labelPlan });
          } else if (item.kind === 'arrow') {
            const [tx, ty] = pts[0];
            const nr = typeof item.node === 'number' && item.node >= 0 ? size[item.node] * near : 8;
            const r = nr + 9;
            const txt = item.text ? cut(item.text, 90) : '';
            // Same size as a prominent note title so the arrow's words read immediately.
            const px = Math.round(14 * unit * 2) / 2;
            pen.font = `600 ${px}px ${look.faces.note}`;
            const tw_ = txt ? Math.ceil(pen.measureText(txt).width) + 14 : 0;
            const th_ = txt ? Math.ceil(px * 1.45) + 6 : 0;
            // Count visible nodes inside a candidate label box so arrow words land in open space away from dots & lines.
            const crowdOf = box => {
              let hits = 0;
              const pad = 10;
              for (let j = 0; j < n0; j++) {
                if (seen[j] < 0.3) continue;
                const nx = X(j), ny = Y(j);
                if (nx >= box[0] - pad && nx <= box[2] + pad && ny >= box[1] - pad && ny <= box[3] + pad) hits++;
              }
              return hits;
            };
            const makeCand = (dx, dy, reach) => {
              const d = Math.hypot(dx, dy) || 1, ux = dx / d, uy = dy / d;
              const x1 = tx + ux * r, y1 = ty + uy * r;
              let x0 = x1 + ux * reach, y0 = y1 + uy * reach;
              let l = x0 + 6, t_ = y0 - th_ / 2;
              if (dx < -0.2) l = x0 - tw_ - 6;
              else if (Math.abs(dx) <= 0.2) { l = x0 - tw_ / 2; t_ = dy < 0 ? y0 - th_ - 5 : y0 + 5; }
              const { box, clean } = clampBox(l, t_, tw_, th_);
              if (!clean && txt) {
                x0 = Math.max(box[0], Math.min(box[2], x1));
                y0 = Math.max(box[1], Math.min(box[3], y1));
              }
              const isFree = !txt || free(box[0], box[1], box[2], box[3]);
              const crowd = txt ? crowdOf(box) : 0;
              const dist = Math.hypot((box[0] + box[2]) / 2 - tx, (box[1] + box[3]) / 2 - ty);
              return { tx, ty, nr, x0, y0, x1, y1, box, clean, isFree, crowd, dist };
            };
            const dirs = [[1, -0.65], [-1, -0.65], [0, -1], [0, 1], [1, 0.65], [-1, 0.65], [1, 0], [-1, 0]];
            const cands = [];
            for (const reach of [54, 86, 122]) for (const [dx, dy] of dirs) cands.push(makeCand(dx, dy, reach));
            cands.sort((a, b) =>
              (b.clean - a.clean) ||
              (b.isFree - a.isFree) ||
              (a.crowd - b.crowd) ||
              (a.dist - b.dist)
            );
            const chosen = cands[0];
            if (txt) block(chosen.box[0], chosen.box[1], chosen.box[2], chosen.box[3]);
            plannedMarks.push({ kind: 'arrow', item, col, txt, px, ...chosen });
          }
        }
        // Draw soft organic ring/gather territories underneath land & note titles so contours never cover words.
        const traceSpline = hull => {
          pen.beginPath();
          const m = hull.length;
          const startX = (hull[m - 1][0] + hull[0][0]) / 2, startY = (hull[m - 1][1] + hull[0][1]) / 2;
          pen.moveTo(startX, startY);
          for (let i = 0; i < m; i++) {
            const p = hull[i], q = hull[(i + 1) % m];
            pen.quadraticCurveTo(p[0], p[1], (p[0] + q[0]) / 2, (p[1] + q[1]) / 2);
          }
          pen.closePath();
        };
        pen.save();
        pen.lineJoin = 'round';
        pen.lineCap = 'round';
        for (const pm of plannedMarks) {
          if (pm.kind !== 'ring' && pm.kind !== 'name') continue;
          traceSpline(pm.hull);
          pen.globalAlpha = look.night ? 0.08 : 0.065;
          pen.fillStyle = pm.col;
          pen.fill();
          // Draw the contour in the hand of the theme (`look.lay`).
          pen.strokeStyle = pm.col;
          if (look.lay === 5) { // cloth: running stitch
            pen.globalAlpha = 0.85; pen.lineWidth = 1.4; pen.setLineDash([5, 4]); pen.stroke(); pen.setLineDash([]);
          } else if (look.lay === 4 || look.lay === 2) { // light / paper: soft glow + fine shore
            pen.globalAlpha = 0.22; pen.lineWidth = 5; pen.stroke();
            pen.globalAlpha = 0.82; pen.lineWidth = 1.25; pen.stroke();
          } else { // chart / engraved / screen / stone: cartographic shore + faint echo
            pen.globalAlpha = 0.26; pen.lineWidth = 3.6; pen.stroke();
            pen.globalAlpha = 0.86; pen.lineWidth = pm.kind === 'ring' ? 1.45 : 1.15; pen.stroke();
          }
        }
        pen.restore();
      }
      // What it is tied to, when that is little, comes before the small lands, but not over the name of a large one.
      const firsts = new Set(), large = boxes.filter(b => b[4] - b[2] > SMALL * 1.2);
      for (const i of close.sort((a, b) => rank[b] - rank[a])) {
        const x = X(i), y = Y(i), s = i !== focus && seen[i] > 0.4 && x > 0 && x < end && y > 0 && y < h && sprite(i, false, titlePx(i), false);
        if (!s || firsts.has(i)) continue;
        const left = inside(x, s), top = y + size[i] * near + 1, right = left + s.w, foot = top + s.h;
        if (large.some(b => left < b[3] && right > b[1] && top < b[4] && foot > b[2]) || !free(left + 5, top + 3, right - 5, foot - 6)) continue;
        block(left + 1, top + 2, right - 1, foot - 4); firsts.add(i);
      }
      const splitTwoWholeLines = (name, maxPx) => {
        const words = String(name || '').trim().split(/\s+/).filter(Boolean);
        if (words.length < 2) return null;
        let best = null;
        for (let s = 1; s < words.length; s++) {
          const l1 = words.slice(0, s).join(' ');
          const l2 = words.slice(s).join(' ');
          const w1 = pen.measureText(l1).width;
          const w2 = pen.measureText(l2).width;
          const mx = Math.max(w1, w2);
          if (mx > maxPx) continue;
          const bal = Math.abs(w1 - w2);
          if (!best || mx < best.mx - 1 || (Math.abs(mx - best.mx) <= 1 && bal < best.bal)) {
            best = { lines: [l1, l2], mx, bal };
          }
        }
        return best ? best.lines : null;
      };
      const wrapLandNameCut = (name, maxPx) => {
        const words = String(name || '').trim().split(/\s+/).filter(Boolean);
        if (!words.length) return [''];
        if (pen.measureText(name).width <= maxPx) return [name];
        let line1 = '';
        let i = 0;
        while (i < words.length) {
          const next = line1 ? `${line1} ${words[i]}` : words[i];
          if (line1 && pen.measureText(next).width > maxPx) break;
          line1 = next;
          i++;
        }
        if (i === 0) line1 = words[0];
        if (pen.measureText(line1).width > maxPx) {
          while (line1.length > 4 && pen.measureText(line1 + '…').width > maxPx) line1 = line1.slice(0, -1);
          return [line1.replace(/[\s,·:;—-]+$/, '') + '…'];
        }
        if (i >= words.length) return [line1];
        const rest = words.slice(i);
        const full2 = rest.join(' ');
        if (pen.measureText(full2).width <= maxPx) return [line1, full2];
        // End at a whole word whenever at least one word fits on the second line with "…".
        let line2 = '';
        for (let j = 0; j < rest.length; j++) {
          const next = line2 ? `${line2} ${rest[j]}` : rest[j];
          if (pen.measureText(next + '…').width > maxPx) break;
          line2 = next;
        }
        if (line2) return [line1, line2.replace(/[\s,·:;—-]+$/, '') + '…'];
        let w2 = rest[0];
        while (w2.length > 3 && pen.measureText(w2 + '…').width > maxPx) w2 = w2.slice(0, -1);
        return [line1, w2.replace(/[\s,·:;—-]+$/, '') + '…'];
      };
      // ---------- the lands
      boxes.length = 0;
      landTexts.clear();
      pen.textBaseline = 'middle'; pen.textAlign = 'center'; pen.lineJoin = 'round';
      for (let k = 0; k < lands.length; k++) {
        const l = lands[k];
        if (!l.name) continue;
        // The largest lands always say who they are; those in them as soon as they are large enough to be looked for.
        const { px: size_, named, half, x: wx, y: wy, left: wl, right: wr, topMin: wt, botMax: wb } = laying[k], s = said[k], ax = wx - at[2 * (n0 + k)], ay = wy - at[2 * (n0 + k) + 1], ease_ = Number.isNaN(s.dx) ? 1 : 1 - Math.exp(-dt / 0.12);
        if (Number.isNaN(s.dx)) (s.dx = ax), (s.dy = ay);
        s.dx += (ax - s.dx) * ease_; s.dy += (ay - s.dy) * ease_;
        const stillDrifting = (Math.abs(ax - s.dx) + Math.abs(ay - s.dy)) * cam.k > 0.35;
        if (!stillDrifting) { s.dx = ax; s.dy = ay; }
        let x = X(n0 + k) + s.dx * cam.k, y = Y(n0 + k) + s.dy * cam.k;
        const small = l.depth ? 10.5 : 9; // smaller than this nobody reads it
        let goal = l.there * (named ? 1 : step(small, small + 3.5, size_)) * (1 - step(Math.max(w, h) * 0.62, Math.max(w, h) * 1.05, half));
        if (l.depth === 0) goal = l.there * (1 - step(Math.max(w, h) * 0.75, Math.max(w, h) * 1.3, half));
        if (firstFrame) landShown[k] = reduced ? goal : goal > 0.02 ? Math.max(landShown[k], goal * 0.85) : 0;
        else landShown[k] = reduced ? goal : ease(landShown[k], goal, dt, 0.065);

        const landL = (wl - cam.x) * cam.k + w / 2, landR = (wr - cam.x) * cam.k + w / 2;
        const landT = (wt - cam.y) * cam.k + h / 2, landB = (wb - cam.y) * cam.k + h / 2;
        const landVisible = landR > 0 && landL < end && landB > 0 && landT < h;
        const winCap = Math.max(140, Math.min(end - 24, end * 0.42));
        const groupWide = Math.min(winCap, Math.max(160, landR - landL));
        const minPx = Math.max(10.5, (l.depth ? 10.5 : 12) * unit);

        const measureLines = (pxTry, lns) => {
          pen.font = landFont(l, pxTry);
          pen.letterSpacing = `${spaced(l) * pxTry}px`;
          const wd = lns.length === 1 && lns[0] === l.name
            ? landWide(l, pxTry < SMALL) * pxTry
            : Math.max(...lns.map(ln => pen.measureText(ln).width));
          const stepY = pxTry * 1.15;
          return { px: pxTry, lines: lns, wide: wd, high: pxTry + (lns.length - 1) * stepY, lineStep: stepY };
        };
        const tryPlace = (m) => {
          if (m.wide > end - 12) return null;
          let pxX = x, pxY = y;
          if (pxX - m.wide / 2 < 6 || pxX + m.wide / 2 > end - 6) {
            const minX = Math.max(6 + m.wide / 2, landL + m.wide / 2 - 12);
            const maxX = Math.min(end - 6 - m.wide / 2, landR - m.wide / 2 + 12);
            if (minX <= maxX) pxX = Math.max(minX, Math.min(maxX, pxX));
            else if (landVisible && m.wide <= end - 12) pxX = Math.max(6 + m.wide / 2, Math.min(end - 6 - m.wide / 2, pxX));
          }
          if (landVisible && (pxY - m.high / 2 < 6 || pxY + m.high / 2 > h - 6) && m.high <= h - 12) {
            pxY = Math.max(6 + m.high / 2, Math.min(h - 6 - m.high / 2, pxY));
          }
          const inBounds = (cx, cy) => cx - m.wide / 2 >= 4 && cx + m.wide / 2 <= end - 4 && cy - m.high * 0.55 >= 4 && cy + m.high * 0.55 <= h - 4;
          if (inBounds(pxX, pxY) && free(pxX - m.wide / 2, pxY - m.high * 0.45, pxX + m.wide / 2, pxY + m.high * 0.45)) {
            return { x: pxX, y: pxY, ...m };
          }
          const padY = l.depth ? 8 : 14;
          const alts = [
            [pxX, Math.max(6 + m.high / 2, landT - padY - m.high / 2)],
            [pxX, Math.min(h - 6 - m.high / 2, landB + padY + m.high / 2)],
            [Math.min(end - 6 - m.wide / 2, landR + 12 + m.wide / 2), (landT + landB) / 2],
            [Math.max(6 + m.wide / 2, landL - 12 - m.wide / 2), (landT + landB) / 2],
          ];
          for (const [ax2, ay2] of alts) {
            if (inBounds(ax2, ay2) && free(ax2 - m.wide / 2, ay2 - m.high * 0.45, ax2 + m.wide / 2, ay2 + m.high * 0.45)) {
              return { x: ax2, y: ay2, ...m };
            }
          }
          return null;
        };

        // Never cut a land's name while it can be shown whole:
        // (1) single line as wide as the group itself (up to 0.42 of the window),
        // (2) two whole balanced lines at natural size,
        // (3) smaller letters down to minPx (single line or two whole lines, up to 0.42 of the window),
        // (4) only if it still cannot fit whole, cut at a word boundary with "…".
        const hasSpace = /\s/.test(l.name.trim());
        const tryWholeAt = (pxTry, maxW) => {
          pen.font = landFont(l, pxTry);
          pen.letterSpacing = `${spaced(l) * pxTry}px`;
          const singleW = landWide(l, pxTry < SMALL) * pxTry;
          if (singleW <= maxW) {
            const p1 = tryPlace(measureLines(pxTry, [l.name]));
            if (p1) return p1;
          }
          if (hasSpace) {
            const two = splitTwoWholeLines(l.name, maxW);
            if (two) {
              const p2 = tryPlace(measureLines(pxTry, two));
              if (p2) return p2;
            }
          }
          return null;
        };

        const sizes = [];
        const topPx = Math.max(minPx, size_);
        for (let p = topPx; p >= minPx - 0.1; p *= 0.84) {
          sizes.push(Math.max(minPx, p));
          if (p <= minPx + 0.4) break;
        }
        let chosenLayout = tryWholeAt(topPx, groupWide);
        if (!chosenLayout) {
          for (let si = 1; si < sizes.length && !chosenLayout; si++) {
            chosenLayout = tryWholeAt(sizes[si], groupWide);
          }
        }
        if (!chosenLayout && winCap > groupWide + 1) {
          for (let si = 0; si < sizes.length && !chosenLayout; si++) {
            chosenLayout = tryWholeAt(sizes[si], winCap);
          }
        }
        if (!chosenLayout) {
          for (let si = sizes.length - 1; si >= 0 && !chosenLayout; si--) {
            const p = sizes[si];
            pen.font = landFont(l, p);
            pen.letterSpacing = `${spaced(l) * p}px`;
            const cutLines = wrapLandNameCut(l.name, winCap);
            chosenLayout = tryPlace(measureLines(p, cutLines));
            if (chosenLayout) break;
          }
        }
        if (!chosenLayout) {
          landShown[k] = Math.min(landShown[k], 0.02);
          continue;
        }
        const { px: usePx, lines, wide, high, lineStep } = chosenLayout;
        x = chosenLayout.x; y = chosenLayout.y;
        pen.font = landFont(l, usePx); pen.letterSpacing = `${spaced(l) * usePx}px`;
        if (goal >= 0.02 && (stillDrifting || landShown[k] !== goal)) moving = true;
        if (landShown[k] < 0.02) continue;
        const on = hoverLand === k;
        pen.globalAlpha = landShown[k] * (on ? 1 : (l.depth ? 0.86 : 0.95) * (1 - 0.45 * dim * (l.lit ? 0 : 1)));
        const dx = (spaced(l) * usePx) / 2;
        const y0 = y - ((lines.length - 1) * lineStep) / 2;
        for (let li = 0; li < lines.length; li++) {
          const ly = y0 + li * lineStep;
          pen.strokeStyle = inks.paper; pen.lineWidth = Math.max(6, usePx * 0.28); pen.strokeText(lines[li], x + dx, ly);
          pen.fillStyle = pen.strokeStyle = on ? inks.ink : tint[k]; pen.fillText(lines[li], x + dx, ly);
          if (look.fine && usePx >= SMALL) (pen.lineWidth = 0.35 + usePx * 0.009), pen.strokeText(lines[li], x + dx, ly);
        }
        const box = [k, x - wide / 2 - 4, y - high * 0.6, x + wide / 2 + 4, y + high * 0.6];
        boxes.push(box); block(box[1], box[2], box[3], box[4]);
        landTexts.set(k, lines.join('\n'));
      }
      pen.letterSpacing = '0px';
      // ---------- the notes
      let laid = 0;
      const want = new Set();
      const place = (i, full, strong) => {
        const x = X(i), y = Y(i);
        if (x < 0 || x > end || y < -30 || y > h + 30) return false;
        const px = titlePx(i), s = sprite(i, full, px, strong), r = size[i] * near;
        if (!s) return (moving = true), false;
        const top = y + r + 1, left = inside(x, s);
        if (!strong && !firsts.has(i) && !free(left + 5, top + 3, left + s.w - 5, top + s.h - 6)) return false;
        block(left + 1, top + 2, left + s.w - 1, top + s.h - 4);
        want.add(i);
        if (shown[i] < 1) {
          shown[i] = reduced ? 1 : firstFrame ? Math.max(shown[i], 0.78) : ease(shown[i], 1, dt, 0.06);
          moving ||= shown[i] < 1;
        }
        pen.globalAlpha = shown[i] * (strong ? 1 : 1 - 0.86 * dim * (1 - lit[i])) * seen[i];
        pen.drawImage(s.c, left, top - s.pad * 0.4, s.w, s.h);
        laid++;
        return true;
      };
      if (focus >= 0) place(focus, true, true);
      for (const i of firsts) if (!want.has(i)) place(i, false, false);
      const gate = 2.15 / Math.max(0.05, cam.k * 0.62 + cam.k ** 0.5 * 0.38);
      // those that stand out first, then those that were there a moment ago, then the weightiest
      if (dim > 0.05) for (const i of order) { if (laid > 60) break; if (i !== focus && lit[i] > 0.5 && seen[i] > 0.4) place(i, false, false); }
      for (let pass = 0; pass < 2 && laid < MOST; pass++)
        for (const i of order) {
          if (laid >= MOST) break;
          if (want.has(i) || seen[i] < 0.4 || 1 + rank[i] * 0.34 < gate || (pass === 0) !== shown[i] > 0.3) continue;
          place(i, cam.k > 5, false);
        }
      for (let i = 0; i < shown.length; i++) if (shown[i] > 0 && !want.has(i)) shown[i] = 0;
      // ---------- draw pre-planned agent labels, arrows, and shut islands into their reserved boxes
      if (plannedMarks.length) {
        for (const ib of islandBoxes) boxes.push(ib);
        pen.save();
        pen.lineJoin = 'round';
        pen.lineCap = 'round';
        for (const pm of plannedMarks) {
          if (pm.kind === 'island') {
            const { item, label, px, x, y, rad, alpha } = pm;
            const col = item.color || tint[item.land] || inks.ink;
            pen.globalAlpha = 0.94 * alpha;
            pen.beginPath(); pen.arc(x, y, rad, 0, Math.PI * 2);
            pen.fillStyle = hex(look.ground); pen.fill();
            pen.globalAlpha = 0.16 * alpha; pen.fillStyle = col; pen.fill();
            pen.globalAlpha = 0.9 * alpha; pen.strokeStyle = col; pen.lineWidth = 1.6; pen.stroke();
            pen.textAlign = 'center'; pen.textBaseline = 'middle';
            pen.font = `500 ${px}px ${look.faces.note}`;
            pen.fillStyle = hoverLand === item.land ? inks.ink : col;
            pen.fillText(label, x, y - 5);
            pen.font = `500 ${Math.round(10.5 * unit)}px ${look.faces.note}`;
            pen.fillStyle = inks.soft;
            pen.fillText(String(item.count || 0), x, y + 10);
          } else if ((pm.kind === 'ring' || pm.kind === 'name') && pm.labelPlan) {
            const { txt, px, box } = pm.labelPlan;
            const lx = (box[0] + box[2]) / 2, ly = (box[1] + box[3]) / 2;
            pen.globalAlpha = 0.96;
            pen.font = `600 ${px}px ${look.faces.note}`;
            pen.textAlign = 'center'; pen.textBaseline = 'middle';
            pen.strokeStyle = inks.halo; pen.lineWidth = 4;
            pen.strokeText(txt, lx, ly);
            pen.fillStyle = pm.col;
            pen.fillText(txt, lx, ly);
          } else if (pm.kind === 'arrow') {
            const { col, txt, px, tx, ty, nr, x0, y0, x1, y1, box } = pm;
            const ang = Math.atan2(y1 - y0, x1 - x0);
            const hl = 11.5, ha = 0.42;
            // Clear paper casing under the ring, shaft, and arrowhead so the arrow is the clearest line on the map.
            pen.globalAlpha = 0.92;
            pen.strokeStyle = inks.paper;
            pen.lineWidth = 6.5;
            pen.beginPath(); pen.arc(tx, ty, nr + 4.5, 0, Math.PI * 2); pen.stroke();
            pen.beginPath(); pen.moveTo(x0, y0); pen.lineTo(x1, y1); pen.stroke();
            // Agent-ink target ring, shaft, and arrowhead.
            pen.globalAlpha = 1;
            pen.strokeStyle = col; pen.fillStyle = col;
            pen.lineWidth = 2.1;
            pen.beginPath(); pen.arc(tx, ty, nr + 4.5, 0, Math.PI * 2); pen.stroke();
            pen.lineWidth = 2.6;
            pen.beginPath(); pen.moveTo(x0, y0); pen.lineTo(x1 - Math.cos(ang) * 4, y1 - Math.sin(ang) * 4); pen.stroke();
            pen.beginPath();
            pen.moveTo(x1, y1);
            pen.lineTo(x1 - Math.cos(ang - ha) * hl, y1 - Math.sin(ang - ha) * hl);
            pen.lineTo(x1 - Math.cos(ang + ha) * hl, y1 - Math.sin(ang + ha) * hl);
            pen.closePath(); pen.fill();
            if (txt) {
              const lx = (box[0] + box[2]) / 2, ly = (box[1] + box[3]) / 2;
              pen.font = `600 ${px}px ${look.faces.note}`;
              pen.textAlign = 'center'; pen.textBaseline = 'middle';
              pen.globalAlpha = 0.92;
              pen.fillStyle = inks.paper;
              pen.fillRect(box[0] + 1, box[1] + 1, box[2] - box[0] - 2, box[3] - box[1] - 2);
              pen.globalAlpha = 1;
              pen.strokeStyle = inks.paper; pen.lineWidth = 5;
              pen.strokeText(txt, lx, ly);
              pen.fillStyle = col;
              pen.fillText(txt, lx, ly);
            }
          }
        }
        pen.restore();
      }
      pen.globalAlpha = 1;
      firstFrame = false;
      return moving;
    },
  };
}
