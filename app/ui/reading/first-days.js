import { A, openBook } from '../js/archive.js';
import { h, shape } from '../js/dom.js';
import { dressCover } from '../js/library-leaf.js';
import { state } from '../js/state.js';
import { dateOf, pace, sum } from './days.js';
import { draw } from './drawing.js';

// The edge runs from the first word in the book to the last. Keep gaps between
// passages. If a chapter has changed or gone, don't guess where it was.
export function bands(texts, rows) {
  const chapters = new Map();
  let length = 0;
  for (const t of texts) {
    if (!Number.isFinite(t?.words) || t.words < 0) return [];
    chapters.set(t.id, { start: length, words: t.words });
    length += t.words;
  }
  const ranges = [];
  for (const row of rows) {
    const c = chapters.get(row.chapter);
    if (!c || !row.words || !(row.from >= 0 && row.to > row.from && row.to <= c.words)) continue;
    ranges.push([(c.start + row.from) / length, (c.start + row.to) / length]);
  }
  return ranges;
}

function markEdge(edge, w, rows, ribbon) {
  openBook(w.id).catch(() => []).then(list => {
    if (!edge.isConnected) return;
    const texts = w.anchorTexts?.length ? w.anchorTexts.map(id => A.get(id)) : list;
    const ranges = bands(texts, rows);
    for (const [a, b] of ranges) edge.append(h('span', { class: 'yr-band',
      style: { top: a * 100 + '%', height: (b - a) * 100 + '%' } }));
    if (ribbon) {
      // Even without a known position the day counts. Tie its mark to
      // the top of the binding and leave the edge uncoloured.
      const end = ranges.at(-1)?.[1];
      const svg = shape('svg', { class: 'yr-cord', 'aria-hidden': 'true' });
      (edge.lastChild || edge).append(svg);
      draw(svg, { ...ribbon, ribbon: end > .58 ? 'low' : 'high' });
    }
  });
}

// The latest book leads. Each other book stands at the last day it was read,
// unless it too was read on the selected day.
export function firstDays({ days, selected, selectedBook, choose, run, orbit, leaf, colour,
  describe, title, named, time, hour, reached, editDay, removeSitting, rate }) {
  const books = new Map();
  for (const d of days) for (const { book } of d.rows) {
    books.delete(book);
    books.set(book, d);
  }
  const id = selected.books.has(selectedBook) ? selectedBook : selected.rows.at(-1).book;
  const rows = selected.rows.filter(r => r.book === id), last = rows.at(-1);
  const href = '#reader/' + encodeURIComponent(last.chapter);
  const shelf = h('div', { class: 'yr-shelf' });
  const many = days.length > 1;
  books.delete(id);
  books.set(id, selected);
  for (const [book, recent] of books) {
    const day = selected.books.has(book) ? selected : recent;
    const chosen = book === id, w = A.get(book);
    const face = h('div', { class: 'lib-cover', 'aria-hidden': 'true' });
    const edge = h('div', { class: 'yr-edge', 'aria-hidden': 'true' });
    const main = chosen && !many;
    const volume = h(chosen && w ? 'a' : 'button', {
      class: 'library yr-volume' + (chosen ? ' yr-chosen' : '') + (main ? ' yr-mark' : ''),
      'aria-label': main ? describe(day) : title(book), tabindex: main ? 0 : null,
      ...(chosen && w ? { href } : { type: 'button', disabled: chosen, onclick: () => choose(day, book) }),
    }, face, edge);
    volume.style.setProperty('--cloth', colour(book));
    shelf.append(volume);
    if (!w) { face.append(h('div', null, title(book))); continue; }
    dressCover(face, w);
    const active = { ...day, main: book };
    markEdge(edge, w, day.rows.filter(r => r.book === book), chosen && {
      days: [active], active, orbit, leaf, colour, night: state.light === 'night',
    });
  }
  // With many books the shelf scrolls. Start with the selected cover in view.
  requestAnimationFrame(() => { if (shelf.isConnected) shelf.scrollLeft = shelf.scrollWidth; });
  const minutes = Math.round(sum(rows, 'seconds') / 60);
  const duration = minutes ? minutes + (minutes === 1 ? ' minute' : ' minutes') : 'Under a minute';
  const sentence = h('div', { class: 'yr-sentence' }, h('span', null, duration), 'with ',
    A.get(id) ? h('a', { href }, title(id)) : 'a book no longer here');
  const details = h('div', { class: 'yr-sittings' },
    h('div', { class: 'yr-when' }, rows.length === 1 ? named(dateOf(new Date(last.start))) + ' · ' + hour(last.start) : named(selected.date)));
  for (const row of rows) {
    const where = h('div', { class: 'yr-quiet' });
    reached(row, where).catch(() => {});
    const kind = row.kind === 'listen' ? 'Listening' : row.kind === 'aside' ? 'With notes' : '';
    const date = dateOf(new Date(row.start));
    const start = date === selected.date ? hour(row.start) : named(date) + ' · ' + hour(row.start);
    const when = rows.length > 1 ? [start, time(row.seconds)] : [];
    if (kind) when.push(kind);
    if (when.length) details.append(h('div', null, when.join(' · ')));
    details.append(where);
    const remove = removeSitting(row);
    if (remove) details.append(remove);
  }
  const stats = h('div', { class: 'yr-stats' }, rate(pace(rows)));
  if (run > 1) stats.append(h('div', null, h('em', null, run), ' days in a row'));
  const info = h('div', { class: 'yr-detail' }, sentence, details, stats, editDay(selected));
  const art = h('div', { class: 'yr-openings' }, shelf);
  if (many) {
    const strip = h('div', { class: 'yr-art yr-dates', role: 'group', 'aria-label': 'Reading days' });
    days.forEach((day, i) => {
      const active = day === selected;
      const date = new Date(day.date + 'T12:00').toLocaleDateString('en-GB', { day: 'numeric', month: 'short' });
      strip.append(h('button', { class: 'yr-mark', type: 'button', tabindex: active ? 0 : -1, 'data-date': day.date,
        'aria-pressed': String(active), 'aria-label': describe(day), onclick: () => choose(day),
        onkeydown(e) {
          const at = { ArrowLeft: i - 1, ArrowRight: i + 1, ArrowUp: i + 1, ArrowDown: i - 1, Home: 0, End: days.length - 1 }[e.key];
          if (at == null) return;
          e.preventDefault(); e.stopPropagation();
          if (days[at]) choose(days[at]);
        },
      }, date, h('span', null, time(day.seconds))));
    });
    info.append(strip);
  }
  return h('div', { class: 'yr-evening' }, art, info);
}
