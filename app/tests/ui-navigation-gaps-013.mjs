// Regression checks for 0.2.13 navigation/reader gaps (lines 33, 39, 46, 65):
// - Line 33: mouse wheel over widened .turner margins turns pages in full-book Pages mode.
// - Line 39: Alt+C closes Type and opens/focuses Contents even after clicking a .face-option button.
// - Line 46: outer-margin pointer drag crosses chapter boundaries forward and back in Pages mode.
// - Line 65: Reader Contents distinguishes "Part One" (and two-line part leaves) without misclassifying "Part Civil"/"Part Mix" or dropping Chapter 1's number.
import fs from 'node:fs/promises';
import path from 'node:path';
import AdmZip from 'adm-zip';
import { openReader, at, equal, ok, keepsNothing } from './helpers/reader.mjs';
import { importEpubBuffer } from '../server/import/epub.mjs';

const t = await openReader(['w-moby-dick']);
const { check } = t.runner;

function buildPartsEpub() {
  const zip = new AdmZip();
  zip.addFile('mimetype', Buffer.from('application/epub+zip', 'utf8'));
  zip.addFile('META-INF/container.xml', Buffer.from(
    `<?xml version="1.0" encoding="UTF-8"?>
<container version="1.0" xmlns="urn:oasis:names:tc:opendocument:xmlns:container">
  <rootfiles><rootfile full-path="OEBPS/content.opf" media-type="application/oebps-package+xml"/></rootfiles>
</container>`, 'utf8'));
  const files = [
    { href: 'p1.xhtml', body: '<section epub:type="part"><h1>Part One</h1><h2>The Open Sea</h2></section>' },
    { href: 'c1.xhtml', body: '<section epub:type="part"><h1>Part II</h1><section epub:type="chapter"><h2>Chapter 1</h2><h3>Loomings</h3><p>Call me Ishmael. The sea stood calm beyond the breakwater.</p></section></section>' },
    { href: 'c2.xhtml', body: '<section epub:type="chapter"><h1>Part Civil</h1><p>An ordinary chapter whose title starts with Part Civil.</p></section>' },
    { href: 'c3.xhtml', body: '<section epub:type="chapter"><h1>Part Mix</h1><p>An ordinary chapter whose title starts with Part Mix.</p></section>' },
    { href: 'c4.xhtml', body: '<section epub:type="chapter"><h1>Part Three</h1><p>A chapter titled Part Three without epub:type part.</p></section>' },
  ];
  const manifest = files.map((f, i) => `<item id="f${i}" href="${f.href}" media-type="application/xhtml+xml"/>`).join('\n    ');
  const spine = files.map((_f, i) => `<itemref idref="f${i}"/>`).join('\n    ');
  zip.addFile('OEBPS/content.opf', Buffer.from(
    `<?xml version="1.0" encoding="UTF-8"?>
<package xmlns="http://www.idpf.org/2007/opf" version="3.0" unique-identifier="uid">
  <metadata xmlns:dc="http://purl.org/dc/elements/1.1/">
    <dc:identifier id="uid">urn:uuid:ui-parts-test</dc:identifier>
    <dc:title>Parts and Chapters</dc:title>
    <dc:creator>A. Writer</dc:creator>
    <dc:language>en</dc:language>
  </metadata>
  <manifest>${manifest}</manifest>
  <spine>${spine}</spine>
</package>`, 'utf8'));
  for (const f of files) {
    zip.addFile(`OEBPS/${f.href}`, Buffer.from(
      `<?xml version="1.0" encoding="UTF-8"?>
<html xmlns="http://www.w3.org/1999/xhtml" xmlns:epub="http://www.idpf.org/2007/ops">
<body>${f.body}</body>
</html>`, 'utf8'));
  }
  return zip.toBuffer();
}

await check('line 33: mouse wheel over widened .turner outer margins turns pages in full-book Pages mode', async () => {
  const p = await t.page('#reader/t-moby-dick-42', { w: 1920, h: 1080, query: '?theme=mordant&light=day', reduced: true, init: keepsNothing });
  await p.click('.read-foot button:text-is("Pages")');
  await p.waitForSelector('.book.turned.spread');
  await p.waitForFunction(() => (AX.state.page?.flow?.place?.()?.sheets || 0) >= 3);
  const nextBox = await p.locator('.turner.next').boundingBox();
  ok(nextBox && nextBox.width >= 40, `expected wide .turner.next button, got ${JSON.stringify(nextBox)}`);
  const startSheet = (await at(p)).sheet;
  await p.mouse.move(nextBox.x + nextBox.width / 2, nextBox.y + nextBox.height / 2);
  await p.mouse.wheel(0, 120);
  await p.waitForFunction((was) => AX.state.page?.flow?.place?.()?.sheet === was + 1, startSheet);
  // Wait out wheel cooldown, then wheel back over the left .turner.prev margin.
  await p.waitForTimeout(220);
  const prevBox = await p.locator('.turner.prev').boundingBox();
  ok(prevBox && prevBox.width >= 40, `expected wide .turner.prev button, got ${JSON.stringify(prevBox)}`);
  await p.mouse.move(prevBox.x + prevBox.width / 2, prevBox.y + prevBox.height / 2);
  await p.mouse.wheel(0, -120);
  await p.waitForFunction((was) => AX.state.page?.flow?.place?.()?.sheet === was, startSheet);
  await p.close();
});

await check('line 39: Alt+C closes Type and reaches Contents after clicking a .face-option (top bar and left bar)', async () => {
  const diag = (page, step) => async () => {
    const info = await page.evaluate(() => ({
      active: document.activeElement ? `${document.activeElement.tagName}.${document.activeElement.className}` : null,
      typeHidden: document.querySelector('.type-sheet')?.hidden,
      panelHidden: document.querySelector('.page-panel')?.hidden,
      railFolded: document.documentElement.classList.contains('rail-folded'),
      railPeeking: document.documentElement.classList.contains('rail-peeking'),
      railChs: document.querySelectorAll('#rail-here .rh-ch').length,
      nav: document.documentElement.dataset.nav,
    }));
    throw new Error(`${step}: ${JSON.stringify(info)}`);
  };

  // 1. Top bar mode: Alt+C closes Type and opens .page-panel Contents.
  const pTop = await t.page('#reader/t-moby-dick-1', { w: 1280, h: 800, query: '?nav=top&theme=mordant&light=day', reduced: true, init: keepsNothing });
  await pTop.keyboard.press('y');
  await pTop.waitForSelector('.type-sheet:not([hidden]) .face-option');
  await pTop.locator('.type-sheet .face-option').nth(1).click();
  await pTop.waitForFunction(() => document.activeElement?.classList.contains('face-option')).catch(diag(pTop, 'top-focus-face'));
  await pTop.keyboard.press('Alt+c');
  await pTop.waitForFunction(() => document.querySelector('.type-sheet')?.hidden === true && document.querySelector('.page-panel')?.hidden === false).catch(diag(pTop, 'top-alt-c'));
  ok(await pTop.evaluate(() => Boolean(document.activeElement?.closest('.page-panel'))), 'top bar: focus moves into Contents panel');
  await pTop.close();

  // 2. Left bar folded mode: Alt+C closes Type and opens .page-panel Contents.
  const pFolded = await t.page('#reader/t-moby-dick-1', { w: 1280, h: 800, query: '?nav=left&theme=mordant&light=day', reduced: true, init: keepsNothing });
  await pFolded.waitForSelector('#rail-fold');
  await pFolded.keyboard.press('y');
  await pFolded.waitForSelector('.type-sheet:not([hidden]) .face-option');
  await pFolded.locator('.type-sheet .face-option').nth(1).click();
  await pFolded.waitForFunction(() => document.activeElement?.classList.contains('face-option')).catch(diag(pFolded, 'folded-focus-face'));
  await pFolded.keyboard.press('Alt+c');
  await pFolded.waitForFunction(() => document.querySelector('.type-sheet')?.hidden === true && document.querySelector('.page-panel')?.hidden === false).catch(diag(pFolded, 'folded-alt-c'));
  ok(await pFolded.evaluate(() => Boolean(document.activeElement?.closest('.page-panel'))), 'folded left bar: focus moves into Contents panel');
  await pFolded.close();

  // 3. Left bar docked mode: Alt+C closes Type and moves focus into the rail Contents list.
  const pLeft = await t.page('#reader/t-moby-dick-1', { w: 1920, h: 1080, query: '?nav=left&theme=mordant&light=day', reduced: true, init: keepsNothing });
  await pLeft.waitForSelector('#rail-fold');
  // In Reader, first click floats the bar, second click keeps (docks) it open.
  for (let i = 0; i < 2; i++) {
    if (await pLeft.evaluate(() => document.documentElement.classList.contains('rail-folded'))) {
      await pLeft.click('#rail-fold');
      await pLeft.waitForTimeout(80);
    }
  }
  await pLeft.waitForFunction(() => !document.documentElement.classList.contains('rail-folded') && document.querySelectorAll('#rail-here .rh-ch').length > 0).catch(diag(pLeft, 'left-dock-rail'));
  await pLeft.keyboard.press('y');
  await pLeft.waitForSelector('.type-sheet:not([hidden]) .face-option');
  await pLeft.locator('.type-sheet .face-option').nth(1).click();
  await pLeft.waitForFunction(() => document.activeElement?.classList.contains('face-option')).catch(diag(pLeft, 'left-focus-face'));
  await pLeft.keyboard.press('Alt+c');
  await pLeft.waitForFunction(() => document.querySelector('.type-sheet')?.hidden === true && Boolean(document.activeElement?.closest('#rail-here'))).catch(diag(pLeft, 'left-alt-c'));
  await pLeft.close();
});

await check('line 46: outer-margin pointer drag crosses chapter boundaries forward and back in Pages mode', async () => {
  const p = await t.page('#reader/t-moby-dick-1', { w: 1920, h: 1080, query: '?theme=mordant&light=day', reduced: false, init: keepsNothing });
  await p.click('.read-foot button:text-is("Pages")');
  await p.waitForSelector('.book.turned.spread');
  await p.waitForFunction(() => (AX.state.page?.flow?.place?.()?.sheets || 0) >= 1);
  // Jump to the last spread of Chapter 1 (flow.place().sheet is 1-based).
  await p.keyboard.press('End');
  await p.waitForFunction(() => {
    const x = AX.state.page?.flow?.place?.();
    return x && x.sheets >= 1 && x.sheet === x.sheets;
  });
  const ch1 = await at(p);
  const bed = await p.locator('.leaf-bed').boundingBox();
  ok(bed && bed.width > 400, 'leaf bed measured');

  // Short drag from right outer margin released before center (zero release velocity) -> falls back and stays in Chapter 1.
  const rightStartX = bed.x + bed.width - 28;
  const startY = bed.y + bed.height * 0.85;
  await p.mouse.move(rightStartX, startY);
  await p.mouse.down();
  await p.mouse.move(bed.x + bed.width * 0.72, startY - 20, { steps: 10 });
  ok(await p.evaluate(() => document.querySelector('.leaf-stage.active') !== null), 'cross-chapter drag lifts the leaf from the last spread');
  await p.waitForTimeout(110);
  await p.mouse.up();
  await p.waitForFunction(() => !document.querySelector('.leaf-stage.active'));
  equal((await at(p)).textId, ch1.textId, 'short drag stays in chapter 1');

  // Full drag past center from right outer margin -> crosses into Chapter 2, sheet 1.
  await p.mouse.move(rightStartX, startY);
  await p.mouse.down();
  await p.mouse.move(bed.x + bed.width * 0.30, startY - 20, { steps: 14 });
  await p.waitForTimeout(110);
  await p.mouse.up();
  await p.waitForFunction((was) => {
    const id = AX.state.page?.flow?.place?.()?.textId;
    return id && id !== was && !document.querySelector('.leaf-stage.active');
  }, ch1.textId);
  const ch2 = await at(p);
  equal(ch2.sheet, 1, 'landed on first spread of next chapter');

  // Full drag past center from left outer margin -> crosses back to Chapter 1's last spread.
  const leftStartX = bed.x + 28;
  await p.mouse.move(leftStartX, startY);
  await p.mouse.down();
  await p.mouse.move(bed.x + bed.width * 0.70, startY - 20, { steps: 14 });
  await p.waitForTimeout(110);
  await p.mouse.up();
  await p.waitForFunction((want) => {
    const id = AX.state.page?.flow?.place?.()?.textId;
    return id === want && !document.querySelector('.leaf-stage.active');
  }, ch1.textId);
  equal((await at(p)).sheet, ch1.sheet, 'returned to last spread of chapter 1');
  await p.close();
});

await check('line 65: Reader Contents marks Part One/Three as parts, leaves Part Civil/Mix as chapters, and keeps Chapter 1 number', async () => {
  const imported = await importEpubBuffer(t.dir, buildPartsEpub(), 'parts-and-chapters.epub');
  const textDir = path.join(t.dir, 'books', imported.work.id, 'text');
  const files = (await fs.readdir(textDir)).filter((f) => f.endsWith('.json')).sort();
  const chapters = await Promise.all(files.map(async (f) => JSON.parse(await fs.readFile(path.join(textDir, f), 'utf8'))));
  const ch1Id = chapters.find((c) => c.title === 'Loomings')?.id || chapters[0].id;
  await t.restart();
  const p = await t.page('#reader/' + ch1Id, { w: 1280, h: 800, query: '?nav=top&theme=mordant&light=day', reduced: true, init: keepsNothing, ready: '.page-run' });
  await p.keyboard.press('c');
  await p.waitForSelector('.page-panel:not([hidden]) .pp-row.chapter');
  const rows = await p.evaluate(() => [...document.querySelectorAll('.page-panel .pp-row.chapter')].map((r) => ({
    part: r.classList.contains('pp-part'),
    num: r.querySelector('.pp-n')?.textContent?.trim() || '',
    text: r.querySelector('.pp-t')?.textContent?.trim() || '',
  })));
  const byText = (needle) => rows.find((r) => r.text.includes(needle));
  ok(byText('The Open Sea')?.part === true && byText('The Open Sea')?.text.includes('Part One'), `two-line Part One leaf should be pp-part with name: ${JSON.stringify(rows)}`);
  ok((byText('Part 2') || byText('Part II'))?.part === true, `Part II should be pp-part: ${JSON.stringify(rows)}`);
  ok(byText('Loomings')?.part === false && byText('Loomings')?.num === '1', `Chapter 1 Loomings must keep number 1 and not be pp-part: ${JSON.stringify(rows)}`);
  ok(byText('Part Civil')?.part === false, `Part Civil must not be pp-part: ${JSON.stringify(rows)}`);
  ok(byText('Part Mix')?.part === false, `Part Mix must not be pp-part: ${JSON.stringify(rows)}`);
  ok(byText('Part Three')?.part === true, `Part Three must be pp-part: ${JSON.stringify(rows)}`);

  // Verify Find in Contents (chapterRow) agrees on every row too.
  await p.fill('.page-panel .pp-find', 'Part');
  await p.waitForFunction(() => document.querySelectorAll('.page-panel .pp-row.chapter').length >= 4);
  const found = await p.evaluate(() => [...document.querySelectorAll('.page-panel .pp-row.chapter')].map((r) => ({
    part: r.classList.contains('pp-part'),
    text: r.querySelector('.pp-t')?.textContent?.trim() || '',
  })));
  ok(found.find((r) => r.text.includes('Part Civil'))?.part === false, `Find: Part Civil must not be pp-part: ${JSON.stringify(found)}`);
  ok(found.find((r) => r.text.includes('Part Mix'))?.part === false, `Find: Part Mix must not be pp-part: ${JSON.stringify(found)}`);
  ok(found.find((r) => r.text.includes('Part Three'))?.part === true, `Find: Part Three must be pp-part: ${JSON.stringify(found)}`);
  await p.close();
});

await t.finish();
