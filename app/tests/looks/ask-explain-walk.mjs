// Look script for unified readable card placement (340-420px) across:
//   facing & scrolled, left & right page, top / middle / foot, at 1280x800, 1920x1080, 2560x1440.
// Run from app/:
//   node scripts/look-on-github.mjs reader/t-moby-dick-1 proof day 1280 1920 2560 do=tests/looks/ask-explain-walk.mjs out=...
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
    const isMore = String(b.prompt || '').includes('go deeper');
    const text = isMore
      ? 'He keeps stopping outside coffin shops and following funerals. Those are the signs he watches for. When he finds himself pausing before coffin warehouses and bringing up the rear of every funeral he meets, he takes to the sea as a plain remedy.'
      : 'Ishmael goes to sea when he feels low. He calls it “November in my soul” because the gloom is inside him, whatever the weather outside.';
    const turn = { id: `t-${n}`, by: b.agent || 'claude', text, status: 'done', knows: { summary: 'this chapter, the story so far', items: [] } };
    const thread = {
      id: `s-walk-${n}`,
      kind: b.explain ? 'explain' : 'ask',
      agent: b.agent || 'claude',
      anchor: b.anchor || {},
      prompt: b.prompt || 'Explain this passage',
      response: [text],
      turns: isMore
        ? [
            { id: 'q-1', by: 'you', depth: 'brief', text: 'Explain this passage', status: 'done' },
            { id: 'a-1', by: 'claude', text: 'Ishmael goes to sea when he feels low. He calls it “November in my soul” because the gloom is inside him, whatever the weather outside.', status: 'done' },
            { id: 'q-2', by: 'you', depth: 'more', text: 'More', status: 'done' },
            turn,
          ]
        : [{ id: `q-${n}`, by: 'you', depth: 'brief', text: b.prompt || 'Explain this passage', status: 'done' }, turn],
    };
    const sse = [
      `event: started\ndata: ${JSON.stringify({ threadId: thread.id, turnId: turn.id, agent: thread.agent })}\n\n`,
      `event: delta\ndata: ${JSON.stringify({ text })}\n\n`,
      `event: done\ndata: ${JSON.stringify({ thread, turn, knows: turn.knows })}\n\n`,
    ].join('');
    return route.fulfill({ status: 200, contentType: 'text/event-stream', body: sse });
  });

  await page.waitForSelector('.book .blk');
  await page.evaluate(async () => {
    window.AX?.store?.set('agents.yours', ['claude', 'codex']);
    if (window.innerWidth >= 2400) {
      window.AX?.store?.set('type', { ...window.AX.store.get('type', {}), size: 20, ownSize: true, turned: true }, { immediate: true });
      await window.AX?.store?.settled?.();
    }
  });
  if (await page.evaluate(() => window.innerWidth >= 2400)) {
    const cleanUrl = await page.evaluate(() => {
      const u = new URL(location.href);
      u.searchParams.delete('fresh');
      return u.toString();
    });
    await page.goto(cleanUrl, { waitUntil: 'domcontentloaded' });
    await page.waitForSelector('.book.turned.spread .blk');
  }
  if (!(await page.locator('.book.turned.spread').count())) {
    await page.click('.read-foot button:text-is("Pages")');
    await page.waitForSelector('.book.turned.spread');
  }
  await page.evaluate(() => document.fonts.ready);

  const selectText = (predSrc) => page.evaluate((src) => {
    const pred = eval(`(${src})`);
    const col = document.querySelector('.book .column').getBoundingClientRect();
    const host = document.querySelector('.reading-host.turning')?.getBoundingClientRect() || col;
    const mid = host.left + host.width / 2;
    const blocks = [...document.querySelectorAll('.book .column [data-block]')];
    for (const blk of blocks) {
      const walk = document.createTreeWalker(blk, NodeFilter.SHOW_TEXT);
      while (walk.nextNode()) {
        const node = walk.currentNode;
        if (node.parentElement?.closest('.pn') || node.nodeValue.trim().length < 30) continue;
        const text = node.nodeValue;
        for (let off = 0; off + 32 <= text.length; off += 40) {
          const r = document.createRange();
          r.setStart(node, off);
          r.setEnd(node, Math.min(text.length, off + 36));
          const br = r.getBoundingClientRect();
          if (br.width < 20 || br.height < 8 || br.right <= col.left + 1 || br.left >= col.right - 1 || br.bottom <= col.top + 1 || br.top >= col.bottom - 1) continue;
          if (!pred(br, mid, host)) continue;
          const s = getSelection(); s.removeAllRanges(); s.addRange(r);
          document.dispatchEvent(new Event('selectionchange'));
          blk.dispatchEvent(new MouseEvent('mouseup', { bubbles: true }));
          return true;
        }
      }
    }
    return false;
  }, predSrc);

  // 1. Facing pages: Left page middle (exact 2-more.png scenario — Explain + More!)
  if (await selectText('(r, mid, host) => r.left < mid && r.top >= host.height * 0.42 && r.bottom <= host.height * 0.78')) {
    await page.waitForSelector('.selbar:not([hidden]) button:text-is("Explain")');
    await page.locator('.selbar:not([hidden]) button:text-is("Explain")').click();
    await page.waitForSelector('.ex-leaf .ex-more');
    await page.locator('.ex-leaf .ex-more').click();
    await page.waitForSelector('.ex-leaf .ex-turn[data-depth="more"]');
    await page.waitForTimeout(160);
    await shot('1-facing-left-mid-more');
    await page.keyboard.press('Escape');
    await page.waitForSelector('.ex-leaf', { state: 'detached' });
  }

  // 2. Facing pages: Right page top (Explain)
  if (await selectText('(r, mid, host) => r.left >= mid && r.top < host.height * 0.30')) {
    await page.waitForSelector('.selbar:not([hidden]) button:text-is("Explain")');
    await page.locator('.selbar:not([hidden]) button:text-is("Explain")').click();
    await page.waitForSelector('.ex-leaf .ex-turn');
    await page.waitForTimeout(160);
    await shot('2-facing-right-top');
    await page.keyboard.press('Escape');
    await page.waitForSelector('.ex-leaf', { state: 'detached' });
  }

  // 3. Facing pages: Left page foot (Explain)
  if (await selectText('(r, mid, host) => r.left < mid && r.bottom >= host.height * 0.72')) {
    await page.waitForSelector('.selbar:not([hidden]) button:text-is("Explain")');
    await page.locator('.selbar:not([hidden]) button:text-is("Explain")').click();
    await page.waitForSelector('.ex-leaf .ex-turn');
    await page.waitForTimeout(160);
    await shot('3-facing-left-foot');
    await page.keyboard.press('Escape');
    await page.waitForSelector('.ex-leaf', { state: 'detached' });
  }

  // 4. Scrolled reading: top & foot (Quick Ask / Dictionary via unified leaf)
  await page.click('.read-foot button:text-is("Pages")');
  await page.waitForSelector('.book.scrolled [data-block]');
  await page.waitForTimeout(160);
  if (await selectText('(r) => r.top >= 80 && r.top <= 340')) {
    await page.keyboard.press('Shift+A');
    await page.waitForSelector('.qk-leaf .qk-line:focus');
    await page.waitForTimeout(160);
    await shot('4-scrolled-top');
    await page.keyboard.press('Escape');
    await page.waitForSelector('.qk-leaf', { state: 'detached' });
  }
  if (await selectText('(r) => r.bottom >= innerHeight - 220 && r.bottom <= innerHeight - 60')) {
    await page.keyboard.press('Shift+A');
    await page.waitForSelector('.qk-leaf .qk-line:focus');
    await page.waitForTimeout(160);
    await shot('5-scrolled-foot');
  }
};
