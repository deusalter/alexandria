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
  let mounted = null;
  const ro = typeof ResizeObserver !== 'undefined'
    ? new ResizeObserver(() => { if (!dead && !el.hidden) { syncWrappedDots(el); fitFlapTitle(el); } })
    : null;
  ro?.observe(el);

  const stopCovers = () => {
    for (const host of el.querySelectorAll('.lib-flap-theme-cover')) host._leave?.();
  };

  function factsFor(w, mine, sum) {
    const yearText = cleanText(w.yearLabel) || (Number.isFinite(w.year) ? String(w.year) : cleanText(w.year));
    return mine
      ? [w.words ? count(w.words, 'word') : '', w.chapters?.length ? count(w.chapters.length, 'chapter') : '']
      : [
          yearText,
          sum.pageWord,
          sum.timePhrase,
          sum.pageModel?.scanOnly ? 'Pictures only' : '',
        ];
  }

  function statusFor(sum) {
    return [
      sum.pct >= 100 ? 'Finished' : sum.pct > 0 ? `${sum.pct}% read` : '',
      sum.lastRead ? `Last read ${sum.lastRead}` : '',
      sum.markCount ? count(sum.markCount, 'mark') : '',
      sum.noteCount ? count(sum.noteCount, 'note') : '',
    ];
  }

  function patchFactsAndStatus(w) {
    if (dead || !mounted || mounted.id !== w.id || !mounted.inner.isConnected) return;
    const mine = isManuscript(w);
    const bookRows = sessionData?.byBook?.get(w.id) || null;
    const sum = bookSummary(w, { sessions: bookRows, overallPace: sessionData?.overallPace || null });

    const factItems = factsFor(w, mine, sum);
    const factsKey = factItems.map(cleanText).filter(Boolean).join('|');
    if (factsKey !== mounted.factsKey) {
      mounted.factsKey = factsKey;
      const factsNodes = dotParts(factItems);
      if (factsNodes) {
        if (!mounted.factsEl) {
          mounted.factsEl = h('p', { class: 'lib-of lib-flap-facts' });
          mounted.idCol.append(mounted.factsEl);
        }
        mounted.factsEl.replaceChildren(...factsNodes);
      } else {
        mounted.factsEl?.remove();
        mounted.factsEl = null;
      }
    }

    if (!mine && (sum.progress > 0 || sum.markCount > 0 || sum.lastRead)) {
      const statusItems = statusFor(sum);
      const statusKey = statusItems.map(cleanText).filter(Boolean).join('|');
      if (mounted.progressEl && statusKey !== mounted.statusKey) {
        mounted.statusKey = statusKey;
        const statusNodes = dotParts(statusItems);
        if (statusNodes) {
          if (!mounted.statusEl) {
            mounted.statusEl = h('p', { class: 'lib-flap-status' });
            mounted.progressEl.append(mounted.statusEl);
          }
          mounted.statusEl.replaceChildren(...statusNodes);
        } else {
          mounted.statusEl?.remove();
          mounted.statusEl = null;
        }
      }
    }

    requestAnimationFrame(() => { if (!dead && mounted?.inner?.isConnected) syncWrappedDots(mounted.inner); });
  }

  // Fetch reading pace once in the background so reading time at the person's own pace appears as soon as known.
  // Patch only facts/status in place so focus, pressed buttons, open descriptions, and scroll never reset.
  loadReadingSessions().then(data => {
    if (dead) return;
    sessionData = data;
    if (shownId && data?.overallPace?.wpm > 0) {
      const w = A.get(shownId);
      if (w) patchFactsAndStatus(w);
    }
  });

  const makeStillReadingBtn = (w, title) => h('button', {
    type: 'button',
    class: 'word still-reading lib-flap-sec',
    'data-book': w.id,
    'aria-label': 'Still reading ' + title,
    onclick: () => {
      const hadFocus = el.contains(document.activeElement);
      stillReading(w);
      redraw({ focusOpen: hadFocus });
      if (hadFocus && !document.activeElement?.matches?.('.lib-flap-open')) {
        const liveFlap = el.isConnected ? el : document.querySelector('.page.library .lib-flap:not([hidden])');
        liveFlap?.querySelector('.lib-flap-open')?.focus({ preventScroll: true });
      }
    },
  }, 'Still reading');

  function captureFocus() {
    const active = el.contains(document.activeElement) ? document.activeElement : null;
    if (!active) return null;
    for (const sel of ['.still-reading', '.lib-about', '.lib-flap-open', '.lib-flap-name', '.lib-flap-cover', '.lib-flap-close', '.bk-desc-more', '.lib-flap-excerpt', '.lib-mark']) {
      if (active.matches(sel)) return { sel };
    }
    if (active.matches('.lib-flap-ch')) return { sel: `.lib-flap-ch[href="${CSS.escape(active.getAttribute('href') || '')}"]` };
    if (active.matches('.lib-flap-more')) return { sel: `.lib-flap-more[href="${CSS.escape(active.getAttribute('href') || '')}"]` };
    if (active.matches('.lib-flap-col')) return { col: active.textContent?.trim() || '' };
    return null;
  }

  function restoreFocus(saved) {
    if (!saved || el.contains(document.activeElement)) return;
    let target = null;
    if (saved.sel) {
      target = el.querySelector(saved.sel);
      if (!target && saved.sel === '.still-reading') target = el.querySelector('.lib-flap-open');
    } else if (saved.col) {
      target = [...el.querySelectorAll('.lib-flap-col')].find(b => b.textContent?.trim() === saved.col) || null;
    }
    target?.focus({ preventScroll: true });
  }

  function buildChaptersSection(w, mine, sum) {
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
      const key = 'b|' + totalChapters + '|' + (chaps.length > limit ? '1' : '0') + '|' + slice.map(c => {
        const isHere = isFound ? (c.headingIdx === sum.currentHeadingIdx) : (c.id === sum.currentChapterId);
        const exact = sum.pageModel?.hasPages ? (c.found ? sum.pageModel.isHeadingPageExact(c) : sum.pageModel.isChapterStartExact(c.index)) : true;
        return `${c.id}:${c.blockId || ''}:${c.cleanLabel}:${sum.pageModel?.hasPages ? `${exact ? '' : '~'}${sum.pageModel.formatPage(c.startPage)}` : ''}:${isHere ? 1 : 0}`;
      }).join('|');
      const node = h('section', { class: 'lib-flap-section lib-flap-chapters' },
        h('div', { class: 'lib-flap-sec-head' },
          h('span', { class: 'lib-flap-kicker' }, count(totalChapters, 'chapter')),
          chaps.length > limit
            ? h('a', { class: 'word lib-flap-more', href: aboutHref(w.id) }, 'All')
            : null),
        h('ol', { class: 'lib-flap-chap-list' }, ...slice.map(c => {
          const isHere = isFound ? (c.headingIdx === sum.currentHeadingIdx) : (c.id === sum.currentChapterId);
          const href = c.found && c.blockId ? `#reader/${c.id}?at=${encodeURIComponent(c.blockId)}` : '#reader/' + c.id;
          const exact = sum.pageModel?.hasPages ? (c.found ? sum.pageModel.isHeadingPageExact(c) : sum.pageModel.isChapterStartExact(c.index)) : true;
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
            ? h('span', { class: 'lib-flap-ch-pg' }, `${exact ? '' : '~'}p.\u00a0${sum.pageModel.formatPage(c.startPage)}`)
            : null));
        })));
      return { key, node };
    }
    if (mine && w.chapters?.length > 0) {
      const slice = w.chapters.slice(0, 5);
      const key = 'm|' + w.chapters.length + '|' + slice.map(c => `${c.id}:${c.title || c.n}`).join('|');
      const node = h('section', { class: 'lib-flap-section lib-flap-chapters' },
        h('div', { class: 'lib-flap-sec-head' },
          h('span', { class: 'lib-flap-kicker' }, count(w.chapters.length, 'chapter'))),
        h('ol', { class: 'lib-flap-chap-list' }, ...slice.map(c =>
          h('li', null, h('a', { class: 'lib-flap-ch', href: '#studio/' + c.id },
            h('span', { class: 'lib-flap-ch-name', dir: 'auto' }, c.title || `Chapter ${c.n}`))))));
      return { key, node };
    }
    return { key: '', node: null };
  }

  function buildMarksSection(w, mine, sum) {
    if (!mine && sum.bestMark) {
      const a = sum.bestMark;
      const noteText = a.note ? plainLine(a.note, { maxWords: 28, maxChars: 180 }) : '';
      const key = `${a.id}|${a.quote || ''}|${noteText}|${sum.markCount}|${sum.noteCount}`;
      const node = h('section', { class: 'lib-flap-section lib-flap-marks' },
        h('div', { class: 'lib-flap-sec-head' },
          h('span', { class: 'lib-flap-kicker' }, sum.noteCount ? 'From your notes' : 'From your marks'),
          sum.markCount > 1
            ? h('a', { class: 'word lib-flap-more', href: aboutHref(w.id) }, `All ${sum.markCount.toLocaleString()}`)
            : null),
        h('a', { class: 'lib-mark', href: hrefFor(a.id) },
          a.quote ? h('q', { dir: 'auto' }, a.quote) : null,
          noteText ? h('span', { class: 'mk-you', dir: 'auto' }, noteText) : null));
      return { key, node };
    }
    return { key: '', node: null };
  }

  function buildShelfSection(sum) {
    if (sum.collections.length) {
      const key = sum.collections.join('|');
      const node = h('div', { class: 'lib-flap-shelf' },
        ...sum.collections.map((name, i) => [
          i ? h('span', { class: 'sep', 'aria-hidden': 'true' }, '·') : null,
          filterCollection
            ? h('button', { type: 'button', class: 'word lib-flap-col', onclick: () => filterCollection(name) }, name)
            : h('span', null, name),
        ]).flat().filter(Boolean));
      return { key, node };
    }
    return { key: '', node: null };
  }

  function render(w, { soft = true } = {}) {
    if (dead) return;
    const prevId = shownId;
    shownId = w?.id || null;

    if (!w) {
      seq++;
      stopCovers();
      mounted = null;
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

    const factItems = factsFor(w, mine, sum);
    const factsKey = factItems.map(cleanText).filter(Boolean).join('|');
    const titleRun = runs(title, w.lang);
    const byRun = runs(byText, w.lang);
    const sizeCls = titleSizeClass(title);
    const coverKey = [
      mine ? 'm' : 'b',
      w.cover || '',
      w.coverLost ? '1' : '0',
      w.binding || '',
      w.spineColor || '',
      w.short || '',
      title,
      authorText,
      currentTheme()?.id || '',
    ].join('|');
    const wantAbout = mine ? (w.title === 'Untitled' ? 'name' : '') : 'about';
    const wantUndo = !mine && lastLineChoice(w) === 'read';
    const showProgress = !mine && (sum.progress > 0 || sum.markCount > 0 || sum.lastRead);
    const statusItems = showProgress ? statusFor(sum) : [];
    const statusKey = statusItems.map(cleanText).filter(Boolean).join('|');
    const strandKey = showProgress ? `${Math.round(sum.progress * 1000)}|${sum.markCount}` : '';
    const descKey = !mine ? cleanText(w.description) : '';
    const excerptKey = !descKey ? `${w.id}|${mine ? 'm' : 'b'}|${sum.pct >= 100 && sum.markCount > 0 ? 'mark' : sum.progress > 0 ? 'paused' : 'first'}` : '';
    const said = cleanText(mine ? (w.premise || w.synopsis) : w.note);

    // Same-book redraw: patch only what changed in place so focus, pressed buttons,
    // expanded descriptions ("More"), and scroll position all stay intact.
    if (mounted && prevId === w.id && mounted.id === w.id && mounted.inner.isConnected) {
      const savedFocus = captureFocus();
      const prevScrollTop = el.scrollTop;
      el.hidden = false;
      el.setAttribute('aria-label', title);
      if (w.dir === 'rtl') el.dataset.dir = 'rtl';
      else delete el.dataset.dir;

      if (mounted.coverKey !== coverKey) {
        for (const host of mounted.coverEl.querySelectorAll('.lib-flap-theme-cover')) host._leave?.();
        const nextCover = buildCover(w, open, sum.openWord, access);
        mounted.coverEl.replaceWith(nextCover);
        mounted.coverEl = nextCover;
        mounted.coverKey = coverKey;
      } else {
        mounted.coverEl.setAttribute('aria-label', `${sum.openWord} ${title}`);
      }

      if (byText !== mounted.byText) {
        mounted.byText = byText;
        if (byText) {
          if (!mounted.byEl) {
            mounted.byEl = h('p', { class: 'lib-by lib-flap-by', ...byRun }, byText);
            mounted.idCol.prepend(mounted.byEl);
          } else {
            mounted.byEl.textContent = byText;
          }
        } else {
          mounted.byEl?.remove();
          mounted.byEl = null;
        }
      }

      if (title !== mounted.title) {
        mounted.title = title;
        mounted.heading.className = 'lib-title lib-flap-title' + (sizeCls ? ' ' + sizeCls : '');
        if (mine) mounted.heading.textContent = title;
        else {
          const link = mounted.heading.querySelector('.lib-flap-name');
          if (link) { link.textContent = title; link.setAttribute('href', aboutHref(w.id)); }
        }
      }

      if (factsKey !== mounted.factsKey) {
        mounted.factsKey = factsKey;
        const factsNodes = dotParts(factItems);
        if (factsNodes) {
          if (!mounted.factsEl) {
            mounted.factsEl = h('p', { class: 'lib-of lib-flap-facts' });
            mounted.idCol.append(mounted.factsEl);
          }
          mounted.factsEl.replaceChildren(...factsNodes);
        } else {
          mounted.factsEl?.remove();
          mounted.factsEl = null;
        }
      }

      if (mounted.openBtn.textContent !== sum.openWord) mounted.openBtn.textContent = sum.openWord;
      mounted.openBtn.setAttribute('aria-label', `${sum.openWord} ${title}`);

      if (wantAbout !== mounted.wantAbout) {
        mounted.wantAbout = wantAbout;
        mounted.aboutEl?.remove();
        mounted.aboutEl = wantAbout === 'name'
          ? h('a', { class: 'word lib-flap-sec', href: `#studio/${w.id}?name` }, 'Name it')
          : wantAbout === 'about'
            ? h('a', { class: 'word lib-about lib-flap-sec', 'aria-label': 'About ' + title, href: aboutHref(w.id) }, 'About')
            : null;
        if (mounted.aboutEl) {
          if (mounted.undoEl?.parentElement === mounted.actionRow) mounted.actionRow.insertBefore(mounted.aboutEl, mounted.undoEl);
          else mounted.actionRow.append(mounted.aboutEl);
        }
      } else if (mounted.aboutEl && wantAbout === 'about') {
        mounted.aboutEl.setAttribute('aria-label', 'About ' + title);
      }

      if (wantUndo && !mounted.undoEl) {
        mounted.undoEl = makeStillReadingBtn(w, title);
        mounted.actionRow.append(mounted.undoEl);
      } else if (!wantUndo && mounted.undoEl) {
        mounted.undoEl.remove();
        mounted.undoEl = null;
      }

      if (showProgress) {
        if (!mounted.progressEl) {
          const threadLine = h('div', { class: 'lib-thread', 'aria-hidden': 'true' });
          const statusEl = h('p', { class: 'lib-flap-status' });
          mounted.threadLine = threadLine;
          mounted.statusEl = statusEl;
          mounted.progressEl = h('div', { class: 'lib-flap-progress' },
            h('div', { class: 'lib-trace' }, threadLine),
            statusEl);
          mounted.actionRow.after(mounted.progressEl);
          mounted.strandKey = '';
          mounted.statusKey = '';
        }
        if (statusKey !== mounted.statusKey) {
          mounted.statusKey = statusKey;
          const statusNodes = dotParts(statusItems);
          if (statusNodes) {
            if (!mounted.statusEl) {
              mounted.statusEl = h('p', { class: 'lib-flap-status' });
              mounted.progressEl.append(mounted.statusEl);
            }
            mounted.statusEl.replaceChildren(...statusNodes);
          } else {
            mounted.statusEl?.remove();
            mounted.statusEl = null;
          }
        }
        if (strandKey !== mounted.strandKey) {
          mounted.strandKey = strandKey;
          if (sum.progress > 0) mounted.threadLine.style.setProperty('--read-to', Math.min(100, sum.progress * 100) + '%');
          else mounted.threadLine.style.removeProperty('--read-to');
          const line = mounted.threadLine;
          const paint = () => drawProgressStrand(line, w, sum.marks, sum.progress);
          if (window.requestIdleCallback) window.requestIdleCallback(paint, { timeout: 300 });
          else requestAnimationFrame(paint);
        }
      } else if (mounted.progressEl) {
        mounted.progressEl.remove();
        mounted.progressEl = null;
        mounted.threadLine = null;
        mounted.statusEl = null;
        mounted.strandKey = '';
        mounted.statusKey = '';
      }

      if (descKey !== mounted.descKey) {
        mounted.descKey = descKey;
        mounted.excerptKey = '';
        const descEl = !mine ? renderDescription(w, { maxParas: 3, maxChars: 640, className: 'bk-desc lib-flap-desc' }) : null;
        if (descEl) {
          mounted.aboutTextSlot.replaceChildren(descEl);
          mounted.aboutTextSlot.hidden = false;
        } else {
          mounted.aboutTextSlot.replaceChildren();
          mounted.aboutTextSlot.hidden = true;
        }
      }
      if (!descKey && access && excerptKey !== mounted.excerptKey) {
        mounted.excerptKey = excerptKey;
        const mySeq = ++seq;
        const slotEl = mounted.aboutTextSlot;
        access().then(may => passage(w, may)).catch(() => null).then(p => {
          if (dead || mySeq !== seq || !slotEl.isConnected) return;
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
          slotEl.replaceChildren(h('p', { class: 'lib-flap-kicker' }, kicker), excerptLink);
          slotEl.hidden = false;
        });
      }

      if (said !== mounted.noteText) {
        mounted.noteText = said;
        if (said) {
          const nextNote = h('p', { class: 'lib-said lib-flap-note mk-you', html: md(said) });
          if (mounted.noteEl) mounted.noteEl.replaceWith(nextNote);
          else mounted.aboutTextSlot.after(nextNote);
          mounted.noteEl = nextNote;
        } else {
          mounted.noteEl?.remove();
          mounted.noteEl = null;
        }
      }

      const chapRes = buildChaptersSection(w, mine, sum);
      if (chapRes.key !== mounted.chaptersKey) {
        mounted.chaptersKey = chapRes.key;
        if (chapRes.node) {
          if (mounted.chaptersEl) mounted.chaptersEl.replaceWith(chapRes.node);
          else (mounted.noteEl || mounted.aboutTextSlot).after(chapRes.node);
          mounted.chaptersEl = chapRes.node;
        } else {
          mounted.chaptersEl?.remove();
          mounted.chaptersEl = null;
        }
      }

      const marksRes = buildMarksSection(w, mine, sum);
      if (marksRes.key !== mounted.marksKey) {
        mounted.marksKey = marksRes.key;
        if (marksRes.node) {
          if (mounted.marksEl) mounted.marksEl.replaceWith(marksRes.node);
          else (mounted.chaptersEl || mounted.noteEl || mounted.aboutTextSlot).after(marksRes.node);
          mounted.marksEl = marksRes.node;
        } else {
          mounted.marksEl?.remove();
          mounted.marksEl = null;
        }
      }

      const shelfRes = buildShelfSection(sum);
      if (shelfRes.key !== mounted.shelfKey) {
        mounted.shelfKey = shelfRes.key;
        if (shelfRes.node) {
          if (mounted.shelfEl) mounted.shelfEl.replaceWith(shelfRes.node);
          else mounted.inner.append(shelfRes.node);
          mounted.shelfEl = shelfRes.node;
        } else {
          mounted.shelfEl?.remove();
          mounted.shelfEl = null;
        }
      }

      if (el.scrollTop !== prevScrollTop) el.scrollTop = prevScrollTop;
      restoreFocus(savedFocus);
      requestAnimationFrame(() => { if (!dead && mounted?.inner?.isConnected) { syncWrappedDots(mounted.inner); fitFlapTitle(mounted.inner); } });
      return;
    }

    stopCovers();
    const mySeq = ++seq;
    const savedFocus = captureFocus();

    const factsNodes = dotParts(factItems);
    const factsEl = factsNodes ? h('p', { class: 'lib-of lib-flap-facts' }, ...factsNodes) : null;
    const byEl = byText ? h('p', { class: 'lib-by lib-flap-by', ...byRun }, byText) : null;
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

    const aboutEl = wantAbout === 'name'
      ? h('a', { class: 'word lib-flap-sec', href: `#studio/${w.id}?name` }, 'Name it')
      : wantAbout === 'about'
        ? h('a', { class: 'word lib-about lib-flap-sec', 'aria-label': 'About ' + title, href: aboutHref(w.id) }, 'About')
        : null;

    const undoEl = wantUndo ? makeStillReadingBtn(w, title) : null;

    const closeBtn = h('button', {
      type: 'button',
      class: 'lib-flap-close',
      'aria-label': 'Close details',
      title: 'Close (Esc)',
      onclick: () => close(),
    }, '×');

    const coverEl = buildCover(w, open, sum.openWord, access);
    const idCol = h('div', { class: 'lib-flap-id' }, byEl, heading, factsEl);
    const head = h('header', { class: 'lib-flap-head' }, coverEl, idCol);
    const actionRow = h('div', { class: 'lib-flap-go' }, openBtn, aboutEl, undoEl);

    let progressEl = null;
    let threadLine = null;
    let statusEl = null;
    if (showProgress) {
      const statusNodes = dotParts(statusItems);
      threadLine = h('div', { class: 'lib-thread', 'aria-hidden': 'true' });
      if (sum.progress > 0) threadLine.style.setProperty('--read-to', Math.min(100, sum.progress * 100) + '%');
      statusEl = statusNodes ? h('p', { class: 'lib-flap-status' }, ...statusNodes) : null;
      progressEl = h('div', { class: 'lib-flap-progress' },
        h('div', { class: 'lib-trace' }, threadLine),
        statusEl);
    }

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

    const noteEl = said ? h('p', { class: 'lib-said lib-flap-note mk-you', html: md(said) }) : null;
    const chapRes = buildChaptersSection(w, mine, sum);
    const marksRes = buildMarksSection(w, mine, sum);
    const shelfRes = buildShelfSection(sum);

    const inner = h('div', { class: 'lib-flap-inner' + (soft && prevId !== w.id ? ' arriving' : '') },
      closeBtn,
      head,
      actionRow,
      progressEl,
      aboutTextSlot,
      noteEl,
      chapRes.node,
      marksRes.node,
      shelfRes.node);

    mounted = {
      id: w.id,
      inner,
      head,
      coverEl,
      coverKey,
      idCol,
      byEl,
      byText,
      heading,
      title,
      factsEl,
      factsKey,
      actionRow,
      openBtn,
      aboutEl,
      wantAbout,
      undoEl,
      closeBtn,
      progressEl,
      threadLine,
      statusEl,
      statusKey,
      strandKey,
      aboutTextSlot,
      descKey,
      excerptKey,
      noteEl,
      noteText: said,
      chaptersEl: chapRes.node,
      chaptersKey: chapRes.key,
      marksEl: marksRes.node,
      marksKey: marksRes.key,
      shelfEl: shelfRes.node,
      shelfKey: shelfRes.key,
    };

    el.hidden = false;
    el.setAttribute('aria-label', title);
    if (w.dir === 'rtl') el.dataset.dir = 'rtl';
    else delete el.dataset.dir;
    el.replaceChildren(inner);
    if (prevId !== w.id) el.scrollTop = 0;
    requestAnimationFrame(() => { if (!dead && el.isConnected) { syncWrappedDots(inner); fitFlapTitle(inner); } });
    document.fonts?.ready?.then(() => { if (!dead && inner.isConnected) { syncWrappedDots(inner); fitFlapTitle(inner); } });
    restoreFocus(savedFocus);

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
    destroy() { dead = true; seq++; shownId = null; mounted = null; stopCovers(); ro?.disconnect(); },
  };
}
