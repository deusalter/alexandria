#!/usr/bin/env node
// UI test: Notes, a few of them: what is typed is kept, shown and linked where it says, whatever happens to its folder.
import fs from 'node:fs';
import path from 'node:path';
import { authenticateContext, createRunner, launchBrowser, startRealServer, waitForCondition } from './ui-harness.mjs';

const runner = createRunner();
const errors = [];
const must = (ok, what) => {
  if (!ok) throw new Error(what);
};
let srv = null,
  browser = null;

try {
  srv = await startRealServer();
  const root = path.join(srv.archiveDir, 'memory', 'notes');
  fs.mkdirSync(path.join(root, 'Garden', 'Beds'), { recursive: true });
  const put = (name, text) => fs.writeFileSync(path.join(root, name), text);
  const read = name => fs.readFileSync(path.join(root, name), 'utf8');
  const has = name => fs.existsSync(path.join(root, name));
  const dot = 'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==';
  put('Garden/dot.png', Buffer.from(dot, 'base64'));
  put('Garden/Seen.md', 'Once.\n');

  must((await fetch(`${srv.baseUrl}/api/notes/tree`, { headers: srv.headers })).ok, 'the folders cannot be read');
  browser = await launchBrowser();
  const ctx = await browser.newContext({ viewport: { width: 1280, height: 800 }, reducedMotion: 'reduce' });
  await authenticateContext(ctx, srv);
  const page = await ctx.newPage();
  page.setDefaultTimeout(process.env.CI ? 20000 : 9000);
  page.on('pageerror', e => errors.push(e.message));
  const at = place => page.goto(`${srv.baseUrl}/ui/index.html?fresh&nohint&theme=mordant#human-memory${place}`).then(() => page.reload());
  const open = name => page.waitForFunction(n => decodeURIComponent(location.hash) === '#human-memory/n/' + n, name);
  const row = (kind, words) => page.locator(kind, { hasText: words }).first();

  await runner.check('a picture named a moment ago is shown at once', async () => {
    await at('/new/Garden');
    await page.waitForSelector('.ns-title:focus');
    await page.keyboard.type('Dots');
    await page.keyboard.press('Enter');
    await page.keyboard.type('A dot: ![[dot.png]]');
    await page.keyboard.press('Escape');
    await page.waitForFunction(() => document.querySelector('.sheet img')?.naturalWidth === 1);
  });

  await runner.check('a new page left by Escape is no file, and a note whose name is wiped keeps it', async () => {
    await at('/new/Garden');
    await page.waitForSelector('.ns-title:focus');
    await page.keyboard.type('Never mind');
    await page.keyboard.press('Escape');
    must((await page.inputValue('.ns-title')) === '' && !has('Garden/Never mind.md'), 'Escape kept it');
    await at('/n/Garden/Seen.md');
    await page.click('.ns-title');
    await page.keyboard.press('Control+a');
    await page.keyboard.press('Delete');
    await page.keyboard.press('Enter');
    await page.waitForFunction(() => document.querySelector('.ns-title').value === 'Seen');
    must(has('Garden/Seen.md'), 'the file lost its name');
  });

  await runner.check('a folder is made on the first page, and renamed or thrown away with the last words in it', async () => {
    await at('');
    await page.click('.nc-make');
    await page.keyboard.type('Shed 1.0');
    await page.keyboard.press('Enter');
    await waitForCondition(() => has('Shed 1.0'), 'the folder was not made');
    put('Shed 1.0/Tools.md', 'Spade.\n');
    await fetch(`${srv.baseUrl}/api/notes/tree?sync=1`, { headers: srv.headers });
    await at('/n/' + encodeURIComponent('Shed 1.0') + '/Tools.md');
    const more = async words => {
      await page.click('.sheet .md-block');
      await page.waitForSelector('.md-edit:focus');
      await page.keyboard.press('Control+End');
      await page.keyboard.type(words);
      await page.click('.nc-here .nc-more');
    };
    await more(' Fork.');
    await page.click('.mind-menu >> text=Rename');
    await page.keyboard.press('Control+a');
    await page.keyboard.type('Barn 1.0');
    await page.keyboard.press('Enter');
    await row('.fp-row', 'Tools').click();
    await open('Barn 1.0/Tools.md');
    must(read('Barn 1.0/Tools.md').includes('Spade. Fork.'), read('Barn 1.0/Tools.md'));
    must(!has('Shed 1.0'), 'the old folder came back');
    await page.waitForSelector('.sheet .md-block');
    // a dot in its name does not make it a file
    await page.click('.nc-here .nc-more');
    await page.click('.mind-menu >> text=/^Move$/');
    await page.waitForSelector('.nc-moving');
    await row('.nc-dir', 'Garden').click();
    await page.waitForFunction(() => document.querySelector('.nc-here')?.textContent.startsWith('Garden'));
    await page.click('text=Put it here');
    await page.waitForFunction(() => document.querySelector('.nc-here')?.textContent.startsWith('Barn 1.0'));
    await row('.fp-row', 'Tools').click();
    await page.waitForSelector('.sheet .md-block');
    await more(' Rake.');
    await page.click('.mind-menu >> text=Move to the trash');
    await page.waitForSelector('#toast >> text=Undo');
    must(!has('Garden/Barn 1.0'), 'the folder is still there');
    await page.click('#toast >> text=Undo');
    await waitForCondition(() => has('Garden/Barn 1.0/Tools.md'), 'it did not come back');
    must(read('Garden/Barn 1.0/Tools.md').includes('Spade. Fork. Rake.'), read('Garden/Barn 1.0/Tools.md'));
  });

  await runner.check('a link says which of two notes it means, and one not written yet goes where it says', async () => {
    fs.mkdirSync(path.join(root, 'Kitchen'), { recursive: true });
    put('Garden/Twin.md', 'One.\n');
    put('Kitchen/Twin.md', 'Two.\n');
    await fetch(`${srv.baseUrl}/api/notes/tree?sync=1`, { headers: srv.headers });
    await at('/new/Garden');
    await page.waitForSelector('.ns-title:focus');
    await page.keyboard.type('Pair');
    await page.keyboard.press('Enter');
    await page.keyboard.type('[[Twin');
    await page.locator('.sheet-links button', { hasText: 'Kitchen' }).click();
    await page.keyboard.type(' and [[Kitchen/Jam]]');
    await page.keyboard.press('Escape');
    await waitForCondition(
      () => has('Garden/Pair.md') && read('Garden/Pair.md') === '[[Kitchen/Twin|Twin]] and [[Kitchen/Jam]]',
      'the links are not those',
    );
    await page.locator('.sheet .wl').nth(1).click();
    await open('Kitchen/Jam.md');
    must(has('Kitchen/Jam.md') && !has('Garden/Jam.md'), 'it was made in the wrong folder');
  });

  await runner.check('nothing failed on the page', async () => must(!errors.length, errors.join(' | ')));
} finally {
  if (browser) await browser.close();
  if (srv) await srv.stop();
}
process.exit(runner.finish() ? 1 : 0);
