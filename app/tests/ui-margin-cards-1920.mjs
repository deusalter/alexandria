// Margin cards at 1920x1080 (~218 px outer margin):
// 1. Dictionary leaf keeps IPA and plain pronunciation intact without mid-token wrapping,
//    hides a leading middot if plain pronunciation stacks onto its own line, and shows the
//    whole second sense without line-clamp truncation.
// 2. Ask leaf under an answer separates "Ask Opus", "Open out", and "More" clearly so they
//    never read as one run-on phrase.
import { equal, ok, openReader } from './helpers/reader.mjs';

const t = await openReader(['w-moby-dick']);
const { check } = t.runner;
const CH = 't-moby-dick-1';

const THEMES = [
  ['proof', 'night'],
  ['mordant', 'day'],
  ['legenda', 'night'],
];

async function pickWordRect(p) {
  return p.evaluate(() => {
    const P = AX.state.page.flow.active;
    const c = P.col.getBoundingClientRect();
    const mid = c.left + c.width / 2;
    for (const { el } of P.blocks.values()) {
      if (!el._text || el._text.length < 60) continue;
      const walk = document.createTreeWalker(el, NodeFilter.SHOW_TEXT);
      let node;
      while ((node = walk.nextNode())) {
        if (node.parentElement.closest('.pn')) continue;
        const m = /\b([A-Za-z]{6,})\b/.exec(node.data);
        if (!m) continue;
        const r = document.createRange();
        r.setStart(node, m.index);
        r.setEnd(node, m.index + m[1].length);
        const q = r.getBoundingClientRect();
        if (q.width > 12 && q.height > 6 && q.left >= c.left && q.right <= mid && q.top >= c.top && q.bottom <= c.bottom) {
          const s = getSelection();
          s.removeAllRanges();
          s.addRange(r);
          document.dispatchEvent(new Event('selectionchange'));
          return { word: m[1], block: el.dataset.block };
        }
      }
    }
    return null;
  });
}

await check('1920x1080 margin dictionary card keeps pronunciation unbroken and second sense uncut', async () => {
  for (const [theme, light] of THEMES) {
    const p = await t.page('#reader/' + CH, { w: 1920, h: 1080, query: `?theme=${theme}&light=${light}` });
    await p.evaluate(() => AX.state.page.flow.setType({ turned: true }));
    await p.waitForSelector('.book.turned.spread');

    await p.route('**/api/dictionary/lookup*', (r) => r.fulfill({
      status: 200,
      contentType: 'application/json',
      body: JSON.stringify({
        word: 'melancholy',
        found: true,
        dictionary: true,
        language: { code: 'en', name: 'English' },
        entries: [{
          word: 'melancholy',
          source: 'Open English WordNet',
          plain: 'MEL-uhn-kol-ee',
          matchedSense: false,
          groups: [{
            pos: 'noun',
            ipa: [{ value: 'ˈmɛl.ən.kɒl.i' }],
            senses: [
              { definition: 'a constitutional tendency to be gloomy and depressed', examples: [], synonyms: [] },
              { definition: 'a pensive mood of quiet sadness that lingers over long evenings without any single obvious cause', examples: [], synonyms: [] },
            ],
          }],
        }],
        places: [],
      }),
    }));

    const picked = await pickWordRect(p);
    ok(picked, `${theme} ${light}: picked a word on left page`);
    await p.keyboard.press('w');
    await p.waitForSelector('.word-leaf:not([hidden]) .lw-two');
    await p.evaluate(() => document.fonts?.ready);

    const info = await p.evaluate(() => {
      const el = document.querySelector('.word-leaf:not([hidden])');
      const lr = el.getBoundingClientRect();
      const head = el.querySelector('.lw-head');
      const pron = el.querySelector('.lw-pron');
      const ipa = el.querySelector('.lw-ipa');
      const plain = el.querySelector('.lw-plain');
      const dot = el.querySelector('.lw-dot');
      const pos = el.querySelector('.lw-pos');
      const two = el.querySelector('.lw-two');
      const more = el.querySelector('.lw-more');
      const ir = ipa.getBoundingClientRect();
      const pr = plain.getBoundingClientRect();
      const twoCs = getComputedStyle(two);
      const stacked = pr.top > ir.top + 2;
      const host = document.querySelector('.reading-host.turning').getBoundingClientRect();
      const mid = host.left + host.width / 2;
      const col = document.querySelector('.book.turned.spread .column').getBoundingClientRect();
      const leftBlocks = [...document.querySelectorAll('.book.turned.spread .column [data-block]')]
        .flatMap((b) => [...b.getClientRects()])
        .filter((r) => r.width > 4 && r.height > 4 && r.right > col.left + 1 && r.left < mid - 1 && r.top >= col.top && r.bottom <= col.bottom);
      const outerMarginW = leftBlocks.length ? Math.round(Math.min(...leftBlocks.map((r) => r.left)) - host.left - 22) : 0;
      const coversWordPage = lr.left < mid - 2;
      return {
        side: el.dataset.side,
        narrow: el.classList.contains('is-narrow'),
        width: Math.round(lr.width),
        outerMarginW,
        coversWordPage,
        ipaLines: [...ipa.getClientRects()].filter((q) => q.width > 1 && q.height > 1).length,
        plainLines: [...plain.getClientRects()].filter((q) => q.width > 1 && q.height > 1).length,
        ipaInCard: ir.left >= lr.left && ir.right <= lr.right + 1,
        plainInCard: pr.left >= lr.left && pr.right <= lr.right + 1,
        stacked,
        dotHiddenWhenStacked: !stacked || getComputedStyle(dot).display === 'none',
        twoText: two.textContent.trim(),
        twoClip: twoCs.webkitLineClamp || twoCs.lineClamp || 'none',
        twoNotCut: two.scrollHeight <= two.clientHeight + 1,
        oneLeftEdge: Math.abs(head.getBoundingClientRect().left - pos.getBoundingClientRect().left) <= 1.5
          && (!more || Math.abs(head.getBoundingClientRect().left - (more.getBoundingClientRect().left + parseFloat(getComputedStyle(more).paddingLeft))) <= 1.5),
        hasPronClass: Boolean(pron),
      };
    });

    if (info.outerMarginW >= 340) {
      equal(info.side, 'margin', `${theme} ${light}: wide margin opens dictionary in outer margin (${JSON.stringify(info)})`);
    } else {
      ok(['facing', 'clear'].includes(info.side), `${theme} ${light}: 1920 facing dictionary opens on facing page (${JSON.stringify(info)})`);
      equal(info.coversWordPage, false, `${theme} ${light}: 1920 facing dictionary never covers the word's page (${JSON.stringify(info)})`);
    }
    equal(info.narrow, false, `${theme} ${light}: dictionary uses readable 340-420px card, never squeezed (${JSON.stringify(info)})`);
    ok(info.width >= 336 && info.width <= 424, `${theme} ${light}: dictionary card stays 340-420px wide (${JSON.stringify(info)})`);
    equal(info.ipaLines, 1, `${theme} ${light}: IPA pronunciation stays on one unbroken line (${JSON.stringify(info)})`);
    equal(info.plainLines, 1, `${theme} ${light}: plain pronunciation stays on one unbroken line (${JSON.stringify(info)})`);
    ok(info.ipaInCard && info.plainInCard, `${theme} ${light}: pronunciations stay inside card width (${JSON.stringify(info)})`);
    ok(info.dotHiddenWhenStacked, `${theme} ${light}: middot hides cleanly if plain pronunciation stacks (${JSON.stringify(info)})`);
    ok(info.twoNotCut, `${theme} ${light}: second sense is not truncated (${JSON.stringify(info)})`);
    ok(info.twoText.endsWith('obvious cause'), `${theme} ${light}: full second sense text is present`);
    ok(info.oneLeftEdge, `${theme} ${light}: head, body, and foot keep one left edge (${JSON.stringify(info)})`);

    // At 2560x1080 facing pages (outer margin >= 340px), the same dictionary card stands in the outer margin off both pages.
    if (theme === 'proof') {
      await p.keyboard.press('Escape');
      await p.setViewportSize({ width: 2560, height: 1080 });
      await p.waitForSelector('.book.turned.spread');
      const widePicked = await pickWordRect(p);
      ok(widePicked, `${theme} ${light} 2560x1080: picked a word on left page`);
      await p.keyboard.press('w');
      await p.waitForSelector('.word-leaf:not([hidden]) .lw-two');
      const wideInfo = await p.evaluate(() => {
        const el = document.querySelector('.word-leaf:not([hidden])');
        const lr = el.getBoundingClientRect();
        const col = document.querySelector('.book.turned.spread .column').getBoundingClientRect();
        const words = [...document.querySelectorAll('.book.turned.spread .column [data-block]')]
          .flatMap((b) => [...b.getClientRects()])
          .filter((r) => r.width > 4 && r.height > 4 && r.right > col.left + 1 && r.left < col.right - 1 && r.top >= col.top && r.bottom <= col.bottom);
        const coversWords = words.some((r) => lr.left < r.right - 1 && lr.right > r.left + 1 && lr.top < r.bottom - 1 && lr.bottom > r.top + 1);
        return { side: el.dataset.side, width: Math.round(lr.width), coversWords };
      });
      equal(wideInfo.side, 'margin', `2560x1080 facing dictionary stands in outer margin >= 340px (${JSON.stringify(wideInfo)})`);
      equal(wideInfo.coversWords, false, `2560x1080 outer-margin dictionary covers zero prose (${JSON.stringify(wideInfo)})`);
      ok(wideInfo.width >= 336 && wideInfo.width <= 424, `2560x1080 outer-margin dictionary stays 340-420px wide (${JSON.stringify(wideInfo)})`);
    }
    await p.close();
  }
});

await check('1920x1080 margin Ask card separates "Ask Opus", "Open out", and "More" clearly', async () => {
  for (const [theme, light] of THEMES) {
    const p = await t.page('#reader/' + CH, { w: 1920, h: 1080, query: `?theme=${theme}&light=${light}` });
    await p.route('**/api/agents', (r) => r.fulfill({
      status: 200,
      contentType: 'application/json',
      body: JSON.stringify([
        { id: 'claude', installed: true, signedIn: true, version: '2.1.4' },
        { id: 'codex', installed: true, signedIn: true, version: '0.180.0' },
      ]),
    }));
    await p.route('**/api/summon', async (r) => {
      const b = r.request().postDataJSON();
      const turn = {
        id: 't-ans-1',
        by: 'claude',
        model: 'claude-sonnet-4-6',
        status: 'done',
        text: 'A calm short answer about this passage.',
        route: { tier: 'quick', kind: 'question', strongerModel: 'claude-opus-4-6', strongerLabel: 'Opus' },
      };
      const thread = {
        id: 's-margin-1920-' + theme,
        anchor: b.anchor || { workId: 'w-moby-dick', textId: CH, block: CH + ':2', quote: 'Call me Ishmael.' },
        turns: [
          { id: 't-you-1', by: 'you', text: b.prompt || 'What does this mean?', status: 'done' },
          turn,
        ],
      };
      const sse = [
        `event: started\ndata: ${JSON.stringify({ threadId: thread.id, turnId: turn.id, agent: 'claude' })}\n\n`,
        `event: delta\ndata: ${JSON.stringify({ text: turn.text })}\n\n`,
        `event: done\ndata: ${JSON.stringify({ thread, turn, route: turn.route })}\n\n`,
      ].join('');
      return r.fulfill({ status: 200, contentType: 'text/event-stream', body: sse });
    });
    await p.reload({ waitUntil: 'domcontentloaded' });
    await p.waitForSelector('.book .blk');
    await p.evaluate(() => AX.state.page.flow.setType({ turned: true }));
    await p.waitForSelector('.book.turned.spread');

    await p.keyboard.press('j');
    await p.keyboard.press('a');
    await p.waitForSelector('.dl-leaf .dl-line');
    await p.fill('.dl-leaf .dl-line', 'What does this passage mean?');
    await p.press('.dl-leaf .dl-line', 'Enter');
    await p.waitForSelector('.dl-leaf .dl-foot .dl-more');
    await p.evaluate(() => document.fonts?.ready);

    // Primary row keeps one next action ("Keep as note") clearly separated from "More";
    // opening "More" reveals "Ask Opus" and "Open out" with clear separation, underlines, and distinct tone.
    const beforeMore = await p.evaluate(() => {
      const leaf = document.querySelector('.dl-leaf');
      const lr = leaf.getBoundingClientRect();
      const footEl = leaf.querySelector('.dl-foot');
      const direct = [...footEl.querySelectorAll(':scope > button:not([hidden])')];
      const keep = footEl.querySelector(':scope > .dl-keep');
      const more = footEl.querySelector(':scope > .dl-more');
      const kr = keep?.getBoundingClientRect() || null;
      const mr = more?.getBoundingClientRect() || null;
      const sameRow = Boolean(kr && mr && Math.abs(mr.top - kr.top) <= 2);
      return {
        directTexts: direct.map((b) => b.textContent.trim()),
        trayHidden: footEl.querySelector('.dl-more-tray')?.hidden === true,
        gapPrimaryMore: kr && mr ? (sameRow ? Math.round(mr.left - kr.right) : Math.round(mr.top - kr.bottom)) : null,
        sameRow,
        insideLeaf: Boolean(kr && mr && kr.left >= lr.left && mr.right <= lr.right + 1 && mr.bottom <= lr.bottom + 1),
      };
    });
    ok(beforeMore.trayHidden, `${theme} ${light}: More tray starts closed (${JSON.stringify(beforeMore)})`);
    ok(beforeMore.directTexts.includes('More') && beforeMore.directTexts.length === 2, `${theme} ${light}: short answer foot shows one next action + More (${JSON.stringify(beforeMore)})`);
    ok(beforeMore.insideLeaf, `${theme} ${light}: primary row stays inside card (${JSON.stringify(beforeMore)})`);
    ok(beforeMore.gapPrimaryMore >= 12 || !beforeMore.sameRow, `${theme} ${light}: clear separation between primary action and More (${JSON.stringify(beforeMore)})`);

    await p.click('.dl-leaf .dl-foot .dl-more');
    await p.waitForSelector('.dl-leaf .dl-foot .dl-more-tray:not([hidden]) .dl-stronger');
    await p.waitForSelector('.dl-leaf .dl-foot .dl-more-tray:not([hidden]) .dl-open');

    const foot = await p.evaluate(() => {
      const leaf = document.querySelector('.dl-leaf');
      const lr = leaf.getBoundingClientRect();
      const up = leaf.querySelector('.dl-foot .dl-stronger');
      const open = leaf.querySelector('.dl-foot .dl-open');
      const more = leaf.querySelector('.dl-foot .dl-more');
      const ur = up.getBoundingClientRect();
      const or = open.getBoundingClientRect();
      const mr = more?.getBoundingClientRect() || null;
      const ucs = getComputedStyle(up);
      const ocs = getComputedStyle(open);
      const sameRow = Math.abs(or.top - ur.top) <= 2;
      const gapUpOpen = sameRow ? Math.round(or.left - ur.right) : Math.round(or.top - ur.bottom);
      return {
        side: leaf.dataset.side,
        narrow: leaf.classList.contains('is-narrow'),
        width: Math.round(lr.width),
        upText: up.textContent.trim(),
        openText: open.textContent.trim(),
        moreText: more?.textContent.trim() || '',
        sameRow,
        gapUpOpen,
        upUnderline: ucs.textDecorationLine.includes('underline'),
        openUnderline: ocs.textDecorationLine.includes('underline'),
        distinctTone: ucs.color !== ocs.color,
        insideLeaf: ur.left >= lr.left && or.right <= lr.right + 1 && (!mr || mr.right <= lr.right + 1) && or.bottom <= lr.bottom + 1,
      };
    });

    ok(['facing', 'margin', 'clear'].includes(foot.side) && foot.width >= 340 && foot.width <= 424, `${theme} ${light}: Ask opens at readable width (${JSON.stringify(foot)})`);
    equal(foot.upText, 'Ask Opus', `${theme} ${light}: shows Ask Opus inside More`);
    equal(foot.openText, 'Open out', `${theme} ${light}: shows Open out inside More`);
    ok(foot.insideLeaf, `${theme} ${light}: footer actions stay inside card (${JSON.stringify(foot)})`);
    ok(foot.gapUpOpen >= 12 || !foot.sameRow, `${theme} ${light}: clear separation between Ask Opus and Open out (${JSON.stringify(foot)})`);
    ok(foot.upUnderline && foot.openUnderline, `${theme} ${light}: action buttons carry quiet link underlines (${JSON.stringify(foot)})`);
    ok(foot.distinctTone, `${theme} ${light}: Ask Opus and Open out use distinct ink tone (${JSON.stringify(foot)})`);
    await p.close();
  }
});

await t.finish();
