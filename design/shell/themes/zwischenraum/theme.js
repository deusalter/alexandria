/* Zwischenraum — theme manifest, graph registration, and slots. Ported from design/directions/03-atlas. */
(function () {
  const lum = hex => { const n = parseInt((hex || '#777').slice(1), 16); return ((n >> 16 & 255) * .299 + (n >> 8 & 255) * .587 + (n & 255) * .114) / 255; };
  // Gelatin-silver tonal curve: preserves light/dark variation while keeping mid-greys clear of the <4.5:1 contrast dead zone.
  const grey = hex => {
    const l = lum(hex);
    const v = l < .45 ? Math.round(38 + (l / .45) * 58) : Math.round(166 + ((l - .45) / .55) * 62);
    return `rgb(${v},${v - 3},${v - 8})`;
  };

  // Tafel A ("The wall", 03-atlas): open fitted to the shell's graph stage with no 150 px HUD void and
  // crisp, wrapped board titles. Bounds of the deterministic n=5000 constellation wall: 1470 x 926.4.
  const WALL = { w: 1470, h: 926.4, cx: 735, cy: 463.2 };
  const wallSpec = {
    id: 'atlas-wall',
    name: 'The wall',
    hide: '#rebate, .blab .s',
    css: [
      '#room { bottom: 0 !important; }',
      '.blab:not(.strip) { box-sizing: border-box !important; padding-right: 10px !important; overflow: visible !important; align-items: flex-end !important; gap: 5px !important; margin-top: 0 !important; translate: 0 calc(-100% - 4px); }',
      '.blab:not(.strip) .n { flex: none; font-size: 10.5px !important; line-height: 1 !important; padding: 2px 4px 1px !important; }',
      '.blab:not(.strip) .t { font-family: "Instrument Serif", "Brygada 1918", serif !important; font-size: clamp(11.5px, .88em, 16px) !important; line-height: 1.06 !important; color: #e8e2d4 !important; filter: none !important; white-space: normal !important; overflow: visible !important; text-overflow: clip !important; padding-bottom: 0 !important; }',
    ].join('\n'),
    get url() {
      const st = document.querySelector('.graph-stage');
      const vw = (st && st.clientWidth) || window.innerWidth || 1280;
      const vh = (st && st.clientHeight) || Math.max(400, (window.innerHeight || 800) - 122);
      // Match 03-atlas/js/boot.js zoom so camera scale lands inside the visible room at 1920 and 2560 too.
      const z = Math.max(1, Math.min(1.6, Math.min(vw / 1600, (vh - 26) / 974)));
      const W = vw / z, H = vh / z;
      const top = 42, bot = 14, side = 22;
      const s = Math.min((W - side * 2) / WALL.w, (H - top - bot) / WALL.h);
      const cy = WALL.cy - (top - bot) / (2 * s);
      return `../directions/03-atlas/index.html#graph?hud=0&zoom=${s.toFixed(4)}&x=${WALL.cx}&y=${cy.toFixed(1)}`;
    },
  };
  // theme.js loads before js/graph.js, which also registers a plain 'atlas-wall'; lock our fitted spec on AX.GRAPHS.
  Object.defineProperty(AX.GRAPHS, 'atlas-wall', {
    configurable: true, enumerable: true,
    get: () => wallSpec,
    set: () => {},
  });

  AX.theme({
    id: 'zwischenraum', name: 'Zwischenraum', origin: '03-atlas',
    tagline: 'Black panels and pinned photographs; what stands next to what is the thought.',
    conditions: ['day', 'night'], conditionNames: { day: 'lamp', night: 'night' },
    epithets: { library: 'Tafel B', reader: 'Tisch T¹', studio: 'Tisch T²', 'human-memory': 'Tafel C', 'agent-memory': 'the negative file', discovery: 'Tafeln', graph: 'Tafel A' },
    manuscriptsOnShelf: true,
    swatch: { ground: '#0e0e0d', leaf: '#ebe5d6', ink: '#1e1c19', accent: '#c9432a', chips: ['#0e0e0d', '#ebe5d6', '#c9432a'] },
    graph: 'atlas-wall',
    reading: 'The book and her memory are lit prints on black cloth; her notes are graphite on the same leaf, and chinagraph red is hers alone. Agents speak on negative film with notch codes cut in the top edge: Claude Code with one V-notch (selenium, Spectral), Codex with two square notches (cyan, Commit Mono), Antigravity with three round notches (gold, Bricolage Grotesque). A dashed film edge is an inference. On the shelf, each print is a run in the order she chose: a year acquired, a stretch of the alphabet, or how heavily she marked them.',
    slots: {
      // Tafel B: the shelf photographed in runs, each run a print pinned to the cloth and captioned on a
      // typed slip. The runs follow the order she chose: years acquired, stretches of the alphabet, or how
      // heavily she marked them. Every spine carries its whole short title at 10 px, wrapped on the spine.
      shelf(el, ctx, AX) {
        const board = document.createElement('div'); board.className = 'z-board';
        const runs = document.createElement('div'); runs.className = 'z-runs';
        board.append(runs); el.append(board);
        const mine = AX.A.manuscripts.map(m => ({ id: m.id, title: m.title, short: m.title, heightMm: 240, spineMm: 30, spineColor: '#e4d8b8' }));

        // ---- the cases, as the order's name says ----
        const range = (a, b) => a === b ? a : a + '–' + b;
        function cases() {
          const ws = ctx.works, out = [];
          if (ctx.sort === 'author') {
            // letters of the alphabet, gathered until a run holds five books or more
            const ini = w => (w.authorSort || w.author || w.title).normalize('NFD').replace(/[^A-Za-z]/g, '').charAt(0).toUpperCase() || '?';
            let cur = null;
            ws.forEach(w => {
              const k = ini(w);
              if (cur && (cur.last === k || cur.ws.length < 5)) { cur.ws.push(w); cur.last = k; } else { cur = { first: k, last: k, ws: [w] }; out.push(cur); }
            });
            if (out.length > 1 && out[out.length - 1].ws.length < 5) { const t = out.pop(), p = out[out.length - 1]; p.ws.push(...t.ws); p.last = t.last; }
            return out.map(c => ({ name: range(c.first, c.last), ws: c.ws }));
          }
          if (ctx.sort === 'marked') {
            const bands = [[100, '100 marks and more'], [50, '50–99 marks'], [25, '25–49 marks'], [10, '10–24 marks'], [0, 'under 10 marks']];
            bands.forEach(([lo, name], i) => {
              const hi = i ? bands[i - 1][0] : Infinity;
              const list = ws.filter(w => (w.annotationCount || 0) >= lo && (w.annotationCount || 0) < hi);
              if (list.length) out.push({ name, ws: list });
            });
            return out;
          }
          // when acquired: one case a year, in date order; thin years stand together under their span
          const years = [];
          ws.forEach(w => { const y = (w.acquired || '').slice(0, 4); const l = years[years.length - 1]; if (l && l.y === y) l.ws.push(w); else years.push({ y, ws: [w] }); });
          years.forEach(g => {
            const l = out[out.length - 1];
            if (g.ws.length < 3 && l && l.small) { l.ws.push(...g.ws); l.last = g.y; } else out.push({ first: g.y, last: g.y, ws: g.ws.slice(), small: g.ws.length < 3 });
          });
          return out.map(c => ({ name: range(c.first, c.last), ws: c.ws }));
        }
        const groups = [{ name: 'Hers. Unbound.', ws: mine, her: true }, ...cases()];

        // ---- measuring: a label is wrapped onto as many lines as it needs, never cut ----
        // Every measure grows with --ax-scale (1 up to 1600 px wide, 1.5 at 2560), so a large monitor shows a larger wall.
        let S = 1, LH, PADV, CAP, FRAME, GX, GY, PADT, SIDES;
        const measures = () => { S = AX.scale || 1; LH = 12 * S; PADV = 14 * S; CAP = 20 * S; FRAME = 20 * S; GX = 24 * S; GY = 16 * S; PADT = 10 * S; SIDES = 26 * S; };
        measures();
        const cv = document.createElement('canvas').getContext('2d');
        const tw = t => { cv.font = '500 ' + (10 * S) + 'px "IBM Plex Sans"'; cv.letterSpacing = (0.8 * S) + 'px'; return cv.measureText(t.toUpperCase()).width * 1.05 + 2; };
        const capW = t => { cv.font = (12.5 * S) + 'px "Special Elite"'; cv.letterSpacing = '0px'; return cv.measureText(t).width + 4; };
        const label = w => w.short || w.title;
        const lines = (t, L) => { let n = 1, cur = ''; t.split(/\s+/).forEach(x => { const s = cur ? cur + ' ' + x : x; if (!cur || tw(s) <= L) cur = s; else { n++; cur = x; } }); return n; };
        const all = groups.flatMap(g => g.ws);
        const longestWord = () => Math.max(...all.map(wordOf));
        const wordOf = w => Math.max(...label(w).split(/\s+/).map(tw));
        const hOf = (w, shMax) => Math.min(shMax, Math.max(Math.ceil(wordOf(w) + PADV), Math.round(shMax * (0.86 + 0.14 * Math.max(0, Math.min(1, ((w.heightMm || 200) - 170) / 160))))));
        function plan(shMax, W) {
          const sizes = {};
          all.forEach(w => { const sh = hOf(w, shMax); const n = lines(label(w), sh - PADV); sizes[w.id] = { sh, L: sh - PADV, wd: Math.round(n * LH + 6 * S + Math.min(4, Math.round((w.spineMm || 20) * .12)) * S) }; });
          // a run wider than the room is printed in two
          const prints = [];
          groups.forEach(g => {
            let cur = null;
            g.ws.forEach(w => {
              const add = sizes[w.id].wd + 2 * S;
              if (!cur || (cur.inner + add + SIDES > W && cur.ws.length)) { cur = { name: cur ? '' : g.name, ws: [], inner: 0, her: !!g.her }; prints.push(cur); }
              cur.ws.push(w); cur.inner += add;
            });
          });
          prints.forEach(p => { p.w = Math.ceil(Math.max(110 * S, p.inner + SIDES, p.name ? capW(p.name) : 0)); });
          let rows = 1, x = 0;
          prints.forEach(p => { if (x && x + GX + p.w > W) { rows++; x = p.w; } else x += (x ? GX : 0) + p.w; });
          return { sizes, prints, rows, shMax };
        }

        const spines = {};
        let last = '';
        function build() {
          measures();
          const W = Math.max(560, el.clientWidth - 112), H = el.clientHeight || 400;
          const key = W + 'x' + H + 'x' + S + (document.fonts && document.fonts.check('500 10px "IBM Plex Sans"') ? 'f' : '');
          if (key === last) return; last = key;
          const floor = Math.ceil(longestWord() + PADV);
          // the whole wall in the room if it fits, in as few rows as the spines allow; else the board scrolls
          let P = null;
          for (let R = 2; R <= 4; R++) {
            const shMax = Math.floor((H - PADT - 14 * S - (R - 1) * GY) / R) - FRAME - CAP;
            if (shMax < floor) break;
            // on a large monitor (S > 1) the prints take the whole height of the room
            const q = plan(S > 1 ? shMax : Math.min(shMax, 240), W);
            if (q.rows <= R) { P = q; break; }
          }
          // else two whole rows in view and the top of the next showing below them, and the board scrolls
          board.classList.toggle('z-scroll', !P);
          if (!P) P = plan(Math.max(floor, Math.floor((H - PADT - 34 * S) / 2) - GY - FRAME - CAP), W);
          runs.innerHTML = '';
          for (const id in spines) delete spines[id];
          P.prints.forEach(pg => {
            const pr = document.createElement('div'); pr.className = 'z-print' + (pg.her ? ' z-her' : '');
            const ph = document.createElement('div'); ph.className = 'z-photo';
            const pin = document.createElement('i'); pin.className = 'z-pin'; pin.style.left = '46%'; pr.append(pin);
            const inn = document.createElement('div'); inn.className = 'z-photo-in'; inn.style.height = Math.round(P.shMax + 6 * S) + 'px';
            pg.ws.forEach(w => {
              const z = P.sizes[w.id];
              const sp = document.createElement('div'); sp.className = 'z-spine' + (lum(w.spineColor) < .45 ? ' dark' : '');
              sp.style.background = grey(w.spineColor); sp.style.height = z.sh + 'px'; sp.style.width = z.wd + 'px';
              const t = document.createElement('span'); t.textContent = label(w); t.style.width = z.L + 'px'; sp.append(t);
              sp.title = w.title + (w.author ? ' — ' + w.author : '');
              sp.onclick = () => ctx.select(w.id); sp.ondblclick = () => ctx.open(w.id);
              inn.append(sp); spines[w.id] = sp;
            });
            ph.append(inn); pr.append(ph);
            const cap = document.createElement('div'); cap.className = 'z-cap'; cap.textContent = pg.name || ' ';
            pr.append(cap);
            pr.style.width = pg.w + 'px';
            runs.append(pr);
          });
          update(ctx);
        }
        function update(c) {
          for (const id in spines) {
            spines[id].classList.toggle('on', id === c.selected);
            // the selected book stays at full strength even when it does not match the Find
            spines[id].classList.toggle('dim', !!(c.matches && !c.matches.has(id)) && id !== c.selected);
          }
          const sp = spines[c.selected];
          if (sp && board.scrollHeight > board.clientHeight + 2) {
            const br = board.getBoundingClientRect(), r = sp.getBoundingClientRect();
            if (r.top < br.top + 12) board.scrollTop += r.top - br.top - 24;
            else if (r.bottom > br.bottom - 12) board.scrollTop += r.bottom - br.bottom + 40;
          }
        }
        el._update = update;
        build();
        if (document.fonts) document.fonts.load('500 10px "IBM Plex Sans"').then(build, () => {});
        if (typeof ResizeObserver !== 'undefined') new ResizeObserver(() => { if (el.isConnected) build(); }).observe(el);
      },
      // The room: a lamp's falloff on the cloth and a little grain. Never under the leaf.
      ornament(el, ctx) {
        if (ctx.surface === 'graph') return;
        const d = document.createElement('div'); d.className = 'z-lamp'; el.append(d);
      },
      // The leaf: the print the book lies on, spanning the text and her margin, pinned.
      furniture(el, ctx) {
        const P = ctx.page; if (!P) return;
        const z = parseFloat(getComputedStyle(P.body).zoom) || 1;
        const pageR = P.page.getBoundingClientRect(), colR = P.col.getBoundingClientRect(), rightR = P.right.getBoundingClientRect(), bodyR = P.body.getBoundingClientRect();
        const leaf = document.createElement('div'); leaf.className = 'z-leaf';
        // the leaf lies wholly on the table and follows .reading-body's zoomed height at 1920 and 2560
        const L = Math.max(10, colR.left - pageR.left - Math.round(48 * z));
        const R = Math.min(pageR.width - 10, rightR.right - pageR.left + Math.round(28 * z));
        const T = bodyR.top - pageR.top + Math.round(22 * z);
        const H = Math.ceil(bodyR.height + 30 * z);
        Object.assign(leaf.style, { left: L + 'px', width: (R - L) + 'px', top: T + 'px', height: H + 'px' });
        el.append(leaf);
        [0.06, 0.94].forEach(f => { const p = document.createElement('i'); p.className = 'z-pin'; p.style.left = (L + (R - L) * f) + 'px'; p.style.top = (T - 4) + 'px'; el.append(p); });
      },
    },
  });
})();
