// The small readings printed over Japanese and Chinese words: brought in with a book, given back to a book that was
// brought in before they were kept, and set over their words without moving a letter of the text or a mark on it.
import fs from 'node:fs';
import path from 'node:path';
import AdmZip from 'adm-zip';
import { openReader, select, equal, ok } from './helpers/reader.mjs';
import { importEpubBuffer } from '../server/import/epub.mjs';
import { importHtmlBuffer } from '../server/import/html.mjs';

const BODY = `<h1><ruby>坊<rt>ぼ</rt></ruby>っちゃん</h1>
<p>親譲りの<ruby>無鉄砲<rp>(</rp><rt>むてっぽう</rt><rp>)</rp></ruby>で小供の時から<ruby>損<rt>そん</rt></ruby>ばかりしている。<a href="#n1" epub:type="noteref">1</a></p>
<p><ruby><rb>東</rb><rb>京</rb><rt>とう</rt><rt>きょう</rt></ruby>へ行く。</p><p><ruby>空<rt>そら</rt></ruby>。</p><p><ruby>空<rt>から</rt></ruby>。</p>
<aside epub:type="footnote" id="n1"><p>1. <ruby>注<rt>ちゅう</rt></ruby>である。</p></aside>`;
function epub() {
  const z = new AdmZip(), put = (n, s) => z.addFile(n, Buffer.from(s));
  put('mimetype', 'application/epub+zip');
  put('META-INF/container.xml', '<?xml version="1.0"?><container version="1.0" xmlns="urn:oasis:names:tc:opendocument:xmlns:container"><rootfiles><rootfile full-path="c.opf" media-type="application/oebps-package+xml"/></rootfiles></container>');
  put('c.opf', '<?xml version="1.0"?><package xmlns="http://www.idpf.org/2007/opf" version="3.0" unique-identifier="i"><metadata xmlns:dc="http://purl.org/dc/elements/1.1/"><dc:title>坊っちゃん</dc:title><dc:creator>夏目漱石</dc:creator><dc:language>ja</dc:language><dc:identifier id="i">x</dc:identifier></metadata><manifest><item id="a" href="a.xhtml" media-type="application/xhtml+xml"/></manifest><spine><itemref idref="a"/></spine></package>');
  put('a.xhtml', `<?xml version="1.0"?><html xmlns="http://www.w3.org/1999/xhtml" xmlns:epub="http://www.idpf.org/2007/ops"><head><title>x</title></head><body>${BODY}</body></html>`);
  return z.toBuffer();
}
const t = await openReader([]), { check } = t.runner;
const chapters = (id) => { const dir = path.join(t.dir, 'books', id, 'text'); return fs.readdirSync(dir).map((f) => path.join(dir, f)); }, read = (f) => JSON.parse(fs.readFileSync(f, 'utf8'));
const readings = (d) => Object.fromEntries([...d.blocks.map((b) => [b.text, b.ruby]), ...d.footnotes.map((f) => [f.paragraphs[0], f.ruby])].filter((x) => x[1]));
const WANT = { '親譲りの無鉄砲で小供の時から損ばかりしている。': [[4, 7, 'むてっぽう'], [14, 15, 'そん']], '東京へ行く。': [[0, 1, 'とう'], [1, 2, 'きょう']], '空。': [[0, 1, 'から']], '注である。': [[[0, 1, 'ちゅう']]] };
let file, before, id;

await check('a book brings its readings with it, and its text is only its words', async () => {
  id = (await importEpubBuffer(t.dir, epub(), 'botchan.epub')).work.id; [file] = chapters(id); const d = read(file), got = readings(d);
  for (const [text, ruby] of Object.entries(WANT)) equal(JSON.stringify(got[text]), JSON.stringify(ruby), text);
  const html = await importHtmlBuffer(t.dir, Buffer.from(`<html lang="ja"><head><title>頁</title></head><body>${BODY}</body></html>`), 'page.html'); equal(JSON.stringify(readings(read(chapters(html.work.id)[0]))['東京へ行く。']), JSON.stringify(WANT['東京へ行く。']), 'a page of the web');
});
await check('a book brought in before readings were kept has them when it is opened, and nothing else in it changes', async () => {
  before = read(file); const old = read(file); for (const x of [...old.blocks, ...old.footnotes]) delete x.ruby; fs.writeFileSync(file, JSON.stringify(old, null, 2));
  const p = await t.page('#reader/' + old.id, { ready: '.book .blk rt' }); const now = read(file); equal(JSON.stringify(readings(now)), JSON.stringify(readings(before)), 'its readings'); for (const x of [...now.blocks, ...now.footnotes]) delete x.ruby; equal(JSON.stringify(now), JSON.stringify(old), 'the chapter without them');
  const seen = await p.evaluate(() => [...document.querySelectorAll('.book .column ruby')].map((r) => [...r.childNodes].map((n) => n.textContent).join('|'))); equal(seen.join(' '), '無鉄砲|むてっぽう 損|そん 東|とう 京|きょう 空|そら 空|から', 'the page');
  const b = old.blocks.find((x) => x.text.startsWith('親譲り')).id;
  // A mark that begins inside a word with a reading and ends after it.
  await select(p, b, '砲で小供'); equal(await p.evaluate(async () => { const { selected } = await import('/ui/reader/offsets.js'), x = selected(document).parts[0]; return [x.start, x.end, x.quote, getSelection().toString()].join(' '); }), '6 10 砲で小供 砲で小供', 'what is chosen, and what is copied');
  const [line, plain] = await p.evaluate((b) => { const el = document.querySelector(`[data-block="${b}"]`), c = getComputedStyle(el); return [el.getBoundingClientRect().height, parseFloat(c.lineHeight)]; }, b); ok(Math.abs(line / plain - Math.round(line / plain)) < .06, `the lines keep their distance: ${line} for ${plain}`);
});
if (process.env.SHOT) { const p = await t.page('#reader/' + read(file).id, { ready: '.book .blk rt' }); await p.screenshot({ path: process.env.SHOT }); }
await t.finish();
