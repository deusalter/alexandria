import { pageRange } from './page-range.js';
import { chapterNameAt, displayHeadingTitle, estimatePageAt, headingAt, headingWithPage, headingsOf } from './found-headings.js';
/* Places and addresses: one history, one way to go somewhere.
   An address is #place/what?at=where. Every move is a real browser history entry carrying its number
   ({ ax: n }), so the app's Back is the browser's Back. */
import { dec, enc } from './address.js';
import { A, canOpen, chapterOf, date, defaultChapter, defaultText, firstChapterOf, isChapter, known, openChapter } from './archive.js';
import { emit, on } from './bus.js';
import { isMac } from './commands.js';
import { pageRoots } from './dom.js';
import { makeSwipeNav } from './wheel.js';
import { captureHeld, inSight } from './in-sight.js';
import { toast } from './pieces.js';
import { through } from './read.js';
import { state } from './state.js';
import { store } from './store.js';
import { followed } from './went.js';
import { WHERE, routeTitle } from './where.js';

export const PLACES = [
  { id: 'library', key: '1', name: 'Library' },
  { id: 'reader', key: '2', name: 'Reader' },
  { id: 'studio', key: '3', name: 'Studio' },
  { id: 'human-memory', key: '4', name: 'Notes' },
  { id: 'graph', key: '5', name: 'Graph' },
];

/** An address, or the Library for one the app does not know. */
const still = hash => {
  const raw = (hash || '').replace(/^#/, '');
  if (!raw) return hash;
  const surface = raw.split(/[/?]/)[0];
  return Object.hasOwn(WHERE, surface) ? hash : '#library';
};
/** '#reader/t-emma-3?at=x' in parts: { surface, arg, query, hash, state }. */
export function parse(hash) {
  const h = (still(hash) || '').replace(/^#/, '') || 'library';
  const [path, q] = h.split('?');
  const parts = path.split('/');
  return followed({ surface: parts[0], arg: parts.slice(1).join('/') || null, query: new URLSearchParams(q || ''), hash: '#' + h, state: null });
}
export const currentSurface = () => (state.route && state.route.surface) || 'library';

// ---------- names ----------
export function bookName(id) {
  const t = known(id);
  if (!t) return '';
  const w = (t.workId && A.get(t.workId)) || t;
  return w.short || w.title || '';
}
const PARTS = { daybook: 'Daybook', templates: 'Templates', trash: 'Trash', marks: 'Marks', movein: 'Move in', new: 'New note' };
/** What an address in Notes is called: a day, a note or a folder by its name, or one of the pages beside them. */
function noteName(arg) {
  const m = A.get(arg), [kind, ...rest] = arg.split('/'); if (m) return date(m.date);
  if ((kind === 'notes' || kind === 'marks') && rest[0]) return bookName(rest[0]) || PARTS[kind] || '';
  const name = dec(rest.at(-1) || '');
  return ((kind === 'n' || kind === 'f' || (kind === 'templates' && rest.length)) && name.replace(/\.(md|markdown|txt|canvas)$/i, '')) || PARTS[kind] || '';
}
/** What an address is called: "Reader · Emma", "Notes · 3 Mar 2026". The book, never a place in it. */
export function placeName(r) {
  return routeTitle(r, { bookName, noteName, lastText, dec, A });
}
/** What one step in Back/Forward history is called: names the chapter in a book or draft so jumps inside one are distinct. */
export function stepName(entry) {
  const hash = typeof entry === 'string' ? entry : entry?.hash;
  if (!hash) return '';
  const r = parse(hash);
  if (r.surface === 'reader' && r.arg && isChapter(r.arg)) {
    const book = bookName(r.arg), t = known(r.arg), w = t?.workId && A.get(t.workId);
    if (w && headingsOf(w).length) {
      const block = (typeof entry === 'object' ? entry?.state?.block : null) || r.query.get('at') || null;
      const hd = headingAt(w, { textId: r.arg, block });
      if (hd) {
        const savedPage = typeof entry === 'object' ? entry?.state?.page : null;
        const pg = savedPage ? Number(savedPage).toLocaleString('en-US') : estimatePageAt(w, hd);
        const label = headingWithPage(displayHeadingTitle(hd.title), pg);
        return book ? book + ' · ' + label : label;
      }
    }
    const ch = t && !pageRange(t.title || t.label) && (t.title || t.label);
    if (book && ch && ch !== book) return book + ' · ' + ch;
  }
  if (r.surface === 'studio' && r.arg && r.arg.includes('/') && !r.arg.startsWith('folder/') && !r.arg.endsWith('/home')) {
    const c = A.get(r.arg), m = c && A.get(c.manuscriptId || r.arg.split('/')[0]);
    if (m && c) return (m.title || 'Studio') + ' · ' + (c.title || 'Chapter ' + c.n);
  }
  return placeName(r);
}

// ---------- history ----------
// trail mirrors the browser's entries (address, what you had in sight there, and a place's own finer
// position) for the tab's session, so a reload keeps Back working. at is where you are in it.
export const trail = { entries: [], at: 0, top: 0 };
const slotOf = i => {
  const e = trail.entries[i];
  return typeof e?.slot === 'number' ? e.slot : i;
};
let curBrowserSlot = 0, bouncingTo = null, bounceTimer = 0, unloading = false, gone = false, lastPop = null;
const AUTO_PICK_SURFACES = new Set(['human-memory', 'studio', 'reader', 'settings']);
const PICKED_MS = 10_000;
let pickedTimer = 0, scrollGuardUntil = 0;
const pickedWindowMs = () => (typeof window !== 'undefined' && Number(window.__axPickedMs) > 0 ? Number(window.__axPickedMs) : PICKED_MS);
const isBareAutoPick = (hash, opts = {}) => {
  if (opts.state?.front) return false;
  const r = parse(hash);
  return AUTO_PICK_SURFACES.has(r.surface) && !r.arg && !r.query.size;
};
function clearPickedTimer() {
  if (pickedTimer) { clearTimeout(pickedTimer); pickedTimer = 0; }
}
/** Marks the current app-picked entry as touched by the person, turning it into a normal step. */
export function touchPicked() {
  clearPickedTimer();
  const cur = trail.entries[trail.at];
  if (!cur?.picked) return false;
  delete cur.picked;
  delete cur.pickedAt;
  saveTrail();
  emit('picked:touched');
  return true;
}
/** Whether the current entry was chosen by the app itself and has not been touched (or dwelt on) yet. */
export function isAutoPicked() {
  const cur = trail.entries[trail.at];
  if (!cur?.picked) return false;
  if (Date.now() - (cur.pickedAt || 0) > pickedWindowMs()) {
    touchPicked();
    return false;
  }
  return true;
}
/** Suppresses programmatic scroll restoration from marking an auto-picked entry as touched. */
export function guardAutoScroll(ms = 260) {
  scrollGuardUntil = Math.max(scrollGuardUntil, performance.now() + ms);
}
function armPickedTimer() {
  clearPickedTimer();
  const cur = trail.entries[trail.at];
  if (!cur?.picked) return;
  const left = pickedWindowMs() - (Date.now() - (cur.pickedAt || 0));
  if (left <= 0) { touchPicked(); return; }
  pickedTimer = setTimeout(() => { pickedTimer = 0; touchPicked(); }, left);
}
function shouldReplacePicked(destHash) {
  if (history.state?.besideNote) return false;
  const cur = trail.entries[trail.at];
  if (!cur?.picked) return false;
  if (Date.now() - (cur.pickedAt || 0) > pickedWindowMs()) {
    touchPicked();
    return false;
  }
  const from = parse(cur.hash).surface, to = parse(destHash);
  // What you open, do and close stands on the page it was opened from: Escape leads back there.
  if (/^(movein|templates|trash)(\/|$)/.test(to.arg || '')) return false;
  return Boolean(from && from === to.surface);
}
const currentSlot = () => (typeof history.state?.slot === 'number' ? history.state.slot : curBrowserSlot);
const browserTop = () => (typeof trail.top === 'number' ? trail.top : slotOf(trail.entries.length - 1));
let besideOpen = false, releasingBeside = false, pendingAfterRelease = null;
function bounceTo(targetSlot, fromSlot) {
  const delta = targetSlot - fromSlot;
  if (!delta || bouncingTo === targetSlot) return;
  bouncingTo = targetSlot;
  clearTimeout(bounceTimer);
  bounceTimer = setTimeout(() => { bouncingTo = null; bounceTimer = 0; }, 120);
  history.go(delta);
}
const saveTrail = () => { try { sessionStorage.setItem('alexandria.trail', JSON.stringify(trail)); } catch (e) {} };
function sameView(a, b) {
  if (!a || !b || a.hash !== b.hash) return false;
  const r = parse(a.hash), sa = a.state || null, sb = b.state || null;
  if (r.surface === 'reader') {
    if ((sa?.block || null) !== (sb?.block || null)) return false;
    if ((sa?.leaf ?? null) !== (sb?.leaf ?? null)) return false;
    if (Boolean(sa?.visit) !== Boolean(sb?.visit)) return false;
    if (typeof sa?.at === 'number' && typeof sb?.at === 'number' && Math.abs(sa.at - sb.at) > 40) return false;
    return true;
  }
  if (r.surface === 'studio') {
    if ((sa?.n ?? null) !== (sb?.n ?? null)) return false;
    if (typeof sa?.at === 'number' && typeof sb?.at === 'number' && Math.abs(sa.at - sb.at) > 40) return false;
    return true;
  }
  if (r.surface === 'graph') {
    if (sa?.gid && sb?.gid && sa.gid !== sb.gid) return false;
    if ((sa?.selected || null) !== (sb?.selected || null)) return false;
    if ((sa?.day ?? null) !== (sb?.day ?? null)) return false;
    return true;
  }
  if (r.surface === 'human-memory' && !r.arg) {
    return Boolean(sa?.front) === Boolean(sb?.front);
  }
  return true;
}
function prevDistinct(from = trail.at) {
  const cur = trail.entries[from];
  for (let i = from - 1; i >= 0; i--) if (!sameView(trail.entries[i], cur)) return i;
  return -1;
}
function nextDistinct(from = trail.at) {
  const cur = trail.entries[from];
  for (let i = from + 1; i < trail.entries.length; i++) if (!sameView(trail.entries[i], cur)) return i;
  return -1;
}
function collapseDuplicateTop() {
  if (unloading || releasingBeside || history.state?.besideNote) return false;
  if (trail.at <= 0 || trail.at !== trail.entries.length - 1) return false;
  if (!sameView(trail.entries[trail.at - 1], trail.entries[trail.at])) return false;
  const cur = trail.entries[trail.at];
  const slot = typeof cur.slot === 'number' ? cur.slot : currentSlot();
  trail.at--;
  trail.entries[trail.at] = {
    ...trail.entries[trail.at],
    scroll: cur.scroll,
    slot,
    ...(cur.state != null ? { state: cur.state } : {}),
  };
  trail.entries.length = trail.at + 1;
  trail.top = Math.max(browserTop(), slot);
  curBrowserSlot = slot;
  lastPop = null;
  history.replaceState({ ax: trail.at, slot }, '', trail.entries[trail.at].hash);
  saveTrail();
  return true;
}
/** Where you are in the open place (in-sight.js). The Reader and the Studio know better themselves, and have a number here. */
export const standing = () => {
  const s = document.querySelector('#main .scroller');
  if (['reader', 'studio'].includes(state.route?.surface)) return s ? s.scrollTop : 0;
  const held = captureHeld(pageRoots());
  if (!s) return held ? { top: 0, seen: [], held } : 0;
  const at = inSight(s);
  return held ? { ...at, held } : at;
};
const leaveMark = () => {
  const cur = trail.entries[trail.at];
  if (!cur || !state.route) return;
  const snap = state.place?.snapshot?.();
  if (snap && 'state' in snap) cur.state = snap.state;
  if (cur.hash === state.route.hash) cur.scroll = standing();
};
const addEntry = (hash, slot = currentSlot() + 1) => {
  trail.at++;
  trail.entries.length = trail.at;
  trail.entries[trail.at] = { hash, scroll: 0, slot };
  trail.top = slot;
  curBrowserSlot = slot;
};
/** The entry Back goes to, or null. */
export const behind = () => { const i = prevDistinct(); return i >= 0 ? trail.entries[i] : null; };
/** The entry Forward goes to, or null. */
export const ahead = () => { const i = nextDistinct(); return i >= 0 ? trail.entries[i] : null; };
/** Up to `limit` places behind or ahead of where you are, nearest first. */
export function historyList(dir = 'back', limit = 10) {
  const out = [];
  let prev = trail.entries[trail.at];
  if (dir === 'forward') {
    for (let i = trail.at + 1; i < trail.entries.length && out.length < limit; i++) {
      const e = trail.entries[i];
      if (e && !sameView(e, prev)) { out.push({ index: i, hash: e.hash, label: stepName(e) }); prev = e; }
    }
  } else {
    for (let i = trail.at - 1; i >= 0 && out.length < limit; i--) {
      const e = trail.entries[i];
      if (e && !sameView(e, prev)) { out.push({ index: i, hash: e.hash, label: stepName(e) }); prev = e; }
    }
  }
  return out;
}

function arrive(restore = null, dir = null) {
  const r = parse(location.hash);
  if (state.route && state.route.hash === r.hash && restore == null) return;
  guardAutoScroll(260);
  if (dir && trail.entries[trail.at]?.picked) {
    delete trail.entries[trail.at].picked;
    delete trail.entries[trail.at].pickedAt;
    saveTrail();
  }
  armPickedTimer();
  r.state = trail.entries[trail.at].state || null;
  r.restored = restore != null; // you were here before, and are put back where you were
  r.dir = dir;
  if (state.route && state.route.surface !== r.surface) state.prevRoute = state.route;
  state.route = r;
  emit('route', { restore });
}

/** Goes to an address and draws it. replace: in place of the entry you are on. */
export function go(hash, opts = {}) {
  if (unloading) return;
  if (releasingBeside) { pendingAfterRelease = () => go(hash, opts); return; }
  hash = still(hash.startsWith('#') ? hash : '#' + hash);
  if (hash === location.hash && history.state?.besideNote) return back();
  if (hash === location.hash) {
    if ('state' in opts) trail.entries[trail.at].state = opts.state;
    state.route = Object.assign(parse(hash), { state: 'state' in opts ? opts.state : state.route.state });
    emit('route');
    return;
  }
  leaveMark();
  besideOpen = false;
  lastPop = null;
  const prev = trail.entries[trail.at];
  const autoReplace = !opts.replace && shouldReplacePicked(hash);
  if ((opts.replace || autoReplace) && !history.state?.besideNote) {
    const slot = currentSlot();
    const keepPicked = Boolean(opts.replace && opts.picked);
    const pickedFields = keepPicked ? { picked: true, pickedAt: prev?.pickedAt || Date.now() } : {};
    if (!keepPicked) clearPickedTimer();
    trail.entries[trail.at] = { hash, scroll: 0, slot, ...('state' in opts && { state: opts.state }), ...pickedFields };
    if (collapseDuplicateTop()) {
      const r = parse(hash);
      r.state = trail.entries[trail.at].state || null;
      r.restored = false;
      r.dir = null;
      if (state.route && state.route.surface !== r.surface) state.prevRoute = state.route;
      state.route = r;
      guardAutoScroll(260);
      armPickedTimer();
      emit('route', { restore: null });
      return;
    }
    history.replaceState({ ax: trail.at, slot }, '', hash);
  }
  else {
    // Leaving an untouched auto-picked entry for a different place keeps that place in Back as visited.
    if (prev?.picked) {
      delete prev.picked;
      delete prev.pickedAt;
    }
    clearPickedTimer();
    const onBeside = Boolean(history.state?.besideNote);
    const slot = onBeside ? currentSlot() : currentSlot() + 1;
    addEntry(hash, slot);
    if ('state' in opts) trail.entries[trail.at].state = opts.state;
    if (isBareAutoPick(hash, opts)) {
      trail.entries[trail.at].picked = true;
      trail.entries[trail.at].pickedAt = Date.now();
    }
    // A reading beside this page gives its temporary entry to the next page.
    if (onBeside) history.replaceState({ ax: trail.at, slot }, '', hash);
    else history.pushState({ ax: trail.at, slot }, '', hash);
  }
  saveTrail();
  arrive();
}

/** Moves keyboard focus into the open page when focus is outside #main, without redrawing or scrolling. */
function focusPage() {
  emit('place:focus');
  const main = document.getElementById('main');
  if (!main || document.activeElement?.closest?.('#main')) return;
  const target = state.place?.leaf || state.place?.focus?.() || main;
  target?.focus?.({ preventScroll: true });
  if (!document.activeElement?.closest?.('#main')) main.focus({ preventScroll: true });
}

/** Opens a place from the navigation bar or its key. Pressing the place you are already in leads to its front page. */
export function goPlace(id) {
  const r = state.route;
  if (id === 'studio' && r?.surface === 'studio') {
    const arg = String(r.arg || '');
    const onHome = arg.endsWith('/home') || arg.endsWith('/table') || (!arg && !document.querySelector('#main .writing-page:not(.blank-sheet)'));
    if (onHome) { focusPage(); return; }
    const ms = (arg && !arg.startsWith('folder/') && arg !== 'projects' && arg !== 'new' ? arg.split('/')[0] : '') || String(store.get('last.studio', '')).split('/')[0] || A.manuscripts[0]?.id || '';
    if (ms) return go('#studio/' + ms + '/home');
  }
  if (id === 'human-memory' && r?.surface === 'human-memory') {
    if (r.arg) return go('#human-memory', { state: { front: true } });
    focusPage();
    return;
  }
  if (id === 'library' && r?.surface === 'library' && !r.arg) { focusPage(); return; }
  if (id === 'reader' && r?.surface === 'reader' && !r.trial) {
    const cur = r.arg && known(r.arg);
    const work = cur ? ((cur.workId && A.get(cur.workId)) || cur) : null;
    if (!work?.guide) { focusPage(); return; }
  }
  if (id === 'graph' && r?.surface === 'graph' && !r.trial && !r.arg && !r.query.size) { focusPage(); return; }
  if (id === 'settings' && r?.surface === 'settings') {
    if (r.arg === 'keys') return go('#settings/about');
    focusPage();
    return;
  }
  return go('#' + id);
}

/** Draws the open place again, where you are in it. waits: you did not ask for it yourself (an agent did, or something came), so it is
    not drawn again under a field you are writing in, but once you have left that. */
export const redraw = ({ keepScroll = true, waits = false } = {}) => emit('route', { keepScroll, waits });

/** Changes the address you are on without drawing anything: for a place that moves by itself, such as
    a Reader running on into the next chapter. finer is given back as route.state when you return. */
export function replace(hash, { state: finer = null, picked } = {}) { // also while the window closes: it says where you read on to
  if (!hash.startsWith('#')) hash = '#' + hash;
  const onBeside = Boolean(history.state?.besideNote);
  const slot = onBeside ? slotOf(trail.at) : currentSlot();
  const prev = trail.entries[trail.at];
  const keep = picked === false ? false : Boolean(prev?.picked && parse(hash).surface === parse(prev.hash).surface);
  const keepPicked = keep ? { picked: true, pickedAt: prev.pickedAt } : {};
  if (!keep) clearPickedTimer();
  lastPop = null;
  trail.entries[trail.at] = { hash, scroll: standing(), state: finer, slot, ...keepPicked };
  if (onBeside) {
    history.replaceState({ ...history.state, ax: trail.at }, '', hash);
  } else if (!collapseDuplicateTop()) {
    history.replaceState({ ...history.state, ax: trail.at, slot }, '', hash);
  }
  saveTrail();
  state.route = Object.assign(parse(hash), { state: finer });
  emit('address');
}

/** Records a new history step in place without redrawing the screen (e.g. a jump inside a book or manuscript).
    `from` updates the entry you jumped from (hash and/or finer state) before pushing the destination. */
export function push(hash, { state: finer = null, from = null } = {}) {
  hash = still(hash.startsWith('#') ? hash : '#' + hash);
  const cur = trail.entries[trail.at];
  if (cur && from) {
    if (from.hash) cur.hash = still(from.hash.startsWith('#') ? from.hash : '#' + from.hash);
    if ('state' in from) cur.state = from.state;
    if (!history.state?.besideNote) history.replaceState({ ...history.state, ax: trail.at, slot: slotOf(trail.at) }, '', cur.hash);
  } else {
    leaveMark();
  }
  const onBeside = Boolean(history.state?.besideNote);
  const slot = onBeside ? currentSlot() : currentSlot() + 1;
  addEntry(hash, slot);
  besideOpen = false;
  lastPop = null;
  trail.entries[trail.at].state = finer;
  if (onBeside) history.replaceState({ ax: trail.at, slot }, '', hash);
  else history.pushState({ ax: trail.at, slot }, '', hash);
  saveTrail();
  state.route = Object.assign(parse(hash), { state: finer });
  emit('address');
}

/** Opens a temporary beside-page reading so Back closes it without losing Forward entries in `trail`. */
export function pushBeside() {
  besideOpen = true;
  releasingBeside = false;
  pendingAfterRelease = null;
  const slot = currentSlot() + 1;
  curBrowserSlot = slot;
  trail.top = Math.min(browserTop(), slotOf(trail.at));
  history.pushState({ ...history.state, besideNote: true, slot }, '', location.href);
  saveTrail();
  emit('address');
}

/** Dismisses a temporary beside-page reading cleanly. */
export function releaseBeside() {
  besideOpen = false;
  if (history.state?.besideNote) {
    releasingBeside = true;
    history.back();
  }
}

function stepAhead(index) {
  const target = trail.entries[index];
  if (!target) return;
  leaveMark();
  const onBeside = Boolean(history.state?.besideNote);
  let slot = currentSlot();
  for (let i = trail.at + 1; i <= index; i++) {
    const e = trail.entries[i];
    if (i === trail.at + 1 && onBeside) {
      e.slot = slot;
      history.replaceState({ ax: i, slot }, '', e.hash);
    } else {
      slot++;
      e.slot = slot;
      history.pushState({ ax: i, slot }, '', e.hash);
    }
  }
  besideOpen = false;
  lastPop = null;
  curBrowserSlot = slot;
  trail.at = index;
  trail.top = Math.max(browserTop(), slot);
  saveTrail();
  arrive(target.scroll || 0, 'forward');
}

export function back() {
  if (!stepping) lastStep = { dir: '', via: '', at: 0 };
  if (releasingBeside) { pendingAfterRelease = () => back(); return; }
  if (history.state?.besideNote) { leaveMark(); saveTrail(); history.back(); return; }
  const target = prevDistinct();
  if (target < 0) { toast('Nothing to go back to: this is where you started.'); return; }
  const delta = slotOf(target) - currentSlot();
  leaveMark();
  saveTrail();
  if (delta < 0) history.go(delta);
  else {
    const slot = currentSlot();
    const dest = trail.entries[target];
    trail.at = target;
    dest.slot = slot;
    curBrowserSlot = slot;
    lastPop = null;
    history.replaceState({ ax: target, slot }, '', dest.hash);
    saveTrail();
    arrive(dest.scroll || 0, 'back');
  }
}

export function forward() {
  if (!stepping) lastStep = { dir: '', via: '', at: 0 };
  if (releasingBeside) { pendingAfterRelease = () => forward(); return; }
  const target = nextDistinct();
  if (target < 0) { toast('Nothing to go forward to.'); return; }
  const delta = slotOf(target) - currentSlot();
  if (history.state?.besideNote || slotOf(target) > browserTop() || delta <= 0) { stepAhead(target); return; }
  leaveMark();
  saveTrail();
  history.go(delta);
}

/** Jumps directly to an entry in the history trail by index. */
export function goToTrail(index) {
  if (!Number.isInteger(index) || index < 0 || index >= trail.entries.length || index === trail.at) return;
  if (releasingBeside) { pendingAfterRelease = () => goToTrail(index); return; }
  const delta = slotOf(index) - currentSlot();
  if (index > trail.at && (history.state?.besideNote || slotOf(index) > browserTop() || delta <= 0)) { stepAhead(index); return; }
  const dir = index < trail.at ? 'back' : 'forward';
  leaveMark();
  saveTrail();
  if ((dir === 'back' && delta < 0) || (dir === 'forward' && delta > 0)) history.go(delta);
  else {
    const slot = currentSlot();
    const dest = trail.entries[index];
    trail.at = index;
    dest.slot = slot;
    curBrowserSlot = slot;
    lastPop = null;
    history.replaceState({ ax: index, slot }, '', dest.hash);
    saveTrail();
    arrive(dest.scroll || 0, dir);
  }
}

// Mouse side buttons on Windows can arrive as both Electron `app-command` and DOM `mouseup` button 3/4.
// Deduplicate cross-source triggers for the same direction within 80ms so one press moves one step.
// Trackpad swipes must never navigate Back/Forward while turning a page or mid-gesture in a graph/canvas/plate.
let lastStep = { dir: '', via: '', at: 0 }, stepping = false, lastSwipeGuardAt = -1e4;
const HARDWARE = new Set(['mouse', 'key', 'app-command']);
const swipeBlocked = (now) => (now - lastSwipeGuardAt < 750)
  || Boolean(state.page?.flow?.leafBusy)
  || Boolean(document.querySelector('.leaf-stage.active, .near-plate.here'));
export function step(dir, via = 'click') {
  const now = performance.now();
  if (via === 'swipe' && swipeBlocked(now)) return;
  if (HARDWARE.has(via) && HARDWARE.has(lastStep.via) && lastStep.via !== via && lastStep.dir === dir && now - lastStep.at < 80) return;
  lastStep = { dir, via, at: now };
  stepping = true;
  try { if (dir === 'forward') forward(); else back(); } finally { stepping = false; }
}

/** Goes back to where you were at an address, as you left it; or there, if you never were. Resolves when you are there. */
export function backTo(hash) {
  for (let i = trail.at - 1; i >= 0; i--) if (trail.entries[i].hash === hash) {
    goToTrail(i);
    return new Promise(done => { const off = on('route', () => { off(); done(); }); setTimeout(() => { off(); done(); }, 600); });
  }
  return go(hash);
}

// Follow plain links through go as well, so the new place replaces a temporary
// beside-note or untouched auto-picked entry without adding a duplicate browser slot.
function followBeside(e) {
  if (e.defaultPrevented || e.button || e.ctrlKey || e.metaKey || e.altKey || e.shiftKey) return;
  const link = e.target.closest?.('a[href^="#"]:not([download])');
  if (!link || (link.target && link.target !== '_self') || !link.hash) return;
  if (!history.state?.besideNote && !shouldReplacePicked(link.hash)) return;
  e.preventDefault();
  go(link.hash);
}

// Browser back and forward, a link in the page, or an address typed by hand: all land here.
function onBrowserMove(e) {
  const st = history.state, here = still(location.hash) || '#library';
  const stSlot = typeof st?.slot === 'number' ? st.slot : (typeof st?.ax === 'number' ? st.ax : null);
  if (bouncingTo != null) {
    if (stSlot === bouncingTo) { bouncingTo = null; clearTimeout(bounceTimer); bounceTimer = 0; }
    else return;
  }
  if (e?.type === 'hashchange') {
    if (lastPop && stSlot != null && stSlot === lastPop.slot && here === lastPop.hash) {
      lastPop = null;
      return;
    }
    lastPop = null;
  } else if (e?.type === 'popstate') {
    lastPop = stSlot != null ? { slot: stSlot, hash: here } : null;
  }
  if (stSlot != null) curBrowserSlot = stSlot;
  if (here !== (location.hash || '#library')) history.replaceState(st, '', here);
  if (!st?.besideNote) {
    besideOpen = false;
    if (releasingBeside) {
      releasingBeside = false;
      const fn = pendingAfterRelease; pendingAfterRelease = null;
      if (fn) { fn(); return; }
    }
    // Native browser Forward stepped onto a collapsed ghost slot past our trail: bounce back cleanly.
    if (st && typeof st.ax === 'number' && st.ax >= trail.entries.length) {
      bounceTo(slotOf(trail.at), stSlot);
      return;
    }
  } else if (!besideOpen && st.ax === trail.at) {
    // Native browser Forward stepped onto a dismissed beside-note ghost entry:
    // advance into the real forward trail if one exists, or bounce back off the ghost.
    const nextIdx = nextDistinct();
    if (nextIdx >= 0) {
      const next = trail.entries[nextIdx];
      leaveMark();
      trail.at = nextIdx;
      next.slot = stSlot;
      curBrowserSlot = stSlot;
      trail.top = Math.max(browserTop(), stSlot);
      history.replaceState({ ax: trail.at, slot: stSlot }, '', next.hash);
      saveTrail();
      arrive(next.scroll || 0, 'forward');
    } else {
      history.back();
    }
    return;
  }
  const known = st && typeof st.ax === 'number' && trail.entries[st.ax];
  // Studio can update its position while the note is beside it. The underlying
  // entry still has the old address but is the same open page.
  if (known && st.ax === trail.at && known.hash === state.route?.hash && known.hash !== here) {
    history.replaceState(st, '', known.hash);
    return;
  }
  if (known && known.hash === here) {
    const activeSlot = slotOf(st.ax);
    if (st.ax === trail.at && state.route && state.route.hash === here) {
      if (stSlot != null && stSlot !== activeSlot) {
        if (stSlot < activeSlot) {
          const nextIdx = prevDistinct(trail.at);
          if (nextIdx >= 0) { leaveMark(); saveTrail(); bounceTo(slotOf(nextIdx), stSlot); }
          else bounceTo(activeSlot, stSlot);
        } else {
          bounceTo(activeSlot, stSlot);
        }
      }
      return;
    }
    const dir = st.ax < trail.at ? 'back' : 'forward';
    if (stSlot != null && stSlot !== activeSlot) {
      if (dir === 'back' && stSlot < activeSlot) {
        const nextIdx = prevDistinct(st.ax);
        if (nextIdx >= 0) { bounceTo(slotOf(nextIdx), stSlot); return; }
      }
      bounceTo(activeSlot, stSlot);
      return;
    }
    if (sameView(known, trail.entries[trail.at])) {
      const nextIdx = dir === 'back' ? prevDistinct(st.ax) : nextDistinct(st.ax);
      if (nextIdx >= 0) {
        leaveMark(); trail.at = st.ax; saveTrail();
        bounceTo(slotOf(nextIdx), stSlot);
      } else {
        bounceTo(slotOf(trail.at), stSlot);
      }
      return;
    }
    leaveMark(); trail.at = st.ax; saveTrail();
    arrive(known.scroll || 0, dir);
    return;
  }
  if (state.route && state.route.hash === here) return;
  // A new entry the browser made (a link): replace an untouched same-place auto-pick, else add after where you are.
  leaveMark();
  const slot = curBrowserSlot + 1;
  if (shouldReplacePicked(here)) {
    clearPickedTimer();
    trail.entries[trail.at] = { hash: here, scroll: 0, slot };
    trail.top = Math.max(browserTop(), slot);
    curBrowserSlot = slot;
    if (!collapseDuplicateTop()) history.replaceState({ ax: trail.at, slot }, '', here);
    saveTrail();
    arrive();
    return;
  }
  const prev = trail.entries[trail.at];
  if (prev?.picked) { delete prev.picked; delete prev.pickedAt; }
  clearPickedTimer();
  addEntry(here, slot);
  if (isBareAutoPick(here)) {
    trail.entries[trail.at].picked = true;
    trail.entries[trail.at].pickedAt = Date.now();
  }
  history.replaceState({ ax: trail.at, slot }, '', here); saveTrail();
  arrive();
}

/** An address you come back to: where you had read to, not the note or passage you first came for. */
function whereYouWere(hash) {
  const r = parse(hash);
  if (!r.query.has('at') || (store.get('scroll.' + r.arg, null) == null && !store.hasPlace(r.arg))) return r.hash;
  r.query.delete('at');
  return '#' + r.surface + '/' + r.arg + (r.query.size ? '?' + r.query : '');
}

const LISTS = ['human-memory'];
/** Where you left off, if it is still there, or null. */
export function leftOff() {
  const last = store.get('lastPlace', null), r = typeof last === 'string' && last.startsWith('#') ? parse(last) : null;
  return r && r.surface !== 'pharos' && (!r.arg || canOpen(r.arg) || LISTS.includes(r.surface)) ? whereYouWere(last) : null;
}

/** The first arrival: the address in the bar, or first, or where you left off. */
export function startRouter({ fresh = false, first = null } = {}) {
  if (fresh) try { sessionStorage.removeItem('alexandria.trail'); } catch (e) {}
  let finer = null;
  if (still(location.hash) !== location.hash) history.replaceState(null, '', still(location.hash));
  const last = store.get('lastPlace', null), away = !fresh && location.hash.length < 2;
  if (away && first) history.replaceState(null, '', first);
  else if (away && typeof last === 'string' && last.startsWith('#')) {
    const r = parse(last), left = leftOff();
    if (left) { history.replaceState(null, '', left); finer = store.get('lastPlaceState', null); }
    if (isChapter(r.arg) && !A.get(r.arg)) openChapter(r.arg).catch(() => { if (!canOpen(r.arg) && state.route.arg === r.arg) go('#library', { replace: true }); }); // its book has gone
  }
  const here = location.hash.length > 1 ? location.hash : '#library';
  let saved = null;
  try { saved = JSON.parse(sessionStorage.getItem('alexandria.trail') || 'null'); } catch (e) {}
  const st = history.state;
  const matchedIdx = saved && st
    ? (typeof st.ax === 'number' && saved.entries[st.ax] && saved.entries[st.ax].hash === here
      ? st.ax
      : (typeof st.slot === 'number' ? saved.entries.findIndex(e => e.slot === st.slot) : -1))
    : -1;
  if (matchedIdx >= 0) {
    trail.entries = saved.entries; trail.at = matchedIdx; // a reload
    const slot = typeof st.slot === 'number' ? st.slot : slotOf(trail.at);
    trail.entries[trail.at].slot = slot;
    curBrowserSlot = slot;
    trail.top = typeof saved.top === 'number' ? saved.top : slotOf(trail.entries.length - 1);
    trail.entries[trail.at].hash = whereYouWere(here);
    history.replaceState({ ...st, ax: trail.at, slot }, '', trail.entries[trail.at].hash);
  }
  else {
    const pickedFields = isBareAutoPick(here) ? { picked: true, pickedAt: Date.now() } : {};
    trail.entries = [{ hash: here, scroll: 0, state: finer, slot: 0, ...pickedFields }];
    trail.at = 0; trail.top = 0; curBrowserSlot = 0;
    history.replaceState({ ax: 0, slot: 0 }, '', here);
  }
  saveTrail();
  if (!routerWired) {
    routerWired = true;
    const inPageContent = (node) => {
      const el = node?.nodeType === 1 ? node : node?.parentElement;
      if (!el) return false;
      const main = document.getElementById('main');
      if (!main || !main.contains(el)) return false;
      if (el.closest('.nt-col')) return false;
      return true;
    };
    const isContentKey = (e) => {
      if (e.key === 'Tab' || e.key === 'Escape' || e.key === 'Shift' || e.key === 'Control' || e.key === 'Alt' || e.key === 'Meta') return false;
      const editable = Boolean(e.target?.closest?.('input, textarea, [contenteditable]'));
      if (e.ctrlKey || e.metaKey || e.altKey) {
        const k = e.key.toLowerCase();
        return Boolean(editable && (e.ctrlKey || e.metaKey) && !e.altKey && /^[vxzbiuy]$/.test(k));
      }
      if (editable) return true;
      return e.key === 'Enter' || e.key === ' ' || e.key === 'PageDown' || e.key === 'PageUp' || e.key === 'Home' || e.key === 'End' || /^Arrow/.test(e.key);
    };
    const onTouchEvent = (e) => { if (trail.entries[trail.at]?.picked && inPageContent(e.target)) touchPicked(); };
    // You may stay after all, or it was only a file to be saved: then the app goes on.
    addEventListener('beforeunload', e => {
      unloading = true;
      queueMicrotask(() => { if (!gone && e.defaultPrevented) unloading = false; });
      setTimeout(() => { if (!gone) unloading = false; }, 400);
    });
    addEventListener('pagehide', () => { gone = unloading = true; });
    addEventListener('pageshow', () => { gone = unloading = false; });
    const clearUnloading = () => { if (!gone && unloading) unloading = false; };
    document.addEventListener('pointerdown', clearUnloading, { capture: true, passive: true });
    document.addEventListener('keydown', clearUnloading, { capture: true, passive: true });
    addEventListener('click', followBeside);
    document.addEventListener('pointerdown', onTouchEvent, { capture: true, passive: true });
    document.addEventListener('wheel', onTouchEvent, { capture: true, passive: true });
    document.addEventListener('touchmove', onTouchEvent, { capture: true, passive: true });
    document.addEventListener('input', onTouchEvent, { capture: true, passive: true });
    document.addEventListener('beforeinput', onTouchEvent, { capture: true, passive: true });
    document.addEventListener('paste', onTouchEvent, { capture: true, passive: true });
    document.addEventListener('cut', onTouchEvent, { capture: true, passive: true });
    document.addEventListener('compositionstart', onTouchEvent, { capture: true, passive: true });
    document.addEventListener('scroll', (e) => {
      if (trail.entries[trail.at]?.picked && performance.now() >= scrollGuardUntil && inPageContent(e.target)) touchPicked();
    }, { capture: true, passive: true });
    document.addEventListener('keydown', (e) => {
      if (trail.entries[trail.at]?.picked && inPageContent(e.target) && isContentKey(e)) touchPicked();
    }, { capture: true, passive: true });
    document.addEventListener('selectionchange', () => {
      if (!trail.entries[trail.at]?.picked) return;
      const sel = document.getSelection();
      if (sel && !sel.isCollapsed && inPageContent(sel.anchorNode)) touchPicked();
    });
    addEventListener('popstate', onBrowserMove);
    addEventListener('hashchange', onBrowserMove);
    addEventListener('mouseup', onSideButton, true);
    addEventListener('auxclick', onSideAux, true);
    addEventListener('keydown', onBrowserNavKey, true);
    addEventListener('wheel', onSwipeGuardWheel, { capture: true, passive: true });
    addEventListener('wheel', onMacSwipeWheel, { passive: true });
    on('here', (e) => { if (e?.type === 'wheel') lastSwipeGuardAt = performance.now(); });
  }
  arrive();
  // A reload ends a temporary reading. Its underlying page is already here.
  if (st?.besideNote) history.back();
}
let routerWired = false;
function onSideButton(e) {
  if (e.button !== 3 && e.button !== 4) return;
  e.preventDefault();
  e.stopPropagation();
  step(e.button === 3 ? 'back' : 'forward', 'mouse');
}
function onSideAux(e) {
  if (e.button === 3 || e.button === 4) e.preventDefault();
}
function onBrowserNavKey(e) {
  if (e.key !== 'BrowserBack' && e.key !== 'BrowserForward') return;
  e.preventDefault();
  if (!e.repeat) step(e.key === 'BrowserBack' ? 'back' : 'forward', 'key');
}
function onSwipeGuardWheel(e) {
  if (e.deltaX !== 0 || document.documentElement.classList.contains('book-pages')) {
    lastSwipeGuardAt = performance.now();
  }
}
const macSwipeNav = makeSwipeNav();
function hasHorizontalScroller(node) {
  for (let el = node?.nodeType === 1 ? node : node?.parentElement; el && el !== document.body && el !== document.documentElement; el = el.parentElement) {
    if (el.scrollWidth > el.clientWidth + 1) {
      const ox = getComputedStyle(el).overflowX;
      if (ox === 'auto' || ox === 'scroll') return true;
    }
  }
  return false;
}
function onMacSwipeWheel(e) {
  if (!isMac && !document.documentElement.classList.contains('desktop-mac')) return;
  if (e.defaultPrevented
    || document.documentElement.classList.contains('book-pages')
    || state.route?.surface === 'graph'
    || document.body.classList.contains('graph-wide')
    || document.getElementById('main')?.inert
    || document.querySelector('#finder:not([hidden]), .plate:not([hidden]), .orig-pane, .menu-list, .leaf-stage.active, .near-plate.here')
    || e.target?.closest?.('canvas, iframe, input, textarea, [contenteditable]')
    || hasHorizontalScroller(e.target)) {
    if (e.deltaX) macSwipeNav.reset();
    return;
  }
  const dir = macSwipeNav.feed(e);
  if (dir === 'back' && (history.state?.besideNote || behind())) step('back', 'swipe-wheel');
  else if (dir === 'forward' && ahead()) step('forward', 'swipe-wheel');
}

// ---------- the text last open, and where you were in it ----------
export function lastText(surface) {
  const saved = [surface === 'reader' && store.get('visiting', null)?.textId, store.get('last.' + surface, null)].find(id => id && canOpen(id));
  if (saved) return saved;
  return surface === 'studio' ? defaultChapter() : defaultText();
}
export function savedScroll(r) {
  if (!['reader', 'studio'].includes(r.surface) || r.query.get('at')) return null;
  const id = r.arg || lastText(r.surface);
  return id ? store.get('scroll.' + id, null) : null;
}

// ---------- the address of a thing ----------
/** The text of a book you were last in, or null. */
const leftAt = w => { const id = store.get('last.' + w.id, null), t = known(id); return t ? (t.workId === w.id ? t : null) : isChapter(id) ? { id } : null; };
/** How many chapters a book has. The page need not have been given them all. */
export const chapterCount = w => {
  const hds = headingsOf(w);
  if (hds.length) return hds.filter(h => !h.opening).length || hds.length;
  return w.chapterCount || (w.anchorTexts || []).length;
};
/** The chapter of a manuscript you wrote in last, or its first chapter. */
export function lastChapterOf(w) {
  if (!w) return null;
  const chapters = w.chapters || [];
  if (!chapters.length) return null;
  const saved = store.get('place.' + w.id, null);
  const placeN = saved && (!saved.kind || saved.kind === 'chapter') ? Number(saved.n) : 0;
  const placeCh = Number.isInteger(placeN) && placeN > 0 ? chapters.find(c => Number(c.n) === placeN) : null;
  const lastStudio = String(store.get('last.studio', '') || '');
  const lastN = lastStudio.startsWith(w.id + '/') ? Number(lastStudio.slice(w.id.length + 1)) : 0;
  const lastCh = Number.isInteger(lastN) && lastN > 0 ? chapters.find(c => Number(c.n) === lastN) : null;
  if (placeCh && lastCh && placeCh !== lastCh && store.when('last.studio') > store.when('place.' + w.id)) return lastCh;
  if (placeCh) return placeCh;
  if (lastCh) return lastCh;
  return firstChapterOf(w) || chapters[0] || null;
}
/** Whether a book or chapter id can currently be opened in the Reader. */
export function readableId(id) {
  if (!id || !canOpen(id)) return false;
  if (isChapter(id)) return true;
  if (A.typeOf(id) !== 'work') return false;
  const w = A.get(id);
  if (!w) return false;
  const count = w.chapterCount ?? (w.anchorTexts || []).length;
  const indexing = Boolean(A.meta && A.meta.indexing && A.meta.indexing.active);
  return count > 0 || (indexing && !A.isWorkTextsLoaded(id));
}
/** A book or chapter that has actually been opened before (never an unopened default fallback). */
function openedReaderId() {
  const direct = [store.get('visiting', null)?.textId, store.get('last.reader', null)].find(readableId);
  if (direct) return direct;
  let best = null, bestAt = -1;
  for (const w of A.works || []) {
    if (w.id.startsWith('ms-') || !readableId(w.id)) continue;
    const at = Math.max(store.when('place.' + w.id), store.when('last.' + w.id), Date.parse(w.lastOpened || '') || 0);
    const hasHistory = at > 0 || (w.progress || 0) > 0 || (w.timesRead || 0) > 0
      || /read|finish/i.test(String(w.status || '').replace(/\bunread\b/gi, ''));
    if (hasHistory && at > bestAt) { bestAt = at; best = w.id; }
  }
  return best;
}
/** Single source for what Reader opens (and what the left bar names beside Reader). */
export function readerTarget(arg = null, { openedOnly = false } = {}) {
  const id = openedOnly
    ? ([arg, openedReaderId()].find(readableId) || null)
    : ([arg, lastText('reader'), defaultText(), ...(A.works || []).map(w => w.id)].find(readableId) || null);
  if (!id) return null;
  const obj = known(id);
  const work = obj
    ? ((obj.workId && A.get(obj.workId)) || obj)
    : (isChapter(id)
      ? (A.get(A.texts.find(x => x.id === id)?.workId) || (A.works || []).find(w => w.anchorTexts?.includes(id)) || null)
      : null);
  if (!work || work.id.startsWith('ms-')) return null;
  return {
    id,
    work,
    href: openTarget(work.id) || '#reader/' + id,
    label: work.short || work.title || '',
    title: work.title || work.short || '',
  };
}
/** Single source for what Studio resumes (and what the left bar names beside Studio). */
export function studioTarget() {
  const all = A.manuscripts || [];
  if (!all.length) return null;
  const lastId = String(store.get('last.studio', '') || '').split('/')[0];
  const ms = (lastId && all.find(m => m.id === lastId)) || all[0];
  if (!ms) return null;
  const ch = lastChapterOf(ms);
  const label = ch
    ? (ch.title || ((ms.chapters || []).length > 1 ? `Chapter ${ch.n}` : (ms.title || `Chapter ${ch.n}`)))
    : (ms.title || '');
  return {
    ms,
    chapter: ch,
    href: ch ? '#studio/' + ch.id : '#studio/' + ms.id,
    homeHref: '#studio/' + ms.id + '/home',
    label,
    title: ms.title && ch?.title ? `${ms.title} — ${ch.title}` : label,
  };
}
/** Where opening a book or a manuscript goes: where you left it, or its start, also when you have read it to its end. */
export function openTarget(id) {
  const w = id && A.get(id);
  if (!w) return null;
  if (id.startsWith('ms-')) { const ch = lastChapterOf(w); return '#studio/' + (ch ? ch.id : id); }
  return '#reader/' + id + (through(w) ? '?from=start' : '');   // the Reader opens a book where you left it
}
export function openLabel(w) {
  if (!w) return 'Open';
  if (w.id.startsWith('ms-')) return 'Write';
  if (through(w)) return 'Read again';
  const text = leftAt(w);
  const place = store.get('place.' + w.id, null);
  if (text || place) {
    const hds = headingsOf(w);
    const name = hds.length
      ? chapterNameAt(w, place || (text ? { textId: text.id } : null), text, { skipOpening: true, hideRange: true })
      : (text && !pageRange(text.title || text.label) && chapterCount(w) > 1 ? text.label : '');
    return 'Continue' + (name && name.length <= 24 ? ', ' + name.replace(/^Chapter/, 'chapter') : '');
  }
  return chapterCount(w) ? 'Read' : 'Open';
}
/** Where anything in the archive can be seen, by its id. */
export function hrefFor(id) {
  const x = A.get(id);
  switch (A.typeOf(id)) {
    case 'block': case 'footnote': return '#reader/' + id.split(':')[0] + '?at=' + id;
    case 'text': return '#reader/' + id;
    case 'annotation': return '#reader/' + (x.textId || x.workId) + '?at=' + id;
    case 'passage': return '#reader/' + x.workId + '?at=' + id;
    case 'work': case 'manuscript': return openTarget(id);
    case 'chapter': return '#studio/' + id;
    case 'memory': return '#human-memory/' + id;
    case 'summons': return x.two ? '#two/' + id : x.anchor && x.anchor.ref && x.anchor.ref !== id ? hrefFor(x.anchor.ref) : null;
    default: if (A.typeOf(String(id).split(':')[0]) === 'chapter') return hrefFor(String(id).split(':')[0]); // a paragraph of a draft
      if (String(id).startsWith('note:')) return '#human-memory/n/' + enc(id.slice(5));
      return isChapter(id) ? '#reader/' + id : chapterOf(id) ? '#reader/' + chapterOf(id) + '?at=' + id : null;
  }
}
