// A word looked up in the Reader: from the words over a selection or with W, in the language of its passage, with the
// other places it stands in your books. It opens where the contents do.
import fs from 'node:fs';
import path from 'node:path';
import { openReader, equal, ok, select } from './helpers/reader.mjs';

const t = await openReader(['w-moby-dick']);
const { check } = t.runner;

const book = (id, language, text) => {
  const at = path.join(t.dir, 'books', id), textId = `t-${id.slice(2)}-1`;
  fs.mkdirSync(path.join(at, 'text'), { recursive: true });
  fs.writeFileSync(path.join(at, 'meta.json'), JSON.stringify({ id, title: id.slice(2), author: 'Clara Fenwick', language }));
  fs.writeFileSync(path.join(at, 'text', '001.json'), JSON.stringify({ id: textId, workId: id, title: 'One', blocks: [{ id: `${textId}:1`, kind: 'p', text }], footnotes: [] }));
};
book('w-latin', 'Latin', 'Arma virumque cano, Troiae qui primus ab oris.');
book('w-german', 'German', 'Er war zu einem ungeheueren Ungeziefer verwandelt.');
book('w-brewer', 'English', 'Of hops and yeast, and of zymurgy in all its parts.');
fs.mkdirSync(path.join(t.dir, 'dictionaries', 'la'), { recursive: true });
fs.writeFileSync(path.join(t.dir, 'dictionaries', 'la', 'small.tsv'), 'uir\ta man, a husband\n');

const panel = '.word-panel:not([hidden])';
const heads = (p) => p.locator(`${panel} .lw-head`).allTextContents();
const focused = (p) => p.evaluate(() => document.activeElement?.className || '');
const lookUp = async (p, block, word) => {
  await select(p, block, word);
  await p.click('.selbar .sel-more'); await p.click('.selbar button:text-is("Look up")');
  await p.waitForSelector(`${panel} .lw-entry, ${panel} .lw-none`);
};

try {
  await check('a selected word is looked up: its meaning with its source, its other places, and Escape gives the page back', async () => {
    const p = await t.page('#reader/t-moby-dick-1');
    await lookUp(p, 't-moby-dick-1:2', 'insular');
    ok((await heads(p))[0].startsWith('insular'), (await heads(p)).join());
    equal(await p.locator(`${panel} .lw-word`).inputValue(), 'insular');
    ok((await p.locator(`${panel} .lw-src`).first().textContent()).startsWith('Open English WordNet'), 'the source is named');
    ok((await p.locator(`${panel} .lw-where`).allTextContents()).some((w) => w.includes('Chapter 58')), 'another chapter is listed');
    ok((await focused(p)).includes('lw-list'), 'the keyboard is at the meanings: ' + await focused(p));
    await p.keyboard.press('Escape');
    equal(await p.locator(panel).count(), 0);
    ok(await p.evaluate(() => !!document.activeElement.closest('.column')), 'and back at the page: ' + await focused(p));
  });

  await check('a passage is not offered to be looked up', async () => {
    const p = await t.page('#reader/t-moby-dick-1');
    await select(p, 't-moby-dick-1:2', 'There now is your insular city');
    await p.waitForSelector('.selbar:not([hidden])');
    equal(await p.locator('.selbar button:text-is("Look up")').count(), 0);
  });

  await check('W opens a line to type a word in; a form leads to its word; the contents take its place', async () => {
    const p = await t.page('#reader/t-moby-dick-1');
    await p.keyboard.press('w');
    await p.waitForSelector(panel);
    ok((await focused(p)).includes('lw-word'), 'the keyboard is in the line: ' + await focused(p));
    await p.keyboard.type('whales');
    await p.keyboard.press('Enter');
    await p.waitForSelector(`${panel} .lw-entry`);
    ok((await heads(p)).some((h) => h.startsWith('whales → whale')), (await heads(p)).join());
    await p.mouse.move(600, 790);
    await p.click('.read-foot button:text-is("Contents")');
    equal(await p.locator(panel).count(), 0);
    equal(await p.locator('.page-panel:not([hidden])').count(), 1);
  });

  await check('a long entry opens further, five places become all of them, and a place is gone to with a way back', async () => {
    const p = await t.page('#reader/t-moby-dick-1');
    await p.keyboard.press('w');
    await p.keyboard.type('whale');
    await p.keyboard.press('Enter');
    await p.waitForSelector(`${panel} .lw-more`);
    const more = p.locator(`${panel} .lw-more`).first();
    await more.click();
    equal(await more.getAttribute('aria-expanded'), 'true');
    equal(await p.locator(`${panel} .pp-row`).count(), 5);
    await p.click(`${panel} .lw-all`);
    await p.waitForFunction(() => document.querySelectorAll('.word-panel .pp-row').length > 5);
    equal(await p.locator(`${panel} .lw-all`).count(), 0);
    const row = p.locator(`${panel} .pp-row`).first(), text = await row.locator('.pp-line').textContent();
    await row.click();
    await p.waitForSelector('.way-back');
    equal(await p.locator(panel).count(), 0);
    ok(text.length > 0 && !(await p.evaluate(() => window.AX.state.page.id)).endsWith('moby-dick-1'), 'another chapter is open');
    await p.waitForFunction(() => [...(CSS.highlights.get('page-find') || [])].some((r) => /^whales?$/i.test(r.toString())));
  });

  const lights = (p, name = 'page-find') => p.evaluate((n) => [...(CSS.highlights.get(n) || [])].map((r) => r.toString()), name);
  const goTo = async (p, word) => {   // looked up, and the first of its places gone to
    await p.keyboard.press('w');
    await p.keyboard.type(word);
    await p.keyboard.press('Enter');
    await p.locator(`${panel} .pp-row`).first().click();
    await p.waitForFunction(() => [...(CSS.highlights.get('page-find') || [])].length > 0);
  };

  await check('when you go to a place, the next key is the page’s: none is left to the panel that has gone', async () => {
    const p = await t.page('#reader/t-moby-dick-1');
    await p.keyboard.press('w'); await p.keyboard.type('whale'); await p.keyboard.press('Enter'); await p.locator(`${panel} .pp-row`).first().waitFor();
    // Asked in the page before it is drawn again: until then a browser leaves the keyboard on what was just hidden, and a busy one takes keys meanwhile.
    equal(await p.evaluate(() => { const row = document.querySelector('.word-panel .pp-row'); row.focus(); row.click(); return !!document.activeElement.closest('.word-panel'); }), false);
  });

  await check('the word lit where you went goes out with Escape and with the next chapter, and leaves a later search alone', async () => {
    const p = await t.page('#reader/t-moby-dick-1');
    await goTo(p, 'whale');
    await p.keyboard.press('Escape');
    equal(await lights(p), []);
    await goTo(p, 'ship');
    const chapter = await p.evaluate(() => window.AX.state.page.id);
    await p.keyboard.press(']');
    await p.waitForFunction((was) => window.AX.state.page.id !== was, chapter);
    equal(await lights(p), []);
    await goTo(p, 'whale');
    await p.keyboard.press('f');
    await p.keyboard.type('the');
    await p.waitForFunction(() => [...CSS.highlights.get('page-find')].some((r) => /^the$/i.test(r.toString())));
    await p.locator('.column').first().dispatchEvent('pointerdown');
    ok((await lights(p)).length > 0, 'the words the search lit are still lit');
  });

  await check('a place in another book opens with the word lit there', async () => {
    const p = await t.page('#reader/t-moby-dick-1');
    await p.keyboard.press('w');
    await p.keyboard.type('zymurgy');
    await p.keyboard.press('Enter');
    await p.locator(`${panel} .pp-row`).first().click();
    await p.waitForFunction(() => [...(CSS.highlights.get('page-came') || [])].some((r) => r.toString().replace(/\u00ad/g, '') === 'zymurgy'));
  });

  await check('a Latin word is answered from your Latin dictionary, under the word it is a form of', async () => {
    const p = await t.page('#reader/t-latin-1');
    await lookUp(p, 't-latin-1:1', 'virumque');
    equal((await heads(p)).join(), 'virumque → uir');
    equal(await p.locator(`${panel} .pp-count`).textContent(), 'Latin');
    equal(await p.locator(`${panel} .lw-src`).textContent(), 'small');
  });

  await check('a language with no dictionary says so, and the folder where one goes opens', async () => {
    const p = await t.page('#reader/t-german-1'), sent = [];
    // Answered here: a test must not open windows.
    await p.route('**/api/dictionary/folder', (r) => { sent.push(r.request().postDataJSON()); r.fulfill({ json: { folder: 'dictionaries/de', path: '<archive>/dictionaries/de', opened: sent.length === 1 } }); });
    await lookUp(p, 't-german-1:1', 'Ungeziefer');
    equal(await p.locator(`${panel} .lw-none`).textContent(), 'No German dictionary.');
    ok((await p.locator(`${panel} .lw-how`).textContent()).includes('dictionaries/de'), 'the folder is named');
    equal(await p.locator(`${panel} .lw-entry`).count(), 0, 'and no English meaning is given');
    const folder = p.locator(`${panel} .lw-folder`);
    equal(await folder.textContent(), 'dictionaries/de');
    await folder.focus();
    await p.keyboard.press('Enter');
    await p.waitForFunction(() => document.activeElement.classList.contains('lw-folder'));
    await folder.click();
    await p.waitForFunction(() => document.querySelector('.word-panel .lw-folder').textContent === '<archive>/dictionaries/de');
    equal(sent, [{ language: 'de' }, { language: 'de' }], 'and where nothing opens it, the path is said');
  });
} finally {
  await t.finish();
}
