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

export function createNames(canvas, { nodes, lands, size, rank }) {
  const pen = canvas.getContext('2d');
  let look = null, inks = null, w = 1, h = 1, dpr = 1, unit = 1;
  const shown = new Float32Array(nodes.length), // how far each title is there, 0 to 1
    landShown = new Float32Array(lands.length),
    said = lands.map(() => ({ px: 0, dx: NaN, dy: NaN })); // where each land's name stands, from the land's own middle
  const order = nodes.map((_, i) => i).sort((a, b) => rank[b] - rank[a] || a - b);
  const sprites = new Map();
  const NEW_ONES = 10; // titles written anew in one picture: the others come with the next, and nothing ever waits for them
  let fresh = 0;
  const boxes = []; // of the names of lands as they stand now: [land, left, top, right, bottom]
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
    const key = `${i}|${full ? 1 : 0}|${px}|${strong ? 1 : 0}`;
    let s = sprites.get(key);
    if (s) return sprites.delete(key), sprites.set(key, s), s;
    if (!strong && fresh >= NEW_ONES) return null;
    fresh++;
    const title = nodes[i].label || '', said = full ? cut(title, 90) : cut(title, 30);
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
      let left = Infinity, right = -Infinity;
      const own = l.own, kids = l.kids.map(c => all[c]);
      for (const j of own) { const x = at[2 * j]; if (x < left) left = x; if (x > right) right = x; }
      for (const c of kids) { if (c.left < left) left = c.left; if (c.right > right) right = c.right; }
      if (left > right) left = right = at[2 * (n0 + i)];
      // The upper edge of the land, in twelve steps from left to right.
      const edge = new Float32Array(n).fill(Infinity), span = Math.max(1, right - left), put = (x0, x1, y) => { for (let s = Math.max(0, Math.floor(((x0 - left) / span) * n)), e = Math.min(n - 1, Math.floor(((x1 - left) / span) * n)); s <= e; s++) if (y < edge[s]) edge[s] = y; };
      for (const j of own) put(at[2 * j], at[2 * j], at[2 * j + 1] - size[j]);
      for (const c of kids) {
        for (let s = 0; s < n; s++) if (c.edge[s] < Infinity) put(c.left + ((c.right - c.left) * s) / n, c.left + ((c.right - c.left) * (s + 0.9)) / n, c.edge[s]);
        if (c.shown) put(c.x - c.w / 2, c.x + c.w / 2, c.y - (c.px * 0.62) / k);
      }
      const x = (left + right) / 2, w = (wide * px) / k;
      let top = Infinity;
      for (let s = 0; s < n; s++) if (left + (span * (s + 1)) / n >= x - w / 2 && left + (span * s) / n <= x + w / 2 && edge[s] < top) top = edge[s];
      if (top === Infinity) top = at[2 * (n0 + i) + 1];
      const shore = l.depth ? 10 : 34; // the land reaches a little further than its notes
      all[i] = { px, x, w, y: top - shore - (px * 0.55) / k, left, right, edge, named, half, shown: !!l.name && (named || px > 11) };
    }
    return all;
  }
  return {
    boxes, lay,
    shownTitles: () => shown,
    dress(d) {
      look = d; sprites.clear(); measured.clear();
      inks = { halo: hex(d.ground) + 'e0', ink: hex(d.ink), title: hex(mix(d.ink, d.ground, 0.12)), soft: hex(d.soft) };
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
    frame({ at, cam, near, lit, seen, dim, focus, hoverLand, dt, tint, n0, keep, close = [], notes = [] }) {
      let moving = false;
      pen.setTransform(1, 0, 0, 1, 0, 0);
      pen.clearRect(0, 0, canvas.width, canvas.height);
      pen.setTransform(dpr, 0, 0, dpr, 0, 0);
      taken.fill(0);
      fresh = 0;
      for (const [l, t, r, b] of keep) block(l, t, r, b);
      const laying = lay(at, cam.k, n0);
      const X = i => (at[2 * i] - cam.x) * cam.k + w / 2, Y = i => (at[2 * i + 1] - cam.y) * cam.k + h / 2;
      // The title you are looking at comes first: no other name lies in its way.
      const titlePx = i => Math.round((nodes[i].type === 'work' ? 14 : rank[i] > 6 ? 14 : 12.5) * unit * 2) / 2;
      // At the edge of the window a title moves inwards, so that none is cut off.
      const inside = (x, s) => Math.max(4 - s.pad, Math.min(w + s.pad - 4 - s.w, x - s.w / 2));
      if (focus >= 0) {
        const s = sprite(focus, true, titlePx(focus), true), top = Y(focus) + size[focus] * near + 1, left = inside(X(focus), s);
        block(left + 1, top + 2, left + s.w - 1, top + s.h - 4);
      }
      // What it is tied to, when that is little, comes before the small lands, but not over the name of a large one.
      const firsts = new Set(), large = boxes.filter(b => b[4] - b[2] > SMALL * 1.2);
      for (const i of close.sort((a, b) => rank[b] - rank[a])) {
        const x = X(i), y = Y(i), s = i !== focus && seen[i] > 0.4 && x > 0 && x < w && y > 0 && y < h && sprite(i, false, titlePx(i), false);
        if (!s || firsts.has(i)) continue;
        const left = inside(x, s), top = y + size[i] * near + 1, right = left + s.w, foot = top + s.h;
        if (large.some(b => left < b[3] && right > b[1] && top < b[4] && foot > b[2]) || !free(left + 5, top + 3, right - 5, foot - 6)) continue;
        block(left + 1, top + 2, right - 1, foot - 4); firsts.add(i);
      }
      // ---------- the lands
      boxes.length = 0;
      pen.textBaseline = 'middle'; pen.textAlign = 'center'; pen.lineJoin = 'round';
      for (let k = 0; k < lands.length; k++) {
        const l = lands[k];
        if (!l.name) continue;
        // The largest lands always say who they are; those in them as soon as they are large enough to be looked for.
        const { px: size_, named, half, x: wx, y: wy } = laying[k], s = said[k], ax = wx - at[2 * (n0 + k)], ay = wy - at[2 * (n0 + k) + 1], ease_ = Number.isNaN(s.dx) ? 1 : 1 - Math.exp(-dt / 0.12);
        if (Number.isNaN(s.dx)) (s.dx = ax), (s.dy = ay);
        s.dx += (ax - s.dx) * ease_; s.dy += (ay - s.dy) * ease_;
        if ((Math.abs(ax - s.dx) + Math.abs(ay - s.dy)) * cam.k > 0.3) moving = true;
        const x = X(n0 + k) + s.dx * cam.k, y = Y(n0 + k) + s.dy * cam.k;
        const small = l.depth ? 10.5 : 9; // smaller than this nobody reads it
        let goal = l.there * (named ? 1 : step(small, small + 3.5, size_)) * (1 - step(Math.max(w, h) * 0.62, Math.max(w, h) * 1.05, half));
        if (l.depth === 0) goal = l.there * (1 - step(Math.max(w, h) * 0.75, Math.max(w, h) * 1.3, half));
        landShown[k] = ease(landShown[k], goal, dt, 0.14);
        const wide = landWide(l, size_ < SMALL) * size_, out = x + wide / 2 < 0 || x - wide / 2 > w || y < -size_ || y > h + size_ || (l.depth > 1 && (x - wide / 2 < 2 || x + wide / 2 > w - 2)); // a small name is there whole or not at all
        if (!out && !free(x - wide / 2, y - size_ * 0.45, x + wide / 2, y + size_ * 0.45)) { landShown[k] = Math.min(landShown[k], 0.02); continue; }
        if (landShown[k] !== goal) moving = true;
        if (landShown[k] < 0.02 || out) continue;
        const on = hoverLand === k;
        pen.globalAlpha = landShown[k] * (on ? 1 : (l.depth ? 0.86 : 0.95) * (1 - 0.45 * dim * (l.lit ? 0 : 1)));
        pen.font = landFont(l, size_); pen.letterSpacing = `${spaced(l) * size_}px`;
        const dx = (spaced(l) * size_) / 2;
        pen.strokeStyle = inks.halo; pen.lineWidth = Math.max(3, size_ * 0.16); pen.strokeText(l.name, x + dx, y);
        pen.fillStyle = pen.strokeStyle = on ? inks.ink : tint[k]; pen.fillText(l.name, x + dx, y);
        if (look.fine && size_ >= SMALL) (pen.lineWidth = 0.35 + size_ * 0.009), pen.strokeText(l.name, x + dx, y); // hairlines that would be lost
        const box = [k, x - wide / 2 - 4, y - size_ * 0.6, x + wide / 2 + 4, y + size_ * 0.6];
        boxes.push(box); block(box[1], box[2], box[3], box[4]);
      }
      pen.letterSpacing = '0px';
      // ---------- the notes
      let laid = 0;
      const want = new Set();
      const place = (i, full, strong) => {
        const x = X(i), y = Y(i);
        if (x < 0 || x > w || y < -30 || y > h + 30) return false;
        const px = titlePx(i), s = sprite(i, full, px, strong), r = size[i] * near;
        if (!s) return (moving = true), false;
        const top = y + r + 1, left = inside(x, s);
        if (!strong && !firsts.has(i) && !free(left + 5, top + 3, left + s.w - 5, top + s.h - 6)) return false;
        block(left + 1, top + 2, left + s.w - 1, top + s.h - 4);
        want.add(i);
        if (shown[i] < 1) (shown[i] = ease(shown[i], 1, dt, 0.09)), (moving ||= shown[i] < 1);
        pen.globalAlpha = shown[i] * (strong ? 1 : 1 - 0.86 * dim * (1 - lit[i])) * seen[i];
        pen.drawImage(s.c, left, top - s.pad * 0.4, s.w, s.h);
        laid++;
        return true;
      };
      if (focus >= 0) place(focus, true, true);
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
      // ---------- agent marks (arrows, rings, gather headings, shut islands)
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
        pen.save();
        pen.lineJoin = 'round';
        pen.lineCap = 'round';
        for (const item of notes) {
          if (item.kind === 'island' && typeof item.land === 'number' && item.land >= 0) {
            const x = X(n0 + item.land), y = Y(n0 + item.land);
            const rad = Math.max(24, Math.min(54, 18 + Math.sqrt(Math.max(1, item.count || 1)) * 4.5));
            const col = item.color || tint[item.land] || inks.ink;
            pen.globalAlpha = 0.94;
            pen.beginPath(); pen.arc(x, y, rad, 0, Math.PI * 2);
            pen.fillStyle = hex(look.ground); pen.fill();
            pen.globalAlpha = 0.16; pen.fillStyle = col; pen.fill();
            pen.globalAlpha = 0.9; pen.strokeStyle = col; pen.lineWidth = 1.6; pen.stroke();
            pen.textAlign = 'center'; pen.textBaseline = 'middle';
            const px = Math.round(13 * unit);
            pen.font = `500 ${px}px ${look.faces.note}`;
            pen.fillStyle = hoverLand === item.land ? inks.ink : col;
            pen.fillText(cut(item.text || '', 22), x, y - 5);
            pen.font = `500 ${Math.round(10.5 * unit)}px ${look.faces.note}`;
            pen.fillStyle = inks.soft;
            pen.fillText(String(item.count || 0), x, y + 10);
            const box = [item.land, x - rad, y - rad, x + rad, y + rad];
            boxes.push(box); block(box[1], box[2], box[3], box[4]);
            continue;
          }
          const col = agentInk(item.by);
          const pts = pointsOf(item);
          if (!pts.length) continue;
          if (item.kind === 'ring' || item.kind === 'name') {
            let cx = 0, cy = 0;
            for (const [px, py] of pts) { cx += px; cy += py; }
            cx /= pts.length; cy /= pts.length;
            let rad = 18;
            for (const [px, py] of pts) rad = Math.max(rad, Math.hypot(px - cx, py - cy) + 14);
            pen.globalAlpha = 0.85;
            pen.strokeStyle = col;
            pen.lineWidth = item.kind === 'ring' ? 1.6 : 1.1;
            pen.setLineDash(item.kind === 'ring' ? [5, 4] : [2, 3]);
            pen.beginPath(); pen.arc(cx, cy, rad, 0, Math.PI * 2); pen.stroke();
            pen.setLineDash([]);
            if (item.text) {
              const px = Math.round(13 * unit);
              pen.font = `600 ${px}px ${look.faces.note}`;
              pen.textAlign = 'center'; pen.textBaseline = 'bottom';
              pen.strokeStyle = inks.halo; pen.lineWidth = 4;
              pen.strokeText(cut(item.text, 60), cx, cy - rad - 6);
              pen.fillStyle = col;
              pen.fillText(cut(item.text, 60), cx, cy - rad - 6);
            }
          } else if (item.kind === 'arrow') {
            const [tx, ty] = pts[0];
            const r = typeof item.node === 'number' && item.node >= 0 ? size[item.node] * near + 5 : 14;
            const x1 = tx + r * 0.72, y1 = ty - r * 0.72;
            const x0 = x1 + 26, y0 = y1 - 24;
            pen.globalAlpha = 0.96;
            pen.strokeStyle = col; pen.fillStyle = col; pen.lineWidth = 1.6;
            pen.beginPath(); pen.moveTo(x0, y0); pen.lineTo(x1, y1); pen.stroke();
            const ang = Math.atan2(y1 - y0, x1 - x0);
            pen.beginPath();
            pen.moveTo(x1, y1);
            pen.lineTo(x1 - Math.cos(ang - 0.45) * 7, y1 - Math.sin(ang - 0.45) * 7);
            pen.lineTo(x1 - Math.cos(ang + 0.45) * 7, y1 - Math.sin(ang + 0.45) * 7);
            pen.closePath(); pen.fill();
            if (item.text) {
              const px = Math.round(12.5 * unit);
              pen.font = `600 ${px}px ${look.faces.note}`;
              pen.textAlign = 'left'; pen.textBaseline = 'middle';
              pen.strokeStyle = inks.halo; pen.lineWidth = 4;
              pen.strokeText(cut(item.text, 90), x0 + 5, y0);
              pen.fillStyle = col;
              pen.fillText(cut(item.text, 90), x0 + 5, y0);
            }
          }
        }
        pen.restore();
      }
      pen.globalAlpha = 1;
      return moving;
    },
  };
}
