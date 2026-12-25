#!/usr/bin/env node
// UI test: a line between two books says what it stands on (ui/graphs/said.js), in the app. Where the keys are on a tie in the
// card, the drawing shows the two sentences of the discovery, each with its book; and where the pointer rests on its way.
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { addStarter } from '../server/starters.mjs';
import { authenticateContext, createRunner, launchBrowser, startRealServer } from './ui-harness.mjs';

const runner = createRunner();
const must = (ok, what) => {
  if (!ok) throw new Error(what);
};
const archiveDir = fs.mkdtempSync(path.join(os.tmpdir(), 'alex-said-'));
const found = JSON.parse(fs.readFileSync(new URL('./fixtures/discoveries-starter.json', import.meta.url), 'utf8')).find(d => d.id === 'd-001');
let srv = null,
  browser = null;
try {
  for (const name of ['walden', 'emerson-essays']) await addStarter(archiveDir, name);
  fs.mkdirSync(path.join(archiveDir, 'discoveries'), { recursive: true });
  fs.writeFileSync(path.join(archiveDir, 'discoveries', 'd-001.json'), JSON.stringify(found, null, 2));
  srv = await startRealServer({ archiveDir });
  browser = await launchBrowser();
  const context = await browser.newContext({ viewport: { width: 1000, height: 640 }, reducedMotion: 'reduce' });
  await authenticateContext(context, srv);
  const page = await context.newPage(),
    errors = [];
  page.setDefaultTimeout(100000);
  page.on('pageerror', e => errors.push(e.message));
  await page.goto(`${srv.baseUrl}/ui/index.html?fresh&nohint&theme=mordant&light=day`);
  await page.evaluate(async () => {
    (await import('/ui/js/store.js')).store.set('graph.mordant', 'pixelfield');
    (await import('/ui/js/router.js')).go('#graph');
  });
  const inside = fn => page.evaluate(`(${fn})(document.querySelector('#graph-host iframe:not([hidden])').contentWindow)`);
  const until = async (fn, what) => {
    for (let i = 0; i < 400; i++) {
      const got = await inside(fn).catch(() => null);
      if (got) return got;
      await page.waitForTimeout(100);
    }
    throw new Error(what);
  };
  await page.waitForSelector('#graph-host[data-state=ready]');
  const said = `w => { const on = [...w.document.querySelectorAll('#said p.on')]; return on.length === 2 && on.map(p => [p.firstChild.data, p.querySelector('span').textContent]); }`;
  const right = got => got.toSorted((a, b) => a[0].localeCompare(b[0])).map(x => x.join(' | ')).join('\n') === found.nodes.map(n => [`“${n.quote}”`, /emerson/.test(n.ref) ? 'Emerson' : 'Walden']).toSorted((a, b) => a[0].localeCompare(b[0])).map(x => x.join(' | ')).join('\n');
  const short = got => got.map(([words, of]) => [words, /Emerson/.test(of) ? 'Emerson' : /Walden/.test(of) ? 'Walden' : of]);

  await runner.check('where the keys are on a tie, the drawing shows the two sentences it stands on', async () => {
    await page.evaluate(async id => (await import('/ui/js/places/graph.js')).graphHost.post({ type: 'graph.control', op: 'go', id }), found.nodes[0].ref);
    const tie = page.locator('.gc-ties button[aria-label^="echoes"]').first();
    await tie.waitFor();
    await tie.focus();
    const got = await until(said, 'the sentences did not come');
    must(right(short(got)), JSON.stringify(got));
    const heard = await tie.getAttribute('aria-description');
    must(found.nodes.every(n => heard.includes(n.quote)), `a screen reader hears: ${heard}`);
    await page.locator('.gc-head .main').focus();
    await until(`w => !w.document.querySelector('#said p.on')`, 'the sentences stayed');
  });
  await runner.check('and where the pointer rests on the way between the two books; pressed, the way opens the discovery', async () => {
    await page.keyboard.press('Escape');
    await until('w => w.graph.resting() && w.__pf.high() > 0', 'the land did not come up again');
    const box = await page.locator('#graph-host').boundingBox();
    const at = await until(`w => { for (let y = 20; y < w.innerHeight - 80; y += 4) for (let x = 20; x < w.innerWidth - 20; x += 4) { const k = w.graph.line(x, y); if (k >= 0 && w.graph.line(x + 2, y) === k) return [x, y]; } return null; }`, 'there is no way between them');
    await page.mouse.move(box.x + at[0] - 90, box.y + at[1] - 60);
    await page.mouse.move(box.x + at[0], box.y + at[1]);
    must(right(short(await until(said, 'the sentences did not come to the pointer'))), 'other sentences');
    const boxes = await inside(`w => w.document.fonts.ready.then(() => new Promise(done => w.setTimeout(done, 100))).then(() => [...w.document.querySelectorAll('#said p.on')].map(p => p.getBoundingClientRect().toJSON()))`);
    const foot = (await page.locator('.gfoot').boundingBox()).y - box.y;
    must(boxes.length === 2 && boxes.every(b => b.top >= 0 && b.bottom <= foot && b.left >= 0 && b.right <= box.width), `the words run out of the window, or under the line at its foot (${foot}): ${JSON.stringify(boxes)}`);
    const [p, q] = boxes;
    must(p.right <= q.left || q.right <= p.left || p.bottom <= q.top || q.bottom <= p.top, 'one sentence lies on the other');
    await page.mouse.click(box.x + at[0], box.y + at[1]);
    await page.waitForSelector('.gc-over');
    must(!(await inside(`w => w.document.querySelectorAll('#said p.on').length`)), 'the sentences lie beside the pages');
  });
  must(!errors.length, errors.join('; '));
} finally {
  if (browser) await browser.close();
  if (srv) await srv.stop();
  fs.rmSync(archiveDir, { recursive: true, force: true });
}
process.exit(runner.finish() ? 1 : 0);
