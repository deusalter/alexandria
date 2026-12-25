// The same file of highlights again, as it is a month later: nothing twice, nothing back that you removed, and the notes
// you wrote since on the highlights that are here.
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';

import { resetAtomicFsHooks, setAtomicFsHooks } from '../server/fs-atomic.mjs';
import { detectHighlightFormat, importHighlightsBuffer, listWaitingHighlights, parseKindleHtml, restoreWaitingHighlight, trashWaitingHighlight } from '../server/import/highlights.mjs';
import { importBuffer } from '../server/import/index.mjs';
import { reconcileWaitingHighlights } from '../server/import/highlights.mjs';
import { deleteAnnotation, updateAnnotation } from '../server/writes.mjs';

let failed = 0;
async function check(name, fn) {
  try {
    await fn();
    console.log(`PASS: ${name}`);
  } catch (err) {
    failed += 1;
    console.log(`FAIL: ${name} — ${String(err?.message || err).replace(/\s+/g, ' ')}`);
  }
}

const root = await fs.mkdtemp(path.join(os.tmpdir(), 'alexandria-highlights-again-'));
const LINES = ['The harbour was quiet when the last boat came in.', 'Nobody on the quay asked where she had been.', 'A lamp was lit in the window above the chandlery.'];
let shelves = 0;
async function shelf() {
  const dir = path.join(root, `shelf-${++shelves}`);
  const { work } = await importBuffer(dir, Buffer.from(`---\ntitle: Harbour Light\nauthor: Ada Tester\n---\n\n# One\n\n${LINES.join('\n\n')}\n`), 'harbour.md');
  const marks = async () => (await fs.readFile(path.join(dir, 'notes', `${work.id}.jsonl`), 'utf8').catch(() => '')).split('\n').filter(Boolean).map((l) => JSON.parse(l));
  return { dir, marks };
}
const clip = (n, { text = LINES[n - 1], note, book = 'Harbour Light (Ada Tester)' } = {}) => `${book}\r\n- Your Highlight on Location ${n * 10}-${n * 10 + 2} | Added on Tuesday, March ${n + 4}, 2024 9:14:09 PM\r\n\r\n${text}\r\n==========\r\n${note ? `${book}\r\n- Your Note on Location ${n * 10 + 2} | Added on Tuesday, March ${n + 4}, 2024 9:15:09 PM\r\n\r\n${note}\r\n==========\r\n` : ''}`;
const bring = (dir, ...clips) => importHighlightsBuffer(dir, Buffer.from(clips.join('')), 'My Clippings.txt');

await check('a mark you removed stays out when the grown file comes again, and what is new comes in', async () => {
  const { dir, marks } = await shelf();
  await bring(dir, clip(1), clip(2));
  const [one] = await marks();
  await deleteAnnotation(dir, one.id);
  const again = await bring(dir, clip(1), clip(2), clip(3));
  assert.deepEqual([again.placed, again.duplicates, again.removed], [1, 1, 1]);
  assert.deepEqual((await marks()).map((m) => m.quote), [LINES[1], LINES[2]]);
  for (const m of await marks()) await deleteAnnotation(dir, m.id);
  const third = await bring(dir, clip(1), clip(2), clip(3));
  assert.deepEqual([third.placed, third.removed], [0, 3], 'also the last one of its book');
  assert.deepEqual(await marks(), []);
});

await check('one that waits and was thrown away stays away, and comes back once from the trash', async () => {
  const { dir } = await shelf();
  const other = { book: 'Another Shore (Ben Tester)', text: 'Salt and rope and tar.' };
  await bring(dir, clip(1, other));
  const [{ id }] = (await listWaitingHighlights(dir)).items;
  await trashWaitingHighlight(dir, id);
  assert.equal((await bring(dir, clip(1, other))).removed, 1);
  assert.equal((await listWaitingHighlights(dir)).total, 0);
  await restoreWaitingHighlight(dir, id);
  assert.equal((await bring(dir, clip(1, other))).duplicates, 1);
  assert.equal((await listWaitingHighlights(dir)).total, 1);
});

await check('a note you wrote since goes to the highlight that is here, and to one that waits', async () => {
  const { dir, marks } = await shelf();
  const other = { book: 'Another Shore (Ben Tester)', text: 'Salt and rope and tar.' };
  await bring(dir, clip(1), clip(2), clip(1, other));
  const [before] = await marks();
  const again = await bring(dir, clip(1, { note: 'Too quiet.' }), clip(2), clip(1, { ...other, note: 'I can smell it.' }));
  assert.deepEqual([again.placed, again.waiting, again.noted, again.duplicates], [0, 0, 2, 1]);
  const all = await marks();
  assert.equal(all.length, 2);
  assert.deepEqual([all[0].id, all[0].kind, all[0].note, all[0].date, all[0].start], [before.id, 'note', 'Too quiet.', before.date, before.start]);
  assert.deepEqual((await listWaitingHighlights(dir)).items.map((i) => i.note), ['I can smell it.']);
  for (const file of [[clip(1), clip(2)], [clip(1, { note: 'Too quiet.' })]]) assert.equal((await bring(dir, ...file)).duplicates, file.length, 'the file from before, or the same again');
  assert.equal((await marks()).length, 2);
});

await check('a mark another program writes down in that very moment is kept, and so is a note it changed', async () => {
  const { dir, marks } = await shelf();
  const file = path.join(dir, 'notes', `${(await fs.readdir(path.join(dir, 'books')))[0]}.jsonl`);
  await bring(dir, clip(1), clip(2));
  const steps = [(all) => [...all, { ...all[0], id: 'a-beside', importKey: undefined, note: 'Written in another program.' }], (all) => all.map((m) => (m.quote === LINES[1] ? { ...m, note: 'Changed in another program.' } : m))];
  setAtomicFsHooks({ sync: async (fh) => {
    const step = steps.shift();
    if (step) await fs.writeFile(file, step(await marks()).map((m) => `${JSON.stringify(m)}\n`).join(''));
    return fh.sync();
  } });
  try { await bring(dir, clip(1, { note: 'Too quiet.' }), clip(2, { note: 'Nobody ever does.' })); } finally { resetAtomicFsHooks(); }
  assert.equal(steps.length, 0);
  assert.deepEqual((await marks()).map((m) => m.note), ['Too quiet.', 'Changed in another program.', 'Written in another program.']);
});

await check('one that another program lets wait in that very moment is kept, whatever is done with those that wait', async () => {
  const { dir } = await shelf();
  const other = { book: 'Another Shore (Ben Tester)', text: 'Salt and rope and tar.' }, file = path.join(dir, 'highlights/waiting.jsonl');
  const waiting = async () => (await fs.readFile(file, 'utf8')).split('\n').filter(Boolean).map((l) => JSON.parse(l));
  let n = 0;
  const meanwhile = async (work) => {
    const line = JSON.stringify({ id: `wh-9${++n}`, bookTitle: 'From another program', quote: `Line ${n}.` });
    let done = false;
    setAtomicFsHooks({ sync: async (fh) => {
      if (!done) { done = true; await fs.appendFile(file, line + '\n'); }
      return fh.sync();
    } });
    try { return await work(); } finally { resetAtomicFsHooks(); }
  };
  const ids = async () => (await waiting()).filter((w) => w.bookTitle === 'From another program').map((w) => w.id);
  await bring(dir, clip(1, other));
  const [{ id }] = await waiting();
  await meanwhile(() => bring(dir, clip(1, other), clip(2, { ...other, text: 'And then the sea.' })));
  assert.deepEqual([await ids(), (await waiting()).length], [['wh-91'], 3], 'another comes in');
  await meanwhile(() => bring(dir, clip(1, { ...other, note: 'I can smell it.' })));
  assert.deepEqual([await ids(), (await waiting()).find((w) => w.id === id).note], [['wh-91', 'wh-92'], 'I can smell it.'], 'a note comes late');
  await meanwhile(() => trashWaitingHighlight(dir, id));
  assert.deepEqual([(await ids()).length, (await waiting()).some((w) => w.id === id)], [3, false], 'thrown away');
  await meanwhile(() => restoreWaitingHighlight(dir, id));
  assert.deepEqual([(await ids()).length, (await waiting()).some((w) => w.id === id)], [4, true], 'and back');
  await importBuffer(dir, Buffer.from('---\ntitle: Another Shore\nauthor: Ben Tester\n---\n\n# One\n\nSalt and rope and tar.\n\nAnd then the sea.\n'), 'shore.md');
  await bring(dir, clip(3, { ...other, text: 'It is not in the book.' }));
  await fs.appendFile(file, JSON.stringify({ id: 'wh-80', bookTitle: 'Another Shore', bookAuthor: 'Ben Tester', quote: 'Salt and rope and tar.', note: 'Once more.' }) + '\n');
  const { placed } = await meanwhile(() => reconcileWaitingHighlights(dir));
  assert.deepEqual([placed, (await ids()).length, (await waiting()).some((w) => w.id === 'wh-80')], [1, 5, false], 'it finds its place');
});

await check('only the notes that were written down are counted, and a line that is torn, or a file that went, is left so', async () => {
  const { dir, marks } = await shelf();
  const file = path.join(dir, 'notes', `${(await fs.readdir(path.join(dir, 'books')))[0]}.jsonl`);
  await bring(dir, clip(1), clip(2));
  await fs.writeFile(file, `{"torn": \n${(await marks()).map((m) => JSON.stringify(m.quote === LINES[1] ? { ...m, id: undefined } : m)).join('\n')}\n`);
  const lines = async () => (await fs.readFile(file, 'utf8')).split('\n').filter(Boolean);
  const change = async (work, step) => {
    let done = false;
    setAtomicFsHooks({ sync: async (fh) => { if (!done) { done = true; await step(); } return fh.sync(); } });
    try { return await work(); } finally { resetAtomicFsHooks(); }
  };
  const again = await change(() => bring(dir, clip(1, { note: 'Too quiet.' }), clip(2, { note: 'Nobody ever does.' })), async () => fs.writeFile(file, (await fs.readFile(file, 'utf8')).replace('"note":""', '"note":"Changed in another program."')));
  assert.deepEqual([again.noted, (await lines()).length, (await lines())[0]], [1, 3, '{"torn": ']);
  assert.deepEqual((await lines()).slice(1).map((l) => JSON.parse(l).note), ['Changed in another program.', 'Nobody ever does.']);
  const went = await change(() => bring(dir, clip(2, { note: 'Nobody ever does.\r\n\r\nNor will they.' })), () => fs.rm(file));
  assert.deepEqual([went.noted, await fs.access(file).then(() => 'there', () => 'gone')], [undefined, 'gone']);
});

const late = (at, text, { book = 'Harbour Light (Ada Tester)', where = 'Location' } = {}) => `${book}\r\n- Your Note on ${where} ${at} | Added on Friday, April 5, 2024 8:00:00 PM\r\n\r\n${text}\r\n==========\r\n`;

await check('a note written days later stands at the end of the file, and goes to its highlight all the same', async () => {
  const { dir, marks } = await shelf();
  const other = { book: 'Another Shore (Ben Tester)' };
  const file = [clip(1), clip(2), clip(3), clip(1, { ...other, text: 'Salt and rope and tar.' }), clip(2, { ...other, text: 'And then the sea.' })];
  await bring(dir, ...file);
  const again = await bring(dir, ...file, late(12, 'Too quiet.'));
  assert.deepEqual([again.placed, again.waiting, again.noted, again.duplicates, again.works], [0, 0, 1, 4, []]);
  assert.deepEqual((await marks()).map((m) => m.note), ['Too quiet.', '', '']);
  const more = await bring(dir, ...file, late(12, 'Too quiet.'), late(11, 'And later still.'));
  assert.deepEqual([more.placed, more.waiting, more.noted], [0, 0, 1], 'and one more, on the same highlight');
  assert.deepEqual((await marks()).map((m) => m.note), ['Too quiet.\n\nAnd later still.', '', '']);
  assert.equal((await bring(dir, ...file)).duplicates, 5);
  const fresh = await shelf();
  assert.deepEqual([(await bring(fresh.dir, ...file, late(12, 'Too quiet.'), late(47, 'Nowhere.'))).waiting, (await fresh.marks()).map((m) => m.note)], [3, ['Too quiet.', '', '']], 'one that stands at no highlight waits');
});

await check('by its page alone a late note finds its highlight only when that is the one there', async () => {
  const paged = (n) => clip(n).replace(/Location \d+-\d+/, `page ${n < 3 ? n : 2}`);
  const { dir, marks } = await shelf();
  const others = [1, 2, 3].map((n) => clip(n, { book: 'Another Shore (Ben Tester)', text: `Line ${n} of another book.` }));
  await bring(dir, paged(1), paged(2), paged(3), ...others, late(1, 'On one.', { where: 'page' }), late(2, 'On which?', { where: 'page' }));
  assert.deepEqual((await marks()).map((m) => m.note), ['On one.', '', '']);
  assert.ok((await listWaitingHighlights(dir)).items.some((i) => i.note === 'On which?'));
});

await check('one that waited, got its note and found its book is known by the file from before', async () => {
  const dir = path.join(root, 'waited');
  await bring(dir, clip(1));
  assert.equal((await bring(dir, clip(1, { note: 'Too quiet.' }))).noted, 1);
  const { work } = await importBuffer(dir, Buffer.from(`---\ntitle: Harbour Light\nauthor: Ada Tester\n---\n\n# One\n\n${LINES.join('\n\n')}\n`), 'harbour.md');
  await reconcileWaitingHighlights(dir, { workId: work.id });
  assert.equal((await listWaitingHighlights(dir)).total, 0);
  assert.deepEqual([(await bring(dir, clip(1))).duplicates, (await bring(dir, clip(1, { note: 'Too quiet.' }))).duplicates], [1, 1]);
});

await check('a note of your own is not written over: the one from the device comes beside it', async () => {
  const { dir, marks } = await shelf();
  await bring(dir, clip(1));
  const [one] = await marks();
  await updateAnnotation(dir, one.id, { note: 'Mine, written here.' });
  await bring(dir, clip(1, { note: 'Too quiet.' }));
  assert.deepEqual((await marks()).map((m) => m.note), ['Mine, written here.', 'Too quiet.']);
});

await check('Kindle’s page with its tags closed the wrong way round', async () => {
  const page = `<html><body><div class='bodyContainer'><div class='bookTitle'>Harbour Light</div><div class='authors'>Ada Tester</div><div class='sectionHeading'>One</div>
<h3 class='noteHeading'>Highlight(<span class='highlight_yellow'>yellow</span>) - Page 3 · Location 45</div><div class='noteText'>${LINES[0]}</h3>
<h3 class='noteHeading'>Note - Page 3 · Location 45</div><div class='noteText'>Too quiet.</h3>
<h3 class='noteHeading'>Highlight(<span class='highlight_blue'>blue</span>) - Page 4 · Location 60</div><div class='noteText'>${LINES[1]}</h3>
</div></body></html>`;
  assert.deepEqual(parseKindleHtml(page).map((i) => [i.quote, i.note]), [[LINES[0], 'Too quiet.'], [LINES[1], '']]);
  const right = page.replace(/<\/div><div class='noteText'>/g, "</h3><div class='noteText'>").replace(/\.<\/h3>/g, '.</div>');
  assert.deepEqual(parseKindleHtml(right), parseKindleHtml(page));
});

await check('a text with an underlined heading and a list is a text', async () => {
  const text = 'Plans\n==========\n\nShopping\n- Milk | monday 3\n- Bread | tuesday\n\nAnd then the sea.\n';
  assert.equal(detectHighlightFormat('plans.txt', Buffer.from(text)), null);
  assert.equal(detectHighlightFormat('plans.txt', Buffer.from('Shopping list\n- Milk | monday\n\nPlans\n==========\n')), null);
  assert.equal(detectHighlightFormat('plans.txt', Buffer.from('Plans\n==========\n\n- Task 1 | monday\n- Task 2 | tuesday\n\nAnd then the sea.\n')), null);
  assert.equal(detectHighlightFormat('notes.txt', Buffer.from('Shopping Notes\n\n- Buy 2 loaves | bakery\n- Buy 3 apples | market\n\n==========\nEnd of list.\n')), null);
  assert.equal(detectHighlightFormat('My Clippings.txt', Buffer.from('\uFEFF' + clip(1))), 'kindle-clippings');
});

await fs.rm(root, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 }).catch(() => {});
console.log(`failed: ${failed}`);
process.exitCode = failed ? 1 : 0;
