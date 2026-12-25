/* The five graphs a little nearer, inside the app: ?zoom from the frame's own controls. */
export default async ({ page, shot }) => {
  page.setDefaultTimeout(90000);
  const frame = () => page.frames().find(f => /\/graphs\//.test(f.url()));
  const rest = () => frame().waitForFunction(() => window.graph?.resting?.(), null, { timeout: 60000 }).catch(() => {});
  await rest();
  for (let i = 1; i <= 7; i++) {
    await page.evaluate(() => document.querySelector('#graph-host iframe').contentWindow.postMessage({ type: 'graph.control', op: 'nearer' }, '*'));
    await page.waitForTimeout(500);
    await rest();
    if (i === 3) await shot('nearer');
  }
  await page.waitForTimeout(800);
  await shot('near');
};
