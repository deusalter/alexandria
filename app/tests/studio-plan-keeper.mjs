// Randomized property test for ui/studio/plan-keeper.js without a browser.
// Runs 5,000 fixed-seed rounds with random out-of-order server responses (200, 409, 500),
// an independent writer in another window, debounced keystrokes, focus/blur, reading while
// focused, stage-only edits, conflict choices, backoff timers, and closing (settle/ax:save).
// Invariants:
// - At most one save is ever in flight per chapter.
// - No text typed last is lost unless the person explicitly chose "Use other version".
// - No other-window text is overwritten without first being shown (in a clean read or conflict)
//   and explicitly replaced via "Keep mine" against that exact revision.
// - Acknowledged fields are clean; untouched fields reconcile with the saved plan; close never
//   reports true while any typed text remains unsaved.
import assert from 'node:assert/strict';
import { createPlanKeeper } from '../ui/studio/plan-keeper.js';

let passed = 0;
let failed = 0;

async function check(name, fn) {
  try {
    await fn();
    passed++;
    console.log(`PASS ${name}`);
  } catch (err) {
    failed++;
    console.error(`FAIL ${name} — ${err?.stack || err}`);
  }
}

function mulberry32(seed) {
  let a = seed >>> 0;
  return () => {
    a |= 0;
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

function makeFakeClock() {
  let nextId = 1;
  const timers = new Map(); // id -> { fn, delay }
  const delays = [];
  return {
    timers,
    delays,
    schedule(fn, delay) {
      const id = nextId++;
      timers.set(id, { fn, delay });
      delays.push(delay);
      return id;
    },
    cancel(id) {
      timers.delete(id);
    },
    fireOne(rng) {
      const ids = [...timers.keys()];
      if (!ids.length) return false;
      const id = ids[Math.floor(rng() * ids.length)];
      const t = timers.get(id);
      timers.delete(id);
      t.fn();
      return true;
    },
    fireAll() {
      const list = [...timers.entries()];
      timers.clear();
      for (const [, t] of list) t.fn();
    },
  };
}

function makeFakeServer(rng) {
  const EMPTY_REV = 'rev-empty';
  let revSeq = 1;
  const store = new Map();
  const pending = [];
  const activePerKey = new Map();

  const getRaw = (msId, n) => {
    const k = `${msId}:${n}`;
    return store.get(k) || { n, status: '', plan: '', scenes: [], lines: [], questions: [], file: null, rev: EMPTY_REV, writtenBy: 'init' };
  };

  function otherWrite(msId, n, text) {
    const cur = getRaw(msId, n);
    const next = { ...cur, plan: text, file: `0${n}.md`, rev: `rev-${++revSeq}`, writtenBy: 'other' };
    store.set(`${msId}:${n}`, next);
    return next;
  }

  function send(msId, n, payload) {
    const k = `${msId}:${n}`;
    const count = (activePerKey.get(k) || 0) + 1;
    assert.equal(count, 1, `concurrent saves in flight for ${k}: ${count}`);
    activePerKey.set(k, count);
    return new Promise((resolve, reject) => {
      pending.push({ msId, n, key: k, payload, resolve, reject });
    });
  }

  function deliver(index, forcedMode = null) {
    if (!pending.length) return null;
    const idx = index == null ? Math.floor(rng() * pending.length) : index;
    const req = pending.splice(idx, 1)[0];
    activePerKey.set(req.key, (activePerKey.get(req.key) || 1) - 1);
    const mode = forcedMode || (rng() < 0.28 ? '500' : 'normal');
    if (mode === '500') {
      const err = new Error('Disk full');
      err.status = 500;
      req.reject(err);
      return { kind: '500', req };
    }
    const cur = getRaw(req.msId, req.n);
    if (req.payload.expectedRev !== cur.rev) {
      const err = new Error('Conflict');
      err.status = 409;
      err.data = { plan: { ...cur } };
      req.reject(err);
      return { kind: '409', req, server: cur };
    }
    const next = {
      ...cur,
      ...(req.payload.plan !== undefined ? { plan: req.payload.plan } : {}),
      ...(req.payload.status !== undefined ? { status: req.payload.status } : {}),
      ...(req.payload.scenes !== undefined ? { scenes: [...req.payload.scenes] } : {}),
      ...(req.payload.lines !== undefined ? { lines: [...req.payload.lines] } : {}),
      ...(req.payload.questions !== undefined ? { questions: [...req.payload.questions] } : {}),
      file: `0${req.n}.md`,
      rev: `rev-${++revSeq}`,
      writtenBy: 'local',
    };
    store.set(req.key, next);
    req.resolve({ n: req.n, plan: { ...next } });
    return { kind: '200', req, prevServer: cur, nextServer: next };
  }

  return { EMPTY_REV, getRaw, otherWrite, send, deliver, pending };
}

await check('5,000 randomized rounds with debounce, focus/blur, stage-only edits, focused reads, and close checks preserve every word', async () => {
  const rng = mulberry32(20261226);
  const clock = makeFakeClock();
  const srv = makeFakeServer(rng);
  const keeper = createPlanKeeper({ schedule: clock.schedule, cancel: clock.cancel });
  const books = ['ms-a', 'ms-b'];
  const chapters = [1, 2];

  // Simulated UI field per chapter mirrors Home's textarea synced from keeper events
  const ui = new Map();
  const oracle = new Map();
  for (const ms of books) {
    keeper.setEmptyRev(ms, srv.EMPTY_REV);
    for (const n of chapters) {
      const k = `${ms}:${n}`;
      const init = srv.getRaw(ms, n);
      keeper.observeRead(ms, n, init, { emptyRev: srv.EMPTY_REV });
      ui.set(k, { value: init.plan, focused: false });
      oracle.set(k, { lastTyped: init.plan, planEdited: false, shownOtherRevs: new Set([init.rev]) });
    }
  }

  // Mirror Home's subscriber: untouched or acknowledged field syncs with saved plan (Find 1 & Find 2)
  keeper.subscribe((ev) => {
    const k = `${ev.msId}:${ev.n}`;
    const field = ui.get(k);
    if (!field) return;
    if (ev.kind === 'saved' && !keeper.isFieldDirty(ev.msId, ev.n, 'plan')) {
      field.value = ev.plan?.plan || '';
    } else if (ev.kind === 'resolved' && ev.plan) {
      field.value = ev.plan.plan || '';
    }
  });

  let editCounter = 0;
  let otherCounter = 0;

  for (let step = 0; step < 5000; step++) {
    const ms = books[Math.floor(rng() * books.length)];
    const n = chapters[Math.floor(rng() * chapters.length)];
    const k = `${ms}:${n}`;
    const o = oracle.get(k);
    const field = ui.get(k);
    const roll = rng();

    if (roll < 0.24) {
      const kindRoll = rng();
      if (kindRoll < 0.55) {
        // Debounced keystroke (goes straight into keeper; delay lives in keeper)
        const text = rng() < 0.12 ? '' : `local-${++editCounter}`;
        field.focused = true;
        field.value = text;
        o.lastTyped = text;
        o.planEdited = true;
        keeper.type(ms, n, { plan: text }, srv.send, { delayMs: 650 });
      } else if (kindRoll < 0.78) {
        // Stage-only change (never touches plan text)
        const stages = ['thought', 'planned', 'drafted', 'revised'];
        keeper.edit(ms, n, { status: stages[Math.floor(rng() * stages.length)] }, srv.send);
      } else {
        // Question list edit
        keeper.edit(ms, n, (cur) => ({ questions: [...(cur.questions || []).slice(-3), `q-${++editCounter}`] }), srv.send);
      }
    } else if (roll < 0.34) {
      // Focus or blur textarea (blur flushes debounced typing)
      field.focused = !field.focused;
      if (!field.focused) keeper.flush(ms, n, srv.send);
    } else if (roll < 0.42 && clock.timers.size) {
      // Fire a random debounce or backoff timer
      clock.fireOne(rng);
    } else if (roll < 0.60 && srv.pending.length) {
      // Deliver one random in-flight server response (200, 409, or 500)
      const outcome = srv.deliver(null);
      if (outcome?.kind === '200') {
        const targetO = oracle.get(outcome.req.key);
        if (outcome.prevServer.writtenBy === 'other') {
          assert.ok(
            targetO.shownOtherRevs.has(outcome.prevServer.rev),
            `step ${step}: silently overwrote unseen other-window rev ${outcome.prevServer.rev}`
          );
        }
        if (outcome.req.payload.plan !== undefined && outcome.req.payload.plan === targetO.lastTyped) {
          targetO.planEdited = false;
        } else if (outcome.req.payload.plan === undefined && !targetO.planEdited && targetO.shownOtherRevs.has(outcome.prevServer.rev)) {
          targetO.lastTyped = outcome.nextServer.plan;
        }
      }
      await Promise.resolve();
      await Promise.resolve();
      const cNow = keeper.conflictOf(outcome.req.msId, outcome.req.n);
      if (cNow) oracle.get(outcome.req.key).shownOtherRevs.add(cNow.serverRev);
    } else if (roll < 0.72) {
      // Independent writer in another window saves new text on server
      srv.otherWrite(ms, n, `other-${++otherCounter}`);
    } else if (roll < 0.84) {
      // Background GET /plans read (with live focused state and epoch snapshot)
      const epochs = keeper.snapshotEpochs(ms);
      const cur = srv.getRaw(ms, n);
      const res = keeper.observeRead(ms, n, cur, {
        emptyRev: srv.EMPTY_REV,
        fieldFocused: field.focused,
        send: srv.send,
        readEpoch: epochs.get(n) || 0,
      });
      if (res.adopted) {
        field.value = cur.plan;
        o.lastTyped = cur.plan;
        o.planEdited = false;
        o.shownOtherRevs.add(cur.rev);
      }
      if (res.promotedConflict) {
        const c = keeper.conflictOf(ms, n);
        if (c) o.shownOtherRevs.add(c.serverRev);
      }
    } else if (roll < 0.94) {
      // Conflict resolution
      const c = keeper.conflictOf(ms, n);
      if (c && !c.resolving) {
        o.shownOtherRevs.add(c.serverRev);
        if (rng() < 0.65) {
          keeper.keepMine(ms, n, srv.send);
        } else {
          const adopted = keeper.useOther(ms, n);
          if (adopted) {
            o.lastTyped = adopted.plan;
            o.planEdited = false;
            o.shownOtherRevs.add(adopted.rev);
          }
        }
      }
    } else {
      // Simulate close / ax:save check: must NEVER report true while any chapter is dirty
      const dirtyBefore = keeper.hasUnsaved(ms);
      const settleP = keeper.settle(ms, srv.send);
      // Deliver responses for this manuscript (and any follow-ups) until settle completes
      for (let g = 0; g < 50; g++) {
        await Promise.resolve();
        await Promise.resolve();
        const idx = srv.pending.findIndex((r) => r.msId === ms);
        if (idx < 0) break;
        const outcome = srv.deliver(idx);
        if (outcome?.kind === '200') {
          const targetO = oracle.get(outcome.req.key);
          if (outcome.prevServer.writtenBy === 'other') {
            assert.ok(targetO.shownOtherRevs.has(outcome.prevServer.rev), `close step ${step}: overwrote unseen other rev`);
          }
          if (outcome.req.payload.plan !== undefined && outcome.req.payload.plan === targetO.lastTyped) {
            targetO.planEdited = false;
          } else if (outcome.req.payload.plan === undefined && !targetO.planEdited && targetO.shownOtherRevs.has(outcome.prevServer.rev)) {
            targetO.lastTyped = outcome.nextServer.plan;
          }
        }
        await Promise.resolve();
        await Promise.resolve();
        const cNow = keeper.conflictOf(outcome.req.msId, outcome.req.n);
        if (cNow) oracle.get(outcome.req.key).shownOtherRevs.add(cNow.serverRev);
      }
      const clean = await settleP;
      if (clean) {
        assert.equal(keeper.hasUnsaved(ms), false, `step ${step}: close reported true while unsaved remained (was dirty=${dirtyBefore})`);
      }
    }

    assert.equal(keeper.planOf(ms, n).plan, o.lastTyped, `step ${step}: keeper plan drifted for ${k}`);
    assert.equal(field.value, o.lastTyped, `step ${step}: UI field drifted from keeper for ${k}`);
  }

  // Quiesce cleanly
  clock.fireAll();
  for (let guard = 0; guard < 200; guard++) {
    while (srv.pending.length) {
      const outcome = srv.deliver(0, 'normal');
      if (outcome?.kind === '200') {
        const targetO = oracle.get(outcome.req.key);
        if (outcome.prevServer.writtenBy === 'other') {
          assert.ok(targetO.shownOtherRevs.has(outcome.prevServer.rev), `quiesce: overwrote unseen other rev`);
        }
        if (outcome.req.payload.plan !== undefined && outcome.req.payload.plan === targetO.lastTyped) {
          targetO.planEdited = false;
        } else if (outcome.req.payload.plan === undefined && !targetO.planEdited && targetO.shownOtherRevs.has(outcome.prevServer.rev)) {
          targetO.lastTyped = outcome.nextServer.plan;
        }
      }
      await Promise.resolve();
      await Promise.resolve();
      const c = keeper.conflictOf(outcome.req.msId, outcome.req.n);
      if (c) oracle.get(outcome.req.key).shownOtherRevs.add(c.serverRev);
    }
    let acted = false;
    for (const ms of books) {
      for (const n of chapters) {
        const c = keeper.conflictOf(ms, n);
        if (c && !c.resolving) {
          oracle.get(`${ms}:${n}`).shownOtherRevs.add(c.serverRev);
          keeper.keepMine(ms, n, srv.send);
          acted = true;
        } else if (keeper.isDirty(ms, n)) {
          keeper.observeRead(ms, n, srv.getRaw(ms, n), { emptyRev: srv.EMPTY_REV, send: srv.send });
          acted = true;
        }
      }
    }
    if (!acted && !srv.pending.length) break;
  }

  assert.equal(keeper.hasUnsaved(), false, 'all drafts and conflicts settled cleanly');
  for (const ms of books) {
    for (const n of chapters) {
      const k = `${ms}:${n}`;
      const raw = srv.getRaw(ms, n);
      const want = oracle.get(k).lastTyped;
      assert.equal(keeper.planOf(ms, n).plan, want, `final keeper matches last typed for ${k}`);
      assert.equal(ui.get(k).value, want, `final UI matches last typed for ${k}`);
      if (raw.plan !== want) {
        assert.equal(raw.writtenBy, 'other', `final server lost local edit for ${k}: got ${raw.plan}, wanted ${want}`);
      }
    }
  }
});

await check('explicit regressions for finds 1–4, backoff (2s–30s), focused reads, unknown rev, and stale initial reads', async () => {
  const rng = mulberry32(42);
  const clock = makeFakeClock();
  const srv = makeFakeServer(rng);
  const keeper = createPlanKeeper({ schedule: clock.schedule, cancel: clock.cancel });
  const ms = 'ms-edge';
  keeper.setEmptyRev(ms, srv.EMPTY_REV);
  keeper.observeRead(ms, 2, srv.getRaw(ms, 2), { emptyRev: srv.EMPTY_REV });

  // Find 1: Keep mine succeeds while focused -> field is immediately clean (isFieldDirty false); blur + R3 read adopts R3 cleanly
  srv.otherWrite(ms, 2, 'Other 1');
  keeper.edit(ms, 2, { plan: 'Local 1' }, srv.send);
  srv.deliver(0, 'normal'); // 409
  await Promise.resolve();
  keeper.keepMine(ms, 2, srv.send);
  assert.equal(keeper.useOther(ms, 2), null, 'Use other blocked while Keep mine is in flight');
  srv.deliver(0, 'normal'); // 200 -> R2
  await Promise.resolve();
  assert.equal(keeper.isFieldDirty(ms, 2, 'plan'), false, 'acknowledged plan field is clean right after Keep mine succeeds');
  const r3 = srv.otherWrite(ms, 2, 'Independent R3');
  assert.equal(keeper.observeRead(ms, 2, r3, { fieldFocused: true }).adopted, false, 'focused read never adopts R3');
  assert.equal(keeper.observeRead(ms, 2, r3, { fieldFocused: false }).adopted, true, 'blurred read adopts R3 cleanly without replaying R2');
  assert.equal(srv.pending.length, 0, 'no stale PUT of R2 fired on R3 reload');

  // Find 2: Stage-only Keep mine while plan field untouched -> plan field is NOT dirty, receives returned plan "Other 2" at R2
  let syncedPlan = 'Independent R3';
  const unsub = keeper.subscribe((ev) => {
    if (ev.msId === ms && ev.n === 2 && ev.kind === 'saved' && !keeper.isFieldDirty(ms, 2, 'plan')) {
      syncedPlan = ev.plan?.plan || '';
    }
  });
  srv.otherWrite(ms, 2, 'Other 2');
  keeper.edit(ms, 2, { status: 'revised' }, srv.send);
  srv.deliver(0, 'normal'); // 409
  await Promise.resolve();
  keeper.keepMine(ms, 2, srv.send);
  srv.deliver(0, 'normal'); // 200 -> returns { plan: 'Other 2', status: 'revised' }
  await Promise.resolve();
  assert.equal(syncedPlan, 'Other 2', 'untouched plan field reconciles to returned server plan after stage-only Keep mine');
  unsub();

  // Find 3: Repeated 500s settle in 1 bounded retry returning false, and backoff grows 2s -> 4s -> 8s -> 16s -> 30s -> 30s
  const failClock = makeFakeClock();
  const kFail = createPlanKeeper({ schedule: failClock.schedule, cancel: failClock.cancel });
  kFail.setEmptyRev('ms-f', srv.EMPTY_REV);
  kFail.observeRead('ms-f', 1, srv.getRaw('ms-f', 1), { emptyRev: srv.EMPTY_REV });
  let attempts = 0;
  const always500 = async () => { attempts++; const e = new Error('Disk full'); e.status = 500; throw e; };
  await kFail.edit('ms-f', 1, { plan: 'Keep me' }, always500);
  for (let i = 0; i < 5; i++) {
    failClock.fireAll();
    await Promise.resolve();
    await Promise.resolve();
  }
  assert.deepEqual(failClock.delays.slice(0, 6), [2000, 4000, 8000, 16000, 30000, 30000], 'retry backoff grows 2s to 30s cap');
  const beforeSettle = attempts;
  const ok = await kFail.settle('ms-f', always500);
  assert.equal(ok, false, 'settle returns false on persistent 500');
  assert.equal(attempts, beforeSettle + 1, 'settle tries at most once instead of looping forever');
  assert.equal(kFail.planOf('ms-f', 1).plan, 'Keep me', 'draft preserved after failed settle');
  assert.ok(failClock.timers.size > 0, 'failed settle preserves scheduled backoff retry timer');

  // Round 2 Blocker 1: undo back to old base after a lost response must stay pending (never discard draft)
  const kLost = createPlanKeeper({ schedule: clock.schedule, cancel: clock.cancel });
  kLost.setEmptyRev('ms-lost', srv.EMPTY_REV);
  const lostInit = srv.otherWrite('ms-lost', 1, 'old');
  kLost.observeRead('ms-lost', 1, lostInit, { emptyRev: srv.EMPTY_REV });
  let lostCount = 0;
  const lostSend = async (id, n, payload) => {
    lostCount++;
    if (lostCount === 1) {
      // Simulate server committing clear at R1 then dropping the response!
      srv.otherWrite(id, n, '');
      throw new Error('Connection reset');
    }
    return srv.send(id, n, payload);
  };
  await kLost.edit('ms-lost', 1, { plan: '' }, lostSend);
  assert.equal(kLost.hasUnsaved('ms-lost'), true);
  // Undo clear back to 'old' before retry
  kLost.type('ms-lost', 1, { plan: 'old' }, lostSend, { delayMs: 650 });
  assert.equal(kLost.hasUnsaved('ms-lost'), true, 'restoring old text after failed write stays unsaved until server confirms');
  const lostSettleP = kLost.settle('ms-lost', lostSend);
  await Promise.resolve();
  assert.equal(srv.pending.length, 1, 'settle sends restored text against R0 to detect R1 conflict');
  srv.deliver(0, 'normal'); // 409 because server committed '' at R1!
  assert.equal(await lostSettleP, false, 'settle returns false on conflict instead of falsely claiming yes');
  assert.ok(kLost.conflictOf('ms-lost', 1), 'lost response surfaces conflict keeping restored old text');
  assert.equal(kLost.planOf('ms-lost', 1).plan, 'old');

  // Round 2 Blocker 2: typing into untouched plan field while stage-only Keep mine is in flight surfaces conflict instead of overwriting other
  const kStage = createPlanKeeper({ schedule: clock.schedule, cancel: clock.cancel });
  kStage.setEmptyRev('ms-st', srv.EMPTY_REV);
  const stInit = srv.otherWrite('ms-st', 1, 'old');
  kStage.observeRead('ms-st', 1, stInit, { emptyRev: srv.EMPTY_REV });
  srv.otherWrite('ms-st', 1, 'other');
  kStage.edit('ms-st', 1, { status: 'revised' }, srv.send);
  srv.deliver(0, 'normal'); // 409
  await Promise.resolve();
  kStage.keepMine('ms-st', 1, srv.send); // stage-only PUT in flight
  kStage.type('ms-st', 1, { plan: 'old typed late' }, srv.send, { delayMs: 650 });
  srv.deliver(0, 'normal'); // 200 returns { plan: 'other', status: 'revised', rev: R2 }
  await Promise.resolve();
  await Promise.resolve();
  assert.equal(srv.pending.length, 0, 'does NOT auto-overwrite other with stale-typed plan');
  assert.ok(kStage.conflictOf('ms-st', 1), 'typing against stale plan during stage-only Keep mine raises a fresh conflict');
  assert.equal(kStage.conflictOf('ms-st', 1).serverPlan.plan, 'other');
  assert.equal(kStage.planOf('ms-st', 1).plan, 'old typed late');
  assert.equal(srv.getRaw('ms-st', 1).plan, 'other', 'other stays untouched on server until chosen');

  // Round 3 Blocker: same sequence when initial GET failed (prevBase null) -> typing during stage-only Keep mine still raises conflict
  const kUnk = createPlanKeeper({ schedule: clock.schedule, cancel: clock.cancel });
  srv.otherWrite('ms-unk', 1, 'other on disk');
  // Initial GET failed: no observeRead yet; user changes only stage
  await kUnk.edit('ms-unk', 1, { status: 'revised' }, srv.send);
  assert.equal(srv.pending.length, 0, 'unverified stage edit sends nothing');
  // Reopen Home with verified GET returning 'other on disk' -> promotes to conflict (basePlan still null)
  const obsUnk = kUnk.observeRead('ms-unk', 1, srv.getRaw('ms-unk', 1), { emptyRev: srv.EMPTY_REV, verified: true, send: srv.send });
  assert.equal(obsUnk.promotedConflict, true);
  // Click Keep mine (stage-only PUT held), type 'new words' into blank field before reply
  kUnk.keepMine('ms-unk', 1, srv.send);
  kUnk.type('ms-unk', 1, { plan: 'new words' }, srv.send, { delayMs: 650 });
  srv.deliver(0, 'normal'); // 200 returns { plan: 'other on disk', status: 'revised', rev: R2 }
  await Promise.resolve();
  await Promise.resolve();
  assert.equal(srv.pending.length, 0, 'no second PUT sent until person chooses');
  assert.ok(kUnk.conflictOf('ms-unk', 1), 'fresh conflict raised keeping both versions');
  assert.equal(kUnk.conflictOf('ms-unk', 1).serverPlan.plan, 'other on disk');
  assert.equal(kUnk.planOf('ms-unk', 1).plan, 'new words');
  assert.equal(srv.getRaw('ms-unk', 1).plan, 'other on disk', 'server text untouched');

  // Round 2 Later 2: truncated 200 JSON {} (missing plan or rev) treated as failure, never blanks field
  const kTrunc = createPlanKeeper({ schedule: clock.schedule, cancel: clock.cancel });
  kTrunc.setEmptyRev('ms-tr', srv.EMPTY_REV);
  kTrunc.observeRead('ms-tr', 1, srv.otherWrite('ms-tr', 1, 'Keep intact'), { emptyRev: srv.EMPTY_REV });
  await kTrunc.edit('ms-tr', 1, { plan: 'Edited intact' }, async () => ({}));
  assert.equal(kTrunc.hasUnsaved('ms-tr'), true, 'truncated {} response treated as unconfirmed save');
  assert.equal(kTrunc.planOf('ms-tr', 1).plan, 'Edited intact', 'truncated {} response never blanks field');

  // Find 4: Clear textarea (debounced) while PUT 1 is held during close -> settle saves cleared text before returning true
  const kClose = createPlanKeeper({ schedule: clock.schedule, cancel: clock.cancel });
  kClose.setEmptyRev('ms-c', srv.EMPTY_REV);
  kClose.observeRead('ms-c', 1, srv.getRaw('ms-c', 1), { emptyRev: srv.EMPTY_REV });
  kClose.type('ms-c', 1, { plan: 'First' }, srv.send, { delayMs: 650 });
  const closeP = kClose.settle('ms-c', srv.send);
  assert.equal(srv.pending.length, 1, 'settle flushes debounced edit immediately');
  // User clears textarea while PUT 1 is still in flight (with 650 ms debounce)
  kClose.type('ms-c', 1, { plan: '' }, srv.send, { delayMs: 650 });
  assert.equal(kClose.hasUnsaved('ms-c'), true);
  srv.deliver(0, 'normal'); // PUT 1 succeeds -> pump automatically sends cleared text
  await Promise.resolve();
  await Promise.resolve();
  assert.equal(srv.pending.length, 1, 'cleared text queued immediately after PUT 1');
  assert.equal(srv.pending[0].payload.plan, '', 'follow-up PUT carries empty string');
  srv.deliver(0, 'normal');
  assert.equal(await closeP, true, 'close reports true only after cleared text is saved');
  assert.equal(srv.getRaw('ms-c', 1).plan, '', 'server holds cleared text');

  // Stale initial GET captured before departing PUT committed R1 cannot overwrite R1 with R0
  const kStale = createPlanKeeper();
  kStale.setEmptyRev('ms-s', srv.EMPTY_REV);
  const r0 = srv.getRaw('ms-s', 1);
  kStale.observeRead('ms-s', 1, r0, { emptyRev: srv.EMPTY_REV });
  kStale.edit('ms-s', 1, { plan: 'Committed R1' }, srv.send);
  const epochs = kStale.snapshotEpochs('ms-s');
  srv.deliver(0, 'normal');
  await Promise.resolve();
  assert.equal(kStale.observeRead('ms-s', 1, r0, { emptyRev: srv.EMPTY_REV, readEpoch: epochs.get(1) || 0 }).adopted, false);
  assert.equal(kStale.planOf('ms-s', 1).plan, 'Committed R1');
});

await check('pre-read queued plan letters survive leaving, failed reads with backoff, and browser storage recovery', async () => {
  const rng = mulberry32(99);
  const clock = makeFakeClock();
  const srv = makeFakeServer(rng);
  const mem = new Map();
  const fakeStorage = {
    get length() { return mem.size; },
    key(i) { return [...mem.keys()][i] ?? null; },
    getItem(k) { return mem.has(k) ? mem.get(k) : null; },
    setItem(k, v) { mem.set(k, String(v)); },
    removeItem(k) { mem.delete(k); },
  };

  // 1. Typed while GET /plans is held back, then left Studio (deferPendingSave=false) -> appended behind loaded plan & saved immediately
  const k1 = createPlanKeeper({ schedule: clock.schedule, cancel: clock.cancel, storage: fakeStorage });
  srv.otherWrite('ms-slow', 2, 'Hold the sluice.');
  let releaseRead;
  const readOnce = () => new Promise((resolve) => {
    releaseRead = () => resolve({ plans: { '02': srv.getRaw('ms-slow', 2) }, emptyRev: srv.EMPTY_REV });
  });
  const readP = k1.readPlans('ms-slow', { read: readOnce, send: srv.send });
  k1.queuePending('ms-slow', 2, ' Watch the lanterns.', { read: readOnce, send: srv.send });
  k1.queuePending('ms-slow', 2, 'x', { read: readOnce, send: srv.send });
  k1.queuePending('ms-slow', 2, 'backspace', { read: readOnce, send: srv.send });
  assert.equal(k1.hasUnsaved('ms-slow'), true, 'pending pre-read text marks manuscript unsaved');
  assert.equal(mem.size, 1, 'pending pre-read text stored in browser storage while read is in flight');

  // Simulate leaving Studio and calling settle() while GET /plans is still in flight
  const settleP = k1.settle('ms-slow', srv.send);
  releaseRead();
  await readP;
  await Promise.resolve();
  assert.equal(mem.size, 1, 'stored pending key stays in browser storage until PUT succeeds on disk');
  assert.equal(srv.pending.length, 1, 'PUT fired immediately after read when user left');
  assert.equal(srv.pending[0].payload.plan, 'Hold the sluice. Watch the lanterns.');
  srv.deliver(0, 'normal');
  assert.equal(await settleP, true, 'settle resolves true once combined plan is saved');
  assert.equal(mem.size, 0, 'stored pending key cleared only after PUT succeeded on disk');
  assert.equal(srv.getRaw('ms-slow', 2).plan, 'Hold the sluice. Watch the lanterns.');

  // 2. Failed GET /plans while away preserves pendingText, schedules backoff retry, and saves once read succeeds
  const failClock = makeFakeClock();
  const k2 = createPlanKeeper({ schedule: failClock.schedule, cancel: failClock.cancel, storage: fakeStorage });
  srv.otherWrite('ms-fail', 1, 'Keep the bridge.');
  let failReads = true;
  const flakyRead = async () => {
    if (failReads) { const e = new Error('Disk busy'); e.status = 500; throw e; }
    return { plans: { '01': srv.getRaw('ms-fail', 1) }, emptyRev: srv.EMPTY_REV };
  };
  k2.queuePending('ms-fail', 1, ' Check the tide.', { read: flakyRead, send: srv.send });
  const rFail = await k2.readPlans('ms-fail', { read: flakyRead, send: srv.send });
  assert.equal(rFail.ok, false);
  assert.equal(k2.hasUnsaved('ms-fail'), true, 'failed read keeps pending pre-read letters');
  assert.equal(failClock.delays[0], 2000, 'failed read schedules 2s backoff retry');
  const failSettle = await k2.settle('ms-fail', srv.send);
  assert.equal(failSettle, false, 'settle returns false while read still fails');
  failReads = false;
  failClock.fireAll();
  await Promise.resolve();
  await Promise.resolve();
  await Promise.resolve();
  assert.equal(srv.pending.length, 1, 'backoff retry read succeeds and fires PUT');
  assert.equal(srv.pending[0].payload.plan, 'Keep the bridge. Check the tide.');
  srv.deliver(0, 'normal');
  await Promise.resolve();
  assert.equal(k2.hasUnsaved('ms-fail'), false, 'clean once retry saves');
  assert.equal(srv.getRaw('ms-fail', 1).plan, 'Keep the bridge. Check the tide.');

  // 3. Reload before GET /plans answers: new window recovers stored entry via recoverStoredPending
  const kOld = createPlanKeeper({ schedule: clock.schedule, cancel: clock.cancel, storage: fakeStorage });
  srv.otherWrite('ms-rel', 3, 'Existing plan.');
  kOld.queuePending('ms-rel', 3, ' Typed before reload.', { send: srv.send });
  assert.equal(mem.size, 1, 'old window wrote pending entry to storage');
  const kNew = createPlanKeeper({ schedule: clock.schedule, cancel: clock.cancel, storage: fakeStorage });
  const stored = kNew.storedPendingEntries(fakeStorage);
  assert.equal(stored.length, 1, 'new window sees old window stored entry');
  const fakeApi = (method, url, payload) => {
    if (method === 'GET') return Promise.resolve({ plans: { '03': srv.getRaw('ms-rel', 3) }, emptyRev: srv.EMPTY_REV });
    const p = srv.send('ms-rel', 3, payload);
    queueMicrotask(() => srv.deliver(0, 'normal'));
    return p;
  };
  const rec = await kNew.recoverStoredPending(stored[0].key, { api: fakeApi, local: fakeStorage });
  assert.equal(rec.how, 'sent', 'new window recovered and saved pre-reload typed letters');
  assert.equal(mem.size, 0, 'storage cleared after recovery');
  assert.equal(srv.getRaw('ms-rel', 3).plan, 'Existing plan. Typed before reload.');

  // 4. Letters typed while a recovery read is in flight survive if that recovery read fails
  const kPrev = createPlanKeeper({ schedule: clock.schedule, cancel: clock.cancel, storage: fakeStorage });
  srv.otherWrite('ms-rec-fail', 2, 'Base plan.');
  kPrev.queuePending('ms-rec-fail', 2, ' Old reload.', { send: srv.send });
  const kCur = createPlanKeeper({ schedule: clock.schedule, cancel: clock.cancel, storage: fakeStorage });
  const storedRecFail = kCur.storedPendingEntries(fakeStorage);
  assert.equal(storedRecFail.length, 1);
  let rejectRecRead;
  let recReadStarted;
  const recReadBegan = new Promise((r) => { recReadStarted = r; });
  let shouldRecReadFail = true;
  const recFailApi = (method, url, payload) => {
    if (method === 'GET') {
      if (shouldRecReadFail) {
        return new Promise((_resolve, reject) => {
          rejectRecRead = () => { const e = new Error('Server offline'); e.status = 500; reject(e); };
          recReadStarted();
        });
      }
      return Promise.resolve({ plans: { '02': srv.getRaw('ms-rec-fail', 2) }, emptyRev: srv.EMPTY_REV });
    }
    const p = srv.send('ms-rec-fail', 2, payload);
    queueMicrotask(() => srv.deliver(0, 'normal'));
    return p;
  };
  const recFailP = kCur.recoverStoredPending(storedRecFail[0].key, { api: recFailApi, local: fakeStorage });
  await recReadBegan;
  // While the recovery GET is slow, the user types more for the same chapter
  kCur.queuePending('ms-rec-fail', 2, ' Fresh typed.', {
    read: () => recFailApi('GET'),
    send: (id, n, payload) => recFailApi('PUT', '', payload),
  });
  rejectRecRead();
  const recFailRes = await recFailP;
  assert.equal(recFailRes.how, 'no', 'failed recovery read reports no');
  assert.equal(kCur.hasUnsaved('ms-rec-fail'), true, 'freshly typed letters stay unsaved after failed recovery read');
  assert.equal(kCur.pendingTextOf('ms-rec-fail', 2), ' Fresh typed.', 'freshly typed letters stay in memory');
  const allStoredText = [...mem.values()].join(' ');
  assert.ok(allStoredText.includes(' Old reload.'), 'older recovered letters stayed in storage');
  assert.ok(allStoredText.includes(' Fresh typed.'), 'freshly typed letters were persisted to storage');
  // Once the server recovers, both old and fresh letters land behind the plan and storage empties
  shouldRecReadFail = false;
  assert.equal(await kCur.settle('ms-rec-fail'), true, 'later settle saves both old and fresh letters');
  assert.equal(srv.getRaw('ms-rec-fail', 2).plan, 'Base plan. Old reload. Fresh typed.');
  assert.equal(mem.size, 0, 'storage cleared once both sets of letters are on disk');

  // 5. Recovered letters stay in storage if GET succeeds and PUT fails, surviving window shut until save succeeds
  const kPutOld = createPlanKeeper({ schedule: clock.schedule, cancel: clock.cancel, storage: fakeStorage });
  srv.otherWrite('ms-put-fail', 4, 'Stone quay.');
  kPutOld.queuePending('ms-put-fail', 4, ' Keep until saved.', { send: srv.send });
  const kPutMid = createPlanKeeper({ schedule: clock.schedule, cancel: clock.cancel, storage: fakeStorage });
  const storedPutFail = kPutMid.storedPendingEntries(fakeStorage);
  assert.equal(storedPutFail.length, 1);
  let failPut = true;
  const putFailApi = (method, url, payload) => {
    if (method === 'GET') return Promise.resolve({ plans: { '04': srv.getRaw('ms-put-fail', 4) }, emptyRev: srv.EMPTY_REV });
    const p = srv.send('ms-put-fail', 4, payload);
    queueMicrotask(() => srv.deliver(0, failPut ? '500' : 'normal'));
    return p;
  };
  const putFailRes = await kPutMid.recoverStoredPending(storedPutFail[0].key, { api: putFailApi, local: fakeStorage });
  assert.equal(putFailRes.how, 'no', 'failed PUT during recovery reports no');
  assert.equal(srv.getRaw('ms-put-fail', 4).plan, 'Stone quay.', 'disk still has old plan after 500');
  assert.equal(mem.size, 1, 'recovered letters stay in storage when PUT fails');
  assert.ok([...mem.values()][0].includes(' Keep until saved.'), 'storage still carries the recovered letters');

  // Simulate shutting the window right after the failed PUT: a brand-new keeper recovers and saves them
  failPut = false;
  const kAfterShut = createPlanKeeper({ schedule: clock.schedule, cancel: clock.cancel, storage: fakeStorage });
  const afterShutEntries = kAfterShut.storedPendingEntries(fakeStorage);
  assert.equal(afterShutEntries.length, 1, 'new window after shut still sees unsaved recovered letters');
  const afterShutRes = await kAfterShut.recoverStoredPending(afterShutEntries[0].key, { api: putFailApi, local: fakeStorage });
  assert.equal(afterShutRes.how, 'sent', 'new window saves recovered letters once PUT succeeds');
  assert.equal(srv.getRaw('ms-put-fail', 4).plan, 'Stone quay. Keep until saved.');
  assert.equal(mem.size, 0, 'storage cleared only after PUT confirmed letters are on disk');

  // 6. If the previous window shut right after the server committed PUT (before 200 reached browser), recovery does not duplicate
  const kLost200 = createPlanKeeper({ schedule: clock.schedule, cancel: clock.cancel, storage: fakeStorage });
  const revBefore = srv.otherWrite('ms-lost-200', 1, 'Harbour wall.').rev;
  kLost200.queuePending('ms-lost-200', 1, ' Once only.', { send: srv.send });
  const lost200Read = kLost200.readPlans('ms-lost-200', {
    read: () => Promise.resolve({ plans: { '01': srv.getRaw('ms-lost-200', 1) }, emptyRev: srv.EMPTY_REV }),
    send: async (id, n, payload) => {
      // Server commits the write, then the window closes before the response returns
      srv.otherWrite(id, n, payload.plan);
      const e = new Error('Window closed');
      e.status = 0;
      throw e;
    },
  });
  await lost200Read;
  await Promise.resolve();
  assert.equal(srv.getRaw('ms-lost-200', 1).plan, 'Harbour wall. Once only.');
  assert.equal(mem.size, 1, 'entry still in storage after lost 200');
  assert.ok([...mem.values()][0].includes(revBefore), 'stored entry records rev');
  const kNext = createPlanKeeper({ schedule: clock.schedule, cancel: clock.cancel, storage: fakeStorage });
  const nextEntries = kNext.storedPendingEntries(fakeStorage);
  assert.equal(nextEntries.length, 1);
  let extraPuts = 0;
  const nextRes = await kNext.recoverStoredPending(nextEntries[0].key, {
    api: (method) => {
      if (method === 'GET') return Promise.resolve({ plans: { '01': srv.getRaw('ms-lost-200', 1) }, emptyRev: srv.EMPTY_REV });
      extraPuts++;
      return Promise.resolve({});
    },
    local: fakeStorage,
  });
  assert.equal(nextRes.how, 'sent', 'already-committed entry clears cleanly');
  assert.equal(extraPuts, 0, 'no duplicate PUT sent when plan on disk already holds the letters');
  assert.equal(srv.getRaw('ms-lost-200', 1).plan, 'Harbour wall. Once only.');
  assert.equal(mem.size, 0, 'storage cleared once confirmed on disk');
});

await check('stored plan entry holds whole box state {text, rev} after read: no duplication, deletions stay gone, post-read edits survive failed saves', async () => {
  const rng = mulberry32(2823);
  const clock = makeFakeClock();
  const srv = makeFakeServer(rng);
  const makeMemStorage = () => {
    const map = new Map();
    return {
      map,
      get length() { return map.size; },
      key(i) { return [...map.keys()][i] ?? null; },
      getItem(k) { return map.has(k) ? map.get(k) : null; },
      setItem(k, v) { map.set(k, String(v)); },
      removeItem(k) { map.delete(k); },
    };
  };
  const apiFor = (msId, n, { failPut = () => false } = {}) => (method, _url, payload) => {
    if (method === 'GET') {
      const cur = srv.getRaw(msId, n);
      return Promise.resolve({ plans: cur.file ? { [String(n).padStart(2, '0')]: cur } : {}, emptyRev: srv.EMPTY_REV });
    }
    const p = srv.send(msId, n, payload);
    queueMicrotask(() => srv.deliver(0, failPut() ? '500' : 'normal'));
    return p;
  };
  const keepaliveSaveWithoutConfirm = (msId, n, keeper) => {
    // Simulates browser pagehide sending keepalive PUT that commits on disk before the old window receives 200
    const draft = keeper.planOf(msId, n);
    const cur = srv.getRaw(msId, n);
    const sent = srv.send(msId, n, {
      plan: draft.plan,
      scenes: draft.scenes,
      lines: draft.lines,
      questions: draft.questions,
      expectedRev: cur.rev,
    });
    sent.catch(() => {});
    srv.deliver(0, 'normal');
  };

  // Recipe 1a: type ' Oars' before read, read answers, type ' and rope' in box, reload while keepalive saves
  {
    const st = makeMemStorage();
    const ms = 'ms-r1a';
    srv.otherWrite(ms, 1, 'Wait until the ice is gone.');
    const k1 = createPlanKeeper({ schedule: clock.schedule, cancel: clock.cancel, storage: st });
    k1.queuePending(ms, 1, ' Oars', { send: srv.send });
    await k1.readPlans(ms, {
      read: () => Promise.resolve({ plans: { '01': srv.getRaw(ms, 1) }, emptyRev: srv.EMPTY_REV }),
      send: srv.send,
      deferPendingSave: () => true,
    });
    k1.type(ms, 1, { plan: 'Wait until the ice is gone. Oars and rope', scenes: [], lines: [], questions: [] }, srv.send, { delayMs: 650 });
    keepaliveSaveWithoutConfirm(ms, 1, k1);
    const k2 = createPlanKeeper({ schedule: clock.schedule, cancel: clock.cancel, storage: st });
    for (const e of k2.storedPendingEntries(st)) {
      await k2.recoverStoredPending(e.key, { api: apiFor(ms, 1), local: st });
    }
    assert.equal(srv.getRaw(ms, 1).plan, 'Wait until the ice is gone. Oars and rope', 'recipe 1a: no duplicate Oars');
    assert.equal(st.map.size, 0, 'recipe 1a: storage cleared');
  }

  // Recipe 1b & 1c: empty plan, leading space ' Oars.' and leading newline '\nOars.' before read, reload at once
  for (const [label, ms, typed] of [
    ['recipe 1b (leading space)', 'ms-r1b', ' Oars.'],
    ['recipe 1c (leading Enter)', 'ms-r1c', '\nOars.'],
  ]) {
    const st = makeMemStorage();
    const k1 = createPlanKeeper({ schedule: clock.schedule, cancel: clock.cancel, storage: st });
    k1.queuePending(ms, 1, typed, { send: srv.send });
    await k1.readPlans(ms, {
      read: () => Promise.resolve({ plans: {}, emptyRev: srv.EMPTY_REV }),
      send: srv.send,
      deferPendingSave: () => true,
    });
    keepaliveSaveWithoutConfirm(ms, 1, k1);
    const k2 = createPlanKeeper({ schedule: clock.schedule, cancel: clock.cancel, storage: st });
    for (const e of k2.storedPendingEntries(st)) {
      await k2.recoverStoredPending(e.key, { api: apiFor(ms, 1), local: st });
    }
    assert.equal(srv.getRaw(ms, 1).plan, 'Oars.', `${label}: saved once without duplication`);
    assert.equal(st.map.size, 0, `${label}: storage cleared`);
  }

  // Recipe 1d: new scene typed after a scene list before read
  {
    const st = makeMemStorage();
    const ms = 'ms-r1d';
    const cur = srv.otherWrite(ms, 1, 'Harbour.');
    // Seed a scene directly on the fake server via an edit
    const kSeed = createPlanKeeper({ schedule: clock.schedule, cancel: clock.cancel });
    kSeed.observeRead(ms, 1, cur, { emptyRev: srv.EMPTY_REV });
    const seedP = kSeed.edit(ms, 1, { plan: 'Harbour.', scenes: ['First'], lines: [], questions: [] }, srv.send);
    srv.deliver(0, 'normal');
    await seedP;

    const k1 = createPlanKeeper({ schedule: clock.schedule, cancel: clock.cancel, storage: st });
    k1.queuePending(ms, 1, '\n- Oars', { send: srv.send });
    await k1.readPlans(ms, {
      read: () => Promise.resolve({ plans: { '01': srv.getRaw(ms, 1) }, emptyRev: srv.EMPTY_REV }),
      send: srv.send,
      deferPendingSave: () => true,
    });
    keepaliveSaveWithoutConfirm(ms, 1, k1);
    const k2 = createPlanKeeper({ schedule: clock.schedule, cancel: clock.cancel, storage: st });
    for (const e of k2.storedPendingEntries(st)) {
      await k2.recoverStoredPending(e.key, { api: apiFor(ms, 1), local: st });
    }
    assert.deepEqual(srv.getRaw(ms, 1).scenes, ['First', 'Oars'], 'recipe 1d: scene not duplicated');
    assert.equal(st.map.size, 0, 'recipe 1d: storage cleared');
  }

  // Recipe 1e: typo ' Oasr' typed before read, mended to ' Oars' before save
  {
    const st = makeMemStorage();
    const ms = 'ms-r1e';
    srv.otherWrite(ms, 1, 'Written.');
    const k1 = createPlanKeeper({ schedule: clock.schedule, cancel: clock.cancel, storage: st });
    k1.queuePending(ms, 1, ' Oasr', { send: srv.send });
    await k1.readPlans(ms, {
      read: () => Promise.resolve({ plans: { '01': srv.getRaw(ms, 1) }, emptyRev: srv.EMPTY_REV }),
      send: srv.send,
      deferPendingSave: () => true,
    });
    k1.type(ms, 1, { plan: 'Written. Oars', scenes: [], lines: [], questions: [] }, srv.send, { delayMs: 650 });
    keepaliveSaveWithoutConfirm(ms, 1, k1);
    const k2 = createPlanKeeper({ schedule: clock.schedule, cancel: clock.cancel, storage: st });
    for (const e of k2.storedPendingEntries(st)) {
      await k2.recoverStoredPending(e.key, { api: apiFor(ms, 1), local: st });
    }
    assert.equal(srv.getRaw(ms, 1).plan, 'Written. Oars', 'recipe 1e: mended typo not appended with old Oasr');
    assert.equal(st.map.size, 0, 'recipe 1e: storage cleared');
  }

  // Recipe 2: letters typed before read, then deleted back to original in box before first save
  {
    const st = makeMemStorage();
    const ms = 'ms-r2';
    srv.otherWrite(ms, 1, 'Written.');
    const k1 = createPlanKeeper({ schedule: clock.schedule, cancel: clock.cancel, storage: st });
    k1.queuePending(ms, 1, ' Oars', { send: srv.send });
    await k1.readPlans(ms, {
      read: () => Promise.resolve({ plans: { '01': srv.getRaw(ms, 1) }, emptyRev: srv.EMPTY_REV }),
      send: srv.send,
      deferPendingSave: () => true,
    });
    k1.type(ms, 1, { plan: 'Written.', scenes: [], lines: [], questions: [] }, srv.send, { delayMs: 650 });
    assert.equal(k1.hasUnsaved(ms), false, 'recipe 2: draft equals plan so hasUnsaved is false');
    assert.equal(st.map.size, 0, 'recipe 2: stored entry removed when text equals plan again');
    const k2 = createPlanKeeper({ schedule: clock.schedule, cancel: clock.cancel, storage: st });
    assert.equal(k2.storedPendingEntries(st).length, 0, 'recipe 2: next window sees nothing to recover');
    assert.equal(srv.getRaw(ms, 1).plan, 'Written.', 'recipe 2: deleted letters do not come back');
  }

  // Later point: typed in the box AFTER read while saves fail, then window shut -> recovered cleanly (or conflict if disk changed)
  {
    const st = makeMemStorage();
    const ms = 'ms-after-read';
    srv.otherWrite(ms, 1, 'Initial.');
    const k1 = createPlanKeeper({ schedule: clock.schedule, cancel: clock.cancel, storage: st });
    await k1.readPlans(ms, {
      read: () => Promise.resolve({ plans: { '01': srv.getRaw(ms, 1) }, emptyRev: srv.EMPTY_REV }),
      send: srv.send,
    });
    const failPutP = k1.edit(ms, 1, { plan: 'Initial. Typed after read.', scenes: [], lines: [], questions: [] }, srv.send);
    srv.deliver(0, '500');
    await failPutP;
    assert.equal(st.map.size, 1, 'post-read edit stays in storage while saves fail');

    // Case A: disk still at same rev -> recovered through ordinary save
    const k2 = createPlanKeeper({ schedule: clock.schedule, cancel: clock.cancel, storage: st });
    const entriesA = k2.storedPendingEntries(st);
    assert.equal(entriesA.length, 1);
    const resA = await k2.recoverStoredPending(entriesA[0].key, { api: apiFor(ms, 1), local: st });
    assert.equal(resA.how, 'sent', 'post-read failed save recovered cleanly when rev matches');
    assert.equal(srv.getRaw(ms, 1).plan, 'Initial. Typed after read.');
    assert.equal(st.map.size, 0, 'storage cleared once saved');

    // Case B: disk moved to another rev before recovery -> ordinary conflict (Keep mine / Use other), nothing overwritten
    const stB = makeMemStorage();
    const msB = 'ms-after-conflict';
    srv.otherWrite(msB, 1, 'Original.');
    const kB1 = createPlanKeeper({ schedule: clock.schedule, cancel: clock.cancel, storage: stB });
    await kB1.readPlans(msB, {
      read: () => Promise.resolve({ plans: { '01': srv.getRaw(msB, 1) }, emptyRev: srv.EMPTY_REV }),
      send: srv.send,
    });
    const failB = kB1.edit(msB, 1, { plan: 'My offline edit.', scenes: [], lines: [], questions: [] }, srv.send);
    srv.deliver(0, '500');
    await failB;
    srv.otherWrite(msB, 1, 'Changed elsewhere.');
    const kB2 = createPlanKeeper({ schedule: clock.schedule, cancel: clock.cancel, storage: stB });
    const entriesB = kB2.storedPendingEntries(stB);
    assert.equal(entriesB.length, 1);
    const resB = await kB2.recoverStoredPending(entriesB[0].key, { api: apiFor(msB, 1), local: stB });
    assert.equal(resB.how, 'refused', 'different rev on disk surfaces conflict');
    assert.ok(kB2.conflictOf(msB, 1), 'ordinary conflict available for Keep mine / Use other');
    assert.equal(kB2.planOf(msB, 1).plan, 'My offline edit.', 'local edit preserved without appending');
    assert.equal(srv.getRaw(msB, 1).plan, 'Changed elsewhere.', 'other window edit not overwritten');
    kB2.useOther(msB, 1);
    assert.equal(stB.map.size, 0, 'Use other clears stored entry');
  }
});

console.log(`${passed + failed} checks, failed: ${failed}`);
process.exit(failed ? 1 : 0);
