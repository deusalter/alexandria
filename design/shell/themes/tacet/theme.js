/* TACET — theme manifest, graph registration, and slots. Ported from design/directions/11-score. */
(function () {
  'use strict';
  const NS = 'http://www.w3.org/2000/svg';
  const GID = 'tacet-score';

  function svg(tag, attrs, parent) {
    const e = document.createElementNS(NS, tag);
    if (attrs) for (const k in attrs) e.setAttribute(k, attrs[k]);
    if (parent) parent.appendChild(e);
    return e;
  }

  // Registered with the skeleton before the shell builds the Graph place.
  AX.registerGraph(GID, {
    name: 'Full score',
    url: '../directions/11-score/index.html#graph?hud=0',
    hide: '#spine, #marks, #directions',
    css: '#stage { inset: 0 28px -64px 0 !important; }',
  });
  // The score's own graph has house lights; open it in the shell's current condition.
  Object.defineProperty(AX.GRAPHS[GID], 'url', {
    configurable: true, enumerable: true,
    get() {
      const night = document.documentElement.dataset.light === 'night';
      return '../directions/11-score/index.html?lights=' + (night ? 'down' : 'up') + '#graph?hud=0';
    },
  });

  function yearFrac(iso) {
    if (!iso) return 2011;
    const parts = String(iso).split('-').map(Number);
    const y = parts[0] || 2011;
    const m = parts[1] || 1;
    const d = parts[2] || 1;
    return y + (m - 1) / 12 + (d - 1) / 365.25;
  }

  function agentInkVar(a) {
    return a === 'codex' ? 'var(--p-codex)' : a === 'antigravity' ? 'var(--p-antigravity)' : 'var(--p-claude)';
  }

  function swellCurve(dates, yFn, ya, yb, sigma) {
    const pts = [];
    const ys = dates.map(d => yFn(d)).filter(y => y != null);
    const step = Math.max(2.5, (yb - ya) / 90);
    for (let y = ya; y <= yb + 0.05; y += step) {
      const cy = Math.min(yb, y);
      let w = 0;
      for (const c of ys) {
        const d = (cy - c) / sigma;
        w += Math.exp(-d * d / 2);
      }
      pts.push([cy, w]);
    }
    if (!pts.length || pts[pts.length - 1][0] < yb - 0.5) {
      let w = 0;
      for (const c of ys) {
        const d = (yb - c) / sigma;
        w += Math.exp(-d * d / 2);
      }
      pts.push([yb, w]);
    }
    return pts;
  }

  function symmetricPoly(pts, x, halfWidthFn) {
    const L = [];
    const R = [];
    for (let i = 0; i < pts.length; i++) {
      const [y, v] = pts[i];
      const hw = halfWidthFn(y, v, i, pts.length);
      L.push(`${(x - hw).toFixed(1)},${y.toFixed(1)}`);
      R.push(`${(x + hw).toFixed(1)},${y.toFixed(1)}`);
    }
    R.reverse();
    return L.concat(R).join(' ');
  }

  // Group sorted works into readable, non-overlapping alphabetical bracket ranges.
  function authorBrackets(works, x0, step, minPx) {
    const runs = [];
    works.forEach((w, i) => {
      const ch = ((w.authorSort || w.author || '?').trim()[0] || '?').toUpperCase();
      if (!runs.length || runs[runs.length - 1].endCh !== ch) {
        runs.push({ startIdx: i, endIdx: i, startCh: ch, endCh: ch });
      } else {
        runs[runs.length - 1].endIdx = i;
      }
    });
    const merged = [];
    for (const r of runs) {
      if (!merged.length) {
        merged.push({ ...r });
        continue;
      }
      const prev = merged[merged.length - 1];
      const prevW = (prev.endIdx - prev.startIdx + 1) * step;
      const curW = (r.endIdx - r.startIdx + 1) * step;
      if (prevW < minPx || (curW < minPx && prevW + curW < minPx * 2.2)) {
        prev.endIdx = r.endIdx;
        prev.endCh = r.endCh;
      } else {
        merged.push({ ...r });
      }
    }
    // Merge tiny trailing group into predecessor if too narrow
    if (merged.length > 1) {
      const last = merged[merged.length - 1];
      if ((last.endIdx - last.startIdx + 1) * step < minPx * 0.75) {
        const prev = merged[merged.length - 2];
        prev.endIdx = last.endIdx;
        prev.endCh = last.endCh;
        merged.pop();
      }
    }
    return merged.map(g => ({
      i: g.startIdx,
      n: g.endIdx - g.startIdx + 1,
      label: g.startCh === g.endCh ? g.startCh : `${g.startCh}–${g.endCh}`,
    }));
  }

  // Curated whole-word short forms used ONLY at compact viewports when a full title
  // does not fit along the angled ray — never a clipped word or ellipsis.
  const SHORT_TITLES = {
    'w-kircher': ['Kircher’s Theatre of the World', 'Kircher’s Theatre'],
    'w-species-of-spaces': ['Species of Spaces'],
    'w-narrow-road': ['Narrow Road to Deep North', 'The Narrow Road'],
    'w-family-of-engineers': ['Family of Engineers'],
    'w-marriage-heaven-hell': ['Marriage of Heaven & Hell', 'Heaven and Hell'],
    'w-ancient-mariner': ['Rime of the Ancient Mariner', 'The Ancient Mariner'],
    'w-worst-journey': ['Worst Journey in the World', 'The Worst Journey'],
    'w-stevenson-essays': ['Essays in Art of Writing', 'Art of Writing'],
    'w-tide-machine': ['Tide-Predicting Machine', 'Tide Machine'],
    'w-sylvie-bruno': ['Sylvie and Bruno'],
    'w-anatomy': ['Anatomy of Melancholy'],
    'w-lighthouse-stevensons': ['Lighthouse Stevensons'],
    'w-origin': ['Origin of Species'],
    'w-beagle': ['Voyage of the Beagle'],
    'w-snark': ['Hunting of the Snark'],
    'w-wharton': ['Hydrographical Survey'],
    'w-lucretius': ['Nature of Things'],
    'w-scott-journals': ['Scott’s Expedition'],
    'w-mind-of-mnemonist': ['Mind of a Mnemonist'],
    'w-new-nature-of-maps': ['New Nature of Maps'],
    'w-ad-herennium': ['Ad Herennium'],
    'w-haeckel': ['Kunstformen der Natur', 'Kunstformen'],
    'w-mnemosyne': ['Mnemosyne Atlas'],
  };

  function splitTwoLines(text) {
    const words = text.split(/\s+/);
    if (words.length < 2) return [text];
    let best = 1;
    let bestDiff = Infinity;
    for (let i = 1; i < words.length; i++) {
      const a = words.slice(0, i).join(' ');
      const b = words.slice(i).join(' ');
      const diff = Math.abs(a.length - b.length);
      if (diff < bestDiff) {
        bestDiff = diff;
        best = i;
      }
    }
    return [words.slice(0, best).join(' '), words.slice(best).join(' ')];
  }

  function drawRibbonArt(parent, agent, x, y0, y1) {
    const h = Math.max(10, y1 - y0);
    const col = agentInkVar(agent);
    if (agent === 'claude') {
      const bow = Math.min(5, 2.5 + h * 0.02);
      svg('path', {
        d: `M${x - 1.5} ${y0} C ${x + bow} ${y0 + h * 0.22}, ${x + bow} ${y1 - h * 0.22}, ${x - 1.5} ${y1}`,
        fill: 'none', stroke: col, 'stroke-width': '1.8', 'stroke-linecap': 'round',
      }, parent);
    } else if (agent === 'codex') {
      const step = 6;
      const n = Math.max(1, Math.floor(h / step));
      for (let i = 0; i <= n; i++) {
        svg('circle', { cx: x, cy: y0 + Math.min(h, i * step), r: '1.6', fill: col }, parent);
      }
    } else {
      let d = `M${x} ${y0}`;
      const per = 10;
      for (let y = y0; y <= y0 + h; y += 2) {
        const wx = x + Math.sin(((y - y0) / per) * Math.PI * 2) * 2.4;
        d += ` L${wx.toFixed(1)} ${y.toFixed(1)}`;
      }
      svg('path', { d, fill: 'none', stroke: col, 'stroke-width': '1.6', 'stroke-linecap': 'round' }, parent);
    }
  }

  AX.theme({
    id: 'tacet',
    name: 'TACET',
    short: 'TACET',
    origin: '11-score',
    tagline: 'Score paper, bar numbers and articulation marks.',
    conditions: ['day', 'night'],
    conditionNames: { day: 'house lights up', night: 'house lights down' },
    epithets: {
      library: 'Repertoire',
      reader: 'Score',
      studio: 'Her part',
      'human-memory': 'Line',
      'agent-memory': 'Parts',
      discovery: 'Ties',
      graph: 'Full score',
    },
    manuscriptsOnShelf: true,
    swatch: { ground: '#DDE2E3', leaf: '#DDE2E3', ink: '#121419', accent: '#D23417', chips: ['#DDE2E3', '#121419', '#D23417'] },
    graph: GID,
    reading: 'In the Library, all 92 parts stand in two stacked orchestral systems, with her three manuscripts braced in vermilion on the left of System I. On each system’s left rule, years run downward: 1989–2010 is compressed above the double-slash axis break, followed by 2011 through 2026 at an even pace to the final double barline. Each book enters with a horizontal onset bar when she acquired it; its stem weight is its spine. Solid stems mark what she has read (ending in a double barline when finished, running to 2026 when reread); a dashed lower stem marks the unread remainder; a taper with a vermilion slash marks an abandoned book; staccato dots mark a reference work. Vermilion swells encode how heavily she marked it (pulsed at dated notes, smooth where only the copy count is held), with hollow rings for reading-log entries and coloured elliptical noteheads in 2025–2026 where Claude Code, Codex or Antigravity read it. On the reading page, Newsreader prose sits inside boxed Bodoni Moda bar numbers and system brackets; her notes stand on the right in vermilion Alegreya with a legato bar; agents stand on the left under coloured articulation bands — cadmium slur for Claude Code (Source Serif 4), ultramarine staccato dots for Codex (IBM Plex Mono), viridian glissando wave for Antigravity (Bricolage Grotesque) — with dotted brackets and crescendo hairpins for inferences.',
    slots: {
      // Full Score Library: 92 parts (3 manuscripts + 89 works) arranged as two stacked orchestral systems
      // with angled whole titles, plain vertical year rules (1989–2010 compressed // 2011–2026), and reading notation.
      shelf(el, ctx, AX) {
        const A = AX.A;
        const TODAY = A.meta?.today || '2026-12-14';
        const wrap = document.createElement('div');
        wrap.className = 't-score';
        el.appendChild(wrap);

        // Precompute dated annotations, reading-log memories, and agent readings per work.
        const marksBy = new Map();
        for (const a of A.annotations || []) {
          if (!a.workId || !a.date) continue;
          if (!marksBy.has(a.workId)) marksBy.set(a.workId, []);
          marksBy.get(a.workId).push(a.date);
        }
        const logsBy = new Map();
        for (const m of A.memories || []) {
          if (m.kind !== 'reading-log' || !m.date) continue;
          const seen = new Set();
          for (const l of m.links || []) {
            const wid = l.startsWith('w-') ? l : A.get(l.split(':')[0])?.workId;
            if (wid && !seen.has(wid)) {
              seen.add(wid);
              if (!logsBy.has(wid)) logsBy.set(wid, []);
              logsBy.get(wid).push(m.date);
            }
          }
        }
        const agentBy = new Map();
        for (const aid of AX.AGENTS) {
          const ag = A.agent(aid);
          if (!ag || !ag.memory) continue;
          for (const it of ag.memory.interpretations || []) {
            const ref = it.target || '';
            const wid = A.get(ref.split(':')[0])?.workId || A.get(ref)?.workId || (ref.startsWith('w-') ? ref : null);
            if (wid) {
              if (!agentBy.has(wid)) agentBy.set(wid, []);
              agentBy.get(wid).push({ ag: aid, date: it.date || '2025-06-01' });
            }
          }
        }

        const maxMarks = Math.max(1, ...ctx.works.map(w => w.annotationCount || 0));
        const mss = A.manuscripts || [];
        let stateCtx = ctx;
        let partEls = new Map();
        let partMeta = new Map();
        let selRect = null;
        let selEdgeL = null;
        let selEdgeR = null;
        let selTitleBg = null;
        let selCaret = null;
        let selReadout = null;
        let svgWidth = 1280;

        function applyState(c) {
          stateCtx = c;
          const matches = c.matches;
          const hasFilter = matches instanceof Set;
          for (const [id, g] of partEls) {
            const isSel = id === c.selected;
            const isMatch = hasFilter && matches.has(id);
            const isDim = hasFilter && !matches.has(id) && !isSel;
            g.classList.toggle('is-sel', isSel);
            g.classList.toggle('is-match', isMatch);
            g.classList.toggle('is-dim', isDim);
          }
          const pm = partMeta.get(c.selected);
          const selDim = false;
          if (pm && selRect) {
            const xL = pm.x - pm.colW / 2;
            const topY = pm.staveTop;
            const botY = pm.bot;
            selRect.setAttribute('x', xL.toFixed(1));
            selRect.setAttribute('y', topY.toFixed(1));
            selRect.setAttribute('width', pm.colW.toFixed(1));
            selRect.setAttribute('height', (botY - topY).toFixed(1));
            selRect.style.display = '';
            selRect.classList.toggle('is-dim', selDim);

            selEdgeL.setAttribute('x1', xL.toFixed(1));
            selEdgeL.setAttribute('x2', xL.toFixed(1));
            selEdgeL.setAttribute('y1', topY.toFixed(1));
            selEdgeL.setAttribute('y2', botY.toFixed(1));
            selEdgeL.style.display = '';
            selEdgeL.classList.toggle('is-dim', selDim);

            selEdgeR.setAttribute('x1', (xL + pm.colW).toFixed(1));
            selEdgeR.setAttribute('x2', (xL + pm.colW).toFixed(1));
            selEdgeR.setAttribute('y1', topY.toFixed(1));
            selEdgeR.setAttribute('y2', botY.toFixed(1));
            selEdgeR.style.display = '';
            selEdgeR.classList.toggle('is-dim', selDim);

            // Angled highlight pill hugging ONLY the selected part's own title (never bleeding onto neighbours)
            if (selTitleBg && pm.titleBox) {
              const tb = pm.titleBox;
              selTitleBg.setAttribute('x', (tb.x - 4).toFixed(1));
              selTitleBg.setAttribute('y', (tb.y - tb.h + tb.desc).toFixed(1));
              selTitleBg.setAttribute('width', (tb.w + 8).toFixed(1));
              selTitleBg.setAttribute('height', tb.h.toFixed(1));
              selTitleBg.setAttribute('transform', `rotate(${-tb.angle} ${tb.tx.toFixed(1)} ${tb.ty.toFixed(1)})`);
              selTitleBg.style.display = '';
              selTitleBg.classList.toggle('is-dim', selDim);
            }

            const cx = pm.x;
            const cy = botY + 10;
            selCaret.setAttribute('points', `${(cx - 5.5).toFixed(1)},${(cy - 5.5).toFixed(1)} ${(cx + 5.5).toFixed(1)},${(cy - 5.5).toFixed(1)} ${cx.toFixed(1)},${(cy + 2).toFixed(1)}`);
            selCaret.style.display = '';
            selCaret.classList.toggle('is-dim', selDim);

            // If the selected work's angled label was shortened at compact width, show its whole title right at the selected part.
            if (selReadout) {
              selReadout.innerHTML = '';
              if (pm.shortened && !selDim) {
                const labelTxt = pm.fullTitle;
                const pillY = Math.max(3, pm.selTop - 2);
                const t = svg('text', {
                  x: cx.toFixed(1),
                  y: (pillY + 13).toFixed(1),
                  'text-anchor': 'middle',
                  class: 't-sel-readout-txt' + (pm.isMs ? ' is-ms' : ''),
                }, selReadout);
                t.textContent = labelTxt;
                const tw = (typeof t.getComputedTextLength === 'function' ? t.getComputedTextLength() : labelTxt.length * 6.5) + 14;
                const clampedCx = Math.max(tw / 2 + 8, Math.min(svgWidth - tw / 2 - 8, cx));
                t.setAttribute('x', clampedCx.toFixed(1));
                const r = svg('rect', {
                  x: (clampedCx - tw / 2).toFixed(1),
                  y: pillY.toFixed(1),
                  width: tw.toFixed(1),
                  height: '18',
                  class: 't-sel-readout-bg',
                });
                selReadout.insertBefore(r, t);
              }
            }
          } else if (selRect) {
            selRect.style.display = 'none';
            selEdgeL.style.display = 'none';
            selEdgeR.style.display = 'none';
            if (selTitleBg) selTitleBg.style.display = 'none';
            selCaret.style.display = 'none';
            if (selReadout) selReadout.innerHTML = '';
          }
        }

        function draw() {
          const W = Math.floor(wrap.clientWidth);
          const H = Math.floor(wrap.clientHeight);
          if (W < 300 || H < 220) return;
          svgWidth = W;

          wrap.innerHTML = '';
          partEls = new Map();
          partMeta = new Map();

          const sc = AX.scale || 1;
          const isTight = W < 1140 || H < 475;
          const isCompact = !isTight && (W < 1420 || H < 580);
          const modeClass = isTight ? ' is-tight' : isCompact ? ' is-compact' : '';

          const padL = Math.round((isTight ? 10 : isCompact ? 16 : 26) * sc);
          const axisW = Math.round((isTight ? 62 : isCompact ? 70 : 78) * sc);
          const axisX = padL + axisW - 6;
          const xStart = padL + axisW + 6;
          const padR = Math.round((isTight ? 64 : isCompact ? 72 : 86) * sc);
          const availW = Math.max(240, W - xStart - padR);
          const msGap = Math.round((isTight ? 18 : isCompact ? 22 : 26) * sc);

          const angle = isTight ? 60 : isCompact ? 56 : 54;
          const rad = angle * Math.PI / 180;
          const sinA = Math.sin(rad);
          const cosA = Math.cos(rad);
          const titleFont = (isTight ? 11 : isCompact ? 11.5 : 12.5) * sc;

          const topPad = Math.round((isTight ? 4 : isCompact ? 6 : 8) * sc);
          const botPad = Math.round((isTight ? 8 : isCompact ? 10 : 12) * sc);
          const sysGap = Math.round((isTight ? 10 : isCompact ? 14 : 18) * sc);
          const sysH = (H - topPad - botPad - sysGap) / 2;

          // Split 92 parts across two stacked systems in exact keyboard-arrow order:
          // System 0: her 3 manuscripts (left, braced in vermilion) + first 43 works = 46 parts
          // System 1: remaining 46 works = 46 parts
          const splitAt = Math.max(1, Math.ceil((ctx.works.length + mss.length) / 2) - mss.length);
          const works0 = ctx.works.slice(0, splitAt);
          const works1 = ctx.works.slice(splitAt);

          const msWeight = 1.12;
          const step0 = (availW - msGap) / (mss.length * msWeight + works0.length);
          const msStep = step0 * msWeight;
          const step1 = availW / Math.max(1, works1.length);

          const root = svg('svg', {
            class: 't-lib-svg' + modeClass,
            width: W,
            height: H,
            viewBox: `0 0 ${W} ${H}`,
            role: 'group',
            'aria-label': 'Library score',
          }, wrap);

          const bgLayer = svg('g', { class: 't-lib-bg' }, root);
          const selLayer = svg('g', { class: 't-lib-sel-layer' }, root);
          const chromeLayer = svg('g', { class: 't-lib-chrome' }, root);
          const partsLayer = svg('g', { class: 't-lib-parts' }, root);
          const topLayer = svg('g', { class: 't-lib-top' }, root);

          selRect = svg('rect', { class: 't-sel-band', style: 'display:none' }, selLayer);
          selEdgeL = svg('line', { class: 't-sel-edge', style: 'display:none' }, selLayer);
          selEdgeR = svg('line', { class: 't-sel-edge', style: 'display:none' }, selLayer);
          selTitleBg = svg('rect', { class: 't-sel-title-bg', style: 'display:none' }, selLayer);
          selCaret = svg('polygon', { class: 't-sel-caret', style: 'display:none' }, topLayer);
          selReadout = svg('g', { class: 't-sel-readout' }, topLayer);

          // Derive the vertical year axis from the books actually on the shelf.
          const yearCounts = new Map();
          for (const w of ctx.works) {
            const y = parseInt(String(w.acquired || '').slice(0, 4), 10);
            if (Number.isFinite(y) && y > 0) yearCounts.set(y, (yearCounts.get(y) || 0) + 1);
          }
          const acqYears = [...yearCounts.keys()].sort((a, b) => a - b);
          const acqYearSet = new Set(acqYears);
          const todayY = parseInt(String(TODAY || '').slice(0, 4), 10) || (acqYears[acqYears.length - 1] || 2026);
          const hasOngoing = ctx.works.some(w => w.status === 'reading' || w.status === 'rereading') || mss.length > 0;
          const minY = acqYears.length ? acqYears[0] : todayY;
          const maxAcqY = acqYears.length ? acqYears[acqYears.length - 1] : todayY;
          const endY = acqYears.length > 1 && hasOngoing ? Math.max(maxAcqY, todayY) : maxAcqY;

          // Compress a sparse early tail (e.g. 1989–2010 before 2011–2026) only when the shelf actually has one.
          let compStart = null, compEnd = null, mainStart = minY;
          if (acqYears.length >= 6 && ctx.works.length >= 12) {
            let earlyCount = 0;
            for (let i = 0; i < acqYears.length; i++) {
              const y = acqYears[i];
              const cnt = yearCounts.get(y) || 0;
              if (i > 0 && cnt >= 3 && (y - minY) >= 8 && earlyCount / ctx.works.length <= 0.15) {
                compStart = minY;
                compEnd = acqYears[i - 1];
                mainStart = y;
                break;
              }
              earlyCount += cnt;
            }
          }
          const hasCompressed = compStart != null && compEnd != null;
          const singleYear = acqYears.length === 1;
          const f0 = mainStart;
          const f1 = singleYear
            ? Math.max(mainStart + 1, yearFrac(TODAY))
            : Math.max(mainStart + 0.5, endY === todayY ? yearFrac(TODAY) : endY + 0.99);

          function drawSystem(sysIdx, sysTop, sysWorks, sysMss, bookStep) {
            const bracketY = sysTop + Math.round((isTight ? 14 : isCompact ? 16 : 18) * sc);
            const titleTop = bracketY + Math.round((isTight ? 5 : isCompact ? 7 : 9) * sc);
            const titleBandH = Math.round((isTight ? 98 : isCompact ? 112 : 136) * sc);
            const titleBaseY = titleTop + titleBandH;
            const restTop = titleBaseY + Math.round((isTight ? 6 : isCompact ? 7 : 9) * sc);
            const restH = hasCompressed ? Math.round((isTight ? 16 : isCompact ? 19 : 25) * sc) : 0;
            const breakGap = hasCompressed ? Math.round((isTight ? 5 : isCompact ? 6 : 8) * sc) : 0;
            const y11 = restTop + restH + breakGap;
            const bot = sysTop + sysH - Math.round((isTight ? 8 : 10) * sc);
            const timelineH = Math.max(44, bot - y11);

            function yMap(iso) {
              if (!iso) return null;
              if (hasCompressed && iso < `${mainStart}-01-01`) {
                const f = yearFrac(iso);
                const t = Math.max(0, Math.min(1, (f - compStart) / Math.max(1, mainStart - compStart)));
                return restTop + 3 + t * (restH - 6);
              }
              const t = Math.max(0, Math.min(1, (yearFrac(iso) - f0) / Math.max(0.01, f1 - f0)));
              return y11 + t * timelineH;
            }

            const hasMs = sysMss.length > 0;
            const msW = hasMs ? msStep * sysMss.length : 0;
            const bookX0 = hasMs ? (xStart + msW + msGap) : xStart;
            const booksW = bookStep * sysWorks.length;
            const sysEndX = bookX0 + booksW;

            // 1. Plain vertical year axis on left, built strictly from the books' acquired years
            if (hasCompressed) {
              const breakY = restTop + restH + breakGap / 2;

              // Subtle compressed-zone top & bottom ticks + vertical bracket on the axis rule
              svg('line', {
                x1: axisX.toFixed(1), x2: axisX.toFixed(1),
                y1: restTop.toFixed(1), y2: (breakY - 3).toFixed(1),
                stroke: 'var(--ink-soft)', 'stroke-width': '1.2', 'stroke-dasharray': '2 2',
              }, chromeLayer);
              svg('line', {
                x1: (axisX - 3).toFixed(1), x2: (axisX + 3).toFixed(1),
                y1: restTop.toFixed(1), y2: restTop.toFixed(1),
                stroke: 'var(--ink-soft)', 'stroke-width': '1.2',
              }, chromeLayer);

              // Double-slash axis break (//) signalling compressed early span
              svg('line', {
                x1: (axisX - 4).toFixed(1), y1: (breakY + 1.5).toFixed(1),
                x2: (axisX + 4).toFixed(1), y2: (breakY - 2.5).toFixed(1),
                stroke: 'var(--ink)', 'stroke-width': '1.3',
              }, chromeLayer);
              svg('line', {
                x1: (axisX - 4).toFixed(1), y1: (breakY + 4.5).toFixed(1),
                x2: (axisX + 4).toFixed(1), y2: (breakY + 0.5).toFixed(1),
                stroke: 'var(--ink)', 'stroke-width': '1.3',
              }, chromeLayer);

              // Compressed range label (e.g. "1989–2010")
              const compLbl = svg('text', {
                x: (axisX - 6).toFixed(1),
                y: (restTop + restH / 2 + 3.5).toFixed(1),
                'text-anchor': 'end',
                class: 't-yr-comp',
              }, chromeLayer);
              compLbl.textContent = compStart === compEnd ? String(compStart) : `${compStart}–${compEnd}`;

              // Faint horizontal dashed separator across the system where compressed span meets mainStart
              svg('line', {
                x1: (axisX + 5).toFixed(1), x2: (sysEndX + 4).toFixed(1),
                y1: breakY.toFixed(1), y2: breakY.toFixed(1),
                stroke: 'var(--rule)', 'stroke-width': '0.9', 'stroke-dasharray': '2 4', opacity: '0.7',
              }, bgLayer);

              // Continuous vertical year rule for mainStart -> endY
              svg('line', {
                x1: axisX.toFixed(1), x2: axisX.toFixed(1),
                y1: (breakY + 3).toFixed(1), y2: (bot + 5).toFixed(1),
                stroke: 'var(--ink)', 'stroke-width': '1.3',
              }, chromeLayer);
            } else {
              // Continuous vertical year rule with no compressed zone
              svg('line', {
                x1: axisX.toFixed(1), x2: axisX.toFixed(1),
                y1: restTop.toFixed(1), y2: (bot + 5).toFixed(1),
                stroke: 'var(--ink)', 'stroke-width': '1.3',
              }, chromeLayer);
            }

            // Year ticks & labels: only years present on the shelf (plus endY when ongoing reading reaches today).
            if (singleYear) {
              const y = acqYears[0];
              svg('line', {
                x1: (axisX - 4).toFixed(1), x2: (axisX + 3).toFixed(1),
                y1: bot.toFixed(1), y2: bot.toFixed(1),
                stroke: 'var(--ink)', 'stroke-width': '1.3',
              }, chromeLayer);
              const yt = svg('text', {
                x: (axisX - 6).toFixed(1),
                y: (bot + 4).toFixed(1),
                'text-anchor': 'end',
                class: 't-yr-num is-strong',
              }, chromeLayer);
              yt.textContent = String(y);
            } else if (acqYears.length >= 2) {
              const shownYears = acqYears.filter(y => y >= mainStart && y <= endY);
              if (!shownYears.includes(endY)) shownYears.push(endY);
              const majorYears = new Set([mainStart, endY]);
              const spanY = endY - mainStart;
              if (spanY >= 10) {
                for (let y = mainStart + 5; y <= endY - 3; y += 5) {
                  if (acqYearSet.has(y)) majorYears.add(y);
                }
              } else if (spanY >= 4) {
                const step = Math.max(2, Math.ceil(spanY / 3));
                for (let y = mainStart + step; y <= endY - 1; y += step) {
                  if (acqYearSet.has(y)) majorYears.add(y);
                }
              } else {
                shownYears.forEach(y => majorYears.add(y));
              }
              for (const y of shownYears) {
                const yy = y === endY ? bot : yMap(`${y}-01-01`);
                const isMaj = majorYears.has(y);
                svg('line', {
                  x1: (axisX - (isMaj ? 4 : 2.5)).toFixed(1),
                  x2: (axisX + (isMaj ? 3 : 0)).toFixed(1),
                  y1: yy.toFixed(1), y2: yy.toFixed(1),
                  stroke: isMaj ? 'var(--ink)' : 'var(--ink-soft)',
                  'stroke-width': isMaj ? '1.3' : '0.8',
                }, chromeLayer);
                if (isMaj) {
                  const yt = svg('text', {
                    x: (axisX - 6).toFixed(1),
                    y: (yy + (y === endY ? 4 : 3.8)).toFixed(1),
                    'text-anchor': 'end',
                    class: 't-yr-num' + (y === mainStart || y === endY ? ' is-strong' : ''),
                  }, chromeLayer);
                  yt.textContent = String(y);
                }
              }
            }

            // Final double barline at 2026 (today)
            if (hasMs) {
              svg('rect', { x: (xStart - 4).toFixed(1), y: bot.toFixed(1), width: (msW + 8).toFixed(1), height: '1.6', fill: 'var(--p-her)' }, chromeLayer);
              svg('rect', { x: (xStart - 4).toFixed(1), y: (bot + 4).toFixed(1), width: (msW + 8).toFixed(1), height: '4', fill: 'var(--p-her)' }, chromeLayer);
              // Vertical separator between her manuscripts and the book system (staves zone only so angled title stays clean)
              const sepX = xStart + msW + msGap / 2;
              svg('line', {
                x1: sepX.toFixed(1), x2: sepX.toFixed(1),
                y1: (restTop - 4).toFixed(1), y2: (bot + 8).toFixed(1),
                stroke: 'var(--rule)', 'stroke-width': '1',
              }, bgLayer);
            }
            svg('rect', { x: (bookX0 - 4).toFixed(1), y: bot.toFixed(1), width: (booksW + 8).toFixed(1), height: '1.6', fill: 'var(--ink)' }, chromeLayer);
            svg('rect', { x: (bookX0 - 4).toFixed(1), y: (bot + 4).toFixed(1), width: (booksW + 8).toFixed(1), height: '4', fill: 'var(--ink)' }, chromeLayer);

            // 2. Top system brackets
            function drawBracket(a, b, label, ink, textInk) {
              svg('path', {
                d: `M${a.toFixed(1)} ${(bracketY + 5).toFixed(1)} L${a.toFixed(1)} ${bracketY.toFixed(1)} L${b.toFixed(1)} ${bracketY.toFixed(1)} L${b.toFixed(1)} ${(bracketY + 5).toFixed(1)}`,
                fill: 'none', stroke: ink, 'stroke-width': '1.6',
              }, chromeLayer);
              if (label) {
                const t = svg('text', {
                  x: ((a + b) / 2).toFixed(1),
                  y: (bracketY - 4.5).toFixed(1),
                  'text-anchor': 'middle',
                  class: 't-bracket-lbl',
                  fill: textInk || ink,
                }, chromeLayer);
                t.textContent = label;
              }
            }

            if (hasMs) {
              drawBracket(xStart + 2, xStart + msW - 2, 'her own', 'var(--p-her)', 'var(--ink-her)');
            }

            if (ctx.sort === 'author') {
              const groups = authorBrackets(sysWorks, bookX0, bookStep, isTight ? 50 : isCompact ? 62 : 76);
              for (const gr of groups) {
                const a = bookX0 + gr.i * bookStep + 2;
                const b = bookX0 + (gr.i + gr.n) * bookStep - 2;
                drawBracket(a, b, gr.label, 'var(--ink)', 'var(--ink)');
              }
            } else if (ctx.sort === 'marked') {
              // Two-system open engraved diminuendo hairpin: wide on System I left -> mid -> fine point on System II right
              const a = bookX0 + 2;
              const b = sysEndX - 2;
              const cy = bracketY - 2.5;
              const hFull = isTight ? 4.2 : 5.2;
              const hMid = hFull * 0.48;
              const hL = sysIdx === 0 ? hFull : hMid;
              const hR = sysIdx === 0 ? hMid : 0;
              svg('line', {
                x1: a.toFixed(1), y1: (cy - hL).toFixed(1),
                x2: b.toFixed(1), y2: (cy - hR).toFixed(1),
                stroke: 'var(--p-her)', 'stroke-width': '1.6', 'stroke-linecap': 'square',
              }, chromeLayer);
              svg('line', {
                x1: a.toFixed(1), y1: (cy + hL).toFixed(1),
                x2: b.toFixed(1), y2: (cy + hR).toFixed(1),
                stroke: 'var(--p-her)', 'stroke-width': '1.6', 'stroke-linecap': 'square',
              }, chromeLayer);
            } else {
              // When acquired: show exact acquisition year span bracket for each system (single year once, no range)
              const firstY = (sysWorks[0]?.acquired || '').slice(0, 4);
              const lastY = (sysWorks[sysWorks.length - 1]?.acquired || '').slice(0, 4);
              const spanLbl = firstY && lastY ? (firstY === lastY ? firstY : `${firstY}–${lastY}`) : (firstY || lastY || '');
              drawBracket(bookX0 + 2, sysEndX - 2, spanLbl, 'var(--ink-soft)', 'var(--ink-soft)');
            }

            // 3. Render every part in this system
            const sigma = timelineH / 15 * 0.34;
            const maxHalf = Math.min((isTight ? 4.6 : isCompact ? 5.6 : 7.0) * sc, bookStep * 0.38);
            const canTwoLine = (bookStep * sinA) >= (titleFont * 1.9);

            function renderPart(item, isMs, x, colW) {
              const pg = svg('g', {
                class: 't-lib-part' + (isMs ? ' is-ms' : ''),
                'data-id': item.id,
              }, partsLayer);

              const fullTitle = isMs ? item.title : (item.short || item.title);
              const tip = svg('title', {}, pg);
              tip.textContent = isMs
                ? `${item.title} — her manuscript (${(item.words || 0).toLocaleString()} / ${(item.targetWords || 0).toLocaleString()} words · ${item.status})`
                : `${item.title}${item.author ? ' — ' + item.author : ''} (${item.yearLabel || ''}) · ${item.status} · ${item.annotationCount || 0} marks`;

              const startIso = isMs ? (item.repo?.firstCommit || '2019-01-01') : item.acquired;
              const endIso = isMs ? (item.repo?.lastCommit || TODAY) : item.lastOpened;
              const status = isMs ? 'reading' : item.status;
              const ya = yMap(startIso);
              const live = isMs || status === 'reading' || status === 'rereading';
              const yb = live ? bot : Math.max(ya + 6, yMap(endIso) || bot);
              const ink = isMs ? 'var(--p-her)' : 'var(--ink)';
              const base = (isMs ? 1.5 : Math.max(0.8, Math.min(2.1, (item.spineMm || 10) / 16))) * Math.sqrt(sc);

              // Stem-band transparent hit area (kept below titleBaseY so later columns never paint over earlier slanted titles)
              svg('rect', {
                class: 't-hit',
                x: (x - colW / 2).toFixed(1),
                y: (titleBaseY + 2).toFixed(1),
                width: colW.toFixed(1),
                height: Math.max(8, bot - (titleBaseY + 2)).toFixed(1),
              }, pg);

              // Angled title: whole whenever it fits; 2-line wrap at 1600; curated whole-word short form at 1280/1024 (zero ellipses)
              const tx = x + 3;
              const ty = titleBaseY;
              const maxRayVert = (titleBandH - 5) / sinA;
              const maxRayRight = (W - 10 - tx) / cosA;
              const maxRay = Math.max(40, Math.min(maxRayVert, maxRayRight));

              const tt = svg('text', {
                x: tx.toFixed(1),
                y: ty.toFixed(1),
                transform: `rotate(${-angle} ${tx.toFixed(1)} ${ty.toFixed(1)})`,
                class: 't-ptitle' + (isMs ? ' is-ms' : ''),
              }, pg);
              tt.textContent = fullTitle;

              let shortened = false;
              let wrappedLines = 1;
              const measure = elText => (typeof elText.getComputedTextLength === 'function' ? elText.getComputedTextLength() : elText.textContent.length * titleFont * 0.44);

              if (measure(tt) > maxRay) {
                if (canTwoLine) {
                  // Wrap whole title cleanly onto 2 lines (0 titles shortened at 1600)
                  const [l1, l2] = splitTwoLines(fullTitle);
                  tt.textContent = '';
                  const lineStep = titleFont * 0.92;
                  const s1 = svg('tspan', { x: tx.toFixed(1), dy: (-lineStep * 0.32).toFixed(1) }, tt);
                  s1.textContent = l1;
                  const s2 = svg('tspan', { x: tx.toFixed(1), dy: lineStep.toFixed(1) }, tt);
                  s2.textContent = l2;
                  wrappedLines = 2;
                } else {
                  // Try curated whole-word short forms (longest first) that fit without ellipsis
                  const candidates = SHORT_TITLES[item.id] || [];
                  let picked = null;
                  for (const cand of candidates) {
                    tt.textContent = cand;
                    if (measure(tt) <= maxRay) {
                      picked = cand;
                      break;
                    }
                  }
                  if (!picked && candidates.length) {
                    picked = candidates[candidates.length - 1];
                    tt.textContent = picked;
                  }
                  if (!picked) {
                    // Fallback: drop leading article only if needed
                    const noArt = fullTitle.replace(/^(The|A|An)\s+/i, '');
                    tt.textContent = noArt;
                    picked = noArt;
                  }
                  shortened = picked !== fullTitle;
                }
              }
              if (shortened) pg.setAttribute('data-shortened', '1');
              let titleW = 60;
              if (wrappedLines === 2) {
                const tspans = tt.querySelectorAll('tspan');
                titleW = Math.max(...[...tspans].map(ts => measure(ts)));
              } else {
                titleW = measure(tt);
              }
              const titleBox = {
                x: tx,
                y: ty,
                tx,
                ty,
                w: titleW,
                h: wrappedLines === 2 ? titleFont * 1.90 : titleFont * 1.24,
                desc: wrappedLines === 2 ? titleFont * 0.85 : titleFont * 0.28,
                angle,
              };

              // Rotated hit target hugging only this part's slanted title corridor (strictly disjoint from neighbours)
              const hitH = Math.min(titleBox.h, Math.max(10, colW * sinA - 0.8));
              const hitY = titleBox.y - titleBox.h + titleBox.desc + (titleBox.h - hitH) / 2;
              const titleHit = svg('rect', {
                class: 't-title-hit',
                x: (titleBox.x - 4).toFixed(1),
                y: hitY.toFixed(1),
                width: (titleBox.w + 8).toFixed(1),
                height: hitH.toFixed(1),
                transform: `rotate(${-titleBox.angle} ${titleBox.tx.toFixed(1)} ${titleBox.ty.toFixed(1)})`,
              });
              pg.insertBefore(titleHit, tt);

              // Dotted rest / cue line from title foot down to onset bar
              if (ya - titleBaseY > 5) {
                svg('line', {
                  x1: x.toFixed(1), x2: x.toFixed(1),
                  y1: (titleBaseY + 3).toFixed(1), y2: (ya - 3).toFixed(1),
                  class: 't-lead',
                }, pg);
              }

              // Vermilion marking swells
              if (isMs) {
                const commits = (item.repo?.recentCommits || []).map(c => c.date).filter(Boolean);
                const prog = Math.min(1, (item.words || 0) / Math.max(1, item.targetWords || 1));
                const pts = swellCurve(commits, yMap, ya, yb, sigma * 1.1);
                const msMaxHalf = Math.min(isTight ? 5.2 : isCompact ? 6.2 : 7.8, colW * 0.34);
                const poly = symmetricPoly(pts, x, (y, w) => {
                  const t = (y - ya) / Math.max(1, yb - ya);
                  const env = Math.sin(Math.PI * Math.min(1, Math.max(0, t)));
                  const baseSw = prog * msMaxHalf * 0.44 * Math.pow(env, 0.55);
                  return Math.min(msMaxHalf, baseSw + w * 2.2);
                });
                svg('polygon', { points: poly, fill: 'var(--p-her)', 'fill-opacity': '0.46' }, pg);
              } else {
                const myMarks = marksBy.get(item.id) || [];
                const myLogs = logsBy.get(item.id) || [];
                const totalMarks = item.annotationCount || 0;
                const norm = Math.sqrt(Math.max(0, totalMarks) / maxMarks);
                const allDates = myMarks.concat(myLogs);
                if (allDates.length > 0) {
                  const pts = swellCurve(allDates, yMap, ya, yb, sigma);
                  const floorHw = totalMarks >= 25 ? (base + norm * (maxHalf - base) * 0.48) : (norm * maxHalf * 0.34);
                  const poly = symmetricPoly(pts, x, (y, w) => {
                    const t = (y - ya) / Math.max(1, yb - ya);
                    const env = Math.sin(Math.PI * Math.min(1, Math.max(0, t)));
                    const baseRibbon = floorHw * Math.pow(env, 0.65);
                    return Math.min(maxHalf, baseRibbon + w * (2.3 + norm * 1.6));
                  });
                  svg('polygon', { points: poly, fill: 'var(--p-her)', 'fill-opacity': '0.86' }, pg);
                } else if (totalMarks >= 15) {
                  const pts = swellCurve([], yMap, ya, yb, sigma);
                  const peak = Math.min(maxHalf, base + norm * (maxHalf - base + 0.5) * 0.92);
                  const poly = symmetricPoly(pts, x, (y) => {
                    const t = (y - ya) / Math.max(1, yb - ya);
                    const env = Math.sin(Math.PI * Math.min(1, Math.max(0, t)));
                    return peak * Math.pow(env, 0.68);
                  });
                  svg('polygon', { points: poly, fill: 'var(--p-her)', 'fill-opacity': '0.72' }, pg);
                }
              }

              // Entry onset bar
              const entryW = (isMs ? (isTight ? 9 : 11) : (isTight ? 8 : 9.5)) * sc;
              svg('rect', {
                x: (x - entryW / 2).toFixed(1),
                y: (ya - 1.3).toFixed(1),
                width: entryW.toFixed(1),
                height: '2.6',
                fill: ink,
              }, pg);

              // Reading stem & rests by status
              if (isMs) {
                const prog = Math.min(1, (item.words || 0) / Math.max(1, item.targetWords || 1));
                const yDraft = ya + Math.max(6, (yb - ya) * prog);
                svg('rect', {
                  x: (x - base).toFixed(1), y: ya.toFixed(1),
                  width: (base * 2).toFixed(1), height: Math.max(2, yDraft - ya).toFixed(1),
                  fill: 'var(--p-her)',
                }, pg);
                if (yb - yDraft > 3) {
                  svg('line', {
                    x1: x.toFixed(1), x2: x.toFixed(1),
                    y1: yDraft.toFixed(1), y2: yb.toFixed(1),
                    stroke: 'var(--p-her)', 'stroke-width': '1.6', 'stroke-dasharray': '2.5 3',
                  }, pg);
                }
              } else if (status === 'reference') {
                for (let y = ya + 4.5; y < yb - 1; y += 5.2) {
                  svg('circle', { cx: x.toFixed(1), cy: y.toFixed(1), r: '1.25', fill: ink }, pg);
                }
              } else if (status === 'abandoned') {
                const pts = swellCurve([], yMap, ya, yb, sigma);
                const poly = symmetricPoly(pts, x, (y) => {
                  const t = (y - ya) / Math.max(1, yb - ya);
                  return Math.max(0.2, base * (1 - t * t * 0.92));
                });
                svg('polygon', { points: poly, fill: ink, opacity: '0.78' }, pg);
                svg('line', {
                  x1: (x - 4.5).toFixed(1), y1: (yb + 4.5).toFixed(1),
                  x2: (x + 4.5).toFixed(1), y2: (yb - 4.5).toFixed(1),
                  stroke: 'var(--p-her)', 'stroke-width': '2',
                }, pg);
              } else if (status === 'reading' && (item.progress || 0) < 0.96) {
                const prog = Math.max(0.1, Math.min(0.92, item.progress || 0.25));
                const yRead = ya + Math.max(5, (yb - ya) * prog);
                svg('rect', {
                  x: (x - base).toFixed(1), y: ya.toFixed(1),
                  width: (base * 2).toFixed(1), height: Math.max(2, yRead - ya).toFixed(1),
                  fill: ink,
                }, pg);
                svg('rect', {
                  x: (x - 3.2).toFixed(1), y: (yRead - 0.8).toFixed(1),
                  width: '6.4', height: '1.6', fill: ink,
                }, pg);
                if (yb - yRead > 3) {
                  svg('line', {
                    x1: x.toFixed(1), x2: x.toFixed(1),
                    y1: (yRead + 1.5).toFixed(1), y2: yb.toFixed(1),
                    stroke: ink, 'stroke-width': '1.25', 'stroke-dasharray': '2 3', opacity: '0.52',
                  }, pg);
                }
              } else {
                svg('rect', {
                  x: (x - base).toFixed(1), y: ya.toFixed(1),
                  width: (base * 2).toFixed(1), height: Math.max(2, yb - ya).toFixed(1),
                  fill: ink,
                }, pg);
                if (status === 'finished') {
                  const dw = isTight ? 8 : 9.5;
                  svg('rect', { x: (x - dw / 2).toFixed(1), y: yb.toFixed(1), width: dw.toFixed(1), height: '1.3', fill: ink }, pg);
                  svg('rect', { x: (x - dw / 2).toFixed(1), y: (yb + 2.8).toFixed(1), width: dw.toFixed(1), height: '3', fill: ink }, pg);
                }
              }

              // Reading-log memory entries: hollow vermilion-ringed circles
              if (!isMs) {
                for (const d of logsBy.get(item.id) || []) {
                  const ly = yMap(d);
                  if (ly != null && ly >= ya && ly <= yb + 2) {
                    svg('circle', {
                      cx: x.toFixed(1), cy: ly.toFixed(1),
                      r: isTight ? '2.2' : '2.7',
                      fill: 'var(--ground)', stroke: 'var(--p-her)', 'stroke-width': '1.5',
                    }, pg);
                  }
                }
              }

              // Agent readings: elliptical noteheads at their 2025-2026 date
              if (!isMs) {
                for (const r of agentBy.get(item.id) || []) {
                  const ay = yMap(r.date);
                  if (ay == null) continue;
                  const dx = r.ag === 'claude' ? -3.4 : r.ag === 'codex' ? 0 : 3.4;
                  const nx = x + dx;
                  svg('ellipse', {
                    cx: nx.toFixed(1), cy: ay.toFixed(1),
                    rx: isTight ? '2.4' : '2.8', ry: isTight ? '1.7' : '2.0',
                    transform: `rotate(-20 ${nx.toFixed(1)} ${ay.toFixed(1)})`,
                    fill: agentInkVar(r.ag), stroke: 'var(--ground)', 'stroke-width': '0.8',
                  }, pg);
                }
              }

              pg.addEventListener('click', () => ctx.select(item.id));
              pg.addEventListener('dblclick', () => ctx.open(item.id));

              partEls.set(item.id, pg);
              partMeta.set(item.id, { x, colW, isMs, selTop: titleTop - 2, staveTop: titleBaseY + 2, bot, shortened, fullTitle, titleBox });
            }

            sysMss.forEach((m, j) => {
              renderPart(m, true, xStart + (j + 0.5) * msStep, msStep);
            });
            sysWorks.forEach((w, i) => {
              renderPart(w, false, bookX0 + (i + 0.5) * bookStep, bookStep);
            });
          }

          drawSystem(0, topPad, works0, mss, step0);
          drawSystem(1, topPad + sysH + sysGap, works1, [], step1);

          applyState(stateCtx);
        }

        el._update = applyState;
        draw();

        if (typeof ResizeObserver !== 'undefined') {
          let lastW = wrap.clientWidth;
          let lastH = wrap.clientHeight;
          const ro = new ResizeObserver(() => {
            if (!wrap.isConnected) { ro.disconnect(); return; }
            const w = wrap.clientWidth;
            const h = wrap.clientHeight;
            if (Math.abs(w - lastW) > 1 || Math.abs(h - lastH) > 1) {
              lastW = w;
              lastH = h;
              draw();
            }
          });
          ro.observe(wrap);
        }
      },

      // Ornament: subtle engraved left margin double-barline on reading pages when wide enough.
      // Never drawn on graph, library (which carries its own score frame), or split-list views where it would cross list rows.
      ornament(el, ctx) {
        if (ctx.surface !== 'reader' && ctx.surface !== 'studio') return;
        const W = window.innerWidth;
        const H = window.innerHeight;
        if (W < 1400) return;
        const s = svg('svg', { class: 't-orn', width: W, height: H, viewBox: `0 0 ${W} ${H}` }, el);
        const top = 66;
        const bot = H - 16;
        const op = ctx.light === 'night' ? '0.2' : '0.18';
        const stroke = 'var(--ink)';

        // Left silent outer score margin double-stave barline (right edge is owned by the playhead rail)
        const xOut = 10, xIn = 14, dir = 1;
        svg('line', { x1: xOut, y1: top, x2: xOut, y2: bot, stroke, 'stroke-width': '1.2', opacity: op }, s);
        svg('line', { x1: xIn, y1: top, x2: xIn, y2: bot, stroke, 'stroke-width': '0.6', opacity: op }, s);
        svg('line', { x1: xOut, y1: top, x2: xOut + dir * 10, y2: top, stroke, 'stroke-width': '1.2', opacity: op }, s);
        svg('line', { x1: xOut, y1: bot, x2: xOut + dir * 10, y2: bot, stroke, 'stroke-width': '1.2', opacity: op }, s);
        for (let y = top + 120; y < bot - 60; y += 140) {
          svg('line', { x1: xOut, y1: y, x2: xOut + dir * 6, y2: y, stroke, 'stroke-width': '0.9', opacity: op }, s);
        }
      },

      // Furniture: SVG orchestral system brackets & boxed Bodoni Moda bar numbers framing blocks,
      // vertical Cl/Cx/Ag (left) and Ines (right) part-activity ribbons, and a vermilion conductor playhead.
      furniture(el, ctx) {
        const P = ctx.page;
        if (!P || !P.col) return;
        const pageR = P.page.getBoundingClientRect();
        const colR = P.col.getBoundingClientRect();
        const leftR = P.left.getBoundingClientRect();
        const rightR = P.right.getBoundingClientRect();
        const bodyR = P.body.getBoundingClientRect();
        if (!pageR.width || !colR.width) return;

        const z = parseFloat(getComputedStyle(P.body).zoom) || 1;
        const isStudio = ctx.surface === 'studio';
        const totalH = Math.max(bodyR.height + (bodyR.top - pageR.top) + 60 * z, pageR.height);
        const g = svg('svg', { class: 't-furn', width: pageR.width, height: totalH }, el);

        const blocks = [...P.col.querySelectorAll('[data-block]')];
        const brStroke = isStudio ? 'var(--p-her)' : 'var(--ink)';
        const boxFill = isStudio ? 'var(--t-studio-leaf)' : 'var(--leaf)';
        const boxText = isStudio ? 'var(--ink-her)' : 'var(--ink)';
        const colLeft = colR.left - pageR.left;
        const leftEdge = leftR.right - pageR.left;
        const gutterW = Math.max(12, colR.left - leftR.right);

        let firstBlockY = bodyR.top - pageR.top + 80 * z;
        let lastBlockY = bodyR.top - pageR.top + bodyR.height;

        const blockFracs = [];
        if (blocks.length) {
          const r0 = blocks[0].getBoundingClientRect();
          const rN = blocks[blocks.length - 1].getBoundingClientRect();
          firstBlockY = r0.top - pageR.top - 10 * z;
          lastBlockY = Math.max(rN.bottom - pageR.top + 20 * z, firstBlockY + 120 * z);
        }

        // 1. Orchestral system brackets + boxed Bodoni Moda bar numbers (scaled with zoom, clamped inside gutter)
        let fnIdx = 0;
        const firstBlkL = blocks.length ? (blocks[0].getBoundingClientRect().left - pageR.left) : colLeft;
        const colPadL = Math.max(0, firstBlkL - colLeft);
        const wantBx = isStudio ? 9 * z : 12 * z;
        let bx = colLeft - Math.min(wantBx, Math.max(5, gutterW * 0.28));
        // When a narrow viewport compresses the gutter in Studio, ease the bracket into Studio's left leaf padding
        // (keeping clear of the prose) so boxed bar numbers retain full width and clear the left margin.
        if (isStudio && colPadL >= 12 * z && (bx - leftEdge) < 35 * z) {
          const shift = Math.min(35 * z - (bx - leftEdge), colPadL - 12 * z);
          if (shift > 0) bx += shift;
        }
        const brGap = Math.min(4 * z, Math.max(3, (bx - leftEdge) * 0.11));
        const maxBoxW = Math.max(16, (bx - leftEdge) - brGap - 8);
        blocks.forEach((blk, idx) => {
          const br = blk.getBoundingClientRect();
          if (br.height < 4) return;
          const y0 = br.top - pageR.top;
          const y1 = br.bottom - pageR.top;
          blockFracs.push((y0 - firstBlockY) / Math.max(1, lastBlockY - firstBlockY));

          const isFn = blk.classList.contains('footnote');
          let numStr = blk.querySelector('.pn')?.textContent?.trim();
          if (!numStr) {
            if (isFn) numStr = fnIdx++ === 0 ? '*' : '†';
            else numStr = String(idx + 1);
          }

          const boxW = Math.min((numStr.length > 2 ? 26 : 22) * z, maxBoxW);
          const boxH = 20 * z;
          const boxX = Math.max(leftEdge + 4, bx - boxW - brGap);
          const boxY = y0 + 2 * z;
          const barFont = Math.max(10.5, Math.min(12 * z, boxW * 0.62));

          svg('rect', {
            x: boxX, y: boxY, width: boxW, height: boxH,
            fill: boxFill, stroke: brStroke, 'stroke-width': (1.6 * Math.sqrt(z)).toFixed(2),
          }, g);
          const txt = svg('text', {
            x: boxX + boxW / 2, y: boxY + boxH * 0.72,
            'text-anchor': 'middle', class: 't-barnum', fill: boxText,
            style: `font-size:${barFont.toFixed(1)}px`,
          }, g);
          txt.textContent = numStr;

          // 3px mitered system bracket hugging the paragraph block
          const by0 = Math.min(y0 + 22 * z, y0 + 6 * z);
          const by1 = Math.max(y1 - 3 * z, by0 + 10 * z);
          const arm = Math.max(3 * z, Math.min(6 * z, (isStudio ? firstBlkL - 4 * z : colLeft - 1) - bx));
          svg('path', {
            d: `M${bx + arm} ${by0 - 2 * z} L${bx} ${by0 + 2 * z} L${bx} ${by1 - 2 * z} L${bx + arm} ${by1 + 2 * z}`,
            fill: 'none', stroke: brStroke, 'stroke-width': (2.6 * Math.sqrt(z)).toFixed(2), 'stroke-linejoin': 'miter',
          }, g);
        });

        // Helper: live screen-space anchor range matching pageR coordinates at any CSS zoom
        const itemSpan = (it, fallbackH) => {
          const anchorEl = it.anchor && it.anchor.isConnected ? it.anchor : null;
          if (anchorEl) {
            const ar = anchorEl.getBoundingClientRect();
            return [ar.top - pageR.top, ar.bottom - pageR.top];
          }
          if (it.el && it.el.isConnected) {
            const er = it.el.getBoundingClientRect();
            return [er.top - pageR.top, er.top - pageR.top + Math.min(fallbackH * z, er.height)];
          }
          const y0 = bodyR.top - pageR.top + (it._top || 0) * z;
          return [y0, y0 + fallbackH * z];
        };

        // 2. Vertical part-activity ribbons beside the margins (only when viewport has safe room)
        const ribTop = Math.max(bodyR.top - pageR.top + 8 * z, firstBlockY - 12 * z);
        const ribH = Math.max(120 * z, lastBlockY - ribTop);

        // Left: Cl / Cx / Ag part ribbons outside .margin.left
        const leftSpace = leftR.left - pageR.left;
        if (leftSpace >= 42 * z) {
          const pitch = (leftSpace >= 58 * z ? 14 : 12) * z;
          const rwL = 8 * z;
          const rx0 = Math.max(16 * z, leftSpace - pitch * 3 - 8 * z);
          const agList = [
            ['claude', 'Cl', 0],
            ['codex', 'Cx', pitch],
            ['antigravity', 'Ag', pitch * 2],
          ];
          const agX = {};
          agList.forEach(([aid, short, dx]) => {
            const x = rx0 + dx;
            agX[aid] = x + rwL / 2;
            const col = agentInkVar(aid);
            svg('rect', { x, y: ribTop, width: rwL, height: ribH, fill: col, 'fill-opacity': '0.13' }, g);
            svg('rect', { x, y: ribTop - 3 * z, width: rwL, height: 3.5 * z, fill: col }, g);
            // Named on hover only: two-letter labels at this size read as noise.
            svg('title', {}, g.lastChild).textContent = AX.A.agent(aid)?.name || short;
          });

          (P.items?.left || []).forEach(it => {
            if (!it.agent || !agX[it.agent]) return;
            const [y0, y1] = itemSpan(it, 40);
            drawRibbonArt(g, it.agent, agX[it.agent], y0, Math.max(y1, y0 + 16 * z));
          });
        }

        // Right: Ines vermilion part ribbon outside .margin.right (Reader only, where her notes live)
        const rightStart = rightR.right - pageR.left + 14 * z;
        if (!isStudio && pageR.width - rightStart >= 48 * z) {
          const rw = 16 * z;
          svg('rect', { x: rightStart, y: ribTop, width: rw, height: ribH, fill: 'var(--p-her)', 'fill-opacity': '0.08' }, g);
          svg('rect', { x: rightStart, y: ribTop - 3 * z, width: rw, height: 3.5 * z, fill: 'var(--p-her)' }, g);
          svg('rect', { x: rightStart, y: ribTop, width: 1.8 * z, height: ribH, fill: 'var(--p-her)', 'fill-opacity': '0.52' }, g);
          const lbl = svg('text', {
            x: rightStart + rw / 2, y: ribTop - 8 * z, 'text-anchor': 'middle',
            class: 't-part-lbl is-her', fill: 'var(--ink-her)',
            style: `font-size:${(12 * z).toFixed(1)}px`,
          }, g);
          lbl.textContent = 'Ines';

          (P.items?.right || []).forEach(it => {
            if (it.kind !== 'her') return;
            const [y0, y1] = itemSpan(it, 28);
            const h = Math.max(14 * z, y1 - y0);
            const cx = rightStart + rw / 2 + 1;
            svg('rect', { x: cx - 1.75 * z, y: y0, width: 3.5 * z, height: h, fill: 'var(--p-her)' }, g);
            svg('rect', { x: cx - 5 * z, y: y0, width: 10 * z, height: 1.8 * z, fill: 'var(--p-her)' }, g);
          });
        }

        // 3. Fixed fine horizontal vermilion conductor playhead line along the right viewport edge (only when clear of right margin)
        if (pageR.width - (rightR.right - pageR.left) >= 26) {
          const rail = document.createElement('div');
          rail.className = 't-playhead-rail';
          const railSvg = svg('svg', { width: '18', height: '100%', style: 'position:absolute;inset:0;width:100%;height:100%' }, rail);
          svg('line', { x1: '11', y1: '0', x2: '11', y2: '100%', stroke: 'var(--rule)', 'stroke-width': '1' }, railSvg);
          blockFracs.forEach(f => {
            const pct = Math.max(0, Math.min(100, f * 100)).toFixed(1) + '%';
            svg('line', { x1: '7', y1: pct, x2: '15', y2: pct, stroke: brStroke, 'stroke-width': '1', opacity: '0.45' }, railSvg);
          });
          const line = document.createElement('div');
          line.className = 't-playhead-line';
          const setProg = p => {
            const clamped = Math.max(0, Math.min(1, Number(p) || 0));
            line.style.top = (clamped * 100).toFixed(2) + '%';
          };
          setProg(ctx.progress || P.progress || 0);
          rail.appendChild(line);
          el.appendChild(rail);
          P.onProgress = setProg;
        }
      },
    },
  });
})();
