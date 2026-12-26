// The days beside your pages are a poem set very small: every day on which you wrote is a verse, in the words it begins with, and as long as what
// you wrote. Every month is a stanza (a year is one, where the months have no names) with its first letter tall before it. Those
// of the days you see are in red, and a leaf stands after today's.
import { colours, sheet } from '../../js/nothing.js';
import * as kit from '../../js/theme-kit.js';

const LEFT = 34, RIGHT = 24; // how far the drawing goes past the column, for the first letters and the leaf

const letters = new Intl.Segmenter(undefined, { granularity: 'grapheme' }), YOU = ['human', 'you', 'owner'];
/** What stands on a page that is open, with what you are writing in it: the paragraph that has the cursor is a field. */
const said = (el) => el.matches('textarea') ? el.value : el.hidden ? '' : el.querySelector('textarea') ? [...el.children].map(said).join('\n\n') : el.matches('.sheet') ? [...el.children].map((x) => x.textContent).join('\n\n') : el.textContent;
/** The words a day begins with, in one line and without the marks of Markdown, and whose they are. */
function wordsOf(ids, list) {
  // A line that stands for several days is as long as the longest of them: it is that one which is read.
  const page = (id) => list.querySelector(`.db-day[data-id="${CSS.escape(id)}"]`), open = (id) => page(id)?.querySelector('.sheet, .db-new'), all = (id) => { const x = kit.A.get(id), o = open(id); return (!x || page(id)?.querySelector('textarea')) && o ? said(o) : [].concat(x?.text || x?.note || x?.quote || []).join('\n\n'); };
  const [id, long] = ids.map((id) => [id, all(id)]).reduce((a, b) => b[1].length > a[1].length ? b : a), x = kit.A.get(id), text = long.slice(0, 900), who = !x ? 'you' : 'quote' in x ? (x.note ? 'you' : 'book') : x.turns ? x.with || 'book' : !x.voice || YOU.includes(x.voice) ? 'you' : x.voice;
  return { who, words: text.normalize('NFC').replace(/^[\s|:-]+$/gm, '').replace(/^(\s*#{1,6}\s.*)$/gm, '$1\n').replace(/^\s*(?:[-+*]|\d+[.)])\s+(?:\[.\]\s)?/gm, '').replace(/!?\[\[(?:[^\]|]*\|)?([^\]]*)\]\]/g, '$1').replace(/!?\[([^\]]*)\]\([^)]*\)/g, '$1').replace(/[#*_`>~|[\]]+/g, '').trim().replace(/\s*\n\s*\n\s*/g, '\u2003').replace(/[^\S\u2003]+/g, ' ') };
}
/** The face and the ink of whoever wrote it: yours, the book's, or an agent's own. */
const hand = (c, who) => who === 'you' ? [c('--f-you'), c('--ground-ink')] : kit.AGENTS.includes(who) ? [c('--f-' + who), c('--p-' + who)] : [c('--f-text'), c('--p-correspondent')];

/** How far apart the verses may stand, so that a few can be read and many still have room. */
function space(edge, u) {
  edge.style.setProperty('--gl-gap', '2px'); const last = edge.querySelector('i:last-of-type'), gaps = edge.children.length - 1; if (!last || !gaps) return 3;
  const each = Math.max(3, Math.min(21 * u, 3 + (edge.clientHeight * .9 - last.offsetTop) / gaps)), pitch = each < 4 ? 3 : Math.floor(each);
  edge.style.setProperty('--gl-gap', pitch - 1 + 'px'); return pitch;
}

const isToday = (ids, list, today) => ids.some((id) => id === 'today' || today && list.querySelector(`.db-day[data-id="${CSS.escape(id)}"]`)?.dataset.date === today);

function draw(el, red, edge, list, u) {
  const pitch = space(edge, u), c = colours(el), size = { w: edge.clientWidth + (LEFT + RIGHT) * u, h: edge.clientHeight }, pens = [[sheet(el, size), c('--ground-ink')], [sheet(red, size), c('--p-you')]], most = Math.min(16 * u, pitch * (pitch < 6 ? 1.12 : .94)), few = Math.max(most, 9 * u), font = (face, px) => `${px < 6 ? 600 : 450} ${px}px ${face}`, today = list.querySelector('.db-day.today')?.dataset.date, pen = pens[0][0];
  for (const [p, ink] of pens) { p.translate(LEFT * u, 0); p.fillStyle = p.strokeStyle = ink; p.lineWidth = Math.max(.8, most * .06); p.fontKerning = 'none'; }
  const heads = sheet(el, size, 'gl-leaf'); heads.translate(LEFT * u, 0); heads.fillStyle = c('--p-you');
  const put = (what) => { for (const [p] of pens) { p.save(); what(p); p.restore(); } };
  const beside = edge.closest('.nts').querySelector('.nt-leaf').getBoundingClientRect().right, wideMost = Math.min(27 * u, edge.getBoundingClientRect().left - beside - 12 * u); let marked = false; // so wide may a first letter be, clear of the rules
  const stanzas = []; let now = null; for (const x of edge.children) if (x.tagName !== 'I') now = null; else { if (!now) stanzas.push(now = []); now.push({ y: x.offsetTop + .5, long: x.offsetWidth, ids: x.dataset.days.split(' ') }); }
  for (const lines of stanzas) {
    const px = lines.length > 1 ? most : few; // one day alone has room under its name
    lines.forEach(({ y, long, ids }, i) => {
      // Only letters that stand alone can be taken from their word.
      const { who, words } = wordsOf(ids, list), signs = [...letters.segment(words)].map((x) => x.segment), [face, ink] = hand(c, who), first = !i && who === 'you' && /^[\p{Script=Latin}\p{Script=Greek}\p{Script=Cyrillic}\d]/u.test(signs[0] || '') ? signs.shift() : '', base = y + px * .24; pen.font = font(face, px); pen.fillStyle = pen.strokeStyle = ink; let n = Math.min(signs.length, Math.floor(long / px * 5)), wide = 0; const width = (k) => pen.measureText(signs.slice(0, k).join('')).width;
      // As many letters as there is room for; they are set a little apart, so that the last one ends the line.
      if (width(n) > long) { let a = 0; while (n - a > 1) { const m = (a + n) >> 1; if (width(m) > long) n = m; else a = m; } n = a; }
      const gap = (x) => x === ' ' || x === '\u2003';
      if (n < signs.length && !gap(signs[n])) { let whole = n; while (whole && !gap(signs[whole])) whole--; if (whole && width(whole) > long * (n - whole < 4 ? .7 : .84)) n = whole; } while (n && gap(signs[n - 1])) n--; // a word that is cut keeps a few letters at least
      const text = signs.slice(0, n).join(''); wide = width(n); const full = n < signs.length || wide > long * .85, slack = full && n > 1 && !/[\p{Script=Arabic}\p{Script=Syriac}\p{Script=Devanagari}]/u.test(text) ? Math.min(long - wide, n * px * .07 + (text.split(' ').length - 1) * px * .3) : 0, gaps = text.split(' ').length - 1, between = gaps ? Math.min(px * .3, slack / gaps) : 0, apart = (slack - between * gaps) / Math.max(1, n - 1), end = wide + slack;
      const lit = pens[1][0]; lit.fillStyle = lit.strokeStyle = who === 'you' ? c('--p-you') : ink; if (who !== 'you') { lit.save(); lit.fillStyle = c('--p-you'); lit.fillRect(-6 * u, y - pitch / 2, 1.6 * u, pitch); lit.restore(); } // the words of others keep their ink, and red stands beside them
      put((p) => { p.font = font(face, px); p.letterSpacing = apart.toFixed(3) + 'px'; p.wordSpacing = between.toFixed(3) + 'px'; p.fillText(text, 0, base); });
      if (long - end > px * .3) put((p) => { p.beginPath(); p.moveTo(end + (n ? px * .3 : 0), y + px * .1); p.lineTo(long, y + px * .1); p.stroke(); }); // few words and a long line: a stroke fills it, as a scribe did
      if (!marked && isToday(ids, list, today)) { marked = true; heads.font = `400 ${Math.max(13 * u, px * 1.1)}px ${c('--f-display')}`; heads.fillText('❧', long + 5 * u, y + 4.5 * u); }
      if (!first) return;
      // The first letter of a stanza stands before it, as tall as two or three of its verses.
      const letter = first.toLocaleUpperCase(), big = (s) => `500 ${100 * s}px ${c('--f-display')}`; pen.font = big(1); const m = pen.measureText(letter), up = m.actualBoundingBoxAscent || 70, tall = lines.length > 1 ? Math.max(12 * u, Math.min(30 * u, lines.at(-1).y - y + px * .6)) : Math.max(12 * u, px * .8), s = Math.min(tall / up, wideMost / m.width);
      heads.font = big(s); heads.fillText(letter, -4 * u - m.width * s, lines.length > 1 ? y - px * .36 + up * s : Math.max(base, y + 4 * u));
    });
  }
}

/** Beside these days, whenever their lines are drawn: at once, and while you write not before you rest. */
export function verses(page) {
  const edge = page?.querySelector('.nt-side > .fe'), list = page?.querySelector('.db'); if (!edge || !list || edge.dataset.verses != null) return; edge.dataset.verses = '';
  const el = kit.h('div', { class: 'gl-verses', 'aria-hidden': 'true' }), red = kit.h('div', { class: 'gl-seen' }); edge.before(el); let was = '', soon = 0, lines = [], half = 2;
  // Which days you see changes as you move: all is there in red too, and only what is beside them is shown.
  const seen = () => { const all = lines.filter(([i]) => i.classList.contains('on')), on = all.map(([, y]) => y), [up, down] = [all[0], all.at(-1)].map((l) => l && l[0].previousElementSibling?.tagName !== 'I' && l[0].nextElementSibling?.tagName !== 'I' ? Math.max(half, 5 * kit.scale) : half); /* a day alone under its name is drawn larger */ red.hidden = !on.length; if (on.length) red.style.clipPath = `inset(${on[0] + .5 - up}px -99px ${edge.clientHeight - on.at(-1) - .5 - down}px -99px)`; el.style.setProperty('--gl-out', on.length ? `polygon(-99px -99px, 999px -99px, 999px ${on[0] + .5 - up}px, -99px ${on[0] + .5 - up}px, -99px ${on.at(-1) + .5 + down}px, 999px ${on.at(-1) + .5 + down}px, 999px 9999px, -99px 9999px)` : 'none'); };
  const key = () => [kit.scale, edge.clientWidth, edge.clientHeight, ...[...edge.children].map((x) => x.dataset.days ? x.dataset.days + x.style.width + wordsOf(x.dataset.days.split(' '), list).words : x.textContent)].join();
  const now = () => {
    if (!edge.isConnected || document.documentElement.dataset.theme !== 'glossa') { watch.disconnect(); sized.disconnect(); moved.disconnect(); el.remove(); delete edge.dataset.verses; return; }
    const is = key(); if (is !== was && edge.clientWidth) { was = is; el.replaceChildren(red); red.replaceChildren(); if (edge.querySelector('i')) draw(el, red, edge, list, kit.scale); el.dataset.today = [...edge.querySelectorAll('i')].flatMap((i, n) => isToday(i.dataset.days.split(' '), list, list.querySelector('.db-day.today')?.dataset.date) ? n : []).slice(0, 1).join(); }
    lines = [...edge.querySelectorAll('i')].map((i) => [i, i.offsetTop]); half = parseFloat(edge.style.getPropertyValue('--gl-gap')) / 2 + .5 || 2; seen();
  };
  const later = (ms) => { clearTimeout(soon); soon = setTimeout(now, ms); };
  const watch = new MutationObserver(() => later(was ? 700 : 0)), moved = new MutationObserver(() => { if (lines[0]?.[0].isConnected) seen(); }), sized = new ResizeObserver(() => later(0));
  const c = colours(el), faces = ['you', 'book', ...kit.AGENTS].map((who) => document.fonts.load('450 12px ' + hand(c, who)[0])); // all are there before the first verse
  Promise.allSettled(faces).then(() => { watch.observe(edge, { childList: true }); moved.observe(edge, { subtree: true, attributeFilter: ['class'] }); sized.observe(edge); });
}
