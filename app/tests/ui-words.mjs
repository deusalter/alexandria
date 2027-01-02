// The words you looked up in your books, as leaves of a dictionary: they come by themselves, each leads to its place and
// back, one can be taken out, and who never looked anything up sees none of it.
import fs from 'node:fs';
import path from 'node:path';
import { openReader, equal, ok, select } from './helpers/reader.mjs';

const t = await openReader(['w-moby-dick', 'w-leaves-of-grass']);
const { check } = t.runner;
const FILE = path.join(t.dir, 'memory', 'yours', 'words.jsonl'), ONE = 't-moby-dick-1', panel = '.word-panel:not([hidden])';
const kept = () => fs.existsSync(FILE) ? fs.readFileSync(FILE, 'utf8').trim().split('\n').filter(Boolean).map((l) => JSON.parse(l)) : [];
const page = (at = '/words', o = {}) => t.page('#human-memory' + at, { ready: '.mind', ...o });
const shown = (p) => p.locator('.wd-word').allTextContents();
const lookUp = async (p, word) => {
  await select(p, ONE + ':2', word); await p.click('.selbar button:text-is("Look up")'); await p.waitForSelector(`${panel} .lw-entry`);
};
const saved = (p, press) => Promise.all([p.waitForResponse((r) => r.url().includes('/api/words') && r.request().method() !== 'GET'), press()]);

try {
  await check('who never looked a word up sees nothing of it', async () => {
    const p = await page(''); await p.waitForSelector('.nc-day');
    equal((await p.locator('.nc-day').allTextContents()).includes('Words'), false);
    await p.goto(`${t.base}/ui/index.html#human-memory/words`); await p.waitForSelector('.nothing h1'); equal(await p.locator('.nothing h1').textContent(), 'No words yet'); equal(await p.locator('#main h1').count(), 1, 'empty Words has a single h1'); await p.keyboard.press('ArrowRight'); await p.keyboard.press('PageUp'); equal(await p.locator('.nothing h1').textContent(), 'No words yet');
  });

  await check('a word whose meaning was shown is there, with its sentence and its book; one you typed is not', async () => {
    const p = await t.page('#reader/' + ONE);
    await saved(p, () => lookUp(p, 'insular')); equal(await p.locator(`${panel} a:text-is("Your words")`).count(), 0, 'nothing leads to an empty page');
    await p.keyboard.press('Escape'); await saved(p, () => lookUp(p, 'wharves'));
    await p.keyboard.press('Escape'); await p.keyboard.press('w'); await p.keyboard.type('lantern'); await p.keyboard.press('Enter'); await p.waitForFunction((s) => document.querySelector(s + ' .lw-head')?.textContent.startsWith('lantern'), panel);
    equal(kept().map((w) => w.word), ['insular', 'wharf']);
    await p.click(`${panel} .lw-more`);
    await p.click(`${panel} a:text-is("Your words")`); await p.waitForSelector('.wd-word');
    equal(await shown(p), ['wharf', 'insular'], 'the newest first');
    equal(await p.locator('.nc-day.on').textContent(), 'Words');
    ok((await p.locator('.wd-said').first().textContent()).includes('wharves as Indian isles by coral reefs'), 'the sentence it stood in'); equal(await p.locator('.wd-said b').allTextContents(), ['wharves', 'insular']);
    ok((await p.locator('.wd-from a').first().textContent()).startsWith('Herman Melville, Moby'), await p.locator('.wd-from a').first().textContent());
    equal(await p.locator('.wd-foot button:visible').count(), 0, 'one leaf has nothing to turn');
  });

  await check('a press gives the meaning, and another takes it away', async () => {
    const p = await page(), word = p.locator('.wd-word').first(); await word.focus(); await p.keyboard.press('Enter');
    await p.waitForSelector('.wd-means .lw-entry li'); equal(await word.getAttribute('aria-expanded'), 'true'); equal(await p.locator('.wd-means .lw-head').count(), 0, 'the word stands there already');
    await p.keyboard.press('Enter'); equal(await p.locator('.wd-means').count(), 0); equal(await word.getAttribute('aria-expanded'), 'false');
  });

  await check('More of a meaning turns onto the next leaves, and Less comes back', async () => {
    const was = fs.readFileSync(FILE, 'utf8'); fs.writeFileSync(FILE, ['whale', 'water', 'head'].map((w, i) => JSON.stringify({ id: 'word-long-' + i, word: w, met: w, quote: `The ${w} was there.`, workId: 'w-moby-dick', textId: ONE, target: ONE + ':2', start: i, end: i + w.length, title: 'Moby-Dick', date: `2026-11-0${3 - i}T12:00:00.000Z` })).join('\n') + '\n');
    try {
      const p = await page('/words', { w: 900, h: 560 }), leaf = () => p.evaluate(() => { const run = document.querySelector('.wd-run'), wide = run.clientWidth + parseFloat(getComputedStyle(run).columnGap), [newer, older] = document.querySelectorAll('.wd-foot button'); return { at: Math.round(run.scrollLeft / wide), last: Math.ceil(run.scrollWidth / wide) - 1, turns: !older.hidden, newer: !newer.disabled, older: !older.disabled, above: [...document.querySelectorAll('.wd-guide span')].map((s) => s.textContent) }; });
      await p.locator('.wd-word').nth(1).click(); await p.waitForSelector('.wd-means .lw-more'); const before = await leaf(), more = p.locator('.wd-means .lw-more').first();
      await more.focus(); await p.keyboard.press('Enter'); const after = await leaf(); ok(after.last > before.last, `More takes more room: ${JSON.stringify([before, after])}`); ok(after.turns, 'the leaves can be turned');
      const start = await p.evaluate(() => { const box = document.querySelector('.wd-run').getBoundingClientRect(), r = document.querySelector('.wd-means .lw-more[aria-expanded=true]').closest('.lw-entry').getClientRects()[0]; return r.left >= box.left - 1 && r.left < box.right; }); ok(start, 'you are where the meaning begins');
      for (let i = after.at; i <= after.last; i++) { const l = await leaf(); equal(l.at, i); equal(l.last, after.last); ok(l.above.every(Boolean), `above leaf ${i + 1} stands a word: ${l.above}`); equal(l.older, i < after.last, `leaf ${i + 1} of ${after.last + 1}`); if (i < after.last) await p.locator('.wd-foot button').nth(1).click(); }
      await more.focus(); await p.keyboard.press('Enter'); const less = await leaf(); equal(less.last, before.last); ok(less.at <= less.last); equal([less.turns, less.older], [less.last > 0, less.at < less.last]);
    } finally { fs.writeFileSync(FILE, was); }
  });

  await check('a word of the short chapter below the one you read is kept with its own place', async () => {
    const was = fs.readFileSync(FILE, 'utf8'), from = path.join(t.dir, 'books', 'w-leaves-of-grass', 'text'), poems = fs.readdirSync(from).map((f) => JSON.parse(fs.readFileSync(path.join(from, f), 'utf8'))).sort((a, b) => a.n - b.n), i = poems.findIndex((c) => c.blocks.some((b) => b.text?.includes('the biography famous'))), READ = poems[i - 1].id, BELOW = poems[i].id;
    const p = await t.page('#reader/' + READ, { h: 1000, scroll: true }); await p.waitForSelector(`.book[data-text="${BELOW}"] [data-block]`);
    const block = await p.evaluate((id) => [...document.querySelectorAll(`.book[data-text="${id}"] [data-block]`)].find((el) => el._text?.includes('biography')).dataset.block, BELOW), active = () => p.evaluate(() => window.AX.state.page.flow.active.id);
    await p.evaluate((id) => { const s = AX.state.page.flow.active.page.parentElement; s.scrollTop += document.querySelector(`.book[data-text="${id}"]`).getBoundingClientRect().top - s.getBoundingClientRect().top - s.clientHeight / 2; }, BELOW); await p.waitForFunction((id) => document.querySelector(`.book[data-text="${id}"]`).getBoundingClientRect().top < innerHeight * .6, BELOW);   // both stand in the window
    await select(p, block, 'biography'); equal(await active(), READ); ok(await p.evaluate(() => { const r = getSelection().getRangeAt(0).getBoundingClientRect(); return r.top > 0 && r.bottom < innerHeight; }), 'it stands in the window'); await saved(p, () => p.click('.selbar button:text-is("Look up")')); equal(await active(), READ, 'you still read the one above');
    await p.waitForSelector(`${panel} .lw-entry`); const it = kept().at(-1); equal([it.met, it.textId, it.target], ['biography', BELOW, block]); fs.writeFileSync(FILE, was); ok(it.quote.includes('the biography famous'), it.quote);
  });

  await check('its book leads to the place, and Back to the word', async () => {
    const p = await page(); await p.locator('.wd-from a').nth(1).click(); await p.waitForSelector(`.page.reader [data-block="${ONE}:2"]`);
    ok(await p.evaluate((id) => { const r = document.querySelector(`[data-block="${id}"]`).getBoundingClientRect(); return r.bottom > 0 && r.top < innerHeight && r.right > 0 && r.left < innerWidth; }, ONE + ':2'), 'the passage is on the page');
    await p.goBack(); await p.waitForSelector('.wd-word');
    equal(await p.evaluate(() => document.activeElement?.closest('.wd')?.querySelector('.wd-word').textContent), 'insular', 'the keyboard is where you left');
    await p.locator('.wd-from a').nth(1).click(); await p.waitForSelector(`.page.reader [data-block="${ONE}:2"]`); await p.evaluate(() => AX.go('#human-memory/words')); await p.waitForSelector('.wd-word'); equal(await p.evaluate(() => !!document.activeElement?.closest('.wd')), false, 'come to by itself, the page begins with the newest');
  });

  await check('one is taken out, and Undo brings it back to its place', async () => {
    const p = await page(), out = p.locator('.wd-out').first(); await out.focus(); await saved(p, () => p.keyboard.press('Enter'));
    await p.waitForFunction(() => document.querySelectorAll('.wd-word').length === 1); equal(kept().map((w) => w.word), ['insular']); equal(await p.evaluate(() => document.activeElement.textContent), 'insular', 'the keyboard goes to the next');
    await saved(p, () => p.click('#toast button:text-is("Undo")')); await p.waitForFunction(() => document.querySelectorAll('.wd-word').length === 2);
    equal(await shown(p), ['wharf', 'insular']); equal(kept().map((w) => w.word).sort(), ['insular', 'wharf']);
  });

  await check('Settings: they are not kept when you want none', async () => {
    const p = await t.page('#settings/archive', { ready: '.set-part' }), row = p.locator('.choice[aria-label="Words you look up"]'); equal(await row.locator('[aria-checked="true"]').textContent(), 'Keep');
    await row.locator('[data-id="no"]').click(); equal(await row.locator('[aria-checked="true"]').textContent(), 'Do not keep');
    const asked = []; p.on('request', (r) => { if (r.url().includes('/api/words')) asked.push(r.method()); });
    await p.goto(`${t.base}/ui/index.html#reader/${ONE}`); await p.waitForSelector('.book .blk'); await lookUp(p, 'commerce'); await p.keyboard.press('Escape'); await lookUp(p, 'streets');
    equal(asked, []); equal(kept().length, 2);
  });

  await check('a sentence is drawn with a printer\'s marks, and the file keeps the marks of the book', async () => {
    const own = `"Some of it is 'more,' and 'tis less," he said, "than the isles' own."`, one = { id: 'word-marks', word: 'less', met: 'less', quote: own, workId: 'w-moby-dick', textId: ONE, target: ONE + ':2', start: 0, end: 4, title: 'Moby-Dick', date: '2026-11-01T12:00:00.000Z' }, was = fs.readFileSync(FILE, 'utf8');
    fs.writeFileSync(FILE, JSON.stringify(one) + '\n'); const p = await page(); await p.waitForSelector('.wd-word');
    equal(await p.locator('.wd-said').textContent(), '“Some of it is ‘more,’ and ’tis less,” he said, “than the isles’ own.”'); equal(await p.locator('.wd-said b').allTextContents(), ['less']); equal(kept()[0].quote, own); fs.writeFileSync(FILE, was);
  });

  await check('many words fill leaves that turn: none is cut, none is missed, and the words above say where you are', async () => {
    const from = path.join(t.dir, 'books', 'w-moby-dick', 'text'), text = fs.readdirSync(from).map((f) => JSON.parse(fs.readFileSync(path.join(from, f), 'utf8'))).find((c) => c.id === ONE).blocks[1].text, words = [...text.matchAll(/\b[a-z]{3,}\b/g)].slice(0, 40); equal(words.length, 40);
    fs.writeFileSync(FILE, words.map((m, i) => JSON.stringify({ id: `word-${String(i).padStart(12, '0')}`, word: m[0], met: m[0], quote: (i % 2 ? '' : m[0] + ' ') + text.split(/\s+/).slice(i, i + 6 + (i * 11) % 47).join(' ') + '.', workId: 'w-moby-dick', textId: ONE, target: ONE + ':2', start: m.index, end: m.index + m[0].length, title: 'Moby-Dick', date: new Date(Date.UTC(2026, 9, 1 + i, 12)).toISOString() })).join('\n') + '\n');
    let turned = 0; for (const [w, h] of [[1280, 800], [1920, 1080], [1440, 900], [900, 700]]) {
      const p = await page('/words', { w, h }); await p.waitForSelector('.wd-word');
      const leaf = () => p.evaluate(() => { const run = document.querySelector('.wd-run'), box = run.getBoundingClientRect(), here = (el) => [...el.getClientRects()].some((r) => r.width && r.left >= box.left - 1 - 60 && r.right <= box.right + 1); return { at: run.scrollLeft, wide: run.clientWidth + parseFloat(getComputedStyle(run).columnGap), here: [...run.querySelectorAll('.wd-word')].filter(here).map((b) => b.closest('.wd').dataset.id), cut: [...run.querySelectorAll('.wd-word, .wd-from')].flatMap((el) => [...el.getClientRects()]).filter((r) => r.width && ((r.left < box.left - 1 && r.right > box.left + 1) || (r.left < box.right - 1 && r.right > box.right + 1) || r.bottom > box.bottom + 1)).length, above: [...document.querySelectorAll('.wd-guide span')].map((s) => s.textContent), older: document.querySelectorAll('.wd-foot button')[1].disabled }; });
      // The lines of the sentence in each column, and whether its book stands in the last of them.
      const over = await p.evaluate(() => [...document.querySelectorAll('.wd')].map((el) => { const boxes = [...el.getClientRects()], lines = (e) => { const tops = boxes.map(() => new Set()); for (const r of e.getClientRects()) if (r.width) tops[boxes.findIndex((b) => r.left >= b.left - 1 && r.left <= b.right + 1)]?.add(Math.round(r.top)); return tops.map((s) => s.size); }; return { word: el.querySelector('.wd-word').textContent, hyphens: getComputedStyle(el).hyphens, said: lines(el.querySelector('.wd-said')), from: lines(el.querySelector('.wd-from')) }; }).filter((x) => x.said.length > 1));
      turned += over.length;
      ok(over.every((x) => x.hyphens === 'manual' && x.said[0] >= 3 && x.said.at(-1) >= 2 && x.from.at(-1) === 1), `an entry that goes over the end of a column at ${w} has whole words, three lines before it, and after it two and the book: ` + JSON.stringify(over));
      const seen = []; for (let i = 0; i < 40; i++) { const l = await leaf(); equal(l.cut, 0, `nothing is cut on leaf ${i + 1} at ${w}`); ok(Math.abs(l.at - i * l.wide) < 2, `leaf ${i + 1} at ${w} stands straight: ${l.at}`); ok(l.above.every(Boolean), 'two words above leaf ' + (i + 1)); seen.push(...l.here); if (l.older) break; await p.keyboard.press(i % 2 ? 'PageDown' : 'ArrowRight'); await p.waitForFunction((x) => document.querySelector('.wd-run').scrollLeft > x, l.at); }
      equal(seen, words.map((_, i) => `word-${String(39 - i).padStart(12, '0')}`), `every word once at ${w}`);
      await p.keyboard.press('ArrowLeft'); equal((await leaf()).older, false);
      await p.locator('.wd-word').first().focus(); equal((await leaf()).at, 0, 'the leaf goes along with the keyboard'); await p.context().close();
    }
    ok(turned > 3, 'some entries do go over the end of a column: ' + turned);
  });
} finally {
  await t.finish();
}
