// Your marks are found where you look for them: on their page in Notes, from any other page there, in the book itself, and in Search.
import fs from 'node:fs';
import path from 'node:path';
import { openReader, equal, ok } from './helpers/reader.mjs';

const MOBY = 'w-moby-dick', PLATO = 'w-phaedrus', t = await openReader([MOBY, PLATO]), check = t.runner.check;
const chapter = (book, n) => { const at = path.join(t.dir, 'books', book, 'text'); for (const f of fs.readdirSync(at)) { const c = JSON.parse(fs.readFileSync(path.join(at, f), 'utf8')); if (c.id === n) return c; } };
let made = 0; // the first words of a paragraph, marked on this day
const mark = (book, id, nth, date, note = '') => { const b = chapter(book, id).blocks.filter((x) => (x.text || '').length > 60)[nth], quote = b.text.slice(0, b.text.indexOf(' ', 40)); return { id: `a-${String(++made).padStart(3, '0')}`, date, kind: note ? 'note' : 'highlight', workId: book, textId: id, target: b.id, targetType: 'block', quote, start: 0, end: quote.length, note, motifs: [], links: [] }; };
const M = 't-moby-dick-', moby = [...[8, 14, 22, 28, 35, 36, 40, 41, 45, 48].map((n) => mark(MOBY, M + n, 1, '2026-02-03')), mark(MOBY, M + 42, 3, '2026-02-10', 'Fear without a face'), mark(MOBY, M + 42, 1, '2026-02-11', 'Snow, and the albatross'), mark(MOBY, M + 96, 2, '2026-02-12', 'He steers asleep')];
const plato = [mark(PLATO, 't-phaedrus-1', 4, '2026-02-20', 'Snow would do as well as a river'), mark(PLATO, 't-phaedrus-1', 9, '2026-02-21'), { ...mark(PLATO, 't-phaedrus-1', 12, '2026-02-19', 'Ask what tree it was'), quote: '', start: null, end: null }];   // the last quotes nothing
fs.mkdirSync(path.join(t.dir, 'notes'), { recursive: true }); for (const [id, all] of [[MOBY, moby], [PLATO, plato]]) fs.writeFileSync(path.join(t.dir, 'notes', id + '.jsonl'), all.map((a) => JSON.stringify(a)).join('\n') + '\n'); await t.restart();

const rows = (p) => p.locator('.db-note').count(), many = (p, n) => p.waitForFunction((n) => document.querySelectorAll('.db-note').length === n, n), find = async (p, words) => { await p.fill('.nc-find', words); };
const books = (p) => p.locator('.nc-book').evaluateAll((all) => all.map((a) => [a.querySelector('span').textContent, a.querySelector('b').textContent, a.classList.contains('on')])), lit = (p) => p.evaluate(() => [...(CSS.highlights.get('marks-found') || [])].map((r) => r.toString()));
const name = (p, id) => p.evaluate((id) => { const w = ALEXANDRIA.get(id); return w.short || w.title; }, id), ALL = moby.length + plato.length;

await check('under Marks stand the books you marked, the last first, and each has its own page', async () => {
  const p = await t.page('#human-memory/marks', { ready: '.db-note' }), M1 = await name(p, MOBY), P1 = await name(p, PLATO); equal([await rows(p), await books(p)], [ALL, [[P1, '3', false], [M1, '13', false]]], 'all of them');
  await p.click(`.nc-book:has-text("${M1}")`); await many(p, 13); equal([await p.evaluate(() => location.hash), await p.textContent('.db-book'), await books(p)], ['#human-memory/marks/' + MOBY, M1, [[P1, '3', false], [M1, '13', true]]], 'one book');
  equal(await p.locator('.nc-day[aria-current=page], .nc-book[aria-current=page]').count(), 1, 'one of them is where you are'); await p.click('.nc-day:text-is("Marks")'); await many(p, ALL); await p.goto('about:blank'); await p.close();
});
await check('Find on that page leaves the marks that have the words: of the book, of your note, or some of each', async () => {
  const p = await t.page('#human-memory/marks', { ready: '.db-note' }), M1 = await name(p, MOBY), P1 = await name(p, PLATO);
  await find(p, 'snow'); await many(p, 2); await p.waitForFunction(() => document.querySelector('.nc-book b').textContent === '1'); equal([await books(p), await lit(p)], [[[P1, '1', false], [M1, '1', false]], ['Snow', 'Snow']], 'in both books');
  const word = /[a-z]{6,}/.exec(moby[11].quote)[0]; await find(p, `albatross ${word}`); await many(p, 1); ok((await p.textContent('.db-note')).includes('Snow, and the albatross'), 'your note and the words beside it'); equal((await lit(p)).length, 2, 'both are lit');
  await find(p, 'snow moby'); await many(p, 1); await find(p, 'moby dick'); await many(p, 13); await find(p, 'nowhere at all'); await many(p, 0); await find(p, 'or the whale'); await many(p, 13); /* its whole title */ await find(p, 'nowhere at all'); await many(p, 0); ok(/No marks with “nowhere at all”/.test(await p.textContent('.db')), 'says so'); await p.waitForFunction(() => document.querySelector('.nc-list').textContent === 'Nothing');
  equal(await p.evaluate(() => document.activeElement.className), 'nc-find', 'you go on typing'); await p.keyboard.press('Escape'); await many(p, ALL); equal(await lit(p), [], 'nothing is lit any more'); await p.close();
});
await check('you go to a mark and come back: what you looked for and where you were on the page', async () => {
  const p = await t.page('#human-memory/marks/' + MOBY, { ready: '.db-note' }); await p.evaluate(() => { document.querySelector('.db').scrollTop = 420; }); await p.waitForFunction(() => document.querySelector('.db').scrollTop > 300); const top = await p.evaluate(() => document.querySelector('.db').scrollTop);
  await p.locator('.db-quote').nth(6).click(); await p.waitForSelector('.book .blk'); await p.evaluate(() => history.back()); await p.waitForFunction((top) => Math.abs((document.querySelector('.db')?.scrollTop ?? -99) - top) < 4, top);
  await find(p, 'fear face'); await many(p, 1); await p.click('.db-quote'); await p.waitForSelector('.book .blk'); await p.evaluate(() => history.back()); await many(p, 1); equal(await p.inputValue('.nc-find'), 'fear face', 'what you looked for'); await p.close();
  for (const at of ['', '/' + PLATO]) { const q = await t.page('#human-memory/marks' + at, { ready: '.db-note' }); await q.click('.db-note:has-text("Ask what tree") .db-from'); await q.waitForFunction((b) => AX.state.page?.flow?.place()?.block === b, plato[2].target); await q.close(); }   // alone in its chapter that day, and it quotes nothing
});
await check('a note you change is found by its new words, and no longer by the old', async () => {
  const p = await t.page('#human-memory/marks', { ready: '.db-note' }), say = (note) => p.evaluate(async ([id, note]) => { const { changeNote } = await import('/ui/js/notes.js'); await changeNote(id, { note, rev: ALEXANDRIA.get(id).rev }); }, [moby[12].id, note]);
  const only = (words) => p.waitForFunction((words) => { const all = [...document.querySelectorAll('.db-note')]; return all.length === 1 && all[0].textContent.includes(words); }, words);
  await find(p, 'asleep'); await only('steers asleep'); await say('He dreams at the helm'); await find(p, 'helm'); await only('dreams at the helm'); await find(p, 'asleep'); await many(p, 0); await say('He steers asleep'); await find(p, 'steers'); await only('steers asleep'); await p.close();
});
await check('elsewhere in Notes, Find has your marks too, and leads to all of them when there are many', async () => {
  const p = await t.page('#human-memory', { ready: '.nc-find' }), M1 = await name(p, MOBY); await find(p, 'steers asleep'); await p.waitForSelector('.nc-mark'); equal(await p.locator('.nc-mark').evaluateAll((all) => all.map((a) => [...a.children].map((x) => x.textContent))), [[M1, 'He steers asleep']], 'your note');
  await p.click('.nc-mark'); await p.waitForFunction((id) => location.hash.startsWith('#reader/' + id), M + 96); await p.evaluate(() => history.back()); await p.waitForSelector('.nc-mark');
  equal(await p.evaluate(async () => { const { pieces } = await import('/ui/js/mind/marks.js'), far = 'so many words '.repeat(20), cut = (t) => { const x = pieces(t, 'river').map((y) => y[0]); return [x[0].startsWith('…'), x.at(-1).endsWith('…')]; }; return [cut('the river'), cut(far + 'the river'), cut('the river ' + far)]; }), [[false, false], [true, false], [false, true]], 'dots where a passage is cut, and nowhere else');
  await find(p, 'what tree'); await p.waitForFunction(() => document.querySelector('.nc-mark')?.textContent.includes('Ask what tree')); await p.click('.nc-mark'); await p.waitForFunction((b) => AX.state.page?.flow?.place()?.block === b, plato[2].target); await p.evaluate(() => history.back()); await p.waitForSelector('.nc-mark');
  await find(p, 'moby dick'); await p.waitForSelector('.nc-all'); equal([await p.locator('.nc-mark').evaluateAll((all) => all.map((a) => a.hash.split('=')[1])), await p.textContent('.nc-all')], [moby.slice(-8).map((a) => a.id).reverse(), 'All 13 marks'], 'the last eight, also of one day'); await p.click('.nc-all'); await many(p, 13); equal(await p.inputValue('.nc-find'), 'moby dick', 'and the words stay'); await p.close();
});
await check('your marks can be taken along as Markdown: of the book you look at, or of all, in the order of each book', async () => {
  const p = await t.page('#human-memory/marks/' + MOBY, { ready: '.db-note' });
  const take = async () => { const [got] = await Promise.all([p.waitForEvent('download'), p.click('.db-take')]); return { name: got.suggestedFilename(), text: fs.readFileSync(await got.path(), 'utf8') }; };
  const title = await p.evaluate((id) => ALEXANDRIA.get(id).title, MOBY), one = await take();
  ok(one.name.endsWith(' marks.md'), one.name); ok(one.text.startsWith('# ' + title + '\n'), 'the book is the heading'); ok(one.text.includes(await p.evaluate((id) => ALEXANDRIA.get(id).author, MOBY)), 'and its author');
  const order = [...moby].sort((x, y) => Number(x.textId.split('-').at(-1)) - Number(y.textId.split('-').at(-1)) || x.quote.localeCompare(y.quote)), at = order.map((a) => one.text.indexOf('> ' + a.quote.split('\n').join('\n> ')));
  ok(at.every((n) => n >= 0), 'every quotation'); for (const a of moby.filter((a) => a.note)) ok(one.text.includes('\n' + a.note + '\n'), 'your note'); ok(/2026/.test(one.text) && !one.text.includes('Snow would do'), 'dates, and this book only');
  const chapters = moby.map((a) => [Number(a.textId.split('-').at(-1)), one.text.indexOf('> ' + a.quote.split('\n').join('\n> '))]).sort((x, y) => x[1] - y[1]).map((x) => x[0]); equal(chapters, [...chapters].sort((x, y) => x - y), 'in the order of the book, not of the days');
  await p.click('.nc-day:text-is("Marks")'); await many(p, ALL); const all = await take();
  equal(all.name, 'Marks.md'); ok(all.text.startsWith('# Marks\n') && all.text.includes('## ' + title) && all.text.includes('Snow would do as well as a river') && all.text.includes('Ask what tree it was'), 'both books, and a note that quotes nothing');
  // Find with no matches hides Save as Markdown; Find with matches saves only what is found.
  await find(p, 'nowhere at all'); await many(p, 0);
  equal(await p.locator('.db-take').isVisible(), false, 'Save as Markdown hidden when Find matches nothing');
  await find(p, 'albatross'); await many(p, 1);
  equal(await p.locator('.db-take').isVisible(), true, 'Save as Markdown visible when Find matches');
  const found = await take();
  ok(found.text.includes('Snow, and the albatross') && !found.text.includes('He steers asleep') && !found.text.includes('Ask what tree it was'), 'saves only found marks');
  await p.keyboard.press('Escape'); await many(p, ALL);
  // Pressing Save as Markdown twice quickly produces only one file.
  let downloads = 0;
  const onDl = () => { downloads++; };
  p.on('download', onDl);
  await p.evaluate(() => { const b = document.querySelector('.db-take'); b.click(); b.click(); });
  await p.waitForFunction(() => !document.querySelector('.db-take')?.disabled);
  await p.waitForTimeout(250);
  equal(downloads, 1, 'rapid double-press saves only one file');
  await p.evaluate(async () => {
    const { saveMarks } = await import('/ui/js/mind/marks-file.js');
    await Promise.all([saveMarks(), saveMarks()]);
  });
  await p.waitForTimeout(250);
  p.off('download', onDl);
  equal(downloads, 2, 'concurrent saveMarks calls save only one file');
  // A book title of only dots produces no leading space in the filename.
  const dotName = await p.evaluate(async (id) => {
    const w = ALEXANDRIA.get(id), wasShort = w.short, wasTitle = w.title;
    w.short = '...'; w.title = '...';
    try {
      const { marksFile } = await import('/ui/js/mind/marks-file.js');
      return (await marksFile(id))?.name;
    } finally { w.short = wasShort; w.title = wasTitle; }
  }, MOBY);
  equal(dotName, 'Marks.md', 'dots-only title has no leading space');
  await p.close();
});
await check('one letter says nothing in the book’s Find, and not that the book has none', async () => {
  const p = await t.page('#reader/t-phaedrus-1'); await p.keyboard.press('f'); await p.waitForSelector('.pp-find'); await p.fill('.pp-find', 'zq'); await p.waitForFunction(() => document.querySelector('.pp-count').textContent === 'Not in this book');
  await p.fill('.pp-find', 'z'); await p.waitForFunction(() => document.querySelector('.pp-count').textContent === ''); await p.evaluate(() => new Promise((r) => setTimeout(r, 300))); equal([await p.textContent('.pp-count'), await p.locator('.pp-list .pp-row').count()], ['', 0], 'no chapter has a z in its name'); await p.close();
});
await check('in the book, Find has your notes, the list of them opens at where you are, and one press leads to their page', async () => {
  const p = await t.page('#reader/' + M + 42); await p.keyboard.press('f'); await p.waitForSelector('.pp-find'); await p.keyboard.type('w'); await p.waitForFunction(() => document.querySelector('.pp-find').value === 'w'); await p.evaluate(() => new Promise((r) => setTimeout(r, 300))); equal(await p.locator('.pp-note').count(), 0, 'one letter is not looked for yet'); await p.keyboard.type('ithout a face'); await p.waitForFunction(() => /^\d/.test(document.querySelector('.pp-count').textContent) && document.querySelector('.pp-note b')); equal([await p.locator('.pp-note').allTextContents(), await p.textContent('.pp-note b'), await p.textContent('.pp-count')], [['Fear without a face'], 'without a face', '1'], 'your words');
  await p.keyboard.press('Enter'); await p.waitForFunction((b) => document.querySelector('.page-panel').hidden && AX.state.page.flow.place().block === b, moby[10].target);
  await p.keyboard.press('c'); await p.getByRole('tab', { name: 'Notes' }).click(); equal(await p.locator('.pp-row[aria-selected=true]').evaluate((r) => [r.textContent.includes('Fear without a face'), r.getBoundingClientRect().top > r.closest('.pp-list').getBoundingClientRect().top]), [true, true], 'where you are');
  equal(await p.locator('.pp-row').evaluateAll((all) => all.filter((r) => /Snow, and|Fear without/.test(r.textContent)).map((r) => /Snow/.test(r.textContent))), [true, false], 'in the order of the book, whenever you wrote them');
  equal(await p.locator('.pp-row').count(), 3, 'only written notes');
  await p.getByRole('tab', { name: 'Marks' }).click();
  equal(await p.locator('.pp-mark').evaluateAll(rows => rows.map(r => r._place.textId)), moby.slice(0, 10).map(x => x.textId), 'only marks, in book order');
  equal(await p.locator('.pp-head').count(), 10, 'one heading for each chapter');
  await p.click('.pp-foot >> text=As a page'); await many(p, 13); equal(await p.evaluate(() => location.hash.split('?')[0]), '#human-memory/marks/' + MOBY, 'the page'); await p.close();
});
await check('Search finds a mark by a word of your note and one of the book beside it', async () => {
  const p = await t.page('#library', { ready: '.shelf [role=option]' }), word = /[a-z]{6,}/.exec(moby[10].quote)[0]; await p.keyboard.press('/'); await p.keyboard.type(`fear ${word}`); await p.waitForFunction(() => /Fear without a face/.test(document.querySelector('#hits')?.textContent || '')); await p.close();
});
await t.finish();
