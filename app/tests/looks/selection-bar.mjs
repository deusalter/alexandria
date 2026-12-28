// The Salt Assize, a made-up novel. Open the question without sending it.
import { prepare as salt } from './team-asked.mjs';
export const prepare = dir => salt(dir, { draftOnly: true });

export default async ({ page, shot }) => {
  await page.route('**/api/agents', r => r.fulfill({ json: [{ id: 'claude', installed: true }] }));
  await page.waitForFunction(() => window.AX?.state.page?.view);
  await page.evaluate(() => document.fonts.ready);
  await page.evaluate(() => {
    const view = AX.state.page.view, text = 'the books for the year her father drowned';
    const anchor = view.state.doc.toString().indexOf(text);
    view.focus();
    view.dispatch({ selection: { anchor, head: anchor + text.length }, scrollIntoView: true });
  });
  await page.locator('.writing-page .cm-line').filter({ hasText: 'Ines Quarrie had kept' }).first().evaluate(el => el.scrollIntoView({ block: 'center' }));
  await page.waitForSelector('.desk-host .selbar');
  await shot('chosen');
  await page.click('.desk-host .selbar >> text=Ask');
  await page.waitForSelector('.thr-with button');
  await page.mouse.move(300, 200);
};
