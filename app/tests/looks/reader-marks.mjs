import { select } from '../helpers/reader.mjs';

export default async ({ page, shot }) => {
  const block = await page.locator('.book[data-text="t-moby-dick-1"] p.first').getAttribute('data-block');
  await select(page, block, 'Call me Ishmael.');
  await page.waitForSelector('.selbar:not([hidden])');
  await shot('chosen');
  await page.locator('.selbar button:text-is("Mark")').click();
  await page.waitForSelector('mark.hl');
  await page.waitForFunction(() => window.ALEXANDRIA.annotationsOn('t-moby-dick-1').some(a => a.quote === 'Call me Ishmael.'));
  await page.locator('.read-foot button:text-is("Contents")').click();
  await page.waitForSelector('.pp-row.chapter');
  await page.locator('#pp-list').evaluate(el => { el.scrollTop = el.scrollHeight; });
};
