// Notes beside the page lists notes from the book's own folders (matching Contents -> Notes order) first,
// and notes from everywhere else in the archive after, both initially and while searching.
import { equal, ok } from './helpers/bare.mjs';
import { openStudio } from './helpers/studio.mjs';

const t = await openStudio();
try {
  await t.runner.check('Notes beside lists the book folders in Contents -> Notes order first, everything else after', async () => {
    const a = await t.archive({
      title: 'The Salt Ledger',
      kind: 'novel',
      chapters: [{ n: 1, title: 'Low Water', text: 'A quiet morning at the quay.' }],
    });
    // Create book notes first (older mtime) across living-core, working, and archive subfolders.
    await a.api('POST', '/api/notes/file', { folder: 'Salt Notes/Archive', title: 'Old Outline', content: 'Early harbour outline.\n' });
    await a.api('POST', '/api/notes/file', { folder: 'Salt Notes/Research', title: 'Tides', content: 'Harbour tide table.\n' });
    await a.api('POST', '/api/notes/file', { folder: 'Salt Notes/Characters', title: 'Ines', content: 'Harbour keeper.\n' });
    // Create an unrelated note AFTER the book notes so it has the newest mtime.
    await new Promise((r) => setTimeout(r, 30));
    await a.api('POST', '/api/notes/file', { folder: 'Other Book', title: 'Fresh Note', content: 'Harbour notes for another book.\n' });
    await a.api('PUT', `/api/manuscripts/${t.MS}/belongs`, { folders: ['Salt Notes'] });

    const p = t.watch(await (await t.context({ viewport: { width: 1280, height: 800 } })).newPage());
    await p.goto(`${a.base}/ui/index.html?theme=mordant&light=day&nohint#studio/${t.MS}/01`, { timeout: 45000 });
    await p.waitForFunction(() => AX.state.page?.view);
    await p.evaluate(() => document.fonts.ready);

    await p.keyboard.press('Alt+b');
    await p.waitForFunction(() => document.querySelectorAll('.desk-beside .beside-book').length >= 4);

    const rows = await p.evaluate(() => [...document.querySelectorAll('.desk-beside .beside-book')].map((el) => ({
      name: el.querySelector('.begin-name')?.textContent || '',
      by: el.querySelector('.begin-n')?.textContent || '',
      split: el.classList.contains('is-other-first'),
    })));
    const names = rows.map((r) => r.name);
    const idxInes = names.indexOf('Ines');
    const idxTides = names.indexOf('Tides');
    const idxOld = names.indexOf('Old Outline');
    const idxFresh = names.indexOf('Fresh Note');
    ok(idxInes >= 0 && idxTides >= 0 && idxOld >= 0 && idxFresh >= 0, 'all four notes listed: ' + JSON.stringify(rows));
    ok(idxInes < idxTides && idxTides < idxOld, 'book folders ordered living core -> working -> archive: ' + JSON.stringify(rows));
    ok(idxOld < idxFresh, 'all book-folder notes appear before notes from other folders: ' + JSON.stringify(rows));
    equal(rows[idxInes].by, 'Characters', 'relative folder label matches Contents -> Notes');
    equal(rows[idxTides].by, 'Research', 'working folder label matches Contents -> Notes');
    equal(rows[idxFresh].split, true, 'first non-book note carries visual divider');

    // Searching a word shared by both book notes and Other Book still lists book notes first.
    await p.fill('.desk-beside .pp-find', 'harbour');
    await p.waitForFunction(() => {
      const l = [...document.querySelectorAll('.desk-beside .beside-book .begin-name')].map((x) => x.textContent);
      return l.includes('Ines') && l.includes('Fresh Note');
    });
    const searchNames = await p.$$eval('.desk-beside .beside-book .begin-name', (l) => l.map((x) => x.textContent));
    ok(searchNames.indexOf('Ines') < searchNames.indexOf('Fresh Note'), 'search keeps book-folder notes ahead of other folders: ' + JSON.stringify(searchNames));

    // Clicking a note opens it cleanly in the beside pane.
    await p.locator('.desk-beside .beside-book', { hasText: 'Ines' }).click();
    await p.waitForSelector('.note-beside .ns');
    await p.close();
  });
} finally {
  await t.finish();
}
