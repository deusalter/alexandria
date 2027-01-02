// One foreground reader per server. No clock or history on the general archive response.
import { getState, putState } from '../writes.mjs';
import { openClock, removeReading, restoreReading, sessions, trimReading } from '../reading/sessions.mjs';
import { sittingPhrases } from '../reading/phrases.mjs';

const live = new Map(), paused = new Set();
const openReaders = new Map(); // server -> { clients: Map<clientId, { book, at }>, explicitBooks: Map<clientId, string | null>, listeners: Set<(book) => void> }
const OPEN_TTL_MS = 30 * 60 * 1000;

function openState(server) {
  if (!server) return null;
  let st = openReaders.get(server);
  if (!st) {
    st = { clients: new Map(), explicitBooks: new Map(), listeners: new Set() };
    openReaders.set(server, st);
    server.once('close', () => openReaders.delete(server));
  }
  return st;
}

function noteOpenBook(server, client, book, { explicit = false } = {}) {
  const st = openState(server);
  if (!st || !client) return;
  const next = book && typeof book === 'string' ? book : null;
  if (explicit) {
    st.explicitBooks.set(client, next);
  } else if (st.explicitBooks.has(client)) {
    const openBook = st.explicitBooks.get(client);
    // Keep the window's explicitly open book: a clock end on chapter turn does not clear it,
    // and only events for that same open book refresh its timestamp.
    if (openBook && next === openBook) {
      st.clients.set(client, { book: openBook, at: Date.now() });
    }
    return;
  }
  const prev = st.clients.get(client)?.book || null;
  if (next) {
    st.clients.set(client, { book: next, at: Date.now() });
  } else {
    st.clients.delete(client);
  }
  if (prev && prev !== next && !isBookOpenInReader(server, prev)) {
    for (const fn of st.listeners) {
      try { fn(prev); } catch {}
    }
  }
}

export function isBookOpenInReader(server, workId) {
  const st = openReaders.get(server);
  if (!st || !workId) return false;
  const now = Date.now();
  for (const [cid, rec] of st.clients) {
    if (now - rec.at > OPEN_TTL_MS) { st.clients.delete(cid); continue; }
    if (rec.book === workId) return true;
  }
  return false;
}

export function onReaderBookClosed(server, fn) {
  const st = openState(server);
  if (!st || typeof fn !== 'function') return () => {};
  st.listeners.add(fn);
  return () => st.listeners.delete(fn);
}

export function powerForReading(monitor) {
  for (const [stop, start] of [['lock-screen', 'unlock-screen'], ['suspend', 'resume']]) {
    monitor.on(stop, () => {
      paused.add(stop);
      for (const entry of live.values()) entry.stop();
    });
    monitor.on(start, () => paused.delete(stop));
  }
}

function reader(req, root) {
  const server = req.socket.server;
  if (live.has(server)) return live.get(server);
  const entry = {
    queue: Promise.resolve(), clock: null, owner: null,
    stop() {
      if (entry.owner) entry.clock.observe(entry.owner, 'blur');
      entry.owner = null;
    },
    run(fn) {
      const work = entry.queue.then(fn);
      entry.queue = work.catch(() => {});
      return work;
    },
    async close() {
      entry.stop();
      await entry.clock?.flush();
      entry.clock = null;
    },
    async receive(client, event, view, idle) {
      if (event === 'focus' && !entry.clock) {
        if ((await getState(root)).state['reading.keep'] === false) return { off: true };
        entry.clock = await openClock(root);
      }
      if (!entry.clock || paused.size) return { paused: true };
      if (event === 'focus') entry.owner = client;
      if (entry.owner !== client) return { paused: true };
      entry.clock.observe(client, event, view, idle);
      if (event === 'blur' || event === 'end') entry.owner = null;
      return { pace: entry.clock.pace(view?.book), any: entry.clock.any() };
    },
  };
  live.set(server, entry);
  server.once('close', () => { entry.stop(); live.delete(server); });
  return entry;
}

export const routes = [
  { method: 'GET', path: '/api/reading/sessions', async handler(req, res, { archiveDir, url, sendJson }) {
    const entry = reader(req, archiveDir), book = url.searchParams.get('book');
    const result = await entry.run(async () => {
      const keep = (await getState(archiveDir)).state['reading.keep'] !== false;
      if (book !== null && !keep) return { rows: [], active: null };
      await entry.clock?.flush();
      const all = await sessions(archiveDir);
      const active = keep && entry.owner ? entry.clock?.current?.() || null : null;
      if (book !== null) return { rows: all.filter(r => r.book === book), active: active?.book === book ? active : null };
      return { rows: all, active };
    });
    sendJson(res, 200, result);
  } },
  ...['remove', 'trim', 'restore'].map(action => ({
    method: 'POST', path: '/api/reading/sessions/' + action,
    async handler(req, res, { archiveDir, readJsonBody, sendJson }) {
      const body = await readJsonBody(req), entry = reader(req, archiveDir);
      const result = await entry.run(async () => {
        await entry.close();
        if (action === 'remove') return removeReading(archiveDir, body);
        if (action === 'trim') return trimReading(archiveDir, body);
        return restoreReading(archiveDir, body?.trash);
      });
      sendJson(res, 200, result);
    },
  })),
  { method: 'GET', path: '/api/reading/phrases', async handler(req, res, { archiveDir, url, sendJson }) {
    const raw = (url.searchParams.get('ids') || '').split(',').map(s => s.trim()).filter(s => s.length > 0 && s.length <= 120).slice(0, 40);
    if (!raw.length) { sendJson(res, 200, { phrases: {} }); return; }
    const entry = reader(req, archiveDir);
    const phrases = await entry.run(async () => {
      const want = new Set(raw);
      const all = await sessions(archiveDir);
      const matched = all.filter(r => want.has(r.id));
      return sittingPhrases(archiveDir, matched);
    });
    sendJson(res, 200, { phrases });
  } },
  { method: 'POST', path: '/api/reading/open', async handler(req, res, { readJsonBody, sendJson, httpError }) {
    const client = req.headers['x-alexandria-client'];
    const { book = null } = (await readJsonBody(req)) || {};
    if (!client) throw httpError(400, 'Client header required.');
    if (book !== null && (typeof book !== 'string' || book.length > 200)) throw httpError(400, 'Invalid book id.');
    noteOpenBook(req.socket.server, client, book, { explicit: true });
    sendJson(res, 200, { ok: true });
  } },
  { method: 'POST', path: '/api/reading/clock', async handler(req, res, { archiveDir, readJsonBody, sendJson, httpError }) {
    const client = req.headers['x-alexandria-client'], { event, view, idle } = await readJsonBody(req) || {};
    if (!client || !['focus', 'move', 'pulse', 'jump', 'blur', 'end'].includes(event)) throw httpError(400, 'Unknown reading event.');
    if (idle !== undefined && !(Number.isFinite(idle) && idle >= 0 && idle <= 86400)) throw httpError(400, 'Unknown reading event.');
    if (event === 'end') noteOpenBook(req.socket.server, client, null);
    else if (event !== 'blur' && view?.book) noteOpenBook(req.socket.server, client, view.book);
    const entry = reader(req, archiveDir);
    sendJson(res, 200, await entry.run(() => entry.receive(client, event, view, idle)));
  } },
  { method: 'GET', path: '/api/reading/keep', async handler(_req, res, { archiveDir, sendJson }) {
    sendJson(res, 200, { keep: (await getState(archiveDir)).state['reading.keep'] !== false });
  } },
  { method: 'PUT', path: '/api/reading/keep', async handler(req, res, { archiveDir, readJsonBody, sendJson, httpError }) {
    const { keep } = await readJsonBody(req) || {};
    if (typeof keep !== 'boolean') throw httpError(400, 'Choose whether to keep your reading time.');
    const entry = reader(req, archiveDir);
    await entry.run(async () => {
      if (!keep) await entry.close();
      await putState(archiveDir, { key: 'reading.keep', value: keep });
    });
    sendJson(res, 200, { keep });
  } },
];
