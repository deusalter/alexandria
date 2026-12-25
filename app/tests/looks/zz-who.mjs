export default async ({ page, shot }) => {
  await page.keyboard.press('Control+k'); await page.waitForSelector('#finder input');
  for (const [name, words] of [['a-who-lit', 'who lit'], ['b-white-whale', 'white whale sea'], ['c-lamp', 'lamp']]) {
    await page.locator('#finder input').fill(words); await page.waitForSelector('.fi-list[aria-busy=false] .fi-hit'); await page.waitForTimeout(400); await shot(name);
  }
};
