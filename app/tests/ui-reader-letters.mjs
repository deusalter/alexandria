import fs from 'node:fs';
import path from 'node:path';
import { at, equal, ok, openReader } from './helpers/reader.mjs';

const t = await openReader(), { check } = t.runner;
const themes = ['mordant', 'legenda', 'zwischenraum', 'proof', 'engine', 'selvedge', 'tacet', 'habitus', 'glossa', 'fairsheet', 'lucubration'];
const starts = ['Call me Ishmael.', '“Call me Ishmael.”', '1841 was the year.', 'I took to the sea.', '“I took to the sea.”'];
const dir = path.join(t.dir, 'books', 'w-moby-dick', 'text');
for (const file of fs.readdirSync(dir).filter(f => f.endsWith('.json'))) {
  const where = path.join(dir, file), chapter = JSON.parse(fs.readFileSync(where, 'utf8'));
  const first = Number(chapter.id.match(/^t-moby-dick-([2-5])$/)?.[1] || 0) - 1;
  if (first <= 0) continue;
  chapter.blocks = [{ id: chapter.id + ':1', kind: 'p', text: starts[first] + ' The tide had taken the boats down to the harbour.'.repeat(50) }];
  fs.writeFileSync(where, JSON.stringify(chapter));
}
await t.restart();

async function sample(theme, n) {
  const id = 't-moby-dick-' + n, p = await t.page('#reader/' + id, { query: '?theme=' + theme, scroll: true });
  const block = p.locator('.book[data-text="' + id + '"] p.first').first();
  const key = await block.getAttribute('data-block');
  if (n === 1) ok(await block.evaluate(el => el.classList.contains('drop')), 'expected an initial');
  // Scroll the title away so the browser measures the caret on the first line.
  await block.evaluate(el => {
    const run = el.closest('.page-run');
    run.scrollTop += el.getBoundingClientRect().top - run.getBoundingClientRect().top;
  });
  const was = await at(p);
  equal(was.block, key, 'the opening paragraph at the top');
  await p.keyboard.press('Alt+y');
  equal(await p.locator('.type-line [data-k=face]').count(), 0, 'Type opens the list directly');
  await p.waitForSelector('.faces-rule svg');
  const opening = starts[n - 1];
  const samples = await p.locator('.face-option b').allTextContents();
  ok(samples.length >= 9 && samples.every(s => s.startsWith(opening)), 'opening in ' + theme + ' was ' + samples[0]?.slice(0, 30));
  await p.keyboard.press('Escape');
  equal((await at(p)).at, was.at, 'reading offset');
  // Also cover saved positions after the initial and any collapsed space.
  const offset = [1, 2, 1, 2, 3][n - 1];
  await p.evaluate(({ id, key, offset }) => AX.state.page.flow.go(id, { block: key, at: offset }), { id, key, offset });
  await p.keyboard.press('Alt+y'); await p.waitForSelector('.faces-rule svg');
  ok((await p.locator('.face-option b').first().textContent()).startsWith(opening), 'saved opening at ' + offset);
  await p.keyboard.press('Escape');
  equal((await at(p)).at, offset, 'saved offset');
}
await t.together([...themes.map(theme => () => check(theme + ' begins the sample at the initial', () => sample(theme, 1))),
  ...[2, 3, 4, 5].map(n => () => check('opening ' + starts[n - 1], () => sample('mordant', n)))], 2);
await check('one panel, with the measure above the faces and the reading choices below', async () => {
  const p = await t.page('#reader/t-moby-dick-1', { w: 960, h: 640 });
  const type = p.locator('.read-foot button:text-is("Type")');
  await type.click();
  await p.waitForSelector('.faces-rule svg');
  const panel = p.locator('.type-sheet');
  ok(await panel.evaluate(el => {
    const rect = name => el.querySelector(name).getBoundingClientRect();
    return rect('.type-dials').bottom <= rect('.faces').top && rect('.faces').bottom <= rect('.type-choices').top &&
      rect('.type-choices').bottom <= innerHeight && el.scrollWidth <= el.clientWidth + 1 && rect('.faces-rows').height > 90;
  }), 'type panel fit');
  const size = () => panel.locator('.face-option b').first().evaluate(b => parseFloat(getComputedStyle(b).fontSize));
  const before = await size();
  await p.keyboard.press('ArrowUp');
  ok(await size() > before, 'sample did not grow');
  await panel.getByRole('button', { name: 'Literata', exact: true }).click();
  await panel.getByRole('radio', { name: 'Ragged' }).click();
  await p.waitForSelector('.book.ragged');
  await p.keyboard.press('Escape');
  ok(await panel.isHidden() && await type.evaluate(b => b === document.activeElement), 'Type closes and returns focus');
});

async function opened() {
  const p = await t.page('#reader/t-moby-dick-42', { scroll: true });
  await p.keyboard.press('Alt+y');
  await p.waitForSelector('.faces-rule svg');
  return p;
}
await check('the Reader shortcuts still work among the samples', async () => {
  const p = await opened();
  for (const key of ['Alt+c', 'Alt+f', 'Alt+y']) {
    await p.locator('.face-option').first().focus();
    await p.keyboard.press(key);
    ok(await p.locator('.type-sheet').isHidden(), key + ' leaves Type');
    if (key !== 'Alt+y') {
      ok(await p.getByRole('combobox', { name: 'Find in this book' }).isVisible(), key + ' opens the drawer');
      await p.keyboard.press('Escape'); await p.keyboard.press('Alt+y');
    }
  }
});
await check('tabbing past a face without choosing restores the saved face and alignment', async () => {
  const p = await opened(), font = () => p.locator('.page-run').evaluate(el => el.style.getPropertyValue('--reader-face'));
  await p.getByRole('radio', { name: 'Even' }).click();
  const saved = await font();
  await p.getByRole('button', { name: 'OpenDyslexic', exact: true }).focus();
  ok((await font()).includes('OpenDyslexic'), 'preview');
  ok(await p.locator('.book.ragged').count(), 'preview alignment');
  for (let n = await p.locator('.face-option').count(); n && await p.locator('.face-option:focus').count(); n--) await p.keyboard.press('Tab');
  equal(await font(), saved, 'no preview after leaving the rows');
  ok(!await p.locator('.book.ragged').count(), 'even again');
});
await check('closing Type keeps the words you scrolled to with the panel open', async () => {
  const p = await opened();
  await p.locator('.page-run').evaluate(el => { el.scrollTop += 1900; });
  await p.waitForFunction(() => AX.state.page.flow.place()?.block);
  const there = await at(p);
  await p.keyboard.press('Escape');
  const after = await at(p);
  equal([after.block, after.at], [there.block, there.at], 'the new place');
});
await t.finish();
