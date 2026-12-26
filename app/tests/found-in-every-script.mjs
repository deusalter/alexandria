// What is written in Arabic, Hebrew, Chinese, Japanese, Korean, Hindi, Greek and Vietnamese is found as people type it:
// in a book, a note and a chapter, by the whole archive's search, by the list of notes and by looking inside a book.
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { ensureArchiveLayout } from '../server/archive.mjs';
import { startServer } from '../server/index.mjs';
import { createSampleEpub } from './ui-harness.mjs';
import { pattern } from '../ui/reader/book.js';
import { fold, holds, marked, termsOf, unbroken } from '../ui/js/match.js';

let failed = 0;
async function check(name, fn) { try { await fn(); console.log(`PASS ${name}`); } catch (e) { failed++; console.log(`FAIL ${name} — ${e.stack || e}`); } }

// lang: [title, paragraphs, { what is typed: what is marked in the text }]
const WRITTEN = {
  ar: ['كتاب الحيوان', ['وَلَا بُدَّ لِلتَّرْجُمَانِ مِنْ أَنْ يَكُونَ بَيَانُهُ فِي نَفْسِ التَّرْجَمَةِ.', 'قال الجاحظ إن الكتاب وعاء ملئ علما.', 'مؤمن بالمسألة، والقرآن الكريم، وإلى الأمام في سنة ١٩٤٨.'],
    { الترجمة: 'التَّرْجَمَةِ', ترجمة: 'التَّرْجَمَةِ', كتاب: 'الكتاب', المسألة: 'بالمسألة', القران: 'والقرآن', الي: 'وإلى', 1948: '١٩٤٨' }],
  he: ['ספר הדרך', ['בְּרֵאשִׁית בָּרָא אֱלֹהִים אֵת הַשָּׁמַיִם וְאֵת הָאָרֶץ.', 'ד"ר כהן כתב: צה״ל ורש״י, על־פני תהום.', 'בשנת תש״ח יצא הספר לאור.'],
    { השמים: 'הַשָּׁמַיִם', שמים: 'הַשָּׁמַיִם', ארץ: 'הָאָרֶץ', 'צה"ל': 'צה״ל', 'ד״ר': 'ד"ר', 'על-פני': 'על־פני', ספר: 'הספר' }],
  zh: ['道德经', ['道可道，非常道。', '天下皆知美之为美，斯恶已。上善若水，水善利万物而不争。', '千里之行，始于足下。１９４９年出版。'],
    { 善利万物: '善利万物', 水: '水', '美之为美，斯恶': '美之为美，斯恶', 1949: '１９４９' }],
  ja: ['吾輩は猫である', ['吾輩は猫である。名前はまだ無い。', 'どこで生れたかとんと見当がつかぬ。コーヒーを飲む。'], { つかぬ: 'つかぬ', 猫: '猫', ｺｰﾋｰ: 'コーヒー' }],
  ko: ['홍길동전', ['학교에서 도서관으로 갔다. 책을 읽었습니다.'], { 책: '책을', 도서관: '도서관으로', '학교 도서관': '학교에서|도서관으로' }],
  hi: ['गोदान', ['किताब पढ़ना अच्छा है। हिन्दी में क्या लिखा है? ज़िंदगी सुंदर है।', 'के लिए कुल कील। सन् १९३६ में।'],
    { किता: 'किताब', हिन्: 'हिन्दी', हिंदी: 'हिन्दी', हिन्दी: 'हिन्दी', जिंदगी: 'ज़िंदगी', पढना: 'पढ़ना', सुन्दर: 'सुंदर', 1936: '१९३६' }],
  el: ['Ὀδύσσεια', ['Ἄνδρα μοι ἔννεπε, Μοῦσα, πολύτροπον.', 'Ο Οδυσσέας γύρισε. ΤΟ ΤΑΞΙΔΙ.'], { ανδρα: 'Ἄνδρα', οδυσσεας: 'Οδυσσέας', ταξίδι: 'ΤΑΞΙΔΙ' }],
  vi: ['Truyện Kiều', ['Đường phố Hà Nội đẹp, những điều trông thấy.'], { duong: 'Đường', dep: 'đẹp', đường: 'Đường', 'nhung dieu': 'những|điều', 'Hà Nội': 'Hà Nội' }],
};
const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'alx-scripts-'));
await ensureArchiveLayout(dir);
const srv = await startServer({ archiveDir: dir, port: 0, host: '127.0.0.1' });
const api = async (method, url, body, more) => {
  const raw = Buffer.isBuffer(body), res = await fetch(`http://127.0.0.1:${srv.port}${url}`, { method, headers: { Authorization: 'Bearer ' + srv.token, ...(body && !raw ? { 'Content-Type': 'application/json' } : {}), ...more }, body: raw ? body : body && JSON.stringify(body) });
  assert.ok(res.ok, `${method} ${url}: ${res.status}`); return res.json();
};
const has = (text, typed) => holds(fold(unbroken(text)), termsOf(typed)), inBook = (text, typed) => [...text.matchAll(pattern(typed))].map((m) => m[0]);
const inPieces = (text) => text.split(/\s+/).join('|');

try {
  for (const [lang, [title, text, typed]] of Object.entries(WRITTEN)) {
    const { work } = await api('POST', '/api/import', createSampleEpub({ title, author: 'A. Writer', chapters: [{ title: 'I', body: text }] }), { 'x-filename': 'book.epub' });
    await api('POST', '/api/notes/file', { title: 'Note ' + lang, content: text.join('\n\n') + '\n' });
    const { manuscript } = await api('POST', '/api/manuscripts', { title: 'Draft ' + lang, kind: 'novel' });
    await api('PUT', `/api/manuscripts/${manuscript.id}/chapters/1`, { title: 'One', text: text.join('\n\n') });
    WRITTEN[lang].work = work.id;
  }
  for (const [lang, all] of Object.entries(WRITTEN)) await check(`${lang}: a book, a note and a chapter are found by what is typed, and the words are marked`, async () => {
    const [, text, typed] = all;
    for (const [q, words] of Object.entries(typed)) {
      const { hits } = await api('GET', '/api/search?q=' + encodeURIComponent(q));
      for (const [kind, what] of [['passage', all.work], ['manuscript', 'Draft ' + lang], ['memory', 'Note ' + lang]]) {
        const hit = hits.find((h) => h.kind === kind && [h.workId, h.title, h.subtitle].some((x) => String(x || '').includes(what)));
        assert.ok(hit, `${q}: no ${kind}`);
        const seen = hit.snippet.filter((s) => s[1]).map((s) => s[0]).join('|');
        assert.ok(seen && (seen.includes(words) || inPieces(seen).includes(inPieces(words)) || words.includes(seen)), `${q}: ${kind} marks ${seen}`);
      }
      assert.ok((await api('GET', `/api/search/places?work=${all.work}&q=` + encodeURIComponent(q))).at.length, `${q}: nowhere in the book`);
      const { notes } = await api('GET', '/api/notes/list?q=' + encodeURIComponent(q)), note = notes.find((n) => n.title === 'Note ' + lang);
      assert.ok(note?.match && note.match.end > note.match.start, `${q}: not in the list of notes`);
      assert.ok(text.some((p) => has(p, q)), `${q}: not found by the page`);
      const p = text.find((x) => has(x, q)); assert.equal(marked(p, termsOf(q)).map((x) => x[0]).join(''), p, `${q}: the text stays as it is`);
      if (q !== 'ｺｰﾋｰ' && q !== '학교 도서관') assert.ok(inBook(text.join('\n'), q).length, `${q}: not found inside the book`);
    }
  });
  await check('the signs of Hindi spell its words: काल is not के लिए, nor कुल or कील', async () => {
    assert.equal((await api('GET', '/api/search?q=' + encodeURIComponent('काल'))).total, 0);
  });
  await check('Chinese words in quotation marks stand together', async () => {
    const found = async (q) => (await api('GET', '/api/notes/list?q=' + encodeURIComponent(q))).notes.length;
    assert.deepEqual([await found('天下 不争'), await found('"天下 不争"'), await found('“天下 不争”'), await found('"上善若水 水善利"')], [1, 0, 0, 1]);
  });
  await check('a name in Chinese or Korean is seen where other words touch it, and in no longer word of English', async () => {
    await api('POST', '/api/notes/file', { title: '东京', content: 'x\n' }); await api('POST', '/api/notes/file', { title: '홍길동', content: 'x\n' }); await api('POST', '/api/notes/file', { title: 'Harbourn', content: 'x\n' });
    await api('POST', '/api/notes/file', { title: 'Reise', content: '明天我去东京旅行。\n\n어제 홍길동이 왔다.\n\nThe Harbourns came.\n' });
    const of = async (name) => (await api('GET', '/api/notes/mentions?path=' + encodeURIComponent(name + '.md'))).mentions.map((m) => m.words);
    assert.deepEqual([await of('东京'), await of('홍길동'), await of('Harbourn')], [['东京'], ['홍길동'], []]);
  });
  await check('inside a book: a letter typed plainly finds it with its accents, one typed with an accent only itself', () => {
    assert.deepEqual([inBook('café cafe cafe\u0301', 'cafe').length, inBook('café cafe', 'café')], [3, ['café']]);
    assert.deepEqual(inBook('“Łódź” isn’t Lodz', 'lodz'), ['Łódź', 'Lodz']);
    assert.equal(pattern('  '), null); assert.doesNotThrow(() => pattern('a.b*(c)[d]\\ — “x” $ ^ ? + | {2} / -'));
  });
} finally {
  await srv.close();
  await fs.rm(dir, { recursive: true, force: true, maxRetries: 5 });
}
console.log(`failed: ${failed}`);
process.exit(failed ? 1 : 0);
