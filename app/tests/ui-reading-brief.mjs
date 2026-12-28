import fs from 'node:fs';
import path from 'node:path';
import { equal, ok, openReader } from './helpers/reader.mjs';
import { prepare } from './looks/reading-brief.mjs';

const t = await openReader(['w-moby-dick', 'w-walden-and-on-the-duty-of-civil-disobedience']);
t.timezoneId = 'UTC';
prepare(t.dir);
const file = path.join(t.dir, 'reading', 'sessions', '2026-12.jsonl');
const brief = fs.readFileSync(file, 'utf8').trim().split('\n').map(s => JSON.parse(s));
const read = p => p.evaluate(async () => (await (await import('/ui/js/archive.js')).api('GET', '/api/reading/sessions')).rows.length);

await t.runner.check('a pair of thirteen-second openings stays on disk, draws no candles, and clears with Step back', async () => {
  const p = await t.page('#your-reading', { ready: '.cd-page .nothing' });
  equal(await p.locator('.cd-hit').count(), 0, 'no candles');
  equal(await p.locator('.nothing a[href="#library"]').innerText(), 'Choose a book', 'first evening still ahead');
  equal(await read(p), 2, 'kept on disk');
  await p.locator('.cd-page').getByRole('button', { name: 'Clear brief visits', exact: true }).click();
  await p.waitForFunction(() => document.querySelector('.nothing')?.innerText.includes('Step back'));
  equal(await read(p), 0, 'cleared');
  await p.locator('.cd-page').getByRole('button', { name: 'Step back', exact: true }).click();
  await p.waitForFunction(() => document.querySelector('.nothing')?.innerText.includes('Clear brief visits'));
  equal(await read(p), 2, 'restored');
});

function sitting(day, seconds, words, n) {
  const start = Date.UTC(2026, 11, day, 17, n * 10);
  return {
    ...brief[0], book: 'w-moby-dick', chapter: 't-moby-dick-42', id: 'read-' + n,
    start: new Date(start).toISOString(), end: new Date(start + seconds * 1000).toISOString(),
    seconds, words, paceWords: words, paceSeconds: seconds, to: words, pages: words / 250,
  };
}
const save = rows => fs.writeFileSync(file, rows.map(r => JSON.stringify(r)).join('\n') + '\n');

save([...brief, sitting(25, 60, 200, 1), sitting(25, 240, 800, 2), sitting(25, 60, 1200, 3)]);
await t.runner.check('one minute counts, leafing adds time only and brief visits add no candles or books', async () => {
  const p = await t.page('#library', { ready: '.lib-lead' });
  await p.clock.setFixedTime(new Date('2026-12-26T23:00:00Z'));
  await p.evaluate(() => { location.hash = '#your-reading'; });
  await p.waitForSelector('.cd-hit');
  equal(await p.locator('.cd-hit').count(), 1, 'only one day');
  const txt = await p.innerText('.cd-callouts');
  ok(/6\s+min/.test(txt), 'all six minutes counted');
  ok(/200 words a minute/.test(txt), 'only the measured five minutes establish pace');
  ok(!txt.includes('Walden'), 'no brief visit shown');
});

save([...brief, ...Array.from({ length: 7 }, (_, i) => sitting(15 + i, 60, 120, i))]);
await t.runner.check('seven days with fewer than a thousand words have no pace', async () => {
  const p = await t.page('#library', { ready: '.lib-lead' });
  await p.clock.setFixedTime(new Date('2026-12-26T23:00:00Z'));
  await p.evaluate(() => { location.hash = '#your-reading'; });
  await p.waitForSelector('.cd-hit');
  equal(await p.locator('.cd-hit').count(), 7, 'no extra day from brief visits');
  ok(!(await p.innerText('.cd-callouts')).includes('words a minute'), 'no pace below 1000 words');
});

await t.finish();
