// The pages of an export, for a frame: every format, nothing of the manuscript able to run, and Word read back rightly.
/* global stage */ // of the page that is looked at
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { previewExport, readXml } from '../server/export/preview.mjs';
import { exportManuscriptPdf } from '../server/export/pdf.mjs';
import { createRunner, launchBrowser, startRealServer } from './ui-harness.mjs';
import { equal, ok } from './helpers/bare.mjs';

const { check, finish } = createRunner(), dir = fs.mkdtempSync(path.join(os.tmpdir(), 'alex-preview-')), at = path.join(dir, 'manuscripts', 'ms-a'); fs.mkdirSync(at, { recursive: true });
fs.writeFileSync(path.join(at, '01.md'), 'It <script>alert(1)</script> began & went on.[^1]\n\n- one\n- two\n\n[^1]: A *note*.'); fs.writeFileSync(path.join(at, '02.md'), 'Second <img src=x onerror=alert(1)>.');
fs.writeFileSync(path.join(at, 'manuscript.json'), JSON.stringify({ id: 'ms-a', title: 'A </style></script><script>bad()</script> "Title"', byline: 'O. Reader', kind: 'novel', chapters: [{ n: 1, title: 'One </script><b>', file: '01.md' }, { n: 2, title: 'Two', file: '02.md' }] }));

for (const format of ['pdf', 'epub', 'docx', 'markdown']) await check(`${format}: one script, the one made here, and what was written stays words`, async () => {
  const { html, policy } = await previewExport(dir, 'ms-a', format, {}), nonce = /nonce-([^']+)/.exec(policy)[1];
  equal((html.match(/<script/gi) || []).length, 1, 'scripts'); ok(html.includes(`<script nonce="${nonce}">`), 'its nonce'); ok(/default-src 'none'/.test(policy) && !/unsafe-inline'[^;]*;[^;]*script/.test(policy), 'nothing else may load');
  ok(!/<img[^>]*onerror/i.test(html), 'no picture that runs'); ok(html.replace(/\u00AD|<\/?span[^>]*>/g, '').includes('went on.'), 'the words'); ok(!html.includes('file:///'), 'no paths of this computer');
});
await check('what was asked for is what is drawn', async () => { ok((await previewExport(dir, 'ms-a', 'pdf', { trimSize: '5x8', font: 'Literata' })).html.includes('Literata-VF.woff2'), 'the face'); ok((await previewExport(dir, 'ms-a', 'docx', { paperSize: 'a4' })).html.includes(`width: ${11906 / 1440}in`), 'the paper'); });
await check('a manuscript that is not there is an error, not an empty book', async () => { let e = null; try { await previewExport(dir, 'ms-none', 'pdf'); } catch (x) { e = x; } equal(e?.statusCode, 404, 'not found'); });
await check('XML is read as a tree, with its signs', () => { const t = readXml('<?xml version="1.0"?><a x="1 &amp; 2"><b/>one<c>&lt;two&#62;</c></a>').kids[0]; equal([t.at.x, t.kids.map((k) => k.name || k)], ['1 & 2', ['b', 'one', 'c']], 'shape'); equal(t.kids[2].kids, ['<two>'], 'signs'); });
await check('a frame is let in by one ticket, once, and only from the app itself', async () => {
  const server = await startRealServer({ archiveDir: dir, keepArchive: true }), at = server.baseUrl + '/api/export/preview/ms-a?format=markdown', own = { 'sec-fetch-site': 'same-origin' };
  const ticket = async (target) => (await (await fetch(server.baseUrl + '/api/session/ticket?target=' + target, { method: 'POST', headers: server.headers })).json()).ticket, status = async (t, headers = own) => (await fetch(at + '&ticket=' + t, { headers })).status;
  try {
    equal(await status(''), 403, 'none'); equal(await status(await ticket('events')), 403, 'a ticket for something else'); equal(await status(await ticket('preview'), {}), 403, 'from nowhere'); equal(await status(await ticket('preview'), { 'sec-fetch-site': 'cross-site' }), 403, 'from another site');
    const t = await ticket('preview'), r = await fetch(at + '&ticket=' + t, { headers: own }); equal([r.status, r.headers.get('x-frame-options')], [200, 'SAMEORIGIN'], 'let in'); ok(/frame-ancestors 'self'/.test(r.headers.get('content-security-policy')), 'its own frame only'); equal(await status(t), 403, 'not twice');
    const other = await ticket('preview'); equal((await fetch(server.baseUrl + '/api/state?ticket=' + other, { headers: own })).status, 403, 'and nowhere else');
  } finally { await server.stop(false); }
});
await check('a numbered list in Word begins where it was begun', async () => { fs.writeFileSync(path.join(at, '02.md'), '5. five\n6. six\n'); const { html } = await previewExport(dir, 'ms-a', 'docx', {}); equal([...html.matchAll(/class="mark">(\d+\.)/g)].map((m) => m[1]), ['5.', '6.'], 'numbers'); });
await check('preview gives the same warnings as the export, without breaking script safety', async () => {
  fs.writeFileSync(path.join(at, '01.md'), 'Body with ![A sketch](sketch.png) and note.[^1]\n\n[^1]: Kept.\n\n[^orphan]: Never referenced.');
  const server = await startRealServer({ archiveDir: dir, keepArchive: true }), own = { 'sec-fetch-site': 'same-origin' };
  const ticket = async () => (await (await fetch(server.baseUrl + '/api/session/ticket?target=preview', { method: 'POST', headers: server.headers })).json()).ticket;
  try {
    for (const format of ['pdf', 'epub', 'docx', 'markdown']) {
      const pre = await fetch(`${server.baseUrl}/api/export/preview/ms-a?format=${format}&ticket=${await ticket()}`, { headers: own });
      const html = await pre.text();
      equal(pre.status, 200, `${format} preview status`);
      equal((html.match(/<script/gi) || []).length, 1, `${format} still one script despite </script> in warning`);
      const exp = await fetch(`${server.baseUrl}/api/export/manuscript/ms-a`, {
        method: 'POST',
        headers: { ...server.headers, 'content-type': 'application/json' },
        body: JSON.stringify({ format }),
      });
      equal(exp.status, 200, `${format} export status`);
      equal(pre.headers.get('x-export-warnings'), exp.headers.get('x-export-warnings'), `${format} preview warnings match export`);
      if (format !== 'markdown') {
        const parsed = JSON.parse(pre.headers.get('x-export-warnings') || '[]');
        ok(parsed.some((w) => w.includes('orphan')), `${format} warns on unreferenced footnote`);
        ok(parsed.some((w) => w.includes('image')), `${format} warns on unembedded image`);
      }
    }
  } finally { await server.stop(false); }
});
await check('a book in Arabic opens from the right, and each paragraph stands on the side its script begins', async () => {
  const AR = 'المترجم رجل يقف بين بيتين.', EN = 'The translator stands between two houses and hears a voice in each.', to = path.join(dir, 'manuscripts', 'ms-ar'); fs.mkdirSync(to);
  fs.writeFileSync(path.join(to, '01.md'), [`${AR} قال *الجاحظ* ذلك.[^1]`, EN, `> ${AR}`, `- ${AR}`, `[^1]: ${AR}`].join('\n\n')); fs.writeFileSync(path.join(to, 'manuscript.json'), JSON.stringify({ id: 'ms-ar', title: 'كتاب الترجمة', byline: 'أحمد', kind: 'novel', chapters: [{ n: 1, title: 'المترجم', file: '01.md' }] }));
  const browser = await launchBrowser(); try {
    const page = await browser.newPage({ viewport: { width: 1280, height: 860 } }); let html = ''; await page.route('**/preview', (r) => r.fulfill({ contentType: 'text/html; charset=utf-8', body: html }));
    const see = async (format, options, what) => {
      html = (await previewExport(dir, 'ms-ar', format, options)).html; await page.goto('http://preview.test/preview'); const info = await page.evaluate(() => stage.ready); await page.evaluate((n) => stage.show(n), info.starts[0].page); await page.waitForTimeout(400);
      const got = await page.evaluate(([ar, en]) => {
        const lines = (el) => { const r = document.createRange(); r.selectNodeContents(el); return [...r.getClientRects()].filter((x) => x.width > 1); }, shown = [...document.querySelectorAll('#open p, #open blockquote, #open li')].filter((e) => e.getBoundingClientRect().width), own = (w) => shown.filter((e) => e.textContent.replace(/\u00AD/g, '').includes(w));
        const text = own(ar).find((e) => e.tagName === 'P' && !e.closest('blockquote, li')), left = own(en)[0], em = [...text.querySelectorAll('em, span')].find((e) => e.textContent === 'الجاحظ'), box = text.getBoundingClientRect(), side = text.closest('.side')?.getBoundingClientRect(), all = lines(text), low = all.filter((x) => x.bottom > Math.max(...all.map((y) => y.bottom)) - 12), last = { left: Math.min(...low.map((x) => x.left)), right: Math.max(...low.map((x) => x.right)) }, first = lines(left)[0];
        return { ar: Math.abs(last.right - box.right) < 2 && last.left > box.left + 20, en: Math.abs(first.left - left.getBoundingClientRect().left) < 40, dir: [getComputedStyle(text).direction, getComputedStyle(left).direction].join(' '), style: em && getComputedStyle(em).fontStyle + ' ' + getComputedStyle(em).fontWeight, half: side && side.left < innerWidth / 2 - 10 ? 'left' : 'right', gutter: side && side.right - box.right > box.left - side.left };
      }, [AR.slice(0, 20), EN.slice(0, 20)]);
      equal([got.ar, got.en, got.dir, got.style], [true, true, 'rtl ltr', 'normal 700'], format + ': ' + JSON.stringify(got)); if (what) equal([got.half, got.gutter], what, format + ': its place in the open book');
    };
    await see('pdf', {}, ['left', true]); await see('epub', {}); await see('docx', { preset: 'essay' });
  } finally { await browser.close(); }
});
await check('a web address and a word longer than the line go on in the next one in the e-book too', async () => {
  const to = path.join(dir, 'manuscripts', 'ms-long'), long = 'https://example.org/catalog/index.php?section=manuscripts&sort=chronological&order=descending&page=12&limit=50#top', word = '1234567890'.repeat(12); fs.mkdirSync(to); fs.writeFileSync(path.join(to, '01.md'), `It stands at ${long} there.[^1]\n\n${word}\n\n- ${long}\n\n> ${long}\n\n[^1]: At ${long}.`);
  fs.writeFileSync(path.join(to, 'manuscript.json'), JSON.stringify({ id: 'ms-long', title: 'Addresses', byline: 'Ada', kind: 'novel', chapters: [{ n: 1, title: 'One', file: '01.md' }] }));
  const browser = await launchBrowser(); try {
    const page = await browser.newPage(), html = (await previewExport(dir, 'ms-long', 'epub', {})).html; await page.route('**/preview', (r) => r.fulfill({ contentType: 'text/html; charset=utf-8', body: html })); await page.goto('http://preview.test/preview'); const info = await page.evaluate(() => stage.ready); await page.evaluate((n) => stage.show(n), info.starts[0].page);
    const seen = await page.evaluate(() => [...document.querySelectorAll('#open .doc p, #open .doc li')].map((p) => [p.scrollWidth - p.clientWidth, p.textContent.slice(0, 20)])); ok(seen.length >= 4 && !seen.some(([over]) => over > 1), JSON.stringify(seen));
  } finally { await browser.close(); }
});
await check('an English book is set in its own face alone, its quotation marks and apostrophes too', async () => {
  const to = path.join(dir, 'manuscripts', 'ms-en'); fs.mkdirSync(to); fs.writeFileSync(path.join(to, '01.md'), '“Don’t,” she said — “it’s the translator’s house…” and he didn’t.');
  fs.writeFileSync(path.join(to, 'manuscript.json'), JSON.stringify({ id: 'ms-en', title: 'Between', byline: 'Ada', kind: 'novel', chapters: [{ n: 1, title: 'One', file: '01.md' }] }));
  const browser = await launchBrowser(); try {
    const page = await browser.newPage(), html = (await previewExport(dir, 'ms-en', 'epub', {})).html; await page.route('**/preview', (r) => r.fulfill({ contentType: 'text/html; charset=utf-8', body: html })); await page.goto('http://preview.test/preview'); const info = await page.evaluate(() => stage.ready); await page.evaluate((n) => stage.show(n), info.starts[0].page);
    const face = await page.evaluate(() => getComputedStyle([...document.querySelectorAll('#open p')].find((p) => p.textContent.includes('translator'))).fontFamily); ok(/Literata/.test(face) && !/marks/.test(face), 'in the preview: ' + face);
  } finally { await browser.close(); }
  const { buffer } = await exportManuscriptPdf(dir, 'ms-en', {}), faces = [...new Set([...buffer.toString('latin1').matchAll(/\/FontName\s*\/([\w+-]+)/g)].map((m) => m[1]))]; ok(faces.length && !faces.some((f) => /SimSun|Song|CJK|YaHei|MingLiU/i.test(f)), 'in the PDF: ' + faces.join(', '));
});
fs.rmSync(dir, { recursive: true, force: true }); process.exit(finish() ? 1 : 0);
