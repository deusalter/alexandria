/* Habitus: theme manifest and slots. What stands in its Library is drawn in specimens.js. */
import * as kit from '../../js/theme-kit.js';
import { headSpace } from '../../js/head-space.js';
import { manuscript, specimen } from './specimens.js';

const NS = 'http://www.w3.org/2000/svg';
const r1 = v => Math.round(v * 10) / 10;
const clamp = (v, a, b) => Math.max(a, Math.min(b, v));

function hash(str) {
  let h = 2166136261 >>> 0;
  for (let i = 0; i < str.length; i++) { h ^= str.charCodeAt(i); h = Math.imul(h, 16777619); }
  return h >>> 0;
}
const svgEl = (tag, attrs) => {
  const e = document.createElementNS(NS, tag);
  if (attrs) for (const k in attrs) e.setAttribute(k, attrs[k]);
  return e;
};

// Lithographic cabinet buckram bindings: distinct archival cloth tones with >= 6:1 ink contrast day & night
const HB_DAY = [
  { bg: '#2B2B28', ink: '#EFEEE8', slip: '#EFEEE8' }, // basalt cloth
  { bg: '#23384C', ink: '#EEF1F5', slip: '#EFEEE8' }, // Prussian slate
  { bg: '#3A4A3D', ink: '#EFF2EC', slip: '#EFEEE8' }, // herbarium sage
  { bg: '#574534', ink: '#F4F0E8', slip: '#EFEEE8' }, // raw umber
  { bg: '#CFCAB8', ink: '#1D1C19', slip: '#EFEEE8' }, // archival stone
  { bg: '#474352', ink: '#F2F0F5', slip: '#EFEEE8' }, // cabinet slate
];
const HB_NIGHT = [
  { bg: '#27292D', ink: '#E6E2D5', slip: '#191E24' },
  { bg: '#1B2D3E', ink: '#E5EAF2', slip: '#191E24' },
  { bg: '#253529', ink: '#E5ECE6', slip: '#191E24' },
  { bg: '#3D3025', ink: '#ECE6DA', slip: '#191E24' },
  { bg: '#383732', ink: '#E8E4D7', slip: '#191E24' },
  { bg: '#33303E', ink: '#E9E6F0', slip: '#191E24' },
];
const HB_MS = { day: { bg: '#731B2E', ink: '#F9F3F4', slip: '#EFEEE8' }, night: { bg: '#5A1626', ink: '#F6EAEB', slip: '#191E24' } };
const hbCloth = (w, night) => (String(w.id || '').startsWith('ms-') ? HB_MS[night ? 'night' : 'day'] : (night ? HB_NIGHT : HB_DAY)[hash(w.kind || w.id) % HB_DAY.length]);

/* ---------- the drawings of books and manuscripts, each made once ---------- */
const drawn = new Map();
export function drawing(w, mine, high) {
  const days = (Date.now() - Math.max(Date.parse(w.lastOpened) || 0, kit.store.when('place.' + w.id), kit.store.when('last.' + w.id))) / 864e5, chapters = kit.chapterCount(w);
  const key = mine ? [w.id, high, ...mine.chapters.map(c => c.status + (c.words || 0))].join() : [w.id, high, w.offered, w.kind, w.year, w.pages, chapters, w.annotationCount, w.progress, days <= 21].join();
  if (!drawn.has(key)) { if (drawn.size > 600) drawn.clear(); drawn.set(key, mine ? manuscript(mine, high) : specimen(w, { high, chapters, days })); }
  return drawn.get(key);
}

/* Deterministic cut-paper edge polygon per slip (from 02-tafel/js/slips.js) */
function cutOf(agent, key) {
  let h = hash(String(key || agent));
  const j = n => { h = Math.imul(h ^ (h >>> 13), 1274126177) >>> 0; return ((h % 1000) / 1000 * n).toFixed(1); };
  if (agent === 'codex') {
    const T = 36, top = [];
    for (let i = 0; i <= T; i++) top.push(((i / T) * 100).toFixed(2) + '% ' + (i % 2 ? '0px' : '3.2px'));
    return 'polygon(' + top.join(',') + ', calc(100% - ' + j(1.4) + 'px) calc(100% - ' + j(1.4) + 'px), ' + j(1.8) + 'px 100%)';
  }
  if (agent === 'antigravity') {
    return `polygon(${j(1.4)}px ${j(1.4)}px, calc(100% - 16px) 0px, 100% 16px, calc(100% - ${j(1.4)}px) 100%, 0px calc(100% - ${j(1.4)}px))`;
  }
  return `polygon(${j(2)}px ${j(2.2)}px, calc(54% + ${j(4)}px) ${j(1)}px, 100% ${j(1.5)}px, calc(100% - ${j(2)}px) calc(100% - ${j(1.5)}px), calc(38% - ${j(4)}px) 100%, 0px calc(100% - ${j(2)}px))`;
}

/* ==========================================================================
   THEME MANIFEST & SLOTS
   ========================================================================== */
kit.registerTheme({
  id: 'habitus',
  name: 'Habitus',
  short: 'Habitus',
  origin: '02-tafel',
  tagline: 'Specimen bodies and pinned slips on stone.',
  conditions: ['day', 'night'],
  conditionNames: { day: 'bright field', night: 'dark field' },
  epithets: {
    library: 'Cabinet',
    reader: 'Leaf',
    studio: 'Bench',
    'human-memory': 'Core',
    graph: 'Haul',
  },
  outlines: true,
  swatch: { ground: '#DDDCD4', leaf: '#EFEEE8', ink: '#1D1C19', accent: '#BC0E32', chips: ['#DDDCD4', '#1D1C19', '#BC0E32'] },
  graph: 'planet',
  reading: 'The book is set in Old Standard TT on an inset leaf over lithographic stone. Your notes sit on the right in Special Elite with carmine marks, and your Bench drafts are set in Literata. Agents speak from the left on cut-paper determination slips pinned across the leaf edge: scissor-cut and hatched for Claude Code (IBM Plex Sans), torn and perforated for Codex (Commit Mono), and clipped Prussian cyanotype for Antigravity (Space Grotesk). Dotted edges mark inference; solid lines mark what was observed. In the Cabinet, books stand in lithographic buckram bindings with a carmine reading mark and an engraved plate vignette on bare covers.',

  slots: {
    bar: kit.later(() => import('./bar.js').then((m) => m.bar)),
    opening: kit.later(() => import('./opening.js').then((m) => m.opening)),
    nothing: kit.later(() => import('./nothing.js').then((m) => m.nothing)),
    month: kit.later(() => import('./month.js').then((m) => m.month)),
    day: kit.later(() => Promise.all([import('./number.js'), document.fonts.load('700 100px "Bodoni Moda"', '0123456789')]).then(([m]) => m.day)),
    strand: kit.later(() => import('./strand.js').then((m) => m.strand)),
    here: kit.later(() => import('./strand.js').then((m) => m.here)),
    /* ---------- 1. SHELF: THE CABINET — lithographic monograph bindings ---------- */
    shelf(el, ctx) {
      const { h } = kit, far = w => Math.max(0, Math.min(1, w.progress || 0));
      kit.stand(el, ctx, {
        spine: { font: '400 "Old Standard TT"' }, cover: { font: 'italic 400 "Old Standard TT"' }, air: 60,
        dress(book, w, b, { u, night }) {
          if (kit.unknown(w)) return;
          const pal = hbCloth(w, night), mine = kit.A.manuscripts.find(m => m.id === w.id);
          book.style.setProperty('--hb-bg', pal.bg);
          book.style.setProperty('--hb-ink', pal.ink);
          if (!w.offered) { book.style.backgroundColor = pal.bg; book.style.color = pal.ink; }
          const own = b.face && kit.hasPicture(w);
          if (!own) {
            if (b.face) {
              book.prepend(h('i', { class: 'hb-cover-rule', 'aria-hidden': 'true' }));
              if (b.h > 260 * u) {
                const plate = h('div', { class: 'hb-plate', 'aria-hidden': 'true' });
                plate.innerHTML = drawing(kit.asYours(w), mine, Math.round(b.w * .42));
                const author = book.querySelector('.st-author');
                if (author) book.insertBefore(plate, author); else book.append(plate);
              }
            } else {
              book.prepend(h('i', { class: 'hb-spine-top', 'aria-hidden': 'true' }), h('i', { class: 'hb-spine-bot', 'aria-hidden': 'true' }));
            }
          }
          if (far(w) > 0) book.append(h('i', { class: 'hb-far', 'aria-hidden': 'true', style: { width: Math.round(far(w) * 100) + '%' } }));
          const opened = Math.max(Date.parse(w.lastOpened) || 0, kit.store.when('place.' + w.id) || 0, kit.store.when('last.' + w.id) || 0);
          if (!w.offered && (far(w) > 0 || /^(?:reading|read)$/i.test(w.status || '') || (opened > 0 && (Date.now() - opened) / 864e5 <= 21))) book.append(h('i', { class: 'hb-mark hb-h', 'aria-hidden': 'true' }));
        },
        row: (at, { floor }) => { if (!ctx.plate && !ctx.alone) at.append(h('i', { class: 'hb-shelf-rule', style: { top: floor + 'px' } })); },
      });
    },

    ornament(el, ctx) {
      if (ctx.surface === 'graph') return;
      const l = document.createElement('div'); l.className = 'hb-edge-ticks left';
      const r = document.createElement('div'); r.className = 'hb-edge-ticks right';
      el.append(l, r);
    },

    /* ---------- 3. FURNITURE: INSET READING LEAF + CHAETOCEROS POLYP CHAIN ---------- */
    furniture(el, ctx) {
      const P = ctx.page;
      if (!P || !P.col || !P.right) return;
      const pageR = P.page.getBoundingClientRect();
      const colR = P.col.getBoundingClientRect();
      const rightR = P.right.getBoundingClientRect();
      const bodyR = P.body.getBoundingClientRect();

      // Inset flat cream reading leaf behind .column and .margin.right, extending slightly behind
      // the right edge of .margin.left so agent slips visibly straddle the leaf edge while clearing .pn.
      // .reading-body is zoomed by --ax-scale while .furniture is not, so scale padding by z and use bodyR.height.
      const z = parseFloat(getComputedStyle(P.body).zoom) || 1;
      const leftR = P.left ? P.left.getBoundingClientRect() : null;
      const leaf = document.createElement('div');
      leaf.className = 'hb-leaf';
      const realGutter = leftR ? Math.max(20 * z, colR.left - leftR.right) : (innerWidth <= 1500 ? 44 : 52) * z;
      const straddle = (innerWidth <= 1120 ? 8 : 12) * z;
      const rightPad = (innerWidth <= 1400 ? 12 : 26) * z;
      const chainReserve = innerWidth <= 1260 ? 8 : (innerWidth <= 1400 ? 40 : 56);
      // Two pages are one sheet, with a margin for the book's notes on both sides.
      const L = Math.max(8, leftR && P.body.closest('.spread') ? leftR.left - pageR.left - rightPad : colR.left - pageR.left - realGutter - straddle);
      // Where the leaf would end a few pixels beside the line under the bar, it ends with it.
      const line = pageR.width - parseFloat(getComputedStyle(document.getElementById('head')).paddingRight), far = Math.min(pageR.width - chainReserve, rightR.right - pageR.left + rightPad);
      const R = Math.abs(far - line) < 24 ? line : far;
      const T = Math.max(8, bodyR.top - pageR.top + 10 * z);
      Object.assign(leaf.style, {
        left: Math.round(L) + 'px',
        width: Math.round(Math.max(200, R - L)) + 'px',
        top: Math.round(T) + 'px',
        height: Math.round(bodyR.height + 48 * z) + 'px',
      });
      // The chapter as a chain of cells down the outside right edge, a cell for a paragraph or, in a long chapter, for a few:
      // as long as their words, carmine hairs for your marks, a bud for an agent's slip, and red where you are.
      const blocks = [...P.col.querySelectorAll('[data-block]')];
      if (!blocks.length) { el.append(leaf); return; }
      const cw = 9, gap = 2.5, minH = 5, long = b => Math.max(40, b.textContent.length), all = blocks.reduce((sum, b) => sum + long(b), 0), count = Math.min(blocks.length, 36);
      const cells = []; let read = 0;
      blocks.forEach((b, i) => {
        const cell = cells.at(-1), own = long(b);
        // On to the next when this one has its share, or when only as many paragraphs are left as there are cells to fill.
        if (!cell || read >= all * cells.length / count || blocks.length - i <= count - cells.length) cells.push({ blocks: [b], long: own }); else { cell.blocks.push(b); cell.long += own; }
        read += own;
      });
      const Hh = Math.max(24, Math.min(innerHeight - 146, 680 * kit.scale, all / 7 + (minH + gap) * cells.length)), avail = Math.max(0, Hh - (gap + minH) * cells.length);

      // A cell is red when one of its paragraphs stands in the window, or on the open page. Asked before anything is drawn, so that the page is laid out once.
      const foot = document.querySelector('.read-foot'), inSight = () => {
        const top = headSpace().top + 10, bottom = (foot?.offsetHeight ? foot.getBoundingClientRect().top : innerHeight) - 10;
        return cells.map(({ blocks }) => { if (P.page.classList.contains('turned')) return blocks.some(b => P.seen(b)); const a = P.seen(blocks[0]), z = P.seen(blocks.at(-1)); return !!a && !!z && z.bottom > top && a.top < bottom; });
      };
      const first = inSight();
      el.append(leaf);

      // Which blocks carry agent glosses (left)?
      const agentBlocks = new Set();
      (P.items && P.items.left || []).forEach(it => {
        const b = it.anchor && it.anchor.closest ? it.anchor.closest('[data-block]') : null;
        if (b) agentBlocks.add(b);
      });

      const chain = svgEl('svg', { class: 'hb-chain', width: 38, height: Hh + 8, viewBox: `-20 0 38 ${Hh + 8}` });
      const cellEls = [];
      let y = 2;
      cells.forEach(cell => {
        const h = minH + avail * cell.long / all;
        const g = svgEl('g', { class: 'cell', 'data-from': cell.blocks[0].dataset.block });
        const rect = svgEl('rect', { class: 'cb', x: -cw / 2, y: r1(y), width: cw, height: r1(h), rx: 2 });
        g.append(rect);

        // Carmine setae on cells with your highlights/notes
        const marks = cell.blocks.reduce((sum, b) => sum + b.querySelectorAll('mark.hl').length, 0);
        for (let k = 0; k < Math.min(marks, 3); k++) {
          const sy = y + h * (0.28 + k * 0.24);
          g.append(svgEl('path', { class: 'seta', d: `M${cw / 2},${r1(sy)} Q${cw / 2 + 4},${r1(sy + 1)} ${cw / 2 + 8},${r1(sy + 5)}` }));
        }

        // Dotted blue bud on cells with agent slips
        if (cell.blocks.some(b => agentBlocks.has(b))) {
          const by = y + h * 0.5;
          g.append(svgEl('line', { class: 'stalk', x1: -cw / 2, y1: r1(by), x2: -cw / 2 - 5, y2: r1(by) }));
          g.append(svgEl('circle', { class: 'bud', cx: -cw / 2 - 7.5, cy: r1(by), r: 2.3 }));
        }

        chain.append(g);
        cellEls.push(g);
        y += h + gap;
      });
      el.append(chain);

      const show = on => cellEls.forEach((g, i) => g.classList.toggle('on', on[i]));
      show(first);
      P.onProgress = () => show(inSight());
    },
  },

  /* ---------- DECORATE: deterministic cut-paper jitter + specimen figures in Core & Dark Field ---------- */
  decorate(main, ctx) {
    // Beside the trash, the ground it lies in.
    const buried = ctx.surface === 'human-memory' && kit.state.route.arg === 'trash' && main.querySelector('.nt-side');
    if (buried) import('./buried.js').then((m) => m.buried(buried), (e) => console.error('buried', e));

    // Unique deterministic cut-paper silhouette per agent slip
    // below; before that, the days beside your daybook and your marks become one arm of a feather star.
    const days = ctx.surface === 'human-memory' && main.querySelector('.nts.days > .nt-side');
    if (days) import('./feather.js').then((m) => m.feather(days), (e) => console.error('feather', e));
    main.querySelectorAll('.mk-agent[data-agent]').forEach((el, idx) => {
      const aid = el.dataset.agent;
      const key = (el.textContent || '').slice(0, 48) + '#' + idx;
      el.style.setProperty('--hb-cut', cutOf(aid, key));
    });

    // Under your sources, the tree they grow on.
    if (ctx.surface === 'sources') import('./stem.js').then((m) => m.stem(main.querySelector('.page.sources')), (e) => console.error('stem', e));

    // Beside a folder, the colony of its notes.
    const beside = ctx.surface === 'human-memory' && /^f\//.test(kit.state.route.arg || '') && main.querySelector('.nt-side');
    if (beside) import('./colony.js').then((m) => m.colony(beside), (e) => console.error('colony', e));
  },
});
