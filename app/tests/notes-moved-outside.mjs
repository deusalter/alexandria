#!/usr/bin/env node
// A private note stays private when another program gives it, or its folder, another name, and what you open stays open.
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { startServer } from '../server/index.mjs';
import { createMcpDispatcher } from '../server/mcp/server.mjs';
import { learnNoteRules } from '../server/notes/moved-outside.mjs';
import { isNoteAllowedForAgents } from '../server/notes/privacy.mjs';

let failed = 0;
async function check(name, fn) {
  try {
    await fn();
    console.log(`PASS: ${name}`);
  } catch (err) {
    failed += 1;
    console.log(`FAIL: ${name} — ${String(err?.message || err).replace(/\s+/g, ' ').trim()}`);
  }
}

const root = await fs.mkdtemp(path.join(os.tmpdir(), 'alexandria-notes-moved-'));
const dir = path.join(root, 'archive');
const at = (rel) => path.join(dir, 'memory', 'notes', ...rel.split('/'));
const text = (what) => `# A page\n\nThe quince of ${what}, and enough other words that nobody takes it for an empty page.\n`;
const put = async (rel, what) => {
  await fs.mkdir(path.dirname(at(rel)), { recursive: true });
  await fs.writeFile(at(rel), text(what));
};
const move = async (from, to) => {
  await fs.mkdir(path.dirname(at(to)), { recursive: true });
  // Windows refuses it while somebody reads a file in there; whoever moves it tries again.
  for (let n = 0; ; n += 1) {
    try {
      return await fs.rename(at(from), at(to));
    } catch (err) {
      if (n > 50 || !['EPERM', 'EBUSY', 'EACCES'].includes(err.code)) throw err;
      await new Promise((r) => setTimeout(r, 40));
    }
  }
};
let srv = null;
const open = async () => { srv = await startServer({ archiveDir: dir, port: 0 }); };
const ask = async (method, url, body) => {
  const base = `http://127.0.0.1:${srv.port}`;
  const res = await fetch(base + url, {
    method,
    headers: { 'X-Alexandria-Token': srv.token, Origin: base, 'Content-Type': 'application/json' },
    ...(body ? { body: JSON.stringify(body) } : {}),
  });
  assert.ok(res.ok, `${method} ${url}: ${res.status} ${res.ok ? '' : await res.text()}`);
  return res.json();
};
const shut = (ref) => ask('POST', '/api/privacy/exclusions', { ref });
const until = async (fn, what) => {
  const end = Date.now() + 8000;
  for (;;) {
    try {
      return await fn();
    } catch (err) {
      if (Date.now() > end) throw new Error(`${what}: ${err.message}`);
      await new Promise((r) => setTimeout(r, 60));
    }
  }
};
/** What the app says of these notes: true is private. Waits until it knows where they are now. */
const are = (wanted, what) => until(async () => {
  const got = {};
  for (const rel of Object.keys(wanted)) got[rel] = !(await isNoteAllowedForAgents(dir, rel));
  assert.deepEqual(got, wanted);
}, what);
const prints = async () => JSON.parse(await fs.readFile(path.join(dir, '.alexandria', 'note-prints.json'), 'utf8'));
/** The app remembers what the private notes hold a moment after they are marked. */
const known = (...rels) => until(async () => {
  const { files } = await prints();
  for (const rel of rels) assert.equal((await fs.stat(at(rel))).size, files[rel]?.size, rel);
}, 'Remembered');

try {
  await put('V/Secret.md', 'one');
  await put('V/Shut/In.md', 'two');
  await put('V/Shut/Deep/Down.md', 'three');
  await put('V/Open.md', 'four');
  await put('Way/Inner/Shut/Low.md', 'five');
  await open();

  await check('a private note, and a private folder, keep their rules under another name', async () => {
    await shut('note:V/Secret.md');
    await shut('note-folder:V/Shut');
    await shut('note-folder:Way/Inner/Shut');
    await known('V/Secret.md', 'V/Shut/In.md', 'V/Shut/Deep/Down.md', 'Way/Inner/Shut/Low.md');
    await move('V/Secret.md', 'V/Other.md');
    await move('V/Shut', 'V/Elsewhere');
    await move('Way', 'Path');
    await are({ 'V/Other.md': true, 'V/Elsewhere/In.md': true, 'V/Elsewhere/Deep/Down.md': true, 'Path/Inner/Shut/Low.md': true, 'V/Open.md': false }, 'Renamed');
    await are({ 'V/Elsewhere/New.md': true, 'Path/Inner/Shut/New.md': true, 'Path/Inner/New.md': false, 'V/New.md': false }, 'What is written there later');
    const { items } = await ask('GET', '/api/privacy/exclusions');
    assert.deepEqual(items.map((x) => x.ref).sort(), ['note-folder:Path/Inner/Shut', 'note-folder:V/Elsewhere', 'note:V/Other.md'], 'One rule each');
  });

  await check('a note that is taken out of a private folder, written in and renamed, or copied, stays private', async () => {
    await known('V/Elsewhere/In.md', 'V/Other.md');
    await move('V/Elsewhere/In.md', 'V/Taken out.md');
    await are({ 'V/Taken out.md': true, 'V/Elsewhere/Deep/Down.md': true }, 'Taken out');
    await fs.appendFile(at('V/Taken out.md'), 'One more line.\n');
    await known('V/Taken out.md');
    await move('V/Taken out.md', 'Path/Third name.md');
    await are({ 'Path/Third name.md': true }, 'Written in, then renamed');
    await fs.copyFile(at('V/Other.md'), at('V/A copy.md'));
    await are({ 'V/A copy.md': true, 'V/Other.md': true }, 'Copied');
  });

  await check('what you open stays open, and what you move in the app is as private as its new place', async () => {
    await ask('DELETE', '/api/privacy/exclusions?ref=note:V/A copy.md');
    await are({ 'V/A copy.md': false, 'V/Other.md': true }, 'Opened');
    await put('V/Elsewhere/Going.md', 'six');
    await known('V/Elsewhere/Going.md');
    await ask('POST', '/api/notes/move', { from: 'V/Elsewhere/Going.md', to: 'V/Gone.md' });
    await put('V/Short.md', 'seven');
    await until(async () => assert.ok((await prints()).seen.includes('V/Short.md')), 'Seen');
    await are({ 'V/Gone.md': false, 'V/A copy.md': false, 'V/Short.md': false }, 'Moved in the app');
  });

  await check('an agent outside that asks while the app is closed is told nothing of them either', async () => {
    await known('V/Other.md', 'V/Elsewhere/Deep/Down.md');
    await srv.close();
    const mcp = createMcpDispatcher({ archiveDir: dir, agent: 'claude' });
    const told = async () => {
      const said = JSON.stringify((await mcp.handleMessage({ jsonrpc: '2.0', id: 1, method: 'tools/call', params: { name: 'search_archive', arguments: { query: 'quince' } } })).result);
      return ['one', 'three', 'four'].filter((what) => said.includes(`quince of ${what},`));
    };
    try {
      await fs.rm(at('V/A copy.md'));
      await move('V/Other.md', 'Renamed.md');
      await move('V/Elsewhere', 'Moved');
      // Its index follows the files a moment later.
      await until(async () => assert.deepEqual(await told(), ['four']), 'The open one is found');
      for (let i = 0; i < 15; i += 1) {
        assert.deepEqual(await told(), ['four'], 'Renamed before it asked, or while it asks');
        if (i === 5) await move('Renamed.md', 'Again.md');
        await new Promise((r) => setTimeout(r, 60));
      }
      // What cannot be learnt keeps every note closed.
      const locks = path.join(dir, '.alexandria', 'locks');
      await fs.rm(locks, { recursive: true, force: true });
      await fs.writeFile(locks, '');
      await move('Again.md', 'Last.md');
      assert.deepEqual(await told(), [], 'Nothing can be learnt');
      await fs.rm(locks);
      await until(async () => assert.deepEqual(await told(), ['four']), 'Learnt later');
    } finally {
      await mcp.close?.();
      await open();
    }
    await are({ 'Last.md': true, 'Moved/Deep/Down.md': true, 'V/Open.md': false }, 'With the app again');
  });

  await check('renamed while nothing runs, they are known when the app starts', async () => {
    await known('Last.md', 'Moved/Deep/Down.md');
    await srv.close();
    await move('Last.md', 'Overnight.md');
    await move('Moved', 'V/Night');
    await open();
    await are({ 'Overnight.md': true, 'V/Night/Deep/Down.md': true, 'V/Open.md': false }, 'After the start');
  });
  await check('a note taken out of a private folder into an open one takes nothing else along', async () => {
    await put('Private/Diary.md', 'the diary');
    await put('Public/Page.md', 'the page');
    await are({ 'Public/Page.md': false }, 'New');
    await shut('note-folder:Private');
    await known('Private/Diary.md');
    await move('Private/Diary.md', 'Public/Diary.md');
    await are({ 'Public/Diary.md': true, 'Public/Page.md': false, 'Private/New.md': true }, 'Taken out, and its folder is still there');
    await known('Public/Diary.md');
    await put('Private/Second.md', 'the second');
    await known('Private/Second.md');
    await move('Private/Second.md', 'Public/Second.md');
    await fs.rmdir(at('Private'));
    await are({ 'Public/Second.md': true, 'Public/Page.md': false }, 'Taken out, and its folder is gone');
  });

  await check('what you opened stays open under its next names, also when it was the only private one', async () => {
    await put('Shelf/Lone.md', 'the lone one');
    await are({ 'Shelf/Lone.md': false }, 'New');
    await shut('note:Shelf/Lone.md');
    await known('Shelf/Lone.md');
    await move('Shelf/Lone.md', 'Shelf/Second name.md');
    await are({ 'Shelf/Second name.md': true }, 'Renamed');
    await known('Shelf/Second name.md');
    await ask('DELETE', '/api/privacy/exclusions?ref=note:Shelf/Second name.md');
    await until(async () => assert.ok((await prints()).open['Shelf/Second name.md']), 'Known as opened');
    for (const [from, to] of [['Second', 'Third'], ['Third', 'Fourth']]) {
      await move(`Shelf/${from} name.md`, `Shelf/${to} name.md`);
      await until(async () => assert.ok((await prints()).seen.includes(`Shelf/${to} name.md`)), 'Seen');
      await are({ [`Shelf/${to} name.md`]: false }, `Opened, then ${to}`);
    }
  });

  await check('other kinds of files, copies of a sync program, and a note laid over another one', async () => {
    await put('Kinds/Board.canvas', 'the board');
    await put('Kinds/Long.markdown', 'the long one');
    await put('Kinds/Secret.md', 'the secret');
    await put("Kinds/Secret (Ann's conflicted copy 2026-01-01).md", 'the copy');
    await put('Kinds/Plain.md', 'something plain');
    await put('Drawn/Only.canvas', 'the drawing');
    for (const ref of ['note:Kinds/Board.canvas', 'note:Kinds/Long.markdown', 'note:Kinds/Secret.md', 'note-folder:Drawn']) await shut(ref);
    await known('Kinds/Board.canvas', 'Kinds/Long.markdown', 'Kinds/Secret.md', "Kinds/Secret (Ann's conflicted copy 2026-01-01).md", 'Drawn/Only.canvas');
    await until(async () => assert.ok((await prints()).seen.includes('Kinds/Plain.md')), 'Seen');
    await move('Kinds/Board.canvas', 'Kinds/Table.canvas');
    await move('Kinds/Long.markdown', 'Kinds/Long.md');
    await move('Drawn', 'Painted');
    await are({ 'Kinds/Table.canvas': true, 'Kinds/Long.md': true, 'Painted/Only.canvas': true }, 'Other kinds');
    await move('Kinds/Secret.md', 'Kinds/Plain.md');
    await are({ 'Kinds/Plain.md': true, "Kinds/Secret (Ann's conflicted copy 2026-01-01).md": true }, 'Laid over an open one; the copy stays behind');
  });

  await check('other words and another name at once, and a short note', async () => {
    await put('Quick/Plan.md', 'the plan');
    await fs.writeFile(at('Quick/Key.md'), 'Key 12\n');
    await put('Quick/Free.md', 'the free one');
    await shut('note:Quick/Plan.md');
    await shut('note:Quick/Key.md');
    await known('Quick/Plan.md', 'Quick/Key.md');
    await move('Quick/Key.md', 'Quick/Lock.md');
    await are({ 'Quick/Lock.md': true, 'Quick/Free.md': false }, 'A short one');
    await known('Quick/Lock.md');
    await srv.close();
    await fs.appendFile(at('Quick/Plan.md'), 'And more.\n');
    await move('Quick/Plan.md', 'Quick/Idea.md');
    await open();
    await are({ 'Quick/Idea.md': true, 'Quick/Free.md': false }, 'Both at once');
  });
  await check('what another program writes into a private note, or lays over one you opened, stays private', async () => {
    const pages = { 'Laid/Open.md': 'an old page', 'Laid/Shut/May.md': 'an allowed page', 'Laid/Kept.md': 'a page there is twice', 'Laid/Twin.md': 'a page there is twice', 'Laid/First.md': 'the first hidden page', 'Laid/Second.md': 'the second hidden page', 'Laid/Written.md': 'a page to write in' };
    for (const [rel, what] of Object.entries(pages)) await put(rel, what);
    for (const ref of ['note:Laid/Open.md', 'note:Laid/Kept.md', 'note:Laid/Twin.md', 'note:Laid/First.md', 'note:Laid/Second.md', 'note:Laid/Written.md', 'note-folder:Laid/Shut']) await shut(ref);
    await known(...Object.keys(pages));
    for (const rel of ['Laid/Open.md', 'Laid/Kept.md']) await ask('DELETE', `/api/privacy/exclusions?ref=note:${rel}`);
    await ask('POST', '/api/privacy/exclusions', { ref: 'note:Laid/Shut/May.md', allow: true });
    await are({ 'Laid/Open.md': false, 'Laid/Kept.md': false, 'Laid/Shut/May.md': false, 'Laid/First.md': true }, 'Opened');
    await until(async () => { const { open } = await prints(); for (const rel of ['Laid/Open.md', 'Laid/Kept.md', 'Laid/Shut/May.md']) assert.ok(open[rel], rel); }, 'Written down');
    await srv.close();
    const mcp = createMcpDispatcher({ archiveDir: dir, agent: 'claude' });
    const read = async (rel) => JSON.stringify((await mcp.handleMessage({ jsonrpc: '2.0', id: 1, method: 'tools/call', params: { name: 'read_passage', arguments: { ref: `note:${rel}` } } })).result);
    try {
      assert.match(await read('Laid/Open.md'), /quince of an old page/);
      await move('Laid/First.md', 'Laid/Open.md');
      assert.doesNotMatch(await read('Laid/Open.md'), /quince/, 'Laid over one you opened');
      await move('Laid/Second.md', 'Laid/Shut/May.md');
      assert.doesNotMatch(await read('Laid/Shut/May.md'), /quince/, 'Laid over one that agents may read in a private folder');
      await fs.rm(at('Laid/Twin.md'));
      const later = new Date(Date.now() + 5000);
      await fs.utimes(at('Laid/Kept.md'), later, later);
      assert.match(await read('Laid/Kept.md'), /quince of a page there is twice/, 'What you opened stays open, though a private one with its words is gone');
      await put('Laid/Written.md', 'other words from another program');
      assert.doesNotMatch(await read('Laid/Written.md'), /quince/, 'Written in');
      await move('Laid/Written.md', 'Elsewhere/Another name.md');
      assert.doesNotMatch(await read('Elsewhere/Another name.md'), /quince/, 'Written in, then moved');
    } finally {
      await mcp.close?.();
      await open();
    }
    await are({ 'Laid/Open.md': true, 'Laid/Shut/May.md': true, 'Laid/Kept.md': false, 'Elsewhere/Another name.md': true }, 'With the app again');
  });

  await check('renamed in the middle of a look, and a new name that cannot be read at first', async () => {
    await srv.close();
    const { stat } = fs;
    /** What happens to a note at the moment it is looked at. */
    const when = (rel, run) => {
      let done = false;
      fs.stat = async (file, ...rest) => {
        if (!done && path.resolve(String(file)) === path.resolve(at(rel))) {
          done = true;
          await run();
        }
        return stat(file, ...rest);
      };
      return () => assert.ok(done, `${rel} was looked at`);
    };
    try {
      await put('Mid/Kept.md', 'the middle');
      await put('Mid/Shut/In.md', 'the inner one');
      const rules = path.join(dir, 'privacy', 'exclusions.json');
      const doc = JSON.parse(await fs.readFile(rules, 'utf8'));
      doc.items.push({ ref: 'note:Mid/Kept.md' }, { ref: 'note-folder:Mid/Shut' });
      await fs.writeFile(rules, JSON.stringify(doc));
      assert.equal(await learnNoteRules(dir), true);
      for (const [from, to] of [['Mid/Kept.md', 'Mid/Other place.md'], ['Mid/Shut/In.md', 'Mid/Out.md']]) {
        const looked = when(from, () => move(from, to));
        await learnNoteRules(dir);
        looked();
        fs.stat = stat;
        await learnNoteRules(dir);
        assert.equal(await isNoteAllowedForAgents(dir, to), false, to);
      }
      await move('Mid/Out.md', 'Far.md');
      const looked = when('Far.md', () => { throw Object.assign(new Error('held'), { code: 'EBUSY' }); });
      assert.equal(await learnNoteRules(dir), false, 'It says that one could not be read');
      looked();
      fs.stat = stat;
      assert.equal(await learnNoteRules(dir), true);
      assert.equal(await isNoteAllowedForAgents(dir, 'Far.md'), false, 'Read the next time');
    } finally {
      fs.stat = stat;
    }
  });
} finally {
  await srv?.close().catch(() => {});
  await fs.rm(root, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 });
}
console.log(`failed: ${failed}`);
if (failed) process.exitCode = 1;
