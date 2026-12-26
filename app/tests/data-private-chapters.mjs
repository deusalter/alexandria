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
  return { dir, id, chapter };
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
  /** The chapter that you closed is saved from the Studio under the title "The End", with other words. */
  const savedAnew = async (dir, id) => {
    const { manuscript, texts } = await getDraft(dir, id);
    await saveDraft(dir, id, { base: Object.fromEntries(Object.entries(texts).map(([k, v]) => [k, v.rev])), order: manuscript.chapters.map(({ n, title }) => ({ n, title: n === 2 ? 'The End' : title })), texts: { '02': 'It is written anew.\n' } });
  };

  // Those that count as copies only while the file they were made from is there, and one that is kept by its number.
  for (const [name, copy] of [
    ['epilogue.md', 'epilogue-DESKTOP-ABC1234.md'],
    ['2025-03-05-third.md', '2025-03-05-third-LAPTOP-12345678.md'],
    ['epilogue.md', 'epilogue (from Obsidian 2025-03-01).md'],
    ['02-old.md', '02-old (from Obsidian 2025-03-01).md'],
  ]) {
    await check(`and as ${copy}, also when it is shown as a chapter once the first is saved`, async () => {
      const { dir, id, chapter } = await draftWith(name);
      const at = path.join(dir, 'manuscripts', id);
      await fs.rename(path.join(at, name), path.join(at, copy));
      await fs.writeFile(path.join(at, name), 'Short.\n');
      await setExclusion(dir, chapter.id, true);
      assert.deepEqual(await sentAgain(dir), ['two'], 'before');
      await savedAnew(dir, id);
      if (copy.includes('02-old')) await fs.writeFile(path.join(at, '02-earlier.md'), 'What a rename left.\n');
      assert.deepEqual(await sentAgain(dir), ['two'], 'after');
    });
  }

  // Saved once more, it has a name of its own, and no longer says what it was made from.
  for (const [name, copy, beside] of [
    ['epilogue.md', 'epilogue-DESKTOP-ABC1234.md'],
    ['epilogue.md', 'epilogue-LAPTOP-GAMING.md'],
    ['epilogue.md', 'epilogue (from Obsidian 2025-03-01).md'],
    ['epilogue.md', "epilogue (Desk's conflicted copy 2025-03-01)-DESKTOP-ABC1234.md"],
    ['02-old.md', '02-old (from Obsidian 2025-03-01).md', '02-earlier.md'],
  ]) {
    await check(`and as ${copy}, when that has become a chapter and is saved as one`, async () => {
      const { dir, id, chapter } = await draftWith(name);
      const at = path.join(dir, 'manuscripts', id);
      await fs.writeFile(path.join(at, name), 'Short.\n');
      await setExclusion(dir, chapter.id, true);
      await savedAnew(dir, id);
      await fs.writeFile(path.join(at, copy), `${SHUT}\n`);
      if (beside) await fs.writeFile(path.join(at, beside), 'What a rename left.\n');
      await savedAnew(dir, id);
      const { file } = (await getDraft(dir, id)).manuscript.chapters[2];
      assert.notEqual(file, copy);
      assert.equal(await fs.readFile(path.join(at, file), 'utf8'), `${SHUT}\n`);
      assert.deepEqual(await sentAgain(dir), ['two'], file);
      await fs.rename(path.join(at, file), path.join(at, file.replace('.md', " (Desk's conflicted copy 2025-03-05).md")));
      await fs.writeFile(path.join(at, file), 'Other words.\n');
      assert.deepEqual(await sentAgain(dir), ['two'], 'and a copy of that');
    });
  }
  await check('a chapter whose number is not one counts by the name of its file', async () => {
    for (const n of [null, '', 0]) {
      const { dir, id } = await draftWith('epilogue.md'), file = path.join(dir, 'manuscripts', id, 'manuscript.json');
      const meta = JSON.parse(await fs.readFile(file, 'utf8'));
      meta.chapters.push({ n, title: 'Blank', file: 'epilogue.md' });
      await fs.writeFile(file, JSON.stringify(meta));
      await setExclusion(dir, `${id}/epilogue`, true);
      assert.deepEqual(await sentAgain(dir), ['two'], JSON.stringify(n));
    }
  });

  await check('and when it arrives only after the first was saved under another name', async () => {
    for (const copy of ['epilogue-MacBook-Pro.md', 'epilogue-DESKTOP-ABC1234.md', "epilogue (Desk's conflicted copy 2025-03-01).md"]) {
      const { dir, id, chapter } = await draftWith('epilogue.md');
      await setExclusion(dir, chapter.id, true);
      await savedAnew(dir, id);
      assert.deepEqual(await sentAgain(dir), ['one', 'two'], 'the words are nowhere');
      await fs.writeFile(path.join(dir, 'manuscripts', id, copy), `${SHUT}\n`);
      assert.deepEqual(await sentAgain(dir), ['two'], copy);
    }
  });

  await check('a new file with the name that a closed chapter had takes neither its copy nor its earlier words from it', async () => {
    const { dir, id, chapter } = await draftWith('epilogue.md');
    const at = path.join(dir, 'manuscripts', id);
    await fs.copyFile(path.join(at, 'epilogue.md'), path.join(at, "epilogue (Desk's conflicted copy 2025-03-01).md"));
    await setExclusion(dir, chapter.id, true);
    await savedAnew(dir, id);
    await fs.writeFile(path.join(at, 'epilogue.md'), `${OPEN}\n`);
    assert.equal((await getDraft(dir, id)).manuscript.chapters[2].file, 'epilogue.md');
    assert.deepEqual(await sentAgain(dir), ['two'], 'the new one itself is open');
  });

  await check('what a rename left, or a sync program brought back, belongs to the chapter that had that name', async () => {
    for (const name of ['epilogue.md', '2025-03-05-second.md']) {
      const { dir, id, chapter } = await draftWith(name);
      await setExclusion(dir, chapter.id, true);
      await savedAnew(dir, id);
      await fs.writeFile(path.join(dir, 'manuscripts', id, name), `${SHUT}\n`);
      assert.equal((await getDraft(dir, id)).manuscript.chapters.length, 2);
      assert.deepEqual(await sentAgain(dir), ['two'], name);
    }
  });

  await check('a copy beside a chapter whose own file is gone, or is written with other capitals', async () => {
    for (const there of [null, 'epilogue.md']) {
      const { dir, id } = await draftWith("epilogue (Desk's conflicted copy 2025-03-01).md");
      const at = path.join(dir, 'manuscripts', id), file = path.join(at, 'manuscript.json');
      if (there) await fs.writeFile(path.join(at, there), 'Short.\n');
      const meta = JSON.parse(await fs.readFile(file, 'utf8'));
      meta.chapters.push({ id: `${id}/02`, manuscriptId: id, n: 2, title: 'Epilogue', file: 'Epilogue.md' });
      await fs.writeFile(file, JSON.stringify({ ...meta, nextN: 3 }));
      await setExclusion(dir, `${id}/02`, true);
      assert.deepEqual(await sentAgain(dir), ['two'], `beside ${there}`);
    }
  });
} finally {
  await fs.rm(root, { recursive: true, force: true });
}

console.log(`failed: ${failed}`);
process.exit(failed ? 1 : 0);
