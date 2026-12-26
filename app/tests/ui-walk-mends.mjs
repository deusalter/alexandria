// What a walk by ear and keys found missing: the place said after a page turn, a footnote followed, sentences chosen
// together, and books added on the Library.
import fs from 'node:fs';
import path from 'node:path';
import { openReader, ok } from './helpers/reader.mjs';

const t = await openReader(['w-moby-dick']);
const { check } = t.runner;

const long = (n) => `The keeper wrote down entry ${n} of the log while the lamp turned over the water. ` + 'The tide came in and went out again, and nobody on the island counted the hours it took. '.repeat(5);
const at = path.join(t.dir, 'books', 'w-walk');
fs.mkdirSync(path.join(at, 'text'), { recursive: true });
fs.writeFileSync(path.join(at, 'meta.json'), JSON.stringify({ id: 'w-walk', title: 'The Keeper', author: 'Clara Fenwick', language: 'English' }));
const chapter = (n, title, blocks, footnotes = []) => fs.writeFileSync(path.join(at, 'text', `00${n}.json`), JSON.stringify({ id: `t-walk-${n}`, workId: 'w-walk', title, blocks: blocks.map((b, i) => ({ id: `t-walk-${n}:${i + 1}`, kind: 'p', ...b })), footnotes }));
chapter(1, 'The First Lamp', [{ text: 'One stone stands. Two boats wait. Three gulls call. Four bells ring.', refs: [{ at: 17, id: 'fn-1', mark: '1' }] }, ...[1, 2, 3].map((n) => ({ text: long(n) }))], [{ id: 'fn-1', mark: '1', text: 'The stone was cut in 1868.' }]);
chapter(2, 'The Second Tide', [1, 2, 3].map((n) => ({ text: long(n) })));

// Everything the page says, as it is said.
const listen = () => { window.heard = []; new MutationObserver(() => { const s = document.getElementById('say')?.textContent; if (s) window.heard.push(s); }).observe(document, { subtree: true, childList: true, characterData: true }); };
const said = (p, pattern) => p.waitForFunction((source) => window.heard.some((s) => new RegExp(source).test(s)), pattern.source);

try {
  // None of them keeps where it was in the book: the next one would open there, and not at the first page.
  await t.together([
  () => check('without motion a turned page says where you are now, and names the chapter it brought', async () => {
    const p = await t.page('#reader/t-walk-1', { init: listen });
    for (let i = 0; i < 12; i++) {
      await p.evaluate(() => { window.heard = []; });
      await p.keyboard.press('Space');
      await said(p, /of the book|Page \d+ of/);
      const [says, shown] = await p.evaluate(() => [window.heard.at(-1), document.querySelector('.read-n').textContent]);
      ok(says.includes(shown), `the page shows ${shown} and says ${says}`);   // a page of the chapter, or how far into the book
      if (/The Second Tide/.test(says)) return;
    }
    ok(false, 'the second chapter was never named');
  }),

  () => check('a footnote followed from the keyboard is read out', async () => {
    const p = await t.page('#reader/t-walk-1', { init: listen });
    await p.focus('.fnref');
    await p.keyboard.press('Enter');
    await said(p, /Note 1.*The stone was cut in 1868\./);
  }),

  () => check('Shift J takes one more sentence into what is chosen, and M marks them all', async () => {
    const p = await t.page('#reader/t-walk-1', { init: listen });
    const chosen = () => p.evaluate(() => getSelection().toString());
    await p.keyboard.press('j');
    await said(p, /One stone stands\./);
    await p.keyboard.press('Shift+J');
    await said(p, /Two boats wait\./);
    await p.keyboard.press('Shift+J');
    await said(p, /Three gulls call\./);
    const all = (await chosen()).replace(/\u00ad/g, '');
    ok(/One stone stands\..*Two boats wait\. Three gulls call\./s.test(all) && !all.includes('Four'), all);
    await p.keyboard.press('m');
    await p.waitForSelector('mark.hl');
    const marked = await p.evaluate(() => [...document.querySelectorAll('mark.hl')].map((m) => m.textContent).join(''));
    ok(marked.includes('One stone') && marked.includes('Three gulls') && !marked.includes('Four'), marked);
  }),
  ]);

  await check('a book added on the Library is heard going in and arriving', async () => {
    const p = await t.page('#library', { init: listen, ready: '.lib-import' });
    const file = path.join(t.dir, 'evening.md');
    fs.writeFileSync(file, '---\ntitle: An Evening\nauthor: Clara Fenwick\n---\n\n# One\n\nThe lamp was lit.\n');
    await p.locator('.lib-picker').first().setInputFiles(file);
    await said(p, /^Adding/);
    await said(p, /1 book added\./);
  });
} finally {
  await t.finish();
}
