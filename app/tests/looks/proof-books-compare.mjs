export default async ({ page, shot }) => {
  await page.waitForSelector('.st-book .p-plate');
  await page.evaluate(() => document.fonts.ready);
  await page.waitForTimeout(250);
  // Select Moby-Dick (thick novel) so we see both unselected volumes and a chosen volume with its flap!
  const moby = page.locator('.st-book').filter({ hasText: 'Moby-Dick' }).first();
  if (await moby.count()) {
    await moby.click();
    await page.waitForTimeout(250);
  }
  await shot('drawing-a-selected');
  // Also close the flap so we see the full 4-column shelf clearly
  await page.keyboard.press('Escape');
  await page.waitForTimeout(200);
  await shot('drawing-a-shelf');

  // Switch to Drawing B (bound spine + hinged cover + recessed fore-edge + halftone floor shadow)
  await page.evaluate(() => document.querySelector('.shelf')?.classList.add('pf-draw-b'));
  await page.waitForTimeout(200);
  await shot('drawing-b-shelf');
  if (await moby.count()) {
    await moby.click();
    await page.waitForTimeout(250);
  }
};
