#!/usr/bin/env node
// The Reader by ear: the book is the page's heading and its chapters stand under it, a sentence is chosen, marked and
// noted with keys a screen reader leaves alone, and what each of them does is said once.
import fs from 'node:fs';
import path from 'node:path';
import { EAR, listen, twice } from './ear.mjs';
import { ownTime } from './helpers/time.mjs';
import { MOCK_AGENTS, authenticateContext, createRunner, createSampleEpub, importEpubApi, launchBrowser, startRealServer } from './ui-harness.mjs';

const runner = createRunner(), ok = (cond, msg) => { if (!cond) throw new Error(msg); }, same = (a, b, msg) => ok(JSON.stringify(a) === JSON.stringify(b), `${msg}: ${JSON.stringify(a)} instead of ${JSON.stringify(b)}`);
const srv = await startRealServer(), book = await importEpubApi(srv.baseUrl, createSampleEpub(), 'soundings.epub'), browser = await launchBrowser({ args: EAR }), errors = [];
try {
  const ctx = await browser.newContext({ viewport: { width: 1280, height: 800 }, reducedMotion: 'reduce' }); await ownTime(ctx); await authenticateContext(ctx, srv);
  const page = await ctx.newPage(), ear = await listen(page, { held: true }); page.setDefaultTimeout(process.env.CI ? 30000 : 8000); page.on('pageerror', (e) => errors.push(e.message));
  await page.goto(`${srv.baseUrl}/ui/index.html?theme=mordant&light=day&nohint#library`, { waitUntil: 'load' }); await page.waitForSelector('.page.library'); await ear.said();
  let first, second;

  await runner.check('Opening a book says the book, once', async () => {
    await page.evaluate((t) => window.AX.go('#reader/' + t), book.texts[0]); await page.waitForSelector('.book .blk'); const heard = await ear.said({ quiet: 500 });
    ok(heard.length && !twice(heard).length && !heard.some((l) => l.includes('(unheard)')) && heard.filter((l) => l.includes('The Northern Soundings')).length === 1, 'heard ' + JSON.stringify(heard));
    [first, second] = await page.evaluate(() => [...document.querySelectorAll('.book .text-title')].map((e) => e.textContent));
    const levels = await page.evaluate(() => [...document.querySelectorAll('#main h1, #main h2, #main h3')].filter((e) => e.getClientRects().length).map((e) => [+(e.getAttribute('aria-level') || e.tagName[1]), e.textContent])); same(levels.filter((x) => x[0] === 1).map((x) => x[1]), ['The Northern Soundings'], 'the one heading'); ok(levels.some((x) => x[0] === 2 && x[1] === first), 'the chapter under it: ' + JSON.stringify(levels));
  });
  await runner.check('A sentence is said, marked, noted, and the page is named when you come back to it', async () => {
    await page.evaluate(() => document.querySelector('.book .column').focus()); await ear.said(); ear.kept.length = 0;
    const one = await ear.press('Alt+j'), words = one[0]?.replace(/^¶ /, ''); ok(one.length === 1 && one[0].startsWith('¶ ') && words.length > 20, 'the sentence: ' + JSON.stringify(one));
    same(await ear.press('Alt+m'), ['¶ Marked.'], 'M'); await ear.press('Alt+j'); same(await ear.press('Alt+k'), [`¶ ${words} (marked)`], 'back on it'); await ear.press('Alt+j');
    const note = await ear.press('Alt+n'); ok(note.length === 1 && /^Your note, textbox, on “/.test(note[0]), 'N: ' + JSON.stringify(note)); await page.keyboard.type('Read twice'); await ear.said();
    const home = await ear.press('Escape'); ok(home.length === 1 && home[0].endsWith(', paragraph') && home[0].replace(/\u00ad/g, '').includes(note[0].split('“')[1].split('…')[0].split('”')[0]), 'back on the passage: ' + JSON.stringify(home)); same(await ear.press('Alt+b'), ['¶ Bookmarked.'], 'B');
    const on = await ear.press('Alt+]'); ok(on.length === 1 && on[0].endsWith(', heading') && on[0] !== `${first}, heading`, 'the next chapter: ' + JSON.stringify(on)); same(await ear.press('Alt+['), [`${first}, heading`], 'and back');
    same(ear.kept, [], 'keys the screen reader keeps for itself');
  });
  await runner.check('The list of chapters says each once, and a folded note says so and opens with Enter', async () => {
    const open = await ear.press('Alt+c'); ok(open.length === 1 && open[0].includes('Find in this book') && open[0].includes(first), 'Contents: ' + JSON.stringify(open));
    const down = await ear.press('ArrowDown'); ok(down.length === 1 && !twice(down).length && down[0].includes('option'), JSON.stringify(down)); await ear.press('Escape'); await ear.said({ quiet: 400 });
    await page.evaluate(async () => { const { fold } = await import('/ui/reader/margin.js'), P = window.AX.state.page, it = P.items.right.find((x) => x.kind === 'yours'); it.open = false; fold(it, true); }); await page.locator('.book .note.folded').first().focus();
    const folded = await ear.said(); ok(folded.length === 1 && folded[0].startsWith('Your note, folded'), JSON.stringify(folded)); const opened = await ear.press('Enter'); ok(opened.some((l) => l.includes('Read twice')), 'opened: ' + JSON.stringify(opened));
  });
  await runner.check('The list is named after what is in it, a long footnote is a footnote again, and a slow chapter leaves you where you are', async () => {
    const named = () => page.evaluate(() => document.getElementById('pp-list').getAttribute('aria-label')); if (await page.evaluate(() => /Bookmarked/.test(document.querySelector('.read-foot').textContent))) await ear.press('Alt+b');
    await ear.press('Alt+b'); await ear.press('Alt+c'); await page.locator('.pp-tabs button', { hasText: 'Bookmarks' }).click(); same(await named(), 'Bookmarks', 'the bookmarks'); await ear.press('Escape'); await ear.press('Alt+b'); await ear.press('Alt+c'); same(await named(), 'Chapters', 'with none left'); await ear.press('Escape');
    same(await page.evaluate(async () => { const { fold } = await import('/ui/reader/margin.js'), el = document.createElement('div'), it = { el, kind: 'book' }; el.setAttribute('role', 'doc-footnote'); const seen = []; for (const yes of [true, true, false]) { fold(it, yes); seen.push(el.getAttribute('role')); } return seen; }), ['group', 'group', 'doc-footnote'], 'the role');
    same(await page.evaluate(async () => { const { fold } = await import('/ui/reader/margin.js'); return ['Ask', null].map((name) => { const el = document.createElement('section'), it = { el, kind: 'said' }; if (name) el.setAttribute('aria-label', name); return [true, true, false, true, false].map((yes) => { fold(it, yes); return el.getAttribute('aria-label'); }); }); }), ['Ask', null].map((name) => ['A note, folded', 'A note, folded', name, 'A note, folded', name]), 'the name');
  });
  await runner.check('The next chapter takes the keyboard from wherever you asked for it, and not from where you went while it was slow', async () => {
    const open = () => page.evaluate(() => window.AX.state.page.flow.active.id), other = (was) => page.waitForFunction((id) => window.AX.state.page.flow.active?.id !== id, was);
    await page.locator('#to-settings').focus(); await ear.said(); const heard = await ear.press('Alt+]'); heard.push(...await ear.said({ quiet: 400 })); ok(heard.length === 1 && /heading$/.test(heard[0]), 'from Settings in the bar: ' + JSON.stringify(heard));
    let held = 0; await page.route('**/api/texts/**', async (r) => { held++; await new Promise((go) => setTimeout(go, 1500)); await r.continue().catch(() => {}); });
    await page.reload(); await page.waitForSelector('.book .blk'); await page.evaluate(() => document.querySelector('.book .column').focus()); const was = await open();
    await page.keyboard.press('Alt+['); await page.keyboard.press('Alt+y'); const line = await page.evaluate(() => document.activeElement.textContent + document.activeElement.className); await other(was); await page.waitForTimeout(300);
    const there = await page.evaluate(() => document.activeElement.textContent + document.activeElement.className); ok(held > 0, 'the chapter was not slow'); same(there, line, 'the Type line kept the keyboard'); await page.unroute('**/api/texts/**');
  });
  await runner.check('What is chosen in Contents and Search takes the keyboard: the chapter by its name, a passage by its words', async () => {
    await page.evaluate((t) => window.AX.go('#reader/' + t), book.texts[0]); await page.reload(); await page.waitForSelector('.book .blk'); await ear.said({ quiet: 500 });
    const one = first, two = second, at = async (keys) => { let heard = []; for (const k of keys) heard = await ear.press(k); return [...heard, ...await ear.said({ quiet: 400 })]; };
    await page.evaluate(() => document.querySelector('.book .column').focus()); await ear.said();
    same(await at(['Alt+c', 'ArrowDown', 'Enter']), [`${two}, heading`], 'the chapter below'); same(await at(['Alt+c', 'ArrowUp', 'Enter']), [`${one}, heading`], 'and above');
    same(await at(['Alt+c', 'ArrowDown', 'Escape']), [`${one}, heading`], 'left with Esc, it is where you were'); same(await at(['Alt+c', 'ArrowDown', 'Alt+c']), [`${two}, heading`], 'shut with its own key, it is where the page is');
    await ear.press('Alt+f'); await page.keyboard.type('grey channel'); await page.waitForFunction(() => document.querySelector('.page-panel .pp-row.words')); await ear.said(); const hit = await at(['Enter']); ok(hit.at(-1).startsWith('The surveyors worked') && hit.at(-1).endsWith(', paragraph'), 'a passage found: ' + JSON.stringify(hit));
    const on = () => page.evaluate(() => document.activeElement.textContent.replace(/\u00ad/g, '')); await ear.press('Alt+j'); await ear.press('Alt+m'); ok((await on()).includes('The surveyors worked'), 'marked, the keyboard is still on the passage'); const off = await ear.press('Alt+m'); for (let i = 0; i < 20 && !off.some((l) => l.includes('Mark removed.')); i++) off.push(...await ear.said({ quiet: 400 })); off.push(...await ear.said({ quiet: 400 })); ok(off.some((l) => l.includes('Mark removed.')) && off.length <= 2 && (await on()).includes('The surveyors worked'), 'and with the mark taken away: ' + JSON.stringify(off));
  });
  await runner.check('In a full margin the open Ask stays open with its name; what it leaves there has a name of its own, and opens with Enter', async () => {
    let own = await startRealServer(); const { texts: [t] } = await importEpubApi(own.baseUrl, createSampleEpub(), 'soundings.epub'), dir = path.join(own.archiveDir, 'summons'), date = '2026-12-20T10:00:00.000Z'; fs.mkdirSync(dir, { recursive: true });
    const quotes = ['mark cut into stone', 'above the highest tide', 'cannot blur the line', 'every sounding', 'cut into stone'];
    for (const [i, quote] of quotes.entries()) { const said = `Answer ${i + 1}. ` + 'The benchmark is what every sounding is counted from. '.repeat(9); fs.writeFileSync(path.join(dir, `s-${i}.json`), JSON.stringify({ id: `s-${i}`, agent: 'claude', date, prompt: 'Which?', anchor: { textId: t, block: `${t}:1`, quote }, response: [said], turns: [{ id: 't1', by: 'you', text: 'Which?', date, status: 'done' }, { id: 't2', by: 'claude', text: said, date, status: 'done' }] })); }
    own = await own.restart(); const small = await browser.newContext({ viewport: { width: 1280, height: 700 }, reducedMotion: 'reduce' }), p = await small.newPage(); await authenticateContext(small, own); p.on('pageerror', (e) => errors.push(e.message)); p.setDefaultTimeout(process.env.CI ? 30000 : 8000);
    await p.route('**/api/agents', (r) => r.fulfill({ json: MOCK_AGENTS })); await p.goto(`${own.baseUrl}/ui/index.html?theme=mordant&light=day&nohint#reader/${t}`, { waitUntil: 'load' }); await p.waitForFunction((n) => document.querySelectorAll('.margin.left .gloss').length === n, quotes.length);
    const lay = () => p.evaluate(async () => { document.activeElement.blur(); const { layoutMargins } = await import('/ui/reader/margin.js'); layoutMargins(window.AX.state.page); }), kinds = () => p.$$eval('.margin.left > *', (all) => all.map((e) => ({ dialog: e.matches('.dlg'), folded: e.classList.contains('folded'), role: e.getAttribute('role'), name: e.getAttribute('aria-label') })));
    await lay(); ok((await kinds()).some((k) => k.folded), 'the margin is not full: ' + JSON.stringify(await kinds()));
    await p.evaluate(() => { const b = [...document.querySelectorAll('.margin.left .gloss-toggle')].at(-1); b.closest('.gloss').classList.remove('folded'); b.click(); }); await p.waitForSelector('.dlg'); await lay();
    same((await kinds()).filter((k) => k.dialog), [{ dialog: true, folded: false, role: 'dialog', name: 'Ask' }], 'the open Ask');
    await p.focus('.dlg .dl-line'); await p.keyboard.press('Escape'); await p.waitForSelector('.dlg', { state: 'detached' }); await lay(); const left = await kinds(); ok(left.length === quotes.length && !left.some((k) => k.role === 'dialog' || k.name === 'Ask'), 'left behind: ' + JSON.stringify(left));
    const last = p.locator('.margin.left > .folded').last(), words = await last.locator('.gx').innerText(); await last.focus(); await p.keyboard.press('Enter'); await p.waitForFunction((words) => [...document.querySelectorAll('.margin.left > .dlg')].some((e) => e.innerText.includes(words)), words.slice(0, 9));
    await small.close(); await own.stop(true);
  });
  ok(!errors.length, 'Page errors: ' + errors.join('; '));
} finally { await browser.close(); await srv.stop(true); }
process.exit(runner.finish() ? 1 : 0);
