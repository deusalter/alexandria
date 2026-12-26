#!/usr/bin/env node
// An entry whose file has no `id` is known by its day, and another entry of that day can change that. The search and
// the discoveries must know it by the id the page shows, or a private entry is told to an agent under its old one.
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { startServer } from '../server/index.mjs';
import { ArchiveIndex, memoryEntries, withArchiveIndex } from '../server/index-db.mjs';
import { idsOfEntries } from '../server/sync/pages.mjs';
import { createMcpDispatcher } from '../server/mcp/server.mjs';

const root = await fs.mkdtemp(path.join(os.tmpdir(), 'alexandria-entry-ids-'));
const dir = path.join(root, 'archive');
const file = (name) => path.join(dir, 'memory', 'yours', `${name}.md`);
const put = async (name, date) => {
  await fs.mkdir(path.dirname(file(name)), { recursive: true });
  await fs.writeFile(file(name), `---\ndate: ${date}\ntitle: ${name}\n---\n\nThe zarf of ${name}.\n`);
};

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

let srv = null;
const ask = async (method, url, body) => {
  const base = `http://127.0.0.1:${srv.port}`;
  const res = await fetch(base + url, {
    method,
    headers: { 'X-Alexandria-Token': srv.token, Origin: base, 'Content-Type': 'application/json' },
    ...(body ? { body: JSON.stringify(body) } : {}),
  });
  assert.ok(res.ok, `${method} ${url}: ${res.status}`);
  return res.json();
};
const shown = async () => Object.fromEntries((await ask('GET', '/api/corpus.json')).memories.map((m) => [m.title, m.id]));
const when = async (test) => {
  const end = Date.now() + 6000;
  let ids = await shown();
  while (!test(ids) && Date.now() < end) {
    await new Promise((r) => setTimeout(r, 40));
    ids = await shown();
  }
  assert.ok(test(ids), JSON.stringify(ids));
  return ids;
};
/** The ids of the rows that the search and the discoveries read. */
const rows = () => withArchiveIndex(dir, (idx) => {
  const of = (sql) => Object.fromEntries(idx.db.prepare(sql).all().map((r) => [path.basename(r.at, '.md'), r.id]));
  const entries = of('SELECT rel_path AS at, id FROM memories');
  assert.deepEqual(of("SELECT rel_path AS at, json_extract(data_json, '$.id') AS id FROM memories"), entries);
  assert.deepEqual(of("SELECT ref_key AS at, entity_id AS id FROM search_docs WHERE kind = 'memory'"), entries);
  return entries;
});
/** The entries whose words an agent finds. */
const found = async () => {
  const mcp = createMcpDispatcher({ archiveDir: dir, agent: 'claude' });
  try {
    const { result } = await mcp.handleMessage({ jsonrpc: '2.0', id: 1, method: 'tools/call', params: { name: 'search_archive', arguments: { query: 'zarf' } } });
    return ['Fern', 'Gorse'].filter((n) => JSON.stringify(result).includes(`of ${n}`));
  } finally {
    mcp.close?.();
  }
};

try {
  await put('Gorse', '2025-04-08');
  srv = await startServer({ archiveDir: dir, port: 0 });
  await when((ids) => ids.Gorse === 'h-2025-04-08');
  await put('Fern', '2025-04-08');
  const ids = await when((all) => all.Fern && all.Gorse === 'h-2025-04-08-gorse');

  await check('an entry has the same id everywhere after another of that day came', async () => {
    assert.deepEqual(await rows(), ids);
  });

  await check('a private one is not found by an agent, and the other is', async () => {
    assert.deepEqual(await found(), ['Fern', 'Gorse']);
    await ask('POST', '/api/privacy/exclusions', { ref: ids.Gorse });
    assert.deepEqual(await found(), ['Fern']);
  });

  await check('when all your days are private and one is open, only that one is found', async () => {
    await ask('POST', '/api/privacy/exclusions', { ref: 'all:memory' });
    await ask('POST', '/api/privacy/exclusions', { ref: ids.Fern, allow: true });
    assert.deepEqual(await found(), ['Fern']);
    await ask('DELETE', '/api/privacy/exclusions?ref=all:memory');
  });

  await check('an index from before, with the old ids in it, is put right at the start', async () => {
    await srv.close();
    await withArchiveIndex(dir, (idx) => {
      idx.db.exec("UPDATE memories SET id = 'h-2025-04-08' WHERE rel_path LIKE '%Gorse.md'");
      idx.db.exec("UPDATE search_docs SET entity_id = 'h-2025-04-08' WHERE ref_key LIKE '%Gorse.md'");
    });
    srv = await startServer({ archiveDir: dir, port: 0 });
    await when((all) => all.Gorse === ids.Gorse);
    assert.deepEqual(await found(), ['Fern']);
    assert.deepEqual(await rows(), ids);
  });

  await check('and when the other one goes', async () => {
    await fs.unlink(file('Fern'));
    const now = await when((all) => !all.Fern);
    assert.equal(now.Gorse, 'h-2025-04-08');
    assert.deepEqual(await rows(), now);
  });
  await check('the page and the privacy rules read the head of an entry the same way, however it is written', async () => {
    const other = path.join(root, 'heads');
    const yours = path.join(other, 'memory', 'yours');
    await fs.mkdir(yours, { recursive: true });
    const heads = {
      Null: 'date: null', Tilde: 'date: ~', Row: 'date: [2025-05-01]', Rows: 'date:\n  - 2025-05-02', Yes: 'date: true', Empty: 'date:',
      Quoted: 'date: "2025-05-03"', Twice: 'date: 2025-05-04\ndate: 2025-05-05', Said: 'date: 2025-05-06', Words: 'date: last spring',
      NoId: 'id: null\ndate: 2025-05-07', RowId: 'id: [h-row]\ndate: 2025-05-08', OwnId: "id: 'h-own'", Untitled: 'date: 2025-05-06\ntitle: ""',
      Marks: 'date: 2025-05-06\ntitle: "The \\"old\\" quay"', NullTitle: 'date: 2025-05-06\ntitle: null',
      Long: `motifs: [${'far, '.repeat(5000)}near]\ndate: 2025-05-06\ntitle: At the end`,
    };
    let day = 1;
    for (const [name, head] of Object.entries(heads)) {
      await fs.writeFile(path.join(yours, `${name}.md`), `---\n${head}\n---\n\nWords.\n`);
      const at = new Date(2025, 5, day++, 12);
      await fs.utimes(path.join(yours, `${name}.md`), at, at);
    }
    await fs.writeFile(path.join(yours, 'Open.md'), '---\ndate: 2025-05-09\n---and on\n\nNo head.\n');
    const page = await withArchiveIndex(other, async (idx) => {
      await idx.sync();
      return Object.fromEntries(memoryEntries(idx.db).map(({ rel_path: rel, m }) => [path.basename(rel), m.id]));
    });
    const rules = Object.fromEntries([...(await idsOfEntries(yours)).given].map(([id, { file: name }]) => [name, id]));
    assert.equal(Object.keys(page).length, Object.keys(heads).length + 1);
    assert.deepEqual(rules, page);
  });
  await check('closing in the middle of a look at the files ends it quietly', async () => {
    await srv.close();
    srv = null;
    for (const [look, asked] of [
      ['all the files', { force: true }],
      ['one file', { dirtyPaths: new Set(['memory/yours/Gorse.md']) }],
    ]) {
      const idx = new ArchiveIndex(dir);
      await idx.sync();
      const read = idx._syncSingleMemoryFile.bind(idx);
      let closed = false;
      idx._syncSingleMemoryFile = async (...args) => {
        const stats = await read(...args);
        // The last entry was read: here the app closes.
        if (!closed && (args[0] === 'Gorse.md' || String(args[0]).endsWith('/Gorse.md'))) {
          closed = true;
          idx.close();
        }
        return stats;
      };
      await assert.doesNotReject(idx.sync(asked), look);
      assert.ok(closed, look);
    }
  });
} finally {
  if (srv) await srv.close();
  await fs.rm(root, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 }).catch(() => {});
}
console.log(`failed: ${failed}`);
process.exit(failed ? 1 : 0);
