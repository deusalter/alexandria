// Bringing a draft in: how it will be cut is seen and changed before anything is kept, and not a word is lost.
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { authenticateContext, createRunner, launchBrowser, startRealServer } from './ui-harness.mjs';
import { equal, ok } from './helpers/bare.mjs';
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
  () => check('a draft is divided, named, one chapter left out, and only then kept', async () => {
    const { p, give, names } = await open(); await give('long.md', DRAFT); await p.waitForSelector('.bring-row'); equal(await names(), ['Rain', 'Morning'], 'the file’s own'); ok(await p.evaluate(() => { const left = (s) => document.querySelector(s).getBoundingClientRect().left; return left('.bring-n') >= left('.wordmark'); }), 'a number stands in the margin'); equal(await p.inputValue('.bring-title'), 'The Long Water', 'title');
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
  () => check('a file that cannot be read says so, and changes nothing', async () => {
    const { p, give, names } = await open(); await give('100% draft.docx', 'not a document'); await p.waitForFunction(() => document.querySelector('.bring-said').textContent.includes('100% draft.docx could not be read')); await give('пусто.txt', '   '); await p.waitForFunction(() => document.querySelector('.bring-said').textContent.includes('пусто.txt'));
    await give('Река.txt', 'The river.\n\nThe mill.'); await p.waitForSelector('.bring-row'); equal(await p.inputValue('.bring-title'), 'Река', 'its own name'); await give('Café l’été.txt', 'A word.'); await p.waitForFunction(() => document.querySelector('.bring-title').value === 'Café l’été'); await give('x.pdf', '%PDF-'); await p.waitForFunction(() => document.querySelector('.bring-said').textContent.includes('x.pdf')); equal((await names()).length, 1, 'the open draft stays'); equal(kept('Река'), [], 'nothing kept');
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
    for (let i = 0; i < 40 && await on() !== 'Part of it 8'; i++) { await p.mouse.wheel(0, 400); await p.evaluate(() => new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r)))); } equal(await on(), 'Part of it 8', 'the list follows the wheel'); equal(await p.evaluate(() => document.activeElement.value), 'Part of it 5', 'the caret stays in the name');
    const head = (n) => p.evaluate((i) => Math.round(document.querySelectorAll('.bring-piece')[i].getBoundingClientRect().top - document.querySelector('.bring-text').getBoundingClientRect().top), n - 1), acts = () => p.locator('.bring-acts:visible').evaluateAll((all) => all.map((a) => a.parentElement.querySelector('input').value));
    const read = await head(8); await p.evaluate(() => { const i = document.activeElement; i.dispatchEvent(new FocusEvent('blur')); i.dispatchEvent(new FocusEvent('focus')); }); equal([await on(), await head(8)], ['Part of it 8', read], 'another window and back: you still read there'); equal(await acts(), ['Part of it 5'], 'the buttons are where the keyboard is');
    await p.keyboard.press('Control+k'); await p.waitForFunction(() => !document.querySelector('.bringin').contains(document.activeElement)); await p.keyboard.press('Escape'); await p.waitForFunction(() => document.activeElement.value === 'Part of it 5'); equal([await on(), await head(8)], ['Part of it 8', read], 'and so with Search');
    await p.locator('.bring-row .bring-n').nth(6).click(); equal([await on(), await p.evaluate(() => document.activeElement.value)], ['Part of it 7', 'Part of it 7'], 'a press on the number of a chapter between the two goes there');
    await p.locator('.bring-row input').nth(4).click(); equal(await on(), 'Part of it 5', 'pressed, a name takes you to its chapter'); ok(Math.abs(await head(5)) < 3, 'to its head'); await p.mouse.move(view.x + view.width / 2, view.y + view.height / 2);
    for (let i = 0; i < 40 && await on() !== 'Part of it 6'; i++) { await p.mouse.wheel(0, 400); await p.evaluate(() => new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r)))); } await p.keyboard.press('Enter'); equal(await p.evaluate(() => document.activeElement.value), 'Part of it 6', 'on to the next name'); ok(Math.abs(await head(6)) < 3, 'and to its head, though you had read into it');
    for (let i = 0; i < 40 && await on() !== 'Part of it 8'; i++) { await p.mouse.wheel(0, 400); await p.evaluate(() => new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r)))); }
    await p.evaluate(() => { location.hash = '#library'; }); await p.waitForSelector('.bringin', { state: 'detached' }); await p.evaluate(() => { location.hash = '#bring-in'; }); await p.waitForSelector('.bring-row'); equal(await on(), 'Part of it 8', 'you come back to where you had read');
    // Leaving in the same moment as the last scroll: what the page hears after it is gone must not move the place.
    await p.evaluate(() => new Promise((done) => { const t = document.querySelector('.bring-text'), to = t.children[29].offsetTop + 2; document.activeElement?.blur(); t.scrollTop = to - 22; requestAnimationFrame(() => { t.scrollTop = to; document.querySelector('.bringin').remove(); location.hash = '#library'; requestAnimationFrame(() => requestAnimationFrame(done)); }); }));
    await p.evaluate(() => { location.hash = '#bring-in'; }); await p.waitForSelector('.bring-row'); equal(await p.locator('.bring-row.on input').inputValue(), 'Part of it 30', 'and the place is kept when you leave while it still scrolls');
    const ms = await p.evaluate(() => { const t = performance.now(); [...document.querySelectorAll('.bring-row.on button')].find((b) => b.textContent === 'Join above').click(); document.body.offsetHeight; return performance.now() - t; }); equal((await names()).length, 59, 'joined'); ok(ms < 10_000, `joined in ${Math.round(ms)} ms`);
  }),
];
try { for (const run of checks) await run(); await check('no errors on the page', () => equal(errors, [], 'errors')); }
finally { await browser.close(); await server.stop(false); fs.rmSync(root, { recursive: true, force: true }); }
process.exit(finish() ? 1 : 0);
