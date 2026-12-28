import { equal, ok, openReader } from './helpers/reader.mjs';
import { generateReadingState } from './looks/reading-fore-edge.mjs';

const t = await openReader(['w-moby-dick', 'w-walden-and-on-the-duty-of-civil-disobedience', 'w-frankenstein', 'w-phaedrus']), { check } = t.runner;

await check('the Library opens an empty history without guessing reading days', async () => {
  const p = await t.page('#library', { ready: '.lib-lead' });
  await p.click('.lib-lead a[href="#your-reading"]');
  await p.waitForSelector('.yr-page .nothing');
  equal(await p.locator('.fe-canvas').count(), 0, 'no books yet');
});

generateReadingState(t.dir, 'evening');
await check('a first evening shows one flat closed book, straight bands, slips, title with time left, and pace once', async () => {
  const p = await t.page('#your-reading', { ready: '.fe-canvas' });
  equal(await p.locator('.fe-book').count(), 1, 'one book');
  ok(await p.locator('.fe-band').count() >= 1, 'inked bands');
  ok(await p.locator('.fe-slip-hit').count() >= 1, 'protruding mark/note slips');
  const colText = await p.innerText('.fe-colophon');
  ok(colText.includes('Moby-Dick'), 'book title');
  ok(/left/.test(colText), 'remaining time grouped with title');
  equal((colText.match(/words a minute/g) || []).length, 1, 'pace stated once, not twice');
});

generateReadingState(t.dir, 'week');
for (const theme of ['proof', 'mordant', 'legenda']) {
  await check('a week shows stacked flat books with keyboard access and no Rules button in ' + theme, async () => {
    const p = await t.page('#library', { ready: '.lib-lead', query: `?theme=${theme}` });
    await p.clock.setFixedTime(new Date('2026-12-26T22:10:00'));
    await p.click('.lib-lead a[href="#your-reading"]');
    await p.waitForSelector('.fe-canvas');
    equal(await p.locator('.fe-stack-label').count(), 4, 'four stacked books');
    ok((await p.innerText('.fe-ledger')).includes('days in a row'), 'streak in header');
    equal(await p.getByRole('button', { name: 'Rules', exact: true }).count(), 0, 'no Rules clutter');
    const band = p.locator('.fe-band-hit').first();
    await band.focus();
    await p.keyboard.press('Enter');
    await p.waitForSelector('.fe-fix-slip');
    await p.keyboard.press('Escape');
    await p.waitForSelector('.fe-fix-slip', { state: 'detached' });
  });
}

generateReadingState(t.dir, 'gap');
await check('many reading days open monthly book piles with hover preview and close-up bench', async () => {
  const p = await t.page('#your-reading', { ready: '.fe-piles-host .fe-book' });
  ok(await p.locator('.fe-month-mark').count() >= 2, 'month labels beneath piles');
  await p.locator('.fe-piles-host .fe-book-hit').first().dispatchEvent('pointerenter');
  await p.waitForSelector('.fe-hover-tip:not([hidden])');
  await p.locator('.fe-piles-host .fe-book-hit').first().dispatchEvent('pointerleave');
  await p.waitForSelector('.fe-hover-tip[hidden]', { state: 'attached' });
});

await check('Search finds Your reading by pace', async () => {
  const p = await t.page('#library', { ready: '.lib-lead' });
  await p.keyboard.press('Control+k');
  await p.locator('#finder input').fill('pace');
  await p.locator('.fi-hit').filter({ hasText: 'Your reading' }).first().click();
  await p.waitForSelector('.fe-canvas');
});

await t.finish();
