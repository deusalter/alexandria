// A press on "Pages" or any other control in the Reader's foot must never be swallowed:
// 1. Right as the foot wakes from book-away while its opacity fade-in is still near 0 (normal motion).
// 2. When a chapter, page count, or typeface update arrives between pointerdown and pointerup on a foot button.
// 3. When a chapter's network response is still in flight while "Pages" is pressed.
// Blind presses while book-away is still active still only wake the bar.
import { equal, ok, openReader } from './helpers/reader.mjs';

const t = await openReader(['w-moby-dick']);
const { check } = t.runner;
const CH = 't-moby-dick-54';

let turnDir = 1;
async function waitStep(p, fn, label, timeout = 8000) {
  try {
    await p.waitForFunction(fn, null, { timeout });
  } catch (err) {
    const diag = await p.evaluate(() => {
      const f = document.querySelector('.read-foot');
      const r = f?.getBoundingClientRect();
      return {
        bodyClass: document.body.className,
        turned: window.AX?.state?.page?.flow?.type?.turned,
        sheet: window.AX?.state?.page?.flow?.sheetIndex,
        active: document.activeElement?.tagName + '.' + (document.activeElement?.className || ''),
        footOpacity: f ? getComputedStyle(f).opacity : null,
        footRect: r ? { top: Math.round(r.top), bottom: Math.round(r.bottom), h: Math.round(r.height) } : null,
        panelOpen: !!document.querySelector('.page-panel:not([hidden])'),
        typeOpen: !!document.querySelector('.type-line:not([hidden])'),
        saying: !!f?.classList.contains('saying'),
      };
    });
    throw new Error(`${label}: ${err.message} | diag=${JSON.stringify(diag)}`);
  }
}

async function hideBars(p, tag = 'hideBars') {
  await p.evaluate(() => {
    if (document.activeElement && document.activeElement !== document.body) document.activeElement.blur();
  });
  await p.mouse.move(960, 540);
  await p.keyboard.press(turnDir > 0 ? 'ArrowRight' : 'ArrowLeft');
  turnDir = -turnDir;
  await waitStep(p, () => document.body.classList.contains('book-away'), `${tag}: book-away`);
  await waitStep(p, () => parseFloat(getComputedStyle(document.querySelector('.read-foot')).opacity) <= 0.01, `${tag}: opacity<=0.01`);
}

await check('normal motion: pressing Pages, Contents, Find, Bookmark, or Type right as the foot wakes from book-away (while opacity fade-in is still <= 0.01) is never swallowed', async () => {
  const p = await t.page('#reader/' + CH, { w: 1920, h: 1080, query: '?theme=proof&light=night', reduced: false });
  await p.keyboard.press('p');
  await p.waitForSelector('.book.turned.spread');
  await p.waitForTimeout(400);

  // Hold the foot's opacity near 0 during the start of its wake fade-in (leaving fade-out fast)
  // so the wake window (book-away cleared while opacity <= 0.01) is hit deterministically every time.
  await p.addStyleTag({ content: 'body:not(.book-away) .reading-host.turning.full-book > .read-foot { transition: opacity 900ms cubic-bezier(0.95, 0, 1, 1) !important; }' });

  // 1. Blind press while book-away IS still active must only wake the bar, never switch out of Pages.
  await hideBars(p, 'blind');
  const pagesBoxHidden = await p.locator('.read-foot button.foot-pages:text-is("Pages")').boundingBox();
  ok(pagesBoxHidden, 'Pages button has a box');
  await p.mouse.click(pagesBoxHidden.x + pagesBoxHidden.width / 2, pagesBoxHidden.y + pagesBoxHidden.height / 2);
  await waitStep(p, () => !document.body.classList.contains('book-away'), 'blind: wake');
  await p.waitForTimeout(100);
  equal(await p.evaluate(() => AX.state.page.flow.type.turned), true, 'blind press while hidden only wakes the foot, does not toggle Pages');

  // 2. Wake by moving into the foot strip (the exact sequence of ui-left-nav.mjs), then click Pages
  //    the instant book-away clears while opacity is still <= 0.01.
  await hideBars(p, 'pages');
  await p.mouse.move(960, 1060, { steps: 4 });
  await waitStep(p, () => !document.body.classList.contains('book-away'), 'pages: wake');
  const sawLowOpacity = await p.evaluate(() => parseFloat(getComputedStyle(document.querySelector('.read-foot')).opacity));
  ok(sawLowOpacity <= 0.05, `clicked Pages right at start of fade-in (opacity=${sawLowOpacity.toFixed(4)})`);
  await p.locator('.read-foot button.foot-pages:text-is("Pages")').click();
  await p.waitForSelector('.book.scrolled .blk', { timeout: 6000 });
  equal(await p.evaluate(() => AX.state.page.flow.type.turned), false, `Pages worked while waking (opacity was ${sawLowOpacity.toFixed(4)})`);

  // Switch back to Pages and verify the other foot words (Contents, Find, Bookmark, Type) also answer
  // on the first press right after book-away clears during the fade-in transition.
  await p.locator('.read-foot button.foot-pages:text-is("Pages")').click();
  await p.waitForSelector('.book.turned.spread', { timeout: 6000 });
  // Let togglePages's 350ms settleUntil guard expire before testing foot-strip hover wake.
  await p.waitForTimeout(400);

  for (const [label, checkOpen, close] of [
    ['Contents', () => p.waitForSelector('.page-panel:not([hidden])', { timeout: 4000 }), () => p.keyboard.press('Escape')],
    ['Find', () => p.waitForSelector('.page-panel:not([hidden]) .pp-find', { timeout: 4000 }), () => p.keyboard.press('Escape')],
    ['Type', () => p.waitForSelector('.type-line:not([hidden])', { timeout: 4000 }), () => p.keyboard.press('Escape')],
    ['Bookmark', () => p.waitForFunction(() => [...document.querySelectorAll('.read-foot button')].some((b) => b.textContent === 'Bookmarked' && b.getAttribute('aria-pressed') === 'true'), null, { timeout: 4000 }), () => p.locator('.read-foot button:text-is("Bookmarked")').click()],
  ]) {
    await hideBars(p, label);
    // Wake via foot-strip hover so book-away clears and opacity begins transitioning 0 -> 1.
    await p.mouse.move(960, 1060, { steps: 4 });
    await waitStep(p, () => !document.body.classList.contains('book-away'), `${label}: wake`);
    const btn = p.locator(`.read-foot button:text-is("${label}")`);
    await btn.click();
    await checkOpen();
    await close();
    await p.waitForTimeout(80);
  }

  await p.close();
});

await check('foot updates (chapter count, font loading, way-back redraw) between pointerdown and pointerup never swallow a press on Pages or Back', async () => {
  const p = await t.page('#reader/t-moby-dick-2', { w: 1280, h: 800, query: '?theme=proof&light=night', reduced: true });
  await p.evaluate(() => AX.state.page.flow.setType({ turned: true }));
  await p.waitForSelector('.book.turned .blk');

  // Wake foot if away
  await p.mouse.move(510, 780);
  await p.waitForFunction(() => !document.body.classList.contains('book-away'));

  const pagesBtn = p.locator('.read-foot button.foot-pages:text-is("Pages")');
  const boxBefore = await pagesBtn.boundingBox();
  ok(boxBefore && boxBefore.width > 0, 'Pages button visible');

  // Press down on Pages, then trigger foot layout / font loadingdone / bookmark text resize before pointerup.
  await p.mouse.move(boxBefore.x + boxBefore.width / 2, boxBefore.y + boxBefore.height / 2);
  await p.mouse.down();
  const boxDuring = await p.evaluate(() => {
    // Simulate a typeface finishing load + a place/count redraw arriving mid-press.
    document.fonts?.dispatchEvent?.(new Event('loadingdone'));
    window.dispatchEvent(new Event('resize'));
    const r = document.querySelector('.read-foot button.foot-pages').getBoundingClientRect();
    return { x: r.left, y: r.top, w: r.width, h: r.height };
  });
  ok(Math.abs(boxDuring.x - boxBefore.x) <= 1 && Math.abs(boxDuring.y - boxBefore.y) <= 1,
    `Pages button stayed put while pressed (${JSON.stringify({ boxBefore, boxDuring })})`);
  await p.mouse.up();
  await p.waitForSelector('.book.scrolled .blk', { timeout: 6000 });
  equal(await p.evaluate(() => AX.state.page.flow.type.turned), false, 'Pages toggled cleanly after mid-press foot updates');

  // Jump via Contents so .way-back appears in .read-place, then press down on .way-back while a place
  // update arrives between down and up.
  await p.keyboard.press('c');
  await p.waitForSelector('.page-panel .pp-row.chapter');
  await p.locator('.page-panel .pp-row.chapter:has-text("Spouter-Inn")').click();
  await p.waitForSelector('.read-foot .way-back');
  const wbBox = await p.locator('.read-foot .way-back').boundingBox();
  ok(wbBox && wbBox.width > 0, 'way-back button visible');
  await p.mouse.move(wbBox.x + wbBox.width / 2, wbBox.y + wbBox.height / 2);
  await p.mouse.down();
  await p.evaluate(() => {
    document.fonts?.dispatchEvent?.(new Event('loadingdone'));
    window.dispatchEvent(new Event('resize'));
  });
  await p.mouse.up();
  await p.waitForFunction(() => window.AX.state.page.flow.active?.id === 't-moby-dick-2', null, { timeout: 6000 });

  await p.close();
});

await check('holding back a chapter over the network while pressing Pages still delivers scrolled reading when the chapter arrives', async () => {
  const p = await t.page('#reader/t-moby-dick-3', { w: 1280, h: 800, query: '?theme=proof&light=night', reduced: true });
  await p.evaluate(() => AX.state.page.flow.setType({ turned: true }));
  await p.waitForSelector('.book.turned .blk');

  let releaseChapter = null;
  let heldCount = 0;
  await p.route('**/api/texts/t-moby-dick-5*', async (route) => {
    heldCount++;
    await new Promise((resolve) => { releaseChapter = resolve; });
    await route.continue();
  });

  // Navigate to chapter 5 while its network response is held back.
  await p.evaluate(() => window.AX.go('#reader/t-moby-dick-5'));
  await p.waitForFunction(() => true);
  // Wait briefly until the held chapter request is in flight (or fall back if pre-fetched).
  for (let i = 0; i < 40 && !releaseChapter; i++) await p.waitForTimeout(25);

  // While the chapter is still arriving, press Pages in the foot.
  await p.mouse.move(640, 780);
  await p.waitForFunction(() => !document.body.classList.contains('book-away'));
  await p.locator('.read-foot button.foot-pages:text-is("Pages")').click();

  // Release the held-back chapter response.
  if (releaseChapter) releaseChapter();
  ok(heldCount > 0, 'chapter network request was held back while Pages was pressed');

  await p.waitForSelector('.book.scrolled .blk', { timeout: 10000 });
  equal(await p.evaluate(() => AX.state.page.flow.type.turned), false, 'chapter arrived in scrolled mode after pressing Pages mid-load');
  equal(await p.evaluate(() => AX.state.page.flow.active?.id), 't-moby-dick-5', 'arrived on the requested chapter');

  await p.close();
});

await check('unseen left-strip tap right after key turn and pointer leaving still peeks the left bar even across a slow frame boundary', async () => {
  const p = await t.page('#reader/t-moby-dick-54', { w: 1280, h: 800, query: '?nohint&nav=left&theme=mordant&light=day', reduced: false });
  await p.evaluate(() => AX.state.page.flow.setType({ turned: true }));
  await p.waitForSelector('.book.turned.spread');

  await p.mouse.move(640, 400);
  await p.keyboard.press('ArrowRight');
  await p.waitForFunction(() => document.body.classList.contains('book-away') && !document.documentElement.dataset.railPeek);

  // Peek the left rail, turn a page by key (starting the 260ms slide-out), then move the pointer
  // rightward to the middle while the rail is still mid-slide: moving away must not reverse it open.
  await p.mouse.move(24, 400, { steps: 10 });
  await p.waitForFunction(() => document.documentElement.dataset.railPeek === 'true');
  await p.keyboard.press('ArrowRight');
  await p.waitForFunction(() => !document.documentElement.dataset.railPeek);
  await p.mouse.move(640, 400, { steps: 6 });
  equal(await p.evaluate(() => !!document.documentElement.dataset.railPeek), false, 'moving pointer away after a key turn must not reverse the closing rail');

  // Simulate a slow touch tap where pointerdown and the synthetic mousedown/click fall on
  // opposite sides of an animation frame (so railWakeRaf sets railPeek before mousedown focuses .turner.prev).
  const sh = await p.evaluate(() => AX.state.page.flow.sheetIndex);
  await p.evaluate(async () => {
    const target = document.elementFromPoint(24, 400);
    target.dispatchEvent(new PointerEvent('pointerdown', {
      bubbles: true, cancelable: true, composed: true, pointerId: 7, pointerType: 'touch', button: 0, buttons: 1, clientX: 24, clientY: 400,
    }));
    await new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r)));
    target.dispatchEvent(new PointerEvent('pointerup', {
      bubbles: true, cancelable: true, composed: true, pointerId: 7, pointerType: 'touch', button: 0, buttons: 0, clientX: 24, clientY: 400,
    }));
    const md = new MouseEvent('mousedown', { bubbles: true, cancelable: true, button: 0, buttons: 1, clientX: 24, clientY: 400 });
    const allowFocus = target.dispatchEvent(md);
    if (allowFocus) target.focus?.();
    target.dispatchEvent(new MouseEvent('mouseup', { bubbles: true, cancelable: true, button: 0, buttons: 0, clientX: 24, clientY: 400 }));
    target.dispatchEvent(new MouseEvent('click', { bubbles: true, cancelable: true, button: 0, clientX: 24, clientY: 400 }));
  });
  await p.waitForFunction(() => document.documentElement.dataset.railPeek === 'true', null, { timeout: 4000 });
  equal(await p.evaluate(() => AX.state.page.flow.sheetIndex), sh, 'slow-frame unseen left-strip tap must not turn the page back');

  await p.close();
});

await check('a face that comes late fits the foot anew after you come back to a book too, and no visit leaves a listener behind', async () => {
  const p = await t.page('#reader/' + CH, { w: 1280, h: 800, init: () => {
    const heard = new Map(), fonts = document.fonts, add = fonts.addEventListener.bind(fonts), drop = fonts.removeEventListener.bind(fonts);
    fonts.addEventListener = (type, fn, o) => { if (type === 'loadingdone') heard.set(fn, true); add(type, fn, o); };
    fonts.removeEventListener = (type, fn, o) => { if (type === 'loadingdone') heard.delete(fn); drop(type, fn, o); };
    window.heardFaces = () => [...heard.keys()];
  } });
  // What only the open book listens with: there while you read, gone when you have left.
  const note = (name) => p.evaluate((n) => { (window.seenFaces ??= {})[n] = window.heardFaces(); }, name);
  const away = async () => { await p.evaluate(() => AX.go('#library')); await p.waitForSelector('.page.library'); await p.waitForFunction(() => !document.querySelector('#main .book .blk')); };
  const back = async () => { await p.evaluate((ch) => AX.go('#reader/' + ch), CH); await p.waitForSelector('.book .blk'); await p.waitForFunction(() => AX.state.page?.flow?.place?.()); };

  await note('first'); await away(); await note('left');
  await back(); await note('again'); await away(); await note('leftAgain');
  const seen = await p.evaluate(() => {
    const s = window.seenFaces, only = (here, after) => s[here].filter((f) => !s[after].includes(f)), one = only('first', 'left'), two = only('again', 'leftAgain');
    return { one: one.length, two: two.length, same: one.length === two.length && one.every((f) => two.includes(f)), left: s.left.length, leftAgain: s.leftAgain.length };
  });
  ok(seen.one >= 1, 'an open book listens for faces that come late');
  ok(seen.same, `back in the book the same listeners stand as at first: ${JSON.stringify(seen)}`);
  equal(seen.leftAgain, seen.left, 'the second visit leaves nothing behind');
  await p.close();
});

await t.finish();
