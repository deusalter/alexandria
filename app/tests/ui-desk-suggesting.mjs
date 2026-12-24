// An agent's edits in the running app: drawn over the text, taken or left one at a time or all, with one undo; and never
// put where your own words have changed meanwhile. Every check has its own archive.
import fs from 'node:fs';
import path from 'node:path';
import { anchor } from '../ui/desk/passage.js';
import { openStudio, equal, ok } from './helpers/studio.mjs';

const t = await openStudio(), { check } = t.runner, TEXT = 'The lorries came down very slowly before light.\n\nHe goes home. She waits there. Nobody spoke.', SECOND = 'It is late, and he goes out.';
const make = (n, id, text, words, instead, more = {}) => ({ id, agent: 'claude', date: '2026-12-22T09:00:00.000Z', asked: 'tighten this', chapter: n, kind: 'wordy', why: '', state: 'open', ...anchor(text, text.indexOf(words), text.indexOf(words) + words.length), instead, ...more });
const THREE = [make(1, 's-0001', TEXT, 'came down very slowly', 'crept down', { why: 'One verb does it.' }), make(1, 's-0002', TEXT, 'goes', 'went', { kind: 'tense' }), make(1, 's-0003', TEXT, 'waits', 'waited', { kind: 'tense' }), make(2, 's-0004', SECOND, 'goes', 'went', { kind: 'tense' })];
async function open(list = THREE, { w = 1280, before } = {}) {
  const a = await t.archive({ title: 'The Salt Road', kind: 'novel', chapters: [{ n: 1, title: 'One', text: TEXT }, { n: 2, title: 'Two', text: SECOND }] }), file = path.join(a.at, 'suggestions.json'); if (list.length) fs.writeFileSync(file, JSON.stringify(list, null, 2)); before?.(a);
  const c = await t.context({ viewport: { width: w, height: 800 } }), p = t.watch(await c.newPage()), go = async () => { await p.goto(`${a.base}/ui/index.html?theme=mordant&nohint#studio/${t.MS}/01`, { timeout: 45000 }); await p.waitForFunction(() => window.AX?.state.page?.view); await p.evaluate(() => document.fonts.ready); }; await go();
  return { a, p, go, one: () => a.files()['01'], two: () => a.files()['02'], states: () => Object.fromEntries(JSON.parse(fs.readFileSync(file, 'utf8')).map((s) => [s.id, s.state])) };
}
const within = async (what, name) => { for (let i = 0; i < 300; i++) { if (await what()) return; await new Promise((r) => setTimeout(r, 50)); } throw new Error('never: ' + name); };
const put = (p, words, after = 0) => p.evaluate(([words, after]) => { const v = AX.state.page.view, at = v.state.doc.toString().indexOf(words) + after; v.dispatch({ selection: { anchor: at }, scrollIntoView: true }); v.focus(); }, [words, after]);
const seen = (p) => p.evaluate(() => [...document.querySelectorAll('.ed-out, .ed-in')].map((x) => (x.matches('.ed-out') ? '-' : '+') + x.textContent)), here = (p) => p.evaluate(() => document.querySelector('.ed-in.here')?.dataset.id || null);

const checks = [
  () => check('edits stand in the line, signed and with their reason, and nothing of yours changes', async () => {
    const { p, one, two } = await open(); await p.waitForSelector('.ed-in'); equal(await seen(p), ['-came down very slowly', '+crept down', '-goes', '+went', '-waits', '+waited', '-goes', '+went'], 'drawn'); equal(await p.textContent('.sug .gx'), 'One verb does it.', 'the reason'); ok((await p.textContent('.sug .who')).startsWith('Claude'), 'signed'); equal(await p.textContent('.read-foot >> text=/^Edits/'), 'Edits 4', 'counted'); await p.waitForTimeout(1000); equal([one(), two()], [TEXT, SECOND], 'the chapters');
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
    const q = (await open(THREE, { w: 800 })).p; await q.waitForSelector('.ed-in'); await put(q, 'came down', 2); await q.waitForSelector('.desk-dock .sug.here'); await q.keyboard.press('Alt+j'); await q.waitForSelector('.desk-days:not([hidden])'); await q.click('.desk-dock .sug-acts >> text=Take'); equal(await q.evaluate(() => document.querySelector('.desk-days').hidden), true, 'in a narrow window');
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
    const foot = () => p.evaluate(() => [...document.querySelectorAll('.desk-dock > *')].filter((x) => x.checkVisibility()).map((x) => ['sug', 'note', 'fnote', 'dlg', 'gloss'].find((c) => x.classList.contains(c)) || x.className)), only = async (what, name) => { await within(async () => String(await foot()) === what, name + ', not ' + (await foot())); };
    const back = async () => { await p.keyboard.press('Escape'); await put(p, 'The lorries'); await only('', 'nothing'); await put(p, 'came down', 2); await only('sug', 'the edit'); };
    await put(p, 'came down', 2); await only('sug', 'the edit'); await p.keyboard.press('Control+Alt+m'); await only('note', 'a note'); await p.keyboard.type('hm'); await back(); await p.keyboard.press('Control+Alt+f'); await only('fnote', 'a footnote'); await p.keyboard.type('hm'); await back(); await p.keyboard.press('Alt+a'); await only('dlg', 'a question'); await back();
    await p.click('.said-spot'); await only('gloss', 'what was said'); await p.keyboard.press('Alt+n'); await only('sug', 'gone to');
  }),
];
const lanes = [checks.filter((_, i) => i % 2), checks.filter((_, i) => i % 2 === 0)]; await Promise.all(lanes.map(async (l) => { for (const c of l) await c(); }));
await t.finish();
