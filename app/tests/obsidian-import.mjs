import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import fs from 'node:fs';
import fsp from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import AdmZip from 'adm-zip';
import { startServer } from '../server/index.mjs';
import { saveManuscriptChapter } from '../server/writes.mjs';
import { patchManuscript } from '../server/manuscripts/draft.mjs';
import { closeNoteIndex } from '../server/notes/index-db.mjs';
import { closeArchiveIndex } from '../server/index-db.mjs';
import { readPrivacyDoc, evaluateAgentAccess, setFolderAgentAccess, setEntityAgentAccess } from '../server/notes/privacy.mjs';
import {
  dryRunObsidianVault,
  importObsidianVault,
  listObsidianReports,
  stopObsidianImport,
  getObsidianImportProgress,
  registerPendingObsidianImport,
  releasePendingObsidianImport,
} from '../server/notes/obsidian.mjs';
import { getDraft } from '../server/manuscripts/draft.mjs';
import { spawn } from 'node:child_process';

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

function sha256(buf) {
  return crypto.createHash('sha256').update(buf).digest('hex');
}

function assertAccounting(report, label = '') {
  const sum =
    report.copied +
    report.updated +
    report.unchanged +
    report.conflicts.length +
    report.skipped.length +
    report.excluded +
    report.errors.length +
    (Number(report.remaining) || 0);
  assert.equal(
    report.totalDiscovered,
    sum,
    `${label}: totalDiscovered (${report.totalDiscovered}) must equal copied(${report.copied}) + updated(${report.updated}) + unchanged(${report.unchanged}) + conflicts(${report.conflicts.length}) + skipped(${report.skipped.length}) + excluded(${report.excluded}) + errors(${report.errors.length}) = ${sum}`
  );
}

/**
 * Snapshot every entry under `rootDir` (paths, types, mtimeMs, size, sha256)
 * without following symlinks, to prove the vault is strictly untouched.
 */
async function snapshotTree(rootDir) {
  const snap = new Map();
  async function walk(absDir, relPrefix) {
    const entries = await fsp.readdir(absDir, { withFileTypes: true });
    entries.sort((a, b) => a.name.localeCompare(b.name));
    for (const e of entries) {
      const abs = path.join(absDir, e.name);
      const rel = relPrefix ? `${relPrefix}/${e.name}` : e.name;
      const st = await fsp.lstat(abs);
      if (st.isSymbolicLink()) {
        snap.set(rel, { type: 'symlink', mtimeMs: Math.round(st.mtimeMs) });
      } else if (st.isDirectory()) {
        snap.set(rel, { type: 'dir', mtimeMs: Math.round(st.mtimeMs) });
        await walk(abs, rel);
      } else if (st.isFile()) {
        const buf = await fsp.readFile(abs);
        snap.set(rel, {
          type: 'file',
          size: st.size,
          mtimeMs: Math.round(st.mtimeMs),
          sha256: sha256(buf),
        });
      }
    }
  }
  await walk(rootDir, '');
  return snap;
}

function buildMinimalEpubBuffer(title = 'Harbor Almanac', author = 'Ada Mariner') {
  const zip = new AdmZip();
  zip.addFile('mimetype', Buffer.from('application/epub+zip', 'utf8'));
  zip.addFile(
    'META-INF/container.xml',
    Buffer.from(
      `<?xml version="1.0" encoding="UTF-8"?>
<container version="1.0" xmlns="urn:oasis:names:tc:opendocument:xmlns:container">
  <rootfiles>
    <rootfile full-path="OEBPS/content.opf" media-type="application/oebps-package+xml"/>
  </rootfiles>
</container>`,
      'utf8'
    )
  );
  zip.addFile(
    'OEBPS/content.opf',
    Buffer.from(
      `<?xml version="1.0" encoding="UTF-8"?>
<package xmlns="http://www.idpf.org/2007/opf" version="3.0" unique-identifier="uid">
  <metadata xmlns:dc="http://purl.org/dc/elements/1.1/">
    <dc:identifier id="uid">urn:uuid:synthetic-harbor-almanac</dc:identifier>
    <dc:title>${title}</dc:title>
    <dc:creator>${author}</dc:creator>
    <dc:language>en</dc:language>
  </metadata>
  <manifest>
    <item id="c1" href="ch1.xhtml" media-type="application/xhtml+xml"/>
  </manifest>
  <spine>
    <itemref idref="c1"/>
  </spine>
</package>`,
      'utf8'
    )
  );
  zip.addFile(
    'OEBPS/ch1.xhtml',
    Buffer.from(
      `<?xml version="1.0" encoding="UTF-8"?>
<html xmlns="http://www.w3.org/1999/xhtml">
<head><title>Chapter 1</title></head>
<body>
  <h1>Chapter 1. The Soundings</h1>
  <p>Tide tables measured along the outer breakwater at low water.</p>
  <p>Clear lantern bearings recorded every fourth hour.</p>
</body>
</html>`,
      'utf8'
    )
  );
  return zip.toBuffer();
}

function buildMinimalDocxBuffer(paragraphs) {
  const zip = new AdmZip();
  const bodyXml = paragraphs
    .map((p) => `<w:p><w:r><w:t>${p}</w:t></w:r></w:p>`)
    .join('');
  zip.addFile(
    'word/document.xml',
    Buffer.from(
      `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<w:document xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main">
  <w:body>${bodyXml}</w:body>
</w:document>`,
      'utf8'
    )
  );
  return zip.toBuffer();
}

async function writeFixture(baseDir, relPath, content) {
  const abs = path.join(baseDir, ...relPath.split('/'));
  await fsp.mkdir(path.dirname(abs), { recursive: true });
  await fsp.writeFile(abs, content);
  return abs;
}

let activeServerToken = '';

async function apiJson(baseUrl, method, reqPath, body, headers = {}) {
  const init = {
    method,
    headers: {
      ...(activeServerToken ? { 'X-Alexandria-Token': activeServerToken } : {}),
      ...headers,
    },
  };
  if (body !== undefined) {
    init.headers['Content-Type'] = init.headers['Content-Type'] || 'application/json';
    init.body = JSON.stringify(body);
  }
  const res = await fetch(`${baseUrl}${reqPath}`, init);
  const text = await res.text();
  let json = null;
  try { json = JSON.parse(text); } catch {}
  return { status: res.status, headers: res.headers, json, text };
}

function parseSseEvents(rawText) {
  const events = [];
  const blocks = rawText.replace(/\r\n/g, '\n').split('\n\n');
  for (const block of blocks) {
    const trimmed = block.trim();
    if (!trimmed) continue;
    let event = 'message';
    const dataLines = [];
    for (const line of trimmed.split('\n')) {
      if (line.startsWith('event:')) event = line.slice(6).trim();
      else if (line.startsWith('data:')) dataLines.push(line.slice(5).trim());
    }
    const rawData = dataLines.join('\n');
    let data = rawData;
    try { data = JSON.parse(rawData); } catch {}
    events.push({ event, data });
  }
  return events;
}

async function run() {
  const tmpRoot = await fsp.mkdtemp(path.join(os.tmpdir(), 'alexandria-obsidian-test-'));
  const vaultDir = path.join(tmpRoot, 'synthetic-vault');
  const outsideDir = path.join(tmpRoot, 'outside-symlink-target');
  const archiveDir = path.join(tmpRoot, 'archive');
  const httpArchiveDir = path.join(tmpRoot, 'http-archive');

  let srv = null;

  try {
    await fsp.mkdir(vaultDir, { recursive: true });
    await fsp.mkdir(outsideDir, { recursive: true });
    await fsp.mkdir(archiveDir, { recursive: true });
    await fsp.mkdir(httpArchiveDir, { recursive: true });
    await writeFixture(outsideDir, 'secret-outside.md', '# Do Not Follow Symlink\n');

    // ----- Build synthetic Obsidian vault fixture -----
    // Root file
    await writeFixture(vaultDir, 'Home.md', '# Vault Home\n\nWelcome to the test vault.\n');

    // Notes folder (regular notes + BOM/CRLF + non-UTF-8 + dataview + canvas + attachment + links)
    const bomCrlfBuf = Buffer.concat([
      Buffer.from([0xef, 0xbb, 0xbf]),
      Buffer.from('# Alpha Note\r\n\r\nLinks to [[Work/Sub/Target]] and [[Missing Ghost Note]].\r\n\r\n```dataview\nTABLE file.mtime FROM #project\n```\r\n', 'utf8'),
    ]);
    await writeFixture(vaultDir, 'Work/Alpha.md', bomCrlfBuf);

    // Non-UTF-8 (Latin-1 bytes: caf\xe9 \x93quote\x94)
    const latin1Buf = Buffer.from([0x23, 0x20, 0x43, 0x61, 0x66, 0xe9, 0x0a, 0x4e, 0x6f, 0x74, 0x65, 0x20, 0x93, 0x6f, 0x6b, 0x94, 0x0a]);
    await writeFixture(vaultDir, 'Work/LegacyLatin1.md', latin1Buf);

    await writeFixture(vaultDir, 'Work/Board.canvas', JSON.stringify({ nodes: [{ id: '1', type: 'text', text: 'Idea card' }], edges: [] }, null, 2));
    await writeFixture(vaultDir, 'Work/diagram.png', Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0x00, 0x00]));
    await writeFixture(vaultDir, 'Work/Sub/Target.md', '# Target\n\nReferenced cleanly from Alpha.\n');
    await writeFixture(vaultDir, 'Work/Sub/Plain.txt', 'Simple plain text note in subfolder.\n');

    // Daybook folder (filename date, front-matter date, and mtime fallback)
    await writeFixture(vaultDir, 'Journal/2026-03-01.md', '# March First\n\nCold rain over the harbor.\n');
    await writeFixture(
      vaultDir,
      'Journal/2026-03-02 Morning Walk.md',
      '---\ntitle: "Morning Walk"\n---\nWalked past the lighthouse at dawn.\n'
    );
    await writeFixture(
      vaultDir,
      'Journal/undated-entry.md',
      '---\ndate: 2026-03-05\ntitle: "Front Matter Dated"\n---\nBody written verbatim with exact spacing.\n'
    );
    const mtimeNotePath = await writeFixture(
      vaultDir,
      'Journal/mtime-only.md',
      '# Mtime Fallback\n\nDated from filesystem mtime.\n'
    );
    const fixedDate = new Date(2025, 10, 19, 12, 0, 0); // 2025-11-19 local
    await fsp.utimes(mtimeNotePath, fixedDate, fixedDate);

    // Manuscript folder (3+ numbered chapters out of alphabetical order by title)
    const ch1Text = '---\norder: 1\n---\n# The Arrival\r\n\r\nFog hung over the slipway.\r\n';
    const ch2Text = '# The Harbor\n\nBoats rocked in steady swells.\n';
    const ch3Text = '# The Storm\n\nBarometer fell before noon.\n';
    await writeFixture(vaultDir, 'Novel/02-harbor.md', ch2Text);
    await writeFixture(vaultDir, 'Novel/01-arrival.md', ch1Text);
    await writeFixture(vaultDir, 'Novel/03-storm.md', ch3Text);

    // Sources folder (EPUB, PDF, DOCX, HTML with script, Markdown)
    await writeFixture(vaultDir, 'Sources/almanac.epub', buildMinimalEpubBuffer('Harbor Almanac', 'Ada Mariner'));
    await writeFixture(vaultDir, 'Sources/chart.pdf', Buffer.from('%PDF-1.4\n%synthetic pdf bytes\n%%EOF\n', 'utf8'));
    await writeFixture(vaultDir, 'Sources/memo.docx', buildMinimalDocxBuffer(['Harbor Survey Memo', 'Second paragraph of survey findings.']));
    await writeFixture(
      vaultDir,
      'Sources/article.html',
      '<!doctype html><html><head><title>Tidal Notes</title><style>body{color:red}</style><script>alert("xss")</script></head><body><h1>Tidal Notes</h1><p>Safe historical paragraph.</p></body></html>'
    );
    await writeFixture(vaultDir, 'Sources/reading.md', '---\ntitle: "Coast Pilot"\nauthor: "J. Smith"\n---\n# Coast Pilot\n\nNavigation notes along the coast.\n');

    // Excluded folder with nested subfolder (tests inheritance)
    await writeFixture(vaultDir, 'DraftsScratch/temp.md', 'Should be excluded.\n');
    await writeFixture(vaultDir, 'DraftsScratch/Deep/also-excluded.md', 'Also excluded via inheritance.\n');

    // Default skipped entries: dot folders, dot files, executables, scripts, archives, lock/temp files, symlink/junction
    await writeFixture(vaultDir, '.obsidian/app.json', '{"vimMode":true}');
    await writeFixture(vaultDir, '.git/HEAD', 'ref: refs/heads/main\n');
    await writeFixture(vaultDir, '.trash/old.md', 'Trashed note\n');
    await writeFixture(vaultDir, '.stfolder/marker', '');
    await writeFixture(vaultDir, '.DS_Store', 'junk');
    await writeFixture(vaultDir, 'Work/program.exe', Buffer.from([0x4d, 0x5a, 0x90, 0x00]));
    await writeFixture(vaultDir, 'Work/build.ps1', 'Write-Host "skip"');
    await writeFixture(vaultDir, 'Work/helper.js', 'console.log("skip");');
    await writeFixture(vaultDir, 'Work/backup.zip', Buffer.from('PK\x03\x04'));
    await writeFixture(vaultDir, 'Work/~$Budget.docx', 'lock');
    await writeFixture(vaultDir, 'Work/scratch.tmp', 'tmp');
    await writeFixture(vaultDir, 'Work/Thumbs.db', 'thumbs');

    // Create a symlink/junction (junction works without elevated privileges on Windows)
    const symlinkPath = path.join(vaultDir, 'LinkedOutside');
    await fsp.symlink(outsideDir, symlinkPath, process.platform === 'win32' ? 'junction' : 'dir');

    // 1. Path validation errors
    await check('rejects missing, non-directory, or archive-overlapping vault paths with 400', async () => {
      const missingErr = await dryRunObsidianVault(archiveDir, { vaultPath: path.join(tmpRoot, 'does-not-exist') })
        .then(() => null, (e) => e);
      assert.equal(missingErr?.statusCode, 400);

      const fileErr = await dryRunObsidianVault(archiveDir, { vaultPath: path.join(vaultDir, 'Home.md') })
        .then(() => null, (e) => e);
      assert.equal(fileErr?.statusCode, 400);

      const sameErr = await dryRunObsidianVault(archiveDir, { vaultPath: archiveDir })
        .then(() => null, (e) => e);
      assert.equal(sameErr?.statusCode, 400);

      const insideArch = path.join(archiveDir, 'sub-vault');
      await fsp.mkdir(insideArch, { recursive: true });
      const insideErr = await dryRunObsidianVault(archiveDir, { vaultPath: insideArch })
        .then(() => null, (e) => e);
      assert.equal(insideErr?.statusCode, 400);

      const parentErr = await dryRunObsidianVault(archiveDir, { vaultPath: tmpRoot })
        .then(() => null, (e) => e);
      assert.equal(parentErr?.statusCode, 400);
    });

    // 2. Dry run + strictly read-only check with an open file descriptor
    const vaultSnapBefore = await snapshotTree(vaultDir);
    const openFd = await fsp.open(path.join(vaultDir, 'Work', 'Alpha.md'), 'r+');

    let dry1;
    await check('dryRunObsidianVault suggests notes/daybook/manuscript/sources, applies skip rules, and counts accurately', async () => {
      dry1 = await dryRunObsidianVault(archiveDir, { vaultPath: vaultDir });
      assert.equal(path.resolve(dry1.vaultPath), path.resolve(vaultDir));
      assert.ok(typeof dry1.ms === 'number' && dry1.ms >= 0);

      const byFolder = new Map(dry1.folders.map((f) => [f.path, f]));
      assert.equal(byFolder.get('')?.suggest, 'notes');
      assert.equal(byFolder.get('Work')?.suggest, 'notes');
      assert.equal(byFolder.get('Journal')?.suggest, 'daybook');
      assert.equal(byFolder.get('Novel')?.suggest, 'manuscript');
      assert.equal(byFolder.get('Sources')?.suggest, 'sources');

      // Manuscript chapters detected in numerical order
      const novel = byFolder.get('Novel');
      assert.equal(novel.chapters?.length, 3);
      assert.deepEqual(
        novel.chapters.map((c) => c.name),
        ['01-arrival.md', '02-harbor.md', '03-storm.md']
      );

      // Every folder defaults to allowAgents: false
      assert.ok(dry1.folders.every((f) => f.allowAgents === false));

      // Every skipped rule triggered
      const skippedPaths = new Set(dry1.skipped.map((s) => s.path));
      for (const mustSkip of [
        '.obsidian', '.git', '.trash', '.stfolder', '.DS_Store',
        'Work/program.exe', 'Work/build.ps1', 'Work/helper.js',
        'Work/backup.zip', 'Work/~$Budget.docx', 'Work/scratch.tmp',
        'Work/Thumbs.db', 'LinkedOutside',
      ]) {
        assert.ok(skippedPaths.has(mustSkip), `Expected "${mustSkip}" to be skipped`);
      }
      assert.ok(
        !dry1.folders.some((f) => f.path.includes('LinkedOutside')),
        'Symlink/junction must never be followed'
      );

      // Exact counts: 1 (Home) + 6 (Work+Sub) + 4 (Journal) + 3 (Novel) + 5 (Sources) + 2 (DraftsScratch) = 21 files
      assert.equal(dry1.totals.files, 21);
      assert.equal(dry1.totals.new, 21);
      assert.equal(dry1.totals.changed, 0);
      assert.equal(dry1.totals.same, 0);
      assert.equal(dry1.totals.conflict, 0);
      assert.equal(dry1.totals.skipped, 13);
      assert.equal(dry1.totals.totalDiscovered, 34);
    });

    // 3. Full import with all 5 actions + privacy defaults & opt-in + open fd on vault file
    let report1;
    await check('importObsidianVault handles all 5 actions, preserves bytes verbatim, enforces privacy, and leaves vault untouched', async () => {
      const progressEvents = [];
      report1 = await importObsidianVault(archiveDir, {
        vaultPath: vaultDir,
        folders: [
          { path: '', action: 'notes' }, // allowAgents defaults to false
          { path: 'Work', action: 'notes' }, // allowAgents defaults to false
          { path: 'Work/Sub', action: 'notes', allowAgents: true }, // explicit opt-in override
          { path: 'Journal', action: 'daybook' }, // default false
          { path: 'Novel', action: 'manuscript', title: 'Salt Line' }, // default false
          { path: 'Sources', action: 'sources' }, // default false
          { path: 'DraftsScratch', action: 'exclude' }, // excludes DraftsScratch + DraftsScratch/Deep
        ],
        onProgress: (p) => progressEvents.push(p),
      });

      assert.ok(progressEvents.length >= 2, 'Expected progress callbacks');
      assert.equal(progressEvents[progressEvents.length - 1].done, 21);
      assert.equal(progressEvents[progressEvents.length - 1].total, 21);

      // Strict accounting
      assertAccounting(report1, 'initial import');
      assert.equal(report1.totalDiscovered, 34);
      assert.equal(report1.copied, 19);
      assert.equal(report1.updated, 0);
      assert.equal(report1.unchanged, 0);
      assert.equal(report1.excluded, 2);
      assert.equal(report1.skipped.length, 13);
      assert.equal(report1.conflicts.length, 0);
      assert.equal(report1.errors.length, 0);
      assert.equal(report1.daybookEntries, 4);
      assert.equal(report1.manuscripts.length, 1);
      assert.equal(report1.sources.length, 5);
      assert.equal(report1.attachments, 2); // diagram.png + Board.canvas
      assert.equal(report1.notesImported, 5); // Home.md + Alpha.md + LegacyLatin1.md + Target.md + Plain.txt

      // Byte-for-byte verbatim checks (BOM + CRLF, Latin-1 non-UTF-8, binary PNG)
      const alphaDest = await fsp.readFile(path.join(archiveDir, 'memory', 'notes', 'Work', 'Alpha.md'));
      assert.deepEqual(alphaDest, bomCrlfBuf, 'BOM + CRLF note must be byte-for-byte verbatim');

      const latinDest = await fsp.readFile(path.join(archiveDir, 'memory', 'notes', 'Work', 'LegacyLatin1.md'));
      assert.deepEqual(latinDest, latin1Buf, 'Non-UTF-8 note must be byte-for-byte verbatim');

      const pngDest = await fsp.readFile(path.join(archiveDir, 'memory', 'notes', 'Work', 'diagram.png'));
      assert.deepEqual(pngDest, await fsp.readFile(path.join(vaultDir, 'Work', 'diagram.png')));

      // Excluded folder & nested subfolder not written
      await assert.rejects(() => fsp.stat(path.join(archiveDir, 'memory', 'notes', 'DraftsScratch')));

      // Daybook entries in memory/yours/
      const yoursFiles = (await fsp.readdir(path.join(archiveDir, 'memory', 'yours'))).sort();
      assert.equal(yoursFiles.length, 4);
      assert.ok(yoursFiles.some((f) => f.startsWith('2025-11-19-')));
      assert.ok(yoursFiles.some((f) => f.startsWith('2026-03-01-')));
      assert.ok(yoursFiles.some((f) => f.startsWith('2026-03-02-morning-walk')));
      assert.ok(yoursFiles.some((f) => f.startsWith('2026-03-05-')));
      const walkFile = yoursFiles.find((f) => f.startsWith('2026-03-02-'));
      const walkContent = await fsp.readFile(path.join(archiveDir, 'memory', 'yours', walkFile), 'utf8');
      assert.ok(walkContent.includes('Walked past the lighthouse at dawn.\n'), 'Daybook body preserved verbatim');

      // Manuscript created with ordered chapters & verbatim bytes
      const msId = report1.manuscripts[0].id;
      const msMeta = JSON.parse(await fsp.readFile(path.join(archiveDir, 'manuscripts', msId, 'manuscript.json'), 'utf8'));
      assert.equal(msMeta.title, 'Salt Line');
      assert.equal(msMeta.targetWords, null, 'nobody has said how long it is to be');
      assert.equal(msMeta.chapters.length, 3);
      assert.deepEqual(
        msMeta.chapters.map((c) => c.n),
        [1, 2, 3]
      );
      const ch1Dest = await fsp.readFile(path.join(archiveDir, 'manuscripts', msId, msMeta.chapters[0].file), 'utf8');
      assert.equal(ch1Dest, ch1Text, 'Manuscript chapter bytes preserved verbatim (CRLF + front matter)');

      // Sources imported into books/<work-id>/
      assert.ok(report1.sources.some((s) => s.format === 'epub' && s.title === 'Harbor Almanac'));
      const htmlSrc = report1.sources.find((s) => s.format === 'html');
      assert.ok(htmlSrc);
      const htmlTextJson = JSON.parse(
        await fsp.readFile(path.join(archiveDir, 'books', htmlSrc.id, 'text', '001.json'), 'utf8')
      );
      const joinedHtmlBlocks = htmlTextJson.blocks.map((b) => b.text).join(' ');
      assert.ok(joinedHtmlBlocks.includes('Safe historical paragraph.'));
      assert.ok(!joinedHtmlBlocks.includes('alert('), 'HTML scripts must never enter text blocks');

      const docxSrc = report1.sources.find((s) => s.format === 'docx');
      assert.ok(docxSrc);
      const docxTextJson = JSON.parse(
        await fsp.readFile(path.join(archiveDir, 'books', docxSrc.id, 'text', '001.json'), 'utf8')
      );
      assert.ok(docxTextJson.blocks.some((b) => b.text.includes('Harbor Survey Memo')));

      const pdfSrc = report1.sources.find((s) => s.format === 'pdf');
      assert.ok(pdfSrc);
      const pdfCopy = await fsp.readFile(path.join(archiveDir, 'books', pdfSrc.id, 'source.pdf'));
      assert.deepEqual(pdfCopy, await fsp.readFile(path.join(vaultDir, 'Sources', 'chart.pdf')));

      // Links & notUnderstood reporting
      assert.equal(report1.linksKept, 1);
      assert.ok(
        report1.unresolved.some((u) => u.path === 'Work/Alpha.md' && u.link.includes('Missing Ghost Note') && u.reason === 'unresolved'),
        'Expected unresolved link reported'
      );
      assert.ok(report1.notUnderstood.some((n) => n.path === 'Work/Alpha.md' && n.kind === 'dataview'));
      assert.ok(report1.notUnderstood.some((n) => n.path === 'Work/Board.canvas' && n.kind === 'canvas'));
      assert.ok(report1.notUnderstood.some((n) => n.path === 'Work/LegacyLatin1.md' && n.kind === 'non-utf8'));

      // Agent privacy: default false in privacy/exclusions.json, explicit allowAgents: true opts in
      const privDoc = await readPrivacyDoc(archiveDir);
      assert.equal(evaluateAgentAccess(privDoc, 'Home.md').allowed, false, 'Root imported note defaults to allowAgents: false');
      assert.equal(evaluateAgentAccess(privDoc, 'Work/Alpha.md').allowed, false, 'Work defaults to allowAgents: false');
      assert.equal(evaluateAgentAccess(privDoc, 'Work/Sub/Target.md').allowed, true, 'Work/Sub explicitly opted in');

      const excludedRefs = new Set(privDoc.items.map((x) => x.ref));
      assert.ok(excludedRefs.has(msId), 'Manuscript defaults to excluded in privacy/exclusions.json');
      for (const src of report1.sources) {
        assert.ok(excludedRefs.has(src.id), `Source ${src.id} defaults to excluded`);
      }
      assert.ok(
        privDoc.items.some((x) => x.ref.startsWith('h-2026-03-01')),
        'Daybook entries default to excluded in privacy/exclusions.json'
      );

      // Saved report persisted & readable newest-first
      const reports = await listObsidianReports(archiveDir);
      assert.equal(reports.length, 1);
      assert.equal(reports[0].id, report1.id);
    });

    // Close open fd and prove vault was 100% read-only!
    await openFd.close();
    await check('vault directory and every file are 100% untouched (identical mtimes, sizes, and SHA-256)', async () => {
      const vaultSnapAfter = await snapshotTree(vaultDir);
      assert.deepEqual(vaultSnapAfter, vaultSnapBefore);
    });

    // 4. Incremental re-run: zero changes -> zero copied/updated/duplicates
    const folderChoices = [
      { path: '', action: 'notes' },
      { path: 'Work', action: 'notes' },
      { path: 'Work/Sub', action: 'notes', allowAgents: true },
      { path: 'Journal', action: 'daybook' },
      { path: 'Novel', action: 'manuscript', title: 'Salt Line' },
      { path: 'Sources', action: 'sources' },
      { path: 'DraftsScratch', action: 'exclude' },
    ];

    await check('incremental re-run with no changes produces 0 copied, 0 updated, 0 duplicates', async () => {
      const drySame = await dryRunObsidianVault(archiveDir, { vaultPath: vaultDir });
      assert.equal(drySame.totals.same, 19);
      assert.equal(drySame.totals.new, 2); // the 2 excluded files were never imported
      assert.equal(drySame.totals.changed, 0);
      assert.equal(drySame.totals.conflict, 0);

      const report2 = await importObsidianVault(archiveDir, {
        vaultPath: vaultDir,
        folders: folderChoices,
      });
      assertAccounting(report2, 'unchanged re-run');
      assert.equal(report2.copied, 0);
      assert.equal(report2.updated, 0);
      assert.equal(report2.unchanged, 19);
      assert.equal(report2.excluded, 2);
      assert.equal(report2.conflicts.length, 0);
      assert.equal((await fsp.readdir(path.join(archiveDir, 'memory', 'yours'))).length, 4);
    });

    // 5. Vault-only edits -> clean incremental update
    await check('editing vault files updates Alexandria copies cleanly on re-run', async () => {
      await writeFixture(vaultDir, 'Work/Sub/Target.md', '# Target\n\nUpdated once from Obsidian.\n');
      await writeFixture(vaultDir, 'Journal/2026-03-01.md', '# March First\n\nRain cleared in the afternoon.\n');

      const dryChanged = await dryRunObsidianVault(archiveDir, { vaultPath: vaultDir });
      assert.equal(dryChanged.totals.changed, 2);
      assert.equal(dryChanged.totals.conflict, 0);

      const report3 = await importObsidianVault(archiveDir, {
        vaultPath: vaultDir,
        folders: folderChoices,
      });
      assertAccounting(report3, 'clean update re-run');
      assert.equal(report3.copied, 0);
      assert.equal(report3.updated, 2);
      assert.equal(report3.unchanged, 17);
      assert.equal(report3.conflicts.length, 0);

      const updatedTarget = await fsp.readFile(path.join(archiveDir, 'memory', 'notes', 'Work', 'Sub', 'Target.md'), 'utf8');
      assert.ok(updatedTarget.includes('Updated once from Obsidian.'));
      assert.equal((await fsp.readdir(path.join(archiveDir, 'memory', 'yours'))).length, 4, 'No duplicate daybook files');
    });

    // 6. Both-edited conflict safety -> keep both copies, never overwrite Alexandria edits
    await check('editing BOTH vault and Alexandria files keeps both copies without overwriting Alexandria', async () => {
      const alexNotePath = path.join(archiveDir, 'memory', 'notes', 'Work', 'Sub', 'Target.md');
      await fsp.writeFile(alexNotePath, '# Target\n\nEdited carefully in Alexandria.\n', 'utf8');
      await writeFixture(vaultDir, 'Work/Sub/Target.md', '# Target\n\nDifferent edit made in Obsidian.\n');

      const msId = report1.manuscripts[0].id;
      const msMeta = JSON.parse(await fsp.readFile(path.join(archiveDir, 'manuscripts', msId, 'manuscript.json'), 'utf8'));
      const alexCh2Path = path.join(archiveDir, 'manuscripts', msId, msMeta.chapters[1].file);
      await fsp.writeFile(alexCh2Path, '# The Harbor\n\nAlexandria revision of chapter 2.\n', 'utf8');
      await writeFixture(vaultDir, 'Novel/02-harbor.md', '# The Harbor\n\nObsidian revision of chapter 2.\n');

      const dryConflict = await dryRunObsidianVault(archiveDir, { vaultPath: vaultDir });
      assert.equal(dryConflict.totals.conflict, 2);

      const report4 = await importObsidianVault(archiveDir, {
        vaultPath: vaultDir,
        folders: folderChoices,
      });
      assertAccounting(report4, 'conflict re-run');
      assert.equal(report4.conflicts.length, 2);
      assert.equal(report4.updated, 0);

      // Alexandria's files are 100% intact
      assert.equal(await fsp.readFile(alexNotePath, 'utf8'), '# Target\n\nEdited carefully in Alexandria.\n');
      assert.equal(await fsp.readFile(alexCh2Path, 'utf8'), '# The Harbor\n\nAlexandria revision of chapter 2.\n');

      // Conflict sibling copies exist beside them with Obsidian's incoming content
      const noteConflict = report4.conflicts.find((c) => c.path === 'Work/Sub/Target.md');
      assert.ok(noteConflict && noteConflict.kept.includes('(from Obsidian '));
      const keptNoteContent = await fsp.readFile(path.join(archiveDir, ...noteConflict.kept.split('/')), 'utf8');
      assert.equal(keptNoteContent, '# Target\n\nDifferent edit made in Obsidian.\n');

      const chConflict = report4.conflicts.find((c) => c.path === 'Novel/02-harbor.md');
      assert.ok(chConflict && chConflict.kept.includes('(from Obsidian '));
      const keptChContent = await fsp.readFile(path.join(archiveDir, ...chConflict.kept.split('/')), 'utf8');
      assert.equal(keptChContent, '# The Harbor\n\nObsidian revision of chapter 2.\n');

      // Re-running again with no further vault changes produces zero duplicate conflicts
      const report5 = await importObsidianVault(archiveDir, {
        vaultPath: vaultDir,
        folders: folderChoices,
      });
      assertAccounting(report5, 'post-conflict unchanged re-run');
      assert.equal(report5.conflicts.length, 0);
      assert.equal(report5.copied, 0);
      assert.equal(report5.updated, 0);

      // A second vault edit while Alexandria still differs creates a numbered conflict sibling (`, 2)`)
      await writeFixture(vaultDir, 'Work/Sub/Target.md', '# Target\n\nThird edit made in Obsidian.\n');
      const report6 = await importObsidianVault(archiveDir, {
        vaultPath: vaultDir,
        folders: folderChoices,
      });
      assertAccounting(report6, 'second conflict numbered sibling');
      assert.equal(report6.conflicts.length, 1);
      assert.ok(report6.conflicts[0].kept.includes(', 2).md'), `Expected numbered sibling, got ${report6.conflicts[0].kept}`);
      assert.equal(await fsp.readFile(alexNotePath, 'utf8'), '# Target\n\nEdited carefully in Alexandria.\n');
    });

    // 7. Pre-existing unrelated file conflict & explicit chapterOrder
    await check('pre-existing unrelated file conflict keeps both, and explicit chapterOrder reorders manuscript chapters', async () => {
      const preArchive = path.join(tmpRoot, 'pre-archive');
      await fsp.mkdir(preArchive, { recursive: true });
      await writeFixture(preArchive, 'memory/notes/Home.md', '# Existing Alexandria Home\n');

      const dryPre = await dryRunObsidianVault(preArchive, { vaultPath: vaultDir });
      assert.equal(dryPre.totals.conflict, 1);

      const repPre = await importObsidianVault(preArchive, {
        vaultPath: vaultDir,
        folders: [
          { path: '', action: 'notes' },
          { path: 'Novel', action: 'manuscript', title: 'Custom Order', chapterOrder: ['Novel/03-storm.md', 'Novel/01-arrival.md', 'Novel/02-harbor.md'] },
          { path: 'Work', action: 'exclude' },
          { path: 'Journal', action: 'exclude' },
          { path: 'Sources', action: 'exclude' },
          { path: 'DraftsScratch', action: 'exclude' },
        ],
      });
      assertAccounting(repPre, 'pre-existing conflict + chapterOrder');
      assert.equal(repPre.conflicts.length, 1);
      assert.equal(repPre.conflicts[0].path, 'Home.md');
      assert.equal(repPre.conflicts[0].reason, 'existing-file-differs');
      assert.equal(await fsp.readFile(path.join(preArchive, 'memory', 'notes', 'Home.md'), 'utf8'), '# Existing Alexandria Home\n');

      const msId = repPre.manuscripts[0].id;
      const msMeta = JSON.parse(await fsp.readFile(path.join(preArchive, 'manuscripts', msId, 'manuscript.json'), 'utf8'));
      assert.deepEqual(
        msMeta.chapters.map((c) => c.title),
        ['The Storm', 'The Arrival', 'The Harbor']
      );

      closeNoteIndex(preArchive);
      closeArchiveIndex(preArchive);
    });

    // 8. HTTP routes: dry-run, JSON run, SSE stream run, reports listing, and archive health integration
    await check('HTTP routes work end-to-end including SSE streaming progress, reports list, and archive health', async () => {
      srv = await startServer({ archiveDir: httpArchiveDir, port: 0, host: '127.0.0.1' });
      activeServerToken = srv.token || '';
      const base = `http://127.0.0.1:${srv.port}`;

      // 400 on missing vaultPath (both JSON and SSE Accept header)
      const badDry = await apiJson(base, 'POST', '/api/notes/import/obsidian/dry-run', {});
      assert.equal(badDry.status, 400);
      const badSse = await apiJson(
        base,
        'POST',
        '/api/notes/import/obsidian/run?stream=1',
        { vaultPath: path.join(tmpRoot, 'missing-dir') },
        { Accept: 'text/event-stream' }
      );
      assert.equal(badSse.status, 400);

      // Dry-run endpoint
      const dryRes = await apiJson(base, 'POST', '/api/notes/import/obsidian/dry-run', { vaultPath: vaultDir });
      assert.equal(dryRes.status, 200);
      assert.equal(dryRes.json.totals.files, 21);

      // SSE run endpoint (`Accept: text/event-stream`)
      const sseRes = await fetch(`${base}/api/notes/import/obsidian/run`, {
        method: 'POST',
        headers: {
          'X-Alexandria-Token': activeServerToken,
          'Content-Type': 'application/json',
          Accept: 'text/event-stream',
        },
        body: JSON.stringify({
          vaultPath: vaultDir,
          folders: folderChoices,
        }),
      });
      assert.equal(sseRes.status, 200);
      assert.match(sseRes.headers.get('content-type') || '', /text\/event-stream/i);
      const sseText = await sseRes.text();
      const events = parseSseEvents(sseText);

      const progressEvts = events.filter((e) => e.event === 'progress');
      const doneEvt = events.find((e) => e.event === 'done');
      assert.ok(progressEvts.length >= 2, 'Expected SSE progress events');
      assert.ok(doneEvt && doneEvt.data?.report, 'Expected final SSE done event with report');
      assertAccounting(doneEvt.data.report, 'SSE import');
      assert.equal(doneEvt.data.report.copied, 19);

      // JSON run endpoint (re-run -> all unchanged)
      const jsonRun = await apiJson(base, 'POST', '/api/notes/import/obsidian/run', {
        vaultPath: vaultDir,
        folders: folderChoices,
      });
      assert.equal(jsonRun.status, 200);
      assert.equal(jsonRun.json.report.unchanged, 19);
      assert.equal(jsonRun.json.report.copied, 0);

      // Reports endpoint returns newest first
      const reportsRes = await apiJson(base, 'GET', '/api/notes/import/obsidian/reports');
      assert.equal(reportsRes.status, 200);
      assert.equal(reportsRes.json.reports.length, 2);
      assert.equal(reportsRes.json.reports[0].id, jsonRun.json.report.id);
      assert.equal(reportsRes.json.reports[1].id, doneEvt.data.report.id);

      // Notes API immediately reflects imported notes and privacy
      const alphaRes = await apiJson(base, 'GET', '/api/notes/file?path=' + encodeURIComponent('Work/Alpha.md'));
      assert.equal(alphaRes.status, 200);
      assert.equal(alphaRes.json.note.allowAgents, false);
      const targetRes = await apiJson(base, 'GET', '/api/notes/file?path=' + encodeURIComponent('Work/Sub/Target.md'));
      assert.equal(targetRes.status, 200);
      assert.equal(targetRes.json.note.allowAgents, true);

      // Archive health cleanly indexes imported books, manuscripts, and human memories
      const healthRes = await apiJson(base, 'GET', '/api/health');
      assert.equal(healthRes.status, 200);
      assert.equal(healthRes.json.counts.works, 5);
      assert.equal(healthRes.json.counts.manuscripts, 1);
      assert.equal(healthRes.json.counts.memory, 4);
    });

    await check('notes and manuscript chapters with created: front matter are not misclassified as daybook', async () => {
      const fmVault = path.join(tmpRoot, 'created-fm-vault');
      const fmArchive = path.join(tmpRoot, 'created-fm-archive');
      await fsp.mkdir(fmArchive, { recursive: true });

      await writeFixture(fmVault, 'Research/Optics.md', '---\ncreated: 2025-03-14\n---\n# Optics\n\nPrism notes.\n');
      await writeFixture(fmVault, 'Research/Tides.md', '---\ncreated: 2025-03-15\n---\n# Tides\n\nHarmonic analysis.\n');
      await writeFixture(fmVault, 'Manuscript/Salt/01-First.md', '---\ncreated: 2025-04-01\n---\n# First\n\nChapter one.\n');
      await writeFixture(fmVault, 'Manuscript/Salt/02-Second.md', '---\ncreated: 2025-04-02\n---\n# Second\n\nChapter two.\n');
      await writeFixture(fmVault, 'Manuscript/Salt/03-Third.md', '---\ncreated: 2025-04-03\n---\n# Third\n\nChapter three.\n');

      const dry = await dryRunObsidianVault(fmArchive, { vaultPath: fmVault });
      const byPath = new Map(dry.folders.map((f) => [f.path, f]));
      assert.equal(byPath.get('Research')?.suggest, 'notes', 'Research folder with created: front matter must suggest notes');
      assert.equal(byPath.get('Manuscript/Salt')?.suggest, 'manuscript', 'Numbered chapters with created: front matter must suggest manuscript');
      assert.equal(byPath.get('Manuscript/Salt')?.chapters?.length, 3);
    });

    await check('hardening: ..x inside archive refused, EISDIR destination handled as conflict, damaged manifest gives 400, non-UTF-8 reported in dry run', async () => {
      const hArchive = path.join(tmpRoot, 'hardening-archive');
      const hVault = path.join(tmpRoot, 'hardening-vault');
      await fsp.mkdir(hArchive, { recursive: true });
      await fsp.mkdir(hVault, { recursive: true });

      // 1. `<archive>/..x` must be rejected with 400
      const dotDotChild = path.join(hArchive, '..x');
      await fsp.mkdir(dotDotChild, { recursive: true });
      const dotErr = await dryRunObsidianVault(hArchive, { vaultPath: dotDotChild }).then(() => null, (e) => e);
      assert.equal(dotErr?.statusCode, 400);

      // 2. Destination directory collision at memory/notes/Home.md/ -> conflict, not EISDIR
      await writeFixture(hVault, 'Home.md', '# Home\n\nContent.\n');
      await writeFixture(hVault, 'BadUtf8.md', Buffer.from([0xff, 0xfe, 0x00, 0x01]));
      await fsp.mkdir(path.join(hArchive, 'memory', 'notes', 'Home.md'), { recursive: true });

      const dry = await dryRunObsidianVault(hArchive, { vaultPath: hVault });
      const rootFolder = dry.folders.find((f) => f.path === '');
      assert.equal(rootFolder?.conflict, 1, 'Directory at destination path must classify as conflict');
      assert.ok(
        dry.notUnderstood?.some((x) => x.path === 'BadUtf8.md' && x.kind === 'non-utf8'),
        'Non-UTF-8 markdown file reported in dry run notUnderstood'
      );

      const rep = await importObsidianVault(hArchive, {
        vaultPath: hVault,
        folders: [{ path: '', action: 'notes', allowAgents: false }],
      });
      assertAccounting(rep, 'hardening import');
      assert.equal(rep.conflicts.length, 1);
      assert.equal(rep.conflicts[0].reason, 'destination-is-directory');
      assert.ok(rep.conflicts[0].kept.startsWith('memory/notes/Home (from Obsidian '));
      assert.equal(rep.errors.length, 0);

      // 3. Damaged imports/obsidian.json gives clean 400 plain sentence
      await writeFixture(hArchive, 'imports/obsidian.json', '{bad json');
      const dmgErr = await dryRunObsidianVault(hArchive, { vaultPath: hVault }).then(() => null, (e) => e);
      assert.equal(dmgErr?.statusCode, 400);
      assert.match(dmgErr?.message || '', /damaged/i);

      closeNoteIndex(hArchive);
      closeArchiveIndex(hArchive);
    });

    await check('regression B1-B4: manuscript chapter creation/retitle/collision safety and source metadata preservation', async () => {
      const mArchive = path.join(tmpRoot, 'b1-b4-archive');
      const mVault = path.join(tmpRoot, 'b1-b4-vault');
      await fsp.mkdir(mArchive, { recursive: true });
      await fsp.mkdir(mVault, { recursive: true });

      // B1 + B2: Novel with 2 chapters
      await writeFixture(mVault, 'Novel/01 Door.md', '# Door\n\nOriginal door text.\n');
      await writeFixture(mVault, 'Novel/02 Hall.md', '# Hall\n\nOriginal hall text.\n');
      await writeFixture(mVault, 'Sources/paper.md', '# Field Paper\n\nInitial source paragraph.\n');

      const choices = [
        { path: 'Novel', action: 'manuscript' },
        { path: 'Sources', action: 'sources' },
      ];
      const r1 = await importObsidianVault(mArchive, { vaultPath: mVault, folders: choices });
      const msId = r1.manuscripts[0].id;
      const srcId = r1.sources[0].id;

      // B1: write chapter 3 in Alexandria
      await saveManuscriptChapter(mArchive, msId, 3, { title: 'Attic', text: 'Written inside Alexandria Studio.\n' });
      // B2: retitle and revise chapter 1 in Alexandria Studio
      await saveManuscriptChapter(mArchive, msId, 1, { title: 'The Red Door', text: 'Revised door prose in Studio.\n' });
      await patchManuscript(mArchive, msId, { targetWords: 90000 });

      // Re-import with vault unchanged (also tests Later #3: omitting folders reuses saved folderConfigs!)
      const r2 = await importObsidianVault(mArchive, { vaultPath: mVault });
      assert.equal(r2.conflicts.length, 0);
      const msMeta2 = JSON.parse(await fsp.readFile(path.join(mArchive, 'manuscripts', msId, 'manuscript.json'), 'utf8'));
      assert.equal(msMeta2.targetWords, 90000, 'the length you set stays');
      assert.equal(msMeta2.chapters.length, 3, 'B1: Alexandria-written chapter 3 must be preserved');
      assert.ok(msMeta2.chapters.some((c) => c.title === 'Attic'), 'B1: Attic chapter kept in manuscript.json');
      const ch1Meta2 = msMeta2.chapters.find((c) => c.id === `${msId}/01`);
      assert.equal(ch1Meta2?.title, 'The Red Door', 'B2: Studio retitle must not revert');
      assert.equal(ch1Meta2?.file, '01-the-red-door.md', 'B2: Studio renamed file must stay linked');
      assert.equal(
        await fsp.readFile(path.join(mArchive, 'manuscripts', msId, '01-the-red-door.md'), 'utf8'),
        'Revised door prose in Studio.\n'
      );

      // B2 step 3: now edit 01 Door.md in the vault too -> MUST detect conflict and keep Studio version!
      await writeFixture(mVault, 'Novel/01 Door.md', '# Door\n\nChanged in Obsidian too.\n');
      const r3 = await importObsidianVault(mArchive, { vaultPath: mVault, folders: choices });
      assert.equal(r3.conflicts.length, 1, 'B2: editing vault after Studio retitle must report a conflict');
      assert.equal(r3.conflicts[0].path, 'Novel/01 Door.md');
      assert.equal(
        await fsp.readFile(path.join(mArchive, 'manuscripts', msId, '01-the-red-door.md'), 'utf8'),
        'Revised door prose in Studio.\n',
        'B2: Studio version must remain untouched'
      );
      const msMeta3 = JSON.parse(await fsp.readFile(path.join(mArchive, 'manuscripts', msId, 'manuscript.json'), 'utf8'));
      assert.equal(msMeta3.chapters.find((c) => c.id === `${msId}/01`)?.title, 'The Red Door');

      // B3: colliding chapter filename must never overwrite an edited chapter
      const b3Archive = path.join(tmpRoot, 'b3-archive');
      const b3Vault = path.join(tmpRoot, 'b3-vault');
      await fsp.mkdir(b3Archive, { recursive: true });
      await fsp.mkdir(b3Vault, { recursive: true });
      await writeFixture(b3Vault, 'Novel/a.md', '---\norder: 1\ntitle: Door\n---\nDoor body.\n');
      await writeFixture(b3Vault, 'Novel/b.md', '---\norder: 3\ntitle: Interlude\n---\nOld interlude.\n');
      const b3r1 = await importObsidianVault(b3Archive, { vaultPath: b3Vault, folders: [{ path: 'Novel', action: 'manuscript' }] });
      const b3MsId = b3r1.manuscripts[0].id;
      const editedPath = path.join(b3Archive, 'manuscripts', b3MsId, '02-interlude.md');
      await fsp.writeFile(editedPath, 'Carefully edited Interlude in Alexandria.\n', 'utf8');
      // Add new chapter ordered at position 2 with same title "Interlude"
      await writeFixture(b3Vault, 'Novel/c.md', '---\norder: 2\ntitle: Interlude\n---\nBrand new middle interlude.\n');
      await importObsidianVault(b3Archive, { vaultPath: b3Vault, folders: [{ path: 'Novel', action: 'manuscript' }] });
      const b3Meta = JSON.parse(await fsp.readFile(path.join(b3Archive, 'manuscripts', b3MsId, 'manuscript.json'), 'utf8'));
      const b3Files = new Set(b3Meta.chapters.map((c) => c.file));
      assert.equal(b3Files.size, 3, 'B3: all 3 chapters must point to distinct files');
      assert.equal(
        await fsp.readFile(path.join(b3Archive, 'manuscripts', b3MsId, b3Meta.chapters[2].file), 'utf8'),
        'Carefully edited Interlude in Alexandria.\n',
        'B3: edited Interlude text must NEVER be overwritten by new chapter'
      );
      // Saving chapter 2 in Studio must NOT overwrite chapter 3 even though both share the title "Interlude"!
      await saveManuscriptChapter(b3Archive, b3MsId, 2, { title: 'Interlude', text: 'Edited new chapter 2.\n' });
      const b3MetaAfterSave = JSON.parse(await fsp.readFile(path.join(b3Archive, 'manuscripts', b3MsId, 'manuscript.json'), 'utf8'));
      assert.equal(new Set(b3MetaAfterSave.chapters.map((c) => c.file)).size, 3, 'B3/N1: distinct files after Studio save');
      assert.equal(
        await fsp.readFile(path.join(b3Archive, 'manuscripts', b3MsId, b3MetaAfterSave.chapters[2].file), 'utf8'),
        'Carefully edited Interlude in Alexandria.\n',
        'B3/N1: chapter 3 text stays intact after saving chapter 2 with same title'
      );

      // B4: editing source file preserves user-edited book metadata in meta.json
      const metaFile = path.join(mArchive, 'books', srcId, 'meta.json');
      const metaBefore = JSON.parse(await fsp.readFile(metaFile, 'utf8'));
      metaBefore.note = 'Key archival source';
      metaBefore.status = 'reading';
      metaBefore.progress = 0.6;
      metaBefore.author = 'Dr. Linnea Holm';
      metaBefore.motifs = ['tide', 'glass'];
      await fsp.writeFile(metaFile, JSON.stringify(metaBefore, null, 2), 'utf8');

      await writeFixture(mVault, 'Sources/paper.md', '# Field Paper\n\nInitial source paragraph.\n\nAppended second paragraph.\n');
      const r4 = await importObsidianVault(mArchive, { vaultPath: mVault, folders: choices });
      assert.equal(r4.updated, 1);
      const metaAfter = JSON.parse(await fsp.readFile(metaFile, 'utf8'));
      assert.equal(metaAfter.note, 'Key archival source');
      assert.equal(metaAfter.status, 'reading');
      assert.equal(metaAfter.progress, 0.6);
      assert.equal(metaAfter.author, 'Dr. Linnea Holm');
      assert.deepEqual(metaAfter.motifs, ['tide', 'glass']);

      closeNoteIndex(mArchive);
      closeArchiveIndex(mArchive);
      closeNoteIndex(b3Archive);
      closeArchiveIndex(b3Archive);
    });

    await check('a text file brought in as a book has the moment it came, and one from before that has only its day', async () => {
      const dir = path.join(tmpRoot, 'moment-archive'), from = path.join(tmpRoot, 'moment-vault'), folders = [{ path: 'Sources', action: 'sources' }];
      await fsp.mkdir(dir, { recursive: true });
      await writeFixture(from, 'Sources/paper.md', '# Field Paper\n\nFirst words.\n');
      const bring = () => importObsidianVault(dir, { vaultPath: from, folders });
      const file = path.join(dir, 'books', (await bring()).sources[0].id, 'meta.json'), read = async () => JSON.parse(await fsp.readFile(file, 'utf8'));
      const first = (await read()).addedAt;
      assert.ok(Math.abs(Date.now() - Date.parse(first)) < 60000, `The moment it came is not kept: ${first}`);
      await writeFixture(from, 'Sources/paper.md', '# Field Paper\n\nOther words.\n');
      assert.equal((await bring()).updated, 1);
      assert.equal((await read()).addedAt, first, 'a file that changed has a new place in the order they came');
      const { addedAt, ...older } = await read();
      await fsp.writeFile(file, JSON.stringify(older), 'utf8');
      await writeFixture(from, 'Sources/paper.md', '# Field Paper\n\nWords once more.\n');
      assert.equal((await bring()).updated, 1);
      assert.equal((await read()).addedAt, undefined, 'a book from before is given a moment that nobody knows');
    });

    await check('regression B5-B6 + Later #2: crash mid-import stays private & avoids duplicates, manual subfolder exclusion survives re-import, root notes keep pre-existing privacy', async () => {
      // B6 + Later #2: manual subfolder exclusion preserved, pre-existing root note unaffected
      const pArchive = path.join(tmpRoot, 'b6-archive');
      const pVault = path.join(tmpRoot, 'b6-vault');
      await fsp.mkdir(pArchive, { recursive: true });
      await fsp.mkdir(pVault, { recursive: true });
      await writeFixture(pArchive, 'memory/notes/ExistingAlexNote.md', '# Already Here\n');
      await writeFixture(pVault, 'ImportedRoot.md', '# Imported Root\n');
      await writeFixture(pVault, 'Work/a.md', '# A\n');
      await writeFixture(pVault, 'Work/Secret/diary.md', '# Secret Diary\n');

      await importObsidianVault(pArchive, {
        vaultPath: pVault,
        folders: [{ path: 'Work', action: 'notes', allowAgents: true }],
      });
      const priv1 = await readPrivacyDoc(pArchive);
      assert.equal(evaluateAgentAccess(priv1, 'ImportedRoot.md').allowed, false, 'Imported root note excluded');
      assert.equal(evaluateAgentAccess(priv1, 'ExistingAlexNote.md').allowed, true, 'Later #2: pre-existing Alexandria root note stays allowed');
      assert.equal(evaluateAgentAccess(priv1, 'Work/Secret/diary.md').allowed, true);

      // User manually marks Work/Secret as never send
      await setFolderAgentAccess(pArchive, 'Work/Secret', false);
      assert.equal(evaluateAgentAccess(await readPrivacyDoc(pArchive), 'Work/Secret/diary.md').allowed, false);

      // Re-run the exact same import -> Work/Secret MUST STAY excluded!
      await importObsidianVault(pArchive, {
        vaultPath: pVault,
        folders: [{ path: 'Work', action: 'notes', allowAgents: true }],
      });
      assert.equal(
        evaluateAgentAccess(await readPrivacyDoc(pArchive), 'Work/Secret/diary.md').allowed,
        false,
        'B6: re-import must never remove a manual never-send mark on a subfolder'
      );

      // B5: simulate killing process mid-import (around 75% of 40 daybook files + 10 notes)
      const kArchive = path.join(tmpRoot, 'b5-archive');
      const kVault = path.join(tmpRoot, 'b5-vault');
      await fsp.mkdir(kArchive, { recursive: true });
      await fsp.mkdir(kVault, { recursive: true });
      for (let i = 1; i <= 40; i++) {
        const dd = String(((i - 1) % 28) + 1).padStart(2, '0');
        const mm = i <= 28 ? '01' : '02';
        await writeFixture(kVault, `Daily/2026-${mm}-${dd}-${i}.md`, `# Day ${i}\n\nPrivate daybook entry ${i}.\n`);
      }
      for (let i = 1; i <= 10; i++) {
        await writeFixture(kVault, `Diary/n${i}.md`, `# Diary ${i}\n\nPrivate diary note ${i}.\n`);
      }

      const workerScript = `
        import { importObsidianVault } from ${JSON.stringify(new URL('../server/notes/obsidian.mjs', import.meta.url).href)};
        await importObsidianVault(${JSON.stringify(kArchive)}, {
          vaultPath: ${JSON.stringify(kVault)},
          folders: [
            { path: 'Daily', action: 'daybook', allowAgents: false },
            { path: 'Diary', action: 'notes', allowAgents: false },
          ],
          onProgress: (p) => {
            if (p.done >= 35) process.exit(137);
          },
        });
      `;
      await new Promise((resolve) => {
        const child = spawn(process.execPath, ['--input-type=module', '-e', workerScript], { stdio: 'ignore' });
        child.on('close', () => resolve());
      });

      // Immediately after crash: EVERY imported note & daybook entry on disk MUST ALREADY be excluded!
      const privAfterCrash = await readPrivacyDoc(kArchive);
      assert.equal(
        evaluateAgentAccess(privAfterCrash, 'Diary/n1.md').allowed,
        false,
        'B5: notes written before crash must already be excluded from agents'
      );
      const yoursAfterCrash = await fsp.readdir(path.join(kArchive, 'memory', 'yours'));
      assert.ok(yoursAfterCrash.length > 0 && yoursAfterCrash.length < 40, `Expected partial daybook write, got ${yoursAfterCrash.length}`);
      const excludedSetAfterCrash = new Set(privAfterCrash.items.map((x) => x.ref));
      for (const f of yoursAfterCrash) {
        const raw = await fsp.readFile(path.join(kArchive, 'memory', 'yours', f), 'utf8');
        const idMatch = /^id:\s*(.+)$/m.exec(raw);
        assert.ok(idMatch && excludedSetAfterCrash.has(idMatch[1].trim()), `B5: partial daybook ${f} must already be excluded`);
      }

      // Now run the import again -> MUST finish cleanly with EXACTLY 40 daybook entries (ZERO duplicates!)
      const resumeRep = await importObsidianVault(kArchive, {
        vaultPath: kVault,
        folders: [
          { path: 'Daily', action: 'daybook', allowAgents: false },
          { path: 'Diary', action: 'notes', allowAgents: false },
        ],
      });
      assertAccounting(resumeRep, 'B5 resumed import');
      const yoursAfterResume = await fsp.readdir(path.join(kArchive, 'memory', 'yours'));
      assert.equal(yoursAfterResume.length, 40, `B5: expected exactly 40 daybook entries after resume, got ${yoursAfterResume.length}`);

      closeNoteIndex(pArchive);
      closeArchiveIndex(pArchive);
      closeNoteIndex(kArchive);
      closeArchiveIndex(kArchive);
    });

    await check('regression r2 (N1, B2 title, B5 EPUB privacy-before-disk, B6 folder itself)', async () => {
      // N1: inserting a new vault chapter keeps n and id aligned so Studio PUT saves the right chapter
      const n1Archive = path.join(tmpRoot, 'n1-archive');
      const n1Vault = path.join(tmpRoot, 'n1-vault');
      await fsp.mkdir(n1Archive, { recursive: true });
      await fsp.mkdir(n1Vault, { recursive: true });
      await writeFixture(n1Vault, 'Novel/01 Door.md', '# Door\n\nDoor text.\n');
      await writeFixture(n1Vault, 'Novel/03 Hall.md', '# Hall\n\nHall text.\n');

      const n1r1 = await importObsidianVault(n1Archive, {
        vaultPath: n1Vault,
        folders: [{ path: 'Novel', action: 'manuscript' }],
      });
      const n1MsId = n1r1.manuscripts[0].id;
      await saveManuscriptChapter(n1Archive, n1MsId, 3, { title: 'Mine', text: 'Alexandria chapter Mine.\n' });

      // Insert 02 Stair.md and re-import
      await writeFixture(n1Vault, 'Novel/02 Stair.md', '# Stair\n\nStair text.\n');
      await importObsidianVault(n1Archive, {
        vaultPath: n1Vault,
        folders: [{ path: 'Novel', action: 'manuscript' }],
      });

      const metaBeforeSave = JSON.parse(await fsp.readFile(path.join(n1Archive, 'manuscripts', n1MsId, 'manuscript.json'), 'utf8'));
      assert.deepEqual(
        metaBeforeSave.chapters.map((c) => ({ n: c.n, id: c.id, title: c.title })),
        [
          { n: 1, id: `${n1MsId}/01`, title: 'Door' },
          { n: 2, id: `${n1MsId}/02`, title: 'Stair' },
          { n: 3, id: `${n1MsId}/03`, title: 'Hall' },
          { n: 4, id: `${n1MsId}/04`, title: 'Mine' },
        ]
      );

      // Save chapter 3 (Hall) and chapter 4 (Mine) through Studio saveManuscriptChapter
      await saveManuscriptChapter(n1Archive, n1MsId, 3, { title: 'Hall', text: 'Edited Hall in Studio.\n' });
      await saveManuscriptChapter(n1Archive, n1MsId, 4, { title: 'Mine', text: 'Edited Mine in Studio.\n' });
      const metaAfterSave = JSON.parse(await fsp.readFile(path.join(n1Archive, 'manuscripts', n1MsId, 'manuscript.json'), 'utf8'));
      assert.deepEqual(
        metaAfterSave.chapters.map((c) => c.title),
        ['Door', 'Stair', 'Hall', 'Mine'],
        'N1: saving Hall and Mine must not overwrite Stair or drop any chapter'
      );
      const stairCh = metaAfterSave.chapters.find((c) => c.title === 'Stair');
      assert.equal(
        await fsp.readFile(path.join(n1Archive, 'manuscripts', n1MsId, stairCh.file), 'utf8'),
        '# Stair\n\nStair text.\n'
      );

      // N1 same-slug (Cyrillic titles all slugifying to `chapter`): inserting a chapter & saving in Studio must NEVER overwrite another chapter
      const cyrArchive = path.join(tmpRoot, 'n1-cyr-archive');
      const cyrVault = path.join(tmpRoot, 'n1-cyr-vault');
      await fsp.mkdir(cyrArchive, { recursive: true });
      await fsp.mkdir(cyrVault, { recursive: true });
      await writeFixture(cyrVault, 'Novel/01 Дверь.md', '# Дверь\n\nТекст двери.\n');
      await writeFixture(cyrVault, 'Novel/03 Зал.md', '# Зал\n\nТекст зала.\n');
      const cyrR1 = await importObsidianVault(cyrArchive, {
        vaultPath: cyrVault,
        folders: [{ path: 'Novel', action: 'manuscript' }],
      });
      const cyrMsId = cyrR1.manuscripts[0].id;
      await writeFixture(cyrVault, 'Novel/02 Лестница.md', '# Лестница\n\nТекст лестницы.\n');
      await importObsidianVault(cyrArchive, {
        vaultPath: cyrVault,
        folders: [{ path: 'Novel', action: 'manuscript' }],
      });
      await saveManuscriptChapter(cyrArchive, cyrMsId, 2, { title: 'Лестница', text: 'Новая редакция лестницы.\n' });
      const cyrMeta = JSON.parse(await fsp.readFile(path.join(cyrArchive, 'manuscripts', cyrMsId, 'manuscript.json'), 'utf8'));
      assert.deepEqual(
        cyrMeta.chapters.map((c) => ({ n: c.n, file: c.file, title: c.title })),
        [
          { n: 1, file: '01-chapter.md', title: 'Дверь' },
          { n: 2, file: '02-chapter.md', title: 'Лестница' },
          { n: 3, file: '03-chapter.md', title: 'Зал' },
        ]
      );
      assert.equal(
        await fsp.readFile(path.join(cyrArchive, 'manuscripts', cyrMsId, '03-chapter.md'), 'utf8'),
        '# Зал\n\nТекст зала.\n',
        'N1 Cyrillic: chapter 3 text must survive Studio save of chapter 2'
      );
      closeNoteIndex(cyrArchive);
      closeArchiveIndex(cyrArchive);

      // B2 (remaining): retitle in Studio with text unchanged -> re-import unchanged -> edit vault text -> title stays!
      const b2Archive = path.join(tmpRoot, 'b2-title-archive');
      const b2Vault = path.join(tmpRoot, 'b2-title-vault');
      await fsp.mkdir(b2Archive, { recursive: true });
      await fsp.mkdir(b2Vault, { recursive: true });
      const doorBody = '# Door\n\nDoor prose.\n';
      await writeFixture(b2Vault, 'Novel/01 Door.md', doorBody);
      const b2r1 = await importObsidianVault(b2Archive, {
        vaultPath: b2Vault,
        folders: [{ path: 'Novel', action: 'manuscript' }],
      });
      const b2MsId = b2r1.manuscripts[0].id;
      await saveManuscriptChapter(b2Archive, b2MsId, 1, { title: 'The Red Door', text: doorBody });
      await importObsidianVault(b2Archive, {
        vaultPath: b2Vault,
        folders: [{ path: 'Novel', action: 'manuscript' }],
      });
      await writeFixture(b2Vault, 'Novel/01 Door.md', '# Door\n\nDoor prose revised in vault.\n');
      await importObsidianVault(b2Archive, {
        vaultPath: b2Vault,
        folders: [{ path: 'Novel', action: 'manuscript' }],
      });
      const b2Meta = JSON.parse(await fsp.readFile(path.join(b2Archive, 'manuscripts', b2MsId, 'manuscript.json'), 'utf8'));
      assert.equal(b2Meta.chapters[0].title, 'The Red Door', 'B2: Studio title must stay after subsequent vault edit');

      // B5 (remaining): EPUB exclusion is written BEFORE the book appears in archiveDir/books/
      const epubArchive = path.join(tmpRoot, 'b5-epub-archive');
      const epubVault = path.join(tmpRoot, 'b5-epub-vault');
      await fsp.mkdir(epubArchive, { recursive: true });
      await fsp.mkdir(epubVault, { recursive: true });
      await writeFixture(epubVault, 'Sources/ledger.epub', buildMinimalEpubBuffer('Private Ledger', 'A. Writer'));
      const epubRep = await importObsidianVault(epubArchive, {
        vaultPath: epubVault,
        folders: [{ path: 'Sources', action: 'sources', allowAgents: false }],
      });
      assert.equal(epubRep.sources.length, 1);
      const epubPriv = await readPrivacyDoc(epubArchive);
      assert.ok(epubPriv.items.some((x) => x.ref === epubRep.sources[0].id), 'EPUB work excluded');
      // Staging folder must be cleaned up
      const dotAlex = await fsp.readdir(path.join(epubArchive, '.alexandria')).catch(() => []);
      assert.ok(!dotAlex.some((n) => n.startsWith('.epub-stage-')), 'EPUB staging dir cleaned up');

      // B6 (remaining): never-send mark on imported folder itself survives both empty-folders and repeated-folders re-import
      const b6Archive = path.join(tmpRoot, 'b6-self-archive');
      const b6Vault = path.join(tmpRoot, 'b6-self-vault');
      await fsp.mkdir(b6Archive, { recursive: true });
      await fsp.mkdir(b6Vault, { recursive: true });
      await writeFixture(b6Vault, 'Work/a.md', '# A\n');
      await writeFixture(b6Vault, 'Work/Secret/diary.md', '# Diary\n');
      await importObsidianVault(b6Archive, {
        vaultPath: b6Vault,
        folders: [{ path: 'Work', action: 'notes', allowAgents: true }],
      });
      await setFolderAgentAccess(b6Archive, 'Work', false);
      assert.equal(evaluateAgentAccess(await readPrivacyDoc(b6Archive), 'Work/Secret/diary.md').allowed, false);

      // Re-run with no folders (replays saved folderConfigs)
      await importObsidianVault(b6Archive, { vaultPath: b6Vault });
      assert.equal(
        evaluateAgentAccess(await readPrivacyDoc(b6Archive), 'Work/Secret/diary.md').allowed,
        false,
        'B6: re-running without folders must keep manual never-send mark on Work'
      );

      // Re-run repeating original folders payload
      await importObsidianVault(b6Archive, {
        vaultPath: b6Vault,
        folders: [{ path: 'Work', action: 'notes', allowAgents: true }],
      });
      assert.equal(
        evaluateAgentAccess(await readPrivacyDoc(b6Archive), 'Work/Secret/diary.md').allowed,
        false,
        'B6: re-running with original allowAgents:true must keep manual never-send mark on Work'
      );

      for (const d of [n1Archive, b2Archive, epubArchive, b6Archive]) {
        closeNoteIndex(d);
        closeArchiveIndex(d);
      }
    });

    await check('issue #38 fixes: interrupted rename recovery, missing-then-returning chapter dedup, and in-place EPUB update', async () => {
      // 1a. Interrupted two-phase chapter rename recovery via .reorg-plan.json (phase-b partial)
      const recArchive = path.join(tmpRoot, 'reorg-rec-archive');
      const recVault = path.join(tmpRoot, 'reorg-rec-vault');
      await fsp.mkdir(recArchive, { recursive: true });
      await fsp.mkdir(recVault, { recursive: true });
      await writeFixture(recVault, 'Novel/01 Door.md', '# Door\n\nDoor text.\n');
      await writeFixture(recVault, 'Novel/02 Hall.md', '# Hall\n\nHall text.\n');
      const recR1 = await importObsidianVault(recArchive, {
        vaultPath: recVault,
        folders: [{ path: 'Novel', action: 'manuscript' }],
      });
      const recMsId = recR1.manuscripts[0].id;
      const recMsDir = path.join(recArchive, 'manuscripts', recMsId);
      // Simulate a kill halfway through Phase B rename of 02-hall.md -> 03-hall.md
      await fsp.rename(path.join(recMsDir, '02-hall.md'), path.join(recMsDir, '.reorg-sim.md.tmp'));
      await fsp.writeFile(
        path.join(recMsDir, '.reorg-plan.json'),
        JSON.stringify({
          reorgId: 'reorg-sim-1',
          msId: recMsId,
          phase: 'phase-b',
          renames: [{ oldFile: '02-hall.md', tmpFile: '.reorg-sim.md.tmp', newFile: '03-hall.md', relPath: 'Novel/02 Hall.md' }],
        })
      );
      await writeFixture(recVault, 'Novel/02 Stair.md', '# Stair\n\nStair text.\n');
      await importObsidianVault(recArchive, {
        vaultPath: recVault,
        folders: [{ path: 'Novel', action: 'manuscript' }],
      });
      const recMeta = JSON.parse(await fsp.readFile(path.join(recMsDir, 'manuscript.json'), 'utf8'));
      assert.equal(recMeta.chapters.length, 3, 'All 3 chapters recovered after interrupted rename');
      assert.ok(
        recMeta.chapters.some((c) => c.title === 'Hall'),
        'Recovered Hall chapter present in manuscript.json'
      );
      const recDirFiles = await fsp.readdir(recMsDir);
      assert.ok(!recDirFiles.includes('.reorg-plan.json'), 'Plan file cleaned up after recovery');
      assert.ok(!recDirFiles.some((f) => f.endsWith('.tmp')), 'No leftover .tmp files after recovery');

      // 1b. Same-slug (Cyrillic) chapters killed right before manuscript.json write AND after manuscript.json write
      // Must NEVER overwrite a chapter or lose any chapter text on recovery
      const cyrKillArchive = path.join(tmpRoot, 'reorg-cyr-kill-archive');
      const cyrKillVault = path.join(tmpRoot, 'reorg-cyr-kill-vault');
      await fsp.mkdir(cyrKillArchive, { recursive: true });
      await fsp.mkdir(cyrKillVault, { recursive: true });
      await writeFixture(cyrKillVault, 'Novel/02 b.md', '# Дверь\n\nAAA\n');
      await writeFixture(cyrKillVault, 'Novel/03 c.md', '# Зал\n\nBBB\n');
      const ckR1 = await importObsidianVault(cyrKillArchive, {
        vaultPath: cyrKillVault,
        folders: [{ path: 'Novel', action: 'manuscript' }],
      });
      const ckMsId = ckR1.manuscripts[0].id;
      const ckMsDir = path.join(cyrKillArchive, 'manuscripts', ckMsId);

      // Insert 01 a.md and kill the import child process right when it is about to rename manuscript.json into place
      await writeFixture(cyrKillVault, 'Novel/01 a.md', '# Крыша\n\nCCC\n');
      const killScript = `
        import fsp from 'node:fs/promises';
        import path from 'node:path';
        const origRename = fsp.rename;
        fsp.rename = async (src, dst) => {
          if (path.basename(String(dst)) === 'manuscript.json') {
            process.exit(137);
          }
          return origRename(src, dst);
        };
        const { importObsidianVault } = await import(${JSON.stringify(new URL('../server/notes/obsidian.mjs', import.meta.url).href)});
        await importObsidianVault(${JSON.stringify(cyrKillArchive)}, {
          vaultPath: ${JSON.stringify(cyrKillVault)},
          folders: [{ path: 'Novel', action: 'manuscript' }],
        });
      `;
      await new Promise((resolve) => {
        const child = spawn(process.execPath, ['--input-type=module', '-e', killScript], { stdio: 'ignore' });
        child.on('close', () => resolve());
      });
      assert.ok(
        (await fsp.readdir(ckMsDir)).includes('.reorg-plan.json'),
        'Interrupted child must have left .reorg-plan.json behind'
      );

      // Re-run import -> recovery must preserve AAA, BBB, CCC with zero errors/conflicts
      const ckR2 = await importObsidianVault(cyrKillArchive, {
        vaultPath: cyrKillVault,
        folders: [{ path: 'Novel', action: 'manuscript' }],
      });
      assert.equal(ckR2.errors.length, 0, 'No errors on recovery import');
      assert.equal(ckR2.conflicts.length, 0, 'No conflicts on recovery import');
      const ckMeta = JSON.parse(await fsp.readFile(path.join(ckMsDir, 'manuscript.json'), 'utf8'));
      assert.equal(ckMeta.chapters.length, 3, 'All 3 Cyrillic chapters intact after kill-before-manuscript.json');
      const ckTexts = await Promise.all(
        ckMeta.chapters.map((c) => fsp.readFile(path.join(ckMsDir, c.file), 'utf8'))
      );
      assert.ok(ckTexts.some((t) => t.includes('CCC')), 'CCC preserved after recovery');
      assert.ok(ckTexts.some((t) => t.includes('AAA')), 'AAA preserved after recovery');
      assert.ok(ckTexts.some((t) => t.includes('BBB')), 'BBB preserved after recovery');

      // Also simulate leftover .reorg-plan.json after manuscript.json was ALREADY written
      await fsp.writeFile(
        path.join(ckMsDir, '.reorg-plan.json'),
        JSON.stringify({
          reorgId: ckMeta.lastReorgId,
          msId: ckMsId,
          phase: 'done',
          renames: [
            { oldFile: '01-chapter.md', tmpFile: '.reorg-stale-1.md.tmp', newFile: '02-chapter.md', relPath: 'Novel/02 b.md' },
            { oldFile: '02-chapter.md', tmpFile: '.reorg-stale-2.md.tmp', newFile: '03-chapter.md', relPath: 'Novel/03 c.md' },
          ],
        })
      );
      const ckR3 = await importObsidianVault(cyrKillArchive, {
        vaultPath: cyrKillVault,
        folders: [{ path: 'Novel', action: 'manuscript' }],
      });
      assert.equal(ckR3.errors.length, 0);
      const ckMetaAfterStale = JSON.parse(await fsp.readFile(path.join(ckMsDir, 'manuscript.json'), 'utf8'));
      const ckTextsAfterStale = await Promise.all(
        ckMetaAfterStale.chapters.map((c) => fsp.readFile(path.join(ckMsDir, c.file), 'utf8'))
      );
      assert.ok(ckTextsAfterStale.some((t) => t.includes('CCC')), 'CCC preserved with stale done plan');
      assert.ok(ckTextsAfterStale.some((t) => t.includes('AAA')), 'AAA preserved with stale done plan');
      assert.ok(ckTextsAfterStale.some((t) => t.includes('BBB')), 'BBB preserved with stale done plan');
      assert.ok(!(await fsp.readdir(ckMsDir)).includes('.reorg-plan.json'), 'Stale plan cleaned up');

      // Also verify phase-a rollback (interrupted mid-Phase-A moves tmp files back to oldFile without overwriting)
      await fsp.rename(path.join(ckMsDir, '03-chapter.md'), path.join(ckMsDir, '.reorg-phasea-1.md.tmp'));
      await fsp.writeFile(
        path.join(ckMsDir, '.reorg-plan.json'),
        JSON.stringify({
          reorgId: 'reorg-phasea-sim',
          msId: ckMsId,
          phase: 'phase-a',
          renames: [
            { oldFile: '03-chapter.md', tmpFile: '.reorg-phasea-1.md.tmp', newFile: '04-chapter.md', relPath: 'Novel/03 c.md' },
          ],
        })
      );
      const ckR4 = await importObsidianVault(cyrKillArchive, {
        vaultPath: cyrKillVault,
        folders: [{ path: 'Novel', action: 'manuscript' }],
      });
      assert.equal(ckR4.errors.length, 0);
      assert.ok(
        (await fsp.readFile(path.join(ckMsDir, '03-chapter.md'), 'utf8')).includes('BBB'),
        'Phase A rollback restores chapter 3 back to 03-chapter.md intact'
      );
      assert.ok(!(await fsp.readdir(ckMsDir)).includes('.reorg-plan.json'), 'Phase A plan cleaned up');

      // 1c. Kill between Phase B renames and the first per-file journal line (`"type":"file"`):
      // Re-importing (even after editing one of the vault chapters in between!) must leave zero phantom
      // chapters, every listed chapter file existing on disk, and zero false conflicts.
      const preJournalArchive = path.join(tmpRoot, 'reorg-prejournal-archive');
      const preJournalVault = path.join(tmpRoot, 'reorg-prejournal-vault');
      await fsp.mkdir(preJournalArchive, { recursive: true });
      await fsp.mkdir(preJournalVault, { recursive: true });
      await writeFixture(preJournalVault, 'Novel/02 b.md', '# Door\n\nAAA\n');
      await writeFixture(preJournalVault, 'Novel/03 c.md', '# Hall\n\nBBB\n');
      const pjR1 = await importObsidianVault(preJournalArchive, {
        vaultPath: preJournalVault,
        folders: [{ path: 'Novel', action: 'manuscript' }],
      });
      const pjMsId = pjR1.manuscripts[0].id;
      const pjMsDir = path.join(preJournalArchive, 'manuscripts', pjMsId);

      await writeFixture(preJournalVault, 'Novel/01 a.md', '# Roof\n\nCCC\n');
      const killPreJournalScript = `
        import fsp from 'node:fs/promises';
        const origAppend = fsp.appendFile;
        fsp.appendFile = async (p, data, ...rest) => {
          if (String(data).includes('"type":"file"')) {
            process.exit(137);
          }
          return origAppend(p, data, ...rest);
        };
        const { importObsidianVault } = await import(${JSON.stringify(new URL('../server/notes/obsidian.mjs', import.meta.url).href)});
        await importObsidianVault(${JSON.stringify(preJournalArchive)}, {
          vaultPath: ${JSON.stringify(preJournalVault)},
          folders: [{ path: 'Novel', action: 'manuscript' }],
        });
      `;
      await new Promise((resolve) => {
        const child = spawn(process.execPath, ['--input-type=module', '-e', killPreJournalScript], { stdio: 'ignore' });
        child.on('close', () => resolve());
      });

      // Edit 03 c.md in the vault BEFORE recovering so we verify no false edited-in-both conflict
      await writeFixture(preJournalVault, 'Novel/03 c.md', '# Hall\n\nBBB edited in vault\n');
      const pjR2 = await importObsidianVault(preJournalArchive, {
        vaultPath: preJournalVault,
        folders: [{ path: 'Novel', action: 'manuscript' }],
      });
      assert.equal(pjR2.errors.length, 0, 'Pre-journal recovery has 0 errors');
      assert.equal(pjR2.conflicts.length, 0, 'Pre-journal recovery with vault edit has 0 false conflicts');
      const pjR3 = await importObsidianVault(preJournalArchive, {
        vaultPath: preJournalVault,
        folders: [{ path: 'Novel', action: 'manuscript' }],
      });
      assert.equal(pjR3.errors.length, 0);
      assert.equal(pjR3.conflicts.length, 0);
      const pjMeta = JSON.parse(await fsp.readFile(path.join(pjMsDir, 'manuscript.json'), 'utf8'));
      assert.equal(pjMeta.chapters.length, 3, `Expected exactly 3 chapters (no phantom 4th), got ${pjMeta.chapters.length}`);
      assert.deepEqual(
        pjMeta.chapters.map((c) => ({ n: c.n, file: c.file, title: c.title })),
        [
          { n: 1, file: '01-roof.md', title: 'Roof' },
          { n: 2, file: '02-door.md', title: 'Door' },
          { n: 3, file: '03-hall.md', title: 'Hall' },
        ]
      );
      for (const ch of pjMeta.chapters) {
        const body = await fsp.readFile(path.join(pjMsDir, ch.file), 'utf8');
        assert.ok(body.trim().length > 0, `Chapter file ${ch.file} must exist and be non-empty`);
      }
      assert.ok(
        (await fsp.readFile(path.join(pjMsDir, '03-hall.md'), 'utf8')).includes('BBB edited in vault'),
        'Vault edit made between kill and recovery must be applied cleanly'
      );

      // 2. Chapter file temporarily missing for one import, then returning -> zero empty duplicates
      const misArchive = path.join(tmpRoot, 'missing-ch-archive');
      const misVault = path.join(tmpRoot, 'missing-ch-vault');
      await fsp.mkdir(misArchive, { recursive: true });
      await fsp.mkdir(misVault, { recursive: true });
      await writeFixture(misVault, 'Novel/01 One.md', '# One\n\nOne body.\n');
      await writeFixture(misVault, 'Novel/02 Two.md', '# Two\n\nTwo body.\n');
      await writeFixture(misVault, 'Novel/03 Three.md', '# Three\n\nThree body.\n');
      const misR1 = await importObsidianVault(misArchive, {
        vaultPath: misVault,
        folders: [{ path: 'Novel', action: 'manuscript' }],
      });
      const misMsId = misR1.manuscripts[0].id;
      // Remove 02 Two.md from vault for one import
      await fsp.unlink(path.join(misVault, 'Novel', '02 Two.md'));
      await importObsidianVault(misArchive, {
        vaultPath: misVault,
        folders: [{ path: 'Novel', action: 'manuscript' }],
      });
      // Bring 02 Two.md back and re-import
      await writeFixture(misVault, 'Novel/02 Two.md', '# Two\n\nTwo body.\n');
      await importObsidianVault(misArchive, {
        vaultPath: misVault,
        folders: [{ path: 'Novel', action: 'manuscript' }],
      });
      const misMeta = JSON.parse(await fsp.readFile(path.join(misArchive, 'manuscripts', misMsId, 'manuscript.json'), 'utf8'));
      assert.equal(misMeta.chapters.length, 3, `Expected 3 chapters (no empty duplicate), got ${misMeta.chapters.length}`);
      assert.ok(misMeta.chapters.every((c) => c.words > 0), 'Every chapter has non-zero word count');

      // 3. Changed EPUB source updates existing work in place, preserves ALL user & custom meta.json fields,
      // keeps textIds stable when the EPUB title changes (so highlights stay attached), and moves the
      // previous version into trash/books/ instead of permanently deleting it.
      const epArchive = path.join(tmpRoot, 'epub-upd-archive');
      const epVault = path.join(tmpRoot, 'epub-upd-vault');
      await fsp.mkdir(epArchive, { recursive: true });
      await fsp.mkdir(epVault, { recursive: true });
      const origEpubBuf = buildMinimalEpubBuffer('Harbor Almanac', 'Ada Mariner');
      await writeFixture(epVault, 'Sources/almanac.epub', origEpubBuf);
      const epR1 = await importObsidianVault(epArchive, {
        vaultPath: epVault,
        folders: [{ path: 'Sources', action: 'sources' }],
      });
      const epWorkId = epR1.sources[0].id;
      const epMetaPath = path.join(epArchive, 'books', epWorkId, 'meta.json');
      const epMeta1 = JSON.parse(await fsp.readFile(epMetaPath, 'utf8'));
      const origTextIds = [...epMeta1.textIds];
      epMeta1.note = 'Essential harbor log';
      epMeta1.status = 'reading';
      epMeta1.progress = 0.45;
      epMeta1.translator = 'My Translator';
      epMeta1.translationYear = 1900;
      epMeta1.year = 1851;
      epMeta1.yearLabel = 'c. 1851';
      epMeta1.edition = 'My edition';
      epMeta1.kind = 'poetry';
      epMeta1.language = 'de';
      epMeta1.originalLanguage = 'fr';
      epMeta1.customCatalogNo = 'CAT-42';
      // Simulate a user-chosen custom cover uploaded for this work
      const customCoverBytes = Buffer.from([
        0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a,
        0x00, 0x00, 0x00, 0x0d, 0x49, 0x48, 0x44, 0x52,
      ]);
      await fsp.writeFile(path.join(epArchive, 'books', epWorkId, 'cover.png'), customCoverBytes);
      epMeta1.cover = { file: 'cover.png', width: 1, height: 1 };
      epMeta1.coverCustom = true;
      await fsp.writeFile(epMetaPath, JSON.stringify(epMeta1, null, 2), 'utf8');

      // Update the EPUB in the vault with a DIFFERENT title and re-import
      await writeFixture(epVault, 'Sources/almanac.epub', buildMinimalEpubBuffer('Harbor Almanac Revised', 'Ada Mariner'));
      const epR2 = await importObsidianVault(epArchive, {
        vaultPath: epVault,
        folders: [{ path: 'Sources', action: 'sources' }],
      });
      assert.equal(epR2.updated, 1);
      const bookDirs = await fsp.readdir(path.join(epArchive, 'books'));
      assert.deepEqual(bookDirs, [epWorkId], 'Changed EPUB must update in place without creating a second work');
      const epMeta2 = JSON.parse(await fsp.readFile(epMetaPath, 'utf8'));
      assert.equal(epMeta2.note, 'Essential harbor log');
      assert.equal(epMeta2.status, 'reading');
      assert.equal(epMeta2.progress, 0.45);
      assert.equal(epMeta2.translator, 'My Translator', 'translator preserved');
      assert.equal(epMeta2.translationYear, 1900, 'translationYear preserved');
      assert.equal(epMeta2.year, 1851, 'year preserved');
      assert.equal(epMeta2.yearLabel, 'c. 1851', 'yearLabel preserved');
      assert.equal(epMeta2.edition, 'My edition', 'edition preserved');
      assert.equal(epMeta2.kind, 'poetry', 'kind preserved');
      assert.equal(epMeta2.language, 'de', 'language preserved');
      assert.equal(epMeta2.originalLanguage, 'fr', 'originalLanguage preserved');
      assert.equal(epMeta2.customCatalogNo, 'CAT-42', 'custom meta.json key preserved');
      assert.equal(epMeta2.coverCustom, true, 'coverCustom flag preserved');
      assert.equal(epMeta2.cover?.file, 'cover.png', 'custom cover metadata preserved');
      const liveCoverBytes = await fsp.readFile(path.join(epArchive, 'books', epWorkId, 'cover.png'));
      assert.ok(liveCoverBytes.equals(customCoverBytes), 'custom cover image file copied into updated book folder');
      assert.deepEqual(epMeta2.textIds, origTextIds, 'textIds must stay identical across EPUB title changes so highlights stay attached');
      const firstTextFile = JSON.parse(
        await fsp.readFile(path.join(epArchive, 'books', epWorkId, 'text', '001.json'), 'utf8')
      );
      assert.equal(firstTextFile.id, origTextIds[0], 'Chapter text id matches original workSlug');
      assert.equal(firstTextFile.workId, epWorkId, 'Chapter workId matches original workId');

      // Previous version of the book must be in trash/books/, NOT permanently deleted
      const trashedBookDirs = await fsp.readdir(path.join(epArchive, 'trash', 'books'));
      assert.equal(trashedBookDirs.length, 1, 'Previous EPUB book folder moved to trash/books/');
      const trashedDir = path.join(epArchive, 'trash', 'books', trashedBookDirs[0]);
      const trashMeta = JSON.parse(await fsp.readFile(path.join(trashedDir, 'trash-meta.json'), 'utf8'));
      assert.equal(trashMeta.originalId, epWorkId);
      const trashedEpubBuf = await fsp.readFile(path.join(trashedDir, 'source.epub'));
      assert.ok(trashedEpubBuf.equals(origEpubBuf), 'Trashed source.epub matches previous version byte-for-byte');

      for (const d of [recArchive, cyrKillArchive, preJournalArchive, misArchive, epArchive]) {
        closeNoteIndex(d);
        closeArchiveIndex(d);
      }
    });

    await check('stopObsidianImport and /stop + /progress endpoints stop cleanly, resume without duplicates, and ignore stream disconnects', async () => {
      const stArchive = path.join(tmpRoot, 'stop-archive');
      const stVault = path.join(tmpRoot, 'stop-vault');
      await fsp.mkdir(stArchive, { recursive: true });
      await fsp.mkdir(stVault, { recursive: true });

      const TOTAL = 160;
      for (let i = 1; i <= TOTAL; i++) {
        await writeFixture(
          stVault,
          `Notes/note-${String(i).padStart(3, '0')}.md`,
          `# Note ${i}\n\nParagraph for stoppable note ${i}.\n`
        );
      }

      // 1. Idle progress & stop when nothing is running
      assert.deepEqual(getObsidianImportProgress(stArchive), { running: false, stopping: false });
      assert.deepEqual(stopObsidianImport(stArchive), { stopping: false, running: false });

      // 2. Stop mid-import via onProgress hook -> leaves already-copied notes intact, private, and accounted for
      let stopIssued = false;
      let sawLiveProgress = null;
      const stoppedRep = await importObsidianVault(stArchive, {
        vaultPath: stVault,
        folders: [{ path: 'Notes', action: 'notes', allowAgents: false }],
        onProgress: (p) => {
          if (!stopIssued && p.done >= 10) {
            stopIssued = true;
            sawLiveProgress = getObsidianImportProgress(stArchive);
            const stopRes = stopObsidianImport(stArchive);
            assert.equal(stopRes.stopping, true);
            assert.equal(stopRes.running, true);
          }
        },
      });
      assert.ok(sawLiveProgress && sawLiveProgress.running === true, 'Live progress must report running: true during import');
      assert.equal(stoppedRep.stopped, true, 'Stopped import must report stopped: true');
      assert.ok(stoppedRep.copied >= 10 && stoppedRep.copied < TOTAL, `Expected partial copy, got ${stoppedRep.copied}/${TOTAL}`);
      assert.equal(stoppedRep.remaining, TOTAL - stoppedRep.copied, 'remaining must equal unprocessed count');
      assertAccounting(stoppedRep, 'stopped import');

      // Already-copied notes must already be excluded from agents
      const privAfterStop = await readPrivacyDoc(stArchive);
      assert.equal(evaluateAgentAccess(privAfterStop, 'Notes/note-001.md').allowed, false);

      // Progress after completion reports running: false with lastReport
      const afterStopProg = getObsidianImportProgress(stArchive);
      assert.equal(afterStopProg.running, false);
      assert.equal(afterStopProg.lastReport?.stopped, true);
      assert.equal(afterStopProg.lastReport?.remaining, stoppedRep.remaining);

      // 3. Re-running resumes and copies ONLY the remaining files with ZERO duplicates
      const resumedRep = await importObsidianVault(stArchive, {
        vaultPath: stVault,
        folders: [{ path: 'Notes', action: 'notes', allowAgents: false }],
      });
      assert.equal(resumedRep.stopped, false);
      assert.equal(resumedRep.remaining, 0);
      assert.equal(resumedRep.unchanged, stoppedRep.copied, 'Previously copied notes skipped as unchanged');
      assert.equal(resumedRep.copied, stoppedRep.remaining, 'Only remaining notes copied on resume');
      assert.equal(resumedRep.conflicts.length, 0);
      assertAccounting(resumedRep, 'resumed import after stop');

      // 4. HTTP endpoints: /progress, /stop, and SSE disconnect MUST NOT stop the import
      const dcArchive = path.join(tmpRoot, 'disconnect-archive');
      await fsp.mkdir(dcArchive, { recursive: true });
      const stSrv = await startServer({ port: 0, archiveDir: dcArchive, host: '127.0.0.1' });
      try {
        const stBase = `http://127.0.0.1:${stSrv.port}`;
        const stHeaders = { 'Content-Type': 'application/json', 'X-Alexandria-Token': stSrv.token };

        // Idle GET /progress & POST /stop
        const idleProg = await (await fetch(`${stBase}/api/notes/import/obsidian/progress`, { headers: stHeaders })).json();
        assert.equal(idleProg.running, false);
        const idleStop = await (
          await fetch(`${stBase}/api/notes/import/obsidian/stop`, { method: 'POST', headers: stHeaders })
        ).json();
        assert.equal(idleStop.stopping, false);
        assert.equal(idleStop.running, false);

        // Start SSE import and abort the HTTP client mid-stream -> import MUST continue to completion!
        const ac = new AbortController();
        const streamRes = await fetch(`${stBase}/api/notes/import/obsidian/run?stream=1`, {
          method: 'POST',
          headers: { ...stHeaders, Accept: 'text/event-stream' },
          body: JSON.stringify({
            vaultPath: stVault,
            folders: [{ path: 'Notes', action: 'notes', allowAgents: false }],
          }),
          signal: ac.signal,
        });
        assert.equal(streamRes.status, 200);
        const reader = streamRes.body.getReader();
        await reader.read(); // read first chunk then disconnect
        ac.abort();
        await reader.cancel().catch(() => {});

        // Poll /progress until finished — import must complete ALL 160 notes with stopped: false
        let finalProg = null;
        const deadline = Date.now() + 15000;
        while (Date.now() < deadline) {
          finalProg = await (await fetch(`${stBase}/api/notes/import/obsidian/progress`, { headers: stHeaders })).json();
          if (!finalProg.running && finalProg.lastReport) break;
          await new Promise((r) => setTimeout(r, 50));
        }
        assert.ok(finalProg && !finalProg.running && finalProg.lastReport, 'Import finished after stream disconnect');
        assert.equal(finalProg.lastReport.stopped, false, 'Stream disconnect must NOT stop the import');
        assert.equal(finalProg.lastReport.remaining, 0);
        assert.equal(finalProg.lastReport.copied, TOTAL, 'All notes copied despite client disconnect');
      } finally {
        await stSrv.close().catch(() => {});
        closeNoteIndex(dcArchive);
        closeArchiveIndex(dcArchive);
      }

      closeNoteIndex(stArchive);
      closeArchiveIndex(stArchive);

      // 5. Stopping mid-chapter-read, post-read/pre-write, or mid-manuscript leaves NO empty folder
      // and NO notUnderstood for unwritten chapters; queued imports honor stop even during validation
      // without clobbering lastReport or saved folderConfigs; validation and runtime failures clear lastReport.
      const msStopArchive = path.join(tmpRoot, 'ms-stop-archive');
      const msStopVault = path.join(tmpRoot, 'ms-stop-vault');
      await fsp.mkdir(msStopArchive, { recursive: true });
      await fsp.mkdir(msStopVault, { recursive: true });
      await writeFixture(msStopVault, 'Novel/01 First.md', '# First\n\n```dataview\nLIST\n```\nBody.\n');
      await writeFixture(msStopVault, 'Novel/02 Second.md', '# Second\n\n```dataview\nTABLE\n```\nBody.\n');

      // 5a. Deterministic mid-chapter-read stop + queued import still in validateObsidianVaultPath
      const origReadFile = fsp.readFile;
      let stoppedMidRead = false;
      fsp.readFile = async function patchedReadFile(target, ...rest) {
        const res = await origReadFile.call(this, target, ...rest);
        if (!stoppedMidRead && typeof target === 'string' && target.endsWith('01 First.md')) {
          stoppedMidRead = true;
          stopObsidianImport(msStopArchive);
        }
        return res;
      };
      let repFirst;
      let repQueued;
      try {
        const pFirst = importObsidianVault(msStopArchive, {
          vaultPath: msStopVault,
          folders: [{ path: 'Novel', action: 'manuscript' }],
        });
        // Queue a second import with DIFFERENT folder choice while pFirst is running (still validating!)
        const pQueued = importObsidianVault(msStopArchive, {
          vaultPath: msStopVault,
          folders: [{ path: 'Novel', action: 'notes' }],
        });
        [repFirst, repQueued] = await Promise.all([pFirst, pQueued]);
      } finally {
        fsp.readFile = origReadFile;
      }
      assert.equal(stoppedMidRead, true, 'Stop must have fired mid-chapter-read');
      assert.equal(repFirst.stopped, true);
      assert.equal(repFirst.notUnderstood.length, 0, 'Mid-read stop must not list notUnderstood from skipped chapters');
      assert.equal(repQueued.stopped, true, 'Queued import must also honor stopObsidianImport');
      assert.equal(
        await fsp.stat(path.join(msStopArchive, 'manuscripts', 'ms-novel')).catch(() => null),
        null,
        'Mid-read stop must not create an empty manuscripts/ms-novel folder'
      );
      // Cancelled queued import must NOT overwrite pFirst's lastReport or saved folderConfigs
      const progAfterQueuedStop = getObsidianImportProgress(msStopArchive);
      assert.equal(progAfterQueuedStop.running, false);
      assert.equal(progAfterQueuedStop.lastReport?.id, repFirst.id, 'Cancelled queued import must not replace lastReport');
      const manifestAfterStop = JSON.parse(
        await fsp.readFile(path.join(msStopArchive, 'imports', 'obsidian.json'), 'utf8')
      );
      const savedEntry = Object.values(manifestAfterStop.vaults)[0];
      assert.equal(
        savedEntry?.folderConfigs?.[0]?.action,
        'manuscript',
        'Cancelled queued import must not overwrite saved folderConfigs'
      );

      // 5b. Stop AFTER all chapters are read, during manuscript privacy exclusion (before chapter 1 writes)
      let stoppedAfterRead = false;
      let readSecond = false;
      fsp.readFile = async function patchedPostRead(target, ...rest) {
        if (readSecond && !stoppedAfterRead && typeof target === 'string' && target.includes('exclusions.json')) {
          stoppedAfterRead = true;
          stopObsidianImport(msStopArchive);
        }
        const res = await origReadFile.call(this, target, ...rest);
        if (typeof target === 'string' && target.endsWith('02 Second.md')) {
          readSecond = true;
        }
        return res;
      };
      let repPostRead;
      try {
        repPostRead = await importObsidianVault(msStopArchive, {
          vaultPath: msStopVault,
          folders: [{ path: 'Novel', action: 'manuscript' }],
        });
      } finally {
        fsp.readFile = origReadFile;
      }
      assert.equal(stoppedAfterRead, true, 'Stop must have fired between chapter reads and chapter writes');
      assert.equal(repPostRead.stopped, true);
      assert.equal(repPostRead.notUnderstood.length, 0, 'Post-read/pre-write stop must not report unwritten chapters');
      assert.equal(
        await fsp.stat(path.join(msStopArchive, 'manuscripts', 'ms-novel')).catch(() => null),
        null,
        'Post-read/pre-write stop must not leave an empty manuscripts/ms-novel folder'
      );

      // 5c. Stop after chapter 1 writes -> only chapter 1's dataview is in notUnderstood (not chapter 2's)
      let stoppedAfterCh1 = false;
      const repAfterCh1 = await importObsidianVault(msStopArchive, {
        vaultPath: msStopVault,
        folders: [{ path: 'Novel', action: 'manuscript' }],
        onProgress: (p) => {
          if (!stoppedAfterCh1 && p.done >= 1) {
            stoppedAfterCh1 = true;
            stopObsidianImport(msStopArchive);
          }
        },
      });
      assert.equal(repAfterCh1.stopped, true);
      assert.equal(repAfterCh1.copied, 1);
      assert.equal(repAfterCh1.remaining, 1);
      assert.equal(repAfterCh1.manuscripts.length, 1);
      assert.equal(repAfterCh1.manuscripts[0].id, 'ms-novel', 'Must allocate ms-novel (not ms-novel-2) after stopped runs');
      assert.equal(repAfterCh1.notUnderstood.length, 1, 'Only copied chapter 1 dataview reported');
      assert.equal(repAfterCh1.notUnderstood[0].path, 'Novel/01 First.md');

      // 5d. Resume finishes chapter 2 into the same ms-novel manuscript
      const repClean = await importObsidianVault(msStopArchive, {
        vaultPath: msStopVault,
        folders: [{ path: 'Novel', action: 'manuscript' }],
      });
      assert.equal(repClean.stopped, false);
      assert.equal(repClean.manuscripts.length, 1);
      assert.equal(repClean.manuscripts[0].id, 'ms-novel');
      assert.equal(repClean.copied, 1);
      assert.equal(repClean.unchanged, 1);

      // 5e. A validation failure (missing vault folder) must also clear stale lastReport and expose lastError
      await assert.rejects(() =>
        importObsidianVault(msStopArchive, {
          vaultPath: path.join(tmpRoot, 'does-not-exist-vault'),
          folders: [{ path: 'Novel', action: 'manuscript' }],
        })
      );
      const valErrProg = getObsidianImportProgress(msStopArchive);
      assert.equal(valErrProg.running, false);
      assert.equal(valErrProg.lastReport, undefined, 'Validation failure must clear stale lastReport');
      assert.ok(typeof valErrProg.lastError === 'string' && valErrProg.lastError.length > 0, 'Validation failure must record lastError');

      // 5f. A runtime failure (damaged manifest) after a success also clears stale lastReport and exposes lastError
      await importObsidianVault(msStopArchive, {
        vaultPath: msStopVault,
        folders: [{ path: 'Novel', action: 'manuscript' }],
      });
      assert.ok(getObsidianImportProgress(msStopArchive).lastReport, 'Successful run restores lastReport');
      await fsp.writeFile(path.join(msStopArchive, 'imports', 'obsidian.json'), '{broken json', 'utf8');
      await assert.rejects(() =>
        importObsidianVault(msStopArchive, {
          vaultPath: msStopVault,
          folders: [{ path: 'Novel', action: 'manuscript' }],
        })
      );
      const errProg = getObsidianImportProgress(msStopArchive);
      assert.equal(errProg.running, false);
      assert.equal(errProg.lastReport, undefined, 'Failed run must clear stale lastReport');
      assert.ok(typeof errProg.lastError === 'string' && errProg.lastError.length > 0, 'Failed run must record lastError');

      closeNoteIndex(msStopArchive);
      closeArchiveIndex(msStopArchive);
    });

    await check('chunked privacy batching keeps multi-chunk daybook/sources excluded and avoids redundant exclusions.json rewrites on unchanged re-import', async () => {
      const bArchive = path.join(tmpRoot, 'batch-priv-archive');
      const bVault = path.join(tmpRoot, 'batch-priv-vault');
      await fsp.mkdir(bArchive, { recursive: true });
      await fsp.mkdir(bVault, { recursive: true });

      // 40 daybook entries + 40 source documents (spans multiple 32-item batches)
      for (let i = 1; i <= 40; i++) {
        const day = String(((i - 1) % 28) + 1).padStart(2, '0');
        const month = i <= 28 ? '01' : '02';
        await writeFixture(bVault, `Journal/2025-${month}-${day}.md`, `# Entry ${i}\n\nJournal paragraph ${i}.\n`);
        await writeFixture(bVault, `Sources/doc-${String(i).padStart(2, '0')}.md`, `# Source Doc ${i}\n\nSource text ${i}.\n`);
      }

      const choices = [
        { path: 'Journal', action: 'daybook', allowAgents: false },
        { path: 'Sources', action: 'sources', allowAgents: false },
      ];
      const r1 = await importObsidianVault(bArchive, { vaultPath: bVault, folders: choices });
      assertAccounting(r1, 'chunked first import');
      assert.equal(r1.copied, 80);
      assert.equal(r1.daybookEntries, 40);
      assert.equal(r1.sources.length, 40);

      const privPath = path.join(bArchive, 'privacy', 'exclusions.json');
      const priv1 = await readPrivacyDoc(bArchive);
      assert.equal(priv1.items.length, 80, 'All 40 daybook entries and 40 sources must be excluded');
      const rawBeforeReimport = await fsp.readFile(privPath, 'utf8');

      // Re-import unchanged -> zero redundant rewrite of privacy/exclusions.json (same updated timestamp)
      const r2 = await importObsidianVault(bArchive, { vaultPath: bVault, folders: choices });
      assertAccounting(r2, 'chunked unchanged re-import');
      assert.equal(r2.unchanged, 80);
      assert.equal(r2.copied, 0);
      const rawAfterReimport = await fsp.readFile(privPath, 'utf8');
      assert.equal(rawAfterReimport, rawBeforeReimport, 'Unchanged re-import must not rewrite privacy/exclusions.json');

      // Removing one source exclusion manually and re-importing with allowAgents: false restores it
      const firstWorkId = r1.sources[0].id;
      const pruned = JSON.parse(rawAfterReimport);
      pruned.items = pruned.items.filter((x) => x.ref !== firstWorkId);
      await fsp.writeFile(privPath, JSON.stringify(pruned, null, 2), 'utf8');
      assert.equal((await readPrivacyDoc(bArchive)).items.length, 79);

      const r3 = await importObsidianVault(bArchive, { vaultPath: bVault, folders: choices });
      assert.equal(r3.unchanged, 80);
      const priv3 = await readPrivacyDoc(bArchive);
      assert.ok(priv3.items.some((x) => x.ref === firstWorkId), 'Removed exclusion must be restored on re-import');

      // 1. Blocking regression: editing a daybook entry in Alexandria mid-reimport (after chunk
      // classification started) must NEVER be overwritten — must produce a conflict copy instead.
      const dbArchive = path.join(tmpRoot, 'mid-edit-daybook-archive');
      const dbVault = path.join(tmpRoot, 'mid-edit-daybook-vault');
      await fsp.mkdir(dbArchive, { recursive: true });
      await fsp.mkdir(dbVault, { recursive: true });
      for (let i = 1; i <= 40; i++) {
        const day = String(((i - 1) % 28) + 1).padStart(2, '0');
        const month = i <= 28 ? '01' : '02';
        await writeFixture(dbVault, `Journal/2025-${month}-${day}.md`, `# Entry ${i}\n\nInitial text ${i}.\n`);
      }
      const dbChoices = [{ path: 'Journal', action: 'daybook', allowAgents: false }];
      const dbR1 = await importObsidianVault(dbArchive, { vaultPath: dbVault, folders: dbChoices });
      assert.equal(dbR1.copied, 40);

      // Modify all 40 vault files; find the 30th daybook file in Alexandria
      for (let i = 1; i <= 40; i++) {
        const day = String(((i - 1) % 28) + 1).padStart(2, '0');
        const month = i <= 28 ? '01' : '02';
        await writeFixture(dbVault, `Journal/2025-${month}-${day}.md`, `# Entry ${i}\n\nVault v2 text ${i}.\n`);
      }
      const yourDir = path.join(dbArchive, 'memory', 'yours');
      const yourFiles = (await fsp.readdir(yourDir)).sort();
      const targetDayFile = yourFiles.find((f) => f.startsWith('2025-02-02'));
      assert.ok(targetDayFile, 'Expected 30th daybook file 2025-02-02* in memory/yours');
      const targetDayAbs = path.join(yourDir, targetDayFile);

      // Edit the 30th daybook file as soon as entry 1 finishes (while chunk 1 is mid-write!)
      let midEdited = false;
      const dbR2 = await importObsidianVault(dbArchive, {
        vaultPath: dbVault,
        folders: dbChoices,
        onProgress: (p) => {
          if (!midEdited && p.done >= 1) {
            midEdited = true;
            const cur = fs.readFileSync(targetDayAbs, 'utf8');
            fs.writeFileSync(targetDayAbs, cur + '\nMY OWN WORDS\n', 'utf8');
          }
        },
      });
      assert.equal(midEdited, true, 'Mid-reimport edit must have run');
      assertAccounting(dbR2, 'mid-reimport daybook edit');
      assert.equal(dbR2.conflicts.length, 1, 'Mid-reimport daybook edit must produce 1 conflict');
      assert.equal(dbR2.updated, 39);
      const survivedText = await fsp.readFile(targetDayAbs, 'utf8');
      assert.ok(survivedText.includes('MY OWN WORDS'), 'User edit saved during re-import must never be overwritten');

      // 2. Stopping mid-chunk rolls back unused chunk exclusions so a follow-up import with
      // allowAgents: true does not hide books that were never written before Stop.
      const stSrcArchive = path.join(tmpRoot, 'stop-sources-archive');
      const stSrcVault = path.join(tmpRoot, 'stop-sources-vault');
      await fsp.mkdir(stSrcArchive, { recursive: true });
      await fsp.mkdir(stSrcVault, { recursive: true });
      for (let i = 10; i < 50; i++) {
        await writeFixture(stSrcVault, `Sources/d${i}.md`, `# Doc ${i}\n\nSource paragraph ${i}.\n`);
      }
      let issuedStop = false;
      const stSrcR1 = await importObsidianVault(stSrcArchive, {
        vaultPath: stSrcVault,
        folders: [{ path: 'Sources', action: 'sources', allowAgents: false }],
        onProgress: (p) => {
          if (!issuedStop && p.done >= 1) {
            issuedStop = true;
            stopObsidianImport(stSrcArchive);
          }
        },
      });
      assert.equal(stSrcR1.stopped, true);
      assert.ok(stSrcR1.copied > 0 && stSrcR1.copied < 40);
      const privAfterSrcStop = await readPrivacyDoc(stSrcArchive);
      assert.equal(
        privAfterSrcStop.items.length,
        stSrcR1.copied,
        'Unwritten chunk exclusions must be rolled back on Stop'
      );
      const stSrcR2 = await importObsidianVault(stSrcArchive, {
        vaultPath: stSrcVault,
        folders: [{ path: 'Sources', action: 'sources', allowAgents: true }],
      });
      assert.equal(stSrcR2.copied + stSrcR2.unchanged, 40);
      const privAfterAllow = await readPrivacyDoc(stSrcArchive);
      assert.equal(
        privAfterAllow.items.length,
        stSrcR1.copied,
        'Only books written during the private run stay excluded after opting in on resume'
      );

      // 3. A privacy write failure records per-file errors and finishes with a report instead of aborting
      const failPrivArchive = path.join(tmpRoot, 'fail-priv-archive');
      await fsp.mkdir(failPrivArchive, { recursive: true });
      let brokePriv = false;
      const failPrivRep = await importObsidianVault(failPrivArchive, {
        vaultPath: stSrcVault,
        folders: [{ path: 'Sources', action: 'sources', allowAgents: false }],
        onProgress: (p) => {
          if (!brokePriv && p.done >= 1) {
            brokePriv = true;
            const pPath = path.join(failPrivArchive, 'privacy', 'exclusions.json');
            fs.rmSync(pPath, { force: true });
            fs.mkdirSync(pPath, { recursive: true });
          }
        },
      });
      assert.equal(brokePriv, true);
      assertAccounting(failPrivRep, 'privacy write failure report');
      assert.ok(failPrivRep.errors.length > 0, 'Second chunk failure must be reported in errors');
      assert.equal(failPrivRep.copied, 32, 'First chunk succeeded while second chunk failed closed without writing');
      assert.equal(failPrivRep.errors.length, 8, 'Remaining 8 files recorded as per-file errors');

      for (const d of [bArchive, dbArchive, stSrcArchive, failPrivArchive]) {
        closeNoteIndex(d);
        closeArchiveIndex(d);
      }
    });

    await check('group-1 #38 fixes: manual exclusion survives Stop rollback, /progress true during pre-flight validation, Studio recovers pending .reorg-plan.json, and failed chapter write omits notUnderstood', async () => {
      // 1a. Manual API exclusion set during an in-flight re-import (both across-chunk AND mid-chunk
      // after chunk pre-exclusion has already run) is NEVER removed by Stop rollback.
      const manArchive = path.join(tmpRoot, 'man-excl-archive');
      const manVault = path.join(tmpRoot, 'man-excl-vault');
      await fsp.mkdir(manArchive, { recursive: true });
      await fsp.mkdir(path.join(manVault, 'Sources'), { recursive: true });
      for (let i = 1; i <= 50; i++) {
        await fsp.writeFile(path.join(manVault, 'Sources', `doc-${String(i).padStart(2, '0')}.txt`), `Source text ${i} v1\n`, 'utf8');
      }
      // First import with allowAgents: true so all 50 works exist on disk and are NOT excluded
      const manR1 = await importObsidianVault(manArchive, {
        vaultPath: manVault,
        folders: [{ path: 'Sources', action: 'sources', allowAgents: true }],
      });
      assert.equal(manR1.copied, 50);
      // Modify all 50 sources so chunk 1 and chunk 2 need re-import
      for (let i = 1; i <= 50; i++) {
        await fsp.writeFile(path.join(manVault, 'Sources', `doc-${String(i).padStart(2, '0')}.txt`), `Source text ${i} v2\n`, 'utf8');
      }
      const targetWorkId = 'w-doc-50';
      let setManual = false;
      let stoppedMidChunk2 = false;
      const manR2 = await importObsidianVault(manArchive, {
        vaultPath: manVault,
        folders: [{ path: 'Sources', action: 'sources', allowAgents: false }],
        onProgress: (p) => {
          // While chunk 1 is running, manually exclude w-doc-50 (which is in chunk 2)
          if (!setManual && p.done >= 5) {
            setManual = true;
            setEntityAgentAccess(manArchive, [{ ref: targetWorkId, kind: 'work', label: 'doc-50', allowAgents: false }]).catch(() => {});
          }
          // Stop right as chunk 2 starts (before w-doc-50 is rewritten)
          if (!stoppedMidChunk2 && p.done >= 33) {
            stoppedMidChunk2 = true;
            stopObsidianImport(manArchive);
          }
        },
      });
      assert.equal(manR2.stopped, true);
      const privAfterManStop = await readPrivacyDoc(manArchive);
      assert.ok(
        privAfterManStop.items.some((x) => x.ref.toLowerCase() === targetWorkId),
        'Manual exclusion set during in-flight re-import must survive Stop rollback'
      );

      // 1b. Daybook mid-chunk manual exclusion + Stop (exercises entityExistsOnDisk for kind: 'memory'),
      // plus brand-new daybook Stop (verifies unwritten NEW daybook exclusions still roll back).
      const manDayArchive = path.join(tmpRoot, 'man-day-archive');
      const manDayVault = path.join(tmpRoot, 'man-day-vault');
      await fsp.mkdir(manDayArchive, { recursive: true });
      await fsp.mkdir(path.join(manDayVault, 'Days'), { recursive: true });
      for (let i = 1; i <= 20; i++) {
        await fsp.writeFile(
          path.join(manDayVault, 'Days', `2024-01-${String(i).padStart(2, '0')}.md`),
          `# Day ${i}\n\nInitial words ${i}.\n`,
          'utf8'
        );
      }
      const dayR1 = await importObsidianVault(manDayArchive, {
        vaultPath: manDayVault,
        folders: [{ path: 'Days', action: 'daybook', allowAgents: true }],
      });
      assert.equal(dayR1.copied, 20);
      for (let i = 1; i <= 20; i++) {
        await fsp.writeFile(
          path.join(manDayVault, 'Days', `2024-01-${String(i).padStart(2, '0')}.md`),
          `# Day ${i}\n\nUpdated words ${i}.\n`,
          'utf8'
        );
      }
      let dayManualStarted = false;
      let dayManualDone = false;
      let dayStopIssued = false;
      let dayManualPromise = Promise.resolve();
      const dayR2 = await importObsidianVault(manDayArchive, {
        vaultPath: manDayVault,
        folders: [{ path: 'Days', action: 'daybook', allowAgents: false }],
        onProgress: (p) => {
          // Inside chunk 1 (after chunk 1 pre-exclusion has already written all 20 refs):
          // manually exclude the 20th daybook entry and press Stop strictly AFTER that call resolves.
          if (!dayManualStarted && p.done >= 1) {
            dayManualStarted = true;
            dayManualPromise = setEntityAgentAccess(manDayArchive, [
              { ref: 'h-2024-01-20', kind: 'memory', label: 'Day 20', allowAgents: false },
            ]).then(() => {
              dayManualDone = true;
              if (!dayStopIssued) {
                dayStopIssued = true;
                stopObsidianImport(manDayArchive);
              }
            });
          } else if (dayManualDone && !dayStopIssued) {
            dayStopIssued = true;
            stopObsidianImport(manDayArchive);
          }
        },
      });
      await dayManualPromise;
      assert.equal(dayManualDone, true, 'Manual daybook exclusion must have completed before Stop');
      assert.equal(dayR2.stopped, true);
      assert.ok(dayR2.updated < 20, `Expected partial daybook stop, got updated=${dayR2.updated}`);
      const privAfterDayStop = await readPrivacyDoc(manDayArchive);
      assert.ok(
        privAfterDayStop.items.some((x) => x.ref.toLowerCase() === 'h-2024-01-20'),
        'Manual exclusion on an existing daybook entry set mid-chunk must survive Stop rollback'
      );

      // Inverse: brand-new daybook import stopped mid-chunk still rolls back unwritten NEW entries
      const newDayArchive = path.join(tmpRoot, 'new-day-stop-archive');
      await fsp.mkdir(newDayArchive, { recursive: true });
      let newDayStopped = false;
      const newDayRep = await importObsidianVault(newDayArchive, {
        vaultPath: manDayVault,
        folders: [{ path: 'Days', action: 'daybook', allowAgents: false }],
        onProgress: (p) => {
          if (!newDayStopped && p.done >= 1) {
            newDayStopped = true;
            stopObsidianImport(newDayArchive);
          }
        },
      });
      assert.equal(newDayRep.stopped, true);
      assert.ok(newDayRep.copied >= 1 && newDayRep.copied < 20);
      const privAfterNewDayStop = await readPrivacyDoc(newDayArchive);
      assert.equal(
        privAfterNewDayStop.items.length,
        newDayRep.copied,
        'Unwritten brand-new daybook entries must still have their pre-allocated exclusions rolled back on Stop'
      );
      assert.ok(
        !privAfterNewDayStop.items.some((x) => x.ref.toLowerCase() === 'h-2024-01-20'),
        'Unwritten brand-new h-2024-01-20 must not remain excluded after Stop'
      );

      // 2. getObsidianImportProgress reports running: true while a pending validation token is registered
      const valTok = registerPendingObsidianImport(manArchive);
      try {
        const pDuringVal = getObsidianImportProgress(manArchive);
        assert.equal(pDuringVal.running, true, 'Progress must report running: true during pre-flight validation');
      } finally {
        releasePendingObsidianImport(manArchive, valTok);
      }
      assert.equal(getObsidianImportProgress(manArchive).running, false);

      // 3. Opening Studio (getDraft) after an interrupted mid-reorg kill recovers .reorg-plan.json immediately
      //    and keeps phase='done' so the next Obsidian import still updates its vault manifest pointers.
      const studioArchive = path.join(tmpRoot, 'studio-reorg-archive');
      const studioVault = path.join(tmpRoot, 'studio-reorg-vault');
      await fsp.mkdir(studioArchive, { recursive: true });
      await fsp.mkdir(path.join(studioVault, 'Book'), { recursive: true });
      await fsp.writeFile(path.join(studioVault, 'Book', '01 One.md'), '# One\n\nAlpha words.\n', 'utf8');
      await fsp.writeFile(path.join(studioVault, 'Book', '02 Two.md'), '# Two\n\nBeta words.\n', 'utf8');
      await importObsidianVault(studioArchive, {
        vaultPath: studioVault,
        folders: [{ path: 'Book', action: 'manuscript' }],
      });
      const sMsDir = path.join(studioArchive, 'manuscripts', 'ms-book');
      await fsp.rename(path.join(sMsDir, '02-two.md'), path.join(sMsDir, '.reorg-studio.md.tmp'));
      await fsp.writeFile(
        path.join(sMsDir, '.reorg-plan.json'),
        JSON.stringify({
          reorgId: 'reorg-studio-1',
          msId: 'ms-book',
          phase: 'phase-b',
          renames: [{ oldFile: '02-two.md', tmpFile: '.reorg-studio.md.tmp', newFile: '02-two-renamed.md', newId: 'ms-book/02', newN: 2, relPath: 'Book/02 Two.md' }],
        }),
        'utf8'
      );
      const draftRes = await getDraft(studioArchive, 'ms-book');
      assert.ok(
        draftRes.manuscript.chapters.some((c) => c.file === '02-two-renamed.md'),
        `Studio getDraft must recover renamed chapter immediately: ${JSON.stringify(draftRes.manuscript.chapters)}`
      );
      assert.ok(
        draftRes.texts['02']?.text?.includes('Beta words.'),
        'Studio getDraft must read recovered chapter text'
      );
      const planAfterStudio = JSON.parse(await fsp.readFile(path.join(sMsDir, '.reorg-plan.json'), 'utf8'));
      assert.equal(planAfterStudio.phase, 'done', 'Plan stays at phase=done for next Obsidian import manifest sync');

      // 4. Failed manuscript chapter write must not add its notUnderstood entries to the report
      const failChVault = path.join(tmpRoot, 'fail-ch-vault');
      const failChArchive = path.join(tmpRoot, 'fail-ch-archive');
      await fsp.mkdir(path.join(failChVault, 'Novel'), { recursive: true });
      await fsp.mkdir(failChArchive, { recursive: true });
      await fsp.writeFile(path.join(failChVault, 'Novel', '01 Broken.md'), '# Broken\n\n```dataview\nLIST\n```\n', 'utf8');
      const origRename = fsp.rename;
      fsp.rename = async function patchedRename(src, dst, ...rest) {
        if (typeof dst === 'string' && dst.endsWith('01-broken.md')) {
          throw Object.assign(new Error('Simulated disk I/O error'), { code: 'EIO' });
        }
        return origRename.call(this, src, dst, ...rest);
      };
      let failChRep;
      try {
        failChRep = await importObsidianVault(failChArchive, {
          vaultPath: failChVault,
          folders: [{ path: 'Novel', action: 'manuscript' }],
        });
      } finally {
        fsp.rename = origRename;
      }
      assert.equal(failChRep.errors.length, 1, 'Expected chapter write error on EIO');
      assert.equal(failChRep.notUnderstood.length, 0, 'Failed chapter write must not leave notUnderstood entries');

      for (const d of [manArchive, manDayArchive, newDayArchive, studioArchive, failChArchive]) {
        closeNoteIndex(d);
        closeArchiveIndex(d);
      }
    });

    await check('a book in part folders: its own name, its parts in order, and links to its chapters are not broken', async () => {
      const vault = path.join(tmpRoot, 'parts-vault'), archive = path.join(tmpRoot, 'parts-archive');
      const put = async (rel, words) => { const file = path.join(vault, ...rel.split('/')); await fsp.mkdir(path.dirname(file), { recursive: true }); await fsp.writeFile(file, words); };
      // Numbers that begin again in each part, and parts named in words, which the alphabet would put One, Three, Two.
      for (const [part, names] of [['Part One - Frost', ['Lamps', 'Salt']], ['Part Two - Flood', ['Water', 'Boats']], ['Part Three - Thaw', ['Mud', 'Home']]])
        for (const [i, name] of names.entries()) await put(`The Glass Year/Draft 2/${part}/0${i + 1} ${name}.md`, `${name} came.\n`);
      await put('Plans/Arc.md', 'She leaves in [[01 Water]] and returns in [[02 Home#^end|the end]]. [[Nobody]]\n');

      const report = await importObsidianVault(archive, { vaultPath: vault, folders: [{ path: 'The Glass Year/Draft 2', action: 'manuscript' }] });
      const meta = JSON.parse(await fsp.readFile(path.join(archive, 'manuscripts', report.manuscripts[0].id, 'manuscript.json'), 'utf8'));
      assert.equal(meta.title, 'The Glass Year');
      assert.deepEqual(meta.parts, [{ n: 1, title: 'Frost' }, { n: 2, title: 'Flood' }, { n: 3, title: 'Thaw' }]);
      assert.deepEqual(meta.chapters.map((c) => `${c.part} ${c.title}`), ['1 Lamps', '1 Salt', '2 Water', '2 Boats', '3 Mud', '3 Home']);
      assert.deepEqual(report.unresolved.map((u) => u.link), ['[[Nobody]]'], 'only the link to nothing is broken');

      // A chapter written later stands in the part its folder is, and the parts stay as you left them.
      meta.parts[1].title = 'Flood';
      await put('The Glass Year/Draft 2/Part Two - Flood/03 Silt.md', 'Silt.\n');
      await importObsidianVault(archive, { vaultPath: vault, folders: [{ path: 'The Glass Year/Draft 2', action: 'manuscript' }] });
      const again = JSON.parse(await fsp.readFile(path.join(archive, 'manuscripts', report.manuscripts[0].id, 'manuscript.json'), 'utf8'));
      assert.deepEqual(again.chapters.map((c) => `${c.part} ${c.title}`), ['1 Lamps', '1 Salt', '2 Water', '2 Boats', '2 Silt', '3 Mud', '3 Home']);
      closeNoteIndex(archive);
      closeArchiveIndex(archive);
    });

    for (const [name, folders, titles] of [['numbers alone', ['Part I', 'Part II', 'Part III'], ['', '', '']], ['one name for two', ['Part 1 - Frost', 'Part 2 - Frost', 'Part 3'], ['Frost', 'Frost', '']]])
      await check('parts with ' + name + ': every chapter stands in the part of its folder, and a prologue and an epilogue round them', async () => {
        const vault = path.join(tmpRoot, folders[1] + '-vault'), archive = path.join(tmpRoot, folders[1] + '-archive'), folder = [{ path: 'Novel', action: 'manuscript' }];
        const put = async (rel, words) => { const file = path.join(vault, ...rel.split('/')); await fsp.mkdir(path.dirname(file), { recursive: true }); await fsp.writeFile(file, words); };
        for (const [part, names] of [[0, ['Lamps', 'Salt']], [1, ['Water']], [2, ['Mud']]]) for (const [i, name] of names.entries()) await put(`Novel/${folders[part]}/0${i + 1} ${name}.md`, `${name} came.\n`);
        await put('Novel/Epilogue.md', 'After.\n'); await put('Novel/Prologue.md', 'Before.\n');
        const report = await importObsidianVault(archive, { vaultPath: vault, folders: folder });
        const read = async () => JSON.parse(await fsp.readFile(path.join(archive, 'manuscripts', report.manuscripts[0].id, 'manuscript.json'), 'utf8')), called = (m) => m.chapters.map((c) => `${c.part} ${c.title}`);
        const meta = await read();
        assert.deepEqual(meta.parts, titles.map((title, i) => ({ n: i + 1, title })));
        assert.deepEqual(called(meta), ['null Prologue', '1 Lamps', '1 Salt', '2 Water', '3 Mud', '3 Epilogue']);
        await put(`Novel/${folders[1]}/02 Boats.md`, 'Boats came.\n');
        await importObsidianVault(archive, { vaultPath: vault, folders: folder });
        assert.deepEqual(called(await read()), ['null Prologue', '1 Lamps', '1 Salt', '2 Water', '2 Boats', '3 Mud', '3 Epilogue']);
        closeNoteIndex(archive);
        closeArchiveIndex(archive);
      });
  } finally {
    if (srv) await srv.close().catch(() => {});
    closeNoteIndex(archiveDir);
    closeNoteIndex(httpArchiveDir);
    closeArchiveIndex(archiveDir);
    closeArchiveIndex(httpArchiveDir);
    await fsp.rm(tmpRoot, { recursive: true, force: true }).catch(() => {});
  }

  if (failed > 0) {
    console.error(`\n${failed} check(s) failed.`);
    process.exit(1);
  }
  console.log('\nAll obsidian-import checks passed.');
}

run().catch((err) => {
  console.error(err);
  process.exit(1);
});
