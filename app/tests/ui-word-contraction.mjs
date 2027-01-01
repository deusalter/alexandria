// Two-word contractions ("warn’t", "don’t", "’tis") show both halves directly in the compact word-lookup leaf so
// negation or the second word is never hidden behind More, while single-part forms and ordinary words stay compact.
import fs from 'node:fs';
import path from 'node:path';
import { openReader, equal, ok, select } from './helpers/reader.mjs';

const t = await openReader(['w-moby-dick']);
const { check } = t.runner;

const at = path.join(t.dir, 'books', 'w-talk');
fs.mkdirSync(path.join(at, 'text'), { recursive: true });
fs.writeFileSync(path.join(at, 'meta.json'), JSON.stringify({
  id: 'w-talk', title: 'Dockside', author: 'Clara Fenwick', language: 'English', year: 1851,
}));
fs.writeFileSync(path.join(at, 'text', '001.json'), JSON.stringify({
  id: 't-talk-1',
  workId: 'w-talk',
  title: 'One',
  blocks: [{
    id: 't-talk-1:1',
    kind: 'p',
    text: 'He warn’t ready, don’t you see; ’tis ’bout noon, let’s ask d’ye know what ye’ve seen, I’m sure insular winds blow.',
  }],
  footnotes: [],
}));

const leaf = '.word-leaf:not([hidden])';
const lookUp = async (p, block, word) => {
  await select(p, block, word);
  const btn = p.locator('.selbar button:text-is("Look up")');
  if (!await btn.isVisible()) await p.click('.selbar .sel-more');
  await btn.click();
  await p.waitForSelector(`${leaf} .lw-entry, ${leaf} .lw-none`);
};

try {
  await check('two-word contractions show both halves in the compact leaf without pressing More', async () => {
    const p = await t.page('#reader/t-talk-1');

    // warn’t -> leaf head "warn’t", compact body shows both Be and Not.
    await lookUp(p, 't-talk-1:1', 'warn’t');
    equal((await p.locator(`${leaf} .lf-head .lw-head`).textContent()).trim(), 'warn’t', 'leaf head names the contraction');
    const warnEntries = p.locator(`${leaf} .lw-list .lw-entry.lw-brief`);
    equal(await warnEntries.count(), 2, 'warn’t shows both parts in compact leaf');
    const warnHeads = (await warnEntries.locator('.lw-head').allTextContents()).map((s) => s.trim());
    equal(warnHeads, ['Be', 'Not'], 'both Be and Not stand plainly without repeating warn’t →');
    const warnBody = await p.locator(`${leaf} .lw-list`).textContent();
    ok(/negation/i.test(warnBody), 'negation meaning is visible without pressing More: ' + warnBody);
    ok(/To exist actually, or in the world of fact\./.test(warnBody) && !/to have ex|Pope/i.test(warnBody), 'be brief reads cleanly without garbled quote: ' + warnBody);

    // Expanding More shows full entries with every entry headed, and Less returns to both compact halves.
    await p.click(`${leaf} .lw-more`);
    await p.waitForFunction(() => document.querySelector('.word-leaf .lw-more')?.textContent === 'Less');
    ok(await p.locator(`${leaf} .lw-list .lw-entry`).count() >= 4, 'More shows full entries for both halves');
    const fullHeads = (await p.locator(`${leaf} .lw-list .lw-entry .lw-head`).allTextContents()).map((s) => s.trim().toLowerCase());
    ok(fullHeads.includes('be') && fullHeads.includes('not'), 'full view heads both halves: ' + JSON.stringify(fullHeads));
    await p.click(`${leaf} .lw-more`);
    await p.waitForFunction(() => document.querySelector('.word-leaf .lw-more')?.textContent === 'More');
    equal(await warnEntries.count(), 2, 'Less returns to both compact halves');
    await p.keyboard.press('Escape');

    // don’t -> Do + Not; ’tis -> It + Is.
    await lookUp(p, 't-talk-1:1', 'don’t');
    equal((await p.locator(`${leaf} .lw-list .lw-entry.lw-brief .lw-head`).allTextContents()).map((s) => s.trim()), ['Do', 'Not'], 'don’t shows Do and Not');
    await p.keyboard.press('Escape');

    await lookUp(p, 't-talk-1:1', '’tis');
    equal((await p.locator(`${leaf} .lw-list .lw-entry.lw-brief .lw-head`).allTextContents()).map((s) => s.trim()), ['It', 'Is'], '’tis shows It and Is');
    await p.keyboard.press('Escape');

    // Consistent Title Case across WordNet + Webster halves (let’s -> Let + Us, d’ye -> Do + You),
    // diacritic-folded deduplication (ye’ve -> Ye + Have, never obsolete Yë), and clean I’m brief without leading dot.
    await lookUp(p, 't-talk-1:1', 'let’s');
    const letsHeads = (await p.locator(`${leaf} .lw-list .lw-entry.lw-brief .lw-head`).allTextContents()).map((s) => s.replace(/\s*\/.*/, '').trim());
    equal(letsHeads, ['Let', 'Us'], 'let’s shows consistent Let and Us');
    await p.keyboard.press('Escape');

    await lookUp(p, 't-talk-1:1', 'd’ye');
    equal((await p.locator(`${leaf} .lw-list .lw-entry.lw-brief .lw-head`).allTextContents()).map((s) => s.trim()), ['Do', 'You'], 'd’ye shows consistent Do and You');
    await p.keyboard.press('Escape');

    await lookUp(p, 't-talk-1:1', 'ye’ve');
    equal((await p.locator(`${leaf} .lw-list .lw-entry.lw-brief .lw-head`).allTextContents()).map((s) => s.trim()), ['Ye', 'Have'], 'ye’ve shows Ye and Have without obsolete Yë');
    await p.keyboard.press('Escape');

    await lookUp(p, 't-talk-1:1', 'I’m');
    const imText = (await p.locator(`${leaf} .lw-list .lw-text`).first().textContent()).trim();
    equal(imText, 'A contraction of I am.', 'I’m brief has no stray leading dot');
    await p.keyboard.press('Escape');
  });

  await check('typed contraction lookup shows both halves, while single-part forms and ordinary words stay one compact entry', async () => {
    const p = await t.page('#reader/t-talk-1');

    // Typed lookup for warn't.
    await p.keyboard.press('w');
    await p.keyboard.type("warn't");
    await p.keyboard.press('Enter');
    await p.waitForSelector(`${leaf} .lw-entry`);
    equal((await p.locator(`${leaf} .lw-list .lw-entry.lw-brief .lw-head`).allTextContents()).map((s) => s.trim()), ['Be', 'Not'], 'typed warn’t shows both halves');
    await p.keyboard.press('Escape');

    // Single-part aphaeresis (’bout -> About) still renders as one compact entry with arrow in leaf head.
    await lookUp(p, 't-talk-1:1', '’bout');
    equal(await p.locator(`${leaf} .lw-list .lw-entry`).count(), 1, 'single-part aphaeresis stays one compact entry');
    ok((await p.locator(`${leaf} .lf-head .lw-head`).textContent()).toLowerCase().includes('about'), 'leaf head resolves ’bout to About');
    await p.keyboard.press('Escape');

    // Ordinary single word stays one compact entry.
    await lookUp(p, 't-talk-1:1', 'insular');
    equal(await p.locator(`${leaf} .lw-list .lw-entry`).count(), 1, 'ordinary word stays one compact entry');
    await p.keyboard.press('Escape');
  });
} finally {
  await t.finish();
}
