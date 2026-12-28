#!/usr/bin/env node
// On a facing-page spread, notes, agent answers, and bookmarks stand on the side of the page they belong to, without
// signs; writing a new note starts on that side without jumping; closing a mouse-begun note with Esc leaves no focus
// mark until you move by key, while keyboard focus shows a short mark at the beginning of the paragraph.
import fs from 'node:fs';
import path from 'node:path';
import { equal, keepsNothing, ok, openReader, select } from './helpers/reader.mjs';
import { createSampleEpub, importEpubApi, waitInPage } from './ui-harness.mjs';

const t = await openReader([]);
const epub = createSampleEpub({
  title: 'Harbour Notes',
  author: 'Clara Reeve',
  chapters: [{
    title: 'First Watch',
    body: Array.from({ length: 48 }, (_, i) =>
      `Paragraph ${i + 1} tells of the harbour bell at low water, when the timber pilings dry in the salt wind and the ferryman checks the hawser twice before the lantern is lit along the outer mole and the watch changes at the stone stair.`
    ),
  }],
});
const { work } = await importEpubApi(t.base, epub, 'harbour.epub');
const textId = `t-${work.id.slice(2)}-1`;

await t.runner.check('spread notes start on their own page side without jumping, and mouse Esc stays quiet while keyboard Esc shows a short mark', async () => {
  const p = await t.page('#reader/' + work.id, { w: 1920, h: 1080, query: '?theme=proof&light=night&nohint', init: keepsNothing });
  if (!await p.evaluate(() => AX.state.page.flow.type.turned)) await p.keyboard.press('Alt+p');
  await p.waitForSelector('.book.turned.spread .blk');
  await p.evaluate(() => document.fonts.ready);

  // Turn once past the opening title so both pages are full prose and find a left-page and a right-page paragraph.
  await p.keyboard.press('ArrowRight');
  await waitInPage(p, () => AX.state.page.flow.place().sheet > 1 && !document.querySelector('.leaf-stage.active'), null, 'second spread settled');
  await p.evaluate(() => new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r))));
  const spots = await p.evaluate(() => {
    const P = AX.state.page, c = P.col.getBoundingClientRect(), mid = c.left + P.flow.geo.measure + P.flow.geo.fold / 2;
    const all = [...P.col.querySelectorAll('.blk')].map((b) => {
      const raw = [...b.getClientRects()].filter((r) => r.width);
      if (!raw.length || raw.some((r) => r.left < c.left - 4 || r.left >= c.right + 4)) return null;
      const sides = new Set(raw.map((r) => (r.left < mid ? 'left' : 'right')));
      return { id: b.dataset.block, text: b._text, left: sides.has('left'), right: sides.has('right') };
    }).filter(Boolean);
    return {
      left: all.find((x) => x.left && !x.right),
      right: all.find((x) => !x.left && x.right),
      split: all.find((x) => x.left && x.right),
    };
  });
  ok(spots.left && spots.right, 'found left and right paragraphs: ' + JSON.stringify(spots));

  // 1. Begin a new note on the LEFT page with the MOUSE: must begin in .margin.left and stay there without jumping on Esc.
  await select(p, spots.left.id, 'harbour bell');
  await p.locator('.selbar:visible').getByRole('button', { name: 'Note', exact: true }).click();
  await p.waitForFunction(() => document.activeElement?.classList.contains('nt'));
  const beforeEsc = await p.evaluate(() => {
    const n = document.activeElement.closest('.note'), P = AX.state.page;
    return {
      inLeft: !!n.closest('.margin.left'),
      parent: n.parentElement?.className,
      x: Math.round(n.getBoundingClientRect().left),
      y: Math.round(n.getBoundingClientRect().top),
      no: n.dataset.no || '',
      spread: P.flow.geo.spread,
      narrow: P.flow.geo.narrow,
      col: P.col.getBoundingClientRect().left,
      mid: P.col.getBoundingClientRect().left + P.flow.geo.measure + P.flow.geo.fold / 2,
      mark: document.querySelector('mark.hl')?.getBoundingClientRect().left,
      it: P.items.right.map((x) => ({ shown: x._shown, side: x._side, ar: x._ar?.left })),
    };
  });
  equal([beforeEsc.inLeft, beforeEsc.no], [true, ''], 'starts directly in left margin with no sign: ' + JSON.stringify({ spots: { left: spots.left.id, right: spots.right.id }, beforeEsc }));
  await p.keyboard.type('Left margin note.');
  await p.keyboard.press('Escape');
  await p.waitForFunction((id) => document.activeElement?.dataset.block === id, spots.left.id);
  const afterMouseEsc = await p.evaluate(() => {
    const n = document.querySelector('.margin.left .note'), el = document.activeElement, s = getComputedStyle(el);
    return {
      inLeft: !!n,
      x: n ? Math.round(n.getBoundingClientRect().left) : -1,
      y: n ? Math.round(n.getBoundingClientRect().top) : -1,
      no: n?.dataset.no || '',
      quiet: el.hasAttribute('data-quiet-focus'),
      bg: s.backgroundImage,
      shadow: s.boxShadow,
      outline: s.outlineStyle,
      tetherLeft: document.querySelectorAll('.tethers .tether.you.on-left').length,
    };
  });
  equal(afterMouseEsc.inLeft, true, 'stays in left margin');
  ok(Math.abs(afterMouseEsc.x - beforeEsc.x) <= 2 && Math.abs(afterMouseEsc.y - beforeEsc.y) <= 2, `did not jump: ${JSON.stringify([beforeEsc, afterMouseEsc])}`);
  equal([afterMouseEsc.no, afterMouseEsc.quiet, afterMouseEsc.bg, afterMouseEsc.shadow, afterMouseEsc.outline, afterMouseEsc.tetherLeft],
    ['', true, 'none', 'none', 'none', 1], 'quiet focus after mouse-begun note + left tether');

  // Moving by key wakes focus visibility (clears data-quiet-focus).
  await p.keyboard.press('j');
  await p.waitForFunction((id) => !document.querySelector(`[data-block="${id}"]`).hasAttribute('data-quiet-focus'), spots.left.id);

  // 2. Begin a new note on the RIGHT page with the KEYBOARD (N): starts in .margin.right; Esc shows the short start mark (not full-width box-shadow).
  const target = spots.split || spots.right;
  await select(p, spots.right.id, 'timber pilings');
  await p.keyboard.press('n');
  await p.waitForFunction(() => document.activeElement?.classList.contains('nt'));
  ok(await p.evaluate(() => !!document.activeElement.closest('.margin.right')), 'keyboard note on right page starts in right margin');
  await p.keyboard.type('Right margin note.');
  await p.keyboard.press('Escape');
  await p.waitForFunction((id) => document.activeElement?.dataset.block === id, spots.right.id);
  const afterKeyEsc = await p.evaluate(() => {
    const el = document.activeElement, s = getComputedStyle(el);
    return {
      quiet: el.hasAttribute('data-quiet-focus'),
      shadow: s.boxShadow,
      outline: s.outlineStyle,
      bg: s.backgroundImage,
      size: s.backgroundSize,
      tetherRight: document.querySelectorAll('.tethers .tether.you.on-right').length,
      signs: document.querySelectorAll('.margin [data-no], mark[data-no]').length,
    };
  });
  equal([afterKeyEsc.quiet, afterKeyEsc.shadow, afterKeyEsc.outline, afterKeyEsc.tetherRight, afterKeyEsc.signs],
    [false, 'none', 'none', 1, 0], 'keyboard focus shows short mark, right tether, no signs');
  ok(/linear-gradient/.test(afterKeyEsc.bg), 'short mark drawn with linear-gradient: ' + afterKeyEsc.bg);
  const [markW] = afterKeyEsc.size.split(' ').map((v) => parseFloat(v));
  ok(markW > 10 && markW < 60, 'short mark width, not full paragraph rule: ' + afterKeyEsc.size);

  // 3. Bookmark on a spread hangs on the bookmarked page's edge (left page -> left edge).
  await p.keyboard.press('b');
  await p.waitForSelector('.ribbon:not([hidden])');
  ok(await p.evaluate(() => {
    const r = document.querySelector('.ribbon');
    return r.classList.contains('on-left') && r.getBoundingClientRect().left < innerWidth / 2;
  }), 'bookmark for left page hangs on left edge');

  // 4. Scrolled mode keeps yours right and agents left.
  const summonsDir = path.join(t.dir, 'summons');
  fs.mkdirSync(summonsDir, { recursive: true });
  fs.writeFileSync(path.join(summonsDir, 's-right-1.json'), JSON.stringify({
    id: 's-right-1', agent: 'claude', date: '2026-12-28T10:00:00.000Z', prompt: 'Check',
    anchor: { textId, block: spots.right.id, quote: 'outer mole' },
    response: ['Agent on right page.'],
    turns: [
      { id: 't1', by: 'you', text: 'Check', date: '2026-12-28T10:00:00.000Z', status: 'done' },
      { id: 't2', by: 'claude', text: 'Agent on right page.', date: '2026-12-28T10:00:00.000Z', status: 'done' },
    ],
  }));
  await p.close();
  await t.restart();

  const p2 = await t.page('#reader/' + textId, { w: 1920, h: 1080, query: '?theme=proof&light=night&nohint', init: keepsNothing });
  if (!await p2.evaluate(() => AX.state.page.flow.type.turned)) await p2.keyboard.press('Alt+p');
  await p2.waitForSelector('.book.turned.spread .blk');
  await p2.keyboard.press('ArrowRight');
  await waitInPage(p2, () => document.querySelectorAll('.margin.right .gloss:not([hidden])').length === 1, null, 'right-page agent gloss in right margin');
  equal(await p2.evaluate(() => ({
    leftNotes: document.querySelectorAll('.margin.left .note:not([hidden])').length,
    rightNotes: document.querySelectorAll('.margin.right .note:not([hidden])').length,
    rightGloss: document.querySelectorAll('.margin.right .gloss:not([hidden])').length,
    leftGloss: document.querySelectorAll('.margin.left .gloss:not([hidden])').length,
    nos: document.querySelectorAll('.margin [data-no], mark[data-no], .tethers .no, .who-no').length,
  })), { leftNotes: 1, rightNotes: 1, rightGloss: 1, leftGloss: 0, nos: 0 }, 'spread places notes and agent answers on their own page side with no signs');

  // Switch to scrolled mode: all notes return to right margin and agent answers return to left margin.
  await p2.evaluate(() => AX.state.page.flow.setType({ turned: false }));
  await waitInPage(p2, () => document.querySelectorAll('.margin.right .note').length === 2 && document.querySelectorAll('.margin.left .gloss').length === 1, null, 'scrolled keeps yours right and agents left');
  equal(await p2.locator('.margin.left .note').count(), 0, 'no notes in left margin when scrolled');
  equal(await p2.locator('.margin.right .gloss').count(), 0, 'no agent glosses in right margin when scrolled');
  await p2.close();
});

await t.finish();
