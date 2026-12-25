// Where the titles go that lie on land or along a road. A box is [left, top, right, bottom] in the drawing's own pixels.
// Every place around a shape is asked, in the order in which it lies outward, and that again for each picture while the sheet
// moves: so each question is as short as it can be, and the cheapest come first. Their order never changes the answer.

/** The red traces on the sheet, each piece as left, right, top, bottom: once for a picture, then asked by every box. */
export function pieces(paths, fewest, wide, high, at) {
  const out = [];
  for (const { n, verts } of paths) {
    if (n < fewest || !verts) continue;
    for (let i = 0; i + 1 < verts.length; i++) {
      const [ax, ay] = at(verts[i]), [bx, by] = at(verts[i + 1]);
      const left = Math.min(ax, bx), right = Math.max(ax, bx), top = Math.min(ay, by), bottom = Math.max(ay, by);
      if (right > -9 && bottom > -9 && left < wide + 9 && top < high + 9) out.push(left, right, top, bottom);
    }
  }
  return Float64Array.from(out);
}
/** How many of their pieces touch a box, or come as near as pad. strand: how far below or to the right of each its second colour runs. */
export function crossed(red, [x0, y0, x1, y1], pad, strand = 0) {
  let hits = 0;
  for (let i = 0; i < red.length; i += 4) if (red[i + 1] + strand >= x0 - pad && red[i] <= x1 + pad && red[i + 3] + strand >= y0 - pad && red[i + 2] <= y1 + pad) hits++;
  return hits;
}
/** How long they are in it. Each is one print wide. */
function along(red, x0, y0, x1, y1) {
  let long = 0;
  for (let i = 0; i < red.length; i += 4) {
    const ox = Math.min(red[i + 1], x1) - Math.max(red[i], x0), oy = Math.min(red[i + 3], y1) - Math.max(red[i + 2], y0);
    if (ox >= 0 && oy >= 0) long += Math.max(ox, oy, 1);
  }
  return long;
}

// The ways a title may go from the middle of its shape: below it first, then above, beside, and between these.
const WAYS = [4, 12, 0, 8, 2, 6, 14, 10, 3, 5, 13, 11, 1, 7, 15, 9].map((k) => [Math.cos(k * Math.PI / 8), Math.sin(k * Math.PI / 8)]);
const ROAD = 0.02, BARE = 0.04, LITTLE = 0.08;   // how much of a road it may cover, that with the traces in it, and both where there is no bare paper near its shape

/** titles: [{ of, q, x, y }], q where it lies now and x, y the middle of its shape, the largest first. Each steps straight off to
    free paper, or else to the nearest there is around its shape; q is changed, and those that come after see where it went. No
    other title moves, and none comes nearer to the middle of another shape than to its own. Gives where each went, or null.
    sheet: { wide, high, atX, atY } (which cell of the land a pixel lies in), land: { side, sum, ways } (landAt in main.js), taken:
    boxes where nothing may lie, the titles' own among them, cores: the middles of all shapes as boxes, centers: [x, y] of each,
    reach: how far each goes, rise: where land stands up, how far above its middle each is seen, red: pieces(), pad: how near one may come
    to them, strand: crossed(), beside: how far is close to a shape.
    held: where a title stood in the picture before, { w, h, at: the middle of its box from the middle of its shape, or null if it had
    not stepped, by: how much larger the drawing has become since it was looked for }. It stays there while the sheet is moved. */
export function stepAside(titles, { sheet: { wide, high, atX, atY }, land: { side, sum, ways }, taken, cores, centers, reach, rise = null, red, pad, strand = 0, beside }) {
  const row = side + 1, X = centers.map((c) => c[0]), Y = centers.map((c) => c[1]);
  // the cells of the land by pixel, as far out as any title looks
  const out = titles.reduce((m, { q, x, y }) => Math.max(m, Math.ceil(Math.max(wide, high, (q[3] - q[1]) * 5) + Math.max(Math.abs(x), Math.abs(y)) + Math.max(q[2] - q[0], q[3] - q[1]) * 2 + 8)), 0);
  const cellX = new Int32Array(out * 2), cellY = new Int32Array(out * 2);
  for (let i = 0; i < out * 2; i++) { cellX[i] = atX(i - out); cellY[i] = atY(i - out); }
  const under = (of, x0, y0, x1, y1, part) => {
    const a = cellX[x0 + out], b = cellY[y0 + out]; if (a >= side || b >= side) return 0;
    const c = Math.min(side, Math.max(a + 1, cellX[x1 + out] + 1)), d = Math.min(side, Math.max(b + 1, cellY[y1 + out] + 1));
    const much = of[d * row + c] - of[b * row + c] - of[d * row + a] + of[b * row + a];
    return part ? much / ((c - a) * (d - b)) : much;
  };
  // from every pixel, the next one and the one before it that lie in another cell
  const leaps = (cells) => {
    const n = cells.length, on = new Int32Array(n), back = new Int32Array(n);
    for (let i = n - 1, to = n; i >= 0; i--) { on[i] = to; if (i && cells[i] !== cells[i - 1]) to = i; }
    for (let i = 0, to = -1; i < n; i++) { back[i] = to; if (i + 1 < n && cells[i] !== cells[i + 1]) to = i; }
    return [on, back];
  };
  const [right, left] = leaps(cellX), [down, up] = leaps(cellY);
  return titles.map(({ of, q, x: bx, y: by, held = null }) => {
    const w = q[2] - q[0], h = q[3] - q[1];
    const landAt = (x, y) => under(sum, x, y, x + w, y + h, false);
    const road = under(ways, q[0], q[1], q[2], q[3], true), ashore = landAt(q[0], q[1]) > 0;
    const clean = !ashore && road <= ROAD && road + along(red, ...q) / (w * h) <= BARE;
    const same = held && held.w === w && held.h === h ? held : null;
    if (same?.by === 1 && !same.at) return null;
    if (!rise && !same && clean) return null;
    const dx = (q[0] + q[2]) / 2 - bx, dy = (q[1] + q[3]) / 2 - by, most = crossed(red, q, pad, strand);
    const others = taken.filter((o) => o !== q), all = [...others.map((o) => [o[0] - 3, o[1] - 2, o[2] + 3, o[3] + 2]), ...cores].filter((o) => o[0] < wide && o[1] < high && o[2] > 0 && o[3] > 0);
    const inside = (x, y) => x >= 2 && y >= 2 && x + w <= wide - 2 && y + h <= high - 2;
    const beyond = (x, y, ux, uy) => (x < 2 && ux <= 0) || (y < 2 && uy <= 0) || (x + w > wide - 2 && ux >= 0) || (y + h > high - 2 && uy >= 0);   // and no step farther brings it back
    let last = 0;   // what was in the way of the place before is mostly in the way of this one too
    const open = (x, y) => {
      const x1 = x + w, y1 = y + h, n = all.length;
      for (let j = 0; j < n; j++) { const i = (last + j) % n, o = all[i]; if (x < o[2] && x1 > o[0] && y < o[3] && y1 > o[1]) { last = i; return false; } }
      return true;
    };
    const apart = (k, x, y) => { const a = Math.max(x - X[k], 0, X[k] - x - w), b = Math.max(y - Y[k], 0, Y[k] - (rise ? rise[k] : 0) - y - h); return a * a + b * b; };
    // loose: close to its shape it may stand about as near to the edge of another as to its own
    let loose = false, rival = 0;
    const edge = (k, d) => Math.max(0, d - reach[k]);
    const nearest = (x, y) => {
      const own = apart(of, x, y), n = X.length, away = Math.sqrt(own), near = loose && away <= beside;
      for (let j = 0; j < n; j++) {
        const k = (rival + j) % n; if (k === of) continue;
        const d = apart(k, x, y);
        if (d <= own && !(near && edge(k, Math.sqrt(d)) * 1.3 > edge(of, away))) { rival = k; return false; }
      }
      return true;
    };
    // how much of a road it would cover there: 0 bare enough, 1 a little, 2 too much
    const covers = (x, y) => {
      const r = under(ways, x - 1, y - 1, x + w + 1, y + h + 1, true); if (r > LITTLE) return 2;
      const c = r + along(red, x - 1, y - 1, x + w + 1, y + h + 1) / (w * h);
      return r <= ROAD && c <= BARE ? 0 : c <= LITTLE ? 1 : 2;
    };
    const free = (x, y) => inside(x, y) && !under(sum, x - 1, y - 1, x + w + 1, y + h + 1, false) && open(x, y) && nearest(x, y);
    const go = (x, y) => { q[0] = x; q[1] = y; q[2] = x + w; q[3] = y + h; return [...q]; };
    if (same?.at) {
      const x = Math.round(bx + same.at[0] * same.by - w / 2), y = Math.round(by + same.at[1] * same.by - h / 2);
      loose = true;
      if (inside(x, y) && open(x, y) && (same.by === 1 || (free(x, y) && covers(x, y) < 2))) return go(x, y);
      loose = false;
    }
    const strange = !!rise && !nearest(q[0], q[1]);   // it would be read as the name of another
    if (clean && !strange) return null;
    const far = ashore || strange ? Math.max(wide, high) : h * 5;
    // The nearest free place on some ways, going outward as far as the sheet goes: the first that keeps off the roads and crosses no
    // more traces than before, the first that only does the latter, and the first of all. One walk finds the three.
    const off = (step, ways, atX, atY) => {
      let passing = null, any = null, left = ways;
      for (let s = step; s <= far && left.length; s += step) {
        let gone = false;
        for (const way of left) {
          const [ux, uy] = way, x = atX(ux, s), y = atY(uy, s);
          if (!inside(x, y)) { gone ||= beyond(x, y, ux, uy); continue; }
          if (!free(x, y)) continue;
          any ||= [x, y];
          if (crossed(red, [x, y, x + w, y + h], pad, strand) > most) continue;
          passing ||= [x, y];
          if (!covers(x, y)) return { bare: [x, y] };
        }
        if (gone) left = left.filter(([ux, uy]) => !beyond(atX(ux, s), atY(uy, s), ux, uy));
      }
      return { passing, any };
    };
    const x0 = Math.round(bx - w / 2), y0 = Math.round(by - h / 2);
    // Bare paper can lie between those ways: then everywhere around it, in squares, a little farther than where its own shape ends.
    // Without any, the first place that covers little of a road. Each half of a side is walked outward from its middle, over land
    // from one cell to the next; of what the eight find, the first from the middle counts.
    const between = () => {
      const at = (i, d, s) => (i === 0 ? [x0 + s, y0 + d] : i === 1 ? [x0 - s, y0 + d] : i === 2 ? [x0 + d, y0 + s] : [x0 + d, y0 - s]);
      let little = null, end = far, met = false, last = [0, 0];
      loose = true;
      for (let s = 2; s <= end; s += 2) {
        let on = false, bare = Infinity, some = Infinity, to = null, or = null;
        for (let half = 0; half < 8; half++) {
          const i = half >> 1, way = half & 1 ? -1 : 1, leap = i < 2 ? (way > 0 ? down : up) : way > 0 ? right : left, long = i < 2 ? h : w, from = (i < 2 ? y0 : x0) + out;
          for (let d = way > 0 ? 0 : 2; d <= s; d += 2) {
            const rank = (d && way > 0 ? d - 1 : d) * 4 + i; if (rank > bare) break;
            const x = i === 0 ? x0 + s : i === 1 ? x0 - s : x0 + d * way, y = i === 2 ? y0 + s : i === 3 ? y0 - s : y0 + d * way;
            if (landAt(x, y)) {
              const p = from + d * way, next = way > 0 ? Math.min(leap[p], leap[p + long] - long) : Math.max(leap[p], leap[p + long] - long);
              d = Math.ceil(((next - from) * way) / 2) * 2 - 2;
            } else if ((!met || inside(x, y)) && nearest(x, y)) {
              on = met = true;
              const much = free(x, y) ? covers(x, y) : 2;
              if (much === 0) { bare = rank; to = [x, y]; } else if (much === 1 && rank < some) { some = rank; or = [x, y]; }
            }
          }
        }
        if (to) return to;
        little ||= or;
        if (met) end = Math.min(end, s + h * 6);
        if (on || nearest(...at(last[0], Math.round((last[1] * s) / 2) * 2, s))) continue;
        for (let d = 0; !on && d <= s; d = d > 0 ? -d : 2 - d) for (let i = 0; !on && i < 4; i++) if (nearest(...at(i, d, s))) { on = true; last = [i, d / s]; }
        if (!on) break;   // everything out here lies nearer to another shape
      }
      loose = false;
      return little;
    };
    // One large shape can leave no paper of that size: then where the least of it is covered, if that is little, looking outward in
    // squares for as long as its own shape is the nearest. Among many shapes that is soon over, and the title stays where it was.
    const least = () => {
      let fewest = landAt(q[0], q[1]) / 4, to = null;
      for (let s = 0, on = true; on && s <= far; s += 4) {
        on = false;
        for (let d = -s; d <= s; d += 4) for (let i = 0; i < 4; i++) {
          const x = i < 2 ? x0 + d : i === 2 ? x0 - s : x0 + s, y = i === 0 ? y0 - s : i === 1 ? y0 + s : y0 + d;
          if (!inside(x, y)) continue;
          const much = landAt(x, y);
          if ((on && much >= fewest) || !nearest(x, y)) continue;
          on = true;
          if (much < fewest && open(x, y)) { fewest = much; to = [x, y]; }
        }
      }
      return to;
    };
    const ahead = [...(Math.abs(dy) > h / 2 ? [[0, Math.sign(dy)]] : []), ...(Math.abs(dx) > w / 2 ? [[Math.sign(dx), 0]] : [])];
    const straight = (ways) => off(1, ways, (ux, s) => q[0] + ux * s, (uy, s) => q[1] + uy * s);
    const around = () => off(2, WAYS, (ux, s) => Math.round(bx + ux * (s + w / 2) - w / 2), (uy, s) => Math.round(by + uy * (s + h / 2) - h / 2));
    let to = null;
    if (!ashore && !strange) {   // off a trace it lies along: a little up or down, still beside its shape. Without free paper the road goes on behind it.
      const clear = () => (road <= ROAD && straight([[0, -1], [0, 1]]).bare) || straight(ahead).bare;
      to = clear(); loose = true;
      to ||= clear() || around().bare;
    } else {
      const a = straight(ahead), b = a.bare ? a : around();
      to = b.bare || between() || a.passing || b.passing || b.any || least();   // over a red trace rather than over its own shape
    }
    return to ? go(...to) : null;
  });
}
