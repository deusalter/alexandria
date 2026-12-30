import { at, openReader, equal, ok, select } from './helpers/reader.mjs';
import { createSampleEpub, importEpubApi, waitInPage } from './ui-harness.mjs';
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
    ok(box.x >= r.x + r.width || box.x + box.width <= r.x || box.y >= r.y + r.height || box.y + box.height <= r.y, JSON.stringify({ box, r }));
    // On a two-page narrow spread, single-page notes/footnotes open on the facing page rather than over the page being read.
    const mid = 640;
    const onLeft = r.x + r.width / 2 < mid;
    ok(onLeft ? box.x >= mid - 2 : box.x + box.width <= mid + 2, 'facing page at step ' + stage + ': ' + JSON.stringify({ box, r }));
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
  await refs.first().click(); await leaf.waitFor();
  const refBox = await refs.first().boundingBox();
  await p.mouse.click(refBox.x < 640 ? 100 : 1180, 120);
  await leaf.waitFor({ state: 'hidden' });
  await p.keyboard.press('Control+k'); await p.locator('#finder input').fill('bell still there');
  await p.waitForFunction(() => document.querySelector('.fi-list[aria-busy=false]')?.innerText.includes('Is the bell still there?'));
  await p.keyboard.press('Enter'); await clear(mark);
  equal(await leaf.locator('.nt').innerText(), 'Is the bell still there?');
  await p.setViewportSize({ width: 1920, height: 1080 });
  await leaf.waitFor({ state: 'hidden' }); await p.waitForSelector('.margin.left .note .nt');
  equal(await p.innerText('.margin.left .note .nt'), 'Is the bell still there?');
  equal(await p.locator('.margin .note[data-no], .column mark[data-no]').count(), 0, 'beside its own page it needs no sign');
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
  // On wide facing pages each note stands in the margin of its own page, without a sign.
  await p.setViewportSize({ width: 1920, height: 1080 });
  await p.waitForFunction(() => document.querySelectorAll('.margin .note:not([hidden])').length > 1);
  const placed = await p.evaluate(() => {
    const P = AX.state.page, mid = P.col.getBoundingClientRect().left + P.flow.geo.measure + P.flow.geo.fold / 2;
    return [...document.querySelectorAll('.margin .note:not([hidden])')].map(n => {
      const m = document.querySelector('.column mark[data-a~="' + n.dataset.a + '"]');
      const want = m.getBoundingClientRect().left < mid ? 'left' : 'right';
      return { side: n.closest('.margin').classList.contains(want), noteNo: n.dataset.no || '', markNo: m.dataset.no || '' };
    });
  });
  for (const x of placed) equal(x, { side: true, noteNo: '', markNo: '' }, 'own margin, no sign ' + JSON.stringify(placed));
});
await t.runner.check('beside an open note the edge of a long chapter does not turn the page, and every note keeps its sign', async () => {
  const long = createSampleEpub({ title: 'The Long Ferry', author: 'Walter Bell', chapters: [{ title: 'The river', body: Array.from({ length: 60 }, (_, i) => `Crossing ${i + 1} began before light. The ferryman counted the ropes twice, and the river carried the count away.`) }] });
  const { work: ferry } = await importEpubApi(t.base, long, 'ferry.epub');
  const p = await t.page('#reader/' + ferry.id, { query: '?theme=proof&light=night&nohint' });
  if (!await p.evaluate(() => AX.state.page.flow.type.turned)) await p.keyboard.press('Alt+p');
  await p.waitForSelector('.book.turned .blk'); await p.evaluate(() => document.fonts.ready);
  const leaf = p.locator('.reference-leaf:not([hidden])'), sheet = async () => (await at(p)).sheet;
  const signs = () => p.evaluate(() => Object.fromEntries([...document.querySelectorAll('.column mark.hl')].map(m => [m.textContent, m.dataset.no || ''])));
  const zero = await sheet(); await p.keyboard.press('ArrowRight'); await waitInPage(p, zero => AX.state.page.flow.place().sheet > zero, zero, 'past the page with the title');
  const blocks = await p.evaluate(() => [...document.querySelectorAll('.column .blk')].filter(b => b._text?.startsWith('Crossing')).map(b => [b.dataset.block, (x => x > 0 && x < innerWidth / 2)(b.getBoundingClientRect().left), (x => x > innerWidth / 2 && x < innerWidth)(b.getBoundingClientRect().left)]));
  const left = blocks.filter(b => b[1]).slice(0, 3), right = blocks.find(b => b[2]);
  equal(left.length, 3, 'three on the left page ' + JSON.stringify(blocks.slice(0, 8))); ok(right, 'a paragraph on the right page');
  // The last stands on one line with the second.
  for (const [n, [block, , , words]] of [...left, right, [left[1][0], 0, 0, 'began before light']].entries()) {
    await select(p, block, words || 'Crossing ' + (blocks.findIndex(b => b[0] === block) + 1));
    await p.locator('.selbar:visible').getByRole('button', { name: 'Note', exact: true }).click();
    await p.waitForFunction(() => document.activeElement?.matches('.nt'));
    await p.keyboard.insertText('Note ' + (n + 1)); await p.keyboard.press('Escape'); await leaf.waitFor({ state: 'hidden' });
    await p.waitForFunction(n => { const all = [...document.querySelectorAll('mark.hl')]; return all.length === n && !all.some(m => m.dataset.a.includes('draft-')); }, n + 1);
  }
  const was = await signs(); equal(new Set(Object.values(was)).size, 5, 'five signs ' + JSON.stringify(was));
  for (const nth of [2, 1]) {
    if (await leaf.isVisible()) { await p.keyboard.press('Escape'); await leaf.waitFor({ state: 'hidden' }); }
    await p.locator('.column mark.hl').nth(nth).click(); await leaf.waitFor();
    await p.evaluate(() => new Promise(r => requestAnimationFrame(() => requestAnimationFrame(r))));
    equal(await signs(), was, 'with number ' + nth + ' open');
  }
  const first = await sheet();
  await p.mouse.click(1280 - 5, 400); await leaf.waitFor({ state: 'hidden' }); await p.waitForTimeout(400);
  equal(await sheet(), first, 'the press only closed the note');
  await p.mouse.click(1280 - 5, 400);
  await waitInPage(p, first => AX.state.page.flow.place().sheet !== first, first, 'the next press turns');
  // On wide facing pages every note moves to the margin of its own page and loses its narrow-leaf sign.
  await p.setViewportSize({ width: 1920, height: 1080 });
  const seen = () => p.evaluate(() => [...document.querySelectorAll('.column mark.hl')].some(m => { const x = m.getBoundingClientRect().left; return x > 0 && x < innerWidth; }));
  for (let i = 0; i < 4 && !await seen(); i++) { const now = await sheet(); await p.keyboard.press('ArrowLeft'); await waitInPage(p, now => AX.state.page.flow.place().sheet !== now, now, 'a page back'); }
  await p.waitForSelector('.margin .note:not([hidden]) .nt');
  await waitInPage(p, () => {
    const P = AX.state.page, c = P.col.getBoundingClientRect(), mid = c.left + P.flow.geo.measure + P.flow.geo.fold / 2;
    return [...document.querySelectorAll('.column mark.hl')].every(m => {
      const r = m.getBoundingClientRect();
      if (r.left >= c.right - 2 || r.right <= c.left + 2) return !m.dataset.no;
      const want = r.left < mid ? 'left' : 'right', n = document.querySelector(`.margin.${want} .note[data-a~="${m.dataset.a}"]`);
      return !!n && !n.hidden && !m.dataset.no && !n.dataset.no;
    });
  }, null, 'each note stands beside its own page without a sign');
});
await t.finish();
