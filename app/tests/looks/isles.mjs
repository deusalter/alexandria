// Pixelfield from afar, a little nearer, near, and with something chosen; and what it says of its ways.
export default async ({ page, shot }) => {
  const inside = f => page.evaluate(f);
  await page.waitForFunction(() => { const w = document.querySelector('#graph-host iframe:not([hidden])')?.contentWindow; return w?.__pf?.state && w.graph.resting?.() && w.__pf.titles().length > 0; }, null, { timeout: 60000 }).catch(e => console.log('not at rest', e.message.slice(0, 80)));
  console.log(await inside(() => { const w = document.querySelector('#graph-host iframe:not([hidden])').contentWindow, p = w.__pf, ways = p.ways?.() || []; return JSON.stringify({ high: p.high?.(), ms: p.aggMs(), pairs: ways.length, laid: ways.filter(x => x.way).length, bends: ways.filter(x => x.way).map(x => x.way.length - 2).join(' '), state: p.state }); }));
  await page.waitForTimeout(800); await shot('far');
  const box = await page.locator('#graph-host iframe:not([hidden])').boundingBox();
  await page.mouse.move(box.x + box.width * 0.42, box.y + box.height * 0.45);
  for (let i = 0; i < 2; i++) { await page.mouse.wheel(0, -100); await page.waitForTimeout(60); }
  await page.waitForTimeout(1500); await shot('nearer');
  for (let i = 0; i < 4; i++) { await page.mouse.wheel(0, -100); await page.waitForTimeout(60); }
  await page.waitForTimeout(1500); await shot('mid');
};
