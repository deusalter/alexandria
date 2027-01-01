/* The book details flap beside the Library shelf: one build for all eleven themes, dressed by each
   theme's paper, inks, typefaces, and progress strand. No boxes, no form rows, no empty labels. */
import { A, coverOf } from './archive.js';
import { bookSummary, loadReadingSessions, renderDescription } from './book-summary.js';
import { h, md, picture } from './dom.js';
import { plainLine } from './plain-markdown.js';
import { firstLine, passage } from './library-passage.js';
import { bind } from './library-leaf.js';
import { count } from './pieces.js';
import { lastLineChoice, stillReading } from './read.js';
import { go, hrefFor, openTarget } from './router.js';
import { capitals, runs } from './script.js';
import { currentTheme, slot } from './themes.js';

const isManuscript = w => w.id.startsWith('ms-');
const cleanText = val => {
  if (val == null) return '';
  const s = String(val).trim();
  return !s || /^(?:null|undefined)$/i.test(s) ? '' : s;
};
const dotParts = parts => {
  const items = parts.map(cleanText).filter(Boolean);
  if (!items.length) return null;
  return items.map((text, i) => h('span', { class: 'lib-flap-bit' },
    i ? h('span', { class: 'sep', 'aria-hidden': 'true' }, '·') : null,
    h('span', null, text)));
};
function syncWrappedDots(root) {
  if (!root || !root.isConnected) return;
  for (const row of root.querySelectorAll('.lib-flap-facts, .lib-flap-status')) {
    row.querySelectorAll('.lib-flap-brk').forEach(el => el.remove());
    const bits = [...row.querySelectorAll('.lib-flap-bit')];
    for (const bit of bits) bit.classList.remove('line-start');
    let prevTop = null;
    for (const bit of bits) {
      const top = bit.offsetTop;
      if (prevTop !== null && top > prevTop + 2) {
        bit.classList.add('line-start');
        // Hiding the leading dot narrows the item; if flex pulls it back onto the previous line,
        // keep the break so two adjacent items on the same line are never left without a dot.
        if (bit.offsetTop <= prevTop + 2) {
          bit.before(h('span', { class: 'lib-flap-brk', 'aria-hidden': 'true' }));
        }
      }
      prevTop = bit.offsetTop;
    }
  }
}
const lightCloth = c => {
  const s = /^#[0-9a-f]{6}$/i.test(c || '') ? c : '#7a6a58';
  const n = parseInt(s.slice(1), 16);
  return (.3 * (n >> 16 & 255) + .59 * (n >> 8 & 255) + .11 * (n & 255)) > 142;
};

// A word with a hyphen may go on in the next line after it: what must stay whole is each part.
const WHOLE = /[^\s\-\u2010\u2012-\u2015/]+[\-\u2010\u2012-\u2015/]*|[\-\u2010\u2012-\u2015/]+/gu;
function hasSplitWord(h2) {
  const cs = getComputedStyle(h2);
  const lh = parseFloat(cs.lineHeight) || (parseFloat(cs.fontSize) || 20) * 1.2;
  const rg = document.createRange();
  const tw = document.createTreeWalker(h2, NodeFilter.SHOW_TEXT);
  for (let tn; (tn = tw.nextNode());) {
    for (const m of tn.data.matchAll(WHOLE)) {
      rg.setStart(tn, m.index);
      rg.setEnd(tn, m.index + m[0].length);
      const rects = [...rg.getClientRects()].filter(q => q.width > 0.5);
      if (rects.length > 1 && Math.abs(rects.at(-1).top - rects[0].top) > lh * 0.45) return true;
    }
  }
  return false;
}

function fitFlapTitle(root) {
  const h2 = root?.querySelector('.lib-flap-title');
  if (!h2 || !h2.isConnected) return;
  h2.style.fontSize = '';
  const avail = h2.clientWidth;
  if (avail < 40 || !hasSplitWord(h2)) return;
  const text = (h2.textContent || '').trim();
  if (!text) return;
  const cs = getComputedStyle(h2);
  const fs = parseFloat(cs.fontSize) || 24;
  const rootCs = getComputedStyle(document.documentElement);
  const minFs = Math.max(15, parseFloat(rootCs.getPropertyValue('--t-2')) || 15);
  if (fs <= minFs) return;
  const words = text.match(WHOLE) || [];
  const pen = fitFlapTitle.pen || (fitFlapTitle.pen = document.createElement('canvas').getContext('2d'));
  pen.font = `${cs.fontStyle} ${cs.fontWeight} ${fs}px ${cs.fontFamily}`;
  if ('letterSpacing' in pen) pen.letterSpacing = cs.letterSpacing || '0px';
  let widest = 0;
  for (const word of words) {
    const ww = pen.measureText(word).width;
    if (ww > widest) widest = ww;
  }
  let nextFs = widest > avail ? Math.max(minFs, Math.floor(fs * ((avail - 4) / widest) * 10) / 10) : Math.max(minFs, +(fs * 0.92).toFixed(1));
  h2.style.fontSize = nextFs + 'px';
  for (let i = 0; i < 4 && nextFs > minFs && hasSplitWord(h2); i++) {
    nextFs = Math.max(minFs, +(nextFs * 0.93).toFixed(1));
    h2.style.fontSize = nextFs + 'px';
  }
}

function titleSizeClass(title) {
  const len = String(title || '').length;
  if (len > 120) return 'longest';
  if (len > 68) return 'longer';
  if (len > 36) return 'long';
  return '';
}

function buildCover(w, open, openWord, access) {
  const title = w.title || w.id;
  const mine = isManuscript(w);
  const hasPic = !mine && Boolean(w.cover && !w.coverLost && w.binding !== 'cloth');
  const useThemeCover = !hasPic || Boolean(currentTheme()?.printsCovers);
  const btn = h('button', {
    type: 'button',
    class: 'lib-flap-cover' + (useThemeCover ? ' is-theme-cover' : ' has-pic') + (mine ? ' is-manuscript' : ''),
    'aria-label': `${openWord} ${title}`,
    onclick: () => open(w.id),
  });

  const paintBoard = host => {
    const target = host || btn;
    btn.classList.remove('has-pic', 'is-theme-cover');
    btn.classList.add('is-board');
    const cloth = mine ? '' : (w.spineColor || '#7a6a58');
    const author = !mine ? cleanText(w.author) : '';
    const inkSlot = mine ? h('span', { class: 'lib-flap-board-ink', 'aria-hidden': 'true', hidden: true }) : null;
    const board = h('span', {
      class: 'lib-flap-board' + (mine ? ' is-manuscript' : lightCloth(cloth) ? ' light' : ' dark'),
      style: cloth ? { '--cloth': cloth } : null,
    },
    h('span', { class: 'lib-flap-board-title', ...runs(w.short || title, w.lang) }, w.short || title),
    inkSlot,
    author && !/^unknown$/i.test(author)
      ? h('span', { class: 'lib-flap-board-author', ...runs(author, w.lang) }, author)
      : null);
    target.replaceChildren(board);
    if (mine && inkSlot && access) {
      access().then(may => {
        if (!inkSlot.isConnected) return;
        const line = firstLine(w, may);
        if (!line) return;
        inkSlot.textContent = line;
        inkSlot.hidden = false;
      }).catch(() => {});
    }
  };

  const paintThemeCover = () => {
    btn.classList.remove('has-pic', 'is-board');
    btn.classList.add('is-theme-cover');
    const host = h('span', { class: 'lib-flap-theme-cover', 'aria-hidden': 'true' });
    btn.replaceChildren(host);
    const coverCtx = {
      alone: true,
      plate: true,
      coverOnly: true,
      all: [w],
      works: mine ? [] : [w],
      groups: [{ name: '', ids: [w.id] }],
      selected: w.id,
      matches: null,
      select() {},
      open() {},
      room: () => ({ row: host.clientHeight || 200, case: host.clientHeight || 200 }),
      ...(access ? { bind: (it, book, b) => bind(it, book, { ...b, coverOnly: true }, access) } : {}),
    };
    slot('shelf', host, coverCtx, () => paintBoard(host));
  };

  if (!useThemeCover) {
    const img = picture(coverOf(w), {
      class: 'lib-flap-img',
      alt: '',
      draggable: 'false',
      onerror: () => {
        w.coverLost = true;
        paintThemeCover();
      },
    });
    btn.append(img);
  } else {
    paintThemeCover();
  }
  return btn;
}

function drawProgressStrand(line, w, marks, progress) {
  if (!line.isConnected || !line.clientWidth) return;
  import('./whole.js').then(({ handLine, handMark }) => {
    if (!line.isConnected || !line.clientWidth) return;
    const places = new Map();
    let length = 0;
    for (const t of w.toc || []) {
      places.set(t.textId, length + (t.chars || 1) / 2);
      length += t.chars || 1;
    }
    const at = length
      ? marks.filter(a => places.has(a.textId)).map(a => places.get(a.textId) / length).sort((a, b) => a - b)
      : [];
    handLine(line, w.id, { at: at.length ? at : null, size: 2.2 });
    if (progress > 0) {
      const existing = line.parentElement?.querySelector('.lib-flap-here');
      existing?.remove();
      const here = h('i', { class: 'lib-flap-here', style: { left: Math.min(100, progress * 100) + '%' } });
      line.after(here);
      handMark(here, line.clientHeight * .86);
    }
  }).catch(() => {});
}

export function createBookFlap(el, { open, aboutHref, close, access, filterCollection, redraw }) {
  let shownId = null;
  let seq = 0;
  let dead = false;
  let sessionData = null;
  const ro = typeof ResizeObserver !== 'undefined'
    ? new ResizeObserver(() => { if (!dead && !el.hidden) { syncWrappedDots(el); fitFlapTitle(el); } })
    : null;
  ro?.observe(el);

  // Fetch reading pace once in the background so reading time at the person's own pace appears as soon as known.
  loadReadingSessions().then(data => {
    if (dead) return;
    sessionData = data;
    if (shownId && data?.overallPace?.wpm > 0) {
      const w = A.get(shownId);
      if (w) render(w, { soft: false });
    }
  });

  const stopCovers = () => {
    for (const host of el.querySelectorAll('.lib-flap-theme-cover')) host._leave?.();
  };

  function render(w, { soft = true } = {}) {
    if (dead) return;
    stopCovers();
    const mySeq = ++seq;
    const prevId = shownId;
    shownId = w?.id || null;

    if (!w) {
      el.hidden = true;
      el.replaceChildren();
      return;
    }

    const mine = isManuscript(w);
    const title = w.title || w.id;
    const bookRows = sessionData?.byBook?.get(w.id) || null;
    const sum = bookSummary(w, { sessions: bookRows, overallPace: sessionData?.overallPace || null });

    const rawAuthor = !mine ? cleanText(w.author) : '';
    const authorText = rawAuthor && !/^unknown$/i.test(rawAuthor) ? rawAuthor : '';
    const transText = !mine ? cleanText(w.translator) : '';
    const byText = mine
      ? ['Your manuscript', cleanText(w.kind)].filter(Boolean).join(' · ')
      : authorText + (transText ? (authorText ? ', translated by ' : 'Translated by ') + transText : '');

    const yearText = cleanText(w.yearLabel) || (Number.isFinite(w.year) ? String(w.year) : cleanText(w.year));
    const factItems = mine
      ? [w.words ? count(w.words, 'word') : '', w.chapters?.length ? count(w.chapters.length, 'chapter') : '']
      : [
          yearText,
          sum.pageWord,
          sum.timePhrase,
          sum.pageModel?.scanOnly ? 'Pictures only' : '',
        ];
    const factsNodes = dotParts(factItems);

    const titleRun = runs(title, w.lang);
    const byRun = runs(byText, w.lang);
    const sizeCls = titleSizeClass(title);
    const heading = h('h2', {
      class: 'lib-title lib-flap-title' + (sizeCls ? ' ' + sizeCls : ''),
      ...capitals(title),
      ...titleRun,
    }, mine
      ? title
      : h('a', { class: 'lib-flap-name', href: aboutHref(w.id) }, title));

    const openBtn = h('button', {
      type: 'button',
      class: 'primary lib-flap-open',
      'aria-label': `${sum.openWord} ${title}`,
      onclick: () => open(w.id),
    }, sum.openWord);

    const aboutEl = mine
      ? (w.title === 'Untitled' ? h('a', { class: 'word lib-flap-sec', href: `#studio/${w.id}?name` }, 'Name it') : null)
      : h('a', { class: 'word lib-about lib-flap-sec', 'aria-label': 'About ' + title, href: aboutHref(w.id) }, 'About');

    const undoEl = !mine && lastLineChoice(w) === 'read'
      ? h('button', {
          type: 'button',
          class: 'word still-reading lib-flap-sec',
          'data-book': w.id,
          'aria-label': 'Still reading ' + title,
          onclick: () => {
            const hadFocus = document.activeElement === undoEl;
            stillReading(w);
            redraw({ focusOpen: hadFocus });
          },
        }, 'Still reading')
      : null;

    const closeBtn = h('button', {
      type: 'button',
      class: 'lib-flap-close',
      'aria-label': 'Close details',
      title: 'Close (Esc)',
      onclick: () => close(),
    }, '×');

    const coverEl = buildCover(w, open, sum.openWord, access);
    const idCol = h('div', { class: 'lib-flap-id' },
      byText ? h('p', { class: 'lib-by lib-flap-by', ...byRun }, byText) : null,
      heading,
      factsNodes ? h('p', { class: 'lib-of lib-flap-facts' }, ...factsNodes) : null);

    const head = h('header', { class: 'lib-flap-head' }, coverEl, idCol);
    const actionRow = h('div', { class: 'lib-flap-go' }, openBtn, aboutEl, undoEl);

    // Progress strand (theme's own handLine/handMark) + quiet reading status line
    let progressEl = null;
    let threadLine = null;
    if (!mine && (sum.progress > 0 || sum.markCount > 0 || sum.lastRead)) {
      const statusNodes = dotParts([
        sum.pct >= 100 ? 'Finished' : sum.pct > 0 ? `${sum.pct}% read` : '',
        sum.lastRead ? `Last read ${sum.lastRead}` : '',
        sum.markCount ? count(sum.markCount, 'mark') : '',
        sum.noteCount ? count(sum.noteCount, 'note') : '',
      ]);
      threadLine = h('div', { class: 'lib-thread', 'aria-hidden': 'true' });
      if (sum.progress > 0) threadLine.style.setProperty('--read-to', Math.min(100, sum.progress * 100) + '%');
      progressEl = h('div', { class: 'lib-flap-progress' },
        h('div', { class: 'lib-trace' }, threadLine),
        statusNodes ? h('p', { class: 'lib-flap-status' }, ...statusNodes) : null);
    }

    // Description (cleaned from EPUB/PDF) OR the book's own opening/current lines when no description exists
    const descEl = !mine ? renderDescription(w, { maxParas: 3, maxChars: 640, className: 'bk-desc lib-flap-desc' }) : null;
    const aboutTextSlot = h('div', { class: 'lib-flap-body' });
    if (descEl) {
      aboutTextSlot.append(descEl);
    } else if (access) {
      aboutTextSlot.hidden = true;
      access().then(may => passage(w, may)).catch(() => null).then(p => {
        if (dead || mySeq !== seq || !aboutTextSlot.isConnected) return;
        if (!p || !p.text?.trim()) return;
        const text = p.text.trim();
        const kicker = mine
          ? 'From your draft'
          : sum.pct >= 100 && sum.markCount > 0
            ? 'Your last mark'
            : sum.progress > 0
              ? 'Where you paused'
              : 'First lines';
        const excerptLink = h('a', {
          class: 'lib-flap-excerpt',
          href: p.href || openTarget(w.id),
          ...runs(text, w.lang),
        }, h('p', { class: 'lib-flap-excerpt-text', dir: 'auto' }, text));
        aboutTextSlot.replaceChildren(
          h('p', { class: 'lib-flap-kicker' }, kicker),
          excerptLink);
        aboutTextSlot.hidden = false;
      });
    } else {
      aboutTextSlot.hidden = true;
    }

    // Personal note on the book (or manuscript premise)
    const said = cleanText(mine ? (w.premise || w.synopsis) : w.note);
    const noteEl = said ? h('p', { class: 'lib-said lib-flap-note mk-you', html: md(said) }) : null;

    // Chapters (compact slice around current place, clicking jumps straight in)
    let chaptersEl = null;
    if (!mine && sum.chapters.length > 0) {
      const chaps = sum.chapters;
      const isFound = Boolean(chaps[0]?.found);
      const curIdx = isFound
        ? sum.currentHeadingIdx
        : (sum.currentChapterId ? chaps.findIndex(c => c.id === sum.currentChapterId) : -1);
      const limit = 5;
      const start = curIdx >= 0 ? Math.max(0, Math.min(curIdx - 1, Math.max(0, chaps.length - limit))) : 0;
      const slice = chaps.slice(start, start + limit);
      const totalChapters = sum.chapterTotal ?? chaps.length;
      chaptersEl = h('section', { class: 'lib-flap-section lib-flap-chapters' },
        h('div', { class: 'lib-flap-sec-head' },
          h('span', { class: 'lib-flap-kicker' }, count(totalChapters, 'chapter')),
          chaps.length > limit
            ? h('a', { class: 'word lib-flap-more', href: aboutHref(w.id) }, 'All')
            : null),
        h('ol', { class: 'lib-flap-chap-list' }, ...slice.map(c => {
          const isHere = isFound ? (c.headingIdx === sum.currentHeadingIdx) : (c.id === sum.currentChapterId);
          const href = c.found && c.blockId ? `#reader/${c.id}?at=${encodeURIComponent(c.blockId)}` : '#reader/' + c.id;
          return h('li', null, h('a', {
            class: 'lib-flap-ch' + (isHere ? ' here' : ''),
            href,
            onclick: c.found && c.blockId
              ? (e => {
                if (e.button || e.ctrlKey || e.metaKey || e.altKey || e.shiftKey) return;
                e.preventDefault();
                go('#reader/' + c.id, { state: { block: c.blockId, at: 0 } });
              })
              : undefined,
          },
          h('span', { class: 'lib-flap-ch-name', dir: 'auto' }, c.cleanLabel),
          sum.pageModel?.hasPages
            ? h('span', { class: 'lib-flap-ch-pg' }, `p.\u00a0${sum.pageModel.formatPage(c.startPage)}`)
            : null));
        })));
    } else if (mine && w.chapters?.length > 0) {
      const slice = w.chapters.slice(0, 5);
      chaptersEl = h('section', { class: 'lib-flap-section lib-flap-chapters' },
        h('div', { class: 'lib-flap-sec-head' },
          h('span', { class: 'lib-flap-kicker' }, count(w.chapters.length, 'chapter'))),
        h('ol', { class: 'lib-flap-chap-list' }, ...slice.map(c =>
          h('li', null, h('a', { class: 'lib-flap-ch', href: '#studio/' + c.id },
            h('span', { class: 'lib-flap-ch-name', dir: 'auto' }, c.title || `Chapter ${c.n}`))))));
    }

    // Latest mark / note in this book
    let marksEl = null;
    if (!mine && sum.bestMark) {
      const a = sum.bestMark;
      marksEl = h('section', { class: 'lib-flap-section lib-flap-marks' },
        h('div', { class: 'lib-flap-sec-head' },
          h('span', { class: 'lib-flap-kicker' }, sum.noteCount ? 'From your notes' : 'From your marks'),
          sum.markCount > 1
            ? h('a', { class: 'word lib-flap-more', href: aboutHref(w.id) }, `All ${sum.markCount.toLocaleString()}`)
            : null),
        h('a', { class: 'lib-mark', href: hrefFor(a.id) },
          a.quote ? h('q', { dir: 'auto' }, a.quote) : null,
          a.note ? h('span', { class: 'mk-you', dir: 'auto' }, plainLine(a.note, { maxWords: 28, maxChars: 180 })) : null));
    }

    // Shelf / collections
    let shelfEl = null;
    if (sum.collections.length) {
      shelfEl = h('div', { class: 'lib-flap-shelf' },
        ...sum.collections.map((name, i) => [
          i ? h('span', { class: 'sep', 'aria-hidden': 'true' }, '·') : null,
          filterCollection
            ? h('button', { type: 'button', class: 'word lib-flap-col', onclick: () => filterCollection(name) }, name)
            : h('span', null, name),
        ]).flat().filter(Boolean));
    }

    const inner = h('div', { class: 'lib-flap-inner' + (soft && prevId !== w.id ? ' arriving' : '') },
      closeBtn,
      head,
      actionRow,
      progressEl,
      aboutTextSlot,
      noteEl,
      chaptersEl,
      marksEl,
      shelfEl);

    const active = el.contains(document.activeElement) ? document.activeElement : null;
    const focusSel = active
      ? ['.still-reading', '.lib-about', '.lib-flap-open', '.lib-flap-name', '.lib-flap-cover', '.lib-flap-close', '.bk-desc-more'].find(s => active.matches(s))
      : null;

    el.hidden = false;
    el.setAttribute('aria-label', title);
    if (w.dir === 'rtl') el.dataset.dir = 'rtl';
    else delete el.dataset.dir;
    el.replaceChildren(inner);
    if (prevId !== w.id) el.scrollTop = 0;
    requestAnimationFrame(() => { if (!dead && el.isConnected) { syncWrappedDots(inner); fitFlapTitle(inner); } });
    document.fonts?.ready?.then(() => { if (!dead && inner.isConnected) { syncWrappedDots(inner); fitFlapTitle(inner); } });
    if (focusSel) {
      const target = el.querySelector(focusSel);
      if (target) target.focus({ preventScroll: true });
    }

    if (threadLine) {
      const paint = () => drawProgressStrand(threadLine, w, sum.marks, sum.progress);
      if (window.requestIdleCallback) window.requestIdleCallback(paint, { timeout: 300 });
      else requestAnimationFrame(paint);
    }
  }

  return {
    show(w, opts) { render(w, opts); },
    hide() { render(null); },
    shownId: () => shownId,
    destroy() { dead = true; seq++; shownId = null; stopCovers(); ro?.disconnect(); },
  };
}
