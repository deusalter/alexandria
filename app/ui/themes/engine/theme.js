/* Paper Engine — theme manifest and slots. Ported from design/directions/05-machina. */
import * as kit from '../../js/theme-kit.js';

const NS = 'http://www.w3.org/2000/svg';
const D = Math.PI / 180;
const f = x => Math.round(x * 100) / 100;
const pt = (cx, cy, r, a) => [cx + r * Math.cos(a * D), cy + r * Math.sin(a * D)];
const el = (tag, attrs, kids) => {
  const n = document.createElementNS(NS, tag);
  if (attrs) for (const k in attrs) if (attrs[k] != null) n.setAttribute(k, attrs[k]);
  if (kids) kids.forEach(c => c && n.append(c));
  return n;
};
const arc = (cx, cy, r, a0, a1) => {
  const [x0, y0] = pt(cx, cy, r, a0), [x1, y1] = pt(cx, cy, r, a1);
  const large = Math.abs(a1 - a0) > 180 ? 1 : 0, sweep = a1 > a0 ? 1 : 0;
  return `M${f(x0)} ${f(y0)}A${f(r)} ${f(r)} 0 ${large} ${sweep} ${f(x1)} ${f(y1)}`;
};
const radialHatch = (cx, cy, r0, r1, a0, a1, step) => {
  let d = '';
  for (let a = a0 + step / 2; a < a1; a += step) {
    const [x0, y0] = pt(cx, cy, r0, a), [x1, y1] = pt(cx, cy, r1, a);
    d += `M${f(x0)} ${f(y0)}L${f(x1)} ${f(y1)}`;
  }
  return d;
};
const arcHatch = (cx, cy, r0, r1, a0, a1, step) => {
  let d = '';
  for (let r = r0 + step / 2; r < r1; r += step) d += arc(cx, cy, r, a0, a1);
  return d;
};
const swellArc = (cx, cy, r, a0, a1, wMax, wMin) => {
  const n = Math.max(10, Math.ceil(Math.abs(a1 - a0) / 4));
  const L = [], R = [];
  for (let i = 0; i <= n; i++) {
    const t = i / n, a = a0 + (a1 - a0) * t;
    const w = (wMin + (wMax - wMin) * Math.sin(Math.PI * t)) / 2;
    L.push(pt(cx, cy, r + w, a));
    R.push(pt(cx, cy, r - w, a));
  }
  return 'M' + L.map(p => f(p[0]) + ' ' + f(p[1])).join('L') + 'L' + R.reverse().map(p => f(p[0]) + ' ' + f(p[1])).join('L') + 'Z';
};


const AGENT_VAR = { claude: 'var(--p-claude)', codex: 'var(--p-codex)', antigravity: 'var(--p-antigravity)' };

const morning = () => Promise.all([import('./morning.js'), document.fonts.load('700 100px "Junicode"', '0123456789')]).then(([m]) => m);
kit.registerTheme({
  id: 'engine',
  name: 'Paper Engine',
  short: 'Engine',
  origin: '05-machina',
  tagline: 'Engraved wheels, Petra Sancta hatching and red rules.',
  conditions: ['day', 'night'],
  conditionNames: { day: 'rag paper', night: 'lantern' },
  epithets: {
    library: 'Theatre',
    reader: 'Leaf',
    studio: 'Fair sheet',
    'human-memory': 'Loci',
    discovery: 'Table',
    graph: 'Planisphere',
  },
  outlines: true,
  swatch: { ground: '#EFECE3', leaf: '#F6F4EC', ink: '#1A1916', accent: '#B32A1C', chips: ['#EFECE3', '#1A1916', '#B32A1C'] },
  graph: 'celestial',
  reading: 'In the Library books stand on a graduated arc, ruled across as far up as you have read, with a red ray for the notes you made. On the reading page, your notes stand on the right in red italic behind a solid gules rule. Agents speak on the left under Petra Sancta hatch bands: horizontal azure lines for Claude Code (IBM Plex Sans), stippled gold for Codex (IBM Plex Mono), and diagonal vert for Antigravity (Space Grotesk). Solid rules mark asserted records; pecked rules mark machine inference.',
  slots: {
    nothing: kit.later(() => import('./nothing.js').then((m) => m.nothing)),
    day: kit.later(() => morning().then((m) => m.day)),
    strand: kit.later(() => import('./strand.js').then((m) => m.strand)),
    here: kit.later(() => import('./strand.js').then((m) => m.here)),
    // The theatre: books in outline on a graduated arc, ruled across as far up as you have read, a red ray for your notes.
    shelf(container, ctx) {
      kit.stand(container, ctx, {
        spine: { font: '400 "Junicode"' }, cover: { font: 'italic 400 "Junicode"' }, air: 60, bend: 3.2,
        dress(book, w, b, { u }) {
          if (w.spineColor) book.style.setProperty('--cloth', w.spineColor);
          if (w.offered) return;
          const far = Math.max(0, Math.min(1, w.progress || 0)), notes = w.annotationCount || 0;
          if (far) book.prepend(kit.h('i', { class: 'pe-ruled', style: { height: far * 100 + '%' } }));
          if (notes) book.append(kit.h('i', { class: 'pe-ray', style: { height: Math.min(26, 5 + 2 * Math.sqrt(notes)) * u + 'px' } }));
        },
        row(at, { u, floor, width, bent, sag, arc: along }) {
          let ticks = '', long = '';
          for (let x = 0, i = 0; x <= width; x += 8 * u, i++) { const q = bent(x), s = Math.sin(q.deg * D), c = Math.cos(q.deg * D), to = d => f(q.x - s * d) + ' ' + f(floor + q.y + c * d); const t = 'M' + to(0) + 'L' + to(i % 10 ? 4 * u : 8 * u); if (i % 10) ticks += t; else long += t; }
          at.append(el('svg', { class: 'pe-rule', width, height: floor + sag + 20 * u, 'aria-hidden': 'true' }, [el('path', { d: along(0), 'stroke-width': 1.6 }), el('path', { d: along(8 * u), 'stroke-width': .8 }), el('path', { d: ticks, 'stroke-width': .7 }), el('path', { d: long, 'stroke-width': 1.1 })]));
        },
      });
    },

    // ---------- ORNAMENT: copperplate double plate-mark frame & corner degree reticles ----------
    ornament(container, ctx) {
      if (ctx.surface === 'graph' || ctx.surface === 'reader' || ctx.surface === 'studio') return;
      const W = window.innerWidth;
      const H = Math.max(200, window.innerHeight - 52);
      const svg = el('svg', { class: 'pe-orn', viewBox: `0 0 ${W} ${H}`, preserveAspectRatio: 'none' });
      const m1 = 8, m2 = 12;
      const isSplit = ctx.surface === 'human-memory' || ctx.surface === 'discovery';

      if (!isSplit) {
        svg.append(
          el('rect', { class: 'pe-o-ln', x: m1, y: m1, width: W - m1 * 2, height: H - m1 * 2 }),
          el('rect', { class: 'pe-o-hair', x: m2, y: m2, width: W - m2 * 2, height: H - m2 * 2 })
        );
      }

      const r1 = isSplit ? 10 : 15;
      const r2 = isSplit ? 14 : 20;
      const corners = isSplit
        ? [[m1, m1, 0, 90], [W - m1, m1, 90, 180]]
        : [
            [m1, m1, 0, 90],
            [W - m1, m1, 90, 180],
            [W - m1, H - m1, 180, 270],
            [m1, H - m1, 270, 360],
          ];
      corners.forEach(([cx, cy, a0, a1], idx) => {
        svg.append(
          el('path', { class: 'pe-o-ln', d: arc(cx, cy, r1, a0, a1) }),
          el('path', { class: 'pe-o-hair', d: arc(cx, cy, r2, a0, a1) })
        );
        let td = '';
        for (let a = a0 + 15; a < a1; a += 15) {
          const [x0, y0] = pt(cx, cy, r1, a), [x1, y1] = pt(cx, cy, r2, a);
          td += `M${f(x0)} ${f(y0)}L${f(x1)} ${f(y1)}`;
        }
        svg.append(el('path', { class: 'pe-o-hair', d: td }));
        if (!isSplit && idx === 3) {
          const [ax, ay] = pt(cx, cy, r2 + 6, 315);
          svg.append(el('path', { class: 'pe-o-red', d: `M${f(cx)} ${f(cy)}L${f(ax)} ${f(ay)}` }));
        }
      });

      container.append(svg);
    },

    // ---------- FURNITURE: quiet engraved Great Wheel flanking Reader (ink) & Studio (gules) ----------
    furniture(container, ctx) {
      const P = ctx.page;
      if (!P || !P.col) return;

      const W = window.innerWidth;
      const H = Math.max(300, window.innerHeight - 52);
      const leftR = P.left.getBoundingClientRect();
      const rightR = P.right.getBoundingClientRect();
      const apL = Math.max(12, Math.floor(leftR.left - 30 * kit.scale));
      const apR = Math.min(W - 12, Math.ceil(rightR.right + 26 * kit.scale));
      const vis = Math.min(apL, W - apR);

      const wrap = document.createElement('div');
      wrap.className = 'pe-wheel-wrap';
      wrap.dataset.surface = ctx.surface;

      const svg = el('svg', { class: 'pe-wheel', width: W, height: H, viewBox: `0 0 ${W} ${H}` });

      const cx = W / 2;
      const cy = H / 2;
      const u = Math.max(0.55, Math.min(1.6, vis / 145));
      const R0 = W / 2 - 8 * u;
      const rS = R0 - 15 * u;
      const rL = rS - 40 * u;
      const rI = rL - 26 * u;

      if (vis >= 26) {
        const gBg = el('g', { class: 'w-bg' });

        const fix = el('g', { class: 'w-fix' });
        fix.append(
          el('path', { class: 'w-hx', d: arcHatch(cx, cy, Math.max(40, rI - 84 * u), rI - 3 * u, 0, 359.9, 4.2 * Math.max(0.85, u)) }),
          el('circle', { cx: f(cx), cy: f(cy), r: f(R0), class: 'w-rim' }),
          el('circle', { cx: f(cx), cy: f(cy), r: f(R0 - 3 * u), class: 'w-hair' })
        );

        let rays = '', raysHeavy = '';
        for (let i = 0; i < 360; i += 2) {
          const a = i;
          if ((a > 68 && a < 112) || (a > 248 && a < 292)) continue;
          const len = (6 + (i % 10 === 0 ? 18 : i % 4 === 0 ? 10 : 0) + 7 * Math.pow(Math.sin(i * 1.7), 2)) * u;
          const [x0, y0] = pt(cx, cy, R0 + 4 * u, a);
          const [x1, y1] = pt(cx, cy, R0 + 4 * u + len, a);
          const seg = `M${f(x0)} ${f(y0)}L${f(x1)} ${f(y1)}`;
          if (Math.cos((a - 45) * D) > 0.25) raysHeavy += seg; else rays += seg;
        }
        fix.append(
          el('path', { class: 'w-hx', d: rays }),
          el('path', { class: 'w-hx', d: raysHeavy, 'stroke-width': f(0.5 + 0.22 * u) }),
          el('path', { class: 'w-hx', d: arcHatch(cx, cy, rL + 2 * u, rS - 10 * u, 14, 166, 3.2) }),
          el('path', { class: 'w-hx', d: arcHatch(cx, cy, rI + 2 * u, rL - 2 * u, 194, 346, 3.6) }),
          el('path', { class: 'w-sw', d: swellArc(cx, cy, R0 + 0.7 * u, -66, 66, 3.2 * u, 0.35) }),
          el('path', { class: 'w-sw', d: swellArc(cx, cy, R0 + 0.7 * u, 114, 246, 3.2 * u, 0.35) })
        );
        gBg.append(fix);

        const gRot = el('g', { class: 'w-rot' });
        gRot.style.transformOrigin = `${f(cx)}px ${f(cy)}px`;
        gRot.append(
          el('circle', { cx: f(cx), cy: f(cy), r: f(rS), class: 'w-ln' }),
          el('circle', { cx: f(cx), cy: f(cy), r: f(rL), class: 'w-ln' }),
          el('circle', { cx: f(cx), cy: f(cy), r: f(rL - 2.6 * u), class: 'w-hair' }),
          el('circle', { cx: f(cx), cy: f(cy), r: f(R0 - 11 * u), class: 'w-hair' })
        );

        let band = '';
        const stepDeg = Math.max(0.45, (2.8 / R0) / D);
        for (let a = 0; a < 360; a += 8) band += radialHatch(cx, cy, R0 - 11 * u, R0 - 3.5 * u, a, a + 4, stepDeg);
        gRot.append(el('path', { class: 'w-hx', d: band }));

        // Measure inside .reading-body in unzoomed page coordinates (dividing rects by zoom).
        const z = parseFloat(getComputedStyle(P.body).zoom) || 1;
        const SPAN = 330;
        const bodyTop = P.body.getBoundingClientRect().top / z;
        const totalH = Math.max(1, P.body.offsetHeight);
        const blks = P.col.querySelectorAll('.blk');
        let dMin = '', dMaj = '';
        blks.forEach((b, idx) => {
          const y = b.getBoundingClientRect().top / z - bodyTop;
          const a = (y / totalH) * SPAN;
          const no = idx + 1;
          if (no % 5 === 0) {
            const [x0, y0] = pt(cx, cy, rS, a), [x1, y1] = pt(cx, cy, rS - 9 * u, a);
            dMaj += `M${f(x0)} ${f(y0)}L${f(x1)} ${f(y1)}`;
          } else {
            const [x0, y0] = pt(cx, cy, rS, a), [x1, y1] = pt(cx, cy, rS - 4.5 * u, a);
            dMin += `M${f(x0)} ${f(y0)}L${f(x1)} ${f(y1)}`;
          }
        });
        gRot.append(el('path', { class: 'w-hair', d: dMin }), el('path', { class: 'w-ln', d: dMaj }));

        let yourCuts = '';
        (P.items && P.items.right || []).forEach(it => {
          if (it._top == null) return;
          const a = (it._top / totalH) * SPAN;
          const [x0, y0] = pt(cx, cy, rL + 18 * u, a), [x1, y1] = pt(cx, cy, rL + 29 * u, a);
          yourCuts += `M${f(x0)} ${f(y0)}L${f(x1)} ${f(y1)}`;
        });
        if (yourCuts) gRot.append(el('path', { class: 'w-cut-you', d: yourCuts }));

        (P.items && P.items.left || []).forEach(it => {
          if (it._top == null) return;
          const a = (it._top / totalH) * SPAN;
          const [x0, y0] = pt(cx, cy, rL + 5 * u, a), [x1, y1] = pt(cx, cy, rL + 15 * u, a);
          gRot.append(el('path', {
            class: 'w-cut-ag',
            stroke: AGENT_VAR[it.agent] || 'var(--p-claude)',
            d: `M${f(x0)} ${f(y0)}L${f(x1)} ${f(y1)}`,
          }));
        });
        gBg.append(gRot);

        // Inner engraved volvelle ring: pure compass divisions and fine radial geometry (no cryptic letters)
        const gLet = el('g', { class: 'w-let' });
        gLet.style.transformOrigin = `${f(cx)}px ${f(cy)}px`;
        gLet.append(
          el('circle', { cx: f(cx), cy: f(cy), r: f(rI), class: 'w-ln' }),
          el('circle', { cx: f(cx), cy: f(cy), r: f(rI + 2.4 * u), class: 'w-hair' }),
          el('circle', { cx: f(cx), cy: f(cy), r: f((rL + rI) / 2), class: 'w-hair', 'stroke-dasharray': '2 5' })
        );
        const NL = 36;
        let cellDiv = '', cellTicks = '';
        for (let i = 0; i < NL; i++) {
          const a = i * (360 / NL);
          const [x0, y0] = pt(cx, cy, rI + 2.4 * u, a - 5);
          const [x1, y1] = pt(cx, cy, rL - 2.6 * u, a - 5);
          cellDiv += `M${f(x0)} ${f(y0)}L${f(x1)} ${f(y1)}`;
          const [tx0, ty0] = pt(cx, cy, rI + 5 * u, a);
          const [tx1, ty1] = pt(cx, cy, rI + (i % 3 === 0 ? 11 : 8) * u, a);
          cellTicks += `M${f(tx0)} ${f(ty0)}L${f(tx1)} ${f(ty1)}`;
        }
        gLet.append(el('path', { class: 'w-hair', d: cellDiv }), el('path', { class: 'w-hx', d: cellTicks }));
        gBg.append(gLet);

        svg.append(gBg);

        const reduced = window.matchMedia('(prefers-reduced-motion: reduce)').matches;
        const applyRot = progress => {
          const deg = -(progress || 0) * 180;
          gRot.style.transform = `rotate(${f(deg)}deg)`;
          gLet.style.transform = `rotate(${f(-deg * 0.35)}deg)`;
          if (reduced) {
            gRot.style.transition = 'none';
            gLet.style.transition = 'none';
          }
        };
        applyRot(ctx.progress || 0);
        P.onProgress = applyRot;
      }

      const shw = Math.min(9, Math.max(4, Math.round(vis * 0.11)));
      const ap = el('g', { class: 'w-aperture' });
      ap.append(
        el('rect', { class: 'w-leaf', x: apL, y: 0, width: apR - apL, height: H })
      );
      if (vis >= 26) {
        ap.append(el('rect', { class: 'w-ground', x: apR, y: 0, width: shw, height: H }));
        let shd = '';
        for (let xx = apR + 1.6; xx < apR + shw; xx += 2.2) shd += `M${f(xx)} 0V${H}`;
        ap.append(
          el('path', { class: 'w-ap-hx', d: shd }),
          el('path', { class: 'w-ap-hair', d: `M${f(apL - 4)} 0V${H}M${f(apR + shw + 3)} 0V${H}` })
        );
      }
      ap.append(
        el('path', { class: 'w-ap-rule', d: `M${f(apL - 0.5)} 0V${H}M${f(apR + 0.5)} 0V${H}` })
      );
      svg.append(ap);

      // Quiet symmetric registration hairlines at the horizon — clearly engraved ornament, not a UI pointer
      if (vis >= 32) {
        const ix = el('g', { class: 'w-ix' });
        const rx0 = apR + shw + 6;
        const lx1 = apL - 6;
        ix.append(
          el('path', { class: 'w-datum', d: `M2 ${f(cy)}H${f(lx1)}M${f(rx0)} ${f(cy)}H${W - 2}` }),
          el('circle', { class: 'w-datum-pip', cx: f(lx1), cy: f(cy), r: 2.2 }),
          el('circle', { class: 'w-datum-pip', cx: f(rx0), cy: f(cy), r: 2.2 })
        );
        svg.append(ix);
      }

      wrap.append(svg);
      container.append(wrap);
    },
  },

});
