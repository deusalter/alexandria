// The days beside your pages are a poem set very small: every day on which you wrote is a verse, in its own words, and as long as what
// you wrote. Every month is a stanza (a year is one, where the months have no names) with its first letter tall before it. Those
// of the days you see are in red, and a leaf stands after today's.
import { colours, sheet } from '../../js/nothing.js';
import * as kit from '../../js/theme-kit.js';

const LEFT = 34, RIGHT = 24; // how far the drawing goes past the column, for the first letters and the leaf

/** What you wrote on a day, as it begins, in one line and without the marks of Markdown. */
function wordsOf(ids, list) {
  let all = '';
  for (const id of ids) {
    const x = kit.A.get(id), row = list.querySelector(`.db-day[data-id="${CSS.escape(id)}"]`), text = x ? [].concat(x.text || x.note || x.quote || []).join('\n') : [...(row?.querySelectorAll('textarea') || [])].map((f) => f.value).join('\n') || row?.querySelector('.db-text')?.textContent || '';
    all += '\n' + text.slice(0, 600); if (all.length > 600) break;
  }
  return all.normalize('NFC').replace(/^\s*(?:[-+*]|\d+[.)])\s+(?:\[.\]\s)?/gm, '').replace(/!?\[\[(?:[^\]|]*\|)?([^\]]*)\]\]/g, '$1').replace(/[#*_`>~|[\]]+/g, '').replace(/\s+/g, ' ').trim();
}

/** How far apart the verses may stand, so that a few can be read and many still have room. */
function space(edge, u) {
  edge.style.setProperty('--gl-gap', '2px'); const last = edge.querySelector('i:last-of-type'), gaps = edge.children.length - 1; if (!last || !gaps) return 3;
  const each = Math.max(3, Math.min(21 * u, 3 + (edge.clientHeight * .9 - last.offsetTop) / gaps)), pitch = each < 4 ? 3 : Math.floor(each);
  edge.style.setProperty('--gl-gap', pitch - 1 + 'px'); return pitch;
}

function draw(el, red, edge, list, u) {
  const pitch = space(edge, u), c = colours(el), face = c('--f-you'), size = { w: edge.clientWidth + (LEFT + RIGHT) * u, h: edge.clientHeight }, pens = [[sheet(el, size), c('--ground-ink')], [sheet(red, size), c('--p-you')]], px = Math.min(16 * u, pitch * (pitch < 6 ? 1.12 : .94)), font = `${pitch < 6 ? 600 : 450} ${px}px ${face}`, pen = pens[0][0];
  for (const [p, ink] of pens) { p.translate(LEFT * u, 0); p.fillStyle = p.strokeStyle = ink; p.lineWidth = Math.max(.8, px * .06); p.fontKerning = 'none'; }
  const heads = sheet(el, size, 'gl-leaf'); heads.translate(LEFT * u, 0); heads.fillStyle = c('--p-you');
  const put = (what) => { for (const [p] of pens) { p.save(); what(p); p.restore(); } };
  const stanzas = []; let now = null; for (const x of edge.children) if (x.tagName !== 'I') now = null; else { if (!now) stanzas.push(now = []); now.push({ y: x.offsetTop + .5, long: x.offsetWidth, ids: x.dataset.days.split(' ') }); }
  for (const lines of stanzas) {
    lines.forEach(({ y, long, ids }, i) => {
      // Only letters that stand alone can be taken from their word.
      const signs = [...wordsOf(ids, list)], first = !i && /[\p{Script=Latin}\p{Script=Greek}\p{Script=Cyrillic}\d]/u.test(signs[0] || '') ? signs.shift() : '', base = y + px * .24; pen.font = font; let n = Math.min(signs.length, Math.floor(long / px * 5)), wide = 0; const width = (k) => pen.measureText(signs.slice(0, k).join('')).width;
      // As many letters as there is room for; they are set a little apart, so that the last one ends the line.
      if (width(n) > long) { let a = 0; while (n - a > 1) { const m = (a + n) >> 1; if (width(m) > long) n = m; else a = m; } n = a; }
      if (n < signs.length && signs[n] !== ' ') { const whole = signs.lastIndexOf(' ', n); if (whole > 0 && width(whole) > long * .84) n = whole; } while (n && signs[n - 1] === ' ') n--;
      const text = signs.slice(0, n).join(''); wide = width(n); const full = n < signs.length || wide > long * .85, slack = full && n > 1 && !/[\p{Script=Arabic}\p{Script=Syriac}\p{Script=Devanagari}]/u.test(text) ? long - wide : 0, gaps = text.split(' ').length - 1, between = gaps ? Math.min(px * .3, slack / gaps) : 0, apart = (slack - between * gaps) / Math.max(1, n - 1), end = wide + slack;
      put((p) => { p.font = font; p.letterSpacing = apart.toFixed(3) + 'px'; p.wordSpacing = between.toFixed(3) + 'px'; p.fillText(text, 0, base); });
      if (long - end > px * .3) put((p) => { p.beginPath(); p.moveTo(end + (n ? px * .3 : 0), y + px * .1); p.lineTo(long, y + px * .1); p.stroke(); }); // few words and a long line: a stroke fills it, as a scribe did
      if (ids.includes('today')) { heads.font = `400 ${Math.max(13 * u, px * 1.1)}px ${c('--f-display')}`; heads.fillText('❧', long + 5 * u, y + 4.5 * u); }
      if (!first) return;
      // The first letter of a stanza stands before it, as tall as two or three of its verses.
      const letter = first.toLocaleUpperCase(), big = (s) => `500 ${100 * s}px ${c('--f-display')}`; pen.font = big(1); const m = pen.measureText(letter), up = m.actualBoundingBoxAscent || 70, tall = lines.length > 1 ? Math.max(12 * u, Math.min(30 * u, lines.at(-1).y - y + px * .6)) : Math.max(12 * u, px * .8), s = Math.min(tall / up, 27 * u / m.width);
      heads.font = big(s); heads.fillText(letter, -4 * u - m.width * s, lines.length > 1 ? y - px * .36 + up * s : Math.max(base, y + 4 * u));
    });
  }
}

/** Beside these days, whenever their lines are drawn: at once, and while you write not before you rest. */
export function verses(page) {
  const edge = page?.querySelector('.nt-side > .fe'), list = page?.querySelector('.db'); if (!edge || !list || edge.dataset.verses != null) return; edge.dataset.verses = '';
  const el = kit.h('div', { class: 'gl-verses', 'aria-hidden': 'true' }), red = kit.h('div', { class: 'gl-seen' }); edge.before(el); let was = '', soon = 0, lines = [], half = 2;
  // Which days you see changes as you move: all is there in red too, and only what is beside them is shown.
  const seen = () => { const on = lines.filter(([i]) => i.classList.contains('on')).map(([, y]) => y); red.hidden = !on.length; if (on.length) red.style.clipPath = `inset(${on[0] + .5 - half}px -99px ${edge.clientHeight - on.at(-1) - .5 - half}px -99px)`; el.style.setProperty('--gl-out', on.length ? `polygon(-99px -99px, 999px -99px, 999px ${on[0] + .5 - half}px, -99px ${on[0] + .5 - half}px, -99px ${on.at(-1) + .5 + half}px, 999px ${on.at(-1) + .5 + half}px, 999px 9999px, -99px 9999px)` : 'none'); };
  const key = () => [kit.scale, edge.clientWidth, edge.clientHeight, ...[...edge.children].map((x) => x.dataset.days ? x.dataset.days + x.style.width + wordsOf(x.dataset.days.split(' '), list) : x.textContent)].join();
  const now = () => {
    if (!edge.isConnected || document.documentElement.dataset.theme !== 'glossa') { watch.disconnect(); sized.disconnect(); moved.disconnect(); el.remove(); delete edge.dataset.verses; return; }
    const is = key(); if (is !== was && edge.clientWidth) { was = is; el.replaceChildren(red); red.replaceChildren(); if (edge.querySelector('i')) draw(el, red, edge, list, kit.scale); el.dataset.today = [...edge.querySelectorAll('i')].flatMap((i, n) => i.dataset.days.split(' ').includes('today') ? n : []).join(); }
    lines = [...edge.querySelectorAll('i')].map((i) => [i, i.offsetTop]); half = parseFloat(edge.style.getPropertyValue('--gl-gap')) / 2 + .5 || 2; seen();
  };
  const later = (ms) => { clearTimeout(soon); soon = setTimeout(now, ms); };
  const watch = new MutationObserver(() => later(was ? 700 : 0)), moved = new MutationObserver(() => { if (lines[0]?.[0].isConnected) seen(); }), sized = new ResizeObserver(() => later(0));
  document.fonts.load('450 12px "Alegreya"').then(() => { watch.observe(edge, { childList: true }); moved.observe(edge, { subtree: true, attributeFilter: ['class'] }); sized.observe(edge); });
}
