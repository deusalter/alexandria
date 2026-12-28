#!/usr/bin/env node
// Plain-paragraph chapter headings: repeated speaker/voice names in capitals (multi-voice novels),
// printed Table of Contents witness (and suppressing empty TOC chapters), sequential numbered lines,
// and strict guards against plays, poetry, dialogue refrains, and running heads.
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import AdmZip from 'adm-zip';
import { importBuffer } from '../server/import/index.mjs';
import { typed, lines } from './helpers/typed-pdf.mjs';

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
  add('OEBPS/body.xhtml', `<?xml version="1.0" encoding="utf-8"?><html xmlns="http://www.w3.org/1999/xhtml" xml:lang="${lang}"><head><title>${title}</title></head><body>${bodyHtml}</body></html>`);
  add('OEBPS/nav.xhtml', `<?xml version="1.0" encoding="utf-8"?><html xmlns="http://www.w3.org/1999/xhtml" xmlns:epub="http://www.idpf.org/2007/ops"><body><nav epub:type="toc"><ol><li><a href="body.xhtml">${title}</a></li></ol></nav></body></html>`);
  add('OEBPS/content.opf', `<?xml version="1.0" encoding="utf-8"?><package xmlns="http://www.idpf.org/opf" version="3.0" unique-identifier="id"><metadata xmlns:dc="http://purl.org/dc/elements/1.1/"><dc:identifier id="id">urn:test:${title}</dc:identifier><dc:title>${title}</dc:title><dc:creator>Clara Vance</dc:creator><dc:language>${lang}</dc:language>${subject ? `<dc:subject>${subject}</dc:subject>` : ''}</metadata><manifest><item id="nav" href="nav.xhtml" media-type="application/xhtml+xml" properties="nav"/><item id="body" href="body.xhtml" media-type="application/xhtml+xml"/></manifest><spine><itemref idref="body"/></spine></package>`);
  return zip.toBuffer();
}

function makeParagraph(seed, sentences = 5) {
  const bank = [
    'The wagon creaked down the red clay lane toward the river crossing while the pines stood dark against the low sky.',
    'Nobody spoke as the mules leaned into the harness and the iron rims bit into the ruts left by the rain.',
    'From the porch we could hear the saw biting evenly through the pine boards, stroke after stroke in the warm dusk.',
    'The lantern swung on the gatepost and threw long pale bars across the yard where the hens had already gone to roost.',
    'Down by the bridge the water ran brown and swift over the sunken timbers, carrying branches from the upper ridge.',
    'We waited by the well until the clouds cleared over the pasture and the first bell sounded from the valley.',
  ];
  const out = [];
  for (let i = 0; i < sentences; i++) out.push(bank[(seed + i) % bank.length]);
  return out.join(' ');
}

// 59-chapter, 15-speaker invented multi-voice novel (10 repeating speakers + 5 single-appearance speakers + one 5-word chapter).
function buildMultiVoiceChapters() {
  const speakers = [
    'ALDEN', 'MARTHA', 'CALEB', 'ALDEN', 'OREN', 'MARTHA', 'ALDEN', 'SILAS', 'CALEB', 'ALDEN',
    'DELLA', 'MARTHA', 'OREN', 'ALDEN', 'DELLA', 'CALEB', 'ALDEN', 'RUTH', 'OREN', 'SILAS',
    'ALDEN', 'DELLA', 'MARTHA', 'ALDEN', 'HUGH', 'CALEB', 'DELLA', 'OREN', 'ALDEN', 'SILAS',
    'ESTHER', 'MARTHA', 'ALDEN', 'CALEB', 'DELLA', 'ALDEN', 'OREN', 'NORA', 'ALDEN', 'MARTHA',
    'SILAS', 'CALEB', 'DELLA', 'ALDEN', 'THOMAS', 'OREN', 'ALDEN', 'MARTHA', 'CLARA', 'DELLA',
    'ALDEN', 'ABEL', 'SILAS', 'MARTHA', 'JONAH', 'CALEB', 'MIRIAM', 'ALDEN', 'CALEB',
  ];
  assert.equal(speakers.length, 59);
  assert.equal(new Set(speakers).size, 15);
  return speakers.map((name, idx) => {
    // Chapter 19 (0-based 18): a single 5-word chapter, like a famous modernist multi-voice novel.
    if (idx === 18) return { name, paras: ['The river is a road.'] };
    return { name, paras: [makeParagraph(idx, 5), makeParagraph(idx + 3, 4)] };
  });
}

const root = await fs.mkdtemp(path.join(os.tmpdir(), 'alx-chapter-names-'));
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
  await check('Multi-voice 59-chapter / 15-speaker novel splits into all 59 chapters in EPUB and TXT', async () => {
    const chaps = buildMultiVoiceChapters();
    const epubHtml = chaps.map((c) => `<p>${c.name}</p>${c.paras.map((p) => `<p>${p}</p>`).join('')}`).join('\n');
    const { work: epubWork, chapters: epubChaps } = await importAndRead(makeEpub('The River Road', epubHtml), 'river-road.epub');
    assert.equal(epubChaps.length, 59, `expected 59 EPUB chapters, got ${epubChaps.length}`);
    assert.deepEqual(epubWork.toc.map((t) => t.label), chaps.map((c) => c.name));
    assert.equal(epubChaps[18].blocks.at(-1).text, 'The river is a road.');

    const txt = chaps.map((c) => `${c.name}\n\n${c.paras.join('\n\n')}`).join('\n\n');
    const { work: txtWork, chapters: txtChaps } = await importAndRead(Buffer.from(txt, 'utf8'), 'river-road.txt');
    assert.equal(txtChaps.length, 59, `expected 59 TXT chapters, got ${txtChaps.length}`);
    assert.deepEqual(txtWork.toc.map((t) => t.label), chaps.map((c) => c.name));
    assert.equal(txtChaps[18].blocks.at(-1).text, 'The river is a road.');

    // PDF without an outline also splits repeated ALL-CAPS speaker chapters cleanly.
    const pdfSpeakers = ['ALDEN', 'MARTHA', 'CALEB', 'ALDEN', 'MARTHA', 'CALEB'];
    const wrap = (s) => s.match(/.{1,50}(?:\s|$)/g).map((l) => l.trim()).filter(Boolean);
    const pdfPages = pdfSpeakers.flatMap((name, idx) => [
      lines(['', '', '', name, '', ...wrap(makeParagraph(idx, 5))], 140),
      lines(wrap(makeParagraph(idx + 2, 5)), 140),
    ]);
    const { work: pdfWork, chapters: pdfChaps } = await importAndRead(typed(pdfPages), 'river-road.pdf');
    assert.equal(pdfChaps.length, 6, `expected 6 PDF speaker chapters, got ${pdfChaps.length}`);
    assert.deepEqual(pdfWork.toc.map((t) => t.label), pdfSpeakers);
  });

  await check('Printed Table of Contents promotes body chapters and does not create bogus TOC chapters', async () => {
    const titles = ['The Northern Harbour', 'The Stone Lighthouse', 'The Winter Crossing', 'The Quiet Return'];
    const tocBlock = ['CONTENTS', '', ...titles.map((t, i) => `${t} ... ${(i + 1) * 14}`)].join('\n\n');
    const body = titles.map((t, i) => `${t}\n\n${makeParagraph(i, 6)}\n\n${makeParagraph(i + 2, 5)}`).join('\n\n');
    const txt = `The Coastline\nby Clara Vance\n\n${tocBlock}\n\n${body}`;
    const { work, chapters } = await importAndRead(Buffer.from(txt, 'utf8'), 'coastline.txt');
    const bodyLabels = work.toc.map((t) => t.label).filter((l) => titles.includes(l));
    assert.deepEqual(bodyLabels, titles, JSON.stringify(work.toc));
    assert.ok(chapters.length <= 5, `printed TOC should not create duplicate empty chapters, got ${chapters.length}`);

    // Explicit "CHAPTER I" lines inside a printed TOC must be demoted so only real chapters split.
    const explicitToc = ['CONTENTS', '', 'CHAPTER I', 'CHAPTER II', 'CHAPTER III', 'CHAPTER IV'].join('\n\n');
    const explicitBody = ['CHAPTER I', 'CHAPTER II', 'CHAPTER III', 'CHAPTER IV']
      .map((h, i) => `${h}\n\n${makeParagraph(i, 6)}`)
      .join('\n\n');
    const { chapters: expChaps } = await importAndRead(Buffer.from(`${explicitToc}\n\n${explicitBody}`, 'utf8'), 'explicit-toc.txt');
    assert.ok(expChaps.length <= 5, `expected <= 5 chapters without empty TOC entries, got ${expChaps.length}`);
    assert.ok(expChaps.slice(-4).every((c) => c.words >= 50), 'every body chapter has real prose');
  });

  await check('Numbered plain lines (Roman + title and bare Arabic) split into chapters', async () => {
    const romanTxt = [
      'I. A WINTER CROSSING', '', makeParagraph(0, 6), '', makeParagraph(1, 5), '',
      'II. THE STONE BRIDGE', '', makeParagraph(2, 6), '', makeParagraph(3, 5), '',
      'III. THE LAST FERRY', '', makeParagraph(4, 6), '', makeParagraph(5, 5),
    ].join('\n');
    const { work: rWork, chapters: rChaps } = await importAndRead(Buffer.from(romanTxt, 'utf8'), 'crossings.txt');
    assert.equal(rChaps.length, 3, JSON.stringify(rWork.toc));
    assert.ok(rWork.toc[0].label.includes('A WINTER CROSSING'), JSON.stringify(rWork.toc));
    assert.ok(rWork.toc[1].label.includes('THE STONE BRIDGE'), JSON.stringify(rWork.toc));
    assert.ok(rWork.toc[2].label.includes('THE LAST FERRY'), JSON.stringify(rWork.toc));

    const arabicTxt = [
      '1', '', makeParagraph(0, 6), '', makeParagraph(1, 5), '',
      '2', '', makeParagraph(2, 6), '', makeParagraph(3, 5), '',
      '3', '', makeParagraph(4, 6), '', makeParagraph(5, 5),
    ].join('\n');
    const { chapters: aChaps } = await importAndRead(Buffer.from(arabicTxt, 'utf8'), 'numbered.txt');
    assert.equal(aChaps.length, 3);
  });

  await check('Plays, poetry, running heads, and short prose under "Contents" are never split', async () => {
    // Play script with ALL-CAPS speakers above short speeches must stay one chapter.
    const speeches = [
      ['ALDEN', 'Who stands beside the gate at this hour?'],
      ['MARTHA', 'Only the watchman, sir, and the rain upon the roof.'],
      ['CALEB', 'Bring the lantern closer so we can see the road.'],
      ['ALDEN', 'The bridge is gone; no cart will cross tonight.'],
      ['MARTHA', 'Then we wait until morning and keep the fire lit.'],
      ['CALEB', 'I hear wheels on the gravel beyond the hill.'],
      ['ALDEN', 'Open the door and call them in before the storm breaks.'],
      ['MARTHA', 'The kettle is warm and the table is laid.'],
    ];
    const playTxt = speeches.map(([s, line]) => `${s}\n\n${line}`).join('\n\n');
    const { chapters: playChaps } = await importAndRead(Buffer.from(playTxt, 'utf8'), 'play.txt');
    assert.equal(playChaps.length, 1, 'play script must not split into per-speech chapters');

    // Play with long monologues and stage directions, or ALL-CAPS scene titles over colon dialogue, must not split via ALL-CAPS fallback.
    const stagePlayHtml = ['ANNA', 'BOB', 'CARL', 'ANNA', 'BOB', 'CARL']
      .map((name, i) => `<p>${name}</p><p>[Enter ${name}]</p><p>${makeParagraph(i, 9)}</p>`)
      .join('');
    const { chapters: stagePlayChaps } = await importAndRead(makeEpub('The Orchard', stagePlayHtml), 'orchard.epub');
    assert.equal(stagePlayChaps.length, 1, 'play with stage directions must not split via all-caps fallback');

    const colonPlayHtml = ['THE GARDEN', 'THE PARLOUR', 'THE TERRACE']
      .map((scene) => `<p>${scene}</p>` + Array.from({ length: 12 }, (_, k) =>
        `<p>${k % 2 === 0 ? 'ANNA' : 'BOB'}: ${makeParagraph(k, 1)}</p>`
      ).join(''))
      .join('');
    const { chapters: colonPlayChaps } = await importAndRead(makeEpub('The Terrace', colonPlayHtml), 'terrace.epub');
    assert.equal(colonPlayChaps.length, 1, 'play with colon dialogue cues must not split via all-caps fallback');

    // Poetry book is never split by plain-chapter heuristics.
    const poemHtml = ['ALDEN', 'MARTHA', 'CALEB', 'ALDEN', 'MARTHA', 'CALEB']
      .map((s, i) => `<p>${s}</p><p>${makeParagraph(i, 6)}</p>`).join('\n');
    const { chapters: poemChaps } = await importAndRead(makeEpub('Songs', poemHtml, { subject: 'Poetry' }), 'songs.epub');
    assert.equal(poemChaps.length, 1, 'poetry book must not split');

    // Mid-sentence repeating running head in capitals must not split.
    const headTxt = [
      'We walked down toward the lower pier before dawn and carried',
      'NORTHERN QUAY',
      'every lantern we could find along the stone steps. ' + makeParagraph(0, 5),
      'NORTHERN QUAY',
      makeParagraph(1, 6),
      'NORTHERN QUAY',
      makeParagraph(2, 6),
      'NORTHERN QUAY',
      makeParagraph(3, 6),
      'NORTHERN QUAY',
      makeParagraph(4, 6),
    ].join('\n\n');
    const { chapters: headChaps } = await importAndRead(Buffer.from(headTxt, 'utf8'), 'running-head.txt');
    assert.equal(headChaps.length, 1, 'repeating running head must not split into chapters');

    // Ordinary prose under a heading called "Contents" must not be mistaken for a printed TOC.
    const proseContents = [
      '<h1>Contents</h1>',
      '<p>The chest held three copper lamps.</p>',
      '<p>Every wick had been trimmed clean.</p>',
      '<p>A folded chart lay beneath them.</p>',
      `<p>${makeParagraph(0, 6)}</p>`,
    ].join('\n');
    const { chapters: cChaps } = await importAndRead(makeEpub('The Chest', proseContents), 'chest.epub');
    assert.equal(cChaps.length, 1, 'prose under a heading named Contents must stay intact');
  });
} finally {
  await fs.rm(root, { recursive: true, force: true });
}
console.log(`failed: ${failed}`);
process.exit(failed ? 1 : 0);
