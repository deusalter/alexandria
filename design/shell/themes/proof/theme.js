/* Progressive Proof — theme manifest and slots. Ported from design/directions/01-dither,
   with a paginated press-galley library and night-aware Pixelfield registration. */
(function () {
  const B8 = [0, 32, 8, 40, 2, 34, 10, 42, 48, 16, 56, 24, 50, 18, 58, 26, 12, 44, 4, 36, 14, 46, 6, 38, 60, 28, 52, 20, 62, 30, 54, 22, 3, 35, 11, 43, 1, 33, 9, 41, 51, 19, 59, 27, 49, 17, 57, 25, 15, 47, 7, 39, 13, 45, 5, 37, 63, 31, 55, 23, 61, 29, 53, 21].map(v => (v + .5) / 64);
  const bayer = (x, y) => B8[(y & 7) * 8 + (x & 7)];
  const tok = (name, fb) => getComputedStyle(document.documentElement).getPropertyValue(name).trim() || fb;
  const ink = () => tok('--p-her', '#2337F0');
  const ROMAN = ['I', 'II', 'III', 'IV', 'V', 'VI', 'VII', 'VIII'];

  // Register Pixelfield with a dynamic URL so night mode opens its dark plate (?theme=night).
  // js/graph.js skips any id already registered by a theme, preserving this dynamic registration.
  AX.registerGraph('pixelfield', {
    name: 'Pixelfield',
    url: '../graphs/pixelfield/index.html?embed=1&hosted=1',
    embed: true,
    compose: (G, a) => G.plan(a, 'isolate'),
    refusal: { verb: 'ink', target: null, params: { ink: 'gold' } },
    reasons: {
      claude: 'The rest thinned; the motif framed.',
      codex: 'Its three bridges, framed and counted.',
      antigravity: 'Gathered, masked, and inked in gold.',
    },
  });
  Object.defineProperty(AX.GRAPHS.pixelfield, 'url', {
    configurable: true,
    enumerable: true,
    get() {
      const night = document.documentElement.dataset.light === 'night';
      return '../graphs/pixelfield/index.html?embed=1&hosted=1' + (night ? '&theme=night' : '');
    },
  });

  function bar(c, w, tone, solidTo) {
    const W = 37, H = 6; c.width = W; c.height = H;
    const g = c.getContext('2d'); g.clearRect(0, 0, W, H); g.fillStyle = ink();
    const len = Math.max(3, Math.round(W * w));
    for (let x = 0; x < len; x++) for (let y = 0; y < H; y++) if (x < solidTo * len ? true : bayer(x, y) < tone) g.fillRect(x, y, 1, 1);
  }

  function titleMetrics(small) {
    const s = Math.min(AX.scale || 1, 1.3);
    if (small) {
      const size = innerWidth <= 1160 ? 32 : Math.round(38 * s);
      return { size, cell: 2, pad: 2 };
    }
    if (innerWidth <= 1160) return { size: 50, cell: 2, pad: 3 };
    if (innerWidth <= 1360) return { size: 62, cell: 2, pad: 4 };
    if (innerWidth <= 1680) return { size: 76, cell: 3, pad: 5 };
    return { size: Math.round(78 * s), cell: 3, pad: 6 };
  }

  // Deterministic screen threshold per voice: Bayer for press/blue, dots/diagonal/checker for the three machines.
  function screenThresh(mode, cx, cy) {
    if (mode === 'claude') {
      const dx = (cx % 3) - 1, dy = (cy % 3) - 1;
      return Math.min(0.92, (dx * dx + dy * dy) / 2.6 + 0.08);
    }
    if (mode === 'codex') {
      const d = Math.abs(((cx + cy) % 4) - 1.5) / 1.5;
      return 0.08 + d * 0.82;
    }
    if (mode === 'antigravity') {
      return ((cx ^ cy) & 1) ? 0.22 : 0.72;
    }
    return bayer(cx, cy) * .92 + .04;
  }

  function ditherTitle(h1) {
    // Her memory is the H separation alone: continuous tone, never dithered by a machine.
    if (h1.closest('.page.memory.her')) return;
    const text = h1.dataset.text || h1.textContent; if (!text) return;
    const ep = h1.querySelector('.ep');
    const small = !!h1.closest('.graph-bar');
    const agPage = h1.closest('.page.memory.agents');
    const mode = agPage ? (agPage.dataset.agent || 'claude') : 'bayer';
    const { size, cell, pad } = titleMetrics(small);
    const key = `${size}:${cell}:${mode}:${document.documentElement.dataset.light || 'day'}`;
    if (h1.dataset.ditherKey === key && h1.querySelector('canvas')) return;
    h1.dataset.ditherKey = key;
    const fill = agPage
      ? (getComputedStyle(agPage).getPropertyValue('--am-hi').trim() || tok('--s-' + mode, '#FF7A59'))
      : ink();
    document.fonts.load(`400 ${size}px Newsreader`).then(() => {
      if (!h1.isConnected || h1.dataset.ditherKey !== key) return;
      const m = document.createElement('canvas').getContext('2d'); m.font = `400 ${size}px Newsreader`;
      const W = Math.ceil(m.measureText(text).width) + pad * 2, H = Math.ceil(size * 1.05);
      const src = document.createElement('canvas'); src.width = W; src.height = H;
      const s = src.getContext('2d'); s.font = `400 ${size}px Newsreader`; s.fillStyle = '#000'; s.textBaseline = 'alphabetic'; s.fillText(text, pad, size * .86);
      const data = s.getImageData(0, 0, W, H).data;
      const out = document.createElement('canvas'); const dpr = devicePixelRatio || 1;
      out.width = Math.round(W * dpr); out.height = Math.round(H * dpr); out.style.width = W + 'px'; out.style.height = H + 'px';
      const o = out.getContext('2d'); o.scale(dpr, dpr); o.fillStyle = fill;
      for (let y = 0, cy = 0; y < H; y += cell, cy++) for (let x = 0, cx = 0; x < W; x += cell, cx++) {
        let a = 0, n = 0; for (let yy = y; yy < Math.min(H, y + cell); yy++) for (let xx = x; xx < Math.min(W, x + cell); xx++) { a += data[(yy * W + xx) * 4 + 3]; n++; }
        if (a / n / 255 > screenThresh(mode, cx, cy)) o.fillRect(x, y, cell, cell);
      }
      h1.textContent = ''; const sr = document.createElement('span'); sr.className = 'sr'; sr.textContent = text;
      h1.append(sr, out); if (ep) h1.append(ep);
      h1.style.display = 'flex'; h1.style.alignItems = 'flex-end'; h1.style.gap = '14px';
    });
  }

  let resizeTimer = null;
  addEventListener('resize', () => {
    if (document.documentElement.dataset.theme !== 'proof') return;
    clearTimeout(resizeTimer);
    resizeTimer = setTimeout(() => {
      document.querySelectorAll('#main .place-title').forEach(ditherTitle);
    }, 120);
  });

  function fore(c, p) {
    const W = 23, H = Math.max(40, Math.round((innerHeight - 104) / 2));
    c.width = W; c.height = H;
    const g = c.getContext('2d'); g.clearRect(0, 0, W, H); g.fillStyle = ink();
    const cell = Math.max(1, Math.round(6 - p * 5));
    for (let y = 0; y < H; y += cell) for (let x = 0; x < W; x += cell) {
      const v = y / H; // white-out at the horizon, sea below, a dark headland near the foot
      let t = v < .35 ? .08 + v * .3 : v < .38 ? .9 : .25 + .35 * Math.sin(x * .7 + y * .21) * Math.sin(y * .05) + (v - .38) * .5;
      if (v > .78 && x < W * (.3 + .4 * Math.sin(y * .03))) t = .92;
      if (t > bayer(x / cell, y / cell)) g.fillRect(x, y, cell, cell);
    }
  }

  AX.theme({
    id: 'proof', name: 'Progressive Proof', short: 'Proof', origin: '01-dither',
    tagline: 'A press sheet in pen blue and three risograph spot drums; each machine prints through its own screen and face.',
    conditions: ['day', 'night'], conditionNames: { day: 'positive', night: 'negative' },
    epithets: { library: 'galley 1', reader: 'sig. 2', studio: 'sig. 3', 'human-memory': 'sig. 4', 'agent-memory': 'sig. 5', discovery: 'sig. 6', graph: 'sig. 7' },
    manuscriptsOnShelf: true,
    swatch: { ground: '#E9E9E3', leaf: '#E9E9E3', ink: '#22232A', accent: '#2337F0', chips: ['#E9E9E3', '#2337F0', '#E03516'] },
    graph: 'pixelfield',
    reading: 'The book is printed in carbon. Her hand is pen blue — continuous tone, never dithered, including her memory. Each machine prints in its own risograph spot ink, screen, and typeface: Claude Code in vermilion halftone dots and Redaction serif, Codex in teal diagonal lines and Commit Mono, Antigravity in plum cross-dither and Space Grotesk. Inferred lines carry each machine’s own underscore (dotted, dashed, doubled). In the galley, a book’s bar is as long as the book and as dense as how far she has read it; whole rows pack cleanly onto numbered sheets. The strip at the right edge of the reader resolves as she reads.',
    slots: {
      shelf(el, ctx, AX) {
        const sheet = document.createElement('div'); sheet.className = 'p-sheet';
        const g = document.createElement('div'); g.className = 'p-galley';
        const pager = document.createElement('div'); pager.className = 'p-pager'; pager.hidden = true;
        sheet.append(g, pager);
        el.append(sheet);

        const items = AX.A.manuscripts.map(m => ({
          id: m.id, title: m.title, author: 'hers',
          pages: m.words / 300, progress: m.words / m.targetWords, mine: true,
        })).concat(ctx.works);

        const rows = {};
        const rowList = items.map(w => {
          const r = document.createElement('button');
          r.type = 'button';
          r.className = 'p-row' + (w.mine ? ' mine' : '');
          const cv = document.createElement('canvas');
          bar(cv, Math.min(1, (w.pages || 200) / 726), .1 + .9 * (w.progress || 0), w.timesRead > 1 ? 1 : 0);
          const t = document.createElement('span'); t.className = 'pt';
          t.innerHTML = AX.esc(w.short || w.title) + '<i>' + AX.esc(w.mine ? 'hers' : (w.authorSort || '').split(',')[0]) + '</i>';
          r.title = w.title + (w.author && !w.mine ? ' — ' + w.author : '');
          r.append(cv, t);
          r.onclick = () => curCtx.select(w.id);
          r.ondblclick = () => curCtx.open(w.id);
          rows[w.id] = r;
          return { w, r };
        });

        let curCtx = ctx;
        let pages = []; // each page is an array of columns; each column is an array of { w, r }
        let pageOf = {};
        let curPage = 0;
        let lastDims = '';

        function colCount(width) {
          if (width < 1140) return 3;
          if (width < 1820) return 4;
          return 5;
        }

        function balanceIntoCols(slice, heights, cols, maxH) {
          // Distribute a slice evenly across cols when all items fit within maxH.
          const totalH = slice.reduce((a, it) => a + heights.get(it.w.id), 0);
          const target = totalH / cols;
          const out = Array.from({ length: cols }, () => []);
          let c = 0, acc = 0;
          for (let i = 0; i < slice.length; i++) {
            const it = slice[i];
            const h = heights.get(it.w.id);
            const remItems = slice.length - i;
            const remCols = cols - c;
            if (c < cols - 1 && out[c].length > 0 && (acc + h > maxH || (acc + h * 0.5 > target && remItems >= remCols))) {
              c++; acc = 0;
            }
            out[c].push(it);
            acc += h;
          }
          // Verify no column overflows maxH; if any does, caller falls back to greedy.
          for (let k = 0; k < cols; k++) {
            const ch = out[k].reduce((a, it) => a + heights.get(it.w.id), 0);
            if (ch > maxH + 0.5) return null;
          }
          return out;
        }

        function packPages(heights, cols, availH) {
          const allPages = [];
          let idx = 0;
          while (idx < rowList.length) {
            const pageCols = Array.from({ length: cols }, () => []);
            const startIdx = idx;
            for (let c = 0; c < cols && idx < rowList.length; c++) {
              let h = 0;
              while (idx < rowList.length) {
                const ih = heights.get(rowList[idx].w.id);
                if (pageCols[c].length > 0 && h + ih > availH) break;
                pageCols[c].push(rowList[idx]);
                h += ih;
                idx++;
              }
            }
            // If this is the last page (or only page), rebalance its items cleanly across all columns.
            if (idx >= rowList.length) {
              const balanced = balanceIntoCols(rowList.slice(startIdx), heights, cols, availH);
              allPages.push(balanced || pageCols);
            } else {
              allPages.push(pageCols);
            }
          }
          return allPages;
        }

        function renderPage(pi) {
          if (!pages.length) return;
          curPage = Math.max(0, Math.min(pages.length - 1, pi));
          g.innerHTML = '';
          const pageCols = pages[curPage];
          pageCols.forEach(slice => {
            const col = document.createElement('div'); col.className = 'p-col';
            const hd = document.createElement('div'); hd.className = 'p-colhead';
            const first = slice.find(it => it.w.authorSort);
            const last = slice.length ? slice[slice.length - 1].w : null;
            hd.textContent = curCtx.sort === 'author' && first && last && last.authorSort
              ? `${first.w.authorSort.split(',')[0]} – ${last.authorSort.split(',')[0]}`
              : '';
            col.append(hd);
            slice.forEach(it => col.append(it.r));
            g.append(col);
          });
          renderPager();
          applyMarks();
        }

        function renderPager() {
          pager.innerHTML = '';
          if (pages.length <= 1) { pager.hidden = true; return; }
          pager.hidden = false;
          const prev = document.createElement('button');
          prev.type = 'button'; prev.className = 'p-pg'; prev.textContent = '‹';
          prev.setAttribute('aria-label', 'Previous sheet');
          prev.disabled = curPage <= 0;
          prev.onclick = () => renderPage(curPage - 1);
          pager.append(prev);
          pages.forEach((colsArr, idx) => {
            const b = document.createElement('button');
            b.type = 'button';
            b.className = 'p-pg' + (idx === curPage ? ' on' : '');
            b.textContent = 'Sheet ' + (ROMAN[idx] || (idx + 1));
            b.setAttribute('aria-current', idx === curPage ? 'page' : 'false');
            if (curCtx.matches) {
              const has = colsArr.some(col => col.some(it => curCtx.matches.has(it.w.id)));
              if (has) b.classList.add('has-match');
            }
            b.onclick = () => renderPage(idx);
            pager.append(b);
          });
          const next = document.createElement('button');
          next.type = 'button'; next.className = 'p-pg'; next.textContent = '›';
          next.setAttribute('aria-label', 'Next sheet');
          next.disabled = curPage >= pages.length - 1;
          next.onclick = () => renderPage(curPage + 1);
          pager.append(next);
        }

        function applyMarks() {
          for (const id in rows) {
            rows[id].classList.toggle('on', id === curCtx.selected);
            rows[id].classList.toggle('dim', !!(curCtx.matches && !curCtx.matches.has(id)));
          }
        }

        function paginate(force) {
          if (!el.isConnected) return;
          const W = el.clientWidth || innerWidth;
          const H = el.clientHeight;
          if (!W || !H) return;
          const cols = colCount(W);
          const dimKey = `${Math.round(W)}x${Math.round(H)}:${cols}:${AX.scale || 1}`;
          if (!force && dimKey === lastDims && pages.length) return;
          lastDims = dimKey;

          g.style.gridTemplateColumns = `repeat(${cols}, minmax(0, 1fr))`;

          // Measure exact rendered row heights and column head height in the real column width.
          pager.hidden = true;
          g.innerHTML = '';
          const measCol = document.createElement('div'); measCol.className = 'p-col';
          const measHd = document.createElement('div'); measHd.className = 'p-colhead';
          measCol.append(measHd);
          rowList.forEach(it => measCol.append(it.r));
          g.append(measCol);

          const gCS = getComputedStyle(g);
          const padY = (parseFloat(gCS.paddingTop) || 0) + (parseFloat(gCS.paddingBottom) || 0);
          const hdCS = getComputedStyle(measHd);
          const hdH = measHd.getBoundingClientRect().height + (parseFloat(hdCS.marginBottom) || 0);
          const heights = new Map();
          rowList.forEach(it => heights.set(it.w.id, it.r.getBoundingClientRect().height));

          // First check whether all 95 items fit cleanly on a single sheet with zero pager.
          const fullAvailH = Math.max(80, H - padY - hdH - 2);
          const oneSheet = packPages(heights, cols, fullAvailH);
          if (oneSheet.length <= 1) {
            pages = oneSheet;
          } else {
            // Reserve exact space for the press-sheet pager so not a single bottom row is ever sliced.
            pager.hidden = false;
            pager.innerHTML = '<button type="button" class="p-pg">Sheet I</button>';
            const pagerH = pager.getBoundingClientRect().height || 40;
            const pagedAvailH = Math.max(80, H - pagerH - padY - hdH - 4);
            pages = packPages(heights, cols, pagedAvailH);
          }

          pageOf = {};
          pages.forEach((colsArr, pi) => colsArr.forEach(col => col.forEach(it => { pageOf[it.w.id] = pi; })));
          const selPage = pageOf[curCtx.selected];
          renderPage(selPage != null ? selPage : 0);
        }

        // Wheel smoothly turns press sheets when paginated.
        let wheelLock = 0;
        g.addEventListener('wheel', e => {
          if (pages.length <= 1) return;
          const now = performance.now();
          if (now < wheelLock) return;
          if (e.deltaY > 12 && curPage < pages.length - 1) {
            e.preventDefault(); wheelLock = now + 260; renderPage(curPage + 1);
          } else if (e.deltaY < -12 && curPage > 0) {
            e.preventDefault(); wheelLock = now + 260; renderPage(curPage - 1);
          }
        }, { passive: false });

        function update(c) {
          const prevSel = curCtx.selected;
          curCtx = c;
          if (!pages.length) { paginate(true); return; }
          const selPage = pageOf[c.selected];
          if (selPage != null && selPage !== curPage && (c.selected !== prevSel || !c.matches)) {
            renderPage(selPage);
            return;
          }
          if (c.matches && pages.length > 1) {
            const curHas = pages[curPage].some(col => col.some(it => c.matches.has(it.w.id)));
            if (!curHas) {
              const firstMatch = pages.findIndex(colsArr => colsArr.some(col => col.some(it => c.matches.has(it.w.id))));
              if (firstMatch >= 0 && firstMatch !== curPage) { renderPage(firstMatch); return; }
            }
          }
          renderPager();
          applyMarks();
        }

        el._update = update;
        paginate(true);
        if (document.fonts && document.fonts.status !== 'loaded') {
          document.fonts.ready.then(() => { if (el.isConnected) paginate(true); });
        }
        if (typeof ResizeObserver !== 'undefined') {
          let raf = 0;
          const ro = new ResizeObserver(() => {
            if (!el.isConnected) { ro.disconnect(); return; }
            cancelAnimationFrame(raf);
            raf = requestAnimationFrame(() => paginate(false));
          });
          ro.observe(el);
        }
      },
      ornament(el) {
        [[4, 56, 't'], ['r', 56, 't'], [4, 'b', 'b'], ['r', 'b', 'b']].forEach(([x, y, pos]) => {
          const m = document.createElement('i'); m.className = 'p-reg ' + pos;
          if (x === 'r') m.style.right = '4px'; else m.style.left = x + 'px';
          if (y === 'b') m.style.bottom = '4px'; else m.style.top = y + 'px';
          el.append(m);
        });
      },
      furniture(el, ctx) {
        const P = ctx.page; if (!P) return;
        const c = document.createElement('canvas'); c.className = 'p-fore'; el.append(c);
        const draw = p => { fore(c, p); };
        draw(P.progress || 0);
        P.onProgress = p => requestAnimationFrame(() => draw(p));
      },
    },
    decorate(main) {
      main.querySelectorAll('.place-title').forEach(ditherTitle);
    },
  });
})();
