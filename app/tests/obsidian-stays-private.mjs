#!/usr/bin/env node
// Moving in from Obsidian again, and saying this time that agents may read it: what was closed before stays closed, and
// the report names it. The vault is made here.
import assert from 'node:assert/strict';
import { existsSync, readdirSync, readFileSync } from 'node:fs';
import fsp from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { trashWork } from '../server/import/works.mjs';
import { closeArchiveIndex } from '../server/index-db.mjs';
import { closeNoteIndex } from '../server/notes/index-db.mjs';
import { importObsidianVault } from '../server/notes/obsidian.mjs';
import { readPrivacyDoc, setEntityAgentAccess, setFolderAgentAccess } from '../server/notes/privacy.mjs';

const root = await fsp.mkdtemp(path.join(os.tmpdir(), 'alexandria-stays-private-'));
const archive = path.join(root, 'archive');
const archives = [archive];
const vault = path.join(root, 'vault');
const put = async (rel, text) => {
  const at = path.join(vault, ...rel.split('/'));
  await fsp.mkdir(path.dirname(at), { recursive: true });
  await fsp.writeFile(at, text);
};
const move = (folders) => importObsidianVault(archive, { vaultPath: vault, folders });
const named = (report) => report.staysPrivate.map((x) => x.path);
const closedNow = async () => (await readPrivacyDoc(archive)).items.map((x) => x.ref).sort();
const to = (may) => [
  { path: '', action: 'notes', allowAgents: may },
  { path: 'Days', action: 'daybook', allowAgents: may },
  { path: 'Novel', action: 'manuscript', allowAgents: may },
  { path: 'Papers', action: 'sources', allowAgents: may },
];
let failed = 0;
const check = async (name, fn) => {
  try {
    await fn();
    console.log(`ok   ${name}`);
  } catch (e) {
    failed++;
    console.log(`FAIL ${name} — ${e.message}`);
  }
};

try {
  await fsp.mkdir(archive, { recursive: true });
  await put('Harbour.md', 'The harbour at low water.\n');
  await put('Tides/Spring.md', 'High water.\n');
  await put('Tides/Spring-DESKTOP-9K2AB1C.md', 'High water, from another computer.\n');
  await put('Tides/Charts/Neap.md', 'Low water.\n');
  await put('Tides/chart.png', 'not a picture\n');
  await put('Days/2026-03-01.md', 'Rain all day.\n');
  await put('Novel/01 The mole.md', '# The mole\n\nNobody stood on it.\n');
  await put('Papers/Soundings.txt', 'Nine fathoms, and sand.\n');

  await check('what you keep private is not told as something that stays private against your word', async () => {
    const report = await move(to(false));
    assert.equal(report.errors.length, 0, JSON.stringify(report.errors));
    assert.deepEqual(named(report), []);
  });

  await check('a second move that opens all of it names what stays private, and opens none of it', async () => {
    const before = await closedNow();
    await put('Tides/Late.md', 'It came after the first move.\n');
    const report = await move(to(true));
    assert.deepEqual(await closedNow(), before, 'a rule went away');
    assert.deepEqual(named(report), ['Days/2026-03-01.md', 'Harbour.md', 'Novel/01 The mole.md', 'Papers/Soundings.txt', 'Tides/Charts/Neap.md', 'Tides/Late.md', 'Tides/Spring.md']);
    for (const x of report.staysPrivate) assert.equal(Boolean(x.ref), !/^(Harbour|Tides)/.test(x.path), `${x.path} does not say what became of it`);
  });

  await check('a day, a chapter and a book you have thrown away since are not named', async () => {
    const all = await move(to(true));
    const refOf = (rel) => all.staysPrivate.find((x) => x.path === rel)?.ref;
    const [day, chapter, book] = [refOf('Days/2026-03-01.md'), refOf('Novel/01 The mole.md'), refOf('Papers/Soundings.txt')];
    assert.ok(day && chapter && book, JSON.stringify(all.staysPrivate));
    const yours = path.join(archive, 'memory', 'yours');
    for (const f of await fsp.readdir(yours)) if (f.startsWith('2026-03-01')) await fsp.rename(path.join(yours, f), path.join(root, f));
    await trashWork(archive, book);
    const [novel] = await fsp.readdir(path.join(archive, 'manuscripts'));
    const about = path.join(archive, 'manuscripts', novel, 'manuscript.json');
    const doc = JSON.parse(await fsp.readFile(about, 'utf8'));
    const gone = doc.chapters.find((c) => c.id === chapter);
    await fsp.rename(path.join(archive, 'manuscripts', novel, gone.file), path.join(root, 'gone.md'));
    await fsp.writeFile(about, JSON.stringify({ ...doc, chapters: doc.chapters.filter((c) => c !== gone) }));
    const again = await move(to(true));
    assert.deepEqual(named(again).filter((x) => !/^(Harbour|Tides)/.test(x)), []);
  });

  await check('only what you said agents may read is named, and not what they can read', async () => {
    await put('Letters/To the pilot.md', 'Come at high water.\n');
    const report = await move([{ path: '', action: 'notes' }, { path: 'Tides', action: 'notes', allowAgents: true }, { path: 'Letters', action: 'notes', allowAgents: true }]);
    assert.deepEqual(named(report), ['Tides/Charts/Neap.md', 'Tides/Late.md', 'Tides/Spring.md']);
    await setFolderAgentAccess(archive, 'Tides', true);
    assert.deepEqual(named(await move([{ path: '', action: 'notes' }, { path: 'Tides', action: 'notes', allowAgents: true }])), ['Tides/Charts/Neap.md']);
  });

  await check('a manuscript of which agents may read a part is one manuscript, and its other chapters are closed', async () => {
    const book = path.join(root, 'book');
    for (const [f, text] of [['Mill/01 Wheel.md', 'Water.\n'], ['Mill/02 Yard.md', 'Forty years.\n'], ['Mill/Later/03 Sale.md', 'Sold.\n']]) {
      await fsp.mkdir(path.dirname(path.join(book, f)), { recursive: true });
      await fsp.writeFile(path.join(book, f), text);
    }
    for (const [may, closed] of [[{ Mill: false, 'Mill/Later': true }, [1, 2]], [{ Mill: true, 'Mill/Later': false }, [3]], [{ Mill: true, 'Mill/Later': true }, []]]) {
      const own = path.join(root, 'own-' + closed.length);
      archives.push(own);
      await fsp.mkdir(own);
      const report = await importObsidianVault(own, { vaultPath: book, folders: [{ path: '', action: 'notes' }, { path: 'Mill', action: 'manuscript', allowAgents: may.Mill }, { path: 'Mill/Later', allowAgents: may['Mill/Later'] }] });
      assert.deepEqual([report.errors, report.manuscripts.length, named(report)], [[], 1, []]);
      const rules = (await readPrivacyDoc(own)).items.filter((x) => x.ref.startsWith('ms-'));
      assert.deepEqual(rules.map((x) => [x.kind, Number(x.ref.split('/')[1])]), closed.map((n) => ['chapter', n]));
    }
  });
  await check('a private chapter stays private when others come before it or go, and an open one stays open', async () => {
    const put = async (base, f, text) => {
      await fsp.mkdir(path.dirname(path.join(base, f)), { recursive: true });
      await fsp.writeFile(path.join(base, f), text);
    };
    const chapters = async (own) => {
      const [id] = await fsp.readdir(path.join(own, 'manuscripts'));
      const file = path.join(own, 'manuscripts', id, 'manuscript.json');
      return { id, file, meta: JSON.parse(await fsp.readFile(file, 'utf8')) };
    };
    const said = async (own) => {
      const { id, meta } = await chapters(own), rules = (await readPrivacyDoc(own)).items.map((x) => x.ref);
      assert.ok(!rules.includes(id), 'all of it is closed');
      return Object.fromEntries(meta.chapters.map((c) => [c.title, rules.includes(c.id) ? 'closed' : 'open']));
    };
    for (const [name, may, first, then, is] of [
      ['a new private one', { Novel: true, 'Novel/Secret': false }, ['Novel/02 Public.md', 'Novel/Secret/03 Old.md'], ['Novel/Secret/01 New.md'], { New: 'closed', Public: 'open', Old: 'closed' }],
      ['a new open one', { Novel: false, 'Novel/Open': true }, ['Novel/02 Old.md', 'Novel/Open/03 Public.md'], ['Novel/Open/01 New.md'], { New: 'open', Old: 'closed', Public: 'open' }],
      ['one that is gone', { Novel: false, 'Novel/Open': true }, ['Novel/Open/01 Intro.md', 'Novel/02 Old.md', 'Novel/Open/03 Public.md'], null, { Old: 'closed', Public: 'open' }],
      ['one you closed here', { Novel: true }, ['Novel/02 Yours.md', 'Novel/03 Public.md'], ['Novel/01 New.md'], { New: 'open', Yours: 'closed', Public: 'open' }],
    ]) {
      const [own, book] = ['archive ', 'vault '].map((x) => path.join(root, x + name));
      archives.push(own);
      await fsp.mkdir(own);
      for (const f of first) await put(book, f, `The words of ${f}.\n`);
      const folders = [{ path: '', action: 'notes' }, ...Object.entries(may).map(([p, allowAgents]) => ({ path: p, ...(p === 'Novel' && { action: 'manuscript' }), allowAgents }))];
      const go = async () => {
        // At no moment is there a chapter of the private folder that no rule closes, under its own number or with all of it.
        const seen = [];
        const onProgress = () => {
          const [ms] = existsSync(path.join(own, 'manuscripts')) ? readdirSync(path.join(own, 'manuscripts')) : [];
          if (!ms) return;
          const at = (...x) => path.join(own, ...x), json = (...x) => (existsSync(at(...x)) ? JSON.parse(readFileSync(at(...x), 'utf8')) : {});
          const rules = (json('privacy', 'exclusions.json').items || []).map((x) => x.ref);
          for (const f of readdirSync(at('manuscripts', ms)).filter((f) => f.endsWith('.md') && readFileSync(at('manuscripts', ms, f), 'utf8').includes('Secret'))) {
            const { id } = (json('manuscripts', ms, 'manuscript.json').chapters || []).find((c) => c.file === f) || {};
            seen.push(rules.includes(ms) || rules.includes(id) ? 'closed' : 'open: ' + f);
          }
        };
        const report = await importObsidianVault(own, { vaultPath: book, folders, onProgress });
        assert.deepEqual([report.errors, [...new Set(seen)]], [[], 'Novel/Secret' in may ? ['closed'] : []]);
      };
      await go();
      const { id, file, meta } = await chapters(own);
      if (name === 'one you closed here') await setEntityAgentAccess(own, [{ ref: meta.chapters[0].id, kind: 'chapter', label: 'Yours', allowAgents: false }]);
      if (then) for (const f of then) await put(book, f, `The words of ${f}.\n`);
      else {
        await fsp.rm(path.join(own, 'manuscripts', id, meta.chapters[0].file));
        await fsp.writeFile(file, JSON.stringify({ ...meta, chapters: meta.chapters.slice(1) }));
      }
      await go();
      assert.deepEqual(await said(own), is, name);
      await go();
      assert.deepEqual(await said(own), is, name + ', once more');
    }
  });
} finally {
  for (const dir of archives) {
    await closeNoteIndex(dir);
    await closeArchiveIndex(dir);
  }
  await fsp.rm(root, { recursive: true, force: true, maxRetries: 5 }).catch(() => {});
}
console.log(failed ? `failed: ${failed}` : 'all passed');
process.exit(failed ? 1 : 0);
