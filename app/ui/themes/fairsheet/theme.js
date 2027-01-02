/* Fair Sheet — theme manifest and hydrographic slots.
   Ported from design/directions/08-chart. */
import * as kit from '../../js/theme-kit.js';

const NS = 'http://www.w3.org/2000/svg';

function svgEl(tag, attrs, text) {
  const e = document.createElementNS(NS, tag);
  if (attrs) for (const k in attrs) e.setAttribute(k, attrs[k]);
  if (text != null) e.textContent = text;
  return e;
}
const hash = s => {
  let h = 2166136261;
  s = String(s || '');
  for (let i = 0; i < s.length; i++) { h ^= s.charCodeAt(i); h = Math.imul(h, 16777619); }
  return (h >>> 0);
};
// Admiralty chart binding cloths: matte oiled-canvas & hydrographic buckram (>= 6.5:1 ink contrast day & night)
const BIND_DAY = [
  { bg: '#1B3A4B', ink: '#F3F1E2', trim: '#C6D4C2', lbl: '#F2EBD5', lblInk: '#16202A', lblRule: '#2B4252' }, // deep sounding navy
  { bg: '#21505E', ink: '#F3F1E2', trim: '#DEC88E', lbl: '#F2EBD5', lblInk: '#16202A', lblRule: '#255362' }, // Admiralty teal
  { bg: '#454842', ink: '#F4F1E4', trim: '#D6C9A5', lbl: '#F2EBD5', lblInk: '#16202A', lblRule: '#3C423B' }, // chart stone slate
  { bg: '#2E404E', ink: '#F3F1E2', trim: '#B8CED8', lbl: '#F2EBD5', lblInk: '#16202A', lblRule: '#2B3E4C' }, // harbour slate
  { bg: '#434C3B', ink: '#F3F1E2', trim: '#DEC88E', lbl: '#F2EBD5', lblInk: '#16202A', lblRule: '#3B4434' }, // drying-bank olive
  { bg: '#21334E', ink: '#F3F1E2', trim: '#B9CBE0', lbl: '#F2EBD5', lblInk: '#16202A', lblRule: '#21334E' }, // oceanic indigo
];
const BIND_NIGHT = [
  { bg: '#1A3446', ink: '#EBE6D4', trim: '#92B8C6', lbl: '#DDD5BD', lblInk: '#151E27', lblRule: '#284354' },
  { bg: '#1E4652', ink: '#ECE8D7', trim: '#CBB884', lbl: '#DDD5BD', lblInk: '#151E27', lblRule: '#1E4652' },
  { bg: '#3B3D39', ink: '#ECE7D6', trim: '#B5AE96', lbl: '#DDD5BD', lblInk: '#151E27', lblRule: '#363A35' },
  { bg: '#243544', ink: '#EAE5D4', trim: '#90B4C4', lbl: '#DDD5BD', lblInk: '#151E27', lblRule: '#243544' },
  { bg: '#353C31', ink: '#EAE5D4', trim: '#C4B382', lbl: '#DDD5BD', lblInk: '#151E27', lblRule: '#353C31' },
  { bg: '#1D2C44', ink: '#EAE6D7', trim: '#94AEC8', lbl: '#DDD5BD', lblInk: '#151E27', lblRule: '#1D2C44' },
];
// Captain's logbook manuscripts: deep Admiralty crimson-magenta buckram with brass eyelet & ruled log lines
const BIND_MS = {
  day:   { bg: '#7A2049', ink: '#FAF2F6', trim: '#E5C687' },
  night: { bg: '#6C1C41', ink: '#F6EBF1', trim: '#DFBA78' },
};
const bindOf = (w, night) => (String(w.id || '').startsWith('ms-') ? BIND_MS[night ? 'night' : 'day'] : (night ? BIND_NIGHT : BIND_DAY)[hash(w.kind || w.id) % BIND_DAY.length]);

/** Resolve the single volume being read now from the same source as the left bar's Reader entry. */
function activeReadingId(all, target = kit.readerTarget(null, { openedOnly: true })) {
  const list = (all && all.length ? all : kit.A.works) || [];
  const eligible = w => w && !w.offered && !kit.unknown(w) && !String(w.id || '').startsWith('ms-');
  if (target?.work?.id) {
    const hit = list.find(w => w.id === target.work.id && eligible(w));
    if (hit) return hit.id;
  }
  return null;
}

/** Balanced 2-line split: shortest achievable longest line for a title split across 2 lines. */
function twoLineMax(words, px, measure) {
  let best = Infinity;
  for (let k = 1; k < words.length; k++) {
    const m = Math.max(measure(words.slice(0, k).join(' '), px), measure(words.slice(k).join(' '), px));
    if (m < best) best = m;
  }
  return best;
}

/** Fit a bounded nautical chart cartouche strictly inside the spine and clearly shorter than it.
 *  Alternates warm chart-vellum cartouches with dark engraved hairline cartouches; if a long
 *  title cannot leave oiled buckram visible around the plate, sets it directly on the cloth. */
function fitCartouche(book, w, b, { u, small, measure }) {
  const spine = book.querySelector('.st-spine');
  const span = spine?.querySelector(':scope > span');
  const text = span?.textContent?.trim();
  if (!spine || !span || !text) return;
  const padY = (small ? 1.6 : 2.8) * u;
  const padX = (small ? 1.1 : 1.8) * u;
  const bdr = 2;
  const sideCloth = (small ? 2.0 : 2.8) * u;
  const maxW = b.w - 2 * sideCloth;
  const maxH = b.label ? b.h * 0.44 : b.h * 0.62;
  if (maxW < 10 * u || maxH < 24 * u) return;
  const minPx = (small ? 9.5 : 10.5) * u;
  const words = text.split(/\s+/).filter(Boolean);
  const scales = [1, 0.93];
  const styleClass = hash('fs-style:' + w.id) % 3 === 0 ? 'fs-engraved' : 'fs-vellum';

  for (const sc of scales) {
    const px = b.px * sc;
    if (px < minPx) break;
    const len = measure(text, px);
    const plateH = Math.ceil(len * 1.04 + 2 * padY + bdr + 2);
    const plateW = px * 1.18 + 2 * padX + bdr;
    if (plateH <= maxH && plateW <= maxW) {
      book.classList.add('fs-plated', styleClass);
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
        book.classList.add('fs-plated', styleClass);
        if (sc < 1) spine.style.fontSize = px.toFixed(2) + 'px';
        spine.style.whiteSpace = '';
        span.style.height = plateH + 'px';
        return;
      }
    }
  }
}

/** Paints fine horizontal ruled hydrographic log lines strictly inside the free space below a manuscript's title. */
function makeLogLines(ys, night) {
  const col = night ? 'rgba(229,198,135,.34)' : 'rgba(246,232,196,.42)';
  const stops = ['transparent 0'];
  for (const y of ys) {
    stops.push(`transparent ${y - 0.6}px`, `${col} ${y}px`, `${col} ${y + 0.9}px`, `transparent ${y + 1.5}px`);
  }
  stops.push('transparent 100%');
  return kit.h('i', {
    class: 'fs-log-lines',
    'data-bands': ys.join(','),
    'aria-hidden': 'true',
    style: { backgroundImage: `linear-gradient(180deg, ${stops.join(', ')})` },
  });
}

/** Paints a quiet engraved nautical compass diamond strictly in the free cloth below a volume's title. */
function makeCompassMark(w, b, free, u) {
  const sz = Math.min(b.w - 8 * u, free.freeH * 0.48, 22 * u);
  if (sz < 10 * u) return null;
  const top = Math.round(free.freeTop + (free.freeH - sz) * 0.46);
  const cx = Math.round(b.w / 2);
  const r = sz / 2;
  const svg = svgEl('svg', {
    class: 'fs-compass',
    width: Math.round(b.w),
    height: Math.ceil(sz + 6),
    viewBox: `0 0 ${Math.round(b.w)} ${Math.ceil(sz + 6)}`,
    'data-bands': String(Math.round(top + r + 3)),
    'aria-hidden': 'true',
    style: `top:${top}px`,
  });
  const cy = r + 3;
  const rw = Math.min(r * 0.88, b.w * 0.34);
  const rh = r * 0.72;
  const d = `M${cx} ${(cy - rh).toFixed(1)} L${(cx + rw).toFixed(1)} ${cy.toFixed(1)} L${cx} ${(cy + rh).toFixed(1)} L${(cx - rw).toFixed(1)} ${cy.toFixed(1)} Z`
    + ` M${(cx - rw * 1.15).toFixed(1)} ${cy.toFixed(1)} H${(cx + rw * 1.15).toFixed(1)}`
    + ` M${cx} ${(cy - rh * 1.25).toFixed(1)} V${(cy + rh * 1.25).toFixed(1)}`;
  svg.append(svgEl('path', { d }));
  return svg;
}

/** Engraved Admiralty chart degree scale bar along the shelf floor: alternating dark/cream-brass
 *  degree segments, vertical sounding ticks, and magenta diamond station marks between groups. */
function drawChartBar(at, { u, floor, width, runs, small }) {
  const W = Math.max(1, Math.round(width));
  const barH = (small ? 4.4 : 6.0) * u;
  const padT = Math.ceil(2.5 * u);
  const H = Math.ceil(barH + padT * 2);
  const f = n => +n.toFixed(2);
  const y0 = f(padT), y1 = f(padT + barH), ym = f(padT + barH / 2);
  const svg = svgEl('svg', {
    class: 'fs-scale-bar' + (small ? ' is-case' : ''),
    width: W,
    height: H,
    viewBox: `0 0 ${W} ${H}`,
    style: `top:${(floor - padT).toFixed(1)}px`,
    'aria-hidden': 'true',
  });
  // Outer double neatline tracks
  svg.append(svgEl('rect', { class: 'fs-sb-bg', x: 0.5, y: y0, width: Math.max(1, W - 1), height: f(barH) }));
  // Alternating filled degree bars (every ~28u in row mode, ~36u in case mode)
  const segW = Math.max(14, Math.round((small ? 34 : 26) * u));
  const count = Math.ceil(W / segW);
  let fillD = '', tickD = '';
  const innerY = f(y0 + barH * 0.28), innerH = f(barH * 0.44);
  for (let i = 0; i < count; i++) {
    const x0 = i * segW;
    const w = Math.min(segW, W - x0);
    if (i > 0) tickD += `M${f(x0)} ${y0}V${y1}`;
    if (i % 2 === 0 && w > 2) {
      fillD += `M${f(x0 + 0.5)} ${innerY}h${f(Math.max(1, w - 1))}v${innerH}h${f(-Math.max(1, w - 1))}Z`;
    } else if (!small && w >= 12) {
      const mid = x0 + w / 2;
      tickD += `M${f(mid)} ${f(y0 + barH * 0.25)}V${f(y1 - barH * 0.25)}`;
    }
  }
  if (fillD) svg.append(svgEl('path', { class: 'fs-sb-seg', d: fillD }));
  if (tickD) svg.append(svgEl('path', { class: 'fs-sb-ticks', d: tickD }));
  svg.append(svgEl('line', { class: 'fs-sb-rule', x1: 0, y1: y0, x2: W, y2: y0 }));
  svg.append(svgEl('line', { class: 'fs-sb-rule', x1: 0, y1: y1, x2: W, y2: y1 }));

  // Admiralty magenta diamond station marks at the start of each group (when multiple groups stand on the shelf)
  if ((runs || []).length > 1) {
    const dr = (small ? 3.0 : 4.0) * u;
    for (let i = 1; i < runs.length; i++) {
      const sx = Math.max(dr + 1, Math.min(W - dr - 1, runs[i].x));
      svg.append(svgEl('path', {
        class: 'fs-sb-station',
        d: `M${f(sx)} ${f(ym - dr)}L${f(sx + dr)} ${ym}L${f(sx)} ${f(ym + dr)}L${f(sx - dr)} ${ym}Z`,
      }));
      svg.append(svgEl('circle', { class: 'fs-sb-station-dot', cx: f(sx), cy: ym, r: f(dr * 0.28) }));
    }
  }
  at.append(svg);
}
// Procedural outer-flank coastal wash SVG (uses CSS vars so day/night switch cleanly)
function coastSvg(side) {
  if (side === 'left') {
    const s = svgEl('svg', { class: 'fs-coast fs-coast-l', viewBox: '0 0 130 1200', preserveAspectRatio: 'none' });
    s.innerHTML =
      '<path class="c-sh2" d="M0 0 H102 C98 90 112 165 88 245 C72 300 106 365 120 430 C126 470 96 540 80 605 C66 660 90 735 108 800 C118 850 90 925 76 995 C66 1050 98 1120 106 1200 H0 Z"/>' +
      '<path class="c-iso dot" d="M102 0 C98 90 112 165 88 245 C72 300 106 365 120 430 C126 470 96 540 80 605 C66 660 90 735 108 800 C118 850 90 925 76 995 C66 1050 98 1120 106 1200"/>' +
      '<path class="c-sh1" d="M0 0 H84 C80 88 92 160 70 240 C56 296 86 360 98 424 C104 462 78 532 62 598 C50 652 72 728 88 794 C98 842 72 918 58 988 C48 1042 78 1114 86 1200 H0 Z"/>' +
      '<path class="c-iso" d="M84 0 C80 88 92 160 70 240 C56 296 86 360 98 424 C104 462 78 532 62 598 C50 652 72 728 88 794 C98 842 72 918 58 988 C48 1042 78 1114 86 1200"/>' +
      '<path class="c-land" d="M0 0 H60 C56 84 66 156 46 234 C34 290 60 354 72 418 C78 456 54 524 40 590 C28 644 48 720 62 786 C70 834 46 910 36 980 C28 1034 52 1108 60 1200 H0 Z"/><path class="c-line" d="M60 0 C56 84 66 156 46 234 C34 290 60 354 72 418 C78 456 54 524 40 590 C28 644 48 720 62 786 C70 834 46 910 36 980 C28 1034 52 1108 60 1200"/>' +
      '<path class="c-hach" d="M56 32 l-9 1 M58 76 l-9 -1 M54 126 l-9 2 M48 178 l-8 2 M42 232 l-8 1 M46 286 l-9 -2 M58 342 l-9 -2 M68 398 l-9 -1 M68 452 l-9 2 M58 508 l-8 2 M44 566 l-8 2 M36 626 l-8 -1 M44 686 l-9 -2 M56 746 l-9 -2 M64 806 l-9 1 M54 866 l-8 2 M42 926 l-8 2 M34 986 l-7 0 M42 1050 l-8 -2 M52 1120 l-9 -1"/>' +
      '<path class="c-stip" d="M68 48 h.01 M72 152 h.01 M62 248 h.01 M84 398 h.01 M86 462 h.01 M56 602 h.01 M74 776 h.01 M50 994 h.01 M74 1140 h.01"/>';
    return s;
  }
  const s = svgEl('svg', { class: 'fs-coast fs-coast-r', viewBox: '0 0 74 1200', preserveAspectRatio: 'none' });
  s.innerHTML =
      '<path class="c-sh2" d="M74 0 H20 C28 110 10 220 30 330 C44 415 22 530 14 635 C6 735 28 855 22 975 C16 1065 30 1135 20 1200 H74 Z"/>' +
      '<path class="c-iso dot" d="M20 0 C28 110 10 220 30 330 C44 415 22 530 14 635 C6 735 28 855 22 975 C16 1065 30 1135 20 1200"/>' +
      '<path class="c-sh1" d="M74 0 H34 C40 110 26 220 42 330 C54 415 36 530 28 635 C22 735 42 855 36 975 C30 1065 44 1135 34 1200 H74 Z"/>' +
      '<path class="c-iso" d="M34 0 C40 110 26 220 42 330 C54 415 36 530 28 635 C22 735 42 855 36 975 C30 1065 44 1135 34 1200"/>' +
      '<path class="c-land" d="M74 0 H48 C52 110 42 220 54 330 C62 415 50 530 44 635 C40 735 54 855 50 975 C46 1065 56 1135 48 1200 H74 Z"/><path class="c-line" d="M48 0 C52 110 42 220 54 330 C62 415 50 530 44 635 C40 735 54 855 50 975 C46 1065 56 1135 48 1200"/>' +
      '<path class="c-hach" d="M52 72 l7 1 M50 172 l7 0 M54 272 l7 -1 M58 372 l7 0 M52 472 l7 1 M48 572 l7 0 M48 672 l7 1 M54 772 l7 1 M54 872 l7 -1 M50 972 l7 0 M54 1072 l7 1"/>';
  return s;
}

/** The minutes of the frame, eight to a degree of about 112px: a whole number of degrees between two corners, every line on a pixel of its own. */
function minutes(frame) {
  const svg = svgEl('svg', { class: 'fs-minutes', 'aria-hidden': 'true' }), path = svgEl('path'); svg.append(path); frame.prepend(svg);
  new ResizeObserver(() => {
    const W = frame.clientWidth, H = frame.clientHeight; let d = '';
    for (const [long, box] of [[W, (x, w, y, h) => `M${x} ${y}h${w}v${h}h${-w}Z` + `M${x} ${H - y - h}h${w}v${h}h${-w}Z`], [H, (y, h, x, w) => `M${x} ${y}h${w}v${h}h${-w}Z` + `M${W - x - w} ${y}h${w}v${h}h${-w}Z`]]) {
      const n = Math.max(1, Math.round((long - 19) / 112)) * 8, at = i => 9 + Math.round((long - 19) * i / n);
      for (let i = 1; i < n; i++) d += box(at(i), 1, 0, 9) + (i % 8 === 2 ? box(at(i), at(i + 4) - at(i), 3, 3) : '');
    }
    path.setAttribute('d', d);
  }).observe(frame);
}

kit.registerTheme({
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
    graph: 'Chart',
  },
  swatch: { ground: '#E6E2D0', leaf: '#F3F1E2', ink: '#17212B', accent: '#256278', chips: ['#F3F1E2', '#A9D5E2', '#A62F6E'] },
  graph: 'planet',
  outlines: true,
  reading: 'The book is set in upright STIX Two Text on flat open water. Your notes stand on the right in firm graphite Alegreya with continuous pencil underlines. Agents speak on the left in Admiralty magenta behind broken rules and distinct beacons — pecked for Claude Code (IBM Plex Sans), dotted for Codex (Commit Mono), dash-dot for Antigravity (Bricolage Grotesque); a dotted danger ring marks an inference.',

  slots: {
    bar: kit.later(() => import('./bar.js').then((m) => m.bar)),
    nothing: kit.later(() => import('./nothing.js').then((m) => m.nothing)),
    month: kit.later(() => import('./month.js').then((m) => m.month)),
    day: kit.later(() => Promise.all([import('./number.js'), document.fonts.load('600 100px "STIX Two Text"', '0123456789')]).then(([m]) => m.day)),
    opening: kit.later(() => import('./opening.js').then((m) => m.opening)),
    strand: kit.later(() => import('./strand.js').then((m) => m.strand)),
    here: kit.later(() => import('./strand.js').then((m) => m.here)),
    // ── Library: Admiralty oiled-buckram volumes with nautical chart cartouches, captain's logbook
    // manuscripts, and an engraved Admiralty degree scale bar with magenta station diamonds.
    shelf(el, ctx) {
      const { h } = kit, far = w => Math.max(0, Math.min(1, w.progress || 0));
      let cacheKey = '', cachedNowId = null;
      const nowId = () => {
        const works = kit.A.works || ctx.all || [];
        const target = kit.readerTarget(null, { openedOnly: true });
        const key = `${works.length}|${works[0]?.id || ''}|${target?.work?.id || ''}`;
        if (key !== cacheKey) { cacheKey = key; cachedNowId = activeReadingId(works, target); }
        return cachedNowId;
      };
      kit.stand(el, ctx, {
        spine: { font: '500 "STIX Two Text"' }, cover: { font: 'italic 400 "STIX Two Text"' }, air: 60,
        dress(book, w, b, look) {
          if (kit.unknown(w)) return;
          const basePal = bindOf(w, look.night);
          const cloth = kit.bookCloth(w, { night: look.night, theme: 'fairsheet' });
          const pal = cloth ? { ...basePal, bg: cloth.bg, ink: cloth.ink, trim: cloth.trim } : basePal;
          const mine = String(w.id || '').startsWith('ms-');
          book.dataset.fsInk = cloth && !cloth.lightInk ? 'dark' : '';
          book.style.setProperty('--fs-bg', pal.bg);
          book.style.setProperty('--fs-ink', pal.ink);
          book.style.setProperty('--fs-trim', pal.trim);
          if (pal.lbl) {
            book.style.setProperty('--fs-lbl-bg', pal.lbl);
            book.style.setProperty('--fs-lbl-ink', pal.lblInk);
            book.style.setProperty('--fs-lbl-rule', pal.lblRule);
          }
          if (!w.offered) { book.style.backgroundColor = pal.bg; book.style.color = pal.ink; }
          const own = b.face && kit.hasPicture(w);
          if (!own) {
            if (!mine) {
              book.prepend(h('i', { class: 'fs-band-top', 'aria-hidden': 'true' }), h('i', { class: 'fs-band-bot', 'aria-hidden': 'true' }));
              if (b.face) {
                book.prepend(h('i', { class: 'fs-neat-cover', 'aria-hidden': 'true' }));
              } else if (!b.flat && !w.offered) {
                fitCartouche(book, w, b, look);
                if (!b.label) {
                  const plated = book.classList.contains('fs-plated');
                  const free = kit.spineFreeBand(book, b, look, {
                    padY: plated ? (look.small ? 3 : 5) * look.u : 0,
                    gap: (look.small ? 8 : 12) * look.u,
                    bottomReserve: (look.small ? 11 : 16) * look.u,
                  });
                  if (free.freeH >= (look.small ? 26 : 36) * look.u && b.w >= (look.small ? 20 : 24) * look.u && hash('fs-cmp:' + w.id) % 2 === 0) {
                    const mark = makeCompassMark(w, b, free, look.u);
                    if (mark) book.prepend(mark);
                  }
                }
              }
            } else if (!b.face && !b.flat && !w.offered) {
              // Captain's logbook manuscript: brass eyelet near head (when room allows) & ruled log lines strictly below lettering
              const baseFree = kit.spineFreeBand(book, b, look, {
                gap: (look.small ? 8 : 11) * look.u,
                bottomReserve: (look.small ? 10 : 14) * look.u,
              });
              let extraTop = 0;
              const eyeletClear = Math.round(22 * look.u);
              if (!look.small && b.h >= 120 * look.u && b.w >= 17 * look.u && baseFree.freeH >= 32 * look.u) {
                const sp = book.querySelector('.st-spine');
                if (sp) {
                  extraTop = Math.max(0, eyeletClear - baseFree.textTop);
                  sp.style.paddingInlineStart = eyeletClear + 'px';
                  book.prepend(h('i', { class: 'fs-eyelet', 'aria-hidden': 'true' }));
                }
              }
              const freeTop = baseFree.freeTop + extraTop;
              const freeH = Math.max(0, baseFree.freeBot - freeTop);
              const minStep = (look.small ? 10 : 13) * look.u;
              if (freeH >= minStep * 1.4) {
                const count = Math.min(look.small ? 3 : 5, Math.max(2, Math.floor(freeH / minStep)));
                const step = freeH / (count + 1);
                const ys = Array.from({ length: count }, (_, i) => Math.round(freeTop + step * (i + 1)));
                book.prepend(makeLogLines(ys, look.night));
              }
            } else if (b.face) {
              book.prepend(h('i', { class: 'fs-neat-cover', 'aria-hidden': 'true' }));
            }
          }
          if (far(w) > 0 && !mine) book.append(h('i', { class: 'fs-far', 'aria-hidden': 'true', style: { width: Math.round(far(w) * 100) + '%' } }));
          if (!mine && w.id === nowId()) book.append(h('i', { class: 'fs-now', 'aria-hidden': 'true' }));
        },
        row: (at, look) => { if (!ctx.plate && !ctx.alone) drawChartBar(at, look); },
      });
    },

    // ── Reader and Studio: every chapter in the list of contents has its coastal view (views.js), once there is a page to open it from.
    furniture(el) { import('./views.js').then(m => m.watch(el.closest('#main') || document), () => {}); },

    // ── Ornament: Admiralty double neat line & outer-flank coastal washes ──
    ornament(el, ctx) {
      if (ctx.surface === 'graph') return;
      const frame = document.createElement('div');
      frame.className = 'fs-neatline'; minutes(frame);
      if (ctx.surface === 'reader' || ctx.surface === 'studio') frame.append(coastSvg('left'), coastSvg('right'));
      el.append(frame);
    },
  },
  // The days you wrote on lie beside your notes as a coast (days.js).
  decorate(main, ctx) { if (ctx.surface === 'human-memory') import('./days.js').then(m => m.watch(main), () => {}); },
});
