import { equal, ok, openReader } from './helpers/reader.mjs';
import { readings } from './looks/reading-year.mjs';
import { generateReadingState } from './looks/reading-fore-edge.mjs';

const t = await openReader(['w-moby-dick', 'w-walden-and-on-the-duty-of-civil-disobedience', 'w-frankenstein', 'w-phaedrus']), { check } = t.runner;

await check('the Library opens an empty history without guessing reading days', async () => {
  const p = await t.page('#library', { ready: '.lib-lead' });
  await p.click('.lib-lead a[href="#your-reading"]');
  await p.waitForSelector('.yr-page .nothing');
  equal(await p.locator('.fe-book').count(), 0, 'no books yet');
});

generateReadingState(t.dir, 'evening');
await check('a first evening shows one closed book fore-edge, bands, slips, and time left', async () => {
  const p = await t.page('#your-reading', { ready: '.fe-svg .fe-book' });
  equal(await p.locator('.fe-book').count(), 1, 'one book');
  ok(await p.locator('.fe-band').count() >= 1, 'inked bands');
  ok(await p.locator('.fe-slip').count() >= 1, 'protruding mark/note slips');
  const colText = await p.innerText('.fe-colophon');
  ok(colText.includes('Moby-Dick'), 'book title');
  ok(/left/.test(colText), 'remaining time shown');
  ok(/words a minute/.test(colText), 'pace shown');
});

generateReadingState(t.dir, 'week');
for (const theme of ['proof', 'mordant', 'legenda']) {
  await check('a week shows books side by side with binding thread and keyboard navigation in ' + theme, async () => {
    const p = await t.page('#library', { ready: '.lib-lead', query: `?theme=${theme}` });
    await p.clock.setFixedTime(new Date('2026-12-26T22:10:00'));
    await p.click('.lib-lead a[href="#your-reading"]');
    await p.waitForSelector('.fe-svg .fe-book');
    equal(await p.locator('.fe-book').count(), 4, 'four books');
    ok(await p.locator('.fe-thread.is-active').count() >= 1, 'active binding thread');
    ok((await p.innerText('.fe-ledger')).includes('days in a row'), 'streak in header');
    const band = p.locator('.fe-band-hit').first();
    await band.focus();
    await p.keyboard.press('Enter');
    await p.waitForSelector('.fe-fix-slip');
    await p.keyboard.press('Escape');
    await p.waitForSelector('.fe-fix-slip', { state: 'detached' });
    await p.getByRole('button', { name: 'Rules', exact: true }).click();
    await p.getByRole('button', { name: 'Midnight', exact: true }).click();
    equal(await p.getByRole('button', { name: 'Midnight', exact: true }).getAttribute('aria-pressed'), 'true', 'midnight rule');
  });
}

readings(t.dir, 70);
await check('many reading days open the panoramic landscape with hover preview and keyboard stepping', async () => {
  const p = await t.page('#your-reading', { ready: '.fe-vista-svg .fe-book' });
  ok(await p.locator('.fe-vista-svg .fe-book').count() >= 1, 'books on panoramic table');
  await p.locator('.fe-vista-svg .fe-book-hit').first().dispatchEvent('pointerenter');
  await p.waitForSelector('.fe-hover-tip:not([hidden])');
  await p.locator('.fe-vista-svg .fe-book-hit').first().dispatchEvent('pointerleave');
  await p.waitForSelector('.fe-hover-tip[hidden]', { state: 'attached' });
});

await check('Search finds Your reading by pace', async () => {
  const p = await t.page('#library', { ready: '.lib-lead' });
  await p.keyboard.press('Control+k');
  await p.locator('#finder input').fill('pace');
  await p.locator('.fi-hit').filter({ hasText: 'Your reading' }).first().click();
  await p.waitForSelector('.fe-svg .fe-book');
});

await t.finish();
