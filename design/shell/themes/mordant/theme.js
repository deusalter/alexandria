/* Mordant — theme manifest and slots. Ported from design/directions/04-illuminated. */
(function () {
  const PIG = ['#E0A92E', '#B8324A', '#2D5FA8', '#2F7F62', '#C2491F'];
  const rnd = s => () => { s = (s * 16807) % 2147483647; return (s - 1) / 2147483646; };
  const NS = 'http://www.w3.org/2000/svg';
  const svg = (tag, attrs) => { const e = document.createElementNS(NS, tag); for (const k in attrs) e.setAttribute(k, attrs[k]); return e; };
  const hexRgb = hex => { const h = (hex || '#777777').replace('#', ''); const full = h.length === 3 ? h.split('').map(c => c + c).join('') : h; const n = parseInt(full, 16); return [n >> 16 & 255, n >> 8 & 255, n & 255]; };
  const rgbHex = c => '#' + c.map(v => Math.round(Math.max(0, Math.min(255, v))).toString(16).padStart(2, '0')).join('');
  const relLum = c => { const f = v => { v /= 255; return v <= .03928 ? v / 12.92 : Math.pow((v + .055) / 1.055, 2.4); }; return .2126 * f(c[0]) + .7152 * f(c[1]) + .0722 * f(c[2]); };
  const cRatio = (a, b) => { const x = relLum(a), y = relLum(b); return (Math.max(x, y) + .05) / (Math.min(x, y) + .05); };
  const SPINE_LIGHT = [243, 237, 221], SPINE_DARK = [36, 32, 28];
  // Pick the higher-contrast ink (light or dark); if a mid-tone cloth still falls under 4.5:1,
  // nudge its shade slightly along the same hue until the spine title clears 4.5:1 cleanly.
  function spineInk(hex) {
    let c = hexRgb(hex);
    const rL = cRatio(c, SPINE_LIGHT), rD = cRatio(c, SPINE_DARK);
    const light = rD > rL;
    const ink = light ? SPINE_DARK : SPINE_LIGHT;
    if (Math.max(rL, rD) < 4.65) {
      const target = light ? [255, 250, 240] : [18, 15, 13];
      for (let t = .05; t <= .6; t += .04) {
        const m = c.map((v, i) => v + (target[i] - v) * t);
        if (cRatio(m, ink) >= 4.7) { c = m; break; }
      }
    }
    return { bg: rgbHex(c), light };
  }

  AX.theme({
    id: 'mordant', name: 'Mordant', origin: '04-illuminated',
    tagline: 'Damp paper and a living plant; whose words they are is told by how they were printed.',
    conditions: ['day', 'night'], conditionNames: { day: 'the impression', night: 'the plate' },
    epithets: { library: 'the bed', 'human-memory': 'the roots', 'agent-memory': 'the baths', discovery: 'the grafts', graph: 'the plant' },
    swatch: { ground: '#F3EDDD', leaf: '#F3EDDD', ink: '#24201C', accent: '#A93E19', chips: ['#F3EDDD', '#274764', '#A93E19'] },
    graph: 'mordant-plant',
    reading: 'The book is set in type. Her words stand in relief, in earth ink, on the right. An agent’s words are white letters bitten out of its own ground: Prussian and stippled for Claude Code, green-black and ruled for Codex, madder and blotted for Antigravity. A dotted edge is an inference. On the shelf, what grows from a spine is how much she has marked it.',
    slots: {
      // The bed: spines in the order they were planted, growth from each as she has marked it.
      shelf(el, ctx, AX) {
        const S = AX.scale || 1;                    // grows the whole bed on a large monitor
        const bed = document.createElement('div'); bed.className = 'm-bed';
        const row = document.createElement('div'); row.className = 'm-bed-row';
        bed.append(row); el.append(bed);
        const CUE = Math.round(100 * S);            // width of the cut edge at either end
        const PLANT = 96 * S, BASE = 46 * S, LIFT = 14 * S;
        // the tallest spine leaves room above it for its plant and for being lifted
        const maxSpine = Math.max(150, el.clientHeight - BASE - PLANT - LIFT - 10);
        const spines = {}, labels = {};
        const items = ctx.works.concat(AX.A.manuscripts.map(m => ({ id: m.id, title: m.title, short: m.title, heightMm: 240, spineMm: 34, spineColor: '#9a5a2c', annotationCount: 0, acquired: m.started, mine: true })));
        // the three great atlases stand taller, but not so tall that everything else is dwarfed
        const soft = mm => mm > 250 ? 250 + (mm - 250) * .4 : mm;
        const maxH = Math.max(...items.map(w => soft(w.heightMm || 200)));
        items.forEach((w, i) => {
          const d = document.createElement('div');
          const si = spineInk(w.spineColor || '#777777');
          d.className = 'm-spine' + (si.light ? ' light' : '');
          d.style.height = Math.round(soft(w.heightMm || 200) / maxH * maxSpine) + 'px';
          d.style.width = Math.round(Math.max(22, (w.spineMm || 20) * .95) * S) + 'px';
          d.style.background = si.bg;
          d.title = w.title + (w.author ? ' — ' + w.author : '');
          const s = document.createElement('span'); s.textContent = w.short || w.title; d.append(s);
          d.style.transform = 'rotate(180deg)';
          d.onclick = () => ctx.select(w.id); d.ondblclick = () => ctx.open(w.id);
          row.append(d); spines[w.id] = d; labels[w.id] = s;
        });
        // Every title whole: one line; else two lines across a wide spine; else a little smaller;
        // else a taller spine (its plant still fits); last, a spine wide enough for two lines. Never an ellipsis.
        const FS = 13 * S, MIN = 11.5 * S, LH = 1.14, PADL = 16 * S, PADW = 5 * S;
        function fit(d, s) {
          let H = d.offsetHeight, W = d.offsetWidth;
          const one = fs => { s.style.fontSize = fs + 'px'; s.style.whiteSpace = 'nowrap'; s.style.width = 'auto'; return s.offsetWidth; };
          const two = (fs, L) => {
            s.style.fontSize = fs + 'px'; s.style.whiteSpace = 'normal'; s.style.width = L + 'px';
            return s.scrollWidth <= L + .5 && s.offsetHeight <= 2 * fs * LH + 1;
          };
          for (let fs = FS; fs >= MIN - .01; fs -= .5 * S) {
            if (one(fs) <= H - PADL) return;
            if (W - PADW >= 2 * fs * LH && two(fs, H - PADL)) return;
          }
          const tw = one(MIN);
          if (tw + PADL <= maxSpine) { d.style.height = Math.ceil(tw + PADL) + 'px'; return; }
          H = maxSpine; d.style.height = H + 'px';
          W = Math.ceil(2 * MIN * LH + PADW); d.style.width = Math.max(W, d.offsetWidth) + 'px';
          two(MIN, H - PADL);
        }
        const g = svg('svg', { class: 'm-growth' }); row.append(g);
        const ground = document.createElement('div'); ground.className = 'm-ground'; row.append(ground);
        const fonts = document.fonts ? Promise.all([document.fonts.load(FS + 'px "Libre Caslon Text"'), document.fonts.load('italic 13px "Alegreya"')]).catch(() => {}) : Promise.resolve();
        fonts.then(() => requestAnimationFrame(() => {
          for (const id in spines) fit(spines[id], labels[id]);
          g.setAttribute('width', row.scrollWidth); g.setAttribute('height', row.clientHeight);
          let lastYear = null, lastX = -99;
          items.forEach((w, i) => {
            const d = spines[w.id]; const x = d.offsetLeft + d.offsetWidth / 2, top = d.offsetTop;
            const y = (w.acquired || '').slice(0, 4);
            if (y !== lastYear && d.offsetLeft - lastX > 46 * S) { lastYear = y; lastX = d.offsetLeft; const yl = document.createElement('div'); yl.className = 'm-year'; yl.style.left = d.offsetLeft + 'px'; yl.textContent = y; row.append(yl); }
            const n = Math.min(5, Math.ceil(Math.log2((w.annotationCount || 0) + 1) / 1.6));
            const R = rnd(i * 977 + 13);
            for (let s = 0; s < n; s++) {
              const len = (22 + R() * 52 + Math.min(w.annotationCount || 0, 132) / 6) * S, dx = (R() - .5) * 60 * S;
              const x1 = x + (R() - .5) * d.offsetWidth * .6, x2 = x1 + dx, y2 = top - len;
              g.append(svg('path', { d: `M${x1},${top} C${x1},${top - len * .5} ${x2 - dx * .3},${y2 + len * .3} ${x2},${y2}`, class: 'm-stem', 'stroke-width': 1.3 * S, fill: 'none', opacity: .85 }));
              const leaves = 2 + Math.floor(R() * 3);
              for (let l = 0; l < leaves; l++) {
                const t = .35 + l / leaves * .65, lx = x1 + (x2 - x1) * t * t, ly = top - len * t;
                g.append(svg('ellipse', { cx: lx + (l % 2 ? 6 : -6) * S, cy: ly, rx: 6.5 * S, ry: 3.2 * S, fill: PIG[(i + s + l) % 5], opacity: .78, transform: `rotate(${l % 2 ? -30 : 30} ${lx} ${ly})` }));
              }
              if (w.timesRead > 1) g.append(svg('circle', { cx: x2, cy: y2, r: 4.5 * S, fill: PIG[4], opacity: .9 }));
            }
          });
          update(ctx, true); edges();
        }));
        // the cut edges say there is more, and how much; a click carries the bed one screenful along
        const reduce = () => matchMedia('(prefers-reduced-motion: reduce)').matches;
        const screenful = () => Math.max(120, bed.clientWidth - 2 * CUE - 24);
        const more = side => {
          const b = document.createElement('button'); b.type = 'button'; b.className = 'm-more ' + side; b.hidden = true;
          b.onclick = () => bed.scrollBy({ left: (side === 'r' ? 1 : -1) * screenful(), behavior: reduce() ? 'auto' : 'smooth' });
          el.append(b); return b;
        };
        const mr = more('r'), ml = more('l');
        // a spine counts as beyond the edge when its middle lies under the cut edge or past it
        const edges = () => {
          const L = bed.scrollLeft, R = L + bed.clientWidth;
          let nl = 0, nr = 0;
          for (const id in spines) { const d = spines[id], c = d.offsetLeft + d.offsetWidth / 2; if (c > R - CUE) nr++; else if (c < L + CUE) nl++; }
          mr.hidden = !nr; ml.hidden = !nl;
          // a year that falls under a cut edge waits there rather than run into its words
          row.querySelectorAll('.m-year').forEach(y => { const x = y.offsetLeft; y.style.visibility = (nr && x > R - CUE - 20 * S) || (nl && x < L + CUE + 20 * S) ? 'hidden' : ''; });
          mr.textContent = nr + ' more ›'; ml.textContent = '‹ ' + nl + ' earlier';
          mr.setAttribute('aria-label', nr + ' more books further along'); ml.setAttribute('aria-label', nl + ' earlier books');
        };
        bed.addEventListener('scroll', edges, { passive: true });
        new ResizeObserver(edges).observe(bed);
        // the wheel carries the bed sideways, until it can go no further
        bed.addEventListener('wheel', e => {
          if (e.ctrlKey || Math.abs(e.deltaY) <= Math.abs(e.deltaX)) return;
          const d = e.deltaY * (e.deltaMode === 1 ? 32 : e.deltaMode === 2 ? screenful() : 1);
          const max = bed.scrollWidth - bed.clientWidth;
          if ((d > 0 && bed.scrollLeft >= max - 1) || (d < 0 && bed.scrollLeft <= 0)) return;
          bed.scrollLeft += d; e.preventDefault();
        }, { passive: false });
        // the chosen spine is lifted, drawn at full strength even when Find does not match it, and brought clear of the edges
        function update(c, first) {
          for (const id in spines) {
            const on = id === c.selected;
            spines[id].classList.toggle('on', on); spines[id].classList.toggle('dim', !on && !!(c.matches && !c.matches.has(id)));
            spines[id].style.transform = 'rotate(180deg)' + (on ? ` translateY(${LIFT}px)` : '');
          }
          const on = spines[c.selected]; if (!on) return;
          const a = on.offsetLeft, b = a + on.offsetWidth, L = bed.scrollLeft + CUE, R = bed.scrollLeft + bed.clientWidth - CUE;
          if (a < L || b > R) bed.scrollTo({ left: a + on.offsetWidth / 2 - bed.clientWidth / 2, behavior: first || reduce() ? 'auto' : 'smooth' });
        }
        el._update = c => update(c);
      },
      // Watercolour washes pooled at the sheet's edges; never under the text.
      ornament(el, ctx) {
        if (ctx.surface === 'graph' || ctx.surface === 'agent-memory') return;
        const s = svg('svg', { width: '100%', height: '100%', style: 'position:absolute;inset:0' });
        const f = svg('filter', { id: 'm-wash', x: '-30%', y: '-30%', width: '160%', height: '160%' });
        f.append(svg('feTurbulence', { type: 'fractalNoise', baseFrequency: '.012', numOctaves: '3', seed: '7' }), svg('feDisplacementMap', { in: 'SourceGraphic', scale: '90' }), svg('feGaussianBlur', { stdDeviation: '2' }));
        s.append(f);
        const night = ctx.light === 'night';
        const spots = ctx.surface === 'reader' || ctx.surface === 'studio'
          ? [[-60, 1040, 190, 0], [1680, -40, 170, 1], [1660, 1060, 120, 3]]
          : [[-80, -60, 220, 0], [1700, 1080, 240, 1], [-40, 1100, 160, 2], [1640, 80, 120, 3]];
        spots.forEach(([x, y, r, k]) => {
          const W = innerWidth / 1600, H = innerHeight / 1000;
          s.append(svg('circle', { cx: x * W, cy: y * H, r, fill: PIG[k], opacity: night ? .12 : .2, filter: 'url(#m-wash)' }));
          s.append(svg('circle', { cx: x * W + 30, cy: y * H - 20, r: r * .55, fill: PIG[(k + 2) % 5], opacity: night ? .08 : .14, filter: 'url(#m-wash)' }));
        });
        el.append(s);
      },
      // Page furniture: one vine down the outside of her margin, a leaf at every note she wrote.
      furniture(el, ctx) {
        const P = ctx.page; if (!P || !P.items) return;
        const pageR = P.page.getBoundingClientRect(), bodyR = P.body.getBoundingClientRect(), rightR = P.right.getBoundingClientRect();
        // the page may be drawn zoomed on a large monitor (--ax-scale): rects come back zoomed, offsets do not
        const z = parseFloat(getComputedStyle(P.body).zoom) || 1;
        const marginRight = rightR.right - pageR.left;
        const room = pageR.width - marginRight;
        // On a very narrow viewport (e.g. 1024 Reader) there is no outside gutter for the vine without touching text.
        if (room < 22 * z) return;
        const padIn = 12 * z, padOut = 10 * z;
        const x0 = Math.min(marginRight + padIn, pageR.width - padOut);
        const sway = Math.min(11 * z, Math.max(2, Math.min(x0 - marginRight - 4 * z, pageR.width - x0 - 4 * z)));
        const top = bodyR.top - pageR.top, H = P.body.offsetHeight * z;
        const g = svg('svg', { class: 'm-vine', width: pageR.width, height: top + H + 40 });
        const R = rnd(42);
        let d = `M${x0},${top}`; const step = 140 * z;
        for (let y = top; y < top + H; y += step) d += ` S${x0 + (R() - .5) * 2 * sway},${y + step * .5} ${x0 + (R() - .5) * sway},${y + step}`;
        const night = ctx.light === 'night';
        g.append(svg('path', { d, stroke: night ? '#cdb48e' : '#3B2416', 'stroke-width': 1.6 * z, fill: 'none', opacity: .8 }));
        (P.items.right || []).forEach((it, i) => {
          if (it._top == null) return; const y = top + (it._top + 10) * z;
          const reach = Math.min(14 * z, Math.max(6 * z, x0 - marginRight - 2 * z));
          g.append(svg('path', { d: `M${x0},${y + 18 * z} Q${x0 - reach * .3},${y + 4 * z} ${x0 - reach},${y}`, stroke: night ? '#cdb48e' : '#3B2416', 'stroke-width': 1 * z, fill: 'none' }));
          if (pageR.width - x0 >= 12 * z) {
            g.append(svg('ellipse', { cx: x0 + 7 * z, cy: y + 6 * z, rx: 7 * z, ry: 3.4 * z, fill: PIG[i % 5], opacity: .8, transform: `rotate(-28 ${x0 + 7 * z} ${y + 6 * z})` }));
          }
        });
        // the crown at the head of the reading: one flower per reading of this book, kept clear of the window edge
        const n = 5;
        const cMax = pageR.width - 10 * z;
        const cSpan = Math.min(72 * z, Math.max(36 * z, room * 1.4));
        const cStart = Math.min(x0 - cSpan * .55, cMax - cSpan);
        for (let k = 0; k < n; k++) {
          const cx = cStart + k * (cSpan / (n - 1)), cy = top + (28 - (k % 2) * 16) * z;
          g.append(svg('path', { d: `M${x0},${top + 58 * z} Q${x0 - 6 * z},${top + 38 * z} ${cx},${cy}`, stroke: night ? '#cdb48e' : '#3B2416', 'stroke-width': 1 * z, fill: 'none' }));
          g.append(svg('circle', { cx, cy, r: (6 + (k % 3) * 2) * z, fill: PIG[k], opacity: .75 }));
        }
        el.append(g);
      },
    },
  });
})();
