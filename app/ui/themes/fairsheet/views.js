/* Fair Sheet — the contents of a book or a draft as coastal views, the land as it is seen from the sea and drawn under a
   chart. Under every chapter lies its own land, as long as the chapter is beside the longest one: firm as far as you have
   read, pecked beyond, with a beacon at every paragraph you marked. A draft is all your own, and firm. */
import * as kit from '../../js/theme-kit.js';

const NS = 'http://www.w3.org/2000/svg', LONG = 250, HIGH = 10;   // what the longest chapter measures, before it is fitted to its row
const make = (tag, attrs) => { const e = document.createElementNS(NS, tag); for (const k in attrs) e.setAttribute(k, attrs[k]); return e; };
const f = (n) => +n.toFixed(1);

/** The skyline of a chapter: its height every two units along. A longer land is a little higher. */
function skyline(id, long) {
  let n = 2166136261; for (const c of String(id)) n = Math.imul(n ^ c.charCodeAt(0), 16777619);
  const r = () => ((n = Math.imul(n ^ n >>> 15, 2246822507) >>> 0) / 4294967296), hills = [64, 29, 13, 6].map((wave, i) => [6.283 / (wave * (.8 + r() * .5)), r() * 6.28, [.3, .24, .1, .04][i]]);
  const high = Math.min(6.4, 2.4 + Math.sqrt(long) * .3), left = 2 + r() * 7, right = 2 + r() * 7, count = Math.max(2, Math.round(long / 2));
  return Array.from({ length: count + 1 }, (_, i) => { const x = long * i / count, ends = Math.min(1, Math.sqrt(x / left), Math.sqrt((long - x) / right)); return [x, high * ends * (.62 + hills.reduce((s, [k, at, m]) => s + m * Math.sin(k * x + at), 0))]; });
}

/** land: { id, share: how long beside the longest, 0 to 1, read: how much of it you have read, 0 to 1, marks: where, 0 to 1 } */
export function view({ id, share, read, marks }) {
  const long = Math.max(3, share * LONG), line = skyline(id, long), to = long * read, high = (x) => { const i = Math.min(line.length - 2, Math.floor(x / long * (line.length - 1))), [a, p] = line[i], [b, q] = line[i + 1]; return p + (q - p) * (x - a) / (b - a); };
  const path = (pts) => 'M' + pts.map(([x, y]) => f(x) + ' ' + f(HIGH - y)).join('L'), svg = make('svg', { class: 'fs-view', viewBox: `0 0 ${LONG} ${HIGH}`, preserveAspectRatio: 'none', 'aria-hidden': 'true', 'data-share': share.toFixed(4), 'data-read': read.toFixed(4), 'data-marks': marks.length });
  const seen = [...line.filter(([x]) => x < to), [to, high(to)]], beyond = [[to, high(to)], ...line.filter(([x]) => x > to)];
  if (read > 0) svg.append(make('path', { class: 'land', d: path([[0, 0], ...seen, [to, 0]]) + 'Z' }), make('path', { class: 'firm', d: path(seen) + `M0 ${HIGH}H${f(to)}` }));
  if (read < 1) svg.append(make('path', { class: 'pecked', d: path(beyond) + `M${f(to)} ${HIGH}H${f(long)}` }));
  if (marks.length) svg.append(make('path', { class: 'beacon', d: marks.map((m) => `M${f(m * long)} ${f(HIGH - high(m * long))}v-3.4`).join('') }));
  return svg;
}

/** Every chapter of a book: how long it is, how much of it lies before the place you have come to, and where your marks are. */
function chapters(ids, at) {
  const texts = ids.map((id) => kit.A.get(id)); if (texts.some((t) => !t?.chars)) return null;   // not every length is known: then nothing is drawn, rather than something wrong
  const work = kit.A.get(texts[0].workId), all = (work?.anchorTexts || []).map((id) => kit.A.get(id)?.chars || 1), total = all.reduce((a, b) => a + b, 0), most = Math.max(...texts.map((t) => t.chars));
  let far = at * total; const read = new Map((work?.anchorTexts || []).map((id, i) => { const part = Math.max(0, Math.min(1, far / all[i])); far -= all[i]; return [id, part]; }));
  const marks = Map.groupBy(kit.A.annotations.filter((a) => a.workId === work?.id), (a) => a.textId);
  return texts.map((t) => ({ id: t.id, share: t.chars / most, read: read.get(t.id) || 0, marks: [...new Set((marks.get(t.id) || []).map((a) => +/:(\d+)$/.exec(a.target || '')?.[1]))].filter((n) => n > 0 && n <= t.blockCount).map((n) => (n - .5) / t.blockCount) }));
}

/** Where you are in the book, 0 to 1, as the line at the foot of the Reader has it: what the book itself says of it is only brought up to date in the Library. */
const threadOf = (list) => (list.closest('.page') || document).querySelector('.read-thread') || document.querySelector('.read-thread');
const placeAt = (list) => Math.max(0, Math.min(1, Number(threadOf(list)?.style.getPropertyValue('--at')) || 0));

function draw(list) {
  if (kit.state.theme !== 'fairsheet') return;
  const rows = [...list.querySelectorAll('.pp-row.chapter, .pp-row:has(> .pp-t > .pp-rule)')], own = rows.some((r) => r.querySelector('.pp-rule'));
  // A book is drawn from the whole of its contents: among what was found there is no longest chapter.
  const lands = own ? rows.map((r) => ({ id: r.querySelector('.pp-t')?.textContent || r.id, share: parseFloat(r.querySelector('.pp-rule')?.style.getPropertyValue('--long')) / 100 || 0, read: 1, marks: [] }))
    : list.getAttribute('aria-label') === 'Chapters' && rows.length && rows.every((r) => r._place?.textId) ? chapters(rows.map((r) => r._place.textId), placeAt(list)) : null;
  rows.forEach((row, i) => {
    const land = lands?.[i], key = JSON.stringify(land || 0), was = row.querySelector('.fs-view'); if (row._land === key && (was || !land)) return;
    row._land = key; was?.remove(); if (land && land.share) (own ? row.querySelector('.pp-rule') : row).append(view(land));
  });
}

const watched = new WeakSet();
/** Draws the lists of contents within el, now and whenever they change. */
export function watch(el) {
  for (const list of el.querySelectorAll('.page-panel[aria-label=Contents] .pp-list')) {
    if (!watched.has(list)) { watched.add(list); new MutationObserver(() => draw(list)).observe(list, { childList: true, subtree: true, attributes: true, attributeFilter: ['style'] }); const thread = threadOf(list); if (thread) new MutationObserver(() => { if (list.getClientRects().length) draw(list); }).observe(thread, { attributes: true, attributeFilter: ['style'] }); }
    draw(list);
  }
}
