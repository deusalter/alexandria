// Reading and marking by keyboard alone: a sentence is chosen, said, marked, noted and asked about without a mouse.
import fs from 'node:fs';
import path from 'node:path';
import { openReader, equal, ok } from './helpers/reader.mjs';
import { until, chosen, press } from './helpers/reader-sentence.mjs';
import { sentences, sentenceAt } from '../ui/reader/offsets.js';

const t = await openReader(), { check } = t.runner;
const kept = (n) => { let raw = ''; try { raw = fs.readFileSync(path.join(t.dir, 'notes', 'w-moby-dick.jsonl'), 'utf8'); } catch { /* none yet */ } return raw.split('\n').filter(Boolean).map((l) => JSON.parse(l)).filter((a) => a.textId === 't-moby-dick-' + n); };
const said = (p) => p.evaluate(() => document.getElementById('say').textContent);
const every = (p, id) => p.evaluate(async (id) => { const { sentences } = await import('/ui/reader/offsets.js'); return [...document.querySelectorAll(`.book[data-text="${id}"] [data-block]`)].flatMap((b) => b._text?.trim() ? sentences(b._text).map((s) => b._text.slice(s.start, s.end)) : []); }, id);

await check('a title or an initial does not end a sentence', async () => {
  const text = ' “Is Mr. Starbuck here?” asked J. Coffin. Nobody spoke. It was I. He left.';
  equal(sentences(text).map((s) => text.slice(s.start, s.end)), ['“Is Mr. Starbuck here?” asked J. Coffin.', 'Nobody spoke.', 'It was I.', 'He left.']);
  const at = sentenceAt(text, text.indexOf('Starbuck')); equal(text.slice(at.start, at.end), '“Is Mr. Starbuck here?” asked J. Coffin.'); equal(sentences('We settled on plan B. Then we left. So said J. A. Coffin. Good. That was plan C. Everything changed.').length, 6, 'a letter that ends a sentence, and one that is a name'); equal(sentences('  '), []); equal(sentenceAt('', 0), { start: 0, end: 0 });
});
await t.together([
  () => check('J goes through the chapter sentence by sentence, says each, and keeps it in view; K goes back', async () => {
    const p = await t.page('#reader/t-moby-dick-2'), all = await every(p, 't-moby-dick-2'), went = [];
    for (let i = 0; i < 25; i++) { const c = await press(p, 'j'); went.push(c.text); ok(c.seen, 'out of view: ' + c.text.slice(0, 40)); if (i < 3) equal(await said(p), c.text.replace(/\s+/g, ' '), 'said'); }
    equal(went, all.slice(0, 25), 'in order, none left out'); equal((await press(p, 'k')).text, all[23], 'back'); ok(!await p.locator('.selbar').isVisible(), 'nothing covers the words');
    await p.keyboard.press('Shift+ArrowRight'); await p.keyboard.press('Shift+ArrowRight'); const more = await chosen(p); ok(more.text.length > all[23].length || more.block !== (await press(p, 'k')).block, 'Shift with an arrow makes it longer');
    await p.keyboard.press('Escape'); equal(await chosen(p), null, 'let go'); equal(await p.locator('.passage-line').count(), 0, 'and the line goes');
  }),
  () => check('M marks the sentence, it stays chosen, M takes the mark away, and J goes on from there', async () => {
    const p = await t.page('#reader/t-moby-dick-3'); await p.keyboard.press('m'); await until(() => chosen(p), 'the first M chooses'); equal(kept(3).length, 0, 'and marks nothing yet'); const one = await press(p, 'j');
    await p.keyboard.press('m'); await until(() => kept(3).length === 1, 'marked'); equal(kept(3)[0].quote, one.text); equal(await said(p), 'Marked.'); equal((await chosen(p)).text, one.text, 'still chosen');
    const next = await press(p, 'j'); ok(next.text !== one.text); equal((await press(p, 'k')).text, one.text); ok((await said(p)).endsWith(' (marked)'), 'says it is marked: ' + await said(p));
    await p.keyboard.press('m'); await until(() => kept(3).length === 0, 'the mark is gone'); equal((await chosen(p)).text, one.text, 'still chosen');
  }),
  () => check('N writes a note on it and M leaves that note alone; A asks about it', async () => {
    const p = await t.page('#reader/t-moby-dick-4'); await press(p, 'j'); const c = await press(p, 'j'); await p.keyboard.press('n'); await p.waitForFunction(() => document.activeElement.classList.contains('nt')); await p.keyboard.type('Mine'); await p.keyboard.press('Escape');
    await until(() => kept(4)[0]?.note === 'Mine', 'kept'); equal(kept(4)[0].quote, c.text); await press(p, 'j'); equal((await press(p, 'k')).text, c.text, 'J goes on from the note'); ok((await said(p)).endsWith(' (your note)'), await said(p));
    await p.keyboard.press('m'); await until(async () => await said(p) === 'There is a note on it.', 'says why not'); equal(kept(4).length, 1, 'the note is there');
    const free = await press(p, 'j'); await p.keyboard.press('a'); await p.waitForSelector('.dlg'); equal((await p.locator('.asked').textContent()).replaceAll('\u00AD', '').replaceAll('\u00A0', ' '), free.text, 'Ask is about these words');
  }),
  () => check('from the last sentence of a chapter to the first of the next, and back; from where the mouse has chosen', async () => {
    const p = await t.page('#reader/t-moby-dick-5'), here = await every(p, 't-moby-dick-5'); await p.keyboard.press('End');
    await p.evaluate(async () => { const { sentences, rangeOf } = await import('/ui/reader/offsets.js'), b = [...document.querySelectorAll('.book[data-text="t-moby-dick-5"] [data-block]')].filter((x) => x._text?.trim()).at(-1), s = sentences(b._text).at(-1), g = getSelection(); g.removeAllRanges(); g.addRange(rangeOf(b, s.start, s.start + 6)); });
    const on = await press(p, 'j'), next = await every(p, 't-moby-dick-6'); equal([on.book, on.text, on.seen], ['t-moby-dick-6', next[0], true]); const back = await press(p, 'k'); equal([back.book, back.text, back.seen], ['t-moby-dick-5', here.at(-1), true]);
  }),
  () => check('where pages turn, the page with the sentence is turned to', async () => {
    const p = await t.page('#reader/t-moby-dick-7'); await p.keyboard.press('y'); await p.click('.type-line [role=radio]:text-is("Turn")'); await p.keyboard.press('Escape'); await p.waitForSelector('.book.turned');
    const sheet = () => p.evaluate(() => AX.state.page.flow.place().sheet), was = await sheet(), all = await every(p, 't-moby-dick-7'); let c; for (let i = 0; i < 30 && await sheet() === was; i++) { c = await press(p, 'j'); ok(c.seen, 'out of view: ' + c.text.slice(0, 40)); }
    ok(await sheet() > was, 'turned'); ok(all.includes(c.text)); for (let i = 0; i < 3; i++) ok((await press(p, 'k')).seen, 'and back');
  }),
  () => check('what has been left behind is let go: no key acts on it, and a note is written on the page before you', async () => {
    const p = await t.page('#reader/t-moby-dick-18'), sheet = () => p.evaluate(() => AX.state.page.flow.place().sheet), top = () => p.evaluate(() => document.querySelector('.page-run').scrollTop);
    await press(p, 'j'); await press(p, 'j'); const from = await top(); for (let i = 0; i < 4; i++) { await p.keyboard.press(' '); await p.waitForTimeout(400); } await until(async () => await chosen(p) === null, 'let go when scrolled away'); const there = await top(); ok(there > from + 500, 'scrolled'); ok((await press(p, 'j')).seen); ok(await top() >= there - 5, 'J goes back ' + (there - await top()) + ' px'); await p.keyboard.press('Escape');
    await p.keyboard.press('Home'); await p.keyboard.press('y'); await p.click('.type-line [role=radio]:text-is("Turn")'); await p.keyboard.press('Escape'); await p.waitForSelector('.book.turned'); await press(p, 'j'); const was = await sheet(); await p.keyboard.press('PageDown'); await p.keyboard.press('n'); await p.waitForFunction(() => document.activeElement.classList.contains('nt')); await p.keyboard.type('Dear me, a note'); await p.keyboard.press('Escape');
    await until(() => kept(18)[0]?.note === 'Dear me, a note', 'the note is kept'); ok(await sheet() > was, 'still on the next page'); await press(p, 'j'); await p.keyboard.press('PageDown'); await until(async () => await chosen(p) === null, 'let go when turned'); const now = await sheet(); await p.keyboard.press('m'); await until(() => chosen(p), 'M chooses').catch(async (e) => { const d = await p.evaluate(() => ({ active: AX.state.page.id, sheets: AX.state.page.sheets, pages: AX.state.page.pages, rectoStart: AX.state.page.rectoStart, paired: AX.state.page.flow.paired?.id, place: AX.state.page.flow.place(), ae: document.activeElement?.className || document.activeElement?.tagName, sel: getSelection()?.toString()?.slice(0, 40), kept: document.querySelectorAll('.book mark.hl').length })); throw new Error(e.message + ' ' + JSON.stringify(d)); }); equal(kept(18).length, 1, 'M marks nothing out of sight'); equal(await sheet(), now, 'and stays on the page');
  }),
  () => check('a window made smaller does not take it from you: it comes back into sight', async () => {
    const p = await t.page('#reader/t-moby-dick-19', { h: 900 }); let c; for (let i = 0; i < 40; i++) { c = await press(p, 'j'); if (await p.evaluate(() => getSelection().getRangeAt(0).getBoundingClientRect().top > 560)) break; }
    await p.setViewportSize({ width: 1280, height: 480 }); await until(async () => { const x = await chosen(p); return x?.seen && x.text === c.text; }, 'the same sentence, in sight');
  }),
  () => check('a question asked low in the window comes into sight, and the answer does not fetch you back when you have read on', async () => {
    const p = await t.page('#reader/t-moby-dick-20', { h: 420 }); let answer; const held = new Promise((r) => { answer = r; });
    await p.route('**/api/agents', (r) => r.fulfill({ json: [{ id: 'claude', installed: true, version: '1' }] })); await p.route('**/api/summon', async (r) => { await held; await r.fulfill({ status: 500, contentType: 'application/json', body: '{"error":"No answer came."}' }); });
    for (let i = 0; i < 12; i++) { await press(p, 'j'); if (await p.evaluate(() => getSelection().getRangeAt(0).getBoundingClientRect().bottom > 250)) break; }
    await p.keyboard.press('a'); await p.waitForSelector('.dlg .dl-line:focus'); const line = () => p.evaluate(() => { const r = document.querySelector('.dlg .dl-line').getBoundingClientRect(), f = document.querySelector('.read-foot').getBoundingClientRect(); return r.top >= 0 && r.bottom <= f.top + 1; }); await until(line, 'the line to write on is in sight');
    await p.keyboard.type('Why'); await p.keyboard.press('Enter'); await p.waitForSelector('.dlg .ans-pulse'); const top = () => p.evaluate(() => document.querySelector('.page-run').scrollTop); let was; await until(async () => { const now = await top(), still = now === was; was = now; return still; }, 'the page has come to rest'); // Chapters far above are let go meanwhile, so it is the words that are asked where they stand.
    const there = await p.evaluate(() => { const s = document.querySelector('.page-run'); s.scrollBy(0, 1200); window.eye = [...document.querySelectorAll('.book [data-block]')].find((b) => b.getBoundingClientRect().bottom > s.getBoundingClientRect().top + 150); return window.eye.getBoundingClientRect().top; });
    answer(); await p.waitForSelector('.dlg .dl-failed', { state: 'attached' }); await p.waitForTimeout(500); const now = await p.evaluate(() => window.eye.getBoundingClientRect().top); ok(Math.abs(now - there) < 3, `the page stays where you read: the paragraph before you is at ${now} instead of ${there}`);
  }),
  () => check('a face that comes as you read on does not fetch you back to the sentence you chose', async () => {
    const p = await t.page('#reader/t-moby-dick-21'), run = (f) => p.evaluate(f);
    for (const first of ['face', 'you']) {
      await p.evaluate(() => AX.state.page.flow.go('t-moby-dick-21')); for (let i = 0; i < 3; i++) ok((await press(p, 'j')).seen, 'in view');
      const there = await p.evaluate((first) => { const s = document.querySelector('.page-run'), face = () => document.fonts.dispatchEvent(new Event('loadingdone')); if (first === 'face') face(); s.scrollBy({ top: 900, behavior: 'instant' }); window.eye = [...document.querySelectorAll('.book [data-block]')].find((b) => b.getBoundingClientRect().bottom > s.getBoundingClientRect().top + 200); const at = window.eye.getBoundingClientRect().top; if (first !== 'face') face(); return at; }, first);
      await run(() => new Promise((r) => { let n = 8; const on = () => (n-- ? requestAnimationFrame(on) : setTimeout(r, 60)); on(); })); const now = await run(() => window.eye.getBoundingClientRect().top), line = await run(() => AX.state.page.flow.geo.line);
      ok(Math.abs(now - there) < line * 1.5, `${first} first: the paragraph before you is at ${now} instead of ${there}`); equal(await run(() => document.querySelectorAll('.passage-line').length), 0, 'it is let go');
    }
    await p.close();
  }),
  () => check('Shift with the arrows never leaves a turned page askew, and turns to where the words end', async () => {
    const p = await t.page('#reader/t-moby-dick-9'); await p.keyboard.press('y'); await p.click('.type-line [role=radio]:text-is("Turn")'); await p.keyboard.press('Escape'); await p.waitForSelector('.book.turned'); await press(p, 'j');
    const state = () => p.evaluate(async () => { const { selected, rangeOf } = await import('/ui/reader/offsets.js'), f = AX.state.page.flow, c = f.active.col, b = c.getBoundingClientRect(), edge = f.place().sheet === 1 && f.active.rectoStart && f.geo.spread ? b.left + f.geo.measure + f.geo.fold : b.left, all = selected(document.querySelector('.page-run'))?.parts, s = getSelection(), up = s.rangeCount && s.getRangeAt(0).startContainer === s.focusNode && s.getRangeAt(0).startOffset === s.focusOffset, x = all?.at(up ? 0 : -1), q = x && [...rangeOf(x.el, up ? x.start : x.end - 1, up ? x.start + 1 : x.end).getClientRects()].at(-1), left = [...c.querySelectorAll('.blk')].flatMap((e) => [...e.getClientRects()]).map((r) => Math.abs(Math.round(r.left - edge))); return { sheet: f.place().sheet, askew: Math.min(...left), seen: !x || (!!q && q.left >= b.left - 9 && q.left < b.right), line: document.querySelectorAll('.passage-line').length, none: !x, chosen: x?.quote.slice(-30) }; });   // the last letter that is chosen, or the first when it grows upwards
    let straight = (await state()).askew, last, empty = 0; const first = (await state()).sheet;
    const hold = async (key, times, what) => { for (let i = 0; i < times; i++) { await p.keyboard.press(key); try { await until(async () => { last = await state(); return last.askew === straight && last.seen; }, 'straight'); } catch { throw new Error(`${what}, after ${i + 1}: ${JSON.stringify(last)}`); } if (last.none) empty++; } };
    await hold('Shift+ArrowDown', 40, 'down'); ok(last.sheet > first, 'turned');
    // Upwards it is made shorter than nothing first, and is still the passage when it grows on the other side.
    for (const [w, h] of [[1280, 800], [1920, 1080]]) { await p.keyboard.press('Escape'); await p.setViewportSize({ width: w, height: h }); await p.waitForTimeout(500); await p.keyboard.press('PageDown'); await p.waitForTimeout(400); await press(p, 'j'); straight = (await state()).askew; await hold('Shift+ArrowUp', 14, `up at ${w}`); ok((await state()).line, 'the line is still beside it'); await hold('Shift+ArrowDown', 6, 'and down again'); }
    // Words chosen with the mouse are no passage, and the page stays straight all the same.
    const byMouse = () => p.evaluate(async () => { const { rangeOf } = await import('/ui/reader/offsets.js'), c = AX.state.page.flow.active.col, b = c.getBoundingClientRect(), el = [...c.querySelectorAll('.blk')].find((e) => e._text?.length > 80 && [...e.getClientRects()].some((r) => r.left >= b.left - 9 && r.left < b.right)); const q = rangeOf(el, 20, 30), s = getSelection(); s.removeAllRanges(); s.addRange(q); });
    await p.keyboard.press('Escape'); await byMouse(); await hold('Shift+ArrowUp', 8, 'words chosen otherwise');
    // Letter by letter, ten back is nothing at all, wherever the lines break.
    await byMouse(); empty = 0; await hold('Shift+ArrowLeft', 14, 'back past nothing'); ok(empty > 0, 'never came by nothing');
  }),
  () => check('M twice at once leaves nothing, also over two paragraphs', async () => {
    const p = await t.page('#reader/t-moby-dick-10'); await p.route('**/api/annotations', async (r) => { await new Promise((d) => setTimeout(d, 300)); await r.continue(); }); await press(p, 'j'); await press(p, 'j'); await p.keyboard.press('m'); await p.keyboard.press('m'); await p.waitForTimeout(900); await until(() => kept(10).length === 0, 'the mark is gone'); equal(await p.locator('.book[data-text="t-moby-dick-10"] mark').count(), 0, 'on the page as well');
    const block = (await chosen(p)).block; for (let i = 0; i < 60 && await p.evaluate(async (b) => { const { selected } = await import('/ui/reader/offsets.js'); return selected(document.querySelector('.page-run')).parts.at(-1).block === b; }, block); i++) await p.keyboard.press('Shift+ArrowDown'); const all = (await chosen(p)).text;
    await p.keyboard.press('m'); await until(() => kept(10).length >= 2, 'both marked'); equal((await chosen(p)).text, all, 'still chosen'); await p.keyboard.press('m'); await until(() => kept(10).length === 0, 'and both taken away');
  }),
  () => check('in a book written from right to left the line stands on the right, scrolled and turned', async () => {
    const odd = await openReader([], t), d = path.join(odd.dir, 'books', 'w-nights'); fs.mkdirSync(path.join(d, 'text'), { recursive: true }); fs.writeFileSync(path.join(d, 'meta.json'), JSON.stringify({ id: 'w-nights', title: 'ألف ليلة وليلة', author: 'Nobody', language: 'ar' }));
    const words = 'كان فيما مضى من قديم الزمان وسالف العصر والأوان ملك من الملوك صاحب جند وأعوان وخدم وحشم، له ولدان أحدهما كبير والآخر صغير. '; fs.writeFileSync(path.join(d, 'text', '001.json'), JSON.stringify({ id: 't-nights-1', workId: 'w-nights', n: 1, title: 'الليلة الأولى', blocks: Array.from({ length: 12 }, (_, i) => ({ id: 't-nights-1:' + (i + 1), n: i + 1, kind: 'p', text: words.repeat(5).trim() })) })); await odd.restart();
    const p = await odd.page('#reader/t-nights-1'), right = () => p.evaluate(() => { const g = AX.state.page.flow.geo, l = [...document.querySelectorAll('.passage-line')].map((e) => e.getBoundingClientRect()), c = document.querySelector('.book .column').getBoundingClientRect(); return l.length >= 1 && l.every((r) => { const edge = g.spread && r.left < c.left + g.measure + g.fold / 2 ? c.left + g.measure : c.right; return r.left - edge >= 7 && r.left - edge <= 9; }); });
    for (let i = 0; i < 4; i++) ok((await press(p, 'j')).seen, 'in view'); ok(await right(), 'scrolled');
    await p.keyboard.press('Escape'); await p.keyboard.press('y'); await p.click('.type-line [role=radio]:text-is("Turn")'); await p.keyboard.press('Escape'); await p.waitForSelector('.book.turned'); for (let i = 0; i < 25; i++) ok((await press(p, 'j')).seen, 'in view, turned ' + i); ok(await right(), 'turned');
  }),
], 3);
process.exit(await t.finish());
