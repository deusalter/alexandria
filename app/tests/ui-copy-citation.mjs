// Copying a passage with its citation from the Reader and from Sources: chosen style, rich HTML + Markdown on one clipboard.
import fs from 'node:fs';
import path from 'node:path';
import { openReader, equal, ok, select } from './helpers/reader.mjs';

// Captures both text/plain (Markdown) and text/html written via navigator.clipboard.write([new ClipboardItem(...)]).
async function installClipboardCapture(page) {
  await page.evaluate(() => {
    window.__CLIP = [];
    const clip = {
      async write(items) {
        const rec = { kind: 'write', types: {} };
        for (const item of items) {
          for (const type of item.types) {
            const blob = await item.getType(type);
            rec.types[type] = await blob.text();
          }
        }
        window.__CLIP.push(rec);
      },
      async writeText(text) {
        window.__CLIP.push({ kind: 'writeText', types: { 'text/plain': String(text) } });
      },
    };
    Object.defineProperty(navigator, 'clipboard', { configurable: true, value: clip });
  });
}

const lastClip = (page) => page.evaluate(() => window.__CLIP?.at(-1) || null);

const readerEnv = await openReader();
const { check } = readerEnv.runner;

try {
  await check('Reader selection Copy cited puts both rich HTML and Markdown in the chosen style on the clipboard', async () => {
    const p = await readerEnv.page('#reader/t-moby-dick-1');
    await installClipboardCapture(p);
    const blockId = 't-moby-dick-1:2';
    const snippet = await p.evaluate((id) => document.querySelector(`[data-block="${id}"]`)._text.slice(0, 28).trim(), blockId);
    await select(p, blockId, snippet);
    await p.waitForSelector('.selbar:not([hidden])');
    const buttons = await p.locator('.selbar button').allTextContents();
    ok(buttons.includes('Copy cited'), 'Copy cited button in selection bar: ' + buttons.join(', '));

    await p.click('.selbar button:has-text("Copy cited")');
    await p.waitForFunction(() => window.__CLIP.length === 1);
    await p.waitForSelector('.saying .read-status >> text=Copied with citation.');

    const clip = await lastClip(p);
    equal(clip.kind, 'write', 'uses ClipboardItem write');
    const md = clip.types['text/plain'] || '';
    const html = clip.types['text/html'] || '';
    ok(md.startsWith('> ') && md.includes(snippet), 'Markdown blockquote contains passage: ' + md);
    ok(md.includes('*Moby-Dick') && md.includes('Melville'), 'Markdown includes Chicago citation: ' + md);
    ok(html.includes('<blockquote') && html.includes('<em>Moby-Dick') && html.includes('<figcaption>'), 'Rich HTML includes blockquote and formatted citation: ' + html);

    // Also works from a marked passage's toolbar.
    await select(p, blockId, snippet);
    await p.waitForSelector('.selbar:not([hidden])');
    await p.keyboard.press('m');
    await p.waitForSelector(`[data-block="${blockId}"] mark`);
    await p.click(`[data-block="${blockId}"] mark`);
    await p.waitForSelector('.selbar:not([hidden])');
    await p.click('.selbar button:has-text("Copy cited")');
    await p.waitForFunction(() => window.__CLIP.length === 2);
    const fromMark = await lastClip(p);
    equal(fromMark.kind, 'write', 'mark Copy cited writes rich + Markdown');
    ok((fromMark.types['text/plain'] || '').includes(snippet), 'mark Markdown contains passage');
    ok((fromMark.types['text/html'] || '').includes('<em>Moby-Dick'), 'mark HTML contains citation');
  });

  await check('Choosing a style in Sources updates Copy cited in both Sources quotations and Reader, including custom CSL', async () => {
    const dir = readerEnv.dir;
    const srcDir = path.join(dir, 'scholar', 'sources');
    const qDir = path.join(dir, 'scholar', 'quotations');
    const stylesDir = path.join(dir, 'scholar', 'styles');
    fs.mkdirSync(srcDir, { recursive: true });
    fs.mkdirSync(qDir, { recursive: true });
    fs.mkdirSync(stylesDir, { recursive: true });

    fs.writeFileSync(path.join(srcDir, 'melville-1851.json'), JSON.stringify({
      id: 'melville-1851',
      type: 'book',
      title: 'Moby-Dick',
      author: [{ family: 'Melville', given: 'Herman' }],
      publisher: 'Harper & Brothers',
      'publisher-place': 'New York',
      issued: { 'date-parts': [[1851]] },
      'x-alexandria': { workId: 'w-moby-dick' },
    }));
    fs.writeFileSync(path.join(qDir, 'q-0001.json'), JSON.stringify({
      id: 'q-0001',
      workId: 'w-moby-dick',
      workTitle: 'Moby-Dick',
      textId: 't-moby-dick-1',
      chapterTitle: 'Loomings',
      blockId: 't-moby-dick-1:2',
      start: 0,
      end: 16,
      page: '14',
      sourceId: 'melville-1851',
      quote: 'Call me Ishmael.',
      created: '2026-01-01T00:00:00Z',
    }));
    fs.writeFileSync(path.join(stylesDir, 'custom-short.csl'), [
      '<?xml version="1.0" encoding="utf-8"?>',
      '<style xmlns="http://purl.org/net/xbiblio/csl" class="in-text" version="1.0">',
      '  <info><title>Short Brackets</title><id>custom-short</id><updated>2024-01-01T00:00:00Z</updated></info>',
      '  <citation><layout prefix="[" suffix="]">',
      '    <text variable="title" font-style="italic"/>',
      '    <text variable="locator" prefix=", p. "/>',
      '  </layout></citation>',
      '  <bibliography><layout><text variable="title"/></layout></bibliography>',
      '</style>',
    ].join('\n'));

    const p = await readerEnv.page('#reader/t-moby-dick-1');
    await installClipboardCapture(p);
    await p.evaluate(() => AX.go('#sources'));
    await p.waitForSelector('.page.sources .src.one');

    // Switch style to MLA in Sources.
    await p.waitForSelector('.src-style button');
    await p.click('.src-style button');
    await p.click('[role=menuitemradio]:has-text("MLA")');

    // Open source and copy its saved quotation with citation.
    await p.click('.src.one:has-text("Moby-Dick")');
    await p.waitForSelector('.src-quotes .src-q-copy');
    await p.click('.src-quotes .src-q-copy');
    await p.waitForFunction(() => window.__CLIP.length === 1);
    await p.waitForFunction(() => /Copied with citation/.test(document.querySelector('.src-said')?.textContent || ''));

    const mlaClip = await lastClip(p);
    equal(mlaClip.kind, 'write', 'Sources Copy cited writes ClipboardItem');
    ok((mlaClip.types['text/plain'] || '').includes('(Melville 14)'), 'MLA markdown citation: ' + mlaClip.types['text/plain']);
    ok((mlaClip.types['text/html'] || '').includes('(Melville 14)') && (mlaClip.types['text/html'] || '').includes('<blockquote'), 'MLA rich HTML: ' + mlaClip.types['text/html']);

    // Switch to custom user-added CSL style and copy again.
    await p.click('.src-style button');
    await p.click('[role=menuitemradio]:has-text("Short Brackets")');
    await p.waitForSelector('.src-quotes .src-q-copy');
    await p.click('.src-quotes .src-q-copy');
    await p.waitForFunction(() => window.__CLIP.length === 2);

    const customClip = await lastClip(p);
    ok((customClip.types['text/plain'] || '').includes('[*Moby-Dick*, p. 14]'), 'Custom CSL markdown: ' + customClip.types['text/plain']);
    ok((customClip.types['text/html'] || '').includes('[<em>Moby-Dick</em>, p. 14]'), 'Custom CSL HTML: ' + customClip.types['text/html']);

    // Navigate to Reader in the same session: Reader Copy cited uses the style chosen in Sources!
    await p.evaluate(() => AX.go('#reader/t-moby-dick-1'));
    await p.waitForSelector('.book[data-text="t-moby-dick-1"] .blk');
    const snippet = await p.evaluate(() => document.querySelector('[data-block="t-moby-dick-1:2"]')._text.slice(0, 24).trim());
    await select(p, 't-moby-dick-1:2', snippet);
    await p.waitForSelector('.selbar:not([hidden])');
    await p.click('.selbar button:has-text("Copy cited")');
    await p.waitForFunction(() => window.__CLIP.length === 3);

    const readerCustom = await lastClip(p);
    ok((readerCustom.types['text/plain'] || '').includes('[*Moby-Dick*'), 'Reader uses custom CSL chosen in Sources: ' + readerCustom.types['text/plain']);
    ok((readerCustom.types['text/html'] || '').includes('[<em>Moby-Dick</em>'), 'Reader HTML uses custom CSL: ' + readerCustom.types['text/html']);
  });
} finally {
  await readerEnv.finish();
}
