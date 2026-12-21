/* Paper Engine — theme manifest and slots. Ported from design/directions/05-machina. */
(function () {
  'use strict';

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
  const hexLum = hex => {
    const h = (hex || '#777777').replace('#', '');
    const n = parseInt(h.length === 3 ? h.split('').map(c => c + c).join('') : h, 16);
    return ((n >> 16 & 255) * 0.2126 + (n >> 8 & 255) * 0.7152 + (n & 255) * 0.0722) / 255;
  };

  // Registered with the skeleton before the shell builds the Graph place.
  const GID = 'engine-planisphere';
  AX.registerGraph(GID, {
    name: 'The Planisphere',
    url: '../directions/05-machina/index.html?hud=0#graph',
    hide: '#quadrant, #q-btn, #q-hint, #q-objects, #q-veil, #legend, #pressmark, #iris, #carry',
    css: [
      '#p-graph {',
      '  top: -14% !important;',
      '  bottom: -14% !important;',
      '  left: calc(-424px * var(--fs, 1) - 14%) !important;',
      '  right: -14% !important;',
      '  transform-origin: calc(50% + 212px * var(--fs, 1)) 50% !important;',
      '  transform: scale(0.84) !important;',
      '}',
      '.pl-ov { clip-path: none !important; }',
      '.pl-ov .pl-sec { font-size: 12px !important; font-stretch: 75% !important; font-variation-settings: "wdth" 75 !important; letter-spacing: 0 !important; fill: var(--ink) !important; }',
      '.pl-ov .pl-sec.tiny { font-size: 9.4px !important; font-stretch: 75% !important; font-variation-settings: "wdth" 75 !important; letter-spacing: -0.02em !important; }',
      '.pl-ov .pl-sec.on { font-size: 13.5px !important; font-stretch: 82% !important; font-variation-settings: "wdth" 82 !important; letter-spacing: 0.02em !important; fill: var(--gules) !important; }',
      '.pl-ov .pl-yr { font-size: 12px !important; letter-spacing: -0.02em !important; paint-order: stroke !important; stroke: var(--paper) !important; stroke-width: 3px !important; stroke-linejoin: round !important; }',
      '.pl-ov .pl-yr:nth-of-type(even) { display: none !important; }',
      '.pl-ov .pl-lab { font-size: 13px !important; stroke-width: 3.6px !important; }',
      '.pl-ov .pl-lab.t-work { font-size: 14.5px !important; }',
      '.pl-ov .pl-lab.t-motif { font-size: 13.5px !important; letter-spacing: 0.04em !important; }',
      '.pl-ov .pl-lab.p-claude, .pl-ov .pl-lab.p-antigravity { font-size: 13px !important; }',
      '.pl-ov .pl-lab.p-codex { font-size: 12.4px !important; }',
      '.pl-ov .pl-lab.dim { opacity: 0.82 !important; }',
    ].join('\n'),
  });
  Object.defineProperty(AX.GRAPHS[GID], 'url', {
    configurable: true,
    enumerable: true,
    get() {
      const night = document.documentElement.dataset.light === 'night';
      return '../directions/05-machina/index.html?hud=0&theme=' + (night ? 'night' : 'day') + '#graph';
    },
  });

  const LLULL = 'BCDEFGHIK';
  const AGENT_VAR = { claude: 'var(--p-claude)', codex: 'var(--p-codex)', antigravity: 'var(--p-antigravity)' };

  // Identifying short forms used ONLY when a work's full short title does not fit on 1–2 spine lines.
  const SHORT_ALT = {
    'w-ancient-mariner': 'Ancient Mariner',
    'w-marriage-heaven-hell': 'Heaven & Hell',
    'w-worst-journey': 'Worst Journey',
    'w-tide-machine': 'Tide-Predicting Machine',
    'w-species-of-spaces': 'Species of Spaces',
    'w-sylvie-bruno': 'Sylvie & Bruno',
    'w-narrow-road': 'Narrow Road North',
    'w-family-of-engineers': 'Family of Engineers',
    'w-stevenson-essays': 'Essays on Writing',
    'w-kircher': 'Kircher’s Theatre',
    'w-snark': 'Hunting of the Snark',
    'w-mind-of-mnemonist': 'Mind of a Mnemonist',
    'w-anatomy': 'Anatomy of Melancholy',
    'w-new-nature-of-maps': 'New Nature of Maps',
    'w-origin': 'Origin of Species',
    'w-beagle': 'Voyage of the Beagle',
    'w-lighthouse-stevensons': 'Lighthouse Stevensons',
    'w-scott-journals': 'Scott’s Expedition',
    'w-ad-herennium': 'Rhetorica ad Herennium',
    'w-wharton': 'Hydrographical Surveying',
    'w-mnemosyne': 'Bilderatlas Mnemosyne',
    'w-haeckel': 'Kunstformen der Natur',
    'w-art-of-memory': 'Art of Memory',
    'w-book-of-memory': 'Book of Memory',
    'w-rings-of-saturn': 'Rings of Saturn',
    'w-poetics-of-space': 'Poetics of Space',
    'w-sea-around-us': 'Sea Around Us',
    'w-living-mountain': 'Living Mountain',
    'w-divine-comedy': 'Divine Comedy',
    'w-gravity-and-grace': 'Gravity & Grace',
    'w-arcades': 'Arcades Project',
    'w-kafka': 'Complete Stories',
    'w-encantadas': 'Piazza Tales',
    'w-lucretius': 'Nature of Things',
    'w-pym': 'Arthur Gordon Pym',
    'w-pillow-book': 'Pillow Book',
    'w-stones-of-aran': 'Stones of Aran',
  };
  const SHORT_TIGHT = {
    'w-tide-machine': 'Tide Machine',
    'w-wharton': 'Hydrographical',
    'w-lighthouse-stevensons': 'Stevensons',
    'w-ad-herennium': 'Ad Herennium',
    'w-mnemosyne': 'Mnemosyne',
    'w-haeckel': 'Kunstformen',
    'w-anatomy': 'Melancholy',
    'w-kircher': 'Kircher’s World',
    'w-narrow-road': 'Narrow Road',
  };

  function groupKey(w, sort, fourTiers) {
    if (sort === 'author') return (w.authorSort || '?').slice(0, 1).toUpperCase();
    if (sort === 'marked') {
      const c = w.annotationCount || 0;
      if (c >= 100) return '100+';
      if (c >= 70) return '70–99';
      if (c >= 55) return '55–69';
      if (fourTiers) {
        if (c >= 45) return '45–54';
        if (c >= 35) return '35–44';
      } else if (c >= 35) {
        return '35–54';
      }
      if (c >= 25) return '25–34';
      if (c >= 15) return '15–24';
      return '3–14';
    }
    return (w.acquired || '').slice(0, 4);
  }

  // Split works across 3 amphitheatre tiers (I, II, III) strictly on group boundaries.
  function splitThreeTiers(works, sort, target1, target2) {
    const n = works.length;
    if (n <= 24) return [works, [], []];
    const bounds = [];
    for (let i = 1; i < n; i++) {
      if (groupKey(works[i], sort, false) !== groupKey(works[i - 1], sort, false)) bounds.push(i);
    }
    const pickBound = (target, lo, hi) => {
      let best = target, bestDiff = Infinity;
      for (const b of bounds) {
        if (b < lo || b > hi) continue;
        const d = Math.abs(b - target);
        if (d < bestDiff) { bestDiff = d; best = b; }
      }
      return best;
    };
    const b1 = pickBound(target1, Math.round(n * 0.30), Math.round(n * 0.46));
    const b2 = pickBound(target2, Math.max(b1 + 14, Math.round(n * 0.62)), Math.round(n * 0.80));
    return [works.slice(0, b1), works.slice(b1, b2), works.slice(b2)];
  }

  // Split works across 4 amphitheatre tiers (I–IV) for narrow viewports (e.g. 1024x720) strictly on group boundaries.
  function splitFourTiers(works, sort) {
    const n = works.length;
    if (n <= 24) return [works, [], [], []];
    const bounds = [];
    for (let i = 1; i < n; i++) {
      if (groupKey(works[i], sort, true) !== groupKey(works[i - 1], sort, true)) bounds.push(i);
    }
    const pickBound = (target, lo, hi) => {
      let best = target, bestDiff = Infinity;
      for (const b of bounds) {
        if (b < lo || b > hi) continue;
        const d = Math.abs(b - target);
        if (d < bestDiff) { bestDiff = d; best = b; }
      }
      return best;
    };
    const b1 = pickBound(24, 18, 29);
    const b2 = pickBound(47, b1 + 15, 55);
    const b3 = pickBound(69, b2 + 14, 77);
    return [works.slice(0, b1), works.slice(b1, b2), works.slice(b2, b3), works.slice(b3)];
  }

  function wrapLines(str, availPx, fs, allowTwo) {
    const est = s => s.length * fs * 0.52;
    if (est(str) <= availPx || !allowTwo) return { lines: [str], maxW: est(str) };
    const words = str.split(/\s+/);
    if (words.length < 2) return { lines: [str], maxW: est(str) };
    let best = null, bestScore = Infinity;
    for (let i = 1; i < words.length; i++) {
      const a = words.slice(0, i).join(' ');
      const b = words.slice(i).join(' ');
      const wA = est(a), wB = est(b);
      const score = Math.max(wA, wB) + Math.abs(wA - wB) * 0.22;
      if (score < bestScore) { bestScore = score; best = { lines: [a, b], maxW: Math.max(wA, wB) }; }
    }
    return best;
  }

  function chooseSpineLines(w, availPx, fs, allowTwo) {
    const base = (w.short || w.title).trim();
    const candidates = [base, SHORT_ALT[w.id], SHORT_TIGHT[w.id]].filter((v, i, arr) => v && arr.indexOf(v) === i);
    for (const cand of candidates) {
      const r = wrapLines(cand, availPx, fs, allowTwo);
      if (r.maxW <= availPx * 1.04) return r;
    }
    return wrapLines(candidates[candidates.length - 1], availPx, fs, allowTwo);
  }

  AX.theme({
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
      'agent-memory': 'Intelligences',
      discovery: 'Table',
      graph: 'Planisphere',
    },
    manuscriptsOnShelf: true,
    swatch: { ground: '#EFECE3', leaf: '#F6F4EC', ink: '#1A1916', accent: '#B32A1C', chips: ['#EFECE3', '#1A1916', '#B32A1C'] },
    graph: GID,
    reading: 'The Library is a three-tier semicircular memory theatre: books read clockwise along tiers I, II and III with her three manuscripts standing in gules in the central orchestra. Horizontal line density on each spine reports cloth tone; red edge marks or a red bar across the cloth mark her place in books she is reading; a red ray above reports how many notes she made in it. Hovering or stepping with the arrow keys draws a reading glass over that book and its neighbours and opens its full title plate. On the reading page, her notes stand on the right in red italic behind a solid gules rule. Agents speak on the left under Petra Sancta hatch bands: horizontal azure lines for Claude Code (IBM Plex Sans), stippled gold for Codex (IBM Plex Mono), and diagonal vert for Antigravity (Space Grotesk). Solid rules mark asserted records; pecked rules mark machine inference.',
    slots: {
      // ---------- THE THEATRE: three-tier curved amphitheatre of all 89 works + central manuscript orchestra + reading glass ----------
      shelf(container, ctx, AX) {
        const wrap = document.createElement('div');
        wrap.className = 'pe-theatre';
        container.append(wrap);

        const plate = document.createElement('div');
        plate.className = 'pe-tip';
        plate.hidden = true;
        wrap.append(plate);

        // Classical triptych in the central orchestra: Datum (left), The Unlit Coast (center), Existence Doubtful (right).
        const msMap = {};
        AX.A.manuscripts.forEach(m => { msMap[m.id] = m; });
        const msOrder = ['ms-datum', 'ms-unlit', 'ms-doubtful']
          .map(id => msMap[id])
          .filter(Boolean)
          .concat(AX.A.manuscripts.filter(m => !['ms-datum', 'ms-unlit', 'ms-doubtful'].includes(m.id)));

        let byId = {};
        let tierLists = [];
        let lastSize = '';
        let currentCtx = ctx;
        let hoveredId = null;
        let lastSelectedId = ctx.selected;
        let selectionInteracted = false;
        let shelfFocused = false;
        let isNarrow = false;
        let pointerDown = false;

        // Reorder SVG siblings in paint order only when needed and never while a pointer press is in flight,
        // so Chromium never cancels a click or dblclick by detaching the target between mousedown and mouseup.
        function raiseNodes(parent, nodes) {
          if (!parent || !nodes.length || pointerDown) return;
          const kids = parent.children;
          const n = nodes.length;
          let same = kids.length >= n;
          if (same) {
            for (let i = 0; i < n; i++) {
              if (kids[kids.length - n + i] !== nodes[i]) { same = false; break; }
            }
          }
          if (same) return;
          nodes.forEach(node => {
            if (node.parentNode !== parent) return;
            if (typeof parent.moveBefore === 'function') {
              try { parent.moveBefore(node, null); return; } catch (e) {}
            }
            parent.append(node);
          });
        }

        function positionPlateFor(id) {
          const rec = byId[id];
          if (!rec || !rec.g || !rec.g.isConnected) { plate.hidden = true; return; }
          const item = rec.item;
          plate.innerHTML = '';
          const tEl = document.createElement('div');
          tEl.className = 'pe-tip-t' + (item.isMs ? ' ms' : '');
          tEl.textContent = item.title;
          const mEl = document.createElement('div');
          mEl.className = 'pe-tip-m';
          if (item.isMs) {
            mEl.textContent = `Her manuscript · ${item.kind}`;
          } else {
            const yr = item.acquired ? item.acquired.slice(0, 4) : (item.yearLabel || '');
            mEl.textContent = `${item.author || ''}${yr ? ' · ' + yr : ''}`;
          }
          plate.append(tEl, mEl);
          plate.hidden = false;

          const wr = wrap.getBoundingClientRect();
          const boxEl = rec.g.querySelector('.pe-box') || rec.g;
          const br = boxEl.getBoundingClientRect();
          if (!wr.width || !br.width) { plate.hidden = true; return; }

          const tw = plate.offsetWidth || 220;
          const th = plate.offsetHeight || 46;
          const cxItem = (br.left + br.right) / 2 - wr.left;
          const topItem = br.top - wr.top;
          const botItem = br.bottom - wr.top;
          const rightItem = br.right - wr.left;
          const leftItem = br.left - wr.left;

          // Place cleanly beside the spine (away from screen edges) so it never obscures the spine itself.
          let left, top;
          if (item.isMs) {
            left = Math.max(12, Math.min(wr.width - tw - 12, cxItem - tw / 2));
            top = Math.max(8, topItem - th - 14);
          } else {
            const gapX = isNarrow ? 26 : 38;
            const placeRight = cxItem < wr.width * 0.54;
            left = placeRight ? rightItem + gapX : leftItem - tw - gapX;
            if (left + tw > wr.width - 12) left = leftItem - tw - gapX;
            if (left < 12) left = rightItem + gapX;
            left = Math.max(12, Math.min(wr.width - tw - 12, left));
            top = Math.max(8, Math.min(wr.height - th - 8, (topItem + botItem) / 2 - th / 2));
          }
          plate.style.left = Math.round(left) + 'px';
          plate.style.top = Math.round(top) + 'px';
        }

        function applyLens() {
          const activeId = hoveredId || ((shelfFocused || selectionInteracted || isNarrow) ? currentCtx.selected : null);
          const activeRec = activeId ? byId[activeId] : null;

          // Clear lens classes across all items
          for (const id in byId) {
            const g = byId[id].g;
            g.classList.remove('lens-0', 'lens-1', 'lens-2');
          }

          if (activeRec && activeRec.tierIdx >= 0) {
            const list = tierLists[activeRec.tierIdx] || [];
            const idx = activeRec.idxInTier;
            const order = [];
            for (let d = 2; d >= 0; d--) {
              const a = idx - d, b = idx + d;
              if (a >= 0 && a < list.length) {
                list[a].g.classList.add('lens-' + d);
                order.push(list[a].g);
              }
              if (d > 0 && b >= 0 && b < list.length) {
                list[b].g.classList.add('lens-' + d);
                order.push(list[b].g);
              }
            }
            // Lift magnified books cleanly above flat neighbours, focal book on top
            raiseNodes(activeRec.parent, order);
          } else if (activeRec && activeRec.isMs) {
            activeRec.g.classList.add('lens-0');
            raiseNodes(activeRec.parent, [activeRec.g]);
          }

          // Ensure selected book stays prominent on top unless hovered book is on the same tier
          const selRec = byId[currentCtx.selected];
          if (selRec && (!activeRec || activeRec.parent !== selRec.parent)) {
            raiseNodes(selRec.parent, [selRec.g]);
          }

          // At rest the detail bar below already names the selection: open the plate only on hover, focus or a step.
          if (activeId && (hoveredId || shelfFocused || selectionInteracted)) {
            positionPlateFor(activeId);
          } else {
            plate.hidden = true;
          }
        }

        function draw() {
          const W = Math.max(640, container.clientWidth || wrap.clientWidth || window.innerWidth);
          const H = Math.max(360, container.clientHeight || wrap.clientHeight || Math.round(window.innerHeight - 250));
          const sc = AX.scale || 1;
          const keySize = `${W}x${H}@${sc.toFixed(3)}`;
          if (keySize === lastSize) return;
          lastSize = keySize;

          const oldSvg = wrap.querySelector('svg.pe-svg');
          if (oldSvg) oldSvg.remove();
          byId = {};
          tierLists = [[], [], []];

          const isLarge = W >= 1450;
          const isMid = W >= 1150 && W < 1450;
          isNarrow = W < 1150;
          const fourTiers = isNarrow;
          tierLists = fourTiers ? [[], [], [], []] : [[], [], []];
          wrap.classList.toggle('narrow', isNarrow);

          // Hard font size floors: >= 11.6px * sc at 1600+, >= 10.2px at 1280 and 1024 (4 tiers)
          const baseFs = isLarge ? Math.round(11.6 * sc * 10) / 10 : 10.2;
          const maxFs = isLarge ? Math.round(13.0 * sc * 10) / 10 : isMid ? 11.2 : 10.8;

          const padX = fourTiers ? Math.max(18, Math.round(W * 0.02)) : Math.max(24, Math.round(W * 0.032));
          const topPad = fourTiers ? Math.max(10, Math.round(H * 0.022)) : Math.max(16, Math.round(H * 0.034));
          const botPad = fourTiers ? 5 : Math.max(8, Math.round(H * 0.015));
          const msReserve = fourTiers ? Math.round(Math.max(46, Math.min(54, H * 0.10))) : Math.round(Math.max(58 * sc, Math.min(86 * sc, H * 0.132)));
          const bandH = fourTiers ? 17.5 : Math.round(Math.max(20 * sc, Math.min(26 * sc, H * 0.038)));
          const rayGap = fourTiers ? 5 : Math.round(Math.max(7 * sc, Math.min(12 * sc, H * 0.016)));
          const usableH = H - topPad - botPad - msReserve - (fourTiers ? 4 : 8);

          const cx = W / 2;
          let half1, R1_top, cy, rLastBandIn, lastHalf, tiers;
          const boardThick = isLarge ? Math.round(7 * sc * 10) / 10 : fourTiers ? 4.5 : 5.5;

          if (fourTiers) {
            const bookSum = usableH - 4 * bandH - 3 * rayGap;
            const maxH1 = Math.round(bookSum * 0.258);
            const maxH2 = Math.round(bookSum * 0.252);
            const maxH3 = Math.round(bookSum * 0.247);
            const maxH4 = Math.round(bookSum * 0.243);
            half1 = 16.5;
            R1_top = (W / 2 - padX) / Math.sin(half1 * D);
            const R1 = R1_top - maxH1;
            const R2 = R1 - (maxH2 + bandH + rayGap);
            const R3 = R2 - (maxH3 + bandH + rayGap);
            const R4 = R3 - (maxH4 + bandH + rayGap);
            cy = topPad + R1_top;
            rLastBandIn = R4 - bandH;
            const maxY4 = H - botPad - 4;
            const cosMax4 = Math.min(0.995, Math.max(0.75, (cy - maxY4) / rLastBandIn));
            const half4 = Math.min(16.0, Math.max(12, Math.acos(cosMax4) / D));
            const half2 = half1 - (half1 - half4) * 0.33;
            const half3 = half1 - (half1 - half4) * 0.67;
            lastHalf = half4;
            const [t1Works, t2Works, t3Works, t4Works] = splitFourTiers(currentCtx.works, currentCtx.sort);
            tiers = [
              { roman: 'I', tierIdx: 0, works: t1Works, half: half1, rShelf: R1, maxH: maxH1, minH: Math.round(maxH1 * 0.90), maxRay: 7.5, isLast: false },
              { roman: 'II', tierIdx: 1, works: t2Works, half: half2, rShelf: R2, maxH: maxH2, minH: Math.round(maxH2 * 0.90), maxRay: 6.5, isLast: false },
              { roman: 'III', tierIdx: 2, works: t3Works, half: half3, rShelf: R3, maxH: maxH3, minH: Math.round(maxH3 * 0.90), maxRay: 6.0, isLast: false },
              { roman: 'IV', tierIdx: 3, works: t4Works, half: half4, rShelf: R4, maxH: maxH4, minH: Math.round(maxH4 * 0.90), maxRay: 5.5, isLast: true },
            ];
          } else {
            const maxH1 = Math.round((usableH - 3 * bandH - 2 * rayGap) * 0.345);
            const maxH2 = Math.round((usableH - 3 * bandH - 2 * rayGap) * 0.332);
            const maxH3 = Math.round((usableH - 3 * bandH - 2 * rayGap) * 0.323);
            const step12 = maxH2 + bandH + rayGap;
            const step23 = maxH3 + bandH + rayGap;
            // Gentle sweeping amphitheatre curvature: max tilt <= 23.5 deg from upright
            half1 = 23.5;
            R1_top = (W / 2 - padX) / Math.sin(half1 * D);
            const R1 = R1_top - maxH1;
            const R2 = R1 - step12;
            const R3 = R2 - step23;
            cy = topPad + R1_top;
            // Bound Tier III's angular span so its outer end-caps stay cleanly inside H
            rLastBandIn = R3 - bandH;
            const maxY3 = H - botPad - 8;
            const cosMax3 = Math.min(0.992, Math.max(0.75, (cy - maxY3) / rLastBandIn));
            const half3 = Math.min(22.6, Math.max(16, Math.acos(cosMax3) / D));
            const half2 = (half1 + half3) / 2 + 0.4;
            lastHalf = half3;
            const [t1Works, t2Works, t3Works] = splitThreeTiers(currentCtx.works, currentCtx.sort, 35, 65);
            tiers = [
              { roman: 'I', tierIdx: 0, works: t1Works, half: half1, rShelf: R1, maxH: maxH1, minH: Math.round(maxH1 * 0.85), maxRay: isLarge ? 14 : 10, isLast: false },
              { roman: 'II', tierIdx: 1, works: t2Works, half: half2, rShelf: R2, maxH: maxH2, minH: Math.round(maxH2 * 0.85), maxRay: isLarge ? 11 : 8, isLast: false },
              { roman: 'III', tierIdx: 2, works: t3Works, half: half3, rShelf: R3, maxH: maxH3, minH: Math.round(maxH3 * 0.85), maxRay: isLarge ? 10 : 7.5, isLast: true },
            ];
          }

          const svg = el('svg', { class: 'pe-svg', width: W, height: H, viewBox: `0 0 ${W} ${H}` });

          // Architectural compass framing arcs above Tier I
          const gFrame = el('g', { class: 'pe-frame' });
          const rFrame = R1_top + (isLarge ? 15 : fourTiers ? 8.5 : 11);
          const aF0 = -90 - half1 - 1.2, aF1 = -90 + half1 + 1.2;
          gFrame.append(
            el('path', { class: 'pe-faint', d: arc(cx, cy, rFrame, aF0, aF1) }),
            el('path', { class: 'pe-faint', d: arc(cx, cy, rFrame - 3.5, aF0, aF1) })
          );
          let outerTicks = '';
          for (let a = Math.ceil(aF0); a <= Math.floor(aF1); a += 1) {
            const major = Math.abs(a + 90) % 5 === 0;
            const [x0, y0] = pt(cx, cy, rFrame - (major ? 6 : 3), a);
            const [x1, y1] = pt(cx, cy, rFrame, a);
            outerTicks += `M${f(x0)} ${f(y0)}L${f(x1)} ${f(y1)}`;
          }
          gFrame.append(el('path', { class: 'pe-faint', d: outerTicks }));
          svg.append(gFrame);

          const gLimbs = el('g', { class: 'pe-limbs' });
          const gBooksAll = el('g', { class: 'pe-books-all' });

          tiers.forEach(tier => {
            if (!tier.works.length) return;
            const { roman, tierIdx, works, half, rShelf, maxH, minH, maxRay, isLast } = tier;
            const a0 = -90 - half;
            const a1 = -90 + half;
            const rBoardOut = rShelf - 1.5;
            const rBoardIn = rBoardOut - boardThick;
            const rBandIn = rShelf - bandH;
            const rYr = (rBoardIn + rBandIn) / 2;

            const gLimb = el('g', { class: 'pe-limb' });
            const padDeg = (isLarge ? 14 : 11) / rShelf / D;
            const aPad0 = a0 - padDeg;
            const aPad1 = a1 + padDeg;

            const hatchStep = Math.max(0.14, (2.3 / rBoardOut) / D);
            gLimb.append(
              el('path', { class: 'pe-ln', d: arc(cx, cy, rBoardOut, aPad0, aPad1) }),
              el('path', { class: 'pe-ln', d: arc(cx, cy, rBoardIn, aPad0, aPad1) }),
              el('path', { class: 'pe-hx', d: radialHatch(cx, cy, rBoardIn, rBoardOut, aPad0, aPad1, hatchStep) }),
              el('path', { class: 'pe-ln', d: arc(cx, cy, rBandIn, aPad0, aPad1) })
            );

            // Fine graduation ticks along the bottom edge of the index band
            let bandTicks = '';
            const tickStep = 0.5;
            for (let a = Math.ceil(a0 * 2) / 2; a <= Math.floor(a1 * 2) / 2; a += tickStep) {
              const major = Math.abs(Math.round(a * 2) % 10) === 0;
              const [x0, y0] = pt(cx, cy, rBandIn, a);
              const [x1, y1] = pt(cx, cy, rBandIn + (major ? 4.5 : 2.5), a);
              bandTicks += `M${f(x0)} ${f(y0)}L${f(x1)} ${f(y1)}`;
            }
            gLimb.append(el('path', { class: 'pe-hair', d: bandTicks }));

            // Left start terminus + red clockwise arrow + Roman numeral I / II / III
            const [s0x, s0y] = pt(cx, cy, rBandIn, aPad0);
            const [s1x, s1y] = pt(cx, cy, rBoardOut + 3, aPad0);
            gLimb.append(el('path', { class: 'pe-ln', d: `M${f(s0x)} ${f(s0y)}L${f(s1x)} ${f(s1y)}` }));

            const rMidB = (rBoardIn + rBoardOut) / 2;
            const [ax, ay] = pt(cx, cy, rMidB, aPad0 + padDeg * 0.35);
            const arrowSize = isLarge ? 5.0 : 4.2;
            gLimb.append(el('path', {
              class: 'pe-start-arrow',
              d: `M${f(-arrowSize * 0.7)} ${f(arrowSize * 0.65)}L${f(arrowSize * 0.9)} 0L${f(-arrowSize * 0.7)} ${f(-arrowSize * 0.65)}Z`,
              transform: `translate(${f(ax)} ${f(ay)}) rotate(${f(aPad0 + 90)})`,
            }));

            const [rx, ry] = pt(cx, cy, rYr, aPad0 - (isLarge ? 14 * sc : 11) / rYr / D);
            const rLab = el('text', {
              class: 'pe-tier-num',
              x: f(Math.max(12, rx)),
              y: f(Math.min(H - 10, ry)),
              'text-anchor': 'middle',
              'dominant-baseline': 'central',
              style: `font-size:${isLarge ? Math.round(12 * sc * 10) / 10 : 10.5}px`,
            });
            rLab.textContent = roman;
            gLimb.append(rLab);

            // Right end terminus: open continuation chevron on I & II, solid double stop-bar on III
            const [e0x, e0y] = pt(cx, cy, rBandIn, aPad1);
            const [e1x, e1y] = pt(cx, cy, rBoardOut + 3, aPad1);
            gLimb.append(el('path', { class: 'pe-ln', d: `M${f(e0x)} ${f(e0y)}L${f(e1x)} ${f(e1y)}` }));
            if (isLast) {
              const barGap = 3.5 / rShelf / D;
              const [e2x, e2y] = pt(cx, cy, rBandIn, aPad1 - barGap);
              const [e3x, e3y] = pt(cx, cy, rBoardOut + 3, aPad1 - barGap);
              gLimb.append(el('path', { class: 'pe-ln', d: `M${f(e2x)} ${f(e2y)}L${f(e3x)} ${f(e3y)}` }));
            } else {
              const [cxp, cyp] = pt(cx, cy, rMidB, aPad1 - padDeg * 0.35);
              gLimb.append(el('path', {
                class: 'pe-cont-arrow',
                d: `M${f(-arrowSize * 0.6)} ${f(-arrowSize * 0.6)}L${f(arrowSize * 0.65)} 0L${f(-arrowSize * 0.6)} ${f(arrowSize * 0.6)}`,
                transform: `translate(${f(cxp)} ${f(cyp)}) rotate(${f(aPad1 + 90)})`,
              }));
            }

            // Allocate generous, readable book widths across the tier's arc
            const arcLen = (a1 - a0) * D * rShelf;
            const gap = isLarge ? 2.4 : isMid ? 1.8 : 1.3;
            const weights = works.map(w => Math.max(21, Math.min(36, (w.spineMm || 16) * 0.45 + 15.5)));
            const sumW = weights.reduce((s, v) => s + v, 0);
            const scaleW = (arcLen - gap * (works.length - 1)) / sumW;

            let cursor = 0;
            const specs = works.map((w, idx) => {
              const wd = weights[idx] * scaleW;
              const tH = Math.max(0, Math.min(1, ((w.heightMm || 210) - 170) / (333 - 170)));
              const ht = minH + tH * (maxH - minH);
              const mid = cursor + wd / 2;
              const left = cursor - (idx > 0 ? gap / 2 : 0);
              const right = cursor + wd + (idx < works.length - 1 ? gap / 2 : 0);
              cursor += wd + gap;
              return {
                w, wd, ht,
                ang: a0 + (mid / rShelf) / D,
                leftAng: a0 + (left / rShelf) / D,
                rightAng: a0 + (right / rShelf) / D,
              };
            });

            // Group dividers and accurately centred labels on the index band
            let divPath = '';
            const groups = [];
            let lastK = null;
            specs.forEach((b, idx) => {
              const k = groupKey(b.w, currentCtx.sort, fourTiers);
              if (k !== lastK) {
                lastK = k;
                if (idx > 0) {
                  const [x0, y0] = pt(cx, cy, rBandIn, b.leftAng);
                  const [x1, y1] = pt(cx, cy, rBoardIn, b.leftAng);
                  divPath += `M${f(x0)} ${f(y0)}L${f(x1)} ${f(y1)}`;
                }
                groups.push({ key: k, a0: b.leftAng, a1: b.rightAng, n: 1, first: idx === 0, last: false });
              } else {
                const g = groups[groups.length - 1];
                g.a1 = b.rightAng;
                g.n++;
              }
            });
            if (groups.length) groups[groups.length - 1].last = true;
            gLimb.append(el('path', { class: 'pe-hair', d: divPath }));

            const fsYr = isLarge ? Math.round(10.2 * sc * 10) / 10 : 10;
            const charW = fsYr * 0.62;
            const placed = [];
            const candidates = groups.map(g => {
              const mid = (g.a0 + g.a1) / 2;
              const spanPx = (g.a1 - g.a0) * D * rYr;
              const labelW = g.key.length * charW + 4;
              return { ...g, mid, x: mid * D * rYr, spanPx, labelW, half: labelW / 2 };
            });
            candidates.sort((p, q) => {
              const pa = (p.first || p.last) ? 1 : 0;
              const qa = (q.first || q.last) ? 1 : 0;
              if (pa !== qa) return qa - pa;
              return q.spanPx - p.spanPx;
            });
            candidates.forEach(g => {
              let placeAng = g.mid;
              let anchor = 'middle';
              let x0 = g.x - g.half;
              let x1 = g.x + g.half;
              if (g.labelW > g.spanPx + 4) {
                if (g.first) {
                  placeAng = g.a1 - (2 / rYr) / D;
                  anchor = 'end';
                  x1 = placeAng * D * rYr;
                  x0 = x1 - g.labelW;
                } else if (g.last) {
                  placeAng = g.a0 + (2 / rYr) / D;
                  anchor = 'start';
                  x0 = placeAng * D * rYr;
                  x1 = x0 + g.labelW;
                } else {
                  return;
                }
              }
              if (placed.some(p => x0 < p.x1 + 5 && x1 > p.x0 - 5)) return;
              placed.push({ x0, x1 });
              const [tx, ty] = pt(cx, cy, rYr, placeAng);
              const t = el('text', {
                class: 'pe-yr',
                x: f(tx),
                y: f(ty),
                transform: `rotate(${f(placeAng + 90)} ${f(tx)} ${f(ty)})`,
                'text-anchor': anchor,
                'dominant-baseline': 'central',
                style: `font-size:${fsYr}px`,
              });
              t.textContent = g.key;
              gLimb.append(t);
            });
            gLimbs.append(gLimb);

            // Books standing near-upright along this tier (unified bottom-to-top spine reading direction)
            const gTier = el('g', { class: 'pe-tier' });
            specs.forEach((b, idxInTier) => {
              const w = b.w, wd = b.wd, ht = b.ht, hw = wd / 2;
              const [bx, by] = pt(cx, cy, rShelf, b.ang);
              const g = el('g', {
                class: 'pe-bk',
                'data-id': w.id,
                transform: `translate(${f(bx)} ${f(by)}) rotate(${f(b.ang + 90)})`,
              });

              const rise = el('g', { class: 'pe-rise' });
              const L = hexLum(w.spineColor);
              const hatchGap = 2.0 + 4.2 * Math.pow(L, 1.3);

              // Size spine font strictly at or above viewport floor; drop author before shrinking title.
              const canTwo = wd >= baseFs * 1.92;
              // Shorter head/foot bands at narrow widths maximize cartouche length so 10.2px titles fit cleanly.
              const avail = ht - (fourTiers ? 6 : 14);
              // Try larger size first for short 1-line titles on wide spines, never dropping below baseFs.
              let fs = baseFs;
              let chosen = chooseSpineLines(w, avail, fs, canTwo);
              if (chosen.lines.length === 1 && wd >= maxFs * 1.9) {
                const bigTry = chooseSpineLines(w, avail, maxFs, false);
                if (bigTry.lines.length === 1 && bigTry.lines[0] === chosen.lines[0] && bigTry.maxW <= avail * 0.98) {
                  fs = maxFs;
                  chosen = bigTry;
                }
              }

              const labelLen = Math.min(avail, Math.max(30, chosen.maxW + (fourTiers ? 5 : 10)));
              const lineStep = fs * 1.06;
              const cyLabel = -ht * 0.5;
              const z0 = cyLabel - labelLen / 2;
              const z1 = cyLabel + labelLen / 2;

              let hd = '';
              for (let y = -1.8; y > z1; y -= hatchGap) hd += `M${f(-hw)} ${f(y)}H${f(hw)}`;
              for (let y = z0; y > -ht + 1.8; y -= hatchGap) hd += `M${f(-hw)} ${f(y)}H${f(hw)}`;
              hd += `M${f(-hw)} ${f(z0)}H${f(hw)}M${f(-hw)} ${f(z1)}H${f(hw)}`;

              rise.append(
                el('rect', { class: 'pe-sel-frame', x: f(-hw - 2.6), y: f(-ht - 2.6), width: f(wd + 5.2), height: f(ht + 5.2) }),
                el('rect', { class: 'pe-box', x: f(-hw), y: f(-ht), width: f(wd), height: f(ht) }),
                el('path', { class: 'pe-h', d: hd })
              );

              // Reading progress mark: full red rule across hatched cloth outside the title cartouche;
              // inside the cartouche, broken into two opposing engraved margin ticks at the spine edges
              // so the red mark never crosses title letters.
              if (w.status === 'reading' || w.status === 'rereading') {
                const py = -(3.5 + (ht - 7) * (w.progress || 0.4));
                const outerX = hw + Math.min(1.6, gap * 0.72);
                const inTitleZone = py >= z0 - 2.5 && py <= z1 + 2.5;
                if (inTitleZone) {
                  const textHalfW = chosen.lines.length === 2
                    ? (lineStep * 0.5 + fs * 0.39)
                    : (fs * 0.46);
                  const innerX = Math.max(textHalfW + 1.5, hw - 4.2);
                  const tickIn = Math.min(hw - 0.5, innerX);
                  rise.append(el('path', {
                    class: 'pe-prog',
                    d: `M${f(-outerX)} ${f(py)}H${f(-tickIn)}M${f(tickIn)} ${f(py)}H${f(outerX)}`,
                  }));
                } else {
                  rise.append(el('path', {
                    class: 'pe-prog',
                    d: `M${f(-outerX)} ${f(py)}H${f(outerX)}`,
                  }));
                }
              }

              // Unified bottom-to-top spine lettering (rotate(-90)): zero mid-arc flips, within +-23.5 deg of upright.
              chosen.lines.forEach((ln, li) => {
                const dx = chosen.lines.length === 2 ? (li === 0 ? -lineStep * 0.5 : lineStep * 0.5) : 0;
                const t = el('text', {
                  class: 'pe-t',
                  x: 0,
                  y: 0,
                  transform: `translate(${f(dx)} ${f(cyLabel)}) rotate(-90)`,
                  'text-anchor': 'middle',
                  'dominant-baseline': 'central',
                  style: `font-size:${f(fs)}px`,
                });
                t.textContent = ln;
                // Gentle textLength cap only if a line slightly exceeds the cartouche
                if (ln.length * fs * 0.52 > avail) {
                  t.setAttribute('textLength', f(avail - 2));
                  t.setAttribute('lengthAdjust', 'spacing');
                }
                rise.append(t);
              });

              // Red annotation ray above spine
              if (w.annotationCount) {
                const rayLen = Math.min(maxRay, 3 + (maxRay - 3) * Math.sqrt(w.annotationCount / 212));
                rise.append(el('path', { class: 'pe-ray', d: `M0 ${f(-ht - 2.5)}V${f(-ht - 2.5 - rayLen)}` }));
              }

              const leadLen = Math.max(14, bandH * 0.72);
              g.append(
                el('rect', { class: 'pe-hit', x: f(-hw), y: f(-ht), width: f(wd), height: f(ht) }),
                rise,
                el('path', { class: 'pe-match-foot', d: `M0 1.5V${f(boardThick + 4)}` }),
                el('path', { class: 'pe-lead-ln', d: `M0 1.5V${f(leadLen)}` }),
                el('path', { class: 'pe-lead', d: `M0 ${f(leadLen)}c-2.5 3.0 -3.4 5.2 -3.4 6.8a3.4 3.4 0 0 0 6.8 0c0 -1.6 -0.9 -3.8 -3.4 -6.8Z` })
              );

              g.addEventListener('pointerenter', () => { if (hoveredId !== w.id) { hoveredId = w.id; applyLens(); } });
              g.addEventListener('pointerleave', () => { if (hoveredId === w.id) { hoveredId = null; applyLens(); } });
              gTier.append(g);
              const rec = { g, parent: gTier, tierIdx, idxInTier, item: w, isMs: false };
              byId[w.id] = rec;
              tierLists[tierIdx].push(rec);
            });

            gBooksAll.append(gTier);
          });

          // Central Orchestra Arch + Her Three Manuscripts in Petra Sancta gules
          const gStage = el('g', { class: 'pe-stage' });
          const rStageOuter = rLastBandIn - (fourTiers ? 3 : 4);
          const rStageInner = rStageOuter - (isLarge ? 7 : fourTiers ? 4.5 : 5.5);
          const stageHalf = lastHalf - 0.4;
          gStage.append(
            el('path', { class: 'pe-hair', d: arc(cx, cy, rStageOuter, -90 - stageHalf, -90 + stageHalf) }),
            el('path', { class: 'pe-hx', d: radialHatch(cx, cy, rStageInner, rStageOuter, -90 - stageHalf, -90 + stageHalf, 0.24) }),
            el('path', { class: 'pe-ln', d: arc(cx, cy, rStageInner, -90 - stageHalf, -90 + stageHalf) })
          );

          const plinthY = H - botPad - (fourTiers ? 3 : 4);
          const dyPlinth = cy - plinthY;
          const maxChordHalf = Math.sqrt(Math.max(100, rStageInner * rStageInner - dyPlinth * dyPlinth)) - 14;
          const plinthHalf = Math.min(maxChordHalf, isLarge ? Math.round(320 * sc) : isMid ? 260 : 210);
          gStage.append(
            el('path', { class: 'pe-ms-plinth', d: `M${f(cx - plinthHalf)} ${f(plinthY)}H${f(cx + plinthHalf)}` }),
            el('path', { class: 'pe-ms-plinth-hair', d: `M${f(cx - plinthHalf + 8)} ${f(plinthY + 3)}H${f(cx + plinthHalf - 8)}` })
          );

          // Size the three horizontal-upright manuscript folio plates to sit cleanly beneath the curving inner arch
          const msGap = isLarge ? Math.round(18 * sc) : isMid ? 14 : 10;
          const msWCenter = Math.min(isLarge ? Math.round(190 * sc) : isMid ? 156 : 132, Math.round(plinthHalf * 0.64));
          const msWSide = Math.min(isLarge ? Math.round(168 * sc) : isMid ? 138 : 118, Math.round(plinthHalf * 0.56));
          const xOuterSide = msWCenter / 2 + msGap + msWSide;
          const archYAt = xOff => cy - Math.sqrt(Math.max(100, rStageInner * rStageInner - xOff * xOff));
          const clearCenter = Math.max(30, Math.floor(plinthY - archYAt(msWCenter / 2) - (fourTiers ? 6 : 10)));
          const clearSide = Math.max(28, Math.floor(plinthY - archYAt(Math.min(xOuterSide, rStageInner - 20)) - (fourTiers ? 6 : 10)));

          const msSpecs = [
            { m: msOrder[0], w: msWSide, h: Math.min(isLarge ? Math.round(60 * sc) : isMid ? 50 : 34, clearSide) },
            { m: msOrder[1], w: msWCenter, h: Math.min(isLarge ? Math.round(68 * sc) : isMid ? 56 : 38, clearCenter) },
            { m: msOrder[2], w: msWSide, h: Math.min(isLarge ? Math.round(60 * sc) : isMid ? 50 : 34, clearSide) },
          ].filter(s => s.m);

          const totalMsW = msSpecs.reduce((s, d) => s + d.w, 0) + msGap * Math.max(0, msSpecs.length - 1);
          let mx = cx - totalMsW / 2;
          const gMsAll = el('g', { class: 'pe-ms-group' });

          msSpecs.forEach(s => {
            const m = s.m;
            const wd = s.w, ht = s.h, hw = wd / 2;
            const xCenter = mx + hw;
            mx += wd + msGap;

            const g = el('g', {
              class: 'pe-bk pe-ms',
              'data-id': m.id,
              transform: `translate(${f(xCenter)} ${f(plinthY - 2)})`,
            });
            const rise = el('g', { class: 'pe-rise' });

            // Vertical Petra Sancta gules pale hatching on left and right margins of each manuscript plate
            const sideBand = Math.max(11, Math.round(wd * 0.11));
            const xL = -hw + sideBand;
            const xR = hw - sideBand;
            let hd = '';
            const stepX = isLarge ? 3.2 : 2.8;
            for (let xx = -hw + stepX; xx < xL - 0.5; xx += stepX) hd += `M${f(xx)} ${f(-ht + 1.5)}V${f(-1.5)}`;
            for (let xx = xR + stepX; xx < hw - 0.5; xx += stepX) hd += `M${f(xx)} ${f(-ht + 1.5)}V${f(-1.5)}`;
            hd += `M${f(xL)} ${f(-ht)}V0M${f(xR)} ${f(-ht)}V0`;

            rise.append(
              el('rect', { class: 'pe-sel-frame', x: f(-hw - 3), y: f(-ht - 3), width: f(wd + 6), height: f(ht + 6) }),
              el('rect', { class: 'pe-box', x: f(-hw), y: f(-ht), width: f(wd), height: f(ht) }),
              el('path', { class: 'pe-h', d: hd })
            );

            // Draft progress rule along the foot of the cartouche
            const prog = m.targetWords ? Math.max(0.08, Math.min(1, (m.words || 0) / m.targetWords)) : 0.5;
            const barSpan = (xR - xL) - 14;
            rise.append(
              el('path', { class: 'pe-ms-prog-bg', d: `M${f(xL + 7)} ${f(-7)}H${f(xR - 7)}` }),
              el('path', { class: 'pe-ms-prog', d: `M${f(xL + 7)} ${f(-7)}H${f(xL + 7 + barSpan * prog)}` })
            );

            const fsMs = isLarge ? Math.round(14.5 * sc * 10) / 10 : isMid ? 12.5 : 11;
            const t = el('text', {
              class: 'pe-ms-t',
              x: 0,
              y: f(-ht * 0.5 - 2),
              'text-anchor': 'middle',
              'dominant-baseline': 'central',
              style: `font-size:${fsMs}px`,
            });
            t.textContent = m.title;
            rise.append(t);

            g.append(
              el('rect', { class: 'pe-hit', x: f(-hw), y: f(-ht), width: f(wd), height: f(ht) }),
              rise,
              el('path', { class: 'pe-lead-ln', d: 'M0 1.5V9' }),
              el('circle', { class: 'pe-lead', cx: 0, cy: 9, r: 2.5 })
            );

            const tipData = { ...m, isMs: true };
            g.addEventListener('pointerenter', () => { if (hoveredId !== m.id) { hoveredId = m.id; applyLens(); } });
            g.addEventListener('pointerleave', () => { if (hoveredId === m.id) { hoveredId = null; applyLens(); } });
            gMsAll.append(g);
            byId[m.id] = { g, parent: gMsAll, tierIdx: -1, idxInTier: -1, item: tipData, isMs: true };
          });

          // Delegate click & dblclick on the SVG container (never detached on hover/focus) so every spine and plate selects reliably.
          svg.addEventListener('pointerdown', () => { pointerDown = true; });
          svg.addEventListener('pointerup', () => { pointerDown = false; });
          svg.addEventListener('pointercancel', () => { pointerDown = false; });
          svg.addEventListener('click', e => {
            pointerDown = false;
            const bk = e.target && e.target.closest ? e.target.closest('.pe-bk') : null;
            if (!bk) return;
            const id = bk.getAttribute('data-id');
            if (id && byId[id]) {
              selectionInteracted = true;
              currentCtx.select(id);
            }
          });
          svg.addEventListener('dblclick', e => {
            const bk = e.target && e.target.closest ? e.target.closest('.pe-bk') : null;
            if (!bk) return;
            const id = bk.getAttribute('data-id');
            if (id && byId[id]) currentCtx.open(id);
          });

          svg.append(gLimbs, gStage, gBooksAll, gMsAll);
          wrap.prepend(svg);
          applyState(currentCtx);
        }

        function applyState(c) {
          const selChanged = c.selected !== lastSelectedId;
          lastSelectedId = c.selected;
          if (selChanged) selectionInteracted = true;
          currentCtx = c;
          const hasMatch = !!(c.matches && c.matches.size >= 0);
          for (const id in byId) {
            const { g } = byId[id];
            const isSel = id === c.selected;
            const isHit = hasMatch && c.matches.has(id);
            const isDim = hasMatch && !isHit && !isSel;
            g.classList.toggle('on', isSel);
            g.classList.toggle('hit', isHit);
            g.classList.toggle('dim', isDim);
          }
          applyLens();
        }

        // Track keyboard focus on the single-Tab-stop shelf container so Tab + Arrow keys light up the reading glass & title plate
        container.addEventListener('focus', () => { shelfFocused = true; applyLens(); });
        container.addEventListener('blur', () => { shelfFocused = false; applyLens(); });
        wrap.addEventListener('pointerleave', () => { pointerDown = false; if (hoveredId) { hoveredId = null; applyLens(); } });

        container._update = applyState;
        draw();
        requestAnimationFrame(draw);

        if (typeof ResizeObserver !== 'undefined') {
          const ro = new ResizeObserver(() => {
            if (!container.isConnected) { ro.disconnect(); return; }
            draw();
          });
          ro.observe(container);
        }
      },

      // ---------- ORNAMENT: copperplate double plate-mark frame & corner degree reticles ----------
      ornament(container, ctx) {
        if (ctx.surface === 'graph' || ctx.surface === 'reader' || ctx.surface === 'studio') return;
        const W = window.innerWidth;
        const H = Math.max(200, window.innerHeight - 52);
        const svg = el('svg', { class: 'pe-orn', viewBox: `0 0 ${W} ${H}`, preserveAspectRatio: 'none' });
        const m1 = 8, m2 = 12;
        const isSplit = ctx.surface === 'human-memory' || ctx.surface === 'agent-memory' || ctx.surface === 'discovery';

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
        const apL = Math.max(12, Math.floor(leftR.left - 18));
        const apR = Math.min(W - 12, Math.ceil(rightR.right + 18));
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

          let herCuts = '';
          (P.items && P.items.right || []).forEach(it => {
            if (it._top == null) return;
            const a = (it._top / totalH) * SPAN;
            const [x0, y0] = pt(cx, cy, rL + 18 * u, a), [x1, y1] = pt(cx, cy, rL + 29 * u, a);
            herCuts += `M${f(x0)} ${f(y0)}L${f(x1)} ${f(y1)}`;
          });
          if (herCuts) gRot.append(el('path', { class: 'w-cut-her', d: herCuts }));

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
})();
