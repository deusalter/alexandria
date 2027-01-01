#!/usr/bin/env node
// A note's page shows only the note: redundant front-matter properties stay quiet at rest while real ones stay
// editable, mutual links appear once with a both-ways mark and at most one snippet, header backlink count appears
// only when useful, and a short note's sheet fits its content with a centered column.
import fs from 'node:fs';
import path from 'node:path';
import { authenticateContext, createRunner, launchBrowser, startRealServer, waitForCondition } from './ui-harness.mjs';

const runner = createRunner();
const errors = [];
const must = (ok, what) => { if (!ok) throw new Error(what); };
let srv = null, browser = null;

try {
  srv = await startRealServer();
  const root = path.join(srv.archiveDir, 'memory', 'notes');
  const put = (rel, text) => {
    const abs = path.join(root, rel);
    fs.mkdirSync(path.dirname(abs), { recursive: true });
    fs.writeFileSync(abs, text);
    return abs;
  };

  // 1. Short note with only redundant properties (title matching heading + updated) and 3 mutual links
  const harpoonFile = put('Reading/Harpoon Logs.md', [
    '---',
    'title: Harpoon Logs',
    'updated: 2026-01-10',
    '---',
    '',
    'Reading Moby-Dick alongside Nantucket whaling journals. Cross-referenced with [[Soundings and Lead Lines|Soundings]], [[The White Whale Motif|White Whale Motif]], and [[Shipboard Discipline]].',
    '',
  ].join('\n'));
  const harpoonInitial = fs.readFileSync(harpoonFile, 'utf8');

  put('Reading/Soundings and Lead Lines.md', '---\ntitle: Soundings and Lead Lines\nupdated: 2026-01-08\n---\n\nComparing fathom marks and pelorus bearings with [[Harpoon Logs]].\n');
  put('Reading/The White Whale Motif.md', '---\ntitle: The White Whale Motif\n---\n\nSee [[Harpoon Logs]] and maritime folklore.\n');
  put('Reading/Shipboard Discipline.md', '---\ntitle: Shipboard Discipline\n---\n\nLinks to [[Harpoon Logs]] and watch customs.\n');

  // 2. Note with mixed real + redundant properties (status/rating/place/people vs title/updated/created/repeated tags)
  const surveyFile = put('Reading/Field Survey.md', [
    '---',
    'title: Field Survey',
    'status: draft',
    'rating: 4',
    'place: North Headland',
    'people: Maren Hale, Jonas Lind',
    'updated: 2026-01-12',
    'created: 2026-01-02',
    'tags: [coast, tide]',
    '---',
    '',
    'Low-water measurements along the basalt ledge with [[Soundings and Lead Lines]] for #coast and #tide records.',
    '',
  ].join('\n'));
  put('Reading/Tide Ledger.md', '# Tide Ledger\n\nCross-checked low water against [[Field Survey]] before dusk.\n');

  // 3. Note whose title differs from heading and whose tags do NOT appear in body
  put('Reading/Draft 04.md', [
    '---',
    'title: Winter Soundings Study',
    'tags: [archival, unpublished]',
    'updated: 2026-01-09',
    '---',
    '',
    'Working draft on winter soundings.',
    '',
  ].join('\n'));

  // 4. Long note to verify sheet grows to full height and scrolls cleanly
  put('Reading/Long Passage.md', [
    '---',
    'title: Long Passage',
    'updated: 2026-01-11',
    '---',
    '',
    ...Array.from({ length: 24 }, (_, i) => `Paragraph ${i + 1}: Steady northwest swell across the outer bar while the lantern keeper trimmed the lamps before dawn.`),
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

  await runner.check('real properties stay visible and editable while redundant ones stay hidden, and non-repeating title/tags stay visible', async () => {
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
    must(afterSave.includes('title: Field Survey') && afterSave.includes('updated: 2026-01-12') && afterSave.includes('created: 2026-01-02') && afterSave.includes('tags: [coast, tide]'),
      'editing a visible property dropped hidden properties: ' + afterSave);

    // Note whose title differs from heading and whose tags are not in the body keeps both visible (only updated stays hidden).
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
    await page.waitForSelector('.ns-body');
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
    await page.waitForSelector('.ns-body');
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

  await runner.check('no page errors', async () => must(!errors.length, errors.join(' | ')));
} finally {
  if (browser) await browser.close();
  if (srv) await srv.stop();
}
process.exit(runner.finish() ? 1 : 0);
