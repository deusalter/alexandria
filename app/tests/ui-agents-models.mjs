#!/usr/bin/env node
// UI test for PR 2 (agents/which-model):
// - Active agent name press or ArrowDown opens model list ("As in <Agent>" first, discovered models, "Another model…")
// - Typed custom model under "Another model…" is kept and reappears next time
// - Model choice persists per place (reading vs writing)
// - Answer signature displays reported model ("Claude Code · Haiku 5.5") and never guesses when unreported
// - Plan refusal ("model_unavailable") shows "Ask again as in <Agent>" and retries without losing the question
// - Settings -> Agents shows model on the same line; empty model list shows only "As in <Agent>" + "Another model…"
import assert from 'node:assert/strict';
import { authenticateContext, createRunner, createSampleEpub, importEpubApi, launchBrowser, startRealServer } from './ui-harness.mjs';

const runner = createRunner();
const srv = await startRealServer();
const browser = await launchBrowser();
const errors = [];

try {
  const { work } = await importEpubApi(
    srv.baseUrl,
    createSampleEpub({
      title: 'The Salt Road',
      author: 'Henry Aldridge',
      year: '1902',
      chapters: [{ title: 'Chapter One', body: ['The lighthouse keeper listened for the bell in the fog before lighting the upper lamp.'] }],
    }),
    'the-salt-road.epub',
  );
  const meta = await (await fetch(`${srv.baseUrl}/api/works/${work.id}`, { headers: srv.headers })).json();
  const chapterId = meta.anchorTexts?.[0]?.id || meta.texts?.[0]?.id;
  const { manuscript } = await (await fetch(`${srv.baseUrl}/api/manuscripts`, {
    method: 'POST',
    headers: { ...srv.headers, 'content-type': 'application/json' },
    body: JSON.stringify({ title: 'Harbour Notes', kind: 'novel' }),
  })).json();

  const ctx = await browser.newContext({ viewport: { width: 1280, height: 800 }, reducedMotion: 'reduce' });
  await authenticateContext(ctx, srv);
  const page = await ctx.newPage();
  page.setDefaultTimeout(12000);
  page.on('pageerror', (e) => errors.push(e.message));

  const mockAgents = [
    {
      id: 'claude',
      installed: true,
      signedIn: true,
      version: '2.1.4',
      models: [
        { id: 'haiku', label: 'Haiku' },
        { id: 'sonnet', label: 'Sonnet' },
        { id: 'opus', label: 'Opus' },
        { id: 'fable', label: 'Fable' },
      ],
    },
    { id: 'codex', installed: true, signedIn: true, version: '0.118.0', models: [] },
    { id: 'antigravity', installed: false, signedIn: false, version: null, models: [] },
  ];
  await page.route('**/api/agents', (r) => r.fulfill({ json: mockAgents }));

  const open = async (hash) => {
    await page.goto('about:blank');
    await page.goto(`${srv.baseUrl}/ui/index.html?theme=mordant&light=day&nohint#${hash}`);
  };

  await runner.check('Pressing active agent opens model list, remembers choice per place, and keeps typed custom models', async () => {
    await open(`reader/${chapterId}`);
    await page.waitForSelector('[data-block]');
    await page.keyboard.press('Alt+a');
    await page.waitForSelector('.dlg .dl-who [data-agent="claude"][aria-pressed="true"]');

    // Pressing the already-active agent opens the model list
    await page.locator('.dlg .dl-who [data-agent="claude"]').click();
    await page.waitForSelector('.mdl-list');
    const opts = await page.locator('.mdl-list .mdl-opt .mdl-label').allTextContents();
    assert.deepEqual(opts, ['Alexandria chooses', 'As in Claude Code', 'Haiku', 'Sonnet', 'Opus', 'Fable', 'Another model…']);
    assert.equal(await page.locator('.mdl-list .mdl-opt[aria-checked="true"] .mdl-label').textContent(), 'Alexandria chooses');

    // Pick Haiku -> shown in active button for reading
    await page.locator('.mdl-list .mdl-opt', { hasText: 'Haiku' }).click();
    await page.waitForSelector('.mdl-list', { state: 'detached' });
    assert.match(await page.locator('.dlg .dl-who [data-agent="claude"]').textContent(), /Haiku/);

    // ArrowDown on active agent opens list again; invalid model name is rejected visibly, bracketed suffix is accepted
    await page.locator('.dlg .dl-who [data-agent="claude"]').focus();
    await page.keyboard.press('ArrowDown');
    await page.waitForSelector('.mdl-list');
    await page.locator('.mdl-list .mdl-other').click();
    await page.fill('.mdl-list .mdl-input', 'bad;model');
    await page.press('.mdl-list .mdl-input', 'Enter');
    await page.waitForSelector('.mdl-list .mdl-err:not([hidden])');
    await page.fill('.mdl-list .mdl-input', 'sonnet[1m]');
    await page.press('.mdl-list .mdl-input', 'Enter');
    await page.waitForSelector('.mdl-list', { state: 'detached' });

    // Reopen list: typed custom model appears from then on
    await page.locator('.dlg .dl-who [data-agent="claude"]').click();
    await page.waitForSelector('.mdl-list');
    const afterCustom = await page.locator('.mdl-list .mdl-opt .mdl-label').allTextContents();
    assert.ok(afterCustom.includes('sonnet[1m]'), 'custom model must stay in list: ' + JSON.stringify(afterCustom));
    // Switch back to Haiku for reading
    await page.locator('.mdl-list .mdl-opt', { hasText: 'Haiku' }).click();
    await page.keyboard.press('Escape');

    // In Studio (writing place), Claude Code is still "As in Claude Code" (kept per place!)
    await open(`studio/${manuscript.id}`);
    await page.waitForSelector('.cm-content');
    await page.keyboard.press('Alt+k');
    await page.waitForSelector('.thr-who [data-agent="claude"]');
    const studioText = await page.locator('.thr-who [data-agent="claude"]').textContent();
    assert.ok(!/Haiku/.test(studioText), 'reading model must not overwrite writing place: ' + studioText);
    await page.keyboard.press('Escape');
  });

  await runner.check('Answer signature shows reported model only, and plan refusal offers Ask again as in Claude Code without losing the question', async () => {
    const calls = [];
    await page.route('**/api/summon', async (r) => {
      const body = r.request().postDataJSON();
      calls.push(body);
      if (calls.length === 1) {
        // First call: plan refusal for requested model
        const sse = [
          `event: started\ndata: ${JSON.stringify({ threadId: 'conv-m1', turnId: 't-1', agent: 'claude' })}\n\n`,
          `event: error\ndata: ${JSON.stringify({
            message: 'Haiku is not available with your Claude Code plan.',
            code: 'model_unavailable',
          })}\n\n`,
        ].join('');
        await r.fulfill({ status: 200, contentType: 'text/event-stream', body: sse });
        return;
      }
      // Second call (Ask again as in Claude Code): succeeds and reports actual model version
      const sse = [
        `event: started\ndata: ${JSON.stringify({ threadId: 'conv-m1', turnId: 't-1', agent: 'claude' })}\n\n`,
        `event: delta\ndata: ${JSON.stringify({ text: 'He listened for the bell.' })}\n\n`,
        `event: done\ndata: ${JSON.stringify({
          summon: { id: 'conv-m1', agent: 'claude', model: 'claude-sonnet-5-6', prompt: 'Who listened?', response: ['He listened for the bell.'], anchor: body.anchor, date: '2026-01-01' },
          thread: {
            id: 'conv-m1',
            anchor: body.anchor,
            turns: [
              { id: 'q-1', by: 'you', text: 'Who listened?', status: 'done' },
              { id: 't-1', by: 'claude', model: 'claude-sonnet-5-6', text: 'He listened for the bell.', status: 'done' },
            ],
          },
          turn: { id: 't-1', by: 'claude', model: 'claude-sonnet-5-6', text: 'He listened for the bell.', status: 'done' },
        })}\n\n`,
      ].join('');
      await r.fulfill({ status: 200, contentType: 'text/event-stream', body: sse });
    });

    await open(`reader/${chapterId}`);
    await page.waitForSelector('[data-block]');
    await page.keyboard.press('Alt+a');
    await page.waitForSelector('.dlg .dl-line:focus');
    await page.fill('.dlg .dl-line', 'Who listened?');
    await page.press('.dlg .dl-line', 'Enter');

    // Plan refusal shows plain message + Ask again as in Claude Code
    const againDefault = page.locator('.dlg .dl-again button', { hasText: 'Ask again as in Claude Code' });
    await againDefault.waitFor();
    assert.equal(calls[0].model, 'haiku');
    assert.match(await page.locator('.dlg .dl-q').textContent(), /Who listened\?/, 'question must not be lost');

    // Pressing Ask again as in Claude Code retries without an explicit model override and shows reported model in signature
    await againDefault.click();
    await page.waitForSelector('.dlg .dl-a .dl-model-sig');
    assert.equal(calls[1].model, undefined, 'retry as in Claude Code must omit model override');
    assert.equal(await page.locator('.dlg .dl-a .who').textContent(), 'Claude Code · Sonnet 5.6');
    await page.unroute('**/api/summon');
  });

  await runner.check('Settings -> Agents shows model on the same line, and empty list shows only As in Codex + Another model…', async () => {
    await open('settings/agents');
    await page.waitForSelector('.ag-model[data-agent="codex"]');
    await page.locator('.ag-model[data-agent="codex"]').click();
    await page.waitForSelector('.mdl-list');
    const codexOpts = await page.locator('.mdl-list .mdl-opt .mdl-label').allTextContents();
    assert.deepEqual(codexOpts, ['Alexandria chooses', 'As in Codex', 'Another model…']);
    await page.keyboard.press('Escape');

    // Picking Opus in Settings updates the row label on the same line
    await page.locator('.ag-model[data-agent="claude"]').click();
    await page.waitForSelector('.mdl-list');
    await page.locator('.mdl-list .mdl-opt', { hasText: 'Opus' }).click();
    assert.equal(await page.locator('.ag-model[data-agent="claude"]').textContent(), 'Opus');
  });

  await runner.check('No page errors occurred', () => {
    assert.deepEqual(errors, []);
  });
} finally {
  await browser.close();
  await srv.stop();
}
process.exit(runner.finish() ? 1 : 0);
