// What people meet in their first weeks: a new note out of sight, a link closed twice, and what the keyboard, the ear and
// high contrast were not given.
import fs from 'node:fs';
import path from 'node:path';
import { equal, ok, openReader } from './helpers/reader.mjs';

const DANTE = 'w-divine-comedy-longfellow-s-translation-complete', t = await openReader([DANTE]), { check } = t.runner;
const put = (file, text) => { const at = path.join(t.dir, file); fs.mkdirSync(path.dirname(at), { recursive: true }); fs.writeFileSync(at, typeof text === 'string' ? text : JSON.stringify(text)); };
put('books/w-keeper/meta.json', { id: 'w-keeper', title: 'The Keeper', author: 'Clara Fenwick', language: 'English' });
for (const c of [1, 2, 3, 4]) put(`books/w-keeper/text/00${c}.json`, { id: 't-keeper-' + c, workId: 'w-keeper', title: 'The Lamp', blocks: [1, 2, 3, 4].map((n) => ({ id: `t-keeper-${c}:${n}`, kind: 'p', text: `Entry ${n} is short. ` + 'The tide came in and went out again, and nobody on the island counted the hours it took. '.repeat(14) })) });
put('manuscripts/ms-road/01-toll.md', 'The lorries came down before light.\n\nNobody spoke.\n');
put('manuscripts/ms-road/manuscript.json', { id: 'ms-road', title: 'The Salt Road', kind: 'novel', parts: [], chapters: [{ id: 'ms-road/01', n: 1, title: 'The Toll', file: '01-toll.md' }] });
for (const n of [1, 2, 3]) put(`memory/notes/Harbour/Low water ${n}.md`, 'Mud.\n');

const listen = () => { window.heard = []; new MutationObserver(() => { const s = document.getElementById('say')?.textContent; if (s && window.heard.at(-1) !== s) window.heard.push(s); }).observe(document, { subtree: true, childList: true, characterData: true }); };
const said = (p, words) => p.waitForFunction((w) => window.heard.includes(w), words);
const note = async (p, words) => { await p.keyboard.press('n'); await p.waitForFunction(() => document.activeElement.matches('.note .nt')); if (words) await p.keyboard.type(words); };
const place = (p) => p.evaluate(() => { const r = document.activeElement.getBoundingClientRect(), w = document.querySelector('.page-run').getBoundingClientRect(); return { seen: r.top >= w.top && r.bottom <= w.bottom, at: document.querySelector('.page-run').scrollTop }; });

try {
  await t.together([
  () => check('in a narrow window a new note is in sight at once', async () => {
    const p = await t.page('#reader/t-keeper-1', { w: 800, h: 600, scroll: true }), was = await p.evaluate(() => document.querySelector('.page-run').scrollTop);
    await note(p); const low = await place(p); ok(low.seen, 'the new note is out of sight'); ok(low.at > was, 'its paragraph ended in sight: this shows nothing');
  }),

  () => check('a new note that is in sight moves nothing', async () => {
    const p = await t.page('#reader/t-keeper-2', { w: 800, h: 1300, scroll: true });
    // The chapter before may still come in above: what counts is where the first paragraph in sight stands.
    const stands = () => p.evaluate(() => { const top = document.querySelector('.page-run').getBoundingClientRect().top; window.mark ??= [...document.querySelectorAll('.blk')].find((x) => x.getBoundingClientRect().bottom > top).dataset.block; return Math.round(document.querySelector(`.blk[data-block="${window.mark}"]`).getBoundingClientRect().top); });
    const was = await stands(); await note(p); ok((await place(p)).seen, 'in sight'); equal(await stands(), was, 'where the page stands');
  }),

  () => check('a note taken out is brought back by Tab and Enter, which is said, and the keyboard stays in the text', async () => {
    const p = await t.page('#reader/t-keeper-3', { init: listen, scroll: true }); await note(p, 'Count them'); await p.keyboard.press('Escape'); await p.waitForFunction(() => window.ALEXANDRIA.annotations.some((a) => a.note === 'Count them'));
    await p.locator('.note', { hasText: 'Count them' }).getByRole('button', { name: 'Remove' }).press('Enter'); await p.locator('.read-status button', { hasText: 'Undo' }).waitFor();
    ok(await p.evaluate(() => document.activeElement.matches('.blk')), 'at the paragraph'); await p.keyboard.press('Tab'); equal(await p.evaluate(() => document.activeElement.textContent), 'Undo', 'one Tab away');
    await p.keyboard.press('Enter'); await said(p, 'The note is back.'); await p.locator('.note', { hasText: 'Count them' }).waitFor(); await p.waitForFunction(() => document.activeElement.matches('.blk'));
  }),

  () => check('after Escape in the Studio the chapter you are in is said', async () => {
    const p = await t.page('#studio/ms-road/01', { ready: '.cm-content .cm-line', init: listen }); await p.waitForFunction(() => document.activeElement.matches('.cm-content')); await p.evaluate(() => { window.heard = []; });
    await p.keyboard.press('Escape'); await p.waitForFunction(() => document.activeElement === document.body); await said(p, 'The Toll');
  }),

  () => check('D says whether it is day or night now', async () => {
    const p = await t.page('#library', { ready: '.page.library', query: '?nohint&theme=mordant', init: listen }), light = () => p.evaluate(() => document.documentElement.dataset.light), was = await light();
    await p.keyboard.press('d'); await said(p, was === 'day' ? 'Night' : 'Day'); await p.waitForFunction((l) => document.documentElement.dataset.light !== l, was);
  }),

  () => check('the list of keys has quoting from the book beside the page, and moving a chapter', async () => {
    const p = await t.page('#settings/keys', { ready: '.set-sheet' }), rows = await p.$$eval('.set-sheet dl > div', (l) => l.map((x) => [x.querySelector('dd').textContent, x.querySelector('dt').textContent]));
    ok(rows.some(([k, what]) => k === 'Q' && /quote/i.test(what)), 'no Q'); ok(rows.some(([k, what]) => /↑ ↓/.test(k) && /chapter/.test(what)), 'nothing moves a chapter');
  }),

  () => check('the ring of the keyboard goes round the count of a folder', async () => {
    const p = await t.page('#human-memory/notes', { ready: '.nc-dir', query: '?nohint&theme=mordant' }), [ring, digit, list, wide] = await p.evaluate(() => { const a = document.querySelector('.nc-dir'), r = document.createRange(); a.focus(); r.selectNodeContents(a.querySelector('b')); const s = getComputedStyle(a), l = document.querySelector('.nc-list'); return [a.getBoundingClientRect().right + parseFloat(s.outlineOffset), r.getBoundingClientRect().right, l.getBoundingClientRect().right, l.scrollWidth <= l.clientWidth]; });
    ok(ring - digit >= 2, `the line is ${ring - digit} px behind the last digit`); ok(ring < list && wide, 'the list cuts it');
  }),

  () => check('in high contrast every field has a ring: a note, a title, and the panels of the Studio', async () => {
    const ringed = (p, sel) => p.evaluate((sel) => { const e = document.querySelector(sel); e.focus(); const s = getComputedStyle(e); return document.activeElement === e && s.outlineStyle === 'solid' && parseFloat(s.outlineWidth) >= 2; }, sel);
    let p = await t.page('#reader/t-keeper-4'); await p.emulateMedia({ forcedColors: 'active' }); await note(p, 'Mine too'); ok(await ringed(p, '.note .nt'), 'the note'); await p.keyboard.press('Escape'); await p.keyboard.press('f'); await p.waitForSelector('.page-panel:not([hidden]) .pp-find'); ok(await ringed(p, '.page-panel:not([hidden]) .pp-find'), 'Search in the book');
    p = await t.page('#studio/ms-road/01', { ready: '.cm-content .cm-line' }); await p.emulateMedia({ forcedColors: 'active' }); await p.waitForFunction(() => document.activeElement.matches('.cm-content')); await p.keyboard.press('Alt+c'); await p.waitForSelector('.desk-panel:not([hidden]) .pp-book-more'); await p.click('.desk-panel:not([hidden]) .pp-book-more'); await p.waitForSelector('.desk-panel:not([hidden]) .pp-book'); ok(await ringed(p, '.desk-panel:not([hidden]) .pp-book'), 'the title of a manuscript'); ok(await ringed(p, '.desk-panel:not([hidden]) .pp-goal'), 'a number of words');
    p = await t.page('#library/w-keeper/details', { ready: '.bs-edit-btn' }); await p.emulateMedia({ forcedColors: 'active' }); await p.click('.bs-edit-btn'); await p.waitForSelector('.det-sheet:not([hidden]) textarea'); ok(await ringed(p, '.det-sheet textarea'), 'Details');
  }),
  ]);

  await check('Settings show a stanza with room before the next one', async () => {
    let p = await t.page(`#reader/t-${DANTE.slice(2)}-1`); await p.context().close();
    p = await t.page('#settings/look', { ready: '.look-lectern .look-words span' }); const lines = () => p.$$eval('.look-lectern .look-words > span', (l) => l.map((x) => x.textContent.trim()));
    if ((await lines()).length < 6) await p.evaluate(async (id) => { (await import('/ui/js/store.js')).store.set('last.reader', id); location.reload(); }, `t-${DANTE.slice(2)}-1`); await p.waitForFunction(() => /Midway/.test(document.querySelector('.look-lectern .look-words')?.textContent || ''));
    const shown = await lines(); ok(shown.length >= 7, `only ${shown.length} lines`); equal(shown.findIndex((l) => !l), 3, `the empty line in ${JSON.stringify(shown)}`);
  });
} catch (e) { t.errors.push(e.stack || String(e)); }
await t.finish();
