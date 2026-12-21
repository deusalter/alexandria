// vine.js — growth that knows where the words are.
// A real page of a text is set (her anchor texts, her own chapters); its lines are stamped into a mask the
// growth may not enter; attractors are scattered through the free margin and clustered at every place
// she annotated or summoned an agent; a vine grows by space colonisation toward them and flowers there.
// draw(target, doc | id, { style: 'leaf'|'flame'|'root', layout: 'page'|'border'|'interlinear', page: 'auto'|n, density, seed })
import { pen, opts, rng, hash, TAU, lerp, clamp, Mask, dCircle, dLine, dPoly, dCurve, dSwell, taper, spline, polar, f2 } from '../lib/core.js';

// ───────────────────────── data: any text → paragraphs + anchors

export function docOf(A, id) {
  let e = A.get(id) || A.get('t-moby-dick-42');
  if (e.anchorTexts && e.anchorTexts.length) e = A.get(e.anchorTexts[0]);
  const paras = [], anns = [];
  const summonsOn = ref => A.summons.filter(s => s.anchor && s.anchor.ref === ref);
  const addSummons = (ref, pi, text) => {
    for (const s of summonsOn(ref)) { const k = s.anchor.quote ? text.indexOf(s.anchor.quote.slice(0, 40)) : -1; anns.push({ id: s.id, para: pi, start: Math.max(0, k), end: Math.max(0, k) + (s.anchor.quote || '').length, kind: 'summons', agent: s.agent }); }
  };
  if (e.blocks) {                                                   // an anchor text
    const byBlock = new Map();
    e.blocks.forEach((b, i) => {
      const text = b.type === 'stanza' ? b.lines.map(l => l.text).join('\n') : b.type === 'speech' ? b.speaker + '. ' + b.text : b.text;
      paras.push({ text, verse: b.type === 'stanza', off: b.type === 'speech' ? b.speaker.length + 2 : 0 }); byBlock.set(b.id, i);
    });
    for (const a of A.annotationsOn(e.id)) if (byBlock.has(a.target)) { const pi = byBlock.get(a.target); anns.push({ id: a.id, para: pi, start: a.start + paras[pi].off, end: a.end + paras[pi].off, kind: a.kind }); }
    e.blocks.forEach((b, i) => addSummons(b.id, i, paras[i].text));
    return { id: e.id, title: e.title, label: e.short || e.title, paras, anns };
  }
  if (e.chapters || e.text || e.opening) {                          // her manuscript: a chapter
    const ch = e.chapters ? e.chapters.find(c => c.text) || e.chapters[0] : e;
    (ch.text || ch.opening || [ch.summary]).forEach(t => paras.push({ text: t.replace(/\*/g, ''), off: 0 }));
    for (const s of summonsOn(ch.id)) { const pi = Math.max(0, paras.findIndex(p => s.anchor.quote && p.text.includes(s.anchor.quote.slice(0, 30)))); const k = Math.max(0, paras[pi].text.indexOf((s.anchor.quote || '').slice(0, 30))); anns.push({ id: s.id, para: pi, start: k, end: k + (s.anchor.quote || '').length, kind: 'summons', agent: s.agent }); }
    return { id: ch.id, title: ch.title, label: ch.title, paras, anns };
  }
  const w = e.passages ? e : A.works[0];                            // a work held only as passages
  w.passages.forEach((p, i) => { paras.push({ text: p.text, verse: p.form === 'verse', off: 0 }); for (const a of A.annotations) if (a.target === p.id) anns.push({ id: a.id, para: i, start: a.start, end: a.end, kind: a.kind }); });
  if (!paras.length) paras.push({ text: w.note, off: 0 });
  return { id: w.id, title: w.title, label: w.short, paras, anns };
}

// ───────────────────────── setting the page

const CW = 0.425;                                                    // average advance of the serif, in em
function setLines(doc, cpl, indent) {
  const lines = [];                                                  // { para, s, e, str, first }
  doc.paras.forEach((p, pi) => {
    const segs = p.verse ? p.text.split('\n') : [p.text];
    let base = 0;
    segs.forEach(seg => {
      const words = seg.split(' '); let cur = '', s0 = base, k = base, first = !p.verse && seg === segs[0];
      const room = () => cpl - (first && pi > 0 && !lines.some(l => l && l.para === pi) ? indent : 0) - (p.verse && lines.length && lines[lines.length - 1] && lines[lines.length - 1].para === pi && cur === '' ? 0 : 0);
      for (const wd of words) {
        if (cur && (cur.length + 1 + wd.length) > room()) { lines.push({ para: pi, s: s0, e: k, str: cur, indent: first && !lines.some(l => l && l.para === pi) && pi > 0 }); first = false; cur = ''; s0 = k + 1; }
        cur = cur ? cur + ' ' + wd : wd; k = s0 + cur.length;
      }
      if (cur) lines.push({ para: pi, s: s0, e: k, str: cur, indent: first && !lines.some(l => l && l.para === pi) && pi > 0, verse: p.verse });
      base += seg.length + 1;
    });
    lines.push(null);                                                // paragraph break
  });
  return lines;
}

// ───────────────────────── growth: space colonisation over a mask

function grow(mask, attr, roots, r, g) {
  const nodes = [], { infl, kill, D, W, H } = g, cell = infl;
  const grid = new Map(), key = (i, j) => i * 4099 + j;
  const add = (x, y, parent, dx, dy) => {
    const n = { x, y, parent, dx, dy, i: nodes.length, kids: 0 }; nodes.push(n);
    const k = key(Math.floor(x / cell), Math.floor(y / cell)); if (!grid.has(k)) grid.set(k, []); grid.get(k).push(n);
    if (parent >= 0) nodes[parent].kids++;
    return n;
  };
  for (const rt of roots) add(rt[0], rt[1], -1, Math.cos(rt[2]), Math.sin(rt[2]));
  const alive = attr.map(a => ({ x: a[0], y: a[1], w: a[2] || 1, on: true }));
  for (let it = 0; it < g.iters && nodes.length < g.max; it++) {
    const acc = new Map();
    for (const a of alive) {
      if (!a.on) continue;
      const ci = Math.floor(a.x / cell), cj = Math.floor(a.y / cell); let best = null, bd = infl * infl;
      for (let j = cj - 1; j <= cj + 1; j++) for (let i = ci - 1; i <= ci + 1; i++) {
        const L = grid.get(key(i, j)); if (!L) continue;
        for (const n of L) { const d = (n.x - a.x) ** 2 + (n.y - a.y) ** 2; if (d < bd) { bd = d; best = n; } }
      }
      if (!best) continue;
      if (bd < kill * kill) { a.on = false; continue; }
      const l = Math.sqrt(bd), v = acc.get(best) || [0, 0, 0];
      v[0] += (a.x - best.x) / l * a.w; v[1] += (a.y - best.y) / l * a.w; v[2]++; acc.set(best, v);
    }
    let grew = 0;
    const tryGrow = (n, vx, vy) => {
      let dx = vx + n.dx * g.inertia + (r() - 0.5) * g.wander, dy = vy + n.dy * g.inertia + (r() - 0.5) * g.wander + g.tropism;
      const l = Math.hypot(dx, dy) || 1; dx /= l; dy /= l;
      const x = n.x + dx * D, y = n.y + dy * D;
      if (x < 3 || y < 3 || x > W - 3 || y > H - 3 || mask.get(x, y)) return;
      if (n.kids > 2) return;
      add(x, y, n.i, dx, dy); grew++;
    };
    for (const [n, v] of acc) { const l = Math.hypot(v[0], v[1]) || 1; tryGrow(n, v[0] / l, v[1] / l); }
    if (!grew) {                                                     // nothing in reach: the leaders push on
      let pushed = 0;
      for (const n of nodes) if (!n.kids && n.parent < 0 || (!n.kids && it < g.trunk)) { tryGrow(n, n.dx, n.dy); pushed++; }
      if (!pushed || it > g.trunk + 40) break;
    }
  }
  return nodes;
}

// chains between branch points, as point lists with node indices
function chains(nodes) {
  const kids = nodes.map(() => []);
  nodes.forEach(n => { if (n.parent >= 0) kids[n.parent].push(n.i); });
  const out = [];
  const walk = (start, first) => {
    const ch = start >= 0 ? [start, first] : [first]; let cur = first;
    while (kids[cur].length === 1) { cur = kids[cur][0]; ch.push(cur); }
    out.push(ch);
    for (const k of kids[cur]) walk(cur, k);
  };
  nodes.forEach(n => { if (n.parent < 0) { if (kids[n.i].length === 1) walk(-1, n.i); else { out.push([n.i]); for (const k of kids[n.i]) walk(n.i, k); } } });
  return { list: out.filter(c => c.length > 1), kids };
}

function relax(pts, passes = 2) {
  let p = pts.map(q => q.slice());
  for (let s = 0; s < passes; s++) p = p.map((q, i) => (i === 0 || i === p.length - 1 ? q : [(p[i - 1][0] + q[0] * 2 + p[i + 1][0]) / 4, (p[i - 1][1] + q[1] * 2 + p[i + 1][1]) / 4]));
  return p;
}

// ───────────────────────── draw

export function draw(target, doc, options) {
  const o = opts(options, { style: 'leaf', layout: 'page', page: 'auto', density: 1 });
  const W = 300, H = 420;
  const P = pen(target, { ...o, width: W, height: H });
  const r = rng(hash(doc.id + '|vine|' + o.style + o.layout) + (o.seed | 0));
  const lod = P.lod, root = o.style === 'root', flame = o.style === 'flame', inter = o.layout === 'interlinear', border = o.layout === 'border';

  // the page
  const fs = inter ? 7.2 : 7.4, lead = inter ? 17.5 : 10.6;
  const x0 = border ? 84 : 78, x1 = border ? 216 : 222;
  const y0 = border ? 120 : 62, y1 = border ? 318 : 374;
  const cpl = Math.floor((x1 - x0) / (fs * CW)), perPage = Math.floor((y1 - y0) / lead) + 1;
  const all = setLines(doc, cpl, 3);
  const pages = []; { let cur = [], n = 0; for (const l of all) { if (l === null) { if (cur.length) cur.push(null); continue; } cur.push(l); n++; if (n >= perPage) { pages.push(cur); cur = []; n = 0; } } if (cur.some(Boolean)) pages.push(cur); }
  const annIn = pg => doc.anns.filter(a => pg.some(l => l && l.para === a.para && a.start >= l.s && a.start <= l.e)).length;
  let pi = o.page === 'auto' ? 0 : clamp(+o.page | 0, 0, pages.length - 1);
  if (o.page === 'auto') pages.forEach((pg, i) => { if (annIn(pg) > annIn(pages[pi]) + 0.5) pi = i; });
  const page = pages[pi] || [];

  const mask = new Mask(W, H, 2), placed = [];
  let y = y0, prevNull = false;
  for (const l of page) {
    if (l === null) { if (!prevNull && !inter) y += lead * 0.35; prevNull = true; continue; }
    prevNull = false;
    const ix = l.indent ? fs * CW * 3 : l.verse ? fs * 1.2 : 0, w = Math.min(x1 - x0 - ix, l.str.length * fs * CW * 1.04);
    placed.push({ l, x: x0 + ix, y, w });
    if (inter) mask.rect(x0 + ix - 2.5, y - fs * 0.78, w + 5, fs * 1.05);
    y += lead;
    if (y > y1 + 2) break;
  }
  const textBottom = y - lead;
  if (!inter) { mask.rect(x0 - 7, y0 - fs - 7, x1 - x0 + 14, textBottom - y0 + fs + 14); }
  if (border) { mask.rect(x0 - 22, 62, x1 - x0 + 44, 36); }
  const where = a => { const pl = placed.find(p => p.l.para === a.para && a.start >= p.l.s && a.start <= p.l.e); if (!pl) return null; const cx = pl.x + Math.min(pl.w, (a.start - pl.l.s) * fs * CW); return { pl, cx }; };

  // anchors: each annotation (or summons) on this page pulls the growth to a point beside it
  const anchors = [];
  for (const a of doc.anns) {
    const w = where(a); if (!w) continue;
    const side = inter ? 0 : (a.kind === 'highlight' || a.kind === 'crossref') ? -1 : 1;
    const ax = inter ? clamp(w.cx + 4, x0 + 6, x1 - 6) : side < 0 ? x0 - 20 - (hash(a.id) % 9) : x1 + 20 + (hash(a.id) % 9);
    const ay = inter ? w.pl.y + lead * 0.42 : w.pl.y - fs * 0.32;
    if (anchors.some(b => Math.hypot(b.x - ax, b.y - ay) < (inter ? 8 : 11))) continue;
    anchors.push({ ...a, x: ax, y: ay, side, line: w });
  }

  // attractors
  const attr = [], dens = o.density * (lod === 0 ? 0.4 : 1);
  const free = (x, y) => !mask.get(x, y);
  const nA = Math.round((inter ? 420 : border ? 520 : 460) * dens);
  for (let i = 0, tries = 0; i < nA && tries < nA * 6; tries++) {
    const x = r.f(8, W - 8), yy = r.f(8, H - 8);
    if (!free(x, yy)) continue;
    if (border) { const dIn = Math.min(x - 30, W - 30 - x, yy - 36, H - 36 - yy); if (dIn > 0 && !(yy < 110 && yy > 50)) continue; }
    if (!inter && !border) { const inCol = x > x0 - 6 && x < x1 + 6; if (inCol && r() < 0.55) continue; }
    attr.push([x, yy, 1]); i++;
  }
  for (const a of anchors) for (let k = 0; k < (inter ? 7 : 14); k++) { const x = a.x + r.gauss() * (inter ? 3 : 6), yy = a.y + r.gauss() * (inter ? 1.6 : 6); if (free(x, yy)) attr.push([x, yy, 2.2]); }

  const roots = inter ? [[x0 - 28, y0 + 4, Math.PI / 2], [x1 + 28, textBottom - 4, -Math.PI / 2]]
    : root ? [[x0 - 14 + r.f(-6, 6), 4, Math.PI / 2], [x1 + 14 + r.f(-6, 6), 4, Math.PI / 2], ...(r() < 0.5 ? [[W / 2 + r.f(-30, 30), 4, Math.PI / 2]] : [])]
    : border ? [[30 + r.f(0, 10), H - 6, -Math.PI / 2 - 0.3], [W - 30 - r.f(0, 10), H - 6, -Math.PI / 2 + 0.3]]
    : [[x0 - 36 + r.f(-8, 8), H - 6, -Math.PI / 2], [x1 + 36 + r.f(-8, 8), H - 6, -Math.PI / 2]];
  const g = inter ? { infl: 26, kill: 4.5, D: 2.3, iters: 520, max: 5000, inertia: 0.9, wander: 0.35, tropism: 0, trunk: 30, W, H }
    : { infl: 34, kill: 6.5, D: 3.1, iters: 360, max: 4200, inertia: root ? 0.6 : 0.75, wander: root ? 0.9 : 0.45, tropism: root ? 0.12 : flame ? -0.12 : 0, trunk: 30, W, H };
  const nodes = grow(mask, attr, roots, r, g);
  const { list, kids } = chains(nodes);

  // pipe model: thickness from the number of tips each node feeds
  const cnt = new Float32Array(nodes.length).fill(1);
  for (let i = nodes.length - 1; i >= 0; i--) if (nodes[i].parent >= 0) cnt[nodes[i].parent] += cnt[i];
  const wMax = inter ? 1.5 : root ? 3.4 : 4.6, wTip = inter ? 0.2 : 0.26;
  const wid = i => Math.min(wMax, wTip + 0.16 * Math.pow(cnt[i], inter ? 0.42 : 0.5)) * (flame ? 0.85 : 1);

  // ── the text itself, set in the face of the book
  const txt = { size: fs, font: 'serif', anchor: 'start', color: 0.82 };
  if (border) {
    P.text(doc.title.length > 30 ? doc.title.slice(0, 29) + '…' : doc.title, W / 2, 86, { size: 13, font: 'fell', italic: true, color: 'ink' });
    P.stroke(dLine(W / 2 - 18, 96, W / 2 + 18, 96), 0.35);
  }
  if (lod > 0) {
    for (const p of placed) P.text(p.l.str, p.x, p.y, txt);
    // her marks in the text: a hairline under each span she annotated
    for (const a of anchors) {
      if (a.kind === 'summons' || lod < 2) continue;
      for (const p of placed) {
        if (p.l.para !== a.para || a.end < p.l.s || a.start > p.l.e) continue;
        const s = Math.max(a.start, p.l.s) - p.l.s, e = Math.min(a.end, p.l.e) - p.l.s;
        P.stroke(dLine(p.x + s * fs * CW, p.y + 1.6, p.x + Math.min(p.w, e * fs * CW), p.y + 1.6), 0.3, { color: a.kind === 'objection' ? 'accent' : 'ink', o: 0.7 });
      }
    }
  } else {
    for (const p of placed) P.stroke(dLine(p.x, p.y - fs * 0.3, p.x + p.w, p.y - fs * 0.3), fs * 0.55, { o: 0.22, cap: 'butt' });
  }

  // ── stems
  P.flush();
  const shadow = [], hairs = [];
  for (const ch of list) {
    const pts = relax(ch.map(i => [nodes[i].x, nodes[i].y]), 3), ws = ch.map(wid);
    if (lod === 0) { P.stroke(dPoly(pts), Math.max(1.6, ws[0])); continue; }
    const sp = spline(pts, 2), sw = sp.map((_, k) => ws[Math.min(ws.length - 1, Math.round(k / 2))]);
    if (flame) {                                                    // tongues: each segment flicks
      P.fill(dSwell(sp, sw.map((w, k) => w * (1 + 0.35 * Math.sin(k * 0.7 + ch[0])))));
    } else P.fill(dSwell(sp, sw));
    if (lod > 1 && ws[0] > 1.3) {                                   // the engraver's shadow edge, light from upper left
      const off = [];
      for (let k = 0; k < sp.length; k++) {
        const a = sp[Math.max(0, k - 1)], b = sp[Math.min(sp.length - 1, k + 1)], dx = b[0] - a[0], dy = b[1] - a[1], l = Math.hypot(dx, dy) || 1;
        let nx = -dy / l, ny = dx / l; if (nx + ny < 0) { nx = -nx; ny = -ny; }
        off.push([sp[k][0] + nx * (sw[k] / 2 + 0.9), sp[k][1] + ny * (sw[k] / 2 + 0.9)]);
      }
      shadow.push(dCurve(off.filter((_, k) => sw[k] > 1.2)));
    }
    if (root && lod > 1) for (let k = 2; k < pts.length; k += 1) {  // root hairs
      if (r() > 0.55) continue;
      const a = pts[k - 1], b = pts[k], ang = Math.atan2(b[1] - a[1], b[0] - a[0]) + r.sign() * r.f(0.6, 1.3), l = r.f(1.5, 4.5);
      hairs.push(dCurve([b, polar(b[0], b[1], l * 0.5, ang + r.f(-0.3, 0.3)), polar(b[0], b[1], l, ang + r.f(-0.4, 0.4))]));
    }
  }
  P.stroke(shadow.join(''), 0.22, { o: 0.8 });
  P.stroke(hairs.join(''), 0.18, { o: 0.85 });
  if (lod === 0) return P.end();

  // ── foliage at tips and along stems
  P.flush();
  const used = [];
  const roomAt = (x, y, rr) => !used.some(u => Math.hypot(u[0] - x, u[1] - y) < u[2] + rr) && !mask.get(x, y);
  const leafOut = (x, y, ang, len, wd, lobes) => {
    const L = [], R = [], n = 18;
    for (let k = 0; k <= n; k++) {
      const t = k / n, hw = wd * Math.pow(Math.sin(Math.PI * Math.pow(t, 0.75)), 0.9) * (lobes ? 1 + 0.22 * Math.sin(t * Math.PI * lobes * 2) * t : 1);
      const c = polar(x, y, len * t, ang);
      L.push(polar(c[0], c[1], hw, ang - Math.PI / 2)); R.push(polar(c[0], c[1], hw, ang + Math.PI / 2));
    }
    return { L, R, tip: polar(x, y, len, ang) };
  };
  const leaf = (x, y, ang, len) => {
    if (!roomAt(...polar(x, y, len * 0.55, ang), len * 0.42)) return;
    used.push([...polar(x, y, len * 0.55, ang), len * 0.42]);
    if (flame) {                                                    // a tongue of flame that bends upward
      const pts = []; let a = ang, px = x, py = y;
      for (let k = 0; k < 9; k++) { pts.push([px, py]); const up = -Math.PI / 2 - a; a += Math.atan2(Math.sin(up), Math.cos(up)) * 0.22 + Math.sin(k * 1.3 + x) * 0.12; px += Math.cos(a) * len / 8; py += Math.sin(a) * len / 8; }
      P.fill(dSwell(spline(pts, 3), t => len * 0.32 * Math.pow(Math.sin(Math.PI * Math.pow(t, 0.6)), 1.1)), { color: 'ink' });
      P.stroke(dCurve(pts.slice(1, 7).map(p => [p[0] + 0.4, p[1]])), 0.18, { color: 'paper' });
      return;
    }
    const lv = leafOut(x, y, ang, len, len * 0.36, 3);
    const outline = dCurve(lv.L.concat(lv.R.slice().reverse()), true);
    P.fill(outline, { color: 'paper' }); P.stroke(outline, 0.42);
    P.stroke(dLine(x, y, lv.tip[0], lv.tip[1]), 0.26);
    if (lod > 1) {                                                  // veins, and hatching on the shaded half
      let d = '', hd = '';
      const shadeL = Math.sin(ang) > 0;
      for (let k = 1; k < 6; k++) { const t = k / 6, m = polar(x, y, len * t * 0.92, ang), e1 = lv.L[Math.min(18, Math.round(t * 18) + 2)], e2 = lv.R[Math.min(18, Math.round(t * 18) + 2)]; d += dCurve([m, [lerp(m[0], e1[0], 0.6), lerp(m[1], e1[1], 0.6) ]]) + dCurve([m, [lerp(m[0], e2[0], 0.6), lerp(m[1], e2[1], 0.6)]]); }
      for (let k = 1; k < 17; k++) { const e = (shadeL ? lv.L : lv.R)[k], m = polar(x, y, len * k / 18, ang); hd += dLine(lerp(m[0], e[0], 0.12), lerp(m[1], e[1], 0.12), lerp(m[0], e[0], 0.9), lerp(m[1], e[1], 0.9)); }
      P.stroke(d, 0.2); P.stroke(hd, 0.16, { o: 0.9 });
    }
  };
  const curl = (x, y, ang, rad, turns, sgn) => {
    const pts = []; for (let k = 0; k <= 28; k++) { const t = k / 28, rr = rad * Math.pow(1 - t * 0.82, 1.3), a = ang + sgn * (t * turns * TAU); pts.push([x + Math.cos(ang + sgn * Math.PI / 2) * rad + Math.cos(a - sgn * Math.PI / 2) * rr, y + Math.sin(ang + sgn * Math.PI / 2) * rad + Math.sin(a - sgn * Math.PI / 2) * rr]); }
    P.fill(dSwell(pts, taper(inter ? 0.4 : 0.55, 0.12)));
  };
  const tipAng = i => { const n = nodes[i], p = nodes[n.parent] || n; return Math.atan2(n.y - p.y, n.x - p.x); };
  const anchorNode = new Set();
  for (const a of anchors) { let best = -1, bd = 1e9; nodes.forEach(n => { const d = (n.x - a.x) ** 2 + (n.y - a.y) ** 2; if (d < bd) { bd = d; best = n.i; } }); a.node = bd < (inter ? 100 : 400) ? best : -1; if (a.node >= 0) { anchorNode.add(a.node); used.push([nodes[a.node].x, nodes[a.node].y, inter ? 3 : 6]); } }

  if (!root) {
    for (const ch of list) {
      const last = ch[ch.length - 1], n = nodes[last];
      if (kids[last].length || anchorNode.has(last)) continue;
      const roll = r();
      if (inter) { if (roll < 0.5 && roomAt(n.x, n.y, 2)) curl(n.x, n.y, tipAng(last), r.f(1.6, 2.6), r.f(1.1, 1.7), r.sign()); continue; }
      if (roll < 0.62) leaf(n.x, n.y, tipAng(last) + r.f(-0.3, 0.3), r.f(10, 16) * (flame ? 1.2 : 1));
      else if (roll < 0.86 && roomAt(n.x, n.y, 4)) { curl(n.x, n.y, tipAng(last), r.f(2.6, 4.6), r.f(1.2, 2), r.sign()); used.push([n.x, n.y, 4]); }
    }
    if (!inter) for (const ch of list) {                            // alternate leaves along the older stems
      if (ch.length < 7) continue; let side = r.sign();
      for (let k = 4; k < ch.length - 2; k += 5 + (r() * 3 | 0)) {
        const i = ch[k]; if (wid(i) < 0.5 || wid(i) > 3.6 || r() < 0.4) continue;
        leaf(nodes[i].x, nodes[i].y, tipAng(i) + side * r.f(0.7, 1.1), r.f(8, 13)); side = -side;
      }
    }
  }

  // ── what she did here: the flower is the annotation
  P.flush();
  const S = inter ? 0.55 : 1;
  for (const a of anchors) {
    const n = a.node >= 0 ? nodes[a.node] : { x: a.x, y: a.y }, ang = a.node >= 0 ? tipAng(a.node) : -Math.PI / 2, x = n.x, y = n.y;
    if (a.kind === 'highlight') {                                   // an open bloom
      const k = 5, pr = 5.6 * S;
      for (let i = 0; i < k; i++) { const pa = ang + i * TAU / k; const lv = leafOut(x, y, pa, pr, pr * 0.42, 0); const d = dCurve(lv.L.concat(lv.R.slice().reverse()), true); P.fill(d, { color: 'paper' }); P.stroke(d, 0.36); if (lod > 1) P.stroke(dLine(...polar(x, y, pr * 0.3, pa), ...polar(x, y, pr * 0.75, pa)), 0.16); }
      P.fill(dCircle(x, y, 1.3 * S)); if (lod > 1) P.dots([0, 1, 2, 3, 4, 5].map(i => polar(x, y, 2.2 * S, ang + i * TAU / 6 + 0.5)), 0.6 * S);
    } else if (a.kind === 'note') {                                 // a bud in its sepals
      const tip = polar(x, y, 7.5 * S, ang), m = polar(x, y, 3.8 * S, ang);
      const d = dCurve([[x, y], polar(m[0], m[1], 2.6 * S, ang - Math.PI / 2), tip, polar(m[0], m[1], 2.6 * S, ang + Math.PI / 2)], true);
      P.fill(d, { color: 'paper' }); P.stroke(d, 0.4);
      if (lod > 1) for (let i = 1; i < 5; i++) { const q = polar(x, y, 7.5 * S * i / 5, ang); P.stroke(dLine(...polar(q[0], q[1], 2.2 * S * Math.sin(Math.PI * i / 5), ang + Math.PI / 2), ...q), 0.16); }
      for (const s of [-1, 1]) P.fill(dSwell([[x, y], polar(x, y, 3 * S, ang + s * 0.7), polar(x, y, 5 * S, ang + s * 0.45)], taper(1.3 * S, 0.1)));
    } else if (a.kind === 'question') {                             // the tendril that asks
      curl(x, y, ang, 4.2 * S, 2.3, hash(a.id) % 2 ? 1 : -1);
    } else if (a.kind === 'objection') {                            // thorns
      for (let i = 0; i < 3; i++) { const ta = ang + (i - 1) * 1.1, b = polar(x, y, 1, ta); P.fill(dPoly([polar(b[0], b[1], 1.3 * S, ta + Math.PI / 2), polar(x, y, 6.5 * S, ta), polar(b[0], b[1], 1.3 * S, ta - Math.PI / 2)], true), { color: 'accent' }); }
      P.fill(dCircle(x, y, 1.4 * S));
    } else if (a.kind === 'crossref') {                             // a cluster of berries: it bears elsewhere
      for (let i = 0; i < 4; i++) { const c = polar(x, y, 3 * S + (i % 2) * 1.5 * S, ang + (i - 1.5) * 0.7); P.stroke(dLine(x, y, ...c), 0.2); const d = dCircle(c[0], c[1], 1.7 * S); P.fill(d, { color: 'paper' }); P.stroke(d, 0.36); P.dots([[c[0] - 0.5 * S, c[1] - 0.5 * S]], 0.5 * S); }
    } else if (a.kind === 'summons') {                              // a seed head where an agent was called
      const c = polar(x, y, 4.2 * S, ang), d = dCircle(c[0], c[1], 3.4 * S);
      P.fill(d, { color: 'accent', o: 0.92 });
      const mk = a.agent === 'codex' ? dPoly([[c[0] - 1.2 * S, c[1] - 1.2 * S], [c[0] + 1.2 * S, c[1] - 1.2 * S], [c[0] + 1.2 * S, c[1] + 1.2 * S], [c[0] - 1.2 * S, c[1] + 1.2 * S]], true)
        : a.agent === 'antigravity' ? dPoly([[c[0], c[1] - 1.6 * S], [c[0] + 1.4 * S, c[1] + 1 * S], [c[0] - 1.4 * S, c[1] + 1 * S]], true) : dCircle(c[0], c[1], 1.2 * S);
      P.stroke(mk, 0.32, { color: 'paper' });
      if (lod > 1) for (let i = 0; i < 9; i++) { const aa = ang - 1.4 + i * 0.35; P.stroke(dLine(...polar(c[0], c[1], 3.8 * S, aa), ...polar(c[0], c[1], 5.6 * S, aa)), 0.18, { color: 'accent' }); }
    }
  }

  if (lod > 1 && !inter) {                                           // folio line
    P.text(`${doc.label} · p. ${pi + 1} of ${pages.length}`, W / 2, H - 4 - (border ? 0 : 0), { size: 5.4, font: 'sc', ls: 0.6, color: 0.55 });
  }
  return P.end();
}

export const meta = {
  id: 'vine', n: 'IV', title: 'Vines', kicker: 'Growth that knows where the words are',
  blurb: 'A real page is set and its lines are stamped into a mask the vine may not enter. Attractors fill the margin and gather wherever she annotated the page or called an agent; the vine grows toward them by space colonisation, thickens by the pipe model, and flowers exactly there. The text field stays clear: the ornament lives in the margin and, for the interlinear hand, in the gaps between lines.',
  legend: [
    ['the page', 'the page of the text that carries most of her annotations (or any page you choose)'],
    ['where it grows', 'only outside the text; attractors weighted toward her marks'],
    ['stem thickness', 'how many tips each stretch of stem feeds (pipe model)'],
    ['open bloom', 'a highlight (left margin)'],
    ['bud', 'a marginal note (right margin)'],
    ['tight tendril', 'a question'],
    ['red thorns', 'an objection; the objected span is underlined in red'],
    ['berries', 'a cross-reference'],
    ['red seed head', 'an agent summoned at that line — ring Claude, square Codex, triangle Antigravity'],
    ['style', 'leaf (from the foot), flame (tongues that rise), root (hangs from the head; hairs, no leaves)'],
    ['layout', 'page margins · border round a title block · interlinear, threading between the lines'],
  ],
  box: [300, 420],
  styles: ['leaf', 'flame', 'root'],
  controls: [
    { key: 'layout', label: 'layout', type: 'select', options: ['page', 'border', 'interlinear'], value: 'page' },
    { key: 'density', label: 'density', min: 0.3, max: 2, step: 0.05, value: 1 },
  ],
  items: A => A.texts.map(t => ({ id: t.id, label: t.short || t.title })).concat([{ id: 'ms-unlit/07', label: 'The White on the Sheet (her ch. 7)' }, { id: 'ms-datum/03', label: 'Levels (Datum ch. 3)' }, { id: 'ms-doubtful/01', label: 'Existence Doubtful (essay)' }]),
  data: (A, id) => docOf(A, id),
  icon: () => ({ item: 't-moby-dick-42', options: { style: 'leaf' } }),
  plate: A => {
    const lab = id => { const t = A.get(id); return t.short || t.title; };
    return { cols: 5, capH: 22, gap: 10, cells: [
      { item: 't-moby-dick-42', caption: lab('t-moby-dick-42') + ' · leaf' },
      { item: 't-urn-burial-5', caption: lab('t-urn-burial-5') + ' · leaf' },
      { item: 't-phaedrus-274', options: { style: 'flame' }, caption: lab('t-phaedrus-274') + ' · flame' },
      { item: 't-confessions-10', options: { style: 'root' }, caption: lab('t-confessions-10') + ' · root' },
      { item: 'ms-unlit/07', options: { layout: 'border' }, caption: 'The White on the Sheet · border' },
      { item: 't-inferno-1', caption: lab('t-inferno-1') + ' · leaf' },
      { item: 't-circles', options: { style: 'flame' }, caption: lab('t-circles') + ' · flame' },
      { item: 't-moby-dick-42', options: { layout: 'interlinear' }, caption: lab('t-moby-dick-42') + ' · interlinear' },
      { item: 't-urn-burial-5', options: { style: 'root', layout: 'border' }, caption: lab('t-urn-burial-5') + ' · root border' },
      { item: 'ms-datum/03', options: { style: 'leaf' }, caption: 'Levels (Datum) · leaf' },
    ] };
  },
};
