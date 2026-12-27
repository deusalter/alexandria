#!/usr/bin/env node
// An empty archive: the ten classics it offers are stopped for good, here or in another window, and while they come everything stands.
import { waitForCondition } from './ui-harness.mjs';
import { firstRunSuite, ok, ten } from './helpers/first-run.mjs';

await firstRunSuite(async ({ check, closing }) => {
  await check('Stop stops them for good: the one on its way still comes, the others are offered', () => closing(async ({ start, close, there, asked, line, toCome }) => {
    let last = null, window = await start(1, (r) => { last = r; }); await ten(window); await window.getByRole('button', { name: 'Add all' }).click(); await waitForCondition(() => last, 'it does not come to the second', 30000);
    await window.getByRole('button', { name: 'Stop' }).click(); ok(await window.locator('.adding').isHidden(), await line(window)); ok(await window.evaluate(() => document.activeElement.matches('.lib-import')), 'the keyboard is left nowhere');
    await last.continue(); await waitForCondition(async () => await window.locator('.shelf .offered').count() === 9, 'the one on its way did not come', 30000); ok(await window.getByRole('button', { name: 'Add the rest' }).getAttribute('aria-disabled') === 'false', 'the others are not offered'); // eight and the guide
    await close(window); window = await start(Infinity, null); await window.waitForSelector('.shelf [role=option]'); ok(!await toCome(window) && asked() === 0 && await there() === 2, `asked ${asked()} times, ${await there()} are there`); await close(window);
  }));
  await check('Stop in another window stops them here too', () => closing(async ({ start, close, there, asked, toCome }) => {
    let last = null; const window = await start(1, (r) => { last = r; }); await ten(window); await window.getByRole('button', { name: 'Add all' }).click(); await waitForCondition(() => last, 'it does not come to the second', 30000);
    const other = await window.context().newPage(); await other.route('**/api/starters/*', () => {}); await other.goto(window.url().replace(/#.*/, '#library')); await other.getByRole('button', { name: 'Stop' }).click(); await waitForCondition(async () => !await toCome(other), 'they are still to come'); await other.evaluate(async () => (await import('/ui/js/store.js')).store.settled());
    await last.continue(); await waitForCondition(() => window.locator('.adding').isHidden(), 'it goes on here', 30000); ok(asked() === 2 && await there() === 2, `asked ${asked()} times, ${await there()} are there`); await close(window);
  }));
  await check('while they come, everything stands in a narrow window, a menu stays open, and one that is missing is named', () => closing(async ({ start, close, there, asked }) => {
    let window = await start(1, () => {}); await ten(window); await window.getByRole('button', { name: 'Add all' }).click(); await waitForCondition(() => asked() === 2, 'it does not come to the second', 30000);
    for (const width of [680, 860]) { await window.setViewportSize({ width, height: 800 }); const out = await window.locator('.lib-lead').evaluate((e) => [...e.querySelectorAll('h1, button, a')].filter((x) => x.checkVisibility() && (x.getBoundingClientRect().right > innerWidth || x.getBoundingClientRect().left < 0)).map((x) => x.textContent)); ok(!out.length, `${width}: out of the window: ${out}`); }
    await close(window);
    let go; const gate = new Promise((r) => { go = r; }); window = await start(0, async (r) => { await gate; await (asked() === 9 ? r.abort() : r.continue()); }); await waitForCondition(async () => asked() === 1 && await window.locator('.shelf [role=option]').count() === 1, 'not your shelf', 30000); await window.getByRole('button', { name: 'Add from' }).click(); await window.waitForSelector('[role=menu]');
    go(); await waitForCondition(async () => / not added\./.test(await window.locator('#toast').innerText()), 'nothing is said', 60000); const said = await window.locator('#toast').innerText(); ok(/^\D.* not added\./.test(said) && await there() === 9, said); await window.waitForTimeout(700); ok(await window.locator('[role=menu]').isVisible(), 'the menu is closed under your hand');
    await window.keyboard.press('Escape'); await waitForCondition(async () => await window.locator('.shelf [role=option]').count() === 9, 'they are not on the shelf'); await close(window);
  }));
});
