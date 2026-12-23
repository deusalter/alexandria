#!/usr/bin/env node
// A chapter that you closed to agents stays closed under the number that you see, also when it is a file that you put
// among the chapters yourself: an earlier turn of a conversation that holds its words is not sent again.
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';

import { ensureArchiveLayout } from '../server/archive.mjs';
import { filterPriorTurnsForPrivacy } from '../server/agents/threads.mjs';
import { getDraft, saveDraft } from '../server/manuscripts/draft.mjs';
import { setExclusion } from '../server/memory/index.mjs';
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
  return { dir, id, chapter };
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

  // What sync programs call the version of another computer, and that of a third beside it.
  const COPIES = ["epilogue (Desk's conflicted copy 2025-03-01).md", 'epilogue.sync-conflict-20250301-120000-ABCDEFG.md', "epilogue (Desk's conflicted copy 2025-03-01) (Laptop's conflicted copy 2025-03-02).md"];
  for (const copy of COPIES) {
    await check(`and the version of it that another computer left beside it, as ${copy}`, async () => {
      const { dir, id, chapter } = await draftWith('epilogue.md'), at = path.join(dir, 'manuscripts', id);
      await fs.rename(path.join(at, 'epilogue.md'), path.join(at, copy));
      if (copy === COPIES[2]) await fs.writeFile(path.join(at, COPIES[0]), 'It is written anew.\n');
      await fs.writeFile(path.join(at, 'epilogue.md'), 'It is written anew, and shorter.\n');
      await setExclusion(dir, chapter.id, true);
      assert.deepEqual(await sentAgain(dir), ['two']);
      // The Studio gives the chapter a file of its own name, and later another title. The copy keeps its name.
      for (const title of ['Epilogue', 'The End']) {
        const { texts } = await getDraft(dir, id);
        assert.deepEqual(Object.keys(texts), ['01', '02']);
        await saveDraft(dir, id, { base: Object.fromEntries(Object.entries(texts).map(([k, v]) => [k, v.rev])), order: [{ n: 1, title: 'One' }, { n: 2, title }], texts: { '02': `Now it is called ${title}.\n` } });
        assert.ok(!(await fs.readdir(at)).includes('epilogue.md'));
        assert.deepEqual(await sentAgain(dir), ['two'], `saved as ${title}`);
      }
    });
  }

  await check('and when two chapters had the name that it was made from, one of them closed', async () => {
    const { dir, id } = await draftWith("epilogue (Desk's conflicted copy 2025-03-01).md"), file = path.join(dir, 'manuscripts', id, 'manuscript.json');
    const meta = JSON.parse(await fs.readFile(file, 'utf8'));
    for (const n of [2, 3]) {
      await fs.writeFile(path.join(dir, 'manuscripts', id, `0${n}-part.md`), `Part ${n}.\n`);
      meta.chapters.push({ id: `${id}/0${n}`, manuscriptId: id, n, title: `Part ${n}`, file: `0${n}-part.md`, formerFiles: ['Epilogue.md'] });
    }
    await fs.writeFile(file, JSON.stringify({ ...meta, nextN: 4 }));
    assert.deepEqual(await sentAgain(dir), ['one', 'two']);
    await setExclusion(dir, `${id}/03`, true);
    assert.deepEqual(await sentAgain(dir), ['two']);
  });
} finally {
  await fs.rm(root, { recursive: true, force: true });
}

console.log(`failed: ${failed}`);
process.exit(failed ? 1 : 0);
