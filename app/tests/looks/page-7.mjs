// A chapter as it opens, then with its pages turned: the opening and what follows it.
export default async ({ page, shot }) => {
  await page.waitForFunction(() => window.AX?.state.page?.flow); await page.evaluate(() => document.fonts.ready); await shot('opens');
  const still = () => page.evaluate(async () => { await document.fonts.ready; await new Promise((r) => requestAnimationFrame(() => setTimeout(r, 200))); });
  await page.evaluate(() => AX.state.page.flow.setType({ turned: true })); await still(); await shot('turned');
  await page.evaluate(() => AX.state.page.flow.turn(1)); await still();
};
