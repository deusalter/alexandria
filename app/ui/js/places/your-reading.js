// Your reading — The Fore-Edge.
// Closed books seen from their page edges: thickness as real pages, each sitting inked in the
// light of its hour and slanted by pace, reread pages darkened, skipped pages white, marks and
// notes sticking out as paper slips, days in a row stitched together as a binding thread.
// Nothing from this page is put in the corpus.
import { A, api, openBook, openChapter } from '../archive.js';
import { on } from '../bus.js';
import { h, quoted, shape, twin } from '../dom.js';
import { hand } from '../hand.js';
import { nothing, toast } from '../pieces.js';
import { go, hrefFor } from '../router.js';
import { state } from '../state.js';
import { store } from '../store.js';
import { readingDays } from '../../reading/days.js';
import { buildForeEdge } from '../../reading/fore-edge-data.js';
import { drawCloseUp, drawTable } from '../../reading/fore-edge-draw.js';
import { wordsAt } from '../../studio/count.js';
import { textOf } from '../../reader/set.js';

const shortDate = key => new Date(key + 'T12:00').toLocaleDateString('en-GB', { day: 'numeric', month: 'long' });
const compactDate = key => new Date(key + 'T12:00').toLocaleDateString('en-GB', { day: 'numeric', month: 'short' });
const weekdayDate = key => new Date(key + 'T12:00').toLocaleDateString('en-GB', { weekday: 'long', day: 'numeric', month: 'long' });
const hourText = iso => new Date(iso).toLocaleTimeString('en-US', { hour: 'numeric', minute: '2-digit' }).toLowerCase();

function duration(seconds, long = false) {
  const m = Math.round(seconds / 60);
  if (m === 0 && seconds) return 'under a minute';
  if (m < 60) return long ? `${m} ${m === 1 ? 'minute' : 'minutes'}` : `${m}\u00a0min`;
  const hrs = Math.floor(m / 60), rem = m % 60;
  if (long) return `${hrs} ${hrs === 1 ? 'hour' : 'hours'}${rem ? ` ${rem} ${rem === 1 ? 'minute' : 'minutes'}` : ''}`;
  return `${hrs}\u00a0h${rem ? ` ${rem}\u00a0min` : ''}`;
}

function pageCount(n) {
  const r = Math.max(0, Math.round(n));
  return `${r.toLocaleString()} ${r === 1 ? 'page' : 'pages'}`;
}

function dateSpan(first, last) {
  if (!first) return '';
  if (first === last) return compactDate(first);
  if (first.slice(0, 7) === last.slice(0, 7)) {
    return `${+first.slice(8, 10)}–${compactDate(last)}`;
  }
  return `${compactDate(first)} – ${compactDate(last)}`;
}

async function reachedText(row, el) {
  if (!row || !A.get(row.book)) return;
  if (!A.get(row.chapter)) await openBook(row.book).catch(() => {});
  const chapter = A.get(row.chapter);
  if (!chapter || chapter.workId !== row.book) return;
  const chTitle = chapter.title || chapter.short || chapter.label || '';
  if (!el.isConnected) return;
  el.textContent = chTitle;
  if (!row.words || row.from === row.to) return;
  let a = Math.floor(row.from / 250) + 1, b = Math.ceil(row.to / 250);
  if (row.printed) {
    if (!A.isTextLoaded(row.chapter)) await openChapter(row.chapter).catch(() => {});
    let offset = 0;
    a = b = null;
    for (const block of A.get(row.chapter)?.blocks || []) {
      if (['image', 'pdf-page', 'table'].includes(block.kind)) continue;
      const starts = wordsAt(textOf(block)), breaks = block.pageBreaks || [];
      const at = n => breaks.findLast(x => x.offset <= starts[n].at) || block;
      const label = x => x.pageLabel || x.page;
      if (row.from >= offset && row.from < offset + starts.length) a = label(at(row.from - offset));
      if (row.to > offset && row.to <= offset + starts.length) { b = label(at(row.to - offset - 1)); break; }
      offset += starts.length;
    }
  }
  if (!el.isConnected) return;
  if (a && b) el.textContent = [chTitle, a === b ? 'page ' + a : 'pages ' + a + ' to ' + b].filter(Boolean).join(', ');
}

const wordBtn = (label, fn, on = null, cls = '') => h('button', {
  type: 'button',
  class: 'word' + (cls ? ' ' + cls : ''),
  'aria-pressed': on == null ? null : String(on),
  onclick: fn,
}, label);

export function mount(main, _route, ctx) {
  const page = h('div', { class: 'page even scroller yr-page' });
  main.append(page);

  const isDark = () => {
    const raw = getComputedStyle(page).getPropertyValue('--ground');
    const rgb = hand.hex2rgb(raw);
    return hand.ratio(rgb, [255, 255, 255]) > hand.ratio(rgb, [0, 0, 0]);
  };

  let sessions = [];
  let data = null;
  let model = null;
  let year = null;
  let selectedBookId = null;
  let correctingBand = null; // { band, book, anchor }
  let hoveredBand = null;    // { band, book }
  let hoveredSlip = null;    // { slip, book }
  let showRules = false;
  let busy = false;
  let trash = null;
  let lastActionLabel = '';
  let booksInfoCache = new Map();
  let ro = null;

  function collectAnnotationsByWork() {
    const map = new Map();
    for (const a of A.annotations || []) {
      if (a.waits) continue;
      if (!map.has(a.workId)) map.set(a.workId, []);
      map.get(a.workId).push(a);
    }
    return map;
  }

  async function gatherBooksInfo(bookIds) {
    const annsByWork = collectAnnotationsByWork();
    const infoMap = new Map();
    const toLoad = [];
    for (const id of bookIds) {
      const w = A.get(id);
      if (!w) continue;
      const existing = booksInfoCache.get(id);
      if (existing?.texts?.length) {
        infoMap.set(id, { ...existing, annotations: annsByWork.get(id) || [] });
      } else {
        infoMap.set(id, {
          id: w.id, title: w.title, short: w.short, author: w.author,
          pages: w.pages, spineColor: w.spineColor, progress: w.progress, status: w.status,
          toc: w.toc, texts: [], annotations: annsByWork.get(id) || [],
        });
        toLoad.push(w);
      }
    }
    // Load exact chapter word counts in bounded parallel batches so 60 books stay fast.
    const batchSize = 10;
    for (let i = 0; i < toLoad.length; i += batchSize) {
      await Promise.all(toLoad.slice(i, i + batchSize).map(async w => {
        try {
          const list = await openBook(w.id);
          const texts = (w.anchorTexts?.length ? w.anchorTexts.map(tid => A.get(tid)).filter(Boolean) : list) || [];
          const rec = {
            id: w.id, title: w.title, short: w.short, author: w.author,
            pages: w.pages, spineColor: w.spineColor, progress: w.progress, status: w.status,
            toc: w.toc, texts, annotations: annsByWork.get(w.id) || [],
          };
          booksInfoCache.set(w.id, rec);
          infoMap.set(w.id, rec);
        } catch {
          // Keep toc fallback already in infoMap.
        }
      }));
    }
    return infoMap;
  }

  async function mutate(op, body, doneLabel) {
    if (busy) return;
    busy = true;
    try {
      const result = await api('POST', '/api/reading/sessions/' + op, body);
      trash = result.trash || null;
      lastActionLabel = trash ? doneLabel : '';
      correctingBand = null;
      if (result.incomplete) {
        toast('Some readings could not be changed. Step back to restore the others.', 10000);
      } else if (trash) {
        toast(doneLabel, 7000, { label: 'Step back', run: () => mutate('restore', { trash }, '') });
      } else {
        toast('Reading restored.');
      }
      if (!page.isConnected) return;
      await loadAndRender();
    } catch (e) {
      toast(e.message);
    } finally {
      busy = false;
    }
  }

  function describeBook(book) {
    const parts = [book.title, `${book.pages} pages`, duration(book.seconds)];
    if (book.finished) parts.push('finished');
    else if (book.leftSeconds) parts.push(`about ${duration(book.leftSeconds)} left`);
    return parts.join(' · ');
  }

  function describeBand(band, book) {
    const parts = [book.short, weekdayDate(band.date), hourText(band.row.start), duration(band.seconds)];
    if (band.pages >= 0.5) parts.push(pageCount(band.pages));
    if (band.wpm) parts.push(`${band.wpm} words a minute`);
    return parts.join(' · ');
  }

  function headerLedger(m) {
    const parts = [];
    const viewingCurrent = m.year === m.today.slice(0, 4);
    if (viewingCurrent && m.todaySeconds > 0) {
      parts.push(h('span', { class: 'fe-em' }, duration(m.todaySeconds) + ' today'));
      if (m.todayPages > 0) parts.push(pageCount(m.todayPages));
    } else if (viewingCurrent && m.thisWeek > 0) {
      parts.push(h('span', { class: 'fe-em' }, duration(m.thisWeek) + ' this week'));
    } else {
      parts.push(h('span', { class: 'fe-em' }, `${m.books.length} ${m.books.length === 1 ? 'book' : 'books'}`));
      parts.push(duration(m.yearSeconds));
    }
    if (viewingCurrent && m.run > 1) {
      parts.push(h('span', { class: 'fe-streak-word' }, `${m.run} days in a row`));
    } else if (m.longest > 1 && m.since) {
      const sinceMonth = new Date(m.since + 'T12:00').toLocaleDateString('en-GB', { month: 'long' });
      const sinceYear = m.since.slice(0, 4) === m.year ? '' : ' ' + m.since.slice(0, 4);
      parts.push(`longest ${m.longest} days · ${sinceMonth}${sinceYear}`);
    }
    const out = h('div', { class: 'fe-ledger' });
    parts.forEach((p, i) => {
      if (i > 0) out.append(h('span', { class: 'fe-sep', 'aria-hidden': 'true' }, '·'));
      out.append(typeof p === 'string' ? h('span', null, p) : p);
    });
    return out;
  }

  function rulesDrawer() {
    const box = h('section', { class: 'fe-rules', 'aria-label': 'Reading rules' });
    const set = patch => {
      const next = { ...data.rules, ...patch };
      store.set('reading.days', next);
      data = readingDays(sessions, next);
      rebuildModel();
      render();
    };
    const row = (label, key, vals, fmt) => box.append(
      h('div', { class: 'fe-rule-row' },
        h('span', { class: 'fe-rule-k' }, label),
        h('div', { class: 'fe-rule-opts' }, vals.map(v => wordBtn(fmt(v), () => set({ [key]: v }), data.rules[key] === v))),
      ),
    );
    row('Day begins at', 'boundary', [0, 2, 4, 6], x => x ? x + ' am' : 'Midnight');
    row('Day counts from', 'minutes', [1, 5, 10, 15, 30], x => x + ' min');
    row('Forgive one missed day a week', 'forgive', [true, false], x => x ? 'Yes' : 'No');
    const rest = data.rules.rest;
    box.append(h('div', { class: 'fe-rule-row' },
      h('span', { class: 'fe-rule-k' }, 'Rest on'),
      h('div', { class: 'fe-rule-opts' }, 'Sun Mon Tue Wed Thu Fri Sat'.split(' ').map((d, i) =>
        wordBtn(d, () => set({ rest: rest.includes(i) ? rest.filter(x => x !== i) : rest.concat(i) }), rest.includes(i)))),
    ));

    // Brief visits (< 1 min) and Remove all live quietly here, never cluttering the fore-edge.
    if (data.brief.length) {
      const briefWrap = h('div', { class: 'fe-rule-row fe-brief-list' },
        h('span', { class: 'fe-rule-k' }, `Under a minute (${data.brief.length})`),
        h('div', { class: 'fe-brief-items' }, data.brief.slice(-12).reverse().map(r => {
          const bTitle = A.get(r.book)?.short || A.get(r.book)?.title || 'A book no longer here';
          const when = compactDate(r.start.slice(0, 10)) + ' · ' + hourText(r.start);
          return h('div', { class: 'fe-brief-item' },
            h('span', null, `${bTitle} · ${when}`),
            wordBtn('Remove', () => mutate('remove', { id: r.id }, 'Sitting moved to the trash.'), null, 'fe-danger-word'),
          );
        })),
      );
      box.append(briefWrap);
    }

    const clearWrap = h('div', { class: 'fe-rule-row fe-rule-clear' });
    const askClear = () => {
      const cancel = wordBtn('Cancel', () => { clearWrap.replaceChildren(h('span', { class: 'fe-rule-k' }), wordBtn('Remove all reading time', askClear)); });
      clearWrap.replaceChildren(
        h('span', { class: 'fe-rule-k' }, 'Move all reading time to the trash?'),
        h('div', { class: 'fe-rule-opts' }, cancel, wordBtn('Move all', () => mutate('remove', { all: true }, 'All reading moved to the trash.'), null, 'fe-danger-word')),
      );
      cancel.focus();
    };
    clearWrap.append(h('span', { class: 'fe-rule-k' }), wordBtn('Remove all reading time', askClear));
    box.append(clearWrap);
    return box;
  }

  /** Inline correction slip attached directly to a pressed sitting band ("press it, two or three words, done, one Step back"). */
  function correctionSlip(band, book, pos, hostW, hostH, { above = false } = {}) {
    const facts = [
      shortDate(band.date),
      hourText(band.row.start),
      duration(band.seconds),
      band.pages >= 0.5 ? pageCount(band.pages) : null,
    ].filter(Boolean).join(' · ');

    const acts = h('div', { class: 'fe-fix-acts' });
    if (band.trimTo) {
      acts.append(wordBtn(
        `Trim to ${duration(band.trimTo)}`,
        () => mutate('trim', { id: band.id, seconds: band.trimTo }, `Trimmed to ${duration(band.trimTo)}.`),
        null,
        'fe-fix-primary',
      ));
    }
    acts.append(wordBtn(
      'Remove sitting',
      () => mutate('remove', { id: band.id }, 'Sitting moved to the trash.'),
      null,
      'fe-fix-remove',
    ));
    if (book.exists) {
      acts.append(h('a', { class: 'word fe-fix-open', href: '#reader/' + encodeURIComponent(band.chapter) }, 'Open chapter'));
    }

    const slip = h('div', {
      class: 'fe-fix-slip' + (above ? ' is-above' : ''),
      role: 'dialog',
      'aria-label': `Correct sitting · ${facts}`,
    },
      h('div', { class: 'fe-fix-facts' }, facts),
      acts,
    );

    const slipW = 350;
    const slipH = 72;
    if (above) {
      // Float cleanly in the open air above the pressed book so zero neighboring books are obscured.
      const cx = pos.xMid ?? pos.x;
      const leftPx = Math.min(Math.max(10, Math.round(cx - slipW / 2)), Math.max(10, hostW - slipW - 10));
      const topPx = Math.max(4, Math.round((pos.bookTop ?? pos.y) - slipH - 22));
      slip.style.left = leftPx + 'px';
      slip.style.top = topPx + 'px';
      const stemX = Math.max(18, Math.min(slipW - 18, Math.round(cx - leftPx)));
      const stemH = Math.max(14, Math.round(pos.y - (topPx + slipH)));
      slip.style.setProperty('--stem-x', stemX + 'px');
      slip.style.setProperty('--stem-h', stemH + 'px');
    } else {
      // Single-book close-up: sit beside the band in the open air to its right (or above if narrow).
      const roomRight = hostW - pos.x;
      if (roomRight >= 250) {
        slip.style.left = Math.round(pos.x + 18) + 'px';
        slip.style.top = Math.min(Math.max(8, Math.round(pos.y - 32)), Math.max(8, hostH - slipH - 8)) + 'px';
      } else {
        const cx = pos.xMid ?? pos.x;
        const leftPx = Math.min(Math.max(8, Math.round(cx - slipW / 2)), Math.max(8, hostW - slipW - 8));
        slip.style.left = leftPx + 'px';
        slip.style.top = Math.max(6, Math.round((pos.bookTop ?? pos.y) - slipH - 14)) + 'px';
      }
    }
    return slip;
  }

  /** Plain-words colophon beside a book's fore-edge. Each figure stands where it belongs. */
  function buildColophon(book, { isEvening = false } = {}) {
    const wrap = h('div', { class: 'fe-colophon' + (isEvening ? ' is-evening' : '') });

    // 1. Unread upper part: how much is left of this book at this pace.
    const topPart = h('div', { class: 'fe-col-unread' });
    if (book.finished) {
      topPart.append(
        h('span', { class: 'fe-left-em' }, 'Finished'),
        h('span', { class: 'fe-quiet' }, `${duration(book.allSeconds)} · ${pageCount(book.pages)}`),
      );
    } else {
      const leftPieces = [];
      if (book.leftSeconds) {
        leftPieces.push(h('span', { class: 'fe-left-em' }, `about ${duration(book.leftSeconds)} left`));
      }
      if (book.remainingPages > 0) {
        leftPieces.push(h('span', { class: 'fe-quiet' }, `${pageCount(book.remainingPages)} to go`));
      }
      topPart.append(...leftPieces);
    }

    // 2. Book identity + inked reading summary.
    const lastSitting = book.sittings.at(-1);
    const openHref = '#reader/' + encodeURIComponent(lastSitting?.chapter || book.id);
    const titleEl = book.exists
      ? h('a', { class: 'fe-book-title', href: openHref }, book.title)
      : h('span', { class: 'fe-book-title' }, book.title);

    const headPart = h('div', { class: 'fe-col-head' },
      titleEl,
      book.author ? h('div', { class: 'fe-book-author' }, book.author) : null,
    );

    // 3. Reading figures in plain words (how long, how many pages, how fast).
    const readLine = h('div', { class: 'fe-col-read' });
    if (isEvening) {
      const isToday = lastSitting?.date === model.today;
      const whenWord = isToday ? (lastSitting.light === 'lamp' || lastSitting.light === 'night' ? 'tonight' : 'today') : '';
      readLine.append(
        h('div', { class: 'fe-evening-lead' },
          h('em', null, duration(book.seconds, true)),
          whenWord ? ` ${whenWord}` : '',
        ),
      );
      const subBits = [];
      if (book.yearPagesRead > 0) subBits.push(pageCount(book.yearPagesRead));
      if (book.pace) subBits.push(`${book.pace.wpm} words a minute`, `${book.pace.pph} pages an hour`);
      if (subBits.length) readLine.append(h('div', { class: 'fe-quiet' }, subBits.join(' · ')));
    } else {
      const summaryBits = [
        duration(book.seconds),
        book.uniquePagesRead > 0 ? `${book.uniquePagesRead} of ${book.pages} pages` : `${book.pages} pages`,
        dateSpan(book.firstDate, book.lastDate),
      ].filter(Boolean);
      readLine.append(h('div', { class: 'fe-book-summary' }, summaryBits.join(' · ')));
      if (book.pace) {
        readLine.append(h('div', { class: 'fe-quiet' }, `${book.pace.wpm} words a minute · ${book.pace.pph} pages an hour`));
      }
    }

    // 4. Dynamic sitting / slip whisper (updates cleanly when pointing at any band or paper slip).
    const sittingSlot = h('div', { class: 'fe-col-sitting', 'aria-live': 'polite' });

    function updateSittingSlot(band, slip) {
      sittingSlot.replaceChildren();
      if (slip) {
        const label = slip.hasNote ? 'Your note' : 'Marked passage';
        const link = h('a', { class: 'fe-slip-link', href: hrefFor(slip.id) || openHref },
          h('span', { class: 'fe-slip-k' }, label + (slip.chapterTitle ? ' · ' + slip.chapterTitle : '')),
          slip.quote ? h('q', { class: 'fe-slip-q' }, quoted(slip.quote, 120)) : null,
          slip.hasNote ? h('span', { class: 'fe-slip-note mk-you' }, slip.note) : null,
        );
        sittingSlot.append(link);
        return;
      }
      const target = band || lastSitting;
      if (!target) return;
      const whereEl = h('div', { class: 'fe-quiet fe-where' });
      const chName = target.chapterTitle || A.get(target.chapter)?.title || '';
      if (chName) {
        if (target.words && target.row.to > target.row.from && !target.printed) {
          const a = Math.floor(target.row.from / 250) + 1, b = Math.ceil(target.row.to / 250);
          whereEl.textContent = [chName, a === b ? 'page ' + a : 'pages ' + a + ' to ' + b].filter(Boolean).join(', ');
        } else {
          whereEl.textContent = chName;
        }
      }
      if (!whereEl.textContent || target.printed) reachedText(target.row, whereEl).catch(() => {});

      const line1 = [
        weekdayDate(target.date),
        hourText(target.row.start),
      ].filter(Boolean).join(' · ');

      const line2Bits = [
        duration(target.seconds),
        target.pages >= 0.5 ? pageCount(target.pages) : null,
        book.usedPace && target.wpm && target.row.paceSeconds >= 60 && target.row.paceWords >= 100 ? `${target.wpm} words a minute` : null,
        target.kind === 'listen' ? 'listening' : target.kind === 'aside' ? 'with notes' : null,
      ].filter(Boolean);

      const dot = h('i', { class: 'fe-light-dot fe-dot-' + target.light, 'aria-hidden': 'true' });
      sittingSlot.append(
        h('div', { class: 'fe-sit-when' }, dot, line1),
        h('div', { class: 'fe-sit-nums' }, line2Bits.join(' · ')),
        whereEl,
      );
    }

    updateSittingSlot(
      (hoveredBand && hoveredBand.book.id === book.id ? hoveredBand.band : null) ||
      (correctingBand && correctingBand.book.id === book.id ? correctingBand.band : null) ||
      lastSitting,
      hoveredSlip && hoveredSlip.book.id === book.id ? hoveredSlip.slip : null,
    );

    wrap.append(topPart, headPart, readLine, sittingSlot);
    return { el: wrap, updateSittingSlot };
  }

  function rebuildModel() {
    if (!data?.rows.length) { model = null; return; }
    const years = [...new Set([...data.days.keys()].map(k => k.slice(0, 4)))];
    if (!years.includes(year)) year = years.at(-1);
    model = buildForeEdge(data, year, booksInfoCache);
    if (!model.books.some(b => b.id === selectedBookId)) {
      selectedBookId = model.books.at(-1)?.id || null;
    }
  }

  function render() {
    const focusBefore = page.contains(document.activeElement) ? document.activeElement : null;
    ro?.disconnect();
    ro = null;

    if (!data || !data.rows.length || !model || !model.books.length) {
      const ways = [h('a', { class: 'word', href: '#library' }, 'Choose a book')];
      if (trash) ways.push(wordBtn('Step back', () => mutate('restore', { trash }, '')));
      if (data?.brief?.length) ways.push(wordBtn(showRules ? 'Done' : 'Short visits', () => { showRules = !showRules; render(); }));
      if (showRules && data?.brief?.length) {
        page.replaceChildren(
          h('header', { class: 'fe-head' }, h('h1', null, 'Your reading'), wordBtn('Done', () => { showRules = false; render(); })),
          rulesDrawer(),
        );
      } else {
        page.replaceChildren(nothing('Your reading', ...ways));
      }
      return;
    }

    const dark = isDark();
    const theme = state.theme || 'proof';
    const years = [...new Set([...data.days.keys()].map(k => k.slice(0, 4)))];
    const yearIdx = years.indexOf(year);
    const toYear = idx => {
      year = years[idx];
      selectedBookId = null;
      correctingBand = null;
      hoveredBand = null;
      hoveredSlip = null;
      rebuildModel();
      render();
    };

    // Header: place title on the left, live reading/streak ledger & quiet controls on the right.
    const controls = h('div', { class: 'fe-controls' });
    if (years.length > 1) {
      if (yearIdx > 0) controls.append(wordBtn('‹ ' + years[yearIdx - 1], () => toYear(yearIdx - 1)));
      controls.append(h('span', { class: 'fe-year-now' }, year));
      if (yearIdx + 1 < years.length) controls.append(wordBtn(years[yearIdx + 1] + ' ›', () => toYear(yearIdx + 1)));
    }
    if (trash) {
      controls.append(wordBtn('Step back', () => mutate('restore', { trash }, ''), null, 'fe-step-back'));
    }
    controls.append(wordBtn(showRules ? 'Done' : 'Rules', () => { showRules = !showRules; render(); }, showRules));

    const header = h('header', { class: 'fe-head' },
      h('div', { class: 'fe-head-left' }, h('h1', null, 'Your reading'), headerLedger(model)),
      controls,
    );

    const selectedBook = model.books.find(b => b.id === selectedBookId) || model.books.at(-1);
    const stage = h('div', { class: 'fe-stage fe-mode-' + model.mode });

    const bodyNodes = [header];
    if (showRules) bodyNodes.push(rulesDrawer());
    bodyNodes.push(stage);
    page.replaceChildren(...bodyNodes);

    const mountStage = () => {
      if (!stage.isConnected) return;
      stage.replaceChildren();
      const rect = stage.getBoundingClientRect();
      const stageW = Math.max(320, Math.round(rect.width || page.clientWidth - 96));
      const stageH = Math.max(360, Math.round(rect.height || window.innerHeight - 180));

      if (model.mode === 'evening') {
        // ONE EVENING: monumental single fore-edge on left, aligned plain-words colophon on right.
        const col = buildColophon(selectedBook, { isEvening: true });
        const artHost = h('div', { class: 'fe-closeup-host' });
        const svg = shape('svg', { class: 'fe-svg', role: 'group', 'aria-label': describeBook(selectedBook) });
        artHost.append(svg);
        stage.append(artHost, col.el);

        const drawOne = () => {
          const aw = Math.max(260, Math.round(artHost.clientWidth || stageW * 0.48));
          const ah = Math.max(320, Math.min(580, Math.round(stageH * 0.88)));
          const onPressBand = (band, book, pt) => {
            if (correctingBand?.band.id === band.id) correctingBand = null;
            else correctingBand = { band, book, anchor: pt };
            col.updateSittingSlot(band, null);
            drawOne();
          };
          drawCloseUp(svg, selectedBook, model.threads, {
            width: aw, height: ah, maxPages: selectedBook.pages, dark, theme, tall: true,
            activeBandId: correctingBand?.band.id || null,
            hoveredBandId: hoveredBand?.band.id || null,
            describeBand,
            onHoverBand(band) {
              hoveredBand = band ? { band, book: selectedBook } : null;
              col.updateSittingSlot(band || correctingBand?.band || null, null);
            },
            onPressBand,
            onHoverSlip(slip) {
              hoveredSlip = slip ? { slip, book: selectedBook } : null;
              col.updateSittingSlot(null, slip);
            },
            onPressSlip(slip) { go(hrefFor(slip.id) || '#reader/' + encodeURIComponent(slip.textId)); },
          });
          artHost.querySelector('.fe-fix-slip')?.remove();
          if (correctingBand && correctingBand.book.id === selectedBook.id) {
            const slipEl = correctionSlip(correctingBand.band, selectedBook, correctingBand.anchor, aw, ah);
            artHost.append(slipEl);
          }
        };
        drawOne();
        return;
      }

      if (model.mode === 'week') {
        // A WEEK: books standing side by side on the left table, active book's colophon on the right.
        const col = buildColophon(selectedBook);
        const tableHost = h('div', { class: 'fe-week-host' });
        const svg = shape('svg', { class: 'fe-svg', role: 'group', 'aria-label': 'Books read this week' });
        tableHost.append(svg);
        stage.append(tableHost, col.el);

        const drawWeek = () => {
          const tw = Math.max(320, Math.round(tableHost.clientWidth || stageW * 0.60));
          const th = Math.max(320, Math.min(540, Math.round(stageH * 0.86)));
          const onSelectBook = (book, focus) => {
            selectedBookId = book.id;
            correctingBand = null;
            render();
            if (focus) page.querySelector(`.fe-book[data-book="${book.id}"] .fe-book-hit`)?.focus();
          };
          const onPressBand = (band, book, pt) => {
            if (selectedBookId !== book.id) selectedBookId = book.id;
            if (correctingBand?.band.id === band.id) correctingBand = null;
            else correctingBand = { band, book, anchor: pt };
            render();
          };
          drawTable(svg, model, {
            width: tw, height: th, dark, theme,
            selectedBookId: selectedBook.id,
            activeBandId: correctingBand?.band.id || null,
            hoveredBandId: hoveredBand?.band.id || null,
            describeBook,
            describeBand,
            onSelectBook,
            onHoverBook(book) {
              if (!book || book.id === selectedBook.id) return;
              // Quietly preview hovered book without losing selected book.
            },
            onHoverBand(band, book) {
              hoveredBand = band ? { band, book } : null;
              if (book && book.id === selectedBook.id) col.updateSittingSlot(band || correctingBand?.band || null, null);
            },
            onPressBand,
            onHoverSlip(slip, book) {
              hoveredSlip = slip ? { slip, book } : null;
              if (book && book.id === selectedBook.id) col.updateSittingSlot(null, slip);
            },
            onPressSlip(slip) { go(hrefFor(slip.id) || '#reader/' + encodeURIComponent(slip.textId)); },
          });
          tableHost.querySelector('.fe-fix-slip')?.remove();
          if (correctingBand) {
            const slipEl = correctionSlip(correctingBand.band, correctingBand.book, correctingBand.anchor, tw, th, { above: true });
            tableHost.append(slipEl);
          }
        };
        drawWeek();
        return;
      }

      // YEAR (60 BOOKS) & 3-MONTH GAP: panoramic tabletop landscape above + close-up bench below.
      const vistaHost = h('div', { class: 'fe-vista-host' });
      const vistaScroll = h('div', { class: 'fe-vista-scroll' });
      const vistaSvg = shape('svg', { class: 'fe-svg fe-vista-svg', role: 'group', 'aria-label': `Books read in ${model.year}` });
      const hoverTip = h('div', { class: 'fe-hover-tip', hidden: true });
      vistaScroll.append(vistaSvg, hoverTip);
      vistaHost.append(vistaScroll);

      const bench = h('div', { class: 'fe-bench' });
      const closeHost = h('div', { class: 'fe-closeup-host' });
      const closeSvg = shape('svg', { class: 'fe-svg', role: 'group', 'aria-label': describeBook(selectedBook) });
      closeHost.append(closeSvg);
      const col = buildColophon(selectedBook);
      bench.append(closeHost, col.el);
      stage.append(vistaHost, bench);

      const vw = Math.max(480, Math.round(vistaScroll.clientWidth || stageW));
      const vh = Math.max(210, Math.min(340, Math.round(stageH * 0.50)));

      const selectBook = (book, focus = false) => {
        if (selectedBookId === book.id) return;
        selectedBookId = book.id;
        correctingBand = null;
        hoveredBand = null;
        hoveredSlip = null;
        render();
        if (focus) page.querySelector(`.fe-vista-svg .fe-book[data-book="${book.id}"] .fe-book-hit`)?.focus();
      };

      const drawnTable = drawTable(vistaSvg, model, {
        width: vw, height: vh, dark, theme,
        selectedBookId: selectedBook.id,
        describeBook,
        onSelectBook: selectBook,
        onHoverBook(book, geom) {
          vistaSvg.querySelector('.fe-hover-stem')?.remove();
          if (!book || !geom) { hoverTip.hidden = true; return; }
          const bits = [book.short, duration(book.seconds), book.finished ? 'finished' : `${book.uniquePagesRead} of ${book.pages} pages`];
          hoverTip.textContent = bits.join(' · ');
          hoverTip.hidden = false;
          const tipW = hoverTip.offsetWidth || 200;
          const cx = geom.x + geom.w / 2;
          const left = Math.max(8, Math.min(drawnTable.svgW - tipW - 8, cx - tipW / 2));
          hoverTip.style.left = Math.round(left) + 'px';
          hoverTip.style.top = '0px';
          // Delicate vertical hairline dropping cleanly from the sky whisper down to the pointed-at book's top board.
          const bookTop = geom.yBase - geom.blockH - geom.boardH;
          if (bookTop > 6) {
            const stem = shape('line', {
              x1: cx.toFixed(1), y1: '2', x2: cx.toFixed(1), y2: (bookTop - 4).toFixed(1),
              stroke: 'var(--accent)', 'stroke-width': '1', 'stroke-dasharray': '2 3', opacity: '.8',
              class: 'fe-hover-stem', 'pointer-events': 'none',
            });
            vistaSvg.append(stem);
          }
        },
      });

      // Keyboard navigation left/right across books in the landscape.
      vistaSvg.addEventListener('keydown', e => {
        const hit = e.target.closest?.('.fe-book-hit');
        if (!hit) return;
        const hits = [...vistaSvg.querySelectorAll('.fe-book-hit')];
        const i = hits.indexOf(hit);
        const to = { ArrowLeft: i - 1, ArrowRight: i + 1, Home: 0, End: hits.length - 1 }[e.key];
        if (to == null) return;
        e.preventDefault(); e.stopPropagation();
        const nextIdx = Math.max(0, Math.min(hits.length - 1, to));
        const nextBook = model.books[nextIdx];
        if (nextBook) selectBook(nextBook, true);
      });

      // Close-up fore-edge of the selected book on the bench below.
      const drawBench = () => {
        const cw = Math.max(220, Math.round(closeHost.clientWidth || Math.min(340, stageW * 0.28)));
        const ch = Math.max(210, Math.min(320, Math.round(stageH * 0.42)));
        const onPressBand = (band, book, pt) => {
          if (correctingBand?.band.id === band.id) correctingBand = null;
          else correctingBand = { band, book, anchor: pt };
          col.updateSittingSlot(band, null);
          drawBench();
        };
        drawCloseUp(closeSvg, selectedBook, model.threads, {
          width: cw, height: ch, maxPages: model.maxPages, dark, theme,
          activeBandId: correctingBand?.band.id || null,
          hoveredBandId: hoveredBand?.band.id || null,
          describeBand,
          onHoverBand(band) {
            hoveredBand = band ? { band, book: selectedBook } : null;
            col.updateSittingSlot(band || correctingBand?.band || null, null);
          },
          onPressBand,
          onHoverSlip(slip) {
            hoveredSlip = slip ? { slip, book: selectedBook } : null;
            col.updateSittingSlot(null, slip);
          },
          onPressSlip(slip) { go(hrefFor(slip.id) || '#reader/' + encodeURIComponent(slip.textId)); },
        });
        closeHost.querySelector('.fe-fix-slip')?.remove();
        if (correctingBand && correctingBand.book.id === selectedBook.id) {
          const slipEl = correctionSlip(correctingBand.band, selectedBook, correctingBand.anchor, cw, ch);
          closeHost.append(slipEl);
        }
      };
      drawBench();
    };

    // Draw immediately, and redraw crisply on container resize.
    mountStage();
    let lastW = Math.round(stage.clientWidth), lastH = Math.round(stage.clientHeight);
    ro = new ResizeObserver(() => {
      if (!stage.isConnected) return;
      const w = Math.round(stage.clientWidth), hgt = Math.round(stage.clientHeight);
      if (Math.abs(w - lastW) > 6 || Math.abs(hgt - lastH) > 6) {
        lastW = w; lastH = hgt;
        mountStage();
      }
    });
    ro.observe(stage);

    if (focusBefore) (twin(focusBefore) || page.querySelector('.fe-book-hit[tabindex="0"], .fe-band-hit[tabindex="0"]'))?.focus();
  }

  async function loadAndRender() {
    sessions = (await api('GET', '/api/reading/sessions')).rows;
    data = readingDays(sessions, store.get('reading.days', {}));
    if (!data.rows.length) {
      model = null;
      render();
      return;
    }
    const bookIds = [...data.books.keys()];
    booksInfoCache = await gatherBooksInfo(bookIds);
    if (!page.isConnected) return;
    rebuildModel();
    render();
  }

  function retry() {
    page.replaceChildren();
    return loadAndRender().catch(e => {
      page.append(nothing('Your reading', wordBtn('Try again', retry), trash && wordBtn('Step back', () => mutate('restore', { trash }, ''))));
      toast(e.message);
    });
  }

  const offTheme = on('theme', () => { if (page.isConnected && model) render(); });
  retry();

  // Clicking empty tabletop dismisses an open inline correction slip.
  page.addEventListener('click', e => {
    if (!correctingBand) return;
    if (e.target.closest('.fe-fix-slip, .fe-band-hit')) return;
    correctingBand = null;
    render();
  });

  ctx.onKey(['Escape'], () => {
    if (correctingBand) { correctingBand = null; render(); return; }
    if (showRules) { showRules = false; render(); return; }
    return ctx.back();
  });

  return {
    focus() { (page.querySelector('.fe-book-hit[tabindex="0"], .fe-band-hit[tabindex="0"], button, a'))?.focus(); },
    unmount() { ro?.disconnect(); offTheme?.(); },
  };
}
