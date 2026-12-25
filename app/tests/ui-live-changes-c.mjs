#!/usr/bin/env node
// The notes in the margin of a chapter, changed, removed or written again elsewhere while you have them in hand.
import { waitForCondition } from './ui-harness.mjs';
import { equal, liveChanges } from './helpers/live-changes.mjs';

await liveChanges(async (t) => {
  const { check, srv, page, one, send, start, elsewhere, mark } = t;

  await start('#reader/' + one); await page.waitForSelector('.page.reader [data-block]');

  await check('a note made, changed and removed elsewhere is followed beside its words, and the page is not set again', async () => {
    await page.evaluate(() => { window.__line = document.querySelector('.page.reader [data-block$=":1"]'); });
    const { annotation } = await send('POST', '/api/annotations', { textId: one, block: 3, start: 0, end: 9, quote: 'Paragraph', kind: 'note', note: 'From the other window' });
    const note = page.locator(`.note[data-a="${annotation.id}"] .nt`);
    await note.waitFor(); equal(await note.innerText(), 'From the other window', 'The note');
    await send('PATCH', '/api/annotations/' + annotation.id, { note: 'Said better', kind: 'note' });
    await page.waitForFunction(id => document.querySelector(`.note[data-a="${id}"] .nt`)?.innerText === 'Said better', annotation.id);
    await page.route('**/api/annotations/' + annotation.id, r => r.abort()); // what you type cannot be saved
    await note.click(); await page.keyboard.press('End'); await page.keyboard.type(', by you');
    await page.keyboard.press('Escape'); await page.waitForSelector('.nt[data-unsaved]');
    await elsewhere(() => send('DELETE', '/api/annotations/' + annotation.id));
    const yours = page.locator('.nt', { hasText: 'Said better, by you' });
    equal(await yours.count(), 1, 'Your words');
    await page.unroute('**/api/annotations/' + annotation.id);
    await yours.click(); await page.keyboard.press('End'); await page.keyboard.type(' alone'); await page.keyboard.press('Escape');
    await page.waitForFunction(() => window.ALEXANDRIA.annotations.some(a => a.note === 'Said better, by you alone'));
    equal(await page.locator('.nt[data-unsaved]').count(), 0, 'Notes not saved');
    const gone = (await send('POST', '/api/annotations', { textId: one, block: 5, start: 0, end: 9, quote: 'Paragraph', kind: 'note', note: 'Soon away' })).annotation;
    await page.waitForSelector(`.note[data-a="${gone.id}"]`);
    await send('DELETE', '/api/annotations/' + gone.id);
    await page.waitForSelector(`.note[data-a="${gone.id}"]`, { state: 'detached' });
    equal(await page.evaluate(() => window.__line.isConnected), true, 'The first line is the same one');
  });

  await check('a note emptied elsewhere can be written again there, and does not come back when its mark is removed', async () => {
    const { annotation: { id } } = await send('POST', '/api/annotations', { textId: one, block: 7, start: 0, end: 9, quote: 'Paragraph', kind: 'note', note: 'Emptied later' });
    const there = page.locator(`.note[data-a="${id}"]`), marked = page.locator(`.page.reader mark[data-a~="${id}"]`), change = (note, kind) => send('PATCH', '/api/annotations/' + id, { note, kind });
    await there.waitFor();
    await change('', 'mark'); await there.waitFor({ state: 'detached' });
    await change('Written again', 'note'); await there.getByText('Written again').waitFor();
    await change('', 'mark'); await there.waitFor({ state: 'detached' });
    await marked.first().click(); await page.waitForSelector('.selbar:not([hidden])');
    await send('DELETE', '/api/annotations/' + id);
    await marked.first().waitFor({ state: 'detached' });
    equal(await page.locator('.page.reader mark[data-a*="draft-"]').count(), 0, 'Marks that came back');
    equal(await page.evaluate(() => JSON.stringify(localStorage).includes('Emptied later') || JSON.stringify(localStorage).includes('Written again')), false, 'Kept to be written again');
    equal(await page.locator('.selbar:not([hidden])').count(), 0, 'What stood over the mark');
  });

  await check('a note you are writing keeps your words and your caret when it is changed elsewhere, and both are shown', async () => {
    const { annotation: { id } } = await send('POST', '/api/annotations', { textId: one, block: 8, start: 0, end: 9, quote: 'Paragraph', kind: 'note', note: 'Low water' });
    const at = `.note[data-a="${id}"]`, words = page.locator(at + ' .nt'), theirs = page.locator(at + ' .nc-body'), elsewhereSays = note => send('PATCH', '/api/annotations/' + id, { note, kind: 'note' });
    const kept = async () => (await (await fetch(srv.baseUrl + '/api/corpus.json', { headers: srv.headers })).json()).annotations.filter(a => a.target === one + ':8').map(a => a.note).sort().join(' | ');
    const keeps = async (text, what) => { try { await waitForCondition(async () => (await kept()) === text, ''); } catch { throw new Error(`${what}: "${await kept()}" instead of "${text}"`); } };
    const hand = () => page.evaluate(at => { const el = document.querySelector(at + ' .nt'), s = getSelection(), r = document.createRange(); r.selectNodeContents(el); r.setEnd(s.focusNode, s.focusOffset); return [document.activeElement === el, r.toString(), el.innerText]; }, at);
    await words.waitFor();
    await elsewhereSays('Low water, at six'); await words.getByText('Low water, at six').waitFor();
    await words.click(); await page.keyboard.press('Control+End'); await page.keyboard.type(' or so');
    await keeps('Low water, at six or so', 'After a change from elsewhere your own is saved');
    for (let i = 0; i < 6; i++) await page.keyboard.press('ArrowLeft'); // the caret stands inside your words
    const was = await hand(); equal(was, [true, 'Low water, at six', 'Low water, at six or so'], 'Where you are');
    await elsewhere(() => elsewhereSays('High water'));
    equal(await hand(), was, 'Your words and your caret, when it was changed elsewhere');
    await page.keyboard.type(' today'); await theirs.waitFor();
    equal(await hand(), [true, 'Low water, at six today', 'Low water, at six today or so'], 'Your words and your caret, beside the other ones');
    equal([await theirs.innerText(), await kept()], ['High water', 'High water'], 'The other words');
    await page.keyboard.press('Escape');
    await elsewhereSays('Slack water'); await theirs.getByText('Slack water').waitFor();
    equal(await words.innerText(), 'Low water, at six today or so', 'Your words, when it was changed there again');
    await page.locator(at + ' .nc-acts button', { hasText: 'Use newer' }).click();
    equal(await words.innerText(), 'Slack water', 'The newest, when you choose it');
    await words.click(); await page.keyboard.press('Control+End'); await page.keyboard.type(' now'); await page.keyboard.press('Escape');
    await keeps('Slack water now', 'Written on after choosing');
    // Changed there while you write, and then removed there: your words are a new note of yours.
    await words.click(); await page.keyboard.press('Control+End');
    await elsewhere(() => elsewhereSays('Ebb')); await page.keyboard.type(', mine'); await theirs.waitFor(); await page.keyboard.press('Escape');
    await send('DELETE', '/api/annotations/' + id);
    await keeps('Slack water now, mine', 'Your words, when the note was removed there'); // saved by itself, and maybe under the old id
    await page.waitForFunction(() => !document.querySelector('.note[data-a^="draft-"], .note-conflict'));
    const mine = page.locator('.note', { hasText: 'Slack water now, mine' });
    equal([await mine.count(), await mine.locator('.note-conflict').count()], [1, 0], 'Your note, with nothing left to choose');
    await mine.locator('.nt').click(); await page.keyboard.press('Control+End'); await page.keyboard.type('!'); await page.keyboard.press('Escape');
    await keeps('Slack water now, mine!', 'Your note');
    await page.waitForFunction(() => !Object.keys(localStorage).some((k) => k.startsWith('alexandria.unsaved-notes'))); // nothing is still to be saved
    await send('DELETE', '/api/annotations/' + await mine.getAttribute('data-a')); await mine.waitFor({ state: 'detached' });
  });

  await check('what you write while Keep both is saving goes into your copy, and the other two words wait for it', async () => {
    await start('#reader/' + one); await page.waitForSelector('.page.reader [data-block]');
    const { annotation: { id } } = await send('POST', '/api/annotations', { textId: one, block: 9, start: 0, end: 9, quote: 'Paragraph', kind: 'note', note: 'Ours' });
    const at = `.note[data-a="${id}"]`, words = page.locator(at + ' .nt'), choose = name => page.locator(at + ' .nc-acts button', { hasText: name });
    const onDisk = async () => (await (await fetch(srv.baseUrl + '/api/corpus.json', { headers: srv.headers })).json()).annotations.filter(a => a.target === one + ':9').map(a => a.note).sort();
    await words.waitFor(); await words.click(); await page.keyboard.press('Control+End');
    await elsewhere(() => send('PATCH', '/api/annotations/' + id, { note: 'Theirs', kind: 'note' }));
    await page.keyboard.type(', mine'); await choose('Keep both').waitFor();
    let answer; const held = new Promise(done => { answer = done; });
    await page.route('**/api/annotations', async r => { if (r.request().method() === 'POST') await held; await r.continue(); });
    await choose('Keep both').click();
    await words.click(); await page.keyboard.press('Control+End'); await page.keyboard.type(' and late');
    await choose('Keep mine').click(); await choose('Use newer').click();
    await words.click(); await page.keyboard.press('Control+End');
    answer(); await page.locator(at + ' .note-conflict').waitFor({ state: 'detached' });
    await page.unroute('**/api/annotations');
    await page.keyboard.type(', still'); await page.keyboard.press('Escape');
    try { await waitForCondition(async () => JSON.stringify(await onDisk()) === JSON.stringify(['Ours, mine and late, still', 'Theirs']), ''); }
    catch { throw new Error('On disk: ' + JSON.stringify(await onDisk())); }
    equal(await words.innerText(), 'Theirs', 'The other words, where they stood');
    for (const x of await page.locator('.note[data-a]').evaluateAll(all => all.map(n => n.dataset.a))) await send('DELETE', '/api/annotations/' + x);
    await page.waitForSelector('.note[data-a]', { state: 'detached' });
  });

  await check('a note you remove does not come back while it is on its way out, and Undo brings it once, whatever comes from elsewhere', async () => {
    await start('#reader/' + one); await page.waitForSelector('.page.reader [data-block]');
    const { annotation: { id } } = await send('POST', '/api/annotations', { textId: one, block: 5, start: 0, end: 9, quote: 'Paragraph', kind: 'note', note: 'Out and in again' });
    const mine = page.locator('.note', { hasText: 'Out and in again' }), made = []; await mine.waitFor();
    const during = async (url, act, n) => { // what comes while the server's answer is still on its way here
      let answer; const held = new Promise(done => { answer = done; }), there = new Promise(done => { page.route(url, async r => { const got = act.before ? null : await r.fetch(); done(); await held; await (got ? r.fulfill({ response: got }) : r.continue()); }); });
      await act(); await there;
      const { annotation } = await send('POST', '/api/annotations', { textId: one, block: 6, start: 0, end: 9, quote: 'Paragraph', kind: 'note', note: 'Meanwhile ' + n }); made.push(annotation.id);
      await page.locator('.note', { hasText: 'Meanwhile ' + n }).waitFor(); const seen = await mine.count();
      answer(); await page.locator('.read-status', { hasText: act.said }).waitFor({ state: act.said ? 'visible' : 'attached' }); await page.unroute(url); return seen;
    };
    const out = () => mine.getByRole('button', { name: 'Remove' }).press('Enter'); out.before = true; out.said = 'Note removed.';
    equal([await during('**/api/annotations/' + id + '*', out, 'one'), await mine.count()], [0, 0], 'Removed');
    const undo = () => page.locator('.read-status button', { hasText: 'Undo' }).press('Enter'); undo.said = '';
    await during('**/api/annotations/*/restore', undo, 'two'); await mine.first().waitFor(); await page.waitForTimeout(300);
    equal([await mine.count(), await page.evaluate(() => window.ALEXANDRIA.annotations.filter(a => a.note === 'Out and in again').length)], [1, 1], 'Brought back');
    for (const x of [id, ...made]) await send('DELETE', '/api/annotations/' + x);
    for (const x of [id, ...made]) await page.waitForSelector(`.note[data-a="${x}"]`, { state: 'detached' });
  });

  await check('a note removed elsewhere while your words for it are on their way: they are kept, and saved as a new note', async () => {
    await start('#reader/' + one); await page.waitForSelector('.page.reader [data-block]');
    const onDisk = async () => { const { annotations } = await (await fetch(srv.baseUrl + '/api/corpus.json', { headers: srv.headers })).json(); return annotations.filter(a => /^Late/.test(a.note || '')).map(a => a.note); };
    for (const first of [true, false]) { // the archive had your words before it was removed, or never got them
      const { annotation: { id } } = await send('POST', '/api/annotations', { textId: one, block: 7, start: 0, end: 9, quote: 'Paragraph', kind: 'note', note: 'Late' });
      const words = page.locator('.note .nt', { hasText: 'Late' }), url = '**/api/annotations/' + id + '*'; await words.waitFor();
      let answer; const held = new Promise(done => { answer = done; }), gone = new Promise(done => page.route(url, async r => { const got = first ? await r.fetch() : null; done(); await held; await (got ? r.fulfill({ response: got }) : r.continue()); }));
      await words.click(); await page.keyboard.press('Control+End'); await page.keyboard.type(', and mine'); await page.keyboard.press('Escape'); await gone;
      await send('DELETE', '/api/annotations/' + id);
      await page.waitForSelector(`.note[data-a="${id}"]`, { state: 'detached' });
      equal(await words.innerText(), 'Late, and mine', 'Your words meanwhile');
      answer(); await page.waitForFunction(() => !Object.keys(localStorage).some((k) => k.startsWith('alexandria.unsaved-notes')) && !document.querySelector('.note[data-a^="draft-"]'));
      await page.unroute(url);
      equal([await onDisk(), await words.allInnerTexts(), await page.evaluate(() => window.ALEXANDRIA.annotations.filter(a => /^Late/.test(a.note || '')).length)], [['Late, and mine'], ['Late, and mine'], 1], 'On disk, on the page and in the window');
      const now = await page.locator('.note', { hasText: 'Late' }).getAttribute('data-a');
      await send('DELETE', '/api/annotations/' + now); await words.waitFor({ state: 'detached' });
    }
  });

  await check('a note removed elsewhere while you write in it is saved as a new one when you leave it', async () => {
    const { annotation: { id } } = await send('POST', '/api/annotations', { textId: one, block: 7, start: 0, end: 9, quote: 'Paragraph', kind: 'note', note: 'Last' });
    const words = page.locator('.note .nt', { hasText: 'Last' }); await words.waitFor(); await words.click(); await page.keyboard.press('Control+End');
    await page.route('**/api/annotations/' + id + '*', r => r.abort()); await page.keyboard.type(' of all'); await page.locator('.note .nt[data-unsaved]').waitFor();
    await send('DELETE', '/api/annotations/' + id); await page.unroute('**/api/annotations/' + id + '*'); await page.keyboard.press('Escape');
    await page.waitForFunction(() => !Object.keys(localStorage).some((k) => k.startsWith('alexandria.unsaved-notes')) && !document.querySelector('.note[data-a^="draft-"], .nt[data-unsaved]')); // the new one may be given the old id
    equal(await words.allInnerTexts(), ['Last of all'], 'Your words');
    const now = await page.locator('.note', { hasText: 'Last of all' }).getAttribute('data-a'), { annotations } = await (await fetch(srv.baseUrl + '/api/corpus.json', { headers: srv.headers })).json();
    equal(annotations.filter(a => a.note === 'Last of all').map(a => a.id), [now], 'On disk');
    await send('DELETE', '/api/annotations/' + now); await words.waitFor({ state: 'detached' });
  });
});
