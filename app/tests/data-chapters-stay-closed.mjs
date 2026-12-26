#!/usr/bin/env node
// What agents may not read of a draft stays closed when an earlier day or page of it comes back: what was closed that day, and
// what is closed now, whatever numbers the chapters have by then. Nothing else is closed by it.
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';

import { ensureArchiveLayout } from '../server/archive.mjs';
import { resolveCheck, runCheck } from '../server/check/index.mjs';
import { captureArchiveSnapshot, listPageHistory, restorePageVersion } from '../server/history/engine.mjs';
import { recoverInterruptedHistoryRestore, restoreArchiveToDaySafe } from '../server/history/restore.mjs';
import { closeArchiveIndex } from '../server/index-db.mjs';
import { getDraft, keepNumbersFor } from '../server/manuscripts/draft.mjs';
import { getExclusions, loadArchiveExclusionMap, matchExclusion, setAllowance, setExclusion } from '../server/memory/privacy.mjs';
import { closeAllNoteIndexes } from '../server/notes/index-db.mjs';

const root = await fs.mkdtemp(path.join(os.tmpdir(), 'alexandria-chapters-stay-closed-')), ID = 'ms-tide', dirs = [];
let failed = 0;
async function check(name, fn) {
  try {
    await fn();
    console.log(`ok   ${name}`);
  } catch (err) {
    failed += 1;
    console.log(`FAIL ${name} — ${String(err?.message || err).replace(/\s+/g, ' ').trim()}`);
  }
}

// The names that a list says when its chapters got other numbers: Harbour was the first, Letter the second.
const own1 = { Harbour: '01', Letter: '02', Dawn: 'c-dawn' };

/** A draft with these chapters, `{ 'Title': n }`. */
async function begin(chapters = { Harbour: 1, Letter: 2 }) {
  const own = path.join(root, String(dirs.length + 1)), dir = path.join(own, 'manuscripts', ID);
  dirs.push(own);
  await ensureArchiveLayout(own);
  await fs.mkdir(dir, { recursive: true });
  const fileOf = (title, n) => `${String(n).padStart(2, '0')}-${title.toLowerCase()}.md`;
  const a = {
    own,
    dir,
    write: (file, words) => fs.writeFile(path.join(dir, file), words),
    async list(of, more = {}) {
      const all = Object.entries(of).map(([title, n]) => ({ id: `${ID}/${String(n).padStart(2, '0')}`, manuscriptId: ID, n, title, file: fileOf(title, n), words: 4, ...(more.ownNames && { own: own1[title] }) }));
      await a.write('manuscript.json', JSON.stringify({ id: ID, title: 'Tide', nextN: Math.max(...Object.values(of)) + 1, ...more, chapters: all }));
    },
    async put(of, more) {
      for (const [title, n] of Object.entries(of)) await a.write(fileOf(title, n), `The words of ${title}.\n`);
      await a.list(of, more);
    },
    close: (n, closed = true) => setExclusion(own, n ? `${ID}/${n}` : ID, closed, { label: 'It' }),
    async may() {
      const rules = await getExclusions(own), map = await loadArchiveExclusionMap(own), out = {};
      for (const c of (await getDraft(own, ID)).manuscript.chapters) out[c.file] = matchExclusion(rules, `${ID}/${String(c.n).padStart(2, '0')}`, { kind: 'chapter', manuscriptId: ID }, map) ? 'closed' : 'open';
      return out;
    },
    rules: async () => (await getExclusions(own)).items.map((x) => x.ref).sort(),
    day: async () => (await captureArchiveSnapshot(own, { name: 'kept', now: Date.now() })).id,
    back: (id, more) => restoreArchiveToDaySafe(own, id, more),
  };
  await a.put(chapters);
  return a;
}
const THEN = { '01-harbour.md': 'open', '02-letter.md': 'closed' };

try {
  await check('a chapter that was closed that day, and that you opened since', async () => {
    const a = await begin();
    await a.close('02');
    const day = await a.day();
    await a.close('02', false);
    await a.write('01-harbour.md', 'Other words.\n');
    await a.back(day);
    assert.deepEqual(await a.may(), THEN);
    assert.deepEqual(await a.rules(), [`${ID}/02`], 'and no more than that is closed');
  });

  await check('but one that you opened by itself, in a draft that is closed, stays open, as a note does', async () => {
    const a = await begin();
    await a.close('');
    const day = await a.day();
    await setAllowance(a.own, `${ID}/02`, true);
    await a.write('01-harbour.md', 'Other words.\n');
    await a.back(day);
    assert.deepEqual(await a.may(), { '01-harbour.md': 'closed', '02-letter.md': 'open' });
  });

  await check('a draft that was closed as a whole is so again, by the one rule', async () => {
    const a = await begin();
    await a.close('');
    const day = await a.day();
    await a.close('', false);
    await a.write('01-harbour.md', 'Other words.\n');
    await a.back(day);
    assert.deepEqual([await a.may(), await a.rules()], [{ '01-harbour.md': 'closed', '02-letter.md': 'closed' }, [ID]]);
  });

  await check('a chapter that came since, and is closed, stays when the day does not know it', async () => {
    const a = await begin(), day = await a.day();
    await a.put({ Harbour: 1, Letter: 2, Storm: 3 });
    await a.close('03');
    await a.write('01-harbour.md', 'Other words.\n');
    await a.back(day);
    assert.deepEqual(await a.may(), { '01-harbour.md': 'open', '02-letter.md': 'open', '03-storm.md': 'closed' });
    assert.deepEqual(await a.rules(), [`${ID}/03@gone`], 'the rule waits for its chapter');
  });

  await check('files of yours whose names say no number get others by going back, and none is open that was closed', async () => {
    const a = await begin(), day = await a.day();
    await a.write('Storm.md', 'The words of Storm.\n');
    await keepNumbersFor(a.own, `${ID}/03`); // as the server does before you close one
    await a.close('03');
    await a.write('Ebb.md', 'The words of Ebb.\n');
    assert.deepEqual([(await a.may())['Storm.md'], (await a.may())['Ebb.md']], ['closed', 'closed'], 'what came after one was closed is closed until you open it');
    await a.back(day);
    assert.equal((await a.may())['Storm.md'], 'closed');
  });

  await check('other numbers now: what was closed that day is closed, there and back again', async () => {
    const a = await begin();
    await a.close('02');
    const day = await a.day();
    await a.close('02', false);
    await fs.rm(path.join(a.dir, '01-harbour.md'));
    await fs.rm(path.join(a.dir, '02-letter.md'));
    await a.put({ Dawn: 1, Harbour: 2, Letter: 3 }, { ownNames: true });
    const { checkpointId } = await a.back(day);
    const there = await a.may();
    assert.deepEqual([there['01-harbour.md'], there['02-letter.md']], ['open', 'closed']);
    await a.back(checkpointId);
    const again = await a.may();
    assert.deepEqual([again['01-dawn.md'], again['02-harbour.md'], again['03-letter.md']], ['open', 'open', 'closed']);
  });

  await check('the list cannot be read any more: a file that stays keeps what closed it', async () => {
    const a = await begin();
    await a.close('02');
    const day = await a.day();
    const rules = path.join(a.own, 'privacy', 'exclusions.json'), said = JSON.parse(await fs.readFile(rules, 'utf8'));
    await fs.rm(path.join(a.dir, '01-harbour.md'));
    await fs.rm(path.join(a.dir, '02-letter.md'));
    await a.put({ Dawn: 1, Harbour: 2, Letter: 3 }, { ownNames: true });
    await fs.writeFile(rules, JSON.stringify({ ...said, items: said.items.map((x) => ({ ...x, ref: `${ID}/03`, own: '02' })) }));
    await a.write('manuscript.json', '{ "id": ');
    await a.back(day);
    assert.deepEqual(await a.may(), { '01-harbour.md': 'closed', '02-letter.md': 'closed', '03-letter.md': 'closed' });
  });

  await check('only the list of the chapters comes back, as a page of its own or by the check of the archive', async () => {
    for (const how of ['page', 'check']) {
      const a = await begin(), relPath = `manuscripts/${ID}/manuscript.json`, rules = path.join(a.own, 'privacy', 'exclusions.json');
      await a.close('02');
      await a.day();
      const said = JSON.parse(await fs.readFile(rules, 'utf8'));
      await fs.rm(path.join(a.dir, '01-harbour.md'));
      await fs.rm(path.join(a.dir, '02-letter.md'));
      await a.put({ Dawn: 1, Harbour: 2, Letter: 3 }, { ownNames: true });
      await fs.writeFile(rules, JSON.stringify({ ...said, items: said.items.map((x) => ({ ...x, ref: `${ID}/03`, own: '02' })) }));
      if (how === 'page') {
        const { versions } = await listPageHistory(a.own, { relPath });
        await restorePageVersion(a.own, { relPath, versionId: versions.find((x) => x.id.startsWith('snap:')).id });
      } else {
        await a.write('manuscript.json', '{ "id": ');
        const { items } = await runCheck(a.own, { retryMs: 0, synced: false }), item = items.find((x) => x.file === relPath);
        await resolveCheck(a.own, { ids: [item.id] });
      }
      assert.equal(JSON.parse(await fs.readFile(path.join(a.dir, 'manuscript.json'), 'utf8')).ownNames, undefined, `${how}: the list is not there`);
      assert.equal((await a.may())['03-letter.md'], 'closed', how);
      assert.ok(!(await a.rules()).includes(ID), `${how}: all of it is closed`);
    }
  });

  await check('it breaks off: nothing is open meanwhile, and at the next start it is as it was, or as that day', async () => {
    for (const [at, now] of [['staging', 'open'], ['mid-swap', 'open'], ['committed', 'closed']]) {
      const a = await begin();
      await a.close('02');
      const day = await a.day();
      await a.close('02', false);
      await a.write('01-harbour.md', 'Other words.\n');
      await a.write('02-letter.md', 'Other words, too.\n');
      await assert.rejects(a.back(day, { _faultAfter: at }), { code: 'SIMULATED_CRASH' });
      if (at !== 'staging') assert.equal((await a.may())['02-letter.md'], 'closed', `${at}: before the next start`);
      await recoverInterruptedHistoryRestore(a.own);
      assert.deepEqual(await a.may(), { '01-harbour.md': 'open', '02-letter.md': now }, at);
      assert.deepEqual(await a.rules(), now === 'open' ? [] : [`${ID}/02`], at);
    }
  });

  await check('what you allowed of all of the draft is allowed again afterwards', async () => {
    const a = await begin();
    await setExclusion(a.own, 'all:manuscripts', true);
    await setAllowance(a.own, ID, true);
    await a.close('02');
    const day = await a.day();
    await a.write('01-harbour.md', 'Other words.\n');
    await a.back(day);
    assert.deepEqual(await a.may(), THEN);
  });

  await check('an earlier page of a closed chapter, kept beside it, is closed before it is there', async () => {
    const a = await begin();
    await a.close('02');
    await a.day();
    for (const [file, was] of [['02-letter.md', 'closed']]) {
      const relPath = `manuscripts/${ID}/${file}`;
      await a.write(file, 'Other words.\n');
      const { versions } = await listPageHistory(a.own, { relPath }), v = versions.find((x) => x.id.startsWith('snap:'));
      const { createdPath } = await restorePageVersion(a.own, { relPath, versionId: v.id, mode: 'keep-both' });
      const may = await a.may();
      assert.equal(may[path.basename(createdPath)], was, createdPath);
      assert.equal(may[file], was, file);
    }
    await a.write('Another.md', 'One of yours.\n'); // and it stays so when others come
    assert.deepEqual(Object.entries(await a.may()).filter(([, x]) => x === 'open').map(([file]) => file), ['01-harbour.md']);
  });
} finally {
  closeAllNoteIndexes();
  for (const dir of dirs) await closeArchiveIndex(dir);
  await fs.rm(root, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 }).catch(() => {});
}
console.log(failed ? `${failed} failed` : 'all passed');
process.exit(failed ? 1 : 0);
