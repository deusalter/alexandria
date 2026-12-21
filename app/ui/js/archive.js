/* The archive as the page knows it: what the server sent (A), how to ask the server for something,
   reading everything again, and what to open first. */
import { emit } from './bus.js';

export const A = window.ALEXANDRIA;

export const AGENTS = ['claude', 'codex', 'antigravity'];
const AGENT_NAMES = { claude: 'Claude Code', codex: 'Codex', antigravity: 'Antigravity' };
export const agentName = id => AGENT_NAMES[id] || id;
/** Whose something is, in a word. */
export const provLabel = p => ({ book: 'book', human: 'yours', correspondent: 'received' }[p] || agentName(p));
export const date = iso => (iso ? A.formatDate(iso) : '');

/** Asks the server. Fails with a plain sentence that can be shown as it is. */
export async function api(method, url, body, opts = {}) {
  const headers = Object.assign({}, opts.headers || {});
  const init = { method, headers, signal: opts.signal, cache: 'no-store' };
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

/** Reads the whole archive again into the same A, so everything holding A sees what is new.
    changes says what was written, when the caller knows. */
let refreshQueue = Promise.resolve();
export function refresh(changes = []) {
  const run = async () => {
    const { ticket } = await api('POST', '/api/session/ticket');
    const fresh = await new Promise((resolve, reject) => {
      const prev = window.ALEXANDRIA;
      const s = document.createElement('script');
      s.src = '/api/corpus.js?ticket=' + encodeURIComponent(ticket) + '&t=' + Date.now();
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
    const descs = Object.getOwnPropertyDescriptors(fresh);
    for (const key of Object.keys(descs)) {
      const have = Object.getOwnPropertyDescriptor(A, key);
      if (have && have.configurable === false) { if (have.writable) A[key] = fresh[key]; }
      else Object.defineProperty(A, key, descs[key]);
    }
    window.ALEXANDRIA = A;
    emit('archive:changed', { changes });
    return A;
  };
  const next = refreshQueue.then(run, run);
  refreshQueue = next.catch(() => {});
  return next;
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
  if (A.texts.length) return A.texts[0].id;
  return defaultWork();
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
