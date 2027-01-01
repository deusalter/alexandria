// Words are counted as those who write them count: the signs of Arabic, Hebrew and Hindi break no word, and in Chinese
// and Japanese every character is one. An exported book is called by its title in any script.
import assert from 'node:assert/strict';
import { fileNameFor, wordCount } from '../server/fs-atomic.mjs';
import { plain, wordsAt, wordsIn } from '../ui/studio/count.js';
import { tally } from '../ui/studio/tally.js';

let failed = 0;
async function check(name, fn) { try { await fn(); console.log(`PASS ${name}`); } catch (e) { failed++; console.log(`FAIL ${name} — ${e.stack || e}`); } }

const TEXTS = { ar: ['وَلَا بُدَّ لِلتَّرْجُمَانِ مِنْ أَنْ يَكُونَ بَيَانُهُ', 7], fa: ['می‌خواهم کتاب‌ها را بخوانم', 4], he: ['בְּרֵאשִׁית בָּרָא אֱלֹהִים, צה״ל וד"ר בתל־אביב', 6], hi: ['हिन्दी में क्या लिखा है? ज़िंदगी सुंदर है।', 8], ko: ['학교에서 도서관으로 갔다.', 3], el: ['Ἄνδρα μοι ἔννεπε, Μοῦσα', 4], vi: ['Đường phố Hà Nội đẹp.', 5],
  zh: ['道可道，非常道。', 6], ja: ['コーヒーを、飲む。', 7], mixed: ['我用 Windows 写作。', 5], en: ['Don’t you know, it’s 3.5 well-known miles.', 7], nfd: ['cafe\u0301 au lait', 3],
  hanja: ['學校에서 圖書館으로 갔다', 3], pc: ['PC방에 갔다', 2], pointed: ['צַהַ"ל', 1], wide: ['我用Windows，Mac和Linux。', 6], th: ['ภาษาไทยเป็นภาษา ที่มี', 6] };
await check('in the Studio, and in what is exported', () => {
  for (const [lang, [text, words]] of Object.entries(TEXTS)) { assert.equal(wordsIn(text), words, `${lang} in the Studio`); assert.equal(wordCount(text), words, `${lang} elsewhere`); }
  const t = performance.now(); wordCount('中 ' + '-'.repeat(100000)); wordsIn('中'.repeat(100000)); assert.ok(performance.now() - t < 1500, 'a long row of signs takes no time');
  assert.equal(wordCount('He said — 中'), 4); assert.equal(wordCount('one — two'), 3, 'where there are spaces nothing is counted otherwise than it was'); assert.equal(wordCount(['a b', 'c']), 3); assert.equal(wordCount(null), 0);
});
await check('the count agrees with the positions of the words, including where scripts meet', () => {
  const samples = [...Object.values(TEXTS).map(([text]) => text), '3,200.50', 'well‑read', 'a..b', '\u0301e\u0301', '[[one|two three]]', '<!-- hidden -->'];
  for (const a of samples) for (const b of samples) {
    const text = a + '-' + b;
    assert.equal(wordsIn(text), wordsAt(plain(text)).length, text);
  }
});
await check('counting a long chapter does not collect every word in an array', () => {
  const chapter = 'A line in winter. '.repeat(5000);
  const match = String.prototype.match;
  let collected = 0;
  try {
    String.prototype.match = function (re) {
      const found = match.call(this, re);
      if (this === chapter && found) collected += found.length;
      return found;
    };
    assert.equal(wordsIn(chapter), 20000);
  } finally { String.prototype.match = match; }
  assert.equal(collected, 0);
});
await check('what a sitting adds to a Chinese draft is as long as it looks', () => {
  const { added, out } = tally(['道可道，非常道。'], ['道可道，非常道。名可名。']);
  assert.deepEqual([added, out], [3, 0]);
});
await check('marking a word italic, bold or underlined before an apostrophe keeps the same word count', () => {
  const cases = [
    "Bram's coat",
    "***Bram***'s coat",
    "*Bram*'s coat",
    "**Bram**'s coat",
    "_Bram_'s coat",
    "<u>Bram</u>'s coat",
    "==Bram=='s coat",
    "~~Bram~~'s coat",
    "***Bram***\u2019s coat",
    '<span class="smallcaps">Bram</span>\'s coat',
    "**very *old***'s",
  ];
  for (const sample of cases) {
    const expected = sample.includes('coat') ? 2 : 2;
    assert.equal(wordsIn(sample), expected, sample);
    assert.equal(wordsIn(sample), wordsAt(plain(sample)).length, 'wordsAt matches: ' + sample);
  }
  assert.equal(wordsIn('2 * 3 equals 6'), 4, 'standalone math asterisks do not vanish');
  assert.deepEqual([tally(["Bram's coat"], ["***Bram***'s coat"]).added, tally(["Bram's coat"], ["***Bram***'s coat"]).out], [0, 0]);
});
await check('a file is called as the book is, and by no sign a computer refuses', () => {
  for (const [title, name] of [['My Novel: Part 1', 'my-novel-part-1'], ['Truyện Đường phố', 'truyen-duong-pho'], ['吾輩は猫である', '吾輩は猫である'], ['كتاب الحيوان', 'كتاب الحيوان'], ['гость? «дом/сад»', 'гость «дом сад»'], ['..夜..', '夜'], ['夜\u202e\n:*', '夜'], ['', 'ms-1'], ['???', 'ms-1']]) assert.equal(fileNameFor(title, 'ms-1'), name);
  assert.ok([...fileNameFor('長'.repeat(300), 'x')].length <= 60);
});
console.log(`failed: ${failed}`);
process.exit(failed ? 1 : 0);
