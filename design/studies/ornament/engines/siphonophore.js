// siphonophore.js — a manuscript as a colony: differentiated zooids on a common stem.
// draw(target, colony | manuscript, options)   options.orient: 'v' (default) | 'h'
import { pen, opts, rng, hash, TAU, lerp, clamp, map, dCircle, dEllipse, dLine, dCurve, dSwell, taper, spiral, spline, polar } from '../lib/core.js';

export function colonyOf(A, ms) {
  if (ms.zooids) return ms;
  const today = new Date(A.meta.today).getTime();
  return {
    id: ms.id, title: ms.title, words: ms.words,
    parts: ms.parts && ms.parts.length ? ms.parts.map(p => ({ n: p.n, status: p.status })) : [{ n: 1, status: 'drafted' }],
    zooids: ms.chapters.map(c => ({
      n: c.n, title: c.title, words: c.words, status: c.status, part: c.part || 1, motifs: (c.motifs || []).length,
      rest: clamp((today - new Date(c.lastEdited || A.meta.today).getTime()) / 864e5 / 900),
      buds: A.summons.filter(s => s.anchor.ref === c.id || s.anchor.ref.startsWith(c.id + ':')).map(s => s.agent),
      eggs: A.discoveries.filter(d => d.nodes.some(nd => nd.ref === c.id)).length,
    })),
  };
}

const W = 520, H = 900;

export function draw(target, data, options) {
  const o = opts(options, { style: 'engraved', orient: 'v' });
  const col = data.zooids ? data : colonyOf(globalThis.ALEXANDRIA, data);
  const horiz = o.orient === 'h';
  const P = pen(target, { ...o, width: horiz ? H : W, height: horiz ? W : H });
  const r = rng(hash(col.id) + (o.seed | 0));
  const lod = P.lod, hair = 0.3, mid = 0.55, heavy = 0.85;
  const body = () => {
    const cx = W / 2, top = 92;
    const L = map(col.words, 25000, 80000, 540, 730);
    const ph = r.f(0, TAU), amp = r.f(24, 40), fq = r.f(1.1, 1.7);
    const stemAt = t => [cx + amp * Math.sin(t * Math.PI * fq + ph) * Math.sin(t * Math.PI * 0.9 + 0.2), top + t * L];
    const stem = []; for (let i = 0; i <= 60; i++) stem.push(stemAt(i / 60));
    const nect = Math.min(0.26, col.parts.length * 0.082);                       // share of the stem given to swimming bells

    // tentacles first (they hang behind everything)
    const n = col.zooids.length, tent = [], coils = [], spots = [];
    const place = i => stemAt(nect + (1 - nect) * (i + 0.6) / (n + 0.4));
    col.zooids.forEach((z, i) => {
      if (z.status === 'unwritten' || z.status === 'stalled' || lod < 1) return;
      const side = i % 2 ? 1 : -1, p = place(i), sz = Math.sqrt(z.words / 5000);
      const full = z.status === 'revised';
      const len = (full ? 230 : 120) * sz * lerp(1.25, 0.7, z.rest) * (lod < 2 ? 0.8 : 1);
      const pts = []; let x = p[0] + side * 30 * sz, y = p[1] + 36 * sz, a = Math.PI / 2 - side * 1.15, wph = r.f(0, TAU);
      const steps = Math.max(8, Math.round(len / 5));
      for (let k = 0; k <= steps; k++) {
        pts.push([x, y]); const t = k / steps;
        a = Math.PI / 2 - side * 1.15 * Math.exp(-t * 2.1) + 0.42 * Math.sin(t * 9 + wph) * (0.4 + t);
        x += Math.cos(a) * len / steps; y += Math.sin(a) * len / steps;
      }
      tent.push(dCurve(pts));
      if (lod > 1) for (let k = 1; k <= z.motifs; k++) {                          // tentilla: one per motif the chapter carries
        const t = (k - 0.3) / (z.motifs + 0.4), q = pts[Math.round(t * steps)], sd = (k % 2 ? 1 : -1), l = 10 + 7 * (1 - t);
        const e = [q[0] + sd * l * 0.9, q[1] + l * 0.75];
        tent.push(dCurve([q, [q[0] + sd * l * 0.5, q[1] + l * 0.15], e]));
        if (full) coils.push(dCurve(spiral(e[0], e[1] + 2.2, 2.3, 0.2, -Math.PI / 2, 1.75 * sd, 16))); else spots.push(e);
      }
    });
    P.stroke(tent.join(''), hair, { o: 0.85 }); P.stroke(coils.join(''), hair); P.dots(spots, 1.1);
    P.flush();

    // the stem: a tube
    P.stroke(dCurve(stem), 3.4); P.stroke(dCurve(stem), 2.3, { color: 'paper' }); P.stroke(dCurve(stem), hair, { o: 0.5, dash: '1.2 2.4' });
    P.flush();

    // pneumatophore
    const f = stemAt(0), fr = 17, fh = 34, fy = f[1] - fh * 0.82;
    P.fill(dEllipse(f[0], fy, fr, fh, 0), { color: 'paper' }); if (o.style !== 'line') P.fill(dEllipse(f[0], fy, fr, fh, 0), { o: 0.06 });
    P.stroke(dEllipse(f[0], fy, fr, fh, 0), heavy);
    if (lod > 0) {
      P.stroke(dEllipse(f[0], fy + 2, fr * 0.62, fh * 0.74, 0), hair);
      const hs = []; for (let k = 0; k < 13; k++) { const t = k / 12, yy = fy - fh * 0.75 + t * fh * 1.5, hw = fr * Math.sqrt(Math.max(0, 1 - Math.pow((yy - fy) / fh, 2))); hs.push(`M${f[0] + hw * 0.35} ${yy}Q${f[0] + hw * 0.8} ${yy + 1.4} ${f[0] + hw * 0.96} ${yy - 0.6}`); }
      P.stroke(hs.join(''), hair);
      P.fill(dCircle(f[0], fy - fh + 2.4, 1.5));
    }

    // nectophores: a pair of swimming bells per part
    col.parts.forEach((pt, i) => {
      const t = nect * (i + 0.55) / col.parts.length, p = stemAt(t), sz = 25 - i * 1.5;
      for (const side of [-1, 1]) {
        const c = [p[0] + side * (sz * 0.92), p[1] + (side > 0 ? 5 : 0)];
        const bell = [[p[0] + side * 1.5, c[1] - sz * 0.55], [c[0] - side * sz * 0.1, c[1] - sz * 0.95], [c[0] + side * sz * 0.8, c[1] - sz * 0.55], [c[0] + side * sz * 0.95, c[1] + sz * 0.3], [c[0] + side * sz * 0.5, c[1] + sz * 0.9], [c[0] - side * sz * 0.2, c[1] + sz * 0.72], [p[0] + side * 1.5, c[1] + sz * 0.3]];
        const ghost = pt.status === 'unwritten' || pt.status === 'stalled';
        P.fill(dCurve(bell, true), { color: 'paper' });
        if (ghost) { P.stroke(dCurve(bell, true), 0.6, pt.status === 'stalled' ? { color: 'accent', dash: '2 1.6' } : { dash: '0.2 1.8' }); continue; }
        if (o.style !== 'line') P.fill(dCurve(bell, true), { o: 0.05 });
        P.stroke(dCurve(bell, true), mid);
        if (lod > 0) {
          const inner = bell.map(q => [lerp(q[0], c[0], 0.3), lerp(q[1], c[1], 0.3)]);
          P.stroke(dCurve(inner.slice(1, 6)), hair);
          if (lod > 1) for (let k = 0; k < 4; k++) { const a = bell[1 + k], b2 = inner[1 + k]; P.stroke(dLine(a[0], a[1], b2[0], b2[1]), hair, { o: 0.7 }); }
          if (pt.status === 'revised' && lod > 1) { const hh = []; for (let k = 0; k < 7; k++) { const u = k / 6; hh.push(dLine(c[0] + side * sz * (0.55 + 0.3 * Math.sin(u * 3)), c[1] - sz * 0.4 + u * sz * 1.0, c[0] + side * sz * (0.8 + 0.1 * Math.sin(u * 3)), c[1] - sz * 0.46 + u * sz * 1.0)); } P.stroke(hh.join(''), hair); }
        }
      }
      if (lod > 1) P.text(['I', 'II', 'III', 'IV', 'V', 'VI'][i] || i + 1, p[0] + 62, p[1] + 3, { size: 10, font: 'fell', italic: true, o: 0.75, anchor: 'start' });
    });
    P.flush();

    // cormidia: one per chapter
    let lastPart = col.zooids.length ? col.zooids[0].part : 1;
    col.zooids.forEach((z, i) => {
      const side = i % 2 ? 1 : -1, p = place(i), sz = Math.max(0.42, Math.sqrt(z.words / 5000));
      if (z.part !== lastPart && lod > 0) {                                           // a node between parts
        const q = stemAt(nect + (1 - nect) * (i + 0.1) / (n + 0.4));
        P.fill(dEllipse(q[0], q[1], 5.2, 2.2, 0), { color: 'paper' }); P.stroke(dEllipse(q[0], q[1], 5.2, 2.2, 0), mid); P.stroke(dLine(q[0] - 16, q[1], q[0] - 8, q[1]) + dLine(q[0] + 8, q[1], q[0] + 16, q[1]), hair);
        lastPart = z.part;
      }
      if (z.status === 'unwritten') {                                                 // a bud promised, not grown
        P.stroke(dEllipse(p[0] + side * 9, p[1] + 4, 6, 4, side * 0.5), 0.6, { dash: '0.2 1.8' });
        if (lod > 1) P.text(z.n, p[0] + side * 22, p[1] + 7, { size: 8, font: 'fell', italic: true, o: 0.6 });
        return;
      }
      if (z.status === 'stalled') {                                                   // contracted, tentacle coiled tight
        const c = [p[0] + side * 16, p[1] + 5], rr = 5 + 6 * sz;
        P.stroke(dLine(p[0] + side * 1.6, p[1], c[0] - side * rr * 0.7, c[1]), mid);
        P.stroke(dCurve(spiral(c[0], c[1], rr, 0.6, side > 0 ? Math.PI : 0, 2.6 * side, 44)), 0.75, { color: 'accent' });
        if (lod > 1) P.text(z.n, c[0] + side * (rr + 8), c[1] + 2.5, { size: 8, font: 'fell', italic: true, color: 'accent' });
        return;
      }
      const full = z.status === 'revised';
      // bract: a shield over the zooid
      const bs = 21 * sz + 8, B = (dx, dy) => [p[0] + side * dx * bs, p[1] + dy * bs];
      const bract = [B(0.1, 0), B(0.75, -0.42), B(1.5, -0.1), B(1.62, 0.5), B(1.0, 0.6), B(0.45, 0.32)];
      P.fill(dCurve(bract, true), { color: 'paper' }); if (full && o.style !== 'line') P.fill(dCurve(bract, true), { o: 0.05 });
      P.stroke(dCurve(bract, true), full ? mid : hair);
      if (full && lod > 1) { P.stroke(dCurve([B(0.1, 0), B(0.8, -0.1), B(1.5, 0.2)]) + dCurve([B(0.3, 0.05), B(0.8, 0.22), B(1.2, 0.5)]) + dCurve([B(0.3, -0.05), B(0.7, -0.25), B(1.15, -0.2)]), hair, { o: 0.8 }); }
      // gastrozooid: a flask hanging under the bract
      const gl = 44 * sz, gw = 13 * sz + 2, g0 = [p[0] + side * 3, p[1] + 2], ga = Math.PI / 2 - side * 0.62;
      const axis = []; for (let k = 0; k <= 10; k++) { const t = k / 10; axis.push([g0[0] + Math.cos(ga + side * t * 0.35) * gl * t, g0[1] + Math.sin(ga + side * t * 0.35) * gl * t]); }
      const prof = t => gw * (t < 0.82 ? 0.22 + 0.78 * Math.pow(Math.sin(Math.PI * Math.pow(t / 0.82, 0.75)), 0.8) : 0.22 + 0.5 * (t - 0.82) / 0.18);
      const flask = dSwell(axis, prof);
      P.flush(); P.fill(flask, { color: 'paper' }); if (o.style !== 'line') P.fill(flask, { o: full ? 0.1 : 0.03 });
      P.stroke(flask, full ? heavy : mid);
      if (full && lod > 1) {                                                          // stipple on the shadow side
        const st = []; for (let k = 0; k < 44 * sz; k++) { const t = r.f(0.12, 0.8), q = axis[Math.round(t * 10)], w = prof(t) / 2 * r.f(0.2, 0.86); st.push([q[0] + side * Math.sin(ga) * w * (r.bool(0.8) ? 1 : -1) * 1, q[1] - side * Math.cos(ga) * w]); }
        P.dots(st, 0.75);
        P.stroke(dCurve(axis.slice(1, 8)), hair, { o: 0.6 });
      }
      // what the agents left: a bud per summons, on the far side of the stem
      z.buds.forEach((ag, k) => {
        const c = [p[0] - side * (10 + k * 9), p[1] - 3 + k * 2]; P.stroke(dLine(p[0] - side * 1.6, p[1], c[0] + side * 3.4, c[1]), hair); P.flush();
        if (ag === 'claude') { P.fill(dCircle(c[0], c[1], 3.4), { color: 'paper' }); P.stroke(dCircle(c[0], c[1], 3.4), mid); P.fill(dCircle(c[0], c[1], 1.1)); }
        else if (ag === 'codex') { P.fill(`M${c[0] - 3.1} ${c[1] - 3.1}h6.2v6.2h-6.2Z`); P.stroke(dLine(c[0] - 1.6, c[1], c[0] + 1.6, c[1]), 0.6, { color: 'paper' }); }
        else P.stroke(`M${c[0]} ${c[1] - 4}L${c[0] + 3.6} ${c[1] + 2.6}L${c[0] - 3.6} ${c[1] + 2.6}Z` + dLine(c[0], c[1] - 4, c[0], c[1] + 2.6), mid);
      });
      if (z.eggs && lod > 1) { const eg = []; for (let k = 0; k < z.eggs; k++) eg.push([p[0] - side * (4 + (k % 2) * 3), p[1] + 6 + k * 3.2]); P.dots(eg, 2.3); P.dots(eg, 1.1, { color: 'paper' }); }
      if (lod > 1) P.text(z.n, B(1.75, 0.1)[0] + side * 4, B(1.75, 0.1)[1], { size: 8, font: 'fell', italic: true, o: 0.75 });
    });
  };
  if (horiz) P.group({ x: 0, y: W, rot: -Math.PI / 2 }, body); else body();
  return P.end();
}

export const meta = {
  id: 'siphonophore', n: 'II', title: 'Siphonophora', kicker: 'A manuscript as a colony',
  blurb: 'The three manuscripts drawn as colonial organisms: one stem, one zooid for every chapter in order, each differentiated by the state the chapter is in. A stalled chapter is a contracted polyp with its tentacle wound tight; an agent that was called to a chapter has budded there and stayed.',
  legend: [
    ['length of stem', 'words in the manuscript'],
    ['swimming bells', 'one pair for each part; dotted if the part is stalled or unwritten'],
    ['zooid', 'one chapter, in order, alternating sides; size ← words (square root)'],
    ['form', 'revised: bract with veins, stippled flask, long tentacle · drafted: outline only · stalled: a coil in red · unwritten: a dotted bud'],
    ['tentilla', 'motifs the chapter carries; coiled when revised'],
    ['reach of tentacle', 'how lately it was edited (long = this year)'],
    ['buds on the far side', 'an agent summoned there — ring: Claude · block: Codex · triangle: Antigravity'],
    ['beads', 'discoveries that touch the chapter'],
    ['ring on the stem', 'a boundary between parts'],
  ],
  box: [W, H],
  fullBox: o => (o.orient === 'h' ? [H, W] : [W, H]),
  styles: ['engraved', 'line'],
  controls: [{ key: 'orient', label: 'lie', type: 'select', options: [{ id: 'v', label: 'hanging' }, { id: 'h', label: 'along a margin' }], value: 'v' }],
  items: A => A.manuscripts.map(m => ({ id: m.id, label: m.title })),
  data: (A, id) => colonyOf(A, A.get(id) || A.manuscripts[0]),
  plate: A => ({ cols: 3, capH: 30, cells: A.manuscripts.map(m => ({ item: m.id, caption: `${m.title} — ${m.chapters.length} chapters, ${m.words.toLocaleString('en-GB')} words` })) }),
  icon: A => ({ item: 'ms-doubtful' }),
};
