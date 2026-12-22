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

  await runner.check('stopping a live contest reply aborts the stand-in agent and leaves your words untouched', async () => {
    const objection = 'Stop test: keep my exact objection.';
    let aborted = false;

    runnerImpl = async ({ agent, signal, onDelta }) => {
      must(agent === 'claude', `expected claude, got ${agent}`);
      onDelta('{"stance":"defend","text":"Let me look again at the first ');
      return new Promise((resolve, reject) => {
        signal.addEventListener(
          'abort',
          () => {
            aborted = true;
            const err = new Error('Stopped');
            err.aborted = true;
            reject(err);
          },
          { once: true }
        );
      });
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

    const deadline = Date.now() + 4000;
    while (!aborted && Date.now() < deadline) {
      await new Promise((r) => setTimeout(r, 25));
    }
    must(aborted, 'pressing Stop did not abort the stand-in agent');
    must((await page.textContent('.th-reply.mk-you')) === objection, 'your words changed after Stop');

    const disk = await getDiscovery(srv.archiveDir, dClaude.id);
    must((disk.answers || []).length === 0, 'stopped reply should not have been saved');
    must(disk.response?.text === objection, 'disk objection changed after Stop');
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
