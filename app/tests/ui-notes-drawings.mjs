#!/usr/bin/env node
// Excalidraw drawings are drawn: on a page of their own, where you go about in them, and in the notes that show them. Their
// files stay as they are.
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { asNote, writeDrawings } from './fixtures/drawings.mjs';
import { authenticateContext, createRunner, launchBrowser, startRealServer, waitForCondition } from './ui-harness.mjs';

const runner = createRunner(),
  errors = [];
const is = (got, want, what) => {
  if (JSON.stringify(got) !== JSON.stringify(want)) throw new Error(`${what}: ${JSON.stringify(got)} instead of ${JSON.stringify(want)}`);
};
const must = (ok, what) => {
  if (!ok) throw new Error(what);
};
let srv = null,
  browser = null;
const root = fs.mkdtempSync(path.join(os.tmpdir(), 'alexandria-ui-drawings-'));
const MAIN = 'Drawings/What everybody wants.excalidraw.md';
try {
  writeDrawings(path.join(root, 'memory', 'notes'));
  srv = await startRealServer({ archiveDir: root });
  const file = p => path.join(root, 'memory', 'notes', p),
    was = Object.fromEntries([MAIN, 'Drawings/Rope.excalidraw.md', 'Drawings/Old way.excalidraw', 'Drawings/Torn.excalidraw.md', 'The ledger.md'].map(p => [p, fs.readFileSync(file(p), 'utf8')]));
  browser = await launchBrowser();
  const context = await browser.newContext({ viewport: { width: 1280, height: 800 } });
  await authenticateContext(context, srv);
  const open = async (p, seen) => {
    const page = await context.newPage();
    page.on('pageerror', e => errors.push(e.message));
    page.on('console', m => m.type() === 'error' && errors.push(m.text()));
    await page.goto(`${srv.baseUrl}/ui/index.html?fresh&nohint&theme=mordant#human-memory/n/${p.split('/').map(encodeURIComponent).join('/')}`);
    if (seen) await page.waitForSelector(seen, { timeout: 20000 });
    return page;
  };
  const view = page => page.locator('.xd-view svg').first().evaluate(s => s.getAttribute('viewBox').split(' ').map(Number));

  await runner.check('a drawing takes the page: its words, its lines, its picture, and nothing of what stands in its file', async () => {
    const page = await open(MAIN, '.xd-view svg');
    is(await page.locator('h1').first().textContent(), 'What everybody wants', 'its name');
    const words = await page.locator('.xd-view .xt').allTextContents();
    for (const w of ['What everybody wants', 'Marawants the ledger', 'The light', 'steals', 'tide = 6 h 12 min']) must(words.includes(w), w + ' is not among ' + JSON.stringify(words));
    must(!/compressed-json|Excalidraw Data|\^\w{8}/.test(await page.locator('body').innerText()), 'its file is seen');
    await page.waitForFunction(() => [...document.querySelectorAll('.xd-view img')].some(x => x.naturalWidth === 480));
    // All of it is in view, and nothing of what was taken out.
    const out = await page.locator('.xd-view').evaluate(v => {
      const a = v.getBoundingClientRect();
      return [...v.querySelectorAll('.xt, .xd-file')].map(x => x.getBoundingClientRect()).filter(r => r.left < a.left || r.right > a.right || r.top < a.top || r.bottom > a.bottom).length;
    });
    is(out, 0, 'outside of what is seen');
    // Its letters keep to the room they had: a word in a box stays in it.
    let wide = [];
    await waitForCondition(async () => {
      wide = await page.locator('.xd-view .xt').evaluateAll(l => l.map(t => [t.textContent, Math.round(t.getBBox().width)]));
      return Math.abs(wide.find(([t]) => t === 'The ledger')[1] - 132) < 6 && wide.every(([, w]) => w < 420);
    }, 'the words do not keep to their room');
    await page.close();
  });

  await runner.check('you go about in it with the keys, the wheel and the mouse, and Fit brings all of it back', async () => {
    const page = await open(MAIN, '.xd-view svg'),
      at = page.locator('.xd-view');
    await waitForCondition(async () => (await view(page))[2] > 900, 'it does not fit');
    const first = await view(page);
    await at.focus();
    await page.keyboard.press('+');
    const near = await view(page);
    must(near[2] < first[2] * 0.9, 'not nearer');
    await page.keyboard.press('ArrowRight');
    must((await view(page))[0] > near[0], 'not to the right');
    await page.keyboard.press('0');
    is(await view(page), first, 'after 0');
    const box = await at.boundingBox();
    await page.mouse.move(box.x + 40, box.y + 40);
    await page.mouse.down();
    await page.mouse.move(box.x + 140, box.y + 90, { steps: 4 });
    await page.mouse.up();
    must((await view(page))[0] < first[0] - 40, 'not drawn along');
    await page.mouse.wheel(0, -200);
    must((await view(page))[2] < first[2], 'not nearer with the wheel');
    await page.getByRole('button', { name: 'Fit' }).click();
    is(await view(page), first, 'after Fit');
    await page.getByRole('button', { name: 'Zoom out' }).click();
    must((await view(page))[2] > first[2], 'not further');
    await page.close();
  });

  await runner.check('what has a link in it leads there, also with the keyboard; drawn along by it, you stay', async () => {
    const page = await open(MAIN, '.xd-view a.xd-to'),
      link = page.locator('.xd-view a.xd-to').first();
    const r = await link.boundingBox();
    await page.mouse.move(r.x + r.width / 2, r.y + r.height / 2);
    await page.mouse.down();
    await page.mouse.move(r.x + r.width / 2 + 60, r.y + r.height / 2 + 20, { steps: 4 });
    await page.mouse.up();
    must(decodeURIComponent(page.url()).endsWith(MAIN), 'gone to ' + page.url());
    await link.focus();
    await page.keyboard.press('Enter');
    await page.waitForFunction(() => decodeURIComponent(location.hash).endsWith('/The ledger.md'));
    await page.close();
  });

  await runner.check('in a note it is shown, or only the part that is named, as wide as you say', async () => {
    const page = await open('The ledger.md', '.sheet .xd svg');
    await waitForCondition(async () => (await page.locator('.sheet .xd').count()) === 2, 'not both are shown');
    is(await page.locator('.sheet .md-embed-from').allTextContents(), ['What everybody wants', 'What everybody wants'], 'the names above');
    is(await page.locator('.sheet .xd').nth(1).locator('.xt').allTextContents(), ['Marawants the ledger'], 'the part');
    is(Math.round((await page.locator('.sheet .xd').nth(1).boundingBox()).width), 300, 'how wide');
    is(await page.locator('.sheet .xd').first().locator('.xt').count(), 8, 'the whole');
    await page.locator('.sheet .md-embed-from').first().click();
    await page.waitForSelector('.xd-view svg');
    await page.close();
  });

  await runner.check('your words before a drawing stand below it, an old file of its own is drawn, and a torn one is a note', async () => {
    const page = await open('Drawings/Rope.excalidraw.md', '.xd-words a');
    is((await page.locator('.xd-words').innerText()).trim(), 'Rope is coiled with the sun. See The ledger.', 'your words');
    is(await page.locator('.xd-view .xt').allTextContents(), ['Coiled to the left'], 'its words');
    await page.close();
    const old = await open('Drawings/Old way.excalidraw', '.xd-view svg');
    is([await old.locator('h1').first().textContent(), await old.locator('.xd-view .xt').allTextContents()], ['Old way', ['The old way in']], 'the old one');
    await old.close();
    const torn = await open('Drawings/Torn.excalidraw.md', '.sheet .md-block');
    await torn.waitForFunction(() => document.querySelector('.sheet')?.innerText.includes('Half of it')); // it can be read once its faces are there
    await torn.close();
  });

  await runner.check('drawn on in Obsidian meanwhile, it follows, and you stay where you look', async () => {
    const page = await open('Drawings/Rope.excalidraw.md', '.xd-view svg');
    await page.getByRole('button', { name: 'Zoom in' }).click();
    const at = await view(page);
    fs.writeFileSync(file('Drawings/Rope.excalidraw.md'), was['Drawings/Rope.excalidraw.md'].replaceAll('Coiled to the left', 'Coiled to the right'));
    await waitForCondition(async () => (await page.locator('.xd-view .xt').allTextContents()).join() === 'Coiled to the right', 'it does not follow');
    is(await view(page), at, 'where you look');
    fs.writeFileSync(file('Drawings/Rope.excalidraw.md'), asNote([]));
    await waitForCondition(async () => (await page.locator('.xd-view').innerText()).includes('Nothing is drawn on it'), 'empty');
    must(!(await page.locator('.cv-tools').isVisible()), 'nothing to go about in');
    fs.writeFileSync(file('Drawings/Rope.excalidraw.md'), was['Drawings/Rope.excalidraw.md']);
    await page.waitForSelector('.xd-view .xt');
    await page.close();
  });

  await runner.check('no error on any page, and every file is as it was', () => {
    is(errors, [], 'errors');
    for (const [p, text] of Object.entries(was)) is(fs.readFileSync(file(p), 'utf8') === text, true, p);
  });
} finally {
  if (browser) await browser.close();
  if (srv) await srv.stop();
  fs.rmSync(root, { recursive: true, force: true, maxRetries: 5 });
}
process.exit(runner.finish() ? 1 : 0);
