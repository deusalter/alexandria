export { prepare } from './team-against.mjs';

export default async ({ page, shot, place }) => {
  const show = async () => {
    await page.keyboard.press('Alt+y');
    if (place.includes('?small')) await shot('line');
    if (place.startsWith('studio')) await page.locator('.type-line [data-k=face]').first().click();
    await page.locator('.faces-rule svg').waitFor();
    if (place.includes('?small')) await shot('open');
  };
  const option = name => page.locator('.face-option').filter({ hasText: name });
  if (place.startsWith('settings')) {
    if (place.includes('?small')) {
      for (const name of ['OpenDyslexic', 'Courier Prime']) {
        await page.locator('.set-face').last().click();
        await option(name).click();
        await page.evaluate(() => { document.querySelector('.settings .scroller').scrollTop = 0; });
        if (name === 'OpenDyslexic') await shot('wide');
      }
      return;
    }
    await shot('themes');
    await page.locator('.set-face').first().click();
    await page.locator('.faces-rule svg').waitFor();
    await option('Literata').focus();
    return;
  }
  await show();
  await option('Literata').click();
  if (place.startsWith('studio')) await page.locator('.type-line [data-k=face]').first().click();
  await shot('choose');
  await option(place.startsWith('studio') ? 'Courier Prime' : 'OpenDyslexic').click();
  await page.keyboard.press('Escape');
};
