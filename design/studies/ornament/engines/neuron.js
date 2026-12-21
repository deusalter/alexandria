// neuron.js — one node of the archive drawn as Cajal drew a cell: what reaches it is dendrite,
// what it reaches for is axon. Black ink, a grey wash, the odd blot.   draw(target, cellData, options)
import { pen, opts, rng, hash, noise, TAU, clamp, lerp, dSwell, dCurve, dPoly, dCircle, dLine, taper, spline } from '../lib/core.js';

const W = 420, H = 540, LET = 'abcdefghijklmnopqrstuvwxyz';
const adiff = (a, b) => { let d = a - b; while (d > Math.PI) d -= TAU; while (d < -Math.PI) d += TAU; return d; };

function tree(n, r) {
  if (n <= 1) return { n: 1 };
  const k = n >= 6 && r() < 0.14 ? 3 : 2, kids = []; let left = n;
  for (let i = 0; i < k - 1; i++) { const m = clamp(Math.round(left * (k === 3 ? 0.33 : 0.3 + r() * 0.4)), 1, left - (k - 1 - i)); kids.push(tree(m, r)); left -= m; }
  kids.push(tree(left, r)); return { n, kids };
}

function grow(out, x, y, ang, node, w, len, trop, depth, c) {
  const pts = [[x, y]], st = 4.2, steps = Math.max(3, Math.round(len / st));
  for (let i = 0; i < steps; i++) {
    ang += (c.r() - 0.5) * c.wander + adiff(trop.a, ang) * trop.k;
    if (x < 22 || x > W - 22 || y < 22 || y > c.floor) { ang += adiff(Math.atan2(c.cy - y, c.cx - x), ang) * 0.3; if (i > 2 && (x < 12 || x > W - 12 || y < 12)) break; }
    x += Math.cos(ang) * st; y += Math.sin(ang) * st; pts.push([x, y]);
  }
  const leafy = !node.kids, we = leafy ? 0.28 * c.k : Math.max(0.5 * c.k, w * 0.74);
  out.den.push(dSwell(pts, taper(w, we), true));
  if (c.spines > 0 && depth > 0) for (let i = 2; i < pts.length - 1; i++) if (c.r() < c.spines) {
    const a = pts[i - 1], b = pts[i + 1], l = Math.hypot(b[0] - a[0], b[1] - a[1]) || 1, s = c.r() < 0.5 ? 1 : -1, q = 2 + c.r() * 1.7, hw = lerp(w, we, i / pts.length) / 2;
    const nx = -(b[1] - a[1]) / l * s, ny = (b[0] - a[0]) / l * s, tip = [pts[i][0] + nx * (hw + q), pts[i][1] + ny * (hw + q)];
    out.sp.push(dLine(pts[i][0] + nx * hw * 0.6, pts[i][1] + ny * hw * 0.6, tip[0], tip[1])); out.spd.push(tip);
  }
  if (leafy) { out.tips.push({ p: [x, y], ang, src: c.inputs[c.i++] }); return; }
  const m = node.kids.length, sp = c.spread * (0.75 + c.r() * 0.5);
  node.kids.forEach((kid, i) => {
    const off = m === 2 ? (i ? 1 : -1) * sp * (0.55 + c.r() * 0.6) : (i - 1) * sp * 1.25 + (c.r() - 0.5) * 0.2;
    grow(out, x, y, ang + off, kid, Math.max(0.5 * c.k, we * Math.pow(kid.n / node.n, 0.3)), len * (0.68 + c.r() * 0.26), trop, depth + 1, c);
  });
}

const glyph = (t, x, y, s) => t === 'motif' ? dPoly(Array.from({ length: 10 }, (_, i) => [x + Math.cos(i * TAU / 10 - Math.PI / 2) * (i % 2 ? s * 0.45 : s), y + Math.sin(i * TAU / 10 - Math.PI / 2) * (i % 2 ? s * 0.45 : s)]), true)
  : t === 'memory' ? dCircle(x, y, s * 0.72) : dPoly([[x, y - s], [x + s * 0.85, y + s * 0.62], [x - s * 0.85, y + s * 0.62]], true);

function blot(P, r, x, y, R) {
  const nz = noise((r() * 1e6) | 0), pts = []; for (let i = 0; i < 22; i++) { const a = i / 22 * TAU; const q = R * (0.7 + 0.6 * nz(Math.cos(a) * 1.3 + 3, Math.sin(a) * 1.3 + 3)); pts.push([x + Math.cos(a) * q * 1.15, y + Math.sin(a) * q]); }
  let d = dCurve(pts, true); const dir = r() * TAU;
  for (let i = 0, n = 5 + ((r() * 6) | 0); i < n; i++) { const a = dir + (r() - 0.5) * 2.2, q = R * (1.25 + r() * 2.2); d += dCircle(x + Math.cos(a) * q, y + Math.sin(a) * q, 0.35 + r() * R * 0.14); }
  P.fill(d);
}

export function draw(target, d, options) {
  const o = opts(options, { style: 'ink', wash: true, key: true });
  const P = pen(target, { ...o, width: W, height: H });
  const r = rng(hash(d.id) + (o.seed | 0) * 7919), lod = P.lod, k = lod < 1 ? 2.4 : lod < 2 ? 1.35 : 1, line = o.style === 'line';
  const inputs = d.inputs.slice(0, lod < 1 ? 5 : 56), outs = d.outputs.slice(0, 16), n = inputs.length;
  const form = d.form, out = { den: [], sp: [], spd: [], tips: [] };
  const cx = W / 2, cy = form === 'stellate' ? 232 : form === 'granule' ? 372 : form === 'purkinje' ? 292 : 300, s = d.size * (lod < 1 ? 1.5 : 1);
  const c = { r, k, inputs, i: 0, cx, cy, floor: H - 96, wander: 0.34, spread: 0.5, spines: lod < 2 ? 0 : d.spines };
  const split = (total, parts) => { const w = parts.map(() => 0.6 + r()), sum = w.reduce((a, b) => a + b, 0), res = w.map(x => Math.floor(total * x / sum)); let rest = total - res.reduce((a, b) => a + b, 0), i = 0; while (rest-- > 0) res[i++ % parts.length]++; return res; };
  const stem = (x, y, a, nn, w, len, trop) => { if (nn > 0) grow(out, x, y, a, tree(nn, r), w * k, len, trop, 0, c); else { const sv = c.spines; c.spines = 0; const t = out.tips.length; grow(out, x, y, a, { n: 1 }, w * k * 0.7, len * 0.5, trop, 0, c); out.tips.length = t; c.spines = sv; c.i = Math.min(c.i, n); } };
  let soma, ax;                                                                     // soma outline, axon origin + heading
  if (form === 'pyramid') {
    const nA = Math.ceil(n * 0.5), nb = n - nA, prim = nb > 8 ? 4 : nb > 3 ? 3 : 2, bs = split(nb, Array(prim).fill(0)), L = 34 + Math.min(34, Math.sqrt(n) * 9);
    const D = Math.log2(Math.max(1, nA)) + 2.2, LA = clamp((cy - s * 1.45 - 34) / ((1 - Math.pow(0.81, D)) / 0.19), 26, 120);
    stem(cx, cy - s * 1.45, -Math.PI / 2 + (r() - 0.5) * 0.1, nA, 3.4 + s * 0.08, LA, { a: -Math.PI / 2, k: 0.1 });
    const ba = [Math.PI * 0.94, Math.PI * 0.06, Math.PI * 0.72, Math.PI * 0.28];
    for (let i = 0; i < prim; i++) stem(cx + Math.cos(ba[i]) * s * 0.8, cy + s * 0.6 + Math.sin(ba[i]) * s * 0.2, ba[i] + (r() - 0.5) * 0.3, bs[i], 2.2, L * 0.8, { a: ba[i], k: 0.04 });
    soma = spline([[cx, cy - s * 1.7], [cx + s * 0.42, cy - s * 0.5], [cx + s * 1.02, cy + s * 0.72], [cx, cy + s * 0.9], [cx - s * 1.02, cy + s * 0.72], [cx - s * 0.42, cy - s * 0.5]], 8, true); ax = [cx, cy + s * 0.86, Math.PI / 2];
  } else if (form === 'stellate') {
    const prim = clamp(3 + Math.round(n / 9), 4, 7), bs = split(n, Array(prim).fill(0)), a0 = r() * 0.5, sp = [];
    for (let i = 0; i < prim; i++) { const a = -Math.PI * 1.22 + (i + 0.5) / prim * Math.PI * 1.44 + a0 * 0.3 + (r() - 0.5) * 0.2; sp.push(a); stem(cx + Math.cos(a) * s * 0.8, cy + Math.sin(a) * s * 0.8, a, bs[i], 2.5, 30 + Math.min(34, Math.sqrt(n) * 6.5), { a, k: 0.03 }); }
    for (let i = 0; i < 2; i++) { const a = Math.PI * (0.22 + i * 0.6); sp.push(a); stem(cx + Math.cos(a) * s * 0.8, cy + Math.sin(a) * s * 0.8, a, 0, 2, 44, { a, k: 0.03 }); }
    const pts = []; for (let i = 0; i < 28; i++) { const a = i / 28 * TAU; let q = 0.78; for (const b of sp) q += 0.42 * Math.exp(-Math.pow(adiff(a, b) / 0.24, 2)); pts.push([cx + Math.cos(a) * s * q, cy + Math.sin(a) * s * q]); }
    soma = pts; ax = [cx + s * 0.2, cy + s * 0.8, Math.PI / 2];
  } else if (form === 'granule') {
    const prim = clamp(n, 3, 5), bs = n ? split(n, Array(prim).fill(0)) : Array(prim).fill(0); c.spread = 0.7; c.floor = H - 60;
    for (let i = 0; i < prim; i++) { const a = Math.PI * (0.12 + 0.76 * (i + 0.5) / prim) + (r() - 0.5) * 0.2; stem(cx + Math.cos(a) * s * 0.8, cy + Math.sin(a) * s * 0.8, a, bs[i], 1.5, 30, { a, k: 0.05 }); }
    soma = Array.from({ length: 16 }, (_, i) => [cx + Math.cos(i / 16 * TAU) * s, cy + Math.sin(i / 16 * TAU) * s * 1.08]); ax = [cx, cy - s, -Math.PI / 2];
  } else {                                                                          // purkinje: one great espalier
    c.spread = 0.62; c.wander = 0.4; stem(cx, cy - s * 1.25, -Math.PI / 2, n, 4.6, 46, { a: -Math.PI / 2, k: 0.03 });
    soma = spline([[cx, cy - s * 1.5], [cx + s * 0.55, cy - s * 0.75], [cx + s * 0.92, cy + s * 0.15], [cx + s * 0.45, cy + s * 0.95], [cx, cy + s * 1.12], [cx - s * 0.45, cy + s * 0.95], [cx - s * 0.92, cy + s * 0.15], [cx - s * 0.55, cy - s * 0.75]], 6, true); ax = [cx, cy + s * 1.05, Math.PI / 2];
  }
  // ---- axon: hair-fine, with a collateral (or a bouton en passant) for everything this node cites
  const axon = [], bout = [], marks = [], cells = [];
  if (form === 'granule') {
    let [x, y] = ax; const up = [[x, y]]; while (y > 96) { y -= 6; x += (r() - 0.5) * 2.2; up.push([x, y]); } axon.push(up);
    const armL = [[x, y]], armR = [[x, y]]; for (let i = 1; i <= 30; i++) { armL.push([x - i * 6.2, y - 3 * Math.sin(i / 30 * 1.5) + (r() - 0.5) * 1.2]); armR.push([x + i * 6.2, y - 3 * Math.sin(i / 30 * 1.5) + (r() - 0.5) * 1.2]); } axon.push(armL, armR);
    outs.forEach((t, i) => { const arm = i % 2 ? armR : armL, q = arm[Math.min(29, 4 + Math.floor(i / 2) * Math.max(3, Math.floor(24 / Math.ceil(outs.length / 2))))]; bout.push([q[0], q[1], 2]); cells.push({ t, x: q[0], y: q[1] - 13, lx: q[0], ly: q[1] - 23, i }); });
  } else {
    let [x, y, a] = ax; const main = [[x, y]], end = H - 86; const stations = outs.map((_, i) => y + 26 + (end - y - 40) * (i + 0.5) / Math.max(1, outs.length)); let si = 0;
    while (y < end + 30) {
      a += (r() - 0.5) * 0.16 + adiff(Math.PI / 2, a) * 0.2; x += Math.cos(a) * 5; y += Math.sin(a) * 5; main.push([x, y]);
      if (si < outs.length && y >= stations[si]) {
        const side = si % 2 ? 1 : -1, len = 38 + r() * 16 + (Math.floor(si / 2) % 3) * 42, col = [[x, y]]; let ca = Math.PI / 2 - side * (1.3 + r() * 0.22), qx = x, qy = y;
        for (let j = 0; j < len / 5; j++) { ca += (r() - 0.5) * 0.2 + side * 0.006; qx += Math.cos(ca) * 5; qy += Math.sin(ca) * 5; if (qx < 26 || qx > W - 26) break; col.push([qx, qy]); }
        axon.push(col); bout.push([qx, qy, 1.5]); cells.push({ t: outs[si], x: qx - side * -9, y: qy + 2, lx: qx + side * 20, ly: qy + 5, i: si }); si++;
      }
    }
    axon.push(main); marks.push([main[Math.min(main.length - 1, 5)], Math.PI / 2, 9]);
  }
  // ---- ink
  if (o.wash && lod > 0 && !line) {
    const nz = noise(hash(d.id) + 5);
    for (let i = 0; i < 7; i++) { const R = 34 + i * 19, ox = (r() - 0.5) * 50, oy = (form === 'granule' ? -60 : form === 'purkinje' ? -120 : -30) + (r() - 0.5) * 60, pts = []; for (let j = 0; j < 20; j++) { const a = j / 20 * TAU, q = R * (0.55 + 0.95 * nz(Math.cos(a) * 1.2 + i * 3, Math.sin(a) * 1.2 + i)); pts.push([cx + ox + Math.cos(a) * q * 1.05, clamp(cy + oy + Math.sin(a) * q * 1.3, 6, H - 60)]); } P.fill(dCurve(pts, true), { o: 0.034 - i * 0.003 }); }
    P.flush();
  }
  if (line) { P.stroke(out.den.join(''), 0.5); P.stroke(dCurve(soma, true), 0.7); }
  else { P.fill(out.den.join('')); P.fill(dCurve(soma, true)); }
  if (out.sp.length) { P.stroke(out.sp.join(''), 0.42); P.dots(out.spd, 1.15); }
  for (const a of axon) P.stroke(dCurve(a), 0.62 * k, { cap: 'round' });
  for (const b of bout) P.fill(dCircle(b[0], b[1], b[2] * (lod < 2 ? 1.5 : 1)));
  if (lod > 0) for (const t of out.tips) { if (!t.src) continue; if (t.src.agent) P.fill(dCircle(t.p[0], t.p[1], 1.9), { color: 'accent' }); else if (t.src.memory) P.stroke(dCircle(t.p[0] + Math.cos(t.ang) * 2, t.p[1] + Math.sin(t.ang) * 2, 1.7), 0.5); }
  for (let i = 0; i < d.blots && lod > 0; i++) blot(P, r, 50 + r() * (W - 100), 40 + r() * 120, 5 + r() * 5);
  P.flush();
  if (!line && lod > 0) { P.fill(dCircle(cx, cy + (form === 'pyramid' ? s * 0.12 : 0), s * 0.34), { color: 'paper' }); P.flush(); P.fill(dCircle(cx + s * 0.06, cy + (form === 'pyramid' ? s * 0.12 : 0), s * 0.1)); }
  if (lod > 1) {
    for (const [p, a, l] of marks) { const x = p[0] + 9, y = p[1]; P.stroke(dLine(x, y, x, y + l) + dPoly([[x - 2, y + l - 3.4], [x, y + l], [x + 2, y + l - 3.4]]), 0.5, { o: 0.8 }); }
    for (const q of cells) { const ty = q.t.type; P.stroke(glyph(ty, q.x, q.y, 4.2), 0.55); P.text(LET[q.i] || '·', q.lx, q.ly, { size: 9.5, font: 'serif', italic: true, o: 0.9 }); }
    if (o.key && cells.length) {
      const items = cells.map(q => [LET[q.i], q.t.label]); let x = 18, y = H - 44; const rowH = 11.5;
      P.stroke(dLine(18, H - 58, W - 18, H - 58), 0.4, { o: 0.5 });
      for (const [l, name] of items) { const wdt = 10 + name.length * 4.05 + 10; if (x + wdt > W - 14) { x = 18; y += rowH; } if (y > H - 6) break; P.text(l, x, y, { size: 8.6, font: 'serif', italic: true, anchor: 'start' }); P.text(name, x + 8, y, { size: 8.2, font: 'serif', anchor: 'start', o: 0.78 }); x += wdt; }
    }
  }
  return P.end();
}

const kindOf = id => (id.startsWith('m-') ? 'motif' : id.startsWith('h-') ? 'memory' : 'text');
export function cellOf(A, id) {
  const x = A.get(id) || A.works[0], nm = y => (y && (y.name || y.short || y.title)) || '';
  const isAgent = f => /^(ag|cx|cl|an|s)-/.test(f) || (A.get(f) && !!A.get(f).agent);
  const inp = (A.backlinks(x.id) || []).map(b => ({ from: b.from, rel: b.rel, agent: isAgent(b.from), memory: b.from.startsWith('h-') }));
  let form = 'pyramid', size = 12, spines = 0.1, blots = 0;
  if (x.id.startsWith('m-')) { form = 'stellate'; const b = A.byMotif(x.id); inp.length = 0; for (const kk of ['works', 'chapters', 'memories', 'discoveries']) for (const y of b[kk] || []) inp.push({ from: y.id, rel: kk, agent: kk === 'discoveries', memory: kk === 'memories' }); size = 9 + Math.sqrt(inp.length) * 0.9; spines = 0.16; blots = (b.discoveries || []).filter(q => q.status === 'dismissed').length ? 1 : 0; }
  else if (x.id.startsWith('ms-')) { form = 'purkinje'; size = 15; spines = 0.5; }
  else if (x.id.startsWith('h-')) { form = 'granule'; size = 6.5; spines = 0; }
  else { size = clamp(8 + (x.pages || 200) / 75, 9, 19); spines = clamp((x.annotationCount || 0) / 36, 0, 0.6); blots = x.status === 'abandoned' ? 2 : 0; for (const a of A.annotations) if (a.workId === x.id) inp.push({ from: a.id, rel: 'annotation' }); }
  const outs = (A.refsFrom(x.id) || []).map(q => ({ to: q.to, type: kindOf(q.to), label: nm(A.get(q.to)) || q.to })).filter(q => q.label);
  return { id: x.id, form, size, spines, blots, inputs: inp, outputs: outs };
}

export const meta = {
  id: 'neuron', n: 'XII', title: 'Histology of a thought', kicker: 'Graph neighbourhoods after Cajal',
  blurb: 'A node of the knowledge graph, stained and drawn. Everything that points at it becomes dendrite, branching once for every source; everything it points to hangs from the axon as a lettered collateral. The four body plans are the four kinds of thing that can be a node. The wash is only wash, and the blots are earned.',
  legend: [
    ['pyramidal cell', 'a work. Soma ← pages; spines on the dendrites ← annotation count'],
    ['stellate cell', 'a motif: dendrites all round, one twig for every work, chapter, memory and discovery that carries it'],
    ['Purkinje cell', 'a manuscript: the espalier is its chapters and everything that cites it'],
    ['granule cell', 'a memory: small body, an ascending axon that divides in a T; its references are the beads on the fibre'],
    ['a terminal twig', 'one inbound link (backlink, passage or annotation); unbranched stumps mean nothing points here yet'],
    ['red terminal', 'the input came from an agent run'],
    ['ringed terminal', 'the input is one of her memories'],
    ['collateral, bouton and letter', 'one outbound reference; the small figure beyond it is the target (star motif, triangle text, circle memory), named in the key'],
    ['blot', 'an abandoned work, or a motif with a dismissed discovery'],
  ],
  box: [W, H],
  styles: ['ink', 'line'],
  controls: [{ key: 'wash', label: 'wash', type: 'check', value: true }, { key: 'key', label: 'key', type: 'check', value: true }],
  items: A => [...A.works].sort((a, b) => A.backlinks(b.id).length + b.annotationCount / 9 - A.backlinks(a.id).length - a.annotationCount / 9).slice(0, 40).map(w => ({ id: w.id, label: 'work — ' + w.short }))
    .concat(A.motifs.map(m => ({ id: m.id, label: 'motif — ' + m.name })), A.manuscripts.map(m => ({ id: m.id, label: 'manuscript — ' + m.title })), A.memories.filter(m => A.backlinks(m.id).length > 1).map(m => ({ id: m.id, label: 'memory — ' + m.title }))),
  data: (A, id) => cellOf(A, id),
  plate: A => {
    const ws = [...A.works].sort((a, b) => A.backlinks(b.id).length * 3 + b.annotationCount - A.backlinks(a.id).length * 3 - a.annotationCount).slice(0, 5), ms = [...A.motifs].sort((a, b) => A.backlinks(b.id).length - A.backlinks(a.id).length);
    const mem = [...A.memories].sort((a, b) => A.backlinks(b.id).length - A.backlinks(a.id).length).slice(0, 2);
    const cap = (x, k) => (x.short || x.name || x.title) + ', ' + k;
    return { cols: 5, rows: 2, capH: 22, gap: 6, cells: [
      ...ws.slice(0, 2).map(w => ({ item: w.id, caption: cap(w, 'a work') })), { item: 'm-whiteness', caption: 'Whiteness, a motif' }, { item: 'ms-unlit', caption: 'The Unlit Coast, a manuscript' }, { item: mem[0].id, caption: cap(mem[0], 'a memory') },
      { item: ms[0].id, caption: cap(ms[0], 'a motif') }, { item: ws[3].id, caption: cap(ws[3], 'a work') }, { item: 'ms-datum', options: { style: 'line' }, caption: 'Datum, line only' }, { item: ms[1].id, caption: cap(ms[1], 'a motif') }, { item: ws[2].id, caption: cap(ws[2], 'a work') }] };
  },
  icon: A => ({ item: 'w-moby-dick' }),
};
