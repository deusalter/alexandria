#!/usr/bin/env node
// UI test: whatever a folder, a note, a picture, a canvas or a template is called, it opens from the list, from a link, from
// Search and by its address, after a reload and with Back; and it is renamed, thrown away and brought back. Made-up notes only.
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { enc, NAMES, said } from './helpers/any-name.mjs';
import { authenticateContext, createRunner, launchBrowser, startRealServer, waitForCondition } from './ui-harness.mjs';

const runner = createRunner(), must = (ok, what) => { if (!ok) throw new Error(what); };
const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'alexandria-any-name-ui-')), at = (rel) => path.join(dir, 'memory/notes', rel);
const put = (file, data) => { fs.mkdirSync(path.dirname(file), { recursive: true }); fs.writeFileSync(file, data); };
const PNG = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==', 'base64');
const web = (p) => enc(p).replace(/[()]/g, (c) => (c === '(' ? '%28' : '%29'));
NAMES.forEach((n, i) => {
  put(at(`F/${n}/inside.md`), `Zebra${i} on the hill.\n`); put(at(`N/${n}.md`), `Quagga${i} by the water.\n`); put(at(`P/${n}.png`), PNG); put(at(`C/${n}.canvas`), JSON.stringify({ nodes: [{ id: 'a', type: 'text', text: `Okapi${i}`, x: 0, y: 0, width: 200, height: 80 }], edges: [] }));
  put(at(`T/${n}.csv`), `animal,place\nIbex${i},rock\n`); put(path.join(dir, 'templates/note', `${n}.md`), `Tapir${i} in the shade.\n`);
});
put(at('Links.md'), NAMES.map((n, i) => `[to ${i} in](F/${web(n)}/inside.md) [to ${i} note](N/${web(n)}.md)`).join('\n\n') + '\n');
put(at('Shown.md'), NAMES.map((n) => `![p](P/${web(n)}.png)`).join('\n\n') + '\n');

const srv = await startRealServer({ archiveDir: dir, keepArchive: true }), browser = await launchBrowser(), errors = [];
/** Goes through all names and tells of every one that fails. */
const each = (name, start, fn) => runner.check(name, async () => {
  const ctx = await browser.newContext({ viewport: { width: 1280, height: 800 }, reducedMotion: 'reduce' }); await authenticateContext(ctx, srv);
  const page = await ctx.newPage(), bad = []; page.setDefaultTimeout(process.env.CI ? 20000 : 6000); page.on('pageerror', (e) => errors.push(e.message));
  await page.goto(`${srv.baseUrl}/ui/index.html?nohint&theme=mordant#human-memory${start}`); await page.locator('.nc-list a').first().waitFor();
  const go = (hash) => page.evaluate((h) => { location.hash = h; }, hash), sees = (words, where = '#main') => page.waitForFunction(([words, where]) => document.querySelector(where)?.innerText.includes(words), [words, where]);
  const press = (href, where = '') => page.locator(`${where} a[href=${JSON.stringify(href)}]`).first().click(), is = (hash) => page.waitForFunction((h) => location.hash === h, hash);
  for (const [i, n] of NAMES.entries()) if (bad.length < 6) await fn({ page, n, i, go, sees, press, is }).catch((e) => bad.push(`${said(n)}: ${e.message.split('\n')[0].slice(0, 90)}`));
  await ctx.close(); must(!bad.length, bad.join('; '));
});
const IN = '.nt-leaf .sheet', inside = (n) => `#human-memory/n/${enc(`F/${n}/inside.md`)}`, note = (n) => `#human-memory/n/${enc(`N/${n}.md`)}`;
try {
  await each('a folder and what is in it, from the list, after a reload, with Back and forward', '/f/F', async ({ page, n, i, go, sees, press, is }) => {
    const folder = `#human-memory/f/${enc(`F/${n}`)}`;
    await go('#human-memory/f/F'); await press(folder, '.nc-tree'); await press(folder, '.nc-way'); await is(folder); await press(inside(n)); await sees(`Zebra${i} on`, IN);
    await page.reload(); await sees(`Zebra${i} on`, IN); await page.goBack(); await is(folder); await page.locator(`a[href=${JSON.stringify(inside(n))}]`).first().waitFor(); await page.goForward(); await sees(`Zebra${i} on`, IN);
  });
  // Returning restores the scroll position. Wait for the link itself, as the first paragraph may be off screen.
  await each('a note, from a link in another', '/n/Links.md', async ({ page, n, i, go, sees, press }) => {
    for (const [href, words] of [[inside(n), `Zebra${i} on`], [note(n), `Quagga${i} by`]]) { await go('#human-memory/n/Links.md'); await press(href, IN); await sees(words, IN); }
    must((await page.title()).includes(n.trim().replace(/\s+/g, ' ')), 'the window is called ' + await page.title());
  });
  await each('from Search', '', async ({ page, i, sees }) => {
    await page.keyboard.press('Control+k'); await page.locator('#finder input').fill(`Zebra${i}`);
    await page.locator('.fi-hit', { hasText: `Zebra${i} on` }).first().click(); await sees(`Zebra${i} on`, IN);
  });
  await each('a picture, a canvas, a table and a template', '/f/P', async ({ page, n, i, go, sees }) => {
    await go(`#human-memory/n/${enc(`P/${n}.png`)}`); await page.waitForFunction((name) => [...document.querySelectorAll('.nt-leaf img')].some((x) => x.naturalWidth === 1 && x.dataset.from === name), `/api/notes/raw?path=${encodeURIComponent(`P/${n}.png`)}`);
    await go(`#human-memory/n/${enc(`C/${n}.canvas`)}`); await sees(`Okapi${i}`); await go(`#human-memory/n/${enc(`T/${n}.csv`)}`); await sees(`Ibex${i}`); await go(`#human-memory/templates/${enc(`note/${n}.md`)}`); await sees(`Tapir${i}`);
  });
  await runner.check('pictures with such names are shown in a note', async () => {
    const ctx = await browser.newContext({ viewport: { width: 1280, height: 800 } }); await authenticateContext(ctx, srv); const page = await ctx.newPage();
    await page.goto(`${srv.baseUrl}/ui/index.html?nohint&theme=mordant#human-memory/n/Shown.md`);
    const got = () => page.evaluate(() => [...document.querySelectorAll('.nt-leaf img')].map((x) => { x.loading = 'eager'; x.scrollIntoView(); return x.naturalWidth && new URLSearchParams(x.dataset.from?.split('?')[1]).get('path'); }));
    await waitForCondition(async () => (await got()).filter(Boolean).length === NAMES.length, 'not all of them', 15000).catch(async (e) => { const has = await got(); throw new Error(`${e.message}: ${NAMES.filter((n) => !has.includes(`P/${n}.png`)).map(said).slice(0, 8)}`); });
    const other = (await got()).flatMap((p, i) => (p === `P/${NAMES[i]}.png` ? [] : [`${p} for ${said(NAMES[i])}`])); must(!other.length, 'another picture than the one that is meant: ' + other.slice(0, 6)); await ctx.close();
  });
  await each('renamed on its page and its name given back, thrown away and brought back', '/f/F', async ({ page, n, i, go, sees, is }) => {
    const menu = async (item) => { await page.locator('.nc-more').click(); await page.locator('.menu-list button', { hasText: item }).first().click(); }, folder = `#human-memory/f/${enc(`F/${n}`)}`, plain = `#human-memory/f/F/plain%20${i}`;
    const called = async (name, to) => { await menu('Rename'); await page.locator('.nc-name').fill(name); await page.keyboard.press('Enter'); await is(to); await sees('inside'); };
    await go(folder); await sees('inside'); await called(`plain ${i}`, plain); if (n === n.trim()) await called(n, folder); // spaces around what you type are not part of the name
    await menu('Move to the trash'); await is('#human-memory/f/F'); await page.locator('#toast button', { hasText: 'Undo' }).click(); await is(n === n.trim() ? folder : plain); await sees('inside');
  });
  await runner.check('an address typed by hand with a % that stands for itself', async () => {
    const ctx = await browser.newContext(); await authenticateContext(ctx, srv); const page = await ctx.newPage(); page.on('pageerror', (e) => errors.push(e.message)); put(at('N/50% done.md'), 'Half of it.\n');
    await page.goto(`${srv.baseUrl}/ui/index.html?nohint&theme=mordant#human-memory/n/N/50% done.md`); await page.waitForFunction(() => document.querySelector('.nt-leaf .sheet')?.innerText.includes('Half of it.')); await ctx.close();
  });
  await runner.check('nothing broke on the way', async () => must(!errors.length, errors.slice(0, 3).join(' | ')));
} finally { await browser.close(); await srv.stop(); fs.rmSync(dir, { recursive: true, force: true }); }
process.exit(runner.finish() ? 1 : 0);
