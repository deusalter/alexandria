/* Legenda — fields.js : Corpus campi. At a distance every field of the folding plate is a body.
 *
 * The rule is the library's (bodies.js): every countable part of a body is a count of something
 * true about the field, and each kind of part means exactly one thing.
 *   size            how many things the field holds (the same area as its records take near)
 *   flesh           the shelf of her library that most of its books stand on (the library's colours)
 *   the kind        what it holds most of, beyond the passages every field is full of:
 *                   a bell for notes, a pod for memories, a wheel for works, segments for scenes,
 *                   a root for agents' inferences; Whiteness, the largest, is the leviathan
 *   growth lines    one for each year it has records
 *   cells           passages, one for ten (graphite: the books')
 *   organs          works, one each (ink: the books')
 *   scales          her notes, one for five (blue: hers)
 *   eggs            her memory entries, one for five (blue)
 *   vertebrae       her novel's scenes, one for two (blue)
 *   fins, arms      her figures (motifs), one each, in the flesh
 *   tendrils        agents' inferences, one for three, dotted, in the agent's colour
 *   buds            grafts, one each, in the colour of the agent who made it
 *   solid / hollow  the archive's own, or grown in its idiom (the rule of the plate)
 * Authors and characters are not drawn at this distance; the card counts them.
 */
(function () {
  'use strict';
  const LG = window.LG, P = LG.Pencil, S = LG.Spec;
  const cl = LG.clamp, TAU = Math.PI * 2;
  const AG = ['claude', 'codex', 'antigravity'];
  const KIND = {
    bell: ['Medusa', 'a bell that trails what she wrote'],
    pod: ['Capsula', 'a pod that keeps what she remembers'],
    flabellum: ['Flabellum', 'a fan grown from what it quotes'],
    crinus: ['Crinus', 'a lily on a stalk, all arms'],
    rota: ['Rota', 'an apparatus of wheels and spines'],
    isopus: ['Isopus', 'a body in segments, like chapters'],
    radix: ['Radix', 'a root that feeds where it was not planted'],
    whale: ['Leviathan', 'the white one, that nobody has seen'],
  };
  const PLAN_OF = { note: 'bell', memory: 'pod', work: 'rota', scene: 'isopus', inferred: 'radix', passage: 'flabellum', motif: 'crinus' };
  const MOST = { note: 'notes', memory: 'memories', work: 'works', scene: 'scenes', inferred: 'inferences', passage: 'passages', motif: 'figures' };
  const EPI = {
    'Whiteness': 'albus', 'Salt': 'salina', 'Existence doubtful': 'dubia', 'The art of memory': 'mnemonica', 'The blank on the map': 'incognita',
    'Archive, ledger, log': 'tabularia', 'Lighthouses': 'pharia', 'Names and naming': 'nominalis', 'Datum': 'datalis', 'Forgetting': 'oblita',
    'Sounding': 'plumbea', 'Shipwreck': 'naufraga', 'The footnote': 'subscripta', 'Surveying': 'geodaetica', 'Tides': 'aestuaria', 'Islands': 'insularis',
    'Fathers': 'paterna', 'Mothers': 'materna', 'Fog and white-out': 'nebulosa', 'Theuth’s gift': 'theuthiana', 'Preservation': 'conservata',
    'Ruin and dust': 'pulverea', 'Circle and horizon': 'horizontalis', 'Snow and ice': 'nivalis', 'Signal': 'signifera', 'Palimpsest': 'palimpsesta', 'Losing the way': 'errans', 'Shore': 'litoralis', 'The dark wood': 'silvestris', 'Threshold': 'liminaris',
  };
  const NUM = ['no', 'one', 'two', 'three', 'four', 'five', 'six', 'seven', 'eight', 'nine', 'ten', 'eleven', 'twelve'];
  const say = (n) => (n <= 12 ? NUM[n] : String(n));

  /* ---------------------------------------------------------------- what each field holds */
  function stats(g) {
    if (g._fs) return g._fs;
    const zero = () => [0, 0];
    const fs = g.clusters.map((c) => ({ c, n: 0, real: 0, t: {}, ag: { claude: zero(), codex: zero(), antigravity: zero() }, graft: { claude: zero(), codex: zero(), antigravity: zero() }, inf: zero(), y0: 9999, y1: 0, gen: {} }));
    ['work', 'author', 'passage', 'note', 'memory', 'scene', 'character', 'motif', 'hypothesis', 'discovery'].forEach((t) => fs.forEach((f) => { f.t[t] = zero(); }));
    g.nodes.forEach((n) => {
      const f = fs[n.cluster], r = n.real ? 1 : 0;
      f.n++; f.real += r; f.y0 = Math.min(f.y0, n.year); f.y1 = Math.max(f.y1, n.year);
      if (AG.includes(n.provenance)) {
        if (n.type === 'discovery') { f.graft[n.provenance][0]++; f.graft[n.provenance][1] += r; }
        else { f.ag[n.provenance][0]++; f.ag[n.provenance][1] += r; f.inf[0]++; f.inf[1] += r; }
      } else { f.t[n.type][0]++; f.t[n.type][1] += r; }
      if (n.type === 'work' && n.ref && LG.genusOf) { const w = LG.A.get(n.ref); if (w && w.kind) { const ge = LG.genusOf(w); f.gen[ge.id] = (f.gen[ge.id] || 0) + 1; } }
    });
    /* what each field holds more of than the other fields do: its share of each kind of record against the
       share in the whole sheet, measured in how far that is from the usual (so that a kind which is spread
       unevenly everywhere does not win everywhere) */
    const own = (f) => ({ note: f.t.note[0], memory: f.t.memory[0], work: f.t.work[0], scene: f.t.scene[0], inferred: f.inf[0], passage: f.t.passage[0], motif: f.t.motif[0] });
    const N = g.nodes.length, tot = {};
    fs.forEach((f) => { const o = own(f); Object.keys(o).forEach((k) => { tot[k] = (tot[k] || 0) + o[k]; }); });
    const ratio = fs.map((f) => { const o = own(f), r = {}; Object.keys(o).forEach((k) => { r[k] = (o[k] / f.n) / Math.max(1e-6, tot[k] / N); }); return r; });
    const mean = {}, sd = {};
    Object.keys(tot).forEach((k) => { mean[k] = ratio.reduce((s, r) => s + r[k], 0) / fs.length; sd[k] = Math.sqrt(ratio.reduce((s, r) => s + (r[k] - mean[k]) ** 2, 0) / fs.length) || 1; });
    const big = fs.slice().sort((a, b) => b.n - a.n)[0];
    fs.forEach((f, i) => {
      let best = 'note', bv = -1e9;
      Object.keys(tot).forEach((k) => { const v = (ratio[i][k] - mean[k]) / sd[k]; if (v > bv) { bv = v; best = k; } });
      f.most = best; f.plan = f === big ? 'whale' : PLAN_OF[best];
      const gk = Object.keys(f.gen).sort((a, b) => f.gen[b] - f.gen[a])[0];
      f.genus = gk ? (LG.GENERA || []).find((x) => x.id === gk) : null;
      f.latin = KIND[f.plan][0] + ' ' + (EPI[f.c.name] || 'ignota');
      f.gloss = KIND[f.plan][1];
      f.u = units(f);
    });
    fs.slice().sort((a, b) => b.n - a.n).forEach((f, i) => { f.fig = i + 1; });
    return (g._fs = fs);
  }

  /* counts become parts: [all, the archive's own] */
  function units(f) {
    const per = (pair, k, cap) => { const all = Math.min(cap || 99, Math.ceil(pair[0] / k)); const solid = pair[1] ? Math.max(1, Math.min(all, Math.round(all * pair[1] / Math.max(1, pair[0])))) : 0; return [all, solid]; };
    return {
      cells: per(f.t.passage, 10, 60), organs: per(f.t.work, 1, 28), scales: per(f.t.note, 5, 60), eggs: per(f.t.memory, 5, 30),
      verts: per(f.t.scene, 2, 40), arms: per(f.t.motif, 1, 10), years: Math.max(1, 2026 - f.y0 + 1),
      tend: AG.map((a) => [a, per(f.ag[a], 3, 30)]), buds: AG.map((a) => [a, per(f.graft[a], 1, 24)]),
    };
  }

  /* ---------------------------------------------------------------- geometry */
  function inside(poly, x, y) {
    let c = false;
    for (let i = 0, j = poly.length - 1; i < poly.length; j = i++) { const a = poly[i], b = poly[j]; if ((a[1] > y) !== (b[1] > y) && x < ((b[0] - a[0]) * (y - a[1])) / (b[1] - a[1]) + a[0]) c = !c; }
    return c;
  }
  // how far the flesh reaches from the centre, in 72 directions (where a duct meets the body)
  function rimOf(poly) {
    const o = [];
    for (let k = 0; k < 72; k++) {
      const a = (k / 72) * TAU, dx = Math.cos(a), dy = Math.sin(a); let best = 0;
      for (let i = 0, j = poly.length - 1; i < poly.length; j = i++) {
        const p = poly[j], q = poly[i], ex = q[0] - p[0], ey = q[1] - p[1], det = ex * dy - dx * ey;
        if (Math.abs(det) < 1e-9) continue;
        const t = (ex * p[1] - p[0] * ey) / det, u = (dx * p[1] - dy * p[0]) / det;
        if (t > 0 && u >= 0 && u <= 1) best = Math.max(best, t);
      }
      o.push(best || 0.4);
    }
    return o;
  }
  function boxOf(pts) { let x0 = 1e9, y0 = 1e9, x1 = -1e9, y1 = -1e9; pts.forEach((p) => { x0 = Math.min(x0, p[0]); x1 = Math.max(x1, p[0]); y0 = Math.min(y0, p[1]); y1 = Math.max(y1, p[1]); }); return [x0, y0, x1, y1]; }
  function polyLen(pts) { let L = 0; for (let i = 1; i < pts.length; i++) L += Math.hypot(pts[i][0] - pts[i - 1][0], pts[i][1] - pts[i - 1][1]); return L; }

  /* ---------------------------------------------------------------- the organs every body shares */
  function organs(K, C, col) {
    const placed = [];
    const H = {
      placed,
      flesh(pts, o) {
        o = o || {};
        const gc = o.gc || [0, 0], gr = o.gr || 0.7;
        const fills = o.white
          ? [K.F(C.lilac, { a: 0.5, al: 0.7, curve: 0.2, g: { cx: gc[0], cy: gc[1] + gr * 0.12, r0: gr * 0.62, r1: gr * 0.95, a0: 0, a1: 1 } }), K.F(C.cerulean, { a: -0.7, al: 0.45, g: { cx: gc[0], cy: gc[1] + gr * 0.3, r0: gr * 0.72, r1: gr * 1.0, a0: 0, a1: 1 } })]
          : [K.F(col, { a: o.a == null ? 0.75 : o.a, al: 0.92, curve: 0.16 }), K.F(col, { a: (o.a == null ? 0.75 : o.a) + 1.45, al: 0.6, g: { cx: gc[0], cy: gc[1], r0: gr * 0.35, r1: gr, a0: 0, a1: 1 } })];
        return K.p(pts, { smooth: o.smooth !== false, fills, line: { w: 1.5 } });
      },
      /* a fin, arm or plate in the flesh: one of her figures */
      blade(pts, o) { o = o || {}; return K.p(pts, { smooth: o.smooth !== false, fills: o.white ? [K.F(C.lilac, { a: 1.1, al: 0.3 })] : [K.F(col, { a: o.a == null ? 1.2 : o.a, al: 0.95 })], line: { w: 1.0 } }); },
      growth(pts, c, n, f0, f1) {
        f0 = f0 == null ? 0.2 : f0; f1 = f1 == null ? 0.93 : f1;
        for (let k = 0; k < n; k++) { const f = f0 + ((f1 - f0) * (k + 1)) / (n + 1); const q = pts.map((p) => [c[0] + (p[0] - c[0]) * f, c[1] + (p[1] - c[1]) * f]); q.push(q[0]); K.l(q, { w: 0.42, alpha: 0.42 }); }
      },
      cell(x, y, r, solid) { K.e(x, y, r, r * 0.8, { rot: K.r() * 3, n: 10, fills: solid ? [K.F(C.graphite, { a: 0.785, al: 0.95, gap: 0.9, wm: 0.8 })] : null, line: { w: solid ? 0.55 : 0.5, alpha: solid ? 0.95 : 0.6 } }); },
      organ(x, y, r, solid) {
        K.e(x, y, r, r * 0.74, { rot: K.r() * 3, n: 14, fills: solid ? [K.F(C.ink, { a: -0.7, al: 0.82, gap: 1.0, wm: 0.85 })] : null, line: { w: 0.85, alpha: solid ? 1 : 0.7 } });
        K.e(x + r * 0.12, y + r * 0.08, r * 0.34, r * 0.28, { n: 10, fills: solid ? [K.F(C.ink, { a: 0.8, al: 1, gap: 0.7 })] : null, line: { w: 0.5, alpha: solid ? 1 : 0.6 } });
      },
      egg(x, y, r, solid) { K.e(x, y, r * 0.82, r, { rot: K.r() * 3, n: 12, fills: solid ? [K.F(C.blue, { a: 0.3, al: 0.95, gap: 0.9 })] : null, line: { w: 0.7, color: C.blue, alpha: solid ? 1 : 0.7 } }); K.dot(x, y, r * 0.25, solid ? C.paper || '#fff' : C.blue, solid ? 0.9 : 0.7); },
      scale(p, nrm, sz, solid) {
        const t = [-nrm[1], nrm[0]], b1 = [p[0] - t[0] * sz, p[1] - t[1] * sz], b2 = [p[0] + t[0] * sz, p[1] + t[1] * sz], tip = [p[0] + nrm[0] * sz * 1.5, p[1] + nrm[1] * sz * 1.5];
        K.p([b1, [p[0] + nrm[0] * sz * 0.9 - t[0] * sz * 0.7, p[1] + nrm[1] * sz * 0.9 - t[1] * sz * 0.7], tip, [p[0] + nrm[0] * sz * 0.9 + t[0] * sz * 0.7, p[1] + nrm[1] * sz * 0.9 + t[1] * sz * 0.7], b2], { fills: solid ? [K.F(C.blue, { a: Math.atan2(nrm[1], nrm[0]), al: 0.95, gap: 0.9 })] : null, line: { w: 0.6, color: C.blue, alpha: solid ? 1 : 0.7 } });
      },
      vert(p, nrm, half, solid) {
        const a = [p[0] - nrm[0] * half, p[1] - nrm[1] * half], b = [p[0] + nrm[0] * half, p[1] + nrm[1] * half];
        K.l([a, b], { w: solid ? 1.5 : 1.1, color: C.blue, alpha: solid ? 1 : 0.6, dash: solid ? null : [2, 1.6], smooth: false });
      },
      tendril(base, ang, len, color, solid, curl) {
        const pts = []; let x = base[0], y = base[1], a = ang; const n = 12;
        for (let i = 0; i <= n; i++) { pts.push([x, y]); a += curl * (0.03 + i * 0.022); x += (Math.cos(a) * len) / n; y += (Math.sin(a) * len) / n; }
        K.l(pts, { w: 1.15, color, alpha: solid ? 1 : 0.5, dash: [0.1, 2.4], passes: 1 });
        return pts[n];
      },
      bud(p, r, color, solid) { K.e(p[0], p[1], r, r, { n: 10, fills: solid ? [K.F(color, { a: 0.4, al: 1, gap: 0.8 })] : null, line: { w: 0.7, color, alpha: solid ? 1 : 0.7 } }); K.l([[p[0] - r * 1.6, p[1]], [p[0] + r * 1.6, p[1]]], { w: 0.5, color: C.ink, smooth: false }); K.l([[p[0], p[1] - r * 1.6], [p[0], p[1] + r * 1.6]], { w: 0.5, color: C.ink, smooth: false }); },
      /* scatter round parts inside the flesh without touching: works, then memories, then passages */
      fill(poly, jobs) {
        const box = boxOf(poly);
        for (const job of jobs) {
          const [all, solid] = job.n; if (!all) continue;
          let got = null;
          for (let attempt = 0; attempt < 7 && !got; attempt++) {
            const r = job.r * (1 - attempt * 0.11), mine = [];
            for (let i = 0; i < all; i++) {
              let ok = null;
              for (let tries = 0; tries < 500 && !ok; tries++) {
                const x = box[0] + K.r() * (box[2] - box[0]), y = box[1] + K.r() * (box[3] - box[1]);
                if (job.zone && !job.zone(x, y)) continue;
                const m = r * 1.15;
                if (!inside(poly, x, y) || !inside(poly, x + m, y) || !inside(poly, x - m, y) || !inside(poly, x, y + m) || !inside(poly, x, y - m)) continue;
                let clash = false;
                for (const q of placed) if ((q[0] - x) ** 2 + (q[1] - y) ** 2 < (q[2] + r + 0.008) ** 2) { clash = true; break; }
                if (!clash) for (const q of mine) if ((q[0] - x) ** 2 + (q[1] - y) ** 2 < (q[2] + r + 0.008) ** 2) { clash = true; break; }
                if (!clash) ok = [x, y, r];
              }
              if (!ok) { if (attempt < 6) break; ok = [box[0] + K.r() * (box[2] - box[0]) * 0.6 + (box[2] - box[0]) * 0.2, (box[1] + box[3]) / 2, r]; }
              mine.push(ok);
            }
            if (mine.length === all) got = mine;
          }
          got.forEach((q) => placed.push(q));
          got.forEach((q, i) => H[job.kind](q[0], q[1], q[2], i < solid));
        }
      },
      /* parts set along an edge, in rows if they will not fit in one */
      row(rim, n, sz, fn, centre) {
        const [all, solid] = n; if (!all) return;
        const L = polyLen(rim), per = Math.max(1, Math.floor(L / (sz * 1.9))), rows = Math.ceil(all / per);
        let k = 0;
        for (let rw = 0; rw < rows; rw++) {
          const m = Math.min(per, all - k);
          for (let i = 0; i < m; i++, k++) {
            const a = S.along(rim, (i + 0.5 + (rw % 2) * 0.5) / (m + (rw % 2) * 0.5));
            let nrm = a.n; const c = centre || [0, 0];
            if ((a.p[0] - c[0]) * nrm[0] + (a.p[1] - c[1]) * nrm[1] < 0) nrm = [-nrm[0], -nrm[1]];
            fn([a.p[0] - nrm[0] * rw * sz * 1.5, a.p[1] - nrm[1] * rw * sz * 1.5], nrm, k < solid);
          }
        }
      },
      /* the agents' tendrils, by agent, and the grafts at their tips */
      tendrils(u, bases, C2, o) {
        o = o || {};
        const list = [];
        u.tend.forEach(([ag, n]) => { for (let i = 0; i < n[0]; i++) list.push([ag, i < n[1]]); });
        const tips = [];
        list.forEach((t, i) => { const b = bases(i, list.length); tips.push(H.tendril(b.p, b.a, b.len, C2[t[0]], t[1], b.curl)); });
        const buds = []; u.buds.forEach(([ag, n]) => { for (let i = 0; i < n[0]; i++) buds.push([ag, i < n[1]]); });
        return { tips, buds };
      },
      budsAt(buds, tips, extra, r, C2) {
        buds.forEach((b, i) => { const p = i < tips.length ? tips[Math.floor(((i + 0.5) / buds.length) * tips.length)] : extra(i - tips.length, buds.length - tips.length); H.bud(p, r, C2[b[0]], b[1]); });
      },
    };
    return H;
  }

  /* ---------------------------------------------------------------- the plans (unit space, y up, within a radius of about 1) */
  const plan = {};
  const ring = (cx, cy, rx, ry, n, wob, ph) => { const o = []; for (let i = 0; i < n; i++) { const a = (i / n) * TAU, k = 1 + (wob || 0) * Math.sin(a * 3 + (ph || 0)); o.push([cx + Math.cos(a) * rx * k, cy + Math.sin(a) * ry * k]); } return o; };
  const cellR = (n, k) => cl((k || 0.3) / Math.sqrt(n + 6), 0.016, 0.055);

  plan.bell = function (K, f, C, col, H, AGC) {
    const u = f.u, W = 0.64, top = 0.62, base = 0.0;
    const dome = []; for (let i = 0; i <= 30; i++) { const a = (Math.PI * i) / 30; dome.push([W * Math.cos(a), base + (top - base) * Math.pow(Math.sin(a), 0.7)]); }
    const marg = []; for (let i = 1; i < 24; i++) { const x = -W + (2 * W * i) / 24; marg.push([x, base - 0.04 * Math.abs(Math.sin((i * Math.PI) / 2))]); }
    const outline = [...dome, ...marg];
    // oral arms: her figures, hanging
    const nm = u.arms[0];
    for (let i = 0; i < nm; i++) {
      const off = (i - (nm - 1) / 2) * 0.075, L = 0.62 + (i % 3) * 0.08, l = [], r = [];
      for (let k = 0; k <= 14; k++) { const t = k / 14, x = off * (1 + t * 2.2) + Math.sin(t * 5 + i * 1.7) * 0.06 * t, y = base - 0.02 - t * L, w = 0.05 * (1 - t * 0.55) * (1 + 0.25 * Math.sin(t * 19 + i)); l.push([x - w, y]); r.push([x + w, y]); }
      H.blade([...l, ...r.reverse()], { a: 1.5 });
    }
    // tendrils from the margin
    const tt = H.tendrils(u, (i, n) => { const x = -W * 0.92 + (2 * W * 0.92 * (i + 0.5)) / n; return { p: [x, base - 0.03], a: -Math.PI / 2 + x * 0.5, len: 0.42 + ((i * 7) % 5) * 0.07, curl: i % 2 ? 1 : -1 }; }, AGC);
    H.flesh(outline, { gc: [0, base + 0.1], gr: 0.68, a: 0.55 });
    H.growth(dome.concat([[-W, base], [W, base]]).slice(0, 31), [0, base], Math.min(u.years, 18), 0.25, 0.92);
    // the radial canal: her novel's scenes
    const sp = [[0, base + 0.05], [0, top - 0.07]];
    const nv = u.verts[0];
    if (nv) { K.l(sp, { w: 0.6 }); for (let i = 0; i < nv; i++) H.vert([0, base + 0.06 + ((top - 0.14) * (i + 0.5)) / nv], [1, 0], 0.035, i < u.verts[1]); }
    H.placed.push([0, base + 0.3, 0.05]);
    H.fill(outline, [
      { kind: 'organ', n: u.organs, r: cl(0.36 / Math.sqrt(u.organs[0] + 4), 0.04, 0.09), zone: (x, y) => y < base + 0.32 && Math.abs(x) > 0.07 },
      { kind: 'egg', n: u.eggs, r: cellR(u.eggs[0], 0.22), zone: (x) => Math.abs(x) > 0.06 },
      { kind: 'cell', n: u.cells, r: cellR(u.cells[0], 0.24), zone: (x) => Math.abs(x) > 0.05 },
    ]);
    H.row(dome.slice(2, 29), u.scales, 0.032, (p, n, s) => H.scale(p, n, 0.03, s), [0, base]);
    H.budsAt(tt.buds, tt.tips, (i, n) => [-0.3 + (0.6 * (i + 0.5)) / n, top + 0.05], 0.022, AGC);
    return { outline };
  };

  plan.pod = function (K, f, C, col, H, AGC) {
    const u = f.u;
    const outline = []; for (let i = 0; i < 48; i++) { const a = (i / 48) * TAU; outline.push([0.42 * Math.cos(a) * (1 - 0.2 * Math.sin(a)), 0.06 + 0.5 * Math.sin(a)]); }
    // the crown: her figures, as plates round the top
    const nm = u.arms[0];
    for (let i = 0; i < nm; i++) {
      const a = Math.PI * 0.12 + (Math.PI * 0.76 * (i + 0.5)) / nm, c = [Math.cos(a) * 0.2, 0.5 + Math.sin(a) * 0.2];
      H.blade(S.ell(c[0], c[1], 0.2, 0.065, 18, 0, TAU, a), { a: a + 1.3 });
    }
    // the stalk
    const stalk = [[-0.05, -0.4], [-0.03, -0.95], [0.03, -0.95], [0.05, -0.4]];
    H.blade(stalk, { smooth: false, a: 0.2 });
    const tt = H.tendrils(u, (i, n) => { const sd = i % 2 ? 1 : -1, k = Math.floor(i / 2), m = Math.ceil(n / 2); const y = -0.3 + (0.62 * (k + 0.5)) / m; const x = 0.42 * Math.sqrt(Math.max(0, 1 - ((y - 0.06) / 0.5) ** 2)) * (1 - 0.2 * ((y - 0.06) / 0.5)); return { p: [sd * x * 0.97, y], a: sd > 0 ? -0.2 : Math.PI + 0.2, len: 0.32 + (k % 3) * 0.06, curl: sd * (y > 0 ? 1 : -1) }; }, AGC);
    H.flesh(outline, { gc: [0, 0.06], gr: 0.55, a: 1.0 });
    H.growth(outline, [0, 0.06], Math.min(u.years, 18), 0.82, 0.97);
    // a window cut in it: inside, the seeds
    const win = S.ell(0, 0.06, 0.25, 0.33, 40);
    K.p(win, { fills: [K.F(C.yolk, { a: 0.2, al: 0.35 })], line: { w: 0.9 } });
    K.l([[0, -0.27], [0, 0.39]], { w: 0.45, alpha: 0.6 });
    const nv = u.verts[0];
    for (let i = 0; i < nv; i++) H.vert([0, -0.44 - (0.5 * (i + 0.5)) / Math.max(nv, 1)], [1, 0], 0.06, i < u.verts[1]);
    H.fill(outline, [
      { kind: 'egg', n: u.eggs, r: cl(0.24 / Math.sqrt(u.eggs[0] + 3), 0.025, 0.07), zone: (x, y) => inside(win, x, y) },
      { kind: 'organ', n: u.organs, r: cl(0.3 / Math.sqrt(u.organs[0] + 4), 0.035, 0.075), zone: (x, y) => !inside(win, x * 0.9, (y - 0.06) * 0.92 + 0.06) },
      { kind: 'cell', n: u.cells, r: cellR(u.cells[0], 0.2), zone: (x, y) => !inside(win, x * 0.92, (y - 0.06) * 0.94 + 0.06) },
    ]);
    H.row(outline.slice(26, 46), u.scales, 0.028, (p, n, s) => H.scale(p, n, 0.026, s), [0, 0.06]);
    H.budsAt(tt.buds, tt.tips, (i, n) => [0.07 * (i % 2 ? 1 : -1), -0.5 - (0.4 * (i + 0.5)) / n], 0.022, AGC);
    return { outline };
  };

  plan.rota = function (K, f, C, col, H, AGC) {
    const u = f.u, R = 0.5, cy = 0.08, ha = -Math.PI * 0.75;
    const outline = ring(0, cy, R, R, 60, 0);
    // radial spines: her figures
    const nm = u.arms[0], sp = [];
    for (let i = 0; i < nm; i++) {
      const a = ha + (TAU * (i + 1)) / (nm + 1), d = [Math.cos(a), Math.sin(a)], n = [-d[1], d[0]], b = [d[0] * R * 0.95, cy + d[1] * R * 0.95], L = 0.34 + (i % 2) * 0.08;
      H.blade([[b[0] - n[0] * 0.05, b[1] - n[1] * 0.05], [b[0] + d[0] * L, b[1] + d[1] * L], [b[0] + n[0] * 0.05, b[1] + n[1] * 0.05]], { smooth: false, a: a + 1.4 });
      for (let k = 1; k <= 2; k++) { const q = [b[0] + d[0] * L * k * 0.33, b[1] + d[1] * L * k * 0.33]; K.l([q, [q[0] + (n[0] + d[0]) * 0.06, q[1] + (n[1] + d[1]) * 0.06]], { w: 0.6 }); }
      sp.push([b[0] + d[0] * L, b[1] + d[1] * L, a]);
    }
    // the handle: her novel's scenes
    const hd = [Math.cos(ha), Math.sin(ha)], hn = [-hd[1], hd[0]], h0 = [hd[0] * R * 0.9, cy + hd[1] * R * 0.9], h1 = [hd[0] * (R + 0.42), cy + hd[1] * (R + 0.42)];
    H.blade([[h0[0] - hn[0] * 0.045, h0[1] - hn[1] * 0.045], [h1[0] - hn[0] * 0.03, h1[1] - hn[1] * 0.03], [h1[0] + hn[0] * 0.03, h1[1] + hn[1] * 0.03], [h0[0] + hn[0] * 0.045, h0[1] + hn[1] * 0.045]], { smooth: false, a: 0.3 });
    const tt = H.tendrils(u, (i, n) => { const a = ha + 0.35 + ((TAU - 0.7) * (i + 0.5)) / n; return { p: [Math.cos(a) * R, cy + Math.sin(a) * R], a, len: 0.22 + (i % 3) * 0.05, curl: i % 2 ? 1 : -1 }; }, AGC);
    H.flesh(outline, { gc: [0, cy], gr: R, a: 0.4 });
    H.growth(outline, [0, cy], Math.min(u.years, 18), 0.15, 0.6);
    K.l(ring(0, cy, R * 0.64, R * 0.64, 48).concat([[R * 0.64, cy]]), { w: 0.8 });
    const nv = u.verts[0];
    for (let i = 0; i < nv; i++) { const t = 0.15 + (0.8 * (i + 0.5)) / Math.max(1, nv); H.vert([h0[0] + (h1[0] - h0[0]) * t, h0[1] + (h1[1] - h0[1]) * t], hn, 0.045, i < u.verts[1]); }
    H.fill(outline, [
      { kind: 'organ', n: u.organs, r: cl(0.42 / Math.sqrt(u.organs[0] + 8), 0.035, 0.07), zone: (x, y) => { const r = Math.hypot(x, y - cy); return r > R * 0.68; } },
      { kind: 'egg', n: u.eggs, r: cellR(u.eggs[0], 0.18), zone: (x, y) => Math.hypot(x, y - cy) < R * 0.6 },
      { kind: 'cell', n: u.cells, r: cellR(u.cells[0], 0.2), zone: (x, y) => Math.hypot(x, y - cy) < R * 0.6 },
    ]);
    const rim = []; for (let i = 0; i <= 50; i++) { const a = ha + 0.3 + ((TAU - 0.6) * i) / 50; rim.push([Math.cos(a) * R, cy + Math.sin(a) * R]); }
    H.row(rim, u.scales, 0.03, (p, n, s) => H.scale(p, n, 0.028, s), [0, cy]);
    H.budsAt(tt.buds, tt.tips, (i, n) => { const s = sp[i % Math.max(1, sp.length)]; return s ? [s[0], s[1]] : [0, cy]; }, 0.022, AGC);
    return { outline };
  };

  plan.isopus = function (K, f, C, col, H, AGC) {
    const u = f.u, x0 = -0.8, x1 = 0.74;
    const half = (x) => { const t = (x - x0) / (x1 - x0); return 0.34 * Math.pow(Math.sin(Math.PI * Math.min(1, t * 1.02)), 0.6) * (1 - 0.45 * t) + 0.01; };
    const up = [], lo = []; for (let i = 0; i <= 30; i++) { const x = x0 + ((x1 - x0) * i) / 30; up.push([x, half(x)]); lo.push([x, -half(x)]); }
    const outline = [...up, ...lo.slice().reverse()];
    // antennae: her figures
    const nm = u.arms[0];
    for (let i = 0; i < nm; i++) {
      const sd = i % 2 ? -1 : 1, k = Math.floor(i / 2), a0 = Math.PI - sd * (0.35 + k * 0.22), pts = [], l = [], r = []; let p = [x0 + 0.04, sd * 0.05], a = a0;
      for (let j = 0; j <= 8; j++) { pts.push(p); a += sd * 0.05; p = [p[0] + Math.cos(a) * 0.05, p[1] + Math.sin(a) * 0.05]; }
      pts.forEach((q, j) => { const w = 0.03 * (1 - j / 10) * (j % 2 ? 0.8 : 1.1); l.push([q[0] - Math.sin(a0) * w, q[1] + Math.cos(a0) * w]); r.push([q[0] + Math.sin(a0) * w, q[1] - Math.cos(a0) * w]); });
      H.blade([...l, ...r.reverse()], { a: a0 + 1.3 });
    }
    const tt = H.tendrils(u, (i, n) => { const x = x0 + 0.12 + ((x1 - x0 - 0.2) * (i + 0.5)) / n; return { p: [x, -half(x) * 0.95], a: -Math.PI / 2 - 0.35 + (x - x0) * 0.3, len: 0.24 + (i % 3) * 0.05, curl: 1 }; }, AGC);
    H.flesh(outline, { gc: [0, 0], gr: 0.7, a: 1.45 });
    H.growth(outline, [-0.03, 0], Math.min(u.years, 16), 0.35, 0.95);
    // segments: her novel's scenes
    const nv = u.verts[0];
    for (let i = 0; i < nv; i++) { const x = x0 + 0.1 + ((x1 - x0 - 0.16) * (i + 0.5)) / nv; H.vert([x, 0], [0, 1], half(x) * 0.95, i < u.verts[1]); }
    H.fill(outline, [
      { kind: 'organ', n: u.organs, r: cl(0.3 / Math.sqrt(u.organs[0] + 4), 0.03, 0.07), zone: (x, y) => Math.abs(y) < 0.11 },
      { kind: 'egg', n: u.eggs, r: cellR(u.eggs[0], 0.18), zone: (x, y) => y < -0.06 },
      { kind: 'cell', n: u.cells, r: cellR(u.cells[0], 0.2) },
    ]);
    H.row(up.slice(2, 29), u.scales, 0.03, (p, n, s) => H.scale(p, n, 0.028, s), [0, -0.2]);
    H.budsAt(tt.buds, tt.tips, (i, n) => [x0 + 0.2 + (1.1 * (i + 0.5)) / n, half(x0 + 0.2 + (1.1 * (i + 0.5)) / n) + 0.06], 0.022, AGC);
    return { outline };
  };

  plan.radix = function (K, f, C, col, H, AGC) {
    const u = f.u;
    const right = S.cubic([0, 0.42], [0.55, 0.46], [0.5, -0.2], [0.02, -0.78], 22), left = right.map((p) => [-p[0], p[1]]).reverse();
    const outline = [...right.slice(0, -1), [0, -0.8], ...left.slice(1)];
    const wAt = (y) => { let best = 0; right.forEach((p) => { if (Math.abs(p[1] - y) < 0.05) best = Math.max(best, p[0]); }); return best; };
    // leaves: her figures
    const nm = u.arms[0];
    for (let i = 0; i < nm; i++) { const a = Math.PI / 2 + (i - (nm - 1) / 2) * 0.36; S.leaf(K, [0, 0.4], a, 0.42 + (i % 2) * 0.08, 0.16, { color: col, al: 0.95, veins: 3 }); }
    // rootlets: the agents' inferences
    const tt = H.tendrils(u, (i, n) => { const sd = i % 2 ? 1 : -1, k = Math.floor(i / 2), m = Math.ceil(n / 2), y = 0.05 - (0.78 * (k + 0.5)) / m; return { p: [sd * wAt(y) * 0.95, y], a: -Math.PI / 2 + sd * (0.9 - k * 0.05), len: 0.3 + (k % 3) * 0.08, curl: -sd }; }, AGC);
    H.flesh(outline, { gc: [0, 0.1], gr: 0.6, a: 0.9 });
    H.growth(outline, [0, 0.05], Math.min(u.years, 18), 0.2, 0.9);
    // rings on the root: her novel's scenes
    const nv = u.verts[0];
    for (let i = 0; i < nv; i++) { const y = -0.22 - (0.5 * (i + 0.5)) / nv; H.vert([0, y], [1, 0], wAt(y) * 0.92, i < u.verts[1]); }
    H.fill(outline, [
      { kind: 'organ', n: u.organs, r: cl(0.3 / Math.sqrt(u.organs[0] + 4), 0.035, 0.075), zone: (x, y) => y > -0.05 },
      { kind: 'egg', n: u.eggs, r: cellR(u.eggs[0], 0.18), zone: (x, y) => y > -0.2 },
      { kind: 'cell', n: u.cells, r: cellR(u.cells[0], 0.2), zone: (x, y) => y > -0.2 },
    ]);
    H.row(right.slice(1, 8).reverse().concat(left.slice(-8, -1).reverse()).reverse(), u.scales, 0.03, (p, n, s) => H.scale(p, n, 0.028, s), [0, 0]);
    H.budsAt(tt.buds, tt.tips, (i, n) => [0.05 * (i % 2 ? 1 : -1), -0.82 - i * 0.04], 0.022, AGC);
    return { outline };
  };

  plan.whale = function (K, f, C, col, H, AGC) {
    const u = f.u;
    const up = [[-0.98, 0.04], [-0.97, 0.2], [-0.88, 0.29], [-0.55, 0.31], [-0.22, 0.27], [0.12, 0.2], [0.42, 0.1], [0.64, 0.05]];
    const lo = [[0.64, -0.02], [0.42, -0.07], [0.12, -0.16], [-0.22, -0.25], [-0.56, -0.28], [-0.86, -0.22], [-0.97, -0.1]];
    const outline = [...up, ...lo];
    const back = S.cubic([-0.9, 0.29], [-0.5, 0.33], [0.1, 0.24], [0.64, 0.05], 40);
    const belly = S.cubic([-0.92, -0.17], [-0.5, -0.32], [0.1, -0.2], [0.62, -0.02], 40);
    // her figures: tall folded sails along the back
    const nm = u.arms[0];
    for (let i = 0; i < nm; i++) {
      const t = 0.12 + (0.62 * (i + 0.5)) / nm, a = S.along(back, t).p, b = S.along(back, t + 0.045).p, h = 0.2 + ((i * 5) % 3) * 0.05;
      const tip = [a[0] + 0.1, a[1] + h];
      H.blade([[a[0], a[1] - 0.02], tip, [b[0], b[1] - 0.02]], { smooth: false, a: 1.2, white: true });
      for (let k = 1; k < 4; k++) K.l([[a[0] + (b[0] - a[0]) * k / 4, a[1] + (b[1] - a[1]) * k / 4 - 0.01], tip], { w: 0.45, alpha: 0.65, dash: k % 2 ? [3, 2] : null, smooth: false });
    }
    // the flukes
    H.flesh([[0.6, 0.03], [0.78, 0.2], [0.99, 0.27], [0.88, 0.04], [0.99, -0.2], [0.78, -0.13], [0.6, -0.01]], { white: true, gc: [0.8, 0], gr: 0.26, smooth: false });
    // the beard: the agents' inferences, hanging from the belly
    const tt = H.tendrils(u, (i, n) => { const a = S.along(belly, 0.06 + (0.78 * (i + 0.5)) / n); return { p: a.p, a: -Math.PI / 2 + 0.25 * Math.sin(i * 1.3), len: 0.3 + ((i * 7) % 5) * 0.06, curl: i % 2 ? 1 : -1 }; }, AGC);
    H.flesh(outline, { white: true, gc: [-0.15, 0.02], gr: 0.86 });
    H.growth(outline, [-0.15, 0.02], Math.min(u.years, 18), 0.3, 0.92);
    // the spine, seen through the skin: her novel's scenes
    const spine = S.cubic([-0.6, 0.18], [-0.3, 0.22], [0.2, 0.15], [0.6, 0.02], 30);
    K.l(spine, { w: 0.6, alpha: 0.7 });
    const nv = u.verts[0];
    for (let i = 0; i < nv; i++) { const a = S.along(spine, (i + 0.5) / nv); H.vert(a.p, a.n, 0.03, i < u.verts[1]); }
    H.fill(outline, [
      { kind: 'organ', n: u.organs, r: cl(0.36 / Math.sqrt(u.organs[0] + 4), 0.03, 0.075), zone: (x, y) => y < 0.02 && x > -0.75 },
      { kind: 'egg', n: u.eggs, r: cellR(u.eggs[0], 0.2), zone: (x, y) => x < -0.5 || y < 0.05 },
      { kind: 'cell', n: u.cells, r: cellR(u.cells[0], 0.22), zone: (x, y) => { const a = S.along(spine, cl((x + 0.6) / 1.2, 0, 1)).p; return Math.abs(y - a[1]) > 0.045 || x < -0.62; } },
    ]);
    H.row(back.slice(0, 38), u.scales, 0.026, (p, n, s) => H.scale(p, n, 0.024, s), [-0.15, -0.1]);
    H.budsAt(tt.buds, tt.tips, (i, n) => [-0.9 + (0.3 * (i + 0.5)) / n, 0.33], 0.02, AGC);
    return { outline };
  };

  plan.flabellum = function (K, f, C, col, H, AGC) { // a sea-fan: the passages are its cells, the stalk its scenes
    const u = f.u, bx = 0, by = -0.42, R = 0.86, a0 = 0.32, a1 = Math.PI - 0.32;
    const edge = []; for (let i = 0; i <= 40; i++) { const a = a1 - ((a1 - a0) * i) / 40, rr = R * (1 + 0.035 * Math.sin(i * 1.9)); edge.push([bx + Math.cos(a) * rr, by + Math.sin(a) * rr]); }
    const outline = [[bx - 0.05, by + 0.02], ...edge, [bx + 0.05, by + 0.02]];
    // the stalk and holdfast
    H.blade([[-0.05, by + 0.04], [-0.07, -0.95], [0.07, -0.95], [0.05, by + 0.04]], { smooth: false, a: 0.2 });
    // polyps on the rim: her figures
    const nm = u.arms[0], pol = [];
    for (let i = 0; i < nm; i++) { const a = a1 - ((a1 - a0) * (i + 0.5)) / nm, p = [bx + Math.cos(a) * R * 1.02, by + Math.sin(a) * R * 1.02]; H.blade(S.ell(p[0] + Math.cos(a) * 0.07, p[1] + Math.sin(a) * 0.07, 0.085, 0.04, 14, 0, TAU, a), { a: a + 1.4 }); for (let k = -2; k <= 2; k++) K.l([[p[0] + Math.cos(a) * 0.14, p[1] + Math.sin(a) * 0.14], [p[0] + Math.cos(a + k * 0.12) * 0.24, p[1] + Math.sin(a + k * 0.12) * 0.24]], { w: 0.5 }); pol.push(p); }
    const tt = H.tendrils(u, (i, n) => { const sd = i % 2 ? 1 : -1, k = Math.floor(i / 2), m = Math.ceil(n / 2); return { p: [sd * 0.06, by - 0.08 - (0.42 * (k + 0.5)) / m], a: sd > 0 ? -0.3 : Math.PI + 0.3, len: 0.22 + (k % 3) * 0.05, curl: -sd }; }, AGC);
    H.flesh(outline, { gc: [bx, by], gr: R, a: 1.2, smooth: false });
    // veins, fanning from the stalk: the growth lines are the arcs across them
    for (let k = 0; k < 9; k++) { const a = a0 + ((a1 - a0) * (k + 0.5)) / 9; K.l([[bx, by + 0.03], [bx + Math.cos(a) * R * 0.97, by + Math.sin(a) * R * 0.97]], { w: 0.45, alpha: 0.5 }); }
    for (let k = 0; k < Math.min(u.years, 18); k++) { const rr = R * (0.2 + (0.74 * (k + 1)) / (Math.min(u.years, 18) + 1)), arc = []; for (let i = 0; i <= 24; i++) { const a = a0 + ((a1 - a0) * i) / 24; arc.push([bx + Math.cos(a) * rr, by + Math.sin(a) * rr]); } K.l(arc, { w: 0.42, alpha: 0.42 }); }
    const nv = u.verts[0];
    for (let i = 0; i < nv; i++) H.vert([0, by - 0.05 - (0.45 * (i + 0.5)) / Math.max(1, nv)], [1, 0], 0.075, i < u.verts[1]);
    H.fill(outline, [
      { kind: 'organ', n: u.organs, r: cl(0.32 / Math.sqrt(u.organs[0] + 4), 0.035, 0.075), zone: (x, y) => Math.hypot(x - bx, y - by) < R * 0.5 },
      { kind: 'egg', n: u.eggs, r: cellR(u.eggs[0], 0.2) },
      { kind: 'cell', n: u.cells, r: cellR(u.cells[0], 0.26), zone: (x, y) => Math.hypot(x - bx, y - by) > R * 0.3 },
    ]);
    H.row(edge.slice(2, 39), u.scales, 0.03, (p, n, s) => H.scale(p, n, 0.028, s), [bx, by]);
    H.budsAt(tt.buds, tt.tips, (i, n) => pol[i % Math.max(1, pol.length)] || [0, 0.4], 0.022, AGC);
    return { outline };
  };

  plan.crinus = function (K, f, C, col, H, AGC) { // a sea-lily: a cup on a jointed stalk, and feathered arms, one for each figure
    const u = f.u, cy = 0.22;
    const cup = [[-0.3, cy + 0.2], [-0.24, cy - 0.05], [-0.1, cy - 0.2], [0, cy - 0.24], [0.1, cy - 0.2], [0.24, cy - 0.05], [0.3, cy + 0.2], [0.15, cy + 0.26], [0, cy + 0.27], [-0.15, cy + 0.26]];
    // the arms, feathered: her figures
    const nm = Math.max(1, u.arms[0]);
    for (let i = 0; i < nm; i++) {
      const sd = i % 2 ? 1 : -1, a0 = Math.PI / 2 + ((i - (nm - 1) / 2) / Math.max(1, nm)) * 2.2, l = [], r = [], mid = [];
      let p = [Math.cos(a0) * 0.2, cy + 0.2 + Math.sin(a0) * 0.04], a = a0;
      for (let k = 0; k <= 16; k++) { mid.push(p); a += (a0 > Math.PI / 2 ? 1 : -1) * 0.07 * (k > 8 ? 1.8 : 0.6); p = [p[0] + Math.cos(a) * 0.045, p[1] + Math.sin(a) * 0.045]; }
      mid.forEach((q, k) => { const w = 0.03 * (1 - k / 20), n = [-Math.sin(a0), Math.cos(a0)]; l.push([q[0] + n[0] * w, q[1] + n[1] * w]); r.push([q[0] - n[0] * w, q[1] - n[1] * w]); });
      H.blade([...l, ...r.reverse()], { a: a0 + 1.4 });
      mid.forEach((q, k) => { if (k % 2 || k < 2) return; const d = [mid[Math.min(16, k + 1)][0] - q[0], mid[Math.min(16, k + 1)][1] - q[1]], L = Math.hypot(d[0], d[1]) || 1; [1, -1].forEach((s2) => K.l([q, [q[0] + (-d[1] / L) * 0.07 * s2 + (d[0] / L) * 0.03, q[1] + (d[0] / L) * 0.07 * s2 + (d[1] / L) * 0.03]], { w: 0.45, alpha: 0.75 })); });
    }
    // the stalk: her novel's scenes are its joints
    H.blade([[-0.045, cy - 0.2], [-0.035, -0.96], [0.035, -0.96], [0.045, cy - 0.2]], { smooth: false, a: 0.1 });
    const tt = H.tendrils(u, (i, n) => { const sd = i % 2 ? 1 : -1, k = Math.floor(i / 2), m = Math.ceil(n / 2), y = cy - 0.3 - (0.95 * (k + 0.5)) / m; return { p: [sd * 0.04, y], a: sd > 0 ? 0.15 : Math.PI - 0.15, len: 0.18 + (k % 3) * 0.05, curl: sd }; }, AGC);
    H.flesh(cup, { gc: [0, cy], gr: 0.32, a: 0.6 });
    H.growth(cup, [0, cy], Math.min(u.years, 14), 0.3, 0.92);
    const nv = Math.max(u.verts[0], 1);
    for (let i = 0; i < u.verts[0]; i++) H.vert([0, cy - 0.26 - (0.68 * (i + 0.5)) / nv], [1, 0], 0.06, i < u.verts[1]);
    H.fill(cup, [
      { kind: 'organ', n: u.organs, r: cl(0.18 / Math.sqrt(u.organs[0] + 3), 0.025, 0.05) },
      { kind: 'egg', n: u.eggs, r: cellR(u.eggs[0], 0.11) },
      { kind: 'cell', n: u.cells, r: cellR(u.cells[0], 0.12) },
    ]);
    H.row(cup.slice(0, 7), u.scales, 0.024, (p, n, s) => H.scale(p, n, 0.022, s), [0, cy + 0.1]);
    H.budsAt(tt.buds, tt.tips, (i, n) => [0, cy + 0.36 + i * 0.05], 0.02, AGC);
    return { outline: cup };
  };

  /* ---------------------------------------------------------------- a body, drawn once into its own canvas */
  const HALF = 1.15;
  function sprite(f, px, dpr) {
    const C = P.pig(); C.paper = LG.css('--paper');
    const AGC = { claude: C.rose, codex: C.viridian, antigravity: C.orange };
    const col = f.plan === 'whale' ? C.lilac : f.genus ? C[f.genus.color] || C.sepia : C.graphite;
    const c = document.createElement('canvas');
    const sh = P.sheet(c, px, px, { dpr });
    const s = px / (2 * HALF), seed = LG.hash(f.c.name);
    const K = S.Kit(px / 2, px / 2, s, seed);
    const H = organs(K, C, col);
    const geo = plan[f.plan](K, f, C, col, H, AGC);
    K.parts.forEach((p) => { if (p.line !== false && p.pts) { p.line = Object.assign({}, p.line || {}); p.line.w = (p.line.w || 1.15) * K.lw; if (p.line.dash) p.line.dash = p.line.dash.map((v) => v * K.lw); p.line.passes = p.line.passes || 3; } });
    sh.render(K.parts, { seed });
    let top = -1, bot = 1;
    K.parts.forEach((p) => (p.pts || []).forEach((q) => { const y = (px / 2 - q[1]) / s; top = Math.max(top, y); bot = Math.min(bot, y); }));
    return { canvas: c, rim: rimOf(geo.outline), top: Math.min(HALF, top), bottom: Math.max(-HALF, bot) };
  }

  /* the card: what this body counts */
  function card(f) {
    const u = f.u, t = f.t, rows = [];
    const own = (pair) => pair[1] ? ' (' + pair[1] + ' the archive’s own)' : '';
    rows.push(['flesh', f.plan === 'whale' ? 'left white: it is Whiteness' : f.genus ? 'the colour of ' + f.genus.name.toLowerCase() + ', the shelf most of its books stand on' : 'graphite: none of its books are on her shelves']);
    rows.push(['kind', f.plan === 'whale' ? 'the leviathan, the largest field' : f.gloss + ': it holds more ' + MOST[f.most] + ' than the other fields do']);
    rows.push(['growth lines', say(Math.min(u.years, 18)) + ', its years ' + f.y0 + '–' + f.y1]);
    rows.push(['cells', u.cells[0] + ' for ' + t.passage[0] + ' passages' + own(t.passage)]);
    rows.push(['organs', u.organs[0] + ' for ' + t.work[0] + ' works' + own(t.work)]);
    rows.push(['scales', u.scales[0] + ' for ' + t.note[0] + ' of her notes' + own(t.note)]);
    rows.push(['eggs', u.eggs[0] + ' for ' + t.memory[0] + ' memory entries' + own(t.memory)]);
    rows.push(['vertebrae', u.verts[0] + ' for ' + t.scene[0] + ' scenes' + own(t.scene)]);
    rows.push([{ bell: 'arms', pod: 'crown plates', rota: 'spines', isopus: 'antennae', radix: 'leaves', whale: 'sails', flabellum: 'polyps', crinus: 'arms' }[f.plan], u.arms[0] + ', her figures']);
    rows.push(['tendrils', AG.map((a) => f.ag[a][0] + ' by ' + LG.Margin.NAMES[a]).join(', ') + ' (one for three)']);
    const gr = AG.reduce((s, a) => s + f.graft[a][0], 0);
    rows.push(['buds', gr ? gr + ' graft' + (gr === 1 ? '' : 's') : 'no grafts']);
    return rows;
  }

  LG.Fields = { stats, sprite, card, KIND, HALF, say };
})();
