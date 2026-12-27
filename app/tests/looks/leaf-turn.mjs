// Six single moments of one turning leaf: rest, lifting the corner, bending across the right page,
// sweeping over the spine fold with its shadow, settling onto the left page, and landed on the next spread.
// From app/: node scripts/look-on-github.mjs '#reader/t-moby-dick-42' mordant legenda day night 1920x1080 do=tests/looks/leaf-turn.mjs
export default async ({ page, shot }) => {
  await page.emulateMedia({ reducedMotion: 'no-preference' });
  await page.waitForSelector('.book .blk');
  await page.evaluate(() => {
    const f = AX.state.page.flow;
    f.setType({ turned: true });
  });
  await page.waitForFunction(() => AX.state.page?.page.classList.contains('turned'));
  await page.evaluate(() => document.fonts.ready.then(() => new Promise((r) => requestAnimationFrame(() => setTimeout(r, 180)))));
  await shot('1-rest');
  for (const [label, u] of [['2-corner', 0.16], ['3-bend', 0.35], ['4-fold', 0.54], ['5-settle', 0.77]]) {
    await page.evaluate((u) => {
      AX.state.page.flow.leaf.pose(u, 1);
    }, u);
    await page.evaluate(() => new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r))));
    await shot(label);
  }
  await page.evaluate(() => {
    AX.state.page.flow.leaf.pose(1, 1);
  });
  await page.evaluate(() => new Promise((r) => requestAnimationFrame(() => setTimeout(r, 120))));
  // The final shot is taken automatically by look.mjs after the script returns (6-landed).
};
