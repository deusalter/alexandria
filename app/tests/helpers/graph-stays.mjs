// The Graph stays where you are in it: when a note comes from outside while you have gone nearer or aside, the drawing you look at is
// left as it is, and has the note once you see all of it again. While you see all of it, the note is drawn at once.
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { startRealServer, launchBrowser, authenticateContext, createRunner } from '../ui-harness.mjs';

/** drawings: [the drawing, a theme that has it] each. */
export async function stays(drawings) {
  const runner = createRunner();
  const must = (ok, what) => {
    if (!ok) throw new Error(what);
  };
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'alex-graph-stays-'));
  let srv = null,
    browser = null;
  try {
    execFileSync(process.execPath, ['scripts/seed.mjs', '--books', '6', '--archive', dir], { stdio: 'ignore' });
    srv = await startRealServer({ archiveDir: dir });
    browser = await launchBrowser();
    const errors = [];
    let many = 0;
    /** A note is written by another program; settles once the page has been told and has done what it does. */
    const comes = async page => {
      const title = `Tide ${++many}`;
      await page.evaluate(async () => {
        const { on } = await import('/ui/js/bus.js');
        window.told = new Promise(done => on('notes:changed', ({ words }) => words || setTimeout(done)));
      });
      const headers = { ...srv.headers, 'Content-Type': 'application/json' };
      const { ok } = await fetch(`${srv.baseUrl}/api/notes/file`, { method: 'POST', headers, body: JSON.stringify({ folder: 'Harbour', title, content: 'Low water.\n' }) });
      must(ok, 'the note was not written');
      await page.evaluate(() => window.told);
      return title;
    };
    for (const [graph, theme] of drawings) {
      await fetch(`${srv.baseUrl}/api/state`, {
        method: 'PUT',
        headers: { ...srv.headers, 'Content-Type': 'application/json' },
        body: JSON.stringify({ key: `graph.of.${theme}`, value: graph }),
      });
      const ctx = await browser.newContext({ viewport: { width: 1280, height: 800 }, reducedMotion: 'reduce' });
      await authenticateContext(ctx, srv);
      const page = await ctx.newPage();
      page.setDefaultTimeout(60000);
      page.on('pageerror', e => errors.push(e.message));
      const frame = () => page.frames().find(f => f.url().includes(`/graphs/${graph}/`));
      const ready = async () => {
        await page.waitForSelector(`#graph-host[data-state=ready][data-graph=${graph}]`, { state: 'attached' });
        await frame().waitForFunction(() => window.graph?.resting?.());
      };
      const mark = () => page.evaluate(() => (document.querySelector('.graph-frame:not([data-shadow])').dataset.was = 'yes'));
      const same = () => page.evaluate(() => !!document.querySelector('.graph-frame[data-was]') && !document.querySelector('.graph-frame[data-shadow]'));
      const anew = async title => {
        await page.waitForSelector('.graph-frame[data-was]', { state: 'detached' });
        await page.waitForSelector('.graph-frame:not([data-was]):not([data-shadow])', { state: 'attached' });
        await ready();
        must(await frame().evaluate(t => window.ALEXANDRIA.makeGraph({ nodes: 5000, seed: 1 }).nodes.some(n => n.label === t), title), `${title} is not in it`);
      };
      const control = message => page.evaluate(async m => (await import('/ui/js/places/graph.js')).graphHost.post({ type: 'graph.control', ...m }), message);
      await page.goto(`${srv.baseUrl}/ui/index.html?theme=${theme}&nohint#graph`);
      await ready();
      await runner.check(`${graph}: while you see all of it, a note that comes is drawn`, async () => {
        await mark();
        await anew(await comes(page));
      });
      for (const [how, go] of [
        ['nearer by the wheel', async () => (await page.mouse.move(600, 400), await page.mouse.wheel(0, -300))],
        ['aside with the pointer', async () => (await page.mouse.move(600, 400), await page.mouse.down(), await page.mouse.move(560, 380, { steps: 4 }), await page.mouse.up())],
        // Double press on open space zooms nearer without leaving the graph.
        ...(['pixelfield', 'celestial'].includes(graph) ? [['nearer by a double press', async () => {
          const at = () => frame().evaluate(() => JSON.stringify(window.graph.view())), was = await at();
          const box = await page.locator('#graph-host .graph-frame:not([hidden])').first().boundingBox();
          const ox = box ? box.x : 0, oy = box ? box.y : 0;
          const pts = [[ox + 120, oy + 120], [ox + 180, oy + 200], [ox + 640, oy + 400]];
          for (const [x, y] of pts) {
            await page.mouse.dblclick(x, y);
            await frame().waitForFunction(() => window.graph.resting());
            if ((await at()) !== was) return;
          }
          throw new Error('no double press goes nearer');
        }]] : []),
      ])
        await runner.check(`${graph}: ${how}, it stays, and has the note when you see all of it again`, async () => {
          await go();
          await frame().waitForFunction(() => window.graph.resting());
          await mark();
          const view = () => frame().evaluate(() => JSON.stringify(window.graph.view())),
            was = await view(),
            title = await comes(page);
          await page.waitForTimeout(450);
          must(await same(), 'the drawing began again');
          must((await view()) === was, 'you are elsewhere in it');
          await control({ op: 'whole' });
          await anew(title);
        });
      await runner.check(`${graph}: zooming back out by wheel counts as seeing all of it and draws the note`, async () => {
        await page.mouse.move(600, 400);
        await page.mouse.wheel(0, -300);
        await frame().waitForFunction(() => window.graph.resting());
        await mark();
        const title = await comes(page);
        await page.waitForTimeout(450);
        must(await same(), 'the drawing began again while zoomed in');
        for (let i = 0; i < 8; i++) {
          if (await frame().evaluate(() => !window.graph.away())) break;
          await page.mouse.wheel(0, 300);
          await page.waitForTimeout(30);
        }
        must(await frame().evaluate(() => !window.graph.away()), 'wheel zoom-out did not return to whole view');
        await anew(title);
      });
      await runner.check(`${graph}: dragged aside, one wheel notch out keeps your place; all in sight draws the note`, async () => {
        if (graph === 'cloisonne' || graph === 'murmuration') {
          await page.mouse.move(640, 400);
          await page.mouse.wheel(0, -450);
          await frame().waitForFunction(() => window.graph.resting());
        }
        for (let k = 0; k < 2; k++) {
          await page.mouse.move(900, 600);
          await page.mouse.down();
          await page.mouse.move(420, 260, { steps: 6 });
          await page.mouse.up();
          await frame().waitForFunction(() => window.graph.resting());
        }
        await mark();
        const title = await comes(page);
        await page.waitForTimeout(450);
        must(await same(), 'the drawing began again while dragged aside');
        // One wheel notch outwards must not count as seeing all of it while still aside.
        await page.mouse.move(640, 400);
        await page.mouse.wheel(0, 120);
        await frame().waitForFunction(() => window.graph.resting());
        await page.waitForTimeout(450);
        must(await same(), 'one wheel notch out redrew the drawing while still aside');
        must(await frame().evaluate(() => window.graph.away()), 'one wheel notch out cleared away while still aside');
        if (graph === 'celestial' || graph === 'planet') {
          // Turning a sphere aside hides part of it at any distance: wheeling out further still keeps your place.
          await page.mouse.wheel(0, 400);
          await frame().waitForFunction(() => window.graph.resting());
          await page.waitForTimeout(350);
          must(await same(), 'wheeling out while turned aside redrew the sphere');
          await control({ op: 'whole' });
          await anew(title);
        } else {
          // Planar drawings: wheeling out until all of it fits on screen draws the note anew.
          for (let i = 0; i < 16; i++) {
            if (await frame().evaluate(() => !window.graph.away())) break;
            await page.mouse.wheel(0, 300);
            await page.waitForTimeout(40);
          }
          must(await frame().evaluate(() => !window.graph.away()), 'wheeling out until all is in sight did not clear away');
          await anew(title);
        }
      });
      await runner.check(`${graph}: moving while a replacement is already loading cancels it and keeps your view`, async () => {
        let release = () => {};
        const gate = new Promise(r => (release = r));
        const hold = async route => { await gate; await route.continue().catch(() => {}); };
        await page.route('**/api/corpus.js*', hold);
        try {
          await mark();
          const title = await comes(page);
          await page.waitForSelector('.graph-frame[data-shadow]', { state: 'attached' });
          await page.mouse.move(600, 400);
          await page.mouse.wheel(0, -300);
          await frame().waitForFunction(() => window.graph.resting());
          // Must cancel the in-flight replacement immediately while its request is still held.
          await page.waitForSelector('.graph-frame[data-shadow]', { state: 'detached', timeout: 5000 });
          const was = await frame().evaluate(() => JSON.stringify(window.graph.view()));
          release();
          await page.unroute('**/api/corpus.js*', hold);
          await page.waitForTimeout(450);
          must(await same(), 'cancelled replacement still swapped in');
          must((await frame().evaluate(() => JSON.stringify(window.graph.view()))) === was, 'your view changed after cancel');
          await control({ op: 'whole' });
          await anew(title);
        } finally {
          release();
          await page.unroute('**/api/corpus.js*', hold).catch(() => {});
        }
      });
      await runner.check(`${graph}: a book you follow and let go again with Escape: you see all of it, and the note is there`, async () => {
        const id = await frame().evaluate(() => window.ALEXANDRIA.makeGraph({ nodes: 5000, seed: 1 }).nodes.find(n => n.type === 'work').id);
        await control({ op: 'go', id });
        await page.waitForFunction(() => window.AX.state.about);
        await frame().waitForFunction(() => window.graph.resting());
        await mark();
        const title = await comes(page);
        await page.waitForTimeout(450);
        must(await same(), 'the drawing began again');
        await page.keyboard.press('Escape');
        await anew(title);
      });
      await ctx.close();
    }
    await runner.check('no errors', () => must(!errors.length, errors.join('\n')));
  } finally {
    if (browser) await browser.close();
    if (srv) await srv.stop();
    fs.rmSync(dir, { recursive: true, force: true });
  }
  process.exit(runner.finish() ? 1 : 0);
}
