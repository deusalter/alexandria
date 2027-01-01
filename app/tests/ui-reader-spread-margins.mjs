#!/usr/bin/env node
// On a facing-page spread, notes, agent answers, and bookmarks stand on the side of the page they belong to, without
// signs; writing a new note starts on that side without jumping; closing a mouse-begun note with Esc leaves no focus
// mark until you move by key, while keyboard focus shows a short mark at the beginning of the paragraph.
import fs from 'node:fs';
import path from 'node:path';
import { equal, keepsNothing, ok, openReader, select } from './helpers/reader.mjs';
import { createSampleEpub, importEpubApi, waitInPage } from './ui-harness.mjs';
import { proposeNote, updateProposedNoteStatus } from '../server/memory/index.mjs';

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
  await p.waitForFunction((id) => document.activeElement?.closest?.('[data-block]')?.dataset.block === id, spots.left.id);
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
  await p.waitForFunction((id) => !document.querySelector(`[data-block="${id}"] [data-quiet-focus], [data-block="${id}"][data-quiet-focus]`), spots.left.id);

  // 2. Begin a new note on the RIGHT page with the KEYBOARD (N): starts in .margin.right; Esc lands on the marked sentence with visible focus, and moving to a paragraph shows the short start mark.
  const target = spots.split || spots.right;
  await select(p, spots.right.id, 'timber pilings');
  await p.keyboard.press('n');
  await p.waitForFunction(() => document.activeElement?.classList.contains('nt'));
  ok(await p.evaluate(() => !!document.activeElement.closest('.margin.right')), 'keyboard note on right page starts in right margin');
  await p.keyboard.type('Right margin note.');
  await p.keyboard.press('Escape');
  await p.waitForFunction((id) => document.activeElement?.closest?.('[data-block]')?.dataset.block === id, spots.right.id);
  const afterKeyEsc = await p.evaluate(() => {
    const el = document.activeElement, s = getComputedStyle(el);
    return {
      isMark: el.matches('mark[data-a]'),
      quiet: el.hasAttribute('data-quiet-focus'),
      outline: s.outlineStyle,
      tetherRight: document.querySelectorAll('.tethers .tether.you.on-right').length,
      signs: document.querySelectorAll('.margin [data-no], mark[data-no]').length,
    };
  });
  equal([afterKeyEsc.isMark, afterKeyEsc.quiet, afterKeyEsc.outline, afterKeyEsc.tetherRight, afterKeyEsc.signs],
    [true, false, 'solid', 1, 0], 'keyboard Esc lands visibly on the marked sentence, right tether, no signs');
  // An empty keyboard note returns focus to the paragraph itself, which shows the short start mark (not a full box-shadow).
  await select(p, target.id, 'outer mole');
  await p.keyboard.press('n');
  await p.waitForFunction(() => document.activeElement?.classList.contains('nt'));
  await p.keyboard.press('Escape');
  await p.waitForFunction((id) => document.activeElement?.dataset.block === id, target.id);
  const afterKeyMove = await p.evaluate(() => {
    const el = document.activeElement, s = getComputedStyle(el);
    return { bg: s.backgroundImage, size: s.backgroundSize, shadow: s.boxShadow, outline: s.outlineStyle };
  });
  equal([afterKeyMove.shadow, afterKeyMove.outline], ['none', 'none'], 'paragraph keyboard focus uses short mark, not full box-shadow or outline');
  ok(/linear-gradient/.test(afterKeyMove.bg), 'short mark drawn with linear-gradient: ' + afterKeyMove.bg);
  const [markW] = afterKeyMove.size.split(' ').map((v) => parseFloat(v));
  ok(markW > 10 && markW < 60, 'short mark width, not full paragraph rule: ' + afterKeyMove.size);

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
  await p2.evaluate(() => document.fonts.ready);
  await p2.keyboard.press('ArrowRight');
  await waitInPage(p2, () => document.querySelectorAll('.margin.right .gloss:not([hidden])').length === 1 && document.querySelectorAll('.margin .note:not([hidden])').length === 2, null, 'right-page agent gloss in right margin, and both notes');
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

await t.runner.check('narrow full-book pages keep saved Ask, taken agent notes, and multi-agent marks as quiet edge signs that open in a leaf', async () => {
  // Seed saved Ask answers on left & right pages, a two-agent discussion, and a taken proposed agent note.
  const summonsDir = path.join(t.dir, 'summons');
  fs.mkdirSync(summonsDir, { recursive: true });
  const pProbe = await t.page('#reader/' + textId, { w: 1280, h: 800, query: '?theme=mordant&light=day&nohint', init: keepsNothing });
  if (!await pProbe.evaluate(() => AX.state.page.flow.type.turned)) await pProbe.keyboard.press('Alt+p');
  await pProbe.waitForSelector('.book.turned.full-book.narrow .blk');
  await pProbe.keyboard.press('ArrowRight');
  await waitInPage(pProbe, () => AX.state.page.flow.place().sheet > 1 && !document.querySelector('.leaf-stage.active'), null, 'narrow second spread');
  await pProbe.evaluate(() => new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r))));
  const narrowSpots = await pProbe.evaluate(() => {
    const P = AX.state.page, c = P.col.getBoundingClientRect(), mid = c.left + P.flow.geo.measure + P.flow.geo.fold / 2;
    const all = [...P.col.querySelectorAll('.blk')].map((b) => {
      const raw = [...b.getClientRects()].filter((r) => r.width);
      if (!raw.length || raw.some((r) => r.left < c.left - 4 || r.left >= c.right + 4)) return null;
      const sides = new Set(raw.map((r) => (r.left < mid ? 'left' : 'right')));
      return { id: b.dataset.block, left: sides.has('left'), right: sides.has('right') };
    }).filter(Boolean);
    const lefts = all.filter((x) => x.left && !x.right);
    const rights = all.filter((x) => !x.left && x.right);
    return { left1: lefts[0]?.id, left2: lefts[1]?.id || lefts[0]?.id, right1: rights[0]?.id, right2: rights[1]?.id || rights[0]?.id };
  });
  ok(narrowSpots.left1 && narrowSpots.right1, 'found narrow left and right blocks: ' + JSON.stringify(narrowSpots));
  await pProbe.close();

  fs.writeFileSync(path.join(summonsDir, 's-narrow-left.json'), JSON.stringify({
    id: 's-narrow-left', agent: 'claude', date: '2026-12-28T10:00:00.000Z', prompt: 'Left narrow question?',
    anchor: { textId, block: narrowSpots.left1, quote: 'harbour bell' },
    response: ['Left-page saved Ask answer that should collapse to an edge sign.'],
    turns: [
      { id: 't1', by: 'you', text: 'Left narrow question?', date: '2026-12-28T10:00:00.000Z', status: 'done' },
      { id: 't2', by: 'claude', text: 'Left-page saved Ask answer that should collapse to an edge sign.', date: '2026-12-28T10:00:00.000Z', status: 'done' },
    ],
  }));
  fs.writeFileSync(path.join(summonsDir, 's-narrow-right.json'), JSON.stringify({
    id: 's-narrow-right', agent: 'codex', date: '2026-12-28T10:01:00.000Z', prompt: 'Right narrow question?',
    anchor: { textId, block: narrowSpots.right1, quote: 'timber pilings' },
    response: ['Right-page saved Ask answer that should collapse to an edge sign.'],
    turns: [
      { id: 't1', by: 'you', text: 'Right narrow question?', date: '2026-12-28T10:01:00.000Z', status: 'done' },
      { id: 't2', by: 'codex', text: 'Right-page saved Ask answer that should collapse to an edge sign.', date: '2026-12-28T10:01:00.000Z', status: 'done' },
    ],
  }));
  fs.writeFileSync(path.join(summonsDir, 's-narrow-two.json'), JSON.stringify({
    id: 's-narrow-two', agent: 'claude', two: ['claude', 'codex'], date: '2026-12-28T10:02:00.000Z',
    prompt: 'Two-agent narrow question?',
    anchor: { textId, block: narrowSpots.left2, quote: 'ferryman checks' },
    parting: { by: 'claude', against: 'codex', text: 'They read the watch differently.' },
    response: ['They read the watch differently.'],
  }));
  const taken = await proposeNote(t.dir, 'claude', {
    target: narrowSpots.right2, textId, workId: work.id, quote: 'lantern is lit',
    note: 'An agent note taken into the margin should also stay as a quiet sign on narrow pages.',
  });
  await updateProposedNoteStatus(t.dir, taken.id, 'accepted');
  await t.restart();

  const checkEdgeSigns = async (p, label) => {
    const info = await p.evaluate(() => {
      const col = document.querySelector('.book .column').getBoundingClientRect();
      const mL = document.querySelector('.book .margin.left').getBoundingClientRect();
      const mR = document.querySelector('.book .margin.right').getBoundingClientRect();
      const signs = [...document.querySelectorAll('.book .margin > :is(.gloss, .cf):not([hidden])')].map((el) => {
        const r = el.getBoundingClientRect();
        return {
          side: el.parentElement.classList.contains('right') ? 'right' : 'left',
          cls: el.className,
          taken: el.dataset.taken || '',
          two: el.dataset.two || '',
          w: Math.round(r.width),
          h: Math.round(r.height),
          left: Math.round(r.left),
          right: Math.round(r.right),
          overlapsCol: r.left < col.right - 1 && r.right > col.left + 1,
        };
      });
      return { mLW: Math.round(mL.width), mRW: Math.round(mR.width), colL: Math.round(col.left), colR: Math.round(col.right), signs };
    });
    equal([info.mLW, info.mRW], [0, 0], `${label}: closed narrow margins must have width 0 (${JSON.stringify(info)})`);
    ok(info.signs.length >= 1, `${label}: expected visible edge signs (${JSON.stringify(info)})`);
    for (const s of info.signs) {
      ok(s.w <= 30 && s.h <= 30, `${label}: sign must be compact (${JSON.stringify(s)})`);
      ok(!s.overlapsCol, `${label}: sign must never overlap text column (${JSON.stringify(s)}, col=${info.colL}..${info.colR})`);
    }
    return info;
  };

  // 1. Facing narrow spread at 1280x800 (Mordant day): left & right Ask, two-agent, and taken note all sit cleanly in the outer edges.
  const pN = await t.page('#reader/' + textId, { w: 1280, h: 800, query: '?theme=mordant&light=day&nohint', init: keepsNothing });
  await pN.route('**/api/agents', (r) => r.fulfill({ json: [{ id: 'claude', installed: true }, { id: 'codex', installed: true }] }));
  if (!await pN.evaluate(() => AX.state.page.flow.type.turned)) await pN.keyboard.press('Alt+p');
  await pN.waitForSelector('.book.turned.full-book.narrow .blk');
  await pN.keyboard.press('ArrowRight');
  await waitInPage(pN, () => document.querySelectorAll('.book .margin > .gloss:not([hidden])').length >= 4, null, 'all narrow signs visible');
  const facing = await checkEdgeSigns(pN, '1280x800 facing');
  ok(facing.signs.some((s) => s.side === 'left') && facing.signs.some((s) => s.side === 'right'), 'signs on both left and right edges');

  // Open left-page Ask sign -> opens leaf beside its words, marks sign open, closes with ×.
  const leftAskBtn = pN.locator('.margin.left > .gloss:not(.ex-sign, [data-taken], [data-two]) > .gloss-toggle').first();
  await leftAskBtn.click();
  await pN.waitForSelector('.at-leaf.dl-leaf .dlg');
  equal(await pN.evaluate(() => ({
    openSign: document.querySelectorAll('.margin.left > .gloss.is-sign-open').length,
    expanded: document.querySelector('.margin.left > .gloss.is-sign-open > .gloss-toggle')?.getAttribute('aria-expanded'),
    mLW: Math.round(document.querySelector('.margin.left').getBoundingClientRect().width),
  })), { openSign: 1, expanded: 'true', mLW: 0 }, 'left Ask sign stays marked open and margin stays 0px wide');
  await pN.locator('.at-leaf.dl-leaf .lf-close').click();
  await waitInPage(pN, () => !document.querySelector('.at-leaf.dl-leaf:not([hidden])') && !document.querySelector('.is-sign-open'), null, 'closed left Ask with ×');

  // Open right-page Ask sign -> marks sign open, closes with Esc.
  const rightAskBtn = pN.locator('.margin.right > .gloss:not(.ex-sign, [data-taken], [data-two]) > .gloss-toggle').first();
  await rightAskBtn.click();
  await pN.waitForSelector('.at-leaf.dl-leaf .dlg');
  equal(await pN.locator('.margin.right > .gloss.is-sign-open').count(), 1, 'right Ask sign marked open');
  await pN.keyboard.press('Escape');
  await waitInPage(pN, () => !document.querySelector('.at-leaf.dl-leaf:not([hidden])') && !document.querySelector('.is-sign-open'), null, 'closed right Ask with Esc');

  // Reopen right-page Ask sign -> close by pressing beside it.
  await rightAskBtn.click();
  await pN.waitForSelector('.at-leaf.dl-leaf .dlg');
  const leafBox = await pN.locator('.at-leaf.dl-leaf').boundingBox();
  const besideX = leafBox && leafBox.x < 640 ? Math.min(1240, Math.round(leafBox.x + leafBox.width + 60)) : 200;
  await pN.mouse.click(besideX, 120);
  await waitInPage(pN, () => !document.querySelector('.at-leaf.dl-leaf:not([hidden])') && !document.querySelector('.is-sign-open'), null, 'closed right Ask with press beside');

  // Open taken agent note sign -> opens margin-card-leaf, marks sign open, closes with Esc; two-agent sign closes with ×.
  await pN.locator('.margin.right > .gloss[data-taken] > .edge-sign-btn').click();
  await pN.waitForSelector('.at-leaf.margin-card-leaf');
  equal(await pN.locator('.margin.right > .gloss[data-taken].is-sign-open').count(), 1, 'taken note sign marked open');
  await pN.keyboard.press('Escape');
  await waitInPage(pN, () => !document.querySelector('.at-leaf.margin-card-leaf:not([hidden])') && !document.querySelector('.is-sign-open'), null, 'closed taken note leaf with Esc');

  await pN.locator('.margin.left > .gloss[data-two] > .edge-sign-btn').click();
  await pN.waitForSelector('.at-leaf.margin-card-leaf');
  equal(await pN.locator('.margin.left > .gloss[data-two].is-sign-open').count(), 1, 'two-agent sign marked open');
  await pN.locator('.at-leaf.margin-card-leaf .lf-close').click();
  await waitInPage(pN, () => !document.querySelector('.at-leaf.margin-card-leaf:not([hidden])') && !document.querySelector('.is-sign-open'), null, 'closed two-agent leaf with ×');

  // 2. Narrow single-page at 760x720: edge sign stays clear of prose, opens beside its words, closes cleanly.
  await pN.setViewportSize({ width: 760, height: 720 });
  await waitInPage(pN, () => !document.querySelector('.book.spread') && document.querySelector('.book.turned.full-book.narrow'), null, 'single-page 760x720');
  for (let i = 0; i < 6 && !(await pN.locator('.margin > .gloss:not(.ex-sign, [data-taken], [data-two]):not([hidden])').count()); i++) {
    await pN.keyboard.press('ArrowRight');
    await pN.waitForTimeout(200);
  }
  await checkEdgeSigns(pN, '760x720 single');
  await pN.locator('.margin > .gloss:not(.ex-sign, [data-taken], [data-two]):not([hidden]) > .gloss-toggle').first().click();
  await pN.waitForSelector('.at-leaf.dl-leaf .dlg');
  equal(await pN.locator('.margin > .gloss.is-sign-open').count(), 1, 'single-page Ask sign marked open');
  await pN.keyboard.press('Escape');
  await waitInPage(pN, () => !document.querySelector('.at-leaf.dl-leaf:not([hidden])') && !document.querySelector('.is-sign-open'), null, 'closed single-page Ask with Esc');
  await pN.close();
});

await t.finish();
