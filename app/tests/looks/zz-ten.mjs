export default async ({ page, shot }) => {
  let n = 0; await page.route('**/api/starters/*', (r) => (n++ < 3 ? r.continue() : null));
  await page.evaluate(() => { location.hash = '#library'; }); await page.getByRole('button', { name: 'Add all' }).click();
  await page.waitForFunction(() => /7 left/.test(document.querySelector('.adding')?.innerText || ''), null, { timeout: 60000 }); await page.waitForTimeout(400); await shot('a-adding');
  await page.locator('.adding .word').first().click(); await page.waitForTimeout(400); await shot('b-list');
};
