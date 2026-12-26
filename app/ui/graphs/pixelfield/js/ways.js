// The ways between the books: each a line of a few straight pieces over the open sea. It goes round every book that is not
// its own, takes a lane to itself, and crosses another only where there is no way round, straight across and never at a bend.

const STEP = [[1, 0], [0, 1], [-1, 0], [0, -1]];
const TURN = 3, CROSS = 4, NEAR = 1.2, HID = 8; // a bend, a crossing, a step along a coast, one behind a hill

/** land(x, y): how much land is there, 0 to 1; hidden(x, y): whether a hill stands before it. books: [{ x, y }]; pairs:
    [{ a, b, n }], the strongest first where not all find a way; far: how much longer than straight one may be; cross: whether one may cross another; shut: [[x0, y0, x1, y1]…] is kept free. Gives each pair its corners [[x, y]…], or null; a generator, so that it can be done a little at a time. */
export function* lay({ books, pairs, land, hidden = () => false, shut = [], cell, box, most = 60, far = 2.4, cross = true, shore = 0.07 }) {
  const W = Math.max(8, Math.floor(box.w / cell)), H = Math.max(8, Math.floor(box.h / cell)), x0 = box.x - ((W * cell) - box.w) / 2, y0 = box.y - ((H * cell) - box.h) / 2;
  const mid = (c) => [x0 + ((c % W) + 0.5) * cell, y0 + (Math.floor(c / W) + 0.5) * cell], at = (x, y) => { const i = Math.floor((x - x0) / cell), j = Math.floor((y - y0) / cell); return i >= 0 && j >= 0 && i < W && j < H ? j * W + i : -1; }; // −1: beyond the box
  // whose land a cell is (−1: the sea). A coast belongs to the nearest book.
  const whose = new Int32Array(W * H).fill(-1), coast = new Uint8Array(W * H), hid = new Uint8Array(W * H);
  for (let c = 0; c < W * H; c++) {
    const [x, y] = mid(c); if (shut.some((r) => x > r[0] && x < r[2] && y > r[1] && y < r[3])) { whose[c] = -2; continue; }
    hid[c] = hidden(x, y) ? 1 : 0; if (land(x, y) <= shore) continue;
    let near = -1, far = Infinity; books.forEach((b, k) => { const d = Math.hypot(b.x - x, b.y - y); if (d < far) { far = d; near = k; } });
    whose[c] = near;
  }
  books.forEach((b, k) => { const c = at(b.x, b.y); if (c >= 0) whose[c] = k; });
  for (let c = 0; c < W * H; c++) if (whose[c] === -1) for (const [dx, dy] of STEP) { const x = c % W + dx, y = Math.floor(c / W) + dy; if (x >= 0 && y >= 0 && x < W && y < H && whose[y * W + x] >= 0) coast[c] = 1; }
  const used = new Uint8Array(W * H); // 1: a way runs across, 2: up and down, 4: one bends or ends here
  const cost = new Float32Array(W * H * 4), from = new Int32Array(W * H * 4), stamp = new Int32Array(W * H * 4); let round = 0;
  const heap = []; // [cost + rest, state]
  const push = (v) => { let i = heap.push(v) - 1; while (i) { const p = (i - 1) >> 1; if (heap[p][0] <= heap[i][0]) break; [heap[p], heap[i]] = [heap[i], heap[p]]; i = p; } };
  const pop = () => { const top = heap[0], last = heap.pop(); if (heap.length) { heap[0] = last; for (let i = 0; ;) { const l = 2 * i + 1, r = l + 1; let m = i; if (l < heap.length && heap[l][0] < heap[m][0]) m = l; if (r < heap.length && heap[r][0] < heap[m][0]) m = r; if (m === i) break; [heap[m], heap[i]] = [heap[i], heap[m]]; i = m; } } return top; };
  function find(p) {
    round++; heap.length = 0; const A = books[p.a], B = books[p.b], rest = (c) => { const [x, y] = mid(c); return Math.max(0, (Math.abs(x - B.x) + Math.abs(y - B.y)) / cell - reach[p.b]); };
    const see = (s, v, f) => { if (stamp[s] === round && cost[s] <= v) return; stamp[s] = round; cost[s] = v; from[s] = f; push([v + rest(s >> 2), s]); };
    const start = at(A.x, A.y); if (start < 0 || at(B.x, B.y) < 0) return null; // one that lies beyond the box has no way
    for (let d = 0; d < 4; d++) see(start * 4 + d, 0, -1);
    while (heap.length) {
      const [, s] = pop(), c = s >> 2, d = s & 3, v = cost[s]; if (stamp[s] === -round) continue;
      if (whose[c] === p.b) { const cells = []; for (let q = s; q >= 0; q = from[q]) if (cells.at(-1) !== q >> 2) cells.push(q >> 2); return cells.reverse(); }
      const x = c % W, y = Math.floor(c / W), sea = whose[c] < 0;
      for (let t = 0; t < 4; t++) {
        if (t === (d + 2) % 4 || (sea && t !== d && used[c])) continue; // it does not turn back, nor bend where another goes
        const nx = x + STEP[t][0], ny = y + STEP[t][1]; if (nx < 0 || ny < 0 || nx >= W || ny >= H) continue;
        const n = ny * W + nx, own = whose[n] === p.a || whose[n] === p.b; if (whose[n] !== -1 && !own) continue;
        const run = t % 2 ? 2 : 1; if (whose[n] < 0 && (used[n] & 4 || used[n] & run || (used[n] && !cross))) continue;
        if (whose[c] === p.a && whose[n] < 0 && used[n]) continue; // where it puts out no other passes
        see(n * 4 + t, v + (own ? 0.4 : 1) + (t === d || !v ? 0 : TURN) + (whose[n] < 0 && used[n] ? CROSS : 0) + (coast[n] && whose[c] !== p.a ? NEAR : 0) + (hid[n] && whose[n] < 0 ? HID : 0), s);
      }
    }
    return null;
  }
  const mark = (cells) => { for (let i = 0; i < cells.length; i++) { const c = cells[i]; if (whose[c] >= 0) continue; const a = cells[i - 1] ?? c, b = cells[i + 1] ?? c, across = Math.abs(a - c) <= 1 && Math.abs(b - c) <= 1, down = Math.abs(a - c) >= W && Math.abs(b - c) >= W; used[c] |= across ? 1 : down ? 2 : 4; } };
  const reach = books.map((b, k) => { let n = 0; for (let c = 0; c < W * H; c++) if (whose[c] === k) { const [x, y] = mid(c); n = Math.max(n, (Math.abs(x - b.x) + Math.abs(y - b.y)) / cell); } return n; });
  const long = (p) => Math.abs(books[p.a].x - books[p.b].x) + Math.abs(books[p.a].y - books[p.b].y);
  const chosen = [...pairs.keys()].sort((a, b) => pairs[b].n - pairs[a].n || long(pairs[a]) - long(pairs[b])).slice(0, most).sort((a, b) => long(pairs[a]) - long(pairs[b])), found = new Map();
  const anew = () => { used.fill(0); for (const cells of found.values()) mark(cells); };
  for (let turn = 0; turn < 3; turn++) for (const k of chosen) { // twice more: each may find a better one now that the others lie
    if (found.delete(k)) anew();
    const cells = find(pairs[k]); if (cells && cells.length <= 6 + far * long(pairs[k]) / cell) { found.set(k, cells); mark(cells); }
    yield;
  }
  return pairs.map((_, k) => {
    const cells = found.get(k); if (!cells) return null;
    // from coast to coast: what of it lies on its own two books is left out
    let i = 0, j = cells.length - 1; while (i < j && whose[cells[i + 1]] === pairs[k].a) i++; while (j > i && whose[cells[j - 1]] === pairs[k].b) j--;
    return cells.slice(i, j + 1).filter((c, q, all) => !q || q === all.length - 1 || Math.abs(all[q + 1] - c) !== Math.abs(c - all[q - 1])).map(mid);
  });
}
