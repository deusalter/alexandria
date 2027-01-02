#!/usr/bin/env node
// UI test for PR 1 (agents/yours):
// - First evening: found+signed-in taken already, found+signed-out untaken, uninstalled shows Not installed + Get it.
// - Settings -> Agents: only taken rows + Add another; newly installed agent offered once; toggling updates everywhere.
// - Everywhere else: only taken agents exist; 1 agent shows no chooser row; 0 agents leads to #settings/agents in one line;
//   @handle ignores untaken agents; taking an agent away leaves its old answers signed as they were.
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { installAgentPrograms } from './fixtures/agent-programs.mjs';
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

  let mockAgents = [
    { id: 'claude', installed: true, signedIn: true, version: '2.1.4' },
    { id: 'codex', installed: true, signedIn: false, version: '0.118.0' },
    { id: 'antigravity', installed: false, signedIn: false, version: null },
  ];
  await page.route('**/api/agents', (r) => r.fulfill({ json: mockAgents }));
  await page.route('**/api/import/found*', (r) => r.fulfill({ json: { obsidian: [], calibre: [], zotero: [], books: [] } }));
  await page.route('**/api/import/calibre/where*', (r) => r.fulfill({ json: { folder: null } }));

  const open = async (hash) => {
    await page.goto('about:blank');
    await page.goto(`${srv.baseUrl}/ui/index.html?theme=mordant&light=day&nohint#${hash}`);
  };

  await runner.check('First evening takes found+signed-in agents by default, leaves signed-out untaken, and lists missing ones in one quiet line to Settings', async () => {
    await open('pharos?station=5');
    await page.waitForSelector('.ph-setup .ph-ag-toggle');
    const state = await page.evaluate(() => ({
      items: [...document.querySelectorAll('.ph-agent')].map((el) => {
        const btn = el.querySelector('.ph-ag-toggle');
        return {
          agent: el.dataset.agent,
          text: el.textContent.trim(),
          taken: btn ? btn.getAttribute('aria-pressed') === 'true' : null,
        };
      }),
      externalInstalls: document.querySelectorAll('.ph-agents a[href^="https:"]').length,
      restText: document.querySelector('.ph-ag-rest')?.textContent?.trim() || '',
      restSettings: Boolean(document.querySelector('.ph-ag-rest a[href="#settings/agents"]')),
    }));
    assert.equal(state.items.length, 2);
    assert.equal(state.items[0].agent, 'claude');
    assert.equal(state.items[0].taken, true);
    assert.equal(state.items[1].agent, 'codex');
    assert.equal(state.items[1].taken, false);
    assert.match(state.items[1].text, /Not signed in/);
    assert.equal(state.externalInstalls, 0);
    assert.equal(state.restSettings, true);
    assert.match(state.restText, /Antigravity/i);

    // Commit defaults by pressing Open your library
    await page.locator('.ph-open-lib').click();
    await page.waitForSelector('.lib-title, .shelf');
    const saved = await page.evaluate(() => window.AX?.store?.get('agents.yours', null));
    assert.deepEqual(saved, ['claude']);
  });

  await runner.check('With one taken agent: no chooser row in Reader Ask or Studio Work, and @handle ignores untaken agents', async () => {
    const sent = [];
    await page.route('**/api/summon', async (r) => {
      const body = r.request().postDataJSON();
      sent.push(body);
      const turnId = 'turn-' + sent.length;
      const threadId = body.threadId || 'conv-yours-1';
      const sse = [
        `event: started\ndata: ${JSON.stringify({ threadId, turnId, agent: body.agent })}\n\n`,
        `event: delta\ndata: ${JSON.stringify({ text: 'The bell warns ships off the shoal.' })}\n\n`,
        `event: done\ndata: ${JSON.stringify({
          summon: { id: threadId, agent: body.agent, prompt: body.prompt, response: 'The bell warns ships off the shoal.', anchor: body.anchor, date: '2026-01-01' },
          thread: {
            id: threadId,
            anchor: body.anchor,
            turns: [
              { id: 'q-' + sent.length, by: 'you', text: body.prompt, status: 'done' },
              { id: turnId, by: body.agent, text: 'The bell warns ships off the shoal.', status: 'done' },
            ],
          },
          turn: { id: turnId, by: body.agent, text: 'The bell warns ships off the shoal.', status: 'done' },
        })}\n\n`,
      ].join('');
      await r.fulfill({ status: 200, contentType: 'text/event-stream', body: sse });
    });

    await open(`reader/${chapterId}`);
    await page.waitForSelector('[data-block]');
    await page.keyboard.press('Alt+a');
    await page.waitForSelector('.dlg .dl-line:focus');
    assert.equal(await page.locator('.dlg .dl-who').isVisible(), true, 'one taken agent must name agent and model in Reader Ask');
    const singleWho = await page.locator('.dlg .dl-who [data-agent="claude"]').textContent();
    assert.match(singleWho, /Claude Code.*Alexandria chooses/, 'single agent row must show agent and model: ' + singleWho);

    // Typing @codex when Codex is not taken must not switch away from Claude Code
    await page.fill('.dlg .dl-line', '@codex Why does the keeper listen?');
    await page.press('.dlg .dl-line', 'Enter');
    await page.waitForSelector('.dlg .dl-a .ans-body');
    assert.equal(sent[0].agent, 'claude', 'untaken @codex must not route to codex');
    assert.match(sent[0].prompt, /@codex/, 'untaken @codex stays in prompt text');

    // Studio Work also hides chooser row with 1 taken agent
    await open(`studio/${manuscript.id}`);
    await page.waitForSelector('.cm-content');
    await page.keyboard.press('Alt+k');
    await page.waitForSelector('.thr-ask');
    assert.equal(await page.locator('.thr-who').isVisible(), false, 'one taken agent must not show chooser row in Studio Work');
    await page.keyboard.press('Escape');
    await page.unroute('**/api/summon');
  });

  await runner.check('Settings shows taken rows + Add another, offers newly installed agent once, and taking an agent away keeps old answers signed', async () => {
    // Antigravity is newly installed now
    mockAgents = [
      { id: 'claude', installed: true, signedIn: true, version: '2.1.4' },
      { id: 'codex', installed: true, signedIn: true, version: '0.118.0' },
      { id: 'antigravity', installed: true, signedIn: true, version: '1.6.4' },
    ];
    await open('settings/agents');
    await page.waitForSelector('.set-lines[data-probed="true"] .set-agent:not([hidden])');
    const firstVisit = await page.locator('.set-agent:not([hidden])').evaluateAll((els) => els.map((el) => el.dataset.agent));
    assert.deepEqual(firstVisit, ['claude', 'antigravity'], 'taken agent + newly installed agent offered once');
    assert.equal(await page.getByRole('button', { name: 'Add another' }).isVisible(), true);

    // Second visit: newly installed antigravity is NOT offered again unless Add another is pressed
    await open('library');
    await page.waitForSelector('.lib-title, .shelf');
    await open('settings/agents');
    await page.waitForSelector('.set-lines[data-probed="true"] .set-agent:not([hidden])');
    const secondVisit = await page.locator('.set-agent:not([hidden])').evaluateAll((els) => els.map((el) => el.dataset.agent));
    assert.deepEqual(secondVisit, ['claude'], 'newly installed agent is offered only once');

    // Press Add another -> reveals Codex & Antigravity; take Codex and leave Claude Code
    await page.getByRole('button', { name: 'Add another' }).click();
    const afterAdd = await page.locator('.set-agent:not([hidden])').evaluateAll((els) => els.map((el) => el.dataset.agent));
    assert.deepEqual(afterAdd, ['claude', 'codex', 'antigravity']);
    await page.locator('.ag-use[data-agent="codex"]').click();
    await page.locator('.ag-use[data-agent="claude"]').click();
    assert.equal(await page.locator('.ag-use[data-agent="codex"]').getAttribute('aria-pressed'), 'true');
    assert.equal(await page.locator('.ag-use[data-agent="claude"]').getAttribute('aria-pressed'), 'false');

    // Leave Codex too -> 0 taken agents -> Ask leads to #settings/agents in one line
    await page.locator('.ag-use[data-agent="codex"]').click();
    await open(`reader/${chapterId}`);
    await page.waitForSelector('[data-block]');
    await page.keyboard.press('Alt+a');
    const link = page.locator('.dlg .no-agent-link a');
    await link.waitFor();
    assert.equal(await link.getAttribute('href'), '#settings/agents');
    assert.equal(await page.locator('.dlg .dl-line').isVisible(), false);
    await link.click();
    await page.waitForFunction(() => location.hash === '#settings/agents');

    // Take Codex back; verify Claude Code's earlier answer from test 2 stays signed "Claude Code"
    await page.locator('.ag-use[data-agent="codex"]').click();
    const conv = {
      id: 'conv-signed',
      anchor: { textId: chapterId, block: `${chapterId}:1`, ref: `${chapterId}:1`, quote: 'lighthouse keeper' },
      turns: [
        { id: 't1', by: 'you', text: 'Who lit the lamp?', status: 'done' },
        { id: 't2', by: 'claude', text: 'The keeper did.', status: 'done' },
      ],
    };
    await page.route('**/api/conversations/conv-signed', (r) => r.fulfill({ json: { conversation: conv } }));
    await open(`reader/${chapterId}`);
    await page.waitForSelector('[data-block]');
    await page.evaluate(async (c) => {
      const { putSummons } = await import('/ui/js/archive.js');
      const { showQuestion } = await import('/ui/js/ask.js');
      putSummons(c.id, { id: c.id, agent: 'claude', prompt: 'Who lit the lamp?', response: ['The keeper did.'], anchor: c.anchor, date: '2026-01-01' });
      await showQuestion(c.id);
    }, conv);
    await page.waitForSelector('.dlg .dl-a[data-agent="claude"]');
    assert.equal(await page.locator('.dlg .dl-a .mk-name').textContent(), 'Claude Code', 'old answer stays signed by removed agent');
    assert.equal(await page.locator('.dlg .dl-line').isVisible(), true, 'can still reply with remaining taken agent');
    assert.equal(await page.locator('.dlg .dl-who').isVisible(), false, 'one remaining taken agent shows no chooser row');
    await page.unroute('**/api/conversations/conv-signed');
  });

  await runner.check('Finishing first evening while /api/agents is still pending still saves the first probe defaults', async () => {
    await page.evaluate(() => {
      window.AX?.store?.set('agents.yours', null);
      window.AX?.store?.set('agents.seen', null);
    });
    let release;
    const gate = new Promise((r) => { release = r; });
    await page.unroute('**/api/agents');
    await page.route('**/api/agents', async (r) => {
      await gate;
      await r.fulfill({ json: [
        { id: 'claude', installed: true, signedIn: true, version: '2.1.4' },
        { id: 'codex', installed: false, signedIn: false, version: null },
        { id: 'antigravity', installed: false, signedIn: false, version: null },
      ] });
    });
    await open('pharos?station=5');
    await page.waitForSelector('.ph-open-lib');
    await page.locator('.ph-open-lib').click();
    await page.waitForSelector('.lib-title, .shelf');
    release();
    await page.waitForFunction(() => Array.isArray(window.AX?.store?.get('agents.yours', null)));
    const saved = await page.evaluate(() => window.AX?.store?.get('agents.yours', null));
    assert.deepEqual(saved, ['claude']);

    // Now Codex is installed too; Settings must offer Codex once with Add, not auto-enable it
    await page.unroute('**/api/agents');
    await page.route('**/api/agents', (r) => r.fulfill({ json: [
      { id: 'claude', installed: true, signedIn: true, version: '2.1.4' },
      { id: 'codex', installed: true, signedIn: true, version: '0.118.0' },
      { id: 'antigravity', installed: false, signedIn: false, version: null },
    ] }));
    await open('settings/agents');
    await page.waitForSelector('.ag-use[data-agent="codex"]');
    assert.equal(await page.locator('.ag-use[data-agent="claude"]').getAttribute('aria-pressed'), 'true');
    assert.equal(await page.locator('.ag-use[data-agent="codex"]').getAttribute('aria-pressed'), 'false');
    assert.equal((await page.locator('.ag-use[data-agent="codex"]').textContent()).trim(), 'Add');

    // Existing archive opened directly in Settings -> Agents with only a signed-out agent still persists empty choice
    await page.evaluate(() => {
      window.AX?.store?.set('agents.yours', null);
      window.AX?.store?.set('agents.seen', null);
    });
    await page.unroute('**/api/agents');
    await page.route('**/api/agents', (r) => r.fulfill({ json: [
      { id: 'claude', installed: true, signedIn: false, version: '2.1.4' },
      { id: 'codex', installed: false, signedIn: false, version: null },
      { id: 'antigravity', installed: false, signedIn: false, version: null },
    ] }));
    await open('settings/agents');
    await page.waitForSelector('.ag-use[data-agent="claude"][aria-pressed="false"]');
    await page.unroute('**/api/agents');
    await page.route('**/api/agents', (r) => r.fulfill({ json: [
      { id: 'claude', installed: true, signedIn: false, version: '2.1.4' },
      { id: 'codex', installed: true, signedIn: true, version: '0.118.0' },
      { id: 'antigravity', installed: false, signedIn: false, version: null },
    ] }));
    await open('settings/agents');
    await page.waitForSelector('.ag-use[data-agent="codex"]');
    assert.equal(await page.locator('.ag-use[data-agent="codex"]').getAttribute('aria-pressed'), 'false');
    assert.equal((await page.locator('.ag-use[data-agent="codex"]').textContent()).trim(), 'Add');
  });

  await runner.check('Reopening Settings -> Agents without reload asks fresh every time and discovers a newly installed stand-in agent', async () => {
    const refreshHeaders = [];
    let agentsNow = [
      { id: 'claude', installed: true, signedIn: true, version: '2.1.4' },
      { id: 'codex', installed: false, signedIn: false, version: null },
      { id: 'antigravity', installed: false, signedIn: false, version: null },
    ];
    await page.unroute('**/api/agents');
    await page.route('**/api/agents', (r) => {
      refreshHeaders.push(r.request().headers()['x-alexandria-refresh'] || '');
      return r.fulfill({ json: agentsNow });
    });
    await page.evaluate(() => {
      window.AX?.store?.set('agents.yours', ['claude']);
      window.AX?.store?.set('agents.seen', ['claude']);
    });
    await page.evaluate(() => window.AX.go('#settings/agents'));
    await page.waitForSelector('.set-lines[data-probed="true"] .set-agent[data-agent="claude"]:not([hidden])');
    assert.equal(await page.locator('.set-agent[data-agent="codex"]').isHidden(), true);
    assert.equal(refreshHeaders.at(-1), '1', 'first open sends X-Alexandria-Refresh: 1');

    // Leave Settings and install Codex while the app stays open (no page reload, within client TTL)
    await page.evaluate(() => window.AX.go('#library'));
    await page.waitForSelector('.lib-title, .shelf');
    agentsNow = [
      { id: 'claude', installed: true, signedIn: true, version: '2.1.4' },
      { id: 'codex', installed: true, signedIn: true, version: '0.118.0' },
      { id: 'antigravity', installed: false, signedIn: false, version: null },
    ];
    await page.evaluate(() => window.AX.go('#settings/agents'));
    await page.waitForSelector('.ag-use[data-agent="codex"]');
    assert.equal(refreshHeaders.at(-1), '1', 'reopening Settings -> Agents sends X-Alexandria-Refresh: 1 again');
    assert.equal((await page.locator('.ag-use[data-agent="codex"]').textContent()).trim(), 'Add');

    // End-to-end against a real server with stand-in programs: installing Codex on disk appears on reopen
    const home = fs.mkdtempSync(path.join(os.tmpdir(), 'ax-agents-refresh-'));
    const env = installAgentPrograms(home, { only: ['claude'] });
    const realSrv = await startRealServer({ env });
    const realCtx = await browser.newContext({ viewport: { width: 1280, height: 800 }, reducedMotion: 'reduce' });
    try {
      await authenticateContext(realCtx, realSrv);
      const rp = await realCtx.newPage();
      rp.setDefaultTimeout(12000);
      await rp.goto(`${realSrv.baseUrl}/ui/index.html?theme=mordant&light=day&nohint#settings/agents`);
      await rp.waitForSelector('.ag-use[data-agent="claude"]');
      assert.equal(await rp.locator('.set-agent[data-agent="codex"]').isHidden(), true, 'only Claude Code installed at first');

      await rp.evaluate(() => window.AX.go('#library'));
      await rp.waitForSelector('.lib-title, .shelf, .nothing');
      installAgentPrograms(home, { only: ['claude', 'codex'] });

      await rp.evaluate(() => window.AX.go('#settings/agents'));
      await rp.waitForSelector('.ag-use[data-agent="codex"]');
      assert.equal((await rp.locator('.ag-use[data-agent="codex"]').textContent()).trim(), 'Add', 'newly installed Codex appears without reload or Add another');
    } finally {
      await realCtx.close();
      await realSrv.stop();
      fs.rmSync(home, { recursive: true, force: true });
    }
  });

  await runner.check('Starting from zero taken agents keeps the other installed agents visible after taking the first on the same visit', async () => {
    await page.unroute('**/api/agents');
    await page.route('**/api/agents', (r) => r.fulfill({ json: [
      { id: 'claude', installed: true, signedIn: true, version: '2.1.4' },
      { id: 'codex', installed: true, signedIn: true, version: '0.118.0' },
      { id: 'antigravity', installed: true, signedIn: true, version: '1.6.4' },
    ] }));
    await page.evaluate(() => {
      window.AX?.store?.set('agents.yours', []);
      window.AX?.store?.set('agents.seen', ['claude', 'codex', 'antigravity']);
    });
    await open('settings/agents');
    await page.waitForSelector('.ag-use[data-agent="claude"]');
    assert.deepEqual(
      await page.locator('.set-agent:not([hidden])').evaluateAll((els) => els.map((el) => el.dataset.agent)),
      ['claude', 'codex', 'antigravity'],
      'all agents visible when none are taken',
    );
    await page.locator('.ag-use[data-agent="claude"]').click();
    assert.equal(await page.locator('.ag-use[data-agent="claude"]').getAttribute('aria-pressed'), 'true');
    assert.deepEqual(
      await page.locator('.set-agent:not([hidden])').evaluateAll((els) => els.map((el) => el.dataset.agent)),
      ['claude', 'codex', 'antigravity'],
      'taking the first agent does not hide the other installed agents during this visit',
    );
    // On a later visit, only the taken agent is shown beside Add another.
    await open('library');
    await page.waitForSelector('.lib-title, .shelf, .nothing');
    await open('settings/agents');
    await page.waitForSelector('.ag-use[data-agent="claude"]');
    assert.deepEqual(
      await page.locator('.set-agent:not([hidden])').evaluateAll((els) => els.map((el) => el.dataset.agent)),
      ['claude'],
      'a later visit shows only the taken agent plus Add another',
    );
  });

  await runner.check('Settings Agents shows last-known rows at once at 1920x1080 and updates versions quietly without shifting Private or Sent', async () => {
    await page.setViewportSize({ width: 1920, height: 1080 });
    let holdProbe = false;
    let releaseProbe = null;
    let listNow = [
      { id: 'claude', installed: true, signedIn: true, version: '2.1.4', models: [{ id: 'sonnet', label: 'Sonnet' }, { id: 'opus', label: 'Opus' }] },
      { id: 'codex', installed: true, signedIn: true, version: '0.118.0', models: [] },
      { id: 'antigravity', installed: false, signedIn: false, version: null, models: [] },
    ];
    await page.unroute('**/api/agents');
    await page.route('**/api/agents**', async (r) => {
      if (holdProbe) await new Promise((resolve) => { releaseProbe = resolve; });
      await r.fulfill({ json: listNow });
    });
    await page.route('**/api/mcp/external**', (r) => r.fulfill({
      json: {
        available: true,
        readable: { summary: '3 books, 2 notes' },
        agents: [
          { id: 'claude', installed: true, connected: false, scope: 'off', projects: [] },
          { id: 'codex', installed: true, connected: false, scope: 'off', projects: [] },
          { id: 'antigravity', installed: false, connected: false, scope: 'off', projects: [] },
        ],
      },
    }));
    await page.evaluate(() => {
      window.AX?.store?.set('agents.yours', null);
      window.AX?.store?.set('agents.seen', null);
      window.AX?.store?.set('agents.last', null);
    });
    await open('settings/agents');
    await page.waitForSelector('.set-lines[data-probed="true"] .set-agent[data-agent="claude"]:not([hidden])');
    await page.waitForFunction(() => document.querySelector('.own-reads span')?.textContent?.includes('3 books'));

    const measure = () => page.evaluate(() => {
      const topOf = (name) => {
        const row = [...document.querySelectorAll('.set-line')].find((el) => el.querySelector('.set-name')?.textContent === name);
        return row ? Math.round(row.getBoundingClientRect().top) : null;
      };
      return {
        probed: document.querySelector('.set-lines')?.dataset.probed,
        ownVisible: !document.querySelector('.own-line')?.hidden,
        ownSummary: document.querySelector('.own-reads span')?.textContent?.trim() || '',
        rows: [...document.querySelectorAll('.set-agent:not([hidden])')].map((el) => [
          el.dataset.agent,
          el.querySelector('.ag-use')?.textContent?.trim() || null,
          el.querySelector('.ag-use')?.getAttribute('aria-pressed') || null,
          el.querySelector('.set-soft')?.textContent?.trim() || '',
          el.querySelector('.choice [aria-checked="true"]')?.textContent?.trim() || null,
        ]),
        privateTop: topOf('Private'),
        sentTop: topOf('Sent'),
        writingTop: topOf('While you write'),
        activeAgent: document.activeElement?.classList.contains('ag-use') ? document.activeElement.dataset.agent : null,
      };
    });

    listNow = [
      { id: 'claude', installed: true, signedIn: true, version: '2.2.0', models: [{ id: 'sonnet', label: 'Sonnet' }, { id: 'opus', label: 'Opus' }] },
      { id: 'codex', installed: true, signedIn: true, version: '0.120.0', models: [] },
      { id: 'antigravity', installed: false, signedIn: false, version: null, models: [] },
    ];
    holdProbe = true;
    releaseProbe = null;
    await page.reload();
    await page.waitForSelector('.set-agent[data-agent="claude"]:not([hidden])');
    await page.waitForFunction(() => document.querySelector('.own-reads span')?.textContent?.includes('3 books'));
    await page.locator('.ag-use[data-agent="claude"]').focus();

    const before = await measure();
    assert.equal(before.probed, 'false', 'probe is still in flight');
    assert.equal(before.ownVisible, true, 'own-windows question stands with rows below it');
    assert.equal(before.ownSummary, '3 books, 2 notes', 'own-windows summary stands immediately');
    assert.deepEqual(before.rows, [
      ['claude', 'Using', 'true', '2.1.4', 'Off'],
      ['codex', 'Using', 'true', '0.118.0', 'Off'],
    ], 'last-known agent rows stand immediately before the version probe finishes');
    assert.equal(before.activeAgent, 'claude', 'focus rests on Claude Code toggle');

    holdProbe = false;
    releaseProbe?.();
    await page.waitForSelector('.set-lines[data-probed="true"]');
    const after = await measure();
    assert.deepEqual(after.rows, [
      ['claude', 'Using', 'true', '2.2.0', 'Off'],
      ['codex', 'Using', 'true', '0.120.0', 'Off'],
    ], 'versions update quietly when the probe answers');
    assert.equal(after.activeAgent, 'claude', 'keyboard focus stays on the toggle while versions update');
    assert.ok(Math.abs(after.privateTop - before.privateTop) <= 1, `Private must not shift (${before.privateTop} -> ${after.privateTop})`);
    assert.ok(Math.abs(after.sentTop - before.sentTop) <= 1, `Sent must not shift (${before.sentTop} -> ${after.sentTop})`);
    if (before.writingTop != null && after.writingTop != null) {
      assert.ok(Math.abs(after.writingTop - before.writingTop) <= 1, `While you write must not shift (${before.writingTop} -> ${after.writingTop})`);
    }
    await page.unroute('**/api/mcp/external**');
  });

  await runner.check('Held answers keep remembered folders steady, keep typed folder and caret intact, leave unknown rows quiet under Add another, and mark failed checks', async () => {
    await page.setViewportSize({ width: 1920, height: 1080 });
    let holdAgents = false, agentWaiters = [], failAgents = false;
    let holdOwn = false, ownWaiters = [];
    const flushWaiters = (arr) => { while (arr.length) arr.shift()(); };
    let agentsNow = [
      { id: 'claude', installed: true, signedIn: true, version: '2.1.4', models: [] },
      { id: 'codex', installed: true, signedIn: true, version: '0.118.0', models: [] },
      { id: 'antigravity', installed: false, signedIn: false, version: null, models: [] },
    ];
    let ownNow = {
      available: true,
      readable: { summary: '3 books, 2 notes' },
      agents: [
        { id: 'claude', installed: true, connected: true, scope: 'projects', projects: ['D:\\Work\\Thesis', 'D:\\Work\\Letters'] },
        { id: 'codex', installed: true, connected: false, scope: 'off', projects: [] },
        { id: 'antigravity', installed: false, connected: false, scope: 'off', projects: [] },
      ],
    };
    await page.unroute('**/api/agents**');
    await page.route('**/api/agents**', async (r) => {
      if (holdAgents) await new Promise((res) => { agentWaiters.push(res); });
      if (failAgents) return r.fulfill({ status: 500, json: { error: 'Probe failed' } });
      await r.fulfill({ json: agentsNow });
    });
    await page.route('**/api/mcp/external**', async (r) => {
      if (holdOwn) await new Promise((res) => { ownWaiters.push(res); });
      await r.fulfill({ json: ownNow });
    });

    const tops = () => page.evaluate(() => {
      const topOf = (name) => {
        const row = [...document.querySelectorAll('.set-line')].find((el) => el.querySelector('.set-name')?.textContent === name);
        return row ? Math.round(row.getBoundingClientRect().top) : null;
      };
      return { privateTop: topOf('Private'), sentTop: topOf('Sent') };
    });

    // 1. Connected folders are remembered: holding BOTH /api/agents and /api/mcp/external shows both folders at once with 0 px shift on release.
    await page.evaluate(() => {
      window.AX?.store?.set('agents.yours', ['claude', 'codex']);
      window.AX?.store?.set('agents.seen', ['claude', 'codex']);
      window.AX?.store?.set('agents.last', null);
      window.AX?.store?.set('agents.own.last', null);
    });
    await open('settings/agents');
    await page.waitForSelector('.set-lines[data-probed="true"]');
    await page.waitForSelector('.set-agent[data-agent="claude"] .own-under .see-name');

    holdAgents = true;
    holdOwn = true;
    await page.reload();
    await page.waitForSelector('.set-agent[data-agent="claude"] .own-under .see-name');
    const foldersBefore = await page.locator('.set-agent[data-agent="claude"] .own-under .see-name').allTextContents();
    assert.deepEqual(foldersBefore, ['Thesis', 'Letters'], 'remembered connected folders stand immediately while both answers are held');
    const beforeTops = await tops();
    holdOwn = false; flushWaiters(ownWaiters);
    holdAgents = false; flushWaiters(agentWaiters);
    await page.waitForSelector('.set-lines[data-probed="true"]');
    await page.waitForTimeout(80);
    const afterTops = await tops();
    assert.ok(Math.abs(afterTops.privateTop - beforeTops.privateTop) <= 1, `Private must not shift with connected folders (${beforeTops.privateTop} -> ${afterTops.privateTop})`);
    assert.ok(Math.abs(afterTops.sentTop - beforeTops.sentTop) <= 1, `Sent must not shift with connected folders (${beforeTops.sentTop} -> ${afterTops.sentTop})`);

    // 2. Typing a folder under "In these projects" survives a changed agent answer (one installed, one removed) with exact text and caret.
    ownNow = {
      available: true,
      readable: { summary: '3 books, 2 notes' },
      agents: [
        { id: 'claude', installed: true, connected: false, scope: 'off', projects: [] },
        { id: 'codex', installed: true, connected: false, scope: 'off', projects: [] },
        { id: 'antigravity', installed: false, connected: false, scope: 'off', projects: [] },
      ],
    };
    await open('settings/agents');
    await page.waitForSelector('.set-lines[data-probed="true"]');
    await page.waitForSelector('.set-agent[data-agent="claude"] .choice [aria-checked="true"]');

    agentsNow = [
      { id: 'claude', installed: true, signedIn: true, version: '2.2.0', models: [] },
      { id: 'codex', installed: false, signedIn: false, version: null, models: [] },
      { id: 'antigravity', installed: true, signedIn: true, version: '1.7.0', models: [] },
    ];
    ownNow = {
      available: true,
      readable: { summary: '3 books, 2 notes' },
      agents: [
        { id: 'claude', installed: true, connected: false, scope: 'off', projects: [] },
        { id: 'codex', installed: false, connected: false, scope: 'off', projects: [] },
        { id: 'antigravity', installed: true, connected: false, scope: 'off', projects: [] },
      ],
    };
    holdAgents = true;
    await page.reload();
    await page.waitForSelector('.set-agent[data-agent="claude"] .choice [role="radio"]');
    await page.locator('.set-agent[data-agent="claude"]').getByRole('radio', { name: 'In these projects', exact: true }).click();
    const box = page.getByRole('textbox', { name: 'Folder for Claude Code' });
    await box.waitFor();
    await box.fill('D:\\Work\\Draft');
    await box.evaluate((el) => { el.focus(); el.setSelectionRange(7, 7); });

    const ownRefreshed = page.waitForResponse('**/api/mcp/external**');
    holdAgents = false; flushWaiters(agentWaiters);
    await page.waitForSelector('.set-lines[data-probed="true"]');
    await ownRefreshed;
    await page.waitForTimeout(80);
    const inputState = await page.evaluate(() => {
      const el = document.querySelector('.set-agent[data-agent="claude"] .own-ask input');
      return {
        value: el?.value ?? null,
        focused: Boolean(el && document.activeElement === el),
        start: el?.selectionStart ?? null,
        end: el?.selectionEnd ?? null,
        codexOwnCount: document.querySelectorAll('.set-agent[data-agent="codex"] .choice').length,
      };
    });
    assert.deepEqual(inputState, { value: 'D:\\Work\\Draft', focused: true, start: 7, end: 7, codexOwnCount: 0 }, 'typed folder and caret survive changed probe, and uninstalled row drops stale own-window choice');

    // 3. First visit after update (only agents.yours remembered, no agents.last): "Add another" says nothing about unknown rows instead of "Not installed".
    agentsNow = [
      { id: 'claude', installed: true, signedIn: true, version: '2.2.0', models: [] },
      { id: 'codex', installed: true, signedIn: true, version: '0.120.0', models: [] },
      { id: 'antigravity', installed: false, signedIn: false, version: null, models: [] },
    ];
    await page.evaluate(() => {
      window.AX?.store?.set('agents.yours', ['claude']);
      window.AX?.store?.set('agents.seen', ['claude']);
      window.AX?.store?.set('agents.last', null);
      window.AX?.store?.set('agents.own.last', null);
    });
    holdAgents = true;
    await page.reload();
    await page.waitForSelector('.set-agent[data-agent="claude"]:not([hidden])');
    await page.getByRole('button', { name: 'Add another' }).click();
    const unknownWhileWaiting = await page.evaluate(() => ['codex', 'antigravity'].map((id) => {
      const row = document.querySelector(`.set-agent[data-agent="${id}"]`);
      return {
        id,
        hidden: row.hidden,
        soft: row.querySelector('.set-soft')?.textContent?.trim() || '',
        getIt: row.querySelectorAll('a[href^="https:"]').length,
      };
    }));
    assert.deepEqual(unknownWhileWaiting, [
      { id: 'codex', hidden: false, soft: '', getIt: 0 },
      { id: 'antigravity', hidden: false, soft: '', getIt: 0 },
    ], 'unknown rows under Add another say nothing instead of Not installed before first probe');
    holdAgents = false; flushWaiters(agentWaiters);
    await page.waitForSelector('.set-lines[data-probed="true"]');
    assert.equal(await page.locator('.ag-use[data-agent="codex"]').isVisible(), true, 'Codex becomes Use once probe answers');
    assert.equal(await page.locator('.set-agent[data-agent="antigravity"] .set-soft').textContent(), 'Not installed');

    // 4. Failed check says so on the remembered rows in two or three words ("Could not check").
    failAgents = true;
    holdAgents = true;
    await page.reload();
    await page.waitForSelector('.set-agent[data-agent="claude"]:not([hidden])');
    holdAgents = false; flushWaiters(agentWaiters);
    await page.waitForSelector('.set-lines[data-probed="true"]');
    const failedText = await page.locator('.set-agent[data-agent="claude"] .set-soft').textContent();
    assert.match(failedText, /Could not check/, 'failed probe marks remembered row quietly: ' + failedText);
    assert.match(failedText, /2\.2\.0/, 'failed probe keeps last-known version beside the note: ' + failedText);

    // 5. When ONLY /api/mcp/external fails, remembered own-window state says "Could not check" and Off still sends disconnect even if cached as Off.
    failAgents = false;
    await page.evaluate(() => {
      window.AX?.store?.set('agents.own.last', {
        available: true,
        readable: { summary: 'All of your library' },
        agents: [{ id: 'claude', installed: true, connected: false, leftBehind: false, scope: null, projects: [], byHand: false, problem: null, busy: null, toAdd: [], toRemove: [] }],
      });
    });
    let disconnectCalls = 0;
    await page.unroute('**/api/mcp/external**');
    await page.route('**/api/mcp/external/disconnect', (r) => {
      disconnectCalls++;
      return r.fulfill({ json: {
        available: true,
        readable: { summary: 'All of your library' },
        agents: [{ id: 'claude', installed: true, connected: false, leftBehind: false, scope: null, projects: [], byHand: false, problem: null, busy: null, toAdd: [], toRemove: [] }],
      } });
    });
    await page.route('**/api/mcp/external', (r) => r.fulfill({ status: 500, json: { error: 'External check failed' } }));
    await page.reload();
    await page.waitForSelector('.set-agent[data-agent="claude"] .own-said:has-text("Could not check")');
    assert.match(await page.locator('.own-reads').textContent(), /Could not check/, 'own-window summary notes check failure');
    await page.locator('.set-agent[data-agent="claude"] .choice [data-id="off"]').click();
    await page.waitForFunction(() => document.querySelector('.set-agent[data-agent="claude"] .own-said')?.textContent?.trim() === '');
    assert.equal(disconnectCalls, 1, 'Off sends disconnect even when remembered as Off after a failed own-window check');

    await page.unroute('**/api/mcp/external/disconnect');
    await page.unroute('**/api/mcp/external**');
    await page.unroute('**/api/agents**');
  });

  await runner.check('No page errors occurred', () => {
    assert.deepEqual(errors, []);
  });
} finally {
  await browser.close();
  await srv.stop();
}
process.exit(runner.finish() ? 1 : 0);
