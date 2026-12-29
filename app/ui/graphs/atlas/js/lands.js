/* The lands of the Atlas: every folder is a land, a folder inside it a land within that land. Here they are read out of the
   notes' own folders and laid side by side, so that nothing lies over anything else. No drawing, no movement: sim.js moves
   them, draw.js draws them. Lengths are in the world's own unit; at a zoom of 1 one of them is one pixel. */

export const STEP = 16; // from one note to the next where they lie closest
const FEWEST = 5; // a folder with fewer notes is no land of its own: they lie in the land around it, and Find still knows the folder
const GAP = [230, 24, 14, 10]; // the water between two lands, by how deep they lie
const LARGEST = 0.21; // how large a land's name may be, as a part of its half width

/** Where a thing without a folder of its own belongs. */
const OWN = { work: 'Books', passage: 'Books', author: 'Books', manuscript: 'Drafts', scene: 'Drafts', character: 'Drafts', memory: 'Memory', discovery: 'Memory' };
/** The folder a node lies in, as a list of names. What lies in none has a small land of its own, without a name. */
export function folderOf(n) {
  if (typeof n.folder === 'string' && n.folder) return n.folder.split('/').filter(Boolean);
  if (n.type === 'note' && n.id.startsWith('note:') && n.id.includes('/')) return n.id.slice(5).split('/').slice(0, -1);
  return OWN[n.type] ? [' ' + OWN[n.type]] : [' ']; // the space keeps your own folder called Books apart from the books
}

/** `lands`: [{ id, name, parent, depth, kids, own (the nodes that lie in it and in no smaller land), all (how many with those) }],
    a land always after the one around it. `landOf[i]`: the smallest land node i lies in, or -1. */
export function readLands(nodes) {
  const count = new Map();
  const ways = nodes.map(folderOf);
  for (const way of ways) for (let d = 1, id = ''; d <= way.length; d++) count.set((id += (d > 1 ? '/' : '') + way[d - 1]), (count.get(id) || 0) + 1);
  const lands = [],
    at = new Map();
  const land = (way, depth) => {
    if (!depth) return -1;
    const id = way.slice(0, depth).join('/');
    if (at.has(id)) return at.get(id);
    const parent = land(way, depth - 1);
    // A folder that holds nothing but one other folder says nothing: the two are one land, under both names when it matters.
    if (count.get(id) < (depth > 1 ? FEWEST : 1)) return at.set(id, parent), parent;
    const k = lands.length;
    lands.push({ id, name: way[depth - 1].trim(), parent, depth: parent < 0 ? 0 : lands[parent].depth + 1, kids: [], own: [], all: 0 });
    if (parent >= 0) lands[parent].kids.push(k);
    at.set(id, k);
    return k;
  };
  const landOf = new Int32Array(nodes.length);
  ways.forEach((way, i) => {
    const k = (landOf[i] = land(way, way.length));
    if (k >= 0) lands[k].own.push(i);
    for (let a = k; a >= 0; a = lands[a].parent) lands[a].all++;
  });
  return { lands, landOf };
}

/** Lays discs [{ r }] side by side, the largest in the middle, as close as their gaps let them; wide: how much wider than high the
    whole may be. Gives each its x and y, and says how far from the middle the outermost reaches. */
export function pack(discs, gap, wide = 1) {
  const order = discs.map((_, i) => i).sort((a, b) => discs[b].r - discs[a].r || a - b),
    laid = [];
  const free = (x, y, r) => laid.every(o => (o.x - x) ** 2 + (o.y - y) ** 2 >= (o.r + r + gap - 0.01) ** 2);
  for (const i of order) {
    const d = discs[i];
    let best = null,
      least = Infinity;
    const might = (x, y) => {
      const far = Math.hypot(x / wide, y * (wide > 1 ? 1 : 1)) + d.r * 0.5;
      if (far < least && free(x, y, d.r)) (least = far), (best = [x, y]);
    };
    if (!laid.length) best = [0, 0];
    else if (laid.length === 1) {
      const o = laid[0],
        reach = o.r + d.r + gap;
      for (const a of [0, 0.35, -0.35, Math.PI]) might(o.x + Math.cos(a) * reach, o.y + Math.sin(a) * reach);
    } else {
      const many = laid.slice(0, 48);
      for (let p = 0; p < many.length; p++)
        for (let q = p + 1; q < many.length; q++) {
          // where it touches these two
          const A = many[p],
            B = many[q],
            ra = A.r + d.r + gap,
            rb = B.r + d.r + gap,
            dx = B.x - A.x,
            dy = B.y - A.y,
            c = Math.hypot(dx, dy);
          if (c > ra + rb || c < 1e-6) continue;
          const u = (c * c + ra * ra - rb * rb) / (2 * c),
            h = Math.sqrt(Math.max(0, ra * ra - u * u)),
            mx = A.x + (dx * u) / c,
            my = A.y + (dy * u) / c;
          might(mx - (dy * h) / c, my + (dx * h) / c);
          might(mx + (dy * h) / c, my - (dx * h) / c);
        }
      if (!best) best = [Math.max(...laid.map(o => o.x + o.r)) + gap + d.r, 0]; // there is always room at the end
    }
    d.x = best[0];
    d.y = best[1];
    laid.push(d);
  }
  // the middle of it all is the middle of the box around it
  const box = [Math.min(...discs.map(d => d.x - d.r)), Math.max(...discs.map(d => d.x + d.r)), Math.min(...discs.map(d => d.y - d.r)), Math.max(...discs.map(d => d.y + d.r))],
    mx = (box[0] + box[1]) / 2,
    my = (box[2] + box[3]) / 2;
  let reach = 0;
  for (const d of discs) {
    d.x -= mx;
    d.y -= my;
    reach = Math.max(reach, Math.hypot(d.x, d.y) + d.r);
  }
  return reach;
}

/** Moves whole lands towards each other until only their gap is left between them, whatever their shape. each: [{ x, y, discs: [[dx, dy, r]] }],
    the discs as seen from the land's own place. wide: how much wider than high the whole may be. The heaviest stays where it is. */
export function closer(each, gap, wide = 1) {
  if (each.length < 2) return;
  const heavy = l => l.discs.reduce((s, d) => s + d[2] * d[2], 0);
  const list = each.map(l => ({ l, w: heavy(l) })).sort((a, b) => b.w - a.w);
  const all = list.reduce((s, o) => s + o.w, 0) || 1;
  const cx = list.reduce((s, o) => s + o.l.x * o.w, 0) / all, cy = list.reduce((s, o) => s + o.l.y * o.w, 0) / all;
  const clear = (l, x, y) => each.every(o => o === l || l.discs.every(([ax, ay, ar]) => o.discs.every(([bx, by, br]) => (x + ax - o.x - bx) ** 2 + (y + ay - o.y - by) ** 2 >= (ar + br + gap) ** 2)));
  for (let round = 0; round < 4; round++)
    for (const { l } of list) {
      // first straight to the middle, then what is still left of the way across and of the way down
      for (const way of [[1, 1], [1, 0], [0, 1]])
        for (let part = 0.5; part > 0.01; part /= 2) {
          const x = l.x + (cx - l.x) * way[0] * part, y = l.y + (cy - l.y) * way[1] * part * wide;
          if (clear(l, x, y)) (l.x = x), (l.y = y);
        }
    }
}

/** How wide a name is, set at the size 1. A guess that is good enough to keep a place free for it. */
const wideOf = name => 0.56 * Math.max(3, name.length);

/** Gives each land its half width `r`, its place `hx, hy` from the middle of the land around it, the size of its name `em`, and the
    place for that name `ny` above its own middle; and each of its own notes a first place. Returns the notes' places [x, y, …]. */
export function layLands(nodes, lands, landOf, weight) {
  const place = new Float32Array(nodes.length * 2);
  for (let k = lands.length - 1; k >= 0; k--) {
    const l = lands[k];
    const discs = l.kids.map(c => ({ r: lands[c].r, kid: c }));
    // Its own notes lie together in one place of their own.
    let room = 0;
    for (const i of l.own) room += (1 + 0.9 * weight[i]) ** 2;
    l.ownR = l.own.length ? STEP * 0.54 * Math.sqrt(room) + STEP * 0.45 : 0;
    if (l.own.length && discs.length) discs.push({ r: l.ownR, kid: -1 });
    let inner = l.ownR;
    l.ox = l.oy = 0;
    if (discs.length) {
      inner = pack(discs, GAP[Math.min(3, l.depth + 1)]);
      for (const d of discs)
        if (d.kid < 0) (l.ox = d.x), (l.oy = d.y);
        else (lands[d.kid].hx = d.x), (lands[d.kid].hy = d.y);
    }
    // Its name lies over its upper edge, on land that is kept free for it.
    l.em = Math.min(LARGEST * inner, (1.5 * inner) / wideOf(l.name));
    l.em = l.name ? Math.max(l.em, 7) : 0;
    // A folder that is nearly all of the one around it says its name more quietly: one land, not two.
    if (l.parent >= 0 && l.all > 0.8 * lands[l.parent].all) l.em *= 0.6;
    const lift = l.parent < 0 && l.name ? Math.max(l.em * 0.85, 44) : l.em * 0.85;
    l.r = inner + lift;
    l.ny = -inner + l.em * 0.05;
    l.inner = inner;
    l.oy += lift * 0.5;
    l.ny += lift * 0.5 - l.em * 0.35;
    for (const d of discs) if (d.kid >= 0) lands[d.kid].hy += lift * 0.5;
  }
  const top = lands.map((l, k) => k).filter(k => lands[k].parent < 0),
    discs = top.map(k => ({ r: lands[k].r, k }));
  const reach = discs.length ? pack(discs, GAP[0], 1.5) : 0;
  for (const d of discs) (lands[d.k].hx = d.x), (lands[d.k].hy = d.y);
  for (const l of lands) {
    const p = l.parent < 0 ? null : lands[l.parent];
    l.x = l.hx + (p ? p.x : 0);
    l.y = l.hy + (p ? p.y : 0);
    const sorted = l.own.slice().sort((a, b) => weight[b] - weight[a] || a - b);
    const turn = Math.PI * (3 - Math.sqrt(5));
    let room = 0;
    sorted.forEach((i, n) => {
      room += (1 + 0.9 * weight[i]) ** 2;
      const far = n ? STEP * 0.53 * Math.sqrt(room) : 0;
      place[2 * i] = l.x + l.ox + Math.cos(n * turn) * far;
      place[2 * i + 1] = l.y + l.oy + Math.sin(n * turn) * far;
    });
  }
  // What lies in no folder floats around it all.
  let n = 0;
  for (let i = 0; i < nodes.length; i++)
    if (landOf[i] < 0) {
      const a = n++ * 2.399963 + 0.6;
      place[2 * i] = Math.cos(a) * (reach * 1.06 + 40);
      place[2 * i + 1] = Math.sin(a) * (reach * 0.8 + 40);
    }
  return place;
}
