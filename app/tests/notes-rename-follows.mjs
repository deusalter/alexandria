// A note you rename takes the links to it along, also those in your chapters and in your days.
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { moveNoteOrFolder } from '../server/notes/store.mjs';
import { beginMove, finishMove } from '../server/notes/half-moved.mjs';
import { contentRevision } from '../server/fs-atomic.mjs';
import { getVersion, listVersions } from '../server/manuscripts/versions.mjs';
import { closeNoteIndex } from '../server/notes/index-db.mjs';
import { closeArchiveIndex } from '../server/index-db.mjs';

const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'alexandria-rename-'));
const put = async (rel, words) => { const f = path.join(dir, ...rel.split('/')); await fs.mkdir(path.dirname(f), { recursive: true }); await fs.writeFile(f, words); };
const read = (rel) => fs.readFile(path.join(dir, ...rel.split('/')), 'utf8');
let failed = 0;
try {
  await put('memory/notes/Characters/Maren Vell.md', '---\naliases: [Maren]\n---\n\nKeeps the lamp.\n');
  await put('memory/notes/Plans/Arc.md', '[[Maren Vell]] leaves in [[01 Frost]].\n');
  const ONE = '---\npov: "[[Maren Vell]]"\n---\n\n[[Maren Vell|Maren]] went, and [[Maren]] came back. [[Maren Vell]] said nothing. Maren Vell is not a link here.\n';
  const TWO = 'Nothing of her, but [[Someone Else]].\r\n';
  await put('manuscripts/ms-glass/01-frost.md', ONE);
  await put('manuscripts/ms-glass/02-flood.md', TWO);
  await put('manuscripts/ms-glass/manuscript.json', JSON.stringify({ id: 'ms-glass', title: 'Glass', words: 99, chapters: [{ id: 'ms-glass/01', n: 1, title: 'Frost', file: '01-frost.md', words: 90 }, { id: 'ms-glass/02', n: 2, title: 'Flood', file: '02-flood.md', words: 9 }] }));
  await put('memory/yours/2026-12-20-a-day.md', '---\nid: h-2026-12-20\ndate: 2026-12-20\n---\n\nWrote [[Characters/Maren Vell]] all day.\n');

  const done = await moveNoteOrFolder(dir, 'Characters/Maren Vell.md', 'Characters/Maren Vale.md');

  assert.equal(await read('manuscripts/ms-glass/01-frost.md'), ONE.replace('pov: "[[Maren Vell]]"', 'pov: "[[Maren Vale]]"').replace('[[Maren Vell|Maren]]', '[[Maren Vale|Maren]]').replace('[[Maren Vell]] said', '[[Maren Vale]] said'), 'the links follow; other words and another name of hers stay');
  assert.equal(await read('manuscripts/ms-glass/02-flood.md'), TWO, 'a chapter without the link is not touched');
  assert.match(await read('memory/yours/2026-12-20-a-day.md'), /\[\[(Characters\/)?Maren Vale\]\] all day/);
  assert.match(await read('memory/notes/Plans/Arc.md'), /^\[\[Maren Vale\]\] leaves in \[\[01 Frost\]\]\./);
  const meta = JSON.parse(await read('manuscripts/ms-glass/manuscript.json'));
  assert.equal(meta.words, meta.chapters[0].words + meta.chapters[1].words);
  assert.deepEqual(done.updatedFiles.map((f) => f.path), ['Plans/Arc.md']);
  assert.deepEqual(done.updatedBeyond.map((f) => f.path).sort(), ['manuscripts/ms-glass/01-frost.md', 'memory/yours/2026-12-20-a-day.md']);
  console.log('PASS a renamed note takes the links in chapters and days with it');

  // The draft from before is a version of it, with the links as they were.
  const [version] = await listVersions(dir, 'ms-glass');
  assert.equal((await getVersion(dir, 'ms-glass', version.id)).texts['01'].text ?? (await getVersion(dir, 'ms-glass', version.id)).texts['01'], ONE);
  console.log('PASS the draft from before the rename is kept as a version');

  // A picture of the chapter's own stays its own, also when the notes have a folder and a picture of the same names.
  await put('memory/notes/pictures/lamp.png', 'one'); await put('manuscripts/ms-glass/pictures/lamp.png', 'two'); await put('manuscripts/ms-glass/02-flood.md', '![A lamp](pictures/lamp.png)\n');
  await moveNoteOrFolder(dir, 'pictures', 'drawings');
  assert.equal(await read('manuscripts/ms-glass/02-flood.md'), '![A lamp](pictures/lamp.png)\n');
  console.log('PASS a picture of the chapter stays when a folder of the notes gets another name');

  // The app stopped right after the note had moved: the links in chapters and days are changed when it starts again,
  // and a chapter that says something else by now is left alone.
  const day = await read('memory/yours/2026-12-20-a-day.md'), one = await read('manuscripts/ms-glass/01-frost.md');
  await beginMove(dir, { from: 'Characters/Maren Vale.md', to: 'Characters/Maren Holt.md', isDir: false, writes: [], beyond: [
    { path: 'memory/yours/2026-12-20-a-day.md', was: contentRevision(day), text: day.replace('Maren Vale', 'Maren Holt') },
    { path: 'manuscripts/ms-glass/01-frost.md', was: contentRevision('something else'), text: 'not this' }] });
  await fs.rename(path.join(dir, 'memory/notes/Characters/Maren Vale.md'), path.join(dir, 'memory/notes/Characters/Maren Holt.md'));
  await finishMove(dir);
  assert.equal(await read('memory/yours/2026-12-20-a-day.md'), day.replace('Maren Vale', 'Maren Holt'));
  assert.equal(await read('manuscripts/ms-glass/01-frost.md'), one);
  console.log('PASS a move the app did not live to end is ended in chapters and days too');

  // When a note opens with a heading that IS its name, renaming updates that heading too, and one undo restores both.
  await put('memory/notes/Study/Winter Notes.md', '---\ntags: [season]\n---\r\n\r\n# Winter Notes\r\n\r\nCold air.\r\n');
  const ren = await moveNoteOrFolder(dir, 'Study/Winter Notes.md', 'Study/Spring Notes.md');
  assert.equal(ren.headingUpdated, true, 'matching leading heading should be marked updated');
  assert.deepEqual(ren.updatedFiles, [], 'heading sync alone should not count as updated incoming links');
  assert.equal(
    await read('memory/notes/Study/Spring Notes.md'),
    '---\ntags: [season]\n---\r\n\r\n# Spring Notes\r\n\r\nCold air.\r\n',
    'leading H1 matching note name should update while preserving front matter and CRLF',
  );
  const back = await moveNoteOrFolder(dir, 'Study/Spring Notes.md', 'Study/Winter Notes.md', { undoId: ren.undoId });
  assert.equal(
    await read('memory/notes/Study/Winter Notes.md'),
    '---\ntags: [season]\n---\r\n\r\n# Winter Notes\r\n\r\nCold air.\r\n',
    'one step back with undoId should restore both file name and original heading',
  );
  assert.equal(back.moved.to, 'Study/Winter Notes.md');
  console.log('PASS renaming a note updates a matching leading heading, and one undo restores both');

  // A leading heading that says something else (or deeper H2, or heading after prose) is left alone.
  const otherHead = '# Field Observations\n\nNotes.\n';
  await put('memory/notes/Study/Alpha.md', otherHead);
  const renOther = await moveNoteOrFolder(dir, 'Study/Alpha.md', 'Study/Beta.md');
  assert.equal(renOther.headingUpdated, undefined);
  assert.equal(await read('memory/notes/Study/Beta.md'), otherHead, 'a heading that says something else must be left alone');

  const h2Same = '## Gamma\n\nText.\n';
  await put('memory/notes/Study/Gamma.md', h2Same);
  await moveNoteOrFolder(dir, 'Study/Gamma.md', 'Study/Delta.md');
  assert.equal(await read('memory/notes/Study/Delta.md'), h2Same, 'an H2 matching the name must be left alone');

  const afterProse = 'Intro line.\n\n# Epsilon\n';
  await put('memory/notes/Study/Epsilon.md', afterProse);
  await moveNoteOrFolder(dir, 'Study/Epsilon.md', 'Study/Zeta.md');
  assert.equal(await read('memory/notes/Study/Zeta.md'), afterProse, 'a heading after prose must be left alone');
  console.log('PASS headings that say something else or are not the first H1 are left alone');
} catch (e) {
  failed++;
  console.log('FAIL ' + (e.stack || e));
} finally {
  closeNoteIndex(dir);
  closeArchiveIndex(dir);
  await fs.rm(dir, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 });
}
console.log(`failed: ${failed}`);
process.exitCode = failed ? 1 : 0;
