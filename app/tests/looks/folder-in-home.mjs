export { prepare } from './studio-home.mjs';
export default async function visit({ page }) {
  await page.evaluate(() => { location.hash = '#studio/ms-salt-assize/home?ch=3'; });
  await page.locator('.sh-note-find').fill('Ines');
  await page.locator('.sh-note-title:has-text("Ines")').first().click();
  await page.waitForSelector('.sh-note-card.is-open .ns-folder:not([hidden])');
  await page.waitForSelector('.sh-note-full .sh-wikilink');
  await page.mouse.move(10,140);
}
