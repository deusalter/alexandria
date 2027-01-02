/* The archive as the page knows it: what the server sent (A), how to ask the server for something,
   reading everything again, the words of a chapter when they are needed, and what to open first.
   A comes without the words of your books. Until openChapter has brought a chapter, its blocks are empty. */
import { emit } from './bus.js';

export const A = typeof window !== 'undefined' ? window.ALEXANDRIA : null;
/** A file that names no author has none: nobody is called Unknown. */
export const nameless = w => { if (w.author === 'Unknown') w.author = w.authorSort = ''; return w; };
if (A) A.works.forEach(nameless);

export const AGENTS = ['claude', 'codex', 'antigravity'];
const AGENT_NAMES = { claude: 'Claude Code', codex: 'Codex', antigravity: 'Antigravity' };
export const agentName = id => AGENT_NAMES[id] || id;
/** Whose something is, in a word. */
export const provLabel = p => ({ book: 'book', human: 'yours', correspondent: 'received' }[p] || agentName(p));
export const date = iso => (iso ? A.formatDate(iso) : '');

/** This window's name, sent with what it writes, so that it can tell its own changes from others'. */
export const WINDOW = 'w-' + [...crypto.getRandomValues(new Uint32Array(4))].map((n) => n.toString(36)).join('');
/** Where the picture on a book's cover is. Another picture has another address, so that it is seen at once. */
const covered = new Map(); // when you last chose one, for the books where you did
export const newCover = w => covered.set(w.id, Date.now());
export const coverOf = w => w.cover.src || `/api/works/${encodeURIComponent(w.workId || w.id)}/cover?${[covered.get(w.workId || w.id) || '', w.cover.width, w.cover.height, String(w.spineColor || '').slice(1), w.cover.hash || ''].join('-')}`;

const WAIT_AFTER_MS = 1000;
let slowWrites = 0, waitEl = null;
function showWait(on) {
  if (typeof document === 'undefined' || !document.body) return;
  if (on) {
    if (!waitEl || !waitEl.isConnected) {
      waitEl = document.createElement('p');
      waitEl.id = 'busy-wait';
      waitEl.setAttribute('role', 'status');
      waitEl.setAttribute('aria-live', 'polite');
      waitEl.textContent = 'Waiting…';
      document.body.append(waitEl);
    }
  } else if (waitEl) {
    waitEl.remove();
    waitEl = null;
  }
}

/** Asks the server. Fails with a plain sentence that can be shown as it is. */
export async function api(method, url, body, opts = {}) {
  const headers = Object.assign({ 'X-Alexandria-Client': WINDOW }, opts.headers || {});
  const init = { method, headers, signal: opts.signal, keepalive: opts.keepalive, cache: 'no-store' };
  if (body !== undefined && body !== null) {
    if (opts.raw) init.body = body;
    else {
      if (!headers['Content-Type']) headers['Content-Type'] = 'application/json';
      init.body = JSON.stringify(body);
    }
  }
  const m = String(method || 'GET').toUpperCase();
  const trackWait = (m === 'PUT' || m === 'POST' || m === 'PATCH' || m === 'DELETE')
    && !opts.quietWait
    && !/^\/api\/(?:agents|import|backup|reading\/clock|book-pages|chunk-cuts|connections)\b/.test(String(url || ''));
  let waitShown = false;
  const waitTimer = trackWait && typeof setTimeout === 'function'
    ? setTimeout(() => {
        waitShown = true;
        slowWrites += 1;
        if (slowWrites === 1) { showWait(true); emit('api:waiting', { waiting: true }); }
      }, WAIT_AFTER_MS)
    : null;
  let res;
  try {
    try {
      res = await fetch(url, init);
    } catch (err) {
      const e = new Error('Could not reach the local server.');
      e.offline = true;
      e.cause = err;
      throw e;
    }
    const type = res.headers.get('content-type') || '';
    const data = type.includes('application/json') ? await res.json().catch(() => ({})) : await res.text();
    if (!res.ok) {
      const e = new Error((data && typeof data === 'object' && data.error) || `Request failed (${res.status}).`);
      e.status = res.status;
      e.data = data;
      throw e;
    }
    if (m !== 'GET' && /^\/api\/(?:scholar\/sources|sources|works\/[^/]+\/source)(?:\/|\?|$)/.test(String(url || ''))) {
      emit('sources:changed');
    }
    return data;
  } finally {
    if (waitTimer) clearTimeout(waitTimer);
    if (waitShown) {
      slowWrites = Math.max(0, slowWrites - 1);
      if (slowWrites === 0) { showWait(false); emit('api:waiting', { waiting: false }); }
    }
  }
}

// ---------- the words of a chapter ----------
const missing = new Set(); // chapters the server says are not there
const inUse = new Set();   // chapters on screen: these keep their words
const onDemand = () => !!(A.meta && A.meta.chaptersOnDemand); // the server left most chapters out of A.texts
const CHAPTER = /^t-[^:]+$/;

/** Whether an id is a chapter, one of which nothing is known here yet included. */
export const isChapter = id => A.typeOf(id) === 'text' || (onDemand() && !A.get(id) && CHAPTER.test(id || '') && !missing.has(id));
/** The chapter that something named by its place in one (t-…:2) is in. */
export const chapterOf = ref => { const id = String(ref || '').split(':')[0]; return id !== ref && isChapter(id) ? id : null; };
/** Whether an id can be opened: it is here, or it is a chapter that can be asked for. */
export const canOpen = id => !!id && (!!A.get(id) || isChapter(id));
/** Whether a chapter's words are here. */
export const hasWords = id => A.isTextLoaded(id) || !!(A.get(id) || {})._blocksLoaded;

const coming = new Map(); // chapters, and books whose list of chapters, that are on their way, with how each is asked for
/** Asks A for something. When the archive was read again meanwhile, the answer went to the old one: it is asked for again.
    Reading it again brings what is coming too, so the second time it is there, however often the archive is read. */
async function bring(how, id, ...more) {
  coming.set(id, how);
  try {
    for (;;) {
      const ask = A[how], got = await ask(id, ...more);
      if (A[how] === ask) return got;
    }
  } finally { coming.delete(id); }
}
/** Brings the list of a book's chapters. */
export const openBook = id => bring('loadWorkTexts', id);
/** Brings a chapter's words, and the list of its book's chapters. */
export async function openChapter(id, from = A) {
  let text;
  try { text = await (from === A ? bring('loadText', id, { prefetch: false }) : from.loadText(id, { prefetch: false })); }
  catch (e) { if (e.message === 'Chapter not found.') missing.add(id); throw e; }
  if (from.loadWorkTexts && text.workId) await (from === A ? openBook(text.workId) : from.loadWorkTexts(text.workId)).catch(e => console.error(e));
  return text;
}
/** Keeps a chapter's words while it is on screen, and brings its neighbours' so that turning to them is immediate.
    Returns a function that lets them go. */
export function keepChapter(id) {
  inUse.add(id); A.pinText(id);
  // Read again between its coming and its being drawn, the archive has it no more: bring it once again.
  if (!A.isTextLoaded(id) || !A.isWorkTextsLoaded(A.get(id).workId)) openChapter(id).then(() => emit('archive:named', { id }), () => {});
  let prefetchTimer = 0, prefetchRaf1 = 0, prefetchRaf2 = 0, prefetchIdle = 0;
  const deferPrefetch = () => {
    prefetchRaf2 = 0;
    prefetchTimer = setTimeout(() => {
      prefetchTimer = 0;
      if (!inUse.has(id)) return;
      if (typeof globalThis.requestIdleCallback === 'function') {
        prefetchIdle = globalThis.requestIdleCallback(() => { prefetchIdle = 0; if (inUse.has(id)) A.prefetchNeighbours(id); }, { timeout: 600 });
      } else {
        A.prefetchNeighbours(id);
      }
    }, 140);
  };
  if (typeof requestAnimationFrame === 'function') {
    prefetchRaf1 = requestAnimationFrame(() => { prefetchRaf1 = 0; prefetchRaf2 = requestAnimationFrame(deferPrefetch); });
  } else {
    deferPrefetch();
  }
  return () => {
    if (prefetchRaf1) cancelAnimationFrame(prefetchRaf1);
    if (prefetchRaf2) cancelAnimationFrame(prefetchRaf2);
    if (prefetchIdle && typeof globalThis.cancelIdleCallback === 'function') globalThis.cancelIdleCallback(prefetchIdle);
    clearTimeout(prefetchTimer);
    inUse.delete(id); A.unpinText(id);
  };
}
/** What is known of something. A chapter of which nothing is known is asked for, and archive:named says when it is here. */
const asked = new Set();
export function known(id) {
  const x = id ? A.get(id) : null;
  if (x || !id || !isChapter(id) || asked.has(id)) return x;
  asked.add(id);
  openChapter(id).then(() => emit('archive:named', { id }), () => {}).finally(() => asked.delete(id));
  return null;
}

// ---------- reading it again ----------
let writes = 0;                  // notes, days or conversations changed here
let reading = Promise.resolve(); // one reading at a time, in the order they were asked for

/** Reads the archive again into the same A, so everything holding A sees what is new.
    changes says what was written, when the caller knows. unless: asked when all has been read; when it says
    yes, nothing is taken in, nobody is told, and it gives back false instead of A. */
export function refresh(changes = [], { unless = null } = {}) {
  const next = reading.then(() => readAgain(changes, unless));
  reading = next.catch(() => {});
  return next;
}
async function readAgain(changes, unless) {
  let fresh, at;
  do { // a note written meanwhile may not be in what came back
    at = writes;
    const { ticket } = await api('POST', '/api/session/ticket');
    fresh = await new Promise((resolve, reject) => {
      const prev = window.ALEXANDRIA;
      const s = document.createElement('script');
      s.src = '/api/corpus.js?mode=lean&ticket=' + encodeURIComponent(ticket) + '&t=' + Date.now();
      s.onload = () => {
        const next = window.ALEXANDRIA;
        window.ALEXANDRIA = prev;
        s.remove();
        resolve(next);
      };
      s.onerror = () => {
        window.ALEXANDRIA = prev;
        s.remove();
        reject(new Error('Could not read the archive again.'));
      };
      document.head.appendChild(s);
    });
    if (!fresh || typeof fresh !== 'object') throw new Error('Could not read the archive again.');
    missing.clear();
    // What is on screen keeps its words, also when you turn to another chapter meanwhile.
    const brought = new Set();
    for (let id; (id = [...inUse, ...coming.keys()].find(x => !brought.has(x)));) { brought.add(id); await (coming.get(id) === 'loadWorkTexts' ? fresh.loadWorkTexts(id) : openChapter(id, fresh)).catch(() => {}); }
    inUse.forEach(id => fresh.pinText(id));
  } while (at !== writes);
  fresh.works.forEach(nameless);
  if (unless && unless()) return false;
  const descs = Object.getOwnPropertyDescriptors(fresh);
  for (const key of Object.keys(descs)) {
    const have = Object.getOwnPropertyDescriptor(A, key);
    if (have && have.configurable === false) { if (have.writable) A[key] = fresh[key]; }
    else Object.defineProperty(A, key, descs[key]);
  }
  window.ALEXANDRIA = A;
  emit('archive:changed', { changes });
  return A;
}

/** Puts a server-saved conversation summary into A.summons at once (or with null removes one that was trashed),
    and bumps writes so an older in-flight refresh() re-reads instead of reverting it. */
export function putSummons(id, summons) {
  if (!id) return;
  writes++;
  if (!summons) {
    if (Array.isArray(A.summons)) {
      const i = A.summons.findIndex(s => s.id === id);
      if (i >= 0) {
        A.summons.splice(i, 1);
        A.reindex();
      }
    }
    return;
  }
  const have = A.get(id);
  if (have) Object.assign(have, summons);
  else {
    if (!Array.isArray(A.summons)) A.summons = [];
    A.summons.push({ id, ...summons });
    A.reindex();
  }
}

/** Puts a day's words here once they are saved. A reading that began before that is done again, or it would bring the older ones back. */
export function putWords(id, paragraphs) {
  writes++;
  const have = A.get(id);
  if (have) have.text = paragraphs;
}

/** Puts a note the server has just written, or with null takes one it has removed, without reading the archive again. */
export function putNote(id, note) {
  writes++;
  const have = A.get(id), was = have || note;
  if (have && note) Object.assign(have, note);
  else {
    if (note) A.annotations.push(note);
    else if (have) A.annotations.splice(A.annotations.indexOf(have), 1);
    const work = have || note ? A.get(was.workId) : null;
    if (work) work.annotationCount = Math.max(0, (work.annotationCount || 0) + (note ? 1 : -1));
    A.reindex();
  }
  emit('archive:changed', { changes: [{ kind: 'annotation', action: !note ? 'remove' : have ? 'change' : 'add', id, workId: was && was.workId, textId: was && was.textId }] });
}

// ---------- what to open when nothing was chosen ----------
const suggested = kind => {
  const id = A.meta && A.meta.defaults && A.meta.defaults[kind];
  return id && A.get(id) ? id : null;
};
export function defaultWork() {
  return suggested('work') || (A.works.length ? A.works[0].id : null);
}
export function defaultText() {
  if (suggested('text')) return suggested('text');
  const work = A.works.find(w => w.anchorTexts && w.anchorTexts.length);
  return work ? work.anchorTexts[0] : defaultWork();
}
/** The chapter a manuscript opens on: the first one with words in it. */
export function firstChapterOf(ms) {
  const chapters = (ms && ms.chapters) || [];
  return chapters.find(c => c.hasFullText || (c.text && c.text.length)) || chapters[0] || null;
}
export function defaultChapter() {
  if (suggested('chapter')) return suggested('chapter');
  const ch = firstChapterOf(A.get(suggested('manuscript')) || A.manuscripts[0]);
  return ch ? ch.id : null;
}
