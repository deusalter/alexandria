// The Studio reads like prose: of a link only its words, of a callout no sign, and the properties above a chapter folded
// into one line. The signs show where the caret is, and the file is never changed by how it is drawn.
import fs from 'node:fs';
import path from 'node:path';
import { openStudio, equal, ok } from './helpers/studio.mjs';

const t = await openStudio(), { check } = t.runner;
const PROPS = '---\ntype: chapter\nstatus: revised\npov: "[[Ilse Varnham]]"\n---\n\n';
const ONE = `${PROPS}> [!note] Before revising\n> Check [[Flood chronology]] twice.\n\n[[Ilse Varnham|Ilse]] stood at the wall, as in [[People/Tam Reed]] and [the almanac](https://example.org/a).\n\nBroken [[ here and [[]] there.\n`;
const DRAFT = { title: 'The Salt Road', chapters: [
  { n: 1, title: 'The wall', text: ONE },
  { n: 2, title: '', text: '---\ntype: chapter\n---\n\nאמר [[Ilse Varnham|אילזה]] לאיש בשער.\n' },
  { n: 3, title: 'The ferry', text: `${PROPS}# The ferry\n\nNobody rang for it.\n` },
] };

async function open(chapter = 1, draft = DRAFT) {
  const a = await t.archive(draft);
  fs.mkdirSync(path.join(a.dir, 'memory', 'notes'), { recursive: true });
  fs.writeFileSync(path.join(a.dir, 'memory', 'notes', 'Ilse Varnham.md'), 'Keeps the sluice at the north wall.\n');
  const c = await t.context(), p = t.watch(await c.newPage());
  await p.goto(`${a.base}/ui/index.html?theme=mordant&nohint#studio/${t.MS}/0${chapter}`, { timeout: 45000 });
  await p.waitForFunction(() => AX.state.page?.view && document.querySelector('.writing-page .cm-line'));
  await p.evaluate(() => document.fonts.ready);
  return { a, p };
}
// The lines as they stand on the page, without the folded ones.
const shown = (p) => p.evaluate(() => [...document.querySelectorAll('.writing-page .cm-line:not(.ed-hidden)')].map((l) => l.textContent));
const line = async (p, has) => (await shown(p)).find((x) => x.includes(has)) ?? '';
const put = (p, words, off = 0) => p.evaluate(([words, off]) => { const v = AX.state.page.view; v.dispatch({ selection: { anchor: v.state.doc.toString().indexOf(words) + off }, scrollIntoView: true, userEvent: 'select' }); v.focus(); }, [words, off]);
const head = (p) => p.evaluate(() => AX.state.page.view.state.selection.main.head);
const doc = (p) => p.evaluate(() => AX.state.page.view.state.doc.toString());
const settle = (p) => p.evaluate(() => new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r))));

const LINK = 'Ilse stood at the wall, as in Tam Reed and the almanac.';

await check('a chapter reads like prose: one line for its properties, no brackets, no sign of a callout', async () => {
  const { a, p } = await open();
  const all = await shown(p);
  ok(all.includes('revised · Ilse Varnham'), 'the line for the properties: ' + JSON.stringify(all));
  ok(all.includes(LINK), 'the links as words: ' + JSON.stringify(all));
  ok(all.includes('Before revising') && all.includes('Check Flood chronology twice.'), 'the callout without its sign: ' + JSON.stringify(all));
  ok(all.includes('Broken [[ here and [[]] there.'), 'what is no link stays as written: ' + JSON.stringify(all));
  ok(!all.some((x) => /type: chapter|\[!note\]|---/.test(x)), 'nothing else of them: ' + JSON.stringify(all));
  equal(await p.evaluate(() => new Set([...document.querySelectorAll('.writing-page .ed-link')].map((e) => e.dataset.link)).size), 4, 'the links are marked');   // one may stand in two pieces where its line holds together
  equal(await head(p), (await doc(p)).indexOf('[[Ilse Varnham|'), 'the caret begins in the text, below the properties and the remark before it');
  equal(await p.locator('.read-foot .read-n').innerText(), '22 words', 'the words that are read');
  // A scene in Contents, a picture's name: told in words, without the sign of a callout or brackets.
  equal(await p.evaluate(async () => (await import('./studio/setting.js')).spoken('> [!note] Before revising\n> Check [[Ilse Varnham|Ilse]] twice.')), 'Before revising Check Ilse twice.');
  equal(a.files()['01'], ONE, 'the file is as it was');
});

await check('the brackets show while the caret is in a link, walking in and out of it', async () => {
  const { a, p } = await open();
  await put(p, '[[Ilse Varnham|Ilse]] stood', 0);
  ok((await line(p, 'stood')).startsWith('[[Ilse Varnham|Ilse]] stood'), 'at its edge it shows: ' + await line(p, 'stood'));
  ok((await line(p, 'stood')).includes('as in Tam Reed and'), 'and only that one');
  const from = await head(p);
  for (let i = 0; i < 17; i++) await p.keyboard.press('ArrowRight');
  equal((await head(p)) - from, 17, 'one step for each character, none skipped');
  for (let i = 0; i < 8; i++) await p.keyboard.press('ArrowRight');
  equal(await line(p, 'stood'), LINK, 'past it they go again');
  await put(p, 'Ilse]] stood', 4); await p.keyboard.type('a');
  equal(await line(p, 'stood'), '[[Ilse Varnham|Ilsea]] stood at the wall, as in Tam Reed and the almanac.', 'typed inside');
  await p.keyboard.press('Control+z'); equal(await doc(p).then((d) => d.includes('[[Ilse Varnham|Ilse]] stood')), true, 'undone');
  await put(p, 'Broken');
  equal(await line(p, 'stood'), LINK, 'away from it, words again');
  await p.waitForTimeout(1200); equal(a.files()['01'], ONE, 'the file is as it was');
});

await check('nothing moves while the button is down, and a selection across a link copies what stands in the file', async () => {
  const { p } = await open();
  const word = p.locator('.writing-page .ed-link', { hasText: 'Tam Reed' });
  // The page comes to rest before the pointer goes to the word.
  await p.evaluate(() => new Promise((done) => { let was = null, still = 0; const look = () => { const top = document.querySelector('.writing-page .ed-link')?.getBoundingClientRect().top; still = top === was ? still + 1 : 0; was = top; if (still > 20) done(); else requestAnimationFrame(look); }; look(); }));
  const box = await word.boundingBox();
  await p.mouse.move(box.x + box.width / 2, box.y + box.height / 2); await p.mouse.down(); await settle(p);
  equal(await line(p, 'stood'), LINK, 'still as it was while pressed');
  await p.mouse.up();
  await p.waitForFunction(() => [...document.querySelectorAll('.writing-page .cm-line')].some((l) => l.textContent.includes('[[People/Tam Reed]]')));
  await p.evaluate(() => { const v = AX.state.page.view, d = v.state.doc.toString(), a = d.indexOf('[[Ilse Varnham|'), b = d.indexOf('stood at'); v.dispatch({ selection: { anchor: a, head: b + 5 } }); v.focus(); });
  await p.keyboard.press('Control+c');
  equal(await p.evaluate(() => navigator.clipboard.readText()), '[[Ilse Varnham|Ilse]] stood', 'copied as in the file');
});

await check('the properties open when you walk or press into them, and are never run into from below', async () => {
  const { a, p } = await open();
  await put(p, '> [!note]');
  await p.keyboard.press('ArrowUp'); await p.keyboard.press('ArrowUp'); await settle(p);
  ok((await shown(p)).includes('status: revised'), 'walked into: ' + JSON.stringify(await shown(p)));
  await put(p, 'Broken');
  ok((await shown(p)).includes('revised · Ilse Varnham') && !(await shown(p)).includes('status: revised'), 'folded again');
  await p.locator('.writing-page .ed-says').first().click();
  await p.waitForFunction(() => [...document.querySelectorAll('.writing-page .cm-line:not(.ed-hidden)')].some((l) => l.textContent === 'status: revised'));
  await put(p, 'אמר'); await p.keyboard.press('Backspace'); await p.waitForTimeout(1200);
  equal(a.files()['02'], DRAFT.chapters[1].text, 'Backspace below them changes nothing');
});

await check('a chapter without a name is known in Contents by its words, not by the signs of a remark or a link', async () => {
  const { p } = await open(2);
  await p.keyboard.press('Alt+c'); await p.waitForSelector('.desk-panel .pp-row.here');
  const rows = await p.locator('.desk-panel .pp-row').allInnerTexts();
  ok(rows.some((x) => x.includes('אמר אילזה לאיש')) && !rows.some((x) => /\[|\||!note/.test(x)), JSON.stringify(rows));
});

await check('a chapter whose name stands again under its properties opens in its words, not on the hidden name', async () => {
  const { a, p } = await open(3);
  await p.waitForFunction(() => [...document.querySelectorAll('.writing-page .cm-line')].some((l) => l.textContent === 'Nobody rang for it.'));
  equal(await head(p), (await doc(p)).indexOf('Nobody rang'), 'the caret is in the words');
  ok(!(await shown(p)).some((x) => x.startsWith('# The ferry')), 'the name is said once: ' + JSON.stringify(await shown(p)));
  equal(a.files()['03'], DRAFT.chapters[2].text, 'the file is as it was');
});

await check('properties that say nothing worth reading leave no line, and right to left reads the same', async () => {
  const { p } = await open(2);
  await p.waitForFunction(() => [...document.querySelectorAll('.writing-page .cm-line')].some((l) => l.textContent === 'אמר אילזה לאיש בשער.'));
  const all = await shown(p);
  ok(!all.some((x) => /type|---/.test(x)), 'no line: ' + JSON.stringify(all));
  equal(await p.locator('.writing-page .cm-line', { hasText: 'אמר' }).getAttribute('dir'), 'rtl', 'right to left');
});

await check('Find finds the words as read and as written, and replaces only what is written so', async () => {
  const { p } = await open();
  const rows = p.locator('#find-list [role=option]');
  // It looks a moment after the last letter: waited for, and then given that moment again.
  const found = async (q, n) => { await p.locator('.pp-find[aria-label="Find"]').fill(q); await p.waitForTimeout(150); await p.waitForFunction((n) => document.querySelectorAll('#find-list [role=option]').length === n, n, { timeout: 10000 }).catch(() => {}); return rows.count(); };
  await put(p, 'Broken'); await p.keyboard.press('Control+f');
  equal(await found('Ilse stood', 1), 1, 'as it reads');
  equal(await found('Varnham|Ilse', 1), 1, 'as it is written');
  equal(await found('Tam Reed and the almanac', 1), 1, 'across two links');
  await p.keyboard.press('Control+h');
  equal(await found('Ilse stood', 0), 0, 'not replaced across the signs of a link');
  equal(await found('stood', 1), 1, 'what is written so is');
});

await check('Alt Enter, or a press with Ctrl, opens the note beside the page', async () => {
  const { p } = await open();
  await put(p, 'Ilse]] stood', 1); await p.keyboard.press('Alt+Enter');
  await p.waitForFunction(() => document.querySelector('.desk-beside:not([hidden])')?.textContent.includes('Keeps the sluice'));
  await p.keyboard.press('Alt+b');
  await put(p, 'Broken');
  await p.locator('.writing-page .ed-link', { hasText: 'Ilse' }).click({ modifiers: ['Control'] });
  await p.waitForFunction(() => document.querySelector('.desk-beside:not([hidden])')?.textContent.includes('Keeps the sluice'));
});

// Chapters that hold only what a template gave them: [name, the file, what the file says once "She waited." is typed].
const BARE = [
  ['nothing after them', '---\ntype: chapter\n---', '---\ntype: chapter\n---\n\nShe waited.'],
  ['their last line ended', '---\ntype: chapter\n---\n', '---\ntype: chapter\n---\n\nShe waited.\n'],
  ['empty lines after them', '---\ntype: chapter\n---\n\n', '---\ntype: chapter\n---\n\nShe waited.\n\n'],
  ['a line that says what is in them', '---\nstatus: draft\n---', '---\nstatus: draft\n---\n\nShe waited.'],
  ['only a footnote after them', '---\ntype: chapter\n---\n\n[^1]: The harbour book.\n', '---\ntype: chapter\n---\n\nShe waited.\n\n[^1]: The harbour book.\n'],
];
for (const [name, text, after] of BARE) await check('a chapter with only properties has a line to write in, and the next chapter stays as it is: ' + name, async () => {
  const draft = { title: 'The Salt Road', chapters: [{ n: 1, title: 'The harbour', text }, { n: 2, title: 'The ferry', text: 'Nobody rang for it.' }] };
  const ways = {
    'you type': async () => {},
    'End': async (p) => { await p.keyboard.press('End'); },
    'Backspace and Delete': async (p) => { for (const k of ['Backspace', 'Control+Backspace', 'Delete']) await p.keyboard.press(k); },
    'a press on the line': async (p) => { await put(p, 'Nobody', 3); await settle(p); const r = await p.evaluate(() => { const l = [...document.querySelectorAll('.writing-page .cm-line:not(.ed-hidden)')], i = l.findIndex((x) => x.textContent.includes('The ferry')), b = l[i - 1].getBoundingClientRect(); return { x: b.x + 60, y: b.y + b.height / 2 }; }); await p.mouse.click(r.x, r.y); await settle(p); },
    'from the name with Enter': async (p) => { await put(p, 'The harbour', 11); await p.keyboard.press('Enter'); },
  };
  for (const [way, go] of Object.entries(ways)) {
    const { a, p } = await open(1, draft); await settle(p);
    ok(!(await shown(p)).some((x) => /---|type:/.test(x)), way + ', the properties are folded: ' + JSON.stringify(await shown(p)));
    await go(p); await p.keyboard.type('She waited.');
    await p.waitForFunction(() => [...document.querySelectorAll('.writing-page .cm-line:not(.ed-hidden)')].some((l) => l.textContent === 'She waited.'), null, { timeout: 5000 }).catch(() => {});
    ok((await shown(p)).includes('She waited.'), way + ', it stands on a line of its own: ' + JSON.stringify(await shown(p)));
    for (let i = 0; i < 40 && a.files()['01'] === text; i++) await p.waitForTimeout(100);
    equal(a.files()['01'], after, way); equal(a.files()['02'], 'Nobody rang for it.', way + ', the next chapter');
    await p.context().close();
  }
});

await check('what you write right behind the properties begins below them, and deleting never runs into them', async () => {
  const { a, p } = await open(3);
  await put(p, 'Nobody rang'); await p.keyboard.press('Control+Backspace'); await p.waitForTimeout(1200);
  equal(a.files()['03'], DRAFT.chapters[2].text, 'nothing is deleted');
  await p.evaluate(() => { const v = AX.state.page.view, d = v.state.doc.toString(), at = d.indexOf('\n---\n\n# The ferry') + 4; v.dispatch({ selection: { anchor: at }, userEvent: 'select' }); v.focus(); });
  await p.keyboard.type('So.'); ok((await doc(p)).includes('\n---\n\nSo.\n\n# The ferry'), JSON.stringify(await doc(p)));
  await p.keyboard.press('Control+z'); ok((await doc(p)).includes('\n---\n\n# The ferry'), 'one undo takes it back');
});

for (const key of [true, false]) await check('letters put together from several keys go below the properties too' + (key ? '' : ', also when no key said that they come'), async () => {
  const { p } = await open(1, { title: 'The Salt Road', chapters: [{ n: 1, title: 'The harbour', text: '---\ntype: chapter\n---' }] });
  const cdp = await p.context().newCDPSession(p); if (key) await cdp.send('Input.dispatchKeyEvent', { type: 'rawKeyDown', windowsVirtualKeyCode: 229, key: 'Process' });
  for (const text of ['に', 'にほ', 'にほん']) await cdp.send('Input.imeSetComposition', { text, selectionStart: text.length, selectionEnd: text.length });
  await cdp.send('Input.insertText', { text: '日本' });
  await p.waitForFunction(() => AX.state.page.view.state.doc.toString().endsWith('\n---\n\n日本'), null, { timeout: 5000 }).catch(() => {});
  ok((await doc(p)).endsWith('type: chapter\n---\n\n日本'), JSON.stringify(await doc(p)));
});

await check('a chapter that holds only properties and a remark opens behind the remark', async () => {
  const text = '---\ntype: chapter\n---\n\n> [!note] Before\n> soon', { p } = await open(1, { title: 'The Salt Road', chapters: [{ n: 1, title: 'The harbour', text }] });
  await p.keyboard.type(' enough'); ok((await doc(p)).endsWith('> soon enough'), JSON.stringify(await doc(p)));
});

await check('Alt Enter opens a chapter of this manuscript by its name', async () => {
  const { p } = await open(1, { title: 'The Salt Road', chapters: [{ n: 1, title: 'The harbour', text: 'Told in [[The ferry]] again.' }, { n: 2, title: 'The ferry', text: 'Nobody rang for it.' }] });
  await put(p, 'ferry]] again'); await p.keyboard.press('Alt+Enter');
  await p.waitForFunction(() => document.querySelector('.desk-beside:not([hidden])')?.textContent.includes('Nobody rang'));
});

await t.finish();
