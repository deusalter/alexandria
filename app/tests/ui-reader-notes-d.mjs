// A note whose saving is cut short, and one that is taken away: nothing typed is lost, nothing comes twice, and Undo has it back.
import { equal, ok } from './helpers/reader.mjs';
import { B, until, words, notesSuite } from './helpers/reader-notes.mjs';

await notesSuite(({ t, check, open, kept }) => [
  () => check('when only the answer is lost, trying again does not make the note twice', async () => {
    const p = await open(15); await words(p, 15); let lost = 0; await p.route('**/api/annotations', async (r) => { if (lost++) return r.continue(); await r.fetch(); await r.abort(); });
    await p.keyboard.press('n'); await p.waitForFunction(() => document.activeElement.classList.contains('nt')); await p.keyboard.type('Once'); await p.waitForSelector('.saying .read-status >> text=could not be saved'); equal(kept(15).map((a) => a.note), ['Once'], 'the archive has it');
    await p.keyboard.type(' only'); await until(() => kept(15).some((a) => a.note === 'Once only'), 'saved'); equal(kept(15).length, 1, 'one note'); await p.reload(); await p.waitForSelector('.book[data-text="t-moby-dick-15"] .nt >> text=Once only'); equal(await p.locator('.book[data-text="t-moby-dick-15"] .nt').count(), 1, 'one on the page');
  }),
  () => check('a new note you empty or remove when only the answer to it was lost does not come back', async () => {
    for (const [n, how] of [[52, 'emptied'], [53, 'removed'], [54, 'emptied, and the window loaded again before it can be told']]) {
      const p = await open(n), book = `.book[data-text="t-moby-dick-${n}"]`; await words(p, n); let lost = 0, shut = false; await p.route('**/api/annotations*', async (r) => { if (shut) return r.abort(); if (lost++) return r.continue(); await r.fetch(); await r.abort(); });
      await p.keyboard.press('n'); await p.waitForFunction(() => document.activeElement.classList.contains('nt')); await p.keyboard.insertText('Never mind'); await p.waitForSelector('.saying .read-status >> text=could not be saved'); equal(kept(n).map((a) => a.note), ['Never mind'], 'the archive has it'); shut = n === 54;
      if (n === 53) { await p.hover(book + ' .nt'); await p.click(book + ' .note-acts button:text-is("Remove")'); } else { await p.keyboard.press('Control+a'); await p.keyboard.press('Delete'); await p.keyboard.press('Escape'); }
      if (n === 54) { await p.waitForFunction(() => Object.entries(localStorage).some(([k, v]) => k.startsWith('alexandria.unsaved-notes') && v.includes('"note":""'))); shut = false; await p.reload(); }
      await until(() => !kept(n)[0]?.note, how); await p.reload(); await p.waitForSelector(book + ' .blk'); await p.waitForFunction(() => !Object.keys(localStorage).some((k) => k.startsWith('alexandria.unsaved-notes'))); equal(await p.locator(book + ' .nt').count(), 0, how + ', also when you come back'); await p.close();
    }
  }),
  () => check('nothing typed is lost when the window closes at once, or when you leave after a save that failed', async () => {
    const p = await open(11); await words(p, 11); await p.keyboard.press('n'); await p.waitForFunction(() => document.activeElement.classList.contains('nt')); await p.route('**/api/annotations*', (r) => r.abort()); await p.keyboard.type('Typed and gone'); await p.reload(); ok(kept(11).length === 0 || (kept(11).length === 1 && kept(11)[0].note === 'Typed and gone'), 'at most one copy saved on reload');
    await p.unroute('**/api/annotations*'); await p.reload(); await p.waitForSelector('.book[data-text="t-moby-dick-11"] .nt >> text=Typed and gone'); await p.waitForFunction(() => !Object.keys(localStorage).some((k) => k.startsWith('alexandria.unsaved-notes'))); equal(kept(11).map((a) => a.note), ['Typed and gone'], 'kept after all, once');
    await p.click('.book[data-text="t-moby-dick-11"] .nt'); await p.keyboard.press('End'); await p.route('**/api/annotations/*', (r) => r.abort()); await p.keyboard.type(', and changed'); await p.waitForSelector('.saying .read-status >> text=could not be saved'); await p.evaluate(() => AX.go('#library')); await p.waitForSelector('.page.library');
    await p.unroute('**/api/annotations/*'); await p.evaluate(() => AX.go('#reader/t-moby-dick-11')); await until(() => kept(11)[0].note === 'Typed and gone, and changed', 'the change too'); equal(kept(11).length, 1, 'one note');
  }),
  () => check('a note the archive refused stays with its window while that is open, and is kept by the next one when it has closed', async () => {
    const p = await open(17); await words(p, 17); await p.keyboard.press('n'); await p.waitForFunction(() => document.activeElement.classList.contains('nt')); await p.route('**/api/annotations*', (r) => r.abort()); await p.keyboard.type('Only here'); await p.waitForSelector('.saying .read-status >> text=could not be saved');
    const next = async () => { const q = await p.context().newPage(); q.setDefaultTimeout(process.env.CI ? 20000 : 6000); await q.goto(t.base + '/ui/index.html#reader/t-moby-dick-17'); await q.waitForSelector('.book .blk'); return q; };
    const q = await next(); await q.waitForTimeout(3000); equal(kept(17).length, 0, 'left alone'); await p.close(); const r = await next(), s = await next(); await Promise.all([q, r, s].map((x) => x.reload())); await until(() => kept(17).length > 0, 'kept'); await Promise.all([q, r, s].map((x) => x.waitForFunction(() => !Object.keys(localStorage).some((k) => k.startsWith('alexandria.unsaved-notes'))))); await q.waitForTimeout(600); equal(kept(17).map((a) => a.note), ['Only here'], 'once, though three windows opened');
  }),
  () => check('a note left behind is kept once, also when you go to another book and back while it is on its way; a refused one says so', async () => {
    const p = await open(18); await words(p, 18); await p.keyboard.press('n'); await p.waitForFunction(() => document.activeElement.classList.contains('nt')); await p.route('**/api/annotations*', (r) => r.abort()); await p.keyboard.type('Left behind'); await p.waitForSelector('.saying .read-status >> text=could not be saved'); await p.reload();
    await p.waitForSelector('.saying .read-status >> text=not in the archive yet', { timeout: 15000 }); equal(kept(18).length, 0, 'refused'); await p.unroute('**/api/annotations*'); await p.reload(); await p.waitForSelector('.book .blk');
    for (const to of ['#library', '#reader/t-moby-dick-18', '#library', '#reader/t-moby-dick-18']) { await p.evaluate((x) => AX.go(x), to); await p.waitForSelector(to === '#library' ? '.page.library' : '.book .blk'); }
    await p.waitForSelector('.book[data-text="t-moby-dick-18"] .nt >> text=Left behind', { timeout: 15000 }); await p.waitForTimeout(400); equal(kept(18).map((a) => a.note), ['Left behind'], 'once'); equal(await p.locator('.book[data-text="t-moby-dick-18"] .nt').count(), 1, 'one on the page');
  }),
  () => check('a note from another day can be removed and brought back, whole', async () => {
    let p = await open(13); const w = await words(p, 13); await p.keyboard.press('n'); await p.waitForFunction(() => document.activeElement.classList.contains('nt')); await p.keyboard.type('Bring me back'); await p.keyboard.press('Escape'); await until(() => kept(13).length === 1, 'kept'); await p.reload(); const n = p.locator('.book[data-text="t-moby-dick-13"] .note'); await n.waitFor();
    // The button is there while the pointer is on the note, and a late face can still move the note from under it.
    for (let i = 0; i < 12; i++) { await n.hover(); if (await n.getByRole('button', { name: 'Remove' }).click({ timeout: 700 }).then(() => true, () => false)) break; } await until(() => kept(13).length === 0, 'removed'); await p.route('**/api/annotations/**', (r) => r.abort()); await p.click('.read-status >> text=Undo'); await p.waitForSelector('.saying .read-status >> text=could not be brought back'); await p.unroute('**/api/annotations/**');
    await p.click('.read-status >> text=Try again'); await until(() => kept(13).length === 1, 'back'); equal([kept(13)[0].quote, kept(13)[0].note], [w, 'Bring me back']); await n.waitFor();
  }),
  () => check('leaving the book in the middle of a word saves the whole of it, once', async () => {
    const p = await open(12); await words(p, 12); await p.keyboard.press('n'); await p.waitForFunction(() => document.activeElement.classList.contains('nt')); await p.keyboard.type('In one breath'); await p.evaluate(() => AX.go('#library')); await p.waitForSelector('.page.library'); await p.evaluate(() => AX.go('#reader/t-moby-dick-12'));
    await until(() => kept(12).length === 1, 'kept'); await p.waitForSelector('.book[data-text="t-moby-dick-12"] .nt >> text=In one breath'); await p.waitForTimeout(300); equal(kept(12).map((a) => a.note), ['In one breath'], 'once');
  }),
]);
