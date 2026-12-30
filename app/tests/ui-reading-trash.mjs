import { equal, ok, openReader } from './helpers/reader.mjs';
import { readings } from './looks/reading-year.mjs';

const t = await openReader(), { check } = t.runner;
t.timezoneId = 'UTC';
readings(t.dir, 7);

await check('trimming minutes in place and removing a sitting both undo with one Step back', async () => {
  const p = await t.page('#library', { ready: '.lib-lead' });
  await p.clock.setFixedTime(new Date('2026-12-26T23:00:00Z'));
  await p.evaluate(() => { location.hash = '#your-reading'; });
  await p.waitForSelector('.cd-hit');

  const count = async n => {
    await p.waitForFunction(k => document.querySelectorAll('.cd-hit').length === k, n);
    const { rows } = await p.evaluate(async () => (await import('/ui/js/archive.js')).api('GET', '/api/reading/sessions'));
    equal(rows.length, n, 'on disk');
  };

  await count(6);
  // Open popover on today's candle, type a draft in the minutes input, and press Escape inside the input to cancel
  await p.locator('.cd-hit').last().click();
  await p.waitForSelector('.cd-pop');
  await p.locator('.cd-min-input').first().fill('3');
  await p.locator('.cd-min-input').first().press('Escape');
  await p.waitForSelector('.cd-pop', { state: 'detached' });
  ok(/42\s+min/.test(await p.innerText('.cd-callouts')), 'Escape from input cancels without saving');
  await count(6);

  // Trim today's 42 min sitting down to 25 min in place (verifying resize keeps unsaved draft + focus) and restore via Step back
  await p.locator('.cd-hit').last().click();
  await p.waitForSelector('.cd-pop');
  const input = p.locator('.cd-min-input').first();
  await input.fill('25');
  await p.setViewportSize({ width: 1180, height: 800 });
  await p.evaluate(() => new Promise(r => requestAnimationFrame(() => requestAnimationFrame(r))));
  equal(await p.locator('.cd-min-input').first().inputValue(), '25', 'unsaved minute draft kept across resize');
  await p.locator('.cd-min-input').first().press('Enter');
  await p.waitForFunction(() => /25\s+min/.test(document.querySelector('.cd-callouts')?.innerText || ''));
  await p.locator('.cd-head').getByRole('button', { name: 'Step back' }).click();
  await p.waitForFunction(() => /42\s+min/.test(document.querySelector('.cd-callouts')?.innerText || ''));

  // Remove today's sitting and restore via Step back
  await p.locator('.cd-hit').last().click();
  await p.waitForSelector('.cd-pop');
  await p.locator('.cd-pop').getByRole('button', { name: /Remove/i }).first().click();
  await count(5);
  await p.locator('.cd-head').getByRole('button', { name: 'Step back' }).click();
  await count(6);
  ok(/42\s+min/.test(await p.innerText('.cd-callouts')), 'original sitting restored');
});

await t.finish();
