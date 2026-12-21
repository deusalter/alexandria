/* Fair Sheet — theme manifest, graph registration, and hydrographic slots.
   Ported from design/directions/08-chart. */
(function () {
  'use strict';
  const NS = 'http://www.w3.org/2000/svg';
  const GID = 'fairsheet-chart';
  const DATUM_Y = 2026 + 11 / 12 + 14 / 365;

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
  // Registered with the skeleton before the shell builds the Graph place.
  AX.registerGraph(GID, {
    name: 'The General Chart',
    url: '../directions/08-chart/index.html?hud=0#graph',
    hide: '.mg, .mg-side, #border, #course, .gc-cart, .gc-survey, .gc-scale',
    css: '#field { inset: 0 !important; }',
  });

  // Order motifs around the 32-point rose so related motifs sit adjacent
  function orderMotifs(A) {
    const ms = A.motifs || [];
    const n = ms.length;
    if (!n) return { deg: {}, list: [] };
    const ix = {};
    ms.forEach((m, i) => { ix[m.id] = i; });
    const sim = ms.map(() => new Float32Array(n));
    ms.forEach((m, i) => (m.related || []).forEach(r => {
      if (ix[r] != null) { sim[i][ix[r]] += 3; sim[ix[r]][i] += 3; }
    }));
    (A.works || []).forEach(w => {
      const wm = w.motifs || [];
      for (let a = 0; a < wm.length; a++) {
        for (let b = a + 1; b < wm.length; b++) {
          const i = ix[wm[a]], j = ix[wm[b]];
          if (i != null && j != null) { sim[i][j] += 0.5; sim[j][i] += 0.5; }
        }
      }
    });
    const used = new Uint8Array(n), path = [0];
    used[0] = 1;
    while (path.length < n) {
      const last = path[path.length - 1];
      let best = -1, bv = -1;
      for (let j = 0; j < n; j++) if (!used[j] && sim[last][j] > bv) { bv = sim[last][j]; best = j; }
      if (best < 0) break;
      used[best] = 1;
      path.push(best);
    }
    const deg = {};
    const list = path.map((mi, k) => {
      const d = (k / n) * 360;
      deg[ms[mi].id] = d;
      return { m: ms[mi], deg: d };
    });
    return { deg, list };
  }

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

  AX.theme({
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
    graph: GID,
    manuscriptsOnShelf: true,
    reading: 'The book is set in upright STIX Two Text on flat open water. Her notes stand on the right in firm graphite Alegreya with continuous pencil underlines. Agents speak on the left in Admiralty magenta behind broken rules and distinct beacons — pecked for Claude Code (IBM Plex Sans), dotted for Codex (Commit Mono), dash-dot for Antigravity (Bricolage Grotesque); a dotted danger ring marks an inference.',

    slots: {
      // ── Library: The Index (32-point motif compass rose + List of the Library) ──
      shelf(el, ctx, AX) {
        const A = AX.A;
        const wrap = document.createElement('div');
        wrap.className = 'fs-index';

        // Left: 32-point motif compass rose SVG
        const roseWrap = document.createElement('div');
        roseWrap.className = 'fs-rose-wrap';
        const W = 600, H = 460, CX = 300, CY = 230, R = 148;
        const rose = svgEl('svg', { class: 'fs-rose', viewBox: `0 0 ${W} ${H}`, preserveAspectRatio: 'xMidYMid meet' });

        // Corner buff headlands framing the rose
        const bg = svgEl('g');
        bg.innerHTML =
          '<path class="r-sh2" d="M518 0 H600 V112 C572 88 548 54 518 0 Z M0 366 C28 388 56 420 74 460 H0 Z M508 460 C534 420 564 390 600 366 V460 Z"/>' +
          '<path class="r-sh1" d="M540 0 H600 V86 C578 66 560 38 540 0 Z M0 394 C22 412 40 436 52 460 H0 Z M532 460 C552 432 574 408 600 390 V460 Z"/>' +
          '<path class="r-land" d="M562 0 H600 V60 C584 46 572 24 562 0 Z M0 420 C14 432 24 446 32 460 H0 Z M556 460 C570 442 586 426 600 412 V460 Z"/>';
        rose.append(bg);

        // Motif angular ordering around the 32-point rose
        const ordered = orderMotifs(A);
        const mDeg = ordered.deg;

        // Compute station positions for all 89 works + 3 manuscripts
        const works = ctx.works;
        const mss = A.manuscripts || [];
        const allItems = mss.map((m, i) => ({
          id: m.id, title: m.title, short: m.title, author: 'I. Varley', authorSort: 'Varley, I.',
          yearLabel: String(m.started || '').slice(0, 4), progress: clamp((m.words || 0) / (m.targetWords || 1), 0, 1),
          annotationCount: 0, status: 'reading', motifs: m.motifs || [],
          isMs: true, msIndex: i,
        })).concat(works.map(w => Object.assign({ isMs: false }, w)));

        // Shoal density halo where most annotated works cluster
        const pos = {};
        const sectorCount = new Float32Array(32);
        allItems.forEach((w, idx) => {
          let sx = 0, sy = 0, cnt = 0;
          (w.motifs || []).forEach(mid => {
            if (mDeg[mid] != null) {
              const a = (mDeg[mid] - 90) * Math.PI / 180;
              sx += Math.cos(a); sy += Math.sin(a); cnt++;
            }
          });
          let deg;
          if (cnt > 0 && Math.hypot(sx, sy) > 0.08) {
            deg = (Math.atan2(sy, sx) * 180 / Math.PI + 90 + 360) % 360;
          } else {
            deg = (hash(w.id) % 360);
          }
          // Small deterministic angular spread so co-motif works don't stack identically
          deg = (deg + ((hash(w.id + ':a') % 17) - 8) * 1.15 + 360) % 360;
          const weight = w.isMs ? 0.34 : clamp(1 - Math.log(1 + (w.annotationCount || 0)) / 5.2, 0.24, 0.9);
          const jitter = ((hash(w.id + ':r') % 100) / 100 - 0.5) * 0.14;
          const rad = clamp(weight + jitter, 0.22, 0.91) * (R - 14);
          const [x, y] = polar(CX, CY, rad, deg);
          pos[w.id] = { x, y, tx: x, ty: y, deg, rad };
          const sec = Math.floor(deg / 11.25) % 32;
          sectorCount[sec] += w.isMs ? 1.5 : (0.6 + Math.min(3, (w.annotationCount || 0) / 8));
        });

        // Ease overlapping stations apart cleanly
        const idsAll = allItems.map(w => w.id);
        for (let it = 0; it < 36; it++) {
          for (let a = 0; a < idsAll.length; a++) {
            for (let b = a + 1; b < idsAll.length; b++) {
              const p = pos[idsAll[a]], q = pos[idsAll[b]];
              const dx = q.x - p.x, dy = q.y - p.y, dd = Math.hypot(dx, dy) || 0.01;
              if (dd < 12.5) {
                const f = ((12.5 - dd) / dd) * 0.45;
                p.x -= dx * f; p.y -= dy * f; q.x += dx * f; q.y += dy * f;
              }
            }
          }
          idsAll.forEach(id => {
            const p = pos[id];
            p.x += (p.tx - p.x) * 0.08;
            p.y += (p.ty - p.y) * 0.08;
            const rr = Math.hypot(p.x - CX, p.y - CY);
            if (rr > R - 12) { p.x = CX + (p.x - CX) * (R - 12) / rr; p.y = CY + (p.y - CY) * (R - 12) / rr; }
            if (rr < 26) { p.x = CX + (p.x - CX) * 26 / (rr || 1); p.y = CY + (p.y - CY) * 26 / (rr || 1); }
          });
        }
        idsAll.forEach(id => {
          const p = pos[id];
          p.deg = (Math.atan2(p.y - CY, p.x - CX) * 180 / Math.PI + 90 + 360) % 360;
        });

        // Smooth shoal-blue petal contour from real sector counts
        const maxSec = Math.max(1, ...sectorCount);
        const shoalPath = scale => {
          const pts = [];
          for (let k = 0; k < 32; k++) {
            const sm = (sectorCount[(k + 31) % 32] + sectorCount[k] * 2 + sectorCount[(k + 1) % 32]) / 4;
            const rr = 34 + (sm / maxSec) * (R * scale);
            pts.push(polar(CX, CY, rr, k * 11.25));
          }
          return 'M' + pts.map(p => f1(p[0]) + ',' + f1(p[1])).join(' L') + ' Z';
        };
        rose.append(
          svgEl('path', { class: 'r-sh2', d: shoalPath(0.76) }),
          svgEl('path', { class: 'r-iso', d: shoalPath(0.76) }),
          svgEl('path', { class: 'r-sh1', d: shoalPath(0.50) }),
          svgEl('path', { class: 'r-iso', d: shoalPath(0.50) })
        );

        // 32-point rhumb lines (each maps to a 11.25-deg sector)
        const rhumbLines = [];
        for (let k = 0; k < 32; k++) {
          const d = k * 11.25;
          const r0 = k % 8 === 0 ? 14 : k % 4 === 0 ? 22 : k % 2 === 0 ? 54 : 102;
          const [x1, y1] = polar(CX, CY, r0, d);
          const [x2, y2] = polar(CX, CY, R, d);
          const ln = svgEl('line', { class: 'r-rh', x1: f1(x1), y1: f1(y1), x2: f1(x2), y2: f1(y2) });
          rose.append(ln);
          rhumbLines.push(ln);
        }

        // Range rings + double graduated compass rim (ticks only; no arbitrary degree numerals)
        [0.33, 0.66].forEach(f => rose.append(svgEl('circle', { class: 'r-ring', cx: CX, cy: CY, r: f1(R * f) })));
        rose.append(
          svgEl('circle', { class: 'r-rim', cx: CX, cy: CY, r: R }),
          svgEl('circle', { class: 'r-rim2', cx: CX, cy: CY, r: R + 5 })
        );
        for (let d = 0; d < 360; d += 3) {
          const len = d % 30 === 0 ? 5 : d % 15 === 0 ? 3.8 : 2.2;
          const [x1, y1] = polar(CX, CY, R, d);
          const [x2, y2] = polar(CX, CY, R + len, d);
          rose.append(svgEl('line', { class: 'r-tk', x1: f1(x1), y1: f1(y1), x2: f1(x2), y2: f1(y2) }));
        }

        // 12 primary motif labels evenly spaced around the rim (highest work-count motif per 30° sector)
        const motifCount = {};
        allItems.forEach(w => (w.motifs || []).forEach(mid => { motifCount[mid] = (motifCount[mid] || 0) + 1; }));
        const motifLabels = {};
        const sectors = Array.from({ length: 12 }, () => []);
        ordered.list.forEach(item => {
          const si = Math.floor(((item.deg + 15) % 360) / 30);
          sectors[si].push(item);
        });
        sectors.forEach((bucket, si) => {
          if (!bucket.length) return;
          bucket.sort((a, b) => (motifCount[b.m.id] || 0) - (motifCount[a.m.id] || 0));
          const item = bucket[0];
          const d = si * 30;
          const [tx, ty] = polar(CX, CY, R + 16, d);
          const anc = (d > 15 && d < 165) ? 'start' : (d > 195 && d < 345) ? 'end' : 'middle';
          const name = item.m.name;
          const txt = svgEl('text', { class: 'r-mot', x: f1(tx), y: f1(ty), 'text-anchor': anc });
          // Wrap long side labels cleanly onto two lines so nothing ever touches the viewBox edge
          if (anc !== 'middle' && name.length > 14 && name.includes(' ')) {
            const words = name.split(' ');
            const mid = Math.ceil(words.length / 2);
            const l1 = words.slice(0, mid).join(' ');
            const l2 = words.slice(mid).join(' ');
            txt.append(
              svgEl('tspan', { x: f1(tx), dy: '-2' }, l1),
              svgEl('tspan', { x: f1(tx), dy: '15' }, l2)
            );
          } else {
            const dy = d === 180 ? 13 : d === 0 ? -4 : 4;
            txt.setAttribute('y', f1(ty + dy));
            txt.textContent = name;
          }
          rose.append(txt);
          bucket.forEach(b => { motifLabels[b.m.id] = txt; });
        });

        // Bearing overlay group (updated on selection/hover; fix ring + bearing line, no invented degree readout)
        const brgGroup = svgEl('g');
        rose.append(brgGroup);

        // Plot all 89 works + 3 manuscripts on the rose; title shown cleanly for selected & hovered stations
        const stnMap = {};
        allItems.forEach(w => {
          const p = pos[w.id];
          const g = svgEl('g', {
            class: 'r-stn' + (w.isMs ? ' ms' : ''),
            transform: `translate(${f1(p.x)} ${f1(p.y)})`,
          });
          g.append(svgEl('title', null, w.title + (w.author ? ' — ' + w.author : '')));
          g.append(svgEl('circle', { class: 'hit', r: 8 }));
          if (w.isMs) {
            g.append(svgEl('rect', { class: 'mk-s', x: -3.5, y: -3.5, width: 7, height: 7 }));
          } else if (w.status === 'reading' || w.status === 'rereading') {
            g.append(svgEl('circle', { class: 'mk-s', r: 3.2 }), svgEl('circle', { class: 'mk', r: 0.9 }));
          } else if (w.status === 'reference') {
            g.append(svgEl('path', { class: 'mk-s', d: 'M0 -3.6 L3.2 2.2 H-3.2 Z' }));
          } else if (w.status === 'abandoned') {
            g.append(svgEl('path', { class: 'mk-s', d: 'M-3.5 0 H3.5 M0 -2.5 V2.5' }));
          } else {
            g.append(svgEl('circle', { class: 'mk', r: 1.9 }));
          }
          // Anchor title inward toward center (or centered above/below near middle) and wrap long titles so it never crosses the rim
          const labelTxt = w.short || w.title;
          const nearMid = Math.abs(p.x - CX) < 54 && labelTxt.length > 18;
          const anc = nearMid ? 'middle' : (p.x <= CX ? 'start' : 'end');
          const lx = anc === 'middle' ? 0 : (anc === 'start' ? 10 : -10);
          const above = p.y > CY;
          const ly = nearMid ? (above ? -14 : 20) : (p.y < CY - R * 0.72 ? 14 : p.y > CY + R * 0.72 ? -8 : 4.5);
          const labEl = svgEl('text', { class: 'r-lab', x: lx, y: ly, 'text-anchor': anc });
          if (labelTxt.length > 22 && labelTxt.includes(' ')) {
            const mid = Math.floor(labelTxt.length / 2);
            let split = labelTxt.lastIndexOf(' ', mid);
            if (split < 6) split = labelTxt.indexOf(' ', mid);
            if (split > 0) {
              labEl.append(
                svgEl('tspan', { x: lx, dy: nearMid && above ? '-14' : '-5' }, labelTxt.slice(0, split)),
                svgEl('tspan', { x: lx, dy: '16' }, labelTxt.slice(split + 1))
              );
            } else {
              labEl.textContent = labelTxt;
            }
          } else {
            labEl.textContent = labelTxt;
          }
          g.append(labEl);
          g.addEventListener('click', () => ctx.select(w.id));
          g.addEventListener('dblclick', () => ctx.open(w.id));
          rose.append(g);
          stnMap[w.id] = g;
        });

        // Center compass dot
        rose.append(
          svgEl('circle', { class: 'r-rim', cx: CX, cy: CY, r: 4.5, fill: 'var(--leaf)' }),
          svgEl('circle', { cx: CX, cy: CY, r: 1.3, fill: 'var(--ink)' })
        );
        roseWrap.append(rose);

        // Right: List of the Library sounding table (3 manuscripts + 89 works)
        const listWrap = document.createElement('div');
        listWrap.className = 'fs-list-wrap';
        const head = document.createElement('div');
        head.className = 'fs-list-head';
        head.innerHTML = '<span>Work</span><span>Author</span><span>Year</span><span>Progress</span>';
        const body = document.createElement('div');
        body.className = 'fs-list-body';

        const rowMap = {};
        const rowList = [];
        allItems.forEach((w, idx) => {
          const btn = document.createElement('button');
          btn.type = 'button';
          btn.className = 'fs-row' + (w.isMs ? ' ms' : '') + (w.isMs && w.msIndex === mss.length - 1 ? ' ms-end' : '');
          const pct = Math.round(clamp(w.progress != null ? w.progress : (w.status === 'finished' ? 1 : 0.35), 0.04, 1) * 100);
          const yrRaw = String(w.yearLabel || '');
          const yrShort = yrRaw.length <= 9 ? yrRaw : typeof w.year === 'number' ? (w.year < 0 ? -w.year + ' BC' : String(w.year)) : yrRaw.slice(0, 8);
          btn.innerHTML =
            `<span class="ft">${AX.esc(w.title)}</span>` +
            `<span class="fa">${AX.esc(w.isMs ? 'I. Varley' : (w.author || ''))}</span>` +
            `<span class="fy" title="${AX.esc(yrRaw)}">${AX.esc(yrShort)}</span>` +
            `<span class="fs-surv" title="${pct}%"><span class="fs-bar"><i style="width:${pct}%"></i></span></span>`;
          btn.title = w.title + (w.author ? ' — ' + w.author : '');
          btn.onclick = () => ctx.select(w.id);
          btn.ondblclick = () => ctx.open(w.id);
          body.append(btn);
          rowMap[w.id] = btn;
          rowList.push(btn);
        });

        listWrap.append(head, body);
        wrap.append(roseWrap, listWrap);
        el.append(wrap);

        function update(c) {
          const selId = c.selected;
          const matches = c.matches;
          const selWork = A.get(selId);
          const activeMotifs = new Set((selWork && selWork.motifs) || []);

          // Highlight rhumb lines & rim motif labels matching the selected work's motifs
          const litSectors = new Set();
          activeMotifs.forEach(mid => {
            if (mDeg[mid] != null) litSectors.add(Math.round(mDeg[mid] / 11.25) % 32);
          });
          rhumbLines.forEach((ln, k) => ln.classList.toggle('lit', litSectors.has(k)));
          const litTexts = new Set();
          activeMotifs.forEach(mid => { if (motifLabels[mid]) litTexts.add(motifLabels[mid]); });
          for (const mid in motifLabels) motifLabels[mid].classList.toggle('lit', litTexts.has(motifLabels[mid]));

          // Update bearing line & fix ring to selected station
          brgGroup.innerHTML = '';
          const sp = pos[selId];
          if (sp) {
            const [ex, ey] = polar(CX, CY, R, sp.deg);
            brgGroup.append(
              svgEl('line', { class: 'r-brg', x1: CX, y1: CY, x2: f1(ex), y2: f1(ey) }),
              svgEl('circle', { class: 'r-fix', cx: f1(sp.x), cy: f1(sp.y), r: 7 })
            );
          }

          // Update stations & list rows (selected always at full strength even when Find doesn't match)
          for (const id in stnMap) {
            const isOn = id === selId;
            const isDim = !!(matches && !matches.has(id) && !isOn);
            stnMap[id].classList.toggle('on', isOn);
            stnMap[id].classList.toggle('dim', isDim);
            if (isOn && stnMap[id].parentNode) stnMap[id].parentNode.append(stnMap[id]);
          }
          for (const id in rowMap) {
            const isOn = id === selId;
            const isDim = !!(matches && !matches.has(id) && !isOn);
            rowMap[id].classList.toggle('on', isOn);
            rowMap[id].classList.toggle('dim', isDim);
          }
          const activeRow = rowMap[selId];
          if (activeRow) {
            const top = activeRow.offsetTop;
            const h = body.clientHeight;
            if (top < body.scrollTop || top + activeRow.offsetHeight > body.scrollTop + h) {
              const want = Math.max(0, top - h * 0.35);
              // Snap scrollTop to a whole row so the first visible row is never half-cut
              let snap = 0;
              for (const row of rowList) {
                if (row.offsetTop <= want) snap = row.offsetTop;
                else break;
              }
              if (top + activeRow.offsetHeight > snap + h) {
                for (const row of rowList) {
                  if (row.offsetTop >= top + activeRow.offsetHeight - h) { snap = row.offsetTop; break; }
                }
              }
              body.scrollTop = snap;
            }
          }
        }
        el._update = update;
        requestAnimationFrame(() => update(ctx));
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
        // Only draw the sounding strip when clear open water (>= 24px margin + strip) sits between her right margin and the coast/neatline
        const mainEl = document.getElementById('main');
        const mainR = mainEl ? mainEl.getBoundingClientRect() : { right: window.innerWidth - 20 };
        const rightR = P.right ? P.right.getBoundingClientRect() : null;
        const coastW = window.innerWidth > 1460 ? 48 * (AX.scale || 1) : window.innerWidth > 1180 ? 16 : 0;
        const outerEdge = Math.min(mainR.right, window.innerWidth - 20) - coastW - 8;
        const clearRight = rightR ? (outerEdge - rightR.right) : 0;
        const minGap = 24;
        const maxStripW = clearRight - minGap;
        if (maxStripW < 34) return;
        const stripW = Math.round(clamp(54 * (AX.scale || 1), 34, Math.min(80, maxStripW)));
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
          const chId = (AX.state.route && AX.state.route.arg) || 'ms-unlit/07';
          const ch = AX.A.get(chId);
          const ms = ch && AX.A.get(ch.manuscriptId);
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
            const ann = it.id && AX.A.get(it.id);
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
    decorate(main, ctx, AX) {
      const A = AX.A;


      // 1. Her memory (Leadline): sticky engraved yearly marigram at top of index
      if (ctx.surface === 'human-memory') {
        const idx = main.querySelector('.mem-index');
        if (idx && !idx.querySelector('.fs-marigram')) {
          const counts = {};
          for (let y = 2011; y <= 2026; y++) counts[y] = 0;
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
          labels.innerHTML = '<span>2011</span><span>2019</span><span>2026</span>';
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
            g.addEventListener('click', () => AX.go(target));
            g.addEventListener('keydown', e => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); AX.go(target); } });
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
          const curId = (AX.state.route && AX.state.route.arg) || 'd-01';
          const d = A.get(curId) || A.discoveries[0];
          if (d) {
            const verdicts = AX.store.get('verdicts', {});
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
})();
