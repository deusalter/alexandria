/* What the app remembers between visits: the theme, where you were, what you kept. The server keeps it
   beside the archive, and hands it over in /api/start.js before the page is drawn. */
import { api, WINDOW } from './archive.js';
import { emit, on } from './bus.js';
import { areDeeds, between, laid, latest } from './laid.js';

const META = (typeof window !== 'undefined' && window.ALEXANDRIA_STATE_META) || {};
const ARCHIVE = typeof META.archive === 'string' && META.archive ? META.archive : 'default';
const PENDING_KEY = 'alexandria:state-pending:' + ARCHIVE;
const DEEDS_KEY = PENDING_KEY + ' ';  // what one window did to one list: a record of its own, so that no other window writes over it
const SEQ_KEY = 'alexandria:state-seq:' + ARCHIVE;
const FRESH = typeof location !== 'undefined' && new URLSearchParams(location.search).has('fresh');
const FORBIDDEN = new Set(['__proto__', 'constructor', 'prototype', '_rev']);
const IS_PLACE = /^(place\.|last(?:\.|Place)|visiting$)/;
const IS_TURN_PLACE = /^(place\.|visiting$)/;
const IS_SLOW = /^(scroll\.|lately(?:\.|$))/;
const encoder = typeof TextEncoder === 'function' ? new TextEncoder() : null;
const byteLength = s => (encoder ? encoder.encode(s).length : s.length * 2);

let memory = { ...(typeof window !== 'undefined' && window.ALEXANDRIA_STATE) };
let forgot = false;
let forgotHistory = FRESH;
const timers = Object.create(null);
let batchTimer = 0, batchDelay = Infinity, batchSince = 0, batchDeadline = Infinity, batchFireAt = Infinity;
const saidAs = Object.create(null);  // each list or record as it was last set here, in words: changed where it lies, it would seem the same
const unsent = new Set();           // keys whose value the server has not been told yet
const inFlight = new Set();         // keys currently being sent, so a closing tab does not drop them
const keySeq = Object.create(null); // latest monotonic seq issued for each key in this window
const lastError = Object.create(null); // last send error per key, cleared on edit or successful send
let seqFloor = typeof META.seq === 'number' && Number.isSafeInteger(META.seq) && META.seq > 0 ? META.seq : 0;
let sending = Promise.resolve();    // one after the other, so that an older value never arrives last
const deeds = Object.create(null);  // what was put into a list or taken out of it, and the server has not confirmed (laid.js)
const found = Object.create(null);  // the records of other windows, or of this one before a reload, that are sent with them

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

function keepDeeds(key) {
  const name = DEEDS_KEY + key + ' ' + WINDOW;
  try { if (deeds[key]?.length) localStorage.setItem(name, JSON.stringify({ k: key, did: deeds[key] })); else localStorage.removeItem(name); } catch {}
}
// The server has these. A record of another window that has grown since stays for that window.
function told(key, did) {
  deeds[key] = (deeds[key] || []).filter(d => !did.includes(d));
  keepDeeds(key);
  try { for (const [name, was] of found[key] || []) if (localStorage.getItem(name) === was) localStorage.removeItem(name); } catch {}
  delete found[key];
}

const canKeepalive = payload => {
  try {
    const s = JSON.stringify(payload);
    return byteLength(s) <= 48000;
  } catch { return false; }
};

function keySize(key) {
  const raw = memory[key] === undefined ? '' : (JSON.stringify(memory[key]) || '');
  return byteLength(key) + byteLength(raw) + 48;
}

function packLots(keys) {
  const lots = [];
  let lot = [], size = 0;
  for (const key of keys) {
    if (!unsent.has(key)) continue;
    const n = keySize(key);
    if (lot.length && (lot.length >= 64 || size + n > 40000)) { lots.push(lot); lot = []; size = 0; }
    lot.push(key); size += n;
  }
  if (lot.length) lots.push(lot);
  return lots;
}

// What waits goes together, but at most 64 things and about 40 kB in one go, one lot after the other: a browser lets no more
// than that outlive the page at a time. When closing, or when a large value sits beside a reading place, reading places go
// first in their own small parcel so they keepalive and never wait on or break with big entries.
async function sendBatch(keys, opts, atOnce = false) {
  const placeKeys = [], otherKeys = [];
  let hasLarge = false, total = 0;
  for (const key of keys) {
    if (!unsent.has(key)) continue;
    const n = keySize(key);
    total += n;
    if (IS_PLACE.test(key)) placeKeys.push(key);
    else { otherKeys.push(key); if (n > 4000) hasLarge = true; }
  }
  const separate = placeKeys.length > 0 && otherKeys.length > 0 && (atOnce || hasLarge || total > 40000);
  const lots = separate ? [...packLots(placeKeys), ...packLots(otherKeys)] : packLots([...placeKeys, ...otherKeys]);
  if (atOnce) { await Promise.all(lots.map(one => sendLot(one, opts))); return; }
  let failed = null;
  for (const one of lots) await sendLot(one, opts).catch(err => { failed ||= err; });
  if (failed) throw failed;
}

async function sendLot(keys, opts) {
  const ready = [];
  for (const key of keys) if (unsent.delete(key)) ready.push(keySeq[key] ? { key, value: memory[key], seq: keySeq[key] } : { key, value: memory[key] });
  if (!ready.length) return;
  const payload = ready.length === 1 ? ready[0] : { entries: ready };
  const reqOpts = opts || (canKeepalive(payload) ? { keepalive: true } : undefined);
  for (const { key } of ready) inFlight.add(key);
  let alone = false;
  try {
    const res = await api('PUT', '/api/state', payload, reqOpts);
    let reconciled = false;
    const serverState = res?.state && typeof res.state === 'object' ? res.state : null;
    for (const { key, seq } of ready) {
      if (keySeq[key] === seq) delete lastError[key];
      if (seq) clearPending(key, seq);
      if (!forgot && serverState && !deeds[key]?.length && keySeq[key] === seq && !unsent.has(key)) {
        const hasKey = key in serverState;
        const differs = hasKey
          ? !(key in memory) || JSON.stringify(memory[key]) !== JSON.stringify(serverState[key])
          : key in memory;
        if (differs) {
          if (hasKey) memory[key] = serverState[key];
          else delete memory[key];
          delete saidAs[key];
          reconciled = true;
        }
      }
    }
    if (reconciled) {
      emit('state:changed');
      schedulePull();
    }
  } catch (err) {
    const refused = Boolean(err) && (err.status === 400 || err.status === 413);
    alone = refused && ready.length > 1;   // one of them is refused, not all: each is told by itself
    for (const { key, seq } of ready) {
      if (keySeq[key] === seq) lastError[key] = err;
      if (!refused || alone) { if (keySeq[key] === seq) unsent.add(key); } else { delete saidAs[key]; if (seq) clearPending(key, seq); }
    }
    if (!alone) throw err;
  } finally {
    for (const { key } of ready) inFlight.delete(key);
  }
  if (alone) await Promise.all(ready.map(({ key }) => sendLot([key], opts).catch(() => {})));
}

async function send(key, opts) {
  return sendBatch([key], opts);
}

function clearBatchTimer() {
  clearTimeout(batchTimer);
  batchTimer = 0;
  batchDelay = Infinity;
  batchSince = 0;
  batchDeadline = Infinity;
  batchFireAt = Infinity;
}

function scheduleBatch(delay, isPlace = false) {
  const now = Date.now();
  if (!batchTimer) {
    batchSince = now;
    batchDeadline = now + (isPlace ? 300 : 650);
  } else if (isPlace) {
    batchDeadline = Math.min(batchDeadline, now + 300);
  } else {
    batchDeadline = Math.min(batchDeadline, batchSince + 650);
  }
  if (batchTimer && delay > batchDelay) return;
  const target = Math.min(now + delay, batchDeadline);
  clearTimeout(batchTimer);
  batchDelay = delay;
  batchFireAt = target;
  batchTimer = setTimeout(() => {
    batchTimer = 0;
    batchDelay = Infinity;
    batchSince = 0;
    batchDeadline = Infinity;
    batchFireAt = Infinity;
    const keys = [...unsent];
    if (keys.length) sending = sending.then(() => sendBatch(keys)).catch(() => {});
  }, Math.max(0, target - now));
}

async function tell(key, opts) {
  const did = [...(deeds[key] || [])], payload = { key, did };
  if (!did.length) return;
  try {
    const now = await api('PUT', '/api/state', payload, opts || (canKeepalive(payload) ? { keepalive: true } : undefined));
    if (!deeds[key]) return; // everything was forgotten meanwhile
    told(key, did);
    if (now?.seq > seqFloor) seqFloor = now.seq;
    // What other windows did is in it now, and what you did here meanwhile goes on top.
    if (Array.isArray(now?.state?.[key])) memory[key] = laid(now.state[key], null, deeds[key]).list;
  } catch (err) {
    if (err && (err.status === 400 || err.status === 413)) told(key, did);
    throw err;
  }
}

const OPAQUE_DISMISS = /^k-[0-9a-f]{16}$/;
const tidyStored = (k, v) => (k.startsWith('table.dismissed.') && Array.isArray(v) ? v.filter((x) => typeof x === 'string' && OPAQUE_DISMISS.test(x)) : v);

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
      if ('v' in entry) {
        const clean = tidyStored(k, entry.v);
        if (Array.isArray(entry.v) && Array.isArray(clean) && clean.length !== entry.v.length) {
          entry.v = clean;
          changed = true;
        }
        memory[k] = clean;
      } else delete memory[k];
      keySeq[k] = entry.s;
      unsent.add(k);
      replay.push(k);
    }
  }
  if (changed) writePending(pending);
  for (const k of replay) sending = sending.then(() => send(k)).catch(() => {});
  try {
    for (const name of Object.keys(localStorage).filter(n => n.startsWith(DEEDS_KEY))) {
      const raw = localStorage.getItem(name);
      let kept = null;
      try { kept = JSON.parse(raw); } catch {}
      if (typeof kept?.k !== 'string' || FORBIDDEN.has(kept.k) || !areDeeds(kept.did)) { localStorage.removeItem(name); continue; }
      (deeds[kept.k] ||= []).push(...kept.did);
      (found[kept.k] ||= []).push([name, raw]);
    }
  } catch {}
  for (const k of Object.keys(deeds)) {
    deeds[k] = latest(deeds[k]);
    memory[k] = laid(memory[k], META.lists?.[k], deeds[k]).list; // what the server has already changes nothing
    for (const d of deeds[k]) if (d.s > seqFloor) seqFloor = d.s;
    sending = sending.then(() => tell(k)).catch(() => {});
  }
}

// A new value, remembered here and kept in the browser until the server has it.
function hold(key, value) {
  const clean = tidyStored(key, value);
  const seq = nextSeq();
  if (clean === undefined) delete memory[key];
  else memory[key] = clean;
  keySeq[key] = seq;
  delete lastError[key];
  savePending(key, clean, seq);
  unsent.add(key);
  clearTimeout(timers[key]);
}

/** Before the last of it is told: whoever notes something a moment late (where you are in a text) notes it now. */
const closing = () => dispatchEvent(new Event('alexandria:closing'));

export const store = {
  get(key, fallback) { return key in memory ? memory[key] : fallback; },
  /** When this was last set, in milliseconds, on this computer or another; 0 when it is not remembered. */
  when(key) { return key in memory ? Math.max(keySeq[key] || 0, (META.keys && META.keys[key]) || 0) / 1000 : 0; },
  /** Exact monotonic sequence of the last write for this key (0 when unknown). */
  seq(key) { return key in memory ? Math.max(keySeq[key] || 0, (META.keys && META.keys[key]) || 0) : 0; },
  /** Whether a saved reading place exists for this chapter, or you are at a passage in it that you came for. */
  hasPlace(textId) { return Object.entries(memory).some(([k, v]) => (k === 'visiting' || k.startsWith('place.')) && v && v.textId === textId); },
  /** Whether pre-existing disk reading history is ignored for this session (?fresh or forget()). */
  ignoresDiskHistory() {
    return forgotHistory;
  },
  /** Whether this archive already has a saved reading place or reading record (ignoring a welcome mark placed before first reading). */
  hasReadingHistory() {
    if (!forgotHistory && META.hasReading) return true;
    const pharosTextIds = new Set();
    for (const [k, v] of Object.entries(memory)) {
      if (k.startsWith('place.') && v && typeof v === 'object' && v.fromPharos && typeof v.textId === 'string') {
        pharosTextIds.add(v.textId);
      }
    }
    for (const [k, v] of Object.entries(memory)) {
      if (v == null) continue;
      if (k === 'visiting') return true;
      if (k === 'last.reader') {
        if (typeof v === 'string' && pharosTextIds.has(v)) continue;
        return true;
      }
      if (k.startsWith('place.')) {
        if (v && typeof v === 'object' && typeof v.textId === 'string') {
          if (v.fromPharos) continue;
          return true;
        }
        continue;
      }
      if (k.startsWith('last.') && typeof v === 'string' && (k.startsWith('last.w-') || v.startsWith('t-'))) {
        if (pharosTextIds.has(v)) continue;
        return true;
      }
      if (k.startsWith('furthest.') || k.startsWith('said.') || k.startsWith('leaf.') || k.startsWith('original.')) {
        return true;
      }
      if (k.startsWith('bookmarks.') && Array.isArray(v) && v.length > 0) {
        return true;
      }
    }
    return false;
  },
  set(key, value, { immediate = false } = {}) {
    if (FORBIDDEN.has(key)) return;
    forgot = false;
    const clean = tidyStored(key, value), words = clean && typeof clean === 'object' ? JSON.stringify(clean) : null;
    if (!unsent.has(key) && !inFlight.has(key)) {
      const same = clean === undefined ? !(key in memory)
        : key in memory && (words === null ? memory[key] === clean : saidAs[key] === words && JSON.stringify(memory[key]) === words);
      if (same) return immediate ? sending : undefined;
    }
    if (words !== null && words.length < 20000) saidAs[key] = words; else delete saidAs[key];
    hold(key, clean);
    if (immediate) {
      sending = sending.then(() => send(key)).catch(() => {});
      return sending;
    }
    const isTurnPlace = IS_TURN_PLACE.test(key);
    const isPlace = isTurnPlace || IS_PLACE.test(key);
    scheduleBatch(isTurnPlace ? 290 : (isPlace || IS_SLOW.test(key)) ? 300 : 80, isTurnPlace);
  },
  /** Changes a list that another window may have changed too: change(old) gives the list with your own change. The
      archive is told only what you put in and took out, and when. Resolves when it has been told. */
  change(key, change) {
    if (FORBIDDEN.has(key)) return Promise.resolve();
    forgot = false;
    const old = Array.isArray(memory[key]) ? memory[key] : [], now = change(old);
    deeds[key] = latest([...(deeds[key] || []), ...between(old, now, nextSeq)]);
    memory[key] = now; // at once: for the screen, and for a window that closes now
    keySeq[key] = seqFloor;
    keepDeeds(key);
    return (sending = sending.then(() => tell(key)).catch(() => {}));
  },
  /** Tells the archive now what is still unsent for `key`, throwing if the archive refuses or fails to keep it. */
  async flush(key) {
    if (FORBIDDEN.has(key)) return;
    if (inFlight.has(key)) await sending;
    if (unsent.has(key)) {
      clearTimeout(timers[key]);
      await send(key, {});
    } else if (lastError[key]) {
      throw lastError[key];
    }
  },
  /** Tells the archive now what it has not been told yet. Resolves when it has answered. */
  settled() {
    closing();
    clearBatchTimer();
    for (const key of unsent) clearTimeout(timers[key]);
    const keys = [...unsent];
    const now = [...Object.keys(deeds).map(key => tell(key, {})), ...(keys.length ? [sendBatch(keys, {})] : [])]; // all at once: what stands in line does not wait its turn
    return Promise.all([sending, ...now.map(one => one.catch(() => {}))]);
  },
  /** Starts with nothing remembered. What is kept on disk stays until something new is set. */
  forget() {
    forgot = true;
    forgotHistory = true;
    memory = {};
    clearBatchTimer();
    for (const k of Object.keys(timers)) { clearTimeout(timers[k]); delete timers[k]; }
    unsent.clear();
    for (const k of Object.keys(saidAs)) delete saidAs[k];
    for (const k of Object.keys(deeds)) { delete deeds[k]; delete found[k]; }
    for (const k of Object.keys(keySeq)) delete keySeq[k];
    for (const k of Object.keys(lastError)) delete lastError[k];
  },
  /** Pulls newer state written on disk by another computer or window, without clobbering unsent local writes. */
  refresh() {
    return pullState();
  },
};

let pulling = null, pullAgain = false, pullTimer = 0;
function pullState() {
  if (FRESH || forgot || typeof window === 'undefined') return Promise.resolve(false);
  if (pulling) { pullAgain = true; return pulling; }
  pulling = (async () => {
    let changed = false;
    try {
      const asked = { ...keySeq };
      const onTheWay = new Set([...unsent, ...inFlight, ...Object.keys(deeds).filter(k => deeds[k]?.length)]);
      const res = await api('GET', '/api/state?meta=1');
      if (forgot || !res || typeof res.state !== 'object' || !res.state) return false;
      const fresh = res.state;
      const meta = res.meta && typeof res.meta === 'object' ? res.meta : {};
      const serverKeys = meta.keys && typeof meta.keys === 'object' ? meta.keys : {};
      const serverLists = meta.lists && typeof meta.lists === 'object' ? meta.lists : {};
      if (typeof meta.seq === 'number' && Number.isSafeInteger(meta.seq) && meta.seq > seqFloor) seqFloor = meta.seq;
      const prevMetaKeys = META.keys && typeof META.keys === 'object' ? { ...META.keys } : {};
      if (META.lists && typeof META.lists === 'object') Object.assign(META.lists, serverLists);
      const localBusy = k => keySeq[k] !== asked[k] || onTheWay.has(k) || unsent.has(k) || inFlight.has(k);
      const allKeys = new Set([...Object.keys(memory), ...Object.keys(fresh)]);
      for (const k of allKeys) {
        if (FORBIDDEN.has(k)) continue;
        if (deeds[k]?.length) {
          if (Array.isArray(fresh[k])) {
            const merged = laid(fresh[k], serverLists[k], deeds[k]).list;
            if (JSON.stringify(memory[k]) !== JSON.stringify(merged)) {
              memory[k] = merged;
              changed = true;
            }
          }
          continue;
        }
        const diskSeq = typeof serverKeys[k] === 'number' ? serverKeys[k] : 0;
        const localSeq = Math.max(
          typeof keySeq[k] === 'number' ? keySeq[k] : 0,
          typeof prevMetaKeys[k] === 'number' ? prevMetaKeys[k] : 0
        );
        const remoteNewer = diskSeq > 0 && localSeq > 0 && diskSeq > localSeq;
        if (localBusy(k) && !(remoteNewer && keySeq[k] === asked[k])) continue;
        if (localSeq > 0 && diskSeq > 0 && diskSeq < localSeq) continue;
        if (remoteNewer) {
          unsent.delete(k);
          clearPending(k, localSeq);
          delete saidAs[k];
        }
        if (k in fresh) {
          if (JSON.stringify(memory[k]) !== JSON.stringify(fresh[k])) {
            memory[k] = fresh[k];
            changed = true;
          }
          if (diskSeq > 0) {
            keySeq[k] = diskSeq;
            if (META.keys && typeof META.keys === 'object') META.keys[k] = diskSeq;
          }
        } else {
          delete memory[k];
          delete keySeq[k];
          if (META.keys && typeof META.keys === 'object') delete META.keys[k];
          changed = true;
        }
      }
    } catch {}
    pulling = null;
    if (changed) emit('state:changed');
    if (pullAgain) {
      pullAgain = false;
      const more = await pullState();
      return changed || more;
    }
    return changed;
  })();
  return pulling;
}

function schedulePull() {
  if (FRESH || forgot) return;
  clearTimeout(pullTimer);
  pullTimer = setTimeout(() => {
    pullTimer = 0;
    pullState().catch(() => {});
  }, 120);
}

// The window closes or hides: whatever is still waiting or in flight goes now, and outlives the page.
const flushAll = () => {
  closing();
  clearBatchTimer();
  for (const key of Object.keys(deeds)) tell(key).catch(() => {});
  const keys = [...new Set([...unsent, ...inFlight])];
  for (const key of keys) { clearTimeout(timers[key]); unsent.add(key); }
  if (keys.length) sendBatch(keys, undefined, true).catch(() => {});
};
if (typeof addEventListener === 'function') {
  addEventListener('pagehide', flushAll);
  addEventListener('focus', schedulePull);
  if (typeof document !== 'undefined') document.addEventListener('visibilitychange', () => {
    if (document.visibilityState === 'hidden') flushAll();
    else schedulePull();
  });
  on('elsewhere', ({ changes, own }) => {
    // Always pull state/sync changes even if `own` is set, because an external sync write
    // arriving inside the watcher's debounce window after our own PUT can share the event;
    // pullState() skips local in-flight keys and is a silent no-op when nothing else changed.
    if (!changes || changes.some(c => c.kind === 'state' || c.kind === 'sync')) {
      schedulePull();
    } else if (own) {
      return;
    }
  });
}
