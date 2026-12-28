import { answerOnce } from '../helpers/short-answer.mjs';

export default async function show({ page, shot }) {
  await page.route('**/api/agents', r => r.fulfill({ json: ['claude', 'codex'].map(id => ({ id, installed: true })) }));
  await answerOnce(page, 'He has already lost the path. We meet him only when he stops to look around.');
  await page.click('#ask');
  await page.fill('.dl-line', 'Why begin in the middle?');
  await page.waitForSelector('.dl-two');
  await page.mouse.move(1, 1);
  await page.evaluate(() => document.fonts.ready);
  await shot('before');
  await page.press('.dl-line', 'Enter');
  await page.waitForSelector('.dl-errand');
  await page.mouse.move(1, 1);
}
