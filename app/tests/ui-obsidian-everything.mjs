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
  fs.writeFileSync(file('Rope.md'), '- one\n  ```\n  - not an item\n  ```\n  > - nor this\n- the rope ^rope\n\n  Its paragraph.\n- after\n'); fs.writeFileSync(file('Shows.md'), '![[Rope#^rope]]\n');
  browser = await launchBrowser(); const context = await browser.newContext({ viewport: { width: 1280, height: 1400 }, reducedMotion: 'reduce' }); await authenticateContext(context, srv);
  const open = async (name) => { const p = await context.newPage(); p.setDefaultTimeout(20000); p.on('pageerror', (e) => errors.push(e.message)); await p.goto(`${srv.baseUrl}/ui/index.html?fresh&nohint&theme=mordant#human-memory/n/${name.split('/').map(encodeURIComponent).join('/')}`); await p.waitForSelector('.sheet .md-block', { state: 'attached' }); return p; };

  await check('everything comes in as it was written', () => { for (const [name, words] of Object.entries(NOTES)) is(fs.readFileSync(file(name), 'utf8'), words, name); });

  await check('in an item of a list code, a table, a quotation and a paragraph are what they are', async () => {
    const p = await open('Marks/Lists.md'), item = (words) => p.locator('.sheet > .md-block li', { hasText: words }).last();
    is(await item('An item with a paragraph').locator('p').allTextContents(), ['Its second paragraph.'], 'paragraph'); is(await item('An item with code').locator('pre[data-lang="js"] code').allTextContents(), ['const a = 1;'], 'code');
    is(await item('An item with a quotation').locator('blockquote').allTextContents(), ['said in a list'], 'quotation'); is(await item('An item with a table').locator('td').allTextContents(), ['1', '2'], 'table'); is(await item('An item with a picture').locator('img').count(), 1, 'picture');
    is(await p.locator('.sheet > .md-block ol').evaluateAll((l) => l.map((x) => [x.start, x.children.length])), [[1, 5], [1, 2], [1, 2], [1, 2]], 'a list with other signs begins anew'); await p.close();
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

  await check('HTML that stands by itself folds, stands in the middle, has cells, and runs nothing', async () => {
    const p = await open('Marks/HTML.md'), first = p.locator('.md-details').first(), box = first.locator('.md-box'); is(await box.isVisible(), false, 'folded'); await first.locator('.md-call-toggle').click(); is(await p.locator('.md-edit').count(), 0, 'the source is open'); await box.click(); await p.waitForSelector('.md-details .md-box[aria-checked="true"]'); is(await box.isVisible(), true, 'still open'); await p.waitForSelector('.sheet img');
    await waitForCondition(() => fs.readFileSync(file('Marks/HTML.md'), 'utf8') === NOTES['Marks/HTML.md'].replace('- [ ] a task in it', '- [x] a task in it'), 'the task is not done, or more has changed');
    is(await p.locator('.md-details').nth(1).innerText().then((t) => t.split(/\s*\n\s*/)), ['This one is open', 'Its words.'], 'open'); is(await p.locator('.sheet > div > p').evaluateAll((l) => l.filter((x) => getComputedStyle(x).textAlign === 'center').length), 2, 'in the middle');
    is(await p.locator('.md-table td').allTextContents(), ['Monday', '3.1 m', 'Both here'], 'cells'); is(await p.locator('.sheet img').evaluateAll((l) => l.map((x) => x.width)), [80], 'picture'); is(await p.locator('.sheet a[href="https://example.org/a_film"]').count(), 1, 'a frame is a link'); is(await p.locator('.sheet :is(iframe, script, style)').count(), 0, 'what runs');
    for (const said of ['a < b and c > d', 'Map<K, V>', 'AT&T, &nothing;', '<script>alert(1)</script>']) must((await p.locator('.sheet').innerText()).includes(said), said);
    const light = await p.locator('.md-ink').evaluateAll((l) => l.map((x) => getComputedStyle(x).color !== getComputedStyle(x.parentElement).color)); is(light, [true, true], 'colours'); await p.close();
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

  await check('no error on any page', () => is(errors, []));
} finally {
  if (browser) await browser.close();
  if (srv) await srv.stop();
}
process.exit(runner.finish() ? 1 : 0);
