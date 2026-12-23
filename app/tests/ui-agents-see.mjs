#!/usr/bin/env node
// Settings, Agents: what they may read and what was sent to them, seen and changed where it stands.
import fs from 'node:fs';
import path from 'node:path';
import { getDiscoverySettings, reserveUsageSlot } from '../server/connections/store.mjs';
import { isExcluded, recordOutbound } from '../server/memory/privacy.mjs';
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
  await page.route('**/api/agents', r => r.fulfill({ json: [{ id: 'claude', installed: true, version: '2.1.4' }, { id: 'codex', installed: false }, { id: 'antigravity', installed: false }] }));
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
    await row('The Northern Soundings').locator('[aria-checked=true]').focus(); await page.keyboard.press('ArrowLeft');
    await waitForCondition(() => isExcluded(dir, work.id), 'it can still be sent');
    await waitForCondition(() => page.evaluate(() => document.activeElement.textContent === 'Private'), 'the keyboard is gone from it');
    await page.fill('.see-find', ''); await row('The Northern Soundings').waitFor(); await turn('The Northern Soundings', 'Agents may read');
    await waitForCondition(async () => !await isExcluded(dir, work.id), 'it is still private');
    await page.fill('.see-find', 'nothing like this'); await page.locator('.see-none', { hasText: 'Nothing found' }).waitFor();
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
    await start(); await line.waitFor(); ok(/the paragraph you write and up to 40 short passages .* Not from private ones\./.test(await line.innerText()), 'it does not say what goes out');
    equal(await line.locator('[aria-checked=true]').count(), 0, 'Answered for you'); equal(await line.locator('.see-day').count(), 0, 'A number before a yes');
    await line.getByRole('radio', { name: 'No' }).focus(); await page.keyboard.press('ArrowDown'); await waitForCondition(() => page.evaluate(() => document.activeElement.textContent === 'Yes'), 'the arrow does not move along it');
    await page.waitForTimeout(200); equal((await kept()).allowed, null, 'An arrow answered'); await page.keyboard.press('Enter');
    await line.locator('.see-day', { hasText: '0 today' }).waitFor(); equal((await kept()).allowed, true, 'Kept');
    await waitForCondition(() => page.evaluate(() => document.activeElement.textContent === 'Yes'), 'the keyboard is gone from it');
    await reserveUsageSlot(dir, { agent: 'claude', purpose: 'while-writing' });
    await start(); await line.locator('.see-day', { hasText: '1 today' }).waitFor();
    await line.getByRole('button', { name: '60 a day' }).click(); await page.getByRole('menuitem', { name: '100 a day' }).or(page.getByRole('menuitemradio', { name: '100 a day' })).click();
    await line.getByRole('button', { name: '100 a day' }).waitFor(); equal((await kept()).ceiling, 100, 'The number');
    await line.getByRole('radio', { name: 'No' }).click(); await waitForCondition(async () => (await kept()).allowed === false, 'the no is not kept'); equal((await kept()).ceiling, 100, 'The number, after a no');
    equal((await getDiscoverySettings(dir)).mode, 'off', 'Discoveries');
  });

  await check('Discoveries: what goes out is said, nothing is on before you choose it, and choosing it is a yes to that', async () => {
    const now = () => getDiscoverySettings(dir), line = page.locator('.set-line').filter({ has: page.locator('.see-finding') }), on = () => line.locator('[aria-checked=true]').allInnerTexts();
    await start(); await line.waitFor(); const much = 'read up to \\d+ things you wrote or marked, and up to \\d+ short passages from your books, notes and drafts, each time it looks';
    const says = async (words, when) => waitForCondition(async () => new RegExp(words).test(await line.innerText()), `${when}: it does not say what goes out`), asks = `May Claude Code ${much}\\? Never private ones\\.`, may = `Claude Code may ${much}\\. Never private ones\\.`;
    await says(asks, 'Before a yes');
    equal(await on(), ['Off'], 'At first'); await line.getByRole('radio', { name: 'Off' }).focus(); await page.keyboard.press('ArrowRight'); await page.waitForTimeout(200); equal((await now()).mode, 'off', 'An arrow answered');
    await page.keyboard.press('Enter'); await waitForCondition(async () => { const s = await now(); return s.mode === 'ask' && !s.asks; }, 'the yes is not kept'); await says(may, 'After it');
    const file = path.join(dir, 'discoveries', 'settings.json'); fs.writeFileSync(file, JSON.stringify({ ...JSON.parse(fs.readFileSync(file, 'utf8')), mode: 'daily', yes: { agent: 'claude', passages: 2 } }));
    await start(); await line.waitFor(); equal(await on(), ['Off'], 'A yes to less stands there as a yes'); await says(asks, 'After a yes to less'); ok((await now()).asks, 'It is not asked again');
    await line.getByRole('radio', { name: 'A few a day' }).click(); await waitForCondition(async () => !(await now()).asks, 'the new yes is not kept'); equal((await now()).mode, 'daily', 'Kept');
    await line.getByRole('radio', { name: 'Off' }).click(); await waitForCondition(async () => (await now()).mode === 'off', 'Off is not kept');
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

  await check('the command is copied whole, for an agent that is here', async () => {
    const { claude } = await (await fetch(srv.baseUrl + '/api/mcp/commands', { headers: srv.headers })).json();
    equal(await page.locator('.see-command').count(), 1, 'Commands');
    await page.evaluate(() => document.addEventListener('copy', () => { window.__copied = getSelection().toString(); }));
    await page.getByRole('button', { name: 'Copy' }).click(); await page.getByRole('button', { name: 'Copied' }).waitFor();
    equal(await page.evaluate(() => window.__copied), claude.command, 'Copied');
  });

  await check('no script failed', () => equal(errors, [], 'Errors'));
} finally { await browser.close(); await srv.stop(); }
process.exit(finish() ? 1 : 0);
