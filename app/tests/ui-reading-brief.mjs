import fs from 'node:fs';
import path from 'node:path';
import { equal, ok, openReader } from './helpers/reader.mjs';
import { prepare } from './looks/reading-brief.mjs';

const t = await openReader(['w-moby-dick', 'w-walden-and-on-the-duty-of-civil-disobedience']);
prepare(t.dir);
const file = path.join(t.dir, 'reading', 'sessions', '2026-12.jsonl');
const brief = fs.readFileSync(file, 'utf8').trim().split('\n').map(s => JSON.parse(s));
const read = p => p.evaluate(async () => (await (await import('/ui/js/archive.js')).api('GET', '/api/reading/sessions')).rows.length);
const press = (p, name) => p.locator('.yr-page').getByRole('button', { name, exact: true }).click();
await t.runner.check('a pair of thirteen-second openings stays on disk and only appears in Edit', async () => {
  const p = await t.page('#your-reading', { ready: '.yr-page .nothing, .yr-detail' });
  equal(await p.locator('.yr-mark, .yr-detail, .yr-stats').count(), 0, 'no day, headline or pace');
  equal(await p.locator('.nothing a[href="#library"]').innerText(), 'Choose a book', 'first evening still ahead');
  equal(await read(p), 2, 'kept');
  await press(p, 'Edit');
  const remove = p.locator('.yr-brief button').filter({ hasText: 'Remove this sitting' });
  equal(await remove.count(), 2, 'both can be removed');
  await remove.first().click();
  await p.waitForSelector('.nothing');
  equal(await read(p), 1, 'removed one');
  await press(p, 'Step back');
  await p.waitForSelector('.nothing button:has-text("Step back")', { state: 'detached' });
  await p.waitForSelector('.nothing button:has-text("Edit")');
  equal(await read(p), 2, 'restored');
  await press(p, 'Edit');
  await p.keyboard.press('Escape');
  await p.waitForSelector('.nothing');
});

function sitting(day, seconds, words, n) {
  const start = Date.UTC(2026, 11, day, 17, n * 10);
  return { ...brief[0], book: 'w-moby-dick', chapter: 't-moby-dick-42', id: 'read-' + n,
    start: new Date(start).toISOString(), end: new Date(start + seconds * 1000).toISOString(),
    seconds, words, paceWords: words, paceSeconds: seconds, to: words, pages: words / 250 };
}
const save = rows => fs.writeFileSync(file, rows.map(r => JSON.stringify(r)).join('\n') + '\n');
save([...brief, sitting(25, 60, 200, 1), sitting(25, 240, 800, 2), sitting(25, 60, 1200, 3)]);
await t.runner.check('one minute counts, leafing adds time only and brief visits add no days or books', async () => {
  const p = await t.page('#your-reading', { ready: '.yr-detail' });
  equal(await p.locator('.yr-volume').count(), 1, 'only one book');
  equal(await p.locator('.yr-mark').count(), 1, 'only one day');
  ok(/6 minutes/.test(await p.innerText('.yr-sentence')), 'all six minutes counted');
  ok(/200 words a minute/.test(await p.innerText('.yr-stats')), 'only the measured five minutes');
  await press(p, 'Edit');
  equal(await p.locator('.yr-brief .yr-row').count(), 2, 'shorter sittings on another day');
  await press(p, 'Done');
  for (const tab of ['Pace', 'Books', 'Days in a row']) {
    await press(p, tab);
    ok(!(await p.innerText('.yr-page')).includes('Walden'), 'no brief visit in ' + tab);
    if (tab === 'Pace') equal(await p.locator('.yr-row').filter({ hasText: '200 words a minute' }).count(), 2, 'by book and hour');
    if (tab === 'Days in a row') await press(p, '1 min');
  }
  await press(p, '2026');
  equal(await p.locator('.yr-mark').count(), 1, 'changing the rules keeps brief visits out');
});
save([...brief, ...Array.from({ length: 7 }, (_, i) => sitting(15 + i, 60, 120, i))]);
await t.runner.check('seven days with fewer than a thousand words have no pace', async () => {
  const p = await t.page('#your-reading', { ready: '.yr-stats' });
  equal(await p.locator('.yr-mark').count(), 7, 'no extra day');
  ok(!(await p.innerText('.yr-stats')).includes('words a minute'), 'year');
  await press(p, 'Pace');
  ok(!(await p.innerText('.yr-books')).includes('words a minute'), 'book and hour');
});
await t.finish();
