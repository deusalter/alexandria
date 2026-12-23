#!/usr/bin/env node
// Books in other scripts, and pages that mix them: each paragraph of a chapter runs its own way and says its language,
// with its number, its footnote and its marks on the right side, and nothing its script does not have.
import fs from 'node:fs';
import path from 'node:path';
import { openReader, select, equal, ok } from './helpers/reader.mjs';
import { importHtmlBuffer } from '../server/import/html.mjs';

const AR = 'كان فيما مضى من قديم الزمان وسالف العصر والأوان ملك من الملوك صاحب جند وأعوان وخدم وحشم، له ولدان أحدهما كبير والآخر صغير.', HE = 'המתרגם עומד בין שני בתים.', JA = '翻訳者は二軒の家のあいだに立っている。それぞれの家で、もう一方の家の人には聞こえない声を聞く。', HI = 'अनुवादक दो घरों के बीच खड़ा है।';
const EN = 'The nights are counted as they were counted there, and the spelling is kept as it was found in the first printing.';
const t = await openReader([]), { check } = t.runner;
function put(id, meta, chapters) {
  const d = path.join(t.dir, 'books', id); fs.mkdirSync(path.join(d, 'text'), { recursive: true }); fs.writeFileSync(path.join(d, 'meta.json'), JSON.stringify({ id, author: 'Nobody', ...meta }));
  chapters.forEach(([title, blocks, footnotes = []], i) => { const c = `${id.replace('w-', 't-')}-${i + 1}`; fs.writeFileSync(path.join(d, 'text', `00${i + 1}.json`), JSON.stringify({ id: c, workId: id, n: i + 1, title, blocks: blocks.map((b, j) => ({ id: `${c}:${j + 1}`, n: j + 1, kind: 'p', ...(typeof b === 'string' ? { text: b } : b) })), footnotes: footnotes.map((f) => ({ ...f, block: `${c}:${f.block}` })) })); });
}
put('w-nights', { title: 'ألف ليلة وليلة', language: 'Arabic' }, [['الليلة الأولى', [{ text: AR + ' ' + AR, em: [[4, 8]], refs: [{ id: 'f1', at: 22, mark: '1' }, { id: 'f2', at: 40, mark: '2' }] }, EN, '1234', HE, { kind: 'quote', text: AR }, { kind: 'table', rows: [['ليلة', '12'], ['Night', '13']] }], [{ id: 'f1', mark: '1', block: 1, paragraphs: [HE] }, { id: 'f2', mark: '2', block: 1, paragraphs: [EN] }]]]);
put('w-houses', { title: 'Between Two Houses', language: 'en' }, [['The translator', [EN + ' ' + EN, AR, { text: JA, em: [[0, 3]] }, HI, '山水', { kind: 'verse', text: 'واحد\nاثنان' }, EN]], ['二軒の家', [JA + JA + JA, EN]]]);
// Books as they are brought in, with a direction stored on their paragraphs.
async function bring(name, lang, paras) { const { work } = await importHtmlBuffer(t.dir, Buffer.from(`<!doctype html><html lang="${lang}"><head><meta charset="utf-8"><title>${name}</title></head><body><h1>${name}</h1>${paras.map((p) => `<p>${p}</p>`).join('')}<table><tr><td>Night</td><td>12</td></tr></table></body></html>`), name + '.html'), at = path.join(t.dir, 'books', work.id, 'text'); return JSON.parse(fs.readFileSync(path.join(at, fs.readdirSync(at).sort()[0]), 'utf8')); }
const broughtRight = await bring('ليال', 'ar', [AR, EN, '1234', AR, 'Hamlet ' + AR, 'The word سلام is a greeting, and it is said at meeting and at parting in many lands.']), broughtLeft = await bring('Words', 'en', [EN, 'שלום is the Hebrew word for peace, and it is used as a greeting at meeting and at parting.', HE, EN, 'Hamlet ' + AR]);
await t.restart();
const ways = (p, id) => p.evaluate((id) => [...document.querySelectorAll(`.book[data-text="${id}"] .blk`)].map((e) => [getComputedStyle(e).direction, e.closest('[lang]').lang].join(' ')), id);
// Where the first letter of a paragraph stands in its column, and its number.
const sides = (p, id) => p.evaluate((id) => { const c = document.querySelector(`.book[data-text="${id}"] .column`).getBoundingClientRect(); return [...document.querySelectorAll(`.book[data-text="${id}"] p.blk`)].map((e) => { const w = document.createTreeWalker(e, NodeFilter.SHOW_TEXT, (n) => n.parentElement.closest('.pn') ? 2 : 1), n = w.nextNode(), r = document.createRange(); r.setStart(n, 0); r.setEnd(n, 1); const x = r.getBoundingClientRect(), pn = e.querySelector('.pn').getBoundingClientRect(); return [c.right - x.right < c.width / 4 ? 'right' : x.left - c.left < c.width / 4 ? 'left' : 'middle', pn.left > c.right ? 'right' : pn.right < c.left ? 'left' : 'inside'].join(' '); }); }, id);

await check('in an Arabic chapter an English paragraph runs from the left, one without letters goes on as the one before, and each says its language', async () => {
  const p = await t.page('#reader/t-nights-1', { w: 1440, h: 900 });
  equal(await ways(p, 't-nights-1'), ['rtl ar', 'ltr und', 'ltr ar', 'rtl he', 'rtl ar', 'rtl ar'], 'the ways'); equal(await sides(p, 't-nights-1'), ['right right', 'left left', 'left left', 'right right'], 'the first letter, and the number of the paragraph');
  equal(await p.evaluate(() => [...document.querySelectorAll('.book .fnote')].map((e) => [getComputedStyle(e).direction, e.lang, e.getBoundingClientRect().left > document.querySelector('.book .column').getBoundingClientRect().right].join(' '))), ['rtl he true', 'ltr und true'], 'its footnotes, beside the page where they always stand');
  equal(await p.evaluate(() => { const e = document.querySelector('.book em'), s = getComputedStyle(e); return [s.fontSynthesisStyle, +s.fontWeight >= 600]; }), ['none', true], 'words set apart: heavier, and not slanted');
  equal(await p.evaluate(() => [...document.querySelectorAll('.book td')].map((e) => getComputedStyle(e).direction)), ['rtl', 'rtl', 'ltr', 'rtl'], 'the cells of a table'); await p.close();
});
await check('in an English chapter each other script has its own way, language, dots and first line', async () => {
  const p = await t.page('#reader/t-houses-1', { w: 1440, h: 900 }); await p.waitForSelector('.book[data-text="t-houses-2"] .blk');
  equal(await ways(p, 't-houses-1'), ['ltr en', 'rtl ar', 'ltr ja', 'ltr hi', 'ltr ja', 'rtl ar', 'ltr en'], 'the ways'); equal(await sides(p, 't-houses-1'), ['left left', 'right right', 'left left', 'left left', 'left left', 'left left'], 'the sides');
  equal(await p.evaluate(() => { const em = getComputedStyle(document.querySelector('.book em')); return [em.fontSynthesisStyle, em.textEmphasisStyle.includes('dot')]; }), ['none', true], 'dots in Japanese');
  const [first, title] = await p.evaluate(() => { const P = document.querySelector('.book[data-text="t-houses-2"]'), b = P.querySelector('p.first'), s = getComputedStyle(b), f = getComputedStyle(b, '::first-line'); return [[b.lang, f.fontVariantCaps, f.fontSize === s.fontSize, b.classList.contains('drop')], P.querySelector('.text-head').lang]; });
  equal(first, ['ja', 'normal', true, false], 'a chapter that begins in Japanese'); equal(title, 'ja', 'and its title'); equal(await p.evaluate(() => [...document.querySelectorAll('.book[data-text="t-houses-1"] [lang]')].some((e) => e.textContent.includes('\u00AD'))), false, 'words of another language are not broken by English rules'); await p.close();
});
await check('a book that was brought in: an English paragraph in an Arabic one runs from the left, and one word of another script at the start turns nothing', async () => {
  ok(broughtRight.blocks.some((b) => b.dir === 'rtl' && b.text === EN), 'nothing is stored on it any more: this check needs another book');
  for (const [book, want] of [[broughtRight, ['rtl', 'ltr', 'ltr', 'rtl', 'rtl', 'ltr', 'ltr']], [broughtLeft, ['ltr', 'ltr', 'rtl', 'ltr', 'rtl', 'ltr']]]) {
    const p = await t.page('#reader/' + book.id, { w: 1440, h: 900 }); equal(await p.evaluate((id) => [...document.querySelectorAll(`.book[data-text="${id}"] .blk:not(h2, h3)`)].map((e) => getComputedStyle(e).direction), book.id), want, book.title); await p.close();
  }
});
await check('a mark on Arabic words inside an English chapter stays on them, and the paragraph keeps its way', async () => {
  const p = await t.page('#reader/t-houses-1', { w: 1440, h: 900 }), quote = AR.slice(9, 20); await select(p, 't-houses-1:2', quote); await p.keyboard.press('m'); await p.waitForSelector('.book mark.hl');
  equal(await p.evaluate(() => { const e = document.querySelector('.book mark.hl').closest('.blk'); return [document.querySelector('.book mark.hl').textContent, e.lang, getComputedStyle(e).direction]; }), [quote, 'ar', 'rtl'], 'the mark'); await p.close();
});
TESTawait check('while a scan is read, a paragraph whose language later pages tell stays where it is, and so does the note you are writing beside it', async () => {
  const p = await t.page('#reader/t-houses-1', { w: 1440, h: 900 }); await p.waitForFunction(() => AX.state.place.page?.flow?.updateChapter);
  // The chapter comes in two parts: at first without the Japanese paragraph, which tells whose characters 山水 are.
  const part = (less) => p.evaluate((less) => { const P = AX.state.place.page; window.whole ||= P.chapter; P.flow.updateChapter(P, { ...window.whole, marks: P.chapter.marks, blocks: window.whole.blocks.filter((b, i) => !less || i !== 2) }); }, less);
  const at = () => p.evaluate(() => { const e = document.querySelector('[data-block="t-houses-1:5"]'), n = document.querySelector('.note'); return [e.lang, e === (window.first ||= e), !!n && !n.hidden && n.isConnected, document.activeElement.classList.contains('nt')]; });
  await part(true); await select(p, 't-houses-1:5', '山水'); await p.keyboard.press('n'); await p.waitForFunction(() => document.activeElement.classList.contains('nt')); await p.keyboard.type('Hills and'); equal(await at(), ['zh', true, true, true], 'before');
  await part(false); equal(await at(), ['ja', true, true, true], 'after'); await p.keyboard.type(' water'); equal(await p.locator('.nt').innerText(), 'Hills and water', 'the note');
  // Its words are read again and come out otherwise: the block is a new one, and the note stands beside that.
  await p.evaluate(() => { window.whole = { ...window.whole, blocks: window.whole.blocks.map((b, i) => (i === 4 ? { ...b, text: '山水画' } : b)) }; }); await part(false);
  equal(await p.evaluate(() => { const P = AX.state.place.page, it = P.items.right.find((x) => x.kind === 'yours'); return [it.anchor.isConnected, it.el.hidden, it.el.isConnected]; }), [true, false, true], 'a block set again');
  await p.setViewportSize({ width: 800, height: 900 }); await p.waitForFunction(() => document.querySelector('.note.under')?.closest('.column')); await p.close();
});
if (process.env.SHOT) for (const [th, l] of [['mordant', 'day'], ['mordant', 'night'], ['glossa', 'night'], ['proof', 'day']]) for (const [w, h] of [[1280, 800], [1920, 1080]]) for (const id of ['nights-1', 'houses-1']) { const p = await t.page('#reader/t-' + id, { w, h, query: `?theme=${th}&light=${l}&nohint` }); await p.screenshot({ path: `${process.env.SHOT}${id}-${th}-${l}-${w}.png` }); await p.close(); }
await t.finish();
