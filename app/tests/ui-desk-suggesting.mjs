// An agent's edits in the running app: drawn over the text, taken or left one at a time or all, with one undo; and never
// put where your own words have changed meanwhile. Every check has its own archive.
import fs from 'node:fs';
import path from 'node:path';
import { readLineMap } from '../ui/desk/carry.js';
import { anchor } from '../ui/desk/passage.js';
import { openStudio, equal, ok } from './helpers/studio.mjs';

const t = await openStudio(), { check } = t.runner, TEXT = 'The lorries came down very slowly before light.\n\nHe goes home. She waits there. Nobody spoke.', SECOND = 'It is late, and he goes out.';
const make = (n, id, text, words, instead, more = {}) => ({ id, agent: 'claude', date: '2026-12-22T09:00:00.000Z', asked: 'tighten this', chapter: n, kind: 'wordy', why: '', state: 'open', ...anchor(text, text.indexOf(words), text.indexOf(words) + words.length), instead, ...more });
const writeMaps = (a, list) => {
  const maps = {};
  for (const s of list) if (s.tr?.map) { const m = readLineMap(s.tr.map); if (m) maps[s.tr.map] = m; }
  if (Object.keys(maps).length) fs.writeFileSync(path.join(a.at, 'suggestions-maps.json'), JSON.stringify(maps));
};
const THREE = [make(1, 's-0001', TEXT, 'came down very slowly', 'crept down', { why: 'One verb does it.' }), make(1, 's-0002', TEXT, 'goes', 'went', { kind: 'tense' }), make(1, 's-0003', TEXT, 'waits', 'waited', { kind: 'tense' }), make(2, 's-0004', SECOND, 'goes', 'went', { kind: 'tense' })];
async function open(list = THREE, { w = 1280, before } = {}) {
  const a = await t.archive({ title: 'The Salt Road', kind: 'novel', chapters: [{ n: 1, title: 'One', text: TEXT }, { n: 2, title: 'Two', text: SECOND }] }), file = path.join(a.at, 'suggestions.json'); if (list.length) { fs.writeFileSync(file, JSON.stringify(list, null, 2)); writeMaps(a, list); } await before?.(a);
  const c = await t.context({ viewport: { width: w, height: 800 } }), p = t.watch(await c.newPage()), go = async () => { await p.goto(`${a.base}/ui/index.html?theme=mordant&nohint#studio/${t.MS}/01`, { timeout: 45000 }); await p.waitForFunction(() => window.AX?.state.page?.view); await p.evaluate(() => document.fonts.ready); }; await go();
  return { a, p, go, one: () => a.files()['01'], two: () => a.files()['02'], states: () => Object.fromEntries(JSON.parse(fs.readFileSync(file, 'utf8')).map((s) => [s.id, s.state])), kept: () => JSON.parse(fs.readFileSync(file, 'utf8')) };
}
const within = async (what, name) => { for (let i = 0; i < 300; i++) { if (await what()) return; await new Promise((r) => setTimeout(r, 50)); } throw new Error('never: ' + name); };
const put = (p, words, after = 0) => p.evaluate(([words, after]) => { const v = AX.state.page.view, at = v.state.doc.toString().indexOf(words) + after; v.dispatch({ selection: { anchor: at }, scrollIntoView: true }); v.focus(); }, [words, after]);
const seen = (p) => p.evaluate(() => [...document.querySelectorAll('.ed-out, .ed-in')].map((x) => (x.matches('.ed-out') ? '-' : '+') + x.textContent)), here = (p) => p.evaluate(() => document.querySelector('.ed-in.here')?.dataset.id || null);

const checks = [
  () => check('edits stand in the line, signed and with their reason, and nothing of yours changes', async () => {
    const { p, one, two } = await open(); await p.waitForSelector('.ed-in'); equal(await seen(p), ['-came down very slowly', '+crept down', '-goes', '+went', '-waits', '+waited', '-goes', '+went'], 'drawn'); equal(await p.textContent('.sug .gx'), 'One verb does it.', 'the reason'); ok((await p.textContent('.sug .who')).startsWith('Claude'), 'signed'); equal(await p.textContent('.read-foot >> text=/^\\d+ edits?$/'), '4 edits', 'counted'); await p.waitForTimeout(1000); equal([one(), two()], [TEXT, SECOND], 'the chapters');
  }),
  () => check('taken by keyboard, on to the next, and one undo gives back the words and the suggestion', async () => {
    const { p, one, states } = await open(); await p.waitForSelector('.ed-in'); await put(p, 'The lorries'); await p.keyboard.press('Alt+n'); await p.waitForSelector('.sug.here'); ok((await p.textContent('.sug.here')).includes('One verb does it.'), 'the reason'); await p.keyboard.press('Alt+t');
    await within(() => one() === TEXT.replace('came down very slowly', 'crept down'), 'in the file'); equal(await here(p), 's-0002', 'on to the next'); await within(() => states()['s-0001'] === 'taken', 'remembered');
    await p.keyboard.press('Control+z'); await within(() => one() === TEXT, 'yours again'); equal(await here(p), 's-0001', 'and it is offered again'); await within(() => states()['s-0001'] === 'open', 'open again'); await p.keyboard.press('Control+y'); await within(() => one().includes('crept down') && states()['s-0001'] === 'taken', 'and taken again');
  }),
  () => check('nothing is taken, left or gone to behind Days or an older version: the page comes back first', async () => {
    const { p, one } = await open(); await p.waitForSelector('.ed-in'); const covered = () => p.evaluate(() => !!document.querySelector('.desk-days:not([hidden]), .desk-then:not([hidden])')), days = async () => { await p.keyboard.press('Alt+j'); await p.waitForSelector('.desk-days:not([hidden])'); };
    await put(p, 'The lorries'); await days(); await p.keyboard.press('Alt+n'); equal([await covered(), await here(p)], [false, 's-0001'], 'gone to'); await days(); await p.keyboard.press('Alt+t'); equal(await covered(), false, 'taken in sight'); await within(() => one().includes('crept down'), 'taken');
    await days(); await p.keyboard.press('Alt+l'); equal(await covered(), false, 'left in sight'); await p.waitForSelector('.ed-in[data-id=s-0002]', { state: 'detached' });
    await p.keyboard.press('Alt+v'); await p.waitForSelector('.desk-then:not([hidden])'); await p.keyboard.press('Alt+t'); equal(await covered(), false, 'an older version'); await within(() => one().includes('waited'), 'taken too');
    const q = (await open(THREE, { w: 800 })).p; await q.waitForSelector('.ed-in'); await put(q, 'came down', 2); await q.waitForSelector('.desk-dock .sug.here'); const acts = q.locator('.desk-dock .sug-acts >> text=Take'); await q.keyboard.press('Alt+j'); await q.waitForSelector('.desk-days:not([hidden])'); equal(await acts.isVisible(), false, 'in a narrow window it waits behind your days'); await q.keyboard.press('Escape'); await acts.waitFor(); for (const key of ['Alt+v', 'Alt+c']) { await q.keyboard.press(key); await q.waitForSelector('.desk-panel:not([hidden])'); const [a, b] = [await q.locator('.desk-panel:not([hidden])').boundingBox(), await acts.boundingBox()]; ok(b.x >= a.x + a.width && b.x + b.width <= 800, 'beside a panel, not under it, ' + key + ': ' + JSON.stringify([a, b])); await q.keyboard.press('Escape'); await q.waitForFunction(() => !document.querySelector('.desk-panel:not([hidden])')); }
  }),
  () => check('left alone it goes, and an undo brings it back', async () => {
    const { p, one, states } = await open(); await p.click('.ed-in[data-id=s-0002]'); await p.click('.sug-acts >> text=Leave'); await p.waitForSelector('.ed-in[data-id=s-0002]', { state: 'detached' }); await within(() => states()['s-0002'] === 'left', 'left'); equal(one(), TEXT, 'yours'); await p.keyboard.press('Control+z'); await p.waitForSelector('.ed-in[data-id=s-0002]'); await within(() => states()['s-0002'] === 'open', 'open'); equal(one(), TEXT, 'still');
  }),
  () => check('all of one kind through the whole draft, or everything, is one change to undo', async () => {
    const { p, one, two } = await open(); await p.click('.ed-in[data-id=s-0002]'); await p.keyboard.press('Alt+Shift+T'); await within(() => one() === TEXT.replace('goes', 'went').replace('waits', 'waited') && two() === SECOND.replace('goes', 'went'), 'the three of a kind'); equal(await p.locator('.ed-in').count(), 1, 'the other waits'); await p.keyboard.press('Control+z'); await within(() => one() === TEXT && two() === SECOND, 'one undo');
    await p.keyboard.press('Alt+g'); await p.click('.sug-line >> text=Take all'); await within(() => one().includes('crept down') && one().includes('went') && two().includes('went'), 'everything'); equal(await p.locator('.ed-in').count(), 0, 'none left'); await p.keyboard.press('Control+z'); await within(() => one() === TEXT && two() === SECOND, 'one undo again');
  }),
  () => check('words you have changed since are not written over, and it says so', async () => {
    const { p, one } = await open(); await p.waitForSelector('.ed-in'); await put(p, 'came down very', 9); await p.keyboard.type(' the hill'); await p.waitForSelector('.sug.here:has-text("You have changed these words since.")'); equal(await p.locator('.sug.here >> text=Take').count(), 0, 'cannot be taken'); await p.keyboard.press('Alt+t'); await within(() => one() === TEXT.replace('came down', 'came down the hill'), 'only your own words'); const doc = () => p.evaluate(() => AX.state.page.view.state.doc.toString()), yours = await doc();
    await p.keyboard.press('Alt+g'); await p.click('.sug-line >> text=Take all'); await within(() => one().includes('went'), 'the others'); ok(one().includes('came down the hill very slowly'), 'not this one'); await p.keyboard.press('Control+z'); equal(await doc(), yours, 'one undo for all of them');
    for (let i = 0; i < 9 && !(await doc()).includes('came down very'); i++) await p.keyboard.press('Control+z'); await within(() => one() === TEXT, 'as it was'); /* typed slowly, your words are more than one undo */ await p.waitForSelector('.ed-in[data-id=s-0001]');
  }),
  () => check('they wait in the archive, find their words again, and are not put on the same words elsewhere', async () => {
    const { p, go, one, states } = await open(THREE, { before: (a) => fs.writeFileSync(a.file(1), 'A new beginning goes here.\n\n' + TEXT.replace('He goes home', 'They leave')) }); await p.waitForSelector('.ed-in[data-id=s-0001]'); equal(await p.locator('.ed-in[data-id=s-0002]').count(), 0, 'its words are gone'); await p.click('.ed-in[data-id=s-0003]'); await p.keyboard.press('Alt+t'); await within(() => one().includes('She waited there') && states()['s-0003'] === 'taken', 'taken'); await go(); await p.waitForSelector('.ed-in[data-id=s-0001]'); equal(await p.locator('.ed-in[data-id=s-0003]').count(), 0, 'done with');
  }),
  () => check('in a very short chapter whose file ends in empty lines, a fresh one still knows its words', async () => {
    const short = 'He goes.\n\n', { p } = await open([make(2, 's-0001', short, 'goes', 'went', { why: 'It is over.' })], { before: (a) => fs.writeFileSync(a.file(2), short) }); await p.waitForSelector('.ed-in[data-id=s-0001]'); equal(await seen(p), ['-goes', '+went'], 'in the line');
  }),
  () => check('asked for: what, where and whom are sent, and the edits stand in the line as they come', async () => {
    const { p, a, one } = await open([]); const sent = []; await p.route('**/api/agents', (r) => r.fulfill({ json: [{ id: 'claude', installed: true }, { id: 'codex', installed: true }] })); await p.route('**/suggestions/ask', (r) => { sent.push(r.request().postDataJSON()); const say = (e, d) => `event: ${e}\ndata: ${JSON.stringify(d)}\n\n`; r.fulfill({ contentType: 'text/event-stream', body: say('started', { pieces: 1 }) + say('suggestion', { suggestion: { ...THREE[1], agent: 'codex' }, gone: [] }) + say('done', { added: 1, dropped: 0 }) }); });
    await p.evaluate(() => { const v = AX.state.page.view, i = v.state.doc.toString().indexOf('He goes home'); v.dispatch({ selection: { anchor: i, head: i + 12 } }); v.focus(); }); await p.keyboard.press('Alt+g'); await p.click('.sug-line >> text=Codex'); equal(await p.textContent('.sug-line [aria-label=Where] [aria-checked=true]'), 'These words', 'where'); await p.fill('.sug-line input', 'check the tenses'); await p.press('.sug-line input', 'Enter'); await p.waitForSelector('.ed-in[data-agent=codex]');
    equal([sent[0].agent, sent[0].ask, sent[0].where[0].n, sent[0].where[0].part.words], ['codex', 'check the tenses', 1, 'He goes home'], 'sent'); await p.waitForSelector('.read-status:has-text("Codex made 1 suggestion.")'); equal(one(), TEXT, 'yours'); await p.click('.read-status >> text=Next'); equal(await here(p), 's-0002', 'gone to');
    await p.keyboard.press('Alt+g'); await p.click('.sug-line >> text=The whole draft'); await p.press('.sug-line input', 'Enter'); await within(() => sent.length === 2, 'asked again'); equal(sent[1].where, null, 'all of it');
  }),
  () => check('an agent that fails says why, and Esc closes one thing', async () => {
    const { p } = await open(); await p.route('**/api/agents', (r) => r.fulfill({ json: [{ id: 'claude', installed: true }] })); await p.route('**/suggestions/ask', (r) => r.fulfill({ status: 403, json: { error: 'Marked never to be sent.' } })); await p.waitForSelector('.ed-in'); await p.keyboard.press('Alt+g'); await p.waitForSelector('.sug-go:not([disabled])'); await p.press('.sug-line input', 'Enter'); await p.waitForSelector('.read-status:has-text("Marked never to be sent.")'); await p.keyboard.press('Alt+g'); await p.waitForSelector('.sug-line:not([hidden])'); await p.keyboard.press('Escape'); await p.waitForSelector('.sug-line', { state: 'hidden' }); ok(await p.evaluate(() => AX.state.page.view.hasFocus), 'back in the writing'); equal(await p.locator('.ed-in').count() > 0, true, 'the edits stay');
  }),
  () => check('in a narrow window the reason stands below the page', async () => { const { p, one } = await open(THREE, { w: 900 }); await p.click('.ed-in[data-id=s-0001]'); await p.waitForSelector('.desk-dock .sug.here'); await p.click('.desk-dock .sug >> text=Take'); await within(() => one().includes('crept down'), 'taken'); }),
  () => check('at the foot of a narrow window an edit gives way to what you open, and comes back when you go to it', async () => {
    const { p } = await open([THREE[0]], { w: 900, before: (a) => { fs.mkdirSync(a.dir + '/summons', { recursive: true }); fs.writeFileSync(a.dir + '/summons/s-1.json', JSON.stringify({ id: 's-1', agent: 'claude', date: '2026-01-02T03:04:05.000Z', prompt: 'Who?', response: ['Nobody at all.'], anchor: { textId: t.MS + '/01', quote: 'Nobody spoke' } })); } });
    await p.route('**/api/agents', (r) => r.fulfill({ json: [{ id: 'claude', installed: true }] }));
    const foot = () => p.evaluate(() => [...document.querySelectorAll('.desk-dock > *')].filter((x) => x.checkVisibility()).map((x) => ['sug', 'note', 'fnote', 'dlg', 'gloss'].find((c) => x.classList.contains(c)) || x.className)), only = async (what, name) => { await within(async () => String(await foot()) === what, name).catch(async (e) => { throw new Error(e.message + ', not ' + (await foot())); }); };
    const back = async () => { await p.keyboard.press('Escape'); await put(p, 'The lorries'); await only('', 'nothing'); await put(p, 'came down', 2); await only('sug', 'the edit'); };
    await p.waitForSelector('.ed-in'); await put(p, 'came down', 2); await only('sug', 'the edit'); await p.keyboard.press('Control+Alt+m'); await only('note', 'a note'); await back(); await p.keyboard.press('Control+Alt+f'); await only('fnote', 'a footnote'); await back(); await p.keyboard.press('Alt+a'); await only('dlg', 'a question'); await back();
    await p.mouse.move(300, 300); await p.mouse.move(340, 340); await p.click('.said-spot'); await only('gloss', 'what was said'); await p.keyboard.press('Alt+n'); await only('sug', 'gone to');
    const text = () => p.evaluate(() => AX.state.page.view.state.doc.toString()), was = await text(), at = () => p.evaluate(() => document.activeElement.closest('.sug, .note, .fnote, .dlg')?.className.split(' ')[0] || document.activeElement.className.split(' ')[0]), opened = async (keys, what) => { await p.keyboard.press(keys); await only(what, keys); equal(await at(), what, 'the keyboard is in it'); }, clear = async (name) => { await back(); equal(await text(), was, name + ': nothing of it is left in the words'); };
    await clear('from what was said'); for (const [first, then, what] of [['Alt+a', 'Control+Alt+m', 'note'], ['Alt+a', 'Control+Alt+f', 'fnote'], ['Control+Alt+f', 'Alt+a', 'dlg'], ['Control+Alt+m', 'Alt+a', 'dlg'], ['Control+Alt+m', 'Control+Alt+f', 'fnote']]) { await opened(first, { a: 'dlg', m: 'note', f: 'fnote' }[first.at(-1)]); await opened(then, what); await p.keyboard.press('Escape'); await p.keyboard.press('Escape'); await clear(then + ' after ' + first); }
    for (const [keys, what] of [['Alt+a', 'dlg'], ['Control+Alt+m', 'note']]) { await p.locator('.desk-dock .sug button').first().focus(); await opened(keys, what); await clear('from a button of the edit'); }
    await put(p, 'The lorries'); await opened('Alt+a', 'dlg'); await p.waitForSelector('.dl-line:focus'); await p.keyboard.type('Which one?'); await p.evaluate(() => AX.state.page.view.focus()); await p.keyboard.press('Alt+n'); await only('sug', 'gone to out of a question'); await p.keyboard.press('Escape'); await put(p, 'The lorries'); await only('', 'the question does not come up again by itself'); await p.keyboard.press('Alt+a'); await only('dlg', 'asked for'); await p.waitForSelector('.dl-line:focus'); equal(await p.evaluate(() => document.activeElement.value ?? document.activeElement.textContent), 'Which one?', 'and its words were kept');
  }),
  () => check('a question asked from a button of an edit stays, also when the edit was drawn that very moment and the page is not laid out yet', async () => {
    const { p } = await open([THREE[0]], { w: 900 }); await p.route('**/api/agents', (r) => r.fulfill({ json: [{ id: 'claude', installed: true }] })); await p.waitForSelector('.ed-in'); await put(p, 'came down', 2); await p.waitForSelector('.desk-dock .sug button');
    equal(await p.evaluate(async () => {   // away and back, the button and the key, all before the next frame, as on a busy computer
      const v = AX.state.page.view, doc = v.state.doc.toString(), old = document.querySelector('.desk-dock .sug'), to = async (at) => { v.dispatch({ selection: { anchor: at } }); for (let i = 0; i < 5; i++) await null; }; await to(doc.indexOf('He goes')); await to(doc.indexOf('came down') + 2);
      const b = document.querySelector('.desk-dock .sug button'); b.focus(); const on = document.activeElement === b && !old.isConnected; b.dispatchEvent(new KeyboardEvent('keydown', { key: 'a', code: 'KeyA', altKey: true, bubbles: true, cancelable: true })); return on;
    }), true, 'on a button of the new one'); await p.waitForSelector('.dl-line:focus'); await p.evaluate(() => new Promise((d) => requestAnimationFrame(() => requestAnimationFrame(d))));
    equal(await p.evaluate(() => [...document.querySelectorAll('.desk-dock > *')].filter((x) => x.checkVisibility()).map((x) => x.classList[0])), ['dlg'], 'the question, alone');
  }),
  () => check('suggestions of a removed chapter go with it, never attach elsewhere, and come back with Undo', async () => {
    const { p, a } = await open([
      make(1, 's-0001', TEXT, 'came down very slowly', 'crept down', { why: 'One verb does it.' }),
      make(2, 's-0004', SECOND, 'goes', 'went', { kind: 'tense', why: 'Keep past tense.' }),
    ]);
    await p.waitForSelector('.ed-in[data-id=s-0004]');
    equal(await p.textContent('.read-foot >> text=/^\\d+ edits?$/'), '2 edits', 'starts with 2 edits');
    // Remove Chapter 2 (whose word "goes" also appears in Chapter 1)
    await p.evaluate(async () => {
      const { remove, sectionOf } = await import('/ui/studio/text.js');
      const v = AX.state.page.view, s2 = sectionOf(v.state, 'chapter', 2);
      const tr = remove(v.state, s2.i);
      if (tr) v.dispatch(tr);
    });
    await within(async () => (await p.locator('.ed-in[data-id=s-0004]').count()) === 0, 'removed chapter edit leaves text');
    equal(await p.locator('.sug[data-id=s-0004]').count(), 0, 'removed chapter reason leaves margin');
    equal(await p.textContent('.read-foot >> text=/^\\d+ edits?$/'), '1 edit', 'only chapter 1 edit remains');
    // Pressing Alt+N cycles only chapter 1's edit, never re-attaching s-0004 onto chapter 1's "goes"
    await put(p, 'The lorries');
    await p.keyboard.press('Alt+n');
    equal(await here(p), 's-0001', 'first edit is chapter 1');
    await p.keyboard.press('Alt+n');
    equal(await here(p), 's-0001', 'cycles only chapter 1, never re-attaches removed chapter edit');
    // Undo brings back chapter 2 and its suggestion
    await p.keyboard.press('Control+z');
    await p.waitForSelector('.ed-in[data-id=s-0004]');
    equal(await p.textContent('.read-foot >> text=/^\\d+ edits?$/'), '2 edits', 'Undo restores chapter 2 edit');
    equal(a.files()['01'], TEXT, 'chapter 1 text untouched');
  }),
  () => check('joining a chapter gives its open edits the chapter they joined, survives reload, and restores on Undo', async () => {
    const { p, a, kept } = await open([
      make(1, 's-0001', TEXT, 'came down very slowly', 'crept down', { why: 'One verb does it.' }),
      make(2, 's-0004', SECOND, 'goes', 'went', { kind: 'tense', why: 'Keep past tense.' }),
    ]);
    await p.waitForSelector('.ed-in[data-id=s-0004]');
    equal(await p.textContent('.read-foot >> text=/^\\d+ edits?$/'), '2 edits', 'starts with 2 edits');
    // Join Chapter 2 onto Chapter 1 through Contents
    await p.keyboard.press('Alt+c');
    await p.locator('.pp-toc .pp-row.chapter', { hasText: 'Two' }).click();
    await p.locator('.pp-toc .pp-row.chapter', { hasText: 'Two' }).locator('.pp-more').click();
    await p.locator('.pp-toc button:has-text("Join")').click();
    await within(() => a.meta().chapters.length === 1, 'chapter 2 joined into chapter 1 on disk');
    await within(() => kept().find((x) => x.id === 's-0004')?.chapter === 1, 'saved suggestion chapter updated to 1');
    equal(await p.textContent('.read-foot >> text=/^\\d+ edits?$/'), '2 edits', 'both edits remain after join');
    equal(await p.locator('.ed-in[data-id=s-0004]').count(), 1, 'joined chapter edit mark stays visible');
    // Undo of Join restores Chapter 2 and returns s-0004 to chapter 2 on disk
    await p.keyboard.press('Escape');
    await p.keyboard.press('Control+z');
    await within(() => a.meta().chapters.length === 2, 'Undo restores chapter 2');
    await within(() => kept().find((x) => x.id === 's-0004')?.chapter === 2, 'Undo restores saved suggestion chapter to 2');
    equal(await p.locator('.ed-in[data-id=s-0004]').count(), 1, 'edit still visible after Undo');
    // Redo of Join moves s-0004 back to chapter 1, and reload keeps both edits on the right words
    await p.keyboard.press('Control+y');
    await within(() => a.meta().chapters.length === 1, 'Redo joins chapter 2 again');
    await within(() => kept().find((x) => x.id === 's-0004')?.chapter === 1, 'Redo updates saved suggestion chapter to 1');
    await p.reload({ waitUntil: 'domcontentloaded' });
    await p.waitForFunction(() => window.AX?.state.page?.view);
    await p.waitForSelector('.ed-in[data-id=s-0001]');
    await p.waitForSelector('.ed-in[data-id=s-0004]');
    equal(await p.textContent('.read-foot >> text=/^\\d+ edits?$/'), '2 edits', 'both edits survive reload after join');
    // Taking s-0004 replaces "goes" in the joined Chapter 2 text, not Chapter 1's earlier "He goes home."
    await put(p, 'It is late');
    await p.keyboard.press('Alt+n');
    equal(await here(p), 's-0004', 'Alt+N lands on joined edit');
    await p.keyboard.press('Alt+t');
    await within(() => a.files()['01'].includes('It is late, and he went out.'), 'taking joined edit changes joined passage, not chapter 1');
    ok(a.files()['01'].includes('He goes home.'), 'chapter 1 earlier "goes" untouched');
  }),
  () => check('edits on the whole draft note how many private chapters were left alone without naming them', async () => {
    const a = await t.archive({
      title: 'Private Draft',
      kind: 'novel',
      chapters: [
        { n: 1, title: 'Open Road', text: 'The lorries came down before light.' },
        { n: 2, title: 'Secret Ledger', text: 'Private words in chapter two.' },
        { n: 3, title: 'Hidden Room', text: 'Private words in chapter three.' },
      ],
    });
    await a.api('POST', '/api/privacy/exclusions', { ref: `${t.MS}/02`, label: 'Secret Ledger' });
    await a.api('POST', '/api/privacy/exclusions', { ref: `${t.MS}/03`, label: 'Hidden Room' });
    // Verify server-side askForSuggestions returns held: 2 for the two private chapters
    const { askForSuggestions } = await import('../server/manuscripts/suggestions.mjs');
    const events = [];
    const res = await askForSuggestions(a.dir, t.MS, { agent: 'claude', ask: 'tighten', where: null }, {
      open() {},
      tell(ev, data) { events.push([ev, data]); },
      runner: async () => JSON.stringify({ none: true }),
    });
    equal(res.held, 2, 'server counts 2 private chapters left alone');
    equal(events.find(([ev]) => ev === 'started')?.[1]?.held, 2, 'started event carries held: 2');

    // Verify Studio status line says "2 private chapters left alone." and names neither chapter
    const c = await t.context({ viewport: { width: 1280, height: 800 } }), p = t.watch(await c.newPage());
    await p.goto(`${a.base}/ui/index.html?theme=mordant&nohint#studio/${t.MS}/01`, { timeout: 45000 });
    await p.waitForFunction(() => window.AX?.state.page?.view);
    await p.route('**/api/agents', (r) => r.fulfill({ json: [{ id: 'claude', installed: true }] }));
    await p.route('**/suggestions/ask', (r) => {
      const say = (e, d) => `event: ${e}\ndata: ${JSON.stringify(d)}\n\n`;
      r.fulfill({ contentType: 'text/event-stream', body: say('started', { pieces: 1, held: 2 }) + say('done', { added: 0, dropped: 0, held: 2 }) });
    });
    await p.keyboard.press('Alt+g');
    await p.click('.sug-line >> text=The whole draft');
    await p.press('.sug-line input', 'Enter');
    await p.waitForSelector('.read-status:has-text("2 private chapters left alone.")');
    const msg = await p.textContent('.read-status');
    ok(!msg.includes('Secret Ledger') && !msg.includes('Hidden Room'), 'status never names private chapters: ' + msg);
  }),
  () => check('a shown suggestion never jumps onto a look-alike block when its own block is cut', async () => {
    const bram = '## Bram\n- Role: guard of the north wall\n- Eyes: grey\n- Age: nineteen\n- Home: Northgate\n';
    const cora = '## Cora\n- Role: guard of the north wall\n- Eyes: grey\n- Age: nineteen\n- Home: Northgate\n';
    const both = bram + '\n' + cora;
    const at = both.indexOf('nineteen');
    const sug = { id: 's-0001', agent: 'claude', date: '2026-12-22T09:00:00.000Z', asked: 'update age', chapter: 1, kind: 'fact', why: 'Bram is twenty.', state: 'open', ...anchor(both, at, at + 8), instead: 'twenty' };
    const { p, one } = await open([sug], { before: (a) => { fs.writeFileSync(a.file(1), cora); } });
    await p.waitForSelector('.read-foot >> text=/^1 edit$/');
    equal(await p.locator('.ed-in[data-id=s-0001]').count(), 0, 'not drawn onto Cora');
    await p.keyboard.press('Alt+n');
    await p.waitForSelector('.sug.here:has-text("You have changed these words since.")');
    equal(await p.locator('.sug.here >> text=Take').count(), 0, 'cannot be taken on Cora');
    await p.keyboard.press('Alt+t');
    equal(one(), cora, 'Cora stays untouched');
  }),
  () => check('a shown suggestion keeps Mira when her hair is edited and Sal is added, never touches Sal when Mira is cut, and survives prose edits below', async () => {
    const miraTobit = '## Mira\n\n- Eyes: grey\n- Hair: black\n\n## Tobit\n\n- Eyes: brown\n- Hair: red';
    const salGrey = '\n\n## Sal\n\n- Eyes: grey\n- Hair: black';
    const at = miraTobit.indexOf('grey');
    const sug = { id: 's-0001', agent: 'claude', date: '2026-12-22T09:00:00.000Z', asked: 'update eyes', chapter: 1, kind: 'fact', why: 'Mira has green eyes.', state: 'open', ...anchor(miraTobit, at, at + 4), instead: 'green' };

    // Case A: Mira's hair edited + Sal added -> suggestion stands on Mira and taking it changes Mira, not Sal.
    const caseA = miraTobit.replace('- Hair: black', '- Hair: black, cut short') + salGrey;
    const { p: pA, one: oneA } = await open([sug], { before: (a) => { fs.writeFileSync(a.file(1), caseA); } });
    await pA.waitForSelector('.ed-in[data-id=s-0001]');
    await pA.click('.ed-in[data-id=s-0001]');
    await pA.keyboard.press('Alt+t');
    await within(() => oneA() === caseA.replace('- Eyes: grey', '- Eyes: green'), 'Case A takes on Mira and leaves Sal grey');

    // Case B: Mira cut + Sal added -> suggestion is not drawn onto Sal and cannot be taken there.
    const caseB = '## Tobit\n\n- Eyes: brown\n- Hair: red' + salGrey;
    const { p: pB, one: oneB } = await open([sug], { before: (a) => { fs.writeFileSync(a.file(1), caseB); } });
    await pB.waitForSelector('.read-foot >> text=/^1 edit$/');
    equal(await pB.locator('.ed-in[data-id=s-0001]').count(), 0, 'Case B not drawn onto Sal');
    await pB.keyboard.press('Alt+n');
    await pB.waitForSelector('.sug.here:has-text("You have changed these words since.")');
    equal(await pB.locator('.sug.here >> text=Take').count(), 0, 'Case B cannot be taken on Sal');
    await pB.keyboard.press('Alt+t');
    equal(oneB(), caseB, 'Case B leaves Sal untouched');

    // Reviewer Case 3: plain prose whose paragraphs begin with "She", adding a paragraph below or a sentence at end keeps the suggestion live and takeable.
    const prose = 'The ferry came in late that evening.\n\nShe had meant to be at the quay before dark.\n\nShe counted the ropes twice and found one short.\n\nHe said nothing about the ledger.\n\nShe went home by the long way.';
    const dAt = prose.indexOf('dark.');
    const pSug = { id: 's-0002', agent: 'claude', date: '2026-12-22T09:00:00.000Z', asked: 'tighten', chapter: 1, kind: 'wordy', why: 'Use nightfall.', state: 'open', ...anchor(prose, dAt, dAt + 5), instead: 'nightfall.' };
    const proseAdded = prose.replace('before dark.', 'before dark. The mist was already thick.\n\nA cold wind rose from the estuary.');
    const { p: pC, one: oneC } = await open([pSug], { before: (a) => { fs.writeFileSync(a.file(1), proseAdded); } });
    await pC.waitForSelector('.ed-in[data-id=s-0002]');
    await pC.click('.ed-in[data-id=s-0002]');
    await pC.keyboard.press('Alt+t');
    await within(() => oneC() === proseAdded.replace('before dark.', 'before nightfall.'), 'prose suggestion taken cleanly after adding sentence and paragraph below');
  }),
];
const lanes = [checks.filter((_, i) => i % 2), checks.filter((_, i) => i % 2 === 0)]; await Promise.all(lanes.map(async (l) => { for (const c of l) await c(); }));
await t.finish();
