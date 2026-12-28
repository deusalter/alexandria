import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { extractPhrases, isFrontOrLicenceChapter, sittingPhrases } from '../server/reading/phrases.mjs';

const SEED = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', 'dev-archive', 'books');

// 1. Pure extraction: natural sentence/clause cuts, leading list marks stripped, strictly within [from, to)
{
  const chapter = {
    id: 't-sample-1',
    workId: 'w-sample',
    title: 'The Voyage',
    matter: 'body',
    blocks: [
      { id: 't-sample-1:h', kind: 'h', text: 'Chapter 1: The Voyage' },
      {
        id: 't-sample-1:1',
        kind: 'p',
        text: '1. We have a great deal to learn. The wind turned north before dusk, carrying cold spray across the deck and into the cabin.',
      },
      {
        id: 't-sample-1:2',
        kind: 'p',
        text: 'He was soon borne away by the waves into the dark horizon beyond the reef.',
      },
    ],
  };

  // Words of block h: 4 words (0..3). Block 1 starts at offset 4 ("1." = 4, "We" = 5, "have" = 6, ...).
  // Suppose the reader read up to "by the" in block 2 (stopping BEFORE "waves"!).
  // Count exact words:
  //   h: "Chapter"(0) "1"(1) "The"(2) "Voyage"(3) -> 4
  //   b1: "1"(4) "We"(5) "have"(6) "a"(7) "great"(8) "deal"(9) "to"(10) "learn"(11) "The"(12) "wind"(13)
  //       "turned"(14) "north"(15) "before"(16) "dusk"(17) "carrying"(18) "cold"(19) "spray"(20)
  //       "across"(21) "the"(22) "deck"(23) "and"(24) "into"(25) "the"(26) "cabin"(27) -> 24 (ends at 28)
  //   b2: "He"(28) "was"(29) "soon"(30) "borne"(31) "away"(32) "by"(33) "the"(34) "waves"(35) ...
  const hit = extractPhrases(chapter, { from: 4, to: 35 }); // stopped right BEFORE "waves"
  assert.ok(hit, 'extracts phrase for prose range');
  assert.equal(hit.open, 'We have a great deal to learn.', 'strips list number and cuts at sentence end');
  assert.equal(hit.close, 'He was soon borne away', 'steps back off dangling "by the" without reading past to');
  assert.ok(!hit.close.includes('waves'), 'never reads beyond what was read');
  assert.equal(hit.block, 't-sample-1:1');
  console.log('PASS whole phrases cut cleanly, strip list marks, and never go beyond what was read');

  // Short read: only 5 words read ("The wind turned north before") — never repeats and never exceeds to
  const tiny = extractPhrases(chapter, { from: 12, to: 17 });
  assert.ok(tiny);
  assert.equal(tiny.open, 'The wind turned north before');
  assert.equal(tiny.close, '', 'no duplicate closing phrase on a very short span');
  assert.ok(!tiny.open.includes('dusk'), 'opening never goes beyond to');
  console.log('PASS short sitting stays strictly within [from, to) with no duplicate close');
}

// 2. Front matter and licences return null
{
  assert.equal(isFrontOrLicenceChapter({ id: 't-book-pre-1', title: 'Etymology', matter: 'body' }), true);
  assert.equal(isFrontOrLicenceChapter({ id: 't-book-end-1', title: 'End', matter: 'body' }), true);
  assert.equal(isFrontOrLicenceChapter({ id: 't-book-1', title: 'Contents', matter: 'body' }), true);
  assert.equal(isFrontOrLicenceChapter({ id: 't-book-2', title: 'Chapter 1', matter: 'front' }), true);

  const licenceChap = {
    id: 't-book-9',
    workId: 'w-book',
    title: 'Notes',
    matter: 'body',
    blocks: [
      { id: 't-book-9:1', kind: 'p', text: 'This Project Gutenberg eBook is for the use of anyone anywhere under the Gutenberg License.' },
    ],
  };
  assert.equal(extractPhrases(licenceChap, { from: 0, to: 15 }), null, 'licence block returns null');

  // Named multi-paragraph licence (e.g. The MIT License) returns null for every paragraph
  const mitChap = {
    title: 'The MIT License',
    blocks: [
      { id: 'a', kind: 'p', text: 'Copyright 2026 Example' },
      { id: 'b', kind: 'p', text: 'Permission is hereby granted, free of charge, to any person obtaining a copy.' },
    ],
  };
  assert.equal(extractPhrases(mitChap, { from: 0, to: 16 }), null, 'named multi-paragraph licence returns null');

  // Untitled multi-paragraph licence body returns null too
  const untitledLicence = {
    title: 'Section 1',
    blocks: [
      { id: 'a', kind: 'p', text: 'Copyright 2026 Example' },
      { id: 'b', kind: 'p', text: 'Permission is hereby granted, free of charge, to any person obtaining a copy.' },
    ],
  };
  assert.equal(extractPhrases(untitledLicence, { from: 0, to: 16 }), null, 'untitled multi-paragraph licence returns null');

  // Editorial/publisher front matter titles return null
  assert.equal(isFrontOrLicenceChapter({ id: 't-book-1', title: "PUBLISHERS' NOTE", matter: 'body' }), true);
  assert.equal(isFrontOrLicenceChapter({ id: 't-book-2', title: 'TO THE READER', matter: 'body' }), true);
  assert.equal(isFrontOrLicenceChapter({ id: 't-book-3', title: 'Epigraph', matter: 'body' }), true);

  // Abbreviations like "Mrs." do not cut a sentence prematurely
  const abbrevChap = {
    id: 't-letter-1',
    title: 'Letter 1',
    matter: 'body',
    blocks: [
      { id: 'a', kind: 'p', text: 'To Mrs. Saville, England.' },
      { id: 'b', kind: 'p', text: 'You will rejoice to hear that no disaster has accompanied the commencement of an enterprise.' },
    ],
  };
  const abbrevHit = extractPhrases(abbrevChap, { from: 0, to: 20 });
  assert.ok(abbrevHit);
  assert.equal(abbrevHit.open, 'To Mrs. Saville, England.', 'abbreviation period does not end phrase early');
  console.log('PASS front matter, multi-paragraph licences, and abbreviations handled cleanly');
}

// 3. Archive-level sittingPhrases: real book, private book, private chapter, private block, gone book, front matter
const root = await fs.mkdtemp(path.join(os.tmpdir(), 'reading-phrases-'));
try {
  await fs.cp(path.join(SEED, 'w-moby-dick'), path.join(root, 'books', 'w-moby-dick'), { recursive: true });
  await fs.cp(path.join(SEED, 'w-walden-and-on-the-duty-of-civil-disobedience'), path.join(root, 'books', 'w-walden-and-on-the-duty-of-civil-disobedience'), { recursive: true });
  await fs.cp(path.join(SEED, 'w-essays-by-ralph-waldo-emerson'), path.join(root, 'books', 'w-essays-by-ralph-waldo-emerson'), { recursive: true });
  await fs.cp(path.join(SEED, 'w-frankenstein'), path.join(root, 'books', 'w-frankenstein'), { recursive: true });

  await fs.mkdir(path.join(root, 'privacy'), { recursive: true });
  await fs.writeFile(
    path.join(root, 'privacy', 'exclusions.json'),
    JSON.stringify({
      version: 1,
      updated: '2026-12-26T12:00:00Z',
      items: [
        { ref: 'w-walden-and-on-the-duty-of-civil-disobedience', kind: 'work', label: 'Walden' },
        { ref: 't-moby-dick-2', kind: 'text', label: 'Chapter 2' },
        { ref: 't-moby-dick-3:1', kind: 'block', label: 'Opening block' },
      ],
      allow: [],
    }),
  );

  const rows = [
    { id: 'open-ok', book: 'w-moby-dick', chapter: 't-moby-dick-1', from: 0, to: 400 },
    { id: 'frankenstein-l1', book: 'w-frankenstein', chapter: 't-frankenstein-1', from: 0, to: 100 },
    { id: 'emerson-pub-note', book: 'w-essays-by-ralph-waldo-emerson', chapter: 't-essays-by-ralph-waldo-emerson-1', from: 0, to: 100 },
    { id: 'emerson-life', book: 'w-essays-by-ralph-waldo-emerson', chapter: 't-essays-by-ralph-waldo-emerson-2', from: 0, to: 100 },
    { id: 'emerson-opinions', book: 'w-essays-by-ralph-waldo-emerson', chapter: 't-essays-by-ralph-waldo-emerson-3', from: 0, to: 100 },
    { id: 'emerson-chrono', book: 'w-essays-by-ralph-waldo-emerson', chapter: 't-essays-by-ralph-waldo-emerson-4', from: 0, to: 100 },
    { id: 'emerson-essay-1', book: 'w-essays-by-ralph-waldo-emerson', chapter: 't-essays-by-ralph-waldo-emerson-5', from: 0, to: 100 },
    { id: 'front-pre', book: 'w-moby-dick', chapter: 't-moby-dick-pre-1', from: 0, to: 100 },
    { id: 'private-book', book: 'w-walden-and-on-the-duty-of-civil-disobedience', chapter: 't-walden-and-on-the-duty-of-civil-disobedience-1', from: 0, to: 300 },
    { id: 'private-chap', book: 'w-moby-dick', chapter: 't-moby-dick-2', from: 0, to: 300 },
    { id: 'private-block', book: 'w-moby-dick', chapter: 't-moby-dick-3', from: 0, to: 300 },
    { id: 'gone-book', book: 'w-missing-book', chapter: 't-missing-book-1', from: 0, to: 300 },
  ];

  const found = await sittingPhrases(root, rows);
  assert.ok(found['open-ok'], 'normal prose sitting returned');
  assert.equal(found['open-ok'].open, 'Call me Ishmael.');
  assert.ok(found['open-ok'].close.length > 0);
  assert.equal(found['open-ok'].block, 't-moby-dick-1:1');

  assert.ok(found['frankenstein-l1'], 'Frankenstein Letter 1 returned');
  assert.equal(found['frankenstein-l1'].open, 'To Mrs. Saville, England.');

  assert.equal('emerson-pub-note' in found, false, 'seeded Emerson publishers note front matter omitted');
  assert.equal('emerson-life' in found, false, 'seeded Emerson introductory biography omitted');
  assert.equal('emerson-opinions' in found, false, 'seeded Emerson critical opinions front matter omitted');
  assert.equal('emerson-chrono' in found, false, 'seeded Emerson chronological list front matter omitted');
  assert.ok(found['emerson-essay-1'], 'seeded Emerson first essay (chapter 5) remains eligible');
  assert.equal('front-pre' in found, false, 'front matter omitted');
  assert.equal('private-book' in found, false, 'private book returns nothing at all');
  assert.equal('private-chap' in found, false, 'private chapter returns nothing at all');
  assert.equal('private-block' in found, false, 'private block returns nothing at all');
  assert.equal('gone-book' in found, false, 'deleted/missing book returns nothing at all');

  // Corrupt privacy file fails closed and returns nothing at all.
  await fs.writeFile(path.join(root, 'privacy', 'exclusions.json'), '{ broken json');
  const failClosed = await sittingPhrases(root, rows);
  assert.deepEqual(failClosed, {}, 'unreadable privacy exclusions fail closed');
  console.log('PASS private books/chapters/blocks, gone books, front matter, and corrupt privacy return nothing');
} finally {
  await fs.rm(root, { recursive: true, force: true });
}
console.log('Reading phrases: all passed');
