/* What the app remembers between visits: the theme, where you were, what you kept. The server keeps it
   beside the archive, and hands it over in /api/start.js before the page is drawn. */
import { api, WINDOW } from './archive.js';
import { laid } from './laid.js';

const META = window.ALEXANDRIA_STATE_META || {};
const ARCHIVE = typeof META.archive === 'string' && META.archive ? META.archive : 'default';
const PENDING_KEY = 'alexandria:state-pending:' + ARCHIVE;
const PART_KEY = PENDING_KEY + ' ';  // what one window did to one list: a record of its own, so that no other window writes over it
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
const bases = Object.create(null);  // lists changed here: what the archive had before what it has not been told yet
const taken = Object.create(null);  // the records that were found when this window opened, and are sent with its own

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

const partOf = key => PART_KEY + key + ' ' + WINDOW;
function savePart(key) {
  try { localStorage.setItem(partOf(key), JSON.stringify({ k: key, b: bases[key], v: memory[key] })); } catch {}
}
/** The server has it. A record of another window that has grown since is left for that one. */
function clearParts(key) {
  try {
    if (!(key in bases)) localStorage.removeItem(partOf(key));
    for (const [name, was] of taken[key] || []) if (localStorage.getItem(name) === was) localStorage.removeItem(name);
  } catch {}
  delete taken[key];
}

const canKeepalive = payload => {
  try {
    const s = JSON.stringify(payload);
    return encoder ? encoder.encode(s).length <= 48000 : s.length <= 20000;
  } catch { return false; }
};

const message = key => ({ key, value: memory[key], ...(keySeq[key] && { seq: keySeq[key] }), ...(key in bases && { base: bases[key] }) });

async function send(key, opts) {
  if (!unsent.delete(key)) return;
  const payload = message(key), { value, seq } = payload;
  const reqOpts = opts || (canKeepalive(payload) ? { keepalive: true } : undefined);
  inFlight.add(key);
  try {
    const done = await api('PUT', '/api/state', payload, reqOpts);
    if (payload.base && key in bases) {
      // What another window did is in it now, and what you did here meanwhile goes on top.
      const now = Array.isArray(done?.state?.[key]) ? done.state[key] : value;
      if (keySeq[key] === seq) { memory[key] = now; delete bases[key]; }
      else { memory[key] = laid(now, value, memory[key]); bases[key] = now; savePart(key); }
      clearParts(key);
    }
    if (seq) clearPending(key, seq);
  } catch (err) {
    if (err && (err.status === 400 || err.status === 413)) {
      if (payload.base && keySeq[key] === seq) { delete bases[key]; clearParts(key); }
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
      replay.push(k);
    }
  }
  if (changed) writePending(pending);
  try {
    for (const name of Object.keys(localStorage).filter(n => n.startsWith(PART_KEY)).sort()) {
      const raw = localStorage.getItem(name);
      let part = null;
      try { part = JSON.parse(raw); } catch {}
      if (!part || typeof part.k !== 'string' || FORBIDDEN.has(part.k) || !Array.isArray(part.b) || !Array.isArray(part.v)) { localStorage.removeItem(name); continue; }
      const k = part.k;
      if (!(k in bases)) { bases[k] = Array.isArray(memory[k]) ? memory[k] : []; replay.push(k); }
      memory[k] = laid(memory[k], part.b, part.v);
      (taken[k] ||= []).push([name, raw]);
      keySeq[k] = nextSeq();
      unsent.add(k);
    }
  } catch {}
  for (const k of replay) sending = sending.then(() => send(k)).catch(() => {});
}

// A new value, remembered here and kept in the browser until the server has it.
function hold(key, value) {
  const seq = nextSeq();
  if (value === undefined) delete memory[key];
  else memory[key] = value;
  keySeq[key] = seq;
  if (key in bases) savePart(key); else savePending(key, value, seq);
  unsent.add(key);
  clearTimeout(timers[key]);
}

export const store = {
  get(key, fallback) { return key in memory ? memory[key] : fallback; },
  /** When this was last set, in milliseconds, on this computer or another; 0 when it is not remembered. */
  when(key) { return key in memory ? Math.max(keySeq[key] || 0, (META.keys && META.keys[key]) || 0) / 1000 : 0; },
  /** Whether a saved reading place exists for this chapter. */
  hasPlace(textId) { return Object.entries(memory).some(([k, v]) => k.startsWith('place.') && v && v.textId === textId); },
  set(key, value, { immediate = false } = {}) {
    if (FORBIDDEN.has(key)) return;
    hold(key, value);
    if (immediate) {
      sending = sending.then(() => send(key)).catch(() => {});
      return;
    }
    timers[key] = setTimeout(() => { sending = sending.then(() => send(key)).catch(() => {}); }, /^(scroll|place)\./.test(key) ? 300 : 80);
  },
  /** Changes a list that another window may have changed too: change(old) gives the list with your own change. The
      archive is told what you added and took away, and lays it on the list as it is there. Resolves when that is done. */
  change(key, change) {
    if (FORBIDDEN.has(key)) return Promise.resolve();
    const old = Array.isArray(memory[key]) ? memory[key] : [];
    bases[key] ||= old;
    hold(key, change(old));
    return (sending = sending.then(() => send(key)).catch(() => {}));
  },
  /** Starts with nothing remembered. What is kept on disk stays until something new is set. */
  forget() {
    memory = {};
    for (const k of Object.keys(timers)) { clearTimeout(timers[k]); delete timers[k]; }
    unsent.clear();
    for (const k of Object.keys(bases)) { delete bases[k]; delete taken[k]; }
    for (const k of Object.keys(keySeq)) delete keySeq[k];
  },
};

// The window closes: whatever is still waiting or in flight goes now, and outlives the page.
addEventListener('pagehide', () => {
  for (const key of new Set([...unsent, ...inFlight])) {
    clearTimeout(timers[key]);
    unsent.add(key);
    send(key, canKeepalive(message(key)) ? { keepalive: true } : undefined).catch(() => {});
  }
});
