// Your reading — Candles on a table. Nothing from this page is put in the corpus.
import { A, api, openBook, openChapter } from '../archive.js';
import { on } from '../bus.js';
import { h } from '../dom.js';
import { hand } from '../hand.js';
import { nothing, toast } from '../pieces.js';
import { scale } from '../scale.js';
import { state } from '../state.js';
import { store } from '../store.js';
import { readingDays } from '../../reading/days.js';
import { bookRemaining, buildCandleTable, formatDuration } from '../../reading/candles-data.js';
import { flameSvg, renderCandlesCanvas } from '../../reading/candles-art.js';
import { wordsAt } from '../../studio/count.js';
import { textOf } from '../../reader/set.js';

const titleOf = id => A.get(id)?.short || A.get(id)?.title || 'A book no longer here';
const dateLong = key => new Date(key + 'T12:00:00').toLocaleDateString('en-GB', { day: 'numeric', month: 'long' });
const weekdayOf = key => new Date(key + 'T12:00:00').toLocaleDateString('en-GB', { weekday: 'long' });
const weekdayShort = key => new Date(key + 'T12:00:00').toLocaleDateString('en-GB', { weekday: 'short', day: 'numeric' });
const hourOf = iso => new Date(iso).toLocaleTimeString('en-US', { hour: 'numeric', minute: '2-digit' }).toLowerCase();
const plural = (n, one, many = one + 's') => `${n} ${n === 1 ? one : many}`;

async function resolvePassage(row) {
  if (!A.get(row.book)) return null;
  if (!A.get(row.chapter)) {
    try { await openBook(row.book); } catch { return null; }
  }
  const chapter = A.get(row.chapter);
  if (!chapter || chapter.workId !== row.book) return null;
  const chTitle = chapter.title || chapter.short || chapter.label || '';
  let a = null, b = null;
  if (row.words > 0 && row.to > row.from) {
    a = Math.floor(row.from / 250) + 1;
    b = Math.max(a, Math.ceil(row.to / 250));
    if (row.printed) {
      try {
        if (!A.isTextLoaded(row.chapter)) await openChapter(row.chapter);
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
      } catch {}
    }
  }
  const pages = a && b ? (a === b ? `page ${a}` : `pages ${a} to ${b}`) : '';
  return { chTitle, pages };
}

function cutOption(seconds) {
  if (seconds >= 2400) return { label: 'Cut 15 min', seconds: seconds - 900 };
  if (seconds >= 900) return { label: 'Cut 5 min', seconds: seconds - 300 };
  if (seconds >= 180) return { label: 'Half', seconds: Math.max(60, Math.round(seconds / 2)) };
  return null;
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
  let editingDate = null;
  let remaining = null;
  let remainingForBook = null;
  let busy = false;
  let trash = null;
  let lastLayout = null;
  let resizeObs = null;
  let liveTimer = null;
  let sentenceSeq = 0;
  let dead = false;
  const passageCache = new Map();

  function bookColor(id) {
    const cloth = A.get(id)?.spineColor || '#80674c';
    const ground = hand.hex2rgb(getComputedStyle(page).getPropertyValue('--ground'));
    const dark = hand.ratio(ground, [255, 255, 255]) > hand.ratio(ground, [0, 0, 0]);
    if (!dark) return cloth;
    const rgb = hand.hex2rgb(cloth);
    const mix = rgb.map(v => Math.round(v * 0.65 + 218 * 0.35));
    return `rgb(${mix[0]}, ${mix[1]}, ${mix[2]})`;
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
      await reload();
    } catch (e) {
      toast(e.message);
    } finally {
      busy = false;
    }
  }

  function describeCandle(slot) {
    const books = [...slot.day.books.keys()].map(titleOf).join(', ');
    const pauses = slot.notches.length ? `, ${slot.notches.length === 1 ? 'paused once' : `paused ${slot.notches.length} times`}` : '';
    const pages = slot.pages >= 1 ? `, ${plural(Math.round(slot.pages), 'page')}` : '';
    return `${weekdayOf(slot.date)} ${dateLong(slot.date)} · ${books} · ${formatDuration(slot.seconds, { long: true })}${pages}${pauses}`;
  }

  // ---------- Evening sentence (shown when pointing at or selecting a candle) ----------
  const sentenceHost = h('div', { class: 'cd-sentence', 'aria-live': 'polite' });

  function renderSentence(slot) {
    const seq = ++sentenceSeq;
    if (!slot) {
      if (!table || table.empty) { sentenceHost.replaceChildren(); return; }
      const backMonth = table.lastCandleOverall?.slice(0, 7);
      const backLabel = backMonth ? new Date(backMonth + '-15T12:00:00').toLocaleDateString('en-GB', { month: 'long' }) : '';
      sentenceHost.replaceChildren(
        h('p', { class: 'cd-line cd-silent' },
          `${table.heading} — no evenings read.`,
          backMonth && backMonth !== table.activeMonth
            ? [' ', actionBtn(`Return to ${backLabel}`, () => selectMonth(backMonth))]
            : null)
      );
      return;
    }

    // Group sittings by book in reading order for a natural human sentence
    const byBook = [];
    for (const row of slot.rows) {
      let grp = byBook.find(g => g.book === row.book);
      if (!grp) { grp = { book: row.book, rows: [] }; byBook.push(grp); }
      grp.rows.push(row);
    }
    // Synthesize combined span when multiple sittings on the same evening were in the same chapter
    const spanRowOf = (grp) => {
      const last = grp.rows.at(-1);
      const sameCh = grp.rows.filter(r => r.chapter === last.chapter && r.words > 0);
      if (sameCh.length <= 1) return last;
      const from = Math.min(...sameCh.map(r => r.from));
      const to = Math.max(...sameCh.map(r => r.to));
      return { ...last, id: `${last.id}:${from}-${to}`, from, to, words: Math.max(0, to - from) };
    };
    const spanRows = byBook.map(spanRowOf);

    const paintLine = (passages) => {
      if (seq !== sentenceSeq || dead) return;
      const parts = [];
      parts.push(h('span', { class: 'cd-s-date' }, dateLong(slot.date)));
      parts.push(' — ');
      byBook.forEach((grp, idx) => {
        if (idx > 0) parts.push(idx === byBook.length - 1 ? ', and ' : ', ');
        const span = spanRows[idx];
        const name = titleOf(grp.book);
        const link = A.get(grp.book)
          ? h('a', { class: 'cd-s-book', href: '#reader/' + encodeURIComponent(span.chapter) }, name)
          : h('span', { class: 'cd-s-book' }, name);
        parts.push(link);
        const info = passages.get(span.id);
        if (info?.chTitle && byBook.length === 1) parts.push(`, ${info.chTitle}`);
        if (info?.pages) parts.push(`, ${info.pages}`);
        else {
          const pg = Math.round(grp.rows.reduce((n, r) => n + (r.pages || r.words / 250), 0));
          if (pg >= 1) parts.push(`, ${plural(pg, 'page')}`);
        }
      });
      parts.push(` · ${formatDuration(slot.seconds, { long: true })}`);
      const notes = [];
      if (slot.pphMeasured && slot.words >= 120) notes.push(`${slot.pph} pages an hour`);
      if (slot.notches.length === 1) notes.push('got up once');
      else if (slot.notches.length > 1) notes.push(`got up ${slot.notches.length} times`);
      if (slot.burning && slot.live) notes.push('burning now');
      if (notes.length) parts.push(h('span', { class: 'cd-s-meta' }, ` (${notes.join(' · ')})`));
      sentenceHost.replaceChildren(h('p', { class: 'cd-line' }, ...parts));
    };

    // Paint immediately with cached/known values, then enrich with exact chapter/page range
    const initial = new Map();
    for (const span of spanRows) {
      if (passageCache.has(span.id)) initial.set(span.id, passageCache.get(span.id));
    }
    paintLine(initial);

    const missing = spanRows.filter(r => !passageCache.has(r.id));
    if (missing.length) {
      Promise.all(missing.map(async row => {
        const res = await resolvePassage(row);
        passageCache.set(row.id, res);
        return [row.id, res];
      })).then(entries => {
        const merged = new Map(initial);
        for (const [id, res] of entries) merged.set(id, res);
        paintLine(merged);
      }).catch(() => {});
    }
  }

  // ---------- Stage (Canvas + Interactive Overlay + Direct-on-Candle Correction) ----------
  const stage = h('div', { class: 'cd-stage' });
  const canvas = h('canvas', { class: 'cd-canvas', 'aria-hidden': 'true' });
  const overlay = h('div', { class: 'cd-overlay' });
  stage.append(canvas, overlay);

  function buildPopover(candle, layout) {
    const { slot } = candle;
    const pop = h('div', {
      class: 'cd-pop',
      role: 'dialog',
      'aria-label': `Correct ${dateLong(slot.date)}`,
      onclick: e => e.stopPropagation(),
    });
    pop.append(h('div', { class: 'cd-pop-head' },
      h('span', null, `${dateLong(slot.date)} · ${formatDuration(slot.seconds)}`),
      h('button', {
        type: 'button', class: 'cd-pop-close', 'aria-label': 'Close',
        onclick: () => { editingDate = null; redrawStage(); focusCandle(slot.date); },
      }, '×')));

    const list = h('div', { class: 'cd-pop-rows' });
    for (const row of slot.rows) {
      if (row.live) continue;
      const cut = cutOption(row.seconds);
      const actions = h('div', { class: 'cd-pop-acts' });
      if (cut) {
        actions.append(actionBtn(cut.label, () => mutate('trim', { id: row.id, seconds: cut.seconds }), {
          'aria-label': `${cut.label} from ${titleOf(row.book)} at ${hourOf(row.start)}`,
        }));
      }
      actions.append(actionBtn('Remove', () => mutate('remove', { id: row.id }), {
        class: 'word cd-danger',
        'aria-label': `Remove ${titleOf(row.book)} at ${hourOf(row.start)}`,
      }));
      if (A.get(row.book)) {
        actions.append(h('a', { class: 'word cd-open', href: '#reader/' + encodeURIComponent(row.chapter) }, 'Open'));
      }
      list.append(h('div', { class: 'cd-pop-row' },
        h('div', { class: 'cd-pop-meta' },
          h('strong', null, titleOf(row.book)),
          h('span', null, `${hourOf(row.start)} · ${formatDuration(row.seconds)}`)),
        actions));
    }
    pop.append(list);

    // Position right beside/above the candle, clamped inside the stage
    const popW = Math.min(300, Math.max(230, layout.W * 0.24));
    const preferRight = candle.x < layout.W * 0.56;
    let left = preferRight ? candle.x + candle.w / 2 + 16 : candle.x - candle.w / 2 - popW - 16;
    left = Math.max(12, Math.min(layout.W - popW - 12, left));
    const estH = 54 + slot.rows.length * 56;
    let top = Math.round(candle.topY - 12);
    if (top + estH > layout.H - 12) top = Math.max(10, layout.H - estH - 12);
    if (top < 10) top = 10;
    pop.style.left = Math.round(left) + 'px';
    pop.style.top = Math.round(top) + 'px';
    pop.style.width = Math.round(popW) + 'px';
    return pop;
  }

  function focusCandle(date) {
    overlay.querySelector(`.cd-hit[data-date="${date}"]`)?.focus();
  }

  function selectCandle(date, { focus = false, openEdit = false } = {}) {
    selectedDate = date;
    if (openEdit) editingDate = editingDate === date ? null : date;
    else editingDate = null;
    redrawStage();
    const slot = table?.candles.find(c => c.date === date) || null;
    renderSentence(slot);
    if (openEdit && editingDate) {
      overlay.querySelector('.cd-pop button, .cd-pop a')?.focus();
    } else if (focus) {
      focusCandle(date);
    }
  }

  function redrawStage() {
    if (!table || table.empty || !stage.isConnected) return;
    const rendered = renderCandlesCanvas(canvas, stage, {
      table,
      themeId: state.theme,
      night: state.light === 'night',
      u: scale,
      remaining,
      bookColorFn: bookColor,
      hoverDate,
      selectedDate,
    });
    if (!rendered) return;
    const { layout } = rendered;
    lastLayout = layout;
    const focusedDate = overlay.contains(document.activeElement) ? document.activeElement.dataset?.date || null : null;

    overlay.replaceChildren();

    // 1. Day labels neatly along the front edge of the table
    const ticks = h('div', { class: 'cd-ticks', 'aria-hidden': 'true' });
    const totalSlots = table.slots.length;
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
        const focused = s.date === (hoverDate || selectedDate);
        if (focused || dayNum === 1 || dayNum % 5 === 0 || dayNum === totalSlots) {
          label = String(dayNum);
        }
      }
      if (!label) continue;
      const isActive = s.date === (hoverDate || selectedDate);
      ticks.append(h('span', {
        class: 'cd-tick' + (isActive ? ' is-on' : '') + (!s.day ? ' is-empty' : ''),
        style: { left: x + 'px', top: (layout.tableY + layout.tableThickness + 8) + 'px' },
      }, label));
    }
    overlay.append(ticks);

    // 2. Interactive candle hit buttons + live SVG flame on today's burning candle
    const group = h('div', { class: 'cd-group', role: 'group', 'aria-label': 'Reading candles' });
    const dates = layout.candles.map(c => c.slot.date);
    const activeTargetDate = dates.includes(selectedDate) ? selectedDate : dates.at(-1);

    for (const c of layout.candles) {
      const { slot } = c;
      const isSelected = slot.date === activeTargetDate;
      const hitW = Math.max(28, Math.round(c.w + 10));
      const hitTop = Math.max(4, Math.round(c.wickY - (slot.burning ? 34 : 14)));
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
        onpointerenter() {
          if (editingDate) return;
          hoverDate = slot.date;
          renderSentence(slot);
          renderCandlesCanvas(canvas, stage, {
            table, themeId: state.theme, night: state.light === 'night',
            u: scale, remaining, bookColorFn: bookColor, hoverDate, selectedDate,
          });
        },
        onpointerleave() {
          if (editingDate) return;
          if (hoverDate === slot.date) {
            hoverDate = null;
            const sel = table.candles.find(x => x.date === selectedDate) || table.candles.at(-1);
            renderSentence(sel || null);
            renderCandlesCanvas(canvas, stage, {
              table, themeId: state.theme, night: state.light === 'night',
              u: scale, remaining, bookColorFn: bookColor, hoverDate, selectedDate,
            });
          }
        },
        onfocus() {
          if (editingDate) return;
          selectedDate = slot.date;
          renderSentence(slot);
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
      group.append(btn);

      // Living flame SVG right above today's burning wick (breathing via CSS; still under reduced motion)
      if (slot.burning) {
        const fw = Math.round((table.mode === 'single' ? 28 : 20) * scale);
        const fh = Math.round(fw * 34 / 24);
        const fl = h('span', {
          class: 'cd-flame',
          'aria-hidden': 'true',
          html: flameSvg(state.theme),
          style: {
            left: Math.round(c.x - fw / 2) + 'px',
            top: Math.round(c.wickY - fh + 4 * scale) + 'px',
            width: fw + 'px',
            height: fh + 'px',
          },
        });
        overlay.append(fl);
      }
    }
    overlay.append(group);

    // 3. Plain-word annotations — each standing where it belongs, never in a dashboard row
    const callouts = h('div', { class: 'cd-callouts' });

    // (a) Today's duration & pages right beside today's burning candle
    const todayCandle = layout.candles.find(c => c.slot.isToday) || (table.mode === 'single' ? layout.candles[0] : null);
    // (b) Active streak right along the luminous streak thread (or longest run if no active streak on this table)
    const activeRun = table.runs.find(r => r.active && r.length >= 2)
      || (table.activeChain?.dates.length >= 2 && todayCandle ? { members: [todayCandle.slot], length: table.activeChain.dates.length, active: true } : null)
      || table.runs.find(r => r.longest && r.length >= 2);

    const todayPages = todayCandle ? Math.round(todayCandle.slot.pages) : 0;
    const todayText = todayCandle
      ? `${formatDuration(todayCandle.slot.seconds)}${todayCandle.slot.isToday ? ' today' : ''}${todayPages >= 1 ? ` · ${plural(todayPages, 'page')}` : ''}`
      : '';
    const streakText = activeRun
      ? (activeRun.active ? `${activeRun.length} days in a row` : `Longest · ${activeRun.length} days in a row`)
      : '';

    // Check if today's label and the streak label belong near the same spot; if so, stack them cleanly as one voice
    const flameClear = (table.mode === 'single' ? 86 : 64) * scale;
    if (todayCandle && streakText && activeRun?.active) {
      const runCandles = activeRun.members.map(m => layout.candles.find(c => c.slot.date === m.date)).filter(Boolean);
      const midX = runCandles.length ? (runCandles[0].x + runCandles.at(-1).x) / 2 : todayCandle.x;
      const topOfRun = Math.min(...(runCandles.length ? runCandles : [todayCandle]).map(c => c.wickY));
      const prevCandle = runCandles.length >= 2 ? runCandles.at(-2) : null;
      const leftTaller = prevCandle && prevCandle.wickY < todayCandle.wickY - 20 * scale;
      const sameSpot = Math.abs(midX - todayCandle.x) < 220 * scale || leftTaller;
      if (sameSpot) {
        const anchorX = leftTaller ? midX : todayCandle.x;
        const lx = Math.max(layout.tableLeft + 100, Math.min(layout.candleRight - 96 * scale, anchorX));
        const ly = Math.max(6, topOfRun - (todayCandle.slot.burning && !leftTaller ? 84 : 68) * scale);
        callouts.append(h('div', { class: 'cd-note cd-note-today cd-center', style: { left: Math.round(lx) + 'px', top: Math.round(ly) + 'px' } },
          h('div', { class: 'cd-note-streak' }, streakText),
          h('div', { class: 'cd-note-time' }, todayText)));
      } else {
        const sx = Math.max(layout.tableLeft + 90, Math.min(layout.candleRight - 140 * scale, midX));
        const sy = Math.max(6, topOfRun - 52 * scale);
        callouts.append(h('div', { class: 'cd-note cd-note-streak-only cd-center', style: { left: Math.round(sx) + 'px', top: Math.round(sy) + 'px' } }, streakText));

        const tx = Math.max(layout.tableLeft + 95, Math.min(layout.candleRight - 90 * scale, todayCandle.x));
        const ty = Math.max(6, todayCandle.wickY - flameClear);
        callouts.append(h('div', { class: 'cd-note cd-note-today cd-center', style: { left: Math.round(tx) + 'px', top: Math.round(ty) + 'px' } },
          h('div', { class: 'cd-note-time' }, todayText)));
      }
    } else {
      if (todayCandle && todayText) {
        const lx = Math.max(layout.tableLeft + 95, Math.min(layout.candleRight - 90 * scale, todayCandle.x));
        const ly = Math.max(6, todayCandle.wickY - (todayCandle.slot.burning ? flameClear : 46 * scale));
        callouts.append(h('div', { class: 'cd-note cd-note-today cd-center', style: { left: Math.round(lx) + 'px', top: Math.round(ly) + 'px' } },
          h('div', { class: 'cd-note-time' }, todayText)));
      }
      if (streakText && activeRun) {
        const runCandles = activeRun.members.map(m => layout.candles.find(c => c.slot.date === m.date)).filter(Boolean);
        if (runCandles.length) {
          const midX = (runCandles[0].x + runCandles.at(-1).x) / 2;
          const topY = Math.min(...runCandles.map(c => c.wickY));
          const sx = Math.max(layout.tableLeft + 100, Math.min(layout.candleRight - 100 * scale, midX));
          const sy = Math.max(6, topY - 48 * scale);
          callouts.append(h('div', { class: 'cd-note cd-note-streak-only cd-center', style: { left: Math.round(sx) + 'px', top: Math.round(sy) + 'px' } }, streakText));
        }
      }
    }

    // (c) The book lying at the table's end + what is left of it + reading pace
    if (layout.book && table.currentBook) {
      const b = layout.book;
      const cur = table.currentBook;
      const bookExists = Boolean(A.get(cur.id));
      const href = '#reader/' + encodeURIComponent(cur.lastRow.chapter || cur.id);
      const bookName = titleOf(cur.id);

      // Clickable hit area over the resting book and unburnt wax column
      if (bookExists) {
        const hitRight = b.waxX + b.waxW / 2 + 6;
        callouts.append(h('a', {
          class: 'cd-book-hit',
          href,
          'aria-label': `Continue reading ${bookName}`,
          style: {
            left: Math.round(b.x - 6) + 'px',
            top: Math.round(b.waxTopY - 12) + 'px',
            width: Math.round(hitRight - (b.x - 6)) + 'px',
            height: Math.round(b.tableY - b.waxTopY + 18) + 'px',
          },
        }));
      }

      // Plain words resting neatly beneath the book at the table's end
      const leftLines = [];
      if (remaining) {
        if (remaining.finished) {
          leftLines.push('Finished');
        } else {
          const timePart = remaining.remainingSeconds ? `${formatDuration(remaining.remainingSeconds)} left` : '';
          const pagesPart = remaining.remainingPages ? `${plural(remaining.remainingPages, 'page')}${timePart ? '' : ' left'}` : '';
          leftLines.push([timePart, pagesPart].filter(Boolean).join(' · '));
        }
      }
      const p = cur.pace;
      const paceLine = p ? `${p.pph} pages an hour · ${p.wpm} words a minute` : '';

      const boxW = Math.max(b.w + b.waxW + 80, 270);
      const boxLeft = Math.max(layout.candleRight + 6, Math.min(layout.W - boxW - 12, Math.round(b.cx - boxW / 2)));
      const boxTop = Math.round(layout.tableY + layout.tableThickness + 10);

      callouts.append(h('div', {
        class: 'cd-book-info',
        style: { left: boxLeft + 'px', top: boxTop + 'px', width: boxW + 'px' },
      },
      bookExists
        ? h('a', { class: 'cd-book-title', href }, bookName)
        : h('div', { class: 'cd-book-title' }, bookName),
      leftLines[0] ? h('div', { class: 'cd-book-left' }, leftLines[0]) : null,
      paceLine ? h('div', { class: 'cd-book-pace' }, paceLine) : null));
    }

    overlay.append(callouts);

    // 4. Direct-on-candle correction popover (when a candle is pressed)
    if (editingDate) {
      const candle = layout.candles.find(c => c.slot.date === editingDate);
      if (candle) overlay.append(buildPopover(candle, layout));
    } else if (focusedDate) {
      overlay.querySelector(`.cd-hit[data-date="${focusedDate}"]`)?.focus({ preventScroll: true });
    }
  }

  // ---------- Quiet month ribbon at the foot (only when reading spans > 1 month) ----------
  function buildMonthRibbon() {
    if (!table || !table.multiMonth) return null;
    const nav = h('nav', { class: 'cd-months', 'aria-label': 'Months' });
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
      const stub = m.seconds > 0
        ? h('span', { class: 'cd-m-wax', 'aria-hidden': 'true', style: { height: Math.round(4 + m.ratio * 18) + 'px' } })
        : h('span', { class: 'cd-m-gap', 'aria-hidden': 'true' });
      strip.append(h('button', {
        type: 'button',
        class: 'cd-m-btn' + (m.active ? ' is-on' : '') + (m.seconds === 0 ? ' is-silent' : ''),
        'aria-pressed': String(m.active),
        'aria-label': aria,
        onclick: () => selectMonth(m.key),
      }, stub, h('span', { class: 'cd-m-name' }, m.short)));
    }
    nav.append(strip);
    if (yIdx + 1 < table.years.length) {
      nav.append(actionBtn(table.years[yIdx + 1] + ' ›', () => selectYear(table.years[yIdx + 1]), { class: 'word cd-yr-step' }));
    }
    if (table.booksInYear >= 4) {
      nav.append(h('span', { class: 'cd-yr-books' }, `${table.booksInYear} books in ${table.activeYear}`));
    }
    return nav;
  }

  function selectMonth(mk) {
    activeMonth = mk;
    editingDate = null;
    hoverDate = null;
    rebuild();
  }

  function selectYear(yr) {
    // Jump to the latest lit month in that year, or December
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
    selectMonth(next);
  }

  // Load real chapter word counts for the book at the table's end so its unburnt wax is 100% honest
  function loadBookRemaining() {
    const cur = table?.currentBook;
    if (!cur || !A.get(cur.id)) { remaining = null; remainingForBook = null; return; }
    const key = cur.id + ':' + (cur.lastRow?.chapter || '') + ':' + (cur.lastRow?.to || 0) + ':' + (cur.pace?.wpm || 0);
    if (remainingForBook === key) return;
    remainingForBook = key;
    openBook(cur.id).then(list => {
      if (dead || remainingForBook !== key) return;
      const w = A.get(cur.id);
      const chapters = w?.anchorTexts?.length ? w.anchorTexts.map(id => A.get(id)).filter(Boolean) : list;
      remaining = bookRemaining(chapters, cur);
      redrawStage();
    }).catch(() => {});
  }

  function rebuild() {
    table = buildCandleTable(data, { month: activeMonth, active: activeLive });
    if (table.empty) {
      const undo = trash ? actionBtn('Step back', () => mutate('restore', { trash })) : null;
      const clearBrief = data.brief.length
        ? actionBtn('Clear brief visits', () => mutate('remove', { all: true }))
        : null;
      page.replaceChildren(nothing('Your reading', h('a', { class: 'word', href: '#library' }, 'Choose a book'), undo, clearBrief));
      return;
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
    page.replaceChildren(...[head, stage, sentenceHost, ribbon].filter(Boolean));

    loadBookRemaining();
    const initialSlot = table.candles.find(c => c.date === selectedDate) || null;
    renderSentence(initialSlot);
    requestAnimationFrame(redrawStage);
  }

  async function reload() {
    const res = await api('GET', '/api/reading/sessions');
    sessions = res.rows || [];
    activeLive = res.active || null;
    data = readingDays(sessions, store.get('reading.days', {}));
    if (dead || !page.isConnected) return;
    rebuild();
    scheduleLiveRefresh();
  }

  function scheduleLiveRefresh() {
    clearInterval(liveTimer);
    liveTimer = null;
    // Only poll softly when a book is actively open & burning in another window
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

  // Close popover when clicking bare table space
  const onDocClick = () => {
    if (!editingDate) return;
    editingDate = null;
    redrawStage();
  };
  page.addEventListener('click', onDocClick);

  // Redraw canvas cleanly on resize or theme/light change
  resizeObs = new ResizeObserver(() => { if (!dead) redrawStage(); });
  resizeObs.observe(stage);
  const offTheme = on('theme', () => { if (!dead) requestAnimationFrame(redrawStage); });

  ctx.onKey(['Escape'], () => {
    if (editingDate) {
      const was = editingDate;
      editingDate = null;
      redrawStage();
      focusCandle(was);
      return;
    }
    return ctx.back();
  });

  retry();

  return {
    focus() { (page.querySelector('.cd-hit[tabindex="0"], button, a'))?.focus(); },
    destroy() {
      dead = true;
      clearInterval(liveTimer);
      resizeObs?.disconnect();
      offTheme();
      page.removeEventListener('click', onDocClick);
    },
  };
}
