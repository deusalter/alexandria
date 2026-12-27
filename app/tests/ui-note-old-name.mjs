#!/usr/bin/env node
// A note that has another name since: who comes by the old one gets to it, and a page that has it open goes on writing in it.
import fs from 'node:fs';
import path from 'node:path';
import { authenticateContext, createRunner, launchBrowser, startRealServer, waitForCondition } from './ui-harness.mjs';

const runner = createRunner(), errors = [];
const must = (ok, what) => { if (!ok) throw new Error(what); };
let srv = null, browser = null, page = null;
try {
  srv = await startRealServer();
  const root = path.join(srv.archiveDir, 'memory', 'notes'), file = (n) => path.join(root, n + '.md');
  const is = (n) => { try { return fs.readFileSync(file(n), 'utf8'); } catch { return null; } };
  const names = () => fs.readdirSync(root).filter((n) => n.endsWith('.md')).sort().join();
  fs.mkdirSync(root, { recursive: true });
  for (const [n, text] of [['Fog', 'It hides the pier.\n'], ['Rope', 'Forty fathoms.\n'], ['Bell', 'It rings by itself.\n']]) fs.writeFileSync(file(n), text);
  browser = await launchBrowser();
  const ctx = await browser.newContext({ viewport: { width: 1280, height: 800 }, reducedMotion: 'reduce' });
  await authenticateContext(ctx, srv);
  page = await ctx.newPage();
  page.setDefaultTimeout(process.env.CI ? 20000 : 9000);
  page.on('pageerror', (e) => errors.push(e.message));
  await page.addInitScript(() => {
    const Plain = window.EventSource;
    window.EventSource = class extends Plain { constructor(...a) { super(...a); this.addEventListener('ready', () => { window.__ready = true; }); } };
  });
  const open = async (hash) => { await page.goto('about:blank'); await page.goto(`${srv.baseUrl}/ui/index.html?fresh&nohint&theme=mordant#${hash}`); await page.waitForFunction(() => window.__ready); };
  const at = (n) => page.waitForFunction((x) => decodeURIComponent(location.hash) === `#human-memory/n/${x}.md` && document.querySelector('.ns-title')?.value === x, n);
  const shows = (words) => page.waitForFunction((w) => document.querySelector('.sheet')?.innerText.includes(w), words);
  const elsewhere = (from, to) => { for (let i = 0; ; i++) try { return fs.renameSync(file(from), file(to)); } catch (e) { if (i > 40) throw e; Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, 25); } }; // Windows, while somebody reads it

  await runner.check('back to a note that got its name when you left it', async () => {
    await open('human-memory/notes'); await page.waitForSelector('.nc-list'); await page.keyboard.press('n'); await page.waitForSelector('textarea.ns-title:focus'); await page.keyboard.press('Enter'); await page.waitForSelector('.md-edit:focus');
    await page.keyboard.type('The gulls came in before the wind.'); await page.waitForFunction(() => location.hash.endsWith('/n/Untitled.md'));
    await page.evaluate(() => { location.hash = '#library'; }); await waitForCondition(() => is('The gulls came in before the wind'), names());
    await page.goBack(); await at('The gulls came in before the wind'); await shows('The gulls came in');
    await page.reload(); await at('The gulls came in before the wind');
  });

  await runner.check('its old name leads to it from anywhere, but not once another note had that name', async () => {
    await open('human-memory/n/Untitled.md'); await at('The gulls came in before the wind');
    fs.writeFileSync(file('Untitled'), 'Another one.\n'); await open('human-memory/n/Untitled.md'); await shows('Another one.');
    await page.evaluate(async () => { const { api } = await import('/ui/js/archive.js'); await api('DELETE', '/api/notes/file?path=Untitled.md'); });
    await open('human-memory/n/Untitled.md'); await page.waitForSelector('text=This note is not here any more');
  });

  await runner.check('a note that another program renames while it is open keeps its page, and is written on there', async () => {
    await open('human-memory/n/Fog.md'); await shows('It hides the pier.'); elsewhere('Fog', 'Sea fog'); await at('Sea fog');
    await page.click('.sheet-end'); await page.waitForSelector('.md-edit:focus'); await page.keyboard.type('And the bell.');
    await waitForCondition(() => /pier\.\n\nAnd the bell\./.test(is('Sea fog')), is('Sea fog')); must(is('Fog') === null, 'there are two: ' + names());
  });

  await runner.check('also with words that are not saved yet', async () => {
    await open('human-memory/n/Rope.md'); await shows('Forty fathoms.');
    await page.route('**/api/notes/file', (r) => (r.request().method() === 'PUT' ? setTimeout(() => r.continue().catch(() => {}), 1200) : r.continue()));
    await page.click('.sheet-end'); await page.waitForSelector('.md-edit:focus'); await page.keyboard.type('Less than there was.'); elsewhere('Rope', 'Old rope');
    await waitForCondition(() => /Less than there was\./.test(is('Old rope')), names()); await at('Old rope'); must(!/Rope[^,]*yours/.test(names()), 'there are two: ' + names());
    await page.unroute('**/api/notes/file');
  });

  await runner.check('and with a name you are writing for it', async () => {
    await open('human-memory/n/Bell.md'); await shows('It rings by itself.'); await page.click('textarea.ns-title'); await page.keyboard.press('Control+A'); await page.keyboard.type('The bell');
    elsewhere('Bell', 'Buoy'); await page.waitForTimeout(900); await page.keyboard.type(' at Skerry'); await page.keyboard.press('Enter');
    await waitForCondition(() => is('The bell at Skerry') === 'It rings by itself.\n', names()); await at('The bell at Skerry'); must(is('Buoy') === null && is('Bell') === null, 'there are two: ' + names());
  });
  const begun = async (words) => {
    await open('human-memory/notes'); await page.waitForSelector('.nc-list'); await page.keyboard.press('n'); await page.waitForSelector('textarea.ns-title:focus'); await page.keyboard.press('Enter'); await page.waitForSelector('.md-edit:focus');
    // The file is there a moment before the server has answered; until then nobody could tell which note another program renames.
    const kept = page.waitForResponse((r) => r.url().endsWith('/api/notes/file') && /POST|PUT/.test(r.request().method()) && r.request().postData()?.includes(words));
    await page.keyboard.type(words); await kept; await page.waitForFunction(() => location.hash.endsWith('/n/Untitled.md')); must(is('Untitled')?.includes(words), names());
  };
  // Back waits until the page that was left has settled: what it did to the name is done by then.
  const leftAs = async (n, words) => {
    await at(n); await page.evaluate(() => { location.hash = '#library'; }); await page.waitForFunction(() => !document.querySelector('.ns-title')); await page.goBack(); await at(n); await shows(words);
    must(is(n)?.includes(words) && is('See') === `Look at [[${n}]].\n`, `${names()}: ${is('See')}`);
  };
  await runner.check('a new note that you name in a second window keeps that name when you leave the first', async () => {
    fs.writeFileSync(file('See'), 'Look at [[Gulls]].\n'); await begun('The gulls sat on the wall.');
    const other = await ctx.newPage();
    try {
      await other.goto(`${srv.baseUrl}/ui/index.html?fresh&nohint&theme=mordant#human-memory/n/Untitled.md`); await other.waitForFunction(() => document.querySelector('.sheet')?.innerText.includes('sat on the wall'));
      await other.fill('textarea.ns-title', 'Gulls'); await other.press('textarea.ns-title', 'Enter'); await waitForCondition(() => is('Gulls') !== null, names());
    } finally { await other.close(); }
    await leftAs('Gulls', 'The gulls sat on the wall.'); must(is('The gulls sat on the wall') === null, names());
  });
  await runner.check('so does one that another program names', async () => {
    fs.writeFileSync(file('See'), 'Look at [[Terns]].\n'); await begun('The terns went south.'); elsewhere('Untitled', 'Terns');
    await leftAs('Terns', 'The terns went south.'); must(is('The terns went south') === null, names());
  });
  await runner.check('nothing failed on the page', async () => must(!errors.length, errors.join(' | ')));
} finally {
  if (browser) await browser.close();
  if (srv) await srv.stop();
}
process.exit(runner.finish() ? 1 : 0);
