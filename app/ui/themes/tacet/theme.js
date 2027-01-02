/* TACET — theme manifest, graph registration, and slots. Ported from design/directions/11-score. */
import * as kit from '../../js/theme-kit.js';

const NS = 'http://www.w3.org/2000/svg';

function svg(tag, attrs, parent) {
  const e = document.createElementNS(NS, tag);
  if (attrs) for (const k in attrs) e.setAttribute(k, attrs[k]);
  if (parent) parent.appendChild(e);
  return e;
}

const drawn = []; // what is added to a place once it is there: each looks whether it is its own

// The daybook: the days between two days that have something on them are rests. The room for them is there at once, and
// silence.js draws them. Where the page does not go by date, as an agent may put it, there is no silence to show.
const day = (iso) => Date.parse(String(iso).slice(0, 10) + 'T00:00:00Z') / 864e5; // an entry may have a time in its date, or none that can be read
drawn.push((main) => {
  const rows = [...main.querySelectorAll('.nts.days .db:not(.marks) > .db-day')].map((el) => ({ el, on: day(el.dataset.date), now: el.dataset.id === 'today' })), dated = rows.filter((r) => !r.now && r.on);
  // Today stands at the top of the page, wherever its day would come, so it does not say which way the others go.
  const today = rows.find((r) => r.now)?.on, ways = new Set(dated.slice(1).map((r, i) => Math.sign(r.on - dated[i].on)).filter(Boolean)), way = ways.size ? [...ways][0] : -1; if (ways.size > 1) return;
  const quiet = rows.filter((r, i) => {
    const to = rows.slice(i + 1).find((x) => x.on), apart = to && (to.on - r.on) * way; if (!(apart > 1)) return false;
    const n = apart - 1 - (Math.min(r.on, to.on) < today && today < Math.max(r.on, to.on)); if (n) r.el.dataset.silence = n; return n;
  }).map((r) => r.el);
  if (quiet.length) import('./silence.js').then((m) => quiet.forEach((r) => m.silence(r)));
});

/** Where on the staff the years of an archive stand: its own years, in order, from the lowest line to the highest, so that
    every library has a line of its own. A manuscript is still being written, and stands above them all. */
const yearOf = w => (String(w.id).startsWith('ms-') ? Infinity : Number.isFinite(w.year) ? w.year : null);
let scaled = { of: '', at: () => null };
function pitches(works) {
  const years = works.map(yearOf).filter(y => y != null), of = years.join(); if (of === scaled.of) return scaled.at;
  const all = [...new Set(years)].sort((a, b) => a - b), n = all.length, span = Math.min(8, n - 1), low = Math.round((8 - span) / 2), at = new Map(all.map((y, i) => [y, low + (n > 1 ? Math.round(i / (n - 1) * span) : 0)]));
  scaled = { of, at: w => at.get(yearOf(w)) ?? null }; return scaled.at;
}

/** A book as a note on the staff that row() draws: the same five lines, a gap apart. One without a year has no pitch: its head is a diamond on the middle line. */
function note(w, W, H, pitch) {
  const gap = H * .13, mid = H / 2, x = W / 2, step = pitch ?? 4, y = mid + (4 - step) * gap / 2, pages = w.pages || 260, far = Math.max(0, Math.min(1, w.progress || 0)), down = step >= 4, reading = /reading/i.test(w.status || ''), n = w.offered ? 0 : w.annotationCount || 0;
  const g = svg('svg', { class: 't-note', width: W, height: H, 'data-pitch': pitch ?? 'none', 'aria-hidden': 'true' }), rx = gap * .72, ry = gap * .5;
  const head = (cls, a, b, turn) => (pitch == null ? svg('path', { class: cls, d: `M${x - a} ${y}L${x} ${y - b * 1.2}L${x + a} ${y}L${x} ${y + b * 1.2}Z` }, g) : svg('ellipse', { class: cls, cx: x, cy: y, rx: a, ry: b, transform: `rotate(${turn} ${x} ${y})` }, g));
  const long = gap * (step === 3 ? 2.9 : 3.3), sx = pitch == null ? x : down ? x - rx * .93 : x + rx * .93, end = down ? Math.min(y + long, n ? H - gap * 1.3 : H) : y - long; // it ends above the swell
  if (w.offered) head('offered', rx * 1.1, ry * 1.1, -22);
  else {
    if (pages <= 900) svg('line', { class: 'stem', x1: sx, x2: sx, y1: y + (down ? 1 : -1) * gap * (pitch == null ? .5 : .1), y2: end }, g);
    if (pages < 160 && far >= .97) svg('path', { class: 'flag', d: `M${sx} ${end}c${gap * .1} ${(down ? -1 : 1) * gap * .9} ${gap * 1.1} ${(down ? -1 : 1) * gap} ${gap * .7} ${(down ? -1 : 1) * gap * 2.1}c${gap * .1} ${(down ? 1 : -1) * gap * .8} ${-gap * .4} ${(down ? 1 : -1) * gap * 1.1} ${-gap * .7} ${(down ? 1 : -1) * gap * 1.2}z` }, g);
    head('head', rx, ry, -22);
    if (far >= .97) head('full', rx, ry, -22); else if (pitch == null) head('hollow', rx * .56, ry * .56, 0); else head('hollow', rx * .74, ry * .5, -38);
    if (reading && far < .97) svg('circle', { class: 'now', cx: x, cy: y, r: gap * .17 }, g);
  }
  if (n) { const s = Math.min(1, Math.sqrt(n / 140)), half = W * (.1 + .24 * s), t = H - gap * .55, k = gap * (.14 + .34 * s); svg('path', { class: 'swell', d: `M${x - half} ${t}Q${x} ${t - 2 * k} ${x + half} ${t}Q${x} ${t + 2 * k} ${x - half} ${t}Z` }, g); }
  const top = Math.max(gap * 1.04, Math.min(y - ry, down || w.offered ? y : end) - gap * .9); // inside its cell, also in the first row
  svg('path', { class: 'hold', d: `M${x - gap * 1.1} ${top}a${gap * 1.1} ${gap} 0 0 1 ${gap * 2.2} 0a${gap * 1.1} ${gap * .8} 0 0 0 ${-gap * 2.2} 0z` }, g); svg('circle', { class: 'hold', cx: x, cy: top - gap * .12, r: gap * .17 }, g);
  return g;
}

// The days beside the page are staves with a note for each.
drawn.push((main) => { if (main.querySelector('.nts.days > .nt-side')) import('./staves.js').then((m) => kit.state.theme === 'tacet' && m.score(main), () => {}); });

// A folder of notes: those that lead to one another are tied. The rows come later than the page, and may come again.
// Under your sources, the years between them as they are counted in a part: in bars of rest.
drawn.push((main) => { if (kit.state.route?.surface === 'sources') import('./tacet.js').then((m) => m.tacet(main.querySelector('.page.sources')), () => {}); });
drawn.push((main) => { if (kit.state.route?.surface === 'human-memory' && /^f\//.test(kit.state.route.arg || '')) { const leaf = main.querySelector('.nt-leaf'); import('./ties.js').then((m) => leaf?.isConnected && m.ties(leaf)); } });

kit.registerTheme({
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
    studio: 'Your part',
    'human-memory': 'Line',
    graph: 'Full score',
  },
  outlines: true,
  swatch: { ground: '#DDE2E3', leaf: '#DDE2E3', ink: '#121419', accent: '#D23417', chips: ['#DDE2E3', '#121419', '#D23417'] },
  graph: 'murmuration',
  reading: 'In the Library every book is a note: higher the later it was written among the books you have, with your manuscripts at the top and a diamond for a book without a year; filled when you have read it, with a dot in it while you are reading, and with a swell under it for your notes. On the reading page, Newsreader prose sits inside boxed Bodoni Moda bar numbers and system brackets; your notes stand on the right in vermilion Alegreya with a legato bar; agents stand on the left under coloured articulation bands — cadmium slur for Claude Code (Source Serif 4), ultramarine staccato dots for Codex (IBM Plex Mono), viridian glissando wave for Antigravity (Bricolage Grotesque) — with dotted brackets and crescendo hairpins for inferences.',
  decorate(main, ctx) { for (const draw of drawn) draw(main, ctx); },
  slots: {
    bar: kit.later(() => import('./bar.js').then((m) => m.bar)),
    nothing: kit.later(() => import('./nothing.js').then((m) => m.nothing)),
    month: kit.later(() => import('./month.js').then((m) => m.month)),
    day: kit.later(() => Promise.all([import('./number.js'), document.fonts.load('800 100px "Bodoni Moda"', '0123456789')]).then(([m]) => m.day)),
    opening: kit.later(() => import('./opening.js').then((m) => m.opening)),
    strand: kit.later(() => import('./strand.js').then((m) => m.strand)),
    here: kit.later(() => import('./strand.js').then((m) => m.here)),
    // The score: every book is a note, higher the later it was written (pitches, above). It is filled
    // when you have read it and has a dot in it while you are reading; the swell below it is your notes, and its title is what is sung.
    shelf(el, ctx) {
      const { h } = kit, words = 62; let now = ctx, asked = null;
      const pitch = () => { if (!asked) { asked = pitches([...kit.A.works, ...now.all]); queueMicrotask(() => { asked = null; }); } return asked; }; // once for all that is drawn together
      kit.grid(el, ctx, {
        spine: { font: 'italic 500 "Bodoni Moda"' },
        least: 124, most: 620, across: 6, down: 14, tall: w => 92 + (w - 124) * .5 + words,
        title: w => ({ wide: w - 10, high: 45, leading: 1.14, lines: 2 }),
        draw(w, b, { u, size, name: nameOf }) {
          const name = nameOf(w), H = b.h - words * u;
          return [note(kit.asYours(w), b.w, H, pitch()(w)), h('span', { class: 't-word', 'data-name': true, style: { top: H + 2 * u + 'px', fontSize: size(w) + 'px' } }, name)];
        },
        row(at, { u, floor, top, width, runs, last }) {
          const g = svg('svg', { class: 't-staff', width, height: floor, 'aria-hidden': 'true' }, at), high = floor - top - words * u, gap = high * .13, mid = top + high / 2;
          for (let i = -2; i <= 2; i++) svg('line', { x1: 0, x2: width, y1: mid + i * gap, y2: mid + i * gap }, g);
          const bar = (x, w) => svg('rect', { x, y: mid - 2 * gap, width: w, height: 4 * gap }, g);
          bar(0, 1.4); for (const x of [9, 16]) svg('rect', { x: x * u, y: mid - gap, width: 3.4 * u, height: 2 * gap }, g); // a clef without a pitch
          runs.slice(1).forEach(r => bar(r.x - 4, 1.4)); if (last) { bar(width - 9, 1.4); bar(width - 4, 4); } else bar(width - 1.4, 1.4);
        },
        // A book that comes or goes may move the others: a note that was drawn before is drawn at its new height.
        lit(books, { u }) {
          const at = pitch(); for (const { el: it, w, b } of books) { const old = it.querySelector('.t-note'), p = at(w); if (old && old.dataset.pitch !== String(p ?? 'none')) old.replaceWith(note(kit.asYours(w), b.w, b.h - words * u, p)); }
        },
      });
      const update = el._update; el._update = c => { now = c; update(c); };
    },

    // Furniture: a hairline brace and a boxed Bodoni Moda bar number beside each paragraph, and a vermilion conductor playhead.
    furniture(el, ctx) {
      const P = ctx.page;
      if (!P || !P.col) return;
      const list = ctx.surface === 'reader' && el.closest('.reading-host')?.querySelector('.page-panel .pp-list'); if (list) import('./values.js').then((m) => m.values(list)); // the contents of the book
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
      const brStroke = isStudio ? 'var(--p-you)' : 'var(--ink)';
      const boxFill = isStudio ? 'var(--t-studio-leaf)' : ctx.light === 'night' ? 'var(--ground)' : 'var(--leaf)';   // the sheet it stands on
      const boxText = isStudio ? 'var(--ink-you)' : 'var(--ink)';
      const colLeft = colR.left - pageR.left;
      const leftEdge = leftR.right - pageR.left;
      const gutterW = Math.max(12, colR.left - leftR.right);

      let firstBlockY = bodyR.top - pageR.top + 80 * z;
      let lastBlockY = bodyR.top - pageR.top + bodyR.height;

      // On the rail stand the places you marked, not every paragraph. Where pages are turned it has no height to stand at.
      const marked = isStudio || P.page.closest('.turned') || P.page.querySelector('.turned') ? new Set() : new Set([...P.col.querySelectorAll('mark.hl')].map(m => m.closest('[data-block]'))), markFracs = [];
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
      const bx0 = bx;
      // Turned pages: only what stands on the open page, and beside its own page. All are measured before anything is
      // drawn: one drawn and the next measured, in turn, would lay the whole book out again for every paragraph.
      const seen = blocks.map(blk => P.seen ? P.seen(blk) : blk.getBoundingClientRect());
      blocks.forEach((blk, idx) => {
        const br = seen[idx];
        if (!br || br.height < 4 || blk.classList.contains('shut')) return; // a folded paragraph is only a line
        const bx = bx0 + (P.seen ? br.pageLeft - colR.left : 0);
        const y0 = br.top - pageR.top;
        const y1 = br.bottom - pageR.top;
        if (marked.has(blk)) markFracs.push((y0 - firstBlockY) / Math.max(1, lastBlockY - firstBlockY));

        const isFn = blk.classList.contains('footnote');
        let numStr = blk.querySelector('.pn')?.textContent?.trim();
        if (!numStr) {
          if (isFn) numStr = fnIdx++ === 0 ? '*' : '†';
          else numStr = String(idx + 1);
        }

        const boxW = Math.min((numStr.length > 2 ? 26 : 22) * z, maxBoxW);
        const boxH = 20 * z;
        const boxX = Math.max((bx === bx0 ? leftEdge : 0) + 4, bx - boxW - brGap);
        const boxY = y0 + 2 * z;
        const barFont = Math.max(10.5, Math.min(12 * z, boxW * 0.62));

        // a leader from the margin ends at the number
        svg('rect', { x: boxX - 2, y: boxY - 1, width: Math.max(boxW, br.left - pageR.left - boxX - 2), height: boxH + 2, fill: boxFill }, g);
        svg('rect', {
          x: boxX, y: boxY, width: boxW, height: boxH,
          fill: boxFill, stroke: brStroke, 'stroke-width': Math.sqrt(z).toFixed(2), 'stroke-opacity': '.5',
        }, g);
        const txt = svg('text', {
          x: boxX + boxW / 2, y: boxY + boxH * 0.72,
          'text-anchor': 'middle', class: 't-barnum', fill: boxText,
          style: `font-size:${barFont.toFixed(1)}px`,
        }, g);
        txt.textContent = numStr;

        // the system bracket, a hairline beside the paragraph: seen when it is looked for
        const by0 = Math.min(y0 + 22 * z, y0 + 6 * z);
        const by1 = Math.max(y1 - 3 * z, by0 + 10 * z);
        const arm = Math.max(3 * z, Math.min(6 * z, (isStudio ? firstBlkL - 4 * z : colLeft - 1) - bx0));
        svg('path', {
          d: `M${bx + arm} ${by0 - 2 * z} L${bx} ${by0 + 2 * z} L${bx} ${by1 - 2 * z} L${bx + arm} ${by1 + 2 * z}`,
          class: 't-brace', fill: 'none', stroke: brStroke, 'stroke-width': (1.3 * Math.sqrt(z)).toFixed(2), 'stroke-linejoin': 'miter',
        }, g);
      });

      // 2. Fixed fine horizontal vermilion conductor playhead line along the right viewport edge (only when clear of right margin)
      if (pageR.width - (rightR.right - pageR.left) >= 26) {
        const rail = document.createElement('div');
        rail.className = 't-playhead-rail';
        const railSvg = svg('svg', { width: '18', height: '100%', style: 'position:absolute;inset:0;width:100%;height:100%' }, rail);
        svg('line', { x1: '11', y1: '0', x2: '11', y2: '100%', stroke: 'var(--rule)', 'stroke-width': '1' }, railSvg);
        for (const f of markFracs) { const y = Math.max(0, Math.min(100, f * 100)).toFixed(1) + '%'; svg('line', { class: 't-marked', x1: '6', y1: y, x2: '16', y2: y, stroke: 'var(--p-you)', 'stroke-width': '1.5' }, railSvg); }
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
