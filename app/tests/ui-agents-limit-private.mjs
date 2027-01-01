#!/usr/bin/env node
// UI test for plan-limit / error recovery (Reader Ask, Quick Ask, Explain, Studio Work)
// and private-book handling in Explain and Quick Ask. Uses stand-in / mocked agents only.
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { setExclusion } from '../server/memory/privacy.mjs';
import { setConversationRunner } from '../server/agents/cli.mjs';
import { ensureArchiveLayout } from '../server/archive.mjs';
import { startServer } from '../server/index.mjs';
import { authenticateContext, createRunner, createSampleEpub, importEpubApi, launchBrowser } from './ui-harness.mjs';
import os from 'node:os';

const runner = createRunner();
const errors = [];
const root = fs.mkdtempSync(path.join(os.tmpdir(), 'alex-ui-limit-priv-'));
let srv = null;
let browser = null;

try {
  await ensureArchiveLayout(root);
  // Seed one manuscript for Studio rate-limit test
  const MS = 'ms-limit-novel';
  const msDir = path.join(root, 'manuscripts', MS);
  fs.mkdirSync(msDir, { recursive: true });
  fs.writeFileSync(path.join(msDir, '01-ch.md'), 'The lighthouse lamp flickered once over the winter shoals.\n\nElena watched the pier from the high window.\n');
  fs.writeFileSync(path.join(msDir, 'manuscript.json'), JSON.stringify({
    id: MS,
    title: 'Winter Shoals',
    kind: 'novel',
    chapters: [{ id: `${MS}/01`, n: 1, title: 'The Lamp', file: '01-ch.md' }],
  }));

  let studioRunnerBehavior = async ({ agent }) => {
    if (agent === 'claude') throw new Error('Rate limit reached. Usage resets at 5:00 PM.');
    return 'Codex studio reply.';
  };
  setConversationRunner(async (call) => studioRunnerBehavior(call));

  srv = await startServer({ archiveDir: root, port: 0, host: '127.0.0.1' });
  const base = `http://${srv.host}:${srv.port}`;
  const headers = { 'X-Alexandria-Token': srv.token };

  const { work: pubWork } = await importEpubApi(
    base,
    createSampleEpub({
      title: 'The Northern Watch',
      author: 'H. Vance',
      chapters: [{
        title: 'Chapter One',
        body: [
          'The harbour bell sounded twice before the morning tide turned across the stone breakwater.',
          'Along the western quay, the lanterns still burned pale against the grey salt mist.',
        ],
      }],
    }),
    'northern-watch.epub',
    srv.token,
  );
  const { work: privWork } = await importEpubApi(
    base,
    createSampleEpub({
      title: 'Secret Ledger',
      author: 'M. Shelley',
      chapters: [{
        title: 'Letter One',
        body: [
          'You will rejoice to hear that no disaster has accompanied the commencement of this enterprise.',
          'The winter wind blows cold across the northern ice and clears the sky above the masts.',
        ],
      }],
    }),
    'secret-ledger.epub',
    srv.token,
  );

  const pubMeta = await (await fetch(`${base}/api/works/${pubWork.id}`, { headers })).json();
  const pubTextId = pubMeta.anchorTexts?.[0]?.id || pubMeta.texts?.[0]?.id;
  const privMeta = await (await fetch(`${base}/api/works/${privWork.id}`, { headers })).json();
  const privTextId = privMeta.anchorTexts?.[0]?.id || privMeta.texts?.[0]?.id;

  const mockAgents = [
    { id: 'claude', installed: true, signedIn: true, version: '2.1.4' },
    { id: 'codex', installed: true, signedIn: true, version: '0.180.0' },
    { id: 'antigravity', installed: false, signedIn: false, version: null },
  ];

  browser = await launchBrowser();
  const ctx = await browser.newContext({ viewport: { width: 1280, height: 800 }, reducedMotion: 'reduce' });
  await authenticateContext(ctx, { ...srv, baseUrl: base, headers });
  const page = await ctx.newPage();
  page.setDefaultTimeout(12000);
  page.on('pageerror', (e) => errors.push(e.message));
  await page.route('**/api/agents', (r) => r.fulfill({ json: mockAgents }));

  await runner.check('Reader Ask: plan limit offers Ask Codex right beside Try again and answers with Codex', async () => {
    const askedAgents = [];
    await page.route('**/api/summon', async (r) => {
      const body = r.request().postDataJSON();
      askedAgents.push(body.agent);
      if (body.agent === 'claude') {
        const sse = [
          `event: started\ndata: ${JSON.stringify({ threadId: 's-limit-1', turnId: 't-cl-1', agent: 'claude' })}\n\n`,
          `event: error\ndata: ${JSON.stringify({ error: 'Claude Code has reached the limit of your plan. It is back at 5:00 PM. Try again then, or ask another agent.' })}\n\n`,
        ].join('');
        return r.fulfill({ status: 200, contentType: 'text/event-stream', body: sse });
      }
      const sse = [
        `event: started\ndata: ${JSON.stringify({ threadId: 's-limit-1', turnId: 't-cx-1', agent: 'codex' })}\n\n`,
        `event: delta\ndata: ${JSON.stringify({ text: 'Codex stepped in cleanly after the plan limit.' })}\n\n`,
        `event: done\ndata: ${JSON.stringify({
          thread: {
            id: 's-limit-1',
            turns: [
              { id: 't-you-1', by: 'you', text: body.prompt || 'What is the bell?', status: 'done' },
              { id: 't-cl-1', by: 'claude', text: '', status: 'failed', error: 'Claude Code has reached the limit of your plan. It is back at 5:00 PM. Try again then, or ask another agent.' },
              { id: 't-cx-1', by: 'codex', text: 'Codex stepped in cleanly after the plan limit.', status: 'done' },
            ],
          },
          turn: { id: 't-cx-1', by: 'codex', text: 'Codex stepped in cleanly after the plan limit.', status: 'done' },
        })}\n\n`,
      ].join('');
      return r.fulfill({ status: 200, contentType: 'text/event-stream', body: sse });
    });

    await page.goto(`${base}/ui/index.html?fresh&theme=mordant&light=day#reader/${pubTextId}`);
    await page.waitForSelector('.book .blk');
    await page.keyboard.press('a');
    await page.waitForSelector('.dlg textarea');
    await page.fill('.dlg textarea', 'What is the bell?');
    await page.press('.dlg textarea', 'Enter');
    await page.waitForSelector('.dl-again button:text-is("Ask Codex")');
    await page.click('.dl-again button:text-is("Ask Codex")');
    await page.waitForFunction(() => document.querySelector('.dlg')?.innerText.includes('Codex stepped in cleanly'));
    assert.deepEqual(askedAgents, ['claude', 'codex']);
    await page.keyboard.press('Escape');
    await page.unroute('**/api/summon');
  });

  await runner.check('Private book in Explain (E) and Quick Ask (Shift+A): says "<Book> is private." with "Agents may read it" and retries once allowed', async () => {
    await setExclusion(root, privWork.id, true, { label: 'Secret Ledger' });
    // Keep server preflight real (so 403 { private } comes from real server), only intercept actual CLI via setConversationRunner
    studioRunnerBehavior = async () => 'Allowed explanation and quick answer after privacy opened.';

    await page.goto(`${base}/ui/index.html?theme=mordant&light=day#reader/${privTextId}`);
    await page.waitForSelector('.book .blk');

    // 1. Explain (E) on private book
    await page.keyboard.press('e');
    await page.waitForSelector(':is(.ex-card, .at-leaf.ex-leaf) .ex-err');
    const exText = await page.locator(':is(.ex-card, .at-leaf.ex-leaf)').first().innerText();
    assert.ok(exText.includes('Secret Ledger is private.'), `Expected plain private message in Explain, got: ${exText}`);
    assert.ok(!exText.includes('Marked never to be sent'), `Raw server error must not show in Explain: ${exText}`);
    await page.click(':is(.ex-card, .at-leaf.ex-leaf) button:text-is("Agents may read it")');
    await page.waitForFunction(() => document.querySelector('.ex-card, .at-leaf.ex-leaf')?.innerText.includes('Allowed explanation and quick answer'));
    await page.keyboard.press('Escape');

    // 2. Re-exclude and test Quick Ask (Shift+A) on private book
    await setExclusion(root, privWork.id, true, { label: 'Secret Ledger' });
    await page.keyboard.press('Shift+A');
    await page.waitForSelector('.qk-leaf .qk-line');
    await page.fill('.qk-leaf .qk-line', 'Who is writing this letter?');
    await page.press('.qk-leaf .qk-line', 'Enter');
    await page.waitForSelector('.qk-leaf .qk-err:not([hidden])');
    const qaText = await page.locator('.qk-leaf').innerText();
    assert.ok(qaText.includes('Secret Ledger is private.'), `Expected plain private message in Quick Ask, got: ${qaText}`);
    assert.ok(!qaText.includes('Marked never to be sent'), `Raw server error must not show in Quick Ask: ${qaText}`);
    await page.click('.qk-leaf button:text-is("Agents may read it")');
    await page.waitForFunction(() => document.querySelector('.qk-leaf')?.innerText.includes('Allowed explanation and quick answer'));
    await page.keyboard.press('Escape');
  });

  await runner.check('Studio Work: plan limit offers Ask another with request pre-filled and says agent name once in status bar', async () => {
    studioRunnerBehavior = async ({ agent, prompt }) => {
      if (agent === 'claude') throw new Error('Claude Code has reached the limit of your plan. It is back at 5:00 PM. Try again then, or ask another agent.');
      const sign = /@@[0-9a-f]+/.exec(prompt)?.[0] || '';
      return `${sign} say\nCodex handled the chapter instead.\n${sign} end`;
    };

    await page.goto(`${base}/ui/index.html?theme=mordant&light=day#studio/${MS}/01`);
    await page.waitForSelector('.cm-content');
    await page.keyboard.press('Alt+k');
    await page.waitForSelector('.thr-asking textarea.thr-ask');
    await page.fill('.thr-asking textarea.thr-ask', 'Tighten the opening');
    await page.click('.thr-asking button.thr-go:not(.thr-answer)');
    await page.waitForSelector('.thr[data-state="stopped"]');

    const statusText = await page.evaluate(() => document.querySelector('.read-status')?.textContent || '');
    assert.ok(!statusText.includes('Claude Code: Claude Code'), `Agent name must not be doubled in status bar: ${statusText}`);
    await page.waitForSelector('.thr[data-state="stopped"] button:text-is("Ask another")');
    await page.click('.thr[data-state="stopped"] button:text-is("Ask another")');
    await page.waitForSelector('.thr-asking textarea.thr-ask');
    assert.equal(await page.inputValue('.thr-asking textarea.thr-ask'), 'Tighten the opening', 'Stopped request text pre-filled for the other agent');
    assert.equal(await page.getAttribute('.thr-asking .thr-who [aria-checked="true"]', 'data-agent'), 'codex', 'Other agent (Codex) selected automatically');
    await page.press('.thr-asking textarea.thr-ask', 'Enter');
    await page.waitForFunction(() => document.querySelector('.thr[data-state="done"]')?.innerText.includes('Codex handled the chapter instead'));
  });

  await runner.check('zero uncaught page errors', () => assert.equal(errors.length, 0, errors.join(' | ')));
  await ctx.close();
} finally {
  if (browser) await browser.close().catch(() => {});
  if (srv) await srv.close().catch(() => {});
  fs.rmSync(root, { recursive: true, force: true });
}

process.exit(runner.finish() ? 1 : 0);
