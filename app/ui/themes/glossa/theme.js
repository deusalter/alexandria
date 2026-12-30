/* Glossa — theme manifest and slots. Ported from design/directions/07-gloss.
   Pure Swiss-Talmudic typography: a central text surrounded by commentary rings. */
import * as kit from '../../js/theme-kit.js';

const NS = 'http://www.w3.org/2000/svg';
const svgEl = (tag, attrs) => {
  const e = document.createElementNS(NS, tag);
  for (const k in attrs) e.setAttribute(k, attrs[k]);
  return e;
};
const hash = s => {
  let h = 2166136261;
  s = String(s || '');
  for (let i = 0; i < s.length; i++) { h ^= s.charCodeAt(i); h = Math.imul(h, 16777619); }
  return (h >>> 0);
};
// Commentary folio bindings: parchment, ink buckram, and Wuxing scholarly cloths (>= 6:1 ink contrast day & night)
const GL_DAY = [
  { bg: '#EAE3D2', ink: '#1B1A17', trim: '#9E2813' }, // warm parchment folio
  { bg: '#22211D', ink: '#F5F1E6', trim: '#D6A644' }, // deep ink buckram
  { bg: '#1D3766', ink: '#F4F1E8', trim: '#D6A644' }, // lapis cloth
  { bg: '#184A36', ink: '#F3F2EA', trim: '#D6A644' }, // malachite cloth
  { bg: '#5E4720', ink: '#F6F2E6', trim: '#E5C67E' }, // ochre buckram
  { bg: '#DCD5C2', ink: '#1B1A17', trim: '#18428A' }, // linen folio
];
const GL_NIGHT = [
  { bg: '#2F2C26', ink: '#EBE5D6', trim: '#E8735A' },
  { bg: '#23221F', ink: '#EAE4D5', trim: '#E3BA58' },
  { bg: '#1A2D50', ink: '#EAEFF8', trim: '#8FB4F5' },
  { bg: '#163D2E', ink: '#E7F2EC', trim: '#6FD0A6' },
  { bg: '#45351A', ink: '#F2EBD8', trim: '#E3BA58' },
  { bg: '#37332C', ink: '#ECE6D7', trim: '#E8735A' },
];
const GL_MS = { day: { bg: '#8C2513', ink: '#FAF4EC', trim: '#F5D69E' }, night: { bg: '#6F1E10', ink: '#F8EFE6', trim: '#F08B73' } };
const glBind = (w, night) => (String(w.id || '').startsWith('ms-') ? GL_MS[night ? 'night' : 'day'] : (night ? GL_NIGHT : GL_DAY)[hash(w.kind || w.id) % GL_DAY.length]);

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
    // The folio shelf: bound commentary volumes with nested hairline frames and a vermilion progress rule.
    shelf(el, ctx) {
      const { h } = kit, far = w => Math.max(0, Math.min(1, w.progress || 0));
      kit.stand(el, ctx, {
        spine: { font: '400 "Newsreader"' }, cover: { font: 'italic 400 "Newsreader"' }, air: 60,
        dress(book, w, b, { night }) {
          if (kit.unknown(w)) return;
          const pal = glBind(w, night);
          book.style.setProperty('--gl-bg', pal.bg);
          book.style.setProperty('--gl-ink', pal.ink);
          book.style.setProperty('--gl-trim', pal.trim);
          if (!w.offered) { book.style.backgroundColor = pal.bg; book.style.color = pal.ink; }
          const own = b.face && kit.hasPicture(w);
          if (!own) {
            book.prepend(h('i', { class: 'gl-band-top', 'aria-hidden': 'true' }), h('i', { class: 'gl-band-bot', 'aria-hidden': 'true' }));
            if (b.face) book.prepend(h('i', { class: 'gl-rings', 'aria-hidden': 'true' }));
          }
          book.append(h('i', { class: 'gl-far', 'aria-hidden': 'true', style: { width: Math.round(far(w) * 100) + '%' } }));
          if (/reading/i.test(w.status || '')) book.append(h('i', { class: 'gl-ribbon', 'aria-hidden': 'true' }));
        },
        row: (at, { floor }) => { if (!ctx.plate && !ctx.alone) at.append(h('i', { class: 'gl-shelf-rule', style: { top: floor + 'px' } })); },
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
