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
await t.finish();
