#!/usr/bin/env node
// Two computers changed what agents may read before they met: private on either is private, from the moment the other
// computer's file is here, and nobody is asked to choose between two files of settings. Made-up archives only.
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';

import { startServer } from '../server/index.mjs';
import { closeArchiveIndex } from '../server/index-db.mjs';
import { createMcpDispatcher } from '../server/mcp/server.mjs';
import { idsOfEntries } from '../server/sync/pages.mjs';
import { getExclusions, learnEntryRules, loadArchiveExclusionMap, matchExclusion, setAllowance, setExclusion } from '../server/memory/privacy.mjs';
import { closeNoteIndex } from '../server/notes/index-db.mjs';
import { evaluateAgentAccess } from '../server/notes/privacy.mjs';
import { reconcileSyncArchive } from '../server/sync/engine.mjs';
import { joinRules } from '../server/sync/rules.mjs';
import { setRulesCopyQuietMs } from '../server/sync/rules-journal.mjs';

let failed = 0;
const check = async (name, fn) => {
  try {
    await fn();
    console.log(`PASS: ${name}`);
  } catch (err) {
    failed += 1;
    console.log(`FAIL: ${name} — ${String(err?.message || err).replace(/\s+/g, ' ').slice(0, 400)}`);
  }
};

const tmp = await fs.mkdtemp(path.join(os.tmpdir(), 'alexandria-two-rules-'));
const list = (refs) => refs.map((ref) => ({ ref, kind: 'item', label: '', added: '2026-05-01' }));
const written = (items, allow = [], more = {}) => JSON.stringify({ version: 1, updated: '2026-05-01T10:00:00.000Z', items: list(items), allow: list(allow), ...more }, null, 2);
const NOTES = ['Here/Opal', 'There/Pearl', 'Both/Onyx', 'Both/Deep/Beryl', 'Plain/Tallow'];

/** An archive as this computer has it, with the rules it wrote. `reads` asks as an agent for each note, and for the book. */
async function made(name, rules, run) {
  const dir = path.join(tmp, name);
  const at = (rel) => path.join(dir, rel);
  const put = async (rel, words) => {
    await fs.mkdir(path.dirname(at(rel)), { recursive: true });
    await fs.writeFile(at(rel), words);
  };
  for (const n of NOTES) await put(`memory/notes/${n}.md`, `# ${n}\n\nThe quince of ${n.split('/').pop()} stood by the wall for a very long time.\n`);
  await put('books/w-pilots/meta.json', JSON.stringify({ id: 'w-pilots', title: 'The Pilots', author: 'A. Pell', year: 1900, textIds: ['t-pilots-1'] }));
  await put('books/w-pilots/text/001.json', JSON.stringify({ id: 't-pilots-1', workId: 'w-pilots', title: 'One', blocks: [{ id: 't-pilots-1:1', n: 1, kind: 'p', text: 'The quince of Pilots stood in the harbour, and it was a long winter.' }] }));
  if (rules) await put('privacy/exclusions.json', rules);
  let srv = null;
  const start = async () => (srv = await startServer({ archiveDir: dir, port: 0 }));
  const ask = async (method, url, body) => {
    const res = await fetch(`http://${srv.host}:${srv.port}${url}`, { method, headers: { 'X-Alexandria-Token': srv.token, 'Content-Type': 'application/json' }, body: body && JSON.stringify(body) });
    assert.ok(res.ok, `${method} ${url} answered ${res.status}`);
    return res.json();
  };
  const reads = async () => {
    const mcp = createMcpDispatcher({ archiveDir: dir, agent: 'claude' });
    const tool = async (tool, args) => JSON.stringify(await mcp.handleMessage({ jsonrpc: '2.0', id: 1, method: 'tools/call', params: { name: tool, arguments: args } }));
    const out = new Set([...(await tool('search_archive', { query: 'quince' })).matchAll(/quince of (\w+)/g)].map((m) => m[1]));
    for (const ref of [...NOTES.map((n) => `note:${n}.md`), 't-pilots-1:1']) for (const m of (await tool('read_passage', { ref })).matchAll(/quince of (\w+)/g)) out.add(m[1]);
    await mcp.close?.();
    return [...out].sort().join(' ');
  };
  const files = async () => (await fs.readdir(at('privacy'))).filter((n) => n.startsWith('exclusions'));
  /** The sync has made one file of all there were. */
  const settled = async () => {
    const one = async () => (await files()).length === 1 && !(await fs.readFile(at('privacy/exclusions.json'), 'utf8')).includes('<<<<');
    for (const end = Date.now() + 15000; !(await one()); await new Promise((r) => setTimeout(r, 50))) assert.ok(Date.now() < end, 'the sync did not make one file');
  };
  try {
    await run({ at, put, start, ask, reads, files, settled });
  } finally {
    await srv?.close();
    closeNoteIndex(dir);
    closeArchiveIndex(dir);
  }
}
const HERE = written(['note-folder:Here']);
const THERE = written(['note-folder:There', 'w-pilots']);

setRulesCopyQuietMs(0);
try {
  await check('the app is closed: an agent outside is told nothing of what either computer closed, whatever the sync program calls its file', async () => {
    const names = ['exclusions.sync-conflict-20260502-101010-ABCDEFG.json', "exclusions (Ann's conflicted copy 2026-05-02).json", 'exclusions-DESKTOP-AB12CDE.json', 'exclusions 2.json'];
    await Promise.all(names.map((name, i) => made(`closed-${i}`, HERE, async ({ put, reads }) => {
      assert.equal(await reads(), 'Beryl Onyx Pearl Pilots Tallow', 'before');
      await put(`privacy/${name}`, THERE);
      assert.equal(await reads(), 'Beryl Onyx Tallow', name);
    })));
  });

  await check('the app is open: one file comes of the two, Settings has both, and there are no two versions to choose from', () =>
    made('open', HERE, async ({ at, put, start, ask, reads, settled }) => {
      await start();
      await put('privacy/exclusions.sync-conflict-20260502-101010-ABCDEFG.json', THERE);
      assert.equal(await reads(), 'Beryl Onyx Tallow', 'at once');
      await settled();
      assert.equal(await reads(), 'Beryl Onyx Tallow');
      assert.deepEqual((await ask('GET', '/api/privacy/exclusions')).items.map((x) => x.ref), ['note-folder:Here', 'note-folder:There', 'w-pilots']);
      assert.deepEqual((await ask('GET', '/api/sync/conflicts')).conflicts, []);
      const trash = await fs.readdir(at('.trash'), { recursive: true });
      assert.ok(trash.some((n) => n.includes('sync-conflict')), 'the other computer\'s file is in the trash');
    }));

  await check('git wrote both into one file: the same', () =>
    made('git', `<<<<<<< HEAD\n${HERE}\n=======\n${THERE}\n>>>>>>> other\n`, async ({ start, ask, reads, settled }) => {
      assert.equal(await reads(), 'Beryl Onyx Tallow', 'the app is closed');
      await start();
      assert.deepEqual((await ask('GET', '/api/sync/conflicts')).conflicts, []); // as a window does when it opens
      await settled();
      assert.equal(await reads(), 'Beryl Onyx Tallow');
    }));

  await check('the other computer\'s file is here before this one\'s: it holds, and becomes the file', () =>
    Promise.all(['exclusions.sync-conflict-20260502-101010-ABCDEFG.json', 'exclusions 2.json'].map((name, i) => made(`alone-${i}`, null, async ({ put, start, ask, reads, settled }) => {
      await put(`privacy/${name}`, THERE);
      assert.equal(await reads(), 'Beryl Onyx Opal Tallow', 'the app is closed');
      await start();
      await ask('GET', '/api/sync/conflicts');
      assert.equal(await reads(), 'Beryl Onyx Opal Tallow');
      if (i) return; // a name that anybody may have given stays as it is until you change a rule
      await settled();
      assert.equal(await reads(), 'Beryl Onyx Opal Tallow');
    }))));

  await check('three computers, or git and a sync program at once: one pass makes one file and asks nothing', () =>
    Promise.all([HERE, `\uFEFF<<<<<<< HEAD\n${HERE}\n=======\n${HERE}\n>>>>>>> other\n`].map((mine, i) => made(`three-${i}`, mine, async ({ at, put, reads, files }) => {
      if (i) assert.equal((await reconcileSyncArchive(at('.'), { autoMerge: true, cleanCache: false })).status.incomplete.length, 0, 'also with a mark at its start');
      await put('privacy/exclusions.sync-conflict-20260502-101010-ABCDEFG.json', THERE);
      await put('privacy/exclusions.sync-conflict-20260502-101011-HIJKLMN.json', written(['note-folder:Both']));
      const { conflicts, status } = await reconcileSyncArchive(at('.'), { autoMerge: true, cleanCache: false });
      assert.deepEqual([conflicts, status.incomplete], [[], []]);
      assert.deepEqual(await files(), ['exclusions.json']);
      assert.equal(await reads(), 'Tallow');
    }))));

  await check('what you open while the other file still lies there is open, and stays so', () =>
    made('meanwhile', HERE, async ({ put, start, ask, reads, files }) => {
      await start();
      await put('privacy/exclusions.sync-conflict-20260502-101010-ABCDEFG.json', THERE);
      await ask('DELETE', '/api/privacy/exclusions?ref=w-pilots');
      await ask('PUT', '/api/notes/privacy', { folder: 'There', allowAgents: true });
      assert.equal(await reads(), 'Beryl Onyx Pearl Pilots Tallow');
      assert.deepEqual(await files(), ['exclusions.json']);
    }));

  await check('the app is open and git writes two into the file, or a Mac puts its own beside it: one comes of them without a question', () =>
    Promise.all([
      ['exclusions.json', `<<<<<<< HEAD\n${HERE}\n=======\n${THERE}\n>>>>>>> other\n`],
      ['exclusions-iMac.json', THERE],
    ].map(([name, words], i) => made(`seen-${i}`, HERE, async ({ put, start, reads, settled }) => {
      await start();
      await put(`privacy/${name}`, words);
      await settled();
      assert.equal(await reads(), 'Beryl Onyx Tallow');
    }))));

  await check('two entries that had one id on two computers: each stays private by itself when you open the other', () =>
    made('entries', null, async ({ at, put, start, ask }) => {
      const day = 'h-2026-05-01';
      await put('memory/yours/2026-05-01-aardvark.md', `---\nid: ${day}\ndate: 2026-05-01\n---\n\nThe sorrel of Aardvark.\n`);
      await put('memory/yours/2026-05-01-zebra.md', '---\ndate: 2026-05-01\n---\n\nThe sorrel of Zebra.\n');
      const rule = (more) => JSON.stringify({ version: 1, items: [{ ref: day, kind: 'memory', label: '', added: '2026-05-01', ...more }], allow: [] });
      await put('privacy/exclusions.json', rule({ files: ['2026-05-01-zebra.md'] }));
      await put('privacy/exclusions.sync-conflict-20260502-101010-ABCDEFG.json', rule({}));
      const read = async () => {
        const mcp = createMcpDispatcher({ archiveDir: path.dirname(at('x')), agent: 'claude' });
        const said = JSON.stringify(await mcp.handleMessage({ jsonrpc: '2.0', id: 1, method: 'tools/call', params: { name: 'search_archive', arguments: { query: 'sorrel' } } }));
        await mcp.close?.();
        return [...new Set([...said.matchAll(/sorrel of (\w+)/g)].map((m) => m[1]))].sort().join(' ');
      };
      assert.equal(await read(), '', 'both are private');
      await start();
      const { given } = await idsOfEntries(at('memory/yours'));
      const zebra = [...given].find(([, x]) => x.file.includes('zebra'))[0];
      const open = async (ref) => { // as Settings does it
        await ask('DELETE', `/api/privacy/exclusions?ref=${ref}`);
        await ask('POST', '/api/privacy/exclusions', { ref, allow: true });
      };
      await open(zebra);
      assert.equal(await read(), 'Zebra');
      await ask('POST', '/api/privacy/exclusions', { ref: zebra });
      await open(day);
      assert.equal(await read(), 'Aardvark');
    }));

  // The id of a day belongs to the entry in whose file it is written, and is lent to another that has none.
  const DAY = 'h-2026-05-01';
  const entry = (name, id) => `---\n${id ? `id: ${DAY}\n` : ''}date: 2026-05-01\n---\n\nThe sorrel of ${name}.\n`;
  const closed = (more) => JSON.stringify({ version: 1, items: [{ ref: DAY, kind: 'memory', label: '', added: '2026-05-01', ...more }], allow: [] });
  /** The entries an agent may read, as `matchExclusion` has it when the rules have learnt what they can. */
  const openIn = async (dir) => {
    await learnEntryRules(dir);
    const [rules, map, { given }] = [await getExclusions(dir), await loadArchiveExclusionMap(dir), await idsOfEntries(path.join(dir, 'memory/yours'))];
    return [...given].filter(([id]) => !matchExclusion(rules, id, { kind: 'memory' }, map)).map(([, x]) => x.file.slice(11, -3)).sort().join(' ');
  };
  const open = async (dir, name) => { // as Settings does it
    const { given } = await idsOfEntries(path.join(dir, 'memory/yours'));
    const ref = [...given].find(([, x]) => x.file.includes(name))[0];
    await setExclusion(dir, ref, false);
    await setAllowance(dir, ref, true);
  };
  const close = async (dir, name) => {
    const { given } = await idsOfEntries(path.join(dir, 'memory/yours'));
    await setExclusion(dir, [...given].find(([, x]) => x.file.includes(name))[0], true);
  };
  const COPY = 'privacy/exclusions.sync-conflict-20260502-101010-ABCDEFG.json';

  await check('the one without an id comes first by its name: opening it opens nothing else, nor does opening the other', () =>
    made('first', closed({ files: ['2026-05-01-aardvark.md'] }), async ({ at, put }) => {
      const dir = at('.');
      await put('memory/yours/2026-05-01-aardvark.md', entry('Aardvark'));
      await put('memory/yours/2026-05-01-zebra.md', entry('Zebra', true));
      await put(COPY, closed({}));
      assert.equal(await openIn(dir), '');
      await open(dir, 'aardvark');
      assert.equal(await openIn(dir), 'aardvark');
      await close(dir, 'aardvark');
      await open(dir, 'zebra');
      assert.equal(await openIn(dir), 'zebra');
      await open(dir, 'aardvark');
      assert.equal(await openIn(dir), 'aardvark zebra', 'and both, when you open both');
    }));

  await check('the rule is here before its entry: it waits, whatever you open meanwhile', async () => {
    for (const [i, early] of [true, false].entries()) {
      await made(`before-${i}`, closed({ files: ['2026-05-01-zebra.md'] }), async ({ at, put }) => {
        const dir = at('.');
        await put('memory/yours/2026-05-01-zebra.md', entry('Zebra'));
        await put(COPY, closed({}));
        assert.equal(await openIn(dir), '');
        if (early) await open(dir, 'zebra');
        if (early) assert.equal(await openIn(dir), 'zebra');
        await put('memory/yours/2026-05-01-aardvark.md', entry('Aardvark', true));
        assert.equal(await openIn(dir), early ? 'zebra' : '');
        if (!early) await open(dir, 'zebra');
        assert.equal(await openIn(dir), 'zebra');
        await open(dir, 'aardvark');
        assert.equal(await openIn(dir), 'aardvark zebra');
      });
    }
  });

  await check('one computer, and only the one with the id was closed: another that is lent the id opens by itself', () =>
    made('lent', null, async ({ at, put }) => {
      const dir = at('.');
      await put('memory/yours/2026-05-01-zebra.md', entry('Zebra', true));
      await close(dir, 'zebra');
      await put('memory/yours/2026-05-01-aardvark.md', entry('Aardvark'));
      await openIn(dir);
      await open(dir, 'aardvark');
      assert.equal(await openIn(dir), 'aardvark');
      await fs.rename(at('memory/yours/2026-05-01-zebra.md'), at('zebra.md'));
      assert.equal(await openIn(dir), 'aardvark');
      await fs.rename(at('zebra.md'), at('memory/yours/2026-05-01-zebra.md'));
      assert.equal(await openIn(dir), 'aardvark');
    }));

  await check('whatever comes and goes, and in whatever order you close and open: what you closed last stays closed, and what you open is open', async () => {
    let seed = 7;
    const any = (from) => from[(seed = (seed * 48271) % 2147483647) % from.length];
    const names = ['aardvark', 'marmot', 'zebra'];
    for (let round = 0; round < 40; round++) {
      await made(`any-${round}`, null, async ({ at, put }) => {
        const dir = at('.');
        const file = (name) => `memory/yours/2026-05-01-${name}.md`;
        const bearer = any(names);
        const here = new Set();
        const shut = new Set();
        const did = [`${bearer} has the id`];
        for (let step = 0; step < 12; step++) {
          const name = any(names);
          const what = here.has(name) ? any(['close', 'close', 'open', 'open', 'leave', 'other']) : 'come';
          did.push(`${what} ${name}`);
          if (what === 'come') { await put(file(name), entry(name, name === bearer)); here.add(name); }
          if (what === 'leave') { await fs.rm(at(file(name))); here.delete(name); }
          if (what === 'close') { await close(dir, name); shut.add(name); }
          if (what === 'open') { await open(dir, name); shut.delete(name); }
          // The other computer has only this one, and closed it: its rules come beside those here.
          if (what === 'other') { await put(COPY, closed(name === bearer ? {} : { files: [`2026-05-01-${name}.md`] })); shut.add(name); }
          const readable = (await openIn(dir)).split(' ');
          for (const x of here) if (shut.has(x)) assert.ok(!readable.includes(x), `${x} can be read: ${did.join(', ')}`);
          if (what === 'open') assert.ok(readable.includes(name), `${name} did not open: ${did.join(', ')} ${await fs.readFile(at('privacy/exclusions.json'), 'utf8')}`);
        }
      });
    }
  });

  await check('opened on one computer only: private until you open it again, and then it stays open', () =>
    made('opened', written(['note-folder:Both'], ['note-folder:Both/Deep']), async ({ put, start, ask, reads, settled }) => {
      await start();
      assert.equal(await reads(), 'Beryl Opal Pearl Pilots Tallow', 'before');
      await put('privacy/exclusions.sync-conflict-20260502-101010-ABCDEFG.json', written(['note-folder:Both', 'note-folder:There']));
      await settled();
      assert.equal(await reads(), 'Opal Pilots Tallow');
      await ask('PUT', '/api/notes/privacy', { folder: 'Both/Deep', allowAgents: true });
      assert.equal(await reads(), 'Beryl Opal Pilots Tallow', 'opened again');
    }));

  await check('a file that has not come whole takes nothing away, and holds once it has', () =>
    made('half', HERE, async ({ put, start, reads, files, settled }) => {
      await start();
      const name = 'privacy/exclusions.sync-conflict-20260502-101010-ABCDEFG.json';
      await put(name, THERE.slice(0, 90));
      assert.equal(await reads(), 'Beryl Onyx Pearl Pilots Tallow');
      assert.equal((await files()).length, 2);
      await put(name, THERE);
      assert.equal(await reads(), 'Beryl Onyx Tallow');
      await settled();
    }));

  await check('whatever the two wrote: nothing is open that is private on either, both computers write the same, and the same twice changes nothing', () => {
    let seed = 11;
    const any = (from) => from[(seed = (seed * 48271) % 2147483647) % from.length];
    const folders = ['.', 'A', 'A/B', 'a/b/C', 'D'];
    const names = ['Top.md', 'A/One.md', 'A/B/One.md', 'A/B/C/One.md', "A/B/One (Ann's conflicted copy 2026-01-01).md", 'D/One.md'];
    const others = ['w-one', 'ms-one', 'h-2026-05-01', 'h-ferry'];
    const refs = [...folders.map((f) => `note-folder:${f}`), ...names.map((n) => `note:${n}`), ...others];
    const some = (from, most) => [...new Set(Array.from({ length: any([...Array(most + 1).keys()]) }, () => any(from)))]
      .map((ref) => ({ ref, kind: 'item', label: any(['', 'One']), added: any(['2026-05-01', '2026-05-02']), ...(ref.startsWith('h-') && any([0, 1]) ? { files: [any(['ferry.md', 'boat.md'])], ...any([{}, { id: 'h-own' }, { id: 'h-other' }]) } : ref.startsWith('h-') && any([0, 0, 1]) ? { id: ref } : {}) }));
    const doc = () => ({ version: 1, updated: any(['2026-05-01T10:00:00.000Z', '2026-05-02T10:00:00.000Z']), items: some([...refs, 'all:linked-notes', 'all:memory'], 4), allow: some(refs, 5), allowedUnisolatedAgents: some(['claude', 'codex'], 2).map((x) => x.ref) });
    const open = (rules, ref) => !matchExclusion(rules, ref) && (!ref.startsWith('note:') || evaluateAgentAccess(rules, ref.slice(5)).allowed);
    let kept = 0;
    for (let round = 0; round < 3000; round++) {
      const [a, b] = [doc(), doc()];
      const both = joinRules(a, b);
      assert.equal(JSON.stringify(joinRules(b, a)), JSON.stringify(both), `the other way round: ${JSON.stringify([a, b])}`);
      assert.equal(JSON.stringify(joinRules(both, both)), JSON.stringify(both), `twice: ${JSON.stringify([a, b])}`);
      for (const id of both.allowedUnisolatedAgents) assert.ok(a.allowedUnisolatedAgents.includes(id) && b.allowedUnisolatedAgents.includes(id));
      const same = joinRules(a, a);
      for (const ref of [...names.map((n) => `note:${n}`), ...others]) {
        if (open(both, ref)) kept += 1;
        assert.ok(!open(both, ref) || (open(a, ref) && open(b, ref)), `${ref} is open: ${JSON.stringify([a, b])}`);
        assert.equal(open(same, ref), open(a, ref), `${ref} in one and the same: ${JSON.stringify(a)}`);
      }
      const files = [...a.items, ...b.items].filter((x) => x.files).flatMap((x) => x.files);
      for (const f of files) assert.ok(both.items.some((x) => x.files?.includes(f)), 'a rule keeps the names of its files');
      for (const x of [...a.items, ...b.items].filter((x) => x.ref.startsWith('h-'))) {
        assert.ok(x.files || both.items.some((y) => y.ref === x.ref && !y.files), `${x.ref} is about the one that has the id: ${JSON.stringify([a, b])}`);
        assert.ok(!x.id || both.items.some((y) => y.id === x.id && (!x.files || y.files?.includes(x.files[0]))), 'and the id that is written in the file');
      }
    }
    assert.ok(kept > 5000, `only ${kept} were open`);
  });
} finally {
  setRulesCopyQuietMs(null);
  await fs.rm(tmp, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 });
}
console.log(`failed: ${failed}`);
process.exitCode = failed ? 1 : 0;
