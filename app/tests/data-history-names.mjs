// The earlier days of a chapter under every name it had: also when it is no longer in the manuscript, and when you put its
// file there yourself. What its history lists is what is forgotten.
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { ensureArchiveLayout } from '../server/archive.mjs';
import { moveToTrash, resetAtomicFsHooks, setAtomicFsHooks } from '../server/fs-atomic.mjs';
import { captureArchiveSnapshot, findSoundVersions, forgetHistoryPaths, getPageVersionDetail, listPageHistory, pruneHistory, restorePageVersion } from '../server/history/engine.mjs';
import { getDraft, restoreVersion, saveDraft } from '../server/manuscripts/draft.mjs';
import { createNamedVersion } from '../server/manuscripts/versions.mjs';
import { createManuscript } from '../server/writes.mjs';

let failed = 0;
async function check(name, fn) {
  try {
    await fn();
    console.log('PASS: ' + name);
  } catch (err) {
    failed += 1;
    console.log(`FAIL: ${name}\n  ${err.stack}`);
  }
}

const root = await fs.mkdtemp(path.join(os.tmpdir(), 'alex-names-'));
async function archive(name) {
  const dir = path.join(root, name);
  await ensureArchiveLayout(dir);
  const { manuscript } = await createManuscript(dir, { title: 'The Salt Road' });
  const id = manuscript.id, at = path.join(dir, 'manuscripts', id);
  const a = {
    dir,
    id,
    at,
    rel: (file) => `manuscripts/${id}/${file}`,
    files: async () => (await fs.readdir(at)).filter((f) => f.endsWith('.md')).sort(),
    /** Saves as the Studio does: order: [[n, title]], texts: { n: words }. */
    async save(order, texts = {}) {
      const { texts: seen } = await getDraft(dir, id);
      return saveDraft(dir, id, {
        base: Object.fromEntries(Object.entries(seen).map(([k, v]) => [k, v.rev])),
        order: order.map(([n, title]) => ({ n, title })),
        texts: Object.fromEntries(Object.entries(texts).map(([n, t]) => ['0' + n, t])),
      });
    },
    day: (n) => captureArchiveSnapshot(dir, { auto: true, day: `2026-12-0${n}`, now: Date.parse(`2026-12-0${n}T10:00:00Z`), machineTag: 'm-one' }),
    /** The words of the third chapter: a file of yours that was in the way of the second. */
    yours: async () => (await getDraft(dir, id)).texts['03'].text,
    /** Brings one of its earlier versions back: `pick` says which. */
    async bringBack(file, pick) {
      const { versions } = await listPageHistory(dir, { relPath: a.rel(file) });
      const { id: versionId } = versions.find(pick);
      return restorePageVersion(dir, { relPath: a.rel(file), versionId });
    },
    forget: (file) => forgetHistoryPaths(dir, { relPath: a.rel(file) }),
    listed: async (file) => (await listPageHistory(dir, { relPath: a.rel(file) })).versions.filter((v) => v.source === 'snapshot').map((v) => v.day).sort(),
    // Every text that the days still hold.
    async held() {
      const out = [];
      for (const f of await fs.readdir(path.join(dir, 'history', 'objects'), { recursive: true, withFileTypes: true })) {
        if (f.isFile() && f.name.endsWith('.md')) out.push(await fs.readFile(path.join(f.parentPath, f.name), 'utf8'));
      }
      return out.sort();
    },
    // Every text in the trash.
    async trashed() {
      const names = await fs.readdir(path.join(dir, '.trash')).catch(() => []);
      return (await Promise.all(names.filter((f) => f.endsWith('.md')).map((f) => fs.readFile(path.join(dir, '.trash', f), 'utf8')))).sort();
    },
  };
  return a;
}
const DAYS = [1, 2, 3, 4].map((n) => `2026-12-0${n}`);

try {
  await check('a chapter that had three names and was removed: all its days are listed, and all are forgotten', async () => {
    for (const by of ['02-the-toll-house.md', '02-toll.md']) {
      const a = await archive('removed-' + by.slice(3, -3));
      await a.save([[1, 'Quay'], [2, 'Toll']], { 1: 'The quay.\n', 2: 'First wording.\n' });
      await a.day(1);
      await a.save([[1, 'Quay'], [2, 'Toll House']], { 2: 'Second wording.\n' });
      await a.day(2);
      await a.save([[1, 'Quay'], [2, 'The Toll House']], { 2: 'Third wording.\n' });
      await a.day(3);
      await a.save([[1, 'Quay']]);
      await a.day(4);
      assert.deepEqual(await a.files(), ['01-quay.md']);
      assert.deepEqual(await a.listed(by), DAYS.slice(0, 3));
      const res = await a.forget(by);
      assert.deepEqual([res.removedEntries, await a.held(), await a.listed(by)], [3, ['The quay.\n'], []]);
      assert.deepEqual(await a.listed('01-quay.md'), DAYS);
    }
  });

  await check('a file you added, renamed in the app before it was ever saved there: its day under the first name is its own', async () => {
    const a = await archive('by-hand');
    await a.save([[1, 'Quay']], { 1: 'The quay.\n' });
    await fs.writeFile(path.join(a.at, '02-by-hand.md'), 'Written by hand.\n');
    await a.day(1);
    await a.save([[1, 'Quay'], [2, 'The Weighbridge']]);
    await a.day(2);
    assert.deepEqual(await a.files(), ['01-quay.md', '02-the-weighbridge.md']);
    assert.deepEqual(await a.listed('02-the-weighbridge.md'), DAYS.slice(0, 2));
    // The day view asks by the name of that day.
    assert.deepEqual(await a.listed('02-by-hand.md'), DAYS.slice(0, 2));
    await a.forget('02-the-weighbridge.md');
    assert.deepEqual(await a.held(), ['The quay.\n']);
  });

  await check('another file of yours that has such a name later is not taken for the chapter', async () => {
    const a = await archive('own');
    await a.save([[1, 'Quay']], { 1: 'The quay.\n' });
    await fs.writeFile(path.join(a.at, '02-by-hand.md'), 'Written by hand.\n');
    await a.day(1);
    await a.save([[1, 'Quay'], [2, 'The Weighbridge']]);
    await fs.writeFile(path.join(a.at, '02-by-hand.md'), 'Something else of mine.\n');
    await a.day(2);
    await fs.unlink(path.join(a.at, '02-by-hand.md'));
    await a.day(3);
    await a.forget('02-the-weighbridge.md');
    assert.deepEqual(await a.held(), ['Something else of mine.\n', 'The quay.\n']);
  });

  await check('a removed chapter whose number another has now: each has its own days, and only those are forgotten', async () => {
    const a = await archive('number');
    await a.save([[1, 'Quay'], [2, 'Toll']], { 1: 'The quay.\n', 2: 'First wording.\n' });
    await a.day(1);
    await a.save([[1, 'Quay']]);
    await a.day(2);
    const meta = JSON.parse(await fs.readFile(path.join(a.at, 'manuscript.json'), 'utf8'));
    meta.chapters.push(null, { ...meta.chapters[0], id: 'x/02', n: 2, title: 'Other', file: '02-other.md' });
    await fs.writeFile(path.join(a.at, '02-other.md'), 'Another chapter.\n');
    await fs.writeFile(path.join(a.at, 'manuscript.json'), JSON.stringify(meta));
    await a.day(3);
    assert.deepEqual([await a.listed('02-toll.md'), await a.listed('02-other.md')], [DAYS.slice(0, 1), DAYS.slice(2, 3)]);
    await a.forget('02-other.md');
    assert.deepEqual(await a.held(), ['First wording.\n', 'The quay.\n']);
    await a.forget('02-toll.md');
    assert.deepEqual(await a.held(), ['The quay.\n']);
  });
  await check('a removed chapter that had two names, and whose number a file of yours has since: all of it is one page still', async () => {
    for (const by of ['02-toll-house.md', '02-toll.md']) {
      const a = await archive('reused-' + by.slice(3, -3));
      await a.save([[1, 'Quay'], [2, 'Toll']], { 1: 'The quay.\n', 2: 'First wording.\n' });
      await a.day(1);
      await a.save([[1, 'Quay'], [2, 'Toll House']], { 2: 'Second wording.\n' });
      await a.day(2);
      await a.save([[1, 'Quay']]);
      await a.day(3);
      await fs.writeFile(path.join(a.at, '02-other.md'), 'Another chapter.\n');
      await a.save([[1, 'Quay'], [2, 'Other']]);
      await a.day(4);
      assert.deepEqual([await a.listed(by), await a.listed('02-other.md')], [DAYS.slice(0, 2), DAYS.slice(3)]);
      await a.forget(by);
      assert.deepEqual([await a.held(), (await a.trashed()).filter((t) => /wording/.test(t))], [['Another chapter.\n', 'The quay.\n'], []]);
    }
  });

  await check('a file you added, renamed in the app and then removed: asked for by its first name it is all there', async () => {
    const a = await archive('by-hand-gone');
    await a.save([[1, 'Quay']], { 1: 'The quay.\n' });
    await fs.writeFile(path.join(a.at, '02-by-hand.md'), 'Written by hand.\n');
    await a.day(1);
    await a.save([[1, 'Quay'], [2, 'The Weighbridge']], { 2: 'Written on.\n' });
    await a.day(2);
    await a.save([[1, 'Quay']]);
    await a.day(3);
    assert.deepEqual([await a.listed('02-by-hand.md'), await a.listed('02-the-weighbridge.md')], [DAYS.slice(0, 2), DAYS.slice(0, 2)]);
    await a.forget('02-by-hand.md');
    assert.deepEqual([await a.held(), await a.trashed()], [['The quay.\n'], []]);
  });

  await check('a removed chapter asked for by its first name: the copies under a name it had between two days go too', async () => {
    const a = await archive('between');
    await a.save([[1, 'Quay'], [2, 'Toll']], { 1: 'The quay.\n', 2: 'First wording.\n' });
    await a.day(1);
    await a.save([[1, 'Quay'], [2, 'Toll House']], { 2: 'Middle wording.\n' });
    await a.save([[1, 'Quay'], [2, 'The Toll House']], { 2: 'Third wording.\n' });
    await a.day(2);
    await a.save([[1, 'Quay']]);
    await a.day(3);
    assert.deepEqual(await a.trashed(), ['First wording.\n', 'Middle wording.\n', 'Third wording.\n']);
    await a.forget('02-toll.md');
    assert.deepEqual([await a.held(), await a.trashed()], [['The quay.\n'], []]);
  });

  await check('a file of yours that had a name before the chapter had it, or has it after: each stays itself', async () => {
    const a = await archive('two-of-a-name');
    await a.save([[1, 'Quay'], [2, 'Toll']], { 1: 'The quay.\n', 2: 'First wording.\n' });
    await fs.writeFile(path.join(a.at, '02-toll-house.md'), 'My outline.\n');
    const meta = JSON.parse(await fs.readFile(path.join(a.at, 'manuscript.json'), 'utf8'));
    assert.deepEqual(meta.chapters.map((c) => c.file), ['01-quay.md', '02-toll.md']);
    await a.day(1);
    await fs.unlink(path.join(a.at, '02-toll-house.md'));
    await a.save([[1, 'Quay'], [2, 'Toll House']], { 2: 'Second wording.\n' });
    await fs.writeFile(path.join(a.at, '02-toll.md'), 'Something else of mine.\n');
    await a.day(2);
    await fs.unlink(path.join(a.at, '02-toll.md'));
    await a.day(3);
    const first = (await listPageHistory(a.dir, { relPath: a.rel('02-toll-house.md') })).versions.find((v) => v.day === DAYS[0]);
    assert.equal((await getPageVersionDetail(a.dir, { relPath: a.rel('02-toll-house.md'), versionId: first.id })).other.text, 'First wording.\n');
    await a.forget('02-toll-house.md');
    assert.deepEqual(await a.held(), ['My outline.\n', 'Something else of mine.\n', 'The quay.\n']);
  });

  await check('a file of yours that has the former name of a chapter, there or gone: only its own days are listed and forgotten', async () => {
    for (const gone of [false, true]) {
      const a = await archive('own-' + (gone ? 'gone' : 'there'));
      await a.save([[1, 'Quay'], [2, 'Toll']], { 1: 'The quay.\n', 2: 'First wording.\n' });
      await a.day(1);
      await a.save([[1, 'Quay'], [2, 'Toll House']], { 2: 'Second wording.\n' });
      await fs.writeFile(path.join(a.at, '02-toll.md'), 'Something else of mine.\n');
      await a.day(2);
      if (gone) await fs.unlink(path.join(a.at, '02-toll.md'));
      if (gone) await a.day(3);
      const days = gone ? DAYS.slice(0, 3) : DAYS.slice(0, 2);
      assert.deepEqual([await a.listed('02-toll.md'), await a.listed('02-toll-house.md')], [DAYS.slice(1, 2), days]);
      await a.forget('02-toll.md');
      assert.deepEqual([await a.held(), await a.trashed()], [['First wording.\n', 'Second wording.\n', 'The quay.\n'], ['First wording.\n']]);
      assert.deepEqual(await a.listed('02-toll-house.md'), days);
      await a.forget('02-toll-house.md');
      assert.deepEqual([await a.held(), await a.trashed()], [['The quay.\n'], []]);
    }
  });

  await check('a chapter that is forgotten twice does not take a file of yours that had its name before', async () => {
    const a = await archive('twice');
    await a.save([[1, 'Quay'], [2, 'Toll']], { 1: 'The quay.\n', 2: 'First wording.\n' });
    await fs.writeFile(path.join(a.at, '02-toll-house.md'), 'My outline.\n');
    await a.day(1);
    await fs.unlink(path.join(a.at, '02-toll-house.md'));
    await a.save([[1, 'Quay'], [2, 'Toll House']], { 2: 'Second wording.\n' });
    await a.day(2);
    await a.forget('02-toll-house.md');
    assert.deepEqual([await a.listed('02-toll-house.md'), await a.held()], [[], ['My outline.\n', 'The quay.\n']]);
    await a.forget('02-toll-house.md');
    assert.deepEqual(await a.held(), ['My outline.\n', 'The quay.\n']);
  });

  await check('a removed chapter that is forgotten twice does not take a file of yours that had its name before', async () => {
    const a = await archive('twice-removed');
    await a.save([[1, 'Quay'], [2, 'Toll']], { 1: 'The quay.\n', 2: 'First wording.\n' });
    await fs.writeFile(path.join(a.at, '02-toll-house.md'), 'My outline.\n');
    await a.day(1);
    await fs.unlink(path.join(a.at, '02-toll-house.md'));
    await a.save([[1, 'Quay'], [2, 'Toll House']], { 2: 'Second wording.\n' });
    await a.day(2);
    await a.save([[1, 'Quay']]);
    await a.day(3);
    for (let i = 0; i < 2; i += 1) {
      await a.forget('02-toll-house.md');
      assert.deepEqual([await a.listed('02-toll-house.md'), await a.held()], [[], ['My outline.\n', 'The quay.\n']]);
    }
  });

  await check('a removed chapter that you bring back is itself again before the Studio saves it, whatever it is brought back from', async () => {
    for (const [from, pick] of Object.entries({
      day: (v) => v.day === DAYS[0] && v.source === 'snapshot',
      trash: (v) => v.source === 'trash',
      version: (v) => v.source === 'manuscript-version' && v.name === 'Between',
    })) {
      const a = await archive('back-' + from);
      await a.save([[1, 'Quay'], [2, 'Toll']], { 1: 'The quay.\n', 2: 'First wording.\n' });
      await a.day(1);
      await a.save([[1, 'Quay'], [2, 'Toll House']], { 2: 'Between the days.\n' });
      await createNamedVersion(a.dir, a.id, { name: 'Between' });
      await a.save([[1, 'Quay'], [2, 'Toll House']], { 2: 'Second wording.\n' });
      await a.day(2);
      await a.save([[1, 'Quay']]);
      await a.day(3);
      await a.bringBack('02-toll-house.md', pick);
      assert.deepEqual([await a.listed('02-toll-house.md'), await a.listed('02-toll.md')], [DAYS.slice(0, 2), DAYS.slice(0, 2)], from);
      const byRef = await listPageHistory(a.dir, { ref: `${a.id}/02` });
      const second = byRef.versions.find((v) => v.day === DAYS[1] && v.source === 'snapshot');
      assert.equal((await getPageVersionDetail(a.dir, { ref: `${a.id}/02`, versionId: second.id })).other.text, 'Second wording.\n');
      // Written on in another editor, over a day: still the same page.
      await a.day(4);
      await fs.writeFile(path.join(a.at, '02-toll-house.md'), 'Written on elsewhere.\n');
      assert.deepEqual(await a.listed('02-toll-house.md'), [...DAYS.slice(0, 2), DAYS[3]], from);
      await a.save([[1, 'Quay'], [2, 'Toll House']]);
      assert.deepEqual(await a.listed('02-toll-house.md'), [...DAYS.slice(0, 2), DAYS[3]], from + ', saved');
      await a.forget('02-toll-house.md');
      assert.deepEqual([await a.held(), (await a.trashed()).filter((t) => /wording|Between/.test(t))], [['The quay.\n'], []], from);
    }
  });

  await check('a removed chapter that you bring back stands in the draft again, at its place, with its name', async () => {
    const a = await archive('in-the-draft');
    await a.save([[1, 'Quay'], [2, 'Toll'], [3, 'Hill']], { 1: 'The quay.\n', 2: 'First wording.\n', 3: 'The hill.\n' });
    await a.day(1);
    await a.save([[1, 'Quay'], [3, 'Hill']]);
    await a.day(2);
    // While the list cannot be written nothing has come back, and you can try again.
    setAtomicFsHooks({ rename: (from, to) => (to.endsWith('manuscript.json') ? Promise.reject(Object.assign(new Error('full'), { code: 'ENOSPC' })) : fs.rename(from, to)) });
    await assert.rejects(a.bringBack('02-toll.md', (v) => v.day === DAYS[0]), { statusCode: 507 }).finally(resetAtomicFsHooks);
    assert.deepEqual(await a.files(), ['01-quay.md', '03-hill.md']);
    await a.bringBack('02-toll.md', (v) => v.day === DAYS[0]);
    const { manuscript, texts } = await getDraft(a.dir, a.id);
    assert.equal(manuscript.words, 6);
    assert.deepEqual(manuscript.chapters.map((c) => [c.n, c.title, c.file, texts['0' + c.n].text]), [[1, 'Quay', '01-quay.md', 'The quay.\n'], [2, 'Toll', '02-toll.md', 'First wording.\n'], [3, 'Hill', '03-hill.md', 'The hill.\n']]);
  });

  await check('a removed chapter that you bring back does not take a file of yours that had its name before it, or while it was gone', async () => {
    const a = await archive('back-and-own');
    await a.save([[1, 'Quay'], [2, 'Toll']], { 1: 'The quay.\n', 2: 'First wording.\n' });
    await fs.writeFile(path.join(a.at, '02-toll-house.md'), 'My outline.\n');
    await a.day(1);
    await fs.unlink(path.join(a.at, '02-toll-house.md'));
    await a.save([[1, 'Quay'], [2, 'Toll House']], { 2: 'Second wording.\n' });
    await a.day(2);
    await a.save([[1, 'Quay']]);
    await fs.writeFile(path.join(a.at, '02-toll.md'), 'My notes.\n');
    await a.day(3);
    const mine = ['My notes.\n', 'My outline.\n', 'The quay.\n'];
    await a.bringBack('02-toll-house.md', (v) => v.day === DAYS[1]);
    assert.deepEqual([await a.listed('02-toll-house.md'), await a.listed('02-toll.md')], [DAYS.slice(0, 2), DAYS.slice(2, 3)]);
    for (let i = 0; i < 2; i += 1) {
      await a.forget('02-toll-house.md');
      assert.deepEqual([await a.listed('02-toll-house.md'), await a.held()], [[], mine]);
    }
    assert.equal(await fs.readFile(path.join(a.at, '02-toll.md'), 'utf8'), 'My notes.\n');
  });

  await check('a chapter that you bring back under one of its names keeps it when the Studio saves, and a file of yours at another is left alone', async () => {
    const titles = { '02-toll.md': 'Toll', '02-toll-house.md': 'Toll House' };
    for (const [name, mine] of [['02-toll-house.md', '02-toll.md'], ['02-toll.md', '02-toll-house.md']]) {
      for (const day of [0, 1]) {
        const a = await archive(`kept-name-${name.length}-${day}`);
        await a.save([[1, 'Quay'], [2, 'Toll']], { 1: 'The quay.\n', 2: 'First wording.\n' });
        await a.day(1);
        await a.save([[1, 'Quay'], [2, 'Toll House']], { 2: 'Second wording.\n' });
        await a.day(2);
        await a.save([[1, 'Quay']]);
        await a.day(3);
        await fs.writeFile(path.join(a.at, mine), 'My notes.\n');
        await a.bringBack(name, (v) => v.day === DAYS[day]);
        const { chapters } = (await getDraft(a.dir, a.id)).manuscript;
        assert.deepEqual(chapters.map((c) => [c.title, c.file]), [['Quay', '01-quay.md'], [titles[name], name], [titles[mine], mine]]);
        await a.save(chapters.map((c) => [c.n, c.title]), { 1: 'The quay, edited.\n' });
        assert.equal(await a.yours(), 'My notes.\n');
        assert.equal(await fs.readFile(path.join(a.at, name), 'utf8'), ['First wording.\n', 'Second wording.\n'][day]);
      }
    }
    // A day from before the Studio knew it: the name it had then says the title.
    const a = await archive('kept-name-by-hand');
    await a.save([[1, 'Quay']], { 1: 'The quay.\n' });
    await fs.writeFile(path.join(a.at, '02-by-hand.md'), 'Written by hand.\n');
    await a.day(1);
    await a.save([[1, 'Quay'], [2, 'The Weighbridge']], { 2: 'Written on.\n' });
    await a.day(2);
    await a.save([[1, 'Quay']]);
    await a.day(3);
    await fs.writeFile(path.join(a.at, '02-the-weighbridge.md'), 'My notes.\n');
    await a.bringBack('02-by-hand.md', (v) => v.day === DAYS[0]);
    const { chapters } = (await getDraft(a.dir, a.id)).manuscript;
    assert.deepEqual(chapters.map((c) => [c.title, c.file]), [['Quay', '01-quay.md'], ['By Hand', '02-by-hand.md'], ['The Weighbridge', '02-the-weighbridge.md']]);
    await a.save(chapters.map((c) => [c.n, c.title]), { 1: 'The quay, edited.\n' });
    assert.equal(await a.yours(), 'My notes.\n');
  });

  await check('a file of yours at the name a chapter would get is left there, whatever the chapter is called and wherever it comes from', async () => {
    const mine = async (a, file) => assert.equal(await fs.readFile(path.join(a.at, file), 'utf8'), 'My notes.\n');
    // The Studio writes these names anew when it first saves the chapter.
    for (const [i, [file, studio]] of [['Epilogue.md', '02-epilogue.md'], ['02 The Door.md', '02-the-door.md'], ['2-toll.md', '02-toll.md']].entries()) {
      const a = await archive('typed-' + i);
      await a.save([[1, 'Quay']], { 1: 'The quay.\n' });
      await fs.writeFile(path.join(a.at, file), 'Written by hand.\n');
      await a.day(1);
      const [, { title }] = (await getDraft(a.dir, a.id)).manuscript.chapters;
      await a.save([[1, 'Quay'], [2, title]], { 2: 'Written on.\n' });
      assert.deepEqual(await a.files(), ['01-quay.md', studio]);
      await a.day(2);
      await a.save([[1, 'Quay']]);
      await a.day(3);
      await fs.writeFile(path.join(a.at, studio), 'My notes.\n');
      await a.bringBack(file, (v) => v.day === DAYS[0]);
      await mine(a, studio);
      const now = async () => (await getDraft(a.dir, a.id)).manuscript.chapters;
      const all = (await now()).map((c) => [c.n, c.title]);
      assert.equal(all.length, 3, 'yours is a chapter of its own');
      await a.save(all, { 1: 'The quay, edited.\n' });
      assert.equal(await a.yours(), 'My notes.\n');
      assert.deepEqual((await now()).slice(1).map((c) => c.file), [file, studio.replace('02', '03')]);
      // Once yours has the name of its own number, the chapter gets the one it had in the Studio.
      await a.save(all, { 2: 'Written on again.\n' });
      assert.equal(await a.yours(), 'My notes.\n');
      assert.equal(await fs.readFile(path.join(a.at, studio), 'utf8'), 'Written on again.\n');
      await a.forget(studio);
      assert.equal(await a.yours(), 'My notes.\n');
    }
    // A new title, with and without new words, and a version that had another.
    const a = await archive('new-title');
    await a.save([[1, 'Quay'], [2, 'Toll House']], { 1: 'The quay.\n', 2: 'First wording.\n' });
    const { version: { id: before } } = await createNamedVersion(a.dir, a.id, { name: 'Before' });
    await a.save([[1, 'Quay'], [2, 'Toll']]);
    await fs.writeFile(path.join(a.at, '02-toll-house.md'), 'My notes.\n');
    await a.save([[1, 'Quay'], [2, 'Toll House']]);
    await mine(a, '02-toll-house.md');
    await a.save([[1, 'Quay'], [2, 'Toll House']], { 2: 'Second wording.\n' });
    await mine(a, '02-toll-house.md');
    assert.equal(await fs.readFile(path.join(a.at, '02-toll.md'), 'utf8'), 'Second wording.\n');
    for (const chapter of [2, null]) {
      await restoreVersion(a.dir, a.id, before, chapter ? { n: chapter } : {});
      await mine(a, '02-toll-house.md');
      assert.equal(await fs.readFile(path.join(a.at, '02-toll.md'), 'utf8'), 'First wording.\n');
    }
  });

  await check('a day on which another chapter had the number of the one you bring back does not give it its title', async () => {
    const a = await archive('number-of-another');
    await a.save([[1, 'Quay'], [2, 'Old']], { 1: 'The quay.\n', 2: 'The old one.\n' });
    await fs.writeFile(path.join(a.at, '02-new.md'), 'Written by hand.\n');
    await a.day(1);
    await a.save([[1, 'Quay']]);
    await a.day(2);
    await a.save([[1, 'Quay'], [2, 'New']], { 2: 'Written on.\n' });
    await a.day(3);
    await a.save([[1, 'Quay']]);
    await a.day(4);
    for (const day of (await a.listed('02-new.md')).slice().reverse()) {
      await a.bringBack('02-new.md', (v) => v.day === day);
      assert.deepEqual((await getDraft(a.dir, a.id)).manuscript.chapters.map((c) => c.title), ['Quay', 'New']);
      await a.save([[1, 'Quay']]);
    }
  });

  await check('a file of yours that has a name of a removed chapter stays itself when you bring back a day of it', async () => {
    const a = await archive('own-brought-back');
    await a.save([[1, 'Quay'], [2, 'Toll']], { 1: 'The quay.\n', 2: 'First wording.\n' });
    await a.day(1);
    await a.save([[1, 'Quay'], [2, 'Toll House']], { 2: 'Second wording.\n' });
    await a.day(2);
    await a.save([[1, 'Quay']]);
    await a.day(3);
    await fs.writeFile(path.join(a.at, '02-toll.md'), 'My notes v1.\n');
    await a.day(4);
    await fs.writeFile(path.join(a.at, '02-toll.md'), 'My notes v2.\n');
    await a.day(5);
    await a.bringBack('02-toll.md', (v) => v.day === DAYS[3]);
    assert.deepEqual([(await a.listed('02-toll.md')).slice(0, 2), await a.listed('02-toll-house.md')], [[DAYS[3], '2026-12-05'], DAYS.slice(0, 2)]);
    await a.forget('02-toll-house.md');
    assert.deepEqual([await a.held(), await a.trashed()], [['My notes v1.\n', 'My notes v2.\n', 'The quay.\n'], ['My notes v2.\n']]);
  });

  await check('a file of yours that made way for a new name of a chapter stays yours', async () => {
    const a = await archive('made-way');
    await a.save([[1, 'Quay']], { 1: 'The quay.\n' });
    await fs.writeFile(path.join(a.at, '02-toll-house.md'), 'My outline.\n');
    await a.day(1);
    await fs.unlink(path.join(a.at, '02-toll-house.md'));
    await a.save([[1, 'Quay'], [2, 'Toll']], { 2: 'First wording.\n' });
    await a.day(2);
    await fs.writeFile(path.join(a.at, '02-toll-house.md'), 'My outline.\n');
    await moveToTrash(a.dir, path.join(a.at, '02-toll-house.md')); // the Studio did this itself until December 2026
    await a.save([[1, 'Quay'], [2, 'Toll House']], { 2: 'Second wording.\n' });
    await a.day(3);
    assert.deepEqual(await a.listed('02-toll-house.md'), DAYS.slice(1, 3));
    await a.forget('02-toll-house.md');
    assert.deepEqual([await a.held(), await a.trashed()], [['My outline.\n', 'The quay.\n'], ['My outline.\n']]);
  });

  await check('a file you added whose name the Studio writes in small letters: its first day is its own, by either name', async () => {
    const ways = [['02-by-hand.md', 'there', 'a day before'], ['02-By-Hand.md', 'there', 'a day before'], ['02-By-Hand.md', 'removed', 'a day before']];
    // Its copy in the trash has the first name too. Where capitals make another name, only a day tells of that.
    if (process.platform !== 'linux') ways.push(['02-by-hand.md', 'there', 'no day before']);
    for (const [i, [by, now, before]] of ways.entries()) {
      const removed = now === 'removed', first = before === 'a day before';
      const a = await archive('capitals-' + i);
      await a.save([[1, 'Quay']], { 1: 'The quay.\n' });
      await fs.writeFile(path.join(a.at, '02-By-Hand.md'), 'Written by hand.\n');
      if (first) await a.day(1);
      await a.save([[1, 'Quay'], [2, 'By-Hand']], { 2: 'Written on.\n' });
      // Where capitals make another file, the Studio leaves the first one there.
      if ((await a.files()).length === 3) await fs.unlink(path.join(a.at, '02-By-Hand.md'));
      await a.day(2);
      assert.deepEqual(await a.files(), ['01-quay.md', '02-by-hand.md']);
      if (removed) await a.save([[1, 'Quay']]);
      if (removed) await a.day(3);
      assert.deepEqual(await a.listed(by), DAYS.slice(first ? 0 : 1, 2));
      await a.forget(by);
      assert.deepEqual([await a.held(), await a.trashed()], [['The quay.\n'], []]);
    }
  });

  await check('a file of yours that was gone before a chapter of its name began is not its day', async () => {
    const a = await archive('long-before');
    await a.save([[1, 'Quay']], { 1: 'The quay.\n' });
    await fs.writeFile(path.join(a.at, '02-toll.md'), 'My outline.\n');
    await a.day(1);
    await fs.unlink(path.join(a.at, '02-toll.md'));
    await a.day(2);
    await a.save([[1, 'Quay'], [2, 'Toll']], { 2: 'First wording.\n' });
    await a.day(3);
    assert.deepEqual(await a.listed('02-toll.md'), DAYS.slice(2, 3));
    await a.forget('02-toll.md');
    assert.deepEqual(await a.held(), ['My outline.\n', 'The quay.\n']);
  });

  await check('a day that could not be read when you forgot a file of yours keeps the chapter that had its name', async () => {
    const a = await archive('unreadable');
    await a.save([[1, 'Quay'], [2, 'Toll']], { 1: 'The quay.\n', 2: 'First wording.\n' });
    await a.day(1);
    await a.save([[1, 'Quay'], [2, 'Toll House']], { 2: 'Second wording.\n' });
    await fs.writeFile(path.join(a.at, '02-toll.md'), 'Something else of mine.\n');
    await a.day(2);
    const days = path.join(a.dir, 'history', 'days');
    const day = path.join(days, (await fs.readdir(days)).find((name) => name.startsWith(DAYS[0])));
    const whole = await fs.readFile(day);
    await fs.writeFile(day, whole.subarray(0, 40));
    await a.forget('02-toll.md');
    await fs.writeFile(day, whole);
    await pruneHistory(a.dir);
    assert.deepEqual(await a.held(), ['First wording.\n', 'Second wording.\n', 'The quay.\n']);
    assert.deepEqual(await a.listed('02-toll-house.md'), DAYS.slice(0, 2));
  });

  await check('a file of yours that has a name of a removed chapter later: each keeps its own days', async () => {
    for (const name of ['02-toll-house.md', '02-toll.md']) {
      for (const gone of [false, true]) {
        const a = await archive(`later-${name.slice(3, -3)}-${gone}`);
        await a.save([[1, 'Quay'], [2, 'Toll']], { 1: 'The quay.\n', 2: 'First wording.\n' });
        await a.day(1);
        await a.save([[1, 'Quay'], [2, 'Toll House']], { 2: 'Second wording.\n' });
        await a.day(2);
        await a.save([[1, 'Quay']]);
        await a.day(3);
        await fs.writeFile(path.join(a.at, name), 'My notes.\n');
        await a.day(4);
        if (gone) await fs.unlink(path.join(a.at, name));
        const other = name === '02-toll.md' ? '02-toll-house.md' : '02-toll.md';
        assert.deepEqual([await a.listed(name), await a.listed(other)], [DAYS.slice(3), DAYS.slice(0, 2)]);
        await a.forget(name);
        assert.deepEqual([await a.held(), await a.trashed()], [['First wording.\n', 'Second wording.\n', 'The quay.\n'], ['First wording.\n', 'Second wording.\n']]);
        await a.forget(other);
        assert.deepEqual(await a.held(), ['The quay.\n']);
      }
    }
  });

  await check('a folder you made yourself among the drafts has its earlier days too', async () => {
    const a = await archive('own-folder');
    const rel = 'manuscripts/Old novel/One.md';
    await fs.mkdir(path.join(a.dir, 'manuscripts', 'Old novel'));
    for (const n of [1, 2]) {
      await fs.writeFile(path.join(a.dir, rel), `As it was on day ${n}.\n`);
      await a.day(n);
    }
    const { versions } = await listPageHistory(a.dir, { relPath: rel });
    assert.deepEqual(versions.map((v) => v.day).sort(), DAYS.slice(0, 2));
    await restorePageVersion(a.dir, { relPath: rel, versionId: versions.find((v) => v.day === DAYS[0]).id });
    assert.equal(await fs.readFile(path.join(a.dir, rel), 'utf8'), 'As it was on day 1.\n');
    await fs.writeFile(path.join(a.dir, rel), '');
    const found = await findSoundVersions(a.dir, [rel], { sound: (_, buf) => buf.length > 0, here: async () => true });
    assert.ok(found.has(rel), 'the archive check offers it when the file is broken');
  });

  await check('a chapter has its earlier days while the list of chapters is broken, empty or gone', async () => {
    let k = 0;
    for (const bad of ['\0'.repeat(64), '{"title":"The Har', '', 'null', '{"chapters":"x"}', null]) {
      const a = await archive(`list-broken-${k++}`);
      await a.save([[1, 'Tides']], { 1: 'The tide came in.\n' });
      await a.day(1);
      const rel = a.rel((await a.files())[0]);
      const list = path.join(a.dir, a.rel('manuscript.json'));
      await fs.writeFile(path.join(a.dir, rel), '');
      if (bad === null) await fs.rm(list);
      else await fs.writeFile(list, bad);
      for (const day of [1, 2]) {
        if (day === 2) await a.day(2); // the next copy has them as they are, broken
        const found = await findSoundVersions(a.dir, [rel], { sound: (_, buf) => buf.length > 0, here: async () => true });
        assert.equal(found.get(rel)?.day, DAYS[0], `offered on day ${day}, list: ${JSON.stringify(bad)}`);
      }
      const { versions } = await listPageHistory(a.dir, { relPath: rel });
      const whole = versions.find((v) => v.day === DAYS[0]);
      await restorePageVersion(a.dir, { relPath: rel, versionId: whole.id });
      assert.equal(await fs.readFile(path.join(a.dir, rel), 'utf8'), 'The tide came in.\n');
    }
  });

  await check('a file of yours from before the chapter, under a name that the chapter had only later, is not its day', async () => {
    const a = await archive('early');
    await a.save([[1, 'Quay']], { 1: 'The quay.\n' });
    await fs.writeFile(path.join(a.at, '02-toll-house.md'), 'My outline.\n');
    await a.day(1);
    await fs.unlink(path.join(a.at, '02-toll-house.md'));
    await a.save([[1, 'Quay'], [2, 'Toll']], { 2: 'First wording.\n' });
    await a.day(2);
    await a.save([[1, 'Quay'], [2, 'Toll House']], { 2: 'Second wording.\n' });
    await a.day(3);
    assert.deepEqual(await a.listed('02-toll-house.md'), DAYS.slice(1, 3));
    await a.forget('02-toll-house.md');
    assert.deepEqual(await a.held(), ['My outline.\n', 'The quay.\n']);
  });

  await check('the versions of the draft list a removed chapter and the one that has its number now apart', async () => {
    const a = await archive('versions');
    await a.save([[1, 'Quay'], [2, 'Toll']], { 1: 'The quay.\n', 2: 'First wording.\n' });
    await createNamedVersion(a.dir, a.id, { name: 'Before' });
    await a.day(1);
    await a.save([[1, 'Quay']]);
    await a.day(2);
    await fs.writeFile(path.join(a.at, '02-other.md'), 'Another chapter.\n');
    await a.save([[1, 'Quay'], [2, 'Other']]);
    await createNamedVersion(a.dir, a.id, { name: 'After' });
    await a.day(3);
    const named = async (file) => (await listPageHistory(a.dir, { relPath: a.rel(file) })).versions.filter((v) => v.source === 'manuscript-version' && ['Before', 'After'].includes(v.name)).map((v) => v.name);
    assert.deepEqual([await named('02-toll.md'), await named('02-other.md')], [['Before'], ['After']]);
  });
} finally {
  await fs.rm(root, { recursive: true, force: true });
}
console.log(`failed: ${failed}`);
process.exit(failed ? 1 : 0);
