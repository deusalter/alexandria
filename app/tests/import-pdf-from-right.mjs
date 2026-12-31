#!/usr/bin/env node
// PDFs in Arabic, Hebrew and Persian: words, brackets, paragraphs and columns come in as they are read.
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { buildLineFromItems, importPdfBuffer, marksOnLetters, normalizeArabicLookalikesInPages } from '../server/import/pdf.mjs';
import { createRunner } from './ui-harness.mjs';

const { check, finish } = createRunner(), W = 600, H = 800, SIZE = 12, STEP = 6; // every letter is as wide as every other
const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'alex-pdf-right-'));
fs.mkdirSync(path.join(dir, 'books'), { recursive: true });

/** A PDF whose font has no shapes, only the names of its letters. ops: { x, y, str, size } with str as it stands on the page. */
function pdf(pages) {
  const hex = (s) => [...s].map((c) => c.codePointAt(0).toString(16).padStart(4, '0')).join('');
  const stream = (s) => `<< /Length ${s.length} >>\nstream\n${s}\nendstream`;
  const cmap = '/CIDInit /ProcSet findresource begin 12 dict begin begincmap /CMapName /A def /CMapType 2 def 1 begincodespacerange <0000> <FFFF> endcodespacerange 1 beginbfrange <0000> <FFFF> <0000> endbfrange endcmap end end';
  const objs = ['<< /Type /Catalog /Pages 2 0 R >>', `<< /Type /Pages /Count ${pages.length} /Kids [${pages.map((_, i) => `${6 + i * 2} 0 R`).join(' ')}] >>`,
    '<< /Type /Font /Subtype /Type0 /BaseFont /A /Encoding /Identity-H /DescendantFonts [4 0 R] /ToUnicode 5 0 R >>',
    '<< /Type /Font /Subtype /CIDFontType2 /BaseFont /A /CIDSystemInfo << /Registry (Adobe) /Ordering (Identity) /Supplement 0 >> /DW 500 /FontDescriptor << /Type /FontDescriptor /FontName /A /Flags 4 /FontBBox [0 0 500 700] /ItalicAngle 0 /Ascent 700 /Descent -200 /CapHeight 700 /StemV 80 >> >>', stream(cmap)];
  for (const ops of pages) {
    objs.push(`<< /Type /Page /Parent 2 0 R /MediaBox [0 0 ${W} ${H}] /Resources << /Font << /F 3 0 R >> >> /Contents ${objs.length + 2} 0 R >>`);
    objs.push(stream(ops.map((o) => `BT /F ${o.size || SIZE} Tf ${o.x} ${H - o.y} Td <${hex(o.str)}> Tj ET`).join('\n')));
  }
  let out = '%PDF-1.4\n'; const at = objs.map((o, i) => { const p = out.length; out += `${i + 1} 0 obj\n${o}\nendobj\n`; return p; }), x = out.length;
  out += `xref\n0 ${objs.length + 1}\n0000000000 65535 f \n${at.map((p) => String(p).padStart(10, '0') + ' 00000 n \n').join('')}trailer << /Size ${objs.length + 1} /Root 1 0 R >>\nstartxref\n${x}\n%%EOF`;
  return Buffer.from(out, 'latin1');
}

const RIGHT = /[\u0590-\u08ff]/, MIRROR = { '(': ')', ')': '(', '[': ']', ']': '[', '«': '»', '»': '«' };
/** Draws a line as a page has it. right: its right end. Each piece is a run of one way; Latin and numbers stand from the left. */
function line(pieces, right, y, apart = false) {
  let x = right; const ops = [];
  for (const p of pieces) {
    const rtl = RIGHT.test(p) || !/[\p{L}\p{N}]/u.test(p), drawn = rtl ? [...p].reverse().map((c) => MIRROR[c] || c).join('') : p;
    x -= p.length * STEP;
    if (!p.trim()) continue;
    if (apart && rtl) [...drawn].forEach((c, i) => c === ' ' || ops.push({ x: x + i * STEP, y, str: c })); else ops.push({ x, y, str: drawn });
  }
  return ops;
}
/** Draws an English line with Hebrew words in it, from the left. As on real pages those come from another font (here: another size), and so apart. */
function fromLeft(text, y) {
  let x = 80; const ops = [];
  for (const p of text.match(/[A-Za-z][A-Za-z :.]*|[\u05d0-\u05ea]+| +|\./g)) { if (p.trim()) ops.push(RIGHT.test(p) ? { x, y, str: [...p].reverse().join(''), size: SIZE - .1 } : { x, y, str: p }); x += p.length * STEP; }
  return ops;
}
/** Breaks a text into runs: words with their spaces, brackets, Latin words and numbers. */
const pieces = (s) => s.match(/[A-Za-z][A-Za-z ]*[A-Za-z]|\d+|[()[\]«»]| +|[^\s()[\]«»A-Za-z\d]+/g);
const page = (texts, o = {}) => texts.flatMap((t, i) => line(pieces(t), 520, 80 + i * 60, o.apart));
let n = 0;
async function read(pages) {
  const { work } = await importPdfBuffer(dir, pdf(pages), `from-right-${++n}.pdf`), at = path.join(dir, 'books', work.id, 'text');
  return fs.readdirSync(at).sort().flatMap((f) => JSON.parse(fs.readFileSync(path.join(at, f), 'utf8')).blocks).map((b) => b.text);
}

const HE = 'ספינה חוף הרוח גלים מלח שמיים בלילה הדייג רשתות נמל אבן מגדלור אור רחוק קול הים'.split(' '), AR = 'السفينة الشاطئ الريح أمواج الملح السماء ليلا الصياد شباك ميناء حجر منارة ضوء بعيد صوت البحر'.split(' ');
const paragraph = (words, count, k) => Array.from({ length: count }, (_, i) => words[(i * 7 + k * 3 + (i * i) % 5) % words.length]).join(' ') + '.';
/** Sets paragraphs in a column, uneven at its left as such pages are. */
function set(paras, { right, width, y = 80, indent = 0, gap = 0, foot = H - 80, next = null }) {
  const ops = [], most = Math.floor(width / STEP); let at = y, edge = right;
  for (const p of paras) {
    let words = p.split(' '), first = true;
    while (words.length) {
      const room = most - (first ? indent : 0); let l = words.shift(); while (words.length && l.length + 1 + words[0].length <= room) l += ' ' + words.shift();
      if (at > foot) { assert.ok(next !== null, 'The text is longer than its page'); at = y; edge = next; next = null; }
      ops.push(...line(pieces(l), edge - (first ? indent * STEP : 0), at)); at += 16; first = false;
    }
    at += gap;
  }
  return ops;
}

try {
  await check('brackets, numbers and Latin words among Arabic and Hebrew stand as they are read', async () => {
    const said = ['قال الرجل (وكان شيخا) إن الكتاب [الأول] قد ضاع في البحر.', 'ولد سنة (1911) في الدار، وتوفي عام 2006 (عن 95 عاما).', 'وجد كتابه «القديم» في البيت.', 'اقرأ كتاب (War and Peace) قبل النوم.', 'اقرأ War and Peace مرة أخرى في الدار.', 'האיש (הזקן) אמר כי הספר [הראשון] אבד בים.', 'הוא נולד בשנת (1911) בעיר, ונפטר בשנת 2006 (בגיל 95).'];
    for (const apart of [false, true]) assert.deepEqual(await read([page(said, { apart })]), said);
  });
  await check('a bracket that closes on the next line, and one in a PDF that names what was meant', async () => {
    const long = 'הספינה יצאה מן הנמל (ביום שבו פסקה הרוח וכל הדייגים כבר חזרו אל החוף עם הרשתות) ולא חזרה.';
    assert.deepEqual(await read([set([long, 'השמיים היו בהירים.'], { right: 520, width: 240, gap: 20 })]), [long, 'השמיים היו בהירים.']);
    const plain = (s, y) => ({ x: 520 - s.length * STEP, y, str: [...s].reverse().join('') });
    assert.deepEqual(await read([[plain('האיש (הזקן) אמר כן.', 80), plain('א) ראה גם (בעמוד', 140)]]), ['האיש (הזקן) אמר כן.', 'א) ראה גם (בעמוד']);
  });
  await check('an Arabic word in an English line is not turned round', async () => {
    // Its letters come one by one from many programs, in the order they stand on the page.
    let x = 80; const at = (str, dir) => ({ str, dir, x, x1: (x += str.length * STEP), width: str.length * STEP, y: 80, height: SIZE, fontName: 'f' });
    const items = [at('The word (', 'ltr'), ...[...'باتك'].map((c) => at(c, 'rtl')), at(') means ', 'ltr'), ...[...'مايألا'].map((c) => at(c, 'rtl')), at(' 1929 in the other language.', 'ltr')];
    assert.equal(buildLineFromItems(items, new Map(), 1, 0, [0, W]).text, 'The word (كتاب) means الأيام 1929 in the other language.');
  });
  await check('an English line on a page of Hebrew keeps its order, though one of the words at its ends is Hebrew', async () => {
    const he = paragraph(HE, 60, 1), said = ['The first word is שמים', 'שמים is the name used here.', 'Now learn the word for heaven: שמים', 'The word for earth is ארץ and it is feminine.', 'הספר The Old Man and the Sea', 'The Old Man and the Sea הוא ספר ישן'];
    const ops = [...set([he], { right: 520, width: 440 }), ...said.flatMap((t, i) => (i < 4 ? fromLeft(t, 400 + i * 40) : line(pieces(t), 520, 400 + i * 40)))];
    assert.deepEqual((await read([ops])).slice(1), said);
  });
  await check('an English paragraph that fills its lines on a page of Hebrew keeps its order in each', async () => {
    const words = 'the word שמים stands at the end or at the start of a line in a book for learners and'.split(' '), text = 'Here ' + Array.from({ length: 90 }, (_, i) => words[i % words.length]).join(' ') + ' so on.';
    let l = '', y = 480; const ops = set([paragraph(HE, 130, 1)], { right: 520, width: 440 });
    const draw = () => { ops.push(...fromLeft(l, y)); y += 16; };
    let ends = 0; for (const w of text.split(' ')) { if (l.length + 1 + w.length > 73) { if (RIGHT.test(l.split(' ')[0]) || RIGHT.test(l.split(' ').at(-1))) ends++; draw(); l = w; } else l += (l ? ' ' : '') + w; } draw();
    assert.ok(ends, 'no line begins or ends with the word'); assert.equal((await read([ops])).at(-1), text);
  });
  await check('wherever a Hebrew word stands in an English paragraph after a Hebrew one, at the end of a line too, and the other way round', async () => {
    const en = 'is the very first word of the book and it stands at the opening of the text and goes on over the next line as any other word of it would'.split(' '), wrong = [];
    for (const space of [16, 34]) for (let at = 0; at <= en.length; at++) {
      const text = [...en.slice(0, at), 'בראשית', ...en.slice(at)].join(' ') + '.', ops = set([paragraph(HE, 110, 1)], { right: 520, width: 440 }); let l = '', y = Math.max(...ops.map((o) => o.y)) + space;
      for (const w of text.split(' ')) if (l.length + 1 + w.length > 73) { ops.push(...fromLeft(l, y)); y += 16; l = w; } else l += (l ? ' ' : '') + w;
      ops.push(...fromLeft(l, y)); const got = await read([ops]); if (!got.join(' ').endsWith(text)) wrong.push(space + ' ' + at + ': ' + got.at(-1).slice(0, 90));
    }
    // A Hebrew paragraph whose lines are mostly the English names of books.
    const he = 'הדייג קרא בלילה ההוא את The Old Man and the Sea by Ernest Hemingway and Other Tales'.split(' ');
    for (let at = 1; at < 6; at++) { const text = [...HE.slice(0, 10 + at), ...he, ...HE.slice(0, 12), 'סוף.'].join(' '), got = await read([set([paragraph(HE, 60, 1), text, paragraph(HE, 60, 2)], { right: 520, width: 440, gap: 14 })]); if (got[1] !== text) wrong.push('Hebrew ' + at + ': ' + got[1]); }
    assert.deepEqual(wrong, []);
  });
  await check('an English paragraph keeps its order where paragraphs are set in and no room is between them', async () => {
    const he = [paragraph(HE, 50, 1), paragraph(HE, 50, 2)], wrong = [];
    for (const [lines, gap] of [
      [['בראשית is the very first word of the book and it stands at the opening.'], 16],
      [['This page explains how the opening verses of the text work and why', 'בראשית stands at the opening of the text and governs the whole sense.'], 16],
      [['בראשית is the very first word of the book and stands at its opening', 'and goes on over the next line of it.'], 26],
      [['בראשית is what a reader of the book in its own tongue meets before', 'השמיים'], 16],
    ]) {
      const ops = set([he[0]], { right: 520, width: 440, indent: 4 }), put = () => Math.max(...ops.map((o) => o.y)); let y = put() + 16;
      lines.forEach((l, i) => ops.push(...fromLeft(l, y + i * gap).map((o) => (i ? o : { ...o, x: o.x + 24 }))));
      ops.push(...set([he[1]], { right: 520, width: 440, indent: 4, y: put() + 16 }));
      const got = (await read([ops])).join(' '); if (!got.includes(lines.join(' '))) wrong.push(got.slice(he[0].length, -he[1].length));
    }
    assert.deepEqual(wrong, []);
  });
  await check('Arabic figures: a range with a short dash, a date, and signs after them', () => {
    // As the PDF's reader gives them: in order already, but for a long dash between two.
    const said = (...parts) => { let x = 80; return buildLineFromItems(parts.map(([str, dir]) => ({ str, dir, x, x1: (x += str.length * STEP), width: str.length * STEP, y: 80, height: SIZE, fontName: 'f' })), new Map(), 1, 0, [0, W]).text; };
    const after = (n) => said([n, 'rtl'], [' ', 'ltr'], ['الحرب', 'rtl']);
    assert.deepEqual(['١٢-١٥.', '٢٠٢٤-٠١-١٥.', '١٩١٨–١٩١٤.', '١٩١٨–١٩١٤!', '١٩١٨–١٩١٤. ', '١٩١٤ – ١٩١٨'].map((n) => after(n).trim()), ['الحرب ١٢-١٥.', 'الحرب ٢٠٢٤-٠١-١٥.', 'الحرب ١٩١٤–١٩١٨.', 'الحرب ١٩١٤–١٩١٨!', 'الحرب ١٩١٤–١٩١٨.', 'الحرب ١٩١٤ – ١٩١٨']);
    assert.equal(said(['The note says ', 'ltr'], ['١٩١٤', 'rtl'], [' ', 'ltr'], ['سنة', 'rtl'], [' on page 2.', 'ltr']), 'The note says سنة ١٩١٤ on page 2.');
  });
  await check('Persian figures: a number whose figures are named partly as Arabic ones is one number, and several with commas stand in turn', () => {
    // What Chromium prints in Arial, as the PDF's reader gives it: from left to right, figure by figure, only ۴, ۵ and ۶ named Persian.
    const NAMED = { '۰': '٠', '۱': '١', '۲': '٢', '۳': '٣', '۷': '٧', '۸': '٨', '۹': '٩' }, set = (parts) => { let x = 80; return parts.map(([str, dir, size = SIZE]) => ({ str, dir, x, x1: (x += str.length * STEP), width: str.length * STEP, y: 80, height: size, fontName: 'f' })); };
    const said = (parts, beside = '۴۵۶') => { const line = buildLineFromItems(set(parts), new Map(), 1, 0, [0, W]); normalizeArabicLookalikesInPages([{ lines: [line, { text: beside }] }], 'fa'); return line.text; };
    const arial = (drawn) => said([...(drawn.match(/[۴-۶][–\-/:]?|./gu) || []).map((c) => [NAMED[c] || c, NAMED[c] || c === '٫' ? 'rtl' : 'ltr']), [' ', 'ltr'], ['سال', 'rtl']]);
    // Drawn from the left, and as it is read.
    const all = [['۱۳۹۵–۱۳۹۰', '۱۳۹۰–۱۳۹۵'], ['.۱۳۹۵–۱۳۹۰', '۱۳۹۰–۱۳۹۵.'], ['۱۵-۱۲', '۱۲-۱۵'], ['۱۴۰۳/۰۵/۱۲', '۱۴۰۳/۰۵/۱۲'], ['۳٫۱۴', '۳٫۱۴'], ['۱۴:۳۵', '۱۴:۳۵'], ['۱۳۴۵', '۱۳۴۵'], ['۱۳۵۶ – ۱۳۴۵', '۱۳۴۵ – ۱۳۵۶']];
    assert.deepEqual(all.map(([drawn]) => arial(drawn)), all.map(([, read]) => 'سال ' + read));
    // The same in fonts that name them rightly, in one piece.
    const whole = [...all, ['.۶ ،۵ ،۴', '۴، ۵، ۶.'], ['۵۶ ،۳۴ ،۱۲', '۱۲، ۳۴، ۵۶'], ['۳ ۲ ۱', '۱ ۲ ۳']];
    assert.deepEqual(whole.map(([drawn]) => said([[drawn, 'ltr'], [' ', 'ltr'], ['سال', 'rtl']])), whole.map(([, read]) => 'سال ' + read));
    // Arabic ones the PDF's reader has turned already.
    for (const n of ['١، ٢، ٣.', '١٢، ٣٤، ٥٦', '١٢-١٥']) assert.equal(said([[n, 'rtl'], [' ', 'ltr'], ['سنة', 'rtl']], ''), 'سنة ' + n);
    // A note's mark beside a year is no figure of it.
    assert.equal(said([['۴', 'ltr', 7], ['١٣٩', 'rtl'], ['۵', 'ltr'], [' ', 'ltr'], ['سال', 'rtl']]).replace(/ /g, ''), 'سال۴۱۳۹۵');
  });
  await check('vowel signs, a hamza and the points of Hebrew are written after the letter they are drawn on', () => {
    // Where Chromium puts them in Arial, Tahoma and Segoe UI: [letters, x, width, how much higher], from left to right.
    const said = (list) => {
      const all = list.map(([str, x, width, up = 0]) => ({ str, dir: 'rtl', x, x1: x + width, width, y: 80 - up, height: SIZE, fontName: 'f' }));
      return buildLineFromItems(marksOnLetters(all.filter((i) => i.str !== ' '), all.filter((i) => i.str === ' ')), new Map(), 1, 0, [0, W]).text;
    };
    assert.equal(said([['ﺐ', 100, 8.6], ['َ', 101.6, 0, -1], ['ﺘ', 108.6, 2.9], [' َ', 108.2, 0, 1], ['ﻛ', 111.5, 4.7], ['َ', 111.8, 0]]), 'كَتَبَ');
    assert.equal(said([['ه', 100, 3.4], [' ٔ', 100.1, 0, -3], ['ر', 103.4, 6], ['ﺎ', 109.4, 3], ['ﻤ', 112.4, 5], ['ﺷ', 117.4, 6]]), 'شمارهٔ');
    assert.equal(said([['ل', 100, 6.1], [' ُ', 100.9, 0], ['ﺟ', 106.1, 6.4], ['ُ', 107, 0, 1], ['ر', 112.5, 5.9], ['\uFC60', 114.3, 0, -2], ['ﻟ', 118.4, 2], ['ا', 120.4, 2]]), 'الرَّجُلُ'.normalize('NFD').replace(/\u064E\u0651/g, '\u0651\u064E'));
    assert.equal(said([['ית', 100, 11.8], ['\u05C1ש', 111.8, 9.8], ['ִ', 112.7, 0], ['א', 121.6, 8], ['ר', 129.6, 6.8], ['ֵ', 131, 0], ['ב', 136.4, 9.7], ['\u05B0\u05BC', 136.4, 0]]), 'ב\u05BC\u05B0ר\u05B5אש\u05C1\u05B4ית');
    assert.equal(said([['ת', 100, 7], ['ד', 107, 7.2], ['ֶ', 108.5, 0], ['\u05BCק', 114.2, 8.1], ['ֶ', 114.8, 0], ['נ', 122.3, 4.8], ['ֻ', 121.4, 0], ['מ', 127.1, 8.2], ['ְ', 128.2, 0]]), 'מ\u05B0נ\u05BBק\u05BC\u05B6ד\u05B6ת');
    assert.equal(said([['ם', 100, 7], ['\u05B9ו', 107, 3], ['ל', 110, 6], ['\u05C1ש', 116, 8], ['ָ', 119, 0]]), 'ש\u05C1\u05B8לו\u05B9ם');
    assert.equal(said([['\u05C1ש', 100, 8.3], ['י', 108.3, 3], ['אִ', 114.3, 6.8], ['ה', 118.1, 7.2], ['ָ', 120.4, 0]]), 'ה\u05B8א\u05B4יש\u05C1', 'a letter measured from its sign');
    assert.equal(said([['ﺑ', 100, 3], ['ْ', 100.3, 0], ['\uFEFB', 103, 6.5], ['ِ', 106.9, 0]]), 'لِابْ', 'two letters drawn as one');
    assert.equal(said([[' ', 96, 4.4], ['ר', 100, 6], ['מַ', 107.8, 7], ['אָ', 114.8, 7]]).normalize('NFC'), 'אָמַר'.normalize('NFC'), 'and the next one too');
    assert.equal(said([['איש', 100, 18], ['הָ', 120.7, 8.1], [' ', 126.7, 4.4], ['אמר', 130, 18]]).normalize('NFC'), 'אמר הָאיש'.normalize('NFC'), 'beside a space');
    assert.equal(said([['أ', 100, 2.5], ['رَ', 104.2, 5.9, -5], ['ﻗ', 108.4, 3.2], ['ا', 111.6, 2.5]]), 'اقرَأ', 'on a line of its own');
    // A space between two words stays, whether it is drawn or the words only stand apart.
    const same = (list, want) => assert.equal(said(list).normalize('NFC'), want.normalize('NFC'));
    same([['ם', 100, 7.2], ['ִ', 108.2, 0], ['י', 107.2, 3], ['ַ', 112.6, 0], ['מ', 110.2, 7.2], [' ', 117.4, 4.4], ['\u05B9ו', 120.7, 3], ['\u05BCב', 123.7, 6.5]], 'בּוֹ מַיִם');
    same([['ם', 100, 7.2], ['ִ', 108.2, 0], ['י', 107.2, 3], ['ַ', 112.6, 0], ['מ', 110.2, 7.2], ['\u05B9ו', 120.7, 3], ['\u05BCב', 123.7, 6.5]], 'בּוֹ מַיִם');
    same([['ים', 100, 10], ['ִ', 113, 0], ['\u05BCב', 110, 6.8], ['רַ', 120.6, 6.7], [' ', 123.5, 4.4], ['ם', 126.8, 8.3]], 'ם רַבִּים');
    for (const text of ['كَتَبَ الوَلَدُ دَرْسَهُ فِي الدَّفْتَرِ', 'شمارهٔ خانهٔ پدرم بزرگ است', 'مثلاً این کتاب تقریباً تمام شده است', 'לְךָ הַבַּיִת וְלָהּ הַגַּן', 'وَ رَ دَ']) {
      let x = 500; const words = text.split(' ').map((w) => { const width = w.replace(/\p{M}/gu, '').length * STEP; x -= width + 3.3; return [w, x, width]; });
      same(words, text);
    }
    // Tahoma sets the signs of narrow letters to the left of them. Each is drawn right before its letter, as on most pages.
    same([['ים', 100, 10], ['ִ', 111, 0], ['ב', 110, 7.7], ['\u05B9ו', 117.7, 3.3], ['ט', 121, 8.4], ['ְ', 127.7, 0], ['ו', 129.4, 3.3], [' ', 132.7, 5], ['ים', 136.5, 11.5], ['ִ', 148.5, 0], ['\u05BCב', 148, 7.7], ['ַ', 157.3, 0], ['ר', 155.6, 6.8]], 'רַבִּים וְטוֹבִים');
    same([['ﺮ', 100, 5], ['َ', 106, 0], ['ﺘ', 105, 4.2], ['ﻔ', 109.2, 5], ['ﺪ\uFC60', 115, 6.6, 2], [' ', 118, 4.4]], 'دَّفتَر');
    // On no letter it stays, and Latin accents are not touched.
    assert.equal(marksOnLetters([{ str: 'َ', dir: 'rtl', x: 10, x1: 10, width: 0, y: 80, height: SIZE }]).length, 1);
    assert.deepEqual(marksOnLetters([{ str: 'e', x: 10, x1: 15, width: 5, y: 80, height: SIZE }, { str: '\u0301', x: 15, x1: 15, width: 0, y: 80, height: SIZE }]).map((i) => i.str), ['e', '\u0301']);
  });
  await check('Persian figures alone on a line, on a page that is read from the right', async () => {
    assert.deepEqual(await read([[...line(pieces('در سال های دور کتاب چاپ شد'), 520, 80), { x: 460, y: 140, str: '۱۳۹۵–۱۳۹۰' }]]), ['در سال های دور کتاب چاپ شد', '۱۳۹۰–۱۳۹۵']);
  });
  await check('figures that look alike are Persian where a book has Persian ones, and stay Arabic in Arabic', () => {
    const now = (...texts) => { const pages = [{ lines: texts.map((text) => ({ text })) }]; normalizeArabicLookalikesInPages(pages, ''); return pages[0].lines.map((l) => l.text); };
    assert.deepEqual(now('در سال ١٣٩٠ آمد', 'و ١٣٩۵ رفت'), ['در سال ۱۳۹۰ آمد', 'و ۱۳۹۵ رفت']);
    assert.deepEqual(now('في سنة ١٩٣٠ و١٩٤٥', 'سال ١٣٩۵'), ['في سنة ١٩٣٠ و١٩٤٥', 'سال ۱۳۹۵']);
    assert.deepEqual(now('في سنة ١٩٣٠ و١٩٤٥'), ['في سنة ١٩٣٠ و١٩٤٥']);
  });
  await check('years, ranges and the full stop after a number or a Latin word', async () => {
    // As a browser draws them: what ends the sentence before the number, and a range from the right.
    const drawn = (words, last, y) => { const w = words.length * STEP; return [{ x: 520 - w, y, str: [...words].reverse().join('') }, { x: 520 - w - STEP - last.length * STEP, y, str: last }]; };
    const he = [['הוא נולד בשנת', '.1911', '1911.'], ['האם זה היה בשנת', '?1948', '1948?'], ['הוא קרא את', '.Hamlet', 'Hamlet.'], ['המלחמה הגדולה', '.1918–1914', '1914–1918.'], ['השנים', '1945 - 1939', '1939 - 1945'], ['עמודים', '12-15', '12-15'], ['המחיר ירד אל', '.50%', '50%.'], ['ביום', '12/3/1911', '12/3/1911']];
    const ar = [['ولد في سنة', '.1911', '1911.'], ['الحرب', '1918–1914', '1914–1918'], ['الصفحات', '15-12', '12-15'], ['الثمن', '3.50', '3.50'], ['الحرب', '.١٩١٨–١٩١٤', '١٩١٤–١٩١٨.'], ['هل قرأ كتاب', '؟Hamlet', 'Hamlet؟']];
    for (const list of [he, ar]) assert.deepEqual(await read([list.flatMap(([w, l], i) => drawn(w, l, 80 + i * 60))]), list.map(([w, , l]) => w + ' ' + l));
  });
  await check('a Persian line in an Arabic book keeps its letters, where the font names the Arabic ones rightly', () => {
    const pages = [{ lines: [...Array(300).fill('كتاب كبير في بيت قديم'), 'گفت که بیا'].map((text) => ({ text })) }]; normalizeArabicLookalikesInPages(pages, 'ar'); assert.equal(pages[0].lines.at(-1).text, 'گفت که بیا');
  });
  for (const [name, words] of [['Hebrew', HE], ['Arabic', AR]]) {
    await check(`${name}: a paragraph stays one, with room between or a first line set in, and columns are read from the right`, async () => {
      const six = Array.from({ length: 6 }, (_, k) => paragraph(words, 40 + k * 7, k));
      assert.deepEqual(await read([set(six, { right: 520, width: 420, gap: 14 })]), six, 'room between');
      assert.deepEqual(await read([set(six, { right: 520, width: 420, indent: 4 })]), six, 'the first line set in');
      const many = Array.from({ length: 7 }, (_, k) => paragraph(words, 46 + k * 4, k));
      assert.deepEqual(await read([set(many, { right: 540, width: 220, gap: 12, next: 280 })]), many, 'two columns');
    });
  }
  await check('letters that only look alike are put right in Arabic and Persian, and left in Urdu and Kurdish', async () => {
    const now = (text, language = '') => { const pages = [{ lines: [{ text }] }]; normalizeArabicLookalikesInPages(pages, language); return pages[0].lines[0].text; };
    assert.equal(now('ھذه ھي الكتب التي وجدھا في بیته علی الطاولة'), 'هذه هي الكتب التي وجدها في بيته علی الطاولة');
    assert.equal(now('در خانھ پدرم کتابی بود و گفت چیزی نیست'), 'در خانه پدرم کتابی بود و گفت چیزی نیست');
    assert.equal(now('إلیکم کتاب الشریک في المدينة'), 'إليكم كتاب الشريك في المدينة');
    const urdu = 'یہ کتاب میرے گھر میں تھی اور وہ بھی گم ہو گئی', kurdish = 'ئەم کتێبە لە ماڵی ئێمە بوو ھەروەھا';
    assert.equal(now(urdu), urdu); assert.equal(now(kurdish), kurdish);
    const long = 'كتب الرجل إلى أخيه في المدينة البعيدة '.repeat(12); assert.equal(now(long + 'عن گوته وكتابھ'), long + 'عن گوته وكتابه', 'one foreign name does not make it Persian');
  });
  await check('a short Arabic opening line does not flip an English PDF to right-to-left', async () => {
    const page1 = [
      ...line(pieces('بسم الله الرحمن الرحيم'), 420, 80),
      { x: 80, y: 120, str: 'NOTES ON HARBOUR LAW', size: 12 },
      { x: 80, y: 160, str: 'Chapter One', size: 18 },
      { x: 80, y: 190, str: 'The keeper of the bridge wrote down every cart that crossed before dusk.', size: 12 },
      { x: 80, y: 210, str: 'The river ran fast under the stone arches all autumn and through winter.', size: 12 },
      { x: 80, y: 250, str: 'Chapter Two', size: 18 },
      { x: 80, y: 280, str: 'In the spring the ferrymen repaired the wooden piers along the lower bend.', size: 12 },
    ];
    const { work } = await importPdfBuffer(dir, pdf([page1]), `ltr-with-rtl-header-${++n}.pdf`);
    assert.equal(work.dir, 'ltr');
  });
} finally { fs.rmSync(dir, { recursive: true, force: true }); }
process.exit(finish() ? 1 : 0);
