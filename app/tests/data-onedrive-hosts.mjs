#!/usr/bin/env node
// OneDrive conflict copy detection for standard maker hostnames (`DESKTOP-XXXXXXX`, `LAPTOP-XXXXXXXX`),
// known computers (this machine's hostname, `.alexandria/peers/`, `history/days/`), and Apple model names,
// while guaranteeing user notes/chapters with uppercase endings (`-DRAFT`, `-VIII`, `-OLD`, `-FINAL`, `-ONE`,
// `-TODO`, `-MOM`, `-NYC`, `-V2`, `-MACBOOK` without a peer) stay separate and never vanish once seen.
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { ensureArchiveLayout } from '../server/archive.mjs';
import { atomicWriteFile, atomicWriteJson } from '../server/fs-atomic.mjs';
import { startServer } from '../server/index.mjs';
import { closeNoteIndex } from '../server/notes/index-db.mjs';
import { parseConflictFilename } from '../server/sync/names.mjs';
import { reconcileSyncArchive } from '../server/sync/engine.mjs';
import { setIdenticalCopyQuietMs } from '../server/sync/identical-hold.mjs';

let failed = 0;
async function check(name, fn) {
  try {
    await fn();
    console.log(`PASS: ${name}`);
  } catch (err) {
    failed += 1;
    console.log(`FAIL: ${name} — ${String(err?.stack || err)}`);
  }
}

const root = await fs.mkdtemp(path.join(os.tmpdir(), 'ax-onedrive-hosts-'));
let srv = null;

try {
  await check('parseConflictFilename never mistakes custom uppercase endings for computer names unless known', async () => {
    const pairs = [
      ['Essay.md', 'Essay-DRAFT.md'],
      ['Henry.md', 'Henry-VIII.md'],
      ['Plan.md', 'Plan-OLD.md'],
      ['Notes.md', 'Notes-FINAL.md'],
      ['Chapter.md', 'Chapter-ONE.md'],
      ['Work.md', 'Work-TODO.md'],
      ['Letter.md', 'Letter-MOM.md'],
      ['Trip.md', 'Trip-NYC.md'],
      ['Draft.md', 'Draft-V2.md'],
      ['Essay.md', 'Essay-MACBOOK.md'],
      ['01-essay.md', '01-essay-DRAFT.md'],
      ['01-essay.md', '01-essay-MACBOOK.md'],
    ];
    for (const [base, other] of pairs) {
      assert.equal(parseConflictFilename(other, [base, other]), null, `default: ${other}`);
      assert.equal(parseConflictFilename(other, [base, other], { allowAmbiguous: true }), null, `ambiguous: ${other}`);
    }

    // Standard maker fixed-length names match anywhere beside their sibling
    assert.equal(parseConflictFilename('Essay-DESKTOP-9K2AB1C.md', ['Essay.md', 'Essay-DESKTOP-9K2AB1C.md'])?.matchedSibling, 'Essay.md');
    assert.equal(parseConflictFilename('Essay-LAPTOP-4F7Q2K9B.md', ['Essay.md', 'Essay-LAPTOP-4F7Q2K9B.md'])?.matchedSibling, 'Essay.md');

    // Named/bare Mac hostnames stay null by default, match only under allowAmbiguous: true
    assert.equal(parseConflictFilename('Notes-Elenas-MacBook-Pro.md', ['Notes.md', 'Notes-Elenas-MacBook-Pro.md']), null);
    assert.equal(parseConflictFilename('Setup-new-MacBook-Pro.md', ['Setup.md', 'Setup-new-MacBook-Pro.md']), null);
    assert.equal(
      parseConflictFilename('06-cold-water-Elenas-MacBook-Pro.md', ['06-cold-water.md', '06-cold-water-Elenas-MacBook-Pro.md'], { allowAmbiguous: true })?.matchedSibling,
      '06-cold-water.md'
    );

    // Custom computer names match ONLY when listed in knownHosts
    const known = new Set(['macbook', 'home-pc']);
    assert.equal(parseConflictFilename('Essay-MACBOOK.md', ['Essay.md', 'Essay-MACBOOK.md'], { knownHosts: known })?.matchedSibling, 'Essay.md');
    assert.equal(parseConflictFilename('06-cold-water-HOME-PC.md', ['06-cold-water.md', '06-cold-water-HOME-PC.md'], { knownHosts: known })?.matchedSibling, '06-cold-water.md');
    assert.equal(parseConflictFilename('Essay-DRAFT.md', ['Essay.md', 'Essay-DRAFT.md'], { knownHosts: known }), null);
  });

  await check('user notes with uppercase endings stay separate notes even with shared first line, front matter, or heading', async () => {
    const dir = path.join(root, 'user-notes');
    await ensureArchiveLayout(dir);
    const notesDir = path.join(dir, 'memory', 'notes');

    // Exact review repro: 6 notes must remain 6 notes, 0 conflicts
    await atomicWriteFile(
      path.join(notesDir, 'Essay.md'),
      'The harbor bell rang three times before dawn.\nShips lay quiet along the granite wall.\nSalt fog drifted over the ropes.\n',
      'utf8'
    );
    await atomicWriteFile(
      path.join(notesDir, 'Essay-DRAFT.md'),
      'The harbor bell rang three times before dawn.\nCompletely different draft paragraphs about trade.\nNothing else in common with the final essay.\n',
      'utf8'
    );
    await atomicWriteFile(
      path.join(notesDir, 'Henry.md'),
      '---\ntags: [history, tudor]\nstatus: reading\n---\nHenry VII rebuilt the treasury after Bosworth.\nHe avoided costly continental wars.\n',
      'utf8'
    );
    await atomicWriteFile(
      path.join(notesDir, 'Henry-VIII.md'),
      '---\ntags: [history, tudor]\nstatus: reading\n---\nHenry VIII dissolved the monasteries in the 1530s.\nHe broke with Rome over the succession.\n',
      'utf8'
    );
    await atomicWriteFile(
      path.join(notesDir, 'Plan.md'),
      '# Autumn Project Plan\n\nFinish chapters four through eight by October.\nReview citations with the editor.\n',
      'utf8'
    );
    await atomicWriteFile(
      path.join(notesDir, 'Plan-OLD.md'),
      '# Autumn Project Plan\n\nDiscard the outline from last spring.\nStart over from the primary letters.\n',
      'utf8'
    );

    // Additional requested uppercase-ending note pairs + standalone TODO
    const extraPairs = [
      ['Notes.md', 'Notes-FINAL.md'],
      ['Chapter.md', 'Chapter-ONE.md'],
      ['Work.md', 'Work-TODO.md'],
      ['Letter.md', 'Letter-MOM.md'],
      ['Trip.md', 'Trip-NYC.md'],
      ['Draft.md', 'Draft-V2.md'],
      ['Memo.md', 'Memo-MACBOOK.md'],
    ];
    for (const [a, b] of extraPairs) {
      await atomicWriteFile(path.join(notesDir, a), `# Shared Heading\n\nSame opening sentence of twenty characters.\nBody unique to ${a}.\nAnother line of ${a}.\n`, 'utf8');
      await atomicWriteFile(path.join(notesDir, b), `# Shared Heading\n\nSame opening sentence of twenty characters.\nBody unique to ${b}.\nAnother line of ${b}.\n`, 'utf8');
    }
    await atomicWriteFile(path.join(notesDir, 'TODO.md'), '# TODO\n\nCheck the proofs.\n', 'utf8');
    // Also a Mac-named note sharing ONLY front matter and heading (not body lines) -> stays separate
    await atomicWriteFile(path.join(notesDir, 'Reading.md'), '---\ntags: [books]\n---\n# Reading\n\nNotes on Montaigne.\nNotes on Seneca.\n', 'utf8');
    await atomicWriteFile(path.join(notesDir, 'Reading-Elenas-MacBook-Pro.md'), '---\ntags: [books]\n---\n# Reading\n\nNotes on Woolf.\nNotes on Sebald.\n', 'utf8');

    const { conflicts } = await reconcileSyncArchive(dir, { autoMerge: true, cleanCache: false, force: true });
    assert.deepEqual(conflicts, [], 'zero false conflicts for user notes');

    srv = await startServer({ archiveDir: dir, port: 0 });
    const res = await fetch(`http://${srv.host}:${srv.port}/api/notes/list?sync=1&limit=100`, {
      headers: { 'X-Alexandria-Token': srv.token },
    });
    const listed = (await res.json()).notes.map((n) => n.path).sort();
    const expected = [
      'Essay.md', 'Essay-DRAFT.md',
      'Henry.md', 'Henry-VIII.md',
      'Plan.md', 'Plan-OLD.md',
      ...extraPairs.flat(),
      'TODO.md',
      'Reading.md', 'Reading-Elenas-MacBook-Pro.md',
    ].sort();
    assert.deepEqual(listed, expected, 'all user notes stay in the Notes list');
    await srv.close();
    srv = null;
    closeNoteIndex(dir);
  });

  await check('Essay-MACBOOK works without a peer, with a peer, and never disappears once already seen as a note', async () => {
    // 1. Seen as a note first (no MACBOOK peer yet) -> stays a note even after peer MACBOOK connects later
    const seenDir = path.join(root, 'seen-first');
    await ensureArchiveLayout(seenDir);
    await atomicWriteFile(path.join(seenDir, 'memory', 'notes', 'Essay.md'), 'Line one of the essay.\nLine two of the essay.\nLine three of the essay.\n', 'utf8');
    await atomicWriteFile(path.join(seenDir, 'memory', 'notes', 'Essay-MACBOOK.md'), 'My own notes about switching to a laptop.\nSecond paragraph of my laptop notes.\n', 'utf8');

    srv = await startServer({ archiveDir: seenDir, port: 0 });
    let listRes = await fetch(`http://${srv.host}:${srv.port}/api/notes/list?sync=1`, {
      headers: { 'X-Alexandria-Token': srv.token },
    });
    assert.deepEqual((await listRes.json()).notes.map((n) => n.path).sort(), ['Essay-MACBOOK.md', 'Essay.md']);

    // Peer named MACBOOK connects later AND the file even shares body lines -> must NEVER vanish from Notes
    await fs.mkdir(path.join(seenDir, '.alexandria', 'peers'), { recursive: true });
    await atomicWriteJson(path.join(seenDir, '.alexandria', 'peers', 'MACBOOK-999-abc.json'), {
      instanceId: 'MACBOOK-999-abc',
      machineId: 'MACBOOK',
      pid: 999,
      startedAt: new Date().toISOString(),
      heartbeatAt: new Date().toISOString(),
    });
    await atomicWriteFile(
      path.join(seenDir, 'memory', 'notes', 'Essay-MACBOOK.md'),
      'Line one of the essay.\nLine two of the essay.\nLine three of the essay.\nExtra note.\n',
      'utf8'
    );
    const seenRec = await reconcileSyncArchive(seenDir, { autoMerge: true, cleanCache: false, force: true });
    assert.deepEqual(seenRec.conflicts, [], 'note already seen once must never become a conflict');
    listRes = await fetch(`http://${srv.host}:${srv.port}/api/notes/list?sync=1`, {
      headers: { 'X-Alexandria-Token': srv.token },
    });
    assert.deepEqual((await listRes.json()).notes.map((n) => n.path).sort(), ['Essay-MACBOOK.md', 'Essay.md']);
    await srv.close();
    srv = null;
    closeNoteIndex(seenDir);

    // 2. Fresh archive where peer MACBOOK IS ALREADY known -> Essay-MACBOOK.md is caught as a conflict copy
    const peerDir = path.join(root, 'with-peer');
    await ensureArchiveLayout(peerDir);
    await fs.mkdir(path.join(peerDir, '.alexandria', 'peers'), { recursive: true });
    await atomicWriteJson(path.join(peerDir, '.alexandria', 'peers', 'MACBOOK-999-abc.json'), {
      instanceId: 'MACBOOK-999-abc',
      machineId: 'MACBOOK',
      pid: 999,
      startedAt: new Date().toISOString(),
      heartbeatAt: new Date().toISOString(),
    });
    // Also a real Mac conflict copy sharing nearly all body lines (no peer needed for Mac model name)
    await atomicWriteFile(path.join(peerDir, 'memory', 'notes', 'Essay.md'), 'PC draft of the essay.\n', 'utf8');
    await atomicWriteFile(path.join(peerDir, 'memory', 'notes', 'Essay-MACBOOK.md'), 'Mac peer rewrite of the essay.\n', 'utf8');
    await atomicWriteFile(
      path.join(peerDir, 'memory', 'notes', 'Tide.md'),
      '# Tide\n\nHigh water at six.\nThe quay stones were dark.\nBoats rocked on their ropes.\nLanterns burned in the fog.\n',
      'utf8'
    );
    await atomicWriteFile(
      path.join(peerDir, 'memory', 'notes', 'Tide-Elenas-MacBook-Pro.md'),
      '# Tide\n\nHigh water at six.\nThe quay stones were dark.\nBoats rocked on their ropes.\nLanterns burned in the fog.\nMac evening sentence.\n',
      'utf8'
    );
    // Two empty files with Mac suffix are hidden from conflicts at once and wait on disk
    // until two separate passes past the quiet hold before retiring.
    await atomicWriteFile(path.join(peerDir, 'memory', 'notes', 'Blank.md'), '', 'utf8');
    await atomicWriteFile(path.join(peerDir, 'memory', 'notes', 'Blank-Elenas-MacBook-Pro.md'), '', 'utf8');

    const { conflicts } = await reconcileSyncArchive(peerDir, { autoMerge: true, cleanCache: false, force: true });
    assert.deepEqual(
      conflicts.map((c) => c.otherRelPath).sort(),
      [
        'memory/notes/Essay-MACBOOK.md',
        'memory/notes/Tide-Elenas-MacBook-Pro.md',
      ]
    );
    assert.equal(await fs.stat(path.join(peerDir, 'memory', 'notes', 'Blank-Elenas-MacBook-Pro.md')).then(() => true, () => false), true);

    setIdenticalCopyQuietMs(25);
    try {
      await new Promise((r) => setTimeout(r, 40));
      await reconcileSyncArchive(peerDir, { autoMerge: true, cleanCache: false, force: true });
      assert.equal(await fs.stat(path.join(peerDir, 'memory', 'notes', 'Blank-Elenas-MacBook-Pro.md')).then(() => true, () => false), false);
    } finally {
      setIdenticalCopyQuietMs(null);
    }

    srv = await startServer({ archiveDir: peerDir, port: 0 });
    listRes = await fetch(`http://${srv.host}:${srv.port}/api/notes/list?sync=1`, {
      headers: { 'X-Alexandria-Token': srv.token },
    });
    assert.deepEqual((await listRes.json()).notes.map((n) => n.path).sort(), ['Blank.md', 'Essay.md', 'Tide.md']);
    await srv.close();
    srv = null;
    closeNoteIndex(peerDir);

    // 3. Unambiguous copy-first arrival: a conflict copy with a standard Windows maker name
    // arrives and gets indexed before its original arrives moments later -> once the original
    // arrives, it leaves the note list and is offered as a conflict copy.
    const copyFirstDir = path.join(root, 'copy-first');
    await ensureArchiveLayout(copyFirstDir);
    await atomicWriteFile(
      path.join(copyFirstDir, 'memory', 'notes', 'Reading', 'Harbor-DESKTOP-9K2AB1C.md'),
      '# Harbor\n\nLine one at the pier.\nLine two in the fog.\nLine three by the bell.\nPC copy edit.\n',
      'utf8'
    );
    srv = await startServer({ archiveDir: copyFirstDir, port: 0 });
    listRes = await fetch(`http://${srv.host}:${srv.port}/api/notes/list?sync=1`, {
      headers: { 'X-Alexandria-Token': srv.token },
    });
    assert.deepEqual((await listRes.json()).notes.map((n) => n.path), ['Reading/Harbor-DESKTOP-9K2AB1C.md']);
    // Now the original arrives from sync
    await atomicWriteFile(
      path.join(copyFirstDir, 'memory', 'notes', 'Reading', 'Harbor.md'),
      '# Harbor\n\nLine one at the pier.\nLine two in the fog.\nLine three by the bell.\n',
      'utf8'
    );
    listRes = await fetch(`http://${srv.host}:${srv.port}/api/notes/list?sync=1`, {
      headers: { 'X-Alexandria-Token': srv.token },
    });
    assert.deepEqual((await listRes.json()).notes.map((n) => n.path), ['Reading/Harbor.md']);
    const cfRec = await reconcileSyncArchive(copyFirstDir, { autoMerge: true, cleanCache: false, force: true });
    assert.deepEqual(
      cfRec.conflicts.map((c) => c.otherRelPath),
      ['memory/notes/Reading/Harbor-DESKTOP-9K2AB1C.md']
    );

    // 4. Own note named with a suffix ("Plan-Anna.md") already indexed before "Plan.md" arrives
    // later (Anna is not a known computer and texts differ) stays a note of its own in the list.
    await atomicWriteFile(
      path.join(copyFirstDir, 'memory', 'notes', 'Plan-Anna.md'),
      '# Plan with Anna\n\nBook the ferry tickets for Tuesday morning.\nBring warm coats.\n',
      'utf8'
    );
    listRes = await fetch(`http://${srv.host}:${srv.port}/api/notes/list?sync=1`, {
      headers: { 'X-Alexandria-Token': srv.token },
    });
    assert.deepEqual((await listRes.json()).notes.map((n) => n.path).sort(), ['Plan-Anna.md', 'Reading/Harbor.md']);
    await atomicWriteFile(
      path.join(copyFirstDir, 'memory', 'notes', 'Plan.md'),
      '# Autumn Plan\n\nFinish revising the third chapter before November.\nCall the binder.\n',
      'utf8'
    );
    listRes = await fetch(`http://${srv.host}:${srv.port}/api/notes/list?sync=1`, {
      headers: { 'X-Alexandria-Token': srv.token },
    });
    assert.deepEqual((await listRes.json()).notes.map((n) => n.path).sort(), ['Plan-Anna.md', 'Plan.md', 'Reading/Harbor.md']);
    const annaRec = await reconcileSyncArchive(copyFirstDir, { autoMerge: true, cleanCache: false, force: true });
    assert.ok(
      !annaRec.conflicts.some((c) => c.otherRelPath === 'memory/notes/Plan-Anna.md'),
      'Plan-Anna.md must stay a note of its own when Plan.md arrives later'
    );
    await srv.close();
    srv = null;
    closeNoteIndex(copyFirstDir);
  });

  await check('a note already in the list before its partner arrives is never a copy; a copy arriving after or together is', async () => {
    const bodyBase = '# Setup\n\nInstall the local archive folder.\nCheck fonts and themes.\nVerify keyboard shortcuts.\nKeep backups current.\n';
    const bodyExtra = `${bodyBase}Extra line added on one side.\n`;

    // Order A: Setup-iMac.md and Setup-MacBook.md are ALREADY in the list BEFORE Setup.md arrives.
    // Neither identical nor partly shared text may remove or trash the already-listed note.
    for (const [tag, partnerText] of [['identical', bodyBase], ['partly-shared', bodyExtra]]) {
      const dir = path.join(root, `listed-first-${tag}`);
      await ensureArchiveLayout(dir);
      await atomicWriteFile(path.join(dir, 'memory', 'notes', 'Setup-iMac.md'), bodyBase, 'utf8');
      await atomicWriteFile(path.join(dir, 'memory', 'notes', 'Setup-MacBook.md'), bodyBase, 'utf8');
      srv = await startServer({ archiveDir: dir, port: 0 });
      let listRes = await fetch(`http://${srv.host}:${srv.port}/api/notes/list?sync=1`, {
        headers: { 'X-Alexandria-Token': srv.token },
      });
      assert.deepEqual(
        (await listRes.json()).notes.map((n) => n.path).sort(),
        ['Setup-MacBook.md', 'Setup-iMac.md'],
        `Order A (${tag}): both listed initially`
      );

      // Now Setup.md arrives from outside (same or partly shared text).
      await atomicWriteFile(path.join(dir, 'memory', 'notes', 'Setup.md'), partnerText, 'utf8');
      setIdenticalCopyQuietMs(25);
      try {
        const rec1 = await reconcileSyncArchive(dir, { autoMerge: true, cleanCache: false, force: true });
        assert.deepEqual(rec1.conflicts, [], `Order A (${tag}): zero conflicts on pass 1`);
        await new Promise((r) => setTimeout(r, 40));
        const rec2 = await reconcileSyncArchive(dir, { autoMerge: true, cleanCache: false, force: true });
        assert.deepEqual(rec2.conflicts, [], `Order A (${tag}): zero conflicts on pass 2`);
      } finally {
        setIdenticalCopyQuietMs(null);
      }

      // All three files stay on disk and stay in the note list.
      for (const name of ['Setup.md', 'Setup-iMac.md', 'Setup-MacBook.md']) {
        assert.equal(
          await fs.stat(path.join(dir, 'memory', 'notes', name)).then(() => true, () => false),
          true,
          `Order A (${tag}): ${name} must remain on disk`
        );
      }
      listRes = await fetch(`http://${srv.host}:${srv.port}/api/notes/list?sync=1`, {
        headers: { 'X-Alexandria-Token': srv.token },
      });
      assert.deepEqual(
        (await listRes.json()).notes.map((n) => n.path).sort(),
        ['Setup-MacBook.md', 'Setup-iMac.md', 'Setup.md'],
        `Order A (${tag}): all three notes stay in list`
      );
      await srv.close();
      srv = null;
      closeNoteIndex(dir);
    }

    // Order B: Setup.md is ALREADY in the list BEFORE Setup-iMac.md arrives from outside.
    // Identical -> hidden and retired to .trash/ after quiet hold; partly shared -> conflict copy, leaves list.
    for (const [tag, copyText] of [['identical', bodyBase], ['partly-shared', bodyExtra]]) {
      const dir = path.join(root, `partner-first-${tag}`);
      await ensureArchiveLayout(dir);
      await atomicWriteFile(path.join(dir, 'memory', 'notes', 'Setup.md'), bodyBase, 'utf8');
      srv = await startServer({ archiveDir: dir, port: 0 });
      let listRes = await fetch(`http://${srv.host}:${srv.port}/api/notes/list?sync=1`, {
        headers: { 'X-Alexandria-Token': srv.token },
      });
      assert.deepEqual((await listRes.json()).notes.map((n) => n.path), ['Setup.md']);

      await atomicWriteFile(path.join(dir, 'memory', 'notes', 'Setup-iMac.md'), copyText, 'utf8');
      listRes = await fetch(`http://${srv.host}:${srv.port}/api/notes/list?sync=1`, {
        headers: { 'X-Alexandria-Token': srv.token },
      });
      assert.deepEqual(
        (await listRes.json()).notes.map((n) => n.path),
        ['Setup.md'],
        `Order B (${tag}): newly arrived Setup-iMac.md leaves list`
      );

      setIdenticalCopyQuietMs(25);
      try {
        const rec1 = await reconcileSyncArchive(dir, { autoMerge: true, cleanCache: false, force: true });
        if (tag === 'identical') {
          assert.deepEqual(rec1.conflicts, [], 'Order B (identical): hidden from conflicts');
          assert.equal(
            await fs.stat(path.join(dir, 'memory', 'notes', 'Setup-iMac.md')).then(() => true, () => false),
            true,
            'Order B (identical): waits during quiet hold'
          );
          await new Promise((r) => setTimeout(r, 40));
          await reconcileSyncArchive(dir, { autoMerge: true, cleanCache: false, force: true });
          assert.equal(
            await fs.stat(path.join(dir, 'memory', 'notes', 'Setup-iMac.md')).then(() => true, () => false),
            false,
            'Order B (identical): retired to .trash after quiet hold'
          );
        } else {
          assert.deepEqual(
            rec1.conflicts.map((c) => c.otherRelPath),
            ['memory/notes/Setup-iMac.md'],
            'Order B (partly-shared): offered as conflict copy'
          );
        }
      } finally {
        setIdenticalCopyQuietMs(null);
      }
      await srv.close();
      srv = null;
      closeNoteIndex(dir);
    }

    // Order C: Both Setup.md and Setup-iMac.md arrive together in the same arrival (neither listed yet).
    for (const [tag, copyText] of [['identical', bodyBase], ['partly-shared', bodyExtra]]) {
      const dir = path.join(root, `same-arrival-${tag}`);
      await ensureArchiveLayout(dir);
      await atomicWriteFile(path.join(dir, 'memory', 'notes', 'Setup.md'), bodyBase, 'utf8');
      await atomicWriteFile(path.join(dir, 'memory', 'notes', 'Setup-iMac.md'), copyText, 'utf8');

      srv = await startServer({ archiveDir: dir, port: 0 });
      const listRes = await fetch(`http://${srv.host}:${srv.port}/api/notes/list?sync=1`, {
        headers: { 'X-Alexandria-Token': srv.token },
      });
      assert.deepEqual(
        (await listRes.json()).notes.map((n) => n.path),
        ['Setup.md'],
        `Order C (${tag}): naming rule classifies Setup-iMac.md as copy when both arrive together`
      );

      setIdenticalCopyQuietMs(25);
      try {
        const rec1 = await reconcileSyncArchive(dir, { autoMerge: true, cleanCache: false, force: true });
        if (tag === 'identical') {
          assert.deepEqual(rec1.conflicts, [], 'Order C (identical): hidden from conflicts');
          await new Promise((r) => setTimeout(r, 40));
          await reconcileSyncArchive(dir, { autoMerge: true, cleanCache: false, force: true });
          assert.equal(
            await fs.stat(path.join(dir, 'memory', 'notes', 'Setup-iMac.md')).then(() => true, () => false),
            false,
            'Order C (identical): retired after quiet hold'
          );
        } else {
          assert.deepEqual(
            rec1.conflicts.map((c) => c.otherRelPath),
            ['memory/notes/Setup-iMac.md'],
            'Order C (partly-shared): offered as conflict copy'
          );
        }
      } finally {
        setIdenticalCopyQuietMs(null);
      }
      await srv.close();
      srv = null;
      closeNoteIndex(dir);
    }
  });

  await check('manuscript chapters keep custom-ending files unless peer is known, and never hide listed chapters', async () => {
    const dir = path.join(root, 'ms-archive');
    await ensureArchiveLayout(dir);
    const msDir = path.join(dir, 'manuscripts', 'ms-salt');
    await fs.mkdir(path.join(msDir, 'plans'), { recursive: true });
    await atomicWriteJson(path.join(msDir, 'manuscript.json'), {
      id: 'ms-salt',
      title: 'Salt',
      kind: 'novel',
      chapters: [
        { id: 'ms-salt/01', n: 1, title: 'Quay', file: '01-quay.md' },
        { id: 'ms-salt/02', n: 2, title: 'Water', file: '02-water.md' },
        // Listed in manuscript.json -> NEVER a conflict even when peer HOME-PC is known
        { id: 'ms-salt/03', n: 3, title: 'Notes on PC', file: '02-water-HOME-PC.md' },
      ],
    });
    // Without a MACBOOK or DRAFT/FINAL/etc. peer, none of these custom endings are conflicts in manuscripts
    const nonConflicts = [
      ['Essay.md', 'Essay-DRAFT.md'],
      ['Henry.md', 'Henry-VIII.md'],
      ['Plan.md', 'Plan-OLD.md'],
      ['Notes.md', 'Notes-FINAL.md'],
      ['Chapter.md', 'Chapter-ONE.md'],
      ['Work.md', 'Work-TODO.md'],
      ['Letter.md', 'Letter-MOM.md'],
      ['Trip.md', 'Trip-NYC.md'],
      ['Draft.md', 'Draft-V2.md'],
      ['01-quay.md', '01-quay-MACBOOK.md'],
    ];
    for (const [a, b] of nonConflicts) {
      await atomicWriteFile(path.join(msDir, a), `Base text for ${a}.\n`, 'utf8');
      await atomicWriteFile(path.join(msDir, b), `Distinct text for ${b}.\n`, 'utf8');
    }
    await atomicWriteFile(path.join(msDir, '02-water.md'), 'Chapter 2 text.\n', 'utf8');
    await atomicWriteFile(path.join(msDir, '02-water-HOME-PC.md'), 'Listed chapter 3.\n', 'utf8');
    await atomicWriteFile(path.join(msDir, '01-quay-Elenas-MacBook-Pro.md'), 'Mac chapter 1 conflict.\n', 'utf8');
    await atomicWriteFile(path.join(msDir, '01-quay-DESKTOP-9K2AB1C.md'), 'Windows maker conflict.\n', 'utf8');

    // Before peers are added: only named Mac and fixed-length Windows DESKTOP-XXXXXXX are conflicts
    const firstPass = await reconcileSyncArchive(dir, { autoMerge: true, cleanCache: false, force: true });
    assert.deepEqual(
      firstPass.conflicts.map((c) => c.otherRelPath).sort(),
      [
        'manuscripts/ms-salt/01-quay-DESKTOP-9K2AB1C.md',
        'manuscripts/ms-salt/01-quay-Elenas-MacBook-Pro.md',
      ]
    );

    // Add known peer MACBOOK (via peers) and HOME-PC (via history/days snapshot)
    await fs.mkdir(path.join(dir, '.alexandria', 'peers'), { recursive: true });
    await atomicWriteJson(path.join(dir, '.alexandria', 'peers', 'MACBOOK-777-def.json'), {
      instanceId: 'MACBOOK-777-def',
      machineId: 'MACBOOK',
      pid: 777,
      startedAt: new Date().toISOString(),
      heartbeatAt: new Date().toISOString(),
    });
    await fs.mkdir(path.join(dir, 'history', 'days'), { recursive: true });
    await atomicWriteJson(path.join(dir, 'history', 'days', '2026-12-20-home-pc.json'), {
      id: '2026-12-20-home-pc',
      at: '2026-12-20T12:00:00.000Z',
      machineTag: 'home-pc',
      files: [],
    });
    await atomicWriteFile(path.join(msDir, 'plans', '01-quay.md'), 'PC plan.\n', 'utf8');
    await atomicWriteFile(path.join(msDir, 'plans', '01-quay-HOME-PC.md'), 'Other PC plan.\n', 'utf8');
    await atomicWriteJson(path.join(dir, 'state.json'), { theme: 'proof', _rev: { theme: { seq: 10, at: 1000 } } });
    await atomicWriteJson(path.join(dir, 'state-HOME-PC.json'), { light: 'night', _rev: { light: { seq: 11, at: 2000 } } });

    const secondPass = await reconcileSyncArchive(dir, { autoMerge: true, cleanCache: false, force: true });
    assert.deepEqual(
      secondPass.conflicts.map((c) => c.otherRelPath).sort(),
      [
        'manuscripts/ms-salt/01-quay-DESKTOP-9K2AB1C.md',
        'manuscripts/ms-salt/01-quay-Elenas-MacBook-Pro.md',
        'manuscripts/ms-salt/01-quay-MACBOOK.md',
        'manuscripts/ms-salt/plans/01-quay-HOME-PC.md',
      ]
    );
    // Listed chapter 02-water-HOME-PC.md stayed untouched; state-HOME-PC.json auto-merged cleanly
    const mergedState = JSON.parse(await fs.readFile(path.join(dir, 'state.json'), 'utf8'));
    assert.equal(mergedState.theme, 'proof');
    assert.equal(mergedState.light, 'night');
  });
} finally {
  if (srv) await srv.close();
  await fs.rm(root, { recursive: true, force: true, maxRetries: 5 }).catch(() => {});
}

if (failed > 0) process.exit(1);
console.log('ALL PASSED');
