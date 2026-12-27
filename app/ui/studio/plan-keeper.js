// Module-level keeper for chapter plan saves, retries, and conflicts.
// Outlives leaving and returning to Studio Home.
//
// Invariants:
// 1. At most ONE save is in flight per (msId, n) across all visits and departures.
// 2. Typing or leaving only updates the chapter's latest draft; if a save is already
//    in flight, nothing else is sent until it answers, then the newest draft goes out.
// 3. A chapter's baseRev comes ONLY from (a) the answer to our own save, or (b) a read
//    whose text is actually put on screen (never while the field holds other words).
// 4. On 409, both versions are kept and nothing more is sent until the person chooses.
// 5. On 500 or network failure, the newest draft and original baseRev stay and retry on return.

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

export function createPlanKeeper() {
  const entries = new Map();
  const emptyRevs = new Map();
  const listeners = new Set();

  function emit(ev) {
    for (const fn of [...listeners]) {
      try { fn(ev); } catch {}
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
        inFlight: null,
        conflict: null,
        resolving: false,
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

  function startPump(e, send, expectedRev, fromConflict) {
    if (e.inFlight) return e.inFlight;
    const run = (async () => {
      let curExpectedRev = expectedRev;
      let isResolve = fromConflict;
      let lastSaved = null;
      try {
        while (e.draft && Object.keys(e.draft).length) {
          const sentGen = e.draftGen;
          const payload = { ...clonePatch(e.draft), expectedRev: curExpectedRev };
          try {
            const res = await send(e.msId, e.n, payload);
            const savedPlan = clonePlan(res?.plan || null, e.n, emptyRevOf(e.msId));
            const savedRev = savedPlan.rev || emptyRevOf(e.msId) || '';
            e.basePlan = savedPlan;
            e.baseRev = savedRev;
            e.conflict = null;
            e.resolving = false;
            lastSaved = savedPlan;
            if (e.draftGen === sentGen) {
              e.draft = null;
              emit({ msId: e.msId, n: e.n, kind: 'saved', plan: savedPlan, resolvedConflict: isResolve });
              break;
            }
            emit({ msId: e.msId, n: e.n, kind: 'saved', plan: savedPlan, resolvedConflict: isResolve });
            curExpectedRev = savedRev;
            isResolve = false;
            if (!curExpectedRev) break;
          } catch (err) {
            e.resolving = false;
            if (err?.status === 409 && err?.data?.plan) {
              const sp = clonePlan(err.data.plan, e.n, emptyRevOf(e.msId));
              e.conflict = { serverPlan: sp, serverRev: sp.rev || emptyRevOf(e.msId) || '' };
              emit({ msId: e.msId, n: e.n, kind: 'conflict', serverPlan: sp, error: err });
            } else {
              emit({ msId: e.msId, n: e.n, kind: 'error', error: err });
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

  /**
   * Observe a chapter plan read from GET /plans.
   * Only adopts baseRev/basePlan when no save is in flight, no local draft or conflict exists,
   * and the field is not actively focused with other words.
   * Returns { adopted, promotedConflict, retried }.
   */
  function observeRead(msId, n, serverPlan, { emptyRev = null, fieldFocused = false, verified = true, send = null } = {}) {
    if (!verified) {
      return { adopted: false, promotedConflict: false, retried: false };
    }
    if (emptyRev) setEmptyRev(msId, emptyRev);
    const e = entryOf(msId, n);
    const normalized = clonePlan(serverPlan || null, n, emptyRev || emptyRevOf(msId));
    const serverRev = normalized.rev || emptyRev || emptyRevOf(msId) || '';

    if (e.inFlight || e.conflict) {
      return { adopted: false, promotedConflict: false, retried: false };
    }
    if (e.draft) {
      if (!e.baseRev) {
        if (verified) {
          e.conflict = { serverPlan: normalized, serverRev };
          emit({ msId: e.msId, n: e.n, kind: 'conflict', serverPlan: normalized });
          return { adopted: false, promotedConflict: true, retried: false };
        }
        return { adopted: false, promotedConflict: false, retried: false };
      }
      if (send) {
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

  /** Adopt the result of our own direct server mutation (e.g. move-scene) when no draft/save is active. */
  function adoptServer(msId, n, serverPlan) {
    const e = entryOf(msId, n);
    if (e.inFlight || e.draft || e.conflict) return false;
    const normalized = clonePlan(serverPlan || null, n, emptyRevOf(msId));
    e.basePlan = normalized;
    e.baseRev = normalized.rev || emptyRevOf(msId) || '';
    return true;
  }

  /** Record a user edit. Never starts a second concurrent save for the same chapter. */
  function edit(msId, n, patchOrFn, send) {
    const e = entryOf(msId, n);
    const wanted = typeof patchOrFn === 'function' ? patchOrFn(planOf(msId, n)) : patchOrFn;
    if (wanted && typeof wanted === 'object' && Object.keys(wanted).length) {
      e.draft = { ...(e.draft || {}), ...clonePatch(wanted) };
      e.draftGen++;
    } else if (!e.draft) {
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
    if (!send) return Promise.resolve(null);
    return startPump(e, send, e.baseRev, false);
  }

  /** Resolve a conflict by keeping the newest local draft against the shown server revision. */
  function keepMine(msId, n, send, { livePlanText } = {}) {
    const e = entryOf(msId, n);
    if (!e.conflict || e.inFlight || e.resolving) return Promise.resolve(null);
    if (livePlanText !== undefined && e.draft && e.draft.plan !== undefined && livePlanText !== e.draft.plan) {
      e.draft = { ...e.draft, plan: livePlanText };
      e.draftGen++;
    }
    const useRev = e.conflict.serverRev || emptyRevOf(msId) || '';
    if (!useRev || !send) {
      emit({ msId: e.msId, n: e.n, kind: 'unverified' });
      return Promise.resolve(null);
    }
    e.resolving = true;
    emit({ msId: e.msId, n: e.n, kind: 'state' });
    return startPump(e, send, useRev, true);
  }

  /** Resolve a conflict by discarding the local draft and adopting the shown server plan. */
  function useOther(msId, n) {
    const e = entryOf(msId, n);
    if (!e.conflict || e.inFlight || e.resolving) return null;
    const adopted = clonePlan(e.conflict.serverPlan, n, emptyRevOf(msId));
    e.basePlan = adopted;
    e.baseRev = e.conflict.serverRev || adopted.rev || emptyRevOf(msId) || '';
    e.draft = null;
    e.conflict = null;
    e.resolving = false;
    emit({ msId: e.msId, n: e.n, kind: 'resolved', plan: adopted });
    return adopted;
  }

  /** Wait for all in-flight saves (optionally for one manuscript) and report whether everything is clean. */
  async function settle(msId = null, send = null) {
    while (true) {
      const pending = [];
      for (const e of entries.values()) {
        if (msId !== null && e.msId !== msId) continue;
        if (e.inFlight) {
          pending.push(e.inFlight);
        } else if (send && e.draft && !e.conflict && e.baseRev) {
          pending.push(startPump(e, send, e.baseRev, false));
        }
      }
      if (!pending.length) break;
      await Promise.all(pending.map((p) => p.catch(() => null)));
    }
    return !hasUnsaved(msId);
  }

  function subscribe(fn) {
    listeners.add(fn);
    return () => listeners.delete(fn);
  }

  function clearForTest() {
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
    isDirty,
    hasUnsaved,
    observeRead,
    adoptServer,
    edit,
    keepMine,
    useOther,
    settle,
    subscribe,
    clearForTest,
  };
}

export const planKeeper = createPlanKeeper();
