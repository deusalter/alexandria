// The graph as it opens, then nearer, then with the light changed while you look.
export default async ({ page, shot }) => {
  page.setDefaultTimeout(90000);
  const inApp = fn => page.evaluate(`(async () => { const w = (await import('/ui/js/places/graph.js')).graphHost.win(); return (${fn})(w) })()`);
  const rested = async () => { for (let i = 0; i < 100; i++) { if (await inApp('w => w.graph.resting()')) return; await page.waitForTimeout(300); } };
  await rested();
  await page.waitForTimeout(1500);
  console.log('opened ' + (await inApp('w => JSON.stringify([w.MURM && w.MURM.sun(), w.document.body.className])')));
  await shot('opened');
  await inApp(`w => { w.kept = 1 }`);
  await page.evaluate(`import('/ui/js/themes.js').then(m => m.toggleLight())`);
  await page.waitForTimeout(1500);
  await rested();
  await page.waitForTimeout(1500);
  console.log('light changed ' + (await inApp('w => JSON.stringify([w.kept, w.MURM && w.MURM.sun(), w.document.body.className])')));
  await shot('changed');
};
