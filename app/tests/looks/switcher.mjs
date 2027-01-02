// The switcher at the title of the Studio's front page, open, with several projects.
export { prepare } from './projects-desk.mjs';

export default async ({ page }) => {
  await page.waitForSelector('.page.studio-front .sf-title', { timeout: 15000 });
  await page.keyboard.press(process.platform === 'darwin' ? 'Control+Meta+p' : 'Alt+p');
  await page.waitForSelector('.tb-switcher-menu:not([hidden])', { timeout: 10000 });
  await page.evaluate(() => document.fonts.ready);
};
