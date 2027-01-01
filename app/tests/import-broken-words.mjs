#!/usr/bin/env node
// Broken words (¬, soft hyphens, line-end and hyphen-space breaks, cross-page splits) and stray scan spaces
// across formats, while preserving real hyphens, dashes, broken dialogue, French spacing, poetry, plays, and tables.
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import AdmZip from 'adm-zip';
import { importBuffer } from '../server/import/index.mjs';
import { mendBrokenWordsInBook } from '../server/import/mend-words.mjs';
import { typed, lines, read } from './helpers/typed-pdf.mjs';

let failed = 0;
async function check(name, fn) {
  try { await fn(); console.log(`PASS: ${name}`); }
  catch (e) { failed++; console.log(`FAIL: ${name}: ${e.stack || e}`); }
}

function makeEpub(title, bodyHtml, { lang = 'en', subject = '' } = {}) {
  const zip = new AdmZip();
  const add = (n, s) => zip.addFile(n, Buffer.from(s, 'utf8'));
  add('mimetype', 'application/epub+zip');
  add('META-INF/container.xml', '<?xml version="1.0"?><container version="1.0" xmlns="urn:oasis:names:tc:opendocument:xmlns:container"><rootfiles><rootfile full-path="OEBPS/content.opf" media-type="application/oebps-package+xml"/></rootfiles></container>');
  add('OEBPS/ch1.xhtml', `<?xml version="1.0" encoding="utf-8"?><html xmlns="http://www.w3.org/1999/xhtml" xml:lang="${lang}"><head><title>${title}</title></head><body><h1>Chapter I</h1>${bodyHtml}</body></html>`);
  add('OEBPS/nav.xhtml', `<?xml version="1.0" encoding="utf-8"?><html xmlns="http://www.w3.org/1999/xhtml" xmlns:epub="http://www.idpf.org/2007/ops"><body><nav epub:type="toc"><ol><li><a href="ch1.xhtml">Chapter I</a></li></ol></nav></body></html>`);
  add('OEBPS/content.opf', `<?xml version="1.0" encoding="utf-8"?><package xmlns="http://www.idpf.org/2007/opf" version="3.0" unique-identifier="id"><metadata xmlns:dc="http://purl.org/dc/elements/1.1/"><dc:identifier id="id">urn:test:${title}</dc:identifier><dc:title>${title}</dc:title><dc:creator>A. Novelist</dc:creator><dc:language>${lang}</dc:language>${subject ? `<dc:subject>${subject}</dc:subject>` : ''}</metadata><manifest><item id="nav" href="nav.xhtml" media-type="application/xhtml+xml" properties="nav"/><item id="c1" href="ch1.xhtml" media-type="application/xhtml+xml"/></manifest><spine><itemref idref="c1"/></spine></package>`);
  return zip.toBuffer();
}

const root = await fs.mkdtemp(path.join(os.tmpdir(), 'alx-broken-words-'));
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
  await check('EPUB: not-sign ¬, soft hyphen U+00AD (with/without space & across tags/paragraphs), and book vocabulary', async () => {
    const html = `
      <p>She stood Wait\u00AC ing by the old harbour wall, and Wait\u00ACing for the ferry.</p>
      <p>We travelled across Bukovina before dusk. Later we saw Buko\u00AC vina from the hill, and a rare Maren\u00AC thol stone.</p>
      <p>He saw <em>Wait\u00AD</em> <span>ing</span> in the lane, and Wait\u00AD ing again, and Wait\u00ADing once more.</p>
      <p>He stood by the lamp and was Wait\u00AD</p>
      <p>ing for the bell to ring.</p>
      <p>In logic, \u00ACp, \u00AC p, p \u2227 \u00AC q, and A \u00ACB stay untouched.</p>
    `;
    const { chapters } = await importAndRead(makeEpub('The Ferry', html), 'ferry.epub');
    const blocks = chapters[0].blocks;
    assert.equal(blocks[0].text, 'She stood Waiting by the old harbour wall, and Waiting for the ferry.');
    assert.equal(blocks[1].text, 'We travelled across Bukovina before dusk. Later we saw Bukovina from the hill, and a rare Marenthol stone.');
    assert.equal(blocks[2].text, 'He saw Waiting in the lane, and Waiting again, and Waiting once more.');
    assert.deepEqual(blocks[2].em, [[7, 11]], 'italic range on Wait stays exact after soft-hyphen join');
    assert.equal(blocks[3].text, 'He stood by the lamp and was Waiting for the bell to ring.');
    assert.equal(blocks[4].text, 'In logic, \u00ACp, \u00AC p, p \u2227 \u00AC q, and A \u00ACB stay untouched.');

    // Only the second boundary has evidence of a split word. Keep the first break.
    const threeParaHtml = `
      <p>It was getting late in the evening and</p>
      <p>he stood by the lamp and was Wait\u00AD</p>
      <p>ing for the bell to ring.</p>
    `;
    const { chapters: threeChaps } = await importAndRead(makeEpub('Evening', threeParaHtml), 'evening.epub');
    assert.equal(threeChaps[0].blocks.length, 2);
    assert.equal(threeChaps[0].blocks[0].text, 'It was getting late in the evening and');
    assert.equal(threeChaps[0].blocks[1].text, 'he stood by the lamp and was Waiting for the bell to ring.');
  });

  await check('EPUB: inline ranges (em, strong) and footnote refs shift accurately on within-block and cross-block mends', async () => {
    const html = `
      <p>The <em>Wait\u00AC ing</em> ferry arrived at <strong>7 : 30</strong> in the rain ; the distinct bell rang.<a epub:type="noteref" href="#n1">1</a></p>
      <p>He drew off the <em>result-</em></p>
      <p><em>ing</em> drop with <strong>care</strong>.</p>
      <aside epub:type="footnote" id="n1"><p>It was dis- tinct and clear ; indeed.</p></aside>
    `;
    const { chapters } = await importAndRead(makeEpub('The Rain', html), 'rain.epub');
    const b0 = chapters[0].blocks[0];
    assert.equal(b0.text, 'The Waiting ferry arrived at 7:30 in the rain; the distinct bell rang.');
    assert.equal(b0.text.slice(b0.em[0][0], b0.em[0][1]), 'Waiting');
    assert.equal(b0.text.slice(b0.strong[0][0], b0.strong[0][1]), '7:30');
    assert.equal(b0.refs[0].at, b0.text.length);

    const b1 = chapters[0].blocks[1];
    assert.equal(b1.text, 'He drew off the resulting drop with care.');
    assert.equal(b1.text.slice(b1.em[0][0], b1.em[0][1]), 'resulting');
    assert.equal(b1.text.slice(b1.strong[0][0], b1.strong[0][1]), 'care');

    assert.equal(chapters[0].footnotes[0].paragraphs[0], 'It was distinct and clear; indeed.');
  });

  await check('TXT: line-end hyphens, hyphen+space, cross-page splits, and real hyphens preserved', async () => {
    const txt = [
      'The Harbour',
      'by Clara Vance',
      '',
      'All needless mat-',
      'ters were settled. The well-known pilot spoke of to-day, to-mor-',
      'row, and the dark-leaved oaks beside the well- known lantern that burned to-',
      'day by the dark-',
      'leaved pier. The four dis-',
      'tinct bells rang at 7 : 30 ; indeed, the horse-',
      'shoe bay was quiet.',
      '',
      'He watched the result-',
      '',
      '14',
      '',
      'ing tide carry the boat past the wall.',
      '',
      'She paused: "Wait-" he said. "Wait-',
      'what did you mean? I thought- maybe',
      'we could do- or not do it, and Wait- John! The rope — old -- and worn - held."',
    ].join('\n');
    const { chapters } = await importAndRead(Buffer.from(txt, 'utf8'), 'harbour.txt');
    const texts = chapters[0].blocks.map((b) => b.text);
    const p0 = texts.find((t) => t.startsWith('All needless'));
    assert.ok(p0.includes('matters were settled.'), p0);
    assert.ok(p0.includes('well-known pilot'), p0);
    assert.ok(p0.includes('to-day, to-morrow'), p0);
    assert.ok(p0.includes('well-known lantern'), p0);
    assert.ok(p0.includes('burned to-day by the dark-leaved pier.'), p0);
    assert.ok(p0.includes('four distinct bells rang at 7:30; indeed, the horseshoe bay'), p0);

    const p1 = texts.find((t) => t.startsWith('He watched'));
    assert.equal(p1, 'He watched the resulting tide carry the boat past the wall.');

    const p2 = texts.find((t) => t.startsWith('She paused'));
    assert.ok(p2.includes('"Wait-" he said.'), p2);
    assert.ok(p2.includes('"Wait- what did you mean?'), p2);
    assert.ok(p2.includes('I thought- maybe'), p2);
    assert.ok(p2.includes('do- or not do it'), p2);
    assert.ok(p2.includes('Wait- John!'), p2);
    assert.ok(p2.includes('rope — old -- and worn - held.'), p2);
  });

  await check('TXT: modern book using "today" joins "to-\\nday" to "today"; narrow hyphenated prose is not verse', async () => {
    const txt = [
      'A Modern Tale',
      'by Clara Vance',
      '',
      'We walked out today along the road',
      'and saw the dis-',
      'torted trees leaning over the',
      'water. It seemed possi-',
      'bly the quietest hour we had known',
      'from dawn until to-',
      'day.',
    ].join('\n');
    const { chapters } = await importAndRead(Buffer.from(txt, 'utf8'), 'modern.txt');
    const p = chapters[0].blocks.find((b) => b.text.startsWith('We walked'));
    assert.equal(p.kind, 'p', 'hyphen-wrapped narrow prose must stay prose, not verse');
    assert.ok(p.text.includes('distorted trees'), p.text);
    assert.ok(p.text.includes('possibly the quietest'), p.text);
    assert.ok(p.text.endsWith('until today.'), p.text);
  });

  await check('French books and French guillemet quotes keep their spaces before punctuation', async () => {
    const frHtml = `
      <p>Bonjour ; comment allez-vous ? Très bien ! C’est vrai : « merci ».</p>
      <p>Nous cherchons la maison. Elle était cher\u00AC chée, ou plutôt cherchée partout, et inconn\u00AC ue.</p>
    `;
    const { chapters: frChaps } = await importAndRead(makeEpub('Le Port', frHtml, { lang: 'fr' }), 'port.epub');
    assert.equal(frChaps[0].blocks[0].text, 'Bonjour ; comment allez-vous ? Très bien ! C’est vrai : « merci ».');
    assert.equal(frChaps[0].blocks[1].text, 'Nous cherchons la maison. Elle était cherchée, ou plutôt cherchée partout, et inconnue.');

    // English book with a French guillemet quotation keeps French spacing in that paragraph.
    const mixedHtml = `
      <p>He replied in French: « Pourquoi pas ? C’est vrai ; allons-y ! »</p>
      <p>Then he answered in English ; indeed, it was late ? Yes !</p>
    `;
    const { chapters: mixChaps } = await importAndRead(makeEpub('Letters', mixedHtml, { lang: 'en' }), 'letters.epub');
    assert.equal(mixChaps[0].blocks[0].text, 'He replied in French: « Pourquoi pas ? C’est vrai ; allons-y ! »');
    assert.equal(mixChaps[0].blocks[1].text, 'Then he answered in English; indeed, it was late? Yes!');
    // French TXT without a Language header still preserves French punctuation spacing.
    const frTxt = 'Le soleil se couche sur la mer ; le vent souffle dans les arbres et les oiseaux se taisent. Pourquoi rester ici ? La nuit tombe et la route est longue ! Nous devons rentrer avant que les enfants ne se mettent en chemin.\n';
    const { chapters: frTxtChaps } = await importAndRead(Buffer.from(frTxt, 'utf8'), 'soleil.txt');
    assert.equal(frTxtChaps[0].blocks[0].text, frTxt.trim());

    // A stanza with one hyphenated line still stays verse, and interrupted dialogue across paragraphs stays apart.
    const poemTxt = 'The moon is high,\nThe sea is still,\nThe well-\nknown path climbs up the hill.\n';
    const { chapters: stanzaChaps } = await importAndRead(Buffer.from(poemTxt, 'utf8'), 'stanza.txt');
    assert.equal(stanzaChaps[0].blocks[0].kind, 'verse', 'stanza with one hyphenated line stays verse');

    const cutDialogueHtml = '<p>He asked, "Wait-</p><p>what did you say?"</p>';
    const { chapters: dlgChaps } = await importAndRead(makeEpub('Dialogue', cutDialogueHtml), 'dialogue.epub');
    assert.equal(dlgChaps[0].blocks.length, 2, 'interrupted dialogue across paragraphs must not merge');
    assert.equal(dlgChaps[0].blocks[0].text, 'He asked, "Wait-');
    assert.equal(dlgChaps[0].blocks[1].text, 'what did you say?"');

    const cutDialogueTxt = 'He asked, "Wait-\nwhat did you say?"\n';
    const { chapters: dlgTxtChaps } = await importAndRead(Buffer.from(cutDialogueTxt, 'utf8'), 'dialogue.txt');
    assert.equal(dlgTxtChaps[0].blocks[0].text, 'He asked, "Wait- what did you say?"');

    // Ambiguous interrupted dialogue whose halves could form a dictionary word stays apart across lines and paragraphs.
    const noWhereTxt = 'He said, "No-\nwhere did you go?" Then he asked, "So-\nme or him?"\n';
    const { chapters: nwTxtChaps } = await importAndRead(Buffer.from(noWhereTxt, 'utf8'), 'nowhere.txt');
    assert.equal(nwTxtChaps[0].blocks[0].text, 'He said, "No- where did you go?" Then he asked, "So- me or him?"');

    const noWhereEpub = makeEpub('NoWhere', '<p>He said, "No-</p><p>where did you go?"</p>');
    const { chapters: nwEpubChaps } = await importAndRead(noWhereEpub, 'nowhere.epub');
    assert.equal(nwEpubChaps[0].blocks.length, 2, 'ambiguous dialogue across paragraphs must not merge');
    assert.equal(nwEpubChaps[0].blocks[0].text, 'He said, "No-');
    assert.equal(nwEpubChaps[0].blocks[1].text, 'where did you go?"');

    // Mid-sentence dialogue interruption ("Please stop-\nwatch the door!") stays apart in both TXT and EPUB.
    const stopWatchTxt = 'He said, "Please stop-\nwatch the door!"\n';
    const { chapters: swTxtChaps } = await importAndRead(Buffer.from(stopWatchTxt, 'utf8'), 'stopwatch.txt');
    assert.equal(swTxtChaps[0].blocks[0].text, 'He said, "Please stop- watch the door!"');

    const stopWatchEpub = makeEpub('StopWatch', '<p>He said, "Please stop-</p><p>watch the door!"</p>');
    const { chapters: swEpubChaps } = await importAndRead(stopWatchEpub, 'stopwatch.epub');
    assert.equal(swEpubChaps[0].blocks.length, 2, 'mid-sentence interrupted dialogue across paragraphs must not merge');
    assert.equal(swEpubChaps[0].blocks[0].text, 'He said, "Please stop-');
    assert.equal(swEpubChaps[0].blocks[1].text, 'watch the door!"');

    // Single-quoted dialogue containing a plural possessive ("boys' sake") stays open and keeps the interruption.
    const boysTxt = "He said, 'For the boys' sake please stop-\nwatch the door!'\n";
    const { chapters: boysTxtChaps } = await importAndRead(Buffer.from(boysTxt, 'utf8'), 'boys.txt');
    assert.equal(boysTxtChaps[0].blocks[0].text, "He said, 'For the boys' sake please stop- watch the door!'");

    const boysEpub = makeEpub('Boys', "<p>He said, 'For the boys' sake please stop-</p><p>watch the door!'</p>");
    const { chapters: boysEpubChaps } = await importAndRead(boysEpub, 'boys.epub');
    assert.equal(boysEpubChaps[0].blocks.length, 2, 'single-quoted dialogue with plural possessive must not merge');
    assert.equal(boysEpubChaps[0].blocks[0].text, "He said, 'For the boys' sake please stop-");
    assert.equal(boysEpubChaps[0].blocks[1].text, "watch the door!'");

    // Single-quoted dialogue starting with "Round" or "Cause" also stays open.
    const roundTxt = "He said, 'Round the bend please stop-\nwatch the door!'\n";
    const { chapters: roundChaps } = await importAndRead(Buffer.from(roundTxt, 'utf8'), 'round.txt');
    assert.equal(roundChaps[0].blocks[0].text, "He said, 'Round the bend please stop- watch the door!'");

    // Outside dialogue, a real line-broken compound still joins cleanly.
    const outsideTxt = 'He checked his stop-\nwatch at noon.\n';
    const { chapters: outChaps } = await importAndRead(Buffer.from(outsideTxt, 'utf8'), 'outside.txt');
    assert.equal(outChaps[0].blocks[0].text, 'He checked his stopwatch at noon.');
  });

  await check('Poetry, plays, tables, and code blocks are never altered', async () => {
    const poetryHtml = `<p>Wait\u00AC ing ; the wind blows ? Yes !</p>`;
    const { chapters: poemChaps } = await importAndRead(
      makeEpub('Songs of the Pier', poetryHtml, { lang: 'en', subject: 'Poetry' }),
      'songs.epub'
    );
    assert.equal(poemChaps[0].blocks[0].text, 'Wait\u00AC ing ; the wind blows ? Yes !');

    const playHtml = `<p>HORATIO : Wait\u00AC ing ; who goes there ?</p>`;
    const { chapters: playChaps } = await importAndRead(
      makeEpub('A Tragedy', playHtml, { lang: 'en', subject: 'Drama' }),
      'play.epub'
    );
    assert.equal(playChaps[0].blocks[0].text, 'HORATIO : Wait\u00AC ing ; who goes there ?');

    // Direct unit check on table, verse, code inside a prose book.
    const meta = { id: 'w-t', kind: 'novel', language: 'English', toc: [] };
    const built = [{
      filename: '001.json',
      data: {
        id: 't-t-1',
        form: 'prose',
        blocks: [
          { id: 't-t-1:1', n: 1, kind: 'verse', text: 'Wait\u00AC ing ;' },
          { id: 't-t-1:2', n: 2, kind: 'table', text: 'dis- tinct ;', headers: [], rows: [['dis- tinct ;']] },
          { id: 't-t-1:3', n: 3, kind: 'code', text: 'x = wait- ing ;' },
          { id: 't-t-1:4', n: 4, kind: 'p', text: 'He was Wait\u00AC ing ; then he left.' },
        ],
        footnotes: [],
      },
    }];
    mendBrokenWordsInBook(meta, built);
    assert.equal(built[0].data.blocks[0].text, 'Wait\u00AC ing ;');
    assert.equal(built[0].data.blocks[1].text, 'dis- tinct ;');
    assert.equal(built[0].data.blocks[2].text, 'x = wait- ing ;');
    assert.equal(built[0].data.blocks[3].text, 'He was Waiting; then he left.');
  });

  await check('¬ and U+00AD with spaces or line ends join non-dictionary words while logic, code, formulas and unconfirmed mid-line hyphens stay untouched', async () => {
    const meta = { id: 'w-logic', kind: 'novel', language: 'English', toc: [] };
    const built = [{
      filename: '001.json',
      data: {
        id: 't-logic-1',
        form: 'prose',
        blocks: [
          { id: 't-logic-1:1', n: 1, kind: 'p', text: 'Wait\u00AC ing, fanning themselves while waiting on the steps.' },
          { id: 't-logic-1:2', n: 2, kind: 'p', text: 'A rare Kestrel\u00AC\nling flew past a Maren\u00AD\nthol lantern and a warm\u00AD ing fire.' },
          { id: 't-logic-1:3', n: 3, kind: 'p', text: 'They kept wait- ing for the bell, but linger- ing was never printed whole here.' },
          { id: 't-logic-1:4', n: 4, kind: 'p', text: 'In logic we write p \u2227 \u00AC q, \u00AC p, A \u00ACB, and A\u00ACB without joining them.' },
          { id: 't-logic-1:5', n: 5, kind: 'p', text: 'Inline code a\u00AC b and formula $x\u00AC y$ stay, while Wait\u00AC ing joins.', _code: [[12, 16]] },
          { id: 't-logic-1:6', n: 6, kind: 'code', text: 'Wait\u00AC ing && wait\u00AD ing' },
          { id: 't-logic-1:7', n: 7, kind: 'math', text: 'p \u2227 \u00AC q \\implies x\u00AC y' },
          { id: 't-logic-1:8', n: 8, kind: 'formula', text: 'a\u00AC b = c\u00AD d' },
        ],
        footnotes: [],
      },
    }];
    mendBrokenWordsInBook(meta, built);
    const b = built[0].data.blocks;
    assert.equal(b[0].text, 'Waiting, fanning themselves while waiting on the steps.');
    assert.equal(b[1].text, 'A rare Kestrelling flew past a Marenthol lantern and a warming fire.');
    assert.equal(b[2].text, 'They kept waiting for the bell, but linger- ing was never printed whole here.');
    assert.equal(b[3].text, 'In logic we write p \u2227 \u00AC q, \u00AC p, A \u00ACB, and A\u00ACB without joining them.');
    assert.equal(b[4].text, 'Inline code a\u00AC b and formula $x\u00AC y$ stay, while Waiting joins.');
    assert.equal(b[4]._code, undefined, 'temporary _code ranges stripped after mending');
    assert.equal(b[5].text, 'Wait\u00AC ing && wait\u00AD ing');
    assert.equal(b[6].text, 'p \u2227 \u00AC q \\implies x\u00AC y');
    assert.equal(b[7].text, 'a\u00AC b = c\u00AD d');

    // EPUB inline <code> inside prose also protects `a¬ b` while mending prose beside it.
    const epubHtml = '<p>See <code>a\u00AC b</code> beside Wait\u00AC ing, p \u2227 \u00AC q, \u00AC p, and A \u00ACB.</p>';
    const { chapters } = await importAndRead(makeEpub('Logic Notes', epubHtml), 'logic.epub');
    assert.equal(chapters[0].blocks[0].text, 'See a\u00AC b beside Waiting, p \u2227 \u00AC q, \u00AC p, and A \u00ACB.');
  });

  await check('PDF: broken word across a page break (re- / pels) is rejoined with pageBreaks preserved', async () => {
    const p1 = [
      'The boatman knew the river and the keeper knew the',
      'bridge, and in the evening the cold wind always re-',
    ];
    const p2 = [
      'pels every traveller who comes down to the quay.',
    ];
    const ch = await read(path.join(root, 'pdf-cross'), typed([lines(p1), lines(p2)]));
    assert.ok(ch.blocks.some((b) => b.text.includes('always repels every traveller')), JSON.stringify(ch.blocks));
  });

  await check('Stray space before full stop, short French .txt, leading lowercase elision, and HTML/EPUB <br/> line hyphens', async () => {
    // 1. Stray space before sentence-final full stop removed; spaced ellipses, decimals, and spaced letter expressions stay intact.
    const dotTxt = 'Answer . Yes! And wait . . . done. Value 3 .5 stays. Spaced a . b . c and A . B . C stay.\n';
    const { chapters: dotChaps } = await importAndRead(Buffer.from(dotTxt, 'utf8'), 'dots.txt');
    assert.equal(dotChaps[0].blocks[0].text, 'Answer. Yes! And wait . . . done. Value 3 .5 stays. Spaced a . b . c and A . B . C stay.');

    // 2. Very short French .txt without a Language header preserves spaces before ! and ?, while short English cleans them.
    const shortFr = 'Bonjour ! Comment allez-vous ?\n';
    const { chapters: frShortChaps } = await importAndRead(Buffer.from(shortFr, 'utf8'), 'bonjour.txt');
    assert.equal(frShortChaps[0].blocks[0].text, 'Bonjour ! Comment allez-vous ?');
    const shortEn = 'Hello ! How are you ?\n';
    const { chapters: enShortChaps } = await importAndRead(Buffer.from(shortEn, 'utf8'), 'hello.txt');
    assert.equal(enShortChaps[0].blocks[0].text, 'Hello! How are you?');

    // 3. Leading lowercase elision apostrophe outside dialogue does not open a quote or block line-hyphen joins.
    const elisionTxt = "He went 'round the corner with a stop-\nwatch.\n";
    const { chapters: elisionChaps } = await importAndRead(Buffer.from(elisionTxt, 'utf8'), 'elision.txt');
    assert.equal(elisionChaps[0].blocks[0].text, "He went 'round the corner with a stopwatch.");

    // 4. Visible hyphen immediately before an explicit <br/> joins in both EPUB and HTML prose.
    const brHtml = '<html lang="en"><body><h1>Chapter I</h1><p>Wait-<br/>ing for dawn.</p><div>She was wait-<br/>ing too.</div></body></html>';
    const { chapters: htmlBrChaps } = await importAndRead(Buffer.from(brHtml, 'utf8'), 'br.html');
    assert.equal(htmlBrChaps[0].blocks[0].text, 'Waiting for dawn.');
    assert.equal(htmlBrChaps[0].blocks[1].text, 'She was waiting too.');

    const { chapters: epubBrChaps } = await importAndRead(makeEpub('Dawn', '<p>Wait-<br/>ing for dawn.</p>'), 'dawn.epub');
    assert.equal(epubBrChaps[0].blocks[0].text, 'Waiting for dawn.');
  });
} finally {
  await fs.rm(root, { recursive: true, force: true });
}
console.log(`failed: ${failed}`);
process.exit(failed ? 1 : 0);
