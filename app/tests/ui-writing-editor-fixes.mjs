#!/usr/bin/env node
// UI test: Writing in notes and editor focus/input polish (Draft A):
// 1. Unclosed %% or <!-- inside a paragraph does not swallow later headings, lists, tasks, or tables.
// 2. Ctrl+K from an open note editor then Escape returns focus and caret to the editor.
// 3. Right-click menu inside an open note keeps the editor and caret across Escape and row activation (Paste).
// 4. Holding Enter on the Studio dashboard does not insert blank lines into the opened chapter.
// 5. Clicking outside "A web page" keeps a typed address while still dismissing an empty bar.
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { blocksOf } from '../ui/js/mind/markdown.js';
import { authenticateContext, createRunner, launchBrowser, startRealServer } from './ui-harness.mjs';

const runner = createRunner();
const errors = [];
const must = (ok, what) => { if (!ok) throw new Error(what); };

await runner.check('blocksOf does not let an unclosed %% or <!-- mid-paragraph swallow later blocks', () => {
  const obsDoc = [
    'Save 50%%-off today.',
    '',
    '## Next Heading',
    '',
    '- [ ] Task one',
    '- Plain item',
    '',
    '| A | B |',
    '| --- | --- |',
    '| 1 | 2 |',
  ].join('\n');
  assert.deepEqual(
    blocksOf(obsDoc).map(b => b.kind),
    ['text', 'head', 'list', 'table'],
    'unclosed %% mid-paragraph swallowed later blocks',
  );

  const htmlDoc = [
    'Type <!-- to begin an HTML comment.',
    '',
    '## Still a Heading',
    '',
    '- Item one',
  ].join('\n');
  assert.deepEqual(
    blocksOf(htmlDoc).map(b => b.kind),
    ['text', 'head', 'list'],
    'unclosed <!-- mid-paragraph swallowed later blocks',
  );

  // Lone %% followed by a later %% pairs with it, while any trailing unclosed %% stops at that block.
  const mixedDoc = '50%%-off sale.\n\n## Heading\n\n%% second line %%\n\nFinal paragraph.';
  assert.deepEqual(
    blocksOf(mixedDoc).map(b => b.kind),
    ['text', 'text'],
    'earlier %% paired with later %% while trailing text kept its own block',
  );

  // Real closed multi-line comment mid-paragraph still joins until its closing marker,
  // even when followed by a trailing lone marker on its closing line.
  const closedMulti = 'Lead <!-- first\n\nsecond --> tail.\n\n## After';
  assert.deepEqual(
    blocksOf(closedMulti).map(b => b.kind),
    ['text', 'head'],
    'real multi-line comment did not stay joined',
  );
  const closedThenLone = 'Lead %% a\n\nb %% then 50%% off\n\n## After';
  assert.deepEqual(
    blocksOf(closedThenLone).map(b => b.kind),
    ['text', 'head'],
    'closed multi-line comment before trailing lone %% did not stay joined',
  );

  // Long multi-line comment in a paragraph stays linear in length.
  const longComment = 'Lead <!-- start\n' + 'comment body line\n'.repeat(3000) + 'end --> tail\n\n## After';
  const t0 = performance.now();
  const longBlocks = blocksOf(longComment);
  const elapsedMs = performance.now() - t0;
  assert.deepEqual(longBlocks.map(b => b.kind), ['text', 'head'], 'long multi-line comment parsed cleanly');
  assert.ok(elapsedMs < 80, `long multi-line comment took ${elapsedMs.toFixed(1)}ms (expected linear time)`);
});

let srv = null, browser = null, archiveDir = null;
try {
  archiveDir = fs.mkdtempSync(path.join(os.tmpdir(), 'alex-draft-a-'));
  const msId = 'ms-dash-enter';
  const chText = 'First line of chapter one.';
  const msDir = path.join(archiveDir, 'manuscripts', msId);
  fs.mkdirSync(msDir, { recursive: true });
  fs.writeFileSync(path.join(msDir, '01-opening.md'), chText);
  fs.writeFileSync(path.join(msDir, 'manuscript.json'), JSON.stringify({
    id: msId,
    title: 'Dashboard Enter Test',
    kind: 'novel',
    parts: [{ n: 1, title: 'Part One' }],
    chapters: [{ id: `${msId}/01`, n: 1, title: 'Opening', part: 1, file: '01-opening.md' }],
  }, null, 2));

  srv = await startRealServer({ archiveDir, keepArchive: true });
  const root = path.join(srv.archiveDir, 'memory', 'notes');
  const put = (rel, text) => {
    const abs = path.join(root, rel);
    fs.mkdirSync(path.dirname(abs), { recursive: true });
    fs.writeFileSync(abs, text);
  };

  put('Writing/Marks.md', '# Marks\n\nSave 50%%-off today.\n\n## After Heading\n\n- [ ] Task item\n');
  put('Writing/Draft.md', '# Draft\n\nHello world.\n');
  must((await fetch(`${srv.baseUrl}/api/notes/tree?sync=1`, { headers: srv.headers })).ok, 'tree sync failed');

  browser = await launchBrowser();
  const ctx = await browser.newContext({ viewport: { width: 1280, height: 800 }, reducedMotion: 'reduce' });
  await authenticateContext(ctx, srv);
  const page = await ctx.newPage();
  page.setDefaultTimeout(process.env.CI ? 20000 : 12000);
  page.on('pageerror', e => errors.push(e.message));

  await runner.check('rendered note keeps headings and tasks after unclosed %% mid-paragraph', async () => {
    await page.goto(`${srv.baseUrl}/ui/index.html?fresh&nohint&theme=mordant&light=day#human-memory/n/Writing/Marks.md`);
    await page.waitForSelector('.sheet .md-block:not(.is-name)');
    const shape = await page.evaluate(() => ({
      heading: document.querySelector('.sheet .md-h:not(.is-name)')?.textContent?.trim() || '',
      hasCheckbox: Boolean(document.querySelector('.sheet input[type="checkbox"], .sheet .md-box')),
    }));
    assert.equal(shape.heading, 'After Heading', `heading missing: ${JSON.stringify(shape)}`);
    must(shape.hasCheckbox, `task box missing: ${JSON.stringify(shape)}`);
  });

  await runner.check('Ctrl+K then Escape from an open note editor returns focus and caret so typing continues', async () => {
    await page.goto(`${srv.baseUrl}/ui/index.html?fresh&nohint&theme=mordant&light=day#human-memory/n/Writing/Draft.md`);
    await page.waitForSelector('.sheet .md-block:not(.is-name)');
    await page.locator('.sheet .md-block:not(.is-name)').first().click();
    await page.waitForSelector('.md-edit:focus');
    // Put caret right after "Hello" (index 5).
    await page.evaluate(() => {
      const box = document.querySelector('.md-edit');
      box.setSelectionRange(5, 5);
    });
    await page.keyboard.press('Control+k');
    await page.waitForSelector('#finder:not([hidden]) input:focus');
    await page.keyboard.press('Escape');
    await page.waitForFunction(() => document.getElementById('finder')?.hidden);

    const afterEsc = await page.evaluate(() => {
      const at = document.activeElement;
      return {
        isEdit: Boolean(at?.classList?.contains('md-edit')),
        start: at?.selectionStart ?? -1,
        end: at?.selectionEnd ?? -1,
      };
    });
    assert.deepEqual(afterEsc, { isEdit: true, start: 5, end: 5 }, `caret lost after Ctrl+K Escape: ${JSON.stringify(afterEsc)}`);
    await page.keyboard.type(' dear');
    const val = await page.evaluate(() => document.querySelector('.md-edit')?.value);
    assert.equal(val, 'Hello dear world.');
  });

  await runner.check('right-click menu inside an open note preserves editor and caret on Escape and Paste', async () => {
    await page.evaluate(() => {
      const box = document.querySelector('.md-edit');
      box.setSelectionRange(5, 5);
    });
    // Open themed right-click menu and press Escape -> caret must remain in .md-edit at 5.
    await page.evaluate(async () => {
      const { rightMenu } = await import('/ui/js/right-menu.js');
      rightMenu({ x: 240, y: 240, items: [{ at: 0, label: 'Paste' }, { at: 1, label: 'Copy' }] }, () => {});
    });
    await page.waitForSelector('.menu-list button:focus');
    await page.keyboard.press('Escape');
    await page.waitForFunction(() => !document.querySelector('.menu-list'));
    const afterEsc = await page.evaluate(() => {
      const at = document.activeElement;
      return { isEdit: Boolean(at?.classList?.contains('md-edit')), start: at?.selectionStart ?? -1 };
    });
    assert.deepEqual(afterEsc, { isEdit: true, start: 5 }, `caret lost after right-menu Escape: ${JSON.stringify(afterEsc)}`);

    // Open right-click menu and choose Paste -> insertText must land right at caret 5 inside .md-edit!
    await page.evaluate(async () => {
      const { rightMenu } = await import('/ui/js/right-menu.js');
      rightMenu({ x: 240, y: 240, items: [{ at: 0, label: 'Paste' }] }, () => {
        document.execCommand('insertText', false, ' [PASTED]');
      });
    });
    await page.waitForSelector('.menu-list button:focus');
    await page.keyboard.press('Enter');
    const afterPaste = await page.evaluate(() => ({
      isEdit: Boolean(document.activeElement?.classList?.contains('md-edit')),
      val: document.querySelector('.md-edit')?.value || '',
    }));
    assert.equal(afterPaste.isEdit, true, 'focus did not stay in .md-edit after Paste');
    assert.equal(afterPaste.val, 'Hello [PASTED] dear world.');
  });

  await runner.check('holding Enter on Studio dashboard opens the chapter without inserting blank lines', async () => {
    await page.goto(`${srv.baseUrl}/ui/index.html?fresh&nohint&theme=mordant&light=day#studio/${encodeURIComponent(msId)}/table`);
    await page.waitForSelector('.tb-write-btn');
    await page.evaluate(() => document.querySelector('.tb-root, [tabindex="-1"]')?.focus?.());
    // Dispatch initial Enter followed by repeated Enter events (simulating holding Enter down).
    await page.evaluate(() => {
      const t = document.activeElement || document.body;
      t.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', code: 'Enter', bubbles: true, cancelable: true, repeat: false }));
    });
    await page.waitForSelector('.cm-content');
    // Fire repeated Enter keydowns while key is still held down (before keyup).
    await page.evaluate(() => {
      const cm = document.querySelector('.cm-content');
      for (let i = 0; i < 4; i++) {
        cm.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', code: 'Enter', bubbles: true, cancelable: true, repeat: true }));
      }
      window.dispatchEvent(new KeyboardEvent('keyup', { key: 'Enter', code: 'Enter', bubbles: true }));
    });
    await page.waitForTimeout(150);
    const bodyNow = await page.evaluate(() =>
      [...document.querySelectorAll('.cm-content .cm-line')].map(l => l.textContent),
    );
    assert.equal(bodyNow.at(-1), chText, `held Enter inserted blank lines into chapter: ${JSON.stringify(bodyNow)}`);
    assert.equal(bodyNow.filter(l => l === '').length, 0, `unexpected blank line in chapter: ${JSON.stringify(bodyNow)}`);
  });

  await runner.check('clicking outside "A web page" keeps a typed address while dismissing when empty', async () => {
    await page.goto(`${srv.baseUrl}/ui/index.html?fresh&nohint&theme=mordant&light=day#library`);
    await page.waitForSelector('.lib-from');
    await page.locator('.lib-from').click();
    await page.locator('.menu-list [role=menuitem]', { hasText: 'A web page' }).click();
    await page.waitForSelector('.adding-url:not([hidden]) .adding-url-in');
    await page.fill('.adding-url-in', 'https://example.org/reading-list');
    // Click empty bare shelf space (top-right margin of Library page, clear of any links).
    await page.mouse.click(1200, 120);
    await page.waitForTimeout(100);
    const kept = await page.evaluate(() => ({
      hidden: document.querySelector('.adding-url')?.hidden,
      val: document.querySelector('.adding-url-in')?.value,
    }));
    assert.deepEqual(kept, { hidden: false, val: 'https://example.org/reading-list' }, `outside click dropped typed URL: ${JSON.stringify(kept)}`);

    // Clearing the field and clicking outside still dismisses cleanly.
    await page.fill('.adding-url-in', '');
    await page.mouse.click(1200, 120);
    await page.waitForFunction(() => document.querySelector('.adding-url')?.hidden);
  });

  await runner.check('no page errors', () => must(!errors.length, errors.join(' | ')));
} finally {
  if (browser) await browser.close();
  if (srv) await srv.stop();
  if (archiveDir) fs.rmSync(archiveDir, { recursive: true, force: true });
}
process.exit(runner.finish() ? 1 : 0);
