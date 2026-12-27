import fs from 'node:fs';
import path from 'node:path';
import { equal, ok, openReader } from './helpers/reader.mjs';

const moby = 'w-moby-dick', walden = 'w-walden-and-on-the-duty-of-civil-disobedience';
const frank = 'w-frankenstein';
const t = await openReader([moby, walden, frank]);
const folder = path.join(t.dir, 'reading', 'sessions');
fs.mkdirSync(folder, { recursive: true });
function sitting(book, day, hour, from) {
  const dir = path.join(t.dir, 'books', book, 'text');
  const chapter = fs.readdirSync(dir).filter(f => f.endsWith('.json'))
    .map(f => JSON.parse(fs.readFileSync(path.join(dir, f), 'utf8'))).find(c => c.words > 1200);
  const start = Date.UTC(2026, 11, day, hour);
  return { id: book + '-' + day + '-' + hour, book, chapter: chapter.id,
    start: new Date(start).toISOString(), end: new Date(start + 120000).toISOString(),
    from, to: from + 400, kind: 'read', words: 400, seconds: 120, paceSeconds: 120, paceWords: 400, pages: 1.6, printed: false };
}
const rows = [sitting(walden, 24, 19, 0)];
const save = () => fs.writeFileSync(path.join(folder, '2026-12.jsonl'), rows.map(r => JSON.stringify(r)).join('\n') + '\n');
save();
await t.runner.check('one evening names the book and omits the day count', async () => {
  const p = await t.page('#your-reading', { ready: '.yr-cord' });
  equal(await p.locator('.yr-band').count(), 1, 'one passage');
  ok(/2 minutes\s+with Walden/.test(await p.innerText('.yr-sentence')), 'time and book');
  equal(await p.locator('.yr-dates').count(), 0, 'no date strip');
  ok(!/\b1 day\b/.test(await p.innerText('.yr-evening')), 'no day count');
});
rows.unshift(sitting(moby, 22, 17, 0), sitting(moby, 24, 18, 100));
rows.push(sitting(walden, 24, 20, 800));
save();
await t.runner.check('two days apart, two books one evening and two passages with a gap', async () => {
  const p = await t.page('#your-reading', { ready: '.yr-cord', query: '?theme=legenda' });
  const volume = p.locator('.yr-chosen'), sentence = p.locator('.yr-sentence');
  await p.waitForFunction(() => document.querySelectorAll('.yr-band').length === 3);
  equal(await volume.locator('.yr-band').count(), 2, 'the unread gap is left blank');
  ok(/4 minutes\s+with Walden/.test(await sentence.innerText()), 'only time in this book');
  equal(await p.locator('.yr-dates [aria-pressed=true] span').innerText(), '6 min', 'whole evening');
  ok(!(await p.innerText('.yr-detail')).includes('words a minute'), 'four minutes do not establish pace');
  equal(await p.locator('.yr-detail .yr-dates button').count(), 2, 'only reading days, separate from the shelf');
  const other = p.locator('button.yr-volume');
  await other.press('Enter');
  ok(/2 minutes\s+with Moby/.test(await sentence.innerText()), 'other book');
  await p.locator('.yr-dates [aria-pressed=true]').press('ArrowLeft');
  ok((await p.innerText('.yr-when')).includes('22 December'), 'previous day');
  await p.locator('.yr-dates [aria-pressed=true]').press('ArrowRight');
  ok((await sentence.innerText()).includes('Walden'), 'newest book');
  const ranges = await p.evaluate(async () => {
    const { bands } = await import('/ui/reading/first-days.js');
    const chapters = [{ id: 'a', words: 300 }, { id: 'b', words: 700 }];
    const row = { chapter: 'b', from: 100, to: 400, words: 300 };
    return bands(chapters, [row, { ...row, chapter: 'gone' }, { ...row, to: 800 }, { ...row, words: 0 }]);
  });
  equal(JSON.stringify(ranges), '[[0.4,0.7]]', 'whole book positions, only known passages');
});
for (const day of [17, 18, 19, 20]) rows.push(sitting(frank, day, 19, 0));
save();
for (const theme of ['mordant', 'legenda', 'habitus', 'glossa', 'tacet', 'engine', 'lucubration', 'proof', 'selvedge', 'fairsheet', 'zwischenraum']) {
  await t.runner.check('the book and its mark fit beside the sitting in ' + theme, async () => {
    const p = await t.page('#your-reading', { ready: '.yr-cord', query: '?theme=' + theme });
    equal(await p.locator('.yr-dates button').count(), 6, 'six dates');
    equal(await p.locator('.yr-volume').count(), 3, 'one cover per book');
    const layout = await p.evaluate(async () => {
      await document.fonts.ready;
      const rect = s => document.querySelector(s).getBoundingClientRect();
      const book = rect('.yr-chosen'), mark = rect('.yr-cord [data-book]'), detail = rect('.yr-detail');
      const title = document.querySelector('button.yr-volume .lib-cover em').firstChild;
      const at = title.data.indexOf(';'), word = document.createRange();
      word.setStart(title, 0); word.setEnd(title, at + 1);
      const label = title.parentElement;
      const intact = at > 0 && word.getClientRects().length === 1 && word.getBoundingClientRect().width <= label.parentElement.clientWidth;
      return { theme: document.documentElement.dataset.theme, intact, larger: book.width > rect('button.yr-volume').width,
        separated: book.right < mark.left && mark.right < detail.left, aboveShelf: mark.bottom <= book.bottom,
        visible: detail.bottom <= innerHeight };
    });
    equal(layout.theme, theme, 'theme');
    ok(layout.intact && layout.larger && layout.separated && layout.aboveShelf && layout.visible, JSON.stringify(layout));
  });
}
rows.push(sitting(moby, 16, 19, 0));
save();
await t.runner.check('seven days use the whole calendar', async () => {
  const p = await t.page('#your-reading', { ready: '.yr-mark' });
  equal(await p.locator('.yr-evening').count(), 0, 'no short history');
  equal(await p.locator('.yr-mark').count(), 7, 'all days present');
});
await t.finish();
