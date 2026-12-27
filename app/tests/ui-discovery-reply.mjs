#!/usr/bin/env node
// UI test: Live reply when contesting a discovery against the real server and a stand-in agent.
// Zero mocked /api/discoveries routes: verifies streaming in place, signing by the agent that
// made the discovery (including Codex), preserving the person's verbatim words across reload,
// and stopping a reply mid-stream.

import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';

import { startServer } from '../server/index.mjs';
import { ensureArchiveLayout } from '../server/archive.mjs';
import { resetConversationRunner, setConversationRunner } from '../server/agents/cli.mjs';
import { getDiscovery, saveDiscovery } from '../server/connections/store.mjs';
import { resetConnectionsTestHooks, setConnectionsTestHooks } from '../server/routes/connections.mjs';
import {
  authenticateContext,
  createRunner,
  createSampleEpub,
  launchBrowser,
} from './ui-harness.mjs';

const runner = createRunner();
const errors = [];
let srv = null;
let tmpArchive = null;
let browser = null;

const must = (ok, what) => {
  if (!ok) throw new Error(what);
};

try {
  setConnectionsTestHooks({ powerProbe: async () => ({ onBattery: false, source: 'ac' }) });

  let runnerImpl = null;
  let runnerCalls = 0;
  setConversationRunner(async (opts) => {
    runnerCalls += 1;
    if (!runnerImpl) throw new Error('Unexpected stand-in agent call.');
    return runnerImpl(opts);
  });

  tmpArchive = await fs.mkdtemp(path.join(os.tmpdir(), 'alex-ui-disc-reply-'));
  await ensureArchiveLayout(tmpArchive);
  const rawSrv = await startServer({ archiveDir: tmpArchive, port: 0 });
  srv = {
    raw: rawSrv,
    archiveDir: tmpArchive,
    baseUrl: `http://${rawSrv.host}:${rawSrv.port}`,
    token: rawSrv.token,
    headers: { 'X-Alexandria-Token': rawSrv.token },
    close: () => rawSrv.close(),
  };
  const second = {
    title: 'Letters from the Salt Marsh',
    author: 'Thomas Aldridge',
    year: '1908',
    chapters: [
      {
        title: 'Letter I. Winter Tides',
        body: [
          'Every coast begins with a benchmark cut into stone above the highest tide.',
          'The surveyors measured twice before trusting a single sounding.',
        ],
      },
    ],
  };

  for (const [file, book] of [
    ['one.epub', undefined],
    ['two.epub', second],
  ]) {
    const res = await fetch(`${srv.baseUrl}/api/import`, {
      method: 'POST',
      headers: { ...srv.headers, 'Content-Type': 'application/epub+zip', 'x-filename': file },
      body: createSampleEpub(book),
    });
    if (!res.ok) throw new Error(`import failed: ${await res.text()}`);
  }

  browser = await launchBrowser();
  const ctx = await browser.newContext({ viewport: { width: 1280, height: 800 }, reducedMotion: 'reduce' });
  await authenticateContext(ctx, srv);
  const page = await ctx.newPage();
  page.setDefaultTimeout(process.env.CI ? 20000 : 9000);
  page.on('pageerror', (e) => errors.push(e.message));

  const at = (place) =>
    page.goto(`${srv.baseUrl}/ui/index.html?fresh&nohint&theme=mordant#${place}`).then(() => page.reload());

  await at('library');
  await page.waitForFunction(() => window.ALEXANDRIA?.works.length === 2);

  // Extract two real quotes from the two imported books
  const nodes = await page.evaluate(async () => {
    const works = ALEXANDRIA.works.slice(0, 2);
    const out = [];
    for (const w of works) {
      const t = await ALEXANDRIA.loadText(w.anchorTexts[0]);
      const b = t.blocks.find((x) => x.kind !== 'head' && x.text && x.text.length > 40);
      const quote = b.text.split(/(?<=\.)\s/)[0];
      const start = b.text.indexOf(quote);
      out.push({ ref: b.id, workId: w.id, start, end: start + quote.length, quote, role: 'Book passage' });
    }
    return out;
  });
  must(nodes.length === 2, 'two real book passages are required');

  const dCodex = await saveDiscovery(srv.archiveDir, {
    agent: 'codex',
    title: 'Benchmarks Above High Water',
    kind: 'echo',
    thesis: 'Both passages anchor measurement to a fixed mark before trusting the rest.',
    explanation: 'Each begins by fixing a reference point before any further reading.',
    strength: 0.84,
    wrongIf: 'This fails if the first passage is not about measurement.',
    status: 'new',
    nodes: nodes.map(({ workId: _w, ...n }) => n),
    sourceWorks: nodes.map((n) => n.workId),
    sourceRefs: nodes.map((n) => n.ref),
    motifs: [],
    answers: [],
  });

  const dClaude = await saveDiscovery(srv.archiveDir, {
    agent: 'claude',
    title: 'Second Measure',
    kind: 'argument',
    thesis: 'Both openings treat careful records as a guard against error.',
    explanation: 'Each insists on verifying the opening mark before proceeding.',
    strength: 0.78,
    wrongIf: 'This fails if neither passage warns against hasty judgement.',
    status: 'new',
    nodes: nodes.map(({ workId: _w, ...n }) => n),
    sourceWorks: nodes.map((n) => n.workId),
    sourceRefs: nodes.map((n) => n.ref),
    motifs: [],
    answers: [],
  });

  // more than stand there whole, so that there is something to find among
  for (const n of [1, 2, 3, 4])
    await saveDiscovery(srv.archiveDir, {
      agent: 'codex',
      title: `An Older Measure ${n}`,
      kind: 'echo',
      thesis: 'Both passages measure.',
      explanation: 'Each measures.',
      strength: 0.3,
      wrongIf: 'Neither measures.',
      status: 'contested',
      response: { text: 'No.' },
      nodes: nodes.map(({ workId: _w, ...x }) => ({ ...x, quote: x.quote.slice(0, -n) })),
      motifs: [],
      answers: [],
    });
  const dDraft = await saveDiscovery(srv.archiveDir, {
    agent: 'antigravity',
    title: 'Third Measure',
    kind: 'echo',
    thesis: 'Both passages note the weather before taking a reading.',
    explanation: 'Each records atmospheric conditions beside the measurement.',
    strength: 0.72,
    wrongIf: 'This fails if neither passage mentions weather.',
    status: 'new',
    nodes: nodes.map(({ workId: _w, ...n }) => n),
    sourceWorks: nodes.map((n) => n.workId),
    sourceRefs: nodes.map((n) => n.ref),
    motifs: [],
    answers: [],
  });

  const dStreaming = await saveDiscovery(srv.archiveDir, {
    agent: 'claude',
    title: 'Background Stream Thought',
    kind: 'argument',
    thesis: 'Both passages mention careful records.',
    explanation: 'Both describe measuring twice.',
    strength: 0.8,
    wrongIf: 'This fails if neither passage mentions measurement.',
    status: 'contested',
    response: { date: '2026-12-22', verdict: 'contested', text: 'Not convinced by this one.' },
    nodes: nodes.map(({ workId: _w, ...n }) => n),
    sourceWorks: nodes.map((n) => n.workId),
    sourceRefs: nodes.map((n) => n.ref),
    motifs: [],
    answers: [],
  });

  await runner.check('contesting a Codex discovery streams Codex live in place, signed, and keeps your words verbatim across reload', async () => {
    const objection = 'These two passages  do not make the same point.\nCheck the second line.';

    let releaseSecondHalf;
    const secondHalfGate = new Promise((r) => { releaseSecondHalf = r; });

    runnerImpl = async ({ agent, onDelta }) => {
      must(agent === 'codex', `expected codex to answer its own discovery, got ${agent}`);
      const part1 = '{"stance":"concede","text":"You are right—these two openings ';
      const part2 = 'do not actually make the same claim."}';
      onDelta(part1);
      await secondHalfGate;
      onDelta(part2);
      return part1 + part2;
    };

    await at(`discovery/${dCodex.id}`);
    await page.waitForSelector('.join .th-title');

    await page.click('.th-acts >> text=Contest');
    await page.waitForSelector('.th-slip textarea:visible');
    await page.fill('.th-slip textarea', objection);
    await page.click('.th-slip .th-acts >> text=Contest');

    await page.waitForSelector('.th-reply.mk-you');
    must((await page.textContent('.th-reply.mk-you')) === objection, 'your words were changed on contest');
    must(runnerCalls === 0, 'agent ran before you asked it to answer');

    // Click "Let Codex answer" and verify live streaming in place BEFORE the second chunk arrives
    await page.click('text=Let Codex answer');
    await page.waitForSelector('.th-answer-live');
    await page.waitForFunction(() =>
      (document.querySelector('.th-answer-live')?.textContent || '').includes('You are right—these two openings')
    );
    const liveStatus = (await page.textContent('.th-verdict')) || '';
    must(liveStatus.includes('Codex is answering'), `unexpected status: ${liveStatus}`);
    const liveText = (await page.textContent('.th-answer-live')) || '';
    must(!liveText.includes('"stance"') && !liveText.includes('{'), `raw JSON shown live: ${liveText}`);
    must((await page.getAttribute('.th-answer.mk-agent', 'data-agent')) === 'codex', 'live answer missing codex mark');

    // Release the rest of the reply and verify final signed rendering
    releaseSecondHalf();
    await page.waitForSelector('.th-answer-live', { state: 'detached' });
    await page.waitForSelector('.th-answer.mk-agent[data-agent="codex"]');

    const finalAnswer = (await page.innerText('.th-answer.mk-agent[data-agent="codex"]')).trim();
    must(
      finalAnswer === 'Codex You are right—these two openings do not actually make the same claim.',
      `unexpected final answer: ${finalAnswer}`
    );
    must((await page.textContent('.th-reply.mk-you')) === objection, 'your words changed after agent answered');
    must((await page.locator('text=Let Codex answer').count()) === 0, 'answer button remained after answering');

    // Reload from disk and verify both your verbatim words and Codex's signed answer persist
    await page.reload();
    await page.waitForSelector('.th-answer.mk-agent[data-agent="codex"]');
    must((await page.textContent('.th-reply.mk-you')) === objection, 'your words changed after reload');
    must(
      (await page.innerText('.th-answer.mk-agent[data-agent="codex"]')).trim() ===
        'Codex You are right—these two openings do not actually make the same claim.',
      'saved answer did not survive reload'
    );

    const disk = await getDiscovery(srv.archiveDir, dCodex.id);
    must(disk.response?.text === objection, 'disk copy of your words was altered');
    must(disk.answers.length === 1 && disk.answers[0].agent === 'codex', 'disk answer was not signed by codex');
  });

  await runner.check('stopping a live contest reply aborts the stand-in agent, lets you ask again at once, and leaves your words untouched', async () => {
    const objection = 'Stop test: keep my exact objection.';
    let aborted = false;
    let attempt = 0;

    runnerImpl = async ({ agent, signal, onDelta }) => {
      must(agent === 'claude', `expected claude, got ${agent}`);
      attempt += 1;
      if (attempt === 1) {
        onDelta('{"stance":"defend","text":"Let me look again at the first ');
        return new Promise((resolve, reject) => {
          signal.addEventListener(
            'abort',
            () => {
              aborted = true;
              // Simulate a CLI taking ~150 ms to exit after abort
              setTimeout(() => {
                const err = new Error('Stopped');
                err.aborted = true;
                reject(err);
              }, 150);
            },
            { once: true }
          );
        });
      }
      const full = '{"stance":"concede","text":"Fair point—retrying after Stop works cleanly without a conflict."}';
      onDelta(full);
      return full;
    };

    await at(`discovery/${dClaude.id}`);
    await page.waitForSelector('.join .th-title');
    await page.click('.th-acts >> text=Contest');
    await page.fill('.th-slip textarea', objection);
    await page.click('.th-slip .th-acts >> text=Contest');
    await page.waitForSelector('.th-reply.mk-you');

    await page.click('text=Let Claude Code answer');
    await page.waitForFunction(() =>
      (document.querySelector('.th-answer-live')?.textContent || '').includes('Let me look again')
    );

    await page.click('.th-acts >> text=Stop');
    await page.waitForSelector('.th-answer-live', { state: 'detached' });
    await page.waitForSelector('text=Let Claude Code answer');

    // Verify abort fires and nothing was saved before asking again immediately
    const deadline = Date.now() + 4000;
    while (!aborted && Date.now() < deadline) {
      await new Promise((r) => setTimeout(r, 25));
    }
    must(aborted, 'pressing Stop did not abort the stand-in agent');
    must((await page.textContent('.th-reply.mk-you')) === objection, 'your words changed after Stop');
    const diskMid = await getDiscovery(srv.archiveDir, dClaude.id);
    must((diskMid.answers || []).length === 0, 'stopped reply should not have been saved');

    // Asking again right away waits past the brief server unwind (409 letGoBy) and succeeds
    await page.click('text=Let Claude Code answer');
    await page.waitForSelector('.th-answer.mk-agent[data-agent="claude"]');
    must(
      (await page.innerText('.th-answer.mk-agent[data-agent="claude"]')).trim() ===
        'Claude Code Fair point—retrying after Stop works cleanly without a conflict.',
      'immediate retry after Stop did not complete cleanly'
    );
    must((await page.textContent('.th-reply.mk-you')) === objection, 'your words changed after retry');
  });

  await runner.check('a streaming reply on another discovery does not wipe an objection you are typing or Find text', async () => {
    let releaseChunks;
    const chunkGate = new Promise((r) => { releaseChunks = r; });

    runnerImpl = async ({ onDelta }) => {
      await chunkGate;
      const chunks = [
        '{"stance":"concede","text":"First chunk arriving ',
        'second chunk arriving ',
        'and the final words of the reply."}',
      ];
      for (const c of chunks) {
        onDelta(c);
        await new Promise((r) => setTimeout(r, 40));
      }
      return chunks.join('');
    };

    await at(`discovery/${dStreaming.id}`);
    await page.waitForSelector('text=Let Claude Code answer');
    await page.click('text=Let Claude Code answer');

    // Navigate to dDraft before the first chunk arrives and type a draft objection
    await page.evaluate((id) => { location.hash = '#discovery/' + id; }, dDraft.id);
    await page.waitForFunction(() => document.querySelector('.th-title')?.textContent === 'Third Measure');
    await page.click('.th-acts >> text=Contest');
    await page.waitForSelector('.th-slip textarea:visible');
    const draftText = 'A careful objection I spent a while writing';
    await page.fill('.th-slip textarea', draftText);

    // Release all streaming chunks AND also trigger an archive refresh while the objection box is open
    releaseChunks();
    const reloadDone = page.waitForResponse((r) => r.url().includes('/api/discoveries?limit=') && r.status() === 200);
    await page.evaluate(() => window.AX?.live?.refreshCorpus?.());
    await reloadDone;

    // Wait until the background reply is saved on disk
    const deadline = Date.now() + 6000;
    while (Date.now() < deadline) {
      const saved = await getDiscovery(srv.archiveDir, dStreaming.id);
      if ((saved.answers || []).length === 1) break;
      await new Promise((r) => setTimeout(r, 40));
    }
    await page.waitForTimeout(250);

    // The objection box on dDraft must still be open with every character intact!
    must(await page.locator('.th-slip textarea').isVisible(), 'objection box closed while another discovery streamed or archive refreshed');
    must((await page.inputValue('.th-slip textarea')) === draftText, 'draft objection text was wiped');

    // Submit dDraft after the background reload: must show Contested and verbatim reply immediately, never snap back to New
    await page.click('.th-slip .th-acts >> text=Contest');
    await page.waitForSelector('.th-reply.mk-you');
    must((await page.textContent('.th-reply.mk-you')) === draftText, 'submitted draft did not save verbatim');
    must((await page.textContent('.th-verdict'))?.trim() === 'Contested', 'verdict snapped back after background archive reload');

    let releaseFindChunks;
    const findGate = new Promise((r) => { releaseFindChunks = r; });
    runnerImpl = async ({ onDelta }) => {
      await findGate;
      const chunks = [
        '{"stance":"defend","text":"Antigravity standing by the weather ',
        'observation across both passages."}',
      ];
      for (const c of chunks) {
        onDelta(c);
        await new Promise((r) => setTimeout(r, 40));
      }
      return chunks.join('');
    };

    await page.waitForSelector('text=Let Antigravity answer');
    await page.click('text=Let Antigravity answer');
    await page.evaluate(() => { location.hash = '#discovery/contested'; });
    await page.waitForSelector('.ix-find');
    await page.fill('.ix-find', 'background');
    releaseFindChunks();
    const findDeadline = Date.now() + 6000;
    while (Date.now() < findDeadline) {
      const saved = await getDiscovery(srv.archiveDir, dDraft.id);
      if ((saved.answers || []).length === 1) break;
      await new Promise((r) => setTimeout(r, 40));
    }
    await page.waitForTimeout(250);
    must((await page.inputValue('.ix-find')) === 'background', 'Find box was cleared while another discovery streamed');

    // Navigate back to dStreaming and confirm its signed reply is rendered
    await page.evaluate((id) => { location.hash = '#discovery/' + id; }, dStreaming.id);
    await page.waitForSelector('.th-answer.mk-agent[data-agent="claude"]');
    must(
      (await page.innerText('.th-answer.mk-agent[data-agent="claude"]')).includes('First chunk arriving second chunk arriving'),
      'background discovery answer was not saved and rendered on return'
    );
  });

  await runner.check('no page errors', async () => {
    must(errors.length === 0, errors.join(' | '));
  });
} finally {
  resetConversationRunner();
  resetConnectionsTestHooks();
  if (browser) await browser.close().catch(() => {});
  if (srv) await srv.close().catch(() => {});
  if (tmpArchive) await fs.rm(tmpArchive, { recursive: true, force: true }).catch(() => {});
}

runner.finish();
