// The paper for a question, with all three agents asked at the same time. For a page of a book:
//   node scripts/look-on-github.mjs reader mordant tacet day night do=tests/looks/at-once.mjs
export default async ({ page, shot }) => {
  await page.route('**/api/agents', (r) => r.fulfill({ json: ['claude', 'codex', 'antigravity'].map((id) => ({ id, installed: true, version: '1' })) }));
  await page.reload();
  const words = page.locator('#main .page [data-block]:not(h1):not(h2)').nth(2);
  await words.waitFor();
  await words.evaluate((el) => getSelection().selectAllChildren(el));
  await page.keyboard.press('a');
  await page.locator('.dl-line').fill('What does this rest on?');
  await page.locator('.dl-two').waitFor();
  await shot('one');
  await page.locator('.dl-two').click();
  await page.locator('.dl-who .du-calls').waitFor();
};
