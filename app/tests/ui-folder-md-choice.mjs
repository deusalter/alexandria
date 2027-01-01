#!/usr/bin/env node
// Adding a folder of Markdown files in the Library offers plainly, before anything is added, to bring them in
// as notes (N) or as a book in chapters (B), defaulting to what it found (short linked notes -> notes; numbered
// chapters -> book in chapters). Escape cancels without adding anything; nothing is altered.
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import zlib from 'node:zlib';
import { authenticateContext, createRunner, launchBrowser, startRealServer, waitForCondition } from './ui-harness.mjs';

const runner = createRunner();
const errors = [];
const must = (ok, what) => { if (!ok) throw new Error(what); };
let srv = null, browser = null;
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'alex-md-folder-'));

function makePng(w, h) {
  const crc32 = buf => {
    let c = 0xffffffff;
    for (const b of buf) {
      c ^= b;
      for (let k = 0; k < 8; k++) c = (c >>> 1) ^ (c & 1 ? 0xedb88320 : 0);
    }
    return (c ^ 0xffffffff) >>> 0;
  };
  const chunk = (type, data) => {
    const t = Buffer.from(type, 'ascii');
    const len = Buffer.alloc(4);
    len.writeUInt32BE(data.length, 0);
    const crc = Buffer.alloc(4);
    crc.writeUInt32BE(crc32(Buffer.concat([t, data])), 0);
    return Buffer.concat([len, t, data, crc]);
  };
  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(w, 0);
  ihdr.writeUInt32BE(h, 4);
  ihdr[8] = 8; ihdr[9] = 2;
  const raw = Buffer.alloc(h * (1 + w * 3));
  for (let y = 0; y < h; y++) {
    const row = y * (1 + w * 3);
    for (let x = 0; x < w; x++) {
      raw[row + 1 + x * 3] = 84;
      raw[row + 2 + x * 3] = 116;
      raw[row + 3 + x * 3] = 140;
    }
  }
  return Buffer.concat([
    Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]),
    chunk('IHDR', ihdr),
    chunk('IDAT', zlib.deflateSync(raw)),
    chunk('IEND', Buffer.alloc(0)),
  ]);
}

const put = (rel, data) => {
  const abs = path.join(tmp, rel);
  fs.mkdirSync(path.dirname(abs), { recursive: true });
  fs.writeFileSync(abs, data);
  return abs;
};

try {
  // Folder 1: 5 short linked notes + a picture (should default to Notes)
  const notesSrc = {
    'Harbour Notes/Breakwater.md': '# Breakwater\n\nGranite blocks north of [[Light Station]] and [[Soundings]].\n',
    'Harbour Notes/Light Station.md': '# Light Station\n\nOil lamps tended before dusk. See [[Breakwater]].\n',
    'Harbour Notes/Soundings.md': '# Soundings\n\nFourteen fathoms off the outer bar. Mentioned in [[Tide Table]].\n\n![[chart.png]]\n',
    'Harbour Notes/Tide Table.md': '# Tide Table\n\nSpring lows compared against [[Soundings]].\n',
    'Harbour Notes/readme.md': '# Harbour Notes\n\nIndex of [[Breakwater]], [[Light Station]], and [[Tide Table]].\n',
  };
  for (const [rel, body] of Object.entries(notesSrc)) put(rel, body);
  put('Harbour Notes/chart.png', makePng(120, 80));

  // Folder 2: 3 numbered chapters + a picture, no wikilinks (should default to Book in chapters)
  const prose = n => Array.from({ length: 12 }, (_, i) => `Paragraph ${i + 1} of part ${n}: The brig held a steady course northeast through the long winter swell while the lookout watched the horizon for the low headland.`).join('\n\n');
  put('Northern Voyage/01-departure.md', `---\nauthor: Clara Fenwick\n---\n\n# Departure\n\n${prose(1)}\n`);
  put('Northern Voyage/02-fog.md', `# The Fog Bank\n\n![[map.png]]\n\n${prose(2)}\n`);
  put('Northern Voyage/03-landfall.md', `# Landfall\n\n${prose(3)}\n`);
  put('Northern Voyage/map.png', makePng(160, 100));

  // Folder 3: mixed encodings (Windows-1252, UTF-16LE with BOM, and undecodable binary bytes)
  const latin1Text = '# Café\n\nMañana \u2014 naïve résumé. See [[Second]].\n';
  // Encode latin1Text in Windows-1252 (0xE9 = é, 0xF1 = ñ, 0x97 = —, 0xEF = ï, 0xE9 = é)
  const cp1252Bytes = Buffer.from([
    ...Buffer.from('# Caf', 'ascii'), 0xe9, ...Buffer.from('\n\nMa', 'ascii'), 0xf1, ...Buffer.from('ana ', 'ascii'),
    0x97, ...Buffer.from(' na', 'ascii'), 0xef, ...Buffer.from('ve r', 'ascii'), 0xe9, ...Buffer.from('sum', 'ascii'), 0xe9,
    ...Buffer.from('. See [[Second]].\n', 'ascii'),
  ]);
  const utf16Text = '# Second\n\nÅngström and [[Café]].\n';
  const utf16LeBytes = Buffer.concat([Buffer.from([0xff, 0xfe]), Buffer.from(utf16Text, 'utf16le')]);
  const undecodableBytes = Buffer.from([0x23, 0x20, 0x81, 0x8d, 0x00, 0x02, 0x8f, 0x90, 0x9d, 0x0a]);
  const latin1SrcPath = put('Encoded Notes/Cafe.md', cp1252Bytes);
  const utf16SrcPath = put('Encoded Notes/Second.md', utf16LeBytes);
  const badSrcPath = put('Encoded Notes/mystery.md', undecodableBytes);

  // Folder 4: small linked folder with attachment for library settings check
  put('Brought Notes/One.md', '# One\n\nSee [[Two]].\n\n![[sketch.png]]\n');
  put('Brought Notes/Two.md', '# Two\n\nBack to [[One]].\n');
  put('Brought Notes/sketch.png', makePng(64, 48));

  srv = await startRealServer();
  const works = async () => (await (await fetch(srv.baseUrl + '/api/corpus.json', { headers: srv.headers })).json()).works;
  const notesRoot = path.join(srv.archiveDir, 'memory', 'notes');

  browser = await launchBrowser();
  const ctx = await browser.newContext({ viewport: { width: 1280, height: 800 }, reducedMotion: 'reduce' });
  await authenticateContext(ctx, srv);
  const page = await ctx.newPage();
  page.setDefaultTimeout(process.env.CI ? 20000 : 10000);
  page.on('pageerror', e => errors.push(e.message));

  await page.goto(`${srv.baseUrl}/ui/index.html?fresh&nohint&nav=left&theme=mordant&light=day#library`);
  await page.waitForSelector('.page.library');
  const folderPicker = page.locator('input.lib-picker[webkitdirectory]');

  await runner.check('folder of short linked .md notes offers choice before adding anything; Escape cancels cleanly', async () => {
    const beforeWorks = (await works()).length;
    await folderPicker.setInputFiles(path.join(tmp, 'Harbour Notes'));
    await page.waitForSelector('.adding-choice');

    const state = await page.evaluate(() => {
      const box = document.querySelector('.adding-choice');
      const btns = [...box.querySelectorAll('.adding-choice-acts button')].map(b => ({
        choice: b.dataset.choice,
        primary: b.classList.contains('primary'),
        focused: b === document.activeElement,
        text: b.textContent.trim(),
      }));
      return { def: box.dataset.default, btns };
    });
    must(state.def === 'notes', 'expected notes default for short linked notes: ' + JSON.stringify(state));
    must(state.btns[0].choice === 'notes' && state.btns[0].primary && state.btns[0].focused, 'As notes should be primary and focused: ' + JSON.stringify(state));
    must(state.btns[1].choice === 'book' && !state.btns[1].primary, 'As a book in chapters should stand second: ' + JSON.stringify(state));

    // Nothing has been added yet
    await page.waitForTimeout(300);
    assert.equal((await works()).length, beforeWorks, 'nothing should be added to Library before choosing');
    assert.equal(fs.existsSync(path.join(notesRoot, 'Harbour Notes')), false, 'nothing should be added to Notes before choosing');

    // Escape cancels and adds nothing
    await page.keyboard.press('Escape');
    await page.waitForFunction(() => !document.querySelector('.adding-choice'));
    assert.equal((await works()).length, beforeWorks, 'Escape must add no books');
    assert.equal(fs.existsSync(path.join(notesRoot, 'Harbour Notes')), false, 'Escape must add no notes');
  });

  await runner.check('leaving the Library or opening Search dismisses the choice so N and B never import unasked', async () => {
    const beforeWorks = (await works()).length;
    await folderPicker.setInputFiles(path.join(tmp, 'Harbour Notes'));
    await page.waitForSelector('.adding-choice');

    // Leave by keyboard (4 -> Notes): choice dismisses and its B/N keys are gone even outside inputs
    await page.keyboard.press('4');
    await page.waitForFunction(() => location.hash.startsWith('#human-memory') && !document.querySelector('.adding-choice'));
    await page.keyboard.press('b');
    await page.waitForTimeout(250);
    assert.equal((await works()).length, beforeWorks, 'pressing b after leaving Library must add no book');

    // Open Daybook and type words containing n and b
    await page.evaluate(() => { location.hash = '#human-memory/daybook'; });
    await page.waitForSelector('.db-write');
    await page.locator('.db-write').first().click();
    await page.keyboard.type('number nine bananas');
    await page.waitForTimeout(300);
    const typed = await page.locator('.db-write').first().inputValue();
    assert.equal(typed, 'number nine bananas', 'daybook field should keep every letter typed');
    assert.equal((await works()).length, beforeWorks, 'typing b in Daybook must add no book');
    assert.equal(fs.existsSync(path.join(notesRoot, 'Harbour Notes')), false, 'typing n in Daybook must add no notes');

    // Back in Library: Ctrl+K opens Search, closes choice, and typing "bo" goes into Search
    await page.goto(`${srv.baseUrl}/ui/index.html?nohint&nav=left&theme=mordant&light=day#library`);
    await page.waitForSelector('.page.library');
    await folderPicker.setInputFiles(path.join(tmp, 'Harbour Notes'));
    await page.waitForSelector('.adding-choice');
    await page.keyboard.press('Control+k');
    await page.waitForFunction(() => !document.querySelector('.adding-choice'));
    await page.waitForSelector('#finder:not([hidden]) input');
    await page.keyboard.type('bo');
    await page.waitForTimeout(250);
    const q = await page.locator('#finder input').inputValue();
    assert.equal(q, 'bo', 'Search should receive "bo" without triggering choice shortcuts');
    assert.equal((await works()).length, beforeWorks, 'Ctrl+K then bo must add no book');
    await page.keyboard.press('Escape');
    await page.waitForFunction(() => document.querySelector('#finder')?.hidden !== false);
  });

  await runner.check('pressing N brings the folder into Notes with its pictures verbatim and adds zero books', async () => {
    const beforeWorks = (await works()).length;
    await folderPicker.setInputFiles(path.join(tmp, 'Harbour Notes'));
    await page.waitForSelector('.adding-choice');
    await page.keyboard.press('n');
    await page.waitForFunction(() => !document.querySelector('.adding-choice'));

    await waitForCondition(() => fs.existsSync(path.join(notesRoot, 'Harbour Notes', 'chart.png')) && fs.existsSync(path.join(notesRoot, 'Harbour Notes', 'readme.md')), 'notes and picture not brought into Notes', 15000);
    assert.equal((await works()).length, beforeWorks, 'choosing Notes must add zero books to Library');
    for (const [rel, expected] of Object.entries(notesSrc)) {
      const actual = fs.readFileSync(path.join(notesRoot, rel), 'utf8');
      assert.equal(actual, expected, `${rel} words were altered`);
    }
    const toastText = await waitForCondition(async () => {
      const t = await page.locator('#toast').innerText().catch(() => '');
      return /5 notes and 1 picture added/.test(t) ? t : null;
    }, 'expected notes toast', 10000);
    assert.equal(/Closed to agents/i.test(toastText), false, 'open library must not mention closed to agents: ' + toastText);
  });

  await runner.check('non-UTF-8 files (Windows-1252 and UTF-16LE) arrive intact and undecodable files are left out and named', async () => {
    const beforeWorks = (await works()).length;
    await folderPicker.setInputFiles(path.join(tmp, 'Encoded Notes'));
    await page.waitForSelector('.adding-choice');
    await page.keyboard.press('n');
    await page.waitForFunction(() => !document.querySelector('.adding-choice'));

    await waitForCondition(
      () => fs.existsSync(path.join(notesRoot, 'Encoded Notes', 'Cafe.md')) && fs.existsSync(path.join(notesRoot, 'Encoded Notes', 'Second.md')),
      'decoded notes did not arrive',
      15000
    );
    const gotLatin1 = fs.readFileSync(path.join(notesRoot, 'Encoded Notes', 'Cafe.md'), 'utf8');
    const gotUtf16 = fs.readFileSync(path.join(notesRoot, 'Encoded Notes', 'Second.md'), 'utf8');
    assert.equal(gotLatin1, latin1Text, 'Windows-1252 note should decode without losing accents');
    assert.equal(gotUtf16, utf16Text, 'UTF-16LE note should decode cleanly');
    assert.equal(gotLatin1.includes('\ufffd') || gotUtf16.includes('\ufffd'), false, 'no replacement characters allowed');
    assert.equal(fs.existsSync(path.join(notesRoot, 'Encoded Notes', 'mystery.md')), false, 'undecodable file must be left out');
    const notesToast = await waitForCondition(async () => {
      const t = await page.locator('#toast').innerText().catch(() => '');
      return /2 notes added.*Left out:.*mystery\.md/.test(t) ? t : null;
    }, 'expected toast naming mystery.md', 10000);
    must(notesToast.includes('mystery.md'), 'toast should name mystery.md');

    // Original source files remain byte-for-byte untouched
    assert.deepEqual(fs.readFileSync(latin1SrcPath), cp1252Bytes, 'original Windows-1252 file altered');
    assert.deepEqual(fs.readFileSync(utf16SrcPath), utf16LeBytes, 'original UTF-16LE file altered');
    assert.deepEqual(fs.readFileSync(badSrcPath), undecodableBytes, 'original undecodable file altered');

    // Same mixed-encoding folder brought in as a book in chapters
    await folderPicker.setInputFiles(path.join(tmp, 'Encoded Notes'));
    await page.waitForSelector('.adding-choice');
    await page.keyboard.press('b');
    await page.waitForFunction(() => !document.querySelector('.adding-choice'));
    await waitForCondition(async () => (await works()).length === beforeWorks + 1, 'encoded book did not appear', 20000);
    const encBook = (await works()).find(w => w.title === 'Encoded Notes');
    must(encBook, 'Encoded Notes book missing');
    assert.equal(encBook.chapterCount || (encBook.anchorTexts || []).length, 2, 'undecodable file must be excluded from book chapters');
    const textsRes = await fetch(`${srv.baseUrl}/api/works/${encodeURIComponent(encBook.id)}/texts?include=blocks`, { headers: srv.headers });
    assert.equal(textsRes.status, 200);
    const textsData = await textsRes.json();
    assert.equal((textsData.texts || []).length, 2, 'expected 2 chapter texts');
    const bookText = JSON.stringify(textsData.texts);
    must(bookText.includes('Mañana') && bookText.includes('Ångström') && !bookText.includes('\ufffd'), 'book chapters should preserve non-UTF-8 characters: ' + bookText.slice(0, 400));
    await waitForCondition(async () => /Left out:.*mystery\.md/.test(await page.locator('#toast').innerText().catch(() => '')), 'expected book toast naming mystery.md', 10000);
  });

  await runner.check('folder of numbered chapters defaults to As a book in chapters and Enter combines into one multi-chapter book', async () => {
    const beforeWorks = (await works()).length;
    await folderPicker.setInputFiles(path.join(tmp, 'Northern Voyage'));
    await page.waitForSelector('.adding-choice');

    const state = await page.evaluate(() => ({
      def: document.querySelector('.adding-choice')?.dataset.default,
      focused: document.activeElement?.dataset?.choice,
      primary: document.querySelector('.adding-choice .primary')?.dataset?.choice,
    }));
    must(state.def === 'book' && state.focused === 'book' && state.primary === 'book', 'chapter folder should default to book: ' + JSON.stringify(state));

    // Nothing added before pressing Enter
    assert.equal((await works()).length, beforeWorks, 'book added before choosing');
    await page.keyboard.press('Enter');
    await page.waitForFunction(() => !document.querySelector('.adding-choice'));

    await waitForCondition(async () => (await works()).length === beforeWorks + 1, 'combined book did not appear on shelf', 20000);
    const added = (await works()).find(w => w.title === 'Northern Voyage');
    must(added, 'Northern Voyage work missing');
    assert.equal(added.author, 'Clara Fenwick', 'frontmatter author not kept');
    const chapters = added.chapterCount || (added.anchorTexts || []).length;
    assert.equal(chapters, 3, `expected 1 book with 3 chapters, got ${chapters} (${JSON.stringify(added)})`);
    assert.equal(fs.existsSync(path.join(notesRoot, 'Northern Voyage')), false, 'choosing book must not add notes');
  });

  await runner.check('pressing B on a notes folder overrides the default and brings it in as one book in chapters', async () => {
    const beforeWorks = (await works()).length;
    await folderPicker.setInputFiles(path.join(tmp, 'Harbour Notes'));
    await page.waitForSelector('.adding-choice[data-default="notes"]');
    await page.keyboard.press('b');
    await page.waitForFunction(() => !document.querySelector('.adding-choice'));

    await waitForCondition(async () => (await works()).length === beforeWorks + 1, 'overridden notes folder did not become 1 book', 20000);
    const book = (await works()).find(w => w.title === 'Harbour Notes');
    const chapters = book ? (book.chapterCount || (book.anchorTexts || []).length) : 0;
    must(book && chapters === 5, 'expected 1 book with 5 chapters: ' + JSON.stringify(book));
  });

  await runner.check("A folder brought in follows the library's own settings", async () => {
    // 1. Open default (no closed scope): server routes with keepClosed stay open
    const openNoteRes = await fetch(srv.baseUrl + '/api/notes/file', {
      method: 'POST',
      headers: { ...srv.headers, 'Content-Type': 'application/json' },
      body: JSON.stringify({ path: 'OpenCheck/a.md', content: '# Open\n', unique: true, keepClosed: true }),
    });
    assert.equal(openNoteRes.status, 201);
    const openNote = (await openNoteRes.json()).note;
    assert.equal(openNote.allowAgents, true, 'open default should keep brought-in note open');

    const openAttRes = await fetch(srv.baseUrl + '/api/notes/attachment?path=' + encodeURIComponent('OpenCheck/pic.png') + '&keepClosed=1', {
      method: 'POST',
      headers: { ...srv.headers, 'Content-Type': 'application/octet-stream' },
      body: makePng(20, 20),
    });
    assert.equal(openAttRes.status, 201);
    const openAtt = (await openAttRes.json()).note;
    assert.equal(openAtt.allowAgents, true, 'open default should keep brought-in attachment open');

    // 2. Closed default: configure privacy/exclusions.json with sharedNotesClosedOnce + all:linked-notes
    const exclPath = path.join(srv.archiveDir, 'privacy', 'exclusions.json');
    fs.mkdirSync(path.dirname(exclPath), { recursive: true });
    fs.writeFileSync(exclPath, JSON.stringify({
      version: 1,
      updated: new Date().toISOString(),
      sharedNotesClosedOnce: true,
      items: [{ ref: 'all:linked-notes', kind: 'scope', label: '', added: '2026-01-01' }],
      allow: [{ ref: 'note-folder:Harbour Notes', kind: 'note-folder', label: 'Harbour Notes', added: '2026-01-01' }],
    }, null, 2));

    // Server side: both note and attachment created with keepClosed stay closed and write no allow rule
    const closedNoteRes = await fetch(srv.baseUrl + '/api/notes/file', {
      method: 'POST',
      headers: { ...srv.headers, 'Content-Type': 'application/json' },
      body: JSON.stringify({ path: 'ClosedServer/a.md', content: '# Closed\n', unique: true, keepClosed: true }),
    });
    assert.equal(closedNoteRes.status, 201);
    assert.equal((await closedNoteRes.json()).note.allowAgents, false, 'closed default must keep brought-in note closed');

    const closedAttRes = await fetch(srv.baseUrl + '/api/notes/attachment?path=' + encodeURIComponent('ClosedServer/pic.png') + '&keepClosed=1', {
      method: 'POST',
      headers: { ...srv.headers, 'Content-Type': 'application/octet-stream' },
      body: makePng(20, 20),
    });
    assert.equal(closedAttRes.status, 201);
    assert.equal((await closedAttRes.json()).note.allowAgents, false, 'closed default must keep brought-in attachment closed');

    // UI flow: bringing in Brought Notes via "As notes" keeps notes and attachment closed and says so quietly
    await folderPicker.setInputFiles(path.join(tmp, 'Brought Notes'));
    await page.waitForSelector('.adding-choice');
    await page.keyboard.press('n');
    await page.waitForFunction(() => !document.querySelector('.adding-choice'));
    await waitForCondition(() => fs.existsSync(path.join(notesRoot, 'Brought Notes', 'sketch.png')), 'Brought Notes did not arrive', 15000);

    const closedToast = await waitForCondition(async () => {
      const t = await page.locator('#toast').innerText().catch(() => '');
      return /2 notes and 1 picture added/.test(t) ? t : null;
    }, 'expected toast for Brought Notes', 10000);
    must(closedToast.includes('Closed to agents.'), 'toast should note closed default: ' + closedToast);

    const broughtNote = await (await fetch(srv.baseUrl + '/api/notes/file?path=' + encodeURIComponent('Brought Notes/One.md'), { headers: srv.headers })).json();
    const broughtPic = await (await fetch(srv.baseUrl + '/api/notes/file?path=' + encodeURIComponent('Brought Notes/sketch.png'), { headers: srv.headers })).json();
    assert.equal(broughtNote.note.allowAgents, false, 'UI brought-in note must stay closed');
    assert.equal(broughtPic.note.allowAgents, false, 'UI brought-in picture must stay closed');

    const exclAfter = JSON.parse(fs.readFileSync(exclPath, 'utf8'));
    const allowRefs = (exclAfter.allow || []).map(x => x.ref);
    assert.equal(allowRefs.includes('note-folder:ClosedServer'), false, 'ClosedServer must not be added to allow');
    assert.equal(allowRefs.includes('note-folder:Brought Notes'), false, 'Brought Notes must not be added to allow');
  });

  await runner.check('choice bar fits cleanly on one row in Proof night, Mordant day, and Legenda day at 1280 and 1920', async () => {
    for (const [width, height] of [[1280, 800], [1920, 1080]]) {
      await page.setViewportSize({ width, height });
      for (const [theme, light] of [['proof', 'night'], ['mordant', 'day'], ['legenda', 'day']]) {
        await page.goto(`${srv.baseUrl}/ui/index.html?nohint&nav=left&theme=${theme}&light=${light}#library`);
        await page.waitForSelector('.page.library');
        await folderPicker.setInputFiles(path.join(tmp, 'Harbour Notes'));
        await page.waitForSelector('.adding-choice');
        const box = await page.evaluate(() => {
          const main = document.getElementById('main').getBoundingClientRect();
          const el = document.querySelector('.adding-choice').getBoundingClientRect();
          const close = document.querySelector('.adding-choice .ov-close').getBoundingClientRect();
          const what = document.querySelector('.adding-choice-what').getBoundingClientRect();
          return { main, el, close, what };
        });
        must(box.el.left >= box.main.left - 1 && box.el.right <= box.main.right + 1 && box.el.top >= box.main.top - 1,
          `${theme} ${width}x${height}: choice bar outside #main: ${JSON.stringify(box)}`);
        must(Math.abs((box.close.top + box.close.height / 2) - (box.what.top + box.what.height / 2)) <= 12,
          `${theme} ${width}x${height}: choice bar wrapped onto two rows: ${JSON.stringify(box)}`);
        await page.keyboard.press('Escape');
        await page.waitForFunction(() => !document.querySelector('.adding-choice'));
      }
    }
  });

  await runner.check('no page errors', async () => must(!errors.length, errors.join(' | ')));
} finally {
  if (browser) await browser.close();
  if (srv) await srv.stop();
  fs.rmSync(tmp, { recursive: true, force: true });
}
process.exit(runner.finish() ? 1 : 0);
