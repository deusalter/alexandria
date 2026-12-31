// Overwrite safety for Reader notes (annotations) and linked notes:
// - Revision hashes go out with GET and return on PATCH / DELETE / PUT
// - Stale revisions answer 409 with the current note and write nothing
// - Unconfirmed overwrites without a revision back up the replaced content to .trash/ first
// - Two Reader windows editing the same note keep both versions without overwriting either
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { startServer } from '../server/index.mjs';
import { ensureArchiveLayout, notifyArchiveChanged } from '../server/archive.mjs';
import { atomicWriteJson } from '../server/fs-atomic.mjs';
import { authenticateContext, launchBrowser } from './ui-harness.mjs';

let failed = 0;

async function check(name, fn) {
  try {
    await fn();
    console.log(`PASS: ${name}`);
  } catch (err) {
    failed += 1;
    console.log(`FAIL: ${name} — ${err && err.message ? err.message : String(err)}`);
  }
}

async function api(srv, method, urlPath, body) {
  const res = await fetch(`http://${srv.host}:${srv.port}${urlPath}`, {
    method,
    headers: {
      'X-Alexandria-Token': srv.token,
      ...(body !== undefined ? { 'Content-Type': 'application/json' } : {}),
    },
    body: body !== undefined ? JSON.stringify(body) : undefined,
  });
  const text = await res.text();
  let json = null;
  try { json = JSON.parse(text); } catch {}
  return { status: res.status, json, text };
}

async function listTrash(archiveDir) {
  try {
    return (await fs.readdir(path.join(archiveDir, '.trash'))).sort();
  } catch (err) {
    if (err && err.code === 'ENOENT') return [];
    throw err;
  }
}

async function waitFor(fn, ms = 6000) {
  const end = Date.now() + ms;
  while (Date.now() < end) {
    const v = await fn();
    if (v) return v;
    await new Promise((r) => setTimeout(r, 50));
  }
  return null;
}

const tmpArchive = await fs.mkdtemp(path.join(os.tmpdir(), 'alex-notes-overwrite-'));
let srv = null;
let browser = null;

try {
  await ensureArchiveLayout(tmpArchive);
  const workDir = path.join(tmpArchive, 'books', 'w-harbour');
  await fs.mkdir(path.join(workDir, 'text'), { recursive: true });
  const textIds = ['t-harbour-1', 't-harbour-2', 't-harbour-3', 't-harbour-4', 't-harbour-5'];
  await atomicWriteJson(path.join(workDir, 'meta.json'), {
    id: 'w-harbour',
    title: 'Harbour Ledger',
    short: 'Harbour Ledger',
    author: 'M. Lindholm',
    year: 1912,
    textIds,
    anchorTexts: textIds,
  });
  for (let i = 1; i <= 5; i++) {
    await atomicWriteJson(path.join(workDir, 'text', `${String(i).padStart(3, '0')}.json`), {
      id: `t-harbour-${i}`,
      n: i,
      title: `Chapter ${i}`,
      blocks: [
        { id: `t-harbour-${i}:1`, kind: 'p', text: i === 1 ? 'Every stone along the northern quay carried a shallow mark cut above the spring tide.' : `Chapter ${i} opening lines along the breakwater and outer lantern.` },
        { id: `t-harbour-${i}:2`, kind: 'p', text: i === 1 ? 'By midnight the bells answered each other from opposite sides of the strait.' : `Chapter ${i} second paragraph with tide tables and soundings.` },
      ],
      footnotes: [],
    });
  }

  srv = await startServer({ archiveDir: tmpArchive, port: 0 });
  srv.baseUrl = `http://${srv.host}:${srv.port}`;

  // 1. Reader annotations: rev on GET, 409 on stale PATCH and DELETE, trash backup on unconfirmed overwrite
  await check('Reader annotations enforce rev on PATCH/DELETE and trash replaced lines when rev is omitted', async () => {
    const created = await api(srv, 'POST', '/api/annotations', {
      textId: 't-harbour-1',
      block: 't-harbour-1:1',
      start: 0,
      end: 11,
      quote: 'Every stone',
      kind: 'note',
      note: 'Original note',
    });
    assert.equal(created.status, 201);
    const annId = created.json.annotation.id;
    const rev0 = created.json.annotation.rev;
    assert.ok(typeof rev0 === 'string' && rev0.length === 32, `Expected 32-char rev, got ${rev0}`);

    // GET /api/texts/:id and GET /api/corpus.json both carry the exact same rev
    const fromText = await api(srv, 'GET', '/api/texts/t-harbour-1');
    assert.equal(fromText.status, 200);
    assert.equal(fromText.json.annotations[0].rev, rev0);

    const fromCorpus = await api(srv, 'GET', '/api/corpus.json');
    assert.equal(fromCorpus.status, 200);
    assert.equal(fromCorpus.json.annotations.find((a) => a.id === annId).rev, rev0);

    // Concurrent PATCHes with the same rev: one wins (200), one gets 409 with current annotation
    const [p1, p2] = await Promise.all([
      api(srv, 'PATCH', `/api/annotations/${annId}`, { note: 'Writer A text', rev: rev0 }),
      api(srv, 'PATCH', `/api/annotations/${annId}`, { note: 'Writer B text', rev: rev0 }),
    ]);
    const winner = p1.status === 200 ? p1 : p2;
    const loser = p1.status === 409 ? p1 : p2;
    assert.equal(winner.status, 200);
    assert.equal(loser.status, 409);
    assert.equal(loser.json.conflict, true);
    assert.equal(loser.json.annotation.note, winner.json.annotation.note);
    assert.equal(loser.json.currentRev, winner.json.annotation.rev);
    assert.notEqual(winner.json.annotation.rev, rev0);

    // Stale DELETE with old rev -> 409 and note still intact on disk
    const staleDel = await api(srv, 'DELETE', `/api/annotations/${annId}?rev=${encodeURIComponent(rev0)}`);
    assert.equal(staleDel.status, 409);
    assert.equal(staleDel.json.conflict, true);
    assert.equal(staleDel.json.annotation.note, winner.json.annotation.note);

    // Unconfirmed PATCH without rev succeeds AND copies the replaced line into .trash/ first
    const trashBefore = await listTrash(tmpArchive);
    const unconfirmed = await api(srv, 'PATCH', `/api/annotations/${annId}`, { note: 'Agent overwrite without rev' });
    assert.equal(unconfirmed.status, 200);
    const trashAfterPatch = await listTrash(tmpArchive);
    const addedTrash = trashAfterPatch.filter((f) => !trashBefore.includes(f));
    assert.equal(addedTrash.length, 1, 'Expected replaced annotation line copied to .trash/');
    const trashedLine = await fs.readFile(path.join(tmpArchive, '.trash', addedTrash[0]), 'utf8');
    assert.ok(trashedLine.includes(winner.json.annotation.note), 'Trash copy must contain replaced note text');

    // Add a second note, then unconfirmed DELETE of the first backs up the removed line to .trash/
    const second = await api(srv, 'POST', '/api/annotations', {
      textId: 't-harbour-1',
      block: 't-harbour-1:2',
      start: 0,
      end: 11,
      quote: 'By midnight',
      kind: 'note',
      note: 'Second note',
    });
    assert.equal(second.status, 201);
    const trashBeforeDel = await listTrash(tmpArchive);
    const unconfirmedDel = await api(srv, 'DELETE', `/api/annotations/${annId}`);
    assert.equal(unconfirmedDel.status, 200);
    const trashAfterDel = await listTrash(tmpArchive);
    const addedDelTrash = trashAfterDel.filter((f) => !trashBeforeDel.includes(f));
    assert.equal(addedDelTrash.length, 1, 'Expected unconfirmed DELETE line backed up to .trash/');
    const trashedDelLine = await fs.readFile(path.join(tmpArchive, '.trash', addedDelTrash[0]), 'utf8');
    assert.ok(trashedDelLine.includes('Agent overwrite without rev'));

    // Confirmed DELETE with matching rev (while another note remains) ALSO copies the removed line to .trash/
    const third = await api(srv, 'POST', '/api/annotations', {
      textId: 't-harbour-1',
      block: 't-harbour-1:1',
      start: 0,
      end: 11,
      quote: 'Every stone',
      kind: 'note',
      note: 'Third note stays',
    });
    assert.equal(third.status, 201);
    const trashBeforeConfirmedDel = await listTrash(tmpArchive);
    const confirmedDel = await api(
      srv,
      'DELETE',
      `/api/annotations/${second.json.annotation.id}?rev=${encodeURIComponent(second.json.annotation.rev)}`
    );
    assert.equal(confirmedDel.status, 200);
    assert.ok(confirmedDel.json.trash, 'DELETE must return trash filename for exact Undo restore');
    assert.equal(confirmedDel.json.workId, 'w-harbour');
    const trashAfterConfirmedDel = await listTrash(tmpArchive);
    const addedConfirmedDelTrash = trashAfterConfirmedDel.filter((f) => !trashBeforeConfirmedDel.includes(f));
    assert.equal(addedConfirmedDelTrash.length, 1, 'Expected confirmed DELETE line backed up to .trash/');
    const trashedConfirmedLine = await fs.readFile(path.join(tmpArchive, '.trash', addedConfirmedDelTrash[0]), 'utf8');
    assert.ok(trashedConfirmedLine.includes('Second note'), 'Trash copy must contain confirmed deleted note text');

    // Empty rev on DELETE is rejected with 400 (consistent with PATCH)
    const emptyRevDel = await api(srv, 'DELETE', `/api/annotations/${third.json.annotation.id}?rev=`);
    assert.equal(emptyRevDel.status, 400);

    // Removing the last remaining note moves the whole .jsonl file to .trash/
    const lastDel = await api(
      srv,
      'DELETE',
      `/api/annotations/${third.json.annotation.id}?rev=${encodeURIComponent(third.json.annotation.rev)}`
    );
    assert.equal(lastDel.status, 200);
    assert.ok(lastDel.json.trash, 'Deleting last note must also return trash filename');

    // Restoring from trash brings back the exact original line (id, date, motifs, links, extra fields, work-level target) and is idempotent
    const richPath = path.join(tmpArchive, 'notes', 'w-harbour.jsonl');
    const richRow = JSON.stringify({
      id: 'a-rich',
      workId: 'w-harbour',
      target: 'w-harbour',
      quote: 'Harbour overview',
      kind: 'note',
      note: 'Whole-book note with extras',
      date: '2024-03-10',
      motifs: ['tide', 'bell'],
      links: ['w-harbour'],
      author: 'archivist',
    });
    await fs.writeFile(richPath, richRow + '\n', 'utf8');
    await notifyArchiveChanged(tmpArchive, ['notes']);
    const delRich = await api(srv, 'DELETE', '/api/annotations/a-rich');
    assert.equal(delRich.status, 200);
    assert.ok(delRich.json.trash);
    const restored1 = await api(srv, 'POST', '/api/annotations/a-rich/restore', { trash: delRich.json.trash, workId: delRich.json.workId });
    assert.equal(restored1.status, 200);
    assert.equal(restored1.json.annotation.id, 'a-rich');
    assert.equal(restored1.json.annotation.target, 'w-harbour');
    assert.equal(restored1.json.annotation.date, '2024-03-10');
    assert.deepEqual(restored1.json.annotation.motifs, ['tide', 'bell']);
    assert.deepEqual(restored1.json.annotation.links, ['w-harbour']);
    assert.equal(restored1.json.annotation.author, 'archivist');
    const restoredRaw = (await fs.readFile(richPath, 'utf8')).trim();
    assert.equal(restoredRaw, richRow, 'Restored JSONL line must match original byte-for-byte');
    // Second restore with the same trash reference is idempotent (no duplicate line)
    const restored2 = await api(srv, 'POST', '/api/annotations/a-rich/restore', { trash: delRich.json.trash, workId: delRich.json.workId });
    assert.equal(restored2.status, 200);
    assert.equal((await fs.readFile(richPath, 'utf8')).trim().split('\n').filter(Boolean).length, 1);

    // A note made right after another was removed has an id of its own; the removed one comes back under its own id and never overwrites the newer note
    const seq1 = await api(srv, 'POST', '/api/annotations', { textId: 't-harbour-1', block: 't-harbour-1:1', start: 0, end: 11, quote: 'Every stone', kind: 'note', note: 'First sequential note' });
    assert.equal(seq1.status, 201);
    const delSeq1 = await api(srv, 'DELETE', `/api/annotations/${seq1.json.annotation.id}`);
    assert.equal(delSeq1.status, 200);
    const seq2 = await api(srv, 'POST', '/api/annotations', { textId: 't-harbour-1', block: 't-harbour-1:2', start: 0, end: 11, quote: 'By midnight', kind: 'note', note: 'Second sequential note' });
    assert.equal(seq2.status, 201);
    assert.notEqual(seq2.json.annotation.id, seq1.json.annotation.id, 'The id of a removed note is not given again');
    const restoreSeq1 = await api(srv, 'POST', `/api/annotations/${seq1.json.annotation.id}/restore`, { trash: delSeq1.json.trash, workId: delSeq1.json.workId });
    assert.equal(restoreSeq1.status, 200);
    assert.equal(restoreSeq1.json.annotation.id, seq1.json.annotation.id, 'A removed note comes back under its own id');
    const rawAfterSeq = await fs.readFile(richPath, 'utf8');
    assert.ok(rawAfterSeq.includes('First sequential note') && rawAfterSeq.includes('Second sequential note'), 'Both notes must survive remove -> create -> restore');

    // Forced id collision (e.g. another book or external edit reused the same id): restore allocates a fresh id and never overwrites the colliding note
    const delRichAgain = await api(srv, 'DELETE', '/api/annotations/a-rich');
    assert.equal(delRichAgain.status, 200);
    const otherBookPath = path.join(tmpArchive, 'notes', 'w-other.jsonl');
    const collidingRow = JSON.stringify({ id: 'a-rich', workId: 'w-other', target: 'w-other', quote: 'Other book', kind: 'note', note: 'Must never be touched', date: '2026-01-01' });
    await fs.writeFile(otherBookPath, collidingRow + '\n', 'utf8');
    const restoredColliding = await api(srv, 'POST', '/api/annotations/a-rich/restore', { trash: delRichAgain.json.trash, workId: delRichAgain.json.workId });
    assert.equal(restoredColliding.status, 200);
    assert.notEqual(restoredColliding.json.annotation.id, 'a-rich', 'Colliding id must receive a fresh id on restore');
    assert.equal(restoredColliding.json.annotation.note, 'Whole-book note with extras');
    assert.equal(restoredColliding.json.annotation.date, '2024-03-10');
    assert.deepEqual(restoredColliding.json.annotation.motifs, ['tide', 'bell']);
    assert.equal(restoredColliding.json.annotation.author, 'archivist');
    assert.equal((await fs.readFile(otherBookPath, 'utf8')).trim(), collidingRow, 'Colliding note in other book must stay untouched');
    // Retry of the colliding restore with the same trash filename stays idempotent
    const restoredCollidingRetry = await api(srv, 'POST', '/api/annotations/a-rich/restore', { trash: delRichAgain.json.trash, workId: delRichAgain.json.workId });
    assert.equal(restoredCollidingRetry.status, 200);
    assert.equal(restoredCollidingRetry.json.annotation.id, restoredColliding.json.annotation.id);
    await fs.rm(otherBookPath, { force: true });

    // Hand-written JSONL row missing target/kind/end gets identical rev from corpus GET and PATCH
    const handPath = path.join(tmpArchive, 'notes', 'w-harbour.jsonl');
    const handRow = JSON.stringify({ id: 'a-777', quote: 'Every stone', note: 'Handwritten row' });
    await fs.writeFile(handPath, handRow + '\n', 'utf8');
    await notifyArchiveChanged(tmpArchive, ['notes']);
    const corpusAfterHand = await api(srv, 'GET', '/api/corpus.json');
    const handAnn = corpusAfterHand.json.annotations.find((a) => a.id === 'a-777');
    assert.ok(handAnn && handAnn.rev, `Handwritten annotation should have rev (got ${JSON.stringify(handAnn)})`);
    const handPatch = await api(srv, 'PATCH', '/api/annotations/a-777', { note: 'Updated handwritten', rev: handAnn.rev });
    assert.equal(handPatch.status, 200, `Handwritten row rev must match on PATCH, got ${handPatch.status}`);
    const handDel = await api(srv, 'DELETE', `/api/annotations/a-777?rev=${encodeURIComponent(handPatch.json.annotation.rev)}`);
    assert.equal(handDel.status, 200);
  });

  // 2. Linked notes: hash-based expectedRev catches same-mtime / clock-back external edits; deep paths & unconfirmed writes trash first
  await check('Linked notes compare by content hash even when mtime matches, handle deep paths, and trash unconfirmed overwrites', async () => {
    const created = await api(srv, 'POST', '/api/notes/file', {
      path: 'journal/watch.md',
      content: 'Initial linked note\n',
    });
    assert.equal(created.status, 201);
    const rev0 = created.json.note.rev;
    const mtime0 = created.json.note.mtimeMs;
    assert.ok(typeof rev0 === 'string' && rev0.length === 32, `Expected 32-char note rev, got ${rev0}`);

    // Externally modify the file AND reset its mtime to the exact original timestamp (simulating clock step-back / <5ms edit)
    const noteDiskPath = path.join(tmpArchive, 'memory', 'notes', 'journal', 'watch.md');
    await fs.writeFile(noteDiskPath, 'External editor words\n', 'utf8');
    const sameDate = new Date(mtime0);
    await fs.utimes(noteDiskPath, sameDate, sameDate);

    // Save with stale expectedRev -> 409 even though mtime matches!
    const conflict = await api(srv, 'PUT', '/api/notes/file', {
      path: 'journal/watch.md',
      content: 'In-app stale save\n',
      expectedRev: rev0,
      expectedMtimeMs: mtime0,
    });
    assert.equal(conflict.status, 409, `Expected 409 on hash mismatch despite equal mtime, got ${conflict.status}`);
    assert.equal(conflict.json.conflict, true);
    assert.equal(conflict.json.currentContent, 'External editor words\n');
    assert.equal(await fs.readFile(noteDiskPath, 'utf8'), 'External editor words\n', 'External words must stay untouched');

    // Unconfirmed save (omitting expectedRev, even with matching mtime) backs up external words to .trash/ first
    const trashBefore = await listTrash(tmpArchive);
    const unconfirmed = await api(srv, 'PUT', '/api/notes/file', {
      path: 'journal/watch.md',
      content: 'Unconfirmed overwrite\n',
      expectedMtimeMs: mtime0,
    });
    assert.equal(unconfirmed.status, 200);
    const trashAfter = await listTrash(tmpArchive);
    const added = trashAfter.filter((f) => !trashBefore.includes(f));
    assert.equal(added.length, 1, 'Expected unconfirmed linked-note overwrite copied to .trash/ first');
    const backedUp = await fs.readFile(path.join(tmpArchive, '.trash', added[0]), 'utf8');
    assert.equal(backedUp, 'External editor words\n');

    // Confirmed save with matching expectedRev succeeds without creating unnecessary trash
    const trashBeforeConfirmed = await listTrash(tmpArchive);
    const confirmed = await api(srv, 'PUT', '/api/notes/file', {
      path: 'journal/watch.md',
      content: 'Unconfirmed overwrite, then the next line\n',
      expectedRev: unconfirmed.json.note.rev,
    });
    assert.equal(confirmed.status, 200);
    assert.equal((await listTrash(tmpArchive)).length, trashBeforeConfirmed.length);

    // Deeply nested path (~190 chars) saves cleanly even when unconfirmed backup copies into .trash/
    const deepRel = [
      'archive-collection-section-one',
      'subdivision-northern-soundings',
      'harbour-observations-winter-quarter',
      'ledger-entries-verification-folder',
      'deeply-nested-linked-note-record-file.md',
    ].join('/');
    assert.ok(deepRel.length >= 170, `Expected deep path >= 170 chars, got ${deepRel.length}`);
    const deepCreated = await api(srv, 'POST', '/api/notes/file', { path: deepRel, content: 'Deep v1\n' });
    assert.equal(deepCreated.status, 201);
    const deepUnconfirmed = await api(srv, 'PUT', '/api/notes/file', { path: deepRel, content: 'Deep v2\n' });
    assert.equal(deepUnconfirmed.status, 200, `Deep path unconfirmed save must succeed, got ${deepUnconfirmed.status}: ${deepUnconfirmed.text}`);
    const deepConfirmed = await api(srv, 'PUT', '/api/notes/file', {
      path: deepRel,
      content: 'Deep v3\n',
      expectedRev: deepUnconfirmed.json.note.rev,
    });
    assert.equal(deepConfirmed.status, 200);

    // Long multi-byte (CJK) path produces a .trash/ filename strictly <= 255 UTF-8 bytes
    const cjkRel = [
      '北方港湾記録集第一巻',
      '冬季観測記録簿',
      '潮汐表と灯台日誌',
      '長文日本語ファイル名確認用ノート記録ファイル.md',
    ].join('/');
    const trashBeforeCjk = await listTrash(tmpArchive);
    const cjkCreated = await api(srv, 'POST', '/api/notes/file', { path: cjkRel, content: '日本語メモ初版\n' });
    assert.equal(cjkCreated.status, 201);
    const cjkUnconfirmed = await api(srv, 'PUT', '/api/notes/file', { path: cjkRel, content: '日本語メモ改訂\n' });
    assert.equal(cjkUnconfirmed.status, 200);
    const cjkAdded = (await listTrash(tmpArchive)).filter((f) => !trashBeforeCjk.includes(f));
    assert.equal(cjkAdded.length, 1);
    assert.ok(Buffer.byteLength(cjkAdded[0], 'utf8') <= 255, `Trash name must stay <= 255 UTF-8 bytes, got ${Buffer.byteLength(cjkAdded[0], 'utf8')}`);
  });

  // 3. Browser UI: two Reader windows edit the same note -> 409 keeps both versions across reload/leave, never clobbers!
  await check('Reader UI keeps both versions on 409 conflict across reload and leave-and-return', async () => {
    const seed = await api(srv, 'POST', '/api/annotations', {
      textId: 't-harbour-1',
      block: 't-harbour-1:1',
      start: 0,
      end: 11,
      quote: 'Every stone',
      kind: 'note',
      note: 'Shared starting note',
    });
    assert.equal(seed.status, 201);
    const annId = seed.json.annotation.id;

    browser = await launchBrowser();
    const ctx1 = await browser.newContext({ viewport: { width: 1280, height: 800 } });
    const ctx2 = await browser.newContext({ viewport: { width: 1280, height: 800 } });
    await authenticateContext(ctx1, srv);
    await authenticateContext(ctx2, srv);
    // Window 2 has not heard of what window 1 does: an open window follows changes, and would show them before you write.
    await ctx2.route('**/api/session/ticket?target=events', (r) => r.abort());
    const p1 = await ctx1.newPage();
    const p2 = await ctx2.newPage();

    await p1.goto(`${srv.baseUrl}/ui/index.html#reader/t-harbour-1`, { waitUntil: 'load' });
    await p2.goto(`${srv.baseUrl}/ui/index.html#reader/t-harbour-1`, { waitUntil: 'load' });
    await p1.waitForSelector(`.note[data-a="${annId}"] .nt`);
    await p2.waitForSelector(`.note[data-a="${annId}"] .nt`);

    // Window 1 edits and saves
    await p1.locator(`.note[data-a="${annId}"] .nt`).click();
    await p1.keyboard.press('Control+A');
    await p1.keyboard.type('Window one revision');
    await p1.keyboard.press('Escape');
    const savedW1 = await waitFor(async () => {
      const raw = await fs.readFile(path.join(tmpArchive, 'notes', 'w-harbour.jsonl'), 'utf8');
      return raw.includes('Window one revision');
    });
    assert.ok(savedW1, 'Window 1 edit should save to disk');

    // Window 2 edits the same stale note and blurs -> must NOT overwrite Window 1!
    await p2.locator(`.note[data-a="${annId}"] .nt`).click();
    await p2.keyboard.press('Control+A');
    await p2.keyboard.type('Window two revision');
    await p2.keyboard.press('Escape');

    await p2.waitForSelector(`.note[data-a="${annId}"] .note-conflict`, { timeout: 5000 });
    const mineOnScreen = (await p2.locator(`.note[data-a="${annId}"] .nt`).innerText()).trim();
    const newerOnScreen = (await p2.locator(`.note[data-a="${annId}"] .note-conflict .nc-body`).innerText()).trim();
    assert.equal(mineOnScreen, 'Window two revision', 'Person’s own words must stay intact on screen');
    assert.equal(newerOnScreen, 'Window one revision', 'Newer disk version must be shown alongside');

    // Reloading without choosing MUST NOT settle the conflict or overwrite Window 1 on disk!
    await p2.reload({ waitUntil: 'load' });
    await p2.waitForSelector(`.note[data-a="${annId}"] .note-conflict`, { timeout: 8000 });
    const diskAfterReload = await fs.readFile(path.join(tmpArchive, 'notes', 'w-harbour.jsonl'), 'utf8');
    assert.ok(diskAfterReload.includes('Window one revision'), 'Disk must still hold Window 1’s words after reload');
    assert.ok(!diskAfterReload.includes('Window two revision'), 'Reload must not overwrite disk during unresolved conflict');
    assert.equal((await p2.locator(`.note[data-a="${annId}"] .nt`).innerText()).trim(), 'Window two revision');
    assert.equal((await p2.locator(`.note[data-a="${annId}"] .note-conflict .nc-body`).innerText()).trim(), 'Window one revision');

    // Leaving the book and returning MUST also keep the conflict unresolved!
    await p2.evaluate(() => window.AX.go('#library'));
    await p2.waitForSelector('.page.library');
    await p2.evaluate(() => window.AX.go('#reader/t-harbour-1'));
    await p2.waitForSelector(`.note[data-a="${annId}"] .note-conflict`, { timeout: 8000 });
    const diskAfterReturn = await fs.readFile(path.join(tmpArchive, 'notes', 'w-harbour.jsonl'), 'utf8');
    assert.ok(diskAfterReturn.includes('Window one revision'));
    assert.ok(!diskAfterReturn.includes('Window two revision'));

    // Jumping to a distant chapter (unmounting ch 1) and returning MUST keep the conflict!
    await p2.evaluate(() => window.AX.go('#reader/t-harbour-5'));
    await p2.waitForSelector('.book[data-text="t-harbour-5"]');
    await p2.evaluate(() => window.AX.go('#reader/t-harbour-1'));
    await p2.waitForSelector(`.note[data-a="${annId}"] .note-conflict`, { timeout: 5000 });
    assert.equal((await p2.locator(`.note[data-a="${annId}"] .nt`).innerText()).trim(), 'Window two revision');

    // Reloading while in another chapter and navigating back MUST still show the conflict!
    await p2.evaluate(() => window.AX.go('#reader/t-harbour-5'));
    await p2.waitForSelector('.book[data-text="t-harbour-5"]');
    await p2.reload({ waitUntil: 'load' });
    await p2.waitForSelector('.book[data-text="t-harbour-5"]');
    await p2.evaluate(() => window.AX.go('#reader/t-harbour-1'));
    await p2.waitForSelector(`.note[data-a="${annId}"] .note-conflict`, { timeout: 5000 });
    assert.equal((await p2.locator(`.note[data-a="${annId}"] .nt`).innerText()).trim(), 'Window two revision');

    // Reloading directly on ch 1 and typing IMMEDIATELY must keep the conflict and extend the kept words!
    await p2.reload({ waitUntil: 'load' });
    await p2.waitForSelector(`.note[data-a="${annId}"] .note-conflict`, { timeout: 1500 });
    await p2.locator(`.note[data-a="${annId}"] .nt`).click();
    await p2.keyboard.press('End');
    await p2.keyboard.type(' extra');
    await p2.keyboard.press('Escape');
    await p2.waitForTimeout(300);
    const diskAfterFastType = await fs.readFile(path.join(tmpArchive, 'notes', 'w-harbour.jsonl'), 'utf8');
    assert.ok(diskAfterFastType.includes('Window one revision'), 'Typing straight after reload must not overwrite newer disk text');
    assert.ok(!diskAfterFastType.includes('Window two revision extra'));
    assert.equal((await p2.locator(`.note[data-a="${annId}"] .nt`).innerText()).trim(), 'Window two revision extra');

    // Close Window 2 and reopen in a BRAND-NEW window (new sessionStorage id, same localStorage)!
    await p2.close();
    const p2Reopened = await ctx2.newPage();
    await p2Reopened.goto(`${srv.baseUrl}/ui/index.html#reader/t-harbour-1`, { waitUntil: 'load' });
    await p2Reopened.waitForSelector(`.note[data-a="${annId}"] .note-conflict`, { timeout: 2500 });
    assert.equal((await p2Reopened.locator(`.note[data-a="${annId}"] .nt`).innerText()).trim(), 'Window two revision extra');

    // Click "Keep both" in the new window -> both revisions saved AND conflict stays permanently settled!
    await p2Reopened.locator(`.note[data-a="${annId}"] .note-conflict button:has-text("Keep both")`).click();
    const bothOnDisk = await waitFor(async () => {
      const raw = await fs.readFile(path.join(tmpArchive, 'notes', 'w-harbour.jsonl'), 'utf8');
      return raw.includes('Window one revision') && raw.includes('Window two revision extra');
    });
    assert.ok(bothOnDisk, 'Clicking Keep both must save both versions on disk');
    await p2Reopened.locator(`.note[data-a="${annId}"] .note-conflict`).waitFor({ state: 'detached', timeout: 5000 });
    assert.equal(await p2Reopened.locator(`.note[data-a="${annId}"] .note-conflict`).count(), 0);

    // Reopen again in another new window -> conflict MUST NOT return and count stays 2!
    await p2Reopened.close();
    const p2AfterBoth = await ctx2.newPage();
    await p2AfterBoth.goto(`${srv.baseUrl}/ui/index.html#reader/t-harbour-1`, { waitUntil: 'load' });
    await p2AfterBoth.waitForSelector(`.note[data-a="${annId}"] .nt`);
    await p2AfterBoth.waitForTimeout(400);
    assert.equal(await p2AfterBoth.locator('.note-conflict').count(), 0, 'Keep both must permanently settle the conflict across new windows');
    const linesAfterBoth = (await fs.readFile(path.join(tmpArchive, 'notes', 'w-harbour.jsonl'), 'utf8')).trim().split('\n').filter(Boolean);
    assert.equal(linesAfterBoth.length, 2, 'Keep both must not duplicate notes when reopening');

    // Also verify two tabs sharing localStorage: Tab B saving another edit MUST NOT erase Tab A's unanswered conflict,
    // and "Use newer" settles permanently across a closed-and-reopened window.
    const tabB = await ctx2.newPage();
    await tabB.goto(`${srv.baseUrl}/ui/index.html#reader/t-harbour-1`, { waitUntil: 'load' });
    await tabB.waitForSelector(`.note[data-a="${annId}"] .nt`);

    // 1. Tab B saves an edit
    await tabB.locator(`.note[data-a="${annId}"] .nt`).click();
    await tabB.keyboard.press('Control+A');
    await tabB.keyboard.type('Tab B first edit');
    await tabB.keyboard.press('Escape');
    assert.ok(await waitFor(async () => (await fs.readFile(path.join(tmpArchive, 'notes', 'w-harbour.jsonl'), 'utf8')).includes('Tab B first edit')));

    // 2. Tab A (p2AfterBoth, same browser localStorage) types over stale note -> conflict appears
    await p2AfterBoth.locator(`.note[data-a="${annId}"] .nt`).click();
    await p2AfterBoth.keyboard.press('Control+A');
    await p2AfterBoth.keyboard.type('Tab A unanswered conflict');
    await p2AfterBoth.keyboard.press('Escape');
    await p2AfterBoth.waitForSelector(`.note[data-a="${annId}"] .note-conflict`, { timeout: 5000 });

    // 3. Tab B saves a SECOND edit in the same browser -> MUST NOT erase Tab A's conflict record!
    await tabB.locator(`.note[data-a="${annId}"] .nt`).click();
    await tabB.keyboard.press('Control+A');
    await tabB.keyboard.type('Tab B second edit');
    await tabB.keyboard.press('Escape');
    assert.ok(await waitFor(async () => (await fs.readFile(path.join(tmpArchive, 'notes', 'w-harbour.jsonl'), 'utf8')).includes('Tab B second edit')));

    // 4. Reload Tab A -> its unanswered conflict words MUST still be intact with Tab B's latest text!
    await p2AfterBoth.reload({ waitUntil: 'load' });
    await p2AfterBoth.waitForSelector(`.note[data-a="${annId}"] .note-conflict`, { timeout: 2500 });
    assert.equal((await p2AfterBoth.locator(`.note[data-a="${annId}"] .nt`).innerText()).trim(), 'Tab A unanswered conflict');
    assert.equal((await p2AfterBoth.locator(`.note[data-a="${annId}"] .note-conflict .nc-body`).innerText()).trim(), 'Tab B second edit');

    await tabB.close();
    await p2AfterBoth.close();
    const p2UseNewer = await ctx2.newPage();
    await p2UseNewer.goto(`${srv.baseUrl}/ui/index.html#reader/t-harbour-1`, { waitUntil: 'load' });
    await p2UseNewer.waitForSelector(`.note[data-a="${annId}"] .note-conflict`, { timeout: 2500 });
    await p2UseNewer.locator(`.note[data-a="${annId}"] .note-conflict button:has-text("Use newer")`).click();
    assert.equal(await p2UseNewer.locator(`.note[data-a="${annId}"] .note-conflict`).count(), 0);
    assert.equal((await p2UseNewer.locator(`.note[data-a="${annId}"] .nt`).innerText()).trim(), 'Tab B second edit');

    await p2UseNewer.evaluate(() => window.AX.go('#library'));
    await p2UseNewer.waitForSelector('.page.library');
    await p2UseNewer.evaluate(() => window.AX.go('#reader/t-harbour-1'));
    await p2UseNewer.waitForSelector(`.note[data-a="${annId}"] .nt`);
    await p2UseNewer.waitForTimeout(300);
    assert.equal(await p2UseNewer.locator('.note-conflict').count(), 0, 'Use newer must stay settled after returning');

    await ctx1.close();
    await ctx2.close();
  });

  // 4. Notes UI (mind/note.js): sends expectedRev, avoids .trash noise on normal edits, and catches same-mtime external edits
  await check('Notes UI sends expectedRev (no trash spam on normal saves; catches same-mtime external edits)', async () => {
    const noteRes = await api(srv, 'POST', '/api/notes/file', {
      path: 'field/harbour-ui.md',
      content: 'Opening note text\n',
    });
    assert.equal(noteRes.status, 201);
    const noteDiskPath = path.join(tmpArchive, 'memory', 'notes', 'field', 'harbour-ui.md');

    const ctx = await browser.newContext({ viewport: { width: 1280, height: 800 } });
    await authenticateContext(ctx, srv);
    const page = await ctx.newPage();
    // This window hears of no change, as when its line to the server is down: an open note follows its file, and only the revision may tell here.
    await page.route('**/api/events*', (r) => r.abort());
    await page.goto(`${srv.baseUrl}/ui/index.html#human-memory`, { waitUntil: 'load' });
    await page.locator('.nc-dir', { hasText: 'field' }).first().click();
    await page.locator('.nc-note', { hasText: 'harbour-ui' }).first().click();
    await page.waitForSelector('.sheet .md-block', { timeout: 8000 });
    await page.waitForTimeout(250);

    // Normal edit via UI: must save with expectedRev and create ZERO .trash/ copies
    const trashBeforeEdit = await listTrash(tmpArchive);
    const firstPutDone = page.waitForResponse(
      (r) => r.url().includes('/api/notes/file') && r.request().method() === 'PUT' && r.status() === 200
    );
    await page.locator('.sheet .md-block').first().click({ position: { x: 8, y: 8 } });
    await page.waitForSelector('.md-edit:focus');
    await page.keyboard.press('End');
    await page.keyboard.type(' plus normal edit');
    await firstPutDone;
    const diskAfterNormal = await fs.readFile(noteDiskPath, 'utf8');
    assert.ok(diskAfterNormal.includes('plus normal edit'), 'Normal Notes UI edit should save');
    assert.equal((await listTrash(tmpArchive)).length, trashBeforeEdit.length, 'Confirmed Notes UI save must not write .trash/ copies');

    // External edit preserving the EXACT same mtimeMs -> UI save must get 409 and save companion note beside it!
    const stBefore = await fs.stat(noteDiskPath);
    await fs.writeFile(noteDiskPath, 'External same-mtime words\n', 'utf8');
    await fs.utimes(noteDiskPath, stBefore.atime, stBefore.mtime);

    await page.keyboard.press('End');
    await page.keyboard.type(' and in-app words');
    const companionCreated = await waitFor(async () => {
      const files = (await fs.readdir(path.join(tmpArchive, 'memory', 'notes', 'field'))).filter((f) => f.endsWith('.md'));
      return files.length >= 2 ? files : null;
    }, 6000);
    assert.ok(companionCreated, 'Same-mtime external edit must trigger 409 and create a companion note beside it');
    assert.equal(await fs.readFile(noteDiskPath, 'utf8'), 'External same-mtime words\n', 'External words must remain untouched');
    const allContents = await Promise.all(
      companionCreated.map((f) => fs.readFile(path.join(tmpArchive, 'memory', 'notes', 'field', f), 'utf8'))
    );
    assert.ok(allContents.some((c) => c.includes('and in-app words')), 'In-app words must be preserved in companion note');

    await ctx.close();
  });
} finally {
  if (browser) await browser.close().catch(() => {});
  if (srv) await Promise.race([srv.close().catch(() => {}), new Promise((r) => setTimeout(r, 3000))]);
  await fs.rm(tmpArchive, { recursive: true, force: true }).catch(() => {});
}

console.log(`failed: ${failed}`);
process.exit(failed === 0 ? 0 : 1);
