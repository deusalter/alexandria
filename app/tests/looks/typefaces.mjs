export { prepare } from './team-against.mjs';

export default async ({ page, shot, place }) => {
  const show = async () => {
    await page.keyboard.press('Alt+y');
    await page.locator('.type-line [data-k=face]').first().click();
    await page.locator('.faces-rule svg').waitFor();
  };
  const option = name => page.locator('.face-option').filter({ hasText: name });
  if (place.startsWith('settings')) {
    await shot('themes');
    await page.locator('.set-face').first().click();
    await page.locator('.faces-rule svg').waitFor();
    await option('Literata').focus();
    return;
  }
  await show();
  await option('Literata').click();
  await page.locator('.type-line [data-k=face]').first().click();
  await shot('choose');
  await option(place.startsWith('studio') ? 'Courier Prime' : 'OpenDyslexic').click();
  await page.keyboard.press('Escape');
};
