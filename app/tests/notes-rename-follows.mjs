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

  // Links to the renamed leading heading (`[[Winter#Winter]]`, `[[#Winter]]`, embeds, markdown links, aliases, days)
  // follow the new name, and one Step back takes heading, links and name back together.
  const winterStart = '---\naliases: [Frost]\n---\n\n# Winter\n\nBack to [[#Winter]], [[#Winter|top]], ![[#Winter]], [self](#Winter), and [[#Other]].\n';
  const refStart = 'See [[Winter#Winter]], [[Study/Winter#Winter|alias]], ![[Winter#Winter]], [[Frost#Winter]], [[Winter#Winter#Sub]], [[Winter#Other]], [md](Winter.md#Winter), and [slug](Winter.md#winter).\n';
  const dayHeadingStart = '---\nid: h-2026-12-21\ndate: 2026-12-21\n---\n\nRead [[Winter#Winter]] and [[#Winter]].\n';
  await put('memory/notes/Study/Winter.md', winterStart);
  await put('memory/notes/Study/Ref.md', refStart);
  await put('memory/yours/2026-12-21-winter.md', dayHeadingStart);

  const headRen = await moveNoteOrFolder(dir, 'Study/Winter.md', 'Study/Spring.md');
  assert.equal(headRen.headingUpdated, true);
  assert.equal(
    await read('memory/notes/Study/Spring.md'),
    '---\naliases: [Frost]\n---\n\n# Spring\n\nBack to [[#Spring]], [[#Spring|top]], ![[#Spring]], [self](#Spring), and [[#Other]].\n',
    'self heading links should follow the renamed leading heading while leaving other headings untouched',
  );
  assert.equal(
    await read('memory/notes/Study/Ref.md'),
    'See [[Spring#Spring]], [[Study/Spring#Spring|alias]], ![[Spring#Spring]], [[Frost#Spring]], [[Spring#Spring#Sub]], [[Spring#Other]], [md](Spring.md#Spring), and [slug](Spring.md#spring).\n',
    'incoming heading links (wiki, embed, alias, nested, markdown, slug) should follow the new heading name',
  );
  assert.equal(
    await read('memory/yours/2026-12-21-winter.md'),
    '---\nid: h-2026-12-21\ndate: 2026-12-21\n---\n\nRead [[Spring#Spring]] and [[#Winter]].\n',
    'daybook link to renamed heading should follow while self-link in the day stays untouched',
  );

  // One Step back restores heading, links, and filename together.
  await moveNoteOrFolder(dir, 'Study/Spring.md', 'Study/Winter.md', { undoId: headRen.undoId });
  assert.equal(await read('memory/notes/Study/Winter.md'), winterStart, 'undo restores renamed note heading and self-links');
  assert.equal(await read('memory/notes/Study/Ref.md'), refStart, 'undo restores incoming heading links');
  assert.equal(await read('memory/yours/2026-12-21-winter.md'), dayHeadingStart, 'undo restores daybook heading links');

  // If the user typed more words before pressing Step back, heading, links and name still go back while keeping the new words.
  const headRen2 = await moveNoteOrFolder(dir, 'Study/Winter.md', 'Study/Autumn.md');
  await put('memory/notes/Study/Autumn.md', (await read('memory/notes/Study/Autumn.md')) + 'Crisp air.\n');
  await moveNoteOrFolder(dir, 'Study/Autumn.md', 'Study/Winter.md', { undoId: headRen2.undoId });
  assert.equal(
    await read('memory/notes/Study/Winter.md'),
    winterStart + 'Crisp air.\n',
    'undo after typing restores heading and self-links while preserving new words',
  );
  assert.equal(await read('memory/notes/Study/Ref.md'), refStart, 'undo after typing still restores incoming heading links');

  // When a note has NO matching leading H1 (e.g. only an H2 with the same name), `#Heading` stays unchanged on rename.
  await put('memory/notes/Study/NoH1.md', '# Seasons\n\n## NoH1\n\nBody.\n');
  await put('memory/notes/Study/NoH1Ref.md', 'See [[NoH1#NoH1]].\n');
  await moveNoteOrFolder(dir, 'Study/NoH1.md', 'Study/RenamedNoH1.md');
  assert.equal(await read('memory/notes/Study/NoH1Ref.md'), 'See [[RenamedNoH1#NoH1]].\n', 'heading subpath must stay untouched when leading H1 was not renamed');
  console.log('PASS links to renamed leading heading follow new name and one undo restores heading, links, and name together');

  // The renamed file never appears on disk with the old heading before the rename settles.
  const ternsBefore = '# Terns $& all\r\n\r\nSeen on the walk\r\n\r\nsix of them\r\n';
  const wadersAfter = '# Waders\r\n\r\nSeen on the walk\r\n\r\nsix of them\r\n';
  await put('memory/notes/Study/Terns $& all.md', ternsBefore);
  let sawStale = null;
  let polling = true;
  const watchDest = (async () => {
    const target = path.join(dir, 'memory/notes/Study/Waders.md');
    while (polling) {
      try {
        const text = await fs.readFile(target, 'utf8');
        if (!text.startsWith('# Waders\r\n')) { sawStale = text; break; }
      } catch {}
      await new Promise((r) => setTimeout(r, 1));
    }
  })();
  const ternsRen = await moveNoteOrFolder(dir, 'Study/Terns $& all.md', 'Study/Waders.md');
  polling = false;
  await watchDest;
  assert.equal(sawStale, null, 'Waders.md appeared on disk with stale heading: ' + JSON.stringify(sawStale));
  assert.equal(await read('memory/notes/Study/Waders.md'), wadersAfter);
  console.log('PASS renamed note appears on disk with updated heading already in place');

  // If the app stopped after staging the updated heading in `from` and before renaming, finishMove restores `from`
  // unless an external edit changed it in the meantime.
  await put('memory/notes/Study/Staged.md', '# Renamed\n\nBody.\n');
  const stagedRev = contentRevision('# Renamed\n\nBody.\n');
  await beginMove(dir, {
    from: 'Study/Staged.md',
    to: 'Study/Renamed.md',
    isDir: false,
    writes: [],
    selfRevert: { path: 'Study/Staged.md', afterRev: stagedRev, beforeText: '# Staged\n\nBody.\n' },
  });
  await finishMove(dir);
  assert.equal(await read('memory/notes/Study/Staged.md'), '# Staged\n\nBody.\n', 'finishMove should revert staged heading when rename never happened');

  await put('memory/notes/Study/Staged.md', '# External Edit\n\nBody.\n');
  await beginMove(dir, {
    from: 'Study/Staged.md',
    to: 'Study/Renamed.md',
    isDir: false,
    writes: [],
    selfRevert: { path: 'Study/Staged.md', afterRev: stagedRev, beforeText: '# Staged\n\nBody.\n' },
  });
  await finishMove(dir);
  assert.equal(await read('memory/notes/Study/Staged.md'), '# External Edit\n\nBody.\n', 'finishMove must not overwrite external edits');
  console.log('PASS finishMove restores staged heading on aborted rename without overwriting external edits');
  void ternsRen;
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
