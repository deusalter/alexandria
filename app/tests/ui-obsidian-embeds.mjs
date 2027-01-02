#!/usr/bin/env node
// UI test: Obsidian embeds — whole notes, headings, block IDs (paragraph, list item, standalone),
// circular embed guard, images (width and WxH), PDFs (full and #page=N), and missing targets.
import fs from 'node:fs';
import path from 'node:path';
import zlib from 'node:zlib';
import { authenticateContext, createRunner, launchBrowser, pressShortcut, startRealServer, waitForCondition } from './ui-harness.mjs';

const runner = createRunner();
const errors = [];
const must = (ok, what) => {
  if (!ok) throw new Error(what);
};
let srv = null,
  browser = null;

function makeTinyPng() {
  const sig = Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]);
  const crc32 = buf => {
    let c = 0xffffffff;
    for (let i = 0; i < buf.length; i++) {
      c ^= buf[i];
      for (let k = 0; k < 8; k++) c = (c >>> 1) ^ (0xedb88320 & -(c & 1));
    }
    return (c ^ 0xffffffff) >>> 0;
  };
  const chunk = (type, data) => {
    const t = Buffer.from(type, 'ascii');
    const len = Buffer.alloc(4);
    len.writeUInt32BE(data.length, 0);
    const crc = Buffer.alloc(4);
    crc.writeUInt32BE(crc32(Buffer.concat([t, data])), 0);
    return Buffer.concat([len, t, data, crc]);
  };
  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(2, 0);
  ihdr.writeUInt32BE(2, 4);
  ihdr[8] = 8;
  ihdr[9] = 2;
  const raw = Buffer.from([0, 200, 40, 40, 40, 200, 40, 0, 40, 40, 200, 200, 200, 40]);
  return Buffer.concat([sig, chunk('IHDR', ihdr), chunk('IDAT', zlib.deflateSync(raw)), chunk('IEND', Buffer.alloc(0))]);
}

function makeTwoPagePdf() {
  const objects = [
    '1 0 obj << /Type /Catalog /Pages 2 0 R >> endobj',
    '2 0 obj << /Type /Pages /Kids [3 0 R 5 0 R] /Count 2 >> endobj',
    '3 0 obj << /Type /Page /Parent 2 0 R /MediaBox [0 0 240 120] /Contents 4 0 R >> endobj',
    '4 0 obj << /Length 31 >> stream\nBT /F1 12 Tf 20 60 Td (Page One) Tj ET\nendstream endobj',
    '5 0 obj << /Type /Page /Parent 2 0 R /MediaBox [0 0 240 120] /Contents 6 0 R >> endobj',
    '6 0 obj << /Length 31 >> stream\nBT /F1 12 Tf 20 60 Td (Page Two) Tj ET\nendstream endobj',
  ];
  let out = '%PDF-1.4\n';
  const offsets = [0];
  for (const obj of objects) {
    offsets.push(Buffer.byteLength(out, 'ascii'));
    out += obj + '\n';
  }
  const xrefPos = Buffer.byteLength(out, 'ascii');
  out += `xref\n0 ${objects.length + 1}\n0000000000 65535 f \n`;
  for (let i = 1; i <= objects.length; i++) {
    out += String(offsets[i]).padStart(10, '0') + ' 00000 n \n';
  }
  out += `trailer << /Size ${objects.length + 1} /Root 1 0 R >>\nstartxref\n${xrefPos}\n%%EOF\n`;
  return Buffer.from(out, 'ascii');
}

const hostMd = [
  '# Embeds Showcase',
  '',
  '![[Source Note]]',
  '',
  '![[Source Note#Second Section]]',
  '',
  '![[Source Note#^key-para]]',
  '',
  '![[Source Note#^list-item]]',
  '',
  '![[Loop A]]',
  '',
  '![[diagram.png|120]]',
  '',
  '![[diagram.png|120x80]]',
  '',
  '![[paper.pdf#page=2]]',
  '',
  '![[Missing Note]]',
  '',
].join('\n');

const sourceMd = [
  '---',
  'author: Linnea',
  '---',
  '',
  '# Source Note',
  '',
  'Intro of source note with [[Leaf]].',
  '',
  '## Second Section',
  '',
  'Only inside Second Section.',
  '',
  'Anchored paragraph for block transclusion. ^key-para',
  '',
  '- First bullet',
  '- Targeted bullet ^list-item',
  '  - Nested child under target',
  '- Third bullet',
  '',
  '## Third Section',
  '',
  'Should stay out of Second Section embed.',
  '',
].join('\n');

const loopAMd = '# Loop A\n\nAlpha body.\n\n![[Loop B]]\n';
const loopBMd = '# Loop B\n\nBeta body.\n\n![[Loop A]]\n';

try {
  srv = await startRealServer();
  const root = path.join(srv.archiveDir, 'memory', 'notes');
  fs.mkdirSync(root, { recursive: true });
  fs.writeFileSync(path.join(root, 'Host.md'), hostMd, 'utf8');
  fs.writeFileSync(path.join(root, 'Source Note.md'), sourceMd, 'utf8');
  fs.writeFileSync(path.join(root, 'Leaf.md'), '# Leaf\n\nLeaf body.\n', 'utf8');
  fs.writeFileSync(path.join(root, 'Loop A.md'), loopAMd, 'utf8');
  fs.writeFileSync(path.join(root, 'Loop B.md'), loopBMd, 'utf8');
  fs.writeFileSync(path.join(root, 'diagram.png'), makeTinyPng());
  fs.writeFileSync(path.join(root, 'paper.pdf'), makeTwoPagePdf());

  browser = await launchBrowser();
  const ctx = await browser.newContext({ viewport: { width: 1280, height: 800 }, reducedMotion: 'reduce' });
  await authenticateContext(ctx, srv);
  const page = await ctx.newPage();
  page.setDefaultTimeout(process.env.CI ? 20000 : 12000);
  page.on('pageerror', e => errors.push(e.message));

  await page.goto(`${srv.baseUrl}/ui/index.html?fresh&nohint&theme=mordant#human-memory/n/Host.md`);
  await page.waitForSelector('.md-embed[data-kind="note"] .md-embed-body p');

  await runner.check('whole note embed transcludes body without front matter or duplicate H1 title', async () => {
    const noteEmbed = page.locator('.md-embed[data-kind="note"]').first();
    must((await noteEmbed.locator('.md-embed-from').textContent()) === 'Source Note', 'missing embed title link');
    const bodyText = await noteEmbed.locator('.md-embed-body').textContent();
    must(bodyText.includes('Intro of source note with Leaf.'), 'note embed body missing: ' + bodyText);
    must(!bodyText.includes('author'), 'front matter leaked into note embed');
    must((await noteEmbed.locator('.md-embed-body h2:has-text("Source Note")').count()) === 0, 'duplicate H1 title not stripped');
    must((await noteEmbed.locator('.md-embed-body a.wl:has-text("Leaf")').count()) === 1, 'inner link missing');
  });

  await runner.check('heading embed transcludes only the matched heading section', async () => {
    const headEmbed = page.locator('.md-embed[data-kind="heading"]');
    must((await headEmbed.count()) === 1, 'heading embed missing');
    must((await headEmbed.locator('.md-embed-from').textContent()).includes('Second Section'), 'heading embed label missing');
    await headEmbed.locator('.md-embed-body p').first().waitFor();
    const bodyText = await headEmbed.locator('.md-embed-body').textContent();
    must(bodyText.includes('Only inside Second Section.'), 'heading section text missing: ' + bodyText);
    must(!bodyText.includes('Intro of source note'), 'earlier section leaked into heading embed');
    must(!bodyText.includes('Should stay out of Second Section'), 'following section leaked into heading embed');
  });

  await runner.check('block embeds transclude exact paragraph and single list item without siblings', async () => {
    const blocks = page.locator('.md-embed[data-kind="block"]');
    must((await blocks.count()) === 2, 'expected 2 block embeds');
    const paraText = await blocks.nth(0).locator('.md-embed-body').textContent();
    must(paraText.includes('Anchored paragraph for block transclusion.'), 'paragraph block embed wrong: ' + paraText);
    must(!paraText.includes('Only inside Second Section'), 'other paragraphs leaked into block embed');

    const listText = await blocks.nth(1).locator('.md-embed-body').textContent();
    must(listText.includes('Targeted bullet') && listText.includes('Nested child under target'), 'list item block embed wrong: ' + listText);
    must(!listText.includes('First bullet') && !listText.includes('Third bullet'), 'sibling list items leaked into block embed');
  });

  await runner.check('circular note embeds terminate cleanly without infinite recursion', async () => {
    const loopEmbed = page.locator('.md-embed[data-kind="note"]', { hasText: 'Alpha body.' });
    await loopEmbed.waitFor();
    const text = await loopEmbed.textContent();
    must(text.includes('Beta body.'), 'nested Loop B should render inside Loop A');
    must((await loopEmbed.locator('.md-embed').count()) <= 3, 'circular embed did not terminate');
  });

  await runner.check('image embeds apply width and WxH sizing inside .md-embed[data-kind="image"]', async () => {
    const imgs = page.locator('.md-embed[data-kind="image"] img');
    must((await imgs.count()) === 2, 'expected 2 embedded images');
    must((await imgs.nth(0).getAttribute('width')) === '120' && (await imgs.nth(0).getAttribute('height')) === null, 'width-only image wrong');
    must((await imgs.nth(1).getAttribute('width')) === '120' && (await imgs.nth(1).getAttribute('height')) === '80', 'WxH image wrong');
    await page.waitForFunction(() => [...document.querySelectorAll('.md-embed[data-kind="image"] img')].every(i => i.complete && i.naturalWidth === 2));
  });

  await runner.check('PDF embed renders only the requested page lazily via pdf.js', async () => {
    const pdfEmbed = page.locator('.md-embed[data-kind="pdf"]');
    must((await pdfEmbed.count()) === 1, 'PDF embed missing');
    await pdfEmbed.scrollIntoViewIfNeeded();
    await pdfEmbed.locator('.ns-page[data-page="2"] canvas').waitFor({ timeout: 15000 });
    must((await pdfEmbed.locator('.ns-page').count()) === 1, '#page=2 should render only 1 page');
  });

  await runner.check('missing embed shows only its name and viewing embeds never rewrites source files', async () => {
    const miss = page.locator('.md-embed[data-kind="missing"]');
    must((await miss.count()) === 1, 'missing embed wrapper not found');
    must((await miss.textContent()) === 'Missing Note', 'missing embed should show only its name');
    must(fs.readFileSync(path.join(root, 'Host.md'), 'utf8') === hostMd, 'Host.md was modified');
    must(fs.readFileSync(path.join(root, 'Source Note.md'), 'utf8') === sourceMd, 'Source Note.md was modified');
  });

  await runner.check('the name of an embed leads to the very heading, block or item, and what is only shown says so', async () => {
    const long = Array.from({ length: 30 }, (_, i) => `The tide table of day ${i + 1} is kept here.`).join('\n\n');
    fs.mkdirSync(path.join(root, 'Sub'), { recursive: true });
    fs.writeFileSync(path.join(root, 'Tides.md'), `# Tides\n\n## Morning\n\n### Low\n\n${long}\n\n## Evening\n\n### **Low**\n\nThe slip is dry.\n\n${long}\n\n- Neaps\n  - Small ones\n- Springs ^big\n\n> [!note] Datum\n> The mark in the wall.\n\n^mark\n\n${long}\n`, 'utf8');
    fs.writeFileSync(path.join(root, 'Sub', 'Far.md'), 'See [[Not yet]].\n\n- [ ] Buy rope\n', 'utf8');
    const at = '#human-memory/n/Around.md';
    fs.writeFileSync(path.join(root, 'Around.md'), '![[Tides#Evening#Low]]\n\n![[Tides#^big]]\n\n![[Tides#^mark]]\n\n[[Tides#Evening#Low|the evening]]\n\n![[Sub/Far]]\n', 'utf8');
    await waitForCondition(async () => {
      const { note } = await (await fetch(srv.baseUrl + '/api/notes/file?path=Around.md', { headers: srv.headers })).json();
      return note?.embeds?.length === 4 && note.embeds.every(x => x.resolvedPath);
    }, 'the new files are not known yet');
    await page.goto(`${srv.baseUrl}/ui/index.html?fresh&nohint&theme=mordant${at}`);
    const go = async (link, what) => {
      await page.evaluate(h => { location.hash = h; }, at);
      await page.locator(link).click();
      await page.waitForSelector('.sheet h4 strong');
      const found = await page.evaluate(({ tag, words }) => {
        const all = [...document.querySelectorAll('.sheet ' + tag)].filter(x => x.textContent.trim().startsWith(words)), r = all.at(-1).getBoundingClientRect(), v = document.querySelector('.ns.scroller').getBoundingClientRect();
        return { from: r.top - v.top, room: v.height };
      }, what);
      must(found.from > -4 && found.from < found.room - 20, `${link}: ${JSON.stringify(found)}`);
      return found;
    };
    must((await go('.md-embed[data-kind="heading"] .md-embed-from', { tag: 'h4', words: 'Low' })).from < 60, 'the second heading of that name stands at the top');
    must((await go('.md-block > a.wl', { tag: 'h4', words: 'Low' })).from < 60, 'and from a link in the text');
    const lit = page.waitForFunction(() => { const x = document.querySelector('.sheet .arrived'); return x && [x.textContent.trim(), getComputedStyle(x).backgroundColor]; });
    await go('.md-embed[data-kind="block"] >> nth=0 >> .md-embed-from', { tag: 'li', words: 'Springs' });
    const [said, colour] = await (await lit).jsonValue();
    must(said.startsWith('Springs') && !/, 0\)$|transparent/.test(colour), `lit: ${said}, ${colour}`);
    await page.waitForSelector('.sheet .arrived', { state: 'detached' });
    await go('.md-embed[data-kind="block"] >> nth=1 >> .md-embed-from', { tag: '.md-call', words: 'Datum' });

    await page.evaluate(h => { location.hash = h; }, at);
    const far = page.locator('.md-embed[data-kind="note"]');
    must(await far.locator('.md-box').isDisabled(), 'a box that ticks nothing can be pressed');
    await far.locator('a.wl.new').focus();
    await page.keyboard.press('Enter');
    await page.waitForFunction(() => decodeURIComponent(location.hash).includes('#human-memory/new/Sub?name=Not yet'));
    await page.waitForSelector('.md-edit:focus');
    must(!fs.existsSync(path.join(root, 'Sub', 'Not yet.md')), 'empty file not created before typing');
    await page.keyboard.type('First words beside Far.');
    await waitForCondition(() => fs.existsSync(path.join(root, 'Sub', 'Not yet.md')), 'made beside the note that speaks of it');
    await page.waitForFunction(() => decodeURIComponent(location.hash).endsWith('/Sub/Not yet.md'));
    must(fs.readFileSync(path.join(root, 'Sub', 'Far.md'), 'utf8') === 'See [[Not yet]].\n\n- [ ] Buy rope\n', 'Far.md was modified');
  });

  await runner.check('a link with ./ or ../ is meant from the note it is written in, also where that note is shown in another', async () => {
    fs.mkdirSync(path.join(root, 'Sub', 'Deep'), { recursive: true });
    fs.writeFileSync(path.join(root, 'Near.md'), 'The wrong one.\n', 'utf8');
    fs.writeFileSync(path.join(root, 'Sub', 'Near.md'), '# Near\n\n## Old quay\n\nThe right one.\n', 'utf8');
    fs.writeFileSync(path.join(root, 'Sub', 'Deep', 'Way.md'), '[the quay](../Near.md#Old%20quay) and [a new one](../Made%20here.md) and [the web](https://example.org/a.md)\n', 'utf8');
    fs.writeFileSync(path.join(root, 'Shows.md'), '![[Sub/Deep/Way]]\n', 'utf8');
    await waitForCondition(async () => {
      const { note } = await (await fetch(srv.baseUrl + '/api/notes/file?path=Shows.md', { headers: srv.headers })).json();
      return note?.embeds?.length === 1 && note.embeds[0].resolvedPath;
    }, 'the new files are not known yet');
    await page.goto(`${srv.baseUrl}/ui/index.html?fresh&nohint&theme=mordant#human-memory/n/Shows.md`);
    const links = page.locator('.md-embed[data-kind="note"] .md-embed-body a');
    await page.waitForFunction(() => /the web/.test(document.querySelector('.md-embed[data-kind="note"]')?.textContent));
    must((await links.filter({ hasText: 'the web' }).getAttribute('href')) === 'https://example.org/a.md', 'an address of the web stays as it is');
    must(decodeURIComponent(await links.filter({ hasText: 'the quay' }).getAttribute('href')) === '#human-memory/n/Sub/Near.md?at=Old quay', 'it leads to ' + (await links.filter({ hasText: 'the quay' }).getAttribute('href')));
    await links.filter({ hasText: 'a new one' }).click();
    await page.waitForFunction(() => decodeURIComponent(location.hash).includes('#human-memory/new/Sub?name=Made here'));
    await page.waitForSelector('.md-edit:focus');
    must(!fs.existsSync(path.join(root, 'Sub', 'Made here.md')), 'empty file not created before typing');
    await page.keyboard.type('Made along the relative way.');
    await waitForCondition(() => fs.existsSync(path.join(root, 'Sub', 'Made here.md')), 'made where the way leads');
    await page.waitForFunction(() => decodeURIComponent(location.hash).endsWith('/Sub/Made here.md'));
  });

  await runner.check('a heading with a # in its name is found, and one in a folded callout is unfolded', async () => {
    const long = Array.from({ length: 30 }, (_, i) => `The tide table of day ${i + 1} is kept here.`).join('\n\n');
    fs.writeFileSync(path.join(root, 'Marks.md'), `# Marks\n\n${long}\n\n## C#\n\nSharp.\n\n${long}\n\n## Issue #4\n\nFour.\n\n${long}\n\n> [!note]- Box\n> ## Inside Call\n> Kept inside. ^kept\n>\n> > [!tip]- Smaller\n> > Kept deeper. ^deep\n\n${long}\n\n## Parent\n\n### C\n\nThe third.\n\n### Issue #4\n\nThe other four.\n`, 'utf8');
    fs.writeFileSync(path.join(root, 'To marks.md'), '![[Marks#C#]]\n\n![[Marks#Issue 4]]\n\n[[Marks#Inside Call|the call]]\n\n[[Marks#^kept|the words]]\n\n[[Marks#^deep|the deeper]]\n', 'utf8');
    fs.writeFileSync(path.join(root, 'Paths.md'), '![[Marks#Parent#C]]\n\n![[Marks#Parent#Issue 4]]\n\n![[Marks#Inside Call]]\n\n![[torn.pdf]]\n', 'utf8');
    fs.writeFileSync(path.join(root, 'torn.pdf'), 'not a PDF');
    const at = '#human-memory/n/To%20marks.md';
    await waitForCondition(async () => {
      const { note } = await (await fetch(srv.baseUrl + '/api/notes/file?path=To%20marks.md', { headers: srv.headers })).json();
      return note?.embeds?.length === 2 && note.embeds.every(x => x.resolvedPath);
    }, 'the new files are not known yet');
    await page.goto(`${srv.baseUrl}/ui/index.html?fresh&nohint&theme=mordant${at}`);
    await page.waitForFunction(() => { const all = [...document.querySelectorAll('.md-embed')].map(x => x.textContent); return all.length === 2 && all[0].includes('Sharp.') && all[1].includes('Four.'); });
    for (const [link, words, top] of [['.md-embed >> nth=0 >> .md-embed-from', 'C#', 60], ['.md-embed >> nth=1 >> .md-embed-from', 'Issue #4', 60], ['a.wl >> text="the call"', 'Inside Call', 120], ['a.wl >> text="the words"', 'Kept inside.', 900], ['a.wl >> text="the deeper"', 'Kept deeper.', 900]]) {
      await page.evaluate(h => { location.hash = h; }, at);
      await page.locator(link).click();
      await page.waitForFunction(() => location.hash.includes('/Marks.md') && document.querySelector('.sheet .md-call'));
      const from = await page.evaluate(words => { const x = [...document.querySelectorAll('.sheet :is(h2, h3, p)')].find(x => x.textContent.trim().startsWith(words)); return x.checkVisibility() && x.getBoundingClientRect().top - document.querySelector('.ns.scroller').getBoundingClientRect().top; }, words);
      must(from !== false && from > -4 && from < top, `${words}: ${from}`);
    }
    await waitForCondition(async () => {
      const { note } = await (await fetch(srv.baseUrl + '/api/notes/file?path=Paths.md', { headers: srv.headers })).json();
      return note?.embeds?.length === 4 && note.embeds.every(x => x.resolvedPath);
    }, 'nor these');
    await page.evaluate(() => { location.hash = '#human-memory/n/Paths.md'; });
    await page.waitForFunction(() => document.querySelectorAll('.md-embed-body').length === 4 && [...document.querySelectorAll('.md-embed-body')].every(x => x.textContent.trim()));
    const shown = await page.locator('.md-embed-body').allInnerTexts();
    must(shown[0].trim() === 'The third.' && shown[1].trim() === 'The other four.' && shown[2].startsWith('Kept inside.') && shown[3] === 'This file could not be read.', JSON.stringify(shown));
  });

  await runner.check('what is shown and where its name leads are one place, however callouts and headings stand in each other', async () => {
    const long = Array.from({ length: 30 }, (_, i) => `The tide table of day ${i + 1} is kept here.`).join('\n\n');
    fs.writeFileSync(path.join(root, 'Calls.md'), `# Calls\n\n## Naples\n\n### Food\n\nPizza.\n\n${long}\n\n> [!note]- Other box\n> ### Food\n> Bread.\n\n> [!note]- Rome box\n> ## Rome\n> ### Food\n> Pasta.\n>\n> ### C\n> Plain in Rome.\n>\n> ### C#\n> Sharp in Rome.\n\n${long}\n\n## Harbour\n\n### Middle\n\n#### Issue #4\n\nFour in between.\n\n> [!tip]- Store\n> ### Ropes\n> Hemp.\n\n> [!note]- Outer\n> > [!info]- Inner\n> > Under two lids.\n>\n> ^lids\n`, 'utf8');
    const wanted = [['Rome#Food', 'Pasta.', 'Food'], ['Rome#C#', 'Sharp in Rome.', 'C#'], ['Harbour#Ropes', 'Hemp.', 'Ropes'], ['Harbour#Issue #4', 'Four in between.', 'Issue #4']];
    fs.writeFileSync(path.join(root, 'To calls.md'), wanted.map(([to]) => `![[Calls#${to}]]`).join('\n\n') + '\n\n[[Calls#^lids|the lids]]\n', 'utf8');
    const at = '#human-memory/n/To%20calls.md';
    await waitForCondition(async () => {
      const { note } = await (await fetch(srv.baseUrl + '/api/notes/file?path=To%20calls.md', { headers: srv.headers })).json();
      return note?.embeds?.length === 4 && note.embeds.every(x => x.resolvedPath);
    }, 'the new files are not known yet');
    await page.goto(`${srv.baseUrl}/ui/index.html?fresh&nohint&theme=mordant${at}`);
    await page.waitForFunction(() => document.querySelectorAll('.md-embed-body').length === 4 && [...document.querySelectorAll('.md-embed-body')].every(x => x.textContent.trim()));
    const shown = await page.locator('.md-embed-body').allInnerTexts();
    wanted.forEach(([to, words], i) => must(shown[i].trim().startsWith(words), `${to} shows ${shown[i]}`));
    const came = async (link, words, next) => {
      await page.evaluate(h => { location.hash = h; }, at);
      await page.locator(link).click();
      await page.waitForFunction(() => location.hash.includes('/Calls.md') && document.querySelector('.sheet .md-call'));
      const found = await page.evaluate(({ words, next }) => {
        const room = document.querySelector('.ns.scroller').getBoundingClientRect(), x = [...document.querySelectorAll('.sheet :is(h2, h3, h4, h5, p)')].find(x => x.textContent.trim().startsWith(words) && (!next || x.nextElementSibling?.textContent.trim().startsWith(next)));
        return x && x.checkVisibility() && x.getBoundingClientRect().top > room.top - 4 && x.getBoundingClientRect().top < room.bottom;
      }, { words, next });
      must(found, `${link} does not lead to ${words}`);
    };
    for (const [i, [, words, name]] of wanted.entries()) await came(`.md-embed >> nth=${i} >> .md-embed-from`, name, words);
    await came('a.wl >> text="the lids"', 'Under two lids.');
  });

  await runner.check('two links in one note, ./Near and Near, each lead to their own', async () => {
    fs.writeFileSync(path.join(root, 'Sub', 'Deep', 'Both.md'), '[[Tides]] and [here](./Tides.md)\n', 'utf8');
    fs.writeFileSync(path.join(root, 'Shows both.md'), '![[Sub/Deep/Both]]\n', 'utf8');
    await waitForCondition(async () => {
      const { note } = await (await fetch(srv.baseUrl + '/api/notes/file?path=Shows%20both.md', { headers: srv.headers })).json();
      return note?.embeds?.length === 1 && note.embeds[0].resolvedPath;
    }, 'the new files are not known yet');
    for (const [hash, links] of [['Shows%20both.md', '.md-embed-body a.wl'], ['Sub/Deep/Both.md', '.sheet a.wl']]) {
      await page.goto(`${srv.baseUrl}/ui/index.html?fresh&nohint&theme=mordant#human-memory/n/${hash}`);
      await page.waitForFunction(s => document.querySelectorAll(s).length === 2, links);
      const found = await page.locator(links).evaluateAll(all => all.map(a => [a.textContent, a.getAttribute('href'), a.classList.contains('new')]));
      must(JSON.stringify(found) === JSON.stringify([['Tides', '#human-memory/n/Tides.md', false], ['here', '#', true]]), hash + ': ' + JSON.stringify(found));
    }
  });

  await runner.check('a link written into an open note is the one you wrote, before it is kept and after', async () => {
    const one = async (name, text, words, press) => {
      fs.writeFileSync(path.join(root, 'Sub', 'Deep', name + '.md'), text + '\n', 'utf8');
      await waitForCondition(async () => (await (await fetch(srv.baseUrl + '/api/notes/file?path=' + encodeURIComponent('Sub/Deep/' + name + '.md'), { headers: srv.headers })).json()).note?.outgoingLinks?.length, 'the new file is not known yet');
      await page.goto(`${srv.baseUrl}/ui/index.html?fresh&nohint&theme=mordant#human-memory/n/Sub/Deep/${name}.md`);
      await page.locator('.sheet p').first().click({ position: { x: 2, y: 5 } });
      await page.waitForSelector('.md-edit:focus');
      await page.keyboard.press('Control+End');
      await page.keyboard.insertText(words);
      await page.locator('.md-edit').evaluate(x => x.blur());
      return page.locator('.sheet a.wl', { hasText: press });
    };
    const here = await one('Live', 'See [[Tides]]', ' and [here](./Tides.md)', 'here');
    await page.waitForFunction(() => [...document.querySelectorAll('.sheet a.wl')].find(a => a.textContent === 'here')?.classList.contains('new'));
    must((await here.getAttribute('href')) === '#', 'here leads to the other Tides');
    await (await one('Live too', 'See [here](./Tides.md)', ' and [[Tides]]', 'Tides')).click();
    await page.waitForFunction(() => location.hash.endsWith('/n/Tides.md'));
    must(!fs.existsSync(path.join(root, 'Sub', 'Deep', 'Tides.md')), 'an empty note was made');
    await (await one('Live three', 'See [[Tides]]', ' and [[Marks#C#]]', 'Marks')).click();
    await page.waitForFunction(() => decodeURIComponent(location.hash).endsWith('/n/Marks.md?at=C#'));
  });

  await runner.check('a link to a heading of the note you are in goes there each time, and the note stays as it is', async () => {
    fs.writeFileSync(path.join(root, 'Within.md'), '[[#Bottom]], [below]( #Bottom) and [[Within#Bottom|by its name]].\n\n' + 'A line.\n\n'.repeat(60) + '## Bottom\n\nThe end.\n', 'utf8');
    await fetch(srv.baseUrl + '/api/notes/tree?sync=1', { headers: srv.headers });
    await waitForCondition(async () => (await (await fetch(srv.baseUrl + '/api/notes/file?path=Within.md', { headers: srv.headers })).json()).note?.outgoingLinks?.some(l => l.resolvedPath === 'Within.md'), 'the new file is not known yet');
    await page.goto(`${srv.baseUrl}/ui/index.html?fresh&nohint&theme=mordant#human-memory/n/Within.md`);
    const links = page.locator('.sheet p a.wl');
    await links.first().waitFor();
    const was = await page.evaluate(() => { document.querySelector('.sheet').first = true; return location.hash; });
    for (const i of [0, 0, 1, 1, 2, 2]) {
      await links.nth(i).click();
      await page.waitForFunction(() => { const r = [...document.querySelectorAll('.sheet h3')].at(-1).getBoundingClientRect(); return r.top >= 0 && r.bottom <= innerHeight; }, undefined, { timeout: 5000 });
      await page.locator('.sheet').evaluate(x => { x.closest('.scroller').scrollTop = 0; });
      await page.waitForFunction(() => document.querySelector('.sheet a.wl').getBoundingClientRect().top > 0);
    }
    must(await page.evaluate(h => location.hash === h && document.querySelector('.sheet').first === true, was), 'the note was opened anew');
  });

  await runner.check('a link in a new note leads on at once, before the note was kept for the first time', async () => {
    for (const [words, name, folder, title, made] of [['[quick](./Quick new.md)', 'quick', 'Sub', 'Quick new', 'Sub/Quick new.md'], ['[far](Other/Far new.md)', 'far', 'Other', 'Far new', 'Other/Far new.md']]) {
      await page.goto(`${srv.baseUrl}/ui/index.html?fresh&nohint&theme=mordant#human-memory/f/Sub`);
      await page.waitForSelector('.fp');
      await pressShortcut(page, 'n');
      await page.waitForSelector('.ns-title:focus');
      await page.keyboard.press('Enter');
      await page.waitForSelector('.md-edit:focus');
      await page.keyboard.insertText(words);
      await page.locator('.md-edit').evaluate(x => x.blur());
      await page.locator('.sheet a.wl', { hasText: name }).click();
      await page.waitForFunction(([f, t]) => decodeURIComponent(location.hash).includes(`#human-memory/new/${f}?name=${t}`), [folder, title]);
      await page.waitForSelector('.md-edit:focus');
      must(!fs.existsSync(path.join(root, made)), made + ' was created before typing');
      await page.keyboard.type('Saved from the new link.');
      await waitForCondition(() => fs.existsSync(path.join(root, made)), made + ' was not made');
      await page.waitForFunction(to => decodeURIComponent(location.hash).endsWith('/' + to), made);
    }
  });

  await runner.check('what is shown of another note follows that note, and comes back with its heading', async () => {
    const file = path.join(root, 'Tides.md'), part = page.locator('.md-embed[data-kind="heading"] .md-embed-body');
    fs.writeFileSync(file, '# Tides\n\n## Low\n\nAt six.\n');
    fs.writeFileSync(path.join(root, 'Wall.md'), 'Beside the door:\n\n![[Tides#Low]]\n');
    await fetch(`${srv.baseUrl}/api/notes/tree?sync=1`, { headers: srv.headers });
    await page.goto(`${srv.baseUrl}/ui/index.html?fresh&nohint&theme=mordant#human-memory/n/Wall.md`);
    await part.getByText('At six.').waitFor();
    fs.writeFileSync(file, '# Tides\n\n## Low\n\nAt seven.\n');
    await part.getByText('At seven.').waitFor();
    fs.writeFileSync(file, '# Tides\n\nNo more.\n');
    await page.waitForSelector('.md-embed[data-kind="missing"]');
    fs.writeFileSync(file, '# Tides\n\n## Low\n\nAt eight.\n');
    await part.getByText('At eight.').waitFor();
    // In the middle of a sentence, what is not there keeps to the line.
    fs.writeFileSync(path.join(root, 'Within.md'), 'Look in ![[Tides#Nowhere]] first.\n');
    await fetch(`${srv.baseUrl}/api/notes/tree?sync=1`, { headers: srv.headers });
    await page.goto(`${srv.baseUrl}/ui/index.html?fresh&nohint&theme=mordant#human-memory/n/Within.md`);
    await page.waitForSelector('.md-embed[data-kind="missing"]');
    // Wait for fonts and paint so content-visibility: auto settles before measuring height.
    await page.evaluate(() => document.fonts.ready.then(() => new Promise(r => requestAnimationFrame(() => requestAnimationFrame(r)))));
    const lines = await page.evaluate(() => { const p = document.querySelector('.md-embed[data-kind="missing"]').closest('p'); return p.getBoundingClientRect().height / parseFloat(getComputedStyle(p).lineHeight); });
    must(lines < 1.5, `the sentence is broken into ${lines} lines`);
    await page.goto(`${srv.baseUrl}/ui/index.html?fresh&nohint&theme=mordant#human-memory/n/Wall.md`);
    await part.getByText('At eight.').waitFor();
    // An answer that comes late does not take the place of a newer one.
    let asked = 0;
    const late = new Promise(done => page.route('**/api/notes/file?path=Tides.md', async r => {
      if (++asked > 1) return r.continue();
      const answer = await r.fetch();
      await part.getByText('At ten.').waitFor();
      await r.fulfill({ response: answer });
      done();
    }));
    fs.writeFileSync(file, '# Tides\n\n## Low\n\nAt nine.\n');
    await waitForCondition(() => asked === 1, 'it was not read again');
    await page.waitForTimeout(300);
    fs.writeFileSync(file, '# Tides\n\n## Low\n\nAt ten.\n');
    await late;
    await page.waitForTimeout(200);
    must((await part.textContent()).includes('At ten.'), 'it went back to older words');
  });

  await runner.check('zero uncaught page errors', async () => must(!errors.length, errors.join(' | ')));
} finally {
  if (browser) await browser.close();
  if (srv) await srv.stop();
}
process.exit(runner.finish() ? 1 : 0);
