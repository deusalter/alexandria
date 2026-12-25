/* Glossa — theme manifest and slots. Ported from design/directions/07-gloss.
   Pure Swiss-Talmudic typography: a central text surrounded by commentary rings. */
import * as kit from '../../js/theme-kit.js';

/** How many lines words take in a width. */
function rowsOf(text, wide, measure) {
  let n = 1, line = '';
  for (const word of text.split(' ')) { const more = line ? line + ' ' + word : word; if (line && measure(more) > wide) { n++; line = word; } else line = more; if (measure(line) > wide) n += Math.floor(measure(line) / wide); }
  return n;
}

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
    discovery: 'Conjectures',
    graph: 'Plain',
  },
  swatch: { ground: '#F5F1E6', leaf: '#F5F1E6', ink: '#1B1A17', accent: '#B8321A', chips: ['#F5F1E6', '#1B1A17', '#B8321A'] },
  graph: 'pixelfield',
  outlines: true,
  reading: 'A person is a serif and a machine never is. The book is justified Newsreader; your hand is vermilion Alegreya italic on the right; agents stand unboxed on the left in lapis IBM Plex Sans (÷ Claude Code), malachite IBM Plex Mono (§ Codex), and ochre Bricolage Grotesque (‖ Antigravity). Solid hairlines are records; dotted hairlines are inferences; type weight reflects confidence.',

  slots: {
    nothing: kit.later(() => import('./nothing.js').then((m) => m.nothing)),
    strand: kit.later(() => import('./strand.js').then((m) => m.strand)),
    // The catalogue: a page of titles, set as large as the page allows, ruled as far along as you have read.
    shelf(el, ctx) {
      const { h } = kit;
      if (ctx.plate) { const [w] = ctx.all; el.append(h('div', { class: 'gl-alone', role: 'option', 'data-picture': true }, h('span', { class: 'gl-ti' }, w.short || w.title))); return; } // on the morning page, as wide as its column
      kit.grid(el, ctx, {
        spine: { font: 'italic 400 "Newsreader"' },
        least: 260, most: 1184, middle: false, across: 48, down: 2, tall: () => 70, grow: 2.4, good: (w, h) => Math.min(w / 6.4, h - 37), // as large as its titles
        title: (w, h) => ({ wide: w - 4, high: Math.max(30.4, (h - 38) / 1.16), sizes: [168, 148, 130, 114, 98, 84, 76, 68, 60, 54, 48, 43, 39, 35, 31, 28, 25, 22, 20, 18, 16, 14], leading: 1.08, lines: 1 }),
        draw(w, b, look) {
          const { size, name: nameOf } = look;
          // Every title of a page ends on one line, that of the largest, and every author stands on another: above them is room for the title with most lines.
          if (!look.line) {
            look.line = size({ id: '', title: 'I', short: 'I' }); look.high = look.line * 1.25; // the shortest name there is has the largest size
            for (const x of ctx.all) { if (look.measure(x.short || x.title || '', look.line) <= b.w) continue; const px = size(x), n = rowsOf(nameOf(x), b.w, s => look.measure(s, px)); if (n > 1) look.high = Math.max(look.high, n * px * 1.08 + (look.line - px) * .25); }
          }
          const mine = w.id.startsWith('ms-'), name = nameOf(w), far = Math.max(0, Math.min(1, w.progress || 0));
          return [h('span', { class: 'gl-ti', 'data-picture': true, style: { fontSize: look.line + 'px', height: look.high + 'px' } }, h('span', { style: { fontSize: size(w) + 'px' } }, name)),
            h('span', { class: 'gl-au' }, h('span', {}, mine ? '' : w.author || ''), !mine && yearShort(w) ? h('i', {}, yearShort(w)) : null), h('i', { class: 'gl-far', style: { width: far * 100 + '%' } })];
        },
      });
      const update = el._update; el._update = next => { ctx = next; update(next); };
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
    // Confidence-as-weight across Discoveries, and Reader glosses
    main.querySelectorAll('.dl').forEach(row => {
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
        const target = confEl.closest('.thesis')?.querySelector('p');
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
