#!/usr/bin/env node
// Settings, Agents: what they may read and what was sent to them, seen and changed where it stands.
import fs from 'node:fs';
import path from 'node:path';
import { getDiscoverySettings, reserveUsageSlot } from '../server/connections/store.mjs';
import { isExcluded, markUnsent, recordOutbound, setAllowance, setExclusion } from '../server/memory/privacy.mjs';
import { visits } from '../ui/js/places/agents-visits.js';
import { isNoteAllowedForAgents, setFoldersAgentAccess } from '../server/notes/privacy.mjs';
import { authenticateContext, createSampleEpub, importEpubApi, launchBrowser, createRunner, startRealServer, waitForCondition } from './ui-harness.mjs';

const { check, finish } = createRunner(), errors = [], ok = (cond, msg) => { if (!cond) throw new Error(msg); };
const equal = (got, want, what) => { if (JSON.stringify(got) !== JSON.stringify(want)) throw new Error(`${what}: ${JSON.stringify(got)}, expected ${JSON.stringify(want)}`); };
const srv = await startRealServer(), browser = await launchBrowser(), dir = srv.archiveDir;
try {
  const { work } = await importEpubApi(srv.baseUrl, createSampleEpub({ title: 'The Northern Soundings', author: 'Clara Fenwick' }), 'soundings.epub');
  for (const name of ['Garden/Beds.md', 'Garden/Plans/Pond.md', 'Garden/Letters/Roses.md', 'Workshop/Bench.md']) { const at = path.join(dir, 'memory', 'notes', name); fs.mkdirSync(path.dirname(at), { recursive: true }); fs.writeFileSync(at, 'Words.\n'); }
  // As moving in from Obsidian leaves it.
  await setFoldersAgentAccess(dir, [{ folder: 'Garden', allowAgents: false }, { folder: 'Garden/Letters', allowAgents: false }]);
  fs.mkdirSync(path.join(dir, 'imports'), { recursive: true });
  fs.writeFileSync(path.join(dir, 'imports', 'obsidian.json'), JSON.stringify({ version: 1, vaults: {}, reports: [{ id: 'imp-1', at: '2026-03-04T10:00:00Z', privacy: { excludedFolders: ['Garden', 'Garden/Letters'], allowedFolders: [] } }] }));

  const page = await browser.newPage({ viewport: { width: 1280, height: 800 } }); await authenticateContext(page.context(), srv);
  page.setDefaultTimeout(10000); page.on('pageerror', e => errors.push(e.message));
  await page.route('**/api/agents', r => r.fulfill({ json: [{ id: 'claude', installed: false }, { id: 'codex', installed: false }, { id: 'antigravity', installed: false }] })); // their own windows: ui-agents-own
  const start = async () => { await page.goto('about:blank'); await page.goto(srv.baseUrl + '/ui/index.html?theme=mordant&light=day&nohint#settings/agents'); await page.waitForSelector('.see-list .choice, .see-list .see-none'); };
  const row = name => page.locator('.see-row:not(.see-open)').filter({ has: page.locator('.see-name', { hasText: new RegExp(`^${name}$`) }) });
  const turn = (name, to) => row(name).getByRole('radio', { name: to }).click();
  const reads = (name, want) => waitForCondition(async () => await isNoteAllowedForAgents(dir, name) === want, `${name}: agents may ${want ? 'not ' : ''}read it`);
  const shown = () => page.locator('.see-row:not(.see-open)').evaluateAll(all => all.map(r => [r.querySelector('.see-name').textContent, r.querySelector('.see-under')?.textContent || '', r.querySelector('[aria-checked=true]').textContent]));

  await check('a folder from Obsidian stands there as private, once, and with nothing sent it says so', async () => {
    await start(); await page.waitForSelector('.see-list .choice');
    equal(await shown(), [['Garden', 'Folder from Obsidian', 'Private']], 'What is private');
    await page.locator('.see-none', { hasText: 'Nothing yet' }).waitFor();
  });

  await check('opened to agents it stays in sight, and what was private inside it still is', async () => {
    await turn('Garden', 'Agents may read'); await reads('Garden/Beds.md', true); await row('Letters').waitFor();
    equal(await shown(), [['Garden', 'Folder from Obsidian', 'Agents may read'], ['Letters', 'Folder in Garden, from Obsidian', 'Private']], 'What stands there');
    equal(await isNoteAllowedForAgents(dir, 'Garden/Letters/Roses.md'), false, 'The private folder inside');
  });

  await check('one note may be opened in a private folder, and closing the folder closes it too', async () => {
    await turn('Garden', 'Private'); await reads('Garden/Beds.md', false);
    await page.fill('.see-find', 'pond'); await row('Pond').waitFor(); equal((await shown())[0], ['Pond', 'Note in Garden / Plans', 'Private'], 'Found');
    await turn('Pond', 'Agents may read'); await reads('Garden/Plans/Pond.md', true); equal(await isNoteAllowedForAgents(dir, 'Garden/Beds.md'), false, 'The note beside it');
    await start(); await row('Pond').waitFor(); equal((await shown()).map(x => x[0]), ['Garden', 'Pond'], 'Also after a new start');
    await turn('Garden', 'Agents may read'); await reads('Garden/Beds.md', true); await turn('Garden', 'Private'); await reads('Garden/Plans/Pond.md', false);
  });

  await check('a book is found, kept from agents by keyboard, and given back', async () => {
    await page.fill('.see-find', 'soundings'); await row('The Northern Soundings').waitFor(); equal(await shown(), [['The Northern Soundings', 'Book by Clara Fenwick', 'Agents may read']], 'Found');
    await row('The Northern Soundings').locator('[aria-checked=true]').focus(); await page.keyboard.press('ArrowLeft'); ok(!await isExcluded(dir, work.id) && (await shown())[0][2] === 'Agents may read', 'an arrow changes what agents may read'); await page.keyboard.press('Enter');
    await waitForCondition(() => isExcluded(dir, work.id), 'it can still be sent');
    await waitForCondition(() => page.evaluate(() => document.activeElement.textContent === 'Private'), 'the keyboard is gone from it');
    await page.fill('.see-find', ''); await row('The Northern Soundings').waitFor(); await turn('The Northern Soundings', 'Agents may read');
    await waitForCondition(async () => !await isExcluded(dir, work.id), 'it is still private');
    await page.fill('.see-find', 'nothing like this'); await page.locator('.see-none', { hasText: 'Nothing found' }).waitFor();
  });

  await check('a copy of a private note stands there as private, and is opened by itself', async () => {
    const copy = "Bench (Work PC's conflicted copy 2024-05-01)", at = name => path.join(dir, 'memory', 'notes', 'Workshop', name);
    // Never both at once: a copy with the same words as the note beside it is put away.
    await setExclusion(dir, 'note:Workshop/Bench.md'); fs.unlinkSync(at('Bench.md')); fs.writeFileSync(at(copy + '.md'), 'Words.\n');
    const its = page.locator('.see-row:not(.see-open)').filter({ hasText: 'conflicted copy' }), say = async want => waitForCondition(async () => await its.locator('[aria-checked=true]').textContent() === want, 'it does not say ' + want);
    await start(); await its.waitFor(); await say('Private'); equal(await isNoteAllowedForAgents(dir, `Workshop/${copy}.md`), false, 'Before');
    await its.getByRole('radio', { name: 'Agents may read' }).click(); await reads(`Workshop/${copy}.md`, true); await say('Agents may read');
    await start(); await row('Bench').waitFor(); equal(await its.count(), 0, 'Opened, it is no longer among what is private');
    await setExclusion(dir, 'note:Workshop/Bench.md', false); await setAllowance(dir, `note:Workshop/${copy}.md`, false); await start();
  });

  await check('what cannot be kept goes back to what it is', async () => {
    await page.route('**/api/privacy/exclusions', r => (r.request().method() === 'POST' ? r.fulfill({ status: 500, json: { error: 'The disk is full.' } }) : r.continue()));
    await page.fill('.see-find', 'soundings'); await turn('The Northern Soundings', 'Private');
    await page.locator('#toast', { hasText: 'The disk is full.' }).waitFor();
    await waitForCondition(async () => (await shown())[0]?.[2] === 'Agents may read', 'it says Private');
    await page.unroute('**/api/privacy/exclusions');
  });

  await check('while you write: unanswered at first, a yes with its own number a day, and a no', async () => {
    const kept = async () => (await getDiscoverySettings(dir)).whileWriting, line = page.locator('.set-line').filter({ has: page.locator('.see-writing') });
    await start(); await line.waitFor(); ok(/may Claude Code read your paragraph and up to 40 short passages .*\? Never private ones\./.test(await line.innerText()), 'it does not say what goes out');
    equal(await line.locator('[aria-checked=true]').count(), 0, 'Answered for you'); equal(await line.locator('.see-day').count(), 0, 'A number before a yes');
    await line.getByRole('radio', { name: 'No' }).focus(); await page.keyboard.press('ArrowDown'); await waitForCondition(() => page.evaluate(() => document.activeElement.textContent === 'Yes'), 'the arrow does not move along it');
    await page.waitForTimeout(200); equal((await kept()).allowed, null, 'An arrow answered'); await page.keyboard.press('Enter');
    await line.locator('.see-day', { hasText: '0 today' }).waitFor(); equal((await kept()).allowed, true, 'Kept'); ok((await line.innerText()).includes('Claude Code may read the paragraph you write and up to 40 short passages from your books and notes. Never private ones.'), 'what your yes allows');
    await waitForCondition(() => page.evaluate(() => document.activeElement.textContent === 'Yes'), 'the keyboard is gone from it');
    await reserveUsageSlot(dir, { agent: 'claude', purpose: 'while-writing' });
    await start(); await line.locator('.see-day', { hasText: '1 today' }).waitFor();
    await line.getByRole('button', { name: '60 a day' }).click(); await page.getByRole('menuitem', { name: '100 a day' }).or(page.getByRole('menuitemradio', { name: '100 a day' })).click();
    await line.getByRole('button', { name: '100 a day' }).waitFor(); equal((await kept()).ceiling, 100, 'The number');
    await line.getByRole('radio', { name: 'No' }).click(); await waitForCondition(async () => (await kept()).allowed === false, 'the no is not kept'); await line.getByText(/may Claude Code read .*\? Never/).waitFor(); ok(!/Claude Code may read/.test(await line.innerText()), 'after a no it says that the agent may'); equal((await kept()).ceiling, 100, 'The number, after a no');
    equal((await getDiscoverySettings(dir)).mode, 'off', 'Discoveries');
  });

  await check('Discoveries: what goes out is said, nothing is on before you choose it, and choosing it is a yes to that', async () => {
    const now = () => getDiscoverySettings(dir), line = page.locator('.set-line').filter({ has: page.locator('.see-finding') }), on = () => line.locator('[aria-checked=true]').allInnerTexts();
    await start(); await line.waitFor(); const much = 'read up to \\d+ things you wrote or marked, and up to \\d+ short passages from your books, notes and drafts, each time it looks or makes your morning page';
    const says = async (words, when) => waitForCondition(async () => new RegExp(words).test(await line.innerText()), `${when}: it does not say what goes out`), asks = `May Claude Code ${much}\\? Never private ones\\.`, may = `Claude Code may ${much}\\. Never private ones\\.`;
    await says(asks, 'Before a yes');
    equal(await on(), ['Off'], 'At first'); await line.getByRole('radio', { name: 'Off' }).focus(); await page.keyboard.press('ArrowRight'); await page.waitForTimeout(200); equal((await now()).mode, 'off', 'An arrow answered');
    await page.keyboard.press('Enter'); await waitForCondition(async () => { const s = await now(); return s.mode === 'ask' && !s.asks; }, 'the yes is not kept'); await says(may, 'After it');
    const file = path.join(dir, 'discoveries', 'settings.json'); fs.writeFileSync(file, JSON.stringify({ ...JSON.parse(fs.readFileSync(file, 'utf8')), mode: 'daily', yes: { agent: 'claude', passages: 2 } }));
    await start(); await line.waitFor(); equal(await on(), ['Off'], 'A yes to less stands there as a yes'); await says(asks, 'After a yes to less'); ok((await now()).asks, 'It is not asked again');
    await line.getByRole('radio', { name: 'A few a day' }).click(); await waitForCondition(async () => !(await now()).asks, 'the new yes is not kept'); equal((await now()).mode, 'daily', 'Kept');
    await line.getByRole('radio', { name: 'Off' }).click(); await waitForCondition(async () => (await now()).mode === 'off', 'Off is not kept');
  });

  await check('a no is said at once, and taken back only when it could not be kept', async () => {
    const kept = async () => (await getDiscoverySettings(dir)).whileWriting, line = page.locator('.see-writing'), yes = () => line.getByRole('radio', { name: 'Yes' }), no = () => line.getByRole('radio', { name: 'No' }); await yes().click(); await line.getByText(/Claude Code may read/).waitFor();
    let on; const held = new Promise(r => { on = r; }); await page.route('**/api/discoveries/settings', async r => { if (r.request().method() !== 'PUT') return r.continue(); await held; await r.fulfill({ status: 500, contentType: 'application/json', body: '{"error":"The disk is full."}' }); });
    await no().click(); const said = await line.innerText(), at = await page.evaluate(() => document.activeElement.dataset.id); on(); ok(/may Claude Code read/.test(said) && !/Claude Code may read/.test(said), 'the agent still may: ' + said); equal(at, 'no', 'The focus');
    await line.getByText(/Claude Code may read/).waitFor(); equal((await kept()).allowed, true, 'What is kept'); await page.unroute('**/api/discoveries/settings');
    await no().click(); await waitForCondition(async () => (await kept()).allowed === false, 'the no is not kept'); await line.getByText(/may Claude Code read .*\? Never/).waitFor();
  });

  await check('a no pressed right after a yes is what is kept, also when the yes is slow', async () => {
    const line = page.locator('.see-writing'), sent = []; let on; const held = new Promise(r => { on = r; });
    await page.route('**/api/discoveries/settings', async r => { if (r.request().method() !== 'PUT') return r.continue(); const { allowed } = r.request().postDataJSON().whileWriting; sent.push(allowed); if (allowed) await held; await r.continue(); });
    await line.getByRole('radio', { name: 'Yes' }).click(); await line.getByRole('radio', { name: 'No' }).click(); await waitForCondition(() => sent.includes(false), 'the no waits for the yes');
    await page.evaluate(() => { window.__said = []; new MutationObserver(() => __said.push(document.querySelector('.see-writing').innerText)).observe(document.querySelector('.see-writing').parentNode, { childList: true }); });
    on(); await waitForCondition(() => sent.length === 3, 'the no is not sent after the yes'); await page.waitForFunction(() => window.__said.length); await page.unroute('**/api/discoveries/settings');
    equal((await getDiscoverySettings(dir)).whileWriting.allowed, false, 'What is kept'); ok(!(await page.evaluate(() => __said)).some(x => /Claude Code may read/.test(x)), 'it says for a moment that the agent may'); equal(await line.locator('[aria-checked=true]').innerText(), 'No', 'The answer');
  });

  await check('what was sent is there, newest first, with every word of it, and what was kept from it', async () => {
    const whole = 'The lead found <b>twelve fathoms</b>.\n\n  Over shingle. ' + 'And on. '.repeat(200) + 'The end.';
    await recordOutbound(dir, { agent: 'codex', items: [{ ref: 't-x:1', workId: work.id, title: 'The Northern Soundings', text: whole }], excluded: [{ ref: 'note:Garden/Beds.md' }] });
    await recordOutbound(dir, { agent: 'claude', items: [], promptChars: 12 });
    await start(); const sent = page.locator('.see-open'); await sent.first().waitFor();
    equal(await sent.evaluateAll(all => all.map(x => [x.children[0].textContent, x.children[1].textContent])), [['Claude Code', 'Only your question'], ['Codex', 'The Northern Soundings']], 'Sent');
    ok(!await page.locator('.see-passage').count(), 'the words are there before you ask');
    await sent.nth(1).focus(); await page.keyboard.press('Enter'); equal(await page.locator('.see-passage p').evaluate(p => p.textContent), whole, 'The words');
    ok(/Kept from it: Beds$/.test(await page.locator('.see-sent:visible').innerText()), 'it does not say what was kept from it');
    await page.keyboard.press('Enter'); ok(!await page.locator('.see-passage').isVisible(), 'it does not close');
  });

  await check('a note with # in its name is opened from what was sent', async () => {
    await recordOutbound(dir, { agent: 'codex', items: [{ ref: 'note:Music/C# Minor.md', title: 'C# Minor', text: 'A key for rain.' }] });
    await start(); await page.locator('.see-open').first().click(); equal(await page.locator('a.see-of').first().getAttribute('href'), '#human-memory/n/Music/C%23%20Minor.md', 'Where it leads');
  });

  await check('what was refused and what never left are said as that', async () => {
    const never = await recordOutbound(dir, { agent: 'codex', items: [{ ref: 't-x:1', workId: work.id, title: 'The Northern Soundings', text: 'Twelve fathoms.' }] });
    await markUnsent(dir, never.id, 'Codex is not installed on this computer.');
    await recordOutbound(dir, { agent: 'claude', source: 'external-mcp', tool: 'search_archive', query: 'lamps', excluded: [{ ref: 'search_archive', matchedExclusion: 'off', reason: 'Access is off.' }] });
    await start(); const sent = page.locator('.see-open'); await sent.first().waitFor();
    equal(await sent.evaluateAll(all => all.slice(0, 2).map(x => x.children[1].textContent)), ['Refused · “lamps”', 'Not sent · The Northern Soundings'], 'Sent');
    await sent.nth(0).click(); equal(await page.locator('.see-sent:visible > *').allTextContents(), ['Looked for “lamps”', 'Access is off.'], 'Refused'); await sent.nth(0).click();
    await sent.nth(1).click(); ok(/^Codex is not installed on this computer\./.test(await page.locator('.see-sent:visible').innerText()), 'it does not say why it did not leave');
    const air = await page.locator('.see-sent:visible').evaluate(x => x.children[1].getBoundingClientRect().top - x.children[0].getBoundingClientRect().bottom);
    ok(air >= 8, 'the reason touches the passage under it: ' + air);
  });

  await check('a long list says how many there are, comes with a press, and leaves the keyboard on the first that came', async () => {
    const at = path.join(dir, 'memory', 'notes', 'Soundings'), name = i => `Sounding ${String(i).padStart(3, '0')} taken off the northern shoal between the two lights at slack water by lead and line`;
    fs.mkdirSync(at); for (let i = 1; i <= 230; i++) fs.writeFileSync(path.join(at, name(i) + '.md'), 'Words.\n');
    const rows = page.locator('.see-row:not(.see-open)'), on = () => page.evaluate(() => document.activeElement.closest('.see-row')?.querySelector('.see-name').textContent);
    await start(); await page.fill('.see-find', 'taken shoal'); await waitForCondition(async () => await rows.count() === 12, 'not twelve at first');
    await page.getByRole('button', { name: '200 more of 230' }).focus(); await page.keyboard.press('Enter'); await waitForCondition(async () => await rows.count() === 212, 'not 200 more'); equal(await on(), name(13), 'After the first press');
    await page.getByRole('button', { name: 'All 230' }).focus(); await page.keyboard.press('Enter'); await waitForCondition(async () => await rows.count() === 230, 'not all'); equal(await on(), name(213), 'After the second');
    const rules = async () => (await fetch(srv.baseUrl + '/api/privacy/exclusions', { headers: srv.headers })).text(), before = await rules(), top = () => page.evaluate(() => [...document.querySelectorAll('*')].reduce((n, e) => n + e.scrollTop, 0)), was = await top();
    for (const k of ['ArrowDown', 'ArrowDown', 'ArrowRight', 'ArrowLeft', 'Enter', ' ']) await page.keyboard.press(k); await waitForCondition(async () => await top() !== was, 'an arrow does not scroll'); equal(await rules(), before, 'What agents may read, after keys on a row that came');
    ok(await page.locator('.see-row', { hasText: name(213) }).getByRole('radio', { name: 'Agents may read' }).getAttribute('aria-checked') === 'true', 'a key changed a row'); await page.keyboard.press('Tab'); equal(await on(), name(213), 'Tab goes on to its choice');
    ok(await page.locator('.see-what .see-name').first().evaluate(e => e.textContent.length > 80 && e.scrollWidth <= e.clientWidth + 1), 'a title is cut');
    await page.fill('.see-find', 'taken'); await waitForCondition(async () => await rows.count() === 12, 'other words do not begin again');
  });

  await check('Earlier leaves the keyboard on the first call that came', async () => {
    for (let i = 0; i < 60; i++) await recordOutbound(dir, { agent: 'claude', items: [], promptChars: 12 });
    await start(); await waitForCondition(async () => await page.locator('.see-open').count() === 50, 'not fifty at first');
    await page.getByRole('button', { name: 'Earlier' }).focus(); await page.keyboard.press('Enter'); await waitForCondition(async () => await page.locator('.see-open').count() > 60, 'no more came');
    equal(await page.evaluate(() => [...document.querySelectorAll('.see-open')].indexOf(document.activeElement)), 50, 'The keyboard');
    await page.setViewportSize({ width: 640, height: 800 }); const wide = await page.locator('.see-open').first().evaluate(e => e.querySelector('.see-name').clientWidth / e.clientWidth); await page.setViewportSize({ width: 1280, height: 800 }); ok(wide > .9, 'in a very narrow window a title has no line of its own: ' + wide);
  });

  await check('an agent that keeps a copy of what it is asked says so, and a warning it gave stands beside it', async () => {
    const stands = async agents => { await page.unroute('**/api/agents'); await page.route('**/api/agents', r => r.fulfill({ json: agents })); await start(); await page.waitForFunction(() => [...document.querySelectorAll('.set-agent .set-soft')].every(x => x.textContent)); return page.locator('.set-agent .set-soft').allTextContents(); };
    const here = { installed: true, version: '1.6.3', warning: null, keepsCopy: false };
    equal(await stands([{ id: 'claude', ...here }, { id: 'codex', ...here, warning: 'Warning: a setting is old.' }, { id: 'antigravity', ...here, keepsCopy: true }]), ['1.6.3', '1.6.3. Warning: a setting is old.', '1.6.3. It keeps its own copy of what it is asked.'], 'The rows');
  });

  await check('one visit from an agent\'s own window is one row: what it asked, in which folder, and step by step what it got', async () => {
    const from = (tool, more = {}, project = 'Thesis', agent = 'claude') => recordOutbound(dir, { agent, purpose: 'mcp:' + tool, place: 'mcp', source: 'external-mcp', tool, project, ...more });
    const page1 = (n, text) => ({ ref: 't-x:' + n, workId: work.id, title: 'Soundings · ¶' + n, text });
    await from('search_archive', { query: 'how deep is the bay', items: [page1(1, 'Twelve fathoms.')], excluded: [{ ref: 'note:Garden/Beds.md' }] });
    await from('read_passage', { items: [page1(1, 'Twelve fathoms, over shingle.')] }); await from('read_passage', { items: [page1(2, 'Nine, over sand.')] });
    await from('read_passage', { excluded: [{ ref: 'note:Garden/Beds.md', matchedExclusion: 'note-folder:Garden', reason: 'Marked never to be sent (Garden).' }] });
    await from('list_notes', { items: [] }, 'Letters', 'codex'); // another agent, in another folder, meanwhile
    await from('search_archive', { query: 'shingle', items: [] }); await from('add_own_memory', { items: [{ ref: 'cl-u-9', kind: 'agent-memory', title: 'claude memory (understanding)', text: 'You sail in winter.' }] });
    await start(); const sent = page.locator('.see-open'); await sent.first().waitFor();
    equal(await sent.evaluateAll(all => all.slice(0, 2).map(x => [...x.children].slice(0, 3).map(y => y.textContent))), [['Claude Code', '“how deep is the bay” · “shingle”', 'Thesis'], ['Codex', 'Nothing sent', 'Letters']], 'Sent');
    await sent.nth(0).click();
    equal(await page.locator('.see-sent:visible').evaluate(b => [...b.children].map(x => x.innerText.replace(/\s*\n\s*/g, ' | '))), ['Looked for “how deep is the bay”', 'Soundings · ¶1 | Twelve fathoms.', 'Kept from it: Beds', 'Read', 'Soundings · ¶1 | Twelve fathoms, over shingle.', 'Soundings · ¶2 | Nine, over sand.', 'Kept from it: Beds', 'Looked for “shingle”', 'Nothing found'], 'Step by step');
    await sent.nth(0).click();
    const at = (min, agent = 'claude', source = 'external-mcp') => ({ at: new Date(Date.UTC(2026, 2, 1, 9, min)).toISOString(), agent, source, project: 'Thesis' });
    equal(visits([at(90), at(50), at(40, 'claude', 'in-app-mcp'), at(35, 'codex'), at(25)]).map(v => v.calls?.length ?? 'one'), [1, 2, 'one', 1], 'Half an hour later it is another visit');
  });

  await check('what an agent notes for itself is named nowhere, and what it quotes of yours is still shown', async () => {
    const texts = path.join(dir, 'books', work.id, 'text'), chapter = JSON.parse(fs.readFileSync(path.join(texts, fs.readdirSync(texts).sort()[0]), 'utf8'));
    const its = { ref: 'cl-u-07', kind: 'agent-memory', title: 'claude memory (understanding)', text: 'The book turns on the bay.\nQuote (' + chapter.id + ':1): Twelve fathoms, over mud.\nThe bar moves.\nQuote (' + chapter.id + '): The bay is deep.\nQuote (' + chapter.id + '#fn1): Sounded twice.\nReader reply: Not the bay, the bar.' };
    await setExclusion(dir, 'all:agent-memory'); await setExclusion(dir, 'cl-u-07');
    await recordOutbound(dir, { agent: 'claude', items: [{ ref: 'h-1', kind: 'memory', title: 'The pier', text: 'Slate water.' }, { ...its, kind: 'agent-memory:understanding', title: 'The book turns on the bay.', text: 'The book turns on the bay.' }], excluded: [{ ref: 'cl-u-08', matchedExclusion: 'note-folder:Garden', title: 'The beds are a map.' }], promptChars: 12 });
    await recordOutbound(dir, { agent: 'codex', purpose: 'conversation', items: [{ ...its, kind: 'agent-memory:understanding' }], promptChars: 12 });
    const from = (tool, items) => recordOutbound(dir, { agent: 'antigravity', purpose: 'mcp:' + tool, place: 'mcp', source: 'external-mcp', tool, project: 'Charts', items });
    await from('list_own_memory', [its]); await recordOutbound(dir, { agent: 'claude', purpose: 'mcp:add_own_memory', place: 'mcp', source: 'in-app-mcp', tool: 'add_own_memory', items: [its] });
    await start(); const sent = page.locator('.see-open'), first = i => page.locator('.see-entry').nth(i).locator('.see-sent').evaluate(b => [...b.children].map(x => x.innerText.replace(/\s*\n\s*/g, ' | '))); await sent.first().waitFor();
    equal(await sent.evaluateAll(all => all.slice(0, 3).map(x => [...x.children].slice(0, 2).map(y => y.textContent))), [['Antigravity', 'Its own notes'], ['Codex', 'Its own notes'], ['Claude Code', 'The pier']], 'Sent');
    for (const i of [0, 1, 2]) await sent.nth(i).click();
    const quoted = [`The Northern Soundings · ${chapter.title} · ¶1 | Twelve fathoms, over mud.`, `The Northern Soundings · ${chapter.title} | The bay is deep.`, `The Northern Soundings · ${chapter.title} | Sounded twice.`, 'What you answered | Not the bay, the bar.'];
    await page.locator('.see-of', { hasText: '¶1' }).nth(1).waitFor();
    equal([await first(0), await first(1), await first(2)], [['Its own notes', ...quoted], quoted, ['The pier | Slate water.', 'Its own notes']], 'What went');
    equal(await page.locator('.see-entry').nth(1).locator('a.see-of').evaluateAll(all => all.map(x => x.getAttribute('href'))), [`#reader/${chapter.id}?at=${chapter.id}:1`, `#reader/${chapter.id}`, `#reader/${chapter.id}?at=${chapter.id}:fn1`], 'Where they lead');
    ok(!/remember|memory|cl-u-0/i.test(await page.locator('#main').innerText()), 'the page names what an agent keeps: ' + /.*(remember|memory|cl-u-0).*/i.exec(await page.locator('#main').innerText()));
  });

  await check('no script failed', () => equal(errors, [], 'Errors'));
} finally { await browser.close(); await srv.stop(); }
process.exit(finish() ? 1 : 0);
