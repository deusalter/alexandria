import { openReader, equal, ok, select, at } from './helpers/reader.mjs';

const t = await openReader(), { check } = t.runner;
const book = '#reader/t-moby-dick-1', words = 'Call me Ishmael.';
const footer = (p, name) => p.locator('.read-foot').getByRole('button', { name, exact: true });
const first = p => p.locator('.book[data-text="t-moby-dick-1"] p.first').getAttribute('data-block');

await check('five actions sit together, clear of the heading and the initial', async () => {
  const p = await t.page(book);
  await select(p, await first(p), words);
  const bar = p.locator('.selbar');
  await bar.waitFor();
  equal(await bar.locator('button:visible').allTextContents(), ['Mark', 'Note', 'Explain', 'Ask', 'Copy', ''], 'actions');
  const layout = await bar.evaluate(el => {
    const b = el.getBoundingClientRect(), t = document.querySelector('.book .text-title').getBoundingClientRect();
    const r = getSelection().getRangeAt(0).getBoundingClientRect();
    const drop = document.querySelector('p.drop'), top = drop.getBoundingClientRect().top;
    const bottom = top + AX.state.page.flow.geo.line * parseFloat(getComputedStyle(drop, '::first-letter').initialLetter);
    return { centered: Math.abs(b.left + b.width / 2 - r.left - r.width / 2) < 2,
      clear: b.top > t.bottom && (b.bottom <= top || b.top >= Math.max(bottom, r.bottom)) };
  });
  ok(layout.clear && layout.centered, 'selection bar ' + JSON.stringify(layout));
  const more = bar.getByRole('button', { name: 'More', exact: true });
  await more.focus(); await p.keyboard.press('Enter');
  ok(await bar.getByText('Copy cited').isVisible() && await bar.getByText('Evidence').isVisible(), 'more actions');
  await p.keyboard.press('Escape');
  ok(await more.evaluate(el => el === document.activeElement) && await bar.isVisible(), 'back to the selection');
  await bar.getByText('Copy', { exact: true }).click();
  equal(await p.evaluate(() => navigator.clipboard.readText()), words, 'copy after opening More');
});

await check('Marks appears beside Contents, remembers the tab and opens the chosen words', async () => {
  const p = await t.page(book);
  const contents = footer(p, 'Contents'), mark = p.locator('.pp-mark');
  await contents.click();
  equal(await p.getByRole('tab', { name: 'Marks' }).count(), 0, 'no empty Marks tab');
  await p.keyboard.press('Escape');
  const block = await first(p);
  await select(p, block, words);
  await p.locator('.selbar button:text-is("Mark")').click();
  await p.waitForSelector('mark.hl');
  await p.waitForFunction(() => window.ALEXANDRIA.annotationsOn('t-moby-dick-1').some(a => a.quote === 'Call me Ishmael.'));
  await p.evaluate(() => { location.hash = '#reader/t-moby-dick-2'; });
  await p.waitForFunction(() => AX.state.page.flow.active.id === 't-moby-dick-2');
  await contents.click();
  equal(await p.getByRole('tab').allTextContents(), ['Contents', 'Marks'], 'no copy in Notes');
  await p.getByRole('tab', { name: 'Contents' }).focus(); await p.keyboard.press('ArrowRight');
  await p.keyboard.press('Escape'); await contents.click();
  equal(await p.getByRole('tab', { selected: true }).textContent(), 'Marks', 'last used');
  equal(await mark.count(), 1, 'one passage');
  ok(/^page [\d,]+$/.test(await mark.getAttribute('aria-description')), 'the page is a separate description');
  equal(await mark.locator('.pp-q').textContent(), words, 'the chosen words');
  ok((await p.textContent('.pp-head')).includes('Loomings'), 'the chapter above them');
  await mark.click();
  await p.waitForSelector('.page-panel', { state: 'hidden' });
  equal((await at(p)).block, block, 'at the original paragraph');
});
await t.finish();
