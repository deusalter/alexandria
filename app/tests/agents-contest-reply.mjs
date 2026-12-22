#!/usr/bin/env node
// Server & SSE tests for live replies when contesting a discovery.
// Exercises the real HTTP routes, connections orchestrator, judge JSON field streamer,
// privacy exclusions, outbound ledger, abort handling, and archive change broadcast
// using a stand-in agent via setConversationRunner (zero live CLI calls).

import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';

import { startServer } from '../server/index.mjs';
import { ensureArchiveLayout } from '../server/archive.mjs';
import { atomicWriteJson } from '../server/fs-atomic.mjs';
import { resetConversationRunner, setConversationRunner } from '../server/agents/cli.mjs';
import { setExclusion } from '../server/memory/privacy.mjs';
import { createJsonFieldStreamer } from '../server/connections/judge.mjs';
import { getDiscovery, saveDiscovery, updateDiscoverySettings } from '../server/connections/store.mjs';
import { resetConnectionsTestHooks, setConnectionsTestHooks } from '../server/routes/connections.mjs';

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
  return textId;
}

function authedFetch(server, url, init = {}) {
  const headers = { ...(init.headers || {}), 'X-Alexandria-Token': server.token };
  return fetch(url, { ...init, headers });
}

function parseSse(raw) {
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

async function readOutbound(archiveDir) {
  const raw = await fs.readFile(path.join(archiveDir, 'privacy', 'outbound.jsonl'), 'utf8').catch(() => '');
  return raw.split(/\r?\n/).filter((l) => l.trim()).map((l) => JSON.parse(l));
}

async function run() {
  // 1. Incremental JSON string-field streamer unit tests
  await check('createJsonFieldStreamer extracts clean prose incrementally across escapes, orderings, and fences', async () => {
    const runChunks = (chunks) => {
      const out = [];
      const feed = createJsonFieldStreamer('text', (d) => out.push(d));
      for (const c of chunks) feed(c);
      return out.join('');
    };

    assert.equal(
      runChunks(['{"stance":"def', 'end","te', 'xt":"Browne\\u20', '19s urns and \\"farms\\"\\nstill hold."}']),
      'Browne’s urns and "farms"\nstill hold.'
    );
    assert.equal(
      runChunks(['```json\n{"text": "You are right, these differ.", "stance": "concede"}\n```']),
      'You are right, these differ.'
    );
    assert.equal(
      runChunks(['{"notes": ["a", "b"], "nested": {"text": "ignore me"}, "text": "Only top level."}']),
      'Only top level.'
    );
    assert.equal(
      runChunks(['Plain non-JSON chatter without braces']),
      ''
    );
  });

  const tmpDir = await fs.mkdtemp(path.join(os.tmpdir(), 'alex-contest-reply-'));
  let srv = null;

  try {
    await ensureArchiveLayout(tmpDir);
    await writeBook(tmpDir, {
      id: 'w-urns',
      title: 'Hydriotaphia',
      author: 'Thomas Browne',
      year: 1658,
      blocks: [
        'In vain we hope to be known by open conservatories when clay urns buried in quiet obscurity outlast every marble mausoleum and outlive the names they guard.',
      ],
    });
    await writeBook(tmpDir, {
      id: 'w-walden',
      title: 'Walden',
      author: 'Henry David Thoreau',
      year: 1854,
      blocks: [
        'I see young men encumbered by inherited farms, houses, barns, cattle, and farming tools; for these are more easily acquired than got rid of.',
      ],
    });
    await updateDiscoverySettings(tmpDir, { mode: 'ask', ceiling: 20 });

    const makeDiscovery = async (agent, title) => saveDiscovery(tmpDir, {
      agent,
      title,
      kind: 'argument',
      thesis: 'Both passages contrast lasting objects with passing human plans.',
      explanation: 'Clay urns outlive famous names while inherited farms outlive living use.',
      strength: 0.82,
      wrongIf: 'This fails if neither passage contrasts durability with use.',
      status: 'new',
      nodes: [
        {
          ref: 't-urns-1:1',
          start: 56,
          end: 120,
          quote: 'clay urns buried in quiet obscurity outlast every marble mausole',
          role: 'Urns outlast monuments',
        },
        {
          ref: 't-walden-1:1',
          start: 6,
          end: 78,
          quote: 'young men encumbered by inherited farms, houses, barns, cattle, and farm',
          role: 'Inherited farms burden heirs',
        },
      ],
      sourceWorks: ['w-urns', 'w-walden'],
      sourceRefs: ['t-urns-1:1', 't-walden-1:1'],
      motifs: [],
      answers: [],
    });

    const dClaude = await makeDiscovery('claude', 'Claude Thought');
    const dCodex = await makeDiscovery('codex', 'Codex Thought');
    const dAgy = await makeDiscovery('antigravity', 'Antigravity Thought');

    let runnerImpl = async ({ agent, onDelta }) => {
      const payload = JSON.stringify({
        stance: 'concede',
        text: `You are right that ${agent} stretched the parallel between urns and farms too far.`,
      });
      // Emit in small chunks so SSE streaming is genuinely exercised
      for (let i = 0; i < payload.length; i += 12) {
        onDelta(payload.slice(i, i + 12));
        await new Promise((r) => setTimeout(r, 5));
      }
      return payload;
    };

    const calls = [];
    setConnectionsTestHooks({ powerProbe: async () => ({ onBattery: false, source: 'ac' }) });
    setConversationRunner(async (opts) => {
      calls.push({ agent: opts.agent, useMcp: opts.useMcp, prompt: opts.prompt });
      return runnerImpl(opts);
    });

    srv = await startServer({ archiveDir: tmpDir, port: 0 });
    const base = `http://${srv.host}:${srv.port}`;

    // 2. Settings advertises all three isolated answer agents while keeping supportedAgents intact
    await check('GET /api/discoveries/settings lists all three agents in answerAgents', async () => {
      const res = await authedFetch(srv, `${base}/api/discoveries/settings`);
      assert.equal(res.status, 200);
      const body = await res.json();
      assert.deepEqual(body.supportedAgents, ['claude']);
      assert.deepEqual(body.answerAgents, ['claude', 'codex', 'antigravity']);
    });

    // 3. Each agent (claude, codex, antigravity) streams a live signed reply for its own discovery,
    //    preserves the person's verbatim words, logs privacy/outbound.jsonl, and broadcasts /api/events
    await check('all three agents stream signed contest replies over SSE, preserve verbatim objection, log outbound, and broadcast change', async () => {
      // Listen to /api/events to confirm broadcastArchiveChange fires on /answer
      const evAc = new AbortController();
      const evRes = await authedFetch(srv, `${base}/api/events`, {
        headers: { Accept: 'text/event-stream' },
        signal: evAc.signal,
      });
      assert.equal(evRes.status, 200);
      const evReader = evRes.body.getReader();
      const evDec = new TextDecoder();
      let evBuf = '';
      const readUntilChange = async (targetId) => {
        const deadline = Date.now() + 4000;
        while (Date.now() < deadline) {
          if (evBuf.includes(`"id":"${targetId}"`) && evBuf.includes('event: change')) return true;
          const { value, done } = await Promise.race([
            evReader.read(),
            new Promise((r) => setTimeout(() => r({ value: null, done: false }), 150)),
          ]);
          if (done) break;
          if (value) evBuf += evDec.decode(value, { stream: true });
        }
        return evBuf.includes(`"id":"${targetId}"`) && evBuf.includes('event: change');
      };

      try {
        for (const [disc, expectedAgent] of [
          [dClaude, 'claude'],
          [dCodex, 'codex'],
          [dAgy, 'antigravity'],
        ]) {
          const verbatim = `  My exact objection  for ${expectedAgent}.\nSecond line stays verbatim!`;
          const vRes = await authedFetch(srv, `${base}/api/discoveries/${disc.id}/verdict`, {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ verdict: 'contested', reason: verbatim }),
          });
          assert.equal(vRes.status, 200);

          // Reset event buffer after verdict so we verify /answer itself broadcasts
          evBuf = '';

          const ansRes = await authedFetch(srv, `${base}/api/discoveries/${disc.id}/answer`, {
            method: 'POST',
            headers: {
              'Content-Type': 'application/json',
              Accept: 'text/event-stream',
            },
            body: JSON.stringify({ agent: expectedAgent }),
          });
          assert.equal(ansRes.status, 200);
          assert.match(ansRes.headers.get('content-type') || '', /text\/event-stream/i);

          const events = parseSse(await ansRes.text());
          assert.equal(events[0].event, 'started');
          assert.equal(events[0].data.agent, expectedAgent);

          const deltas = events.filter((e) => e.event === 'delta').map((e) => e.data.text);
          assert.ok(deltas.length >= 2, `Expected streamed prose deltas for ${expectedAgent}, got ${deltas.length}`);
          const streamed = deltas.join('');
          assert.ok(!streamed.includes('"stance"'), `Raw JSON leaked into streamed deltas: ${streamed}`);
          assert.equal(streamed, `You are right that ${expectedAgent} stretched the parallel between urns and farms too far.`);

          const doneEv = events.at(-1);
          assert.equal(doneEv.event, 'done');
          assert.equal(doneEv.data.ok, true);
          assert.equal(doneEv.data.answer.agent, expectedAgent);
          assert.equal(doneEv.data.answer.stance, 'concede');
          assert.equal(doneEv.data.discovery.response.text, verbatim);

          const onDisk = await getDiscovery(tmpDir, disc.id);
          assert.equal(onDisk.response.text, verbatim, 'Person words were modified on disk');
          assert.equal(onDisk.answers.length, 1);
          assert.equal(onDisk.answers[0].agent, expectedAgent);
          assert.equal(onDisk.answers[0].text, streamed);

          assert.equal(await readUntilChange(disc.id), true, `Missing /api/events broadcast for ${disc.id} answer`);
        }

        // Every stand-in call ran with useMcp: false
        assert.equal(calls.length, 3);
        assert.ok(calls.every((c) => c.useMcp === false), 'Contest answers must run with useMcp: false');

        // Outbound ledger recorded all 3 contest answers
        const outbound = await readOutbound(tmpDir);
        const contestLogs = outbound.filter((r) => r.purpose === 'discovery-contest-answer');
        assert.equal(contestLogs.length, 3);
        assert.deepEqual(contestLogs.map((r) => r.agent), ['claude', 'codex', 'antigravity']);
      } finally {
        evAc.abort();
        await evReader.cancel().catch(() => {});
      }
    });

    // 4. Only the agent that made the discovery may answer it; wrong agent is refused with 400
    await check('requesting a different agent than the one that made the discovery returns 400 with zero calls', async () => {
      const callsBefore = calls.length;
      const res = await authedFetch(srv, `${base}/api/discoveries/${dCodex.id}/answer`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Accept: 'text/event-stream' },
        body: JSON.stringify({ agent: 'claude' }),
      });
      assert.equal(res.status, 400);
      assert.equal(calls.length, callsBefore);
    });

    // 5. Concurrent answer requests return 409, and client abort cancels the stand-in agent without saving
    await check('concurrent request returns 409 and client disconnect aborts the stand-in agent cleanly', async () => {
      const dAbort = await makeDiscovery('codex', 'Abortable Thought');
      const verbatim = 'Keep this exact line while stopping.';
      await authedFetch(srv, `${base}/api/discoveries/${dAbort.id}/verdict`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ verdict: 'contested', reason: verbatim }),
      });

      let runnerAborted = false;
      let startedResolve;
      const started = new Promise((r) => { startedResolve = r; });

      runnerImpl = async ({ signal, onDelta }) => {
        onDelta('{"stance":"defend","text":"Starting a reply ');
        startedResolve();
        return new Promise((resolve, reject) => {
          signal.addEventListener('abort', () => {
            runnerAborted = true;
            const err = new Error('Stopped');
            err.aborted = true;
            reject(err);
          }, { once: true });
        });
      };

      const reqAc = new AbortController();
      const firstFetch = authedFetch(srv, `${base}/api/discoveries/${dAbort.id}/answer`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Accept: 'text/event-stream' },
        body: JSON.stringify({ agent: 'codex' }),
        signal: reqAc.signal,
      }).catch(() => null);

      await started;

      // Second concurrent request must be refused with 409
      const dupRes = await authedFetch(srv, `${base}/api/discoveries/${dAbort.id}/answer`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Accept: 'text/event-stream' },
        body: JSON.stringify({ agent: 'codex' }),
      });
      assert.equal(dupRes.status, 409);

      // Abort the first stream -> stand-in agent signal must abort and nothing saved
      reqAc.abort();
      await firstFetch;
      const deadline = Date.now() + 3000;
      while (!runnerAborted && Date.now() < deadline) {
        await new Promise((r) => setTimeout(r, 20));
      }
      assert.equal(runnerAborted, true, 'Client disconnect did not abort stand-in agent');

      const afterAbort = await getDiscovery(tmpDir, dAbort.id);
      assert.equal(afterAbort.answers.length, 0, 'Aborted reply must not be saved');
      assert.equal(afterAbort.response.text, verbatim, 'Person words must remain intact after abort');
    });

    // 6. Plain JSON caller remains backwards-compatible and excludes private books with 0 calls
    await check('JSON mode works cleanly and privacy exclusions block contest answers with zero calls', async () => {
      const dJson = await makeDiscovery('antigravity', 'JSON Backcompat Thought');
      await authedFetch(srv, `${base}/api/discoveries/${dJson.id}/verdict`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ verdict: 'contested', reason: 'Still unconvinced.' }),
      });

      runnerImpl = async () => JSON.stringify({
        stance: 'defend',
        text: 'Both passages turn on how kept property outlives its living purpose.',
      });

      const jsonRes = await authedFetch(srv, `${base}/api/discoveries/${dJson.id}/answer`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Accept: 'application/json' },
        body: JSON.stringify({}),
      });
      assert.equal(jsonRes.status, 200);
      const jsonBody = await jsonRes.json();
      assert.equal(jsonBody.ok, true);
      assert.equal(jsonBody.answer.agent, 'antigravity');

      // Now exclude w-urns and confirm 0 calls and 0 new outbound records
      await setExclusion(tmpDir, 'w-urns', true, { label: 'Hydriotaphia' });
      const callsBefore = calls.length;
      const outBefore = (await readOutbound(tmpDir)).length;
      const blockedRes = await authedFetch(srv, `${base}/api/discoveries/${dJson.id}/answer`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Accept: 'text/event-stream' },
        body: JSON.stringify({}),
      });
      assert.equal(blockedRes.status, 200);
      const blockedEvents = parseSse(await blockedRes.text());
      assert.equal(blockedEvents.at(-1).event, 'done');
      assert.equal(blockedEvents.at(-1).data.blocked, true);
      assert.equal(calls.length, callsBefore);
      assert.equal((await readOutbound(tmpDir)).length, outBefore);
    });
  } finally {
    resetConversationRunner();
    resetConnectionsTestHooks();
    if (srv) await srv.close().catch(() => {});
    await fs.rm(tmpDir, { recursive: true, force: true }).catch(() => {});
  }

  console.log(`failed: ${failed}`);
  process.exitCode = failed === 0 ? 0 : 1;
}

run().catch((err) => {
  console.error(err);
  resetConversationRunner();
  resetConnectionsTestHooks();
  process.exitCode = 1;
});
