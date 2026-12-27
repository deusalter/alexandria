// People in the Studio and your notes on them know of each other: the name leads to the note and shows its face, and beside
// the note stand the chapters they come in. The draft and the notes are invented.
import fs from 'node:fs';
import path from 'node:path';
import { openStudio, equal, ok } from './helpers/studio.mjs';

const t = await openStudio(), { check } = t.runner, PNG = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==', 'base64');
const TEXT = [
  'Reyes came down to the quay before it was light. “You are late,” said Ines Duarte. Ines looked at him. Reyes had brought the lantern.\n\nMrs. Hale kept the inn. She never liked Reyes.',
  'Ines Duarte went to the inn. Mrs. Hale gave her bread. Will said nothing, for Will was a boy; and when Mrs. Hale called, it was Will who came.',
  'They sailed on a Tuesday. Reyes slept. Then Will spoke to Reyes. Will he sail? Nobody knew.',
];
const NOTES = { 'People/Ines Duarte.md': '![[ines.png]]\n\nShe has the lantern.\n', 'People/The widow.md': '---\naliases: [Mrs. Hale]\n---\nKeeps the inn.\n', 'People/Will.md': 'A boy.\n' };
const a = await t.archive({ title: 'Salt', kind: 'novel', chapters: TEXT.map((text, i) => ({ n: i + 1, title: ['The Quay', 'The Inn', 'Tuesday'][i], text })) });
for (const [f, text] of Object.entries(NOTES)) { const at = path.join(a.dir, 'memory/notes', f); fs.mkdirSync(path.dirname(at), { recursive: true }); fs.writeFileSync(at, text); }
fs.writeFileSync(path.join(a.dir, 'memory/notes/People/ines.png'), PNG);
const p = t.watch(await (await t.context()).newPage()), go = (hash) => p.goto(`${a.base}/ui/index.html?theme=mordant&nohint#${hash}`), note = (name) => 'human-memory/n/People/' + encodeURIComponent(name) + '.md';
const people = async (name) => { await go(`studio/${t.MS}/01`); await p.reload(); await p.waitForSelector('.cm-content:focus'); await p.keyboard.press('Alt+o'); await p.waitForFunction((n) => [...document.querySelectorAll('.pl-name')].some((x) => x.textContent.startsWith(n)), name); await p.locator('.pl-line', { hasText: name }).locator('.pl-name').click(); await p.waitForSelector('.pl-passage'); };

await check('the note names the draft and the chapters they come in, and each leads to its place', async () => {
  await go(note('Ines Duarte'));
  await p.locator('.mg-draft a').nth(1).waitFor();
  equal(await p.locator('.mg-draft a').allInnerTexts(), ['1The Quay', '2The Inn'], 'the chapters');
  equal(await p.locator('.mg h3').first().innerText(), 'Salt', 'the draft');
  equal(await p.locator('.mg-strand path').count() > 0, true, 'their line through it');
  await p.locator('.mg-draft a').nth(1).focus();
  await p.keyboard.press('Enter');
  await p.waitForFunction(() => location.hash.startsWith('#studio/') && location.hash.includes('/02'));
  await p.waitForFunction(() => /Ines Duarte went/.test(document.querySelector('.cm-content')?.textContent || ''));
});
await check('in People their face stands under the name, and the name opens the note, also by keyboard', async () => {
  await people('Ines');
  await p.locator('.pl-face img').waitFor();
  equal(await p.locator('.pl-face').getAttribute('aria-label'), 'Ines Duarte, your note', 'said to a screen reader');
  const [face, index] = await p.$$eval('.pl-face, .pl-index', (l) => l.map((e) => { const r = e.getBoundingClientRect(); return [r.left, r.right]; }));
  ok(face[1] <= index[0], 'they lie over each other: ' + JSON.stringify([face, index]));
  await p.locator('.pl-line.on .pl-name').click();
  await p.waitForFunction(() => location.hash.endsWith('/n/People/Ines%20Duarte.md'));
  await people('Mrs. Hale');
  equal(await p.locator('.pl-face text').textContent(), 'W', 'without a picture their letter');
  await p.locator('.pl-face').focus();
  await p.keyboard.press('Enter');
  await p.waitForFunction(() => location.hash.endsWith('/n/People/The%20widow.md'));
});
await check('a name that is also a word is tied by nobody but you', async () => {
  await people('Will');
  await p.waitForTimeout(400);
  equal(await p.locator('.pl-face').count(), 0, 'tied by guess');
  await p.locator('.pl-add').fill('[[Will]]');
  await p.keyboard.press('Enter');
  await p.locator('.pl-face').waitFor();
  await go(note('Will'));
  await p.locator('.mg-draft a').nth(1).waitFor();
  equal(await p.locator('.mg-draft a').allInnerTexts(), ['2The Inn', '3Tuesday'], 'the chapters');
});
await check('in every width, asking to look for contradictions stands clear of the passage and of what is said of the name', async () => {
  await p.route('**/api/agents', (r) => r.fulfill({ json: ['claude', 'codex'].map((id) => ({ id, installed: true, version: '1' })) }));
  for (const width of [1000, 1050, 1100, 1200, 1280, 1500]) {
    await p.setViewportSize({ width, height: 800 });
    await people('Ines');
    await p.locator('.pl-ask button').first().waitFor();
    for (let i = 0; i < 3; i++) {
      const over = () => p.evaluate(() => { const box = (e) => e.getBoundingClientRect(), a = box(document.querySelector('.pl-ask')); return [...document.querySelectorAll('.pl-passage, .pl-face, .pl-index, .pl-kinds, .pl-also, .pl-never')].filter((e) => { const r = box(e); return r.width && a.left < r.right && a.right > r.left && a.top < r.bottom - 1 && a.bottom > r.top + 1; }).map((e) => e.className); });
      equal(await over(), [], `${width} wide, place ${i + 1}`);
      await p.keyboard.press('ArrowRight');
      await p.waitForTimeout(60);
    }
  }
  await p.unroute('**/api/agents');
});
await check('in a small window nothing lies over anything', async () => {
  await p.setViewportSize({ width: 700, height: 800 });
  await people('Ines');
  await p.locator('.pl-face').waitFor();
  const boxes = await p.$$eval('.pl-face, .pl-index, .pl-passage, .pl-acts', (l) => l.map((e) => { const r = e.getBoundingClientRect(); return { is: e.className, l: r.left, r: r.right, t: r.top, b: r.bottom }; }));
  for (const [i, x] of boxes.entries()) for (const y of boxes.slice(i + 1)) ok(x.r <= y.l + 1 || y.r <= x.l + 1 || x.b <= y.t + 1 || y.b <= x.t + 1, JSON.stringify([x, y]));
});
await check('your words are as they were', async () => { for (const [f, text] of Object.entries(NOTES)) equal(fs.readFileSync(path.join(a.dir, 'memory/notes', f), 'utf8'), text, f); equal(Object.values(a.files()), TEXT, 'the draft'); });
await t.finish();
process.exit(t.runner.finish() ? 1 : 0);
