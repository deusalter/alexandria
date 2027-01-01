#!/usr/bin/env node
// Reviewer's evening regressions (0.2.13):
// 1. No raw Markdown signs (**, *, [[ ]], #, raw links) in short lines/previews/titles/tips across
//    Search, Reader margin/left bar, Book details & flap, Morning, Studio dashboard, and Graph card.
// 2. Doors & Back by mouse alone at 1920x1080 with the left bar across Search, Morning,
//    Studio dashboard, Book details, Your reading, and Graph.
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { ensureArchiveLayout } from '../server/archive.mjs';
import { startServer } from '../server/index.mjs';
import { authenticateContext, createRunner, createSampleEpub, importEpubApi, launchBrowser, nav } from './ui-harness.mjs';

const runner = createRunner();
const errors = [];
const root = fs.mkdtempSync(path.join(os.tmpdir(), 'alex-evening-013-'));
let srv = null;
let browser = null;

const RAW_RE = /(\*\*|\[\[|\]\]|(^|\s)#{1,6}\s|https?:\/\/|\[[^\]]+\]\([^)]+\)|<https?:|#nautical\b)/;

async function mouseClick(page, locator) {
  const box = await locator.boundingBox();
  assert.ok(box && box.width > 0 && box.height > 0, 'Expected visible clickable target');
  const cx = box.x + box.width / 2;
  const cy = box.y + box.height / 2;
  await page.mouse.move(cx, cy, { steps: 4 });
  await page.mouse.click(cx, cy);
}

try {
  await ensureArchiveLayout(root);

  // 1. Manuscript with two parts, open <!-- ask --> mark with Markdown, and enough chapters to scroll
  const msDir = path.join(root, 'manuscripts', 'ms-harbour');
  fs.mkdirSync(path.join(msDir, 'plans'), { recursive: true });
  const chapters = [];
  for (let i = 1; i <= 8; i++) {
    const nn = String(i).padStart(2, '0');
    const file = `${nn}.md`;
    const body = i === 1
      ? 'The lantern burned down before the flood tide turned.\n\n<!-- ask Check **fathom-deep** and [[Dockside|harbour]] https://example.org/ref #nautical -->\n\nWaves slid across the shingle bar.\n'
      : `Chapter ${i} opens with calm water along the quay and low lanterns on the headland.\n\nThe timber barges waited for morning.\n`;
    fs.writeFileSync(path.join(msDir, file), body);
    if (i === 2) {
      fs.writeFileSync(path.join(msDir, 'plans', file), '## Plan\nMove the **fathom-deep** sounding to [[Dockside|the harbour]] https://example.org/plan.\n\n## Open questions\n- Does **fathom-deep** match [[Dockside|the harbour]]?\n');
    }
    chapters.push({ id: `ms-harbour/${nn}`, n: i, title: `Tide ${i}`, part: i <= 4 ? 1 : 2, file });
  }
  fs.writeFileSync(path.join(msDir, 'manuscript.json'), JSON.stringify({
    id: 'ms-harbour',
    title: 'Harbour Notes',
    kind: 'novel',
    parts: [{ n: 1, title: 'Part I: Ebb' }, { n: 2, title: 'Part II: Flood' }],
    chapters,
  }, null, 2));

  // Linked notes for Graph & wikilink targets
  const notesDir = path.join(root, 'memory', 'notes', 'Atlas');
  fs.mkdirSync(notesDir, { recursive: true });
  fs.writeFileSync(
    path.join(notesDir, 'Dockside.md'),
    '---\ntitle: Dockside Ledger\ntags: [nautical]\n---\n\n# Dockside Ledger\n\nA **fathom-deep** entry referencing [OED](https://example.org/oed) and [[Harbour-Bell|the bell]] #nautical.\n',
  );
  fs.writeFileSync(
    path.join(notesDir, 'Harbour-Bell.md'),
    '---\ntitle: Harbour Bell\n---\n\n# Harbour Bell\n\nSounded at low water beside [[Dockside|the dockside]].\n',
  );

  srv = await startServer({ archiveDir: root, port: 0, host: '127.0.0.1' });
  const base = `http://${srv.host}:${srv.port}`;
  const headers = { 'X-Alexandria-Token': srv.token };

  const { work } = await importEpubApi(
    base,
    createSampleEpub({
      title: 'North Soundings',
      author: 'Ada Wick',
      chapters: [
        {
          title: 'Low Water',
          body: [
            'At low water the outer shingle showed dark against the pale sky, and the beacon lay still above the shoal.',
            'Three fishermen waited beside the jetty with coiled lines, watching the glass-green channel begin to move.',
            'When the bell struck six, the first ripple crossed the bar and lifted the skiffs one by one.',
          ],
        },
        {
          title: 'High Water',
          body: [
            'By noon the whole basin lay bright and full against the limestone wall.',
            'Every skiff swung on its painter toward the open estuary.',
          ],
        },
      ],
    }),
    'north-soundings.epub',
    srv.token,
  );
  const textsRes = await (await fetch(`${base}/api/works/${work.id}/texts?include=blocks`, { headers })).json();
  const texts = textsRes.texts || textsRes;
  const ch1 = texts[0];
  const ch2 = texts[1];
  const b0 = ch1.blocks.find((b) => (b.text || '').length > 40);
  const quoteText = b0.text.slice(0, 56).trim();

  // Mark with raw Markdown in its note
  fs.mkdirSync(path.join(root, 'notes'), { recursive: true });
  fs.writeFileSync(
    path.join(root, 'notes', `${work.id}.jsonl`),
    JSON.stringify({
      id: 'a-md-1',
      date: '2026-03-10',
      kind: 'note',
      workId: work.id,
      textId: ch1.id,
      target: b0.id,
      targetType: 'block',
      quote: quoteText,
      start: 0,
      end: quoteText.length,
      note: '### Note\nCompare **fathom-deep** with [[Dockside|the harbour note]] and [OED](https://example.org/oed) <https://example.org/raw> #nautical.',
      motifs: [],
      links: [],
    }) + '\n',
  );

  // Saved Ask answer with raw Markdown (reproducing the reviewer's exact Search screen)
  fs.mkdirSync(path.join(root, 'summons'), { recursive: true });
  fs.writeFileSync(
    path.join(root, 'summons', 's-fathom.json'),
    JSON.stringify({
      id: 's-fathom',
      agent: 'claude',
      date: '2026-03-12',
      createdAt: '2026-03-12T10:00:00.000Z',
      updatedAt: '2026-03-12T10:00:00.000Z',
      prompt: 'What does **fathom-deep** mean in [[Dockside|the harbour note]]?',
      anchor: { workId: work.id, textId: ch1.id, block: b0.id, quote: quoteText },
      response: [
        '![chart](chart.png)',
        '### Meaning\nHere the word means a **fathom-deep** *sounding* recorded in [[Dockside|the harbour note]] — see [OED](https://example.org/oed) <https://example.org/raw> #nautical.',
        '---',
        'Second **neighbour** paragraph stays aligned.',
      ],
      turns: [
        { id: 't1', by: 'you', text: 'What does **fathom-deep** mean in [[Dockside|the harbour note]]?', at: '2026-03-12T09:59:50.000Z', status: 'done' },
        { id: 't2', by: 'claude', text: '![chart](chart.png)\n\n### Meaning\nHere the word means a **fathom-deep** *sounding* recorded in [[Dockside|the harbour note]] — see [OED](https://example.org/oed) <https://example.org/raw> #nautical.\n\n---\n\nSecond **neighbour** paragraph stays aligned.', at: '2026-03-12T10:00:00.000Z', status: 'done' },
      ],
    }, null, 2),
  );

  // Reading sessions across TWO months (including one row with null chapter to guard #reader/undefined)
  const readingDir = path.join(root, 'reading', 'sessions');
  fs.mkdirSync(readingDir, { recursive: true });
  const now = new Date();
  const prevMonthDate = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth() - 1, 14, 20, 0, 0));
  const curMonthDate = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), Math.min(now.getUTCDate(), 28), 19, 30, 0));
  const ymOf = (d) => `${d.getUTCFullYear()}-${String(d.getUTCMonth() + 1).padStart(2, '0')}`;
  const prevIso = prevMonthDate.toISOString();
  const curIso = curMonthDate.toISOString();
  fs.writeFileSync(
    path.join(readingDir, `${ymOf(prevMonthDate)}.jsonl`),
    JSON.stringify({ id: 'rs-prev', book: work.id, chapter: ch1.id, start: prevIso, end: new Date(prevMonthDate.getTime() + 25 * 60000).toISOString(), kind: 'read', seconds: 1500, words: 420, paceWords: 420, paceSeconds: 1500, pages: 4, printed: false, from: 0, to: 420 }) + '\n',
  );
  fs.writeFileSync(
    path.join(readingDir, `${ymOf(curMonthDate)}.jsonl`),
    JSON.stringify({ id: 'rs-cur', book: work.id, chapter: '', start: curIso, end: new Date(curMonthDate.getTime() + 18 * 60000).toISOString(), kind: 'read', seconds: 1080, words: 310, paceWords: 310, paceSeconds: 1080, pages: 3, printed: false, from: 0, to: 310 }) + '\n',
  );

  // Initial state: left bar, Proof night, saved place in chapter 2, plus a stale raw lastAnswer gloss
  fs.writeFileSync(path.join(root, 'state.json'), JSON.stringify({
    nav: 'left',
    theme: 'proof',
    light: 'night',
    opens: 'library',
    'last.reader': ch2.id,
    ['place.' + work.id]: { textId: ch2.id, block: ch2.blocks[0].id, at: 0, book: 0.6 },
    lastAnswer: {
      id: 's-fathom',
      agent: 'claude',
      prompt: 'What does **fathom-deep** mean?',
      gloss: 'Here the word means a **fathom-deep** sounding',
      hash: `#reader/${ch1.id}`,
      target: b0.id,
      answeredAt: '2026-03-12T10:00:00.000Z',
    },
  }, null, 2));

  // Restart server so seeded marks, summons, reading sessions, and state.json load cleanly.
  await srv.close();
  srv = await startServer({ archiveDir: root, port: 0, host: '127.0.0.1' });
  const liveBase = `http://${srv.host}:${srv.port}`;

  browser = await launchBrowser();
  const ctx = await browser.newContext({ viewport: { width: 1920, height: 1080 }, reducedMotion: 'reduce' });
  await authenticateContext(ctx, { ...srv, baseUrl: liveBase, headers: { 'X-Alexandria-Token': srv.token } });
  const page = await ctx.newPage();
  page.setDefaultTimeout(15000);
  page.on('pageerror', (err) => errors.push(String(err)));

  await page.goto(`${liveBase}/ui/index.html?nohint&theme=proof&light=night&nav=left#library`, { waitUntil: 'load' });
  await page.waitForSelector('.page.library', { timeout: 15000 });

  await runner.check('Search opening screen shows Last answer cleanly without raw Markdown signs and opens/returns via Back', async () => {
    await mouseClick(page, page.locator('#to-search'));
    await page.waitForSelector('#finder:not([hidden]) .fi-hit', { timeout: 10000 });
    const hitText = (await page.locator('#finder .fi-hit').first().innerText()).trim();
    const titleText = (await page.locator('#finder .fi-title').innerText()).trim();
    const seeText = (await page.locator('#finder .fi-see').innerText()).trim();
    const strongCount = await page.locator('#finder .fi-see .fi-text strong').count();
    const emCount = await page.locator('#finder .fi-see .fi-text em').count();

    const seeParas = await page.evaluate(() => [...document.querySelectorAll('#finder .fi-see .fi-text')].map((el) => ({
      text: el.textContent.trim(),
      html: el.innerHTML,
    })));
    assert.equal(seeParas.length, 2, `Expected 2 aligned paragraphs (dropping image & rule): ${JSON.stringify(seeParas)}`);
    assert.ok(seeParas[0].html.includes('<strong>fathom-deep</strong>') && seeParas[0].html.includes('<em>sounding</em>'), `First visible paragraph shifted: ${JSON.stringify(seeParas[0])}`);
    assert.ok(seeParas[1].html.includes('<strong>neighbour</strong>'), `Second visible paragraph shifted: ${JSON.stringify(seeParas[1])}`);

    assert.ok(!RAW_RE.test(hitText), `Search hit leaked raw Markdown: ${hitText}`);
    assert.ok(!RAW_RE.test(titleText), `Search title leaked raw Markdown: ${titleText}`);
    assert.ok(!RAW_RE.test(seeText), `Search preview leaked raw Markdown: ${seeText}`);
    assert.ok(titleText.includes('fathom-deep'), `Expected readable fathom-deep in Search title: ${titleText}`);
    assert.ok(strongCount >= 1 && emCount >= 1, `Expected real <strong> and <em> in Search preview (got strong=${strongCount}, em=${emCount})`);

    // Mouse click Last answer -> opens Reader + Ask -> Back returns to #library
    await mouseClick(page, page.locator('#finder .fi-hit').first());
    await page.waitForFunction(() => location.hash.startsWith('#reader/'), null, { timeout: 10000 });
    await page.waitForSelector('.page.reader .blk', { timeout: 10000 });
    await nav.show(page);
    await mouseClick(page, page.locator('#back'));
    await page.waitForFunction(() => location.hash === '#library', null, { timeout: 10000 });
  });

  await runner.check('Reader margin gloss, tooltip, and left bar Notes/Questions show zero raw Markdown signs', async () => {
    await page.evaluate((id) => { location.hash = '#reader/' + id; }, ch1.id);
    await page.waitForSelector('.page.reader .blk', { timeout: 15000 });

    const glossText = await page.evaluate(() => {
      const gx = document.querySelector('.gloss .gx');
      const tip = document.querySelector('.gloss .gloss-toggle')?.getAttribute('title') || '';
      return { text: gx?.textContent || '', html: gx?.innerHTML || '', tip };
    });
    if (glossText.text) {
      assert.ok(!RAW_RE.test(glossText.text), `Margin gloss leaked raw Markdown: ${glossText.text}`);
      assert.ok(!RAW_RE.test(glossText.tip), `Margin tooltip leaked raw Markdown: ${glossText.tip}`);
    }

    // Open left bar if folded, check Notes and Questions tabs
    const folded = await page.evaluate(() => document.documentElement.dataset.railFolded === 'true');
    if (folded) {
      await mouseClick(page, page.locator('#rail-fold'));
      await page.waitForTimeout(150);
    }
    const notesTab = page.locator('#rail-here button, #rail-here [role="tab"]').filter({ hasText: /^Notes/ }).first();
    if (await notesTab.count()) {
      await mouseClick(page, notesTab);
      await page.waitForSelector('#rail-here .rh-note-txt', { timeout: 5000 });
      const noteTxt = (await page.locator('#rail-here .rh-note-txt').first().innerText()).trim();
      assert.ok(!RAW_RE.test(noteTxt), `Left bar note leaked raw Markdown: ${noteTxt}`);
    }
    const qTab = page.locator('#rail-here button, #rail-here [role="tab"]').filter({ hasText: /^Questions/ }).first();
    if (await qTab.count()) {
      await mouseClick(page, qTab);
      await page.waitForSelector('#rail-here .rh-q-ask', { timeout: 5000 });
      const qAsk = (await page.locator('#rail-here .rh-q-ask').first().innerText()).trim();
      const qAns = (await page.locator('#rail-here .rh-q-ans').first().innerText()).trim();
      assert.ok(!RAW_RE.test(qAsk), `Left bar question leaked raw Markdown: ${qAsk}`);
      assert.ok(!RAW_RE.test(qAns), `Left bar answer leaked raw Markdown: ${qAns}`);
    }
  });

  await runner.check('Book details page cleans Markdown and restores active tab after clicking a chapter and pressing Back', async () => {
    await page.evaluate((id) => { location.hash = `#library/${id}/details`; }, work.id);
    await page.waitForSelector('.page.details .bs-tab', { timeout: 15000 });

    const focusNote = await page.locator('.bs-focus-note').first().innerText().catch(() => '');
    const snipNote = await page.locator('.bs-snip-n').first().innerText().catch(() => '');
    assert.ok(!RAW_RE.test(focusNote), `Book details focus note leaked raw Markdown: ${focusNote}`);
    assert.ok(!RAW_RE.test(snipNote), `Book details list note leaked raw Markdown: ${snipNote}`);

    // Switch to Chapters tab, click chapter 2 -> Reader -> Back restores Chapters tab
    const chTab = page.locator('.bs-tab').filter({ hasText: /chapter/i }).first();
    await mouseClick(page, chTab);
    await page.waitForSelector('.bs-chap', { timeout: 5000 });
    await mouseClick(page, page.locator('.bs-chap').nth(1));
    await page.waitForFunction((id) => location.hash.startsWith('#reader/' + id), ch2.id, { timeout: 10000 });
    await nav.show(page);
    await mouseClick(page, page.locator('#back'));
    await page.waitForFunction((id) => location.hash === `#library/${id}/details`, work.id, { timeout: 10000 });
    await page.waitForSelector('.bs-tab.on', { timeout: 10000 });
    const activeTabText = (await page.locator('.bs-tab.on').innerText()).toLowerCase();
    assert.ok(activeTabText.includes('chapter'), `Expected Back to restore Chapters tab, got "${activeTabText}"`);
  });

  await runner.check('Studio dashboard cleans Open marks/plan Markdown and restores Part II after Back from a chapter', async () => {
    await page.evaluate(() => { location.hash = '#studio/ms-harbour/home'; });
    await page.waitForSelector('.page.studio-table .tb-write-btn', { timeout: 15000 });

    const openTexts = await page.locator('.tb-open-marks .tb-row-text').allInnerTexts();
    for (const t of openTexts) {
      assert.ok(!RAW_RE.test(t), `Studio dashboard Open row leaked raw Markdown: ${t}`);
    }

    // Click Part II if part tabs exist, then click Write and press Back
    const part2Btn = page.locator('.tb-part-tab').filter({ hasText: /Part II/i }).first();
    const hadPart2 = (await part2Btn.count()) > 0;
    if (hadPart2) {
      await mouseClick(page, part2Btn);
      await page.waitForSelector('.tb-part-tab.is-on', { timeout: 5000 });
    }
    await mouseClick(page, page.locator('.tb-write-btn').first());
    await page.waitForFunction(() => /^#studio\/ms-harbour\/\d+/.test(location.hash), null, { timeout: 15000 });
    await nav.show(page);
    await mouseClick(page, page.locator('#back'));
    await page.waitForFunction(() => location.hash === '#studio/ms-harbour/home', null, { timeout: 10000 });
    await page.waitForSelector('.page.studio-table .tb-write-btn', { timeout: 10000 });
    if (hadPart2) {
      await page.waitForSelector('.tb-part-tab.is-on', { timeout: 10000 });
      const part2StillOn = await page.locator('.tb-part-tab.is-on').filter({ hasText: /Part II/i }).count();
      assert.ok(part2StillOn > 0, 'Expected Back to Studio dashboard to restore Part II');
    }
  });

  await runner.check('Your reading has zero undefined hrefs, opens the book at saved place, and restores month on Back', async () => {
    await page.evaluate(() => { location.hash = '#your-reading'; });
    await page.waitForSelector('.yr-page .cd-hit', { timeout: 15000 });

    const badHrefs = await page.evaluate(() => [...document.querySelectorAll('.yr-page a[href]')].map((a) => a.getAttribute('href')).filter((h) => /undefined|null/.test(h || '')));
    assert.deepEqual(badHrefs, [], `Your reading rendered broken hrefs: ${JSON.stringify(badHrefs)}`);

    // Switch to previous month via ribbon, click a book/candle link, then press Back -> restores previous month
    const prevMonthBtn = page.locator('.cd-m-btn:not(.is-on):not(.is-silent)').first();
    if (await prevMonthBtn.count()) {
      const prevLabel = (await prevMonthBtn.innerText()).trim();
      await mouseClick(page, prevMonthBtn);
      await page.waitForFunction((lbl) => (document.querySelector('.cd-m-btn.is-on')?.textContent || '').trim() === lbl, prevLabel, { timeout: 8000 });
      await mouseClick(page, page.locator('.cd-book-title, .cd-book-hit, .cd-cap-book').first());
      await page.waitForFunction(() => location.hash.startsWith('#reader/'), null, { timeout: 10000 });
      await nav.show(page);
      await mouseClick(page, page.locator('#back'));
      await page.waitForFunction(() => location.hash === '#your-reading', null, { timeout: 10000 });
      await page.waitForSelector('.cd-m-btn.is-on', { timeout: 10000 });
      const restoredLabel = (await page.locator('.cd-m-btn.is-on').innerText()).trim();
      assert.equal(restoredLabel, prevLabel, `Expected Back to restore month "${prevLabel}", got "${restoredLabel}"`);
    }
  });

  await runner.check('Morning page cards open exact destination and Back returns cleanly to #morning', async () => {
    await page.evaluate(() => { location.hash = '#morning'; });
    await page.waitForSelector('.page.morning.is-set .mn-it', { timeout: 15000 });
    const allMorningText = await page.locator('.page.morning').innerText();
    assert.ok(!RAW_RE.test(allMorningText), `Morning page leaked raw Markdown: ${allMorningText}`);
    await mouseClick(page, page.locator('.page.morning .mn-it').first());
    await page.waitForFunction(() => location.hash !== '#morning', null, { timeout: 10000 });
    await nav.show(page);
    await mouseClick(page, page.locator('#back'));
    await page.waitForFunction(() => location.hash === '#morning', null, { timeout: 10000 });
  });

  await runner.check('Graph card cleans note Markdown and Open/Back returns cleanly to #graph', async () => {
    await page.evaluate(() => { location.hash = '#graph'; });
    await page.waitForSelector('.page.graph .gfoot', { timeout: 15000 });
    await page.waitForFunction(() => document.querySelector('#graph-host')?.dataset.state === 'ready', null, { timeout: 20000 });
    const gFind = page.locator('.gfoot .gfoot-find').first();
    await mouseClick(page, gFind);
    await gFind.fill('Dockside');
    const hit = page.locator('.gfoot-hits button').filter({ hasText: /Dockside/i }).first();
    await hit.waitFor({ timeout: 8000 });
    await mouseClick(page, hit);
    await page.waitForSelector('.gc:not([hidden]) .gc-head .main', { timeout: 8000 });
    const cardText = await page.locator('.gc').innerText();
    assert.ok(!RAW_RE.test(cardText), `Graph card leaked raw Markdown: ${cardText}`);
    await mouseClick(page, page.locator('.gc .gc-head .main'));
    await page.waitForFunction(() => location.hash !== '#graph', null, { timeout: 10000 });
    await nav.show(page);
    await mouseClick(page, page.locator('#back'));
    await page.waitForFunction(() => location.hash === '#graph', null, { timeout: 10000 });
  });

  await runner.check('No uncaught page errors', async () => {
    assert.deepEqual(errors, [], `Uncaught page errors: ${errors.join('; ')}`);
  });

  await ctx.close();
} finally {
  if (browser) await browser.close().catch(() => {});
  if (srv) await srv.close().catch(() => {});
  fs.rmSync(root, { recursive: true, force: true });
}

process.exit(runner.finish() ? 1 : 0);
