// Pictures in the running app: brought in by file, paste and drop, captioned in place, and never broken by the keys.
// Every check has its own archive.
import fs from 'node:fs';
import path from 'node:path';
import zlib from 'node:zlib';
import { turned } from '../ui/studio/picture.js';
import { openStudio, equal, ok } from './helpers/studio.mjs';

const t = await openStudio(), { check } = t.runner, PIC = 'pictures/lamp.png', L = (caption = '') => `![${caption}](${PIC})`;
const crc = (b) => { let c = ~0; for (const x of b) { c ^= x; for (let k = 0; k < 8; k++) c = c & 1 ? (c >>> 1) ^ 0xedb88320 : c >>> 1; } return ~c >>> 0; };
function png(w, h) {
  const part = (type, data) => { const out = Buffer.alloc(12 + data.length); out.writeUInt32BE(data.length, 0); out.write(type, 4, 'latin1'); data.copy(out, 8); out.writeUInt32BE(crc(out.subarray(4, 8 + data.length)), 8 + data.length); return out; }, head = Buffer.alloc(13); head.writeUInt32BE(w, 0); head.writeUInt32BE(h, 4); head[8] = 8; head[9] = 2;
  return Buffer.concat([Buffer.from([0x89, 0x50, 0x4e, 0x47, 13, 10, 26, 10]), part('IHDR', head), part('IDAT', zlib.deflateSync(Buffer.concat(Array(h).fill(Buffer.concat([Buffer.from([0]), Buffer.alloc(w * 3, 90)]))))), part('IEND', Buffer.alloc(0))]);
}
const LAMP = png(300, 120);
async function open(text, kept = true) {
  const a = await t.archive({ title: 'Lamps', kind: 'essay', chapters: [{ n: 1, title: 'Lamps', text }] }); if (kept) { fs.mkdirSync(path.join(a.at, 'pictures')); fs.writeFileSync(path.join(a.at, PIC), LAMP); }
  const p = t.watch(await (await t.context()).newPage()); await p.goto(`${a.base}/ui/index.html?theme=mordant&nohint#studio/${t.MS}/01`, { timeout: 45000 }); await p.waitForFunction(() => window.AX?.state.page?.view); await p.evaluate(() => document.fonts.ready);
  return { a, p, file: () => a.files()['01'] };
}
const within = async (what, name) => { for (let i = 0; i < 200; i++) { if (await what()) return; await new Promise((r) => setTimeout(r, 50)); } throw new Error('never: ' + (name.call ? name() : name)); };
const put = (p, text, end = true) => p.evaluate(([text, end]) => { const v = AX.state.page.view, at = v.state.doc.toString().indexOf(text) + (end ? text.length : 0); v.dispatch({ selection: { anchor: at }, scrollIntoView: true }); v.focus(); }, [text, end]);
const select = (p, from, to) => p.evaluate(([a, b]) => { const v = AX.state.page.view, d = v.state.doc.toString(); v.dispatch({ selection: { anchor: d.indexOf(a), head: d.indexOf(b) + b.length } }); v.focus(); }, [from, to]);
const words = (p) => p.evaluate(() => { const v = AX.state.page.view, d = v.state.doc.toString(); return d.slice(d.indexOf('\n') + 1); }), press = async (p, ...keys) => { for (const k of keys) await p.keyboard.press(k); };
const shown = (p, n = 1) => p.waitForFunction((n) => [...document.querySelectorAll('.ed-plate img')].filter((i) => i.naturalWidth).length === n, n);

const checks = [
  () => check('a file you choose stands after the paragraph, and what you type next is its caption', async () => {
    const { a, p, file } = await open('One.\n\nTwo.', false); await put(p, 'One', true); await p.setInputFiles('.desk-host input[type=file]', { name: 'Lamp.PNG', mimeType: 'image/png', buffer: LAMP }); await shown(p); await p.keyboard.type('Lit at four.');
    await within(() => file() === `One.\n\n${L('Lit at four.')}\n\nTwo.`, 'in the file: ' + file()); ok(fs.readFileSync(path.join(a.at, PIC)).equals(LAMP), 'the picture as it was'); ok(!(await p.textContent('.cm-content')).includes('pictures/'), 'its line is not seen'); equal(await p.locator('.read-n').textContent().then((x) => parseInt(x)), 5, 'only words are counted');
    await press(p, 'Enter'); await p.keyboard.type('After.'); await within(() => file() === `One.\n\n${L('Lit at four.')}\n\nAfter.\n\nTwo.`, 'under it: ' + file()); for (let i = 0; i < 6 && file() !== 'One.\n\nTwo.'; i++) { await press(p, 'Control+z'); await p.waitForTimeout(80); } await within(() => file() === 'One.\n\nTwo.', 'undone: ' + file());
  }),
  () => check('one pasted, and one dropped, come in; words on the clipboard come first', async () => {
    const { p, file } = await open('One.', false); await put(p, 'One.');
    const give = (kind, text) => p.evaluate(async ([kind, text, b64]) => { const d = new DataTransfer(), bytes = Uint8Array.from(atob(b64), (c) => c.charCodeAt(0)); d.items.add(new File([bytes], kind + '.png', { type: 'image/png' })); if (text) d.setData('text/plain', text); const el = document.querySelector('.cm-content'), r = el.querySelector('.ed-p').getBoundingClientRect(); el.dispatchEvent(kind === 'paste' ? new ClipboardEvent('paste', { clipboardData: d, bubbles: true, cancelable: true }) : new DragEvent('drop', { dataTransfer: d, bubbles: true, cancelable: true, clientX: r.left + 20, clientY: r.top + 8 })); }, [kind, text, LAMP.toString('base64')]);
    await give('paste'); await within(() => file() === 'One.\n\n![](pictures/paste.png)', 'pasted: ' + file()); await shown(p); await give('drop'); await within(() => file() === 'One.\n\n![](pictures/drop.png)\n\n![](pictures/paste.png)', () => 'dropped: ' + file()); await shown(p, 2); await put(p, 'One.'); await give('paste', ' Two.'); await within(() => file().startsWith('One. Two.\n\n![](pictures/drop.png)'), 'words: ' + file());
  }),
  () => check('a photograph lying on its side, put in the folder by hand, stands as it is seen', async () => {
    const { p } = await open('One.'); await p.route('**/pictures', (r) => r.fulfill({ json: { pictures: [{ name: 'lamp.png', width: 120, height: 300 }] } })); await p.evaluate((l) => { const v = AX.state.page.view; v.dispatch({ changes: { from: v.state.doc.length, insert: '\n\n' + l } }); }, L('Lamp')); await shown(p); await p.waitForTimeout(700); await p.reload(); await shown(p); await p.waitForFunction(() => { const r = document.querySelector('.ed-plate img').getBoundingClientRect(); return Math.abs(r.width / r.height - 2.5) < .05; });
  }),
  () => check('it stands where you dropped it, also when you go on writing somewhere else while it is being kept', async () => {
    const { p, file } = await open('One.\n\nTwo.', false); await put(p, 'One.'); let free; const held = new Promise((d) => { free = d; }); await p.route('**/pictures?name=*', async (r) => { await held; await r.continue(); });
    await p.setInputFiles('.desk-host input[type=file]', { name: 'lamp.png', mimeType: 'image/png', buffer: LAMP }); await p.waitForTimeout(100); await put(p, 'Two.'); await p.keyboard.type(' Three'); free(); await shown(p); await p.keyboard.type(' and four.'); await within(() => file() === `One.\n\n${L()}\n\nTwo. Three and four.`, () => file());
  }),
  () => check('what cannot be read is said, and nothing changes', async () => {
    const { p, file } = await open('One.', false); await put(p, 'One.'); await p.setInputFiles('.desk-host input[type=file]', { name: 'broken.png', mimeType: 'image/png', buffer: Buffer.from('no') }); await p.waitForSelector('.read-status:has-text("broken.png could not be brought in")'); equal(file(), 'One.', 'as it was');
  }),
  () => check('a picture you can see but Word cannot hold is kept as one it can', async () => {
    const { a, p, file } = await open('One.', false); await put(p, 'One.'); await p.setInputFiles('.desk-host input[type=file]', { name: 'plan.svg', mimeType: 'image/svg+xml', buffer: Buffer.from('<svg xmlns="http://www.w3.org/2000/svg" width="200" height="100"><rect width="90" height="90"/></svg>') }); await within(() => file().includes('pictures/plan.png'), 'drawn once more: ' + file()); equal([...fs.readFileSync(path.join(a.at, 'pictures/plan.png')).subarray(1, 4)], [0x50, 0x4e, 0x47], 'a PNG'); equal(turned(new Uint8Array(LAMP)), false, 'not turned');
  }),
  () => check('Enter, Backspace and Delete keep to what you see', async () => {
    const text = `One.\n\n${L('Lit')}\n\nTwo.`, { p } = await open(text); await shown(p); const is = async (want, name) => equal(await words(p), want, name);
    await put(p, 'Lit'); await press(p, 'Delete'); await is(text, 'Delete after a caption'); await put(p, 'Two', false); await press(p, 'Backspace'); await is(text, 'Backspace under a picture'); await p.keyboard.type('!'); await is(text.replace('Lit', 'Lit!'), 'goes to its caption'); await press(p, 'Backspace');
    await put(p, 'One.'); await press(p, 'Delete'); await p.keyboard.type('A '); await is(text.replace('Lit', 'A Lit'), 'Delete before a picture'); await press(p, 'Backspace', 'Backspace', 'Enter'); await is(`One.\n\n\n\n${L('Lit')}\n\nTwo.`, 'Enter before a caption makes room above'); await press(p, 'Delete'); await is(text, 'and Delete takes it back');
    await press(p, 'Backspace'); await is('One.\n\nLit\n\nTwo.', 'Backspace before a caption takes the picture and leaves the words'); await press(p, 'Control+z'); await is(text, 'undone'); await put(p, 'Lit'); await press(p, 'Backspace', 'Backspace', 'Backspace'); await is(`One.\n\n${L()}\n\nTwo.`, 'no caption'); await p.waitForSelector('.uncaptioned'); await press(p, 'Backspace'); await is('One.\n\n\n\nTwo.', 'then the picture');
  }),
  () => check('choosing across a picture never leaves half of it', async () => {
    const text = `One two.\n\n${L('Lit at four')}\n\nThree four.`, { p } = await open(text); await shown(p); const reset = async () => { await press(p, 'Control+z'); equal(await words(p), text, 'one undo'); };
    await select(p, 'two', 'Lit'); await press(p, 'Backspace'); equal(await words(p), `One \n\n${L(' at four')}\n\nThree four.`, 'from above into the caption'); await reset();
    await select(p, 'at four', 'Three'); await press(p, 'Backspace'); equal(await words(p), `One two.\n\n${L('Lit ')}\n\n four.`, 'from the caption down'); await reset();
    await select(p, 'two', 'Three'); await p.keyboard.type('x'); equal(await words(p), 'One x four.', 'all of it'); await press(p, 'Control+z'); await select(p, 'at', 'four'); await p.evaluate(() => navigator.clipboard.writeText('by\nsix')); await press(p, 'Control+v'); equal(await words(p), text.replace('at four', 'by six'), 'a caption stays on one line');
  }),
  () => check('going up and down passes through the caption; the caret is never in the hidden part', async () => {
    const { p } = await open(`One.\n\n${L('Lit')}\n\nTwo.`); await shown(p); await put(p, 'One.'); const where = () => p.evaluate(() => { const v = AX.state.page.view, h = v.state.selection.main.head, l = v.state.doc.lineAt(h); return l.text.startsWith('![') ? h - l.from : l.text; }); await press(p, 'ArrowRight'); equal(await where(), 2, 'before the caption'); await press(p, 'End'); equal(await where(), 5, 'after it'); await press(p, 'ArrowRight'); equal(await where(), 'Two.', 'on to the next'); await press(p, 'ArrowLeft'); equal(await where(), 5, 'and back'); await p.click('.ed-plate'); const n = await where(); ok(n >= 2 && n <= 5, 'pressing the picture goes to its caption: ' + n);
  }),
  () => check('finding and replacing meet the caption, never the name of the file', async () => {
    const { p, file } = await open(`The lamp burned.\n\n${L('A warm lamp room')}\n\n${L('A warm room')}\n\nAnother lamp.`); await shown(p, 2); await press(p, 'Control+h'); await p.fill('.desk-panel input[aria-label="Find"]', 'lamp'); await p.waitForFunction(() => document.querySelector('.desk-panel .pp-count')?.textContent === '4'); ok(!/!\[|\]\(|pictures/.test(await p.textContent('#find-list')), 'no signs in the list: ' + await p.textContent('#find-list'));
    await p.fill('.desk-panel input[aria-label="Replace with"]', 'lantern'); await p.locator('.pp-row .pp-leave').first().click(); await p.click('.pp-foot .pp-do'); await within(() => file() === `The lantern burned.\n\n${L('A warm lantern room')}\n\n${L('A warm room')}\n\nAnother lantern.`, 'replaced: ' + file());
  }),
  () => check('a new chapter begins before a picture or after it, never inside', async () => {
    const text = `One.\n\n${L('A warm room')}\n\nTwo.`, { a, p } = await open(text); await shown(p); const files = () => { const { '01': first, ...more } = a.files(); return [first, Object.values(more).at(-1)]; }, reset = async () => { await press(p, 'Control+z'); await within(() => a.files()['01'] === text, 'undone: ' + a.files()['01']); };
    for (const at of ['A warm', 'A warm room']) { await put(p, at); await press(p, 'Control+Enter'); await within(() => files()[0] === `One.\n\n${L('A warm room')}` && files()[1] === 'Two.', 'after it: ' + JSON.stringify(files())); await reset(); }
    for (const at of [['A warm', false], ['One.', true]]) { await put(p, ...at); await press(p, 'Control+Enter'); await within(() => files()[0] === 'One.' && files()[1] === `${L('A warm room')}\n\nTwo.`, 'before it: ' + JSON.stringify(files())); await p.evaluate(async () => { const v = AX.state.page.view, { joinUp } = await import('/ui/studio/text.js'); v.dispatch(joinUp(v.state, 1)); v.focus(); }); await p.keyboard.type('x'); await within(() => a.files()['01'] === text.replace('A warm', 'xA warm'), 'joined again, and the caret is in the caption: ' + a.files()['01']); await press(p, 'Backspace'); await within(() => a.files()['01'] === text, 'as it was'); }
  }),
  () => check('a caption can cite: Enter and pressing both put the whole citation in', async () => {
    const { a, p, file } = await open(`One.\n\n${L('A room')}\n\n${L()}\n\nTwo.`); fs.mkdirSync(path.join(a.dir, 'scholar/sources'), { recursive: true }); fs.writeFileSync(path.join(a.dir, 'scholar/sources/melville1851.json'), JSON.stringify({ id: 'melville1851', type: 'book', title: 'The Whale', author: [{ family: 'Melville', given: 'Herman' }], issued: { 'date-parts': [[1851]] } })); await p.reload(); await p.waitForFunction(() => window.AX?.state.page?.view); await shown(p, 2);
    await put(p, 'A room'); await p.keyboard.type(' @melv, 42'); await p.waitForSelector('.cite-row[aria-selected=true]'); await press(p, 'Enter'); await p.keyboard.type('.'); await within(() => file().includes(L('A room [@melville1851, 42].')), 'by Enter: ' + file()); await p.waitForFunction(() => document.querySelector('.ed-picture .ed-cite.as-note')); equal(await p.locator('.ed-plate').count(), 2, 'both pictures stand');
    await put(p, '![]'); await press(p, 'ArrowLeft'); await p.evaluate(() => { const v = AX.state.page.view; v.dispatch({ selection: { anchor: v.state.doc.toString().indexOf('![]') + 2 } }); }); await p.keyboard.type('@melv'); await p.click('.cite-row'); await within(() => file().includes(L('[@melville1851]')), 'by pressing: ' + file()); await press(p, 'Enter'); await p.keyboard.type('Under.'); await within(() => file().includes(L('[@melville1851]') + '\n\nUnder.'), 'Enter goes on under it: ' + file());
  }),
  () => check('a missing file is said by name, and a picture elsewhere on the net is not fetched', async () => {
    const asked = [], text = '![Gone](pictures/gone.png)\n\n![Far](https://example.org/a.png)\n\nEnd.', { p, file } = await open(text, false); p.on('request', (r) => { if (r.url().includes('example.org')) asked.push(r.url()); }); await p.waitForSelector('.ed-plate.gone:has-text("gone.png is missing")'); equal(await p.locator('.ed-plate').count(), 1, 'only its own'); await p.waitForTimeout(200); equal([asked, file()], [[], text], 'nothing fetched, nothing changed');
  }),
  () => check('the caption is in sight when a picture comes in, and your place is kept when the pictures above it arrive late', async () => {
    const long = Array.from({ length: 12 }, (_, i) => `Paragraph ${i} has enough words in it to fill the line and go on to the next one, as paragraphs do when they are written.`).join('\n\n'), { a, p, file } = await open(long, false); fs.mkdirSync(path.join(a.at, 'pictures'), { recursive: true }); const tall = png(700, 600), sight = () => p.evaluate(() => { const v = AX.state.page.view, c = v.coordsAtPos(v.state.selection.main.head), b = document.querySelector('.writing-page').getBoundingClientRect(); return { above: c.top - b.top, under: b.bottom - c.bottom }; });
    let first; const early = new Promise((d) => { first = d; }); await p.route('**/pictures/lamp.png', async (r) => { await early; await r.continue(); }); await put(p, 'Paragraph 2 has');
    await p.evaluate(() => { const o = new MutationObserver(() => { if (document.querySelector('.ed-plate')) { o.disconnect(); document.fonts.dispatchEvent(new Event('loadingdone')); } }); o.observe(document.querySelector('.cm-content'), { childList: true, subtree: true }); });   // the caption's face arrives just then
    await p.setInputFiles('.desk-host input[type=file]', { name: 'lamp.png', mimeType: 'image/png', buffer: tall }); await p.waitForSelector('.ed-plate'); const room = () => p.evaluate(() => { const r = document.querySelector('.ed-plate img').getBoundingClientRect(); return [Math.round(r.width), Math.round(r.height)]; }), kept = await room(); ok(kept[1] > 300, 'room is kept before it is there: ' + kept); first(); await shown(p); equal(await room(), kept, 'and it fills just that'); await p.unroute('**/pictures/lamp.png'); let s, calm = 0; const seen = async () => { s = await sight(); calm = s.above > 40 && s.under > 60 ? calm + 1 : 0; return calm >= 4; }; await within(seen, 'the caption comes in sight and stays').catch((e) => { throw new Error(e.message + ' ' + JSON.stringify(s)); });
    await put(p, 'Paragraph 4 has'); await within(() => file().includes('lamp.png'), 'kept'); await p.waitForTimeout(400); let come; const held = new Promise((d) => { come = d; }); await p.route('**/pictures/lamp.png', async (r) => { await held; await r.continue(); }); await p.reload(); await p.waitForFunction(() => window.AX?.state.page?.view); let was = await sight(), still = 0; await within(async () => { const now = await sight(); still = now.above > 0 && now.under > 60 && Math.abs(now.above - was.above) < 1 ? still + 1 : 0; was = now; await p.waitForTimeout(80); return still >= 5; }, 'the page came to rest'); come(); await shown(p); await p.waitForTimeout(200); const is = await sight(); ok(Math.abs(is.above - was.above) < 30 && is.under > 60, 'the line stays: ' + JSON.stringify([was, is]));
  }),
];
let next = 0; await Promise.all([0, 1, 2].map(async () => { while (next < checks.length) await checks[next++](); }));
await t.finish();
