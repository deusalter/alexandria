#!/usr/bin/env node
// Settings, Agents: the days that came from Obsidian are closed and opened together, on one line; one of them alone still by its date.
import fs from 'node:fs';
import path from 'node:path';
import { getExclusions, isExcluded, setEntriesExcluded, setExclusion } from '../server/memory/privacy.mjs';
import { authenticateContext, createRunner, launchBrowser, patient, startRealServer, waitForCondition } from './ui-harness.mjs';

const { check, finish } = createRunner(), errors = [];
const equal = (got, want, what) => { if (JSON.stringify(got) !== JSON.stringify(want)) throw new Error(`${what}: ${JSON.stringify(got)}, expected ${JSON.stringify(want)}`); };
const srv = await startRealServer(), dir = srv.archiveDir, browser = await launchBrowser();
const refs = Array.from({ length: 30 }, (_, i) => `h-2024-04-${String(i + 1).padStart(2, '0')}`), own = 'h-2025-01-05';
try {
  fs.mkdirSync(path.join(dir, 'memory', 'yours'), { recursive: true }); fs.mkdirSync(path.join(dir, 'imports'), { recursive: true });
  for (const ref of [...refs, own]) { const day = ref.slice(2); fs.writeFileSync(path.join(dir, 'memory', 'yours', `${day}-${day}.md`), `---\nid: ${ref}\ndate: ${day}\ntitle: ${day}\nkind: journal\n---\n\nRain.\n`); }
  await setEntriesExcluded(dir, refs.map(ref => ({ ref, label: ref.slice(2) }))); await setExclusion(dir, own, true, { label: 'mine' });
  fs.writeFileSync(path.join(dir, 'imports', 'obsidian.json'), JSON.stringify({ version: 1, vaults: {}, reports: [{ id: 'imp-1', at: '2026-03-04T10:00:00Z', privacy: { excludedFolders: [], allowedFolders: [], excludedRefs: refs } }] }));
  const closed = async () => (await getExclusions(dir)).items.map(x => x.ref).filter(r => r.startsWith('h-')).sort();
  const page = await browser.newPage({ viewport: { width: 1280, height: 800 } }); await authenticateContext(page.context(), srv);
  page.setDefaultTimeout(patient(10000)); page.on('pageerror', e => errors.push(e.message));
  await page.route('**/api/agents', r => r.fulfill({ json: [{ id: 'claude', installed: true }, { id: 'codex', installed: false }, { id: 'antigravity', installed: false }] }));
  const start = async () => { await page.goto('about:blank'); await page.goto(srv.baseUrl + '/ui/index.html?theme=mordant&light=day&nohint#settings/agents'); await page.waitForSelector('.see-list .choice'); };
  const shown = () => page.locator('.see-list .see-row').evaluateAll(all => all.map(r => [r.querySelector('.see-name').textContent, r.querySelector('.see-under')?.textContent || '', r.querySelector('[aria-checked=true]')?.textContent || '']));
  const turn = (ref, to) => page.locator(`.see-row[data-ref="${ref}"]`).getByRole('radio', { name: to }).click();
  const until = (want, what) => waitForCondition(async () => JSON.stringify(await shown()) === JSON.stringify(want), what).catch(async () => equal(await shown(), want, what));

  await check('many entries are closed and opened at once: all of them, or none', async () => {
    equal((await closed()).length, 31, 'closed');
    await setEntriesExcluded(dir, [{ ref: refs[0] }, { ref: 'note:A.md' }], false).then(() => { throw new Error('a note went with them'); }, e => equal(e.statusCode, 400, 'refused'));
    equal((await closed()).length, 31, 'none was opened');
  });
  await check('they stand on one line, and what you closed yourself on its own', async () => { await start(); await until([['Days from Obsidian', '30 days', 'Private'], ['5 Jan 2025', 'Day', 'Private']], 'what stands there'); });
  await check('one press opens them, and not what you closed yourself; it says so after a new start too', async () => {
    await turn('days', 'Agents may read'); await waitForCondition(async () => (await closed()).join() === own, 'open');
    equal(Boolean(await isExcluded(dir, refs[4])), false, 'one of them'); await start();
    await until([['Days from Obsidian', '30 days', 'Agents may read'], ['5 Jan 2025', 'Day', 'Private']], 'after a new start');
  });
  await check('one of them alone is found by its date, closed, and stands by itself', async () => {
    await page.fill('.see-find', '7 Apr 2024'); await page.waitForSelector('.see-row[data-ref="h-2024-04-07"]'); await turn('h-2024-04-07', 'Private');
    await waitForCondition(async () => (await closed()).length === 2, 'closed'); await start();
    await until([['Days from Obsidian', '1 of 30 private', ''], ['5 Jan 2025', 'Day', 'Private'], ['7 Apr 2024', 'Day', 'Private']], 'the others are open');
  });
  await check('all are closed again with one press', async () => { await turn('days', 'Private'); await waitForCondition(async () => (await closed()).length === 31, 'closed'); await start(); await until([['Days from Obsidian', '30 days', 'Private'], ['5 Jan 2025', 'Day', 'Private']], 'as before'); });
  await check('where only some are open the line says so, and one press closes or opens the rest', async () => {
    const some = [['Days from Obsidian', '27 of 30 private', ''], ['5 Jan 2025', 'Day', 'Private']], three = refs.slice(0, 3).map(ref => ({ ref }));
    await setEntriesExcluded(dir, three, false); await start(); await until(some, 'some');
    await page.focus('.see-find'); await page.keyboard.press('Tab'); equal(await page.evaluate(() => [document.activeElement.closest('.see-row')?.dataset.ref, document.activeElement.textContent]), ['days', 'Private'], 'by keyboard'); await page.keyboard.press('Enter'); await waitForCondition(async () => (await closed()).length === 31, 'closed');
    await setEntriesExcluded(dir, three, false); await start(); await until(some, 'some again'); await turn('days', 'Agents may read'); await waitForCondition(async () => (await closed()).join() === own, 'open');
  });
  await check('while all your days and notes are private none of them is opened, and each keeps its own mark', async () => {
    await setEntriesExcluded(dir, refs.map(ref => ({ ref }))); await setExclusion(dir, 'all:memory', true); await start(); await turn('days', 'Agents may read');
    await page.locator('#toast', { hasText: 'All your days and notes are private' }).waitFor(); equal((await closed()).length, 31, 'marks');
    await setExclusion(dir, 'all:memory', false); equal(Boolean(await isExcluded(dir, refs[9])), true, 'one of them, after that');
  });
  await check('no errors in the page', async () => equal(errors, [], 'errors'));
} finally {
  await browser.close(); await srv.stop();
}
process.exit(finish() ? 1 : 0);
