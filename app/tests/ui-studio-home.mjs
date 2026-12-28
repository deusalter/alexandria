// The first press on Studio, the title of a book, and Back.
import { openStudio, equal, ok } from './helpers/studio.mjs';
import { seedFolders } from './helpers/studio-folders.mjs';
import { noteLabel, planningIndex } from '../ui/studio/table-notes.js';

const t = await openStudio();
const { check } = t.runner;

await check('the last empty chapter stays small, and the book opens into its working folders', async () => {
  const a = await t.archive({ title: 'White Ground', chapters: [
    { n: 1, title: 'The Crossing', text: 'There was no wind on the river.' },
    { n: 2, title: 'Breakwater', text: '' },
  ] });
  seedFolders(a.dir);
  await a.api('GET', '/api/notes/tree?sync=1');
  await a.api('PUT', '/api/manuscripts/' + t.MS + '/belongs', { folders: ['White Ground'] });
  const p = t.watch(await (await t.context()).newPage());
  await p.setViewportSize({ width: 1920, height: 1080 });
  await p.goto(a.base + '/ui/index.html?theme=proof&light=night&nohint#studio/' + t.MS + '/02');
  await p.waitForSelector('.writing-page .cm-content');
  await p.click('#places >> text=Library');
  await p.waitForSelector('.page.library');
  await p.click('#places >> text=Studio');
  await p.waitForSelector('.tb-folio');
  equal(await p.locator('.tb-open-sheet').getAttribute('data-n'), '1', 'the open page has words');
  equal(await p.locator('.tb-sheet').count(), 1, 'the opening is shown once');
  equal(await p.locator('.tb-empty-act').allTextContents(), ['Write', 'Plan'], 'bare chapter has both actions');
  equal(await p.locator('.tb-folio h3 a').allTextContents(),
    ['Witnesses','Wharves','Dues','Boundaries','Weather','Letters','Logbook','Soundings','Bells','Estuary','Sketches','Old drafts'],
    'working folders first, dated runs stay together and retired material comes last');
  equal(await p.locator('.tb-folio small:first-of-type').first().textContent(), '31', 'the count belongs to the folder');
  equal(await p.locator('.tb-folio').first().locator(':scope > a').allTextContents().then(x => x.slice(0,2)), ['Ines Vale','Hale the younger'], 'file names are readable');
  const log = p.locator('.tb-folio', { hasText:'Logbook' });
  ok((await log.textContent()).includes('winter crossing'), 'date comes after the name');
  equal(await log.locator('a small').first().textContent(), '2024-04-01', 'the date remains visible');
  ok(!(await p.locator('.tb-changes').textContent()).includes('Options'), 'tool settings do not enter the ledger');
  await p.locator('.tb-folio h3 a').first().click();
  await p.waitForFunction(() => location.hash.startsWith('#human-memory/f/'));
  await p.goBack();
  await p.waitForSelector('.tb-open-sheet');
  await p.close();
});

await check('larger planning folders displace small groups even when the first level fills the page', async () => {
  equal(noteLabel('2024-04'), ['2024-04', ''], 'a date alone stays intact');
  equal(noteLabel('south_quay-boat-2'), ['south quay boat-2', ''], 'only separators between letters become spaces');
  const notes = [];
  const add = (folder, n) => {
    for (let i=0; i<n; i++) notes.push({ folder, path: folder + '/' + i + '.md', title: folder + i, opening: 'A line', mtime_ms: notes.length });
  };
  for (const child of ['Crew','Harbours','Signals']) add('Book/Atlas/' + child, 12);
  for (let i=0; i<14; i++) add('Book/Scrap ' + i, 1);
  add('Book/Old sheets', 25);
  const { groups } = planningIndex(notes, ['Book']);
  equal(groups.length, 12, 'twelve groups');
  equal(groups.slice(0,3).map(g => g.path), ['Book/Atlas/Signals','Book/Atlas/Harbours','Book/Atlas/Crew'], 'size then recency');
});

await check('the book title leads home, Back keeps the caret, and only writing today resumes', async () => {
  const a = await t.archive();
  const p = t.watch(await (await t.context()).newPage());
  await p.goto(a.base + '/ui/index.html?nohint#studio');
  await p.click('.tb-write-btn');
  const editor = '.writing-page .cm-content';
  await p.waitForSelector(editor);
  await p.keyboard.press('Control+End');
  await p.keyboard.type(' Late light.');
  await p.keyboard.press('ArrowLeft');
  const head = () => p.evaluate(() => AX.state.page.view.state.selection.main.head);
  const at = await head();
  if (!(await p.locator('.pp-book-home').isVisible())) await p.keyboard.press('Alt+c');
  await p.click('.pp-book-home');
  await p.waitForSelector('.tb-open-sheet');
  await p.goBack();
  await p.waitForSelector(editor);
  equal(await head(), at, 'Back restores the same line and character');
  await p.click('#places >> text=Library');
  await p.waitForSelector('.page.library');
  await p.click('#places >> text=Studio');
  await p.waitForSelector(editor);
  equal(await head(), at, 'writing today resumes');
  await p.click('#places >> text=Library');
  await p.waitForSelector('.page.library');
  await p.evaluate(async id => (await import('/ui/js/store.js')).store.set('writtenDay.' + id, 'yesterday'), t.MS);
  await p.click('#places >> text=Studio');
  await p.waitForSelector('.tb-open-sheet');
  await p.close();
});
await t.finish();
