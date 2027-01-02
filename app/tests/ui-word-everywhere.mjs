// Every place a word can be looked up: Reader footnotes, margin notes, Reader agent glosses, Ask answers,
// Studio Beside, the Words page, and one-leaf-at-a-time mutual exclusion.
import fs from 'node:fs';
import path from 'node:path';
import { openReader, equal, ok, select } from './helpers/reader.mjs';

const t = await openReader(['w-moby-dick']);
const { check } = t.runner;

// Seed a small book with a right-margin footnote containing a distinctive word.
{
  const dir = path.join(t.dir, 'books', 'w-noted');
  fs.mkdirSync(path.join(dir, 'text'), { recursive: true });
  fs.writeFileSync(path.join(dir, 'meta.json'), JSON.stringify({
    id: 'w-noted', title: 'Noted Essays', author: 'Clara Fenwick', language: 'English', year: 1890,
  }));
  fs.writeFileSync(path.join(dir, 'text', '001.json'), JSON.stringify({
    id: 't-noted-1',
    workId: 'w-noted',
    title: 'Chapter 1',
    blocks: [
      { id: 't-noted-1:1', kind: 'p', text: 'A calm harbour waits at the edge of the page.', refs: [{ at: 14, id: 'fn-1', mark: '1' }] },
      { id: 't-noted-1:2', kind: 'p', text: 'The second paragraph continues quietly along the coast.' },
    ],
    footnotes: [
      { id: 'fn-1', block: 't-noted-1:1', mark: '1', paragraphs: ['An archaic anchorage, often insular in calm weather.'] },
    ],
  }));
}

// Seed a manuscript for Studio Beside with Moby-Dick open beside it.
{
  const msDir = path.join(t.dir, 'manuscripts', 'ms-draft');
  fs.mkdirSync(path.join(msDir, 'chapters'), { recursive: true });
  fs.writeFileSync(path.join(msDir, 'manuscript.json'), JSON.stringify({
    id: 'ms-draft',
    title: 'Sea Notes',
    kind: 'essay',
    created: '2026-12-01T10:00:00.000Z',
    updated: '2026-12-01T10:00:00.000Z',
    beside: { work: 'w-moby-dick' },
  }));
  fs.writeFileSync(path.join(msDir, 'chapters', '01.md'), '# Sea Notes\n\nSome reflections on Ishmael and the harbour.\n');
}

// Seed a completed agent conversation on t-moby-dick-1:2 so Reader shows a .gloss and Ask shows .dl-body.
{
  const sumDir = path.join(t.dir, 'summons');
  fs.mkdirSync(sumDir, { recursive: true });
  fs.writeFileSync(path.join(sumDir, 'sum-gloss.json'), JSON.stringify({
    id: 'sum-gloss',
    title: 'On insular cities',
    created: '2026-12-10T10:00:00.000Z',
    updated: '2026-12-10T10:01:00.000Z',
    anchor: {
      workId: 'w-moby-dick',
      textId: 't-moby-dick-1',
      blockId: 't-moby-dick-1:2',
      start: 0,
      end: 25,
      quote: 'There now is your insular',
    },
    turns: [
      { id: 't1', by: 'you', text: 'Why this image?', at: '2026-12-10T10:00:00.000Z' },
      { id: 't2', by: 'claude', status: 'done', text: 'Melville paints Manhattan as a maritime archipelago ringed with wharves, hinting at Fedallah and the white whale.', at: '2026-12-10T10:01:00.000Z' },
    ],
  }));
}

// Seed saved words for the Words page check.
{
  const wordsDir = path.join(t.dir, 'memory', 'yours');
  fs.mkdirSync(wordsDir, { recursive: true });
  fs.writeFileSync(path.join(wordsDir, 'words.jsonl'), [
    JSON.stringify({ id: 'w-ev-1', word: 'victual', met: 'victual', quote: 'He brought the victual aboard the ship.', workId: 'w-moby-dick', textId: 't-moby-dick-1', target: 't-moby-dick-1:2', start: 0, end: 7, title: 'Moby-Dick', date: '2026-12-12T10:00:00.000Z' }),
    JSON.stringify({ id: 'w-ev-2', word: 'bark', met: 'bark', quote: 'Peeling birch bark beside the stream.', workId: 'w-moby-dick', textId: 't-moby-dick-1', target: 't-moby-dick-1:2', start: 14, end: 18, title: 'Moby-Dick', date: '2026-12-11T10:00:00.000Z' }),
    JSON.stringify({ id: 'w-ev-3', word: 'lead', met: 'lead', quote: 'They dropped a heavy lead weight to measure the shoal.', workId: 'w-moby-dick', textId: 't-moby-dick-1', target: 't-moby-dick-1:2', start: 21, end: 25, title: 'Moby-Dick', date: '2026-12-10T10:00:00.000Z' }),
    JSON.stringify({ id: 'w-ev-4', word: 'insular', met: 'insular', quote: 'There now is your insular city of the Manhattoes.', workId: 'w-moby-dick', textId: 't-moby-dick-1', target: 't-moby-dick-1:2', start: 18, end: 25, title: 'Moby-Dick', date: '2026-12-09T10:00:00.000Z' }),
  ].join('\n') + '\n');
}

// Restart server so seeded books, manuscript, summons, and words are indexed cleanly.
await t.restart();

const leaf = '.word-leaf:not([hidden])';

/** Selects a word inside the first matching element's text nodes (ignoring soft hyphens). */
const selectText = (p, selector, word) => p.evaluate(([sel, w]) => {
  const root = document.querySelector(sel);
  if (!root) throw new Error('missing element: ' + sel);
  const walker = document.createTreeWalker(root, NodeFilter.SHOW_TEXT);
  let node;
  while ((node = walker.nextNode())) {
    const raw = node.data;
    const clean = raw.replace(/\u00ad/g, '');
    const idx = clean.indexOf(w);
    if (idx >= 0) {
      let seen = 0, domStart = -1, domEnd = raw.length;
      for (let i = 0; i < raw.length; i++) {
        if (raw[i] === '\u00ad') continue;
        if (seen === idx) domStart = i;
        seen++;
        if (seen === idx + w.length) { domEnd = i + 1; break; }
      }
      const r = document.createRange();
      r.setStart(node, domStart);
      r.setEnd(node, domEnd);
      const s = getSelection();
      s.removeAllRanges();
      s.addRange(r);
      return true;
    }
  }
  throw new Error(`word "${w}" not found in ${sel}`);
}, [selector, word]);

const checkLeafBox = (p, withinSelector = null) => p.evaluate(async (within) => {
  const el = document.querySelector('.word-leaf:not([hidden])');
  if (!el) return null;
  await Promise.allSettled((el.getAnimations?.() || []).map((a) => a.finished));
  const r = el.getBoundingClientRect();
  const shut = el.querySelector('.lf-close').getBoundingClientRect();
  const cs = getComputedStyle(el);
  const box = within ? document.querySelector(within)?.getBoundingClientRect() : null;
  return {
    inViewport: r.left >= 0 && r.right <= innerWidth + 1 && r.top >= 0 && r.bottom <= innerHeight + 1,
    inBox: !box || (r.left >= box.left - 1 && r.right <= box.right + 1),
    shutOk: shut.width >= 28 && shut.height >= 28,
    dur: cs.transitionDuration,
    head: el.querySelector('.lw-head')?.textContent || '',
  };
}, withinSelector);

try {
  await check('a word in a right-margin footnote opens calmly inside the viewport and closes by ×, Esc and press beside', async () => {
    const p = await t.page('#reader/t-noted-1', { w: 1280, h: 800, reduced: false });
    await p.waitForSelector('.fnote');
    await selectText(p, '.fnote', 'insular');
    await p.waitForSelector('.selbar:not([hidden]) button:text-is("Look up")');
    await p.click('.selbar button:text-is("Look up")');
    await p.waitForSelector(`${leaf} .lw-entry`);

    const box = await checkLeafBox(p);
    ok(box.inViewport, 'footnote leaf stays inside viewport: ' + JSON.stringify(box));
    ok(box.shutOk, 'close button is visible');
    ok(box.dur.includes('0.16s'), 'soft ~160ms animation when motion allowed: ' + box.dur);
    ok(box.head.startsWith('insular'), 'correct head: ' + box.head);

    // Esc closes and returns focus to the footnote.
    await p.keyboard.press('Escape');
    equal(await p.locator(leaf).count(), 0);
    ok(await p.evaluate(() => !!document.activeElement?.closest('.fnote')), 'Esc returns focus to the footnote');

    // Reopen via W key, close by ×, then reopen and close by press beside.
    await selectText(p, '.fnote', 'anchorage');
    await p.keyboard.press('w');
    await p.waitForSelector(`${leaf} .lw-entry`);
    await p.click(`${leaf} .lf-close`);
    equal(await p.locator(leaf).count(), 0);
    ok(await p.evaluate(() => !!document.activeElement?.closest('.fnote')), '× returns focus to the footnote');

    await selectText(p, '.fnote', 'insular');
    await p.keyboard.press('w');
    await p.waitForSelector(`${leaf} .lw-entry`);
    await p.mouse.click(24, 180);
    equal(await p.locator(leaf).count(), 0, 'press beside closes footnote leaf');
  });

  await check('a word in a right-margin note looks up with Alt+W and returns focus to the note', async () => {
    const p = await t.page('#reader/t-noted-1', { w: 1280, h: 800 });
    await select(p, 't-noted-1:2', 'quietly');
    await p.click('.selbar button:text-is("Note")');
    await p.waitForSelector('.note .nt');
    await p.keyboard.type('A pelagic harbour note.');
    await selectText(p, '.note .nt', 'pelagic');
    await p.keyboard.press('Alt+w');
    await p.waitForSelector(`${leaf} .lw-entry`);

    const box = await checkLeafBox(p);
    ok(box.inViewport, 'margin note leaf stays inside viewport: ' + JSON.stringify(box));
    ok(box.head.startsWith('pelagic'), 'looked up word from note: ' + box.head);
    equal(box.dur, '0s', 'instant under reduced motion: ' + box.dur);

    await p.keyboard.press('Escape');
    equal(await p.locator(leaf).count(), 0);
    ok(await p.evaluate(() => document.activeElement?.classList.contains('nt')), 'Esc returns focus into the margin note');
  });

  await check('a word in a Reader agent gloss and in an Ask dialogue answer looks up cleanly without closing Ask', async () => {
    const p = await t.page('#reader/t-moby-dick-1', { w: 1280, h: 800 });
    await p.waitForSelector('.gloss');
    await selectText(p, '.gloss', 'archipelago');
    await p.waitForSelector('.selbar:not([hidden]) button:text-is("Look up")');
    await p.click('.selbar button:text-is("Look up")');
    await p.waitForSelector(`${leaf} .lw-entry`);
    const glossBox = await checkLeafBox(p);
    ok(glossBox.inViewport && glossBox.head.startsWith('archipelago'), 'gloss lookup works: ' + JSON.stringify(glossBox));
    await p.keyboard.press('Escape');
    equal(await p.locator(leaf).count(), 0);
    ok(await p.evaluate(() => !!document.activeElement?.closest('.gloss')), 'focus returns to the gloss');

    // Open the Ask dialogue from the gloss and look up a word inside .ans-body.
    await p.click('.gloss .gloss-toggle');
    await p.waitForSelector('.dlg .ans-body');
    await selectText(p, '.dlg .ans-body', 'maritime');
    await p.waitForSelector('.dl-selbar:not([hidden]) button:text-is("Look up")');
    await p.click('.dl-selbar button:text-is("Look up")');
    await p.waitForSelector(`${leaf} .lw-entry`);
    const dlgBox = await checkLeafBox(p);
    ok(dlgBox.inViewport && dlgBox.head.startsWith('maritime'), 'Ask answer lookup works: ' + JSON.stringify(dlgBox));

    // Escape closes ONLY the word leaf and keeps the Ask dialogue open.
    await p.keyboard.press('Escape');
    equal(await p.locator(leaf).count(), 0, 'word leaf closed');
    equal(await p.locator('.dlg').count(), 1, 'Ask dialogue stayed open');
    ok(await p.evaluate(() => !!document.activeElement?.closest('.ans-body')), 'focus returned to the agent answer');

    // Spoiler-free Elsewhere in Ask dialogue on Chapter 1: "whale" never reveals later chapters of Moby-Dick.
    await selectText(p, '.dlg .ans-body', 'whale');
    await p.waitForSelector('.dl-selbar:not([hidden]) button:text-is("Look up")');
    await p.click('.dl-selbar button:text-is("Look up")');
    await p.waitForSelector(`${leaf} .lw-entry`);
    if (await p.locator(`${leaf} .lw-more`).count()) {
      await p.click(`${leaf} .lw-more`);
      await p.waitForFunction(() => document.querySelector('.word-leaf .lw-more')?.textContent === 'Less');
    }
    const whaleWhere = await p.locator(`${leaf} .lw-where`).allTextContents();
    equal(whaleWhere.some((w) => /Chapter (?:[2-9]|[1-9]\d+)\b/.test(w)), false, 'Ask answer whale lookup never spoils later chapters: ' + JSON.stringify(whaleWhere));
    await p.keyboard.press('Escape');

    // A character name that comes later ("Fedallah") inside an Ask answer on Chapter 1 shows "Not met yet." and no later passages.
    await selectText(p, '.dlg .ans-body', 'Fedallah');
    await p.waitForSelector('.dl-selbar:not([hidden]) button:text-is("Look up")');
    await p.click('.dl-selbar button:text-is("Look up")');
    await p.waitForSelector(`${leaf} .lw-none`);
    const fedallahText = await p.locator(`${leaf} .lf-body`).textContent();
    ok(fedallahText.includes('Not met yet'), 'Fedallah in Chapter 1 Ask answer says Not met yet: ' + fedallahText);
    equal((await p.locator(`${leaf} .lw-where`).allTextContents()).some((w) => /Moby-Dick/.test(w)), false, 'Fedallah reveals no later Moby-Dick passages');
    await p.keyboard.press('Escape');

    // On facing pages (1920x1080) where Ask sits in a leaf (.dl-leaf), Escape closes ONLY the word leaf and returns focus to .ans-body.
    const pf = await t.page('#reader/t-moby-dick-1', { w: 1920, h: 1080 });
    if (!(await pf.locator('.book.turned.spread').count())) await pf.click('.read-foot button:text-is("Pages")');
    await pf.waitForSelector('.book.turned.spread');
    await pf.waitForSelector('.gloss .gloss-toggle');
    await pf.click('.gloss .gloss-toggle');
    await pf.waitForSelector('.dlg .ans-body');
    await selectText(pf, '.dlg .ans-body', 'maritime');
    await pf.waitForSelector('.dl-selbar:not([hidden]) button:text-is("Look up")');
    await pf.click('.dl-selbar button:text-is("Look up")');
    await pf.waitForSelector(`${leaf} .lw-entry`);
    await pf.keyboard.press('Escape');
    equal(await pf.locator(leaf).count(), 0, 'facing-pages Ask word leaf closed');
    equal(await pf.locator('.dlg .ans-body').count(), 1, 'facing-pages Ask dialogue stayed open');
    ok(await pf.evaluate(() => !!document.activeElement?.closest('.ans-body')), 'facing-pages Ask Escape returned focus to .ans-body');
    await pf.close();
  });

  await check('Studio Beside looks up a word inside the right-hand pane and Escape keeps Beside open', async () => {
    const p = await t.page('#studio/ms-draft', { w: 1280, h: 800, ready: '.desk-host', reduced: false });
    if (!(await p.locator('.desk-beside:not([hidden])').count())) await p.keyboard.press('Alt+b');
    await p.waitForSelector('.desk-beside:not([hidden]) .book .blk');
    await select(p, 't-moby-dick-1:2', 'insular');
    await p.waitForSelector('.desk-beside .selbar:not([hidden])');
    const lookBtn = p.locator('.desk-beside .selbar button:text-is("Look up")');
    if (!(await lookBtn.isVisible())) await p.click('.desk-beside .selbar .sel-more');
    await lookBtn.click();
    await p.waitForSelector(`${leaf} .lw-entry`);

    const box = await checkLeafBox(p, '.desk-beside');
    ok(box.inViewport, 'Beside word leaf stays inside viewport: ' + JSON.stringify(box));
    ok(box.inBox, 'Beside word leaf stays inside the right-hand Beside pane: ' + JSON.stringify(box));
    ok(box.shutOk, 'close button visible in Beside');
    ok(box.dur.includes('0.16s'), 'soft animation in Beside: ' + box.dur);

    // Escape closes ONLY the word leaf, leaving Studio Beside open and returning focus to the Beside book.
    await p.keyboard.press('Escape');
    equal(await p.locator(leaf).count(), 0, 'word leaf closed');
    equal(await p.locator('.desk-beside:not([hidden])').count(), 1, 'Studio Beside stayed open');
    ok(await p.evaluate(() => !!document.activeElement?.closest('.desk-beside .column')), 'focus returned to the Beside book');

    // Reopen and close via press beside (on the manuscript side).
    await select(p, 't-moby-dick-1:2', 'wharves');
    await p.keyboard.press('w');
    await p.waitForSelector(`${leaf} .lw-entry`);
    await p.mouse.click(120, 260);
    equal(await p.locator(leaf).count(), 0, 'press beside closes Beside word leaf');
  });

  await check('the Words page shows plain pronunciation, closes by ×, Esc and press beside, and respects reduced motion', async () => {
    const p = await t.page('#human-memory/words', { w: 1280, h: 800, ready: '.wd-word', reduced: false });
    const victual = p.locator('.wd-word:text-is("victual")');
    await victual.click();
    await p.waitForSelector('.wd-means .lw-entry');

    const info = await p.evaluate(() => {
      const means = document.querySelector('.wd-means');
      const shut = document.querySelector('.wd-close')?.getBoundingClientRect();
      return {
        plain: document.querySelector('.wd-plain')?.textContent || '',
        dur: getComputedStyle(means).transitionDuration,
        shutOk: Boolean(shut && shut.width >= 28 && shut.height >= 28),
      };
    });
    ok(info.plain.includes('VIT-l'), 'plain pronunciation shown on Words page: ' + info.plain);
    ok(info.dur.includes('0.16s'), 'soft 160ms animation on Words page: ' + info.dur);
    ok(info.shutOk, 'visible × close button on Words page');

    // × closes and returns focus to .wd-word.
    await p.click('.wd-close');
    await p.waitForFunction(() => !document.querySelector('.wd-means'));
    ok(await p.evaluate(() => document.activeElement?.textContent === 'victual'), '× returns focus to the word');

    // Esc closes and returns focus to .wd-word.
    await victual.click();
    await p.waitForSelector('.wd-means .lw-entry');
    await p.keyboard.press('Escape');
    await p.waitForFunction(() => !document.querySelector('.wd-means'));
    ok(await p.evaluate(() => document.activeElement?.textContent === 'victual'), 'Esc returns focus to the word');

    // Press beside closes it.
    await victual.click();
    await p.waitForSelector('.wd-means .lw-entry');
    await p.mouse.click(900, 650);
    await p.waitForFunction(() => !document.querySelector('.wd-means'));

    // Clicking another word while one is open switches cleanly on click without collapsing and shifting on pointerdown.
    const bark = p.locator('.wd-word:text-is("bark")');
    const lead = p.locator('.wd-word:text-is("lead")');
    await bark.click();
    await p.waitForSelector('.wd.open .wd-means .lw-entry');
    equal(await bark.getAttribute('aria-expanded'), 'true');
    await lead.click();
    await p.waitForFunction(() => document.querySelector('.wd.open .wd-word')?.textContent === 'lead' && document.querySelector('.wd.open .wd-means .lw-entry'));
    equal(await lead.getAttribute('aria-expanded'), 'true', 'clicked second word opened directly');
    equal(await bark.getAttribute('aria-expanded'), 'false', 'first word closed cleanly');

    // Reduced motion has 0s transition.
    const pr = await t.page('#human-memory/words', { w: 1280, h: 800, ready: '.wd-word', reduced: true });
    await pr.locator('.wd-word:text-is("victual")').click();
    await pr.waitForSelector('.wd-means .lw-entry');
    equal(await pr.evaluate(() => getComputedStyle(document.querySelector('.wd-means')).transitionDuration), '0s', 'reduced motion is instant');
  });

  await check('openLeaf keeps one leaf at a time on a host by default', async () => {
    const p = await t.page('#reader/t-moby-dick-1', { w: 1280, h: 800 });
    const count = await p.evaluate(async () => {
      const { openLeaf } = await import('/ui/js/leaf.js');
      const host = document.querySelector('.reading-host');
      const a = openLeaf({ host, head: 'First', body: 'One', focus: false });
      const b = openLeaf({ host, head: 'Second', body: 'Two', focus: false });
      const openState = { aOpen: a.open, bOpen: b.open, visible: host.querySelectorAll('.at-leaf:not([hidden])').length };
      b.destroy();
      return openState;
    });
    equal(count.aOpen, false, 'first leaf closed automatically');
    equal(count.bOpen, true, 'second leaf stays open');
    equal(count.visible, 1, 'never two leaves side by side');
  });
} finally {
  await t.finish();
}
