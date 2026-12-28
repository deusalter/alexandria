// Your reading — The Fore-Edge.
// Closed books lying flat on the reading table: thickness true to real pages, straight horizontal
// sitting bands in the light of their hour, reread pages darkened, skipped pages pale, marks and
// notes sticking out as paper slips, silk bookmark ribbon at your current page, and books of the
// year stacked in monthly piles.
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
import { drawFlatCloseUp, drawWeekStack, drawYearPiles } from '../../reading/fore-edge-draw.js';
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
  if (first.slice(0, 7) === last.slice(0, 7)) return `${+first.slice(8, 10)}–${compactDate(last)}`;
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
  let busy = false;
  let trash = null;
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
          pages: w.pages, heightMm: w.heightMm, spineColor: w.spineColor,
          progress: w.progress, status: w.status, toc: w.toc,
          texts: [], annotations: annsByWork.get(id) || [],
        });
        toLoad.push(w);
      }
    }
    const batchSize = 10;
    for (let i = 0; i < toLoad.length; i += batchSize) {
      await Promise.all(toLoad.slice(i, i + batchSize).map(async w => {
        try {
          const list = await openBook(w.id);
          const texts = (w.anchorTexts?.length ? w.anchorTexts.map(tid => A.get(tid)).filter(Boolean) : list) || [];
          const rec = {
            id: w.id, title: w.title, short: w.short, author: w.author,
            pages: w.pages, heightMm: w.heightMm, spineColor: w.spineColor,
            progress: w.progress, status: w.status, toc: w.toc,
            texts, annotations: annsByWork.get(w.id) || [],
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

  /** Inline correction slip anchored directly beside a pressed sitting band (2-3 words, done, one Step back). */
  function correctionSlip(band, book, pos, hostW, hostH, { preferRight = false } = {}) {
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
      class: 'fe-fix-slip',
      role: 'dialog',
      'aria-label': `Correct sitting · ${facts}`,
    },
      h('div', { class: 'fe-fix-facts' }, facts),
      acts,
    );

    const slipW = 356, slipH = 74;
    if (preferRight) {
      // In a vertical stack, extend cleanly to the right of the pressed band so zero neighboring books are obscured.
      const rightX = Math.round((pos.x ?? hostW * 0.7) + 34);
      const topSide = Math.min(Math.max(8, Math.round(pos.y - slipH / 2)), Math.max(8, hostH - slipH - 8));
      slip.classList.add('is-right');
      slip.style.left = rightX + 'px';
      slip.style.top = topSide + 'px';
      const stemY = Math.max(12, Math.min(slipH - 12, Math.round(pos.y - topSide)));
      slip.style.setProperty('--stem-y', stemY + 'px');
      return slip;
    }

    const cx = pos.xMid ?? pos.x;
    const leftPx = Math.min(Math.max(12, Math.round(cx - slipW / 2)), Math.max(12, hostW - slipW - 12));
    const topAbove = Math.round((pos.bookTop ?? pos.y) - slipH - 18);
    if (topAbove >= 4) {
      slip.classList.add('is-above');
      slip.style.left = leftPx + 'px';
      slip.style.top = topAbove + 'px';
      const stemX = Math.max(18, Math.min(slipW - 18, Math.round(cx - leftPx)));
      const stemH = Math.max(14, Math.round(pos.y - (topAbove + slipH)));
      slip.style.setProperty('--stem-x', stemX + 'px');
      slip.style.setProperty('--stem-h', stemH + 'px');
    } else {
      const rightX = Math.min(Math.max(12, Math.round((pos.x ?? cx) + 18)), Math.max(12, hostW - slipW - 8));
      const topSide = Math.min(Math.max(8, Math.round(pos.y - slipH / 2)), Math.max(8, hostH - slipH - 8));
      slip.style.left = rightX + 'px';
      slip.style.top = topSide + 'px';
    }
    return slip;
  }

  /**
   * Plain-words colophon beside the book:
   *   - Title + author + remaining time & pages grouped together
   *   - Reading summary & pace stated ONCE (never repeated)
   *   - Pointed-at sitting or protruding note/mark slip below
   */
  function buildColophon(book, { isEvening = false } = {}) {
    const wrap = h('div', { class: 'fe-colophon' + (isEvening ? ' is-evening' : '') });
    const lastSitting = book.sittings.at(-1);
    const openHref = '#reader/' + encodeURIComponent(lastSitting?.chapter || book.id);

    // 1. Title, author, and remaining time grouped together as one thought.
    const titleEl = book.exists
      ? h('a', { class: 'fe-book-title', href: openHref }, book.title)
      : h('span', { class: 'fe-book-title' }, book.title);

    const remainingLine = h('div', { class: 'fe-col-remaining' });
    if (book.finished) {
      remainingLine.append(
        h('span', { class: 'fe-left-em' }, 'Finished'),
        h('span', { class: 'fe-quiet' }, `${duration(book.allSeconds)} · ${pageCount(book.pages)}`),
      );
    } else {
      if (book.leftSeconds) remainingLine.append(h('span', { class: 'fe-left-em' }, `about ${duration(book.leftSeconds)} left`));
      if (book.remainingPages > 0) remainingLine.append(h('span', { class: 'fe-quiet' }, `${pageCount(book.remainingPages)} to go`));
    }

    const headGroup = h('div', { class: 'fe-col-head' },
      titleEl,
      book.author ? h('div', { class: 'fe-book-author' }, book.author) : null,
      remainingLine.childElementCount ? remainingLine : null,
    );

    // 2. Reading time, pages & pace — pace stated ONCE.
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

    // 3. Pointed-at sitting or protruding note/mark slip (never repeats words a minute).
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

      const line1 = [weekdayDate(target.date), hourText(target.row.start)].join(' · ');
      const line2Bits = [
        duration(target.seconds),
        target.pages >= 0.5 ? pageCount(target.pages) : null,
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

    wrap.append(headGroup, readLine, sittingSlot);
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
      page.replaceChildren(nothing('Your reading', ...ways));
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

    // Quiet header: title + live reading/streak ledger; year switcher only if >1 year; Step back after a correction.
    const controls = h('div', { class: 'fe-controls' });
    if (years.length > 1) {
      if (yearIdx > 0) controls.append(wordBtn('‹ ' + years[yearIdx - 1], () => toYear(yearIdx - 1)));
      controls.append(h('span', { class: 'fe-year-now' }, year));
      if (yearIdx + 1 < years.length) controls.append(wordBtn(years[yearIdx + 1] + ' ›', () => toYear(yearIdx + 1)));
    }
    if (trash) {
      controls.append(wordBtn('Step back', () => mutate('restore', { trash }, ''), null, 'fe-step-back'));
    }

    const header = h('header', { class: 'fe-head' },
      h('div', { class: 'fe-head-left' }, h('h1', null, 'Your reading'), headerLedger(model)),
      controls.childElementCount ? controls : null,
    );

    const selectedBook = model.books.find(b => b.id === selectedBookId) || model.books.at(-1);
    const stage = h('div', { class: 'fe-stage fe-mode-' + model.mode });
    page.replaceChildren(header, stage);

    const mountStage = () => {
      if (!stage.isConnected) return;
      stage.replaceChildren();
      const rect = stage.getBoundingClientRect();
      const stageW = Math.max(360, Math.round(rect.width || page.clientWidth - 96));
      const stageH = Math.max(380, Math.round(rect.height || window.innerHeight - 160));

      if (model.mode === 'evening') {
        const artHost = h('div', { class: 'fe-canvas-host fe-evening-host' });
        const col = buildColophon(selectedBook, { isEvening: true });
        stage.append(artHost, col.el);

        const drawOne = () => {
          const aw = Math.max(360, Math.round(artHost.clientWidth || stageW * 0.56));
          const ah = Math.max(280, Math.min(480, Math.round(stageH * 0.68)));
          const onPressBand = (band, book, pt) => {
            if (correctingBand?.band.id === band.id) correctingBand = null;
            else correctingBand = { band, book, anchor: pt };
            col.updateSittingSlot(band, null);
            drawOne();
          };
          drawFlatCloseUp(artHost, selectedBook, {
            width: aw, height: ah, maxPages: selectedBook.pages, dark, theme, compact: false,
            activeBandId: correctingBand?.band.id || null,
            hoveredBandId: hoveredBand?.band.id || null,
            describeBook, describeBand,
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
          if (correctingBand && correctingBand.book.id === selectedBook.id) {
            artHost.append(correctionSlip(correctingBand.band, selectedBook, correctingBand.anchor, aw, ah));
          }
        };
        drawOne();
        return;
      }

      if (model.mode === 'week') {
        const stackHost = h('div', { class: 'fe-canvas-host fe-week-host' });
        const col = buildColophon(selectedBook);
        stage.append(stackHost, col.el);

        const drawStack = () => {
          const sw = Math.max(460, Math.round(stackHost.clientWidth || stageW * 0.55));
          const sh = Math.max(420, Math.min(720, Math.round(stageH * 0.92)));
          const onSelectBook = (book, focus) => {
            selectedBookId = book.id;
            correctingBand = null;
            render();
            if (focus) page.querySelector(`.fe-stack-label[aria-pressed="true"]`)?.focus();
          };
          const onPressBand = (band, book, pt) => {
            if (selectedBookId !== book.id) selectedBookId = book.id;
            if (correctingBand?.band.id === band.id) correctingBand = null;
            else correctingBand = { band, book, anchor: pt };
            render();
          };
          drawWeekStack(stackHost, model.books, {
            width: sw, height: sh, dark, theme,
            selectedBookId: selectedBook.id,
            activeBandId: correctingBand?.band.id || null,
            hoveredBandId: hoveredBand?.band.id || null,
            describeBook, describeBand,
            onSelectBook,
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
          if (correctingBand) {
            stackHost.append(correctionSlip(correctingBand.band, correctingBand.book, correctingBand.anchor, sw, sh));
          }
        };
        drawStack();
        return;
      }

      // YEAR (60 BOOKS IN MONTHLY PILES) & 3-MONTH GAP: full-width table piles above + wide close-up bench below.
      const vistaHost = h('div', { class: 'fe-vista-host' });
      const vistaScroll = h('div', { class: 'fe-vista-scroll' });
      const pilesStage = h('div', { class: 'fe-canvas-host fe-piles-host' });
      const hoverTip = h('div', { class: 'fe-hover-tip', hidden: true });
      vistaScroll.append(pilesStage, hoverTip);
      vistaHost.append(vistaScroll);

      const bench = h('div', { class: 'fe-bench' });
      const closeHost = h('div', { class: 'fe-canvas-host fe-closeup-host' });
      const col = buildColophon(selectedBook);
      bench.append(closeHost, col.el);
      stage.append(vistaHost, bench);

      const vw = Math.max(600, Math.round(vistaScroll.clientWidth || stageW));
      const vh = Math.max(300, Math.min(540, Math.round(stageH * 0.62)));

      const selectBook = (book, focus = false) => {
        if (selectedBookId === book.id) return;
        selectedBookId = book.id;
        correctingBand = null;
        hoveredBand = null;
        hoveredSlip = null;
        render();
        if (focus) page.querySelector(`.fe-piles-host .fe-book[data-book="${book.id}"] .fe-book-hit`)?.focus();
      };

      const drawnPiles = drawYearPiles(pilesStage, model, {
        width: vw, height: vh, dark, theme,
        selectedBookId: selectedBook.id,
        describeBook,
        onSelectBook: selectBook,
        onHoverBook(book, geom) {
          pilesStage.querySelector('.fe-hover-stem')?.remove();
          if (!book || !geom) { hoverTip.hidden = true; return; }
          const bits = [book.short, duration(book.seconds), book.finished ? 'finished' : `${book.uniquePagesRead} of ${book.pages} pages`];
          hoverTip.textContent = bits.join(' · ');
          hoverTip.hidden = false;
          const tipW = hoverTip.offsetWidth || 200;
          const cx = geom.x + geom.w / 2;
          const left = Math.max(8, Math.min(drawnPiles.svgW - tipW - 8, cx - tipW / 2));
          hoverTip.style.left = Math.round(left) + 'px';
          hoverTip.style.top = '0px';
          const overlay = pilesStage.querySelector('svg');
          if (overlay && geom.yTop > 8) {
            overlay.append(shape('line', {
              x1: cx.toFixed(1), y1: '2', x2: cx.toFixed(1), y2: (geom.yTop - 3).toFixed(1),
              stroke: 'var(--accent)', 'stroke-width': '1', 'stroke-dasharray': '2 3', opacity: '.85',
              class: 'fe-hover-stem', 'pointer-events': 'none',
            }));
          }
        },
      });

      const drawBench = () => {
        const cw = Math.max(340, Math.round(closeHost.clientWidth || Math.min(700, stageW * 0.44)));
        const ch = Math.max(190, Math.min(280, Math.round(stageH * 0.34)));
        const onPressBand = (band, book, pt) => {
          if (correctingBand?.band.id === band.id) correctingBand = null;
          else correctingBand = { band, book, anchor: pt };
          col.updateSittingSlot(band, null);
          drawBench();
        };
        drawFlatCloseUp(closeHost, selectedBook, {
          width: cw, height: ch, maxPages: model.maxPages, dark, theme, compact: true,
          activeBandId: correctingBand?.band.id || null,
          hoveredBandId: hoveredBand?.band.id || null,
          describeBook, describeBand,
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
        if (correctingBand && correctingBand.book.id === selectedBook.id) {
          closeHost.append(correctionSlip(correctingBand.band, selectedBook, correctingBand.anchor, cw, ch));
        }
      };
      drawBench();
    };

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

    if (focusBefore) (twin(focusBefore) || page.querySelector('.fe-book-hit[tabindex="0"], .fe-band-hit[tabindex="0"], .fe-stack-label[tabindex="0"]'))?.focus();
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

  page.addEventListener('click', e => {
    if (!correctingBand) return;
    if (e.target.closest('.fe-fix-slip, .fe-band-hit')) return;
    correctingBand = null;
    render();
  });

  ctx.onKey(['Escape'], () => {
    if (correctingBand) { correctingBand = null; render(); return; }
    return ctx.back();
  });

  return {
    focus() { (page.querySelector('.fe-book-hit[tabindex="0"], .fe-band-hit[tabindex="0"], .fe-stack-label[tabindex="0"], button, a'))?.focus(); },
    unmount() { ro?.disconnect(); offTheme?.(); },
  };
}
