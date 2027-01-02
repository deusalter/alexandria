#!/usr/bin/env node
// Notes by keyboard alone: where the focus is after each press, and that typing goes where you are looking.
import fs from 'node:fs';
import path from 'node:path';
import { authenticateContext, createRunner, launchBrowser, startRealServer } from './ui-harness.mjs';

const runner = createRunner();
const errors = [];
const must = (ok, what) => { if (!ok) throw new Error(what); };
let srv = null, browser = null;

try {
  srv = await startRealServer();
  const root = path.join(srv.archiveDir, 'memory', 'notes');
  const put = (rel, text) => {
    fs.mkdirSync(path.dirname(path.join(root, rel)), { recursive: true });
    fs.writeFileSync(path.join(root, rel), text);
  };
  put('Alder/One.md', 'In the alder folder.\n');
  put('Birch/Two.md', 'In the birch folder.\n');
  put('Soundings.md', 'The lead came up black.\n\nThe tide turned.\n');
  must((await fetch(`${srv.baseUrl}/api/notes/tree?sync=1`, { headers: srv.headers })).ok, 'tree sync failed');

  browser = await launchBrowser();
  const ctx = await browser.newContext({ viewport: { width: 1280, height: 800 }, reducedMotion: 'reduce' });
  await authenticateContext(ctx, srv);
  const page = await ctx.newPage();
  page.setDefaultTimeout(process.env.CI ? 20000 : 12000);
  page.on('pageerror', e => errors.push(e.message));

  const go = async hash => {
    await page.goto('about:blank');
    await page.goto(`${srv.baseUrl}/ui/index.html?nohint&theme=mordant&light=day#human-memory${hash}`);
  };
  const press = k => page.keyboard.press(k);
  const row = id => `.nc-tree a[data-id="${id}"]`;
  const focused = sel => page.waitForFunction(s => document.activeElement?.matches(s), sel);
  const has = async (rel, text) => {
    const read = () => (fs.existsSync(path.join(root, rel)) ? fs.readFileSync(path.join(root, rel), 'utf8') : null);
    for (let i = 0; i < 100 && read() !== text; i++) await new Promise(r => setTimeout(r, 100));
    must(read() === text, `${rel} is ${JSON.stringify(read())}`);
  };

  await runner.check('Enter on the open note takes you into its words, and Shift Tab comes back from the room at the end', async () => {
    await go('');
    await page.focus(row('Soundings.md'));
    await press('Enter');
    await page.waitForSelector('.ns-title');
    await page.focus(row('Soundings.md'));
    await press('Enter');
    await focused('.md-edit');
    await press('Escape');
    await page.focus(row('Soundings.md'));
    await press('Enter');
    await focused('.md-edit');
    // Back in the first paragraph, three letters in.
    await press('Control+Home');
    await press('ArrowUp');
    await press('ArrowUp');
    await press('Home');
    for (let i = 0; i < 3; i++) await press('ArrowRight');
    const at = () => page.evaluate(() => [document.activeElement.value, document.activeElement.selectionStart]);
    const before = await at();
    await press('Tab');
    await focused('.sheet-end');
    const look = await page.$eval('.sheet-end', e => [getComputedStyle(e, '::after').content, getComputedStyle(e).outlineStyle, e.matches(':focus-visible'), e.parentElement.className, getComputedStyle(e).outlineWidth]); must(look[0].includes('Write at the end') && look[1] === 'none', 'looks ' + JSON.stringify(look));
    await press('Shift+Tab');
    await focused('.md-edit');
    must(JSON.stringify(await at()) === JSON.stringify(before), `came back to ${JSON.stringify(await at())}, not ${JSON.stringify(before)}`);
  });

  await runner.check('the menu of a row starts at its first line, and Move puts you in Find folder', async () => {
    await go('');
    await page.focus(row('Soundings.md'));
    await press('Shift+F10');
    await page.waitForFunction(() => document.activeElement?.textContent === 'Rename');
    await press('ArrowDown');
    await press('Enter');
    await focused('.nc-dest');
    await page.keyboard.type('Bir');
    must(await page.$eval('.nc-dest', e => e.value === 'Bir'), 'typing did not go to Find folder');
    await press('Escape');
    await press('Escape');
    await page.focus(row('Alder'));
    await press('Shift+F10');
    await page.waitForFunction(() => document.activeElement?.textContent === 'New folder');
    await press('Escape');
  });

  await runner.check('F2 renames a folder or a note and the focus stays on that row', async () => {
    await go('');
    await page.focus(row('Alder'));
    await press('F2');
    await focused('.nc-name');
    await page.keyboard.type('Cedar');
    await press('Enter');
    await focused(row('Cedar'));
    await page.focus(row('Soundings.md'));
    await press('F2');
    await focused('.nc-name');
    await page.keyboard.type('Depths');
    await press('Enter');
    await focused(row('Depths.md'));
  });

  await runner.check('a folder just named has the focus', async () => {
    await go('');
    await page.focus('button.mbt:has-text("New folder")');
    await press('Enter');
    await focused('.nc-name');
    await page.keyboard.type('Yew');
    await press('Enter');
    await focused(row('Yew'));
  });

  await runner.check('Ctrl Z takes back what went to the trash while the line stands', async () => {
    await go('');
    await page.focus(row('Depths.md'));
    await press('Shift+F10');
    await page.waitForFunction(() => document.activeElement?.textContent === 'Rename');
    await press('End');
    await press('Enter');
    await page.waitForSelector('#toast button:has-text("Undo")');
    for (let i = 0; i < 100 && fs.existsSync(path.join(root, 'Depths.md')); i++) await new Promise(r => setTimeout(r, 100));
    await press('Control+z');
    await has('Depths.md', 'The lead came up black.\n\nThe tide turned.\n');
  });

  await runner.check('no page errors', async () => must(!errors.length, errors.join(' | ')));
} finally {
  if (browser) await browser.close();
  if (srv) await srv.stop();
}
process.exit(runner.finish() ? 1 : 0);
