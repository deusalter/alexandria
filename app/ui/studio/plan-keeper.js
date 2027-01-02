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

export function createPlanKeeper({ schedule = setTimeout, cancel = clearTimeout } = {}) {
  const entries = new Map();
  const emptyRevs = new Map();
  const listeners = new Set();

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
    return Boolean(e && (e.inFlight || e.draft || e.conflict));
  }

  function hasUnsaved(msId = null) {
    for (const e of entries.values()) {
      if (msId !== null && e.msId !== msId) continue;
      if (e.inFlight || e.draft || e.conflict) return true;
    }
    return false;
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
              e.conflict = { serverPlan: savedPlan, serverRev: savedRev };
              emit({ msId: e.msId, n: e.n, kind: 'conflict', serverPlan: savedPlan });
              return null;
            }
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
   */
  function observeRead(msId, n, serverPlan, { emptyRev = null, fieldFocused = false, verified = true, send = null, readEpoch = undefined } = {}) {
    if (!verified) {
      return { adopted: false, promotedConflict: false, retried: false };
    }
    if (emptyRev) setEmptyRev(msId, emptyRev);
    const e = entryOf(msId, n);
    if (send) e.lastSend = send;
    if (readEpoch !== undefined && e.revEpoch !== readEpoch) {
      return { adopted: false, promotedConflict: false, retried: false };
    }
    const normalized = clonePlan(serverPlan || null, n, emptyRev || emptyRevOf(msId));
    const serverRev = normalized.rev || emptyRev || emptyRevOf(msId) || '';

    if (e.inFlight || e.conflict) {
      return { adopted: false, promotedConflict: false, retried: false };
    }
    if (e.draft) {
      if (!e.baseRev) {
        e.conflict = { serverPlan: normalized, serverRev };
        emit({ msId: e.msId, n: e.n, kind: 'conflict', serverPlan: normalized });
        return { adopted: false, promotedConflict: true, retried: false };
      }
      if (send && !e.debounceTimer) {
        startPump(e, send, e.baseRev, false);
        return { adopted: false, promotedConflict: false, retried: true };
      }
      return { adopted: false, promotedConflict: false, retried: false };
    }
    if (fieldFocused) {
      return { adopted: false, promotedConflict: false, retried: false };
    }
    e.basePlan = normalized;
    e.baseRev = serverRev;
    return { adopted: true, promotedConflict: false, retried: false };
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
    emit({ msId: e.msId, n: e.n, kind: 'resolved', plan: adopted });
    return adopted;
  }

  /**
   * Wait until nothing typed is left unsaved (flushing debounced typing and retrying each idle
   * failed chapter at most once). Returns true iff every chapter is clean, false otherwise.
   */
  async function settle(msId = null, send = null) {
    const tried = new Set();
    while (true) {
      const pending = [];
      for (const e of entries.values()) {
        if (msId !== null && e.msId !== msId) continue;
        if (send) e.lastSend = send;
        const hadDebounce = e.debounceTimer != null;
        clearTimer(e, 'debounceTimer');
        if (e.inFlight) {
          pending.push(e.inFlight);
        } else if (e.draft && !e.conflict && e.baseRev && e.lastSend && (hadDebounce || (send && !tried.has(e)))) {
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
      if (e.draft && !e.inFlight && !e.conflict && e.baseRev && !e.retryTimer && e.failCount > 0) {
        scheduleBackoff(e, send);
      }
    }
    return !hasUnsaved(msId);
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
    }
    entries.clear();
    emptyRevs.clear();
    listeners.clear();
  }

  return {
    setEmptyRev,
    emptyRevOf,
    baseOf,
    planOf,
    conflictOf,
    isFieldDirty,
    isDirty,
    hasUnsaved,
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

export const planKeeper = createPlanKeeper();

if (typeof addEventListener === 'function') {
  addEventListener('pagehide', () => planKeeper.flushKeepalive());
  if (typeof document !== 'undefined') {
    document.addEventListener('visibilitychange', () => {
      if (document.visibilityState === 'hidden') planKeeper.flushKeepalive();
    });
  }
}
