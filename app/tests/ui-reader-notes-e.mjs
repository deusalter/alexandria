// A note in two windows, one of them closed or gone: what was written in each is kept, and you choose.
import { equal, ok } from './helpers/reader.mjs';
import { B, until, words, notesSuite } from './helpers/reader-notes.mjs';
import { patient } from './ui-harness.mjs';

await notesSuite(({ t, check, open, kept }) => [
  () => check('one note written in two windows at once: one crashes, the other is closed, and the next has the words of both', async () => {
    const p = await open(55), nt = '.book[data-text="t-moby-dick-55"] .nt'; await words(p, 55); await p.keyboard.press('n'); await p.waitForFunction(() => document.activeElement.classList.contains('nt')); await p.keyboard.type('Both'); await until(() => kept(55)[0]?.note === 'Both', 'kept'); await p.keyboard.press('Escape');
    const c = p.context(), next = async () => { const q = await c.newPage(); q.setDefaultTimeout(patient(8000)); await q.goto(t.base + '/ui/index.html#reader/t-moby-dick-55'); await q.waitForSelector(nt); return q; }, q = await next();
    const mine = ' of the first window, letter by letter', yours = ' of the second one, and at the same time';
    for (const x of [p, q]) { await x.route('**/api/annotations/*', (r) => r.abort()); await x.click(nt); await x.keyboard.press('Control+End'); } await Promise.all([p.keyboard.type(mine), q.keyboard.type(yours)]);
    const look = await c.newPage(); await look.goto(t.base + '/ui/css/scale.css').catch(() => {}); const there = () => look.evaluate(() => JSON.stringify({ ...localStorage })); await until(async () => { const s = await there(); return s.includes('Both' + mine) && s.includes('Both' + yours); }, 'the words of both');
    const cdp = await c.newCDPSession(p); cdp.send('Page.crash').catch(() => {}); await p.waitForEvent('crash'); await q.close(); equal(kept(55)[0].note, 'Both', 'the archive has heard of neither');
    const r = await next(); await r.waitForSelector('.note-conflict'); equal([await r.innerText(nt), await r.innerText('.nc-body')].sort(), ['Both' + mine, 'Both' + yours].sort(), 'both stand there'); equal(kept(55).length, 1, 'of one note');
    await r.click('.note-conflict >> text=Keep both'); await until(() => kept(55).length === 2, 'both kept'); equal(kept(55).map((x) => x.note).sort(), ['Both' + mine, 'Both' + yours].sort(), 'in the archive'); await r.waitForFunction(() => !Object.keys(localStorage).some((k) => k.startsWith('alexandria.unsaved-notes'))); await Promise.all([look, r].map((x) => x.close()));
  }),
  () => check('what a closed window left never takes the place of what you wrote here since: you choose, also while you write on', async () => {
    for (const [n, writing] of [[30, false], [31, true]]) {
      const p = await open(n), nt = `.book[data-text="t-moby-dick-${n}"] .nt`, c = p.context(); await words(p, n); await p.keyboard.press('n'); await p.waitForFunction(() => document.activeElement.classList.contains('nt')); await p.keyboard.type('Base'); await until(() => kept(n)[0]?.note === 'Base', 'kept'); await p.keyboard.press('Escape');
      const q = await c.newPage(); q.setDefaultTimeout(patient(8000)); await q.goto(t.base + '/ui/index.html#reader/t-moby-dick-' + n); await q.waitForSelector(nt); let shut = true; for (const x of [p, q]) await x.route('**/api/annotations/*', (r) => shut ? r.abort() : r.continue());
      const write = async (x, text) => { await x.click(nt); await x.keyboard.press('Control+End'); await x.keyboard.type(text); }; await write(p, ' from the one that is closed'); await p.waitForSelector('.saying .read-status >> text=could not be saved'); await p.close();
      await q.reload(); await q.waitForSelector(nt); await q.waitForSelector('.saying .read-status >> text=not in the archive yet'); await write(q, ' from here'); await q.waitForSelector('.saying .read-status >> text=could not be saved'); if (!writing) await q.keyboard.press('Escape');
      shut = false; await q.evaluate(() => dispatchEvent(new Event('online'))); if (writing) { for (const x of ', and more of it') { await q.keyboard.type(x); await q.waitForTimeout(60); } await until(() => kept(n)[0].note === 'Base from here, and more of it', 'what you write goes in'); equal(await q.innerText(nt), 'Base from here, and more of it', 'and stays under your hands'); await q.keyboard.press('Escape'); }
      const here = 'Base from here' + (writing ? ', and more of it' : ''); await q.waitForSelector('.note-conflict'); await q.waitForTimeout(700); equal([await q.innerText(nt), await q.innerText('.nc-body'), kept(n).map((x) => x.note)], ['Base from the one that is closed', here, [here]], 'both stand there, and nothing is chosen for you');
      await q.click('.note-conflict >> text=Keep both'); await until(() => kept(n).length === 2, 'both kept'); equal(kept(n).map((x) => x.note).sort(), ['Base from the one that is closed', here].sort(), 'in the archive'); await q.waitForFunction(() => !Object.keys(localStorage).some((k) => k.startsWith('alexandria.unsaved-notes'))); await q.close();
    }
  }),
  () => check('a new note a closed window left stands beside the new one you write at the same words, and takes nothing from it', async () => {
    const p = await open(32), nt = '.book[data-text="t-moby-dick-32"] .nt', c = p.context(), q = await c.newPage(); q.setDefaultTimeout(patient(8000)); await q.goto(t.base + '/ui/index.html#reader/t-moby-dick-32'); await q.waitForSelector(`[data-block="${B(32)}"]`); let shut = true; for (const x of [p, q]) await x.route('**/api/annotations**', (r) => shut ? r.abort() : r.continue());
    const begin = async (x, text) => { await words(x, 32); await x.keyboard.press('n'); await x.waitForFunction(() => document.activeElement.classList.contains('nt')); await x.keyboard.type(text); }; await begin(p, 'Of the window that is closed'); await p.waitForSelector('.saying .read-status >> text=could not be saved'); await p.close();
    await q.reload(); await q.waitForSelector('.saying .read-status >> text=not in the archive yet'); await begin(q, 'Written here'); shut = false; await q.evaluate(() => dispatchEvent(new Event('online'))); for (const x of ', and more of it') { await q.keyboard.type(x); await q.waitForTimeout(60); } await until(() => kept(32).length === 2, 'both kept'); await q.keyboard.press('Escape');
    const both = ['Of the window that is closed', 'Written here, and more of it']; await until(() => kept(32).some((x) => x.note === both[1]), 'all you wrote'); equal([kept(32).map((x) => x.note).sort(), (await q.locator(nt).allInnerTexts()).sort(), await q.locator('.note-conflict').count()], [both, both, 0], 'in the archive and on the page'); await q.waitForFunction(() => !Object.keys(localStorage).some((k) => k.startsWith('alexandria.unsaved-notes'))); await q.close();
  }),
  () => check('“Keep both” that is slow to save: the keyboard stays with your words, and removing the note meanwhile does no harm', async () => {
    // Your note says “Mine”; the archive has a newer one, or an emptied one. “Keep both” is pressed and held back.
    const conflict = async (n, theirs) => {
      const p = await open(n), nt = `.book[data-text="t-moby-dick-${n}"] .nt`, broke = []; p.on('pageerror', (e) => broke.push(e.message));
      await words(p, n); await p.keyboard.press('n'); await p.waitForFunction(() => document.activeElement.classList.contains('nt')); await p.keyboard.type('Theirs'); await until(() => kept(n)[0]?.note === 'Theirs', 'kept'); await p.keyboard.press('Escape'); const a = kept(n)[0];
      await p.evaluate(() => AX.go('#library')); await p.waitForSelector('.page.library');
      await p.evaluate(async ([a, theirs]) => {
        if (!theirs) await fetch('/api/annotations/' + encodeURIComponent(a.id), { method: 'PATCH', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ note: '', kind: 'mark', rev: a.rev }) });
        localStorage.setItem('alexandria.unsaved-notes', JSON.stringify({ ['gone ' + a.id]: { textId: a.textId, block: a.target, start: a.start, end: a.end, quote: a.quote, note: 'Mine', id: a.id, from: 'gone', at: Date.now() - 9000, rev: 'an-older-one' } })); dispatchEvent(new Event('ax:unsaved'));
      }, [a, theirs]);
      await p.waitForFunction(() => !document.getElementById('unsent').hidden, null, { timeout: patient(9000) }); await p.click('#unsent'); await p.waitForSelector('.note-conflict');
      let release, asked = 0; const held = new Promise((r) => { release = r; }); await p.route('**/api/annotations', async (r) => { if (r.request().method() === 'POST') { asked++; await held; } await r.continue(); });
      await p.click('.note-conflict >> text=Keep both'); await until(() => asked === 1, 'on its way');
      const done = async (want, what) => { await p.waitForFunction(() => !document.querySelector('.note-conflict') && !Object.keys(localStorage).some((k) => k.startsWith('alexandria.unsaved-notes'))); await until(() => JSON.stringify(kept(n).map((x) => x.note).sort()) === JSON.stringify(want), what + ': ' + JSON.stringify(kept(n).map((x) => x.note))); equal(broke, [], what + ': nothing broke'); await p.close(); };
      // The archive will not take a removal.
      const refuse = async () => { const seen = { asked: false }; await p.route('**/api/annotations/*', (r) => r.request().method() === 'DELETE' ? (seen.asked = true, r.fulfill({ status: 500, json: { error: 'No.' } })) : r.continue()); return seen; };
      return { p, nt, release, done, refuse };
    };
    const at = async (p, nt) => { await p.click(nt); await p.keyboard.press('Control+End'); };
    { const { p, nt, release, done } = await conflict(50, true); await at(p, nt); release(); await p.waitForFunction(() => !document.querySelector('.note-conflict')); await p.keyboard.type(' added'); await p.keyboard.press('Escape'); await done(['Mine added', 'Theirs'], 'writing on goes into yours'); }
    { const { p, nt, release, done } = await conflict(51, false); await at(p, nt); await p.keyboard.type(' and more'); release(); await p.waitForFunction(() => !document.querySelector('.note-conflict')); await p.keyboard.press('Escape'); await done(['', 'Mine and more'], 'beside an emptied one, once'); }
    { const { p, nt, release, done } = await conflict(52, false); await at(p, nt); await p.keyboard.type(' and more'); await p.click('.book[data-text="t-moby-dick-52"] mark >> nth=0'); ok(await p.isHidden('.selbar'), 'unsaved words open the note rather than the bar'); equal(await p.innerText(nt), 'Mine and more', 'unsaved words stay visible'); await words(p, 52); await p.click('.selbar >> text=Unmark'); release(); await done(['Mine and more'], 'removed meanwhile, and your words stay'); }
    { const { p, nt, release, done, refuse } = await conflict(53, true), no = await refuse(); await at(p, nt); await p.keyboard.type(' and more'); await words(p, 53); await p.click('.selbar >> text=Unmark'); release(); await until(() => no.asked, 'asked to remove'); await done(['Mine and more', 'Theirs'], 'unmarked meanwhile and refused'); }
    { const { p, nt, release, done, refuse } = await conflict(54, false), no = await refuse(); await at(p, nt); await p.keyboard.type(' and more'); await p.click('.book[data-text="t-moby-dick-54"] mark >> nth=0'); ok(await p.isHidden('.selbar'), 'unsaved words open the note rather than the bar'); equal(await p.innerText(nt), 'Mine and more', 'unsaved words stay visible'); await words(p, 54); await p.click('.selbar >> text=Unmark'); release(); await until(() => no.asked, 'asked to remove'); await done(['', 'Mine and more'], 'removed meanwhile and refused'); }
  }),
  () => check('pressing a highlight with unsaved words opens the note and removes via its own Remove; an emptied unsaved note offers the bar', async () => {
    // 1. Highlight with unsaved words (archive offline): pressing the highlight opens the note, words stay, note's own Remove deletes it cleanly.
    const p1 = await open(56), nt1 = '.book[data-text="t-moby-dick-56"] .nt';
    let shut1 = true;
    await p1.route('**/api/annotations**', (r) => shut1 ? r.abort() : r.continue());
    await words(p1, 56); await p1.keyboard.press('n'); await p1.waitForFunction(() => document.activeElement.classList.contains('nt'));
    await p1.keyboard.type('Unsaved note here');
    await p1.keyboard.press('Escape');
    await p1.waitForSelector('.saying .read-status >> text=could not be saved');
    await p1.click('.book[data-text="t-moby-dick-56"] mark >> nth=0');
    ok(await p1.isHidden('.selbar'), 'unsaved words open the note, not the bar');
    equal(await p1.innerText(nt1), 'Unsaved note here', 'unsaved words are still there');
    shut1 = false;
    await p1.click(nt1);
    await p1.click('.book[data-text="t-moby-dick-56"] .note-acts >> text=Remove');
    await p1.waitForSelector('.saying .read-status >> text=Note removed');
    await p1.evaluate(() => dispatchEvent(new Event('online')));
    await p1.waitForTimeout(300);
    equal([await p1.locator('.book[data-text="t-moby-dick-56"] mark').count(), kept(56).length], [0, 0], 'removed and nothing comes back');
    await p1.close();

    // 2. Highlight whose saved note was emptied while offline (no letters left): pressing the highlight offers the bar with Remove.
    const p2 = await open(57), nt2 = '.book[data-text="t-moby-dick-57"] .nt';
    await words(p2, 57); await p2.keyboard.press('n'); await p2.waitForFunction(() => document.activeElement.classList.contains('nt'));
    await p2.keyboard.type('Will be emptied');
    await until(() => kept(57)[0]?.note === 'Will be emptied', 'initial note saved');
    await p2.keyboard.press('Escape');
    let shut2 = true;
    await p2.route('**/api/annotations/*', (r) => shut2 ? r.abort() : r.continue());
    await p2.click(nt2); await p2.keyboard.press('Control+a'); await p2.keyboard.press('Backspace'); await p2.keyboard.press('Escape');
    await p2.waitForSelector('.saying .read-status >> text=could not be saved');
    await p2.click('.book[data-text="t-moby-dick-57"] mark >> nth=0');
    await p2.waitForSelector('.selbar:not([hidden]) >> text=Remove');
    shut2 = false;
    await p2.click('.selbar >> text=Remove');
    await until(() => kept(57).length === 0, 'emptied unsaved note removed via bar');
    await p2.evaluate(() => dispatchEvent(new Event('online')));
    await p2.waitForTimeout(300);
    equal([await p2.locator('.book[data-text="t-moby-dick-57"] mark').count(), kept(57).length], [0, 0], 'nothing comes back after removal');
    await p2.close();
  }),
  () => check('a note left behind is sent from the Studio too, unless a book is open beside the draft', async () => {
    const p = await open(26), write = async (text) => { await p.keyboard.press('n'); await p.waitForFunction(() => document.activeElement.classList.contains('nt')); await p.keyboard.type(text); await p.waitForSelector('.saying .read-status >> text=could not be saved'); await p.keyboard.press('Escape'); }, saysSo = () => p.waitForFunction(() => !document.getElementById('unsent').hidden, null, { timeout: patient(9000) }), online = () => p.evaluate(() => dispatchEvent(new Event('online')));
    const ms = await p.evaluate(async () => { const r = await (await fetch('/api/manuscripts', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: '{"title":"A draft"}' })).json(); await (await import('/ui/js/archive.js')).refresh(); return (r.manuscript || r).id; }), studio = '#studio/' + ms, there = () => p.waitForFunction(() => AX.state.route.surface === 'studio' && AX.state.page?.view);
    await words(p, 26); await p.route('**/api/annotations*', (r) => r.abort()); await write('From the desk'); await p.evaluate((x) => AX.go(x), studio); await there(); await saysSo(); equal([await p.getAttribute('#unsent', 'href'), kept(26).length], ['#reader/t-moby-dick-26', 0], 'said, and leads to it');
    await p.unroute('**/api/annotations*'); await online(); await until(() => kept(26)[0]?.note === 'From the desk', 'sent'); await p.waitForFunction(() => document.getElementById('unsent').hidden && !Object.keys(localStorage).some((k) => k.startsWith('alexandria.unsaved-notes')));
    // The book beside the draft says it itself; once it is closed the bar does, and sends it.
    await p.keyboard.press('Alt+b'); await p.click('.beside-kinds button:text-is("Books")'); await p.click('.beside-book >> text=Moby'); await p.waitForSelector('.desk-beside .book .blk'); const [at, n] = await p.evaluate(() => [...document.querySelectorAll('.desk-beside .blk')].find((b) => b.dataset.block && b._text?.length > 60 && !b.querySelector('mark')).dataset.block.match(/\d+/g).slice(-2));
    const had = kept(at).length; await words(p, at, 24, n); await p.route('**/api/annotations*', (r) => r.abort()); await write('Beside it'); await p.waitForTimeout(1700); ok(await p.isHidden('#unsent'), 'the book says it'); await p.keyboard.press('Alt+b'); await p.waitForSelector('.desk-beside', { state: 'hidden' }); await saysSo();
    await p.unroute('**/api/annotations*'); await p.reload(); await there(); await until(() => kept(at).some((a) => a.note === 'Beside it'), 'sent by the next window, in the Studio'); equal(kept(at).length, had + 1, 'once');
  }),
]);
