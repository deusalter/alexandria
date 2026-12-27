import { equal, ok, openReader } from './helpers/reader.mjs';
import { readings } from './looks/reading-year.mjs';

const t = await openReader(), { check } = t.runner;
await check('the Library opens an empty history without guessing reading days', async () => {
  const p = await t.page('#library', { ready: '.lib-lead' });
  await p.click('.lib-lead a[href="#your-reading"]');
  await p.waitForSelector('.yr-page .nothing');
  equal(await p.locator('.yr-mark').count(), 0, 'no marks');
});
readings(t.dir, 1);
await check('a first sitting has a binding, a chapter and a page, with no empty year', async () => {
  const p = await t.page('#reader/t-moby-dick-42');
  await p.click('.read-year');
  await p.waitForFunction(() => document.querySelector('.yr-detail')?.innerText.includes('pages 1 to 37'));
  equal(await p.locator('.yr-mark').count(), 1, 'one mark');
  ok(!(await p.innerText('.yr-stats')).includes('Longest'), 'no streak yet');
  const colour = await p.evaluate(() => window.ALEXANDRIA.get('w-moby-dick').spineColor);
  equal(await p.locator('.yr-mark [data-book] path').first().getAttribute('fill'), colour, 'cloth');
});
readings(t.dir, 7, 120);
await check('the first week shows hours on long evenings', async () => {
  const p = await t.page('#your-reading', { ready: '.yr-mark', query: '?theme=mordant' });
  ok(/2\s+h/.test(await p.textContent('.yr-art')), 'hours above the mark');
});
readings(t.dir, 7);
for (const theme of ['legenda', 'mordant', 'tacet']) {
  await check('open a reading day with the keyboard in ' + theme, async () => {
    const p = await t.page('#your-reading', { ready: '.yr-mark', query: '?theme=' + theme });
    equal(await p.locator('.yr-mark').count(), 6, 'one mark per reading day');
    const active = p.locator('.yr-mark[tabindex="0"]');
    ok((await active.getAttribute('aria-label')).includes('Saturday 26 December'), 'date read aloud');
    await active.focus();
    await p.keyboard.press('ArrowLeft');
    equal(await active.getAttribute('data-date'), '2026-12-25', 'previous evening');
    ok((await p.innerText('.yr-detail')).includes('25 December'), 'detail');
    await p.getByRole('button', { name: 'Pace', exact: true }).click();
    ok((await p.innerText('.yr-books')).includes('By hour'), 'pace');
    await p.getByRole('button', { name: 'Books', exact: true }).click();
    equal(await p.locator('.yr-axis .yr-trace span').count(), 12, 'month names');
    await p.locator('.yr-trace button').first().focus();
    const hit = await p.locator('.yr-trace button').first().boundingBox();
    ok(hit.width >= 28 && hit.height >= 28, 'comfortable target');
    await p.keyboard.press('ArrowRight');
    await p.keyboard.press('Enter');
    await p.waitForSelector('.yr-detail');
    await p.getByRole('button', { name: 'Days in a row', exact: true }).click();
    await p.getByRole('button', { name: 'Midnight' }).click();
    equal(await p.getByRole('button', { name: 'Midnight' }).getAttribute('aria-pressed'), 'true', 'midnight');
  });
}
readings(t.dir, 70);
await check('step between months and hover without losing a selected day', async () => {
  const p = await t.page('#your-reading', { ready: '.yr-mark' });
  await p.focus('.yr-mark[tabindex="0"]');
  await p.keyboard.press('PageUp');
  ok((await p.innerText('.yr-date')).includes('November'), 'previous month');
  await p.locator('.yr-mark').last().dispatchEvent('pointerenter');
  await p.waitForSelector('.yr-preview');
  equal(await p.innerText('.yr-date'), '26 December', 'preview');
  await p.locator('.yr-mark').last().dispatchEvent('pointerleave');
  await p.waitForSelector('.yr-preview', { state: 'detached' });
  ok((await p.innerText('.yr-date')).includes('November'), 'selection kept');
});
await check('Search finds the page by pace', async () => {
  const p = await t.page('#library', { ready: '.lib-lead' });
  await p.keyboard.press('Control+k');
  await p.locator('#finder input').fill('pace');
  await p.locator('.fi-hit').filter({ hasText: 'Your reading' }).first().click();
  await p.waitForSelector('.yr-detail');
});
await check('the best run survives a break and a past year has its own name on dark ground by day', async () => {
  const p = await t.page('#library', { ready: '.lib-lead', query: '?theme=zwischenraum&light=day' });
  await p.clock.setFixedTime(new Date('2027-01-06T12:00:00Z'));
  await p.click('.lib-lead a[href="#your-reading"]');
  await p.waitForSelector('.yr-mark');
  ok((await p.innerText('.yr-stats')).includes('2026'), 'longest run carries its year');
  ok((await p.textContent('.yr-art')).includes('days in 2026'), 'past year');
  const lines = p.locator('.yr-mark [data-book]').first().locator('path');
  ok((await lines.first().getAttribute('stroke')).includes('color-mix'), 'book colour on dark ground');
  equal(await lines.last().getAttribute('stroke'), 'var(--ground-ink)', 'midrib');
});
readings(t.dir, 70, 120);
await check('two hours today and distinct targets for consecutive days', async () => {
  const p = await t.page('#library', { ready: '.lib-lead' });
  await p.clock.setFixedTime(new Date('2026-12-26T23:00:00Z'));
  await p.click('.lib-lead a[href="#your-reading"]');
  await p.waitForSelector('.yr-mark');
  ok(/2\s+h today/.test(await p.innerText('.yr-stats')), 'hours today');
  await p.getByRole('button', { name: 'Books', exact: true }).click();
  const penultimate = p.locator('.yr-trace button').nth(-2);
  const rect = await penultimate.boundingBox();
  await p.mouse.click(rect.x + rect.width / 2, rect.y + rect.height / 2);
  await p.waitForSelector('.yr-detail');
  equal(await p.innerText('.yr-date'), '25 December', 'nearest mark wins');
});
await t.finish();
