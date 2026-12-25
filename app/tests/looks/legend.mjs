export default async ({ page, shot }) => {
  page.setDefaultTimeout(60000);
  page.on('pageerror', e => console.log('ERROR ' + e.message));
  await page.waitForTimeout(900);
  await page.keyboard.press('l');
  await page.waitForTimeout(2500);
  console.log('KEY ' + await page.evaluate(`(async () => { const w = (await import('/ui/js/places/graph.js')).graphHost.win(), l = w.document.getElementById('legend'); return JSON.stringify([w.innerWidth, w.innerHeight, l.scrollHeight - l.clientHeight, l.getBoundingClientRect().toJSON()]) })()`));
  await shot('legend');
};
