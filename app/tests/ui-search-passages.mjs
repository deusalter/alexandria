#!/usr/bin/env node
// Search, further in: the passages of a book as you go through them, what stands still meanwhile, what is marked in a line, letters of
// other scripts, and words you have only just written. By name, and the smallest window: ui-search.mjs.
import fs from 'node:fs/promises';
import path from 'node:path';
import { authenticateContext, waitForCondition } from './ui-harness.mjs';
import { ok, searchSuite } from './helpers/search.mjs';
import { fold, holds, marked, termsOf } from '../ui/js/match.js';

await searchSuite(async ({ check, srv, browser, page, pageErrors, post, book, rows, type, seen, found }) => {
  await check('under a passage stand the other places in its chapter that say it, all of them, and each opens there', async () => {
    const shown = async () => { await page.waitForSelector('.fi-places'); return page.locator('.fi-see .fi-text, .fi-place').evaluateAll((all) => all.map((p) => Number(/^Paragraph (\d+)/.exec(p.textContent)?.[1] ?? -1))); };
    await type('"says nothing more"'); const some = await shown(), before = await page.locator('.fi-see .fi-text').count(); ok(some.length > 20 && some.length < 60 && before > 1 && before < 8, `${before} and ${some.length} of them`);
    ok(some.every((n, i) => n === some[0] + i), 'they are not in their order: ' + some.join(' ')); ok(await page.locator('.fi-place').first().locator('mark').innerText() === 'says nothing more', 'what was found is not marked');
    await page.waitForSelector('.fi-see .whole-book'); await page.locator('.fi-go .primary').focus(); await page.keyboard.press('Tab'); await page.keyboard.press('Tab'); /* past the line of the whole book */ const at = () => page.evaluate(() => Number(/^Paragraph (\d+)/.exec(document.activeElement.textContent)?.[1] ?? -1)); ok(await at() === before, 'Tab does not lead there: ' + await at());
    for (let i = 0; i < 60; i++) await page.keyboard.press('ArrowDown'); ok(await at() === before + 60, 'the arrows end at ' + await at()); await page.keyboard.press('ArrowUp'); ok(await page.locator('#finder [aria-selected=true]').getAttribute('data-i') === '0', 'the list went along');
    await waitForCondition(async () => { await page.locator('.fi-see').evaluate((el) => { el.scrollTop = el.scrollHeight; }); return (await shown()).at(-1) === 149; }, 'the last place is not reached');
    await page.keyboard.press('Tab'); ok(await page.evaluate(() => document.activeElement.matches('#finder input')), 'Tab does not go round'); await page.keyboard.press('Shift+Tab'); ok(await at() === before + 59, 'the way back is lost');
    await page.keyboard.press('Enter'); await page.waitForSelector('.page.reader .blk'); ok(await page.locator('#finder').isHidden(), 'it stays open');
    await waitForCondition(() => page.evaluate((n) => { const b = [...document.querySelectorAll('.page.reader .blk')].find((x) => x.textContent.replaceAll('\u00AD', '').includes(`Paragraph ${n} speaks`)), r = b && b.getBoundingClientRect(); return !!r && r.top >= 0 && r.bottom <= innerHeight; }, before + 59), 'the paragraph is not in view');
    // A long paragraph begins shortly before the words, so that they are in view, and the other places too.
    await type('peregrination'); await page.waitForSelector('.fi-places'); const seenAt = await page.evaluate(() => { const box = document.querySelector('.fi-see').getBoundingClientRect(); return ['.fi-text mark', '.fi-place mark'].map((s) => { const r = document.querySelector('.fi-see ' + s).getBoundingClientRect(); return r.top > box.top && r.bottom < box.bottom; }); });
    ok(seenAt.every(Boolean), 'what was found is out of sight: ' + seenAt);
    const [wide, others] = await page.evaluate(() => ['.fi-text', '.fi-places'].map((s) => document.querySelector('.fi-see ' + s).getBoundingClientRect().width)); ok(Math.abs(wide - others) < 2, `the passage is ${wide} wide, the other places ${others}`); ok(/^…\u00A0Grass grew/.test(await page.locator('.fi-see .fi-text').first().innerText()), await page.locator('.fi-see .fi-text').first().innerText());
    // Whatever stands beside it, long or without a space, what was found is there and in view; and the frame of a place is inside the page.
    for (const [word, n] of [['brigantine', 3], ['天体観測', 3]]) {
      await type(word); await page.waitForSelector('.fi-places'); const all = await page.evaluate(() => { const box = document.querySelector('.fi-see').getBoundingClientRect(); return [...document.querySelectorAll('.fi-see .fi-text, .fi-place')].map((p) => [...p.querySelectorAll('mark')].map((m) => m.getBoundingClientRect()).filter((r) => r.top > box.top && r.bottom < box.bottom).length); });
      ok(all.length === n && all.every(Boolean), `${word}: ${all}`);
      if (word !== 'brigantine') { const long = await page.locator('.fi-see .fi-text, .fi-place').evaluateAll((all) => all.map((p) => p.textContent.length)); ok(long[0] < 260 && long[1] < 140 && long[2] < 140, `letters twice as wide take twice the room: ${long}`); }
      // A narrow window takes nothing from them: they end where the dots are, after a whole word.
      const size = page.viewportSize(); await page.setViewportSize({ width: 620, height: 800 }); const cut = await page.locator('.fi-place > span').evaluateAll((all) => all.filter((s) => s.scrollHeight > s.clientHeight + 1).map((s) => `${s.clientHeight} of ${s.scrollHeight}`)); await page.setViewportSize(size);
      ok(!cut.length, `${word}: a place loses its end, ${cut}`);
    }
    ok(await page.evaluate(() => { const box = document.querySelector('.fi-see'), r = document.querySelector('.fi-place').getBoundingClientRect(), b = box.getBoundingClientRect(); return r.left >= b.left && r.right <= b.left + box.clientLeft + box.clientWidth + .5; }), 'a place runs over the edge');
    const spoken = await page.evaluate(async () => { const { asSpoken } = await import('/ui/js/search.js'); return ['In 1920. The *tide* rose - and __fell__.', '1. First, 2 * 3 * 4 and snake_case_name.', '## A **bold** [word](https://a.b)', '![A quay](pictures/quay.png)', '> Said\n- once'].map(asSpoken); });
    ok(JSON.stringify(spoken) === JSON.stringify(['In 1920. The tide rose - and fell.', '1. First, 2 * 3 * 4 and snake_case_name.', 'A bold word', '', 'Said\nonce']), JSON.stringify(spoken));
    await type('anchorage'); ok(await page.locator('.fi-places').count() === 0, 'a word that stands in one place has others');
    await page.locator('#finder input').focus(); await page.keyboard.press('Enter'); await page.waitForFunction(() => document.getElementById('finder').hidden);
  });
  await check('it says what you last asked, so the next hit is one key away; the pointer can open too', async () => {
    await page.keyboard.press('Control+k'); ok(await page.locator('#finder input').inputValue() === 'anchorage', 'forgotten'); await type('morning'); await page.locator('.fi-hit').first().click(); await page.waitForFunction(() => location.hash.startsWith('#human-memory/'));
  });
  await check('a day with an hour in its file is found by the date it is called', async () => {
    const file = path.join(srv.archiveDir, 'memory', 'yours', '2024-06-09.md');
    await fs.writeFile(file, '---\nid: h-2024-06-09\nkind: journal\ntitle: 9 June 2024\ndate: 2024-06-09T10:30:00\n---\n\nRain on the slates.\n');
    await waitForCondition(() => page.evaluate(async () => { const { A, refresh } = await import('/ui/js/archive.js'); await refresh(); return !!A.get('h-2024-06-09'); }));
    const got = await found('9 june 2024'); await page.keyboard.press('Escape'); await fs.rm(file);
    ok(got.length === 1 && got[0] === '9 Jun 2024', JSON.stringify(got));
  });
  await check('what lies under it is out of reach, Tab stays inside, and Esc gives the focus back', async () => {
    await page.locator('#to-settings').focus(); await page.keyboard.press('Control+k'); await type('soundings');
    for (let i = 0; i < 12; i++) { await page.keyboard.press('Tab'); ok(await page.evaluate(() => !!document.activeElement.closest('#finder')), 'Tab left Search'); }
    ok(await page.evaluate(() => document.getElementById('main').inert && document.getElementById('head').inert), 'the page under it answers');
    await page.keyboard.press('Escape'); ok(await page.evaluate(() => document.activeElement.id === 'to-settings' && !document.getElementById('main').inert), 'the focus is lost');
  });
  await check('what is done where you are leaves you there, and a click on All goes on by keyboard', async () => {
    await page.locator('#to-settings').focus(); await page.keyboard.press('Control+k'); await type('day or night'); await page.keyboard.press('Enter'); ok(await page.evaluate(() => document.activeElement.id) === 'to-settings', 'the focus is lost'); await page.keyboard.press('d');
    await page.goto(page.url().replace(/#.*/, '#library')); await page.waitForSelector('.shelf [role=option]:is([aria-selected=true], [data-cursor=true])'); await page.locator('.shelf').focus(); await page.keyboard.press('Control+k'); await type('day or night'); await page.keyboard.press('Enter'); await waitForCondition(() => page.evaluate(() => document.activeElement.matches('.shelf')), 'the shelf is drawn again, and the focus is not on it'); const lit = () => page.evaluate(() => document.documentElement.dataset.light), was = await lit(); await page.waitForTimeout(750); await page.keyboard.press('d'); await waitForCondition(async () => await lit() !== was, 'D does nothing'); ok(await page.evaluate(() => document.activeElement.matches('.shelf')), 'D takes the focus away');
    await page.keyboard.press('Control+k'); await type('light'); const all = page.locator('button.fi-group').first(); await all.click(); ok(await page.evaluate(() => document.activeElement.matches('#finder input')), 'the keyboard is outside Search'); await page.keyboard.press('Escape');
  });
  await check('the list stays where it is when more passages come', async () => {
    await type('lantern above'); await page.locator('[data-kind=words]').click(); const list = page.locator('.fi-list'); let at = 0;
    for (const end = Date.now() + 15000; Date.now() < end && await page.locator('.fi-hit').count() < 230;) { const now = await list.evaluate((e) => { const was = e.scrollTop; e.scrollTop = e.scrollHeight; return was; }); ok(now >= at - 2, `it jumped from ${at} to ${now}`); at = await list.evaluate((e) => e.scrollTop); await page.waitForTimeout(60); }
    ok(await page.locator('.fi-hit').count() >= 230, 'not all of them came: ' + await page.locator('.fi-hit').count()); await page.keyboard.press('Escape');
  });
  await check('the one you had moved to stays the one, and the list stands still, when something else in the archive changes', async () => {
    await type('lantern quay'); await page.locator('[data-kind=words]').click(); for (let i = 0; i < 45; i++) await page.keyboard.press('ArrowDown'); const where = () => page.evaluate(() => { const on = document.querySelector('.fi-hit[aria-selected=true]'), l = document.querySelector('.fi-list'); return [on?.textContent, l.scrollTop, l.querySelectorAll('.fi-hit').length > 45]; }), was = await where(); ok(was[1] > 0 && was[2], 'it is at the top: ' + was);
    const seen = await page.evaluate(async () => { const all = [], l = document.querySelector('.fi-list'), o = new MutationObserver(() => all.push([document.querySelector('.fi-hit[aria-selected=true]')?.textContent, l.scrollTop])); o.observe(l, { childList: true }); (await import('/ui/js/bus.js')).emit('archive:changed'); await new Promise((r) => setTimeout(r, 30)); while (l.getAttribute('aria-busy') !== 'false') await new Promise((r) => setTimeout(r, 20)); await new Promise((r) => setTimeout(r, 30)); o.disconnect(); return all; });
    ok(JSON.stringify(await where()) === JSON.stringify(was), JSON.stringify([was, await where()])); ok(seen.length && seen.every(([on, top]) => on === was[0] && top === was[1]), 'it moved on the way: ' + JSON.stringify(seen)); await page.keyboard.press('Escape'); await page.waitForSelector('#finder', { state: 'hidden' });
  });
  await check('what was found shows in its line however wide its letters are, and when the window is made narrower', async () => {
    const was = page.viewportSize(), hidden = () => page.evaluate(() => [...document.querySelectorAll('.fi-line')].filter((l) => { const m = l.querySelector('mark'); return !m || m.getBoundingClientRect().right > l.getBoundingClientRect().right - 8; }).map((l) => l.textContent.slice(0, 40)));
    for (const [name, content] of [['Capitals', 'MOWN WHEAT AND WARM WEATHER WHEN WE WENT HOME, farolim behind us.'], ['Harbour', '港の灯台は夜ごとに海を照らし船は静かに入ってくる朝の霧の中へ出て farolim を見た。'], ['Shore', 'We went down to the shore in the evening and stood a while at the farolim.']]) await post('/api/notes/file', { path: `Coast/${name}.md`, content: content + '\n' });
    await page.setViewportSize({ width: 600, height: 800 }); await type('farolim'); await page.waitForSelector('.fi-line mark'); ok(await page.locator('.fi-line').count() === 3, 'not all three are found'); ok(!(await hidden()).length, 'at 600: ' + await hidden()); ok(await page.evaluate(() => [...document.querySelectorAll('.fi-line')].filter((l) => /^…/.test(l.textContent)).every((l) => { const r = document.createRange(); r.selectNodeContents(l); return r.getBoundingClientRect().width > l.clientWidth * .6; })), 'a line that begins later leaves its room empty');
    await page.setViewportSize({ width: 1280, height: 800 }); await type('quay'); await type('farolim'); await page.waitForSelector('.fi-line mark'); const long = await page.locator('.fi-line').allInnerTexts(); ok(!(await hidden()).length, 'at 1280: ' + await hidden());
    await page.setViewportSize({ width: 600, height: 480 }); await waitForCondition(async () => !(await hidden()).length, 'made narrower, a line hides it'); await page.setViewportSize({ width: 1280, height: 800 }); await waitForCondition(async () => String(await page.locator('.fi-line').allInnerTexts()) === String(long), 'made wide again, the lines are not what they were');
    await page.evaluate(() => { const list = document.querySelector('.fi-list'); list.style.width = '260px'; list.dispatchEvent(new Event('scroll')); }); await waitForCondition(async () => !(await hidden()).length, 'scrolled as it was made narrower, a line hides it'); await page.evaluate(() => { document.querySelector('.fi-list').style.width = ''; });
    const right = ['رأينا في الصباح الباكر المنارة', 'اقتربت السفينة من الميناء القديم ورأينا المنارة']; for (const [i, said] of right.entries()) await post('/api/notes/file', { path: `Coast/Port ${i}.md`, content: said + '\n' });
    await type('المنارة'); await page.waitForSelector('.fi-line[dir=rtl] mark'); const all = (await page.locator('.fi-line').allInnerTexts()).sort(); ok(String(all) === String([...right].sort()), 'a line that runs from the right and has room is cut: ' + all);
    await page.setViewportSize(was); await page.keyboard.press('Escape'); await page.waitForSelector('#finder', { state: 'hidden' });
  });
  await check('what you read beside the list stands still while the archive is read again, and says what is new when it changed itself', async () => {
    const path = 'Coast/Capstan.md', long = (end) => ['The capstan stands on the mole.', ...Array.from({ length: 24 }, (_, i) => `Turn ${i + 1} of the rope is laid by hand, and none crosses another. ${'Heave, and walk it round again. '.repeat(8)}`), end].join('\n\n') + '\n', top = () => page.evaluate(() => document.querySelector('.fi-see').scrollTop);
    await post('/api/notes/file', { path, content: long('Let go.') }); await post('/api/notes/file', { path: 'Coast/Windlass.md', content: 'A capstan lying down.\n' });
    const watch = (what, to) => page.evaluate(async ([what, to]) => { // how much of it stood there and where you were in it, each time it was drawn
      const see = document.querySelector('.fi-see'), list = document.querySelector('.fi-list'), all = [], look = () => all.push([see.querySelectorAll(what).length, Math.round(see.scrollTop)]), o = new MutationObserver(look), wait = (ms) => new Promise((r) => setTimeout(r, ms));
      see.scrollTop = to; look(); o.observe(see, { childList: true, subtree: true }); await (await import('/ui/js/archive.js')).refresh();
      for (let i = 0; i < 200 && (!i || list.getAttribute('aria-busy') !== 'false'); i++) await wait(20); await wait(300); look(); o.disconnect(); return all;
    }, [what, to]), still = (all) => ok(all[0][0] > 0 && all[0][1] > 0 && all.length > 2 && all.every((x) => String(x) === String(all[0])), 'it went away or moved: ' + JSON.stringify(all));
    await type('capstan'); await page.waitForSelector('.fi-note p >> nth=25'); still(await watch('.fi-note p', 700));
    await page.locator('.fi-go .primary').focus(); await watch('.fi-note p', 700); ok(await page.evaluate(() => document.activeElement === document.querySelector('.fi-go .primary')), 'the keyboard left Open'); await page.locator('#finder input').focus();
    const put = async (content) => ok((await fetch(srv.baseUrl + '/api/notes/file', { method: 'PUT', headers: { 'Content-Type': 'application/json', ...srv.headers }, body: JSON.stringify({ path, content }) })).ok, 'the note is not saved');
    await put(long('Belay.')); await page.evaluate(async () => (await import('/ui/js/bus.js')).emit('notes:changed')); await waitForCondition(async () => /Belay/.test(await seen()), 'it still says what it said before'); ok(await top() === 700, 'it moved when its end changed: ' + await top());
    await put('---\ntitle: Capstan and pawl\n---\n\n' + long('Belay.')); await page.evaluate(async () => (await import('/ui/js/bus.js')).emit('notes:changed')); await waitForCondition(async () => await page.locator('.fi-title').innerText() === 'Capstan and pawl', 'its new name is not shown'); ok(await top() === 700, 'it moved when its name changed: ' + await top());
    await page.keyboard.press('ArrowDown'); await waitForCondition(async () => /lying down/.test(await seen()), 'the next is not shown'); await page.keyboard.press('ArrowUp'); await waitForCondition(async () => /Belay/.test(await seen()), 'the first is not shown'); ok(await top() === 0, 'come back to, it does not begin at its beginning: ' + await top());
    await page.setViewportSize({ width: 1280, height: 500 }); await type('anchorage'); await waitForCondition(async () => await page.locator('.fi-see .fi-text').count() === 8, 'the passage is not shown in its place'); still(await watch('.fi-text', 60));
    await page.setViewportSize({ width: 1280, height: 800 }); await page.keyboard.press('Escape'); await page.waitForSelector('#finder', { state: 'hidden' });
  });
  await check('a phrase is marked from its first letter to its last, whatever stands between', () => {
    const said = (text, typed) => marked(text, termsOf(typed)).filter((p) => p[1]).map((p) => p[0]).join('|');
    const from = (text, ahead) => marked(text, termsOf('farolim'), 150, ahead).map((p) => p[0]).join(''); ok(from('船は静かに入ってくる farolim', 5) === 'ってくる farolim', from('船は静かに入ってくる farolim', 5)); ok(from('We stood at the farolim', 9) === 'at the farolim', from('We stood at the farolim', 9)); ok(from('ในยามค่ำคืนอันเงียบสงบและเราเห็น farolim', 12) === 'บและเราเห็น farolim', from('ในยามค่ำคืนอันเงียบสงบและเราเห็น farolim', 12));
    ok(said('See a, — b here.', '"a b"') === 'a, — b', said('See a, — b here.', '"a b"')); ok(said('See a b here.', '"a, — b"') === 'a b', said('See a b here.', '"a, — b"'));
  });
  await check('a line is cut where the words stand together, and "the" is marked only beside the others', () => {
    const cut = (text, typed, most = 150, ahead = 0) => marked(text, termsOf(typed), most, ahead), said = (parts) => parts.filter((p) => p[1]).map((p) => p[0]).join('|'), far = 'They would not give me any room in the court house, nor in the mill, nor in the barn, nor in the shed. ';
    const wood = far.repeat(3) + 'A wood is not the thing. So I went to the woods, where the owls are.', some = cut(wood, 'the woods'); ok(said(some) === 'the woods', said(some)); ok(some.map((p) => p[0]).join('').includes('So I went to the woods'), some.map((p) => p[0]).join(''));
    ok(said(cut(wood, 'the woo')) === 'the woods', 'while it is typed: ' + said(cut(wood, 'the woo'))); ok(said(cut(wood, 'the owls barn', Infinity)) === 'barn|barn|barn|owls', said(cut(wood, 'the owls barn', Infinity)));
    ok(said(cut(wood, 'the ', Infinity)).split('|').length === 15, 'nothing else was typed: ' + said(cut(wood, 'the ', Infinity))); ok(said(cut('It was cold. She said it was. Was it?', 'it was', Infinity)) === 'It was|it was', said(cut('It was cold. She said it was. Was it?', 'it was', Infinity)));
    // The last word may still be growing, but where it stands whole comes first.
    const sea = far + 'It was the end of the season. ' + far + 'She heard the sound of the sea at night.', heard = cut(sea, 'of the sea'); ok(said(heard) === 'of the sea', said(heard)); ok(said(cut(sea, 'of the seas')) === 'of the season', said(cut(sea, 'of the seas'))); ok(said(cut(sea, 'sea')) === 'sea', said(cut(sea, 'sea')));
    // A word that stands in the text is not marked in longer ones; one that does not is, for you may still be typing it.
    const lit = 'A little while, and a little more. The keeper lit it.'; ok(said(cut(lit, 'lit', Infinity)) === 'lit' && said(cut(lit, 'who lit', Infinity)) === 'lit', said(cut(lit, 'who lit', Infinity))); ok(said(cut(lit, 'litt', Infinity)) === 'little|little' && said(cut('A little while.', 'lit')) === 'little', said(cut('A little while.', 'lit')));
    ok(said(cut('A keel. The brown lugger keelson was laid.', 'brown lugger keel', Infinity)) === 'keel|brown lugger keelson', 'so much of a phrase stands though its last word grows: ' + said(cut('A keel. The brown lugger keelson was laid.', 'brown lugger keel', Infinity)));
    // Not in a row anywhere: where those that tell are closest, and that is the first that is marked in the line.
    const lamp = 'The lamp was lit. ' + far + 'The keeper slept. ' + far + 'The keeper took his lamp and went.', near = cut(lamp, 'keeper lamp'); ok(said(near) === 'keeper|lamp' && near.map((p) => p[0]).join('').endsWith('The keeper took his lamp and went.'), near.map((p) => p[0]).join(''));
    // A phrase that is still growing is what is meant, though its last word is whole elsewhere.
    const keel = cut('A keel. ' + far + 'The brown lugger keelson was laid.', 'brown lugger keel'); ok(said(keel) === 'brown lugger keelson', said(keel)); ok(said(cut('A keel. The brown lugger keelson was laid.', 'brown lugger keel', Infinity)) === 'keel|brown lugger keelson', 'in the whole text');
    const short = 'The woods, or a wood, or whatever they call it here: I went to the old woods.', then = cut(short, 'old woods'); ok(said(then) === 'old woods', said(then)); ok(said(cut(short, 'old woods', Infinity)) === 'woods|old woods', 'in the whole text all are marked');
    ok(said(cut(wood, 'the woods', 150, 4)) === 'the woods', 'closer to it'); ok(said(cut('Mice came. Of mice and men he wrote, and of the sea.', 'of mice and men', Infinity)) === 'Mice|Of mice and men', said(cut('Mice came. Of mice and men he wrote, and of the sea.', 'of mice and men', Infinity)));
  });
  await check('a Hindi word is not marked for another that differs only in its vowels, and is marked to its end; Thai, Khmer and what follows an emoji are found', () => {
    for (const [text, typed, want] of [['साथ café', 'सीथ', ''], ['साथ café', 'साथ', 'साथ'], ['हिन्दी भाषा', 'हिन्', 'हिन्दी'], ['हिन्दी भाषा', '"हिन्दी भाषा"', 'हिन्दी भाषा'], ['की बात', 'क ', ''], ['❤️love', 'love', 'love'], ['❤︎love é', 'love', 'love'], ['1️⃣first', 'first', 'first'], ['a love', 'love❤️', 'love'], ['ผมอยู่ที่บ้าน', 'บ้าน', 'บ้าน'], ['ខ្ញុំនៅផ្ទះ', 'ផ្ទះ', 'ផ្ទះ']]) {
      const got = marked(text, termsOf(typed)).filter((p) => p[1]).map((p) => p[0]).join('|'); ok(got === want, `${typed}: ${got}`);
    }
  });
  await check('Korean, Japanese, Cyrillic with й, and accented Greek are folded in step with length and found in Search', async () => {
    for (const s of ['Café Émigré', 'İSTANBUL', 'край', 'КРАЙ', '한국어', 'がっこう', '図書館', 'λόγος', 'ΛΌΓΟΣ', 'ἀλήθεια']) {
      ok(fold(s).length === s.length, `length drifted for ${s}: ${fold(s)}`);
    }
    ok(fold('край') === 'край' && fold('КРАЙ') === 'край', `Cyrillic mangled: ${fold('край')}`);
    ok(fold('한국어') === '한국어', `Korean mangled: ${fold('한국어')}`);
    ok(fold('がっこう') === 'がっこう', `Japanese mangled: ${fold('がっこう')}`);
    ok(fold('ΛΌΓΟΣ') === 'λογοσ' && fold('ἀλήθεια') === 'αληθεια', `Greek mangled: ${fold('ΛΌΓΟΣ')}`);
    const said = (text, q) => marked(text, termsOf(q)).filter((p) => p[1]).map((p) => p[0]).join('|');
    ok(said('日本語の図書館とがっこうの本。', 'がっこう') === 'がっこう', said('日本語の図書館とがっこうの本。', 'がっこう'));
    ok(marked('あ'.repeat(120) + '図書館' + 'い'.repeat(120), termsOf('図書館'), 150).some(([t, is]) => is && t === '図書館'), 'long unspaced CJK snippet dropped match');
    ok(said('Мой край родной.', 'край') === 'край', said('Мой край родной.', 'край'));
    ok(said('한국어 도서관과 바다.', '한국어') === '한국어', said('한국어 도서관과 바다.', '한국어'));
    ok(said('Ο λόγος και ἀλήθεια.', 'ΛΌΓΟΣ') === 'λόγος', said('Ο λόγος και ἀλήθεια.', 'ΛΌΓΟΣ'));
    for (const [text, typed, want] of [['Ο λόγος και ἀλήθεια.', 'αληθεια', 'ἀλήθεια'], ['Ο λόγος και ἀλήθεια.', '"λογος και"', 'λόγος και'], ['ἐν ἀρχῇ ἦν ὁ λόγος'.normalize('NFD'), 'αρχη', 'ἀρχῇ'.normalize('NFD')], ['هٰذَا كِتَابٌ قَدِيمٌ', 'كتاب', 'كِتَابٌ'], ['هٰذَا كِتَابٌ قَدِيمٌ', '"كتاب قديم"', 'كِتَابٌ قَدِيمٌ'],
      ['كتاب قديم', 'كِتَاب', 'كتاب'], ['شَلوم שָׁלוֹם עֲלֵיכֶם', 'שלום', 'שָׁלוֹם'], ['شَלום שָׁלוֹם', '"שלו"', ''], ['Ёлка и йод', 'елка', 'Ёлка'], ['Ёлка и йод', 'иод', '']])
      ok(said(text, typed) === want, `${typed} in ${text}: ${said(text, typed)}`);
    // Letters in pieces, as another computer can hand them over: in what is typed, and in the text.
    for (const word of ['край', '한국어', 'がっこう', 'Việt'])
      for (const [text, typed] of [[word, word.normalize('NFD')], [word.normalize('NFD'), word]]) ok(said(`${text}.`, typed).normalize('NFC') === word, `${word} in pieces: ${said(`${text}.`, typed)}`);
    for (const [q, expectMark] of [['край', 'край'], ['한국어', '한국어'], ['がっこう', 'がっこう'], ['λόγος', 'λόγος'], ['ΛΌΓΟΣ', 'λόγος'], ['λογος', 'λόγος']]) {
      const hits = await type(q);
      ok(hits.some((r) => r.includes(expectMark)), `Search missed ${q}: ${hits.join(' / ')}`);
      const mark = await page.locator('.fi-hit mark').first().innerText();
      ok(mark === expectMark, `Wrong highlight for ${q}: ${mark}`);
    }
    await page.keyboard.press('Escape');
  });
  await check('a word whose letters are kept in pieces, as a Mac can hand them over, is found in your days, notes and files, however it is typed', async () => {
    const pieces = (s) => s.normalize('NFD');
    await post('/api/memory', { title: 'Birds over the port', body: pieces('Первая чайка над портом.') });
    await post('/api/annotations', { textId: book.texts[0], block: `${book.texts[0]}:1`, start: 22, end: 26, quote: 'mark', kind: 'note', note: pieces('Здесь сидела чайка.') });
    await post('/api/notes/file', { path: 'Coast/Two towers.md', content: pieces('Старая чайка вернулась.\n') });
    await page.goto(`${srv.baseUrl}/ui/index.html?theme=mordant&light=day&nohint#library`, { waitUntil: 'load' }); await page.reload({ waitUntil: 'load' }); await page.waitForSelector('.page.library');
    for (const typed of ['чайка', pieces('чайка')]) {
      const how = typed === 'чайка' ? 'whole' : 'in pieces', all = async () => (await type(typed)).map((r) => r.normalize('NFC'));
      await waitForCondition(async () => { const got = await all(); return ['Первая чайка', 'сидела чайка', 'Старая чайка'].every((w) => got.some((r) => r.includes(w))); }, `typed ${how}, not all three are found`);
      const marks = await page.locator('.fi-hit:has(mark)').evaluateAll((all) => all.map((r) => [...r.querySelectorAll('mark')].map((m) => m.textContent.normalize('NFC')).join(' ')));
      ok(marks.length === 3 && marks.every((m) => m === 'чайка'), `typed ${how}, marked are: ${marks.join(' / ')}`);
      ok(!(await rows()).some((r) => r.includes('…')), `typed ${how}, a line says that something was left out before it: ` + (await rows()).join(' / '));
      for (let i = 0; i < 3; i++) { if (i) await page.keyboard.press('ArrowDown'); await page.waitForFunction(() => [...document.querySelectorAll('.fi-see mark')].some((m) => m.textContent.normalize('NFC') === 'чайка')); }
    }
    // The note whose name is in pieces is the one you type, and none is made beside it.
    await post('/api/notes/file', { path: `Coast/${pieces('Чайки')}.md`, content: 'Three of them.\n' }); await type('чайки'); await waitForCondition(async () => (await rows()).some((r) => r.normalize('NFC').includes('Чайки')), 'the note is not found by its name');
    ok(await page.locator('#finder').getByRole('button', { name: 'New note' }).isHidden(), 'a second one of its name is offered'); await page.keyboard.press('Escape');
    // So with an accent, in the name and in the heading that says it again.
    await post('/api/notes/file', { path: `Coast/${pieces('Café Noël')}.md`, content: `---\ntitle: Café Noël\n---\n\n# ${pieces('Café Noël')}\n\nOpen until nine.\n` }); await page.keyboard.press('Control+k');
    await type('Café Noël'); await waitForCondition(async () => (await rows()).some((r) => r.normalize('NFC').includes('Café Noël')) && /Open until nine/.test(await page.locator('.fi-see').innerText()), 'the note with an accent is not shown');
    ok(await page.locator('#finder').getByRole('button', { name: 'New note' }).isHidden(), 'a second one with its accent is offered'); ok((await page.locator('.fi-see').innerText()).normalize('NFC').split('Café Noël').length === 2, 'its name is said twice'); await page.keyboard.press('Escape');
    // Find in Notes, with the same words kept whole beside those in pieces.
    await post('/api/memory', { title: 'A shelf', body: 'كِتَاب قديم على الرف.' });
    await post('/api/memory', { title: 'The pier', body: 'A well-known pier (and lanterns) — [seen] 2024-05.' }); await post('/api/notes/file', { path: 'Coast/The pier.md', content: 'The well-known pier (and lanterns) — [seen] 2024-05.\n' });
    await post('/api/memory', { title: 'Another bird', body: 'Вторая чайка над портом.' }); await post('/api/notes/file', { path: 'Coast/Three towers.md', content: 'Новая чайка вернулась.\n' });
    await page.goto(`${srv.baseUrl}/ui/index.html?theme=mordant&light=day&nohint#human-memory/daybook`, { waitUntil: 'load' }); await page.reload({ waitUntil: 'load' }); await page.waitForSelector('.nc-find');
    await page.fill('.nc-find', 'كتاب'); await waitForCondition(async () => await page.locator('.nc-hit').count() === 1 && await page.locator('.nc-hit mark').textContent() === 'كِتَاب', 'a word is not found through its vowel signs');
    // Whatever else is typed is looked for as it is, also where something of yours has such signs.
    for (const c of '-–—.,:;!?\'"()[]{}<>|/\\^$*+=&%#@~`_') ok(holds(fold(`كِتَاب a${c}b`), termsOf(`a${c}b`)), `“a${c}b” is not found beside vowel signs`);
    for (const [typed, found] of [['well-known', 'well-known'], ['2024-05', '2024-05'], ['(and lan', 'and lanterns'], [') — [seen]', 'seen']]) { await page.fill('.nc-find', ''); await page.fill('.nc-find', typed); await waitForCondition(async () => await page.locator('.nc-hit').count() === 2 && [...new Set(await page.locator('.nc-hit mark').allTextContents())].join(' ') === found, `“${typed}” is not found in the note and the entry`); }
    for (const typed of ['чайка', pieces('чайка')]) {
      await page.fill('.nc-find', ''); await page.waitForSelector('.nc-hit', { state: 'detached' }); await page.fill('.nc-find', typed); let got = [];
      const want = ['Вторая', 'Новая', 'Первая', 'Старая'], found = () => page.locator('.nc-hit').evaluateAll((all) => all.map((r) => [r.innerText.normalize('NFC'), [...r.querySelectorAll('mark')].map((m) => m.textContent.normalize('NFC')).join(' ')]));
      await waitForCondition(async () => { got = await found(); return got.length === 4; }, '').catch(() => {}); ok(want.every((w) => got.some(([said, marks]) => said.includes(w + ' чайка') && marks === 'чайка')), `Find, typed ${typed === 'чайка' ? 'whole' : 'in pieces'}: ${JSON.stringify(got)}`);
    }
  });
  await check('before you type it offers where you have been', async () => { const r = await type(''); ok(r.some((x) => /^(The Northern Soundings|Café Émigré|Lamps|World Scripts)/.test(x)), 'the book you were in is not there: ' + r.slice(0, 5).join(' / ')); await page.keyboard.press('Escape'); });
  await check('the words of books stay with the server: the passage is shown in its place, and Enter waits for it', async () => {
    const lean = await browser.newPage({ viewport: { width: 1280, height: 800 } }); await authenticateContext(lean.context(), srv); lean.on('pageerror', (e) => pageErrors.push('lean: ' + e.message));
    await lean.goto(`${srv.baseUrl}/ui/index.html?theme=mordant&light=day&nohint#library`, { waitUntil: 'load' }); await lean.waitForSelector('.page.library'); await lean.keyboard.press('Control+k');
    await lean.waitForSelector('.fi-see .fi-text:not(:empty)');
    ok(await lean.evaluate(() => ALEXANDRIA.texts.filter(t => t.blocks.length).length <= 1), 'chapters beyond the chosen page were loaded');
    await lean.locator('#finder input').fill('anchorage'); await lean.waitForSelector('.fi-hit mark'); ok(/^The word anchorage is here(?: once\.|…)/.test(await lean.locator('.fi-hit').first().innerText()), await lean.locator('.fi-hit').first().innerText());
    await waitForCondition(async () => { const t = await lean.locator('.fi-see').innerText(); return /The word anchorage is here once\./.test(t) && /Paragraph 3 speaks/.test(t); }, 'its place is not shown');
    await lean.locator('#finder input').fill('zzzz'); await lean.waitForSelector('.fi-none');
    await lean.locator('#finder input').evaluate((i) => { i.value = 'lantern quay'; i.dispatchEvent(new Event('input', { bubbles: true })); i.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true, cancelable: true })); });
    await waitForCondition(() => lean.evaluate(() => /^#reader\/.*\?at=/.test(location.hash)), 'Enter was lost');
    // Something is imported, or written elsewhere, while Enter waits for the passages.
    const first = await lean.evaluate(() => location.hash); await lean.route('**/api/search?*', async (r) => { await new Promise((go) => setTimeout(go, 500)); await r.continue().catch(() => {}); });
    await lean.keyboard.press('Control+k'); await lean.waitForSelector('#finder input'); const sent = lean.waitForRequest('**/api/search?*');
    await lean.locator('#finder input').evaluate((i) => { i.value = 'salt cannot blur'; i.dispatchEvent(new Event('input', { bubbles: true })); i.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true, cancelable: true })); });
    await sent; await lean.evaluate(async () => { (await import('/ui/js/bus.js')).emit('archive:changed'); });
    await waitForCondition(() => lean.evaluate((was) => location.hash !== was && /^#reader\/.*\?at=/.test(location.hash), first), 'Enter was lost when the archive changed'); await lean.close();
  });
  await check('the books do not wait for the notes, and Enter waits for both', async () => {
    let go; const held = new Promise((r) => { go = r; }); await page.route('**/api/notes/list*q=lantern*', async (r) => { await held; await r.continue(); });
    try {
      if (!await page.locator('#finder').isVisible()) await page.keyboard.press('Control+k'); await page.locator('#finder input').fill('lantern on');
      await page.waitForSelector('.fi-list[aria-busy=true] .fi-hit .fi-line'); ok((await rows()).some((r) => /lantern on the quay/.test(r)), 'the passages are there while the notes are not: ' + (await rows()).join(' | '));
      await page.waitForTimeout(160); // past the preview settle window: no row is lit while Enter would wait
      const litWhileWaiting = await page.evaluate(() => ({
        selected: document.querySelectorAll('#finder .fi-hit[aria-selected=true]').length,
        hand: document.querySelectorAll('#finder .fi-hand').length,
        active: document.querySelector('#finder input')?.getAttribute('aria-activedescendant') || '',
      }));
      ok(litWhileWaiting.selected === 0 && litWhileWaiting.hand === 0 && !litWhileWaiting.active, 'no row should be lit while Enter waits for notes: ' + JSON.stringify(litWhileWaiting));
      await page.keyboard.press('Enter'); await page.waitForTimeout(150); ok(await page.locator('#finder').isVisible(), 'nothing is opened before all has come');
      go(); await page.waitForFunction(() => document.getElementById('finder').hidden); ok(/^#reader\//.test(await page.evaluate(() => location.hash)), 'then the first is opened');
    } finally { go(); await page.unroute('**/api/notes/list*q=lantern*'); }
  });
  await check('while notes load, ArrowDown lights the first passage and Enter opens that exact lit row, and a lit book opens directly', async () => {
    // (a) Passage list while notes load: ArrowDown lights row 0, and Enter opens that exact row immediately.
    let go1; const held1 = new Promise((r) => { go1 = r; });
    await page.route('**/api/notes/list*q=lantern*', async (r) => { await held1; await r.continue().catch(() => {}); });
    try {
      await page.goto(`${srv.baseUrl}/ui/index.html?nohint#library`, { waitUntil: 'domcontentloaded' });
      await page.waitForSelector('.page.library');
      await page.keyboard.press('Control+k');
      await page.locator('#finder input').fill('lantern on');
      await page.waitForSelector('.fi-list[aria-busy=true] .fi-hit .fi-line');
      ok(await page.locator('#finder .fi-hit[aria-selected=true]').count() === 0, 'no passage lit before moving while notes load');
      await page.keyboard.press('ArrowDown');
      const litPassage = await page.locator('#finder .fi-hit[aria-selected=true]').getAttribute('data-id');
      ok(litPassage && litPassage.startsWith('words '), 'ArrowDown lights first passage: ' + litPassage);
      await page.keyboard.press('Enter');
      await page.waitForSelector('#finder', { state: 'hidden', timeout: 3000 });
      ok(/^#reader\//.test(await page.evaluate(() => location.hash)), 'Enter opened the lit passage while notes were still loading');
    } finally { go1(); await page.unroute('**/api/notes/list*q=lantern*'); }

    // (b) A lit book title while notes load opens that exact book on Enter (never a later-arriving note).
    let go2; const held2 = new Promise((r) => { go2 = r; });
    await page.route('**/api/notes/list*q=Lamps*', async (r) => {
      await held2;
      await r.fulfill({
        status: 200,
        contentType: 'application/json',
        body: JSON.stringify({ notes: [{ path: 'Lamps.md', title: 'Lamps', folder: '', excerpt: 'Lamps note', match: {} }], total: 1, folders: [] }),
      }).catch(() => {});
    });
    try {
      await page.goto(`${srv.baseUrl}/ui/index.html?nohint#library`, { waitUntil: 'domcontentloaded' });
      await page.waitForSelector('.page.library');
      await page.keyboard.press('Control+k');
      await page.locator('#finder input').fill('Lamps');
      await page.waitForSelector('#finder .fi-hit[aria-selected=true]');
      const litBook = await page.locator('#finder .fi-hit[aria-selected=true]').getAttribute('data-id');
      ok(litBook && litBook.startsWith('books '), 'expected book row lit: ' + litBook);
      await page.keyboard.press('Enter');
      await page.waitForSelector('#finder', { state: 'hidden', timeout: 3000 });
      const openedHash = await page.evaluate(() => location.hash);
      go2();
      await page.waitForTimeout(150);
      ok(/^#reader\/|^#library\//.test(openedHash) && !openedHash.includes('Lamps.md'), 'Enter opened the lit book rather than the late note: ' + openedHash);
    } finally { go2(); await page.unroute('**/api/notes/list*q=Lamps*'); }
  });
  await check('first passage search asks for 60 hits and rapid typing settles cleanly on the final query', async () => {
    const limits = [];
    const onReq = (req) => {
      if (req.url().includes('/api/search?kind=passage')) {
        const u = new URL(req.url());
        limits.push({ q: u.searchParams.get('q'), limit: Number(u.searchParams.get('limit')), offset: Number(u.searchParams.get('offset')) });
      }
    };
    page.on('request', onReq);
    try {
      await page.keyboard.press('Control+k');
      const input = page.locator('#finder input');
      await input.fill('grey');
      await page.waitForTimeout(5);
      await input.fill('channel');
      await page.waitForTimeout(5);
      await input.fill('skerries');
      await page.waitForSelector('.fi-list[aria-busy=false]');
      ok(/outer skerries/.test(await page.locator('.fi-hit').first().innerText()), 'final query did not win');
      const initial = limits.filter((r) => r.offset === 0);
      ok(initial.length > 0 && initial.every((r) => r.limit === 60), `expected initial limit=60, got ${JSON.stringify(initial)}`);

      // A query with >60 hits must not eagerly fetch offset=60 before scrolling, and scrolling to the bottom must load more.
      limits.length = 0;
      await input.fill('above the quay');
      await page.waitForSelector('.fi-list[aria-busy=false]');
      await page.waitForTimeout(80);
      ok(limits.length === 1 && limits[0].offset === 0 && limits[0].limit === 60, `expected single initial fetch, got ${JSON.stringify(limits)}`);
      await page.locator('[data-kind=words]').click();
      await page.locator('#finder .fi-list').evaluate((el) => { el.scrollTop = el.scrollHeight; el.dispatchEvent(new Event('scroll')); });
      await waitForCondition(async () => (await page.locator('#finder .fi-hit').count()) > 60, 'scrolling did not load passages past 60');

      // Pressing Enter before results arrive, then closing and reopening Search, must not auto-open a passage.
      await input.evaluate((el) => {
        el.value = 'conscientious';
        el.dispatchEvent(new Event('input', { bubbles: true }));
        el.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true, cancelable: true }));
        el.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true, cancelable: true }));
      });
      await page.waitForSelector('#finder', { state: 'hidden' });
      await page.keyboard.press('Control+k');
      await page.waitForSelector('.fi-list[aria-busy=false]');
      ok(await page.locator('#finder').isVisible(), 'reopened search auto-opened a passage');
      ok(/hydrographer/.test(await page.locator('.fi-hit').first().innerText()), 'reopened search stayed blank');

      // An archive refresh arriving while a search request is in flight must still fill in results cleanly.
      let delayedOnce = false;
      const delayRoute = async (route) => {
        if (!delayedOnce && route.request().url().includes('lantern')) {
          delayedOnce = true;
          await new Promise((r) => setTimeout(r, 250));
        }
        await route.continue().catch(() => {}); // the answer asked for after the refresh may be here first, and then this one is not wanted any more
      };
      await page.route('**/api/search?*', delayRoute);
      try {
        await page.locator('#finder input').fill('lantern above');
        await page.waitForTimeout(40);
        await page.evaluate(() => window.AX.live.refreshCorpus());
        await page.waitForSelector('.fi-list[aria-busy=false]', { timeout: 6000 });
        await page.locator('[data-kind=words][aria-pressed=false]').click();
        const count = await page.locator('#finder .fi-hit').count();
        ok(count >= 60, `mid-flight refresh left search incomplete (hits: ${count})`);
      } finally {
        await page.unroute('**/api/search?*', delayRoute);
      }
    } finally {
      page.off('request', onReq);
      await page.keyboard.press('Escape');
    }
  });
  await check('words written in Studio are searchable immediately without leaking quote or note comments', async () => {
    const msId = await page.evaluate(() => ALEXANDRIA.manuscripts.find((m) => m.title === 'Field Notes on Ice')?.id);
    ok(msId, 'Field Notes on Ice missing');
    await page.evaluate((id) => { location.hash = '#studio/' + id; }, msId);
    await page.waitForSelector('.cm-content');
    await page.click('.cm-content');
    await page.keyboard.type('The glacier<!-- inline note --> creaked under starlight. <!-- ax-quote id="q-ice" work="w-soundings" --> <!-- check tide table --> The harbour<!-- first --> <!-- second -->was dark.');
    // Open Search immediately without leaving Studio (and without waiting for a reload).
    const hitRows = await type('glacier creaked');
    ok(hitRows.some((r) => /The glacier creaked under starlight\./.test(r)), `new Studio words missing or glued: ${hitRows.join(' / ')}`);
    const preview = await seen();
    ok(/The glacier creaked under starlight\./.test(preview), `preview missing new words or glued: ${preview}`);
    ok(!hitRows.join(' ').includes('glaciercreaked') && !preview.includes('glaciercreaked'), `words glued across note: ${hitRows[0]} | ${preview}`);
    ok(!hitRows.join(' ').includes('<!--') && !hitRows.join(' ').includes('ax-quote') && !preview.includes('<!--') && !preview.includes('ax-quote'), `raw comment leaked: ${hitRows[0]} | ${preview}`);
    // Internal quote markers and HTML comments must not match as prose.
    const qHits = await type('ax-quote');
    ok(!qHits.some((r) => /Field Notes on Ice/.test(r)), `ax-quote matched manuscript: ${qHits.join(' / ')}`);
    const cHits = await type('tide table');
    ok(!cHits.some((r) => /Field Notes on Ice/.test(r)), `comment matched manuscript: ${cHits.join(' / ')}`);
    // Searching a phrase immediately after an inline note finds it cleanly.
    const afterNote = await type('creaked under');
    ok(afterNote.some((r) => /The glacier creaked under starlight\./.test(r)), `phrase after inline note missing: ${afterNote.join(' / ')}`);
    // Two comments with only a space between them leave that space.
    const between = await type('harbour was dark'); ok(between.some((r) => /The harbour was dark\./.test(r)), `two notes glued their words: ${between.join(' / ')}`);
    // Pressing Enter on the already-open chapter restores focus to the editor.
    await type('starlight');
    await page.locator('#finder input').focus();
    await page.keyboard.press('Enter');
    await page.waitForSelector('#finder', { state: 'hidden' });
    ok(await page.evaluate(() => !!document.activeElement?.closest('.cm-editor')), 'focus did not return to Studio editor');
    // Split a second chapter, write in it, and find it immediately in Search.
    await page.keyboard.press('End');
    await page.keyboard.press('Control+Enter');
    await page.keyboard.type('Icebound anchorage beyond the cape.');
    const ch2Rows = await type('icebound');
    ok(ch2Rows.some((r) => /Icebound anchorage/.test(r)), `second chapter words missing: ${ch2Rows.join(' / ')}`);
    await page.keyboard.press('Escape');
    await page.waitForSelector('#finder', { state: 'hidden' });
    // Leave Studio and search immediately before reload.
    await page.evaluate(() => { location.hash = '#library'; });
    await page.waitForSelector('.page.library');
    const afterLeave = await type('icebound');
    ok(afterLeave.some((r) => /Icebound anchorage/.test(r)), `words missing after leaving Studio: ${afterLeave.join(' / ')}`);
    // Chosen by its name, a piece shows its first words, as a book does.
    await type('field notes on ice'); const piece = await seen(); ok(/Field Notes on Ice/.test(piece) && /The glacier creaked under starlight\./.test(piece), `a piece of yours shows only its name: ${piece}`);
    await page.keyboard.press('Escape');
  });
  await check('Studio italics show without raw asterisks and long snippet lines end on a whole word', async () => {
    const { manuscript } = await post('/api/manuscripts', { title: 'Harbour Notes', kind: 'essay' });
    const full = 'By evening the *spindrift* settled across the **headland** while the steady lantern burned along the quiet northern breakwater past the anchorage buoys and timber pilings.';
    const put = await fetch(`${srv.baseUrl}/api/manuscripts/${encodeURIComponent(manuscript.id)}/chapters/1`, {
      method: 'PUT',
      headers: { ...srv.headers, 'Content-Type': 'application/json' },
      body: JSON.stringify({ title: 'Harbour Notes', text: full }),
    });
    ok(put.ok, `chapter PUT failed: ${put.status}`);
    await page.evaluate(async () => (await import('/ui/js/archive.js')).refresh());
    await page.setViewportSize({ width: 1280, height: 800 });
    await type('spindrift');
    await page.waitForSelector('.fi-hit .fi-line mark');
    const res = await page.evaluate(() => {
      const hit = [...document.querySelectorAll('.fi-hit')].find((r) => /Harbour Notes/.test(r.innerText));
      const line = hit?.querySelector('.fi-line');
      const see = document.querySelector('.fi-see')?.innerText || '';
      return line ? {
        text: line.textContent,
        see,
        scrollW: line.scrollWidth,
        clientW: line.clientWidth,
        isLong: line.classList.contains('long'),
      } : null;
    });
    ok(res, 'Harbour Notes hit not found');
    ok(!res.text.includes('*'), `raw asterisks leaked into Yours snippet: ${res.text}`);
    ok(!res.see.includes('*'), `raw asterisks leaked into preview: ${res.see}`);
    ok(res.scrollW <= res.clientW + 1, `snippet line still overflows instead of ending cleanly: ${JSON.stringify(res)}`);
    ok(res.text.endsWith('…'), `long snippet line should end with ellipsis: ${res.text}`);
    const lastWord = res.text.slice(0, -1).trim().split(/\s+/).at(-1);
    const plain = full.replace(/\*/g, '');
    ok(new RegExp(`\\b${lastWord.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}\\b`).test(plain), `snippet ended mid-word "${lastWord}" in "${res.text}"`);
    await page.keyboard.press('Escape');
  });
  await check('multi-term snippet trims cleanly, scene breaks do not show a lone asterisk, and overflowing preview fades at the bottom', async () => {
    const { manuscript } = await post('/api/manuscripts', { title: 'The Salt Clock', kind: 'novel' });
    const body = [
      'Inside the cabinet stood a smaller regulator wired to the main strike train, its brass pendulum stopped at low water and a thick salt crust on the lantern glass beside it along the outer parapet.',
      '***',
      ...Array.from({ length: 8 }, (_, i) => `Paragraph ${i + 1}: the winter tide rolled steadily past the breakwater pilings and the bell tower stairs echoed in the cold fog.`),
    ].join('\n\n');
    const put = await fetch(`${srv.baseUrl}/api/manuscripts/${encodeURIComponent(manuscript.id)}/chapters/1`, {
      method: 'PUT',
      headers: { ...srv.headers, 'Content-Type': 'application/json' },
      body: JSON.stringify({ title: 'The Bell Tower at Low Tide', text: body }),
    });
    ok(put.ok, `chapter PUT failed: ${put.status}`);
    await page.evaluate(async () => (await import('/ui/js/archive.js')).refresh());
    await page.setViewportSize({ width: 1280, height: 800 });
    await type('pendulum low water');
    await page.waitForSelector('.fi-hit .fi-line mark');
    const res = await page.evaluate(() => {
      const hit = [...document.querySelectorAll('.fi-hit')].find((r) => /The Bell Tower at Low Tide/.test(r.innerText));
      const line = hit?.querySelector('.fi-line');
      const under = hit?.querySelector('.fi-under');
      const see = document.querySelector('.fi-see');
      return {
        text: line?.textContent || '',
        scrollW: line?.scrollWidth || 0,
        clientW: line?.clientWidth || 0,
        underEllipsis: under ? getComputedStyle(under).textOverflow : '',
        seeParas: [...(see?.querySelectorAll('.fi-text') || [])].map((p) => p.textContent.trim()),
        canScroll: see?.classList.contains('can-scroll') || false,
        overflows: see ? see.scrollHeight > see.clientHeight + 4 : false,
      };
    });
    ok(res.scrollW <= res.clientW + 1, `multi-term snippet still overflows: ${JSON.stringify(res)}`);
    ok(res.text.endsWith('…'), `multi-term snippet missing ellipsis: ${res.text}`);
    ok(res.underEllipsis === 'ellipsis', `expected text-overflow: ellipsis on .fi-under, got ${res.underEllipsis}`);
    ok(!res.seeParas.includes('*'), `scene break rendered as lone asterisk: ${JSON.stringify(res.seeParas)}`);
    if (res.overflows) ok(res.canScroll, 'overflowing preview missing .can-scroll fade');
    await page.keyboard.press('Escape');
  });
  await check('a slow plan search does not hold back passage results', async () => {
    let releasePlan = null;
    const planHeld = new Promise((resolve) => { releasePlan = resolve; });
    let planSeen = false;
    await page.route('**/api/search?*kind=plan*', async (route) => {
      planSeen = true;
      await planHeld;
      await route.continue().catch(() => {});
    });
    try {
      await page.keyboard.press('Control+k');
      await page.waitForSelector('#finder input');
      await page.fill('#finder input', 'anchorage');
      // Wait for the server-backed book passage (not synchronous local Studio hits), then verify plan is still held.
      await page.locator('#finder .fi-hit', { hasText: 'The word anchorage is here once.' }).waitFor({ timeout: 5000 });
      await waitForCondition(() => planSeen, 'expected plan search request to be in flight', 2000);
      const busyBeforeRelease = await page.locator('#finder .fi-list').getAttribute('aria-busy');
      ok(busyBeforeRelease === 'true', `expected list to stay busy until plan settles, got ${busyBeforeRelease}`);
    } finally {
      releasePlan?.();
      await page.unroute('**/api/search?*kind=plan*');
    }
    await page.waitForSelector('#finder .fi-list[aria-busy="false"]', { timeout: 5000 });
    await page.keyboard.press('Escape');
    await page.waitForSelector('#finder', { state: 'hidden' });
  });
  await check('ready book passages appear at once while notes and note names are still reading in', async () => {
    const ctx2 = await browser.newContext({ viewport: { width: 1280, height: 800 }, reducedMotion: 'reduce' });
    await authenticateContext(ctx2, srv);
    const p2 = await ctx2.newPage();
    let releaseNotes = null;
    const notesHeld = new Promise((resolve) => { releaseNotes = resolve; });
    let notesSeen = false;
    await p2.route(/\/api\/notes\/(?:names|list\b)/, async (route) => {
      notesSeen = true;
      await notesHeld;
      await route.continue().catch(() => {});
    });
    try {
      await p2.goto(`${srv.baseUrl}/ui/index.html?fresh&nohint&theme=mordant#library`, { waitUntil: 'domcontentloaded' });
      await p2.waitForSelector('.page.library');
      await p2.keyboard.press('Control+k');
      await p2.waitForSelector('#finder input');
      await p2.fill('#finder input', 'anchorage');
      await p2.locator('#finder .fi-hit', { hasText: 'The word anchorage is here once.' }).waitFor({ timeout: 5000 });
      await waitForCondition(() => notesSeen, 'expected note requests to still be held in flight', 2000);
      ok((await p2.locator('#finder .fi-list').getAttribute('aria-busy')) === 'true', 'list should stay busy until notes arrive');
    } finally {
      releaseNotes?.();
      await p2.unroute(/\/api\/notes\/(?:names|list\b)/);
    }
    await p2.waitForSelector('#finder .fi-list[aria-busy="false"]', { timeout: 5000 });
    await ctx2.close();
  });
});
