#!/usr/bin/env node
// A chapter that you closed to agents stays closed under the number that you see, also when it is a file that you put
// among the chapters yourself: an earlier turn of a conversation that holds its words is not sent again.
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';

import { ensureArchiveLayout } from '../server/archive.mjs';
import { filterPriorTurnsForPrivacy } from '../server/agents/threads.mjs';
import { startServer } from '../server/index.mjs';
import { getDraft, saveDraft } from '../server/manuscripts/draft.mjs';
import { getExclusions, setExclusion } from '../server/memory/index.mjs';
import { createManuscript } from '../server/writes.mjs';

let failed = 0;
let made = 0;
const root = await fs.mkdtemp(path.join(os.tmpdir(), 'alexandria-private-chapters-'));
const OPEN = 'The harbour lies open to the north, and everybody knows it.';
const SHUT = 'What I never told my brother about the winter in Trieste.';

async function check(name, fn) {
  try {
    await fn();
    console.log(`PASS: ${name}`);
  } catch (err) {
    failed += 1;
    console.log(`FAIL: ${name} — ${String(err?.message || err).replace(/\s+/g, ' ').slice(0, 600)}`);
  }
}

/** A draft with one open chapter, and the file `name` beside it that was never saved from the Studio. */
async function draftWith(name) {
  const dir = path.join(root, String((made += 1)));
  await ensureArchiveLayout(dir);
  const { manuscript: { id } } = await createManuscript(dir, { title: 'Coast' });
  const { texts } = await getDraft(dir, id);
  await saveDraft(dir, id, { base: Object.fromEntries(Object.entries(texts).map(([k, v]) => [k, v.rev])), order: [{ n: 1, title: 'One' }], texts: { '01': `${OPEN}\n` } });
  await fs.writeFile(path.join(dir, 'manuscripts', id, name), `${SHUT}\n`);
  const chapter = (await getDraft(dir, id)).manuscript.chapters[1];
  return { dir, chapter };
}
/** The app on that archive, for what is said through it. */
async function served(dir, chapter) {
  const id = chapter.id.split('/')[0];
  const server = await startServer({ archiveDir: dir, port: 0 });
  return {
    id,
    at: path.join(dir, 'manuscripts', id),
    say: async (body) => {
      const res = await fetch(`http://127.0.0.1:${server.port}/api/privacy/exclusions`, { method: 'POST', headers: { 'Content-Type': 'application/json', 'X-Alexandria-Token': server.token }, body: JSON.stringify(body) });
      assert.equal(res.status, 200, await res.text());
    },
    shown: async () => Object.fromEntries((await getDraft(dir, id)).manuscript.chapters.map((c) => [c.file, c.id])),
    close: () => server.close(),
  };
}
const turns = [{ id: 'one', by: 'you', text: `Is this clear? ${SHUT}` }, { id: 'two', by: 'you', text: `And this? ${OPEN}` }];
const sentAgain = async (dir) => (await filterPriorTurnsForPrivacy(dir, null, turns)).allowed.map((t) => t.id);

try {
  for (const name of ['epilogue.md', '2025-03-05-second.md', '01 - again.md', '02-two.md']) {
    await check(`${name}, closed under the number that you see, is not sent again`, async () => {
      const { dir, chapter } = await draftWith(name);
      assert.deepEqual(await sentAgain(dir), ['one', 'two'], 'while it is open');
      await setExclusion(dir, chapter.id, true);
      assert.deepEqual(await sentAgain(dir), ['two'], `${chapter.id} is closed`);
    });
  }

  await check('and the version of it that another computer left beside it', async () => {
    const { dir, chapter } = await draftWith('epilogue.md');
    const at = path.join(dir, 'manuscripts', chapter.id.split('/')[0]);
    await fs.rename(path.join(at, 'epilogue.md'), path.join(at, 'epilogue (conflicted copy 2025-03-01).md'));
    await fs.writeFile(path.join(at, 'epilogue.md'), 'It is written anew, and shorter.\n');
    await setExclusion(dir, chapter.id, true);
    assert.deepEqual(await sentAgain(dir), ['two']);
  });
  await check('and it stays that chapter when another file of yours comes before it', async () => {
    const { dir, chapter } = await draftWith('epilogue.md');
    const { id, at, say, shown, close } = await served(dir, chapter);
    try {
      await say({ ref: chapter.id });
      await fs.writeFile(path.join(at, 'aardvark.md'), 'Nobody minds this one.\n');
      assert.equal((await shown())['epilogue.md'], chapter.id, 'the number');
      assert.deepEqual(await sentAgain(dir), ['two']);

      // The other way about: the draft is closed, and one chapter of it open.
      const open = (await shown())['aardvark.md'];
      await say({ ref: id });
      await say({ ref: open, allow: true });
      await fs.writeFile(path.join(at, 'aaa.md'), `${OPEN}\n`);
      assert.equal((await shown())['aardvark.md'], open, 'the number of the open one');
    } finally {
      await close();
    }
  });
  for (const beside of [[], ['epilogue.md']]) {
    await check(`and so does one kept from Obsidian whose own chapter is gone${beside.length ? ', beside a file of yours' : ''}`, async () => {
      const kept = '02-secret (from Obsidian 2026-01-01).md';
      const { dir, chapter } = await draftWith(kept);
      const { at, say, shown, close } = await served(dir, chapter);
      try {
        for (const name of beside) await fs.writeFile(path.join(at, name), `${OPEN}\n`);
        const n = (await shown())[kept];
        await say({ ref: n });
        assert.equal((await shown())[kept], n, 'the number, as soon as it is closed');
        await fs.writeFile(path.join(at, '00-preface.md'), 'Nobody minds this one.\n');
        assert.equal((await shown())[kept], n, 'the number, with another file before it');
        assert.deepEqual(await sentAgain(dir), ['two']);
      } finally {
        await close();
      }
    });
  }
  await check('a rule that you take away, and one for a draft whose list cannot be read, leave the list as it is', async () => {
    const { dir, chapter } = await draftWith('epilogue.md');
    const { at, say, close } = await served(dir, chapter);
    const list = path.join(at, 'manuscript.json');
    try {
      const before = await fs.readFile(list, 'utf8');
      await say({ ref: chapter.id, excluded: false });
      assert.equal(await fs.readFile(list, 'utf8'), before, 'the rule taken away');
      await fs.writeFile(list, '{ "id": ');
      await say({ ref: chapter.id });
      assert.equal(await fs.readFile(list, 'utf8'), '{ "id": ');
      assert.ok((await getExclusions(dir)).items.some((x) => x.ref === chapter.id), 'the rule is made');
    } finally {
      await close();
    }
  });
} finally {
  await fs.rm(root, { recursive: true, force: true });
}

console.log(`failed: ${failed}`);
process.exit(failed ? 1 : 0);
