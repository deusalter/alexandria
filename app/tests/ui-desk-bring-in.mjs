// Bringing a draft in: how it will be cut is seen and changed before anything is kept, and not a word is lost.
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { authenticateContext, createRunner, launchBrowser, startRealServer, waitForCondition } from './ui-harness.mjs';
import { equal, ok } from './helpers/bare.mjs';
import { draws, head, p as para, png, says, under, word } from './helpers/word-draft.mjs';
import { cut, gapsOf, join } from '../ui/desk/bringin.js';

const root = fs.mkdtempSync(path.join(os.tmpdir(), 'alex-bring-')), browser = await launchBrowser(), { check, finish } = createRunner(), errors = [];
const dir = path.join(root, 'archive'), at = path.join(dir, 'manuscripts'); fs.mkdirSync(dir); const server = await startRealServer({ archiveDir: dir, keepArchive: true });
const metaOf = (id) => JSON.parse(fs.readFileSync(path.join(at, id, 'manuscript.json'), 'utf8')), kept = (title) => fs.existsSync(at) ? fs.readdirSync(at).filter((n) => n.startsWith('ms-') && metaOf(n).title === title) : [];
const DRAFT = '# The Long Water\n\n## Rain\n\nIt rained all night.\n\nThe mill stood empty.\n\nWeir\n\nThe water went over.\n\n## Morning\n\nNobody came.\n';
async function open() {
  const c = await browser.newContext({ viewport: { width: 1280, height: 800 }, reducedMotion: 'reduce' }); await authenticateContext(c, server); const p = await c.newPage(); p.setDefaultTimeout(15000); p.on('pageerror', (e) => errors.push(e.message));
  await p.goto(`${server.baseUrl}/ui/index.html?theme=mordant&nohint#bring-in`, { timeout: 45000 }); await p.waitForSelector('.bring-none');
  const give = (name, body) => p.setInputFiles('.bringin input[type=file]', { name, mimeType: 'application/octet-stream', buffer: Buffer.from(body) });
  const names = () => p.locator('.bring-row').evaluateAll((all) => all.map((r) => { const i = r.querySelector('input'); return i.value || i.placeholder; }));
  return { p, give, names };
}
const act = (p, i, name) => p.locator('.bring-row').nth(i).locator('input').click().then(() => p.locator('.bring-row').nth(i).getByRole('button', { name }).click());

const checks = [
  () => check('a cut and a join lose no words, and a heading at the cut becomes the name', () => {
    const one = [{ title: 'Rain', text: 'One.\n\nWeir\n\nTwo.\r\n\r\nThree.', part: 1 }], gaps = gapsOf(one[0].text); equal(gaps.length, 3, 'gaps');
    const named = cut(one, 0, gaps[0]); equal(named.map((x) => [x.title, x.text, x.part]), [['Rain', 'One.', 1], ['Weir', 'Two.\r\n\r\nThree.', 1]], 'named'); equal(join(named, 1)[0].text, 'One.\n\n## Weir\n\nTwo.\r\n\r\nThree.', 'the name stays in the text');
    const plain = cut(one, 0, gaps[2]); equal(plain[1], { title: '', text: 'Three.', part: 1, mine: true }, 'plain'); equal(join(plain, 1)[0].text, 'One.\n\nWeir\n\nTwo.\n\nThree.', 'back as it was'); equal(join(one, 0), one, 'nothing above the first');
  }),
  () => check('a long title is shown whole, on one line for the file, and Enter goes on to your name', async () => {
    const { p, give } = await open(); await give('long.md', DRAFT); await p.waitForSelector('.bring-row'); const size = () => p.$eval('.bring-title', (x) => [x.clientHeight, x.scrollHeight - x.clientHeight, x.scrollWidth - x.clientWidth]), [one] = await size();
    await p.fill('.bring-title', 'The Long Water, or An Account\nof a Winter Spent Beside the Mill'); equal(await p.inputValue('.bring-title'), 'The Long Water, or An Account of a Winter Spent Beside the Mill', 'one line'); const [two, under, beside] = await size(); ok(two > one * 1.3 && under <= 1 && beside <= 0, `all of it: ${[one, two, under, beside]}`);
    await p.fill('.bring-title', 'The Long Water, or An Account of a Winter Spent Beside the Mill, with the Ice and the Geese and the Saws'); const [four, more] = await size(); ok(four > two && more <= 1, `four lines without a scrollbar: ${[four, more]}`); await p.fill('.bring-title', 'The Long Water, or An Account of a Winter Spent Beside the Mill'); await p.keyboard.press('Enter'); equal(await p.evaluate(() => document.activeElement.className), 'bring-by', 'on to your name'); await act(p, 1, 'Leave out'); await p.waitForSelector('.bring-row.out'); await p.focus('.bring-title'); await p.keyboard.press('End'); await p.keyboard.type('s'); await p.keyboard.press('Control+z'); equal([await p.inputValue('.bring-title'), await p.locator('.bring-row.out').count()], ['The Long Water, or An Account of a Winter Spent Beside the Mill', 1], 'Ctrl Z in it takes back a letter, not what you left out');
  }),
  () => check('a draft is divided, named, one chapter left out, and only then kept', async () => {
    const { p, give, names } = await open(); await give('long.md', DRAFT); await p.waitForSelector('.bring-row'); equal(await names(), ['Rain', 'Morning'], 'the file’s own'); ok(await p.evaluate(() => document.querySelector('.bring-n').getBoundingClientRect().left >= parseFloat(getComputedStyle(document.getElementById('head')).paddingLeft) - 0.5), 'a number stands in the margin'); equal(await p.inputValue('.bring-title'), 'The Long Water', 'title');
    const weir = await p.locator('.bring-piece p', { hasText: 'Weir' }).boundingBox(); await p.mouse.move(weir.x + 40, weir.y + 3); await p.click('.bring-cut span'); equal(await names(), ['Rain', 'Weir', 'Morning'], 'cut'); ok((await p.textContent('.bring-do .primary')) === 'Bring in 3 chapters', 'counted');
    await act(p, 2, 'Leave out'); await p.locator('.bring-row input').nth(0).fill('Night'); await p.click('.bring-kind [data-id=essay]'); equal(kept('The Long Water'), [], 'nothing kept yet'); await p.click('.bring-do .primary'); await p.waitForFunction(() => location.hash.startsWith('#studio/'));
    const [id] = kept('The Long Water'), m = metaOf(id); equal([m.title, m.kind, m.chapters.map((c) => c.title)], ['The Long Water', 'essay', ['Night', 'Weir']], 'kept'); equal(m.chapters.map((c) => fs.readFileSync(path.join(at, id, path.basename(c.file)), 'utf8').trim()), ['It rained all night.\n\nThe mill stood empty.', 'The water went over.'], 'the words');
    await p.evaluate(() => { location.hash = '#bring-in'; }); await p.waitForSelector('.bringin.empty'); equal(await p.$eval('.bringin.empty', (x) => getComputedStyle(x).paddingTop), '0px', 'an empty page begins where a full one does'); await p.keyboard.press('Control+z'); equal([await p.isVisible('.bring-none h1'), errors], [true, []], 'nothing left to undo');
  }),
  () => check('by keyboard alone: cut, undo, join; and it is still there after going away', async () => {
    const { p, give, names } = await open(); await give('long.md', DRAFT); await p.waitForSelector('.bring-row'); await p.focus('.bring-text'); await p.keyboard.press('ArrowDown'); await p.waitForSelector('.bring-cut:not([hidden])'); await p.keyboard.press('Enter'); equal((await names()).length, 3, 'cut'); 
    await p.keyboard.press('Control+z'); equal(await names(), ['Rain', 'Morning'], 'undone'); await act(p, 1, 'Join above'); equal(await names(), ['Rain'], 'joined'); ok((await p.textContent('.bring-text')).includes('Morning'), 'its name stays'); equal(await p.textContent('.bring-do .primary'), 'Bring in', 'one');
    await p.evaluate(() => { location.hash = '#library'; }); await p.waitForSelector('.bringin', { state: 'detached' }); await p.evaluate(() => { location.hash = '#bring-in'; }); await p.waitForSelector('.bring-row'); equal(await names(), ['Rain'], 'still there');
  }),
  () => check('lengths follow the cuts, undo goes all the way back, and Search knows the way here', async () => {
    const { p, give, names } = await open(), lengths = () => p.locator('.bring-w').allTextContents(); await give('long.md', DRAFT); await p.waitForSelector('.bring-row'); equal(await lengths(), ['13', '2'], 'whole'); await p.focus('.bring-text');
    for (let i = 0; i < 2; i++) { await p.keyboard.press('ArrowDown'); await p.waitForSelector('.bring-cut:not([hidden])'); await p.keyboard.press('Enter'); } equal((await names()).length, 4, 'two cuts'); equal((await lengths()).reduce((n, w) => n + +w, 0) >= 14, true, 'counted again'); await p.keyboard.press('Control+z'); await p.keyboard.press('Control+z'); equal(await names(), ['Rain', 'Morning'], 'both undone'); equal(await lengths(), ['13', '2'], 'as before');
    await act(p, 1, 'Join above'); equal(await lengths(), ['16'], 'joined, with the name in it'); await p.keyboard.press('Control+z'); equal((await names()).length, 2, 'undone at once'); await act(p, 1, 'Leave out'); await p.locator('.bring-row input').nth(0).click(); await p.keyboard.type('y'); await p.keyboard.press('Control+z'); equal([(await names())[0], await p.locator('.bring-row.out').count()], ['Rain', 1], 'typing is undone first');
    await p.evaluate(() => { location.hash = '#library'; }); await p.waitForSelector('.bringin', { state: 'detached' }); await p.keyboard.press('Control+k'); await p.keyboard.type('bring in'); await p.getByText('Bring in a draft').first().click(); await p.waitForSelector('.bring-row'); equal(await p.isVisible('.bring-do >> text=Undo'), true, 'and undo is still there');
  }),
  () => check('a draft is one line from edge to edge that swells where you hold the file; then every chapter has a line as long as its words', async () => {
    const { p, give } = await open(), drawn = (s) => p.waitForFunction((q) => { const all = [...document.querySelectorAll(q)]; return all.length && all.every((x) => x.querySelector('svg')?.getBBox().width > 0); }, s);
    await drawn('.bring-thread'); equal(await p.$eval('.bring-thread svg', (x) => { const r = x.getBoundingClientRect(), m = document.getElementById('main').getBoundingClientRect(); return [Math.round(r.left - m.left), Math.round(r.right - m.right)]; }), [0, 0], 'edge to edge'); equal(await p.evaluate(() => { const x = document.querySelector('.page').parentElement; return x.scrollWidth - x.clientWidth; }), 0, 'nothing beside it');
    const over = (x) => p.evaluate((x) => { const d = new DataTransfer(), root = document.querySelector('.bringin'); d.items.add(new File(['a'], 'a.md')); root.dispatchEvent(new DragEvent('dragover', { bubbles: true, cancelable: true, clientX: x, clientY: 300, dataTransfer: d })); return document.querySelector('.bring-thread svg').innerHTML; }, x); const left = await over(200), right = await over(900); ok(left !== right && right === await over(903), 'it follows the file');
    await give('long.md', '# Three\n\n## One\n\n' + 'word '.repeat(400) + '\n\n## Two\n\n' + 'word '.repeat(100) + '\n\n## Three\n\n' + Array(40).fill('word '.repeat(5)).join('\n\n')); await drawn('.bring-long'); const [one, two, three] = await p.locator('.bring-long').evaluateAll((all) => all.map((x) => x.getBoundingClientRect().width)); ok(Math.abs(one / two - 4) < .1 && Math.abs(one / three - 2) < .1, `as long as their words: ${[one, two, three]}`);
    const kept = await p.locator('.bring-long').first().evaluateHandle((x) => x); await act(p, 1, 'Leave out'); ok(await kept.evaluate((x) => x.isConnected && !!x.querySelector('svg')), 'a line that has not changed is not drawn again'); await p.setViewportSize({ width: 1000, height: 800 }); await p.waitForFunction((was) => { const x = document.querySelector('.bring-long'), r = x.getBoundingClientRect().width; return r < was - 20 && x.querySelector('svg').getBBox().width <= r + 12; }, one);
    equal(await p.evaluate(() => { const out = document.querySelector('.bring-piece.out'); return [getComputedStyle(out).opacity, getComputedStyle(out.querySelector('p')).opacity]; }), ['1', '0.42'], 'the table between two sheets is as it was');
  }),
  () => check('a chapter of one word has a line too, and the line where you cut goes along when the window changes', async () => {
    const { p, give } = await open(); await give('short.md', '# Weir\n\n## One\n\n' + Array(12).fill('word '.repeat(60)).join('\n\n') + '\n\n## Two\n\nRain.\n'); await p.waitForFunction(() => document.querySelectorAll('.bring-long svg').length === 2);
    const thin = await p.evaluate(async () => { const { themeOrder, setTheme } = await import('/ui/js/themes.js'), was = document.documentElement.dataset.theme, out = [], long = () => [...document.querySelectorAll('.bring-long svg')].at(-1); for (const id of themeOrder) { const before = long()?.innerHTML; await setTheme(id); const until = performance.now() + 4000; while (performance.now() < until && !(long() && long().innerHTML !== before && long().getBBox().width >= 3)) await new Promise((r) => setTimeout(r, 40)); if (id !== was && !(long()?.getBBox().width >= 3)) out.push(id); } await setTheme(was); return out; }); equal(thin, [], 'nothing under a chapter of one word');
    await p.focus('.bring-text'); await p.keyboard.press('ArrowDown'); await p.waitForSelector('.bring-cut:not([hidden])'); const off = () => p.evaluate(() => { const m = document.querySelector('.bring-cut').getBoundingClientRect(), all = [...document.querySelectorAll('.bring-piece p')], i = all.findIndex((x) => x.getBoundingClientRect().top > m.top); return [Math.abs(m.width - all[i].getBoundingClientRect().width), Math.abs((m.top + m.bottom) / 2 - (all[i - 1].getBoundingClientRect().bottom + all[i].getBoundingClientRect().top) / 2)].every((x) => x < 2); });
    ok(await off(), 'the line is not between two paragraphs'); await p.setViewportSize({ width: 900, height: 800 }); await waitForCondition(off, 'the line stays behind');
  }),
  () => check('a file that cannot be read says so, and changes nothing', async () => {
    const { p, give, names } = await open(); await give('100% draft.docx', 'not a document'); await p.waitForFunction(() => document.querySelector('.bring-said').textContent.includes('100% draft.docx could not be read')); await give('пусто.txt', '   '); await p.waitForFunction(() => document.querySelector('.bring-said').textContent.includes('пусто.txt'));
    await give('Река.txt', 'The river.\n\nThe mill.'); await p.waitForSelector('.bring-row'); equal(await p.inputValue('.bring-title'), 'Река', 'its own name'); await p.fill('.bring-title', 'Before after'); await p.evaluate(() => document.querySelector('.bring-title').setSelectionRange(7, 7)); await p.keyboard.insertText('one\ntwo\n'); equal(await p.evaluate(() => { const t = document.querySelector('.bring-title'); return [t.value, t.selectionStart]; }), ['Before one two after', 15], 'lines pasted into it are one line, and you go on after them'); await p.fill('.bring-title', 'Before after'); await p.evaluate(() => document.querySelector('.bring-title').setSelectionRange(7, 7)); await p.context().grantPermissions(['clipboard-read', 'clipboard-write']); await p.evaluate(() => navigator.clipboard.writeText('one\r\ntwo\r\n')); await p.keyboard.press('Control+v'); equal(await p.evaluate(() => { const t = document.querySelector('.bring-title'); return [t.value, t.selectionStart]; }), ['Before one two after', 15], 'also as Windows ends its lines'); await give('Café l’été.txt', 'A word.'); await p.waitForFunction(() => document.querySelector('.bring-title').value === 'Café l’été'); await give('x.pdf', '%PDF-'); await p.waitForFunction(() => document.querySelector('.bring-said').textContent.includes('x.pdf')); equal((await names()).length, 1, 'the open draft stays'); equal(kept('Река'), [], 'nothing kept');
  }),
  () => check('nothing can be changed while the draft is being brought in, and all of it is there when that failed', async () => {
    const { p, give, names } = await open(); await give('held.md', DRAFT.replace('The Long Water', 'Held')); await p.waitForSelector('.bring-row'); await act(p, 1, 'Leave out'); await act(p, 1, 'Bring back');
    let go = null, full = true; const held = new Promise((r) => { go = r; }); await p.route('**/api/drafts/import', async (r) => { await held; return full ? r.fulfill({ status: 507, json: { error: 'The disk is full.' } }) : r.continue(); });
    const undo = await p.locator('.bring-do').getByRole('button', { name: 'Undo' }).boundingBox(), rows = () => p.locator('.bring-row').evaluateAll((all) => all.map((r) => r.className.includes('out'))); await p.locator('.bring-do .primary').press('Enter'); await p.waitForSelector('.bringin.reading');
    await p.mouse.click(undo.x + undo.width / 2, undo.y + undo.height / 2); equal(await rows(), [false, false], 'Undo acted'); go(); await p.waitForFunction(() => document.querySelector('.bring-said').textContent.includes('The disk is full.'));
    equal([await names(), await p.evaluate(() => document.activeElement.textContent)], [['Rain', 'Morning'], 'Bring in 2 chapters'], 'as it was, and the keyboard with it'); full = false; await p.keyboard.press('Enter'); await p.waitForFunction(() => location.hash.startsWith('#studio/')); equal(kept('Held').length, 1, 'kept');
  }),
  () => check('the folder picker brings Markdown and Word into one draft, in parts', async () => {
    const dir = path.join(root, 'River');
    for (const part of ['Sea', 'Land']) fs.mkdirSync(path.join(dir, part), { recursive: true });
    fs.writeFileSync(path.join(dir, 'Sea', 'Bell.md'), 'Two bells.');
    fs.writeFileSync(path.join(dir, 'Land', 'Dawn.md'), 'The gulls.');
    fs.writeFileSync(path.join(dir, 'Land', 'Light.docx'), word(para(says('A window.'))));
    const { p, names } = await open();
    const [picker] = await Promise.all([p.waitForEvent('filechooser'), p.getByRole('button', { name: 'Bring in a folder' }).press('Enter')]);
    await picker.setFiles(dir);
    await p.waitForSelector('.bring-row');
    equal(await p.inputValue('.bring-title'), 'River', 'the name of the folder');
    equal(await p.locator('.bring-part').allTextContents(), ['Land', 'Sea'], 'the parts');
    equal(await names(), ['Dawn', 'Light', 'Bell'], 'both kinds of files');
  }),
  () => check('a Scrivener project is brought in as the folder it is, chosen or dropped', async () => {
    const at = (...p) => path.join(root, 'shelf', ...p), put = (name, words) => { fs.mkdirSync(path.dirname(at(name)), { recursive: true }); fs.writeFileSync(at(name), words); }, item = (id, title, more = '') => `<BinderItem UUID="${id}" Type="${more ? 'Folder' : 'Text'}"><Title>${title}</Title>${more && `<Children>${more}</Children>`}</BinderItem>`, rtf = (t) => `{\\rtf1\\ansi\\ansicpg1252\\pard ${t}\\par}`;
    const project = (name) => `<?xml version="1.0" encoding="UTF-8"?><ScrivenerProject Identifier="P" Version="2.0"><Binder><BinderItem UUID="D" Type="DraftFolder"><Title>Draft</Title><Children>${item('A-1', name + ' at dawn')}${item('B-2', 'The Quarry', item('C-3', 'Morning') + item('D-4', 'Dusk'))}</Children></BinderItem></Binder></ScrivenerProject>`;
    put('Höfn.scriv/Höfn.scrivx', project('Harbour')); put('Höfn.scriv/Files/Data/A-1/content.rtf', rtf('The tide was out.')); put('Höfn.scriv/Files/Data/A-1/synopsis.txt', 'The quay, early.'); put('Höfn.scriv/Files/Data/C-3/content.rtf', rtf('Dust in the air.')); put('Höfn.scriv/Files/Data/D-4/content.rtf', rtf('Shadows filled the pit.')); put('Höfn.scriv/Files/Data/A-1/chart.png', 'no words'); put('Höfn.scriv/Snapshots/A-1.snapshots/old.rtf', rtf('An older state.')); put('Höfn.scriv/Snapshots/Höfn.scrivx', project('Older')); put('Plain/one.txt', 'Words.');
    const { p, names } = await open(), said = () => p.textContent('.bring-said'), words = () => p.locator('.bring-text').innerText();
    const choose = async (press, dir) => { const [asked] = await Promise.all([p.waitForEvent('filechooser'), press()]); await asked.setFiles(at(dir)); }, first = () => p.getByRole('button', { name: 'Bring in a folder' }).click();
    await choose(first, 'Plain'); await p.waitForFunction(() => document.querySelector('.bring-said').textContent); equal(await said(), 'Plain could not be read. There are no Markdown or Word files or Scrivener project in it.', 'another folder');
    await choose(first, 'Höfn.scriv'); await p.waitForSelector('.bring-row'); equal([await p.inputValue('.bring-title'), await names()], ['Höfn', ['Harbour at dawn', 'The Quarry']], 'its name and its chapters'); const read = await words(); for (const w of ['The tide was out.', 'Dust in the air.', 'Shadows filled the pit.']) ok(read.includes(w), 'missing: ' + w); ok(!/older state|no words/.test(read), 'more than the draft came');
    // Another one from the same place, and one dropped on the page: its files are given to a page some at a time.
    await choose(async () => { await p.getByRole('button', { name: 'Another draft' }).press('ArrowDown'); await p.getByRole('menuitem', { name: 'A folder' }).press('Enter'); }, 'Plain'); await p.waitForFunction(() => /There are no Markdown/.test(document.querySelector('.bring-said').textContent)); equal(await names(), ['Harbour at dawn', 'The Quarry'], 'what was there is still there');
    // While another is read, what you did to this one stays, whichever way you press Undo.
    let go; await p.route('**/api/drafts/preview', async (r) => { await new Promise((ok) => { go = ok; }); await r.continue(); }); await act(p, 1, 'Leave out'); const out = () => p.locator('.bring-row.out').count();
    await choose(async () => { await p.getByRole('button', { name: 'Another draft' }).press('Enter'); await p.getByRole('menuitem', { name: 'A folder' }).press('Enter'); }, 'Höfn.scriv'); await p.waitForFunction(() => /^Reading/.test(document.querySelector('.bring-said').textContent)); equal(await said(), 'Reading Höfn.scriv', 'called as you know it');
    await p.locator('.bring-do').getByRole('button', { name: 'Undo' }).click(); equal(await out(), 1, 'undone while another is read'); go(); await p.waitForFunction(() => !document.querySelector('.bring-row.out')); await p.unroute('**/api/drafts/preview');
    const drop = (files, folder) => p.evaluate(([all, folder]) => {
      const tree = {}; for (const [name, words] of all) { let at = tree; const steps = name.split('/'); for (const s of steps.slice(0, -1)) at = at[s] ||= {}; at[steps.at(-1)] = words; }
      const entry = (name, x) => typeof x === 'string' ? { name, isFile: true, isDirectory: false, file: (ok) => ok(new File([x], name)) } : { name, isFile: false, isDirectory: true, createReader: () => { const kids = Object.entries(x).map(([n, y]) => entry(n, y)); return { readEntries: (ok) => ok(kids.splice(0, 1)) }; } };
      const [name, what] = Object.entries(tree)[0], e = new Event('drop', { bubbles: true, cancelable: true }); Object.defineProperty(e, 'dataTransfer', { value: { types: ['Files'], files: [new File([folder ? '' : what], name)], items: [{ kind: 'file', webkitGetAsEntry: () => entry(name, what) }] } }); document.querySelector('.bringin').dispatchEvent(e);
    }, [files, folder]);
    await drop([['Quay.scriv/Quay.scrivx', project('Lantern')], ['Quay.scriv/Files/Data/A-1/content.rtf', rtf('One lamp was lit.')], ['Quay.scriv/Files/Data/C-3/content.rtf', rtf('Two were not.')]], true); await p.waitForFunction(() => document.querySelector('.bring-title').value === 'Quay'); equal(await names(), ['Lantern at dawn', 'The Quarry'], 'dropped'); ok((await words()).includes('One lamp was lit.'), 'its words');
    await drop([['Quay.scrivx', project('Lantern')]], false); await p.waitForFunction(() => document.querySelector('.bring-said').textContent); equal(await said(), 'Quay.scrivx could not be read. Its words are in the folder around it.', 'the list alone');
  }),
  () => check('the pictures of a Word draft are seen where they stand, stay with their words when it is cut, and come into the manuscript', async () => {
    const { p, give, names } = await open(), wide = png(900, 300), lamp = png(40, 20, [200, 0, 0], [0, 0, 200]), media = { rId1: ['media/image1.png', wide], rId2: ['media/image2.png', lamp], rId3: ['media/image3.png', png(30, 30)] };
    await give('lamps.docx', word(`${head('One')}${para(says('First words here.'))}${para(draws('rId1'))}${under('The old map')}${para(says('Middle words.'))}${para(draws('rId2', { cut: '<a:srcRect t="50000"/>', lies: 'flipH="1" rot="5400000"' }))}${head('Two')}${para(draws('rId3'))}${para(says('Second words.'))}`, media));
    await p.waitForFunction(() => { const all = [...document.querySelectorAll('.bring-plate img')]; return all.length === 3 && all.every((i) => i.naturalWidth); }); const seen = () => p.locator('.bring-piece').evaluateAll((all) => all.map((s) => [...s.querySelectorAll('p')].map((x) => (x.querySelector('img') ? ['picture', x.querySelector('img').naturalWidth, x.querySelector('img').naturalHeight, ''].join(' ') : '') + x.textContent)));
    equal(await seen(), [['First words here.', 'picture 900 300 The old map', 'Middle words.', 'picture 10 40 '], ['picture 30 30 ', 'Second words.']], 'each in its place, cut and turned as Word shows it'); equal(await p.locator('.bring-w').allTextContents(), ['8', '2'], 'where they lie is no words');
    equal(await p.evaluate(() => { const i = document.querySelectorAll('.bring-plate img')[1], c = document.createElement('canvas'); c.width = 10; c.height = 40; const g = c.getContext('2d'); g.drawImage(i, 0, 0); return [5, 35].map((y) => (g.getImageData(5, y, 1, 1).data[0] > 100 ? 'red' : 'blue')); }), ['blue', 'red'], 'left for right first, and then turned to the right');
    ok(await p.evaluate(() => [...document.querySelectorAll('.bring-plate img')].every((i) => { const r = i.getBoundingClientRect(), box = i.parentElement.getBoundingClientRect(); return r.width <= box.width + .5 && Math.abs(r.width / r.height - i.naturalWidth / i.naturalHeight) < .1; })), 'whole, and not wider than the words');
    const map = await p.locator('.bring-plate').first().boundingBox(); await p.mouse.move(map.x + 40, map.y + 3); await p.click('.bring-cut span'); equal([await names(), (await seen()).map((x) => x[0])], [['One', 'Chapter 2', 'Two'], ['First words here.', 'picture 900 300 The old map', 'picture 30 30 ']], 'a cut above a picture takes it along');
    await p.evaluate(() => { location.hash = '#library'; }); await p.waitForSelector('.bringin', { state: 'detached' }); await p.evaluate(() => { location.hash = '#bring-in'; }); await p.waitForFunction(() => [...document.querySelectorAll('.bring-plate img')].filter((i) => i.naturalWidth).length === 3); await act(p, 2, 'Leave out');
    await p.click('.bring-do .primary'); await p.waitForFunction(() => location.hash.startsWith('#studio/')); const [id] = kept('Lamps'), files = fs.readdirSync(path.join(at, id, 'pictures')).sort(); equal(files, ['image1.png', 'image2.png'], 'those of the chapters you kept'); ok(fs.readFileSync(path.join(at, id, 'pictures', 'image1.png')).equals(wide), 'as it was'); equal(fs.readFileSync(path.join(at, id, 'pictures', 'image2.png')).readUInt32BE(16), 10, 'and what was cut off is not in the archive');
    await p.waitForFunction(() => [...document.querySelectorAll('.ed-plate img')].filter((i) => i.naturalWidth).length === 2);
  }),
  () => check('a last chapter too short to stand at the head of the page is still the one you are in, and so is one you have just cut', async () => {
    const { p, give } = await open(), para = 'The river ran on past the mill, and nobody at the mill was awake to hear it go. '.repeat(8).trim(), on = () => p.locator('.bring-row.on input').evaluate((i) => i.value || i.placeholder), rest = () => p.evaluate(() => new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r))));
    await give('short-end.md', ['One', 'Two', 'Three'].map((n) => `# ${n}\n\n${Array.from({ length: 14 }, () => para).join('\n\n')}`).join('\n\n') + '\n\n# The end\n\nIt stopped.\n'); await p.waitForFunction(() => document.querySelectorAll('.bring-row').length === 4);
    await p.locator('.bring-row input').nth(3).click(); await p.evaluate(() => { location.hash = '#library'; }); await p.waitForSelector('.bringin', { state: 'detached' }); await p.evaluate(() => { location.hash = '#bring-in'; }); await p.waitForSelector('.bring-row'); await rest(); equal(await on(), 'The end', 'on coming back');
    for (const size of [{ width: 1920, height: 1080 }, { width: 1000, height: 700 }, { width: 1280, height: 800 }]) { await p.setViewportSize(size); await rest(); await rest(); equal(await on(), 'The end', 'at ' + size.width); }
    await p.locator('.bring-row input').nth(0).click(); await rest(); const near = p.locator('.bring-piece').first().locator('p').nth(1), box = await near.boundingBox(); await p.mouse.move(box.x + 40, box.y + 3); await p.click('.bring-cut span'); await rest(); equal(await on(), 'Chapter 2', 'the chapter that begins at the cut');
  }),
  () => check('a long novel is divided as quickly as a short one', async () => {
    const { p, give, names } = await open(), para = 'The river ran on past the mill, and nobody at the mill was awake to hear it go. '.repeat(8).trim(); await give('novel.md', Array.from({ length: 60 }, (_, i) => `# Part of it ${i + 1}\n\n${Array.from({ length: 20 }, () => para).join('\n\n')}`).join('\n\n')); await p.waitForFunction(() => document.querySelectorAll('.bring-row').length === 60);
    await p.locator('.bring-row input').nth(49).click(); const off = await p.evaluate(() => document.querySelectorAll('.bring-piece')[49].getBoundingClientRect().top - document.querySelector('.bring-text').getBoundingClientRect().top); ok(Math.abs(off) < 3, 'goes to the chapter: ' + off); equal(await p.locator('.bring-row.on input').inputValue(), 'Part of it 50', 'and stays on it');
    await p.evaluate(() => { location.hash = '#library'; }); await p.waitForSelector('.bringin', { state: 'detached' }); await p.evaluate(() => { location.hash = '#bring-in'; }); await p.waitForSelector('.bring-row'); ok(await p.evaluate(() => { const y = document.querySelectorAll('.bring-piece')[49].getBoundingClientRect().top - document.querySelector('.bring-text').getBoundingClientRect().top; return Math.abs(y) < 3; }), 'and is there on coming back');
    // The name you pressed keeps the caret, and the list goes with the draft: what you type next is still that name.
    const on = () => p.locator('.bring-row.on input').inputValue(), view = await p.locator('.bring-text').boundingBox(); await p.locator('.bring-row input').nth(4).click(); equal(await on(), 'Part of it 5', 'the one you pressed'); await p.mouse.move(view.x + view.width / 2, view.y + view.height / 2);
    for (let i = 0; i < 60 && await on() !== 'Part of it 8'; i++) { await p.mouse.wheel(0, 400); await p.evaluate(() => new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r)))); } equal(await on(), 'Part of it 8', 'the list follows the wheel'); equal(await p.evaluate(() => document.activeElement.value), 'Part of it 5', 'the caret stays in the name');
    const head = (n) => p.evaluate((i) => Math.round(document.querySelectorAll('.bring-piece')[i].getBoundingClientRect().top - document.querySelector('.bring-text').getBoundingClientRect().top), n - 1), acts = () => p.locator('.bring-acts:visible').evaluateAll((all) => all.map((a) => a.parentElement.querySelector('input').value));
    const read = await head(8); await p.evaluate(() => { const i = document.activeElement; i.dispatchEvent(new FocusEvent('blur')); i.dispatchEvent(new FocusEvent('focus')); }); equal([await on(), await head(8)], ['Part of it 8', read], 'another window and back: you still read there'); equal(await acts(), ['Part of it 5'], 'the buttons are where the keyboard is');
    await p.keyboard.press('Control+k'); await p.waitForFunction(() => !document.querySelector('.bringin').contains(document.activeElement)); await p.keyboard.press('Escape'); await p.waitForFunction(() => document.activeElement.value === 'Part of it 5'); equal([await on(), await head(8)], ['Part of it 8', read], 'and so with Search');
    await p.locator('.bring-row .bring-n').nth(6).click(); equal([await on(), await p.evaluate(() => document.activeElement.value)], ['Part of it 7', 'Part of it 7'], 'a press on the number of a chapter between the two goes there');
    await p.locator('.bring-row input').nth(4).click(); equal(await on(), 'Part of it 5', 'pressed, a name takes you to its chapter'); ok(Math.abs(await head(5)) < 3, 'to its head'); await p.mouse.move(view.x + view.width / 2, view.y + view.height / 2);
    for (let i = 0; i < 40 && await on() !== 'Part of it 6'; i++) { await p.mouse.wheel(0, 400); await p.evaluate(() => new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r)))); } await p.keyboard.press('Enter'); equal(await p.evaluate(() => document.activeElement.value), 'Part of it 6', 'on to the next name'); ok(Math.abs(await head(6)) < 3, 'and to its head, though you had read into it');
    for (let i = 0; i < 60 && await on() !== 'Part of it 8'; i++) { await p.mouse.wheel(0, 400); await p.evaluate(() => new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r)))); }
    await p.evaluate(() => { location.hash = '#library'; }); await p.waitForSelector('.bringin', { state: 'detached' }); await p.evaluate(() => { location.hash = '#bring-in'; }); await p.waitForSelector('.bring-row'); equal(await on(), 'Part of it 8', 'you come back to where you had read');
    // Leaving in the same moment as the last scroll: what the page hears after it is gone must not move the place.
    await p.evaluate(() => new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r)))); // the page has measured itself
    await p.evaluate(() => new Promise((done) => { const t = document.querySelector('.bring-text'), to = t.children[29].offsetTop + 2; document.activeElement?.blur(); t.scrollTop = to - 22; requestAnimationFrame(() => { t.scrollTop = to; document.querySelector('.bringin').remove(); location.hash = '#library'; requestAnimationFrame(() => requestAnimationFrame(done)); }); }));
    await p.evaluate(() => { location.hash = '#bring-in'; }); await p.waitForSelector('.bring-row'); equal(await p.locator('.bring-row.on input').inputValue(), 'Part of it 30', 'and the place is kept when you leave while it still scrolls');
    const ms = await p.evaluate(() => { const t = performance.now(); [...document.querySelectorAll('.bring-row.on button')].find((b) => b.textContent === 'Join above').click(); document.body.offsetHeight; return performance.now() - t; }); equal((await names()).length, 59, 'joined'); ok(ms < 10_000, `joined in ${Math.round(ms)} ms`);
  }),
  () => check('the preview renders inline italics and bold without raw Markdown asterisks', async () => {
    const { p, give } = await open();
    await give('italics.md', '# Salt Assize\n\n## One\n\nThe harbourmaster laid his *brass divider* and **iron tally** beside the ledger.\n');
    await p.waitForSelector('.bring-piece p em');
    const preview = await p.evaluate(() => {
      const pEl = document.querySelector('.bring-piece p');
      return {
        text: pEl.textContent,
        em: pEl.querySelector('em')?.textContent,
        strong: pEl.querySelector('strong')?.textContent,
      };
    });
    equal(preview, { text: 'The harbourmaster laid his brass divider and iron tally beside the ledger.', em: 'brass divider', strong: 'iron tally' }, 'italics and bold rendered cleanly without asterisks');
  }),
  () => check('the preview shows lines, lists, tables and footnotes as they will stand, not their signs', async () => {
    const { p, give } = await open();
    await give('shapes.md', '# Salt\n\n## One\n\nRoses are red,  \nand *violets\nblue*.[^1]\n\n- rope\n- tar\n  - pitch\n\n| Ship | Hold |\n| --- | --- |\n| Tern | salt |\n\n[^1]: Said the keeper.\n');
    await p.waitForSelector('.bring-piece table');
    const seen = await p.evaluate(() => { const q = (s) => [...document.querySelectorAll('.bring-piece ' + s)].map((x) => x.textContent); return { lines: document.querySelector('.bring-piece > p').innerText, em: q('em'), items: q('li'), inner: q('li li'), cells: q(':is(th, td)'), note: q('.bring-note'), sup: q('sup'), signs: /[|*]|\[\^|^- |: Said/m.test(document.querySelector('.bring-text').innerText) }; });
    equal(seen, { lines: 'Roses are red,\nand violets\nblue.1', em: ['violetsblue'], items: ['rope', 'tarpitch', 'pitch'], inner: ['pitch'], cells: ['Ship', 'Hold', 'Tern', 'salt'], note: ['1Said the keeper.'], sup: ['1', '1'], signs: false }, 'as they will stand');
  }),
  () => check('numbered lists stay one list, 0. stays numbered, bullets then numbers stay separate, bare-rule tables render, and wide tables scroll sideways', async () => {
    const { p, give } = await open();
    const cols = Array.from({ length: 12 }, (_, i) => `Column_${i + 1}`);
    const wide = [
      `| ${cols.join(' | ')} |`,
      cols.map(() => '---').join(' | '),
      `| ${cols.map((_, i) => `Measurement_${i + 1}`).join(' | ')} |`,
    ].join('\n');
    const md = [
      '# Lists and Tables',
      '',
      '## One',
      '',
      '1. first',
      '2. second',
      '3. third',
      '',
      '0. zero',
      '1. one',
      '',
      '- ash',
      '- oak',
      '1. elm',
      '2. yew',
      '',
      '| Ship | Hold |',
      '--- | ---',
      '| Tern | salt |',
      '',
      'Port | Tide',
      '--- | ---',
      'Leith | high',
      '',
      wide,
      '',
    ].join('\n');
    await give('blocks.md', md);
    await p.waitForFunction(() => document.querySelectorAll('.bring-piece table').length === 3);
    const out = await p.evaluate(() => {
      const blocks = [...document.querySelectorAll('.bring-piece .bring-b')];
      const listTags = (el) => [...el.children].map((c) => ({ tag: c.localName, start: c.getAttribute('start'), items: [...c.querySelectorAll(':scope > li')].map((li) => li.textContent) }));
      const tables = [...document.querySelectorAll('.bring-piece table')].map((t) => [...t.querySelectorAll('th, td')].map((c) => c.textContent));
      const wideBox = document.querySelectorAll('.bring-piece .bring-table')[2];
      const text = document.querySelector('.bring-text');
      return {
        numbered: listTags(blocks[0]),
        zero: listTags(blocks[1]),
        mixed: listTags(blocks[2]),
        t0: tables[0],
        t1: tables[1],
        wideScrolls: wideBox.scrollWidth > wideBox.clientWidth + 4,
        wideOverflowX: getComputedStyle(wideBox).overflowX,
        textNoOverflowX: text.scrollWidth <= text.clientWidth + 1,
      };
    });
    equal(out.numbered, [{ tag: 'ol', start: null, items: ['first', 'second', 'third'] }], '1. 2. 3. stays one ordered list');
    equal(out.zero, [{ tag: 'ol', start: '0', items: ['zero', 'one'] }], '0. stays an ordered list starting at 0');
    equal(out.mixed, [
      { tag: 'ul', start: null, items: ['ash', 'oak'] },
      { tag: 'ol', start: null, items: ['elm', 'yew'] },
    ], 'numbered list after bullets becomes its own ordered list');
    equal(out.t0, ['Ship', 'Hold', 'Tern', 'salt'], 'table whose second line has no leading pipe renders as a table');
    equal(out.t1, ['Port', 'Tide', 'Leith', 'high'], 'bare pipe table renders as a table');
    equal([out.wideScrolls, out.wideOverflowX, out.textNoOverflowX], [true, 'auto', true], 'wide table scrolls sideways in its own box without overflowing the page');
  }),
];
try { for (const run of checks) await run(); await check('no errors on the page', () => equal(errors, [], 'errors')); }
finally { await browser.close(); await server.stop(false); fs.rmSync(root, { recursive: true, force: true }); }
process.exit(finish() ? 1 : 0);
