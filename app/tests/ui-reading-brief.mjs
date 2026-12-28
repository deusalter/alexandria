import fs from 'node:fs';
import path from 'node:path';
import { equal, ok, openReader } from './helpers/reader.mjs';
import { prepare } from './looks/reading-brief.mjs';

const t = await openReader(['w-moby-dick', 'w-walden-and-on-the-duty-of-civil-disobedience']);
prepare(t.dir);
const file = path.join(t.dir, 'reading', 'sessions', '2026-12.jsonl');
const brief = fs.readFileSync(file, 'utf8').trim().split('\n').map(s => JSON.parse(s));
const read = p => p.evaluate(async () => (await (await import('/ui/js/archive.js')).api('GET', '/api/reading/sessions')).rows.length);

await t.runner.check('short sub-minute visits stay off the fore-edge and appear only under Short visits', async () => {
  const p = await t.page('#your-reading', { ready: '.yr-page .nothing' });
  equal(await p.locator('.fe-book').count(), 0, 'no fore-edge for brief visits');
  equal(await p.locator('.nothing a[href="#library"]').innerText(), 'Choose a book', 'first evening still ahead');
  equal(await read(p), 2, 'kept on disk');
  await p.getByRole('button', { name: 'Short visits', exact: true }).click();
  const remove = p.locator('.fe-brief-item button');
  equal(await remove.count(), 2, 'both can be removed');
  await remove.first().click();
  await p.waitForFunction(() => document.querySelectorAll('.fe-brief-item').length === 1);
  equal(await read(p), 1, 'removed one');
  await p.keyboard.press('Escape');
  await p.waitForSelector('.nothing');
  await p.locator('.nothing').getByRole('button', { name: 'Step back', exact: true }).click();
  await p.waitForSelector('.nothing button:has-text("Step back")', { state: 'detached' });
  equal(await read(p), 2, 'restored');
});

function sitting(day, seconds, words, n) {
  const start = Date.UTC(2026, 11, day, 17, n * 10);
  return { ...brief[0], book: 'w-moby-dick', chapter: 't-moby-dick-42', id: 'read-' + n,
    start: new Date(start).toISOString(), end: new Date(start + seconds * 1000).toISOString(),
    seconds, words, paceWords: words, paceSeconds: seconds, to: words, pages: words / 250 };
}
const save = rows => fs.writeFileSync(file, rows.map(r => JSON.stringify(r)).join('\n') + '\n');
save([...brief, sitting(25, 60, 200, 1), sitting(25, 240, 800, 2), sitting(25, 60, 1200, 3)]);
await t.runner.check('one minute counts, leafing adds time only, and brief visits add no books', async () => {
  const p = await t.page('#your-reading', { ready: '.fe-svg .fe-book' });
  equal(await p.locator('.fe-book').count(), 1, 'only Moby-Dick');
  const txt = await p.innerText('.fe-colophon');
  ok(/6 minutes/.test(txt), 'all six minutes counted');
  ok(/200 words a minute/.test(txt), 'only measured five minutes set pace');
  ok(!txt.includes('Walden'), 'brief visit excluded');
});

save([...brief, ...Array.from({ length: 7 }, (_, i) => sitting(15 + i, 60, 120, i))]);
await t.runner.check('seven days with fewer than a thousand words invent no pace or time-left estimate', async () => {
  const p = await t.page('#your-reading', { ready: '.fe-svg .fe-book' });
  const txt = await p.innerText('.fe-colophon');
  ok(!txt.includes('words a minute'), 'no invented pace');
  ok(!txt.includes('about '), 'no invented remaining time');
});

await t.finish();
