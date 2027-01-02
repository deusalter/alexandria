// Module-level keeper for chapter plan saves, debounce, retries, and conflicts.
// Outlives leaving and returning to Studio Home; Home keeps no separate pending-save state.
//
// Invariants:
// 1. At most ONE save is in flight per (msId, n) across all visits and departures.
// 2. Every keystroke goes into the keeper at once (debounce lives here), so closing always
//    asks one place and waits for nothing typed that is not saved.
// 3. For each chapter the keeper holds the shown plan + revision (from our own save answer or
//    a read actually put on screen) and the typed draft; a field is dirty iff it is in draft.
// 4. On 409, both versions stay and nothing further is sent until Keep mine or Use other version.
// 5. On 500/network failure, the newest draft and original baseRev stay, settle() tries at most
//    once and returns false, and backoff grows from 2 s to 30 s unless triggered earlier.
// 6. Letters typed for a chapter plan before its initial read answers are held here (and in
//    browser storage under this window's lock) so leaving before the read still puts them behind
//    the loaded plan once it has been read.
import { planToText, textToPlan } from './plan-text.js';

export const PENDING_PLANS_PREFIX = 'alexandria.unsaved-plans ';
const PENDING_LOCK_PREFIX = 'alexandria.plan-pending.';

function clonePlan(p, n, emptyRev = '') {
  if (!p) {
    return {
      n: Number(n),
      status: '',
      plan: '',
      scenes: [],
      lines: [],
      questions: [],
      file: null,
      rev: emptyRev || '',
    };
  }
  return {
    ...p,
    n: Number(p.n ?? n),
    status: p.status || '',
    plan: p.plan || '',
    scenes: Array.isArray(p.scenes) ? [...p.scenes] : [],
    lines: Array.isArray(p.lines) ? [...p.lines] : [],
    questions: Array.isArray(p.questions) ? [...p.questions] : [],
  };
}

function clonePatch(patch) {
  if (!patch) return null;
  const out = {};
  for (const [k, v] of Object.entries(patch)) {
    out[k] = Array.isArray(v) ? [...v] : v;
  }
  return out;
}

const keyOf = (msId, n) => `${msId}:${Number(n)}`;

export function createPlanKeeper({ schedule = setTimeout, cancel = clearTimeout, storage = null, locks = null, onStorage = null } = {}) {
  const entries = new Map();
  const emptyRevs = new Map();
  const listeners = new Set();
  const readsInFlight = new Map(); // msId -> { promise, focusedChecks, deferChecks, chapterProviders }
  const readLoaders = new Map(); // msId -> { read, send }
  const pendingRetryTimers = new Map(); // msId -> timerId
  const claimingKeys = new Set(); // stored keys currently being recovered by recoverStoredPending
  const windowId = Math.random().toString(36).slice(2);
  let releasePendingLock = null;
  let pendingLockActive = false;

  const TEXT_FIELDS = ['plan', 'scenes', 'lines', 'questions'];
  const draftHasText = (d) => Boolean(d && TEXT_FIELDS.some((k) => Object.prototype.hasOwnProperty.call(d, k)));
  const hasStoredDraft = (e) => Boolean(draftHasText(e.draft) && e.baseRev);

  const pendingKeyOf = (msId, n) => `${PENDING_PLANS_PREFIX}${windowId} ${keyOf(msId, n)}`;
  const parseStoredPending = (raw) => {
    try {
      const it = JSON.parse(raw);
      if (!it || typeof it !== 'object' || typeof it.msId !== 'string' || !Number.isInteger(Number(it.n))) return null;
      const base = { msId: it.msId, n: Number(it.n), at: Number(it.at || 0) };
      if (typeof it.text === 'string' && typeof it.rev === 'string' && it.rev.length) {
        return { ...base, kind: 'draft', text: it.text, rev: it.rev };
      }
      const typed = typeof it.typed === 'string' ? it.typed : (typeof it.text === 'string' && !it.rev ? it.text : '');
      if (typed.length) {
        return { ...base, kind: 'typed', typed, fallbackSummary: String(it.fallbackSummary || '') };
      }
    } catch {}
    return null;
  };
  const winIdOfStoredKey = (k) => {
    if (!k?.startsWith(PENDING_PLANS_PREFIX)) return '';
    const rest = k.slice(PENDING_PLANS_PREFIX.length);
    const sp = rest.indexOf(' ');
    return sp > 0 ? rest.slice(0, sp) : '';
  };
  const withLockIfAvailable = (winId, fn) => {
    if (!locks || !winId) return Promise.resolve().then(fn);
    return locks.request(PENDING_LOCK_PREFIX + winId, { ifAvailable: true }, (lock) => (lock ? fn() : null));
  };
  function syncPendingLock() {
    if (!locks) return;
    let any = false;
    for (const e of entries.values()) {
      if (e.pendingText || hasStoredDraft(e)) { any = true; break; }
    }
    if (any && !pendingLockActive) {
      pendingLockActive = true;
      locks.request(PENDING_LOCK_PREFIX + windowId, () => new Promise((resolve) => {
        if (!pendingLockActive) { resolve(); return; }
        releasePendingLock = resolve;
      })).catch(() => { pendingLockActive = false; releasePendingLock = null; });
    } else if (!any && pendingLockActive) {
      pendingLockActive = false;
      const done = releasePendingLock;
      releasePendingLock = null;
      done?.();
    }
  }
  function writeStoredPending(key, payload) {
    if (!storage || !key) return false;
    try {
      storage.setItem(key, JSON.stringify(payload));
      onStorage?.();
      return true;
    } catch {
      return false;
    }
  }
  function removeStoredPending(key) {
    if (!storage || !key) return;
    try {
      if (storage.getItem(key) !== null) {
        storage.removeItem(key);
        onStorage?.();
      }
    } catch {}
  }
  function syncStoredEntry(e) {
    if (!storage) return false;
    const key = pendingKeyOf(e.msId, e.n);
    let wrote = false;
    if (e.pendingText) {
      wrote = writeStoredPending(key, {
        msId: e.msId,
        n: e.n,
        typed: e.pendingText,
        fallbackSummary: e.pendingFallback || '',
        at: e.pendingAt || Date.now(),
      });
    } else if (hasStoredDraft(e)) {
      wrote = writeStoredPending(key, {
        msId: e.msId,
        n: e.n,
        text: planToText(planOf(e.msId, e.n)),
        rev: e.conflict?.storedRev || e.baseRev,
        at: Date.now(),
      });
    } else {
      removeStoredPending(key);
    }
    syncPendingLock();
    return wrote;
  }
  function clearPendingRetryTimer(msId) {
    const id = pendingRetryTimers.get(msId);
    if (id != null) {
      cancel(id);
      pendingRetryTimers.delete(msId);
    }
  }

  function emit(ev) {
    for (const fn of [...listeners]) {
      try { fn(ev); } catch {}
    }
  }

  function clearTimer(e, prop) {
    if (e[prop] != null) {
      cancel(e[prop]);
      e[prop] = null;
    }
  }

  function entryOf(msId, n) {
    const k = keyOf(msId, n);
    let e = entries.get(k);
    if (!e) {
      e = {
        msId,
        n: Number(n),
        baseRev: '',
        basePlan: null,
        draft: null,
        draftGen: 0,
        revEpoch: 0,
        inFlight: null,
        conflict: null,
        resolving: false,
        debounceTimer: null,
        retryTimer: null,
        failCount: 0,
        lastSend: null,
        pendingText: '',
        pendingFallback: '',
        pendingAt: 0,
        pendingRead: null,
        pendingFailCount: 0,
        recoveredPending: null,
      };
      entries.set(k, e);
    }
    return e;
  }

  function setEmptyRev(msId, rev) {
    if (rev) emptyRevs.set(msId, rev);
  }

  function emptyRevOf(msId) {
    return emptyRevs.get(msId) || '';
  }

  function baseOf(msId, n) {
    const e = entries.get(keyOf(msId, n));
    if (e?.basePlan) return clonePlan(e.basePlan, n, emptyRevOf(msId));
    return clonePlan(null, n, emptyRevOf(msId));
  }

  function planOf(msId, n) {
    const base = baseOf(msId, n);
    const e = entries.get(keyOf(msId, n));
    if (!e?.draft) return base;
    return { ...base, ...clonePatch(e.draft) };
  }

  function conflictOf(msId, n) {
    const e = entries.get(keyOf(msId, n));
    if (!e?.conflict) return null;
    return {
      serverPlan: clonePlan(e.conflict.serverPlan, n, emptyRevOf(msId)),
      serverRev: e.conflict.serverRev,
      localPatch: clonePatch(e.draft) || {},
      resolving: Boolean(e.resolving),
    };
  }

  function isFieldDirty(msId, n, field) {
    const e = entries.get(keyOf(msId, n));
    return Boolean(e?.draft && Object.prototype.hasOwnProperty.call(e.draft, field));
  }

  function isDirty(msId, n) {
    const e = entries.get(keyOf(msId, n));
    return Boolean(e && (e.inFlight || e.draft || e.conflict || e.pendingText || e.recoveredPending));
  }

  function hasUnsaved(msId = null) {
    for (const e of entries.values()) {
      if (msId !== null && e.msId !== msId) continue;
      if (e.inFlight || e.draft || e.conflict || e.pendingText || e.recoveredPending) return true;
    }
    return false;
  }

  function pendingTextOf(msId, n) {
    return entries.get(keyOf(msId, n))?.pendingText || '';
  }

  function hasPendingReadText(msId = null) {
    for (const e of entries.values()) {
      if (msId !== null && e.msId !== msId) continue;
      if (e.pendingText) return true;
    }
    return false;
  }

  function queuePending(msId, n, action, { read = null, send = null, fallbackSummary = '' } = {}) {
    const e = entryOf(msId, n);
    if (read) e.pendingRead = read;
    if (send) e.lastSend = send;
    if (read || send) {
      const prev = readLoaders.get(msId) || {};
      readLoaders.set(msId, { read: read || prev.read || null, send: send || prev.send || null });
    }
    if (fallbackSummary && !e.pendingFallback) e.pendingFallback = fallbackSummary;
    if (action === 'backspace') {
      e.pendingText = e.pendingText.slice(0, -1);
    } else if (typeof action === 'string' && action.length) {
      if (!e.pendingText) e.pendingAt = Date.now();
      e.pendingText += action;
    }
    if (!e.pendingText) {
      e.pendingFallback = '';
      e.pendingAt = 0;
      e.pendingFailCount = 0;
      if (!hasPendingReadText(msId)) clearPendingRetryTimer(msId);
    }
    syncStoredEntry(e);
    emit({ msId: e.msId, n: e.n, kind: 'state' });
    return e.pendingText;
  }

  function schedulePendingRetry(msId) {
    clearPendingRetryTimer(msId);
    let maxFail = 0;
    let readFn = readLoaders.get(msId)?.read || null;
    let sendFn = readLoaders.get(msId)?.send || null;
    for (const e of entries.values()) {
      if (e.msId !== msId || !e.pendingText) continue;
      if (e.pendingFailCount > maxFail) maxFail = e.pendingFailCount;
      if (!readFn && e.pendingRead) readFn = e.pendingRead;
      if (!sendFn && e.lastSend) sendFn = e.lastSend;
    }
    if (!maxFail || !readFn) return;
    const wait = Math.min(30000, 2000 * (2 ** Math.max(0, maxFail - 1)));
    pendingRetryTimers.set(msId, schedule(() => {
      pendingRetryTimers.delete(msId);
      if (hasPendingReadText(msId) && !readsInFlight.has(msId)) {
        readPlans(msId, { read: readFn, send: sendFn });
      }
    }, wait));
  }

  /** Claim any unlocked pending-before-read plan letters left in storage by a reloaded/closed window. */
  async function absorbStoredPending(msId) {
    if (!storage) return;
    const found = [];
    try {
      for (let i = 0; i < storage.length; i++) {
        const k = storage.key(i);
        if (!k?.startsWith(PENDING_PLANS_PREFIX) || claimingKeys.has(k)) continue;
        const owner = winIdOfStoredKey(k);
        if (!owner || owner === windowId) continue;
        const parsed = parseStoredPending(storage.getItem(k));
        if (parsed && parsed.msId === msId) found.push({ key: k, owner, ...parsed });
      }
    } catch { return; }
    found.sort((a, b) => a.at - b.at);
    for (const item of found) {
      await withLockIfAvailable(item.owner, () => {
        const raw = (() => { try { return storage.getItem(item.key); } catch { return null; } })();
        const fresh = parseStoredPending(raw);
        if (!fresh) return;
        const e = entryOf(fresh.msId, fresh.n);
        if (fresh.kind === 'typed') {
          if (fresh.fallbackSummary && !e.pendingFallback) e.pendingFallback = fresh.fallbackSummary;
          const nextText = fresh.typed + e.pendingText;
          const nextAt = fresh.at || e.pendingAt || Date.now();
          const myKey = pendingKeyOf(e.msId, e.n);
          const wroteMine = writeStoredPending(myKey, {
            msId: e.msId,
            n: e.n,
            typed: nextText,
            fallbackSummary: e.pendingFallback || '',
            at: nextAt,
          });
          e.pendingText = nextText;
          e.pendingAt = nextAt;
          if (wroteMine) removeStoredPending(item.key);
          syncPendingLock();
        } else if (fresh.kind === 'draft' && !e.recoveredPending) {
          e.recoveredPending = { key: item.key, kind: 'draft', text: fresh.text, rev: fresh.rev, at: fresh.at };
        }
      });
    }
  }

  function scheduleBackoff(e, send) {
    clearTimer(e, 'retryTimer');
    const fn = send || e.lastSend;
    if (!fn || !e.draft || e.conflict || !e.baseRev) return;
    const wait = Math.min(30000, 2000 * (2 ** Math.max(0, e.failCount - 1)));
    e.retryTimer = schedule(() => {
      e.retryTimer = null;
      if (e.draft && !e.inFlight && !e.conflict && e.baseRev) {
        startPump(e, fn, e.baseRev, false);
      }
    }, wait);
  }

  function startPump(e, send, expectedRev, fromConflict, opts = {}) {
    if (send) e.lastSend = send;
    clearTimer(e, 'debounceTimer');
    clearTimer(e, 'retryTimer');
    if (e.inFlight) return e.inFlight;
    const run = (async () => {
      let curExpectedRev = expectedRev;
      let isResolve = fromConflict;
      let lastSaved = null;
      try {
        while (e.draft && Object.keys(e.draft).length) {
          clearTimer(e, 'debounceTimer');
          const sentGen = e.draftGen;
          const sentDraft = clonePatch(e.draft);
          const sentKeys = new Set(Object.keys(sentDraft));
          const prevBase = e.basePlan ? clonePlan(e.basePlan, e.n, emptyRevOf(e.msId)) : null;
          const payload = { ...sentDraft, expectedRev: curExpectedRev, ...(isResolve ? { keepBefore: true } : {}) };
          const ka = Boolean(opts.keepalive && JSON.stringify(payload).length < 60000);
          if (ka) e.keepaliveGen = sentGen;
          try {
            const res = await send(e.msId, e.n, payload, ka ? { keepalive: true } : undefined);
            if (!res?.plan || typeof res.plan !== 'object' || !res.plan.rev) {
              throw new Error('Could not confirm saved chapter plan.');
            }
            const savedPlan = clonePlan(res.plan, e.n, emptyRevOf(e.msId));
            const savedRev = savedPlan.rev;
            e.basePlan = savedPlan;
            e.baseRev = savedRev;
            e.revEpoch++;
            e.conflict = null;
            e.resolving = false;
            e.failCount = 0;
            lastSaved = savedPlan;
            if (e.draftGen === sentGen) {
              e.draft = null;
              syncStoredEntry(e);
              emit({ msId: e.msId, n: e.n, kind: 'saved', plan: savedPlan, resolvedConflict: isResolve });
              break;
            }
            // If edits arrived during this PUT for a field that was NOT in this PUT and the server
            // changed that field compared to what the user saw (e.g. typing during a stage-only Keep mine),
            // preserve both versions as a fresh conflict instead of silently overwriting the server field.
            const seenBase = prevBase || clonePlan(null, e.n, emptyRevOf(e.msId));
            const staleTouch = Object.keys(e.draft || {}).some(
              (k) => !sentKeys.has(k) && JSON.stringify(savedPlan[k]) !== JSON.stringify(seenBase[k])
            );
            if (staleTouch) {
              const nextDraft = {};
              for (const [k, v] of Object.entries(e.draft || {})) {
                if (!sentKeys.has(k) || JSON.stringify(v) !== JSON.stringify(savedPlan[k])) nextDraft[k] = v;
              }
              e.draft = Object.keys(nextDraft).length ? nextDraft : null;
              e.conflict = { serverPlan: savedPlan, serverRev: savedRev, storedRev: prevBase?.rev || 'stale' };
              syncStoredEntry(e);
              emit({ msId: e.msId, n: e.n, kind: 'conflict', serverPlan: savedPlan });
              return null;
            }
            syncStoredEntry(e);
            emit({ msId: e.msId, n: e.n, kind: 'saved', plan: savedPlan, resolvedConflict: isResolve });
            curExpectedRev = savedRev;
            isResolve = false;
            if (!curExpectedRev) break;
          } catch (err) {
            e.resolving = false;
            if (err?.status === 409 && err?.data?.plan) {
              e.failCount = 0;
              const sp = clonePlan(err.data.plan, e.n, emptyRevOf(e.msId));
              e.conflict = { serverPlan: sp, serverRev: sp.rev || emptyRevOf(e.msId) || '' };
              emit({ msId: e.msId, n: e.n, kind: 'conflict', serverPlan: sp, error: err });
            } else {
              e.failCount++;
              emit({ msId: e.msId, n: e.n, kind: 'error', error: err });
              if (!e.conflict) scheduleBackoff(e, send);
            }
            return null;
          }
        }
        return lastSaved;
      } finally {
        e.inFlight = null;
        e.resolving = false;
        emit({ msId: e.msId, n: e.n, kind: 'idle' });
      }
    })();
    e.inFlight = run;
    return run;
  }

  function snapshotEpochs(msId) {
    const out = new Map();
    for (const e of entries.values()) {
      if (e.msId === msId) out.set(e.n, e.revEpoch);
    }
    return out;
  }

  /**
   * Observe a chapter plan read from GET /plans.
   * Only adopts baseRev/basePlan when no save is in flight, no local draft or conflict exists,
   * the read did not start before a newer save settled (readEpoch), and the field is not focused.
   * When letters were typed before the read answered (pendingText), they are put behind the
   * loaded plan immediately and scheduled/sent via the normal keeper pump.
   */
  function observeRead(msId, n, serverPlan, { emptyRev = null, fieldFocused = false, deferPendingSave = false, verified = true, send = null, readEpoch = undefined } = {}) {
    if (!verified) {
      return { adopted: false, promotedConflict: false, retried: false, appliedPending: false, appliedText: '' };
    }
    if (emptyRev) setEmptyRev(msId, emptyRev);
    const e = entryOf(msId, n);
    if (send) e.lastSend = send;
    if (readEpoch !== undefined && e.revEpoch !== readEpoch) {
      return { adopted: false, promotedConflict: false, retried: false, appliedPending: false, appliedText: '' };
    }
    const normalized = clonePlan(serverPlan || null, n, emptyRev || emptyRevOf(msId));
    const serverRev = normalized.rev || emptyRev || emptyRevOf(msId) || '';

    if (e.pendingText || e.recoveredPending) {
      const recovered = e.recoveredPending;
      const localTyped = e.pendingText;
      const fallback = e.pendingFallback || recovered?.fallbackSummary || '';
      e.recoveredPending = null;
      e.pendingText = '';
      e.pendingFallback = '';
      e.pendingAt = 0;
      e.pendingFailCount = 0;
      if (!hasPendingReadText(msId)) clearPendingRetryTimer(msId);

      const hasExistingState = Boolean(e.inFlight || e.conflict || e.draft);
      const serverText = planToText(normalized, normalized.file ? '' : fallback);
      const myKey = pendingKeyOf(msId, n);
      const dropRecoveredKey = (wroteMine) => {
        if (recovered?.key && recovered.key !== myKey && (wroteMine || !hasStoredDraft(e))) {
          removeStoredPending(recovered.key);
        }
      };

      if (recovered?.kind === 'draft') {
        const recoveredCanonical = planToText(textToPlan(recovered.text));
        if (!hasExistingState) {
          e.basePlan = normalized;
          e.baseRev = serverRev;
        }
        if (!hasExistingState && recoveredCanonical === serverText) {
          if (!localTyped) {
            const wrote = syncStoredEntry(e);
            dropRecoveredKey(wrote);
            return { adopted: true, promotedConflict: false, retried: false, appliedPending: false, appliedText: '' };
          }
          const appliedText = serverText + localTyped;
          type(msId, n, textToPlan(appliedText), send || e.lastSend, { delayMs: deferPendingSave ? 650 : 0 });
          const wrote = hasStoredDraft(e) ? syncStoredEntry(e) : false;
          dropRecoveredKey(wrote);
          return { adopted: true, promotedConflict: false, retried: false, appliedPending: true, appliedText };
        }
        if (!hasExistingState && serverRev === recovered.rev) {
          const appliedText = recovered.text + localTyped;
          type(msId, n, textToPlan(appliedText), send || e.lastSend, { delayMs: deferPendingSave ? 650 : 0 });
          const wrote = hasStoredDraft(e) ? syncStoredEntry(e) : false;
          dropRecoveredKey(wrote);
          return { adopted: true, promotedConflict: false, retried: false, appliedPending: true, appliedText };
        }
        const appliedText = recovered.text + localTyped;
        e.basePlan = normalized;
        e.baseRev = recovered.rev;
        e.draft = textToPlan(appliedText);
        e.draftGen++;
        e.conflict = { serverPlan: normalized, serverRev };
        const wrote = syncStoredEntry(e);
        dropRecoveredKey(wrote);
        emit({ msId: e.msId, n: e.n, kind: 'conflict', serverPlan: normalized });
        return { adopted: false, promotedConflict: true, retried: false, appliedPending: true, appliedText };
      }

      const typed = (recovered?.typed || '') + localTyped;
      if (!hasExistingState) {
        e.basePlan = normalized;
        e.baseRev = serverRev;
      }
      const baseForAppend = hasExistingState ? planOf(msId, n) : normalized;
      const baseText = planToText(baseForAppend, baseForAppend?.file ? '' : fallback);
      const appliedText = baseText + typed;
      const parsed = textToPlan(appliedText);
      type(msId, n, parsed, send || e.lastSend, { delayMs: deferPendingSave ? 650 : 0 });
      const wrote = hasStoredDraft(e) ? syncStoredEntry(e) : false;
      dropRecoveredKey(wrote);
      return { adopted: !hasExistingState, promotedConflict: false, retried: false, appliedPending: true, appliedText };
    }

    if (e.inFlight || e.conflict) {
      return { adopted: false, promotedConflict: false, retried: false, appliedPending: false, appliedText: '' };
    }
    if (e.draft) {
      if (!e.baseRev) {
        e.conflict = { serverPlan: normalized, serverRev };
        emit({ msId: e.msId, n: e.n, kind: 'conflict', serverPlan: normalized });
        return { adopted: false, promotedConflict: true, retried: false, appliedPending: false, appliedText: '' };
      }
      if (send && !e.debounceTimer) {
        startPump(e, send, e.baseRev, false);
        return { adopted: false, promotedConflict: false, retried: true, appliedPending: false, appliedText: '' };
      }
      return { adopted: false, promotedConflict: false, retried: false, appliedPending: false, appliedText: '' };
    }
    if (fieldFocused) {
      return { adopted: false, promotedConflict: false, retried: false, appliedPending: false, appliedText: '' };
    }
    e.basePlan = normalized;
    e.baseRev = serverRev;
    return { adopted: true, promotedConflict: false, retried: false, appliedPending: false, appliedText: '' };
  }

  /**
   * Read all chapter plans for a manuscript at module level so an in-flight GET /plans
   * outlives leaving or parking the Studio and folds any pending pre-read typing behind the
   * loaded plan once it arrives.
   */
  function readPlans(msId, { read = null, send = null, isFocused = null, deferPendingSave = null, extraChapters = null } = {}) {
    const loader = readLoaders.get(msId) || {};
    const readFn = read || loader.read || null;
    const sendFn = send || loader.send || null;
    if (readFn || sendFn) readLoaders.set(msId, { read: readFn, send: sendFn });
    if (!readFn) return Promise.resolve({ ok: false, error: new Error('No plan reader.'), res: null, emptyRev: '', results: new Map() });

    const existing = readsInFlight.get(msId);
    if (existing) {
      if (isFocused) existing.focusedChecks.add(isFocused);
      if (deferPendingSave) existing.deferChecks.add(deferPendingSave);
      if (extraChapters) existing.chapterProviders.add(extraChapters);
      return existing.promise;
    }

    clearPendingRetryTimer(msId);
    const state = {
      focusedChecks: new Set(isFocused ? [isFocused] : []),
      deferChecks: new Set(deferPendingSave ? [deferPendingSave] : []),
      chapterProviders: new Set(extraChapters ? [extraChapters] : []),
      promise: null,
    };
    const checkSet = (set, n) => {
      for (const fn of set) {
        try { if (fn(n)) return true; } catch {}
      }
      return false;
    };

    const run = (async () => {
      try {
        const epochs = snapshotEpochs(msId);
        const [res] = await Promise.all([readFn(), absorbStoredPending(msId)]);
        if (!res || typeof res !== 'object' || !res.plans || typeof res.plans !== 'object') {
          throw new Error('Could not read chapter plans.');
        }
        const emptyRev = res.emptyRev || '';
        if (emptyRev) setEmptyRev(msId, emptyRev);
        const plans = res.plans;
        const seen = new Set();
        const results = new Map();
        const curSend = sendFn || readLoaders.get(msId)?.send || null;

        for (const [k, p] of Object.entries(plans)) {
          const n = Number(p?.n ?? k);
          if (!Number.isInteger(n) || n < 1) continue;
          seen.add(n);
          const focused = checkSet(state.focusedChecks, n);
          const deferSave = checkSet(state.deferChecks, n);
          const obs = observeRead(msId, n, p, {
            emptyRev,
            fieldFocused: focused,
            deferPendingSave: deferSave,
            send: curSend,
            readEpoch: epochs.get(n),
          });
          results.set(n, { plan: p, obs, focused });
        }

        const extras = new Set();
        for (const fn of state.chapterProviders) {
          try {
            for (const n of fn() || []) {
              const num = Number(n);
              if (Number.isInteger(num) && num >= 1) extras.add(num);
            }
          } catch {}
        }
        for (const e of entries.values()) {
          if (e.msId === msId && (e.pendingText || e.recoveredPending)) extras.add(e.n);
        }
        for (const n of extras) {
          if (seen.has(n)) continue;
          const focused = checkSet(state.focusedChecks, n);
          const deferSave = checkSet(state.deferChecks, n);
          const obs = observeRead(msId, n, null, {
            emptyRev,
            fieldFocused: focused,
            deferPendingSave: deferSave,
            send: curSend,
            readEpoch: epochs.get(n),
          });
          results.set(n, { plan: null, obs, focused });
        }

        return { ok: true, res, emptyRev, results };
      } catch (err) {
        let needRetry = false;
        for (const e of entries.values()) {
          if (e.msId !== msId) continue;
          if (e.recoveredPending && !claimingKeys.has(e.recoveredPending.key)) e.recoveredPending = null;
          if (!e.pendingText) continue;
          e.pendingFailCount++;
          needRetry = true;
          emit({ msId: e.msId, n: e.n, kind: 'error', error: err });
        }
        if (needRetry) schedulePendingRetry(msId);
        return { ok: false, error: err, res: null, emptyRev: '', results: new Map() };
      } finally {
        if (readsInFlight.get(msId) === state) readsInFlight.delete(msId);
      }
    })();

    state.promise = run;
    readsInFlight.set(msId, state);
    return run;
  }

  /** Adopt the result of our own direct server mutation (e.g. move-scene, addNewChapter). */
  function adoptServer(msId, n, serverPlan) {
    const e = entryOf(msId, n);
    if (e.inFlight || e.draft || e.conflict) return false;
    const normalized = clonePlan(serverPlan || null, n, emptyRevOf(msId));
    e.basePlan = normalized;
    e.baseRev = normalized.rev || emptyRevOf(msId) || '';
    e.revEpoch++;
    return true;
  }

  function applyDraft(e, patchOrFn) {
    const wanted = typeof patchOrFn === 'function' ? patchOrFn(planOf(e.msId, e.n)) : patchOrFn;
    if (!wanted || typeof wanted !== 'object' || !Object.keys(wanted).length) return false;
    e.draft = { ...(e.draft || {}), ...clonePatch(wanted) };
    e.draftGen++;
    // Only discard a draft matching basePlan when no previous write failed (a failed write may have
    // committed on disk with a lost response, so restoring old text must still confirm with the server).
    if (!e.inFlight && !e.conflict && e.basePlan && e.failCount === 0) {
      const sameAsBase = Object.entries(e.draft).every(([k, v]) => JSON.stringify(v) === JSON.stringify(e.basePlan[k]));
      if (sameAsBase) e.draft = null;
    }
    syncStoredEntry(e);
    return true;
  }

  /** Record a keystroke immediately with optional debounce delay; Home holds no separate timer. */
  function type(msId, n, patchOrFn, send, { delayMs = 650 } = {}) {
    const e = entryOf(msId, n);
    if (send) e.lastSend = send;
    clearTimer(e, 'debounceTimer');
    clearTimer(e, 'retryTimer');
    applyDraft(e, patchOrFn);
    if (!e.draft) {
      emit({ msId: e.msId, n: e.n, kind: 'state' });
      return Promise.resolve(e.basePlan ? clonePlan(e.basePlan, n, emptyRevOf(msId)) : null);
    }
    if (e.conflict) {
      emit({ msId: e.msId, n: e.n, kind: 'state' });
      return Promise.resolve(null);
    }
    if (e.inFlight) {
      emit({ msId: e.msId, n: e.n, kind: 'state' });
      return e.inFlight;
    }
    if (!e.baseRev) {
      emit({ msId: e.msId, n: e.n, kind: 'unverified' });
      return Promise.resolve(null);
    }
    if (delayMs > 0) {
      const fn = send || e.lastSend;
      e.debounceTimer = schedule(() => {
        e.debounceTimer = null;
        if (e.draft && !e.inFlight && !e.conflict && e.baseRev && fn) {
          startPump(e, fn, e.baseRev, false);
        }
      }, delayMs);
      emit({ msId: e.msId, n: e.n, kind: 'state' });
      return Promise.resolve(null);
    }
    const fn = send || e.lastSend;
    if (!fn) return Promise.resolve(null);
    return startPump(e, fn, e.baseRev, false);
  }

  /** Record an immediate edit (e.g. stage toggle, scene add/remove, blur commit). */
  function edit(msId, n, patchOrFn, send) {
    return type(msId, n, patchOrFn, send, { delayMs: 0 });
  }

  /** Flush any debounced typing for one chapter (or all chapters of a manuscript) immediately. */
  function flush(msId, n = null, send = null) {
    const started = [];
    for (const e of entries.values()) {
      if (e.msId !== msId) continue;
      if (n !== null && e.n !== Number(n)) continue;
      if (send) e.lastSend = send;
      const hadDebounce = e.debounceTimer != null;
      clearTimer(e, 'debounceTimer');
      if (hadDebounce && e.draft && !e.inFlight && !e.conflict && e.baseRev && e.lastSend) {
        started.push(startPump(e, e.lastSend, e.baseRev, false));
      } else if (e.inFlight) {
        started.push(e.inFlight);
      }
    }
    return started.length ? Promise.all(started.map((p) => p.catch(() => null))) : Promise.resolve();
  }

  /** Resolve a conflict by keeping the newest local draft against the shown server revision. */
  function keepMine(msId, n, send, { livePlanText } = {}) {
    const e = entryOf(msId, n);
    if (send) e.lastSend = send;
    clearTimer(e, 'debounceTimer');
    clearTimer(e, 'retryTimer');
    if (!e.conflict || e.inFlight || e.resolving) return Promise.resolve(null);
    if (livePlanText !== undefined && e.draft && e.draft.plan !== undefined && livePlanText !== e.draft.plan) {
      e.draft = { ...e.draft, plan: livePlanText };
      e.draftGen++;
      syncStoredEntry(e);
    }
    const useRev = e.conflict.serverRev || emptyRevOf(msId) || '';
    const fn = send || e.lastSend;
    if (!useRev || !fn) {
      emit({ msId: e.msId, n: e.n, kind: 'unverified' });
      return Promise.resolve(null);
    }
    e.resolving = true;
    emit({ msId: e.msId, n: e.n, kind: 'state' });
    return startPump(e, fn, useRev, true);
  }

  /** Resolve a conflict by discarding the local draft and adopting the shown server plan. */
  function useOther(msId, n) {
    const e = entryOf(msId, n);
    if (!e.conflict || e.inFlight || e.resolving) return null;
    clearTimer(e, 'debounceTimer');
    clearTimer(e, 'retryTimer');
    const adopted = clonePlan(e.conflict.serverPlan, n, emptyRevOf(msId));
    e.basePlan = adopted;
    e.baseRev = e.conflict.serverRev || adopted.rev || emptyRevOf(msId) || '';
    e.revEpoch++;
    e.draft = null;
    e.conflict = null;
    e.resolving = false;
    e.failCount = 0;
    syncStoredEntry(e);
    emit({ msId: e.msId, n: e.n, kind: 'resolved', plan: adopted });
    return adopted;
  }

  /**
   * Wait until nothing typed is left unsaved (waiting for any in-flight plan reads or retrying
   * failed pre-read letters once, flushing debounced typing, and retrying each idle failed
   * chapter at most once). Returns true iff every chapter is clean, false otherwise.
   */
  async function settle(msId = null, send = null) {
    const tried = new Set();
    const triedRead = new Set();
    while (true) {
      const reads = [];
      const seenRead = new Set();
      for (const e of entries.values()) {
        if (msId !== null && e.msId !== msId) continue;
        if ((!e.pendingText && !e.recoveredPending) || seenRead.has(e.msId)) continue;
        seenRead.add(e.msId);
        if (send) e.lastSend = send;
        const inFlight = readsInFlight.get(e.msId);
        if (inFlight) {
          reads.push(inFlight.promise);
        } else if (!triedRead.has(e.msId)) {
          const loader = readLoaders.get(e.msId);
          const readFn = e.pendingRead || loader?.read;
          const sendFn = send || e.lastSend || loader?.send;
          if (readFn) {
            triedRead.add(e.msId);
            clearPendingRetryTimer(e.msId);
            reads.push(readPlans(e.msId, { read: readFn, send: sendFn }));
          }
        }
      }
      if (reads.length) {
        await Promise.all(reads.map((p) => p.catch(() => null)));
        continue;
      }

      const pending = [];
      for (const e of entries.values()) {
        if (msId !== null && e.msId !== msId) continue;
        if (send) e.lastSend = send;
        const hadDebounce = e.debounceTimer != null;
        clearTimer(e, 'debounceTimer');
        if (e.inFlight) {
          pending.push(e.inFlight);
        } else if (e.draft && !e.conflict && e.baseRev && e.lastSend && (hadDebounce || ((send || e.lastSend) && !tried.has(e)))) {
          clearTimer(e, 'retryTimer');
          tried.add(e);
          pending.push(startPump(e, e.lastSend, e.baseRev, false));
        }
      }
      if (!pending.length) break;
      await Promise.all(pending.map((p) => p.catch(() => null)));
    }
    // Preserve scheduled background retry for any chapter that remains unsaved after settle returns false
    for (const e of entries.values()) {
      if (msId !== null && e.msId !== msId) continue;
      if (e.pendingText && !readsInFlight.has(e.msId) && !pendingRetryTimers.has(e.msId) && e.pendingFailCount > 0) {
        schedulePendingRetry(e.msId);
      }
      if (e.draft && !e.inFlight && !e.conflict && e.baseRev && !e.retryTimer && e.failCount > 0) {
        scheduleBackoff(e, send);
      }
    }
    return !hasUnsaved(msId);
  }

  /** List pending-before-read plan entries stored by other (closed/reloaded) windows. */
  function storedPendingEntries(local = storage) {
    const out = [];
    if (!local) return out;
    try {
      for (let i = 0; i < local.length; i++) {
        const key = local.key(i);
        if (!key?.startsWith(PENDING_PLANS_PREFIX)) continue;
        const owner = winIdOfStoredKey(key);
        if (!owner || owner === windowId) continue;
        const raw = local.getItem(key);
        const item = parseStoredPending(raw);
        if (item) out.push({ key, raw, owner, ...item });
      }
    } catch {}
    return out.sort((a, b) => a.at - b.at);
  }

  /** Send one stored pending-before-read plan entry from a closed/reloaded window (used by ui/js/unsent.js). */
  async function recoverStoredPending(key, { api, local = storage } = {}) {
    const owner = winIdOfStoredKey(key);
    if (!owner || owner === windowId) return { how: 'open' };
    const result = await withLockIfAvailable(owner, async () => {
      claimingKeys.add(key);
      try {
        const raw = (() => { try { return local?.getItem(key) ?? null; } catch { return null; } })();
        if (raw === null) return { how: 'sent' };
        const item = parseStoredPending(raw);
        if (!item) {
          try { local?.removeItem(key); onStorage?.(); } catch {}
          return { how: 'sent' };
        }
        const readFn = () => api('GET', `/api/manuscripts/${encodeURIComponent(item.msId)}/plans`);
        const sendFn = (id, num, payload, opts) => api('PUT', `/api/manuscripts/${encodeURIComponent(id)}/plans/${Number(num)}`, payload, opts);
        const e = entryOf(item.msId, item.n);
        const prevRead = e.pendingRead;
        const prevSend = e.lastSend;
        if (!e.pendingRead) e.pendingRead = readFn;
        if (!e.lastSend) e.lastSend = sendFn;
        e.recoveredPending = { key, ...item };
        const r = await readPlans(item.msId, { read: readFn, send: sendFn });
        if (!r.ok) {
          if (e.recoveredPending?.key === key) e.recoveredPending = null;
          if (!e.pendingText) {
            e.pendingRead = prevRead;
            e.lastSend = prevSend;
          }
          if (r.error?.status === 404) {
            removeStoredPending(key);
            return { how: 'gone' };
          }
          // Leave the stored key intact so unsent.js shows "Not saved" and retries on backoff/online/focus,
          // while preserving any letters typed in this window during the failed read.
          return { how: 'no', raw };
        }
        const clean = await settle(item.msId, sendFn);
        if (clean) return { how: 'sent' };
        if (conflictOf(item.msId, item.n)) return { how: 'refused', raw };
        return { how: 'no', raw };
      } finally {
        claimingKeys.delete(key);
      }
    });
    return result || { how: 'open' };
  }

  /** Synchronously flush every dirty chapter plan with keepalive so it survives window close without beforeunload. */
  function flushKeepalive() {
    for (const e of entries.values()) {
      clearTimer(e, 'debounceTimer');
      const rev = e.baseRev || emptyRevOf(e.msId);
      if (!e.draft || e.conflict || !rev || !e.lastSend) continue;
      if (e.keepaliveGen === e.draftGen) continue;
      const payload = { ...clonePatch(e.draft), expectedRev: rev };
      if (JSON.stringify(payload).length >= 60000) continue;
      if (!e.inFlight) {
        startPump(e, e.lastSend, rev, false, { keepalive: true });
      } else {
        e.keepaliveGen = e.draftGen;
        try { Promise.resolve(e.lastSend(e.msId, e.n, payload, { keepalive: true })).catch(() => {}); } catch {}
      }
    }
  }

  function subscribe(fn) {
    listeners.add(fn);
    return () => listeners.delete(fn);
  }

  function clearForTest() {
    for (const e of entries.values()) {
      clearTimer(e, 'debounceTimer');
      clearTimer(e, 'retryTimer');
      if (storage && (e.pendingText || hasStoredDraft(e))) removeStoredPending(pendingKeyOf(e.msId, e.n));
    }
    for (const msId of [...pendingRetryTimers.keys()]) clearPendingRetryTimer(msId);
    readsInFlight.clear();
    readLoaders.clear();
    entries.clear();
    emptyRevs.clear();
    listeners.clear();
    syncPendingLock();
  }

  return {
    windowId,
    setEmptyRev,
    emptyRevOf,
    baseOf,
    planOf,
    conflictOf,
    isFieldDirty,
    isDirty,
    hasUnsaved,
    pendingTextOf,
    hasPendingReadText,
    queuePending,
    readPlans,
    storedPendingEntries,
    recoverStoredPending,
    observeRead,
    snapshotEpochs,
    adoptServer,
    type,
    edit,
    flush,
    flushKeepalive,
    keepMine,
    useOther,
    settle,
    subscribe,
    clearForTest,
  };
}

export const planKeeper = createPlanKeeper({
  storage: typeof localStorage !== 'undefined' ? localStorage : null,
  locks: typeof navigator !== 'undefined' ? navigator.locks || null : null,
  onStorage: typeof dispatchEvent === 'function' ? () => dispatchEvent(new Event('ax:unsaved')) : null,
});

if (typeof addEventListener === 'function') {
  addEventListener('pagehide', () => planKeeper.flushKeepalive());
  if (typeof document !== 'undefined') {
    document.addEventListener('visibilitychange', () => {
      if (document.visibilityState === 'hidden') planKeeper.flushKeepalive();
    });
  }
}
