#!/usr/bin/env node
// A note's page shows only the note: redundant front-matter properties stay quiet at rest while real ones
// (including non-file created/updated dates) stay editable, mutual links appear once with a both-ways mark and at
// most one snippet, header backlink count appears only when useful, a short note's sheet fits its content with a
// centered column, and every block inside the sheet keeps the exact same box (width, height, spacing) as before.
import fs from 'node:fs';
import path from 'node:path';
import zlib from 'node:zlib';
import { authenticateContext, createRunner, launchBrowser, startRealServer, waitForCondition } from './ui-harness.mjs';

const runner = createRunner();
const errors = [];
const must = (ok, what) => { if (!ok) throw new Error(what); };
let srv = null, browser = null;

function makePng(w, h) {
  const crc32 = buf => {
    let c = 0xffffffff;
    for (const b of buf) {
      c ^= b;
      for (let k = 0; k < 8; k++) c = (c >>> 1) ^ (c & 1 ? 0xedb88320 : 0);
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
  ihdr.writeUInt32BE(w, 0);
  ihdr.writeUInt32BE(h, 4);
  ihdr[8] = 8; ihdr[9] = 2; // 8-bit RGB
  const raw = Buffer.alloc(h * (1 + w * 3));
  for (let y = 0; y < h; y++) {
    const row = y * (1 + w * 3);
    raw[row] = 0;
    for (let x = 0; x < w; x++) {
      raw[row + 1 + x * 3] = 96;
      raw[row + 2 + x * 3] = 128;
      raw[row + 3 + x * 3] = 152;
    }
  }
  return Buffer.concat([
    Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]),
    chunk('IHDR', ihdr),
    chunk('IDAT', zlib.deflateSync(raw)),
    chunk('IEND', Buffer.alloc(0)),
  ]);
}

const localYmd = d => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;

try {
  srv = await startRealServer();
  const root = path.join(srv.archiveDir, 'memory', 'notes');
  const put = (rel, text, mtimeIso = null) => {
    const abs = path.join(root, rel);
    fs.mkdirSync(path.dirname(abs), { recursive: true });
    fs.writeFileSync(abs, text);
    if (mtimeIso) {
      const d = new Date(mtimeIso);
      fs.utimesSync(abs, d, d);
    }
    return abs;
  };

  const today = localYmd(new Date());

  // 1. Short note with only redundant properties (title matching heading + updated matching file mtime) and 3 mutual links
  const harpoonFile = put('Reading/Harpoon Logs.md', [
    '---',
    'title: Harpoon Logs',
    'updated: 2026-01-10',
    '---',
    '',
    'Reading Moby-Dick alongside Nantucket whaling journals. Cross-referenced with [[Soundings and Lead Lines|Soundings]], [[The White Whale Motif|White Whale Motif]], and [[Shipboard Discipline]].',
    '',
  ].join('\n'), '2026-01-10T12:00:00Z');
  const harpoonInitial = fs.readFileSync(harpoonFile, 'utf8');

  put('Reading/Soundings and Lead Lines.md', '---\ntitle: Soundings and Lead Lines\nupdated: 2026-01-08\n---\n\nComparing fathom marks and pelorus bearings with [[Harpoon Logs]].\n', '2026-01-08T12:00:00Z');
  put('Reading/The White Whale Motif.md', '---\ntitle: The White Whale Motif\n---\n\nSee [[Harpoon Logs]] and maritime folklore.\n');
  put('Reading/Shipboard Discipline.md', '---\ntitle: Shipboard Discipline\n---\n\nLinks to [[Harpoon Logs]] and watch customs.\n');

  // 2. Note with mixed real + redundant properties (updated & created match the file's own dates today)
  const surveyFile = put('Reading/Field Survey.md', [
    '---',
    'title: Field Survey',
    'status: draft',
    'rating: 4',
    'place: North Headland',
    'people: Maren Hale, Jonas Lind',
    `updated: ${today}`,
    `created: ${today}`,
    'tags: [coast, tide]',
    '---',
    '',
    'Low-water measurements along the basalt ledge with [[Soundings and Lead Lines]] for #coast and #tide records.',
    '',
  ].join('\n'));
  put('Reading/Tide Ledger.md', '# Tide Ledger\n\nCross-checked low water against [[Field Survey]] before dusk.\n');

  // 3. Note whose title differs from heading and whose tags do NOT appear in body (updated matches file mtime)
  put('Reading/Draft 04.md', [
    '---',
    'title: Winter Soundings Study',
    'tags: [archival, unpublished]',
    'updated: 2026-01-09',
    '---',
    '',
    'Working draft on winter soundings.',
    '',
  ].join('\n'), '2026-01-09T12:00:00Z');

  // 4. Note whose created/updated are meaningful domain dates/text that do NOT match the file's own dates
  put('Reading/Historical Letter.md', [
    '---',
    'title: Historical Letter',
    'created: 1851-03-02',
    'updated: the day of the flood',
    'status: transcribed',
    '---',
    '',
    'Letter copied from the harbour archive.',
    '',
  ].join('\n'));

  // 5. Long note to verify sheet grows to full height and scrolls cleanly
  put('Reading/Long Passage.md', [
    '---',
    'title: Long Passage',
    'updated: 2026-01-11',
    '---',
    '',
    ...Array.from({ length: 24 }, (_, i) => `Paragraph ${i + 1}: Steady northwest swell across the outer bar while the lantern keeper trimmed the lamps before dawn.`),
    '',
  ].join('\n'), '2026-01-11T12:00:00Z');

  // 6. Rich note containing every block type (headings, lists, quotations, tables, pictures, code, rules, callouts,
  //    footnotes, embedded notes, and a mid-note comment) to verify zero layout drift from before.
  put('Reading/Embedded Piece.md', '# Embedded Piece\n\nA short passage transcluded inside another note.\n');
  const chartAbs = path.join(root, 'Reading', 'chart.png');
  fs.writeFileSync(chartAbs, makePng(240, 120));
  put('Reading/Every Block.md', [
    '## Section Heading',
    '',
    'Opening paragraph before a divider with a footnote reference[^1].',
    '',
    '---',
    '',
    '### Subheading After Rule',
    '',
    '- Unordered item one',
    '- [ ] Open checklist item',
    '- [x] Done checklist item',
    '',
    'A line between lists.',
    '',
    '1. First ordered step',
    '2. Second ordered step',
    '',
    '> A quotation taken from the winter logbook.',
    '>',
    '> Second paragraph inside the quotation.',
    '',
    '***',
    '',
    '| Watch | Bearing | Depth |',
    '| --- | --- | --- |',
    '| Middle | NNE | 14 fathoms |',
    '| Morning | ENE | 11 fathoms |',
    '',
    '![[chart.png]]',
    '',
    '```js',
    'const knots = 7.5;',
    'const leagues = knots / 3;',
    '```',
    '',
    '> [!note] Bearing check',
    '> Verify compass deviation before entering the sound.',
    '',
    '![[Embedded Piece]]',
    '',
    'Paragraph before hidden comment.',
    '',
    '%% mid-note comment stays hidden without collapsing spacing %%',
    '',
    'Paragraph after hidden comment.',
    '',
    '[^1]: Recorded off the outer headland at low slack.',
    '',
  ].join('\n'));

  must((await fetch(`${srv.baseUrl}/api/notes/tree?sync=1`, { headers: srv.headers })).ok, 'tree sync failed');

  browser = await launchBrowser();
  const ctx = await browser.newContext({ viewport: { width: 1920, height: 1080 }, reducedMotion: 'reduce' });
  await authenticateContext(ctx, srv);
  const page = await ctx.newPage();
  page.setDefaultTimeout(process.env.CI ? 20000 : 10000);
  page.on('pageerror', e => errors.push(e.message));

  await runner.check('redundant properties stay hidden at rest without changing the file, and are reachable via This note -> Properties', async () => {
    await page.goto(`${srv.baseUrl}/ui/index.html?fresh&nohint&nav=left&theme=mordant&light=day#human-memory/n/${encodeURIComponent('Reading/Harpoon Logs.md')}`);
    await page.waitForSelector('.ns-title');
    await page.waitForSelector('.mg .mg-to');

    const atRest = await page.evaluate(() => ({
      frontHidden: document.querySelector('.md-front')?.hidden ?? null,
      visibleProps: [...document.querySelectorAll('.md-front:not([hidden]) .md-prop')].map(e => e.dataset.propKey),
      firstParaMarginTop: parseFloat(getComputedStyle(document.querySelector('.sheet > p.md-block')).marginTop || '0'),
    }));
    must(atRest.frontHidden === true, 'redundant-only front matter should stay hidden at rest: ' + JSON.stringify(atRest));
    must(atRest.visibleProps.length === 0, 'no redundant properties should show: ' + JSON.stringify(atRest));
    must(atRest.firstParaMarginTop === 0, 'first paragraph should not keep a phantom top margin: ' + JSON.stringify(atRest));
    must(fs.readFileSync(harpoonFile, 'utf8') === harpoonInitial, 'opening the note must not alter the file');

    // Reach hidden properties through the note menu ("Properties")
    await page.locator('button[aria-label="This note"]').click();
    const propItem = page.getByRole('menuitem', { name: 'Properties', exact: true });
    await propItem.waitFor({ state: 'visible' });
    await propItem.click();
    await page.waitForSelector('.md-edit.is-front:focus');
    const rawFront = await page.locator('.md-edit.is-front').inputValue();
    must(rawFront.includes('title: Harpoon Logs') && rawFront.includes('updated: 2026-01-10'), 'raw properties missing hidden keys: ' + rawFront);
    await page.keyboard.press('Escape');
    await page.waitForFunction(() => document.querySelector('.md-front')?.hidden === true);
    must(fs.readFileSync(harpoonFile, 'utf8') === harpoonInitial, 'closing Properties without edits must leave file untouched');
  });

  await runner.check('real properties and non-file created/updated dates stay visible while matching file dates and repeated title/tags stay hidden', async () => {
    await page.goto(`${srv.baseUrl}/ui/index.html?nohint&nav=left&theme=mordant&light=day#human-memory/n/${encodeURIComponent('Reading/Field Survey.md')}`);
    await page.waitForSelector('.md-prop[data-prop-key="status"]');

    const keys = await page.evaluate(() => [...document.querySelectorAll('.md-front:not([hidden]) .md-prop')].map(e => e.dataset.propKey));
    must(JSON.stringify(keys) === JSON.stringify(['status', 'rating', 'place', 'people']), 'unexpected visible properties: ' + JSON.stringify(keys));

    // Edit status inline; hidden properties (title, updated, created, tags) remain untouched in the file.
    await page.locator('.md-prop[data-prop-key="status"] .md-prop-val').click();
    await page.waitForSelector('.md-prop[data-prop-key="status"] input.md-prop-edit:focus');
    await page.keyboard.type('active');
    await page.keyboard.press('Enter');
    await waitForCondition(() => fs.readFileSync(surveyFile, 'utf8').includes('status: active'), 'status edit did not save');
    const afterSave = fs.readFileSync(surveyFile, 'utf8');
    must(afterSave.includes('title: Field Survey') && afterSave.includes(`updated: ${today}`) && afterSave.includes(`created: ${today}`) && afterSave.includes('tags: [coast, tide]'),
      'editing a visible property dropped hidden properties: ' + afterSave);

    // Note whose created/updated do NOT match the file's own dates keeps both visible at rest.
    await page.goto(`${srv.baseUrl}/ui/index.html?nohint&nav=left&theme=mordant&light=day#human-memory/n/${encodeURIComponent('Reading/Historical Letter.md')}`);
    await page.waitForSelector('.md-prop[data-prop-key="created"]');
    const histProps = await page.evaluate(() =>
      [...document.querySelectorAll('.md-front:not([hidden]) .md-prop')].map(e => ({
        key: e.dataset.propKey,
        val: e.querySelector('.md-prop-val')?.textContent.trim(),
      })),
    );
    must(
      JSON.stringify(histProps) === JSON.stringify([
        { key: 'created', val: '1851-03-02' },
        { key: 'updated', val: 'the day of the flood' },
        { key: 'status', val: 'transcribed' },
      ]),
      'non-file created/updated dates must stay visible at rest: ' + JSON.stringify(histProps),
    );

    // Note whose title differs from heading and whose tags are not in the body keeps both visible (only file-matching updated stays hidden).
    await page.goto(`${srv.baseUrl}/ui/index.html?nohint&nav=left&theme=mordant&light=day#human-memory/n/${encodeURIComponent('Reading/Draft 04.md')}`);
    await page.waitForSelector('.md-prop[data-prop-key="title"]');
    const draftKeys = await page.evaluate(() => [...document.querySelectorAll('.md-front:not([hidden]) .md-prop')].map(e => e.dataset.propKey));
    must(JSON.stringify(draftKeys) === JSON.stringify(['title', 'tags']), 'non-repeating title/tags must stay visible: ' + JSON.stringify(draftKeys));
  });

  await runner.check('mutual links appear once in the margin with a both-ways mark and at most one snippet, and header backlink count stays hidden when redundant', async () => {
    await page.goto(`${srv.baseUrl}/ui/index.html?nohint&nav=left&theme=mordant&light=day#human-memory/n/${encodeURIComponent('Reading/Harpoon Logs.md')}`);
    await page.waitForSelector('.mg .mg-to');

    const marginInfo = await page.evaluate(() => {
      const outs = [...document.querySelectorAll('.mg .mg-to')].map(el => ({
        href: el.getAttribute('href'),
        both: el.classList.contains('is-both') && Boolean(el.querySelector('.mg-both')),
        snippets: el.querySelectorAll('.mg-say').length,
      }));
      const froms = [...document.querySelectorAll('.mg .mg-from')].map(el => el.getAttribute('href'));
      const linkedFromHead = [...document.querySelectorAll('.mg h3')].map(el => el.textContent.trim());
      return {
        outs,
        froms,
        linkedFromHead,
        backCountHidden: document.querySelector('.ns-back-count')?.hidden ?? null,
      };
    });
    must(marginInfo.outs.length === 3, 'expected 3 outgoing cards: ' + JSON.stringify(marginInfo));
    must(marginInfo.outs.every(o => o.both && o.snippets <= 1), 'every mutual card must show both-ways mark and at most 1 snippet: ' + JSON.stringify(marginInfo));
    must(marginInfo.froms.length === 0 && !marginInfo.linkedFromHead.includes('Linked from'), 'mutual notes must not be repeated under Linked from: ' + JSON.stringify(marginInfo));
    must(marginInfo.backCountHidden === true, 'header backlinks count should stay hidden when all links are already in the margin: ' + JSON.stringify(marginInfo));

    // On a narrow viewport where the margin collapses, the header backlinks count becomes visible and opens inline backlinks.
    await page.setViewportSize({ width: 820, height: 800 });
    await page.waitForFunction(() => document.querySelector('.ns-back-count') && !document.querySelector('.ns-back-count').hidden);
    await page.locator('.ns-back-count').click();
    await page.waitForSelector('.ns-backlinks:not([hidden]) .ns-bl');
    const narrowCount = await page.locator('.ns-backlinks .ns-bl').count();
    must(narrowCount === 3, `expected 3 inline backlinks when narrow, got ${narrowCount}`);
    await page.setViewportSize({ width: 1920, height: 1080 });
  });

  await runner.check('short note sheet fits its content with a centered column at 1920, while a long note grows and scrolls', async () => {
    await page.goto(`${srv.baseUrl}/ui/index.html?nohint&nav=left&theme=mordant&light=day#human-memory/n/${encodeURIComponent('Reading/Harpoon Logs.md')}`);
    await page.waitForSelector('.ns[data-held="note Reading/Harpoon Logs.md"] .ns-body');
    const shortGeom = await page.evaluate(() => {
      const leaf = document.querySelector('.nt-leaf').getBoundingClientRect();
      const body = document.querySelector('.ns-body').getBoundingClientRect();
      return {
        leafH: Math.round(leaf.height),
        winH: innerHeight,
        leftGap: Math.round(body.left - leaf.left),
        rightGap: Math.round(leaf.right - body.right),
      };
    });
    must(shortGeom.leafH < shortGeom.winH * 0.72, 'short note sheet should not stretch across the whole 1080px height: ' + JSON.stringify(shortGeom));
    must(shortGeom.leafH >= 420, 'short note sheet should keep a fair minimum height: ' + JSON.stringify(shortGeom));
    must(Math.abs(shortGeom.leftGap - shortGeom.rightGap) <= 2, 'note column should be centered inside the sheet: ' + JSON.stringify(shortGeom));

    await page.goto(`${srv.baseUrl}/ui/index.html?nohint&nav=left&theme=mordant&light=day#human-memory/n/${encodeURIComponent('Reading/Long Passage.md')}`);
    await page.waitForSelector('.ns[data-held="note Reading/Long Passage.md"] .ns-body');
    const longGeom = await page.evaluate(() => {
      const leaf = document.querySelector('.nt-leaf').getBoundingClientRect();
      const sc = document.querySelector('.ns.scroller');
      return {
        leafH: Math.round(leaf.height),
        winH: innerHeight,
        scrollable: sc.scrollHeight > sc.clientHeight + 20,
      };
    });
    must(longGeom.leafH >= longGeom.winH - 80 && longGeom.scrollable, 'long note should grow to full height and scroll cleanly: ' + JSON.stringify(longGeom));
  });

  await runner.check('every block kind (headings, lists, quotations, tables, pictures, code, rules, callouts, footnotes, embedded notes) keeps the exact same box apart from centering in three themes', async () => {
    const themes = [
      ['proof', 'night'],
      ['mordant', 'day'],
      ['legenda', 'day'],
    ];
    for (const [theme, light] of themes) {
      await page.goto(`${srv.baseUrl}/ui/index.html?nohint&nav=left&theme=${theme}&light=${light}#human-memory/n/${encodeURIComponent('Reading/Every Block.md')}`);
      await page.waitForSelector('.sheet > hr.md-block');
      await page.waitForSelector('.sheet .md-embed .md-embed-body');
      await page.waitForFunction(() => {
        const img = document.querySelector('.sheet .md-embed img');
        return img && img.complete && img.naturalWidth > 0;
      });
      await page.evaluate(() => document.fonts?.ready);

      const cmp = await page.evaluate(async () => {
        const sc = document.querySelector('.ns.scroller');
        const sheet = document.querySelector('.sheet');
        // Walk down once so content-visibility: auto lays out every block (including footnote at the end).
        for (const el of sheet.children) {
          if (el.classList.contains('md-block') && !el.hidden) {
            el.scrollIntoView({ block: 'center' });
            await new Promise(r => requestAnimationFrame(r));
          }
        }
        sc.scrollTop = 0;
        await new Promise(r => requestAnimationFrame(() => requestAnimationFrame(r)));

        const measure = () => {
          const sr = sheet.getBoundingClientRect();
          const blocks = [...sheet.children]
            .filter(el => el.classList.contains('md-block') && !el.hidden)
            .map((el, idx) => {
              const r = el.getBoundingClientRect();
              return {
                idx,
                tag: el.tagName.toLowerCase(),
                cls: [...el.classList].filter(c => c !== 'md-block').join('.'),
                hasUl: el.tagName === 'UL' || Boolean(el.querySelector('ul')),
                hasOl: el.tagName === 'OL' || Boolean(el.querySelector('ol')),
                hasImg: Boolean(el.querySelector('img')),
                hasEmbedBody: Boolean(el.querySelector('.md-embed-body')),
                textStart: (el.textContent || '').trim().slice(0, 32),
                relLeft: Math.round(r.left - sr.left),
                relTop: Math.round(r.top - sr.top),
                width: Math.round(r.width),
                height: Math.round(r.height),
                marginTop: Math.round(parseFloat(getComputedStyle(el).marginTop) || 0),
              };
            });
          return { sheetDisplay: getComputedStyle(sheet).display, sheetLeft: Math.round(sr.left), sheetWidth: Math.round(sr.width), blocks };
        };

        const after = measure();
        const style = document.createElement('style');
        style.textContent = `
          .nts > .nt-leaf { align-self: stretch !important; height: auto !important; min-height: 0 !important; max-height: none !important; }
          .ns-head, .ns-body, .ns-backlinks, .ns-find-in { margin-inline: 0 !important; }
        `;
        document.head.append(style);
        await new Promise(r => requestAnimationFrame(() => requestAnimationFrame(r)));
        const before = measure();
        style.remove();
        await new Promise(r => requestAnimationFrame(() => requestAnimationFrame(r)));
        return { before, after };
      });

      must(cmp.after.sheetDisplay === 'block', `${theme}: .sheet must stay a block container, got ${cmp.after.sheetDisplay}`);
      must(cmp.after.sheetLeft > cmp.before.sheetLeft, `${theme}: sheet should be centered relative to before (${cmp.after.sheetLeft} vs ${cmp.before.sheetLeft})`);
      must(cmp.after.sheetWidth === cmp.before.sheetWidth, `${theme}: sheet width changed (${cmp.after.sheetWidth} vs ${cmp.before.sheetWidth})`);

      const hrs = cmp.after.blocks.filter(b => b.tag === 'hr');
      must(hrs.length === 2 && hrs.every(h => h.width > 200), `${theme}: dividers must have full width, got ${JSON.stringify(hrs)}`);
      const afterComment = cmp.after.blocks.find(b => b.textStart.startsWith('Paragraph after hidden comment'));
      must(afterComment && afterComment.marginTop > 0, `${theme}: paragraph after mid-note comment lost top margin: ${JSON.stringify(afterComment)}`);

      // Verify all expected block kinds are present
      const hasKind = pred => cmp.after.blocks.some(pred);
      for (const [label, pred] of [
        ['heading', b => b.tag === 'h2' || b.tag === 'h3' || b.tag === 'h4'],
        ['unordered list', b => b.hasUl],
        ['ordered list', b => b.hasOl],
        ['quotation', b => b.tag === 'blockquote' && !b.cls.includes('md-call')],
        ['table', b => b.cls.includes('md-table')],
        ['picture embed', b => b.hasImg],
        ['code block', b => b.tag === 'pre'],
        ['rule', b => b.tag === 'hr'],
        ['callout', b => b.cls.includes('md-call')],
        ['footnote', b => b.cls.includes('md-foot')],
        ['note embed', b => b.hasEmbedBody],
      ]) {
        must(hasKind(pred), `${theme}: missing ${label} block in ${JSON.stringify(cmp.after.blocks)}`);
      }

      // Every single block must match before pixel-for-pixel in relLeft, relTop, width, height, and marginTop
      must(cmp.after.blocks.length === cmp.before.blocks.length, `${theme}: block count mismatch`);
      for (let i = 0; i < cmp.after.blocks.length; i++) {
        const a = cmp.after.blocks[i], b = cmp.before.blocks[i];
        must(
          a.relLeft === b.relLeft && a.relTop === b.relTop && a.width === b.width && a.height === b.height && a.marginTop === b.marginTop,
          `${theme}: block ${i} (${a.tag}.${a.cls}) drifted: after=${JSON.stringify(a)} before=${JSON.stringify(b)}`,
        );
      }
    }
  });

  await runner.check('no page errors', async () => must(!errors.length, errors.join(' | ')));
} finally {
  if (browser) await browser.close();
  if (srv) await srv.stop();
}
process.exit(runner.finish() ? 1 : 0);
