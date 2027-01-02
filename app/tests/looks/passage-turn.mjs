// Drag through an outer edge in the middle of The Whiteness of the Whale.
const id = 't-moby-dick-42';
export async function openChapter(p) {
  await p.waitForSelector('.lib-lead');
  await p.evaluate(id => {
    AX.store.set('type', { size: 20, ownSize: true, turned: true });
    location.hash = '#reader/' + id;
  }, id);
  await p.waitForSelector('.book.turned .blk');
  await p.evaluate(() => document.fonts.ready);
  await p.keyboard.press('PageDown');
  await p.waitForFunction(() => AX.state.page.flow.sheetIndex === 1 && !AX.state.page.flow.leafBusy);
}

// A point inside each visible line. A narrow window can have just one page.
const points = p => p.evaluate(() => {
  const f = AX.state.page.flow, { col } = f.active, c = col.getBoundingClientRect(), pages = f.geo.spread ? [[], []] : [[]];
  for (const el of col.querySelectorAll('p[data-block]')) {
    const r = document.createRange(); r.selectNodeContents(el);
    for (const q of r.getClientRects()) {
      if (q.width < 100 || q.left < c.left - 5 || q.left >= c.right || q.top < c.top - 5 || q.bottom > c.bottom + 5) continue;
      const a = pages[+(f.geo.spread && q.left > c.left + c.width / 2)], y = (q.top + q.bottom) / 2;
      if (a.length && Math.abs(a.at(-1).y - y) < 8) continue;
      a.push({ x: q.left + 40, y, block: el.dataset.block });
    }
  }
  return pages;
});
export const frame = p => p.evaluate(() => new Promise(r => requestAnimationFrame(() => requestAnimationFrame(r))));
const move = (p, a) => p.mouse.move(a.x, a.y, { steps: 10 });
export async function choose(p, kind, back) {
  const pages = await points(p), l = pages[0], r = pages.at(-1);
  const gutter = kind.includes('gutter'), keyboard = kind.includes('keyboard');
  const a = gutter ? back ? r[7] : l.at(-8) : back ? l[3] : r.at(-4);
  let b = back ? l.at(-8) : r[7];
  await move(p, a); await p.mouse.down();
  if (kind === 'turn') {
    await move(p, { x: back ? 4 : p.viewportSize().width - 4, y: a.y });
    await p.waitForFunction(back => AX.state.page.flow.sheetIndex === (back ? 0 : 2), back, { timeout: 4000 });
    const next = await points(p);
    b = back ? next.at(-1).at(-6) : next[0][5];
  }
  await move(p, keyboard ? { ...a, x: a.x + (back ? -25 : 32) } : b);
  await p.mouse.up(); await frame(p);
  if (keyboard) for (let i = 0; i < 10; i++) {
    await p.keyboard.press(back ? 'Shift+ArrowUp' : 'Shift+ArrowDown'); await frame(p);
  }
  await p.waitForSelector('.selbar:not([hidden])');
  return [a, b];
}

export default async ({ page, shot }) => {
  await openChapter(page);
  if (await page.locator('.book.spread').count()) {
    await choose(page, 'gutter', true);
    await shot('gutter');
    await page.evaluate(() => getSelection().removeAllRanges());
    await page.waitForSelector('.selbar', { state: 'hidden' });
  }
  await choose(page, 'turn', false);
  await shot('across');
  await page.click('.selbar button:text-is("Note")');
  await page.keyboard.insertText('The same colour can mean two opposite things.');
  await page.waitForSelector('.note[data-a^="a-"]');
  await page.mouse.move(15, 200);
};
