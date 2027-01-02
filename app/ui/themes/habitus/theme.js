/* Habitus: theme manifest and slots. What stands in its Library is drawn in specimens.js. */
import * as kit from '../../js/theme-kit.js';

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

// Lithographic cabinet buckram bindings: archival botanical museum cloth tones (>= 7:1 ink contrast day & night)
const HB_DAY = [
  { bg: '#374432', ink: '#F1EFE6', slip: '#F3EEE0' }, // botanical olive-moss
  { bg: '#283847', ink: '#EEF1F4', slip: '#F3EEE0' }, // Prussian archival slate
  { bg: '#534334', ink: '#F4EFE7', slip: '#F3EEE0' }, // museum walnut-umber
  { bg: '#263631', ink: '#EEF2EE', slip: '#F3EEE0' }, // deep spruce-slate
  { bg: '#45503F', ink: '#F2F0E8', slip: '#F3EEE0' }, // herbarium sage
  { bg: '#4E443B', ink: '#F4F0E9', slip: '#F3EEE0' }, // specimen stone-umber
];
const HB_NIGHT = [
  { bg: '#2F3A2A', ink: '#EAE5D6', slip: '#DDD6C2' },
  { bg: '#21303E', ink: '#E7ECF2', slip: '#DDD6C2' },
  { bg: '#433529', ink: '#EDE6D8', slip: '#DDD6C2' },
  { bg: '#1F2D29', ink: '#E7EEE9', slip: '#DDD6C2' },
  { bg: '#374232', ink: '#EAE6D8', slip: '#DDD6C2' },
  { bg: '#3B342E', ink: '#ECE6DA', slip: '#DDD6C2' },
];
// Herbarium-portfolio manuscripts: deep oxblood crimson buckram with paired natural-linen ribbon ties
const HB_MS = {
  day:   { bg: '#751C2F', ink: '#FAF2F3', slip: '#F3EEE0' },
  night: { bg: '#641727', ink: '#F6EAEB', slip: '#DDD6C2' },
};
const hbCloth = (w, night) => (String(w.id || '').startsWith('ms-') ? HB_MS[night ? 'night' : 'day'] : (night ? HB_NIGHT : HB_DAY)[hash(w.kind || w.id) % HB_DAY.length]);

/** Formats a book's publication year for its collector's specimen slip; empty if the book has no year. */
function yearLabel(w) {
  const raw = w?.year;
  if (raw == null || raw === '') return '';
  const n = Number(raw);
  if (Number.isFinite(n) && n !== 0) return n < 0 ? `${Math.abs(Math.round(n))} BC` : String(Math.round(n));
  const s = String(raw).trim();
  return /^\d{3,4}$/.test(s) ? s : '';
}

/** Measures the drawn title bottom on every mounted standing spine (batched read, then batched write)
 *  strictly after fonts have loaded, placing a taped year slip ONLY in what is free below the last
 *  letter plus >= 8 px (otherwise no slip), and linen ties ONLY in free space below manuscript titles. */
function placeCabinetDetails(books, measured, h) {
  const pending = [];
  for (const item of books) {
    const el = item?.el;
    if (!el || !el.isConnected || !el._hbSpec || measured.has(el)) continue;
    pending.push(el);
  }
  if (!pending.length) return;
  const range = document.createRange();
  // Batched READ phase: measure the actual drawn last-letter bottom inside each spine
  const reads = pending.map(el => {
    const sp = el.querySelector('.st-spine');
    const span = sp?.querySelector(':scope > span');
    if (!sp || !span || !span.textContent.trim()) return { el, textBot: Infinity };
    range.selectNodeContents(span);
    const tr = range.getBoundingClientRect();
    const br = el.getBoundingClientRect();
    // Range measures the drawn glyph boxes (whereas a wrapped <span> stretches to 100% of the grid height).
    const textBot = tr.height > 0 && br.height > 0 ? tr.bottom - br.top : (sp.offsetTop + span.offsetTop + span.offsetHeight);
    return { el, textBot };
  });
  // Batched WRITE phase: place slips/ties strictly below the drawn last letter + >= 8 px, or omit
  for (const { el, textBot } of reads) {
    measured.add(el);
    el.querySelector('.hb-slip')?.remove();
    el.querySelector('.hb-ties')?.remove();
    const { isMs, yr, w: bw, h: bh, u, small } = el._hbSpec;
    if (!Number.isFinite(textBot) || textBot >= bh) continue;
    if (isMs) {
      const gap = Math.max(8, Math.round((small ? 9 : 12) * u));
      const bottomReserve = Math.round((small ? 10 : 16) * u);
      const freeTop = Math.ceil(textBot) + gap;
      const freeBot = bh - bottomReserve;
      const freeH = freeBot - freeTop;
      const minStep = (small ? 16 : 22) * u;
      if (freeH >= minStep) {
        const count = Math.min(2, Math.max(1, Math.floor(freeH / minStep)));
        const step = freeH / (count + 1);
        const ys = Array.from({ length: count }, (_, i) => Math.round(freeTop + step * (i + 1)));
        el.prepend(makeLinenTies(ys, u, small));
      }
    } else if (yr) {
      const bottomReserve = Math.round((small ? 7 : 10) * u);
      const gap = Math.max(9, Math.round(9 * u));
      const freeTop = Math.ceil(textBot) + gap;
      const freeBot = bh - bottomReserve;
      const freeH = freeBot - freeTop;
      const minH = Math.round((small ? 17 : 22) * u);
      const maxH = Math.round((small ? 24 : 34) * u);
      const slipW = Math.round(bw - (small ? 4.5 : 7) * u);
      const minPx = (small ? 7.4 : 8.2) * u;
      const px = Math.min((small ? 9.4 : 11) * u, (slipW - 5) / Math.max(2.4, yr.length * 0.60));
      if (freeH >= minH && slipW >= 18 * u && px >= minPx) {
        const slipH = Math.round(Math.min(freeH, maxH));
        el.prepend(h('span', {
          class: 'hb-slip',
          'aria-hidden': 'true',
          style: {
            width: slipW + 'px',
            height: slipH + 'px',
            bottom: bottomReserve + 'px',
            fontSize: px.toFixed(1) + 'px',
          },
        }, yr));
      }
    }
  }
}

/** Paints paired natural-linen ribbon ties horizontally across an oxblood herbarium portfolio spine,
 *  strictly inside the free vertical space below its title. */
function makeLinenTies(ys, u, small) {
  const h = (small ? 3.8 : 5.2) * u;
  const stops = ['transparent 0'];
  for (const y of ys) {
    const t = +(y - h / 2).toFixed(1);
    const b = +(y + h / 2).toFixed(1);
    stops.push(
      `transparent ${(t - 1).toFixed(1)}px`,
      `rgba(24,14,10,.36) ${t}px`,
      `#E3DAC6 ${(t + 0.8).toFixed(1)}px`,
      `#D4C9B1 ${(b - 0.8).toFixed(1)}px`,
      `rgba(24,14,10,.42) ${b}px`,
      `transparent ${(b + 1).toFixed(1)}px`
    );
  }
  stops.push('transparent 100%');
  return kit.h('i', {
    class: 'hb-ties',
    'data-bands': ys.join(','),
    'aria-hidden': 'true',
    style: { backgroundImage: `linear-gradient(180deg, ${stops.join(', ')})` },
  });
}

/** Engraved archival millimeter specimen ruler along the cabinet shelf edge. */
function drawRuler(at, { u, floor, width, small }) {
  const W = Math.max(1, Math.round(width));
  const barH = (small ? 5.2 : 7.0) * u;
  const H = Math.ceil(barH + 2);
  const f = n => +n.toFixed(2);
  const svg = svgEl('svg', {
    class: 'hb-ruler' + (small ? ' is-case' : ''),
    width: W,
    height: H,
    viewBox: `0 0 ${W} ${H}`,
    style: `top:${floor.toFixed(1)}px`,
    'aria-hidden': 'true',
  });
  svg.append(svgEl('rect', { class: 'hb-rl-bg', x: 0, y: 0.5, width: W, height: f(barH) }));
  const step = Math.max(3, Math.round((small ? 4.5 : 3.6) * u));
  let minor = '', major = '';
  for (let i = 0, x = 0; x <= W; i++, x = i * step) {
    if (i % 10 === 0) major += `M${f(x + 0.5)} 0.5V${f(barH + 0.5)}`;
    else if (i % 5 === 0) major += `M${f(x + 0.5)} 0.5V${f(barH * 0.72 + 0.5)}`;
    else minor += `M${f(x + 0.5)} 0.5V${f(barH * 0.44 + 0.5)}`;
  }
  if (minor) svg.append(svgEl('path', { class: 'hb-rl-minor', d: minor }));
  if (major) svg.append(svgEl('path', { class: 'hb-rl-major', d: major }));
  svg.append(svgEl('line', { class: 'hb-rl-rail', x1: 0, y1: 0.5, x2: W, y2: 0.5 }));
  svg.append(svgEl('line', { class: 'hb-rl-rail', x1: 0, y1: f(barH + 0.5), x2: W, y2: f(barH + 0.5) }));
  at.append(svg);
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
    /* ---------- 1. SHELF: THE CABINET — botanical cabinet buckram, year specimen slips, herbarium portfolios, millimeter ruler ---------- */
    shelf: kit.later(() => import('./drawing.js').then(({ drawing }) => (el, ctx) => {
      const { h } = kit, far = w => Math.max(0, Math.min(1, w.progress || 0));
      let measured = new WeakSet();
      let liveBooks = [];
      let fontsReady = !document.fonts || (document.fonts.status === 'loaded' && document.fonts.check('400 16px "Old Standard TT"'));
      const remeasure = () => {
        if (!el.isConnected) return;
        fontsReady = true;
        measured = new WeakSet();
        placeCabinetDetails(liveBooks, measured, h);
      };
      if (document.fonts) {
        document.fonts.ready.then(remeasure);
        const onLoaded = () => {
          if (!el.isConnected) { document.fonts.removeEventListener('loadingdone', onLoaded); return; }
          remeasure();
        };
        document.fonts.addEventListener('loadingdone', onLoaded);
      }
      kit.stand(el, ctx, {
        spine: { font: '400 "Old Standard TT"' }, cover: { font: 'italic 400 "Old Standard TT"' }, air: 60,
        dress(book, w, b, look) {
          if (kit.unknown(w)) return;
          const { u, night, small } = look;
          const basePal = hbCloth(w, night), mine = kit.A.manuscripts.find(m => m.id === w.id);
          const cloth = kit.bookCloth(w, { night, theme: 'habitus' });
          const pal = cloth ? { ...basePal, bg: cloth.bg, ink: cloth.ink } : basePal;
          const isMs = String(w.id || '').startsWith('ms-');
          book.style.setProperty('--hb-bg', pal.bg);
          book.style.setProperty('--hb-ink', pal.ink);
          book.style.setProperty('--hb-slip', pal.slip);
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
            } else if (!b.flat && !w.offered) {
              if (!isMs) {
                book.prepend(h('i', { class: 'hb-spine-top', 'aria-hidden': 'true' }), h('i', { class: 'hb-spine-bot', 'aria-hidden': 'true' }));
              }
              // Title lays out first in the full spine height; slip / linen ties are placed strictly after
              // measuring the drawn title in lit() once fonts have loaded.
              const yr = isMs || b.label ? '' : yearLabel(w);
              if (isMs || yr) book._hbSpec = { isMs, yr, w: b.w, h: b.h, u, small };
            }
          }
          if (far(w) > 0 && !isMs) book.append(h('i', { class: 'hb-far', 'aria-hidden': 'true', style: { width: Math.round(far(w) * 100) + '%' } }));
          const opened = Math.max(Date.parse(w.lastOpened) || 0, kit.store.when('place.' + w.id) || 0, kit.store.when('last.' + w.id) || 0);
          if (!w.offered && !isMs && (far(w) > 0 || /^(?:reading|read)$/i.test(w.status || '') || (opened > 0 && (Date.now() - opened) / 864e5 <= 21))) book.append(h('i', { class: 'hb-mark hb-h', 'aria-hidden': 'true' }));
        },
        row: (at, look) => { if (!ctx.plate && !ctx.alone) drawRuler(at, look); },
        lit(books) {
          liveBooks = books;
          if (fontsReady) placeCabinetDetails(books, measured, h);
        },
      });
    })),

    ornament(el, ctx) {
      if (ctx.surface === 'graph') return;
      const l = document.createElement('div'); l.className = 'hb-edge-ticks left';
      const r = document.createElement('div'); r.className = 'hb-edge-ticks right';
      el.append(l, r);
    },

    /* ---------- 3. FURNITURE: INSET READING LEAF + CHAETOCEROS POLYP CHAIN ---------- */
    furniture: kit.later(() => import('../../js/head-space.js').then(({ headSpace }) => (el, ctx) => {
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
    })),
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
