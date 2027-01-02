/* Selvedge — theme manifest, slots (dyed-silk cloth bindings, warp ornament, shuttle furniture)
   and presentation decorator. Ported from design/directions/09-wildcard. */
import * as kit from '../../js/theme-kit.js';

const NS = 'http://www.w3.org/2000/svg';

const svgEl = (tag, attrs) => {
  const e = document.createElementNS(NS, tag);
  if (attrs) for (const k in attrs) e.setAttribute(k, attrs[k]);
  return e;
};

// Authentic 5-stop natural-dyed silk ramps (ported from 09-wildcard/silk.js)
export const DYES = {
  lapis:   ['#10174d', '#1023a9', '#2d4fe6', '#7d93fd', '#d4e2ff'],
  violet:  ['#2b0c43', '#5f1893', '#9a4dea', '#c395fc', '#efd6ff'],
  ink:     ['#0a0a21', '#1a1940', '#282865', '#7473a7', '#bdcaff'],
  sun:     ['#984114', '#e88800', '#ffbe0a', '#ffdf5a', '#fff5c1'],
  leaf:    ['#002728', '#00664e', '#00a46c', '#70d6a7', '#d6ffce'],
  azur:    ['#00254b', '#0066c2', '#249df3', '#69e2f5', '#e5ffff'],
  scarlet: ['#6c100b', '#d92116', '#fc4d23', '#ff9153', '#ffd59b'],
  rose:    ['#530d34', '#ae064b', '#ea1c62', '#ff6290', '#ffbed0'],
  lime:    ['#474508', '#969e06', '#d1da0a', '#edfa6a', '#f5ffbe'],
};

// Pre-parsed RGB tuples for fast tint interpolation along silk filaments
const DYE_RGB = {};
for (const k in DYES) {
  DYE_RGB[k] = DYES[k].map(hex => {
    const n = parseInt(hex.slice(1), 16);
    return [(n >> 16) & 255, (n >> 8) & 255, n & 255];
  });
}

function tintRgb(col, l) {
  const stops = DYE_RGB[col] || DYE_RGB.lapis;
  const v = Math.max(0, Math.min(l * 4, 3.999));
  const i = v | 0;
  const f = v - i;
  const a = stops[i], b = stops[i + 1];
  return `rgb(${(a[0] + (b[0] - a[0]) * f) | 0},${(a[1] + (b[1] - a[1]) * f) | 0},${(a[2] + (b[2] - a[2]) * f) | 0})`;
}

// Eight dye families: what kind of work each skein is (consistent with 09-wildcard)
const KIND_DYE = {
  novel: 'lapis', drama: 'lapis',
  poetry: 'violet', scripture: 'violet',
  philosophy: 'ink', theology: 'ink',
  essays: 'sun', letters: 'sun', journal: 'sun', criticism: 'sun',
  'natural history': 'leaf', 'history of science': 'leaf',
  travel: 'azur', cartography: 'azur',
  'memory arts': 'scarlet', archive: 'scarlet', reference: 'scarlet', art: 'scarlet',
};
const kindDye = w => (w.mine || String(w.id || '').startsWith('ms-')) ? 'rose' : (KIND_DYE[w.kind] || 'lime');
export const dyeOf = w => (w ? kindDye(w) : 'rose');   // a manuscript is yours

// Natural-dye linen & woven cloth bindings: calm, close in strength (indigo, madder, weld, walnut, undyed; >= 6.5:1 ink contrast day & night)
const CLOTH_DAY = {
  lapis:   { bg: '#263A5C', ink: '#F3EFE6', trim: '#8FA0B8' }, // woad indigo
  violet:  { bg: '#582B36', ink: '#F5EFEA', trim: '#C39AA2' }, // botanical madder-wine
  ink:     { bg: '#2C3449', ink: '#F2EFE7', trim: '#9DA4BC' }, // deep indigo-slate
  sun:     { bg: '#5E532F', ink: '#F5F0E3', trim: '#C4B98F' }, // natural weld-ochre
  leaf:    { bg: '#4B4034', ink: '#F4EFE6', trim: '#BAA892' }, // walnut bark
  azur:    { bg: '#2A4357', ink: '#F2F0E8', trim: '#92ACB8' }, // pale woad
  scarlet: { bg: '#683036', ink: '#F6F0EB', trim: '#CBA2A6' }, // deep madder
  rose:    { bg: '#7E363E', ink: '#FAF2EE', trim: '#D6B47B' }, // madder-linen manuscripts
  lime:    { bg: '#6D6555', ink: '#F7F3E9', trim: '#CFC6B2' }, // undyed raw linen
};
const CLOTH_NIGHT = {
  lapis:   { bg: '#233350', ink: '#EFEBE0', trim: '#8294AC' },
  violet:  { bg: '#4B2530', ink: '#F2EBE5', trim: '#B68E96' },
  ink:     { bg: '#272E42', ink: '#EEEBE2', trim: '#9198B0' },
  sun:     { bg: '#52492A', ink: '#F1ECE0', trim: '#B8AD86' },
  leaf:    { bg: '#42372C', ink: '#EFEAE0', trim: '#AE9C88' },
  azur:    { bg: '#243A4C', ink: '#EEECE3', trim: '#849EA8' },
  scarlet: { bg: '#5B292F', ink: '#F3ECE7', trim: '#BE969A' },
  rose:    { bg: '#72323A', ink: '#F7EEEA', trim: '#CCA870' },
  lime:    { bg: '#5B5448', ink: '#F1EDE3', trim: '#BFB6A2' },
};

const svHash = s => {
  let h = 2166136261 >>> 0;
  s = String(s || '');
  for (let i = 0; i < s.length; i++) { h ^= s.charCodeAt(i); h = Math.imul(h, 16777619); }
  return h >>> 0;
};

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

/** Balanced 2-line split for stitched linen title tapes. */
function twoLineMax(words, px, measure) {
  let best = Infinity;
  for (let k = 1; k < words.length; k++) {
    const m = Math.max(measure(words.slice(0, k).join(' '), px), measure(words.slice(k).join(' '), px));
    if (m < best) best = m;
  }
  return best;
}

/** Fit a stitched undyed linen title tape on roughly a third of standing volumes,
 *  strictly inside the spine and clearly shorter than it; long titles stay directly on the cloth. */
function fitLinenTape(book, w, b, { u, small, measure }) {
  if (svHash('sv-tape:' + w.id) % 3 !== 0) return;
  const spine = book.querySelector('.st-spine');
  const span = spine?.querySelector(':scope > span');
  const text = span?.textContent?.trim();
  if (!spine || !span || !text) return;
  const padY = (small ? 1.6 : 2.8) * u;
  const padX = (small ? 1.2 : 1.9) * u;
  const bdr = 2;
  const sideCloth = (small ? 2.0 : 2.8) * u;
  const maxW = b.w - 2 * sideCloth;
  const maxH = b.label ? b.h * 0.44 : b.h * 0.60;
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
      book.classList.add('sv-taped');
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
        book.classList.add('sv-taped');
        if (sc < 1) spine.style.fontSize = px.toFixed(2) + 'px';
        spine.style.whiteSpace = '';
        span.style.height = plateH + 'px';
        return;
      }
    }
  }
}

/** Woven undyed linen selvedge tape along the shelf floor. */
function drawLoomTape(at, { u, floor, width, small }) {
  const W = Math.max(1, Math.round(width));
  const barH = (small ? 3.8 : 5.2) * u;
  const H = Math.ceil(barH + 2);
  const f = n => +n.toFixed(2);
  const svg = svgEl('svg', {
    class: 'sv-shelf-tape' + (small ? ' is-case' : ''),
    width: W,
    height: H,
    viewBox: `0 0 ${W} ${H}`,
    style: `top:${floor.toFixed(1)}px`,
    'aria-hidden': 'true',
  });
  svg.append(svgEl('rect', { class: 'sv-tp-bg', x: 0, y: 0.5, width: W, height: f(barH) }));
  // Quiet woven weft picks along the selvedge tape
  const step = Math.max(5, Math.round((small ? 8 : 6) * u));
  let weaveD = '';
  for (let x = 2; x < W - 2; x += step) {
    weaveD += `M${f(x)} ${f(barH * 0.28 + 0.5)}h${f(step * 0.45)}`;
  }
  if (weaveD) svg.append(svgEl('path', { class: 'sv-tp-weft', d: weaveD }));
  svg.append(svgEl('line', { class: 'sv-tp-edge', x1: 0, y1: 0.5, x2: W, y2: 0.5 }));
  svg.append(svgEl('line', { class: 'sv-tp-edge', x1: 0, y1: f(barH + 0.5), x2: W, y2: f(barH + 0.5) }));
  at.append(svg);
}

// Among your sources a thread tells how old each one is (ages.js).
let ages = null;
async function aged(list) { const { hang } = await (ages ||= import('./ages.js').catch(() => (ages = null, {}))); if (list.isConnected) hang?.(list, tintRgb); }

// Build SVG catenary confidence curve (slack dashed + kink when low, taut continuous when high)
function buildCatenarySVG(c, agent, isNight) {
  const W = 136;
  const H = 28;
  const svg = svgEl('svg', { viewBox: `0 0 ${W} ${H}`, 'aria-hidden': 'true' });
  const palette = isNight ? {
    claude: ['#194D40', '#38A889', '#69DAB8', '#B8F6E2'],
    codex: ['#22387A', '#6288F0', '#A1BBFF', '#DCE6FF'],
    antigravity: ['#49226B', '#A86BE0', '#DCABFF', '#F2DEFF'],
  } : {
    claude: ['#002728', '#00664E', '#00A46C', '#70D6A7'],
    codex: ['#10174D', '#1023A9', '#2D4FE6', '#7D93FD'],
    antigravity: ['#2B0C43', '#5F1893', '#9A4DEA', '#C395FC'],
  };
  const cols = palette[agent] || palette.claude;
  const pinCol = isNight ? '#D8D6D2' : '#1C2030';
  const kinkCol = isNight ? '#FF85AA' : '#AD174E';
  const goldCol = isNight ? '#F2A429' : '#E88800';

  const clamped = Math.max(0, Math.min(1, Number.isFinite(c) ? c : 0.5));
  const slack = clamped < 0.6;
  const yPin = 9;
  const maxSag = 30;
  const sag = 1.5 + (1 - clamped) * maxSag;
  const dash = slack ? '6 4' : null;
  const x1 = 6, x2 = W - 6, xm = W / 2;

  const layers = [
    [cols[0], 4.5, 0.24, sag + 2],
    [cols[1], 2.4, 0.72, sag],
    [cols[2], 1.4, 0.96, sag - 0.8],
    [goldCol, 0.9, 0.85, sag + 0.4],
  ];

  layers.forEach(([stroke, sw, op, s]) => {
    const attrs = {
      d: `M${x1},${yPin} Q${xm},${yPin + s} ${x2},${yPin}`,
      fill: 'none',
      stroke,
      'stroke-width': String(sw),
      opacity: String(op),
      'stroke-linecap': 'round',
    };
    if (dash) attrs['stroke-dasharray'] = dash;
    svg.append(svgEl('path', attrs));
  });

  // Midpoint settlement mark: raspberry kink on slack inference, subtle marigold tie on taut
  const midY = yPin + sag * 0.5;
  if (slack) {
    const kw = 9, kh = 5;
    svg.append(svgEl('path', {
      d: `M${xm - kw},${midY} L${xm - kw / 2},${midY - kh} L${xm},${midY + kh} L${xm + kw / 2},${midY - kh} L${xm + kw},${midY}`,
      fill: 'none', stroke: kinkCol, 'stroke-width': '1.8',
      'stroke-linecap': 'round', 'stroke-linejoin': 'round',
    }));
  } else if (clamped >= 0.82) {
    const r = 3;
    svg.append(svgEl('path', {
      d: `M${xm - r * 2.2},${midY} C${xm - r},${midY - r * 2} ${xm + r},${midY - r * 2} ${xm + r * 0.4},${midY} S${xm - r},${midY + r * 1.6} ${xm + r * 2.2},${midY}`,
      fill: 'none', stroke: kinkCol, 'stroke-width': '1.6', 'stroke-linecap': 'round',
    }));
  }

  svg.append(
    svgEl('circle', { cx: x1, cy: yPin, r: '2.6', fill: pinCol }),
    svgEl('circle', { cx: x2, cy: yPin, r: '2.6', fill: pinCol })
  );
  return svg;
}


let edges = null;
async function edge(main) {
  const leaf = main.querySelector('.nt-leaf'), arg = kit.state.route?.arg; if (!leaf) return;
  const { band, weave } = await (edges ||= import('./band.js').catch(() => (edges = null, {}))); if (band && leaf.isConnected) for (const light of ['day', 'night']) leaf.style.setProperty('--sv-' + light, band(tintRgb, weave(arg), light === 'night')); // both: the light can change while the sheet stays
}

// The contents of a book or a draft hang beside their cloth (cloth.js), fetched when they are first opened.
let cloths = null, looked = null;
const LISTED = '.page-panel[aria-label=Contents]:not([hidden])';
function contents(main) {
  const open = async () => { const panel = kit.state.theme === 'selvedge' && main.querySelector(LISTED); if (!panel) return; const { hang } = await (cloths ||= import('./cloth.js').catch(() => (cloths = null, {}))); if (panel.isConnected && !panel.hidden) hang?.(panel, tintRgb, kindDye); };
  if (looked !== main) { looked = main; new MutationObserver(open).observe(main, { subtree: true, attributes: true, attributeFilter: ['hidden'] }); }
  open();
}

kit.registerTheme({
  id: 'selvedge',
  name: 'Selvedge',
  short: 'Selvedge',
  origin: '09-wildcard',
  tagline: 'Dyed-silk bindings, stitched threads and tension lines.',
  conditions: ['day', 'night'],
  conditionNames: { day: 'daylight', night: 'loom dusk' },
  epithets: {
    library: 'Shelf',
    reader: 'Cloth',
    studio: 'Drafting cloth',
    'human-memory': 'Selvedge',
    graph: 'Silk room',
  },
  swatch: { ground: '#F3F4F1', leaf: '#F3F4F1', ink: '#1C2030', accent: '#E88800', chips: ['#F3F4F1', '#AD174E', '#E88800'] },
  outlines: true,
  graph: 'cloisonne',
  reading: 'The book is set in Crimson Pro on calm cloth. Your words stand on the right in Vollkorn with a raspberry crossing stitch. Agents speak on the left, each with its own typeface and stitched edge: IBM Plex Sans with a green loop for Claude Code, IBM Plex Mono with a blue step for Codex, and Archivo with a lilac zig-zag for Antigravity. A slack dashed catenary marks weak inference; a taut continuous thread marks strong confidence. On the shelf, books stand in dyed silk cloth bindings coloured by kind: lapis blue for novels and plays, violet for poetry and scripture, indigo ink for philosophy and theology, saffron gold for essays and letters, leaf green for natural history and science, azure for travel, scarlet for reference, and rose crimson for your manuscripts, trimmed with woven bands and a marigold reading ribbon.',
  slots: {
    bar: kit.later(() => import('./bar.js').then((m) => m.bar)),
    nothing: kit.later(() => import('./nothing.js').then((m) => m.nothing(tintRgb))),
    month: kit.later(() => import('./month.js').then((m) => m.month(tintRgb))),
    day: kit.later(() => Promise.all([import('./number.js'), document.fonts.load('100px "Jacquard 24"', '0123456789')]).then(([m]) => m.day(tintRgb))),
    opening: kit.later(() => Promise.all([import('./opening.js'), document.fonts.load('700 40px "Vollkorn"', 'ABCDEFGHIJKLMNOPQRSTUVWXYZ')]).then(([m]) => m.opening)),
    strand: kit.later(() => import('./strand.js').then((m) => m.strand)),
    here: kit.later(() => import('./strand.js').then((m) => m.here)),
    // Calm natural-dye linen bindings (indigo, madder, weld, walnut, undyed), stitched linen tapes on a few,
    // running stitch strictly on manuscripts below lettering, and a woven linen selvedge shelf tape.
    shelf(el, ctx) {
      const { h } = kit, far = w => Math.max(0, Math.min(1, w.progress || 0));
      if (ctx.plate && ctx.all[0]) el.dataset.svDye = kindDye(ctx.all[0]);
      let cacheKey = '', cachedNowId = null;
      const nowId = () => {
        const works = kit.A.works || ctx.all || [];
        const target = kit.readerTarget(null, { openedOnly: true });
        const key = `${works.length}|${works[0]?.id || ''}|${target?.work?.id || ''}`;
        if (key !== cacheKey) { cacheKey = key; cachedNowId = activeReadingId(works, target); }
        return cachedNowId;
      };
      kit.stand(el, ctx, {
        spine: { font: '500 "Crimson Pro"' }, cover: { font: '600 "Crimson Pro"' }, air: 60,
        dress(book, w, b, look) {
          const { u, night, small } = look;
          const dye = kindDye(w);
          const cloth = kit.bookCloth(w, { night, theme: 'selvedge' });
          const pal = cloth || (night ? CLOTH_NIGHT : CLOTH_DAY)[dye] || (night ? CLOTH_NIGHT : CLOTH_DAY).lapis;
          const mine = String(w.id || '').startsWith('ms-');
          book.dataset.svDye = cloth ? cloth.source : dye;
          if (kit.unknown(w)) return;
          book.style.setProperty('--sv-bg', pal.bg);
          book.style.setProperty('--sv-ink', pal.ink);
          book.style.setProperty('--sv-trim', pal.trim);
          if (!w.offered) { book.style.backgroundColor = pal.bg; book.style.color = pal.ink; }
          const own = b.face && kit.hasPicture(w);
          if (!own) {
            book.prepend(h('i', { class: 'sv-head', 'aria-hidden': 'true' }), h('i', { class: 'sv-foot', 'aria-hidden': 'true' }));
            if (b.face) {
              book.prepend(h('i', { class: 'sv-frame', 'aria-hidden': 'true' }));
            } else if (!b.flat && !w.offered) {
              if (mine) {
                // Vertical ochre-linen running stitch ONLY on manuscripts, strictly in free space below lettering.
                // Manuscripts render in Vollkorn (wider than Crimson Pro), so add extra reach margin.
                const sp = book.querySelector('.st-spine');
                const txt = sp?.querySelector(':scope > span')?.textContent?.trim() || '';
                const px = parseFloat(sp?.style.fontSize) || b.px || 14 * u;
                const insetTop = Math.max(13 * u, b.h * 0.046);
                const avail = Math.max(12, b.h - insetTop * 2);
                const fullLen = txt && look.measure ? look.measure(txt, px) * 1.24 : 0;
                const free = kit.spineFreeBand(book, b, look, {
                  gap: (small ? 10 : 14) * u,
                  bottomReserve: (small ? 10 : 14) * u,
                });
                const safeTop = Math.max(free.freeTop, insetTop + Math.min(avail, fullLen) + (small ? 10 : 14) * u);
                const safeH = Math.max(0, free.freeBot - safeTop);
                if (safeH >= (small ? 18 : 26) * u) {
                  book.prepend(h('i', {
                    class: 'sv-run-stitch',
                    'aria-hidden': 'true',
                    style: {
                      top: Math.round(safeTop) + 'px',
                      height: Math.round(safeH) + 'px',
                    },
                  }));
                }
              } else {
                fitLinenTape(book, w, b, look);
              }
            }
          }
          if (far(w) > 0 && !mine) book.append(h('i', { class: 'sv-far', 'aria-hidden': 'true', style: { width: Math.round(far(w) * 100) + '%' } }));
          const n = Math.min(5, Math.ceil((w.annotationCount || 0) / 40));
          if (n && !ctx.plate) book.append(h('span', { class: 'sv-stitches', 'aria-hidden': 'true' }, ...Array.from({ length: n }, () => h('i'))));
          if (!mine && w.id === nowId()) book.append(h('i', { class: 'sv-ribbon', 'aria-hidden': 'true' }));
        },
        row: (at, look) => { if (!ctx.plate && !ctx.alone) drawLoomTape(at, look); },
      });
    },

    ornament(el, ctx) {
      delete el.dataset.svWarp;
      if (ctx.surface === 'graph' || ctx.surface === 'library') return;
      const selvedge = document.createElement('div');
      selvedge.className = 'sv-orn-selvedge';
      el.append(selvedge);

      const arg = String(kit.state.route?.arg || '');
      const studioDash = ctx.surface === 'studio' && (!arg || /^(?:projects|new|folder\/)/i.test(arg) || /\/(?:home|table)$/i.test(arg));
      if (ctx.surface === 'reader' || (ctx.surface === 'studio' && !studioDash)) {
        const warp = document.createElement('div');
        warp.className = 'sv-orn-warp ' + (ctx.surface === 'studio' ? 'warp-studio' : 'warp-reader');
        el.dataset.svWarp = '1';
        el.append(warp);
      }
    },

    // ── Furniture: weft picks opposite each note + sliding marigold shuttle tracking scroll progress
    furniture(el, ctx) {
      const P = ctx.page;
      if (!P || !P.body) return;
      const rail = document.createElement('div');
      rail.className = 'sv-loom-rail';
      const bodyH = Math.max(1, P.body.offsetHeight);

      // Your picks stand on the right selvedge, agents' on the left warp: your words right, agents left.
      const railYou = document.createElement('div');
      railYou.className = 'sv-loom-rail sv-rail-you';
      const addPick = (y, cls) => {
        const pct = Math.max(2, Math.min(96, (y / bodyH) * 100));
        const pick = document.createElement('i');
        pick.className = 'sv-weft-pick ' + cls;
        pick.style.top = pct.toFixed(2) + '%';
        (cls === 'pick-you' ? railYou : rail).append(pick);
      };

      // Weft picks for your notes (right margin or inline)
      if (P.items && P.items.right && P.items.right.length) {
        P.items.right.forEach(it => {
          if (it._shown) addPick(it._y, 'pick-you');
        });
      } else if (P.col) {
        const z = parseFloat(getComputedStyle(P.body).zoom) || 1;
        const bodyTop = P.body.getBoundingClientRect().top / z;
        P.col.querySelectorAll('.inline-notes').forEach(n => {
          addPick(n.getBoundingClientRect().top / z - bodyTop, 'pick-you');
        });
      }

      // Weft picks for agent glosses (left margin)
      if (P.items && P.items.left) {
        P.items.left.forEach(it => {
          if (it._shown) addPick(it._y, 'pick-' + (it.agent || 'claude'));
        });
      }

      // Sliding marigold shuttle wrap tracking reading progress
      const shuttle = svgEl('svg', {
        class: 'sv-shuttle',
        viewBox: '0 0 60 22',
        preserveAspectRatio: 'none',
        'aria-hidden': 'true',
      });
      shuttle.append(
        svgEl('rect', { x: '0', y: '1', width: '60', height: '2', fill: '#1C2030' }),
        svgEl('rect', { x: '0', y: '3', width: '60', height: '3', fill: '#984114' }),
        svgEl('rect', { x: '0', y: '6', width: '60', height: '5', fill: '#E88800' }),
        svgEl('rect', { x: '0', y: '11', width: '60', height: '4', fill: '#FFDF5A' }),
        svgEl('rect', { x: '0', y: '15', width: '60', height: '3', fill: '#984114' }),
        svgEl('rect', { x: '0', y: '18', width: '60', height: '2', fill: '#1C2030' })
      );
      rail.append(shuttle);
      el.append(rail, railYou);

      const placeShuttle = p => {
        const clamped = Math.max(0, Math.min(1, p || 0));
        const travel = Math.max(40, (rail.clientHeight || (window.innerHeight - 52)) - 42);
        shuttle.style.transform = `translateY(${Math.round(clamped * travel)}px)`;
      };
      placeShuttle(P.progress || 0);
      P.onProgress = p => placeShuttle(p);
    },
  },

  // Presentation-only pass over drawn surfaces
  decorate(main, ctx) {
    const isNight = ctx.light === 'night';

    // In Notes the sheet is a cloth, and has the edge of its folder (band.js).
    if (ctx.surface === 'human-memory') edge(main);
    if (ctx.surface === 'human-memory' && main.querySelector('.nts.days > .nt-side')) import('./hanging.js').then((m) => m.hangDays(main, tintRgb, isNight), () => {}); // and the days beside it are another
    if (ctx.surface === 'reader' || ctx.surface === 'studio') contents(main);

    const cited = ctx.surface === 'sources' && main.querySelector('.page.sources > .pp-list'); if (cited) aged(cited);

    // 1. Replace flat confidence bars with multi-filament SVG catenary curves (number stays intact)
    main.querySelectorAll('.conf').forEach(conf => {
      const bar = conf.querySelector('.bar');
      if (!bar || bar.dataset.svCat) return;
      bar.dataset.svCat = '1';
      let c = parseFloat(conf.style.getPropertyValue('--c'));
      if (!Number.isFinite(c)) {
        const m = (conf.textContent || '').match(/(\d+(?:\.\d+)?)/);
        c = m ? parseFloat(m[1]) : 0.5;
      }
      const agentHost = conf.closest('[data-agent]');
      const agent = (agentHost && agentHost.dataset.agent) || 'claude';
      bar.innerHTML = '';
      bar.append(buildCatenarySVG(c, agent, isNight));
    });
  },
});
