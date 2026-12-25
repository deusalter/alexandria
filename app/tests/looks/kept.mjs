// A thing chosen in the graph, then the light changed.
export default async ({ page, shot }) => {
  page.setDefaultTimeout(90000);
  const inApp = fn => page.evaluate(`(async () => { const w = (await import('/ui/js/places/graph.js')).graphHost.win(); return (${fn})(w) })()`);
  const rested = async () => { for (let i = 0; i < 100; i++) { if (await inApp('w => !!(w.graph && w.graph.resting())')) return; await page.waitForTimeout(300); } };
  await rested();
  await page.fill('.gfoot-find', 'Walden');
  await page.waitForSelector('.gfoot-hits button');
  await page.keyboard.press('Enter');
  await page.waitForSelector('.gc:not([hidden])');
  await page.waitForTimeout(1500);
  await rested();
  await shot('chosen');
  await page.waitForTimeout(800);
  await page.keyboard.press('d');
  await page.waitForTimeout(2500);
  await rested();
  await page.waitForTimeout(1500);
  await shot('light-changed');
};
