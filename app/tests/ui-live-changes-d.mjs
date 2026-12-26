#!/usr/bin/env node
// Manuscripts, notes, Discoveries and Settings, open while something is written elsewhere.
import fs from 'node:fs';
import path from 'node:path';
import { saveDiscovery } from '../server/connections/store.mjs';
import { authenticateContext, startRealServer, waitForCondition } from './ui-harness.mjs';
import { equal, liveChanges } from './helpers/live-changes.mjs';

await liveChanges(async (t) => {
  let { srv } = t;
  const { check, page, one, send, listening, start, onPage, elsewhere, known } = t;

  await check('what you write in the Studio is there when you come back to it, whatever came from elsewhere meanwhile', async () => {
    const { manuscript } = await send('POST', '/api/manuscripts', { title: 'Salt', kind: 'novel' }), put = (n, text) => send('PUT', `/api/manuscripts/${manuscript.id}/chapters/${n}`, { title: 'Chapter ' + n, text });
    await put('01', 'The tide was out.'); await put('02', 'The second day.');
    const first = manuscript.id + '/01', dir = path.join(srv.archiveDir, 'manuscripts', manuscript.id), draft = `**/api/manuscripts/${manuscript.id}/draft`;
    const kept = () => fs.readdirSync(dir, { recursive: true }).filter(f => /01\.md$/.test(f)).map(f => fs.readFileSync(path.join(dir, f), 'utf8')).join();
    const onDisk = async text => { try { await waitForCondition(() => kept().includes(text), ''); } catch { throw new Error(`The archive never had "${text}", but: ${kept()}`); } };
    const shows = async (...said) => { try { await page.waitForFunction(all => { const v = window.AX.state.route.surface === 'studio' && window.AX.state.page?.view; return v && all.every(x => v.state.doc.toString().includes(x)); }, said); } catch { throw new Error('The page never had: ' + said.join(' | ')); } };
    const add = async (after, text) => { await page.evaluate(x => { const v = window.AX.state.page.view; v.dispatch({ selection: { anchor: v.state.doc.toString().indexOf(x) + x.length }, scrollIntoView: true }); v.focus(); }, after); await page.keyboard.type(text); };
    const library = async () => { await page.evaluate(() => { location.hash = '#library'; }); await page.waitForSelector('.page.library'); }, back = () => page.evaluate(to => { location.hash = '#studio/' + to; }, first);
    const other = n => elsewhere(() => send('POST', '/api/memory', { title: 'Meanwhile ' + n, body: 'Words.' }));
    await start('#studio/' + first);
    await shows('The tide was out.', 'The second day.');
    await add('The tide was out.', ' Nobody came.');
    await other(1);
    await shows('The tide was out. Nobody came.');
    await onDisk('Nobody came');
    // An answer that comes from elsewhere stands beside its words, and the caret where it was.
    const caret = () => page.evaluate(() => { const v = window.AX.state.page.view, at = v.state.selection.main.head; return [v.hasFocus, v.state.sliceDoc(at - 12, at)]; });
    await page.keyboard.press('ArrowLeft'); equal(await caret(), [true, ' Nobody came'], 'The caret');
    fs.mkdirSync(path.join(srv.archiveDir, 'summons'), { recursive: true });
    fs.writeFileSync(path.join(srv.archiveDir, 'summons', 's-9001.json'), JSON.stringify({ id: 's-9001', agent: 'claude', date: '2026-01-02T03:04:05.000Z', prompt: 'Is it slow?', response: ['It is slow, and it should be.'], anchor: { textId: first, quote: 'The tide was out.' } }));
    await page.locator('.writing-page .margin.left .gloss', { hasText: 'It is slow' }).waitFor();
    equal(await caret(), [true, ' Nobody came'], 'The caret, when an answer came');
    await library();
    await elsewhere(() => put('02', 'The second day, told by another hand.'));
    await back();
    await shows('The tide was out. Nobody came.', 'The second day, told by another hand.');
    // Leaving before the server has your last words, while something else is read.
    let hold = true;
    await page.route(draft, async r => { while (hold && r.request().method() === 'PUT') await new Promise(done => setTimeout(done, 50)); await r.continue(); });
    await add('Nobody came.', ' Then a boat.');
    await library();
    await other(2);
    equal(kept().includes('Then a boat'), false, 'The server has your last words already');
    await back();
    await shows('The tide was out. Nobody came. Then a boat.');
    await other(3);
    await shows('The tide was out. Nobody came. Then a boat.');
    hold = false;
    await onDisk('Nobody came. Then a boat.');
    await library();
    await page.waitForFunction(id => JSON.stringify(window.ALEXANDRIA.get(id)?.text || '').includes('Then a boat'), first); // what the rest of the app has of it
    await page.unroute(draft);
  });

  await check('a manuscript you have open follows what another editor writes, and your caret stays at its words', async () => {
    const { manuscript } = await send('POST', '/api/manuscripts', { title: 'Shoal', kind: 'novel' }), put = (n, text) => send('PUT', `/api/manuscripts/${manuscript.id}/chapters/${n}`, { title: 'Chapter ' + n, text });
    await put('01', 'The buoy swung.\n\nNobody rowed out.'); await put('02', 'A second watch.');
    const doc = () => page.evaluate(() => window.AX.state.page?.view?.state.doc.toString() || ''), says = text => page.waitForFunction(t => window.AX.state.page?.view?.state.doc.toString().includes(t), text);
    const caret = () => page.evaluate(() => { const v = window.AX.state.page.view, at = v.state.selection.main.head; return [v.hasFocus, v.state.sliceDoc(at - 11, at)]; });
    await start('#studio/' + manuscript.id + '/01'); await says('Nobody rowed out.');
    await page.evaluate(() => { const v = window.AX.state.page.view; v.dispatch({ selection: { anchor: v.state.doc.toString().indexOf('Nobody rowed') + 12 } }); v.focus(); });
    equal(await caret(), [true, 'obody rowed'], 'The caret');
    await put('01', 'The buoy swung twice in the dark.\n\nNobody rowed out.'); await says('twice in the dark');
    equal(await caret(), [true, 'obody rowed'], 'The caret after a line above it changed');
    await put('02', 'A second watch, and colder.'); await says('and colder');
    await page.keyboard.type(' far'); await page.waitForTimeout(100);
    equal((await doc()).includes('Nobody rowed far out.'), true, 'Your words');
    await waitForCondition(async () => (await (await fetch(`${srv.baseUrl}/api/manuscripts/${manuscript.id}/draft`, { headers: srv.headers })).json()).texts['01'].text.includes('swung twice in the dark.\n\nNobody rowed far out.'), 'Both are in the archive');
  });

  await check('a note you have open follows its file: the page, the block under your caret, and the folder beside it', async () => {
    const dir = path.join(srv.archiveDir, 'memory', 'notes', 'Tides'), file = path.join(dir, 'Moon.md'), write = text => fs.writeFileSync(file, text), text = () => fs.readFileSync(file, 'utf8');
    fs.mkdirSync(dir, { recursive: true }); write('First line.\n\nThe second one.\n\nThe last.\n');
    await start('#human-memory/n/Tides/Moon.md'); await onPage('The second one.');
    write('First line, longer now.\n\nThe second one.\n\nThe last.\n'); await onPage('longer now');
    // The caret in one block, changes above it and below it.
    await page.locator('.sheet .md-block', { hasText: 'The second one.' }).click();
    const box = page.locator('.sheet textarea.md-edit'); await box.waitFor(); await page.keyboard.press('Home');
    for (let i = 0; i < 4; i++) await page.keyboard.press('ArrowRight');
    await box.evaluate(b => { b.same = true; });
    write('A new opening.\n\nFirst line, longer now.\n\nThe second one.\n\nThe last, and one more.\n'); await onPage('A new opening.'); await onPage('one more');
    equal(await box.evaluate(b => [b.same, b === document.activeElement, b.selectionStart, b.value]), [true, true, 4, 'The second one.'], 'The block under your caret');
    await page.keyboard.type('very ');
    await waitForCondition(() => text() === 'A new opening.\n\nFirst line, longer now.\n\nThe very second one.\n\nThe last, and one more.\n', 'Both are in the file');
    // Written in the very block you are in. All of yours is saved: the new words appear there, with your caret where it was.
    write(text().replace('second one.', 'second one, said the other.')); await page.waitForFunction(() => document.querySelector('.sheet textarea.md-edit')?.value === 'The very second one, said the other.');
    equal(await box.evaluate(b => [b === document.activeElement, b.selectionStart]), [true, 9], 'Your caret in the block that changed');
    await page.keyboard.type('much '); await waitForCondition(() => text().includes('The very much second one, said the other.'), 'Your words and the other ones are in the file');
    // Something of yours is not saved yet: yours stays, and both are kept.
    await page.keyboard.type('later '); write(text().replace('said the other', 'said a third')); await page.waitForTimeout(100);
    equal(await box.inputValue(), 'The very much later second one, said the other.', 'Your block');
    await waitForCondition(() => fs.readdirSync(dir).some(f => f.startsWith('Moon (yours')), 'What you wrote is beside it');
    equal(text().includes('said a third'), true, 'The other text');
    // The folder you have open.
    await start('#human-memory/f/Tides'); await page.waitForSelector('.fp-row');
    fs.writeFileSync(path.join(dir, 'Neap.md'), 'Half of it.\n');
    await page.waitForSelector('.fp-row:has-text("Neap")'); await page.waitForSelector('.nc-list [data-id="Tides/Neap.md"]');
    fs.rmSync(path.join(dir, 'Neap.md'));
    await page.waitForFunction(() => !document.getElementById('main').innerText.includes('Neap'));
    // Changes that come while the folder is still being drawn after the ones before them.
    await page.route('**/api/notes/list?*sort=updated*', async r => { await new Promise(s => setTimeout(s, 1200)); await r.continue().catch(() => {}); });
    for (const name of ['Ebb', 'Flood', 'Slack']) { fs.writeFileSync(path.join(dir, name + '.md'), 'Of it.\n'); await page.waitForTimeout(700); }
    await page.waitForSelector('.fp-row:has-text("Slack")'); fs.rmSync(path.join(dir, 'Ebb.md'));
    await page.waitForFunction(() => !document.getElementById('main').innerText.includes('Ebb')); await page.unroute('**/api/notes/list?*sort=updated*');
    equal(await page.locator('.nt-leaf > *').count(), 1, 'One page of the folder');
  });

  await check('a manuscript made here keeps your caret at its words the first time another editor writes in it', async () => {
    await start('#studio'); const id = await page.evaluate(async () => { const { api } = await import('/ui/js/archive.js'); return (await api('POST', '/api/manuscripts', { title: 'Skerry', kind: 'novel' })).manuscript.id; });
    await start('#studio/' + id); await page.waitForSelector('.writing-page .cm-content'); await page.evaluate(() => { const v = window.AX.state.page.view; v.dispatch({ selection: { anchor: v.state.doc.length } }); v.focus(); });
    await page.keyboard.type('One stone.'); await page.keyboard.press('Enter'); await page.keyboard.type('Two stones.');
    const texts = async () => (await (await fetch(`${srv.baseUrl}/api/manuscripts/${id}/draft`, { headers: srv.headers })).json()).texts; await waitForCondition(async () => Object.values(await texts())[0]?.text.includes('Two stones.'), 'Saved');
    const dir = path.join(srv.archiveDir, 'manuscripts', id), file = fs.readdirSync(dir, { recursive: true }).map(f => path.join(dir, f)).find(f => f.endsWith('.md') && fs.readFileSync(f, 'utf8').includes('Two stones.'));
    await page.evaluate(() => { const v = window.AX.state.page.view; v.dispatch({ selection: { anchor: v.state.doc.toString().indexOf('Two') + 3 } }); });
    fs.writeFileSync(file, fs.readFileSync(file, 'utf8').replace('One stone.', 'One stone, wet and black.')); await page.waitForFunction(() => window.AX.state.page.view.state.doc.toString().includes('wet and black'));
    await page.keyboard.type(' more'); await waitForCondition(async () => /wet and black\.\n\nTwo more stones\./.test(Object.values(await texts())[0].text), 'Your words where the caret was');
  });

  await check('what another editor writes right after your save is followed, though the server takes it for yours', async () => {
    await page.route('**/api/events*', r => r.abort()); try {
      const open = async hash => { await page.goto('about:blank'); await page.goto(srv.baseUrl + '/ui/index.html?theme=mordant&light=day&nohint' + hash); };   // nothing is heard, so it is not waited for
      await open('#studio'); const id = await page.evaluate(async () => { const { api } = await import('/ui/js/archive.js'); return (await api('POST', '/api/manuscripts', { title: 'Holm', kind: 'novel' })).manuscript.id; });
      await open('#studio/' + id); await page.waitForSelector('.writing-page .cm-content'); await page.evaluate(() => { const v = window.AX.state.page.view; v.dispatch({ selection: { anchor: v.state.doc.length } }); v.focus(); }); await page.keyboard.type('One stone.');
      const dir = path.join(srv.archiveDir, 'manuscripts', id), file = () => fs.readdirSync(dir, { recursive: true }).map(f => path.join(dir, f)).find(f => f.endsWith('.md') && fs.readFileSync(f, 'utf8').includes('One stone.')); await waitForCondition(file, 'Saved');
      const told = () => page.evaluate(async id => (await import('/ui/js/bus.js')).emit('elsewhere', { own: true, changes: [{ kind: 'manuscript', id }] }), id);
      fs.writeFileSync(file(), 'One stone. Theirs.'); await told(); await page.waitForFunction(() => window.AX.state.page.view.state.doc.toString().includes('One stone. Theirs.'));
      await page.keyboard.type(' Mine.'); await waitForCondition(() => /Mine/.test(fs.readFileSync(file(), 'utf8')), 'Yours'); equal(fs.readFileSync(file(), 'utf8').includes('Theirs.'), true, 'Theirs too');
    } finally { await page.unroute('**/api/events*'); }
  });

  await check('a note you write in takes in what another editor wrote, wherever your block goes, and never writes over it', async () => {
    const dir = path.join(srv.archiveDir, 'memory', 'notes', 'Tides'), box = page.locator('.sheet textarea.md-edit'); fs.mkdirSync(dir, { recursive: true });
    const text = f => fs.readFileSync(path.join(dir, f), 'utf8'), write = (f, t) => fs.writeFileSync(path.join(dir, f), t), has = (f, t, what) => waitForCondition(() => text(f) === t, what);
    const begin = async (f, t, last) => { write(f, t); await start('#human-memory/n/Tides/' + f); await onPage(last); };
    // Written at the end and taken out again, after a change above it.
    await begin('End.md', 'First line.\n\nSecond line.\n', 'Second line.'); await page.click('.sheet-end'); await page.keyboard.type('xyz'); await has('End.md', 'First line.\n\nSecond line.\n\nxyz', 'Yours');
    write('End.md', 'Their line.\n\nSecond line.\n\nxyz'); await onPage('Their line.'); for (let i = 0; i < 3; i++) await page.keyboard.press('Backspace');
    await has('End.md', 'Their line.\n\nSecond line.\n', 'Theirs, without yours'); equal(await box.evaluate(b => b === document.activeElement), true, 'The keyboard');
    // Nothing written there yet.
    write('End.md', 'Their line.\n\nSecond line.\n\nThird.\n'); await onPage('Third.'); await page.keyboard.type('end'); await has('End.md', 'Their line.\n\nSecond line.\n\nThird.\n\nend', 'Yours at the new end');
    // Your block has moved.
    await begin('Move.md', 'Alpha.\n\nBeta.\n\nMine.\n', 'Mine.'); await page.locator('.sheet .md-block', { hasText: 'Mine.' }).click(); await page.keyboard.press('End');
    write('Move.md', 'Mine.\n\nAlpha.\n\nBeta.\n'); await page.waitForFunction(() => document.querySelector('.sheet').firstElementChild.matches('.md-edit')); await page.keyboard.type(' Still.'); await has('Move.md', 'Mine. Still.\n\nAlpha.\n\nBeta.\n', 'Your caret went with it');
    // Two paragraphs under your hands.
    await page.keyboard.press('Enter'); await page.keyboard.press('Enter'); await page.keyboard.type('And two.'); await has('Move.md', 'Mine. Still.\n\nAnd two.\n\nAlpha.\n\nBeta.\n', 'Two');
    write('Move.md', 'Mine. Still.\n\nAnd two.\n\nAlpha.\n\nGamma.\n'); await onPage('Gamma.'); await page.keyboard.type(' Yes.'); await has('Move.md', 'Mine. Still.\n\nAnd two. Yes.\n\nAlpha.\n\nGamma.\n', 'Followed');
    // The same words twice: a change in yours is not taken for the other.
    await begin('Twice.md', 'Same.\n\nMiddle.\n\nSame.\n\nLast.\n', 'Last.'); await page.locator('.sheet .md-block', { hasText: 'Same.' }).nth(1).click();
    write('Twice.md', 'Same.\n\nMiddle.\n\nOther.\n\nLast.\n'); await page.waitForTimeout(1500); equal(await box.evaluate(b => [b === document.activeElement, [...b.parentNode.children].indexOf(b)]), [true, 2], 'Yours stays where it is');
    write('Twice.md', 'Same.\n\nNew.\n\nMiddle.\n\nSame.\n\nLast.\n'); await onPage('New.'); equal(await box.evaluate(b => [b === document.activeElement, [...b.parentNode.children].indexOf(b)]), [true, 3], 'And follows');
    equal(fs.readdirSync(dir).filter(f => /^(End|Move|Twice) \(yours/.test(f)), [], 'No copies');
  });

  await check('an objection you are writing in Discoveries stays, and what became of the others is there after it', async () => {
    const node = n => ({ ref: `${one}:${n}`, quote: 'twelve fathoms' });
    const ids = []; for (const n of [1, 2]) ids.push((await saveDiscovery(srv.archiveDir, { agent: 'claude', kind: 'resonance', title: 'Thought ' + n, thesis: 'What joins them.', explanation: 'Because.', wrongIf: 'If not.', strength: n / 10, nodes: [node(n), node(n + 5)] })).id);
    await start('#discovery/' + ids[0]);
    await page.getByRole('button', { name: 'Contest', exact: true }).click();
    await page.locator('.th-slip textarea').fill('Neither was written near the sea');
    await elsewhere(() => send('POST', `/api/discoveries/${ids[1]}/verdict`, { verdict: 'kept' }));
    equal(await page.locator('.th-slip textarea').inputValue(), 'Neither was written near the sea', 'The objection');
    await page.locator('.th-slip').getByRole('button', { name: 'Cancel' }).click();
    await page.locator('.fd-kinds a', { hasText: 'Kept' }).waitFor();
  });

  await check('what this window writes is not read again', async () => {
    t.read = 0;
    await page.evaluate(async id => { const { api } = await import('/ui/js/archive.js'); await api('POST', '/api/annotations', { textId: id, block: 6, start: 0, end: 9, quote: 'Paragraph', kind: 'mark' }); }, one);
    const { entry } = await send('POST', '/api/memory', { title: 'A later one', body: 'Words.' });
    await known(entry.id);
    equal(t.read, 1, 'Readings: one, for the other window');
  });

  await check('a reading that fails is tried again by itself', async () => {
    await start('#human-memory');
    let failed = 0;
    await page.route('**/api/corpus.js*', r => (failed++ ? r.continue() : r.abort()));
    await send('POST', '/api/memory', { title: 'After a stumble', body: 'Words.' });
    await onPage('After a stumble');
    await page.unroute('**/api/corpus.js*');
    equal(failed > 1, true, 'It failed once, and was tried again');
  });

  await check('what was written while the server was away is there when it is back', async () => {
    await start('#human-memory');
    const heard = await page.evaluate(() => window.__heard);
    await srv.stop(false);
    fs.writeFileSync(path.join(srv.archiveDir, 'memory', 'yours', '2026-03-05-while-away.md'), '---\ntitle: While it was away\ndate: 2026-03-05\n---\n\nNobody was listening.\n');
    const dir = srv.archiveDir;
    srv = t.srv = await startRealServer({ archiveDir: dir, port: srv.port });
    srv.ours = dir;
    await authenticateContext(page.context(), srv); // the new link was opened in another window
    await page.waitForFunction(n => window.__heard > n, heard, { timeout: 20000 });
    await onPage('While it was away');
  });

  await check('Settings follows what is closed to agents elsewhere, and what you look for there stays', async () => {
    await start('#settings/agents');
    const row = name => page.locator('.see-row').filter({ hasText: name }), find = page.locator('.see-find');
    await find.waitFor();
    equal(await row('The Northern Soundings').count(), 0, 'At first');
    const { id: work } = await page.evaluate(() => ({ id: window.ALEXANDRIA.works.find(w => w.title === 'The Northern Soundings').id }));
    await send('POST', '/api/privacy/exclusions', { ref: work });
    await row('The Northern Soundings').waitFor();
    equal(await row('The Northern Soundings').locator('[aria-checked=true]').textContent(), 'Private', 'Closed elsewhere');
    await find.fill('north'); await row('The Northern Soundings').waitFor();
    await elsewhere(() => send('DELETE', '/api/privacy/exclusions?ref=' + work));
    equal(await row('The Northern Soundings').locator('[aria-checked=true]').textContent(), 'Agents may read', 'Opened elsewhere');
    equal([await find.inputValue(), await page.evaluate(() => document.activeElement?.className)], ['north', 'see-find'], 'What you look for');
  });
});
