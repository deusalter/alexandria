// A removed note comes back, but the answer never arrives, so you ask once more. By then another window may have written in it.
import fs from 'node:fs';
import path from 'node:path';
import { openReader, equal, select } from './helpers/reader.mjs';
import { patient } from './ui-harness.mjs';

const t = await openReader(), { check } = t.runner;
const until = async (fn, what) => { for (const end = Date.now() + patient(8000); Date.now() < end; await new Promise((r) => setTimeout(r, 50))) if (await fn()) return; throw new Error('never: ' + what); };
const file = path.join(t.dir, 'notes', 'w-moby-dick.jsonl');
const kept = (n) => (fs.existsSync(file) ? fs.readFileSync(file, 'utf8') : '').split('\n').filter(Boolean).map((l) => JSON.parse(l)).filter((a) => a.textId === 't-moby-dick-' + n).map((a) => a.note).sort();
const LOST = '**/api/annotations/*/restore';

/** A note whose last words are not in the archive, removed and brought back; the archive did so, and its answer was lost. */
async function broughtBackOnce(n) {
  const id = 't-moby-dick-' + n, p = await t.page('#reader/' + id), nt = p.locator(`.book[data-text="${id}"] .nt`);
  const quote = await p.evaluate((b) => document.querySelector(`[data-block="${b}"]`)._text.slice(4, 24).trim(), `${id}:2`);
  await select(p, `${id}:2`, quote); await p.waitForSelector('.selbar:not([hidden])');
  await p.keyboard.press('n'); await p.waitForFunction(() => document.activeElement.classList.contains('nt'));
  await p.keyboard.type('One'); await p.keyboard.press('Escape'); await until(() => kept(n)[0] === 'One', 'kept');
  // The archive takes no more words, but lets the note go.
  await p.route('**/api/annotations/*', (r) => r.request().method() === 'PATCH' ? r.abort() : r.continue());
  await nt.click(); await p.keyboard.press('Control+End'); await p.keyboard.type(' and two'); await p.waitForSelector('.saying .read-status >> text=could not be saved');
  const note = p.locator(`.book[data-text="${id}"] .note`);
  for (let i = 0; i < 12; i++) { await note.hover(); if (await note.getByRole('button', { name: 'Remove' }).click({ timeout: 700 }).then(() => true, () => false)) break; }
  await until(() => !kept(n).length, 'removed');
  await p.route(LOST, async (r) => { await r.fetch(); await r.abort(); });
  await p.click('.read-status >> text=Undo'); await p.waitForSelector('.saying .read-status >> text=could not be brought back');
  await until(() => kept(n)[0] === 'One', 'back in the archive');
  await p.unroute(LOST); await p.unroute('**/api/annotations/*');
  return { p, nt, id, again: () => p.click('.read-status >> text=Try again') };
}
/** Another window writes in it. */
function rewrite(from, to) {
  const lines = fs.readFileSync(file, 'utf8').split('\n').map((l) => { if (!l) return l; const a = JSON.parse(l); return a.note === from ? JSON.stringify({ ...a, note: to }) : l; });
  fs.writeFileSync(file, lines.join('\n'));
}

await check('asked twice, it has the words you removed it with', async () => {
  const { p, nt, again } = await broughtBackOnce(20);
  await again(); await until(() => kept(20)[0] === 'One and two', 'your words'); equal(kept(20).length, 1, 'once');
  await until(async () => (await nt.allInnerTexts()).join() === 'One and two', 'on the page'); equal(await p.locator('.note-conflict').count(), 0, 'nothing changed elsewhere');
});

for (const [n, seen] of [[21, true], [22, false]]) {
  await check(`what another window wrote in it meanwhile stays, and yours stands beside it, ${seen ? 'also when that has come to your page' : 'and before your page knows of it'}`, async () => {
    const { p, nt, id, again } = await broughtBackOnce(n);
    if (!seen) await p.evaluate(() => { window.EventSource = class { close() {} }; });
    rewrite('One', 'Theirs');
    if (seen) await until(async () => (await nt.allInnerTexts()).join() === 'Theirs', 'it comes by itself');
    await again(); await p.waitForSelector(`.book[data-text="${id}"] .note-conflict`);
    equal(kept(n), ['Theirs'], 'in the archive');
    equal([await nt.innerText(), await p.locator('.note-conflict .nc-body').innerText()], ['One and two', 'Theirs'], 'both on the page');
    await p.reload(); await p.waitForSelector(`.book[data-text="${id}"] .note-conflict`); equal([await nt.innerText(), kept(n).join()], ['One and two', 'Theirs'], 'and after a reload');
    await p.click('.note-conflict button:text-is("Keep both")'); await until(() => kept(n).join() === 'One and two,Theirs', 'both kept');
  });
}

await t.finish();
