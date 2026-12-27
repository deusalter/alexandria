#!/usr/bin/env node
// Tests for print PDF exporter and English hyphenation engine.
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';

import { ensureArchiveLayout } from '../server/archive.mjs';
import { createManuscript, saveManuscriptChapter } from '../server/writes.mjs';
import { atomicWriteJson, safeResolve } from '../server/fs-atomic.mjs';
import { buildBook, exportManuscriptPdf, TRIM_SIZES } from '../server/export/pdf.mjs';
import { hyphenateIn, hyphenateText, hyphenateWord } from '../server/export/hyphenate.mjs';
import { bookWay } from '../server/export/script.mjs';
import { getExportOptions } from '../server/export/options.mjs';

let failed = 0;

async function check(name, fn) {
  try {
    await fn();
    console.log(`PASS ${name}`);
  } catch (err) {
    failed += 1;
    const msg = err && err.message ? err.message.replace(/\s+/g, ' ').trim() : String(err);
    console.log(`FAIL ${name} — ${msg}`);
  }
}

function parsePdfMediaBoxes(buffer) {
  const raw = buffer.toString('latin1');
  assert.ok(raw.startsWith('%PDF-'), 'Output buffer is not a valid PDF');
  const boxes = [];
  for (const m of raw.matchAll(/\/MediaBox\s*\[\s*([\d.]+)\s+([\d.]+)\s+([\d.]+)\s+([\d.]+)\s*\]/g)) {
    boxes.push({
      x: parseFloat(m[1]),
      y: parseFloat(m[2]),
      w: parseFloat(m[3]),
      h: parseFloat(m[4]),
    });
  }
  return boxes;
}

const tmpDir = await fs.mkdtemp(path.join(os.tmpdir(), 'alex-export-pdf-'));

try {
  await ensureArchiveLayout(tmpDir);

  await atomicWriteJson(safeResolve(tmpDir, 'scholar', 'sources', 'plato.json'), {
    id: 'plato-phaedrus',
    type: 'book',
    title: 'Phaedrus',
    author: [{ literal: 'Plato' }],
    publisher: 'Oxford University Press',
    issued: { 'date-parts': [[2002]] },
  });

  const msId = 'ms-print-test';
  const msDir = safeResolve(tmpDir, 'manuscripts', msId);
  await atomicWriteJson(safeResolve(msDir, 'manuscript.json'), {
    id: msId,
    title: 'The Northern Soundings',
    subtitle: 'Notes on Charts and Memory',
    byline: 'Clara Fenwick',
    kind: 'novel',
    epigraph: {
      text: 'Nothing on a nautical chart speaks louder than an empty bay.',
      source: 'Admiralty Manual, 1857',
    },
    parts: [{ n: 1, title: 'Outer Skerries' }],
    chapters: [
      { n: 2, title: 'Benchmarks', part: 1, file: '02-benchmarks.md' },
      { n: 1, title: 'White Paper', part: 1, file: '01-white-paper.md' },
    ],
  });

  const longParagraph =
    'In 1894 the extraordinary hydrographical expedition measured the northern coastline through wintertime squalls and phosphorescent meteorological disturbances, recording every depth with unhurried precision. '.repeat(14);

  await fs.writeFile(
    safeResolve(msDir, '02-benchmarks.md'),
    [
      'Every coast begins with a mark cut into stone above the highest tide.[^1]',
      '',
      '<!-- private note to self: never print -->',
      '',
      longParagraph + ' [@plato-phaedrus, 274b]',
      '',
      '> What the white whale was to Ahab, has been hinted; what, at times, he was to me, as yet remains unsaid.',
      '',
      '***',
      '',
      '## On Doubts Kept Visible',
      '',
      'By noon the mist lifted across the firth, clearing the granite coping along the harbour wall.',
      '',
      '[^1]: First cut into granite in 1894; see *Admiralty Ledger* (1895).',
    ].join('\n'),
    'utf8'
  );

  await fs.writeFile(
    safeResolve(msDir, '01-white-paper.md'),
    [
      '| Midway upon the journey of our life',
      '| I found myself within a forest dark,',
      '| For the straightforward pathway had been lost.',
      '',
      'When fog settled over the outer skerries, the chart held nothing but white paper and a date in pencil.',
    ].join('\n'),
    'utf8'
  );

  const { manuscript: emptyMs } = await createManuscript(tmpDir, { title: 'Empty Print Book', kind: 'essay' });

  await check('options catalog includes pdf format with trim sizes and bundled book typefaces', async () => {
    const opts = getExportOptions();
    const pdfOpt = opts.formats.find((f) => f.id === 'pdf');
    assert.ok(pdfOpt, 'Missing pdf entry in export options');
    assert.equal(pdfOpt.mimeType, 'application/pdf');
    const trims = pdfOpt.options.find((o) => o.id === 'trimSize').choices.map((c) => c.id);
    assert.ok(trims.includes('6x9') && trims.includes('5x8') && trims.includes('trade-uk') && trims.includes('a5'));
  });

  await check('English hyphenator uses TeX/Liang patterns without breaking short words, acronyms, silent -ed/-es, digraphs, or URLs', async () => {
    assert.equal(hyphenateWord('short'), 'short');
    assert.equal(hyphenateWord('HTML'), 'HTML');
    const hyd = hyphenateWord('hydrographical');
    assert.ok(hyd.includes('\u00AD'), `Expected soft hyphens in ${hyd}`);
    assert.equal(hyd.replace(/\u00AD/g, ''), 'hydrographical');
    // Must not mis-hyphenate single-syllable -ed/-es words or leave 2-letter right orphans (TeX righthyphenmin=3)
    for (const noBreak of ['watched', 'called', 'seemed', 'looked', 'clothes', 'needed', 'preacher', 'hatchet', 'clinched', 'tallest', 'Crossed', 'Wretched', 'moored', 'showed', 'crushed']) {
      assert.equal(hyphenateWord(noBreak), noBreak, `Unexpected break in ${noBreak}: ${hyphenateWord(noBreak).replace(/\u00AD/g, '-')}`);
    }
    const expectedBreaks = {
      leaning: 'lean-ing',
      seemingly: 'seem-ingly',
      sleeping: 'sleep-ing',
      pressure: 'pres-sure',
      restless: 'rest-less',
      sometimes: 'some-times',
      anything: 'any-thing',
      uninterruptedly: 'un-in-ter-rupt-edly',
    };
    for (const [word, expected] of Object.entries(expectedBreaks)) {
      assert.equal(hyphenateWord(word).replace(/\u00AD/g, '-'), expected, `Bad TeX hyphenation for ${word}`);
    }
    for (const w of ['weather', 'nothing', 'merchant', 'benchmark', 'measurements']) {
      const h = hyphenateWord(w);
      assert.equal(h.replace(/\u00AD/g, ''), w);
      assert.ok(!/(?:t\u00ADh|c\u00ADh|s\u00ADh|p\u00ADh)/i.test(h), `Split digraph in ${w}: ${h}`);
    }
    const line = hyphenateText('Visit https://example.org/extraordinary for extraordinary measurements.');
    assert.ok(line.includes('https://example.org/extraordinary'), 'URL was corrupted by hyphenation');
    assert.ok(line.includes('ex\u00ADtra\u00ADor'), 'Long prose word was not hyphenated');
  });

  await check('a book is broken by the rules of the language its words are in, and one without rules is left whole', async () => {
    const DE = 'Eine wunderbare Heiterkeit hat meine ganze Seele eingenommen, gleich den süßen Frühlingsmorgen, die ich mit ganzem Herzen genieße. Ich bin allein und freue mich meines Lebens in dieser Gegend, die für solche Seelen geschaffen ist wie die meine. Ich bin so glücklich, mein Bester, so ganz in dem Gefühle von ruhigem Dasein versunken, daß meine Kunst darunter leidet. Ich könnte jetzt nicht zeichnen, nicht einen Strich.';
    const LA = 'Gallia est omnis divisa in partes tres, quarum unam incolunt Belgae, aliam Aquitani, tertiam qui ipsorum lingua Celtae, nostra Galli appellantur. Hi omnes lingua, institutis, legibus inter se differunt. Horum omnium fortissimi sunt Belgae, propterea quod a cultu atque humanitate provinciae longissime absunt, minimeque ad eos mercatores saepe commeant atque ea quae ad effeminandos animos pertinent important, proximique sunt Germanis, qui trans Rhenum incolunt, quibuscum continenter bellum gerunt.';
    const EN = 'Some years ago, never mind how long precisely, having little or no money in my purse, and nothing particular to interest me on shore, I thought I would sail about a little and see the watery part of the world. It is a way I have of driving off the spleen and regulating the circulation. ';
    // Danish and Norwegian share most of their small words; a few tell them apart.
    const NO = 'Det er så underlig å stå her i stuen og se ut over hagen mens regnet faller stille mot trærne. Han har ofte sagt til meg at vi aldri burde ha reist fra byen, men jeg visste at det var nødvendig for oss begge. Når kvelden kommer og alt blir stille i huset, tenker jeg på alle de årene vi har tilbrakt sammen og på det som ennå ligger foran oss. Der er det ikke alltid lett å vite hva som er rett.';
    const NN = 'Det er så underleg å stå her i stova og sjå ut over hagen medan regnet fell stilt mot trea. Han har ofte sagt til meg at vi aldri burde ha reist frå byen, men eg visste at det var naudsynt for oss begge. Når kvelden kjem og alt vert stilt i huset, tenkjer eg på alle dei åra vi har vore saman og på det som enno ligg framfor oss. Der er det ikkje alltid lett å vite kva som er rett.';
    const DA = 'Det er så underligt at stå her i stuen og se ud over haven, mens regnen falder stille mod træerne. Han har ofte sagt til mig, at vi aldrig burde være rejst fra byen, men jeg vidste, at det var nødvendigt for os begge. Når aftenen kommer, og alt bliver stille i huset, tænker jeg på alle de år, vi har tilbragt sammen, og på det, som endnu ligger foran os. Der er det ikke altid let at vide, hvad der er ret.';
    const SV = 'Han såg på mig länge innan han svarade. Det blev inte alls som vi hade tänkt oss, sade han till slut och lutade sig tillbaka i stolen. Efter allt arbete under våren trodde jag verkligen att styrelsen skulle lyssna på oss, men nu verkar det som om de redan har bestämt sig. Jag lade pennan på bordet och försökte hitta något att säga, men orden fastnade i halsen på mig. Vi satt tysta en lång stund medan klockan slog nio i rummet intill. Sedan reste han sig, tog sin väska och gick ut i korridoren utan att se sig om.';
    // What another language's names and quotations bring along does not change it, nor do the words Dutch shares with Danish.
    const TOWNS = 'I løbet af sommeren rejste han flere gange til Göteborg og Malmö for at besøge venner og tale med forfattere fra Södermanland og Östergötland. Han mente, at samtalen mellem landene var vigtig, og at man burde kende både historien og sproget hos sine naboer. Når han kom tilbage til kontoret om mandagen, skrev han lange notater om alt det, han havde set og hørt undervejs.';
    const NL = 'Men kan zich afvragen waarom de steden in de lage landen zich zo snel hebben kunnen ontwikkelen, terwijl de omstandigheden op het platteland lange tijd moeilijk bleven. Om dit beter te begrijpen, moet men nu eerst kijken naar de handel over de rivieren en de manier waarop de burgers zich organiseerden. Er bestond namelijk een netwerk van gilden en markten waar men op vaste dagen bijeenkwam om goederen af te zetten.';
    const FI = 'Vanha mies istui rannalla ja katseli merta. Tuuli oli tyyntynyt, ja veneet keinuivat hiljaa laiturin vieressä. Hän ajatteli niitä vuosia, jolloin kylässä oli vielä koulu ja kauppa, ja lapset juoksivat pitkin tietä iltaisin. Nyt talot olivat tyhjiä, ja vain muutama ikkuna loisti pimeässä. Silti hän ei olisi halunnut asua missään muualla, sillä täällä hän tunsi jokaisen kiven ja jokaisen puun, ja meri puhui hänelle joka aamu samalla äänellä kuin ennenkin.';
    const told = (rawText, language) => bookWay({ title: 'A', language, chapters: [{ rawText }] }).lang;
    assert.deepEqual([told(DE), told(LA), told(EN.repeat(3)), told(EN.repeat(5) + DE + EN.repeat(4)), told('Guten Tag und willkommen'), told(DE, 'en'), told(NO), told(NN), told(DA), told(SV), told(SV + ' Hvad han menade dermed fick ingen af oss veta.')], ['de', 'la', 'en', 'en', 'en', 'en', 'no', 'no', 'da', 'sv', 'sv']);
    assert.deepEqual([told(TOWNS), told(NN.replace('byen', 'Göteborg')), told(`${NN} ${DE} ${NN} ${NN}`), told(`${DA} ${DE} ${DA} ${DA}`), told(NL), told(FI)], ['da', 'no', 'no', 'da', 'nl', 'en']);
    const id = 'ms-print-german', dir = safeResolve(tmpDir, 'manuscripts', id);
    await atomicWriteJson(safeResolve(dir, 'manuscript.json'), { id, title: 'Werther', kind: 'novel', parts: [], chapters: [{ id: id + '/01', n: 1, title: 'Erstes Buch', file: '01.md' }] });
    await fs.writeFile(safeResolve(dir, '01.md'), `${DE}\n\nMehr dazu unter https://example.org/straßenbahnhaltestelle und www.straßenbahnhaltestelle.de oder WWW.STRASSENBAHNHALTESTELLE.DE steht nichts.\n\nDie *Straßenbahnhaltestelle* und die wunderbare[^1] Ordnung der **Gesellschaftsordnung** in der UNESCO, ein Frei\u00ADheitsgedanke, eine Freundschaft\n\n[^1]: Eine Anmerkung.\n`);
    const html = (await buildBook(tmpDir, id, {})).html.replace(/<span class="held">([^<]*)<\/span>|<wbr>/g, '$1'), plain = html.replaceAll('\u00AD', '-');
    assert.match(html, /<html lang="de"/); assert.ok(plain.includes('Früh-lings-mor-gen') && plain.includes('ge-schaf-fen'), 'broken as German is'); assert.ok(html.includes('https://example.org/straßenbahnhaltestelle') && html.includes('www.straßenbahnhaltestelle.de') && html.includes('WWW.STRASSENBAHNHALTESTELLE.DE'), 'an address is whole');
    for (const word of ['<em>Stra-ßen-bahn-hal-te-stelle</em>', ' wun-der-bare', '<strong>Ge-sell-schafts-ord-nung</strong>', ' UNESCO,', ' Frei-heitsgedanke,', 'Freundschaft</p>']) assert.ok(plain.includes(word), word + ' in italics, before a note, whole at the end: ' + plain.slice(plain.indexOf('Mehr dazu'), plain.indexOf('Mehr dazu') + 700));
    assert.equal((await hyphenateIn('fi'))('kirjastonhoitaja ja talonpoika'), 'kirjastonhoitaja ja talonpoika'); assert.equal((await hyphenateIn('en-GB'))('extraordinary'), hyphenateText('extraordinary'));
  });

  await check('Print PDF (6x9 trade, EB Garamond) renders exact trim MediaBox, recto chapter openings, and footnotes', async () => {
    const res = await exportManuscriptPdf(tmpDir, msId, {
      trimSize: '6x9',
      font: 'EB Garamond',
      publisher: 'Leith Press',
      rectoChapters: true,
    });

    assert.equal(res.filename, 'the-northern-soundings.pdf');
    assert.equal(res.contentType, 'application/pdf');
    assert.equal(res.trimSize, '6x9');
    assert.equal(res.chapterCount, 2);
    assert.equal(res.footnoteCount, 2);
    assert.ok(res.buffer.length > 20000, `PDF unexpectedly small: ${res.buffer.length} bytes`);

    const boxes = parsePdfMediaBoxes(res.buffer);
    assert.equal(boxes.length, res.pageCount, `MediaBox count (${boxes.length}) != reported pageCount (${res.pageCount})`);
    for (const box of boxes) {
      assert.ok(Math.abs(box.w - 432) < 1.5 && Math.abs(box.h - 648) < 1.5, `Expected 6x9in (432x648pt), got ${box.w}x${box.h}`);
    }

    // Every chapter and Bibliography must open on a recto (odd physical page)
    assert.equal(res.chapterStarts.length, 3, `Expected 2 chapters + Bibliography, got ${JSON.stringify(res.chapterStarts)}`);
    assert.equal(res.chapterStarts[0].title, 'Benchmarks', 'Array chapter order was not honored');
    assert.equal(res.chapterStarts[1].title, 'White Paper');
    assert.equal(res.chapterStarts[2].title, 'Bibliography');
    for (const st of res.chapterStarts) {
      assert.equal(st.side, 'recto', `${st.title} opened on ${st.side} instead of recto`);
      assert.equal(st.physicalPage % 2, 1, `${st.title} physicalPage ${st.physicalPage} is not odd`);
    }
  });

  await check('Print PDF supports alternate trim sizes (5x8 pocket trade) and Libertinus Serif without half-title', async () => {
    const res = await exportManuscriptPdf(tmpDir, emptyMs.id, {
      trimSize: '5x8',
      font: 'Libertinus Serif',
      includeHalfTitle: false,
      rectoChapters: false,
    });

    const boxes = parsePdfMediaBoxes(res.buffer);
    assert.equal(boxes.length, 1);
    assert.ok(Math.abs(boxes[0].w - 360) < 1.5 && Math.abs(boxes[0].h - 576) < 1.5, `Expected 5x8in (360x576pt), got ${boxes[0].w}x${boxes[0].h}`);
  });

  await check('Print PDF splits multi-page poems, blockquotes, lists, and code blocks without clipping or losing words', async () => {
    const longMsId = 'ms-long-blocks';
    const longMsDir = safeResolve(tmpDir, 'manuscripts', longMsId);
    await atomicWriteJson(safeResolve(longMsDir, 'manuscript.json'), {
      id: longMsId,
      title: 'Long Blocks </script> & Edge Cases',
      byline: 'Clara Fenwick',
      kind: 'novel',
      chapters: [
        { n: 1, title: 'In Which the Keeper Sets Out Across the Frozen Harbour and Finds That Nothing There Is as It Was Left Before', file: '01-poem.md' },
        { n: 2, title: '', file: '02-quote.md' },
        { n: 3, title: 'Inventory & Listing', file: '03-list-code.md' },
      ],
    });
    const poem = Array.from({ length: 70 }, (_, i) => `| Stanza line number ${i + 1} holds its exact place on the printed sheet.`).join('\n');
    const longQuote = Array.from({ length: 14 }, (_, i) =>
      `> Quoted paragraph ${i + 1} continues at substantial length so that the long letter must flow cleanly across several printed pages without losing a single sentence or slicing across a baseline of type in the margin. Again, paragraph ${i + 1} insists that every line survives.`
    ).join('\n>\n');
    const longList = Array.from({ length: 60 }, (_, i) => `${i + 1}. Ordered ledger entry number ${i + 1} with enough detail to span two pages.`).join('\n');
    const longCode = '```\n' + Array.from({ length: 70 }, (_, i) => `const entry_${i + 1} = "line_${i + 1}";`).join('\n') + '\n```';

    await fs.writeFile(safeResolve(longMsDir, '01-poem.md'), poem, 'utf8');
    await fs.writeFile(safeResolve(longMsDir, '02-quote.md'), longQuote, 'utf8');
    await fs.writeFile(safeResolve(longMsDir, '03-list-code.md'), `${longList}\n\n${longCode}`, 'utf8');

    const res = await exportManuscriptPdf(tmpDir, longMsId, {
      trimSize: '6x9',
      includeHalfTitle: false,
      rectoChapters: false,
      fontSizePt: 11,
    });

    assert.equal(res.overflowSheets, 0, `Expected 0 overflowing sheets, got ${res.overflowSheets}`);
    // 70-line poem (>=2 pages) + 14-para quote (>=3 pages) + 60-item list (>=2 pages) + 70-line code (>=2 pages)
    assert.ok(res.pageCount >= 8, `Expected multi-page pagination >= 8 pages, got ${res.pageCount}`);
    // Markdown syntax tokens (`|`, `>`, `1.`..`60.`, fence markers) are stripped from rendered text; verify all real prose words survive
    const syntaxTokens = 70 + 14 + 13 + 60 + 2;
    assert.ok(res.placedWords >= res.wordCount - syntaxTokens, `Lost words during pagination: placed ${res.placedWords} < expected ${res.wordCount - syntaxTokens}`);
  });

  await check('Print PDF splits multi-page poems and lists nested inside blockquotes without clipping', async () => {
    const nestedId = 'ms-nested-blocks';
    const nestedDir = safeResolve(tmpDir, 'manuscripts', nestedId);
    await atomicWriteJson(safeResolve(nestedDir, 'manuscript.json'), {
      id: nestedId,
      title: 'Quoted Verse and Lists',
      kind: 'novel',
      chapters: [
        { n: 1, title: '', file: '01-quoted-poem.md' },
        { n: 2, title: 'Quoted List', file: '02-quoted-list.md' },
      ],
    });
    const quotedPoem = Array.from({ length: 70 }, (_, i) => `> | Quoted stanza line ${i + 1} stays inside the book margin.`).join('\n');
    const quotedList = Array.from({ length: 70 }, (_, i) => `> - Quoted list item ${i + 1} continues onto the next page cleanly.`).join('\n');
    await fs.writeFile(safeResolve(nestedDir, '01-quoted-poem.md'), quotedPoem, 'utf8');
    await fs.writeFile(safeResolve(nestedDir, '02-quoted-list.md'), quotedList, 'utf8');

    const res = await exportManuscriptPdf(tmpDir, nestedId, {
      trimSize: '6x9',
      includeHalfTitle: false,
      rectoChapters: false,
    });

    assert.equal(res.overflowSheets, 0, `Expected 0 overflowing sheets for nested blockquote blocks, got ${res.overflowSheets}`);
    assert.ok(res.pageCount >= 4, `Expected >= 4 pages for 70-line quoted poem + 70-item quoted list, got ${res.pageCount}`);
    assert.equal(res.chapterStarts[0].title, 'Chapter I', 'Untitled novel chapter running head should use Roman numerals');
    // Subtract `>` and `|` / `-` Markdown markers (2 per line * 140 lines = 280)
    assert.ok(res.placedWords >= res.wordCount - 280, `Lost words in quoted poem/list: placed ${res.placedWords} < expected ${res.wordCount - 280}`);

    // Quoted paragraphs followed by a list of long 60-word items must not force-clip the first item at the page foot
    const letterId = 'ms-letter-tail-list';
    const letterDir = safeResolve(tmpDir, 'manuscripts', letterId);
    const longItem = 'The harbour log records each sounding taken from the outer beacon across the shoal and back along the granite pier in winter weather when the tide stood high above the benchmark stone and every watch kept count of the drift and current with patient care along the frozen quay and headland. ';
    const paras47 = Array.from({ length: 47 }, (_, i) => `> Short letter paragraph ${i + 1} notes the bearing.`).join('\n>\n');
    const tailList = Array.from({ length: 4 }, (_, i) => `> - Entry ${i + 1}: ${longItem}`).join('\n');
    await atomicWriteJson(safeResolve(letterDir, 'manuscript.json'), {
      id: letterId,
      title: 'Long Letter With Tail List',
      kind: 'novel',
      chapters: [{ n: 1, title: 'Letter', file: '01-letter.md' }],
    });
    await fs.writeFile(safeResolve(letterDir, '01-letter.md'), `${paras47}\n>\n${tailList}`, 'utf8');
    for (const trimSize of ['6x9', '5x8']) {
      const lRes = await exportManuscriptPdf(tmpDir, letterId, { trimSize, includeHalfTitle: false, rectoChapters: false });
      assert.equal(lRes.overflowSheets, 0, `Expected 0 overflowing sheets at ${trimSize}, got ${lRes.overflowSheets}`);
      // Subtract `>` on 47 paras + 47 blank `>` + 4 `> -` markers (= 102)
      assert.ok(lRes.placedWords >= lRes.wordCount - 102, `Lost words in letter tail list at ${trimSize}: placed ${lRes.placedWords} < expected ${lRes.wordCount - 102}`);
    }
  });

  await check('Print PDF splits multi-page footnotes cleanly across pages with zero overlap and zero lost words', async () => {
    const fnId = 'ms-long-footnotes';
    const fnDir = safeResolve(tmpDir, 'manuscripts', fnId);
    const fnPara = (n) =>
      `Commentary paragraph ${n}: the archival surveys compiled between 1848 and 1892 record how each coastal observatory calibrated its brass meridian circle against the winter zenith stars and entered tidal heights into the bound folio ledger.`;
    const hugeFn1 = [
      `[^1]: ${fnPara(1)}`,
      ...Array.from({ length: 14 }, (_, i) => `    ${fnPara(i + 2)}`),
      '    > Quoted memorandum from the chief surveyor: every benchmark cut into granite must be verified at low spring tide.',
      `    ${fnPara(16)}`,
    ].join('\n\n');
    const longFn2 = [
      `[^2]: Secondary note A: ${fnPara(21)}`,
      `    Secondary note B: ${fnPara(22)}`,
      `    Secondary note C: ${fnPara(23)}`,
    ].join('\n\n');
    const bodyPara = (k) =>
      `Body paragraph ${k}: Along the northern quay the lanterns burned through the mist while the harbour master compared the old charts with fresh soundings.`;
    const chText = [
      `${bodyPara(1)} Here begins the multi-page commentary[^1] on the nineteenth-century benchmarks.`,
      bodyPara(2),
      `${bodyPara(3)} A second long note[^2] follows, along with a short gloss[^3].`,
      hugeFn1,
      longFn2,
      '[^3]: Short final footnote confirming the barometer scale.',
    ].join('\n\n');

    await atomicWriteJson(safeResolve(fnDir, 'manuscript.json'), {
      id: fnId,
      title: 'Long Footnote Study',
      kind: 'essay',
      chapters: [{ n: 1, title: 'Archival Benchmarks', file: '01-benchmarks.md' }],
    });
    await fs.writeFile(safeResolve(fnDir, '01-benchmarks.md'), chText, 'utf8');

    for (const trimSize of ['6x9', '5x8']) {
      const fRes = await exportManuscriptPdf(tmpDir, fnId, {
        trimSize,
        includeHalfTitle: false,
        rectoChapters: false,
      });
      assert.equal(fRes.overflowSheets, 0, `Expected 0 overflowing sheets at ${trimSize}, got ${fRes.overflowSheets}`);
      assert.equal(fRes.footnoteOverlaps, 0, `Expected 0 footnote/body overlaps at ${trimSize}, got ${fRes.footnoteOverlaps}`);
      // At 6 × 9 the note begins under the title and ends on the next page: the title no longer has a page to itself.
      const least = trimSize === '6x9' ? 2 : 3;
      assert.ok(fRes.pageCount >= least, `Expected >= ${least} pages for the long footnote at ${trimSize}, got ${fRes.pageCount}`);
      assert.equal(fRes.footnoteCount, 3);
      assert.ok(fRes.placedFootnoteWords >= 500, `Expected all footnote words placed at ${trimSize}, got ${fRes.placedFootnoteWords}`);
    }

    // One line of code in a note, taller than a whole sheet when wrapped, is cut and carried over.
    const lineId = 'ms-long-code-line';
    const lineDir = safeResolve(tmpDir, 'manuscripts', lineId);
    await fs.mkdir(lineDir, { recursive: true });
    const oneLine = Array.from({ length: 900 }, (_, i) => `cx${String(i).padStart(4, '0')}`).join(' ');
    await atomicWriteJson(safeResolve(lineDir, 'manuscript.json'), { id: lineId, title: 'Long Line', kind: 'essay', chapters: [{ n: 1, title: 'One', file: '01.md' }] });
    await fs.writeFile(safeResolve(lineDir, '01.md'), `Said once.[^1]\n\n[^1]: The listing:\n\n    \`\`\`\n    ${oneLine}\n    \`\`\`\n`, 'utf8');
    const lineRes = await exportManuscriptPdf(tmpDir, lineId, { trimSize: '5x8', includeHalfTitle: false, rectoChapters: false });
    assert.equal(lineRes.overflowSheets, 0, 'a sheet is overfull');
    assert.equal(lineRes.footnoteOverlaps, 0, 'the note runs out of its room');
    assert.ok(lineRes.placedFootnoteWords >= 902, `words of the note are missing: ${lineRes.placedFootnoteWords}`);

    // Regression: long paragraphs with an oversized note at paragraph 5 (Case A), multiple mixed notes across pages (Case B),
    // and a tall nested list inside a footnote (Case C) must keep every body word and every footnote word without overflow.
    const S = 'Along the northern quay the lanterns burned through the mist while the harbour master compared the old charts with fresh soundings taken before dawn. ';
    const N = 'The archival surveys compiled between 1848 and 1892 record how each coastal observatory calibrated its brass circle against the winter stars. ';
    const tok = (p, n, refs = {}) => Array.from({ length: n }, (_, i) => `${p}x${String(i).padStart(4, '0')}${refs[i] || ''}`).join(' ');

    const regCases = [
      {
        id: 'ms-fn-case-a',
        trimSize: '6x9',
        more: {},
        md: Array.from({ length: 8 }, (_, i) => `Paragraph ${i + 1} starts. ${S.repeat(6)}Paragraph ${i + 1} ends.${i === 4 ? '[^1]' : ''}`).join('\n\n')
          + `\n\n[^1]: Note starts. ${N.repeat(20)}Note ends.`,
        minBodyWords: 1180,
        minFnWords: 410,
        maxPages: 8,
      },
      {
        id: 'ms-fn-case-b',
        trimSize: '5x8',
        more: { hyphenate: false },
        md: [
          tok('B0', 118, { 88: '[^1]' }),
          tok('B1', 51, { 11: '[^2]' }),
          tok('B2', 163, { 151: '[^3]' }),
          tok('B3', 165, { 63: '[^4]' }),
          '[^1]: ' + tok('N10', 45),
          '[^2]: ' + tok('N20', 4),
          '[^3]: ' + tok('N30', 56),
          '    ' + tok('N31', 299),
          '[^4]: ' + tok('N40', 7),
        ].join('\n\n'),
        minBodyWords: 495,
        minFnWords: 410,
        maxPages: 8,
      },
      {
        id: 'ms-fn-case-c',
        trimSize: '6x9',
        more: {},
        md: `${S}[^1]\n\n${S}\n\n[^1]: See the list.\n\n    - First\n        - ${N.repeat(26)}`,
        minBodyWords: 48,
        minFnWords: 500,
        maxPages: 8,
      },
      {
        id: 'ms-fn-newsreader',
        trimSize: '6x9',
        more: { font: 'Newsreader' },
        md: [
          S.repeat(5).trim(),
          S.repeat(5).trim(),
          S.repeat(5).trim(),
          `${S.repeat(5).trim()}[^1]`,
          S.repeat(5).trim(),
          `[^1]: ${Array.from({ length: 600 }, (_, i) => `n${String(i).padStart(3, '0')}`).join(' ')}`,
        ].join('\n\n'),
        minBodyWords: 580,
        minFnWords: 600,
        maxPages: 8,
      },
      ...(() => {
        const V = 'the of and quay lanterns harbour burned through mist while master compared old charts with fresh soundings taken before dawn observatory calibrated winter stars in his from which upon had been their more letters again'.split(' ');
        const genWords = (n, seed) => Array.from({ length: n }, () => V[Math.floor((seed = (seed * 1664525 + 1013904223) % 4294967296) / 4294967296 * V.length)]).join(' ');
        return [
          ['Libre Caslon Text', 1],
          ['Newsreader', 14],
        ].map(([font, seed]) => ({
          id: `ms-fn-1100-${font.toLowerCase().replace(/\s+/g, '-')}`,
          trimSize: '6x9',
          more: { font },
          md: `${genWords(60, seed)}.[^1]\n\n[^1]: Note starts. ${genWords(1100, seed + 1)}. Note ends.`,
          minBodyWords: 58,
          minFnWords: 1100,
          maxPages: 6,
        }));
      })(),
    ];

    for (const rc of regCases) {
      const rcDir = safeResolve(tmpDir, 'manuscripts', rc.id);
      await atomicWriteJson(safeResolve(rcDir, 'manuscript.json'), {
        id: rc.id,
        title: rc.id,
        kind: 'essay',
        chapters: [{ n: 1, title: 'One', file: '01.md' }],
      });
      await fs.writeFile(safeResolve(rcDir, '01.md'), rc.md, 'utf8');
      const r = await exportManuscriptPdf(tmpDir, rc.id, {
        trimSize: rc.trimSize,
        includeHalfTitle: false,
        rectoChapters: false,
        ...rc.more,
      });
      assert.equal(r.overflowSheets, 0, `${rc.id}: expected 0 overflowSheets, got ${r.overflowSheets}`);
      assert.equal(r.footnoteOverlaps, 0, `${rc.id}: expected 0 footnoteOverlaps, got ${r.footnoteOverlaps}`);
      assert.ok(r.pageCount <= rc.maxPages, `${rc.id}: expected <= ${rc.maxPages} pages, got ${r.pageCount}`);
      assert.ok(r.placedWords >= rc.minBodyWords, `${rc.id}: lost body words (${r.placedWords} < ${rc.minBodyWords})`);
      assert.ok(r.placedFootnoteWords >= rc.minFnWords, `${rc.id}: lost footnote words (${r.placedFootnoteWords} < ${rc.minFnWords})`);
    }
  });

  await check('Print PDF preserves duplicate heading footnotes and reports warnings for unreferenced footnotes and images', async () => {
    const warnId = 'ms-pdf-warn';
    const warnDir = safeResolve(tmpDir, 'manuscripts', warnId);
    await atomicWriteJson(safeResolve(warnDir, 'manuscript.json'), {
      id: warnId,
      title: 'PDF Warnings',
      kind: 'essay',
      chapters: [{ n: 1, title: "Don't Look", file: '01-dont.md' }],
    });
    await fs.writeFile(
      safeResolve(warnDir, '01-dont.md'),
      "# Don't Look[^1]\n\nProse with ![map](map.png).\n\n[^1]: Heading note.\n\n[^orphan]: Orphan note.",
      'utf8'
    );
    const wRes = await exportManuscriptPdf(tmpDir, warnId, { includeHalfTitle: false, rectoChapters: false });
    assert.ok(wRes.warnings.some((w) => /never referenced/i.test(w)), `Missing unreferenced footnote warning: ${JSON.stringify(wRes.warnings)}`);
    assert.ok(wRes.warnings.some((w) => /image/i.test(w)), `Missing image alt-text warning: ${JSON.stringify(wRes.warnings)}`);
  });

  await check('Print PDF rejects invalid path traversal manuscript id', async () => {
    await assert.rejects(
      () => exportManuscriptPdf(tmpDir, '../books/w-moby-dick'),
      (err) => err && err.statusCode === 400
    );
  });
} finally {
  await fs.rm(tmpDir, { recursive: true, force: true });
}

console.log(`failed: ${failed}`);
process.exit(failed ? 1 : 0);
