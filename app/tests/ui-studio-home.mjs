// The first press on Studio, the title of a book, Back restoring the caret, and resuming only when you wrote today.
import { openStudio, equal, ok } from './helpers/studio.mjs';
import { nav } from './ui-harness.mjs';

const t = await openStudio();
const { check } = t.runner;

await check('the last empty chapter does not hijack where you stopped, and visiting Studio keeps the drafted chapter open', async () => {
  const a = await t.archive({ title: 'White Ground', chapters: [
    { n: 1, title: 'The Crossing', text: 'There was no wind on the river. The oars rested across the thwarts.' },
    { n: 2, title: 'Breakwater', text: '' },
  ] });
  const p = t.watch(await (await t.context()).newPage());
  await p.setViewportSize({ width: 1920, height: 1080 });
  await p.goto(a.base + '/ui/index.html?theme=proof&light=night&nohint#studio/' + t.MS + '/02');
  await p.waitForSelector('.writing-page .cm-content');
  await nav.place(p, 'Library');
  await p.waitForSelector('.page.library');
  await nav.place(p, 'Studio');
  await p.waitForSelector('.page.studio-front .sf-sheet');
  ok((await p.locator('.sf-page-now .sf-prose').textContent()).includes('There was no wind on the river.'), 'front page opens at the drafted chapter instead of the empty trailing chapter');
  const a11ySelected = await p.locator('.sf-gait-options [aria-selected="true"]').getAttribute('aria-label');
  ok(a11ySelected?.includes('Chapter 1, The Crossing'), `active chapter in gait is Chapter 1, got: ${a11ySelected}`);
  await p.close();
});

await check('the book title leads home, Back keeps the caret, and only writing today resumes', async () => {
  const a = await t.archive();
  const p = t.watch(await (await t.context()).newPage());
  await p.goto(a.base + '/ui/index.html?nohint#studio');
  await p.waitForSelector('.page.studio-front .sf-write');
  await p.click('.sf-write');
  const editor = '.writing-page .cm-content';
  await p.waitForSelector(editor);
  await p.keyboard.press('Control+End');
  await p.keyboard.type(' Late light.');
  await p.keyboard.press('ArrowLeft');
  const head = () => p.evaluate(() => AX.state.page.view.state.selection.main.head);
  const at = await head();
  if (!(await p.locator('.pp-book-home').isVisible())) await p.keyboard.press('Alt+c');
  await p.click('.pp-book-home');
  await p.waitForSelector('.page.studio-front .sf-sheet');
  await p.goBack();
  await p.waitForSelector(editor);
  equal(await head(), at, 'Back restores the same line and character');
  await nav.place(p, 'Library');
  await p.waitForSelector('.page.library');
  await nav.place(p, 'Studio');
  await p.waitForSelector(editor);
  equal(await head(), at, 'writing today resumes');
  await nav.place(p, 'Library');
  await p.waitForSelector('.page.library');
  await p.evaluate(async (id) => (await import('/ui/js/store.js')).store.set('writtenDay.' + id, 'yesterday'), t.MS);
  await nav.place(p, 'Studio');
  await p.waitForSelector('.page.studio-front .sf-sheet');
  await p.close();
});

await t.finish();
