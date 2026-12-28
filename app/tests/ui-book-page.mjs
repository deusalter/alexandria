#!/usr/bin/env node
// One book on the table (#library/<id>/details): slips, page jumps, fewer words,
// list stability on hover, shared whole-book page numbers, 2,000 marks, RTL, scans,
// 1280x800, reduced motion, and full keyboard navigation.
import fs from 'node:fs/promises';
import path from 'node:path';
import { authenticateContext, startRealServer, launchBrowser, createRunner, createSampleEpub, importEpubApi, waitForCondition } from './ui-harness.mjs';

const runner = createRunner(), ok = (cond, msg) => { if (!cond) throw new Error(msg); };

const srv = await startRealServer();
const browser = await launchBrowser();
const pageErrors = [];

const makeChapters = (n, prefix) => Array.from({ length: n }, (_, i) => ({
  title: `Chapter ${i + 1}. ${prefix} ${i + 1}`,
  body: Array.from({ length: 6 }, (_, j) => `${prefix} chapter ${i + 1}, paragraph ${j + 1}. The sea kept its quiet measure across the winter horizon while the lantern burned low in the cabin.`),
}));

const { work: thick } = await importEpubApi(srv.baseUrl, createSampleEpub({ title: 'Deep Soundings', author: 'Clara Fenwick', year: '1891', chapters: makeChapters(12, 'Soundings') }), 'deep-soundings.epub');
const { work: thin } = await importEpubApi(srv.baseUrl, createSampleEpub({ title: 'Brief Essay', author: 'Arthur Bellamy', year: '1904', chapters: makeChapters(2, 'Brief') }), 'brief-essay.epub');
const { work: rtlWork } = await importEpubApi(srv.baseUrl, createSampleEpub({ title: 'رسالة في البحر', author: 'مؤلف قديم', year: '1180', chapters: makeChapters(4, 'فصل') }), 'rtl-book.epub');

// Configure thick (40 marks), thin (just brought in), rtlWork (RTL), and a scanned-only book
const patchMeta = async (id, patch) => {
  const p = path.join(srv.archiveDir, 'books', id, 'meta.json');
  const m = JSON.parse(await fs.readFile(p, 'utf8'));
  Object.assign(m, patch);
  await fs.writeFile(p, JSON.stringify(m, null, 2));
  return m;
};

const thickMeta = await patchMeta(thick.id, { status: 'reading', progress: 0.48, spineMm: 46, pages: 760, note: 'Read slowly by lamplight.', collections: ['Sea'], tags: ['craft'] });
await patchMeta(thin.id, { status: 'unread', progress: 0, spineMm: 11, pages: 120, acquired: new Date().toISOString().slice(0, 10) });
await patchMeta(rtlWork.id, { dir: 'rtl', status: 'reading', progress: 0.4, spineMm: 22 });

// Add 40 marks (16 with notes) to thick
const notesDir = path.join(srv.archiveDir, 'notes');
await fs.mkdir(notesDir, { recursive: true });
const thickTocs = thickMeta.toc.filter((t, i, arr) => i === arr.findIndex(x => x.textId === t.textId));
const forty = Array.from({ length: 40 }, (_, i) => {
  const ch = thickTocs[i % Math.min(8, thickTocs.length)];
  const hasNote = i % 2 === 0 && i < 32;
  return {
    id: `a-bp-${1000 + i}`,
    date: new Date(Date.parse('2026-12-01T20:00:00Z') + i * 3600000).toISOString(),
    kind: hasNote ? 'note' : 'highlight',
    workId: thick.id,
    textId: ch.textId,
    target: `${ch.textId}:${(i % 5) + 1}`,
    targetType: 'block',
    quote: `Quoted sentence ${i + 1} from ${ch.label}.`,
    start: 0,
    end: 24,
    note: hasNote ? `Reader note number ${i + 1}.` : '',
    motifs: [],
    links: [],
  };
});
await fs.writeFile(path.join(notesDir, `${thick.id}.jsonl`), forty.map(a => JSON.stringify(a)).join('\n') + '\n');

// Add 12 marks on RTL book
const rtlMeta = JSON.parse(await fs.readFile(path.join(srv.archiveDir, 'books', rtlWork.id, 'meta.json'), 'utf8'));
const rtlTocs = rtlMeta.toc.filter((t, i, arr) => i === arr.findIndex(x => x.textId === t.textId));
const rtlMarks = Array.from({ length: 12 }, (_, i) => ({
  id: `a-rtl-${i}`,
  date: '2026-12-10T18:00:00Z',
  kind: i % 2 === 0 ? 'note' : 'highlight',
  workId: rtlWork.id,
  textId: rtlTocs[i % rtlTocs.length].textId,
  target: `${rtlTocs[i % rtlTocs.length].textId}:1`,
  targetType: 'block',
  quote: `عبارة من الفصل ${i + 1}`,
  start: 0,
  end: 10,
  note: i % 2 === 0 ? `ملاحظة ${i + 1}` : '',
}));
await fs.writeFile(path.join(notesDir, `${rtlWork.id}.jsonl`), rtlMarks.map(a => JSON.stringify(a)).join('\n') + '\n');

// Add reading sessions for thick: chapter-relative offsets including three adjacent 1-minute sittings in the final chapter
const sessDir = path.join(srv.archiveDir, 'reading', 'sessions');
await fs.mkdir(sessDir, { recursive: true });
const lastCh = thickTocs[thickTocs.length - 1];
await fs.writeFile(path.join(sessDir, '2026-12.jsonl'), [
  { id: 'rs-1', book: thick.id, chapter: thickTocs[0].textId, start: '2026-12-17T20:10:00.000Z', end: '2026-12-17T20:58:00.000Z', kind: 'read', from: 0, to: 140, seconds: 2880, words: 140, pages: 1, printed: false, paceWords: 140, paceSeconds: 2880 },
  { id: 'rs-2', book: thick.id, chapter: thickTocs[2].textId, start: '2026-12-18T09:10:00.000Z', end: '2026-12-18T09:30:00.000Z', kind: 'read', from: 10, to: 120, seconds: 1200, words: 110, pages: 1, printed: false, paceWords: 110, paceSeconds: 1200 },
  { id: 'rs-3', book: thick.id, chapter: lastCh.textId, start: '2026-12-19T22:00:00.000Z', end: '2026-12-19T22:01:00.000Z', kind: 'read', from: 20, to: 40, seconds: 60, words: 20, pages: 1, printed: false, paceWords: 20, paceSeconds: 60 },
  { id: 'rs-4', book: thick.id, chapter: lastCh.textId, start: '2026-12-20T22:00:00.000Z', end: '2026-12-20T22:01:00.000Z', kind: 'read', from: 40, to: 60, seconds: 60, words: 20, pages: 1, printed: false, paceWords: 20, paceSeconds: 60 },
  { id: 'rs-5', book: thick.id, chapter: lastCh.textId, start: '2026-12-21T22:00:00.000Z', end: '2026-12-21T22:01:00.000Z', kind: 'read', from: 60, to: 80, seconds: 60, words: 20, pages: 1, printed: false, paceWords: 20, paceSeconds: 60 },
].map(s => JSON.stringify(s)).join('\n') + '\n');

const page = await browser.newPage({ viewport: { width: 1280, height: 800 } });
await authenticateContext(page.context(), srv);
page.setDefaultTimeout(10000);
page.on('pageerror', e => pageErrors.push(e.message));
const open = async (hash, theme = 'proof', light = 'night') => {
  await page.goto('about:blank');
  await page.goto(`${srv.baseUrl}/ui/index.html?theme=${theme}&light=${light}&nohint#${hash}`);
};

try {
  await runner.check('fewer words: one top button only, no Close, no Open at this note, Edit details at foot left', async () => {
    await open(`library/${thick.id}/details`);
    await page.waitForSelector('.page.book-sheet .bs-canvas');
    ok(await page.locator('.bs-head button, .bs-head a').count() === 1, 'top header must carry one button only');
    ok(await page.getByRole('button', { name: 'Close' }).count() === 0, 'Close button should not exist');
    ok(await page.getByText('Open at this note').count() === 0, 'Open at this note button should not exist');
    ok(await page.locator('.bs-under .bs-edit-btn').isVisible(), 'Edit details not at foot of left side');
    ok(await page.locator('.bs-focus-link').isVisible(), 'focused passage link missing');
    const pgSize = await page.locator('.bs-pg').first().evaluate(el => parseFloat(getComputedStyle(el).fontSize));
    ok(pgSize >= 13, `list page font size ${pgSize}px < 13px`);
    const alignOk = await page.evaluate(() => {
      const t = document.querySelector('.bs-title').getBoundingClientRect().left;
      const u = document.querySelector('.bs-under').getBoundingClientRect().left;
      return Math.abs(t - u) <= 2;
    });
    ok(alignOk, 'under-book words do not align to the title left edge');
    const trailingDot = await page.evaluate(() => [...document.querySelectorAll('.bs-meta-row')].some(el => /·\s*$/.test(el.innerText.trim())));
    ok(!trailingDot, 'meta row ends with an orphan middot');
    const halfCut = await page.evaluate(() => {
      const sc = document.querySelector('.bs-list');
      if (!sc || sc.scrollTop === 0) return false;
      const rows = [...sc.querySelectorAll('.bs-item')];
      return !rows.some(r => Math.abs(r.offsetTop - sc.scrollTop) <= 1);
    });
    ok(!halfCut, 'list auto-scrolled to a half-cut row at top edge');
    const overflow = await page.evaluate(() => document.documentElement.scrollWidth > window.innerWidth + 1);
    ok(!overflow, 'horizontal overflow at 1280x800');
  });

  await runner.check('clicking the focused passage opens that exact note in Reader, and clicking the pages opens Reader', async () => {
    await open(`library/${thick.id}/details`);
    await page.waitForSelector('.bs-focus-link');
    await page.locator('.bs-focus-link').click();
    await waitForCondition(() => page.url().includes('#reader/'), 'focused passage did not open Reader');
    ok(page.url().includes('?at=a-bp-'), 'did not jump to specific note: ' + page.url());

    await open(`library/${thick.id}/details`);
    await page.waitForSelector('.bs-canvas');
    const box = await page.locator('.bs-canvas').boundingBox();
    // Click inside the flat book's page block
    await page.mouse.click(box.x + box.width * 0.42, box.y + box.height * 0.74);
    await waitForCondition(() => page.url().includes('#reader/'), 'pressing pages did not open Reader');
  });

  await runner.check('list keeps its place when hovering slips on the book and never fights manual scrolling', async () => {
    await open(`library/${thick.id}/details`);
    await page.waitForSelector('.bs-list .bs-item');
    const list = page.locator('.bs-list');
    await list.evaluate(el => { el.scrollTop = 0; });
    const firstRow = list.locator('.bs-item').first();
    // Hover a slip whose row is already in sight via keyboard/book canvas -> scrollTop stays 0
    await page.locator('.bs-canvas-wrap').focus();
    await page.keyboard.press('Home');
    await page.keyboard.press('ArrowDown');
    ok(await list.evaluate(el => el.scrollTop) === 0, 'list scrolled even though active row was already in sight');
    // Simulate manual user scroll: hover must not yank scrollTop away
    await list.hover();
    await page.mouse.wheel(0, 260);
    await page.waitForTimeout(120);
    const scrolled = await list.evaluate(el => el.scrollTop);
    ok(scrolled > 0, 'list did not scroll manually');
    const box = await page.locator('.bs-canvas').boundingBox();
    await page.mouse.move(box.x + box.width * 0.85, box.y + box.height * 0.74);
    await page.waitForTimeout(80);
    ok(Math.abs((await list.evaluate(el => el.scrollTop)) - scrolled) < 2, 'hover yanked user scroll');
  });

  await runner.check('uses the same cached whole-book page counts as Reader (ax.bookpages.v1.<workId>)', async () => {
    const fakeCounts = thickTocs.map((_, i) => 10 + i);
    const expectedTotal = fakeCounts.reduce((a, b) => a + b, 0);
    await page.evaluate(([id, counts]) => {
      localStorage.setItem('ax.bookpages.v1.' + id, JSON.stringify({ order: ['test-sig'], map: { 'test-sig': counts } }));
    }, [thick.id, fakeCounts]);
    await open(`library/${thick.id}/details`);
    await page.waitForSelector('.bs-facts');
    const facts = await page.locator('.bs-facts').innerText();
    ok(facts.includes(`${expectedTotal} pages`) && !facts.includes(`~${expectedTotal}`), `expected exact ${expectedTotal} pages, got: ${facts}`);
  });

  await runner.check('a book of 2,000 marks mounts cleanly with virtualized list and keyboard navigation', async () => {
    const many = Array.from({ length: 2000 }, (_, i) => {
      const ch = thickTocs[i % thickTocs.length];
      return {
        id: `a-many-${i}`,
        date: '2026-12-20T18:00:00Z',
        kind: i % 5 === 0 ? 'note' : 'highlight',
        workId: thick.id,
        textId: ch.textId,
        target: `${ch.textId}:${(i % 6) + 1}`,
        targetType: 'block',
        quote: `Mark ${i + 1} in ${ch.label}.`,
        start: 0,
        end: 15,
        note: i % 5 === 0 ? `Note ${i + 1}` : '',
      };
    });
    await fs.writeFile(path.join(notesDir, `${thick.id}.jsonl`), many.map(a => JSON.stringify(a)).join('\n') + '\n');
    await open(`library/${thick.id}/details`);
    await page.waitForSelector('.bs-tabs');
    ok((await page.locator('.bs-tabs').innerText()).includes('2,000 marks'), '2,000 marks count missing');
    const domRows = await page.locator('.bs-list .bs-item').count();
    ok(domRows > 5 && domRows < 80, `expected virtualized row count, got ${domRows}`);
    await page.locator('.bs-canvas-wrap').focus();
    await page.keyboard.press('Home');
    await page.keyboard.press('ArrowDown');
    ok(await page.locator('.bs-focus-quote').isVisible(), 'keyboard stepping failed at 2,000 marks');
    // Tabbing through virtualized rows keeps keyboard focus on the next link (never drops to body)
    await page.locator('.bs-list .bs-item').first().focus();
    await page.keyboard.press('Tab');
    ok(await page.evaluate(() => document.activeElement?.classList.contains('bs-item')), 'Tab in 2,000-mark list lost focus');
  });

  await runner.check('200 short paragraphs marked evenly distribute across all pages instead of piling on the last page', async () => {
    const shortBody = Array.from({ length: 200 }, (_, i) => `Short paragraph ${String(i + 1).padStart(3, '0')}: the lantern swings softly in the dark wind across the cold deck tonight.`);
    const { work: dense } = await importEpubApi(srv.baseUrl, createSampleEpub({ title: 'Short Lines', author: 'A. Poet', year: '1901', chapters: [{ title: 'Chapter 1', body: shortBody }] }), 'short-lines.epub');
    const dm = JSON.parse(await fs.readFile(path.join(srv.archiveDir, 'books', dense.id, 'meta.json'), 'utf8'));
    const chId = dm.toc[0].textId;
    const marks = Array.from({ length: 200 }, (_, i) => ({
      id: `a-sl-${i}`,
      date: '2026-12-21T18:00:00Z',
      kind: 'highlight',
      workId: dense.id,
      textId: chId,
      target: `${chId}:${i + 1}`,
      targetType: 'block',
      quote: shortBody[i].slice(0, 40),
      start: 0,
      end: 40,
      note: '',
    }));
    await fs.writeFile(path.join(notesDir, `${dense.id}.jsonl`), marks.map(a => JSON.stringify(a)).join('\n') + '\n');
    await open(`library/${dense.id}/details`);
    await page.waitForSelector('.bs-list .bs-item');
    await waitForCondition(async () => {
      const pgs = await page.locator('.bs-list .bs-pg').evaluateAll(els => els.map(e => parseInt(e.textContent.replace(/\D/g, ''), 10)));
      const mid = pgs[Math.floor(pgs.length / 2)];
      const max = Math.max(...pgs);
      return max >= 8 && mid >= 4 && mid <= max - 3;
    }, 'short-paragraph marks piled onto the final page');
  });

  await runner.check('RTL book, book with no marks (just brought in), scanned book without words, and reduced motion', async () => {
    // RTL
    await open(`library/${rtlWork.id}/details`, 'mordant', 'day');
    await page.waitForSelector('.page.book-sheet[data-dir=rtl]');
    ok(!(await page.evaluate(() => document.documentElement.scrollWidth > window.innerWidth + 1)), 'RTL overflow');

    // Newly brought in (no marks)
    await open(`library/${thin.id}/details`, 'legenda', 'night');
    await page.waitForSelector('.bs-opening-p');
    ok((await page.locator('.bs-facts').innerText()).includes('Added today'), 'Added today missing on fresh book');

    // Scanned book without words
    await patchMeta(thin.id, { scanned: true, machineReading: false, pages: 148 });
    await open(`library/${thin.id}/details`, 'proof', 'night');
    await page.waitForSelector('.bs-facts');
    ok((await page.locator('.bs-facts').innerText()).includes('Pictures only'), 'Pictures only missing on scan');
    ok((await page.locator('.bs-facts').innerText()).includes('148 pages'), 'scan page count missing');

    // Reduced motion
    await page.emulateMedia({ reducedMotion: 'reduce' });
    await open(`library/${rtlWork.id}/details`, 'proof', 'night');
    await page.waitForSelector('.page.book-sheet .bs-canvas');
    ok(await page.evaluate(() => getComputedStyle(document.querySelector('.bs-focus-link')).transitionDuration === '0s'), 'transition not disabled in reduced motion');
  });

  await runner.check('hovering & arrowing through sitting bands (including late-chapter adjacent 1-minute sittings) shows chapter-accurate pages, opens the right chapter, and keeps note swatches & bare books clean', async () => {
    await open(`library/${thick.id}/details`, 'proof', 'night');
    await page.waitForSelector('.bs-canvas');
    await page.waitForTimeout(450);
    const box = await page.locator('.bs-canvas').boundingBox();
    // Sweep vertically pixel-by-pixel inside the lying book to confirm all three adjacent 1-minute sittings in the last chapter are individually reachable by pointer
    const pointerSeen = new Set();
    for (let y = Math.round(box.y + box.height * 0.56); y <= Math.round(box.y + box.height * 0.90); y += 2) {
      await page.mouse.move(box.x + box.width * 0.42, y);
      const lbl = (await page.locator('.bs-canvas-wrap').getAttribute('data-band-label')) || '';
      if (lbl) pointerSeen.add(lbl);
    }
    const allPointer = [...pointerSeen];
    ok(allPointer.some(s => /\d{1,2}\s+[A-Z][a-z]{2}\s+·\s+\d+\s+min\s+·\s+p\.\s+\d+/.test(s)), `unexpected band readouts: ${allPointer.join(' | ')}`);
    for (const day of ['19 Dec', '20 Dec', '21 Dec']) {
      ok(allPointer.some(s => s.includes(day) && /1\s+min/.test(s)), `adjacent 1-minute sitting ${day} not reachable by pointer: ${allPointer.join(' | ')}`);
    }
    // Keyboard arrows step through every sitting band (including late-chapter sittings), speak it in liveStatus, and Enter opens that exact late chapter
    await page.locator('.bs-canvas-wrap').focus();
    let lateLabel = '';
    for (let i = 0; i < 6; i++) {
      await page.keyboard.press('ArrowRight');
      const spoken = (await page.locator('.bs-sr').textContent()) || '';
      if (spoken.includes('21 Dec')) { lateLabel = spoken; break; }
    }
    const latePageMatch = /p\.\s+(\d+)/.exec(lateLabel);
    ok(latePageMatch && Number(latePageMatch[1]) >= 100, `late-chapter sitting mapped to wrong page: "${lateLabel}"`);
    await page.keyboard.press('Enter');
    await waitForCondition(() => page.url().includes(`#reader/${lastCh.textId}`), `Enter on late-chapter sitting opened wrong chapter: ${page.url()}`);

    // Click the standing cover above the lying book -> opens Reader
    await open(`library/${thick.id}/details`, 'proof', 'night');
    await page.waitForSelector('.bs-canvas');
    const box2 = await page.locator('.bs-canvas').boundingBox();
    await page.mouse.click(box2.x + box2.width * 0.44, box2.y + box2.height * 0.22);
    await waitForCondition(() => page.url().includes('#reader/'), 'clicking standing cover did not open Reader');

    // Note swatches in Glossa & Lucubration match highlight swatch size and never collapse via .note collision
    for (const [th, lt] of [['glossa', 'day'], ['lucubration', 'night']]) {
      await open(`library/${thick.id}/details`, th, lt);
      await page.waitForSelector('.bs-dot.is-note');
      const dims = await page.evaluate(() => {
        const hl = document.querySelector('.bs-dot:not(.is-note)')?.getBoundingClientRect();
        const nt = document.querySelector('.bs-dot.is-note')?.getBoundingClientRect();
        return { hlW: hl?.width || 0, hlH: hl?.height || 0, ntW: nt?.width || 0, ntH: nt?.height || 0 };
      });
      ok(dims.ntW >= 3 && Math.abs(dims.ntW - dims.hlW) <= 1 && Math.abs(dims.ntH - dims.hlH) <= 1, `${th} note swatch mismatch: ${JSON.stringify(dims)}`);
    }

    // Book without pages, marks, or sittings (just added) shows no invented "~1 page" or "Page 1"
    const bareId = 'w-bare-just-added';
    await fs.mkdir(path.join(srv.archiveDir, 'books', bareId), { recursive: true });
    await fs.writeFile(path.join(srv.archiveDir, 'books', bareId, 'meta.json'), JSON.stringify({
      id: bareId,
      title: 'Unbound Notebook',
      author: 'S. Mercer',
      year: '2026',
      status: 'unread',
      progress: 0,
      pages: 0,
      toc: [],
      anchorTexts: [],
      acquired: new Date().toISOString().slice(0, 10),
    }, null, 2));
    await open(`library/${bareId}/details`, 'proof', 'night');
    await page.waitForSelector('.page.book-sheet .bs-canvas');
    const bareText = await page.locator('.page.book-sheet').innerText();
    ok(!bareText.includes('~1 page') && !bareText.includes('Page 1'), `bare book invented pages: ${bareText}`);
    ok(bareText.includes('Added today'), `bare book missing Added today: ${bareText}`);
    ok((await page.locator('.bs-head .primary').innerText()).trim() === 'Open', 'bare book with 0 chapters should say Open');
  });

  await runner.check('openLabel says Read on first paint with lean chapterCount even when anchorTexts is empty', async () => {
    const labels = await page.evaluate(async () => {
      const { openLabel } = await import('/ui/js/router.js');
      return {
        lean: openLabel({ id: 'w-lean-test', title: 'Lean Book', chapterCount: 12, anchorTexts: [], status: 'unread', progress: 0 }),
        bare: openLabel({ id: 'w-bare-test', title: 'Bare Book', chapterCount: 0, anchorTexts: [], status: 'unread', progress: 0 }),
      };
    });
    ok(labels.lean === 'Read', `expected Read for lean work with chapterCount > 0, got ${labels.lean}`);
    ok(labels.bare === 'Open', `expected Open for work with 0 chapters, got ${labels.bare}`);
  });

  await runner.check('from the Reader, one press on the book name opens the book page, and Back or Escape returns to the exact line you were reading', async () => {
    // Create a tall chapter so scrolling reaches a middle paragraph distinctly below the top
    const tallBody = Array.from({ length: 36 }, (_, i) => `Paragraph ${i + 1}: The lantern swung above the oak table while the tide turned along the stone quay and the harbour bell struck twice in the cold air.`);
    const { work: readerBook } = await importEpubApi(srv.baseUrl, createSampleEpub({
      title: 'Harbour Watch',
      author: 'M. Halstead',
      year: '1912',
      chapters: [
        { title: 'Chapter 1. The Quay', body: tallBody },
        { title: 'Chapter 2. The Bell', body: tallBody },
      ],
    }), 'harbour-watch.epub');
    const rMeta = JSON.parse(await fs.readFile(path.join(srv.archiveDir, 'books', readerBook.id, 'meta.json'), 'utf8'));
    const rChs = rMeta.toc.filter((t, i, arr) => i === arr.findIndex(x => x.textId === t.textId));
    const ch1 = rChs[0].textId;
    const ch2 = rChs[1].textId;

    // 1. Mid-chapter in chapter 2: click the book name in the Reader foot -> book page -> Back -> exact paragraph
    await open(`reader/${ch2}`, 'proof', 'night');
    await page.waitForSelector('.page.reader .blk');
    await page.waitForFunction(id => AX.state.page?.id === id, ch2);
    await page.waitForSelector('.read-foot .read-book');
    await page.locator('.page-run').evaluate(el => { el.scrollTop += 950; });
    await page.waitForFunction(() => Boolean(AX.state.page?.flow?.place?.()?.block));
    await page.waitForTimeout(320);
    const spot = await page.evaluate(() => AX.state.page.flow.place());
    ok(spot && spot.textId === ch2 && spot.block && !spot.block.endsWith(':1'), `did not scroll into middle of chapter: ${JSON.stringify(spot)}`);

    await page.locator('.read-foot .read-book').click();
    await page.waitForSelector('.page.book-sheet .bs-title');
    ok(page.url().includes(`#library/${readerBook.id}/details`), `expected book page, got ${page.url()}`);
    ok((await page.locator('.bs-title').innerText()).includes('Harbour Watch'), 'wrong book page opened');

    await page.locator('#back').click();
    await page.waitForFunction(({ textId, block }) => {
      const p = AX.state.page?.flow?.place?.();
      return Boolean(p && p.textId === textId && p.block === block);
    }, { textId: spot.textId, block: spot.block }, { timeout: 10000 });

    // 2. Opening page book title link -> book page -> Escape -> back to Reader chapter 1
    await open(`reader/${ch1}`, 'mordant', 'day');
    await page.waitForSelector('.book .book-title-link');
    await page.locator('.book .book-title-link').click();
    await page.waitForSelector('.page.book-sheet .bs-title');
    ok(page.url().includes(`#library/${readerBook.id}/details`), `title click did not open book page: ${page.url()}`);
    await page.keyboard.press('Escape');
    await waitForCondition(() => page.url().includes(`#reader/${ch1}`), `Escape did not return to Reader: ${page.url()}`);
  });

  await runner.check('zero uncaught page errors', () => ok(!pageErrors.length, pageErrors.join(' | ')));
} finally {
  await browser.close();
  await srv.stop();
}
process.exit(runner.finish() ? 1 : 0);
