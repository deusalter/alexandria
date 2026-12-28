// Your reading — The Line You Read.
// Pure typography: the opening and closing words of every sitting you read,
// set in each book's own face, sized by time, tracked by pace, inked by hour,
// sinking to a hairline across days without reading.
import { A, api } from '../archive.js';
import { h, twin } from '../dom.js';
import { hand } from '../hand.js';
import { nothing, toast } from '../pieces.js';
import { go } from '../router.js';
import { store } from '../store.js';
import { pace, readingDays, sum } from '../../reading/days.js';
import {
  blindWidth,
  bookFace,
  buildDayLines,
  buildYearMonths,
  formatDate,
  formatHour,
  hourBand,
  lineScale,
  missedDaysBetween,
  MONTH_NAMES,
  plainDuration,
  plainPages,
  sittingHref,
  sittingWpm,
  sizeScale,
  timeLeftInBook,
  totalPages,
  trackingFor,
  trimChoices,
} from '../../reading/line.js';

const bookTitle = id => A.get(id)?.short || A.get(id)?.title || 'A book no longer here';
const wordBtn = (label, fn, attrs = {}) => h('button', { type: 'button', class: 'word', ...attrs, onclick: fn }, label);

export function mount(main, _route, ctx) {
  const page = h('div', { class: 'page even scroller yr-page' });
  main.append(page);

  const ground = hand.hex2rgb(getComputedStyle(page).getPropertyValue('--ground'));
  const dark = hand.ratio(ground, [255, 255, 255]) > hand.ratio(ground, [0, 0, 0]);
  page.classList.toggle('is-dark', dark);

  let sessions = [];
  let snippets = {};
  let booksMeta = {};
  let data = null;
  let year = null;
  let zoomedMonth = null;
  let filterBook = null;
  let openSittingId = null;
  let focusedSittingId = null;
  let hoveredSittingId = null;
  let showRules = false;
  let showManage = false;
  let busy = false;
  let trash = null;
  let hasEntered = false;

  const rowById = new Map();
  let currentScale = 'year';
  let marginFocusEl = null;
  let slipEl = null;

  function isClosed(row) {
    const s = snippets[row.id];
    return Boolean(s?.closed || booksMeta[row.book]?.closed);
  }

  function isMissing(row) {
    const s = snippets[row.id];
    return Boolean(s?.missing || booksMeta[row.book]?.missing || !A.get(row.book));
  }

  function sittingAriaLabel(row) {
    const closed = isClosed(row);
    const when = formatDate(row.date || row.start.slice(0, 10), { weekday: true }) + ' at ' + formatHour(row.start);
    const dur = plainDuration(row.seconds);
    if (closed) return `Private book · ${when} · ${dur}`;
    return `${bookTitle(row.book)} · ${when} · ${dur}`;
  }

  function undoBtn() {
    if (!trash) return null;
    return wordBtn('Step back', () => mutate('restore', { trash }), { class: 'word tl-undo' });
  }

  async function mutate(op, body) {
    if (busy) return;
    busy = true;
    try {
      const result = await api('POST', '/api/reading/sessions/' + op, body);
      trash = op === 'restore' ? null : result.trash;
      if (result.incomplete) toast('Some readings could not be changed. Step back to restore the others.', 10000);
      else if (op === 'remove') toast('Moved to the trash.');
      else if (op === 'trim') toast('Sitting shortened.');
      else toast('Reading restored.');
      if (!page.isConnected) return;
      openSittingId = null;
      showManage = false;
      await load();
      (page.querySelector('.tl-undo, .tl-sit[tabindex="0"], .nothing a, .nothing button'))?.focus();
    } catch (e) {
      toast(e.message);
    } finally {
      busy = false;
    }
  }

  function closeSlip() {
    if (slipEl) { slipEl.remove(); slipEl = null; }
    const prev = openSittingId;
    openSittingId = null;
    for (const el of page.querySelectorAll('.tl-sit.is-open')) {
      el.classList.remove('is-open');
      el.setAttribute('aria-expanded', 'false');
    }
    if (prev) page.querySelector(`.tl-sit[data-id="${CSS.escape(prev)}"]`)?.focus();
  }

  function renderGloss(row) {
    if (!marginFocusEl) return;
    if (!row) { marginFocusEl.replaceChildren(); return; }
    const s = snippets[row.id] || {};
    const closed = isClosed(row);
    const missing = isMissing(row);
    const face = closed ? 'var(--f-text)' : bookFace(row.book, store);
    const href = !missing ? sittingHref(row, s) : null;
    const bookRows = data.books.get(row.book)?.rows || [row];
    const wpm = sittingWpm(row);
    const pph = wpm && row.words > 0 ? Math.round((row.pages || row.words / 250) / (row.seconds / 3600)) : null;
    const pagesText = s.pageLabel || plainPages(row.pages || row.words / 250);
    const remWords = Number.isFinite(s.remainingWords) ? s.remainingWords : booksMeta[row.book]?.remainingWords;
    const leftText = !missing ? timeLeftInBook(remWords, bookRows, data.rows) : '';
    const dateKey = row._dayDate || row.start.slice(0, 10);

    const heading = closed
      ? h('div', { class: 'tl-gloss-book is-private' }, 'Private book')
      : href
        ? h('a', { class: 'tl-gloss-book', href, style: { fontFamily: face } }, bookTitle(row.book))
        : h('div', { class: 'tl-gloss-book', style: { fontFamily: face } }, bookTitle(row.book));

    const whenLine = h('div', { class: 'tl-gloss-when', 'data-hour': hourBand(row.start) },
      formatDate(dateKey, { weekday: true }), ' · ', formatHour(row.start));

    const whereParts = [];
    if (!closed && s.chapterTitle) whereParts.push(s.chapterTitle);
    if (pagesText) whereParts.push(pagesText);
    if (row.kind === 'listen') whereParts.push('listening');
    else if (row.kind === 'aside') whereParts.push('with notes');

    const quoteEl = (currentScale === 'year' && !closed && (s.open || s.close))
      ? h('p', { class: 'tl-gloss-quote', style: { fontFamily: face }, dir: 'auto' },
          s.open || '',
          s.open && s.close ? h('span', { class: 'tl-bridge', 'aria-hidden': 'true' }, ' … ') : null,
          s.close || '')
      : null;

    const measureParts = [plainDuration(row.seconds)];
    if (wpm) measureParts.push(wpm + ' words a minute');
    if (pph && pph > 0) measureParts.push(pph + ' pages an hour');

    const isPreview = Boolean(hoveredSittingId && hoveredSittingId !== (openSittingId || focusedSittingId));
    marginFocusEl.classList.toggle('is-preview', isPreview);
    marginFocusEl.replaceChildren(...[
      heading,
      whenLine,
      whereParts.length ? h('div', { class: 'tl-gloss-where' }, whereParts.join(' · ')) : null,
      quoteEl,
      h('div', { class: 'tl-gloss-measure' }, measureParts.join(' · ')),
      leftText ? h('div', { class: 'tl-gloss-left' }, leftText) : null,
    ].filter(Boolean));
  }

  function activeRow() {
    const id = hoveredSittingId || openSittingId || focusedSittingId;
    if (id && rowById.has(id)) return rowById.get(id);
    return [...rowById.values()].at(-1) || null;
  }

  function updateFocusVisuals() {
    const id = hoveredSittingId || openSittingId || focusedSittingId;
    const active = id ? rowById.get(id) : null;
    for (const el of page.querySelectorAll('.tl-sit')) {
      const same = el.dataset.id === id;
      const sameBook = filterBook ? el.dataset.book === filterBook : false;
      el.classList.toggle('is-active', same);
      el.classList.toggle('is-dim', Boolean(filterBook) && !sameBook);
    }
    renderGloss(active || [...rowById.values()].at(-1) || null);
  }

  function openSlipFor(row, anchorEl) {
    if (openSittingId === row.id) { closeSlip(); return; }
    if (slipEl) { slipEl.remove(); slipEl = null; }
    for (const el of page.querySelectorAll('.tl-sit.is-open')) {
      el.classList.remove('is-open');
      el.setAttribute('aria-expanded', 'false');
    }

    openSittingId = row.id;
    focusedSittingId = row.id;
    anchorEl.classList.add('is-open');
    anchorEl.setAttribute('aria-expanded', 'true');
    updateFocusVisuals();

    const s = snippets[row.id] || {};
    const closed = isClosed(row);
    const missing = isMissing(row);
    const href = !missing ? sittingHref(row, s) : null;
    const trims = trimChoices(row, data.rows);
    const bookCount = [...rowById.values()].filter(r => r.book === row.book).length;

    const actions = h('div', { class: 'tl-slip-actions' });
    if (href) {
      actions.append(h('a', { class: 'tl-slip-open', href },
        closed ? 'Open there' : ['Open ', h('em', { style: { fontFamily: bookFace(row.book, store) } }, bookTitle(row.book))]));
    }
    if (bookCount > 1 && !closed) {
      const filtered = filterBook === row.book;
      actions.append(wordBtn(filtered ? 'All books' : 'Only this book', () => {
        filterBook = filtered ? null : row.book;
        openSittingId = null;
        render();
      }, { class: 'word tl-slip-btn' }));
    }

    const fixRow = h('div', { class: 'tl-slip-fix' },
      trims.map(choice => wordBtn(choice.label, () => mutate('trim', { id: row.id, seconds: choice.seconds }), { class: 'word tl-slip-btn' })),
      wordBtn('Remove', () => mutate('remove', { id: row.id }), {
        class: 'word tl-slip-btn tl-slip-remove',
        'aria-label': 'Remove this sitting · ' + sittingAriaLabel(row),
      }),
    );

    const meta = [
      formatDate(row._dayDate || row.start.slice(0, 10), { shortMonth: true }),
      formatHour(row.start),
      plainDuration(row.seconds, true),
    ];
    if (!closed && s.pageLabel) meta.push(s.pageLabel);

    slipEl = h('div', { class: 'tl-slip', role: 'dialog', 'aria-label': 'This sitting' },
      h('div', { class: 'tl-slip-meta' }, meta.join(' · ')),
      actions.childNodes.length ? actions : null,
      fixRow,
    );

    // Anchor cleanly within the page container right beside the pressed sitting.
    page.append(slipEl);
    const pageRect = page.getBoundingClientRect();
    const rects = anchorEl.getClientRects();
    const anchorRect = rects.length ? rects[0] : anchorEl.getBoundingClientRect();
    const lastRect = rects.length ? rects[rects.length - 1] : anchorRect;
    const slipRect = slipEl.getBoundingClientRect();
    let left = anchorRect.left - pageRect.left + page.scrollLeft;
    const maxLeft = page.scrollLeft + page.clientWidth - slipRect.width - 24;
    left = Math.max(page.scrollLeft + 24, Math.min(left, maxLeft));
    let top = lastRect.bottom - pageRect.top + page.scrollTop + 6;
    if (lastRect.bottom + slipRect.height + 20 > pageRect.bottom && anchorRect.top - slipRect.height - 12 > pageRect.top) {
      top = anchorRect.top - pageRect.top + page.scrollTop - slipRect.height - 6;
    }
    slipEl.style.left = Math.round(left) + 'px';
    slipEl.style.top = Math.round(top) + 'px';
    (slipEl.querySelector('a, button'))?.focus();
  }

  function makeSittingNode(row, scale, indexInView, isFirstFocusable) {
    const s = snippets[row.id] || {};
    const closed = isClosed(row);
    const missing = isMissing(row);
    const { track, word } = trackingFor(row);
    const sz = sizeScale(row.seconds);
    const band = hourBand(row.start);
    const dense = scale === 'year';

    const openText = dense ? (s.openShort || s.open || '') : (s.open || s.openShort || '');
    const closeText = dense ? (s.closeShort || s.close || '') : (s.close || s.closeShort || '');
    const showBlind = closed || missing || (!openText && !closeText);

    const btn = h('button', {
      type: 'button',
      class: 'tl-sit'
        + (row.kind === 'listen' ? ' is-listen' : '')
        + (row.kind === 'aside' ? ' is-aside' : '')
        + (showBlind ? ' is-blind' : '')
        + (filterBook && filterBook !== row.book ? ' is-dim' : '')
        + (openSittingId === row.id ? ' is-open' : ''),
      'data-id': row.id,
      'data-book': row.book,
      'data-date': row._dayDate,
      'data-hour': band,
      'aria-label': sittingAriaLabel(row),
      'aria-expanded': String(openSittingId === row.id),
      tabindex: isFirstFocusable ? '0' : '-1',
      style: {
        fontFamily: showBlind ? 'var(--f-text)' : bookFace(row.book, store),
        '--sit-size': String(sz),
        '--sit-track': track,
        '--sit-word': word,
      },
      onpointerenter() {
        if (openSittingId) return;
        hoveredSittingId = row.id;
        updateFocusVisuals();
      },
      onpointerleave() {
        if (hoveredSittingId === row.id) {
          hoveredSittingId = null;
          updateFocusVisuals();
        }
      },
      onfocus() {
        focusedSittingId = row.id;
        updateFocusVisuals();
      },
      onclick(e) {
        e.stopPropagation();
        if (e.metaKey || e.ctrlKey) {
          const href = !missing ? sittingHref(row, s) : null;
          if (href) { go(href); return; }
        }
        openSlipFor(row, btn);
      },
      ondblclick(e) {
        e.stopPropagation();
        const href = !missing ? sittingHref(row, s) : null;
        if (href) go(href);
      },
      onkeydown(e) {
        if (e.key === 'o' || e.key === 'O') {
          const href = !missing ? sittingHref(row, s) : null;
          if (href) { e.preventDefault(); go(href); }
          return;
        }
        const all = [...page.querySelectorAll('.tl-sit')];
        const i = all.indexOf(btn);
        let next = null;
        if (e.key === 'ArrowRight') next = all[i + 1];
        else if (e.key === 'ArrowLeft') next = all[i - 1];
        else if (e.key === 'Home') next = all[0];
        else if (e.key === 'End') next = all.at(-1);
        else if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
          const myBand = btn.closest('.tl-band');
          const bands = [...page.querySelectorAll('.tl-band:has(.tl-sit)')];
          const bi = bands.indexOf(myBand);
          const targetBand = bands[bi + (e.key === 'ArrowDown' ? 1 : -1)];
          next = targetBand?.querySelector('.tl-sit') || null;
        }
        if (next) {
          e.preventDefault();
          e.stopPropagation();
          btn.tabIndex = -1;
          next.tabIndex = 0;
          next.focus();
        }
      },
    });

    if (showBlind) {
      btn.append(h('span', {
        class: 'tl-blind',
        style: { '--blind-w': blindWidth(row) + 'em' },
        'aria-hidden': 'true',
      }));
    } else {
      btn.append(...[
        h('span', { class: 'tl-open', dir: 'auto' }, openText),
        closeText ? h('span', { class: 'tl-bridge', 'aria-hidden': 'true' }, ' … ') : null,
        closeText ? h('span', { class: 'tl-close', dir: 'auto' }, closeText) : null,
      ].filter(Boolean));
    }

    btn.dataset.idx = String(indexInView);
    return btn;
  }

  function makeGapRule(missedDays) {
    if (missedDays <= 0) return h('span', { class: 'tl-sep', 'aria-hidden': 'true' }, ' · ');
    const widthEm = Math.min(5.2, 0.9 + missedDays * 0.42);
    return h('span', {
      class: 'tl-gap',
      style: { '--gap-w': widthEm.toFixed(2) + 'em' },
      title: missedDays === 1 ? '1 day without reading' : missedDays + ' days without reading',
      'aria-hidden': 'true',
    });
  }

  function renderRibbon(days, scale) {
    const ribbon = h('div', {
      class: 'tl-ribbon tl-scale-' + scale + (hasEntered ? '' : ' is-entering'),
      role: 'region',
      'aria-label': 'The line you read',
    });

    let focusAssigned = false;
    let idx = 0;
    const allIdsInOrder = [];

    // Pre-register rows in this view for focus stability
    const registerDay = day => {
      for (const row of day.rows) {
        const entry = { ...row, _dayDate: day.date };
        rowById.set(row.id, entry);
        allIdsInOrder.push(row.id);
      }
    };

    if (scale === 'year') {
      const bands = buildYearMonths(year, days, data.today);
      for (const b of bands) for (const d of b.days) registerDay(d);
      const preferredFocus = (focusedSittingId && rowById.has(focusedSittingId)) ? focusedSittingId : allIdsInOrder.at(-1);

      let silentRun = 0;
      for (let bi = 0; bi < bands.length; bi++) {
        const b = bands[bi];
        if (b.silent) {
          silentRun++;
          const nextSilent = bands[bi + 1]?.silent;
          let quietNote = null;
          if (!nextSilent) {
            const totalSilentDays = bands.slice(bi - silentRun + 1, bi + 1).reduce((n, x) => n + x.daysInMonth, 0);
            quietNote = h('span', { class: 'tl-silent-note' },
              silentRun === 1 ? b.name + ' · quiet' : totalSilentDays + ' quiet days');
          }
          ribbon.append(h('div', {
            class: 'tl-band is-silent',
            style: { '--band-i': String(bi) },
          },
            h('span', { class: 'tl-folio is-silent' }, b.short),
            h('div', { class: 'tl-flow is-silent' },
              h('span', { class: 'tl-silent-rule', 'aria-hidden': 'true' }),
              quietNote,
            ),
          ));
          continue;
        }
        silentRun = 0;

        const flow = h('div', { class: 'tl-flow' });
        let prevDate = null;
        for (const day of b.days) {
          if (prevDate) flow.append(makeGapRule(missedDaysBetween(prevDate, day.date)));
          else {
            const firstDom = Number(day.date.slice(8, 10));
            if (firstDom > 4) flow.append(makeGapRule(firstDom - 1));
          }
          for (let ri = 0; ri < day.rows.length; ri++) {
            const row = rowById.get(day.rows[ri].id);
            if (ri > 0) flow.append(h('span', { class: 'tl-breath', 'aria-hidden': 'true' }, ' '));
            const isFocus = !focusAssigned && row.id === preferredFocus;
            if (isFocus) focusAssigned = true;
            flow.append(makeSittingNode(row, scale, idx++, isFocus));
          }
          prevDate = day.date;
        }
        const lastDom = Number(prevDate.slice(8, 10));
        if (b.daysInMonth - lastDom > 4 && year + '-' + String(b.month + 1).padStart(2, '0') !== data.today.slice(0, 7)) {
          flow.append(makeGapRule(b.daysInMonth - lastDom));
        }

        const folio = wordBtn(b.short, () => {
          zoomedMonth = b.month;
          openSittingId = null;
          render();
          page.querySelector('.tl-sit[tabindex="0"]')?.focus();
        }, { class: 'tl-folio', 'aria-label': 'Read ' + b.name + ' up close' });

        ribbon.append(h('div', {
          class: 'tl-band',
          style: { '--band-i': String(bi) },
        }, folio, flow));
      }
      return ribbon;
    }

    // Evening, Week, or Zoomed Month — day-by-day lines
    const lines = buildDayLines(days, zoomedMonth != null ? { month: zoomedMonth, year } : {});
    for (const l of lines) if (l.day) registerDay(l.day);
    const preferredFocus = (focusedSittingId && rowById.has(focusedSittingId)) ? focusedSittingId : allIdsInOrder.at(-1);

    lines.forEach((line, li) => {
      const label = scale === 'evening'
        ? formatDate(line.date, { weekday: true })
        : formatDate(line.date, { shortMonth: true });
      if (line.silent) {
        ribbon.append(h('div', {
          class: 'tl-band is-silent',
          style: { '--band-i': String(li) },
        },
          h('span', { class: 'tl-folio is-silent' }, label),
          h('div', { class: 'tl-flow is-silent' }, h('span', { class: 'tl-silent-rule', 'aria-hidden': 'true' })),
        ));
        return;
      }
      const flow = h('div', { class: 'tl-flow' });
      line.day.rows.forEach((r, ri) => {
        const row = rowById.get(r.id);
        if (ri > 0) flow.append(h('span', { class: 'tl-sep', 'aria-hidden': 'true' }, ' · '));
        const isFocus = !focusAssigned && row.id === preferredFocus;
        if (isFocus) focusAssigned = true;
        flow.append(makeSittingNode(row, scale, idx++, isFocus));
      });
      ribbon.append(h('div', {
        class: 'tl-band',
        style: { '--band-i': String(li) },
      },
        h('span', { class: 'tl-folio' }, label),
        flow,
      ));
    });

    return ribbon;
  }

  function renderRulesPanel() {
    const panel = h('div', { class: 'tl-rules' });
    const set = patch => {
      const next = { ...data.rules, ...patch };
      store.set('reading.days', next);
      data = readingDays(sessions, next);
      render();
    };
    const row = (label, key, values, fmt) => panel.append(
      h('div', { class: 'tl-rule-row' },
        h('span', { class: 'tl-rule-k' }, label),
        h('div', { class: 'tl-rule-v' }, values.map(v =>
          wordBtn(fmt(v), () => set({ [key]: v }), { 'aria-pressed': String(data.rules[key] === v) }),
        )),
      ),
    );
    row('Day begins', 'boundary', [0, 2, 4, 6], x => x ? x + ' am' : 'Midnight');
    row('Counts from', 'minutes', [1, 5, 10, 15, 30], x => x + ' min');
    row('Forgive a day', 'forgive', [true, false], x => x ? 'Yes' : 'No');
    const rest = data.rules.rest;
    panel.append(h('div', { class: 'tl-rule-row' },
      h('span', { class: 'tl-rule-k' }, 'Rest'),
      h('div', { class: 'tl-rule-v' }, 'Sun Mon Tue Wed Thu Fri Sat'.split(' ').map((d, i) =>
        wordBtn(d, () => set({ rest: rest.includes(i) ? rest.filter(x => x !== i) : rest.concat(i) }),
          { 'aria-pressed': String(rest.includes(i)) }),
      )),
    ));
    return panel;
  }

  function renderManagePanel() {
    const panel = h('div', { class: 'tl-manage' });
    const clearRow = h('div', { class: 'tl-manage-clear' });
    const askClear = () => {
      const cancel = wordBtn('Cancel', () => { clearRow.replaceChildren(clearBtn); clearBtn.focus(); }, { class: 'word tl-cancel' });
      clearRow.replaceChildren(
        h('span', null, 'Move all reading time to trash? '),
        cancel,
        wordBtn('Move all', () => mutate('remove', { all: true }), { class: 'word tl-slip-remove' }),
      );
      cancel.focus();
    };
    const clearBtn = wordBtn('Clear all reading time', askClear, { class: 'word tl-slip-remove' });
    clearRow.append(clearBtn);
    panel.append(clearRow);

    if (data.brief.length) {
      panel.append(h('div', { class: 'tl-manage-head' }, 'Under a minute (' + data.brief.length + ')'));
      for (const r of data.brief.slice(-15).reverse()) {
        const when = formatDate(r.start.slice(0, 10), { shortMonth: true }) + ' · ' + formatHour(r.start);
        panel.append(h('div', { class: 'tl-brief-item' },
          h('span', null, isClosed(r) ? 'Private book' : bookTitle(r.book)),
          h('span', { class: 'tl-quiet' }, when),
          wordBtn('Remove', () => mutate('remove', { id: r.id }), {
            class: 'word tl-slip-remove',
            'aria-label': 'Remove this sitting · ' + when,
          }),
        ));
      }
    }
    return panel;
  }

  function renderMargin(days, scale) {
    const aside = h('aside', { class: 'tl-margin', 'aria-label': 'Reading gloss' });
    marginFocusEl = h('div', { class: 'tl-gloss-focus' });
    aside.append(marginFocusEl);

    const summary = h('div', { class: 'tl-gloss-sum' });

    // Today or this week (with pages!)
    const todayDay = data.days.get(data.today);
    const todaySec = todayDay?.seconds || 0;
    const todayPgs = todayDay ? plainPages(totalPages(todayDay.rows)) : '';
    const weekPgs = plainPages(totalPages(data.rows.filter(r => {
      const d = r.start.slice(0, 10);
      return d <= data.today && missedDaysBetween(d, data.today) < 7;
    })));
    const yearRows = days.flatMap(d => d.rows);
    const yearSec = sum(yearRows, 'seconds');
    const yearPgs = plainPages(totalPages(yearRows));

    if (todaySec > 0) {
      summary.append(h('div', { class: 'tl-gloss-item' },
        h('strong', null, plainDuration(todaySec), ' today'),
        todayPgs ? h('span', { class: 'tl-quiet' }, todayPgs) : null,
        data.thisWeek > todaySec ? h('span', { class: 'tl-quiet' }, plainDuration(data.thisWeek, true) + ' this week') : null,
      ));
    } else if (data.thisWeek > 0) {
      summary.append(h('div', { class: 'tl-gloss-item' },
        h('strong', null, plainDuration(data.thisWeek), ' this week'),
        weekPgs ? h('span', { class: 'tl-quiet' }, weekPgs) : null,
      ));
    } else if (yearSec > 0) {
      summary.append(h('div', { class: 'tl-gloss-item' },
        h('strong', null, plainDuration(yearSec), ' in ', year),
        yearPgs ? h('span', { class: 'tl-quiet' }, yearPgs) : null,
      ));
    }

    // Pace (honestly omitted when below threshold)
    const overallPace = pace(scale === 'evening' ? yearRows : data.rows);
    if (overallPace) {
      summary.append(h('div', { class: 'tl-gloss-item' },
        h('strong', null, overallPace.wpm + ' words a minute'),
        h('span', { class: 'tl-quiet' }, overallPace.pph + ' pages an hour'),
      ));
    }

    // Days in a row (with inline streak-rule toggle)
    if (data.run > 1 || data.longest > 1) {
      const streakLabel = data.run > 1
        ? data.run + ' days in a row'
        : 'Longest run · ' + data.longest + ' days';
      const streakSub = data.run > 1 && data.longest > data.run
        ? 'longest ' + data.longest + ' days'
        : data.run <= 1 && data.since
          ? formatDate(data.since, { withYear: data.today.slice(0, 4) !== data.since.slice(0, 4) })
          : '';
      summary.append(h('div', { class: 'tl-gloss-item' },
        wordBtn(streakLabel, () => { showRules = !showRules; render(); }, {
          class: 'word tl-streak-btn',
          'aria-expanded': String(showRules),
        }),
        streakSub ? h('span', { class: 'tl-quiet' }, streakSub) : null,
        showRules ? renderRulesPanel() : null,
      ));
    }

    // Scope sum for week / year
    if (days.length > 1) {
      const bookIds = new Set(yearRows.map(r => r.book));
      const scopeParts = [
        plainDuration(yearSec, true),
        bookIds.size === 1 ? '1 book' : bookIds.size + ' books',
        days.length + ' days',
      ];
      if (yearPgs && scale === 'year') scopeParts.push(yearPgs);
      summary.append(h('div', { class: 'tl-gloss-item tl-gloss-scope' }, scopeParts.join(' · ')));
    }

    // Footer utilities: Step back + unobtrusive Manage
    const foot = h('div', { class: 'tl-margin-foot' },
      undoBtn(),
      wordBtn(showManage ? 'Done' : 'Manage', () => { showManage = !showManage; render(); }, {
        class: 'word tl-manage-btn',
        'aria-expanded': String(showManage),
      }),
    );

    aside.append(summary, foot);
    if (showManage) aside.append(renderManagePanel());
    return aside;
  }

  function render() {
    const prevFocus = page.contains(document.activeElement) ? document.activeElement : null;
    if (slipEl) { slipEl.remove(); slipEl = null; }
    rowById.clear();

    if (!data.rows.length) {
      if (showManage && data.brief.length) {
        page.replaceChildren(
          h('header', { class: 'tl-head' },
            h('h1', null, 'Your reading'),
            h('div', { class: 'tl-nav' }, undoBtn(), wordBtn('Done', () => { showManage = false; render(); })),
          ),
          renderManagePanel(),
        );
      } else {
        page.replaceChildren(nothing('Your reading',
          h('a', { class: 'word', href: '#library' }, 'Choose a book'),
          data.brief.length ? wordBtn('Manage', () => { showManage = true; render(); }) : null,
          undoBtn(),
        ));
      }
      return;
    }

    const years = [...new Set([...data.days.keys()].map(k => k.slice(0, 4)))];
    if (!years.includes(year)) year = years.at(-1);
    const yearDays = [...data.days.values()].filter(d => d.date.startsWith(year));
    const shownDays = zoomedMonth != null
      ? yearDays.filter(d => Number(d.date.slice(5, 7)) - 1 === zoomedMonth)
      : yearDays;
    if (zoomedMonth != null && !shownDays.length) zoomedMonth = null;

    const activeDays = zoomedMonth != null ? shownDays : yearDays;
    const scale = lineScale(activeDays, zoomedMonth);
    currentScale = scale;

    const nav = h('div', { class: 'tl-nav' });
    if (zoomedMonth != null) {
      nav.append(wordBtn('← ' + year, () => { zoomedMonth = null; render(); }));
    }
    if (filterBook) {
      nav.append(wordBtn('All books', () => { filterBook = null; render(); }, { class: 'word tl-filter-clear' }));
    }
    if (years.length > 1 && zoomedMonth == null) {
      for (const y of years) {
        nav.append(wordBtn(y, () => { year = y; zoomedMonth = null; filterBook = null; openSittingId = null; render(); },
          { 'aria-pressed': String(y === year) }));
      }
    }
    if (trash) nav.append(undoBtn());

    const titleText = zoomedMonth != null ? MONTH_NAMES[zoomedMonth] + ' ' + year : 'Your reading';
    const head = h('header', { class: 'tl-head' },
      h('h1', null, titleText),
      nav.childNodes.length ? nav : null,
    );

    const ribbon = renderRibbon(activeDays, scale);
    const margin = renderMargin(activeDays, scale);
    const body = h('div', { class: 'tl-layout tl-layout-' + scale }, ribbon, margin);

    page.replaceChildren(head, body);
    hasEntered = true;
    renderGloss(activeRow());

    if (prevFocus) {
      const same = twin(prevFocus);
      if (same) same.focus();
    }
  }

  page.addEventListener('click', e => {
    if (slipEl && !slipEl.contains(e.target) && !e.target.closest('.tl-sit')) closeSlip();
  });

  async function load() {
    const res = await api('GET', '/api/reading/line');
    sessions = res.rows || [];
    snippets = res.snippets || {};
    booksMeta = res.books || {};
    data = readingDays(sessions, store.get('reading.days', {}));
    if (data.rows.length && !year) year = [...data.days.keys()].at(-1).slice(0, 4);
    render();
  }

  function start() {
    page.replaceChildren();
    return load().catch(e => {
      page.replaceChildren(nothing('Your reading', wordBtn('Try again', start), undoBtn()));
      toast(e.message);
    });
  }

  start();

  ctx.onKey(['Escape'], () => {
    if (slipEl) { closeSlip(); return; }
    if (showRules) { showRules = false; render(); return; }
    if (showManage) { showManage = false; render(); return; }
    if (filterBook) { filterBook = null; render(); return; }
    if (zoomedMonth != null) { zoomedMonth = null; render(); return; }
    ctx.back();
  });

  return {
    focus() {
      (page.querySelector('.tl-sit[tabindex="0"], button, a'))?.focus();
    },
  };
}
