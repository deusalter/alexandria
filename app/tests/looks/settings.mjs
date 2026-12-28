// On the full test archive with the desktop controls present, without touching a desktop.
export default async function ({ page, shot }) {
  await page.evaluate(() => {
    window.alexandriaDesktop = {
      revealArchive() {}, chooseFolder() {}, revealLogs() {}, onUpdateState: () => () => {},
      getQuickNoteShortcut: async () => ({ enabled: false }), getUpdateState: async () => ({ phase: 'idle' }),
    };
  });
  await page.waitForSelector('.look[aria-checked=true] .look-words');
  await shot('look');
  await page.click('.set-nav [href="#settings/archive"]');
  await page.waitForSelector('.back:not([hidden])');
  await page.waitForSelector('[aria-label="Reading time"]');
  if (page.viewportSize().width >= 1920) await page.waitForFunction(() => {
    const art = document.querySelector('.nothing.bare:not([hidden]) .is-drawn');
    return art?.querySelector('canvas') && [...art.querySelectorAll('.no-colour')].every(el => el.classList.contains('is-dry'));
  });
  await shot('archive');
  await page.click('.set-nav [href="#settings/about"]');
  await page.waitForSelector('.set-title');
  await shot('about');
  await page.click('.set-about [href="#settings/keys"]');
  await page.locator('.set-places').getByText('Studio').click();
  await shot('studio');
  await page.fill('.set-find input', 'chapter');
}
