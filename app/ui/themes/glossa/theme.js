/* Glossa — theme manifest and slots. Ported from design/directions/07-gloss.
   Pure Swiss-Talmudic typography: a central text surrounded by commentary rings. */
import * as kit from '../../js/theme-kit.js';

const NS = 'http://www.w3.org/2000/svg';
const svgEl = (tag, attrs) => {
  const e = document.createElementNS(NS, tag);
  for (const k in attrs) e.setAttribute(k, attrs[k]);
  return e;
};

// Set cluster heads in compact classical small-caps (matching Glossa's voice) so narrow treemap
// blocks ("Mothers" beside "Theuth's gift") separate cleanly without running together.

const ROMAN_TBL = [
  [100, 'c'], [90, 'xc'], [50, 'l'], [40, 'xl'],
  [10, 'x'], [9, 'ix'], [5, 'v'], [4, 'iv'], [1, 'i'],
];
function toRoman(n) {
  let r = '', v = Math.max(1, n | 0);
  for (const [val, sym] of ROMAN_TBL) {
    while (v >= val) { r += sym; v -= val; }
  }
  return r;
}

function yearShort(w) {
  if (w.yearLabel && w.yearLabel.length <= 9) return w.yearLabel;
  if (typeof w.year === 'number') return w.year < 0 ? (-w.year + ' BC') : String(w.year);
  return '';
}

function confBand(c) {
  if (c < 0.36) return '1';
  if (c < 0.54) return '2';
  if (c < 0.72) return '3';
  if (c < 0.86) return '4';
  return '5';
}

const AGENT_SIGLA = {
  claude: { mark: '÷', short: 'Cl.' },
  codex: { mark: '§', short: 'Cx.' },
  antigravity: { mark: '‖', short: 'Ag.' },
};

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
    'agent-memory': 'Disputation',
    discovery: 'Conjectures',
    graph: 'Plain',
  },
  swatch: { ground: '#F3F0E7', leaf: '#F3F0E7', ink: '#1B1A17', accent: '#B8321A', chips: ['#F3F0E7', '#1B1A17', '#B8321A'] },
  graph: 'pixelfield',
  outlines: true,
  reading: 'A person is a serif and a machine never is. The book is justified Newsreader; your hand is vermilion Alegreya italic on the right; agents stand unboxed on the left in lapis IBM Plex Sans (÷ Claude Code), malachite IBM Plex Mono (§ Codex), and ochre Bricolage Grotesque (‖ Antigravity). Solid hairlines are records; dotted hairlines are inferences; type weight reflects confidence.',

  slots: {
    // The catalogue: a page of titles, set as large as the page allows, ruled as far along as you have read.
    shelf(el, ctx) {
      const { h } = kit;
      kit.grid(el, ctx, {
        spine: { font: 'italic 400 "Newsreader"' },
        least: 260, most: 1184, middle: false, across: 48, down: 2, tall: () => 70, grow: 2.4, good: (w, h) => Math.min(w / 6.4, h - 37), // as large as its titles
        title: (w, h) => ({ wide: w - 4, high: h - 38, sizes: [168, 148, 130, 114, 98, 84, 76, 68, 60, 54, 48, 43, 39, 35, 31, 28, 25, 22, 20, 18, 16, 14], leading: 1.08, lines: 1 }),
        draw(w, b, { size, name: nameOf }) {
          const mine = w.id.startsWith('ms-'), name = nameOf(w), far = Math.max(0, Math.min(1, w.progress || 0));
          return [h('span', { class: 'gl-ti', style: { fontSize: size(w) + 'px' } }, name),
            h('span', { class: 'gl-au' }, mine ? '' : w.author || '', !mine && yearShort(w) ? h('i', {}, yearShort(w)) : null), h('i', { class: 'gl-far', style: { width: far * 100 + '%' } })];
        },
      });
    },

    // Sheet trim / printer's double-hairline corner chase marks (zero grain, zero washes; skip on graph)
    ornament(el, ctx) {
      if (ctx.surface === 'graph') return;
      ['tl', 'tr', 'bl', 'br'].forEach(pos => {
        const m = document.createElement('i');
        m.className = 'gl-chase ' + pos;
        el.append(m);
      });
    },

    // Reading page furniture: nested double Talmudic ring hairlines, quiet concentric rings emblem,
    // optional monumental faint chapter numeral when margin is clear, and hairline progress rule.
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

      // Keep left ring rule close to the agent margin so two-digit paragraph numbers (.pn) stay clear
      const gutterL = Math.max(0, colR.left - leftR.right);
      const xLeftRule = leftR.right + Math.max(5, Math.min(18 * z, gutterL * 0.24)) - pageR.left;
      const xRightRule = (rightR.width ? (colR.right + rightR.left) / 2 : colR.right + 14 * z) - pageR.left;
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

      // Quiet geometric Glossa concentric-rings printer's mark in top-right outer margin when room permits
      if (W >= 1180 && rightR.width >= 180) {
        const ex = Math.min(W - 44, rightR.right - pageR.left - 34 * z);
        const ey = top + 2 * z;
        const ew = 28 * z, eh = 18 * z;
        [0, 3 * z, 6 * z].forEach((ins, idx) => {
          svg.append(svgEl('rect', {
            x: (ex + ins).toFixed(1),
            y: (ey + ins * 0.7).toFixed(1),
            width: Math.max(4, ew - ins * 2).toFixed(1),
            height: Math.max(4, eh - ins * 1.4).toFixed(1),
            fill: idx === 2 ? ruleCol : 'none',
            stroke: idx === 0 ? ruleCol : faintCol,
            'stroke-width': idx === 0 ? 1 : 0.8,
          }));
        });
      }

      el.append(svg);

      // Quiet monumental chapter numeral in left margin ONLY when completely clear of any left gloss
      const chapEl = P.col.querySelector('.chap');
      const chapMatch = chapEl && (chapEl.textContent || '').match(/\b(\d+)\b/);
      if (chapMatch && leftR.width >= 185) {
        const leftKids = [...P.left.children].filter(k => k.offsetHeight > 0);
        const firstTop = leftKids.length
          ? Math.min(...leftKids.map(k => k.getBoundingClientRect().top - pageR.top))
          : bot;
        if (firstTop - top > 175 * z) {
          const num = document.createElement('div');
          num.className = 'gl-chap-num';
          num.setAttribute('aria-hidden', 'true');
          num.textContent = chapMatch[1];
          const sz = Math.round(Math.min(118 * z, (firstTop - top - 52 * z) * 0.72));
          num.style.fontSize = sz + 'px';
          num.style.left = Math.round(leftR.left - pageR.left + 8 * z) + 'px';
          num.style.top = Math.round(top + 14 * z) + 'px';
          el.append(num);
        }
      }

      // Razor-thin hairline progress rule tracking scroll progress
      const bar = document.createElement('div');
      bar.className = 'gl-prog-bar';
      const fill = document.createElement('i');
      fill.className = 'gl-prog-fill';
      bar.append(fill);
      el.append(bar);

      const setProg = p => {
        const v = Math.max(0, Math.min(1, p || 0));
        fill.style.width = (v * 100).toFixed(2) + '%';
      };
      setProg(ctx.progress || P.progress || 0);
      P.onProgress = p => setProg(p);
    },
  },

  // Presentation-only pass: confidence-as-weight + authentic glossed-page apparatus on
  // Your memory (chronicle rule), Agents' memory (critical-sign rail + Bayle apparatus),
  // and Discoveries (canon numerals + Eusebian equivalence gutter).
  decorate(main, ctx) {
    // 1. Confidence-as-weight across Agent Memory, Discoveries, and Reader glosses
    main.querySelectorAll('.am-mi, .dl').forEach(row => {
      const txt = row.textContent || '';
      const m = txt.match(/\b(0\.\d{2}|1\.00)\b/);
      if (m) {
        const t = row.querySelector('.mt, .dt');
        if (t) t.dataset.confBand = confBand(parseFloat(m[1]));
      }
    });
    main.querySelectorAll('.conf').forEach(confEl => {
      const v = parseFloat(confEl.style.getPropertyValue('--c'));
      if (!isNaN(v)) {
        const band = confBand(v);
        const target = confEl.closest('.am-entry')?.querySelector('.am-title') ||
          confEl.closest('.thesis')?.querySelector('p');
        if (target) target.dataset.confBand = band;
      }
    });
    main.querySelectorAll('.gloss .who').forEach(who => {
      const m = (who.textContent || '').match(/\b(0\.\d{2}|1\.00)\b/);
      if (m) {
        const gt = who.parentElement && who.parentElement.querySelector('.gt');
        if (gt) gt.dataset.confBand = confBand(parseFloat(m[1]));
      }
    });

    // 2. Your memory: Chronicle rule, first entry to this year, along the foot (entries mode)
    if (ctx.surface === 'human-memory') {
      const page = main.querySelector('.page.memory.you');
      const isEntries = !!(page && page.querySelector('.mem-index .yr'));
      if (page && isEntries && kit.A.memories && kit.A.memories.length) {
        const curOn = page.querySelector('.mem-index .mi.on');
        const curId = curOn ? curOn.dataset.id : null;
        const mems = kit.A.memories;
        const memYears = mems.map(m => +(m.date || '').slice(0, 4)).filter(Boolean);
        const y1 = Math.max(new Date().getFullYear(), ...memYears), y0 = Math.min(y1 - 1, ...memYears);
        const every = Math.ceil((y1 - y0 + 1) / 16);
        const span = (y1 - y0 + 1);
        const toPct = iso => {
          const p = String(iso || '').split('-');
          const yr = parseInt(p[0], 10) || y0;
          const mo = (parseInt(p[1], 10) || 1) - 1;
          const da = (parseInt(p[2], 10) || 1) - 1;
          const frac = (yr - y0 + (mo + da / 31) / 12) / span;
          return Math.max(0.5, Math.min(99.5, frac * 100));
        };
        const foot = document.createElement('div');
        foot.className = 'gl-chronicle';
        foot.setAttribute('aria-label', 'Chronicle timeline');

        const track = document.createElement('div');
        track.className = 'gl-chr-track';

        mems.forEach(m => {
          const pct = toPct(m.date);
          const hPx = Math.max(6, Math.min(18, Math.round(6 + Math.sqrt(m.words || 100) * 0.45)));
          const isCur = m.id === curId;
          const tick = document.createElement('a');
          tick.href = '#human-memory/' + m.id;
          tick.className = 'gl-chr-tick' + (m.voice === 'correspondent' ? ' is-co' : '') + (isCur ? ' on' : '');
          tick.style.left = pct.toFixed(2) + '%';
          tick.style.height = hPx + 'px';
          tick.title = m.title + ' (' + kit.date(m.date) + ')';
          tick.setAttribute('aria-label', m.title + ' ' + kit.date(m.date));
          track.append(tick);
        });

        const years = document.createElement('div');
        years.className = 'gl-chr-years';
        for (let yr = y0; yr <= y1; yr += every) {
          const sp = document.createElement('span');
          sp.className = 'gl-chr-yr';
          sp.style.left = (((yr - y0) / span) * 100).toFixed(2) + '%';
          sp.textContent = String(yr);
          years.append(sp);
        }

        foot.append(track, years);
        page.append(foot);
      }
    }

    // 3. Agents' memory: Left monumental critical-sign rail + Bayle waterline apparatus grouping
    if (ctx.surface === 'agent-memory') {
      const entry = main.querySelector('.am-entry');
      if (entry) {
        const aid = entry.dataset.agent || 'claude';
        const sig = AGENT_SIGLA[aid] || AGENT_SIGLA.claude;
        const rail = document.createElement('div');
        rail.className = 'gl-am-rail';
        rail.setAttribute('aria-hidden', 'true');
        rail.innerHTML =
          '<span class="gl-am-glyph">' + sig.mark + '</span>' +
          '<span class="gl-am-sig">' + sig.short + '</span>' +
          '<span class="gl-am-rule"></span>';
        entry.prepend(rail);

        const secs = [...entry.querySelectorAll(':scope > .am-sec')];
        if (secs.length) {
          const app = document.createElement('div');
          app.className = 'gl-am-apparatus' + (secs.length >= 2 ? ' two-col' : '');
          entry.insertBefore(app, secs[0]);
          secs.forEach(s => app.append(s));
        }
      }
    }

    // 4. Discoveries: Roman canon numerals + Alexandrian status glyphs + Eusebian equivalence gutter
    if (ctx.surface === 'discovery') {
      const rows = main.querySelectorAll('.disc-list .dl');
      rows.forEach((row, idx) => {
        const num = document.createElement('span');
        num.className = 'gl-can-num';
        const mark = row.classList.contains('st-new') ? '☞'
          : row.classList.contains('st-kept') ? '✓'
          : row.classList.contains('st-contested') ? '†'
          : '·';
        num.innerHTML =
          '<span class="gl-can-rn">' + toRoman(idx + 1) + '</span>' +
          '<span class="gl-can-mk" aria-hidden="true">' + mark + '</span>';
        row.prepend(num);
      });

      const nodes = main.querySelector('.disc .nodes');
      const leftCol = nodes && nodes.querySelector('.nodes-col.left');
      const rightCol = nodes && nodes.querySelector('.nodes-col.right');
      if (nodes && leftCol && rightCol && leftCol.children.length && rightCol.children.length) {
        const disc = main.querySelector('.disc');
        const sign = disc && disc.classList.contains('st-contested') ? '≠' : '=';
        const gutter = document.createElement('div');
        gutter.className = 'gl-syn-gutter' + (sign === '≠' ? ' is-ne' : '');
        gutter.setAttribute('aria-hidden', 'true');
        gutter.innerHTML = '<span class="gl-syn-eq">' + sign + '</span>';
        nodes.insertBefore(gutter, rightCol);
      }
    }
  },
});
