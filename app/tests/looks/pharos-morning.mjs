// Visual inspection captures for The Pharos Sunrise and "Make it yours" (Wish: 1).
export default async ({ page, shot }) => {
  await page.evaluate(() => { location.hash = '#pharos?station=4'; });
  await page.waitForSelector('.ph-sunrise .ph-sunrise-canvas', { timeout: 10000 });
  await page.waitForTimeout(450);
  await shot('pharos-sunrise-live');

  await page.evaluate(() => { location.hash = '#pharos?station=5'; });
  await page.waitForSelector('.ph-setup .ph-win-frame', { timeout: 10000 });
  // Wait for all 6 live theme preview iframes to paint their shelves cleanly
  await page.waitForFunction(() => {
    const frames = [...document.querySelectorAll('.ph-win-frame')];
    return frames.length === 6 && frames.every((f) => {
      try { return Boolean(f.contentDocument?.querySelector('.shelf [role=option]')); } catch { return false; }
    });
  }, { timeout: 12000 }).catch(() => {});
  await page.waitForTimeout(900);
  await shot('pharos-setup-live');
};
