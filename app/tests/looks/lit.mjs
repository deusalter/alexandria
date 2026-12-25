export default async ({ page, shot }) => {
  page.setDefaultTimeout(60000);
  const out = [];
  const inApp = (fn, arg) => page.evaluate(`(async a => { const w = (await import('/ui/js/places/graph.js')).graphHost.win(); return (${fn})(w, a) })(${JSON.stringify(arg ?? null)})`);
  const rested = async () => { for (let i = 0, was = ''; i < 60; i++) { const now = await inApp('w => JSON.stringify([w.graph.view(), w.graph.resting()])'); if (now === was && /true\]$/.test(now)) return; was = now; await page.waitForTimeout(400); } };
  await page.waitForTimeout(800);
  for (const what of ['Moby', 'Walden', 'Loomings']) {
    await page.keyboard.press('/');
    await page.waitForTimeout(200);
    await page.keyboard.press('Control+a');
    await page.keyboard.type(what, { delay: 30 });
    await page.waitForTimeout(900);
    await page.keyboard.press('Enter');
    await page.waitForSelector('.gc:not([hidden]) h2');
    await rested();
    await page.waitForTimeout(1200);
    out.push(what + ' ' + JSON.stringify(await inApp(`w => {
      const f = w.frameElement.getBoundingClientRect(), c = document.querySelector('.gc').getBoundingClientRect(), W = innerWidth, H = innerHeight;
      const nodes = w.graph.index ? w.graph.index() : [];
      let under = 0, off = 0, n = 0;
      for (const l of w.graph.lit()) { n++; const at = w.graph.atId ? w.graph.atId(l.id) : null; if (!at) continue; const x = at[0] + f.left, y = at[1] + f.top; if (x > c.left && x < c.right && y > c.top && y < c.bottom) under++; if (x < 0 || y < f.top || x > W || y > H) off++; }
      return { n, under, off, card: [c.left, c.top, c.right, c.bottom].map(Math.round) };
    }`)));
    await shot(what.toLowerCase());
    await page.keyboard.press('Escape');
    await page.waitForTimeout(900);
  }
  console.log(out.join('\n'));
};
