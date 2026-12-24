/* What the app remembers between visits: the theme, where you were, what you kept. The server keeps it
   beside the archive, and hands it over in /api/start.js before the page is drawn. */
import { api } from './archive.js';

const META = window.ALEXANDRIA_STATE_META || {};
const ARCHIVE = typeof META.archive === 'string' && META.archive ? META.archive : 'default';
const PENDING_KEY = 'alexandria:state-pending:' + ARCHIVE;
const SEQ_KEY = 'alexandria:state-seq:' + ARCHIVE;
const FRESH = new URLSearchParams(location.search).has('fresh');
const FORBIDDEN = new Set(['__proto__', 'constructor', 'prototype', '_rev']);
const encoder = typeof TextEncoder === 'function' ? new TextEncoder() : null;

let memory = { ...window.ALEXANDRIA_STATE };
const timers = Object.create(null);
const unsent = new Set();           // keys whose value the server has not been told yet
const inFlight = new Set();         // keys currently being sent, so a closing tab does not drop them
const keySeq = Object.create(null); // latest monotonic seq issued for each key in this window
let seqFloor = typeof META.seq === 'number' && Number.isSafeInteger(META.seq) && META.seq > 0 ? META.seq : 0;
let sending = Promise.resolve();    // one after the other, so that an older value never arrives last
const edits = Object.create(null);  // changes made here that the server has not confirmed it saved
const restored = new Set();         // keys brought back from the browser's copy, not yet on the server

function readPending() {
  try {
    const raw = localStorage.getItem(PENDING_KEY);
    const parsed = raw ? JSON.parse(raw) : null;
    return parsed && typeof parsed === 'object' && !Array.isArray(parsed) ? parsed : {};
  } catch { return {}; }
}

function writePending(map) {
  try {
    if (Object.keys(map).length === 0) localStorage.removeItem(PENDING_KEY);
    else localStorage.setItem(PENDING_KEY, JSON.stringify(map));
  } catch {}
}

function nextSeq() {
  let cur = seqFloor;
  try {
    const stored = Number(localStorage.getItem(SEQ_KEY));
    if (Number.isSafeInteger(stored) && stored > cur) cur = stored;
  } catch {}
  const next = Math.max(Date.now() * 1000, cur + 1);
  seqFloor = next;
  try { localStorage.setItem(SEQ_KEY, String(next)); } catch {}
  return next;
}

function savePending(key, value, seq) {
  const map = readPending();
  const prev = map[key];
  if (prev && typeof prev.s === 'number' && prev.s > seq) return;
  map[key] = value === undefined ? { s: seq } : { v: value, s: seq };
  writePending(map);
}

function clearPending(key, seq) {
  const map = readPending();
  const cur = map[key];
  if (!cur || typeof cur.s !== 'number' || cur.s <= seq) {
    if (key in map) {
      delete map[key];
      writePending(map);
    }
  }
}

const canKeepalive = payload => {
  try {
    const s = JSON.stringify(payload);
    return encoder ? encoder.encode(s).length <= 48000 : s.length <= 20000;
  } catch { return false; }
};

async function send(key, opts) {
  if (!unsent.delete(key)) return;
  const value = memory[key];
  const seq = keySeq[key];
  const payload = seq ? { key, value, seq } : { key, value };
  const reqOpts = opts || (canKeepalive(payload) ? { keepalive: true } : undefined);
  inFlight.add(key);
  try {
    await api('PUT', '/api/state', payload, reqOpts);
    restored.delete(key);
    if (seq) clearPending(key, seq);
  } catch (err) {
    if (err && (err.status === 400 || err.status === 413)) {
      if (seq) clearPending(key, seq);
    } else if (keySeq[key] === seq) {
      unsent.add(key);
    }
    throw err;
  } finally {
    inFlight.delete(key);
  }
}

// Recover unconfirmed writes kept in localStorage across a quick reload or reopen, and drop confirmed ones.
if (!FRESH) {
  const serverKeys = META.keys && typeof META.keys === 'object' ? META.keys : {};
  const pending = readPending();
  let changed = false;
  const replay = [];
  for (const [k, entry] of Object.entries(pending)) {
    if (FORBIDDEN.has(k) || !entry || typeof entry.s !== 'number' || !Number.isSafeInteger(entry.s) || entry.s <= 0) {
      delete pending[k];
      changed = true;
      continue;
    }
    if (entry.s > seqFloor) seqFloor = entry.s;
    const confirmed = typeof serverKeys[k] === 'number' ? serverKeys[k] : 0;
    if (entry.s <= confirmed) {
      delete pending[k];
      changed = true;
    } else {
      if ('v' in entry) memory[k] = entry.v;
      else delete memory[k];
      keySeq[k] = entry.s;
      unsent.add(k);
      restored.add(k);
      replay.push(k);
    }
  }
  if (changed) writePending(pending);
  for (const k of replay) sending = sending.then(() => send(k)).catch(() => {});
}

// A new value, remembered here and kept in the browser until the server has it.
function hold(key, value) {
  const seq = nextSeq();
  if (value === undefined) delete memory[key];
  else memory[key] = value;
  keySeq[key] = seq;
  savePending(key, value, seq);
  unsent.add(key);
  clearTimeout(timers[key]);
}

export const store = {
  get(key, fallback) { return key in memory ? memory[key] : fallback; },
  /** When this was last set, in milliseconds, on this computer or another; 0 when it is not remembered. */
  when(key) { return key in memory ? Math.max(keySeq[key] || 0, (META.keys && META.keys[key]) || 0) / 1000 : 0; },
  /** Whether a saved reading place exists for this chapter, or you are at a passage in it that you came for. */
  hasPlace(textId) { return Object.entries(memory).some(([k, v]) => (k === 'visiting' || k.startsWith('place.')) && v && v.textId === textId); },
  set(key, value, { immediate = false } = {}) {
    if (FORBIDDEN.has(key)) return;
    hold(key, value);
    if (immediate) {
      sending = sending.then(() => send(key)).catch(() => {});
      return;
    }
    timers[key] = setTimeout(() => { sending = sending.then(() => send(key)).catch(() => {}); }, /^(scroll|place)\./.test(key) ? 300 : 80);
  },
  /** Changes a value that another window may have changed too: change(old) makes only your own change
      (and may be run twice), here at once and then on what the archive has now. Resolves when that is done. */
  change(key, change) {
    if (FORBIDDEN.has(key)) return Promise.resolve();
    (edits[key] ||= []).push(change);
    hold(key, change(memory[key])); // at once: for the screen, and for a window that closes now
    return (sending = sending.then(async () => {
      const mine = edits[key];
      if (!mine?.length) return;
      // A value brought back after a reload holds changes the server never had: yours go on top of that.
      const there = restored.has(key) ? null : await api('GET', '/api/state').then(r => r.state, () => null), count = mine.length;
      hold(key, there ? mine.reduce((value, f) => f(value), there[key]) : memory[key]);
      await send(key);
      mine.splice(0, count); // only now: a save that failed is laid on again with your next change
    }).catch(() => {}));
  },
  /** Tells the archive now what it has not been told yet. Resolves when it has answered. */
  settled() {
    for (const key of unsent) {
      clearTimeout(timers[key]);
      sending = sending.then(() => send(key)).catch(() => {});
    }
    return sending;
  },
  /** Starts with nothing remembered. What is kept on disk stays until something new is set. */
  forget() {
    memory = {};
    for (const k of Object.keys(timers)) { clearTimeout(timers[k]); delete timers[k]; }
    unsent.clear();
    for (const k of Object.keys(edits)) delete edits[k];
    restored.clear();
    for (const k of Object.keys(keySeq)) delete keySeq[k];
  },
};

// The window closes: whatever is still waiting or in flight goes now, and outlives the page.
addEventListener('pagehide', () => {
  for (const key of new Set([...unsent, ...inFlight])) {
    clearTimeout(timers[key]);
    unsent.add(key);
    const seq = keySeq[key];
    const payload = seq ? { key, value: memory[key], seq } : { key, value: memory[key] };
    send(key, canKeepalive(payload) ? { keepalive: true } : undefined).catch(() => {});
  }
});
