// What you wrote on each day, in History in the running Studio: opened by a key, gone through by keyboard and by ear, and left as
// you came. Every check has its own archive.
import { openStudio, equal, ok } from './helpers/studio.mjs';

const t = await openStudio(), { check } = t.runner, list = '.desk-panel.history:not([hidden]) .ht-list';
async function open(a, how) { const p = t.watch(await (await t.context(how)).newPage()); await p.goto(`${a.base}/ui/index.html?theme=mordant&nohint#studio/${t.MS}/01`, { timeout: 45000 }); await p.waitForFunction(() => window.AX?.state.page?.view); await p.evaluate(() => document.fonts.ready); return p; }
const chosen = (p) => p.evaluate(() => document.querySelector('.ht-list [aria-selected=true]')?.getAttribute('aria-label'));
const day = (d, written, more = {}) => ({ day: d, written, out: 0, ...more });
const DAYS = [day('2026-10-30', 400), day('2026-11-02', 1200, { out: 310 }), day('2026-11-09', 0, { came: { pasted: 5000 }, elsewhere: 12 }), day('2026-11-28', 0, { untold: { added: 90, out: 30 } }), day('2026-12-01', 700), day('2026-12-20', 260)];
const answer = (p, days) => p.route('**/days', (r) => r.fulfill({ json: { today: '2026-12-22', words: 9000, before: 0, days, target: null } }));

const checks = [
  () => check('what you have just written is there, Enter opens the manuscript as the day began, and Esc goes back the way you came', async () => {
    const a = await t.archive(), p = await open(a); await p.evaluate(() => { const v = AX.state.page.view, i = v.state.doc.toString().indexOf('Nobody spoke.') + 13; v.dispatch({ selection: { anchor: i } }); v.focus(); }); await p.keyboard.type(' The gulls came back.');
    // The page follows the words, and has come to rest when picture after picture shows it in one place.
    await p.evaluate(async () => { const el = AX.state.page.view.scrollDOM; for (let was = -1, n = 0; n < 6;) { await new Promise(requestAnimationFrame); n = el.scrollTop === was ? n + 1 : 0; was = el.scrollTop; } });
    const caret = () => p.evaluate(() => { const v = AX.state.page.view; return [v.state.selection.main.head, v.scrollDOM.scrollTop, v.hasFocus]; }), was = await caret(), foot = await (await p.waitForSelector('.read-n')).textContent(); ok(/word/.test(foot)); await p.keyboard.press('Alt+j'); await p.waitForSelector(list + ' [aria-selected=true]');
    ok(/4 written$/.test(await chosen(p)), 'words saved first: ' + await chosen(p)); equal(await p.evaluate(() => document.activeElement.className), 'ht-list');
    await p.waitForSelector('.desk-then:not([hidden]) ins'); equal(await p.textContent('.desk-then ins'), ' The gulls came back.', 'what the day added');
    await p.keyboard.press('Escape'); equal(await caret(), was, 'the caret and the page as they were'); await p.waitForFunction(() => /word/.test(document.querySelector('.read-n').textContent)); await p.keyboard.type(' Later.'); ok((await p.evaluate(() => AX.state.page.view.state.doc.toString())).includes('back. Later.'));
  }),
  () => check('Find and replace, undone and done again, is no writing and no cutting, also when it only puts words in or takes them out', async () => {
    const a = await t.archive(), p = await open(a), write = () => p.evaluate(() => { const v = AX.state.page.view, i = v.state.doc.toString().indexOf('Nobody spoke.') + 13; v.dispatch({ selection: { anchor: i } }); v.focus(); });
    const says = async (words, name) => { for (let i = 0; i < 160 && !a.files()['01'].startsWith(words); i++) await new Promise((r) => setTimeout(r, 50)); equal(a.files()['01'].split('\n')[0], words, name); const [d] = (await a.api('GET', `/api/manuscripts/${t.MS}/days`)).days; equal([d.written, d.out], [4, 0], name + ' is not counted'); };
    await write(); await p.keyboard.type(' The gulls came back.');
    for (const [find, put, then] of [['lorries', 'old lorries', 'The old lorries came down before light.'], ['came down', '', 'The lorries  before light.']]) {
      await p.keyboard.press('Control+h'); await p.fill('[aria-label="Find"].pp-find', find); await p.fill('[aria-label="Replace with"]', put); await p.waitForFunction(([w, x]) => { const l = document.querySelectorAll('.pp-row.words'), line = l[0]?.querySelector('.pp-line'); return l.length === 1 && line.querySelector(x ? 's' : 'b').textContent.trim() === w.trim() && (!x || line.querySelector('b').textContent === x); }, [find, put]); await p.click('.pp-do'); await says(then, 'replaced');
      await write(); await p.keyboard.press('Control+z'); await says('The lorries came down before light.', 'undone'); await p.keyboard.press('Control+y'); await says(then, 'done again'); await p.keyboard.press('Control+z'); await says('The lorries came down before light.', 'undone once more');
    }
    // The archive does not answer: what was replaced lies in this window all the same.
    await p.route('**/draft', () => {}); await p.keyboard.press('Control+h'); await p.fill('[aria-label="Find"].pp-find', 'lorries'); await p.fill('[aria-label="Replace with"]', 'wagons'); await p.waitForFunction(() => document.querySelectorAll('.pp-row.words').length === 1 && document.querySelector('.pp-row.words s')?.textContent === 'lorries' && document.querySelector('.pp-row.words b')?.textContent === 'wagons'); await p.click('.pp-do'); await p.waitForFunction(() => Object.values(localStorage).some((v) => v.includes('The wagons came down')), null, { timeout: 5000 });
  }),
  () => check('each day says what it added and took away, to the eye and by ear', async () => {
    const a = await t.archive(), p = await open(a); await answer(p, DAYS); await p.keyboard.press('Alt+j'); await p.waitForSelector(list + ' [aria-selected=true]');
    const all = await p.$$eval('.ht-day', (l) => l.map((x) => x.getAttribute('aria-label')));
    for (const said of ['28 November 2026, 90 added, 30 taken out', '9 November 2026, 5,000 pasted, 12 from elsewhere', '2 November 2026, 1,200 written, 310 taken out']) ok(all.includes(said), said + ' in ' + all.join(' | '));
    await p.click('.ht-day[aria-label^="2 November"]'); await p.waitForFunction(() => document.querySelector('.ht-told')?.textContent === '1,200 written  ·  310 taken out');
    equal((await p.textContent('.desk-panel.history')).match(/%|streak|goal/i), null);
    await p.keyboard.press('Alt+c'); await p.waitForSelector('.desk-panel:not([hidden]) .pp-row.here'); ok(await p.evaluate(() => document.querySelector('.desk-panel.history').hidden), 'another panel takes its place');
  }),
  () => check('what History covers takes no words', async () => {
    const a = await t.archive(), p = await open(a), doc = () => p.evaluate(() => AX.state.page.view.state.doc.toString()), caret = () => p.evaluate(() => { const v = AX.state.page.view, i = v.state.doc.toString().indexOf('Nobody spoke.') + 13; v.dispatch({ selection: { anchor: i } }); v.focus(); });
    await caret(); await p.keyboard.type(' Then rain.'); await caret(); await p.keyboard.press('Alt+v'); await p.waitForSelector('.desk-then:not([hidden])'); const now = await doc(); await p.evaluate(() => AX.state.page.view.focus()); await p.keyboard.type('x'); equal(await doc(), now, 'behind an older version'); await p.focus(list); await p.keyboard.press('Escape'); await p.waitForFunction(() => document.querySelector('.desk-then').hidden); await p.evaluate(() => AX.state.page.view.focus()); await p.keyboard.type('x'); equal((await doc()).length, now.length + 1, 'and is there again');
  }),
];
const only = process.argv[2], todo = only ? [checks[only - 1]] : checks; await Promise.all(Array.from({ length: 3 }, async () => { while (todo.length) await todo.shift()(); })); await t.finish();
