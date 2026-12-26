// The Studio, in a chapter that holds only properties: there is a line to write in, whatever key you begin with, and neither they nor the
// next chapter are changed.
import { equal, ok } from './helpers/studio.mjs';
import { put, settle, shown, readsSuite } from './helpers/studio-reads.mjs';

// Chapters that hold only what a template gave them: [name, the file, what the file says once "She waited." is typed].
const BARE = [
  ['nothing after them', '---\ntype: chapter\n---', '---\ntype: chapter\n---\n\nShe waited.'],
  ['their last line ended', '---\ntype: chapter\n---\n', '---\ntype: chapter\n---\n\nShe waited.\n'],
  ['empty lines after them', '---\ntype: chapter\n---\n\n', '---\ntype: chapter\n---\n\nShe waited.\n\n'],
  ['a line that says what is in them', '---\nstatus: draft\n---', '---\nstatus: draft\n---\n\nShe waited.'],
  ['only a footnote after them', '---\ntype: chapter\n---\n\n[^1]: The harbour book.\n', '---\ntype: chapter\n---\n\nShe waited.\n\n[^1]: The harbour book.\n'],
];
await readsSuite(({ check, open }) => [
...BARE.map(([name, text, after]) => () => check('a chapter with only properties has a line to write in, and the next chapter stays as it is: ' + name, async () => {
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
    for (let i = 0; i < 60 && a.files()['01'] !== after; i++) await p.waitForTimeout(100);
    equal(a.files()['01'], after, way); equal(a.files()['02'], 'Nobody rang for it.', way + ', the next chapter');
    await p.context().close();
  }
})),
]);
