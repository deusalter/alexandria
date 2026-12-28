import { openReader, equal, ok } from './helpers/reader.mjs';
import { importEpubApi } from './ui-harness.mjs';
import { bells, write } from './looks/reader-reference.mjs';

const t = await openReader([]);
const { work } = await importEpubApi(t.base, bells(), 'bells.epub');

await t.runner.check('narrow facing pages lend the words to one leaf and return them intact', async () => {
  const p = await t.page('#reader/' + work.id, { query: '?theme=proof&light=night&nohint' });
  const leaf = p.locator('.reference-leaf:not([hidden])'), refs = p.locator('.column .fnref'), mark = p.locator('mark.hl').first();
  let stage = 0;
  const clear = async el => {
    stage++;
    await leaf.waitFor({ timeout: 3000 }).catch(async () => {
      throw Error('leaf ' + stage + ': ' + JSON.stringify(await p.evaluate(() => ({
        url: location.hash, narrow: AX.state.page.flow.geo.narrow, turned: AX.state.page.flow.type.turned,
        focus: document.activeElement.className, refs: [...document.querySelectorAll('.fnref')].map(e => e.dataset.note),
        items: AX.state.page.items.right.map(it => [it.kind, it.id, it.open, it.el.hidden]),
      }))));
    });
    const box = await leaf.boundingBox({ timeout: 2000 }).catch(() => null), r = await el.boundingBox();
    ok(box, 'closed too early at step ' + stage);
    ok(box.y >= r.y + r.height || box.y + box.height <= r.y, JSON.stringify({ box, r }));
    ok(box.x >= 0 && box.x + box.width <= 1281 && box.y >= 0 && box.y + box.height <= 801, JSON.stringify(box));
    ok(await leaf.evaluate(el => /^rgb\(/.test(getComputedStyle(el).backgroundColor)), 'opaque paper');
  };
  await write(p); await clear(mark);
  await p.keyboard.press('Escape'); await leaf.waitFor({ state: 'hidden' });
  await p.waitForFunction(() => document.querySelector('mark.hl')?.dataset.a && !document.querySelector('mark.hl').dataset.a.includes('draft-'));
  equal(await refs.allTextContents(), ['1', '2']);
  ok(await mark.evaluate(el => !!el.dataset.no && !/\d/.test(el.dataset.no)), 'the note has a sign of its own');
  await refs.first().click(); await clear(refs.first());
  ok((await leaf.innerText()).includes('chapel bell'), 'first note');
  await refs.nth(1).click(); await clear(refs.nth(1));
  ok((await leaf.innerText()).includes('17 March'), 'second note');
  await refs.nth(1).click(); await leaf.waitFor({ state: 'hidden' });
  await mark.click(); await clear(mark);
  equal(await leaf.locator('.nt').innerText(), 'Is the bell still there?');
  await leaf.locator('.lf-close').click(); await leaf.waitFor({ state: 'hidden' });
  await refs.first().click(); await leaf.waitFor(); await p.mouse.click(100, 120);
  await leaf.waitFor({ state: 'hidden' });
  await p.keyboard.press('Control+k'); await p.locator('#finder input').fill('bell still there');
  await p.waitForFunction(() => document.querySelector('.fi-list[aria-busy=false]')?.innerText.includes('Is the bell still there?'));
  await p.keyboard.press('Enter'); await clear(mark);
  equal(await leaf.locator('.nt').innerText(), 'Is the bell still there?');
  await p.setViewportSize({ width: 1920, height: 1080 });
  await leaf.waitFor({ state: 'hidden' }); await p.waitForSelector('.margin.right .note .nt');
  equal(await p.innerText('.margin.right .note .nt'), 'Is the bell still there?');
});
await t.runner.check('the note keeps clear of every piece of its passage, and a press at the edge only closes it', async () => {
  const p = await t.page('#reader/' + work.id, { query: '?theme=proof&light=night&nohint' });
  if (!await p.evaluate(() => AX.state.page.flow.type.turned)) await p.keyboard.press('Alt+p');
  await p.waitForSelector('.book.turned .fnref');
  await p.evaluate(() => document.fonts.ready);
  const leaf = p.locator('.reference-leaf:not([hidden])');
  // [first words, last words]: with italics between them, and from one paragraph into the next.
  for (const [from, to, words] of [['line of', 'the river changed', 'With italics'], ['the ferryman', 'one arm', 'Two paragraphs']]) {
    await p.evaluate(async ([a, z]) => {
      const { rangeOf } = await import('/ui/reader/offsets.js');
      const at = w => [...document.querySelectorAll('.column .blk')].find(b => b._text?.includes(w));
      const one = at(a), two = at(z), s = one._text.indexOf(a), e = two._text.indexOf(z) + z.length;
      const first = rangeOf(one, s, s + 1), last = rangeOf(two, e - 1, e), r = document.createRange();
      r.setStart(first.startContainer, first.startOffset); r.setEnd(last.endContainer, last.endOffset);
      const sel = getSelection(); sel.removeAllRanges(); sel.addRange(r);
    }, [from, to]);
    await p.locator('.selbar:visible').getByRole('button', { name: 'Note', exact: true }).click();
    await p.waitForFunction(() => document.activeElement?.matches('.nt'));
    await p.keyboard.insertText(words);
    const clear = async when => {
      await leaf.waitFor({ timeout: 3000 });
      const seen = await p.evaluate(w => {
        const note = [...document.querySelectorAll('.reference-leaf:not([hidden]) .note')].find(n => n.innerText.includes(w)), l = note?.closest('.reference-leaf').getBoundingClientRect();
        const marks = [...document.querySelectorAll('.column mark[data-a~="' + note?.dataset.a + '"]')], rects = marks.flatMap(m => [...m.getClientRects()]);
        return { pieces: marks.length, leaf: l?.toJSON(), under: rects.filter(r => l && r.left < l.right && r.right > l.left && r.top < l.bottom && r.bottom > l.top).map(r => r.toJSON()) };
      }, words);
      ok(seen.pieces > 1, when + ': the passage is marked in several pieces, ' + seen.pieces);
      equal(seen.under, [], when + ': no marked words under the note ' + JSON.stringify(seen.leaf));
    };
    await clear(words + ', while writing');
    await p.keyboard.press('Escape'); await leaf.waitFor({ state: 'hidden' });
    await p.waitForFunction(() => ![...document.querySelectorAll('mark.hl')].some(m => m.dataset.a.includes('draft-')));
    const mark = p.locator('.column mark.hl', { hasText: to.split(' ').at(-1) }).last();
    await mark.click(); await clear(words + ', opened again');
    const left = () => p.evaluate(() => Math.round(document.querySelector('.column .blk').getBoundingClientRect().left)), was = await left();
    await p.mouse.click(1280 - 5, 400); await leaf.waitFor({ state: 'hidden' });
    await p.waitForTimeout(400);
    equal(await left(), was, 'the page stays');
  }
  // On wide facing pages both stand in the margin, each with its own sign at its words.
  await p.setViewportSize({ width: 1920, height: 1080 });
  await p.waitForFunction(() => document.querySelectorAll('.margin.right .note[data-no]').length > 1);
  const signs = await p.evaluate(() => [...document.querySelectorAll('.margin.right .note[data-no]')].map(n => [n.dataset.no, [...document.querySelectorAll('.column mark[data-a~="' + n.dataset.a + '"][data-no]')].map(m => m.dataset.no)]));
  equal(new Set(signs.map(x => x[0])).size, signs.length, 'signs ' + JSON.stringify(signs));
  for (const [sign, at] of signs) equal(at, [sign], 'at its words ' + JSON.stringify(signs));
});
await t.finish();
