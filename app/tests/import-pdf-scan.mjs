#!/usr/bin/env node
// Scans: a picture of every page, and under it the words a machine read off it, misread here and there and in sizes that
// say little. The chapters are the book's own, running heads and page numbers are nowhere, and a book in which no part
// can be told is cut by its pages, under their printed numbers. All of it made up here.
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { importPdfBuffer } from '../server/import/pdf.mjs';

let failed = 0;
async function check(name, fn) {
  try { await fn(); console.log(`PASS: ${name}`); } catch (err) {
    failed++;
    console.log(`FAIL: ${name} — ${String(err?.message || err).replace(/\s+/g, ' ').trim().slice(0, 700)}`);
  }
}

const W = 400, H = 600;
/** A scan of these pages, each a list of [text, y from the top, size, x]; without the picture it is an ordinary PDF. */
function scan(pages, { title = 'A Made-up Scan', picture = true, stamp = false, outline = [] } = {}) {
  const objects = ['', '', '<< /Type /Font /Subtype /Type1 /BaseFont /Times-Roman /Encoding /WinAnsiEncoding >>', '<< /Type /XObject /Subtype /Image /Width 1 /Height 1 /ColorSpace /DeviceGray /BitsPerComponent 8 /Length 1 >>\nstream\n\xf0\nendstream', `<< /Title (${title}) /Author (A. Maker) >>`];
  const add = (body) => objects.push(body), kids = [];
  for (const lines of pages) {
    const words = lines.map(([text, y, size = 10, x = 60]) => `BT /F1 ${size} Tf ${picture && !stamp ? '3 Tr ' : ''}1 0 0 1 ${x} ${H - y} Tm (${text.replace(/[\\()]/g, '\\$&').replace(/[^\x00-\x7e]/g, (c) => '\\' + ({ '—': 0x97, '’': 0x92 }[c] || c.charCodeAt(0)).toString(8))}) Tj ET`);
    const stream = [picture ? `q ${W} 0 0 ${H} 0 0 cm /Im Do Q` : '', ...words, stamp ? 'q 12 0 0 12 370 570 cm /Im Do Q' : ''].join('\n');
    const at = add(`<< /Length ${stream.length} >>\nstream\n${stream}\nendstream`);
    kids.push(add(`<< /Type /Page /Parent 2 0 R /MediaBox [0 0 ${W} ${H}] /Resources << /Font << /F1 3 0 R >> /XObject << /Im 4 0 R >> >> /Contents ${at} 0 R >>`));
  }
  const first = objects.length + 2, marks = outline.map(([name, page], i) => `<< /Title (${name}) /Parent ${first - 1} 0 R /Dest [${kids[page - 1]} 0 R /Fit]${i ? ` /Prev ${first + i - 1} 0 R` : ''}${i < outline.length - 1 ? ` /Next ${first + i + 1} 0 R` : ''} >>`);
  if (outline.length) { add(`<< /Type /Outlines /First ${first} 0 R /Last ${first + outline.length - 1} 0 R /Count ${outline.length} >>`); marks.forEach(add); }
  objects[0] = `<< /Type /Catalog /Pages 2 0 R${outline.length ? ` /Outlines ${first - 1} 0 R` : ''} >>`;
  objects[1] = `<< /Type /Pages /Kids [${kids.map((k) => `${k} 0 R`).join(' ')}] /Count ${kids.length} >>`;
  let out = '%PDF-1.4\n'; const offsets = [];
  objects.forEach((body, i) => { offsets.push(out.length); out += `${i + 1} 0 obj\n${body}\nendobj\n`; });
  const xref = out.length;
  out += `xref\n0 ${objects.length + 1}\n0000000000 65535 f \n${offsets.map((o) => `${String(o).padStart(10, '0')} 00000 n \n`).join('')}trailer\n<< /Size ${objects.length + 1} /Root 1 0 R /Info 5 0 R >>\nstartxref\n${xref}\n%%EOF`;
  return Buffer.from(out, 'latin1');
}

const WORDS = 'the keeper of the bridge wrote down each cart that crossed it and what the carter said of the road behind him while the river went by under the stones and nobody in the village asked to see the book until the winter when the ford was closed'.split(' ');
// Twelve lines of text that are one paragraph, no two pages alike.
const body = (n, from = 90) => Array.from({ length: 12 }, (_, k) => {
  const at = (n * 7 + k * 11) % WORDS.length, line = [...WORDS.slice(at), ...WORDS].slice(0, 11).join(' ');
  return [`${k ? '' : `Leaf ${n} says that `}${line}`.slice(0, k === 11 ? 40 : 66) + (k === 11 ? '.' : ''), from + k * 14, 9.6 + ((n + k) % 3) * 0.3, k ? 60 : 74];
});
const middle = (text, size) => 200 - (text.length * size * 0.66) / 2;   // in capitals
const head = (text, size = 12) => [text, 40, size, 60];

const archive = await fs.mkdtemp(path.join(os.tmpdir(), 'alx-scan-'));
async function read(buffer, name) {
  const { work } = await importPdfBuffer(archive, buffer, name);
  const dir = path.join(archive, 'books', work.id, 'text'), texts = [];
  for (const f of (await fs.readdir(dir)).filter((n) => n.endsWith('.json')).sort()) texts.push(JSON.parse(await fs.readFile(path.join(dir, f), 'utf8')));
  return { work, texts, all: texts.flatMap((t) => t.blocks.map((b) => b.text)).join('\n') };
}

/** Three chapters behind a title page and a table of contents: 24 leaves, the first four without a printed number. */
function chapters() {
  const pages = [[['THE BRIDGE BOOK', 200, 20, 110], ['A. MAKER', 260, 12, 160]], []];
  pages.push([['CONTENTS', 90, 14, middle('CONTENTS', 14)], ['CHAPTER I', 130, 10, 170], ['Of the Bridge 1', 150, 10, 60], ['CHAPTER II', 180, 10, 170], ['Of the Ford 8', 200, 10, 60], ['CHAPTER III', 230, 10, 170], ['Of the Winter 15', 250, 10, 60]], []);
  // How the machine read the number of each page, and the head beside it.
  const misread = { 3: '3', 4: '4', 6: '6', 9: 'g', 11: 'ii', 12: 'i2', 16: '1G', 18: '18°' };
  const names = ['', 'OF THE BRIDGE', 'OF THE FORD', 'OF THE WINTER'], opens = { 1: ['CHAPTER I.', 1], 8: ['CHAPTEE IL', 2], 15: ['CHAPTER IIL', 3] };
  let now = 0;
  for (let n = 1; n <= 20; n++) {
    if (opens[n]) {
      now = opens[n][1];
      const said = now === 2 ? 'OF THE FOBD' : names[now];
      pages.push([[opens[n][0], 130, 11, middle(opens[n][0], 11)], [said, 160, 9, middle(said, 9)], ...body(n, 200)]);
      continue;
    }
    const number = misread[n] || String(n), text = n % 2 ? `${names[now]} ${number}` : `${number} THE BRIDGE BOOK`;
    pages.push([head(n === 5 ? 'OE THE BRlDGE s' : n === 10 ? '~ Tne BR1DGE B0OK' : text, 11 + (n % 4)), ...body(n), ...(n === 5 ? [['1 See the register, leaf 9.', 540, 7]] : []), ...(n === 6 ? [['1 See the register, leaf 11.', 540, 7]] : [])]);
  }
  return pages;
}

try {
  await check('The chapters of a scan are its own, whatever was misread of their numbers', async () => {
    const { texts, work } = await read(scan(chapters(), { title: 'The Bridge Book' }), 'bridge.pdf');
    assert.deepEqual(texts.map((t) => [t.label || '', t.title]), [['', 'The Bridge Book'], ['', 'CONTENTS'], ['Chapter 1', 'OF THE BRIDGE'], ['Chapter 2', 'OF THE FORD'], ['Chapter 3', 'OF THE WINTER']]);
    assert.deepEqual(work.toc.map((t) => t.label), texts.map((t) => t.title));
    assert.deepEqual(texts.slice(2).map((t) => t.blocks[0].pageLabel), ['1', '8', '15'], 'each begins on its printed page');
    assert.ok(texts.slice(2).every((t) => t.blocks[0].duplicateTitle && !t.blocks.slice(1).some((b) => b.kind === 'h')), 'its name is said once, and nothing else in it is a heading');
  });

  await check('Running heads and page numbers are not in the text, and what stands at the foot of a page is', async () => {
    const { texts, all } = await read(scan(chapters(), { title: 'The Bridge Book Again' }), 'bridge-again.pdf');
    const text = texts.slice(2).flatMap((t) => t.blocks.slice(1).map((b) => b.text)).join('\n');
    assert.ok(!/BR.?DGE B.?OK|OF THE|OE THE/.test(text), text.match(/.{0,40}(?:BR.?DGE B.?OK|OF THE|OE THE).{0,40}/)?.[0]);
    for (let n = 1; n <= 20; n++) assert.ok(text.includes(`Leaf ${n} says that`), `the text of page ${n} is there`);
    const notes = JSON.stringify(texts);
    assert.ok(notes.includes('See the register, leaf 9') && notes.includes('See the register, leaf 11'), 'two notes alike under two pages are no running foot');
    const label = (n) => texts.flatMap((t) => t.blocks.flatMap((b) => [b, ...(b.pageBreaks || [])])).find((b) => b.page === n + 4)?.pageLabel;
    assert.deepEqual([5, 9, 10, 11, 12, 16, 18].map(label), ['5', '9', '10', '11', '12', '16', '18'], 'and every page has its printed number');
    assert.ok(!all.includes('i2'));
  });

  await check('A scan in which no part can be told is cut by its printed pages', async () => {
    const pages = [[['LETTERS HOME', 200, 20, 120]], []];
    for (let n = 1; n <= 90; n++) pages.push([head(n % 2 ? `LETTERS HOME ${n}` : `${n} LETTERS HOME`, 10 + (n % 5)), ...body(n), ...(n % 9 === 4 ? [['oe', 330, 26, 180], ['Aveta J', 350, 19, 170]] : []), [`Digitized by ${['Google', 'VjOOglC', 'GoOgIe'][n % 3]}`, 585, 8, 160]]);
    const { texts, all } = await read(scan(pages, { title: 'Letters Home' }), 'letters.pdf');
    assert.deepEqual(texts.map((t) => t.title), ['Letters Home', 'Pages 1–40', 'Pages 41–80', 'Pages 81–90']);
    assert.ok(!texts.some((t) => t.label || t.blocks.some((b) => b.kind === 'h' && /oe|Aveta/.test(b.text))), 'a stain is no heading');
    assert.ok(!/Digitized|LETTERS HOME \d/.test(all), 'what stands under every page is not the text');
  });

  await check('Essays without a number are known by the heads over their pages', async () => {
    const names = ['ON OLD ROADS', 'ON SMALL RIVERS', 'ON TOWNS IN SNOW'], pages = [[['ESSAYS ON THE COUNTRY', 200, 18, 90]]];
    for (let n = 1; n <= 24; n++) {
      const name = names[Math.floor((n - 1) / 8)];
      pages.push((n - 1) % 8 ? [head(n % 2 ? `${name} ${n}` : `${n} ESSAYS ON THE COUNTRY`), ...body(n)] : [[name, 150, 13, middle(name, 13)], ...body(n, 200)]);
    }
    const { texts } = await read(scan(pages, { title: 'Essays on the Country' }), 'essays.pdf');
    assert.deepEqual(texts.map((t) => t.title), ['Essays on the Country', ...names]);
    assert.ok(!texts.some((t) => t.label), 'no number is made up for them');
  });

  await check('Small Roman numbers in front, common ones after them', async () => {
    const roman = ['iii', 'iv', 'v', 'vi', 'Vll', 'viii', '1x', 'x'], pages = [];
    for (const [i, r] of roman.entries()) pages.push([head(i % 2 ? `${r} THE ROAD NORTH` : `TO THE READER ${r}`), ...body(i + 60)]);
    for (let n = 1; n <= 50; n++) pages.push([head(n % 2 ? `THE ROAD NORTH ${n}` : `${n} THE ROAD NORTH`), ...body(n)]);
    const { texts } = await read(scan(pages, { title: 'The Road North' }), 'north.pdf');
    assert.deepEqual(texts.map((t) => t.title), ['The Road North', 'Pages 1–40', 'Pages 41–50']);
    const label = (page) => texts.flatMap((t) => t.blocks.flatMap((b) => [b, ...(b.pageBreaks || [])])).find((b) => b.page === page)?.pageLabel;
    assert.deepEqual([1, 5, 7, 8, 9, 58].map(label), ['iii', 'vii', 'ix', 'x', '1', '50']);
  });

  await check('No line of the text is taken for a head: not for a word that could be a number, not on a page that was cut closer', async () => {
    const pages = [], kept = [];
    for (let n = 1; n <= 24; n++) {
      const lines = body(n, 68), bare = n === 10 || n === 15;
      // Two pages without a head: the first begins with a word that can be 10 misread, the other's first line ends with one for 15.
      if (n === 10) lines[0][0] = 'To the keeper it was the same who came over it';
      if (n === 15) lines[0][0] = 'the ford was closed and nobody knew how old it is';
      if (n === 18) lines.push(['is.', 560, 10]);
      if (bare) kept.push(lines[0][0], lines[1][0]);
      pages.push([...(bare ? [] : [head(n % 2 ? `THE FORD ${n}` : `${n} THE FORD`)]), ...lines]);
    }
    // Here every head stands low, but for one page: on that one the third line of the text is where the others have their head.
    for (let n = 25; n <= 48; n++) {
      const cut = n === 40, lines = body(n, cut ? 74 : 112);
      if (cut) kept.push(...lines.slice(0, 4).map((l) => l[0]));
      pages.push([[n % 2 ? `THE FORD ${n}` : `${n} THE FORD`, cut ? 54 : 93, 12, 60], ...lines]);
    }
    const { all } = await read(scan(pages, { title: 'The Ford' }), 'ford.pdf'), text = all.replace(/\s+/g, ' ');
    for (const line of kept) assert.ok(text.includes(line.slice(0, 40)), line);
    assert.ok(/ is\./.test(text) && !/THE FORD/.test(text), 'the last word is there, and no head');
  });

  await check('Two pages that begin alike, or with one word, lose nothing; a head in small letters goes all the same', async () => {
    const pages = [], alike = { 6: 'morning', 8: 'evening' }, alone = { 10: 'To.', 15: 'is.' };
    for (let n = 1; n <= 24; n++) {
      const lines = body(n, alike[n] ? 60 : 82);
      if (alike[n]) lines[0][0] = `and when the keeper of the bridge came back in the ${alike[n]}`;
      pages.push([...(alike[n] ? [] : alone[n] ? [[alone[n], 68, 10, 60]] : [head(n % 2 ? `THE FORD ${n}` : `${n} THE FORD`)]), ...lines]);
    }
    const { all } = await read(scan(pages, { title: 'The Ford' }), 'alike.pdf'), text = all.replace(/\s+/g, ' ');
    const lost = ['came back in the morning', 'came back in the evening', 'To. ', 'is. '].filter((line) => !text.includes(line)); assert.deepEqual(lost, []);
    assert.ok(!/THE FORD/.test(text), 'no head');
    const said = 'what the keeper of the bridge wrote down', small = Array.from({ length: 24 }, (_, i) => [[said, 40, 10, 110], ...body(i + 1)]);
    assert.ok(!(await read(scan(small, { title: 'Small Letters' }), 'small.pdf')).all.includes(said), 'a head in small letters');
  });

  await check('A title stays when the part of the book has another name', async () => {
    const pages = Array.from({ length: 20 }, (_, i) => (i === 0 ? [['PREFACE', 130, 12, middle('PREFACE', 12)], ...body(1, 200)] : i === 12 ? [['CHAPTER I', 130, 12, middle('CHAPTER I', 12)], ...body(13, 200)] : [head(`THE FORD ${i + 1}`), ...body(i + 1)]));
    const one = await read(scan(pages, { title: 'One Chapter' }), 'one.pdf');
    assert.ok(one.texts.length && one.texts.every((t) => /^Pages/.test(t.title)), one.texts.map((t) => t.title).join());
    assert.ok(!one.texts.some((t) => t.blocks.some((b) => b.duplicateTitle)) && one.all.includes('PREFACE'));
    const outline = await read(scan(chapters(), { title: 'With an Outline', outline: [['First Half', 1], ['Second Half', 12]] }), 'outline.pdf');
    assert.deepEqual(outline.texts.map((t) => t.title), ['First Half', 'Second Half']);
    assert.ok(!outline.texts.some((t) => t.blocks.some((b) => b.duplicateTitle)));
  });

  await check('Sections with parts of their own, titles in the line of the number, a page number over a title', async () => {
    const opens = { 1: 'SECTION I. OF BRIDGES', 5: 'Section Il — Of Fords', 7: 'PART I', 9: 'PART II', 11: 'SECTION III. WHAT WINTER IS', 13: 'PART I', 15: 'PART II', 17: 'SECTION IV — OF ICE AND THE PEO-' }, pages = [];
    let now = '';
    for (let n = 1; n <= 20; n++) {
      if (/^S/.test(opens[n] || '')) now = opens[n].replace(/^SECTION \w+\W+/i, '');
      pages.push(opens[n] ? [[String(n), 40, 10, 195], [opens[n], 130, 12, n === 5 ? 60 : middle(opens[n], 11)], ...(n === 17 ? [['ple of the Valley', 148, 12, middle(opens[n], 11)]] : []), ...body(n, 200)] : [head(`${now} ${n}`), ...body(n)]);
    }
    const { texts } = await read(scan(pages, { title: 'Four Sections' }), 'sections.pdf');
    assert.deepEqual(texts.map((t) => `${'  '.repeat(t.depth || 0)}${t.label} ${t.title}`), ['Section 1 OF BRIDGES', 'Section 2 Of Fords', '  Part 1 Part 1', '  Part 2 Part 2', 'Section 3 WHAT WINTER IS', '  Part 1 Part 1', '  Part 2 Part 2', 'Section 4 OF ICE AND THE PEOple of the Valley']);
  });

  await check('Two volumes in one file: no part goes over the end of the first', async () => {
    const pages = Array.from({ length: 100 }, (_, i) => [head(`LETTERS HOME ${(i % 50) + 1}`), ...body(i)]);
    const { texts } = await read(scan(pages, { title: 'Two Volumes' }), 'volumes.pdf');
    assert.deepEqual(texts.map((t) => t.title), ['Pages 1–40', 'Pages 41–50', 'Pages 1–40', 'Pages 41–50']);
  });

  await check('A small picture over the words of a page makes no scan of it', async () => {
    const { texts } = await read(scan(chapters(), { title: 'With a Stamp', stamp: true }), 'stamp.pdf');
    assert.ok(!texts.some((t) => t.label));
  });

  await check('The same pages without their pictures are read as before', async () => {
    const { texts } = await read(scan(chapters(), { title: 'Set by Machine', picture: false }), 'machine.pdf');
    assert.ok(!texts.some((t) => t.label));
  });

  await check('Compact two-column scans split cleanly across narrow gutters and rule specks', async () => {
    // 5pt octavo-style two-column scan with a ~5pt center gutter (below the 7.5pt coarse gap)
    // and an occasional microscopic column-rule OCR speck sitting in the center gutter.
    const leftLines = Array.from({ length: 16 }, (_, k) =>
      k === 0
        ? 'LEFTCOLSTART The keeper recorded every cart crossing the timber bridge'
        : k === 15
          ? 'before nightfall settled over the lower valley and LEFTCOLEND.'
          : `carrying salt timber grain and lanterns toward market row ${k + 1} along`
    );
    const rightLines = Array.from({ length: 16 }, (_, k) =>
      k === 0
        ? 'RIGHTCOLSTART Meanwhile the ferryman mended his oars beside the stone'
        : k === 15
          ? 'waiting for the morning tide to lift the shallow barge RIGHTCOLEND.'
          : `wharf while lanterns flickered past the willow bend number ${k + 1} near`
    );
    const page = [];
    for (let k = 0; k < 16; k++) {
      const y = 70 + k * 9;
      // Left column ends near x=196; right column starts at x=201 (~5pt gutter)
      page.push([leftLines[k], y, 5, 36]);
      if (k === 4 || k === 9) page.push(['j', y, 0.6, 198.5]); // microscopic vertical-rule speck
      page.push([rightLines[k], y, 5, 201]);
    }
    const { all } = await read(scan([page, page, page], { title: 'Compact Two-Column Scan' }), 'twocol-compact.pdf');
    const lStart = all.indexOf('LEFTCOLSTART');
    const lEnd = all.indexOf('LEFTCOLEND');
    const rStart = all.indexOf('RIGHTCOLSTART');
    const rEnd = all.indexOf('RIGHTCOLEND');
    assert.ok(lStart >= 0 && lEnd > lStart && rStart > lEnd && rEnd > rStart, `expected left column before right column: ${all.slice(0, 400)}`);
    assert.ok(!all.slice(lStart, lEnd).includes('ferryman') && !all.slice(lStart, lEnd).includes('wharf'), 'right-column words must not interleave inside left column');
    assert.ok(!all.slice(rStart, rEnd).includes('market row'), 'left-column words must not interleave inside right column');
  });

  await check('Full-width lines whose word space falls on the gutter stay whole in wide and narrow two-column pages', async () => {
    // Word-by-word emitter matching fixed-width OCR items so a word space lands squarely on x=200.
    const wordOps = (text, y, size, x0) => {
      const ops = [];
      let x = x0;
      for (const w of text.split(' ')) {
        ops.push([w, y, size, x]);
        x += (w.length + 1) * size * 0.6;
      }
      return ops;
    };
    const fullLine = 'TITLE0 the keeper of the bridge wrote down each cart that crossed it and';
    const colL = Array.from({ length: 12 }, (_, k) =>
      k === 0
        ? 'LEFTA the boatman watched the'
        : k === 11
          ? 'river bend until dusk fell.'
          : `carrying timber grain row ${k} on`
    );
    const colR = Array.from({ length: 12 }, (_, k) =>
      k === 0
        ? 'RIGHTA the miller swept the'
        : k === 11
          ? 'stone floor before midnight.'
          : `stacking sacks of flour ${k} by`
    );
    // 1. Wide 18pt gutter (found by the older coarse pass): full-width 7pt line above, between, and below.
    const widePage = [
      ...wordOps(fullLine, 50, 7, 40),
      ...colL.flatMap((t, k) => wordOps(t, 74 + k * 11, 8, 40)),
      ...colR.flatMap((t, k) => wordOps(t, 74 + k * 11, 8, 209)),
      ...wordOps(fullLine.replace('TITLE0', 'TITLE1'), 220, 7, 40),
      ...colL.flatMap((t, k) => wordOps(t, 244 + k * 11, 8, 40)),
      ...colR.flatMap((t, k) => wordOps(t, 244 + k * 11, 8, 209)),
      ...wordOps(fullLine.replace('TITLE0', 'TITLE2'), 390, 7, 40),
    ];
    const wide = await read(scan([widePage, widePage], { title: 'Wide Gutter Full Lines' }), 'wide-full-lines.pdf');
    for (const tag of ['TITLE0', 'TITLE1', 'TITLE2']) {
      assert.ok(wide.all.includes(fullLine.replace('TITLE0', tag)), `wide-gutter page tore ${tag}: ${wide.all.slice(0, 500)}`);
    }

    // 2. Narrow ~5.5pt gutter (found by the new item-level fallback): full-width 7pt line whose space lands on x=200.
    const narrowL = Array.from({ length: 14 }, (_, k) =>
      k === 0
        ? 'NARROWL the keeper recorded every cart crossing the timber bridge'
        : k === 13
          ? 'before nightfall settled over the lower valley and meadows.'
          : `carrying salt timber grain and lanterns toward market row ${k} by`
    );
    const narrowR = Array.from({ length: 14 }, (_, k) =>
      k === 0
        ? 'NARROWR meanwhile the ferryman mended his oars beside the stone'
        : k === 13
          ? 'waiting for the morning tide to lift the shallow timber barge.'
          : `wharf while lanterns flickered past the willow bend number ${k} on`
    );
    const narrowPage = [
      ...narrowL.flatMap((t, k) => wordOps(t, 70 + k * 9, 5, 34)),
      ...narrowR.flatMap((t, k) => wordOps(t, 70 + k * 9, 5, 204)),
      ...wordOps(fullLine.replace('TITLE0', 'CAPTION1'), 210, 7, 40),
    ];
    const narrow = await read(scan([narrowPage, narrowPage], { title: 'Narrow Gutter Caption' }), 'narrow-caption.pdf');
    assert.ok(narrow.all.includes(fullLine.replace('TITLE0', 'CAPTION1')), `narrow-gutter page tore CAPTION1: ${narrow.all.slice(0, 500)}`);
  });

  await check('Term/meaning tables, filled-in forms, and verse with a narrow aligned gap stay row by row', async () => {
    // Emit word-by-word items so the left half ends right near x=192 and the right half starts at x=198
    // (a genuine ~6pt narrow aligned gap below the 7.5pt coarse segment gap, where the item-level fallback runs).
    const wordOps = (text, y, size, x0) => {
      const ops = [];
      let x = x0;
      for (const w of text.split(' ')) {
        ops.push([w, y, size, x]);
        x += (w.length + 1) * size * 0.48;
      }
      return ops;
    };
    const pairs = (rows, y0 = 70, step = 11) => {
      const rightX = Math.max(...rows.map(([l]) => 40 + l.length * 8 * 0.48)) + 4;
      return rows.flatMap(([l, r], k) => [...wordOps(l, y0 + k * step, 8, 40), ...wordOps(r, y0 + k * step, 8, rightX)]);
    };
    // 1. Term and meaning table
    const glossary = Array.from({ length: 14 }, (_, k) => [
      `TermWord${String(k).padStart(2, '0')} maritime harbour entry term ok`,
      `Meaning${String(k).padStart(2, '0')} describes the harbour tool.`,
    ]);
    const g = await read(scan([pairs(glossary)], { title: 'Glossary Narrow Gap' }), 'glossary-narrow.pdf');
    for (let k = 0; k < 14; k++) {
      const a = g.all.indexOf(`TermWord${String(k).padStart(2, '0')}`);
      const b = g.all.indexOf(`Meaning${String(k).padStart(2, '0')}`);
      const next = k < 13 ? g.all.indexOf(`TermWord${String(k + 1).padStart(2, '0')}`) : g.all.length;
      assert.ok(a >= 0 && b > a && b < next, `glossary row ${k} split into columns`);
    }

    // 2. Filled-in form
    const form = Array.from({ length: 14 }, (_, k) => [
      `FieldName${String(k).padStart(2, '0')} maritime customs ledger ok:`,
      `AnswerVal${String(k).padStart(2, '0')} recorded at Harwich`,
    ]);
    const fm = await read(scan([pairs(form)], { title: 'Form Narrow Gap' }), 'form-narrow.pdf');
    for (let k = 0; k < 14; k++) {
      const a = fm.all.indexOf(`FieldName${String(k).padStart(2, '0')}`);
      const b = fm.all.indexOf(`AnswerVal${String(k).padStart(2, '0')}`);
      const next = k < 13 ? fm.all.indexOf(`FieldName${String(k + 1).padStart(2, '0')}`) : fm.all.length;
      assert.ok(a >= 0 && b > a && b < next, `form row ${k} split into columns`);
    }

    // 3. Verse with a narrow caesura
    const verse = Array.from({ length: 14 }, (_, k) => [
      `HalfOne${String(k).padStart(2, '0')} sailing across the dark bay ok`,
      `halfTwo${String(k).padStart(2, '0')} under cold northern stars`,
    ]);
    const vs = await read(scan([pairs(verse)], { title: 'Caesura Verse' }), 'verse-caesura.pdf');
    for (let k = 0; k < 14; k++) {
      const a = vs.all.indexOf(`HalfOne${String(k).padStart(2, '0')}`);
      const b = vs.all.indexOf(`halfTwo${String(k).padStart(2, '0')}`);
      const next = k < 13 ? vs.all.indexOf(`HalfOne${String(k + 1).padStart(2, '0')}`) : vs.all.length;
      assert.ok(a >= 0 && b > a && b < next, `verse caesura line ${k} split into columns`);
    }
  });

  await check('Pure-noise OCR gibberish on boards/endpapers and prose-free leaves is dropped and recorded; real lines stay everywhere', async () => {
    const midProseLines = [
      'x^2 + y^2 = z^2', '|x| < 1', '{1, 2, 3}', 'a_1 + a_2', 'f(x) > 0 > g(y)', 'e = mc^2', 'x_{n}',
      '12 | 34 | 56 | 78',
      'Nooooooo!', 'Hmmmmm.', 'Zzzzzz.', '<He is up>', "``No,'' he",
      '*', '* *', '~', '~ o ~', '? ! ?', '( . . . )',
    ];
    const soloLeaves = [
      [['I', 140, 10, 190]],
      [['II', 140, 10, 190]],
      [['*', 140, 10, 190]],
      [['so.', 140, 10, 60]],
      [['it.', 140, 10, 60]],
      [['No.', 140, 10, 60]],
      [['He.', 140, 10, 60]],
      [['J.', 140, 10, 60]],
      [['K.', 140, 10, 60]],
      [['A', 140, 10, 60]],
      [['B', 140, 10, 60]],
      [['Go', 120, 10, 60], ['up', 140, 10, 60], ['so', 160, 10, 60]],
    ];
    const pages = [
      // Endpaper before first prose leaf: unmistakable noise dropped & recorded
      [['mmuimmmmmimi', 120, 10, 60], ["r^Yf-i ''^n'", 140, 10, 60], ["\\ 'A", 160, 10, 60]],
      // Prose page 1 containing all mid-prose examples from review
      [...body(1, 70), ...midProseLines.slice(0, 10).map((t, k) => [t, 260 + k * 14, 10, 60])],
      // Prose page 2 containing remaining mid-prose examples (ends cleanly with a period)
      [...body(2, 70), ...midProseLines.slice(10).map((t, k) => [t, 260 + k * 14, 10, 60]), ['The bridge stood quiet after dusk.', 400, 10, 60]],
      // Interior prose-free leaf after a complete sentence: multi-signal stain dropped & recorded
      [["/I'M. ^f\\JUyLhX^id I", 140, 10, 60]],
      // Prose page ending mid-sentence + interior leaf carrying a continuation -> nothing dropped between sentence halves
      [['The keeper paused beside the gate and looked at', 100, 10, 60], ...body(3, 140).slice(0, 4)],
      [["r^Yf-i ''^n'", 140, 10, 60]],
      [['waiting by the bridge in the rain.', 100, 10, 60], ...body(4, 140)],
      // Solo leaves that must ALL be kept
      ...soloLeaves,
      // Final prose leaf
      body(5, 90),
      // Rear endpaper stain dropped & recorded
      [["r^Yf-i ''^n'", 140, 10, 60]],
    ];
    const { work, all } = await read(scan(pages, { title: 'Noisy Scan Careful' }), 'noisy-scan.pdf');
    assert.ok(!all.includes('mmuimmmmmimi'), 'endpaper smear dropped');
    assert.ok(!all.includes('JUyLhX'), 'prose-free stain gibberish dropped');
    assert.ok(!all.includes("\\ 'A"), 'endpaper backslash stain dropped');
    // The line between two halves of a sentence MUST stay!
    assert.ok(all.includes("r^Yf-i ''^n'"), 'line between two halves of a sentence kept');
    // Every mid-prose example MUST stay!
    for (const line of midProseLines) {
      assert.ok(all.includes(line), `mid-prose line was dropped: ${line}`);
    }
    // Every solo-leaf example MUST stay!
    for (const expected of ['I', 'II', 'so.', 'it.', 'No.', 'He.', 'J.', 'K.', 'A', 'B', 'Go', 'up', 'so']) {
      assert.ok(all.includes(expected), `solo-leaf line was dropped: ${expected}`);
    }
    // Dropped specks recorded in work.scanSpecks with page numbers
    assert.ok(Array.isArray(work.scanSpecks) && work.scanSpecks.length >= 4, `expected scanSpecks record, got: ${JSON.stringify(work.scanSpecks)}`);
    assert.ok(work.scanSpecks.some((s) => s.page === 1 && s.text === 'mmuimmmmmimi'), 'endpaper speck recorded with page');
    assert.ok(work.scanSpecks.some((s) => s.text.includes('JUyLhX') && Number.isInteger(s.page)), 'interior prose-free stain recorded with page');
  });
} finally {
  await fs.rm(archive, { recursive: true, force: true });
}
console.log(`failed: ${failed}`);
process.exitCode = failed ? 1 : 0;
