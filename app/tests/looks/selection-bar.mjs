// The Salt Assize, a made-up novel. Open the question without sending it.
export { prepare } from './team-asked.mjs';

export default async ({ page, shot }) => {
  await page.route('**/api/agents', r => r.fulfill({ json: [{ id: 'claude', installed: true }] }));
  await page.waitForFunction(() => window.AX?.state.page?.view);
  await page.evaluate(() => document.fonts.ready);
  await page.evaluate(() => {
    const view = AX.state.page.view, text = 'the key to the reckoning house';
    const anchor = view.state.doc.toString().indexOf(text);
    view.focus();
    view.dispatch({ selection: { anchor, head: anchor + text.length }, scrollIntoView: true });
  });
  await page.waitForSelector('.desk-host .selbar');
  await shot('chosen');
  await page.click('.desk-host .selbar >> text=Ask');
  await page.waitForSelector('.thr-with button');
  await page.mouse.move(300, 200);
};
