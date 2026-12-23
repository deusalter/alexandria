export default async ({ page, shot }) => {
  await page.waitForSelector('.reading-host .book .blk'); const still = () => page.evaluate(() => document.fonts.ready.then(() => new Promise((r) => setTimeout(r, 900))));
  await page.evaluate(() => { AX.state.page.flow.setType({ turned: true }); }); await still(); await page.mouse.move(960, 600); await shot('opening');
  await page.evaluate(() => AX.state.page.flow.turn(1)); await still();
};
