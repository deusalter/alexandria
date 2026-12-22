#!/usr/bin/env node
// A chapter that changed here and in Obsidian exists twice after the next move. Both are shown: as two versions of
// one chapter, and where nobody can say of which, as a chapter of its own.
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { startServer } from '../server/index.mjs';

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

const root = await fs.mkdtemp(path.join(os.tmpdir(), 'alexandria-kept-'));
const dir = path.join(root, 'archive');
const vault = path.join(root, 'vault');
const inVault = async (name, text) => {
  await fs.mkdir(path.join(vault, 'Novel'), { recursive: true });
  await fs.writeFile(path.join(vault, 'Novel', `${name}.md`), text);
};

let srv = null;
try {
  srv = await startServer({ archiveDir: dir, port: 0 });
  const base = `http://127.0.0.1:${srv.port}`;
  const ask = async (method, url, body) => {
    const res = await fetch(base + url, {
      method,
      headers: { 'X-Alexandria-Token': srv.token, Origin: base, 'Content-Type': 'application/json' },
      ...(body ? { body: JSON.stringify(body) } : {}),
    });
    assert.ok(res.ok, `${method} ${url}: ${res.status} ${res.ok ? '' : await res.text()}`);
    return res.json();
  };
  const moveIn = async () =>
    (await ask('POST', '/api/notes/import/obsidian/run', { vaultPath: vault, folders: [{ path: 'Novel', action: 'manuscript' }] })).report;
  await inVault('01 Arrival', 'The ship came in.\n');
  await inVault('02 Harbour', 'Ropes and salt.\n');
  await inVault('03 Storm', 'It broke at night.\n');
  await moveIn();
  const [ms] = await fs.readdir(path.join(dir, 'manuscripts'));
  const files = async () => (await fs.readdir(path.join(dir, 'manuscripts', ms))).filter((n) => n.endsWith('.md'));
  const draft = async () => {
    const d = await ask('GET', `/api/manuscripts/${ms}/draft`);
    return d.manuscript.chapters.map((c) => [c.title, d.texts[String(c.n).padStart(2, '0')]?.text ?? null]);
  };
  const write = async (n, text, title) => ask('PUT', `/api/manuscripts/${ms}/chapters/${n}`, { text, ...(title ? { title } : {}) });
  const versions = async () => (await ask('GET', '/api/sync/conflicts')).conflicts;
  const titles = async () => (await draft()).map(([t]) => t);

  await check('it is shown as the other version of its chapter, each time it changed', async () => {
    await write(2, 'Ropes, salt, and me.\n');
    await inVault('02 Harbour', 'Ropes, salt, and tar.\n');
    assert.equal((await moveIn()).conflicts.length, 1);
    await inVault('02 Harbour', 'Ropes, salt, tar, and gulls.\n');
    assert.equal((await moveIn()).conflicts.length, 1);
    const two = await versions();
    assert.equal(two.length, 2, JSON.stringify(two.map((c) => c.otherRelPath)));
    for (const c of two) assert.deepEqual([c.provider, c.openRoute, c.domain], ['obsidian', `#studio/${ms}/02`, 'manuscript']);
    const words = [];
    for (const c of two) {
      const { conflict } = await ask('GET', `/api/sync/conflicts/${c.id}`);
      assert.deepEqual([conflict.current.text, conflict.other.by], ['Ropes, salt, and me.\n', 'Obsidian']);
      words.push(conflict.other.text);
    }
    assert.deepEqual(words.sort(), ['Ropes, salt, and tar.\n', 'Ropes, salt, tar, and gulls.\n']);
    assert.deepEqual(await draft(), [['Arrival', 'The ship came in.\n'], ['Harbour', 'Ropes, salt, and me.\n'], ['Storm', 'It broke at night.\n']], 'The draft is as you left it');
  });

  await check('each can be kept: one as a page of its own, one in place of yours', async () => {
    const [a, b] = await versions();
    await ask('POST', `/api/sync/conflicts/${a.id}/resolve`, { choice: 'keep-both' });
    assert.equal((await draft()).length, 4);
    await ask('POST', `/api/sync/conflicts/${b.id}/resolve`, { choice: 'keep-other' });
    assert.deepEqual(await versions(), []);
    const all = (await draft()).map(([, text]) => text).sort();
    assert.deepEqual(all, ['It broke at night.\n', 'Ropes, salt, and tar.\n', 'Ropes, salt, tar, and gulls.\n', 'The ship came in.\n']);
    assert.ok((await fs.readdir(path.join(dir, '.trash'), { recursive: true })).length > 0, 'What you wrote is in the trash');
  });

  await check('it stays beside its chapter when a chapter put in before it changes the numbers', async () => {
    await write(3, 'It broke at noon.\n');
    await inVault('03 Storm', 'It broke at dawn.\n');
    assert.equal((await moveIn()).conflicts.length, 1);
    await inVault('00 Before', 'Nobody knew yet.\n');
    await moveIn();
    const [c, ...more] = await versions();
    assert.equal(more.length, 0);
    const { conflict } = await ask('GET', `/api/sync/conflicts/${c.id}`);
    assert.deepEqual([conflict.current.text, conflict.other.text], ['It broke at noon.\n', 'It broke at dawn.\n']);
  });

  await check('when its chapter has another title since, it is a chapter of its own, and can be written on', async () => {
    const before = await titles();
    const storm = before.indexOf('Storm') + 1;
    await write(storm, 'It broke at noon.\n', 'The Gale');
    assert.deepEqual(await versions(), []);
    const now = await draft();
    assert.equal(now.length, before.length + 1);
    assert.ok(now.some(([title, text]) => title === 'The Gale' && text === 'It broke at noon.\n'), JSON.stringify(now));
    const at = now.findIndex(([, text]) => text === 'It broke at dawn.\n');
    assert.ok(at >= 0, JSON.stringify(now));
    const d = await ask('GET', `/api/manuscripts/${ms}/draft`);
    // As the Studio saves it.
    const nn = (c) => String(c.n).padStart(2, '0');
    await ask('PUT', `/api/manuscripts/${ms}/draft`, {
      base: Object.fromEntries(Object.entries(d.texts).map(([k, t]) => [k, t.rev])),
      order: d.manuscript.chapters.map((c) => ({ n: c.n, title: c.title })),
      texts: { [nn(d.manuscript.chapters[at])]: 'It broke at dawn, and again.\n' },
    });
    const after = await draft();
    assert.equal(after.length, now.length, JSON.stringify([after, await files()]));
    assert.ok(after.some(([, text]) => text === 'It broke at dawn, and again.\n'));
    assert.ok(after.some(([title, text]) => title === 'The Gale' && text === 'It broke at noon.\n'), 'And yours is as it was');
  });

  await check('one from an earlier version, whose name ends in 2, is shown too', async () => {
    const file = (await files()).find((n) => /arrival/.test(n));
    await fs.writeFile(path.join(dir, 'manuscripts', ms, file.replace('.md', ' (from Obsidian 2025-06-01) 2.md')), 'The ship did not come.\n');
    const two = await versions();
    assert.deepEqual(two.map((c) => [c.provider, path.posix.basename(c.relPath)]), [['obsidian', file]]);
  });
} finally {
  if (srv) await srv.close();
  await fs.rm(root, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 }).catch(() => {});
}
console.log(`failed: ${failed}`);
process.exit(failed ? 1 : 0);
