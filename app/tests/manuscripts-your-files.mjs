#!/usr/bin/env node
// A file of yours among the chapters stays where it is, with its words, whatever chapter comes back.
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { ensureArchiveLayout } from '../server/archive.mjs';
import { captureArchiveSnapshot, restorePageVersion } from '../server/history/engine.mjs';
import { getDraft, restoreVersion, saveDraft } from '../server/manuscripts/draft.mjs';
import { createNamedVersion } from '../server/manuscripts/versions.mjs';
import { createManuscript } from '../server/writes.mjs';

let failed = 0;
async function check(name, fn) {
  try {
    await fn();
    console.log(`PASS: ${name}`);
  } catch (err) {
    failed += 1;
    console.log(`FAIL: ${name} — ${String(err?.message || err).replace(/\s+/g, ' ').trim().slice(0, 400)}`);
  }
}

const root = await fs.mkdtemp(path.join(os.tmpdir(), 'alexandria-your-files-'));
const YOURS = 'My own notes.\n';
let made = 0;
/** A draft with two chapters, and a version of it from the time when the second one was in the file `second`. */
async function draft({ second = '02-toll.md', titled = 'Toll House', text = 'The toll.\n' } = {}) {
  const dir = path.join(root, String((made += 1)));
  await ensureArchiveLayout(dir);
  const { manuscript: { id } } = await createManuscript(dir, { title: 'Roads' });
  const at = path.join(dir, 'manuscripts', id);
  const d = {
    dir, id,
    read: (file) => fs.readFile(path.join(at, file), 'utf8').catch(() => null),
    put: (file, text) => fs.writeFile(path.join(at, file), text),
    remove: (file) => fs.unlink(path.join(at, file)),
    files: async () => (await fs.readdir(at)).filter((f) => f.endsWith('.md')).sort(),
    async save(order, texts = {}) {
      const { texts: seen } = await getDraft(dir, id);
      return saveDraft(dir, id, {
        base: Object.fromEntries(Object.entries(seen).map(([k, v]) => [k, v.rev])),
        order: order.map(([n, title]) => ({ n, title })),
        texts: Object.fromEntries(Object.entries(texts).map(([n, t]) => [`0${n}`, t])),
      });
    },
    chapter: async (n) => {
      const c = JSON.parse(await d.read('manuscript.json')).chapters.find((x) => x.n === n);
      return { file: c.file, text: await d.read(c.file) };
    },
  };
  await d.save([[1, 'One'], [2, 'Toll']], { 1: 'First.\n', 2: text });
  // The title says one name and the file has another, as with a file from elsewhere.
  const meta = JSON.parse(await d.read('manuscript.json'));
  await fs.rename(path.join(at, '02-toll.md'), path.join(at, second));
  Object.assign(meta.chapters[1], { file: second, title: titled });
  await d.put('manuscript.json', JSON.stringify(meta));
  d.version = (await createNamedVersion(dir, id, { name: 'Kept' })).version.id;
  return d;
}

try {
  await check('a removed chapter comes back from a version beside a file of yours that has the name its title gives', async () => {
    for (const second of ['02-toll.md', 'Epilogue.md']) {
      for (const body of [{ n: 2 }, {}]) {
        const d = await draft({ second });
        await d.save([[1, 'One']]);
        await d.put('02-toll-house.md', YOURS);
        await restoreVersion(d.dir, d.id, d.version, body);
        assert.equal(await d.read('02-toll-house.md'), YOURS, `${second} ${JSON.stringify(body)}`);
        assert.deepEqual(await d.chapter(2), { file: second, text: 'The toll.\n' });
      }
    }
  });

  await check('also when the name it had then is taken as well', async () => {
    const d = await draft({ second: 'Epilogue.md' });
    await d.save([[1, 'One']]);
    await d.put('02-toll-house.md', YOURS);
    await d.put('Epilogue.md', 'Mine too.\n');
    await restoreVersion(d.dir, d.id, d.version, { n: 2 });
    assert.deepEqual([await d.read('02-toll-house.md'), await d.read('Epilogue.md')], [YOURS, 'Mine too.\n']);
    assert.equal((await d.chapter(2)).text, 'The toll.\n');
  });

  await check('and your file is a chapter of the draft still, with a number of its own', async () => {
    for (const body of [{ n: 2 }, {}]) {
      const d = await draft();
      await d.save([[1, 'One']]);
      await d.put('02-toll-house.md', YOURS);
      const shown = ({ manuscript, texts }) => manuscript.chapters.map((c) => [c.n, c.title, texts[`0${c.n}`].text]);
      assert.deepEqual(shown(await getDraft(d.dir, d.id)), [[1, 'One', 'First.\n'], [2, 'Toll House', YOURS]]);
      const after = [[1, 'One', 'First.\n'], [2, 'Toll House', 'The toll.\n'], [3, 'Toll House', YOURS]];
      assert.deepEqual(shown(await restoreVersion(d.dir, d.id, d.version, body)), after);
      await d.save([[1, 'One'], [2, 'Toll House'], [3, 'Toll House']], { 3: 'My own notes, and more.\n' });
      assert.deepEqual(shown(await getDraft(d.dir, d.id)), [...after.slice(0, 2), [3, 'Toll House', 'My own notes, and more.\n']]);
      const { manuscript } = await d.save([[1, 'One'], [2, 'Toll House'], [3, 'Toll House'], [4, 'New']], { 4: 'New.\n' }).then(() => getDraft(d.dir, d.id));
      assert.equal(manuscript.chapters.length, 4);
      assert.deepEqual(await d.files(), ['01-one.md', '02-toll-house.md', '03-toll-house.md', '04-new.md']);
    }
  });

  // What the Studio shows: [number, words] of every chapter.
  const words = async (d) => { const { manuscript, texts } = await getDraft(d.dir, d.id); return manuscript.chapters.map((c) => [c.n, texts[`0${c.n}`].text.trim()]); };
  /** No two chapters are in one file, and each has the words in it that are shown. */
  const eachInItsOwn = async (d) => {
    const { chapters } = JSON.parse(await d.read('manuscript.json'));
    assert.equal(new Set(chapters.map((c) => c.file.toLowerCase())).size, chapters.length, chapters.map((c) => c.file).join(', '));
  };

  await check('every file of yours that the draft showed is shown afterwards, also when several begin with the number', async () => {
    for (const names of [['02-alpha.md', '02-toll-house.md'], ['02-toll.md', '02-toll-house.md'], ['0002-notes.md', 'epilogue.md']]) {
      for (const body of [{ n: 2 }, {}]) {
        const d = await draft();
        await d.save([[1, 'One']]);
        for (const name of names) await d.put(name, `In ${name}.\n`);
        const before = (await words(d)).map((c) => c[1]).slice(1).sort();
        assert.equal(before.length, 2, names.join());
        await restoreVersion(d.dir, d.id, d.version, body);
        const after = await words(d);
        assert.deepEqual(after.slice(0, 2), [[1, 'First.'], [2, 'The toll.']]);
        assert.deepEqual(after.slice(2).map((c) => c[1]).sort(), before, names.join());
        assert.equal(new Set(after.map((c) => c[0])).size, 4);
        await eachInItsOwn(d);
      }
    }
  });

  await check('also when one page of it comes back from an earlier day', async () => {
    const d = await draft();
    const day = await captureArchiveSnapshot(d.dir, { auto: true, day: '2026-12-01', now: Date.parse('2026-12-01T10:00:00Z'), machineTag: 'm-one' });
    await d.save([[1, 'One']]);
    await d.put('02-notes.md', YOURS);
    assert.deepEqual(await words(d), [[1, 'First.'], [2, YOURS.trim()]]);
    await restorePageVersion(d.dir, { relPath: `manuscripts/${d.id}/02-toll.md`, versionId: `snap:${day.id}` });
    assert.deepEqual(await words(d), [[1, 'First.'], [2, 'The toll.'], [3, YOURS.trim()]]);
  });

  await check('also when a window that has not heard of one of them saves', async () => {
    const d = await draft();
    await d.save([[1, 'One']]);
    await d.put('02-notes.md', YOURS);
    const { texts: seen } = await getDraft(d.dir, d.id);
    await d.put('02-other.md', 'Mine too.\n');
    await saveDraft(d.dir, d.id, {
      base: { '01': seen['01'].rev, '02': seen['02'].rev },
      order: [{ n: 1, title: 'One' }, { n: 2, title: 'Notes' }],
      texts: { '02': 'My own notes, and more.\n' },
    });
    assert.deepEqual(await words(d), [[1, 'First.'], [2, 'My own notes, and more.'], [3, 'Mine too.']]);
    await eachInItsOwn(d);
  });

  await check('a chapter that you bring back never gets the file of another one', async () => {
    for (const texts of [{ 2: 'The toll.\n' }, {}]) {
      const d = await draft();
      await d.save([[1, 'One']]);
      await d.put('02-toll-house.md', YOURS);
      await restoreVersion(d.dir, d.id, d.version, { n: 2 });
      await d.put('03-toll-house.md', 'Mine too.\n');
      await d.save([[1, 'One'], [3, 'Toll House'], [4, 'Toll House']], { 4: 'The fourth.\n' });
      assert.equal((await d.chapter(3)).text, YOURS);
      await d.save([[1, 'One'], [2, 'Toll House'], [3, 'Toll House'], [4, 'Toll House']], texts);
      assert.deepEqual(await words(d), [[1, 'First.'], [2, 'The toll.'], [3, YOURS.trim()], [4, 'The fourth.']], JSON.stringify(texts));
      assert.equal(await d.read('03-toll-house.md'), 'Mine too.\n');
      await eachInItsOwn(d);
    }
  });

  await check('nor when both have the same words, or none', async () => {
    for (const same of ['The toll.\n', '']) {
      const d = await draft({ text: same });
      await d.save([[1, 'One']]);
      await d.put('02-toll-house.md', YOURS);
      await restoreVersion(d.dir, d.id, d.version, { n: 2 });
      await d.put('02-toll-house.md', same); // yours, chapter 3 now
      await restoreVersion(d.dir, d.id, d.version, { n: 2 });
      await eachInItsOwn(d);
      await d.save([[1, 'One'], [2, 'Toll House'], [3, 'Toll House']], { 2: 'Written anew.\n' });
      assert.deepEqual(await words(d), [[1, 'First.'], [2, 'Written anew.'], [3, same.trim()]]);
    }
  });

  await check('nor does yours make way when the version does not say which file the chapter had', async () => {
    const d = await draft();
    const file = path.join(d.dir, 'manuscripts', d.id, 'versions', `${d.version}.json`);
    const kept = JSON.parse(await fs.readFile(file, 'utf8'));
    for (const e of kept.entries || kept.chapters) delete e.file;
    await fs.writeFile(file, JSON.stringify(kept));
    await d.save([[1, 'One']]);
    await d.put('02-toll-house.md', YOURS);
    await restoreVersion(d.dir, d.id, d.version, { n: 2 });
    assert.equal(await d.read('02-toll-house.md'), YOURS);
    assert.deepEqual(await words(d), [[1, 'First.'], [2, 'The toll.'], [3, YOURS.trim()]]);
  });

  await check('another version of a chapter, from Obsidian or another computer, is beside it again when the chapter comes back, and no chapter too', async () => {
    const back = {
      'a version of it': (d) => restoreVersion(d.dir, d.id, d.version, { n: 2 }),
      'a version of the whole': (d) => restoreVersion(d.dir, d.id, d.version, {}),
      // Taken back in the Studio, which has not loaded the draft again in between.
      'Undo in the Studio': async (d) => saveDraft(d.dir, d.id, { base: { '01': (await getDraft(d.dir, d.id)).texts['01'].rev }, order: [{ n: 1, title: 'One' }, { n: 2, title: 'Toll' }], texts: { '02': 'The toll.\n' } }),
    };
    for (const copy of ['02-toll (from Obsidian 2025-03-01).md', '02-toll 2.md']) {
      for (const [how, comes] of Object.entries(back)) {
        if (how.startsWith('Undo') && copy.endsWith(' 2.md')) continue; // that one had its number meanwhile: the Studio is told so
        for (const yours of [false, true]) {
          const d = await draft({ titled: 'Toll' }), what = [copy, how, yours].join(', ');
          await d.put(copy, 'Theirs.\n');
          await d.save([[1, 'One']]);
          assert.deepEqual((await words(d)).map(([, text]) => text), ['First.', 'Theirs.'], what);
          if (yours) await d.put('epilogue.md', YOURS);
          await comes(d);
          assert.deepEqual((await words(d)).map(([, text]) => text), ['First.', 'The toll.', ...(yours ? [YOURS.trim()] : [])], what);
          assert.equal(await d.read(copy), 'Theirs.\n', what);
        }
      }
    }
  });

  await check('a chapter whose file is gone has the file with its number: its words are in the version made before', async () => {
    const d = await draft();
    await d.remove('02-toll.md');
    await d.put('02-toll-house.md', YOURS);
    await restoreVersion(d.dir, d.id, d.version, { n: 2 });
    assert.deepEqual(await d.chapter(2), { file: '02-toll-house.md', text: 'The toll.\n' });
    const trash = path.join(d.dir, '.trash');
    const kept = await Promise.all((await fs.readdir(trash)).map((x) => fs.readFile(path.join(trash, x), 'utf8').catch(() => '')));
    assert.ok(kept.includes(YOURS));
  });

  await check('where nothing is in the way the name is what the title says, and what a save has left behind is no file of yours', async () => {
    const d = await draft();
    await d.save([[1, 'One']]);
    await restoreVersion(d.dir, d.id, d.version, { n: 2 });
    assert.deepEqual(await d.files(), ['01-one.md', '02-toll-house.md']);
    const e = await draft();
    await e.save([[1, 'One']]);
    await e.put('02-toll-house.md', 'The toll.\n'); // the restore wrote it and was interrupted
    await restoreVersion(e.dir, e.id, e.version, { n: 2 });
    assert.deepEqual(await e.files(), ['01-one.md', '02-toll-house.md']);
  });
} finally {
  await fs.rm(root, { recursive: true, force: true }).catch(() => {});
}
console.log(`failed: ${failed}`);
if (failed) process.exit(1);
