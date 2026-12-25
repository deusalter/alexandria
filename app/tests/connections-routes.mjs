#!/usr/bin/env node
// HTTP routes, SSE streaming, background scheduler guards, and corpus/graph integration test suite
// for Alexandria connections. Uses injected test hooks (zero live CLI calls in npm test) and an
// ephemeral free port (port: 0) with a temporary archive.

import { A_LOOK } from '../server/connections/reads.mjs';
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { monitorEventLoopDelay } from 'node:perf_hooks';
import { fileURLToPath } from 'node:url';

import { startServer } from '../server/index.mjs';
import { closeArchiveIndex, ensureArchiveLayout, loadArchive } from '../server/archive.mjs';
import { withArchiveIndex } from '../server/index-db.mjs';
import { buildCorpusData } from '../server/corpus.mjs';
import { buildRealGraph } from '../server/graph-real.mjs';
import { atomicWriteFile, atomicWriteJson } from '../server/fs-atomic.mjs';
import { setExclusion } from '../server/memory/privacy.mjs';
import { createDiscoveryScheduler } from '../server/connections/scheduler.mjs';
import { lookForDiscovery } from '../server/connections/index.mjs';
import { updateDiscoverySettings } from '../server/connections/store.mjs';
import {
  resetConnectionsTestHooks,
  setConnectionsTestHooks,
} from '../server/routes/connections.mjs';

let failed = 0;

async function check(name, fn) {
  try {
    await fn();
    console.log(`PASS: ${name}`);
  } catch (err) {
    failed += 1;
    const msg = err && err.message ? err.message.replace(/\s+/g, ' ').trim() : String(err);
    console.log(`FAIL: ${name} — ${msg}`);
  }
}

async function writeBook(archiveDir, { id, title, author, year, blocks }) {
  const bookDir = path.join(archiveDir, 'books', id);
  const textId = `t-${id.replace(/^w-/, '')}-1`;
  await atomicWriteJson(path.join(bookDir, 'text', '001.json'), {
    id: textId,
    workId: id,
    n: 1,
    title: 'Chapter I',
    short: 'Chapter I',
    label: 'Chapter I',
    form: 'prose',
    blocks: blocks.map((text, idx) => ({ id: `${textId}:${idx + 1}`, n: idx + 1, kind: 'p', text })),
    footnotes: [],
  });
  await atomicWriteJson(path.join(bookDir, 'meta.json'), {
    id,
    title,
    short: title,
    author,
    year,
    acquired: '2026-12-21',
    textIds: [textId],
  });
}

const writeNote = (archiveDir, name, text) => atomicWriteFile(path.join(archiveDir, 'memory', 'notes', name), `${text}\n`, 'utf8');

function authedFetch(server, url, init = {}) {
  const headers = { ...(init.headers || {}), 'X-Alexandria-Token': server.token };
  return fetch(url, { ...init, headers });
}

function parseSseEvents(raw) {
  const events = [];
  for (const chunk of String(raw || '').split(/\r?\n\r?\n/)) {
    if (!chunk.trim()) continue;
    let event = 'message';
    const dataLines = [];
    for (const line of chunk.split(/\r?\n/)) {
      if (line.startsWith('event:')) event = line.slice(6).trim();
      else if (line.startsWith('data:')) dataLines.push(line.slice(5).trim());
    }
    if (dataLines.length) {
      events.push({ event, data: JSON.parse(dataLines.join('\n')) });
    }
  }
  return events;
}

async function run() {
  const tmpEmpty = await fs.mkdtemp(path.join(os.tmpdir(), 'alex-routes-empty-'));
  const tmpArch = await fs.mkdtemp(path.join(os.tmpdir(), 'alex-routes-arch-'));
  const tmpHttp = await fs.mkdtemp(path.join(os.tmpdir(), 'alex-routes-http-'));
  let srv = null;

  try {
    // 1. Scheduler guards: strictly off by default, never on battery, never while typing, honors perDay & ceiling
    await check('scheduler stays off by default, pauses on battery and while typing, and runs cleanly when idle on AC', async () => {
      await ensureArchiveLayout(tmpArch);
      await writeBook(tmpArch, {
        id: 'w-urns',
        title: 'Hydriotaphia',
        author: 'Thomas Browne',
        year: 1658,
        blocks: [
          'In vain we hope to be known by open conservatories when clay urns buried in quiet obscurity outlast every marble mausoleum and outlive the names they guard.',
        ],
      });
      await writeBook(tmpArch, {
        id: 'w-walden',
        title: 'Walden',
        author: 'Henry David Thoreau',
        year: 1854,
        blocks: [
          'I see young men encumbered by inherited farms, houses, barns, cattle, and farming tools; for these are more easily acquired than got rid of.',
        ],
      });

      // Unasked, a look begins with something of yours: books nobody has touched spend nothing.
      await writeNote(tmpArch, 'cups.md', 'Of all the cups my grandmother left us, the plain cup nobody admired is the only one still whole, because nobody took it down to show it.');

      let now = 1_700_000_000_000;
      let onBattery = false;
      let runnerCalls = 0;

      const sched = createDiscoveryScheduler({
        archiveDir: tmpArch,
        nowFn: () => now,
        dateFn: () => '2026-12-21',
        powerProbe: async () => ({ onBattery, source: onBattery ? 'battery' : 'ac' }),
        runner: async ({ prompt }) => {
          runnerCalls += 1;
          if (prompt.includes('Say what to search the rest of the library for')) {
            return JSON.stringify({ idea: true, same: ['Clay urns buried in obscurity outlast every marble mausoleum.'], against: ['What is remembered lasts longest.'], recalled: [] });
          }
          return JSON.stringify({
            choice: Number(prompt.slice(0, prompt.indexOf('In vain we hope')).match(/\n\[(\d+)\] /g).at(-1).match(/\d+/)[0]),
            relation: 'agrees',
            fit: 88,
            title: 'Plain Things Outlast Proud Ones',
            kind: 'echo',
            thesis: 'What nobody admires is left alone, and so it lasts.',
            explanation: 'The note keeps a cup that nobody admired. Browne has clay urns outlast every marble mausoleum for the same reason.',
            wrongIf: 'This fails if Browne praised marble mausoleums over buried clay vessels.',
            leftQuote: 'the plain cup nobody admired is the only one still whole',
            leftRole: 'the plain case',
            rightQuote: 'clay urns buried in quiet obscurity outlast every marble mausoleum',
            rightRole: 'the old one',
          });
        },
      });

      // Strictly OFF by default
      const tOff = await sched.tick();
      assert.equal(tOff.ran, false);
      assert.match(tOff.skippedReason, /off/i);
      assert.equal(runnerCalls, 0);

      // Enable daily mode (perDay: 1, ceiling: 5, idleSeconds: 60)
      await updateDiscoverySettings(tmpArch, { mode: 'daily', perDay: 1, ceiling: 5, idleSeconds: 60 }, { date: '2026-12-21' });

      // Turned on, but without a yes to what is sent -> paused!
      now += 120_000;
      assert.match((await sched.tick()).skippedReason, /not said yes/i);
      assert.equal(runnerCalls, 0);
      await updateDiscoverySettings(tmpArch, { yes: { agent: 'claude', ...A_LOOK } });

      // Active / typing (0s elapsed < 60s) -> paused!
      sched.recordActivity(now);
      const tTyping = await sched.tick();
      assert.equal(tTyping.ran, false);
      assert.match(tTyping.skippedReason, /typing|active/i);
      assert.equal(runnerCalls, 0);

      // Idle (120s elapsed) but on battery -> paused!
      now += 120_000;
      onBattery = true;
      const tBatt = await sched.tick();
      assert.equal(tBatt.ran, false);
      assert.match(tBatt.skippedReason, /battery/i);
      assert.equal(runnerCalls, 0);

      // Idle + AC -> concurrent tick() calls stay strictly single-flight and find 1 discovery!
      onBattery = false;
      const [tRunA, tRunB] = await Promise.all([sched.tick(), sched.tick()]);
      const ranCount = [tRunA, tRunB].filter((x) => x.ran).length;
      assert.equal(ranCount, 1, `Expected single-flight tick(), got ${ranCount} runs`);
      const tRun = tRunA.ran ? tRunA : tRunB;
      assert.equal(tRun.result.status, 'found');
      assert.equal(runnerCalls, 2);

      // Daily target (perDay: 1) reached -> next tick pauses!
      const tTarget = await sched.tick();
      assert.equal(tTarget.ran, false);
      assert.match(tTarget.skippedReason, /target/i);
      assert.equal(runnerCalls, 2);

      sched.stop();
    });

    // 2. Empty archive HTTP API returns clean empty collections & rejects unauthenticated requests
    await check('HTTP routes handle an empty archive cleanly with mode off and zero discoveries', async () => {
      await ensureArchiveLayout(tmpEmpty);
      setConnectionsTestHooks({ powerProbe: async () => ({ onBattery: false, source: 'ac' }) });
      srv = await startServer({ archiveDir: tmpEmpty, port: 0 });
      const base = `http://${srv.host}:${srv.port}`;

      const unauth = await fetch(`${base}/api/discoveries`);
      assert.ok(unauth.status === 401 || unauth.status === 403, `Expected unauthenticated /api/discoveries rejected, got ${unauth.status}`);

      const listRes = await authedFetch(srv, `${base}/api/discoveries`);
      assert.equal(listRes.status, 200);
      const listBody = await listRes.json();
      assert.deepEqual(listBody.items, []);
      assert.deepEqual(listBody.counts, { new: 0, kept: 0, contested: 0, dismissed: 0 });

      const setRes = await authedFetch(srv, `${base}/api/discoveries/settings`);
      assert.equal(setRes.status, 200);
      const setBody = await setRes.json();
      assert.equal(setBody.mode, 'off');
      assert.deepEqual(setBody.supportedAgents, ['claude']);

      await srv.close();
      srv = null;
    });

    // 3. Full HTTP + SSE + book-level/single-book between + mode-off + verdict + contest answer + corpus/graph edge.discovery + restart persistence
    await check('HTTP routes stream looking/found/none SSE, persist verdicts across restarts, and emit edge.discovery on graph links', async () => {
      await ensureArchiveLayout(tmpHttp);
      await writeBook(tmpHttp, {
        id: 'w-urns',
        title: 'Hydriotaphia',
        author: 'Thomas Browne',
        year: 1658,
        blocks: [
          'In vain we hope to be known by open conservatories when clay urns buried in quiet obscurity outlast every marble mausoleum and outlive the names they guard.',
          'Quiet sepulchral ashes endure far longer than gilded inscriptions above the marble porch.',
        ],
      });
      await writeBook(tmpHttp, {
        id: 'w-walden',
        title: 'Walden',
        author: 'Henry David Thoreau',
        year: 1854,
        blocks: [
          'I see young men encumbered by inherited farms, houses, barns, cattle, and farming tools; for these are more easily acquired than got rid of.',
          'The artisan builds clever machinery only to find the tool rules every waking hour of his life.',
        ],
      });
      await writeBook(tmpHttp, {
        id: 'w-private',
        title: 'Secret Diary',
        author: 'Confidential',
        year: 1940,
        blocks: ['Confidential personal notes on clay urns and inherited houses that must never be sent.'],
      });
      await setExclusion(tmpHttp, 'w-private', true, { label: 'Secret Diary' });

      let refuseMode = false;
      let runnerCalls = 0;
      setConnectionsTestHooks({
        powerProbe: async () => ({ onBattery: false, source: 'ac' }),
        runner: async ({ purpose, candidate }) => {
          runnerCalls += 1;
          if (purpose === 'contest-answer') {
            return JSON.stringify({
              stance: 'defend',
              text: 'Both passages turn directly on how kept objects outlive the living choice that brought them into custody.',
            });
          }
          if (refuseMode) {
            return JSON.stringify({ connect: false, reason: 'No specific connection holds between these two passages.' });
          }
          const urnsOnLeft = candidate.left.text.includes('clay urns');
          if (!candidate.left.text.includes('clay urns') && !candidate.right.text.includes('clay urns')) {
            return JSON.stringify({ connect: false, reason: 'No specific connection holds between these two passages.' });
          }
          return JSON.stringify({
            connect: true,
            title: 'Custody Outlives Living Purpose',
            kind: 'argument',
            thesis: 'Browne’s urns and Thoreau’s farms both show kept things outliving why you kept them.',
            explanation: 'Browne notes clay urns outlasting famous names while Thoreau warns inherited farms become lifelong burdens.',
            strength: 0.84,
            wrongIf: 'This fails if Browne praised stone monuments over buried clay vessels.',
            leftQuote: urnsOnLeft
              ? 'clay urns buried in quiet obscurity outlast every marble mausoleum'
              : 'inherited farms, houses, barns, cattle, and farming tools',
            rightQuote: urnsOnLeft
              ? 'inherited farms, houses, barns, cattle, and farming tools'
              : 'clay urns buried in quiet obscurity outlast every marble mausoleum',
          });
        },
      });

      srv = await startServer({ archiveDir: tmpHttp, port: 0 });
      const base = `http://${srv.host}:${srv.port}`;
      const apiFetch = (url, init) => authedFetch(srv, url, init);

      // Reject bad input on settings & look cleanly with 400
      const badSet = await apiFetch(`${base}/api/discoveries/settings`, {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ mode: 'turbo' }),
      });
      assert.equal(badSet.status, 400);

      const emptyBetween = await apiFetch(`${base}/api/discoveries/look`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ between: [] }),
      });
      assert.equal(emptyBetween.status, 400);

      const sameBetween = await apiFetch(`${base}/api/discoveries/look`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ between: ['w-urns', 'w-urns'] }),
      });
      assert.equal(sameBetween.status, 400);

      // Default mode: 'off' refuses POST /api/discoveries/look honestly with modeOff: true and 0 runner calls!
      const offLook = await apiFetch(`${base}/api/discoveries/look`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ between: ['w-urns', 'w-walden'], agent: 'claude' }),
      });
      assert.equal(offLook.status, 200);
      assert.equal(offLook.headers.get('x-content-type-options'), 'nosniff');
      const offEvents = parseSseEvents(await offLook.text());
      assert.equal(offEvents.at(-1).event, 'none');
      assert.equal(offEvents.at(-1).data.modeOff, true);
      assert.equal(runnerCalls, 0);

      // Turned on without a yes: nothing is sent, and the answer says that you are to be asked
      const onOnly = await apiFetch(`${base}/api/discoveries/settings`, { method: 'PUT', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ mode: 'ask' }) });
      assert.deepEqual((({ asks, reads }) => ({ asks, reads }))(await onOnly.json()), { asks: true, reads: A_LOOK });
      const askLook = await apiFetch(`${base}/api/discoveries/look`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ between: ['w-urns', 'w-walden'], agent: 'claude' }) });
      const asked = parseSseEvents(await askLook.text());
      assert.deepEqual(asked.map((e) => [e.event, e.data.asks]), [['none', true]]);
      assert.equal(runnerCalls, 0);

      // Turn mode to 'ask' via PUT /api/discoveries/settings
      const askSet = await apiFetch(`${base}/api/discoveries/settings`, {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ mode: 'ask', ceiling: 10, yes: { agent: 'claude', ...A_LOOK } }),
      });
      assert.equal(askSet.status, 200);
      assert.equal((await askSet.json()).mode, 'ask');

      // Candidates preview omits excluded book w-private
      const candRes = await apiFetch(`${base}/api/discoveries/candidates`);
      assert.equal(candRes.status, 200);
      const candBody = await candRes.json();
      assert.ok(candBody.candidates.every((c) => !c.left.ref.startsWith('t-private') && !c.right.ref.startsWith('t-private')));

      // Activity endpoint
      const actRes = await apiFetch(`${base}/api/discoveries/activity`, { method: 'POST', body: '{}' });
      assert.equal(actRes.status, 200);
      assert.equal((await actRes.json()).ok, true);

      // SSE look with two BOOK IDs (matching the Discoveries UI picker!) -> looking + found
      const lookRes = await apiFetch(`${base}/api/discoveries/look`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ between: ['w-urns', 'w-walden'], agent: 'claude' }),
      });
      assert.equal(lookRes.status, 200);
      assert.match(lookRes.headers.get('content-type') || '', /text\/event-stream/i);
      const events = parseSseEvents(await lookRes.text());
      assert.equal(events[0].event, 'looking');
      assert.equal(events.at(-1).event, 'found');
      const createdId = events.at(-1).data.discovery.id;
      assert.ok(createdId);

      // SSE look with one BOOK ID (matching UI "Any book" on one side) + honest refusal -> looking + none
      refuseMode = true;
      const oneBookRes = await apiFetch(`${base}/api/discoveries/look`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ between: ['w-urns'], agent: 'claude', maxAttempts: 2 }),
      });
      assert.equal(oneBookRes.status, 200);
      const oneBookEvents = parseSseEvents(await oneBookRes.text());
      assert.equal(oneBookEvents.at(-1).event, 'none');

      // Direct pair honest refusal -> looking + none with exact refusal reason
      const noneRes = await apiFetch(`${base}/api/discoveries/look`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ between: ['t-urns-1:2', 't-walden-1:2'], agent: 'claude' }),
      });
      const noneEvents = parseSseEvents(await noneRes.text());
      assert.equal(noneEvents[0].event, 'looking');
      assert.equal(noneEvents.at(-1).event, 'none');
      assert.match(noneEvents.at(-1).data.reason, /no specific connection/i);

      // Excluded book via single-book or two-book `between` returns blocked: true with zero runner calls
      const callsBeforePriv = runnerCalls;
      const privLookRes = await apiFetch(`${base}/api/discoveries/look`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ between: ['w-private'], agent: 'claude' }),
      });
      const privEvents = parseSseEvents(await privLookRes.text());
      assert.equal(privEvents.at(-1).event, 'none');
      assert.equal(privEvents.at(-1).data.blocked, true);
      assert.equal(runnerCalls, callsBeforePriv);

      // Asking to answer an uncontested discovery returns 400
      const badAns = await apiFetch(`${base}/api/discoveries/${createdId}/answer`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ reason: 'Not contested yet.' }),
      });
      assert.equal(badAns.status, 400);

      // Verdict: contest with exact verbatim reason + answer: true
      const exactObj = 'Thoreau discusses farms and debt, not funerary urns.';
      const vRes = await apiFetch(`${base}/api/discoveries/${createdId}/verdict`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ verdict: 'contested', reason: exactObj, answer: true }),
      });
      assert.equal(vRes.status, 200);
      const vBody = await vRes.json();
      assert.equal(vBody.discovery.status, 'contested');
      assert.equal(vBody.discovery.response.text, exactObj);
      assert.equal(vBody.discovery.answers.length, 1);
      assert.equal(vBody.discovery.answers[0].stance, 'defend');

      // Whoever asks for an answer and goes away at once has asked no agent
      const callsBeforeLeaving = runnerCalls;
      for (const accept of ['text/event-stream', 'application/json']) {
        srv.server.once('request', (req) => req.once('end', () => req.socket.destroy()));
        await assert.rejects(apiFetch(`${base}/api/discoveries/${createdId}/answer`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json', Accept: accept },
          body: JSON.stringify({ reason: exactObj }),
        }));
        await srv.server._waitForMutations();
        assert.equal(runnerCalls, callsBeforeLeaving, `an agent was asked for nobody (${accept})`);
      }

      // Corpus, Real Graph, cached /api/graph, and /api/links carry discovery AND edge.discovery === createdId!
      const corpus = await buildCorpusData(tmpHttp);
      assert.ok(corpus.discoveries.some((d) => d.id === createdId), 'Discovery missing from ALEXANDRIA.discoveries');
      const graph = buildRealGraph(corpus);
      const discEdges = graph.edges.filter((e) => e.discovery === createdId);
      assert.ok(discEdges.length >= 2, `Expected discovery edges carrying edge.discovery=${createdId}, got ${discEdges.length}`);
      assert.ok(discEdges.some((e) => e.kind === 'bridges' && e.why), 'Expected cross-work discovery bridge with why');

      const cachedGraphRes = await apiFetch(`${base}/api/graph`);
      assert.equal(cachedGraphRes.status, 200);
      const cachedGraph = await cachedGraphRes.json();
      assert.ok(cachedGraph.edges.some((e) => e.discovery === createdId), 'Cached /api/graph missing edge.discovery');

      const refLinksRes = await apiFetch(`${base}/api/links?ref=t-urns-1:1`);
      assert.equal(refLinksRes.status, 200);
      const refLinks = await refLinksRes.json();
      assert.ok(refLinks.some((l) => l.discovery === createdId), '/api/links missing discovery id');

      // Dismiss discovery -> graph links, cached /api/graph, /api/links, & real graph omit dismissed discovery!
      await apiFetch(`${base}/api/discoveries/${createdId}/verdict`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ verdict: 'dismissed' }),
      });
      const linksBody = await (await apiFetch(`${base}/api/discoveries/graph-links`)).json();
      assert.ok(!linksBody.links.some((l) => l.discovery === createdId), 'Dismissed discovery still in graph-links');
      const graphAfterDismiss = buildRealGraph(await buildCorpusData(tmpHttp));
      assert.equal(
        graphAfterDismiss.edges.filter((e) => e.discovery === createdId).length,
        0,
        'Dismissed discovery still drew graph edges'
      );
      const cachedAfterDismiss = await (await apiFetch(`${base}/api/graph`)).json();
      assert.equal(
        cachedAfterDismiss.edges.filter((e) => e.discovery === createdId).length,
        0,
        'Cached /api/graph still drew dismissed discovery edges'
      );
      const refLinksAfterDismiss = await (await apiFetch(`${base}/api/links?ref=t-urns-1:1`)).json();
      assert.ok(!refLinksAfterDismiss.some((l) => l.discovery === createdId), '/api/links still returned dismissed discovery');

      // Restart server on same archive -> discovery and status persist!
      await srv.close();
      srv = await startServer({ archiveDir: tmpHttp, port: 0 });
      const base2 = `http://${srv.host}:${srv.port}`;
      const afterRestart = await (await authedFetch(srv, `${base2}/api/discoveries/${createdId}`)).json();
      assert.equal(afterRestart.discovery.status, 'dismissed');
      assert.equal(afterRestart.discovery.response.text, exactObj);
      assert.equal(afterRestart.discovery.answers.length, 1);

      // DELETE moves to trash/discoveries/ instead of hard-deleting
      const delRes = await authedFetch(srv, `${base2}/api/discoveries/${createdId}`, { method: 'DELETE' });
      assert.equal(delRes.status, 200);
      const delBody = await delRes.json();
      await fs.access(path.join(tmpHttp, delBody.trashedTo));
      assert.equal((await authedFetch(srv, `${base2}/api/discoveries/${createdId}`)).status, 404);

      await srv.close();
      srv = null;
    });

    // 4. Regression tests for PR #109 review findings:
    //    - Mid-run typing or battery unplug stops remaining attempts immediately (1 call, not 3)
    //    - Switching mode to Off mid-look stops remaining attempts immediately (both direct & over HTTP SSE)
    //    - Background discovery save broadcasts on /api/events SSE so open tabs refresh without reload
    await check('mid-run typing, battery unplug, and switching Off stop remaining calls immediately and background finds notify /api/events', async () => {
      const regDir = await fs.mkdtemp(path.join(os.tmpdir(), 'alex-routes-reg109-'));
      let regSrv = null;
      try {
        await ensureArchiveLayout(regDir);
        await writeBook(regDir, {
          id: 'w-a',
          title: 'Book Alpha',
          author: 'Author A',
          year: 1850,
          blocks: [
            'In vain we hope to be known by open conservatories when clay urns buried in quiet obscurity outlast every marble mausoleum and outlive the names they guard.',
            'Whoever invokes Prometheus forgets that stolen fire exposes the vanity of the craftsman who mistook heat for permanence and built engines he could not master.',
            'The salt lantern flickered over the unmarked frozen estuary channel while winter fog drifted slowly past the harbour pilings before dawn.',
          ],
        });
        await writeBook(regDir, {
          id: 'w-b',
          title: 'Book Beta',
          author: 'Author B',
          year: 1855,
          blocks: [
            'I see young men encumbered by inherited farms, houses, barns, cattle, and farming tools; for these are more easily acquired than got rid of.',
            'Like Prometheus chained for his own contrivance, the proud artisan builds clever machinery only to discover the machine governs every waking hour of his life.',
            'We watched the salt lantern trembling across the frozen estuary channel in the winter fog where the unmarked pilings vanished beneath the tide.',
          ],
        });
        await writeBook(regDir, {
          id: 'w-c',
          title: 'Book Gamma',
          author: 'Author C',
          year: 1890,
          blocks: [
            'Another coastal chronicle describing stone sea walls, quiet marsh reeds, and winter tides rising along the eastern headland.',
            'Travelers in northern valleys carried brass compasses and dry biscuits along the winding granite ridge above the timberline.',
          ],
        });

        await writeNote(regDir, 'lamps.md', 'A lamp on the water tells the people on shore more than any letter, since somebody has to be there to keep it burning.');
        await writeNote(regDir, 'farm.md', 'My uncle never owned the farm so much as it owned him, and he was at his happiest in the week after it was sold.');

        const noReply = JSON.stringify({ connect: false, reason: 'No.' });

        // 4a. Battery unplug mid-tick stops after call 1 (never runs calls 2 and 3)
        await updateDiscoverySettings(regDir, { mode: 'daily', perDay: 5, ceiling: 50, idleSeconds: 60, yes: { agent: 'claude', ...A_LOOK } }, { date: '2026-12-28' });
        let battery = false;
        let battCalls = 0;
        let fakeNow = 1_700_000_000_000;
        const schedBatt = createDiscoveryScheduler({
          archiveDir: regDir,
          nowFn: () => fakeNow,
          dateFn: () => '2026-12-28',
          powerProbe: () => battery,
          runner: async () => {
            if (++battCalls === 1) battery = true;
            return noReply;
          },
        });
        schedBatt.recordActivity(fakeNow - 200_000);
        await schedBatt.tick();
        assert.equal(battCalls, 1, `Expected battery unplug mid-run to stop after 1 call, got ${battCalls}`);

        // 4b. Typing activity mid-tick aborts & stops after call 1
        battery = false;
        let typeCalls = 0;
        const schedType = createDiscoveryScheduler({
          archiveDir: regDir,
          nowFn: () => fakeNow,
          dateFn: () => '2026-12-28',
          powerProbe: () => false,
          runner: async () => {
            if (++typeCalls === 1) schedType.recordActivity(fakeNow);
            return noReply;
          },
        });
        schedType.recordActivity(fakeNow - 200_000);
        await schedType.tick();
        assert.equal(typeCalls, 1, `Expected typing mid-run to stop after 1 call, got ${typeCalls}`);

        // 4c. Switching mode to Off mid-look stops after call 1 (direct lookForDiscovery)
        await updateDiscoverySettings(regDir, { mode: 'ask', ceiling: 50 }, { date: '2026-12-29' });
        let offCalls = 0;
        const offMidRes = await lookForDiscovery(regDir, {
          date: '2026-12-29',
          maxAttempts: 4,
          runner: async () => {
            if (++offCalls === 1) {
              await updateDiscoverySettings(regDir, { mode: 'off' }, { date: '2026-12-29' });
            }
            return noReply;
          },
        });
        assert.equal(offCalls, 1, `Expected switching mode Off mid-look to stop after 1 call, got ${offCalls}`);
        assert.equal(offMidRes.modeOff, true);

        // 4d. Switching mode Off via HTTP PUT /api/discoveries/settings stops an active SSE look immediately
        //     AND saving a background discovery emits a live SSE `change` event on /api/events!
        let releaseFirstCall = null;
        let markFirstCallEntered = null;
        const firstCallEntered = new Promise((resolve) => { markFirstCallEntered = resolve; });
        let httpCalls = 0;
        let acceptNext = false;
        setConnectionsTestHooks({
          powerProbe: async () => ({ onBattery: false, source: 'ac' }),
          runner: async ({ candidate }) => {
            httpCalls += 1;
            if (acceptNext) {
              const aOnLeft = candidate.left.ref.startsWith('t-a-');
              return JSON.stringify({
                connect: true,
                title: 'Salt Lantern Over Frozen Estuary',
                kind: 'echo',
                thesis: 'Both passages place a trembling salt lantern over the same frozen estuary channel.',
                explanation: 'Both describe the salt lantern flickering over the unmarked frozen estuary channel in winter fog.',
                strength: 0.85,
                wrongIf: 'This fails if neither passage describes a lantern by an estuary.',
                leftQuote: aOnLeft
                  ? 'salt lantern flickered over the unmarked estuary channel'
                  : 'salt lantern trembling across the frozen estuary channel',
                rightQuote: aOnLeft
                  ? 'salt lantern trembling across the frozen estuary channel'
                  : 'salt lantern flickered over the unmarked estuary channel',
              });
            }
            if (httpCalls === 1) {
              await new Promise((resolve) => {
                releaseFirstCall = resolve;
                markFirstCallEntered();
              });
            }
            return noReply;
          },
        });

        regSrv = await startServer({ archiveDir: regDir, port: 0 });
        const base = `http://${regSrv.host}:${regSrv.port}`;
        await authedFetch(regSrv, `${base}/api/discoveries/settings`, {
          method: 'PUT',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ mode: 'ask', ceiling: 50, yes: { agent: 'claude', ...A_LOOK } }),
        });

        const lookPromise = authedFetch(regSrv, `${base}/api/discoveries/look`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ between: ['w-a', 'w-b'], agent: 'claude', maxAttempts: 4 }),
        }).then((r) => r.text());

        // Wait until call 1 enters the runner, then choose Off via HTTP PUT /settings
        let enterTimer;
        try {
          await Promise.race([
            firstCallEntered,
            new Promise((_, reject) => {
              enterTimer = setTimeout(() => reject(new Error('Expected first SSE look call to enter runner within 15s')), 15_000);
              enterTimer.unref();
            }),
          ]);
        } finally {
          clearTimeout(enterTimer);
        }
        assert.ok(releaseFirstCall, 'Expected first SSE look call to enter runner');
        const putOff = await authedFetch(regSrv, `${base}/api/discoveries/settings`, {
          method: 'PUT',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ mode: 'off' }),
        });
        assert.equal(putOff.status, 200);
        releaseFirstCall();
        const sseRaw = await lookPromise;
        const sseEv = parseSseEvents(sseRaw);
        assert.equal(httpCalls, 1, `Expected HTTP PUT Off to stop active SSE look after 1 call, got ${httpCalls}`);
        assert.equal(sseEv.at(-1).event, 'none');
        assert.equal(sseEv.at(-1).data.modeOff, true);

        // Subscribe to /api/events and verify a background discovery save broadcasts a discovery change event!
        const evAc = new AbortController();
        const evRes = await authedFetch(regSrv, `${base}/api/events`, { signal: evAc.signal });
        assert.equal(evRes.status, 200);
        const reader = evRes.body.getReader();
        const dec = new TextDecoder();
        let evBuf = '';
        const readUntil = async (needle, ms = 15_000) => {
          const deadline = Date.now() + ms;
          while (!evBuf.includes(needle) && Date.now() < deadline) {
            const { value, done } = await Promise.race([
              reader.read(),
              new Promise((resolve) => setTimeout(() => resolve({ value: null, done: true }), Math.max(50, deadline - Date.now()))),
            ]);
            if (value) evBuf += dec.decode(value, { stream: true });
            if (done) break;
          }
          return evBuf.includes(needle);
        };
        assert.equal(await readUntil('event: ready'), true, 'Expected ready event from /api/events');

        await authedFetch(regSrv, `${base}/api/discoveries/settings`, {
          method: 'PUT',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ mode: 'ask', ceiling: 50, yes: { agent: 'claude', ...A_LOOK } }),
        });
        acceptNext = true;
        const bgRes = await lookForDiscovery(regDir, {
          between: ['t-a-1:3', 't-b-1:3'],
          runner: async ({ candidate }) => {
            const aOnLeft = candidate.left.ref.startsWith('t-a-');
            return JSON.stringify({
              connect: true,
              title: 'Salt Lantern Over Frozen Estuary',
              kind: 'echo',
              thesis: 'Both passages place a trembling salt lantern over the same frozen estuary channel.',
              explanation: 'Both describe the salt lantern flickering over the unmarked frozen estuary channel in winter fog.',
              strength: 0.85,
              wrongIf: 'This fails if neither passage describes a lantern by an estuary.',
              leftQuote: aOnLeft
                ? 'salt lantern flickered over the unmarked frozen estuary channel'
                : 'salt lantern trembling across the frozen estuary channel',
              rightQuote: aOnLeft
                ? 'salt lantern trembling across the frozen estuary channel'
                : 'salt lantern flickered over the unmarked frozen estuary channel',
            });
          },
        });
        assert.equal(bgRes.status, 'found');
        assert.equal(
          await readUntil('"kind":"discovery"'),
          true,
          `Expected /api/events to broadcast discovery change, got: ${evBuf.slice(0, 300)}`
        );
        evAc.abort();
        await reader.cancel().catch(() => {});
        await regSrv.close();
        regSrv = null;
      } finally {
        resetConnectionsTestHooks();
        if (regSrv) await regSrv.close().catch(() => {});
        await fs.rm(regDir, { recursive: true, force: true }).catch(() => {});
      }
    });

    // 5. Event-loop responsiveness: HTTP /api/health answers continuously without multi-second stalls
    //    while cold candidate generation runs across all 10 starter books.
    await check('server keeps answering /api/health without multi-second stalls during candidate generation on the ten starter books', async () => {
      const devDir = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', 'dev-archive');
      const copyDir = await fs.mkdtemp(path.join(os.tmpdir(), 'alex-yield-resp-'));
      let yieldSrv = null;
      let pinger = null;
      try {
        await fs.cp(devDir, copyDir, {
          recursive: true,
          filter: (src) => !src.includes(`${path.sep}.alexandria`),
        });
        await ensureArchiveLayout(copyDir);
        // Pre-sync the archive's SQLite index before starting the server so cold candidate embeddings
        // run immediately against all 10 starter books without waiting on background cold indexing.
        await loadArchive(copyDir);
        await closeArchiveIndex(copyDir);
        yieldSrv = await startServer({ archiveDir: copyDir, port: 0 });
        const base = `http://${yieldSrv.host}:${yieldSrv.port}`;

        // Complete the server's one-time startup index reconcile so delayed fs.cp watcher
        // events do not confound /api/health latency while cold candidate embeddings run.
        await withArchiveIndex(copyDir, (idx) => idx.sync({ force: true }));
        const primeHealth = await authedFetch(yieldSrv, `${base}/api/health`);
        assert.equal(primeHealth.status, 200);

        const loopDelay = monitorEventLoopDelay({ resolution: 10 });
        loopDelay.enable();

        // Poll /api/health from a separate process so any event-loop freeze on the server is measured directly
        const pingerScript = `
          const url = process.argv[1];
          const token = process.argv[2];
          const latencies = [];
          let stop = false;
          process.stdin.on('data', () => { stop = true; });
          process.stdin.on('end', () => { stop = true; });
          (async () => {
            while (!stop) {
              const t0 = performance.now();
              try {
                const r = await fetch(url, { headers: { 'X-Alexandria-Token': token } });
                if (r.status === 200) {
                  await r.text();
                  latencies.push(Math.round((performance.now() - t0) * 10) / 10);
                }
              } catch {
                break;
              }
              await new Promise((resolve) => setTimeout(resolve, 15));
            }
            process.stdout.write(JSON.stringify(latencies));
          })();
        `;
        pinger = spawn(process.execPath, ['-e', pingerScript, `${base}/api/health`, yieldSrv.token], {
          stdio: ['pipe', 'pipe', 'inherit'],
        });
        let pingerOut = '';
        pinger.stdout.on('data', (chunk) => { pingerOut += chunk.toString('utf8'); });
        await new Promise((r) => setTimeout(r, 40));

        const candResp = await authedFetch(yieldSrv, `${base}/api/discoveries/candidates?limit=40`);
        assert.equal(candResp.status, 200);
        const candBody = await candResp.json();

        pinger.stdin.end('stop\n');
        await new Promise((resolve) => pinger.once('close', resolve));
        pinger = null;
        loopDelay.disable();

        const latencies = JSON.parse(pingerOut || '[]');
        const sorted = [...latencies].sort((a, b) => a - b);
        const maxHealthMs = sorted.length ? sorted[sorted.length - 1] : Infinity;
        const p95HealthMs = sorted.length ? sorted[Math.floor(sorted.length * 0.95)] : Infinity;
        const loopMaxMs = Math.round(loopDelay.max / 1e6);

        assert.ok((candBody.candidates?.length || 0) >= 20, `Expected >= 20 candidates on starter books, got ${candBody.candidates?.length}`);
        assert.ok(latencies.length >= 10, `Expected >= 10 /api/health responses during candidate run, got ${latencies.length}`);
        assert.ok(
          maxHealthMs < 800,
          `Expected /api/health max latency < 800ms during candidate run, got ${maxHealthMs}ms (p95=${p95HealthMs}ms, loopMax=${loopMaxMs}ms, pings=${latencies.length})`
        );
        assert.ok(
          loopMaxMs < 600,
          `Expected server event-loop max stall < 600ms during candidate run, got ${loopMaxMs}ms`
        );
      } finally {
        if (pinger) {
          try { pinger.kill(); } catch {}
        }
        if (yieldSrv) await yieldSrv.close().catch(() => {});
        await fs.rm(copyDir, { recursive: true, force: true }).catch(() => {});
      }
    });
  } finally {
    resetConnectionsTestHooks();
    if (srv) await srv.close().catch(() => {});
    await fs.rm(tmpEmpty, { recursive: true, force: true }).catch(() => {});
    await fs.rm(tmpArch, { recursive: true, force: true }).catch(() => {});
    await fs.rm(tmpHttp, { recursive: true, force: true }).catch(() => {});
  }

  console.log(`failed: ${failed}`);
  process.exitCode = failed === 0 ? 0 : 1;
}

run().catch((err) => {
  console.error(err);
  failed += 1;
  console.log(`failed: ${failed}`);
  process.exitCode = 1;
});
