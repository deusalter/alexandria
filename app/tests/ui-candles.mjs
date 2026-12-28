import fs from 'node:fs';
import path from 'node:path';
import { equal, ok, openReader } from './helpers/reader.mjs';

const t = await openReader(['w-moby-dick', 'w-walden-and-on-the-duty-of-civil-disobedience']);
const { check } = t.runner;

function writeMonth(dir, month, rows) {
  const folder = path.join(dir, 'reading', 'sessions');
  fs.mkdirSync(folder, { recursive: true });
  fs.writeFileSync(path.join(folder, month + '.jsonl'), rows.map(r => JSON.stringify(r)).join('\n') + '\n');
}

function sitting(id, book, chapter, startIso, minutes, wpm = 230, from = 0) {
  const seconds = minutes * 60, words = Math.round(minutes * wpm);
  const start = Date.parse(startIso);
  return {
    id, book, chapter, kind: 'read',
    start: new Date(start).toISOString(),
    end: new Date(start + seconds * 1000).toISOString(),
    from, to: from + words, seconds, words, paceWords: words, paceSeconds: seconds,
    pages: words / 250, printed: false,
  };
}

await check('empty archive opens calmly without candles', async () => {
  const p = await t.page('#your-reading', { ready: '.cd-page .nothing' });
  equal(await p.locator('.cd-hit').count(), 0, 'no candles');
  ok((await p.innerText('.cd-page')).includes('Choose a book'), 'points to Library');
});

// One evening with a pause notch
writeMonth(t.dir, '2026-12', [
  sitting('s-1', 'w-moby-dick', 't-moby-dick-42', '2026-12-26T19:00:00Z', 25, 240, 0),
  sitting('s-2', 'w-moby-dick', 't-moby-dick-42', '2026-12-26T19:40:00Z', 30, 240, 6000),
]);

await check('one evening renders one lit candle, a notch, unburnt book wax, and no month ribbon', async () => {
  const p = await t.page('#library', { ready: '.lib-lead', query: '?theme=proof&light=night' });
  await p.clock.setFixedTime(new Date('2026-12-26T22:00:00Z'));
  await p.evaluate(() => { location.hash = '#your-reading'; });
  await p.waitForSelector('.cd-hit');
  await p.waitForFunction(() => document.querySelector('.cd-book-left')?.textContent?.includes('left'));
  equal(await p.locator('.cd-hit').count(), 1, 'one candle');
  equal(await p.locator('.cd-months').count(), 0, 'no month ribbon on first evening');
  equal(await p.locator('.cd-flame').count(), 1, 'today burning flame');
  const sentence = await p.innerText('.cd-sentence');
  ok(sentence.includes('Moby-Dick') && sentence.includes('55 minutes') && sentence.includes('got up once'), 'evening sentence with notch');
  ok((await p.innerText('.cd-book-info')).includes('pages an hour'), 'pace beside the book');
});

// Direct-on-candle trim & remove + Step back
await check('pressing a candle trims or removes a sitting with one Step back', async () => {
  const p = await t.page('#library', { ready: '.lib-lead', query: '?theme=mordant&light=day' });
  await p.clock.setFixedTime(new Date('2026-12-26T22:00:00Z'));
  await p.evaluate(() => { location.hash = '#your-reading'; });
  await p.waitForSelector('.cd-hit');
  await p.waitForFunction(() => document.querySelector('.cd-book-left')?.textContent?.includes('left'));
  await p.locator('.cd-hit').first().click();
  await p.waitForSelector('.cd-pop');
  // Trim 5 min from the 25-min sitting (55 min -> 50 min)
  await p.locator('.cd-pop').getByRole('button', { name: /Cut 5 min/i }).first().click();
  await p.waitForFunction(() => document.querySelector('.cd-sentence')?.innerText.includes('50 minutes'));
  // Step back restores 55 minutes
  await p.locator('.cd-head').getByRole('button', { name: 'Step back' }).click();
  await p.waitForFunction(() => document.querySelector('.cd-sentence')?.innerText.includes('55 minutes'));
  // Remove one sitting (leaves 30 min) and Step back restores both
  await p.locator('.cd-hit').first().click();
  await p.waitForSelector('.cd-pop');
  await p.locator('.cd-pop').getByRole('button', { name: /Remove/i }).first().click();
  await p.waitForFunction(() => document.querySelector('.cd-sentence')?.innerText.includes('30 minutes'));
  await p.locator('.cd-head').getByRole('button', { name: 'Step back' }).click();
  await p.waitForFunction(() => document.querySelector('.cd-sentence')?.innerText.includes('55 minutes'));
});

// Multi-month with a 3-month gap & keyboard navigation
writeMonth(t.dir, '2026-07', [
  sitting('s-jul-1', 'w-walden-and-on-the-duty-of-civil-disobedience', 't-walden-and-on-the-duty-of-civil-disobedience-2', '2026-07-14T20:00:00Z', 40, 200, 0),
]);
writeMonth(t.dir, '2026-12', [
  sitting('s-d24', 'w-walden-and-on-the-duty-of-civil-disobedience', 't-walden-and-on-the-duty-of-civil-disobedience-2', '2026-12-24T20:00:00Z', 35, 200, 0),
  sitting('s-d25', 'w-moby-dick', 't-moby-dick-42', '2026-12-25T20:00:00Z', 50, 230, 0),
  sitting('s-d26', 'w-moby-dick', 't-moby-dick-42', '2026-12-26T20:00:00Z', 42, 235, 0),
]);

await check('keyboard moves across candles and silent months show a calm return path', async () => {
  const p = await t.page('#library', { ready: '.lib-lead', query: '?theme=legenda&light=night' });
  await p.clock.setFixedTime(new Date('2026-12-26T22:00:00Z'));
  await p.evaluate(() => { location.hash = '#your-reading'; });
  await p.waitForSelector('.cd-hit');
  equal(await p.locator('.cd-hit').count(), 3, 'three candles in December');
  ok((await p.innerText('.cd-callouts')).includes('3 days in a row'), 'streak on the flame thread');
  const active = p.locator('.cd-hit[tabindex="0"]');
  await active.focus();
  await p.keyboard.press('ArrowLeft');
  await p.waitForFunction(() => document.querySelector('.cd-sentence')?.innerText.includes('25 December'));
  // Click silent September in the month ribbon
  await p.locator('.cd-months').getByRole('button', { name: /September 2026.*no reading/i }).click();
  await p.waitForFunction(() => document.querySelector('.cd-sentence')?.innerText.includes('no evenings read'));
  await p.locator('.cd-sentence').getByRole('button', { name: /Return to December/i }).click();
  await p.waitForSelector('.cd-hit');
  equal(await p.locator('.cd-hit').count(), 3, 'returned to December');
});

await t.finish();
