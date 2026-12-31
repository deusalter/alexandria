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

    // Start over throws away the hand draft on purpose
    const startOver = page.getByRole('button', { name: 'Start over', exact: true });
    await startOver.waitFor({ state: 'visible' });
    await startOver.click();
    must((await page.inputValue('.tw-hand')).includes('Mine at dusk.') && (await page.inputValue('.tw-hand')).includes('Theirs at dawn.'), 'Start over did not reset to fresh merge');
    await startOver.waitFor({ state: 'hidden' });

    // Edit once more and Keep this writes merged text to disk
    await page.fill('.tw-hand', 'Final kept merge.\n');
    await page.getByRole('button', { name: 'Keep this', exact: true }).click();
    await waitForCondition(() => fs.readFileSync(path.join(notesDir, 'MergeNote.md'), 'utf8') === 'Final kept merge.\n', 'Keep this did not write merged text');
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
