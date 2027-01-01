#!/usr/bin/env node
// A page two computers wrote on: a tab on that page and nowhere else, both versions, and each way of settling it.
import { DAYBOOK } from './helpers/daybook.mjs';
import fs from 'node:fs';
import path from 'node:path';
import { authenticateContext, createRunner, createSampleEpub, importEpubApi, launchBrowser, startRealServer } from './ui-harness.mjs';

const runner = createRunner(), errors = [];
const must = (ok, what) => { if (!ok) throw new Error(what); };
let srv = null, browser = null;
try {
  srv = await startRealServer();
  const book = await importEpubApi(srv.baseUrl, createSampleEpub({ title: 'The Northern Soundings', author: 'Clara Fenwick', year: '1894' }), 'soundings.epub');
  const root = path.join(srv.archiveDir, 'memory', 'notes', 'Bar');
  fs.mkdirSync(root, { recursive: true });
  const file = name => path.join(root, name), read = name => fs.readFileSync(file(name), 'utf8');
  const COPY = 'sync-conflict-20261221-214205-LAPTOP7';
  const same = Array.from({ length: 12 }, (_, i) => `Sounding ${i + 1} brought up sand.`).join('\n\n');
  const mine = `${same}\n\nNine feet at the post.\n\nThe pilot laughed.\n`, theirs = `${same}\n\nSeven feet at the post.\n\nThe pilot laughed.\n\nBox 14.\n`;
  const two = name => { fs.writeFileSync(file(name + '.md'), mine); fs.writeFileSync(file(`${name}.${COPY}.md`), theirs); };
  for (const name of ['This', 'Other', 'Both', 'Hand', 'Late']) two(name);
  fs.writeFileSync(file('One.md'), 'Nobody else wrote here.\n');

  fs.writeFileSync(file('.Away.md.icloud'), 'bplist00');
  fs.writeFileSync(file('Half.md'), Buffer.concat([Buffer.from('Half of it has come'), Buffer.from([0xc3])]));
  const days = path.join(srv.archiveDir, 'memory', 'yours'), day = words => `---\nid: h-2026-12-20\ndate: 2026-12-20\ntitle: 20 December 2026\nkind: journal\nvoice: human\n---\n\n${words}\n`;
  fs.mkdirSync(days, { recursive: true });
  fs.writeFileSync(path.join(days, '2026-12-20-20-december-2026.md'), day('Fog until noon.'));
  fs.writeFileSync(path.join(days, `2026-12-20-20-december-2026.${COPY}.md`), day('Fog until three.'));
  const half = path.join(days, '2026-12-18-18-december-2026.md'), come = day('Rain.').replaceAll('12-20', '12-18').replace('20 Dec', '18 Dec');
  fs.writeFileSync(half, Buffer.concat([Buffer.from(come), Buffer.from([0xc3])]));

  // A chapter that changed here and in Obsidian, as the move leaves it.
  const novel = path.join(srv.archiveDir, 'manuscripts', 'ms-bar');
  fs.mkdirSync(novel, { recursive: true });
  fs.writeFileSync(path.join(novel, 'manuscript.json'), JSON.stringify({ id: 'ms-bar', title: 'The Bar', kind: 'novel', chapters: [{ id: 'ms-bar/01', n: 1, title: 'Low water', file: '01-low-water.md' }, { id: 'ms-bar/02', n: 2, title: 'Flood', file: '02-flood.md' }] }));
  fs.writeFileSync(path.join(novel, '01-low-water.md'), 'Sand as far as the post.\n');
  fs.writeFileSync(path.join(novel, '02-flood.md'), 'It came at noon.\n');
  fs.writeFileSync(path.join(novel, '02-flood (from Obsidian 2026-12-21).md'), 'It came at dusk.\n');

  browser = await launchBrowser();
  const ctx = await browser.newContext({ viewport: { width: 1280, height: 800 }, reducedMotion: 'reduce' });
  await authenticateContext(ctx, srv);
  const page = await ctx.newPage();
  page.setDefaultTimeout(process.env.CI ? 20000 : 9000);
  page.on('pageerror', e => errors.push(e.message));
  await page.addInitScript(() => {
    window.syncReads = [];
    addEventListener('DOMContentLoaded', () => dispatchEvent(new Event('focus')), { once: true });
    const send = window.fetch;
    window.fetch = function (url, ...args) {
      if (/\/api\/sync\/(conflicts|status)$/.test(url)) {
        const early = document.documentElement.hasAttribute('data-first') || document.getElementById('main')?.classList.contains('comes');
        window.syncReads.push(early ? 'early' : url.split('/').pop());
      }
      return send.call(this, url, ...args);
    };
  });
  const goTo = hash => page.evaluate(x => { location.hash = x; }, hash);
  const note = name => '#human-memory/n/Bar/' + name + '.md';
  const at = name => page.waitForFunction(x => decodeURIComponent(location.hash) === x, note(name));
  const open = async name => { await goTo(note(name)); await page.waitForSelector('a#two'); await page.focus('a#two'); await page.keyboard.press('Enter'); await page.waitForSelector('.tw-fork'); };
  const button = name => page.getByRole('button', { name, exact: true });

  await runner.check('the tab stands on the page with two versions, and nowhere else', async () => {
    await page.emulateMedia({ reducedMotion: 'no-preference' });
    await page.goto(`${srv.baseUrl}/ui/index.html?fresh&nohint&theme=mordant${note('This')}`);
    await page.waitForSelector('a#two');
    await page.emulateMedia({ reducedMotion: 'reduce' });
    const reads = await page.evaluate(() => window.syncReads);
    must(reads.slice(0, 2).join() === 'conflicts,status', 'before the first page stood still: ' + reads);
    must((await page.textContent('#two')) === 'Two versions', 'what the tab says');
    for (const [hash, sel] of [[note('One'), '.ns .sheet'], ['#human-memory/f/Bar', '.fp-row'], ['#library', '.page.library, .page']]) {
      await goTo(hash); await page.waitForSelector(sel);
      must((await page.locator('#two').count()) === 0, 'a tab at ' + hash);
    }
    must((await page.locator('.nc-note, .fp-row').filter({ hasText: 'conflict' }).count()) === 0, 'the copy is listed as a page');
  });
  await runner.check('a note the other computer has and this one not yet is named in its folder', async () => {
    await goTo('#human-memory/f/Bar'); await page.waitForSelector('.fp-late');
    await page.reload(); await page.waitForSelector('.fp-late'); // opened on it, before it is known what is missing
    must((await page.textContent('.fp-late')) === 'AwayNot downloaded yet', await page.textContent('.fp-late'));
  });
  await runner.check('a note that has not come whole says so', async () => {
    await goTo(note('Half')); await page.waitForSelector('p#two');
    must((await page.textContent('#two')) === 'Still arriving', await page.textContent('#two'));
  });
  await runner.check('in the daybook the day itself leads to both, and shows at once what you kept', async () => {
    await goTo(DAYBOOK);
    const link = page.locator('.db-day[data-id="h-2026-12-20"] .db-two');
    await link.press('Enter'); await page.waitForSelector('.tw-fork');
    must((await page.textContent('.tw-head h1')) === '20 December 2026', await page.textContent('.tw-head h1'));
    await page.locator('.tw-keep').nth(1).press('Enter');
    await page.waitForFunction(() => /Fog until three/.test(document.querySelector('.db-day[data-id="h-2026-12-20"]')?.textContent || ''));
    must((await page.locator('a.db-two').count()) === 0, 'the day still says two');
    // One that has come only in part says so, until the rest is here.
    const late = page.locator('.db-day[data-id="h-2026-12-18"] .db-two');
    must((await late.textContent()) === 'Still arriving', await late.textContent());
    await page.waitForFunction(() => parseFloat(getComputedStyle(document.querySelector('.db-day[data-id="h-2026-12-18"] .db-two') || document.head).marginTop) > 0, null, { timeout: 5000 }).catch(() => must(false, 'it stands close under the date'));
    await goTo('#human-memory/h-2026-12-18'); await late.waitFor();
    must((await page.getByText('Still arriving').count()) === 1, 'the day says it, and the bar once more');
    fs.writeFileSync(half, come); await page.evaluate(() => dispatchEvent(new Event('focus'))); await late.waitFor({ state: 'detached' });
  });
  await runner.check('a chapter kept from Obsidian stands beside yours, and says where it is from', async () => {
    await goTo('#studio/ms-bar/02'); await page.waitForSelector('a#two');
    await page.press('a#two', 'Enter'); await page.waitForSelector('.tw-fork');
    must((await page.textContent('.tw-tops')).includes('Obsidian'), await page.textContent('.tw-tops'));
    must((await page.locator('.tw-side mark').allTextContents()).join('|') === 'noon|dusk', 'marked: ' + await page.locator('.tw-side mark').allTextContents());
    if (process.env.SHOT) await page.screenshot({ path: process.env.SHOT });
    await page.locator('.tw-keep').nth(1).press('Enter');
    await page.waitForFunction(() => location.hash.startsWith('#studio/ms-bar') && !document.getElementById('two'));
    must(fs.readFileSync(path.join(novel, '02-flood.md'), 'utf8') === 'It came at dusk.\n' && !fs.readdirSync(novel).some(x => /Obsidian/.test(x)), 'the files: ' + fs.readdirSync(novel));
  });
  await runner.check('it is one text, and parts where they differ; only that is marked', async () => {
    await open('This');
    must((await page.locator('.tw-fork').count()) === 2, 'the places they part');
    must((await page.locator('.tw-tops b').allTextContents()).join() === 'This page,LAPTOP7', 'whose they are: ' + await page.locator('.tw-tops b').allTextContents());
    must((await page.locator('.tw-side mark').allTextContents()).join('|') === 'Nine|Seven|Box 14.', 'marked: ' + await page.locator('.tw-side mark').allTextContents());
    must((await page.locator('.tw-same p').count()) < 12, 'all of what is the same is shown');
    await page.locator('.tw-more').press('Enter');
    must((await page.locator('.tw-same p').count()) === 13, 'the rest of what is the same');
  });
  await runner.check('this one is kept as it was', async () => {
    await page.locator('.tw-keep').nth(0).press('Enter');
    await at('This'); await page.waitForFunction(() => !document.getElementById('two'));
    must(read('This.md') === mine && !fs.existsSync(file(`This.${COPY}.md`)), 'the files');
  });
  await runner.check('the other one is kept as it was', async () => {
    await open('Other'); await page.locator('.tw-keep').nth(1).press('Enter');
    await at('Other');
    must(read('Other.md') === theirs && !fs.existsSync(file(`Other.${COPY}.md`)), 'the files');
  });
  await runner.check('both are kept, as two pages', async () => {
    await open('Both'); await button('Keep both').press('Enter');
    await at('Both');
    const kept = fs.readdirSync(root).filter(x => x.startsWith('Both')).map(read);
    must(kept.length === 2 && kept.includes(mine) && kept.includes(theirs), 'the files: ' + kept.length);
    await page.waitForFunction(() => [...document.querySelectorAll('.nc-note')].filter(x => x.textContent.startsWith('Both')).length === 2); // the column, without reading the page anew
  });
  await runner.check('one page out of both, by hand; Escape goes back and forgets neither what you took nor what you wrote', async () => {
    await open('Hand');
    const side = i => page.locator('.tw-side').nth(i);
    await side(1).press('Space'); await side(3).press('Enter');
    await button('Put together').press('Enter');
    must((await page.inputValue('.tw-hand')) === theirs, 'what you took: ' + await page.inputValue('.tw-hand'));
    await page.keyboard.press('Control+End'); await page.keyboard.type('Ask the clerk.');
    await page.keyboard.press('Escape');
    await page.waitForSelector('.tw-fork');
    await page.evaluate(async () => (await import('/ui/js/router.js')).redraw()); await page.waitForSelector('.tw-fork'); // as when the theme changes
    must((await side(1).getAttribute('aria-pressed')) === 'true' && (await side(0).getAttribute('aria-pressed')) === 'false', 'what you took is forgotten');
    await button('Put together').press('Enter');
    must((await page.inputValue('.tw-hand')).endsWith('Ask the clerk.'), 'what you wrote is forgotten');
    await button('Keep this').press('Enter');
    await at('Hand');
    must(read('Hand.md') === theirs + 'Ask the clerk.', 'the file: ' + read('Hand.md').slice(-60));
  });
  await runner.check('when a file changes meanwhile nothing is decided, and what you wrote stays', async () => {
    await open('Late'); await button('Put together').press('Enter');
    await page.fill('.tw-hand', 'Mine by hand.');
    fs.writeFileSync(file(`Late.${COPY}.md`), theirs + '\nAnd more.\n');
    await button('Keep this').press('Enter');
    await page.waitForFunction(() => /just changed/.test(document.body.textContent));
    must(read('Late.md') === mine && fs.existsSync(file(`Late.${COPY}.md`)), 'something was decided');
    must((await page.inputValue('.tw-hand')) === 'Mine by hand.', 'your words are gone');
    await button('Back to both').press('Enter');
    must((await page.locator('.tw-side').last().textContent()).includes('And more.'), 'the new words are not shown');
  });
  await runner.check('a note in a book written on twice: the tab is on its chapters, its words are shown, and both can be kept', async () => {
    const text = book.texts[0], work = await page.evaluate(async id => (await import('/ui/js/archive.js')).known(id)?.workId, text) || book.workId;
    must(work, 'the book is not known');
    const line = note => JSON.stringify({ id: 'a-001', date: '2026-12-21', kind: 'note', workId: work, textId: text, target: text, targetType: 'text', quote: '', note, motifs: [], links: [] }) + '\n';
    const notes = path.join(srv.archiveDir, 'notes');
    fs.mkdirSync(notes, { recursive: true });
    fs.writeFileSync(path.join(notes, work + '.jsonl'), line('He counts the masts.'));
    fs.writeFileSync(path.join(notes, `${work}.${COPY}.jsonl`), line('He counts the men.'));
    await page.goto(`${srv.baseUrl}/ui/index.html?nohint&theme=mordant&again#reader/${text}`);
    await page.waitForSelector('a#two'); await page.focus('a#two'); await page.keyboard.press('Enter');
    await page.waitForSelector('.tw-fork');
    must((await page.textContent('.tw-head h1')) === 'The Northern Soundings', await page.textContent('.tw-head h1'));
    must((await page.locator('.tw-side').allTextContents()).join('|') === 'He counts the masts.|He counts the men.', 'the words');
    await goTo('#library'); await page.waitForFunction(() => !document.getElementById('two'));
    await goTo('#reader'); await page.waitForSelector('a#two'); // the Reader opens the book you had, and writes its address by itself
    await page.focus('a#two'); await page.keyboard.press('Enter'); await page.waitForSelector('.tw-fork');
    must((await button('Put together').count()) === 0, 'a list of records is not put together by hand');
    await button('Keep both').press('Enter');
    await page.waitForFunction(() => location.hash.startsWith('#reader/'));
    must(await page.evaluate(() => ['He counts the masts.', 'He counts the men.'].every(n => window.ALEXANDRIA.annotations.some(a => a.note === n))), 'the page knows only one of them');
    const kept = fs.readFileSync(path.join(notes, work + '.jsonl'), 'utf8');
    must(kept.includes('the masts') && kept.includes('the men'), kept);
  });
  await runner.check('a second version that comes while the page is open is said at once, and so is its going', async () => {
    await goTo(note('One')); await page.waitForSelector('.ns .sheet'); must(!(await page.locator('#two').count()), 'a tab before there are two');
    fs.writeFileSync(file(`One.${COPY}.md`), 'Somebody else did.\n'); await page.waitForSelector('a#two');
    fs.unlinkSync(file(`One.${COPY}.md`)); await page.waitForSelector('a#two', { state: 'detached' });
  });
  await runner.check('a note that you give another name keeps its tab, which leads to both versions', async () => {
    two('Called'); await goTo(note('Called')); await page.waitForSelector('a#two');
    await page.click('textarea.ns-title'); await page.keyboard.press('ControlOrMeta+A'); await page.keyboard.type('Called otherwise'); await page.keyboard.press('Enter'); await at('Called otherwise');
    const its = () => page.evaluate(() => fetch('/api/sync/conflicts', { headers: window.AX?.token ? { 'X-Alexandria-Token': window.AX.token } : {} }).then(r => r.json()).then(r => '#versions/' + encodeURIComponent(r.conflicts.find(c => c.relPath.endsWith('/Called otherwise.md'))?.id)));
    await page.waitForFunction(x => document.querySelector('a#two')?.getAttribute('href') === x, await its());
    await page.press('a#two', 'Enter'); await page.waitForSelector('.tw-fork');
    must(read(`Called otherwise.${COPY}.md`) === theirs, 'the other version'); must((await page.textContent('.page')).includes('Seven feet'), 'the words of the other version');
  });
  await runner.check('both versions follow what is written elsewhere, but not while you have taken something', async () => {
    two('Live'); await open('Live');
    // Words you have selected stay; the page follows when you let them go.
    await page.evaluate(() => getSelection().selectAllChildren(document.querySelector('.tw-same p')));
    fs.writeFileSync(file(`Live.${COPY}.md`), theirs.replace('Seven', 'Six')); await page.waitForTimeout(1000); must(!/Six feet/.test(await page.textContent('.tw-text')), 'the words you selected were taken from under you');
    await page.evaluate(() => getSelection().removeAllRanges()); await page.waitForFunction(() => /Six feet/.test(document.querySelector('.tw-text').textContent));
    // Two answers in the wrong order: the later question has the last word.
    let first = true; const slow = async r => { const late = first; first = false; const got = await r.fetch(); if (late) await new Promise(ok => setTimeout(ok, 1500)); await r.fulfill({ response: got }); };
    await page.route('**/api/sync/conflicts/*', slow);
    const asks = page.waitForRequest(/api\/sync\/conflicts\/./); fs.writeFileSync(file(`Live.${COPY}.md`), theirs.replace('Seven', 'Eight')); await asks;
    fs.writeFileSync(file(`Live.${COPY}.md`), theirs.replace('Seven', 'Four')); await page.waitForTimeout(1800); await page.unroute('**/api/sync/conflicts/*', slow);
    must(/Four feet/.test(await page.textContent('.tw-text')), 'an older answer that came late is shown, or none');
    await page.locator('.tw-side').first().click();
    fs.writeFileSync(file(`Live.${COPY}.md`), theirs.replace('Seven', 'Five')); await page.waitForTimeout(1000);
    must(/Four feet/.test(await page.textContent('.tw-text')) && (await page.locator('.tw-side[aria-pressed=true]').count()) === 1, 'what you took is gone');
    await page.locator('.tw-side').first().click();
    fs.unlinkSync(file(`Live.${COPY}.md`)); await page.getByRole('link', { name: 'Open the page' }).press('Enter'); await at('Live');
  });
  await runner.check('words you wrote by hand stay when the other version changes, also after you went back to both', async () => {
    two('Words'); await open('Words'); await button('Put together').press('Enter');
    await page.fill('.tw-hand', 'My own words.'); await page.keyboard.press('Escape'); await page.waitForSelector('.tw-fork');
    fs.writeFileSync(file(`Words.${COPY}.md`), theirs.replace('Seven', 'Ten')); await page.waitForTimeout(1000);
    await button('Put together').press('Enter'); must((await page.inputValue('.tw-hand')) === 'My own words.', 'they are gone');
    await page.keyboard.press('Escape');
  });
  await runner.check('words you wrote by hand are offered again when you come back and the other version has changed meanwhile', async () => {
    two('Back'); await open('Back'); await button('Put together').press('Enter'); await page.fill('.tw-hand', 'Words of mine.'); await page.keyboard.press('Escape'); await page.waitForSelector('.tw-fork');
    await goTo(note('One')); await at('One'); await page.waitForSelector('.tw', { state: 'detached' });
    fs.writeFileSync(file(`Back.${COPY}.md`), theirs.replace('Seven', 'Two')); await open('Back'); await page.waitForFunction(() => /Two feet/.test(document.querySelector('.tw-text').textContent));
    const box = () => page.inputValue('.tw-hand');
    await button('Put together').press('Enter'); must(/Two feet at the post/.test(await box()), 'old words stood in a changed pair: ' + (await box()).slice(-60));
    await button('Use earlier words').press('Enter'); must((await box()) === 'Words of mine.', 'they are not offered: ' + (await box()).slice(-60));
    await page.keyboard.press('Escape'); await page.waitForSelector('.tw-fork');
    // Passages you take of the page as it is now are what you get, while earlier words stay offered.
    await page.locator('.tw-side').nth(1).press('Space'); await button('Put together').press('Enter'); must(/Two feet at the post/.test(await box()), 'what you took is not there: ' + (await box()).slice(-60)); await button('Use earlier words').waitFor();
    await page.keyboard.press('Escape'); await page.waitForSelector('.tw-fork'); await page.locator('.tw-side').nth(1).press('Space'); await button('Put together').press('Enter'); must((await box()) === 'Words of mine.', 'they are gone after it');
    await page.keyboard.press('Escape');
  });
  await runner.check('written by hand twice and then settled elsewhere, what you wrote in last is offered', async () => {
    two('Twice'); await open('Twice'); const again = async words => { await button('Put together').press('Enter'); await page.fill('.tw-hand', words); await page.keyboard.press('Escape'); await page.waitForSelector('.tw-fork'); };
    await again('Begun first.'); await page.locator('.tw-side').nth(1).press('Space'); await again('Begun second.'); await page.locator('.tw-side').nth(1).press('Space'); await again('Begun first, and written last.');
    fs.unlinkSync(file(`Twice.${COPY}.md`)); await page.waitForTimeout(600); await page.locator('.tw-keep').first().press('Enter');
    await page.waitForSelector('.tw-hand'); must((await page.inputValue('.tw-hand')) === 'Begun first, and written last.', 'offered is: ' + await page.inputValue('.tw-hand'));
  });
  await runner.check('words you wrote by hand are offered also when it was settled elsewhere after you came back, or while you were away', async () => {
    const away = async () => { await goTo(note('One')); await at('One'); await page.waitForSelector('.tw-head', { state: 'detached' }); }, copy = name => file(`${name}.${COPY}.md`), box = () => page.inputValue('.tw-hand');
    const offered = async words => { await page.waitForSelector('.tw-hand'); must((await box()) === words, 'offered is: ' + (await box()).slice(-60)); must(!(await button('Keep this').count()) && (await page.getByRole('link', { name: 'Open the page' }).count()), 'it can still be kept, or there is no way to the page'); };
    two('Later'); await open('Later'); const here = await page.evaluate(() => location.hash);
    await button('Put together').press('Enter'); await page.fill('.tw-hand', 'Not kept yet.'); await page.keyboard.press('Escape'); await page.waitForSelector('.tw-fork'); await away();
    fs.writeFileSync(copy('Later'), theirs.replace('Seven', 'Two')); await open('Later'); await page.waitForFunction(() => /Two feet/.test(document.querySelector('.tw-text').textContent));
    await button('Put together').press('Enter'); must(/Two feet at the post/.test(await box()), 'old words stood in a changed pair'); await button('Use earlier words').press('Enter'); must((await box()) === 'Not kept yet.', 'they are not offered'); await page.keyboard.press('Escape'); await page.waitForSelector('.tw-fork');
    fs.unlinkSync(copy('Later')); await page.waitForTimeout(1000); must(await page.locator('.tw-fork').count(), 'the page went, and your words with it');
    await button('Keep both').press('Enter'); await offered('Not kept yet.'); must(read('Later.md') === mine, 'the page was written over');
    await page.getByRole('link', { name: 'Open the page' }).press('Enter'); await at('Later'); await page.waitForSelector('.tw-head', { state: 'detached' });
    await goTo(here); await offered('Not kept yet.'); await page.keyboard.press('Escape'); await page.waitForSelector('.tw-hand', { state: 'detached' });
  });
  await runner.check('words you change after it was settled elsewhere are the ones offered when the same second version comes back', async () => {
    const away = async () => { await goTo(note('One')); await at('One'); await page.waitForSelector('.tw-head', { state: 'detached' }); };
    for (const [name, took] of [['Round', false], ['Taken', true]]) {
      const copy = file(`${name}.${COPY}.md`); two(name); await open(name); if (took) await page.locator('.tw-side').nth(1).press('Space'); const here = await page.evaluate(() => location.hash), same = fs.readFileSync(copy);
      await button('Put together').press('Enter'); await page.fill('.tw-hand', 'As I had it.'); await page.keyboard.press('Escape'); await page.waitForSelector('.tw-fork'); await away();
      fs.unlinkSync(copy); await page.waitForTimeout(1000); await goTo(here); await page.waitForSelector('.tw-hand'); await page.fill('.tw-hand', 'As I have it now.'); await away();
      fs.writeFileSync(copy, same); await page.waitForTimeout(1000); await goTo(here); await page.waitForSelector('.tw-hand'); await button('Keep this').waitFor();
      must((await page.inputValue('.tw-hand')) === 'As I have it now.', 'offered is: ' + await page.inputValue('.tw-hand')); await page.keyboard.press('Escape'); await page.waitForSelector('.tw-fork'); await away();
    }
  });
  await runner.check('when the other version is again as it was, its own draft stays and the later draft is offered', async () => {
    const version = async words => { fs.writeFileSync(file(`Turned.${COPY}.md`), words); await open('Turned'); await page.waitForFunction(x => document.querySelector('.tw-text').textContent.includes(x), /\w+ feet/.exec(words)[0]); await button('Put together').press('Enter'); };
    const leave = async words => { await page.fill('.tw-hand', words); await page.keyboard.press('Escape'); await page.waitForSelector('.tw-fork'); await goTo(note('One')); await at('One'); await page.waitForSelector('.tw-head', { state: 'detached' }); };
    two('Turned'); await version(theirs); await leave('Draft one.'); await version(theirs.replace('Seven', 'Two')); await leave('Draft two.'); await version(theirs);
    must((await page.inputValue('.tw-hand')) === 'Draft one.', 'own pair draft is: ' + await page.inputValue('.tw-hand'));
    await button('Use earlier words').press('Enter');
    must((await page.inputValue('.tw-hand')) === 'Draft two.', 'offered is: ' + await page.inputValue('.tw-hand')); await page.keyboard.press('Escape');
  });
  await runner.check('what you write by hand is not thrown away when the page was settled elsewhere', async () => {
    two('Settled'); await open('Settled'); await button('Put together').press('Enter'); await page.fill('.tw-hand', 'Only here.');
    fs.unlinkSync(file(`Settled.${COPY}.md`)); await page.waitForTimeout(600); await button('Keep this').press('Enter');
    await page.waitForFunction(() => /Your words are still here/.test(document.querySelector('#toast').textContent)); must((await page.inputValue('.tw-hand')) === 'Only here.', 'they are gone');
    must(read('Settled.md') === mine, 'the page was written over');
    // The same after you went back to both.
    two('Gone'); await open('Gone'); await button('Put together').press('Enter'); await page.fill('.tw-hand', 'Here too.'); await page.keyboard.press('Escape'); await page.waitForSelector('.tw-fork');
    fs.unlinkSync(file(`Gone.${COPY}.md`)); await page.waitForTimeout(600); await page.locator('.tw-keep').first().press('Enter');
    await page.waitForSelector('.tw-hand'); must((await page.inputValue('.tw-hand')) === 'Here too.', 'what you had written by hand is not offered'); must(read('Gone.md') === mine, 'the page was written over');
  });
  await runner.check('when it is settled and then parts again, both come back', async () => {
    two('Again'); await open('Again'); fs.unlinkSync(file(`Again.${COPY}.md`)); await page.getByRole('link', { name: 'Open the page' }).waitFor();
    await page.getByRole('link', { name: 'Open the page' }).focus();
    two('Again'); await page.waitForSelector('.tw-fork'); must(await page.evaluate(() => document.activeElement.classList.contains('scroller')), 'the keyboard is nowhere, or on something that decides');
  });
  await runner.check('when the last one in the archive is settled elsewhere, the page and the tab know', async () => {
    const all = dir => fs.readdirSync(dir, { recursive: true }).map(x => path.join(dir, String(x))).filter(x => /sync-conflict/.test(x)), copies = () => all(path.join(srv.archiveDir, 'memory')).concat(all(path.join(srv.archiveDir, 'notes')));
    two('Last'); await open('Last'); for (const x of copies()) fs.unlinkSync(x);
    await page.getByRole('link', { name: 'Open the page' }).waitFor(); await page.getByRole('link', { name: 'Open the page' }).press('Enter'); await at('Last');
    await page.waitForSelector('a#two', { state: 'detached' });
  });
  await runner.check('no errors on the page', async () => must(!errors.length, errors.join('; ')));
} catch (e) {
  await runner.check('the page could be driven', () => { throw e; });
} finally {
  if (browser) await browser.close();
  if (srv) await (srv.close ? srv.close() : srv.stop());
}
process.exit(runner.finish() ? 1 : 0);
