// Randomized property test for ui/studio/plan-keeper.js without a browser.
// Runs 3,000 fixed-seed rounds with random out-of-order server responses (200, 409, 500),
// an independent writer in another window, visits/departures, focused fields, and conflict choices.
// Invariant: at most one save is ever in flight per chapter, no text typed last is lost unless
// the person chose "Use other version", and no other-window text is overwritten without first
// being shown in a conflict and explicitly replaced via "Keep mine" against that exact revision.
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

function makeFakeServer(rng) {
  const EMPTY_REV = 'rev-empty';
  let revSeq = 1;
  const store = new Map(); // key -> { plan, status, scenes, lines, questions, file, rev, writtenBy: 'local'|'other' }
  const pending = []; // { key, payload, resolve, reject, kind }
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
    // Golden concurrency invariant: AT MOST ONE save under way per key!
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

await check('5,000 randomized rounds preserve latest typed text and never silently overwrite another window', async () => {
  const rng = mulberry32(20261226);
  const srv = makeFakeServer(rng);
  const keeper = createPlanKeeper();
  const books = ['ms-a', 'ms-b'];
  const chapters = [1, 2];

  // Track oracle truth per chapter:
  // - lastTyped: latest plan text typed by user (or null if user explicitly discarded via Use other version or synced)
  // - shownOtherRevs: set of other-window revisions the person actually saw (either via clean read on screen or in a conflict banner)
  // - fieldFocused: whether the chapter's textarea is currently focused on screen
  const oracle = new Map();
  for (const ms of books) {
    keeper.setEmptyRev(ms, srv.EMPTY_REV);
    for (const n of chapters) {
      const k = `${ms}:${n}`;
      const init = srv.getRaw(ms, n);
      keeper.observeRead(ms, n, init, { emptyRev: srv.EMPTY_REV });
      oracle.set(k, { lastTyped: init.plan, planEdited: false, shownOtherRevs: new Set([init.rev]), fieldFocused: false });
    }
  }

  let editCounter = 0;
  let otherCounter = 0;

  const checkedSend = (msId, n, payload) => srv.send(msId, n, payload);

  for (let step = 0; step < 5000; step++) {
    const ms = books[Math.floor(rng() * books.length)];
    const n = chapters[Math.floor(rng() * chapters.length)];
    const k = `${ms}:${n}`;
    const o = oracle.get(k);
    const roll = rng();

    if (roll < 0.26) {
      // User types new plan text (or changes stage/question)
      const kindRoll = rng();
      if (kindRoll < 0.72) {
        const text = `local-${++editCounter}`;
        o.lastTyped = text;
        o.planEdited = true;
        keeper.edit(ms, n, { plan: text }, checkedSend);
      } else if (kindRoll < 0.88) {
        const stages = ['thought', 'planned', 'drafted', 'revised'];
        keeper.edit(ms, n, { status: stages[Math.floor(rng() * stages.length)] }, checkedSend);
      } else {
        keeper.edit(ms, n, (cur) => ({ questions: [...(cur.questions || []).slice(-3), `q-${++editCounter}`] }), checkedSend);
      }
    } else if (roll < 0.48 && srv.pending.length) {
      // Deliver one random in-flight server response (200, 409, or 500)
      const outcome = srv.deliver(null);
      if (outcome?.kind === '200') {
        const targetO = oracle.get(outcome.req.key);
        if (outcome.prevServer.writtenBy === 'other') {
          assert.ok(
            targetO.shownOtherRevs.has(outcome.prevServer.rev),
            `step ${step}: silently overwrote unseen other-window rev ${outcome.prevServer.rev} (${outcome.prevServer.plan}) with ${outcome.req.payload.plan}`
          );
        }
        if (outcome.req.payload.plan !== undefined && outcome.req.payload.plan === targetO.lastTyped) {
          targetO.planEdited = false;
        } else if (outcome.req.payload.plan === undefined && !targetO.planEdited && targetO.shownOtherRevs.has(outcome.prevServer.rev)) {
          // Stage/question-only resolution preserved the already-shown server plan text
          targetO.lastTyped = outcome.nextServer.plan;
        }
      }
      await Promise.resolve();
      await Promise.resolve();
      const cNow = keeper.conflictOf(outcome.req.msId, outcome.req.n);
      if (cNow) oracle.get(outcome.req.key).shownOtherRevs.add(cNow.serverRev);
    } else if (roll < 0.62) {
      // Independent writer in another window saves new text on server
      srv.otherWrite(ms, n, `other-${++otherCounter}`);
    } else if (roll < 0.74) {
      // Reload / background GET /plans read (with random fieldFocused)
      const cur = srv.getRaw(ms, n);
      const focused = rng() < 0.5;
      o.fieldFocused = focused;
      const res = keeper.observeRead(ms, n, cur, { emptyRev: srv.EMPTY_REV, fieldFocused: focused, send: checkedSend });
      if (res.adopted) {
        o.lastTyped = cur.plan;
        o.planEdited = false;
        o.shownOtherRevs.add(cur.rev);
      }
      if (res.promotedConflict) {
        const c = keeper.conflictOf(ms, n);
        if (c) o.shownOtherRevs.add(c.serverRev);
      }
    } else if (roll < 0.86) {
      // If conflict is visible, person chooses Keep mine or Use other version
      const c = keeper.conflictOf(ms, n);
      if (c && !c.resolving) {
        o.shownOtherRevs.add(c.serverRev);
        if (rng() < 0.65) {
          keeper.keepMine(ms, n, checkedSend);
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
      // Leave and return to manuscript (simulate new Home mount observing current server state)
      o.fieldFocused = false;
      const cur = srv.getRaw(ms, n);
      const res = keeper.observeRead(ms, n, cur, { emptyRev: srv.EMPTY_REV, fieldFocused: false, send: checkedSend });
      if (res.adopted) {
        o.lastTyped = cur.plan;
        o.planEdited = false;
        o.shownOtherRevs.add(cur.rev);
      }
      const c = keeper.conflictOf(ms, n);
      if (c) o.shownOtherRevs.add(c.serverRev);
    }

    // Immediate invariant: the field displayed by planOf MUST ALWAYS match o.lastTyped!
    assert.equal(keeper.planOf(ms, n).plan, o.lastTyped, `step ${step}: displayed plan drifted for ${k}`);
  }

  // Quiesce: deliver all pending responses cleanly (no 500s), resolve any remaining conflicts via Keep mine, and verify convergence
  for (let guard = 0; guard < 200; guard++) {
    while (srv.pending.length) {
      const outcome = srv.deliver(0, 'normal');
      if (outcome?.kind === '200') {
        const targetO = oracle.get(outcome.req.key);
        if (outcome.prevServer.writtenBy === 'other') {
          assert.ok(
            targetO.shownOtherRevs.has(outcome.prevServer.rev),
            `quiesce: silently overwrote unseen other-window rev ${outcome.prevServer.rev}`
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
      const c = keeper.conflictOf(outcome.req.msId, outcome.req.n);
      if (c) oracle.get(outcome.req.key).shownOtherRevs.add(c.serverRev);
    }
    let acted = false;
    for (const ms of books) {
      for (const n of chapters) {
        const c = keeper.conflictOf(ms, n);
        if (c && !c.resolving) {
          oracle.get(`${ms}:${n}`).shownOtherRevs.add(c.serverRev);
          keeper.keepMine(ms, n, checkedSend);
          acted = true;
        } else if (keeper.isDirty(ms, n)) {
          keeper.observeRead(ms, n, srv.getRaw(ms, n), { emptyRev: srv.EMPTY_REV, send: checkedSend });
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
      assert.equal(srv.getRaw(ms, n).plan, oracle.get(k).lastTyped, `final server matches last typed for ${k}`);
    }
  }
});

await check('explicit edge cases: focused read never hands over R3, unknown initial rev promotes to conflict, Keep mine blocks Use other while in flight', async () => {
  const rng = mulberry32(42);
  const srv = makeFakeServer(rng);
  const keeper = createPlanKeeper();
  const ms = 'ms-edge';
  keeper.setEmptyRev(ms, srv.EMPTY_REV);
  keeper.observeRead(ms, 2, srv.getRaw(ms, 2), { emptyRev: srv.EMPTY_REV });

  // 1. Conflict + Keep mine commits R2 -> another window writes R3 -> focused read sees R3 -> next edit MUST hit 409, never overwrite R3
  srv.otherWrite(ms, 2, 'Other 1');
  keeper.edit(ms, 2, { plan: 'Local 1' }, srv.send);
  srv.deliver(0, 'normal'); // 409
  await Promise.resolve();
  assert.ok(keeper.conflictOf(ms, 2), 'conflict created');

  keeper.keepMine(ms, 2, srv.send);
  assert.equal(keeper.useOther(ms, 2), null, 'Use other version blocked while Keep mine is in flight');
  srv.deliver(0, 'normal'); // 200 -> commits Local 1 at R2
  await Promise.resolve();
  assert.equal(keeper.conflictOf(ms, 2), null, 'conflict cleared on 200');

  const r3 = srv.otherWrite(ms, 2, 'Independent R3');
  const readRes = keeper.observeRead(ms, 2, r3, { fieldFocused: true });
  assert.equal(readRes.adopted, false, 'focused read never adopts R3 rev');

  keeper.edit(ms, 2, { plan: 'Local continued' }, srv.send);
  const outcome = srv.deliver(0, 'normal');
  await Promise.resolve();
  assert.equal(outcome.kind, '409', 'next save against R2 hits 409 instead of overwriting Independent R3');
  assert.equal(srv.getRaw(ms, 2).plan, 'Independent R3', 'Independent R3 untouched on server');

  // 2. Unknown initial rev (failed GET /plans): edit held unverified, promotes to conflict on verified read
  const keeper2 = createPlanKeeper();
  keeper2.edit('ms-off', 1, { plan: 'Offline text' }, srv.send);
  assert.equal(srv.pending.length, 0, 'nothing sent while baseRev is unknown');
  assert.equal(keeper2.hasUnsaved('ms-off'), true, 'unverified edit keeps hasUnsaved true');
  const remote = srv.otherWrite('ms-off', 1, 'Remote offline');
  const obs = keeper2.observeRead('ms-off', 1, remote, { emptyRev: srv.EMPTY_REV, verified: true, send: srv.send });
  assert.equal(obs.promotedConflict, true, 'verified read promotes unverified edit to conflict');
  assert.equal(keeper2.planOf('ms-off', 1).plan, 'Offline text', 'offline text preserved');
  assert.equal(srv.getRaw('ms-off', 1).plan, 'Remote offline', 'remote text untouched');
});

console.log(`${passed + failed} checks, failed: ${failed}`);
process.exit(failed ? 1 : 0);
