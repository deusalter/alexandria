// Uranographia from afar, then nearer, then with something chosen.
export default async ({ page, shot }) => {
  await page.waitForFunction(() => { const w = document.querySelector('#graph-host iframe:not([hidden])')?.contentWindow; return w?.graph?.resting?.() && document.querySelector('#graph-host').dataset.state === 'ready'; }, null, { timeout: 60000 }).catch(e => console.log('not at rest', e.message.slice(0, 80)));
  await page.waitForTimeout(3500); await shot('far');
  const box = await page.locator('#graph-host iframe:not([hidden])').boundingBox();
  await page.mouse.move(box.x + box.width * 0.42, box.y + box.height * 0.45);
  for (let i = 0; i < 5; i++) { await page.mouse.wheel(0, -120); await page.waitForTimeout(60); }
  await page.waitForTimeout(2500); await shot('nearer');
};
