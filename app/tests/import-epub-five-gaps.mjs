#!/usr/bin/env node
/**
 * Tests for the five small EPUB items from #40:
 *  1. Heading-only dedication (e.g. Middlemarch) kept instead of dropped with title pages.
 *  2. Short dedication (<20 words) sharing a file with the contents kept.
 *  3. CJK line breaks beside inline tags (<ruby>, <em>, <span>, <a>) add no spurious space.
 *  4. English book with ISO 639-2 `eng` language code and drawn dropcap with line break in bare <div> splits "A LARGE".
 *  5. Loose-text `<div class="initial">O</div>`, nested `<div class="initial"><span><img alt="O"/></span></div>`,
 *     and empty anchor / page number between dropcap and paragraph all join cleanly.
 */

import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import AdmZip from 'adm-zip';
import { importEpubBuffer } from '../server/import/epub.mjs';

const TINY_PNG = Buffer.from(
  '89504e470d0a1a0a0000000d4948445200000004000000040802000000269309290000001249444154789c63604002606060f80f000104010018dd8d000000000049454e44ae426082',
  'hex'
);

let passed = 0;
let failed = 0;

async function check(name, fn) {
  try {
    await fn();
    passed++;
    console.log(`PASS: ${name}`);
  } catch (err) {
    failed++;
    console.log(`FAIL: ${name} — ${String(err?.message || err).replace(/\s+/g, ' ').trim()}`);
  }
}

function buildEpub({ title = 'Book', author = 'A. Writer', lang = 'en', files = [], images = [] }) {
  const zip = new AdmZip();
  zip.addFile('mimetype', Buffer.from('application/epub+zip', 'utf8'));
  zip.addFile(
    'META-INF/container.xml',
    Buffer.from(
      `<?xml version="1.0" encoding="UTF-8"?>
<container version="1.0" xmlns="urn:oasis:names:tc:opendocument:xmlns:container">
  <rootfiles><rootfile full-path="OEBPS/content.opf" media-type="application/oebps-package+xml"/></rootfiles>
</container>`,
      'utf8'
    )
  );
  const manifest = [
    ...files.map((f, i) => `<item id="f${i}" href="${f.href}" media-type="application/xhtml+xml"/>`),
    ...images.map((im, i) => `<item id="im${i}" href="${im.href}" media-type="image/png"/>`),
  ].join('\n    ');
  const spine = files.map((f, i) => `<itemref idref="f${i}"/>`).join('\n    ');
  zip.addFile(
    'OEBPS/content.opf',
    Buffer.from(
      `<?xml version="1.0" encoding="UTF-8"?>
<package xmlns="http://www.idpf.org/2007/opf" version="3.0" unique-identifier="uid">
  <metadata xmlns:dc="http://purl.org/dc/elements/1.1/">
    <dc:identifier id="uid">urn:uuid:epub-five-gaps-${title.replace(/\W+/g, '')}</dc:identifier>
    <dc:title>${title}</dc:title>
    <dc:creator>${author}</dc:creator>
    <dc:language>${lang}</dc:language>
  </metadata>
  <manifest>${manifest}</manifest>
  <spine>${spine}</spine>
</package>`,
      'utf8'
    )
  );
  for (const f of files) {
    zip.addFile(
      `OEBPS/${f.href}`,
      Buffer.from(
        `<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE html><html xmlns="http://www.w3.org/1999/xhtml" xmlns:epub="http://www.idpf.org/2007/ops"><body${f.bodyAttrs ? ' ' + f.bodyAttrs : ''}>${f.body}</body></html>`,
        'utf8'
      )
    );
  }
  for (const im of images) {
    zip.addFile(`OEBPS/${im.href}`, im.buffer);
  }
  return zip.toBuffer();
}

async function readChapters(archiveDir, workId) {
  const dir = path.join(archiveDir, 'books', workId, 'text');
  const names = (await fs.readdir(dir)).filter((n) => n.endsWith('.json')).sort();
  return Promise.all(names.map(async (n) => JSON.parse(await fs.readFile(path.join(dir, n), 'utf8'))));
}

const tmpRoot = await fs.mkdtemp(path.join(os.tmpdir(), 'alx-epub-five-'));

try {
  // 1. Heading-only dedication (Middlemarch shape) kept; title pages like "To the Ends of the Earth" still skipped
  await check('Heading-only dedication is kept while title pages stay skipped', async () => {
    const dir = path.join(tmpRoot, 't1');
    const epub = buildEpub({
      title: 'To the Ends of the Earth',
      author: 'G. Author',
      files: [
        { href: 'title.xhtml', body: '<h1>To the Ends of the Earth</h1><h2>By G. Author</h2>' },
        { href: 't.xhtml', body: '<h1>To My Children at Home</h1><h2>A Novel</h2>' },
        { href: 'part1.xhtml', body: '<h1>To the People of New York</h1>' },
        {
          href: 'ded.xhtml',
          body: '<h3>To my dear Husband, George Henry Lewes, in this nineteenth year of our blessed union.</h3>',
        },
        {
          href: 'dedication.xhtml',
          body: '<h2>For Anne</h2><nav epub:type="toc"><ol><li><a href="ch1.xhtml">Chapter 1</a></li></ol></nav>',
        },
        {
          href: 'ch1.xhtml',
          body: '<h1>Chapter 1</h1><p>Miss Brooke had that kind of beauty which seems to be thrown into relief by poor dress.</p>',
        },
      ],
    });
    const res = await importEpubBuffer(dir, epub, 'middlemarch-like.epub');
    const chs = await readChapters(dir, res.work.id);
    assert.equal(chs.length, 3, `Expected 2 Dedications + Chapter 1, got ${chs.map((c) => c.title)}`);
    assert.equal(chs[0].title, 'Dedication');
    assert.equal(chs[0].blocks[0].kind, 'p');
    assert.equal(
      chs[0].blocks[0].text,
      'To my dear Husband, George Henry Lewes, in this nineteenth year of our blessed union.'
    );
    assert.equal(chs[1].title, 'Dedication');
    assert.deepEqual(
      chs[1].blocks.map((b) => [b.kind, b.text]),
      [['p', 'For Anne']],
      'Heading-only dedication with contents nav must not leave an empty list block'
    );
    assert.ok(!chs.some((c) => /Ends of the Earth|Children at Home|People of New York/.test(c.title)), 'Title pages and part dividers must remain skipped');
  });

  // 2. Short dedication (<20 words) sharing its file with the contents is kept
  await check('Short dedication (<20 words) beside Contents is kept', async () => {
    const dir = path.join(tmpRoot, 't2');
    const epub = buildEpub({
      title: 'Harbour Notes',
      files: [
        {
          href: 'front.xhtml',
          body: `
            <h2>Dedication</h2>
            <p>To my dear sister, with gratitude.</p>
            <h2>Contents</h2>
            <ul>
              <li><a href="ch1.xhtml">Chapter 1</a></li>
              <li><a href="ch2.xhtml">Chapter 2</a></li>
            </ul>
          `,
        },
        { href: 'ch1.xhtml', body: '<h1>Chapter 1</h1><p>The tide came in before dawn along the stone quay.</p>' },
        { href: 'ch2.xhtml', body: '<h1>Chapter 2</h1><p>By noon the fishing boats had all returned safely.</p>' },
      ],
    });
    const res = await importEpubBuffer(dir, epub, 'short-ded.epub');
    const chs = await readChapters(dir, res.work.id);
    assert.equal(chs.length, 3, `Expected Dedication + 2 chapters, got ${chs.map((c) => c.title)}`);
    assert.equal(chs[0].title, 'Dedication');
    assert.equal(chs[0].blocks[0].text, 'To my dear sister, with gratitude.');
  });

  // 3. CJK line breaks beside inline tags (<ruby>, <em>, <span>, <a>) add no spurious space
  await check('CJK line breaks beside <ruby>, <em>, <span>, and <a> add no spurious space', async () => {
    const dir = path.join(tmpRoot, 't3');
    const epub = buildEpub({
      title: '日本語の本',
      lang: 'ja',
      files: [
        {
          href: 'ch1.xhtml',
          body: `
            <h1>第一章</h1>
            <p>日本の\n<ruby>漢字<rt>かんじ</rt></ruby>\nを読む。</p>
            <p>静かな\n<em>朝の</em>\n<span>海を</span>\n<a href="#x">見る</a>。</p>
            <p>English\n<em>word</em> stays spaced.</p>
            <p>漢字 <ruby>読<rt>よ</rt></ruby> intentional space stays.</p>
            <p>地址：北京市<br/>\n海淀区</p>
            <p>王小明<br/>\n二〇二四年</p>
            <p>春はあけぼの<br/>\n夏は夜</p>
            <p>第一<br />\n<em>第二</em></p>
          `,
        },
      ],
    });
    const res = await importEpubBuffer(dir, epub, 'ja-ruby.epub');
    const chs = await readChapters(dir, res.work.id);
    const texts = chs[0].blocks.map((b) => b.text);
    assert.equal(texts[0], '日本の漢字を読む。');
    assert.deepEqual(chs[0].blocks[0].ruby, [[3, 5, 'かんじ']]);
    assert.equal(texts[1], '静かな朝の海を見る。');
    assert.equal(texts[2], 'English word stays spaced.');
    assert.equal(texts[3], '漢字 読 intentional space stays.');
    assert.equal(texts[4], '地址：北京市 海淀区');
    assert.equal(texts[5], '王小明 二〇二四年');
    assert.equal(texts[6], '春はあけぼの 夏は夜');
    assert.equal(texts[7], '第一 第二');
  });

  // 4. ISO 639-2 `eng` language code & drawn dropcap with line break in bare <div> splits "A LARGE"
  await check('EPUB with language "eng" and drawn dropcap + line break in bare <div> splits "A LARGE" while keeping "ALICE"', async () => {
    const dir = path.join(tmpRoot, 't4');
    const epub = buildEpub({
      title: 'Wonderland',
      lang: 'eng',
      images: [{ href: 'a.png', buffer: TINY_PNG }],
      files: [
        {
          href: 'ch1.xhtml',
          body: `
            <h1>Chapter 1</h1>
            <div><img class="dropcap" src="a.png" alt="A"/>\nLARGE cat sat grinning on the bough of a large tree beside another large hedge.</div>
            <div><img class="dropcap" src="a.png" alt="A"/>\nLICE walked down the lane; Alice wondered what the large cat meant.</div>
          `,
        },
      ],
    });
    const res = await importEpubBuffer(dir, epub, 'eng-dropcap.epub');
    const chs = await readChapters(dir, res.work.id);
    const texts = chs[0].blocks.map((b) => b.text);
    assert.ok(texts[0].startsWith('A LARGE cat'), `Expected "A LARGE cat", got: ${texts[0]}`);
    assert.ok(texts[1].startsWith('ALICE walked'), `Expected "ALICE walked", got: ${texts[1]}`);
  });

  // 5. Loose-text `<div class="initial">O</div>`, nested wrapper `<span><img alt="O"/></span>`, and anchor/pagenum between dropcap and paragraph
  await check('Loose-text initial, nested wrapper initial, and anchor/page-number between initial and paragraph all join cleanly', async () => {
    const dir = path.join(tmpRoot, 't5');
    const epub = buildEpub({
      title: 'Initials',
      lang: 'en',
      images: [{ href: 'o.png', buffer: TINY_PNG }],
      files: [
        {
          href: 'ch1.xhtml',
          body: `
            <h1>Chapter 1</h1>
            <div class="initial">O</div>
            <p>ld Roger walked slowly down the lane.</p>
            <div class="initial"><span><img src="o.png" alt="O"/></span></div>
            <p>nce upon a winter evening the bells rang.</p>
            <div class="initial">O</div>
            <span class="pagenum"><a id="Page_12">[12]</a></span>
            <p>ver the hills the mist lay thick.</p>
            <div class="initial">O</div>
            <a id="anchor_1"></a>
            <p>ut in the harbour a bell sounded.</p>
            <div class="initial">B</div>
            <p>The first morning was cold.</p>
            <p class="cap">Q</p>
            <p>Where were you that night?</p>
            <div class="initial">O</div>
            <div class="pagebreak"><p>nce upon a time.</p></div>
            <p>Then came the night.</p>
          `,
        },
      ],
    });
    const res = await importEpubBuffer(dir, epub, 'initials.epub');
    const chs = await readChapters(dir, res.work.id);
    const texts = chs[0].blocks.map((b) => b.text);
    assert.deepEqual(texts, [
      'Old Roger walked slowly down the lane.',
      'Once upon a winter evening the bells rang.',
      'Over the hills the mist lay thick.',
      'Out in the harbour a bell sounded.',
      'B',
      'The first morning was cold.',
      'Q',
      'Where were you that night?',
      'O',
      'nce upon a time.',
      'Then came the night.',
    ]);
  });
} finally {
  await fs.rm(tmpRoot, { recursive: true, force: true }).catch(() => {});
}

console.log(`passed: ${passed}, failed: ${failed}`);
if (failed > 0) process.exit(1);
