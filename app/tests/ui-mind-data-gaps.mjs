#!/usr/bin/env node
// Focused UI test for Mind & Data audit mends:
// 1. Two versions (Put together): hand-written edits stay across unpicking, switching choices, and reload until kept or Start over.
// 2. Earlier days of a Studio chapter: "Forget these days" is offered even when automatic Studio versions exist, and leaves versions & words untouched.
// 3. Two agents (#two/<id>): replying about something made private after the first answer offers "Agents may read it" and retries.
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { ensureArchiveLayout } from '../server/archive.mjs';
import { startServer } from '../server/index.mjs';
import { resetConversationRunner, setConversationRunner } from '../server/agents/cli.mjs';
import { setTwoFreeMemory } from '../server/agents/two.mjs';
import { authenticateContext, createRunner, launchBrowser, waitForCondition } from './ui-harness.mjs';

const runner = createRunner();
const errors = [];
const must = (ok, msg) => { if (!ok) throw new Error(msg); };

const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'alex-mind-data-gaps-'));
await ensureArchiveLayout(dir);
setTwoFreeMemory(() => 64 * 1024 ** 3);
setConversationRunner(async ({ agent, prompt }) => {
  if (prompt.includes('"say":"agree"')) {
    return JSON.stringify({ claims: [{ id: 'c1', say: 'agree', why: `${agent} agrees.`, evidence: [] }] });
  }
  return JSON.stringify({ claims: [{ text: `${agent} read the note.`, evidence: [] }] });
});

const raw = await startServer({ archiveDir: dir, port: 0 });
const srv = { baseUrl: `http://${raw.host}:${raw.port}`, token: raw.token, headers: { 'x-alexandria-token': raw.token } };
const browser = await launchBrowser();

try {
  const ctx = await browser.newContext({ viewport: { width: 1280, height: 800 }, reducedMotion: 'reduce' });
  await authenticateContext(ctx, srv);
  const page = await ctx.newPage();
  page.setDefaultTimeout(process.env.CI ? 20000 : 10000);
  page.on('pageerror', e => errors.push(e.message));
  await page.route('**/api/agents', r => r.fulfill({ json: ['claude', 'codex'].map(id => ({ id, installed: true, version: '1' })) }));

  const notesDir = path.join(dir, 'memory', 'notes');
  fs.mkdirSync(notesDir, { recursive: true });
  const putNote = (rel, text) => {
    const abs = path.join(notesDir, rel);
    fs.mkdirSync(path.dirname(abs), { recursive: true });
    fs.writeFileSync(abs, text);
  };

  await runner.check('Put together keeps hand-written edits across unpicking, switching choices, and reload until kept or Start over', async () => {
    const COPY = 'sync-conflict-20261230-210000-LAPTOP';
    const mine = '# Draft\n\nCommon line.\n\nMine at dusk.\n';
    const theirs = '# Draft\n\nCommon line.\n\nTheirs at dawn.\n';
    putNote('MergeNote.md', mine);
    putNote(`MergeNote.${COPY}.md`, theirs);
    must((await fetch(`${srv.baseUrl}/api/notes/tree?sync=1`, { headers: srv.headers })).ok, 'tree sync');
    const { conflicts } = await (await fetch(`${srv.baseUrl}/api/sync/conflicts`, { headers: srv.headers })).json();
    const conf = conflicts.find(c => c.relPath.endsWith('MergeNote.md'));
    must(conf, 'conflict not found');

    await page.goto(`${srv.baseUrl}/ui/index.html?fresh&nohint&theme=mordant&light=day#versions/${encodeURIComponent(conf.id)}`);
    await page.waitForSelector('.tw-fork .tw-side');

    // Pick side 0, edit by hand, go Back to both, unpick side 0, return to Put together -> edits survive
    await page.locator('.tw-fork .tw-side').first().click();
    await page.getByRole('button', { name: 'Put together', exact: true }).click();
    await page.waitForSelector('.tw-hand');
    await page.fill('.tw-hand', 'My first hand merge.');
    await page.getByRole('button', { name: 'Back to both', exact: true }).click();
    await page.waitForSelector('.tw-fork .tw-side');
    await page.locator('.tw-fork .tw-side').first().click(); // unpick
    await page.getByRole('button', { name: 'Put together', exact: true }).click();
    await page.waitForSelector('.tw-hand');
    must((await page.inputValue('.tw-hand')) === 'My first hand merge.', 'unpicking dropped hand merge: ' + await page.inputValue('.tw-hand'));

    // Edit again, reload page, come back -> edits survive reload
    await page.fill('.tw-hand', 'Survived reload too.');
    await page.reload();
    await page.waitForSelector('.tw-go');
    await page.getByRole('button', { name: 'Put together', exact: true }).click();
    await page.waitForSelector('.tw-hand');
    must((await page.inputValue('.tw-hand')) === 'Survived reload too.', 'reload dropped hand merge: ' + await page.inputValue('.tw-hand'));

    // Take a passage: Put together shows the fresh chosen text, hides Start over while untouched, and offers Use earlier words in one press
    await page.getByRole('button', { name: 'Back to both', exact: true }).click();
    await page.waitForSelector('.tw-fork .tw-side');
    await page.locator('.tw-fork .tw-side').nth(1).click();
    await page.getByRole('button', { name: 'Put together', exact: true }).click();
    await page.waitForSelector('.tw-hand');
    must((await page.inputValue('.tw-hand')).includes('Theirs at dawn.'), 'taking passage did not show fresh text: ' + await page.inputValue('.tw-hand'));
    must((await page.getByRole('button', { name: 'Start over', exact: true }).count()) === 0, 'Start over must not show while box is untouched');
    // Type one letter in the taken-passage draft, then Start over: only this draft is dropped; earlier draft stays offered and survives unpicking
    const useEarlier = page.getByRole('button', { name: 'Use earlier words', exact: true });
    await useEarlier.waitFor({ state: 'visible' });
    await page.keyboard.press('End');
    await page.keyboard.type('x');
    const startOver = page.getByRole('button', { name: 'Start over', exact: true });
    await startOver.waitFor({ state: 'visible' });
    await useEarlier.waitFor({ state: 'visible' });
    await startOver.click();
    must((await page.inputValue('.tw-hand')).includes('Theirs at dawn.') && !(await page.inputValue('.tw-hand')).endsWith('x'), 'Start over did not reset the taken-passage draft');
    await startOver.waitFor({ state: 'detached' });
    await useEarlier.waitFor({ state: 'visible' });

    // Going back and unpicking still finds the earlier long draft intact
    await page.getByRole('button', { name: 'Back to both', exact: true }).click();
    await page.waitForSelector('.tw-fork .tw-side');
    await page.locator('.tw-fork .tw-side').nth(1).click(); // unpick
    await page.getByRole('button', { name: 'Put together', exact: true }).click();
    await page.waitForSelector('.tw-hand');
    must((await page.inputValue('.tw-hand')) === 'Survived reload too.', 'Start over on taken passage erased earlier draft: ' + await page.inputValue('.tw-hand'));

    // Now pick again, click Use earlier words, and Start over drops only the taken-passage copy while leaving the unpicked draft offered
    await page.getByRole('button', { name: 'Back to both', exact: true }).click();
    await page.waitForSelector('.tw-fork .tw-side');
    await page.locator('.tw-fork .tw-side').nth(1).click();
    await page.getByRole('button', { name: 'Put together', exact: true }).click();
    await page.waitForSelector('.tw-hand');
    await useEarlier.waitFor({ state: 'visible' });
    await useEarlier.click();
    must((await page.inputValue('.tw-hand')) === 'Survived reload too.', 'Use earlier words did not bring back earlier draft: ' + await page.inputValue('.tw-hand'));
    await useEarlier.waitFor({ state: 'detached' });
    await startOver.waitFor({ state: 'visible' });
    await startOver.click();
    must((await page.inputValue('.tw-hand')).includes('Theirs at dawn.'), 'Start over did not reset to fresh merge');
    await startOver.waitFor({ state: 'detached' });
    await useEarlier.waitFor({ state: 'visible' });

    // Edit once more and Keep this writes merged text to disk
    await page.fill('.tw-hand', 'Final kept merge.\n');
    await page.getByRole('button', { name: 'Keep this', exact: true }).click();
    await waitForCondition(() => fs.readFileSync(path.join(notesDir, 'MergeNote.md'), 'utf8') === 'Final kept merge.\n', 'Keep this did not write merged text');
  });

  await runner.check('Put together kept words survive reload after conflict is settled elsewhere (Copy + Save as note) and are offered, never put in, on a later conflict', async () => {
    const COPY1 = 'sync-conflict-20261230-210100-LAPTOP';
    putNote('PairNote.md', '# Pair\n\nCommon.\n\nFirst mine.\n');
    putNote(`PairNote.${COPY1}.md`, '# Pair\n\nCommon.\n\nFirst theirs.\n');
    must((await fetch(`${srv.baseUrl}/api/notes/tree?sync=1`, { headers: srv.headers })).ok, 'tree sync');
    const { conflicts } = await (await fetch(`${srv.baseUrl}/api/sync/conflicts`, { headers: srv.headers })).json();
    const conf = conflicts.find(c => c.relPath.endsWith('PairNote.md'));
    must(conf, 'PairNote conflict not found');

    await page.goto(`${srv.baseUrl}/ui/index.html?fresh&nohint&theme=mordant&light=day#versions/${encodeURIComponent(conf.id)}`);
    await page.waitForSelector('.tw-go');
    await page.getByRole('button', { name: 'Put together', exact: true }).click();
    await page.waitForSelector('.tw-hand');
    await page.fill('.tw-hand', 'Kept words from first pair.');

    // Settle elsewhere (remove conflict copy), then reload -> must NOT be blank, must show kept words with Copy and Save as note
    fs.unlinkSync(path.join(notesDir, `PairNote.${COPY1}.md`));
    await page.reload();
    await page.waitForSelector('.tw-hand');
    must((await page.inputValue('.tw-hand')) === 'Kept words from first pair.', 'settled-elsewhere reload lost words: ' + await page.inputValue('.tw-hand'));
    must((await page.getByRole('button', { name: 'Keep this', exact: true }).count()) === 0, 'Keep this must not show when settled elsewhere');
    const copyBtn = page.getByRole('button', { name: 'Copy', exact: true });
    await copyBtn.waitFor({ state: 'visible' });
    await copyBtn.click();
    await page.locator('#toast', { hasText: 'Copied.' }).waitFor({ state: 'visible' });

    // A later conflict on the same file with the same id (both versions changed): old words are offered, never put in automatically
    putNote('PairNote.md', '# Pair\n\nCommon.\n\nSecond mine.\n');
    putNote(`PairNote.${COPY1}.md`, '# Pair\n\nCommon.\n\nSecond theirs.\n');
    await page.reload();
    await page.waitForSelector('.tw-go');
    await page.getByRole('button', { name: 'Put together', exact: true }).click();
    await page.waitForSelector('.tw-hand');
    const box2 = await page.inputValue('.tw-hand');
    must(box2.includes('Second mine.') && box2.includes('Second theirs.'), 'later conflict put old words in: ' + box2);
    must(!box2.includes('Kept words from first pair.'), 'later conflict must never auto-fill old pair words');
    must((await page.getByRole('button', { name: 'Start over', exact: true }).count()) === 0, 'Start over must not appear on untouched later conflict');
    const offerBtn = page.getByRole('button', { name: 'Use earlier words', exact: true });
    await offerBtn.waitFor({ state: 'visible' });

    // Remove the second conflict copy and reload to test "Save as note" on the settled-elsewhere screen
    fs.unlinkSync(path.join(notesDir, `PairNote.${COPY1}.md`));
    await page.reload();
    await page.waitForSelector('.tw-hand');
    await page.getByRole('button', { name: 'Save as note', exact: true }).click();
    await page.waitForFunction(() => location.hash.startsWith('#human-memory/n/') && location.hash.includes('kept'));
    const keptFile = fs.readdirSync(notesDir).find(f => /PairNote.*kept.*\.md$/i.test(f));
    must(keptFile, 'Save as note did not create a kept note file: ' + JSON.stringify(fs.readdirSync(notesDir)));
    must(fs.readFileSync(path.join(notesDir, keptFile), 'utf8').includes('Kept words from first pair.'), 'kept note missing words');
  });

  await runner.check('OneDrive repeating copy name with unchanged note offers earlier words and never puts them in the box', async () => {
    const noteText = '# OneDriveNote\n\nCommon.\n\nMine stays unchanged.\n';
    putNote('OneDriveNote.md', noteText);
    putNote('OneDriveNote-DESKTOP-AB12CDE.md', '# OneDriveNote\n\nCommon.\n\nFirst desktop copy.\n');
    must((await fetch(`${srv.baseUrl}/api/notes/tree?sync=1`, { headers: srv.headers })).ok, 'tree sync');
    const { conflicts } = await (await fetch(`${srv.baseUrl}/api/sync/conflicts`, { headers: srv.headers })).json();
    const conf = conflicts.find(c => c.relPath.endsWith('OneDriveNote.md'));
    must(conf, 'OneDriveNote conflict not found');

    await page.goto(`${srv.baseUrl}/ui/index.html?fresh&nohint&theme=mordant&light=day#versions/${encodeURIComponent(conf.id)}`);
    await page.waitForSelector('.tw-go');
    await page.getByRole('button', { name: 'Put together', exact: true }).click();
    await page.waitForSelector('.tw-hand');
    await page.fill('.tw-hand', 'Old words from the first OneDrive conflict.');

    // Settled elsewhere keeping the note as it was; reload shows words with Copy and Save as note; leave page
    fs.unlinkSync(path.join(notesDir, 'OneDriveNote-DESKTOP-AB12CDE.md'));
    await page.reload();
    await page.waitForSelector('.tw-hand');
    must((await page.inputValue('.tw-hand')) === 'Old words from the first OneDrive conflict.', 'settled reload lost words');
    await page.getByRole('button', { name: 'Copy', exact: true }).waitFor({ state: 'visible' });
    await page.getByRole('button', { name: 'Save as note', exact: true }).waitFor({ state: 'visible' });
    await page.evaluate(() => { location.hash = '#human-memory'; });
    await page.waitForSelector('.tw-hand', { state: 'detached' });

    // Later the same OneDrive copy name reappears with new text while the note itself is still unchanged
    putNote('OneDriveNote-DESKTOP-AB12CDE.md', '# OneDriveNote\n\nCommon.\n\nSecond desktop copy.\n');
    await page.evaluate(id => { location.hash = '#versions/' + encodeURIComponent(id); }, conf.id);
    await page.waitForSelector('.tw-go');
    await page.getByRole('button', { name: 'Put together', exact: true }).click();
    await page.waitForSelector('.tw-hand');
    const box = await page.inputValue('.tw-hand');
    must(box.includes('Mine stays unchanged.') && box.includes('Second desktop copy.'), 'later OneDrive conflict did not show new pair: ' + box);
    must(!box.includes('Old words from the first OneDrive conflict.'), 'old words stood in later OneDrive conflict box');
    must((await page.getByRole('button', { name: 'Start over', exact: true }).count()) === 0, 'Start over must not show on untouched new pair');
    await page.getByRole('button', { name: 'Use earlier words', exact: true }).waitFor({ state: 'visible' });

    // Keep this writes the new pair, not the old words
    await page.getByRole('button', { name: 'Keep this', exact: true }).click();
    await waitForCondition(() => fs.readFileSync(path.join(notesDir, 'OneDriveNote.md'), 'utf8').includes('Second desktop copy.'), 'Keep this wrote old words instead of new pair');
  });

  await runner.check('Forget these days is offered on Studio chapters with automatic versions, forgets only days, and leaves versions and words untouched', async () => {
    const msRes = await (await fetch(`${srv.baseUrl}/api/manuscripts`, {
      method: 'POST',
      headers: { ...srv.headers, 'content-type': 'application/json' },
      body: JSON.stringify({ title: 'Tide Book' }),
    })).json();
    const msId = msRes.manuscript.id;
    await fetch(`${srv.baseUrl}/api/manuscripts/${msId}/chapters/1`, {
      method: 'PUT',
      headers: { ...srv.headers, 'content-type': 'application/json' },
      body: JSON.stringify({ text: 'First day chapter words.' }),
    });
    const verRes = await fetch(`${srv.baseUrl}/api/manuscripts/${msId}/versions`, {
      method: 'POST',
      headers: { ...srv.headers, 'content-type': 'application/json' },
      body: JSON.stringify({ chapter: 1, name: 'Studio checkpoint' }),
    });
    must(verRes.ok, 'creating Studio version failed');
    const snapRes = await fetch(`${srv.baseUrl}/api/history/snapshot`, {
      method: 'POST',
      headers: { ...srv.headers, 'content-type': 'application/json' },
      body: JSON.stringify({ name: 'Earlier day' }),
    });
    must(snapRes.ok, 'creating day snapshot failed');
    await fetch(`${srv.baseUrl}/api/manuscripts/${msId}/chapters/1`, {
      method: 'PUT',
      headers: { ...srv.headers, 'content-type': 'application/json' },
      body: JSON.stringify({ text: 'Current chapter words.' }),
    });

    const msDir = path.join(dir, 'manuscripts', msId);
    const chFile = fs.readdirSync(msDir).find(f => f.endsWith('.md'));
    const chPath = `manuscripts/${msId}/${chFile}`;
    const versionsDir = path.join(msDir, 'versions');
    const versionsBefore = fs.existsSync(versionsDir) ? fs.readdirSync(versionsDir).sort() : [];
    must(versionsBefore.length > 0, 'expected Studio version files on disk');

    await page.goto(`${srv.baseUrl}/ui/index.html?fresh&nohint&theme=mordant&light=day#days/${encodeURIComponent(chPath)}`);
    const forgetBtn = page.locator('.dy-side button', { hasText: 'Forget these days' });
    await forgetBtn.waitFor({ state: 'visible' });
    await forgetBtn.click();
    await page.locator('.dy-ask button', { hasText: 'Forget them' }).click();
    await page.locator('#toast', { hasText: 'Forgotten.' }).waitFor({ state: 'visible' });

    // Only Studio versions remain -> Forget these days disappears; Studio version files & chapter text are untouched
    await forgetBtn.waitFor({ state: 'detached' });
    const versionsAfter = fs.readdirSync(versionsDir).sort();
    must(JSON.stringify(versionsAfter) === JSON.stringify(versionsBefore), 'Studio versions changed: ' + JSON.stringify(versionsAfter));
    must(fs.readFileSync(path.join(msDir, chFile), 'utf8').includes('Current chapter words.'), 'chapter text changed');
    const histAfter = await (await fetch(`${srv.baseUrl}/api/history/page?path=${encodeURIComponent(chPath)}`, { headers: srv.headers })).json();
    must(histAfter.versions.length > 0 && histAfter.versions.every(v => v.source === 'manuscript-version'), 'non-Studio days remained: ' + JSON.stringify(histAfter.versions.map(v => v.source)));
  });

  await runner.check('Replying to several agents on #two about a note made private offers Agents may read it and retries', async () => {
    putNote('SecretNote.md', '# SecretNote\n\nQuiet lighthouse notes for two agents.\n');
    must((await fetch(`${srv.baseUrl}/api/notes/tree?sync=1`, { headers: srv.headers })).ok, 'tree sync');
    const startRes = await (await fetch(`${srv.baseUrl}/api/two`, {
      method: 'POST',
      headers: { ...srv.headers, 'content-type': 'application/json' },
      body: JSON.stringify({ agents: ['claude', 'codex'], prompt: 'What stands in this note?', anchor: { ref: 'note:SecretNote.md', quote: 'Quiet lighthouse notes' }, place: 'human-memory' }),
    })).json();
    const convId = startRes.conversation?.id;
    must(convId, 'failed to start two-agent conversation: ' + JSON.stringify(startRes));

    await page.goto(`${srv.baseUrl}/ui/index.html?fresh&nohint&theme=mordant&light=day#two/${encodeURIComponent(convId)}`);
    await page.locator('.duo .fd-foot', { hasText: 'Reply to both' }).waitFor({ state: 'visible' });

    // Now mark the note private
    const privRes = await fetch(`${srv.baseUrl}/api/privacy/exclusions`, {
      method: 'POST',
      headers: { ...srv.headers, 'content-type': 'application/json' },
      body: JSON.stringify({ ref: 'note:SecretNote.md', label: 'SecretNote' }),
    });
    must(privRes.ok, 'marking note private failed');

    // Reply to both -> refused with "SecretNote is private." and "Agents may read it" action
    await page.locator('.duo .fd-foot button', { hasText: 'Reply to both' }).click();
    await page.locator('.du-reply textarea').fill('Tell me more about the lighthouse.');
    await page.locator('.du-reply button[type="submit"]').click();
    const openBtn = page.locator('#toast button', { hasText: 'Agents may read it' });
    await openBtn.waitFor({ state: 'visible' });
    const toastTxt = await page.locator('#toast').innerText();
    must(toastTxt.includes('SecretNote is private.'), 'unexpected toast: ' + JSON.stringify(toastTxt));

    // Clicking "Agents may read it" opens the note and retries the follow-up automatically
    await openBtn.click();
    await page.locator('.du-q', { hasText: 'Tell me more about the lighthouse.' }).waitFor({ state: 'visible' });
    await page.locator('.duo .fd-foot', { hasText: 'Reply to both' }).waitFor({ state: 'visible' });
  });

  await runner.check('no page errors', async () => must(!errors.length, errors.join(' | ')));
  await ctx.close();
} finally {
  resetConversationRunner();
  await browser.close();
  await raw.close();
  fs.rmSync(dir, { recursive: true, force: true });
}
process.exit(runner.finish() ? 1 : 0);
