// Keeping a manuscript: what was typed reaches the archive, or stays in the browser until it can; a chapter changed
// somewhere else is never lost; the undo history outlives the window. The real server, without the rest of the app.
import fs from 'node:fs';
import { openStudio, equal, ok } from './helpers/studio.mjs';

const t = await openStudio();
// Opens the manuscript with the editor and nothing else around it.
async function open(a, ctx) {
  const p = t.watch(await (ctx || await t.context()).newPage()); await p.goto(a.base + '/ui/css/scale.css');
  await p.evaluate(async (id) => {
    window.D = await import('/ui/studio/draft.js'); window.M = await import('/ui/studio/text.js'); window.E = await import('/ui/studio/editor.js'); window.K = await import('/ui/vendor/codemirror/commands.js'); document.body.innerHTML = '<div id="d"></div>'; window.said = []; window.other = []; window.copies = 0;
    const api = async (method, url, body) => { const r = await fetch(url, { method, headers: { 'content-type': 'application/json', 'x-alexandria-token': localStorage.getItem('alexandria.token') }, body: body && JSON.stringify(body) }).catch(() => { throw Object.assign(new Error('no server'), { offline: true }); }), data = await r.json(); if (!r.ok) throw Object.assign(new Error(data.error), { status: r.status, data }); return data; };
    window.api = api; window.draft = await D.openDraft(id, { api, local: localStorage, apply: (s) => window.v.dispatch(s), onTrouble: (x) => said.push(x), onOutside: (x) => other.push(x), onKept: () => copies++ });
    window.ed = E.makeEditor({ parent: document.getElementById('d'), doc: draft.doc, undo: draft.undo, onChange: (u) => draft.changed(u) }); window.v = ed.view; await draft.start(v.state);
    window.type = (n, s) => { const at = M.sectionOf(v.state, 'chapter', n).body; v.dispatch({ changes: { from: at, insert: s }, selection: { anchor: at + s.length }, userEvent: 'input.type' }); };
    window.texts = () => Object.fromEntries(M.sections(v.state).filter((s) => s.kind === 'chapter').map((s) => [s.n, M.bodyOf(v.state, s)]));
  }, t.MS); return p;
}
const until = async (fn, what) => { for (const end = Date.now() + 10000; Date.now() < end; await new Promise((r) => setTimeout(r, 50))) if (await fn()) return; throw new Error("never: " + what); };
// No save leaves these windows, not even as they close (a request that is only stopped on its way may slip through then).
const shut = (...pages) => Promise.all(pages.map((p) => p.evaluate(() => { const real = window.fetch; window.letGo = () => { window.fetch = real; }; window.fetch = (u, o) => o?.method === 'PUT' && u.endsWith('/draft') ? Promise.reject(new TypeError('no')) : real(u, o); })));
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
  t.runner.check('a manuscript you left never takes the copy of what you wrote after coming back', async () => {
    for (const status of [200, 500]) {
      const a = await t.archive(), p = await open(a); let free, held = 0; const wait = new Promise((r) => { free = r; }); await p.route('**/draft', async (r) => { if (r.request().method() !== 'PUT') return r.continue(); if (held++) return; await wait; return status === 200 ? r.continue() : r.fulfill({ status, contentType: 'application/json', body: '{"error":"no"}' }); });
      await p.evaluate(() => type(1, 'Left. ')); await until(() => held, 'a save on its way');
      await p.evaluate(async (id) => { window.gone = draft.close(); const api = async (m, u, body) => { const r = await fetch(u, { method: m, headers: { 'content-type': 'application/json', 'x-alexandria-token': localStorage.getItem('alexandria.token') }, body: body && JSON.stringify(body) }), d = await r.json(); if (!r.ok) throw Object.assign(new Error(d.error), { status: r.status, data: d }); return d; }; window.draft = await D.openDraft(id, { api, local: localStorage, apply: (s) => window.v.dispatch(s) }); document.getElementById('d').replaceChildren(); window.ed = E.makeEditor({ parent: document.getElementById('d'), doc: draft.doc, undo: draft.undo, onChange: (u) => draft.changed(u) }); window.v = ed.view; await draft.start(v.state); type(1, 'Back. '); }, t.MS);
      const copy = () => p.evaluate(() => Object.entries(localStorage).find(([k]) => k.startsWith('alexandria.unsaved.'))?.[1] || ''); await until(async () => (await copy()).includes('Back. Left. '), 'the newer words are kept'); free(); await p.evaluate(() => gone); ok((await copy()).includes('Back. Left. '), 'and stay, after ' + status); await p.close();
    }
  }),
  t.runner.check('it says why, and when this browser has no room for the words either', async () => {
    const a = await t.archive(), p = await open(a); await p.route('**/draft', (r) => r.fulfill({ status: 507, contentType: 'application/json', body: '{"error":"Disk is full."}' })); await p.evaluate(() => type(1, 'Kept. ')); await p.waitForFunction(() => /disk is full. Your words are kept in this window/.test(said.at(-1)));
    await p.evaluate(() => { const put = Storage.prototype.setItem; window.room = () => { Storage.prototype.setItem = put; }; Storage.prototype.setItem = () => { throw new DOMException('full', 'QuotaExceededError'); }; type(1, 'More. '); }); await p.waitForFunction(() => /disk is full. Keep this window open/.test(said.at(-1)));
    equal(await p.evaluate(() => !dispatchEvent(new Event('beforeunload', { cancelable: true }))), true, 'closing asks first'); await p.unroute('**/draft'); await p.evaluate(() => { room(); return draft.save(); }); await saved(p); ok(a.files()['01'].startsWith('More. Kept. The'), 'saved'); equal(await p.evaluate(() => dispatchEvent(new Event('beforeunload', { cancelable: true }))), true, 'and then it does not');
  }),
  t.runner.check('a chapter changed elsewhere: taken when you had not touched it, both kept when you had', async () => {
    const a = await t.archive(), p = await open(a); fs.writeFileSync(a.file(1), 'Changed by another program.'); await p.evaluate(() => type(2, 'Mine. ')); await saved(p);
    await p.waitForFunction(() => texts()[1] === 'Changed by another program.'); equal(await p.evaluate(() => other.length), 0, 'no question'); await p.evaluate(() => K.undo(v)); equal(await p.evaluate(() => texts()[1]), 'Changed by another program.', 'undo is about your words only');
    fs.writeFileSync(a.file(2), 'Theirs.'); await p.evaluate(() => type(2, 'Again mine. ')); await saved(p); ok(a.files()['02'].startsWith('Again mine. '), 'yours stands');
    const v = (await a.api('GET', `/api/manuscripts/${t.MS}/versions`)).find((x) => x.name === 'Changed elsewhere'); equal((await a.api('GET', `/api/manuscripts/${t.MS}/versions/${v.id}`)).texts['02'].text, 'Theirs.', 'theirs is a version'); equal(await p.evaluate(() => other.map((x) => x.chapters)), [[2]], 'and it says so');
  }),
  t.runner.check('words kept in the browser meet a chapter changed meanwhile: both are kept', async () => {
    const a = await t.archive(), c = await t.context(); let p = await open(a, c); await p.route('**/draft', (r) => r.abort()); await p.evaluate(() => type(1, 'Mine. ')); await p.waitForFunction(() => said.length); await p.close(); fs.writeFileSync(a.file(1), 'Theirs.');
    p = await open(a, c); await saved(p); ok(a.files()['01'].startsWith('Mine. The lorries'), 'yours'); const all = (await a.api('GET', `/api/manuscripts/${t.MS}/versions`)).filter((x) => x.name === 'Changed elsewhere'), texts = await Promise.all(all.map(async (v) => (await a.api('GET', `/api/manuscripts/${t.MS}/versions/${v.id}`)).texts['01'].text)); ok(texts.includes('Theirs.'), 'theirs: ' + texts);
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
  t.runner.check('undo goes back through a day of writing, to the chapter you moved in the morning, also after closing', async () => {
    const a = await t.archive(), c = await t.context(); let p = await open(a, c); const was = await p.evaluate(() => v.state.doc.toString());
    const size = await p.evaluate(async () => { v.dispatch(M.move(v.state, 1, 3)); window.moved = v.state.doc.toString(); for (let i = 0; i < 900; i++) v.dispatch({ changes: { from: v.state.doc.length, insert: ' word' + i }, userEvent: 'input.type', annotations: K.isolateHistory.of('full') }); return JSON.stringify(E.packUndo(v.state)).length; });
    ok(size < 4e5, `900 steps take ${size} characters`); await saved(p); await p.evaluate(() => draft.close()); await p.close(); p = await open(a, c);
    equal(await p.evaluate(() => { let n = 0; while (K.undo(v)) n++; return n; }), 901, 'steps'); equal(await p.evaluate(() => v.state.doc.toString()), was, 'as it was in the morning');
  }),
  t.runner.check('as a window closes the words are kept before their undo history', async () => {
    const a = await t.archive(), p = await open(a); await shut(p);
    const kept = await p.evaluate(() => { type(1, 'Last. '); const out = [], set = Storage.prototype.setItem; Storage.prototype.setItem = function (k, x) { if (x.includes('"texts"')) { const it = JSON.parse(x); out.push([!!it.undo, it.texts['01']?.slice(0, 5)]); } return set.call(this, k, x); }; dispatchEvent(new Event('pagehide')); Storage.prototype.setItem = set; return out; });
    equal(kept.slice(0, 2), [[false, 'Last.'], [true, 'Last.']], 'in this order');
  }),
  t.runner.check('the last words before a window closes take the undo history with them, for any window', async () => {
    const a = await t.archive(); let p = await open(a); await p.evaluate(() => type(1, 'One. ')); await saved(p); equal(await p.evaluate(() => draft.last()), true, 'saved'); await p.close();
    p = await open(a, await t.context()); ok(await p.evaluate(() => K.undo(v)), 'there is something to undo'); ok((await p.evaluate(() => texts()[1])).startsWith('The lorries'), 'undone');
  }),
  t.runner.check('a name the archive would not take is kept too, and the desktop app is told', async () => {
    const a = await t.archive(), c = await t.context(); let p = await open(a, c); await p.route('**/draft', (r) => r.abort()); await p.evaluate(() => { v.dispatch(M.rename(v.state, 2, 'The Toll House')); v.dispatch(M.move(v.state, 3, 1)); }); await p.waitForFunction(() => said.length); ok(await p.evaluate(() => copies > 0), 'told'); equal(await p.evaluate(() => draft.last()), false, 'not saved'); await p.close();
    p = await open(a, c); await saved(p); equal(a.meta().chapters.map((x) => x.title), ['Sea', 'The Weighbridge', 'The Toll House'], 'named and ordered');
  }),
  t.runner.check('a window closed with everything saved does not bring old names back over newer ones', async () => {
    const a = await t.archive(), c = await t.context(); let p = await open(a, c); await p.evaluate(() => type(1, 'One. ')); await saved(p); const [key, kept] = await p.evaluate(() => { dispatchEvent(new Event('pagehide')); return Object.entries(localStorage).find(([k]) => k.startsWith('alexandria.unsaved.')) || []; }); ok(kept, 'its history is kept here'); await p.close();
    const q = await open(a, await t.context()); await q.evaluate(() => v.dispatch(M.rename(v.state, 1, 'Renamed elsewhere'))); await saved(q); await q.close(); p = await c.newPage(); await p.goto(a.base + '/ui/css/scale.css'); await p.evaluate(([key, kept]) => localStorage.setItem(key, kept), [key, kept]); await p.close(); p = await open(a, c); equal(await p.evaluate(() => M.sections(v.state)[1].title), 'Renamed elsewhere', 'the newer name'); await p.evaluate(() => type(1, 'Two. ')); await saved(p); equal(a.meta().chapters[0].title, 'Renamed elsewhere', 'in the archive too');
  }),
  t.runner.check('while their text cannot be kept, yours does not take its place', async () => {
    const a = await t.archive(), c = await t.context(), versions = '**/versions', theirs = async () => (await a.api('GET', `/api/manuscripts/${t.MS}/versions`)).filter((x) => x.name === 'Changed elsewhere').length; let p = await open(a, c);
    await p.route(versions, (r) => r.request().method() === 'POST' ? r.abort() : r.continue()); fs.writeFileSync(a.file(2), 'Theirs.'); await p.evaluate(() => type(2, 'Mine. ')); await p.waitForFunction(() => said.length); equal(a.files()['02'], 'Theirs.', 'theirs stands'); await p.unroute(versions); await saved(p); ok(a.files()['02'].startsWith('Mine. '), 'then yours'); equal(await theirs(), 1, 'and theirs is a version');
    await p.route('**/draft', (r) => r.abort()); await p.evaluate(() => { said.length = 0; type(1, 'Mine. '); }); await p.waitForFunction(() => said.some(Boolean)); await p.close(); fs.writeFileSync(a.file(1), 'Theirs too.');
    p = await c.newPage(); await p.close(); let refusing = true; await c.route(versions, (r) => refusing && r.request().method() === 'POST' ? r.abort() : r.continue()); p = await open(a, c); await p.waitForFunction(() => said.length); equal(a.files()['01'], 'Theirs too.', 'the same after the window was closed'); refusing = false; await saved(p); ok(a.files()['01'].startsWith('Mine. '), 'then yours'); equal(await theirs(), 2, 'both are there');
  }),
  t.runner.check('an answer that comes after your own save does not take your newest words off the page', async () => {
    const a = await t.archive(), p = await open(a); let free, held = 0; const wait = new Promise((r) => { free = r; });
    await p.route('**/draft', async (r) => { if (r.request().method() !== 'GET' || held++) return r.continue(); const old = await r.fetch(); await wait; return r.fulfill({ response: old }); });
    fs.writeFileSync(a.file(2), 'Theirs.'); await p.evaluate(() => { window.asked = draft.check(true); }); await until(() => held, 'the question'); await p.evaluate(() => { type(1, 'Newest. '); draft.patch({ title: 'A new title' }); }); await saved(p); await until(() => a.meta().title === 'A new title', 'the title');
    free(); await p.evaluate(() => asked); equal(await p.evaluate(() => [texts()[1].slice(0, 8), texts()[2], draft.meta.title]), ['Newest. ', 'Theirs.', 'A new title'], 'the page'); await p.evaluate(() => type(1, 'More. ')); await saved(p); ok(a.files()['01'].startsWith('More. Newest. The'), 'the file'); equal(held > 1, true, 'asked again');
    }),
  t.runner.check('the days of writing: what is typed is yours; a long paste, a quotation and an agent’s words are told apart, also after a closed window', async () => {
    const a = await t.archive(), c = await t.context(); let p = await open(a, c); const many = (n, w) => Array.from({ length: n }, (_, i) => w + i).join(' ');
    const put = (text, userEvent) => p.evaluate(([text, userEvent]) => { const at = M.sectionOf(v.state, 'chapter', 1).body; v.dispatch({ changes: { from: at, insert: text }, userEvent }); }, [text, userEvent]), day = async () => { const { days } = await a.api('GET', `/api/manuscripts/${t.MS}/days`), { written, out, came } = days[0]; return { written, out, came }; };
    await put(many(7, 'typed') + ' ', 'input.type'); await saved(p); await put(many(300, 'long') + '\n\n', 'input.paste'); await saved(p); await put(many(9, 'short') + '\n\n', 'input.paste'); await put('> ' + many(11, 'cited') + '\n\n', 'input.quote'); await saved(p); equal(await day(), { written: 16, out: 0, came: { pasted: 300, quoted: 11 } }, 'by hand and whole');
    const all = () => p.evaluate(() => { const s = M.sectionOf(v.state, 'chapter', 1); return v.state.sliceDoc(s.body, s.end); }), own = many(300, 'own') + '\n\n', out = (n = own.length) => p.evaluate((n) => { const at = M.sectionOf(v.state, 'chapter', 1).body; v.dispatch({ changes: { from: at, to: at + n }, userEvent: 'delete.cut' }); }, n); await put(own, 'input.type'); await saved(p); await out(); await saved(p); equal((await day()).written, 16); await put(own, 'input.paste'); await saved(p); equal(await day(), { written: 316, out: 0, came: { pasted: 300, quoted: 11 } }, 'cut in one save and put back in another');
    const was = await all(); await put('Then. ', 'input.type'); await saved(p); await p.evaluate((was) => { const s = M.sectionOf(v.state, 'chapter', 1); v.dispatch({ changes: { from: s.body, to: s.end, insert: was }, userEvent: 'structure.kept' }); }, was); const after = many(20, 'after') + ' '; await put(after, 'input.type'); await saved(p); equal(await day(), { written: 336, out: 0, came: { pasted: 300, quoted: 11 } }, 'typed right after a version came back'); await out(after.length + own.length); await saved(p); equal((await day()).written, 16);
    await p.route('**/draft', (r) => r.abort()); await put(many(4, 'agent') + ' ', 'suggestion.take'); await p.waitForFunction(() => said.length); await p.close(); p = await open(a, c); await saved(p); equal(await day(), { written: 16, out: 0, came: { pasted: 300, quoted: 11, suggested: 4 } }, 'and what waited in the browser');
  }),
  t.runner.check('a window that closes with everything saved leaves the words of another alone', async () => {
    const a = await t.archive(), c = await t.context(), p = await open(a, c), q = await open(a, c); await p.evaluate(() => type(3, 'Saved. ')); await saved(p);
    await shut(q); await q.evaluate(() => type(1, 'Not yet. ')); await q.waitForFunction(() => said.length);
    await p.evaluate(() => dispatchEvent(new Event('pagehide'))); await p.evaluate(() => draft.close()); await p.close(); ok((await q.evaluate(() => JSON.stringify({ ...localStorage }))).includes('Not yet. '), 'still there'); await q.close();
    const r = await open(a, c); await saved(r); ok(a.files()['01'].startsWith('Not yet. '), 'and saved by the next'); ok(a.files()['03'].startsWith('Saved. '), 'with what was there');
  }),
  t.runner.check('a name, a purpose and a place that one closed window had changed stand beside what the other wrote; the last word written is the one that stands', async () => {
    const a = await t.archive(), c = await t.context(), p = await open(a, c), q = await open(a, c); await shut(p, q);
    await p.evaluate(() => { v.dispatch(M.rename(v.state, M.sectionOf(v.state, 'chapter', 2).i, 'The Toll House')); draft.tell(1, { summary: 'They arrive.' }); v.dispatch(M.move(v.state, M.sectionOf(v.state, 'chapter', 3).i, 1)); type(1, 'Older. '); }); await p.waitForFunction(() => said.length);
    await q.evaluate(() => type(1, 'Newer. ')); await q.waitForFunction(() => said.length); await q.close(); await p.evaluate(() => draft.save()); await p.close(); equal([a.files()['01'].slice(0, 11), a.meta().chapters[1].title], ['The lorries', 'Toll'], 'the archive has heard of neither');
    const r = await open(a, c); await saved(r); const m = a.meta(), at = (n) => m.chapters.find((x) => x.n === n); equal([m.chapters.map((x) => x.n), at(2).title, at(1).summary], [[3, 1, 2], 'The Toll House', 'They arrive.'], 'what the first had changed'); ok(a.files()['01'].startsWith('Newer. '), 'the last word: ' + a.files()['01']);
    const all = (await a.api('GET', `/api/manuscripts/${t.MS}/versions`)).filter((x) => x.name === 'Changed elsewhere'); equal(all.length, 1, 'the other text is a version'); equal(await r.evaluate(() => Object.keys(localStorage).filter((k) => k.startsWith('alexandria.unsaved.') && !JSON.parse(localStorage[k]).clean)), [], 'nothing is left behind');
  }),
  t.runner.check('a name and a purpose that a closed window had changed stay, though the other stays open with words of its own', async () => {
    const a = await t.archive(), c = await t.context(), p = await open(a, c), q = await open(a, c); await shut(p, q);
    await p.evaluate(() => { draft.tell(1, { summary: 'My own summary.' }); v.dispatch(M.rename(v.state, M.sectionOf(v.state, 'chapter', 2).i, 'The Toll House')); }); await p.waitForFunction(() => said.length); await q.evaluate(() => type(3, 'Of the one that stays. ')); await q.waitForFunction(() => said.length); await p.close();
    await q.evaluate(() => letGo()); await until(() => q.evaluate(async () => { const { sendLeft } = await import('/ui/studio/unsent.js'); for (const k of Object.keys(localStorage).filter((x) => x.startsWith('alexandria.unsaved.'))) if ((await sendLeft(k, { api, local: localStorage })).how === 'sent') return true; }), 'what the closed one left is sent, as the bar does');
    await q.evaluate(() => draft.save()); await saved(q); await q.evaluate(() => draft.check(true)); const m = a.meta(), at = (n) => m.chapters.find((x) => x.n === n); equal([at(1).summary, at(2).title, a.files()['03'].slice(0, 23)], ['My own summary.', 'The Toll House', 'Of the one that stays. '], 'in the archive');
    equal(await q.evaluate(() => [draft.more.get(1).summary, M.sectionOf(v.state, 'chapter', 2).title, other.length]), ['My own summary.', 'The Toll House', 0], 'and here');
  }),
  t.runner.check('two open windows change names, order and purposes: all of it stands, and of two names for one the other is in a version', async () => {
    const a = await t.archive(), p = await open(a), q = await open(a), name = (x, n, to) => x.evaluate(([n, to]) => v.dispatch(M.rename(v.state, M.sectionOf(v.state, 'chapter', n).i, to)), [n, to]), list = (x) => x.evaluate(() => M.sections(v.state).map((s) => (s.kind === 'part' ? 'p' : '') + s.n + ' ' + s.title)), versions = async () => (await a.api('GET', `/api/manuscripts/${t.MS}/versions`)).filter((x) => x.name === 'Changed elsewhere');
    await name(p, 2, 'The Toll House'); await p.evaluate(() => { v.dispatch(M.move(v.state, M.sectionOf(v.state, 'chapter', 3).i, 1)); type(1, 'First window. '); }); await saved(p);
    await q.evaluate(() => { draft.tell(2, { summary: 'They pay.' }); v.dispatch(M.add(v.state, M.sectionOf(v.state, 'chapter', 3).i, 'chapter', draft.newN(), 'Added')); type(4, 'New words. '); type(2, 'Second window. '); }); await saved(q);
    const m = a.meta(), at = (n) => m.chapters.find((x) => x.n === n); equal([m.chapters.map((x) => x.n), at(2).title, at(2).summary, at(4).title], [[3, 4, 1, 2], 'The Toll House', 'They pay.', 'Added'], 'what both had changed: the added one behind the one it follows'); equal(['01', '02', '04'].map((k) => a.files()[k].slice(0, 9)), ['First win', 'Second wi', 'New words'], 'and their words');
    equal((await versions()).length, 0, 'nothing met'); equal(await q.evaluate(() => { const s = M.section(v.state, M.indexAt(v.state, v.state.selection.main.head)); return [s.n, v.state.selection.main.head - s.body]; }), [2, 15], 'the caret stays where you write'); await p.evaluate(() => draft.check(true)); equal(await list(p), await list(q), 'the same in both');
    await name(p, 1, 'Mine'); await saved(p); await name(q, 1, 'Yours'); await saved(q); equal(a.meta().chapters.find((x) => x.n === 1).title, 'Yours', 'the last one stands'); equal([(await versions()).length, await q.evaluate(() => other)], [1, [{ chapters: [1] }]], 'the other is told and kept'); equal((await a.api('GET', `/api/manuscripts/${t.MS}/versions/${(await versions())[0].id}`)).order.find((x) => x.n === 1).title, 'Mine', 'in the version');
    await p.evaluate(() => draft.check(true)); await p.evaluate(() => v.dispatch(M.remove(v.state, M.sectionOf(v.state, 'chapter', 4).i))); await saved(p); await q.evaluate(() => draft.tell(4, { summary: 'It matters.' })); await saved(q); equal([a.meta().chapters.find((x) => x.n === 4)?.summary, a.files()['04']], ['It matters.', 'New words. '], 'a chapter removed in one, and given a purpose in the other, stays');
  }),
  t.runner.check('opened again while the disk is full: a purpose that was saved elsewhere is in a version before yours takes its place', async () => {
    const a = await t.archive(), c = await t.context(), p = await open(a, c), q = await open(a, c); await shut(q); await q.evaluate(() => draft.tell(2, { summary: 'Of the second.' })); await q.waitForFunction(() => said.length); await p.evaluate(() => draft.tell(2, { summary: 'Of the first, saved.' })); await saved(p); await q.close(); await p.close();
    let full = true; await c.route('**/api/manuscripts/**', (r) => full && r.request().method() !== 'GET' ? r.fulfill({ status: 507, json: { error: 'Disk is full.' } }) : r.continue()); const r = await open(a, c); await r.waitForFunction(() => said.length); full = false; await r.evaluate(() => draft.save()); await saved(r);
    equal(a.meta().chapters.find((x) => x.n === 2).summary, 'Of the second.', 'yours'); const all = (await a.api('GET', `/api/manuscripts/${t.MS}/versions`)).filter((x) => x.name === 'Changed elsewhere'); equal(all.length, 1, 'a version'); equal((await a.api('GET', `/api/manuscripts/${t.MS}/versions/${all[0].id}`)).order.find((x) => x.n === 2).summary, 'Of the first, saved.', 'with the other');
  }),
  t.runner.check('the Studio left before what another window changed has met it: a name, a chapter and words there stay', async () => {
    const a = await t.archive(), p = await open(a), q = await open(a); await p.evaluate(() => { v.dispatch(M.rename(v.state, M.sectionOf(v.state, 'chapter', 2).i, 'The Toll House')); v.dispatch(M.add(v.state, M.sectionOf(v.state, 'chapter', 3).i, 'chapter', draft.newN(), 'Harbour')); type(4, 'Boats. '); type(1, 'First window. '); type(3, 'Theirs. '); }); await saved(p);
    // As the page leaves: the words are on their way, and the editor is gone at once.
    const ok = await q.evaluate(async () => { type(3, 'Yours. '); const left = draft.close(); ed.destroy(); return left; }), m = a.meta(); equal([ok, m.chapters.map((x) => x.n + ' ' + x.title)], [true, ['1 The Weighbridge', '2 The Toll House', '3 Sea', '4 Harbour']], 'the names');
    equal(['01', '03', '04'].map((k) => a.files()[k].slice(0, 7)), ['First w', 'Yours. ', 'Boats. '], 'the words'); const all = (await a.api('GET', `/api/manuscripts/${t.MS}/versions`)).filter((x) => x.name === 'Changed elsewhere'); equal(all.length, 1, 'of two texts for one chapter the other is a version');
    equal(await q.evaluate(() => Object.keys(localStorage).filter((k) => k.startsWith('alexandria.unsaved.') && !JSON.parse(localStorage[k]).clean)), [], 'nothing is left behind');
  }),
  t.runner.check('the Studio left while it looks for changes: they are not taken back when you come again', async () => {
    const a = await t.archive(), p = await open(a), q = await open(a); await p.evaluate(() => { v.dispatch(M.rename(v.state, M.sectionOf(v.state, 'chapter', 2).i, 'The Toll House')); }); await saved(p);
    await q.evaluate(async () => { const looks = draft.check(true), left = draft.close(); ed.destroy(); await looks; await left; }); const r = await open(a, q.context()); await r.evaluate(() => type(1, 'Again. ')); await saved(r); equal(a.meta().chapters[1].title, 'The Toll House', 'the name');
  }),
  t.runner.check('two windows: what one writes reaches the other', async () => {
    const a = await t.archive(), p = await open(a), q = await open(a); await p.evaluate(() => type(1, 'First window. ')); await saved(p); await q.evaluate(() => draft.check(true)); ok((await q.evaluate(() => texts()[1])).startsWith('First window. '), 'there');
    await p.evaluate(() => { v.dispatch(M.add(v.state, 3, 'chapter', draft.newN(), 'Added')); type(4, 'In the first.'); }); await saved(p); await q.evaluate(() => type(2, 'Second window. ')); await saved(q); equal(a.meta().chapters.length, 4, 'the added chapter stands'); equal(a.files()['04'], 'In the first.', 'with its words');
  }),
]);
// Alone: a new archive signs every open context in, which fails for one with a crashed page.
await t.runner.check('two windows write in one manuscript while the archive is away: neither takes the other’s words, and both arrive', async () => {
    const a = await t.archive(), c = await t.context(), p = await open(a, c), q = await open(a, c); await shut(p, q);
    const there = (x) => x.evaluate(() => Object.entries(localStorage).filter(([k]) => k.startsWith('alexandria.unsaved.')).map(([, v]) => v).join(' ')), both = async (x, ...all) => until(async () => { const s = await there(x); return all.every((w) => s.includes(w)); }, 'the words of both: ' + all);
    await p.evaluate(() => type(1, 'From the first. ')); await q.evaluate(() => type(1, 'From the second. ')); await both(q, 'From the first. ', 'From the second. '); await p.evaluate(() => type(2, 'And more. ')); await both(q, 'And more. ', 'From the second. ');
    await q.evaluate(() => dispatchEvent(new Event('pagehide'))); await both(p, 'And more. ', 'From the first. ', 'From the second. ');
    const cdp = await c.newCDPSession(p); cdp.send('Page.crash').catch(() => {}); await p.waitForEvent('crash'); await q.close(); equal(a.files()['01'], 'The lorries came down before light.\n\nNobody spoke.', 'the archive has heard of neither');
    const r = await open(a, c); await saved(r); const files = a.files(), all = await Promise.all((await a.api('GET', `/api/manuscripts/${t.MS}/versions`)).map(async (v) => (await a.api('GET', `/api/manuscripts/${t.MS}/versions/${v.id}`)).texts['01'].text));
    for (const w of ['From the first. ', 'From the second. ']) ok(files['01'].startsWith(w) || all.some((x) => x.startsWith(w)), w + 'is gone: ' + JSON.stringify([files, all])); ok(files['02'].startsWith('And more. '), 'and the other chapter'); equal(await r.evaluate(() => Object.keys(localStorage).filter((k) => k.startsWith('alexandria.unsaved.') && !JSON.parse(localStorage[k]).clean)), [], 'nothing is left behind');
  });
await t.finish();
