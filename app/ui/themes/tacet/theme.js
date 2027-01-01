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

const hash = s => {
  let h = 2166136261;
  s = String(s || '');
  for (let i = 0; i < s.length; i++) { h ^= s.charCodeAt(i); h = Math.imul(h, 16777619); }
  return (h >>> 0);
};
// Urtext score-edition bindings: classic music-publisher cloths (>= 6:1 ink contrast day & night)
const TC_DAY = [
  { bg: '#2A4158', ink: '#EFF2F4', rule: 'rgba(239,242,244,.38)' }, // Henle slate-blue
  { bg: '#E6E3D8', ink: '#121419', rule: 'rgba(18,20,25,.30)' },    // Bärenreiter ivory
  { bg: '#C6CED2', ink: '#121419', rule: 'rgba(18,20,25,.32)' },    // Breitkopf silver-pewter
  { bg: '#1F232B', ink: '#ECEAE2', rule: 'rgba(236,234,226,.34)' }, // engraving charcoal
  { bg: '#D8CEB8', ink: '#121419', rule: 'rgba(18,20,25,.30)' },    // Peters buff-linen
  { bg: '#2E463F', ink: '#EEF3F0', rule: 'rgba(238,243,240,.36)' }, // viridian score cloth
];
const TC_NIGHT = [
  { bg: '#213347', ink: '#E6EBF0', rule: 'rgba(230,235,240,.34)' },
  { bg: '#32363F', ink: '#E8E4D8', rule: 'rgba(232,228,216,.30)' },
  { bg: '#28313A', ink: '#E6EAEF', rule: 'rgba(230,234,239,.30)' },
  { bg: '#1B1F27', ink: '#E8E4D8', rule: 'rgba(232,228,216,.30)' },
  { bg: '#3B362E', ink: '#ECE6D7', rule: 'rgba(236,230,215,.30)' },
  { bg: '#203630', ink: '#E6F0EC', rule: 'rgba(230,240,236,.32)' },
];
const TC_MS = {
  day:   { bg: '#8C2312', ink: '#FAF3EE', rule: 'rgba(250,243,238,.42)' },
  night: { bg: '#6E1D0F', ink: '#F8ECE5', rule: 'rgba(248,236,229,.38)' },
};
const tcBind = (w, night) => (String(w.id || '').startsWith('ms-') ? TC_MS[night ? 'night' : 'day'] : (night ? TC_NIGHT : TC_DAY)[hash(w.kind || w.id) % TC_DAY.length]);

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
  reading: 'In the Library, books stand in engraved Urtext score-edition bindings trimmed with fine five-line staff bands and a vermilion mark on the volume you are reading. On the reading page, Newsreader prose sits inside boxed Bodoni Moda bar numbers and system brackets; your notes stand on the right in vermilion Alegreya with a legato bar; agents stand on the left under coloured articulation bands — cadmium slur for Claude Code (Source Serif 4), ultramarine staccato dots for Codex (IBM Plex Mono), viridian glissando wave for Antigravity (Bricolage Grotesque) — with dotted brackets and crescendo hairpins for inferences.',
  decorate(main, ctx) { for (const draw of drawn) draw(main, ctx); },
  slots: {
    bar: kit.later(() => import('./bar.js').then((m) => m.bar)),
    nothing: kit.later(() => import('./nothing.js').then((m) => m.nothing)),
    month: kit.later(() => import('./month.js').then((m) => m.month)),
    day: kit.later(() => Promise.all([import('./number.js'), document.fonts.load('800 100px "Bodoni Moda"', '0123456789')]).then(([m]) => m.day)),
    opening: kit.later(() => import('./opening.js').then((m) => m.opening)),
    strand: kit.later(() => import('./strand.js').then((m) => m.strand)),
    here: kit.later(() => import('./strand.js').then((m) => m.here)),
    // Repertoire: Urtext score-edition bindings with engraved five-line staff headbands and vermilion reading marks.
    shelf(el, ctx) {
      const { h } = kit, far = w => Math.max(0, Math.min(1, w.progress || 0));
      kit.stand(el, ctx, {
        spine: { font: '400 "Newsreader"' }, cover: { font: 'italic 500 "Bodoni Moda"' }, air: 60,
        dress(book, w, b, { night }) {
          if (kit.unknown(w)) return;
          const pal = tcBind(w, night);
          book.style.setProperty('--tc-bg', pal.bg);
          book.style.setProperty('--tc-ink', pal.ink);
          book.style.setProperty('--tc-rule', pal.rule);
          if (!w.offered) { book.style.backgroundColor = pal.bg; book.style.color = pal.ink; }
          const own = b.face && kit.hasPicture(w);
          if (!own) {
            book.prepend(h('i', { class: 't-stave-top', 'aria-hidden': 'true' }), h('i', { class: 't-stave-bot', 'aria-hidden': 'true' }));
            if (b.face) book.prepend(h('i', { class: 't-score-frame', 'aria-hidden': 'true' }));
          }
          if (far(w) > 0) book.append(h('i', { class: 't-far', 'aria-hidden': 'true', style: { width: Math.round(far(w) * 100) + '%' } }));
          if (!w.offered && /reading/i.test(w.status || '') && far(w) < .97) book.append(h('i', { class: 't-now', 'aria-hidden': 'true' }));
        },
        row: (at, { floor }) => { if (!ctx.plate && !ctx.alone) at.append(h('i', { class: 't-shelf-rule', style: { top: floor + 'px' } })); },
      });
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
        const rN = P._bands?.length ? colR : blocks[blocks.length - 1].getBoundingClientRect();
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
      // On banded scrolled chapters, estimate off-screen band block positions from the band's outer box so skipped
      // bands are never forced to lay out while keeping every bar number in place along the score.
      let seen;
      if (!P.page.classList.contains('turned') && P._bands?.length) {
        const vh = window.innerHeight || 900;
        const bandRects = new Map(), bandMeta = new Map();
        for (const bd of P._bands) { bandRects.set(bd.el, bd.el.getBoundingClientRect()); bandMeta.set(bd.el, bd); }
        seen = blocks.map((blk, idx) => {
          const par = blk.parentElement;
          const br = par && bandRects.get(par);
          if (br && (br.bottom < -vh || br.top > vh * 2)) {
            const bd = bandMeta.get(par);
            const cnt = Math.max(1, bd.end - bd.start);
            const h = br.height / cnt;
            const top = br.top + (idx - bd.start) * h;
            return { top, bottom: top + h, left: colR.left, right: colR.right, height: h, width: colR.width, pageLeft: colR.left };
          }
          return P.seen ? P.seen(blk) : blk.getBoundingClientRect();
        });
      } else {
        seen = blocks.map(blk => P.seen ? P.seen(blk) : blk.getBoundingClientRect());
      }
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
