/* Fair Sheet — theme manifest, graph registration, and hydrographic slots.
   Ported from design/directions/08-chart. */
import * as kit from '../../js/theme-kit.js';

const NS = 'http://www.w3.org/2000/svg';
const now = new Date();
const DATUM_Y = now.getFullYear() + now.getMonth() / 12 + now.getDate() / 365;

function svgEl(tag, attrs, text) {
  const e = document.createElementNS(NS, tag);
  if (attrs) for (const k in attrs) e.setAttribute(k, attrs[k]);
  if (text != null) e.textContent = text;
  return e;
}
const f1 = n => Math.round(n * 10) / 10;
const clamp = (v, lo, hi) => Math.max(lo, Math.min(hi, v));
const polar = (cx, cy, r, deg) => {
  const a = (deg - 90) * Math.PI / 180;
  return [cx + r * Math.cos(a), cy + r * Math.sin(a)];
};
const hash = s => {
  let h = 2166136261;
  s = String(s || '');
  for (let i = 0; i < s.length; i++) { h ^= s.charCodeAt(i); h = Math.imul(h, 16777619); }
  return (h >>> 0);
};
const yearsAgo = iso => {
  if (!iso) return 6;
  const m = String(iso).match(/^(\d{4})(?:-(\d{2}))?/);
  if (!m) return 6;
  const y = +m[1] + ((+(m[2] || 6) - 1) / 12);
  return clamp(DATUM_Y - y, 0, 18);
};

// Safe graph registration (theme.js loads before js/graph.js)

// Procedural outer-flank coastal wash SVG (uses CSS vars so day/night switch cleanly)
function coastSvg(side, studio) {
  if (side === 'left') {
    const s = svgEl('svg', { class: 'fs-coast fs-coast-l', viewBox: '0 0 130 1200', preserveAspectRatio: 'none' });
    s.innerHTML =
      '<path class="c-sh2" d="M0 0 H102 C98 90 112 165 88 245 C72 300 106 365 120 430 C126 470 96 540 80 605 C66 660 90 735 108 800 C118 850 90 925 76 995 C66 1050 98 1120 106 1200 H0 Z"/>' +
      '<path class="c-iso dot" d="M102 0 C98 90 112 165 88 245 C72 300 106 365 120 430 C126 470 96 540 80 605 C66 660 90 735 108 800 C118 850 90 925 76 995 C66 1050 98 1120 106 1200"/>' +
      '<path class="c-sh1" d="M0 0 H84 C80 88 92 160 70 240 C56 296 86 360 98 424 C104 462 78 532 62 598 C50 652 72 728 88 794 C98 842 72 918 58 988 C48 1042 78 1114 86 1200 H0 Z"/>' +
      '<path class="c-iso" d="M84 0 C80 88 92 160 70 240 C56 296 86 360 98 424 C104 462 78 532 62 598 C50 652 72 728 88 794 C98 842 72 918 58 988 C48 1042 78 1114 86 1200"/>' +
      '<path class="c-land" d="M0 0 H60 C56 84 66 156 46 234 C34 290 60 354 72 418 C78 456 54 524 40 590 C28 644 48 720 62 786 C70 834 46 910 36 980 C28 1034 52 1108 60 1200 H0 Z"/>' +
      '<path class="c-hach" d="M56 32 l-9 1 M58 76 l-9 -1 M54 126 l-9 2 M48 178 l-8 2 M42 232 l-8 1 M46 286 l-9 -2 M58 342 l-9 -2 M68 398 l-9 -1 M68 452 l-9 2 M58 508 l-8 2 M44 566 l-8 2 M36 626 l-8 -1 M44 686 l-9 -2 M56 746 l-9 -2 M64 806 l-9 1 M54 866 l-8 2 M42 926 l-8 2 M34 986 l-7 0 M42 1050 l-8 -2 M52 1120 l-9 -1"/>' +
      '<path class="c-stip" d="M68 48 h.01 M72 152 h.01 M62 248 h.01 M84 398 h.01 M86 462 h.01 M56 602 h.01 M74 776 h.01 M50 994 h.01 M74 1140 h.01"/>';
    return s;
  }
  const s = svgEl('svg', { class: 'fs-coast fs-coast-r', viewBox: '0 0 74 1200', preserveAspectRatio: 'none' });
  if (studio) {
    // Studio right coast tapers smoothly out past the active copy
    s.innerHTML =
      '<path class="c-sh2" d="M74 0 H18 C26 110 10 218 28 330 C42 420 24 530 34 650 C42 745 58 845 74 930 Z"/>' +
      '<path class="c-iso dot" d="M18 0 C26 110 10 218 28 330 C42 420 24 530 34 650 C42 745 58 845 74 930"/>' +
      '<path class="c-sh1" d="M74 0 H30 C36 110 22 218 38 330 C50 416 36 524 44 640 C50 725 62 812 74 888 Z"/>' +
      '<path class="c-iso" d="M30 0 C36 110 22 218 38 330 C50 416 36 524 44 640 C50 725 62 812 74 888"/>' +
      '<path class="c-land" d="M74 0 H44 C48 110 38 218 50 330 C58 412 48 518 54 628 C58 704 66 778 74 842 Z"/>' +
      '<path class="c-hach" d="M48 64 l8 1 M46 154 l8 0 M48 248 l8 1 M54 344 l8 -1 M52 444 l8 0 M54 544 l8 1 M58 644 l7 1"/>';
  } else {
    s.innerHTML =
      '<path class="c-sh2" d="M74 0 H20 C28 110 10 220 30 330 C44 415 22 530 14 635 C6 735 28 855 22 975 C16 1065 30 1135 20 1200 H74 Z"/>' +
      '<path class="c-iso dot" d="M20 0 C28 110 10 220 30 330 C44 415 22 530 14 635 C6 735 28 855 22 975 C16 1065 30 1135 20 1200"/>' +
      '<path class="c-sh1" d="M74 0 H34 C40 110 26 220 42 330 C54 415 36 530 28 635 C22 735 42 855 36 975 C30 1065 44 1135 34 1200 H74 Z"/>' +
      '<path class="c-iso" d="M34 0 C40 110 26 220 42 330 C54 415 36 530 28 635 C22 735 42 855 36 975 C30 1065 44 1135 34 1200"/>' +
      '<path class="c-land" d="M74 0 H48 C52 110 42 220 54 330 C62 415 50 530 44 635 C40 735 54 855 50 975 C46 1065 56 1135 48 1200 H74 Z"/>' +
      '<path class="c-hach" d="M52 72 l7 1 M50 172 l7 0 M54 272 l7 -1 M58 372 l7 0 M52 472 l7 1 M48 572 l7 0 M48 672 l7 1 M54 772 l7 1 M54 872 l7 -1 M50 972 l7 0 M54 1072 l7 1"/>';
  }
  return s;
}

function island(w, W, H, u) {
  let n = hash(w.id) || 1; const r = () => ((n = Math.imul(n ^ n >>> 15, 2246822507) >>> 0) / 4294967296);
  const size = clamp(.5 + .5 * Math.sqrt((w.pages || 260) / 800), .55, 1), cx = W / 2, cy = H / 2, far0 = Math.log2(1 + kit.chapterCount(w)), more = clamp(Math.round(far0 * .85) - 1, 0, 6), ry = H * .27 * size * (1 - more * .035), rx = Math.min(W * .28, ry * (1.15 + r() * .7)), tilt = (r() - .5) * .9;
  const waves = [2, 3, 4, 5, 7, 11].map((k, i) => [k, r() * 6.28, (r() * .5 + .5) * [.16, .15, .1, .08, .05, .035][i]]);
  const edge = (grow, rough = 1, dx = 0, dy = 0) => { // a closed curve through 60 points round the island
    const p = Array.from({ length: 60 }, (_, i) => { const a = i / 60 * 6.283, k = 1 + rough * waves.reduce((s, [f, ph, m]) => s + m * Math.sin(f * a + ph), 0), x = Math.cos(a) * rx * k * grow, y = Math.sin(a) * ry * k * grow; return [cx + dx + x * Math.cos(tilt) - y * Math.sin(tilt), cy + dy + x * Math.sin(tilt) + y * Math.cos(tilt)]; });
    return p.map(([x, y], i) => { const [q, z] = p[(i + 1) % 60]; return (i ? 'Q' : 'M' + f1((p[59][0] + x) / 2) + ' ' + f1((p[59][1] + y) / 2) + 'Q') + f1(x) + ' ' + f1(y) + ' ' + f1((x + q) / 2) + ' ' + f1((y + z) / 2); }).join('') + 'Z';
  };
  const g = svgEl('svg', { class: 'fs-isle', 'data-picture': '', width: W, height: H, 'aria-hidden': 'true' }), far = clamp(w.progress || 0, 0, 1), dx = (r() - .5) * rx * .3, dy = (r() - .5) * ry * .3;
  const from = r() * 6.28, islets = Array.from({ length: more }, (_, i) => { const a = from + i * (.55 + r() * .75), k = 1.42 + r() * .3, s = ry * (.1 + r() * .13); return [cx + Math.cos(a) * rx * k, cy + Math.sin(a) * ry * k, s * (1.1 + r() * .7), s, r() * 180]; });
  const blob = (cls, grow) => islets.map(([x, y, a, b, t]) => svgEl('ellipse', { class: cls, cx: f1(x), cy: f1(y), rx: f1(a + grow), ry: f1(b + grow), transform: `rotate(${f1(t)} ${f1(x)} ${f1(y)})` }));
  const high = 1 + clamp(Math.round((w.pages || 260) / 190), 1, 4), hills = Array.from({ length: high }, (_, i) => { const q = (i + 1) / (high + .4); return svgEl('path', { class: 'hill', d: edge(1 - q * .86, .8, dx * q * 1.6, dy * q * 1.6) }); });
  g.append(...blob('sh1', 7 * u), svgEl('path', { class: 'sh1', d: edge(1.5, .55) }), ...blob('sh2', 3.4 * u), svgEl('path', { class: 'sh2', d: edge(1.24, .8) }), ...blob('land islet', 0), svgEl('path', { class: 'land', d: edge(1) }), ...hills);
  const coast = edge(1); g.append(svgEl('path', { class: 'ring', d: edge(1.86, .3) }));
  g.append(svgEl('path', { class: 'coast pecked', d: coast }));
  if (far) g.append(svgEl('path', { class: 'coast', d: coast, pathLength: 100, 'stroke-dasharray': far >= .99 ? 'none' : far * 100 + ' 100' }));
  for (let i = Math.min(14, Math.ceil(Math.sqrt(w.annotationCount || 0) * 1.3)); i > 0; i--) { const a = r() * 6.28, k = 1.45 + r() * .4; g.append(svgEl('circle', { class: 'sound', cx: f1(cx + Math.cos(a) * rx * k), cy: f1(cy + Math.sin(a) * ry * k), r: f1(1.5 * u) })); }
  return g;
}

kit.registerTheme({
  id: 'fairsheet',
  name: 'Fair Sheet',
  short: 'Fair Sheet',
  origin: '08-chart',
  tagline: 'Admiralty neat line, shoal washes and magenta reports.',
  conditions: ['day', 'night'],
  conditionNames: { day: 'day chart', night: 'night chart' },
  epithets: {
    library: 'Index',
    reader: 'Plan',
    studio: 'Fair sheet',
    'human-memory': 'Leadline',
    'agent-memory': 'Reports',
    discovery: 'Notices',
    graph: 'Chart',
  },
  swatch: { ground: '#E6E2D0', leaf: '#F3F1E2', ink: '#17212B', accent: '#256278', chips: ['#F3F1E2', '#A9D5E2', '#A62F6E'] },
  graph: 'planet',
  outlines: true,
  reading: 'The book is set in upright STIX Two Text on flat open water. Your notes stand on the right in firm graphite Alegreya with continuous pencil underlines. Agents speak on the left in Admiralty magenta behind broken rules and distinct beacons — pecked for Claude Code (IBM Plex Sans), dotted for Codex (Commit Mono), dash-dot for Antigravity (Bricolage Grotesque); a dotted danger ring marks an inference.',

  slots: {
    // ── Library: an archipelago. A book is an island, larger for a longer one; its coast is drawn as far as you have read
    //    and pecked where you have not been, and the soundings off it are your notes.
    shelf(el, ctx) {
      kit.grid(el, ctx, {
        spine: { font: 'italic 400 "STIX Two Text"' },
        least: 136, most: 720, across: 12, down: 8, tall: w => w * .62 + 66,
        title: w => ({ wide: w - 8, high: 46, leading: 1.16, lines: 2 }),
        draw(w, b, { u, size, name: nameOf }) {
          const name = nameOf(w), H = b.w * .62, mine = w.id.startsWith('ms-');
          return [w.offered ? kit.h('i', { class: 'fs-shoal', style: { height: H + 'px' } }) : island(w, b.w, H, u),
            kit.h('span', { class: 'fs-title', style: { fontSize: size(w) + 'px' } }, name), kit.h('span', { class: 'fs-author' }, mine ? '' : (w.authorSort || w.author || '').split(',')[0])];
        },
      });
    },

    // ── Ornament: Admiralty double neat line & outer-flank coastal washes ──
    ornament(el, ctx) {
      if (ctx.surface === 'graph') return;
      const frame = document.createElement('div');
      frame.className = 'fs-neatline';
      if (ctx.surface === 'reader') {
        frame.append(coastSvg('left', false), coastSvg('right', false));
      } else if (ctx.surface === 'studio') {
        frame.append(coastSvg('right', true));
      }
      el.append(frame);
    },

    // ── Furniture: Vertical bathymetric sounding strip / chapter depth-section ──
    furniture(el, ctx) {
      const P = ctx.page;
      if (!P || !P.body) return;
      // Only draw the sounding strip when clear open water (>= 24px margin + strip) sits between your right margin and the coast/neatline
      const mainEl = document.getElementById('main');
      const mainR = mainEl ? mainEl.getBoundingClientRect() : { right: window.innerWidth - 20 };
      const rightR = P.right ? P.right.getBoundingClientRect() : null;
      const coastW = window.innerWidth > 1460 ? 48 * (kit.scale || 1) : window.innerWidth > 1180 ? 16 : 0;
      const outerEdge = Math.min(mainR.right, window.innerWidth - 20) - coastW - 8;
      const clearRight = rightR ? (outerEdge - rightR.right) : 0;
      const minGap = 24;
      const maxStripW = clearRight - minGap;
      if (maxStripW < 34) return;
      const stripW = Math.round(clamp(54 * (kit.scale || 1), 34, Math.min(80, maxStripW)));
      const rightPos = Math.round(Math.max(26, window.innerWidth - outerEdge + Math.max(0, (clearRight - stripW - minGap) * 0.25)));
      const wrap = document.createElement('div');
      wrap.className = 'fs-section-wrap';
      wrap.style.width = stripW + 'px';
      wrap.style.right = rightPos + 'px';

      const W = 58, H = 560, topY = 8, botY = 552, spanY = botY - topY;
      const axisX = 48, maxDepthW = 34;
      const s = svgEl('svg', { class: 'fs-section', viewBox: `0 0 ${W} ${H}`, preserveAspectRatio: 'none' });

      // Vertical datum axis & isobath gridlines
      s.append(
        svgEl('line', { class: 's-axis', x1: axisX, y1: topY, x2: axisX, y2: botY }),
        svgEl('line', { class: 's-iso', x1: f1(axisX - maxDepthW * 0.33), y1: topY, x2: f1(axisX - maxDepthW * 0.33), y2: botY }),
        svgEl('line', { class: 's-iso', x1: f1(axisX - maxDepthW * 0.67), y1: topY, x2: f1(axisX - maxDepthW * 0.67), y2: botY }),
        svgEl('line', { class: 's-iso', x1: f1(axisX - maxDepthW), y1: topY, x2: f1(axisX - maxDepthW), y2: botY })
      );

      const bodyH = Math.max(1, P.body.offsetHeight);
      const casts = [];

      if (ctx.surface === 'studio') {
        const chId = (kit.state.route && kit.state.route.arg) || kit.lastText('studio');
        const ch = kit.A.get(chId);
        const ms = ch && kit.A.get(ch.manuscriptId);
        const chs = (ms && ms.chapters) || [];
        const maxW = Math.max(1000, Math.ceil(Math.max(0, ...chs.map(c => c.words || 0)) / 1000) * 1000);
        chs.forEach((c, i) => {
          const frac = chs.length > 1 ? i / (chs.length - 1) : 0.5;
          const y = topY + frac * spanY;
          const depth = clamp((c.words || 0) / maxW, 0.04, 1);
          casts.push({ y, x: axisX - depth * maxDepthW, cur: c.id === chId });
        });
      } else {
        const rightItems = (P.items && P.items.right) || [];
        rightItems.forEach(it => {
          if (it._top == null) return;
          const frac = clamp(it._top / bodyH, 0.02, 0.98);
          const y = topY + frac * spanY;
          const ann = it.id && kit.A.get(it.id);
          const yrs = ann && ann.date ? yearsAgo(ann.date) : 6;
          const depth = clamp(yrs / 16, 0.08, 1);
          casts.push({ y, x: axisX - depth * maxDepthW, cur: false });
        });
      }

      casts.sort((a, b) => a.y - b.y);
      if (casts.length >= 2) {
        const poly = `M${axisX},${f1(casts[0].y)} ` +
          casts.map(c => `L${f1(c.x)},${f1(c.y)}`).join(' ') +
          ` L${axisX},${f1(casts[casts.length - 1].y)} Z`;
        const bed = 'M' + casts.map(c => `${f1(c.x)},${f1(c.y)}`).join(' L');
        s.append(
          svgEl('path', { class: 's-fill', d: poly }),
          svgEl('path', { class: 's-bed', d: bed })
        );
        casts.forEach(c => {
          s.append(svgEl('line', { class: 's-hach', x1: f1(c.x), y1: f1(c.y), x2: f1(c.x - 4), y2: f1(c.y + 2) }));
        });
      }

      casts.forEach(c => {
        s.append(
          svgEl('line', { class: 's-cast', x1: axisX, y1: f1(c.y), x2: f1(c.x), y2: f1(c.y) }),
          svgEl('circle', { class: c.cur ? 's-dot-cur' : 's-dot', cx: f1(c.x), cy: f1(c.y), r: c.cur ? 3 : 2 })
        );
      });

      // Live reading progress sounding cursor
      const curLine = svgEl('line', { class: 's-cur', x1: axisX - maxDepthW - 2, y1: topY, x2: axisX + 4, y2: topY });
      const curTri = svgEl('path', { class: 's-tri', d: `M${axisX + 4},${topY} L${axisX + 9},${topY - 3.5} L${axisX + 9},${topY + 3.5} Z` });
      s.append(curLine, curTri);

      wrap.append(s);
      el.append(wrap);

      const setProg = p => {
        const cp = clamp(p || 0, 0, 1);
        const cy = f1(topY + cp * spanY);
        curLine.setAttribute('y1', cy);
        curLine.setAttribute('y2', cy);
        curTri.setAttribute('d', `M${axisX + 4},${cy} L${axisX + 9},${f1(cy - 3.5)} L${axisX + 9},${f1(cy + 3.5)} Z`);
      };
      setProg(ctx.progress || P.progress || 0);
      P.onProgress = p => setProg(p);
    },
  },

  // ── Place-specific hydrographic accents (zero standing prose) ──
  decorate(main, ctx) {
    const A = kit.A;


    // 1. Your memory (Leadline): sticky engraved yearly marigram at top of index
    if (ctx.surface === 'human-memory') {
      const idx = main.querySelector('.mem-index');
      if (idx && !idx.querySelector('.fs-marigram')) {
        const counts = {};
        const memYears = (A.memories || []).map(m => +(m.date || '').slice(0, 4)).filter(Boolean);
        const lastY = Math.max(now.getFullYear(), ...memYears), firstY = Math.min(lastY - 1, ...memYears);
        for (let y = firstY; y <= lastY; y++) counts[y] = 0;
        (A.memories || []).forEach(m => {
          const y = +(m.date || '').slice(0, 4);
          if (counts[y] != null) counts[y]++;
        });
        const yrs = Object.keys(counts).map(Number);
        const maxC = Math.max(1, ...yrs.map(y => counts[y]));
        const W = 280, H = 32, base = 30;
        const pts = yrs.map((y, i) => [
          f1((i / (yrs.length - 1)) * (W - 12) + 6),
          f1(base - (counts[y] / maxC) * 24),
        ]);
        const fillD = `M6,${base} ` + pts.map(p => `L${p[0]},${p[1]}`).join(' ') + ` L${W - 6},${base} Z`;
        const lineD = 'M' + pts.map(p => `${p[0]},${p[1]}`).join(' L');
        const box = document.createElement('div');
        box.className = 'fs-marigram';
        const s = svgEl('svg', { viewBox: `0 0 ${W} ${H}`, preserveAspectRatio: 'none' });
        s.innerHTML =
          `<path class="mg-fill" d="${fillD}"/>` +
          `<path class="mg-line" d="${lineD}"/>` +
          `<line class="mg-axis" x1="6" y1="${base}" x2="${W - 6}" y2="${base}"/>`;
        const labels = document.createElement('div');
        labels.className = 'fs-mg-yrs';
        labels.innerHTML = `<span>${firstY}</span><span>${lastY}</span>`;
        box.append(s, labels);
        idx.prepend(box);
      }
    }

    // 2. Agents' memory (Reports): Surveyor's Coast header strip above active item
    if (ctx.surface === 'agent-memory') {
      const pane = main.querySelector('.mem-pane');
      const page = main.querySelector('.page.agents');
      if (pane && page && !pane.querySelector('.fs-coast-strip')) {
        const aid = page.dataset.agent || 'claude';
        const ag = A.agent(aid);
        const hyps = (ag && ag.memory && ag.memory.hypotheses) || [];
        const W = 680, H = 112;
        const lights = [
          { id: 'claude', name: 'Claude Code', ch: 'Oc. 12s', x: 130 },
          { id: 'codex', name: 'Codex', ch: 'Iso. 4s', x: 340 },
          { id: 'antigravity', name: 'Antigravity', ch: 'Fl(2+1) 15s', x: 550 },
        ];
        const curLight = lights.find(l => l.id === aid) || lights[0];
        const s = svgEl('svg', { viewBox: `0 0 ${W} ${H}`, preserveAspectRatio: 'xMidYMid meet' });
        let o =
          `<path class="sc-sh2" d="M0 60 Q170 48 340 56 T680 54 V112 H0 Z"/>` +
          `<path class="sc-sh1" d="M0 68 Q170 60 340 66 T680 64 V112 H0 Z"/>` +
          `<path class="sc-arc" d="M${curLight.x - 108} 74 A108 58 0 0 1 ${curLight.x + 108} 74"/>` +
          `<path class="sc-arc" d="M${curLight.x - 68} 74 A68 36 0 0 1 ${curLight.x + 68} 74"/>`;
        // Plot active agent's hypotheses as charted dangers in its sector
        hyps.slice(0, 9).forEach((hp, i) => {
          const c = hp.history && hp.history.length ? hp.history[hp.history.length - 1].confidence : (hp.confidence || 0.5);
          const ang = -150 + (i / Math.max(1, Math.min(8, hyps.length - 1))) * 120;
          const rad = 24 + c * 36;
          const dx = curLight.x + Math.cos(ang * Math.PI / 180) * rad * 1.45;
          const dy = 70 + Math.sin(ang * Math.PI / 180) * rad * 0.85;
          const r = clamp(3.5 + (1 - c) * 7, 3.5, 10);
          const firm = hp.status === 'confirmed';
          const dead = hp.status === 'refuted' || hp.status === 'abandoned';
          if (dead) {
            o += `<path class="sc-wreck" d="M${f1(dx - 4)} ${f1(dy)} H${f1(dx + 4)} M${f1(dx)} ${f1(dy - 3)} V${f1(dy + 3)}"/>`;
          } else {
            o += `<circle class="sc-ring${firm ? ' firm' : ''}" cx="${f1(dx)}" cy="${f1(dy)}" r="${f1(r)}"/>` +
                 `<path class="sc-cross${firm ? ' firm' : ''}" d="M${f1(dx - 2.5)} ${f1(dy)} H${f1(dx + 2.5)} M${f1(dx)} ${f1(dy - 2.5)} V${f1(dy + 2.5)}"/>`;
          }
        });
        // Buff Surveyor's Coast + three interactive lighthouse towers
        o += `<path class="sc-land" d="M0 78 Q150 72 340 77 T680 76 V112 H0 Z"/>`;
        lights.forEach(l => {
          const on = l.id === aid;
          o += `<g class="sc-stn${on ? ' on' : ''}" data-aid="${l.id}" role="button" tabindex="0" aria-label="${l.name}">` +
               `<rect class="sc-hit" x="${l.x - 20}" y="58" width="140" height="46"/>` +
               `<path class="sc-fl${on ? ' on' : ''}" d="M${l.x} 74 L${l.x - 5} 62 L${l.x + 5} 62 Z"/>` +
               `<circle class="sc-tw" cx="${l.x}" cy="75" r="2.8"/>` +
               `<text class="sc-nm" x="${l.x + 8}" y="91">${l.name}</text></g>`;
        });
        s.innerHTML = o;
        s.querySelectorAll('.sc-stn').forEach(g => {
          const target = '#agent-memory/' + g.getAttribute('data-aid');
          g.addEventListener('click', () => kit.go(target));
          g.addEventListener('keydown', e => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); kit.go(target); } });
        });
        const strip = document.createElement('div');
        strip.className = 'fs-coast-strip';
        strip.append(s);
        pane.prepend(strip);
      }
    }

    // 3. Discoveries (Notices): compact cross-bearings fix SVG above witness nodes
    if (ctx.surface === 'discovery') {
      const disc = main.querySelector('.disc');
      const nodesEl = disc && disc.querySelector('.nodes');
      if (disc && nodesEl && !disc.querySelector('.fs-fix-box')) {
        const curId = (kit.state.route && kit.state.route.arg) || null;
        const d = A.get(curId) || A.discoveries[0];
        if (d) {
          const verdicts = kit.store.get('verdicts', {});
          const st = verdicts[d.id] || d.status;
          const W = 520, H = 172, CX = 260, CY = 86, R = 52;
          const s = svgEl('svg', { viewBox: `0 0 ${W} ${H}`, preserveAspectRatio: 'xMidYMid meet' });
          const n = (d.nodes || []).length || 3;
          const hatR = clamp((1 - (d.strength || 0.5)) * 20, 3, 18);
          let o = `<line class="fx-axis" x1="18" y1="${CY}" x2="${CX - R - 18}" y2="${CY}"/>` +
                  `<line class="fx-axis" x1="${CX + R + 18}" y1="${CY}" x2="${W - 18}" y2="${CY}"/>` +
                  `<circle class="fx-sh" cx="${CX}" cy="${CY}" r="${R - 5}"/>` +
                  `<circle class="fx-ring" cx="${CX}" cy="${CY}" r="${R}"/>`;
          for (let deg = 0; deg < 360; deg += 15) {
            const [x1, y1] = polar(CX, CY, R, deg);
            const [x2, y2] = polar(CX, CY, R + (deg % 45 === 0 ? 5 : 2.5), deg);
            o += `<line class="fx-tk" x1="${f1(x1)}" y1="${f1(y1)}" x2="${f1(x2)}" y2="${f1(y2)}"/>`;
          }
          const hatPts = [];
          (d.nodes || []).forEach((nd, i) => {
            const deg = (i * (360 / n) + 35) % 360;
            const [sx, sy] = polar(CX, CY, R + 12, deg);
            const [hx, hy] = polar(CX, CY, hatR, (deg + 90) % 360);
            hatPts.push([hx, hy]);
            const lopCls = st === 'kept' ? ' firm' : st === 'dismissed' ? ' gone' : '';
            o += `<line class="fx-lop${lopCls}" x1="${f1(sx)}" y1="${f1(sy)}" x2="${f1(hx)}" y2="${f1(hy)}"/>` +
                 `<polygon class="fx-isl" points="${f1(sx)},${f1(sy - 5)} ${f1(sx + 5)},${f1(sy + 4)} ${f1(sx - 5)},${f1(sy + 4)}"/>`;
            const anc = sx > CX + 10 ? 'start' : sx < CX - 10 ? 'end' : 'middle';
            const lx = sx + (anc === 'start' ? 10 : anc === 'end' ? -10 : 0);
            const ly = sy + (anc === 'middle' ? (sy < CY ? -10 : 16) : 4);
            o += `<text class="fx-lbl" x="${f1(lx)}" y="${f1(ly)}" text-anchor="${anc}">${i + 1}</text>`;
          });
          if (hatPts.length >= 3) {
            o += `<polygon class="fx-hat ${st}" points="${hatPts.map(p => f1(p[0]) + ',' + f1(p[1])).join(' ')}"/>`;
          }
          if (st === 'kept') {
            o += `<circle cx="${CX}" cy="${CY}" r="3.5" fill="none" stroke="var(--ink)" stroke-width="1.1"/><circle cx="${CX}" cy="${CY}" r="1.2" fill="var(--ink)"/>`;
          }
          s.innerHTML = o;
          const box = document.createElement('div');
          box.className = 'fs-fix-box';
          box.append(s);
          disc.insertBefore(box, nodesEl);
        }
      }
    }
  },
});
