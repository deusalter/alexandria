// The Studio in the running app: its contents, panels and notes, by keyboard.
import fs from 'node:fs';
import path from 'node:path';
import { equal, ok } from './helpers/studio.mjs';
import { studioSuite } from './helpers/studio-app.mjs';
import { voices } from './helpers/voices.mjs';
import { nav } from './ui-harness.mjs';

await studioSuite(({ t, check, open, here, words, settle, within, put }) => [
  () => check('Find reads as the page also in a chapter’s name, beside a note and in one, and a long paragraph does not hold it up', async () => {
    const text = ['A lamp with a note<!-- is the *lamp* lit? --> and a source.', 'The lamp<!-- after it --> went out.', 'A lamp[^1] on a table.', '[^1]: Of *tin*, this lamp.'].join('\n\n');
    const a = await t.archive({ title: 'Lamps', chapters: [{ n: 1, title: 'The *Salt* lamp', text }] }), p = await open(a, `/${t.MS}/01`); await here(p); await p.keyboard.press('Control+f'); await p.keyboard.type('lamp'); await p.waitForFunction(() => document.querySelectorAll('.pp-line').length === 6);
    equal([await p.textContent('.pp-head'), ...await p.$$eval('.pp-line', (l) => l.map((x) => x.textContent))], ['The Salt lamp', 'The Salt lamp', 'A lamp with a note and a source.', 'is the lamp lit?', 'The lamp went out.', 'A lamp on a table.', 'Of tin, this lamp.'], 'the name and the lines');
    await p.keyboard.press('Escape'); await p.keyboard.press('Alt+c'); await p.waitForSelector('.pp-row.chapter .pp-t'); equal(await p.$eval('.pp-row.chapter .pp-t', (x) => x.firstChild.data), 'The Salt lamp', 'and in the contents'); equal(a.files()['01'].trim(), text, 'and nothing in the file');
    // What it finds is replaced: a word with a hyphen is another one, whatever the Reader's search says of to-day.
    const found = await p.evaluate(async () => { const { search } = await import('/ui/studio/find.js'), { EditorState } = await import('/ui/vendor/codemirror/state.js'), { join, manuscript, orderOf } = await import('/ui/studio/text.js'); const st = EditorState.create({ doc: join(orderOf({ chapters: [{ n: 1, title: '' }] }), { '01': 'Read, re-adjust and re-admit. Resign, or re-sign the lease in-town.' }), extensions: [manuscript] }); return [search(st, 'read'), search(st, 'resign', { whole: true }), search(st, 'into')].map((l) => l.map((x) => x.was)); }); equal(found, [['Read'], ['Resign'], []], 'words with a hyphen');
    const took = await p.evaluate(async () => { const { inLines, search } = await import('/ui/studio/find.js'), { EditorState } = await import('/ui/vendor/codemirror/state.js'), { join, manuscript, orderOf } = await import('/ui/studio/text.js'); const st = EditorState.create({ doc: join(orderOf({ chapters: [{ n: 1, title: '' }] }), { '01': 'He set the *lamp* down by the **door** and said nothing. '.repeat(700).trim() }), extensions: [manuscript] }), at = inLines(), l = search(st, 'lamp').slice(0, 400), was = performance.now(); for (let i = 0; i < 5; i++) for (const x of l) at(st, x); return [l.length, performance.now() - was]; }); equal(took[0], 400, 'all of them'); ok(took[1] < 1000, 'five letters in "Replace with" took ' + took[1] + ' ms');
  }),
  () => check('a line left out of a replacement leaves the keyboard where it was', async () => {
    const a = await t.archive(), p = await open(a, `/${t.MS}/02`), at = () => p.evaluate(() => document.activeElement.getAttribute('aria-label')); await here(p); await p.keyboard.press('Control+h'); await p.keyboard.type('ir'); await p.waitForFunction(() => document.querySelectorAll('.pp-row.words').length === 2); await p.keyboard.press('Enter'); await p.keyboard.type('or');
    await p.click('.pp-row.words >> nth=0 >> .pp-leave'); equal([await at(), await p.locator('.pp-row.off').count()], ['Replace with', 1], 'one left out'); await p.focus('[aria-label="Find"].pp-find'); await p.click('.pp-row.words >> nth=1 >> .pp-leave'); equal([await at(), await p.locator('.pp-row.off').count()], ['Find', 2], 'and the other, from the other field');
    await p.evaluate(() => AX.state.page.view.focus()); await p.click('.pp-row.words >> nth=1 >> .pp-leave'); equal(await at(), 'Replace with', 'from the writing it comes into the panel'); await p.keyboard.press('Control+Enter'); await within(() => a.files()['02'] === 'First.\n\nSecond.\n\n***\n\nThord.\n', 'replaced');
  }),
  () => check('Ctrl Enter replaces where you replace, and begins a chapter only where you write', async () => {
    const a = await t.archive(), p = await open(a, `/${t.MS}/01`); await here(p); await p.keyboard.press('Control+h'); await p.keyboard.type('line'); await p.waitForFunction(() => document.querySelectorAll('.pp-row.words').length === 1); await p.keyboard.press('Enter'); await p.keyboard.type('row'); await p.keyboard.press('Control+Enter');
    await within(() => a.files()['03'] === 'Windows row.\r\n\r\nAnother.\r\n', 'replaced'); equal(a.meta().chapters.length, 3, 'no chapter was made');
    await put(p, 'Nobody'); await p.keyboard.press('Control+Alt+m'); await p.keyboard.type('Who?'); await p.keyboard.press('Control+Enter'); await settle(p); equal(a.meta().chapters.length, 3, 'nor from a note'); await put(p, 'Nobody'); await p.keyboard.press('Control+Enter'); await within(() => a.meta().chapters.length === 4, 'a chapter where you write');
  }),
  () => check('contents: a part you are in is chosen when they open, a chapter goes into it, two presses go and close, and Esc closes after an undo', async () => {
    const a = await t.archive(), p = await open(a, `/${t.MS}/01`); await here(p); const list = '.desk-panel:not([hidden])'; await p.keyboard.press('Alt+c'); await p.waitForSelector(list + ' .pp-row.here'); await p.click(list + ' button:has-text("New part")'); await p.keyboard.type('Winter'); await p.keyboard.press('Enter'); await settle(p);
    await p.keyboard.press('Alt+c'); await p.waitForSelector(list + ' .pp-row.part.here'); equal(await p.textContent(list + ' .pp-row[aria-selected=true] .pp-t'), 'Winter', 'chosen');
    await p.hover(list + ' .pp-row.part'); equal(await p.$eval(list + ' .pp-row.part', (x) => getComputedStyle(x).borderBottomWidth), '0px', 'a part has no line under it: only what can be written in a source has one'); await p.keyboard.press('Insert'); await p.keyboard.type('Snow'); await p.keyboard.press('Enter');
    await within(() => a.meta().chapters.at(-1).title === 'Snow' && a.meta().chapters.at(-1).part === a.meta().parts.at(-1).n, 'in the part');
    await p.keyboard.press('Alt+c'); await p.waitForSelector(list); await p.locator(list + ' .pp-row.chapter', { hasText: 'Toll' }).dblclick(); await p.waitForSelector(list, { state: 'detached' }).catch(() => {}); equal(await p.locator(list).count(), 0, 'two presses close it'); await p.keyboard.type('Here. '); await within(() => a.files()['02'].startsWith('Here. '), 'and lead there');
    await p.keyboard.press('Alt+c'); await p.waitForSelector(list + ' .pp-row.here'); await p.keyboard.press('Delete'); await within(() => a.meta().chapters.length === 3, 'taken away'); await p.click('.read-status >> text=Undo'); await within(() => a.meta().chapters.length === 4, 'back again'); await p.keyboard.press('Escape'); equal(await p.locator(list).count(), 0, 'Esc closes');
  }),
  () => check('a theme that lays a sheet under the text lays a whole one, when you come from the Library, with little on it, and with the hand open', async () => {
    const a = await t.archive({ title: 'Salt', kind: 'novel', chapters: [{ n: 1, title: 'The Quay', text: 'Nobody spoke.' }] }), p = await open(a, '/' + t.MS + '/01'), whole = (theme) => p.waitForFunction(() => { const s = document.querySelector('.desk-host .furniture > :is(.luc-well, .hb-leaf)')?.getBoundingClientRect(), f = document.querySelector('.desk-host .read-foot')?.getBoundingClientRect(); return s && f && s.top < 120 && s.bottom >= f.top - 2; }, null, { timeout: 6000 }).catch(() => { throw new Error('a strip, in ' + theme); });
    for (const theme of ['lucubration', 'habitus']) { await p.evaluate((x) => AX.userSetTheme(x), theme); await p.waitForFunction((x) => document.documentElement.dataset.theme === x, theme); for (const hand of [false, true]) { await p.evaluate(() => { location.hash = '#library'; }); await p.waitForFunction(() => AX.state.route.surface === 'library' && !document.querySelector('.desk-host .luc-well, .desk-host .hb-leaf')); if (hand) { await p.evaluate(() => document.activeElement?.blur?.()); await p.keyboard.press('h'); } await p.click('nav >> text=Studio'); await p.click('.sf-write'); await p.waitForFunction(() => AX.state.page?.view); await whole(theme); if (hand) { await p.evaluate(() => { location.hash = '#library'; }); await p.waitForFunction(() => AX.state.route.surface === 'library'); await p.evaluate(() => document.activeElement?.blur?.()); await p.keyboard.press('h'); } } }
  }),
  () => check('contents: the headings of the chapter you are in lead there, and a section is moved by them, with the keys or the mouse', async () => {
    const TEXT = 'Begin.\n\n## The *mole*\n\nBuilt twice.\n\n### Stone\n\nFrom the hill.\n\n## The bar\n\nIt moves.\n', a = await t.archive({ title: 'Harbours', chapters: [{ n: 1, title: 'One', text: TEXT }, { n: 2, title: 'Two', text: 'Nothing *at all*.\n\n***\n\n## The buoy\n\nGreen.\n\n### Its bell\n\nCracked.\n' }] }), p = await open(a, `/${t.MS}/01`); await here(p); await put(p, 'Begin.');
    const row = '.desk-panel:not([hidden]) .pp-row', names = () => p.$$eval(row + ' .pp-t', (l) => l.map((x) => x.firstChild.textContent)), chosen = () => p.textContent(row + '[aria-selected=true] .pp-t'), keys = async (...l) => { for (const k of l) await p.keyboard.press(k); await settle(p); }, file = (want, name) => within(() => a.files()['01'] === want, name), AFTER = 'Begin.\n\n## The bar\n\nIt moves.\n\n## The *mole*\n\nBuilt twice.\n\n### Stone\n\nFrom the hill.\n';
    await keys('Alt+c'); await p.waitForSelector(row); equal(await names(), ['One', 'The mole', 'Stone', 'The bar', 'Two'], 'under their chapter'); await keys('ArrowDown', 'Enter'); await p.keyboard.type('x'); await file(TEXT.replace('## The', 'x## The'), 'Enter goes there'); await keys('Control+z'); await file(TEXT, 'as it was');
    await keys('Alt+c'); await p.waitForSelector(row); await keys('Home', 'ArrowDown', 'Alt+ArrowDown'); equal(await chosen(), 'The mole', 'still chosen'); equal(await names(), ['One', 'The bar', 'The mole', 'Stone', 'Two'], 'with what is under it'); await file(AFTER, 'and the words'); await keys('Alt+ArrowDown'); equal(await names(), ['One', 'The bar', 'The mole', 'Stone', 'Two'], 'no further');
    const box = async (text) => { const b = await p.locator(row, { hasText: text }).boundingBox(); return [b.x + 60, b.y + b.height / 2]; }, from = await box('The mole'), to = await box('The bar'); await p.mouse.move(...from); await p.mouse.down(); await p.mouse.move(from[0], from[1] - 8); await p.mouse.move(to[0], to[1] - 4); await p.mouse.up(); await file(TEXT, 'carried back'); equal(await chosen(), 'The mole', 'and chosen there');
    await keys('Control+z'); await file(AFTER, 'one undo'); await keys('Escape'); await p.keyboard.type('!'); await file(AFTER.replace('## The *mole*', '!## The *mole*'), 'Esc leads back to where you were, which went along');
    await keys('Alt+c'); await p.waitForSelector(row); await p.locator(row, { hasText: 'Two' }).click(); await p.waitForSelector(row + '.scene'); equal(await names(), ['One', 'Two', 'Nothing at all.', 'The buoy', 'Its bell'], 'a scene is called by the heading it begins with');
  }),
  () => check('contents: where a scene begins with a heading, its sections change places with each other, and the scene stays where it is', async () => {
    const one = '## First\n\nA.\n\n### Sub\n\nB.', two = '## Second\n\nC.', three = '## C#\n\nD.', text = (...l) => l.join('\n\n') + '\n\n***\n\nLast words.\n', a = await t.archive({ title: 'Harbours', chapters: [{ n: 1, title: 'One', text: 'Begin.\n' }, { n: 2, title: 'Two', text: text(one, two, three) }] }), p = await open(a, `/${t.MS}/02`); await here(p); await put(p, 'Last words.');
    const row = '.desk-panel:not([hidden]) .pp-row', names = () => p.$$eval(row + ' .pp-t', (l) => l.map((x) => x.firstChild.textContent)), chosen = () => p.getAttribute(row + '[aria-selected=true]', 'aria-label'), keys = async (...l) => { for (const k of l) await p.keyboard.press(k); await settle(p); }, file = (want, name) => within(() => a.files()['02'] === want && a.files()['01'] === 'Begin.\n', name);
    await keys('Alt+c'); await p.waitForSelector(row); equal(await names(), ['One', 'Two', 'A.', 'First', 'Sub', 'Second', 'C#', 'Last words.'], 'each has its row');
    await keys(...Array(4).fill('ArrowDown')); equal(await chosen(), 'Heading: Second', 'gone to'); await keys('Alt+ArrowUp'); equal(await chosen(), 'Heading: Second', 'still chosen'); await file(text(two, one, three), 'before the first'); await keys('Alt+ArrowUp'); equal(await chosen(), 'Heading: Second', 'no further'); await file(text(two, one, three), 'and the scene stays');
    await keys('Alt+ArrowDown'); await file(text(one, two, three), 'and back'); await keys('ArrowUp', 'ArrowUp'); equal(await chosen(), 'Heading: First', 'the first'); await keys('Alt+ArrowDown'); await file(text(two, one, three), 'goes down too');
    const box = async (name) => { const b = await p.locator(`${row}[aria-label="Heading: ${name}"]`).boundingBox(); return [b.x + 60, b.y + b.height / 2]; }, from = await box('C#'), to = await box('Second'); await p.mouse.move(...from); await p.mouse.down(); await p.mouse.move(from[0], from[1] - 8); await p.mouse.move(to[0], to[1] - 4); await p.mouse.up(); await file(text(three, two, one), 'carried before all of them'); equal(await chosen(), 'Heading: C#', 'and chosen there');
  }),
  () => check('the Studio opens at the upper edge of the first page, with a part before it too, and at the name of any other chapter', async () => {
    const long = Array(40).fill('The tide came in over the flats and nobody went down to look.').join('\n\n'), chapters = [{ n: 1, title: 'One', text: long }, { n: 2, title: 'Two', text: long }];
    for (const ms of [{ title: 'Ebb', chapters }, { title: 'Ebb', parts: [{ n: 1, title: 'Out' }], chapters: chapters.map((c) => ({ ...c, part: 1 })) }]) {
      const a = await t.archive(ms), p = await open(a, '/' + t.MS); await here(p); await settle(p); equal(await p.evaluate(() => AX.state.page.view.scrollDOM.scrollTop), 0, 'the first page'); await p.close();
      const q = await open(a, `/${t.MS}/02`); await here(q); await settle(q); const at = await q.evaluate(() => { const v = AX.state.page.view; return [v.scrollDOM.scrollTop, v.coordsAtPos(v.state.doc.toString().indexOf('Two')).top - v.scrollDOM.getBoundingClientRect().top]; });
      ok(at[0] > 400 && at[1] > 0 && at[1] < 200, 'the second chapter: ' + at);
      if (ms.parts) { await q.keyboard.press('Alt+c'); await q.locator('.desk-panel .pp-row.part').first().click(); await q.waitForFunction(() => !AX.state.page.view.scrollDOM.scrollTop, null, { timeout: 5000 }).catch(async () => ok(false, 'the part chosen in Contents: ' + await q.evaluate(() => AX.state.page.view.scrollDOM.scrollTop))); }
      await q.close();
    }
  }),
  () => check('in a panel Tab goes round, forwards and backwards, and Esc leads back to your words', async () => {
    const a = await t.archive(), p = await open(a, `/${t.MS}/01`); await here(p);
    for (const [name, keys] of [['Contents', 'Alt+c'], ['Find', 'Control+f'], ['History', 'Alt+v'], ['Sources', 'Alt+s']]) {
      const panel = `.desk-panel[aria-label="${name}"]`; await p.keyboard.press(keys); await p.waitForFunction((s) => document.querySelector(s + ':not([hidden])')?.contains(document.activeElement), panel); await settle(p);
      const at = () => p.evaluate((s) => { const x = document.activeElement; if (!document.querySelector(s).contains(x)) return 'outside, on ' + (x.id || x.className || x.tagName); return { on: [x.tagName, x.getAttribute('aria-label') || x.textContent.trim().slice(0, 30), x.type || ''].join(' ') }; }, panel);
      for (const press of ['Tab', 'Shift+Tab']) { const been = []; let round = false; for (let i = 0; i < 40 && !round; i++) { await p.keyboard.press(press); const x = await at(); equal(typeof x, 'object', `${press} in ${name} stays there, but is ${x}`); round = been.length > 1 && x.on === been[0]; been.push(x.on); } ok(round, `${press} in ${name} comes round: ${been.join(', ')}`); }
      for (let i = 0; i < 3 && await p.locator(panel).isVisible(); i++) await p.keyboard.press('Escape'); ok(await p.locator(panel).isHidden(), `Esc closes ${name}`); await p.waitForFunction(() => document.activeElement.closest('.cm-content'));
    }
  }),
  () => check('what the foot offers is on the way round, an empty list lets go of no keyboard, and the Edits line goes round too', async () => {
    const a = await t.archive({ title: 'Three', chapters: [1, 2, 3].map((n) => ({ n, title: ['One', 'Two', 'Three'][n - 1], text: 'Words of chapter ' + n + '.' })) }), p = await open(a, `/${t.MS}/01`); await here(p);
    const inside = (s) => p.evaluate((s) => !!document.activeElement.closest(s), s), round = async (s, what, press = 'Tab') => { for (let i = 0; i < 30; i++) { await p.keyboard.press(press); if (await p.evaluate((x) => document.activeElement.textContent === x && !!document.activeElement.closest('.read-foot'), what)) return; ok(await inside(s), `${press} ${i + 1} left it before it came to ${what}`); } throw new Error('never came to ' + what); };
    const rows = '.desk-panel[aria-label="Contents"]'; await p.keyboard.press('Alt+c'); await p.waitForSelector(rows + ' .pp-list:focus'); await p.waitForSelector(rows + ' .pp-row.here'); await p.keyboard.press('Delete');
    await p.waitForFunction(() => document.querySelector('.read-foot.saying .read-status button')?.textContent === 'Undo'); await round(rows, 'Undo'); await p.keyboard.press('Tab'); ok(await inside(rows), 'and on into the panel'); await p.keyboard.press('Shift+Tab'); equal(await p.evaluate(() => document.activeElement.textContent), 'Undo', 'back to it');
    await p.keyboard.press('Enter'); await p.waitForFunction((s) => document.querySelectorAll(s + ' .pp-row.chapter').length === 3, rows); for (let i = 0; i < 3 && await p.locator(rows).isVisible(); i++) await p.keyboard.press('Escape'); ok(await p.locator(rows).isHidden(), 'Esc closes it');
    const find = '.desk-panel[aria-label="Find"]'; await p.evaluate(() => AX.state.page.view.focus()); await p.keyboard.press('Control+f'); await p.waitForSelector(find + ':not([hidden])'); await p.keyboard.type('zzzz'); await settle(p); await p.locator(find + ' .pp-list').click(); for (const press of ['Tab', 'Tab', 'Shift+Tab']) { await p.keyboard.press(press); ok(await inside(find), press + ' after a click in the empty list stays in Find'); }
    for (let i = 0; i < 3 && await p.locator(find).isVisible(); i++) await p.keyboard.press('Escape');
    await p.evaluate(() => AX.state.page.view.focus()); await p.keyboard.press('Alt+g'); await p.waitForSelector('.sug-line:not([hidden])'); for (let i = 0; i < 8; i++) { await p.keyboard.press(i < 5 ? 'Tab' : 'Shift+Tab'); ok(await inside('.sug-line'), `the Edits line keeps it, press ${i + 1}`); }
    await p.keyboard.press('Escape'); await p.waitForSelector('.sug-line', { state: 'hidden' });
  }),
  () => check('Undo in the foot gives the keyboard back to the panel that is open, or to the text, and so do Join, Esc and a click on nothing', async () => {
    const a = await t.archive({ title: 'Three', chapters: [1, 2, 3].map((n) => ({ n, title: ['One', 'Two', 'Three'][n - 1], text: 'Words of chapter ' + n + '.' })) }), dir = a.dir + '/scholar/sources'; fs.mkdirSync(dir, { recursive: true }); for (const [id, title] of [['ong', 'Orality and Literacy'], ['yates', 'The Art of Memory']]) fs.writeFileSync(`${dir}/${id}.json`, JSON.stringify({ id, type: 'book', title }));
    const p = await open(a, `/${t.MS}/01`), panel = (s) => `.desk-panel[aria-label="${s}"]`, at = (s) => p.waitForFunction((s) => !!document.activeElement.closest(s), s), offered = () => p.waitForFunction(() => document.querySelector('.read-foot.saying .read-status button')?.textContent === 'Undo').catch(async () => { throw new Error('the foot offers no Undo: ' + await p.textContent('.read-foot')); }), chapters = (n) => p.waitForFunction((n) => AX.state.page.view.state.doc.toString().split(/\uE000[^\uE001]*\uE001/).length === n + 1, n); await here(p);
    await p.evaluate(() => { const was = window.setTimeout; window.setTimeout = (fn, ms, ...o) => was.call(window, fn, ms === 9000 ? 120000 : ms, ...o); });   // how long the offer stands is not asked here, and a slow machine needs longer
    const undo = async () => { await offered(); await p.focus('.read-foot .read-status button'); await p.keyboard.press('Enter'); }, remove = async () => { await p.keyboard.press('Alt+c'); await p.waitForSelector(panel('Contents') + ' .pp-list:focus'); await p.keyboard.press('Delete'); await chapters(2); await offered(); };
    for (const [key, where] of [['Alt+v', panel('History')], ['Control+f', panel('Find')], ['Alt+s', panel('Sources')], ['Alt+g', '.sug-line']]) { await remove(); await p.keyboard.press(key); await at(where); if (key === 'Alt+s') await p.waitForSelector(where + ' .src'); if (key === 'Alt+v') { await p.waitForFunction(() => document.querySelector('.desk-then')?.checkVisibility()); await undo(); await chapters(3); await p.waitForSelector(where, { state: 'hidden' }); await at('.cm-content'); continue; } /* an older version covers the page, and what Undo changes is shown */ await undo(); await chapters(3); await at(where); await p.keyboard.press(key === 'Control+f' ? 'Escape' : key); await p.waitForSelector(where, { state: 'hidden' }); await at('.cm-content'); }
    let go = null; const list = (u) => u.pathname === '/api/scholar/sources'; await p.route(list, async (r) => { if (r.request().method() === 'GET') await new Promise((f) => { go = f; }); await r.continue(); });
    await p.keyboard.press('Alt+s'); await p.waitForSelector(panel('Sources') + ' .src'); await p.keyboard.press('ArrowDown'); await p.keyboard.press('Enter'); await within(() => go, 'the list asked for'); const answered = p.waitForResponse((r) => list(new URL(r.url()))); go(); await answered; await p.unroute(list); await settle(p);   // the list comes late: what you opened meanwhile stays open
    await p.locator(panel('Sources') + ' button', { hasText: 'Remove' }).focus(); await p.keyboard.press('Enter'); await within(() => fs.readdirSync(dir).filter((f) => f.endsWith('.json')).length === 1, 'the source taken away'); await undo(); await within(() => fs.readdirSync(dir).filter((f) => f.endsWith('.json')).length === 2, 'the source back'); await at(panel('Sources')); await p.keyboard.press('Alt+s'); await at('.cm-content');
    await remove(); await p.focus('.read-foot .read-status button'); await p.keyboard.press('Escape'); await p.waitForSelector(panel('Contents'), { state: 'hidden' }); await undo(); await chapters(3); await at('.cm-content');
    await p.keyboard.press('Alt+c'); await at(panel('Contents')); await p.keyboard.press('ArrowDown'); await p.keyboard.press('F2'); await p.locator(panel('Contents') + ' button', { hasText: 'Join' }).focus(); await p.keyboard.press('Enter'); await chapters(2); await at(panel('Contents')); await p.click(panel('Contents') + ' .pp-end', { position: { x: 20, y: 2 } }); await p.keyboard.press('Tab'); await at(panel('Contents')); await p.click(panel('Contents') + ' .pp-end', { position: { x: 20, y: 2 } }); await p.keyboard.press('Escape'); await p.waitForSelector(panel('Contents'), { state: 'hidden' });
  }),
  () => check('a note to self and a footnote stand beside the line, and are written in the text', async () => {
    const a = await t.archive(), p = await open(a, `/${t.MS}/01`); await here(p); await put(p, 'before light'); await p.click('.read-foot button:has-text("Insert")'); await p.click('[role="menuitem"]:has-text("Margin note")'); await p.keyboard.type('what time was it?'); await p.keyboard.press('Enter'); await put(p, 'Nobody spoke'); await p.keyboard.press('Control+Alt+f'); await p.keyboard.type('They were tired.'); await p.keyboard.press('Enter');
    await within(() => a.files()['01'] === 'The lorries came down before light<!-- what time was it? -->.\n\nNobody spoke[^1].\n\n[^1]: They were tired.', 'the file'); equal(await p.evaluate(() => [...document.querySelectorAll('.writing-page .margin.right > *')].map((x) => x.textContent.trim())), ['what time was it?', '1 They were tired.'], 'beside it');
    ok(await p.evaluate(() => { const [x, y] = [...document.querySelectorAll('.writing-page .margin.right > *')].map((e) => e.getBoundingClientRect()); return y.top >= x.bottom && x.left > document.querySelector('.writing-page .cm-content').getBoundingClientRect().right - 8; }), 'and not over it');
  }),
  () => check('a part without chapters takes pasted paragraphs as a new chapter; a note leaves the footnote a chapter begins with whole', async () => {
    const NOTE = '[^1]: They were tired.', a = await t.archive({ title: 'Parts', parts: [{ n: 1, title: 'Out' }, { n: 2, title: 'Back' }], chapters: [{ n: 1, title: 'Toll', part: 1, text: NOTE }, { n: 2, title: 'Sea', part: 1, text: NOTE + '\n\nNobody spoke[^1].\n' }] }), p = await open(a, `/${t.MS}/01`), P = ['The tide was out, and nobody had thought to say so to the men who stood along the wall.', 'Ines counted them twice.']; await here(p);
    await put(p, 'Back'); await p.evaluate((s) => { const d = new DataTransfer(); d.setData('text/plain', s); document.activeElement.dispatchEvent(new ClipboardEvent('paste', { clipboardData: d, bubbles: true, cancelable: true })); }, P.join('\r\n\r\n')); await p.keyboard.type(' Then she slept.');
    await within(() => Object.entries(a.files()).some(([n, x]) => +n > 2 && x.trim() === P.join('\n\n') + ' Then she slept.'), 'the words in a file of their own'); await within(() => a.meta().chapters.length === 3, 'and in the list'); const c = a.meta().chapters.at(-1); equal([a.meta().chapters.length, c.part, a.meta().parts.map((x) => x.title)], [3, 2, ['Out', 'Back']], 'a chapter of that part');
    await put(p, 'Toll'); await p.keyboard.press('Control+Alt+m'); await p.keyboard.press('Escape'); await within(() => p.evaluate(() => AX.state.page.view.state.doc.toString().includes('Toll\n[^1]: They')), 'one you think better of leaves nothing behind');
    for (const name of ['Toll', 'Sea']) { await put(p, name); await p.keyboard.press('Control+Alt+m'); await p.keyboard.type('Why?'); await p.keyboard.press('Enter'); }
    await within(() => a.files()['01'] === '<!-- Why? -->\n\n' + NOTE && a.files()['02'] === NOTE + '\n\n<!-- Why? -->Nobody spoke[^1].\n', 'the footnotes'); await p.reload(); await here(p); equal((await words(p)).at(-1).trim().split('\n\n').at(-1), 'Ines counted them twice. Then she slept.', 'opened again');
  }),
  () => check('beside the page: opens on Notes, with Chapters to choose from, and the same key closes it', async () => {
    const a = await t.archive(), p = await open(a, `/${t.MS}/01`); await here(p); await p.keyboard.press('Alt+b'); await p.waitForSelector('.desk-beside:not([hidden]) .beside-book'); equal(await p.$$eval('.beside-kinds button', (l) => l.map((x) => x.textContent)), ['Notes', 'Chapters'], 'Notes first'); await p.click('.beside-kinds button:text-is("Chapters")'); equal(await p.$$eval('.beside-book .begin-name', (l) => l.map((x) => x.textContent)), ['The Weighbridge', 'Toll', 'Sea'], 'what there is');
    for (const [theme, paper] of [['zwischenraum', '.z-leaf'], ['habitus', '.hb-leaf']]) { await p.evaluate((x) => AX.userSetTheme(x), theme); await p.waitForFunction((s) => { const l = document.querySelector('.writing-page ' + s)?.getBoundingClientRect(), c = document.querySelector('.writing-page .cm-content').getBoundingClientRect(); return document.querySelector('.writing-page.narrow') && l && l.left < c.left && l.right > c.right - 1; }, paper); }   // the paper of a theme lies under all of the text
    await p.keyboard.press('Alt+b'); await p.waitForSelector('.desk-beside', { state: 'hidden' });
  }),
  () => check('a chapter’s name the edge cuts comes whole into view when something opens beside the page, and stays so', async () => {
    const text = Array.from({ length: 60 }, (_, i) => `Paragraph ${i} goes on for a while, as paragraphs do when they are written.`).join('\n\n'), a = await t.archive({ title: 'Lamps', chapters: [{ n: 1, title: 'The quay', text }] }), p = await open(a, `/${t.MS}/01`); await here(p); await p.locator('.writing-page .cm-content').press('Control+Home'); await settle(p);
    const top = () => p.evaluate(() => { const v = AX.state.page.view; return Math.round(v.coordsAtPos(v.posAtDOM(v.contentDOM.querySelector('.ed-opening'))).top - v.scrollDOM.getBoundingClientRect().top); });
    const cut = async () => { const by = (await top()) + 20; await p.evaluate((by) => { AX.state.page.view.scrollDOM.scrollTop += by; }, by); await settle(p); const is = await top(); ok(is < -10, 'the name is cut first: ' + is); };
    await cut(); await p.keyboard.press('Alt+b'); await p.waitForSelector('.desk-beside:not([hidden]) .beside-book'); await settle(p); const whole = await top(); ok(whole >= 0, 'whole beside the notes: ' + whole);
    await p.setViewportSize({ width: 1240, height: 800 }); await settle(p); ok(await top() >= 0, 'and still so when the window changes');
    await p.keyboard.press('Alt+b'); await p.waitForSelector('.desk-beside', { state: 'hidden' }); await settle(p);
    await cut(); await p.setViewportSize({ width: 1280, height: 800 }); await settle(p); ok(await top() < 0, 'a new width alone leaves the page where you have it');
  }),
  () => check('the writing foot has Contents, Notes, Ask, Find, Insert and Type; Notes keeps words and chapter title in view; top-bar Ask uses the same panel', async () => {
    const a = await t.archive();
    await a.api('POST', '/api/notes/file', { folder: 'Fieldnotes', title: 'Weighbridge Note', content: 'For The Weighbridge: check the scales.\n' });
    const p = await open(a, `/${t.MS}/01`, await t.context({ viewport: { width: 1280, height: 800 } })); await here(p);
    equal(await p.evaluate(() => [...document.querySelectorAll('.desk-host > .read-foot .acts')].map((g) => [...g.children].filter((b) => !b.hidden && b.textContent !== 'Listen').map((b) => b.textContent))), [['Contents', 'Beside', 'Ask'], ['Find', 'Insert', 'Type']], 'foot controls with no edits');
    // Contents layout: quiet title link -> chapters -> New chapter & New part at end;
    // when the drawer fits in the free margin the page does not move, and when it does not the page begins at the drawer.
    await p.setViewportSize({ width: 1440, height: 800 }); await settle(p);
    const before = await p.evaluate(() => ({
      pageLeft: document.querySelector('.writing-page').getBoundingClientRect().left,
      contentLeft: document.querySelector('.writing-page .cm-content').getBoundingClientRect().left,
    }));
    await p.click('.read-foot button:text-is("Contents")'); await p.waitForSelector('.desk-panel[aria-label="Contents"]:not([hidden])');
    equal(await p.evaluate((prev) => {
      const panel = document.querySelector('.desk-panel[aria-label="Contents"]');
      const pr = panel.getBoundingClientRect();
      const page = document.querySelector('.writing-page').getBoundingClientRect();
      const content = document.querySelector('.writing-page .cm-content').getBoundingClientRect();
      return {
        homeHref: panel.querySelector('.pp-book-home')?.getAttribute('href'),
        goalHidden: panel.querySelector('.pp-goal-line')?.hidden,
        endBtns: [...panel.querySelectorAll('.pp-end button')].map((b) => b.textContent),
        pageStayedPut: Math.abs(page.left - prev.pageLeft) <= 2 && Math.abs(content.left - prev.contentLeft) <= 2,
        clearOfDrawer: content.left >= pr.right,
      };
    }, before), { homeHref: `#studio/${t.MS}/home`, goalHidden: true, endBtns: ['New chapter', 'New part'], pageStayedPut: true, clearOfDrawer: true }, 'Contents drawer fits in the margin without moving the page');
    await p.setViewportSize({ width: 1040, height: 800 }); await settle(p);
    await p.waitForFunction(() => document.querySelector('.desk-host')?.classList.contains('panel-beside'));
    equal(await p.evaluate(() => {
      const panel = document.querySelector('.desk-panel[aria-label="Contents"]');
      const pr = panel.getBoundingClientRect();
      const page = document.querySelector('.writing-page').getBoundingClientRect();
      const content = document.querySelector('.writing-page .cm-content').getBoundingClientRect();
      const leftGap = content.left - pr.right, rightGap = innerWidth - content.right;
      return {
        pageStartsAtDrawer: Math.abs(page.left - pr.right) <= 2,
        pageCentered: Math.abs(leftGap - rightGap) <= 4,
      };
    }), { pageStartsAtDrawer: true, pageCentered: true }, 'when Contents does not fit in the margin, the page begins at the drawer and centers in remaining room');
    await p.setViewportSize({ width: 1280, height: 800 }); await settle(p);
    // Keyboard Tab reaches inline Edit on chosen row, Enter opens edit box, Escape closes back to list
    await p.keyboard.press('Tab');
    equal(await p.evaluate(() => document.activeElement?.matches('.pp-row[aria-selected=true] .pp-more')), true, 'Tab reaches chosen row Edit');
    await p.keyboard.press('Enter'); await p.waitForSelector('.pp-edit:not([hidden]) .pp-name:focus');
    await p.keyboard.press('Escape'); await p.waitForSelector('.pp-edit', { state: 'hidden' });
    // Beside opens on chapter notes first, keeps word count in middle and chapter heading uncut at 1280
    await p.click('.read-foot button:text-is("Beside")'); await p.waitForSelector('.desk-beside:not([hidden]) .beside-book');
    await p.waitForFunction(() => document.querySelector('.beside-book')?.textContent.includes('Weighbridge Note'));
    equal(await p.evaluate(() => {
      const row = document.querySelector('.beside-book');
      const n = document.querySelector('.desk-host > .read-foot .read-n');
      const head = document.querySelector('.writing-page .ed-opening');
      const scroller = document.querySelector('.writing-page .cm-scroller').getBoundingClientRect();
      return { first: row.querySelector('.begin-name').textContent, tag: row.querySelector('.begin-n').textContent, wordsVisible: !!n && n.getBoundingClientRect().width > 0 && /\d+ words?/.test(n.textContent), headingUncut: !head || head.getBoundingClientRect().top >= scroller.top - 2 };
    }), { first: 'Weighbridge Note', tag: 'This chapter', wordsVisible: true, headingUncut: true }, 'Notes opens on chapter notes, keeps words and chapter heading');
    // Open a note in Beside, close with one press, then reopen with one press: returns directly to that note,
    // and pressing its title opens the chooser.
    await p.locator('.beside-book', { hasText: 'Weighbridge Note' }).click();
    await p.waitForSelector('.note-beside .ns');
    await p.click('.read-foot button:text-is("Beside")'); await p.waitForSelector('.desk-beside', { state: 'hidden' });
    await p.click('.read-foot button:text-is("Beside")'); await p.waitForSelector('.desk-beside:not([hidden]) .note-beside .ns');
    await p.click('.beside-name'); await p.waitForSelector('.desk-beside:not([hidden]) .beside-book');
    // Same when a chapter was last open in Beside
    await p.click('.beside-kinds button:text-is("Chapters")'); await p.locator('.beside-book', { hasText: 'Toll' }).click(); await p.waitForSelector('.second .cm-line');
    await p.click('.read-foot button:text-is("Beside")'); await p.waitForSelector('.desk-beside', { state: 'hidden' });
    await p.click('.read-foot button:text-is("Beside")'); await p.waitForSelector('.desk-beside:not([hidden]) .second .cm-line');
    // While Beside is open at 1280, "Back to where you were" stays whole and uncut
    await p.evaluate(() => {
      const v = AX.state.page.view;
      const topPos = v.state.selection.main.head;
      const ch2 = v.state.doc.toString().indexOf('\uE000', topPos);
      const end = ch2 > 0 ? ch2 - 1 : v.state.doc.length;
      const more = '\n\n' + 'Far words down the chapter. '.repeat(120);
      v.dispatch({ changes: { from: end, insert: more } });
      v.dispatch({ changes: { from: topPos, insert: 'Written here. ' }, selection: { anchor: topPos + 14 }, userEvent: 'input.type' });
      v.dispatch({ selection: { anchor: end + 14 + more.length }, scrollIntoView: true });
    });
    await p.waitForSelector('.desk-host .read-place .way-back');
    const wbCheck = await p.evaluate(() => {
      const wb = document.querySelector('.desk-host .read-place .way-back');
      const place = document.querySelector('.desk-host .read-place');
      const wr = wb.getBoundingClientRect(), pr = place.getBoundingClientRect();
      return { text: wb.textContent, clipped: wb.scrollWidth > wb.clientWidth + 1, overflow: wr.right > pr.right + 1 || wr.left < pr.left - 1, visible: wr.width > 0 };
    });
    equal(wbCheck, { text: 'Back to where you were', clipped: false, overflow: false, visible: true }, 'Back to where you were stays uncut with Beside open');
    await p.keyboard.press('Alt+b'); await p.waitForSelector('.desk-beside', { state: 'hidden' });
    // Insert menu offers Margin note, Footnote, Picture, New chapter here; Find button opens Find
    await p.click('.read-foot button:text-is("Insert")');
    equal(await p.$$eval('[role="menuitem"]', (l) => l.map((x) => x.textContent.trim())), ['Margin note', 'Footnote', 'Picture', 'New chapter here'], 'Insert menu items');
    await p.keyboard.press('Escape');
    await p.click('.read-foot button:text-is("Find")'); await p.waitForSelector('.desk-panel[aria-label="Find"]:not([hidden])');
    await p.keyboard.press('Escape');
    // Top-bar Ask opens the same Studio Ask panel beside the text
    await nav.clickHead(p, '#ask'); await p.waitForSelector('.thr-ask');
    equal(await p.locator('.dlg').count(), 0, 'one Ask while writing');
    await p.keyboard.press('Escape');
  }),
  () => check('Contents drawer handles a two-line chapter title at 1280 and an 80-chapter book with scrolling and reachable New chapter', async () => {
    const longTitle = 'The Weighbridge at the Far End of the Northern Causeway';
    const chapters80 = Array.from({ length: 80 }, (_, i) => ({
      n: i + 1,
      title: i === 44 ? longTitle : `Chapter Title ${i + 1}`,
      summary: i === 44 ? 'A long winter crossing across the northern flats.' : `Plan for ${i + 1}.`,
      text: `Words of chapter ${i + 1}. `.repeat(12),
    }));
    const a = await t.archive({ title: 'Eighty Chapters', kind: 'novel', chapters: chapters80 });
    await a.api('PATCH', '/api/manuscripts/' + t.MS, { targetWords: 80000 });
    const p = await open(a, `/${t.MS}/45`, await t.context({ viewport: { width: 1280, height: 800 } })); await here(p);
    await p.click('.read-foot button:text-is("Contents")'); await p.waitForSelector('.desk-panel[aria-label="Contents"]:not([hidden])');
    const state = await p.evaluate(() => {
      const panel = document.querySelector('.desk-panel[aria-label="Contents"]');
      const pr = panel.getBoundingClientRect();
      const list = panel.querySelector('.pp-list');
      const lr = list.getBoundingClientRect();
      const chosen = panel.querySelector('.pp-row[aria-selected=true]');
      const cr = chosen.getBoundingClientRect();
      const titleBox = chosen.querySelector('.pp-t').getBoundingClientRect();
      const countBox = chosen.querySelector('.pp-w').getBoundingClientRect();
      const editBox = chosen.querySelector('.pp-more').getBoundingClientRect();
      const otherWhatVisible = [...panel.querySelectorAll('.pp-row:not([aria-selected=true]) .pp-what')].some((el) => el.getBoundingClientRect().height > 0);
      const goalText = panel.querySelector('.pp-goal-line')?.textContent || '';
      return {
        goalShown: !panel.querySelector('.pp-goal-line')?.hidden && goalText.includes('80,000'),
        scrolls: list.scrollHeight > list.clientHeight + 200,
        chosenInSight: cr.top >= lr.top - 2 && cr.bottom <= lr.bottom + 2,
        wrapsTwoLines: titleBox.height > 40,
        countSingleLine: countBox.height < 36 && countBox.right <= pr.right + 1,
        editSingleLine: editBox.height < 36 && editBox.right <= pr.right + 1,
        stayOnFirstLine: Math.abs(countBox.top - titleBox.top) < 16 && Math.abs(editBox.top - titleBox.top) < 16,
        noOverlap: titleBox.right <= countBox.left + 1 && countBox.right <= editBox.left + 1,
        onlyChosenShowsSummary: !otherWhatVisible && chosen.querySelector('.pp-what')?.getBoundingClientRect().height > 0,
        fadesBottom: list.classList.contains('fade-end') && /linear-gradient/.test(getComputedStyle(list).maskImage || getComputedStyle(list).webkitMaskImage || ''),
      };
    });
    equal(state, { goalShown: true, scrolls: true, chosenInSight: true, wrapsTwoLines: true, countSingleLine: true, editSingleLine: true, stayOnFirstLine: true, noOverlap: true, onlyChosenShowsSummary: true, fadesBottom: true }, 'two-line title and 80-chapter scroll');
    // Scroll to end of list and verify New chapter & New part are reachable and work
    const newBtn = p.locator('.pp-end button:text-is("New chapter")');
    await newBtn.scrollIntoViewIfNeeded();
    ok(await newBtn.isVisible() && await p.locator('.pp-end button:text-is("New part")').isVisible(), 'New chapter and New part reachable at end');
    await newBtn.click();
    await p.waitForSelector('.pp-edit:not([hidden]) .pp-name:focus');
    // Typing and deleting in chapter 1's summary/goal then clicking chapter 2 must not overwrite chapter 2
    const a2 = await t.archive({ title: 'Two Chapters', kind: 'novel', chapters: [{ n: 1, title: 'Harbour', summary: '', text: 'First words.' }, { n: 2, title: 'Causeway', summary: 'Keep this summary.', target: 1200, text: 'Second words.' }] });
    const p2 = await open(a2, `/${t.MS}/01`); await here(p2);
    await p2.click('.read-foot button:text-is("Contents")'); await p2.waitForSelector('.desk-panel[aria-label="Contents"]:not([hidden])');
    await p2.keyboard.press('F2'); await p2.waitForSelector('.pp-edit:not([hidden]) .pp-about');
    await p2.fill('.pp-edit .pp-about', 'draft note');
    await p2.fill('.pp-edit .pp-about', '');
    await p2.fill('.pp-edit .pp-goal', '500');
    await p2.fill('.pp-edit .pp-goal', '');
    await p2.locator('.desk-panel .pp-row.chapter', { hasText: 'Causeway' }).click();
    await p2.keyboard.press('F2'); await p2.waitForSelector('.pp-edit:not([hidden]) .pp-about');
    equal(await p2.inputValue('.pp-edit .pp-name'), 'Causeway', 'chapter 2 title kept');
    equal(await p2.inputValue('.pp-edit .pp-about'), 'Keep this summary.', 'chapter 2 summary kept');
    equal(await p2.inputValue('.pp-edit .pp-goal'), '1,200', 'chapter 2 goal kept');
    // Undoing a new chapter after typing and deleting in its fields must not overwrite chapter 2
    await p2.locator('.desk-panel .pp-row.chapter', { hasText: 'Harbour' }).click();
    await p2.locator('.pp-end button:text-is("New chapter")').click();
    await p2.waitForSelector('.pp-edit:not([hidden]) .pp-about');
    await p2.fill('.pp-edit .pp-about', 'temp');
    await p2.fill('.pp-edit .pp-about', '');
    await p2.fill('.pp-edit .pp-goal', '400');
    await p2.fill('.pp-edit .pp-goal', '');
    await p2.click('.writing-page .cm-content');
    await p2.waitForSelector('.desk-panel[aria-label="Contents"]', { state: 'hidden' });
    await p2.keyboard.press('Control+z');
    await p2.click('.read-foot button:text-is("Contents")');
    await p2.waitForSelector('.desk-panel[aria-label="Contents"]:not([hidden])');
    await p2.waitForFunction(() => document.querySelectorAll('.desk-panel .pp-row.chapter').length === 2);
    await p2.locator('.desk-panel .pp-row.chapter', { hasText: 'Causeway' }).click();
    await p2.keyboard.press('F2'); await p2.waitForSelector('.pp-edit:not([hidden]) .pp-about');
    equal(await p2.inputValue('.pp-edit .pp-name'), 'Causeway', 'chapter 2 title kept after undo');
    equal(await p2.inputValue('.pp-edit .pp-about'), 'Keep this summary.', 'chapter 2 summary kept after undo');
    equal(await p2.inputValue('.pp-edit .pp-goal'), '1,200', 'chapter 2 goal kept after undo');
    // Removing a chapter after editing its summary must not leak its summary onto chapter 1 on close
    await p2.locator('.pp-end button:text-is("New chapter")').click();
    await p2.waitForSelector('.pp-edit:not([hidden]) .pp-about');
    await p2.fill('.pp-edit .pp-about', 'doomed note');
    await p2.locator('.pp-edit button:text-is("Remove")').click();
    await p2.keyboard.press('Escape');
    await p2.click('.read-foot button:text-is("Contents")'); await p2.waitForSelector('.desk-panel[aria-label="Contents"]:not([hidden])');
    await p2.locator('.desk-panel .pp-row.chapter', { hasText: 'Harbour' }).click();
    await p2.keyboard.press('F2'); await p2.waitForSelector('.pp-edit:not([hidden]) .pp-about');
    equal(await p2.inputValue('.pp-edit .pp-about'), '', 'chapter 1 summary untouched after removing another chapter');
    // Clicking the book title leads back to Studio Home
    await p.click('.pp-book-home');
    await p.waitForFunction((id) => location.hash === `#studio/${id}/home`, t.MS);
  }),
  () => check('with something beside the page the words at the foot keep clear of what a theme draws along the edge, and no more of them step aside than must', async () => {
    const a = await t.archive(), c = await t.context({ viewport: { width: 1280, height: 800 } }); await c.addInitScript(voices()); const p = await open(a, `/${t.MS}/01`, c), wrong = [], listen = (yes) => p.evaluate((yes) => { [...document.querySelectorAll('.desk-host > .read-foot button')].find((b) => b.textContent === 'Listen').hidden = !yes; }, yes); await here(p); await p.waitForFunction(() => [...document.querySelectorAll('.desk-host > .read-foot button')].some((b) => b.textContent === 'Listen' && b.offsetWidth)); await p.keyboard.press('Alt+b'); await p.waitForSelector('.desk-beside:not([hidden]) .beside-book');
    for (const theme of fs.readdirSync(new URL('../ui/themes/', import.meta.url), { withFileTypes: true }).filter((d) => d.isDirectory()).map((d) => d.name)) {
      await p.evaluate((x) => AX.userSetTheme(x), theme); await p.waitForFunction((x) => document.documentElement.dataset.theme === x && document.querySelector('.desk-host.tight .read-foot button'), theme); await p.evaluate(() => document.fonts.ready); await settle(p);
      wrong.push(...await p.evaluate((theme) => { const r = document.createRange(); r.selectNodeContents(document.querySelector('.desk-host > .read-foot button')); const word = r.getBoundingClientRect(); return [...document.querySelectorAll('#ornament *, .desk-host .furniture *')].filter((el) => { const b = el.getBoundingClientRect(); return !el.ownerSVGElement && b.height > innerHeight / 2 && b.bottom > word.top && b.width && b.width < 70 && b.left < word.left && b.right + 4 > word.left && getComputedStyle(el).visibility === 'visible'; }).map((el) => `${theme}: ${el.getAttribute('class')} ends at ${Math.round(el.getBoundingClientRect().right)}, the words begin at ${Math.round(word.left)}`); }, theme));
      const foot = () => p.evaluate(() => { const all = [...document.querySelectorAll('.desk-host > .read-foot .acts button')].filter((b) => !b.hidden), there = all.filter((b) => b.offsetWidth), far = there.findIndex((b) => b.closest('.far')); return { gone: all.filter((b) => !b.offsetWidth).map((b) => b.textContent).join(), room: there[far].getBoundingClientRect().left - there[far - 1].getBoundingClientRect().right }; });
      const all = await foot(); if (all.gone || all.room < 0) wrong.push(`${theme}, with Listen: ${JSON.stringify(all)}`); await listen(false); await settle(p); const less = await foot(); if (less.gone || less.room < 0) wrong.push(`${theme}: ${JSON.stringify(less)}`); await listen(true); await settle(p);
    }
    equal(wrong, [], 'What stands on an edge, or is gone');
  }),
  () => check('left bar: Insert splits a chapter without a stale Studio resume link, dragging keeps your writing place, and Back to syncs the bar', async () => {
    const chapters = Array.from({ length: 16 }, (_, i) => ({
      n: i + 1,
      part: i < 8 ? 1 : 2,
      title: `Chapter ${i + 1} Beside the Flooded Causeway`,
      text: `Opening line of chapter ${i + 1}.\n\nSecond paragraph of chapter ${i + 1} with enough words to fill the page.\n\nThird paragraph of chapter ${i + 1} standing at the end.`,
    }));
    const a = await t.archive({ title: 'Tidal Ledger', kind: 'novel', parts: [{ n: 1, title: 'Part I' }, { n: 2, title: 'Part II' }], chapters });
    const c = await t.context({ viewport: { width: 1920, height: 1080 } });
    const p = t.watch(await c.newPage());
    await p.goto(`${a.base}/ui/index.html?theme=proof&light=night&nohint&nav=left#studio/${t.MS}/table`, { timeout: 45000 });
    await p.waitForSelector('.page.studio-front .sf-sheet');
    // 1. Opening chapter 13 from the left bar shows that chapter's title (no spurious Back to Part I)
    await p.waitForSelector('#rail-here a[data-ch="13"]');
    await p.click('#rail-here a[data-ch="13"]');
    await here(p);
    await p.waitForFunction(() => document.querySelector('.desk-host .read-name')?.textContent?.includes('Chapter 13'));
    equal(
      await p.evaluate(() => ({
        folded: document.documentElement.dataset.railFolded === 'true',
        peek: Boolean(document.documentElement.dataset.railPeek),
      })),
      { folded: true, peek: false },
      'opening a chapter from the Studio front page left bar folds the bar away instead of leaving it peeking over the page'
    );
    equal(await p.locator('.desk-host .way-back').count(), 0, 'opening a chapter from Dashboard shows no spurious Back to Part I');

    // Type a line in Chapter 13 so we have an active writing place
    await p.evaluate(() => {
      const v = AX.state.page.view, doc = v.state.doc.toString();
      const at = doc.indexOf('Third paragraph of chapter 13 standing at the end.') + 'Third paragraph of chapter 13 standing at the end.'.length;
      v.dispatch({ selection: { anchor: at }, scrollIntoView: true });
      v.focus();
    });
    await p.keyboard.press('Enter');
    await p.keyboard.press('Enter');
    await p.keyboard.insertText('Written beside the harbour lantern.');
    await settle(p);

    // 2. Open left bar and drag Chapter 14 above Chapter 13 with a range selected: preserves selection and focus without yanking editor away
    await p.click('#rail-edge');
    await p.waitForSelector('#rail-here.is-studio .pp-row.here');
    await p.evaluate(() => {
      const v = AX.state.page.view, doc = v.state.doc.toString();
      const from = doc.indexOf('harbour lantern');
      v.dispatch({ selection: { anchor: from, head: from + 'harbour lantern'.length }, scrollIntoView: true });
      v.focus();
    });
    const beforeDrag = await p.evaluate(() => {
      const v = AX.state.page.view, sel = v.state.selection.main;
      return {
        scrollTop: Math.round(document.querySelector('.cm-scroller').scrollTop),
        line: v.state.doc.lineAt(sel.head).text,
        selected: v.state.sliceDoc(sel.from, sel.to),
      };
    });
    equal(beforeDrag.selected, 'harbour lantern', 'selection active before dragging chapter');
    const r13 = await p.locator('#rail-here .pp-row.chapter', { hasText: 'Chapter 13' }).boundingBox();
    const r14 = await p.locator('#rail-here .pp-row.chapter', { hasText: 'Chapter 14' }).boundingBox();
    ok(r13 && r14, 'chapters 13 and 14 visible in left bar');
    await p.mouse.move(r14.x + 40, r14.y + r14.height / 2);
    await p.mouse.down();
    await p.mouse.move(r13.x + 40, r13.y + 4, { steps: 8 });
    await p.mouse.up();
    await p.waitForFunction(() => {
      const names = [...document.querySelectorAll('#rail-here .pp-row.chapter .pp-t')].map((el) => el.textContent);
      return names.findIndex((x) => x.includes('Chapter 14')) < names.findIndex((x) => x.includes('Chapter 13'));
    });
    const afterDrag = await p.evaluate(() => {
      const v = AX.state.page.view, sel = v.state.selection.main, sc = v.scrollDOM.getBoundingClientRect();
      const r = v.coordsAtPos(sel.head);
      return {
        line: v.state.doc.lineAt(sel.head).text,
        selected: v.state.sliceDoc(sel.from, sel.to),
        inEditor: Boolean(document.activeElement?.closest('.cm-content')),
        wayBack: document.querySelectorAll('.desk-host .way-back').length,
        stillVisible: Boolean(r && r.top >= sc.top - 20 && r.bottom <= sc.bottom + 20),
      };
    });
    equal(afterDrag.line, beforeDrag.line, 'caret stays on the exact written paragraph after dragging another chapter');
    equal(afterDrag.selected, 'harbour lantern', 'dragging another chapter keeps the active text selection');
    equal(afterDrag.inEditor, true, 'dragging another chapter returns keyboard focus to the editor without Escape');
    equal(afterDrag.wayBack, 0, 'dragging another chapter does not yank you away into a Back-to state');
    equal(afterDrag.stillVisible, true, 'written paragraph stays in view after dragging another chapter');

    // Drag the active chapter itself (Chapter 13) back above Chapter 14: selection and focus still stay intact
    const r13b = await p.locator('#rail-here .pp-row.chapter', { hasText: 'Chapter 13' }).boundingBox();
    const r14b = await p.locator('#rail-here .pp-row.chapter', { hasText: 'Chapter 14' }).boundingBox();
    await p.mouse.move(r13b.x + 40, r13b.y + r13b.height / 2);
    await p.mouse.down();
    await p.mouse.move(r14b.x + 40, r14b.y + 4, { steps: 8 });
    await p.mouse.up();
    await p.waitForFunction(() => {
      const names = [...document.querySelectorAll('#rail-here .pp-row.chapter .pp-t')].map((el) => el.textContent);
      return names.findIndex((x) => x.includes('Chapter 13')) < names.findIndex((x) => x.includes('Chapter 14'));
    });
    const afterSelfDrag = await p.evaluate(() => {
      const v = AX.state.page.view, sel = v.state.selection.main;
      return {
        selected: v.state.sliceDoc(sel.from, sel.to),
        inEditor: Boolean(document.activeElement?.closest('.cm-content')),
      };
    });
    equal(afterSelfDrag, { selected: 'harbour lantern', inEditor: true }, 'dragging the active chapter keeps its selection and returns focus to the editor');

    // 3. Split chapter by mouse via Insert -> New chapter here, with no phantom Studio resume link in the left rail
    await p.evaluate(() => {
      const v = AX.state.page.view, doc = v.state.doc.toString();
      const at = doc.indexOf('Written beside the harbour lantern.');
      v.dispatch({ selection: { anchor: at }, scrollIntoView: true });
      v.focus();
    });
    await p.click('.desk-host .read-foot button:text-is("Insert")');
    await p.waitForSelector('.menu-list [role="menuitem"]');
    await p.locator('.menu-list [role="menuitem"]:text-is("New chapter here")').click();
    await p.waitForFunction(() => document.querySelectorAll('#rail-here .pp-row.chapter').length === 17);
    await settle(p);
    const resumeShown = await p.evaluate(() => {
      const el = document.querySelector('#places .rail-resume[data-resume="studio"]');
      return Boolean(el && !el.hidden && el.textContent.trim());
    });
    equal(resumeShown, false, 'splitting a chapter does not show a stale Studio resume link beside Studio');

    // 4. Jump to Chapter 2 in the left bar, then click Back to Chapter ... in the footer: left bar syncs back
    await p.locator('#rail-here .pp-row.chapter', { hasText: 'Chapter 2 ' }).click();
    await p.waitForSelector('.desk-host .way-back');
    await p.click('.desk-host .way-back');
    await p.waitForFunction(() => {
      const hereRow = document.querySelector('#rail-here .pp-row.here');
      return hereRow && hereRow.textContent.includes('Chapter 13');
    });
    const synced = await p.evaluate(() => {
      const list = document.querySelector('#rail-here .pp-list').getBoundingClientRect();
      const row = document.querySelector('#rail-here .pp-row.here');
      const rr = row.getBoundingClientRect();
      return {
        selected: row.getAttribute('aria-selected'),
        inView: rr.top >= list.top - 2 && rr.bottom <= list.bottom + 2,
      };
    });
    equal(synced, { selected: 'true', inView: true }, 'Back to Chapter syncs active row and scrolls it into view in the left bar');
  }),
  () => check('words typed inside a multi-line comment or frontmatter never count toward today, also before the next save', async () => {
    const text = [
      '---',
      'status: draft',
      'notes: keep quiet',
      '---',
      '',
      '<!--',
      'line one of comment',
      'line two of comment',
      '-->',
      '',
      'The tide rose slowly.',
    ].join('\n');
    const a = await t.archive({
      title: 'Hidden Words',
      chapters: [{ n: 1, title: 'Opening', text }],
    });
    await a.api('PATCH', `/api/manuscripts/${t.MS}`, { dayTarget: 500 });
    const p = await open(a, `/${t.MS}/01`);
    await here(p);
    await p.waitForFunction(() => document.querySelector('.desk-host .read-n')?.textContent?.includes('0 of 500 today'));

    // Hold saves so the live wordsDelta fast path is exercised before any save reconciles with disk.
    let releaseSave;
    const saveHeld = new Promise((r) => { releaseSave = r; });
    await p.route(`**/api/manuscripts/${t.MS}/draft`, async (route) => {
      if (route.request().method() === 'PUT') await saveHeld;
      await route.continue().catch(() => {});
    });

    // Type on a middle line of a multi-line HTML comment
    await p.evaluate(() => {
      const v = AX.state.page.view, doc = v.state.doc.toString();
      const at = doc.indexOf('line two of comment') + 'line two of comment'.length;
      v.dispatch({ selection: { anchor: at } });
      v.focus();
    });
    await p.keyboard.type(' extra hidden comment words');
    await p.waitForTimeout(350);
    const afterComment = await p.locator('.desk-host .read-n').textContent();
    ok(afterComment.includes('0 of 500 today'), `typing in multi-line HTML comment must not count toward today (got "${afterComment}")`);

    // Type on a middle line of YAML frontmatter
    await p.evaluate(() => {
      const v = AX.state.page.view, doc = v.state.doc.toString();
      const at = doc.indexOf('notes: keep quiet') + 'notes: keep quiet'.length;
      v.dispatch({ selection: { anchor: at } });
      v.focus();
    });
    await p.keyboard.type(' more frontmatter metadata');
    await p.waitForTimeout(350);
    const afterProps = await p.locator('.desk-host .read-n').textContent();
    ok(afterProps.includes('0 of 500 today'), `typing in YAML frontmatter must not count toward today (got "${afterProps}")`);

    // Type real prose words outside both: today updates immediately before save
    await p.evaluate(() => {
      const v = AX.state.page.view, doc = v.state.doc.toString();
      const at = doc.indexOf('The tide rose slowly.') + 'The tide rose slowly.'.length;
      v.dispatch({ selection: { anchor: at } });
      v.focus();
    });
    await p.keyboard.type(' Over the wall.');
    await p.waitForFunction(() => document.querySelector('.desk-host .read-n')?.textContent?.includes('3 of 500 today'));

    releaseSave();
    await p.unroute(`**/api/manuscripts/${t.MS}/draft`);
  }),
  () => check('reordering across one, two or three chapters (up or down, by mouse, keys, Undo or outside) never widens a selection and keeps list focus when started in the list', async () => {
    const chText = (n) => Array.from({ length: 12 }, (_, i) => `Chapter ${n} paragraph ${i + 1}: distinctive words for chapter ${n} line ${i + 1}.`).join('\n\n');
    const a = await t.archive({
      title: 'Six Chapters',
      parts: [{ n: 1, title: 'Part I' }, { n: 2, title: 'Part II' }, { n: 3, title: 'Part III' }],
      chapters: [
        { n: 1, part: 1, title: 'Alpha', text: chText(1) },
        { n: 2, part: 1, title: 'Beta', text: chText(2) },
        { n: 3, part: 2, title: 'Gamma', text: chText(3) },
        { n: 4, part: 2, title: 'Delta', text: chText(4) },
        { n: 5, part: 3, title: 'Epsilon', text: chText(5) },
        { n: 6, part: 3, title: 'Zeta', text: chText(6) },
      ],
    });
    const p = await open(a, `/${t.MS}/02`, await t.context({ viewport: { width: 1280, height: 800 } }));
    await here(p);
    if (await p.evaluate(() => document.documentElement.dataset.railFolded === 'true')) await p.click('#rail-edge');
    await p.waitForFunction(() => {
      if (document.documentElement.dataset.railFolded === 'true') return false;
      const rows = [...document.querySelectorAll('#rail-here.is-studio .pp-row.chapter')];
      return rows.length >= 6 && rows.every((el) => el.getBoundingClientRect().width > 0);
    });

    const chapterOrder = () => p.evaluate(() => [...document.querySelectorAll('#rail-here .pp-row.chapter .pp-t')].map((el) => el.textContent.trim()));
    const dragRow = async (fromName, toName, below = false) => {
      const beforeOrder = await chapterOrder();
      const aLoc = p.locator('#rail-here .pp-row.chapter', { hasText: fromName });
      const bLoc = p.locator('#rail-here .pp-row.chapter', { hasText: toName });
      await aLoc.waitFor({ state: 'visible' });
      await aLoc.scrollIntoViewIfNeeded();
      const aBox = await aLoc.boundingBox();
      ok(aBox, `row ${fromName} visible`);
      await p.mouse.move(aBox.x + 40, aBox.y + aBox.height / 2);
      await p.mouse.down();
      await bLoc.scrollIntoViewIfNeeded();
      const bBox = await bLoc.boundingBox();
      ok(bBox, `row ${toName} visible`);
      await p.mouse.move(bBox.x + 40, below ? bBox.y + bBox.height - 3 : bBox.y + 3, { steps: 8 });
      await p.mouse.up();
      await within(async () => JSON.stringify(await chapterOrder()) !== JSON.stringify(beforeOrder), `drag ${fromName} -> ${toName} reorders list`);
      await settle(p);
    };
    const selectBetween = (fromNeedle, toNeedle) => p.evaluate(([aStr, bStr]) => {
      const v = AX.state.page.view, doc = v.state.doc.toString();
      const aPos = doc.indexOf(aStr), bPos = doc.indexOf(bStr) + bStr.length;
      v.dispatch({ selection: { anchor: aPos, head: bPos }, scrollIntoView: true });
      v.focus();
      return v.state.sliceDoc(Math.min(aPos, bPos), Math.max(aPos, bPos));
    }, [fromNeedle, toNeedle]);
    const selState = () => p.evaluate(() => {
      const v = AX.state.page.view, sel = v.state.selection.main;
      return {
        empty: sel.empty,
        text: v.state.sliceDoc(sel.from, sel.to),
        inEditor: Boolean(document.activeElement?.closest('.cm-content')),
        inList: Boolean(document.activeElement?.closest('#rail-here .pp-list')),
      };
    });

    // 1. One chapter: drag down & up keeps exact selection and returns focus to editor; Ctrl+Z keeps selection
    const oneSel = await selectBetween('Chapter 2 paragraph 1:', 'distinctive words for chapter 2 line 1.');
    await dragRow('Gamma', 'Delta', true);
    let st = await selState();
    equal([st.empty, st.text, st.inEditor], [false, oneSel, true], 'single-chapter selection kept after dragging another chapter down');
    await dragRow('Beta', 'Alpha', false);
    st = await selState();
    equal([st.empty, st.text, st.inEditor], [false, oneSel, true], 'single-chapter selection kept after dragging its own chapter up');
    await p.keyboard.press('Control+z');
    await p.keyboard.press('Control+z');
    await settle(p);
    st = await selState();
    equal([st.empty, st.text], [false, oneSel], 'Ctrl+Z keeps intact single-chapter selection');

    // 2. Two chapters across (Beta -> Gamma): drag Gamma below Delta (down) must collapse to caret; Delete must NOT empty Delta
    const deltaBefore = a.files()['04'];
    await selectBetween('Chapter 2 paragraph 1:', 'Chapter 3 paragraph 1:');
    await dragRow('Gamma', 'Delta', true);
    st = await selState();
    equal([st.empty, st.inEditor], [true, true], 'two-chapter drag down collapses broken selection to a caret');
    await p.keyboard.press('Delete');
    await settle(p);
    await p.keyboard.press('Control+s');
    await settle(p);
    equal(a.files()['04'], deltaBefore, 'Delta (never selected) stays completely untouched on disk after Delete');
    await p.keyboard.press('Control+z'); // undo Delete
    await p.keyboard.press('Control+z'); // undo drag -> caret must NOT resurrect broken multi-chapter selection
    await settle(p);
    equal((await selState()).empty, true, 'Ctrl+Z of a collapsed cross-chapter drag stays a caret');

    // 2b. Two chapters across, drag UP (Gamma -> Delta, drag Delta above Beta) collapses to caret
    await selectBetween('Chapter 3 paragraph 1:', 'Chapter 4 paragraph 1:');
    await dragRow('Delta', 'Beta', false);
    equal((await selState()).empty, true, 'two-chapter drag up collapses broken selection to a caret');
    await p.keyboard.press('Control+z');
    await settle(p);

    // 2c. Two chapters across, drag unrelated Alpha below Zeta: Beta & Gamma stay adjacent with identical words -> selection kept
    const twoKept = await selectBetween('Chapter 2 paragraph 1:', 'Chapter 3 paragraph 1:');
    await dragRow('Alpha', 'Zeta', true);
    st = await selState();
    equal([st.empty, st.text], [false, twoKept], 'moving unrelated chapter keeps exact cross-chapter selection');
    await p.keyboard.press('Control+z');
    await settle(p);

    // 3. Three chapters across (Beta -> Delta): drag Gamma below Epsilon (down) and Delta above Alpha (up) both collapse to caret
    await selectBetween('Chapter 2 paragraph 1:', 'Chapter 4 paragraph 1:');
    await dragRow('Gamma', 'Epsilon', true);
    equal((await selState()).empty, true, 'three-chapter drag down collapses broken selection to a caret');
    await p.keyboard.press('Control+z');
    await settle(p);

    await selectBetween('Chapter 3 paragraph 1:', 'Chapter 5 paragraph 1:');
    await dragRow('Epsilon', 'Beta', false);
    equal((await selState()).empty, true, 'three-chapter drag up collapses broken selection to a caret');
    await p.keyboard.press('Control+z');
    await settle(p);

    // 4. Drag starting in the chapter list keeps focus in the chapter list
    await p.locator('#rail-here .pp-list').focus();
    await dragRow('Beta', 'Gamma', true);
    st = await selState();
    equal([st.inList, st.inEditor], [true, false], 'drag begun in chapter list keeps focus in chapter list');
    await p.keyboard.press('Control+z');
    await settle(p);

    // 5. Structural reorder invariant in text.js holds for scene, heading, keyboard move, and external replace
    const invariantOk = await p.evaluate(async () => {
      const { EditorState, Transaction } = await import('/ui/vendor/codemirror/state.js');
      const { history, undo } = await import('/ui/vendor/codemirror/commands.js');
      const { join, manuscript, move, moveHeading, moveScene, orderOf, orderSelectionAfter, replace, section } = await import('/ui/studio/text.js');
      const order = orderOf({ chapters: [{ n: 1, title: 'One' }, { n: 2, title: 'Two' }, { n: 3, title: 'Three' }] });
      const texts = {
        '01': '## First\n\nAlpha line.\n\n## Second\n\nBeta line.\n\n***\n\nScene two text.',
        '02': 'Middle chapter text.',
        '03': 'Third chapter text.',
      };
      let st = EditorState.create({ doc: join(order, texts), extensions: [manuscript, history()] });
      // Selection across ch 1 and ch 2, then move ch 2 below ch 3 forcing bogus endpoints -> tidy collapses to caret
      const aPos = st.doc.toString().indexOf('Alpha line.'), bPos = st.doc.toString().indexOf('Middle chapter') + 6;
      st = st.update({ selection: { anchor: aPos, head: bPos } }).state;
      const mv = move(st, 1, 3);
      const afterMove = st.update({ ...mv, selection: { anchor: aPos, head: st.doc.length - 2 } }).state;
      if (!afterMove.selection.main.empty) return 'move did not collapse widened selection';
      // Undo of that move (which passes filter: false in CodeMirror) is caught by orderSelectionAfter (used in editor.js dispatchTransactions)
      let afterUndo = afterMove;
      undo({
        state: afterMove,
        dispatch(tr) {
          const safe = orderSelectionAfter(tr);
          afterUndo = safe ? tr.state.update({ selection: safe, annotations: Transaction.addToHistory.of(false) }).state : tr.state;
        },
      });
      if (!afterUndo.selection.main.empty) return 'undo of move resurrected selection';
      // Scene move and heading move collapse widened selection
      const s1 = section(st, 0);
      const scMv = moveScene(st, s1, 0, 1);
      const afterSc = st.update({ ...scMv, selection: { anchor: s1.body, head: s1.end } }).state;
      if (!afterSc.selection.main.empty) return 'moveScene did not collapse widened selection';
      const hdMv = moveHeading(st, s1, 0, 1);
      const afterHd = st.update({ ...hdMv, selection: { anchor: s1.body, head: s1.body + 30 } }).state;
      if (!afterHd.selection.main.empty) return 'moveHeading did not collapse widened selection';
      // External/agent replace reorders chapters -> selection becomes a caret
      const rep = replace(st, orderOf({ chapters: [{ n: 1, title: 'One' }, { n: 3, title: 'Three' }, { n: 2, title: 'Two' }] }), texts);
      const afterRep = st.update(rep).state;
      if (!afterRep.selection.main.empty) return 'replace left non-empty selection';
      return 'ok';
    });
    equal(invariantOk, 'ok', 'text.js order-change selection invariant holds across move, undo, scene, heading, and replace');
  }),
  () => check('emptying a whole unseen chapter by Delete or a typed letter names it and is undone by one Ctrl+Z even after reload', async () => {
    const chText = (n) => Array.from({ length: 14 }, (_, i) => `Chapter ${n} line ${i + 1}: the winter tide rose under the arch.`).join('\n\n');
    const a = await t.archive({
      title: 'Guard Novel',
      chapters: [
        { n: 1, title: 'Harbour', text: chText(1) },
        { n: 2, title: 'Sluice', text: chText(2) },
        { n: 3, title: 'Beacon', text: chText(3) },
      ],
    });
    const p = await open(a, `/${t.MS}/01`, await t.context({ viewport: { width: 1280, height: 800 } }));
    await here(p);
    const ch2Original = a.files()['02'];

    // 1. Delete emptying off-screen Chapter 2 ("Sluice") while viewing Chapter 1 -> names "Sluice", saved + reload + one Ctrl+Z brings it back
    await p.evaluate(() => {
      const v = AX.state.page.view, doc = v.state.doc.toString();
      const from = doc.indexOf('Chapter 1 line 1:');
      const to = doc.indexOf('Chapter 3 line 1:');
      v.dispatch({ selection: { anchor: from, head: to } });
      v.focus();
    });
    await p.keyboard.press('Delete');
    await p.waitForFunction(() => document.querySelector('.desk-host .read-status')?.textContent?.includes('Sluice'));
    await within(() => a.files()['02'].trim() === '', 'emptied chapter 2 saved to disk');
    await p.waitForTimeout(300);

    // Reload the page and press Ctrl+Z ONCE -> Sluice's words return on page and on disk
    await p.reload();
    await here(p);
    await p.evaluate(() => AX.state.page.view.focus());
    await p.keyboard.press('Control+z');
    await within(() => a.files()['02'].trim() === ch2Original.trim(), 'one Ctrl+Z after reload restores emptied chapter 2 from Delete');

    // 2. Typed letter emptying off-screen Chapter 2 ("Sluice") -> names "Sluice", reload + one Ctrl+Z brings it back
    await p.evaluate(() => {
      const v = AX.state.page.view, doc = v.state.doc.toString();
      const from = doc.indexOf('Chapter 1 line 1:');
      const to = doc.indexOf('Chapter 3 line 1:');
      v.dispatch({ selection: { anchor: from, head: to } });
      v.focus();
    });
    await p.keyboard.type('x');
    await p.waitForFunction(() => document.querySelector('.desk-host .read-status')?.textContent?.includes('Sluice'));
    await within(() => a.files()['02'].trim() === '', 'chapter 2 emptied by typed letter saved to disk');
    await p.waitForTimeout(300);

    await p.reload();
    await here(p);
    await p.evaluate(() => AX.state.page.view.focus());
    await p.keyboard.press('Control+z');
    await within(() => a.files()['02'].trim() === ch2Original.trim(), 'one Ctrl+Z after reload restores emptied chapter 2 from typed letter');
  }),
  () => check('undo and redo of a chapter move return the caret to prose, never a title, and land on the moved chapter when it had no place', async () => {
    const a = await t.archive({
      title: 'Parted Book',
      parts: [{ n: 1, title: 'Part One' }, { n: 2, title: 'Part Two' }],
      chapters: [
        { n: 1, part: 1, title: 'Alpha', text: 'Alpha line one.\n\nAlpha line two.' },
        { n: 2, part: 1, title: 'Beta', text: 'Beta line one.\n\nBeta line two.' },
        { n: 3, part: 2, title: 'Gamma', text: 'Gamma line one.\n\nGamma line two.' },
      ],
    });
    const p = await open(a, `/${t.MS}/02`, await t.context({ viewport: { width: 1280, height: 800 } }));
    await here(p);
    if (await p.evaluate(() => document.documentElement.dataset.railFolded === 'true')) await p.click('#rail-edge');
    await p.waitForFunction(() => {
      if (document.documentElement.dataset.railFolded === 'true') return false;
      const rows = [...document.querySelectorAll('#rail-here.is-studio .pp-row.chapter')];
      return rows.length >= 3 && rows.every((el) => el.getBoundingClientRect().width > 0);
    });
    await settle(p);

    const chapterOrder = () => p.evaluate(() => [...document.querySelectorAll('#rail-here .pp-row.chapter .pp-t')].map((el) => el.textContent.trim()));
    const dragRow = async (fromName, toName, below = false, wantOrder) => {
      const aLoc = p.locator('#rail-here .pp-row.chapter', { hasText: fromName });
      const bLoc = p.locator('#rail-here .pp-row.chapter', { hasText: toName });
      await aLoc.waitFor({ state: 'visible' });
      const aBox = await aLoc.boundingBox(), bBox = await bLoc.boundingBox();
      await p.mouse.move(aBox.x + 40, aBox.y + aBox.height / 2);
      await p.mouse.down();
      await p.mouse.move(bBox.x + 40, below ? bBox.y + bBox.height - 2 : bBox.y + 2, { steps: 8 });
      await p.mouse.up();
      await within(async () => (await chapterOrder()).join(',') === wantOrder, `order becomes ${wantOrder}`);
      await settle(p);
    };

    // Case 1: Caret in Beta's prose -> drag Beta below Gamma -> Ctrl+Z -> Ctrl+Y -> type
    await p.evaluate(() => {
      const v = AX.state.page.view, doc = v.state.doc.toString();
      const at = doc.indexOf('Beta line one.') + 'Beta line one.'.length;
      v.dispatch({ selection: { anchor: at } });
      v.focus();
    });
    await dragRow('Beta', 'Gamma', true, 'Alpha,Gamma,Beta');
    await p.keyboard.press('Control+z');
    await within(async () => (await chapterOrder()).join(',') === 'Alpha,Beta,Gamma', 'Ctrl+Z undoes move');
    await p.keyboard.press('Control+y');
    await within(async () => (await chapterOrder()).join(',') === 'Alpha,Gamma,Beta', 'Ctrl+Y redoes move');
    await p.keyboard.type(' Extra prose.');
    await p.keyboard.press('Control+s');
    const readMeta = () => JSON.parse(fs.readFileSync(path.join(a.at, 'manuscript.json'), 'utf8'));
    await within(() => a.files()['02'].includes('Beta line one. Extra prose.') && readMeta().chapters.map((x) => x.title).join(',') === 'Alpha,Gamma,Beta', 'typed words and reordered chapters saved to disk');
    const meta1 = readMeta();
    equal(meta1.parts.map((x) => x.title), ['Part One', 'Part Two'], 'Part Two title untouched on disk after redo + typing');
    equal(meta1.chapters.map((x) => x.title), ['Alpha', 'Gamma', 'Beta'], 'chapter order and titles intact on disk');

    // Case 2: Caret in Part One's title (no prose place) -> drag Beta above Alpha -> Ctrl+Z -> Ctrl+Y -> type -> first line of Beta
    await p.evaluate(async () => {
      const { sections } = await import('/ui/studio/text.js');
      const v = AX.state.page.view, p1 = sections(v.state).find((s) => s.kind === 'part' && s.n === 1);
      v.dispatch({ selection: { anchor: p1.head } });
      v.focus();
    });
    await dragRow('Beta', 'Alpha', false, 'Beta,Alpha,Gamma');
    await p.keyboard.press('Control+z');
    await within(async () => (await chapterOrder()).join(',') === 'Alpha,Gamma,Beta', 'Ctrl+Z undoes second move');
    await p.keyboard.press('Control+y');
    await within(async () => (await chapterOrder()).join(',') === 'Beta,Alpha,Gamma', 'Ctrl+Y redoes second move');
    await p.keyboard.type('Lead: ');
    await p.keyboard.press('Control+s');
    await within(() => a.files()['02'].startsWith('Lead: Beta line one.') && readMeta().chapters.map((x) => x.title).join(',') === 'Beta,Alpha,Gamma', 'when caret had no prose place, redo + typing lands on first line of moved chapter');
    const meta2 = readMeta();
    equal(meta2.parts.map((x) => x.title), ['Part One', 'Part Two'], 'no part title renamed when caret started in a title');
    equal(meta2.chapters.map((x) => x.title), ['Beta', 'Alpha', 'Gamma'], 'no chapter title renamed when caret started in a title');
  }),
  () => check('redo of a joined or a removed chapter leaves the page where that was done, not at the top of chapter 1', async () => {
    const names = ['Alpha', 'Beta', 'Gamma', 'Delta', 'Epsilon'];
    for (const word of ['Join', 'Remove']) {
      const a = await t.archive({ title: 'Five', chapters: names.map((title, i) => ({ n: i + 1, title, text: `${title} line one.\n\n${title} line two.` })) });
      const p = await open(a, `/${t.MS}/04`, await t.context({ viewport: { width: 1280, height: 800 } }));
      await here(p);
      const heads = () => p.evaluate(async () => { const { sections } = await import('/ui/studio/text.js'); return sections(AX.state.page.view.state).map((s) => s.title).join(); });
      await p.evaluate(() => { const v = AX.state.page.view, at = v.state.doc.toString().indexOf('Delta line two.'); v.dispatch({ selection: { anchor: at } }); v.focus(); });
      await p.keyboard.press('Alt+c'); await p.waitForSelector('.pp-list :focus, .pp-list:focus, .st-contents :focus', { timeout: 5000 }).catch(() => {});
      await p.keyboard.press('F2');
      await p.click(`.pp-acts button:has-text("${word}")`);
      await within(async () => (await heads()) === 'Alpha,Beta,Gamma,Epsilon', word);
      await p.keyboard.press('Escape'); await p.keyboard.press('Escape');
      await p.evaluate(() => AX.state.page.view.focus());
      await p.keyboard.press('Control+z'); await within(async () => (await heads()) === names.join(), word + ' undone');
      await p.keyboard.press('Control+y'); await within(async () => (await heads()) === 'Alpha,Beta,Gamma,Epsilon', word + ' redone');
      const stands = await p.evaluate(async () => { const { section, indexAt } = await import('/ui/studio/text.js'); const st = AX.state.page.view.state; return section(st, indexAt(st, st.selection.main.head)).title; });
      ok(['Gamma', 'Epsilon'].includes(stands), `${word} redone: the caret is beside what went, not in ${stands}`);
      await p.keyboard.type('Written here. '); await p.keyboard.press('Control+s');
      await within(() => Object.values(a.files()).some((x) => x.includes('Written here.')), 'the words are saved');
      ok(!a.files()['01'].includes('Written here.'), word + ' redone: nothing is written in chapter 1');
    }
  }),
  () => check('deleting from the middle of chapter 2 (leaving trailing blank lines) to the end of chapter 3 is undone by Ctrl+Z after reload', async () => {
    const chText = (n) => Array.from({ length: 10 }, (_, i) => `Chapter ${n} paragraph ${i + 1}: long steady sentences by the harbour wall.`).join('\n\n') + '\n';
    const a = await t.archive({
      title: 'Tide Ledger',
      chapters: [
        { n: 1, title: 'One', text: chText(1) },
        { n: 2, title: 'Two', text: chText(2) },
        { n: 3, title: 'Three', text: chText(3) },
      ],
    });
    const p = await open(a, `/${t.MS}/02`, await t.context({ viewport: { width: 1280, height: 800 } }));
    await here(p);
    const ch2Orig = a.files()['02'], ch3Orig = a.files()['03'];

    // Delete from the start of paragraph 3 in Chapter 2 (leaving "\n\n" at the end of Chapter 2) to the very end of Chapter 3
    await p.evaluate(async () => {
      const { sectionOf } = await import('/ui/studio/text.js');
      const v = AX.state.page.view, doc = v.state.doc.toString();
      const from = doc.indexOf('Chapter 2 paragraph 3:');
      const s3 = sectionOf(v.state, 'chapter', 3);
      v.dispatch({ selection: { anchor: from, head: s3.end } });
      v.focus();
    });
    await p.keyboard.press('Delete');
    await p.waitForFunction(() => document.querySelector('.desk-host .read-status')?.textContent?.includes('Three'));
    await within(() => a.files()['03'].trim() === '' && !a.files()['02'].includes('Chapter 2 paragraph 3:'), 'deletion across ch 2 and ch 3 saved to disk');
    await p.waitForTimeout(300);

    await p.reload();
    await here(p);
    await p.evaluate(() => AX.state.page.view.focus());
    await p.keyboard.press('Control+z');
    await within(() => a.files()['03'].trim() === ch3Orig.trim() && a.files()['02'].trim() === ch2Orig.trim(), 'Ctrl+Z after reload restores both chapter 2 tail and all of chapter 3 on disk');
  }),
  () => check('dragging a chapter while a panel is open and pressing Escape stays on the same passage by its words', async () => {
    const chText = (n) => Array.from({ length: 18 }, (_, i) => `Chapter ${n} passage ${i + 1}: distinctive line for anchor check ${n}-${i + 1}.`).join('\n\n');
    const a = await t.archive({
      title: 'Anchored Novel',
      chapters: [
        { n: 1, title: 'First', text: chText(1) },
        { n: 2, title: 'Second', text: chText(2) },
        { n: 3, title: 'Third', text: chText(3) },
        { n: 4, title: 'Fourth', text: chText(4) },
      ],
    });
    const topVisibleLine = (page) => page.evaluate(() => {
      const v = AX.state.page.view, r = v.scrollDOM.getBoundingClientRect();
      const pos = v.posAtCoords({ x: r.left + r.width / 2, y: r.top + 16 }, false);
      return pos != null ? v.state.doc.lineAt(pos).text : '';
    });

    // 1. Cover panel (People) open + drag Fourth above Third in left rail + Escape
    const p = await open(a, `/${t.MS}/03`, await t.context({ viewport: { width: 1280, height: 800 } }));
    await here(p);
    if (await p.evaluate(() => document.documentElement.dataset.railFolded === 'true')) await p.click('#rail-edge');
    await p.waitForFunction(() => document.documentElement.dataset.railFolded !== 'true' && document.querySelectorAll('#rail-here.is-studio .pp-row.chapter').length >= 4);
    await p.evaluate(() => {
      const v = AX.state.page.view, idx = v.state.doc.toString().indexOf('Chapter 3 passage 6:');
      v.dispatch({ selection: { anchor: idx } });
      const top = v.lineBlockAt(idx).top;
      v.scrollDOM.scrollTop = top;
    });
    await p.waitForTimeout(150);
    const beforeLine = await topVisibleLine(p);
    ok(beforeLine.includes('Chapter 3 passage'), `started on Chapter 3 passage (got "${beforeLine}")`);

    await p.keyboard.press('Alt+o');
    await p.waitForSelector('.people-page:not([hidden])');
    const aBox = await p.locator('#rail-here .pp-row.chapter', { hasText: 'Fourth' }).boundingBox();
    const bBox = await p.locator('#rail-here .pp-row.chapter', { hasText: 'Third' }).boundingBox();
    await p.mouse.move(aBox.x + 40, aBox.y + aBox.height / 2);
    await p.mouse.down();
    await p.mouse.move(bBox.x + 40, bBox.y + 3, { steps: 8 });
    await p.mouse.up();
    await p.keyboard.press('Control+s');
    await within(() => {
      const meta = JSON.parse(fs.readFileSync(path.join(a.at, 'manuscript.json'), 'utf8'));
      return meta.chapters.map((c) => c.title).join(',') === 'First,Second,Fourth,Third';
    }, 'reordered chapters persisted to manuscript.json');

    await p.keyboard.press('Escape');
    await p.waitForFunction(() => document.querySelector('.people-page')?.hidden !== false);
    await p.waitForTimeout(150);
    const afterPeopleEsc = await topVisibleLine(p);
    equal(afterPeopleEsc, beforeLine, 'closing People after dragging a chapter keeps the exact passage visible');

    // 2. Overlay Contents (?nav=top) open + drag Third above Fourth + Escape
    const pTop = t.watch(await (await t.context({ viewport: { width: 1280, height: 800 } })).newPage());
    await pTop.goto(`${a.base}/ui/index.html?theme=mordant&nohint&nav=top#studio/${t.MS}/03`, { timeout: 45000 });
    await pTop.waitForFunction(() => document.querySelector('.writing-page .cm-content'));
    await pTop.evaluate(() => document.fonts.ready);
    await here(pTop);
    await pTop.evaluate(() => {
      const v = AX.state.page.view, idx = v.state.doc.toString().indexOf('Chapter 3 passage 6:');
      v.dispatch({ selection: { anchor: idx } });
      v.scrollDOM.scrollTop = v.lineBlockAt(idx).top;
    });
    await pTop.waitForTimeout(150);
    const beforeTopLine = await topVisibleLine(pTop);
    await pTop.keyboard.press('Alt+c');
    await pTop.waitForSelector('.desk-panel.pp-toc:not([hidden])');
    const cBox = await pTop.locator('.desk-panel.pp-toc .pp-row.chapter', { hasText: 'Third' }).boundingBox();
    const dBox = await pTop.locator('.desk-panel.pp-toc .pp-row.chapter', { hasText: 'Fourth' }).boundingBox();
    await pTop.mouse.move(cBox.x + 40, cBox.y + cBox.height / 2);
    await pTop.mouse.down();
    await pTop.mouse.move(dBox.x + 40, dBox.y + 3, { steps: 8 });
    await pTop.mouse.up();
    await settle(pTop);
    await pTop.keyboard.press('Escape');
    await pTop.waitForFunction(() => document.querySelector('.desk-panel.pp-toc')?.hidden !== false);
    await pTop.waitForTimeout(150);
    const afterTocEsc = await topVisibleLine(pTop);
    equal(afterTocEsc, beforeTopLine, 'closing overlay Contents after dragging a chapter keeps the exact passage visible');
  }),
]);
