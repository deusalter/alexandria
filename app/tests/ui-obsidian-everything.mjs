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

  await check('no error on any page', () => is(errors, []));
} finally {
  if (browser) await browser.close();
  if (srv) await srv.stop();
}
process.exit(runner.finish() ? 1 : 0);
