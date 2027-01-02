#!/usr/bin/env node
// Notes, small things of an ordinary week: Find knows a day by all your words and shows a table as it reads, the old address of a
// template leads to it, and a note beside a book that the archive refuses while you are elsewhere is still kept.
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { authenticateContext, createRunner, createSampleEpub, importEpubApi, launchBrowser, patient, startRealServer, waitForCondition } from './ui-harness.mjs';

const runner = createRunner(), errors = []; let srv = null, browser = null, page = null;
const post = async (url, body) => { const r = await fetch(srv.baseUrl + url, { method: 'POST', headers: { ...srv.headers, 'Content-Type': 'application/json' }, body: JSON.stringify(body) }); assert.ok(r.ok, `${url}: ${r.status}`); return r.json(); };
const open = async (hash) => { await page.goto('about:blank'); await page.goto(`${srv.baseUrl}/ui/index.html?fresh&nohint&theme=mordant#${hash}`); await page.waitForSelector('.page'); };
/** What Find shows for some words: each row with what it says, the words it was found by in [ ]. */
const find = async (words, until) => { await page.fill('.nc-find', words); return page.waitForFunction((until) => { const rows = [...document.querySelectorAll('.nc-hit')].map((x) => x.querySelector('.nc-t').textContent + ': ' + [...(x.querySelector('.nc-say')?.childNodes || [])].map((n) => (n.nodeName === 'MARK' ? `[${n.textContent}]` : n.textContent)).join('').replace(/\s+/g, ' ')); return rows.some((x) => x.startsWith(until)) && rows; }, until).then((x) => x.jsonValue()); };

try {
  srv = await startRealServer(); browser = await launchBrowser();
  const root = path.join(srv.archiveDir, 'memory', 'notes'); fs.mkdirSync(root, { recursive: true });
  fs.writeFileSync(path.join(root, 'Chapters.md'), '# Chapters\n\n| No | Name | Where |\n| --- | --- | --- |\n' + Array.from({ length: 30 }, (_, i) => `| ${i + 1} | The ${['flood', 'letter', 'quay'][i % 3]} | Room ${i} |`).join('\n') + '\n');
  fs.writeFileSync(path.join(root, 'Cellar.md'), 'The lamp was cold, and nobody had brought any oil up from the cellar.\n');
  await post('/api/memory', { date: '2026-12-20', title: '20 December 2026', body: 'We filled the lamp again.\n\nLater the oil ran out.' });
  const { work } = await importEpubApi(srv.baseUrl, createSampleEpub(), 'soundings.epub');
  const c = await browser.newContext({ viewport: { width: 1280, height: 800 }, reducedMotion: 'reduce' }); await authenticateContext(c, srv);
  page = await c.newPage(); page.setDefaultTimeout(patient(9000)); page.on('pageerror', (e) => errors.push(e.message));

  await runner.check('Find: every word is looked for by itself, in your days as in your notes, and lit where it stands', async () => {
    await open('human-memory'); await page.waitForSelector('.nc-find'); const got = await find('oil lamp', '20 December');
    assert.ok(got.includes('Cellar: The [lamp] was cold, and nobody had brought any [oil] up from the cellar.'), got.join('\n')); assert.ok(got.includes('20 December 2026: We filled the [lamp] again. Later the [oil] ran out.'), got.join('\n'));
  });
  await runner.check('Find: a row far down in a table is read without its bars', async () => {
    const got = (await find('room 21', 'Chapters')).find((x) => x.startsWith('Chapters')); assert.match(got, /\[Room\] \[21\]|\[Room 21\]/); assert.doesNotMatch(got, /\|/); assert.match(got, / · The flood · /);
  });
  await runner.check('back to a template that got another name leads to it', async () => {
    const { template } = await post('/api/templates', { name: 'Plain', kind: 'note', content: 'Who, where, when.\n' }); await open('human-memory/templates/' + template.id.split('/').map(encodeURIComponent).join('/'));
    await page.fill('textarea.ns-title', 'Scene'); await page.evaluate(() => { location.hash = '#library'; }); await page.waitForSelector('.page.library');
    await waitForCondition(async () => (await (await fetch(srv.baseUrl + '/api/templates', { headers: srv.headers })).json()).templates.some((t) => t.name === 'Scene'), 'it has no other name'); await page.goBack();
    await page.waitForFunction(() => document.querySelector('textarea.ns-title')?.value === 'Scene' && document.querySelector('.sheet')?.innerText.includes('Who, where, when.')); await page.goBack().catch(() => {});
  });
  await runner.check('a note beside a book that is refused after you have gone is kept, said to be unsaved, and sent again', async () => {
    const text = `t-${work.id.slice(2)}-1`, { annotation } = await post('/api/annotations', { workId: work.id, textId: text, target: `${text}:1`, block: `${text}:1`, start: 0, end: 5, quote: 'The s', note: 'First words.', kind: 'note' });
    await open('human-memory/daybook'); const row = page.locator(`[data-id="${annotation.id}"]`); await row.waitFor(); let no = null; const refused = new Promise((r) => { no = r; });
    await page.route('**/api/annotations/*', async (r) => { if (r.request().method() !== 'PATCH') return r.continue(); await refused; return r.fulfill({ status: 500, contentType: 'application/json', body: '{"error":"No"}' }); });
    await row.getByRole('button', { name: 'Edit' }).click(); await row.locator('textarea').fill('What I came to think of it.'); await page.keyboard.press('Enter'); await page.evaluate(() => { location.hash = '#library'; }); await page.waitForSelector('.page.library'); no();
    await page.waitForFunction(() => !document.getElementById('unsent').hidden); await page.unroute('**/api/annotations/*'); await page.evaluate(() => dispatchEvent(new Event('online')));
    await waitForCondition(async () => fs.readFileSync(path.join(srv.archiveDir, 'notes', work.id + '.jsonl'), 'utf8').includes('What I came to think of it.'), 'the words are lost', 15000);
  });
  await runner.check('words that are refused late do not take the place of what you wrote there since', async () => {
    const text = `t-${work.id.slice(2)}-1`, { annotation } = await post('/api/annotations', { workId: work.id, textId: text, target: `${text}:1`, block: `${text}:1`, start: 6, end: 9, quote: 'and', note: 'One.', kind: 'note' }), row = page.locator(`[data-id="${annotation.id}"]`);
    const edit = async (words) => { await page.evaluate(() => { location.hash = '#human-memory/daybook'; }); await row.getByRole('button', { name: 'Edit' }).click(); await row.locator('textarea').fill(words); await page.keyboard.press('Enter'); };
    await open('human-memory/daybook'); let no = null, first = true; const refused = new Promise((r) => { no = r; });
    await page.route('**/api/annotations/*', async (r) => { if (r.request().method() !== 'PATCH' || !first) return r.continue(); first = false; await refused; return r.fulfill({ status: 500, contentType: 'application/json', body: '{"error":"No"}' }); });
    const file = () => fs.readFileSync(path.join(srv.archiveDir, 'notes', work.id + '.jsonl'), 'utf8').trim().split('\n').map((x) => JSON.parse(x)).filter((x) => x.id === annotation.id).at(-1).note;
    await edit('The older words.'); await page.evaluate(() => { location.hash = '#library'; }); await page.waitForSelector('.page.library'); await edit('The newer words.'); await waitForCondition(() => file() === 'The newer words.', 'the second was not saved');
    const again = page.waitForResponse((r) => r.request().method() === 'PATCH' && r.status() === 409); no(); await again; assert.equal(file(), 'The newer words.'); assert.ok(await page.evaluate(() => Object.values(localStorage).some((x) => x.includes('The older words.'))), 'the older ones are not kept');
  });
  await runner.check('Daybook, folder, Search and Settings Keys stay uncropped at 150% scale and in Legenda', async () => {
    fs.mkdirSync(path.join(root, 'Reading'), { recursive: true });
    fs.writeFileSync(path.join(root, 'Reading', 'Soundings.md'), '# Soundings\n\nWalked across the winter harbour to read the tide gauge.\n');
    await page.setViewportSize({ width: 1280, height: 800 });
    await page.goto(`${srv.baseUrl}/ui/index.html?fresh&nohint&theme=proof&light=night#human-memory/daybook`);
    await page.waitForSelector('.db-day');
    await page.evaluate(() => { document.documentElement.style.fontSize = '24px'; window.dispatchEvent(new Event('resize')); });
    await page.evaluate(() => new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r))));
    const leafW = await page.$eval('.nt-leaf', (el) => el.getBoundingClientRect().width);
    assert.ok(leafW >= 400, `nt-leaf collapsed at 1280@150% (${Math.round(leafW)}px)`);
    await page.evaluate(() => { document.documentElement.style.fontSize = ''; window.dispatchEvent(new Event('resize')); });
    await page.evaluate(() => new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r))));
    const smallBtns = await page.evaluate(() =>
      [...document.querySelectorAll('button.db-then.is-day, button.sheet-end, button.fe-year, button.p-year, button.p-month')]
        .filter((b) => { const r = b.getBoundingClientRect(); return r.width > 0 && r.height > 0 && r.height < 23.5; })
        .map((b) => `${b.className}:${Math.round(b.getBoundingClientRect().height)}`)
    );
    assert.deepEqual(smallBtns, [], `Daybook buttons shorter than 24px: ${smallBtns.join(', ')}`);

    await page.goto(`${srv.baseUrl}/ui/index.html?fresh&nohint&theme=legenda&light=night#human-memory/f/Reading`);
    await page.waitForSelector('.fp .ns-title');
    await page.evaluate(() => document.fonts.ready);
    const clipY = await page.$eval('.fp .ns-title', (el) => el.scrollHeight - el.clientHeight);
    assert.ok(clipY <= 4, `Legenda folder title clipped vertically (${clipY}px)`);

    await page.setViewportSize({ width: 1024, height: 768 });
    await page.goto(`${srv.baseUrl}/ui/index.html?fresh&nohint&theme=legenda&light=night#settings/keys`);
    await page.waitForSelector('.set-places button');
    const narrowKeys = await page.$$eval('.set-places button', (els) =>
      els.filter((b) => b.getBoundingClientRect().width < 23.5).map((b) => `${b.textContent.trim()}:${Math.round(b.getBoundingClientRect().width)}`)
    );
    assert.deepEqual(narrowKeys, [], `Settings Keys buttons narrower than 24px: ${narrowKeys.join(', ')}`);
  });
  await runner.check('choosing across blocks in a note: Backspace, Step back, Ctrl+Z, typing over, Ctrl+C and Ctrl+X keep outside bytes exact', async () => {
    const KEEP_HEAD = [
      '---',
      'by: claude',
      'status: draft',
      'tags: [audit, harbour]',
      '---',
      '',
      '## Keep Section',
      '',
      '| Instrument | State |',
      '| --- | --- |',
      '| Brass quadrant | Oiled |',
      '',
      '- [x] Checked low-water datum',
      '- [ ] Inspect north pier bolts',
      '',
      '```js',
      'const datumShift = 14;',
      '```',
      '',
      'Cross-reference [[Cellar]] and [Harbour Chart](https://example.org/chart).',
      '',
      '',
    ].join('\n');
    const DISCARD = [
      '## Discard Section',
      '',
      'First cuttable paragraph with *italics* inside.',
      '',
      'Second cuttable paragraph with **bold** words.',
    ].join('\n');
    const TAIL = '\n\nFinal closing note stays intact.\n';
    const FULL = KEEP_HEAD + DISCARD + TAIL;
    const notePath = path.join(root, 'Audit-Report.md');
    fs.writeFileSync(notePath, FULL);
    const onDisk = () => fs.readFileSync(notePath, 'utf8');

    await page.setViewportSize({ width: 1280, height: 800 });
    await open('human-memory/n/Audit-Report.md');
    await page.waitForSelector('.sheet .md-block');

    const dragSpan = async (startText, endText) => {
      const pts = await page.evaluate(([a, b]) => {
        const sheet = document.querySelector('.sheet');
        const findPoint = (needle, atEnd) => {
          const w = document.createTreeWalker(sheet, NodeFilter.SHOW_TEXT);
          for (let n = w.nextNode(); n; n = w.nextNode()) {
            const idx = n.data.indexOf(needle);
            if (idx < 0) continue;
            const r = document.createRange();
            r.setStart(n, idx);
            r.setEnd(n, idx + needle.length);
            const rect = r.getBoundingClientRect();
            return { x: atEnd ? rect.right - 1 : rect.left + 1, y: rect.top + rect.height / 2 };
          }
          return null;
        };
        return { a: findPoint(a, false), b: findPoint(b, true) };
      }, [startText, endText]);
      assert.ok(pts.a && pts.b, `could not locate drag endpoints "${startText}" .. "${endText}"`);
      await page.mouse.move(pts.a.x, pts.a.y);
      await page.mouse.down();
      await page.mouse.move((pts.a.x + pts.b.x) / 2, (pts.a.y + pts.b.y) / 2, { steps: 4 });
      await page.mouse.move(pts.b.x, pts.b.y, { steps: 4 });
      await page.mouse.up();
    };

    // 1. Ctrl+C copies plain Markdown and changes zero bytes
    await dragSpan('Discard Section', 'words.');
    const copied = await page.evaluate(() => {
      const dt = new DataTransfer();
      document.activeElement.dispatchEvent(new ClipboardEvent('copy', { clipboardData: dt, bubbles: true, cancelable: true }));
      return dt.getData('text/plain');
    });
    assert.equal(copied, DISCARD, 'Ctrl+C must take the exact plain Markdown');
    assert.equal(onDisk(), FULL, 'Ctrl+C must not alter the note');

    // 2. Backspace removes the chosen blocks while leaving front matter, table, ticks, code block, links and tail byte-for-byte identical
    const expectedRemoved = KEEP_HEAD + 'Final closing note stays intact.\n';
    await page.keyboard.press('Backspace');
    await page.waitForSelector('#toast:not([hidden]) button:has-text("Step back")');
    await waitForCondition(() => onDisk() === expectedRemoved, 'Backspace did not remove only the chosen span byte-for-byte');
    assert.equal(onDisk(), expectedRemoved, 'nothing outside the Backspace choice may change by a byte');

    // 3. One Step back brings back the whole piece at once, byte for byte
    await page.click('#toast button:has-text("Step back")');
    await waitForCondition(() => onDisk() === FULL, 'Step back did not restore the full note byte-for-byte');
    assert.equal(onDisk(), FULL, 'Step back restored exact bytes');

    // 4. Backspace again + one Ctrl+Z brings back the whole piece at once, byte for byte
    await dragSpan('Discard Section', 'words.');
    await page.keyboard.press('Backspace');
    await waitForCondition(() => onDisk() === expectedRemoved, 'second Backspace failed');
    await page.keyboard.press('Control+z');
    await waitForCondition(() => onDisk() === FULL, 'Ctrl+Z did not restore the full note byte-for-byte');
    assert.equal(onDisk(), FULL, 'Ctrl+Z restored exact bytes');

    // 5. Ctrl+X takes exact plain Markdown, removes only the chosen span, and Step back restores it byte for byte
    await page.keyboard.press('Escape');
    await dragSpan('Discard Section', 'words.');
    const cutText = await page.evaluate(() => {
      const dt = new DataTransfer();
      document.activeElement.dispatchEvent(new ClipboardEvent('cut', { clipboardData: dt, bubbles: true, cancelable: true }));
      return dt.getData('text/plain');
    });
    assert.equal(cutText, DISCARD, 'Ctrl+X must take exact plain Markdown');
    await page.waitForSelector('#toast:not([hidden]) button:has-text("Step back")');
    await waitForCondition(() => onDisk() === expectedRemoved, 'Ctrl+X did not save exact remaining bytes');
    await page.click('#toast button:has-text("Step back")');
    await waitForCondition(() => onDisk() === FULL, 'Step back after Ctrl+X did not restore exact bytes');

    // 6. Typing over the chosen words (starting with shortcut letter "t") replaces them without triggering theme switch or altering outside bytes
    const themeBefore = await page.evaluate(() => document.documentElement.dataset.theme);
    await dragSpan('Discard Section', 'words.');
    await page.keyboard.type('the tide turned');
    await page.keyboard.press('Escape');
    const expectedTyped = KEEP_HEAD + 'the tide turned' + TAIL;
    await waitForCondition(() => onDisk() === expectedTyped, 'typing over chosen words did not replace exact span');
    assert.equal(await page.evaluate(() => document.documentElement.dataset.theme), themeBefore, 'typing over chosen words must not trigger theme shortcut');
    assert.equal(onDisk(), expectedTyped, 'typing over chosen words left every outside byte intact');
  });

  await runner.check('sideways release beside the page clamps to that line, and Step back merges over external edits, later typing, and page changes without making a copy', async () => {
    const EIGHT = [
      'Paragraph one stays whole.',
      'Paragraph two has middle words here.',
      'Paragraph three ends the drag.',
      'Paragraph four stays untouched.',
      'Paragraph five stays untouched.',
      'Paragraph six stays untouched.',
      'Paragraph seven stays untouched.',
      'Paragraph eight closes the note.',
    ].join('\n\n') + '\n';
    const noteRel = 'Drag/Eight.md';
    const otherRel = 'Drag/Other.md';
    const noteAbs = path.join(root, noteRel);
    const otherAbs = path.join(root, otherRel);
    fs.mkdirSync(path.dirname(noteAbs), { recursive: true });
    fs.writeFileSync(noteAbs, EIGHT);
    fs.writeFileSync(otherAbs, 'Other note body.\n');
    await fetch(`${srv.baseUrl}/api/notes/tree?sync=1`, { headers: srv.headers });

    const onDisk = () => fs.readFileSync(noteAbs, 'utf8');
    const folderFiles = () => fs.readdirSync(path.dirname(noteAbs)).sort();
    const openEight = async () => {
      await open(`human-memory/n/${encodeURIComponent(noteRel)}`);
      await page.waitForSelector('.sheet .md-block');
      await page.waitForFunction(() => document.querySelector('.sheet')?.textContent?.includes('Paragraph eight'));
    };

    await openEight();

    const paraPoint = (needle, where = 'mid') => page.evaluate(([s, w]) => {
      const sheet = document.querySelector('.sheet');
      const tw = document.createTreeWalker(sheet, NodeFilter.SHOW_TEXT);
      for (let n = tw.nextNode(); n; n = tw.nextNode()) {
        const idx = n.data.indexOf(s);
        if (idx < 0) continue;
        const r = document.createRange();
        r.setStart(n, idx);
        r.setEnd(n, idx + s.length);
        const rect = r.getBoundingClientRect();
        const x = w === 'start' ? rect.left + 1 : w === 'end' ? rect.right - 1 : rect.left + rect.width / 2;
        return { x, y: rect.top + rect.height / 2 };
      }
      return null;
    }, [needle, where]);

    // 1a. Press middle of paragraph 2, drag to paragraph 3, carry on right and release beside the page (x=1270)
    const p2Mid = await paraPoint('middle words', 'mid');
    const p3Mid = await paraPoint('Paragraph three', 'mid');
    await page.mouse.move(p2Mid.x, p2Mid.y);
    await page.mouse.down();
    await page.mouse.move(p3Mid.x, p3Mid.y, { steps: 4 });
    await page.mouse.move(1270, p3Mid.y, { steps: 4 });
    await page.mouse.up();
    await page.keyboard.press('Delete');
    await waitForCondition(() => onDisk() !== EIGHT, 'right-release Delete did not edit note');
    const afterRight = onDisk();
    assert.ok(afterRight.includes('Paragraph one stays whole.'), 'right release must keep paragraph 1: ' + afterRight);
    assert.ok(afterRight.includes('Paragraph four stays untouched.') && afterRight.includes('Paragraph eight closes the note.'), 'right release must NOT select to end of note: ' + afterRight);
    await page.keyboard.press('Control+z');
    await waitForCondition(() => onDisk() === EIGHT, 'Ctrl+Z after right release failed');

    // 1b. Press middle of paragraph 2, drag to paragraph 3, carry on left over the rail and release (x=120)
    await page.keyboard.press('Escape');
    await page.mouse.move(p2Mid.x, p2Mid.y);
    await page.mouse.down();
    await page.mouse.move(p3Mid.x, p3Mid.y, { steps: 4 });
    await page.mouse.move(120, p3Mid.y, { steps: 4 });
    await page.mouse.up();
    await page.keyboard.press('Delete');
    await waitForCondition(() => onDisk() !== EIGHT, 'left-release Delete did not edit note');
    const afterLeft = onDisk();
    assert.ok(afterLeft.includes('Paragraph one stays whole.'), 'left release must NOT turn around and take paragraph 1: ' + afterLeft);
    assert.ok(afterLeft.includes('Paragraph two has '), 'left release must NOT take start of paragraph 2: ' + afterLeft);
    assert.ok(afterLeft.includes('Paragraph four stays untouched.') && afterLeft.includes('Paragraph eight closes the note.'), 'left release must keep paragraphs 4..8: ' + afterLeft);
    await page.keyboard.press('Control+z');
    await waitForCondition(() => onDisk() === EIGHT, 'Ctrl+Z after left release failed');

    const deleteTwoAndThree = async () => {
      await page.keyboard.press('Escape');
      const a = await paraPoint('Paragraph two', 'start');
      const b = await paraPoint('the drag.', 'end');
      await page.mouse.move(a.x, a.y);
      await page.mouse.down();
      await page.mouse.move(b.x, b.y, { steps: 5 });
      await page.mouse.up();
      await page.keyboard.press('Delete');
      await page.waitForSelector('#toast:not([hidden]) button:has-text("Step back")');
      await waitForCondition(() => !onDisk().includes('Paragraph two') && !onDisk().includes('Paragraph three'), 'paragraphs 2-3 not removed');
    };

    const clickStepBack = async () => {
      const done = page.waitForResponse(
        r => r.url().includes('/api/notes/file') && r.request().method() === 'PUT' && (r.request().postData() || '').includes('Paragraph two'),
      );
      await page.click('#toast button:has-text("Step back")');
      await done;
    };

    const resetEight = async (label) => {
      // Leave the note cleanly before resetting the fixture file so test teardown never creates a conflict with an in-flight save.
      await page.goto('about:blank');
      assert.deepEqual(folderFiles(), ['Eight.md', 'Other.md'], `leaving after ${label} must not create a conflict copy`);
      fs.writeFileSync(noteAbs, EIGHT);
      await openEight();
    };

    // 2. External edit on disk before Step back -> both removed paragraphs AND external line stand on disk
    await deleteTwoAndThree();
    fs.appendFileSync(noteAbs, '\nAdded by another program.\n');
    await clickStepBack();
    await waitForCondition(() => onDisk().includes('Paragraph two') && onDisk().includes('Added by another program.'), 'Step back failed to merge over external disk edit: ' + onDisk());
    assert.ok(onDisk().includes('Paragraph three ends the drag.'), 'paragraph 3 missing after external merge');
    assert.deepEqual(folderFiles(), ['Eight.md', 'Other.md'], 'no conflict copy after external merge');

    await resetEight('external merge');

    // 3. Type more words in paragraph 8 before pressing Step back -> removed paragraphs return AND newly typed words stay
    await deleteTwoAndThree();
    await page.locator('.sheet .md-block', { hasText: 'Paragraph eight' }).click();
    await page.waitForSelector('.sheet textarea.md-edit');
    await page.keyboard.press('End');
    await page.keyboard.type(' Typed later.');
    await page.locator('.ns-title').click();
    await waitForCondition(() => onDisk().includes('Typed later.'), 'later typing did not save');
    await clickStepBack();
    await waitForCondition(() => onDisk().includes('Paragraph two') && onDisk().includes('Typed later.'), 'Step back dropped later typing or did not restore removal: ' + onDisk());
    assert.ok(onDisk().includes('Paragraph three ends the drag.'), 'paragraph 3 missing after typing merge');
    assert.deepEqual(folderFiles(), ['Eight.md', 'Other.md'], 'no conflict copy after typing merge');

    await resetEight('typing merge');

    // 4a. Leave to Other.md, return to Eight.md, type at the end, then press Step back -> merges into Eight.md with ZERO "(yours)" copy
    await deleteTwoAndThree();
    await page.evaluate(h => { location.hash = h; }, `#human-memory/n/${encodeURIComponent(otherRel)}`);
    await page.waitForFunction(() => document.querySelector('.sheet')?.textContent?.includes('Other note body'));
    await page.evaluate(h => { location.hash = h; }, `#human-memory/n/${encodeURIComponent(noteRel)}`);
    await page.waitForFunction(() => document.querySelector('.sheet')?.textContent?.includes('Paragraph eight'));
    await page.locator('.sheet .md-block', { hasText: 'Paragraph eight' }).click();
    await page.waitForSelector('.sheet textarea.md-edit');
    await page.keyboard.press('End');
    await page.keyboard.type(' Returned edit.');
    await page.locator('.ns-title').click();
    await waitForCondition(() => onDisk().includes('Returned edit.'), 'returned edit did not save');
    await clickStepBack();
    await waitForCondition(() => onDisk().includes('Paragraph two') && onDisk().includes('Returned edit.'), 'Step back after return failed: ' + onDisk());
    assert.deepEqual(folderFiles(), ['Eight.md', 'Other.md'], 'Step back after return must NEVER create a (yours) copy');

    await resetEight('return merge');

    // 4b. Leave to Other.md and press Step back while still on Other.md -> restores Eight.md on disk and hides toast
    await deleteTwoAndThree();
    await page.evaluate(h => { location.hash = h; }, `#human-memory/n/${encodeURIComponent(otherRel)}`);
    await page.waitForFunction(() => document.querySelector('.sheet')?.textContent?.includes('Other note body'));
    await page.click('#toast button:has-text("Step back")');
    await waitForCondition(() => onDisk() === EIGHT, 'off-page Step back did not restore Eight.md');
    await page.waitForSelector('#toast[hidden]', { state: 'attached' });
    assert.deepEqual(folderFiles(), ['Eight.md', 'Other.md'], 'off-page Step back must NEVER create a (yours) copy');
  });

  await runner.check('no script error', async () => { assert.deepEqual(errors, []); });
} finally { await browser?.close(); await srv?.stop(); }
process.exitCode = runner.finish() ? 1 : 0;
