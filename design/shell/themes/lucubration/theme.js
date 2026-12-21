/* Lucubration — theme manifest and slots. Ported from design/directions/12-nocturne. */
(function () {
  'use strict';

  const GID = 'lucubration-night';
  const NS = 'http://www.w3.org/2000/svg';
  const clamp = (x, a, b) => Math.max(a, Math.min(b, x));
  const lerp = (a, b, t) => a + (b - a) * t;
  const svgEl = (tag, attrs) => {
    const e = document.createElementNS(NS, tag);
    for (const k in attrs) e.setAttribute(k, attrs[k]);
    return e;
  };

  // Registered with the skeleton before the shell builds the Graph place.
  AX.registerGraph(GID, {
    name: 'The open night',
    url: '../directions/12-nocturne/index.html?hud=0#graph',
    hide: '#chart, #furniture, #overview',
  });

  /* ---------- Blackbody afterglow ramp (1300 K -> 4200 K, Tanner Helland) ---------- */
  function kelvin(k) {
    const t = k / 100;
    const r = t <= 66 ? 255 : 329.698727446 * Math.pow(t - 60, -0.1332047592);
    const g = t <= 66
      ? 99.4708025861 * Math.log(t) - 161.1195681661
      : 288.1221695283 * Math.pow(t - 60, -0.0755148492);
    const b = t >= 66 ? 255 : t <= 19 ? 0 : 138.5177312231 * Math.log(t - 10) - 305.0447927307;
    return [r, g, b].map(v => clamp(v, 0, 255));
  }
  function afterglow(iso, day) {
    const today = (AX.A && AX.A.meta && AX.A.meta.today) || '2026-12-14';
    const yrs = iso ? (Date.parse(today) - Date.parse(iso)) / 3.15576e10 : 8;
    const y = clamp(isNaN(yrs) ? 0.5 : yrs / 16, 0, 1);
    const [r, g, b] = kelvin(4200 - y * 2900);
    const k = day ? (0.44 - y * 0.06) : (0.94 - y * 0.22);
    return `rgb(${(r * k) | 0},${(g * k) | 0},${(b * k) | 0})`;
  }
  // The same afterglow used as the ink of words (her note dates, the memory years): warmed toward the
  // lamp at night, toward lamp-black by day, until it reads at 4.5:1 or better on the leaf.
  function afterglowInk(iso, day) {
    let c = afterglow(iso, day).match(/\d+/g).map(Number);
    const lin = v => { v /= 255; return v <= .03928 ? v / 12.92 : Math.pow((v + .055) / 1.055, 2.4); };
    const Y = x => .2126 * lin(x[0]) + .7152 * lin(x[1]) + .0722 * lin(x[2]);
    const to = day ? [40, 26, 12] : [246, 224, 190];
    for (let i = 0; i < 12 && (day ? (0.88 + .05) / (Y(c) + .05) < 4.8 : (Y(c) + .05) / (0.008 + .05) < 4.8); i++) c = c.map((v, j) => v + (to[j] - v) * .14);
    return `rgb(${c.map(v => Math.round(v)).join(',')})`;
  }

  /* ---------- Lambert cylindrical spine shading + Purkinje attenuation ---------- */
  const hexLin = c => {
    const h = (c || '#666666').replace('#', '');
    const n = parseInt(h.length === 3 ? h.split('').map(x => x + x).join('') : h, 16);
    return [(n >> 16 & 255) / 255, (n >> 8 & 255) / 255, (n & 255) / 255].map(v => Math.pow(v, 2.2));
  };
  const toSrgb = v => Math.round(255 * Math.pow(clamp(v, 0, 1), 1 / 2.2));

  function shadeSpine(baseHex, dx, day) {
    const alb = hexLin(baseHex);
    const lum = 0.2126 * alb[0] + 0.7152 * alb[1] + 0.0722 * alb[2];
    const I = (1.32 / Math.pow(1 + Math.pow(dx / 380, 2), 1.12)) * (day ? 0.52 : 1);
    const seen = day ? 1 : clamp(0.44 + I * 0.95, 0.44, 1);
    const lz = 280;
    const stops = [];
    let mid = alb;
    for (let k = 0; k <= 4; k++) {
      const a = (k / 4 - 0.5) * 2.35;
      const nx = Math.sin(a), nz = Math.cos(a);
      const ll = Math.hypot(-dx, lz);
      const lam = Math.max(0, (nx * (-dx) + nz * lz) / ll);
      const e = (day ? 0.62 : 0.28) + I * (0.24 + 0.76 * lam);
      const c = alb.map((v, j) => {
        const cool = lum * [0.76, 0.88, 1.24][j];
        return lerp(cool, v, seen) * e;
      });
      if (k === 2) mid = c;
      stops.push(`rgb(${toSrgb(c[0])},${toSrgb(c[1])},${toSrgb(c[2])}) ${k * 25}%`);
    }
    const midY = Math.min(1, 0.2126 * mid[0] + 0.7152 * mid[1] + 0.0722 * mid[2]);
    const ink = midY > 0.176 ? '#18130E' : '#F3EBDA';
    const titleAlpha = day ? 0.95 : clamp(0.78 + I * 0.22, 0.78, 1);
    return { bg: `linear-gradient(90deg, ${stops.join(', ')})`, ink, titleAlpha };
  }

  AX.theme({
    id: 'lucubration',
    name: 'Lucubration',
    short: 'Lucubration',
    origin: '12-nocturne',
    tagline: 'Indigo mezzotint plate, warm lamplight and cast shadows.',
    conditions: ['night', 'day'],
    conditionNames: { night: 'lamp', day: 'north light' },
    epithets: {
      library: 'Stacks',
      reader: 'Desk',
      studio: 'Desk',
      'human-memory': 'Exposure',
      'agent-memory': 'Borrowed',
      discovery: 'Rays',
      graph: 'Night',
    },
    manuscriptsOnShelf: true,
    swatch: { ground: '#10132E', leaf: '#15120E', ink: '#D3CAB7', accent: '#E9A95B', chips: ['#10132E', '#15120E', '#E9A95B'] },
    graph: GID,
    reading: 'Light is ink: the book sits in warm Literata inside a lamp-black shadow well, her notes stand on the right under a warm flame, and agents speak on the left in borrowed light — moon phase for Claude Code (Newsreader), shuttered slit for Codex (Commit Mono), phosphor grains for Antigravity (Archivo). Under each book spine, the hairline’s ember colour marks how long since she last opened it.',
    slots: {
      /* ---------- 1. The Lamplit Stacks (89 works + 3 manuscripts) ---------- */
      shelf(el, ctx, AX) {
        const stacks = document.createElement('div');
        stacks.className = 'luc-stacks';
        const row = document.createElement('div');
        row.className = 'luc-stacks-row';
        const rule = document.createElement('div');
        rule.className = 'luc-shelf-rule';
        row.append(rule);
        stacks.append(row);
        el.append(stacks);

        const day = AX.state.light === 'day';
        const S = AX.scale || 1;                    // grows the stacks on a large monitor
        const CUE = Math.round(78 * S);             // width of the cut edge at either end
        // the tallest spine fills the stacks, leaving the lamp's air above it and room to be lifted
        const availH = Math.max(185, Math.min(520 * S, (el.clientHeight || 420) - 24 - 48 * S - 16 * S - 24));
        const softH = mm => mm > 250 ? 250 + (mm - 250) * .4 : mm;
        const softW = mm => mm > 34 ? 34 + (mm - 34) * .42 : mm;
        const msList = AX.A.manuscripts.map(m => ({
          id: m.id,
          title: m.title,
          short: m.title,
          author: 'Ines Varley',
          heightMm: 264,
          spineMm: Math.round(24 + m.words / 5500),
          spineColor: '#5B3D1C',
          lastOpened: (m.repo && m.repo.lastCommit) || m.started,
          acquired: m.started,
          isMs: true,
        }));
        // Her three manuscripts stand first, matching keyboard arrow order (manuscripts -> works)
        const all = msList.concat(ctx.works);
        const maxH = Math.max(...all.map(w => softH(w.heightMm || 210)));
        const spines = {};
        const meta = {};

        all.forEach((w, idx) => {
          if (!w.isMs && idx === msList.length) {
            const gap = document.createElement('div');
            gap.className = 'luc-ms-gap';
            row.append(gap);
          }
          const sp = document.createElement('div');
          const widthPx = Math.round(Math.max(18, softW(w.spineMm || 20) * 0.88) * S);
          const heightPx = Math.max(118, Math.round((softH(w.heightMm || 200) / maxH) * availH));
          sp.className = 'luc-spine' + (w.isMs ? ' is-ms' : '');
          sp.style.width = widthPx + 'px';
          sp.style.height = heightPx + 'px';
          sp.dataset.id = w.id;
          sp.dataset.title = w.short || w.title;
          sp.title = w.title + (w.author && !w.isMs ? ' — ' + w.author : '');

          const lbl = document.createElement('span');
          lbl.className = 'luc-st';
          lbl.textContent = w.short || w.title;
          sp.append(lbl);

          const emb = document.createElement('i');
          emb.className = 'luc-ember';
          emb.style.background = w.isMs ? '' : afterglow(w.lastOpened || w.acquired, day);
          sp.append(emb);

          sp.onclick = () => ctx.select(w.id);
          sp.ondblclick = () => ctx.open(w.id);
          row.append(sp);
          spines[w.id] = sp;
          meta[w.id] = w;
        });

        let lampX = null;
        let pendingRaf = 0;

        function relight() {
          pendingRaf = 0;
          const isDay = AX.state.light === 'day';
          const onEl = spines[ctx.selected];
          const viewL = stacks.scrollLeft - 80;
          const viewR = stacks.scrollLeft + stacks.clientWidth + 80;
          const onX = onEl ? onEl.offsetLeft + onEl.offsetWidth / 2 : null;
          const onInView = onX != null && onX >= stacks.scrollLeft && onX <= stacks.scrollLeft + stacks.clientWidth;
          // Follow the cursor, else the selected spine when in view, else the middle of the visible shelf
          const targetX = lampX != null ? lampX : (onInView ? onX : stacks.scrollLeft + stacks.clientWidth * 0.5);

          for (const id in spines) {
            const sp = spines[id];
            const w = meta[id];
            if (w.isMs) continue;
            const cx = sp.offsetLeft + sp.offsetWidth / 2;
            const isMatch = ctx.matches && ctx.matches.has(id);
            const dx = (id === ctx.selected || isMatch) ? 0 : (cx - targetX);
            if (cx < viewL - 400 || cx > viewR + 400) {
              // Offscreen spines still get clean base shading if not shaded yet
              if (!sp.dataset.shaded) {
                const sh = shadeSpine(w.spineColor || '#555555', 600, isDay);
                sp.style.background = sh.bg;
                sp.firstChild.style.color = sh.ink;
                sp.firstChild.style.opacity = sh.titleAlpha;
                sp.dataset.shaded = '1';
              }
              continue;
            }
            const sh = shadeSpine(w.spineColor || '#555555', dx, isDay);
            sp.style.background = sh.bg;
            sp.firstChild.style.color = sh.ink;
            sp.firstChild.style.opacity = sh.titleAlpha;
            sp.dataset.shaded = '1';
          }
          const pct = clamp((targetX / Math.max(1, row.scrollWidth)) * 100, 2, 98);
          rule.style.background = isDay
            ? `linear-gradient(90deg, rgba(40,35,28,.12) 0%, rgba(138,70,20,.42) ${pct.toFixed(1)}%, rgba(40,35,28,.12) 100%)`
            : `linear-gradient(90deg, rgba(211,202,183,.10) 0%, rgba(233,169,91,.62) ${pct.toFixed(1)}%, rgba(211,202,183,.10) 100%)`;
        }

        function scheduleRelight() {
          if (!pendingRaf) pendingRaf = requestAnimationFrame(relight);
        }

        stacks.addEventListener('mousemove', e => {
          const rect = row.getBoundingClientRect();
          lampX = e.clientX - rect.left;
          scheduleRelight();
        }, { passive: true });
        stacks.addEventListener('mouseleave', () => { lampX = null; scheduleRelight(); });
        stacks.addEventListener('scroll', scheduleRelight, { passive: true });
        const reduce = () => matchMedia('(prefers-reduced-motion: reduce)').matches;
        const screenful = () => Math.max(120, stacks.clientWidth - 2 * CUE - 24);
        // the wheel carries the stacks sideways, until they can go no further
        stacks.addEventListener('wheel', e => {
          if (e.ctrlKey || Math.abs(e.deltaY) <= Math.abs(e.deltaX)) return;
          const d = e.deltaY * (e.deltaMode === 1 ? 32 : e.deltaMode === 2 ? screenful() : 1);
          const max = stacks.scrollWidth - stacks.clientWidth;
          if ((d > 0 && stacks.scrollLeft >= max - 1) || (d < 0 && stacks.scrollLeft <= 0)) return;
          stacks.scrollLeft += d;
          e.preventDefault();
        }, { passive: false });

        // Every title whole: one line; else two lines across a wide spine; else a little smaller;
        // else a taller spine; last, a spine wide enough for two lines. Never an ellipsis.
        const FS = 12.5 * S, MIN = 10.5 * S, LH = 1.12, PADL = 22 * S, PADW = 4 * S;
        const maxSpine = Math.max(availH, 150);
        function fit(sp, s) {
          let H = sp.offsetHeight, W = sp.offsetWidth;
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
          if (tw + PADL <= maxSpine) { sp.style.height = Math.ceil(tw + PADL) + 'px'; return; }
          H = maxSpine; sp.style.height = H + 'px';
          W = Math.ceil(2 * MIN * LH + PADW); sp.style.width = Math.max(W, sp.offsetWidth) + 'px';
          two(MIN, H - PADL);
        }

        // the chosen spine is lifted, drawn at full strength even when Find does not match it, and brought clear of the edges
        function update(c, first) {
          for (const id in spines) {
            const sp = spines[id], on = id === c.selected;
            sp.classList.toggle('on', on);
            sp.classList.toggle('dim', !on && !!(c.matches && !c.matches.has(id)));
          }
          const on = spines[c.selected];
          if (on) {
            const a = on.offsetLeft, b = a + on.offsetWidth, L = stacks.scrollLeft + CUE, R = stacks.scrollLeft + stacks.clientWidth - CUE;
            if (a < L || b > R) stacks.scrollTo({ left: a + on.offsetWidth / 2 - stacks.clientWidth / 2, behavior: first || reduce() ? 'auto' : 'smooth' });
          }
          lampX = null;
          scheduleRelight();
        }

        // the cut edges say there is more, and how much; a click carries the shelf one screenful along
        const more = side => {
          const b = document.createElement('button'); b.type = 'button'; b.className = 'luc-more ' + side; b.hidden = true;
          b.onclick = () => stacks.scrollBy({ left: (side === 'r' ? 1 : -1) * screenful(), behavior: reduce() ? 'auto' : 'smooth' });
          el.append(b); return b;
        };
        const mr = more('r'), ml = more('l');
        // a spine counts as beyond the edge when its middle lies under the cut edge or past it
        const edges = () => {
          const L = stacks.scrollLeft, R = L + stacks.clientWidth;
          let nl = 0, nr = 0;
          for (const id in spines) { const sp = spines[id], c = sp.offsetLeft + sp.offsetWidth / 2; if (c > R - CUE) nr++; else if (c < L + CUE) nl++; }
          mr.hidden = !nr; ml.hidden = !nl;
          stacks.dataset.fade = (nl ? 'l' : '') + (nr ? 'r' : '');
          // a year or initial tick that falls under a cut edge hides rather than collide with its words
          row.querySelectorAll('.luc-tick').forEach(y => {
            const x = y.offsetLeft;
            y.style.visibility = (nr && x > R - CUE - 28 * S) || (nl && x < L + CUE + 28 * S) ? 'hidden' : '';
          });
          mr.textContent = nr + ' more ›'; ml.textContent = '‹ ' + nl + ' earlier';
          mr.setAttribute('aria-label', nr + ' more books further along'); ml.setAttribute('aria-label', nl + ' earlier books');
        };
        stacks.addEventListener('scroll', edges, { passive: true });
        new ResizeObserver(edges).observe(stacks);

        el._update = c => update(c);
        const fonts = document.fonts ? document.fonts.load(FS + 'px ' + getComputedStyle(row.querySelector('.luc-st')).fontFamily).catch(() => {}) : Promise.resolve();
        fonts.then(() => requestAnimationFrame(() => {
          for (const id in spines) fit(spines[id], spines[id].firstChild);
          // Moving landmark ticks under the shelf rule (years for acquired, initials for author, plus Hers)
          const addTick = (x, text, cls) => {
            const t = document.createElement('div');
            t.className = 'luc-tick' + (cls ? ' ' + cls : '');
            t.style.left = Math.round(x) + 'px';
            t.textContent = text;
            row.append(t);
          };
          if (msList.length && spines[msList[0].id]) {
            const firstMs = spines[msList[0].id], lastMs = spines[msList[msList.length - 1].id];
            addTick((firstMs.offsetLeft + lastMs.offsetLeft + lastMs.offsetWidth) / 2, 'Hers', 'is-ms');
          }
          let lastTag = null, lastX = -999;
          const minGap = (ctx.sort === 'author' ? 40 : 54) * S;
          ctx.works.forEach(w => {
            const sp = spines[w.id];
            if (!sp) return;
            const tag = ctx.sort === 'acquired' ? (w.acquired || '').slice(0, 4)
              : ctx.sort === 'author' ? ((w.authorSort || w.author || '').trim()[0] || '').toUpperCase()
              : null;
            if (tag && tag !== lastTag && sp.offsetLeft - lastX >= minGap) {
              lastTag = tag;
              lastX = sp.offsetLeft;
              addTick(sp.offsetLeft + sp.offsetWidth / 2, tag, ctx.sort === 'acquired' ? 'luc-year' : '');
            }
          });
          update(ctx, true);
          edges();
        }));
      },

      /* ---------- 2. Ornament: Indigo mezzotint plate + raking lamp / Day glazing bars ---------- */
      ornament(el, ctx) {
        if (ctx.surface === 'graph') return;
        const plate = document.createElement('div');
        plate.className = 'luc-plate';
        plate.dataset.surface = ctx.surface || 'library';
        const burr = document.createElement('div');
        burr.className = 'luc-burr';
        el.append(plate, burr);
      },

      /* ---------- 3. Furniture: Flat cast-shadow well + age-coloured vertical flame-wick rail ---------- */
      furniture(el, ctx) {
        const P = ctx.page;
        if (!P || !P.col) return;
        // .reading-body may be zoomed on large monitors (--ax-scale); rects come back zoomed, offsets do not
        const z = parseFloat(getComputedStyle(P.body).zoom) || 1;
        const pageR = P.page.getBoundingClientRect();
        const colR = P.col.getBoundingClientRect();
        const bodyR = P.body.getBoundingClientRect();

        // Calm opaque flat --leaf cast-shadow well strictly behind .column
        const well = document.createElement('div');
        well.className = 'luc-well';
        const gutter = Math.max(24, parseFloat(getComputedStyle(P.body).columnGap) || 44);
        const padX = Math.min(34, Math.floor(gutter * 0.62)) * z;
        const L = colR.left - pageR.left - padX;
        const W = colR.width + padX * 2;
        const T = Math.max(12, bodyR.top - pageR.top + Math.round(14 * z));
        const H = Math.max(P.col.offsetHeight, P.body.offsetHeight) * z + Math.round(34 * z);
        Object.assign(well.style, {
          left: Math.round(L) + 'px',
          width: Math.round(W) + 'px',
          top: Math.round(T) + 'px',
          height: Math.round(H) + 'px',
        });
        el.append(well);

        // Age-coloured vertical flame-wick rail on the outer viewport margin
        const wick = document.createElement('div');
        wick.className = 'luc-wick';
        const railH = innerWidth >= 1920 ? 340 : innerWidth <= 1440 ? 220 : 280;
        wick.style.height = railH + 'px';
        const svg = svgEl('svg', { width: 24, height: railH, viewBox: `0 0 24 ${railH}` });
        svg.append(svgEl('line', { class: 'wk-line', x1: 12, y1: 0, x2: 12, y2: railH }));

        const isDay = ctx.light === 'day';
        const colH = Math.max(1, P.col.offsetHeight * z);
        const colTop = colR.top;
        // Plot her annotations (Reader) or blocks with marks as blackbody-coloured ember pips along the rail
        const marks = P.col.querySelectorAll('mark.hl[data-a]');
        const seenIds = new Set();
        marks.forEach(m => {
          const aid = (m.dataset.a || '').split(/\s+/)[0];
          if (!aid || seenIds.has(aid)) return;
          seenIds.add(aid);
          const ann = AX.A && AX.A.get(aid);
          const f = clamp((m.getBoundingClientRect().top - colTop) / colH, 0.02, 0.98);
          const y = Math.round(f * railH);
          svg.append(svgEl('circle', {
            cx: 12,
            cy: y,
            r: 2.3,
            fill: afterglow(ann && ann.date, isDay),
          }));
        });
        // In Studio, plot paragraph rhythm pips in flame tone
        if (!seenIds.size) {
          const blks = P.col.querySelectorAll('[data-block]');
          blks.forEach((b, i) => {
            if (i % 2 !== 0 && blks.length > 14) return;
            const f = clamp((b.getBoundingClientRect().top - colTop) / colH, 0.04, 0.96);
            svg.append(svgEl('rect', {
              x: 10.5,
              y: Math.round(f * railH),
              width: 3,
              height: 1.5,
              fill: isDay ? '#8A4614' : '#E9A95B',
              opacity: '0.55',
            }));
          });
        }

        const barH = 18;
        const here = svgEl('rect', {
          class: 'wk-here',
          x: 10,
          y: Math.round(clamp(ctx.progress || 0, 0, 1) * (railH - barH)),
          width: 4,
          height: barH,
        });
        svg.append(here);
        wick.append(svg);
        el.append(wick);

        P.onProgress = p => {
          here.setAttribute('y', Math.round(clamp(p || 0, 0, 1) * (railH - barH)));
        };
      },
    },

    /* Presentation-only pass: blackbody date temperatures & agent-memory plate hue */
    decorate(main, ctx, AX) {
      const isDay = ctx.light === 'day';
      if (ctx.surface === 'human-memory') {
        main.querySelectorAll('.mem-index .yr').forEach(el => {
          const y = el.textContent.trim();
          if (/^\d{4}$/.test(y)) el.style.color = afterglowInk(y + '-06-15', isDay);
        });
      }
      if (ctx.surface === 'reader') {
        main.querySelectorAll('.note[data-a]').forEach(el => {
          const ann = AX.A && AX.A.get(el.dataset.a);
          const nd = el.querySelector('.nd');
          if (ann && ann.date && nd && !el.classList.contains('k-objection')) {
            nd.style.color = afterglowInk(ann.date, isDay);
          }
        });
      }
      if (ctx.surface === 'agent-memory') {
        const pg = main.querySelector('.page.agents');
        const plate = document.querySelector('#ornament .luc-plate');
        if (pg && plate && pg.dataset.agent) plate.dataset.agent = pg.dataset.agent;
      }
    },
  });
})();
