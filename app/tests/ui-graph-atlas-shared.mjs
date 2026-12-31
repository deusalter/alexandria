#!/usr/bin/env node
// End-to-end Atlas shared-map test:
// 1. window.alexandria.direct allows note directives on Atlas (and refuses on celestial)
// 2. Unified chronological change list: user Open opens agent-shut, user colour overrides agent colour,
//    nothing of yours written as side effect of agent change
// 3. App's agent Step back undoes only the agent's change, preserving later user changes
// 4. Ctrl+Z anywhere on the graph page undoes last change (agent -> stays back after reload; user -> works after reload) + Ctrl+Shift+Z redoes
// 5. Escape out of "Only this" is not in the undo list, and #way names the Only-this land
// 6. Stand-in Ask round-trip ("bunch my Quarry notes together and shut Harbor") with real arrangeState('graph')
// 7. Cache-deleted overlap push-apart keeps user-placed land fixed, long/tiny land names visible, small window reachable.
import assert from 'node:assert/strict';
import fsp from 'node:fs/promises';
import path from 'node:path';
import { startRealServer, launchBrowser, authenticateContext, createRunner, MOCK_AGENTS, makeSse, nav, waitInPage } from './ui-harness.mjs';

const runner = createRunner();
let srv = null;
let browser = null;

async function waitAtlasSettled(page) {
  await page.waitForFunction(
    () => document.getElementById('graph-host')?.dataset.graph === 'atlas' && document.getElementById('graph-host')?.dataset.state === 'ready',
    null,
    { timeout: 30000 },
  );
  const fh = await page.locator('#graph-host iframe:not([hidden])').elementHandle();
  const f = await fh.contentFrame();
  await f.waitForFunction(
    () => window.graph?.atlas && !window.graph.atlas.moving && !window.graph.atlas.travels && window.graph.atlas.names.boxes.length > 0,
    null,
    { timeout: 25000 },
  );
  await f.evaluate(() => new Promise(r => requestAnimationFrame(() => requestAnimationFrame(r))));
  return f;
}

async function settledLandPoint(f, landId) {
  await f.waitForFunction(
    (id) => {
      const a = window.graph?.atlas;
      if (!a || a.moving || a.travels) return false;
      const idx = a.lands.findIndex(l => l.id === id);
      if (idx < 0) return false;
      return Boolean(a.names.boxes.find(x => x[0] === idx));
    },
    landId,
    { timeout: 10000 },
  );
  // Wait two frames so names.boxes reflects the settled picture after any shut/open or revert transition.
  await f.evaluate(() => new Promise(r => requestAnimationFrame(() => requestAnimationFrame(r))));
  return f.evaluate((id) => {
    const a = window.graph.atlas;
    const idx = a.lands.findIndex(l => l.id === id);
    const b = a.names.boxes.find(x => x[0] === idx);
    if (!b) return null;
    const cy = (b[2] + b[4]) / 2;
    for (const t of [0.5, 0.25, 0.75, 0.15, 0.85]) {
      const cx = b[1] + (b[3] - b[1]) * t;
      if (a.noteAt(cx, cy) < 0 && a.landAt(cx, cy) === idx) return { idx, x: cx, y: cy };
    }
    return { idx, x: (b[1] + b[3]) / 2, y: cy };
  }, landId);
}

try {
  srv = await startRealServer();
  const root = path.join(srv.archiveDir, 'memory', 'notes');
  const folders = {
    Quarry: ['Limestone Ridge', 'Chalk Seam', 'Sluice Gate', 'Drainage Weir', 'Kiln Chimney', 'Basalt Bench'],
    Harbor: ['Salt Bridge', 'North Jetty', 'Tide Gauge', 'Beacon Lantern', 'Dry Dock', 'Pilot House'],
    Orchard: ['Quince Wall', 'Cider Press', 'Root Cellar', 'Pear Standard', 'Winter Mulch', 'Stone Cistern'],
    Pin: ['Single Marker'],
    'Chronicles of the Northern Tidal Survey and Coastal Boundary Measurements': ['Ledger One', 'Ledger Two', 'Ledger Three', 'Ledger Four'],
  };
  for (const [folder, titles] of Object.entries(folders)) {
    const dir = path.join(root, folder);
    await fsp.mkdir(dir, { recursive: true });
    for (const title of titles) {
      await fsp.writeFile(path.join(dir, `${title}.md`), `# ${title}\n\nNotes for ${title}.\n`, 'utf8');
    }
  }

  browser = await launchBrowser();
  const ctx = await browser.newContext({ viewport: { width: 1280, height: 800 }, reducedMotion: 'reduce' });
  await authenticateContext(ctx, srv);
  const page = await ctx.newPage();
  const pageErrors = [];
  page.on('pageerror', e => pageErrors.push(e.message));

  await page.goto(`${srv.baseUrl}/ui/index.html?theme=mordant&light=day&nohint#graph`, { waitUntil: 'domcontentloaded' });
  let f = await waitAtlasSettled(page);

  await runner.check('window.alexandria.direct accepts note directives on Atlas, Open opens agent-shut, user colour overrides agent, agent Step back keeps user change', async () => {
    // 1. Send note gather + shut Harbor + colour Quarry via window.alexandria.direct (through graphLooks!)
    const directRes = await page.evaluate(() =>
      window.alexandria.direct([{
        agent: 'claude',
        verb: 'graph.direct',
        target: {},
        params: {
          list: [
            { agent: 'claude', verb: 'gather', target: { nodes: ['note:Quarry/Limestone Ridge.md', 'note:Quarry/Chalk Seam.md'] }, params: { name: 'Stone pair' } },
            { agent: 'claude', verb: 'shut', target: { land: 'Harbor' }, params: {} },
            { agent: 'claude', verb: 'colour', target: { land: 'Quarry' }, params: { colour: 'ochre' } },
          ],
        },
        reason: 'Gather Quarry notes, shut Harbor, tint Quarry.',
      }]),
    );
    assert.equal(directRes[0].status, 'sent', `Atlas must accept note directives via window.alexandria.direct: ${JSON.stringify(directRes)}`);
    await page.waitForFunction(() => window.alexandria.log.at(-1)?.status === 'applied', null, { timeout: 8000 });

    const afterAgent = await f.evaluate(() => {
      const a = window.graph.atlas;
      const hi = a.lands.findIndex(l => l.id === 'Harbor');
      return {
        harborShut: a.arranged.isLandShut(hi),
        gathers: a.arranged.state().gathers.length,
        userShutKeys: Object.keys(a.userAtlas().shut),
      };
    });
    assert.equal(afterAgent.harborShut, true, 'agent must shut Harbor');
    assert.equal(afterAgent.gathers, 1, 'agent gather on notes must apply');
    assert.equal(afterAgent.userShutKeys.length, 0, 'agent shut must not write into user state');

    // 2. User opens agent-shut Harbor via the land menu -> Harbor opens and is NOT saved as shut in state.json
    const hBox = await f.evaluate(() => {
      const a = window.graph.atlas;
      const hi = a.lands.findIndex(l => l.id === 'Harbor');
      const b = a.names.boxes.find(x => x[0] === hi);
      return b ? { x: (b[1] + b[3]) / 2, y: (b[2] + b[4]) / 2 } : null;
    });
    assert.ok(hBox, 'agent-shut Harbor island must be clickable');
    await f.locator('#gl').click({ button: 'right', position: { x: hBox.x, y: hBox.y } });
    await f.locator('#land-menu .lm-act', { hasText: 'Open' }).click();
    await f.waitForFunction(() => {
      const a = window.graph.atlas;
      return !a.arranged.isLandShut(a.lands.findIndex(l => l.id === 'Harbor'));
    }, null, { timeout: 5000 });
    const stateAfterOpen = await fetch(`${srv.baseUrl}/api/state`, { headers: srv.headers }).then(r => r.json());
    assert.equal(stateAfterOpen?.state?.atlas?.shut?.Harbor, undefined, 'opening agent-shut Harbor must not save Harbor as shut');

    // 3. User colours Quarry hue 3 -> overrides agent's ochre
    await f.waitForFunction(() => !window.graph.atlas.moving && !window.graph.atlas.travels && window.graph.atlas.names.boxes.length > 0, null, { timeout: 6000 });
    const qBox = await f.evaluate(() => {
      const a = window.graph.atlas;
      const qi = a.lands.findIndex(l => l.id === 'Quarry');
      const b = a.names.boxes.find(x => x[0] === qi);
      return b ? { x: (b[1] + b[3]) / 2, y: (b[2] + b[4]) / 2 } : null;
    });
    await f.locator('#gl').click({ button: 'right', position: { x: qBox.x, y: qBox.y } });
    await f.locator('#land-menu .lm-sw[data-hue="3"]').click();
    await page.keyboard.press('Escape');
    const chosenHue = await f.evaluate(() => window.graph.atlas.arranged.chosenHueOfLand(window.graph.atlas.lands.findIndex(l => l.id === 'Quarry')));
    assert.equal(chosenHue, 3, 'user colour must override agent colour');

    // 4. App's signed agent Step back (#stamp) undoes ONLY agent's change; user's Quarry hue 3 stays!
    await page.evaluate(() => window.alexandria.stepBack());
    await f.waitForFunction(() => window.graph.atlas.arranged.state().gathers.length === 0, null, { timeout: 5000 });
    const afterAgentStepBack = await f.evaluate(() => {
      const a = window.graph.atlas;
      return {
        gathers: a.arranged.state().gathers.length,
        quarryHue: a.arranged.chosenHueOfLand(a.lands.findIndex(l => l.id === 'Quarry')),
      };
    });
    assert.equal(afterAgentStepBack.gathers, 0, 'agent Step back must undo agent gather');
    assert.equal(afterAgentStepBack.quarryHue, 3, 'agent Step back must preserve later user colour');
  });

  await runner.check('Ctrl+Z anywhere on page undoes agent change permanently across reload; user Ctrl+Z / Ctrl+Shift+Z survive reload; Escape out of Only this is not in undo list and #way names it', async () => {
    // Agent shuts Harbor again
    await page.evaluate(() =>
      window.alexandria.direct([{
        agent: 'codex',
        verb: 'graph.direct',
        target: {},
        params: { list: [{ agent: 'codex', verb: 'shut', target: { land: 'Harbor' }, params: {} }] },
        reason: 'Shut Harbor.',
      }]),
    );
    await page.waitForFunction(() => window.alexandria.log.at(-1)?.status === 'applied', null, { timeout: 8000 });
    await f.waitForFunction(() => window.graph.atlas.arranged.isLandShut(window.graph.atlas.lands.findIndex(l => l.id === 'Harbor')), null, { timeout: 5000 });

    // Move focus OUTSIDE the iframe (onto #main) and press Ctrl+Z -> undoes Codex's shut and marks it stepped-back in hand.log!
    await page.evaluate(() => document.getElementById('main')?.focus());
    await page.keyboard.press('Control+z');
    await f.waitForFunction(() => !window.graph.atlas.arranged.isLandShut(window.graph.atlas.lands.findIndex(l => l.id === 'Harbor')), null, { timeout: 5000 });
    await page.waitForFunction(() => window.alexandria.log.at(-1)?.status === 'stepped-back', null, { timeout: 5000 });

    // Reload -> Harbor MUST stay open (agent change stayed stepped-back!)
    await page.reload({ waitUntil: 'domcontentloaded' });
    f = await waitAtlasSettled(page);
    const harborAfterReload = await f.evaluate(() => window.graph.atlas.arranged.isLandShut(window.graph.atlas.lands.findIndex(l => l.id === 'Harbor')));
    assert.equal(harborAfterReload, false, 'Ctrl+Z on agent change must stay back after reload');

    // User shuts Orchard, reloads -> Ctrl+Z opens Orchard, Ctrl+Shift+Z re-shuts Orchard!
    const oBox = await f.evaluate(() => {
      const a = window.graph.atlas;
      const oi = a.lands.findIndex(l => l.id === 'Orchard');
      const b = a.names.boxes.find(x => x[0] === oi);
      return b ? { x: (b[1] + b[3]) / 2, y: (b[2] + b[4]) / 2 } : null;
    });
    await f.locator('#gl').click({ button: 'right', position: { x: oBox.x, y: oBox.y } });
    await f.locator('#land-menu .lm-act', { hasText: 'Shut' }).click();
    await waitInPage(page, async () => (await fetch('/api/state', { cache: 'no-store' }).then(r => r.json()))?.state?.atlas?.shut?.Orchard === true, undefined, 'atlas shut Orchard persisted', 6000);

    await page.reload({ waitUntil: 'domcontentloaded' });
    f = await waitAtlasSettled(page);
    assert.equal(await f.evaluate(() => window.graph.atlas.arranged.isLandShut(window.graph.atlas.lands.findIndex(l => l.id === 'Orchard'))), true);

    // Ctrl+Z after reload undoes user's Shut of Orchard; Ctrl+Shift+Z redoes it!
    await page.evaluate(() => document.getElementById('main')?.focus());
    await page.keyboard.press('Control+z');
    await f.waitForFunction(() => !window.graph.atlas.arranged.isLandShut(window.graph.atlas.lands.findIndex(l => l.id === 'Orchard')), null, { timeout: 5000 });
    await page.keyboard.press('Control+Shift+z');
    await f.waitForFunction(() => window.graph.atlas.arranged.isLandShut(window.graph.atlas.lands.findIndex(l => l.id === 'Orchard')), null, { timeout: 5000 });
    // Undo back to open so Only this can run on Orchard
    await page.keyboard.press('Control+z');
    await f.waitForFunction(() => !window.graph.atlas.arranged.isLandShut(window.graph.atlas.lands.findIndex(l => l.id === 'Orchard')), null, { timeout: 5000 });

    // Only this on Orchard -> #way MUST say All › Orchard!
    const oBox2 = await settledLandPoint(f, 'Orchard');
    assert.ok(oBox2, 'Orchard label must be settled and clickable');
    await f.locator('#gl').click({ button: 'right', position: { x: oBox2.x, y: oBox2.y } });
    await f.locator('#land-menu .lm-act', { hasText: 'Only this' }).click();
    await f.locator('#way button[aria-current="location"]').waitFor({ state: 'visible', timeout: 6000 });
    const wayText = await f.locator('#way').textContent();
    assert.ok(wayText.includes('All') && wayText.includes('Orchard'), `#way during Only this must name Orchard, got "${wayText}"`);

    // Escape leaves Only this without adding a step -> next Ctrl+Z must NOT re-enter Only this!
    await f.locator('#gl').focus();
    await page.keyboard.press('Escape');
    await f.waitForFunction(() => window.graph.atlas.arranged.userOnlyLand() === -1, null, { timeout: 5000 });
    await page.keyboard.press('Control+z');
    await page.waitForTimeout(150);
    assert.equal(await f.evaluate(() => window.graph.atlas.arranged.userOnlyLand()), -1, 'Ctrl+Z after Escape must not re-enter Only this');
  });

  await runner.check('interleaved changes (agent, you, agent, you) keep exact picture and Ctrl+Z order across two reloads', async () => {
    // Start from clean user atlas & agent hand state on Atlas
    await page.evaluate(async () => {
      window.alexandria.revert();
      const { store } = await import('/ui/js/store.js');
      await store.set('atlas', { moved: {}, colours: {}, shut: {}, changes: [], redo: [] }, { immediate: true });
    });
    await page.reload({ waitUntil: 'domcontentloaded' });
    f = await waitAtlasSettled(page);

    // 1. Agent (claude) shuts Harbor
    await page.evaluate(() =>
      window.alexandria.direct([{
        agent: 'claude',
        verb: 'graph.direct',
        target: {},
        params: { list: [{ agent: 'claude', verb: 'shut', target: { land: 'Harbor' }, params: {} }] },
        reason: 'Shut Harbor first.',
      }]),
    );
    await page.waitForFunction(() => window.alexandria.log.at(-1)?.status === 'applied', null, { timeout: 8000 });
    await f.waitForFunction(() => window.graph.atlas.arranged.isLandShut(window.graph.atlas.lands.findIndex(l => l.id === 'Harbor')), null, { timeout: 5000 });

    // 2. You open Harbor via land menu
    const hBox = await f.evaluate(() => {
      const a = window.graph.atlas;
      const hi = a.lands.findIndex(l => l.id === 'Harbor');
      const b = a.names.boxes.find(x => x[0] === hi);
      return b ? { x: (b[1] + b[3]) / 2, y: (b[2] + b[4]) / 2 } : null;
    });
    assert.ok(hBox, 'shut Harbor island must be clickable');
    await f.locator('#gl').click({ button: 'right', position: { x: hBox.x, y: hBox.y } });
    await f.locator('#land-menu .lm-act', { hasText: 'Open' }).click();
    await f.waitForFunction(() => !window.graph.atlas.arranged.isLandShut(window.graph.atlas.lands.findIndex(l => l.id === 'Harbor')), null, { timeout: 5000 });

    // 3. Agent (codex) colours Quarry ochre
    await page.evaluate(() =>
      window.alexandria.direct([{
        agent: 'codex',
        verb: 'graph.direct',
        target: {},
        params: { list: [{ agent: 'codex', verb: 'colour', target: { land: 'Quarry' }, params: { colour: 'ochre' } }] },
        reason: 'Tint Quarry ochre.',
      }]),
    );
    await page.waitForFunction(() => window.alexandria.log.at(-1)?.status === 'applied', null, { timeout: 8000 });
    await f.waitForFunction(() => {
      const a = window.graph.atlas;
      return a.arranged.colorOfLand(a.lands.findIndex(l => l.id === 'Quarry')) !== null;
    }, null, { timeout: 5000 });

    // 4. You colour Quarry hue 4 (overrides Codex ochre)
    const qBox = await f.evaluate(() => {
      const a = window.graph.atlas;
      const qi = a.lands.findIndex(l => l.id === 'Quarry');
      const b = a.names.boxes.find(x => x[0] === qi);
      return b ? { x: (b[1] + b[3]) / 2, y: (b[2] + b[4]) / 2 } : null;
    });
    assert.ok(qBox, 'Quarry label must be clickable');
    await f.locator('#gl').click({ button: 'right', position: { x: qBox.x, y: qBox.y } });
    await f.locator('#land-menu .lm-sw[data-hue="4"]').click();
    await page.keyboard.press('Escape');
    await waitInPage(page, async () => (await fetch('/api/state', { cache: 'no-store' }).then(r => r.json()))?.state?.atlas?.colours?.Quarry === 4, undefined, 'atlas Quarry colour persisted', 6000);

    const snap = () => f.evaluate(() => {
      const a = window.graph.atlas;
      const hi = a.lands.findIndex(l => l.id === 'Harbor');
      const qi = a.lands.findIndex(l => l.id === 'Quarry');
      return {
        harborShut: a.arranged.isLandShut(hi),
        quarryHue: a.arranged.chosenHueOfLand(qi),
        quarryHasColour: a.arranged.colorOfLand(qi) !== null,
        timeline: a.arranged.timeline().map(e => `${e.by}:${e.kind}`),
      };
    });

    // Reload TWICE: the picture must stay identical (Harbor open, Quarry hue 4) after both reloads!
    for (const pass of [1, 2]) {
      await page.reload({ waitUntil: 'domcontentloaded' });
      f = await waitAtlasSettled(page);
      // Wait for replayed agent entries to land on the fresh Atlas frame
      await f.waitForFunction(() => window.graph.atlas.arranged.timeline().length >= 4, null, { timeout: 8000 });
      const s = await snap();
      assert.equal(s.harborShut, false, `reload #${pass}: Harbor must stay open (user Open newer than agent Shut): ${JSON.stringify(s)}`);
      assert.equal(s.quarryHue, 4, `reload #${pass}: Quarry must keep user hue 4 (newer than Codex ochre): ${JSON.stringify(s)}`);
    }

    // Ctrl+Z steps back one by one in true reverse order across the reload:
    // Step 1: undoes YOUR Quarry hue 4 -> Quarry shows Codex ochre (chosenHue null, colorOfLand non-null)
    await page.evaluate(() => document.getElementById('main')?.focus());
    await page.keyboard.press('Control+z');
    await f.waitForFunction(() => {
      const a = window.graph.atlas;
      const qi = a.lands.findIndex(l => l.id === 'Quarry');
      return a.arranged.chosenHueOfLand(qi) === null && a.arranged.colorOfLand(qi) !== null;
    }, null, { timeout: 5000 });

    // Step 2: undoes CODEX Quarry ochre -> Quarry has no colour override
    await page.keyboard.press('Control+z');
    await f.waitForFunction(() => {
      const a = window.graph.atlas;
      return a.arranged.colorOfLand(a.lands.findIndex(l => l.id === 'Quarry')) === null;
    }, null, { timeout: 5000 });

    // Step 3: undoes YOUR Harbor Open -> Harbor is SHUT again (Claude's shut!)
    await page.keyboard.press('Control+z');
    await f.waitForFunction(() => {
      const a = window.graph.atlas;
      return a.arranged.isLandShut(a.lands.findIndex(l => l.id === 'Harbor')) === true;
    }, null, { timeout: 5000 });

    // Step 4: undoes CLAUDE Harbor shut -> Harbor is OPEN again!
    await page.keyboard.press('Control+z');
    await f.waitForFunction(() => {
      const a = window.graph.atlas;
      return a.arranged.isLandShut(a.lands.findIndex(l => l.id === 'Harbor')) === false;
    }, null, { timeout: 5000 });
    await page.waitForFunction(
      () => window.alexandria.log.every(x => x.status === 'stepped-back'),
      null,
      { timeout: 5000 },
    );
    await waitInPage(
      page,
      async () => {
        const s = await fetch('/api/state', { cache: 'no-store' }).then(r => r.json());
        const log = s?.state?.hand?.state?.log || s?.state?.['hand.state']?.log || [];
        return log.every(x => x.status === 'stepped-back');
      },
      undefined,
      'stepped-back agent state persisted before reload',
      6000,
    );

    // Reload once more -> both agent changes stayed stepped-back and both user changes stayed undone!
    await page.reload({ waitUntil: 'domcontentloaded' });
    f = await waitAtlasSettled(page);
    const finalState = await snap();
    assert.equal(finalState.harborShut, false, 'Harbor must stay open after stepping all 4 back and reloading');
    assert.equal(finalState.quarryHasColour, false, 'Quarry must stay uncoloured after stepping all 4 back and reloading');
  });

  await runner.check('full Ask round-trip with stand-in agent receives real Atlas lands/notes and executes gather + shut', async () => {
    let capturedBody = null;
    await page.route('**/api/agents', r => r.fulfill({ json: MOCK_AGENTS }));
    await page.route('**/api/arrange', async route => {
      capturedBody = JSON.parse(route.request().postData() || '{}');
      await route.fulfill({
        status: 200,
        contentType: 'text/event-stream',
        body: makeSse([
          { event: 'progress', data: { stage: 'thinking', message: 'Arranging…' } },
          {
            event: 'done',
            data: {
              id: 'arr-atlas-1',
              agent: 'claude',
              scope: 'graph',
              graph: 'atlas',
              say: 'Gathered Quarry notes and shut Harbor.',
              do: [
                { agent: 'claude', verb: 'gather', target: { nodes: ['note:Quarry/Limestone Ridge.md', 'note:Quarry/Sluice Gate.md'] }, params: { name: 'Quarry core' } },
                { agent: 'claude', verb: 'shut', target: { land: 'Harbor' }, params: {} },
              ],
              refused: [],
              ms: 50,
            },
          },
        ]),
      });
    });

    await nav.clickHead(page, '#ask');
    const askInput = page.locator('.dlg .dl-line').first();
    await askInput.waitFor({ state: 'visible', timeout: 5000 });
    await askInput.fill('@claude bunch my Quarry notes about Limestone Ridge together and shut Harbor');
    await askInput.press('Enter');

    await page.locator('.live-arrange-card .arr-say').waitFor({ state: 'visible', timeout: 8000 });
    assert.ok(capturedBody, 'Ask must send /api/arrange');
    assert.equal(capturedBody.graph, 'atlas');
    assert.ok(Array.isArray(capturedBody.state?.lands) && capturedBody.state.lands.some(l => l.id === 'Quarry'), 'arrangeState must send Atlas lands');
    assert.ok(Array.isArray(capturedBody.state?.notes) && capturedBody.state.notes.some(n => n.id === 'note:Quarry/Limestone Ridge.md'), 'arrangeState must include notes named in the question');
    assert.ok(capturedBody.state.notes.length < 10, 'arrangeState must not send every note');

    await f.waitForFunction(() => {
      const a = window.graph.atlas;
      return a.arranged.state().gathers.length === 1 && a.arranged.isLandShut(a.lands.findIndex(l => l.id === 'Harbor'));
    }, null, { timeout: 6000 });

    await page.unroute('**/api/arrange');
    await page.unroute('**/api/agents');
    // Close Ask / arrange card so it does not cover the graph canvas in the next check, and wait for revert to settle.
    await page.keyboard.press('Escape');
    await page.waitForFunction(
      () => !document.querySelector('.dlg, .dl-dock, .live-arrange-card'),
      null,
      { timeout: 5000 },
    ).catch(async () => {
      await page.keyboard.press('Escape');
      await page.waitForFunction(() => !document.querySelector('.dlg, .dl-dock, .live-arrange-card'), null, { timeout: 5000 });
    });
    await page.evaluate(() => window.alexandria.revert());
    await f.waitForFunction(() => {
      const a = window.graph.atlas;
      return !a.moving && !a.travels && a.arranged.state().gathers.length === 0 && !a.arranged.isLandShut(a.lands.findIndex(l => l.id === 'Harbor'));
    }, null, { timeout: 8000 });
    await f.evaluate(() => new Promise(r => requestAnimationFrame(() => requestAnimationFrame(r))));
  });

  await runner.check('long & tiny land names stay visible, cache-deleted overlap pushes unpinned apart, and small window keeps map reachable', async () => {
    // Long & tiny land names both have placed boxes and tiny land name stands near its dot
    const namesInfo = await f.evaluate(() => {
      const a = window.graph.atlas;
      const n = a.nodes.length;
      const longIdx = a.lands.findIndex(l => l.id.startsWith('Chronicles of the Northern'));
      const pinIdx = a.lands.findIndex(l => l.id === 'Pin');
      const longBox = a.names.boxes.find(b => b[0] === longIdx) || null;
      const pinBox = a.names.boxes.find(b => b[0] === pinIdx) || null;
      const pinDist = pinBox ? Math.hypot((pinBox[1] + pinBox[3]) / 2 - a.X(n + pinIdx), (pinBox[2] + pinBox[4]) / 2 - a.Y(n + pinIdx)) : Infinity;
      return { longBox, pinBox, pinDist, W: innerWidth };
    });
    assert.ok(namesInfo.longBox, 'very long land name must still be placed');
    assert.ok(namesInfo.longBox[1] >= -2 && namesInfo.longBox[3] <= namesInfo.W + 2, 'long land name must stay unclipped');
    assert.ok(namesInfo.pinBox, 'tiny land Pin must have a name');
    assert.ok(namesInfo.pinDist < 120, `tiny land name must stand near it (dist=${namesInfo.pinDist.toFixed(1)})`);

    // Drag Quarry onto Harbor, delete .alexandria/graph cache, reload -> Quarry stays, Harbor pushed apart!
    const qPt = await settledLandPoint(f, 'Quarry');
    assert.ok(qPt, 'Quarry label must be settled before dragging');
    const qh = await f.evaluate((pt) => {
      const a = window.graph.atlas;
      const n = a.nodes.length;
      const qi = pt.idx;
      const hi = a.lands.findIndex(l => l.id === 'Harbor');
      return {
        qi, hi,
        qx: pt.x, qy: pt.y,
        hx: a.X(n + hi), hy: a.Y(n + hi),
      };
    }, qPt);
    const frameRect = await page.locator('#graph-host iframe:not([hidden])').boundingBox();
    await page.mouse.move(frameRect.x + qh.qx, frameRect.y + qh.qy);
    await page.mouse.down();
    for (let s = 1; s <= 10; s++) {
      await page.mouse.move(frameRect.x + qh.qx + ((qh.hx - qh.qx) * s) / 10, frameRect.y + qh.qy + ((qh.hy - qh.qy) * s) / 10);
    }
    await page.mouse.up();
    await f.waitForFunction(() => !window.graph.atlas.moving, null, { timeout: 8000 });
    const quarrySaved = await f.evaluate(qi => {
      const a = window.graph.atlas;
      return [a.at[2 * (a.nodes.length + qi)], a.at[2 * (a.nodes.length + qi) + 1]];
    }, qh.qi);
    await waitInPage(page, async () => Boolean((await fetch('/api/state', { cache: 'no-store' }).then(r => r.json()))?.state?.atlas?.moved?.Quarry), undefined, 'atlas moved Quarry persisted', 6000);

    // Delete places cache on disk and reload
    await fsp.rm(path.join(srv.archiveDir, '.alexandria', 'graph'), { recursive: true, force: true });
    await page.reload({ waitUntil: 'domcontentloaded' });
    f = await waitAtlasSettled(page);
    const afterCacheGone = await f.evaluate(({ qi, hi }) => {
      const a = window.graph.atlas;
      const n = a.nodes.length;
      const qx = a.at[2 * (n + qi)], qy = a.at[2 * (n + qi) + 1];
      const hx = a.at[2 * (n + hi)], hy = a.at[2 * (n + hi) + 1];
      return { qx, qy, dist: Math.hypot(qx - hx, qy - hy), minDist: a.lands[qi].r + a.lands[hi].r };
    }, qh);
    assert.ok(Math.hypot(afterCacheGone.qx - quarrySaved[0], afterCacheGone.qy - quarrySaved[1]) < 6, 'user-placed Quarry must stay where put after cache deletion');
    assert.ok(afterCacheGone.dist >= afterCacheGone.minDist * 0.85, `overlapping unpinned Harbor must be pushed clear (dist=${afterCacheGone.dist.toFixed(1)}, min=${afterCacheGone.minDist.toFixed(1)})`);

    // Shrink window to 640x480 -> whole map stays reachable (all lands inside or pannable into view)
    await page.setViewportSize({ width: 640, height: 480 });
    await f.waitForFunction(() => !window.graph.atlas.travels, null, { timeout: 8000 });
    const smallView = await f.evaluate(() => {
      const a = window.graph.atlas;
      const xs = a.nodes.map((_, i) => a.X(i));
      return { minX: Math.min(...xs), maxX: Math.max(...xs), W: innerWidth, k: a.cam.k };
    });
    assert.ok(smallView.k > 0.01 && smallView.maxX > 0 && smallView.minX < smallView.W, `map must stay reachable in small window: ${JSON.stringify(smallView)}`);

    // Old drawing (celestial) must still refuse note directives via window.alexandria.direct
    await page.setViewportSize({ width: 1280, height: 800 });
    await page.evaluate(async () => {
      const { store } = await import('/ui/js/store.js');
      await store.set('graph.of.mordant', 'celestial', { immediate: true });
    });
    await page.reload({ waitUntil: 'domcontentloaded' });
    await page.waitForFunction(
      () => document.getElementById('graph-host')?.dataset.graph === 'celestial' && document.getElementById('graph-host')?.dataset.state === 'ready',
      null,
      { timeout: 30000 },
    );
    const oldRefused = await page.evaluate(() =>
      window.alexandria.direct([{
        agent: 'claude',
        verb: 'graph.direct',
        target: {},
        params: {
          list: [
            { agent: 'claude', verb: 'light', target: { node: 'note:Quarry/Limestone Ridge.md' }, params: {} },
          ],
        },
        reason: 'Old drawing must refuse note target.',
      }]),
    );
    assert.equal(oldRefused[0].status, 'refused', `old drawing celestial must still refuse note directives: ${JSON.stringify(oldRefused)}`);
    assert.equal(pageErrors.length, 0, `no page errors expected: ${pageErrors.join('; ')}`);
  });

  await runner.check('post-reload Ctrl+Shift+Z restores stepped-back agent and user changes in true order, and a new user change clears the undone branch', async () => {
    const stepWait = (frame, fn, label, timeout = 8000) =>
      frame.waitForFunction(fn, null, { timeout }).catch(e => { throw new Error(`${label}: ${e.message}`); });
    await page.evaluate(() => {
      try { localStorage.clear(); } catch {}
    });
    await page.goto('about:blank');
    for (const [key, value] of [['atlas', {}], ['hand.state', null], ['graph.of.mordant', 'atlas']]) {
      await fetch(`${srv.baseUrl}/api/state`, {
        method: 'PUT',
        headers: { ...srv.headers, 'Content-Type': 'application/json' },
        body: JSON.stringify({ key, value }),
      });
    }
    await page.goto(`${srv.baseUrl}/ui/index.html?theme=mordant&light=day&nohint#graph`, { waitUntil: 'domcontentloaded' });
    const fRedo1 = await waitAtlasSettled(page);

    // 1. Agent shuts Quarry
    await page.evaluate(() => {
      window.alexandria.direct([{
        agent: 'claude',
        verb: 'graph.direct',
        target: {},
        params: { list: [{ agent: 'claude', verb: 'shut', target: { land: 'Quarry' }, params: {} }] },
        reason: 'Shut Quarry.',
      }]);
    });
    await stepWait(fRedo1, () => window.graph.atlas.arranged.shutSet().size === 1, 'step1 agent shut Quarry', 10000);

    // 2. User colours Harbor via land menu
    await fRedo1.evaluate(() => {
      const k = window.graph.atlas.lands.findIndex(l => l.id === 'Harbor');
      window.graph.atlas.openLandMenu(k, 220, 220);
    });
    await fRedo1.locator('.lm-swatches button[data-hue="2"]').click();
    await stepWait(fRedo1, () => {
      const k = window.graph.atlas.lands.findIndex(l => l.id === 'Harbor');
      return window.graph.atlas.arranged.chosenHueOfLand(k) === 2;
    }, 'step2 user colour Harbor');
    await fRedo1.evaluate(() => window.graph.atlas.landMenu.close());

    // 3. Agent colours Orchard
    await page.evaluate(() => {
      window.alexandria.direct([{
        agent: 'claude',
        verb: 'graph.direct',
        target: {},
        params: { list: [{ agent: 'claude', verb: 'colour', target: { land: 'Orchard' }, params: { colour: 'cobalt' } }] },
        reason: 'Colour Orchard cobalt.',
      }]);
    });
    await stepWait(fRedo1, () => {
      const k = window.graph.atlas.lands.findIndex(l => l.id === 'Orchard');
      return Boolean(window.graph.atlas.arranged.colorOfLand(k));
    }, 'step3 agent colour Orchard', 10000);

    // Undo last two changes via Ctrl+Z (Orchard agent colour, then Harbor user colour)
    await page.evaluate(() => document.getElementById('main')?.focus());
    await page.keyboard.press('Control+z');
    await stepWait(fRedo1, () => {
      const k = window.graph.atlas.lands.findIndex(l => l.id === 'Orchard');
      return !window.graph.atlas.arranged.colorOfLand(k);
    }, 'step4 undo Orchard');
    await page.keyboard.press('Control+z');
    await stepWait(fRedo1, () => {
      const k = window.graph.atlas.lands.findIndex(l => l.id === 'Harbor');
      return window.graph.atlas.arranged.chosenHueOfLand(k) == null;
    }, 'step5 undo Harbor');
    await page.waitForTimeout(350);

    // Reload the page
    await page.reload({ waitUntil: 'domcontentloaded' });
    const fRedo2 = await waitAtlasSettled(page);
    await stepWait(fRedo2, () => window.graph.atlas.arranged.shutSet().size === 1, 'step6 reload Quarry shut', 12000);

    const snapAfterReload = await fRedo2.evaluate(() => {
      const ls = window.graph.atlas.lands;
      const arr = window.graph.atlas.arranged;
      return {
        quarryShut: arr.isLandShut(ls.findIndex(l => l.id === 'Quarry')),
        harborHue: arr.chosenHueOfLand(ls.findIndex(l => l.id === 'Harbor')),
        orchardCol: Boolean(arr.colorOfLand(ls.findIndex(l => l.id === 'Orchard'))),
      };
    });
    assert.deepEqual(snapAfterReload, { quarryShut: true, harborHue: null, orchardCol: false });

    // First Ctrl+Shift+Z restores user's Harbor colour
    await page.evaluate(() => document.getElementById('main')?.focus());
    await page.keyboard.press('Control+Shift+z');
    await stepWait(fRedo2, () => {
      const k = window.graph.atlas.lands.findIndex(l => l.id === 'Harbor');
      return window.graph.atlas.arranged.chosenHueOfLand(k) === 2;
    }, 'step7 redo Harbor after reload');

    // Second Ctrl+Shift+Z restores agent's Orchard colour and marks it applied in hand.log
    await page.keyboard.press('Control+Shift+z');
    await stepWait(fRedo2, () => {
      const k = window.graph.atlas.lands.findIndex(l => l.id === 'Orchard');
      return Boolean(window.graph.atlas.arranged.colorOfLand(k));
    }, 'step8 redo Orchard agent after reload');
    await page.waitForFunction(
      () => window.alexandria.log.filter(x => x.status === 'applied').length === 2,
      null,
      { timeout: 5000 },
    );
    const logAfterRedo = await page.evaluate(() => window.alexandria.log.map(x => x.status));
    assert.equal(logAfterRedo.filter(s => s === 'applied').length, 2, `both agent entries should be applied after redo: ${JSON.stringify(logAfterRedo)}`);

    // Undo Orchard again, then make a new user edit -> reload -> Ctrl+Shift+Z must NOT resurrect the dropped agent branch
    await page.keyboard.press('Control+z');
    await stepWait(fRedo2, () => {
      const k = window.graph.atlas.lands.findIndex(l => l.id === 'Orchard');
      return !window.graph.atlas.arranged.colorOfLand(k);
    }, 'step9 undo Orchard before branch');
    await fRedo2.evaluate(() => {
      const k = window.graph.atlas.lands.findIndex(l => l.id === 'Harbor');
      window.graph.atlas.openLandMenu(k, 220, 220);
    });
    await fRedo2.locator('.lm-swatches button[data-hue="4"]').click();
    await stepWait(fRedo2, () => {
      const k = window.graph.atlas.lands.findIndex(l => l.id === 'Harbor');
      return window.graph.atlas.arranged.chosenHueOfLand(k) === 4;
    }, 'step10 user colour Harbor hue 4');
    await fRedo2.evaluate(() => window.graph.atlas.landMenu.close());
    await page.waitForTimeout(350);

    await page.reload({ waitUntil: 'domcontentloaded' });
    const fRedo3 = await waitAtlasSettled(page);
    await stepWait(fRedo3, () => {
      const k = window.graph.atlas.lands.findIndex(l => l.id === 'Harbor');
      return window.graph.atlas.arranged.chosenHueOfLand(k) === 4;
    }, 'step11 reload Harbor hue 4', 12000);
    await page.evaluate(() => document.getElementById('main')?.focus());
    await page.keyboard.press('Control+Shift+z');
    await page.waitForTimeout(250);
    const orchardAfterBranch = await fRedo3.evaluate(() => {
      const k = window.graph.atlas.lands.findIndex(l => l.id === 'Orchard');
      return Boolean(window.graph.atlas.arranged.colorOfLand(k));
    });
    assert.equal(orchardAfterBranch, false, 'dropped agent redo branch must not resurrect after reload');
  });

  await ctx.close();
} finally {
  if (browser) await browser.close().catch(() => {});
  if (srv) await srv.stop().catch(() => {});
}

runner.finish();
