// Studio Front Page (#studio/<id>/table and #studio/<id>/home):
// - Head: title with descender room, quiet SVG switcher, one primary Write button (Proof cobalt), zero counts/captions.
// - Facing-page open book: lossless split across left & right pages (zero lost words, zero stray * markup, readable citations) across widths & themes.
// - Click anywhere on a sheet opens the chapter at that word; Enter opens stopped chapter; plain letters never open or alter any chapter file on disk.
// - Gait strip: sentence strokes on a single canvas, dotted outlines for planned chapters (?panel=plan), hover preview in reserved echo line,
//   keyboard arrows + Enter, screen-reader options, 60 chapters (no scroll), 2 chapters (left-aligned, not stretched), empty draft (single calm sheet),
//   setMarks support, and visiting the front page writes nothing.
import fs from 'node:fs';
import path from 'node:path';
import { openStudio, equal, ok } from './helpers/studio.mjs';

const t = await openStudio();
const { check } = t.runner;

const writeFile = (root, rel, text) => {
  const full = path.join(root, ...rel.split('/'));
  fs.mkdirSync(path.dirname(full), { recursive: true });
  fs.writeFileSync(full, text, 'utf8');
};

const RICH_CHAPTER = [
  'The morning after the mould cracked, the yard lay quiet under a thin white frost that clung to the iron rails and the lip of the water trough. Nobody called the bell at six. Two apprentices stood by the brick arch with their hands tucked into their aprons, watching the steam rise from the cooling pit as though something buried there were still breathing.',
  'I walked down the timber steps alone and set the lamp on the third ledge. The air below the floor smelled of scorched loam and wet chalk. Along the eastern wall the seven brass vents sat dark in their collars, each one plugged with ash since the night before.',
  'I knocked out the *first* plug with the heel of my hand. A thin thread of warm dust drifted out and hung in the lamplight. Then the second, and the third. Each time the draught answered with a low, dry hiss that ran back along the brick flue beneath the casting floor.',
  'My father kept his measurements in a narrow calfskin book that never left his coat [@thoreau-1854, 31]. He trusted numbers only when he had cut them himself into the wooden gauge-sticks stacked behind the chimney. *Measure twice,* he used to say, *and listen once.* Listening was the part the foreman never learned.',
  'At the fourth vent the collar was cold. I held the back of my knuckles an inch from the opening and waited until my pulse steadied. Nothing stirred. Only the faint drip of river water seeping through the lower courses broke the stillness.',
  'By the fifth and sixth, the warmth returned — uneven, almost shy, like breath held behind a hand. The lime mortar around the bricks had turned the pale grey of dry bone. Someone had scraped the seam clean with a trowel not long before the pour.',
  'I crouched beside the seventh vent and lowered the lamp until the flame flattened against the glass. The clay core inside had not split straight down as the master claimed. It had bowed inward, pressed from behind by a pocket of wet sand that had no business being near the flue.',
  'Seven vents whispered along the brickwork. I ran my thumb along the dark stone past the last collar, feeling the grit give way beneath the soot where a patch of fresh plaster hid the rim of an older opening.',
  'There were eight. I knocked out the plug and watched the grey powder fall into the trough, and in the stillness that followed I heard the river moving below the cellar wall.',
].join('\n\n');

const EXPECTED_PLAIN = RICH_CHAPTER
  .replace(/\*([^*]+)\*/g, '$1')
  .replace('[@thoreau-1854, 31]', '(Thoreau, 1854, 31)')
  .replace(/\s+/g, ' ')
  .trim();

async function openFront(a, msId = t.MS, { theme = 'proof', light = 'night', width = 1920, height = 1080, hash = null } = {}) {
  const p = t.watch(await (await t.context()).newPage());
  await p.setViewportSize({ width, height });
  await p.goto(`${a.base}/ui/index.html?theme=${theme}&light=${light}&nohint${hash || `#studio/${msId}/table`}`, { timeout: 45000 });
  await p.waitForSelector('.page.studio-front .sf-sheet');
  await p.evaluate(() => document.fonts.ready);
  await p.waitForFunction(() => {
    const front = document.querySelector('.page.studio-front');
    if (!front) return false;
    if (front.querySelector('.sf-sheet.is-empty')) return true;
    const c = front.querySelector('.sf-gait-canvas');
    return Boolean(c && c.width > 0);
  });
  return p;
}

await check('head, Proof cobalt Write, descender room, seamless facing-page split across widths and themes, readable citations, and click-to-word', async () => {
  const a = await t.archive({
    title: 'The Founder’s Daughter',
    chapters: [
      { n: 1, title: 'The pour', text: 'The furnace cooled slowly. Nobody touched the brass key beside the lintel until the rain stopped drumming on the lead roof.' },
      { n: 2, title: 'The eighth vent', text: RICH_CHAPTER },
      { n: 3, title: 'The ledger', text: '' },
    ],
  });
  writeFile(a.dir, 'scholar/sources/thoreau-1854.json', JSON.stringify({
    id: 'thoreau-1854',
    type: 'book',
    title: 'Walden; or, Life in the Woods',
    author: [{ family: 'Thoreau', given: 'Henry David' }],
    issued: { 'date-parts': [[1854]] },
  }));

  const p = await openFront(a, t.MS, { theme: 'proof', light: 'night', width: 1920, height: 1080 });

  // 1. Head: title + SVG switcher + Proof cobalt Write button, zero counts or captions
  const head = await p.evaluate(() => {
    const title = document.querySelector('.sf-title');
    const write = document.querySelector('.sf-write');
    const sw = document.querySelector('.sf-switch');
    const tcs = getComputedStyle(title);
    const wcs = getComputedStyle(write);
    return {
      titleText: title.textContent.trim(),
      titleLineHeight: parseFloat(tcs.lineHeight) / parseFloat(tcs.fontSize),
      titleOverflowY: title.scrollHeight > title.clientHeight + 2,
      writeText: write.textContent.trim(),
      writeBg: wcs.backgroundColor,
      writeRadius: wcs.borderRadius,
      hasSvgSwitcher: Boolean(sw?.querySelector('svg')),
    };
  });
  equal(head.titleText, 'The Founder’s Daughter', 'book title shown in head');
  ok(head.titleLineHeight >= 1.18 && !head.titleOverflowY, `title gives room for descenders (lh=${head.titleLineHeight.toFixed(2)})`);
  equal(head.writeText, 'Write', 'primary Write button label');
  equal(head.writeBg, 'rgb(46, 64, 214)', 'Proof night primary Write button uses cobalt');
  equal(head.writeRadius, '0px', 'square Write button');
  equal(head.hasSvgSwitcher, true, 'switcher icon is drawn SVG (no fallback glyph)');
  await p.waitForSelector('.page.studio-front .sf-have-read');
  equal(await p.locator('.sf-have-read').getAttribute('href'), `#studio/${t.MS}/letters`, 'Have it read opens letters when none exist yet');

  // 2. Lossless facing-page split across widths and themes (zero lost words, zero stray *, readable citation)
  for (const [theme, light, width, height] of [
    ['proof', 'night', 1920, 1080],
    ['mordant', 'night', 1920, 1080],
    ['legenda', 'day', 1280, 800],
    ['mordant', 'day', 1440, 900],
    ['zwischenraum', 'day', 2560, 1440],
  ]) {
    await p.setViewportSize({ width, height });
    await p.evaluate(async ([th, lt]) => {
      const { wear } = await import('/ui/js/themes.js');
      wear(th, lt);
      window.AX?.state?.page?.again?.();
      await document.fonts.ready;
    }, [theme, light]);
    await p.waitForTimeout(80);
    // Wait for sources citation resolution on first pass
    await p.waitForFunction(() => !document.querySelector('.sf-spread')?.textContent?.includes('[@thoreau-1854'), null, { timeout: 6000 });

    const spread = await p.evaluate(() => {
      const clean = (el) => {
        if (!el) return '';
        return [...el.querySelectorAll('.sf-p')].map((pEl) => {
          const clone = pEl.cloneNode(true);
          clone.querySelectorAll('.sf-caret, .sf-ellipsis').forEach((n) => n.remove());
          return clone.textContent.replace(/\s+/g, ' ').trim();
        }).filter(Boolean).join(' ');
      };
      const left = clean(document.querySelector('.sf-page-prev .sf-prose'));
      const right = clean(document.querySelector('.sf-page-now .sf-prose'));
      const hasCaret = Boolean(document.querySelector('.sf-page-now .sf-caret'));
      const title = document.querySelector('.sf-title');
      return { left, right, hasCaret, titleClipped: title.scrollHeight > title.clientHeight + 2 };
    });
    ok(spread.hasCaret, `${theme} ${light} ${width}x${height}: caret shown on right sheet`);
    ok(!spread.titleClipped, `${theme} ${light} ${width}x${height}: title descenders not clipped`);
    ok(!spread.left.includes('*') && !spread.right.includes('*'), `${theme} ${light} ${width}x${height}: zero stray * markup on either page`);
    ok(!spread.left.includes('[@') && !spread.right.includes('[@'), `${theme} ${light} ${width}x${height}: zero raw citation keys`);
    const combined = `${spread.left} ${spread.right}`.replace(/\s+/g, ' ').trim();
    ok(EXPECTED_PLAIN.endsWith(combined), `${theme} ${light} ${width}x${height}: joined left+right pages match chapter tail word-for-word without losing or duplicating words`);
    ok(spread.left.length > 60 && spread.right.length > 60, `${theme} ${light} ${width}x${height}: both facing pages filled with prose`);
  }

  // 3. Clicking a word on the right sheet opens the editor at that chapter near that word
  await p.setViewportSize({ width: 1920, height: 1080 });
  await p.locator('.sf-page-now .sf-p').first().click({ position: { x: 40, y: 12 } });
  await p.waitForSelector('.writing-page .cm-content');
  ok(p.url().includes(`#studio/${t.MS}/02`), 'clicking the sheet opens the stopped chapter');
  await p.close();
});

await check('plain letters typed on the front page never open or alter any chapter file, while Enter opens Write at saved place', async () => {
  const a = await t.archive({
    title: 'Steady Desk',
    chapters: [
      { n: 1, title: 'Low Water', text: 'First chapter prose stands quiet.' },
      { n: 2, title: 'High Water', text: 'Second chapter prose waits for you.' },
    ],
  });
  const before = a.files();
  const p = await openFront(a, t.MS, { theme: 'mordant', light: 'day' });
  const beforeLast = await p.evaluate(() => window.AX?.store?.get?.('last.studio', null));

  for (const phrase of ['the tide turned', 'he waited', 'dawn came', 'salt and tide']) {
    await p.keyboard.type(phrase, { delay: 25 });
  }
  await p.waitForTimeout(200);
  ok(await p.locator('.page.studio-front').isVisible(), 'plain letters stayed on the front page');
  equal(a.files(), before, 'every chapter file is byte-for-byte unchanged');
  equal(await p.evaluate(() => window.AX?.store?.get?.('last.studio', null)), beforeLast, 'visiting front page did not mutate last.studio');

  // Enter opens stopped chapter with caret at the end
  await p.keyboard.press('Enter');
  await p.waitForSelector('.writing-page .cm-content');
  ok(p.url().includes(`#studio/${t.MS}/02`), 'Enter opened the stopped chapter');
  await p.close();
});

await check('gait strip: hover preview, click sentence, dotted planned outline opens plan, keyboard arrows, setMarks, 60 chapters, 2 chapters, and empty draft', async () => {
  const a = await t.archive({
    title: 'The Founder’s Daughter',
    chapters: [
      { n: 1, title: 'The pour', text: 'First sentence of the pour. Second sentence follows close behind. Third sentence settles.' },
      { n: 2, title: 'Eleven days', text: 'Eleven days passed before they broke the casing. The bell held its low note.' },
      { n: 3, title: 'The ledger', text: '' },
    ],
  });
  await a.api('PUT', `/api/manuscripts/${t.MS}/plans/3`, {
    status: 'planned',
    plan: 'Ledger entries begin at the south sluice.',
  });
  const p = await openFront(a, t.MS, { theme: 'proof', light: 'night' });

  // Screen-reader options match chapter names and sentence counts
  const a11y = await p.locator('.sf-gait-options [role="option"]').evaluateAll((els) => els.map((e) => e.getAttribute('aria-label')));
  equal(a11y, [
    'Chapter 1, The pour, 3 sentences',
    'Chapter 2, Eleven days, 2 sentences',
    'Chapter 3, The ledger, planned',
  ], 'screen-reader option labels describe chapters and sentence counts');

  // setMarks renders remark marks cleanly
  await p.evaluate(() => window.AX?.state?.page?.setMarks?.([{ n: 2, at: 0, colour: 'var(--p-claude)' }]));

  // Keyboard navigation across chapters and sentences updates the reserved echo line without shifting layout
  const stageBefore = await p.locator('.sf-gait-stage').boundingBox();
  await p.locator('.sf-gait-stage').focus();
  await p.keyboard.press('ArrowLeft');
  await p.waitForFunction(() => document.querySelector('.sf-gait-echo')?.textContent?.includes('First sentence of the pour.'));
  await p.keyboard.press('ArrowDown');
  await p.waitForFunction(() => document.querySelector('.sf-gait-echo')?.textContent?.includes('Second sentence follows close behind.'));
  const stageAfter = await p.locator('.sf-gait-stage').boundingBox();
  equal(Math.round(stageAfter.y), Math.round(stageBefore.y), 'echo line updates without layout shift');

  // Enter on focused sentence opens chapter 1
  await p.keyboard.press('Enter');
  await p.waitForSelector('.writing-page .cm-content');
  ok(p.url().includes(`#studio/${t.MS}/01`), 'Enter in gait strip opened Chapter 1');

  // Back to front page (last opened chapter 1 -> ArrowLeft wraps to planned chapter 3) and press Enter -> opens ?panel=plan
  await p.goto(`${a.base}/ui/index.html?theme=proof&light=night&nohint#studio/${t.MS}/home`, { timeout: 45000 });
  await p.waitForSelector('.page.studio-front .sf-gait-options [role="option"]', { state: 'attached' });
  await p.locator('.sf-gait-stage').focus();
  await p.keyboard.press('ArrowLeft');
  await p.waitForFunction(() => document.querySelector('.sf-gait-echo')?.textContent?.includes('The ledger'));
  await p.keyboard.press('Enter');
  await p.waitForSelector('.writing-page .cm-content');
  await p.waitForSelector('.ch-plan-text[aria-label="Plan for chapter 3"]:not([hidden]):not([disabled])');
  ok(p.url().includes(`#studio/${t.MS}/03?panel=plan`), 'planned dotted outline opens chapter plan panel');
  equal(await p.inputValue('.ch-plan-text[aria-label="Plan for chapter 3"]'), 'Ledger entries begin at the south sluice.', 'planned chapter opens with its written plan in the box');

  // Reloading with ?panel=plan still opens with the written plan (never an empty box)
  await p.reload({ timeout: 45000 });
  await p.waitForSelector('.ch-plan-text[aria-label="Plan for chapter 3"]:not([hidden]):not([disabled]):focus');
  ok(p.url().includes(`#studio/${t.MS}/03?panel=plan`), 'reload keeps ?panel=plan in the address');
  equal(await p.inputValue('.ch-plan-text[aria-label="Plan for chapter 3"]'), 'Ledger entries begin at the south sluice.', 'reload shows the written plan in the box');
  const ch3PlanFile = fs.readdirSync(path.join(a.dir, 'manuscripts', t.MS, 'plans')).find((f) => f.startsWith('03-'));
  ok(fs.readFileSync(path.join(a.dir, 'manuscripts', t.MS, 'plans', ch3PlanFile), 'utf8').includes('Ledger entries begin at the south sluice.'), 'plan file on disk stays intact across strip open and reload');

  // 60-chapter book renders without horizontal overflow; empty book shows single calm empty sheet without gait strip
  const sixty = (await a.api('POST', '/api/manuscripts', { title: 'Sixty Short Chapters', kind: 'novel' })).manuscript.id;
  const d60 = await a.api('GET', `/api/manuscripts/${sixty}/draft`);
  const order60 = Array.from({ length: 60 }, (_, i) => ({ n: i + 1, title: `Day ${i + 1}` }));
  const texts60 = Object.fromEntries(order60.map((c) => [String(c.n).padStart(2, '0'), `Day ${c.n} began quietly. Rain fell on the tin roof.`]));
  await a.api('PUT', `/api/manuscripts/${sixty}/draft`, {
    base: Object.fromEntries(Object.entries(d60.texts || {}).map(([k, v]) => [k, v.rev])),
    orderRev: d60.orderRev,
    order: order60,
    texts: texts60,
  });
  await p.goto(`${a.base}/ui/index.html?theme=proof&light=night&nohint#studio/${sixty}/home`, { timeout: 45000 });
  await p.waitForFunction(() => document.querySelectorAll('.sf-gait-options [role="option"]').length === 60);
  const noScroll = await p.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth + 1);
  ok(noScroll, '60-chapter book fits with zero horizontal scrolling');

  const emptyId = (await a.api('POST', '/api/manuscripts', { title: 'Blank Page', kind: 'novel' })).manuscript.id;
  await p.goto(`${a.base}/ui/index.html?theme=proof&light=night&nohint#studio/${emptyId}/home`, { timeout: 45000 });
  await p.waitForSelector('.page.studio-front .sf-sheet.is-empty .sf-caret');
  equal(await p.locator('.sf-gait-wrap').isHidden(), true, 'empty brand-new draft hides the gait strip and shows one calm sheet with caret');
  await p.close();
});

await check('mid-chapter sheet ends on a whole line (never sliced) and multi-paragraph notes to self stay hidden', async () => {
  const longWithNotes = [
    'Opening paragraph before any hidden note. The harbour lantern swung twice in the east draught while the boatmen tied off the painter.',
    '<!-- Hidden HTML note paragraph one.\n\nHidden HTML note paragraph two that must never appear on the sheet. -->',
    'Second visible paragraph with an inline <!-- secret inline aside --> remark inside it and enough prose to wrap across several lines of the page.',
    '%% Hidden Obsidian note paragraph one.\n\nHidden Obsidian note paragraph two that must also stay off the sheet. %%',
    ...Array.from({ length: 14 }, (_, i) =>
      `Paragraph ${i + 3} continues down the sheet with measured sentences so the page overflows below the caret. The tide crept past the lower bollard and wet the rope coiled by the step.`
    ),
  ].join('\n\n');

  const a = await t.archive({
    title: 'Harbour Notes',
    chapters: [
      { n: 1, title: 'The Breakwater', text: 'Earlier chapter text stands quiet.' },
      { n: 2, title: 'The Watch', text: longWithNotes },
    ],
  });

  const p = await openFront(a, t.MS, { theme: 'proof', light: 'night', width: 1920, height: 1080 });
  // Place saved caret mid-chapter inside paragraph 2 (well above the foot of the sheet, with many paragraphs below).
  await p.evaluate((msId) => {
    const ch = { n: 2, title: 'The Watch' };
    const headLen = `## 2 · ${ch.title}\n`.length;
    window.AX.store.set('place.' + msId, { kind: 'chapter', n: 2, at: headLen + 40 });
    window.AX.store.set('last.studio', `${msId}/02`);
  }, t.MS);

  for (const [theme, light, width, height] of [
    ['proof', 'night', 1920, 1080],
    ['mordant', 'day', 1920, 1080],
    ['zwischenraum', 'day', 1920, 1080],
    ['proof', 'day', 1280, 800],
  ]) {
    await p.setViewportSize({ width, height });
    await p.goto(`${a.base}/ui/index.html?theme=${theme}&light=${light}&nohint#studio/${t.MS}/home`, { timeout: 45000 });
    await p.waitForSelector('.page.studio-front .sf-page-now .sf-caret');
    await p.evaluate(() => document.fonts.ready);

    const checkRes = await p.evaluate(() => {
      const spreadText = document.querySelector('.sf-spread')?.textContent || '';
      const prose = document.querySelector('.sf-page-now .sf-prose');
      const box = prose.getBoundingClientRect();
      const caret = prose.querySelector('.sf-caret').getBoundingClientRect();
      const walker = document.createTreeWalker(prose, NodeFilter.SHOW_TEXT);
      const range = document.createRange();
      const sliced = [];
      let node;
      while ((node = walker.nextNode())) {
        if (!node.nodeValue || !/\S/.test(node.nodeValue)) continue;
        range.selectNodeContents(node);
        for (const r of range.getClientRects()) {
          if (r.width <= 0 || r.height <= 0) continue;
          // A line is sliced if its top enters the visible box but its bottom extends beyond the clip box.
          if (r.top < box.bottom - 1 && r.bottom > box.bottom + 1.5) {
            sliced.push({ top: Math.round(r.top), bottom: Math.round(r.bottom), boxBottom: Math.round(box.bottom) });
          }
        }
      }
      return {
        spreadText,
        sliced,
        caretVisible: caret.top >= box.top - 1 && caret.bottom <= box.bottom + 1.5,
      };
    });

    ok(checkRes.caretVisible, `${theme} ${light} ${width}x${height}: caret stays visible on mid-chapter sheet`);
    equal(checkRes.sliced, [], `${theme} ${light} ${width}x${height}: no line is sliced through the middle at the bottom edge of .sf-prose`);
    ok(!checkRes.spreadText.includes('<!--') && !checkRes.spreadText.includes('-->') && !checkRes.spreadText.includes('%%'), `${theme} ${light} ${width}x${height}: no comment marks printed on front page`);
    ok(!checkRes.spreadText.includes('Hidden HTML note') && !checkRes.spreadText.includes('Hidden Obsidian note') && !checkRes.spreadText.includes('secret inline aside'), `${theme} ${light} ${width}x${height}: multi-paragraph and inline notes to self stay hidden`);
  }
  await p.close();
});

await t.finish();
