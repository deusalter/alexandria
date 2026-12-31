// Regression tests for:
// 1. Backup note counts include folder notes (memory/notes/**) alongside daily notes (#1653).
// 2. Folder draft import does not promote or strip leading ## subheadings as chapter titles (#1517).
// 3. Book page "Saved Undo" clears when Edit details saves a newer note, and vice versa (#1970).
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import AdmZip from 'adm-zip';
import { chosen, projectIn } from '../ui/desk/scrivener.js';
import { parseDraftBuffer } from '../server/export/draft-import.mjs';
import {
  authenticateContext,
  createRunner,
  createSampleEpub,
  importEpubApi,
  launchBrowser,
  startRealServer,
  waitInPage,
} from './ui-harness.mjs';
import { equal, ok } from './helpers/bare.mjs';

const root = fs.mkdtempSync(path.join(os.tmpdir(), 'alex-bdd-'));
const archiveDir = path.join(root, 'archive');
const backupDir = path.join(root, 'backups');
fs.mkdirSync(archiveDir, { recursive: true });
fs.mkdirSync(backupDir, { recursive: true });

const runner = createRunner();
const errors = [];
let srv = null;
let browser = null;

try {
  // Seed one daily note and three folder notes (plus a hidden dotfile that must not be counted).
  fs.mkdirSync(path.join(archiveDir, 'memory', 'yours'), { recursive: true });
  fs.writeFileSync(path.join(archiveDir, 'memory', 'yours', '2026-03-01.md'), '# March note\n\nA daily entry.\n');
  fs.mkdirSync(path.join(archiveDir, 'memory', 'notes', 'Coast'), { recursive: true });
  fs.writeFileSync(path.join(archiveDir, 'memory', 'notes', 'Field.md'), '# Field\n\nNotes on tides.\n');
  fs.writeFileSync(path.join(archiveDir, 'memory', 'notes', 'Coast', 'Harbour.md'), '# Harbour\n\nBreakwater sketch.\n');
  fs.writeFileSync(path.join(archiveDir, 'memory', 'notes', 'Plain.txt'), 'Plain text note.\n');
  fs.writeFileSync(path.join(archiveDir, 'memory', 'notes', '.hidden.md'), 'Ignored dotfile.\n');

  await runner.check('folder draft import keeps leading ## subheadings and only uses # as chapter title', async () => {
    const entries = chosen([
      ['Voyage/4 Night crossing.md', '## Before\n\nFog on the bay.\n\n## After\n\nClear water.'],
      ['Voyage/5 Twice.md', '## Twice\n\nA repeated subsection heading.'],
      ['Voyage/6 Morning.md', '# Dawn Watch\n\nFirst light on the pier.'],
    ].map(([rel, data]) => {
      const file = new File([data], rel.split('/').at(-1));
      Object.defineProperty(file, 'webkitRelativePath', { value: rel });
      return file;
    }));
    const packed = await projectIn(entries);
    const parsed = await parseDraftBuffer(Buffer.from(await packed.arrayBuffer()), packed.name);
    equal(parsed.chapters.map((c) => c.title), ['Night crossing', 'Twice', 'Dawn Watch'], 'chapter titles');
    ok(parsed.chapters[0].text.startsWith('## Before\n\nFog on the bay.'), `kept ## Before: ${parsed.chapters[0].text}`);
    ok(parsed.chapters[0].text.includes('## After'), 'kept ## After');
    ok(parsed.chapters[1].text.startsWith('## Twice\n\nA repeated subsection heading.'), `kept ## Twice: ${parsed.chapters[1].text}`);
    equal(parsed.chapters[2].text, 'First light on the pier.', 'leading # H1 still names chapter and strips from body');
  });

  srv = await startRealServer({ archiveDir, keepArchive: true });
  const imported = await importEpubApi(
    srv.baseUrl,
    createSampleEpub({ title: 'The Harbour Ledger', author: 'Clara Fenwick' }),
    'ledger.epub',
    srv.token,
  );
  const workId = imported.work.id;

  // Configure backup folder and create one current-format backup.
  const setRes = await fetch(`${srv.baseUrl}/api/backup/settings`, {
    method: 'PUT',
    headers: { ...srv.headers, 'Content-Type': 'application/json' },
    body: JSON.stringify({ enabled: true, folder: backupDir }),
  });
  ok(setRes.ok, 'backup settings saved');
  const created = await (await fetch(`${srv.baseUrl}/api/backup`, {
    method: 'POST',
    headers: { ...srv.headers, 'Content-Type': 'application/json' },
    body: JSON.stringify({ save: true, timestamped: true }),
  })).json();
  ok(created.filename, 'backup zip created');

  // Create a copy simulating an older backup whose manifest.counts lacks `notes`.
  const oldZipName = created.filename.replace(/\d{4}-\d{2}-\d{2}/, '2025-01-02');
  ok(oldZipName !== created.filename, 'distinct older backup filename');
  {
    const z = new AdmZip(path.join(backupDir, created.filename));
    const manifest = JSON.parse(z.readAsText('backup-manifest.json'));
    delete manifest.counts.notes;
    z.updateFile('backup-manifest.json', Buffer.from(JSON.stringify(manifest, null, 2) + '\n', 'utf8'));
    z.writeZip(path.join(backupDir, oldZipName));
  }

  await runner.check('backup inspect counts folder notes for new and older manifests', async () => {
    const fresh = await (await fetch(`${srv.baseUrl}/api/backup/inspect?file=${encodeURIComponent(created.filename)}`, { headers: srv.headers })).json();
    equal(fresh.counts.memories, 1, 'fresh memories');
    equal(fresh.counts.notes, 3, 'fresh folder notes');

    const older = await (await fetch(`${srv.baseUrl}/api/backup/inspect?file=${encodeURIComponent(oldZipName)}`, { headers: srv.headers })).json();
    equal(older.counts.memories, 1, 'older memories');
    equal(older.counts.notes, 3, 'older folder notes derived from manifest.files');
  });

  browser = await launchBrowser();
  const ctx = await browser.newContext({ viewport: { width: 1280, height: 800 }, reducedMotion: 'reduce' });
  await authenticateContext(ctx, srv);
  const page = await ctx.newPage();
  page.setDefaultTimeout(12000);
  page.on('pageerror', (e) => errors.push(e.message));

  await runner.check('Settings Backup summary and restore warning match Settings Archive note count', async () => {
    await page.goto(`${srv.baseUrl}/ui/index.html?theme=mordant&nohint#settings/archive`, { waitUntil: 'domcontentloaded' });
    await page.waitForFunction(() => /\b4 notes\b/.test(document.body.innerText));

    await page.goto(`${srv.baseUrl}/ui/index.html?theme=mordant&nohint#settings/backup`, { waitUntil: 'domcontentloaded' });
    await page.waitForSelector(`.back-row[title="${created.filename}"]`);
    await page.click(`.back-row[title="${created.filename}"]`);
    await page.waitForFunction(() => /\b4 notes\b/.test(document.querySelector('.back-holds')?.textContent || ''));
    const warnText = await page.textContent('.back-warn');
    ok(/\b4 notes\b/.test(warnText || ''), `restore warning should say 4 notes, got: ${warnText}`);

    // Older backup without manifest.counts.notes also reports 4 notes.
    await page.click(`.back-row[title="${oldZipName}"]`);
    await page.waitForFunction(() => /\b4 notes\b/.test(document.querySelector('.back-holds')?.textContent || ''));
  });

  await runner.check('book page Saved Undo clears when Edit details saves a newer note, and vice versa', async () => {
    await page.goto(`${srv.baseUrl}/ui/index.html?theme=mordant&nohint#library/${workId}/details`, { waitUntil: 'domcontentloaded' });
    await page.waitForSelector('#bs-note');

    // Save a note on the book page -> "Saved Undo" appears.
    await page.fill('#bs-note', 'First page note');
    await page.locator('#bs-note').blur();
    await page.waitForSelector('.bs-note-said button');

    // Open Edit details, save a newer note there, and close Edit details.
    await page.click('button:text-is("Edit details")');
    await page.waitForSelector('.det-sheet:not([hidden]) #det-note');
    await page.fill('#det-note', 'Updated in Edit details');
    await page.locator('#det-note').blur();
    await page.waitForSelector('.det-sheet .det-said button');
    await page.click('.det-sheet button:text-is("Done")');
    await page.waitForFunction(() => document.querySelector('.det-sheet')?.hidden === true);

    // Book page now shows the newer note and has NO stale "Saved Undo" button.
    await waitInPage(
      page,
      () => document.querySelector('#bs-note')?.value === 'Updated in Edit details'
        && (document.querySelector('.bs-note-said')?.textContent || '').trim() === '',
      null,
      'book page note updated and stale Saved Undo cleared after Edit details save',
    );

    // Now edit on the book page, then reopen Edit details -> Edit details has no stale Saved Undo.
    await page.fill('#bs-note', 'Overwritten on book page');
    await page.locator('#bs-note').blur();
    await page.waitForSelector('.bs-note-said button');
    await page.click('button:text-is("Edit details")');
    await page.waitForSelector('.det-sheet:not([hidden]) #det-note');
    await waitInPage(
      page,
      () => document.querySelector('#det-note')?.value === 'Overwritten on book page'
        && [...document.querySelectorAll('.det-sheet .det-said')].every((el) => el.textContent.trim() === ''),
      null,
      'Edit details note updated and stale Saved Undo cleared after book page save',
    );
  });

  await runner.check('zero uncaught page errors', () => equal(errors, [], 'page errors'));
} finally {
  await browser?.close().catch(() => {});
  await srv?.stop?.(false).catch(() => {});
  fs.rmSync(root, { recursive: true, force: true });
}

process.exit(runner.finish() ? 1 : 0);
