// Look script for the Ask & Explain walk mends (Proof night & Mordant day, 1920x1080 & 1280x800).
// For look-on-github.mjs, from app/:
//   node scripts/look-on-github.mjs reader/t-moby-dick-1 proof mordant day night 1920 1280 do=tests/looks/ask-explain-walk.mjs out=...
export default async ({ page, shot }) => {
  await page.route('**/api/agents', (route) =>
    route.fulfill({
      status: 200,
      contentType: 'application/json',
      body: JSON.stringify([
        { id: 'claude', installed: true, signedIn: true, version: '2.1.4' },
        { id: 'codex', installed: true, signedIn: true, version: '0.180.0' },
        { id: 'antigravity', installed: false, signedIn: false, version: null },
      ]),
    }),
  );
  let n = 0;
  await page.route('**/api/summon', (route) => {
    n += 1;
    const b = route.request().postDataJSON?.() || {};
    const isExplain = Boolean(b.explain);
    const text = isExplain
      ? 'Ishmael goes to sea whenever his spirits sink, calling the inner gloom “a damp, drizzly November in my soul.”'
      : (n === 1
        ? 'The opening sentence introduces Ishmael by the name he chooses to give the reader.'
        : 'He treats the sea voyage as a plain remedy for melancholy rather than a grand quest.');
    const turn = { id: `t-${n}`, by: b.agent || 'claude', text, status: 'done' };
    const thread = {
      id: isExplain ? 's-walk-ex' : 's-walk-ask',
      kind: isExplain ? 'explain' : 'ask',
      agent: b.agent || 'claude',
      anchor: b.anchor || {},
      prompt: b.prompt || 'Explain this passage',
      response: [text],
      turns: isExplain
        ? [{ id: 'q-ex', by: 'you', depth: 'brief', text: 'Explain this passage', status: 'done' }, turn]
        : [
            { id: 'q-1', by: 'you', text: 'Why does he begin with his name?', status: 'done' },
            { id: 'a-1', by: 'claude', text: 'The opening sentence introduces Ishmael by the name he chooses to give the reader.', status: 'done' },
            ...(n > 1 ? [{ id: 'q-2', by: 'you', text: 'And why go to sea?', status: 'done' }, turn] : []),
          ],
    };
    const sse = [
      `event: started\ndata: ${JSON.stringify({ threadId: thread.id, turnId: turn.id, agent: thread.agent })}\n\n`,
      `event: delta\ndata: ${JSON.stringify({ text })}\n\n`,
      `event: done\ndata: ${JSON.stringify({ thread, turn })}\n\n`,
    ].join('');
    return route.fulfill({ status: 200, contentType: 'text/event-stream', body: sse });
  });

  await page.waitForSelector('.book .blk');
  await page.evaluate(() => { window.AX?.store?.set('agents.yours', ['claude', 'codex']); });
  if (!(await page.locator('.book.turned.spread').count())) {
    await page.click('.read-foot button:text-is("Pages")');
    await page.waitForSelector('.book.turned.spread');
  }
  await page.evaluate(() => document.fonts.ready);

  const vw = await page.evaluate(() => window.innerWidth);
  if (vw <= 1360) {
    // 1280x800: select words near top of right page and open Explain -> must sit right under those words on the right page!
    await page.evaluate(() => {
      const col = document.querySelector('.book .column').getBoundingClientRect();
      const mid = col.left + col.width / 2;
      const blk = [...document.querySelectorAll('.book .column [data-block]')].find((b) => {
        const rects = [...b.getClientRects()].filter((x) => x.width > 12 && x.height > 8 && x.right > col.left + 1 && x.left < col.right - 1);
        return rects.length && rects[0].left >= mid && rects[0].top < 360;
      });
      if (!blk) return;
      const walk = document.createTreeWalker(blk, NodeFilter.SHOW_TEXT);
      let node = null;
      while (walk.nextNode()) if (!walk.currentNode.parentElement?.closest('.pn') && walk.currentNode.nodeValue.trim().length > 25) { node = walk.currentNode; break; }
      if (!node) return;
      const r = document.createRange();
      r.setStart(node, 0);
      r.setEnd(node, Math.min(node.length, 42));
      const s = getSelection(); s.removeAllRanges(); s.addRange(r);
      document.dispatchEvent(new Event('selectionchange'));
      blk.dispatchEvent(new MouseEvent('mouseup', { bubbles: true }));
    });
    await page.waitForSelector('.selbar:not([hidden]) button:text-is("Explain")');
    await page.locator('.selbar:not([hidden]) button:text-is("Explain")').click();
    await page.waitForSelector('.ex-leaf .ex-turn');
    await page.waitForTimeout(200);
    await shot('explain-right');
  } else {
    // 1920x1080: leave an Explain sign in the right margin (wide readable strip!) AND open a 2-turn Ask leaf in the left margin (showing folded cue + separated actions + no INFERRED).
    await page.evaluate(() => {
      const col = document.querySelector('.book .column').getBoundingClientRect();
      const mid = col.left + col.width / 2;
      const blk = [...document.querySelectorAll('.book .column [data-block]')].find((b) =>
        [...b.getClientRects()].some((x) => x.width > 12 && x.height > 8 && x.left >= mid && x.top > 120),
      );
      if (!blk) return;
      const walk = document.createTreeWalker(blk, NodeFilter.SHOW_TEXT);
      let node = null;
      while (walk.nextNode()) if (!walk.currentNode.parentElement?.closest('.pn') && walk.currentNode.nodeValue.trim().length > 25) { node = walk.currentNode; break; }
      if (!node) return;
      const r = document.createRange();
      r.setStart(node, 0);
      r.setEnd(node, Math.min(node.length, 42));
      const s = getSelection(); s.removeAllRanges(); s.addRange(r);
      document.dispatchEvent(new Event('selectionchange'));
      blk.dispatchEvent(new MouseEvent('mouseup', { bubbles: true }));
    });
    await page.waitForSelector('.selbar:not([hidden]) button:text-is("Explain")');
    await page.locator('.selbar:not([hidden]) button:text-is("Explain")').click();
    await page.waitForSelector('.ex-leaf .ex-turn');
    await page.keyboard.press('Escape');
    await page.waitForSelector('.book .margin .ex-sign');

    // Open a 2-turn Ask conversation in the left margin.
    await page.keyboard.press('j');
    await page.keyboard.press('a');
    await page.waitForSelector('.dl-leaf .dl-line:focus');
    await page.locator('.dl-leaf .dl-line').fill('Why does he begin with his name?');
    await page.locator('.dl-leaf .dl-line').press('Enter');
    await page.waitForSelector('.dl-leaf .dl-a .ans-body');
    await page.locator('.dl-leaf .dl-line').fill('And why go to sea?');
    await page.locator('.dl-leaf .dl-line').press('Enter');
    await page.waitForSelector('.dl-leaf .dl-fold');
    await page.waitForTimeout(200);
    await shot('walk-1920');
  }
};
