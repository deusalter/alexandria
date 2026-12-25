/* Glossa — theme manifest and slots. Ported from design/directions/07-gloss.
   Pure Swiss-Talmudic typography: a central text surrounded by commentary rings. */
import * as kit from '../../js/theme-kit.js';

const NS = 'http://www.w3.org/2000/svg';
const svgEl = (tag, attrs) => {
  const e = document.createElementNS(NS, tag);
  for (const k in attrs) e.setAttribute(k, attrs[k]);
  return e;
};

function yearShort(w) {
  if (w.yearLabel && w.yearLabel.length <= 9) return w.yearLabel;
  if (typeof w.year === 'number') return w.year < 0 ? (-w.year + ' BC') : String(w.year);
  return '';
}

const morning = () => Promise.all([import('./morning.js'), document.fonts.load('700 100px "Newsreader"', '0123456789')]).then(([m]) => m);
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
  swatch: { ground: '#F3F0E7', leaf: '#F3F0E7', ink: '#1B1A17', accent: '#B8321A', chips: ['#F3F0E7', '#1B1A17', '#B8321A'] },
  graph: 'pixelfield',
  outlines: true,
  reading: 'A person is a serif and a machine never is. The book is justified Newsreader; your hand is vermilion Alegreya italic on the right; agents stand unboxed on the left in lapis IBM Plex Sans (÷ Claude Code), malachite IBM Plex Mono (§ Codex), and ochre Bricolage Grotesque (‖ Antigravity). Solid hairlines are records; dotted hairlines are inferences.',

  slots: {
    nothing: kit.later(() => import('./nothing.js').then((m) => m.nothing)),
    day: kit.later(() => morning().then((m) => m.day)),
    strand: kit.later(() => import('./strand.js').then((m) => m.strand)),
    // The catalogue: a page of titles, set as large as the page allows, ruled as far along as you have read.
    shelf(el, ctx) {
      const { h } = kit;
      if (ctx.plate) { const [w] = ctx.all; el.append(h('div', { class: 'gl-alone', role: 'option', 'data-picture': true }, h('span', { class: 'gl-ti' }, w.short || w.title))); return; } // on the morning page, as wide as its column
      kit.grid(el, ctx, {
        spine: { font: 'italic 400 "Newsreader"' },
        least: 260, most: 1184, middle: false, across: 48, down: 2, tall: () => 70, grow: 2.4, good: (w, h) => Math.min(w / 6.4, h - 37), // as large as its titles
        title: (w, h) => ({ wide: w - 4, high: h - 38, sizes: [168, 148, 130, 114, 98, 84, 76, 68, 60, 54, 48, 43, 39, 35, 31, 28, 25, 22, 20, 18, 16, 14], leading: 1.08, lines: 1 }),
        draw(w, b, { size, name: nameOf }) {
          const mine = w.id.startsWith('ms-'), name = nameOf(w), far = Math.max(0, Math.min(1, w.progress || 0));
          return [h('span', { class: 'gl-ti', 'data-picture': true, style: { fontSize: size(w) + 'px' } }, name),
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

    // Reading page furniture: nested double Talmudic ring hairlines, and a monumental faint chapter numeral when the margin is clear.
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
    },
  },
});
