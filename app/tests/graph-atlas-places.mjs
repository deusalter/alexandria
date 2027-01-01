#!/usr/bin/env node
// Tests for GET/PUT /api/graph/places?graph=atlas (`.alexandria/graph/atlas-places.json` cache,
// finite-number validation, 4 MB cap, pruning gone ids/lands on GET) and `state.json` key `atlas`
// (`{ moved, colours, shut }`) following folder renames.
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { ensureArchiveLayout, closeArchiveIndex } from '../server/archive.mjs';
import { startServer } from '../server/index.mjs';
import { renameAtlasEntries } from '../server/graph-places.mjs';
import { importEpubBuffer } from '../server/import/epub.mjs';
import { moveNoteOrFolder, trashPath } from '../server/notes/store.mjs';
import { getState, putState } from '../server/writes.mjs';
import { createSampleEpub } from './ui-harness.mjs';

let failed = 0;
async function check(name, fn) {
  try {
    await fn();
    console.log(`PASS: ${name}`);
  } catch (err) {
    failed += 1;
    const msg = err && err.message ? err.message.replace(/\s+/g, ' ').trim() : String(err);
    console.log(`FAIL: ${name} — ${msg}`);
  }
}

// 1. Pure rekey helper covers exact match, nested subfolders, sibling prefix safety, and object/array shut.
await check('renameAtlasEntries rekeys moved, colours, and shut (object or array) without hitting sibling prefixes', async () => {
  const before = {
    moved: {
      Academy: [10, 20],
      'Academy/Geology': [30, 40],
      'Academy/Geology/Strata': [50, 60],
      AcademyClub: [70, 80],
      Harbor: [-15, 25],
    },
    colours: {
      Academy: '#4f6d5a',
      'Academy/Geology': '#8a5d42',
    },
    shut: {
      'Academy/Geology': true,
      Harbor: true,
    },
  };
  const { value: after, changed } = renameAtlasEntries(before, 'Academy', 'College');
  assert.equal(changed, true);
  assert.deepEqual(after.moved, {
    College: [10, 20],
    'College/Geology': [30, 40],
    'College/Geology/Strata': [50, 60],
    AcademyClub: [70, 80],
    Harbor: [-15, 25],
  });
  assert.deepEqual(after.colours, {
    College: '#4f6d5a',
    'College/Geology': '#8a5d42',
  });
  assert.deepEqual(after.shut, {
    'College/Geology': true,
    Harbor: true,
  });

  // Array-form `shut` also rekeys cleanly
  const arrBefore = { moved: {}, colours: {}, shut: ['Academy', 'Academy/Geology', 'AcademyClub'] };
  const arrRes = renameAtlasEntries(arrBefore, 'Academy', 'College');
  assert.equal(arrRes.changed, true);
  assert.deepEqual(arrRes.value.shut, ['College', 'College/Geology', 'AcademyClub']);

  // Unrelated folder rename is a no-op
  const noop = renameAtlasEntries(before, 'Unrelated', 'Elsewhere');
  assert.equal(noop.changed, false);
  assert.equal(noop.value, before);
});

// 2. End-to-end HTTP GET/PUT /api/graph/places?graph=atlas + validation + 4 MB cap + pruning + rename follow.
await check('GET/PUT /api/graph/places?graph=atlas validates, caches atomically, prunes gone ids, and follows renames', async () => {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'alex-atlas-places-'));
  let srv = null;
  try {
    await ensureArchiveLayout(dir);

    const noteRoot = path.join(dir, 'memory', 'notes');
    await fs.mkdir(path.join(noteRoot, 'Quarry', 'Samples'), { recursive: true });
    await fs.mkdir(path.join(noteRoot, 'Harbor'), { recursive: true });
    await fs.mkdir(path.join(noteRoot, 'TempNotes'), { recursive: true });
    await fs.writeFile(path.join(noteRoot, 'Quarry', 'ridge.md'), '# Ridge\n\nSlate ledge.\n', 'utf8');
    await fs.writeFile(path.join(noteRoot, 'Quarry', 'Samples', 'chalk.md'), '# Chalk\n\nWhite stone.\n', 'utf8');
    await fs.writeFile(path.join(noteRoot, 'Harbor', 'jetty.md'), '# Jetty\n\nLow tide.\n', 'utf8');
    await fs.writeFile(path.join(noteRoot, 'TempNotes', 'ephemeral.md'), '# Ephemeral\n\nWill be trashed.\n', 'utf8');

    const epubBuf = createSampleEpub({
      title: 'Tidal Tables',
      author: 'Maren Finch',
      chapters: [{ title: 'Springs', body: ['Spring tides crest above the quay wall.'] }],
    });
    const imported = await importEpubBuffer(dir, epubBuf, 'tidal-tables.epub');
    const workId = imported.work.id;

    srv = await startServer({ archiveDir: dir, port: 0, host: '127.0.0.1' });
    const base = `http://127.0.0.1:${srv.port}`;
    const headers = { 'X-Alexandria-Token': srv.token, 'Content-Type': 'application/json' };

    // 2a. 204 when no cache exists yet
    const emptyRes = await fetch(`${base}/api/graph/places?graph=atlas`, { headers });
    assert.equal(emptyRes.status, 204, 'missing places cache must return 204');

    // 2b. Invalid graph name -> 400
    const badGraph = await fetch(`${base}/api/graph/places?graph=../evil`, { headers });
    assert.equal(badGraph.status, 400);

    // 2c. Non-finite / malformed coordinates -> 400
    for (const badBody of [
      { nodes: { 'note:Harbor/jetty.md': [1, null] }, lands: {}, view: null },
      { nodes: { 'note:Harbor/jetty.md': [1, '2'] }, lands: {}, view: null },
      { nodes: { 'note:Harbor/jetty.md': [1] }, lands: {}, view: null },
      { nodes: {}, lands: { Harbor: [1, 2, 'yes'] }, view: null },
      { nodes: {}, lands: { Harbor: [1, null, true] }, view: null },
      { nodes: {}, lands: {}, view: { x: 0, y: null, k: 1 } },
      [],
    ]) {
      const r = await fetch(`${base}/api/graph/places?graph=atlas`, {
        method: 'PUT',
        headers,
        body: JSON.stringify(badBody),
      });
      assert.equal(r.status, 400, `malformed payload should return 400: ${JSON.stringify(badBody)}`);
    }

    // 2d. > 4 MB body -> 413
    const huge = `{"nodes":{"a":[0,0]},"pad":"${'x'.repeat(4 * 1024 * 1024 + 128)}"}`;
    const overRes = await fetch(`${base}/api/graph/places?graph=atlas`, {
      method: 'PUT',
      headers,
      body: huge,
    });
    assert.equal(overRes.status, 413, 'payload over 4 MB must return 413');

    // 2e. Valid PUT writes `.alexandria/graph/atlas-places.json` atomically and GET returns it
    const badHues = await fetch(`${base}/api/graph/places?graph=atlas`, {
      method: 'PUT',
      headers,
      body: JSON.stringify({ nodes: {}, lands: {}, hues: { proof: { Quarry: 123 } } }),
    });
    assert.equal(badHues.status, 400, 'non-string hue family must be rejected with 400');

    const payload = {
      nodes: {
        'note:Quarry/ridge.md': [12.5, -4.25],
        'note:Quarry/Samples/chalk.md': [18.0, -2.5],
        'note:Harbor/jetty.md': [-40, 15],
        'note:TempNotes/ephemeral.md': [99, 99],
        [workId]: [0, 0],
        'note:Ghost/never-existed.md': [500, 500],
      },
      lands: {
        Quarry: [14, -3, true],
        'Quarry/Samples': [18, -2, false],
        Harbor: [-40, 15, false],
        TempNotes: [99, 99, true],
        Books: [0, 0, false],
        Ghost: [500, 500, false],
      },
      view: { x: 4.5, y: -1.25, k: 1.4 },
      tidied: true,
      hues: {
        proof: {
          Quarry: 'indigo',
          Harbor: 'gold',
          TempNotes: 'teal',
          Ghost: 'rose',
        },
      },
    };
    const putRes = await fetch(`${base}/api/graph/places?graph=atlas`, {
      method: 'PUT',
      headers,
      body: JSON.stringify(payload),
    });
    assert.equal(putRes.status, 200);

    // Cache file exists at `.alexandria/graph/atlas-places.json`
    const cacheFile = path.join(dir, '.alexandria', 'graph', 'atlas-places.json');
    const onDisk = JSON.parse(await fs.readFile(cacheFile, 'utf8'));
    assert.deepEqual(onDisk.view, { x: 4.5, y: -1.25, k: 1.4 });

    // First GET prunes nonexistent Ghost node & land while keeping live entries
    const get1 = await fetch(`${base}/api/graph/places?graph=atlas`, { headers });
    assert.equal(get1.status, 200);
    const body1 = await get1.json();
    assert.equal(body1.nodes['note:Ghost/never-existed.md'], undefined, 'nonexistent node must fall out on GET');
    assert.equal(body1.lands.Ghost, undefined, 'nonexistent land must fall out on GET');
    assert.deepEqual(body1.nodes['note:TempNotes/ephemeral.md'], [99, 99]);
    assert.deepEqual(body1.nodes[workId], [0, 0]);
    assert.deepEqual(body1.lands.Quarry, [14, -3, true]);
    assert.deepEqual(body1.lands.Books, [0, 0, false]);
    assert.deepEqual(body1.view, { x: 4.5, y: -1.25, k: 1.4 });
    assert.equal(body1.tidied, true);
    assert.equal(body1.hues?.proof?.Ghost, undefined, 'nonexistent land hue must fall out on GET');
    assert.equal(body1.hues?.proof?.Quarry, 'indigo');

    // 2f. Trash TempNotes/ephemeral.md -> both the note id and its now-empty folder fall out on next GET
    await trashPath(dir, 'TempNotes/ephemeral.md');
    const get2 = await fetch(`${base}/api/graph/places?graph=atlas`, { headers });
    assert.equal(get2.status, 200);
    const body2 = await get2.json();
    assert.equal(body2.nodes['note:TempNotes/ephemeral.md'], undefined, 'trashed note must fall out on next GET');
    assert.equal(body2.lands.TempNotes, undefined, 'emptied folder land must fall out on next GET');
    assert.equal(body2.hues?.proof?.TempNotes, undefined, 'emptied folder hue must fall out on next GET');
    assert.deepEqual(body2.nodes['note:Harbor/jetty.md'], [-40, 15]);

    // 2g. Save manual overrides in state.json under key `atlas`, then rename `Quarry` -> `Limestone` via POST /api/notes/move
    const atlasState = {
      moved: {
        Quarry: [14, -3],
        'Quarry/Samples': [18, -2],
        Harbor: [-40, 15],
      },
      colours: {
        Quarry: '#5b7265',
        'Quarry/Samples': '#8c6d46',
      },
      shut: {
        'Quarry/Samples': true,
      },
    };
    const putStRes = await fetch(`${base}/api/state`, {
      method: 'PUT',
      headers,
      body: JSON.stringify({ key: 'atlas', value: atlasState }),
    });
    assert.equal(putStRes.status, 200);

    const moveRes = await fetch(`${base}/api/notes/move`, {
      method: 'POST',
      headers,
      body: JSON.stringify({ from: 'Quarry', to: 'Limestone' }),
    });
    assert.equal(moveRes.status, 200);

    const { state: afterState } = await getState(dir);
    assert.deepEqual(afterState.atlas, {
      moved: {
        Harbor: [-40, 15],
        Limestone: [14, -3],
        'Limestone/Samples': [18, -2],
      },
      colours: {
        Limestone: '#5b7265',
        'Limestone/Samples': '#8c6d46',
      },
      shut: {
        'Limestone/Samples': true,
      },
    });

    // Cached places also followed the rename so Limestone & Limestone/Samples stay put
    const get3 = await fetch(`${base}/api/graph/places?graph=atlas`, { headers });
    assert.equal(get3.status, 200);
    const body3 = await get3.json();
    assert.deepEqual(body3.lands.Limestone, [14, -3, true]);
    assert.deepEqual(body3.lands['Limestone/Samples'], [18, -2, false]);
    assert.deepEqual(body3.nodes['note:Limestone/ridge.md'], [12.5, -4.25]);
    assert.deepEqual(body3.nodes['note:Limestone/Samples/chalk.md'], [18.0, -2.5]);
    assert.equal(body3.lands.Quarry, undefined);
    assert.equal(body3.tidied, true, 'tidied flag must survive folder rename');
    assert.equal(body3.hues?.proof?.Limestone, 'indigo', 'cached land hue must follow folder rename');
    assert.equal(body3.hues?.proof?.Quarry, undefined);

    // 2h. Direct moveNoteOrFolder rename (`Limestone/Samples` -> `Harbor/Samples`) also moves nested state.json entry
    await moveNoteOrFolder(dir, 'Limestone/Samples', 'Harbor/Samples');
    const { state: afterDirect } = await getState(dir);
    assert.deepEqual(afterDirect.atlas.moved['Harbor/Samples'], [18, -2]);
    assert.equal(afterDirect.atlas.moved['Limestone/Samples'], undefined);
    assert.equal(afterDirect.atlas.colours['Harbor/Samples'], '#8c6d46');
    assert.equal(afterDirect.atlas.shut['Harbor/Samples'], true);
    assert.equal(afterDirect.atlas.shut['Limestone/Samples'], undefined);
  } finally {
    if (srv) await srv.close().catch(() => {});
    try { closeArchiveIndex(dir); } catch {}
    await fs.rm(dir, { recursive: true, force: true }).catch(() => {});
  }
});

if (failed > 0) {
  console.log(`\n${failed} check(s) failed.`);
  process.exit(1);
}
console.log('\nAll graph-atlas-places checks passed.');
