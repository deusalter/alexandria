/* Lucubration — theme manifest and slots. Ported from design/directions/12-nocturne. */
import * as kit from '../../js/theme-kit.js';

const NS = 'http://www.w3.org/2000/svg';
const clamp = (x, a, b) => Math.max(a, Math.min(b, x));
const lerp = (a, b, t) => a + (b - a) * t;
const svgEl = (tag, attrs) => {
  const e = document.createElementNS(NS, tag);
  for (const k in attrs) e.setAttribute(k, attrs[k]);
  return e;
};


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
  const today = (kit.A.meta && kit.A.meta.today) || new Date().toLocaleDateString('sv');
  const yrs = iso ? (Date.parse(today) - Date.parse(iso)) / 3.15576e10 : 8;
  const y = clamp(isNaN(yrs) ? 0.5 : yrs / 16, 0, 1);
  const [r, g, b] = kelvin(4200 - y * 2900);
  const k = day ? (0.44 - y * 0.06) : (0.94 - y * 0.22);
  return `rgb(${(r * k) | 0},${(g * k) | 0},${(b * k) | 0})`;
}
// The same afterglow used as the ink of words (your note dates, the memory years): warmed toward the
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
  const sampleAt = (k, boost = 1) => {
    const a = (k / 4 - 0.5) * 2.35;
    const nx = Math.sin(a), nz = Math.cos(a);
    const ll = Math.hypot(-dx, lz);
    const lam = Math.max(0, (nx * (-dx) + nz * lz) / ll);
    const e = ((day ? 0.62 : 0.28) + I * (0.24 + 0.76 * lam)) * boost;
    return alb.map((v, j) => {
      const cool = lum * [0.76, 0.88, 1.24][j];
      return lerp(cool, v, seen) * e;
    });
  };
  let boost = 1;
  const clampY = (v) => 0.2126 * clamp(v[0], 0, 1) + 0.7152 * clamp(v[1], 0, 1) + 0.0722 * clamp(v[2], 0, 1);
  let mid = sampleAt(2, 1);
  let midY = clampY(mid);
  // Keep shaded midpoint clear of the WCAG contrast dead zone so title ink always reaches >= 4.5:1
  if (midY > 0.148 && midY < 0.225) {
    boost = midY <= 0.184 ? (0.140 / midY) : (0.232 / midY);
    mid = sampleAt(2, boost);
    midY = clampY(mid);
  }
  for (let k = 0; k <= 4; k++) {
    const c = sampleAt(k, boost);
    stops.push(`rgb(${toSrgb(c[0])},${toSrgb(c[1])},${toSrgb(c[2])}) ${k * 25}%`);
  }
  const ink = midY > 0.184 ? '#12100D' : '#FAF7F0';
  const titleAlpha = day ? 0.95 : clamp(0.78 + I * 0.22, 0.78, 1);
  return { bg: `linear-gradient(90deg, ${stops.join(', ')})`, ink, titleAlpha };
}

/* ---------- The lamp of the Library stands before the chosen book ---------- */
let lampAt = null; // where it stands, in the window
function standLamp(lamp = document.querySelector('#ornament .luc-lamp')) {
  if (lamp && lampAt) lamp.style.transform = `translate(${Math.round(clamp(lampAt.x, 0, innerWidth))}px, ${Math.round(clamp(lampAt.y, 0, innerHeight))}px)`;
}

/* ---------- The morning page: the town before sunrise, and the one window where somebody sat up ---------- */
// Drawn from the right edge, 2560 units wide, so that every window shows the same houses. By day the lamp is out.
function town(day) {
  const W = 2560, H = 150, r = kit.wander(7), pick = (i, k) => clamp(r(i * 37.7 + k * 911) * .5 + .5, 0, 1);
  const row = (foot, low, high, wide, k) => {
    let d = `M0 ${H}`;
    for (let x = 0, i = 0; x < W; i++) {
      const w = wide * (.6 + pick(i, k)), top = foot - low - (high - low) * pick(i, k + 1), pitch = w * (.16 + .2 * pick(i, k + 2)), c = x + w * (.2 + .12 * pick(i, k + 3));
      d += `L${x} ${top}`;
      if (i % 4 === 2) d += `L${x + w} ${top}`; // a flat roof
      else { const at = y => top - pitch * (y - x) / (w / 2); d += `L${c} ${at(c)}V${at(c) - 11}H${c + 7}V${at(c + 7)}L${x + w / 2} ${top - pitch}L${x + w} ${top}`; }
      x += w;
    }
    return d + `L${W} ${H}Z`;
  };
  const svg = svgEl('svg', { class: 'luc-town', viewBox: `0 0 ${W} ${H}`, 'aria-hidden': 'true' }), put = (tag, attrs) => svg.append(svgEl(tag, attrs));
  put('path', { class: 'far', d: row(H, 34, 62, 74, 1) });
  put('path', { class: 'far', d: `M${W - 330} ${H}V92H${W - 324}V86C${W - 324} 64 ${W - 288} 64 ${W - 288} 86V92H${W - 282}V${H}ZM${W - 307} 72V58H${W - 305}V72Z` }); // a dome among them
  put('path', { class: 'near', d: row(H, 12, 34, 118, 5) });
  // The house nearest to you.
  const x = W - 236;
  put('path', { class: 'near', d: `M${x} ${H}V104L${x + 22} 90V72H${x + 32}V83.6L${x + 47} 74L${x + 94} 104V${H}Z` });
  if (day) put('path', { class: 'smoke', d: `M${x + 27} 70C${x + 24} 64 ${x + 32} 60 ${x + 28} 53S${x + 35} 44 ${x + 31} 38` });
  put('path', { class: 'pane', d: `M${x + 41} 121h5v6h-5zM${x + 48} 121h5v6h-5zM${x + 41} 129h5v7h-5zM${x + 48} 129h5v7h-5z` });
  return svg;
}

kit.registerTheme({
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
    graph: 'Night',
  },
  outlines: true,
  swatch: { ground: '#10132E', leaf: '#15120E', ink: '#D3CAB7', accent: '#E9A95B', chips: ['#10132E', '#15120E', '#E9A95B'] },
  graph: 'celestial',
  reading: 'Light is ink: the book sits in warm Literata inside a lamp-black shadow well, your notes stand on the right under a warm flame, and agents speak on the left in borrowed light — moon phase for Claude Code (Newsreader), shuttered slit for Codex (Commit Mono), phosphor grains for Antigravity (Archivo). Under a book you have opened, the hairline’s ember colour marks how long since you last opened it.',
  slots: {
    bar: kit.later(() => import('./bar.js').then((m) => m.bar)),
    nothing: kit.later(() => import('./nothing.js').then((m) => m.nothing)),
    month: kit.later(() => import('./month.js').then((m) => m.month)),
    day: kit.later(() => Promise.all([import('./number.js'), document.fonts.load('600 100px "Cormorant Garamond"', '0123456789')]).then(([m]) => m.day)),
    opening: kit.later(() => import('./opening.js').then((m) => m.opening)),
    strand: kit.later(() => import('./strand.js').then((m) => m.strand)),
    here: kit.later(() => import('./strand.js').then((m) => m.here)),
    /* ---------- 1. The Lamplit Stacks: the lamp follows your hand, else it stands before the chosen book ---------- */
    shelf(el, ctx) {
      const day = kit.state.light === 'day';
      let books = [], chosen = null, lamp = null, soon = 0;
      function light() {
        soon = 0; if (!el.isConnected || !el.offsetWidth) return;
        // Where each will stand: in one row the books glide to their places after this.
        const glide = el.dataset.mode !== 'case' && !ctx.plate, at = books.map(s => {
          const r = s.el.getBoundingClientRect(), to = glide && new DOMMatrix(s.el.style.transform), is = glide && new DOMMatrix(getComputedStyle(s.el).transform);
          return { s, x: r.left + r.width / 2 + (glide ? to.e - is.e : 0), y: r.top + r.height / 2 + (glide ? to.f - is.f : 0) };
        });
        const on = at.find(o => o.s.w.id === chosen), from = lamp || on || at[0]; if (!from) return;
        if (on && !ctx.plate) { lampAt = on; standLamp(); }
        for (const { s, x, y } of at) {
          if (s.w.id.startsWith('ms-')) continue; // your own sheets give their own light
          const far = s.w.id === chosen ? 0 : Math.hypot(x - from.x, (y - from.y) * .8) / kit.scale;
          const bc = kit.bookCloth(s.w, { night: !day, theme: 'lucubration' });
          const baseHex = bc ? bc.raw : (kit.hasPicture(s.w) && s.w.coverEdgeColor === null ? (s.w.arrivalSpineColor || '#555555') : (s.w.spineColor || '#555555'));
          const c = shadeSpine(baseHex, far, day);
          s.el.style.background = s.w.offered ? `linear-gradient(var(--veil) 0 0), ${c.bg}` : c.bg; if (s.w.offered) s.el.style.setProperty('--own', c.ink); else s.el.style.color = c.ink; s.el.style.setProperty('--lit', (day ? 1 : clamp(1.12 - far / 900, .5, 1.05)).toFixed(2));
        }
      }
      const relight = () => { if (!soon) soon = requestAnimationFrame(light); };
      el.addEventListener('pointermove', e => { lamp = { x: e.clientX, y: e.clientY }; relight(); }, { passive: true });
      el.addEventListener('pointerleave', () => { lamp = null; relight(); });
      el.addEventListener('scrollend', relight);
      kit.stand(el, ctx, {
        spine: { font: '420 "Literata"', track: .02 }, cover: { font: '400 "Cormorant Garamond"' }, air: 60,
        dress: (book, w) => { if (w.lastOpened && !ctx.plate && !w.id.startsWith('ms-')) book.append(kit.h('i', { class: 'luc-ember', style: { background: afterglow(w.lastOpened, day) } })); },
        row: (at, { floor }) => ctx.plate || at.append(kit.h('i', { class: 'luc-rule', style: { top: floor + 'px' } })),
        lit: (list, look, id, cur) => { books = list; chosen = id || cur; light(); },
      });
    },

    /* ---------- 2. Ornament: Indigo mezzotint plate + raking lamp / Day glazing bars ---------- */
    ornament(el, ctx) {
      if (ctx.surface === 'graph') return;
      const plate = document.createElement('div');
      plate.className = 'luc-plate';
      plate.dataset.surface = ctx.surface || 'library';
      const burr = document.createElement('div');
      burr.className = 'luc-burr';
      el.append(plate);
      if (plate.dataset.surface === 'library' && ctx.light !== 'day') { const lamp = kit.h('div', { class: 'luc-lamp' }); standLamp(lamp); plate.append(lamp); }
      if (plate.dataset.surface === 'morning') plate.append(town(ctx.light === 'day'));
      el.append(burr);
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
      // The sheet ends a little before what stands beside it, and as far from the words on one side as on the other
      const k = kit.scale, beside = [colR.left - P.left.getBoundingClientRect().right, P.right.getBoundingClientRect().left - colR.right];
      const padX = Math.max(16 * k, Math.min(...beside) - 13 * k);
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
      // Chapters that follow each other down the page lie on one leaf: a strip of it alone is a blot on the sky
      if (P.page.parentElement?.classList.contains('page-run') && !P.page.classList.contains('turned')) { well.classList.add('runs-on'); well.style.top = well.style.height = ''; }

      // Age-coloured vertical flame-wick rail on the outer viewport margin
      const wick = document.createElement('div');
      wick.className = 'luc-wick';
      const railH = innerWidth >= 1920 ? 340 : innerWidth <= 1440 ? 220 : 280;
      wick.style.height = railH + 'px';
      const svg = svgEl('svg', { width: 24, height: railH, viewBox: `0 0 24 ${railH}` });
      const burnt = svgEl('line', { class: 'wk-line burnt', x1: 12, y1: 0, x2: 12, y2: railH }), left = svgEl('line', { class: 'wk-line', x1: 12, y1: 0, x2: 12, y2: railH });
      svg.append(burnt, left);

      const isDay = ctx.light === 'day';
      const colH = Math.max(1, P.col.offsetHeight * z);
      const colTop = colR.top;
      // Your marks are embers on the wick, as warm as they are new. A chapter without marks has a bare one
      const marks = P.col.querySelectorAll('mark.hl[data-a]');
      const seenIds = new Set();
      marks.forEach(m => {
        const aid = (m.dataset.a || '').split(/\s+/)[0];
        if (!aid || seenIds.has(aid)) return;
        seenIds.add(aid);
        const ann = kit.A.get(aid);
        const f = clamp((m.getBoundingClientRect().top - colTop) / colH, 0.02, 0.98);
        const y = Math.round(f * railH);
        svg.append(svgEl('circle', {
          cx: 12,
          cy: y,
          r: 2.4,
          fill: afterglow(ann && ann.date, isDay),
        }));
      });
      // The flame stands at your place, and what you have read of the wick is burnt.
      const here = svgEl('g', { class: 'wk-here' });
      here.append(svgEl('path', { d: 'M12 -19C12.6 -14.4 16.4 -11.6 16.4 -6.2C16.4 -2.6 14.4 0 12 0C9.6 0 7.6 -2.6 7.6 -6.2C7.6 -9.6 10.6 -12.6 12 -19Z' }), svgEl('path', { class: 'wk-core', d: 'M12 -10.5C12.4 -8.2 14 -7 14 -4.4C14 -2.4 13.2 -1 12 -1C10.8 -1 10 -2.4 10 -4.4C10 -6.2 11.4 -7.8 12 -10.5Z' }));
      svg.append(here);
      wick.append(svg);
      el.append(well, wick);   // only now: what is drawn before the marks are measured has the whole book laid out again

      P.onProgress = p => {
        const y = Math.round(clamp(p || 0, 0, 1) * (railH - 14));
        here.style.transform = `translateY(${y}px)`; left.style.transform = `translateY(${y}px) scaleY(${1 - y / railH})`;
      };
      P.onProgress(ctx.progress);
    },
  },

  /* Presentation-only pass: blackbody date temperatures */
  decorate(main, ctx) {
    const notes = ctx.surface === 'human-memory' && main.querySelector('.nts'); if (notes && kit.state.route.arg === 'trash') import('./putout.js').then((m) => notes.isConnected && kit.state.theme === 'lucubration' && m.putOut(main));
    const isDay = ctx.light === 'day';
    // The lit window stands below the last line. While a page is so long that it scrolls, words pass there: then it is dark.
    const sheet = ctx.surface === 'morning' && main.querySelector('.mn-sheet');
    if (sheet) { const watch = new ResizeObserver(() => document.querySelector('.luc-town')?.classList.toggle('dark', sheet.scrollHeight > sheet.clientHeight + 1)); const all = () => { for (const el of [sheet, ...sheet.children]) watch.observe(el); }; new MutationObserver(all).observe(sheet, { childList: true }); all(); }
    if (ctx.surface === 'sources') import('./shadows.js').then((m) => m.shadows(main.querySelector('.page.sources')), (e) => console.error('shadows', e));
    const folder = ctx.surface === 'human-memory' && main.querySelector('.nts'); if (folder && kit.state.route.arg?.startsWith('f/')) import('./house.js').then((m) => folder.isConnected && kit.state.theme === 'lucubration' && m.house(main));
    if (ctx.surface === 'reader') {
      main.querySelectorAll('.note[data-a]').forEach(el => {
        const ann = kit.A.get(el.dataset.a);
        const nd = el.querySelector('.nd');
        if (ann && ann.date && nd && !el.classList.contains('k-objection')) {
          nd.style.color = afterglowInk(ann.date, isDay);
        }
      });
    }
    if (ctx.surface === 'human-memory' && main.querySelector('.nts.days > .nt-side')) import('./water.js').then((m) => kit.state.theme === 'lucubration' && m.water(main), () => {});
    const daybook = ctx.surface === 'human-memory' && main.querySelector('.nts.days'); if (daybook && /^(h-|$)/.test(kit.state.route.arg || '')) import('./moon.js').then((m) => daybook.isConnected && kit.state.theme === 'lucubration' && m.moons(main));
  },
});
