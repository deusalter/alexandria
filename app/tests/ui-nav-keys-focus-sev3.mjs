#!/usr/bin/env node
// Navigation keyboard & focus severity-3 regressions:
// 1. Reader: G opens Go to page on text, is held while Contents (.page-panel) lies over the page
//    (Ctrl+K still opens Search), and falls back to Search on a scan-only PDF.
// 2. Settings -> Keys: single printable ASCII shortcut keys carry .one display class; non-ASCII symbols do not.
// 3. Last answer opened from Search and closed with Esc returns focus to the reading/note surface, never #main.
// 4. Escape consistency across Export author field (Studio overlay & standalone page), Questions new-question input,
//    From Obsidian path (including Tab then Escape), and Calibre path across archive refresh.
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { authenticateContext, createRunner, launchBrowser, seedStarterArchive, startRealServer } from './ui-harness.mjs';

const runner = createRunner();
const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'alex-nav-sev3-'));
const errors = [];
let srv = null, browser = null;

function buildBlankPdf({ title = 'Harbour Plates', author = 'N. Reed' } = {}) {
  const objs = [
    '<< /Type /Catalog /Pages 2 0 R >>',
    '<< /Type /Pages /Count 1 /Kids [3 0 R] >>',
    '<< /Type /Page /Parent 2 0 R /MediaBox [0 0 612 792] >>',
    `<< /Title (${title}) /Author (${author}) >>`,
  ];
  let out = '%PDF-1.4\n';
  const offsets = [0];
  for (let i = 0; i < objs.length; i++) {
    offsets.push(out.length);
    out += `${i + 1} 0 obj\n${objs[i]}\nendobj\n`;
  }
  const xref = out.length;
  out += `xref\n0 ${objs.length + 1}\n0000000000 65535 f \n`;
  for (let i = 1; i <= objs.length; i++) out += `${String(offsets[i]).padStart(10, '0')} 00000 n \n`;
  out += `trailer\n<< /Size ${objs.length + 1} /Root 1 0 R /Info 4 0 R >>\nstartxref\n${xref}\n%%EOF\n`;
  return Buffer.from(out, 'ascii');
}

function seedExtras(archiveDir) {
  // Add a scan-only PDF work (scanned: true, sourceFormat: 'pdf', zero text blocks) for Reader G fallback test.
  const scanId = 'w-scan-plates';
  const scanDir = path.join(archiveDir, 'books', scanId);
  fs.mkdirSync(path.join(scanDir, 'text'), { recursive: true });
  fs.writeFileSync(path.join(scanDir, 'meta.json'), JSON.stringify({
    id: scanId,
    title: 'Harbour Plates',
    author: 'N. Reed',
    sourceFormat: 'pdf',
    scanned: true,
    pageCount: 1,
    textIds: ['t-scan-plates-01'],
    sourceHash: 'cd'.repeat(32),
  }, null, 2));
  fs.writeFileSync(path.join(scanDir, 'text', '001.json'), JSON.stringify({
    id: 't-scan-plates-01',
    n: 1,
    title: 'Plates',
    blocks: [],
    footnotes: [],
  }, null, 2));
  fs.writeFileSync(path.join(scanDir, 'source.pdf'), buildBlankPdf());

  // Add a note for Notes Last-answer focus check (in archiveDir/memory/notes).
  const notesDir = path.join(archiveDir, 'memory', 'notes');
  fs.mkdirSync(notesDir, { recursive: true });
  fs.writeFileSync(path.join(notesDir, 'Coast.md'), '# Coast\n\nA steady note on tidal marks.\n');
}

try {
  seedStarterArchive(dir);
  seedExtras(dir);
  [srv, browser] = await Promise.all([startRealServer({ archiveDir: dir, keepArchive: true }), launchBrowser()]);
  const api = async (method, url, body) => {
    const res = await fetch(srv.baseUrl + url, {
      method,
      headers: { ...srv.headers, 'Content-Type': 'application/json' },
      body: body !== undefined ? JSON.stringify(body) : undefined,
    });
    return { status: res.status, json: await res.json().catch(() => ({})) };
  };
  assert.ok((await fetch(`${srv.baseUrl}/api/notes/tree?sync=1`, { headers: srv.headers })).ok, 'notes tree sync failed');

  // Create a real manuscript with a saved byline for Export & Questions checks.
  const { json: madeMs } = await api('POST', '/api/manuscripts', { title: 'Tide Notes', kind: 'essay' });
  const msId = madeMs.manuscript.id;
  await api('PATCH', `/api/manuscripts/${msId}`, { byline: 'A. Writer' });
  const d0 = (await api('GET', `/api/manuscripts/${msId}/draft`)).json;
  const baseRevs = Object.fromEntries(Object.entries(d0.texts || {}).map(([k, v]) => [k, v.rev]));
  await api('PUT', `/api/manuscripts/${msId}/draft`, {
    base: baseRevs,
    orderRev: d0.orderRev,
    order: [{ n: 1, title: 'Opening' }],
    texts: { '01': 'First paragraph of the draft.\n\nSecond paragraph of the draft.' },
  });

  const ctx = await browser.newContext({ viewport: { width: 1280, height: 800 }, reducedMotion: 'reduce' });
  await authenticateContext(ctx, srv);
  const page = await ctx.newPage();
  page.setDefaultTimeout(20000);
  page.on('pageerror', e => errors.push(e.message));
  await page.route('**/api/agents', r => r.fulfill({ json: [{ id: 'claude', installed: true }, { id: 'codex', installed: true }] }));
  await page.route('**/api/import/found*', r => r.fulfill({ json: { obsidian: [] } }));
  await page.route('**/api/import/calibre/where*', r => r.fulfill({ json: { folder: '' } }));

  const goHash = async (hash) => {
    await page.evaluate(async h => { (await import('/ui/js/router.js')).go(h); }, hash);
  };

  await page.goto(`${srv.baseUrl}/ui/index.html?fresh&nohint&theme=mordant&light=day#library`, { waitUntil: 'load', timeout: 45000 });
  await page.waitForSelector('.page.library');
  const firstWorkId = await page.evaluate(() => {
    const w = ALEXANDRIA.works.find(x => x.id !== 'w-scan-plates' && !x.guide) || ALEXANDRIA.works.find(x => x.id !== 'w-scan-plates');
    return w?.id || null;
  });
  assert.ok(firstWorkId, 'expected a seeded book');

  // 1. Reader G: opens Go to page on text, is held while Contents panel lies over the page (Ctrl+K still opens Search),
  //    and falls back to Search on a scan-only PDF.
  await runner.check('Reader: G opens Go to page on text, is held in Contents panel, and falls back to Search on scan-only PDF', async () => {
    await goHash('#reader/' + firstWorkId);
    await page.waitForSelector('.reader .column [data-block]');

    // Normal reading page: G opens Go to page (not Search).
    await page.locator('.reader .column').first().focus();
    await page.keyboard.press('g');
    await page.waitForSelector('.goto-line:not([hidden]) .goto-input');
    assert.equal(await page.locator('#finder:not([hidden])').count(), 0, 'G on normal page should open Go to page, not Search');
    await page.keyboard.press('Escape');
    await page.waitForFunction(() => document.querySelector('.goto-line')?.hidden === true);

    // Open Contents panel (C): bare G is held while the panel lies over the page (keys.js OVER rule); Ctrl+K still opens Search.
    await page.keyboard.press('c');
    await page.waitForSelector('.page-panel:not([hidden])');
    const panelTarget = page.locator('.page-panel:not([hidden]) [role="option"], .page-panel:not([hidden]) button').first();
    await panelTarget.focus();
    await page.keyboard.press('g');
    await page.waitForTimeout(450);
    assert.equal(await page.locator('#finder:not([hidden])').count(), 0, 'bare G while Contents lies over the page must stay held, not open Search');
    assert.equal(await page.locator('.goto-line:not([hidden])').count(), 0, 'bare G while Contents lies over the page must not open Go to page');
    assert.equal(await page.locator('.page-panel:not([hidden])').count(), 1, 'Contents panel stays open after held bare G');
    await page.keyboard.press('Control+k');
    await page.waitForSelector('#finder:not([hidden]) input');
    await page.keyboard.press('Escape');
    await page.waitForFunction(() => document.getElementById('finder')?.hidden === true);
    await page.keyboard.press('Escape');
    await page.waitForFunction(() => !document.querySelector('.page-panel:not([hidden])'));

    // Scan-only PDF: G falls back to Search instead of doing nothing.
    await goHash('#reader/t-scan-plates-01');
    await page.waitForSelector('.page.reader');
    await page.waitForFunction(() => location.hash.includes('t-scan-plates-01'));
    await page.evaluate(() => document.getElementById('main')?.focus());
    await page.keyboard.press('g');
    await page.waitForSelector('#finder:not([hidden]) input');
    await page.keyboard.press('Escape');
    await page.waitForFunction(() => document.getElementById('finder')?.hidden === true);
  });

  // 2. Settings -> Keys: single printable ASCII keys carry .one; non-ASCII single chars do not.
  await runner.check('Settings -> Keys gives .one display class to single printable ASCII shortcuts', async () => {
    await goHash('#settings/keys');
    await page.waitForSelector('.set-sheet section:not([hidden]) dl');
    const inspect = await page.evaluate(() => {
      const out = [];
      for (const dd of document.querySelectorAll('.set-sheet dl dd')) {
        const text = dd.textContent.trim();
        out.push({ text, one: dd.classList.contains('one') });
      }
      return out;
    });
    const digit = inspect.find(x => x.text === '1');
    const atKey = inspect.find(x => x.text === '@');
    const letter = inspect.find(x => x.text === 'H');
    const combo = inspect.find(x => x.text.includes('Ctrl') || x.text.includes('⌘'));
    const nonAscii = inspect.find(x => /^.$/u.test(x.text) && !/^[ -~]$/.test(x.text));
    assert.ok(digit?.one, `expected single digit "1" to have .one: ${JSON.stringify(digit)}`);
    assert.ok(atKey?.one, `expected single ASCII "@" to have .one: ${JSON.stringify(atKey)}`);
    assert.ok(letter?.one, `expected single letter "H" to have .one: ${JSON.stringify(letter)}`);
    assert.equal(combo?.one, false, `expected multi-key combo not to have .one: ${JSON.stringify(combo)}`);
    assert.ok(nonAscii, 'expected at least one non-ASCII single-character shortcut (e.g. ⌫)');
    assert.equal(nonAscii.one, false, `non-ASCII symbol "${nonAscii.text}" must not get .one`);
  });

  // 3. Last answer opened from Search and closed with Esc returns focus to page surface (not #main).
  await runner.check('Last answer opened from Search and closed with Esc restores focus to the reading/note surface', async () => {
    await goHash('#reader/' + firstWorkId);
    await page.waitForSelector('.reader .column [data-block]');
    const { firstChapter, blockId } = await page.evaluate(() => ({
      firstChapter: location.hash.split('?')[0].replace(/^#reader\//, ''),
      blockId: document.querySelector('.reader .column [data-block]')?.dataset.block || '',
    }));

    // Seed a saved conversation via /api/summon stub so Search offers "Last answer".
    await page.route('**/api/summon', async r => {
      const body = JSON.parse(r.request().postData() || '{}');
      const conv = {
        id: 's-sev3-last',
        agent: body.agent || 'claude',
        prompt: body.prompt || 'What marks the tide?',
        response: 'A fixed datum marks the low-water tide.',
        date: '2026-12-31',
        anchor: body.anchor || { textId: firstChapter, block: blockId },
        turns: [
          { id: 't1', by: 'you', text: body.prompt || 'What marks the tide?', status: 'done', at: '2026-12-31T20:00:00.000Z' },
          { id: 't2', by: body.agent || 'claude', text: 'A fixed datum marks the low-water tide.', status: 'done', at: '2026-12-31T20:00:05.000Z' },
        ],
      };
      const payload = [
        `event: meta\ndata: ${JSON.stringify({ id: conv.id, turnId: 't2', agent: conv.agent })}\n\n`,
        `event: delta\ndata: ${JSON.stringify({ text: conv.response })}\n\n`,
        `event: done\ndata: ${JSON.stringify({ id: conv.id, turnId: 't2', text: conv.response, conversation: conv })}\n\n`,
      ].join('');
      await r.fulfill({ status: 200, contentType: 'text/event-stream', body: payload });
    });
    await page.route('**/api/conversations/s-sev3-last', r => r.fulfill({
      json: {
        conversation: {
          id: 's-sev3-last',
          agent: 'claude',
          prompt: 'What marks the tide?',
          response: 'A fixed datum marks the low-water tide.',
          date: '2026-12-31',
          anchor: { textId: firstChapter, block: blockId },
          turns: [
            { id: 't1', by: 'you', text: 'What marks the tide?', status: 'done', at: '2026-12-31T20:00:00.000Z' },
            { id: 't2', by: 'claude', text: 'A fixed datum marks the low-water tide.', status: 'done', at: '2026-12-31T20:00:05.000Z' },
          ],
        },
      },
    }));

    // Ask once, close, then open "Last answer" from Search and close with Esc.
    await page.locator('.reader .column').first().focus();
    await page.keyboard.press('a');
    await page.waitForSelector('.dlg textarea');
    await page.fill('.dlg textarea', 'What marks the tide?');
    await page.keyboard.press('Enter');
    await page.waitForFunction(() => document.querySelector('.dlg .ans-body')?.textContent.includes('fixed datum'));
    await page.keyboard.press('Escape');
    await page.waitForSelector('.dlg', { state: 'detached' });

    await page.keyboard.press('Control+k');
    await page.waitForFunction(() => [...document.querySelectorAll('#finder:not([hidden]) .fi-hit')].some(el => /Last answer|fixed datum/i.test(el.textContent || '')));
    for (let step = 0; step < 12; step++) {
      const onLast = await page.evaluate(() => /Last answer|fixed datum/i.test(document.querySelector('#finder .fi-hit[aria-selected="true"]')?.textContent || ''));
      if (onLast) break;
      await page.keyboard.press('ArrowDown');
    }
    assert.equal(await page.evaluate(() => /Last answer|fixed datum/i.test(document.querySelector('#finder .fi-hit[aria-selected="true"]')?.textContent || '')), true, 'expected Last answer row selected in Search');
    await page.keyboard.press('Enter');
    await page.waitForFunction(() => document.querySelector('.dlg .ans-body')?.textContent.includes('fixed datum'));
    await page.keyboard.press('Escape');
    await page.waitForSelector('.dlg', { state: 'detached' });

    const afterReader = await page.evaluate(() => ({
      id: document.activeElement?.id || '',
      cls: document.activeElement?.className || '',
      tag: document.activeElement?.tagName || '',
    }));
    assert.notEqual(afterReader.id, 'main', `Reader Esc after Search Last answer fell back to #main: ${JSON.stringify(afterReader)}`);
    assert.ok(afterReader.cls.includes('column') || afterReader.cls.includes('gloss'), `expected focus on Reader column/gloss, got ${JSON.stringify(afterReader)}`);

    // Also verify Notes has a place focus target (closing Ask on a Note returns to the note sheet/leaf, not #main).
    await goHash('#human-memory/n/Coast.md');
    await page.waitForSelector('.sheet');
    await page.evaluate(() => document.getElementById('main')?.focus());
    await page.keyboard.press('@');
    await page.waitForSelector('.dlg textarea');
    await page.keyboard.press('Escape');
    await page.waitForSelector('.dlg', { state: 'detached' });
    const afterNote = await page.evaluate(() => ({
      id: document.activeElement?.id || '',
      cls: document.activeElement?.className || '',
    }));
    assert.notEqual(afterNote.id, 'main', `Notes Esc after Ask fell back to #main: ${JSON.stringify(afterNote)}`);

    await page.unroute('**/api/summon');
    await page.unroute('**/api/conversations/s-sev3-last');
  });

  // 4. Escape consistency across Export (Studio overlay & standalone page), Questions, From Obsidian (Tab then Escape), and Calibre archive refresh.
  await runner.check('Escape is consistent across Export author, Questions new-question, From Obsidian Tab+Escape, and Calibre archive refresh', async () => {
    // 4a-i. Studio Export overlay (.desk-export): Escape 1 reverts unsaved author, Escape 2 steps to Pages, Escape 3 closes overlay.
    await goHash(`#studio/${msId}/01`);
    await page.waitForSelector('.writing-page .cm-content');
    await page.keyboard.press('Alt+c');
    await page.waitForSelector('.pp-drawer-foot button:has-text("Export")');
    await page.locator('.pp-drawer-foot button', { hasText: 'Export' }).first().click();
    await page.waitForSelector('.desk-export .press-by');
    await page.fill('.desk-export .press-by', 'A. Writer Overlay');
    await page.keyboard.press('Escape');
    assert.equal(await page.inputValue('.desk-export .press-by'), 'A. Writer', 'Studio Export overlay Escape 1 reverts unsaved author');
    assert.equal(await page.evaluate(() => document.activeElement?.classList.contains('press-by')), true, 'overlay focus stays in author after revert');
    await page.keyboard.press('Escape');
    assert.equal(await page.evaluate(() => document.activeElement?.classList.contains('press-hold')), true, 'Studio Export overlay Escape 2 moves focus to Pages');
    assert.equal(await page.locator('.desk-export').count(), 1, 'Studio Export overlay stays open on Escape 2');
    await page.keyboard.press('Escape');
    await page.waitForSelector('.desk-export', { state: 'detached' });

    // 4a-ii. Standalone Export page (#export/<msId>): Escape 1 reverts, Escape 2 steps to Pages, Escape 3 leaves Export.
    await goHash(`#export/${msId}`);
    await page.waitForSelector('.press-by');
    await page.fill('.press-by', 'A. Writer Edited');
    await page.keyboard.press('Escape');
    assert.equal(await page.inputValue('.press-by'), 'A. Writer', 'Export author Escape 1 reverts unsaved text');
    assert.equal(await page.evaluate(() => document.activeElement?.classList.contains('press-by')), true, 'focus stays in author after revert');
    await page.keyboard.press('Escape');
    assert.equal(await page.evaluate(() => document.activeElement?.classList.contains('press-hold')), true, 'Export author Escape 2 moves focus to Pages');
    assert.equal(await page.evaluate(() => location.hash), `#export/${msId}`, 'Export stays open on Escape 2');
    await page.keyboard.press('Escape');
    await page.waitForFunction(() => !location.hash.startsWith('#export'));

    // 4b. Questions new-question input: Escape 1 clears typed text, Escape 2 blurs out of field (staying on Questions), Escape 3 leaves.
    await goHash('#library');
    await page.waitForSelector('.page.library');
    await goHash(`#questions/${msId}`);
    await page.waitForSelector('.page.asking .new-question');
    await page.fill('.new-question', 'Draft question text');
    await page.keyboard.press('Escape');
    assert.equal(await page.inputValue('.new-question'), '', 'Questions Escape 1 clears new-question field');
    assert.equal(await page.evaluate(() => location.hash), `#questions/${msId}`, 'Questions Escape 1 stays on page');
    await page.keyboard.press('Escape');
    assert.equal(await page.evaluate(() => document.activeElement?.classList.contains('new-question')), false, 'Questions Escape 2 leaves field');
    assert.equal(await page.evaluate(() => location.hash), `#questions/${msId}`, 'Questions Escape 2 stays on page');
    await page.keyboard.press('Escape');
    await page.waitForFunction(() => location.hash === '#library');

    // 4c. From Obsidian (#human-memory/movein): typing a path, pressing Tab, then Escape stays on page and keeps the path; next Escape leaves.
    await goHash('#human-memory');
    await page.waitForSelector('.page.nts');
    await goHash('#human-memory/movein');
    await page.waitForSelector('.mv-where');
    await page.fill('.mv-where', 'unsent-vault-path');
    await page.keyboard.press('Tab');
    assert.equal(await page.evaluate(() => document.activeElement?.classList.contains('mv-where')), false, 'Tab moved focus out of .mv-where');
    await page.keyboard.press('Escape');
    assert.equal(await page.evaluate(() => location.hash), '#human-memory/movein', 'Tab then Escape must not discard typed path and leave immediately');
    assert.equal(await page.inputValue('.mv-where'), 'unsent-vault-path', 'typed path stays after Tab+Escape');
    await page.keyboard.press('Escape');
    await page.waitForFunction(() => location.hash.startsWith('#human-memory') && !location.hash.startsWith('#human-memory/movein'));

    // 4d. Calibre (#library/calibre): typing a path, blurring, and redrawing on archive refresh preserves typed path.
    await goHash('#library');
    await page.waitForSelector('.page.library');
    await goHash('#library/calibre');
    await page.waitForSelector('.cal-where');
    await page.fill('.cal-where', 'C:\\Temp\\My Calibre Books');
    await page.keyboard.press('Escape');
    assert.equal(await page.evaluate(() => document.activeElement?.classList.contains('cal-where')), false, 'Escape blurred .cal-where');
    assert.equal(await page.evaluate(() => location.hash), '#library/calibre', 'first Escape kept #library/calibre open');
    await page.evaluate(async () => { (await import('/ui/js/router.js')).redraw(); });
    await page.waitForSelector('.cal-where');
    assert.equal(await page.inputValue('.cal-where'), 'C:\\Temp\\My Calibre Books', 'archive redraw must preserve typed Calibre folder path');
    if (await page.evaluate(() => document.activeElement?.classList.contains('cal-where'))) {
      await page.keyboard.press('Escape');
    }
    await page.keyboard.press('Escape');
    await page.waitForFunction(() => location.hash === '#library');
  });

  await runner.check('zero uncaught page errors', () => assert.deepEqual(errors, []));
  await ctx.close();
} finally {
  await browser?.close();
  await srv?.stop(false);
  fs.rmSync(dir, { recursive: true, force: true, maxRetries: 5 });
}
process.exit(runner.finish() ? 1 : 0);
