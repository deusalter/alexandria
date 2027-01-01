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
    await waitForCondition(async () => /5 notes and 1 picture added/.test(await page.locator('#toast').innerText().catch(() => '')), 'expected notes toast', 10000);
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

  await runner.check('choice bar fits cleanly in Proof night, Mordant day, and Legenda day at 1280 and 1920', async () => {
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
          return { main, el };
        });
        must(box.el.left >= box.main.left - 1 && box.el.right <= box.main.right + 1 && box.el.top >= box.main.top - 1,
          `${theme} ${width}x${height}: choice bar outside #main: ${JSON.stringify(box)}`);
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
