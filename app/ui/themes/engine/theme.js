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
const AGENT_VAR = { claude: 'var(--p-claude)', codex: 'var(--p-codex)', antigravity: 'var(--p-antigravity)' };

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
    graph: 'Planisphere',
  },
  outlines: true,
  swatch: { ground: '#EFECE3', leaf: '#F6F4EC', ink: '#1A1916', accent: '#B32A1C', chips: ['#EFECE3', '#1A1916', '#B32A1C'] },
  graph: 'celestial',
  reading: 'In the Library books stand on a graduated arc, ruled across as far up as you have read, with a red ray for the notes you made. On the reading page, your notes stand on the right in red italic behind a solid gules rule. Agents speak on the left under Petra Sancta hatch bands: horizontal azure lines for Claude Code (IBM Plex Sans), stippled gold for Codex (IBM Plex Mono), and diagonal vert for Antigravity (Space Grotesk). Solid rules mark asserted records; pecked rules mark machine inference.',
  slots: {
    bar: kit.later(() => import('./bar.js').then((m) => m.bar)),
    nothing: kit.later(() => import('./nothing.js').then((m) => m.nothing)),
    month: kit.later(() => import('./month.js').then((m) => m.month)),
    day: kit.later(() => Promise.all([import('./number.js'), document.fonts.load('700 100px "Junicode"', '0123456789')]).then(([m]) => m.day)),
    opening: kit.later(() => import('./opening.js').then((m) => m.opening)),
    strand: kit.later(() => import('./strand.js').then((m) => m.strand)),
    here: kit.later(() => import('./strand.js').then((m) => m.here)),
    balance: kit.later(() => import('./balance.js').then((m) => m.balance)),
    // The theatre: books in outline on a graduated arc, ruled across as far up as you have read, a red ray for your notes.
    shelf(container, ctx) {
      kit.stand(container, ctx, {
        spine: { font: '400 "Junicode"' }, cover: { font: 'italic 400 "Junicode"' }, air: 60, bend: 3.2,
        dress(book, w, b, { u, night }) {
          const cloth = kit.bookCloth(w, { night, theme: 'engine' });
          const fallbackHex = kit.hasPicture(w) && w.coverEdgeColor === null ? (w.arrivalSpineColor || '') : (w.spineColor || '');
          if (cloth?.raw || fallbackHex) book.style.setProperty('--cloth', cloth ? cloth.raw : fallbackHex);
          if (cloth && !w.offered) {
            book.style.setProperty('--wash', cloth.bg);
            book.style.backgroundColor = cloth.bg;
            book.style.color = cloth.ink;
          }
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

    // At either edge of the window stands the rule the shelf is graduated with, straight. The style sheet draws it, so it fits any window.
    ornament(container, ctx) {
      if (['graph', 'reader', 'studio', 'questions'].includes(ctx.surface)) return; // a chosen question reaches to the edge itself
      container.append(kit.h('i', { class: 'pe-stave' }), kit.h('i', { class: 'pe-stave far' }));
      if (ctx.surface === 'human-memory' && !/^(n|f|new|trash|templates|words|movein)(\/|$)/.test(kit.state.route.arg || '')) import('./moons.js').then((m) => m.moons(document.getElementById('main')), () => {}); // over each month of your days
    },

    // The leaf lies on a toothed wheel, which turns with your reading: the chapter goes once round it, each paragraph a cut in
    // its scale, and the red hand stands at the place you are at. Ink in the Reader, red in the Studio.
    furniture(container, ctx) {
      const P = ctx.page;
      if (!P || !P.col) return;
      const s = kit.scale, box = r => r.getBoundingClientRect(), main = document.getElementById('main');
      // The blank sheet of the Studio is its own leaf: the wheel lies whole under it, across the window.
      const sheet = P.page.classList.contains('blank-sheet') && box(P.page), page = sheet ? box(main) : box(P.page);
      const edge = parseFloat(getComputedStyle(document.getElementById('head')).paddingLeft) || 0;
      // The leaf ends where the line under the bar does, when it would end near there anyway.
      const near = (x, to) => Math.abs(x - to) < 14 * s ? to : x;
      const apL = sheet ? Math.round(sheet.left - page.left) : Math.round(near(Math.max(12, box(P.left).left - page.left - 28 * s), edge));
      const apR = sheet ? Math.round(sheet.right - page.left) : Math.round(near(Math.min(page.width - 12, box(P.right).right - page.left + 28 * s), window.innerWidth - page.left - edge));
      const W = page.right > window.innerWidth - 24 ? window.innerWidth - page.left : page.width;
      // It ends above the words at the foot.
      const foot = P.page.closest('.reading-host')?.querySelector('.read-foot'), low = Math.round(foot ? box(foot).top - box(main).top : main.clientHeight);
      const svg = el('svg', { class: 'pe-wheel', width: W, height: low });

      const wrap = kit.h('div', { class: 'pe-wheel-wrap', 'data-surface': ctx.surface, style: { left: page.left + 'px', width: W + 'px' } });
      const strip = Math.min(apL, W - apR), wheel = strip >= 40 * s;

      if (wheel) {
        const cx = (apL + apR) / 2, cy = Math.round(low / 2), u = Math.min(2 * s, (strip - 9 * s) / 46);
        const tip = cx - apL + strip - 9 * s, root = tip - 6 * u, scale = root - 4 * u, band = scale - 11 * u, cuts = band - 13 * u, SPAN = 330;
        const ring = (r, cls) => el('circle', { cx: f(cx), cy: f(cy), r: f(r), class: cls });
        const cut = (r0, r1, a) => { const [x0, y0] = pt(cx, cy, r0, a), [x1, y1] = pt(cx, cy, r1, a); return `M${f(x0)} ${f(y0)}L${f(x1)} ${f(y1)}`; };
        const turning = el('g', { class: 'w-rot' });
        turning.style.transformOrigin = `${f(cx)}px ${f(cy)}px`;

        const teeth = Math.round(Math.PI * 2 * tip / (17 * u)), step = 360 / teeth;
        let rim = '';
        for (let i = 0; i < teeth; i++) for (const [t, r] of [[0, root], [.16, tip], [.46, tip], [.62, root]]) { const [x, y] = pt(cx, cy, r, (i + t) * step); rim += (rim ? 'L' : 'M') + f(x) + ' ' + f(y); }
        let fine = '', long = '', hatch = '';
        for (let i = 0; i < 720; i++) { if (i % 10) fine += cut(scale, scale - (i % 2 ? 3 : 5) * u, i / 2); else long += cut(scale, band, i / 2); }
        for (let a = 0; a < 360; a += 10) hatch += a % 20 ? arcHatch(cx, cy, cuts, band, a, a + 5, 2.6 * u) : radialHatch(cx, cy, cuts, band, a, a + 5, 2.6 * u / band / D);
        turning.append(el('path', { class: 'w-disc', d: rim + 'Z' }), ring(scale, 'w-ln'), ring(band, 'w-ln'), ring(cuts, 'w-ln'), ring(cuts - 2.5 * u, 'w-hair'),
          el('path', { class: 'w-hair', d: fine }), el('path', { class: 'w-ln', d: long }), el('path', { class: 'w-hair', d: hatch }));

        // How far into the chapter something stands: down the page, or along it where pages are turned.
        const col = box(P.col), body = box(P.body), along = P.col.scrollWidth - P.col.clientWidth, turned = P.page.classList.contains('turned');
        const far = r => turned ? (along > 0 ? Math.abs(getComputedStyle(P.col).direction === 'rtl' ? col.right - r.right - P.col.scrollLeft : r.left - col.left + P.col.scrollLeft) / along : 0) : (r.top - body.top) / Math.max(1, body.height);
        const at = r => Math.max(0, Math.min(1, far(r))) * SPAN;
        let blocks = '', fifth = '';
        if (!turned && P._bands?.length) {
          const allBlks = [...P.col.querySelectorAll('.blk')];
          const bandRects = new Map();
          const bandMeta = new Map();
          for (const bd of P._bands) { bandRects.set(bd.el, box(bd.el)); bandMeta.set(bd.el, bd); }
          allBlks.forEach((b, i) => {
            const par = b.parentElement;
            const br = par && bandRects.get(par);
            let r;
            if (br) {
              const bd = bandMeta.get(par);
              const frac = (i - bd.start) / Math.max(1, bd.end - bd.start);
              r = { top: br.top + frac * br.height, left: br.left, right: br.right };
            } else {
              r = b.getClientRects()[0] || box(b);
            }
            const a = at(r);
            if ((i + 1) % 5) blocks += cut(cuts - 2.5 * u, cuts - 7 * u, a); else fifth += cut(cuts - 2.5 * u, cuts - 11 * u, a);
          });
        } else {
          P.col.querySelectorAll('.blk').forEach((b, i) => { const a = at(b.getClientRects()[0] || box(b)); if ((i + 1) % 5) blocks += cut(cuts - 2.5 * u, cuts - 7 * u, a); else fifth += cut(cuts - 2.5 * u, cuts - 11 * u, a); });
        }
        turning.append(el('path', { class: 'w-hair', d: blocks }), el('path', { class: 'w-ln', d: fifth }));
        for (const side of ['left', 'right']) for (const it of P.items && P.items[side] || []) {
          if (side === 'right' && !it.el.matches('.note')) continue; // the book's own footnotes stand there too
          const r = (!turned && it._bandApprox) ? { top: body.top + (it._y || 0) } : it.anchor?.getClientRects?.()[0]; if (!r) continue;
          turning.append(el('path', { class: side === 'right' ? 'w-cut-you' : 'w-cut-ag', stroke: side === 'right' ? null : AGENT_VAR[it.agent] || AGENT_VAR.claude, d: cut(band, cuts - 11 * u, at(r)) }));
        }
        const turn = p => { turning.style.transform = `rotate(${f(-(p || 0) * SPAN)}deg)`; };
        turn(ctx.progress); P.onProgress = turn;
        const x0 = apR, x1 = cx + scale - 1.5 * u, t = 1.1 * u, head = Math.min(14 * u, (x1 - x0) * .6);
        svg.append(turning);
        if (!sheet) svg.append(el('path', { class: 'w-hand', d: `M${f(x0)} ${f(cy - t)}L${f(x1 - head)} ${f(cy - t)}L${f(x1 - head * 1.12)} ${f(cy - 3.6 * u)}L${f(x1)} ${cy}L${f(x1 - head * 1.12)} ${f(cy + 3.6 * u)}L${f(x1 - head)} ${f(cy + t)}L${f(x0)} ${f(cy + t)}Z` }));
      }

      if (!sheet) svg.append(el('rect', { class: 'w-leaf', x: apL, y: 0, width: apR - apL, height: low }), el('path', { class: 'w-edge', d: `M${apL + .5} 0V${low - .5}H${apR - .5}V0` }));
      wrap.append(svg);
      container.append(wrap);
    },
  },

  // Beside your days lie the pipes of an organ (pipes.js), and a folder of notes is a wheel (folder.js).
  decorate(main, ctx) {
    const days = main.querySelector('.nts.days'); if (days) import('./pipes.js').then((m) => m.pipes(days), () => {});
    if (ctx.surface === 'human-memory' && /^f\//.test(kit.state.route?.arg || '')) import('./folder.js').then((m) => main.isConnected && m.folder(main), () => {});
  },
});
