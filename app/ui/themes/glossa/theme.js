/* Glossa — theme manifest and slots. Ported from design/directions/07-gloss.
   Pure Swiss-Talmudic typography: a central text surrounded by commentary rings. */
import * as kit from '../../js/theme-kit.js';

const NS = 'http://www.w3.org/2000/svg';
const svgEl = (tag, attrs, parent) => {
  const e = document.createElementNS(NS, tag);
  for (const k in attrs) e.setAttribute(k, attrs[k]);
  if (parent) parent.appendChild(e);
  return e;
};
const hash = s => {
  let h = 2166136261;
  s = String(s || '');
  for (let i = 0; i < s.length; i++) { h ^= s.charCodeAt(i); h = Math.imul(h, 16777619); }
  return (h >>> 0);
};
// Commentary folio calfskin bindings with contrasting pasted morocco title labels (titulus, >= 7:1 ink contrast day & night)
const GL_DAY = [
  { bg: '#452C3B', ink: '#F5EFE2', trim: '#D6A856', lbl: '#7D2418', lblInk: '#FAF3E6', lblRule: 'rgba(232,198,128,.68)' }, // plum calf + crimson morocco label
  { bg: '#1E4333', ink: '#F3F0E6', trim: '#D4A852', lbl: '#422519', lblInk: '#F7F0E2', lblRule: 'rgba(226,192,122,.62)' }, // malachite calf + umber label
  { bg: '#1E3458', ink: '#F3F0E7', trim: '#D6A854', lbl: '#7B2318', lblInk: '#FAF3E6', lblRule: 'rgba(232,198,128,.68)' }, // lapis calf + crimson morocco label
  { bg: '#4F3928', ink: '#F6F0E4', trim: '#DFB668', lbl: '#1E1B18', lblInk: '#F5EFE2', lblRule: 'rgba(226,194,126,.62)' }, // walnut calf + ink-black label
  { bg: '#2A2723', ink: '#F4EFE3', trim: '#D4A854', lbl: '#7A2318', lblInk: '#FAF3E6', lblRule: 'rgba(232,198,128,.68)' }, // dark ink calf + crimson morocco label
  { bg: '#624829', ink: '#F7F1E5', trim: '#E2BE74', lbl: '#26382E', lblInk: '#F4EFE2', lblRule: 'rgba(228,196,130,.64)' }, // ochre calf + forest label
];
const GL_NIGHT = [
  { bg: '#332332', ink: '#EFE8D8', trim: '#D4A554', lbl: '#6D1F15', lblInk: '#F7EFE0', lblRule: 'rgba(226,190,122,.62)' },
  { bg: '#1B382B', ink: '#ECE7D9', trim: '#C99F52', lbl: '#392017', lblInk: '#F4ECDD', lblRule: 'rgba(218,184,118,.56)' },
  { bg: '#1C2E4B', ink: '#EEF0F4', trim: '#CFA454', lbl: '#6D1F15', lblInk: '#F7EFE0', lblRule: 'rgba(226,190,122,.62)' },
  { bg: '#3B2B1F', ink: '#F1EADB', trim: '#D4A858', lbl: '#1C1916', lblInk: '#F2EADB', lblRule: 'rgba(220,186,120,.56)' },
  { bg: '#272420', ink: '#EFE8D8', trim: '#CFA352', lbl: '#6B1F15', lblInk: '#F7EFE0', lblRule: 'rgba(226,190,122,.62)' },
  { bg: '#47341F', ink: '#F2EBDC', trim: '#D8AE60', lbl: '#1F3027', lblInk: '#F2EADB', lblRule: 'rgba(220,186,120,.58)' },
];
// Person's own works: limp terracotta-parchment wrappers with exposed stitched cords
const GL_MS = {
  day:   { bg: '#9B4A31', ink: '#FDF7EF', trim: '#E8C59B' },
  night: { bg: '#8B422B', ink: '#FAF0E4', trim: '#E0B484' },
};
const glBind = (w, night) => (String(w.id || '').startsWith('ms-') ? GL_MS[night ? 'night' : 'day'] : (night ? GL_NIGHT : GL_DAY)[hash(w.kind || w.id) % GL_DAY.length]);

/** Resolve the single volume being read now so only that book carries the vermilion silk ribbon. */
function activeReadingId(all) {
  const list = (all && all.length ? all : kit.A.works) || [];
  const eligible = w => w && !w.offered && !kit.unknown(w) && !String(w.id || '').startsWith('ms-') && (w.progress || 0) < .97;
  const lt = kit.lastText('reader');
  if (lt) {
    const obj = kit.A.get(lt);
    const wid = obj ? (obj.workId || obj.id) : list.find(w => w.anchorTexts?.includes(lt))?.id;
    const hit = wid && list.find(w => w.id === wid && eligible(w));
    if (hit) return hit.id;
  }
  const reading = list.filter(w => eligible(w) && /reading/i.test(w.status || ''));
  if (!reading.length) return null;
  reading.sort((a, b) => String(b.lastOpened || '').localeCompare(String(a.lastOpened || '')));
  return reading[0].id;
}

/** Balanced 2-line split: returns the shortest achievable longest line for a title split across 2 lines. */
function twoLineMax(words, px, measure) {
  let best = Infinity;
  for (let k = 1; k < words.length; k++) {
    const w1 = measure(words.slice(0, k).join(' '), px);
    const w2 = measure(words.slice(k).join(' '), px);
    const m = Math.max(w1, w2);
    if (m < best) best = m;
  }
  return best;
}

/** Fit a pasted morocco titulus label strictly inside the spine and clearly shorter than it.
 *  Tries 1 line, then 2 balanced lines (stepping type down slightly if needed). If a long title
 *  still cannot leave calfskin visible around the label, sets it directly on the leather spine. */
function fitTitulus(book, b, { u, small, measure }) {
  const spine = book.querySelector('.st-spine');
  const span = spine?.querySelector(':scope > span');
  const text = span?.textContent?.trim();
  if (!spine || !span || !text) return;
  const padY = (small ? 1.5 : 2.6) * u;
  const padX = (small ? 1.0 : 1.7) * u;
  const bdr = 2;
  const sideLeather = (small ? 2.0 : 2.6) * u;
  const maxW = b.w - 2 * sideLeather;
  const maxH = b.label ? b.h * 0.44 : b.h * 0.62;
  if (maxW < 10 * u || maxH < 24 * u) return;
  const minPx = (small ? 9.5 : 10.5) * u;
  const words = text.split(/\s+/).filter(Boolean);
  const scales = [1, 0.93];

  for (const sc of scales) {
    const px = b.px * sc;
    if (px < minPx) break;
    const len = measure(text, px);
    const plateH = Math.ceil(len * 1.04 + 2 * padY + bdr + 2);
    const plateW = px * 1.18 + 2 * padX + bdr;
    if (plateH <= maxH && plateW <= maxW) {
      book.classList.add('gl-plated');
      if (sc < 1) spine.style.fontSize = px.toFixed(2) + 'px';
      spine.style.whiteSpace = 'nowrap';
      span.style.height = '';
      return;
    }
  }

  if (words.length >= 2) {
    for (const sc of scales) {
      const px = b.px * sc;
      if (px < minPx) break;
      const lineLen = twoLineMax(words, px, measure);
      const innerH = Math.ceil(lineLen * 1.10 + 3);
      const plateH = innerH + Math.ceil(2 * padY + bdr);
      const plateW = px * 1.18 * 2 + 2 * padX + bdr;
      if (plateH <= maxH && plateW <= maxW) {
        book.classList.add('gl-plated');
        if (sc < 1) spine.style.fontSize = px.toFixed(2) + 'px';
        spine.style.whiteSpace = '';
        span.style.height = plateH + 'px';
        return;
      }
    }
  }
}

/** Paints sculpted horizontal raised leather sewing bands strictly inside the free space below the title. */
function makeRaisedBands(ys, night) {
  const hi = night ? 'rgba(255,238,206,.14)' : 'rgba(255,242,212,.18)';
  const lo = night ? 'rgba(0,0,0,.58)' : 'rgba(0,0,0,.44)';
  const stops = ['transparent 0'];
  for (const y of ys) {
    stops.push(`transparent ${y - 2}px`, `${hi} ${y - 1}px`, `${lo} ${y + 1.5}px`, `transparent ${y + 3}px`);
  }
  stops.push('transparent 100%');
  return kit.h('i', {
    class: 'gl-bands',
    'data-bands': ys.join(','),
    'aria-hidden': 'true',
    style: { backgroundImage: `linear-gradient(180deg, ${stops.join(', ')})` },
  });
}

/** Paints horizontal hand-sewn linen cord stitches on a limp terracotta-parchment manuscript strictly
    inside the free vertical space below its title, or returns null if no room is free. */
function makeStitches(ys, u) {
  const seg = `repeating-linear-gradient(90deg, transparent 0 ${(2.5 * u).toFixed(1)}px, rgba(52,18,8,.56) ${(2.5 * u).toFixed(1)}px ${(6.5 * u).toFixed(1)}px, rgba(255,234,204,.28) ${(6.5 * u).toFixed(1)}px ${(7.5 * u).toFixed(1)}px, transparent ${(7.5 * u).toFixed(1)}px ${(10 * u).toFixed(1)}px)`;
  return kit.h('i', {
    class: 'gl-stitches',
    'data-bands': ys.join(','),
    'aria-hidden': 'true',
    style: {
      backgroundImage: ys.map(() => seg).join(', '),
      backgroundSize: ys.map(() => `86% ${(2.4 * u).toFixed(1)}px`).join(', '),
      backgroundPosition: ys.map(y => `center ${y}px`).join(', '),
      backgroundRepeat: 'no-repeat',
    },
  });
}

/** Double-hairline folio shelf ledge with miter caps and fine marginal commentary ticks. */
function drawLedge(at, { u, floor, width, runs, small }) {
  const W = Math.max(1, Math.round(width));
  const sp = (small ? 2.4 : 3.4) * u;
  const padT = 1;
  const H = Math.ceil(sp + padT + 2.5 * u);
  const f = n => +n.toFixed(2);
  const y0 = f(padT), y1 = f(padT + sp);
  const el = svgEl('svg', {
    class: 'gl-shelf-ledge' + (small ? ' is-case' : ''),
    width: W,
    height: H,
    viewBox: `0 0 ${W} ${H}`,
    style: `top:${(floor - padT).toFixed(1)}px`,
    'aria-hidden': 'true',
  });
  // Primary upper folio rule + companion lower hairline
  svgEl('line', { class: 'gl-ledge-top', x1: 0, y1: y0, x2: W, y2: y0 }, el);
  svgEl('line', { class: 'gl-ledge-bot', x1: 0, y1: y1, x2: W, y2: y1 }, el);
  // Subtle end caps and fine commentary apparatus ticks inside the double-rule channel
  let ticks = `M0.6 ${y0}V${y1}M${f(W - 0.6)} ${y0}V${y1}`;
  const step = (small ? 4.2 : 3.6) * u;
  for (const run of (runs || [])) {
    const span = run.end - run.x;
    if (span < 18 * u) continue;
    const clusters = small ? 2 : Math.min(4, Math.max(1, Math.floor(span / (110 * u))));
    for (let c = 0; c < clusters; c++) {
      const start = run.x + Math.min(span - 14 * u, (c + 0.12) * (span / clusters) + (c ? 6 * u : 10 * u));
      const count = small ? 4 : (c % 2 === 0 ? 7 : 5);
      for (let t = 0; t < count; t++) {
        const tx = start + t * step;
        if (tx > 4 && tx < Math.min(run.end - 3, W - 4)) ticks += `M${f(tx)} ${y0}V${y1}`;
      }
    }
  }
  svgEl('path', { class: 'gl-ledge-ticks', d: ticks }, el);
  at.append(el);
}

kit.registerTheme({
  id: 'glossa',
  name: 'Glossa',
  short: 'Glossa',
  origin: '07-gloss',
  tagline: 'Pure type, hairline rules and Wuxing marginal rings.',
  conditions: ['day', 'night'],
  conditionNames: { day: 'paper', night: 'night leaf' },
  epithets: {
    library: 'Catalogue',
    reader: 'Folio',
    studio: 'Draft',
    'human-memory': 'Chronicle',
    graph: 'Plain',
  },
  swatch: { ground: '#F5F1E6', leaf: '#F5F1E6', ink: '#1B1A17', accent: '#B8321A', chips: ['#F5F1E6', '#1B1A17', '#B8321A'] },
  graph: 'pixelfield',
  outlines: true,
  reading: 'A person is a serif and a machine never is. The book is justified Newsreader; your hand is vermilion Alegreya italic on the right; agents stand unboxed on the left in lapis IBM Plex Sans (÷ Claude Code), malachite IBM Plex Mono (§ Codex), and ochre Bricolage Grotesque (‖ Antigravity). Solid hairlines are records; dotted hairlines are inferences.',

  slots: {
    bar: kit.later(() => import('./bar.js').then((m) => m.bar)),
    nothing: kit.later(() => import('./nothing.js').then((m) => m.nothing)),
    month: kit.later(() => import('./month.js').then((m) => m.month)),
    day: kit.later(() => Promise.all([import('./number.js'), document.fonts.load('700 100px "Newsreader"', '0123456789')]).then(([m]) => m.day)),
    opening: kit.later(() => import('./opening.js').then((m) => m.opening)),
    strand: kit.later(() => import('./strand.js').then((m) => m.strand)),
    here: kit.later(() => import('./strand.js').then((m) => m.here)),
    // The folio shelf: bound commentary volumes with raised bands, pasted titulus labels, limp stitched manuscripts,
    // a vermilion silk ribbon on the book being read now, and a double-hairline folio ledge with § group rubrics.
    shelf(el, ctx) {
      const { h } = kit, far = w => Math.max(0, Math.min(1, w.progress || 0));
      let cacheKey = '', cachedNowId = null;
      const nowId = () => {
        const works = kit.A.works || ctx.all || [];
        const key = `${works.length}|${works[0]?.id || ''}|${kit.lastText('reader') || ''}`;
        if (key !== cacheKey) { cacheKey = key; cachedNowId = activeReadingId(works); }
        return cachedNowId;
      };
      kit.stand(el, ctx, {
        spine: { font: '400 "Newsreader"' }, cover: { font: 'italic 400 "Newsreader"' }, air: 60,
        dress(book, w, b, look) {
          if (kit.unknown(w)) return;
          const pal = glBind(w, look.night);
          const mine = String(w.id || '').startsWith('ms-');
          book.style.setProperty('--gl-bg', pal.bg);
          book.style.setProperty('--gl-ink', pal.ink);
          book.style.setProperty('--gl-trim', pal.trim);
          if (pal.lbl) {
            book.style.setProperty('--gl-lbl-bg', pal.lbl);
            book.style.setProperty('--gl-lbl-ink', pal.lblInk);
            book.style.setProperty('--gl-lbl-rule', pal.lblRule);
          }
          if (!w.offered) { book.style.backgroundColor = pal.bg; book.style.color = pal.ink; }
          const own = b.face && kit.hasPicture(w);
          if (!own) {
            if (!mine) {
              book.prepend(h('i', { class: 'gl-band-top', 'aria-hidden': 'true' }), h('i', { class: 'gl-band-bot', 'aria-hidden': 'true' }));
              if (b.face) {
                book.prepend(h('i', { class: 'gl-hinge', 'aria-hidden': 'true' }));
              } else if (!b.flat && !w.offered) {
                fitTitulus(book, b, look);
                if (!b.label) {
                  const plated = book.classList.contains('gl-plated');
                  const padY = plated ? (look.small ? 1.5 : 2.6) * look.u : 0;
                  const ys = kit.spineFreeBand(book, b, look, { padY, bottomReserve: 12 * look.u, gap: 11 * look.u }).bands(3, 18 * look.u);
                  if (ys.length) book.prepend(makeRaisedBands(ys, look.night));
                }
              }
            } else if (!b.flat) {
              if (b.face) {
                book.prepend(h('i', { class: 'gl-stitches', 'aria-hidden': 'true' }));
              } else {
                const ys = kit.spineFreeBand(book, b, look, { bottomReserve: 12 * look.u, gap: 11 * look.u }).bands(3, 18 * look.u);
                if (ys.length) book.prepend(makeStitches(ys, look.u));
              }
            }
            if (b.face) book.prepend(h('i', { class: 'gl-rings', 'aria-hidden': 'true' }));
          }
          if (far(w) > 0) book.append(h('i', { class: 'gl-far', 'aria-hidden': 'true', style: { width: Math.round(far(w) * 100) + '%' } }));
          if (!ctx.plate && !b.flat && w.id === nowId()) book.append(h('i', { class: 'gl-ribbon', 'aria-hidden': 'true' }));
        },
        row: (at, look) => { if (!ctx.plate && !ctx.alone) drawLedge(at, look); },
      });
    },

    // Reading page furniture: nested double Talmudic ring hairlines.
    furniture(el, ctx) {
      const P = ctx.page;
      if (!P || !P.col || !P.body) return;

      const pageR = P.page.getBoundingClientRect();
      const bodyR = P.body.getBoundingClientRect();
      const colR = P.col.getBoundingClientRect();
      const leftR = P.left.getBoundingClientRect();
      const rightR = P.right.getBoundingClientRect();
      const z = kit.scale || 1;

      const top = Math.max(12, bodyR.top - pageR.top + 16 * z);
      const bot = top + Math.max(bodyR.height, P.body.offsetHeight * z) - 24 * z;
      const W = pageR.width;
      const H = Math.max(bot + 32, pageR.height);

      // Both rules stand as far from the text as each other, and clear of the paragraphs' numbers and of what the margins hold
      const numbers = P.col.querySelectorAll('.pn'), last = numbers.length ? numbers[numbers.length - 1].getBoundingClientRect() : null;
      const least = last && last.width && last.right <= colR.left ? colR.left - last.left + 6 * z : 0;
      const most = Math.min(colR.left - leftR.right, rightR.left - colR.right) - 12 * z;
      const off = Math.max(8, Math.min(most, Math.max(31 * z, least)));
      const xLeftRule = colR.left - off - pageR.left;
      const xRightRule = colR.right + off - pageR.left;
      const cs = getComputedStyle(document.documentElement);
      const ruleCol = cs.getPropertyValue('--rule').trim() || '#BFB8A6';
      const faintCol = cs.getPropertyValue('--gl-faint').trim() || '#DAD5C7';
      const cap = Math.round(6 * z * 10) / 10;
      const dbl = Math.round(3 * z * 10) / 10;

      const svg = svgEl('svg', { class: 'gl-furn-svg', width: W, height: H, 'aria-hidden': 'true' });

      // Nested double Talmudic column hairlines (left and right of central text island)
      [
        [xLeftRule, -dbl],
        [xRightRule, dbl],
      ].forEach(([x, offset]) => {
        svg.append(svgEl('line', {
          x1: x.toFixed(1), y1: top.toFixed(1),
          x2: x.toFixed(1), y2: bot.toFixed(1),
          stroke: ruleCol, 'stroke-width': 0.9,
        }));
        svg.append(svgEl('line', {
          x1: (x + offset).toFixed(1), y1: (top + 6 * z).toFixed(1),
          x2: (x + offset).toFixed(1), y2: (bot - 6 * z).toFixed(1),
          stroke: faintCol, 'stroke-width': 0.8,
        }));
        // Hairline miter caps top and bottom
        svg.append(svgEl('line', { x1: (x - cap).toFixed(1), y1: top.toFixed(1), x2: (x + cap).toFixed(1), y2: top.toFixed(1), stroke: ruleCol, 'stroke-width': 1 }));
        svg.append(svgEl('line', { x1: (x - cap).toFixed(1), y1: bot.toFixed(1), x2: (x + cap).toFixed(1), y2: bot.toFixed(1), stroke: ruleCol, 'stroke-width': 1 }));
      });

      el.append(svg);
    },
  },

  decorate(main, ctx) {
    if (/^f\//.test(kit.state.route?.arg || '')) import('./commentary.js').then((m) => m.commentary(main), () => {});
    if (ctx.surface === 'reader') import('./contents.js').then((m) => m.contents(main), () => {});
    if (main.querySelector('.nts.days')) import('./days.js').then((m) => m.days(main), () => {});
    if (main.querySelector('.nts.days')) import('./verses.js').then((m) => m.verses(main.querySelector('.nts.days')), () => {});
  },
});
