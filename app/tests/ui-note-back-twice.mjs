// A removed note comes back, but the answer never arrives, so you ask once more. By then another window may have written in it.
import fs from 'node:fs';
import path from 'node:path';
import { openReader, equal, select } from './helpers/reader.mjs';
import { patient } from './ui-harness.mjs';

const t = await openReader(), { check } = t.runner;
const until = async (fn, what, ms = 8000) => { for (const end = Date.now() + patient(ms); Date.now() < end; await new Promise((r) => setTimeout(r, 50))) if (await fn()) return; throw new Error('never: ' + what); };
const file = path.join(t.dir, 'notes', 'w-moby-dick.jsonl');
const kept = (n) => (fs.existsSync(file) ? fs.readFileSync(file, 'utf8') : '').split('\n').filter(Boolean).map((l) => JSON.parse(l)).filter((a) => a.textId === 't-moby-dick-' + n).map((a) => a.note).sort();
const LOST = '**/api/annotations/*/restore';
/** Presses Remove until the note has left the page: on a full computer one press can take longer than it is waited for. */
const remove = (note) => until(async () => { const wait = { timeout: 700 }; if (await note.count()) { await note.hover(wait).catch(() => {}); await note.getByRole('button', { name: 'Remove' }).click(wait).catch(() => {}); } return !await note.count(); }, 'off the page', 30000);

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
  await remove(note); await until(() => !kept(n).length, 'removed');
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

/** Goes to another chapter and waits until the one you were in has left the page, or comes back to it. */
async function go(p, n, gone) {
  await p.evaluate((h) => { document.activeElement?.blur(); location.hash = h; }, '#reader/t-moby-dick-' + n);
  await p.waitForSelector(`.book[data-text="t-moby-dick-${n}"] .blk`);
  if (gone) await p.waitForFunction((g) => !document.querySelector(`.book[data-text="t-moby-dick-${g}"]`), gone);
}
/** This browser has no room for unsaved notes, or has it again. */
const room = (p, there) => p.evaluate((yes) => {
  const set = Storage.prototype.kept ||= Storage.prototype.setItem;
  Storage.prototype.setItem = yes ? set : function (k, v) { if (String(k).startsWith('alexandria.unsaved-notes')) throw new DOMException('full', 'QuotaExceededError'); return set.call(this, k, v); };
}, there);
const waiting = (p) => p.evaluate(() => Object.keys(localStorage).filter((k) => k.startsWith('alexandria.unsaved-notes ')).map((k) => JSON.parse(localStorage[k]).note));
const undo = async (p) => { await p.evaluate(() => document.activeElement?.blur()); await p.keyboard.press('Control+z'); };
const said = (p, words) => p.waitForSelector('.saying .read-status >> text=' + words);

await check('without room in this browser yours still stand beside the newer ones', async () => {
  const { p, nt, id, again } = await broughtBackOnce(23);
  rewrite('One', 'Theirs'); await until(async () => (await nt.allInnerTexts()).join() === 'Theirs', 'it comes by itself');
  await room(p, false); await again(); await p.waitForSelector(`.book[data-text="${id}"] .note-conflict`);
  equal([await nt.innerText(), await p.locator('.note-conflict .nc-body').innerText(), kept(23).join()], ['One and two', 'Theirs', 'Theirs'], 'both on the page');
});

await check('nor are yours let go when their chapter is not open and there is no room to keep them', async () => {
  const { p, nt, id } = await broughtBackOnce(24);
  rewrite('One', 'Theirs'); await go(p, 34, 24);
  await room(p, false); await undo(p); await said(p, 'could not be brought back');
  await room(p, true); await undo(p); await said(p, 'Both versions are kept');
  await go(p, 24); await p.waitForSelector(`.book[data-text="${id}"] .note-conflict`);
  equal([await nt.innerText(), await p.locator('.note-conflict .nc-body').innerText()], ['One and two', 'Theirs'], 'both on the page');
});

await check('what you wrote in it since, and the archive does not have, is not written over', async () => {
  const { p, nt } = await broughtBackOnce(25);
  await go(p, 35, 25); rewrite('One', 'Theirs'); await go(p, 25); await until(async () => (await nt.allInnerTexts()).join() === 'Theirs', 'as it is now');
  await p.route('**/api/annotations/*', (r) => r.request().method() === 'PATCH' ? r.abort() : r.continue());
  await nt.click(); await p.keyboard.press('Control+End'); await p.keyboard.type(' and later'); await said(p, 'could not be saved');
  await go(p, 35, 25); await undo(p); await said(p, 'could not be brought back');
  equal(await waiting(p), ['Theirs and later'], 'they wait as they were');
  await p.unroute('**/api/annotations/*'); await go(p, 25); await until(async () => (await nt.allInnerTexts()).join() === 'Theirs and later', 'on the page');
});

await check('when it had come to your page by itself, your words show there too', async () => {
  const { p, nt, id, again } = await broughtBackOnce(26);
  const quote = await p.evaluate((b) => document.querySelector(`[data-block="${b}"]`)._text.slice(40, 60), id + ':2');
  const a = fs.readFileSync(file, 'utf8').split('\n').filter(Boolean).map((l) => JSON.parse(l)).find((x) => x.note === 'One');
  fs.appendFileSync(file, JSON.stringify({ ...a, id: a.id + 'b', start: 40, end: 60, quote, note: 'Other' }) + '\n');   // another window makes a note, and this one looks again
  await until(async () => (await nt.allInnerTexts()).sort().join() === 'One,Other', 'both have come');
  await again(); await until(() => kept(26).includes('One and two'), 'in the archive');
  await until(async () => (await nt.allInnerTexts()).sort().join() === 'One and two,Other', 'on the page'); equal(await p.locator('.note-conflict').count(), 0, 'nothing changed elsewhere');
});

// A chapter you have turned past is taken off the page and kept a while: it comes back as it was, and is not drawn again.
const put = async (p, n, gone) => { await go(p, n, gone); if (!await p.evaluate((g) => !!AX.state.page.flow.pageOf('t-moby-dick-' + g), gone)) throw new Error('it is not held any more'); };

await check('two chapters on, both stand in the chapter when you come back to it', async () => {
  const { p, nt, id } = await broughtBackOnce(27);
  rewrite('One', 'Theirs'); await until(async () => (await nt.allInnerTexts()).join() === 'Theirs', 'it comes by itself');
  await put(p, 29, 27); await room(p, false); await undo(p); await said(p, 'could not be brought back');
  await room(p, true); await undo(p); await said(p, 'Both versions are kept'); await go(p, 27);
  equal([await nt.allInnerTexts(), await p.locator(`.book[data-text="${id}"] .nc-body`).allInnerTexts()], [['One and two'], ['Theirs']], 'both on the page');
  const at = await nt.boundingBox(), said27 = await p.locator(`.book[data-text="${id}"] mark.hl`).first().boundingBox(); if (!(at?.x > said27.x)) throw new Error('not beside its words: ' + JSON.stringify([at, said27]));
  await p.click('.note-conflict button:text-is("Keep both")'); await until(() => kept(27).join() === 'One and two,Theirs', 'both kept');
});

await check('nor are they missed when you turn on while the archive is asked', async () => {
  const { p, nt, id, again } = await broughtBackOnce(28);
  await p.evaluate(() => AX.state.page.flow.setType({ turned: true })); await p.waitForSelector('.book.turned');
  rewrite('One', 'Theirs'); await until(async () => (await nt.allTextContents()).join() === 'Theirs', 'it comes by itself');
  let begun = null; const asked = new Promise((r) => { begun = r; }); let answer = null; const held = new Promise((r) => { answer = r; });
  await p.route(LOST, async (r) => { const got = await r.fetch(); begun(); await held; await r.fulfill({ response: got }); });
  await again(); await asked; await put(p, 29, 28); answer(); await said(p, 'Both versions are kept'); await p.unroute(LOST);
  await go(p, 28); equal([await nt.allTextContents(), await p.locator(`.book[data-text="${id}"] .nc-body`).allTextContents()], [['One and two'], ['Theirs']], 'both on the page');
});

await check('a note that comes back while its chapter is put away stands in it when you return', async () => {
  const id = 't-moby-dick-30', p = await t.page('#reader/' + id), nt = p.locator(`.book[data-text="${id}"] .nt`), note = p.locator(`.book[data-text="${id}"] .note`);
  const write = async (words) => {
    const quote = await p.evaluate((b) => document.querySelector(`[data-block="${b}"]`)._text.slice(4, 24).trim(), `${id}:2`);
    await select(p, `${id}:2`, quote); await p.waitForSelector('.selbar:not([hidden])');
    await p.keyboard.press('n'); await p.waitForFunction(() => document.activeElement.classList.contains('nt')); await p.keyboard.type(words); await p.keyboard.press('Escape');
  };
  await write('Ordinary'); await until(() => kept(30)[0] === 'Ordinary', 'kept'); await remove(note); await until(() => !kept(30).length, 'removed');
  await put(p, 32, 30); await undo(p); await until(() => kept(30)[0] === 'Ordinary', 'back in the archive');
  await go(p, 30); equal([await nt.allInnerTexts(), await p.locator(`.book[data-text="${id}"] mark.hl`).count() > 0], [['Ordinary'], true], 'on the page');
  // One that the archive refused and never had, while you are on your way back to it.
  await remove(note); await until(() => !kept(30).length, 'removed again');
  const NEW = (u) => u.pathname === '/api/annotations';
  await p.route(NEW, (r) => r.request().method() === 'POST' ? r.fulfill({ status: 507, json: { error: 'Disk is full.' } }) : r.continue()); await write('Never kept'); await said(p, 'Disk is full'); await remove(note); await said(p, 'Note removed'); await p.unroute(NEW);
  await go(p, 40, 30); let answer = null; const held = new Promise((r) => { answer = r; });
  await p.route(NEW, async (r) => { if (r.request().method() !== 'POST') return r.continue(); await held; await r.continue(); });
  await undo(p); await go(p, 30); equal(await nt.count(), 0, 'not yet'); answer();
  await until(async () => (await nt.allInnerTexts()).join() === 'Never kept', 'on the page'); equal(kept(30), ['Never kept'], 'in the archive');
});

await t.finish();
