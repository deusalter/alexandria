#!/usr/bin/env node
// UI test (part B): whatever a picture, canvas, table, template, or folder is called, it opens, shows inline,
// renames, trashes and undoes, and accepts a hand-typed % in the address. Part A is in ui-any-name.mjs.
import { enc, NAMES, said } from './helpers/any-name.mjs';
import { runAnyNameUi } from './helpers/any-name-ui.mjs';
import { authenticateContext, waitForCondition } from './ui-harness.mjs';

await runAnyNameUi(async ({ runner, must, at, put, srv, browser, errors, each }) => {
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
    await go(folder); await sees('inside'); await called(`plain ${i}`, plain); if (n === n.trim()) await called(n, folder);
    await menu('Move to the trash'); await is('#human-memory/f/F'); await page.locator('#toast button', { hasText: 'Undo' }).click(); await is(n === n.trim() ? folder : plain); await sees('inside');
  });
  await runner.check('an address typed by hand with a % that stands for itself', async () => {
    const ctx = await browser.newContext(); await authenticateContext(ctx, srv); const page = await ctx.newPage(); page.on('pageerror', (e) => errors.push(e.message)); put(at('N/50% done.md'), 'Half of it.\n');
    await page.goto(`${srv.baseUrl}/ui/index.html?nohint&theme=mordant#human-memory/n/N/50% done.md`); await page.waitForFunction(() => document.querySelector('.nt-leaf .sheet')?.innerText.includes('Half of it.')); await ctx.close();
  });
});
