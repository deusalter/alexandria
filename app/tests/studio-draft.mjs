// Keeping a manuscript: what was typed reaches the archive, or stays in the browser until it can; a chapter changed
// somewhere else is never lost; the undo history outlives the window. The real server, without the rest of the app.
import fs from 'node:fs';
import { openStudio, equal, ok } from './helpers/studio.mjs';

const t = await openStudio();
// Opens the manuscript with the editor and nothing else around it.
async function open(a, ctx) {
  const p = t.watch(await (ctx || await t.context()).newPage()); await p.goto(a.base + '/ui/css/scale.css');
  await p.evaluate(async (id) => {
    window.D = await import('/ui/studio/draft.js'); window.M = await import('/ui/studio/text.js'); window.E = await import('/ui/studio/editor.js'); window.K = await import('/ui/vendor/codemirror/commands.js'); document.body.innerHTML = '<div id="d"></div>'; window.said = []; window.other = [];
    const api = async (method, url, body) => { const r = await fetch(url, { method, headers: { 'content-type': 'application/json', 'x-alexandria-token': localStorage.getItem('alexandria.token') }, body: body && JSON.stringify(body) }).catch(() => { throw Object.assign(new Error('no server'), { offline: true }); }), data = await r.json(); if (!r.ok) throw Object.assign(new Error(data.error), { status: r.status, data }); return data; };
    window.draft = await D.openDraft(id, { api, local: localStorage, apply: (s) => window.v.dispatch(s), onTrouble: (x) => said.push(x), onOutside: (x) => other.push(x) });
    window.ed = E.makeEditor({ parent: document.getElementById('d'), doc: draft.doc, undo: draft.undo, onChange: (u) => draft.changed(u) }); window.v = ed.view; await draft.start(v.state);
    window.type = (n, s) => { const at = M.sectionOf(v.state, 'chapter', n).body; v.dispatch({ changes: { from: at, insert: s }, selection: { anchor: at + s.length }, userEvent: 'input.type' }); };
    window.texts = () => Object.fromEntries(M.sections(v.state).filter((s) => s.kind === 'chapter').map((s) => [s.n, M.bodyOf(v.state, s)]));
  }, t.MS); return p;
}
const saved = (p) => p.waitForFunction(() => draft.settled(), null, { timeout: 8000 });

await Promise.all([
  t.runner.check('what is typed is in the archive a moment later, and only that chapter’s file is written', async () => {
    const a = await t.archive(), was = fs.statSync(a.file(1)).mtimeMs, p = await open(a); equal(await p.evaluate(() => texts()[2]), 'First.\n\nSecond.\n\n***\n\nThird.', 'the empty line a file ends with is not shown'); await p.evaluate(() => type(2, 'Zeroth. ')); await saved(p);
    equal(a.files(), { '01': 'The lorries came down before light.\n\nNobody spoke.', '02': 'Zeroth. First.\n\nSecond.\n\n***\n\nThird.\n', '03': 'Windows line.\r\n\r\nAnother.\r\n' }, 'the files'); equal(fs.statSync(a.file(1)).mtimeMs, was, 'the first chapter was not written');
    await p.evaluate(() => type(3, 'X\n\n')); await saved(p); equal(a.files()['03'], 'X\r\n\r\nWindows line.\r\n\r\nAnother.\r\n', 'its own line ends'); equal(await p.evaluate(() => Object.keys(localStorage).filter((k) => k !== 'alexandria.token')), [], 'nothing left behind');
  }),
  t.runner.check('no server: it says so, keeps the words through a closed window, and saves them next time', async () => {
    const a = await t.archive(), c = await t.context(); let p = await open(a, c); await p.route('**/draft', (r) => r.abort()); await p.evaluate(() => type(1, 'Kept. ')); await p.waitForFunction(() => said.length);
    ok((await p.evaluate(() => said[0])).includes('kept in this window'), 'says so'); await p.evaluate(() => type(1, 'More. ')); await p.close(); ok(a.files()['01'].startsWith('The lorries'), 'not saved');
    p = await open(a, c); ok((await p.evaluate(() => texts()[1])).startsWith('More. Kept. The'), 'there again'); await saved(p); ok(a.files()['01'].startsWith('More. Kept. The'), 'saved'); equal(await p.evaluate(() => other.length), 0, 'nothing to settle');
    await p.evaluate(() => { K.undo(v); K.undo(v); }); await saved(p); ok(a.files()['01'].startsWith('The lorries'), 'and undone after it');
  }),
  t.runner.check('a chapter changed elsewhere: taken when you had not touched it, both kept when you had', async () => {
    const a = await t.archive(), p = await open(a); fs.writeFileSync(a.file(1), 'Changed by another program.'); await p.evaluate(() => type(2, 'Mine. ')); await saved(p);
    await p.waitForFunction(() => texts()[1] === 'Changed by another program.'); equal(await p.evaluate(() => other.length), 0, 'no question'); await p.evaluate(() => K.undo(v)); equal(await p.evaluate(() => texts()[1]), 'Changed by another program.', 'undo is about your words only');
    fs.writeFileSync(a.file(2), 'Theirs.'); await p.evaluate(() => type(2, 'Again mine. ')); await saved(p); ok(a.files()['02'].startsWith('Again mine. '), 'yours stands');
    const v = (await a.api('GET', `/api/manuscripts/${t.MS}/versions`)).find((x) => x.name === 'Changed elsewhere'); equal((await a.api('GET', `/api/manuscripts/${t.MS}/versions/${v.id}`)).texts['02'].text, 'Theirs.', 'theirs is a version'); equal(await p.evaluate(() => other.map((x) => x.chapters)), [[2]], 'and it says so');
  }),
  t.runner.check('words kept in the browser meet a chapter changed meanwhile: both are kept', async () => {
    const a = await t.archive(), c = await t.context(); let p = await open(a, c); await p.route('**/draft', (r) => r.abort()); await p.evaluate(() => type(1, 'Mine. ')); await p.waitForFunction(() => said.length); await p.close(); fs.writeFileSync(a.file(1), 'Theirs.');
    p = await open(a, c); await saved(p); ok(a.files()['01'].startsWith('Mine. The lorries'), 'yours'); const v = (await a.api('GET', `/api/manuscripts/${t.MS}/versions`)).find((x) => x.name === 'Changed elsewhere'); equal((await a.api('GET', `/api/manuscripts/${t.MS}/versions/${v.id}`)).texts['01'].text, 'Theirs.', 'theirs');
  }),
  t.runner.check('chapters added, moved, named, split and removed are kept as such, and undo reaches the files', async () => {
    const a = await t.archive(), p = await open(a), order = () => a.meta().chapters.map((c) => [c.n, c.title]);
    await p.evaluate(() => { v.dispatch(M.move(v.state, 3, 1)); v.dispatch(M.add(v.state, 3, 'chapter', draft.newN(), 'New')); type(4, 'Words.'); draft.tell(4, { summary: 'They cross.', target: 900 }); }); await saved(p);
    equal(order(), [[3, 'Sea'], [1, 'The Weighbridge'], [2, 'Toll'], [4, 'New']], 'order'); const c = a.meta().chapters[3]; equal([c.summary, c.target, a.files()['04']], ['They cross.', 900, 'Words.'], 'the new one');
    await p.evaluate(() => v.dispatch(M.remove(v.state, 2))); await saved(p); equal([order().length, Object.keys(a.files())], [3, ['02', '03', '04']], 'removed'); await p.evaluate(() => K.undo(v)); await saved(p); ok(a.files()['01']?.startsWith('The lorries'), 'brought back by undo'); equal(order().length, 4, 'in its place');
  }),
  t.runner.check('the undo history comes back after closing, and is dropped when the text is another one', async () => {
    const a = await t.archive(), c = await t.context(); let p = await open(a, c); await p.evaluate(() => type(1, 'One. ')); await p.evaluate(() => draft.close()); await p.close();
    p = await open(a, c); await p.evaluate(() => { while (K.undo(v)); }); ok((await p.evaluate(() => texts()[1])).startsWith('The lorries'), 'undone'); await p.evaluate(() => K.redo(v)); await p.evaluate(() => draft.close()); await p.close(); fs.writeFileSync(a.file(1), 'Other words.');
    p = await open(a, c); equal(await p.evaluate(() => [K.undo(v), texts()[1]]), [false, 'Other words.'], 'nothing to undo');
  }),
  t.runner.check('two windows: what one writes reaches the other', async () => {
    const a = await t.archive(), p = await open(a), q = await open(a); await p.evaluate(() => type(1, 'First window. ')); await saved(p); await q.evaluate(() => draft.check(true)); ok((await q.evaluate(() => texts()[1])).startsWith('First window. '), 'there');
    await p.evaluate(() => { v.dispatch(M.add(v.state, 3, 'chapter', draft.newN(), 'Added')); type(4, 'In the first.'); }); await saved(p); await q.evaluate(() => type(2, 'Second window. ')); await saved(q); equal(a.meta().chapters.length, 4, 'the added chapter stands'); equal(a.files()['04'], 'In the first.', 'with its words');
  }),
]);
await t.finish();
