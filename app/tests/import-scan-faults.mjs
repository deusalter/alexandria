#!/usr/bin/env node
// Repeating running heads, standalone page numbers, cut paragraphs, Latin ligatures, and
// unambiguous single-reading OCR faults across imported books, with strict guards against
// false positives, poetry, plays, verse, tables, and code.
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import AdmZip from 'adm-zip';
import { importBuffer } from '../server/import/index.mjs';
import { IMPORT_LIMITS } from '../server/import-guard.mjs';
import { mendScanFaultsInBook } from '../server/import/mend-scan.mjs';
import { buildBookVocabulary, mendBrokenWordsInBook } from '../server/import/mend-words.mjs';

let failed = 0;
async function check(name, fn) {
  try { await fn(); console.log(`PASS: ${name}`); }
  catch (e) { failed++; console.log(`FAIL: ${name}: ${e.stack || e}`); }
}

function makeEpub(title, pages, { lang = 'en', subject = '' } = {}) {
  const zip = new AdmZip();
  const add = (n, s) => zip.addFile(n, Buffer.from(s, 'utf8'));
  add('mimetype', 'application/epub+zip');
  add('META-INF/container.xml', '<?xml version="1.0"?><container version="1.0" xmlns="urn:oasis:names:tc:opendocument:xmlns:container"><rootfiles><rootfile full-path="OEBPS/content.opf" media-type="application/oebps-package+xml"/></rootfiles></container>');
  pages.forEach((bodyHtml, idx) => {
    add(`OEBPS/p${idx + 1}.xhtml`, `<?xml version="1.0" encoding="utf-8"?><html xmlns="http://www.w3.org/1999/xhtml" xml:lang="${lang}"><head><title>Page ${idx + 1}</title></head><body>${bodyHtml}</body></html>`);
  });
  add('OEBPS/nav.xhtml', `<?xml version="1.0" encoding="utf-8"?><html xmlns="http://www.w3.org/1999/xhtml" xmlns:epub="http://www.idpf.org/2007/ops"><body><nav epub:type="toc"><ol><li><a href="p1.xhtml">${title}</a></li></ol></nav></body></html>`);
  add('OEBPS/content.opf', `<?xml version="1.0" encoding="utf-8"?><package xmlns="http://www.idpf.org/2007/opf" version="3.0" unique-identifier="id"><metadata xmlns:dc="http://purl.org/dc/elements/1.1/"><dc:identifier id="id">urn:test:${title}</dc:identifier><dc:title>${title}</dc:title><dc:creator>Clara Vance</dc:creator><dc:language>${lang}</dc:language>${subject ? `<dc:subject>${subject}</dc:subject>` : ''}</metadata><manifest><item id="nav" href="nav.xhtml" media-type="application/xhtml+xml" properties="nav"/>${pages.map((_, i) => `<item id="p${i + 1}" href="p${i + 1}.xhtml" media-type="application/xhtml+xml"/>`).join('')}</manifest><spine>${pages.map((_, i) => `<itemref idref="p${i + 1}"/>`).join('')}</spine></package>`);
  return zip.toBuffer();
}

const root = await fs.mkdtemp(path.join(os.tmpdir(), 'alx-scan-faults-'));
let seq = 0;
async function importAndRead(buf, filename) {
  const dir = path.join(root, String(++seq));
  const { work } = await importBuffer(dir, buf, filename);
  const textDir = path.join(dir, 'books', work.id, 'text');
  const files = (await fs.readdir(textDir)).filter((f) => f.endsWith('.json')).sort();
  const chapters = await Promise.all(files.map(async (f) => JSON.parse(await fs.readFile(path.join(textDir, f), 'utf8'))));
  return { work, chapters };
}

try {
  await check('TXT: repeating running heads (with OCR spacing/typos) are stripped and cut paragraphs rejoined', async () => {
    const txt = [
      'The Northern Quay, or a Tale of Winter',
      '',
      'by Clara Vance',
      '',
      'Having had some time at my disposal in the harbour, I made search among the ledgers regarding the channel;',
      '',
      '2  T H E  N O R T H E R N  Q U A Y',
      '',
      'it had struck me that some foreknowledge of the tides could hardly fail to matter.',
      '',
      'I hurried down the quay, for the ferry started before eight, or rather it ought to have done so, for after rushing to the',
      '',
      'HARBOUR JOURNAL 3',
      '',
      'pier at dawn we had to wait an hour before casting off.',
      '',
      '4 THE NORTHERN QUAY',
      '',
      'All day long we watched the boats along the coast and counted the buoys as the fog cleared.',
      '',
      'HARBOUR JOURNAL 5',
      '',
      'At evening the harbour bell rang across the water and the lanterns were lit.',
      '',
      '6 THE NORTHERN QUAY',
      '',
      'HARBOUR JOURNAL 7',
      '',
      'The night was calm and the tide turned before midnight.',
    ].join('\n');

    const { chapters } = await importAndRead(Buffer.from(txt, 'utf8'), 'northern-quay.txt');
    const texts = chapters[0].blocks.map((b) => b.text);
    assert.ok(!texts.slice(2).some((t) => /THE NORTHERN QUAY|T H E N O R T H E R N|HARBOUR JOURNAL/i.test(t)), `running heads left: ${JSON.stringify(texts)}`);
    assert.ok(texts.some((t) => t.includes('regarding the channel; it had struck me')), texts.join(' || '));
    assert.ok(texts.some((t) => t.includes('rushing to the pier at dawn we had to wait')), texts.join(' || '));
    // Bylines are NOT merged into the title.
    assert.ok(texts.includes('The Northern Quay, or a Tale of Winter') && texts.includes('by Clara Vance'));
  });

  await check('EPUB: prepended running heads on page-per-file scans are stripped with inline ranges and cut paragraphs rejoined', async () => {
    const epub = makeEpub('The Stone Pier', [
      '<h1>Chapter I</h1><p>She walked down to the harbour wall in the cold wind, carrying the old lantern that</p>',
      '<p>8 THE STONE PIER <em>had belonged</em> to her grandfather for forty years. She paused near the steps and</p>',
      '<p>10 THE STONE PIER looked out across the bay where the <strong>first</strong> buoy was swinging.</p>',
      '<p>12 THE STONE PIER Nobody answered from the boat, so she turned back toward the lane.</p>',
    ]);
    const { chapters } = await importAndRead(epub, 'stone-pier.epub');
    const blocks = chapters[0].blocks;
    assert.equal(blocks.length, 2, JSON.stringify(blocks.map((b) => b.text)));
    assert.equal(
      blocks[0].text,
      'She walked down to the harbour wall in the cold wind, carrying the old lantern that had belonged to her grandfather for forty years. She paused near the steps and looked out across the bay where the first buoy was swinging.'
    );
    assert.equal(blocks[0].text.slice(blocks[0].em[0][0], blocks[0].em[0][1]), 'had belonged');
    assert.equal(blocks[0].text.slice(blocks[0].strong[0][0], blocks[0].strong[0][1]), 'first');
    assert.equal(blocks[1].text, 'Nobody answered from the boat, so she turned back toward the lane.');
  });

  await check('Repeating standalone page numbers are stripped while isolated years and refrains stay', async () => {
    const txt = [
      'The Voyage',
      'by Clara Vance',
      '',
      '1908',
      '',
      'We set out in the morning before the fog had lifted from the outer',
      '',
      '14',
      '',
      'harbour, and the bells could scarcely be heard.',
      '',
      '"Yes."',
      '',
      'The captain checked the compass and called the watch.',
      '',
      '15',
      '',
      '"Yes."',
      '',
      'By noon the wind shifted toward the north.',
      '',
      '16',
      '',
      '"Yes."',
      '',
      'At dusk the lighthouse came into view.',
      '',
      '17',
    ].join('\n');

    const { chapters } = await importAndRead(Buffer.from(txt, 'utf8'), 'voyage.txt');
    const texts = chapters[0].blocks.map((b) => b.text);
    assert.ok(texts.includes('1908'), 'isolated publication year must stay');
    assert.equal(texts.filter((t) => t === '"Yes."').length, 3, 'dialogue refrains must stay');
    for (const num of ['14', '15', '16', '17']) {
      assert.ok(!texts.includes(num), `page number ${num} should be stripped`);
    }
    assert.ok(texts.some((t) => t.includes('outer harbour, and the bells')));
  });

  await check('Ligatures and unambiguous single-reading OCR faults mend with exact offsets; ambiguous ones stay untouched', async () => {
    const epub = makeEpub('The Glass House', [
      `<h1>Chapter I</h1>
       <p>The <em>\uFB01rst</em> \uFB02oor was di\uFB03cult to \uFB01nd in the ba\uFB04ing fog; \uFB00 and \uFB06.</p>
       <p>Sometimes we ran by streams w^hich flowed across Eur^ope, though you ^ot near them and saw a p^at on the c^t with x^2.</p>
       <p>Tlie boatman said tliat he liad left liis lamp witli the keeper. "1 don't know, and 1 hate it!" Chapter 1 was short; Part 1 had two maps.</p>
       <p>He wrote {Mem., get recipe for this also.) in the margin.</p>`,
    ]);
    const { chapters } = await importAndRead(epub, 'glass-house.epub');
    const [b0, b1, b2, b3] = chapters[0].blocks;

    assert.equal(b0.text, 'The first floor was difficult to find in the baffling fog; ff and st.');
    assert.equal(b0.text.slice(b0.em[0][0], b0.em[0][1]), 'first');

    assert.ok(b1.text.includes('streams which flowed across Europe'), b1.text);
    assert.ok(b1.text.includes('you ^ot near them'), 'missing-letter ^ot stays untouched');
    assert.ok(b1.text.includes('a p^at on the c^t with x^2'), 'ambiguous caret words and math stay untouched');

    assert.equal(b2.text, 'The boatman said that he had left his lamp with the keeper. "I don\'t know, and I hate it!" Chapter 1 was short; Part 1 had two maps.');
    assert.equal(b3.text, 'He wrote {Mem., get recipe for this also.) in the margin.');
  });

  await check('Chronology years, valid dates/times/counts, and inline code spans are never altered', async () => {
    const epub = makeEpub('Chronology and Notes', [
      `<h1>Records</h1>
       <p>Page 10</p>
       <p>The journey began.</p>
       <p>Page 11</p>
       <p>The journey ended.</p>
       <p>1880</p>
       <p>The railway reached the northern valley that autumn.</p>
       <p>1890</p>
       <p>A stone bridge replaced the old timber ferry.</p>
       <p>1900</p>
       <p>The harbour wall was extended to the outer point.</p>
       <p>June 1 was sunny. At 1 am the rain began. "1 am not sure," he said.</p>
       <p>Of the ten patients, 1 had a fever and 1 was unconscious.</p>
       <p>Between midnight and 1 am only two trains ran.</p>
       <p>Children aged 2 and 1 need constant supervision.</p>
       <p>Use <code>tlie</code> as the variable name, not tlie other one.</p>`,
    ]);
    const { chapters } = await importAndRead(epub, 'chronology.epub');
    const texts = chapters[0].blocks.map((b) => b.text);
    assert.ok(!texts.includes('Page 10') && !texts.includes('Page 11'), `explicit page labels should strip: ${JSON.stringify(texts)}`);
    assert.ok(texts.includes('1880') && texts.includes('1890') && texts.includes('1900'), `years stripped: ${JSON.stringify(texts)}`);
    assert.ok(texts.includes('June 1 was sunny. At 1 am the rain began. "I am not sure," he said.'), JSON.stringify(texts));
    assert.ok(texts.includes('Of the ten patients, 1 had a fever and 1 was unconscious.'), JSON.stringify(texts));
    assert.ok(texts.includes('Between midnight and 1 am only two trains ran.'), JSON.stringify(texts));
    assert.ok(texts.includes('Children aged 2 and 1 need constant supervision.'), JSON.stringify(texts));
    assert.ok(texts.includes('Use tlie as the variable name, not the other one.'), JSON.stringify(texts));
    assert.ok(chapters[0].blocks.every((b) => !('_code' in b)), 'temporary _code ranges must not persist');

    // Markdown inline backtick code spans are also protected.
    const md = '# Notes\n\nUse `tlie` as the variable name, not tlie other one.\n';
    const { chapters: mdChaps } = await importAndRead(Buffer.from(md, 'utf8'), 'notes.md');
    assert.equal(mdChaps[0].blocks[0].text, 'Use tlie as the variable name, not the other one.');
    assert.ok(mdChaps[0].blocks.every((b) => !('_code' in b)), 'temporary _code ranges must not persist in Markdown');
  });

  await check('Poetry, plays, tables, verse, and code are never touched', async () => {
    const poemEpub = makeEpub('Songs', ['<h1>I</h1><p>Tlie \uFB01rst wind w^hich 1 heard</p>'], { subject: 'Poetry' });
    const { chapters: poemChaps } = await importAndRead(poemEpub, 'songs.epub');
    assert.equal(poemChaps[0].blocks[0].text, 'Tlie \uFB01rst wind w^hich 1 heard');

    const meta = { id: 'w-t', kind: 'novel', language: 'English', toc: [] };
    const built = [{
      filename: '001.json',
      data: {
        id: 't-t-1',
        form: 'prose',
        blocks: [
          { id: 't-t-1:1', n: 1, kind: 'verse', text: 'Tlie \uFB01rst line w^hich' },
          { id: 't-t-1:2', n: 2, kind: 'table', text: 'Tlie \uFB01rst cell', headers: [], rows: [['Tlie \uFB01rst cell']] },
          { id: 't-t-1:3', n: 3, kind: 'code', text: 'const x = tlie + 1;' },
          { id: 't-t-1:4', n: 4, kind: 'p', text: 'Tlie \uFB01rst house w^hich stood there.' },
        ],
        footnotes: [],
      },
    }];
    mendScanFaultsInBook(meta, built);
    assert.equal(built[0].data.blocks[0].text, 'Tlie \uFB01rst line w^hich');
    assert.equal(built[0].data.blocks[1].text, 'Tlie \uFB01rst cell');
    assert.equal(built[0].data.blocks[2].text, 'const x = tlie + 1;');
    assert.equal(built[0].data.blocks[3].text, 'The first house which stood there.');
  });

  await check('Linear-time mending on 60k unique short blocks and a 1 MB dense-fault paragraph, and limits before mending', async () => {
    const blocks = [];
    for (let i = 0; i < 60000; i++) {
      blocks.push({ id: `t-perf-1:${i + 1}`, n: i + 1, kind: 'p', text: `p${i.toString(36)} ${(i * 7919 % 65536).toString(16)}` });
    }
    const dense = '"Stop- watch  the  \uFB01re , please!" '.repeat(8000);
    blocks.push({ id: 't-perf-1:60001', n: 60001, kind: 'p', text: dense, em: [[1, 12], [dense.length - 20, dense.length - 2]] });
    const meta = { title: 'Linear Check', language: 'English', kind: 'novel', toc: [] };
    const built = [{ filename: '001.json', data: { id: 't-perf-1', title: 'Ch 1', form: 'prose', blocks, footnotes: [] } }];

    let vocabBuilds = 0;
    let vocab = null;
    const getVocab = () => {
      if (!vocab) {
        vocabBuilds++;
        vocab = buildBookVocabulary(built.map((t) => t.data));
      }
      return vocab;
    };

    const t0 = Date.now();
    const scanRes = mendScanFaultsInBook(meta, built, { getVocab });
    const wordRes = mendBrokenWordsInBook(meta, built, { getVocab });
    const elapsed = Date.now() - t0;

    assert.ok(elapsed < 10_000, `60k blocks + dense paragraph took too long (${elapsed} ms)`);
    assert.equal(vocabBuilds, 1, 'Book vocabulary must be built at most once across scan and broken-word passes');
    assert.equal(scanRes.count, 8000, 'All 8,000 ligatures mended');
    assert.ok(wordRes.count >= 16000, 'Double spaces and punctuation spaces mended linearly');
    const lastBlock = built[0].data.blocks.at(-1);
    assert.ok(!lastBlock.text.includes('\uFB01'), 'Ligatures removed');
    assert.ok(!lastBlock.text.includes('  '), 'Double spaces collapsed');
    assert.ok(lastBlock.text.includes('"Stop- watch'), 'Interrupted dialogue inside open quote stays untouched');
    assert.ok(!lastBlock.text.includes('stopwatch'), 'No false join inside open quote');

    // Oversized plain-text document (> maxExtractedBlocks) must fail with 413 before plain-chapter / mending passes.
    const hugeTxt = Buffer.from('x\n\n'.repeat(IMPORT_LIMITS.maxExtractedBlocks + 5), 'utf8');
    await assert.rejects(
      () => importBuffer(root, hugeTxt, 'too-many-blocks.txt'),
      (err) => err && err.statusCode === 413,
      'Plain text exceeding maxExtractedBlocks must be rejected with 413'
    );
  });

  await check('Authorial breaks in a running thought and a short opening quotation stay put', async () => {
    const thoughts = [
      'I shut the door and tried to remember',
      'whether I had ever seen the house in daylight',
      'or only imagined the colour of the bricks',
      'and then the sound of someone on the stairs',
      'a little nearer with each passing minute',
      'until I knew the steps were mine alone',
      'and the street outside was empty.',
    ];
    const lines = ['Where the tide leaves a white thread', 'under the moon', ...thoughts];
    const blocks = lines.map((text, i) => ({ id: 'p:' + i, kind: i < 2 ? 'quote' : 'p', text }));
    const data = { id: 'p', blocks };
    mendScanFaultsInBook({ language: 'English' }, [{ data }]);
    assert.deepEqual(data.blocks.map(b => b.text), lines);
    const epub = makeEpub('The Door', ['<h1>Chapter I</h1>' + thoughts.map(t => '<p>' + t + '</p>').join('')]);
    const { chapters } = await importAndRead(epub, 'door.epub');
    assert.deepEqual(chapters[0].blocks.filter(b => b.kind === 'p').map(b => b.text), thoughts);
  });

  await check('An unmarked cut needs substantial prose and must be rare throughout the book', () => {
    const line = 'The water was low and the tide was turning when the lights appeared beyond the harbour';
    const other = 'and every one of us put down our oars and listened to the sound coming from the shore.';
    for (const count of [1, 3]) {
      const chapters = Array.from({ length: count }, (_, i) => ({
        data: { id: 'c' + i, blocks: [line, other, ...Array(210).fill('We waited.')].map((text, j) => ({ id: i + ':' + j, kind: 'p', text })) },
      }));
      mendScanFaultsInBook({ language: 'English' }, chapters);
      for (const { data } of chapters) assert.equal(data.blocks[0].text, count === 1 ? line + ' ' + other : line);
    }
  });

  await check('Linear scaling on 8,000 consecutive broken-word and cut-paragraph chains', async () => {
    // 1. 8,000 consecutive broken-word joins into one paragraph (the reviewer's exact reproducer).
    const chainBlocks = Array.from({ length: 8000 }, (_, i) => ({
      id: `t-ch-1:${i + 1}`,
      n: i + 1,
      kind: 'p',
      text: `national travel through the world ${i} of inter-`,
      em: [[0, 8]],
    }));
    const chainMeta = { title: 'Chain Broken', language: 'English', kind: 'novel', toc: [] };
    const chainBuilt = [{ filename: '001.json', data: { id: 't-ch-1', title: 'Ch 1', form: 'prose', blocks: chainBlocks, footnotes: [] } }];
    const t0 = Date.now();
    const resWords = mendBrokenWordsInBook(chainMeta, chainBuilt);
    const dtWords = Date.now() - t0;
    assert.ok(dtWords < 3000, `8,000 consecutive broken-word joins took too long (${dtWords} ms)`);
    assert.equal(chainBuilt[0].data.blocks.length, 1, 'All 8,000 broken-word blocks merge into 1');
    assert.equal(resWords.count, 7999, '7,999 joins performed');
    assert.ok(chainBuilt[0].data.blocks[0].text.includes('international'), 'Broken words joined cleanly');
    assert.equal(chainBuilt[0].data.blocks[0].em.length, 8000, 'All inline em ranges preserved across chain');

    // 2. 8,000 consecutive cut-paragraph joins into one paragraph.
    const cutBlocks = Array.from({ length: 8000 }, (_, i) => ({
      id: `t-cut-1:${i + 1}`,
      n: i + 1,
      kind: 'p',
      page: i + 1,
      text: `continuing the long narrative across page ${i} without ending`,
      strong: [[0, 10]],
    }));
    const cutBuilt = [{ filename: '001.json', data: { id: 't-cut-1', title: 'Ch 1', form: 'prose', blocks: cutBlocks, footnotes: [] } }];
    const t1 = Date.now();
    const resScan = mendScanFaultsInBook(chainMeta, cutBuilt);
    const dtScan = Date.now() - t1;
    assert.ok(dtScan < 3000, `8,000 consecutive cut-paragraph joins took too long (${dtScan} ms)`);
    assert.equal(cutBuilt[0].data.blocks.length, 1, 'All 8,000 cut-paragraph blocks merge into 1');
    assert.equal(resScan.count, 7999, '7,999 cut-paragraph joins performed');
    assert.equal(cutBuilt[0].data.blocks[0].strong.length, 8000, 'All inline strong ranges preserved across chain');
  });
} finally {
  await fs.rm(root, { recursive: true, force: true });
}
console.log(`failed: ${failed}`);
process.exit(failed ? 1 : 0);
