#!/usr/bin/env node
// UI test: Live arrangement through the agents' hand (Part 6) —
// Reader arrangement + Step back, partial refusal counts, Graph arrangement via graph.direct + Step back,
// network failure error handling, and literary question routing back to /api/summon.
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { createSampleEpub, startRealServer, launchBrowser, authenticateContext, createRunner, pressShortcut, nav } from './ui-harness.mjs';

const runner = createRunner();
const epubDir = fs.mkdtempSync(path.join(os.tmpdir(), 'alex-arrange-'));
const epubPath = path.join(epubDir, 'northern-soundings.epub');
const epubPath2 = path.join(epubDir, 'salt-marsh-letters.epub');
fs.writeFileSync(epubPath, createSampleEpub());
fs.writeFileSync(
  epubPath2,
  createSampleEpub({
    title: 'Letters from the Salt Marsh',
    author: 'Thomas Aldridge',
    year: '1908',
    chapters: [
      {
        title: 'Letter I. Winter Tides',
        body: [
          'By November the marsh freezes into pale ribs of ice that mirror the winter sky.',
          'Every lantern along the seawall keeps its own pale ring against the boreal dark.',
        ],
      },
      {
        title: 'Letter II. Bearings',
        body: [
          'The harbour master records each sounding in red ink when fog hides the channel buoys.',
          'Old charts outlive the sandbanks they describe, yet sailors still fold them beside the compass.',
        ],
      },
    ],
  })
);

let srv = null;
let browser = null;
const pageErrors = [];

function makeSse(events) {
  return events
    .map(({ event, data }) => `event: ${event}\ndata: ${JSON.stringify(data)}\n`)
    .join('\n') + '\n';
}

const MOCK_AGENTS = [
  { id: 'claude', installed: true, version: '1.0.0' },
  { id: 'codex', installed: true, version: '1.0.0' },
  { id: 'antigravity', installed: false, version: null },
];

async function openAskAndSubmit(page, text, agentId = 'claude') {
  await nav.clickHead(page, '#ask');
  await page.waitForSelector(`.dl-who button[data-agent="${agentId}"]`, { timeout: 5000 });
  const input = page.locator('.dl-line');
  await input.fill(text);
  await input.press('Enter');
}

try {
  const launching = launchBrowser();
  srv = await startRealServer();
  const importRes = await fetch(`${srv.baseUrl}/api/import`, {
    method: 'POST',
    headers: { ...srv.headers, 'Content-Type': 'application/epub+zip', 'x-filename': 'northern-soundings.epub' },
    body: fs.readFileSync(epubPath),
  });
  if (!importRes.ok) throw new Error('Setup import failed: ' + await importRes.text());
  const imported = await importRes.json();
  const importRes2 = await fetch(`${srv.baseUrl}/api/import`, {
    method: 'POST',
    headers: { ...srv.headers, 'Content-Type': 'application/epub+zip', 'x-filename': 'salt-marsh-letters.epub' },
    body: fs.readFileSync(epubPath2),
  });
  if (!importRes2.ok) throw new Error('Second setup import failed: ' + await importRes2.text());
  const textId = imported.texts[0];
  const readerUrl = `${srv.baseUrl}/ui/index.html?theme=mordant&nohint#reader/${textId}`;
  const graphUrl = `${srv.baseUrl}/ui/index.html?theme=mordant&nohint#graph`;

  browser = await launching;
  const ctx = await browser.newContext({ viewport: { width: 1280, height: 800 } });
  await authenticateContext(ctx, srv);
  const page = await ctx.newPage();
  page.on('pageerror', e => pageErrors.push(e.message));

  await page.route('**/api/agents', route => route.fulfill({
    status: 200,
    contentType: 'application/json',
    body: JSON.stringify(MOCK_AGENTS),
  }));

  // 1. Reader arrangement applied through the hand & Step back restores
  await runner.check('Reader arrangement applies through the hand and Step back restores', async () => {
    let arrangeCalls = 0;
    let summonCalls = 0;

    await page.route('**/api/summon', route => {
      summonCalls++;
      route.fulfill({
        status: 200,
        headers: { 'Content-Type': 'text/event-stream; charset=utf-8' },
        body: makeSse([{ event: 'done', data: { summon: { id: 'unexpected' } } }]),
      });
    });

    await page.route('**/api/arrange', route => {
      arrangeCalls++;
      route.fulfill({
        status: 200,
        headers: { 'Content-Type': 'text/event-stream; charset=utf-8' },
        body: makeSse([
          { event: 'progress', data: { message: 'Reading the page…' } },
          {
            event: 'done',
            data: {
              id: 'arr-01',
              agent: 'claude',
              scope: 'shell',
              say: 'Warmed the paper and quieted the chrome for late reading.',
              do: [
                {
                  agent: 'claude-code',
                  verb: 'tokens.tune',
                  target: { surface: 'reader' },
                  params: { warmth: 0.55, leading: 1.72 },
                  reason: 'Warmer ground and easier leading.',
                },
                {
                  agent: 'claude-code',
                  verb: 'layout.arrange',
                  target: { region: 'chrome' },
                  params: { state: 'quiet' },
                  reason: 'Quiet navigation at night.',
                },
              ],
              refused: [],
              ms: 120,
            },
          },
        ]),
      });
    });

    try {
      await page.goto(readerUrl, { waitUntil: 'load' });
      await page.waitForSelector('.page.reader .blk', { timeout: 6000 });

      const before = await page.evaluate(() => ({
        theme: document.documentElement.dataset.theme,
        light: document.documentElement.dataset.light,
        textSize: document.documentElement.style.getPropertyValue('--text-size'),
        leading: document.documentElement.style.getPropertyValue('--leading'),
        stampHidden: document.getElementById('stamp').hidden,
        chromeQuiet: document.body.classList.contains('chrome-quiet'),
      }));

      if (!before.stampHidden) throw new Error('Expected #stamp to be hidden before arrangement');
      if (before.chromeQuiet) throw new Error('Expected body.chrome-quiet to be false before arrangement');

      await openAskAndSubmit(page, '@claude set this page for reading late at night');

      await page.waitForSelector('.live-arrange-card .arr-say', { timeout: 6000 });
      await page.waitForFunction(() => document.body.classList.contains('chrome-quiet'), undefined, { timeout: 6000 });

      if (arrangeCalls !== 1) throw new Error(`Expected 1 /api/arrange call, got ${arrangeCalls}`);
      if (summonCalls !== 0) throw new Error(`Expected 0 /api/summon calls, got ${summonCalls}`);

      const after = await page.evaluate(() => ({
        chromeQuiet: document.body.classList.contains('chrome-quiet'),
        leading: document.documentElement.style.getPropertyValue('--leading').trim(),
        stampHidden: document.getElementById('stamp').hidden,
        stampText: document.getElementById('stamp').innerText,
        cardText: document.querySelector('.live-arrange-card')?.innerText || '',
        countsEl: document.querySelector('.live-arrange-counts') !== null,
      }));

      if (!after.chromeQuiet) throw new Error('Expected body.chrome-quiet to be true after arrangement');
      if (after.leading !== '1.72') throw new Error(`Expected --leading to be 1.72, got "${after.leading}"`);
      if (after.stampHidden) throw new Error('Expected #stamp to be visible after arrangement');
      if (!/Claude Code/i.test(after.stampText)) {
        throw new Error(`Expected #stamp to mention Claude Code, got "${after.stampText}"`);
      }
      if (!after.cardText.includes('Warmed the paper and quieted the chrome for late reading.')) {
        throw new Error(`Expected agent sentence in .live-arrange-card, got "${after.cardText}"`);
      }
      if (after.countsEl) {
        throw new Error('Expected .live-arrange-counts NOT to be shown when refused is empty');
      }

      // Click Step back and verify restoration
      await page.locator('.live-arrange-card .arr-stepback').click();
      await page.waitForFunction(() => document.getElementById('stamp').hidden === true, undefined, { timeout: 6000 });

      const restored = await page.evaluate(() => ({
        theme: document.documentElement.dataset.theme,
        light: document.documentElement.dataset.light,
        textSize: document.documentElement.style.getPropertyValue('--text-size'),
        leading: document.documentElement.style.getPropertyValue('--leading'),
        stampHidden: document.getElementById('stamp').hidden,
        chromeQuiet: document.body.classList.contains('chrome-quiet'),
      }));

      if (restored.chromeQuiet) throw new Error('Expected body.chrome-quiet to be false after Step back');
      if (restored.leading !== before.leading) {
        throw new Error(`Expected --leading restored to "${before.leading}", got "${restored.leading}"`);
      }
      if (restored.textSize !== before.textSize) {
        throw new Error(`Expected --text-size restored to "${before.textSize}", got "${restored.textSize}"`);
      }
      if (restored.theme !== before.theme || restored.light !== before.light) {
        throw new Error(`Expected theme/light restored to ${before.theme}/${before.light}, got ${restored.theme}/${restored.light}`);
      }
      if (!restored.stampHidden) throw new Error('Expected #stamp to be hidden after Step back');
    } finally {
      await page.unroute('**/api/arrange');
      await page.unroute('**/api/summon');
    }
  });

  // 2. Partial refusal shows "n applied, m refused" only when refused > 0
  await runner.check('partial refusal shows "1 applied, 1 refused" and Step back restores --text-size', async () => {
    await page.route('**/api/arrange', route => {
      route.fulfill({
        status: 200,
        headers: { 'Content-Type': 'text/event-stream; charset=utf-8' },
        body: makeSse([
          { event: 'progress', data: { message: 'Checking contract bounds…' } },
          {
            event: 'done',
            data: {
              id: 'arr-02',
              agent: 'claude',
              scope: 'shell',
              say: 'Set larger body text, leaving your own words untouched.',
              do: [
                {
                  agent: 'claude-code',
                  verb: 'tokens.tune',
                  target: { surface: 'reader' },
                  params: { size: 21 },
                  reason: 'Larger reading text.',
                },
              ],
              refused: [
                { index: 1, verb: 'text.edit', reason: 'Your own words are never changed.' },
              ],
              ms: 95,
            },
          },
        ]),
      });
    });

    try {
      await page.goto(readerUrl, { waitUntil: 'load' });
      await page.waitForSelector('.page.reader .blk', { timeout: 6000 });

      const beforeTextSize = await page.evaluate(() =>
        document.documentElement.style.getPropertyValue('--text-size')
      );

      await openAskAndSubmit(page, '@claude make the text size bigger');

      await page.waitForSelector('.live-arrange-card .live-arrange-counts', { timeout: 6000 });
      const countsLoc = page.locator('.live-arrange-card .live-arrange-counts');
      if (!(await countsLoc.isVisible())) throw new Error('Expected .live-arrange-counts to be visible');
      const countsText = (await countsLoc.innerText()).trim();
      if (!countsText.includes('1 applied, 1 refused')) {
        throw new Error(`Expected "1 applied, 1 refused" in .live-arrange-counts, got "${countsText}"`);
      }

      const appliedTextSize = await page.evaluate(() =>
        document.documentElement.style.getPropertyValue('--text-size').trim()
      );
      if (appliedTextSize !== '21px') {
        throw new Error(`Expected --text-size to be "21px", got "${appliedTextSize}"`);
      }

      await page.locator('.live-arrange-card .arr-stepback').click();
      await page.waitForFunction(() => document.getElementById('stamp').hidden === true, undefined, { timeout: 6000 });

      const restoredTextSize = await page.evaluate(() =>
        document.documentElement.style.getPropertyValue('--text-size')
      );
      if (restoredTextSize !== beforeTextSize) {
        throw new Error(`Expected --text-size restored to "${beforeTextSize}", got "${restoredTextSize}"`);
      }
    } finally {
      await page.unroute('**/api/arrange');
    }
  });

  // 3. Graph place arrangement routes to /api/arrange, applies via graph.direct, and Step back restores
  await runner.check('Graph place arrangement applies via graph.direct and Step back restores', async () => {
    let capturedBody = null;

    await page.route('**/api/arrange', route => {
      try {
        capturedBody = route.request().postDataJSON();
      } catch {
        capturedBody = null;
      }
      route.fulfill({
        status: 200,
        headers: { 'Content-Type': 'text/event-stream; charset=utf-8' },
        body: makeSse([
          { event: 'progress', data: { message: 'Setting the celestial plate…' } },
          {
            event: 'done',
            data: {
              id: 'arr-03',
              agent: 'claude',
              scope: 'graph',
              graph: 'celestial',
              say: 'Set a boreal night sky for winter.',
              do: [
                {
                  agent: 'claude',
                  verb: 'ink',
                  target: null,
                  params: { condition: 'night', tint: 'boreal' },
                  reason: 'Winter night plate.',
                },
              ],
              refused: [],
              ms: 140,
            },
          },
        ]),
      });
    });

    try {
      await page.goto(graphUrl, { waitUntil: 'load' });
      await page.waitForSelector('.page.graph .gfoot', { timeout: 8000 });
      await nav.graph(page, 'Uranographia');

      await page.waitForFunction(
        () => !!document.querySelector('#graph-host[data-state="ready"][data-graph="celestial"]'),
        undefined,
        { timeout: 15000 }
      );

      await openAskAndSubmit(page, '@claude make this look like a winter night');

      await page.waitForSelector('.live-arrange-card .arr-say', { timeout: 8000 });

      if (!capturedBody) throw new Error('Expected /api/arrange to receive a JSON body');
      if (capturedBody.place !== 'graph') {
        throw new Error(`Expected place "graph" in /api/arrange payload, got "${capturedBody.place}"`);
      }
      if (capturedBody.graph !== 'celestial') {
        throw new Error(`Expected graph "celestial" in /api/arrange payload, got "${capturedBody.graph}"`);
      }

      // Wait for graph.direct entry to be applied in hand log & window.alexandria.log
      await page.waitForFunction(() => {
        return window.alexandria.log.at(-1)?.status === 'applied';
      }, undefined, { timeout: 6000 });

      const stampInfo = await page.evaluate(() => ({
        hidden: document.getElementById('stamp').hidden,
        text: document.getElementById('stamp').innerText,
      }));
      if (stampInfo.hidden) throw new Error('Expected #stamp to be visible after graph arrangement');
      if (!/Claude Code/i.test(stampInfo.text)) {
        throw new Error(`Expected #stamp to mention Claude Code, got "${stampInfo.text}"`);
      }

      const stateSaved = page.waitForResponse(
        res => res.url().includes('/api/state') && res.request().method() === 'PUT' && res.status() === 200,
        { timeout: 5000 }
      ).catch(() => {});
      await page.locator('.live-arrange-card .arr-stepback').click();

      await page.waitForFunction(() => {
        return window.alexandria.log.at(-1)?.status === 'stepped-back' && document.getElementById('stamp').hidden === true;
      }, undefined, { timeout: 6000 });
      await stateSaved;
    } finally {
      await page.unroute('**/api/arrange');
    }
  });

  // 4. Network failure on /api/arrange shows one plain error line and leaves page untouched
  await runner.check('network failure on /api/arrange shows one plain error line and leaves page untouched', async () => {
    await page.route('**/api/arrange', route => route.abort('internetdisconnected'));

    try {
      await page.goto('about:blank'); // the graph goes with its page: drawn in software, it would hold up everything after it
      await page.goto(readerUrl, { waitUntil: 'load' });
      await page.waitForSelector('.page.reader .blk', { timeout: 6000 });

      const before = await page.evaluate(() => ({
        theme: document.documentElement.dataset.theme,
        light: document.documentElement.dataset.light,
        leading: document.documentElement.style.getPropertyValue('--leading'),
        textSize: document.documentElement.style.getPropertyValue('--text-size'),
        chromeQuiet: document.body.classList.contains('chrome-quiet'),
        stampHidden: document.getElementById('stamp').hidden,
        logLen: (window.alexandria?.log || []).length,
      }));

      await openAskAndSubmit(page, '@claude make this warmer for night');

      await page.waitForSelector('.live-arrange-card .live-summon-err', { timeout: 6000 });
      const errLoc = page.locator('.live-arrange-card .live-summon-err');
      if (!(await errLoc.isVisible())) throw new Error('Expected .live-summon-err to be visible');
      const errText = (await errLoc.innerText()).trim();
      if (!errText || !/network|unavailable|reach|agent|offline/i.test(errText)) {
        throw new Error(`Expected plain network error line, got "${errText}"`);
      }

      const after = await page.evaluate(() => ({
        theme: document.documentElement.dataset.theme,
        light: document.documentElement.dataset.light,
        leading: document.documentElement.style.getPropertyValue('--leading'),
        textSize: document.documentElement.style.getPropertyValue('--text-size'),
        chromeQuiet: document.body.classList.contains('chrome-quiet'),
        stampHidden: document.getElementById('stamp').hidden,
        logLen: (window.alexandria?.log || []).length,
      }));

      if (!after.stampHidden) throw new Error('Expected #stamp to stay hidden on network error');
      if (
        after.theme !== before.theme ||
        after.light !== before.light ||
        after.leading !== before.leading ||
        after.textSize !== before.textSize ||
        after.chromeQuiet !== before.chromeQuiet ||
        after.logLen !== before.logLen
      ) {
        throw new Error('Expected page and hand log to remain untouched on /api/arrange network failure');
      }
    } finally {
      await page.unroute('**/api/arrange');
    }
  });

  // 5. A question in the Reader goes to /api/summon, and so does a sentence that only names a quiet or a day (not /api/arrange)
  await runner.check('what is no order routes to /api/summon in the Reader and not to /api/arrange', async () => {
    let summonCalls = 0;
    let arrangeCalls = 0;

    await page.route('**/api/arrange', route => {
      arrangeCalls++;
      route.fulfill({
        status: 200,
        headers: { 'Content-Type': 'text/event-stream; charset=utf-8' },
        body: makeSse([{ event: 'done', data: { id: 'unexpected', do: [], say: 'Unexpected arrange', refused: [] } }]),
      });
    });

    await page.route('**/api/summon', route => {
      summonCalls++;
      route.fulfill({
        status: 200,
        headers: { 'Content-Type': 'text/event-stream; charset=utf-8' },
        body: makeSse([
          { event: 'delta', data: { text: 'A benchmark cut into stone above the highest tide.' } },
          {
            event: 'done',
            data: {
              summon: {
                id: 's-101',
                date: '2026-12-20',
                surface: 'reader',
                agent: 'claude',
                anchor: { ref: `${textId}:1`, quote: 'mark cut into stone' },
                prompt: 'What is cut into stone here?',
                response: ['A benchmark cut into stone above the highest tide.'],
                residue: {
                  gloss: 'A benchmark cut into stone above the highest tide.',
                  crossrefs: [],
                  memory: [],
                },
              },
            },
          },
        ]),
      });
    });

    try {
      for (const [i, say] of ['What is cut into stone here?', 'The quiet in this chapter frightens me', 'Can you give me more background on the author?'].entries()) {
        await page.goto('about:blank');
        await page.goto(readerUrl, { waitUntil: 'load' });
        await page.waitForSelector('.page.reader .blk', { timeout: 6000 });

        await openAskAndSubmit(page, '@claude ' + say);

        await page.waitForFunction(
          () => document.querySelector('.summon.answer .ans-body')?.innerText.includes('benchmark cut into stone'),
          undefined,
          { timeout: 6000 }
        );

        if (summonCalls !== i + 1) throw new Error(`${say}: expected ${i + 1} /api/summon calls, got ${summonCalls}`);
        if (arrangeCalls !== 0) throw new Error(`${say}: expected 0 /api/arrange calls, got ${arrangeCalls}`);
      }
      // What tells an order from a question does not come: what you say is a question, sent once.
      let tried = 0;
      await page.route('**/js/orders.js', route => { tried++; route.fulfill({ status: 500, body: '' }); });
      await page.goto('about:blank');
      await page.goto(readerUrl, { waitUntil: 'load' });
      await page.waitForSelector('.page.reader .blk', { timeout: 6000 });
      await openAskAndSubmit(page, '@claude What is cut into stone here?');
      await page.waitForFunction(() => document.querySelector('.summon.answer .ans-body')?.innerText.includes('benchmark cut into stone'), undefined, { timeout: 6000 });
      if (summonCalls !== 4) throw new Error('without orders.js: expected one more /api/summon call, got ' + (summonCalls - 3));
      if (tried > 3) throw new Error('orders.js was asked for ' + tried + ' times');
    } finally {
      await page.unroute('**/js/orders.js');
      await page.unroute('**/api/summon');
      await page.unroute('**/api/arrange');
    }
  });

  // Which is which, in many sentences: tests/orders.mjs. Here only that the page asks it, with its own themes.
  await runner.check('the page knows an order from a question, and its themes by their names', async () => {
    const got = await page.evaluate(async () => {
      const { ordersCome, shouldArrange } = await import('/ui/js/arrange.js');
      await ordersCome();
      return ['Switch to Fair Sheet', 'Switch to the present tense', '@claude make it darker', '@claude which theme does he return to'].map(x => shouldArrange(x, 'reader'));
    });
    if (JSON.stringify(got) !== '[true,false,true,false]') throw new Error('taken for the other: ' + got);
  });

  // 6. Extended shell options (library.order title/year, library.pull ids, list.arrange notes) apply cleanly and survive reload + Step back
  await runner.check('extended shell options apply in browser, survive reload and archive redraws, and Step back persists', async () => {
    const libraryUrl = `${srv.baseUrl}/ui/index.html?theme=mordant&nohint#library`;
    await page.goto(libraryUrl, { waitUntil: 'load' });
    await page.waitForSelector('.page.library .shelf', { timeout: 6000 });

    const workId = imported.work.id;
    const directRes = await page.evaluate((wid) => {
      const r1 = window.alexandria.direct([
        { agent: 'codex', verb: 'library.order', target: { surface: 'library' }, params: { by: 'year' }, reason: 'Stand by year.' },
      ]);
      const r2 = window.alexandria.direct([
        { agent: 'codex', verb: 'library.order', target: { surface: 'library' }, params: { by: 'title' }, reason: 'Stand by title.' },
      ]);
      const r3 = window.alexandria.direct([
        { agent: 'claude-code', verb: 'library.pull', target: { surface: 'library' }, params: { ids: [wid], label: 'Northern coast' }, reason: 'Pull northern work.' },
      ]);
      const r4 = window.alexandria.direct([
        { agent: 'antigravity', verb: 'list.arrange', target: { surface: 'notes' }, params: { list: 'notes', order: 'chronological' }, reason: 'Oldest notes first.' },
      ]);
      const r5 = window.alexandria.direct([
        { agent: 'claude-code', verb: 'tokens.tune', target: { surface: 'reader' }, params: { leading: 1.74 }, reason: 'Open leading.' },
        { agent: 'claude-code', verb: 'layout.arrange', target: { region: 'chrome' }, params: { state: 'quiet' }, reason: 'Quiet bar.' },
      ]);
      return { r1, r2, r3, r4, r5, desc: window.alexandria.describe() };
    }, workId);

    for (const [k, arr] of Object.entries({ r1: directRes.r1, r2: directRes.r2, r3: directRes.r3, r4: directRes.r4, r5: directRes.r5 })) {
      if (!arr.every(x => x.status === 'applied')) {
        throw new Error(`Expected ${k} to apply cleanly, got ${JSON.stringify(arr)}`);
      }
    }
    if (!directRes.desc.includes('order=title') || !directRes.desc.includes('Northern coast')) {
      throw new Error(`Expected library state reflected in hand.describe(), got: ${directRes.desc}`);
    }

    // Wait for debounced store PUT /api/state to flush, then reload the page.
    await page.evaluate(() => window.AX.store.settled());
    await page.reload({ waitUntil: 'load' });
    await page.waitForSelector('.page.library .shelf', { timeout: 6000 });

    const afterReload = await page.evaluate(() => ({
      leading: document.documentElement.style.getPropertyValue('--leading'),
      chromeQuiet: document.body.classList.contains('chrome-quiet'),
      stampHidden: document.getElementById('stamp').hidden,
      stampText: document.getElementById('stamp').textContent,
      desc: window.alexandria.describe(),
    }));
    if (afterReload.leading !== '1.74' || !afterReload.chromeQuiet || afterReload.stampHidden) {
      throw new Error(`Expected arrangements to survive reload, got ${JSON.stringify(afterReload)}`);
    }
    if (!afterReload.desc.includes('order=title') || !afterReload.desc.includes('Northern coast')) {
      throw new Error(`Expected library pull/order to survive reload, got: ${afterReload.desc}`);
    }

    // Step back undoes the last batch (leading + chrome quiet) whole, and stays undone after reload.
    await page.locator('#stamp .st-back').click();
    await page.evaluate(() => window.AX.store.settled());
    await page.reload({ waitUntil: 'load' });
    await page.waitForSelector('.page.library .shelf', { timeout: 6000 });

    const afterStepBackReload = await page.evaluate(() => ({
      leading: document.documentElement.style.getPropertyValue('--leading'),
      chromeQuiet: document.body.classList.contains('chrome-quiet'),
      desc: window.alexandria.describe(),
    }));
    if (afterStepBackReload.leading || afterStepBackReload.chromeQuiet) {
      throw new Error(`Expected stepped-back batch to stay undone after reload, got ${JSON.stringify(afterStepBackReload)}`);
    }
    if (!afterStepBackReload.desc.includes('Northern coast')) {
      throw new Error(`Expected earlier batches to remain active after stepping back last batch, got: ${afterStepBackReload.desc}`);
    }

    // Revert all cleanly before next check.
    await page.evaluate(() => window.alexandria.revert());
    await page.evaluate(() => window.AX.store.settled());
  });

  // 7. Graph arrangement survives reload and archive:changed redraw, and arrangeState sends lastOpen
  await runner.check('graph arrangement survives reload and archive redraw, and arrangeState sends lastOpen', async () => {
    await page.goto(readerUrl, { waitUntil: 'load' });
    await page.waitForSelector('.page.reader .blk', { timeout: 6000 });
    await page.evaluate(() => window.AX.store.settled());

    let capturedArrangeBody = null;
    await page.route('**/api/arrange', route => {
      capturedArrangeBody = JSON.parse(route.request().postData() || '{}');
      route.fulfill({
        status: 200,
        headers: { 'Content-Type': 'text/event-stream; charset=utf-8' },
        body: makeSse([
          {
            event: 'done',
            data: {
              id: 'arr-graph-persist',
              agent: 'codex',
              scope: 'graph',
              graph: 'celestial',
              say: 'Switched to daytime copperplate chart.',
              do: [{ verb: 'ink', target: null, params: { condition: 'chart' }, reason: 'Daytime chart.' }],
              refused: [],
              ms: 40,
            },
          },
        ]),
      });
    });

    try {
      await page.goto(graphUrl, { waitUntil: 'load' });
      await page.waitForSelector('#graph-host[data-state="ready"]', { timeout: 15000 });

      await openAskAndSubmit(page, '@codex Make it look like a chart', 'codex');
      await page.waitForFunction(
        () => window.alexandria?.log?.some(e => e.status === 'applied' && /arranged/i.test(e.said)),
        undefined,
        { timeout: 10000 }
      );

      if (!capturedArrangeBody?.state?.lastOpen?.book?.id) {
        throw new Error(`Expected arrangeState on Graph to include lastOpen.book, got ${JSON.stringify(capturedArrangeBody?.state?.lastOpen)}`);
      }

      // Reload the Graph page and verify the graph arrangement stays applied and replays onto the fresh iframe.
      await page.evaluate(() => window.AX.store.settled());
      await page.reload({ waitUntil: 'load' });
      await page.waitForSelector('#graph-host[data-state="ready"]', { timeout: 15000 });

      const afterGraphReload = await page.evaluate(() => ({
        stampHidden: document.getElementById('stamp').hidden,
        activeGraph: window.alexandria?.log?.filter(e => e.status === 'applied' && /arranged/i.test(e.said)).length || 0,
      }));
      if (afterGraphReload.stampHidden || afterGraphReload.activeGraph < 1) {
        throw new Error(`Expected graph arrangement to survive reload, got ${JSON.stringify(afterGraphReload)}`);
      }

      // Trigger an archive:changed refresh and verify the graph arrangement is NOT marked 'left' and stays applied.
      await page.evaluate(() => window.AX.live.refreshCorpus());
      await page.waitForSelector('#graph-host[data-state="ready"]', { timeout: 15000 });
      const afterRefresh = await page.evaluate(() => ({
        stampHidden: document.getElementById('stamp').hidden,
        activeGraph: window.alexandria?.log?.filter(e => e.status === 'applied' && /arranged/i.test(e.said)).length || 0,
      }));
      if (afterRefresh.stampHidden || afterRefresh.activeGraph < 1) {
        throw new Error(`Expected graph arrangement to survive archive:changed redraw, got ${JSON.stringify(afterRefresh)}`);
      }

      await page.evaluate(() => window.alexandria.revert());
      await page.evaluate(() => window.AX.store.settled());
    } finally {
      await page.unroute('**/api/arrange');
    }
  });

  // 8. Pressing D keeps an agent-chosen theme while toggling light, and clicking Daybook or pressing N supersedes a Notes list filter
  await runner.check('pressing D keeps agent theme while toggling light, and Daybook / N supersedes Notes list filter', async () => {
    const libraryUrl = `${srv.baseUrl}/ui/index.html?theme=mordant&nohint#library`;
    await page.goto(libraryUrl, { waitUntil: 'load' });
    await page.waitForSelector('.page.library .shelf', { timeout: 6000 });

    await page.evaluate(() => {
      window.alexandria.revert();
      window.alexandria.direct([
        { agent: 'codex', verb: 'theme.switch', target: {}, params: { theme: 'proof', light: 'night' }, reason: 'Switch to Proof night.' },
      ]);
    });
    // The page wears a theme once its sheet is here.
    await page.waitForFunction(() => document.documentElement.dataset.theme === 'proof', undefined, { timeout: 5000 });
    const beforeD = await page.evaluate(() => ({
      theme: document.documentElement.dataset.theme,
      light: document.documentElement.dataset.light,
    }));
    if (beforeD.theme !== 'proof' || beforeD.light !== 'night') {
      throw new Error(`Expected proof/night before D, got ${JSON.stringify(beforeD)}`);
    }

    await page.keyboard.press('d');
    await page.waitForFunction(() => document.documentElement.dataset.light === 'day', undefined, { timeout: 5000 });
    const afterD = await page.evaluate(() => ({
      theme: document.documentElement.dataset.theme,
      light: document.documentElement.dataset.light,
    }));
    if (afterD.theme !== 'proof' || afterD.light !== 'day') {
      throw new Error(`Pressing D must keep proof theme and toggle light to day, got ${JSON.stringify(afterD)}`);
    }
    // The light is yours now: what the agent did is still told as it did it.
    const told = () => page.evaluate(() => window.alexandria.log.at(-1).said);
    const saidAfterD = await told();
    if (!/ to Progressive Proof, negative$/.test(saidAfterD)) throw new Error(`The agent chose the night, not the day you chose: “${saidAfterD}”`);

    await page.evaluate(() => window.AX.store.settled());
    await page.reload({ waitUntil: 'load' });
    await page.waitForSelector('.page.library .shelf', { timeout: 6000 });
    const afterDReload = await page.evaluate(() => ({
      theme: document.documentElement.dataset.theme,
      light: document.documentElement.dataset.light,
    }));
    if (afterDReload.theme !== 'proof' || afterDReload.light !== 'day') {
      throw new Error(`Reload after D must keep proof/day, got ${JSON.stringify(afterDReload)}`);
    }
    if ((await told()) !== saidAfterD) throw new Error(`Reload changed what the log says: “${await told()}”`);

    // Notes: agent filters to notes beside books; clicking Daybook restores today's writable entry.
    await page.goto(`${srv.baseUrl}/ui/index.html?theme=mordant&nohint#human-memory`, { waitUntil: 'load' });
    await page.waitForSelector('.page.nts', { timeout: 6000 });
    await page.evaluate(() => {
      window.alexandria.direct([
        { agent: 'codex', verb: 'list.arrange', target: { surface: 'notes' }, params: { list: 'notes' }, reason: 'Notes in books only.' },
      ]);
    });
    await nav.notesCol(page).locator('.nc-day').waitFor({ state: 'visible', timeout: 5000 });
    await nav.notesCol(page).locator('.nc-day').click();
    await page.waitForSelector('.page.nts .db-day.today textarea, .page.nts .db-day.today [contenteditable]', { timeout: 5000 });

    // Apply again and press N: it makes a note, whatever the list is arranged to hold.
    await page.evaluate(() => {
      window.alexandria.direct([
        { agent: 'codex', verb: 'list.arrange', target: { surface: 'notes' }, params: { list: 'notes' }, reason: 'Notes in books only.' },
      ]);
    });
    await page.keyboard.press('n');
    await page.waitForSelector('.page.nts .ns-title', { timeout: 5000 });

    await page.evaluate(() => window.alexandria.revert());
    await page.evaluate(() => window.AX.store.settled());
  });

  // 8b. Hand panel disabled when idle, keyboard Hold keeps focus, and D preserves kept-view light and Step back consistency
  await runner.check('hand panel disables idle controls, holds with Space without losing focus, and D keeps saved view light intact', async () => {
    await page.goto(`${srv.baseUrl}/ui/index.html?theme=mordant&light=day&nohint#library`, { waitUntil: 'load' });
    await page.waitForSelector('.page.library .shelf', { timeout: 6000 });
    await page.evaluate(() => window.alexandria.revert());

    // Open hand panel with nothing active: all three controls disabled, no ready-made requests, revert() does not claim it reverted.
    await page.keyboard.press('h');
    await page.waitForSelector('#hand:not([hidden])', { timeout: 5000 });
    const idleState = await page.evaluate(() => [...document.querySelectorAll('#hand .hand-ctl button')].map(b => ({ text: b.textContent.trim(), disabled: b.disabled })));
    if (!idleState.length || idleState.some(b => !b.disabled)) {
      throw new Error(`Expected all idle hand controls to be disabled, got ${JSON.stringify(idleState)}`);
    }

    // Apply a theme.switch to proof/night and keep it as a view.
    await page.evaluate(() => {
      window.alexandria.direct([
        { agent: 'claude', verb: 'theme.switch', params: { theme: 'proof', light: 'night' }, reason: 'Proof night.' },
      ]);
    });
    await page.waitForFunction(() => document.documentElement.dataset.theme === 'proof' && document.documentElement.dataset.light === 'night', undefined, { timeout: 5000 });
    await page.locator('#stamp .st-keep').click();
    await page.waitForSelector('#hand .views button', { timeout: 5000 });

    // As it was, held with Space, keeps holding and retains focus on the button until keyup.
    const holdButton = page.locator('#hand .hand-ctl button', { hasText: 'As it was' });
    await holdButton.focus();
    await page.keyboard.down('Space');
    await page.waitForTimeout(80);
    const held = await page.evaluate(() => ({
      holding: document.body.classList.contains('holding'),
      theme: document.documentElement.dataset.theme,
      focusedText: document.activeElement?.textContent?.trim() || '',
    }));
    if (!held.holding || held.theme !== 'mordant' || held.focusedText !== 'As it was') {
      throw new Error(`Expected Space hold to stay active and focused on button, got ${JSON.stringify(held)}`);
    }
    await page.keyboard.up('Space');
    await page.waitForFunction(() => !document.body.classList.contains('holding') && document.documentElement.dataset.theme === 'proof', undefined, { timeout: 5000 });
    await page.keyboard.press('Escape');

    // Press D to toggle proof night -> day; Step back must return to mordant/day (matching reload), and reapplying kept view must restore proof/night.
    await page.keyboard.press('d');
    await page.waitForFunction(() => document.documentElement.dataset.light === 'day', undefined, { timeout: 5000 });
    await page.locator('#stamp .st-back').click();
    await page.waitForFunction(() => document.documentElement.dataset.theme === 'mordant', undefined, { timeout: 5000 });
    const afterStepBack = await page.evaluate(() => ({
      theme: document.documentElement.dataset.theme,
      light: document.documentElement.dataset.light,
    }));
    if (afterStepBack.theme !== 'mordant' || afterStepBack.light !== 'day') {
      throw new Error(`Expected Step back after D to match mordant/day, got ${JSON.stringify(afterStepBack)}`);
    }
    await page.evaluate(() => window.AX.store.settled());
    await page.reload({ waitUntil: 'load' });
    await page.waitForSelector('.page.library .shelf', { timeout: 6000 });
    const afterReload = await page.evaluate(() => ({
      theme: document.documentElement.dataset.theme,
      light: document.documentElement.dataset.light,
    }));
    if (afterReload.theme !== afterStepBack.theme || afterReload.light !== afterStepBack.light) {
      throw new Error(`Step back (${JSON.stringify(afterStepBack)}) disagreed with reload (${JSON.stringify(afterReload)})`);
    }

    // Reapply kept view: must still restore proof/night, not proof/day.
    await page.keyboard.press('h');
    await page.waitForSelector('#hand .views button', { timeout: 5000 });
    await page.locator('#hand .views button').first().click();
    await page.waitForFunction(() => document.documentElement.dataset.theme === 'proof' && document.documentElement.dataset.light === 'night', undefined, { timeout: 5000 });
    await page.keyboard.press('Escape');

    // Kept in the light you chose, a view comes back in that light, and still says what the agent did.
    const pressD = () => pressShortcut(page, 'd'); // a letter straight after another is taken for typing
    await pressD();
    await page.waitForFunction(() => document.documentElement.dataset.light === 'day', undefined, { timeout: 5000 });
    await page.locator('#stamp .st-keep').click();
    await page.evaluate(() => window.alexandria.revert());
    await page.waitForFunction(() => document.documentElement.dataset.theme === 'mordant', undefined, { timeout: 5000 });
    await pressD();
    await page.waitForFunction(() => document.documentElement.dataset.light === 'night', undefined, { timeout: 5000 });
    await page.evaluate(async () => (await import('/ui/js/hand.js')).hand.applyView(window.alexandria.views().at(-1).name));
    const ofYours = await page.evaluate(() => ({
      theme: document.documentElement.dataset.theme,
      light: document.documentElement.dataset.light,
      said: window.alexandria.log.at(-1).said,
    }));
    if (ofYours.theme !== 'proof' || ofYours.light !== 'day' || !/negative$/.test(ofYours.said)) {
      throw new Error(`A view kept in your light must come back in it, got ${JSON.stringify(ofYours)}`);
    }
    await page.evaluate(() => window.alexandria.revert());
    await pressD();
    await page.waitForFunction(() => document.documentElement.dataset.light === 'day', undefined, { timeout: 5000 });

    // When light follows the computer and OS switches to dark while on an agent theme, Step back must show dark too (matching reload).
    await page.emulateMedia({ colorScheme: 'light' });
    await page.goto(`${srv.baseUrl}/ui/index.html?nohint#settings/look`, { waitUntil: 'load' });
    await page.waitForSelector('.choice [data-id="computer"]', { timeout: 6000 });
    await page.click('.choice [data-id="computer"]');
    await page.waitForFunction(() => document.documentElement.dataset.light === 'day', undefined, { timeout: 5000 });
    await page.evaluate(() => {
      window.alexandria.direct([
        { agent: 'claude', verb: 'theme.switch', params: { theme: 'proof', light: 'day' }, reason: 'Proof day.' },
      ]);
    });
    await page.waitForFunction(() => document.documentElement.dataset.theme === 'proof', undefined, { timeout: 5000 });
    await page.emulateMedia({ colorScheme: 'dark' });
    await page.waitForFunction(() => document.documentElement.dataset.light === 'night', undefined, { timeout: 5000 });
    await page.locator('#stamp .st-back').click();
    await page.waitForFunction(() => document.documentElement.dataset.theme === 'mordant', undefined, { timeout: 5000 });
    const osStepBack = await page.evaluate(() => ({ theme: document.documentElement.dataset.theme, light: document.documentElement.dataset.light }));
    if (osStepBack.theme !== 'mordant' || osStepBack.light !== 'night') {
      throw new Error(`Expected Step back under followsComputer dark mode to show mordant/night, got ${JSON.stringify(osStepBack)}`);
    }
    await page.evaluate(() => window.AX.store.settled());
    await page.reload({ waitUntil: 'load' });
    await page.waitForFunction(() => document.documentElement.dataset.theme === 'mordant', undefined, { timeout: 6000 });
    const osReload = await page.evaluate(() => ({ theme: document.documentElement.dataset.theme, light: document.documentElement.dataset.light }));
    if (osReload.light !== osStepBack.light) {
      throw new Error(`Step back (${JSON.stringify(osStepBack)}) disagreed with reload (${JSON.stringify(osReload)}) under followsComputer`);
    }
    // Switching off followsComputer by pressing D on an agent theme while OS is dark must also keep Step back aligned with reload.
    await page.evaluate(() => {
      window.alexandria.direct([
        { agent: 'claude', verb: 'theme.switch', params: { theme: 'proof', light: 'night' }, reason: 'Proof night.' },
      ]);
    });
    await page.waitForFunction(() => document.documentElement.dataset.theme === 'proof' && document.documentElement.dataset.light === 'night', undefined, { timeout: 5000 });
    await page.keyboard.press('d');
    await page.waitForFunction(() => document.documentElement.dataset.light === 'day', undefined, { timeout: 5000 });
    await page.locator('#stamp .st-back').click();
    await page.waitForFunction(() => document.documentElement.dataset.theme === 'mordant', undefined, { timeout: 5000 });
    const leaveOsStepBack = await page.evaluate(() => ({ theme: document.documentElement.dataset.theme, light: document.documentElement.dataset.light }));
    await page.evaluate(() => window.AX.store.settled());
    await page.reload({ waitUntil: 'load' });
    await page.waitForFunction(() => document.documentElement.dataset.theme === 'mordant', undefined, { timeout: 6000 });
    const leaveOsReload = await page.evaluate(() => ({ theme: document.documentElement.dataset.theme, light: document.documentElement.dataset.light }));
    if (leaveOsStepBack.light !== 'day' || leaveOsReload.light !== leaveOsStepBack.light) {
      throw new Error(`Leaving followsComputer via D disagreed: stepBack=${JSON.stringify(leaveOsStepBack)} reload=${JSON.stringify(leaveOsReload)}`);
    }
    await page.emulateMedia({ colorScheme: 'light' });
    await page.click('.choice [data-id="day"]');
  });

  await runner.check('beside the agents\' hand a place has all its buttons in reach, and the hand shows plainly when there is nothing to step back', async () => {
    await page.goto(`${srv.baseUrl}/ui/index.html?theme=mordant&light=day&nohint&fresh=1#library`, { waitUntil: 'load' });
    await page.waitForSelector('.page.library .shelf', { timeout: 6000 });
    await page.keyboard.press('h');
    await page.waitForSelector('#hand:not([hidden])', { timeout: 5000 });
    const fresh = await page.evaluate(() => ({ said: document.querySelector('#hand .hand-none')?.textContent, buttons: document.querySelectorAll('#hand .hand-ctl button').length }));
    if (fresh.said !== 'Nothing yet' || fresh.buttons) throw new Error('Nothing was arranged yet: ' + JSON.stringify(fresh));
    await page.evaluate(() => { window.alexandria.direct([{ agent: 'claude', verb: 'library.order', params: { by: 'author' }, reason: 'By author.' }]); });
    const look = () => page.$$eval('#hand .hand-ctl button', all => all.map(b => [b.disabled, Number(getComputedStyle(b).opacity)]));
    await page.waitForSelector('#hand .hand-ctl button', { timeout: 5000 });
    const alive = await look();
    await page.evaluate(() => window.alexandria.revert());
    await page.waitForSelector('#hand .hand-ctl button:disabled', { timeout: 5000 });
    const idle = await look();
    if (alive.some(([off, opacity]) => off || opacity < 1) || idle.some(([off, opacity]) => !off || opacity > 0.6)) throw new Error('A button that does nothing looks like one that does: ' + JSON.stringify({ alive, idle }));

    for (const [name, address, there] of [['Library', '#library', '.page.library .shelf'], ['Details', `#library/${imported.work.id}/details`, '.page.book-sheet .bs-title'], ['Notes', '#human-memory/daybook', '.page.nts .db-day.today'], ['Sources', '#sources', '.page.sources'], ['Settings', '#settings', '.page.settings']]) {
      await page.evaluate(to => { location.hash = to; }, address);
      await page.waitForSelector(there, { timeout: 6000 });
      const under = () => page.evaluate(() => {
        const edge = document.getElementById('hand').getBoundingClientRect().left;
        return [...document.querySelectorAll('#main :is(button, a, input, textarea, [role=radio], [role=option])')]
          .filter(e => e.checkVisibility({ visibilityProperty: true }) && !e.closest('.sr-only') && e.getBoundingClientRect().width > 0 && e.getBoundingClientRect().right > edge + 1)
          .map(e => (e.getAttribute('aria-label') || e.textContent || e.className).trim().slice(0, 30));
      });
      // The shelf measures itself again a moment after the hand has come.
      for (let i = 0; i < 80 && (await under()).length; i++) await page.waitForTimeout(25);
      const lost = await under();
      if (await page.locator('#hand').isHidden()) throw new Error('The hand closed on the way to ' + name);
      if (lost.length) throw new Error(`In ${name} this lies under the hand: ${lost.join(', ')}`);
      if (name === 'Notes') { const wide = await page.locator('.nt-leaf').evaluate(e => e.getBoundingClientRect().width); if (wide < 440) throw new Error('The leaf you write on is only ' + Math.round(wide) + ' px wide');
        await page.setViewportSize({ width: 1600, height: 900 }); const side = await page.locator('.nt-side').isVisible(); await page.setViewportSize({ width: 1280, height: 800 }); if (!side) throw new Error('In a window with room for them the days are gone'); }
    }
    await page.keyboard.press('Escape');
    await page.waitForSelector('#hand[hidden]', { state: 'attached', timeout: 5000 });
  });

  await runner.check('the hand tells the latest first in the app\'s own words, and Step back can be pressed again and again', async () => {
    await page.goto(`${srv.baseUrl}/ui/index.html?theme=mordant&light=day&nohint&fresh=1#library`, { waitUntil: 'load' });
    await page.waitForSelector('.page.library .shelf', { timeout: 6000 });
    await page.evaluate(() => {
      window.alexandria.direct([{ agent: 'claude', verb: 'library.order', params: { by: 'author' }, reason: 'By author.' }]);
      window.alexandria.direct([{ agent: 'codex', verb: 'tokens.tune', params: { size: 20 }, reason: 'Larger letters.' }]);
      window.alexandria.direct([{ agent: 'claude', verb: 'tokens.tune', params: { size: 4 }, reason: 'Tiny letters.' }]);
    });
    await page.keyboard.press('h');
    await page.waitForSelector('#hand:not([hidden]) .he', { timeout: 5000 });
    const hand = () => page.evaluate(() => {
      const el = document.getElementById('hand');
      return {
        words: [...el.querySelectorAll('button')].map(b => b.textContent),
        others: [...el.querySelectorAll('button:not(.word), details, pre')].length,
        names: [...el.querySelectorAll('.he .hs')].map(p => p.textContent.startsWith(p.querySelector('.mk-name').textContent + ' ') && p.querySelector('.mk-name').textContent),
        states: [...el.querySelectorAll('.he')].map(e => e.className.replace(/.*st-/, '')),
        reasons: [...el.querySelectorAll('.he .hr')].map(p => p.textContent),
        at: el.contains(document.activeElement) ? document.activeElement.textContent : document.activeElement?.id || document.activeElement?.tagName,
      };
    });
    const same = (got, want, what) => { if (JSON.stringify(got) !== JSON.stringify(want)) throw new Error(`${what}: ${JSON.stringify(got)}`); };
    const first = await hand();
    same([first.words, first.others], [['Close', 'Step back', 'Undo all', 'As it was'], 0], 'What can be pressed');
    // What the checks before this one did may still stand under these three.
    const three = list => list.slice(0, 3), backed = first.states.filter(x => x === 'stepped-back').length;
    same([first.names, first.states, first.reasons].map(three), [['Claude Code', 'Codex', 'Claude Code'], ['refused', 'applied', 'applied'], ['“Tiny letters.”', '“Larger letters.”', '“By author.”']], 'What was done');

    const back = page.locator('#hand .hand-ctl button', { hasText: 'Step back' });
    await back.focus();
    await page.keyboard.press('Enter');
    await page.waitForFunction(n => document.querySelectorAll('#hand .st-stepped-back').length === n, backed + 1, { timeout: 5000 });
    same((await hand()).at, 'Step back', 'After the first step the focus is on');
    await page.keyboard.press('Enter');
    await page.waitForFunction(n => document.querySelectorAll('#hand .st-stepped-back').length === n, backed + 2, { timeout: 5000 });
    same((await hand()).at, 'Close', 'With nothing left to step back the focus is on');
    await page.keyboard.press('Enter');
    await page.waitForSelector('#hand[hidden]', { state: 'attached', timeout: 5000 });

    // The same in the bar.
    await page.evaluate(() => { for (const size of [20, 22]) window.alexandria.direct([{ agent: 'claude', verb: 'tokens.tune', params: { size }, reason: 'Larger letters.' }]); });
    await page.focus('#stamp .st-back');
    await page.keyboard.press('Enter');
    await page.waitForFunction(() => document.documentElement.style.getPropertyValue('--text-size') === '20px', null, { timeout: 5000 });
    same(await page.evaluate(() => document.activeElement.className), 'st-back', 'In the bar, after the first step the focus is on');
    await page.keyboard.press('Enter');
    await page.waitForSelector('#stamp[hidden]', { state: 'attached', timeout: 5000 });
    same((await hand()).at, 'main', 'In the bar, with nothing left to step back, the focus is on');
  });

  await runner.check('the bar and the hand say only what is so: after Keep, with a long name, from an agent that has no hand here, and after U', async () => {
    await page.goto(`${srv.baseUrl}/ui/index.html?theme=mordant&light=day&nohint&fresh=1#library`, { waitUntil: 'load' });
    await page.waitForSelector('.page.library .shelf', { timeout: 6000 });
    await page.evaluate(name => {
      window.alexandria.direct([{ agent: 'claude', verb: 'tokens.tune', params: { size: 20 }, reason: 'Larger letters.' }]);
      window.alexandria.direct([{ agent: 'claude', verb: 'view.keep', params: { name }, reason: 'For later.' }]);
      window.alexandria.direct([{ agent: 'somebody', verb: 'tokens.tune', params: { size: 19 }, reason: 'Mine.' }]);
      window.alexandria.direct([{ agent: 'claude', verb: 'tokens.tune', params: { size: 21 }, reason: 'Larger still.' }]);
    }, 'N'.repeat(90));
    const shown = () => page.evaluate(() => [...document.getElementById('stamp').childNodes].map(n => n.nodeType === 3 ? 'words: ' + n.data : n.className).filter(x => x !== 'words: '));
    const wrong = [], is = (got, want, what) => { if (JSON.stringify(got) !== JSON.stringify(want)) wrong.push(`${what}: ${JSON.stringify(got)}`); };
    is(await shown(), ['st-name', 'st-what', 'st-back', 'st-keep'], 'In the bar');
    await page.focus('#stamp .st-back');
    await page.keyboard.down('u');
    await page.waitForSelector('body.holding', { timeout: 5000 });
    await page.keyboard.up('u');
    await page.waitForSelector('body:not(.holding)', { timeout: 5000 });
    is(await page.evaluate(() => document.activeElement.className), 'st-back', 'After U the focus is on');
    await page.locator('#stamp .st-keep').click();
    await page.waitForSelector('#stamp .st-keep', { state: 'detached', timeout: 5000 });
    is(await shown(), ['st-name', 'st-what', 'st-back'], 'In the bar, once it is kept');

    await page.click('#stamp .st-name');
    await page.waitForSelector('#hand:not([hidden]) .views .word', { timeout: 5000 });
    const seen = await page.evaluate(() => { const el = document.getElementById('hand'), b = el.querySelector('.he.st-refused .mk-name'); return { wide: el.scrollWidth - el.clientWidth, name: b.textContent, agent: b.dataset.agent, said: b.closest('.hs').textContent.slice(0, 26) }; });
    is(seen, { wide: 0, name: 'somebody', said: 'somebody retuned the page:' }, 'In the hand');
    await page.keyboard.press('Escape');
    if (wrong.length) throw new Error(wrong.join('; '));
  });

  // 9. Zero uncaught page errors
  await runner.check('zero uncaught page errors', async () => {
    if (pageErrors.length) throw new Error(pageErrors.join(' | '));
  });

  await ctx.close();
} finally {
  if (browser) await browser.close();
  if (srv) await srv.stop(true);
  fs.rmSync(epubDir, { recursive: true, force: true });
}

process.exit(runner.finish() ? 1 : 0);
