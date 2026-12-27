import fs from 'node:fs';
import path from 'node:path';
import { at, equal, ok, openReader } from './helpers/reader.mjs';

const t = await openReader(), { check } = t.runner;
const themes = ['mordant', 'legenda', 'zwischenraum', 'proof', 'engine', 'selvedge', 'tacet', 'habitus', 'glossa', 'fairsheet', 'lucubration'];
const starts = ['Call me Ishmael.', '“Call me Ishmael.”', '1841 was the year.', 'I took to the sea.'];
const dir = path.join(t.dir, 'books', 'w-moby-dick', 'text');
for (const file of fs.readdirSync(dir).filter(f => f.endsWith('.json'))) {
  const where = path.join(dir, file), chapter = JSON.parse(fs.readFileSync(where, 'utf8'));
  const first = Number(chapter.id.match(/^t-moby-dick-([2-4])$/)?.[1] || 0) - 1;
  if (first <= 0) continue;
  chapter.blocks = [{ id: chapter.id + ':1', kind: 'p', text: starts[first] + ' The tide had taken the boats down to the harbour.'.repeat(10) }];
  fs.writeFileSync(where, JSON.stringify(chapter));
}
await t.restart();

async function sample(theme, n) {
  const id = 't-moby-dick-' + n, p = await t.page('#reader/' + id, { query: '?theme=' + theme });
  const block = p.locator('.book[data-text="' + id + '"] p.first').first();
  const key = await block.getAttribute('data-block');
  if (n === 1) ok(await block.evaluate(el => el.classList.contains('drop')), 'expected an initial');
  // The caret beside a drawn initial reports the position after that letter.
  await p.evaluate(({ id, key }) => AX.state.page.flow.go(id, { block: key, at: 1 }), { id, key });
  const was = await at(p);
  await p.keyboard.press('Alt+y');
  const face = p.locator('.type-line [data-k=face]');
  if (await face.isVisible()) await face.click();
  await p.waitForSelector('.faces-rule svg');
  const opening = starts[n - 1];
  const samples = await p.locator('.face-option b').allTextContents();
  ok(samples.length >= 9 && samples.every(s => s.startsWith(opening)), 'opening in ' + theme + ' was ' + samples[0]?.slice(0, 30));
  await p.keyboard.press('Escape');
  equal((await at(p)).at, was.at, 'reading offset');
}
await t.together([...themes.map(theme => () => check(theme + ' begins the sample at the initial', () => sample(theme, 1))),
  ...[2, 3, 4].map(n => () => check('opening ' + starts[n - 1], () => sample('mordant', n)))], 2);
await t.finish();
