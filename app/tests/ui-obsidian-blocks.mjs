#!/usr/bin/env node
// UI test: Obsidian Markdown blocks (callouts, folded & nested callouts, custom task statuses with
// single-character ticking, clickable/multi-paragraph/inline footnotes, structured YAML properties,
// currency-safe inline math, code data-lang, and table edge cases) — lossless on disk.
import fs from 'node:fs';
import path from 'node:path';
import { authenticateContext, createRunner, launchBrowser, startRealServer, waitForCondition } from './ui-harness.mjs';

const runner = createRunner();
const errors = [];
const must = (ok, what) => {
  if (!ok) throw new Error(what);
};
let srv = null,
  browser = null;

const showcaseMd = [
  '---',
  'title: Obsidian Blocks',
  'created: 2026-04-12',
  'published: true',
  'score: 9.5',
  'aliases:',
  '  - Field Spec',
  'tags:',
  '  - research/optics',
  '  - demo',
  'related: "[[Companion]]"',
  'summary: >',
  '  First folded line',
  '  second folded line, long enough to go on into another line of the page however wide the page is, and then some more',
  'meta:',
  '  author: Linnea',
  '  edition: 2',
  '---',
  '',
  '# Obsidian Blocks',
  '',
  '> [!tldr] Summary Alias',
  '> Maps to abstract.',
  '',
  '> [!caution]- Folded Caution',
  '> Hidden until toggled.',
  '',
  '> [!hint]+ Expanded Hint',
  '> Visible by default with fold button.',
  '',
  '> [!info] Outer Info',
  '> Outer body.',
  '> > [!error]- Nested Error',
  '> > - [ ] Nested callout task',
  '',
  'Inline math $E = mc^2$ and currency $5 to $10 stay distinct, plus $a + b = \\$5$.',
  '',
  '```mermaid',
  'flowchart LR',
  '  A --> B',
  '```',
  '',
  'A | B | C',
  ':--- | :---: | ---:',
  '`x | y` | ==hi== | 1',
  'short | row',
  '',
  '- [ ] Open task',
  '- [x] Done task',
  '- [-] Cancelled task',
  '- [/] In progress task',
  '- [>] Forwarded task',
  '- [?] Question task',
  '',
  'Reference[^fn1] and inline^[an inline note] with #nested/tag-one and %%hidden inline%% text.',
  '',
  '[^fn1]: First footnote paragraph.',
  '',
  '    Second indented paragraph of footnote.',
  '',
].join('\n');

try {
  srv = await startRealServer();
  const root = path.join(srv.archiveDir, 'memory', 'notes');
  fs.mkdirSync(root, { recursive: true });
  const noteFile = path.join(root, 'Blocks.md');
  fs.writeFileSync(noteFile, showcaseMd, 'utf8');
  fs.writeFileSync(path.join(root, 'Companion.md'), '# Companion\n\nTarget note.\n', 'utf8');

  browser = await launchBrowser();
  const ctx = await browser.newContext({ viewport: { width: 1280, height: 800 }, reducedMotion: 'reduce' });
  await authenticateContext(ctx, srv);
  const page = await ctx.newPage();
  page.setDefaultTimeout(20000);
  page.on('pageerror', e => errors.push(e.message));

  await page.goto(`${srv.baseUrl}/ui/index.html?fresh&nohint&theme=mordant#human-memory/n/Blocks.md`);
  await page.waitForSelector('.sheet .md-block');

  await runner.check('callouts normalize canonical kinds, respect folded/expanded defaults, and toggle without rewriting the file', async () => {
    const before = fs.readFileSync(noteFile, 'utf8');
    const summary = page.locator('.md-call[data-callout="abstract"][data-callout-raw="tldr"][data-tone="note"]');
    must((await summary.count()) === 1, 'tldr alias did not normalize to abstract / tone note');

    const folded = page.locator('.md-call[data-callout="warning"][data-callout-raw="caution"][data-tone="care"]');
    must((await folded.count()) === 1, 'caution alias did not normalize to warning / tone care');
    must(await folded.evaluate(el => el.classList.contains('is-folded')), 'folded callout should start collapsed');
    must(!(await folded.locator('.md-call-body').isVisible()), 'folded callout body should be hidden');
    const foldBtn = folded.locator('.md-call-toggle');
    must((await foldBtn.getAttribute('aria-expanded')) === 'false', 'aria-expanded should be false when folded');
    await foldBtn.click();
    must(await folded.locator('.md-call-body').isVisible(), 'clicking toggle should open folded callout');
    must((await foldBtn.getAttribute('aria-expanded')) === 'true', 'aria-expanded should become true');
    must((await page.locator('.md-edit').count()) === 0, 'toggling a callout must not open raw editor');

    const expanded = page.locator('.md-call[data-callout="tip"][data-callout-raw="hint"][data-tone="good"]');
    must((await expanded.count()) === 1, 'hint alias did not normalize to tip');
    must(await expanded.locator('.md-call-body').isVisible(), '+ callout should start visible');
    await expanded.locator('.md-call-toggle').click();
    must(!(await expanded.locator('.md-call-body').isVisible()), 'clicking toggle should collapse + callout');

    // File on disk must be 100% untouched by folding/unfolding
    must(fs.readFileSync(noteFile, 'utf8') === before, 'toggling callouts rewrote the file');
  });

  await runner.check('the name of a property stays on one line when its value does not', async () => {
    const [key, value] = await page.locator('.md-prop').filter({ hasText: 'second folded line' }).evaluate(el => [el.querySelector('.md-prop-key'), el].map(x => x.getBoundingClientRect().height));
    must(value > key * 1.5, 'the value does not wrap: ' + value);
    must(key < 30, 'the name is broken into lines: ' + key);
  });

  await runner.check('nested callouts render inside outer callout and ticking a nested task changes only that character', async () => {
    const outer = page.locator('.md-call[data-callout="info"]');
    const inner = outer.locator('.md-call[data-callout="danger"][data-callout-raw="error"][data-tone="bad"]');
    must((await inner.count()) === 1, 'nested danger callout missing');
    must(!(await inner.locator('.md-call-body').isVisible()), 'nested folded callout should start hidden');
    await inner.locator('.md-call-toggle').click();
    must(await inner.locator('.md-call-body').isVisible(), 'nested folded callout should open');

    const before = fs.readFileSync(noteFile, 'utf8');
    await inner.locator('.md-box').click();
    await waitForCondition(() => fs.readFileSync(noteFile, 'utf8') !== before, 'nested task tick did not save');
    const after = fs.readFileSync(noteFile, 'utf8');
    must(before.length === after.length, 'nested task tick changed file length');
    let diffs = 0;
    for (let i = 0; i < before.length; i++) if (before[i] !== after[i]) diffs++;
    must(diffs === 1, 'nested task tick changed ' + diffs + ' chars instead of 1');
    must(after.includes('> > - [x] Nested callout task'), 'nested task marker was not updated to x');
  });

  await runner.check('custom task statuses expose data-task and ticking top-level task changes only that character', async () => {
    for (const mark of [' ', 'x', '-', '/', '>', '?']) {
      const sel = `.md-task[data-task="${mark}"]`;
      must((await page.locator(sel).count()) >= 1, 'missing task with data-task=' + mark);
    }
    must((await page.locator('.md-task.cancelled[data-task="-"]').count()) === 1, 'cancelled task class missing');

    const before = fs.readFileSync(noteFile, 'utf8');
    await page.locator('.md-task[data-task=" "] .md-box').first().click();
    await waitForCondition(() => fs.readFileSync(noteFile, 'utf8') !== before, 'top-level task tick did not save');
    const after = fs.readFileSync(noteFile, 'utf8');
    let diffs = 0;
    for (let i = 0; i < before.length; i++) if (before[i] !== after[i]) diffs++;
    must(diffs === 1, 'top-level task tick changed ' + diffs + ' chars instead of 1');
    must(after.includes('- [x] Open task'), 'open task did not become [x]');
  });

  await runner.check('currency stays plain text while inline math renders as .md-math and code blocks expose data-lang', async () => {
    const mathTexts = await page.locator('.md-math').evaluateAll(els => els.map(el => el.dataset.math || el.textContent));
    must(mathTexts.includes('E = mc^2'), 'inline math missing: ' + JSON.stringify(mathTexts));
    must(mathTexts.includes('a + b = \\$5'), 'escaped dollar inline math missing: ' + JSON.stringify(mathTexts));
    must(!mathTexts.some(t => t.includes('5 to')), 'currency was misparsed as math: ' + JSON.stringify(mathTexts));
    must((await page.locator('pre[data-lang="mermaid"]').count()) === 1, 'code block missing data-lang="mermaid"');
  });

  await runner.check('tables handle missing outer pipes, pipes inside inline code, and ragged rows', async () => {
    const cells = await page.locator('.md-table tbody tr').evaluateAll(rows =>
      rows.map(tr => [...tr.querySelectorAll('td')].map(td => td.textContent)),
    );
    must(cells.length === 2, 'expected 2 table body rows');
    must(cells[0][0] === 'x | y' && cells[0][1] === 'hi' && cells[0][2] === '1', 'row 1 wrong: ' + JSON.stringify(cells[0]));
    must(cells[1].length === 3 && cells[1][0] === 'short' && cells[1][1] === 'row' && cells[1][2] === '', 'ragged row not padded: ' + JSON.stringify(cells[1]));
  });

  await runner.check('structured properties render typed keys, block scalars, and nested mappings without raw leading spaces', async () => {
    must((await page.locator('.md-prop[data-prop-key="created"][data-prop-type="date"]').count()) === 1, 'date prop missing');
    must((await page.locator('.md-prop[data-prop-key="published"][data-prop-type="boolean"]').count()) === 1, 'boolean prop missing');
    must((await page.locator('.md-prop[data-prop-key="score"][data-prop-type="number"]').count()) === 1, 'number prop missing');
    must((await page.locator('.md-prop[data-prop-key="related"][data-prop-type="link"] a.wl').count()) === 1, 'link prop missing');
    must((await page.locator('.md-prop[data-prop-key="summary"]').textContent()).includes('First folded line second folded line'), 'folded block scalar missing');
    const metaProp = page.locator('.md-prop[data-prop-key="meta"][data-prop-type="object"]');
    must((await metaProp.count()) === 1, 'nested object prop missing');
    must((await metaProp.locator('.md-prop-sub').count()) === 2, 'nested object sub-entries missing');
    const keys = await page.locator('.md-prop-key').allTextContents();
    must(keys.every(k => k === k.trim()), 'property key has raw leading/trailing spaces: ' + JSON.stringify(keys));
    const twoCellOk = await page.locator('.md-prop').evaluateAll(els =>
      els.every(el => el.childNodes.length === 2 && el.children.length === 2),
    );
    must(twoCellOk, 'each .md-prop must contain only its two cells (key, val) with nothing between them');
  });

  await runner.check('footnotes jump to multi-paragraph definitions, jump back, and inline footnotes toggle without changing the file', async () => {
    const before = fs.readFileSync(noteFile, 'utf8');
    const fnRef = page.locator('button.md-fn-ref[data-footnote-id="fn1"]');
    must((await fnRef.count()) === 1, 'footnote ref button missing');
    const fnDef = page.locator('.md-foot[data-footnote-id="fn1"]');
    must((await fnDef.count()) === 1, 'footnote definition missing');
    must((await fnDef.textContent()).includes('Second indented paragraph of footnote.'), 'multi-paragraph footnote split across blocks');

    await fnRef.click();
    must(await page.evaluate(() => document.activeElement?.classList.contains('md-foot')), 'clicking footnote ref should focus definition');
    await fnDef.locator('.md-fn-back').click();
    must(await page.evaluate(() => document.activeElement?.classList.contains('md-fn-ref')), 'clicking footnote backlink should focus reference');

    const inlineBtn = page.locator('.md-fn-inline');
    const inlineBody = page.locator('.md-fn-inline-body');
    must((await inlineBtn.count()) === 1, 'inline footnote button missing');
    must(!(await inlineBody.isVisible()), 'inline footnote body should start hidden');
    await inlineBtn.click();
    must(await inlineBody.isVisible(), 'clicking inline footnote button should reveal text');
    must((await inlineBody.textContent()) === 'an inline note', 'inline footnote text mismatch');
    must(fs.readFileSync(noteFile, 'utf8') === before, 'footnote interactions must not modify the file');
  });

  await runner.check('a callout stays as you left it when a box in it is ticked, and when you have written in it', async () => {
    const file = path.join(root, 'Folds.md');
    fs.writeFileSync(file, '# Folds\n\n> [!todo]- Before we sail\n> - [ ] Water\n> - [ ] Rope\n\n> [!tip]+ Weather\n> Read the glass.\n', 'utf8');
    await page.goto(`${srv.baseUrl}/ui/index.html?fresh&nohint&theme=mordant#human-memory/n/Folds.md`);
    const todo = page.locator('.md-call[data-callout="todo"]');
    const tip = page.locator('.md-call[data-callout="tip"]');
    const read = () => fs.readFileSync(file, 'utf8');
    await todo.locator('.md-call-toggle').click();
    await todo.locator('.md-box').nth(0).click();
    await waitForCondition(() => read().includes('- [x] Water'), 'the box was not ticked', 6000);
    must(await todo.locator('.md-call-body').isVisible(), 'it folded up under your hands');
    must((await todo.locator('.md-call-toggle').getAttribute('aria-expanded')) === 'true', 'and says so');
    await todo.locator('.md-box').nth(1).click();
    await waitForCondition(() => read().includes('- [x] Rope'), 'nor the next', 6000);

    await tip.locator('.md-call-toggle').click();
    must(!(await tip.locator('.md-call-body').isVisible()), 'shut');
    await todo.locator('li').nth(1).locator('span').click();
    await page.waitForSelector('.md-edit:focus');
    await page.keyboard.press('End');
    await page.keyboard.type(' and line');
    await page.keyboard.press('Escape');
    await waitForCondition(() => read().includes('Rope and line'), 'not written', 6000);
    must(await todo.locator('.md-call-body').isVisible(), 'what you have just written is folded away');
    must(!(await tip.locator('.md-call-body').isVisible()), 'the other one opened');
  });

  await runner.check('zero uncaught page errors', async () => must(!errors.length, errors.join(' | ')));

  await runner.check('regression: ticking tasks in footnotes (indented, adjacent, line-1, inside callout) edits only the checkbox character', async () => {
    const footTaskFile = path.join(root, 'FootTask.md');
    const footTaskSrc = [
      '# FootTask',
      '',
      'See[^1] [^2] [^3] here.',
      '',
      '[^1]: Remaining checks',
      '',
      '    - [ ] measure the lens',
      '',
      '[^2]: Source is the almanac',
      '- [ ] buy paper',
      '',
      '[^3]: - [ ] line one task',
      '',
      '> [!note] Inside callout',
      '> [^4]: Intro words',
      '>',
      '>     - [ ] callout foot task',
      '',
      '[^b]: beta',
      '> quote after',
      '',
    ].join('\n');
    fs.writeFileSync(footTaskFile, footTaskSrc, 'utf8');
    await page.goto(`${srv.baseUrl}/ui/index.html?fresh&nohint&theme=mordant#human-memory/n/FootTask.md`);
    await page.waitForSelector('.sheet .md-foot[data-footnote-id="b"]');

    // Quote directly under footnote stays outside .md-foot
    must((await page.locator('.md-foot[data-footnote-id="b"] blockquote').count()) === 0, 'quote after footnote was swallowed');

    const tickAndVerify = async (label, expectedLine) => {
      const before = fs.readFileSync(footTaskFile, 'utf8');
      await page.locator('.md-task', { hasText: label }).locator('.md-box').click();
      await waitForCondition(() => fs.readFileSync(footTaskFile, 'utf8') !== before, label + ' did not save', 8000);
      const after = fs.readFileSync(footTaskFile, 'utf8');
      must(before.length === after.length, label + ' changed file length');
      let diffs = 0;
      for (let i = 0; i < before.length; i++) if (before[i] !== after[i]) diffs++;
      must(diffs === 1, label + ' changed ' + diffs + ' chars instead of 1');
      must(after.includes(expectedLine), label + ' did not write expected line: ' + after);
    };

    await tickAndVerify('measure the lens', '    - [x] measure the lens');
    await tickAndVerify('buy paper', '- [x] buy paper');
    await tickAndVerify('line one task', '[^3]: - [x] line one task');
    await tickAndVerify('callout foot task', '>     - [x] callout foot task');
    const finalSrc = fs.readFileSync(footTaskFile, 'utf8');
    must(finalSrc.includes('[^1]: Remaining checks'), 'Remaining checks was corrupted');
    must(finalSrc.includes('[^2]: Source is the almanac'), 'almanac was corrupted');
    must(finalSrc.includes('> [^4]: Intro words'), 'Intro words was corrupted');
  });

  await runner.check('regression: unindented front-matter lists, lists of objects, inline footnote links, and table edge cases', async () => {
    const tagsOnlyFile = path.join(root, 'TagsOnly.md');
    fs.writeFileSync(tagsOnlyFile, '---\ntags:\n- garden\n---\n\nOnly tags.\n', 'utf8');
    await page.goto(`${srv.baseUrl}/ui/index.html?fresh&nohint&theme=mordant#human-memory/n/TagsOnly.md`);
    await page.waitForSelector('.md-props .md-tag');
    must(await page.locator('.md-props').isVisible(), 'tags-only unindented front-matter strip was hidden');
    must((await page.locator('.md-props .md-tag').allTextContents()).includes('#garden'), 'tags-only #garden missing');

    const edgeFile = path.join(root, 'Edges.md');
    const edgeSrc = [
      '---',
      'tags:',
      '- garden',
      '- winter',
      'aliases:',
      '- Cold Frame',
      'people:',
      '  - name: Ada',
      '    role: lead',
      '  - name: Bo',
      '    role: aide',
      '---',
      '',
      'A^[see [[Companion]] now] and B^[go [site](https://example.org) end].',
      '',
      '| One | Two |',
      '| --- | --- |',
      '| 1 | 2 | 3 kept |',
      '| 5` tall | two |',
      '',
    ].join('\n');
    fs.writeFileSync(edgeFile, edgeSrc, 'utf8');
    await page.goto(`${srv.baseUrl}/ui/index.html?fresh&nohint&theme=mordant#human-memory/n/Edges.md`);
    await page.waitForSelector('.md-prop[data-prop-key="people"]');

    must(await page.locator('.md-props').isVisible(), 'unindented front-matter list strip was hidden');
    const tags = await page.locator('.md-props .md-tag').allTextContents();
    must(tags.includes('#garden') && tags.includes('#winter'), 'unindented tags missing: ' + JSON.stringify(tags));
    must((await page.locator('.md-prop[data-prop-key="aliases"]').textContent()).includes('Cold Frame'), 'unindented alias missing');
    const peopleText = await page.locator('.md-prop[data-prop-key="people"]').textContent();
    must(peopleText.includes('Ada') && peopleText.includes('lead') && peopleText.includes('Bo') && peopleText.includes('aide'), 'list of objects dropped entries: ' + peopleText);

    // Inline footnotes with wiki-link and Markdown link
    const inlines = page.locator('.md-fn-inline');
    must((await inlines.count()) === 2, 'expected 2 inline footnotes');
    await inlines.nth(0).click();
    must((await page.locator('.md-fn-inline-body').nth(0).locator('a.wl').textContent()) === 'Companion', 'wiki-link inside inline footnote broke');
    await inlines.nth(1).click();
    must((await page.locator('.md-fn-inline-body').nth(1).locator('a').textContent()) === 'site', 'markdown link inside inline footnote broke');

    // Table extra cell & unpaired backtick
    const rows = await page.locator('.md-table tbody tr').evaluateAll(trs =>
      trs.map(tr => [...tr.querySelectorAll('td')].map(td => td.textContent)),
    );
    must(rows[0][2] === '3 kept', 'extra table cell was dropped: ' + JSON.stringify(rows[0]));
    must(rows[1][0] === '5` tall' && rows[1][1] === 'two', 'unpaired backtick merged table cells: ' + JSON.stringify(rows[1]));
    must(!errors.length, errors.join(' | '));
  });

  await runner.check('lists over several lines or inside a property, brackets in a footnote, and backticks in two cells are all read', async () => {
    fs.writeFileSync(
      path.join(root, 'Several.md'),
      [
        '---',
        'tags: [tide, # the first',
        '  "low, water",',
        '  # not one of them',
        '  rope]',
        'aliases: [Ebb,',
        'Flood]',
        'crew:',
        '  names:',
        '    - Ada',
        '    - Bo',
        '  boats: [Heron,',
        '    Tern]',
        '  hands:',
        '    - name: Cy',
        '      role: mate',
        '  port: Sund',
        'words: |',
        '  as said: [not a list',
        '  but prose]',
        "era: [the '90s]",
        "music: [drum 'n bass, reels]",
        'broken: [never closed',
        'after: still here',
        "years: ['90s]",
        'next: its own',
        'moods: [calm, #mine',
        '  # not "one" of them',
        '  still] # the end',
        'colours:',
        '  [blue,',
        '  grey]',
        'shelves: # all of them',
        '  - read:',
        '      - Dune',
        '      - Emma',
        '  - to read',
        '---',
        '',
        'One^[see [b] and [^1] too] two.',
        '',
        '| One | Two | Three |',
        '| --- | --- | --- |',
        '| a ` b | c ` d | e |',
        '| `x \\| y` | `p | q` | z |',
        '',
        '[^1]: Named.',
        '',
      ].join('\n'),
    );
    await page.goto(`${srv.baseUrl}/ui/index.html?fresh&nohint&theme=mordant#human-memory/n/Several.md`);
    await page.waitForSelector('.md-prop[data-prop-key="crew"]');
    const is = (got, want) => must(JSON.stringify(got) === JSON.stringify(want), JSON.stringify(got));
    const says = key => page.locator(`.md-prop[data-prop-key="${key}"] .md-prop-val`).textContent();
    is(await page.locator('.md-props .md-tag').allTextContents(), ['#tide', '#low, water', '#rope']);
    is(await says('aliases'), 'Ebb, Flood');
    is(await page.locator('.md-prop-sub').allTextContents(), ['names: Ada, Bo', 'boats: Heron, Tern', 'hands: name: Cy, role: mate', 'port: Sund']);
    must((await says('words')).includes('as said: [not a list'), 'prose was read as a list: ' + (await says('words')));
    is([await says('era'), await says('music'), await says('broken'), await says('after')], ["the '90s", "drum 'n bass, reels", '[never closed', 'still here']);
    is([await says('years'), await says('next'), await says('moods'), await says('colours'), await says('shelves')], ["'90s", 'its own', 'calm, still', 'blue, grey', 'read: Dune, Emma, to read']);
    await page.locator('.md-fn-inline').click();
    is(await page.locator('.md-fn-inline-body').evaluate(el => el.innerText.replace(/\s+/g, ' ').trim()), 'see [b] and 1 too');
    const cells = await page.locator('.md-table tbody tr').evaluateAll(trs => trs.map(tr => [...tr.querySelectorAll('td')].map(td => td.textContent)));
    is(cells, [['a ` b', 'c ` d', 'e'], ['x | y', 'p | q', 'z']]);
    must(!errors.length, errors.join(' | '));
  });
} finally {
  if (browser) await browser.close();
  if (srv) await srv.stop();
}
process.exit(runner.finish() ? 1 : 0);
