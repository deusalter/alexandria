// Visual inspection captures for The Pharos three hand-driven stations (Wish: 1).
export default async ({ page, shot }) => {
  await page.evaluate(() => { location.hash = '#pharos?step=2'; });
  await page.waitForSelector('.page.pharos .ph-canvas', { timeout: 10000 });
  await page.waitForTimeout(350);
  await shot('pharos-beam-stone');

  await page.evaluate(() => { location.hash = '#pharos?station=1'; });
  await page.waitForSelector('.ph-s1 .ph-spread .ph-sent', { timeout: 10000 });
  await page.waitForTimeout(450);
  await shot('pharos-station-1');

  await page.evaluate(() => { location.hash = '#pharos?station=2'; });
  await page.waitForSelector('.ph-s2 .ph-stone.is-lit', { timeout: 10000 });
  await page.waitForTimeout(450);
  await shot('pharos-station-2');

  await page.evaluate(() => { location.hash = '#pharos?station=2&opened=1'; });
  await page.waitForSelector('.ph-s2 .ph-stone-card', { timeout: 10000 });
  await page.waitForTimeout(450);
  await shot('pharos-station-2-open');

  await page.evaluate(() => { location.hash = '#pharos?station=3'; });
  await page.waitForSelector('.ph-s3 .ph-editor', { timeout: 10000 });
  await page.waitForTimeout(450);
  await shot('pharos-station-3');
};
