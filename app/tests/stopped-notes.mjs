#!/usr/bin/env node
// The app is stopped before each single step of moving, renaming, deleting and bringing back a note or a folder. When it
// starts again each note is there once, or in the trash, a private folder is private, and links lead where they led.
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';

import { ensureArchiveLayout } from '../server/archive.mjs';
import { startServer } from '../server/index.mjs';
import { livesOf } from '../server/history/lives.mjs';
import { readLines } from '../server/history/renamed.mjs';
import { withArchiveLock } from '../server/memory/lock.mjs';
import { closeAllNoteIndexes, closeNoteIndex } from '../server/notes/index-db.mjs';
import { isNoteAllowedForAgents, readPrivacyDoc, setEntityAgentAccess, setFolderAgentAccess } from '../server/notes/privacy.mjs';
import { listTrash, moveNoteOrFolder, restoreTrash, trashPath } from '../server/notes/store.mjs';
import { everyStep } from './helpers/every-step.mjs';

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

const tmp = await fs.mkdtemp(path.join(os.tmpdir(), 'alexandria-stopped-notes-'));
const seed = path.join(tmp, 'seed');
const NOTES = {
  'Quay.md': 'The quay at low tide.\n',
  'Index.md': 'See [[Quay]], [[Letters/Mother]] and [[Letters/Rent|the rent]].\n',
  'Letters/Mother.md': 'Nobody has read this. See [[Quay]].\n',
  'Letters/Rent.md': 'Nor this.\n',
  'Board.canvas': '{"nodes":[{"id":"1","type":"file","file":"Quay.md","x":0,"y":0,"width":10,"height":10}],"edges":[]}\n',
};
const at = (dir, rel) => path.join(dir, 'memory', 'notes', ...rel.split('/'));
async function notesIn(dir, rel = '', out = {}) {
  for (const e of await fs.readdir(at(dir, rel || '.'), { withFileTypes: true })) {
    const one = rel ? `${rel}/${e.name}` : e.name;
    if (e.isDirectory()) await notesIn(dir, one, out);
    else if (!/^\..*\.tmp$/.test(e.name)) out[one] = await fs.readFile(at(dir, one), 'utf8');
  }
  return out;
}
const started = async (dir, look) => {
  const srv = await startServer({ archiveDir: dir, port: 0 });
  try { await look(); } finally { await srv.close(); }
};
const store = (fn, ...args) => ({ module: 'server/notes/store.mjs', fn, args });
const changed = (names, texts) => Object.fromEntries(Object.entries(NOTES).map(([rel, text]) => [names(rel), texts(text)]));
/** The names this note had, as far as what was written down of names says it. */
const namesOf = async (dir, rel) => (await livesOf({ lines: await readLines(dir), trash: [], restores: [], forgotten: [], gone: () => false, days: [], there: async () => true, print: async () => null }).of(rel)).names;
/** Either all as it was, or all as it should be. */
const oneOf = async (dir, before, after) => assert.deepEqual(await notesIn(dir), await fs.stat(at(dir, Object.keys(before).find((k) => !(k in after)))).then(() => before, () => after));

try {
  await ensureArchiveLayout(seed);
  for (const [rel, text] of Object.entries(NOTES)) {
    await fs.mkdir(path.dirname(at(seed, rel)), { recursive: true });
    await fs.writeFile(at(seed, rel), text);
  }
  await setFolderAgentAccess(seed, 'Letters', false);

  await check('a note gets another name, and every link and canvas goes with it', async () => {
    const after = changed((rel) => rel.replace('Quay', 'Harbour'), (text) => text.replace('[[Quay]]', '[[Harbour]]').replace('"Quay.md"', '"Harbour.md"'));
    const steps = await everyStep({ seed, call: store('moveNoteOrFolder', 'Quay.md', 'Harbour.md'), look: (dir) => started(dir, async () => {
      await oneOf(dir, NOTES, after);
      // Its earlier days are under the name it had, and that is known once.
      const names = await namesOf(dir, 'memory/notes/Harbour.md');
      if ('Harbour.md' in await notesIn(dir)) assert.deepEqual(names?.map((n) => n.name), ['memory/notes/Harbour.md', 'memory/notes/Quay.md']);
      const renamed = path.join(dir, 'history', 'renamed'), [file] = await fs.readdir(renamed).catch(() => []);
      const told = file ? (await fs.readFile(path.join(renamed, file), 'utf8')).trim().split('\n') : [];
      assert.equal(new Set(told).size, 'Harbour.md' in await notesIn(dir) ? 1 : 0, 'told twice, it has the time of the one move');
    }) });
    assert.ok(steps > 8, String(steps));
  });

  await check('a name in other letters never leaves the note without one', async () => {
    const after = changed((rel) => rel.replace('Quay', 'quay'), (text) => text.replace('[[Quay]]', '[[quay]]').replace('"Quay.md"', '"quay.md"'));
    await everyStep({ seed, call: store('moveNoteOrFolder', 'Quay.md', 'quay.md'), look: (dir) => started(dir, async () => {
      const now = await notesIn(dir);
      assert.deepEqual(now, 'Quay.md' in now ? NOTES : after);
    }) });
  });

  await check('a private folder that is renamed is private at every moment', async () => {
    const after = changed((rel) => rel.replace('Letters/', 'Family/'), (text) => text.replaceAll('[[Letters/', '[[Family/'));
    await everyStep({ seed, call: store('moveNoteOrFolder', 'Letters', 'Family'), look: (dir) => started(dir, async () => {
      await oneOf(dir, NOTES, after);
      for (const rel of Object.keys(await notesIn(dir))) assert.equal(await isNoteAllowedForAgents(dir, rel), !rel.includes('/'), rel);
    }) });
  });

  // A private note of which two versions wait, one of them made from the other, and one that is private by a rule of its own.
  const S = '.sync-conflict-20261219-101500-KEEPER2', D = " (Desk's conflicted copy 2026-12-19)";
  const ENDS = ['.md', `${S}.md`, `${D}.md`], TEXTS = ['The quay at low tide.\n', 'The quay at noon.\n', 'The quay at night.\n'];
  const versionsOf = (name) => Object.fromEntries(ENDS.map((end, i) => [name + end, TEXTS[i]]));
  const refsIn = async (dir) => (await readPrivacyDoc(dir)).items.map((x) => x.ref).sort();
  const withVersions = path.join(tmp, 'with-versions');
  await fs.cp(seed, withVersions, { recursive: true });
  for (const [rel, text] of Object.entries(versionsOf('Quay'))) await fs.writeFile(at(withVersions, rel), text);
  await setEntityAgentAccess(withVersions, ['.md', `${D}.md`].map((end) => ({ ref: `note:Quay${end}`, kind: 'linked-note', allowAgents: false })));
  const rulesOf = (name) => [`note:${name}.md`, `note:${name}${D}.md`, 'note-folder:Letters'].sort();
  const { 'Quay.md': _, ...OTHERS } = NOTES;
  /** What there is when the note is called `name`: all of it or nothing, nowhere open, with its links and its earlier days. */
  const asOne = async (dir, name) => {
    const now = await notesIn(dir), link = name.split('/').at(-1), others = Object.entries(OTHERS).map(([rel, text]) => [rel, text.replace('[[Quay]]', `[[${link}]]`).replace('"Quay.md"', `"${name}.md"`)]);
    assert.deepEqual(now, { ...Object.fromEntries(others), ...versionsOf(name) });
    for (const rel of Object.keys(now)) assert.equal(await isNoteAllowedForAgents(dir, rel), !(rel.startsWith('Letters/') || rel.startsWith(name)), rel);
    assert.deepEqual(await refsIn(dir), rulesOf(name));
    if (name !== 'Quay') for (const end of ENDS) assert.deepEqual((await namesOf(dir, `memory/notes/${name}${end}`))?.map((n) => n.name), [`memory/notes/${name}${end}`, `memory/notes/Quay${end}`]);
    await assert.rejects(fs.stat(path.join(dir, '.alexandria', 'note-move.json')), { code: 'ENOENT' });
  };
  /** No private words are open where they lie now, before anything starts again. */
  const noneOpen = async (dir) => {
    for (const [rel, text] of Object.entries(await notesIn(dir))) if (TEXTS.includes(text)) assert.equal(await isNoteAllowedForAgents(dir, rel), false, `${rel}, not started again`);
  };
  for (const to of ['Harbour', 'Weather/Harbour', 'quay']) {
    await check(`a private note and its versions are all called ${to}, or none of them`, async () => {
      const seen = new Set();
      const steps = await everyStep({ seed: withVersions, call: store('moveNoteOrFolder', 'Quay.md', `${to}.md`), look: async (dir) => {
        await noneOpen(dir);
        seen.add(Object.keys(await notesIn(dir)).filter((rel) => rel.startsWith(to)).length);
        await started(dir, async () => asOne(dir, to + '.md' in await notesIn(dir) ? to : 'Quay'));
      } });
      assert.ok(steps > 12, String(steps));
      assert.deepEqual([...seen].sort(), [0, 1, 2, 3], 'it was stopped between any two of them');
    });
  }

  await check('ending such a move can be stopped at every step too', async () => {
    const half = path.join(tmp, 'half');
    await fs.cp(withVersions, half, { recursive: true });
    const { beginMove } = await import('../server/notes/half-moved.mjs');
    const { contentRevision } = await import('../server/fs-atomic.mjs');
    const writes = ['Index.md', 'Letters/Mother.md', 'Board.canvas'].map((rel) => ({ path: rel, was: contentRevision(NOTES[rel]), text: NOTES[rel].replace('[[Quay]]', '[[Harbour]]').replace('"Quay.md"', '"Harbour.md"') }));
    const versions = ENDS.slice(1).map((end) => [`Quay${end}`, `Harbour${end}`]), more = [`note:Harbour.md`, `note:Harbour${D}.md`];
    await setEntityAgentAccess(half, more.map((ref) => ({ ref, kind: 'linked-note', allowAgents: false })));
    await beginMove(half, { from: 'Quay.md', to: 'Harbour.md', isDir: false, versions, rules: { items: more, allow: [] }, writes });
    await fs.rename(at(half, 'Quay.md'), at(half, 'Harbour.md'));
    const steps = await everyStep({ seed: half, call: { module: 'server/notes/half-moved.mjs', fn: 'finishMove', args: [] }, look: async (dir) => {
      await noneOpen(dir);
      await started(dir, () => asOne(dir, 'Harbour'));
    } });
    assert.ok(steps > 6, String(steps));

    // Another program has put something at the name of a version meanwhile.
    await fs.writeFile(at(half, `Harbour${S}.md`), 'Theirs.\n');
    await started(half, async () => {
      const now = await notesIn(half);
      assert.deepEqual([now['Harbour.md'], now[`Harbour${S}.md`], now[`Quay${S}.md`], now[`Harbour${D}.md`]], [TEXTS[0], 'Theirs.\n', TEXTS[1], TEXTS[2]]);
      await noneOpen(half);
    });
  });

  await check('a move that an earlier Alexandria wrote down, which names no versions, is ended', async () => {
    const dir = path.join(tmp, 'earlier');
    await fs.cp(withVersions, dir, { recursive: true });
    await fs.rename(at(dir, 'Quay.md'), at(dir, 'Harbour.md'));
    await fs.writeFile(path.join(dir, '.alexandria', 'note-move.json'), JSON.stringify({ from: 'Quay.md', to: 'Harbour.md', isDir: false, at: new Date().toISOString(), writes: [] }));
    await started(dir, async () => {
      assert.ok('Harbour.md' in await notesIn(dir));
      await noneOpen(dir);
      await assert.rejects(fs.stat(path.join(dir, '.alexandria', 'note-move.json')), { code: 'ENOENT' });
    });
  });

  for (const [what, rel] of [['note', 'Quay.md'], ['folder', 'Letters']]) {
    await check(`a ${what} that is deleted is in its place or in the trash, and comes back from there`, async () => {
      await everyStep({ seed, call: store('trashPath', rel), look: async (dir) => {
        const { items } = await listTrash(dir), here = await fs.stat(at(dir, rel)).then(() => true, () => false);
        assert.deepEqual(items.map((x) => x.originalPath), here ? [] : [rel]);
        if (!here) await restoreTrash(dir, items[0].id);
        assert.deepEqual(await notesIn(dir), NOTES);
        assert.deepEqual((await listTrash(dir)).items, []);
        closeNoteIndex(dir); // its own only: others are being looked at
      } });
    });
    await check(`a ${what} that comes back from the trash is not in both`, async () => {
      const from = path.join(tmp, `trashed-${what}`);
      await fs.cp(seed, from, { recursive: true });
      const { trashed } = await trashPath(from, rel);
      closeAllNoteIndexes();
      await everyStep({ seed: from, call: store('restoreTrash', trashed.id), look: async (dir) => {
        const here = await fs.stat(at(dir, rel)).then(() => true, () => false);
        assert.deepEqual((await listTrash(dir)).items.map((x) => x.id), here ? [] : [trashed.id]);
      } });
    });
  }

  await check('a note does not get the name of another one that differs in letters only', async () => {
    const dir = path.join(tmp, 'letters');
    await fs.cp(seed, dir, { recursive: true });
    await fs.writeFile(at(dir, 'quay.md'), 'Another one.\n');
    const two = await notesIn(dir);
    if (Object.keys(two).length === Object.keys(NOTES).length) return; // here both names are one file
    await assert.rejects(moveNoteOrFolder(dir, 'Quay.md', 'quay.md'), (err) => err.statusCode === 409);
    assert.deepEqual(await notesIn(dir), two);
    closeAllNoteIndexes();
  });

  await check('a page that was changed since is left as it is when a move is ended later', async () => {
    const dir = path.join(tmp, 'since');
    await fs.cp(seed, dir, { recursive: true });
    await fs.rename(at(dir, 'Quay.md'), at(dir, 'Harbour.md'));
    const { beginMove } = await import('../server/notes/half-moved.mjs');
    const { contentRevision } = await import('../server/fs-atomic.mjs');
    const writes = ['Index.md', 'Letters/Mother.md'].map((rel) => ({ path: rel, was: contentRevision(NOTES[rel]), text: NOTES[rel].replace('[[Quay]]', '[[Harbour]]') }));
    await beginMove(dir, { from: 'Quay.md', to: 'Harbour.md', isDir: false, writes });
    await fs.writeFile(at(dir, 'Index.md'), 'Written since, in another program.\n');
    await started(dir, async () => {
      assert.equal(await fs.readFile(at(dir, 'Index.md'), 'utf8'), 'Written since, in another program.\n');
      assert.match(await fs.readFile(at(dir, 'Letters/Mother.md'), 'utf8'), /\[\[Harbour\]\]/);
    });
  });

  await check('nor is one that is written in while a move is ended later', async () => {
    const dir = path.join(tmp, 'meanwhile');
    await fs.cp(seed, dir, { recursive: true });
    await fs.rename(at(dir, 'Quay.md'), at(dir, 'Harbour.md'));
    const { beginMove, finishMove } = await import('../server/notes/half-moved.mjs');
    const { contentRevision, resetAtomicFsHooks, setAtomicFsHooks } = await import('../server/fs-atomic.mjs');
    await beginMove(dir, { from: 'Quay.md', to: 'Harbour.md', isDir: false, writes: [{ path: 'Index.md', was: contentRevision(NOTES['Index.md']), text: 'See [[Harbour]].\n' }] });
    let met = false;
    setAtomicFsHooks({ sync: async (fh) => {
      await fh.sync();
      if (met || !(await fs.readdir(at(dir, '.'))).some((n) => n.startsWith('.Index.md.'))) return;
      met = true;
      await fs.writeFile(at(dir, 'Index.md'), 'Theirs, a moment later.\n');
    } });
    await finishMove(dir).finally(resetAtomicFsHooks);
    assert.ok(met, 'they never met');
    assert.equal(await fs.readFile(at(dir, 'Index.md'), 'utf8'), 'Theirs, a moment later.\n');
  });

  await check('what a stopped app was doing with the rules does not hold up the next one', async () => {
    const dir = path.join(tmp, 'lock');
    await fs.mkdir(path.join(dir, '.alexandria', 'locks'), { recursive: true });
    const { spawnSync } = await import('node:child_process');
    const { pid } = spawnSync(process.execPath, ['-e', '']);
    await fs.writeFile(path.join(dir, '.alexandria', 'locks', 'privacy.lock'), `${pid}\n${Date.now()}\n`);
    const from = Date.now();
    await withArchiveLock(dir, 'privacy', async () => {});
    assert.ok(Date.now() - from < 2000, `${Date.now() - from} ms`);
  });

  await check('of several programs that find such a lock only one has it at a time', async () => {
    const { spawn, spawnSync } = await import('node:child_process');
    const lock = new URL('../server/memory/lock.mjs', import.meta.url).href;
    const { pid } = spawnSync(process.execPath, ['-e', '']);
    // Each adds one to a number that it has read a moment before.
    const work = `const { withArchiveLock } = await import(${JSON.stringify(lock)}); const fs = await import('node:fs/promises');
      const [dir] = process.argv.slice(-1), at = dir + '/n'; process.stdout.write('.'); await new Promise((go) => process.stdin.once('data', go));
      await withArchiveLock(dir, 'privacy', async () => { const n = Number(await fs.readFile(at, 'utf8')); await new Promise((r) => setTimeout(r, 25)); await fs.writeFile(at, String(n + 1)); }); process.exit(0);`;
    const rounds = Array.from({ length: 6 }, async (_, i) => {
      const dir = path.join(tmp, `locks-${i}`);
      await fs.mkdir(path.join(dir, '.alexandria', 'locks'), { recursive: true });
      await fs.writeFile(path.join(dir, '.alexandria', 'locks', 'privacy.lock'), `${pid}\n${Date.now()}\n`);
      await fs.writeFile(path.join(dir, 'n'), '0');
      const all = Array.from({ length: 3 }, () => spawn(process.execPath, ['--input-type=module', '-e', work, dir], { stdio: ['pipe', 'pipe', 'inherit'] }));
      const ends = all.map((c) => new Promise((done) => c.once('exit', done)));
      await Promise.all(all.map((c) => new Promise((ready) => c.stdout.once('data', ready))));
      for (const c of all) c.stdin.write('go');
      assert.deepEqual(await Promise.all(ends), [0, 0, 0]);
      return Number(await fs.readFile(path.join(dir, 'n'), 'utf8'));
    });
    assert.deepEqual(await Promise.all(rounds), rounds.map(() => 3));
  });

  await check('a folder whose rules cannot be written along stays where it is', async () => {
    const dir = path.join(tmp, 'full');
    await fs.cp(seed, dir, { recursive: true });
    const { resetAtomicFsHooks, setAtomicFsHooks } = await import('../server/fs-atomic.mjs');
    const rules = path.join(dir, 'privacy', 'exclusions.json');
    setAtomicFsHooks({ rename: async (from, to) => {
      if (to !== rules) return fs.rename(from, to);
      // Another program writes a rule of its own meanwhile.
      const now = JSON.parse(await fs.readFile(rules, 'utf8'));
      await fs.writeFile(rules, JSON.stringify({ ...now, items: [...now.items, { ref: `note:Other ${now.items.length}.md` }] }));
      throw Object.assign(new Error('full'), { code: 'ENOSPC' });
    } });
    await assert.rejects(moveNoteOrFolder(dir, 'Letters', 'Family').finally(resetAtomicFsHooks), (err) => err.statusCode === 507);
    assert.deepEqual(await notesIn(dir), NOTES);
    assert.equal(await isNoteAllowedForAgents(dir, 'Letters/Mother.md'), false);
    await moveNoteOrFolder(dir, 'Letters', 'Family');
    assert.equal(await isNoteAllowedForAgents(dir, 'Family/Mother.md'), false);
    closeAllNoteIndexes();
  });

  await check('a folder whose rules can be written before it moves and not after goes back', async () => {
    const dir = path.join(tmp, 'full-later');
    await fs.cp(seed, dir, { recursive: true });
    const { resetAtomicFsHooks, setAtomicFsHooks } = await import('../server/fs-atomic.mjs');
    const rules = path.join(dir, 'privacy', 'exclusions.json'), before = await refsIn(dir);
    let full = 0;
    setAtomicFsHooks({ rename: async (from, to) => {
      if (to === rules && await fs.stat(at(dir, 'Family')).then(() => true, () => false)) { full += 1; throw Object.assign(new Error('full'), { code: 'ENOSPC' }); }
      await fs.rename(from, to);
    } });
    await assert.rejects(moveNoteOrFolder(dir, 'Letters', 'Family').finally(resetAtomicFsHooks), (err) => err.statusCode === 507);
    assert.equal(full, 2);
    assert.deepEqual(await notesIn(dir), NOTES);
    assert.deepEqual(await refsIn(dir), before);
    closeAllNoteIndexes();
  });

  await check('a folder goes where its rules are, also when the disk was not sure to have them', async () => {
    const dir = path.join(tmp, 'unsure');
    await fs.cp(seed, dir, { recursive: true });
    const { resetAtomicFsHooks, setAtomicFsHooks } = await import('../server/fs-atomic.mjs');
    setAtomicFsHooks({ syncDir: async (of) => { if (path.basename(of) === 'privacy') throw Object.assign(new Error('io'), { code: 'EIO' }); } });
    await moveNoteOrFolder(dir, 'Letters', 'Family').finally(resetAtomicFsHooks);
    for (const rel of Object.keys(await notesIn(dir))) assert.equal(await isNoteAllowedForAgents(dir, rel), !rel.includes('/'), rel);
    closeAllNoteIndexes();
  });

  await check('a page that cannot be written does not hold up the next move', async () => {
    const dir = path.join(tmp, 'locked');
    await fs.cp(seed, dir, { recursive: true });
    await fs.rename(at(dir, 'Letters/Rent.md'), at(dir, 'Rent.md'));
    const { beginMove } = await import('../server/notes/half-moved.mjs');
    const { contentRevision, resetAtomicFsHooks, setAtomicFsHooks } = await import('../server/fs-atomic.mjs');
    await beginMove(dir, { from: 'Letters/Rent.md', to: 'Rent.md', isDir: false, writes: [{ path: 'Index.md', was: contentRevision(NOTES['Index.md']), text: 'x' }] });
    setAtomicFsHooks({ rename: async (from, to) => {
      if (to.endsWith('Index.md')) throw Object.assign(new Error('read-only'), { code: 'EROFS' });
      await fs.rename(from, to);
    } });
    await moveNoteOrFolder(dir, 'Board.canvas', 'Plan.canvas').finally(resetAtomicFsHooks);
    assert.ok('Plan.canvas' in await notesIn(dir));
    closeAllNoteIndexes();
  });

  await check('a move that broke off is ended before the next one', async () => {
    const dir = path.join(tmp, 'two-moves');
    await fs.cp(seed, dir, { recursive: true });
    await fs.rename(at(dir, 'Letters'), at(dir, 'Family'));
    const { beginMove } = await import('../server/notes/half-moved.mjs');
    await beginMove(dir, { from: 'Letters', to: 'Family', isDir: true, writes: [] });
    await moveNoteOrFolder(dir, 'Quay.md', 'Harbour.md');
    assert.equal(await isNoteAllowedForAgents(dir, 'Family/Mother.md'), false);
    closeAllNoteIndexes();
  });

  await check('a failing link rewrite stops new workers, keeps the journal, and a restart finishes all 80 links (ENOSPC and transient EPERM)', async () => {
    const { resetAtomicFsHooks, setAtomicFsHooks } = await import('../server/fs-atomic.mjs');
    const { startServer } = await import('../server/index.mjs');
    const total = 80;
    const cases = [
      {
        name: 'enospc-after-10',
        makeHook: (state) => async (from, to) => {
          if (state.replied) state.renamesAfterReply += 1;
          if (/[\\/]b\d{3}\.md$/.test(to)) {
            if (state.rewritten >= 10) throw Object.assign(new Error('disk full'), { code: 'ENOSPC' });
            state.rewritten += 1;
          }
          await fs.rename(from, to);
        },
        expectErr: (err) => err?.code === 'ENOSPC' || err?.statusCode === 507,
      },
      {
        name: 'eperm-one-note',
        makeHook: (state) => async (from, to) => {
          if (state.replied) state.renamesAfterReply += 1;
          if (/[\\/]b005\.md$/.test(to)) {
            throw Object.assign(new Error('permission denied'), { code: 'EPERM' });
          }
          await fs.rename(from, to);
        },
        expectErr: (err) => err?.code === 'EPERM' || err?.statusCode === 403 || err?.statusCode === 500,
      },
    ];

    for (const c of cases) {
      const dir = path.join(tmp, `move-mid-fail-${c.name}`);
      await ensureArchiveLayout(dir);
      await fs.mkdir(at(dir, ''), { recursive: true });
      await fs.writeFile(at(dir, 'Target.md'), '# Target\n\nOriginal target note.\n');
      for (let i = 1; i <= total; i++) {
        const name = `b${String(i).padStart(3, '0')}.md`;
        await fs.writeFile(at(dir, name), `Note ${i} links to [[Target]].\n`);
      }
      const state = { replied: false, renamesAfterReply: 0, rewritten: 0 };
      setAtomicFsHooks({ rename: c.makeHook(state) });
      let srv = null;
      try {
        await assert.rejects(moveNoteOrFolder(dir, 'Target.md', 'Moved.md'), c.expectErr);
        state.replied = true;
        await new Promise((r) => setTimeout(r, 150));

        assert.equal(state.renamesAfterReply, 0, `${c.name}: no move worker may keep renaming after the error reply`);
        await fs.stat(path.join(dir, '.alexandria', 'note-move.json'));

        // Clear the fault and restart the server: startup recovery must finish all 80 of 80 links and remove the journal.
        resetAtomicFsHooks();
        closeAllNoteIndexes();
        srv = await startServer({ archiveDir: dir, port: 0, host: '127.0.0.1' });
        await srv.close();
        srv = null;

        await assert.rejects(fs.stat(path.join(dir, '.alexandria', 'note-move.json')), { code: 'ENOENT' });
        let updated = 0;
        for (let i = 1; i <= total; i++) {
          const text = await fs.readFile(at(dir, `b${String(i).padStart(3, '0')}.md`), 'utf8');
          if (text === `Note ${i} links to [[Moved]].\n`) updated += 1;
        }
        assert.equal(updated, total, `${c.name}: restart must finish all ${total} links, got ${updated}`);
      } finally {
        resetAtomicFsHooks();
        if (srv) await srv.close().catch(() => {});
        closeAllNoteIndexes();
      }
    }
  });
} finally {
  closeAllNoteIndexes();
  await fs.rm(tmp, { recursive: true, force: true, maxRetries: 5 }).catch(() => {});
}
console.log(`failed: ${failed}`);
process.exitCode = failed ? 1 : 0;
