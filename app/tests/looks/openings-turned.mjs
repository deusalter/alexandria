// The openings of chapters on turned pages.
import still, { prepare } from './openings.mjs';
export { prepare };
export default async ({ page }) => {
  await page.waitForFunction(() => window.AX?.state.page?.flow?.active, null, { timeout: 12000 }); await page.evaluate(() => AX.state.page.flow.setType({ turned: true }));
  await still({ page });
};
