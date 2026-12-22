/* The archive as the page knows it: what the server sent (A), how to ask the server for something,
   reading everything again, the words of a chapter when they are needed, and what to open first.
   A comes without the words of your books. Until openChapter has brought a chapter, its blocks are empty. */
import { emit } from './bus.js';

export const A = window.ALEXANDRIA;
/** A file that names no author has none: nobody is called Unknown. */
export const nameless = w => { if (w.author === 'Unknown') w.author = w.authorSort = ''; return w; };
if (A) A.works.forEach(nameless);

export const AGENTS = ['claude', 'codex', 'antigravity'];
const AGENT_NAMES = { claude: 'Claude Code', codex: 'Codex', antigravity: 'Antigravity' };
export const agentName = id => AGENT_NAMES[id] || id;
/** Whose something is, in a word. */
export const provLabel = p => ({ book: 'book', human: 'yours', correspondent: 'received' }[p] || agentName(p));
export const date = iso => (iso ? A.formatDate(iso) : '');

/** Where the picture on a book's cover is. Another picture has another address, so that it is seen at once. */
const covered = new Map(); // when you last chose one, for the books where you did
export const newCover = w => covered.set(w.id, Date.now());
export const coverOf = w => `/api/works/${encodeURIComponent(w.workId || w.id)}/cover?${[covered.get(w.workId || w.id) || '', w.cover.width, w.cover.height, String(w.spineColor || '').slice(1)].join('-')}`;

/** Asks the server. Fails with a plain sentence that can be shown as it is. */
export async function api(method, url, body, opts = {}) {
  const headers = Object.assign({}, opts.headers || {});
  const init = { method, headers, signal: opts.signal, keepalive: opts.keepalive, cache: 'no-store' };
  if (body !== undefined && body !== null) {
    if (opts.raw) init.body = body;
    else {
      if (!headers['Content-Type']) headers['Content-Type'] = 'application/json';
      init.body = JSON.stringify(body);
    }
  }
  let res;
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
  return data;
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

/** Brings a chapter's words, and the list of its book's chapters. */
export async function openChapter(id, from = A) {
  let text;
  try { text = await from.loadText(id, { prefetch: false }); }
  catch (e) { if (e.message === 'Chapter not found.') missing.add(id); throw e; }
  if (from.loadWorkTexts && text.workId) await from.loadWorkTexts(text.workId).catch(e => console.error(e));
  return text;
}
/** Keeps a chapter's words while it is on screen, and brings its neighbours' so that turning to them is immediate.
    Returns a function that lets them go. */
export function keepChapter(id) {
  inUse.add(id); A.pinText(id);
  A.prefetchNeighbours(id);
  return () => { inUse.delete(id); A.unpinText(id); };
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
let writes = 0;                  // notes or conversations changed here
let reading = Promise.resolve(); // one reading at a time, in the order they were asked for
const keptSummons = new Map();   // conversations written here, so a lagging corpus never reverts them

const turnCountOf = s =>
  Array.isArray(s && s.turns) && s.turns.length
    ? s.turns.length
    : ((s && (s.prompt || (Array.isArray(s.response) ? s.response.length : s.response))) ? 2 : 0) +
      (Array.isArray(s && s.followups) ? s.followups.length : 0);

/** Reads the archive again into the same A, so everything holding A sees what is new.
    changes says what was written, when the caller knows. */
export function refresh(changes = []) {
  const next = reading.then(() => readAgain(changes));
  reading = next.catch(() => {});
  return next;
}
async function readAgain(changes) {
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
    for (let id; (id = [...inUse].find(x => !brought.has(x)));) { brought.add(id); await openChapter(id, fresh).catch(() => {}); }
    inUse.forEach(id => fresh.pinText(id));
  } while (at !== writes);
  fresh.works.forEach(nameless);
  if (keptSummons.size && Array.isArray(fresh.summons)) {
    let added = false;
    for (const [id, kept] of keptSummons) {
      const inFresh = fresh.get(id);
      if (!inFresh) {
        if (kept._seen) keptSummons.delete(id);
        else {
          const { _seen: _, ...plain } = kept;
          fresh.summons.push({ ...plain, turns: kept.turns ? kept.turns.map(t => ({ ...t })) : undefined });
          added = true;
        }
      } else {
        kept._seen = true;
        const freshN = turnCountOf(inFresh), keptN = turnCountOf(kept);
        if (freshN > keptN) keptSummons.delete(id);
        else if (keptN > freshN || (kept.turns && !inFresh.turns)) {
          const { _seen: _, ...plain } = kept;
          Object.assign(inFresh, plain, { turns: kept.turns ? kept.turns.map(t => ({ ...t })) : inFresh.turns });
        }
      }
    }
    if (added) fresh.reindex();
  }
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

/** Puts a conversation the server has just written into A.summons at once, so opening it again has the newest
    turns before refresh() finishes (and an older corpus read cannot revert it). With null, removes it. */
export function putSummons(id, summons) {
  if (!id) return;
  writes++;
  const have = A.get(id);
  if (!summons) {
    keptSummons.delete(id);
    if (have && Array.isArray(A.summons)) {
      const i = A.summons.indexOf(have);
      if (i >= 0) A.summons.splice(i, 1);
      A.reindex();
    }
    return;
  }
  const prev = keptSummons.get(id);
  const copy = { ...summons, id, ...(Array.isArray(summons.turns) ? { turns: summons.turns.map(t => ({ ...t })) } : {}) };
  keptSummons.set(id, { ...copy, _seen: Boolean(prev && prev._seen) });
  if (have) Object.assign(have, copy);
  else {
    if (!Array.isArray(A.summons)) A.summons = [];
    A.summons.push(copy);
    A.reindex();
  }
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

// While a cold archive is still indexing in the background, listen to /api/events so the
// Library fills as books are read, and close the stream as soon as indexing finishes.
if (typeof EventSource === 'function' && A && A.meta && A.meta.indexing && A.meta.indexing.active) {
  let es = null;
  let timer = null;
  let pendingChanges = [];
  const stopWatchingIndex = () => {
    if (timer) { clearTimeout(timer); timer = null; }
    if (es) { try { es.close(); } catch {} es = null; }
  };
  const scheduleRefresh = (changes) => {
    if (Array.isArray(changes) && changes.length) pendingChanges.push(...changes);
    if (timer) return;
    timer = setTimeout(async () => {
      timer = null;
      const batch = pendingChanges;
      pendingChanges = [];
      try {
        await refresh(batch);
      } catch {
        // ignore transient refresh failure during indexing
      }
      if (!(A && A.meta && A.meta.indexing && A.meta.indexing.active)) {
        stopWatchingIndex();
      }
    }, 200);
  };
  api('POST', '/api/session/ticket?target=events')
    .then(({ ticket }) => {
      if (!(A && A.meta && A.meta.indexing && A.meta.indexing.active)) return;
      es = new EventSource('/api/events?ticket=' + encodeURIComponent(ticket));
      es.addEventListener('change', (ev) => {
        try {
          const data = JSON.parse(ev.data || '{}');
          scheduleRefresh(data.changes || []);
        } catch {
          scheduleRefresh([]);
        }
      });
      es.addEventListener('reset', () => scheduleRefresh([]));
    })
    .catch(() => {});
  if (typeof window !== 'undefined' && window.addEventListener) {
    window.addEventListener('beforeunload', stopWatchingIndex);
  }
}
