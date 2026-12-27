#!/usr/bin/env node
// An empty archive: all ten of the classics it offers are added, though you close the window meanwhile, or stop them and begin again.
import { waitForCondition } from './ui-harness.mjs';
import { firstRunSuite, ok, ten } from './helpers/first-run.mjs';

await firstRunSuite(async ({ check, closing }) => {
  await check('Add all goes on after the window was closed, once and at the next start only', () => closing(async ({ start, close, there, asked, line, toCome }) => {
    let window = await start(2, () => {}); await ten(window); await window.getByRole('button', { name: 'Add all' }).click();
    await waitForCondition(() => asked() === 3, 'it does not come to the third', 30000); ok(/^Adding, 8 left\s+Stop$/.test(await line(window)), await line(window)); await close(window); ok(await there() === 2, `${await there()} are there`);
    window = await start(1, (r) => r.abort(), '#graph'); await waitForCondition(async () => /^7 not added\./.test(await window.locator('#toast').innerText()), 'it does not go on, or does not say what is missing', 30000); ok(asked() === 2 && await there() === 3, `asked ${asked()} times, ${await there()} are there`);
    await window.evaluate(() => { location.hash = '#library/classics'; }); await ten(window); ok(await window.locator('.shelf .offered').count() === 8, 'the missing ones are not offered'); // seven and the guide
    ok(await window.getByRole('button', { name: 'Add the rest' }).getAttribute('aria-disabled') === 'false', 'they cannot be added by hand'); await close(window);
    window = await start(Infinity, null); await waitForCondition(async () => await window.locator('.shelf [role=option]').count() === 10, 'the rest is not on the shelf', 60000); ok(asked() === 7 && await there() === 10, `asked ${asked()} times, ${await there()} are there`); await close(window);
    window = await start(Infinity, null); await window.waitForSelector('.shelf [role=option]'); ok(!await toCome(window) && asked() === 0, 'it asks for them again'); await close(window);
  }));
  await check('Stop, and Add all again at once: every one comes, and is asked for once', () => closing(async ({ start, close, there, asked, toCome }) => {
    // Pressed again while the first is still on its way, and again once it is there and the page is only being told of it.
    let first = null, slow = false; const window = await start(0, (r) => (first ? r.continue() : (first = r))), all = (name) => window.getByRole('button', { name }).click(), stop = () => window.getByRole('button', { name: 'Stop' }).click();
    await window.route('**/api/session/ticket', async (r) => { if (slow) await new Promise((done) => setTimeout(done, 1500)); await r.continue().catch(() => {}); });
    await ten(window); await all('Add all'); await waitForCondition(() => first, 'nothing is asked for'); await stop(); await all('Add all'); await waitForCondition(() => asked() === 3, 'it does not begin again', 30000); await stop();
    slow = true; await first.continue(); await waitForCondition(async () => await there() >= 2, 'the first does not come', 30000); await all('Add the rest'); await window.waitForTimeout(400); slow = false;
    await waitForCondition(async () => await there() === 10 && !await toCome(window) && await window.locator('.adding').isHidden(), 'some never come', 60000); ok(asked() === 10, `asked ${asked()} times`); await close(window);
  }));
});
