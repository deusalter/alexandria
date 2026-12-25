export default async ({ page, shot }) => {
  page.setDefaultTimeout(60000);
  await page.waitForTimeout(1500);
  console.log('PLAQ ' + await page.evaluate(`(async () => { const w = (await import('/ui/js/places/graph.js')).graphHost.win(), p = w.__pl; return JSON.stringify(Object.fromEntries(Object.entries(p).filter(([k]) => /Agents|Phaedrus|memory|Emerson/i.test(k)))); })()`));
  await shot('plaques');
};
