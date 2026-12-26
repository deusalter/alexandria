// Words that come from no key (an input method, a dead key, the emoji panel) while the keyboard is beside the page, and a
// page that has lost its text: neither ever empties a chapter in the archive.
import { equal, ok, openStudio } from './helpers/studio.mjs';
const t = await openStudio(), { check } = t.runner, MANY = Array.from({ length: 24 }, (_, i) => ({ n: i + 1, title: 'Place ' + (i + 1), text: Array.from({ length: 6 }, (_, k) => `Words of ${i + 1}, paragraph ${k + 1}. The tide went out and came in again, and nobody on the shingle said a word about it.`).join('\n\n') + '\n' }));
async function open(chapters = MANY, a = null, c = null) {
  a ||= await t.archive({ title: 'Many', chapters }); const p = t.watch(await (c || await t.context()).newPage()), its = await p.context().newCDPSession(p); await p.goto(`${a.base}/ui/index.html?theme=mordant&nohint#studio/${t.MS}/01`); await p.waitForFunction(() => window.AX?.state.page?.view && document.activeElement?.closest('.cm-content'));
  const text = () => p.evaluate(() => AX.state.page.view.state.doc.toString()), compose = async (...parts) => { for (const x of parts) await its.send('Input.imeSetComposition', { text: x, selectionStart: x.length, selectionEnd: x.length }); }, put = (x) => its.send('Input.insertText', { text: x });
  return { a, p, text, compose, put, was: await text(), files: JSON.stringify(a.files()), kept: () => JSON.stringify(a.files()) };
}
// Two long texts are only said to differ, and where: nobody reads forty chapters in a report.
const same = (a, b, what) => { if (a !== b) { let i = 0; while (a[i] === b[i]) i++; throw new Error(`${what}: ${a.length} letters instead of ${b.length}, other from ${i}: ${JSON.stringify(a.slice(i, i + 60))}`); } };
const within = async (what, name) => { for (const end = Date.now() + 15000; Date.now() < end; await new Promise((r) => setTimeout(r, 50))) if (await what()) return; throw new Error('never: ' + name); };
const status = (p, words) => p.waitForFunction((w) => document.querySelector('.desk-host .read-status, .read-status')?.textContent.includes(w), words), press = (p, name) => p.locator('.read-status').getByRole('button', { name, exact: true }).click();
const bare = (x) => Object.values(x.a.files()).filter((f) => !f.trim()).length, silent = (p) => p.waitForFunction(() => !document.querySelector('.read-status')?.textContent.includes('have lost'));

await Promise.all([
  () => check('what an input method writes while the keyboard is in Contents goes nowhere, and in the text it goes where you are', async () => {
    const x = await open(), { p } = x; await p.keyboard.press('Alt+c'); await p.waitForFunction(() => document.activeElement?.matches('.pp-list')); await p.keyboard.press('PageDown'); await p.waitForFunction(() => AX.state.page.view.viewport.from > 0);
    await x.compose('k', 'ka'); await x.put('か'); await x.put('さ'); same(await x.text(), x.was, 'no word is lost, and none is written'); ok(await p.evaluate(() => document.activeElement.matches('.pp-list')), 'the keyboard stays in the list');
    await p.keyboard.press('Escape'); await p.waitForFunction(() => document.activeElement?.closest('.cm-content')); const at = await p.evaluate(() => AX.state.page.view.state.selection.main.head); await x.compose('k', 'ka'); await x.put('か'); await p.keyboard.type('!'); same(await x.text(), x.was.slice(0, at) + 'か!' + x.was.slice(at), 'then it is written, at the caret'); await within(() => Object.values(x.a.files()).some((f) => f.includes('か!')), 'its file'); equal(bare(x), 0, 'every file has its words');
  }),
  () => check('nor does it write over the words you have chosen while the keyboard is on a button', async () => {
    const x = await open(), { p } = x; await p.evaluate(() => { const v = AX.state.page.view, l = v.state.doc.line(2); v.dispatch({ selection: { anchor: l.from, head: v.state.doc.line(4).to } }); }); await p.locator('.read-foot button, .desk-foot button').filter({ hasText: 'Contents' }).first().focus(); await x.compose('k', 'ka'); await x.put('か'); same(await x.text(), x.was, 'they are there');
  }),
  () => check('when the page loses its lines the text does not, and they stand again', async () => {
    const x = await open(), { p } = x, lines = () => p.evaluate(() => document.querySelectorAll('.cm-content .cm-line').length), n = await lines(); await p.evaluate(() => { for (const l of [...document.querySelectorAll('.cm-content .cm-line')].slice(2, 7)) l.remove(); }); await within(async () => (await lines()) >= n, 'the lines again'); same(await x.text(), x.was, 'every word'); await p.keyboard.type('x'); ok((await x.text()).length === x.was.length + 1, 'and you go on');
  }),
  () => check('chapters that are all at once empty keep their files until you say so; what you write meanwhile is saved', async () => {
    const x = await open(MANY.slice(0, 5)), { p } = x; const wipe = () => p.evaluate(() => { const v = AX.state.page.view, d = v.state.doc, end = d.toString().indexOf('Words of 5'); v.dispatch({ changes: { from: d.line(2).from, to: d.lineAt(end).from - 1 }, userEvent: 'delete' }); });
    await wipe(); await status(p, '4 chapters have lost their words here.'); same(x.kept(), x.files, 'the files'); await p.evaluate(() => { const v = AX.state.page.view, end = v.state.doc.length; v.dispatch({ changes: { from: end, insert: ' And more.' }, selection: { anchor: end + 10 }, userEvent: 'input.type' }); }); await within(() => x.a.files()['05'].includes('And more.'), 'the fifth'); equal(bare(x), 0, 'the four still have theirs');
    await press(p, 'Bring back'); await silent(p); same(await x.text(), x.was + ' And more.', 'all of it'); equal(bare(x), 0, 'in the files too');
    await wipe(); await status(p, '4 chapters'); await press(p, 'Leave empty'); await within(() => bare(x) === 4, 'when you mean it they are empty'); await silent(p); await p.evaluate(() => AX.state.page.view.focus()); await p.keyboard.press('Control+z'); await within(() => !bare(x), 'and undo brings them back'); same(await x.text(), x.was + ' And more.', 'every word');
  }),
  () => check('also after the window was closed over it', async () => {
    const c = await (async () => { const a = await t.archive({ title: 'Many', chapters: MANY.slice(0, 4) }); return { a, c: await t.context() }; })(), x = await open(null, c.a, c.c); for (const k of ['Control+a', 'Control+a', 'Delete']) await x.p.keyboard.press(k); await status(x.p, '4 chapters'); await x.p.close(); same(x.kept(), x.files, 'the files');
    const y = await open(null, c.a, c.c); await status(y.p, '4 chapters'); same(y.kept(), x.files, 'and still'); await press(y.p, 'Bring back'); await silent(y.p); same(await y.text(), x.was, 'every word'); same(y.kept(), x.files, 'as they were');
  }),
].map((f) => f()));
await t.finish();
