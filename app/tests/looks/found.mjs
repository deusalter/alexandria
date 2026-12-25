export default async ({ page, shot }) => {
  const tell = m => page.evaluate(m => document.querySelector('#graph-host iframe').contentWindow.postMessage({ type: 'graph.control', ...m }, location.origin), m);
  const rest = async () => {
    await page.waitForTimeout(2500);
    await page.waitForFunction(() => document.querySelector('#graph-host iframe').contentWindow.graph.resting(), null, { timeout: 30000 }).catch(() => {});
  };
  await page.evaluate(() => addEventListener('message', e => e.data?.type === 'graph.found' && (window.lastFound = e.data)));
  for (const text of ['conclusion', 'chapter 1', 'letter']) {
    await tell({ op: 'find', text });
    await rest();
    const n = await page.evaluate(() => window.lastFound?.total);
    await shot(`${text.replace(' ', '')}-${n}`);
  }
};
