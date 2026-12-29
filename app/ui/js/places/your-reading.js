import { pageRange } from '../page-range.js';
// Your reading — Candles on a table. Nothing from this page is put in the corpus.
import { A, api, openBook } from '../archive.js';
import { on } from '../bus.js';
import '../book-pages-browser.js';
import { h } from '../dom.js';
import { nothing, toast } from '../pieces.js';
import { openTarget } from '../router.js';
import { scale } from '../scale.js';
import { state } from '../state.js';
import { store } from '../store.js';
import { readingDays, pace } from '../../reading/days.js';
import { dayPph, bookRemaining, buildCandleTable, formatDuration, realChapterName } from '../../reading/candles-data.js';
import { lastLineChoice, stillReading, through } from '../read.js';
import { flameSvg, renderCandlesCanvas, renderMonthStubs } from '../../reading/candles-art.js';
import { buildBookForeEdge } from '../../reading/flat-book.js';
import { createBookPageModel, formatPage } from './book-pages-count.js';

const titleOf = id => A.get(id)?.short || A.get(id)?.title || 'A book no longer here';
const dateLong = key => new Date(key + 'T12:00:00').toLocaleDateString('en-GB', { day: 'numeric', month: 'long' });
const weekdayOf = key => new Date(key + 'T12:00:00').toLocaleDateString('en-GB', { weekday: 'long' });
const weekdayShort = key => new Date(key + 'T12:00:00').toLocaleDateString('en-GB', { weekday: 'short', day: 'numeric' });
const hourOf = row => new Date(row.start).toLocaleTimeString('en-US', {
  hour: 'numeric', minute: '2-digit', second: row.seconds < 60 ? '2-digit' : undefined,
}).toLowerCase();
const plural = (n, one, many = one + 's') => `${n} ${n === 1 ? one : many}`;
const pageSpan = (a, b) => (a === b ? `p. ${a}` : `p. ${a} to ${b}`);

// Whole-book page numbers matching the Reader (book-pages-count.js).
function countedRows(rows) {
  const models = new Map();
  return rows.map(row => {
    const work = A.get(row.book), words = A.get(row.chapter)?.words;
    if (!work || !words) return { ...row, pages: 0 };
    if (!models.has(work)) models.set(work, createBookPageModel(work));
    const chapter = models.get(work).byId.get(row.chapter);
    return { ...row, pages: chapter ? chapter.pages * row.words / words : 0 };
  });
}

export function eveningSpan(passages) {
  const spans = passages.filter(p => p?.p0 != null && p.p1 != null);
  if (!spans.length) return '';
  return pageSpan(formatPage(Math.min(...spans.map(p => p.p0))), formatPage(Math.max(...spans.map(p => p.p1))));
}

async function resolvePassage(row) {
  const work = A.get(row.book);
  if (!work) return null;
  if (!A.get(row.chapter)) {
    try { await openBook(row.book); } catch { return null; }
  }
  const chapter = A.get(row.chapter);
  if (!chapter || chapter.workId !== row.book) return null;
  const chTitle = pageRange(chapter.title || chapter.short || chapter.label) ? '' : chapter.title || chapter.short || chapter.label || '';
  let p0 = null, p1 = null;
  if (row.to > row.from) {
    const model = createBookPageModel(work);
    if (model.byId.has(row.chapter)) {
      const ch = model.byId.get(row.chapter);
      const at = word => model.pageForFraction(ch.f0 + (ch.f1 - ch.f0) *
        Math.min(1, (word + 0.5) / Math.max(1, chapter.words || row.to)));
      p0 = at(row.from);
      p1 = at(row.to - 1);
    }
  }
  return { chTitle, p0, p1 };
}

export function mount(main, _route, ctx) {
  const page = h('div', { class: 'page even yr-page cd-page' });
  main.append(page);

  let sessions = [];
  let activeLive = null;
  let data = null;
  let table = null;
  let activeMonth = null;
  let selectedDate = null;
  let hoverDate = null;
  let focusedKeyboardDate = null;
  let editingDate = null;
  let remaining = null;
  let foreEdge = null;
  let remainingForBook = null;
  let pendingFocusRestore = false;
  let lastPtrX = NaN;
  let lastPtrY = NaN;
  let busy = false;
  let trash = null;
  let resizeObs = null;
  let liveTimer = null;
  let dead = false;
  let monthsNav = null;
  let monthsCanvas = null;
  const passageCache = new WeakMap();
  const phraseCache = new Map();
  const phraseInFlight = new Set();

  function bookColor(id) {
    return A.get(id)?.spineColor || '#80674c';
  }

  /** Finds the most recently opened book in progress (same cues as Library), or null if none was ever opened. */
  function findOpenBook() {
    const works = (A.works || []).filter(w => w && !w.guide && !String(w.id).startsWith('ms-'));
    const openedAt = w => Math.max(store.when('place.' + w.id), store.when('last.' + w.id));
    const candidates = works.filter(w => {
      const p = store.get('place.' + w.id, null);
      const lastId = store.get('last.' + w.id, null);
      return Boolean(p || lastId || openedAt(w) > 0 || w.lastOpened || (w.progress > 0 && w.progress < 1) || /reading/i.test(String(w.status || '')));
    });
    if (!candidates.length) return null;
    candidates.sort((a, b) =>
      openedAt(b) - openedAt(a)
      || String(b.lastOpened || '').localeCompare(String(a.lastOpened || ''))
      || ((b.progress > 0 && b.progress < 1) ? 1 : 0) - ((a.progress > 0 && a.progress < 1) ? 1 : 0)
      || (b.progress || 0) - (a.progress || 0));
    const w = candidates[0];
    const place = store.get('place.' + w.id, null);
    const chapterId = place?.textId || store.get('last.' + w.id, null) || w.anchorTexts?.[0] || w.toc?.[0]?.textId || '';
    const ch = chapterId ? A.get(chapterId) : null;
    const pm = chapterId ? createBookPageModel(w) : null;
    const pmEntry = pm?.byId.get(chapterId) || null;
    let placeFrac = Number.isFinite(place?.book) && place.book > 0 ? place.book
      : Number.isFinite(w.progress) && w.progress > 0 ? w.progress : 0;
    if (!placeFrac && pmEntry) placeFrac = Math.max(0.02, pmEntry.f0);
    const rawChTitle = ch?.title || ch?.short || ch?.label || pmEntry?.label || '';
    return {
      work: w,
      chapterId,
      chapterTitle: rawChTitle && rawChTitle !== chapterId ? rawChTitle : '',
      placeFrac: Math.max(0.02, Math.min(0.98, placeFrac || 0.04)),
      href: openTarget(w.id) || ('#reader/' + encodeURIComponent(chapterId || w.id)),
    };
  }

  function actionBtn(label, fn, attrs = {}) {
    return h('button', { type: 'button', class: 'word', onclick: fn, ...attrs }, label);
  }

  async function mutate(op, body) {
    if (busy) return;
    busy = true;
    try {
      const result = await api('POST', '/api/reading/sessions/' + op, body);
      trash = result.trash || null;
      if (result.incomplete) {
        toast('Some readings could not be moved. Step back to restore the others.', 10000);
      } else if (op === 'trim') {
        toast('Sitting trimmed.', 5000, trash ? { label: 'Step back', run: () => mutate('restore', { trash }) } : null);
      } else if (op === 'remove') {
        toast('Moved to the trash.', 5000, trash ? { label: 'Step back', run: () => mutate('restore', { trash }) } : null);
      } else {
        toast('Reading restored.');
      }
      if (dead || !page.isConnected) return;
      editingDate = null;
      hoverDate = null;
      focusedKeyboardDate = null;
      phraseCache.clear();
      await reload();
    } catch (e) {
      toast(e.message);
    } finally {
      busy = false;
    }
  }

  function describeCandle(slot) {
    const books = [...slot.day.books.keys()].map(titleOf).join(', ');
    const pauses = slot.notches.length ? `, ${slot.notches.length === 1 ? 'got up once' : `got up ${slot.notches.length} times`}` : '';
    return `${weekdayOf(slot.date)} ${dateLong(slot.date)} · ${books} · ${formatDuration(slot.seconds, { long: true })}${pauses}`;
  }

  function ensurePhrases(slot) {
    if (!slot?.rows?.length) return;
    const pending = slot.rows.filter(r => !r.live && r.kind !== 'aside' && r.id && !phraseCache.has(r.id) && !phraseInFlight.has(r.id)).map(r => r.id);
    // A single evening can now have more rows than the phrases endpoint accepts.
    for (let i = 0; i < pending.length; i += 40) fetchPhrases(slot, pending.slice(i, i + 40));
  }

  function fetchPhrases(slot, ids) {
    for (const id of ids) phraseInFlight.add(id);
    const q = encodeURIComponent(ids.join(','));
    api('GET', '/api/reading/phrases?ids=' + q).then(res => {
      const map = res?.phrases || {};
      for (const id of ids) {
        phraseInFlight.delete(id);
        phraseCache.set(id, map[id] || null);
      }
      if (!dead && page.isConnected && lastLayout && (hoverDate === slot.date || focusedKeyboardDate === slot.date)) {
        paintDynamic(lastLayout);
      }
    }).catch(() => {
      for (const id of ids) phraseInFlight.delete(id);
    });
  }

  /** Returns the opening and closing whole phrases read across one evening, or null. */
  function eveningWords(slot) {
    if (!slot?.rows?.length) return null;
    const found = slot.rows.map(r => phraseCache.get(r.id)).filter(Boolean);
    if (!found.length) return null;
    const first = found[0], last = found.at(-1);
    const open = first.open || '';
    let close = last.close || (last !== first ? last.open || '' : '');
    if (close && close.toLowerCase() === open.toLowerCase()) close = '';
    if (!open) return null;
    return close ? `${open} \u2026 ${close}` : open;
  }

  function ensurePassages(slot) {
    if (!slot) return;
    const missing = slot.rows.filter(row => !passageCache.has(row));
    if (!missing.length) return;
    Promise.all(missing.map(async row => {
      const res = await resolvePassage(row);
      passageCache.set(row, res);
    })).then(() => {
      if (!dead && page.isConnected && lastLayout) paintDynamic(lastLayout);
    }).catch(() => {});
  }

  /** Renders concise book + chapter + whole-book pages for one evening slot. */
  function eveningBooksNodes(slot) {
    const byBook = [];
    for (const row of slot.rows) {
      let grp = byBook.find(g => g.book === row.book);
      if (!grp) { grp = { book: row.book, rows: [] }; byBook.push(grp); }
      grp.rows.push(row);
    }
    const nodes = [];
    byBook.forEach((grp, idx) => {
      if (idx > 0) nodes.push(idx === byBook.length - 1 ? ', and ' : ', ');
      const last = grp.rows.at(-1);
      const name = titleOf(grp.book);
      nodes.push(A.get(grp.book)
        ? h('a', { class: 'cd-cap-book', href: '#reader/' + encodeURIComponent(last.chapter) }, name)
        : h('span', { class: 'cd-cap-book' }, name));
      const info = passageCache.get(last);
      const chName = byBook.length === 1 ? realChapterName(info?.chTitle, name) : '';
      if (chName) nodes.push(`, ${chName}`);
      const pages = eveningSpan(grp.rows.map(row => passageCache.get(row)));
      if (pages) nodes.push(', ' + pages);
    });
    return nodes;
  }

  // ---------- Stage (Canvas + Stable Interactive Hit Layer + Dynamic Callouts + Popover) ----------
  const stage = h('div', { class: 'cd-stage' });
  const canvas = h('canvas', { class: 'cd-canvas', 'aria-hidden': 'true' });
  const ticksLayer = h('div', { class: 'cd-ticks', 'aria-hidden': 'true' });
  const groupLayer = h('div', { class: 'cd-group', role: 'group', 'aria-label': 'Reading candles' });
  const flamesLayer = h('div', { class: 'cd-flames', 'aria-hidden': 'true' });
  const calloutsLayer = h('div', { class: 'cd-callouts', 'aria-live': 'polite' });
  const popLayer = h('div', { class: 'cd-pop-layer' });
  const overlay = h('div', { class: 'cd-overlay' }, ticksLayer, groupLayer, flamesLayer, calloutsLayer, popLayer);
  stage.append(canvas, overlay);
  let lastLayout = null;

  function positionPopover(pop, candle, layout) {
    const popW = Math.round(Math.min(340, Math.max(270, layout.W * 0.24), Math.max(220, innerWidth - 24)));
    pop.style.width = popW + 'px';
    pop.style.maxHeight = '';
    const sr = stage.getBoundingClientRect();
    const headEl = document.getElementById('head');
    const hr = headEl?.getBoundingClientRect();
    const headVis = Boolean(hr && hr.height > 0 && parseFloat(getComputedStyle(headEl).opacity) > 0.1);
    const leftBar = document.documentElement.dataset.nav === 'left';
    const vpLeft = (headVis && leftBar && hr.right > 12 ? Math.ceil(hr.right) + 8 : 12) - sr.left;
    const vpRight = (innerWidth - 12) - sr.left;
    const vpTop = Math.max(12, headVis && !leftBar ? Math.ceil(hr.bottom) + 8 : 12) - sr.top;
    const vpBottom = (innerHeight - 12) - sr.top;
    const availH = Math.max(120, Math.floor(vpBottom - vpTop));
    if (pop.offsetHeight > availH) pop.style.maxHeight = availH + 'px';

    const w = pop.offsetWidth || popW;
    const h = pop.offsetHeight || (56 + candle.slot.rows.length * 64);
    const minL = Math.max(8, Math.ceil(vpLeft));
    const maxL = Math.max(minL, Math.floor(Math.min(layout.W - 8, vpRight) - w));
    const minT = Math.max(8, Math.ceil(vpTop));
    const maxT = Math.max(minT, Math.floor(Math.min(layout.H - 8, vpBottom) - h));
    const clamp = (v, lo, hi) => Math.max(lo, Math.min(hi, v));

    const PAD = 10;
    const notes = [...calloutsLayer.querySelectorAll('.cd-note, .cd-follow')]
      .map(el => el.getBoundingClientRect())
      .filter(r => r.width > 0 && r.height > 0)
      .map(r => ({
        left: r.left - sr.left - PAD,
        top: r.top - sr.top - PAD,
        right: r.right - sr.left + PAD,
        bottom: r.bottom - sr.top + PAD,
      }));
    const candleBox = {
      left: candle.x - candle.w / 2 - 8,
      top: Math.min(candle.wickY - 24, candle.topY - 8),
      right: candle.x + candle.w / 2 + 8,
      bottom: layout.tableY,
    };

    const overlapArea = (ax, ay, box) => {
      const ox = Math.max(0, Math.min(ax + w, box.right) - Math.max(ax, box.left));
      const oy = Math.max(0, Math.min(ay + h, box.bottom) - Math.max(ay, box.top));
      return ox * oy;
    };

    const preferRight = candle.x < layout.W * 0.56;
    const rightX = clamp(candle.x + candle.w / 2 + 16, minL, maxL);
    const leftX = clamp(candle.x - candle.w / 2 - w - 16, minL, maxL);
    const baseY = clamp(Math.round(candle.topY - 10), minT, maxT);
    const xOrder = preferRight ? [rightX, leftX] : [leftX, rightX];

    const cands = [];
    const push = (lx, ly) => cands.push({ left: clamp(Math.round(lx), minL, maxL), top: clamp(Math.round(ly), minT, maxT) });
    for (const x of xOrder) {
      push(x, baseY);
      for (const n of notes) {
        push(x, n.top - h);
        push(x, n.bottom);
      }
      push(x, maxT);
      push(x, minT);
    }
    for (const n of notes) {
      push(n.left - w, baseY);
      push(n.right, baseY);
      push(n.left - w, maxT);
      push(n.right, maxT);
      push(candle.x - w / 2, n.top - h);
      push(candle.x - w / 2, n.bottom);
    }

    let best = cands[0], bestScore = Infinity;
    for (let i = 0; i < cands.length; i++) {
      const c = cands[i];
      const noteHit = notes.reduce((sum, n) => sum + overlapArea(c.left, c.top, n), 0);
      const candleHit = overlapArea(c.left, c.top, candleBox);
      const belowTable = Math.max(0, c.top + h - layout.tableY) * 4;
      const dist = Math.hypot(c.left - xOrder[0], c.top - baseY);
      const score = noteHit * 1e6 + (candleHit > 0 ? 1e4 + candleHit : 0) + belowTable + dist + i * 0.1;
      if (score < bestScore) { bestScore = score; best = c; }
    }
    pop.style.left = best.left + 'px';
    pop.style.top = best.top + 'px';
  }

  /** Keep corrections tied to individual saved rows, even when several count together. */
  function buildPopover(candle, layout) {
    const { slot } = candle;
    const pop = h('div', {
      class: 'cd-pop',
      'data-date': slot.date,
      role: 'dialog',
      'aria-label': `Correct ${dateLong(slot.date)}`,
      onclick: e => e.stopPropagation(),
      onkeydown: e => {
        if (e.key === 'Escape') {
          e.preventDefault();
          e.stopPropagation();
          editingDate = null;
          redrawStage();
          focusCandle(slot.date);
        }
      },
    });
    pop.append(h('div', { class: 'cd-pop-head' },
      h('span', null, `${dateLong(slot.date)} · ${formatDuration(slot.seconds)}`),
      h('button', {
        type: 'button', class: 'cd-pop-close', 'aria-label': 'Close',
        onclick: () => { editingDate = null; redrawStage(); focusCandle(slot.date); },
      }, '×')));

    function timeEditor(row) {
      // Trimming keeps at least one minute. A shorter row can only be removed.
      if (row.seconds < 60) return { editor: h('span', { class: 'cd-trim-inline' }, (Math.round(row.seconds) || '<1') + ' sec') };
      const origMins = Math.round(row.seconds / 60);
      let currentMins = origMins;

      const input = h('input', {
        type: 'number',
        class: 'cd-min-input',
        min: 0,
        max: origMins,
        step: 1,
        value: String(origMins),
        'aria-label': `Minutes for ${titleOf(row.book)} at ${hourOf(row)}`,
      });
      const keepBtn = h('button', {
        type: 'button',
        class: 'word cd-keep',
        hidden: true,
        onclick: () => commitTrim(),
      }, 'Keep');

      function syncValue(next) {
        const clamped = Math.max(0, Math.min(origMins, Math.round(next)));
        currentMins = clamped;
        input.value = String(clamped);
        keepBtn.hidden = clamped === origMins;
        keepBtn.textContent = clamped === 0 ? 'Remove' : 'Keep';
      }

      function commitTrim() {
        const val = parseInt(input.value, 10);
        if (!Number.isFinite(val) || val === origMins) return;
        if (val <= 0) {
          mutate('remove', { id: row.id });
        } else if (val < origMins) {
          mutate('trim', { id: row.id, seconds: val * 60 });
        }
      }

      input.addEventListener('input', () => {
        const v = parseInt(input.value, 10);
        if (!Number.isFinite(v)) { keepBtn.hidden = true; return; }
        currentMins = Math.max(0, Math.min(origMins, v));
        keepBtn.hidden = currentMins === origMins;
        keepBtn.textContent = currentMins === 0 ? 'Remove' : 'Keep';
      });
      input.addEventListener('keydown', e => {
        if (e.key === 'Enter') { e.preventDefault(); commitTrim(); }
      });

      const stepSize = () => (currentMins > 15 ? 5 : 1);
      const minus = h('button', {
        type: 'button', class: 'cd-step', 'aria-label': 'Shorter',
        onclick: () => syncValue(currentMins - stepSize()),
      }, '−');
      const plus = h('button', {
        type: 'button', class: 'cd-step', 'aria-label': 'Longer',
        onclick: () => syncValue(currentMins + stepSize()),
      }, '+');

      const editor = h('span', { class: 'cd-trim-inline' }, minus, input, plus, h('span', { class: 'cd-min-unit' }, 'min'));
      return { editor, keepBtn };
    }

    const list = h('div', { class: 'cd-pop-rows' });
    for (const row of slot.rows) {
      if (row.live) {
        list.append(h('div', { class: 'cd-pop-row is-live' },
          h('div', { class: 'cd-pop-line' },
            h('strong', null, titleOf(row.book)),
            h('span', { class: 'cd-pop-at' }, hourOf(row)),
            h('span', { class: 'cd-trim-inline' }, `${formatDuration(row.seconds)} · reading now`)),
          A.get(row.book) ? h('div', { class: 'cd-pop-acts' },
            h('a', { class: 'word cd-open', href: '#reader/' + encodeURIComponent(row.chapter || row.book) }, 'Open')) : null));
        continue;
      }
      const { editor, keepBtn } = timeEditor(row);
      const rowEl = h('div', { class: 'cd-pop-row' },
        h('div', { class: 'cd-pop-line' },
          h('strong', null, titleOf(row.book)),
          h('span', { class: 'cd-pop-at' }, hourOf(row)),
          editor),
        h('div', { class: 'cd-pop-acts' },
          keepBtn,
          actionBtn('Remove', () => mutate('remove', { id: row.id }), {
            class: 'word cd-danger',
            'aria-label': `Remove ${titleOf(row.book)} at ${hourOf(row)}`,
          }),
          A.get(row.book) ? h('a', { class: 'word cd-open', href: '#reader/' + encodeURIComponent(row.chapter) }, 'Open') : null));
      list.append(rowEl);
    }
    pop.append(list);
    return pop;
  }

  function focusCandle(date) {
    overlay.querySelector(`.cd-hit[data-date="${date}"]`)?.focus();
  }

  function selectCandle(date, { focus = false, openEdit = false } = {}) {
    selectedDate = date;
    if (focus) hoverDate = null;
    const hadEdit = Boolean(editingDate);
    if (openEdit) editingDate = editingDate === date ? null : date;
    else editingDate = null;
    const slot = table?.candles.find(c => c.date === date) || null;
    ensurePassages(slot);
    ensurePhrases(slot);
    if (!openEdit && !hadEdit && groupLayer.childElementCount > 0) {
      for (const el of groupLayer.children) {
        const on = el.dataset?.date === date;
        el.tabIndex = on ? 0 : -1;
        el.classList.toggle('is-selected', on);
      }
      if (focus) {
        focusedKeyboardDate = date;
        focusCandle(date);
      }
      repaintPointer();
      return;
    }
    redrawStage();
    if (openEdit && editingDate) {
      overlay.querySelector('.cd-pop input, .cd-pop button')?.focus();
    } else if (focus) {
      focusCandle(date);
    }
  }

  function redrawMonthsCanvas() {
    if (!monthsCanvas || !monthsNav || !table?.multiMonth || !monthsNav.isConnected) return;
    renderMonthStubs(monthsCanvas, monthsNav, {
      months: table.months,
      themeId: state.theme,
      night: state.light === 'night',
      u: scale,
    });
  }

  function paintDynamic(layout) {
    const clearance = Math.max(26, 22 * scale);
    if (!layout || !table || table.empty) return;
    const pointedCandle = editingDate ? null : (
      (hoverDate && layout.candles.find(c => c.slot.date === hoverDate))
      || (focusedKeyboardDate && layout.candles.find(c => c.slot.date === focusedKeyboardDate))
      || null
    );
    const pointedDate = pointedCandle?.slot.date || null;

    // 1. Engraved day numbers along the front edge of the table
    ticksLayer.replaceChildren();
    const totalSlots = table.slots.length;
    const litDate = pointedDate || selectedDate;
    for (const s of table.slots) {
      const candle = layout.candles.find(c => c.slot.date === s.date);
      const empty = layout.empties.find(e => e.slot.date === s.date);
      const x = candle ? candle.x : empty?.x;
      if (x == null) continue;
      let label = '';
      if (table.mode === 'week') {
        label = weekdayShort(s.date);
      } else if (table.mode === 'month') {
        const dayNum = +s.date.slice(8, 10);
        if (s.date === litDate || dayNum === 1 || dayNum % 5 === 0 || dayNum === totalSlots) {
          label = String(dayNum);
        }
      }
      if (!label) continue;
      ticksLayer.append(h('span', {
        class: 'cd-tick' + (s.date === litDate ? ' is-on' : '') + (!s.day ? ' is-empty' : ''),
        style: { left: x + 'px', top: (layout.tableY + layout.tableThickness + 12) + 'px' },
      }, label));
    }

    // 2. Plain-word callouts: words follow the candle you point at; nothing repeated at the foot!
    calloutsLayer.replaceChildren();

    if (!layout.candles.length && table.mode !== 'laid') {
      const backMonth = table.lastCandleOverall?.slice(0, 7);
      const backLabel = backMonth ? new Date(backMonth + '-15T12:00:00').toLocaleDateString('en-GB', { month: 'long' }) : '';
      const cx = Math.round((layout.candleLeft + layout.candleRight) / 2);
      calloutsLayer.append(h('div', {
        class: 'cd-note cd-center cd-silent-note',
        style: { left: cx + 'px', top: Math.round(layout.tableY - 72 * scale) + 'px' },
      },
      h('div', null, `${table.heading} — no evenings read.`),
      backMonth && backMonth !== table.activeMonth
        ? h('div', { class: 'cd-silent-back' }, actionBtn(`Return to ${backLabel}`, () => selectMonth(backMonth)))
        : null));
    } else if (pointedCandle) {
      const pc = pointedCandle;
      {
        const { slot } = pc;
        const notes = [];
        const speed = dayPph({ rows: countedRows(slot.rows) });
        if (speed.measured && slot.words >= 120) notes.push(Math.round(speed.pph) + ' pages an hour');
        if (slot.notches.length === 1) notes.push('got up once');
        else if (slot.notches.length > 1) notes.push(`got up ${slot.notches.length} times`);
        if (slot.burning && slot.live) notes.push('burning now');

        const nearTop = Math.min(
          pc.wickY,
          ...layout.candles.filter(o => Math.abs(o.x - pc.x) < 120 * scale).map(o => o.wickY)
        );
        const capW = Math.round(280 * scale);
        const capX = Math.max(capW / 2 + 12, Math.min(layout.candleRight - capW / 2 - 12, pc.x));
        const capY = Math.max(4, nearTop - (slot.burning ? 104 : 80) * scale);

        calloutsLayer.append(h('div', {
          class: 'cd-note cd-follow cd-center',
          style: { left: Math.round(capX) + 'px', top: Math.round(capY) + 'px', maxWidth: capW + 'px' },
        },
        h('div', { class: 'cd-cap-head' },
          h('span', { class: 'cd-cap-date' }, dateLong(slot.date)),
          ` · ${formatDuration(slot.seconds, { long: true })}`),
        h('div', { class: 'cd-cap-sub' },
          ...eveningBooksNodes(slot),
          notes.length ? h('span', { class: 'cd-cap-meta' }, ` · ${notes.join(' · ')}`) : null)));

        // First & last words read that evening, large in the book's face, placed in open air beside the candle
        const words = eveningWords(slot);
        if (words) {
          const boxW = Math.min(340 * scale, Math.max(210, layout.W * 0.21));
          const estH = 104 * scale;
          const rightEdge = layout.book ? layout.book.x - 16 * scale : layout.W - 14 * scale;
          const rightX = pc.x + pc.w / 2 + clearance;
          const leftX = pc.x - pc.w / 2 - clearance - boxW;
          // Always stay cleanly below the centered date/book header (.cd-follow)
          const minY = capY + 62 * scale;
          const baseY = Math.max(minY, Math.min(layout.tableY - estH - 18 * scale, pc.topY + 12 * scale));

          const overlapAt = (qx, qy) => {
            if (qx < 8 || qx + boxW > rightEdge) return 1e6;
            let hit = 0;
            for (const o of layout.candles) {
              if (o === pc) continue;
              const ox0 = o.x - o.w / 2 - 8, ox1 = o.x + o.w / 2 + 8;
              if (ox1 > qx && ox0 < qx + boxW && o.wickY - 12 < qy + estH) hit += Math.min(ox1, qx + boxW) - Math.max(ox0, qx);
            }
            return hit;
          };
          const rightScore = overlapAt(rightX, baseY);
          const leftScore = overlapAt(leftX, baseY);
          const placeRight = rightScore < leftScore || (rightScore === leftScore && rightX + boxW <= rightEdge);
          const wx = placeRight ? Math.min(layout.W - boxW - 10, rightX) : Math.max(10, leftX);
          let wy = baseY;
          if (Math.min(rightScore, leftScore) > 0) {
            const blockers = layout.candles.filter(o => o !== pc && o.x + o.w / 2 + 8 > wx && o.x - o.w / 2 - 8 < wx + boxW);
            if (blockers.length) {
              const high = Math.min(...blockers.map(o => o.wickY));
              if (high - estH - 16 * scale >= minY) wy = Math.min(wy, high - estH - 16 * scale);
            }
          }
          const style = placeRight
            ? { left: Math.round(wx) + 'px', top: Math.round(wy) + 'px', maxWidth: Math.round(boxW) + 'px' }
            : { right: Math.round(layout.W - (pc.x - pc.w / 2 - clearance)) + 'px', top: Math.round(wy) + 'px', maxWidth: Math.round(boxW) + 'px' };
          calloutsLayer.append(h('blockquote', {
            class: 'cd-words' + (placeRight ? ' is-right' : ' is-left'),
            style,
          }, words));
        }
      }
    } else if (table.mode === 'laid') {
      // Laid table before the first evening: no candle callout above the unlit wax.
    } else {
      const todayCandle = layout.candles.find(c => c.slot.isToday) || layout.candles.at(-1);
      const activeRun = table.runs.find(r => r.active && r.length >= 2)
        || (table.activeChain?.dates.length >= 2 && todayCandle?.slot.isToday ? { members: [todayCandle.slot], length: table.activeChain.dates.length, active: true } : null)
        || table.runs.find(r => r.longest && r.length >= 2);
      const streakText = activeRun
        ? (activeRun.active ? `${activeRun.length} days in a row` : `Longest · ${activeRun.length} days in a row`)
        : '';

      let todayNote = null;
      if (todayCandle) {
        const { slot } = todayCandle;
        const pauses = slot.notches.length === 1 ? ' · got up once' : slot.notches.length > 1 ? ` · got up ${slot.notches.length} times` : '';
        const dayGap = Math.round((Date.parse(table.today + 'T12:00:00Z') - Date.parse(slot.date + 'T12:00:00Z')) / 86400000);
        const whenLine = slot.isToday
          ? `${formatDuration(slot.seconds)} today${pauses}`
          : `${dayGap > 0 && dayGap <= 6 ? weekdayOf(slot.date) : dateLong(slot.date)}, ${formatDuration(slot.seconds)}${pauses}`;

        // Anchor to today's flame with >= 18px air above the light AND >= 24px horizontal air from any neighbour candle.
        // Wraps cleanly to two lines or shifts to the free side so words never touch a taller candle beside today's.
        const hasStreak = Boolean(streakText && activeRun?.active);
        const estCalloutH = (hasStreak ? 84 : 62) * scale;
        const auraClear = (slot.burning ? 68 : 28) * scale;
        const idealBottom = todayCandle.wickY - auraClear;
        const idealTop = idealBottom - estCalloutH;
        const rightLimit = layout.book ? layout.book.x - clearance : layout.W - 14 * scale;
        const rightStart = todayCandle.x + Math.max(44, todayCandle.w * 0.65 + 28) * scale;
        const roomRight = rightLimit - rightStart;

        // Find any neighbour candles whose wick/flame rises into the callout's vertical band
        const blockers = layout.candles.filter(c => c !== todayCandle && c.wickY - clearance < idealBottom);
        const leftBlockers = blockers.filter(c => c.x < todayCandle.x);
        const rightBlockers = blockers.filter(c => c.x > todayCandle.x);
        const corridorL = leftBlockers.length
          ? Math.max(...leftBlockers.map(c => c.x + c.w / 2 + clearance))
          : 12 * scale;
        const corridorR = rightBlockers.length
          ? Math.min(rightLimit, ...rightBlockers.map(c => c.x - c.w / 2 - clearance))
          : rightLimit;
        const corridorW = corridorR - corridorL;
        const maxHalf = Math.min(todayCandle.x - corridorL, corridorR - todayCandle.x);

        // Check whether a much taller immediate left neighbour casts a steep incoming thread right over today's wick
        const steepLeftThread = leftBlockers.some(c =>
          todayCandle.x - c.x < 260 * scale && c.wickY < todayCandle.wickY - 70 * scale);

        let cls = 'cd-note cd-note-today cd-center';
        let lx, ly, maxW = Math.round(Math.min(280 * scale, Math.max(180 * scale, corridorW)));
        if (steepLeftThread && roomRight >= 200 * scale && !rightBlockers.length) {
          // Steep thread drops from a taller candle on the left: stand cleanly in the open air to the right of today's flame
          cls = 'cd-note cd-note-today';
          maxW = Math.round(Math.min(265 * scale, roomRight));
          lx = rightStart;
          ly = Math.max(12, Math.min(layout.tableY - estCalloutH - clearance, todayCandle.wickY - (hasStreak ? 68 : 46) * scale));
        } else if (idealTop >= 4 && maxHalf >= 115 * scale) {
          // Plenty of clear air on both sides: center over today's flame, bounded so it never touches a neighbour
          maxW = Math.round(Math.min(280 * scale, maxHalf * 2));
          lx = todayCandle.x;
          ly = idealTop;
        } else if (idealTop >= 4 && corridorW >= 185 * scale) {
          // A taller neighbour crowds one side: stand cleanly in the free corridor with >= 22px air from it
          cls = 'cd-note cd-note-today';
          maxW = Math.round(Math.min(270 * scale, corridorW));
          lx = Math.max(corridorL, Math.min(corridorR - maxW, todayCandle.x - maxW * 0.35));
          ly = idealTop;
        } else if (roomRight >= 185 * scale && !rightBlockers.length) {
          // Today's candle is tall (no headroom above): stand cleanly to the right of today's flame
          cls = 'cd-note cd-note-today';
          maxW = Math.round(Math.min(265 * scale, roomRight));
          lx = rightStart;
          ly = Math.max(8, Math.min(layout.tableY - estCalloutH - 20 * scale, todayCandle.wickY - (hasStreak ? 54 : 36) * scale));
        } else {
          // Hemmed in on both sides: lift cleanly above the tallest nearby blocker
          const highWick = blockers.length ? Math.min(...blockers.map(c => c.wickY)) : todayCandle.wickY;
          maxW = Math.round(Math.min(280 * scale, layout.W - 32));
          lx = Math.max(maxW / 2 + 12, Math.min(layout.W - maxW / 2 - 12, todayCandle.x));
          ly = Math.max(4, Math.min(idealTop, highWick - estCalloutH - clearance));
        }

        const note = todayNote = h('div', {
          class: cls,
          style: { left: Math.round(lx) + 'px', top: Math.round(ly) + 'px', maxWidth: maxW + 'px' },
        },
        streakText && activeRun?.active ? h('div', { class: 'cd-note-streak' }, streakText) : null,
        h('div', { class: 'cd-note-time' }, whenLine),
        h('div', { class: 'cd-note-book' }, ...eveningBooksNodes(slot)));
        calloutsLayer.append(note);
        // Fit the actual wrapped title, including late chapter and page labels.
        const bottom = Math.min(...layout.candles.filter(c =>
          c.x + c.w / 2 + 25 > lx - (cls.includes('cd-center') ? note.offsetWidth / 2 : 0) &&
          c.x - c.w / 2 - 25 < lx + (cls.includes('cd-center') ? note.offsetWidth / 2 : note.offsetWidth)
        ).map(c => c.wickY - (c.slot.burning ? auraClear : 26)));
        if (ly + note.offsetHeight > bottom) note.style.top = Math.max(0, Math.floor(bottom - note.offsetHeight)) + 'px';
      }
      if (streakText && activeRun && !activeRun.active) {
        const runCandles = activeRun.members.map(m => layout.candles.find(c => c.slot.date === m.date)).filter(Boolean);
        if (runCandles.length) {
          const midX = (runCandles[0].x + runCandles.at(-1).x) / 2;
          const topY = Math.min(...runCandles.map(c => c.wickY));
          const sx = Math.max(layout.tableLeft + 100, Math.min(layout.candleRight - 100 * scale, midX));
          const streak = h('div', {
            class: 'cd-note cd-note-streak-only cd-center',
            style: { left: Math.round(sx) + 'px', top: Math.round(Math.max(4, topY - 48 * scale)) + 'px' },
          }, streakText);
          calloutsLayer.append(streak);
          // Beside today's words there is room for only one of the two: it stands above them, or not at all.
          const touches = () => {
            if (!todayNote) return false;
            const a = streak.getBoundingClientRect(), b = todayNote.getBoundingClientRect();
            return a.left < b.right + 16 && a.right > b.left - 16 && a.top < b.bottom + 6 && a.bottom > b.top - 6;
          };
          if (touches()) {
            const top = Math.floor(todayNote.offsetTop - streak.offsetHeight - 10), half = streak.offsetWidth / 2 + 20;
            const flames = layout.candles.some(c => Math.abs(c.x - sx) < half + c.w / 2 && c.wickY - 40 * scale < top + streak.offsetHeight);
            if (top >= 4 && !flames) streak.style.top = top + 'px';
            if (top < 4 || flames || touches()) streak.remove();
          }
        }
      }
    }

    // 3. Current book lying at the table's end (or centered on the laid table) + unburnt wax + time/pages left
    if (layout.book && table.currentBook) {
      const b = layout.book;
      const cur = table.currentBook;
      const bookExists = Boolean(A.get(cur.id));
      const choice = bookExists && lastLineChoice(A.get(cur.id)), done = bookExists && through(A.get(cur.id));
      const href = done ? '#reader/' + encodeURIComponent(cur.id) + '?from=start'
        : cur.href || ('#reader/' + encodeURIComponent(cur.lastRow.chapter || cur.id));
      const bookName = titleOf(cur.id);

      if (bookExists) {
        const hitRight = b.waxX + b.waxW / 2 + 6;
        calloutsLayer.append(h('a', {
          class: 'cd-book-hit',
          href,
          'aria-label': `Continue ${bookName}`,
          style: {
            left: Math.round(b.x - 6) + 'px',
            top: Math.round(b.waxTopY - 12) + 'px',
            width: Math.round(hitRight - (b.x - 6)) + 'px',
            height: Math.round(b.tableY - b.waxTopY + 18) + 'px',
          },
        }));
      }

      if (table.mode === 'laid') {
        const ch = cur.lastRow?.chapter ? A.get(cur.lastRow.chapter) : null;
        const chName = cur.chapterTitle || ch?.title || ch?.short || ch?.label || '';
        const pct = cur.placeFrac >= 0.01 ? `${Math.round(cur.placeFrac * 100)}%` : '';
        const meta = [chName, pct].filter(Boolean).join(' · ');
        const boxW = Math.max(b.w + b.waxW + 140, 360);
        const boxLeft = Math.max(8, Math.min(layout.W - boxW - 8, Math.round(b.cx - boxW / 2)));
        const boxTop = Math.round(layout.tableY + layout.tableThickness + 16);
        calloutsLayer.append(h('div', {
          class: 'cd-book-info is-laid',
          style: { left: boxLeft + 'px', top: boxTop + 'px', width: boxW + 'px' },
        },
        h('a', { class: 'cd-laid-go', href }, `Continue ${bookName}`),
        meta ? h('div', { class: 'cd-laid-ch' }, meta) : null));
      } else {
        const waxTimeText = !choice && remaining && !remaining.finished && remaining.remainingSeconds
          ? `${formatDuration(remaining.remainingSeconds)} left`
          : '';
        if (waxTimeText) {
          // Stand the remaining time quietly right over the unlit wax candle so its meaning is clear at a glance
          const waxTop = Math.max(8, Math.round(b.waxTopY - 34 * scale));
          const waxRightMargin = Math.max(54 * scale, layout.W - b.waxX);
          const waxLeft = Math.min(layout.W - 60 * scale, b.waxX);
          calloutsLayer.append(h('div', {
            class: 'cd-book-left cd-wax-left',
            style: { left: Math.round(waxLeft) + 'px', top: waxTop + 'px', maxWidth: Math.round(Math.max(110, waxRightMargin * 2)) + 'px' },
          }, waxTimeText));
        }
        const subText = choice === 'reading' ? 'Reading' : done ? 'Finished' : remaining
          ? (remaining.finished
            ? 'Finished'
            : remaining.remainingPages
              ? `${plural(remaining.remainingPages, 'page')}${waxTimeText ? '' : ' left'}`
              : '')
          : '';
        const p = remaining?.pace;
        const paceLine = p ? `${p.pph}\u00a0pages\u00a0an\u00a0hour\u00a0· ${p.wpm}\u00a0words\u00a0a\u00a0minute` : '';

        const boxW = Math.max(b.w + 72, 230);
        const bookCenterX = b.x + b.w / 2;
        const boxLeft = Math.max(layout.candleRight + 6, Math.min(layout.W - boxW, Math.round(bookCenterX - boxW / 2)));
        const boxTop = Math.round(layout.tableY + layout.tableThickness + 12);

        calloutsLayer.append(h('div', {
          class: 'cd-book-info',
          style: { left: boxLeft + 'px', top: boxTop + 'px', width: boxW + 'px' },
        },
        bookExists
          ? h('a', { class: 'cd-book-title', href }, bookName)
          : h('div', { class: 'cd-book-title' }, bookName),
        subText ? h('div', { class: waxTimeText ? 'cd-book-pages' : 'cd-book-left' }, subText,
          choice === 'read' ? actionBtn('Still reading', () => {
            stillReading(A.get(cur.id));
            remainingForBook = null;
            loadBookRemaining();
          }, { class: 'word still-reading' }) : null) : null,
        paceLine ? h('div', { class: 'cd-book-pace' }, paceLine) : null));
      }
    }
  }

  function repaintPointer() {
    if (!table || table.empty || !stage.isConnected) return;
    const pointedDate = editingDate ? null : (hoverDate || focusedKeyboardDate);
    const rendered = renderCandlesCanvas(canvas, stage, {
      table,
      themeId: state.theme,
      night: state.light === 'night',
      u: scale,
      remaining,
      foreEdge,
      bookColorFn: bookColor,
      hoverDate: pointedDate,
      selectedDate,
    });
    if (!rendered) return;
    lastLayout = rendered.layout;
    paintDynamic(rendered.layout);
  }

  function redrawStage() {
    if (!table || table.empty || !stage.isConnected) return;
    const pointedDate = editingDate ? null : (hoverDate || focusedKeyboardDate);
    const rendered = renderCandlesCanvas(canvas, stage, {
      table,
      themeId: state.theme,
      night: state.light === 'night',
      u: scale,
      remaining,
      foreEdge,
      bookColorFn: bookColor,
      hoverDate: pointedDate,
      selectedDate,
    });
    if (!rendered) return;
    const { layout } = rendered;
    lastLayout = layout;
    const focusedElDate = groupLayer.contains(document.activeElement) ? document.activeElement.dataset?.date || null : null;
    const existingPop = popLayer.firstElementChild;
    const keepPop = Boolean(editingDate && existingPop && existingPop.dataset?.date === editingDate);

    groupLayer.replaceChildren();
    flamesLayer.replaceChildren();
    if (!keepPop) popLayer.replaceChildren();

    const dates = layout.candles.map(c => c.slot.date);
    const activeTargetDate = dates.includes(selectedDate) ? selectedDate : dates.at(-1);

    for (const c of layout.candles) {
      const { slot } = c;
      const isSelected = slot.date === activeTargetDate;
      const hitW = Math.max(28, Math.round(c.w + 10));
      const hitTop = Math.max(4, Math.round(c.wickY - (slot.burning ? 36 : 14)));
      const hitH = Math.max(44, Math.round(layout.tableY - hitTop + 14));

      const btn = h('button', {
        type: 'button',
        class: 'cd-hit' + (slot.date === selectedDate ? ' is-selected' : '') + (slot.date === editingDate ? ' is-editing' : ''),
        'data-date': slot.date,
        tabindex: isSelected ? 0 : -1,
        'aria-label': describeCandle(slot),
        'aria-pressed': String(slot.date === editingDate),
        style: {
          left: Math.round(c.x - hitW / 2) + 'px',
          top: hitTop + 'px',
          width: hitW + 'px',
          height: hitH + 'px',
        },
        onpointerenter(e) {
          if (editingDate) return;
          if (e.isTrusted && focusedKeyboardDate && e.clientX === lastPtrX && e.clientY === lastPtrY) return;
          if (e.isTrusted) { lastPtrX = e.clientX; lastPtrY = e.clientY; }
          hoverDate = slot.date;
          focusedKeyboardDate = null;
          ensurePassages(slot);
          ensurePhrases(slot);
          repaintPointer();
        },
        onpointermove(e) {
          if (editingDate || !e.isTrusted) return;
          if (Math.abs(e.clientX - lastPtrX) < 2 && Math.abs(e.clientY - lastPtrY) < 2) return;
          lastPtrX = e.clientX;
          lastPtrY = e.clientY;
          if (hoverDate === slot.date && !focusedKeyboardDate) return;
          hoverDate = slot.date;
          focusedKeyboardDate = null;
          ensurePassages(slot);
          ensurePhrases(slot);
          repaintPointer();
        },
        onpointerleave() {
          if (editingDate) return;
          if (hoverDate === slot.date) {
            hoverDate = null;
            repaintPointer();
          }
        },
        onfocus() {
          if (editingDate) return;
          hoverDate = null;
          selectedDate = slot.date;
          focusedKeyboardDate = slot.date;
          ensurePassages(slot);
          ensurePhrases(slot);
          repaintPointer();
        },
        onblur() {
          if (focusedKeyboardDate === slot.date) {
            focusedKeyboardDate = null;
            repaintPointer();
          }
        },
        onclick(e) {
          e.stopPropagation();
          selectCandle(slot.date, { openEdit: true });
        },
        onkeydown(e) {
          const i = dates.indexOf(slot.date);
          if (e.key === 'PageUp') { e.preventDefault(); stepMonth(-1); return; }
          if (e.key === 'PageDown') { e.preventDefault(); stepMonth(1); return; }
          const to = { ArrowLeft: i - 1, ArrowRight: i + 1, Home: 0, End: dates.length - 1 }[e.key];
          if (to == null) return;
          e.preventDefault(); e.stopPropagation();
          const next = dates[Math.max(0, Math.min(dates.length - 1, to))];
          if (next) selectCandle(next, { focus: true });
        },
      });
      groupLayer.append(btn);

      if (slot.burning) {
        const fw = Math.round((table.mode === 'single' ? 30 : 21) * scale);
        const fh = Math.round(fw * 34 / 24);
        flamesLayer.append(h('span', {
          class: 'cd-flame',
          'aria-hidden': 'true',
          html: flameSvg(state.theme),
          style: {
            left: Math.round(c.x - fw / 2) + 'px',
            top: Math.round(c.wickY - fh + 4 * scale) + 'px',
            width: fw + 'px',
            height: fh + 'px',
          },
        }));
      }
    }

    paintDynamic(layout);

    if (editingDate) {
      const candle = layout.candles.find(c => c.slot.date === editingDate);
      if (candle) {
        const pop = keepPop ? existingPop : buildPopover(candle, layout);
        if (!keepPop) popLayer.append(pop);
        positionPopover(pop, candle, layout);
      } else if (table.mode === 'laid') {
      // Laid table before the first evening: no candle callout above the unlit wax.
    } else {
        popLayer.replaceChildren();
      }
    } else if (pendingFocusRestore) {
      pendingFocusRestore = false;
      const target = groupLayer.querySelector('.cd-hit[tabindex="0"]')
        || calloutsLayer.querySelector('.cd-silent-back button')
        || monthsNav?.querySelector('.cd-m-btn.is-on');
      target?.focus({ preventScroll: true });
    } else if (focusedElDate) {
      groupLayer.querySelector(`.cd-hit[data-date="${focusedElDate}"]`)?.focus({ preventScroll: true });
    }

    redrawMonthsCanvas();
  }

  // ---------- Month ribbon with larger engraved candle stubs & theme label typography ----------
  function buildMonthRibbon() {
    if (!table || !table.multiMonth) { monthsNav = null; monthsCanvas = null; return null; }
    const nav = h('nav', { class: 'cd-months', 'aria-label': 'Months' });
    const mCanvas = h('canvas', { class: 'cd-months-canvas', 'aria-hidden': 'true' });
    nav.append(mCanvas);

    const yIdx = table.years.indexOf(table.activeYear);
    if (yIdx > 0) {
      nav.append(actionBtn('‹ ' + table.years[yIdx - 1], () => selectYear(table.years[yIdx - 1]), { class: 'word cd-yr-step' }));
    }
    const strip = h('div', { class: 'cd-month-strip' });
    for (const m of table.months) {
      if (m.future) continue;
      const aria = m.seconds > 0
        ? `${m.long} ${table.activeYear} · ${formatDuration(m.seconds, { long: true })} across ${plural(m.evenings, 'evening')}`
        : `${m.long} ${table.activeYear} · no reading`;
      strip.append(h('button', {
        type: 'button',
        class: 'cd-m-btn' + (m.active ? ' is-on' : '') + (m.seconds === 0 ? ' is-silent' : ''),
        'aria-pressed': String(m.active),
        'aria-label': aria,
        onclick: () => selectMonth(m.key),
      }, h('span', { class: 'cd-m-name' }, m.short)));
    }
    nav.append(strip);
    if (yIdx + 1 < table.years.length) {
      nav.append(actionBtn(table.years[yIdx + 1] + ' ›', () => selectYear(table.years[yIdx + 1]), { class: 'word cd-yr-step' }));
    }
    if (table.booksInYear >= 4) {
      nav.append(h('span', { class: 'cd-yr-books' }, `${table.booksInYear} books in ${table.activeYear}`));
    }
    monthsNav = nav;
    monthsCanvas = mCanvas;
    return nav;
  }

  function selectMonth(mk, { restoreFocus = false } = {}) {
    activeMonth = mk;
    editingDate = null;
    hoverDate = null;
    focusedKeyboardDate = null;
    pendingFocusRestore = restoreFocus;
    rebuild();
  }

  function selectYear(yr) {
    const lit = [...data.days.keys()].filter(d => d.startsWith(yr));
    selectMonth(lit.length ? lit.at(-1).slice(0, 7) : yr + '-12');
  }

  function stepMonth(delta) {
    if (!table || !table.multiMonth) return;
    const y = +table.activeMonth.slice(0, 4), m = +table.activeMonth.slice(5, 7);
    const d = new Date(Date.UTC(y, m - 1 + delta, 15));
    const next = `${d.getUTCFullYear()}-${String(d.getUTCMonth() + 1).padStart(2, '0')}`;
    if (next > table.today.slice(0, 7) && ![...data.days.keys()].some(k => k.startsWith(next))) return;
    const firstMonth = [...data.days.keys()].sort()[0]?.slice(0, 7);
    if (firstMonth && next < firstMonth) return;
    selectMonth(next, { restoreFocus: true });
  }

  function loadBookRemaining() {
    const cur = table?.currentBook;
    if (!cur || !A.get(cur.id)) { remaining = null; foreEdge = null; remainingForBook = null; return; }
    const saved = store.get('place.' + cur.id, null)?.book;
    if (Number.isFinite(saved)) cur.placeFrac = Math.max(0, Math.min(1, saved));
    const overallPace = pace(countedRows(data?.rows || [])) || table?.overallPace || null;
    const key = cur.id + ':' + (cur.lastRow?.chapter || '') + ':' + (cur.lastRow?.to || 0) + ':' + (cur.pace?.wpm || 0) + ':' + (overallPace?.wpm || 0) + ':' + (cur.rows?.length || 0) + ':' + (cur.placeFrac ?? '');
    if (remainingForBook === key) return;
    remainingForBook = key;
    openBook(cur.id).then(list => {
      if (dead || remainingForBook !== key) return;
      const w = A.get(cur.id);
      const model = createBookPageModel(w);
      const chapters = w?.anchorTexts?.length ? w.anchorTexts.map(id => A.get(id)).filter(Boolean) : list;
      if (!cur.rows?.length) {
        const ch = cur.lastRow?.chapter ? A.get(cur.lastRow.chapter) : null;
        if (ch && !cur.chapterTitle) cur.chapterTitle = ch.title || ch.short || ch.label || '';
        remaining = { remainingFrac: Math.max(0.14, 1 - cur.placeFrac), finished: cur.placeFrac >= 0.985, remainingPages: 0, remainingSeconds: 0 };
      } else {
        const bookPace = pace(countedRows(cur.rows)) || overallPace;
        remaining = bookRemaining(chapters, { ...cur, place: store.get('place.' + cur.id, null), pace: bookPace }, model);
      }
      const notes = (A.annotations || []).filter(a => a.workId === cur.id);
      foreEdge = buildBookForeEdge(chapters, cur.rows, notes, { id: cur.id, pages: model.total, spineColor: bookColor(cur.id), placeFrac: cur.placeFrac });
      const choice = w && lastLineChoice(w);
      if (remaining && (choice || through(w))) {
        remaining.finished = through(w);
        if (foreEdge) foreEdge.finished = remaining.finished;
      }
      if (lastLayout) repaintPointer(); else redrawStage();
    }).catch(() => {});
  }

  // Only fetch chapter metadata for books visible this month. The archive loads
  // chapter lists lazily, so a cold start may have no word counts yet.
  async function measureVisible(current) {
    const rows = current.candles.flatMap(c => c.rows);
    const missing = new Set(rows.filter(r => A.get(r.book) && !A.get(r.chapter)).map(r => r.book));
    if (!missing.size) return;
    await Promise.allSettled([...missing].map(openBook));
    if (dead || current !== table) return;
    for (const slot of current.candles) {
      const speed = dayPph({ rows: countedRows(slot.rows) });
      if (speed.measured) slot.widthRatio = Math.max(0, Math.min(1, (speed.pph - 12) / 56));
    }
    redrawStage();
  }

  function rebuild() {
    table = buildCandleTable(data, { month: activeMonth, active: activeLive });
    if (!table.empty) measureVisible(table);
    if (table.empty) {
      const open = findOpenBook();
      if (!open) {
        monthsNav = null; monthsCanvas = null;
        const undo = trash ? actionBtn('Step back', () => mutate('restore', { trash })) : null;
        page.replaceChildren(nothing('Your reading', h('a', { class: 'word', href: '#library' }, 'Choose a book'), undo));
        return;
      }
      table = {
        empty: false,
        mode: 'laid',
        heading: '',
        slots: [],
        candles: [],
        runs: [],
        months: [],
        years: [],
        multiMonth: false,
        currentBook: {
          id: open.work.id,
          rows: [],
          pace: null,
          lastRow: { chapter: open.chapterId, to: 0 },
          placeFrac: open.placeFrac,
          href: open.href,
          chapterTitle: open.chapterTitle,
        },
      };
    }

    activeMonth = table.activeMonth;
    if (!selectedDate || !table.candles.some(c => c.date === selectedDate)) {
      selectedDate = table.candles.at(-1)?.date || null;
    }

    const headRight = h('div', { class: 'cd-head-right' },
      trash ? actionBtn('Step back', () => mutate('restore', { trash }), { class: 'word cd-undo' }) : null,
      h('span', { class: 'cd-period' }, table.heading));

    const head = h('div', { class: 'yr-head cd-head' },
      h('h1', null, 'Your reading'),
      headRight);

    const ribbon = buildMonthRibbon();
    page.replaceChildren(...[head, stage, ribbon].filter(Boolean));

    loadBookRemaining();
    ensurePassages(table.candles.find(c => c.isToday) || table.candles.at(-1));
    if (stage.clientWidth > 0 && stage.clientHeight > 0) redrawStage();
    else {
      groupLayer.replaceChildren();
      flamesLayer.replaceChildren();
      ticksLayer.replaceChildren();
      calloutsLayer.replaceChildren();
      requestAnimationFrame(redrawStage);
    }
  }

  async function reload() {
    const res = await api('GET', '/api/reading/sessions');
    sessions = res.rows || [];
    activeLive = res.active || null;
    data = readingDays(countedRows(sessions), store.get('reading.days', {}));
    if (dead || !page.isConnected) return;
    rebuild();
    scheduleLiveRefresh();
  }

  function scheduleLiveRefresh() {
    clearInterval(liveTimer);
    liveTimer = null;
    if (activeLive && !dead) {
      liveTimer = setInterval(() => {
        if (document.visibilityState === 'visible' && !editingDate && !busy) {
          reload().catch(() => {});
        }
      }, 15000);
    }
  }

  function retry() {
    page.replaceChildren();
    return reload().catch(e => {
      if (dead) return;
      const undo = trash ? actionBtn('Step back', () => mutate('restore', { trash })) : null;
      page.append(nothing('Your reading', actionBtn('Try again', retry), undo));
      toast(e.message);
    });
  }

  const onDocClick = () => {
    if (!editingDate) return;
    editingDate = null;
    redrawStage();
  };
  page.addEventListener('click', onDocClick);

  resizeObs = new ResizeObserver(() => { if (!dead) redrawStage(); });
  resizeObs.observe(stage);
  const offTheme = on('theme', () => { if (!dead) requestAnimationFrame(redrawStage); });

  retry();

  return {
    focus() { (page.querySelector('.cd-hit[tabindex="0"], button, a'))?.focus(); },
    closeOne() {
      if (!editingDate) return false;
      const was = editingDate;
      editingDate = null;
      redrawStage();
      focusCandle(was);
      return true;
    },
    destroy() {
      dead = true;
      clearInterval(liveTimer);
      resizeObs?.disconnect();
      offTheme();
      page.removeEventListener('click', onDocClick);
    },
  };
}
