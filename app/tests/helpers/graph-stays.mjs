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
      const mark = () => page.evaluate(() => (document.querySelector('.graph-frame').dataset.was = 'yes'));
      const same = () => page.evaluate(() => !!document.querySelector('.graph-frame[data-was]'));
      const anew = async title => {
        await page.waitForSelector('.graph-frame:not([data-was])', { state: 'attached' });
        await ready();
        must(await frame().evaluate(t => window.ALEXANDRIA.makeGraph({ nodes: 5000, seed: 1 }).nodes.some(n => n.label === t), title), `${title} is not in it`);
      };
      const control = message => page.evaluate(async m => (await import('/ui/js/places/graph.js')).graphHost.post({ type: 'graph.control', ...m }), message);
      await page.goto(`${srv.baseUrl}/ui/index.html?fresh&theme=${theme}&nohint#graph`);
      await ready();
      await runner.check(`${graph}: while you see all of it, a note that comes is drawn`, async () => {
        await mark();
        await anew(await comes(page));
      });
      for (const [how, go] of [
        ['nearer by the wheel', async () => (await page.mouse.move(600, 400), await page.mouse.wheel(0, -300))],
        ['aside with the pointer', async () => (await page.mouse.move(600, 400), await page.mouse.down(), await page.mouse.move(560, 380, { steps: 4 }), await page.mouse.up())],
        // Land, an island, a constellation: ask the graph where land stands, then press there.
        ...(['pixelfield', 'celestial'].includes(graph) ? [['nearer by a press', async () => {
          const at = () => frame().evaluate(() => JSON.stringify(window.graph.view())), was = await at();
          const box = await page.locator('#graph-host .graph-frame:not([hidden])').first().boundingBox();
          const ox = box ? box.x : 0, oy = box ? box.y : 0;
          const maxX = box ? box.x + box.width - 12 : 1268, maxY = box ? box.y + box.height - 70 : 730;
          const spots = await frame().evaluate(() => {
            const out = [];
            const titles = typeof window.graph?.titles === 'function' ? window.graph.titles() : [];
            for (const t of titles) {
              if (Array.isArray(t?.box) && t.box.length === 4) {
                out.push([(t.box[0] + t.box[2]) / 2, (t.box[1] + t.box[3]) / 2]);
              }
            }
            const shapes = typeof window.graph?.shapes === 'function' ? window.graph.shapes() : [];
            for (const s of shapes) {
              if (Array.isArray(s) && s.length >= 2) {
                const h = s[2] || 0;
                out.push([s[0] + 18, s[1] - h * 0.5], [s[0] - 18, s[1] - h * 0.5], [s[0], s[1]]);
              }
            }
            return out;
          });
          const fallback = [[980, 250], [860, 250], [400, 300], [700, 350], [900, 400], [300, 450]];
          const points = [
            ...spots.map(([x, y]) => [Math.round(ox + x), Math.round(oy + y)]).filter(([x, y]) => x > ox + 12 && y > oy + 12 && x < maxX && y < maxY),
            ...fallback,
          ];
          for (const [x, y] of points) {
            await page.mouse.click(x, y);
            await frame().waitForFunction(() => window.graph.resting());
            if (await page.evaluate(() => window.AX?.state.about)) { await page.keyboard.press('Escape'); continue; }
            if ((await at()) !== was) return;
          }
          throw new Error('no press goes nearer');
        }]] : []),
      ])
        await runner.check(`${graph}: ${how}, it stays, and has the note when you see all of it again`, async () => {
          await go();
          await frame().waitForFunction(() => window.graph.resting());
          await mark();
          const view = () => frame().evaluate(() => JSON.stringify(window.graph.view())),
            was = await view(),
            title = await comes(page);
          must(await same(), 'the drawing began again');
          must((await view()) === was, 'you are elsewhere in it');
          await control({ op: 'whole' });
          await anew(title);
        });
      await runner.check(`${graph}: a book you follow and let go again with Escape: you see all of it, and the note is there`, async () => {
        const id = await frame().evaluate(() => window.ALEXANDRIA.makeGraph({ nodes: 5000, seed: 1 }).nodes.find(n => n.type === 'work').id);
        await control({ op: 'go', id });
        await page.waitForFunction(() => window.AX.state.about);
        await frame().waitForFunction(() => window.graph.resting());
        await mark();
        const title = await comes(page);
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
