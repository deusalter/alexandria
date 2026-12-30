// UI & durability test: Split a long note via "Make this a note of its own" on a heading or chosen passage,
// rewrite links pointing to that heading/subheading/block, undo both with one Step back, and verify zero word loss
// when the page closes or the server stops mid-split.
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import path from 'node:path';
import { finishSplit, splitNote } from '../server/notes/split.mjs';
import { authenticateContext, createRunner, launchBrowser, startRealServer, waitForCondition } from './ui-harness.mjs';

const runner = createRunner();
const srv = await startRealServer();
const notesDir = path.join(srv.archiveDir, 'memory', 'notes');
await fs.mkdir(path.join(notesDir, 'Harbour'), { recursive: true });

const masterOriginal = [
  '# Master Log',
  '',
  'Overview of the northern coast. Jump to [[#Soundings]] for depths.',
  '',
  '## Soundings',
  '',
  'Depths recorded along the limestone pier. ^pier-depth',
  '',
  '### Ebb Tide',
  '',
  'Four metres at the outer post during slack water.',
  '',
  '## Lights',
  '',
  'The green beacon blinks every six seconds.',
  '',
].join('\n');

const referOriginal = [
  '# Pilot Card',
  '',
  'Check [[Master Log#Soundings]] and [[Master Log#Soundings|pier depths]].',
  'Also watch [[Master Log#Ebb Tide]] and [[Master Log#^pier-depth]].',
  '',
].join('\n');

await fs.writeFile(path.join(notesDir, 'Harbour', 'Master Log.md'), masterOriginal, 'utf8');
await fs.writeFile(path.join(notesDir, 'Harbour', 'Pilot Card.md'), referOriginal, 'utf8');
await fetch(`${srv.baseUrl}/api/notes/tree?sync=1`, { headers: srv.headers });

const browser = await launchBrowser();

try {
  await runner.check('splitting a heading moves it beside the note, rewrites heading links, and one Step back undoes both', async () => {
    const ctx = await browser.newContext({ viewport: { width: 1280, height: 800 }, reducedMotion: 'reduce' });
    await authenticateContext(ctx, srv);
    const page = await ctx.newPage();
    const errors = [];
    page.on('pageerror', e => errors.push(e.message));

    await page.goto(`${srv.baseUrl}/#human-memory/n/${encodeURIComponent('Harbour/Master Log.md')}`, { waitUntil: 'domcontentloaded' });
    const heading = page.locator('.sheet .md-block.md-h', { hasText: 'Soundings' });
    await heading.waitFor({ state: 'visible', timeout: 10000 });

    // Right-click heading -> "Make this a note of its own"
    await heading.click({ button: 'right' });
    await page.getByRole('menuitem', { name: 'Make this a note of its own' }).click();

    await heading.waitFor({ state: 'hidden', timeout: 10000 });
    await page.locator('#toast button', { hasText: 'Step back' }).waitFor({ state: 'visible', timeout: 10000 });

    // Verify new note beside source, source shortened with [[Soundings]], and Pilot Card links rewritten!
    const newText = await fs.readFile(path.join(notesDir, 'Harbour', 'Soundings.md'), 'utf8');
    assert.ok(newText.includes('## Soundings') && newText.includes('### Ebb Tide') && newText.includes('^pier-depth'), 'new note missing moved section: ' + newText);

    const masterAfter = await fs.readFile(path.join(notesDir, 'Harbour', 'Master Log.md'), 'utf8');
    assert.ok(masterAfter.includes('[[Soundings]]'), 'source should hold link to new note');
    assert.ok(!masterAfter.includes('### Ebb Tide'), 'moved section should leave source');
    assert.ok(masterAfter.includes('## Lights'), 'following section must stay intact');
    assert.ok(!masterAfter.includes('[[#Soundings]]'), 'self-link to moved heading should point to [[Soundings]]');

    const pilotAfter = await fs.readFile(path.join(notesDir, 'Harbour', 'Pilot Card.md'), 'utf8');
    assert.ok(pilotAfter.includes('[[Soundings]]'), 'heading link should rewrite to [[Soundings]]: ' + pilotAfter);
    assert.ok(pilotAfter.includes('[[Soundings|pier depths]]'), 'aliased heading link should keep alias: ' + pilotAfter);
    assert.ok(pilotAfter.includes('[[Soundings#Ebb Tide]]'), 'subheading link should follow: ' + pilotAfter);
    assert.ok(pilotAfter.includes('[[Soundings#^pier-depth]]'), 'block-id link should follow: ' + pilotAfter);

    // One Step back restores source note, Pilot Card, and removes Soundings.md from the folder!
    await page.locator('#toast button', { hasText: 'Step back' }).click();
    await page.locator('.sheet .md-block.md-h', { hasText: 'Soundings' }).waitFor({ state: 'visible', timeout: 10000 });
    await waitForCondition(async () => {
      const exists = await fs.access(path.join(notesDir, 'Harbour', 'Soundings.md')).then(() => true, () => false);
      return !exists;
    }, 10000);

    assert.equal(await fs.readFile(path.join(notesDir, 'Harbour', 'Master Log.md'), 'utf8'), masterOriginal, 'Step back must restore source verbatim');
    assert.equal(await fs.readFile(path.join(notesDir, 'Harbour', 'Pilot Card.md'), 'utf8'), referOriginal, 'Step back must restore incoming links verbatim');

    assert.deepEqual(errors, [], `unexpected page errors: ${errors.join('; ')}`);
    await ctx.close();
  });

  await runner.check('splitting a chosen passage moves the exact passage and Step back restores it', async () => {
    const passageOriginal = 'Opening remarks.\n\nA standalone passage about winter currents.\n\nClosing remarks.\n';
    await fs.writeFile(path.join(notesDir, 'Harbour', 'Currents.md'), passageOriginal, 'utf8');
    await fetch(`${srv.baseUrl}/api/notes/tree?sync=1`, { headers: srv.headers });

    const ctx = await browser.newContext({ viewport: { width: 1280, height: 800 }, reducedMotion: 'reduce' });
    await authenticateContext(ctx, srv);
    const page = await ctx.newPage();

    await page.goto(`${srv.baseUrl}/#human-memory/n/${encodeURIComponent('Harbour/Currents.md')}`, { waitUntil: 'domcontentloaded' });
    const mid = page.locator('.sheet .md-block', { hasText: 'A standalone passage about winter currents.' });
    await mid.waitFor({ state: 'visible', timeout: 10000 });

    // Select the middle paragraph and right-click -> "Make this a note of its own"
    await mid.evaluate(el => {
      const r = document.createRange();
      r.selectNodeContents(el);
      const sel = getSelection();
      sel.removeAllRanges();
      sel.addRange(r);
    });
    await mid.click({ button: 'right' });
    await page.getByRole('menuitem', { name: 'Make this a note of its own' }).click();

    await page.locator('.sheet a.wl', { hasText: 'A standalone passage about winter currents' }).waitFor({ state: 'visible', timeout: 10000 });
    const splitPath = path.join(notesDir, 'Harbour', 'A standalone passage about winter currents.md');
    assert.ok((await fs.readFile(splitPath, 'utf8')).includes('A standalone passage about winter currents.'), 'passage moved to new note');
    const srcNow = await fs.readFile(path.join(notesDir, 'Harbour', 'Currents.md'), 'utf8');
    assert.ok(srcNow.includes('Opening remarks.') && srcNow.includes('[[A standalone passage about winter currents]]') && srcNow.includes('Closing remarks.'));

    await page.locator('#toast button', { hasText: 'Step back' }).click();
    await waitForCondition(
      async () => (await fs.readFile(path.join(notesDir, 'Harbour', 'Currents.md'), 'utf8')) === passageOriginal,
      10000,
    );
    await ctx.close();
  });

  await runner.check('closing the page mid-split still finishes cleanly on disk with zero word loss', async () => {
    const closeOriginal = '# Close Test\n\n## Channel\n\nWords that must survive tab close.\n\n## After\n\nStays here.\n';
    await fs.writeFile(path.join(notesDir, 'Harbour', 'Close Test.md'), closeOriginal, 'utf8');
    await fetch(`${srv.baseUrl}/api/notes/tree?sync=1`, { headers: srv.headers });

    const ctx = await browser.newContext({ viewport: { width: 1280, height: 800 }, reducedMotion: 'reduce' });
    await authenticateContext(ctx, srv);
    const page = await ctx.newPage();

    let splitSent;
    const sentPromise = new Promise(resolve => {
      splitSent = resolve;
    });
    await page.route('**/api/notes/split', async route => {
      splitSent();
      await route.continue();
    });

    await page.goto(`${srv.baseUrl}/#human-memory/n/${encodeURIComponent('Harbour/Close Test.md')}`, { waitUntil: 'domcontentloaded' });
    const h2 = page.locator('.sheet .md-block.md-h', { hasText: 'Channel' });
    await h2.waitFor({ state: 'visible', timeout: 10000 });
    await h2.click({ button: 'right' });
    await page.getByRole('menuitem', { name: 'Make this a note of its own' }).click();
    await sentPromise;
    await page.close();
    await ctx.close();

    await waitForCondition(async () => {
      const a = await fs.readFile(path.join(notesDir, 'Harbour', 'Channel.md'), 'utf8').catch(() => '');
      const b = await fs.readFile(path.join(notesDir, 'Harbour', 'Close Test.md'), 'utf8').catch(() => '');
      return a.includes('Words that must survive tab close.') && b.includes('[[Channel]]') && b.includes('Stays here.');
    }, 10000);
  });

  await runner.check('stopping the server mid-split (before source write and before relinks) loses zero words and finishes cleanly on restart', async () => {
    // Stage 1 crash: server stops right AFTER creating the new note, BEFORE shortening the source note.
    const src1 = '# Crash One\n\n## Reef\n\nHidden shoal notes.\n\n## Shore\n\nPebble beach.\n';
    const ref1 = 'See [[Crash One#Reef]] before sailing.\n';
    await fs.writeFile(path.join(notesDir, 'Harbour', 'Crash One.md'), src1, 'utf8');
    await fs.writeFile(path.join(notesDir, 'Harbour', 'Ref One.md'), ref1, 'utf8');

    const start1 = src1.indexOf('## Reef');
    const end1 = src1.indexOf('\n\n## Shore');
    await assert.rejects(
      splitNote(
        srv.archiveDir,
        { path: 'Harbour/Crash One.md', start: start1, end: end1, title: 'Reef', topHeading: 'Reef' },
        { _onStage: stage => { if (stage === 'source') throw new Error('simulated server stop before source write'); } },
      ),
      /simulated server stop/,
    );

    // Mid-crash invariant: BOTH the new note AND the untouched source hold the words (zero loss!).
    assert.ok((await fs.readFile(path.join(notesDir, 'Harbour', 'Reef.md'), 'utf8')).includes('Hidden shoal notes.'));
    assert.equal(await fs.readFile(path.join(notesDir, 'Harbour', 'Crash One.md'), 'utf8'), src1);

    // Server restarts and runs finishSplit(): completes source shortening and incoming link rewrite!
    await finishSplit(srv.archiveDir);
    assert.ok((await fs.readFile(path.join(notesDir, 'Harbour', 'Crash One.md'), 'utf8')).includes('[[Reef]]'));
    assert.ok((await fs.readFile(path.join(notesDir, 'Harbour', 'Ref One.md'), 'utf8')).includes('[[Reef]]'));

    // Stage 2 crash: server stops AFTER updating source, BEFORE rewriting incoming links.
    const src2 = '# Crash Two\n\n## Beacon\n\nLantern oil inventory.\n';
    const ref2 = 'Check [[Crash Two#Beacon]] each Friday.\n';
    await fs.writeFile(path.join(notesDir, 'Harbour', 'Crash Two.md'), src2, 'utf8');
    await fs.writeFile(path.join(notesDir, 'Harbour', 'Ref Two.md'), ref2, 'utf8');

    const start2 = src2.indexOf('## Beacon');
    const end2 = src2.length;
    await assert.rejects(
      splitNote(
        srv.archiveDir,
        { path: 'Harbour/Crash Two.md', start: start2, end: end2, title: 'Beacon', topHeading: 'Beacon' },
        { _onStage: stage => { if (stage === 'relinks') throw new Error('simulated server stop before relinks'); } },
      ),
      /simulated server stop/,
    );

    assert.ok((await fs.readFile(path.join(notesDir, 'Harbour', 'Beacon.md'), 'utf8')).includes('Lantern oil inventory.'));
    assert.ok((await fs.readFile(path.join(notesDir, 'Harbour', 'Crash Two.md'), 'utf8')).includes('[[Beacon]]'));
    assert.equal(await fs.readFile(path.join(notesDir, 'Harbour', 'Ref Two.md'), 'utf8'), ref2);

    await finishSplit(srv.archiveDir);
    assert.ok((await fs.readFile(path.join(notesDir, 'Harbour', 'Ref Two.md'), 'utf8')).includes('[[Beacon]]'));
  });
} finally {
  await browser.close().catch(() => {});
  await srv.stop().catch(() => {});
}
process.exit(runner.finish() ? 1 : 0);
