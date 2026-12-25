// the small things left on the list for the five graphs
export default async ({ page, shot }) => {
  page.setDefaultTimeout(60000);
  const el = await page.waitForSelector('#graph-host iframe'), frame = await el.contentFrame(), name = /graphs\/(\w+)\//.exec(await el.getAttribute('src'))[1];
  const rests = async () => { await page.waitForTimeout(900); await frame.waitForFunction(() => window.graph?.resting?.(), null, { timeout: 20000 }).catch(() => {}); };
  const post = m => page.evaluate(m => document.querySelector('#graph-host iframe').contentWindow.postMessage({ type: 'graph.control', ...m }, '*'), m);
  await rests();
  await page.evaluate(() => import('/ui/js/commands.js').then(c => c.run('legend')));
  await rests(); await shot('legend');
  await page.evaluate(() => import('/ui/js/commands.js').then(c => c.run('legend')));
  await rests();
  await post({ op: 'find', text: 'the' }); await rests(); await shot('lit'); await post({ op: 'find', text: '' }); await rests();
  for (let i = 0; i < (name === 'cloisonne' ? 5 : 3); i++) { await post({ op: 'nearer' }); await page.waitForTimeout(500); }
  await rests(); await shot('near');
};
