// Nothing written yet: the Studio is a blank sheet, and the first word on it begins the piece.
import fs from 'node:fs';
import path from 'node:path';
import { openStudio, equal, ok } from './helpers/studio.mjs';
import { ALL_THEMES } from './ui-harness.mjs';

const t = await openStudio(), { check } = t.runner;
async function open(a, { theme = 'mordant', hash = '#studio', ...how } = {}) { const p = t.watch(await (await t.context(how)).newPage()); await p.goto(`${a.base}/ui/index.html?theme=${theme}&nohint${hash}`, { timeout: 45000 }); if (hash === '#studio') await ready(p); return p; }
const ready = (p) => p.waitForFunction(() => document.activeElement?.classList.contains('blank-text')).then(() => p.evaluate(() => document.fonts.ready)), writing = (p) => p.waitForFunction(() => window.AX?.state.page?.view && document.activeElement?.closest('.cm-content') && !document.querySelector('.blank-table'));
const all = (a) => { const d = path.join(a.dir, 'manuscripts'); return fs.existsSync(d) ? fs.readdirSync(d).map((id) => { const at = path.join(d, id), files = fs.readdirSync(at).filter((f) => f.endsWith('.md')); try { const m = JSON.parse(fs.readFileSync(path.join(at, 'manuscript.json'), 'utf8')); return { title: m.title, kind: m.kind, text: files.map((f) => fs.readFileSync(path.join(at, f), 'utf8').trim()).join('|') }; } catch { return null; } }) : []; };
const within = async (fn, why) => { for (let i = 0; i < 150; i++) { if (fn()) return; await new Promise((r) => setTimeout(r, 100)); } throw new Error(why + ': ' + JSON.stringify(fn.of?.())); }, becomes = (a, want, why) => within(Object.assign(() => JSON.stringify(all(a)) === JSON.stringify(want), { of: () => all(a) }), why);
/** Where the first letter of the text stands, and how it is set. */
const first = (p) => p.evaluate(() => { const area = document.querySelector('.blank-table:not(.blank-gone) .blank-text'), el = area || document.querySelectorAll('.cm-content .cm-line')[1], c = getComputedStyle(el), b = el.getBoundingClientRect(); return { x: Math.round(b.x + parseFloat(c.paddingInlineStart)), y: Math.round(b.y), set: [c.fontSize, c.lineHeight, c.fontWeight, c.color, c.fontFamily].join() }; });

const checks = [
  () => check('the caret is on the sheet, the first word begins the piece, no key is lost, and the words stay where they are', async () => {
    const a = await t.archive(null), p = await open(a), was = await first(p); equal(all(a), [], 'nothing is made before you write'); await p.keyboard.type('"Come in," she said -- twice.', { delay: 6 }); await p.keyboard.press('Enter'); await p.keyboard.type('Nobody came.', { delay: 6 }); await writing(p); await p.keyboard.type(' It rained.'); const now = await first(p);
    await becomes(a, [{ title: 'Untitled', kind: 'novel', text: '“Come in,” she said — twice.\n\nNobody came. It rained.' }], 'every word, as the Studio sets it'); ok(Math.abs(now.x - was.x) < 2 && Math.abs(now.y - was.y) < 3, 'nothing moves: ' + JSON.stringify([was, now])); equal(now.set, was.set, 'nor looks otherwise');
    equal(await p.evaluate(() => [location.hash, document.querySelectorAll('.desk-host').length]), ['#studio/ms-untitled/01', 1], 'you are in it'); await p.reload(); await p.waitForFunction(() => window.AX?.state.page?.view); ok((await p.evaluate(() => AX.state.page.view.state.doc.toString())).includes('It rained.'), 'and again when you come back');
  }),
  () => check('the title can come first, and what it is to be: up leads to it, Enter goes on to the text', async () => {
    const a = await t.archive(null), p = await open(a); await p.keyboard.press('ArrowUp'); equal(await p.evaluate(() => document.activeElement.className), 'blank-title'); await p.click('.begin-kinds [data-id=essay]'); await p.focus('.blank-title'); await p.keyboard.type('On Salt'); equal(all(a), [], 'a title alone makes nothing yet');
    await p.keyboard.press('ArrowDown'); equal(await p.evaluate(() => document.activeElement.className), 'blank-text'); await p.keyboard.press('ArrowUp'); await p.keyboard.press('Enter'); await p.keyboard.type('It keeps.', { delay: 6 }); await writing(p); await becomes(a, [{ title: 'On Salt', kind: 'essay', text: 'It keeps.' }], 'both');
  }),
  () => check('what you paste first is there, with its italics, and what you type after it stands after it', async () => {
    const a = await t.archive(null), p = await open(a); await p.evaluate(() => { const d = new DataTransfer(); d.setData('text/plain', 'The tide was out.\n\nAda counted twice.'); d.setData('text/html', '<p>The tide was <em>out</em>.</p><p>Ada counted twice.</p>'); document.activeElement.dispatchEvent(new ClipboardEvent('paste', { clipboardData: d, bubbles: true, cancelable: true })); });
    await p.keyboard.type(' Then she went.', { delay: 6 }); await writing(p); await becomes(a, [{ title: 'Untitled', kind: 'novel', text: 'The tide was *out*.\n\nAda counted twice. Then she went.' }], 'all of it');
  }),
  () => check('while the archive is slow you go on writing; when it refuses, it says so, your words stay, and one piece is made of them', async () => {
    const a = await t.archive(null), p = await open(a); let how = 'refuse'; await p.route('**/api/manuscripts', async (r) => { if (r.request().method() !== 'POST') return r.fallback(); if (how === 'refuse') return r.fulfill({ status: 500, json: { error: 'The disk is full.' } }); await new Promise((d) => setTimeout(d, 700)); return r.fallback(); });
    await p.keyboard.type('Rain'); await p.waitForFunction(() => document.querySelector('.begin-said').textContent.includes('It could not be begun.')); equal(await p.inputValue('.blank-text'), 'Rain'); equal(all(a), []); await p.reload(); await ready(p); equal(await p.inputValue('.blank-text'), 'Rain', 'also when the window is opened again');
    how = 'slow'; await p.keyboard.press('End'); await p.keyboard.type(' came inn', { delay: 6 }); await p.keyboard.press('Backspace'); await p.keyboard.type('. It stayed.', { delay: 40 }); await writing(p); await becomes(a, [{ title: 'Untitled', kind: 'novel', text: 'Rain came in. It stayed.' }], 'one piece');
  }),
  () => check('leave at once, or close the window: the first words are in the archive all the same', async () => {
    const a = await t.archive(null), p = await open(a); let go; const held = new Promise((r) => { go = r; }); await p.route('**/api/manuscripts', async (r) => { if (r.request().method() === 'POST') await held; return r.fallback(); }); await p.keyboard.type('Salt first.'); await p.evaluate(() => { location.hash = '#library'; }); await p.waitForSelector('.page.library'); go(); await becomes(a, [{ title: 'Untitled', kind: 'novel', text: 'Salt first.' }], 'left'); await p.context().close();
    const b = await t.archive(null), q = await open(b); await q.route('**/api/manuscripts/*/draft', () => { /* the Studio never opens */ }); await q.keyboard.type('Salt again.'); await within(() => all(b).length === 1, 'made'); await q.unroute('**/api/manuscripts/*/draft'); await q.reload(); await q.waitForFunction(() => window.AX?.state.page?.view); await becomes(b, [{ title: 'Untitled', kind: 'novel', text: 'Salt again.' }], 'closed');
  }),
  () => check('a number pressed on the way through begins nothing, and one made elsewhere takes the place of the blank sheet', async () => {
    const a = await t.archive(null), p = await open(a, { hash: '#library' }); await p.waitForSelector('.page.library'); await p.evaluate(() => document.activeElement?.blur()); await p.waitForTimeout(800); await p.keyboard.press('3'); await ready(p); await p.waitForTimeout(800); await p.keyboard.press('4'); await p.waitForFunction(() => AX.state.route.surface === 'human-memory'); await p.evaluate(() => { location.hash = '#studio'; }); await ready(p); equal([await p.inputValue('.blank-text'), all(a).length], ['', 0], 'nothing');
    await a.api('POST', '/api/manuscripts', { title: 'Lamps', kind: 'essay' }); await p.waitForFunction(() => document.querySelector('.begin-name')?.textContent === 'Lamps' && !document.querySelector('.blank-table'));
  }),
  () => check('in every theme, by day and by night, in a narrow window and a wide one the sheet is whole, its words can be read, and what stands beside it is outside it', async () => {
    const a = await t.archive(null); await Promise.all([[1280, 800, 'light'], [1920, 1080, 'dark'], [700, 800, 'light']].map(async ([width, height, colorScheme]) => { const p = await open(a, { viewport: { width, height }, colorScheme });
      for (const theme of ALL_THEMES) { await p.evaluate((x) => AX.userSetTheme(x), theme); await p.waitForFunction((x) => document.documentElement.dataset.theme === x && document.querySelector('.blank-sheet'), theme); await p.waitForTimeout(250);
        const s = await p.evaluate(() => { const c = document.createElement('canvas').getContext('2d', { willReadFrequently: true }), light = (x) => { c.clearRect(0, 0, 1, 1); c.fillStyle = x; c.fillRect(0, 0, 1, 1); const d = [...c.getImageData(0, 0, 1, 1).data].slice(0, 3).map((v) => { v /= 255; return v <= .03928 ? v / 12.92 : ((v + .055) / 1.055) ** 2.4; }); return .2126 * d[0] + .7152 * d[1] + .0722 * d[2]; }, box = (q) => { const b = document.querySelector(q).getBoundingClientRect(); return [b.left, b.right, b.top, b.bottom].map(Math.round); }, sheet = document.querySelector('.blank-sheet'), text = document.querySelector('.blank-text'), a = light(getComputedStyle(sheet).backgroundColor), b = light(getComputedStyle(text).color), table = document.querySelector('.blank-table');
          return { sheet: box('.blank-sheet'), text: box('.blank-text'), title: box('.blank-title'), beside: box('.blank-beside'), apart: (Math.max(a, b) + .05) / (Math.min(a, b) + .05), over: table.scrollWidth - table.clientWidth }; }), where = `${theme} at ${width}: ${JSON.stringify(s)}`;
        ok(s.apart >= 7, 'the words stand out, ' + where); ok(s.sheet[0] >= 0 && s.sheet[1] <= width && s.text[0] > s.sheet[0] + 12 && s.text[1] < s.sheet[1] - 12 && s.title[2] > s.sheet[2] && s.text[2] >= s.title[3], 'in the sheet, ' + where); ok(s.beside[1] <= width && (s.beside[0] >= s.sheet[1] || s.beside[3] <= s.sheet[2]), 'beside it, ' + where); ok(s.over <= 0, 'nothing to the side, ' + where); }
      await p.context().close(); }));
  }),
];
await Promise.all([0, 1, 2].map(async () => { while (checks.length) await checks.shift()(); }));
await t.finish();
