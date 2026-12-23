import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { startServer } from '../server/index.mjs';
import {
  parseReaderDate,
  parseKindleClippings,
  parseKindleHtml,
  parseReadwiseCsv,
  importHighlightsBuffer,
  importHighlightsFile,
  listWaitingHighlights,
  reconcileWaitingHighlights,
  trashWaitingHighlight,
  restoreWaitingHighlight,
} from '../server/import/highlights.mjs';
import { importBuffer } from '../server/import/index.mjs';
import { closeImportQueue } from '../server/import/queue.mjs';
import { startRealServer, launchBrowser, authenticateContext } from './ui-harness.mjs';

let passed = 0;
let failed = 0;

async function test(name, fn) {
  try {
    await fn();
    console.log(`PASS ${name}`);
    passed++;
  } catch (err) {
    console.error(`FAIL ${name}: ${err && err.stack ? err.stack : err}`);
    failed++;
  }
}

async function makeTempDir(prefix = 'alex-hl-') {
  return fs.mkdtemp(path.join(os.tmpdir(), prefix));
}

function makeBookMarkdown({ title, author, chapters }) {
  const parts = [`---\ntitle: ${title}\nauthor: ${author}\n---\n`];
  for (const ch of chapters) {
    parts.push(`# ${ch.title}\n\n${ch.body}\n`);
  }
  return Buffer.from(parts.join('\n'), 'utf8');
}

function buildSyntheticKoboDb(dbPath, { wal = false } = {}) {
  const db = new DatabaseSync(dbPath);
  if (wal) db.exec('PRAGMA journal_mode = WAL');
  db.exec(`
    CREATE TABLE content (
      ContentID TEXT PRIMARY KEY,
      BookID TEXT,
      ContentType TEXT,
      Title TEXT,
      BookTitle TEXT,
      Attribution TEXT
    );
    CREATE TABLE Bookmark (
      BookmarkID TEXT PRIMARY KEY,
      VolumeID TEXT,
      ContentID TEXT,
      StartContainerPath TEXT,
      Text TEXT,
      Annotation TEXT,
      DateCreated TEXT,
      DateModified TEXT,
      Type TEXT,
      Hidden TEXT
    );
  `);

  db.prepare(
    'INSERT INTO content (ContentID, BookID, ContentType, Title, BookTitle, Attribution) VALUES (?, ?, ?, ?, ?, ?)'
  ).run(
    'file:///mnt/onboard/Harbour_Light.epub',
    null,
    '6',
    'Harbour Light',
    null,
    'Clara Fenwick'
  );
  db.prepare(
    'INSERT INTO content (ContentID, BookID, ContentType, Title, BookTitle, Attribution) VALUES (?, ?, ?, ?, ?, ?)'
  ).run(
    'file:///mnt/onboard/Salt_Atlas.epub',
    null,
    '6',
    'The Salt Atlas',
    null,
    'Owen Marsh'
  );

  // Valid highlight + note on Harbour Light
  db.prepare(
    'INSERT INTO Bookmark VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)'
  ).run(
    'bm-1',
    'file:///mnt/onboard/Harbour_Light.epub',
    'file:///mnt/onboard/Harbour_Light.epub#ch1',
    'span#kobo.1.1',
    'Lanterns along the breakwater answered the bell before dawn.',
    'Notice how light replaces sound here.',
    '2024-06-18T08:15:00Z',
    '2024-06-18T08:16:00Z',
    'note',
    'false'
  );

  // Hidden/deleted highlight that must be skipped
  db.prepare(
    'INSERT INTO Bookmark VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)'
  ).run(
    'bm-hidden',
    'file:///mnt/onboard/Harbour_Light.epub',
    'file:///mnt/onboard/Harbour_Light.epub#ch1',
    'span#kobo.1.2',
    'Deleted highlight text that must never appear.',
    '',
    '2024-06-18T08:17:00Z',
    '2024-06-18T08:17:00Z',
    'highlight',
    'true'
  );

  // Waiting highlight for a book not yet in the library
  db.prepare(
    'INSERT INTO Bookmark VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)'
  ).run(
    'bm-wait',
    'file:///mnt/onboard/Salt_Atlas.epub',
    'file:///mnt/onboard/Salt_Atlas.epub#ch2',
    'span#kobo.2.1',
    'Tide tables are only honest when the wind drops to nothing.',
    'Check against harbour records.',
    '2024-07-02T19:00:00Z',
    '2024-07-02T19:00:00Z',
    'note',
    'false'
  );

  db.close();
}

async function readNotesForWork(archiveDir, workId) {
  const p = path.join(archiveDir, 'notes', `${workId}.jsonl`);
  try {
    const raw = await fs.readFile(p, 'utf8');
    return raw
      .trim()
      .split('\n')
      .filter(Boolean)
      .map((l) => JSON.parse(l));
  } catch (err) {
    if (err && err.code === 'ENOENT') return [];
    throw err;
  }
}

async function main() {
  const cleanupDirs = [];
  try {
    // 1. Multi-language Kindle date parsing
    await test('parses Kindle and Readwise dates across languages and formats', async () => {
      assert.equal(parseReaderDate('Added on Friday, March 15, 2024 9:14:22 AM'), '2024-03-15');
      assert.equal(parseReaderDate('Added on Friday, 15 March 2024 09:14:22'), '2024-03-15');
      assert.equal(parseReaderDate('Hinzugefügt am Freitag, 15. März 2024 09:14:22'), '2024-03-15');
      assert.equal(parseReaderDate('Ajouté le jeudi 8 févr. 2024 18:02:11'), '2024-02-08');
      assert.equal(parseReaderDate('Añadido el viernes, 15 de marzo de 2024 9:14:22'), '2024-03-15');
      assert.equal(parseReaderDate('Aggiunto in data lunedì 22 lug 2024 21:00:00'), '2024-07-22');
      assert.equal(parseReaderDate('Adicionado: sexta-feira, 15 de março de 2024 09:14:22'), '2024-03-15');
      assert.equal(parseReaderDate('作成日: 2024年3月15日金曜日 9:14:22'), '2024-03-15');
      assert.equal(parseReaderDate('添加于 2024年3月15日星期五 上午9:14:22'), '2024-03-15');
      assert.equal(parseReaderDate('2024년 3월 15일 금요일 오전 9:14:22'), '2024-03-15');
      assert.equal(parseReaderDate('Добавлено: пятница, 15 марта 2024 г. 09:14:22'), '2024-03-15');
      assert.equal(parseReaderDate('2024-03-15T14:22:10+00:00'), '2024-03-15');
      assert.equal(parseReaderDate('15 Mart 2024'), '2024-03-15');
      assert.equal(parseReaderDate('15 mei 2024'), '2024-05-15');
      // Verify all 12 months in Turkish and Dutch
      const trMonths = ['Ocak', 'Şubat', 'Mart', 'Nisan', 'Mayıs', 'Haziran', 'Temmuz', 'Ağustos', 'Eylül', 'Ekim', 'Kasım', 'Aralık'];
      const nlMonths = ['januari', 'februari', 'maart', 'april', 'mei', 'juni', 'juli', 'augustus', 'september', 'oktober', 'november', 'december'];
      for (let m = 0; m < 12; m++) {
        const expected = `2024-${String(m + 1).padStart(2, '0')}-15`;
        assert.equal(parseReaderDate(`15 ${trMonths[m]} 2024`), expected, `Turkish month ${trMonths[m]}`);
        assert.equal(parseReaderDate(`15 ${nlMonths[m]} 2024`), expected, `Dutch month ${nlMonths[m]}`);
      }
      assert.equal(parseReaderDate('not a date at all'), null);
    });

    // 1b. Exact note pairing (note listed before its highlight) & Portuguese/Russian/Polish/Turkish location pairing
    await test('pairs note listed before its highlight by exact containment and pairs pt/ru/pl/tr locations without page numbers', async () => {
      const ordered = [
        'Harbour Light (Clara Fenwick)',
        '- Your Highlight on Location 100-101 | Added on Friday, March 15, 2024 9:00:00 AM',
        '',
        'Passage A about the harbour.',
        '==========',
        'Harbour Light (Clara Fenwick)',
        '- Your Note on Location 104 | Added on Friday, March 15, 2024 9:01:00 AM',
        '',
        'My note about the gulls.',
        '==========',
        'Harbour Light (Clara Fenwick)',
        '- Your Highlight on Location 103-104 | Added on Friday, March 15, 2024 9:01:05 AM',
        '',
        'Passage B about the gulls.',
        '==========',
      ].join('\n');
      const items = parseKindleClippings(ordered);
      assert.equal(items.length, 2);
      assert.equal(items[0].quote, 'Passage A about the harbour.');
      assert.equal(items[0].note, '');
      assert.equal(items[1].quote, 'Passage B about the gulls.');
      assert.equal(items[1].note, 'My note about the gulls.');

      const multiLang = [
        'Book PT (A)',
        '- Seu destaque na posição 100-102 | Adicionado: sexta-feira, 15 de março de 2024 9:00:00',
        '',
        'Texto PT',
        '==========',
        'Book PT (A)',
        '- Sua nota na posição 102 | Adicionado: sexta-feira, 15 de março de 2024 9:01:00',
        '',
        'Nota PT',
        '==========',
        'Book RU (B)',
        '– Ваш выделенный отрывок в месте 100–102 | Добавлено: пятница, 15 марта 2024 г. 9:00:00',
        '',
        'Текст RU',
        '==========',
        'Book RU (B)',
        '– Ваша заметка в месте 102 | Добавлено: пятница, 15 марта 2024 г. 9:01:00',
        '',
        'Заметка RU',
        '==========',
        'Book PL (C)',
        '- Twoje zaznaczenie (położenie 100-102) | Dodano: piątek, 15 marca 2024 9:00:00',
        '',
        'Tekst PL',
        '==========',
        'Book PL (C)',
        '- Twoja notatka (położenie 102) | Dodano: piątek, 15 marca 2024 9:01:00',
        '',
        'Notatka PL',
        '==========',
        'Book TR (D)',
        '- 100-102 konumundaki vurgunuz | 15 Mart 2024 9:00:00',
        '',
        'Metin TR',
        '==========',
        'Book TR (D)',
        '- 102 konumundaki notunuz | 15 Mart 2024 9:01:00',
        '',
        'Not TR',
        '==========',
      ].join('\n');
      const ml = parseKindleClippings(multiLang);
      assert.equal(ml.length, 4, 'every language pairs note onto its highlight without orphans');
      assert.equal(ml[0].note, 'Nota PT');
      assert.equal(ml[1].note, 'Заметка RU');
      assert.equal(ml[2].note, 'Notatka PL');
      assert.equal(ml[3].note, 'Not TR');
      assert.equal(ml[3].date, '2024-03-15');
    });

    // 2. Kindle My Clippings.txt parser (multilingual, note pairing, re-highlight collapse, bookmarks/limit skipped)
    await test('parses multilingual Kindle My Clippings.txt, pairs notes, collapses re-highlights, skips bookmarks and clip limits', async () => {
      const clippings = [
        '\uFEFFHarbour Light (Fenwick, Clara)',
        '- Your Highlight on page 12 | Location 99910-99915 | Added on Friday, March 15, 2024 9:14:22 AM',
        '',
        'Lanterns along the breakwater',
        '==========',
        '\uFEFFHarbour Light (Fenwick, Clara)',
        '- Your Highlight on page 12 | Location 99910-99918 | Added on Friday, March 15, 2024 9:14:40 AM',
        '',
        'Lanterns along the breakwater answered the bell before dawn.',
        '==========',
        'Harbour Light (Fenwick, Clara)',
        '- Your Note on page 12 | Location 99918 | Added on Friday, March 15, 2024 9:15:01 AM',
        '',
        'Keep this opening image.',
        '==========',
        'Harbour Light (Fenwick, Clara)',
        '- Your Bookmark on page 14 | Location 210 | Added on Friday, March 15, 2024 9:16:00 AM',
        '',
        '',
        '==========',
        'Harbour Light (Fenwick, Clara)',
        '- Ihre Markierung auf Seite 18 | bei Position 240-245 | Hinzugefügt am Samstag, 16. März 2024 10:00:00',
        '',
        'Salt crusted the iron rings where the ferry tied up.',
        '==========',
        'Harbour Light (Fenwick, Clara)',
        '- 18ページ|位置No. 245のメモ |作成日: 2024年3月16日土曜日 10:01:00',
        '',
        'Ferries ran twice a day.',
        '==========',
        'Harbour Light (Fenwick, Clara)',
        '- Votre surlignement sur la page 19 | emplacement 300-305 | Ajouté le jeudi 8 févr. 2024 18:02:11',
        '',
        '<You have reached the clipping limit for this item>',
        '==========',
        'Winter Almanac (Expanded Edition) (Gale, Martin)',
        '- Tu subrayado en la página 4 | posición 42-48 | Añadido el viernes, 15 de marzo de 2024 9:14:22',
        '',
        'Frost settled first along the north stone wall.',
        '==========',
      ].join('\r\n');

      const items = parseKindleClippings(clippings);
      assert.equal(items.length, 3, 'should keep 3 items (collapsed re-highlight, German+Japanese note pair, Spanish waiting)');
      assert.equal(items[0].bookTitle, 'Harbour Light');
      assert.equal(items[0].bookAuthor, 'Fenwick, Clara');
      assert.equal(items[0].quote, 'Lanterns along the breakwater answered the bell before dawn.');
      assert.equal(items[0].note, 'Keep this opening image.');
      assert.equal(items[0].date, '2024-03-15');

      assert.equal(items[1].quote, 'Salt crusted the iron rings where the ferry tied up.');
      assert.equal(items[1].note, 'Ferries ran twice a day.');
      assert.equal(items[1].date, '2024-03-16');

      assert.equal(items[2].bookTitle, 'Winter Almanac (Expanded Edition)');
      assert.equal(items[2].bookAuthor, 'Gale, Martin');
      assert.equal(items[2].date, '2024-03-15');
    });

    // 3. Word-based placement (ignoring bogus location numbers), waiting highlights, auto-placement when book arrives, and idempotency
    await test('places highlights strictly by words, keeps waiting ones, auto-places when book arrives, and never duplicates on re-import', async () => {
      const archiveDir = await makeTempDir('alex-hl-arch-');
      cleanupDirs.push(archiveDir);

      // Import Harbour Light ONLY (Winter Almanac is NOT in library yet)
      const book1 = makeBookMarkdown({
        title: 'Harbour Light',
        author: 'Clara Fenwick',
        chapters: [
          {
            title: 'Chapter 1',
            body: 'The bay slept under mist. Lanterns along the breakwater answered the bell before dawn. No boat stirred.\n\nLater at noon, salt crusted the iron rings where the ferry tied up — even in calm weather.',
          },
          {
            title: 'Chapter 2',
            body: 'Evening brought a bright “harbour glow” across the stone pier.\n\nA second paragraph continued the harbour watch until midnight.',
          },
        ],
      });
      const res1 = await importBuffer(archiveDir, book1, 'harbour-light.md');
      const workId1 = res1.work.id;

      // Clippings with intentionally wrong location numbers (999999) + straight quotes vs curly quotes + multi-paragraph + waiting book
      const clippingsBuf = Buffer.from(
        [
          'Harbour Light (Fenwick, Clara)',
          '- Your Highlight on page 999 | Location 999990-999999 | Added on Friday, March 15, 2024 9:14:22 AM',
          '',
          'Lanterns along the breakwater answered the bell before dawn.',
          '==========',
          'Harbour Light (Fenwick, Clara)',
          '- Your Note on page 999 | Location 999999 | Added on Friday, March 15, 2024 9:15:00 AM',
          '',
          'Exact user note — never altered.',
          '==========',
          'Harbour Light (Fenwick, Clara)',
          '- Your Highlight on page 2 | Location 20-25 | Added on Saturday, March 16, 2024 10:00:00 AM',
          '',
          'Evening brought a bright "harbour glow" across the stone pier.',
          '==========',
          'Winter Almanac (Martin Gale)',
          '- Your Highlight on page 4 | Location 42-48 | Added on Sunday, March 17, 2024 11:00:00 AM',
          '',
          'Frost settled first along the north stone wall before sunrise.',
          '==========',
        ].join('\n'),
        'utf8'
      );

      const imp1 = await importHighlightsBuffer(archiveDir, clippingsBuf, 'My Clippings.txt');
      assert.equal(imp1.placed, 2);
      assert.equal(imp1.waiting, 1);
      assert.equal(imp1.duplicates, 0);
      assert.deepEqual(imp1.works, [workId1]);

      // Verify exact UTF-16 offsets in the chapters!
      const notes1 = await readNotesForWork(archiveDir, workId1);
      assert.equal(notes1.length, 2);
      const ch1 = JSON.parse(await fs.readFile(path.join(archiveDir, 'books', workId1, 'text', '001.json'), 'utf8'));
      const ch2 = JSON.parse(await fs.readFile(path.join(archiveDir, 'books', workId1, 'text', '002.json'), 'utf8'));
      const n0 = notes1[0];
      assert.equal(n0.textId, ch1.id);
      assert.equal(n0.note, 'Exact user note — never altered.');
      assert.equal(ch1.blocks[0].text.slice(n0.start, n0.end), n0.quote);

      const n1 = notes1[1];
      assert.equal(n1.textId, ch2.id);
      // Curly quotes in book matched by straight quotes in highlight, stored with book's exact substring so Reader highlights cleanly
      assert.equal(ch2.blocks[0].text.slice(n1.start, n1.end), n1.quote);
      assert.ok(n1.quote.includes('“harbour glow”'));

      // Check waiting list grouped by book
      const waitBefore = await listWaitingHighlights(archiveDir);
      assert.equal(waitBefore.total, 1);
      assert.equal(waitBefore.books.length, 1);
      assert.equal(waitBefore.books[0].title, 'Winter Almanac');
      assert.equal(waitBefore.books[0].author, 'Martin Gale');
      assert.equal(waitBefore.books[0].items.length, 1);

      // Re-importing the exact same file adds NOTHING twice
      const imp2 = await importHighlightsBuffer(archiveDir, clippingsBuf, 'My Clippings.txt');
      assert.equal(imp2.placed, 0);
      assert.equal(imp2.waiting, 0);
      assert.equal(imp2.duplicates, 3);
      assert.equal((await readNotesForWork(archiveDir, workId1)).length, 2);
      assert.equal((await listWaitingHighlights(archiveDir)).total, 1);

      // Now import Winter Almanac -> waiting highlight auto-places into it!
      const book2 = makeBookMarkdown({
        title: 'Winter Almanac',
        author: 'Martin Gale',
        chapters: [
          {
            title: 'January',
            body: 'The meadow lay quiet. Frost settled first along the north stone wall before sunrise. Smoke rose straight.',
          },
        ],
      });
      const res2 = await importBuffer(archiveDir, book2, 'winter-almanac.md');
      const workId2 = res2.work.id;

      const waitAfter = await listWaitingHighlights(archiveDir);
      assert.equal(waitAfter.total, 0);
      assert.equal(waitAfter.books.length, 0);

      // Plain text containing `==========` dividers without Kindle metadata must still import as a book, not clippings
      const plainTxt = Buffer.from('A Short Treatise\n==========\n\nThis is an ordinary text book with a decorative rule.\n', 'utf8');
      const plainRes = await importBuffer(archiveDir, plainTxt, 'treatise.txt');
      assert.equal(plainRes.kind, undefined, 'plain text with ========== divider imports as a book');
      assert.ok(plainRes.work && plainRes.work.id);

      // Markdown with setext heading (`==========`) and list item containing `|` must import as Markdown, NEVER as Kindle clippings
      const mdSetext = Buffer.from('Field Notes\n==========\n\n- Chapter one | monday\n\nToward the sea the war was quiet.\n', 'utf8');
      const mdSetextRes = await importBuffer(archiveDir, mdSetext, 'field-notes.md');
      assert.equal(mdSetextRes.kind, undefined, 'Markdown with setext heading imports as a book');
      assert.ok(mdSetextRes.work && mdSetextRes.work.id);

      // Short highlight "war" must match the whole word "war", not "war" inside "toward"
      const shortClip = Buffer.from(
        'Field Notes\n- Your Highlight on Location 10 | Added on Friday, March 15, 2024 9:00:00 AM\n\nwar\n==========\n',
        'utf8'
      );
      const shortImp = await importHighlightsBuffer(archiveDir, shortClip, 'short.txt');
      assert.equal(shortImp.placed, 1);
      const shortNotes = await readNotesForWork(archiveDir, mdSetextRes.work.id);
      assert.equal(shortNotes.length, 1);
      const mdCh = JSON.parse(await fs.readFile(path.join(archiveDir, 'books', mdSetextRes.work.id, 'text', '001.json'), 'utf8'));
      const matchedBlock = mdCh.blocks.find((b) => b.id === shortNotes[0].target);
      assert.equal(matchedBlock.text.slice(shortNotes[0].start, shortNotes[0].end), 'war');
      assert.ok(shortNotes[0].start > matchedBlock.text.indexOf('Toward') + 6, 'placed on whole word war, not inside Toward');

      const notes2 = await readNotesForWork(archiveDir, workId2);
      assert.equal(notes2.length, 1);
      assert.equal(notes2[0].quote, 'Frost settled first along the north stone wall before sunrise.');

      // Re-importing the exact same file a THIRD time after auto-placement STILL adds nothing!
      const imp3 = await importHighlightsBuffer(archiveDir, clippingsBuf, 'My Clippings.txt');
      assert.equal(imp3.placed, 0);
      assert.equal(imp3.waiting, 0);
      assert.equal(imp3.duplicates, 3);
      assert.equal((await readNotesForWork(archiveDir, workId2)).length, 1);
    });

    // 4. Kindle HTML notebook export + manual reconcile { key, workId } when titles differ completely
    await test('imports Kindle HTML notebook export and supports manual reconcile { key, workId } when titles differ', async () => {
      const archiveDir = await makeTempDir('alex-hl-html-');
      cleanupDirs.push(archiveDir);

      // Book has a completely different title than the Kindle export
      const book = makeBookMarkdown({
        title: 'Collected Essays of the North',
        author: 'Eleanor Finch',
        chapters: [
          {
            title: 'On Glass',
            body: 'Old panes ripple like water held still in a wooden frame.',
          },
        ],
      });
      const { work } = await importBuffer(archiveDir, book, 'essays.md');

      const kindleHtml = `<!DOCTYPE html>
<html><body>
  <div class="notebookFor">Notebook Export</div>
  <div class="bookTitle">Unrelated Kindle Edition Title</div>
  <div class="authors">Someone Else</div>
  <h3 class="sectionHeading">On Glass</h3>
  <div class="noteHeading">Highlight (yellow) - Page 7 · Location 88</div>
  <div class="noteText">Old panes ripple like water held still</div>
  <div class="noteHeading">Note - Page 7 · Location 88</div>
  <div class="noteText">Lovely metaphor for memory.</div>
  <div class="noteHeading">Bookmark - Page 9 · Location 112</div>
  <div class="noteText"></div>
</body></html>`;

      const parsed = parseKindleHtml(kindleHtml);
      assert.equal(parsed.length, 1);
      assert.equal(parsed[0].note, 'Lovely metaphor for memory.');

      // Short quote (< 6 words? Wait: 7 words -> let's also verify exact title mismatch behaviour with a 4-word quote!)
      const kindleHtmlShort = kindleHtml.replace(
        'Old panes ripple like water held still',
        'Old panes ripple like'
      );
      const imp = await importHighlightsBuffer(archiveDir, Buffer.from(kindleHtmlShort, 'utf8'), 'notebook.html');
      assert.equal(imp.placed, 0);
      assert.equal(imp.waiting, 1);

      const waiting = await listWaitingHighlights(archiveDir);
      assert.equal(waiting.books.length, 1);
      assert.equal(waiting.books[0].title, 'Unrelated Kindle Edition Title');
      const groupKey = waiting.books[0].key;

      // Trying a wrong book by hand that matches 0 passages must NOT remember that wrong book on waiting rows!
      const wrongBook = makeBookMarkdown({
        title: 'Completely Different Novel',
        author: 'Other Person',
        chapters: [{ title: 'Chapter 1', body: 'Nothing in common with those glass panes at all.' }],
      });
      const { work: wrongWork } = await importBuffer(archiveDir, wrongBook, 'wrong.md');
      const wrongRec = await reconcileWaitingHighlights(archiveDir, { key: groupKey, workId: wrongWork.id });
      assert.equal(wrongRec.placed, 0);
      const waitAfterWrong = await listWaitingHighlights(archiveDir);
      assert.equal(waitAfterWrong.books[0].matchedWorkId, null, 'wrong manual reconcile must not save matchedWorkId');
      assert.equal(waitAfterWrong.books[0].items[0].reason, 'book-not-in-library');

      // Person says: "these belong to this book of mine"
      const rec = await reconcileWaitingHighlights(archiveDir, { key: groupKey, workId: work.id });
      assert.equal(rec.placed, 1);
      assert.equal(rec.remaining, 0);

      const notes = await readNotesForWork(archiveDir, work.id);
      assert.equal(notes.length, 1);
      assert.equal(notes[0].quote, 'Old panes ripple like');
      assert.equal(notes[0].note, 'Lovely metaphor for memory.');
    });

    // 4b. Speed & non-blocking check: 200 absent-book highlights against multi-book library must finish quickly without stalling the event loop
    await test('imports 200 absent-book highlights against multi-chapter books quickly without freezing the event loop', async () => {
      const archiveDir = await makeTempDir('alex-hl-perf-');
      cleanupDirs.push(archiveDir);

      // Import 3 real starter EPUBs (including Walden and Moby-Dick or Frankenstein) so the library has real multi-chapter text
      const starterDir = path.resolve(path.dirname(new URL(import.meta.url).pathname.replace(/^\/([A-Za-z]:)/, '$1')), '..', 'starter-library');
      for (const name of ['walden.epub', 'moby-dick.epub', 'frankenstein.epub']) {
        const buf = await fs.readFile(path.join(starterDir, name));
        await importBuffer(archiveDir, buf, name);
      }

      const chunks = [];
      for (let i = 1; i <= 200; i++) {
        chunks.push(
          'Middlemarch (George Eliot)',
          `- Your Highlight on page ${i} | Location ${i * 10}-${i * 10 + 5} | Added on Friday, March 15, 2024 9:14:22 AM`,
          '',
          `Dorothea Brooke contemplated provincial architecture and unbuilt cottages number ${i} in quiet contemplation.`,
          '=========='
        );
      }
      const clipBuf = Buffer.from(chunks.join('\n'), 'utf8');

      let maxGapMs = 0;
      let lastTick = performance.now();
      const timer = setInterval(() => {
        const now = performance.now();
        const gap = now - lastTick;
        if (gap > maxGapMs) maxGapMs = gap;
        lastTick = now;
      }, 20);

      const t0 = performance.now();
      const res = await importHighlightsBuffer(archiveDir, clipBuf, 'My Clippings.txt');
      const elapsedMs = performance.now() - t0;
      clearInterval(timer);

      assert.equal(res.placed, 0);
      assert.equal(res.waiting, 200);
      assert.ok(elapsedMs < 8000, `200 absent-book highlights took ${Math.round(elapsedMs)}ms (expected < 8000ms)`);
      assert.ok(maxGapMs < 400, `event loop stalled for ${Math.round(maxGapMs)}ms (expected < 400ms)`);
      console.log(`  perf: 200 absent-book highlights across 3 books in ${Math.round(elapsedMs)}ms (max event-loop gap ${Math.round(maxGapMs)}ms)`);
    });

    // 5. Kobo KoboReader.sqlite (reads a copy, never touches the device file, handles WAL + hidden rows + bad sqlite)
    await test('imports KoboReader.sqlite from a copy without touching the original file and rejects non-Kobo sqlite cleanly', async () => {
      const archiveDir = await makeTempDir('alex-hl-kobo-');
      const deviceDir = await makeTempDir('alex-kobo-dev-');
      cleanupDirs.push(archiveDir, deviceDir);

      const book = makeBookMarkdown({
        title: 'Harbour Light',
        author: 'Clara Fenwick',
        chapters: [
          {
            title: 'Chapter 1',
            body: 'Lanterns along the breakwater answered the bell before dawn.',
          },
        ],
      });
      const { work } = await importBuffer(archiveDir, book, 'harbour-light.md');

      const koboPath = path.join(deviceDir, 'KoboReader.sqlite');
      buildSyntheticKoboDb(koboPath, { wal: true });
      const origBytesBefore = await fs.readFile(koboPath);
      const origStatBefore = await fs.stat(koboPath);

      const imp = await importHighlightsFile(archiveDir, koboPath, { allowOutsideArchive: true });
      assert.equal(imp.source, 'kobo');
      assert.equal(imp.placed, 1);
      assert.equal(imp.waiting, 1); // Salt Atlas waits
      assert.equal(imp.duplicates, 0);

      // Original file must be byte-identical and untouched
      const origBytesAfter = await fs.readFile(koboPath);
      const origStatAfter = await fs.stat(koboPath);
      assert.ok(origBytesBefore.equals(origBytesAfter), 'original Kobo SQLite bytes unchanged');
      assert.equal(origStatBefore.mtimeMs, origStatAfter.mtimeMs, 'original Kobo SQLite mtime untouched');

      const notes = await readNotesForWork(archiveDir, work.id);
      assert.equal(notes.length, 1);
      assert.equal(notes[0].note, 'Notice how light replaces sound here.');
      assert.equal(notes[0].date, '2024-06-18');

      // Re-importing same Kobo DB adds nothing twice
      const impAgain = await importHighlightsFile(archiveDir, koboPath, { allowOutsideArchive: true });
      assert.equal(impAgain.placed, 0);
      assert.equal(impAgain.waiting, 0);
      assert.equal(impAgain.duplicates, 2);

      // Non-Kobo SQLite produces a clean 400 error under 90 chars
      const badDbPath = path.join(deviceDir, 'other.sqlite');
      const badDb = new DatabaseSync(badDbPath);
      badDb.exec('CREATE TABLE foo (id INTEGER)');
      badDb.close();
      await assert.rejects(
        () => importHighlightsFile(archiveDir, badDbPath, { allowOutsideArchive: true }),
        (err) => err && err.statusCode === 400 && err.message.length < 90
      );
    });

    // 6. Readwise CSV (RFC 4180 multiline, quotes, tags, dedup, waiting trash & restore)
    await test('imports Readwise CSV with multiline quotes, notes, tags, and supports trashing/restoring waiting highlights', async () => {
      const archiveDir = await makeTempDir('alex-hl-rw-');
      cleanupDirs.push(archiveDir);

      const book = makeBookMarkdown({
        title: 'Harbour Light',
        author: 'Clara Fenwick',
        chapters: [
          {
            title: 'Chapter 1',
            body: 'Lanterns along the breakwater, "small stars," answered the bell before dawn.',
          },
        ],
      });
      const { work } = await importBuffer(archiveDir, book, 'harbour-light.md');

      const csv = [
        '\uFEFFHighlight,Book Title,Book Author,Amazon Book ID,Note,Color,Tags,Location Type,Location,Highlighted at,Document tags',
        '"Lanterns along the breakwater, ""small stars,"" answered the bell before dawn.",Harbour Light,Clara Fenwick,,"Line one\nLine two",yellow,"favorite, opening",location,104,2024-08-10T12:00:00Z,"maritime, light"',
        '"Rivers remember every bend they abandon.",River Notes,T. Brook,,Waiting note,blue,,location,55,2024-08-11T15:30:00Z,',
      ].join('\r\n');

      const parsed = parseReadwiseCsv(csv);
      assert.equal(parsed.length, 2);
      assert.equal(parsed[0].note, 'Line one\nLine two');
      assert.deepEqual(parsed[0].motifs, ['favorite', 'opening', 'maritime', 'light']);

      const imp = await importHighlightsBuffer(archiveDir, Buffer.from(csv, 'utf8'), 'readwise-data.csv');
      assert.equal(imp.source, 'readwise');
      assert.equal(imp.placed, 1);
      assert.equal(imp.waiting, 1);

      const notes = await readNotesForWork(archiveDir, work.id);
      assert.equal(notes.length, 1);
      assert.equal(notes[0].note, 'Line one\nLine two');
      assert.deepEqual(notes[0].motifs, ['favorite', 'opening', 'maritime', 'light']);

      // Trash and restore waiting highlight — and verify trashed IDs are NEVER reused or overwritten!
      const wait1 = await listWaitingHighlights(archiveDir);
      assert.equal(wait1.total, 1);
      const wid1 = wait1.books[0].items[0].id;
      await trashWaitingHighlight(archiveDir, wid1);
      assert.equal((await listWaitingHighlights(archiveDir)).total, 0);

      // Import a second waiting highlight; it must receive a distinct ID (not wid1!) and trashing it must keep BOTH in trash/highlights
      const csv2 = [
        'Highlight,Book Title,Book Author,Note',
        '"Second waiting passage.",Another Absent Book,B. Author,Second note',
      ].join('\n');
      await importHighlightsBuffer(archiveDir, Buffer.from(csv2, 'utf8'), 'readwise-2.csv');
      const wait2 = await listWaitingHighlights(archiveDir);
      assert.equal(wait2.total, 1);
      const wid2 = wait2.books[0].items[0].id;
      assert.notEqual(wid2, wid1, 'new waiting highlight must never reuse a trashed waiting id');

      await trashWaitingHighlight(archiveDir, wid2);
      const trashFiles = await fs.readdir(path.join(archiveDir, 'trash', 'highlights'));
      assert.equal(trashFiles.length, 2, 'both trashed waiting highlights remain intact in trash/highlights');

      await restoreWaitingHighlight(archiveDir, wid1);
      await restoreWaitingHighlight(archiveDir, wid2);
      assert.equal((await listWaitingHighlights(archiveDir)).total, 2, 'both restored waiting highlights are back');
    });

    // 7. End-to-end HTTP queue + waiting endpoints + real browser Library & Reader check
    await test('imports highlights through the Library queue UI, shows summary, and renders placed highlight in the Reader', async () => {
      let srv = null;
      let browser = null;
      try {
        srv = await startRealServer();
        const book = makeBookMarkdown({
          title: 'Harbour Light',
          author: 'Clara Fenwick',
          chapters: [
            {
              title: 'Chapter 1',
              body: 'Lanterns along the breakwater answered the bell before dawn. Salt crusted the iron rings.',
            },
          ],
        });
        const impBookRes = await fetch(`${srv.baseUrl}/api/import`, {
          method: 'POST',
          headers: { ...srv.headers, 'Content-Type': 'text/markdown', 'x-filename': 'harbour-light.md' },
          body: book,
        });
        assert.equal(impBookRes.status, 200);
        const bookData = await impBookRes.json();

        const clipPath = path.join(srv.archiveDir, 'My Clippings.txt');
        await fs.writeFile(
          clipPath,
          [
            'Harbour Light (Clara Fenwick)',
            '- Your Highlight on page 1 | Location 10-20 | Added on Friday, March 15, 2024 9:14:22 AM',
            '',
            'Lanterns along the breakwater answered the bell before dawn.',
            '==========',
            'Harbour Light (Clara Fenwick)',
            '- Your Note on page 1 | Location 20 | Added on Friday, March 15, 2024 9:15:00 AM',
            '',
            'Imported from Kindle.',
            '==========',
            'Unseen Volume (A. Writer)',
            '- Your Highlight on page 3 | Location 50-60 | Added on Saturday, March 16, 2024 10:00:00 AM',
            '',
            'Words waiting for their book to arrive.',
            '==========',
          ].join('\n'),
          'utf8'
        );

        browser = await launchBrowser();
        const page = await browser.newPage({ viewport: { width: 1280, height: 800 } });
        await authenticateContext(page.context(), srv);
        const pageErrors = [];
        page.on('pageerror', (e) => pageErrors.push(e.message));

        await page.goto(`${srv.baseUrl}/ui/index.html#library`, { waitUntil: 'load' });
        const fileInp = page.locator('input.lib-picker:not([webkitdirectory])').first();
        const accept = await fileInp.getAttribute('accept');
        assert.ok(accept && accept.includes('.csv') && accept.includes('.sqlite'), 'picker accepts .csv and .sqlite');

        await fileInp.setInputFiles(clipPath);

        // Wait for waiting-highlights endpoint to reflect the 1 waiting item and toast to settle
        await page.waitForFunction(
          () => /highlight.*placed.*wait/i.test(document.body.innerText || ''),
          { timeout: 10000 }
        );

        // Verify waiting endpoint shape over HTTP
        const waitResp = await fetch(`${srv.baseUrl}/api/import/highlights/waiting`, { headers: srv.headers });
        assert.equal(waitResp.status, 200);
        const waitJson = await waitResp.json();
        assert.equal(waitJson.total, 1);
        assert.equal(waitJson.books[0].title, 'Unseen Volume');

        // Open the book in the Reader and confirm the placed highlight and note render!
        await page.goto(`${srv.baseUrl}/ui/index.html#reader/${bookData.texts[0]}`, { waitUntil: 'load' });
        await page.waitForFunction(
          () => (document.querySelector('#main')?.innerText || '').includes('Imported from Kindle.'),
          { timeout: 10000 }
        );

        assert.equal(pageErrors.length, 0, `unexpected page errors: ${pageErrors.join('; ')}`);
      } finally {
        if (browser) await browser.close();
        if (srv) await srv.stop();
      }
    });

    // 14. Regressions: Japanese/Chinese/Korean placement, fuzzy collision never deletes waiting highlight, numbered volumes stay distinct
    await test('Japanese, Chinese, and Korean highlights place cleanly (including dakuten, mid-clause CJK, and Korean particles)', async () => {
      const dir = await makeTempDir('alex-hl-cjk-');
      cleanupDirs.push(dir);
      await importBuffer(
        dir,
        Buffer.from(
          makeBookMarkdown({
            title: '吾輩は猫である',
            author: '夏目漱石',
            chapters: [
              { heading: '一', body: '吾輩は猫である。名前はまだ無い。どこで生れたかとんと見当がつかぬ…そして夜が明けた。' },
            ],
          }),
          'utf8'
        ),
        'cat.md'
      );
      await importBuffer(
        dir,
        Buffer.from(
          makeBookMarkdown({
            title: '海鸥与灯塔',
            author: '测试作者',
            chapters: [
              { heading: '第一章', body: '这是一个关于海鸥和灯塔的很长的故事。话说天下大势分久必合合久必分。' },
            ],
          }),
          'utf8'
        ),
        'zh.md'
      );
      await importBuffer(
        dir,
        Buffer.from(
          makeBookMarkdown({
            title: '바다의 기록',
            author: '김작가',
            chapters: [
              { heading: '첫장', body: '나는 오늘 바다에서 갈매기를 보았다.' },
            ],
          }),
          'utf8'
        ),
        'ko.md'
      );

      const clip = [
        '吾輩は猫である (夏目漱石)',
        '- 位置No. 1-5のハイライト | 作成日: 2024年6月3日 9:00:00',
        '',
        '名前はまだ無い。',
        '==========',
        '吾輩は猫である (夏目漱石)',
        '- 位置No. 1-3のハイライト | 作成日: 2024年6月3日 9:01:00',
        '',
        '吾輩は猫である',
        '==========',
        '海鸥与灯塔 (测试作者)',
        '- 您在位置 #10-15的标注 | 添加于 2024年6月3日星期一 上午9:00:00',
        '',
        '海鸥和灯塔',
        '==========',
        '海鸥与灯塔 (测试作者)',
        '- 您在位置 #20-25的标注 | 添加于 2024年6月3日星期一 上午9:02:00',
        '',
        '天下大势',
        '==========',
        '바다의 기록 (김작가)',
        '- Your Highlight on Location 10-15 | Added on Monday, June 3, 2024 9:00:00 AM',
        '',
        '바다에서 갈매기',
        '==========',
        '吾輩は猫である (夏目漱石)',
        '- 位置No. 6-12のハイライト | 作成日: 2024年6月3日 9:05:00',
        '',
        '見当がつかぬ…そして夜が明けた。',
        '==========',
        '吾輩は猫である (夏目漱石)',
        '- 位置No. 13-15のハイライト | 作成日: 2024年6月3日 9:06:00',
        '',
        '名前はまだ無い。'.normalize('NFD'),
        '==========',
      ].join('\r\n');

      const res = await importHighlightsBuffer(dir, Buffer.from(clip, 'utf8'), 'My Clippings.txt');
      assert.equal(res.placed, 6, `Expected all 6 unique JP/ZH/KO highlights (incl. ellipsis; NFD dedupes cleanly), got ${JSON.stringify(res)}`);
      assert.equal(res.waiting, 0);
    });

    await test('fuzzy collision never deletes a distinct waiting highlight and distinct volume numbers do not cross-match', async () => {
      const dir = await makeTempDir('alex-hl-fuzzy-');
      cleanupDirs.push(dir);
      // 1. Morning & evening highlights arrive BEFORE book
      const clip = [
        'The Lighthouse Keeper (A. Author)',
        '- Your Highlight on Location 10-20 | Added on Monday, June 3, 2024 9:00:00 AM',
        '',
        'In the morning the old keeper climbed the tower and lit the great lamp',
        '==========',
        'The Lighthouse Keeper (A. Author)',
        '- Your Highlight on Location 30-40 | Added on Monday, June 3, 2024 9:05:00 AM',
        '',
        'In the evening the old keeper climbed the tower and lit the great lamp',
        '==========',
        'Absent Volume 0 (B. Author)',
        '- Your Highlight on Location 50-60 | Added on Monday, June 3, 2024 9:10:00 AM',
        '',
        'This entirely absent sentence number zero speaks of the sea and of the old man who walked there',
        '==========',
        'Absent Volume 3 (B. Author)',
        '- Your Highlight on Location 70-80 | Added on Monday, June 3, 2024 9:11:00 AM',
        '',
        'This entirely absent sentence number three speaks of the sea and of the old man who walked there',
        '==========',
      ].join('\r\n');

      const first = await importHighlightsBuffer(dir, Buffer.from(clip, 'utf8'), 'My Clippings.txt');
      assert.equal(first.waiting, 4);

      // Book arrives containing ONLY the morning sentence (and Volume 3 arrives containing ONLY its sentence)
      const lhImp = await importBuffer(
        dir,
        Buffer.from(
          makeBookMarkdown({
            title: 'The Lighthouse Keeper',
            author: 'A. Author',
            chapters: [
              { heading: 'Chapter 1', body: 'In the morning the old keeper climbed the tower and lit the great lamp.' },
            ],
          }),
          'utf8'
        ),
        'lighthouse.md'
      );
      const v3Imp = await importBuffer(
        dir,
        Buffer.from(
          makeBookMarkdown({
            title: 'Absent Volume 3',
            author: 'B. Author',
            chapters: [
              { heading: 'Chapter 1', body: 'This entirely absent sentence number three speaks of the sea and of the old man who walked there.' },
            ],
          }),
          'utf8'
        ),
        'vol3.md'
      );

      // Auto-reconcile placed morning into Lighthouse Keeper and number three into Absent Volume 3;
      // evening and Absent Volume 0 must remain waiting and never be silently deleted.
      const lhNotes = await readNotesForWork(dir, lhImp.work.id);
      const v3Notes = await readNotesForWork(dir, v3Imp.work.id);
      assert.equal(lhNotes.length, 1, 'Expected 1 placed annotation in Lighthouse Keeper');
      assert.ok(lhNotes[0].quote.includes('morning'));
      assert.equal(v3Notes.length, 1, 'Expected 1 placed annotation in Absent Volume 3');
      assert.ok(v3Notes[0].quote.includes('number three'));

      const rec = await reconcileWaitingHighlights(dir, {});
      assert.equal(rec.placed, 0);
      assert.equal(rec.remaining, 2, `Expected evening + Volume 0 to remain waiting, got ${JSON.stringify(rec)}`);

      const waiting = await listWaitingHighlights(dir);
      assert.equal(waiting.total, 2);
      const quotes = waiting.items.map((x) => x.quote);
      assert.ok(quotes.some((q) => q.includes('evening')), 'Evening highlight must stay waiting and never be silently dropped');
      assert.ok(quotes.some((q) => q.includes('number zero')), 'Absent Volume 0 highlight must stay waiting and not cross-match Volume 3');

      // Also verify when book is ALREADY present before importing morning + evening together
      const dir2 = await makeTempDir('alex-hl-fuzzy-direct-');
      cleanupDirs.push(dir2);
      await importBuffer(
        dir2,
        Buffer.from(
          makeBookMarkdown({
            title: 'The Lighthouse Keeper',
            author: 'A. Author',
            chapters: [
              { heading: 'Chapter 1', body: 'In the morning the old keeper climbed the tower and lit the great lamp.' },
            ],
          }),
          'utf8'
        ),
        'lighthouse.md'
      );
      const direct = await importHighlightsBuffer(dir2, Buffer.from(clip, 'utf8'), 'My Clippings.txt');
      assert.equal(direct.placed, 1);
      assert.equal(direct.duplicates, 0, 'Distinct evening highlight must not be counted as duplicate');
      assert.equal(direct.waiting, 3);
    });

    await test('known gaps: multi-paragraph dedup, Volume 2 vs Volume 3 isolation, edition subtitles, NFD Japanese, mixed English+CJK, and multi-paragraph CJK/Korean', async () => {
      const dir = await makeTempDir('alex-hl-gaps-');
      cleanupDirs.push(dir);

      const catch22 = await importBuffer(
        dir,
        Buffer.from(
          makeBookMarkdown({
            title: 'Catch-22',
            author: 'Joseph Heller',
            chapters: [
              {
                heading: 'Chapter 1',
                body: [
                  'It was love at first sight for the young bombardier.',
                  '',
                  'The first time Yossarian saw the chaplain he fell madly in love with him.',
                  '',
                  'In his ledger the clerk wrote the symbol 山 beside the harbor note — quietly.',
                ].join('\n'),
              },
            ],
          }),
          'utf8'
        ),
        'catch22.md'
      );
      const vol3 = await importBuffer(
        dir,
        Buffer.from(
          makeBookMarkdown({
            title: 'Chronicle: Volume 3',
            author: 'M. Historian',
            chapters: [
              {
                heading: 'Chapter 1',
                body: 'The winter fleet anchored beyond the northern shoals before the frost arrived.',
              },
            ],
          }),
          'utf8'
        ),
        'chronicle-v3.md'
      );
      await importBuffer(
        dir,
        Buffer.from(
          makeBookMarkdown({
            title: '日本の記録',
            author: '著者',
            chapters: [
              { heading: '一', body: '風が静かに吹いていた。'.normalize('NFD') },
            ],
          }),
          'utf8'
        ),
        'jp-nfd.md'
      );
      await importBuffer(
        dir,
        Buffer.from(
          makeBookMarkdown({
            title: '春记',
            author: '林作者',
            chapters: [
              { heading: '一', body: '昨夜春来\n\n花开满园照亮长街。' },
            ],
          }),
          'utf8'
        ),
        'zh-multi.md'
      );
      await importBuffer(
        dir,
        Buffer.from(
          makeBookMarkdown({
            title: '봄의 기록',
            author: '박작가',
            chapters: [
              { heading: '첫장', body: '아침에\n\n갈매기가 바다 위를 날아갔다.' },
            ],
          }),
          'utf8'
        ),
        'ko-multi.md'
      );

      // 1a. Shorter highlight arrives first
      const shortClip = [
        'Catch-22: 50th Anniversary Edition (Joseph Heller)',
        '- Your Highlight on Location 10-20 | Added on Monday, June 3, 2024 9:00:00 AM',
        '',
        'It was love at first sight for the young bombardier.',
        '==========',
      ].join('\r\n');
      const r0 = await importHighlightsBuffer(dir, Buffer.from(shortClip, 'utf8'), 'My Clippings.txt');
      assert.equal(r0.placed, 1, `Expected Catch-22 edition subtitle highlight to place, got ${JSON.stringify(r0)}`);

      // 1b. Longer 2-paragraph highlight sharing paragraph 1 arrives later, alongside the other 5 edge cases
      const clip = [
        'Catch-22: 50th Anniversary Edition (Joseph Heller)',
        '- Your Highlight on Location 10-40 | Added on Thursday, June 6, 2024 4:30:00 PM',
        '',
        'It was love at first sight for the young bombardier.\nThe first time Yossarian saw the chaplain he fell madly in love with him.',
        '==========',
        // 2. English highlight containing a single CJK character + punctuation difference
        'Catch-22 (Joseph Heller)',
        '- Your Highlight on Location 50-60 | Added on Monday, June 3, 2024 9:02:00 AM',
        '',
        'In his ledger the clerk wrote the symbol 山 beside the harbor note, quietly',
        '==========',
        // 3. Chronicle: Volume 2 must NEVER land in Chronicle: Volume 3 even with identical words!
        'Chronicle: Volume 2 (M. Historian)',
        '- Your Highlight on Location 70-80 | Added on Monday, June 3, 2024 9:03:00 AM',
        '',
        'The winter fleet anchored beyond the northern shoals before the frost arrived.',
        '==========',
        // 4. Decomposed (NFD) Japanese highlight on NFD/NFC book
        '日本の記録 (著者)',
        '- 位置No. 1-5のハイライト | 作成日: 2024年6月3日 9:04:00',
        '',
        '風が静かに吹いていた。'.normalize('NFD'),
        '==========',
        // 5. Chinese multi-paragraph highlight whose part in paragraph 1 is only 2 chars ("春来")
        '春记 (林作者)',
        '- 您在位置 #1-10的标注 | 添加于 2024年6月3日星期一 上午9:05:00',
        '',
        '春来\n花开满园照亮长街。',
        '==========',
        // 6. Korean multi-paragraph highlight
        '봄의 기록 (박작가)',
        '- Your Highlight on Location 1-10 | Added on Monday, June 3, 2024 9:06:00 AM',
        '',
        '아침에\n갈매기가 바다 위를 날아갔다.',
        '==========',
      ].join('\r\n');

      const res = await importHighlightsBuffer(dir, Buffer.from(clip, 'utf8'), 'My Clippings.txt');
      assert.equal(res.placed, 5, `Expected 5 placed (longer Catch-22 para + mixed CJK + NFD JP + multi ZH + multi KO), got ${JSON.stringify(res)}`);
      assert.equal(res.waiting, 1, `Expected only Chronicle Volume 2 to wait, got ${JSON.stringify(res)}`);
      assert.equal(res.duplicates, 0);

      const catchNotes = await readNotesForWork(dir, catch22.work.id);
      assert.equal(catchNotes.length, 3, `Expected both shorter and longer Catch-22 highlights plus mixed CJK, got ${catchNotes.length}`);
      const vol3Notes = await readNotesForWork(dir, vol3.work.id);
      assert.equal(vol3Notes.length, 0, 'Volume 2 highlight must never cross-match into Volume 3');

      // 7. Roman (V vs VI), English word (Two vs Three), and # (#2 vs #3) volume markers stay isolated; Vol. 13 matches Vol. XIII
      const volDir = await makeTempDir('alex-hl-vols-');
      cleanupDirs.push(volDir);
      const viWork = await importBuffer(
        volDir,
        Buffer.from(makeBookMarkdown({ title: 'Annals: Volume VI', author: 'C. Scribe', chapters: [{ heading: '1', body: 'The southern beacon burned through the entire equinox storm without failing once.' }] }), 'utf8'),
        'annals-vi.md'
      );
      const threeWork = await importBuffer(
        volDir,
        Buffer.from(makeBookMarkdown({ title: 'Annals: Volume Three', author: 'C. Scribe', chapters: [{ heading: '1', body: 'The eastern jetty held firm against the spring tide and the high gale.' }] }), 'utf8'),
        'annals-three.md'
      );
      const hash3Work = await importBuffer(
        volDir,
        Buffer.from(makeBookMarkdown({ title: 'Serial: #3', author: 'C. Scribe', chapters: [{ heading: '1', body: 'Every compass needle turned westward as the iron freighter passed the narrow channel.' }] }), 'utf8'),
        'serial-3.md'
      );
      const xiiiWork = await importBuffer(
        volDir,
        Buffer.from(makeBookMarkdown({ title: 'Register: Vol. XIII', author: 'C. Scribe', chapters: [{ heading: '1', body: 'Thirteen lanterns lit the harbor wall during the winter solstice watch.' }] }), 'utf8'),
        'reg-13.md'
      );
      const volClip = [
        'Annals: Volume V (C. Scribe)',
        '- Your Highlight on Location 1-10 | Added on Monday, June 3, 2024 9:00:00 AM',
        '',
        'The southern beacon burned through the entire equinox storm without failing once.',
        '==========',
        'Annals: Volume Two (C. Scribe)',
        '- Your Highlight on Location 1-10 | Added on Monday, June 3, 2024 9:01:00 AM',
        '',
        'The eastern jetty held firm against the spring tide and the high gale.',
        '==========',
        'Serial: #2 (C. Scribe)',
        '- Your Highlight on Location 1-10 | Added on Monday, June 3, 2024 9:02:00 AM',
        '',
        'Every compass needle turned westward as the iron freighter passed the narrow channel.',
        '==========',
        'Register: Vol. 13 (C. Scribe)',
        '- Your Highlight on Location 1-10 | Added on Monday, June 3, 2024 9:03:00 AM',
        '',
        'Thirteen lanterns lit the harbor wall during the winter solstice watch.',
        '==========',
      ].join('\r\n');
      const volRes = await importHighlightsBuffer(volDir, Buffer.from(volClip, 'utf8'), 'My Clippings.txt');
      assert.equal(volRes.placed, 1, `Expected only Vol. 13 -> Vol. XIII to place, got ${JSON.stringify(volRes)}`);
      assert.equal(volRes.waiting, 3);
      assert.equal((await readNotesForWork(volDir, viWork.work.id)).length, 0);
      assert.equal((await readNotesForWork(volDir, threeWork.work.id)).length, 0);
      assert.equal((await readNotesForWork(volDir, hash3Work.work.id)).length, 0);
      assert.equal((await readNotesForWork(volDir, xiiiWork.work.id)).length, 1);

      // 8. Large Chinese book (200k chars, common 2-char pair in 30% of paragraphs) must stay fast (< 1.5s) and responsive
      const zhPerfDir = await makeTempDir('alex-hl-zh-perf-');
      cleanupDirs.push(zhPerfDir);
      const pool = '天地玄黄宇宙洪荒日月盈昃辰宿列张寒来暑往秋收冬藏闰余成岁律吕调阳云腾致雨露结为霜';
      let seed = 7;
      const rnd = () => (seed = (seed * 48271) % 2147483647) % pool.length;
      const gen = (n) => Array.from({ length: n }, () => pool[rnd()]).join('');
      const paras = Array.from({ length: 2000 }, (_, i) => (i % 10 < 3 ? '他的' : '') + gen(100) + '。');
      await importBuffer(zhPerfDir, Buffer.from(`---\ntitle: 长书\nauthor: A\n---\n\n# 一\n\n${paras.join('\n\n')}`, 'utf8'), 'long-zh.md');
      const zhClip = Array.from({ length: 20 }, () => `长书 (A)\r\n- Your Highlight on Location 1-2 | Added on Monday, June 3, 2024 9:00:00 AM\r\n\r\n他的${gen(38)}。\r\n==========\r\n`).join('');
      const t0 = performance.now();
      const zhPerfRes = await importHighlightsBuffer(zhPerfDir, Buffer.from(zhClip, 'utf8'), 'My Clippings.txt');
      const zhMs = Math.round(performance.now() - t0);
      console.log(`  perf: 20 absent Chinese highlights against 200k-char book in ${zhMs}ms`);
      assert.equal(zhPerfRes.waiting, 20);
      assert.ok(zhMs < 1500, `Expected fast Chinese absent-highlight check (<1500ms), took ${zhMs}ms`);
    });
  } finally {
    for (const d of cleanupDirs) {
      closeImportQueue(d);
      await fs.rm(d, { recursive: true, force: true }).catch(() => {});
    }
  }

  console.log(`passed: ${passed}, failed: ${failed}`);
  if (failed > 0) process.exit(1);
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
