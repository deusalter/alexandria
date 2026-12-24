// Pixelfield while day turns to night, with a card open.
export default async ({ page, shot }) => {
  page.setDefaultTimeout(90000);
  const press = async k => { await page.keyboard.press(k); await page.waitForTimeout(800); };
  await press('/');
  await page.keyboard.type('Moby');
  await page.waitForSelector('.gfoot-hits button');
  await page.keyboard.press('Enter');
  await page.waitForTimeout(3500);
  await shot('before');
  await page.evaluate(() => import('/ui/js/themes.js').then(m => m.toggleLight()));
  await page.waitForTimeout(250);
  await shot('turning');
  await page.waitForTimeout(3000);
  await shot('after');
};
