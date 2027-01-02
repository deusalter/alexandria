import { chosenFace, easier, family, resolveFace } from '../js/typefaces.js';
// The Reader: one book, open where you left it. mount(host, route, ctx) puts it in a place and returns
// { destroy, focus, show(route) }. Everything it needs from the app comes in ctx; it knows no theme and no server.
import { makeFlow } from './flow.js';
import { capitals, dropSkip, h, printed } from './set.js';
import { capitals as legible } from '../js/script.js';
import { endsWith } from '../js/how-far.js';
import { headOf, rangeOf } from './offsets.js';
import { openBook, nameOf, pattern } from './book.js';
import { emit, on } from '../js/bus.js';
import { chapterNameAt, displayHeadingTitle, headingWithPage } from '../js/found-headings.js';
import { UNSPACED } from '../js/match.js';
import { bring } from './margin.js';
import { makeNotes } from './notes.js';
import { makePassage } from './passage.js';
import { daysHref } from '../js/edge.js';
import { makePanel, numberOf } from './panel.js';
import { makeWord, cleanWord } from './word.js';
import { makeTypeLine, fit, fits, readingType } from './type.js';
import { makeOriginal } from './original.js';
import { makeVisit } from './visit.js';
import { readingTime } from './pace.js';
import { makeBookPages, formatPage } from './book-pages.js';
import { makePlate, plateAt } from './plate.js';
import { bookPage, bookText } from '../aloud/book.js';
import { makeReading } from '../aloud/reading.js';
import { altKey, ariaKeys, isMac, keyLabel, macsPress, keyed, optionWrites } from '../js/commands.js';
import { fullscreen } from '../js/fullscreen.js';
import { headSpace } from '../js/head-space.js';
import { focusReaderContents, foldReaderForOriginal, isLeft, isRailOpen, justDismissedPeek, peekRail } from '../js/rail.js';
import { endPress, isRealControl, PAGE_THINGS, pressClosed, swallowPress } from '../js/overlay.js';
import { bookQuestions } from '../js/book-questions.js';
import { makePageWheel } from '../js/wheel.js';

// What stands on the paper while the words are on their way: seen only when that takes a while.
export const waiting = (name, whose) => h('div', { class: 'reader-wait', 'aria-hidden': 'true' }, h('span', { class: 'wait-name', ...legible(name) }, name || ''), h('span', { class: 'wait-whose' }, whose || ''));

const REST = 2400, REST_BOOK = 4000, EDITING = 'input, textarea, select, [contenteditable]';

function ocrLanguageLabel(raw) {
  const s = String(raw || '').trim();
  if (!s) return 'English';
  if (/^[a-z]{2,3}(?:[-_][a-z0-9]{2,8})*$/i.test(s)) {
    try {
      const dn = new Intl.DisplayNames(['en'], { type: 'language' });
      const name = dn.of(s.replace(/_/g, '-').split('-')[0]);
      if (name) return name;
    } catch {}
  }
  return s;
}

function formatOcrError(msg) {
  const s = String(msg || '').trim();
  if (!s) return 'Could not read the text on this computer.';
  const m = /Optical recognition for (.+?) \(([^)]+)\) is not installed on this computer\.\s*(.*)$/i.exec(s);
  if (m) {
    const lang = m[1].trim(), hint = m[3].trim();
    if (/Windows Language Settings/i.test(hint)) return `${lang} language pack is not installed — add it in Windows Language Settings.`;
    if (/Apple Vision/i.test(hint)) return `${lang} is not supported by Apple Vision on this Mac.`;
    if (/Tesseract/i.test(hint)) return `${lang} language pack is not installed — add the Tesseract language pack.`;
    return `${lang} language pack is not installed.`;
  }
  return s;
}

// ctx: { A, api, chapter(id), stuck(message, again), store, go(address), replace(address, {state}), furniture(P), glosses(P), ask(sel), local, session, scale(), tuned(), empty(host), remember, source, opened(P), quiet(yes), over(), original(work) }
export function mount(host, route, ctx) {
  const { store } = ctx, last = store.get('last.reader', null);
  const book = openBook(ctx, route.arg) || openBook(ctx, last) || openBook(ctx, ctx.A.works?.[0]?.id);
  if (!book) { const left = ctx.empty(host); return { destroy() { left?.(); host.replaceChildren(); }, focus() { host.querySelector('a, button')?.focus(); }, show: () => false }; }
  const KEY = { place: 'place.' + book.work.id, last: 'last.' + book.work.id, marks: 'bookmarks.' + book.work.id, leaf: 'leaf.' + book.work.id, original: 'original.' + book.work.id, print: 'printPages.' + book.work.id };
  const savedType = store.get('type', null);
  let type = readingType(store, ctx.A), printPages = !!store.get(KEY.print, false), at = null, trail = [], dead = false, suspended = false, snapEnv = '', sheetKept = 0, rested = null, named = null, asked = null, late = false;
  let byHistory = false;   // what you see was brought by the history (Back or Forward), and nothing has been jumped to since
  if (!ctx.quote && !ctx.trial && typeof savedType?.turned !== 'boolean' && type.turned) {
    store.set('type', { ...(savedType && typeof savedType === 'object' ? savedType : {}), turned: true }, { immediate: true });
  }
  const seqOf = (k) => (typeof store.seq === 'function' ? store.seq(k) : Math.round((store.when?.(k) || 0) * 1000));
  const sameSpot = (a, b) => Boolean(a && b && a.textId === b.textId && (a.block || null) === (b.block || null) && Math.abs((a.at || 0) - (b.at || 0)) <= 12);
  let placeSeq = seqOf(KEY.place), placeDirty = false, syncedOffer = null, syncMoving = false, offeringSync = false, syncAct = null, resumeSync = false;
  const visit = makeVisit({ store, work: book.work.id, place: KEY.place, last: KEY.last, all: () => all, upTo: (id) => upTo(id) });
  const opened = (id) => { if (!book.work.guide) store.set('last.reader', id); store.set(KEY.last, id); };   // the chapter you read last, in all your books and in this one

  // ---- the parts ----
  const scroller = h('div', { class: 'page-run', tabindex: '-1' }), place = h('div', { class: 'read-place' }), status = h('div', { class: 'read-status', role: 'status' });
  const word = (name, key, fn) => h('button', { type: 'button', title: `${name} (${key})`, 'aria-description': '', 'aria-keyshortcuts': ariaKeys('Alt ' + key), onclick: (e) => fn(e.currentTarget) }, name);
  const buttons = { contents: word('Contents', 'C', (b) => togglePanel('contents', b)), search: word('Find', 'F', (b) => togglePanel('search', b)), mark: word('Bookmark', 'B', () => bookmark()), pages: word('Pages', 'P', () => togglePages()), ...(!ctx.quote && { full: word('Full', 'F11', () => toggleFull()) }), type: word('Type', 'Y', (b) => toggleType(b)) };
  const file = ctx.original?.(book.work) || null;
  let scan = !!file?.scan;
  buttons.pages.classList.add('foot-pages');
  buttons.full?.classList.add('foot-pages', 'foot-full');
  const actsFar = h('div', { class: 'acts far' }, buttons.mark, buttons.pages, buttons.full, buttons.type);
  const ensureOriginalButton = () => {
    if (!file || scan || buttons.original) return;
    buttons.original = word('Original', 'O', (b) => original.toggle(b, leafOf(at)));
    actsFar.insertBefore(buttons.original, buttons.type);
    letters.o = () => original.toggle(buttons.original, leafOf(at));
    pressed();
    fitFoot?.();
  };
  const ocrFoot = book.work.sourceFormat === 'pdf' && book.work.scanned ? h('div', { class: 'ocr-foot', hidden: true }) : null;
  const ocrNotice = h('div', { class: 'ocr-notice', role: 'alert', hidden: true });
  const ocrCrop = h('div', { class: 'ocr-crop', role: 'tooltip', hidden: true });
  const actsNear = h('div', { class: 'acts' }, buttons.contents, buttons.search, ocrFoot);
  const middle = h('div', { class: 'middle' }, place, status);
  const foot = h('div', { class: 'read-foot even' }, actsNear, middle, actsFar);
  const label = h('div', { class: 'thread-label', hidden: true }), thread = h('div', { class: 'read-thread', 'aria-hidden': 'true' }), ribbon = h('div', { class: 'ribbon', 'aria-hidden': 'true', hidden: true });
  const turns = [-1, 1].map((d) => h('button', { type: 'button', class: 'turner ' + (d < 0 ? 'prev' : 'next'), tabindex: '-1', 'aria-label': d < 0 ? 'Page back' : 'Page on', onclick: () => { if (flow.type.turned) away(true); flow.turn(flow.rtl ? -d : d); } }, d < 0 ? '‹' : '›'));
  const root = h('div', { class: 'reading-host' }, h('h1', { class: 'sr-only', 'aria-level': ctx.quote ? 2 : null }, book.work.title), scroller, ...turns, ribbon, ocrNotice, foot, thread, label, ocrCrop); host.append(root);

  // ---- the page as it was printed: beside its words, or in place of them when it was only scanned ----
  const leaves = new Map();   // what a printed page calls itself
  const original = file && makeOriginal({ host: root, file, scale: ctx.scale, page: scan ? store.get(KEY.leaf, 1) : 1, open: scan || !!store.get(KEY.original, false), label: (n) => leaves.get(n),
    onPage(n, byUser = true) { if (!scan) return; const save = Boolean(byUser && !syncMoving); if (ocrHold) ocrHold = { page: n, block: null }; if (save) { store.set(KEY.leaf, n); placeDirty = true; } tellPlace(null, { save, forceSave: save }); }, onOpen(yes) { store.set(KEY.original, yes); pressed(); if (yes) foldReaderForOriginal(); if (flow.type.turned) flow.reflow(ocrAnchorPlace() || undefined); }, onClose: (from) => refocus(from) });
  function pressed() { buttons.original?.setAttribute('aria-pressed', String(original.open)); }
  const leafOf = (p) => { const P = flow.active; if (!P || !p) return 0; const b = p.block ? P.blocks.get(p.block)?.b : P.chapter.blocks[0]; return (b?.pageBreaks || []).findLast((x) => x.offset <= (p.at || 0))?.page || b?.page || 0; };

  // ---- the page ----
  const colophon = (P) => {
    if (!book.work.machineReading && !P.chapter.machineReading) return '';
    const lang = P.chapter.ocr?.language || book.work.ocr?.language || book.work.language || 'en';
    return `Read by a machine · ${ocrLanguageLabel(lang)}`;
  };

  const faceId = () => chosenFace(store, 'reading', book.work.id);
  let specimen, previewingFace = false;
  const edge = () => easier(specimen ?? faceId()) ? store.get('face.alignment.' + (specimen ?? faceId()), 'ragged') : type.edge;
  function setFace(id = faceId(), cut = family(id)) {
    if (cut) {
      scroller.style.setProperty('--reader-face', cut + ',');
    } else {
      scroller.style.removeProperty('--reader-face');
      resolveFace(id, () => { if (!dead && specimen === undefined && faceId() === id) { setFace(); flow.setType(tuned(), at); } });
    }
  }
  setFace();
  const tuned = () => { const t = ctx.tuned?.() || {}; return fit({ ...type, edge: edge(), ...Object.fromEntries(Object.entries(t).filter(([, v]) => v != null)), ...(scan && { turned: false }) }); };
  let bookPages = null, pageTarget = null;
  const usingPrintPages = () => Boolean(printPages && bookPages?.hasPrintPages());
  function syncPrintPages({ settle = false } = {}) {
    const on = usingPrintPages();
    if (root.classList.contains('print-pages') === on) return;
    if (!settle || !flow.active) {
      root.classList.toggle('print-pages', on);
      return;
    }
    if (flow.type.turned) {
      const here = flow.place();
      root.classList.toggle('print-pages', on);
      flow.reflow(here);
    } else {
      flow.stay(() => {
        root.classList.toggle('print-pages', on);
        for (const c of book.chapters) {
          const Q = flow.pageOf(c.id);
          if (Q?.page?.isConnected) flow.settle(Q);
        }
      });
    }
  }
  const bookHref = !ctx.quote && !book.work.guide ? `#library/${encodeURIComponent(book.work.id)}/details` : null;
  const openBookPage = bookHref ? () => ctx.go(bookHref) : null;
  // While a scanned PDF is being recognised page by page, hold the block/page the person is reading.
  // Touching or scrolling moves this hold to where they now are; background page arrivals never overwrite it.
  let ocrHold = null; // { page: number, block: string | null }
  let ocrUpdating = false;
  let ocrSettledAt = 0;
  let ocrUserMoved = false;
  let ocrTurned = false;
  let ocrClickScrollTop = null;
  const pinTargetBlock = (P, pageNum) => (P && pageNum > 0 ? [...P.blocks.values()].find((x) => Number(x.b?.page) === pageNum) || null : null);
  const heldBlockOf = (P) => {
    if (!P || !ocrHold) return null;
    if (ocrHold.block && P.blocks.has(ocrHold.block)) return P.blocks.get(ocrHold.block);
    return pinTargetBlock(P, ocrHold.page);
  };
  const ocrAnchorPlace = () => {
    if (!ocrHold || scan || !flow.active) return null;
    const held = heldBlockOf(flow.active);
    return held ? { textId: flow.active.id, block: held.b.id, at: 0, top: 0.05 } : null;
  };
  const pinPlace = (p, { force = false } = {}) => {
    if (!p || !ocrHold || !flow.active) return p;
    const held = heldBlockOf(flow.active);
    if (!held) return p;
    const cur = p.block ? flow.active.blocks.get(p.block) : null;
    if (force || ocrUpdating || (performance.now() - ocrSettledAt < 250) || !cur || cur.b?.kind === 'pdf-page') {
      return { ...p, block: held.b.id, at: 0 };
    }
    return p;
  };
  const onOcrUserMove = (turned = false) => {
    ocrSettledAt = 0;
    ocrClickScrollTop = null;
    if (ocrHold && !scan) {
      ocrUserMoved = true;
      if (turned) ocrTurned = true;
    }
  };
  const syncOcrHoldAfterJump = () => {
    if (!ocrHold || scan || !flow.active) return;
    const anchor = flow.readingAnchor?.(0);
    if (anchor) {
      ocrHold = { page: anchor.page, block: anchor.kind === 'pdf-page' ? null : anchor.block };
      ocrUserMoved = false;
      ocrTurned = false;
      ocrClickScrollTop = null;
    }
  };
  const onOcrPointerDown = (e) => {
    if (!ocrHold || scan || !flow.active) return;
    const blkEl = e.target?.closest?.('.blk[data-block]');
    const entry = blkEl ? flow.active.blocks.get(blkEl.dataset.block) : null;
    if (entry && entry.b?.kind !== 'pdf-page') {
      const pg = Number(entry.b.page) || ocrHold.page;
      const moved = ocrHold.block !== entry.b.id || ocrHold.page !== pg;
      ocrHold = { page: pg, block: entry.b.id };
      ocrSettledAt = 0;
      ocrUserMoved = false;
      ocrTurned = false;
      ocrClickScrollTop = flow.type.turned ? null : scroller.scrollTop;
      if (moved && at) {
        at = { ...at, textId: flow.active.id, block: entry.b.id, at: 0 };
        tellPlace(null, { forceSave: true });
      }
    }
  };
  let line = null;
  let lastActiveAt = 0;
  const USER_QUIET_MS = 1800;
  let notes = null;
  const isReaderBusy = () => specimen !== undefined || flow?.leafBusy || ctx.voice?.now?.on || (performance.now() - lastActiveAt < USER_QUIET_MS) || notes?.showing || Boolean(root.contains(document.activeElement) && document.activeElement.matches(EDITING));
  const flow = makeFlow(scroller, {
    said: ctx.announce, beside: Boolean(ctx.quote), isBusy: isReaderBusy,
    chapters: book.chapters, load: book.load, book: ctx.quote || scan ? null : book.work, bookHref, onBookOpen: openBookPage, scan, type: tuned(), scale: ctx.scale, asset: ctx.asset && ((src) => ctx.asset(book.work.id, src)), colophon, endsAt: ctx.quote || scan || book.work.guide ? null : book.chapters[endsWith(book.chapters)]?.id, end: () => ctx.end?.(book.work), keys: book.work.guide ? keyLabel : null,
    notesUnder: () => ctx.notesUnder?.(), foldLeft: () => ctx.foldLeft?.(),
    items(P) { notes.items(P); voices(P); },
    openMarginCard: (P, it, btn) => { ctx.closeExplain?.({ silent: true }); notes.leaf.showCard(P, it, btn); },
    furniture: (P) => ctx.furniture?.(P), opens: (P) => ctx.opens?.(P, book.work, { n: book.chapters.findIndex((c) => c.id === P.id), of: book.chapters.length }), onProgress() {},
    folioPair: (P, sheetIdx, spread, rtl) => (bookPages ? (usingPrintPages() ? bookPages.printFolioPair(P, sheetIdx, spread, rtl) : bookPages.folioPair(P, sheetIdx, spread, rtl)) : ['', '']),
    bedFolios: (P, sheetIdx, spread, rtl) => {
      if (!bookPages) return { leftNum: '', leftOf: '', leftCh: '', rightNum: '', rightOf: '', rightCh: '' };
      const c = book.chapter(P.id);
      let chName = '';
      if (book.headings?.length) {
        const curAt = P === flow.active ? (flow.place() || at) : null;
        const hd = curAt ? book.headingAt(curAt) : null;
        if (hd && !(curAt.block === hd.blockId && sheetIdx === 0)) chName = printed(displayHeadingTitle(hd.title), book.lang);
      } else {
        chName = sheetIdx === 0 || c?.range ? '' : printed(c?.title || c?.label || '', book.lang);
      }
      return bookPages.bedFolios(P, sheetIdx, spread, rtl, { printMode: usingPrintPages(), chapterName: chName });
    },
    onMeasured(id, n) { bookPages?.measured(id, n); }, counted: (id) => bookPages?.countedPages(id),
    onCount(P) { if (P === flow.active) bookPages?.sync(P, pageTarget?.textId === P.id ? 'goto' : 'settle'); },
    onReflow(P) { if (P) { bookPages?.sync(P, 'reflow'); flow.syncFolios(); } },
    onChapter(P) { notes.leaf.close(); if (flow.type.turned) ctx.closeExplain?.({ silent: true }); P.flow = flow; P.bookPages = bookPages; bookPages?.sync(P, pageTarget?.textId === P.id ? 'goto' : 'settle'); syncPrintPages({ settle: true }); setTimeout(() => { if (!dead) original?.leaves(P.col); }); setTimeout(notes.left); returns.then((r) => r?.opened(P)); quoting.then((q) => q?.opened(P)); for (const b of file ? P.chapter.blocks : []) for (const x of [b, ...(b.pageBreaks || [])]) if (x.page && x.pageLabel) leaves.set(x.page, x.pageLabel); ctx.opened?.(P); if (visit.on || asked?.holdLast || (panel?.open && panel.from)) late = true; else opened(P.id); if (trail.length && trail.at(-1).to !== P.id) { if (visit.on) trail.at(-1).to = P.id; else trail = []; } paint(); },
    // Reading on puts the app's bar out of the way; turning back brings it. Being put somewhere is neither.
    onPlace(p, went, byUser = false) {
      const fromOcr = ocrUpdating || (ocrHold && performance.now() - ocrSettledAt < 250);
      const clickStill = ocrClickScrollTop !== null && !flow.type.turned && Math.abs(scroller.scrollTop - ocrClickScrollTop) <= 2;
      if (ocrClickScrollTop !== null && !clickStill) ocrClickScrollTop = null;
      const userMoved = Boolean((went && !clickStill) || ocrUserMoved);
      if (ocrHold && !scan && flow.active) {
        if (fromOcr || !userMoved) {
          p = pinPlace(p, { force: true });
        } else {
          const prefer = ocrTurned ? 0 : ocrHold.page;
          ocrUserMoved = false;
          ocrTurned = false;
          const anchor = flow.readingAnchor?.(prefer);
          if (anchor) {
            ocrHold = { page: anchor.page, block: anchor.kind === 'pdf-page' ? null : anchor.block };
            const cur = p.block ? flow.active.blocks.get(p.block) : null;
            if (!cur || cur.b?.kind === 'pdf-page' || Number(cur.b?.page) !== anchor.page) {
              p = { ...p, block: anchor.block, at: 0 };
            }
          }
        }
      }
      const prevAt = at; if (!flow.type.turned) { if (p.read && at && p.book !== at.book) ctx.quiet?.(p.block != null && p.book > at.book); else if (p.block == null) ctx.quiet?.(false); } at = p; bookPages?.sync(flow.active, pageTarget?.textId === flow.active?.id ? 'goto' : 'settle'); if (p.read && prevAt && p.book !== prevAt.book) bookPages?.noteMove?.(flow.active, p.book > prevAt.book ? 1 : -1); passage.moved(went);
      // A place pinned while a scan is being read into words is not a move of yours.
      const counted = Boolean(fromOcr || (ocrHold && !scan && !userMoved)), moved = !syncMoving && !asked?.coming && Boolean(byUser) && !counted;
      if (moved) placeDirty = true;
      tellPlace(null, { counted, save: moved, forceSave: moved });
    }, onTrouble: (e, again) => trouble(e, again),
    onTurn() { onOcrUserMove(true); putOut(); notes.leaf.close(); ctx.closeExplain?.({ silent: true }); ctx.askOnTurn?.(); look?.close(); line?.fit(); noteActivity(); if (flow.type.turned) away(true); },
    onSet(gone) { notes.leaf.resize(); notes.reposition(); bookPages?.pause(false); panel.resize(); line?.fit(); look?.resize(); passage.set(gone); if (aloud?.active) aloud.draw(); if (atPlace && looking) highlight(looking, lookingAt, { keep: true }); lastFootFit.ok = false; fitFoot(); },   // a face that came late moves the margin the panel stands on
    onOverlays() { if (dead || suspended) return; notes.reposition(); notes.leaf.resize(); line?.fit(); look?.resize(); if (passage.on) passage.set(false); if (aloud?.active) aloud.draw(); if (atPlace && looking) highlight(looking, lookingAt, { keep: true }); panel.resize(); lastFootFit.ok = false; fitFoot(); },
  });
  const noteActivity = () => { lastActiveAt = performance.now(); bookPages?.pause(true); };
  const onBookScroll = () => noteActivity();
  const onOcrScrollMove = () => { if (!flow.type.turned) onOcrUserMove(false); };
  const onPinKey = (e) => { if (ocrHold && !flow.type.turned && ['ArrowDown', 'ArrowUp', 'PageDown', 'PageUp', ' ', 'Home', 'End', '[', ']'].includes(e.key) && !ocrFoot?.contains(e.target)) onOcrUserMove(false); };
  scroller.addEventListener('scroll', onBookScroll, { passive: true });
  scroller.addEventListener('wheel', onOcrScrollMove, { passive: true });
  scroller.addEventListener('pointerdown', onOcrPointerDown, { passive: true });
  scroller.addEventListener('touchstart', onOcrScrollMove, { passive: true });
  document.addEventListener('keydown', onPinKey, { capture: true, passive: true });
  document.addEventListener('keydown', noteActivity, { capture: true, passive: true });
  document.addEventListener('pointerdown', noteActivity, { capture: true, passive: true });
  document.addEventListener('selectionchange', noteActivity, { passive: true });
  bookPages = makeBookPages({
    book, flow, faceId,
    isPreviewing: () => specimen !== undefined,
    isBusy: isReaderBusy,
    onUpdate: () => {
      if (!dead && !suspended) {
        tellPlace(null, { counted: true });
        if (!ocrUpdating && at && !scan && !visit.on && flow.active) {
          const cur = store.get(KEY.place, null);
          const sameSaved = Boolean(cur && cur.textId === at.textId && (cur.block ?? null) === (at.block ?? null) && (cur.at ?? 0) === (at.at ?? 0));
          const pos = sameSaved ? bookPages.position(flow.active) : null;
          if (sameSaved && pos && pos.page >= 1 && seqOf(KEY.place) <= placeSeq && !(syncedOffer && syncedOffer.seq >= placeSeq)) {
            const layout = bookPages.layout || cur.layout;
            const printLabel = usingPrintPages() ? bookPages.printLabelAt(flow.active, at.block, at.at || 0) : '';
            const nextCertain = Boolean(pos.certain);
            if (cur.page !== pos.page || cur.certain !== nextCertain || (layout && cur.layout !== layout) || (printLabel && cur.printPage !== printLabel)) {
              store.set(KEY.place, { ...cur, page: pos.page, certain: nextCertain, ...(layout ? { layout } : {}), ...(printLabel ? { printPage: printLabel } : {}) });
              placeSeq = seqOf(KEY.place);
            }
          }
        }
        flow.syncFolios();
        if (panel.open) panel.draw();
        emit('reader:place', { workId: book.work.id, textId: at?.textId || null, block: at?.block || null, counted: true });
      }
    },
  });
  syncPrintPages();
  const notesCtx = { ...ctx, remember: (action, a) => { ctx.remember?.(action, a); if (action === 'add' && !dead) bookPages?.capture(flow.pageOf(a?.textId) || flow.active); } };
  notes = makeNotes({ host: root, scroller, flow: () => flow, ctx: notesCtx, byKey: () => passage.on, say, hush, lookUp: ctx.api && ((sel) => lookUp(sel)), explain: !ctx.quote && ctx.explain ? ((sel) => explainPassage(sel)) : null });
  const returns = import('./returns.js').then((m) => dead ? null : m.makeReturns({ ctx, flow: () => flow, book, say }), () => null), quoting = import('./quoting.js').then((m) => dead || !ctx.api ? null : m.makeQuoting({ ctx, flow: () => flow }), () => null);   // they come a while after the chapter does
  const passage = makePassage({ root, scroller, foot, flow: () => flow, notes: () => notes, go, announce: ctx.announce });
  // What the agents say, at the left. When the archive was read again, what is new comes in, what is gone goes, and what says
  // something else now says it in the same place. The rest is not touched. True if anything changed.
  function voices(P) {
    const openExplainId = ctx.explainId?.() || null;
    const come = (ctx.glosses?.(P) || []).filter((g) => P.blocks.has(g.target) && (!openExplainId || g.id !== openExplainId)); let moved = false;
    for (const it of [...P.items.left, ...P.items.right].filter((x) => x.said || x.summons)) {
      const i = come.findIndex((g) => g.id === (it.summons || it.said)), g = i < 0 ? null : come.splice(i, 1)[0], old = it.el, there = !!g || !!(it.summons && ctx.A.get(it.summons));
      if (old.says == null || it.answering?.()) continue;   // open, or not yet all said
      if (it.whole) { const told = g ? g.el.says : there; if (told !== old.says && told !== old.told) inFull(P, it); old.told = told; continue; }
      if (g ? g.el.says === old.says && (it.summons || g.target === it.block) : there) continue;
      change(P, it, g); moved = true;
    }
    for (const g of come) { moved = true; flow.add(P, 'left', { el: g.el, anchor: P.blocks.get(g.target).el, block: g.target, quote: g.quote, agent: g.agent, kind: 'agent', summons: g.summons, said: g.id, ...(Number.isInteger(g.start) ? { start: g.start } : {}), ...(g.explain && { explain: true, wholePage: Boolean(g.wholePage), fold: false }) }); }
    return moved;
  }
  /** Puts g where the card stood, open if you had it open, with the keyboard if it was there; or takes the card away. */
  function change(P, it, g) {
    const old = it.el, at = old.contains(document.activeElement), open = old.querySelector('.gloss-toggle[aria-expanded=true]'), asked = it.anchor?.matches?.('.asked') && it.anchor;
    if (!g) { flow.drop(P, old); for (const m of asked ? [asked, ...(asked.rest || [])] : []) { const p = m.parentNode; m.replaceWith(...m.childNodes); p?.normalize(); } }
    else { flow.swap(P, it, g.el); it.agent = g.agent; it.quote = g.quote; if (it.said && g.target && g.target !== it.block) Object.assign(it, { block: g.target, anchor: P.blocks.get(g.target).el }); if (open) g.el.querySelector('.gloss-toggle[aria-expanded]')?.click(); }
    if (at) (g?.el.querySelector('.gloss-toggle') || g?.el.querySelector('button, a') || P.col).focus({ preventScroll: true });
  }
  // A conversation you had open says all you saw. The list the archive gives may be behind it, and has no answer that was
  // stopped: before anything is changed, the whole conversation is asked for.
  async function inFull(P, it) {
    const old = it.el; let g;
    try { g = await it.whole(); } catch (e) { console.error(e); }
    if (g === undefined) { old.told = null; return; }   // with the next news, then
    if (dead || it.el !== old || it.answering?.() || !P.col.isConnected || !(P.items.left.includes(it) || P.items.right.includes(it)) || g?.el.says === old.says) return;
    flow.stay(() => { change(P, it, g); flow.settle(P); });
  }

  // ---- where you are ----
  let pace, placed = null, marked = null, countShown = '';
  const bookTitle = book.work.short || book.work.title || '';
  const bookLink = bookHref && bookTitle
    ? h('a', {
        class: 'read-book' + (capitals(bookTitle) ? ' capitals' : ''),
        href: bookHref,
        title: book.work.title || bookTitle,
        onclick: (e) => {
          if (e.button || e.ctrlKey || e.metaKey || e.altKey || e.shiftKey) return;
          e.preventDefault();
          ctx.go(bookHref);
        },
      }, h('bdi', null, printed(bookTitle, book.lang)))
    : null;
  const count = h('span', { class: 'read-n', title: 'Go to page (G)', onclick: () => { if (!scan) toggleGoto(count); } });
  const leftEl = h('span', { class: 'read-left', hidden: true });
  const tailEl = h('span', { class: 'read-tail' }, leftEl);
  const FOOT_MODES = ['foot-no-year', 'foot-no-time', 'foot-no-left', 'foot-wide', 'foot-flow', 'foot-compact', 'foot-no-name', 'foot-least', 'foot-page-only', 'foot-no-page'];
  // Order of giving way when the foot is tight (at any window width or text scale):
  // 1) the way to "Your reading", 2) reading time (leaving "N left in this chapter"),
  // 3) "N left in this chapter" last, 4) unequal 1fr slack yields to auto and name/way-back shortens,
  // 5) Pages/Full yield to Type and padding tightens, 6) the name goes,
  // 7) Listen steps aside: it has its key, 8) the page stands without "of N".
  // The page number (.read-n) is never cut: with no room for it at all, it is not there.
  let fitFrame = 0, fitCycling = false;
  const held = new Map();   // where the line starts, for each window and type it has stood in: it is decided once
  let footPressing = false, footLayoutPending = false, footPlacePending = false, footReleaseTimer = 0;
  let lastFootFit = { ok: false, w: 0, fs: '', placed: null, leftHidden: null, marked: false, hasTime: false, whereLen: 0, leftLen: 0, approx: null };
  let countShape = '', countPageNode = null, countTotalNode = null;
  function fitFoot(opts) {
    if (opts?.cycling) fitCycling = true;
    if (!dead && !fitFrame) fitFrame = requestAnimationFrame(() => {
      const cycling = fitCycling;
      fitFrame = 0; fitCycling = false;
      layoutFoot({ cycling });
    });
  }
  function fitFootNow(opts) {
    const cycling = Boolean(opts?.cycling || fitCycling);
    if (fitFrame) { cancelAnimationFrame(fitFrame); fitFrame = 0; }
    fitCycling = false;
    layoutFoot({ cycling });
  }
  const onFontsLoaded = () => { lastFootFit.ok = false; fitFoot(); };
  let tailMeasureCtx = null;
  function measureFootText(s) {
    const cs = getComputedStyle(place);
    const fs = parseFloat(cs.fontSize) || 14;
    if (!s) return 0;
    tailMeasureCtx ||= document.createElement('canvas').getContext('2d');
    if (!tailMeasureCtx) return Math.ceil(s.length * fs * 0.52);
    tailMeasureCtx.font = `${cs.fontStyle} ${cs.fontWeight} ${cs.fontSize} ${cs.fontFamily}`;
    return Math.ceil(tailMeasureCtx.measureText(s).width);
  }
  function layoutFoot({ cycling = false } = {}) {
    if (dead || scan || !foot.isConnected || foot.classList.contains('saying')) return;
    if (footPressing) { footLayoutPending = true; if (cycling) fitCycling = true; return; }
    const f = foot.getBoundingClientRect();
    if (f.width <= 0) return;
    const prevFocus = document.activeElement;
    if (FOOT_MODES.some((m) => foot.classList.contains(m))) foot.classList.remove(...FOOT_MODES);
    const prevShiftStr = place.style.getPropertyValue('--tail-shift');
    const prevShift = parseFloat(prevShiftStr) || 0;
    const nameEl = place.querySelector(':scope > :is(.read-name, .way-back)');
    if (nameEl?.classList.contains('way-back') && nameEl.dataset.full && nameEl.textContent !== nameEl.dataset.full) {
      nameEl.textContent = nameEl.dataset.full;
    }
    const actsOut = () => actsFar.getBoundingClientRect().right > f.right + 0.5 || actsNear.getBoundingClientRect().left < f.left - 0.5;
    const actsHit = () => {
      const m = middle.getBoundingClientRect();
      const tr = tailEl.isConnected && tailEl.offsetWidth > 0 ? tailEl.getBoundingClientRect() : m;
      return m.width <= 0 || actsNear.getBoundingClientRect().right > Math.min(m.left, tr.left) + 0.5 || Math.max(m.right, tr.right) > actsFar.getBoundingClientRect().left + 0.5 || actsOut();
    };
    const coreOver = () => {
      if (foot.classList.contains('foot-flow')) return place.scrollWidth > place.clientWidth + 1;
      if (!count.textContent) return false;
      const pr = place.getBoundingClientRect(), cr = count.getBoundingClientRect();
      return cr.left < pr.left - 0.5 || cr.right > pr.right + 0.5;
    };
    const tight = () => coreOver()
      || Boolean(nameEl && nameEl.offsetWidth > 0 && nameEl.scrollWidth > nameEl.clientWidth + 1)
      || actsHit();
    const numCut = () => {
      if (!count.textContent) return false;
      const b = count.getBoundingClientRect(), p = place.getBoundingClientRect();
      return b.width <= 0 || b.left < p.left - 0.5 || b.right > p.right + 0.5
        || b.left < actsNear.getBoundingClientRect().right + 0.5
        || b.right > actsFar.getBoundingClientRect().left - 0.5
        || b.left < f.left - 0.5 || b.right > f.right + 0.5;
    };
    const curW = Math.round(f.width), curFs = document.documentElement.style.fontSize || '';
    const hasTime = Boolean(place.querySelector('.read-time, .read-year'));
    const curWhereLen = count.textContent.length, curLeftLen = leftEl.hidden ? 0 : leftEl.textContent.length;
    const footCs = getComputedStyle(foot);
    const rtl = footCs.direction === 'rtl';
    const gap = parseFloat(footCs.columnGap) || 12;
    const nearR = actsNear.getBoundingClientRect().right;
    const farL = actsFar.getBoundingClientRect().left;
    const freeLeft = nearR + gap;
    const freeRight = farL - gap;
    const freeW = freeRight - freeLeft;
    let pRect = place.getBoundingClientRect();
    let nameClip = nameEl && nameEl.offsetWidth > 0 ? Math.max(0, nameEl.scrollWidth - nameEl.clientWidth) : 0;
    let coreNaturalW = pRect.width + nameClip;
    if (!ctx.quote && nameEl?.classList.contains('way-back') && nameEl.dataset.short && coreNaturalW > freeW + 0.5) {
      nameEl.textContent = nameEl.dataset.short;
      pRect = place.getBoundingClientRect();
      nameClip = Math.max(0, nameEl.scrollWidth - nameEl.clientWidth);
      coreNaturalW = pRect.width + nameClip;
    }
    let baseL = pRect.left - prevShift, baseR = pRect.right - prevShift;
    if (!ctx.quote && coreNaturalW <= freeW + 0.5 && (nameClip > 1 || baseL < freeLeft - 0.5 || baseR > freeRight + 0.5)) {
      foot.classList.add('foot-wide');
      pRect = place.getBoundingClientRect();
      baseL = pRect.left - prevShift; baseR = pRect.right - prevShift;
      nameClip = nameEl && nameEl.offsetWidth > 0 ? Math.max(0, nameEl.scrollWidth - nameEl.clientWidth) : 0;
      coreNaturalW = pRect.width + nameClip;
    }
    const coreFits = !ctx.quote && nameClip <= 1 && pRect.width > 0 && pRect.width <= freeW + 0.5 && !actsOut() && !coreOver();

    if (coreFits) {
      const avail = Math.max(0, freeW - pRect.width);
      const fs = parseFloat(getComputedStyle(place).fontSize) || 14;
      const dotW = Math.ceil(fs * 0.95);
      const candleW = Math.ceil(fs * 1.25);
      const ps = pace?.state?.() || { keep: false, answered: true, hasTime: false, merged: false, hasYear: false, currentText: '', estTime: null };
      const hasLeft = !leftEl.hidden && Boolean(leftEl.textContent.trim());
      const leftW = hasLeft ? (leftEl.offsetWidth || (dotW + measureFootText(leftEl.textContent.trim()))) : 0;
      const wantTime = Boolean(ps.hasTime || (ps.keep && !ps.answered && ps.estTime));
      const timeObj = ps.hasTime ? { text: ps.currentText, merged: ps.merged } : (wantTime ? ps.estTime : null);
      const timeBtnW = timeObj?.text ? (dotW + measureFootText(timeObj.text) + Math.ceil(fs * 0.25)) : 0;
      const wantYear = Boolean(ps.hasYear || (ps.keep && !ps.answered));
      // Beside a time not yet given, the candle may come or not: the line is placed once, so half of it is allowed for.
      const yearW = wantYear ? (wantTime ? (ps.hasYear ? candleW : Math.ceil(candleW / 2)) : (dotW + candleW + measureFootText('Your reading') + Math.ceil(fs * 0.2))) : 0;
      const estAllW = wantTime ? ((timeObj?.merged ? timeBtnW : leftW + timeBtnW) + yearW) : (leftW + yearW);
      const estNoYearW = wantTime ? (timeObj?.merged ? timeBtnW : leftW + timeBtnW) : leftW;
      const liveW = () => (tailEl.isConnected ? tailEl.offsetWidth : 0);

      // Drop only what does not fit, in order: way to "Your reading", time, last the count.
      let targetTailW = 0;
      const fitsRung = (estW) => {
        const w = ps.answered ? liveW() : Math.max(estW, liveW());
        return w <= avail + 0.5 ? w : -1;
      };
      let chosen = fitsRung(estAllW);
      if (chosen >= 0) {
        targetTailW = chosen;
      } else {
        foot.classList.add('foot-no-year');
        chosen = fitsRung(estNoYearW);
        if (chosen >= 0) {
          targetTailW = chosen;
        } else {
          foot.classList.add('foot-no-time');
          chosen = hasLeft ? fitsRung(leftW) : 0;
          if (hasLeft && chosen >= 0) {
            targetTailW = chosen;
          } else {
            foot.classList.add('foot-no-left');
            targetTailW = 0;
          }
        }
      }

      // The line is centred when it is first seen, and stays: a guessed width that turns out wrong by a little moves nothing,
      // nor do a turned page or a face that came late. Only what would be cut or run into a button moves it, and only so far.
      const cs = getComputedStyle(place), totalW = pRect.width + targetTailW;
      const stand = [window.innerWidth, window.innerHeight, Math.round(f.width), cs.fontFamily, cs.fontSize, flow.type.turned].join('|');
      // Kept is the edge the line is read from: the left one, or the right one of a page that runs from the right.
      const low = rtl ? freeLeft + totalW : freeLeft, high = rtl ? freeRight : freeRight - totalW;
      const was = held.get(stand), centred = (f.left + f.right) / 2 + (rtl ? totalW : -totalW) / 2;
      const edge = Math.max(low, Math.min(high, was === undefined ? centred : f.left + was));
      if (count.textContent) held.set(stand, edge - f.left);
      const shift = Math.round((edge - (rtl ? baseR : baseL)) * 100) / 100;
      if (shift !== prevShift || (shift === 0 && prevShiftStr)) {
        if (shift) place.style.setProperty('--tail-shift', `${shift}px`);
        else place.style.removeProperty('--tail-shift');
      }
    } else {
      if (prevShiftStr) place.style.removeProperty('--tail-shift');
      foot.classList.add('foot-wide', 'foot-flow');
      if (!ctx.quote) {
        if (tight()) foot.classList.add('foot-no-year');
        if (tight()) foot.classList.add('foot-no-time');
        if (!leftEl.hidden && tight()) foot.classList.add('foot-no-left');
      } else {
        if (!leftEl.hidden && tight()) foot.classList.add('foot-no-left');
        if (place.querySelector('.read-time, .read-year') && tight()) foot.classList.add('foot-no-time');
      }
      if (nameEl?.classList.contains('way-back') && nameEl.dataset.short && (tight() || numCut() || actsHit())) {
        nameEl.textContent = nameEl.dataset.short;
      }
      // A name is read or it is not there: a letter or two before the dots is neither.
      const stray = () => [...place.querySelectorAll(':scope > :is(.read-book, .read-name)')].some((n) => n.offsetWidth > 0 && n.scrollWidth > n.clientWidth + 1 && n.clientWidth < 4 * (parseFloat(getComputedStyle(n).fontSize) || 14));
      if (numCut() || actsHit() || (nameEl?.classList.contains('way-back') && nameEl.offsetWidth < Math.min(nameEl.scrollWidth, 72))) {
        foot.classList.add('foot-compact');
      }
      if (numCut() || actsOut() || stray()) foot.classList.add('foot-no-name');
      if (numCut() || actsNear.getBoundingClientRect().right > actsFar.getBoundingClientRect().left + 0.5 || actsOut()) foot.classList.add('foot-least');
      if (numCut()) foot.classList.add('foot-page-only');
      if (numCut()) foot.classList.add('foot-no-page');
    }
    lastFootFit = { ok: true, w: curW, fs: curFs, placed, leftHidden: leftEl.hidden, marked, hasTime, whereLen: curWhereLen, leftLen: curLeftLen, approx: countShown.endsWith('|1') };
    if (prevFocus && prevFocus.isConnected && document.activeElement !== prevFocus && getComputedStyle(prevFocus).display !== 'none') {
      prevFocus.focus({ preventScroll: true });
    }
  }
  const stateOf = (p = at) => (p ? { block: p.block, at: p.at, ...(flow.stands(p) !== null && { top: flow.stands(p) }), ...(scan && original ? { leaf: original.page } : {}), ...(book.headings?.length && p.bookPage ? { page: p.bookPage } : {}), ...visiting() } : null);
  const fromOf = (p) => (p ? { hash: '#reader/' + p.textId, state: { block: p.block, at: p.at, ...(Number.isFinite(p.top) ? { top: p.top } : {}), ...(p.leaf != null ? { leaf: p.leaf } : {}), ...(book.headings?.length && p.bookPage ? { page: p.bookPage } : {}), ...('visit' in p ? { visit: p.visit, sought: p.sought } : {}) } } : null);
  let lastEmittedHeading = null;
  function foundSectionInfo(pos, curPlace) {
    if (!book.headings?.length || !curPlace?.textId) return null;
    const hi = book.headingIndexAt(curPlace);
    if (hi < 0) return null;
    const hd = book.headings[hi];
    const parsePg = (s) => Number(String(s || '').replace(/,/g, ''));
    const startPg = parsePg(bookPages.placeLabel({ textId: hd.textId, block: hd.blockId, frac: hd.frac }, false)) || pos.page;
    let endPg = pos.total;
    if (hi + 1 < book.headings.length) {
      const nextHd = book.headings[hi + 1];
      const nextPg = parsePg(bookPages.placeLabel({ textId: nextHd.textId, block: nextHd.blockId, frac: nextHd.frac }, false));
      if (Number.isFinite(nextPg) && nextPg >= startPg) endPg = Math.max(startPg, nextPg - 1);
    }
    return {
      index: hi,
      heading: hd,
      chapterPages: Math.max(1, endPg - startPg + 1),
      leftInChapter: Math.max(0, endPg - pos.page),
    };
  }
  // counted: only the number of the page is new. You have not moved, so nothing is kept: another window may be further on by now.
  function tellPlace(jumpedFrom = null, { counted = false, save = true, forceSave = false, words = false } = {}) {
    if (!at) return; const c = book.chapter(at.textId), top = at.block == null; original?.follow(leafOf(at));
    if (scan) { at.book = original.page / original.count; for (const b of flow.active?.col.querySelectorAll('.scanned button') || []) { const yes = +b.dataset.leaf === original.page; if (yes !== b.hasAttribute('aria-current')) { b.toggleAttribute('aria-current', yes); if (yes) b.scrollIntoView({ block: 'nearest' }); } } }
    const atStr = at.book.toFixed(4);
    if (thread._at !== atStr) { thread._at = atStr; thread.style.setProperty('--at', atStr); }
    if (!counted && save) keep({ force: forceSave, words });
    const pos = bookPages.position(flow.active);
    at.bookPage = pos.page; at.bookPages = pos.total;
    if (pos.certain) renumber(pos);   // a recount can be over at once, or much later
    const sec = foundSectionInfo(pos, at);
    let where = '', approx = false;
    if (scan) {
      where = Math.round(at.book * 100) + '%';
    } else if (usingPrintPages()) {
      const pLabel = bookPages.printLabelAt(flow.active, at.block, at.at || 0);
      where = pLabel ? (book.work.pageCount && /^\d+$/.test(pLabel) ? `p.\u00a0${formatPage(Number(pLabel))} of ${formatPage(book.work.pageCount)}` : `p.\u00a0${pLabel}`) : '';
    } else {
      where = `${formatPage(pos.page)} of ${formatPage(pos.total)}`;
      approx = !pos.certain;
    }
    const leftText = sec
      ? (!scan && !usingPrintPages() && !pos.inEnd && sec.chapterPages > 1 && sec.leftInChapter > 0
        ? `${formatPage(sec.leftInChapter)} left in this chapter`
        : '')
      : (!c.range && !scan && !usingPrintPages() && !pos.inEnd && pos.chapterPages > 1 && pos.leftInChapter > 0
        ? `${formatPage(pos.leftInChapter)} left in this chapter`
        : '');
    const name = book.headings?.length
      ? (sec ? displayHeadingTitle(sec.heading.title) : (!c.range && !top ? c.title || c.label : ''))
      : (top || c.range ? '' : c.title || c.label);
    const from = trail.at(-1), fromCh = from && book.chapter(from.textId);
    const sameFromLayout = Boolean(from?.bookPage && (!from.bookLayout || from.bookLayout === bookPages.layout));
    const fromPgAny = from && !scan
      ? (usingPrintPages()
        ? (bookPages.placeLabel(from, true) || from.printPage || '')
        : (sameFromLayout ? formatPage(from.bookPage) : (bookPages.placeLabel(from, false) || (from.bookPage ? formatPage(from.bookPage) : ''))))
      : '';
    let fromLabel = '';
    if (from && book.headings?.length) {
      const fromHd = book.headingAt(from);
      if (fromHd) {
        fromLabel = headingWithPage(printed(displayHeadingTitle(fromHd.title), book.lang), fromPgAny);
      }
    } else if (fromCh && !fromCh.range) {
      const rawLabel = fromCh.label || fromCh.title || '';
      const normCh = (s) => String(s || '').trim().toLowerCase();
      const repeatedFrom = Boolean(rawLabel && book.chapters.filter((x) => !x.range && normCh(x.label || x.title) === normCh(rawLabel)).length > 1);
      const fromPg = repeatedFrom ? fromPgAny : '';
      fromLabel = rawLabel ? printed(rawLabel, book.lang) + (fromPg ? `, p.\u00a0${fromPg}` : '') : '';
    }
    const sameSpot = from && (book.headings?.length
      ? (from.textId === at.textId && from.block === at.block)
      : (from.textId === from.to));
    const to = from && 'Back to ' + (sameSpot || !fromLabel ? 'where you were' : fromLabel), says = to || name;
    const shortTo = to && fromPgAny && ('Back to p. ' + fromPgAny).length < to.length ? 'Back to p. ' + fromPgAny : '';
    if (book.headings?.length) {
      const curKey = `${at.textId}:${sec ? sec.index : -1}`;
      if (curKey !== lastEmittedHeading) {
        lastEmittedHeading = curKey;
        emit('reader:place', { workId: book.work.id, textId: at.textId, block: at.block || null, headingIndex: sec ? sec.index : -1 });
      }
    }
    // Set only when it says something else: each word put on the page is work for all of it, and a button you stand on stays.
    // While a pointer is pressed down on a foot control, defer DOM mutations and relayout until release so the press never misses.
    if (footPressing) {
      footPlacePending = true;
    } else {
      if (says !== placed && to) {
        const wb = h('button', { type: 'button', class: 'way-back', ...keyed('Alt ←'), onclick: back }, to);
        wb.dataset.full = to;
        if (shortTo) wb.dataset.short = shortTo;
        place.replaceChildren(
          ...(bookLink ? [bookLink, h('span', { class: 'read-sep', 'aria-hidden': 'true' }, '·')] : []),
          wb,
          count, tailEl,
        );
      } else if (says !== placed) {
        const sameTitle = (a, b) => String(a || '').toLowerCase().replace(/[^\p{L}\p{N}]+/gu, ' ').trim() === String(b || '').toLowerCase().replace(/[^\p{L}\p{N}]+/gu, ' ').trim();
        const showName = name && (!bookLink || !sameTitle(name, bookTitle));
        place.replaceChildren(
          ...(bookLink ? [bookLink] : []),
          ...(showName ? [...(bookLink ? [h('span', { class: 'read-sep', 'aria-hidden': 'true' }, '·')] : []), h('bdi', { class: 'read-name' + (capitals(name) ? ' capitals' : '') }, printed(name, book.lang))] : []),
          count, tailEl,
        );
      } else if (to) {
        const wb = place.querySelector(':scope > .way-back');
        if (wb && (wb.dataset.full !== to || (wb.dataset.short || '') !== shortTo)) {
          wb.dataset.full = to;
          if (shortTo) wb.dataset.short = shortTo;
          else delete wb.dataset.short;
          lastFootFit.ok = false;
        }
      }
      const countKey = `${where}|${approx ? 1 : 0}`;
      if (countKey !== countShown) {
        countShown = countKey;
        const [page, total] = where.split(' of ');
        const shape = `${total ? 1 : 0}|${approx ? 1 : 0}`;
        if (shape === countShape && countPageNode) {
          if (countPageNode.data !== page) countPageNode.data = page;
          if (total && countTotalNode && countTotalNode.data !== total) countTotalNode.data = total;
        } else {
          countShape = shape;
          countPageNode = document.createTextNode(page);
          countTotalNode = total ? document.createTextNode(total) : null;
          count.replaceChildren(countPageNode, ...(total ? [h('span', { class: 'read-of' }, ' of ', ...(approx ? [h('span', { class: 'read-approx', 'aria-hidden': 'true' })] : []), countTotalNode)] : []));
        }
        if (!counted) emit('reader:place', { workId: book.work.id, textId: at.textId, block: at.block || null, counted: true });
      }
      if (leftEl.textContent !== leftText) leftEl.textContent = leftText;
      leftEl._pages = leftText ? Number(sec ? sec.leftInChapter : pos.leftInChapter) || 0 : 0;
      if (leftEl.hidden !== !leftText) leftEl.hidden = !leftText;
      if (gotoOpen) updateGotoHint();
      pace?.moved();
      const whereLen = where.length, leftLen = leftEl.hidden ? 0 : leftText.length;
      const needsFoot = !lastFootFit.ok || placed !== says || leftEl.hidden !== lastFootFit.leftHidden
        || whereLen !== lastFootFit.whereLen || leftLen !== lastFootFit.leftLen || approx !== lastFootFit.approx;
      placed = says;
      if (needsFoot) fitFootNow();
    }
    const bm = here(), m = !!bm;
    if (m) {
      let onLeft = false;
      if (flow.type.turned && flow.geo.spread && flow.active) {
        if (!bm.block) onLeft = true;
        else {
          const el = flow.active.blocks.get(bm.block)?.el;
          const w = el?._text && rangeOf(el, bm.at, bm.at + 1), r = w ? headOf(w) : el?.getClientRects()[0];
          const c = flow.active.col.getBoundingClientRect(), mid = c.left + flow.geo.measure + flow.geo.fold / 2;
          if (r && r.left < mid) onLeft = true;
        }
      }
      ribbon.classList.toggle('on-left', onLeft);
    }
    if (m !== marked) {
      if (footPressing) {
        footPlacePending = true;
      } else {
        marked = m; buttons.mark.textContent = m ? 'Bookmarked' : 'Bookmark'; buttons.mark.setAttribute('aria-pressed', String(m)); ribbon.hidden = !m; lastFootFit.ok = false; fitFootNow();
      }
    }
    if (counted) return;
    clearTimeout(sheetKept); rested = null;
    // Previewing rows in Contents/Search must not overwrite history until you commit the jump.
    if (panel?.open && panel.from && !jumpedFrom) return;
    // The address you came by stays while its chapter is on its way; one that names a passage, until you read on.
    if (!jumpedFrom && asked && (asked.coming || (asked.passage === at.textId && !at.read))) return; asked = null;
    if (jumpedFrom && ctx.push) {
      ctx.push('#reader/' + (named = at.textId), { state: stateOf(at), from: fromOf(jumpedFrom) });
      return;
    }
    const address = () => { rested = null; if (!dead) ctx.replace?.('#reader/' + (named = at.textId), { state: stateOf(at) }); };
    if (named !== at.textId) address(); else sheetKept = setTimeout(rested = address, 250);   // the chapter at once, the words when you rest
  }
  const closing = () => { clearTimeout(sheetKept); rested?.(); }; addEventListener('alexandria:closing', closing);   // or when the window closes: the app opens at the address
  const final = endsWith(book.chapters), atEnd = () => { const i = book.chapters.findIndex((c) => c.id === at.textId); return i > final || (i === final && at.sheet >= at.sheets); };
  const chapterFrac = (p) => {
    if (!p?.textId || typeof p.book !== 'number') return null;
    const i = book.chapters.findIndex((c) => c.id === p.textId);
    if (i < 0 || !chars[i]) return null;
    return Math.max(0, Math.min(1, Math.round(((p.book - starts[i]) * all / chars[i]) * 1e4) / 1e4));
  };
  function keep({ force = false, words = false } = {}) {   // at once: the window may close. words: the same place, now by the words that stand there; a newer one from elsewhere stays
    if (!at || syncMoving) return;
    const pos = !scan && flow.active ? bookPages.position(flow.active) : null;
    const printLabel = !scan && flow.active && usingPrintPages() ? bookPages.printLabelAt(flow.active, at.block, at.at || 0) : '';
    const frac = chapterFrac(at);
    const it = {
      textId: at.textId, block: at.block, at: at.at, book: Math.round(at.book * 1e4) / 1e4,
      ...(frac != null ? { frac } : {}),
      ...(pos && pos.page >= 1 ? { page: pos.page, certain: Boolean(pos.certain), ...(bookPages.layout ? { layout: bookPages.layout } : {}) } : {}),
      ...(printLabel ? { printPage: printLabel } : {}),
      ...(!scan && atEnd() && { end: true }),
    };   // end: on the last page of its last chapter, or behind it
    const was = visit.on; if (visit.holds(at)) { if (!book.work.guide) store.set('visiting', { ...it, work: book.work.id, began: visit.began, sought }); return; }
    const storeSeq = seqOf(KEY.place);
    const hasSaved = Boolean(store.get(KEY.place, null));
    if (!force) {
      if (syncedOffer && syncedOffer.seq >= placeSeq) return;
      if (storeSeq > placeSeq) return;
      if (!placeDirty && hasSaved && !words) return;
    }
    if (was && !visit.on) trail = [];   // you have read on or read up to it
    else if (trail.length && at.read) {
      const top = trail.at(-1);
      if (top.landedBook == null) top.landedBook = at.book;
      else if (Math.abs(at.book - top.landedBook) * all >= Math.min(4000, all / 4)) trail = [];
    }
    if (store.get('visiting', null)) store.set('visiting', null); if (late) { late = false; opened(at.textId); }
    store.set(KEY.place, it);
    placeSeq = seqOf(KEY.place);
    placeDirty = false;
    if (syncedOffer) {
      syncedOffer = null;
      if (offeringSync) { offeringSync = false; hush(); }
    }
    ctx.readOn?.(book.work);
  }
  // A recount moves nothing, but the saved record's page number is from the old layout. Only that is brought up to date, and only for the words on screen.
  function renumber(pos) {
    if (ocrUpdating || scan || !flow.active) return;
    if (seqOf(KEY.place) > placeSeq || (syncedOffer && syncedOffer.seq >= placeSeq)) return;
    const saved = store.get(KEY.place, null);
    if (!sameSpot(saved, flow.place())) return;   // the words you are on, not the first words of the sheet they now stand on
    const layout = bookPages.layout;
    if (!(pos.page >= 1) || !layout || (saved.page === pos.page && JSON.stringify(saved.layout) === JSON.stringify(layout))) return;
    store.set(KEY.place, { ...saved, page: pos.page, ...(pos.certain ? { certain: true } : {}), layout });
    placeSeq = seqOf(KEY.place);
  }
  let sayTimer = 0, offered = false, sayToken = null;   // offered: something can be taken back just now. Tab goes from the text to its button
  function say(text, act, long, token = null) {
    offeringSync = false;
    offered = !!act && !long; sayToken = token; clearTimeout(sayTimer); sayTimer = 0; status.replaceChildren(text, act ? h('button', { type: 'button', onclick: () => { hush(false, act === syncAct); act.fn(); } }, act.word) : ''); foot.classList.add('saying'); fits(foot, status); wake();
    const wait = () => { sayTimer = setTimeout(() => (status.contains(document.activeElement) ? wait() : hush()), act ? 9000 : Math.max(2200, 80 * String(text).length)); }; if (!long) wait();
  }
  // Words the archive does not have are said for as long as it is so. soft: what is being said just now is not cut short.
  function hush(soft, dismissOffer = false) {
    if (dead || (soft === true && (sayTimer || (offeringSync && !notes.trouble)))) return;
    if (soft && typeof soft === 'object' && sayToken !== soft) return;
    sayToken = null; clearTimeout(sayTimer); sayTimer = 0; offeringSync = false;
    const was = foot.classList.contains('saying');
    foot.classList.remove('saying', 'tall'); status.replaceChildren(); fitFootNow();
    if (notes.trouble) say(notes.trouble, { word: 'Try again', fn: notes.retry }, true);
    else if (!dismissOffer && syncedOffer && !syncMoving) offerSynced(syncedOffer);
    else if (was && flow.type.turned && !ctx.quote) wake();
  }

  const readingHereNow = () => {
    if (dead || suspended) return false;
    if (typeof document !== 'undefined') {
      if (document.visibilityState === 'hidden') return false;
      if (typeof document.hasFocus === 'function' && !document.hasFocus()) return false;
    }
    return true;
  };
  async function moveToSynced(entry, { pushBack = false } = {}) {
    if (dead || !entry?.place?.textId || !book.chapter(entry.place.textId)) return false;
    if (scroller.clientWidth < 1 || scroller.clientHeight < 1) return false;
    const p = entry.place;
    const from = pushBack ? leave(p.textId, true) : null;
    syncMoving = true;
    try {
      const ok = await go({ ...p, was: true }, () => moveToSynced(entry, { pushBack }), { automatic: true });
      if (!ok || dead) {
        if (pushBack) trail.pop();
        return false;
      }
      visit.ends();
      at = flow.place() || at;
      if (late) { late = false; opened(at.textId); }
      placeSeq = Math.max(placeSeq, entry.seq);
      placeDirty = false;
      if (syncedOffer?.seq === entry.seq) syncedOffer = null;
      if (offeringSync) { offeringSync = false; hush(); }
      tellPlace(from, { save: false });
      return true;
    } finally {
      syncMoving = false;
      if (!dead && !suspended) {
        const next = pendingSyncedPlace();
        if (next && next.seq > entry.seq) syncPlace();
      }
    }
  }
  function offerSynced(entry) {
    const ch = book.chapter(entry.place.textId);
    const hd = book.headings?.length ? book.headingAt(entry.place) : null;
    const chName = hd ? displayHeadingTitle(hd.title) : (ch && !ch.range ? (ch.title || ch.label) : '');
    const lineText = entry.place.textId === at?.textId && (!hd || hd === book.headingAt(at))
      ? 'Newer place in this chapter.'
      : chName ? `Newer place in ${chName}.` : 'Newer place in this book.';
    const act = {
      word: 'Go there',
      fn: () => {
        offeringSync = false;
        moveToSynced(entry, { pushBack: true }).then((ok) => {
          if (ok) home();
          else if (!dead && syncedOffer === entry) offerSynced(entry);
        });
      },
    };
    syncAct = act;
    say(lineText, act, true);
    offeringSync = true;
  }
  function pendingSyncedPlace() {
    if (dead || ctx.trial || scan) return null;
    const fresh = store.get(KEY.place, null);
    const freshSeq = seqOf(KEY.place);
    if (!fresh?.textId || !book.chapter(fresh.textId) || freshSeq <= placeSeq) {
      return syncedOffer && syncedOffer.seq >= placeSeq && !sameSpot(at, syncedOffer.place) ? syncedOffer : null;
    }
    if (sameSpot(at, fresh)) {
      placeSeq = Math.max(placeSeq, freshSeq);
      syncedOffer = null;
      if (offeringSync) { offeringSync = false; hush(); }
      return null;
    }
    return { place: fresh, seq: freshSeq };
  }
  function syncPlace() {
    const entry = pendingSyncedPlace();
    if (!entry) return;
    const sameOffer = offeringSync && syncedOffer && syncedOffer.seq === entry.seq && sameSpot(syncedOffer.place, entry.place);
    syncedOffer = entry;
    if (suspended) return;
    if (!readingHereNow()) {
      moveToSynced(entry);
    } else if (!sameOffer) {
      offerSynced(entry);
    }
  }

  const sight = () => (flow.type.turned && flow.active ? flow.active.col : scroller).getBoundingClientRect();   // what you see of the book: beside a page that is turned lies the next one, under the margin

  // ---- going somewhere, and back again ----
  // A place you leave remembers whether it was a passage you had come for: you come back to it as to one. was: you were there, and did not ask for its words;
  // sought: the paragraphs you did ask for, which an agent's fold leaves open (ui/js/mind/fold.js), also when you come back.
  let sought = null;
  const visiting = () => visit.on ? { visit: visit.began ?? at?.book ?? null, sought } : {}, spot = () => { const p = flow.place(); if (!p) return null; const livePg = flow.active ? bookPages.position(flow.active)?.page : at?.bookPage; const livePrint = !scan && flow.active && usingPrintPages() ? bookPages.printLabelAt(flow.active, p.block, p.at || 0) : ''; const frac = chapterFrac(p); const st = flow.stands(p); return { textId: p.textId, block: p.block, at: p.at, ...(frac != null ? { frac } : {}), ...(st !== null && { top: st }), ...(scan && original ? { leaf: original.page } : {}), ...(livePg ? { bookPage: livePg, bookLayout: bookPages.layout } : {}), ...(livePrint ? { printPage: livePrint } : {}), was: true, ...visiting() }; };
  let cameFor = null;   // the words the address asked for when you came to where you are
  function leave(to, pushed = false) { byHistory = false; const p = spot(); if (p) trail.push({ ...p, to, q: cameFor, pushed }); cameFor = null; if (trail.length > 20) trail.shift(); return p; }
  // False when the chapter could not be brought: you stay where you are, and can try again.
  async function go(p, again = () => go(p), { automatic = false } = {}) { const resume = pace?.leaving(); ctx.closeExplain?.({ silent: true }); putOut(); plate.close(true); pageTarget = p.goto ? p : null; try { const P = await flow.go(p.textId, { block: p.block, at: p.at ?? p.start ?? 0, end: p.end, localPage: p.localPage || 0, localPages: p.localPages || 0, top: p.top ?? (p.at != null ? .02 : .3), come: p.sought || (!p.was && [p.block, p.to || p.block]), automatic }); if (P) { bookPages.sync(P, p.goto ? 'goto' : 'jump'); flow.syncFolios(); } return true; } catch (e) { if (!dead) trouble(e, again); return false; } finally { if (pageTarget === p) pageTarget = null; resume?.(); } }
  let stuck = null; function trouble(e, again) { if (flow.active) say(e.message, { word: 'Try again', fn: again }); else { stuck?.remove(); stuck = ctx.stuck(e.message, () => { stuck.remove(); stuck = null; again(); }); scroller.append(stuck); } }
  const landed = (jumpedFrom = null) => { visit.ends(); syncOcrHoldAfterJump(); at = flow.place() || at; placeDirty = true; tellPlace(jumpedFrom, { forceSave: true }); };   // where you went yourself, or came back to your own place, is where you are
  async function jump(p) { aloud?.away(); const from = leave(p.textId, true); if (await go(p, () => jump(p))) landed(from); else trail.pop(); }
  async function glance(p) { aloud?.away(); const from = leave(p.textId, true); visit.comes(true, null); if (await go(p, () => glance(p), { automatic: true })) { syncOcrHoldAfterJump(); at = flow.place() || at; visit.arrived(at); tellPlace(from, { save: visit.on }); } else { visit.failed(); trail.pop(); } }   // a passage you look back at: your place stays where you were reading
  async function comeBack(p, again, rest = null, { automatic = false } = {}) {
    const passage = 'visit' in p; if (passage) { visit.comes(true, null, p.visit); sought = p.sought || null; }
    if (!await go(p, again, { automatic: passage || automatic })) { if (passage) visit.failed(); return false; }
    if (rest) trail = rest; if (!passage && !automatic) landed(); else { syncOcrHoldAfterJump(); at = flow.place() || at; if (passage) visit.arrived(at); tellPlace(null, { save: !automatic && visit.on }); } return true;
  }
  async function back() {
    const p = trail.at(-1);
    if (!p) return;
    if (p.pushed && ctx.canStepBack?.(p.textId)) { ctx.back?.(); return; }
    trail.pop();
    const rest = trail;
    if (!await comeBack(p, back, rest)) { trail = [...rest, p]; return; }
    home();
  }
  const home = (opts) => flow.active?.land(flow.place()?.block, opts);

  // ---- the line of the book ----
  const chars = book.chapters.map((c) => c.chars || 1), all = chars.reduce((a, b) => a + b, 0), starts = []; { let n = 0; for (const c of chars) { starts.push(n / all); n += c; } }
  const upTo = (textId, frac = 0) => { const i = book.chapters.findIndex((c) => c.id === textId); return i < 0 ? 0 : starts[i] + frac * chars[i] / all; };
  function paint() {
    const W = root.clientWidth || 1280, gaps = W / chars.length > 14;
    const seg = starts.map((s, i) => { const a = s * W + (i && gaps ? .75 : 0), b = (s + chars[i] / all) * W - (gaps ? .75 : 0); return `M${a.toFixed(1)},0h${Math.max(.5, b - a).toFixed(1)}`; }).join('');
    const line = (cls) => `<svg class="${cls}" width="${W}" height="3" viewBox="0 0 ${W} 3" preserveAspectRatio="none"><path d="${seg}" stroke="currentColor" stroke-width="6" fill="none"/></svg>`;
    thread.innerHTML = line('all') + line('read');
    for (const m of bookmarks()) thread.append(h('i', { style: `left:${(upTo(m.textId, m.frac || 0) * 100).toFixed(2)}%` }));
  }
  const chapterAt = (x) => { const f = x / root.clientWidth; let i = starts.findLastIndex((s) => s <= f); return book.chapters[Math.max(0, i)]; };
  // Over the line you read the words that stand there, and a press goes to them.
  const wordsAt = (x) => scan ? null : book.share(x / root.clientWidth, 4 / root.clientWidth); let over = null;
  function tellLine() {
    if (over == null || dead) return; const p = wordsAt(over), c = p ? book.chapter(p.textId) : chapterAt(over), words = p?.quote ? h('span', { class: 'thread-words', dir: 'auto' }, printed(p.quote, book.lang)) : '';
    const f = over / Math.max(1, root.clientWidth);
    const chapLabel = chapterNameAt(book.work, p ? { ...p, bookFrac: f } : { bookFrac: f }, nameOf(c));
    label.replaceChildren(h('span', { class: 'thread-name', dir: 'auto' }, printed(chapLabel, book.lang)), words); label.hidden = false; root.classList.toggle('telling', !!words);
    // They end with a whole word.
    if (words) for (let t = words.textContent, room; (room = words.clientWidth / words.scrollWidth) < 1 && / \S/.test(t);) { t = t.slice(0, Math.max(1, Math.floor(t.length * room))).replace(/\s+\S*$/, ''); words.textContent = t + '\u00a0…'; }
    const w = label.offsetWidth; label.style.left = Math.max(8, Math.min(root.clientWidth - w - 8, over - w / 2)) + 'px';
  }
  thread.addEventListener('pointerenter', () => { if (!scan) book.words().then(tellLine, () => {}); });
  thread.addEventListener('pointermove', (e) => { over = e.clientX - root.getBoundingClientRect().left; tellLine(); });
  thread.addEventListener('pointerleave', () => { over = null; label.hidden = true; root.classList.remove('telling'); });
  thread.addEventListener('click', async (e) => {
    const x = over ?? e.clientX - root.getBoundingClientRect().left;
    if (scan) {
      const prev = original.page, next = Math.ceil(x / root.clientWidth * original.count);
      if (next !== prev) { original.go(next); ctx.push?.('#reader/' + flow.active.id, { state: stateOf(at), from: { hash: '#reader/' + flow.active.id, state: { ...stateOf(at), leaf: prev } } }); }
      return;
    }
    await book.words().catch(() => {}); if (!dead) jump(wordsAt(x) || { textId: chapterAt(x).id });
  });

  // ---- bookmarks ----
  const bookmarks = () => { const b = store.get(KEY.marks, []); return Array.isArray(b) ? b.filter((m) => book.chapter(m.textId)) : []; };
  function here() {                                   // a bookmark at the place you are, or whose words are on the open page or screen
    const P = flow.active; if (!P) return null;
    const list = bookmarks(); if (!list.length) return null;
    const s = sight();
    return list.find((m) => { if (m.textId !== P.id) return false; if (at && same(m, at)) return true; if (!m.block) return at?.block == null; const el = P.blocks.get(m.block)?.el; if (!el) return false;
      const w = el._text && rangeOf(el, m.at, m.at + 1), r = w ? headOf(w) : el.getClientRects()[0]; return r && r.bottom > s.top + 2 && r.top < s.bottom - 20 && r.left >= s.left && r.left < s.right; });
  }
  // One bookmark added or taken away: what another window did to the others stays as it did it.
  const same = (a, b) => a.textId === b.textId && a.block === b.block && a.at === b.at;
  const drawMarks = () => { paint(); tellPlace(null, { save: false }); if (panel.open) panel.draw(); };
  function setMarks(change) { store.change(KEY.marks, (v) => change(Array.isArray(v) ? v : [])).then(() => { if (!dead) drawMarks(); }); drawMarks(); }
  const addMark = (m) => setMarks((list) => (list.some((x) => same(x, m)) ? list : [...list, m]));
  function bookmark() {
    if (!flow.active) return;
    const old = here();
    if (old) { setMarks((list) => list.filter((m) => !same(m, old))); say('Bookmark removed.', { word: 'Undo', fn: () => addMark(old) }); }
    else {
      const p = flow.place(), P = flow.active, el = p.block && P.blocks.get(p.block)?.el, text = el?._text || P.title || '', from = el ? Math.max(0, p.at) : 0;
      const quote = text.slice(from, from + 90).replace(/\s+\S*$/, '').trim(); addMark({ textId: p.textId, block: p.block, at: p.at, quote, frac: Math.max(0, (p.book - upTo(p.textId)) * all / chars[book.chapters.findIndex((c) => c.id === p.textId)]), date: new Date().toLocaleDateString('sv') });
      if (document.activeElement !== buttons.mark) ctx.announce?.('Bookmarked.');
    }
  }

  // ---- contents, search, type ----
  const press = (b, yes) => b.setAttribute('aria-expanded', String(yes)), words = typeof Highlight === 'function' ? new Highlight() : null, chosenWord = typeof Highlight === 'function' ? new Highlight() : null;
  if (words) CSS.highlights.set('page-find', words);
  if (chosenWord) CSS.highlights.set('page-find-here', chosenWord);
  // A looked-up or searched word lit where you went to it: until you turn the page, press Escape or choose something else.
  let atPlace = false;
  const putOut = () => { if (!atPlace) return false; atPlace = false; words?.clear(); chosenWord?.clear(); return true; };
  scroller.addEventListener('pointerdown', putOut);
  const onSelClear = () => { if (atPlace && !getSelection()?.isCollapsed) putOut(); };
  document.addEventListener('selectionchange', onSelClear);
  function highlight(q, focus = null, { keep = false } = {}) {
    if (!words) return;
    atPlace = false; words.clear(); chosenWord?.clear();
    const re = q && (q.length > 1 || UNSPACED.test(q)) && pattern(q, { parted: true });
    if (!re) return;
    const focusBlock = focus?.block || null, focusStart = Number.isInteger(focus?.start) ? focus.start : -1, focusEnd = Number.isInteger(focus?.end) ? focus.end : -1;
    let litChosen = false;
    for (const b of flow.active?.blocks.values() || []) {
      const t = b.el._text; if (!t) continue;
      re.lastIndex = 0;
      for (let m; (m = re.exec(t));) {
        const s = m.index, e = s + m[0].length, r = rangeOf(b.el, s, e);
        if (r) {
          if (!litChosen && chosenWord && focusBlock && b.el.dataset.block === focusBlock && s === focusStart && e === focusEnd) {
            chosenWord.add(r);
            litChosen = true;
          } else {
            words.add(r);
          }
        }
        if (!m[0].length) re.lastIndex++;
      }
    }
    if (keep && (words.size || chosenWord?.size)) atPlace = true;
  }
  let looking = '', lookingAt = null, returning = null;   // returning: on the way back from what you looked at in Contents or Search
  // What opens over the left margin is as wide as the margin allows.
  function sideWidth() {
    const g = flow.geo, col = flow.active ? flow.active.col.getBoundingClientRect().left - root.getBoundingClientRect().left : 0;
    const min = (g.fullBook ? 300 : 228) * g.scale;
    return Math.round(col > min ? Math.min(380 * g.scale, col - 18 * g.scale) : (g.fullBook ? 340 : 320) * g.scale);
  }
  let panelWoke = false, switchingPanel = false, gotoOpen = false, gotoFrom = null;
  function withBars(fn) {
    flow.arrive?.();
    if (!panel.open && !look?.open && !line.open && !gotoOpen) panelWoke = document.body.classList.contains('book-away');
    switchingPanel = true;
    try { fn(); } finally { switchingPanel = false; }
    wake();
  }
  function closeRestoreBars() {
    if (switchingPanel || panel.open || look?.open || line.open || gotoOpen) return;
    panelWoke = false;
    wake({ stay: true });
  }

  // ---- go to a page (G) ----
  const gotoField = h('input', { type: 'text', class: 'goto-input', 'aria-label': 'Go to page', placeholder: 'Page', autocomplete: 'off', spellcheck: 'false' });
  const gotoOf = h('span', { class: 'goto-of' });
  const gotoErr = h('span', { class: 'goto-err', role: 'status' });
  const gotoEl = h('form', { class: 'goto-line even', hidden: true, onsubmit: (e) => { e.preventDefault(); submitGoto(); } }, gotoField, gotoOf, gotoErr);
  root.append(gotoEl);
  function updateGotoHint() {
    if (usingPrintPages()) {
      gotoOf.textContent = book.work.pageCount ? `of ${formatPage(book.work.pageCount)} (print)` : 'print';
    } else {
      gotoOf.textContent = `of ${bookPages.certain ? '' : '~'}${formatPage(bookPages.total)}`;
    }
  }
  function closeGoto(keepFocus = false) {
    if (!gotoOpen) return;
    gotoOpen = false; gotoEl.hidden = true; gotoErr.textContent = '';
    closeRestoreBars();
    if (!keepFocus) refocus(gotoFrom);
    gotoFrom = null;
  }
  function toggleGoto(by) {
    if (scan) return;
    if (gotoOpen) return closeGoto();
    withBars(() => {
      look?.close(); line.close(); panel.close(); notes.hide();
      gotoFrom = by || document.activeElement;
      gotoOpen = true; gotoEl.hidden = false; gotoErr.textContent = '';
      updateGotoHint();
      gotoField.value = usingPrintPages() ? bookPages.printLabelAt(flow.active, at?.block, at?.at || 0) : String(bookPages.position(flow.active).page);
      gotoField.focus({ preventScroll: true });
      gotoField.select();
    });
  }
  async function submitGoto() {
    const raw = gotoField.value.trim();
    if (!raw) return closeGoto();
    gotoErr.textContent = '';
    if (usingPrintPages()) {
      let hits = book.page(raw);
      if (!hits) {
        await book.words().catch(() => {});
        if (dead || !gotoOpen) return;
        hits = book.page(raw);
      }
      if (!hits?.length) { gotoErr.textContent = 'Not in this book'; gotoField.select(); return; }
      closeGoto(true);
      await jump(hits[0]);
      home();
      return;
    }
    const clean = raw.replace(/,/g, '');
    const m = /^(?:(?:pages?|pp?)\s*\.?\s*)?(\d{1,6})$/i.exec(clean);
    const n = m ? Number(m[1]) : NaN;
    if (!Number.isInteger(n) || n < 1 || n > bookPages.total) {
      gotoErr.textContent = `1–${formatPage(bookPages.total)}`;
      gotoField.select();
      return;
    }
    const target = bookPages.locatePage(n);
    closeGoto(true);
    await jump({ textId: target.textId, localPage: target.localPage, localPages: target.localPages, goto: true });
    home();
  }
  gotoField.addEventListener('keydown', (e) => { if (e.key === 'Escape') { e.preventDefault(); e.stopPropagation(); closeGoto(); } });

  const panel = makePanel({ host: root, book, store, here: () => at, width: sideWidth, triggers: () => [buttons.contents, buttons.search], earlier: book.work.guide || ctx.quote ? null : daysHref(`notes/${book.work.id}.jsonl`), hasEarlier: book.work.guide || ctx.quote ? null : () => ctx.api('GET', '/api/history/page?path=' + encodeURIComponent(`notes/${book.work.id}.jsonl`)).then((r) => Boolean(r?.versions?.length || r?.hasRemovedMarks), () => false), page: book.work.guide || ctx.quote ? null : `#human-memory/marks/${book.work.id}?find=`,
    chapterPage: (id) => (scan ? '' : bookPages.chapterLabel(id, usingPrintPages())),
    placePage: (p) => (scan ? '' : bookPages.placeLabel(p, usingPrintPages())),
    printMode: () => usingPrintPages(),
    digitalPage: (n) => {
      if (scan || !Number.isInteger(n) || n < 1 || n > bookPages.total) return null;
      const loc = bookPages.locatePage(n), ch = book.chapter(loc.textId);
      let label = ch?.title && !ch.range ? ch.title : '';
      if (!label && book.headings?.length) {
        const approxFrac = loc.localPages > 1 ? Math.max(0, Math.min(1, (loc.localPage - 1) / loc.localPages)) : 0;
        const inText = book.headings.filter((h) => h.textId === loc.textId);
        const hitHd = inText.findLast((h) => h.frac <= approxFrac + 0.02) || book.headings.findLast((h) => book.chapters.findIndex((c) => c.id === h.textId) < book.chapters.findIndex((c) => c.id === loc.textId));
        if (hitHd) label = displayHeadingTitle(hitHd.title);
      }
      return { textId: loc.textId, localPage: loc.localPage, localPages: loc.localPages, goto: true, page: loc.page, pageLabel: formatPage(loc.page), quote: `Page ${formatPage(loc.page)}` + (label ? ` · ${label}` : '') };
    },
    go: async (p) => { if (!panel.from) panel.from = spot(); const there = await go(p, undefined, { automatic: true }); lookingAt = p; highlight(looking, p); return there; }, back: () => { const p = panel.from; panel.from = null; returning = p && comeBack(p, undefined, null, { automatic: true }); },
    stay: () => { const p = panel.from; panel.from = null; const now = flow.place(); if (p && now && (now.textId !== p.textId || now.block !== p.block || now.at !== p.at)) { trail.push({ ...p, to: flow.active.id, pushed: true }); visit.comes(true, null); at = now; visit.arrived(at); tellPlace(p, { save: visit.on }); } else if (p) { at = now || at; tellPlace(null, { save: false }); } },
    bookmarks: () => bookmarks().sort((a, b) => upTo(a.textId, a.frac) - upTo(b.textId, b.frac)),
    notes: () => book.chapters.flatMap((c) => ctx.A.annotationsOn(c.id).filter((a) => a.quote || a.note).map((a) => ({ textId: c.id, block: a.target, start: a.start, end: a.end, quote: a.quote, note: a.note })).sort((a, b) => numberOf(a.block) - numberOf(b.block) || (a.start || 0) - (b.start || 0))),
    questions: () => bookQuestions(ctx.A, book.work, { chapters: book.chapters }),
    highlight: (q, focus = null, opts = {}) => { looking = q; lookingAt = focus; highlight(q, focus, opts); }, onClose: (from, to, { restoreFocus = true, reason = 'program' } = {}) => { panelKind = null; press(buttons.contents, false); press(buttons.search, false); closeRestoreBars(); const quiet = reason === 'outside-page' || reason === 'outside-control'; if (to?.isQuestion && reason !== 'escape') { if (flow.active?.id === to.textId) flow.active.land(to.block, { quiet }); returning = null; requestAnimationFrame(() => { if (!dead) ctx.openQuestion?.(to.saved); }); return; } if (to && flow.active?.id === to.textId) flow.active.land(to.block, { quiet }); else if (!restoreFocus) { returning = null; } else if (!returning) refocus(from);
      else { const there = returning; returning = null; if (foot.contains(from)) from.focus({ preventScroll: true }); there.then(() => { const on = document.activeElement; if (!dead && !panel.open && (on === document.body || panel.el.contains(on))) refocus(from); }); } } });   // the page you were on may have gone from the paper meanwhile: the keyboard waits for it. What was just hidden still counts as having it
  const inSightOnPage = (el) => {
    if (!el?.isConnected || !root.contains(el)) return false;
    if (el.closest('[hidden], [inert]') || !el.checkVisibility?.({ visibilityProperty: true })) return false;
    if (flow.type.turned && flow.active) {
      const inBook = el.closest('.book');
      if (inBook) {
        if (inBook !== flow.active.page) return false;
        if (el.closest('.column')) return Boolean(flow.active.seen(el));
        const r = el.getBoundingClientRect(), s = scroller.getBoundingClientRect();
        return r.width > 0 && r.height > 0 && r.right > s.left + 1 && r.left < s.right - 1 && r.bottom > s.top + 1 && r.top < s.bottom - 1;
      }
    }
    return true;
  };
  const refocus = (from) => {
    if (inSightOnPage(from)) {
      if (from.matches?.('[data-block], .text-title') && flow.active?.col?.contains(from)) {
        flow.active.land(from.dataset.block ?? null, { on: from });
        return;
      }
      from.focus({ preventScroll: true });
      if (document.activeElement === from) return;
    }
    home();
  };
  let panelKind = null;
  function togglePanel(what, by) {
    if (what === 'contents' && !ctx.quote && isLeft() && isRailOpen()) {
      if (panel.open) { panelKind = null; panel.close(undefined, { reason: 'toggle', restoreFocus: false }); }
      closeGoto(true); look?.close(); line.close({ restoreFocus: false }); notes.hide();
      if (focusReaderContents()) return;
    }
    if (panel.open) {
      if (what === panelKind) { panelKind = null; return panel.close(undefined, { reason: 'toggle', restoreFocus: true }); }
      panelKind = what;
      press(buttons.contents, what === 'contents');
      press(buttons.search, what === 'search');
      panel.show(what, by);
      return;
    }
    withBars(() => { closeGoto(true); look?.close(); line.close({ restoreFocus: false }); notes.hide(); panel.from = null; panelKind = what; panel.show(what, by); press(buttons[what], true); });
  }
  const syncPages = () => { if (!buttons.pages) return; buttons.pages.hidden = scan; buttons.pages.setAttribute('aria-pressed', String(!!flow.type.turned)); if (!flow.type.turned) { document.body.classList.remove('book-away'); ctx.quiet?.(false); } };
  function togglePages() { if (scan) return; type = fit({ ...type, turned: !flow.type.turned }); store.set('type', type); flow.setType(tuned(), ocrAnchorPlace() || undefined); syncPages(); if (line.open) { line.draw(); line.fit(); } panel.resize(); look?.resize(); tellPlace(null, { counted: Boolean(ocrHold), save: false }); ctx.announce?.(flow.type.turned ? 'Pages.' : 'Scrolling.'); if (flow.type.turned) settleAway(1100); }
  // Whole screen: single serialized owner in js/fullscreen.js across all screens (desktop fullscreen or browser Fullscreen API).
  const syncFull = (on) => {
    if (!buttons.full) return;
    const active = Boolean(on);
    buttons.full.setAttribute('aria-pressed', String(active));
    buttons.full.textContent = active ? 'Leave full' : 'Full';
    buttons.full.title = active ? 'Leave whole screen (Esc)' : `Whole screen (${keyLabel(isMac ? 'Shift F / ⌃⌘ F' : 'Shift F / F11')})`;
    fitFootNow();
  };
  let leaveFullReader = ctx.quote ? null : fullscreen.enterReader(syncFull);
  const toggleFull = () => {
    if (ctx.quote) return;
    const next = fullscreen.toggle();
    ctx.announce?.(next ? 'Whole screen.' : 'Window.');
    if (flow.type.turned) settleAway(900);
  };
  const setFull = (want) => { if (!ctx.quote) fullscreen.set(want); };
  const armFullGesture = () => { if (!dead && !ctx.quote) fullscreen.arm(); };

  function faceOptions() {
    const anchor = flow.place(), blocks = [...(flow.active?.blocks.values() || [])].map(x => x.el);
    let start = Math.max(0, blocks.findIndex(el => el.dataset.block === anchor?.block));
    let at = anchor?.at || 0;
    const isReading = el => el && !el.matches('.blk-h, .break, .plate, .scanned') && el._text?.trim();
    if (!isReading(blocks[start])) {
      const next = blocks.findIndex((el, i) => i > start && isReading(el));
      if (next >= 0) { start = next; at = 0; }
    }
    const blk = blocks[start];
    const text = blk?._text || '';
    let words = '';
    if (blk?.classList?.contains('stanza')) {
      // Verse: take the first line of the stanza (or the line at `at`), never gluing the next verse line onto it.
      const lines = text.split(/\r?\n/);
      let pos = 0, chosen = '';
      for (const ln of lines) {
        const end = pos + ln.length;
        if (at <= end && ln.trim()) { chosen = ln.trim(); break; }
        pos = end + 1;
      }
      words = chosen || lines.find((ln) => ln.trim())?.trim() || text.trim();
    } else {
      // A caret beside a drawn initial may also have passed an opening quote
      // or the space after a one-letter word. Never start inside a word, and prefer a sentence beginning on the page.
      const initial = /^[\s\p{P}]*[\p{L}\p{N}]\p{M}*\s*/u.exec(text)?.[0].length || 1;
      let from = at <= initial ? 0 : at;
      if (from > 0 && /[\p{L}\p{N}\p{M}]/u.test(text[from - 1] || '') && /[\p{L}\p{N}\p{M}]/u.test(text[from] || '')) {
        let next = from;
        while (next < text.length && !/\s/u.test(text[next])) next++;
        while (next < text.length && /\s/u.test(text[next])) next++;
        if (next < text.length) from = next;
        else while (from > 0 && /[\p{L}\p{N}\p{M}]/u.test(text[from - 1])) from--;
      } else while (from < text.length && /\s/u.test(text[from])) from++;
      words = text.slice(from);
      let tailFrom = start + 1;
      if (from > 0 && !/(?:\n|[.!?…。！？]["'”’»)\]]*)\s*$/u.test(text.slice(0, from))) {
        const sent = /(?:[.!?…。！？]["'”’»)\]]*\s+|\r?\n\s*)(?=\S)/u.exec(words);
        if (sent && sent.index < 240) words = words.slice(sent.index + sent[0].length);
        else if (words.length < 320) {
          const next = blocks.findIndex((el, i) => i > start && isReading(el));
          if (next >= 0) { words = blocks[next]._text; tailFrom = next + 1; }
        }
      }
      if (!words.trim()) {
        for (let i = tailFrom; i < blocks.length; i++) {
          if (isReading(blocks[i])) { words = blocks[i]._text; break; }
        }
      }
    }
    return { store, book: book.work.id, voice: 'reading', words, size: flow.geo.read,
      preview(id, cut) {
        const here = flow.place();
        specimen = id ?? '';
        previewingFace = true;
        try { setFace(id, cut); flow.setType(tuned(), here); }
        finally { previewingFace = false; }
      },
      done(keep) { if (!keep && specimen === undefined) return; const here = flow.place(); specimen = undefined; setFace(); flow.setType(tuned(), here); tellPlace(null, { save: false }); line.fit(); },
    };
  }
  let typeShiftPx = 0, typeShiftEnd = null, typeShiftTimer = 0;
  function clearTypeShiftTimer() {
    clearTimeout(typeShiftTimer); typeShiftTimer = 0;
    if (typeShiftEnd) { scroller.removeEventListener('transitionend', typeShiftEnd); typeShiftEnd = null; }
  }
  function clearTypeSheetLayout(sheetEl, { immediate = false } = {}) {
    clearTypeShiftTimer();
    const hadShift = typeShiftPx !== 0 || root.classList.contains('type-shifted');
    typeShiftPx = 0;
    if (!hadShift) {
      root.style.removeProperty('--type-shift');
      delete root.dataset.typeLayout;
      return;
    }
    delete root.dataset.typeLayout;
    if (immediate) {
      root.classList.remove('type-shifted');
      root.style.removeProperty('--type-shift');
      return;
    }
    root.style.setProperty('--type-shift', '0px');
    const finish = () => {
      clearTypeShiftTimer();
      if (!line?.open && typeShiftPx === 0) {
        root.classList.remove('type-shifted');
        root.style.removeProperty('--type-shift');
      }
    };
    typeShiftEnd = (e) => { if (e.target === scroller && e.propertyName === 'transform') finish(); };
    scroller.addEventListener('transitionend', typeShiftEnd);
    typeShiftTimer = setTimeout(finish, 320);
  }
  function fitTypeSheet(sheetEl) {
    if (previewingFace || (specimen !== undefined && specimen !== faceId())) return;
    if (!sheetEl || ctx.quote || root.closest('.desk-beside')) {
      sheetEl?.style.removeProperty('--type-w');
      clearTypeSheetLayout(sheetEl, { immediate: true });
      return;
    }
    clearTypeShiftTimer();
    const hostRect = root.getBoundingClientRect();
    const hostW = hostRect.width;
    const col = flow.active?.col;
    const sc = Math.max(1, ctx.scale?.() || 1);
    const scaleMul = sc > 1.25 ? sc / 1.15 : 1;
    const gap = Math.round(16 * Math.min(sc, 1.5));
    const edgePad = Math.round(24 * Math.min(sc, 1.5));
    const minMarginSheet = Math.round(380 * scaleMul);
    const minSideSheet = Math.round(360 * Math.min(scaleMul, 1.25));
    const maxSheet = Math.round(520 * (sc > 1.25 ? sc / 1.25 : 1));
    let sheetW = Math.min(450, Math.max(320, Math.round(hostW * 0.85)));
    let nextShift = 0;
    let layout = 'cover';

    if (col && hostW > 0) {
      const liveShift = scroller.getBoundingClientRect().left - hostRect.left;
      const colR = col.getBoundingClientRect();
      // Subtract the live transform shift so re-measuring mid-glide or while open is exact.
      let rawL = colR.left - liveShift;
      let rawR = colR.right - liveShift;
      const headEl = col.querySelector('.text-head');
      if (headEl) {
        const hr = headEl.getBoundingClientRect();
        if (hr.width > 0 && hr.bottom > hostRect.top && hr.top < hostRect.bottom) {
          rawL = Math.min(rawL, hr.left - liveShift);
          rawR = Math.max(rawR, hr.right - liveShift);
        }
      }
      rawL = Math.max(hostRect.left, rawL);
      rawR = Math.min(hostRect.right, rawR);
      const colW = Math.max(0, rawR - rawL);
      const freeRight = Math.floor(hostRect.right - rawR - gap);
      const freeLeft = Math.max(0, Math.floor(rawL - hostRect.left - edgePad));
      const spread = Boolean(flow.geo?.spread && flow.type?.turned);

      if (freeRight >= minMarginSheet) {
        sheetW = Math.min(maxSheet, freeRight);
        nextShift = 0;
        layout = 'margin';
      } else if (window.innerWidth >= 1100) {
        const availBoth = freeLeft + freeRight;
        if (availBoth >= minSideSheet) {
          const cap = Math.round((spread ? 460 : 440) * scaleMul);
          sheetW = Math.min(maxSheet, Math.max(minSideSheet, Math.min(cap, availBoth)));
          nextShift = -Math.max(0, Math.min(freeLeft, sheetW - freeRight));
          layout = nextShift < 0 ? 'shifted' : 'margin';
        } else if (spread) {
          const pageW = Math.round(flow.geo?.measure || colW / 2);
          const availOne = Math.floor(hostW - pageW - edgePad - gap);
          if (availOne >= minSideSheet) {
            sheetW = Math.min(maxSheet, Math.max(minSideSheet, Math.min(Math.round(440 * scaleMul), availOne)));
            const midX = rawL + colW / 2;
            const anchorEl = flow.active?.blocks?.get(flow.place()?.block)?.el;
            const selRange = getSelection?.()?.rangeCount ? getSelection().getRangeAt(0) : null;
            const selRect = selRange && col.contains(selRange.commonAncestorContainer) ? selRange.getBoundingClientRect() : null;
            const probeRect = (selRect && selRect.width > 0) ? selRect : anchorEl?.getBoundingClientRect();
            const onRightPage = Boolean(probeRect && (probeRect.left - liveShift) >= midX - 8);
            const targetRight = hostRect.right - sheetW - gap;
            if (onRightPage) {
              nextShift = -Math.max(0, Math.round(rawR - targetRight));
            } else {
              const leftPageR = rawL + pageW;
              nextShift = -Math.max(0, Math.min(freeLeft, Math.round(leftPageR - targetRight)));
            }
            layout = nextShift < 0 ? 'shifted' : 'margin';
          }
        }
      }
    }

    sheetEl.style.setProperty('--type-w', `${Math.round(sheetW)}px`);
    root.dataset.typeLayout = layout;
    if (nextShift !== 0) {
      const reduced = matchMedia('(prefers-reduced-motion: reduce)').matches;
      if (!root.classList.contains('type-shifted')) {
        if (!reduced) {
          root.style.setProperty('--type-shift', '0px');
          root.classList.add('type-shifted');
          void scroller.offsetWidth;
        } else {
          root.classList.add('type-shifted');
        }
      }
      typeShiftPx = nextShift;
      root.style.setProperty('--type-shift', `${Math.round(nextShift)}px`);
    } else if (typeShiftPx !== 0 || root.classList.contains('type-shifted')) {
      typeShiftPx = 0;
      if (matchMedia('(prefers-reduced-motion: reduce)').matches) {
        root.classList.remove('type-shifted');
        root.style.removeProperty('--type-shift');
      } else {
        root.style.setProperty('--type-shift', '0px');
        const finish = () => {
          clearTypeShiftTimer();
          if (typeShiftPx === 0) {
            root.classList.remove('type-shifted');
            root.style.removeProperty('--type-shift');
          }
        };
        typeShiftEnd = (e) => { if (e.target === scroller && e.propertyName === 'transform') finish(); };
        scroller.addEventListener('transitionend', typeShiftEnd);
        typeShiftTimer = setTimeout(finish, 320);
      }
    }
  }
  const printChoice = () => (!scan && bookPages.hasPrintPages() ? [h('button', { type: 'button', class: 'one', 'data-k': 'printPages', 'aria-pressed': String(!!printPages), onclick: () => { printPages = !printPages; store.set(KEY.print, printPages); syncPrintPages({ settle: true }); line.draw(); tellPlace(null, { save: false }); flow.syncFolios(); if (panel.open) panel.draw(); } }, 'Print pages')] : []);
  line = makeTypeLine({
    host: root,
    trigger: buttons.type,
    face: faceOptions, sheet: true, sampleSize: () => flow.geo.read,
    fitSheet: fitTypeSheet,
    clearSheet: clearTypeSheetLayout,
    more: () => [...printChoice(), ...(aloud?.choice() || []), ...(pace ? [pace.choice()] : [])],
    get: () => ({ ...(!type.ownChars && flow.geo?.fullBook && flow.geo.shownChars ? { ...type, chars: flow.geo.shownChars } : type), edge: edge() }),
    set: (t, patch) => {
      if (easier(faceId())) { if (patch?.edge) store.set('face.alignment.' + faceId(), patch.edge); t.edge = type.edge; }
      type = t.ownChars ? t : { ...t, chars: type.chars };
      store.set('type', type); flow.setType(tuned(), ocrAnchorPlace() || undefined); syncPages(); line.fit(); panel.resize(); look?.resize(); tellPlace(null, { counted: Boolean(ocrHold), save: false });
    },
    beforeClose: () => ocrAnchorPlace() || flow.place(),
    onClose: (from, { restoreFocus = true, keep = null } = {}) => { press(buttons.type, false); closeRestoreBars(); flow.resized(keep); if (restoreFocus) refocus(from); },
  });
  const near = foot.firstElementChild; let spoken = null, aloud = null;
  // Pictures of pages say nothing: a scan is read aloud from when its text has been read.
  function hear() {
    if (aloud || scan || !ctx.voice) return; spoken = bookText(book, store);
    aloud = makeReading({ voice: ctx.voice, text: spoken, say, key: 'L', stopKey: 'Esc', keep: true, page: bookPage({ voice: ctx.voice, text: spoken, store, scroller, foot, flow: () => flow, chosen: () => notes.current()?.parts[0] }), root, near, onFoot: fitFootNow, onVoice: () => { if (line.open) line.draw(); } });
  }
  hear();
  function toggleType(by) { if (line.open) return line.close({ reason: 'toggle', restoreFocus: true }); withBars(() => { closeGoto(true); look?.close(); panel.close(); notes.hide(); const here = ocrAnchorPlace() || flow.place(); line.show(by); press(buttons.type, true); flow.resized(here); }); }

  // ---- a word looked up: in the language of its passage, and in your other places ----
  const lit = (word) => {   // where else it stands on this chapter's pages; the rest of the archive is listed
    if (!words) return; atPlace = false; words.clear(); chosenWord?.clear(); if (word.length < 2) return;
    const whole = new RegExp('(?<![\\p{L}\\p{M}])' + word.replace(/[.*+?^${}()|[\]\\]/g, '\\$&') + '(?![\\p{L}\\p{M}])', 'giu');
    for (const b of flow.active?.blocks.values() || []) for (const m of b.el._text?.matchAll(whole) || []) { const r = rangeOf(b.el, m.index, m.index + m[0].length); if (r) words.add(r); }
  };
  // What you looked up, and found, is kept with its place, unless you want none of it kept (Settings).
  let lookedUp = null, lookedAt = null; const keepWord = () => { if (lookedUp && store.get('words.keep', true)) ctx.api('POST', '/api/words', lookedUp).then(({ word }) => { if (word) ctx.A.meta.words = true; }).catch((e) => console.error(e)); };
  // A name is told up to the words you chose, or up to the last paragraph you see; and where you only look back, up to where you had read: your own place, or the one you left first.
  const lastSeen = () => { const s = sight(); let on = null; for (const { el } of flow.active.blocks.values()) { if ([...el.getClientRects()].some((r) => r.right > s.left + 1 && r.left < s.right - 1 && r.bottom > s.top + 1 && r.top < s.bottom - 1)) on = el; else if (on) break; } return { textId: flow.active.id, block: on?.dataset.block }; };
  const furthestPlace = (spot) => [store.get(KEY.place, null), store.get('furthest.' + book.work.id, null), trail[0]].reduce(book.further, spot);
  const met = async (word, chosen) => {
    if (chosen && !/\p{Lu}/u.test(word)) return null; const spot = chosen && lookedAt && flow.pageOf(lookedAt.textId)?.blocks.has(lookedAt.block) ? lookedAt : lastSeen();   // words of a printed note stand in no paragraph
    await book.words(); return book.met(word, furthestPlace(spot));
  };
  let lookDismissedAt = 0, lookedSel = null;
  function visibleReadingRects() {
    const P = flow.active;
    if (!P?.col) return [];
    const col = P.col.getBoundingClientRect();
    const left = Math.max(0, col.left), right = Math.min(window.innerWidth, col.right);
    const top = Math.max(0, col.top), bottom = Math.min(window.innerHeight, col.bottom);
    const out = [];
    for (const el of P.col.querySelectorAll('[data-block], .text-head')) {
      if (el.matches('.shut')) continue;
      for (const r of el.getClientRects()) {
        if (r.width > 4 && r.height > 4 && r.right > left + 1 && r.left < right - 1 && r.bottom > top + 1 && r.top < bottom - 1) {
          const l = Math.max(left, r.left), ri = Math.min(right, r.right);
          const t = Math.max(top, r.top), b = Math.min(bottom, r.bottom);
          if (ri - l > 4 && b - t > 4) out.push({ left: l, right: ri, top: t, bottom: b, width: ri - l, height: b - t });
        }
      }
    }
    return out;
  }
  const look = ctx.api && makeWord({ host: root, api: ctx.api, light: lit, met, found: keepWord, yours: () => !!ctx.A.meta.words,
    preferMargin: !ctx.quote,
    preferFacing: !ctx.quote,
    marginRects: !ctx.quote ? visibleReadingRects : null,
    ask: !ctx.quote && ctx.ask ? (word) => {
      const part = lookedSel?.parts?.[0];
      if (part?.el?.isConnected) {
        const range = rangeOf(part.el, part.start, part.end);
        ctx.ask({ parts: lookedSel.parts, quote: word || lookedSel.quote, ...(range ? { range } : {}) });
      } else {
        ctx.ask(sentence() || { quote: word, parts: [] });
      }
    } : null,
    go: async (hit, met) => {
      // In another book the address says which words to light.
      if (hit.kind !== 'passage' || !book.chapter(hit.textId)) return ctx.go?.(hit.kind === 'passage' && hit.end > hit.start && hit.open.includes('?at=') ? `${hit.open}&start=${hit.start}&end=${hit.end}` : hit.open);
      await glance({ textId: hit.textId, block: hit.block, start: hit.start });
      lit(met); atPlace = true;
    },
    onClose: (from, { outside } = {}) => {
      if (outside) lookDismissedAt = performance.now();
      closeRestoreBars();
      if (!from) return;
      if (from.closest?.('.fnote, .note, .gloss') || foot.contains(from)) refocus(from);
      else if (lookedAt?.block && flow.active?.id === lookedAt.textId && flow.active.blocks.has(lookedAt.block)) flow.active.land(lookedAt.block, { quiet: Boolean(outside) });
      else home({ quiet: Boolean(outside) });
    } });
  function lookBounds(anchorFn, { fullHost = false } = {}) {
    const P = flow.active, g = flow.geo, hostRect = root.getBoundingClientRect();
    const hs = headSpace();
    const footRect = foot.getBoundingClientRect();
    const footVisible = Boolean(footRect.height > 0 && !foot.hidden);
    const top = Math.max(hostRect.top, hs.top) + 8;
    const leftEdge = Math.max(hostRect.left, hs.left) + 12;
    const bottom = (footVisible ? Math.min(hostRect.bottom, footRect.top) : hostRect.bottom) - 8;
    if (!fullHost && P && g?.spread && flow.type.turned) {
      const c = P.col.getBoundingClientRect(), mid = c.left + g.measure + g.fold / 2, anc = anchorFn?.();
      if (anc) {
        const onRight = (anc.left + anc.right) / 2 >= mid;
        return onRight
          ? { left: Math.max(leftEdge, mid + Math.round(g.fold * 0.2)), right: hostRect.right - 12, top, bottom }
          : { left: leftEdge, right: mid - Math.round(g.fold * 0.2), top, bottom };
      }
    }
    return { left: leftEdge, right: hostRect.right - 12, top, bottom };
  }
  function lookUp(sel) {
    if (!look || !flow.active) return;
    const raw = sel && !sel.other && sel.quote.trim().length <= 80 ? sel.quote : '';
    const cleaned = cleanWord(raw);
    if (look.open && (!cleaned || cleaned.toLowerCase() === look.word)) {
      getSelection().removeAllRanges();
      look.close();
      return;
    }
    const part = sel?.parts?.[0] || null;
    const partTextId = part ? (part.el.closest?.('.book')?.dataset.text || flow.active.id) : null;
    const anchorFn = part
      ? () => {
          const blk = part.el.isConnected ? part.el : flow.pageOf(partTextId)?.blocks.get(part.block)?.el;
          const r = blk && rangeOf(blk, part.start, part.end)?.getBoundingClientRect();
          return r && (r.width || r.height) ? r : null;
        }
      : sel?.aside
        ? () => { const r = sel.range?.startContainer?.isConnected && sel.range.getBoundingClientRect(); return r && (r.width || r.height) ? r : sel.rect || null; }
        : null;
    withBars(() => {
      ctx.closeExplain?.({ silent: true });
      closeGoto(true); panel.close(); line.close(); notes.hide();
      const block = part ? part.block : flow.place()?.block, textId = part?.el.closest('.book')?.dataset.text || sel?.page?.id || flow.active.id;
      const fullText = part?.el?._text || '';
      const before = sel?.aside ? (sel.before || '') : (part && fullText ? fullText.slice(Math.max(0, part.start - 120), part.start) : '');
      const after = sel?.aside ? (sel.after || '') : (part && fullText ? fullText.slice(part.end, part.end + 120) : '');
      const spot = part ? { textId, block } : lastSeen();
      const reach = furthestPlace(spot);
      const backEl = sel?.aside && sel.focusEl ? sel.focusEl : flow.active.col;
      if (sel?.aside && backEl && !backEl.matches('[contenteditable], button, a, input, textarea') && backEl.tabIndex < 0) backEl.tabIndex = -1;
      getSelection().removeAllRanges();
      lookedUp = part && raw && sel.parts.length === 1 ? { workId: book.work.id, textId, block, start: part.start, end: part.end } : null;
      lookedAt = part && raw ? { textId, block, start: part.start } : null;
      lookedSel = part && raw ? { parts: sel.parts, quote: raw } : null;
      look.show(raw, { workId: book.work.id, textId, blockId: block, upTo: reach?.textId || textId, upToBlock: reach?.block || '', before, after }, backEl, anchorFn, () => lookBounds(anchorFn, { fullHost: Boolean(sel?.aside) }));
    });
  }

  function visibleRange() {
    const P = flow.active;
    if (!P) return null;
    const s = sight();
    let first = null, last = null;
    for (const { el } of P.blocks.values()) {
      const seen = [...el.getClientRects()].some((r) => r.width > 0 && r.height > 0 && r.right > s.left + 1 && r.left < s.right - 1 && r.bottom > s.top + 4 && r.top < s.bottom - 4);
      if (seen) {
        if (!first) first = el;
        last = el;
      } else if (last) break;
    }
    if (!first) return null;
    let start = null;
    if (first._text) {
      const rects = [...first.getClientRects()].filter((r) => r.width > 0 && r.height > 0);
      if (rects.length && rects[0].left < s.left - 2) {
        let lo = 0, hi = first._text.length - 1;
        while (lo < hi) {
          const mid = (lo + hi) >> 1;
          const r = rangeOf(first, mid, mid + 1)?.getBoundingClientRect();
          if (r && r.right > s.left + 2 && r.left >= s.left - 2 && r.bottom > s.top + 2) hi = mid;
          else lo = mid + 1;
        }
        start = lo;
      }
    }
    return {
      pageStart: { textId: P.id, block: first.dataset.block, ...(start != null ? { start } : {}) },
      pageEnd: { textId: P.id, block: last.dataset.block },
    };
  }
  function explainAnchorOf(sel, vis, saved = null) {
    if (sel?.parts?.length) {
      return () => {
        const s = scroller.getBoundingClientRect();
        const rects = sel.parts.flatMap((p) => (p.el.isConnected ? [...(rangeOf(p.el, p.start, p.end)?.getClientRects() || [])] : []))
          .filter((r) => (r.width || r.height) && r.bottom > s.top && r.top < s.bottom);
        if (!rects.length) return null;
        let left = rects[0].left, right = rects[0].right, top = rects[0].top, bottom = rects[0].bottom;
        for (const r of rects) { left = Math.min(left, r.left); right = Math.max(right, r.right); top = Math.min(top, r.top); bottom = Math.max(bottom, r.bottom); }
        return { left, right, top, bottom, width: right - left, height: bottom - top };
      };
    }
    const blkId = saved?.anchor?.block || saved?.anchor?.ref || vis?.pageStart?.block;
    const savedQuote = String(saved?.anchor?.quote || '').trim();
    const firstSeenRect = (target) => {
      const s = sight();
      const rects = [...(target?.getClientRects?.() || [])].filter((r) => r.width || r.height);
      const on = rects.find((r) => r.right > s.left + 1 && r.left < s.right - 1 && r.bottom > s.top + 4 && r.top < s.bottom - 4);
      if (on) return on;
      const r = target?.getBoundingClientRect?.();
      return r && (r.width || r.height) ? r : null;
    };
    const savedStart = Number.isInteger(saved?.anchor?.start) ? saved.anchor.start : null;
    const targetTextId = saved?.anchor?.textId || sel?.parts?.[0]?.el?.closest?.('.book')?.dataset.text || vis?.pageStart?.textId || null;
    return () => {
      const targetP = (targetTextId && flow.pageOf(targetTextId)) || flow.active;
      const el = blkId && targetP?.blocks.get(blkId)?.el;
      if (!el?.isConnected) return null;
      if (savedStart != null && el._text) {
        const len = Math.max(1, savedQuote.length || 1);
        const r = firstSeenRect(rangeOf(el, savedStart, Math.min(el._text.length, savedStart + len)));
        if (r) return r;
      }
      if (savedQuote && el._text) {
        const idx = el._text.indexOf(savedQuote.slice(0, 60));
        if (idx >= 0) {
          const r = firstSeenRect(rangeOf(el, idx, Math.min(el._text.length, idx + savedQuote.length)));
          if (r) return r;
        }
      }
      return firstSeenRect(el);
    };
  }
  function explainPassage(sel = null, saved = null) {
    if (!ctx.explain || !flow.active || ctx.quote) return;
    const vis = visibleRange();
    const wholePage = !saved && !sel;
    const part = sel?.parts?.[0] || null;
    const targetTextId = saved?.anchor?.textId || part?.el?.closest?.('.book')?.dataset.text || null;
    const targetP = (targetTextId && flow.pageOf(targetTextId)) || flow.active;
    const anchorFn = explainAnchorOf(sel, vis, saved);
    const clonedSel = sel && sel.range ? { ...sel, range: sel.range.cloneRange() } : sel;
    withBars(() => {
      closeGoto(true); panel.close(); line.close(); look?.close(); notes.hide();
      if (clonedSel) getSelection().removeAllRanges();
      ctx.explain({
        host: root,
        P: targetP,
        flow,
        workId: book.work.id,
        sel: clonedSel,
        saved,
        wholePage,
        visibleRange: vis,
        anchorFn,
        boundsFn: () => lookBounds(anchorFn),
        from: document.activeElement,
        onClose: ({ reason, outside, from, event } = {}) => {
          if (outside) lookDismissedAt = performance.now();
          closeRestoreBars();
          if (pressClosed(event)) return;
          const quiet = Boolean(outside);
          const restore = () => {
            if (dead) return;
            if (part?.block && flow.active?.blocks.has(part.block)) flow.active.land(part.block, { quiet });
            else if (from && foot.contains(from)) refocus(from);
            else if (from) home({ quiet });
          };
          if (reason === 'outside-control') {
            // Let a live control take focus or navigate; if the press landed on a disabled button
            // (e.g. dead Back/Forward) or empty chrome (e.g. floating bar ground) and focus fell to body,
            // return focus to the passage just as with Escape and ×.
            setTimeout(() => {
              if (!dead && (!document.activeElement || document.activeElement === document.body)) restore();
            }, 0);
            return;
          }
          if (!from) return;
          restore();
        },
      });
    });
  }

  // ---- a picture, larger ----
  const plate = makePlate({ host: root, scale: ctx.scale, onClose: (from) => refocus(from) });
  scroller.addEventListener('click', (e) => { const img = plateAt(e.target); if (img && !e.defaultPrevented) { hideCrop(); notes.hide(); plate.show(img); } });

  // ---- the number of a printed page brings that page ----
  root.addEventListener('click', (e) => { const b = e.target.closest?.('[data-leaf]'); if (!b || !original) return; if (scan) original.go(+b.dataset.leaf); else original.show(+b.dataset.leaf, b.closest('.leaf-plate') ? b : flow.active?.col); });

  // ---- a printed note: beside its line already; following it lights it, and unfolds it ----
  root.addEventListener('click', (e) => {
    const a = e.target.closest?.('.fnref'); if (!a) return; e.preventDefault();
    const P = flow.active, it = P?.items.right.find((x) => x.kind === 'book' && x.id === a.dataset.note), el = it?.el || P?.notes.get(a.dataset.note); if (!el) return;
    if (it) { if (notes.leaf.show(P, it, a, true)) { if (!it.leaf) return; } else { it.open = true; flow.settle(P); bring(it.el); } } else el.scrollIntoView({ block: 'nearest' }); el.classList.remove('flash'); void el.offsetWidth; el.classList.add('flash');
    ctx.announce?.('Note ' + ([...el.querySelectorAll('.fpara')].map((p) => p.textContent).join(' ') || el.textContent));   // the flash says nothing to who does not see it
  });

  // ---- what stays while you read ----
  let resting = 0, ignoreBarRest = false, restOrigin = null, settleUntil = 0, barsHeld = false, tapTimer = 0;
  let px = -1, py = -1, edgeWakeRaf = 0, edgeHoverTimer = 0, downHiddenChrome = null, downStrip = null;
  const topStripH = () => {
    if (document.documentElement.dataset.nav === 'left') return 0;
    const hEl = document.getElementById('head');
    return hEl ? Math.max(58, Math.ceil(hEl.getBoundingClientRect().height || hEl.offsetHeight || 58)) : 0;
  };
  const footStripTop = () => {
    const r = foot.getBoundingClientRect();
    const hPx = Math.max(48, Math.ceil(r.height || foot.offsetHeight || 48));
    return r.height > 0 ? Math.min(r.top, innerHeight - hPx) : innerHeight - hPx;
  };
  const topCornerAt = (x, y) => {
    const html = document.documentElement;
    if (html.dataset.nav !== 'left' || html.dataset.railFolded !== 'true' || html.dataset.railPeek) return false;
    const corner = document.getElementById('rail-corner');
    if (!corner || corner.hidden || getComputedStyle(corner).display === 'none') return false;
    const r = corner.getBoundingClientRect();
    const pad = Math.round(14 * (ctx.scale?.() || 1));
    if (r.width > 0) return x >= Math.max(0, r.left - pad) && x <= r.right + pad && y >= Math.max(0, r.top - pad) && y <= r.bottom + pad;
    return y <= 72 && (x < 0 || x <= 180);
  };
  const barStripAt = (x, y) => {
    const topH = topStripH();
    if (topH > 0 && y <= topH) return 'top';
    if (topCornerAt(x, y)) return 'corner';
    if (y >= footStripTop()) return 'foot';
    return null;
  };
  const barsBusy = () => Boolean(panel.open || look?.open || ctx.explainOpen?.() || line.open || gotoOpen || notes.showing || foot.classList.contains('saying') || document.querySelector('.dlg, .ask-box, .note:focus-within'));
  const away = (yes) => {
    const busy = barsBusy();
    const hide = Boolean(yes && !ctx.quote && flow.type.turned && !busy);
    const inStrip = hide && !ignoreBarRest && px >= 0 && Boolean(barStripAt(px, py));
    root.classList.toggle('away', Boolean(yes && !busy));
    if (!ctx.quote && flow.type.turned) {
      document.body.classList.toggle('book-away', hide);
      ctx.quiet?.(hide);
      if (hide) {
        barsHeld = false;
        clearTimeout(resting); resting = 0;
        clearTimeout(edgeHoverTimer); edgeHoverTimer = 0;
        cancelAnimationFrame(edgeWakeRaf); edgeWakeRaf = 0;
        peekRail(false);
        if (inStrip) { ignoreBarRest = true; restOrigin = { x: px, y: py }; }
      }
    } else if (!ctx.quote && !yes && document.documentElement.dataset.nav === 'left') {
      ctx.quiet?.(false);
    }
  };
  // After pressing Full or Pages, let both bars leave within ~1s even if the mouse still rests where the button was.
  function settleAway(ms = 900) {
    if (ctx.quote || !flow.type.turned) return;
    if (document.activeElement === buttons.full || document.activeElement === buttons.pages) document.activeElement.blur();
    ignoreBarRest = true;
    restOrigin = px >= 0 ? { x: px, y: py } : null;
    settleUntil = performance.now() + 350;
    clearTimeout(resting);
    resting = setTimeout(() => {
      if (!dead && flow.type.turned && !flow.leafBusy && !barsBusy()) away(true);
    }, ms);
  }
  function wake({ stay = false } = {}) {
    clearTimeout(edgeHoverTimer); edgeHoverTimer = 0;
    ignoreBarRest = false;
    if (stay) barsHeld = true;
    away(false);
    clearTimeout(resting);
    if (stay) return;
    barsHeld = false;
    resting = setTimeout(() => {
      if (!dead && !flow.leafBusy && !barsBusy() && !foot.matches(':hover') && !foot.querySelector(':focus-visible') && !document.getElementById('head')?.matches(':hover') && !document.getElementById('head')?.querySelector(':focus-visible') && !document.getElementById('rail-corner')?.matches(':hover') && !document.getElementById('rail-corner')?.querySelector(':focus-visible') && !document.getElementById('rail-edge')?.matches(':hover')) away(true);
    }, flow.type.turned ? REST_BOOK : REST);
  }
  const onMove = (e) => {
    if (e.pointerType === 'touch') return;
    if (px >= 0 && Math.abs(e.clientX - px) + Math.abs(e.clientY - py) <= 3) return;
    px = e.clientX; py = e.clientY;
    if (flow.type.turned && !ctx.quote) {
      const strip = barStripAt(e.clientX, e.clientY);
      if (ignoreBarRest) {
        // Ignore synthetic resize moves or tiny jitter on the clicked button until the pointer moves cleanly away or into a strip.
        if (performance.now() < settleUntil) return;
        if (restOrigin && Math.hypot(e.clientX - restOrigin.x, e.clientY - restOrigin.y) < 12) return;
        if (!strip) { ignoreBarRest = false; return; }
      }
      if (!document.body.classList.contains('book-away')) {
        if (!barsHeld) wake();
      } else if (strip) {
        // Require a brief hover rest in the strip before waking faded chrome, so a blind click
        // into an invisible bar (mousemove -> mousedown) never wakes it before mousedown lands.
        if (!edgeHoverTimer && !edgeWakeRaf) {
          edgeHoverTimer = setTimeout(() => { edgeHoverTimer = 0; if (!dead && !barsHeld && document.body.classList.contains('book-away')) wake(); }, 80);
        }
      } else if (edgeHoverTimer) {
        clearTimeout(edgeHoverTimer); edgeHoverTimer = 0;
      }
    } else wake();
  };
  document.addEventListener('pointermove', onMove, { passive: true });
  // Decide by whether a chrome bar is actually auto-hidden, not by an in-progress opacity fade-in
  // right after wake() has already cleared book-away (pointer-events is already auto while opacity
  // climbs from 0 over 120 ms).
  const isChromeHidden = (chrome) => {
    if (!chrome || !chrome.isConnected) return true;
    const cs = getComputedStyle(chrome);
    if (cs.display === 'none' || cs.visibility !== 'visible') return true;
    const r = chrome.getBoundingClientRect();
    if ((r.width <= 0 && r.height <= 0) || r.right <= 0 || r.bottom <= 0 || r.left >= innerWidth || r.top >= innerHeight) return true;
    const awayBook = flow.type.turned && document.body.classList.contains('book-away');
    if (chrome === foot || chrome === thread) return awayBook;
    if (chrome.id === 'head') {
      if (document.documentElement.dataset.nav === 'left') return false;
      if (awayBook) return true;
      if ((document.body.classList.contains('quiet') || document.body.classList.contains('chrome-quiet')) && !chrome.matches(':hover, :focus-within')) return true;
      return false;
    }
    if (chrome.id === 'rail-corner') {
      if (chrome.matches(':hover, :focus-within') || barsBusy()) return false;
      return awayBook || (document.body.classList.contains('quiet') && root.classList.contains('away'));
    }
    if (chrome.id === 'rail-edge') return cs.pointerEvents === 'none';
    return parseFloat(cs.opacity) <= 0.01;
  };
  const isSeen = (el, stopAt = null) => {
    if (!el || !el.isConnected) return false;
    const own = getComputedStyle(el);
    if (own.visibility !== 'visible' || own.pointerEvents === 'none') return false;
    if (stopAt && isChromeHidden(stopAt)) return false;
    for (let cur = el; cur && cur.nodeType === 1; cur = cur.parentElement) {
      const cs = getComputedStyle(cur);
      if (cs.display === 'none' || cs.visibility !== 'visible') return false;
      if (!stopAt && parseFloat(cs.opacity) <= 0.01) return false;
      if (stopAt && cur === stopAt) break;
    }
    const r = el.getBoundingClientRect();
    return (r.width > 0 || r.height > 0) && r.right > 0 && r.bottom > 0 && r.left < innerWidth && r.top < innerHeight; // a drawn line, like the line of the book, has no height of its own
  };
  const dismissOpen = (e) => {
    if (dead || suspended || e.button !== 0) return false;
    const t = e.target;
    if (!t || !root.contains(t)) return false;
    // Open floating leaves (dictionary, narrow note/card, Ask, Quick Ask) manage their own outside press.
    if (document.querySelector('.at-leaf:not([hidden])') && !t.closest?.('.at-leaf')) return false;
    if (gotoOpen && !t.closest?.('.goto-line, .read-n')) {
      closeGoto(true);
      return endPress(e);
    }
    if (!ocrCrop.hidden && !t.closest?.('.ocr-crop')) {
      hideCrop();
      return endPress(e);
    }
    if (flow.geo.fullBook && flow.geo.narrow && !t.closest?.('.fnote, .fnref, .note, mark.hl, .mark-sign')) {
      const openOverlay = flow.active?.items.right.filter((x) => (x.kind === 'book' || x.kind === 'yours') && x.open);
      if (openOverlay?.length) {
        for (const x of openOverlay) x.open = false;
        flow.settle(flow.active);
        return endPress(e);
      }
    }
    const ae = document.activeElement;
    if (ae && root.contains(ae) && ae.matches?.(EDITING) && !ae.closest?.('.at-leaf, .page-panel, .type-line, .menu-list')) {
      const box = ae.closest?.('.note, .dlg, .ask-box, .goto-line') || ae;
      if (!box.contains(t) && !t.closest?.(EDITING) && !t.closest?.('mark.hl, .mark-sign, .fnref') && !isRealControl(t)) {
        ae.blur();
        return endPress(e);
      }
    }
    const sel = getSelection();
    const hasSel = Boolean(sel && !sel.isCollapsed && root.contains(sel.anchorNode));
    if ((notes.showing || passage.on || hasSel) && !t.closest?.('.selbar')) {
      if (!t.closest?.(PAGE_THINGS) && !isRealControl(t)) {
        if (hasSel) sel.removeAllRanges();
        notes.hide();
        passage.letGo();
        return swallowPress(e);
      }
    }
    return false;
  };
  const flushFootPending = () => {
    footReleaseTimer = 0;
    if (dead || suspended || footPressing) return;
    if (footPlacePending) {
      footPlacePending = false;
      footLayoutPending = false;
      lastFootFit.ok = false;
      tellPlace(null, { counted: true });
    } else if (footLayoutPending) {
      footLayoutPending = false;
      lastFootFit.ok = false;
      const cycling = fitCycling;
      fitCycling = false;
      layoutFoot({ cycling });
    }
  };
  const endFootPress = () => {
    if (!footPressing) return;
    footPressing = false;
    window.removeEventListener('pointerup', endFootPress, true);
    window.removeEventListener('pointercancel', endFootPress, true);
    window.removeEventListener('blur', endFootPress);
    if ((footPlacePending || footLayoutPending) && !footReleaseTimer) {
      footReleaseTimer = setTimeout(flushFootPending, 0);
    }
  };
  const onFootPointerDown = (e) => {
    if (dead || suspended || e.button !== 0 || isChromeHidden(foot)) return;
    if (!e.target?.closest?.('button, a, .read-n')) return;
    footPressing = true;
    clearTimeout(footReleaseTimer); footReleaseTimer = 0;
    window.addEventListener('pointerup', endFootPress, true);
    window.addEventListener('pointercancel', endFootPress, true);
    window.addEventListener('blur', endFootPress);
  };
  foot.addEventListener('pointerdown', onFootPointerDown, { capture: true, passive: true });
  const onDocPointerDown = (e) => {
    clearTimeout(edgeHoverTimer); edgeHoverTimer = 0;
    downHiddenChrome = null;
    downStrip = null;
    if (dismissOpen(e)) return;
    if (ctx.quote || e.button !== 0) return;
    const hitEl = e.target?.closest?.('a, button, input, select, textarea, [role="button"], [role="link"]') || e.target;
    const chrome = hitEl?.closest?.('#head, #rail-corner, #rail-edge, .read-foot, .read-thread');
    if (chrome && isSeen(hitEl, chrome)) return;
    if (chrome) {
      downHiddenChrome = chrome;
      if (chrome.id === 'head') ctx.quiet?.(false);
      if (flow.type.turned && !edgeWakeRaf) {
        edgeWakeRaf = requestAnimationFrame(() => { edgeWakeRaf = 0; if (!dead) wake({ stay: true }); });
      }
      return;
    }
    if (!flow.type.turned || document.querySelector('.at-leaf:not([hidden])') || e.target?.closest?.('#finder, .menu, .ask-box, .dl-dock, .near-plate, .page-panel, .type-line, .goto-line, .word-leaf, .note, .gloss, .cf, .edge-sign-btn, .ex-sign, .ex-card, .fnote, .fnref')) return;
    const strip = barStripAt(e.clientX, e.clientY);
    if (!strip) return;
    const barEl = strip === 'top' ? document.getElementById('head') : strip === 'corner' ? document.getElementById('rail-corner') : foot;
    if (!isChromeHidden(barEl)) return;
    downStrip = strip;
    if (!edgeWakeRaf) {
      edgeWakeRaf = requestAnimationFrame(() => { edgeWakeRaf = 0; if (!dead) wake({ stay: true }); });
    }
  };
  const onDocChromeClick = (e) => {
    if (!downHiddenChrome && !downStrip) return;
    const hitHidden = Boolean(downHiddenChrome && downHiddenChrome.contains(e.target));
    const hitStrip = Boolean(
      (downStrip === 'top' && e.target?.closest?.('#head, .turner'))
      || (downStrip === 'corner' && e.target?.closest?.('#rail-corner, #rail-edge, .turner'))
      || (downStrip === 'foot' && e.target?.closest?.('.read-foot, .read-thread, .turner')),
    );
    downHiddenChrome = null;
    downStrip = null;
    if (hitHidden || hitStrip) {
      e.preventDefault();
      e.stopImmediatePropagation();
    }
  };
  const onDocKeyClearAway = () => { downHiddenChrome = null; downStrip = null; };
  document.addEventListener('pointerdown', onDocPointerDown, { capture: true });
  document.addEventListener('click', onDocChromeClick, { capture: true });
  document.addEventListener('keydown', onDocKeyClearAway, { capture: true, passive: true });
  // Tap in the middle of an open book toggles the overlaid bars without moving the page.
  let tapAt = null;
  const cancelTap = () => { clearTimeout(tapTimer); tapTimer = 0; };
  const onSelCancel = () => { if (!getSelection()?.isCollapsed) cancelTap(); };
  document.addEventListener('selectionchange', onSelCancel);
  const onBookDown = (e) => {
    cancelTap();
    armFullGesture();
    if (performance.now() - lookDismissedAt < 80 || justDismissedPeek(e) || pressClosed(e)) { tapAt = null; return; }
    if (notes.showing && !e.target.closest?.('.selbar')) { tapAt = null; return; }
    if (gotoOpen && !e.target.closest?.('.goto-line, .read-n')) closeGoto(true);
    if (e.target.closest?.('.reference-leaf')) { tapAt = null; return; }
    if (flow.geo.fullBook && flow.geo.narrow && !e.target.closest?.('.fnote, .fnref, .note, mark.hl, .mark-sign')) {
      const openOverlay = flow.active?.items.right.filter((x) => (x.kind === 'book' || x.kind === 'yours') && x.open);
      if (openOverlay?.length) { for (const x of openOverlay) x.open = false; flow.settle(flow.active); }
    }
    if (!flow.type.turned || ctx.quote || e.button !== 0 || panel.open || line.open || look?.open || gotoOpen || !getSelection()?.isCollapsed || barStripAt(e.clientX, e.clientY) || e.target.closest?.('a, button, mark, summary, input, select, textarea, img, [role="button"], [role="link"], .note, .gloss, .ex-card, .ex-sign, .at-leaf, .fnote, .fnref, .plate, .selbar, .page-panel, .type-line, .goto-line, .read-foot, #rail-corner, #rail-edge, [contenteditable]')) { tapAt = null; return; }
    tapAt = { x: e.clientX, y: e.clientY, t: performance.now(), touch: e.pointerType === 'touch', inText: Boolean(e.target.closest?.('.blk, .text-head')) };
  };
  const toggleBars = () => {
    if (dead || !getSelection()?.isCollapsed || notes.showing) return;
    if (document.body.classList.contains('book-away')) wake({ stay: true });
    else { clearTimeout(resting); away(true); }
  };
  const onBookUp = (e) => {
    if (!tapAt) return;
    const d = tapAt; tapAt = null;
    if (Math.hypot(e.clientX - d.x, e.clientY - d.y) > 6 || performance.now() - d.t > 450) return;
    if (!getSelection()?.isCollapsed) return;
    const colRect = flow.active?.col?.getBoundingClientRect();
    if (colRect && colRect.width > 0) {
      if (e.clientX < colRect.left || e.clientX > colRect.right) return;
    } else {
      const r = scroller.getBoundingClientRect();
      const rx = (e.clientX - r.left) / Math.max(1, r.width);
      if (rx < 0.22 || rx > 0.78) return;
    }
    if (d.touch || !d.inText) toggleBars();
    else tapTimer = setTimeout(() => { tapTimer = 0; toggleBars(); }, 180);
  };
  scroller.addEventListener('pointerdown', onBookDown, { passive: true });
  scroller.addEventListener('pointerup', onBookUp, { passive: true });
  const onFocusChrome = (e) => {
    if (flow.type.turned && !ctx.quote && (foot.contains(e.target) || document.getElementById('head')?.contains(e.target) || document.getElementById('rail-corner')?.contains(e.target))) wake();
  };
  document.addEventListener('focusin', onFocusChrome);

  // ---- keys ----
  const letters = { c: () => togglePanel('contents'), f: () => togglePanel('search'), g: () => toggleGoto(), b: bookmark, p: togglePages, y: () => toggleType(), get l() { return aloud && (() => aloud.press()); }, j: () => passage.choose(1), k: () => passage.choose(-1), m: () => { if (!notes.held) passage.mark(); }, n: () => notes.note(chosen() || sentence(), { byKey: true }), [ctx.quote ? 'q' : 'a']: () => notes[ctx.quote ? 'quote' : 'ask'](chosen() || (!ctx.quote && ctx.explainPassageSel?.()) || sentence()), ...(!ctx.quote && ctx.explain && { e: () => explainPassage(chosen() || heldSel()) }), w: () => lookUp(chosen() || notes.aside({ editable: true })), '[': () => step(-1), ']': () => step(1), ...(buttons.original && { o: () => original.toggle(buttons.original, leafOf(at)) }) };
  // The chapter takes the keyboard when it is there, unless you have gone somewhere else meanwhile.
  const step = (d) => {
    if (!flow.active) return;
    const from = document.activeElement;
    let target = null;
    if (book.headings?.length) {
      const curIdx = book.headingIndexAt(flow.place() || at);
      const nextIdx = curIdx < 0 ? (d > 0 ? 0 : -1) : curIdx + (d > 0 ? 1 : -1);
      const hd = nextIdx >= 0 && nextIdx < book.headings.length ? book.headings[nextIdx] : null;
      if (hd) target = hd.blockId ? { textId: hd.textId, block: hd.blockId, at: 0 } : { textId: hd.textId };
    } else {
      const id = flow.near(flow.active.id, d);
      if (id) target = { textId: id };
    }
    if (!target) return;
    go(target).then((there) => {
      if (!there || dead) return;
      landed();
      const now = document.activeElement;
      if ((now === document.body || now === from) && !now.closest(EDITING) && !foot.contains(now) && !panel.open) flow.active.land(target.block);
    });
  };
  const chosen = () => { const sel = notes.current(); return sel && (!flow.type.turned || passage.shows(sel)) ? sel : null; };   // a page you have turned away from is not where you write
  const heldSel = () => {
    const m = notes.held, P = flow.active, b = m && P?.blocks.get(m.block)?.el;
    if (!b) return null;
    const quote = m.quote || b._text?.slice(m.start, m.end) || '';
    const parts = [{ block: m.block, el: b, start: m.start, end: m.end, quote }, ...(m.further || [])];
    let range = null;
    try {
      const firstR = rangeOf(b, m.start, m.end);
      if (firstR) {
        if (parts.length > 1) {
          const last = parts.at(-1), lb = last.el || P.blocks.get(last.block)?.el;
          const lastR = lb ? rangeOf(lb, last.start, last.end) : null;
          if (lastR) firstR.setEnd(lastR.endContainer, lastR.endOffset);
        }
        range = firstR;
      }
    } catch {}
    return { parts, range, quote };
  };
  function sentence() {
    const p = flow.place(), P = flow.active; let el = P && (P.blocks.get(p.block) || [...P.blocks.values()].find((x) => x.el._text))?.el, start = p?.block ? p.at || 0 : 0; if (!el) return null;
    if (el.matches('.shut')) {   // folded to a line by an agent: the next one in sight with its words, or this one is opened
      const s = scroller.getBoundingClientRect(), c = P.col.getBoundingClientRect(), inSight = (e) => [...e.getClientRects()].some((r) => r.bottom > s.top + 24 && r.top < s.bottom - 24 && r.right > c.left + 1 && r.left < c.right - 1);
      const next = [...P.blocks.values()].map((x) => x.el).find((e) => e._text && !e.matches('.shut') && inSight(e)); start = 0; if (next) el = next; else P.unshut?.(el.dataset.block);
    }
    const end = Math.min(el._text.length, Math.max(1, el._text.indexOf('. ', start) + 1 || el._text.length)), quote = el._text.slice(start, end); return { parts: [{ block: el.dataset.block, el, start, end, quote }], range: rangeOf(el, start, end), quote, unchosen: true };
  }

  // A page turned by a key is seen; this is for who does not see it: where you are, once the page has come to rest.
  function turned(d) {
    putOut(); ctx.closeExplain?.({ silent: true });
    const was = flow.active?.id;
    const wasHd = book.headings?.length ? book.headingIndexAt(flow.place() || at) : -1;
    return Promise.resolve(flow.turn(d)).then(() => {
      const p = !dead && flow.place();
      if (p) {
        bookPages.noteMove?.(flow.active, d > 0 ? 1 : -1);
        const pos = bookPages.position(flow.active);
        const nowHd = book.headings?.length ? book.headingIndexAt(p) : -1;
        const chName = book.headings?.length
          ? (nowHd !== wasHd && nowHd >= 0 ? displayHeadingTitle(book.headings[nowHd].title) : '')
          : (p.textId !== was && nameOf(book.chapter(p.textId)));
        ctx.announce?.([chName, scan ? `${Math.round(p.book * 100)}% of the book` : usingPrintPages() ? `Page ${bookPages.printLabelAt(flow.active, p.block, p.at || 0)}` : `Page ${formatPage(pos.page)} of ${formatPage(pos.total)}${pos.certain ? '' : ', estimated'}`].filter(Boolean).join('. '));
      }
    });
  }
  // True when the key was the Reader's.
  function key(e) { if (plate.open && !e.ctrlKey && !e.metaKey && !e.altKey && !ctx.over?.(e)) { if (!plate.key(e)) return false; e.preventDefault(); return true; } let mine = false, from = null; keys(e, () => { mine = true; from = plate.close(true); e.preventDefault(); }); if (from && document.activeElement === document.body) refocus(from); /* what you asked for did not take the keyboard */ return mine; }
  function keys(e, done) {
    if (dead || e.defaultPrevented || macsPress(e)) return;
    const alt = altKey(e), k = alt || e.key, low = k.length === 1 ? k.toLowerCase() : k, typing = e.target.closest?.(EDITING);
    if (k === 'F11' && !ctx.quote && !e.ctrlKey && !e.metaKey && !e.altKey) { done(); toggleFull(); return; }
    if (!typing && e.shiftKey && low === 'f' && !e.ctrlKey && !e.metaKey && !e.altKey && !ctx.quote) { done(); toggleFull(); return; }
    if (k !== 'Escape') armFullGesture();
    if (k === 'Tab' && flow.type.turned && !ctx.quote && document.body.classList.contains('book-away')) wake();
    if (k === 'Tab' && !typing && !e.shiftKey && !e.ctrlKey && !e.metaKey && !e.altKey && offered && (e.target === document.body || e.target.matches('.blk'))) { offered = false; const undo = status.querySelector('button'); if (undo) { done(); undo.focus(); return; } }
    if (!typing && e.shiftKey && /^(Arrow|Page|Home|End)/.test(k)) passage.grow(k === 'ArrowUp' && !e.altKey && !e.ctrlKey && !e.metaKey);
    if ((e.ctrlKey || e.metaKey) && !e.altKey && !alt) {
      if (!typing && (low === 'z' || low === 'y')) { done(); if (!ctx.over?.(e) && low === 'z' && !e.shiftKey) notes.undo(); return; }
      if (ctx.over?.(e)) return;
      if (!typing && !scan && low === 'a' && !e.shiftKey && flow.active && (e.target === document.body || e.target.closest('.column'))) { done(); passage.letGo(); notes.selectAll(); return; }
      if (low === 'f' && !scan) { done(); panel.open ? panel.el.querySelector('input').focus({ preventScroll: true }) : togglePanel('search'); }
      return;
    }
    if (ctx.over?.(e)) return;
    if (!flow.active && !/^([cfy]|escape)$/i.test(k)) return;   // no chapter is here yet
    if (e.ctrlKey && e.altKey) return;   // AltGr: a sign is being typed
    if (e.altKey && k === 'ArrowLeft' && trail.length && !(byHistory && ctx.canGoBack?.()) && !(typing && optionWrites(e))) { done(); back(); return; }
    if (typing && !((alt || e.altKey && !e.ctrlKey && !optionWrites(e)) && letters[low])) return;
    if (k === 'Escape') { const openRight = flow.geo.fullBook && flow.geo.narrow && flow.active?.items.right.find((x) => (x.kind === 'book' || x.kind === 'yours') && x.open); if (ctx.explainKey?.(e)) { done(); } else if (!ocrCrop.hidden) { done(); hideCrop(); } else if (!ocrNotice.hidden) { done(); hideOcrNotice(); } else if (gotoOpen) { done(); closeGoto(); } else if (notes.leaf.open) { done(); notes.leaf.close(); } else if (openRight?.leaf) { done(); openRight.leaf.close(); } else if (openRight) { done(); openRight.open = false; flow.settle(flow.active); } else if (passage.leaveWord()) done(); else if (passage.letGo()) done(); else if (notes.showing) { done(); getSelection().removeAllRanges(); notes.hide(); } else if (line.open) { done(); line.close({ reason: 'escape', restoreFocus: true }); } else if (look?.open) { done(); look.close(); } else if (panel.open) { done(); panel.close(undefined, { reason: 'escape', restoreFocus: true }); } else if (putOut()) done(); else if (original?.key(e)) done(); else if (aloud?.active) { done(); aloud.stop(); wake({ stay: true }); } else if (fullscreen.on && !ctx.quote) { done(); setFull(false); wake({ stay: true }); } else if (flow.type.turned && !ctx.quote && document.body.classList.contains('book-away')) { done(); wake({ stay: true }); if (flow.active?.page?.contains(document.activeElement) && !inSightOnPage(document.activeElement)) home(); } else if (flow.type.turned && flow.active?.page?.contains(document.activeElement) && !inSightOnPage(document.activeElement)) { done(); home(); } return; }
    if (!typing && e.target.closest?.('.ex-card, .ex-leaf') && !e.altKey && !e.ctrlKey && !e.metaKey) {
      if (flow.type.turned && !e.shiftKey && /^Arrow(Left|Right)$/.test(k)) { done(); return turned((k === 'ArrowRight') !== flow.rtl ? 1 : -1); }
      if (!ctx.quote && low === 'a') {
        done();
        const explained = ctx.explainPassageSel?.() || null;
        ctx.closeExplain?.({ silent: true });
        if (e.shiftKey && ctx.quickAsk) ctx.quickAsk(explained || chosen() || sentence());
        else if (!e.shiftKey) notes.ask(explained || chosen() || sentence());
        return;
      }
    }
    if (root.contains(e.target) && e.target.closest('.page-panel, .at-leaf, .ex-card, .type-line, .goto-line') && !e.altKey && !alt) return;
    if (e.target.closest?.('button, a, summary') && (k === ' ' || k === 'Enter')) return;
    const img = !e.altKey && ((k === ' ' || k === 'Enter') ? plateAt(e.target) : /^z$/i.test(k) && !scan && plate.inSight(scroller, undefined, flow.type.turned && flow.active?.seen)); if (img) { done(); plate.show(img); return; }
    if (original?.key(e)) { done(); return; }
    if (scan) return;                                // there are no words to mark, find or set
    // With a sentence chosen: . and , go through its words, Up and Down give the sentence back. Left and Right turn pages as ever.
    if ((k === '.' || k === ',') && !e.altKey && passage.on) { done(); passage.word(k === '.' ? 1 : -1); return; }
    if ((k === 'ArrowUp' || k === 'ArrowDown') && !e.shiftKey && !e.altKey && passage.leaveWord()) { done(); return; }
    const wide = (t) => t && t.scrollWidth > t.clientWidth + 1, mv = flow.type.turned ? { ' ': e.shiftKey ? -1 : 1, PageDown: 1, PageUp: -1, ArrowRight: 1, ArrowDown: 1, ArrowLeft: -1, ArrowUp: -1 }[k] : { ' ': e.shiftKey ? -1 : 1, PageDown: 1, PageUp: -1, ...(!wide(e.target.closest?.('.table')) && { ArrowRight: 1, ArrowLeft: -1 }) }[k];   // a wide table goes sideways itself
    if (mv && !e.altKey) { if (e.shiftKey && k !== ' ') return; done(); away(true); if (flow.type.turned) passage.letGo(); return turned(flow.rtl && /^Arrow(Left|Right)$/.test(k) ? -mv : mv); }
    if (!flow.type.turned && !e.shiftKey && !e.altKey && (k === 'ArrowDown' || k === 'ArrowUp')) { done(); away(true); scroller.scrollBy({ top: (k === 'ArrowDown' ? 2 : -2) * flow.geo.line }); return; }
    if ((k === 'Home' || k === 'End') && !e.shiftKey) { done(); if (flow.type.turned) passage.letGo(); pace?.moved(true); flow.edge(k === 'End'); return; }
    if (e.shiftKey && (low === 'j' || low === 'k')) { done(); passage.choose(low === 'j' ? 1 : -1, true); return; }
    if (e.shiftKey && low === 'a' && !ctx.quote && ctx.quickAsk) { done(); const explained = ctx.explainPassageSel?.() || null; ctx.closeExplain?.({ silent: true }); ctx.quickAsk(explained || chosen() || sentence()); return; }
    if (letters[low] && !e.shiftKey) { done(); if (!e.repeat || low === 'j' || low === 'k') letters[low](); }   // a key held down goes through sentences, and marks one once
  }
  // Discrete mouse-wheel notches turn one page per notch; smooth trackpad swipes and their inertia drift turn once per gesture.
  const pageWheel = makePageWheel({ threshold: 50, cooldown: 180 });
  const roll = (e) => {
    if (e.ctrlKey || e.target.closest?.('.brim, .ex-card, .at-leaf')) return;
    if (!flow.type.turned) {
      if ((Math.abs(e.deltaY) >= 4 || Math.abs(e.deltaX) >= 4) && !e.target.closest?.('.page-panel, .type-sheet')) putOut();
      return;
    }
    const unit = pageWheel.unit(e, flow.geo?.line || 32, flow.geo?.H || 600);
    const dx = e.deltaX * unit, dy = e.deltaY * unit;
    const horiz = Math.abs(dx) > Math.abs(dy);
    const tbl = horiz && e.target.closest?.('.table');
    if (tbl && tbl.scrollWidth > tbl.clientWidth + 1) return;
    e.preventDefault();
    const raw = horiz ? (flow.rtl ? -e.deltaX : e.deltaX) : e.deltaY;
    const dir = pageWheel.step(e, raw * unit);
    if (dir) {
      flow.turn(dir);
      away(true);
    }
  };
  scroller.addEventListener('wheel', roll, { passive: false });
  // The hand often rests on a bar while you read: the page goes on all the same.
  const bars = [document.getElementById('head'), root].filter(Boolean), overBar = (e) => { if (e.ctrlKey || e.defaultPrevented || original?.open || plate.open || e.target?.closest?.('#rail-here') || (root.contains(e.target) && e.target !== root && !foot.contains(e.target) && !e.target.closest?.('.turner'))) return; const { deltaX, deltaY, deltaMode, wheelDeltaX, wheelDeltaY, shiftKey } = e; scroller.dispatchEvent(new WheelEvent('wheel', { deltaX, deltaY, deltaMode, wheelDeltaX, wheelDeltaY, shiftKey, cancelable: true })); if (flow.type.turned) e.preventDefault(); else scroller.scrollBy({ top: deltaY * [1, flow.geo?.line || 30, flow.geo?.H || 600][deltaMode] }); };
  for (const b of bars) b.addEventListener('wheel', overBar, { passive: false });
  const ro = new ResizeObserver(() => { paint(); fitFoot(); fits(foot, status); panel.resize(); line.fit(); look?.resize(); original?.resize(); }); ro.observe(root); ro.observe(foot);
  const offRailRibbon = on('rail:layout', () => { if (!dead && !suspended) { flow.syncRibbon?.(); line.fit(); } });
  const offNavRibbon = on('nav:changed', () => { if (!dead && !suspended) flow.syncRibbon?.(); });
  const onWinResize = () => { fitFoot(); fits(foot, status); };
  window.addEventListener('resize', onWinResize);
  document.fonts?.addEventListener('loadingdone', onFontsLoaded);

  // ---- opening it ----
  // The very words you came for are lit for a moment. to: the paragraph they end in, when it is another.
  const came = typeof Highlight === 'function' ? new Highlight() : null; if (came) CSS.highlights.set('page-came', came); let dimmed = 0;
  function light(p) {
    const P = flow.active; if (!P) return false;
    const from = P.blocks.get(p.block)?.el, there = p.to ? P.blocks.get(p.to)?.el : from, last = there || from, end = p.end ?? p.until; if (!came || !from?._text || !end || p.flash !== p.block) return false;
    const all = [...P.blocks.values()].map((b) => b.el), some = all.slice(all.indexOf(from), all.indexOf(last) + 1).filter((el) => el._text);
    came.clear(); clearTimeout(dimmed); for (const el of some) { const start = Math.max(el === from ? p.start : 0, dropSkip(el)), stop = el === there ? end : el._text.length; const r = stop > start ? rangeOf(el, start, stop) : null; if (r) came.add(r); el.classList.add('came'); }
    dimmed = setTimeout(() => { came.clear(); for (const el of some) el.classList.remove('came'); }, 1400); return some.length > 0;
  }
  // You come back to an address where you were reading, not looking something up. Its state says at which words: none for the opening of a chapter, and nothing at all when you had not rested there.
  const yours = (r) => { const st = r.state; return r.query?.get?.('at') || r.visit || (st && 'visit' in st) ? false : st ? 'block' in st : !!r.restored; };
  async function show(r, again = () => show(r)) {
    cameFor = r.query?.get?.('at') || null; named = r.arg; byHistory = Boolean(r.restored); const mine = asked = { coming: true, passage: null };   // the address you came by says it already
    const q = r.query?.get?.('at'), anew = r.query?.get?.('from') === 'start', st = r.state, savedPlace = store.get(KEY.place, null), kept = savedPlace || { textId: store.get(KEY.last, null) }; let id = r.arg && book.chapter(r.arg) ? r.arg : null, p = null; const voice = !!id && r.restored && kept.left === id && !!book.chapter(kept.textId), own = yours(r);
    const visited = visit.comes(anew || !!id && !voice && !!(q || r.visit || (st && 'visit' in st)), voice || own ? null : id, q ? null : st?.visit);
    if (anew) p = { textId: book.chapters[0].id };   // read again from its beginning: until you have read on, the place you had stays, as on a visit
    else if (voice) p = { ...kept, was: true };   // you go Back to the page you left, and the voice has read on
    else if (id && q) { mine.passage = id; const a = ctx.A.annotations?.find((x) => x.id === q) || ctx.A.get(q), s = Number(r.query.get('start')) || 0, e = Number(r.query.get('end')) || 0, to = r.query.get('to');   // a mark made just now is not in the index yet
       p = a?.target ? { textId: id, block: a.target, ...(a.quote ? { start: a.start, end: a.end, flash: a.id } : { flash: a.target }), ...(a.note ? { noteId: a.id } : {}) } : { textId: id, block: q, start: s, ...(to ? { to, until: e } : e > s ? { end: e } : {}), flash: q }; p.sought = [p.block, p.to || p.block]; }
    else if (id && st && 'block' in st) p = { textId: id, block: st.block, at: st.at || 0, ...(Number.isFinite(st.top) && { top: st.top }), was: true, sought: st.sought };
    else if (visited) p = { ...visited, was: true };
    else if (kept && book.chapter(kept.textId) && (!id || (id === kept.textId && id === last && !r.fresh))) p = { ...kept, was: true };
    p ||= { textId: id || book.chapters[0].id }; sought = p.sought || null;
    const isReload = Boolean(r.reloaded);
    if ((isReload || r.restored) && savedPlace?.textId && book.chapter(savedPlace.textId) && savedPlace.textId !== p.textId) mine.holdLast = true;
    let coming = null; if (!flow.active) { const c = book.chapter(p.textId); scroller.append(coming = waiting(c.range ? null : c.title || c.label, book.work.title)); }
    const said = q && r.query.get('words'), gone = said && !p.was && await itsWords(p, said); if (said && (dead || asked !== mine)) { coming?.remove(); return false; }
    const there = await go(p, again, { automatic: true }); coming?.remove(); if (dead || suspended || asked !== mine) return false;
    mine.coming = false; if (!there && asked === mine) asked = null; const now = flow.place(); if (!there) visit.failed();
    if (now) {
      at = now;
      const from = there && visit.arrived(now);
      if (from && !trail.length && book.chapter(from.textId)) trail = [{ textId: from.textId, block: from.block, at: from.at, ...(from.frac != null ? { frac: from.frac } : {}), ...(from.page ? { bookPage: from.page, bookLayout: from.layout } : {}), ...(from.printPage ? { printPage: from.printPage } : {}), was: true, to: now.textId }];
      else if (there && q && !visit.on && trail.length === 1 && trail[0].textId === now.textId && trail[0].to === now.textId) trail = [];
      if (there && !id && !anew) trail = [];
      const freshSaved = store.get(KEY.place, null);
      const hadSaved = Boolean(freshSaved);
      // Back/Forward history navigation never overwrites your saved reading place until you move on from there.
      const explicitMove = !isReload && !r.restored && Boolean((id && id !== kept?.textId && !visit.on) || (id && (r.fresh || (st && 'block' in st)) && !visit.on && !sameSpot(now, freshSaved)) || !hadSaved);
      if (!explicitMove) {
        if (!visit.on && !isReload && store.get('visiting', null)) store.set('visiting', null);
        if (isReload && freshSaved?.textId && book.chapter(freshSaved.textId) && !sameSpot(now, freshSaved) && !visit.on && !anew && !q) {
          const savedSeq = seqOf(KEY.place);
          placeSeq = Math.max(0, savedSeq - 1);
          placeDirty = false;
          syncedOffer = { place: freshSaved, seq: savedSeq };
        } else {
          placeSeq = Math.max(placeSeq, seqOf(KEY.place));
          placeDirty = false;
        }
      } else {
        placeDirty = true;
      }
      tellPlace(null, { save: explicitMove || visit.on, forceSave: explicitMove });
      if (syncedOffer && !offeringSync && !explicitMove) offerSynced(syncedOffer);
    } if (!there || !flow.active) return false;
    if (scan) { const b = flow.active.blocks.get(p.block)?.b; if (anew) original.go(1); else if (r.restored && st?.leaf != null) original.go(st.leaf, 0, { automatic: true }); else if (b?.kind === 'pdf-page') original.go(b.page, 0, { automatic: true }); }
    const noteTarget = p.noteId || p.flash;
    if (noteTarget && !light(p)) {
      const item = flow.active.items.right.find(i => i.id === noteTarget && i.kind === 'yours');
      if (item) {
        if (!notes.leaf.show(flow.active, item, item.find(), false, { allowUnder: true })) {
          item.open = true;
          flow.settle(flow.active);
          bring(item.el);
          item.el.classList.add('flash');
        }
      } else {
        const x = flow.active.col.querySelector(`mark[data-a~="${CSS.escape(noteTarget)}"]`) || flow.active.blocks.get(noteTarget)?.el; x?.classList.add('flash');
      }
    }
    if (gone) say('These words are not in the book any more.');
    aloud?.start(); wake(); return true;
  }
  // The book may have been read in again since its words were kept somewhere: they are looked for. True when they are gone; then you come to where they stood.
  async function itsWords(p, words) {
    try {
      const { passage: x } = await ctx.api('POST', `/api/works/${encodeURIComponent(book.work.id)}/passage`, { block: p.block, start: p.start, quote: words });
      if (!x || !book.chapter(x.textId)) { delete p.end; delete p.to; delete p.until; p.start = 0; p.flash = null; return true; }
      delete p.to; delete p.until; delete p.end; Object.assign(p, { textId: x.textId, block: x.block, start: x.start, ...(x.to ? { to: x.to, until: x.until } : { end: x.end }), flash: x.block, sought: [x.block, x.to || x.block] });
    } catch { /* it opens where the address says */ }
    return false;
  }
  // ---- scanned pages: reading the text, live page updates, and pointing at uncertain words ----
  let ocrPollTimer = 0, ocrSeq = 0, ocrAppliedDone = -1, ocrMode = null, ocrCountEl = null, ocrStopBtn = null, ocrStartBtn = null, ocrFocusPending = false;
  function showOcrNotice(msg) {
    ocrNotice.replaceChildren(h('span', { class: 'ocr-notice-text' }, formatOcrError(msg)), h('button', { type: 'button', class: 'ocr-notice-close', 'aria-label': 'Dismiss', onclick: hideOcrNotice }, 'Close'));
    ocrNotice.hidden = false;
  }
  function hideOcrNotice() { ocrNotice.hidden = true; ocrNotice.replaceChildren(); }
  function renderOcrFoot(mode, done = 0, total = 0) {
    if (!ocrFoot) return;
    const prevFocus = document.activeElement;
    const keepFocus = ocrFocusPending || Boolean(prevFocus && ocrFoot.contains(prevFocus));
    ocrFocusPending = false;
    if (mode === 'hidden') {
      ocrMode = 'hidden';
      ocrFoot.hidden = true;
      ocrFoot.replaceChildren();
      root.classList.remove('ocr-running');
      if (keepFocus) {
        const fallback = foot?.querySelector('button:not([hidden]):not([disabled]), a:not([hidden])') || scroller;
        fallback?.focus?.({ preventScroll: true });
      }
      return;
    }
    ocrFoot.hidden = false;
    if (mode === 'running') {
      root.classList.add('ocr-running');
      const countText = `${done} of ${Math.max(1, total || book.work.pageCount || 1)}`;
      if (ocrMode === 'running' && ocrCountEl) {
        if (ocrCountEl.textContent !== countText) ocrCountEl.textContent = countText;
        if (keepFocus && ocrStopBtn) { ocrStopBtn.disabled = false; ocrStopBtn.focus({ preventScroll: true }); }
        return;
      }
      ocrMode = 'running';
      ocrCountEl = h('span', { class: 'ocr-count', role: 'status' }, countText);
      ocrStopBtn = h('button', { type: 'button', class: 'ocr-stop', onclick: stopOcr }, 'Stop');
      ocrFoot.replaceChildren(ocrCountEl, ocrStopBtn);
      if (keepFocus) ocrStopBtn.focus({ preventScroll: true });
      return;
    }
    root.classList.remove('ocr-running');
    if (ocrMode === 'ready' && ocrStartBtn) {
      ocrStartBtn.disabled = false;
      if (keepFocus) ocrStartBtn.focus({ preventScroll: true });
      return;
    }
    ocrMode = 'ready';
    ocrStartBtn = h('button', { type: 'button', class: 'ocr-start', onclick: startOcr }, 'Read the text');
    ocrFoot.replaceChildren(ocrStartBtn);
    if (keepFocus) ocrStartBtn.focus({ preventScroll: true });
  }

  async function syncOcrBook(st) {
    if (dead || !st) return;
    const o = st.ocr || null;
    const done = Number(o?.done ?? (Array.isArray(o?.completedPages) ? o.completedPages.length : 0));
    const total = Number(o?.total || book.work.pageCount || 1);
    const hasText = Boolean(st.machineReading || done >= 1);
    if (hasText) {
      book.work.machineReading = true;
      if (o) book.work.ocr = { ...o };
      const inArchive = ctx.A.get(book.work.id);
      if (inArchive) {
        inArchive.machineReading = true;
        if (o) inArchive.ocr = { ...o };
      }
    }
    const shouldRefreshChapter = hasText && (done > ocrAppliedDone || scan || (o?.status === 'done' && ocrAppliedDone < total));
    if (shouldRefreshChapter) {
      const chId = book.chapters[0]?.id;
      if (chId) {
        try {
          const fresh = await book.load(chId, { fresh: true });
          if (dead) return;
          ocrAppliedDone = Math.max(ocrAppliedDone, done);
          const wasScan = scan;
          const savedPlace = wasScan && !ocrHold ? store.get(KEY.place, null) : null;
          const savedBlk = savedPlace?.block ? fresh.blocks.find((b) => b.id === savedPlace.block && b.kind !== 'pdf-page') : null;
          const keepPage = ocrHold?.page || (savedBlk ? Number(savedBlk.page) || 1 : (wasScan && original ? original.page : (flow.scanPage?.() || 1)));
          if (wasScan && keepPage > 0) ocrHold = { page: keepPage, block: ocrHold?.block || savedBlk?.id || null };
          const prevBlock = ocrHold?.block || null;
          ocrUpdating = true;
          try {
            if (wasScan) {
              scan = false;
              ensureOriginalButton();
              original?.setScan(false);
            }
            for (const b of fresh.blocks) for (const x of [b, ...(b.pageBreaks || [])]) if (x.page && x.pageLabel) leaves.set(x.page, x.pageLabel);
            const P = flow.pageOf(chId);
            if (P) {
              flow.updateChapter(P, fresh, { fromScan: wasScan, scanPage: ocrHold?.page || keepPage, anchorBlock: ocrHold?.block || null });
              bookPages.refreshText(P);
              flow.syncFolios();
            }
            if (wasScan) {
              const target = keepPage > 1 && P ? pinTargetBlock(P, keepPage) : null;
              flow.setType(tuned(), target ? { textId: P.id, block: target.b.id, at: 0, top: 0.05 } : undefined);
              if (target && P) flow.reveal(P, target.el, { top: 0.05 });
              syncPages();
            }
            if (ocrHold && P) {
              const held = heldBlockOf(P);
              if (held) ocrHold = { page: Number(held.b?.page) || ocrHold.page, block: held.b?.kind === 'pdf-page' ? null : held.b.id };
            }
            const now = pinPlace(flow.place(), { force: true }); if (now) at = now;   // the pages that came count too
            hear(); spoken?.anew();
            paint();
            // Save the reading place on the initial transition from scan (or when the held page first turns into real text),
            // never overwriting what the person did on subsequent background page arrivals.
            const firstTextForHeld = Boolean(ocrHold?.block && ocrHold.block !== prevBlock);
            tellPlace(null, { counted: !(wasScan || firstTextForHeld), words: wasScan || firstTextForHeld });   // the text is a new thing to keep the place by, though you have not moved
            aloud?.draw();
          } finally {
            ocrSettledAt = performance.now();
            ocrUpdating = false;
          }
        } catch {
          // Next poll tick retries quietly
        }
      }
    }
  }

  async function pollOcr() {
    clearTimeout(ocrPollTimer);
    if (dead || !ocrFoot) return;
    const mine = ++ocrSeq;
    try {
      const st = await ctx.api('GET', `/api/works/${encodeURIComponent(book.work.id)}/ocr`);
      if (dead || mine !== ocrSeq) return;
      const o = st.ocr || null;
      const done = Number(o?.done ?? (Array.isArray(o?.completedPages) ? o.completedPages.length : 0));
      const total = Number(o?.total || book.work.pageCount || 1);
      const running = Boolean(st.active || o?.status === 'running');
      if (running) {
        renderOcrFoot('running', done, total);
        await syncOcrBook(st);
        if (!dead && mine === ocrSeq && ocrMode === 'running') ocrPollTimer = setTimeout(pollOcr, 500);
      } else if (o?.status === 'done' || (total > 0 && done >= total)) {
        await syncOcrBook(st);
        if (dead || mine !== ocrSeq) return;
        renderOcrFoot('hidden');
      } else if (o?.status === 'failed') {
        await syncOcrBook(st);
        if (dead || mine !== ocrSeq) return;
        renderOcrFoot('ready');
        if (o.error) showOcrNotice(o.error);
      } else {
        if (done > 0) await syncOcrBook(st);
        if (dead || mine !== ocrSeq) return;
        renderOcrFoot('ready');
      }
    } catch {
      if (!dead && mine === ocrSeq && ocrMode === 'running') ocrPollTimer = setTimeout(pollOcr, 1200);
    }
  }

  async function startOcr() {
    if (!ocrFoot || dead) return;
    clearTimeout(ocrPollTimer);
    const mine = ++ocrSeq;
    hideOcrNotice();
    ocrFocusPending = Boolean(ocrFoot.contains(document.activeElement));
    if (ocrStartBtn) ocrStartBtn.disabled = true;
    const anchor = !scan ? flow.readingAnchor?.() : null;
    const pageNum = (scan && original ? original.page : (ocrHold?.page || anchor?.page || flow.scanPage?.())) || 1;
    if (!ocrHold) ocrHold = { page: pageNum, block: anchor && anchor.kind !== 'pdf-page' ? anchor.block : null };
    try {
      const res = await ctx.api('POST', `/api/works/${encodeURIComponent(book.work.id)}/ocr/start`, pageNum > 1 ? { page: pageNum } : {});
      if (dead || mine !== ocrSeq) return;
      const done = Number(res?.done ?? 0);
      const total = Number(res?.total || book.work.pageCount || 1);
      if (res?.status === 'done' || done >= total) {
        await pollOcr();
      } else {
        renderOcrFoot('running', done, total);
        ocrPollTimer = setTimeout(pollOcr, 350);
      }
    } catch (e) {
      if (dead || mine !== ocrSeq) return;
      renderOcrFoot('ready');
      showOcrNotice(e.message);
    }
  }

  async function stopOcr() {
    if (!ocrFoot || dead) return;
    clearTimeout(ocrPollTimer);
    const mine = ++ocrSeq;
    ocrFocusPending = Boolean(ocrFoot.contains(document.activeElement));
    if (ocrStopBtn) ocrStopBtn.disabled = true;
    try {
      const res = await ctx.api('POST', `/api/works/${encodeURIComponent(book.work.id)}/ocr/stop`, {});
      if (dead || mine !== ocrSeq) return;
      const done = Number(res?.done ?? 0);
      const total = Number(res?.total || book.work.pageCount || 1);
      if (res?.status === 'done' || (total > 0 && done >= total)) renderOcrFoot('hidden');
      else renderOcrFoot('ready');
      await pollOcr();
    } catch (e) {
      if (dead || mine !== ocrSeq) return;
      if (ocrStopBtn) {
        ocrStopBtn.disabled = false;
        if (ocrFocusPending) { ocrFocusPending = false; ocrStopBtn.focus({ preventScroll: true }); }
      }
      showOcrNotice(e.message);
    }
  }

  // Pointing at (or focusing) an uncertain word shows that cropped region of the original PDF page.
  let cropSeq = 0, cropAnchor = null;
  function hideCrop() { cropSeq++; cropAnchor = null; ocrCrop.hidden = true; ocrCrop.replaceChildren(); }
  function positionCrop(target, w, hPx) {
    const r = target.getBoundingClientRect();
    const vw = window.innerWidth, vh = window.innerHeight;
    const pad = 12, boxW = w + 18, boxH = hPx + 18;
    const left = Math.max(pad, Math.min(vw - boxW - pad, r.left + r.width / 2 - boxW / 2));
    const above = r.top - boxH - 10;
    const top = above >= pad ? above : Math.min(vh - boxH - pad, r.bottom + 10);
    ocrCrop.style.left = Math.round(left) + 'px';
    ocrCrop.style.top = Math.round(top) + 'px';
  }
  async function showCrop(target) {
    if (!original || !target || dead) return;
    if (cropAnchor === target && !ocrCrop.hidden) return;
    cropAnchor = target;
    const mine = ++cropSeq;
    const pageNum = Number(target.dataset.ocrPage) || leafOf(at) || 1;
    const rawBox = target.dataset.ocrBox;
    const box = rawBox ? rawBox.split(',').map(Number) : null;
    // Fallback vertical estimate if an older OCR'd book lacks normalized coordinates
    let frac = 0.2;
    if (!box) {
      const blk = target.closest('[data-block]');
      const P = flow.active;
      if (blk && P) {
        const onPage = [...P.blocks.values()].filter((x) => x.b.page === pageNum);
        const idx = onPage.findIndex((x) => x.el === blk);
        if (idx >= 0 && onPage.length > 0) frac = 0.1 + (idx / Math.max(1, onPage.length)) * 0.72;
      }
    }
    try {
      const pic = await original.crop(pageNum, box, frac);
      if (dead || mine !== cropSeq || !pic || !target.isConnected) return;
      ocrCrop.replaceChildren(pic.canvas);
      ocrCrop.hidden = false;
      positionCrop(target, pic.width, pic.height);
    } catch {
      if (mine === cropSeq) hideCrop();
    }
  }
  scroller.addEventListener('pointerover', (e) => { const u = e.target.closest?.('.ocr-unsure'); if (u) showCrop(u); });
  scroller.addEventListener('pointerout', (e) => {
    const u = e.target.closest?.('.ocr-unsure');
    if (u && (!e.relatedTarget || !u.contains(e.relatedTarget))) hideCrop();
  });
  scroller.addEventListener('focusin', (e) => { const u = e.target.closest?.('.ocr-unsure'); if (u) showCrop(u); });
  scroller.addEventListener('focusout', (e) => {
    const u = e.target.closest?.('.ocr-unsure');
    if (u && (!e.relatedTarget || !u.contains(e.relatedTarget))) hideCrop();
  });
  scroller.addEventListener('scroll', hideCrop, { passive: true });

  ensureOriginalButton();
  syncPages();
  if (ocrFoot && !book.work.machineReading) renderOcrFoot('ready');
  pace = readingTime({ ctx, book, flow, root, sight, place, tail: tailEl, onDraw: fitFoot,
    choosing: () => line.open, blocked: () => scan || panel.open || plate.open || visit.on || ctx.over?.({ key: 'k' }),
    aside: () => look?.open || notes.showing || root.contains(document.activeElement) && document.activeElement.matches(EDITING) });
  const ready = show(route); paint(); pressed(); if (original?.open) original.draw(); notes.recover();   // words that a closed window left behind
  if (ocrFoot) ready.then(() => { if (!dead && !ocrSeq) pollOcr(); });

  const envKey = () => [
    document.documentElement.dataset.theme,
    document.documentElement.dataset.light,
    document.documentElement.dataset.nav || '',
    document.documentElement.dataset.contrast || '',
    faceId(),
    JSON.stringify(tuned()),
    ctx.notesUnder?.() ? 'u' : 'm',
    ctx.foldLeft?.() ? 'f' : 'o',
  ].join('|');
  const canSuspend = () => !dead && !ctx.quote && Boolean(flow.active) && !ctx.voice?.now && !scan && ocrMode !== 'running';
  function suspend() {
    if (suspended || dead) return;
    suspended = true;
    snapEnv = envKey();
    const curPlace = flow.place?.();
    if (curPlace) at = curPlace;
    bookPages?.reconcileOnLeave?.();
    if (at) keep();
    if (!visit.on) trail = [];
    ctx.closeExplain?.({ silent: true });
    closeGoto(true); panel.close(); look?.close(true); line.close({ restoreFocus: false }); notes.suspend(); plate.close(true); hideCrop();
    leaveFullReader?.(); leaveFullReader = null;
    bookPages?.pause(); pace?.suspend?.(); flow.suspend();
    cancelAnimationFrame(edgeWakeRaf); edgeWakeRaf = 0;
    clearTimeout(edgeHoverTimer); edgeHoverTimer = 0;
    clearTimeout(resting); clearTimeout(tapTimer); clearTimeout(sheetKept); clearTimeout(sayTimer); clearTimeout(ocrPollTimer); clearTimeout(dimmed);
    resting = tapTimer = sheetKept = sayTimer = ocrPollTimer = dimmed = 0;
    endFootPress(); clearTimeout(footReleaseTimer); footReleaseTimer = 0; footLayoutPending = footPlacePending = false;
    downHiddenChrome = null; downStrip = null;
    chosenWord?.clear(); words?.clear(); came?.clear();
    if (words) CSS.highlights.delete('page-find');
    if (chosenWord) CSS.highlights.delete('page-find-here');
    if (came) CSS.highlights.delete('page-came');
    ro.disconnect();
    cancelAnimationFrame(fitFrame); fitFrame = 0;
    window.removeEventListener('resize', onWinResize);
    document.fonts?.removeEventListener('loadingdone', onFontsLoaded);
    document.removeEventListener('selectionchange', onSelClear);
    document.removeEventListener('selectionchange', onSelCancel);
    document.removeEventListener('pointerdown', onDocPointerDown, { capture: true });
    document.removeEventListener('click', onDocChromeClick, { capture: true });
    document.removeEventListener('keydown', onDocKeyClearAway, { capture: true });
    document.removeEventListener('keydown', noteActivity, { capture: true });
    document.removeEventListener('pointerdown', noteActivity, { capture: true });
    document.removeEventListener('selectionchange', noteActivity);
    document.removeEventListener('pointermove', onMove);
    document.removeEventListener('focusin', onFocusChrome);
    removeEventListener('alexandria:closing', closing);
    for (const b of bars) b.removeEventListener('wheel', overBar);
    root.classList.remove('away');
    if (!ctx.quote) document.body.classList.remove('book-away');
    ctx.quiet?.(false);
  }
  function resume() {
    if (!suspended || dead) return false;
    suspended = false;
    if (words) CSS.highlights.set('page-find', words);
    if (chosenWord) CSS.highlights.set('page-find-here', chosenWord);
    if (came) CSS.highlights.set('page-came', came);
    leaveFullReader = ctx.quote ? null : fullscreen.enterReader(syncFull);
    window.addEventListener('resize', onWinResize);
    document.fonts?.addEventListener('loadingdone', onFontsLoaded);
    document.addEventListener('selectionchange', onSelClear);
    document.addEventListener('selectionchange', onSelCancel);
    document.addEventListener('pointerdown', onDocPointerDown, { capture: true });
    document.addEventListener('click', onDocChromeClick, { capture: true });
    document.addEventListener('keydown', onDocKeyClearAway, { capture: true, passive: true });
    document.addEventListener('keydown', noteActivity, { capture: true, passive: true });
    document.addEventListener('pointerdown', noteActivity, { capture: true, passive: true });
    document.addEventListener('selectionchange', noteActivity, { passive: true });
    document.addEventListener('pointermove', onMove, { passive: true });
    document.addEventListener('focusin', onFocusChrome);
    addEventListener('alexandria:closing', closing);
    for (const b of bars) b.addEventListener('wheel', overBar, { passive: false });
    ro.observe(root); ro.observe(foot);
    type = readingType(store, ctx.A);
    const resized = flow.resume();
    const changed = resized || envKey() !== snapEnv;
    pace?.resume?.();
    if (changed) { resumeSync = Boolean(pendingSyncedPlace()); wake(); notes.resume(); return false; }
    flow.rejoin();
    if (flow.active) { voices(flow.active); flow.settle(flow.active); }
    bookPages?.sync(flow.active, 'open');
    flow.syncFolios();
    const pending = pendingSyncedPlace();
    if (pending) {
      syncedOffer = pending;
      moveToSynced(pending);
    } else {
      tellPlace(null, { save: false });
    }
    paint();
    wake();
    if (flow.active) ctx.opened?.(flow.active);
    notes.resume();
    return true;
  }

  return {
    ready, paceReady: () => (pace?.prime?.() || Promise.resolve()).then(() => { if (!dead) fitFootNow(); }), flow, notes, key, syncPlace, explainSaved: (saved) => explainPassage(null, saved), pageLabelFor: (p) => (scan ? '' : bookPages.placeLabel(p, usingPrintPages())), headingIndex: () => (book.headings?.length && at ? book.headingIndexAt(at) : -1), jumpTo: (p) => (p?.textId && book.chapter(p.textId) ? glance(p).then(() => { home({ quiet: true }); return true; }) : Promise.resolve(false)), work: book.work.id, canSuspend, suspend, resume, get visiting() { return visit.on; }, get at() { return at; }, get leaf() { return scan ? original?.page : null; },
    snapshot() { const p = pinPlace(flow.place() || at); return p ? { state: stateOf(p) } : null; },
    show(r) { const other = openBook(ctx, r.arg); if (!other || other.work.id !== book.work.id) return false; const wantsBlock = Boolean(r.state && 'block' in r.state && (at?.block !== r.state.block || (r.state.at != null && at?.at !== r.state.at))); if (r.arg !== flow.active?.id || r.query?.get?.('at') || r.restored || wantsBlock) { clearTimeout(sheetKept); flow.rejoin();
      // Back in the same chapter takes back the step that led to the passage, and is none itself.
      // So does Back from a second passage to the first, or Back across a jump that pushed onto browser history.
      const q = r.query?.get?.('at'), top = trail.at(-1), first = !!top && 'visit' in top && (q ? top.q === q : !!r.state?.block && top.block === r.state.block);
      const same = r.restored && ((r.arg === flow.active?.id && (yours(r) || first)) || (!!top?.pushed && top.textId === r.arg));
      const isVisit = Boolean(q || (r.state && 'visit' in r.state));
      const pushTrail = !same && r.dir !== 'back' && (!r.restored || isVisit);
      const hop = () => { let step = null; if (pushTrail) leave(r.arg); else if (same && trail.at(-1)?.textId === r.arg && (trail.at(-1).to === r.arg || trail.at(-1).pushed)) step = trail.pop(); show(r, hop).then((there) => { if (there || dead) return; if (pushTrail) trail.pop(); else if (step) trail.push(step); }); }; hop(); } return true; },
    // Drawn again in the same place (another theme, a window opened over it): the same words stay under the eye.
    again() { lastFootFit.ok = false; bookPages?.pause(false); plate.close(true); const p = ocrAnchorPlace() || at; setFace(); flow.setType(tuned(), p); if (p && p.block == null && !flow.type.turned) flow.edge(false, { automatic: true }); panel.again(); passage.again(); const pending = pendingSyncedPlace(); const forceMove = resumeSync; resumeSync = false; if (pending && (forceMove || !readingHereNow())) { syncedOffer = pending; moveToSynced(pending); } else tellPlace(null, { counted: Boolean(ocrHold), save: false }); paint(); aloud?.draw(); if (flow.active) ctx.opened?.(flow.active); },
    // The archive was read again: marks made, changed or taken away elsewhere, and what agents say, are followed on the pages that are here.
    follow() { flow.stay(() => { for (const c of book.chapters) { const P = flow.pageOf(c.id); if (P) { notes.follow(P, book.marks(P.id, P.chapter.blocks)); if (voices(P)) flow.settle(P); } } }, ocrHold ? { anchorBlock: ocrHold.block, anchorPage: ocrHold.page } : undefined); aloud?.draw(); },
    retune() { setFace(); flow.setType(tuned(), ocrAnchorPlace() || at); }, relayout() { flow.reflow(ocrAnchorPlace() || undefined); },
    focus() { (flow.active?.col || scroller).focus({ preventScroll: true }); },
    destroy() { dead = true; endFootPress(); clearTimeout(footReleaseTimer); foot.removeEventListener('pointerdown', onFootPointerDown, { capture: true }); cancelAnimationFrame(fitFrame); document.fonts?.removeEventListener('loadingdone', onFontsLoaded); document.removeEventListener('selectionchange', onSelClear); chosenWord?.clear(); ctx.closeExplain?.({ silent: true }); cancelAnimationFrame(edgeWakeRaf); clearTimeout(edgeHoverTimer); document.removeEventListener('pointerdown', onDocPointerDown, { capture: true }); document.removeEventListener('click', onDocChromeClick, { capture: true }); document.removeEventListener('keydown', onDocKeyClearAway, { capture: true }); window.removeEventListener('resize', onWinResize); document.removeEventListener('keydown', onPinKey, { capture: true }); document.removeEventListener('keydown', noteActivity, { capture: true }); document.removeEventListener('pointerdown', noteActivity, { capture: true }); document.removeEventListener('selectionchange', noteActivity); document.removeEventListener('selectionchange', onSelCancel); scroller.removeEventListener('scroll', onBookScroll); scroller.removeEventListener('wheel', onOcrScrollMove); scroller.removeEventListener('pointerdown', onOcrPointerDown); scroller.removeEventListener('touchstart', onOcrScrollMove); if (at && !suspended) keep(); bookPages?.destroy(); pace?.destroy(); leaveFullReader?.(); removeEventListener('alexandria:closing', closing); document.removeEventListener('focusin', onFocusChrome); scroller.removeEventListener('pointerdown', onBookDown); scroller.removeEventListener('pointerup', onBookUp); if (!ctx.quote) document.body.classList.remove('book-away'); for (const b of bars) b.removeEventListener('wheel', overBar); clearTimeout(resting); clearTimeout(tapTimer); clearTimeout(sheetKept); clearTimeout(sayTimer); clearTimeout(ocrPollTimer); hideCrop(); document.removeEventListener('pointermove', onMove); offRailRibbon(); offNavRibbon(); ro.disconnect(); clearTimeout(dimmed); if (words) CSS.highlights.delete('page-find'); if (chosenWord) CSS.highlights.delete('page-find-here'); if (came) CSS.highlights.delete('page-came'); gotoEl.remove(); passage.destroy(); notes.destroy(); returns.then((r) => r?.destroy()); quoting.then((q) => q?.destroy()); aloud?.destroy(); panel.destroy(); look?.destroy(); line.destroy(); plate.destroy(); original?.destroy(); flow.destroy(); ctx.quiet?.(false); root.remove(); },
  };
}
