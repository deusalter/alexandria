#!/usr/bin/env node
// UI test: ticking task boxes inside dataview TASK and tasks queries (including shifted lines,
// Step back, closed-to-agents notes, removed lines, and 1,700-note scale), live-rendered paragraphs
// and instant pasted pictures while typing, and empty Templates tiles without misleading numbers.
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { ensureArchiveLayout } from '../server/archive.mjs';
import { authenticateContext, createRunner, launchBrowser, startRealServer, waitForCondition } from './ui-harness.mjs';

const runner = createRunner();
const errors = [];

const PNG_A = Buffer.from(
  'iVBORw0KGgoAAAANSUhEUgAAAAIAAAACCAIAAAD91JpzAAAADklEQVR4nGP4z8DAwMDAxAAABQAB/3+5/wAAAABJRU5ErkJggg==',
  'base64',
);

async function dispatchPaste(page, selector, files) {
  await page.evaluate(
    ({ sel, list }) => {
      const target = document.querySelector(sel);
      if (!target) throw new Error('Missing paste target: ' + sel);
      const dt = new DataTransfer();
      for (const f of list) {
        const bytes = Uint8Array.from(atob(f.b64), c => c.charCodeAt(0));
        dt.items.add(new File([bytes], f.name, { type: f.type }));
      }
      target.dispatchEvent(new ClipboardEvent('paste', { bubbles: true, cancelable: true, clipboardData: dt }));
    },
    { sel: selector, list: files },
  );
}

const root = await fs.mkdtemp(path.join(os.tmpdir(), 'alex-notes-boxes-pics-'));
await ensureArchiveLayout(root);
const notesDir = path.join(root, 'memory', 'notes');
const daysDir = path.join(root, 'memory', 'yours');
await fs.mkdir(path.join(notesDir, 'Boats'), { recursive: true });
await fs.mkdir(path.join(notesDir, 'Private'), { recursive: true });
await fs.mkdir(daysDir, { recursive: true });

const BOAT_NOTE = '# Petrel\r\n\r\n- [ ] Caulk the forward seam\r\n- [ ] Check the anchor chain\r\n';
const PRIVATE_NOTE = '# Vault Ledger\n\n- [ ] Count the brass lanterns\n';
const DASH_NOTE = [
  '# Harbour Tasks',
  '',
  '```dataview',
  'TASK FROM "Boats" OR "Private"',
  '```',
  '',
  '```tasks',
  'not done',
  '```',
  '',
].join('\n');

await fs.writeFile(path.join(notesDir, 'Boats', 'Petrel.md'), BOAT_NOTE, 'utf8');
await fs.writeFile(path.join(notesDir, 'Private', 'Vault Ledger.md'), PRIVATE_NOTE, 'utf8');
await fs.writeFile(path.join(notesDir, 'Harbour Tasks.md'), DASH_NOTE, 'utf8');
await fs.writeFile(path.join(notesDir, 'Live Write.md'), 'Opening line.\n', 'utf8');
await fs.writeFile(
  path.join(daysDir, '2026-04-12.md'),
  '---\nid: h-2026-04-12\ndate: 2026-04-12\ntitle: 2026-04-12\nkind: journal\n---\n\n- [ ] Order hemp rope\n',
  'utf8',
);

// Close Private/Vault Ledger.md to agents: must make no difference to the person ticking it.
await fs.writeFile(
  path.join(root, 'exclusions.json'),
  JSON.stringify({ items: [{ ref: 'note:Private/Vault Ledger.md', scope: 'all' }] }, null, 2),
  'utf8',
);

let srv = null;
let browser = null;
let scaleSrv = null;
let scaleRoot = null;

try {
  [srv, browser] = await Promise.all([
    startRealServer({ archiveDir: root, keepArchive: true }),
    launchBrowser(),
  ]);
  await fetch(`${srv.baseUrl}/api/notes/tree?sync=1`, { headers: srv.headers });

  const ctx = await browser.newContext({ viewport: { width: 1440, height: 900 }, reducedMotion: 'reduce' });
  await authenticateContext(ctx, srv);
  const page = await ctx.newPage();
  page.setDefaultTimeout(20000);
  page.on('pageerror', e => errors.push(String(e)));

  await runner.check('dataview TASK boxes tick atomically, follow shifted lines by words, undo with one Step back, work on closed notes, and handle missing lines', async () => {
    await page.goto(`${srv.baseUrl}/ui/index.html?fresh&nohint&theme=proof&light=night#human-memory/n/Harbour%20Tasks.md`, { waitUntil: 'domcontentloaded' });
    const dv = page.locator('.md-base').first();
    await dv.locator('.md-box').first().waitFor({ state: 'visible', timeout: 15000 });

    // 1. All task boxes in dataview TASK are enabled.
    const disabled = await dv.locator('.md-box').evaluateAll(list => list.map(b => b.disabled));
    assert.deepEqual(disabled, [false, false, false], `expected enabled checkboxes, got ${JSON.stringify(disabled)}`);

    // 2. Shift the source note on disk BEFORE clicking (insert lines above the task while preserving CRLF):
    //    ticking must find the line by its words and touch only that single checkbox byte.
    const shifted = '# Petrel\r\n\r\nAdded line 1.\r\nAdded line 2.\r\nAdded line 3.\r\n\r\n- [ ] Caulk the forward seam\r\n- [ ] Check the anchor chain\r\n';
    await fs.writeFile(path.join(notesDir, 'Boats', 'Petrel.md'), shifted, 'utf8');

    await dv.locator('.md-box[aria-label="Caulk the forward seam"]').click();
    await waitForCondition(async () => {
      const disk = await fs.readFile(path.join(notesDir, 'Boats', 'Petrel.md'), 'utf8');
      return disk.includes('- [x] Caulk the forward seam');
    }, 10000);
    const afterTick = await fs.readFile(path.join(notesDir, 'Boats', 'Petrel.md'), 'utf8');
    assert.equal(afterTick, shifted.replace('- [ ] Caulk the forward seam', '- [x] Caulk the forward seam'), 'only the single checkbox character may change, keeping CRLF');

    // 3. One Step back undoes the tick cleanly (even if another line is inserted above before pressing Step back).
    const shiftedAgain = '# Petrel\r\n\r\nOne more line.\r\n' + afterTick.slice('# Petrel\r\n\r\n'.length);
    await fs.writeFile(path.join(notesDir, 'Boats', 'Petrel.md'), shiftedAgain, 'utf8');
    const stepBack = page.locator('#toast button', { hasText: 'Step back' });
    await stepBack.waitFor({ state: 'visible', timeout: 5000 });
    await stepBack.click();
    await waitForCondition(async () => {
      const disk = await fs.readFile(path.join(notesDir, 'Boats', 'Petrel.md'), 'utf8');
      return disk.includes('- [ ] Caulk the forward seam');
    }, 10000);
    const afterUndo = await fs.readFile(path.join(notesDir, 'Boats', 'Petrel.md'), 'utf8');
    assert.equal(afterUndo, shiftedAgain.replace('- [x] Caulk the forward seam', '- [ ] Caulk the forward seam'), 'Step back must restore exact line while preserving newer edits');

    // 4. A note closed to agents can still be ticked by the person.
    await dv.locator('.md-box[aria-label="Count the brass lanterns"]').click();
    await waitForCondition(async () => {
      const disk = await fs.readFile(path.join(notesDir, 'Private', 'Vault Ledger.md'), 'utf8');
      return disk.includes('- [x] Count the brass lanterns');
    }, 10000);

    // 5. If the line was removed meanwhile, pressing its box says so in a few words and redraws the list without it.
    await fs.writeFile(path.join(notesDir, 'Boats', 'Petrel.md'), '# Petrel\r\n\r\n- [ ] Caulk the forward seam\r\n', 'utf8');
    await dv.locator('.md-box[aria-label="Check the anchor chain"]').click();
    await page.locator('#toast', { hasText: 'That line is not in the note any more.' }).waitFor({ state: 'visible', timeout: 5000 });
    await waitForCondition(async () => (await dv.locator('.md-box[aria-label="Check the anchor chain"]').count()) === 0, 10000);

    // 6. Tasks block can also tick a daybook entry and Step back undoes it.
    const tasksBlock = page.locator('.md-base').nth(1);
    await tasksBlock.locator('.md-box[aria-label="Order hemp rope"]').waitFor({ state: 'visible', timeout: 10000 });
    await tasksBlock.locator('.md-box[aria-label="Order hemp rope"]').click();
    await waitForCondition(async () => {
      const disk = await fs.readFile(path.join(daysDir, '2026-04-12.md'), 'utf8');
      return disk.includes('- [x] Order hemp rope');
    }, 10000);
    await page.locator('#toast button', { hasText: 'Step back' }).click();
    await waitForCondition(async () => {
      const disk = await fs.readFile(path.join(daysDir, '2026-04-12.md'), 'utf8');
      return disk.includes('- [ ] Order hemp rope');
    }, 10000);
  });

  await runner.check('while typing in a note, only the cursor paragraph stays raw and a pasted picture draws at once under its line', async () => {
    await page.goto(`${srv.baseUrl}/ui/index.html?fresh&nohint&theme=mordant&light=day#human-memory/n/Live%20Write.md`, { waitUntil: 'domcontentloaded' });
    await page.locator('.sheet .md-block', { hasText: 'Opening line.' }).click();
    await page.locator('.sheet .md-edit:focus').waitFor({ state: 'visible', timeout: 5000 });
    await page.keyboard.press('End');
    await page.keyboard.press('Enter');
    await page.keyboard.press('Enter');
    await page.keyboard.type('First *italic* paragraph.');
    await page.keyboard.press('Enter');
    await page.keyboard.press('Enter');
    await page.keyboard.type('Second **bold** paragraph.');
    await page.keyboard.press('Enter');
    await page.keyboard.press('Enter');
    await page.keyboard.type('Third paragraph still writing');

    // Without clicking away or pressing Escape: completed paragraphs are drawn live; only the active paragraph is raw.
    const stateWhileTyping = await page.evaluate(() => {
      const box = document.querySelector('.sheet .md-edit');
      const drawn = [...document.querySelectorAll('.sheet .md-block')].map(el => el.textContent.trim());
      return {
        focused: document.activeElement === box,
        rawValue: box?.value || '',
        hasEm: Boolean(document.querySelector('.sheet .md-block em')?.textContent === 'italic'),
        hasStrong: Boolean(document.querySelector('.sheet .md-block strong')?.textContent === 'bold'),
        drawn,
      };
    });
    assert.equal(stateWhileTyping.focused, true, 'editor must remain focused while paragraphs draw');
    assert.equal(stateWhileTyping.rawValue, 'Third paragraph still writing', `only active paragraph should be raw, got: ${JSON.stringify(stateWhileTyping.rawValue)}`);
    assert.equal(stateWhileTyping.hasEm, true, 'completed first paragraph should render italic live');
    assert.equal(stateWhileTyping.hasStrong, true, 'completed second paragraph should render bold live');
    assert.ok(stateWhileTyping.drawn.includes('Opening line.'), 'opening line stays drawn');

    // Paste a picture while still writing: draws immediately as <img> under its line without clicking away.
    const uploadDone = page.waitForResponse(r => r.request().method() === 'POST' && r.url().includes('/api/notes/attachment'));
    await dispatchPaste(page, '.sheet .md-edit', [
      { name: 'image.png', type: 'image/png', b64: PNG_A.toString('base64') },
    ]);
    await uploadDone;

    await page.waitForFunction(() => {
      const box = document.querySelector('.sheet .md-edit');
      const img = document.querySelector('.sheet .md-embed[data-kind="image"] img');
      return box && document.activeElement === box && !box.value.includes('![[') && img && img.complete && img.naturalWidth > 0;
    }, null, { timeout: 10000 });

    // Third paragraph is drawn above the picture, picture is drawn immediately below it, and typing continues smoothly below.
    const order = await page.evaluate(() => {
      const kids = [...document.querySelectorAll('.sheet > .md-block, .sheet > .md-edit')];
      const thirdIdx = kids.findIndex(el => el.classList.contains('md-block') && el.textContent.includes('Third paragraph still writing'));
      const picIdx = kids.findIndex(el => el.querySelector?.('.md-embed[data-kind="image"] img'));
      const editIdx = kids.findIndex(el => el.classList.contains('md-edit'));
      return { thirdIdx, picIdx, editIdx };
    });
    assert.ok(order.thirdIdx >= 0 && order.picIdx > order.thirdIdx && order.editIdx > order.picIdx, `expected paragraph -> drawn picture -> open editor, got ${JSON.stringify(order)}`);

    await page.keyboard.type('Caption right under the drawn picture.');
    await waitForCondition(async () => {
      const disk = await fs.readFile(path.join(notesDir, 'Live Write.md'), 'utf8');
      return disk.includes('Caption right under the drawn picture.') && /!\[\[Pasted image .*\.png\]\]/.test(disk);
    }, 10000);
  });

  await runner.check('empty Templates tiles show what each kind is instead of count-like numbers in Proof night and Mordant day', async () => {
    for (const [theme, light] of [['proof', 'night'], ['mordant', 'day']]) {
      await page.goto(`${srv.baseUrl}/ui/index.html?fresh&nohint&theme=${theme}&light=${light}#human-memory/templates`, { waitUntil: 'domcontentloaded' });
      await page.locator('.mind-empty .tp-sheets button').first().waitFor({ state: 'visible', timeout: 10000 });
      const tiles = await page.evaluate(() => [...document.querySelectorAll('.tp-sheets button')].map(btn => {
        const svg = btn.querySelector('.tp-sheet svg.tp-glyph');
        const r = svg?.getBoundingClientRect();
        return {
          kind: btn.dataset.kind,
          text: btn.textContent.trim(),
          sheetText: btn.querySelector('.tp-sheet')?.textContent?.trim() || '',
          hasSvg: Boolean(svg && r && r.width > 20 && r.height > 20),
        };
      }));
      assert.deepEqual(tiles.map(t => t.text), ['Notes', 'Days', 'Books', 'Chapters'], `${theme}/${light} labels: ${JSON.stringify(tiles)}`);
      for (const t of tiles) {
        assert.equal(t.sheetText, '', `${theme}/${light} ${t.kind} tile must not show bare numerals like 31 or 1, got ${JSON.stringify(t.sheetText)}`);
        assert.equal(t.hasSvg, true, `${theme}/${light} ${t.kind} tile should draw its sheet schematic`);
      }
    }
  });

  await ctx.close();

  await runner.check('ticking a dataview TASK box stays quick at 1,700 notes', async () => {
    scaleRoot = await fs.mkdtemp(path.join(os.tmpdir(), 'alex-notes-scale-tick-'));
    await ensureArchiveLayout(scaleRoot);
    const scaleNotes = path.join(scaleRoot, 'memory', 'notes');
    await fs.mkdir(scaleNotes, { recursive: true });
    // Create 1,700 notes across 17 folders (100 notes each) + 1 query note.
    const writes = [];
    for (let f = 0; f < 17; f++) {
      const dir = path.join(scaleNotes, `Folder-${String(f + 1).padStart(2, '0')}`);
      await fs.mkdir(dir, { recursive: true });
      for (let i = 0; i < 100; i++) {
        const idx = f * 100 + i + 1;
        const body = idx === 850
          ? '# Target Note 850\n\n- [ ] Sound the deep bell\n- [ ] Log the east wind\n'
          : `# Note ${idx}\n\nBrief archive entry number ${idx} for scale verification.\n${idx % 20 === 0 ? `- [ ] Routine check ${idx}\n` : ''}`;
        writes.push(fs.writeFile(path.join(dir, `Note-${String(idx).padStart(4, '0')}.md`), body, 'utf8'));
      }
    }
    await Promise.all(writes);
    await fs.writeFile(
      path.join(scaleNotes, 'All Tasks.md'),
      '# All Tasks\n\n```dataview\nTASK FROM "Folder-09"\n```\n',
      'utf8',
    );

    scaleSrv = await startRealServer({ archiveDir: scaleRoot, keepArchive: true });
    await fetch(`${scaleSrv.baseUrl}/api/notes/tree?sync=1`, { headers: scaleSrv.headers });

    const sCtx = await browser.newContext({ viewport: { width: 1280, height: 800 }, reducedMotion: 'reduce' });
    await authenticateContext(sCtx, scaleSrv);
    const sPage = await sCtx.newPage();
    sPage.setDefaultTimeout(25000);
    sPage.on('pageerror', e => errors.push(String(e)));

    await sPage.goto(`${scaleSrv.baseUrl}/ui/index.html?fresh&nohint&theme=mordant&light=day#human-memory/n/All%20Tasks.md`, { waitUntil: 'domcontentloaded' });
    const targetBox = sPage.locator('.md-base .md-box[aria-label="Sound the deep bell"]');
    await targetBox.waitFor({ state: 'visible', timeout: 20000 });

    const t0 = Date.now();
    await targetBox.click();
    await waitForCondition(async () => {
      const disk = await fs.readFile(path.join(scaleNotes, 'Folder-09', 'Note-0850.md'), 'utf8');
      return disk.includes('- [x] Sound the deep bell');
    }, 5000);
    await sPage.waitForFunction(() => {
      const b = document.querySelector('.md-base .md-box[aria-label="Sound the deep bell"]');
      return b && b.getAttribute('aria-checked') === 'true';
    }, null, { timeout: 5000 });
    const elapsedMs = Date.now() - t0;
    assert.ok(elapsedMs < 2500, `ticking at 1,700 notes took too long: ${elapsedMs}ms`);

    // Step back at 1,700 notes is also quick and exact.
    const tUndo = Date.now();
    await sPage.locator('#toast button', { hasText: 'Step back' }).click();
    await waitForCondition(async () => {
      const disk = await fs.readFile(path.join(scaleNotes, 'Folder-09', 'Note-0850.md'), 'utf8');
      return disk.includes('- [ ] Sound the deep bell');
    }, 5000);
    const undoMs = Date.now() - tUndo;
    assert.ok(undoMs < 2500, `Step back at 1,700 notes took too long: ${undoMs}ms`);

    await sCtx.close();
  });

  assert.deepEqual(errors, [], `unexpected page errors: ${errors.join('; ')}`);
} finally {
  if (browser) await browser.close().catch(() => {});
  if (srv) await srv.stop().catch(() => {});
  if (scaleSrv) await scaleSrv.stop().catch(() => {});
  await fs.rm(root, { recursive: true, force: true, maxRetries: 5 }).catch(() => {});
  if (scaleRoot) await fs.rm(scaleRoot, { recursive: true, force: true, maxRetries: 5 }).catch(() => {});
}

process.exit(runner.finish() ? 1 : 0);
