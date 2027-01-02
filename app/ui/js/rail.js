/* Left navigation column (trial behind Settings → Look → Navigation: Top / Left).
   One column at the left of the window: Back/Forward and wordmark at its head, the five places under them,
   then what the open place holds (shelves, book contents, project chapters/notes, Notes tree, graph drawings,
   or Settings parts), and Search / Ask / Settings at its foot.
   Folds to nothing with one key (Ctrl+\ / Alt+\) or one press at the edge, peeks when the pointer reaches
   the left edge, auto-folds in full book and "only the page", and overlays on small windows (<= 1280 px)
   and reading/writing surfaces so folding never moves reading text by a line. */
import { dec, enc } from './address.js';
import { addFrom, howMany, urlLine, waitsFor } from './adding.js';
import { A, api, isChapter, known, openBook } from './archive.js';
import { chapterNameAt, displayHeadingTitle, estimatePageAt, headingIndexAt, headingsOf, loadBookPageModel } from './found-headings.js';
import { emit, on } from './bus.js';
import { keyed } from './commands.js';
import { h } from './dom.js';
import { daysHref } from './edge.js';
import { plainLine } from './plain-markdown.js';
import { hand } from './hand.js';
import { menuOpen } from './menu.js';
import { registerOverlay } from './overlay.js';
import { announce } from './pieces.js';
import { orphansActive, readLegend, toggleOrphans } from './places/graph.js';
import { invalidateLastNote, lastNoteKnown, lastOpenedNote, peekLastNote, resolveLastNote, stem, toNote } from './mind/folders.js';
import { go, goPlace, lastChapterOf, lastText, openTarget, readerTarget, redraw, studioTarget } from './router.js';
import { textZoom } from './scale.js';
import { state } from './state.js';
import { store } from './store.js';
import { coming, currentTheme, slot } from './themes.js';

let activeNotesLeaf = null;
function closeActiveNotesLeaf({ focusTrigger = false } = {}) {
  if (!activeNotesLeaf) return;
  const { el, trigger, cleanup } = activeNotesLeaf;
  activeNotesLeaf = null;
  cleanup();
  el.remove();
  if (trigger?.isConnected) {
    trigger.setAttribute('aria-expanded', 'false');
    if (focusTrigger) trigger.focus({ preventScroll: true });
  }
}

const KEY_MODE = 'nav';
const KEY_FOLDED = 'nav.folded';
const KEY_PIN_READER = 'nav.keep.reader';
const KEY_PIN_WRITING = 'nav.keep.writing';
const KEY_WIDTH = 'nav.width';
const RAIL_MIN_W = 220;
const RAIL_MAX_W = 480;
const RAIL_DEF_W = 272;
const SMALL_W = 1199; // below 1200px (e.g. 1100x700 and 1024x720) the column overlays instead of pressing the page
const EDGE_PX = 5;
const MAC_RESIZE_EDGE_PX = 4; // macOS windowed left resize border (0..4px)
const MAC_EDGE_OUTER_PX = 10; // inner side of #rail-edge active on windowed Mac
const MAC_LIGHTS_TOP_PX = 52; // macOS windowed traffic-lights safe band (y: 0..52)
const MAC_FS_MENU_TOP_PX = 28; // macOS full-screen auto-hide menu bar band (y: 0..28)
const MAC_DOCK_BOT_PX = 24; // macOS bottom-left resize corner / Dock band
const EDGE_REST_MS = 240; // pointer must rest at the edge or unfold sign with no button down before floating out
const EDGE_MOVE_TOL = 5;
const BORDER_BUFFER_PX = 20; // close right-edge buffer (scrollbar / resize edge) where bar stays indefinitely
const WIDE_MARGIN_PX = 96; // wide margin beside the bar with extended grace
const TRIANGLE_REACH_PX = 220; // reach of slanted safe-triangle corridor toward the bar
const LEAVE_MARGIN_MS = 620; // grace in the wide margin beside the bar (~half a second)
const LEAVE_FAR_MS = 500; // grace further out on the page (~half a second)
const PLACE_LEAVE_GRACE_MS = 420; // soft grace after pressing a place in the floating bar
const HIDE_SLIDE_MS = 260; // matches rail.css folded slide-out duration for seamless mid-hide reversal
const ICON_OPEN = 'M3 2.5v11M6.2 8h6.3M9.3 4.8 12.5 8l-3.2 3.2';
const ICON_HIDE = 'M3 2.5v11M12.5 8H6.2M9.2 4.8 6 8l3.2 3.2';
const ICON_KEEP = 'M5.5 2.5h5l-.8 4.2 1.8 1.8v1H4.5v-1l1.8-1.8-.8-4.2ZM8 9.5v4';

let modeOverride = null; // ?nav=left|top in URL for testing/comparison
let userFolded = false;
let studioRailOpen = false;
let readerRailOpen = false;
let peeking = false;
let peekHold = false;
// Back or Forward was pressed with the pointer, and it is still in the bar: a page that folds the bar away (the Reader, a
// chapter) leaves it out until the pointer goes, so the next press is on the same button and not on nothing.
let onWays = false;
let onWaysNav = false;
let edgeGuard = false;
let peekOrigin = null;
let swallowHeadClick = false;
let railWakeRaf = 0;
let railDownWhileAway = false;
let railDismissedClick = false;
let railDismissedEvent = null;
let enterTimer = 0;
let leaveTimer = 0;
let unlockTimer = 0;
let leaveDeferred = false;
let edgeX = -1;
let edgeY = -1;
let lastMouseX = -1;
let lastMouseY = -1;
let pointerTrail = []; // recent { x, y, t } samples for safe-triangle & shoot-past detection
let restAfterTurn = null;
let restAfterPlace = null;
let waitLeaveEdge = false;
let afterPlacePending = false;
let pointerDown = false;
let railPointerDown = false;
let railDragging = false;
let lastDragX = -1;
let lastDragY = -1;
let menuOpenedByPointer = false;
let railBusyUntil = 0;
let lastRailScrollAt = 0;
let programmaticScroll = false;
let railClosingUntil = 0;
let lastReleaseAt = 0;
let lastTurnAt = 0;
let lastSelAt = 0;
let wired = false;
let finderOpen = false;
let adoptedNotes = null; // { col, host, parent, next }
let adoptedStudioDrawer = null; // live studio.drawer placed into #rail-here via placeIn()
let lastStudioMsId = ''; // last manuscript viewed in Studio so Sources/Bring in stay with it
let adoptedLibAdd = null; // { btn, btnParent, btnNext, url, urlParent, urlNext }
let adoptedGraphFoot = null; // { foot, footParent, footNext }
let graphFootRetryKey = ''; // prevents asking for another rail draw twice for the same graph state
let dismissPeekOnUp = false;
let contextSeq = 0;
let readerTab = 'contents';
// Whether a letter about the book is done and not opened yet. Asked once for a book, and again only when the archive tells of
// it; what was not answered is asked again the next time the bar is drawn.
const lettersNew = new Map(); // msId -> boolean, answers only
const lettersTurn = new Map(); // msId -> which asking was the last
const lettersAsking = new Set();
let lettersAsked = 0;
const paintLetters = (word, on) => { word.classList.toggle('rh-new', on); if (on) word.setAttribute('aria-label', 'Letters, new'); else word.removeAttribute('aria-label'); };
async function askLetters(id) {
  const turn = ++lettersAsked;
  lettersTurn.set(id, turn);
  lettersAsking.add(id);
  const got = await api('GET', `/api/manuscripts/${encodeURIComponent(id)}/letters`).catch(() => null);
  if (lettersTurn.get(id) !== turn) return;
  lettersAsking.delete(id);
  if (!Array.isArray(got?.letters)) return;
  const on = got.letters.some((l) => l.state === 'done' && l.seen === false);
  lettersNew.set(id, on);
  for (const word of document.querySelectorAll('#rail-here .rh-letters')) if (word.dataset.ms === id) paintLetters(word, on);
}
/** Another archive may have been opened: no answer of the one before is kept, nor one still on its way. */
function forgetLetters() {
  lettersNew.clear();
  lettersTurn.clear();
  lettersAsking.clear();
  const word = document.querySelector('#rail-here .rh-letters');
  if (word) askLetters(word.dataset.ms);
}

const onLetters = () => state.route?.surface === 'studio' && String(state.route.arg || '').split('/')[1] === 'letters';
function markLetters(word) {
  const on = onLetters();
  word.classList.toggle('on', on);
  if (on) word.setAttribute('aria-current', 'page');
  else word.removeAttribute('aria-current');
}

/** The book's word "Letters", or nothing while there are no words to read. */
function lettersWord(ms, written = (ms.chapters || []).some((c) => c.words || c.rawText?.trim())) {
  if (!written) return null;
  const word = h('a', { href: `#studio/${ms.id}/letters`, class: 'rh-item rh-letters', 'data-ms': ms.id }, h('span', { class: 'rh-name' }, 'Letters'));
  markLetters(word);
  if (lettersNew.has(ms.id)) paintLetters(word, lettersNew.get(ms.id));
  else if (!lettersAsking.has(ms.id)) askLetters(ms.id);
  return word;
}

// With the chapters of the page standing in the bar it is not drawn again: the word joins the others where they are.
function addLetters(host, ms, written) {
  const grid = ms && host?.querySelector('.rh-pinned .rh-tools-grid');
  if (!grid || grid.querySelector('.rh-letters')) return;
  const word = lettersWord(ms, written);
  if (word) grid.prepend(word);
}
let studioExtraCache = new Map(); // msId -> { folders, sources, questions, at }
let notesVerifySeq = 0;
let anyFolderNotes = null;
let folderNotesSeq = 0;

function syncMorningVisibility(bar) {
  const mEl = bar?.querySelector('.rail-morning');
  if (!mEl) return;
  const knownContent = (A.works?.length || 0) > 0
    || (A.manuscripts?.length || 0) > 0
    || (A.memories?.length || 0) > 0
    || (A.meta?.counts?.memories || 0) > 0
    || Boolean(lastOpenedNote())
    || Boolean(store.get('last.note', null))
    || state.route?.surface === 'morning';
  const show = knownContent || anyFolderNotes === true;
  if (mEl.hidden === show) {
    mEl.hidden = !show;
    if (isRailOpen()) queueRailFace();
  }
  if (!knownContent && anyFolderNotes === null) {
    const seq = ++folderNotesSeq;
    api('GET', '/api/notes/list?limit=1')
      .then((res) => {
        if (seq !== folderNotesSeq) return;
        anyFolderNotes = Boolean(res?.notes?.length);
        if (anyFolderNotes && isLeft()) syncMorningVisibility(document.getElementById('places'));
      })
      .catch(() => {});
  }
}

function verifyNotesResume(force = false) {
  // A note that is gone is an answer too. Drawing asks again, so without this the page would never come to rest.
  if (!force && lastNoteKnown()) return;
  const seq = ++notesVerifySeq;
  resolveLastNote({ force, prune: false })
    .then(({ status }) => {
      if (seq !== notesVerifySeq || !isLeft() || status === 'error') return;
      syncPlaceResumes({ verifyNotes: false });
      if (state.route?.surface === 'morning') drawRailContext({ background: true });
    })
    .catch(() => {});
}

function ensurePlaceResumes(bar) {
  if (!bar) return;
  for (const id of ['reader', 'studio', 'human-memory']) {
    if (bar.querySelector(`.rail-resume[data-resume="${id}"]`)) continue;
    const placeEl = bar.querySelector(`.place[href="#${id}"]`);
    if (!placeEl) continue;
    const a = h('a', {
      class: 'rail-resume',
      'data-resume': id,
      hidden: true,
      onclick: (e) => {
        if (e.button || e.ctrlKey || e.metaKey || e.altKey || e.shiftKey) return;
        e.preventDefault();
        const href = a.getAttribute('href');
        if (href) {
          go(href);
          if (peeking) leaveAfterPlace();
        }
      },
    }, h('span'));
    const fill = h('span', {
      class: 'rail-fill',
      'data-fill': id,
      'aria-hidden': 'true',
      onclick: (e) => {
        if (e.button || e.ctrlKey || e.metaKey || e.altKey || e.shiftKey) return;
        e.preventDefault();
        goPlace(id);
      },
    });
    placeEl.after(a, fill);
  }
}

function setPlaceResume(bar, id, spec) {
  const a = bar?.querySelector(`.rail-resume[data-resume="${id}"]`);
  if (!a) return;
  if (!spec || !spec.href || !spec.label) {
    a.hidden = true;
    a.removeAttribute('href');
    a.removeAttribute('title');
    if (a.firstElementChild) a.firstElementChild.textContent = '';
    return;
  }
  a.setAttribute('href', spec.href);
  a.setAttribute('title', spec.title || spec.label);
  if (a.firstElementChild) a.firstElementChild.textContent = spec.label;
  a.hidden = false;
}

/** Keeps quiet flush-right continuation names beside Reader, Studio, and Notes in the left bar.
    Every target comes from the exact same source that pressing the place opens. */
export function syncPlaceResumes({ verifyNotes = true, forceNotes = false } = {}) {
  const bar = document.getElementById('places');
  if (!bar || !isLeft()) return;
  ensurePlaceResumes(bar);
  syncMorningVisibility(bar);
  const r = state.route || {};

  // Reader: only names a book that has actually been opened (hidden while already reading that book)
  const rd = readerTarget(null, { openedOnly: true });
  const curBook = r.surface === 'reader' ? activeWorkForReader() : null;
  const showBook = rd && (!curBook || curBook.id !== rd.work.id);
  setPlaceResume(bar, 'reader', showBook ? {
    href: rd.href,
    label: rd.label,
    title: rd.title,
  } : null);

  // Studio: same source as places/studio.js (hidden while already editing that manuscript)
  const st = studioTarget();
  const ms = st?.ms || null;
  const writingThis = r.surface === 'studio'
    && !!document.querySelector('#main .writing-page:not(.blank-sheet)')
    && ms && activeManuscriptForStudio()?.id === ms.id;
  setPlaceResume(bar, 'studio', st && !writingThis ? {
    href: st.href,
    label: st.label,
    title: st.title,
  } : null);

  // Notes: same source as mind/folders.js openDefault() (lastOpenedNote verified on disk; hidden when none, missing, or already open)
  const lastPath = lastOpenedNote();
  const curNotePath = r.surface === 'human-memory' && String(r.arg || '').startsWith('n/')
    ? dec(String(r.arg).slice(2))
    : '';
  if (!lastPath || lastPath === curNotePath) {
    setPlaceResume(bar, 'human-memory', null);
    if (isRailOpen()) queueRailFace();
    return;
  }
  const verified = forceNotes ? null : peekLastNote();
  if (verified && verified.path === lastPath) {
    const label = verified.title || stem(verified.path);
    setPlaceResume(bar, 'human-memory', {
      href: toNote(verified.path),
      label,
      title: verified.folder ? `${label} — ${verified.folder}` : label,
    });
    if (isRailOpen()) queueRailFace();
    return;
  }
  setPlaceResume(bar, 'human-memory', null);
  if (isRailOpen()) queueRailFace();
  if (verifyNotes) verifyNotesResume(forceNotes);
}

const urlNav = () => {
  if (modeOverride !== null) return modeOverride;
  const q = new URLSearchParams(location.search).get('nav');
  modeOverride = q === 'left' || q === 'top' ? q : '';
  return modeOverride;
};

/** Current navigation placement: 'left' (default) or 'top'. */
export const navMode = () => {
  const ov = urlNav();
  if (ov) return ov;
  return store.get(KEY_MODE, 'left') === 'top' ? 'top' : 'left';
};

export const isLeft = () => navMode() === 'left';

const isStudioWriting = () => {
  if (state.route?.surface !== 'studio') return false;
  if (document.querySelector('#main .writing-page')) return true;
  const arg = String(state.route.arg || '');
  if (!arg) {
    const id = studioTarget()?.ms?.id || '';
    return Boolean(id && store.get('writtenDay.' + id, '') === new Date().toDateString());
  }
  return arg !== 'projects' && arg !== 'new' && !arg.startsWith('folder/') && !arg.endsWith('/home') && !arg.endsWith('/table') && !/^[^/]+\/letters(\/|$)/.test(arg);
};
const isReaderSurface = () => state.route?.surface === 'reader';

let cachedZoom = 1;
const refreshZoom = () => { cachedZoom = textZoom() || 1; };
const currentZoom = () => cachedZoom;

/** Whether the current surface/viewport can dock open beside #main when the person keeps it. */
function canDockKeep() {
  if (!isLeft()) return false;
  const body = document.body;
  if (body.classList.contains('in-pharos') || body.classList.contains('only-page') || body.classList.contains('graph-wide')) return false;
  const z = Math.max(1, currentZoom());
  if (isReaderSurface() || isStudioWriting()) return innerWidth >= 900 * z;
  return innerWidth > SMALL_W * z;
}

/** Whether the current surface/window should overlay rather than push #main.
    - Only-the-page and graph-wide overlay; narrow windows (< 900px reading/writing, <= 1199px elsewhere) overlay.
    - When the person keeps the bar open in Reader or Studio writing (>= 900px), it docks beside #main so the page makes room. */
export function isOverlayMode() {
  if (!isLeft()) return false;
  const html = document.documentElement, body = document.body;
  if (body.classList.contains('in-pharos') || body.classList.contains('only-page') || body.classList.contains('graph-wide')) return true;
  const z = Math.max(1, currentZoom());
  if (isReaderSurface()) {
    if (innerWidth < 900 * z) return true;
    if (readerRailOpen) return false;
    return html.classList.contains('book-pages');
  }
  if (isStudioWriting()) return innerWidth < 900 * z;
  if (innerWidth <= SMALL_W * z) return true;
  return false;
}

/** Whether the column folds itself automatically on this screen.
    In Reader and Studio while writing, nothing auto-folds a bar the person kept open (on dock-capable widths). */
export function isAutoFolded() {
  if (!isLeft()) return false;
  const html = document.documentElement, body = document.body;
  if (body.classList.contains('in-pharos')) return true;
  if (body.classList.contains('only-page')) return true;
  if (body.classList.contains('graph-wide')) return true;
  const z = Math.max(1, currentZoom());
  if (isReaderSurface()) {
    if (innerWidth < 900 * z) return true;
    if (readerRailOpen) return false;
    if (html.classList.contains('book-pages')) return true;
    if (html.classList.contains('reader-full')) return true;
    if (html.classList.contains('desktop-fullscreen')) return true;
    if (body.classList.contains('chrome-quiet')) return true;
    return false;
  }
  if (isStudioWriting()) {
    if (innerWidth < 900 * z) return true;
    if (studioRailOpen) return false;
    if (body.classList.contains('chrome-quiet')) return true;
    return false;
  }
  if (body.classList.contains('chrome-quiet')) return true;
  if (innerWidth <= SMALL_W * z) return true;
  return false;
}

export const isFolded = () => isLeft() && (
  isAutoFolded() ||
  (isStudioWriting() ? !studioRailOpen : isReaderSurface() ? !readerRailOpen : userFolded)
);

export const isRailOpen = () => isLeft() && (!isFolded() || peeking);

function updateFoldButton() {
  const foldBtn = document.getElementById('rail-fold');
  const edgeBtn = document.getElementById('rail-edge');
  const left = isLeft();
  if (foldBtn) {
    foldBtn.hidden = !left;
    const kept = left && (!isFolded() || (peeking && peekHold));
    const floating = left && isFolded() && peeking && !peekHold;
    const label = kept ? 'Hide navigation' : (floating ? 'Keep navigation open' : 'Show navigation');
    const info = keyed('Ctrl \\', label);
    foldBtn.title = info.title;
    foldBtn.setAttribute('aria-label', label);
    foldBtn.setAttribute('aria-keyshortcuts', info['aria-keyshortcuts']);
    foldBtn.setAttribute('aria-expanded', String(!isFolded() || peeking));
    foldBtn.setAttribute('aria-pressed', String(kept));
    foldBtn.dataset.railAction = kept ? 'hide' : (floating ? 'keep' : 'open');
    const pathEl = foldBtn.querySelector('svg path');
    if (pathEl) pathEl.setAttribute('d', kept ? ICON_HIDE : (floating ? ICON_KEEP : ICON_OPEN));
  }
  if (edgeBtn) {
    edgeBtn.hidden = !left || !isFolded();
    edgeBtn.tabIndex = -1; // a strip for the pointer: the keyboard has the button at the top, once
    const info = keyed('Ctrl \\', 'Show navigation');
    edgeBtn.title = info.title;
    edgeBtn.setAttribute('aria-label', 'Show navigation');
    edgeBtn.setAttribute('aria-keyshortcuts', info['aria-keyshortcuts']);
  }
}

let openedFrom = null; // where the focus was when the bar was opened over the page
let lastLayoutSig = '';
let lastRouteHash = '';
let lastRouteSurface = '';
let lastRouteAt = 0;
let stampHome = null;
let cornerHome = null;
let lastWaitingCount = 0;
let pendingRailFocus = '';
let deferredRailDraw = false;
let drawingRail = false;
let edgeGuardTimer = 0;
let savedRailW = 0;
let faceFrame = 0;
let lastFaceSig = '';
let lastFaceTheme = '';
const fadedFootEls = new Set();
let footFadeFrame = 0;
let wasRailFloating = false;

function clearFootFade() {
  if (footFadeFrame) { cancelAnimationFrame(footFadeFrame); footFadeFrame = 0; }
  if (!fadedFootEls.size) return;
  for (const el of fadedFootEls) el.classList.remove('rail-foot-cut');
  fadedFootEls.clear();
}

function isRailFloating() {
  return isLeft() && (peeking || (isOverlayMode() && !isFolded()));
}

function syncFootOcclusion() {
  if (!isRailFloating()) {
    wasRailFloating = false;
    clearFootFade();
    return;
  }
  const head = document.getElementById('head');
  const barRight = head ? Math.ceil(head.getBoundingClientRect().width) : 0;
  if (barRight <= 0) {
    clearFootFade();
    return;
  }
  const nextCut = new Set();
  const candidates = document.querySelectorAll(
    '#main .read-foot > .acts > :not(.ocr-foot), ' +
    '#main .read-foot > .acts > .ocr-foot > *, ' +
    '#main .read-foot > .middle > .read-place, ' +
    '#main .read-foot > .middle > .read-status, ' +
    '#main .page.graph .gfoot, ' +
    '#main .fd-foot > *'
  );
  for (const el of candidates) {
    if (el.hidden || el.matches(':focus-within')) continue;
    const r = el.getBoundingClientRect();
    if (r.width > 0 && r.height > 0 && r.left < barRight) nextCut.add(el);
  }
  for (const el of fadedFootEls) {
    if (!nextCut.has(el)) el.classList.remove('rail-foot-cut');
  }
  for (const el of nextCut) {
    if (!fadedFootEls.has(el)) el.classList.add('rail-foot-cut');
  }
  fadedFootEls.clear();
  for (const el of nextCut) fadedFootEls.add(el);
  if (!wasRailFloating) {
    wasRailFloating = true;
    if (footFadeFrame) cancelAnimationFrame(footFadeFrame);
    footFadeFrame = requestAnimationFrame(() => {
      footFadeFrame = 0;
      if (isRailFloating()) syncFootOcclusion();
    });
  }
}

function clearRailFace(head = document.getElementById('head')) {
  if (faceFrame) { cancelAnimationFrame(faceFrame); faceFrame = 0; }
  lastFaceSig = '';
  lastFaceTheme = '';
  delete document.documentElement.dataset.railFace;
  document.getElementById('rail-face')?.replaceChildren();
  if (!head) return;
  for (const prop of ['--rail-active-y', '--rail-active-top', '--rail-active-h', '--rail-active-end', '--rail-places-y', '--rail-tools-y']) {
    head.style.removeProperty(prop);
  }
}

function warmRailFace() {
  if (!isLeft()) return;
  const theme = currentTheme();
  if (theme?.slots?.bar) {
    document.documentElement.dataset.railFace = 'true';
    coming('bar')?.catch?.(() => {});
  } else {
    delete document.documentElement.dataset.railFace;
  }
}

function drawRailFace() {
  if (!isLeft() || !isRailOpen()) return;
  const head = document.getElementById('head');
  if (!head) return;
  const hr = head.getBoundingClientRect();
  const w = Math.round(hr.width), h = Math.round(hr.height);
  if (w <= 0 || h <= 0) return;
  const html = document.documentElement;
  const theme = currentTheme();
  const themeId = state.theme || html.dataset.theme || '';
  const light = state.light || html.dataset.light || 'day';
  const u = parseFloat(getComputedStyle(html).getPropertyValue('--u')) || 1;
  const placesEl = document.getElementById('places');
  const hereEl = document.getElementById('rail-here');
  const toolsEl = document.getElementById('tools');
  const activeEl = placesEl?.querySelector('.place.here, .rail-morning.here') || null;
  const pr = placesEl?.getBoundingClientRect();
  const rr = hereEl?.getBoundingClientRect();
  const tr = toolsEl?.getBoundingClientRect();
  let active = null;
  const resumeLeftOf = (placeEl) => {
    const nxt = placeEl?.nextElementSibling;
    if (!nxt || !nxt.classList?.contains('rail-resume') || nxt.hidden) return null;
    const label = nxt.firstElementChild || nxt;
    if (!label.textContent?.trim()) return null;
    const nr = label.getBoundingClientRect();
    if (nr.width <= 0 || nr.height <= 0) return null;
    const rg = document.createRange();
    rg.selectNodeContents(label);
    const tr = rg.getBoundingClientRect();
    const x = tr.width > 0 ? Math.max(nr.left, tr.left) : nr.left;
    return Math.round(x - hr.left);
  };
  if (activeEl) {
    const ar = activeEl.getBoundingClientRect();
    if (ar.height > 0) {
      const rg = document.createRange();
      rg.selectNodeContents(activeEl);
      const tx = rg.getBoundingClientRect();
      const top = Math.round(ar.top - hr.top);
      const bottom = Math.round(ar.bottom - hr.top);
      active = {
        top,
        bottom,
        mid: Math.round((top + bottom) / 2),
        height: Math.round(ar.height),
        textLeft: tx.width > 0 ? Math.round(tx.left - hr.left) : Math.round(ar.left - hr.left + 20),
        textRight: tx.width > 0 ? Math.round(tx.right - hr.left) : Math.round(ar.left - hr.left + 90),
        resumeLeft: resumeLeftOf(activeEl),
        text: activeEl.textContent?.trim() || '',
      };
    }
  }
  const resumesSig = placesEl
    ? [...placesEl.querySelectorAll('.place')].map((p) => resumeLeftOf(p) ?? '').join(',')
    : '';
  const places = { top: pr ? Math.round(pr.top - hr.top) : 56, bottom: pr ? Math.round(pr.bottom - hr.top) : 230 };
  const here = { top: rr ? Math.round(rr.top - hr.top) : places.bottom, bottom: rr ? Math.round(rr.bottom - hr.top) : h - 56 };
  const tools = { top: tr ? Math.round(tr.top - hr.top) : h - 56 };

  if (active) {
    head.style.setProperty('--rail-active-y', active.mid + 'px');
    head.style.setProperty('--rail-active-top', active.top + 'px');
    head.style.setProperty('--rail-active-h', active.height + 'px');
    head.style.setProperty('--rail-active-end', active.textRight + 'px');
  } else {
    head.style.removeProperty('--rail-active-y');
    head.style.removeProperty('--rail-active-top');
    head.style.removeProperty('--rail-active-h');
    head.style.removeProperty('--rail-active-end');
  }
  head.style.setProperty('--rail-places-y', places.bottom + 'px');
  head.style.setProperty('--rail-tools-y', tools.top + 'px');

  const reducedMotion = matchMedia('(prefers-reduced-motion: reduce)').matches;
  const surface = state.route?.surface || '';
  const sig = `${themeId}|${light}|${surface}|${w}|${h}|${u.toFixed(2)}|${active ? `${active.top}:${active.bottom}:${active.textLeft}:${active.textRight}:${active.resumeLeft ?? ''}` : ''}|${resumesSig}|${places.bottom}|${tools.top}|${reducedMotion ? 1 : 0}`;
  if (sig === lastFaceSig) return;

  let face = document.getElementById('rail-face');
  if (!face) {
    face = document.createElement('div');
    face.id = 'rail-face';
    face.setAttribute('aria-hidden', 'true');
    head.prepend(face);
  }
  if (!theme?.slots?.bar) {
    delete html.dataset.railFace;
    if (face.childNodes.length) face.replaceChildren();
    lastFaceTheme = themeId;
    lastFaceSig = sig;
    return;
  }
  html.dataset.railFace = 'true';
  const wait = coming('bar');
  if (wait) {
    if (lastFaceTheme !== themeId && face.childNodes.length) face.replaceChildren();
    wait.then(() => { if (isLeft() && isRailOpen() && state.theme === themeId) drawRailFace(); }, () => {});
    return;
  }
  const sameTheme = lastFaceTheme === themeId;
  if (!sameTheme && face.childNodes.length) face.replaceChildren();
  slot('bar', face, { w, h, u, light, night: light === 'night', surface, reducedMotion, active, places, here, tools, sameTheme });
  lastFaceTheme = themeId;
  lastFaceSig = sig;
}

function queueRailFace() {
  if (faceFrame || !isLeft() || !isRailOpen()) return;
  faceFrame = requestAnimationFrame(() => {
    faceFrame = 0;
    drawRailFace();
  });
}

function isRailInteractionBusy(host = document.getElementById('rail-here')) {
  if (!host) return false;
  if (menuOpen() && document.querySelector('#head [aria-expanded="true"]')) return true;
  if (host.querySelector('.nt-col.is-dragging-tree')) return true;
  const active = document.activeElement;
  if (active && host.contains(active) && active.matches('input, textarea, [contenteditable]')) return true;
  return false;
}

function focusKeyOf(el) {
  if (!el || el.nodeType !== 1) return null;
  if (el.dataset?.libShow) return { attr: 'data-lib-show', val: el.dataset.libShow };
  if (el.dataset?.libSort) return { attr: 'data-lib-sort', val: el.dataset.libSort };
  if (el.dataset?.key) return { attr: 'data-key', val: el.dataset.key };
  if (el.dataset?.ch) return { attr: 'data-ch', val: el.dataset.ch };
  if (el.dataset?.text) return { attr: 'data-text', val: el.dataset.text };
  if (el.classList?.contains('lib-from')) return { cls: 'lib-from' };
  const href = el.getAttribute?.('href');
  if (href) return { attr: 'href', val: href };
  const aria = el.getAttribute?.('aria-label');
  if (aria) return { attr: 'aria-label', val: aria };
  const txt = el.textContent?.trim();
  if (txt) return { tag: el.tagName, txt };
  return null;
}

function findByFocusKey(host, key) {
  if (!host || !key) return null;
  if (key.cls) return host.querySelector('.' + key.cls);
  if (key.attr) return host.querySelector(`[${key.attr}="${CSS.escape(key.val)}"]`);
  if (key.tag) return [...host.querySelectorAll(key.tag)].find(el => el.textContent?.trim() === key.txt) || null;
  return null;
}

/** Replaces #rail-here's children without disturbing open menus, live inputs, reused nodes, or keyboard focus. */
function redrawRail(host, nodes, { force = false, after = null } = {}) {
  if (!host) return false;
  if (!force && isRailInteractionBusy(host)) {
    deferredRailDraw = true;
    return false;
  }
  const active = host.contains(document.activeElement) ? document.activeElement : null;
  const prevKey = active ? focusKeyOf(active) : null;
  const list = nodes.filter(Boolean);
  const keepSame = list.length === host.childNodes.length && list.every((n, i) => n === host.childNodes[i]);
  if (!keepSame) {
    if (list.length === 2 && host.childElementCount === 2 && host.lastElementChild === list[1]) {
      host.firstElementChild.replaceWith(list[0]);
    } else if (list.length === 2 && host.childElementCount === 2 && host.firstElementChild === list[0]) {
      host.lastElementChild.replaceWith(list[1]);
    } else {
      host.replaceChildren(...list);
    }
  }
  after?.();
  if (pendingRailFocus) {
    const sel = pendingRailFocus;
    pendingRailFocus = '';
    const target = host.querySelector(sel);
    if (target) target.focus({ preventScroll: true });
  } else if (active) {
    if (active.isConnected && host.contains(active)) {
      if (document.activeElement !== active) active.focus({ preventScroll: true });
    } else if (prevKey) {
      const match = findByFocusKey(host, prevKey);
      if (match) match.focus({ preventScroll: true });
    }
  }
  return true;
}

function minHeadWidth() {
  return RAIL_MIN_W;
}

function syncPeekWidth() {
  const html = document.documentElement;
  if (!isLeft() || !peeking || !html.classList.contains('book-pages')) {
    html.style.removeProperty('--rail-peek-w');
    if (savedRailW >= RAIL_MIN_W && savedRailW < 252) html.dataset.railNarrow = 'true';
    else delete html.dataset.railNarrow;
    return;
  }
  const col = document.querySelector('.book.turned .column');
  const colLeft = col ? col.getBoundingClientRect().left : 0;
  const fit = colLeft > 0 ? Math.floor(colLeft - 12) : 0;
  const lo = RAIL_MIN_W;
  const cs = getComputedStyle(html);
  const rootFs = parseFloat(cs.fontSize) || 16;
  const axScale = parseFloat(cs.getPropertyValue('--ax-scale')) || 1;
  const u = (rootFs / 16) * axScale;
  const maxVw = Math.round(innerWidth * 0.42);
  const defaultW = Math.min(
    maxVw,
    innerWidth >= 1600
      ? Math.max(320, Math.round(286 * u), Math.round(20 * rootFs))
      : innerWidth <= 1366
        ? Math.max(Math.round(256 * u), Math.round(16 * rootFs))
        : Math.max(Math.round(272 * u), Math.round(17 * rootFs)),
  );
  const baseW = savedRailW >= lo ? savedRailW : defaultW;
  const target = fit > 0 ? Math.min(baseW, Math.max(lo, fit)) : lo;
  if (target < baseW) html.style.setProperty('--rail-peek-w', target + 'px');
  else html.style.removeProperty('--rail-peek-w');
  if (target < Math.round(252 * Math.max(1, u))) html.dataset.railNarrow = 'true';
  else delete html.dataset.railNarrow;
}

function syncCornerPlacement(inCorner) {
  const corner = document.getElementById('rail-corner');
  const fold = document.getElementById('rail-fold');
  const ways = document.getElementById('ways');
  if (!corner || !fold || !ways) return;
  if (!cornerHome) {
    cornerHome = {
      waysParent: ways.parentNode,
      waysNext: ways.nextSibling,
      foldParent: fold.parentNode,
      foldNext: fold.nextSibling,
    };
  }
  const active = corner.contains(document.activeElement) || ways.contains(document.activeElement) || document.activeElement === fold
    ? document.activeElement
    : null;
  if (inCorner) {
    corner.hidden = false;
    if (fold.parentNode !== corner || ways.parentNode !== corner || corner.firstElementChild !== fold) {
      corner.append(fold, ways);
    }
  } else {
    corner.hidden = true;
    if (cornerHome.waysParent?.isConnected && ways.parentNode !== cornerHome.waysParent) {
      if (cornerHome.waysNext && cornerHome.waysNext.parentNode === cornerHome.waysParent) {
        cornerHome.waysParent.insertBefore(ways, cornerHome.waysNext);
      } else {
        cornerHome.waysParent.append(ways);
      }
    }
    if (cornerHome.foldParent?.isConnected && fold.parentNode !== cornerHome.foldParent) {
      if (cornerHome.foldNext && cornerHome.foldNext.parentNode === cornerHome.foldParent) {
        cornerHome.foldParent.insertBefore(fold, cornerHome.foldNext);
      } else {
        cornerHome.foldParent.append(fold);
      }
    }
  }
  if (active && active.isConnected && document.activeElement !== active) {
    active.focus({ preventScroll: true });
  }
}

function syncStampPlacement(floating) {
  const stamp = document.getElementById('stamp');
  if (!stamp) return;
  if (!stampHome && stamp.parentNode) stampHome = { parent: stamp.parentNode, next: stamp.nextSibling };
  const wantFloat = Boolean(floating);
  const isFloat = stamp.parentNode === document.body;
  if (wantFloat === isFloat) return;
  const active = stamp.contains(document.activeElement) ? document.activeElement : null;
  if (wantFloat) {
    stamp.classList.add('stamp-floating');
    document.body.append(stamp);
  } else if (stampHome?.parent?.isConnected) {
    stamp.classList.remove('stamp-floating');
    if (stampHome.next && stampHome.next.parentNode === stampHome.parent) {
      stampHome.parent.insertBefore(stamp, stampHome.next);
    } else {
      stampHome.parent.append(stamp);
    }
  }
  if (active && stamp.contains(active)) active.focus({ preventScroll: true });
}

function syncLibraryLeadButtons(hideButtons) {
  const lib = document.querySelector('#main .page.library:not([data-empty])');
  if (!lib || !lib.querySelector(':scope > .lib-lead > .lib-find')) return;
  for (const btn of lib.querySelectorAll(':scope > .lib-lead > h1 button')) {
    if (hideButtons) {
      btn.tabIndex = -1;
      btn.dataset.railSkip = '1';
    } else if (btn.dataset.railSkip) {
      btn.removeAttribute('tabindex');
      delete btn.dataset.railSkip;
    }
  }
}

/** Syncs root attributes for left-bar mode, overlay, folded, and peek states. */
export function syncRailState() {
  const html = document.documentElement;
  const head = document.getElementById('head');
  const left = isLeft();
  const curHash = state.route?.hash || '';
  const curSurface = state.route?.surface || '';
  const routeChanged = curHash !== lastRouteHash;
  const surfaceChanged = curSurface !== lastRouteSurface;
  if (routeChanged) lastRouteAt = Date.now();
  const nearRoute = routeChanged || (Date.now() - lastRouteAt < 400);
  const wasFolded = html.dataset.railFolded === 'true';
  const wasOpen = html.dataset.nav === 'left' && (!wasFolded || html.dataset.railPeek === 'true');
  if (!left) {
    delete html.dataset.nav;
    delete html.dataset.rail;
    delete html.dataset.railFolded;
    delete html.dataset.railPeek;
    delete html.dataset.railNarrow;
    html.style.removeProperty('--rail-peek-w');
    peeking = false;
    waitLeaveEdge = false;
    wasRailFloating = false;
    clearFootFade();
    if (head) head.inert = finderOpen;
    clearRailFace(head);
    syncCornerPlacement(false);
    syncStampPlacement(false);
    syncLibraryLeadButtons(false);
    releaseLibraryAdd();
    releaseGraphFoot();
    const here = document.getElementById('rail-here');
    if (here) here.hidden = true;
    updateFoldButton();
    lastRouteHash = curHash;
    lastRouteSurface = curSurface;
    if (lastLayoutSig !== 'top') {
      lastLayoutSig = 'top';
      emit('rail:layout', { left: false, docked: false });
    }
    return;
  }
  html.dataset.nav = 'left';
  refreshZoom();
  const writing = isStudioWriting();
  const reading = isReaderSurface();
  const over = isOverlayMode();
  const auto = isAutoFolded();
  const folded = auto || (writing ? !studioRailOpen : reading ? !readerRailOpen : userFolded);
  // Release Graph's adopted .gfoot back to .graph-stage before checking #head focus so folding never steals focus or falsely pins peek.
  if (state.route?.surface === 'graph' && folded && adoptedGraphFoot) {
    releaseGraphFoot();
    deferredRailDraw = true;
  }
  // On changing to a different folded surface (e.g. Library/Graph -> Reader), move focus to #main first so inert never drops focus to BODY.
  // Within the same surface (slow Studio mount, chapter hash normalization, resize), keep #head out and usable until focus leaves.
  const activeEl = document.activeElement;
  let headFocused = Boolean(head && head.contains(activeEl));
  if (!folded) {
    peeking = false;
    peekHold = false;
    waitLeaveEdge = false;
    afterPlacePending = false;
    clearTimeout(leaveTimer);
    leaveTimer = 0;
  } else if (!peeking && headFocused) {
    if (surfaceChanged && lastRouteSurface) {
      document.getElementById('main')?.focus({ preventScroll: true });
      headFocused = Boolean(head && head.contains(document.activeElement));
    } else {
      peeking = true;
    }
  }
  if (folded && !peeking && wasOpen && onWaysNav) {
    peeking = true;
    onWaysNav = false;
  } else if (curHash !== lastRouteHash) {
    onWaysNav = false;
  }
  const instantJump = Boolean(((!lastRouteHash && folded) || (nearRoute && wasFolded && !folded)) && head);
  if (instantJump) html.classList.add('rail-instant');
  html.dataset.rail = over ? 'over' : 'dock';
  if (folded) html.dataset.railFolded = 'true'; else delete html.dataset.railFolded;
  if (peeking) html.dataset.railPeek = 'true'; else delete html.dataset.railPeek;
  syncPeekWidth();
  syncFootOcclusion();
  if (instantJump) {
    void head.offsetWidth;
    requestAnimationFrame(() => html.classList.remove('rail-instant'));
  }
  const hiddenBar = Boolean(folded && !peeking && !headFocused);
  syncCornerPlacement(true);
  const corner = document.getElementById('rail-corner');
  if (corner) corner.inert = finderOpen;
  syncStampPlacement(hiddenBar);
  if (head) head.inert = finderOpen || hiddenBar;
  const here = document.getElementById('rail-here');
  if (here) here.hidden = false;
  updateFoldButton();
  const docked = !over && !folded;
  const handOver = !folded;
  if (state.route?.surface === 'human-memory') {
    if (!handOver) {
      releaseNotesCol();
      if (peeking && here && !here.querySelector('.rh-scroll')) drawNotesPeekRail(here);
    } else if (!adoptedNotes) {
      const existing = document.querySelector('#main .nts > .nt-col');
      if (existing) adoptNotesCol(existing);
    }
  }
  if (writing) {
    if (!handOver) {
      if (adoptedStudioDrawer) {
        releaseStudioDrawer();
        deferredRailDraw = true;
      }
    } else if (!adoptedStudioDrawer && here && state.place?.drawer && typeof state.place.drawer.placeIn === 'function') {
      drawStudioRail(here, ++contextSeq);
    }
  }
  if (state.route?.surface === 'library') {
    syncLibraryLeadButtons(handOver);
    if (!handOver) {
      if (adoptedLibAdd) {
        releaseLibraryAdd();
        deferredRailDraw = true;
      } else if (peeking && here && !here.querySelector('.rh-foot button')) {
        deferredRailDraw = true;
      }
    } else if (!adoptedLibAdd && here) {
      const foot = here.querySelector('.rh-foot');
      if (foot) adoptLibraryAdd(foot);
    }
  }
  if (state.route?.surface === 'graph') {
    if (!handOver) {
      graphFootRetryKey = '';
      if (adoptedGraphFoot) {
        releaseGraphFoot();
        deferredRailDraw = true;
      }
    } else if (!adoptedGraphFoot && here) {
      const slot = here.querySelector('.rh-graph-foot');
      const foot = adoptableGraphFoot();
      if (slot && foot) {
        adoptGraphFoot(slot);
      } else if (foot && docked) {
        const key = `${curHash}|${docked}`;
        if (graphFootRetryKey !== key) {
          graphFootRetryKey = key;
          deferredRailDraw = true;
        }
      }
    }
  } else {
    graphFootRetryKey = '';
  }
  syncFootOcclusion();
  lastRouteHash = curHash;
  lastRouteSurface = curSurface;
  const sig = `left|${over}|${folded}|${peeking}|${docked}`;
  if (sig !== lastLayoutSig) {
    const prevDocked = lastLayoutSig.endsWith('|true');
    lastLayoutSig = sig;
    if (docked !== prevDocked) emit('rail:layout', { left: true, docked });
  }
  const nowOpen = !folded || peeking;
  if (nowOpen && deferredRailDraw && !drawingRail && !isRailInteractionBusy()) {
    deferredRailDraw = false;
    drawRailContext();
  } else if (nowOpen && !wasOpen) {
    revealActiveInRail();
    requestAnimationFrame(() => revealActiveInRail());
  }
  if (nowOpen) {
    if (!wasOpen && !document.documentElement.hasAttribute('data-first')) drawRailFace();
    queueRailFace();
  }
}

export function setNavMode(next) {
  const val = next === 'left' ? 'left' : 'top';
  modeOverride = '';
  store.set(KEY_MODE, val);
  if (val === 'top') {
    releaseNotesCol();
    releaseStudioDrawer();
    releaseLibraryAdd();
    releaseGraphFoot();
  }
  // Stay folded on narrow/auto-folded windows until the person asks for the bar.
  peeking = false;
  syncRailState();
  emit('nav:changed', { mode: val });
  drawRailContext();
  if (state.route?.surface !== 'settings') redraw({ keepScroll: true });
  requestAnimationFrame(() => dispatchEvent(new Event('resize')));
}

function barUseRemainingMs({ ignoreLinkFocus = false } = {}) {
  const head = document.getElementById('head');
  if (!head) return 0;
  if (railPointerDown || railDragging) return Infinity;
  if (head.querySelector('.nt-col.is-dragging-tree')) return Infinity;
  if (menuOpen()) return Infinity;
  if (document.querySelector('.rh-notes-leaf:not([hidden])')) return 240;
  const active = document.activeElement;
  const corner = document.getElementById('rail-corner');
  if (active && (head.contains(active) || (peeking && corner?.contains(active)))) {
    if (active.matches?.('input, textarea, select, [contenteditable]')) return Infinity;
    if (!ignoreLinkFocus && active.matches?.(':focus-visible')) return Infinity;
  }
  const now = Date.now();
  const busyLeft = Math.max(0, railBusyUntil - now);
  const scrollLeft = Math.max(0, 900 - (now - lastRailScrollAt));
  return Math.max(busyLeft, scrollLeft);
}

function isBarInUse(opts) {
  return barUseRemainingMs(opts) > 0;
}

function pointInTriangle(p, a, b, c) {
  const s1 = (p.x - b.x) * (a.y - b.y) - (a.x - b.x) * (p.y - b.y);
  const s2 = (p.x - c.x) * (b.y - c.y) - (b.x - c.x) * (p.y - c.y);
  const s3 = (p.x - a.x) * (c.y - a.y) - (c.x - a.x) * (p.y - a.y);
  const hasNeg = s1 < 0 || s2 < 0 || s3 < 0;
  const hasPos = s1 > 0 || s2 > 0 || s3 > 0;
  return !(hasNeg && hasPos);
}

function isHeadingTowardBar(pNow, headRect) {
  if (!headRect || headRect.height <= 0) return false;
  if (pNow.x > headRect.right + TRIANGLE_REACH_PX) return false;
  const now = pNow.t || performance.now();
  let anchor = null;
  for (let i = pointerTrail.length - 1; i >= 0; i--) {
    const pt = pointerTrail[i];
    if (now - pt.t > 280) break;
    if (pt.x > pNow.x + 1.5) anchor = pt;
  }
  if (!anchor) return false;
  const topCorner = { x: headRect.right, y: Math.max(0, headRect.top - 24) };
  const botCorner = { x: headRect.right, y: Math.min(innerHeight, headRect.bottom + 24) };
  return pointInTriangle(pNow, anchor, topCorner, botCorner);
}

function scheduleLeave(delayMs, { fromPlace = false } = {}) {
  clearTimeout(leaveTimer);
  leaveTimer = setTimeout(() => {
    leaveTimer = 0;
    if (!peeking || peekHold) return;
    const rem = barUseRemainingMs({ ignoreLinkFocus: fromPlace || afterPlacePending });
    if (rem > 0) {
      if (Number.isFinite(rem)) scheduleLeave(Math.max(50, rem + 20), { fromPlace });
      else leaveDeferred = true;
      return;
    }
    leaveDeferred = false;
    afterPlacePending = false;
    setPeek(false);
  }, delayMs);
}

function leaveAfterPlace() {
  if (!peeking) return;
  peekHold = false;
  onWays = false;
  afterPlacePending = true;
  restAfterPlace = lastMouseX >= 0 ? { x: lastMouseX, y: lastMouseY } : null;
  scheduleLeave(PLACE_LEAVE_GRACE_MS, { fromPlace: true });
}

function inHandleBand(y) {
  return Math.abs(y - innerHeight / 2) <= Math.round(52 * textZoom());
}

function handleBandW() {
  const maxStrip = Math.round(36 * textZoom());
  const col = document.querySelector('.book.turned .column');
  if (!col) return Math.min(maxStrip, 28);
  const colLeft = col.getBoundingClientRect().left;
  return Math.max(24, Math.min(maxStrip, Math.floor(colLeft * 0.4)));
}

function leftStripW(y = innerHeight / 2) {
  if (!document.documentElement.classList.contains('book-pages')) {
    const edgeBtn = document.getElementById('rail-edge');
    if (isStudioWriting()) return Math.max(EDGE_PX, Math.ceil(edgeBtn?.getBoundingClientRect().width || 16), 16);
    return EDGE_PX;
  }
  return inHandleBand(y) ? handleBandW() : EDGE_PX;
}

function inLeftEdgeStrip(x, y) {
  const html = document.documentElement;
  if (!html.classList.contains('desktop-mac')) return x <= leftStripW(y);
  const fs = html.classList.contains('desktop-fullscreen');
  if (y < (fs ? MAC_FS_MENU_TOP_PX : MAC_LIGHTS_TOP_PX)) return false;
  if (y > innerHeight - MAC_DOCK_BOT_PX) return false;
  if (!fs) {
    if (x <= MAC_RESIZE_EDGE_PX) return false;
    return x <= Math.max(MAC_EDGE_OUTER_PX, leftStripW(y));
  }
  return x <= leftStripW(y);
}

function isOnFoldBtn(x, y) {
  const corner = document.getElementById('rail-corner');
  const foldBtn = document.getElementById('rail-fold');
  if (!corner || corner.hidden || !foldBtn || foldBtn.hidden) return false;
  const cs = getComputedStyle(corner);
  if (cs.display === 'none' || cs.visibility === 'hidden' || parseFloat(cs.opacity) <= 0.05) return false;
  const r = foldBtn.getBoundingClientRect();
  return r.width > 0 && x >= r.left - 4 && x <= r.right + 4 && y >= r.top - 4 && y <= r.bottom + 4;
}

function isOnEdgeCue(x, y) {
  return inLeftEdgeStrip(x, y) || isOnFoldBtn(x, y);
}

function inEdgeExitZone(x, y) {
  if (isOnEdgeCue(x, y)) return true;
  const z = currentZoom();
  const pad = Math.round(18 * z);
  const macMin = document.documentElement.classList.contains('desktop-mac') ? MAC_EDGE_OUTER_PX : 0;
  let edgeXMax = Math.max(leftStripW(y), macMin);
  const corner = document.getElementById('rail-corner');
  const foldBtn = document.getElementById('rail-fold');
  if (corner && !corner.hidden && foldBtn && !foldBtn.hidden) {
    const r = foldBtn.getBoundingClientRect();
    if (r.width > 0) {
      if (x >= r.left - pad && x <= r.right + pad && y >= r.top - pad && y <= r.bottom + pad) return true;
      if (r.right <= Math.round(64 * z)) edgeXMax = Math.max(edgeXMax, r.right);
    }
  }
  return x <= edgeXMax + pad;
}

function cancelEdgeWait() {
  clearTimeout(enterTimer);
  enterTimer = 0;
  edgeX = -1;
  edgeY = -1;
}

function markClosedByHand() {
  cancelEdgeWait();
  railClosingUntil = 0;
  const corner = document.getElementById('rail-corner');
  const edge = document.getElementById('rail-edge');
  waitLeaveEdge = lastMouseX >= 0
    ? inEdgeExitZone(lastMouseX, lastMouseY)
    : Boolean(corner?.matches(':hover') || edge?.matches(':hover'));
  restAfterPlace = lastMouseX >= 0 ? { x: lastMouseX, y: lastMouseY } : null;
}

function setPeek(on, { hold = false, fromEdge = false, immediate = false, fromTurn = false, keepCorner = false } = {}) {
  if (!isLeft() || !isFolded()) on = false;
  clearTimeout(enterTimer);
  enterTimer = 0;
  clearTimeout(leaveTimer);
  leaveTimer = 0;
  clearTimeout(unlockTimer);
  unlockTimer = 0;
  leaveDeferred = false;
  clearTimeout(edgeGuardTimer);
  edgeGuardTimer = 0;
  cancelAnimationFrame(railWakeRaf);
  railWakeRaf = 0;
  peekHold = Boolean(on && (hold || peekHold));
  if (!on) {
    onWays = false;
    onWaysNav = false;
    edgeGuard = false;
    peekOrigin = null;
    openedFrom = null;
    swallowHeadClick = false;
    afterPlacePending = false;
  } else {
    waitLeaveEdge = false;
    railClosingUntil = 0;
    afterPlacePending = false;
    if (hold) {
      edgeGuard = false;
      peekOrigin = null;
    } else if (fromEdge) {
      edgeGuard = true;
      peekOrigin = lastMouseX >= 0 ? { x: lastMouseX, y: lastMouseY } : null;
      edgeGuardTimer = setTimeout(() => { edgeGuardTimer = 0; edgeGuard = false; }, 220);
    }
  }
  if (peeking === on) return;
  if (!on && peeking && !immediate && !fromTurn && !matchMedia('(prefers-reduced-motion: reduce)').matches) {
    railClosingUntil = Date.now() + HIDE_SLIDE_MS;
  } else if (!on) {
    railClosingUntil = 0;
  }
  peeking = on;
  if (!peeking && isFolded()) {
    const head = document.getElementById('head');
    const corner = document.getElementById('rail-corner');
    if (head?.contains(document.activeElement) || (!keepCorner && corner?.contains(document.activeElement))) {
      document.getElementById('main')?.focus({ preventScroll: true });
    }
  }
  warmRailFace();
  syncRailState();
}

function keepRailOpen({ focus = false } = {}) {
  clearTimeout(enterTimer);
  enterTimer = 0;
  clearTimeout(leaveTimer);
  leaveTimer = 0;
  clearTimeout(unlockTimer);
  unlockTimer = 0;
  leaveDeferred = false;
  cancelAnimationFrame(railWakeRaf);
  railWakeRaf = 0;
  edgeGuard = false;
  peekOrigin = null;
  waitLeaveEdge = false;
  afterPlacePending = false;
  railClosingUntil = 0;
  if (!canDockKeep()) {
    setPeek(true, { hold: true });
    if (focus) document.getElementById('places')?.querySelector('a')?.focus({ preventScroll: true });
    announce('Navigation shown');
    return;
  }
  if (isStudioWriting()) {
    studioRailOpen = true;
    store.set(KEY_PIN_WRITING, true, { immediate: true });
  } else if (isReaderSurface()) {
    readerRailOpen = true;
    store.set(KEY_PIN_READER, true, { immediate: true });
  } else {
    userFolded = false;
    store.set(KEY_FOLDED, false, { immediate: true });
  }
  peeking = false;
  peekHold = false;
  syncRailState();
  if (focus) document.getElementById('places')?.querySelector('a')?.focus({ preventScroll: true });
  announce('Navigation shown');
  requestAnimationFrame(() => dispatchEvent(new Event('resize')));
}

export function peekRail(on, opts) {
  if (!isLeft()) return;
  if (!on) {
    if (!peeking || peekHold || isBarInUse() || enterTimer) return;
    const head = document.getElementById('head');
    const corner = document.getElementById('rail-corner');
    const r = head?.getBoundingClientRect();
    const pointerOnBar = Boolean(
      head?.matches(':hover') || corner?.matches(':hover')
      || (lastMouseX >= 0 && r && r.right > 2 && lastMouseX <= r.right + BORDER_BUFFER_PX && lastMouseY >= r.top && lastMouseY <= r.bottom)
    );
    if (pointerOnBar) return;
  }
  setPeek(on, opts);
}

/** Hide the floating left bar immediately when an action inside it opens a panel or leaf on the page. */
export function dismissRailPeek() {
  if (!isLeft() || !peeking) return;
  setPeek(false, { immediate: true });
}

/** Keeps the left bar folded away when Original PDF opens beside the words unless the person kept it open. */
export function foldReaderForOriginal() {
  if (!isLeft()) return;
  if (readerRailOpen) return;
  const head = document.getElementById('head');
  if (!head?.contains(document.activeElement)) setPeek(false, { immediate: true });
  warmRailFace();
  syncRailState();
}

export const justDismissedPeek = (e) => Boolean(e && e === railDismissedEvent);

/** Toggles the left navigation column open or folded, remembering the choice per place. */
export function toggleFold(force) {
  if (!isLeft()) return;
  onWays = false;
  onWaysNav = false;
  clearTimeout(leaveTimer);
  leaveTimer = 0;
  afterPlacePending = false;
  const head = document.getElementById('head');
  const inGraphFoot = () => Boolean(
    adoptedGraphFoot?.foot?.contains(document.activeElement)
    || document.activeElement?.closest?.('.page.graph .gfoot'),
  );
  const leaveHeadFocus = () => {
    if (inGraphFoot()) return;
    if (head?.contains(document.activeElement)) {
      document.getElementById('main')?.focus({ preventScroll: true });
    }
  };
  if (!canDockKeep()) {
    const wantOpen = typeof force === 'boolean' ? !force : !peeking;
    if (wantOpen && !peeking) openedFrom = document.activeElement;
    if (!wantOpen) leaveHeadFocus();
    setPeek(wantOpen, { hold: wantOpen, immediate: !wantOpen });
    if (!wantOpen) markClosedByHand();
    if (wantOpen && !inGraphFoot()) document.getElementById('places')?.querySelector('a')?.focus({ preventScroll: true });
    announce(wantOpen ? 'Navigation shown' : 'Navigation hidden');
    return;
  }
  if (typeof force !== 'boolean' && isFolded() && peeking) {
    leaveHeadFocus();
    setPeek(false, { immediate: true });
    markClosedByHand();
    announce('Navigation hidden');
    return;
  }
  if (isStudioWriting()) {
    const nextOpen = typeof force === 'boolean' ? !force : !studioRailOpen;
    studioRailOpen = nextOpen;
    store.set(KEY_PIN_WRITING, studioRailOpen, { immediate: true });
    peeking = false;
    peekHold = false;
    if (!studioRailOpen) {
      leaveHeadFocus();
      markClosedByHand();
    } else {
      waitLeaveEdge = false;
    }
    syncRailState();
    announce(studioRailOpen ? 'Navigation shown' : 'Navigation hidden');
    requestAnimationFrame(() => dispatchEvent(new Event('resize')));
    return;
  }
  if (isReaderSurface()) {
    const nextOpen = typeof force === 'boolean' ? !force : !readerRailOpen;
    readerRailOpen = nextOpen;
    store.set(KEY_PIN_READER, readerRailOpen, { immediate: true });
    peeking = false;
    peekHold = false;
    if (!readerRailOpen) {
      leaveHeadFocus();
      markClosedByHand();
    } else {
      waitLeaveEdge = false;
    }
    syncRailState();
    announce(readerRailOpen ? 'Navigation shown' : 'Navigation hidden');
    requestAnimationFrame(() => dispatchEvent(new Event('resize')));
    return;
  }
  const nextFolded = typeof force === 'boolean' ? force : !userFolded;
  userFolded = nextFolded;
  peeking = false;
  peekHold = false;
  store.set(KEY_FOLDED, userFolded, { immediate: true });
  if (userFolded) {
    leaveHeadFocus();
    markClosedByHand();
  } else {
    waitLeaveEdge = false;
  }
  syncRailState();
  announce(userFolded ? 'Navigation hidden' : 'Navigation shown');
  requestAnimationFrame(() => dispatchEvent(new Event('resize')));
}

/** Reveals the left column (as peek if auto-folded, else unfolded) and focuses #rail-here or #places. */
export function revealRail(focusSelector) {
  if (!isLeft()) return null;
  if (isFolded()) setPeek(true);
  const here = document.getElementById('rail-here');
  if (focusSelector) here?.querySelector(focusSelector)?.focus({ preventScroll: true });
  return here;
}

/** Moves focus directly into the Reader's Contents list in the open left column. */
export function focusReaderContents() {
  if (!isLeft()) return false;
  const host = document.getElementById('rail-here');
  if (!host) return false;
  if (readerTab !== 'contents' || !host.querySelector('.rh-list[data-work]')) {
    readerTab = 'contents';
    drawReaderRail(host, ++contextSeq);
  }
  const target = host.querySelector('.rh-ch.on') || host.querySelector('.rh-ch') || host.querySelector('a, button');
  target?.scrollIntoView?.({ block: 'nearest' });
  target?.focus?.({ preventScroll: true });
  return Boolean(target && document.activeElement === target);
}

// ---------- Notes column adoption ----------
/** Moves Notes' live .nt-col into #rail-here so Notes has one unified column instead of two. */
export function adoptNotesCol(col) {
  releaseNotesCol();
  const host = document.getElementById('rail-here');
  if (!isLeft() || !host || !col) return false;
  if (isFolded()) return false;
  const active = col.contains(document.activeElement) ? document.activeElement : null;
  adoptedNotes = { col, host, parent: col.parentNode, next: col.nextSibling };
  host.classList.add('is-notes');
  host.replaceChildren(col);
  if (active && col.contains(active)) active.focus({ preventScroll: true });
  return true;
}

export function releaseNotesCol(col) {
  if (!adoptedNotes) return;
  if (col && adoptedNotes.col !== col) return;
  const { col: el, host, parent, next } = adoptedNotes;
  adoptedNotes = null;
  const active = el.contains(document.activeElement) ? document.activeElement : null;
  host.classList.remove('is-notes');
  if (parent && parent.isConnected && el.parentNode === host) {
    if (next && next.parentNode === parent) parent.insertBefore(el, next);
    else parent.append(el);
    if (active && el.contains(active)) active.focus({ preventScroll: true });
  }
}

/** Releases an embedded Studio Chapters/Notes drawer back to its writing host. */
export function releaseStudioDrawer(drawer) {
  if (!adoptedStudioDrawer) return;
  if (drawer && adoptedStudioDrawer !== drawer) return;
  const d = adoptedStudioDrawer;
  adoptedStudioDrawer = null;
  try { d.placeIn(null); } catch {}
}

/** Moves Library's single live Add-from button & URL line into #rail-here .rh-foot so there is never a duplicate in the DOM. */
function adoptLibraryAdd(foot) {
  releaseLibraryAdd();
  if (!isLeft() || !foot || isFolded()) return false;
  const lib = document.querySelector('#main .page.library:not([data-empty])');
  if (!lib || !lib.querySelector(':scope > .lib-lead > .lib-find')) return false;
  const btn = lib.querySelector(':scope > .lib-lead .lib-from');
  const url = lib.querySelector(':scope > .adding-url');
  if (!btn) return false;
  const active = (btn.contains(document.activeElement) || url?.contains(document.activeElement)) ? document.activeElement : null;
  adoptedLibAdd = {
    btn, btnParent: btn.parentNode, btnNext: btn.nextSibling,
    url, urlParent: url?.parentNode || null, urlNext: url?.nextSibling || null,
  };
  foot.replaceChildren(...[btn, url].filter(Boolean));
  if (active && foot.contains(active)) active.focus({ preventScroll: true });
  return true;
}

function releaseLibraryAdd() {
  if (!adoptedLibAdd) return;
  const { btn, btnParent, btnNext, url, urlParent, urlNext } = adoptedLibAdd;
  adoptedLibAdd = null;
  const active = (btn?.contains(document.activeElement) || url?.contains(document.activeElement)) ? document.activeElement : null;
  if (btn && btnParent && btnParent.isConnected) {
    if (btnNext && btnNext.parentNode === btnParent) btnParent.insertBefore(btn, btnNext);
    else btnParent.append(btn);
  }
  if (url && urlParent && urlParent.isConnected) {
    if (urlNext && urlNext.parentNode === urlParent) urlParent.insertBefore(url, urlNext);
    else urlParent.append(url);
  }
  if (active && active.isConnected) active.focus({ preventScroll: true });
}

function adoptableGraphFoot() {
  const page = document.querySelector('#main .page.graph:not(.bare)');
  const foot = page?.querySelector(':scope > .graph-stage > .gfoot');
  return foot && foot.querySelector('.gfoot-find') ? foot : null;
}

function saveGraphFootFocus(foot) {
  const el = foot?.contains(document.activeElement) ? document.activeElement : null;
  if (!el) return null;
  const sel = typeof el.selectionStart === 'number'
    ? [el.selectionStart, el.selectionEnd, el.selectionDirection]
    : null;
  return { el, sel };
}

function restoreGraphFootFocus(saved) {
  if (!saved?.el?.isConnected) return;
  void saved.el.offsetWidth;
  saved.el.focus({ preventScroll: true });
  if (saved.sel) {
    try { saved.el.setSelectionRange(saved.sel[0], saved.sel[1], saved.sel[2]); } catch {}
  }
}

/** Moves Graph's live .gfoot (Find + worn composition control) into #rail-here .rh-graph-foot while docked so Find never floats alone on the map. */
function adoptGraphFoot(slot) {
  releaseGraphFoot();
  if (!isLeft() || !slot || isFolded()) return false;
  const foot = adoptableGraphFoot();
  if (!foot) return false;
  const saved = saveGraphFootFocus(foot);
  adoptedGraphFoot = { foot, footParent: foot.parentNode, footNext: foot.nextSibling };
  graphFootRetryKey = '';
  foot.classList.add('in-rail');
  slot.replaceChildren(foot);
  if (saved && slot.contains(saved.el)) restoreGraphFootFocus(saved);
  emit('graph:foot');
  requestAnimationFrame(() => dispatchEvent(new Event('resize')));
  return true;
}

function releaseGraphFoot() {
  graphFootRetryKey = '';
  if (!adoptedGraphFoot) return;
  const { foot, footParent, footNext } = adoptedGraphFoot;
  adoptedGraphFoot = null;
  const saved = saveGraphFootFocus(foot);
  foot?.classList.remove('in-rail');
  if (foot && footParent && footParent.isConnected) {
    if (footNext && footNext.parentNode === footParent) footParent.insertBefore(foot, footNext);
    else footParent.append(foot);
  }
  if (saved) restoreGraphFootFocus(saved);
  if (isRailFloating()) syncFootOcclusion();
  emit('graph:foot');
  requestAnimationFrame(() => dispatchEvent(new Event('resize')));
}

// ---------- Contextual content inside #rail-here ----------
const isManuscript = w => w.id.startsWith('ms-');
const everything = () => [...(A.works || []), ...(A.manuscripts || [])];
const openedWhen = w => Math.max(store.when('place.' + w.id), store.when('last.' + w.id));
const isFresh = w => !openedWhen(w) && !w.lastOpened && !w.progress && !w.timesRead && !/read/i.test(String(w.status || '').replace('unread', ''));

const isReading = w => !isManuscript(w) && (w.progress || 0) < 1 && (/reading/i.test(w.status || '') || w.progress > 0);
function libraryNarrowings() {
  const named = [...new Set((A.works || []).flatMap(w => w.collections || []))].sort((a, b) => a.localeCompare(b));
  return [
    ['all', 'All books', () => true],
    ['reading', 'Being read', isReading],
    ['marked', 'Marked', w => w.annotationCount > 0],
    ['unread', 'Not opened yet', w => !isManuscript(w) && isFresh(w)],
    ['mine', 'Manuscripts', isManuscript],
    ...named.map(name => ['in:' + name, name, w => (w.collections || []).includes(name)]),
  ].filter(([, , has], i) => i === 0 || ((A.works || []).length && everything().some(has) && !everything().every(has)));
}

const LIBRARY_ORDERS = [
  ['room', 'By shelf'],
  ['opened', 'Last opened'],
  ['author', 'Author'],
  ['title', 'Title'],
  ['year', 'Year'],
  ['acquired', 'Date added'],
  ['marked', 'Most marked'],
];

function drawLibraryRail(host) {
  const r = state.route;
  const curShow = r.surface === 'your-reading' ? 'your-reading' : r.arg === 'waiting' ? 'waiting' : store.get('libShow', 'all');
  const orders = LIBRARY_ORDERS.filter(([id]) => id !== 'opened' || everything().some(openedWhen));
  const orderIds = orders.map(([id]) => id);
  const usual = everything().length > 6 || (A.works || []).some(w => w.progress > 0 && w.progress < 1)
    ? 'room'
    : (orderIds.includes('opened') ? 'opened' : 'acquired');
  const curSort = [hand.layout.libraryOrder, store.get('libSort', null), usual].find(k => orderIds.includes(k)) || orderIds[0];
  const shows = libraryNarrowings();

  const pickShow = (id) => {
    if (id === 'your-reading') return go('#your-reading');
    if (id === 'waiting') return go('#library/waiting');
    pendingRailFocus = `[data-lib-show="${CSS.escape(id)}"]`;
    store.set('libShow', id);
    if (r.surface !== 'library' || r.arg) go('#library');
    else redraw({ keepScroll: false });
  };
  const pickSort = (id) => {
    pendingRailFocus = `[data-lib-sort="${CSS.escape(id)}"]`;
    store.set('libSort', id);
    hand.userSuperseded('library.order', null, { noRender: true });
    hand.userSuperseded('library.group', null, { noRender: true });
    if (r.surface !== 'library' || r.arg) go('#library');
    else redraw({ keepScroll: false });
  };

  const nWaiting = howMany(n => {
    const had = lastWaitingCount > 0;
    lastWaitingCount = n;
    if (isLeft() && state.route?.surface === 'library' && (n > 0) !== had) drawRailContext();
  });
  lastWaitingCount = nWaiting;

  const shelvesGroup = h('div', { class: 'rh-group' },
    h('h2', { class: 'rh-label' }, 'Shelves'),
    ...shows.map(([id, name]) => h('button', {
      type: 'button',
      class: 'rh-item' + (curShow === id ? ' on' : ''),
      'data-lib-show': id,
      'aria-current': curShow === id ? 'true' : null,
      title: name,
      onclick: () => pickShow(id),
    }, h('span', { class: 'rh-name' }, name))),
    (nWaiting > 0 || curShow === 'waiting') ? h('a', {
      href: '#library/waiting',
      class: 'rh-item' + (curShow === 'waiting' ? ' on' : ''),
      'data-lib-show': 'waiting',
      'aria-current': curShow === 'waiting' ? 'page' : null,
      title: waitsFor(),
    }, h('span', { class: 'rh-name' }, waitsFor())) : null,
    h('a', {
      href: '#your-reading',
      class: 'rh-item' + (curShow === 'your-reading' ? ' on' : ''),
      'aria-current': curShow === 'your-reading' ? 'page' : null,
      title: 'Your reading',
    }, h('span', { class: 'rh-name' }, 'Your reading')),
  );

  const orderGroup = h('div', { class: 'rh-group' },
    h('h2', { class: 'rh-label' }, 'Order'),
    ...orders.map(([id, name]) => h('button', {
      type: 'button',
      class: 'rh-item rh-sub' + (curSort === id && r.surface === 'library' ? ' on' : ''),
      'data-lib-sort': id,
      'aria-pressed': String(curSort === id && r.surface === 'library'),
      title: name,
      onclick: () => pickSort(id),
    }, h('span', { class: 'rh-name' }, name))),
  );

  const existingFoot = r.surface === 'library'
    && adoptedLibAdd?.btnParent?.isConnected
    && host.querySelector(':scope > .rh-foot')?.contains(adoptedLibAdd.btn)
    ? host.querySelector(':scope > .rh-foot')
    : null;
  const foot = existingFoot || h('div', { class: 'rh-foot' });
  const hasOrderable = everything().some(x => !x.guide);
  const groups = (r.surface === 'your-reading' || !hasOrderable) ? [shelvesGroup] : [shelvesGroup, orderGroup];
  const scroll = h('div', { class: 'rh-scroll' }, ...groups);
  const ok = redrawRail(host, [scroll, foot], {
    after: () => {
      if (r.surface === 'library' && !isFolded()) {
        syncLibraryLeadButtons(true);
        if (!existingFoot && !adoptLibraryAdd(foot)) {
          requestAnimationFrame(() => {
            if (foot.isConnected && state.route?.surface === 'library' && !isFolded()) {
              syncLibraryLeadButtons(true);
              if (!adoptedLibAdd) adoptLibraryAdd(foot);
            }
          });
        }
      } else {
        syncLibraryLeadButtons(false);
        releaseLibraryAdd();
        const web = urlLine();
        const addBtn = addFrom(web.open, { files: true });
        addBtn.className = 'rh-act';
        foot.append(addBtn, web.el);
      }
    },
  });
  if (!ok) return;
}

function activeWorkForReader() {
  const arg = state.route?.arg || lastText('reader');
  if (!arg) return null;
  const obj = known(arg);
  if (obj) return (obj.workId && A.get(obj.workId)) || obj;
  if (isChapter(arg)) {
    const t = A.texts.find(x => x.id === arg);
    if (t) return A.get(t.workId);
  }
  return null;
}

let bookQuestionsMod = null;
let bookQuestionsLoading = null;
const loadingBookTexts = new Set();

function applyChapterBadge(row, pg, baseTitle, sep = ' · p. ') {
  let badge = row.querySelector('.rh-ch-p');
  if (pg) {
    if (!badge) {
      badge = h('span', { class: 'rh-ch-p', 'aria-hidden': 'true' }, pg);
      row.append(badge);
    } else if (badge.textContent !== pg) {
      badge.textContent = pg;
    }
    row.title = `${baseTitle}${sep}${pg}`;
  } else {
    if (badge) badge.remove();
    row.title = baseTitle;
  }
}

function drawReaderRail(host, seq, { preserveAnchor = false } = {}) {
  const work = activeWorkForReader();
  if (!work) {
    redrawRail(host, [h('div', { class: 'rh-scroll' },
      h('p', { class: 'rh-empty' }, 'No book open'),
      h('a', { href: '#library', class: 'rh-item' }, 'Choose a book'),
    )]);
    return;
  }
  const activeTextId = isChapter(state.route?.arg) ? state.route.arg : (store.get('last.' + work.id, null) || (work.anchorTexts || [])[0] || '');
  const rawChapters = A.texts.filter(t => t.workId === work.id);
  const byOrder = (work.anchorTexts || []).map(id => A.get(id)).filter(Boolean);
  const seenChapters = new Set(byOrder.map(t => t.id));
  const chapters = byOrder.length
    ? [...byOrder, ...rawChapters.filter(t => !seenChapters.has(t.id))]
    : rawChapters;
  const expectedChapters = Number(work.chapterCount) || (work.anchorTexts || []).length || 0;
  const needsChapters = !A.isWorkTextsLoaded(work.id) || (expectedChapters > 0 && chapters.length < expectedChapters);
  const allNotes = (A.annotations || []).filter(a => a.workId === work.id);
  const notesList = allNotes.filter(a => a.note && a.note.trim());
  const marksList = allNotes.filter(a => (!a.note || !a.note.trim()) && a.quote && a.quote.trim());
  let questionsList = [];
  if (bookQuestionsMod) {
    questionsList = bookQuestionsMod.bookQuestions(A, work, { chapters });
  } else if ((A.summons || []).length) {
    bookQuestionsLoading ||= import('./book-questions.js').then((m) => {
      bookQuestionsMod = m;
      if (state.route?.surface === 'reader') {
        if (isRailOpen()) drawReaderRail(host, contextSeq);
        else deferredRailDraw = true;
      }
    }).catch(() => { bookQuestionsLoading = null; });
  }
  const bookmarks = store.get('bookmarks.' + work.id, []) || [];

  const tabs = [['contents', 'Contents']];
  if (notesList.length) tabs.push(['notes', 'Notes']);
  if (marksList.length) tabs.push(['marks', 'Marks']);
  if (questionsList.length) tabs.push(['questions', 'Questions']);
  if (bookmarks.length) tabs.push(['bookmarks', 'Bookmarks']);
  if (!tabs.some(([k]) => k === readerTab)) readerTab = 'contents';

  const links = h('div', { class: 'rh-links' },
    h('a', { href: '#human-memory/notes/' + work.id, class: 'rh-link' }, 'Notes on this book'),
    !work.guide ? h('a', { href: '#library/' + work.id + '/details', class: 'rh-link' }, 'About') : null,
  );
  if (!work.guide) {
    const earlier = h('a', { href: daysHref(`notes/${work.id}.jsonl`), class: 'rh-link', hidden: !allNotes.length }, 'Earlier days');
    links.append(earlier);
    if (!allNotes.length) {
      api('GET', '/api/history/page?path=' + encodeURIComponent(`notes/${work.id}.jsonl`))
        .then(r => { if (earlier.isConnected && (r?.versions?.length || r?.hasRemovedMarks)) earlier.hidden = false; })
        .catch(() => {});
    }
  }
  const head = h('div', { class: 'rh-head' },
    h('div', { class: 'rh-title', title: work.title }, work.short || work.title),
    links,
  );

  const tabBar = tabs.length > 1
    ? h('div', { class: 'rh-tabs', role: 'tablist', 'aria-label': 'In this book' }, ...tabs.map(([k, label]) =>
      h('button', {
        type: 'button',
        role: 'tab',
        'aria-selected': String(k === readerTab),
        onclick: () => { readerTab = k; drawReaderRail(host, seq); },
      }, label)))
    : null;

  const list = h('div', { class: 'rh-scroll rh-list', 'data-work': work.id });

  if (readerTab === 'contents') {
    const found = headingsOf(work);
    if (found.length) {
      const liveIdx = state.place?.headingIndex?.();
      const savedPlace = store.get('place.' + work.id, null);
      const activeIdx = typeof liveIdx === 'number' && liveIdx >= 0
        ? liveIdx
        : headingIndexAt(work, savedPlace || { textId: activeTextId });
      for (let i = 0; i < found.length; i++) {
        const hd = found[i];
        const pg = state.place?.pageLabelFor?.({ textId: hd.textId, block: hd.blockId, frac: hd.frac })
          || estimatePageAt(work, hd, null, () => { if (seq === contextSeq && state.route?.surface === 'reader') drawReaderRail(host, seq); });
        const on = i === activeIdx;
        const hdTitle = displayHeadingTitle(hd.title);
        const target = hd.blockId ? ('#reader/' + hd.textId + '?at=' + encodeURIComponent(hd.blockId)) : ('#reader/' + hd.textId);
        list.append(h('a', {
          href: target,
          class: 'rh-item rh-ch' + (on ? ' on' : ''),
          'data-text': hd.textId,
          'data-block': hd.blockId || null,
          'data-heading-idx': String(i),
          'aria-current': on ? 'location' : null,
          title: pg ? `${hdTitle}, p.\u00a0${pg}` : hdTitle,
          onclick: (e) => {
            if (e.button || e.ctrlKey || e.metaKey || e.altKey || e.shiftKey) return;
            e.preventDefault();
            const dest = hd.blockId ? { textId: hd.textId, block: hd.blockId, at: 0 } : { textId: hd.textId };
            if (state.place?.jumpTo) state.place.jumpTo(dest);
            else go('#reader/' + hd.textId, hd.blockId ? { state: { block: hd.blockId, at: 0 } } : undefined);
            if (peeking) setPeek(false);
          },
        }, h('span', { class: 'rh-ch-t' }, hdTitle), pg ? h('span', { class: 'rh-ch-p' }, pg) : null));
      }
    } else if (!chapters.length && !A.isWorkTextsLoaded(work.id)) {
      list.append(h('p', { class: 'rh-empty' }, 'Loading chapters…'));
    } else {
      const usePrint = Boolean(store.get('printPages.' + work.id, false));
      const livePages = state.place?.work === work.id && typeof state.place?.pageLabelFor === 'function' ? state.place.pageLabelFor : null;
      const makeModel = !livePages && chapters.length > 1
        ? loadBookPageModel(() => {
          if (state.route?.surface === 'reader' && activeWorkForReader()?.id === work.id) {
            if (!isRailOpen()) deferredRailDraw = true;
            else drawReaderRail(host, ++contextSeq, { preserveAnchor: true });
          }
        })
        : null;
      const pageModel = makeModel ? makeModel(work) : null;
      for (const c of chapters) {
        const label = c.title || c.label || c.id;
        const on = c.id === activeTextId;
        const pg = chapters.length > 1
          ? (livePages ? livePages({ textId: c.id }) : (usePrint && (c.pageLabel || c.page) ? String(c.pageLabel || c.page) : (pageModel?.hasPages ? String(pageModel.chapterStart(c.id)) : '')))
          : '';
        list.append(h('a', {
          href: '#reader/' + c.id,
          class: 'rh-item rh-ch' + (on ? ' on' : ''),
          'data-text': c.id,
          'aria-current': on ? 'location' : null,
          title: pg ? `${label} · p. ${pg}` : label,
          onclick: (e) => {
            if (e.button || e.ctrlKey || e.metaKey || e.altKey || e.shiftKey) return;
            e.preventDefault();
            if (state.place?.jumpTo) state.place.jumpTo({ textId: c.id });
            else go('#reader/' + c.id);
            if (peeking) leaveAfterPlace();
          },
        }, h('span', { class: 'rh-ch-t' }, label), pg ? h('span', { class: 'rh-ch-p', 'aria-hidden': 'true' }, pg) : null));
      }
    }
    if (needsChapters && !loadingBookTexts.has(work.id)) {
      loadingBookTexts.add(work.id);
      openBook(work.id).then(() => {
        if (state.route?.surface !== 'reader' || activeWorkForReader()?.id !== work.id) return;
        if (!isRailOpen()) { deferredRailDraw = true; return; }
        if (readerTab === 'contents') drawReaderRail(host, ++contextSeq, { preserveAnchor: true });
      }).catch(() => {}).finally(() => { loadingBookTexts.delete(work.id); });
    }
  } else if (readerTab === 'notes' || readerTab === 'marks') {
    const items = readerTab === 'notes' ? notesList : marksList;
    for (const a of items) {
      const target = `#reader/${a.textId || work.id}?at=${a.id}`;
      const cleanNote = a.note ? plainLine(a.note, { maxWords: 24, maxChars: 140 }) : '';
      list.append(h('a', {
        href: target,
        class: 'rh-item rh-note-row',
        title: cleanNote || undefined,
        onclick: (e) => { e.preventDefault(); go(target); if (peeking) leaveAfterPlace(); },
      },
        cleanNote ? h('span', { class: 'rh-note-txt' }, cleanNote) : null,
        a.quote ? h('span', { class: 'rh-note-q' }, a.quote) : null,
      ));
    }
  } else if (readerTab === 'questions') {
    for (const q of questionsList) {
      const ch = A.get(q.textId);
      const chName = chapterNameAt(work, q, ch);
      const pg = state.place?.pageLabelFor?.(q) || '';
      const meta = [chName, pg ? `p.\u00a0${pg}` : ''].filter(Boolean).join(' · ');
      list.append(h('a', {
        href: bookQuestionsMod.questionHref(q),
        class: 'rh-item rh-q-row',
        onclick: (e) => {
          e.preventDefault();
          import('./ask.js').then((m) => m.showQuestion(q.id));
          if (peeking) leaveAfterPlace();
        },
      },
        h('span', { class: 'rh-q-ask' }, q.question),
        meta ? h('span', { class: 'rh-q-meta' }, meta) : null,
        q.answer ? h('span', { class: 'rh-q-ans', 'data-agent': q.agent }, q.answer) : null,
      ));
    }
  } else if (readerTab === 'bookmarks') {
    for (const bm of bookmarks) {
      const ch = A.get(bm.textId);
      const target = `#reader/${bm.textId}${bm.block ? '?at=' + bm.block : ''}`;
      const chName = chapterNameAt(work, bm, ch);
      const label = bm.label || chName || 'Bookmark';
      list.append(h('a', {
        href: target,
        class: 'rh-item',
        title: label,
        onclick: (e) => { e.preventDefault(); go(target); if (peeking) leaveAfterPlace(); },
      }, h('span', { class: 'rh-name' }, label)));
    }
  }

  let anchor = null;
  if (preserveAnchor && readerTab === 'contents') {
    const prevList = host.querySelector(`.rh-list[data-work="${CSS.escape(work.id)}"]`);
    if (prevList) {
      const row = prevList.querySelector('.rh-ch:hover')
        || (prevList.contains(document.activeElement) && document.activeElement.closest('.rh-ch'))
        || prevList.querySelector('.rh-ch.on');
      if (row) {
        anchor = {
          headingIdx: row.dataset.headingIdx ?? '',
          text: row.dataset.text || '',
          block: row.dataset.block || '',
          offset: row.getBoundingClientRect().top - prevList.getBoundingClientRect().top,
          scrollTop: prevList.scrollTop,
        };
      } else {
        anchor = { scrollTop: prevList.scrollTop };
      }
    }
  }

  const ok = redrawRail(host, [head, tabBar, list], {
    after: () => {
      if (!anchor) return;
      let match = null;
      if (anchor.headingIdx !== '') {
        match = list.querySelector(`.rh-ch[data-heading-idx="${CSS.escape(anchor.headingIdx)}"]`);
      } else if (anchor.text) {
        match = anchor.block
          ? list.querySelector(`.rh-ch[data-text="${CSS.escape(anchor.text)}"][data-block="${CSS.escape(anchor.block)}"]`)
          : list.querySelector(`.rh-ch[data-text="${CSS.escape(anchor.text)}"]`);
      }
      if (match) {
        const curOffset = match.getBoundingClientRect().top - list.getBoundingClientRect().top;
        list.scrollTop = Math.max(0, list.scrollTop + (curOffset - anchor.offset));
      } else if (typeof anchor.scrollTop === 'number') {
        list.scrollTop = anchor.scrollTop;
      }
    },
  });
  if (ok && !preserveAnchor) {
    requestAnimationFrame(() => revealActiveInPane(list, '.rh-ch.on, .rh-item.on'));
  }
}

function activeFolderForStudio() {
  const r = state.route;
  if (r.surface !== 'studio') return '';
  const arg = String(r.arg || '');
  if (arg.startsWith('folder/')) return dec(arg.slice('folder/'.length)).replace(/^\/+|\/+$/g, '');
  if (arg === 'projects') return String(document.querySelector('#main .page.studio-home[data-folder]')?.dataset?.folder || '').replace(/^\/+|\/+$/g, '');
  return '';
}

function activeManuscriptForStudio() {
  const all = A.manuscripts || [];
  if (!all.length) return null;
  const r = state.route;
  if (r.surface === 'studio') {
    const arg = String(r.arg || '');
    if (arg === 'new' || arg.startsWith('folder/')) return null;
    if (arg === 'projects') {
      const delegated = document.querySelector('#main .page.studio-front[data-ms]')?.dataset?.ms;
      return delegated ? (all.find(m => m.id === delegated) || null) : null;
    }
    if (arg) {
      const msId = arg.split('/')[0];
      return all.find(m => m.id === msId) || null;
    }
    const raw = lastText('studio');
    const msId = String(raw || '').split('/')[0];
    return all.find(m => m.id === msId) || all[0];
  }
  if (['export', 'questions'].includes(r.surface) && r.arg) {
    const msId = String(r.arg).split('/')[0];
    return all.find(m => m.id === msId) || null;
  }
  const raw = lastStudioMsId || lastText('studio');
  const msId = String(raw || '').split('/')[0];
  return all.find(m => m.id === msId) || all[0];
}

function drawStudioRail(host, seq) {
  const all = A.manuscripts || [];
  const r = state.route;
  const arg = String(r.arg || '');
  const folder = activeFolderForStudio();
  const isProjects = r.surface === 'studio' && arg === 'projects' && !folder && !document.querySelector('#main .page.studio-front[data-ms]');
  const isNew = r.surface === 'studio' && arg === 'new';

  if (folder) {
    releaseStudioDrawer();
    host.classList.remove('is-studio');
    const folderLabel = folder.split('/').pop() || folder;
    const head = h('div', { class: 'rh-head' },
      h('a', {
        href: '#studio/folder/' + enc(folder),
        class: 'rh-title rh-title-link on',
        'aria-current': 'page',
        title: folder,
      }, folderLabel),
    );
    const toolsGroup = h('div', { class: 'rh-group' },
      h('h2', { class: 'rh-label' }, 'Project'),
      h('a', { href: '#human-memory/f/' + enc(folder), class: 'rh-item rh-studio-notes', title: folder }, h('span', { class: 'rh-name' }, 'In Notes')),
      h('a', { href: '#sources', class: 'rh-item' }, h('span', { class: 'rh-name' }, 'Sources')),
      h('a', { href: '#bring-in', class: 'rh-item' }, h('span', { class: 'rh-name' }, 'Bring in')),
    );
    const projGroup = h('div', { class: 'rh-group rh-projects' },
      h('h2', { class: 'rh-label' }, 'Projects'),
      h('div', { class: 'rh-proj-list' },
        ...all.slice(0, 2).map(m =>
          h('a', { href: `#studio/${m.id}/home`, class: 'rh-item rh-sub', title: m.title || 'Untitled' }, m.title || 'Untitled')),
        h('a', { href: '#studio/projects', class: 'rh-item rh-sub' }, 'All projects'),
      ),
    );
    redrawRail(host, [head, h('div', { class: 'rh-scroll', 'data-folder': folder }, toolsGroup, projGroup)]);
    return;
  }

  if (isProjects) {
    releaseStudioDrawer();
    host.classList.remove('is-studio');
    // The page itself names every project, starts one and brings one in: the bar says only where you are.
    const group = h('div', { class: 'rh-group' },
      h('a', { href: '#studio/projects', class: 'rh-item on', 'aria-current': 'page' }, h('span', { class: 'rh-name' }, 'All projects')),
      h('a', { href: '#sources', class: 'rh-item' }, h('span', { class: 'rh-name' }, 'Sources')),
    );
    redrawRail(host, [h('div', { class: 'rh-scroll', 'data-studio-view': 'projects' }, group)]);
    return;
  }

  if (isNew) {
    releaseStudioDrawer();
    host.classList.remove('is-studio');
    const head = h('div', { class: 'rh-head' }, h('span', { class: 'rh-title' }, 'New project'));
    const projGroup = h('div', { class: 'rh-group rh-projects' },
      h('h2', { class: 'rh-label' }, 'Projects'),
      ...all.slice(0, 3).map(m =>
        h('a', { href: `#studio/${m.id}/home`, class: 'rh-item rh-sub', title: m.title || 'Untitled' }, m.title || 'Untitled')),
      all.length ? h('a', { href: '#studio/projects', class: 'rh-item rh-sub' }, 'All projects') : null,
      h('a', { href: '#bring-in', class: 'rh-item rh-sub' }, 'Bring in'),
    );
    redrawRail(host, [head, h('div', { class: 'rh-scroll', 'data-studio-view': 'new' }, projGroup)]);
    return;
  }

  const ms = activeManuscriptForStudio();
  const activeChN = r.surface === 'studio' && arg && /^\d+$/.test(arg.split('/')[1] || '')
    ? Number(arg.split('/')[1])
    : null;
  const isHome = r.surface === 'studio' && (!arg || arg.endsWith('/home') || arg.endsWith('/table')) && !document.querySelector('#main .writing-page');

  if (!ms) {
    releaseStudioDrawer();
    host.classList.remove('is-studio');
    redrawRail(host, [h('div', { class: 'rh-scroll' },
      all.length
        ? h('a', { href: '#studio/projects', class: 'rh-item' }, 'All projects')
        : h('p', { class: 'rh-empty' }, 'No manuscripts yet'),
      h('a', { href: '#studio/new', class: 'rh-item' }, 'Start writing'),
      h('a', { href: '#bring-in', class: 'rh-item' }, 'Bring in a draft'),
    )]);
    return;
  }

  lastStudioMsId = ms.id;
  host.classList.add('is-studio');
  const chapters = ms.chapters || [];
  const writingPage = r.surface === 'studio' ? document.querySelector('#main .writing-page:not(.blank-sheet)') : null;
  const writingMsId = writingPage?.dataset?.ms || state.place?.id || '';
  const onWritingPage = Boolean(writingPage) && (!writingMsId || writingMsId === ms.id);
  const railDocked = !isFolded();
  const studioDrawer = onWritingPage && railDocked && state.place?.drawer && typeof state.place.drawer.placeIn === 'function'
    ? state.place.drawer
    : null;

  // If the live Studio drawer is already embedded for this manuscript, keep its tab/search/scroll intact.
  if (studioDrawer && adoptedStudioDrawer === studioDrawer) {
    const existingSlot = host.querySelector('.rh-studio-drawer');
    if (existingSlot && existingSlot.dataset.ms === ms.id && existingSlot.contains(studioDrawer.el)) {
      addLetters(host, ms);
      return;
    }
  }

  const openStudioPanel = (which) => {
    const head = document.getElementById('head');
    if (head?.contains(document.activeElement)) {
      document.getElementById('main')?.focus({ preventScroll: true });
    }
    if (peeking) setPeek(false, { immediate: true });
    const wp = document.querySelector('#main .writing-page:not(.blank-sheet)');
    const wpId = wp?.dataset?.ms || state.place?.id || '';
    if (state.route?.surface === 'studio' && wp && (!wpId || wpId === ms.id)) {
      emit('studio:panel', which);
    } else {
      const ch = lastChapterOf(ms) || chapters[0];
      const chN = ch?.n || 1;
      const fromHome = state.route?.surface === 'studio' && !wp;
      go(`#studio/${ms.id}/${String(chN).padStart(2, '0')}?panel=${which}${fromHome ? '&from=home' : ''}`);
    }
  };

  // Below the chapters stand a few words and no more. Sources and Questions only where the book has some.
  let linkedFolder = '';
  const openNotesFolderChooser = async () => {
    if (activeNotesLeaf?.trigger === notesLink) {
      closeActiveNotesLeaf({ focusTrigger: true });
      return;
    }
    closeActiveNotesLeaf();
    const leaf = h('div', {
      class: 'rh-notes-leaf',
      role: 'dialog',
      'aria-label': 'Choose a notes folder',
    }, h('span', { class: 'rh-notes-leaf-h' }, 'Choose a notes folder'));
    const placeLeaf = () => {
      if (!leaf.isConnected || !notesLink.isConnected) return;
      const headR = document.getElementById('head')?.getBoundingClientRect();
      const btnR = notesLink.getBoundingClientRect();
      const w = leaf.offsetWidth || 252, ht = leaf.offsetHeight || 168;
      const left = Math.min(window.innerWidth - w - 12, Math.max(12, Math.round((headR ? headR.right : btnR.right) + 8)));
      const top = Math.min(window.innerHeight - ht - 12, Math.max(12, Math.round(btnR.top - 8)));
      leaf.style.left = left + 'px';
      leaf.style.top = top + 'px';
    };
    const onOutside = (ev) => {
      if (leaf.contains(ev.target) || notesLink.contains(ev.target)) return;
      closeActiveNotesLeaf();
    };
    const onKey = (ev) => {
      if (ev.key !== 'Escape') return;
      ev.preventDefault();
      ev.stopPropagation();
      closeActiveNotesLeaf({ focusTrigger: true });
    };
    const notesLeafReg = registerOverlay({ el: leaf, group: 'picker', coexist: true, dismissOutside: false, handleFocus: false, onClose: () => { if (activeNotesLeaf?.el === leaf) closeActiveNotesLeaf(); } });
    const cleanup = () => {
      notesLeafReg.destroy();
      document.removeEventListener('pointerdown', onOutside, true);
      document.removeEventListener('keydown', onKey, true);
      window.removeEventListener('resize', placeLeaf);
    };
    activeNotesLeaf = { el: leaf, trigger: notesLink, cleanup };
    document.body.append(leaf);
    notesLeafReg.open();
    notesLink.setAttribute('aria-expanded', 'true');
    placeLeaf();
    document.addEventListener('pointerdown', onOutside, true);
    document.addEventListener('keydown', onKey, true);
    window.addEventListener('resize', placeLeaf);

    const errEl = h('div', { class: 'rh-notes-leaf-err', role: 'alert', hidden: true });
    const showErr = (msg) => {
      errEl.textContent = msg;
      errEl.hidden = !msg;
      placeLeaf();
    };
    const attachFolder = async (folderPath) => {
      showErr('');
      try {
        const res = await api('PUT', `/api/manuscripts/${encodeURIComponent(ms.id)}/belongs`, { folders: [folderPath] });
        const attached = res?.folders?.[0] || folderPath;
        linkedFolder = attached;
        studioExtraCache.set(ms.id, { folders: res?.folders || [attached], at: Date.now() });
        notesLink.href = '#human-memory/f/' + enc(attached);
        notesLink.title = attached;
        notesLink.removeAttribute('aria-expanded');
        closeActiveNotesLeaf({ focusTrigger: true });
        announce(`Notes folder set to ${attached}.`);
      } catch (err) {
        showErr(err?.message || 'Could not attach folder.');
      }
    };

    const tree = await api('GET', '/api/notes/tree?includeAttachments=false&allFolders=1').catch(() => ({ folders: [], allFolders: [] }));
    if (activeNotesLeaf?.el !== leaf || !leaf.isConnected) return;
    const rawFolders = Array.isArray(tree?.allFolders) && tree.allFolders.length
      ? tree.allFolders
      : (tree?.folders || []).map((f) => f?.path).filter(Boolean);
    const folders = [...new Set(rawFolders.map((p) => String(p || '').trim()).filter(Boolean))];

    const listEl = folders.length
      ? h('ul', { class: 'rh-notes-leaf-list' }, ...folders.map((fp) => h(
          'li',
          null,
          h('button', {
            type: 'button',
            class: 'rh-notes-leaf-item',
            title: fp,
            onclick: () => attachFolder(fp),
          }, fp)
        )))
      : null;

    const nameInput = h('input', {
      type: 'text',
      class: 'rh-notes-leaf-input',
      placeholder: 'New folder',
      'aria-label': 'New folder name',
    });
    const newForm = h(
      'form',
      {
        class: 'rh-notes-leaf-form',
        onsubmit: async (ev) => {
          ev.preventDefault();
          const name = nameInput.value.trim();
          if (!name) { nameInput.focus(); return; }
          showErr('');
          try {
            const created = await api('POST', '/api/notes/folder', { path: name });
            await attachFolder(created?.folder || name);
          } catch (err) {
            showErr(err?.message || 'Could not create folder.');
          }
        },
      },
      nameInput,
      h('button', { type: 'submit', class: 'rh-notes-leaf-btn' }, 'Create')
    );

    const openAll = h('a', {
      href: '#human-memory',
      class: 'rh-notes-leaf-all',
      onclick: () => closeActiveNotesLeaf(),
    }, 'Open Notes');

    leaf.replaceChildren(
      ...[h('span', { class: 'rh-notes-leaf-h' }, 'Choose a notes folder'), listEl, newForm, errEl, openAll].filter(Boolean)
    );
    placeLeaf();
    (leaf.querySelector('.rh-notes-leaf-item') || nameInput).focus({ preventScroll: true });
  };
  const notesLink = h('a', {
    href: '#human-memory',
    class: 'rh-item rh-studio-notes',
    onclick: (e) => {
      if (linkedFolder) return;
      if (e.metaKey || e.ctrlKey || e.shiftKey || e.altKey || e.button !== 0) return;
      e.preventDefault();
      e.stopPropagation();
      openNotesFolderChooser();
    },
  }, h('span', { class: 'rh-name' }, 'Notes'));
  const word = (label, which) => h('button', { type: 'button', class: 'rh-item', onclick: () => openStudioPanel(which) }, h('span', { class: 'rh-name' }, label));
  const link = (label, href, on) => h('a', { href, class: 'rh-item' + (on ? ' on' : ''), 'aria-current': on ? 'page' : null }, h('span', { class: 'rh-name' }, label));
  const sourcesLink = link('Sources', '#sources', r.surface === 'sources');
  const questionsLink = link('Questions', '#questions/' + ms.id, r.surface === 'questions');
  sourcesLink.hidden = r.surface !== 'sources';
  questionsLink.hidden = r.surface !== 'questions';
  // Letters stands first, and also before there is one (its page offers to have pages read); not before there are words to read.
  const lettersLink = lettersWord(ms);
  const historyHref = `#studio/${ms.id}/history` + (isHome ? '?from=home' : '');
  const historyLink = link('History', historyHref, r.surface === 'studio' && arg.endsWith('/history'));
  historyLink.addEventListener('click', (e) => {
    if (e.metaKey || e.ctrlKey || e.shiftKey || e.altKey || e.button !== 0) return;
    e.preventDefault();
    const head = document.getElementById('head');
    if (head?.contains(document.activeElement)) {
      document.getElementById('main')?.focus({ preventScroll: true });
    }
    if (peeking) setPeek(false, { immediate: true });
    go(historyHref);
  });
  const toolsGrid = h('div', { class: 'rh-tools-grid', role: 'group', 'aria-label': 'This book' },
    lettersLink,
    word('People', 'people'),
    notesLink,
    historyLink,
    link('Export', '#export/' + ms.id, r.surface === 'export'),
    sourcesLink,
    questionsLink,
  );

  const pinned = h('div', { class: 'rh-pinned' }, toolsGrid);

  if (studioDrawer) {
    releaseStudioDrawer();
    const drawerSlot = h('div', { class: 'rh-studio-drawer', 'data-ms': ms.id });
    redrawRail(host, [drawerSlot, pinned], {
      after: () => {
        studioDrawer.placeIn(drawerSlot);
        adoptedStudioDrawer = studioDrawer;
        revealActiveInRail(host);
        requestAnimationFrame(() => revealActiveInRail(host));
      },
    });
  } else {
    releaseStudioDrawer();
    const head = h('div', { class: 'rh-head' },
      h('a', {
        href: `#studio/${ms.id}/home`,
        class: 'rh-title rh-title-link' + (isHome ? ' on' : ''),
        'aria-current': isHome ? 'page' : null,
        title: ms.title,
      }, ms.title || 'Untitled'),
    );

    // Chapters live in their own scrollable pane so even a 60-chapter book keeps the words below in sight.
    const chaptersPane = h('div', { class: 'rh-chapters', 'data-ms': ms.id, role: 'group', 'aria-label': 'Chapters' });
    const chaptersFolded = hand.layout.chapters === 'folded';
    const maxWords = Math.max(1, ...chapters.map(c => c.words || (c.rawText ? c.rawText.split(/\s+/).length : 0)));
    const chGroup = h('div', { class: 'rh-group' });

    if (chaptersFolded) {
      let expanded = false;
      const listWrap = h('div', { hidden: true });
      const toggleBtn = h('button', {
        type: 'button',
        class: 'rh-item',
        'aria-expanded': 'false',
        onclick: () => {
          expanded = !expanded;
          listWrap.hidden = !expanded;
          toggleBtn.setAttribute('aria-expanded', String(expanded));
        },
      }, `Chapters (${chapters.length})`);
      chGroup.append(toggleBtn, listWrap);
      populateChapters(listWrap, ms, chapters, activeChN, maxWords);
    } else {
      populateChapters(chGroup, ms, chapters, activeChN, maxWords);
    }
    chaptersPane.append(chGroup);

    redrawRail(host, [head, chaptersPane, pinned]);
    requestAnimationFrame(() => revealActiveInPane(chaptersPane, '.rh-ch.on'));
  }

  // What is only known by asking: which folder of notes is the book's, and whether it has sources and questions.
  const cached = studioExtraCache.get(ms.id);
  const paintExtras = (extra) => {
    if (!notesLink.isConnected) return;
    sourcesLink.hidden = !extra.sources && r.surface !== 'sources';
    questionsLink.hidden = !extra.questions && r.surface !== 'questions';
    const first = extra.folders?.[0];
    const folderPath = typeof first === 'string' ? first : first?.path || first?.folder || '';
    linkedFolder = folderPath;
    if (folderPath) {
      notesLink.href = '#human-memory/f/' + enc(folderPath);
      notesLink.title = folderPath;
      notesLink.removeAttribute('aria-expanded');
    } else {
      notesLink.href = '#human-memory';
      notesLink.removeAttribute('title');
    }
  };
  if (cached) paintExtras(cached);
  if (!cached || Date.now() - cached.at >= 2000) {
    Promise.resolve(state.place?.arriving).catch(() => {}).then(async () => {
      if (seq !== contextSeq || !notesLink.isConnected) return;
      const id = encodeURIComponent(ms.id);
      const [belongs, cited, research] = await Promise.all([
        api('GET', `/api/manuscripts/${id}/belongs`).catch(() => null),
        api('POST', `/api/manuscripts/${id}/citations`, {}).catch(() => null),
        api('GET', '/api/scholar/projects').catch(() => null),
      ]);
      if (seq !== contextSeq) return;
      const extra = {
        folders: Array.isArray(belongs?.folders) ? belongs.folders : [],
        sources: Boolean(cited?.works?.length || cited?.missing?.length),
        questions: Boolean(research?.projects?.some((p) => p.manuscriptId === ms.id && p.noteCount > 0)),
        at: Date.now(),
      };
      studioExtraCache.set(ms.id, extra);
      paintExtras(extra);
    }).catch(() => {});
  }
}

function populateChapters(container, ms, chapters, activeChN, maxWords) {
  for (let i = 0; i < chapters.length; i++) {
    const ch = chapters[i];
    const nn = String(ch.n ?? (i + 1)).padStart(2, '0');
    const href = `#studio/${ms.id}/${nn}`;
    const on = activeChN != null && Number(ch.n) === activeChN;
    const words = ch.words || (ch.rawText ? ch.rawText.trim().split(/\s+/).filter(Boolean).length : 0);
    const pct = Math.max(4, Math.min(100, Math.round((words / maxWords) * 100)));
    const label = ch.title || `Chapter ${i + 1}`;
    container.append(h('a', {
      href,
      class: 'rh-item rh-ch' + (on ? ' on' : ''),
      'data-ch': String(ch.n),
      'aria-current': on ? 'location' : null,
      title: label,
      onclick: (e) => {
        e.preventDefault();
        if (!isFolded() && document.getElementById('head')?.contains(document.activeElement)) {
          document.getElementById('main')?.focus({ preventScroll: true });
        }
        go(href);
        if (peeking) leaveAfterPlace();
      },
    },
      h('span', { class: 'rh-ch-n' }, String(i + 1)),
      h('span', { class: 'rh-ch-t' }, label),
      words ? h('i', { class: 'rh-bar', style: `--long:${pct}%`, 'aria-hidden': 'true' }) : null,
    ));
  }
}

function drawGraphRail(host) {
  const arg = state.route?.arg;
  const pageEl = document.querySelector('#main .page.graph');
  const bare = pageEl ? pageEl.classList.contains('bare') : !(A.works?.length || A.manuscripts?.length || A.counts?.notes);
  const wantsFootSlot = !bare && !isFolded() && arg !== 'pictures';
  const existingFootSlot = wantsFootSlot
    && adoptedGraphFoot?.footParent?.isConnected
    && host.querySelector(':scope > .rh-graph-foot')?.contains(adoptedGraphFoot.foot)
    ? host.querySelector(':scope > .rh-graph-foot')
    : null;

  const viewsKey = `${bare ? 1 : 0}|${arg || ''}|${orphansActive() ? 1 : 0}`;
  const prevScroll = host.querySelector(':scope > .rh-scroll');
  const scrollEl = prevScroll?.dataset?.graphViews === viewsKey
    ? prevScroll
    : h('div', { class: 'rh-scroll', 'data-graph-views': viewsKey },
      h('div', { class: 'rh-group' },
        h('h2', { class: 'rh-label' }, 'Views'),
        ...(!bare ? [
          h('a', { href: '#graph/pictures', class: 'rh-item' + (arg === 'pictures' ? ' on' : ''), 'aria-current': arg === 'pictures' ? 'page' : null }, 'Pictures'),
          h('a', { href: '#graph/days', class: 'rh-item' + (arg === 'days' ? ' on' : ''), 'aria-current': arg === 'days' ? 'page' : null }, 'Days'),
          h('button', { type: 'button', class: 'rh-item rh-sub' + (orphansActive() ? ' on' : ''), 'aria-pressed': String(orphansActive()), onclick: () => toggleOrphans() }, 'Stand alone'),
        ] : []),
        h('button', { type: 'button', class: 'rh-item rh-sub', onclick: () => readLegend() }, 'Legend'),
      ),
    );

  const footSlot = existingFootSlot || (wantsFootSlot ? h('div', { class: 'rh-graph-foot' }) : null);
  redrawRail(host, [...(footSlot ? [footSlot] : []), scrollEl]);
  if (footSlot && !existingFootSlot) {
    if (!adoptGraphFoot(footSlot)) {
      requestAnimationFrame(() => {
        if (footSlot.isConnected && state.route?.surface === 'graph' && !isFolded() && !adoptedGraphFoot) {
          adoptGraphFoot(footSlot);
        }
      });
    }
  } else if (!footSlot) {
    releaseGraphFoot();
  }
}

function drawSettingsRail(host) {
  const arg = state.route?.arg || 'look';
  const cur = arg === 'backup' ? 'archive' : arg;
  const items = [
    ['look', 'Look'],
    ['agents', 'Agents'],
    ['archive', 'Archive'],
    ['keys', 'Keys'],
    ['about', 'About'],
  ];
  const links = items.map(([id, label]) => h('a', {
    href: '#settings/' + id,
    class: 'rh-item' + (cur === id ? ' on' : ''),
    'aria-current': cur === id ? 'page' : null,
    onclick: (e) => { e.preventDefault(); go('#settings/' + id, { replace: true }); },
  }, label));
  const group = h('div', {
    class: 'rh-group',
    onkeydown: (e) => {
      if (e.key !== 'ArrowDown' && e.key !== 'ArrowUp') return;
      const i = links.indexOf(document.activeElement);
      if (i < 0) return;
      e.preventDefault();
      const next = (i + (e.key === 'ArrowDown' ? 1 : -1) + links.length) % links.length;
      const targetId = items[next][0];
      go('#settings/' + targetId, { replace: true });
      requestAnimationFrame(() => document.querySelector(`#rail-here a[href="#settings/${targetId}"]`)?.focus({ preventScroll: true }));
    },
  },
    h('h2', { class: 'rh-label' }, 'Settings'),
    ...links,
  );
  redrawRail(host, [h('div', { class: 'rh-scroll' }, group)]);
}

function drawNotesPeekRail(host) {
  const arg = String(state.route?.arg || '');
  const items = [
    ['#human-memory/daybook', 'Daybook', arg === 'daybook' || !arg],
    ['#human-memory/marks', 'Marks', arg === 'marks'],
    ['#human-memory/templates', 'Templates', arg === 'templates' || arg.startsWith('templates/')],
    ['#human-memory/trash', 'Trash', arg === 'trash'],
  ];
  const group = h('div', { class: 'rh-group' },
    h('h2', { class: 'rh-label' }, 'Notes'),
    ...items.map(([href, label, on]) => h('a', {
      href,
      class: 'rh-item' + (on ? ' on' : ''),
      'aria-current': on ? 'page' : null,
    }, h('span', { class: 'rh-name' }, label))),
  );
  const foot = h('div', { class: 'rh-foot' },
    h('a', { href: '#human-memory/new', class: 'rh-act' }, 'New note'),
  );
  redrawRail(host, [h('div', { class: 'rh-scroll' }, group), foot]);
}

function drawMorningRail(host) {
  const rd = readerTarget(null, { openedOnly: true });
  const st = studioTarget();
  const lastPath = lastOpenedNote();
  const note = peekLastNote();
  if (lastPath && !note) verifyNotesResume(false);
  const group = h('div', { class: 'rh-group' }, h('h2', { class: 'rh-label' }, 'Pick up'));
  if (rd) {
    group.append(h('a', { href: rd.href, class: 'rh-item' }, rd.label));
  }
  if (st) {
    group.append(h('a', { href: st.href, class: 'rh-item' }, st.ms.title || 'Untitled'));
  }
  if (note) {
    group.append(h('a', { href: toNote(note.path), class: 'rh-item' }, note.title || stem(note.path)));
  }
  group.append(
    h('a', { href: '#your-reading', class: 'rh-item rh-sub' }, 'Your reading'),
    h('a', { href: '#days', class: 'rh-item rh-sub' }, 'Earlier days'),
  );
  redrawRail(host, [h('div', { class: 'rh-scroll' }, group)]);
}

/** Updates active highlights in #rail-here without rebuilding DOM (for Reader/Studio address changes). */
export function syncRailHighlight() {
  if (!isLeft()) return;
  syncPlaceResumes();
  if (!isRailOpen()) {
    deferredRailDraw = true;
    return;
  }
  const host = document.getElementById('rail-here');
  if (!host) return;
  const r = state.route;
  if (r.surface === 'reader') {
    const list = host.querySelector('.rh-list[data-work]');
    const work = activeWorkForReader();
    if (!list || !work || list.dataset.work !== work.id) return drawRailContext();
    const activeTextId = isChapter(r.arg) ? r.arg : store.get('last.' + work.id, null);
    for (const a of list.querySelectorAll('.rh-ch')) {
      const on = a.dataset.text === activeTextId;
      a.classList.toggle('on', on);
      if (on) {
        if (a.getAttribute('aria-current') !== 'location') a.setAttribute('aria-current', 'location');
      } else if (a.hasAttribute('aria-current')) {
        a.removeAttribute('aria-current');
      }
    }
  } else if (r.surface === 'studio') {
    const folder = activeFolderForStudio();
    if (folder) {
      if (host.querySelector('.rh-scroll[data-folder]')?.dataset?.folder !== folder) return drawRailContext();
      return;
    }
    const ms = activeManuscriptForStudio();
    for (const word of host.querySelectorAll('.rh-letters')) markLetters(word);
    if (!ms) {
      const wantView = r.arg === 'projects' ? 'projects' : r.arg === 'new' ? 'new' : '';
      if (!wantView || host.querySelector('.rh-scroll[data-studio-view]')?.dataset?.studioView !== wantView) return drawRailContext();
      return;
    }
    if (adoptedStudioDrawer) {
      const slot = host.querySelector('.rh-studio-drawer[data-ms]');
      if (slot && slot.dataset.ms === ms.id && slot.contains(adoptedStudioDrawer.el)) return;
      return drawRailContext();
    }
    const scroll = host.querySelector('.rh-chapters[data-ms], .rh-scroll[data-ms]');
    if (!scroll || scroll.dataset.ms !== ms.id) return drawRailContext();
    const chN = r.arg && /^\d+$/.test(String(r.arg).split('/')[1] || '') ? String(Number(String(r.arg).split('/')[1])) : '';
    for (const a of scroll.querySelectorAll('.rh-ch')) {
      const on = chN !== '' && a.dataset.ch === chN;
      a.classList.toggle('on', on);
      if (on) {
        if (a.getAttribute('aria-current') !== 'location') a.setAttribute('aria-current', 'location');
      } else if (a.hasAttribute('aria-current')) {
        a.removeAttribute('aria-current');
      }
    }
  }
}

const RAIL_SCROLLERS = '.rh-scroll, .rh-chapters, .pp-list, .pp-toc.embedded.scroll-end, .pp-notes-list, .rh-pinned, .nc-list';
function updateFade(el) {
  const over = el.scrollHeight - el.clientHeight > 2;
  el.classList.toggle('rh-fade-up', over && el.scrollTop > 2);
  el.classList.toggle('rh-fade-down', over && el.scrollTop + el.clientHeight < el.scrollHeight - 2);
}
function syncRailFades(host = document.getElementById('rail-here')) {
  if (!host || !isLeft() || !isRailOpen()) return;
  for (const el of host.querySelectorAll('.pp-toc.embedded:not(.scroll-end)')) {
    el.classList.remove('rh-fade-up', 'rh-fade-down');
  }
  for (const el of host.querySelectorAll(RAIL_SCROLLERS)) updateFade(el);
}
function revealActiveInPane(pane, selector = '.on, .here') {
  if (!pane || !pane.isConnected || !isRailOpen()) return;
  if (pane.scrollHeight <= pane.clientHeight + 2) { updateFade(pane); return; }
  const active = pane.querySelector(selector);
  if (!active || active.offsetParent === null) { updateFade(pane); return; }
  const pr = pane.getBoundingClientRect();
  const ar = active.getBoundingClientRect();
  if (pr.height <= 0 || ar.height <= 0) return;
  if (ar.top < pr.top + 4 || ar.bottom > pr.bottom - 4) {
    const target = pane.scrollTop + (ar.top - pr.top) - Math.max(0, (pr.height - ar.height) / 2);
    programmaticScroll = true;
    pane.scrollTop = Math.max(0, Math.min(pane.scrollHeight - pane.clientHeight, Math.round(target)));
    requestAnimationFrame(() => { programmaticScroll = false; });
  }
  updateFade(pane);
}
function revealActiveInRail(host = document.getElementById('rail-here')) {
  if (!host || !isLeft() || !isRailOpen()) return;
  const shelfPane = host.querySelector(':scope > .rh-scroll');
  if (shelfPane) revealActiveInPane(shelfPane, '[data-lib-show].on, .rh-ch.on, .rh-item.on');
  const chPane = host.querySelector('.rh-chapters');
  if (chPane) revealActiveInPane(chPane, '.rh-ch.on');
  const ppTocScroll = host.querySelector('.desk-panel.pp-toc.embedded.scroll-end');
  if (ppTocScroll) revealActiveInPane(ppTocScroll, '.pp-row.here, .pp-row[aria-selected="true"]');
  else {
    const ppList = host.querySelector('.pp-list');
    if (ppList) revealActiveInPane(ppList, '.pp-row.here, .pp-row[aria-selected="true"]');
  }
  syncRailFades(host);
}

/** Draws the contextual middle section of the left rail for the active place. */
export function drawRailContext({ background = false } = {}) {
  if (!isLeft()) {
    syncRailState();
    return;
  }
  syncPlaceResumes();
  if (background && !isRailOpen()) {
    deferredRailDraw = true;
    return;
  }
  const host = document.getElementById('rail-here');
  if (!host) {
    syncRailState();
    return;
  }
  if (background && isRailInteractionBusy(host)) {
    deferredRailDraw = true;
    return;
  }
  deferredRailDraw = false;
  drawingRail = true;
  if (!background) closeActiveNotesLeaf();
  try {
    syncRailState();
    if (!isLeft()) return;
    if (background && !isRailOpen()) {
      deferredRailDraw = true;
      return;
    }
    const surface = state.route?.surface || 'library';
    if (surface === 'human-memory') {
      releaseStudioDrawer();
      host.classList.remove('is-studio');
      if (isFolded()) {
        releaseNotesCol();
        drawNotesPeekRail(host);
        return;
      }
      // Notes adopts its live .nt-col into #rail-here via adoptNotesCol when docked.
      const existing = document.querySelector('#main .nts > .nt-col');
      if (existing) adoptNotesCol(existing);
      return;
    }
    releaseNotesCol();
    if (surface !== 'library') releaseLibraryAdd();
    if (surface !== 'graph') releaseGraphFoot();
    const seq = ++contextSeq;
    if (!['studio', 'sources', 'questions', 'export', 'bring-in'].includes(surface)) {
      releaseStudioDrawer();
      host.classList.remove('is-studio');
    }
    if (surface === 'library' || surface === 'your-reading') drawLibraryRail(host);
    else if (surface === 'reader') drawReaderRail(host, seq);
    else if (['studio', 'sources', 'questions', 'export', 'bring-in'].includes(surface)) drawStudioRail(host, seq);
    else if (surface === 'graph') drawGraphRail(host);
    else if (surface === 'settings') drawSettingsRail(host);
    else if (surface === 'morning') drawMorningRail(host);
    else redrawRail(host, [], { force: true });
    if (isRailOpen()) {
      revealActiveInRail(host);
      requestAnimationFrame(() => revealActiveInRail(host));
      queueRailFace();
    }
  } finally {
    drawingRail = false;
  }
}

// ---------- Wiring ----------
export function initRail() {
  if (wired) return;
  wired = true;
  refreshZoom();
  userFolded = Boolean(store.get(KEY_FOLDED, false));
  readerRailOpen = Boolean(store.get(KEY_PIN_READER, false));
  studioRailOpen = Boolean(store.get(KEY_PIN_WRITING, false));
  const head = document.getElementById('head');
  const foldBtn = document.getElementById('rail-fold');
  const edgeBtn = document.getElementById('rail-edge');

  if (foldBtn) {
    foldBtn.onclick = (e) => {
      e.stopPropagation();
      cancelEdgeWait();
      clearTimeout(leaveTimer);
      leaveTimer = 0;
      cancelAnimationFrame(railWakeRaf);
      railWakeRaf = 0;
      railDownWhileAway = false;
      if (!peeking) openedFrom = foldBtn;
      if (!isFolded()) {
        toggleFold(true);
      } else if (peeking && peekHold) {
        setPeek(false, { immediate: true });
        markClosedByHand();
        announce('Navigation hidden');
      } else if ((isReaderSurface() || isStudioWriting()) && !peeking) {
        setPeek(true);
        announce('Navigation shown');
      } else {
        keepRailOpen();
      }
    };
  }

  // Quiet right-edge resize (drag or Left/Right arrow keys when focused; double-click or Home resets to default).
  let resizeHandle = document.getElementById('rail-resize');
  if (head && !resizeHandle) {
    resizeHandle = h('div', {
      id: 'rail-resize',
      role: 'separator',
      'aria-orientation': 'vertical',
      'aria-label': 'Resize navigation',
      tabindex: '0',
      'aria-valuemin': String(RAIL_MIN_W),
      'aria-valuemax': String(RAIL_MAX_W),
      'aria-valuenow': String(RAIL_DEF_W),
      title: 'Drag to resize, double-click to reset',
    });
    head.append(resizeHandle);
  }
  const clampRailW = (w) => {
    const lo = minHeadWidth();
    resizeHandle?.setAttribute('aria-valuemin', String(lo));
    const hi = Math.max(lo, Math.min(RAIL_MAX_W, Math.round(innerWidth * 0.45)));
    return Math.round(Math.max(lo, Math.min(hi, w)));
  };
  savedRailW = Number(store.get(KEY_WIDTH, 0)) || 0;
  function applyRailWidth(w, { save = false, notify = false } = {}) {
    const html = document.documentElement;
    if (!w) {
      savedRailW = 0;
      html.style.removeProperty('--rail-w');
      delete html.dataset.railNarrow;
      resizeHandle?.setAttribute('aria-valuenow', String(Math.round(head?.getBoundingClientRect().width || RAIL_DEF_W)));
      if (save) store.set(KEY_WIDTH, null);
    } else {
      const clamped = clampRailW(w);
      savedRailW = clamped;
      html.style.setProperty('--rail-w', clamped + 'px');
      if (clamped < 252) html.dataset.railNarrow = 'true';
      else delete html.dataset.railNarrow;
      resizeHandle?.setAttribute('aria-valuenow', String(clamped));
      if (save) store.set(KEY_WIDTH, clamped);
    }
    if (isRailOpen()) queueRailFace();
    if (isRailFloating()) syncFootOcclusion();
    if (notify) requestAnimationFrame(() => dispatchEvent(new Event('resize')));
  }
  if (savedRailW >= RAIL_MIN_W) applyRailWidth(savedRailW);
  if (resizeHandle) {
    let dragging = false;
    let moved = false;
    let startX = 0;
    resizeHandle.addEventListener('pointerdown', (e) => {
      if (e.button !== 0 || !isLeft()) return;
      e.preventDefault();
      e.stopPropagation();
      dragging = true;
      moved = false;
      startX = e.clientX;
      resizeHandle.classList.add('resizing');
      document.documentElement.classList.add('rail-resizing');
      try { resizeHandle.setPointerCapture(e.pointerId); } catch {}
    });
    resizeHandle.addEventListener('pointermove', (e) => {
      if (!dragging) return;
      if (!moved && Math.abs(e.clientX - startX) <= 2) return;
      moved = true;
      applyRailWidth(e.clientX);
    });
    const endResize = (e) => {
      if (!dragging) return;
      dragging = false;
      resizeHandle.classList.remove('resizing');
      document.documentElement.classList.remove('rail-resizing');
      try { resizeHandle.releasePointerCapture(e.pointerId); } catch {}
      if (moved) {
        applyRailWidth(e.clientX, { save: true, notify: true });
        if (isFolded() && peeking && canDockKeep()) keepRailOpen();
      }
    };
    resizeHandle.addEventListener('pointerup', endResize);
    resizeHandle.addEventListener('pointercancel', () => {
      if (!dragging) return;
      dragging = false;
      resizeHandle.classList.remove('resizing');
      document.documentElement.classList.remove('rail-resizing');
    });
    resizeHandle.addEventListener('dblclick', (e) => {
      e.preventDefault();
      e.stopPropagation();
      applyRailWidth(0, { save: true, notify: true });
    });
    resizeHandle.addEventListener('keydown', (e) => {
      if (!isLeft()) return;
      const cur = Math.round(head.getBoundingClientRect().width || savedRailW || RAIL_DEF_W);
      const step = e.shiftKey ? 40 : 16;
      if (e.key === 'ArrowRight') { e.preventDefault(); applyRailWidth(cur + step, { save: true, notify: true }); }
      else if (e.key === 'ArrowLeft') { e.preventDefault(); applyRailWidth(cur - step, { save: true, notify: true }); }
      else if (e.key === 'Home') { e.preventDefault(); applyRailWidth(0, { save: true, notify: true }); }
    });
    addEventListener('resize', () => {
      if (savedRailW >= RAIL_MIN_W && isLeft()) applyRailWidth(savedRailW);
    });
  }
  if (edgeBtn) {
    edgeBtn.onclick = (e) => {
      e.stopPropagation();
      clearTimeout(enterTimer);
      enterTimer = 0;
      cancelAnimationFrame(railWakeRaf);
      railWakeRaf = 0;
      railDownWhileAway = false;
      if (document.documentElement.classList.contains('book-pages') && !readerRailOpen) {
        setPeek(true, { hold: true });
        document.getElementById('places')?.querySelector('a')?.focus({ preventScroll: true });
        announce('Navigation shown');
      } else {
        toggleFold(false);
      }
    };
  }

  function isHardBusyReading(forBookStrip = false) {
    if (document.body.classList.contains('in-pharos')) return true;
    if (pointerDown) return true;
    if (document.querySelector(forBookStrip ? '.selbar:not([hidden]), .near-plate:not([hidden])' : '.leaf-stage.active, .selbar:not([hidden]), .near-plate:not([hidden])')) return true;
    return false;
  }

  function readingCooldownMs(forBookStrip = false) {
    const now = Date.now();
    let wait = Math.max(0, 300 - (now - lastReleaseAt), 600 - (now - lastSelAt));
    if (!forBookStrip) wait = Math.max(wait, 400 - (now - lastTurnAt));
    return wait;
  }

  function isBusyReading(forBookStrip = false) {
    return isHardBusyReading(forBookStrip) || readingCooldownMs(forBookStrip) > 0;
  }

  function armUnlockCheck(delayMs, opts = {}) {
    clearTimeout(unlockTimer);
    unlockTimer = setTimeout(() => {
      unlockTimer = 0;
      checkLeaveAfterUnlock(opts);
    }, Math.max(40, delayMs));
  }

  function checkLeaveAfterUnlock({ fromFocusOut = false, ignoreLinkFocus = false, afterDrag = false } = {}) {
    if (!peeking || peekHold) return;
    const corner = document.getElementById('rail-corner');
    const r = head.getBoundingClientRect();
    const hovered = head.matches(':hover') || Boolean(corner?.matches(':hover'));
    const pointerInside = afterDrag
      ? (lastDragX >= 0
        ? (lastDragX <= r.right + BORDER_BUFFER_PX && lastDragY >= r.top && lastDragY <= r.bottom)
        : hovered)
      : (lastMouseX >= 0
        ? (lastMouseX <= r.right + BORDER_BUFFER_PX && lastMouseY >= r.top && lastMouseY <= r.bottom)
        : hovered);
    if (pointerInside && !afterPlacePending && !fromFocusOut) return;
    if (pointerInside && fromFocusOut && hovered) return;
    const skipFocus = Boolean(ignoreLinkFocus || afterPlacePending);
    const rem = barUseRemainingMs({ ignoreLinkFocus: skipFocus });
    if (rem === 0) {
      leaveDeferred = false;
      const refX = afterDrag && lastDragX >= 0 ? lastDragX : lastMouseX;
      const delay = afterPlacePending
        ? 120
        : (refX >= 0 && refX <= r.right + WIDE_MARGIN_PX ? LEAVE_MARGIN_MS : LEAVE_FAR_MS);
      scheduleLeave(delay, { fromPlace: skipFocus });
    } else if (Number.isFinite(rem)) {
      leaveDeferred = false;
      scheduleLeave(Math.max(60, rem + 20), { fromPlace: skipFocus });
    } else {
      leaveDeferred = true;
    }
  }

  // Hover left edge (or the unfold sign) to float the bar softly after a deliberate rest;
  // stays through a wide margin + ~500ms grace, a slanted safe-triangle corridor toward it,
  // and any active use (typing, scrolling, open menu, dragging, mouse held down, redraws);
  // turns round smoothly from mid-hide if the pointer comes back while it is leaving.
  const handlePointerMove = (clientX, clientY, buttons, target) => {
    const now = performance.now();
    const prevX = lastMouseX;
    const movedPx = lastMouseX >= 0 ? Math.abs(clientX - lastMouseX) + Math.abs(clientY - lastMouseY) : Infinity;
    if (movedPx <= 2) return;
    lastMouseX = clientX;
    lastMouseY = clientY;
    pointerTrail.push({ x: clientX, y: clientY, t: now });
    if (pointerTrail.length > 12) pointerTrail.shift();

    const corner = document.getElementById('rail-corner');
    if (onWays && !head.contains(target) && !corner?.contains(target)) { onWays = false; onWaysNav = false; }
    if (!isLeft() || !isFolded()) { restAfterTurn = null; restAfterPlace = null; waitLeaveEdge = false; return; }
    if (peeking && edgeGuard) {
      const edgeOut = Math.max(14, Math.round(14 * currentZoom()));
      const movedFar = !peekOrigin || Math.hypot(clientX - peekOrigin.x, clientY - peekOrigin.y) > 10;
      if (clientX > edgeOut || movedFar) edgeGuard = false;
    }
    if (waitLeaveEdge) {
      cancelEdgeWait();
      if (!inEdgeExitZone(clientX, clientY)) {
        waitLeaveEdge = false;
        restAfterPlace = null;
      } else {
        return;
      }
    }
    if (restAfterTurn) {
      if (Math.hypot(clientX - restAfterTurn.x, clientY - restAfterTurn.y) < 12) return;
      restAfterTurn = null;
    }
    if (restAfterPlace) {
      if (Math.hypot(clientX - restAfterPlace.x, clientY - restAfterPlace.y) < 16) return;
      restAfterPlace = null;
    }

    const pNow = { x: clientX, y: clientY, t: now };
    // Mid-hide reversal: if the pointer comes back onto or toward the bar while it is still gliding away,
    // turn it round immediately from its current position (no jump, no second start).
    if (!peeking && Date.now() < railClosingUntil && !buttons && !(prevX >= 0 && clientX > prevX) && !isBusyReading(document.documentElement.classList.contains('book-pages'))) {
      const onEdge = Boolean(target?.closest?.('#rail-edge, #rail-corner'));
      const liveR = head.getBoundingClientRect();
      if (!onEdge && liveR.right > 2 && (clientX <= liveR.right + BORDER_BUFFER_PX || isHeadingTowardBar(pNow, liveR))) {
        setPeek(true);
        return;
      }
    }

    const bookPages = document.documentElement.classList.contains('book-pages');
    if (isOnEdgeCue(clientX, clientY) && !buttons && !isHardBusyReading(bookPages)) {
      clearTimeout(leaveTimer);
      leaveTimer = 0;
      if (!peeking) {
        const moved = edgeX < 0 || Math.hypot(clientX - edgeX, clientY - edgeY) > EDGE_MOVE_TOL;
        if (!enterTimer || moved) {
          edgeX = clientX;
          edgeY = clientY;
          clearTimeout(enterTimer);
          const delay = Math.max(EDGE_REST_MS, readingCooldownMs(bookPages) + 16);
          enterTimer = setTimeout(() => {
            enterTimer = 0;
            if (isLeft() && isFolded() && !peeking && !isBusyReading(bookPages) && isOnEdgeCue(lastMouseX, lastMouseY)) {
              setPeek(true, { fromEdge: true });
            }
          }, delay);
        }
      }
      return;
    }
    cancelEdgeWait();

    if (peeking) {
      if (afterPlacePending) {
        // User clicked a place and is leaving the bar; let the soft post-place grace complete unless they deliberately move to another row.
        const r = head.getBoundingClientRect();
        if (clientX <= r.right && clientY >= r.top && clientY <= r.bottom) {
          afterPlacePending = false;
          clearTimeout(leaveTimer);
          leaveTimer = 0;
        }
        return;
      }
      const r = head.getBoundingClientRect();
      if (clientX <= r.right + BORDER_BUFFER_PX) {
        clearTimeout(leaveTimer);
        leaveTimer = 0;
        leaveDeferred = false;
        return;
      }
      if (peekHold) return;
      if (isHeadingTowardBar(pNow, r)) {
        // Slanted or straight path heading back toward the bar: keep open and refresh grace in case the pointer stops mid-way.
        scheduleLeave(LEAVE_MARGIN_MS);
        return;
      }
      const inWideMargin = clientX <= r.right + WIDE_MARGIN_PX;
      const baseDelay = inWideMargin ? LEAVE_MARGIN_MS : LEAVE_FAR_MS;
      const rem = barUseRemainingMs({ ignoreLinkFocus: afterPlacePending });
      if (rem > 0) {
        if (Number.isFinite(rem)) {
          if (!leaveTimer) scheduleLeave(Math.max(baseDelay, rem + 20));
        } else {
          leaveDeferred = true;
          clearTimeout(leaveTimer);
          leaveTimer = 0;
        }
        return;
      }
      if (!leaveTimer) scheduleLeave(baseDelay);
    }
  };
  document.addEventListener('mousemove', (e) => {
    handlePointerMove(e.clientX, e.clientY, e.buttons, e.target);
  }, { passive: true });

  // Bridge pointer events from same-origin Graph iframes so slow approaches and 150ms leave-and-return work identically to other places.
  const bridgedFrameDocs = new WeakSet();
  const watchedFrames = new WeakSet();
  const bridgeIframe = (frame) => {
    if (!frame || frame.tagName !== 'IFRAME') return false;
    if (!watchedFrames.has(frame)) {
      watchedFrames.add(frame);
      frame.addEventListener('load', () => bridgeIframe(frame));
    }
    let doc = null;
    try { doc = frame.contentDocument; } catch { return false; }
    if (!doc || !doc.documentElement) return false;
    if (bridgedFrameDocs.has(doc)) return true;
    bridgedFrameDocs.add(doc);
    doc.addEventListener('mousemove', (e) => {
      if (!isLeft() || !isFolded()) return;
      const fr = frame.getBoundingClientRect();
      if (fr.width <= 0 || fr.height <= 0) return;
      handlePointerMove(fr.left + e.clientX, fr.top + e.clientY, e.buttons, frame);
    }, { passive: true });
    doc.addEventListener('dragover', (e) => {
      if (!railDragging) return;
      const fr = frame.getBoundingClientRect();
      if (fr.width <= 0 || fr.height <= 0) return;
      if (e.clientX || e.clientY) {
        lastDragX = fr.left + e.clientX;
        lastDragY = fr.top + e.clientY;
        lastMouseX = lastDragX;
        lastMouseY = lastDragY;
      }
    }, true);
    doc.addEventListener('pointerdown', () => {
      pointerDown = true;
      railPointerDown = false;
      cancelEdgeWait();
      if (isLeft() && peeking && !peekHold) setPeek(false);
    }, true);
    doc.addEventListener('pointerup', () => { pointerDown = false; }, true);
    return true;
  };
  document.addEventListener('load', (e) => {
    if (e.target?.tagName === 'IFRAME') bridgeIframe(e.target);
  }, true);
  on('route', () => {
    for (const f of document.querySelectorAll('iframe.graph-frame')) bridgeIframe(f);
  });
  on('graph:orphans', () => {
    if (isLeft() && state.route?.surface === 'graph') drawRailContext();
  });

  document.documentElement.addEventListener('mouseleave', (e) => {
    cancelEdgeWait();
    if (!isLeft() || !peeking || peekHold) return;
    const r = head.getBoundingClientRect();
    // Exiting past the bar's right/top/bottom edge schedules soft grace; bumping the screen's left wall keeps it open.
    if (e.clientX > r.right || e.clientY <= 0 || e.clientY >= innerHeight) {
      const rem = barUseRemainingMs({ ignoreLinkFocus: afterPlacePending });
      if (rem === 0) scheduleLeave(LEAVE_FAR_MS);
      else if (Number.isFinite(rem)) scheduleLeave(Math.max(LEAVE_FAR_MS, rem + 20));
      else leaveDeferred = true;
    }
  });
  document.addEventListener('mouseover', (e) => {
    if (e.target?.tagName !== 'IFRAME') return;
    const bridged = bridgeIframe(e.target);
    if (!isLeft() || !peeking || peekHold) return;
    onWays = false;
    if (bridged) {
      handlePointerMove(e.clientX, e.clientY, e.buttons, e.target);
      return;
    }
    const rem = barUseRemainingMs({ ignoreLinkFocus: afterPlacePending });
    if (rem === 0) scheduleLeave(LEAVE_FAR_MS);
    else if (Number.isFinite(rem)) scheduleLeave(Math.max(LEAVE_FAR_MS, rem + 20));
    else leaveDeferred = true;
  }, { passive: true });

  // Active-use locks inside #head: scrolling, typing, dragging rows, opening folders / redraws.
  head.addEventListener('scroll', () => {
    if (!isLeft() || !peeking || programmaticScroll || afterPlacePending || drawingRail) return;
    lastRailScrollAt = Date.now();
    clearTimeout(leaveTimer);
    leaveTimer = 0;
    armUnlockCheck(920);
  }, { capture: true, passive: true });
  head.addEventListener('wheel', () => {
    if (!isLeft() || !peeking) return;
    lastRailScrollAt = Date.now();
    clearTimeout(leaveTimer);
    leaveTimer = 0;
    armUnlockCheck(920);
  }, { capture: true, passive: true });
  head.addEventListener('input', () => {
    if (!isLeft() || !peeking) return;
    railBusyUntil = Date.now() + 900;
    clearTimeout(leaveTimer);
    leaveTimer = 0;
    armUnlockCheck(920);
  }, true);
  head.addEventListener('dragstart', () => {
    if (!isLeft()) return;
    railDragging = true;
    lastDragX = -1;
    lastDragY = -1;
    clearTimeout(leaveTimer);
    leaveTimer = 0;
  }, true);
  const endRailDrag = ({ immediate = false, event = null, fromNotes = false, isDragEnd = false } = {}) => {
    const had = railDragging || fromNotes;
    railDragging = false;
    pointerDown = false;
    railPointerDown = false;
    // Never overwrite real dragover/drop coordinates with Chromium's cancelled-dragend coordinates (which revert to drag start inside #head).
    if (event && (event.clientX || event.clientY) && (!isDragEnd || lastDragX < 0)) {
      lastDragX = event.clientX;
      lastDragY = event.clientY;
      lastMouseX = event.clientX;
      lastMouseY = event.clientY;
    }
    if (!had && !deferredRailDraw) return;
    const headR = head.getBoundingClientRect();
    const droppedFar = lastDragX >= 0 && lastDragX > headR.right + WIDE_MARGIN_PX;
    if (had) {
      railBusyUntil = (immediate || droppedFar) ? 0 : Date.now() + 400;
    }
    requestAnimationFrame(() => {
      if (deferredRailDraw && !isRailInteractionBusy()) {
        deferredRailDraw = false;
        drawRailContext({ background: true });
      }
      if (had) {
        if (immediate || droppedFar) checkLeaveAfterUnlock({ ignoreLinkFocus: true, afterDrag: true });
        else armUnlockCheck(420, { ignoreLinkFocus: true, afterDrag: true });
      }
    });
  };
  document.addEventListener('dragover', (e) => {
    if (!railDragging) return;
    if (e.clientX || e.clientY) {
      lastDragX = e.clientX;
      lastDragY = e.clientY;
      lastMouseX = e.clientX;
      lastMouseY = e.clientY;
    }
  }, true);
  document.addEventListener('dragend', (e) => endRailDrag({ event: e, isDragEnd: true }), true);
  document.addEventListener('drop', (e) => endRailDrag({ event: e }), true);
  const onIdleMoveEndDrag = (e) => { if (railDragging && e.buttons === 0) endRailDrag({ immediate: true }); };
  document.addEventListener('pointermove', onIdleMoveEndDrag, true);
  document.addEventListener('mousemove', onIdleMoveEndDrag, true);
  document.addEventListener('pointerup', (e) => { if (railDragging) endRailDrag({ immediate: true, event: e }); }, true);
  document.addEventListener('mouseup', (e) => {
    if (railPointerDown) onPointerRelease();
    if (railDragging) endRailDrag({ immediate: true, event: e });
  }, true);
  document.addEventListener('keydown', (e) => { if (railDragging && e.key === 'Escape') endRailDrag({ immediate: true }); }, true);
  window.addEventListener('blur', () => { if (railDragging) endRailDrag({ immediate: true }); });
  on('notes:dragend', () => endRailDrag({ immediate: true, fromNotes: true }));
  head.addEventListener('click', (e) => {
    if (!isLeft() || !peeking || swallowHeadClick || afterPlacePending) return;
    if (e.button || e.ctrlKey || e.metaKey || e.altKey || e.shiftKey) return;
    if (e.target?.closest?.('#to-search, #ask')) {
      queueMicrotask(() => { if (peeking) setPeek(false, { immediate: true }); });
    }
  }, { capture: true });
  head.addEventListener('click', (e) => {
    if (!isLeft() || !peeking || swallowHeadClick || afterPlacePending) return;
    if (e.button || e.ctrlKey || e.metaKey || e.altKey || e.shiftKey) return;
    if (e.target?.closest?.('#rail-fold, #back, #forward, #open-finder, #to-search, #ask')) return;
    const onPlaceLink = Boolean(e.target?.closest?.('#places a[href], #places .rail-fill'));
    const dest = onPlaceLink || (!e.defaultPrevented && Boolean(e.target?.closest?.('a[href]:not(.nc-dir), #rail-here .rh-ch, #rail-here .pp-row:is(.chapter, .scene, .head)')));
    if (dest) {
      leaveAfterPlace();
      return;
    }
    // Non-navigation press inside the floating bar (folder toggle, tab, Shelf/Order, etc.) keeps it steady through any redraw.
    railBusyUntil = Date.now() + 700;
    clearTimeout(leaveTimer);
    leaveTimer = 0;
    armUnlockCheck(720);
  });

  // Track pointer drags, page turns, and word marking so hover-peek never interrupts them.
  document.addEventListener('pointerdown', (e) => {
    const corner = document.getElementById('rail-corner');
    if (e.pointerType !== 'touch' && (e.clientX || e.clientY)) {
      lastMouseX = e.clientX;
      lastMouseY = e.clientY;
    }
    pointerDown = true;
    railPointerDown = Boolean(head.contains(e.target) || corner?.contains(e.target));
    if (railPointerDown) menuOpenedByPointer = true;
    onWays = Boolean(e.button === 0 && e.pointerType !== 'touch' && e.target?.closest?.('#back, #forward'));
    onWaysNav = onWays;
    cancelEdgeWait();
    railDismissedClick = false;
    swallowHeadClick = false;
    const onEdge = Boolean(e.target?.closest?.('#rail-edge'));
    if (onEdge) {
      cancelAnimationFrame(railWakeRaf);
      railWakeRaf = 0;
      railDownWhileAway = false;
      return;
    }
    if (corner?.contains(e.target)) {
      clearTimeout(leaveTimer);
      leaveTimer = 0;
      return;
    }
    const bookPages = isLeft() && isFolded() && document.documentElement.classList.contains('book-pages');
    railDownWhileAway = Boolean(bookPages && !peeking && e.button === 0 && inHandleBand(e.clientY) && e.clientX <= handleBandW() && !e.target?.closest?.('#finder, .menu, .ask-box, .dl-dock, .near-plate, .page-panel, .type-line, .goto-line, .word-leaf'));
    if (railDownWhileAway) {
      cancelAnimationFrame(railWakeRaf);
      railWakeRaf = requestAnimationFrame(() => { railWakeRaf = 0; setPeek(true, { hold: true }); });
      return;
    }
    if (e.target?.closest?.('.leaf-stage, .reading-body, .page.reading')) lastTurnAt = Date.now();
    if (!isLeft() || !peeking) return;
    if (head.contains(e.target) || e.target === edgeBtn) {
      clearTimeout(leaveTimer);
      leaveTimer = 0;
      const onBarButton = Boolean(e.target?.closest?.('#ways, #back, #rail-fold, #places a, #places button, #tools button, #tools a'));
      const atEdge = e.clientX <= Math.max(8, Math.round(8 * currentZoom())) && !onBarButton;
      if (e.button === 0 && !peekHold && !onBarButton && (edgeGuard || atEdge)) {
        swallowHeadClick = true;
        e.preventDefault();
        e.stopImmediatePropagation();
        if (document.documentElement.classList.contains('book-pages')) {
          setPeek(true, { hold: true });
        } else {
          keepRailOpen();
        }
      }
      return;
    }
    if (e.target?.closest?.('[role="menu"], .menu, .menu-list, .rh-notes-leaf')) return;
    // Keep .read-foot buttons steady between pointerdown and click so every foot action stays pressable while peeking.
    if (e.target?.closest?.('.read-foot')) {
      dismissPeekOnUp = true;
      return;
    }
    if (document.body.classList.contains('book-away')) railDismissedEvent = e;
    if (document.documentElement.classList.contains('book-pages')) railDismissedClick = true;
    setPeek(false, { immediate: true });
    markClosedByHand();
  }, true);
  // Keep an unseen left-strip tap from moving focus onto the underlying .turner button
  // when a slow frame lets railWakeRaf open the bar before synthetic mousedown arrives.
  document.addEventListener('mousedown', (e) => {
    if (railDownWhileAway && e.target?.closest?.('.turner')) e.preventDefault();
  }, true);
  document.addEventListener('click', (e) => {
    if (swallowHeadClick) {
      swallowHeadClick = false;
      e.preventDefault();
      e.stopImmediatePropagation();
      return;
    }
    if (railDismissedClick) {
      railDismissedClick = false;
      if (e.target?.closest?.('.turner')) {
        e.preventDefault();
        e.stopImmediatePropagation();
        return;
      }
    }
    if (!railDownWhileAway) return;
    railDownWhileAway = false;
    if (e.target?.closest?.('#head, #rail-edge, .turner')) {
      e.preventDefault();
      e.stopImmediatePropagation();
    }
  }, true);
  const onPointerRelease = () => {
    const wasRailDown = railPointerDown;
    pointerDown = false;
    railPointerDown = false;
    lastReleaseAt = Date.now();
    cancelEdgeWait();
    if (dismissPeekOnUp) {
      dismissPeekOnUp = false;
      setTimeout(() => {
        if (peeking) {
          setPeek(false, { immediate: true });
          markClosedByHand();
        }
      }, 0);
      return;
    }
    if (wasRailDown && peeking && !peekHold) {
      armUnlockCheck(40, { ignoreLinkFocus: true });
    }
  };
  document.addEventListener('pointerup', onPointerRelease, true);
  document.addEventListener('pointercancel', onPointerRelease, true);
  document.addEventListener('keydown', (e) => {
    if (e.key === 'Escape' || /^(Shift|Control|Alt|Meta|AltGraph)$/.test(e.key)) return;
    const corner = document.getElementById('rail-corner');
    if (head.contains(e.target) || corner?.contains(e.target)) menuOpenedByPointer = false;
  }, true);
  document.addEventListener('selectionchange', () => {
    const sel = window.getSelection?.();
    if (sel && !sel.isCollapsed && sel.anchorNode) {
      const el = sel.anchorNode.nodeType === 1 ? sel.anchorNode : sel.anchorNode.parentElement;
      if (el?.closest?.('.column, .cm-content')) {
        lastSelAt = Date.now();
        cancelEdgeWait();
      }
    }
  });
  document.addEventListener('wheel', (e) => {
    if (isLeft() && isFolded() && e.target?.closest?.('.reading-body, .page.reading')) {
      lastTurnAt = Date.now();
      restAfterTurn = lastMouseX >= 0 ? { x: lastMouseX, y: lastMouseY } : null;
      cancelEdgeWait();
      if (peeking) setPeek(false, { fromTurn: true });
    }
  }, { passive: true });
  document.addEventListener('keydown', (e) => {
    railDownWhileAway = false;
    railDismissedClick = false;
    if (isLeft() && isFolded() && state.route?.surface === 'reader') {
      if (/^(ArrowLeft|ArrowRight|PageUp|PageDown| )$/.test(e.key)) {
        lastTurnAt = Date.now();
        restAfterTurn = lastMouseX >= 0 ? { x: lastMouseX, y: lastMouseY } : null;
        cancelEdgeWait();
        if (peeking) setPeek(false, { fromTurn: true });
      } else if (peeking && !head.contains(e.target) && !e.ctrlKey && !e.metaKey && !e.altKey && e.key.length === 1) {
        setPeek(false);
      }
    }
  }, { passive: true });

  // Whenever the bar is peeking over the page, anything inside #main (or a dialog/Explain card) taking focus dismisses peek so the bar never covers it.
  // Also drop foot occlusion fade immediately when keyboard focus enters a foot control covered by the floating bar.
  document.addEventListener('focusin', (e) => {
    const footTarget = e.target?.closest?.('.read-foot, .fd-foot, .gfoot');
    if (footTarget && isRailFloating()) {
      const targetRect = e.target.getBoundingClientRect?.();
      const barRight = Math.ceil(head.getBoundingClientRect().width);
      const covered = Boolean(
        e.target?.closest?.('.rail-foot-cut')
        || (barRight > 0 && targetRect && targetRect.width > 0 && targetRect.height > 0 && targetRect.left < barRight)
      );
      syncFootOcclusion();
      if (covered && peeking && !peekHold && !onWays && !railPointerDown) {
        setPeek(false);
        return;
      }
    }
    if (!isLeft() || !peeking || onWays || railPointerDown || railDownWhileAway) return;
    const isOverlayCard = Boolean(e.target?.closest?.('.dlg, .dl-dock, .ex-card, .at-leaf, .thr'));
    if (isOverlayCard) {
      setPeek(false, { immediate: true });
      return;
    }
    if (afterPlacePending) return;
    const main = document.getElementById('main');
    if (e.target && e.target !== main && main?.contains(e.target)) {
      const corner = document.getElementById('rail-corner');
      if (!head.matches(':hover') && !corner?.matches(':hover')) setPeek(false);
    }
  });
  document.addEventListener('focusout', (e) => {
    if (isRailFloating() && e.target?.closest?.('.read-foot, .fd-foot, .gfoot')) {
      requestAnimationFrame(() => { if (isRailFloating()) syncFootOcclusion(); });
    }
  });

  // Keyboard focus entering #head while folded makes the rail visible; leaving #head or #rail-corner re-checks auto-hide.
  const onBarFocusOut = () => {
    if (!isLeft() || !peeking || peekHold) return;
    requestAnimationFrame(() => checkLeaveAfterUnlock({ fromFocusOut: true }));
  };
  head.addEventListener('focusin', () => {
    if (isLeft() && isFolded() && !peeking) setPeek(true);
  });
  head.addEventListener('focusout', onBarFocusOut);
  document.getElementById('rail-corner')?.addEventListener('focusout', onBarFocusOut);

  // Choosing a place from an overlaid bar on a narrow window dismisses the overlay so it does not stay parked over the destination.
  head.addEventListener('click', (e) => {
    if (!isLeft() || !peeking || swallowHeadClick || !isOverlayMode()) return;
    if (e.button || e.ctrlKey || e.metaKey || e.altKey || e.shiftKey) return;
    if (e.target?.closest?.('#rail-fold, #back, #forward, #ask, #open-finder')) return;
    if (e.target?.closest?.('a[href], #places .rail-fill')) {
      setTimeout(() => { if (peeking && isOverlayMode()) setPeek(false); }, 0);
    }
  });

  // The bar waits under the pointer after Back or Forward only until you go on by keyboard (including chords like Ctrl+End, Ctrl+Z, Alt+Left, and AltGr). What you write in the page is never under it.
  document.addEventListener('keydown', (e) => {
    if (!onWays || /^(Shift|Control|Alt|Meta|AltGraph)$/.test(e.key)) return;
    const isAltGr = e.ctrlKey && e.altKey;
    const isRailKey = !isAltGr && (e.key === '\\' || e.code === 'Backslash') && (e.ctrlKey || e.metaKey || e.altKey);
    if (e.key === 'Escape' || isRailKey) { onWays = false; onWaysNav = false; return; }
    const onWaysBtn = Boolean(e.target?.closest?.('#back, #forward'));
    if (onWaysBtn && /^(Enter| |Tab)$/.test(e.key) && !e.ctrlKey && !e.metaKey && !e.altKey) return;
    onWays = false;
    onWaysNav = false;
    if (peeking && isLeft() && isFolded() && !head.contains(e.target)) setPeek(false);
  }, true);

  /* Open over the page, the bar is the next thing after its own buttons: Tab walks from them into it and on to the page,
     which puts it away. The page behind it is not walked while it stands. */
  document.addEventListener('keydown', (e) => {
    if (e.key !== 'Tab' || e.ctrlKey || e.metaKey || e.altKey || !isLeft() || !isFolded() || !peeking || menuOpen()) return;
    const seen = (box) => [...(box?.querySelectorAll('a[href], button, input, select, textarea, [tabindex]') || [])]
      .filter((el) => el.tabIndex >= 0 && !el.disabled && !el.closest('[inert], [hidden]') && el.getClientRects().length);
    const top = seen(document.getElementById('rail-corner')), bar = seen(head);
    if (!top.length || !bar.length) return;
    const at = document.activeElement;
    let to = null;
    if (!e.shiftKey && at === top.at(-1)) to = bar[0];
    else if (e.shiftKey && at === bar[0]) to = top.at(-1);
    else if (e.shiftKey && at === top[0]) {
      setPeek(false, { immediate: true, keepCorner: true });
      return;
    }
    else if (!e.shiftKey && at === bar.at(-1)) {
      setPeek(false, { immediate: true });
      to = document.getElementById('main');
    }
    if (!to) return;
    e.preventDefault();
    to.focus({ preventScroll: true });
  }, true);

  // Escape dismisses a peeking bar before underlying page handlers (e.g. Reader book-away) consume it.
  document.addEventListener('keydown', (e) => {
    if (e.key === 'Escape' && isLeft() && peeking && !e.defaultPrevented && !menuOpen() && !document.querySelector('#finder:not([hidden])')) {
      if (!e.target?.matches?.('input, textarea, select')) {
        e.preventDefault();
        e.stopImmediatePropagation();
        const returnTo = openedFrom;
        setPeek(false, { immediate: true });
        markClosedByHand();
        const back = returnTo?.isConnected && returnTo !== document.body && !returnTo.closest('[inert], [hidden]') ? returnTo : document.getElementById('main');
        back?.focus({ preventScroll: true });
      }
    }
  }, true);

  // Watch html/body class transitions (full-book, only-page, graph-wide, chrome-quiet, desktop-fullscreen) and theme/light swaps.
  const syncSoon = () => {
    syncRailState();
    if (isRailOpen()) {
      requestAnimationFrame(() => syncRailFades());
      queueRailFace();
    }
  };
  new MutationObserver(syncSoon).observe(document.documentElement, { attributes: true, attributeFilter: ['class', 'data-theme', 'data-light'] });
  new MutationObserver(() => {
    if ((textZoom() || 1) !== cachedZoom) {
      refreshZoom();
      syncSoon();
    }
  }).observe(document.documentElement, { attributes: true, attributeFilter: ['style'] });
  new MutationObserver(syncSoon).observe(document.body, { attributes: true, attributeFilter: ['class'] });
  addEventListener('resize', () => { refreshZoom(); syncSoon(); }, { passive: true });
  on('route', () => { refreshZoom(); if (isRailOpen()) queueRailFace(); if (isRailFloating()) syncFootOcclusion(); });
  on('search:open', () => { if (peeking) setPeek(false, { immediate: true }); });
  on('theme', () => { refreshZoom(); warmRailFace(); if (isRailOpen()) { revealActiveInRail(); queueRailFace(); } if (isRailFloating()) syncFootOcclusion(); });
  document.fonts?.ready?.then(() => { if (isLeft() && isRailOpen()) { revealActiveInRail(); queueRailFace(); if (isRailFloating()) syncFootOcclusion(); } });
  const railHere = document.getElementById('rail-here');
  if (railHere) {
    railHere.addEventListener('scroll', (e) => {
      if (e.target?.matches?.(RAIL_SCROLLERS)) updateFade(e.target);
    }, { capture: true, passive: true });
    let fadeFrame = 0;
    const queueFades = () => {
      if (fadeFrame || !isRailOpen()) return;
      fadeFrame = requestAnimationFrame(() => { fadeFrame = 0; syncRailFades(railHere); });
    };
    railHere.addEventListener('focusout', () => {
      if (!deferredRailDraw) return;
      requestAnimationFrame(() => {
        if (deferredRailDraw && !isRailInteractionBusy(railHere)) {
          deferredRailDraw = false;
          drawRailContext({ background: true });
        }
      });
    });
    new MutationObserver((records) => {
      if (records.some((r) => r.type === 'childList'
        || (r.target.classList?.contains('pp-toc') && (r.oldValue || '').split(/\s+/).includes('scroll-end') !== r.target.classList.contains('scroll-end')))) {
        queueFades();
      }
    }).observe(railHere, { childList: true, subtree: true, attributes: true, attributeFilter: ['class'], attributeOldValue: true });
    new ResizeObserver(queueFades).observe(railHere);
  }

  on('menu:shut', () => {
    const byPointer = menuOpenedByPointer;
    menuOpenedByPointer = false;
    requestAnimationFrame(() => {
      if (deferredRailDraw && !isRailInteractionBusy()) {
        deferredRailDraw = false;
        drawRailContext({ background: true });
      }
      checkLeaveAfterUnlock({ ignoreLinkFocus: byPointer });
    });
  });
  on('studio:drawer', (drawer) => {
    if (!isLeft()) return;
    if (drawer && state.route?.surface === 'studio') drawRailContext();
    else releaseStudioDrawer();
  });
  on('studio:project', () => {
    if (isLeft() && state.route?.surface === 'studio') drawRailContext();
  });
  on('manuscripts:changed', () => {
    if (!isLeft()) return;
    syncPlaceResumes();
    if (state.route?.surface !== 'studio') return;
    const host = document.getElementById('rail-here');
    const slot = host?.querySelector('.rh-studio-drawer');
    if (adoptedStudioDrawer && slot?.dataset?.ms === activeManuscriptForStudio()?.id && slot.contains(adoptedStudioDrawer.el)) {
      addLetters(host, activeManuscriptForStudio());
      return;
    }
    drawRailContext({ background: true });
  });
  on('notes:changed', () => {
    anyFolderNotes = null;
    invalidateLastNote();
    if (isLeft()) syncPlaceResumes({ forceNotes: true });
  });
  on('notes:place', () => {
    if (!isLeft()) return;
    syncPlaceResumes();
    if (state.route?.surface === 'morning') drawRailContext({ background: true });
  });
  on('state:changed', () => {
    if (!lastNoteKnown()) invalidateLastNote();
    if (!isLeft()) return;
    syncPlaceResumes();
    if (state.route?.surface === 'morning') drawRailContext({ background: true });
  });
  // Every change of a letter is told, also one this window made itself (opening it).
  on('elsewhere', ({ changes }) => {
    for (const id of [...lettersTurn.keys()]) if (!changes || changes.some((c) => c.kind === 'letters' && c.id === id)) askLetters(id);
  });
  // The first words of a blank piece: the list of books here does not have them yet while you write, the server does.
  on('elsewhere', ({ changes }) => {
    const ms = adoptedStudioDrawer && activeManuscriptForStudio();
    const host = document.getElementById('rail-here');
    if (!ms || host?.querySelector('.rh-letters') || !changes?.some((c) => c.kind === 'manuscript' && c.id === ms.id)) return;
    api('GET', `/api/manuscripts/${encodeURIComponent(ms.id)}/gait`).then((got) => {
      if (adoptedStudioDrawer && activeManuscriptForStudio()?.id === ms.id && got?.chapters?.some((c) => c.sentences?.length)) addLetters(host, ms, true);
    }).catch(() => {});
  });
  let elsewhereNotesTimer = 0;
  on('elsewhere', ({ changes, own }) => {
    if (own) return;
    if (!changes || changes.some(c => c.kind === 'note' || c.kind === 'note-doc' || c.kind === 'note-file')) {
      anyFolderNotes = null;
      invalidateLastNote();
      if (!isLeft()) return;
      clearTimeout(elsewhereNotesTimer);
      elsewhereNotesTimer = setTimeout(() => {
        elsewhereNotesTimer = 0;
        syncPlaceResumes({ forceNotes: true });
      }, 450);
    }
  });
  on('highlights:wait', () => {
    if (isLeft() && state.route?.surface === 'library') drawRailContext({ background: true });
  });
  on('import:kept', () => {
    if (isLeft() && state.route?.surface === 'library') drawRailContext({ background: true });
  });
  on('search:visibility', (open) => {
    finderOpen = Boolean(open);
    syncRailState();
  });
  on('archive:changed', () => {
    anyFolderNotes = null;
    studioExtraCache.clear();
    forgetLetters();
    invalidateLastNote();
    if (!isLeft()) return;
    syncPlaceResumes({ forceNotes: true });
    const host = document.getElementById('rail-here');
    const slot = host?.querySelector('.rh-studio-drawer');
    if (adoptedStudioDrawer && slot?.dataset?.ms === activeManuscriptForStudio()?.id && slot.contains(adoptedStudioDrawer.el)) {
      addLetters(host, activeManuscriptForStudio());
      return;
    }
    drawRailContext({ background: true });
  });
  on('archive:named', () => {
    if (!isLeft() || state.route?.surface !== 'reader' || readerTab !== 'contents') return;
    const work = activeWorkForReader();
    if (!work) return;
    const host = document.getElementById('rail-here');
    const curList = host?.querySelector(`.rh-list[data-work="${CSS.escape(work.id)}"]`);
    const rendered = curList ? curList.querySelectorAll('.rh-ch').length : 0;
    const avail = headingsOf(work).length || A.texts.filter(t => t.workId === work.id).length;
    if (avail > rendered) {
      if (!isRailOpen()) deferredRailDraw = true;
      else drawReaderRail(host, ++contextSeq, { preserveAnchor: true });
    }
  });
  on('reader:place', ({ workId, textId, headingIndex, counted } = {}) => {
    if (!isLeft() || state.route?.surface !== 'reader' || readerTab !== 'contents') return;
    if (!isRailOpen()) {
      if (counted) deferredRailDraw = true;
      return;
    }
    const host = document.getElementById('rail-here');
    const list = host?.querySelector('.rh-list[data-work]');
    if (!list || (workId && list.dataset.work !== workId)) return;
    const work = workId ? A.get(workId) : activeWorkForReader();
    if (!work) return;
    const found = headingsOf(work);
    if (found.length) {
      const rows = list.querySelectorAll('.rh-ch[data-heading-idx]');
      if (rows.length !== found.length) {
        drawReaderRail(host, ++contextSeq, { preserveAnchor: true });
        return;
      }
      if (typeof headingIndex === 'number') {
        rows.forEach((row, i) => {
          const on = i === headingIndex;
          row.classList.toggle('on', on);
          if (on) row.setAttribute('aria-current', 'location');
          else row.removeAttribute('aria-current');
        });
        revealActiveInPane(list, '.rh-ch.on');
      }
      if (counted) {
        rows.forEach((row, i) => {
          const hd = found[i];
          const pg = state.place?.pageLabelFor?.({ textId: hd.textId, block: hd.blockId, frac: hd.frac }) || estimatePageAt(work, hd);
          applyChapterBadge(row, pg || '', displayHeadingTitle(hd.title), ', p.\u00a0');
        });
      }
      return;
    }
    const rows = list.querySelectorAll('.rh-ch[data-text]');
    if (!rows.length) return;
    if (textId && !counted) {
      rows.forEach((row) => {
        const on = row.dataset.text === textId;
        row.classList.toggle('on', on);
        if (on) row.setAttribute('aria-current', 'location');
        else row.removeAttribute('aria-current');
      });
    }
    if (counted && rows.length > 1) {
      const livePages = state.place?.work === work.id && typeof state.place?.pageLabelFor === 'function' ? state.place.pageLabelFor : null;
      const usePrint = Boolean(store.get('printPages.' + work.id, false));
      rows.forEach((row) => {
        const tid = row.dataset.text;
        const ch = A.get(tid);
        const label = row.querySelector('.rh-ch-t')?.textContent || ch?.title || ch?.label || tid;
        const pg = livePages
          ? (livePages({ textId: tid }) || '')
          : (usePrint && (ch?.pageLabel || ch?.page) ? String(ch.pageLabel || ch.page) : '');
        applyChapterBadge(row, pg, label, ' · p. ');
      });
    }
  });

  warmRailFace();
  syncRailState();
}
