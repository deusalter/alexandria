// Pictures only: the words over the line at the foot, and a share of the book in Find.
export default async ({ page, shot }) => {
  const line = await page.locator('.read-thread').boundingBox(); await page.mouse.move(line.width * .612, line.y + 1); await page.waitForSelector('.thread-words'); await shot('line');
  await page.mouse.move(line.width / 2, 300); await page.keyboard.press('f'); await page.fill('.pp-find', '37%'); await page.waitForSelector('.pp-row .pp-q'); await shot('find');
};
