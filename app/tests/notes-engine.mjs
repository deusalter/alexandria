import assert from 'node:assert/strict';
import fsp from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { parseFrontMatter, parseMarkdown, rewriteLinksInMarkdown } from '../server/notes/markdown.mjs';
import {
  getNotesTree,
  listNotes,
  getNote,
  createNote,
  saveNote,
  createFolder,
  saveAttachment,
  readAttachment,
  moveNoteOrFolder,
  trashPath,
  listTrash,
  restoreTrash,
  getBacklinks,
  getOutgoingLinks,
  resolveLink,
  listTags,
  listTasks,
  searchNotes,
  getUnresolvedLinks,
} from '../server/notes/store.mjs';
import {
  closeNoteIndex,
  openNoteIndex,
  noteIndexDbPath,
  syncNoteIndex,
} from '../server/notes/index-db.mjs';
import {
  setFolderAgentAccess,
  setFoldersAgentAccess,
  isNoteAllowedForAgents,
  isFolderAllowedForAgents,
  getNotesPrivacy,
  readPrivacyDoc,
} from '../server/notes/privacy.mjs';
import { atomicWriteJson, resetAtomicFsHooks, setAtomicFsHooks } from '../server/fs-atomic.mjs';

let failed = 0;

async function check(name, fn) {
  try {
    await fn();
    console.log(`PASS: ${name}`);
  } catch (err) {
    failed += 1;
    const msg = err && err.stack ? err.stack : String(err);
    console.log(`FAIL: ${name} — ${msg}`);
  }
}

async function fileExists(p) {
  try {
    await fsp.access(p);
    return true;
  } catch {
    return false;
  }
}

async function run() {
  const tmpArchive = await fsp.mkdtemp(path.join(os.tmpdir(), 'alexandria-notes-engine-'));

  try {
    // 1. Empty archive behaves cleanly
    await check('empty archive returns empty tree, tags, tasks, and 404 on missing note', async () => {
      const tree = await getNotesTree(tmpArchive);
      assert.equal(tree.counts.files, 0);
      assert.equal(tree.counts.notes, 0);
      assert.deepEqual(tree.tree.files, []);
      assert.deepEqual(tree.tree.folders, []);

      const tags = await listTags(tmpArchive);
      assert.deepEqual(tags.tags, []);

      const tasks = await listTasks(tmpArchive);
      assert.deepEqual(tasks.tasks, []);

      await assert.rejects(() => getNote(tmpArchive, 'DoesNotExist.md'), (err) => err.statusCode === 404);
    });

    // 2. Lossless Markdown parser covers every Obsidian/Markdown construct & protects code
    await check('markdown parser extracts front matter, links, tags, tasks, tables, callouts, footnotes, highlights, blocks, and ignores code', async () => {
      const richMd = [
        '---',
        'title: "Sea Charts & Soundings"',
        'aliases: [Hydrography, "Admiralty Notes"]',
        'tags:',
        '  - research/maps',
        '  - maritime',
        'custom_plugin_field: "keep me verbatim"',
        'rating: 5',
        '---',
        '',
        '# Sea Charts & Soundings',
        '',
        'See [[Soundings]], [[Projects/Coast/Reef|the phantom reef]], [[Soundings#Depths]], and [[Soundings#^lead-line]].',
        'Also embed ![[chart.png|400]] and ![[Soundings#Depths]].',
        'Standard link [local](Projects/Coast/Reef.md#Anchorage) and external [web](https://example.com#frag).',
        '',
        'A paragraph with ==highlighted phrase== and a footnote[^fn1] and inline #navigation/compass and color #ff00aa. ^key-para',
        '',
        '> [!warning]- Unverified sounding',
        '> Verify against the 1857 log.',
        '',
        '| Chart | Link |',
        '| --- | :---: |',
        '| Sheet 4 | [[Projects/Coast/Reef\\|Reef Table]] |',
        '',
        '- [ ] Check barometer readings',
        '- [x] Cross-check meridian',
        '- [/] Draft appendix',
        '',
        'Inline code `[[NotALink]] #notag ==nohl==` must be ignored.',
        '',
        '```dataview',
        'TABLE file.ctime FROM #not-a-real-tag',
        'WHERE contains(file.outlinks, [[FakeCodeLink]])',
        '- [ ] Fake code task',
        '```',
        '',
        '%% Hidden Obsidian comment with [[CommentLink]] and #comment-tag %%',
        '',
        '[^fn1]: Admiralty Hydrographic Office, 1857.',
        '',
      ].join('\r\n');

      const parsed = parseMarkdown(richMd, { fallbackTitle: 'Fallback' });
      assert.equal(parsed.title, 'Sea Charts & Soundings');
      assert.equal(parsed.frontMatter.hasFrontMatter, true);
      assert.equal(parsed.frontMatter.data.custom_plugin_field, 'keep me verbatim');
      assert.equal(parsed.frontMatter.data.rating, 5);
      assert.deepEqual(parsed.aliases, ['Hydrography', 'Admiralty Notes']);

      // Tags: front matter + inline, excluding code, comment, and hex #ff00aa
      assert.ok(parsed.tags.includes('research/maps'));
      assert.ok(parsed.tags.includes('maritime'));
      assert.ok(parsed.tags.includes('navigation/compass'));
      assert.ok(!parsed.tags.includes('not-a-real-tag'));
      assert.ok(!parsed.tags.includes('notag'));
      assert.ok(!parsed.tags.includes('comment-tag'));
      assert.ok(!parsed.tags.includes('ff00aa'));

      // Links: code & comment links excluded; table escaped pipe parsed properly
      const targets = parsed.links.map((l) => l.target);
      assert.ok(!targets.includes('NotALink'));
      assert.ok(!targets.includes('FakeCodeLink'));
      assert.ok(!targets.includes('CommentLink'));

      const tableLink = parsed.links.find((l) => l.alias === 'Reef Table');
      assert.ok(tableLink, 'Missing wiki-link inside GFM table with escaped pipe');
      assert.equal(tableLink.target, 'Projects/Coast/Reef');
      assert.equal(tableLink.pipeEscaped, true);

      const blockLink = parsed.links.find((l) => l.blockId === 'lead-line');
      assert.ok(blockLink && blockLink.target === 'Soundings');

      const extLink = parsed.links.find((l) => l.external);
      assert.ok(extLink && extLink.target === 'https://example.com#frag');

      assert.equal(parsed.embeds.length, 2);
      assert.equal(parsed.blocks.length, 1);
      assert.equal(parsed.blocks[0].id, 'key-para');
      assert.equal(parsed.tasks.length, 3);
      assert.equal(parsed.tasks[0].done, false);
      assert.equal(parsed.tasks[1].done, true);
      assert.equal(parsed.tasks[2].status, '/');
      assert.equal(parsed.callouts.length, 1);
      assert.equal(parsed.callouts[0].type, 'warning');
      assert.equal(parsed.callouts[0].fold, '-');
      assert.equal(parsed.tables.length, 1);
      assert.equal(parsed.highlights.length, 1);
      assert.equal(parsed.highlights[0].text, 'highlighted phrase');
      assert.equal(parsed.footnotes.refs.length, 1);
      assert.equal(parsed.footnotes.defs.length, 1);
      assert.equal(parsed.features.pluginBlocks.length, 1);
      assert.equal(parsed.features.pluginBlocks[0].lang, 'dataview');

      // Surgical rewrite preserves CRLF, escaped pipe, headings, block refs, code blocks verbatim
      const { content: rewritten, changes } = rewriteLinksInMarkdown(richMd, (link) => {
        if (link.target === 'Projects/Coast/Reef') return { target: 'Archive/Sea/Atoll' };
        return null;
      });
      assert.equal(changes, 2);
      assert.ok(rewritten.includes('[[Archive/Sea/Atoll|the phantom reef]]'));
      assert.ok(rewritten.includes('[[Archive/Sea/Atoll\\|Reef Table]]'));
      assert.ok(rewritten.includes('[[FakeCodeLink]]'), 'Code block link must remain untouched');
      assert.ok(rewritten.includes('custom_plugin_field: "keep me verbatim"'));
      assert.ok(rewritten.includes('\r\n'), 'CRLF line endings must be preserved');
    });

    // 3. Path validation & security
    await check('front matter: a list over several lines, and one inside a property, are whole', () => {
      const { data } = parseFrontMatter('---\r\ntags: [tide, # the first\r\n  "low, water",\r\n  rope]\r\ncrew:\r\n  names:\r\n    - Ada\r\n    - Bo\r\n  port: Sund\r\nwords: |\r\n  a: [b\r\nbroken: [c\r\nafter: d\r\n---\r\n');
      assert.deepEqual(data, { tags: ['tide', 'low, water', 'rope'], crew: { names: ['Ada', 'Bo'], port: 'Sund' }, words: 'a: [b', broken: '[c', after: 'd' });
      const people = parseFrontMatter('---\ncrew:\n  hands:\n    - name: Cy\n      role: mate\n    - name: Di\n      role: cook\n  port: Sund\nstate: [WIP\nmy boat: Heron]\n---\n').data;
      assert.deepEqual(people.crew, { hands: ['name: Cy', 'name: Di'], port: 'Sund' });
      assert.equal(people.state, '[WIP');
      const own = parseFrontMatter("---\ntags: [the '80s]\nera: [the '90s,\n  drum 'n bass]\nsaid: [WIP\nBo's note: see\nship:\n  sails: [jib\n  crew's port: Sund\n---\n").data;
      assert.deepEqual(own, { tags: ["the '80s"], era: ["the '90s", "drum 'n bass"], said: '[WIP', "Bo's note": 'see', ship: { sails: '[jib' } });
      const quoted = parseFrontMatter("---\naliases: ['Tom''s boat, the red one', Tern]\nboats: [{ name: 'Ebb, or [Flood]' },\n  Heron]\n---\n").data;
      assert.deepEqual(quoted, { aliases: ["Tom's boat, the red one", 'Tern'], boats: ["{ name: 'Ebb, or [Flood]' }", 'Heron'] });
      const loose = parseFrontMatter("---\ntags: ['90s]\nafter: d\nera: ['80s, rock 'n' roll,\n  \"low, water\", #mine\n  # not \"one\" of them\n  tide] # the end\naliases:\n  # below its name\n  [Ebb,\n  Flood]\nkept: # all of them\n  - [garden,\n    pond]\n  - shelves:\n      - Dune\n  - rope\nmarked: [#a, #b]\n---\n").data;
      assert.deepEqual(loose, { tags: ["'90s"], after: 'd', era: ["'80s", "rock 'n' roll", 'low, water', 'tide'], aliases: ['Ebb', 'Flood'], kept: [['garden', 'pond'], 'shelves:', 'rope'], marked: ['#a', '#b'] });
      assert.equal(parseFrontMatter('---\ntags: [\n' + '  tide,\n'.repeat(900) + '  rope]\n---\n').data.tags.length, 901);
      const since = performance.now();
      parseFrontMatter('---\n' + 'a b: [\n'.repeat(4000) + '---\n');
      parseFrontMatter('---\n' + '  a: [x,\n'.repeat(4000) + '---\n');
      assert.ok(performance.now() - since < 3000, 'a list without an end takes ' + Math.round(performance.now() - since) + ' ms');
    });

    await check('rejects path traversal, drive letters, hidden dotfiles, and reserved Windows names', async () => {
      for (const bad of ['../escape.md', 'a/../../b.md', 'C:/windows/win.ini', '.obsidian/config.json', 'folder/.hidden.md', 'CON.md', 'a/nul.txt', 'bad|name.md']) {
        await assert.rejects(
          () => createNote(tmpArchive, { path: bad, content: 'x' }),
          (err) => err.statusCode === 400,
          `Expected 400 for "${bad}"`
        );
      }
    });

    // 4. Deep folders (6 levels), CRUD, verbatim saving, conflict detection
    await check('creates 6-deep folders, saves verbatim Markdown, and enforces conflict checks', async () => {
      const deepFolder = 'L1/L2/L3/L4/L5/L6';
      await createFolder(tmpArchive, deepFolder);

      const verbatim = '---\r\nstrange_key: [1, 2]\r\n---\r\nBody with trailing spaces   \r\nNo final newline';
      const created = await createNote(tmpArchive, {
        path: `${deepFolder}/Deep Note.md`,
        content: verbatim,
      });
      assert.equal(created.path, `${deepFolder}/Deep Note.md`);
      assert.equal(created.content, verbatim);

      // Duplicate create -> 409
      await assert.rejects(
        () => createNote(tmpArchive, { path: `${deepFolder}/Deep Note.md`, content: 'other' }),
        (err) => err.statusCode === 409
      );

      // Stale mtime save -> 409
      await assert.rejects(
        () => saveNote(tmpArchive, created.path, 'new', { expectedMtimeMs: 1000 }),
        (err) => err.statusCode === 409
      );

      // Verbatim update
      const updatedBody = verbatim + '\r\nAdded line.\r\n';
      const saved = await saveNote(tmpArchive, created.path, updatedBody, { expectedMtimeMs: created.mtimeMs });
      assert.equal(saved.content, updatedBody);
      const diskBytes = await fsp.readFile(path.join(tmpArchive, 'memory', 'notes', ...created.path.split('/')), 'utf8');
      assert.equal(diskBytes, updatedBody);
    });

    // 5. Attachments: PNG, PDF, Word, CSV, Obsidian .canvas, .txt, SVG sandbox
    await check('stores and serves attachments (images, PDF, Word, CSV, canvas, txt, sandboxed SVG)', async () => {
      const pngBytes = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);
      await saveAttachment(tmpArchive, 'Media/map.png', pngBytes);
      await saveAttachment(tmpArchive, 'Media/report.pdf', Buffer.from('%PDF-1.4\n'));
      await saveAttachment(tmpArchive, 'Media/draft.docx', Buffer.from('PK\x03\x04'));
      await saveAttachment(tmpArchive, 'Data/soundings.csv', Buffer.from('lat,lon,depth\n55.9,-3.1,14\n'));
      await saveAttachment(
        tmpArchive,
        'Boards/Voyage.canvas',
        Buffer.from(JSON.stringify({ nodes: [{ id: '1', type: 'text', text: 'Chart plotting board' }], edges: [] }))
      );
      await saveAttachment(tmpArchive, 'Raw/log.txt', Buffer.from('Plain text field log entry.\n'));
      await saveAttachment(tmpArchive, 'Media/diagram.svg', Buffer.from('<svg><script>alert(1)</script></svg>'));

      const png = await readAttachment(tmpArchive, 'Media/map.png');
      assert.equal(png.mimeType, 'image/png');
      assert.equal(png.sandbox, false);
      assert.deepEqual(png.data, pngBytes);

      const svg = await readAttachment(tmpArchive, 'Media/diagram.svg');
      assert.equal(svg.mimeType, 'image/svg+xml');
      assert.equal(svg.sandbox, true, 'SVG attachments must be flagged for sandboxing');

      const canvasNote = await getNote(tmpArchive, 'Boards/Voyage.canvas');
      assert.equal(canvasNote.kind, 'canvas');
      assert.equal(canvasNote.canvas.nodes.length, 1);

      const csvNote = await getNote(tmpArchive, 'Data/soundings.csv');
      assert.equal(csvNote.kind, 'table');
      assert.ok(csvNote.content.includes('lat,lon,depth'));

      const pdfNote = await getNote(tmpArchive, 'Media/report.pdf');
      assert.equal(pdfNote.isBinary, true);
      assert.equal(pdfNote.kind, 'pdf');

      const docxNote = await getNote(tmpArchive, 'Media/draft.docx');
      assert.equal(docxNote.kind, 'word');
    });

    // 6. Links, backlinks, alias/heading/block resolution, and surviving renames & moves
    await check('links survive note rename, folder move, attachment rename, and disambiguate collisions', async () => {
      await createNote(tmpArchive, {
        path: 'Research/Beacon.md',
        content: [
          '---',
          'aliases: [Lighthouse]',
          'tags: [optics]',
          '---',
          '# Beacon',
          '',
          '## Fresnel Lens',
          'A catadioptric ring focuses the beam. ^lens-note',
          '',
          'See also ![[map.png]] and [CSV](../Data/soundings.csv).',
          '',
        ].join('\n'),
      });

      await createNote(tmpArchive, {
        path: 'Journal/Entry One.md',
        content: [
          '# Entry One',
          '',
          'Reading [[Beacon]], [[Research/Beacon|the beacon]], [[Beacon#Fresnel Lens]], [[Beacon#^lens-note]], and ![[Beacon#Fresnel Lens]].',
          'Alias link [[Lighthouse]] also resolves.',
          'Markdown link [beam](../Research/Beacon.md#Fresnel%20Lens).',
          'Code stays untouched: `[[Beacon]]`.',
          'Broken link [[Nonexistent]] and bad heading [[Beacon#No Such Heading]].',
          '',
        ].join('\n'),
      });

      // Verify backlinks and outgoing link statuses before rename
      const blBefore = await getBacklinks(tmpArchive, 'Research/Beacon.md');
      assert.ok(blBefore.backlinks.length >= 6, `Expected >=6 backlinks, got ${blBefore.backlinks.length}`);

      const outBefore = await getOutgoingLinks(tmpArchive, 'Journal/Entry One.md');
      assert.ok(outBefore.links.some((l) => l.target === 'Lighthouse' && l.resolvedPath === 'Research/Beacon.md' && l.matchedBy === 'alias'));
      assert.ok(outBefore.links.some((l) => l.target === 'Nonexistent' && l.status === 'unresolved'));
      assert.ok(outBefore.links.some((l) => l.heading === 'No Such Heading' && l.status === 'missing-heading'));

      const resBlock = await resolveLink(tmpArchive, 'Beacon#^lens-note', 'Journal/Entry One.md');
      assert.equal(resBlock.resolvedPath, 'Research/Beacon.md');
      assert.equal(resBlock.status, 'resolved');

      // Rename note: Research/Beacon.md -> Research/Pharos.md
      const moved1 = await moveNoteOrFolder(tmpArchive, 'Research/Beacon.md', 'Research/Pharos.md');
      assert.equal(moved1.moved.filesMoved, 1);
      assert.equal(moved1.updatedFiles.length, 1);
      assert.equal(moved1.updatedFiles[0].path, 'Journal/Entry One.md');

      const entryAfterRename = await getNote(tmpArchive, 'Journal/Entry One.md');
      assert.ok(entryAfterRename.content.includes('[[Pharos]]'));
      assert.ok(entryAfterRename.content.includes('[[Research/Pharos|the beacon]]'));
      assert.ok(entryAfterRename.content.includes('[[Pharos#Fresnel Lens]]'));
      assert.ok(entryAfterRename.content.includes('[[Pharos#^lens-note]]'));
      assert.ok(entryAfterRename.content.includes('![[Pharos#Fresnel Lens]]'));
      assert.ok(entryAfterRename.content.includes('[beam](../Research/Pharos.md#Fresnel%20Lens)'));
      assert.ok(entryAfterRename.content.includes('[[Lighthouse]]'), 'Front-matter alias link should stay intact');
      assert.ok(entryAfterRename.content.includes('`[[Beacon]]`'), 'Inline code must not be rewritten');

      // Backlinks now point to Research/Pharos.md
      const blAfterRename = await getBacklinks(tmpArchive, 'Research/Pharos.md');
      assert.ok(blAfterRename.backlinks.length >= 6);

      // Rename attachment Media/map.png -> Media/sea-chart.png
      await moveNoteOrFolder(tmpArchive, 'Media/map.png', 'Media/sea-chart.png');
      const pharosAfterImg = await getNote(tmpArchive, 'Research/Pharos.md');
      assert.ok(pharosAfterImg.content.includes('![[sea-chart.png]]'));

      // Move entire folder Research -> Archive/Maritime (deeper depth -> relative `../Data/soundings.csv` must become `../../Data/soundings.csv`!)
      const movedFolder = await moveNoteOrFolder(tmpArchive, 'Research', 'Archive/Maritime');
      assert.equal(movedFolder.moved.isDir, true);
      assert.equal(movedFolder.moved.filesMoved, 1);

      const pharosMoved = await getNote(tmpArchive, 'Archive/Maritime/Pharos.md');
      assert.ok(pharosMoved.content.includes('[CSV](../../Data/soundings.csv)'), `Expected updated relative link, got: ${pharosMoved.content}`);

      const entryAfterFolderMove = await getNote(tmpArchive, 'Journal/Entry One.md');
      assert.ok(entryAfterFolderMove.content.includes('[[Archive/Maritime/Pharos|the beacon]]'));
      assert.ok(entryAfterFolderMove.content.includes('[beam](../Archive/Maritime/Pharos.md#Fresnel%20Lens)'));

      // Disambiguation when renaming into a colliding basename:
      // Existing note `Other/Lamp.md` is linked as `[[Lamp]]`; renaming `Archive/Maritime/Pharos.md` -> `Archive/Light/Lamp.md`
      // must disambiguate BOTH `[[Pharos]]` -> `[[Archive/Light/Lamp]]` AND `[[Lamp]]` -> `[[Other/Lamp]]`.
      await createNote(tmpArchive, { path: 'Other/Lamp.md', content: '# Other Lamp\n' });
      await createNote(tmpArchive, { path: 'Journal/LampRef.md', content: 'See [[Lamp]] here.\n' });

      await moveNoteOrFolder(tmpArchive, 'Archive/Maritime/Pharos.md', 'Archive/Light/Lamp.md');
      const entryAfterCollision = await getNote(tmpArchive, 'Journal/Entry One.md');
      assert.ok(
        entryAfterCollision.content.includes('[[Archive/Light/Lamp]]'),
        'Shortest-path link must disambiguate to folder path when renamed into colliding basename'
      );
      const lampRefAfterCollision = await getNote(tmpArchive, 'Journal/LampRef.md');
      assert.ok(
        lampRefAfterCollision.content.includes('[[Other/Lamp]]'),
        'Existing shortest-path link to colliding note must also be disambiguated'
      );

      // Case-only rename works on case-insensitive filesystems (Windows/macOS)
      await moveNoteOrFolder(tmpArchive, 'Other/Lamp.md', 'Other/lamp.md');
      const caseCheck = await getNote(tmpArchive, 'Other/lamp.md');
      assert.equal(caseCheck.path, 'Other/lamp.md');
    });

    // 7. Trash & restore never delete a person's file
    await check('trash moves files/folders to archive trash and restores cleanly', async () => {
      const trashed = await trashPath(tmpArchive, 'Other/lamp.md');
      assert.ok(trashed.trashed.id.startsWith('tr-'));
      assert.equal(await fileExists(path.join(tmpArchive, 'memory', 'notes', 'Other', 'lamp.md')), false);
      assert.equal(
        await fileExists(path.join(tmpArchive, 'trash', 'notes', ...trashed.trashed.trashRelPath.split('/'))),
        true,
        'Trashed file must exist inside archive/trash/notes'
      );

      const trashList = await listTrash(tmpArchive);
      assert.ok(trashList.items.some((x) => x.id === trashed.trashed.id));

      const restored = await restoreTrash(tmpArchive, trashed.trashed.id);
      assert.equal(restored.restored.path, 'Other/lamp.md');
      assert.equal(await fileExists(path.join(tmpArchive, 'memory', 'notes', 'Other', 'lamp.md')), true);
    });

    await check('the trash says what a note begins with, what a folder holds, and nothing of a file it cannot read', async () => {
      const put = async (rel, words) => { const abs = path.join(tmpArchive, 'memory', 'notes', ...rel.split('/')); await fsp.mkdir(path.dirname(abs), { recursive: true }); await fsp.writeFile(abs, words); };
      await put('Gone/Untitled.md', '---\ntags: [errand]\n---\nMilk, and a pump.\n'); await put('Gone/Quay.md', '# The long quay\n\nIt ends in fog.\n'); await put('Gone/Long.md', 'é'.repeat(30000)); await put('Gone/Bare.md', ''); await put('Gone/Lost.md', 'Taken by hand.\n'); await put('Gone/Map.png', 'x'); await put('Gone/List.txt', 'Rope and pegs.\n'); await put('Holds/Two.markdown', '2'); await put('Holds/One.md', '1');
      const ids = {}; for (const rel of ['Gone/Untitled.md', 'Gone/Quay.md', 'Gone/Long.md', 'Gone/Bare.md', 'Gone/Lost.md', 'Gone/Map.png', 'Gone/List.txt', 'Holds']) ids[rel] = (await trashPath(tmpArchive, rel)).trashed.id;
      const bare = path.join(tmpArchive, 'trash', 'notes', ids['Gone/Bare.md'], 'Bare.md'); await fsp.rm(bare); await fsp.mkdir(bare); // there, and not to be read
      await fsp.rm(path.join(tmpArchive, 'trash', 'notes', ids['Gone/Lost.md']), { recursive: true });
      const { items } = await listTrash(tmpArchive), of = (rel) => items.find((x) => x.id === ids[rel]);
      assert.deepEqual([of('Gone/Untitled.md').title, of('Gone/Untitled.md').opening], ['Untitled', 'Milk, and a pump.']); assert.deepEqual([of('Gone/Quay.md').title, of('Gone/Quay.md').opening], ['Quay', 'It ends in fog.'], 'named as in its folder');
      assert.match(of('Gone/Long.md').opening, /^é+$/); assert.deepEqual(of('Holds').holds, ['One', 'Two']); assert.equal(of('Gone/List.txt').opening, 'Rope and pegs.'); assert.equal(of('Gone/Map.png').opening, undefined); assert.equal(of('Gone/Bare.md').opening, undefined); assert.equal(of('Gone/Lost.md'), undefined, 'what is not there is not in the trash');
      assert.ok(!/opening|holds|Milk/.test(await fsp.readFile(path.join(tmpArchive, 'trash', 'notes', 'manifest.jsonl'), 'utf8')), 'it is only said, not written down'); await restoreTrash(tmpArchive, ids['Gone/Quay.md']); assert.ok(!/opening/.test(await fsp.readFile(path.join(tmpArchive, 'trash', 'notes', 'manifest.jsonl'), 'utf8')));
    });

    // 8. Disposable SQLite cache rebuilds seamlessly after deletion
    await check('deleting .alexandria/notes.db transparently rebuilds index, backlinks, tags, and search', async () => {
      const dbFile = noteIndexDbPath(tmpArchive);
      assert.equal(await fileExists(dbFile), true);

      // Close handle (Windows requirement for unlink) and delete cache completely
      closeNoteIndex(tmpArchive);
      await fsp.rm(dbFile, { force: true });
      await fsp.rm(`${dbFile}-wal`, { force: true });
      await fsp.rm(`${dbFile}-shm`, { force: true });
      assert.equal(await fileExists(dbFile), false);

      // Re-sync rebuilds everything from plain files on disk
      const res = await syncNoteIndex(tmpArchive);
      assert.ok(res.addedOrUpdated >= 8);

      const bl = await getBacklinks(tmpArchive, 'Archive/Light/Lamp.md');
      assert.ok(bl.backlinks.length >= 5, `Expected >=5 backlinks after rebuild, got ${bl.backlinks.length}`);

      const hits = await searchNotes(tmpArchive, 'catadioptric');
      assert.equal(hits.results.length, 1);
      assert.equal(hits.results[0].path, 'Archive/Light/Lamp.md');

      const txtHits = await searchNotes(tmpArchive, '"field log"');
      assert.equal(txtHits.results.length, 1);
      assert.equal(txtHits.results[0].path, 'Raw/log.txt');

      const canvasHits = await searchNotes(tmpArchive, 'plotting');
      assert.equal(canvasHits.results.length, 1);
      assert.equal(canvasHits.results[0].path, 'Boards/Voyage.canvas');

      const unresolved = await getUnresolvedLinks(tmpArchive);
      assert.ok(unresolved.links.some((l) => l.target === 'Nonexistent'));
    });

    // 9. Folder-level agent privacy rules (exclusions.json compatible with agents area)
    await check('folder privacy exclusions cascade, support subfolder allow overrides, preserve other exclusions, and follow moves', async () => {
      // Seed an unrelated book exclusion (as created by agents area)
      await atomicWriteJson(path.join(tmpArchive, 'privacy', 'exclusions.json'), {
        version: 1,
        updated: '2026-12-21T00:00:00.000Z',
        items: [{ ref: 'w-moby-dick', kind: 'work', label: 'Moby-Dick', added: '2026-12-21' }],
      });

      await setFoldersAgentAccess(tmpArchive, [
        { folder: 'Journal', allowAgents: false },
        { folder: 'Journal/Public', allowAgents: true },
      ]);

      assert.equal(await isFolderAllowedForAgents(tmpArchive, 'Journal'), false);
      assert.equal(await isNoteAllowedForAgents(tmpArchive, 'Journal/Entry One.md'), false);
      assert.equal(await isNoteAllowedForAgents(tmpArchive, 'Journal/Private/Deep.md'), false);
      assert.equal(await isFolderAllowedForAgents(tmpArchive, 'Journal/Public'), true);
      assert.equal(await isNoteAllowedForAgents(tmpArchive, 'Journal/Public/Shareable.md'), true);
      assert.equal(await isNoteAllowedForAgents(tmpArchive, 'Other/lamp.md'), true);

      // Existing non-note exclusion is preserved untouched
      const doc = await readPrivacyDoc(tmpArchive);
      assert.ok(doc.items.some((x) => x.ref === 'w-moby-dick'));

      // Moving excluded folder keeps exclusion attached to the new path
      await moveNoteOrFolder(tmpArchive, 'Journal', 'Diaries');
      assert.equal(await isFolderAllowedForAgents(tmpArchive, 'Diaries'), false);
      assert.equal(await isNoteAllowedForAgents(tmpArchive, 'Diaries/Entry One.md'), false);
      assert.equal(await isFolderAllowedForAgents(tmpArchive, 'Diaries/Public'), true);

      // Re-allowing Diaries clears its exclusion
      await setFolderAgentAccess(tmpArchive, 'Diaries', true);
      assert.equal(await isNoteAllowedForAgents(tmpArchive, 'Diaries/Entry One.md'), true);

      const summary = await getNotesPrivacy(tmpArchive);
      assert.equal(summary.folders.filter((f) => !f.allowAgents).length, 0);
    });

    // 10. Listing & filtering by folder, tag, sort
    await check('listNotes filters by folder, recursive flag, tag, and sort order', async () => {
      const byTag = await listNotes(tmpArchive, { tag: 'optics' });
      assert.equal(byTag.notes.length, 1);
      assert.equal(byTag.notes[0].path, 'Archive/Light/Lamp.md');

      const byFolder = await listNotes(tmpArchive, { folder: 'L1', recursive: true });
      assert.equal(byFolder.notes.length, 1);
      assert.equal(byFolder.notes[0].path, 'L1/L2/L3/L4/L5/L6/Deep Note.md');

      const shallow = await listNotes(tmpArchive, { folder: 'L1', recursive: false });
      assert.equal(shallow.notes.length, 0);
    });

    // 11. Regression tests for review findings (UTF-8 preservation, indented code, concurrency,
    //     .markdown, CRLF backticks, unclosed quote fence, parens, #/^/[/], repointing,
    //     partial-cache backlinks, alias/heading re-resolve, case-insensitive privacy,
    //     corrupt privacy pre-check, junctions/symlinks, and canvas file refs)
    await check('regression: non-UTF-8 files are never corrupted on rename', async () => {
      const sub = await fsp.mkdtemp(path.join(os.tmpdir(), 'alexandria-notes-utf8-'));
      try {
        await createNote(sub, { path: 'Old.md', content: '# Old\n' });
        const latin1 = Buffer.from([0x63, 0x61, 0x66, 0xe9, 0x20, 0x5b, 0x5b, 0x4f, 0x6c, 0x64, 0x5d, 0x5d, 0x0a]);
        const refPath = path.join(sub, 'memory', 'notes', 'ref.md');
        await fsp.writeFile(refPath, latin1);

        const res = await moveNoteOrFolder(sub, 'Old.md', 'New.md');
        const afterBytes = await fsp.readFile(refPath);
        assert.deepEqual(afterBytes, latin1, 'Non-UTF-8 bytes must remain byte-for-byte untouched');
        assert.ok(res.skippedFiles?.some((f) => f.path === 'ref.md' && f.reason === 'non-utf8'));
      } finally {
        closeNoteIndex(sub);
        await fsp.rm(sub, { recursive: true, force: true }).catch(() => {});
      }
    });

    await check('regression: indented code, CRLF stray backtick, and unclosed blockquote fence', async () => {
      const sub = await fsp.mkdtemp(path.join(os.tmpdir(), 'alexandria-notes-md-'));
      try {
        await createNote(sub, { path: 'Old.md', content: '# Old\n' });
        await createNote(sub, {
          path: 'indented.md',
          content: 'Intro\n\n    [[Old]] indented code\n\nReal [[Old]] link.\n',
        });
        await createNote(sub, {
          path: 'crlf.md',
          content: 'a ` stray\r\n\r\n[[Old]]\r\n\r\nanother ` tick\r\n',
        });
        await createNote(sub, {
          path: 'quote.md',
          content: '> ```\n> code [[Old]]\n\nOutside [[Old]]\n',
        });
        await createNote(sub, {
          path: 'ref.markdown',
          content: 'See [[Old]] in dot-markdown.\n',
        });

        await moveNoteOrFolder(sub, 'Old.md', 'New.md');

        const ind = await getNote(sub, 'indented.md');
        assert.ok(ind.content.includes('    [[Old]] indented code'), '4-space indented code must stay untouched');
        assert.ok(ind.content.includes('Real [[New]] link.'));

        const crlf = await getNote(sub, 'crlf.md');
        assert.ok(crlf.content.includes('[[New]]'), 'CRLF blank line must terminate stray backtick');

        const quote = await getNote(sub, 'quote.md');
        assert.ok(quote.content.includes('> code [[Old]]'), 'Code inside quote fence stays untouched');
        assert.ok(quote.content.includes('Outside [[New]]'), 'Unclosed fence inside quote ends when quote ends');

        const mdExt = await getNote(sub, 'ref.markdown');
        assert.ok(mdExt.content.includes('[[New]]'), '.markdown files must be rewritten on rename');
      } finally {
        closeNoteIndex(sub);
        await fsp.rm(sub, { recursive: true, force: true }).catch(() => {});
      }
    });

    await check('regression: concurrent trash, concurrent create, and concurrent save conflict detection', async () => {
      const sub = await fsp.mkdtemp(path.join(os.tmpdir(), 'alexandria-notes-conc-'));
      try {
        for (let i = 0; i < 8; i++) {
          await createNote(sub, { path: `n${i}.md`, content: `Note ${i}\n` });
        }
        await Promise.all([...Array(8).keys()].map((i) => trashPath(sub, `n${i}.md`)));
        const tr = await listTrash(sub);
        assert.equal(tr.items.length, 8, `Expected all 8 trashed items recorded, got ${tr.items.length}`);

        const creates = await Promise.allSettled([
          createNote(sub, { path: 'race.md', content: 'one' }),
          createNote(sub, { path: 'race.md', content: 'two' }),
        ]);
        assert.equal(creates.filter((r) => r.status === 'fulfilled').length, 1);
        assert.equal(creates.filter((r) => r.status === 'rejected' && r.reason?.statusCode === 409).length, 1);

        const opened = await getNote(sub, 'race.md');
        const saves = await Promise.allSettled([
          saveNote(sub, 'race.md', 'edit A', { expectedMtimeMs: opened.mtimeMs }),
          saveNote(sub, 'race.md', 'edit B', { expectedMtimeMs: opened.mtimeMs }),
        ]);
        assert.equal(saves.filter((r) => r.status === 'fulfilled').length, 1);
        assert.equal(saves.filter((r) => r.status === 'rejected' && r.reason?.statusCode === 409).length, 1);
      } finally {
        closeNoteIndex(sub);
        await fsp.rm(sub, { recursive: true, force: true }).catch(() => {});
      }
    });

    await check('regression: parentheses survive chained renames, #/^/[/] refused, moved note does not repoint, and canvas nodes update', async () => {
      const sub = await fsp.mkdtemp(path.join(os.tmpdir(), 'alexandria-notes-links-'));
      try {
        await createNote(sub, { path: 'Old.md', content: '# Old\n' });
        await createNote(sub, { path: 'ref.md', content: '[a](Old.md)\n' });
        await saveAttachment(
          sub,
          'board.canvas',
          Buffer.from(JSON.stringify({ nodes: [{ id: '1', type: 'file', file: 'Old.md' }], edges: [] }))
        );

        // Chained rename through parentheses
        await moveNoteOrFolder(sub, 'Old.md', 'Plan (v2).md');
        const mid = await getNote(sub, 'ref.md');
        assert.ok(mid.content.includes('%28v2%29'), `Expected encoded parens, got: ${mid.content}`);
        await moveNoteOrFolder(sub, 'Plan (v2).md', 'Final.md');
        const fin = await getNote(sub, 'ref.md');
        assert.equal(fin.content, '[a](Final.md)\n');

        const board = await getNote(sub, 'board.canvas');
        assert.equal(board.canvas.nodes[0].file, 'Final.md', 'Canvas file node must update on rename');

        // Link-breaking meta chars refused
        for (const badName of ['C# tips.md', 'Up^caret.md', 'Brack[1].md', 'Close].md']) {
          await assert.rejects(
            () => moveNoteOrFolder(sub, 'Final.md', badName),
            (err) => err.statusCode === 400,
            `Expected 400 for "${badName}"`
          );
        }

        // Moving a note must not silently repoint its own shortest-path link
        await createNote(sub, { path: 'a/Dup.md', content: '# A Dup\n' });
        await createNote(sub, { path: 'b/Dup.md', content: '# B Dup\n' });
        await createNote(sub, { path: 'a/src.md', content: 'Points to [[Dup]].\n' });
        await moveNoteOrFolder(sub, 'a/src.md', 'b/src.md');
        const movedSrc = await getNote(sub, 'b/src.md');
        assert.ok(movedSrc.content.includes('[[a/Dup]]'), `Expected disambiguated [[a/Dup]], got: ${movedSrc.content}`);
      } finally {
        closeNoteIndex(sub);
        await fsp.rm(sub, { recursive: true, force: true }).catch(() => {});
      }
    });

    await check('regression: backlinks after partial cache, alias/heading re-resolve, case-insensitive privacy, corrupt privacy pre-check, and junction rejection', async () => {
      const sub = await fsp.mkdtemp(path.join(os.tmpdir(), 'alexandria-notes-sec-'));
      const outside = await fsp.mkdtemp(path.join(os.tmpdir(), 'alexandria-notes-out-'));
      try {
        // Partial cache backlinks (#11)
        const notesDir = path.join(sub, 'memory', 'notes');
        await fsp.mkdir(notesDir, { recursive: true });
        await fsp.writeFile(path.join(notesDir, 'T.md'), '# Target\n');
        await fsp.writeFile(path.join(notesDir, 'ref.md'), 'See [[T]].\n');
        await createNote(sub, { path: 'new.md', content: 'fresh\n' });
        const tNote = await getNote(sub, 'T.md');
        assert.equal(tNote.backlinks.length, 1, 'Backlinks must not be missed when createNote runs before first full sync');

        // Saving aliases/headings/blocks re-resolves incoming links (#12)
        await createNote(sub, { path: 'B.md', content: '# B\n' });
        await createNote(sub, { path: 'a.md', content: 'See [[Nick]] and [[B#New Section]].\n' });
        await listNotes(sub);
        await saveNote(sub, 'B.md', '---\naliases: [Nick]\n---\n# B\n\n## New Section\nText.\n');
        const bBacklinks = await getBacklinks(sub, 'B.md');
        assert.equal(bBacklinks.backlinks.length, 2, 'Incoming alias and heading links must resolve right after saveNote');

        // Case-insensitive folder privacy (#13)
        await createNote(sub, { path: 'Secret/x.md', content: 'private\n' });
        await setFolderAgentAccess(sub, 'Secret', false);
        assert.equal(await isNoteAllowedForAgents(sub, 'secret/x.md'), false);
        if (process.platform === 'win32' || process.platform === 'darwin') {
          const lowerRead = await getNote(sub, 'secret/x.md');
          assert.equal(lowerRead.allowAgents, false);
        }

        // Corrupt privacy/exclusions.json rejects BEFORE moving file (#14)
        await fsp.writeFile(path.join(sub, 'privacy', 'exclusions.json'), '{bad json');
        await assert.rejects(() => moveNoteOrFolder(sub, 'B.md', 'B2.md'));
        assert.equal(await fileExists(path.join(notesDir, 'B.md')), true, 'File must not have moved when privacy file is corrupt');
        assert.equal(await fileExists(path.join(notesDir, 'B2.md')), false);

        // Junction / symlinked directory escape rejected (#15)
        await fsp.writeFile(path.join(outside, 's.md'), 'outside secret\n');
        const linkPath = path.join(notesDir, 'j');
        await fsp.symlink(outside, linkPath, process.platform === 'win32' ? 'junction' : 'dir');
        await assert.rejects(
          () => getNote(sub, 'j/s.md'),
          (err) => err.statusCode === 403,
          'Junction/symlinked folder inside notes must be rejected with 403'
        );
      } finally {
        closeNoteIndex(sub);
        await fsp.rm(sub, { recursive: true, force: true }).catch(() => {});
        await fsp.rm(outside, { recursive: true, force: true }).catch(() => {});
      }
    });

    // 12. Re-review regression tests (A through I + smaller items)
    await check('regression A-I: BOM preserved, existing bracket/# files readable/movable/trashable, apostrophe links, multi-para footnotes/lists, surgical canvas rewrite', async () => {
      const sub = await fsp.mkdtemp(path.join(os.tmpdir(), 'alexandria-notes-r2a-'));
      try {
        const notesDir = path.join(sub, 'memory', 'notes');
        await fsp.mkdir(path.join(notesDir, 'Old [x]'), { recursive: true });
        await createNote(sub, { path: 'Old.md', content: '# Old\n' });

        // A: UTF-8 BOM preserved verbatim on rename
        const bomPath = path.join(notesDir, 'bom.md');
        await fsp.writeFile(bomPath, Buffer.from('\uFEFF[[Old]]\n', 'utf8'));

        // B: Pre-existing files & folders with `#`, `[`, `]` can be read, moved away from, and trashed
        await fsp.writeFile(path.join(notesDir, 'paper [2024].pdf'), Buffer.from('%PDF-1.4\n'));
        await fsp.writeFile(path.join(notesDir, 'C# tips.md'), '# C Sharp\n');
        await fsp.writeFile(path.join(notesDir, 'Old [x]', 'a.md'), '# Inside bracketed folder\n');

        const pdf = await readAttachment(sub, 'paper [2024].pdf');
        assert.equal(pdf.name, 'paper [2024].pdf');
        const csharp = await getNote(sub, 'C# tips.md');
        assert.equal(csharp.title, 'C# tips');
        const inBrack = await getNote(sub, 'Old [x]/a.md');
        assert.equal(inBrack.title, 'a');
        await moveNoteOrFolder(sub, 'C# tips.md', 'CSharp tips.md');
        await trashPath(sub, 'Old [x]');

        // C: Apostrophe in filename survives Markdown link parsing and chained rename
        await createNote(sub, { path: 'ap.md', content: '[a](Old.md)\n' });

        // D: Multi-paragraph footnote and list lazy continuation are NOT treated as code
        await createNote(sub, { path: 'fn.md', content: 'a[^1]\n\n[^1]: first\n\n    second [[Old]] #tagged\n' });
        await createNote(sub, { path: 'lst.md', content: '- item\nlazy\n\n    second [[Old]]\n' });

        // E: Surgical .canvas rewrite keeps tabs, formatting, no trailing newline, and big integer verbatim
        const rawCanvas = '{\n\t"nodes": [\n\t\t{"id":"1","type":"file","file":"Old.md","ref":9007199254740993}\n\t]\n}';
        await fsp.writeFile(path.join(notesDir, 'b.canvas'), rawCanvas, 'utf8');

        // Rename Old.md -> Bob's plan.md
        await moveNoteOrFolder(sub, 'Old.md', "Bob's plan.md");

        // Verify A (BOM still present: EF BB BF)
        const bomBytes = await fsp.readFile(bomPath);
        assert.equal(bomBytes[0], 0xef);
        assert.equal(bomBytes[1], 0xbb);
        assert.equal(bomBytes[2], 0xbf);
        assert.equal(bomBytes.slice(3).toString('utf8'), "[[Bob's plan]]\n");

        // Verify C (apostrophe link still parsed & survives next rename)
        const apMid = await getNote(sub, 'ap.md');
        assert.equal(apMid.outgoingLinks.length, 1);
        assert.equal(apMid.outgoingLinks[0].resolvedPath, "Bob's plan.md");

        // Verify D
        const fnAfter = await getNote(sub, 'fn.md');
        assert.ok(fnAfter.content.includes("[[Bob's plan]]"));
        assert.ok(fnAfter.tags.includes('tagged'));
        const lstAfter = await getNote(sub, 'lst.md');
        assert.ok(lstAfter.content.includes("[[Bob's plan]]"));

        // Verify E (exact tabs, no trailing newline, big int preserved)
        const canvasAfter = await fsp.readFile(path.join(notesDir, 'b.canvas'), 'utf8');
        assert.equal(
          canvasAfter,
          '{\n\t"nodes": [\n\t\t{"id":"1","type":"file","file":"Bob\'s plan.md","ref":9007199254740993}\n\t]\n}'
        );

        // Chained rename out of apostrophe filename
        await moveNoteOrFolder(sub, "Bob's plan.md", 'Final.md');
        const apFin = await getNote(sub, 'ap.md');
        assert.equal(apFin.content, '[a](Final.md)\n');
      } finally {
        closeNoteIndex(sub);
        await fsp.rm(sub, { recursive: true, force: true }).catch(() => {});
      }
    });

    await check('regression F-I + smaller: nested list fences, quote/heading/hr indented code, non-UTF-8 get/save safety, wrong-case moves, anti-repointing, frontmatter/refdef/nested links', async () => {
      const sub = await fsp.mkdtemp(path.join(os.tmpdir(), 'alexandria-notes-r2b-'));
      try {
        const notesDir = path.join(sub, 'memory', 'notes');
        await createNote(sub, { path: 'Old.md', content: '# Old\n' });
        await saveAttachment(sub, 'p.png', Buffer.from([0x89, 0x50, 0x4e, 0x47]));

        // F: Code nested in list (spaces & tabs), quote indented code, heading indented code, hr indented code
        const codeCases = [
          '- item\n\n    ```\n    a\n\n    [[Old]]\n    ```\n',
          '- a\n\t- b\n\n\t\t```\n\n\t\t[[Old]]\n\t\t```\n',
          '>     [[Old]]\n',
          '# Heading\n    [[Old]]\n',
          '* * *\n    [[Old]]\n',
        ].join('\n');
        await createNote(sub, { path: 'fences.md', content: codeCases });

        // Smaller link forms: frontmatter property, reference def, linked image, bracketed label, stray backtick in list
        const extraForms = [
          '---',
          'related: "[[Old]]"',
          '---',
          '[![i](p.png)](Old.md)',
          '[see [1]](Old.md)',
          '[r]: Old.md',
          '- first ` stray',
          '- middle [[Old]]',
          '- third ` tick',
          '',
        ].join('\n');
        await createNote(sub, { path: 'forms.md', content: extraForms });

        // H: Wrong letter case source path on rename updates links!
        await moveNoteOrFolder(sub, 'old.md', 'New.md');

        const fencesAfter = await getNote(sub, 'fences.md');
        assert.equal(fencesAfter.content, codeCases, 'All nested list fences and quote/heading/hr indented code must stay untouched');

        const formsAfter = await getNote(sub, 'forms.md');
        assert.ok(formsAfter.content.includes('related: "[[New]]"'), 'Front matter wiki-link must update');
        assert.ok(formsAfter.content.includes('[![i](p.png)](New.md)'), 'Linked image target must update');
        assert.ok(formsAfter.content.includes('[see [1]](New.md)'), 'Bracketed label link must update');
        assert.ok(formsAfter.content.includes('[r]: New.md'), 'Reference link definition must update');
        assert.ok(formsAfter.content.includes('- middle [[New]]'), 'Stray backtick in previous list item must not swallow next item');

        // H (folder wrong case): Dir/n.md moved via `dir` -> `Other`
        await createNote(sub, { path: 'Dir/n.md', content: '# N\n' });
        await createNote(sub, { path: 'r2.md', content: 'See [[Dir/n]].\n' });
        const dirMove = await moveNoteOrFolder(sub, 'dir', 'Other');
        assert.equal(dirMove.moved.filesMoved, 1);
        const r2After = await getNote(sub, 'r2.md');
        assert.ok(r2After.content.includes('[[Other/n]]'));

        // G: Non-UTF-8 note flagged readOnly in getNote and refused by saveNote
        const latin1 = Buffer.from([0x63, 0x61, 0x66, 0xe9, 0x0a, 0x6c, 0x69, 0x6e, 0x65, 0x0a]);
        await fsp.writeFile(path.join(notesDir, 'latin1.md'), latin1);
        const gLatin = await getNote(sub, 'latin1.md');
        assert.equal(gLatin.encoding, 'non-utf8');
        assert.equal(gLatin.readOnly, true);
        assert.equal(gLatin.content, null);
        await assert.rejects(
          () => saveNote(sub, 'latin1.md', 'overwrite'),
          (err) => err.statusCode === 422
        );
        assert.deepEqual(await fsp.readFile(path.join(notesDir, 'latin1.md')), latin1);

        // I: Rename cannot silently repoint an existing subfolder link OR an alias link
        await createNote(sub, { path: 'a/Dup.md', content: '# A Dup\n' });
        await createNote(sub, { path: 'b/Dup.md', content: '# B Dup\n' });
        await createNote(sub, { path: 'a/src.md', content: 'See [[Dup]].\n' });
        await createNote(sub, { path: 'x.md', content: '# X\n' });
        await moveNoteOrFolder(sub, 'x.md', 'Dup.md');
        const srcAfterRootDup = await getNote(sub, 'a/src.md');
        assert.ok(
          srcAfterRootDup.content.includes('[[a/Dup]]'),
          `Expected a/src.md to stay pointed at a/Dup.md, got: ${srcAfterRootDup.content}`
        );

        await createNote(sub, { path: 'B.md', content: '---\naliases: [Nick]\n---\n# B\n' });
        await createNote(sub, { path: 'aliasRef.md', content: 'See [[Nick]].\n' });
        await createNote(sub, { path: 'C.md', content: '# C\n' });
        await moveNoteOrFolder(sub, 'C.md', 'Nick.md');
        const aliasRefAfter = await getNote(sub, 'aliasRef.md');
        assert.ok(
          aliasRefAfter.content.includes('[[B]]'),
          `Expected alias link to stay pointed at B.md rather than repointing to Nick.md, got: ${aliasRefAfter.content}`
        );
      } finally {
        closeNoteIndex(sub);
        await fsp.rm(sub, { recursive: true, force: true }).catch(() => {});
      }
    });

    await check('regression r3 (1-6 + perf): list-marker fences, wrapped inline code in quotes, list indented code, single-quoted YAML apostrophe, BOM line 1, creating inside bracketed folder, linear unmatched brackets', async () => {
      const sub = await fsp.mkdtemp(path.join(os.tmpdir(), 'alexandria-notes-r3-'));
      try {
        const notesDir = path.join(sub, 'memory', 'notes');
        await fsp.mkdir(path.join(notesDir, 'Papers [2024]'), { recursive: true });
        await createNote(sub, { path: 'Old.md', content: '# Old\n' });

        // 1: Fence opening on a list marker line (`- ``` ` and `1. ```js`)
        await createNote(sub, {
          path: 'listfence.md',
          content: '- ```\n  #codetag [[Old]]\n  ```\n\n[[Old]] #realtag\n\n## Later\n',
        });

        // 2: Inline code wrapping inside blockquote/callout
        await createNote(sub, {
          path: 'quotecode.md',
          content: '> [!note]\n> run `x\n> [[Old]]` ok\n',
        });

        // 3: Indented code inside a list item (listContentCol + 4 = 6+ spaces; 10 spaces here)
        await createNote(sub, {
          path: 'listcode.md',
          content: '- item\n\n          [[Old]] code\n',
        });

        // 4: Single-quoted YAML front matter apostrophe escaping
        await createNote(sub, {
          path: 'yamlap.md',
          content: "---\nrelated: '[[Old]]'\n---\nBody\n",
        });

        // 5: BOM on line 1 (heading + reference link def)
        await fsp.writeFile(path.join(notesDir, 'bomhead.md'), Buffer.from('\uFEFF# Head\nx\n', 'utf8'));
        await fsp.writeFile(path.join(notesDir, 'bomref.md'), Buffer.from('\uFEFF[r]: Old.md\n', 'utf8'));

        // 6: Creating notes & attachments inside an existing bracketed folder succeeds while new `#` filename still fails
        const inExisting = await createNote(sub, { path: 'Papers [2024]/new.md', content: 'inside [[Old]]\n' });
        assert.equal(inExisting.path, 'Papers [2024]/new.md');
        await assert.rejects(
          () => createNote(sub, { path: 'Papers [2024]/bad#name.md', content: 'no' }),
          (err) => err.statusCode === 400
        );

        await moveNoteOrFolder(sub, 'Old.md', "Bob's.md");

        const lf = await getNote(sub, 'listfence.md');
        assert.ok(lf.content.includes('  #codetag [[Old]]'), 'Code inside list-marker fence stays untouched');
        assert.ok(lf.content.includes("[[Bob's]] #realtag"), 'Real link after list-marker fence must update');
        assert.ok(lf.tags.includes('realtag') && !lf.tags.includes('codetag'));
        assert.equal(lf.headings.length, 1);

        const qc = await getNote(sub, 'quotecode.md');
        assert.ok(qc.content.includes('> [[Old]]` ok'), 'Inline code wrapping inside quote/callout must stay untouched');

        const lc = await getNote(sub, 'listcode.md');
        assert.ok(lc.content.includes('          [[Old]] code'), 'Indented code inside list item must stay untouched');

        const ya = await getNote(sub, 'yamlap.md');
        assert.ok(ya.content.includes("related: '[[Bob''s]]'"), `Expected valid YAML single-quote escape, got: ${ya.content}`);

        const bh = await getNote(sub, 'bomhead.md');
        assert.equal(bh.headings.length, 1);
        assert.equal(bh.headings[0].text, 'Head');

        const br = await getNote(sub, 'bomref.md');
        assert.ok(br.content.includes("[r]: Bob's.md"), `Expected updated BOM line-1 refdef, got: ${br.content}`);

        // Linear-time parse on 40,000 unmatched `[`
        const t0 = Date.now();
        parseMarkdown('[x '.repeat(40000));
        const elapsed = Date.now() - t0;
        assert.ok(elapsed < 10_000, `Expected linear parse without hanging, took ${elapsed}ms`);
      } finally {
        closeNoteIndex(sub);
        await fsp.rm(sub, { recursive: true, force: true }).catch(() => {});
      }
    });

    await check('incremental lookup cache and targeted link resolution stay exact across create, alias/heading save, move, and trash', async () => {
      const sub = await fsp.mkdtemp(path.join(os.tmpdir(), 'alexandria-notes-inc-'));
      try {
        // Seed links pointing at a not-yet-created target via stem, relative path, alias, heading, and block ID
        await createNote(sub, {
          path: 'Ref/Linker.md',
          content: [
            '# Linker',
            'Bare: [[TargetNote]]',
            'Heading: [[TargetNote#Deep Section]]',
            'Block: [[TargetNote#^blk1]]',
            'Alias: [[Alt Name]]',
            'Relative: [rel](../Dest/TargetNote.md)',
          ].join('\n') + '\n',
        });

        let out = await getOutgoingLinks(sub, 'Ref/Linker.md');
        assert.ok(out.links.every((l) => l.status === 'unresolved'), 'All links start unresolved');

        // Creating Dest/TargetNote.md must resolve stem + relative links immediately via targeted indexSingleFile
        await createNote(sub, {
          path: 'Dest/TargetNote.md',
          content: '# TargetNote\n\nPlain body.\n',
        });
        out = await getOutgoingLinks(sub, 'Ref/Linker.md');
        const byRaw = (raw) => out.links.find((l) => l.raw === raw);
        assert.equal(byRaw('[[TargetNote]]')?.status, 'resolved');
        assert.equal(byRaw('[[TargetNote]]')?.resolvedPath, 'Dest/TargetNote.md');
        assert.equal(byRaw('[rel](../Dest/TargetNote.md)')?.status, 'resolved');
        assert.equal(byRaw('[[TargetNote#Deep Section]]')?.status, 'missing-heading');
        assert.equal(byRaw('[[TargetNote#^blk1]]')?.status, 'missing-block');
        assert.equal(byRaw('[[Alt Name]]')?.status, 'unresolved');

        // Saving TargetNote with alias, heading, and block ID must update cached lookup + re-resolve all incoming links
        await saveNote(
          sub,
          'Dest/TargetNote.md',
          '---\naliases: [Alt Name]\n---\n# TargetNote\n\n## Deep Section\n\nAnchored line ^blk1\n'
        );
        out = await getOutgoingLinks(sub, 'Ref/Linker.md');
        assert.equal(byRaw('[[TargetNote#Deep Section]]')?.status, 'resolved');
        assert.equal(byRaw('[[TargetNote#^blk1]]')?.status, 'resolved');
        assert.equal(byRaw('[[Alt Name]]')?.status, 'resolved');
        assert.equal(byRaw('[[Alt Name]]')?.resolvedPath, 'Dest/TargetNote.md');

        const bl = await getBacklinks(sub, 'Dest/TargetNote.md');
        assert.equal(bl.backlinks.length, 5, 'All 5 incoming links must appear in backlinks');

        // Moving Dest/TargetNote.md -> Archive/MovedTarget.md uses incremental applyMoveIndexUpdate
        await moveNoteOrFolder(sub, 'Dest/TargetNote.md', 'Archive/MovedTarget.md');
        const movedBl = await getBacklinks(sub, 'Archive/MovedTarget.md');
        assert.equal(movedBl.backlinks.length, 5, 'All 5 backlinks must follow incremental move update');
        const oldBl = await getBacklinks(sub, 'Dest/TargetNote.md');
        assert.equal(oldBl.backlinks.length, 0, 'Old path must have 0 backlinks after move');

        // Trashing Archive/MovedTarget.md uses targeted removeIndexedPaths -> links become unresolved
        const tr = await trashPath(sub, 'Archive/MovedTarget.md');
        out = await getOutgoingLinks(sub, 'Ref/Linker.md');
        assert.ok(out.links.every((l) => l.status === 'unresolved'), 'Trashing target must mark incoming links unresolved');

        // Restoring brings all 5 backlinks back immediately
        await restoreTrash(sub, tr.trashed.id);
        const restoredBl = await getBacklinks(sub, 'Archive/MovedTarget.md');
        assert.equal(restoredBl.backlinks.length, 5, 'Restoring target must re-resolve all 5 backlinks');
      } finally {
        closeNoteIndex(sub);
        await fsp.rm(sub, { recursive: true, force: true }).catch(() => {});
      }
    });

    await check('issue #38 markdown edge cases: lazy quote code, YAML quotes, unclosed list fence, linear ](, and tab list markers', async () => {
      const sub = await fsp.mkdtemp(path.join(os.tmpdir(), 'alexandria-notes-md38-'));
      try {
        await createNote(sub, { path: 'Old.md', content: '# Old\n' });

        // 1. Lazy blockquote continuation line inside inline code
        await createNote(sub, {
          path: 'lazyquote.md',
          content: '> t `start\n[[Old]] end` z\n\nReal [[Old]]\n',
        });

        // 2. Exact YAML enclosing quote detection (plain, double-quoted, single-quoted, flow array)
        await createNote(sub, {
          path: 'yamlquotes.md',
          content: [
            '---',
            "plain: Bob's [[Old]] and Al's",
            'dbl: "Bob\'s [[Old]] and Al\'s"',
            "sgl: 'See [[Old]]'",
            "arr: ['[[Old]]', \"Al's [[Old]]\"]",
            '---',
            'Body [[Old]]',
            '',
          ].join('\n'),
        });

        // 3. Unclosed fence on a list marker line ends when the list item ends
        await createNote(sub, {
          path: 'unclosedlistfence.md',
          content: '- ```\n  still code [[Old]]\n\nOutside [[Old]] #aftertag\n',
        });

        // 4. Tab-indented list marker computes 4-space tab stop (`-\titem` -> col 4; `\t  ` is col 6 < 8, prose not code!)
        await createNote(sub, {
          path: 'tablist.md',
          content: '-\titem\n\n\t  [[Old]] prose\n\n\t    [[Old]] code\n',
        });

        await moveNoteOrFolder(sub, 'Old.md', "Bob's.md");

        const lq = await getNote(sub, 'lazyquote.md');
        assert.ok(lq.content.includes('> t `start\n[[Old]] end` z'), `Lazy quote inline code must stay untouched: ${lq.content}`);
        assert.ok(lq.content.includes("Real [[Bob's]]"), `Real link after lazy quote must update: ${lq.content}`);

        const yq = await getNote(sub, 'yamlquotes.md');
        assert.ok(yq.content.includes("plain: Bob's [[Bob's]] and Al's"), `Plain YAML must not double apostrophe: ${yq.content}`);
        assert.ok(yq.content.includes('dbl: "Bob\'s [[Bob\'s]] and Al\'s"'), `Double-quoted YAML must not double apostrophe: ${yq.content}`);
        assert.ok(yq.content.includes("sgl: 'See [[Bob''s]]'"), `Single-quoted YAML must double apostrophe: ${yq.content}`);
        assert.ok(yq.content.includes("arr: ['[[Bob''s]]', \"Al's [[Bob's]]\"]"), `Flow array quotes handled per element: ${yq.content}`);

        const ulf = await getNote(sub, 'unclosedlistfence.md');
        assert.ok(ulf.content.includes('  still code [[Old]]'), `Indented line inside unclosed list fence stays protected: ${ulf.content}`);
        assert.ok(ulf.content.includes("Outside [[Bob's]] #aftertag"), `Unindented line after unclosed list fence must update: ${ulf.content}`);
        assert.ok(ulf.tags.includes('aftertag'), 'Tag after unclosed list fence must be extracted');

        const tl = await getNote(sub, 'tablist.md');
        assert.ok(tl.content.includes("\t  [[Bob's]] prose"), `Col 6 continuation after tab list marker must update: ${tl.content}`);
        assert.ok(tl.content.includes('\t    [[Old]] code'), `Col 8 indented code after tab list marker must stay untouched: ${tl.content}`);

        // 5. Linear-time parse on adversarial long lines of `](` and `[](` (with and without trailing `)`)
        const t1 = Date.now();
        parseMarkdown('a]('.repeat(40000));
        parseMarkdown('[]('.repeat(40000));
        parseMarkdown('[]('.repeat(40000) + ')');
        parseMarkdown('[]('.repeat(40000) + ')'.repeat(20000));
        const ms = Date.now() - t1;
        assert.ok(ms < 10_000, `Expected linear parse without hanging on adversarial lines, took ${ms}ms`);
      } finally {
        closeNoteIndex(sub);
        await fsp.rm(sub, { recursive: true, force: true }).catch(() => {});
      }
    });

    await check('PR #115 follow-up fixes: list closed by top-level fence/1-space para, YAML block/tag/anchor scalars, quoted heading/table stray backtick', async () => {
      const sub = await fsp.mkdtemp(path.join(os.tmpdir(), 'alexandria-notes-md115-'));
      try {
        await createNote(sub, { path: 'Old.md', content: '# Old\n' });

        // 1a. Top-level fence after list item ends list so later 2-space fence stays protected
        await createNote(sub, {
          path: 'list-fence-gap.md',
          content: '- item\n```\nx\n```\n\n  ```\necho [[Old]]\n  ```\n\nAfter [[Old]]\n',
        });

        // 1b. 1-space paragraph after blank line ends list so later 2-space fence stays protected
        await createNote(sub, {
          path: 'list-para-gap.md',
          content: '- item\n\n para\n\n  ```\necho [[Old]]\n  ```\n\nAfter [[Old]]\n',
        });

        // 2. YAML plain scalar with comma+apostrophe, block scalar starting with apostrophe, and tag/anchor single quotes
        await createNote(sub, {
          path: 'yaml-edge.md',
          content: [
            '---',
            "summary: Yes, 'twas [[Old]] night",
            'block: |',
            "  'tis about [[Old]]",
            "tagged: !!str '[[Old]]'",
            "anchored: &a '[[Old]]'",
            '---',
            'Body [[Old]]',
            '',
          ].join('\n'),
        });

        // 3. Stray backtick in quoted heading or table row must not swallow next line's link
        await createNote(sub, {
          path: 'quoted-heading.md',
          content: '> # The ` key\nSee [[Old]] and `x`\n\n| col `a | b |\n| --- | --- |\n| [[Old]] | `c |\n',
        });

        // 4. Hard line break (`\` at end of line) must not hide Markdown links on the next line
        await createNote(sub, {
          path: 'hardbreak.md',
          content: 'line one\\\n[see](Old.md)\n',
        });

        // 5. Nested list returning to parent item must not misclassify subsequent lines as indented code
        await createNote(sub, {
          path: 'nested-list-tab.md',
          content: '- a\n\t- b\n\n\tparagraph of a\n\n\tsecond [[Old]]\n',
        });
        await createNote(sub, {
          path: 'nested-list-space.md',
          content: '- a\n    - b\n\n  back in a\n\n    still in a [[Old]] #tagx\n\n    - [ ] task [[Old]]\n',
        });

        // 6. YAML keys with spaces, Unicode accents, quotes, colons without space, list-item keys, and nested block scalars
        await createNote(sub, {
          path: 'yaml-unicode-keys.md',
          content: [
            '---',
            "related note: '[[Old]]'",
            "título: '[[Old]]'",
            '"up": \'[[Old]]\'',
            "a:b: '[[Old]]'",
            'my text: |',
            "  'tis [[Old]]",
            'o:',
            '  a: |',
            "  b: '[[Old]]'",
            'people:',
            "- name: '[[Old]]'",
            "- related note: '[[Old]]'",
            '- "up": \'[[Old]]\'',
            "- - k: '[[Old]]'",
            "- anchored: &a '[[Old]]'",
            '- blk: |',
            "    'tis [[Old]]",
            '---',
            'Body [[Old]]',
            '',
          ].join('\n'),
        });

        // 7. List item opening a code fence on the marker line keeps its list level after the fence closes
        await createNote(sub, {
          path: 'list-marker-fence-cont.md',
          content: '- ```js\n  let a;\n  ```\n\t- [ ] sub [[Old]] #tagz\n\n    still in the item [[Old]]\n',
        });

        await moveNoteOrFolder(sub, 'Old.md', "Bob's.md");

        const lfg = await getNote(sub, 'list-fence-gap.md');
        assert.ok(lfg.content.includes('echo [[Old]]'), `Code fence after top-level fence must stay untouched: ${lfg.content}`);
        assert.ok(lfg.content.includes("After [[Bob's]]"), `Link after fence must update: ${lfg.content}`);

        const lpg = await getNote(sub, 'list-para-gap.md');
        assert.ok(lpg.content.includes('echo [[Old]]'), `Code fence after 1-space para must stay untouched: ${lpg.content}`);
        assert.ok(lpg.content.includes("After [[Bob's]]"), `Link after fence must update: ${lpg.content}`);

        const ye = await getNote(sub, 'yaml-edge.md');
        assert.ok(ye.content.includes("summary: Yes, 'twas [[Bob's]] night"), `Plain comma+apostrophe YAML unchanged: ${ye.content}`);
        assert.ok(ye.content.includes("  'tis about [[Bob's]]"), `YAML block scalar must not double apostrophe: ${ye.content}`);
        assert.ok(ye.content.includes("tagged: !!str '[[Bob''s]]'"), `Tagged single-quoted YAML must double apostrophe: ${ye.content}`);
        assert.ok(ye.content.includes("anchored: &a '[[Bob''s]]'"), `Anchored single-quoted YAML must double apostrophe: ${ye.content}`);

        const qh = await getNote(sub, 'quoted-heading.md');
        assert.ok(qh.content.includes("See [[Bob's]] and `x`"), `Link after quoted heading stray backtick must update: ${qh.content}`);
        assert.ok(qh.content.includes("| [[Bob's]] | `c |"), `Link after table row stray backtick must update: ${qh.content}`);

        const hb = await getNote(sub, 'hardbreak.md');
        assert.ok(hb.content.includes("[see](Bob's.md)"), `Link after trailing backslash must update: ${hb.content}`);

        const nlt = await getNote(sub, 'nested-list-tab.md');
        assert.ok(nlt.content.includes("\tsecond [[Bob's]]"), `Tab-indented parent list continuation must update: ${nlt.content}`);

        const nls = await getNote(sub, 'nested-list-space.md');
        assert.ok(nls.content.includes("still in a [[Bob's]] #tagx"), `Space-indented parent list continuation must update: ${nls.content}`);
        assert.ok(nls.content.includes("- [ ] task [[Bob's]]"), `Task in parent list continuation must update: ${nls.content}`);
        assert.ok(nls.tags.includes('tagx'), 'Tag in parent list continuation must be extracted');
        assert.equal(nls.tasks.length, 1, 'Task in parent list continuation must be extracted');

        const yuk = await getNote(sub, 'yaml-unicode-keys.md');
        assert.ok(yuk.content.includes("related note: '[[Bob''s]]'"), `Spaced YAML key single quote escaped: ${yuk.content}`);
        assert.ok(yuk.content.includes("título: '[[Bob''s]]'"), `Accented YAML key single quote escaped: ${yuk.content}`);
        assert.ok(yuk.content.includes('"up": \'[[Bob\'\'s]]\''), `Quoted YAML key single quote escaped: ${yuk.content}`);
        assert.ok(yuk.content.includes("a:b: '[[Bob''s]]'"), `Colon-in-key single quote escaped: ${yuk.content}`);
        assert.ok(yuk.content.includes("  'tis [[Bob's]]"), `Spaced-key block scalar not escaped: ${yuk.content}`);
        assert.ok(yuk.content.includes("  b: '[[Bob''s]]'"), `Sibling after empty nested block scalar escaped: ${yuk.content}`);
        assert.ok(yuk.content.includes("- name: '[[Bob''s]]'"), `List-item key single quote escaped: ${yuk.content}`);
        assert.ok(yuk.content.includes("- related note: '[[Bob''s]]'"), `List-item spaced key single quote escaped: ${yuk.content}`);
        assert.ok(yuk.content.includes('- "up": \'[[Bob\'\'s]]\''), `List-item quoted key single quote escaped: ${yuk.content}`);
        assert.ok(yuk.content.includes("- - k: '[[Bob''s]]'"), `Nested list-item key single quote escaped: ${yuk.content}`);
        assert.ok(yuk.content.includes("- anchored: &a '[[Bob''s]]'"), `List-item anchored key single quote escaped: ${yuk.content}`);
        assert.ok(yuk.content.includes("    'tis [[Bob's]]"), `List-item block scalar not escaped: ${yuk.content}`);

        const lmfc = await getNote(sub, 'list-marker-fence-cont.md');
        assert.ok(lmfc.content.includes("\t- [ ] sub [[Bob's]] #tagz"), `Task after list-marker fence must update: ${lmfc.content}`);
        assert.ok(lmfc.content.includes("    still in the item [[Bob's]]"), `Continuation para after list-marker fence must update: ${lmfc.content}`);
        assert.ok(lmfc.tags.includes('tagz'), 'Tag after list-marker fence must be extracted');
        assert.equal(lmfc.tasks.length, 1, 'Task after list-marker fence must be extracted');
      } finally {
        closeNoteIndex(sub);
        await fsp.rm(sub, { recursive: true, force: true }).catch(() => {});
      }
    });

    await check('folder move preserves empty subfolders in the tree, and existing folders keep on-disk casing', async () => {
      const sub = await fsp.mkdtemp(path.join(os.tmpdir(), 'alexandria-notes-folders-'));
      try {
        // 1. Folder move with empty nested subfolders (and zero-file empty folder move)
        await createNote(sub, { path: 'Proj/a.md', content: '# A\n' });
        await createFolder(sub, 'Proj/Drafts');
        await createFolder(sub, 'Proj/Later/Deep');

        await moveNoteOrFolder(sub, 'Proj', 'Project');

        const projTree = await getNotesTree(sub, { folder: 'Project' });
        assert.deepEqual(
          projTree.folders.map((f) => f.path),
          ['Project/Drafts', 'Project/Later'],
          'Empty subfolders must stay in the tree immediately after folder rename'
        );
        const laterTree = await getNotesTree(sub, { folder: 'Project/Later' });
        assert.deepEqual(
          laterTree.folders.map((f) => f.path),
          ['Project/Later/Deep'],
          'Nested empty subfolder must stay in the tree immediately after folder rename'
        );
        const oldTree = await getNotesTree(sub, { folder: 'Proj' });
        assert.equal(oldTree.folders.length, 0, 'Old folder prefix must be cleared');

        // Moving an entirely empty folder tree (0 files) also preserves its empty children
        await createFolder(sub, 'Blank/One/Two');
        await moveNoteOrFolder(sub, 'Blank', 'RenamedBlank');
        const rbTree = await getNotesTree(sub, { folder: 'RenamedBlank' });
        assert.deepEqual(rbTree.folders.map((f) => f.path), ['RenamedBlank/One']);
        const rbChild = await getNotesTree(sub, { folder: 'RenamedBlank/One' });
        assert.deepEqual(rbChild.folders.map((f) => f.path), ['RenamedBlank/One/Two']);

        // 2. Folder keeps the casing it has on disk on case-insensitive filesystems
        await createFolder(sub, 'f/H');
        const notesRoot = path.join(sub, 'memory', 'notes');
        let isCaseInsensitiveFs = false;
        try {
          const st = await fsp.stat(path.join(notesRoot, 'F', 'h'));
          isCaseInsensitiveFs = st.isDirectory();
        } catch {
          isCaseInsensitiveFs = false;
        }

        const created = await createNote(sub, { path: 'F/H/x.md', content: '# X\n' });
        const attached = await saveAttachment(sub, 'F/h/pic.png', Buffer.from([0x89, 0x50, 0x4e, 0x47]));
        const subCreated = await createFolder(sub, 'F/h/Sub');

        if (isCaseInsensitiveFs) {
          assert.equal(created.path, 'f/H/x.md', 'Note created under case-variant folder keeps on-disk casing');
          assert.equal(created.folder, 'f/H');
          assert.equal(attached.path, 'f/H/pic.png', 'Attachment saved under case-variant folder keeps on-disk casing');
          assert.equal(subCreated.folder, 'f/H/Sub', 'Subfolder created under case-variant folder keeps on-disk casing');

          const treeBeforeRebuild = await getNotesTree(sub, { folder: '' });
          await syncNoteIndex(sub);
          const treeAfterRebuild = await getNotesTree(sub, { folder: '' });
          assert.deepEqual(
            treeBeforeRebuild.folders.map((f) => f.path),
            treeAfterRebuild.folders.map((f) => f.path),
            'Folder casing in tree must match a full rebuild identically'
          );
          const fhTree = await getNotesTree(sub, { folder: 'f/H' });
          assert.deepEqual(fhTree.folders.map((f) => f.path), ['f/H/Sub']);
          assert.ok(fhTree.files.some((f) => f.path === 'f/H/x.md'));
          assert.ok(fhTree.files.some((f) => f.path === 'f/H/pic.png'));
        } else {
          // On case-sensitive filesystems (Linux), F/H is a distinct folder and keeps its own casing
          assert.equal(created.path, 'F/H/x.md');
          assert.equal(attached.path, 'F/h/pic.png');
          assert.equal(subCreated.folder, 'F/h/Sub');
        }
      } finally {
        closeNoteIndex(sub);
        await fsp.rm(sub, { recursive: true, force: true }).catch(() => {});
      }
    });

    await check('quoted YAML mapping keys inside list items escape apostrophes/quotes on rename, and large front matter rewrites in linear time', async () => {
      const md = [
        '---',
        'items:',
        "  - '[[Old]]': value",
        "  - - '[[Old]]': nested",
        '  - "[[Old]]": dq',
        "  - !str '[[Old]]': tagged",
        "  - name: '[[Old]]'",
        '---',
        'Body [[Old]].',
        '',
      ].join('\n');

      const outApos = rewriteLinksInMarkdown(md, (link) =>
        link.target === 'Old' ? { target: "Bob's" } : null
      );
      assert.equal(outApos.changes, 6);
      assert.ok(outApos.content.includes("- '[[Bob''s]]': value"), 'Single-quoted key in list item must double apostrophe');
      assert.ok(outApos.content.includes("- - '[[Bob''s]]': nested"), 'Nested list single-quoted key must double apostrophe');
      assert.ok(outApos.content.includes('- "[[Bob\'s]]": dq'), 'Double-quoted key keeps literal apostrophe');
      assert.ok(outApos.content.includes("- !str '[[Bob''s]]': tagged"), 'Tagged single-quoted key in list item doubles apostrophe');
      assert.ok(outApos.content.includes("- name: '[[Bob''s]]'"), 'List-item mapping value still doubles apostrophe');
      assert.ok(outApos.content.includes("Body [[Bob's]]."), 'Body link keeps literal apostrophe');

      const outQuote = rewriteLinksInMarkdown(md, (link) =>
        link.target === 'Old' ? { target: 'Say "Hi"' } : null
      );
      assert.ok(outQuote.content.includes('- "[[Say \\"Hi\\"]]": dq'), 'Double-quoted key in list item escapes quotes');

      // Linear-time front matter rewrite with 2,500 links
      const manyLines = ['---', 'refs:'];
      for (let i = 0; i < 2500; i++) {
        manyLines.push(`  - '[[Old]]'`);
      }
      manyLines.push('---', 'Done.');
      const bigMd = manyLines.join('\n');
      const t0 = performance.now();
      const bigOut = rewriteLinksInMarkdown(bigMd, (link) =>
        link.target === 'Old' ? { target: "Bob's" } : null
      );
      const elapsedMs = performance.now() - t0;
      assert.equal(bigOut.changes, 2500);
      assert.ok(bigOut.content.includes("  - '[[Bob''s]]'"));
      assert.ok(elapsedMs < 2000, `Expected linear-time rewrite for 2,500 front-matter links, took ${Math.round(elapsedMs)}ms`);
    });

    await check('extractOpening strips trailing Obsidian ^block-id tokens and skips standalone block-id lines', async () => {
      const p1 = parseMarkdown('# Title\n\nThe quiet harbour at dawn. ^pond-1\n\nSecond paragraph.');
      assert.equal(p1.opening, 'The quiet harbour at dawn.');

      const p2 = parseMarkdown('# Title\n\n^orphan-1\n\nFirst line of opening\ncontinues here. ^para-2\n');
      assert.equal(p2.opening, 'First line of opening\ncontinues here.');

      const p3 = parseMarkdown('Compute x^2 and note ^mid inside text. ^end-3\n');
      assert.equal(p3.opening, 'Compute x^2 and note ^mid inside text.');

      const p4 = parseMarkdown('Standalone quote\n^after-quote\n\nNext para');
      assert.equal(p4.opening, 'Standalone quote');

      const p5 = parseMarkdown('- ^list-id\n\nActual prose after list block id.');
      assert.equal(p5.opening, 'Actual prose after list block id.');

      const t0 = performance.now();
      const longSpaces = parseMarkdown('a' + ' '.repeat(80000) + 'b ^long-id');
      assert.ok(performance.now() - t0 < 500, 'stripTrailingBlockId must stay linear on long whitespace');
      assert.ok(longSpaces.opening.startsWith('a') && !longSpaces.opening.includes('^long-id'));
    });

    await check('a note begins with its first words: no row of a table, no picture, no comment, no text of a footnote', async () => {
      const opening = (text) => parseMarkdown(text).opening;
      assert.equal(opening('| Book | Done |\n| --- | --- |\n| Walden | no |\n\n![[a plan.png|300]]\n\n![a plan](plan.jpg)\n\n%% later %%\n\n%%\nnot this\n\nnor this\n%%\n\n[^1]: Page 4.\n\nThree beds. ![[b.png]]\n| x |\n'), 'Three beds. ![[b.png]]');
      assert.equal(opening('%% aside %% Said.'), 'Said.');
      assert.equal(opening('%% aside %% %% and more %%\nSaid.'), 'Said.');
      assert.equal(opening('%% aside %% # Beds\nSaid.'), 'Said.');
      assert.equal(opening(`%% ${'aside '.repeat(40)}%% Said.`), 'Said.');
      assert.equal(opening(`Said %% ${'aside '.repeat(40)}%% twice.`), 'Said twice.');
      assert.equal(opening('In `a %% b %% c` it stays.'), 'In `a %% b %% c` it stays.');
      assert.equal(opening('>\n\nSaid.'), 'Said.');
      assert.equal(opening('> [!note]-\n\nSaid.'), 'Said.');
      assert.equal(opening('> [!note]\n> Said.'), '> Said.');
      assert.equal(opening('> [!note] Beds\n> Said.'), '> [!note] Beds\n> Said.');
      assert.equal(opening('%% never closed\n\nSaid.'), '%% never closed');
      assert.equal(opening('![[Beds]]\n'), '![[Beds]]');
      assert.equal(opening('- [ ]\n- [ ] ^t1\n-\n- [ ] Dig\n'), '- [ ] Dig');
      assert.equal(opening('| only | a table |\n| --- | --- |\n'), '');
      assert.equal(opening('[^1]: Page 4,\nand page 5.\n\n    And a word about it.\n\nSaid.'), 'Said.');
      assert.equal(opening('[^1]: Page 4.\n# Beds\nSaid.'), 'Said.');
      assert.equal(opening('[^1]: Page 4,\nand page 5.\n---\nSaid.'), 'Said.');
      assert.equal(opening('%%\nnot this\n%% Said.\nAnd this.'), 'Said.\nAnd this.');
    });

    await check('a note is called by its file; only a name nobody gave stands back behind its heading', async () => {
      const called = (fileName, text) => parseMarkdown(text, { fallbackTitle: fileName, fileName }).title;
      assert.equal(called('Kitchen garden', '# What to do\n'), 'Kitchen garden');
      assert.equal(called('Kitchen garden', '---\ntitle: The garden\n---\n# What to do\n'), 'The garden');
      assert.equal(called('Untitled 3', '# What to do\n'), 'What to do');
      assert.equal(called('202611201530', '# What to do\n'), 'What to do');
      assert.equal(called('202611201530', 'No heading.\n'), '202611201530');
      assert.equal(called('2026-11-20', '# Friday\n'), '2026-11-20');
    });

    await check('a name that is taken is said in words, for a note, a file and a folder', async () => {
      const sub = await fsp.mkdtemp(path.join(os.tmpdir(), 'alexandria-notes-taken-'));
      try {
        for (const p of ['Garden/Beans.md', 'Garden/Peas.md', 'Beans.md', 'Shed/Rake.md']) await createNote(sub, { path: p, content: 'x' });
        await saveAttachment(sub, 'a.png', Buffer.from('a'));
        await saveAttachment(sub, 'b.png', Buffer.from('b'));
        const said = (from, to) => moveNoteOrFolder(sub, from, to).then(() => 'moved', (err) => `${err.statusCode} ${err.message}`);
        assert.equal(await said('Garden/Peas.md', 'Garden/Beans.md'), '409 There is already a note called Beans in Garden.');
        assert.equal(await said('Garden/Peas.md', 'Beans.md'), '409 There is already a note called Beans.');
        assert.equal(await said('a.png', 'b.png'), '409 There is already a file called b.png.');
        assert.equal(await said('Shed', 'Garden'), '409 There is already a folder called Garden.');
      } finally {
        closeNoteIndex(sub);
        await fsp.rm(sub, { recursive: true, force: true }).catch(() => {});
      }
    });

    await check('notes copied by hand into an archive that had none are seen while the app runs, and those after them', async () => {
      const sub = await fsp.mkdtemp(path.join(os.tmpdir(), 'alexandria-notes-byhand-'));
      try {
        const seen = async () => (await openNoteIndex(sub)).prepare('SELECT path FROM files ORDER BY path').all().map((r) => r.path).join();
        const until = async (want) => {
          for (let i = 0; i < 100 && (await seen()) !== want; i++) await new Promise((r) => setTimeout(r, 50));
          assert.equal(await seen(), want);
        };
        assert.equal(await seen(), '');
        await fsp.mkdir(path.join(sub, 'memory', 'notes', 'Garden'), { recursive: true });
        await fsp.writeFile(path.join(sub, 'memory', 'notes', 'Garden', 'Beans.md'), 'Beans.\n');
        await until('Garden/Beans.md');
        await fsp.writeFile(path.join(sub, 'memory', 'notes', 'Garden', 'Peas.md'), 'Peas.\n');
        await until('Garden/Beans.md,Garden/Peas.md');
      } finally {
        closeNoteIndex(sub);
        await fsp.rm(sub, { recursive: true, force: true }).catch(() => {});
      }
    });

    await check('chained rename after apostrophe in single-quoted YAML updates links and preserves backlinks', async () => {
      const sub = await fsp.mkdtemp(path.join(os.tmpdir(), 'alexandria-notes-apos-chain-'));
      try {
        await createNote(sub, { path: 'Old.md', content: '# Old\n\n## Part\n' });
        await createNote(sub, {
          path: 'Ref.md',
          content: [
            '---',
            "sgl: 'See [[Old]]'",
            "arr: ['[[Old#Part|label]]', \"[[Old]]\"]",
            'items:',
            "  - '[[Old]]': value",
            'block: |',
            '  [[Old]]',
            '---',
            'Body [[Old]].',
          ].join('\n'),
        });

        // 1st rename: Old -> O'Brien (escapes single quotes to '' inside single-quoted YAML)
        await moveNoteOrFolder(sub, 'Old.md', "O'Brien.md");
        const after1 = await getNote(sub, 'Ref.md');
        assert.ok(after1.content.includes("sgl: 'See [[O''Brien]]'"), after1.content);
        assert.ok(after1.content.includes("arr: ['[[O''Brien#Part|label]]', \"[[O'Brien]]\"]"), after1.content);
        assert.ok(after1.content.includes("  - '[[O''Brien]]': value"), after1.content);
        assert.ok(after1.content.includes("  [[O'Brien]]"), after1.content);

        // Verify ALL single-quoted YAML links resolve (zero unresolved links) between renames
        const blAfter1 = await getBacklinks(sub, "O'Brien.md");
        assert.ok(
          blAfter1.backlinks.filter((b) => b.sourcePath === 'Ref.md').length >= 6,
          `Expected all 6 links from Ref.md to resolve as backlinks, got ${blAfter1.backlinks.length}`
        );
        const unresolved1 = await getUnresolvedLinks(sub);
        assert.equal(
          unresolved1.links.length,
          0,
          `Expected 0 unresolved links after apostrophe rename, got ${JSON.stringify(unresolved1.links)}`
        );

        // 2nd rename: O'Brien -> O'Malley (must match ''-escaped single-quoted links too)
        await moveNoteOrFolder(sub, "O'Brien.md", "O'Malley.md");
        const after2 = await getNote(sub, 'Ref.md');
        assert.ok(after2.content.includes("sgl: 'See [[O''Malley]]'"), after2.content);
        assert.ok(after2.content.includes("arr: ['[[O''Malley#Part|label]]', \"[[O'Malley]]\"]"), after2.content);
        assert.ok(after2.content.includes("  - '[[O''Malley]]': value"), after2.content);
        assert.ok(after2.content.includes("  [[O'Malley]]"), after2.content);
        assert.ok(after2.content.includes("Body [[O'Malley]]."), after2.content);

        // 3rd rename: O'Malley -> Malley (plain name without apostrophe)
        await moveNoteOrFolder(sub, "O'Malley.md", 'Malley.md');
        const after3 = await getNote(sub, 'Ref.md');
        assert.ok(after3.content.includes("sgl: 'See [[Malley]]'"), after3.content);
        assert.ok(after3.content.includes("arr: ['[[Malley#Part|label]]', \"[[Malley]]\"]"), after3.content);
        assert.ok(after3.content.includes("  - '[[Malley]]': value"), after3.content);
        assert.ok(after3.content.includes('  [[Malley]]'), after3.content);
        assert.ok(after3.content.includes('Body [[Malley]].'), after3.content);
      } finally {
        closeNoteIndex(sub);
        await fsp.rm(sub, { recursive: true, force: true }).catch(() => {});
      }
    });
    await check('a quoted front matter value on two lines is escaped by a rename like one on a single line', async () => {
      const md = "---\na: 'begins\n  and [[Old]] ends'\nb: \"begins\n  [[Old]]\"\nc: plain words\n  'tis [[Old]]\nd: [[Old]]\n---\nBody.\n";
      const out = rewriteLinksInMarkdown(md, (link) => (link.target === 'Old' ? { target: `O'Malley "x"` } : null)).content;
      assert.ok(out.includes(`and [[O''Malley "x"]] ends'`), out);
      assert.ok(out.includes(`[[O'Malley \\"x\\"]]"`), out);
      assert.ok(out.includes(`d: [[O'Malley "x"]]`), out);
    });

    await check('a stray apostrophe in one property reaches nothing below it', async () => {
      const to = (md) => rewriteLinksInMarkdown(md, (link) => (link.target === 'Old' ? { target: "O'Neil" } : null)).content;
      for (const above of ["title: 'Tis the season", "title: The season\n  - 'tis here", "a:\n  b: 'twas\n  c: it's"]) {
        const sent = to(`---\n${above}\nrelated: "[[Old]]"\nplain: [[Old]]\nlast: the dogs'\n---\nBody.\n`);
        assert.ok(sent.includes(`related: "[[O'Neil]]"\nplain: [[O'Neil]]`), sent);
      }
      const found = parseMarkdown("---\ntitle: 'Tis\nrelated: '[[It''s]]'\n---\n").links.map((l) => l.target);
      assert.deepEqual(found, ["It's"]);
    });

    await check('a file another program makes while a new note is written out is not replaced', async () => {
      const other = path.join(tmpArchive, 'memory', 'notes', 'Raced.md');
      setAtomicFsHooks({ sync: async (fh) => { await fsp.writeFile(other, 'theirs'); await fh.sync(); } });
      try {
        await assert.rejects(createNote(tmpArchive, { path: 'Raced.md', content: 'mine' }), (err) => err.statusCode === 409);
      } finally {
        resetAtomicFsHooks();
      }
      assert.equal(await fsp.readFile(other, 'utf8'), 'theirs');
      assert.deepEqual((await fsp.readdir(path.dirname(other))).filter((name) => name.endsWith('.tmp')), []);
    });

    const quiet = async () => { await new Promise((r) => setTimeout(r, 500)); await syncNoteIndex(tmpArchive); }; // what was heard of before has been read
    await check('A file written a moment ago is found while others are still being written', async () => {
      const at = (name) => path.join(tmpArchive, 'memory', 'notes', name);
      await quiet();
      await fsp.writeFile(at('Ledge.png'), 'x');
      for (let i = 0; i < 8; i++) { await fsp.writeFile(at('Busy.txt'), String(i)); await new Promise((r) => setTimeout(r, 40)); } // the index waits until all is quiet
      assert.equal((await resolveLink(tmpArchive, 'Ledge.png')).resolvedPath, 'Ledge.png');
    });

    await check('moveNoteOrFolder with unique: true appends " 2", " 3" on collision while default move still returns 409', async () => {
      const sub = await fsp.mkdtemp(path.join(os.tmpdir(), 'alexandria-notes-unique-move-'));
      try {
        await createNote(sub, { path: 'Existing.md', content: 'Original.\n' });
        await createNote(sub, { path: 'Untitled.md', content: 'Second.\n' });

        await assert.rejects(
          () => moveNoteOrFolder(sub, 'Untitled.md', 'Existing.md'),
          (err) => err.statusCode === 409,
          'default move into an existing note must still fail with 409'
        );

        const first = await moveNoteOrFolder(sub, 'Untitled.md', 'Existing.md', { unique: true });
        assert.equal(first.moved.to, 'Existing 2.md');
        assert.equal((await getNote(sub, 'Existing.md')).content, 'Original.\n');
        assert.equal((await getNote(sub, 'Existing 2.md')).content, 'Second.\n');

        await createNote(sub, { path: 'Untitled.md', content: 'Third.\n' });
        const second = await moveNoteOrFolder(sub, 'Untitled.md', 'Existing.md', { unique: true });
        assert.equal(second.moved.to, 'Existing 3.md');
        assert.equal((await getNote(sub, 'Existing 3.md')).content, 'Third.\n');
      } finally {
        closeNoteIndex(sub);
        await fsp.rm(sub, { recursive: true, force: true }).catch(() => {});
      }
    });
  } finally {
    closeNoteIndex(tmpArchive);
    await fsp.rm(tmpArchive, { recursive: true, force: true }).catch(() => {});
  }

  console.log(`failed: ${failed}`);
  process.exitCode = failed === 0 ? 0 : 1;
}

run().catch((err) => {
  console.error(err);
  failed += 1;
  console.log(`failed: ${failed}`);
  process.exitCode = 1;
});
