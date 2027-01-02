// What you wrote on each day, in the running Studio: opened by a key, gone through by keyboard, by ear and by pointer, and
// left as you came. Every check has its own archive.
import { openStudio, equal, ok } from './helpers/studio.mjs';

const t = await openStudio(), { check } = t.runner, list = '.desk-days:not([hidden]) .days-list';
async function open(a, how) { const p = t.watch(await (await t.context(how)).newPage()); await p.goto(`${a.base}/ui/index.html?theme=mordant&nohint#studio/${t.MS}/01`, { timeout: 45000 }); await p.waitForFunction(() => window.AX?.state.page?.view); await p.evaluate(() => document.fonts.ready); return p; }
const told = (p) => p.evaluate(() => [...document.querySelectorAll('.read-place > *')].map((x) => x.textContent)), at = (p, day) => p.waitForFunction((day) => document.querySelector('.read-name')?.textContent === day, day), chosen = (p) => p.evaluate(() => { const l = document.querySelector('.days-list'); return [...l.children].filter((x) => x.getAttribute('aria-selected') === 'true' && x.id === l.getAttribute('aria-activedescendant')).map((x) => x.textContent); });
const day = (d, written, more = {}) => ({ day: d, written, out: 0, ...more });
const DAYS = [day('2026-10-30', 400), day('2026-11-02', 1200, { out: 310, began: { n: 2, words: 'The tide was out' } }), day('2026-11-09', 0, { came: { pasted: 5000 }, elsewhere: 12 }), day('2026-11-28', 0, { untold: { added: 90, out: 30 } }), day('2026-12-01', 700), day('2026-12-20', 260)];
const answer = (p, days, more) => p.route('**/days', (r) => r.fulfill({ json: { today: '2026-12-22', words: 9000, before: 0, days, target: null, ...more } }));
const picture = (p) => p.evaluate(() => { const c = document.querySelector('.days-leaves'), d = c.getContext('2d').getImageData(0, 0, c.width, c.height).data; let n = 0; for (let i = 3; i < d.length; i += 4) if (d[i] > 40) n++; return n; });

const checks = [
  () => check('what you have just written is there, Enter opens the manuscript as the day began, and Esc goes back the way you came', async () => {
    const a = await t.archive(), p = await open(a); await p.evaluate(() => { const v = AX.state.page.view, i = v.state.doc.toString().indexOf('Nobody spoke.') + 13; v.dispatch({ selection: { anchor: i } }); v.focus(); }); await p.keyboard.type(' The gulls came back.');
    // The page follows the words, and has come to rest when picture after picture shows it in one place.
    await p.evaluate(async () => { const el = AX.state.page.view.scrollDOM; for (let was = -1, n = 0; n < 6;) { await new Promise(requestAnimationFrame); n = el.scrollTop === was ? n + 1 : 0; was = el.scrollTop; } });
    const caret = () => p.evaluate(() => { const v = AX.state.page.view; return [v.state.selection.main.head, v.scrollDOM.scrollTop, v.hasFocus]; }), was = await caret(), foot = await (await p.waitForSelector('.read-n')).textContent(); ok(/word/.test(foot)); await p.keyboard.press('Alt+j'); await p.waitForSelector(list + ' [role=option]', { state: 'attached' });
    const [name, n] = await told(p); equal(name, new Date().toLocaleDateString('en-GB', { day: 'numeric', month: 'long' })); equal(n, '4 written', 'words saved first'); equal(await p.textContent('.days-words'), 'The gulls came back'); equal(await p.evaluate(() => document.activeElement.className), 'days-list');
    await p.keyboard.press('Enter'); await p.waitForSelector('.desk-then:not([hidden]) ins'); equal(await p.textContent('.desk-then ins'), ' The gulls came back.', 'what the day added'); ok(await p.evaluate(() => document.querySelector('.desk-days').hidden)); await p.keyboard.press('Escape'); await p.waitForSelector(list, { state: 'attached' }); await at(p, name);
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
  () => check('by keyboard and by ear: day to day, month to month, to both ends, with the same words', async () => {
    const a = await t.archive(), p = await open(a); await answer(p, DAYS); await p.keyboard.press('Alt+j'); await at(p, '20 December'); equal(await chosen(p), ['20 December, 260 written']);
    await p.keyboard.press('ArrowLeft'); await p.keyboard.press('ArrowLeft'); await at(p, '28 November'); equal(await told(p), ['28 November', '90 added  ·  30 taken out']); await p.keyboard.press('ArrowLeft'); equal(await told(p), ['9 November', '5,000 pasted  ·  12 from elsewhere']);
    await p.keyboard.press('ArrowLeft'); equal(await chosen(p), ['2 November, 1,200 written, 310 taken out, The tide was out']); equal(await p.textContent('.days-words'), 'The tide was out'); await p.keyboard.press('ArrowDown'); await at(p, '1 December'); await p.keyboard.press('ArrowUp'); await at(p, '2 November'); await p.keyboard.press('PageDown'); await at(p, '1 December'); await p.keyboard.press('PageUp'); await at(p, '2 November'); await p.keyboard.press('Home'); await at(p, '30 October'); await p.keyboard.press('ArrowLeft'); await at(p, '30 October'); equal(await p.textContent('.days-words'), ''); await p.keyboard.press('End'); await at(p, '20 December');
    ok(await p.evaluate(() => Number(getComputedStyle(document.querySelector('.days-tip')).opacity) === 1), 'where the focus is'); equal(await p.$$eval('.days-names text', (l) => l.map((x) => x.textContent)), ['October', 'November', 'December']); equal((await p.textContent('.desk-days')).match(/%|streak|goal/i), null);
    await p.keyboard.press('Alt+c'); await p.waitForSelector('.desk-panel:not([hidden]) .pp-row.here'); ok(await p.evaluate(() => document.querySelector('.desk-days').hidden), 'another panel takes its place');
  }),
  () => check('what Days or an older version covers takes no words, and a footnote or a note brings the page back first', async () => {
    const a = await t.archive(), p = await open(a), doc = () => p.evaluate(() => AX.state.page.view.state.doc.toString()), caret = () => p.evaluate(() => { const v = AX.state.page.view, i = v.state.doc.toString().indexOf('Nobody spoke.') + 13; v.dispatch({ selection: { anchor: i } }); v.focus(); });
    await caret(); const was = await doc(); await p.keyboard.press('Alt+j'); await p.waitForSelector(list, { state: 'attached' }); await p.focus('.days-list'); await p.keyboard.press('Shift+Tab'); await p.keyboard.type('HIDDEN'); await p.keyboard.press('Backspace'); equal(await doc(), was); await p.focus('.days-list'); await p.keyboard.press('Tab'); await p.keyboard.press('Shift+Tab'); await p.keyboard.press('Shift+Tab'); equal(await p.evaluate(() => !!document.activeElement.closest('.desk-run')), false);
    for (const [key, sign] of [['Control+Alt+f', '[^1]'], ['Control+Alt+m', '<!--']]) { await p.evaluate(() => AX.state.page.view.focus()); if (await p.evaluate(() => document.querySelector('.desk-days').hidden)) { await caret(); await p.keyboard.press('Alt+j'); } await p.waitForSelector(list, { state: 'attached' }); await p.keyboard.press(key); await p.waitForFunction((x) => AX.state.page.view.state.doc.toString().includes(x), sign); equal(await p.evaluate(() => [document.querySelector('.desk-days').hidden, getComputedStyle(document.activeElement).visibility, document.activeElement !== document.body]), [true, 'visible', true], key); }
    const put = (more) => p.evaluate((more) => { const v = AX.state.page.view; v.dispatch({ changes: { from: 0, insert: '' }, ...more, changes: { from: v.state.doc.toString().indexOf('Nobody'), insert: 'x' } }); return document.querySelector('.desk-days').hidden; }, more); await p.keyboard.press('Alt+j'); equal(await put({ userEvent: 'input.quote' }), true, 'words from the book beside'); equal(await p.evaluate(() => !!document.querySelector('.desk-days:not([hidden])')), false);
    await p.click('.margin textarea, .desk-dock textarea').catch(() => {}); await p.keyboard.type('later'); await p.keyboard.press('Alt+j'); await p.waitForSelector(list, { state: 'attached' }); equal(await p.evaluate(() => document.querySelector('.desk-days').hidden), false, 'a note just written does not close it'); await p.keyboard.press('Escape');
    await caret(); await p.keyboard.press('Alt+v'); await p.waitForSelector('.desk-then:not([hidden])'); const now = await doc(); await p.evaluate(() => AX.state.page.view.focus()); await p.keyboard.type('x'); equal(await doc(), now, 'behind an older version'); await p.focus('.vs-days .eg-list'); await p.keyboard.press('Escape'); await p.waitForFunction(() => document.querySelector('.desk-then').hidden); await p.evaluate(() => AX.state.page.view.focus()); await p.keyboard.type('x'); equal((await doc()).length, now.length + 1, 'and is there again');
  }),
  () => check('the pointer shows the day it is on, and a click opens it', async () => {
    const a = await t.archive(), p = await open(a); await answer(p, DAYS); await p.keyboard.press('Alt+j'); await at(p, '20 December'); const box = await (await p.$('.desk-days')).boundingBox(), x = box.x + box.width * .5, y = box.y + box.height * .35; await p.mouse.move(x, y); await p.mouse.move(x + 3, y); await at(p, '9 November'); await p.mouse.move(box.x + 12, box.y + 12); await at(p, '9 November');
    await p.mouse.click(x, y); await p.waitForSelector('.desk-panel[aria-label=Versions]:not([hidden])');
  }),
  () => check('nothing yet, a day that is the first, and an archive that does not answer', async () => {
    const a = await t.archive(), p = await open(a); await answer(p, []); await p.keyboard.press('Alt+j'); await p.waitForFunction(() => document.querySelector('.days-words')?.textContent === 'No days yet.'); equal(await p.$$eval('.days-board', (l) => l.length), 2); for (const k of ['ArrowLeft', 'End', 'Enter', 'PageUp']) await p.keyboard.press(k); equal(await p.evaluate(() => document.querySelector('.desk-days').hidden), false); equal(await p.getAttribute('.days-words', 'aria-hidden'), null); await p.keyboard.press('Escape');
    await p.unroute('**/days'); await answer(p, [DAYS[0]]); await p.keyboard.press('Alt+j'); await at(p, '30 October'); ok(await picture(p) > 100); await p.reload(); await p.waitForFunction(() => window.AX?.state.page?.view); await p.unroute('**/days'); await p.route('**/days', (r) => r.fulfill({ status: 500, json: { error: 'x' } })); await p.keyboard.press('Alt+j'); await p.waitForFunction(() => document.querySelector('.days-words')?.textContent === 'The days could not be read.'); await p.keyboard.press('Escape'); ok(await p.evaluate(() => AX.state.page.view.hasFocus));
  }),
  () => check('with reduced motion it stands open at once, else it opens; another theme and another window draw it anew', async () => {
    const a = await t.archive(), l = DAYS.map((d) => ({ ...d, written: 4000 })), p = await open(a), q = await open(a, { reducedMotion: 'no-preference' }); const spans = async (p) => { await answer(p, l); await p.waitForSelector('.days-over', { state: 'attached' }); await p.evaluate(() => { window.seen = []; new MutationObserver(() => { const d = document.querySelector('.days-board')?.getAttribute('d'); if (d && seen.at(-1) !== d) seen.push(d); }).observe(document.querySelector('.days-over'), { childList: true }); }); await p.keyboard.press('Alt+j'); await at(p, '20 December'); await p.waitForFunction(() => document.querySelector('.days-names text')); return p.evaluate(() => seen.length); };
    equal(await spans(p), 1, 'at once'); ok(await spans(q) > 1, 'opening'); await q.close();
    const look = () => p.evaluate(() => { const c = document.querySelector('.days-leaves'), d = c.getContext('2d').getImageData(0, 0, c.width, c.height).data; for (let i = 3; i < d.length; i += 4) if (d[i] > 200) return [c.width, d[i - 3] >> 5, d[i - 2] >> 5, d[i - 1] >> 5].join(); return ''; }), first = await look(); await p.evaluate(() => window.alexandria.direct([{ agent: 'claude', verb: 'theme.switch', target: null, params: { theme: 'mordant', light: 'night' }, reason: 'x' }])); await p.waitForFunction(() => document.documentElement.dataset.light === 'night'); let night = first; for (let i = 0; i < 100 && night === first; i++) { await p.waitForTimeout(50); night = await look(); } ok(night !== first, 'the ink of the night'); equal(await p.evaluate(() => document.querySelector('.desk-days').hidden), false, 'and still open');
    await p.setViewportSize({ width: 1000, height: 700 }); await p.waitForFunction(() => document.querySelector('.days-leaves').width === 1000); const under = () => p.evaluate(() => { const s = document.querySelector('.days-said'); return s.offsetWidth > 0 && s.textContent; }); ok((await under()).startsWith('20 December'), 'said under the spine: ' + await under()); await p.setViewportSize({ width: 1280, height: 800 }); await p.waitForFunction(() => document.querySelector('.days-leaves').width === 1280); await at(p, '20 December'); equal(await under(), false, 'and at the foot again');
  }),
  () => check('five years, every day of them: it is drawn and gone through without a wait', async () => {
    const a = await t.archive(), p = await open(a), l = Array.from({ length: 1800 }, (_, i) => day(new Date(Date.UTC(2022, 0, 5 + i)).toISOString().slice(0, 10), 300 + i % 700, { out: i % 3 ? 0 : 400 })); await answer(p, l); await p.keyboard.press('Alt+j'); await at(p, '9 December 2026'); equal(await p.$$eval('.days-names text', (l) => l.map((x) => x.textContent)), ['2022', '2023', '2024', '2025', '2026']);
    const ms = await p.evaluate(() => { const l = document.querySelector('.days-list'), t = performance.now(); for (let i = 0; i < 40; i++) l.dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowLeft', bubbles: true, cancelable: true })); return (performance.now() - t) / 40; }); console.log(`  a step: ${ms.toFixed(1)} ms`); ok(ms < 60, `${ms} ms for a step`); await at(p, '30 October 2026');
  }),
  () => check('Days shows dressed words without raw signs and ends softly on long lines', async () => {
    const a = await t.archive(), p = await open(a);
    const dressed = [
      day('2026-12-19', 420, { began: { n: 1, words: '*Ines* stood by the **brass** <u>winter tide</u> with the ==lantern== and ~~old~~ <span class="smallcaps">mole</span> near the *far…' } }),
      day('2026-12-20', 310, { began: { n: 1, words: 'Ines stood beside the *harbour* mole checking the **brass rule** against the <u>winter tide</u> while Hale set down the ==lantern== along the outer stone weighbridge and counted every timber along the sea-wall…' } }),
    ];
    await answer(p, dressed);
    await p.keyboard.press('Alt+j');
    await at(p, '20 December');
    const longInfo = await p.evaluate(() => {
      const el = document.querySelector('.days-words');
      return {
        text: el.textContent,
        long: el.classList.contains('long'),
        em: el.querySelector('em')?.textContent,
        strong: el.querySelector('strong')?.textContent,
        u: el.querySelector('u')?.textContent,
        mark: el.querySelector('mark')?.textContent,
      };
    });
    ok(longInfo.long, 'overflowing line gets soft fade class');
    equal([longInfo.em, longInfo.strong, longInfo.u, longInfo.mark], ['harbour', 'brass rule', 'winter tide', 'lantern'], 'inline formatting rendered as HTML');
    ok(!/[*=~<>]/.test(longInfo.text), 'no raw signs shown: ' + longInfo.text);

    await p.keyboard.press('ArrowLeft');
    await at(p, '19 December');
    const cutInfo = await p.evaluate(() => {
      const el = document.querySelector('.days-words');
      const opt = document.querySelector('.days-list [aria-selected=true]')?.textContent || '';
      return {
        text: el.textContent,
        opt,
        ems: [...el.querySelectorAll('em')].map((x) => x.textContent),
        strong: el.querySelector('strong')?.textContent,
        u: el.querySelector('u')?.textContent,
        mark: el.querySelector('mark')?.textContent,
        s: el.querySelector('s')?.textContent,
        sc: el.querySelector('.sc')?.textContent,
      };
    });
    equal(cutInfo.ems, ['Ines', 'far'], 'both closed and cut-mid-span italics are dressed');
    equal([cutInfo.strong, cutInfo.u, cutInfo.mark, cutInfo.s, cutInfo.sc], ['brass', 'winter tide', 'lantern', 'old', 'mole'], 'all inline dress kinds rendered');
    ok(cutInfo.text.endsWith('…'), 'ends softly with ellipsis: ' + cutInfo.text);
    ok(!/[*=~<>]/.test(cutInfo.text) && !/[*=~<>]/.test(cutInfo.opt), 'no raw signs in visual line or accessible option');
    await p.keyboard.press('Escape');
  }),
];
const only = process.argv[2], todo = only ? [checks[only - 1]] : checks; await Promise.all(Array.from({ length: 3 }, async () => { while (todo.length) await todo.shift()(); })); await t.finish();
