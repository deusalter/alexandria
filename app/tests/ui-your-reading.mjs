import { equal, ok, openReader } from './helpers/reader.mjs';
import { generateReadingState } from './looks/reading-line.mjs';

const t = await openReader([
  'w-moby-dick',
  'w-walden-and-on-the-duty-of-civil-disobedience',
  'w-frankenstein',
  'w-essays-by-ralph-waldo-emerson',
  'w-heart-of-darkness',
  'w-on-the-origin-of-species-by-means-of-natural-selection',
  'w-phaedrus',
  'w-religio-medici-hydriotaphia-and-the-letter-to-a-friend',
]);
const { check } = t.runner;

await check('the Library opens an empty history without guessing reading days', async () => {
  const p = await t.page('#library', { ready: '.lib-lead' });
  await p.click('.lib-lead a[href="#your-reading"]');
  await p.waitForSelector('.yr-page .nothing');
  equal(await p.locator('.tl-sit').count(), 0, 'no sittings');
});

generateReadingState(t.dir, 'evening');
await check('a first evening renders whole-clause words and a clean scholar margin', async () => {
  const p = await t.page('#your-reading', { ready: '.tl-sit', query: '?theme=proof&light=night' });
  equal(await p.locator('.tl-sit').count(), 2, 'two sittings on the first evening');
  const text = await p.innerText('.tl-ribbon');
  ok(text.includes('Call me Ishmael.'), 'natural sentence end preserved');
  const gloss = await p.innerText('.tl-margin');
  ok(gloss.includes('Moby-Dick'), 'book title in margin');
  ok(gloss.includes('words a minute'), 'pace in words');
  ok(gloss.includes('left at this pace'), 'time left in book');
  ok(!/manage|longest run/i.test(gloss), 'no Manage or Longest run clutter');
  ok(!gloss.includes('null'), 'no stray null text');
});

generateReadingState(t.dir, 'week');
await check('one week shows a hairline on missed days, distinct faces, and keyboard navigation', async () => {
  const p = await t.page('#your-reading', { ready: '.tl-sit', query: '?theme=mordant&light=day' });
  equal(await p.locator('.tl-band.is-silent').count(), 1, 'missed day sinks to a hairline');
  const active = p.locator('.tl-sit[tabindex="0"]');
  await active.focus();
  const initialId = await active.getAttribute('data-id');
  await p.keyboard.press('ArrowLeft');
  const movedId = await p.locator('.tl-sit[tabindex="0"]').getAttribute('data-id');
  ok(movedId !== initialId, 'arrow key moves along the line');
});

generateReadingState(t.dir, 'gap');
await check('a year archive opens on the week first and switches to the year in one press, showing gap hairlines and hiding private words', async () => {
  const p = await t.page('#your-reading', { ready: '.tl-sit', query: '?theme=legenda&light=night' });
  ok((await p.locator('.tl-scale-week').count()) === 1, 'opens on the week first');
  await p.locator('.tl-nav').getByRole('button', { name: '2026', exact: true }).click();
  await p.waitForSelector('.tl-scale-year');
  equal(await p.locator('.tl-band.is-silent').count(), 3, 'May, June, July are silent hairlines');
  ok((await p.innerText('.tl-ribbon')).includes('92 quiet days'), 'silent span glossed in words');
  ok((await p.locator('.tl-sit.is-tick').count()) >= 10, 'brief sittings shrink to inked hairlines');
  ok((await p.locator('.tl-sit.is-blind').count()) >= 1, 'private book rendered as typographic rule only');
  const blindText = await p.locator('.tl-sit.is-blind').first().innerText();
  equal(blindText.trim(), '', 'no words leaked for private book');
  const blindLabel = await p.locator('.tl-sit.is-blind').first().getAttribute('aria-label');
  ok(blindLabel.startsWith('Private book'), 'accessible label withholds private title');
});

generateReadingState(t.dir, 'year');
await check('correcting an inflated sitting edits minutes in place and supports Step back', async () => {
  const p = await t.page('#your-reading', { ready: '.tl-sit', query: '?theme=proof&light=night' });
  await p.locator('.tl-nav').getByRole('button', { name: '2026', exact: true }).click();
  await p.waitForSelector('.tl-scale-year');
  const beforeCount = await p.locator('.tl-sit').count();
  const away = p.locator('.tl-sit[data-id="year-away"]');
  await away.click();
  await p.waitForSelector('.tl-slip');
  ok(/2\s+h\s+18\s+min,\s*really/i.test(await p.innerText('.tl-slip')), 'one-line really prompt shown');
  const offered = Number(await p.locator('.tl-slip-mins').inputValue());
  ok(offered >= 1 && offered <= 15, 'likely minutes already offered: ' + offered);
  await p.locator('.tl-slip-keep').click();
  await p.waitForSelector('.tl-undo');
  // Re-open the trimmed sitting to confirm its shortened duration
  await p.locator('.tl-sit[data-id="year-away"]').click();
  await p.waitForSelector('.tl-slip');
  ok(!/2\s+h\s+18\s+min/i.test(await p.innerText('.tl-slip')), 'duration shortened');
  await p.keyboard.press('Escape');
  await p.locator('.tl-undo').first().click();
  await p.waitForSelector('.tl-undo', { state: 'detached' });
  await p.locator('.tl-sit[data-id="year-away"]').click();
  await p.waitForSelector('.tl-slip');
  ok(/2\s+h\s+18\s+min/i.test(await p.innerText('.tl-slip')), 'Step back restored original duration');
  await p.locator('.tl-slip .tl-slip-remove').click();
  await p.waitForFunction(n => document.querySelectorAll('.tl-sit').length === n, beforeCount - 1);
  await p.locator('.tl-undo').first().click();
  await p.waitForFunction(n => document.querySelectorAll('.tl-sit').length === n, beforeCount);
});

await check('Search finds the page by pace', async () => {
  const p = await t.page('#library', { ready: '.lib-lead' });
  await p.keyboard.press('Control+k');
  await p.locator('#finder input').fill('pace');
  await p.locator('.fi-hit').filter({ hasText: 'Your reading' }).first().click();
  await p.waitForSelector('.tl-sit');
});

await t.finish();
