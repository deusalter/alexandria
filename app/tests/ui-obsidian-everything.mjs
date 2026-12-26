#!/usr/bin/env node
// UI test: a vault with one of everything Obsidian shows is moved in, and what stands in it is read as it was meant.
import fs from 'node:fs';
import path from 'node:path';
import { authenticateContext, createRunner, launchBrowser, startRealServer, waitForCondition } from './ui-harness.mjs';
import { NOTES } from './fixtures/vault-of-everything.mjs';
import { prepare } from './looks/vault.mjs';

const runner = createRunner(), errors = [], { check } = runner;
const must = (ok, what) => { if (!ok) throw new Error(what); }, is = (got, want, what = '') => must(JSON.stringify(got) === JSON.stringify(want), `${what} ${JSON.stringify(got)} instead of ${JSON.stringify(want)}`);
let srv = null, browser = null;
try {
  srv = await startRealServer(); await prepare(srv.archiveDir);
  const root = path.join(srv.archiveDir, 'memory', 'notes'), file = (name) => path.join(root, name);
  fs.writeFileSync(file('Rope.md'), '- one\n  ```\n  - not an item\n  ```\n  > - nor this\n- the rope ^rope\n\n  Its paragraph.\n- after\n'); fs.writeFileSync(file('Odd.md'), '- ---\n  between\n  ---\n- code ^far\n  ```\nfar left\n      ```\n\n- [ ] \n  under its box\n\n> ---\n> quoted\n> ---\n'); fs.writeFileSync(file('Shows.md'), '![[Rope#^rope]]\n');
  browser = await launchBrowser(); const context = await browser.newContext({ viewport: { width: 1280, height: 1400 }, reducedMotion: 'reduce' }); await authenticateContext(context, srv);
  const open = async (name, until = '.sheet .md-block') => { const p = await context.newPage(); p.setDefaultTimeout(20000); p.on('pageerror', (e) => errors.push(e.message)); await p.goto(`${srv.baseUrl}/ui/index.html?fresh&nohint&theme=mordant#human-memory/n/${name.split('/').map(encodeURIComponent).join('/')}`); await p.waitForSelector(until, { state: 'attached' }).catch(async (e) => { throw new Error(`${name} never shows ${until}, but ${JSON.stringify((await p.locator('body').innerText()).slice(-900))}: ${e.message.split('\n')[0]}`); }); return p; };

  await check('everything comes in as it was written', () => { for (const [name, words] of Object.entries(NOTES)) is(fs.readFileSync(file(name), 'utf8'), words, name); });

  await check('in an item of a list code, a table, a quotation and a paragraph are what they are', async () => {
    const p = await open('Marks/Lists.md'), item = (words) => p.locator('.sheet > .md-block li', { hasText: words }).last();
    is(await item('An item with a paragraph').locator('p').allTextContents(), ['Its second paragraph.'], 'paragraph'); is(await item('An item with code').locator('pre[data-lang="js"] code').allTextContents(), ['const a = 1;'], 'code');
    is(await item('An item with a quotation').locator('blockquote').allTextContents(), ['said in a list'], 'quotation'); is(await item('An item with a table').locator('td').allTextContents(), ['1', '2'], 'table'); is(await item('An item with a picture').locator('img').count(), 1, 'picture');
    is(await p.locator('.sheet > .md-block ol').evaluateAll((l) => l.map((x) => [x.start, x.children.length])), [[1, 3], [1, 2], [7, 2], [1, 2], [1, 2]], 'a list with other signs begins anew'); await p.close();
  });

  await check('a task under another is set in under its words, and a box with a sign of its own shows it', async () => {
    const p = await open('Marks/Lists.md'), left = (words) => p.locator('.md-task', { hasText: words }).last().evaluate((li) => [li.querySelector('.md-box').getBoundingClientRect().left, li.querySelector('span').getBoundingClientRect().left]);
    const done = await left(/^done/), under = await left(/^under it$/); must(Math.abs(under[0] - done[1]) < 2, `${under[0]} is not under ${done[1]}`);
    const signs = await p.locator('.md-box').evaluateAll((l) => l.map((b) => [b.dataset.task, getComputedStyle(b, '::after').content])); for (const [mark, says] of signs) is(says.startsWith(JSON.stringify(mark)), !' xX/-'.includes(mark), mark); await p.close();
  });

  await check('a box in an item, in a quotation there or under a paragraph changes its own sign and nothing else', async () => {
    const words = '- one\n\n  > - [ ] quoted\n\n\tpara\n\n\t```\n\t- [ ] no box\n\n\n\tstill code\n\t```\n\n\t- [ ] under\n1) [ ] numbered\n\n- last ^last\n'; fs.writeFileSync(file('Boxes.md'), words);
    const p = await open('Boxes.md'); is(await p.locator('.md-box').count(), 3, 'boxes'); is(await p.locator('.sheet pre code').textContent(), '- [ ] no box\n\n\nstill code', 'code');
    let now = words; for (const name of ['quoted', 'under', 'numbered']) { await p.locator('.md-task', { hasText: name }).last().locator('.md-box').click(); now = now.replace(`[ ] ${name}`, `[x] ${name}`); await waitForCondition(() => fs.readFileSync(file('Boxes.md'), 'utf8') === now, `${name}: ${JSON.stringify(fs.readFileSync(file('Boxes.md'), 'utf8'))}`); }
    await p.close();
  });

  await check('lines across an item hide nothing, and code in it is shown to its end', async () => {
    const p = await open('Odd.md'), all = await p.locator('.sheet').innerText(); for (const said of ['between', 'far left', 'quoted']) must(all.includes(said), said); must(!all.includes('```'), 'the end of the code is seen'); const [box, words] = await Promise.all([p.locator('.md-box'), p.locator('li > p', { hasText: 'under its box' })].map((x) => x.boundingBox())); must(Math.abs(box.y - words.y) < 16, `the box is ${words.y - box.y} above its words`);
    is(await p.evaluate(async (src) => (await import('/ui/js/mind/embed.js')).extractBlockSlice(src, '^far'), fs.readFileSync(file('Odd.md'), 'utf8')), '- code ^far\n  ```\nfar left\n      ```', 'shown elsewhere'); await p.close();
  });

  await check('a link to an item, and an item shown in another note, find the right one with code and quotations between', async () => {
    const p = await open('Shows.md'); await p.waitForSelector('.md-embed-body li'); is(await p.locator('.md-embed-body li').evaluateAll((l) => l.map((x) => x.innerText.replace(/\s+/g, ' ').trim())), ['the rope Its paragraph.'], 'shown');
    const at = await p.evaluate(async (src) => { const { placeIn } = await import('/ui/js/mind/embed.js'), { blocksOf, draw } = await import('/ui/js/mind/markdown.js'), el = document.createElement('div'); el.append(...blocksOf(src).map((b) => draw(b, src, { tick() {} }))); return placeIn(el, src, '^rope').textContent; }, fs.readFileSync(file('Rope.md'), 'utf8')); must(at.startsWith('the rope'), at); await p.close();
  });

  await check('HTML in a line, signs by name, links in every form and a heading with a line under it are read', async () => {
    const p = await open('Marks/Words.md'), all = await p.locator('.sheet').innerText(), hrefs = Object.fromEntries(await p.locator('.sheet a[target]').evaluateAll((l) => l.map((a) => [a.textContent, a.getAttribute('href')])));
    for (const said of ['H2O', 'Ctrl + K', '5 < 6 & 7 — done.', '(#inside)']) must(all.replace(/\s+/g, ' ').includes(said), `${said} is not in ${all.slice(0, 900)}`);
    for (const unsaid of ['<u>', '&lt;', '<!--', '===', '[1][']) must(!all.includes(unsaid), `${unsaid} is seen`);
    is([hrefs['with brackets'], hrefs['by its number'], hrefs['example.org/a_(b)'], hrefs['example.org/angles']], ['https://example.org/a_(b)', 'https://example.org/one', 'https://example.org/a_(b)', 'https://example.org/angles'], 'links');
    is(await p.locator('.sheet .md-tag', { hasText: '#inside' }).count(), 1, 'a tag in brackets'); is(await p.locator('.sheet > :is(h2, h3)').evaluateAll((l) => l.filter((x) => !x.classList.contains('is-name')).map((x) => x.tagName + ' ' + x.textContent)), ['H2 Another heading', 'H3 And a smaller one', 'H3 Further down'], 'headings');
    is(await p.locator('.sheet > pre').allTextContents(), ['indented code'], 'code');
    await p.locator('.sheet > .md-aside', { hasText: '[1]' }).click({ position: { x: 4, y: 4 } }); await p.locator('.md-edit').fill('[1]: https://example.org/two'); await p.keyboard.press('Escape'); await p.waitForSelector('.sheet a[href="https://example.org/two"]:text("by its number")'); await p.close();
  });

  await check('details fold, a few tags are drawn, and every other one is words', async () => {
    const p = await open('Marks/HTML.md'), first = p.locator('.md-details').first(), box = first.locator('.md-box'); is(await box.isVisible(), false, 'folded'); await first.locator('.md-call-toggle').click(); is(await p.locator('.md-edit').count(), 0, 'the source is open'); await box.click(); await p.waitForSelector('.md-details .md-box[aria-checked="true"]'); is(await box.isVisible(), true, 'still open');
    await waitForCondition(() => fs.readFileSync(file('Marks/HTML.md'), 'utf8') === NOTES['Marks/HTML.md'].replace('- [ ] a task in it', '- [x] a task in it'), 'the task is not done, or more has changed'); is(await p.locator('.md-details').nth(1).innerText().then((t) => t.split(/\s*\n\s*/)), ['This one is open', 'Its words.'], 'open');
    const all = await p.locator('.sheet').innerText(); for (const said of ['<font color="red">red</font>', '<img src="harbour.png" width="80">', '<div align="center">In the middle</div>', 'a < b and c > d', 'Map<K, V>', 'AT&T, &nothing;', '<script>alert(1)</script>']) must(all.includes(said), said);
    is(await p.locator('.sheet > p mark, .sheet > p span').evaluateAll((l) => l.map((x) => [x.textContent, x.attributes.length])), [['mark', 0], ['a span', 0], ['one', 0]], 'without their looks'); await p.close();
    fs.writeFileSync(file('Plain tags.md'), '<b class="x">one</b> <STRONG>two</STRONG> <i>three</i> <em>four</em> <s>five</s> <del>six</del> <ins>seven</ins> <b>eight <i>nine</i></b>\n\n<b>left open, a <i>word</b> and </s>\n\n<body>, <strongest>x</strongest> and `<b>code</b>`\n');
    const q = await open('Plain tags.md'); is(await q.locator('.sheet > p').evaluateAll((l) => l.map((x) => [x.textContent.trim(), [...x.querySelectorAll('*')].map((y) => y.tagName + y.attributes.length).join(' ')])), [['one two three four five six seven eight nine', 'B0 STRONG0 I0 EM0 S0 DEL0 INS0 B0 I0'], ['left open, a <i>word and </s>', 'B0'], ['<body>, <strongest>x</strongest> and <b>code</b>', 'CODE0']], 'plain tags'); await q.close();
  });

  await check('tags of details that are not whole, or stand in code, are words, and the page is there', async () => {
    const all = ['<details class="x"\n  open>\n<summary>First</summary>\nBody\n</details>\n\n<details>\n<summary>Second</summary>\nBody 2\n</details>', '<details foo\n<details>hi</details>', '<details>\n<summary>Hi</summary>\nBody\n</details foo>', '</details>\n<details>\nBody', '<details>\n\n```\n</details>\n```\n\nBody\n\n</details>', '<!-- a --> Body <!-- b -->', '**Body**\n===', '<U>Body</U>'], p = await open('Marks/Words.md');
    is(await p.evaluate(async (all) => { const { sheet } = await import('/ui/js/mind/sheet.js'); return all.map((text) => { const s = sheet({ text: text + '\n\nThe end.', ctx: { link: (t, x) => x, tag: (t) => t, address: (u, k) => k, embed: () => '' }, onChange() {} }), out = [s.el.textContent.includes('Body') || s.el.textContent.includes('hi'), s.el.textContent.includes('The end.'), s.el.querySelectorAll('.md-details').length, s.el.querySelectorAll('h2, u').length, s.text() === text + '\n\nThe end.']; s.destroy(); return out; }); }, all), [1, 0, 0, 0, 1, 0, 0, 0].map((n, i) => [true, true, n, i > 5 ? 1 : 0, true]), 'details'); await p.close();
  });

  await check('nothing in a note runs, loads, or covers the page', async () => {
    const out = 'https://example.org/trick', cover = 'position:fixed;inset:0;z-index:99;background:url(' + out + ')', js = 'javascript:window.tricked=1', tags = ['u', 'b', 'strong', 'i', 'em', 's', 'del', 'ins', 'sub', 'sup', 'kbd', 'mark', 'small', 'span', 'br'];
    const lines = [...tags.map((t) => `<${t} onclick="window.tricked=1" onmouseover='window.tricked=1' style="${cover}" class="ns-title" id="main">words</${t}>`), ...['svg/onload=window.tricked=1', 'svg><script>window.tricked=1</script></svg', 'img src=x onerror=window.tricked=1', `iframe src="${out}"`, `iframe srcdoc="<script>parent.tricked=1</script>"`, `object data="${out}"`, `embed src="${out}"`, `link rel=stylesheet href="${out}"`, `style>*{display:none}</style`, `a href="${js}">press</a`, `form action="${out}"><button>send</button></form`, `video src="${out}" autoplay`, `base href="${out}"`, `meta http-equiv=refresh content="0;url=${out}"`, 'math><mi xlink:href="' + js + '">x</mi></math', 'x onfocus=window.tricked=1 autofocus tabindex=0', '!--><img src=x onerror=window.tricked=1>--'].map((t) => `<${t}>`),
      `[press](${js})`, `[press](java\tscript:window.tricked=1)`, `[press][js]`, `<${js}>`, `![x](${js})`, `![web](${out}.png)`, `![[${js}.png]]`, '&lt;script&gt;window.tricked=1&lt;/script&gt;', `<u>&lt;img src=x onerror=window.tricked=1&gt;</u>`];
    const words = lines.join('\n\n') + `\n\n<details open onclick="window.tricked=1" ontoggle="window.tricked=1" style="${cover}"><summary onclick="window.tricked=1" style="${cover}">name</summary>\n\n<img src=x onerror=window.tricked=1>\n\n</details>\n\n[js]: ${js}\n`;
    fs.writeFileSync(file('Tricks.md'), words); const asked = [], seen = (r) => { if (!r.url().startsWith(srv.baseUrl) && !/^(blob|data):/.test(r.url())) asked.push(r.url()); }; context.on('request', seen);
    const p = await open('Tricks.md'); for (const x of await p.locator('.sheet a, .sheet button.md-call-toggle').all()) if (!/^https?:/.test(await x.getAttribute('href') || '')) await x.dispatchEvent('mouseover');
    await p.locator('.sheet .md-call-toggle').click(); await p.locator('.sheet .md-call-toggle').click();
    is(await p.evaluate(() => { const sheet = document.querySelector('.sheet'), known = new Set('A B BR BUTTON CODE DEL DIV H2 H3 I INS KBD MARK P S SMALL SPAN STRONG SUB SUP U EM'.split(' ')), out = []; for (const x of sheet.querySelectorAll('*')) { if (!known.has(x.tagName)) out.push(x.tagName); for (const a of x.attributes) if (a.name.startsWith('on') || /javascript|url\(|fixed/i.test(a.value) && !/^data-/.test(a.name)) out.push(`${x.tagName} ${a.name}=${a.value}`); if (x.id === 'main' || getComputedStyle(x).position === 'fixed') out.push(`${x.tagName} covers`); } return [out, window.tricked ?? null, location.hash]; }), [[], null, '#human-memory/n/Tricks.md'], 'tricked');
    context.off('request', seen); is(asked, [], 'asked for'); is(fs.readFileSync(file('Tricks.md'), 'utf8'), words, 'file'); await p.close();
  });

  await check('a note that is read stays as it is, and one word written in it changes only that word', async () => {
    const names = Object.keys(NOTES).filter((n) => /^Marks\/(Words|HTML|Callouts folded|Lists|Embeds|Footnotes|Properties)/.test(n)), before = names.map((n) => fs.readFileSync(file(n), 'utf8'));
    // Two pages at a time: each keeps a line to the server open, and a browser has six.
    const next = [...names.entries()], one = async () => { for (let k; (k = next.shift());) { const [i, n] = k, src = before[i] + '\nThe last words.\n', want = src.replace('The last words.', 'The last words. And more.'); fs.writeFileSync(file(n), src); const p = await open(n); try { await p.locator('.sheet > p', { hasText: 'The last words.' }).click(); await p.keyboard.press('End'); await p.keyboard.type(' And more.'); await p.keyboard.press('Escape'); const now = () => fs.readFileSync(file(n), 'utf8'); await waitForCondition(() => now() === want, `${n} ends ${JSON.stringify(now().slice(-60))}`).catch((e) => { throw new Error(`${e.message}: ${JSON.stringify(now().slice(-80))}`); }); } finally { await p.close(); fs.writeFileSync(file(n), before[i]); } } };
    await Promise.all([one(), one()]);
  });

  await check('a width and words can stand together at a picture', async () => {
    const p = await open('Marks/Embeds.md'); is(await p.locator('.sheet > p > .md-embed[data-kind="image"] img').evaluateAll((l) => l.map((x) => [x.getAttribute('width'), x.alt])), [[null, ''], ['200', ''], ['160', ''], [null, 'The harbour at noon'], ['140', 'The harbour'], ['180', 'The harbour at noon'], ['40', '']], 'pictures'); await p.close();
    const c = await open('Marks/Callouts folded.md'); is(await c.locator('.md-call-name', { hasText: 'With something after a line' }).count(), 1, 'a callout with a sign for its look'); must(!(await c.locator('.sheet').innerText()).includes('[!'), 'a sign of a callout is seen'); await c.close();
  });

  await check('every letter that is drawn is found in the file, also in HTML and in links', async () => {
    const p = await open('Marks/Words.md');
    for (const name of ['Marks/Words.md', 'Marks/HTML.md']) is(await p.evaluate(async (src) => {
      const { lettersOf, lettersIn } = await import('/ui/js/mind/places.js'), { blocksOf, draw } = await import('/ui/js/mind/markdown.js'), a = (k) => { const x = document.createElement('a'); x.append(...[k].flat()); return x; };
      const ctx = { tick() {}, link: (t, s) => a(s), address: (t, k) => a(k), tag: (t) => a('#' + t), embed: () => { const x = document.createElement('span'); x.className = 'md-embed'; return x; } };
      return blocksOf(src).filter((b) => ['text', 'head'].includes(b.kind) && !/<(img|iframe)/.test(src.slice(b.start, b.end))).flatMap((b) => { const want = lettersIn(draw(b, src, ctx)).text, got = lettersOf(b, src), said = got.from.map((x, i) => src.slice(x, got.to[i])).join(''); return got.text === want && [...'abcdefghijklmnopqrstuvwxyz'].every((c) => said.includes(c) || !want.includes(c)) ? [] : [[want, got.text]]; });
    }, NOTES[name]), [], name); await p.close();
  });

  await check('a heading with a line under it is found by a link, and stands in the column', async () => {
    fs.writeFileSync(file('Lines.md'), 'First\n=====\n\nIts words.\n\nSecond\n------\n\nMore words.\nand a last line\n---\n\nThird\n---\n\nEnd.\n');
    const p = await open('Lines.md'); const got = await p.evaluate(async (src) => { const { extractHeadingSlice } = await import('/ui/js/mind/embed.js'), { sectionsOf, moveSection } = await import('/ui/js/mind/outline.js'); const all = sectionsOf(src); return [extractHeadingSlice(src, 'Second'), all.map((x) => x.level), moveSection(src, all.at(-1).i, all[1].from).includes('Third\n---\n\nEnd.\n\nSecond\n------')]; }, fs.readFileSync(file('Lines.md'), 'utf8'));
    is(got, ['More words.', [1, 2, 2, 2], true]); await p.close();
  });

  await check('sound and film play in the note, and nothing is fetched before you press', async () => {
    const p = await open('Marks/Files.md'), asked = []; p.on('request', (r) => { if (/waves|film/.test(decodeURIComponent(r.url()))) asked.push(r.url()); }); const sound = p.locator('.md-sound').first(); await sound.scrollIntoViewIfNeeded(); is(asked, [], 'fetched');
    await sound.getByRole('button', { name: 'Play' }).click(); await waitForCondition(() => sound.locator('.md-time').textContent().then((t) => / \/ 0:01$/.test(t)), 'how long it is is not said'); is(await sound.locator('input').isEnabled(), true, 'the place'); is(asked.length, 1, 'fetched');
    // A press on the place or on the film is for them; the text of the note stays closed.
    await sound.locator('input').click(); await p.locator('.sheet').evaluate((s) => { const v = document.createElement('video'); v.id = 'pressed'; s.querySelector('.md-film').append(v); v.click(); v.remove(); }); is([await p.locator('.md-edit').count(), await sound.count()], [0, 1], 'the text opens');
    await p.locator('.md-film').getByRole('button', { name: 'Play' }).click(); await p.waitForSelector('.md-film .md-embed-lost'); must((await p.locator('.md-film').innerText()).includes('could not be played'), 'a film that is none'); await p.close();
    const own = await open('files/waves.wav', '.md-sound'); is(await own.getByRole('button', { name: 'Play' }).count(), 1, 'its own page'); is(await own.getByRole('button', { name: 'Save a copy' }).count(), 1, 'a copy'); await own.close();
  });

  await check('a list of values is a table, in a note and by itself', async () => {
    fs.writeFileSync(file('files/odd.csv'), '\uFEFFName;Said;N\r\n"Ada; the first";"two\nlines, ""so""";1,5\r\nBo;;\r\n');
    const p = await open('files/odd.csv', '.md-values'); is(await p.locator('.md-values tr').evaluateAll((l) => l.map((r) => [...r.children].map((c) => c.textContent))), [['Name', 'Said', 'N'], ['Ada; the first', 'two\nlines, "so"', '1,5'], ['Bo', '', '']], 'values');
    is(await p.evaluate(async () => { const { valuesOf, tableOf } = await import('/ui/js/mind/media.js'); return [valuesOf('A,B\r1,2\r3,4'), tableOf('', 'none').textContent]; }), [[['A', 'B'], ['1', '2'], ['3', '4']], 'There is nothing in it to read.'], 'other ends of lines, and none'); await p.close();
    const q = await open('Marks/Files.md'); await q.waitForSelector('.md-values td'); is(await q.locator('.md-values td').allTextContents(), ['Monday', '3.1', 'Tuesday', '2.9'], 'in a note');
    const was = fs.readFileSync(file('files/heights.csv'), 'utf8'); fs.writeFileSync(file('files/heights.csv'), was.trimEnd() + '\nWednesday,3.4\n'); await q.waitForSelector('.md-values td:has-text("Wednesday")'); fs.writeFileSync(file('files/heights.csv'), was); await q.close();
  });

  await check('a canvas stands in a note as a whole, and cannot be moved there', async () => {
    const p = await open('Marks/Files.md'), still = p.locator('.cv-still'); await p.waitForSelector('.cv-still .cv-node:has-text("They come twice a day")', { state: 'attached' }); await p.waitForSelector('.cv-stage[style*="scale("]', { state: 'attached' }); is(await still.locator('.cv-node').count(), 5, 'cards'); is(await still.locator('.cv-edge').count(), 2, 'lines');
    const out = await still.evaluate((s) => { const a = s.getBoundingClientRect(); return [...s.querySelectorAll('.cv-node')].filter((x) => { const b = x.getBoundingClientRect(); return b.left < a.left || b.right > a.right || b.top < a.top || b.bottom > a.bottom; }).length; }); is(out, 0, 'cards outside'); is(await still.evaluate((s) => s.inert), true, 'only shown'); must(await still.locator('[data-color="1"]').first().evaluate((x) => getComputedStyle(x).getPropertyValue('--cv').trim()), 'its colours');
    await p.close();
    fs.writeFileSync(file('Lost.canvas'), JSON.stringify({ nodes: [{ id: 'a', type: 'file', file: 'files/gone.png', x: 0, y: 0, width: 300, height: 200 }], edges: [] })); fs.writeFileSync(file('Marks/Lost.md'), '![[Lost.canvas]]\n');
    const q = await open('Marks/Lost.md', '.cv-still .cv-node:has-text("gone")'); await q.close(); // a picture that is not there leaves its name
    fs.rmSync(file('Marks/Lost.md')); fs.rmSync(file('Lost.canvas'));
  });

  await check('a base shows its views, each with its own order, and its text is at hand', async () => {
    const p = await open('Shelf.base', '.md-base td'), cells = () => p.locator('.md-base tbody tr').evaluateAll((l) => l.map((r) => [...r.children].map((c) => c.textContent)));
    is((await cells()).filter((r) => /Marten|Harbour$/.test(r[0])), [['Harbour', '3.1', '6.2', '', ''], ['Marten', '4.25', '8.5', '14 Mar 2026', 'Harbour']], 'table'); is(await p.locator('.md-base th').allTextContents(), ['Name', 'Height', 'twice', 'seen', 'master'], 'names');
    await p.getByRole('button', { name: 'Long ones' }).click(); is(await cells(), [['Petrel', '12', 'over the bridge'], ['Marten', '4.25', 'under it'], ['Harbour', '3.1', 'under it']], 'sorted');
    await p.getByRole('button', { name: 'Cards' }).click(); await p.waitForSelector('.md-base-card img'); is(await p.locator('.md-base-card', { hasText: 'Marten' }).locator('p').allTextContents(), ['Marten', 'seen 14 Mar 2026', 'open Yes', 'Tags #harbour/boats'], 'card');
    await p.getByRole('button', { name: 'By place' }).click(); is(await p.locator('.md-base-group').allTextContents(), ['North quay', 'South quay', '–'], 'groups');
    await p.getByRole('button', { name: 'Text' }).click(); is(await p.locator('.sheet > pre code').textContent(), NOTES['Shelf.base'], 'its text'); is(await p.locator('.md-base').isVisible(), false, 'its view'); await p.close();
  });

  await check('names in a base are plain, cards stand close, a wide table keeps its names, and what is left out is said', async () => {
    fs.writeFileSync(file('Wide.base'), 'filters: file.hasTag("harbour")\nviews:\n  - type: table\n    name: Wide\n    order: [file.name, master, ' + Array.from({ length: 14 }, (_, i) => 'a rather long property ' + i).join(', ') + ']\n    summaries:\n      height: Sum\n  - type: cards\n    name: Pictures\n    image: note.cover\n    order: [file.name, height, seen, place]\n');
    fs.writeFileSync(file('Leads.md'), 'See ![[Wide.base#Pictures]]\n\n![[Wide.base#None such]]\n\nIn [[Shelf.base#Cards]] too.\n');
    const p = await open('Wide.base', '.md-base .wide'), line = (l) => l.evaluate((x) => getComputedStyle(x).textDecorationColor), row = p.locator('.md-base tr', { hasText: 'Marten' }), clear = 'rgba(0, 0, 0, 0)';
    is([await line(row.locator('td a').first()) === clear, await line(row.locator('td a').nth(1)) === clear], [true, false], 'lines'); await row.locator('td a').first().focus(); await p.keyboard.press('Shift+Tab'); await p.keyboard.press('Tab'); is(await line(row.locator('td a').first()) === clear, false, 'with the focus');
    is(await p.locator('.md-table').evaluate((x) => { const a = x.querySelector('td.own').getBoundingClientRect().left; x.scrollLeft = 300; return [x.scrollLeft, Math.round(x.querySelector('td.own').getBoundingClientRect().left - a), x.tabIndex, document.documentElement.scrollWidth <= innerWidth]; }), [300, 0, 0, true], 'sideways'); must((await p.locator('.md-base').innerText()).includes('cannot be worked out here: summaries'), 'what is left out');
    is(await p.locator('.nc-note', { hasText: /^(Wide|Shelf|Board)$/ }).count(), 3, 'in the list');
    await p.getByRole('button', { name: 'Pictures' }).click(); await p.waitForFunction(() => { const l = [...document.querySelectorAll('.stacked > *')]; return l.length > 3 && l.every((x) => /span/.test(x.style.gridRowEnd)) && [...document.querySelectorAll('.stacked img')].every((x) => x.complete && x.naturalWidth); });
    is(await p.locator('.stacked').evaluate(async (g) => { await new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r))); const l = [...g.children].map((x) => x.getBoundingClientRect()), out = []; for (const [i, a] of l.entries()) { const under = l.filter((b) => b !== a && Math.abs(b.left - a.left) < 2 && b.top >= a.top).sort((x, y) => x.top - y.top)[0]; if (under && (under.top < a.bottom || under.top - a.bottom > 40)) out.push([i, a.bottom, under.top]); } return out; }), [], 'holes'); await p.close();
    const q = await open('Leads.md', '.md-base-card'); await waitForCondition(async () => (await q.locator('.sheet').innerText()).includes('No view is called None such'), 'a view that is none'); is(await q.locator('.md-embed-from').allTextContents(), ['Wide', 'Wide'], 'names above'); await q.close();
    const r = await open('Shelf.base', '.mg-from'); await waitForCondition(async () => (await r.locator('.mg-from').allTextContents()).some((t) => t.includes('In Shelf, Cards too.')), 'where it is linked from'); must(!(await r.locator('.mg-from').allTextContents()).some((t) => t.includes('.base')), 'the kind is said'); await r.close();
    fs.writeFileSync(file('Boats/Loop.md'), '---\ntags: [harbour]\nsee: "![[Loop.base]] and ![[Boats/Loop]]"\n---\nRound.\n'); fs.writeFileSync(file('Loop.base'), 'filters: file.name == "Loop.md"\nformulas:\n  again: \'"![[Loop.base]]"\'\nviews:\n  - type: table\n    name: One\n    order: [file.name, see, formula.again]\n  - type: list\n    name: Two\n');
    const o = await open('Loop.base', '.md-base td'); is([await o.locator('.md-base').count(), await o.locator('.md-base .md-embed').count()], [1, 0], 'a base in itself'); must((await o.locator('.md-base').innerText()).includes('Loop'), 'its words');
    await o.getByRole('button', { name: 'Two' }).click(); fs.writeFileSync(file('Loop.base'), fs.readFileSync(file('Loop.base'), 'utf8').replace('name: Two', 'name: Second')); await o.getByRole('button', { name: 'Second' }).waitFor(); is(await o.getByRole('button', { name: 'Second' }).getAttribute('aria-pressed'), 'true', 'the view you look at'); await o.close();
    for (const n of ['Wide.base', 'Leads.md', 'Loop.base', 'Boats/Loop.md']) fs.rmSync(file(n));
  });

  await check('a base in a note keeps to one view, follows your notes, and says what it cannot work out', async () => {
    const words = '```base\nfilters: file.inFolder("Boats")\nformulas:\n  odd: html(place)\nviews:\n  - type: table\n    order: [file.name, height, formula.odd]\n```\n\n```base\nfilters: file.hasMagic()\n```\n\n```base\n: : [\n```\n\n![[Shelf.base#Long ones]]\n'; fs.writeFileSync(file('Asks.md'), words);
    const p = await open('Asks.md', '.md-base td'), all = p.locator('.md-base'); await waitForCondition(async () => await all.count() === 4 && (await all.last().innerText()).includes('Petrel'), 'not all are drawn');
    is(await all.first().locator('td').allTextContents(), ['Marten', '4.25', '', 'Petrel', '12', '', 'Wren', '', ''], 'rows'); must((await all.first().innerText()).includes('odd cannot be worked out here: html()'), await all.first().innerText()); is(await all.nth(1).innerText(), 'This cannot be worked out here: hasMagic()', 'filter'); must((await all.nth(2).innerText()).startsWith('This cannot be worked out here'), 'no base');
    is(await all.last().locator('.md-base-views').count(), 0, 'one view'); await all.nth(1).click(); is(await p.locator('.md-edit').inputValue(), '```base\nfilters: file.hasMagic()\n```', 'pressed'); await p.keyboard.press('Escape'); is(fs.readFileSync(file('Asks.md'), 'utf8'), words, 'file'); await p.close();
  });

  await check('no error on any page', () => is(errors, []));
} finally {
  if (browser) await browser.close();
  if (srv) await srv.stop();
}
process.exit(runner.finish() ? 1 : 0);
