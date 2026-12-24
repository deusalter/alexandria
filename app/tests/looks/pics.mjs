// The Graph of a week-old archive, with Pictures open and with Days open.
import few, { prepare } from './few.mjs';
export { prepare };
export default async o => {
  await few(o);
  const { page, shot } = o;
  await page.waitForTimeout(2500);
  for (const what of ['Pictures', 'Days']) {
    await page.locator('.gfoot, #main').getByText(what, { exact: true }).first().click({ timeout: 15000 });
    await page.waitForTimeout(3500);
    await shot(what.toLowerCase());
    await page.keyboard.press('Escape');
    await page.waitForTimeout(1200);
  }
};
