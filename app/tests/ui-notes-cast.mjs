#!/usr/bin/env node
// UI test: a folder of characters is a page of portraits. Who has no picture has a medallion with a letter; by keyboard,
// in a small window, and as a list again when you want one. The people are invented.
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { authenticateContext, createRunner, launchBrowser, startRealServer, waitForCondition } from './ui-harness.mjs';

const runner = createRunner(), errors = [], must = (ok, what) => { if (!ok) throw new Error(what); };
const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'alexandria-cast-ui-')), notes = path.join(dir, 'memory/notes');
const put = (file, data) => { const at = path.join(notes, file); fs.mkdirSync(path.dirname(at), { recursive: true }); fs.writeFileSync(at, data); };
const PNG = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==', 'base64');
const WHO = ['Ada', 'Bram', 'Corrie', 'The Dog', 'Élise', 'Finch', 'Gale', 'Hask'];
put('Characters/Ada.png', PNG);
put('Characters/Map.png', PNG);
put('Characters/Minor/Echo.md', 'Keeper of the lighthouse.\n');
put('Characters/faces/Bram.png', 'this is no picture');
WHO.forEach((name, i) => put(`Characters/${name}.md`, `---\nrole: ${['ferrywoman', 'smith', 'keeper of the inn'][i] || ''}\n---\n${i < 2 ? `![[${name}.png]]\n\n` : ''}Something about ${name}.\n`));
put('Characters/Characters.md', 'How they are named.\n');
put('Novel/One.md', '[[Corrie]], [[Ada]], [[Bram]].\n');
put('Novel/Two.md', '[[Corrie]] and [[Ada]].\n');
put('Novel/Three.md', '[[Corrie]].\n');

let srv, browser;
try {
  srv = await startRealServer({ archiveDir: dir, keepArchive: true });
  browser = await launchBrowser();
  const ctx = await browser.newContext({ viewport: { width: 1280, height: 800 }, reducedMotion: 'reduce' });
  await authenticateContext(ctx, srv);
  const page = await ctx.newPage(), one = page.locator('.cs-one'), names = () => page.locator('.cs-one b').allInnerTexts();
  page.setDefaultTimeout(process.env.CI ? 20000 : 5000);
  page.on('pageerror', (e) => errors.push(e.message));
  const at = (where) => page.goto(`${srv.baseUrl}/ui/index.html?nohint&theme=mordant#human-memory/${where}`);
  const menu = async (item) => { await page.locator('.nc-more').click(); await page.locator('.menu-list button', { hasText: item }).click(); };

  await runner.check('those the novel speaks of most stand in front, each with a face or a letter', async () => {
    await at('f/Characters');
    await one.first().waitFor();
    must((await names()).join() === 'Corrie,Ada,Bram,Élise,Finch,Gale,Hask,The Dog', 'the order: ' + await names());
    must(await page.locator('.fp-dir', { hasText: 'Minor' }).count() === 1, 'the other characters have their own folder');
    must(await page.locator('.cs-front .cs-one').count() === 3, 'not three in front');
    await waitForCondition(async () => await page.locator('.cs-plate img').count() === 1, 'one picture, and a letter where the file is no picture');
    must(await one.nth(1).locator('img').count() === 1, 'the picture is not Ada’s');
    must((await page.locator('.cs-plate text').allTextContents()).join('') === 'CBÉFGHD', 'the letters: ' + await page.locator('.cs-plate text').allTextContents());
    must((await one.nth(0).innerText()).replace(/\s*\n+\s*/g, ' / ') === 'C / Corrie / keeper of the inn / Something about Corrie.', await one.nth(0).innerText());
    must(await page.locator('.fp-row', { hasText: 'Characters' }).count() === 1, 'the note about all of them is gone, or is one of them');
    must((await page.locator('.fp-print').evaluateAll((all) => all.map((x) => x.title))).join() === 'Map.png', 'the other pictures of the folder, without those that hang above');
  });
  await runner.check('by keyboard to one of them and back, and nothing runs out of a small window', async () => {
    await one.nth(1).focus();
    await page.keyboard.press('Enter');
    await page.waitForFunction(() => location.hash.endsWith('/n/Characters/Ada.md'));
    await page.goBack();
    await one.first().waitFor();
    for (const width of [1920, 1000, 700, 420]) {
      await page.setViewportSize({ width, height: 800 });
      const wide = await page.evaluate(() => { const el = document.querySelector('.fp'); return [el.scrollWidth - el.clientWidth, ...[...document.querySelectorAll('.cs-one')].map((x) => x.scrollWidth - x.clientWidth)]; });
      must(wide.every((x) => x < 2), width + ': ' + wide);
    }
    await page.setViewportSize({ width: 1280, height: 800 });
  });
  await runner.check('as a list again, and so it stays; and another folder as portraits', async () => {
    await menu('Show as a list');
    await page.locator('.fp-row').nth(8).waitFor();
    must(await one.count() === 0, 'still portraits');
    await page.waitForTimeout(400); // what is remembered is on its way to the server
    await page.reload();
    await page.locator('.fp-row').nth(8).waitFor();
    must(await one.count() === 0, 'forgotten');
    await menu('Show as portraits');
    await one.nth(7).waitFor();
    await at('f/Novel');
    await page.locator('.fp-row').nth(2).waitFor();
    must(await one.count() === 0, 'every folder has portraits');
    await menu('Show as portraits');
    await one.nth(2).waitFor();
  });
  await runner.check('what you chose goes along when the folder has another name', async () => {
    await page.locator('.nc-more').click();
    await page.locator('.menu-list button', { hasText: 'Rename' }).click();
    await page.keyboard.press('Control+a');
    await page.keyboard.type('Chapters');
    await page.keyboard.press('Enter');
    await page.waitForFunction(() => location.hash.endsWith('/f/Chapters'));
    await one.nth(2).waitFor();
  });
  await runner.check('nothing failed on the page', async () => must(!errors.length, errors.join(' | ')));
} finally {
  await browser?.close();
  await srv?.stop(false);
  fs.rmSync(dir, { recursive: true, force: true, maxRetries: 5 });
}
process.exit(runner.finish() ? 1 : 0);
