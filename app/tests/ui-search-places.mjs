#!/usr/bin/env node
// Search: what you marked, words far down in a paragraph, a name that finds nothing, books found by their titles, what you were in last, and the line of
// the whole book above a passage.
import { authenticateContext, createSampleEpub, importEpubApi, waitForCondition } from './ui-harness.mjs';
import { ok, searchSuite } from './helpers/search.mjs';

await searchSuite(async ({ check, srv, browser, page, pageErrors, post, book, rows, type, seen, found }) => {
  await check('what you marked or noted in any book stands under Marked, with its book and chapter, and opens there', async () => {
    const made = await importEpubApi(srv.baseUrl, createSampleEpub({ title: 'The Cordwainers', author: 'Ann Last', chapters: [{ title: 'Awls', body: ['First a plain paragraph.', 'The tumblers of the lock were filed by hand.'] }, { title: 'Lasts', body: ['Another one.'] }] }), 'cord.epub');
    const textId = made.texts[0], chapter = await (await fetch(srv.baseUrl + '/api/texts/' + textId, { headers: srv.headers })).json(), block = (chapter.text || chapter).blocks.find((b) => b.text.includes('tumblers'));
    const start = block.text.indexOf('tumblers'), { annotation } = await post('/api/annotations', { textId, block: block.id, start, end: start + 'tumblers of the lock'.length, quote: 'tumblers of the lock', kind: 'mark' });
    const beside = block.text.indexOf('filed by hand');
    await post('/api/annotations', { textId, block: block.id, start: beside, end: beside + 'filed by hand'.length, quote: 'filed by hand', kind: 'note', note: 'Ask the locksmith.' });
    await page.goto(`${srv.baseUrl}/ui/index.html?theme=mordant&light=day&nohint#library`, { waitUntil: 'load' }); await page.reload({ waitUntil: 'load' }); await page.waitForSelector('.page.library');
    const under = () => page.locator('#finder .fi-list > :is(.fi-group,.fi-hit)').evaluateAll((all) => { let head = ''; return all.flatMap((el) => (el.className === 'fi-group' ? ((head = el.textContent), []) : [head + ' | ' + el.innerText.replace(/\s+/g, ' ').trim()])); });
    await type('tumblers'); const found = await under(), mine = found.findIndex((r) => r.startsWith('Marked | tumblers of the lock The Cordwainers, Awls'));
    ok(mine >= 0, found.join(' / '));
    ok(!found.some((r) => r.startsWith('In books | ')), 'the passage comes again under In books: ' + found.join(' / '));
    await page.locator('#finder .fi-list').getByText(/^In books/).click(); ok((await rows()).some((r) => /tumblers of the lock were.*The Cordwainers, Awls/.test(r)), 'it is gone from In books when you ask for those alone: ' + (await rows()).join(' / '));
    await page.locator('#finder .fi-list').getByText('Everything').click();
    await waitForCondition(async () => (await page.locator('.fi-see mark.hl').count()) === 1 && /tumblers of the lock were filed/.test(await seen()), 'it is not shown in its paragraph, painted');
    ok((await page.locator('.fi-see mark.hl').innerText()) === 'tumblers of the lock', 'other words are painted');
    ok(!(await under().then(async () => { await type('cordwainers'); return under(); })).some((r) => r.startsWith('Marked | ')), 'a book’s title brings its marks');
    await type('tumblers'); await page.keyboard.press('Enter');
    await page.waitForSelector(`.book mark.hl[data-a~="${annotation.id}"]`);
    ok((await page.evaluate(() => location.hash)).startsWith('#reader/' + textId), await page.evaluate(() => location.hash));
    await type('locksmith');
    ok((await under()).some((r) => r.startsWith('Marked | Ask the locksmith. Your note, The Cordwainers, Awls')), 'your note in the margin is not found: ' + (await under()).join(' / '));
    await waitForCondition(async () => /Ask the locksmith\.\s+The tumblers of the lock were filed by hand/.test(await seen()), 'your note does not stand over the words: ' + (await seen()));
  });
  await check('words far down in a long paragraph stand in sight beside the list, and the list stays where it is', async () => {
    const wall = 'Rope lay coiled along the loft and nobody moved it. '.repeat(60), said = `${wall}There the bollard stood, and the gulls had it. ${'Tar was boiled below the loft on Fridays. '.repeat(60)}`;
    const made = await importEpubApi(srv.baseUrl, createSampleEpub({ title: 'The Chandlers', author: 'Ann Last', chapters: [{ title: 'Lofts', body: ['Before it.', said] }, { title: 'Yards', body: ['Another one.'] }] }), 'chand.epub');
    const textId = made.texts[0], chapter = await (await fetch(srv.baseUrl + '/api/texts/' + textId, { headers: srv.headers })).json(), block = (chapter.text || chapter).blocks.find((b) => b.text.includes('bollard')), start = block.text.indexOf('the bollard stood');
    await post('/api/annotations', { textId, block: block.id, start, end: start + 'the bollard stood'.length, quote: 'the bollard stood', kind: 'mark' });
    await post('/api/annotations', { textId, block: block.id, start: 0, end: wall.length + 60, quote: block.text.slice(0, wall.length + 60), kind: 'note', note: 'All of this, up to the seabirds.' });
    await post('/api/notes/file', { path: 'Coast/Fender.md', content: `${'Straw and old net were sewn into a bag. '.repeat(70)}The fender hung from it. ${'It was wet by noon. '.repeat(60)}\n\nAnd ==so on==.\n` }); await post('/api/notes/file', { path: 'Coast/Hawser.md', content: `==${'It was laid in three strands on the long walk. '.repeat(70)}The hawser was new. ${'It held all winter. '.repeat(60).trim()}==\n` });
    await page.goto(`${srv.baseUrl}/ui/index.html?theme=mordant&light=day&nohint#library`, { waitUntil: 'load' }); await page.reload({ waitUntil: 'load' }); await page.waitForSelector('.page.library');
    const out = (what) => page.evaluate((what) => { const m = [...document.querySelectorAll('.fi-see mark')].filter((x) => x.textContent.includes(what)).sort((a, b) => a.textContent.length - b.textContent.length)[0], a = m?.getClientRects()[0], b = document.querySelector('.fi-see').getBoundingClientRect(); return !a ? 'not marked' : a.top < b.top || a.bottom > b.bottom ? `${Math.round(a.top)} to ${Math.round(a.bottom)}, seen from ${Math.round(b.top)} to ${Math.round(b.bottom)}` : ''; }, what), at = (what) => page.locator(what).evaluate((el) => Math.round(el.scrollTop));
    for (const size of [{ width: 1280, height: 800 }, { width: 700, height: 660 }]) {
      await page.setViewportSize(size); const wide = size.width > 760, name = size.width + ' wide: ';
      await type('bollard'); await page.locator('#finder .fi-hit', { hasText: 'the bollard stood' }).filter({ hasNotText: 'There' }).first().hover(); await waitForCondition(async () => /…\s?Rope[^]*nobody moved it\. There the bollard stood, and the gulls/.test(await seen()), 'x').catch(async () => { throw new Error(name + 'the mark is not shown in its paragraph: ' + (await rows()).join(' / ').slice(0, 600) + ' || ' + (await seen()).slice(0, 500)); }); ok(!await out('the bollard stood'), name + 'the mark is out of sight: ' + await out('the bollard stood'));
      if (wide) ok(await at('.fi-see') === 0, 'its name and Open went out of sight for it');
      await type('gulls'); await waitForCondition(async () => !await out('gulls'), name + 'a word far down in what you marked is out of sight'); ok(await at('.fi-list') === 0, name + 'the list moved');
      await type('fender'); await page.waitForSelector('.fi-note mark'); await waitForCondition(async () => !await out('fender'), name + 'a word far down in a note is out of sight'); ok(await at('.fi-see') > 200, name + 'it was not brought there');
      await type('hawser'); await page.waitForFunction(() => [...document.querySelectorAll('.fi-note mark mark')].some((m) => /hawser/i.test(m.textContent))); await waitForCondition(async () => !await out('hawser'), name + 'a word far down in what is marked in a note is out of sight');
    }
    await page.locator('.fi-see').evaluate((el) => { el.scrollTop = 30; }); await page.evaluate(async () => (await import('/ui/js/archive.js')).refresh()); await page.waitForFunction(() => document.querySelector('.fi-list').getAttribute('aria-busy') === 'false'); await page.waitForTimeout(400); ok(await at('.fi-see') === 30, 'where you moved in it yourself does not stay: ' + await at('.fi-see'));
    await page.setViewportSize({ width: 1280, height: 800 });
  });
  await check('a name that finds nothing becomes a note with Enter', async () => {
    await type('Kelp: drying/racks');
    await page.keyboard.press('Enter'); await page.waitForSelector('.ns-title');
    await waitForCondition(async () => (await page.locator('.ns-title').inputValue()) === 'Kelp drying racks', 'it is not open');
    ok((await page.evaluate(() => location.hash)) === '#human-memory/n/Kelp%20drying%20racks.md', await page.evaluate(() => location.hash));
    ok((await type('kelp drying'))[0].startsWith('Kelp drying racks'), 'it is not found: ' + (await rows()).join(' / '));
    ok((await type('Tern ledger.md')).some((r) => /^Tern ledger$/m.test(r.trim())), 'the name would end .md.md: ' + (await rows()).join(' / '));
    await page.keyboard.press('Escape');
  });
  await check('a book found by its title stands once, not chapter by chapter', async () => {
    await importEpubApi(srv.baseUrl, createSampleEpub({ title: 'Quernstones', author: 'Ida Mill', chapters: Array.from({ length: 12 }, (_, i) => ({ title: i ? 'Part ' + (i + 1) : 'QUERNSTONES', body: [i === 3 ? 'A quernstones story is told here.' : 'Grain and water.'] })) }), 'quern.epub');
    await page.goto(`${srv.baseUrl}/ui/index.html?theme=mordant&light=day&nohint#library`, { waitUntil: 'load' }); await page.reload(); // the same address: ask again for the books
    await page.waitForSelector('.page.library');
    const got = await type('quernstones');
    ok(got.filter((r) => /Quernstones/.test(r)).length === 2 && /^Quernstones Ida Mill/.test(got[0]), 'not the book and the one passage that says it: ' + got.join(' / '));
    ok(got.some((r) => /story is told/.test(r)), 'the passage that says it is gone: ' + got.join(' / '));
    ok(await page.locator('.fi-hit:has(.fi-line) .fi-under mark').count() === 0 && await page.locator('.fi-hit .fi-line mark').count() > 0, 'the book’s name lights up under its passage');
    await page.keyboard.press('Escape');
  });
  await check('a title with a common word in it does not bring the book’s chapters', async () => {
    const chapters = [{ title: 'Out of the Tide', body: ['Some of the water.'] }, { title: 'Brine', body: ['Some of it, and the rest.'] }, { title: 'Ebb', body: ['The salt is heavier.'] }, { title: 'Spring', body: ['What a weight it was.'] }];
    const { work } = await importEpubApi(srv.baseUrl, createSampleEpub({ title: 'The Weight of Salt', author: 'Ida Mill', chapters }), 'salt.epub');
    await page.goto(`${srv.baseUrl}/ui/index.html?theme=mordant&light=day&nohint#library`, { waitUntil: 'load' }); await page.reload(); // the same address: ask again for the books
    await page.waitForSelector('.page.library');
    const got = await type('the weight of salt');
    ok(got[0].startsWith('The Weight of Salt') && ['salt is heavier', 'What a weight'].every((w) => got.some((r) => r.includes(w))), 'not the book and the passages that say a word of its name: ' + got.join(' / '));
    ok(!got.some((r) => /Out of the Tide|Some of/.test(r)), 'chapters came for a common word: ' + got.join(' / '));
    // The words need not stand together, nor in order, and within the one book its name hides nothing.
    ok((await type('salt weight')).some((r) => r.includes('salt is heavier')), 'the passage is gone without its common word: ' + (await rows()).join(' / '));
    const within = await (await fetch(srv.baseUrl + '/api/search?kind=passage&q=of&workId=' + work.id, { headers: srv.headers })).json();
    ok(within.hits.some((h) => h.subtitle === 'Out of the Tide'), 'a search kept to one book lost a chapter: ' + JSON.stringify(within.hits.map((h) => h.subtitle)));
    await page.keyboard.press('Escape');
  });
  await check('the notes you were in last are offered before you type and after [[, and a slip still finds them', async () => {
    await post('/api/notes/file', { path: 'Last/Low water.md', content: 'The slip is bare.\n' });
    await post('/api/notes/file', { path: 'Last/Kedging.md', content: 'An anchor laid out ahead.\n' });
    const open = async (name) => { await page.evaluate((n) => { location.hash = '#human-memory/n/Last/' + n + '.md'; }, encodeURIComponent(name)); await waitForCondition(async () => (await page.locator('.ns-title').inputValue().catch(() => '')) === name, name + ' does not open'); };
    const draft = await page.evaluate(() => ALEXANDRIA.manuscripts.find(m => m.title === 'Field Notes on Ice').id);
    const put = await fetch(srv.baseUrl + '/api/manuscripts/' + draft + '/chapters/1', { method: 'PUT', headers: { 'Content-Type': 'application/json', ...srv.headers }, body: JSON.stringify({ title: 'Ice', text: 'The snow fell.' }) });
    ok(put.ok, 'could not write the chapter');
    await page.reload(); await page.waitForSelector('.page.library');
    await page.evaluate(id => { location.hash = '#studio/' + id; }, draft); await page.waitForSelector('.cm-content');
    await open('Low water');
    await page.evaluate((id) => { location.hash = '#reader/' + id; }, book.texts[0]); await page.waitForSelector('.book');
    await open('Kedging');
    await page.evaluate(() => { location.hash = '#library'; }); await page.waitForSelector('.page.library');
    await type(''); await waitForCondition(async () => (await rows())[0]?.startsWith('Kedging'), 'the last note is not offered');
    ok((await rows()).length === 3 && await page.locator('.fi-see').isVisible(), 'three pages and a preview on opening');
    ok((await rows())[0].startsWith('Kedging'), 'the last one is not where Enter goes: ' + (await rows()).join(' / '));
    ok((await type('lwo watr')).some((r) => /^Low water/.test(r)), 'a slip loses it: ' + (await rows()).join(' / '));
    // Another day, in another window: nothing is behind you, and they are still offered.
    const later = await browser.newPage({ viewport: { width: 1280, height: 800 } }); await authenticateContext(later.context(), srv); later.on('pageerror', (e) => pageErrors.push(e.message));
    await later.goto(`${srv.baseUrl}/ui/index.html?theme=mordant&light=day&nohint#library`, { waitUntil: 'load' }); await later.waitForSelector('.page.library'); await later.keyboard.press('Control+k');
    await later.waitForFunction(() => [...document.querySelectorAll('#finder .fi-name')].some((n) => n.textContent === 'Kedging'));
    const offered = await later.locator('#finder .fi-hit').evaluateAll((all) => all.map((r) => r.innerText.replace(/\s+/g, ' ').trim()));
    ok(offered[0].startsWith('Kedging Last') && /^The Northern Soundings/.test(offered[1]) && offered.length === 3 && /Field Notes on Ice/.test(offered[2]), 'not the note, the book and your chapter as you left them: ' + offered.join(' / '));
    await later.keyboard.press('ArrowDown');
    await later.waitForSelector('.fi-resume + .fi-text:not(:empty)');
    await later.waitForSelector('.fi-strand > svg');
    await later.setViewportSize({ width: 1500, height: 900 });
    await later.waitForFunction(() => document.querySelectorAll('.fi-strand > svg').length === 1 && document.querySelector('.fi-resume .whole-at svg'));
    ok(await later.locator('.fi-go .primary').innerText() === 'Read', 'the selected book is ready to read');
    await later.keyboard.press('ArrowDown');
    await later.waitForSelector('.fi-resume + .mk-you:has-text("The snow fell.")');
    ok(await later.locator('.fi-go .primary').innerText() === 'Write', 'the selected chapter is ready to write');
    await later.keyboard.press('F2');
    await later.locator('.fi-hit', { hasText: 'Low water' }).first().waitFor();
    await later.close();
    await page.keyboard.press('Escape');
    await open('Kedging');
    await page.locator('.ns .sheet > *').last().click(); await page.locator('.ns textarea:not(.ns-title)').press('End'); await page.keyboard.type(' [[');
    await page.waitForSelector('.sheet-links button');
    ok((await page.locator('.sheet-links button').first().innerText()).startsWith('Low water'), 'the note you were in is not first after [[: ' + (await page.locator('.sheet-links').innerText()));
    await page.keyboard.press('Escape'); await page.evaluate(() => { location.hash = '#library'; }); await page.waitForSelector('.page.library');
    // An address typed by hand that cannot be decoded leaves Search working.
    await page.evaluate(() => { location.hash = '#human-memory/n/100%.md'; }); await page.evaluate(() => { location.hash = '#library'; }); await page.waitForSelector('.page.library');
    ok((await type('kedging')).some((r) => /^Kedging/.test(r)), 'Search is dead after a bare %: ' + (await rows()).join(' / '));
    await page.keyboard.press('Escape');
    // However many notes came after, the last book and chapter keep their places.
    for (let i = 1; i <= 10; i++) await post('/api/notes/file', { path: `Last/Post ${i}.md`, content: 'Read.\n' });
    await page.evaluate(async () => { const { wasIn } = await import('/ui/js/mind/folders.js'); for (let i = 1; i <= 10; i++) wasIn(`Last/Post ${i}.md`); });
    await waitForCondition(async () => (await (await fetch(srv.baseUrl + '/api/state', { headers: srv.headers })).json()).state.lately?.[0] === 'Last/Post 10.md', 'what you were in is not saved'); // a window opened before that cannot know it
    const after = await browser.newPage({ viewport: { width: 1280, height: 800 } }); await authenticateContext(after.context(), srv); after.on('pageerror', (e) => pageErrors.push(e.message));
    await after.goto(`${srv.baseUrl}/ui/index.html?theme=mordant&light=day&nohint#library`, { waitUntil: 'load' }); await after.waitForSelector('.page.library'); await after.keyboard.press('Control+k');
    await after.waitForFunction(() => [...document.querySelectorAll('#finder .fi-name')].some((n) => n.textContent === 'Post 10'));
    const still = await after.locator('#finder .fi-hit').evaluateAll((all) => all.map((r) => r.innerText.replace(/\s+/g, ' ').trim()));
    ok(still.some((r) => /^The Northern Soundings/.test(r)) && still.some((r) => /Field Notes on Ice/.test(r)) && still.length === 3 && still[0].startsWith('Post 10 Last'), 'the book or the chapter was pushed out: ' + still.join(' / '));
    await after.close();
    // A book's own address is not a chapter's: its words are not asked for under that name.
    const missed = []; page.on('response', (r) => { if (r.url().includes('/api/texts/') && r.status() === 404) missed.push(r.url()); });
    await page.evaluate((id) => { location.hash = '#reader/' + id; }, book.work.id); await page.waitForSelector('.book'); await page.waitForTimeout(500);
    ok(!missed.length, 'asked for a chapter by a book’s name: ' + missed.join(' '));
  });
  await check('the whole book stands above the passage as one line: the arrows go along it from place to place, and Enter goes there', async () => {
    const tide = await importEpubApi(srv.baseUrl, createSampleEpub({ title: 'Tide Tables', author: 'Ada Wick', chapters: [{ title: 'Slack', body: Array(6).fill('Nothing moved on the water all that day.') }, { title: 'Flood', body: ['The wherry came in.', ...Array(5).fill('Fog lay over the bar.'), 'The wherry left again before noon.'] }, { title: 'Ebb', body: ['Grey morning.', 'They saw a wherry aground.'] }] }), 'tide.epub');
    const anew = async () => { await page.goto(`${srv.baseUrl}/ui/index.html?theme=mordant&light=day&nohint#library`, { waitUntil: 'load' }); await page.reload(); await page.waitForSelector('.page.library'); }; await anew(); // the same address: ask again for the books
    await waitForCondition(async () => (await type('wherry')).filter((r) => /Tide Tables/.test(r)).length === 2, 'its two chapters are not found');
    const line = page.locator('.fi-see .whole-book'), says = (k) => line.getAttribute('aria-' + k), chapter = () => page.locator('.fi-title').innerText(), row = () => page.locator('.fi-hit[aria-selected=true]').innerText();
    await page.waitForSelector('.whole-here path'); ok(await says('valuemax') === '3' && await says('label') === 'wherry in Tide Tables', `${await says('valuemax')}, ${await says('label')}`);
    await type('lantrn'); ok(await page.locator('.fi-instead span').textContent() === 'lantern', 'a letter missed is not put right'); for (let i = 0; i < 24 && !await line.count(); i++) { await page.keyboard.press('ArrowDown'); await page.waitForTimeout(200); } ok(await line.count() && /^lantern in /.test(await says('label')) && Number(await says('valuemax')) > 0, 'a letter missed takes the line away, or it shows what you typed'); await type('wherry'); await page.waitForSelector('.whole-here path');
    await line.focus(); await page.keyboard.press('Home'); await waitForCondition(async () => /came in/.test(await seen()), 'not the first place'); ok(await says('valuetext') === 'Flood, 1 of 3', await says('valuetext'));
    await page.keyboard.press('ArrowRight'); await waitForCondition(async () => await says('valuenow') === '2' && await page.locator('.fi-text').first().innerText().then((t) => /left again/.test(t)), 'the second is not the next: ' + await seen());
    ok(await line.evaluate((e) => e === document.activeElement), 'the keyboard has left the line');
    await page.keyboard.press('ArrowRight'); await waitForCondition(async () => await chapter() === 'Ebb', 'not on to the next chapter'); ok(/Ebb/.test(await row()), 'the list is still at ' + await row());
    const at = await page.evaluate(() => { const m = document.querySelector('.whole-at').getBoundingClientRect(), w = document.querySelector('.whole-book').getBoundingClientRect(); return (m.left - w.left) / w.width; }); ok(at > .7 && at < 1, 'marked at ' + at);
    await page.keyboard.press('Enter'); await page.waitForSelector('#finder', { state: 'hidden' }); ok(await page.evaluate(() => location.hash) === `#reader/${tide.texts[2]}?at=${tide.texts[2]}:2`, await page.evaluate(() => location.hash));
    // In what you write it is the same, and nothing stands above what is in no book.
    await post('/api/drafts/import', { title: 'Ferrymen', kind: 'novel', chapters: [['Oars', 'He had one skiff.\n\nIt rained.\n\nThe skiff was gone.'], ['Tar', 'A skiff smells of it.\n\nSo do hands.'], ['Rope', 'No skiff without it.\n\nNor a bell.']].map(([title, text]) => ({ title, text })) });
    await anew(); await waitForCondition(async () => (await type('skiff')).some((r) => /Oars, Ferrymen/.test(r)), 'the draft is not found'); await page.waitForSelector('.whole-here path'); ok(await says('valuemax') === '4', 'in the draft: ' + await says('valuemax'));
    await line.focus(); await page.keyboard.press('Home'); // its chapters each begin with paragraph 0
    for (const [i, words] of [/^He had one/, /^The skiff was gone/, /^A skiff smells/, /^No skiff without/].entries()) { if (i) await page.keyboard.press('ArrowRight'); await waitForCondition(async () => words.test(await page.locator('.fi-text').first().innerText()) && await says('valuenow') === String(i + 1), `not its place ${i + 1}: ${await says('valuetext')}, ${await seen()}`); }
    const drawing = () => page.locator('.whole-own').innerHTML(), before = await drawing(); await page.keyboard.press('Escape'); await page.waitForSelector('#finder', { state: 'hidden' }); await page.evaluate(async () => (await import('/ui/js/themes.js')).setTheme('tacet')); await page.keyboard.press('Control+k'); await page.waitForSelector('.whole-here path', { state: 'attached' }); /* a stave has no height */ ok(await drawing() !== before, 'another theme shows the line of the last one'); await page.evaluate(async () => (await import('/ui/js/themes.js')).setTheme('mordant'));
    // Down the list from the line, to what is in no book: the keyboard is where you type again. Another theme meanwhile, and the line is in its hand when you are back.
    await post('/api/notes/file', { path: 'Coast/Slip.md', content: 'A skiff lies there.\n' }); await waitForCondition(async () => { await type('slip'); return (await type('skiff')).some((r) => /\bSlip\b/.test(r)); }, 'the note is not found');
    const all = await rows(), piece = all.findIndex((r) => /Ferrymen/.test(r)), slip = all.findIndex((r) => /\bSlip\b/.test(r)), go = async (n) => { for (let i = 0; i < Math.abs(n); i++) await page.keyboard.press(n > 0 ? 'ArrowDown' : 'ArrowUp'); };
    await go(piece); await page.waitForSelector('.whole-here path'); const mine = await drawing(); await line.focus(); await go(slip - piece); await waitForCondition(async () => /\bSlip\b/.test(await row()) && !await line.count(), 'not down to the note: ' + await row());
    ok(await page.evaluate(() => document.activeElement.matches('#finder input')), 'the keyboard is lost: ' + await page.evaluate(() => document.activeElement.tagName));
    await page.evaluate(async () => (await import('/ui/js/themes.js')).setTheme('tacet')); await go(piece - slip); await page.waitForSelector('.whole-here path', { state: 'attached' }); ok(await drawing() !== mine, 'back at the book, its line is the last theme’s'); await page.evaluate(async () => (await import('/ui/js/themes.js')).setTheme('mordant'));
    // Back at the first place in a chapter, it stands at the top, however far you had read at the second.
    await post('/api/drafts/import', { title: 'Reefs', kind: 'novel', chapters: [{ title: 'Skerry', text: ['The skerry was bare.', ...Array(9).fill('Birds came and went over the grey water all that morning.'), 'They named the skerry later.', ...Array.from({ length: 14 }, (_, i) => `On day ${i + 1} the skerry was hidden again. ${'Nobody had been there, and nobody went there for a long time after that. '.repeat(4)}`)].join('\n\n') }] });
    await anew(); await waitForCondition(async () => (await type('skerry')).some((r) => /Reefs/.test(r)), 'the long chapter is not found'); await page.waitForSelector('.whole-here path'); await line.focus(); await page.keyboard.press('Home'); await page.keyboard.press('ArrowRight');
    await waitForCondition(async () => /^They named/.test(await page.locator('.fi-text').first().innerText()), 'not at the second'); await page.evaluate(() => { document.querySelector('.fi-see').scrollTop = 240; }); ok(await page.evaluate(() => document.querySelector('.fi-see').scrollTop) > 100, 'too short to scroll');
    await page.keyboard.press('ArrowLeft'); await waitForCondition(async () => /^The skerry was/.test(await page.locator('.fi-text').first().innerText()), 'not back at the first'); ok(await page.evaluate(() => document.querySelector('.fi-see').scrollTop) < 2, 'it is still scrolled');
    // An agent's name is read on the page in every theme.
    const faint = await page.evaluate(async () => {
      const { themeOrder, wear } = await import('/ui/js/themes.js'), { theme, light } = document.documentElement.dataset, see = document.querySelector('.fi-see'), out = [], c = document.createElement('canvas').getContext('2d', { willReadFrequently: true });
      const lum = (color) => { c.fillStyle = '#000'; c.fillStyle = color; c.fillRect(0, 0, 1, 1); const [r, g, b] = [...c.getImageData(0, 0, 1, 1).data].map((x) => (x / 255 <= .03928 ? x / 255 / 12.92 : ((x / 255 + .055) / 1.055) ** 2.4)); return .2126 * r + .7152 * g + .0722 * b; };
      const under = (el) => { for (; el; el = el.parentElement) { const { backgroundColor: b } = getComputedStyle(el); if (!/, 0\)$|transparent/.test(b)) return b; } return '#fff'; };
      for (const id of themeOrder) for (const l of ['day', 'night']) { wear(id, l); for (const agent of ['claude', 'codex', 'antigravity']) { const t = document.createElement('h2'); t.className = 'fi-title voice'; t.dataset.agent = agent; t.textContent = 'Tides'; see.append(t); const [a, b] = [lum(getComputedStyle(t).color), lum(under(see))].sort((x, y) => y - x), r = (a + .05) / (b + .05); t.remove(); if (r < 3) out.push([id, l, agent, r.toFixed(2)].join(' ')); } }
      wear(theme, light); return out;
    }); ok(!faint.length, 'too faint: ' + faint.join(', '));
    const own = await page.evaluate(() => ['duo-spread', 'desk-beside', 'near'].filter((c) => { const e = document.createElement('div'); e.className = c + ' whole'; e.append('x'); document.body.append(e); const sheet = [...document.styleSheets].find((s) => /search\.css/.test(s.href)), of = () => { const s = getComputedStyle(e); return [s.position, s.height, s.cursor].join(); }, there = of(); sheet.disabled = true; const without = of(); sheet.disabled = false; e.remove(); return there !== without; })); ok(!own.length, 'Search dresses what is not its own: ' + own);
    await type('harbourmaster'); await waitForCondition(async () => /spoke of lanterns/.test(await seen()), 'the note is not shown'); ok(!await line.count(), 'a line over a note'); await page.keyboard.press('Escape');
  });
});
