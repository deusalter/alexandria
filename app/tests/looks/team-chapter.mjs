// A new chapter that came back from an agent, in the Studio: where it stands in the draft, and before you have said yes to it.
//   studio/ms-the-salt-assize/07 empty mordant do=tests/looks/team-chapter.mjs
export { prepare } from './team-asked.mjs';
export default async ({ page, shot }) => {
  const doc = () => page.evaluate(() => { const v = AX.state.page.view, d = v.state.doc.toString(), i = d.indexOf('The Morning Cart'); return d.slice(i + 16, i + 4000).trim(); });
  await page.waitForFunction(() => window.AX?.state.page?.view); const text = (await doc()).split('\n\n').slice(0, 9).join('\n\n');
  const made = { id: 'a-0002', agent: 'claude', ask: 'Write the chapter where Tobit takes the cart out, before she leaves.', about: { n: 7 }, reads: { chapters: [7], notes: [] }, state: 'done', calls: 1, pages: [], gone: [], thread: { hits: [], from: .5, to: .58 }, say: 'He takes the cart out before it is light and turns back when he sees her lamp. I kept him from saying what he knows: he only says it in chapter 9.', changes: [{ id: 'c1', n: 8, ref: 'ms-the-salt-assize/08', where: 'The Morning Cart', fresh: { title: 'The Morning Cart', after: 7 }, state: 'made', why: 'He turns back when he sees her lamp.', before: '', words: '', after: '', at: 0, instead: text + '\n', f: .6 }] };
  let state = made; await page.route('**/asked', (r) => r.fulfill({ json: { asked: [state] } }));
  for (const [name, it] of [['made', made], ['waits', { ...made, changes: [{ ...made.changes[0], state: 'waiting' }] }]]) { state = it; await page.reload(); await page.waitForSelector('.thr-sheet', { state: 'attached' }); if (page.viewportSize().width < 1000) await page.locator('.said-spot').first().click(); await page.waitForTimeout(900); await shot(name); }
  await page.locator('.thr-sheet').click(); await page.waitForTimeout(400); await shot('whole');
};
