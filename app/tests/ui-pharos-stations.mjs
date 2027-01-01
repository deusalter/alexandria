#!/usr/bin/env node
// UI test: The Pharos three hand-driven stations (reading Moby-Dick, ten books in the sky,
// writing beside the lit quote card): verbatim save + retry on 500, draft preserved across
// back/forward navigation, no highlight or note on Skip/Escape, zero sky overlap on long quotes
// and phone viewports, and preserved lastPlace on direct entry.
import { authenticateContext, createRunner, launchBrowser, startRealServer } from './ui-harness.mjs';

const runner = createRunner();
let srv = null;
let browser = null;

try {
  srv = await startRealServer();
  browser = await launchBrowser();

  await runner.check('Three stations work end-to-end: verbatim save, retry on 500, draft kept across navigation, zero sky overlap on long sentence', async () => {
    const ctx = await browser.newContext({ viewport: { width: 1280, height: 800 }, reducedMotion: 'no-preference' });
    await authenticateContext(ctx, srv);
    const page = await ctx.newPage();
    page.setDefaultTimeout(process.env.CI ? 20000 : 10000);
    const errors = [];
    page.on('pageerror', (e) => errors.push(e.message));

    await page.goto(`${srv.baseUrl}/ui/index.html?fresh&nohint&theme=legenda&light=night#library`);
    await page.waitForSelector('.page.library');

    await page.evaluate(() => window.AX.go('#pharos?step=2'));
    await page.waitForSelector('.page.pharos .ph-canvas');
    await page.keyboard.press('ArrowRight');

    // Station 1: real Moby-Dick Chapter 1 two-page spread, zero invented text
    await page.waitForSelector('.ph-s1 .ph-spread .ph-sent');
    const s1 = await page.evaluate(() => {
      const spread = document.querySelector('.ph-spread');
      const text = spread?.textContent || '';
      const cue = document.querySelector('.ph-cue')?.textContent?.trim() || '';
      const pageEls = [...document.querySelectorAll('.ph-page')];
      const pages = pageEls.map((p) => p.textContent.trim().length);
      const overflows = pageEls.some((p) => p.scrollHeight > p.clientHeight + 2) || spread.scrollHeight > spread.clientHeight + 2;
      const bottoms = pageEls.map((p) => { const s = [...p.querySelectorAll('.ph-sent')].at(-1); return s ? s.getBoundingClientRect().bottom : 0; });
      return { text, cue, pages, gutter: Boolean(document.querySelector('.ph-gutter')), overflows, heightDiff: Math.abs(bottoms[0] - bottoms[1]) };
    });
    if (!s1.text.includes('Call me Ishmael') || !s1.text.includes('Manhattoes')) throw new Error('Station 1 must show real Moby-Dick across both pages');
    if (/Salt Assize|Ines Quarrie/i.test(s1.text)) throw new Error('Invented text found in Station 1');
    if (s1.cue !== 'Draw over a sentence.') throw new Error('Unexpected Station 1 cue: ' + s1.cue);
    if (s1.pages.length !== 2 || s1.pages[1] < 200 || !s1.gutter || s1.overflows || s1.heightDiff > 72) {
      throw new Error('Station 1 pages must flow cleanly with balanced height and no overflow: ' + JSON.stringify(s1));
    }

    // Choose the long fourth sentence ("Whenever I find myself growing grim...") by keyboard and press Enter
    await page.keyboard.press('ArrowDown');
    await page.keyboard.press('ArrowDown');
    await page.keyboard.press('Enter');
    await page.waitForSelector('.ph-s1 .ph-sent.is-marked');
    if (!(await page.evaluate(() => document.querySelector('.ph-s1 .ph-cue')?.hidden === true))) {
      throw new Error('Station 1 cue must hide as soon as a sentence is marked');
    }
    await page.waitForSelector('.ph-s2 .ph-sky .ph-stone.is-lit', { timeout: 6000 });

    // Station 2: 10 real books, zero connecting lines, only Moby-Dick burning
    const s2 = await page.evaluate(() => ({
      count: document.querySelectorAll('.ph-stone').length,
      lit: [...document.querySelectorAll('.ph-stone.is-lit')].map((e) => e.textContent.trim()),
      lines: document.querySelectorAll('.ph-sky line, .ph-sky path').length,
      cue: document.querySelector('.ph-cue')?.textContent?.trim() || '',
    }));
    if (s2.count !== 10 || s2.lit.length !== 1 || !/Moby-Dick/i.test(s2.lit[0]) || s2.lines !== 0 || s2.cue !== 'Touch it.') {
      throw new Error('Station 2 state wrong: ' + JSON.stringify(s2));
    }

    // Open burning Moby-Dick: "Touch it." hides, Continue appears, and long quote overlaps ZERO other books
    await page.keyboard.press('Enter');
    await page.waitForSelector('.ph-stone-card .ph-card-next');
    const cardCheck = await page.evaluate(() => {
      const cards = [...document.querySelectorAll('.ph-stone-card')];
      const cr = cards[0].getBoundingClientRect();
      const horizonY = window.innerHeight * 0.74;
      const overlaps = [...document.querySelectorAll('.ph-stone:not(.is-lit)')].filter((el) => {
        const r = el.getBoundingClientRect();
        return !(cr.right < r.left || cr.left > r.right || cr.bottom < r.top || cr.top > r.bottom);
      }).map((el) => el.textContent.trim());
      const belowHorizon = [...document.querySelectorAll('.ph-stone')].filter((el) => el.getBoundingClientRect().bottom > horizonY).map((el) => el.textContent.trim());
      const cueHidden = document.querySelector('.ph-cue')?.hidden === true;
      return { count: cards.length, overlaps, belowHorizon, cueHidden };
    });
    if (cardCheck.count !== 1 || !cardCheck.cueHidden || cardCheck.overlaps.length || cardCheck.belowHorizon.length) {
      throw new Error('Station 2 opened card check failed: ' + JSON.stringify(cardCheck));
    }

    // Continue into Station 3: Tab from editor lands on Quote before Continue; Quote moves passage into sheet without jumping sheet left edge, hides right card and cue; Undo brings card back cleanly
    await page.locator('.ph-card-next').click();
    await page.waitForSelector('.ph-s3 .ph-editor');
    await page.locator('.ph-editor').focus();
    await page.keyboard.press('Tab');
    if (!(await page.evaluate(() => document.activeElement?.classList?.contains('ph-quote-btn')))) {
      throw new Error('Tab from Station 3 editor should land on Quote before Continue');
    }
    const sheetBeforeLeft = await page.evaluate(() => document.querySelector('.ph-sheet').getBoundingClientRect().left);
    await page.locator('.ph-quote-btn').click();
    const sheetAfterLeft = await page.evaluate(() => document.querySelector('.ph-sheet').getBoundingClientRect().left);
    if (Math.abs(sheetAfterLeft - sheetBeforeLeft) > 2) {
      throw new Error(`Station 3 sheet jumped horizontally on Quote: ${sheetBeforeLeft} -> ${sheetAfterLeft}`);
    }
    if (!(await page.evaluate(() => document.querySelector('.ph-carry')?.hidden === true && document.querySelector('.ph-s3 .ph-cue')?.hidden === true))) {
      throw new Error('Right quote card and Station 3 cue should hide once quoted into the sheet');
    }
    await page.locator('.ph-unquote-btn').click();
    if (!(await page.evaluate(() => document.querySelector('.ph-carry')?.hidden === false && document.querySelector('.ph-sheet-quote')?.hidden === true))) {
      throw new Error('Undo in the sheet did not bring back the quote card');
    }
    await page.locator('.ph-quote-btn').click();
    await page.setViewportSize({ width: 960, height: 640 });
    const s3Quote = await page.evaluate(() => {
      const q = document.querySelector('.ph-sheet-quote');
      const undo = document.querySelector('.ph-unquote-btn');
      const ed = document.querySelector('.ph-editor');
      const btn = document.querySelector('.ph-continue');
      const qr = q.getBoundingClientRect(), ur = undo.getBoundingClientRect(), er = ed.getBoundingClientRect(), br = btn.getBoundingClientRect();
      return {
        visible: !q.hidden && qr.top >= 0 && qr.bottom <= window.innerHeight + 1 && qr.height >= 40,
        undoVisible: ur.top >= qr.top - 1 && ur.bottom <= qr.bottom + 1 && ur.height >= 14,
        editorFits: er.height >= 80 && er.bottom <= window.innerHeight + 1,
        continueFits: br.top >= 0 && br.bottom <= window.innerHeight + 1 && br.height >= 28,
        quoteText: document.querySelector('.ph-sq-text')?.textContent || '',
        srcText: document.querySelector('.ph-sq-src')?.textContent || '',
        editorVal: ed.value || '',
      };
    });
    if (!s3Quote.visible || !s3Quote.undoVisible || !s3Quote.editorFits || !s3Quote.continueFits || !s3Quote.quoteText.startsWith('\u201c') || !s3Quote.srcText.includes('Moby-Dick, Loomings') || /[>*]/.test(s3Quote.editorVal)) {
      throw new Error('Station 3 quote failed layout or formatting at 960x640: ' + JSON.stringify(s3Quote));
    }
    await page.setViewportSize({ width: 1280, height: 800 });
    const rawDraft = '    Indented line kept verbatim';
    await page.locator('.ph-editor').fill(rawDraft);

    // Navigating back to Station 2 and forward to Station 3 preserves the draft verbatim
    await page.locator('.ph-continue').focus();
    await page.keyboard.press('ArrowLeft');
    await page.waitForSelector('.ph-s2 .ph-sky');
    await page.keyboard.press('ArrowRight');
    await page.waitForSelector('.ph-s3 .ph-editor');
    if (await page.locator('.ph-editor').inputValue() !== rawDraft) throw new Error('Draft lost on back/forward navigation');

    // Mock delayed 500 on POST /api/notes/file: Left/Escape blocked while pending, and Go->Back retains draft for retry
    let failCount = 2, releaseSave = null;
    await page.route('**/api/notes/file', async (route) => {
      if (route.request().method() === 'POST' && failCount > 0) {
        failCount--;
        await new Promise((r) => { releaseSave = r; });
        await route.fulfill({ status: 500, contentType: 'application/json', body: JSON.stringify({ error: 'Disk full' }) });
        return;
      }
      await route.continue();
    });
    await page.locator('.ph-continue').click();
    await page.waitForFunction(() => document.querySelector('.ph-continue')?.disabled === true);
    await page.keyboard.press('ArrowLeft');
    await page.keyboard.press('Escape');
    if (!(await page.locator('.ph-s3 .ph-editor').isVisible())) throw new Error('Navigation or Escape bypassed pending save guard');
    if (releaseSave) releaseSave();
    await page.waitForSelector('.ph-save-err:not([hidden])');
    if (await page.locator('.ph-editor').inputValue() !== rawDraft) throw new Error('Draft lost after failed save');

    // Simulate desktop Go -> Back during a pending 500 save, reopen via router and edit BEFORE releasing the old 500:
    // the late 500 must NOT overwrite the newer draft.
    releaseSave = null;
    await page.locator('.ph-continue').click();
    await page.waitForFunction(() => document.querySelector('.ph-continue')?.disabled === true);
    await page.evaluate(() => window.AX.commands.run('back'));
    await page.waitForSelector('.page.library');
    await page.evaluate(() => window.AX.go('#pharos?station=3'));
    await page.waitForSelector('.ph-s3 .ph-editor');
    if (await page.locator('.ph-editor').inputValue() !== rawDraft) throw new Error('Draft lost across Go -> Back during pending save');
    const updatedDraft = rawDraft + '\n    Second line after reopen';
    await page.locator('.ph-editor').fill(updatedDraft);
    if (releaseSave) releaseSave();
    await page.waitForTimeout(150);
    if (await page.evaluate(() => sessionStorage.getItem('pharos.draft')) !== updatedDraft) {
      throw new Error('Late 500 response overwrote newer draft in sessionStorage');
    }

    // Retry succeeds, saves verbatim updated content, and glides into Sunrise -> Make it yours -> Library
    await page.locator('.ph-continue').click();
    await page.waitForSelector('.ph-sunrise .ph-sunrise-next', { timeout: 6000 });
    await page.locator('.ph-sunrise-next').click();
    await page.waitForSelector('.ph-setup .ph-open-lib', { timeout: 6000 });
    await page.locator('.ph-open-lib').click();
    await page.waitForSelector('.page.library', { timeout: 6000 });
    const savedNote = await page.evaluate(async () => {
      const { api } = await import('/ui/js/archive.js');
      const list = await api('GET', '/api/notes/list');
      const first = (list.notes || [])[0];
      const full = first ? await api('GET', '/api/notes/file?path=' + encodeURIComponent(first.path)) : null;
      return {
        theme: document.documentElement.dataset.theme,
        light: document.documentElement.dataset.light,
        title: full?.note?.title ?? first?.title ?? null,
        content: full?.note?.content ?? null,
      };
    });
    const expectedQuote = s3Quote.quoteText.slice(1, -1);
    const expectedSaved = `> "${expectedQuote}"\n> \u2014 *Moby-Dick*, Loomings\n\n${updatedDraft}`;
    if (savedNote.content !== expectedSaved) throw new Error('Saved note content mismatch: ' + JSON.stringify(savedNote.content));
    if (savedNote.title !== 'Indented line kept verbatim') throw new Error('Note title should come from first own words: ' + JSON.stringify(savedNote.title));
    if (savedNote.theme !== 'legenda' || savedNote.light !== 'night') throw new Error('Pharos altered theme/light: ' + JSON.stringify(savedNote));

    if (errors.length) throw new Error('Page errors: ' + errors.join(' | '));
    await ctx.close();
  });

  await runner.check('Skip/Escape after marking with starter Moby-Dick leaves zero annotations/notes and preserves direct-entry lastPlace', async () => {
    const ctx = await browser.newContext({ viewport: { width: 1280, height: 800 }, reducedMotion: 'reduce' });
    await authenticateContext(ctx, srv);
    const page = await ctx.newPage();
    page.setDefaultTimeout(process.env.CI ? 20000 : 10000);

    // Install starter Moby-Dick and save a Reader lastPlace
    await page.goto(`${srv.baseUrl}/ui/index.html?fresh&nohint#library`);
    await page.waitForSelector('.page.library');
    const before = await page.evaluate(async () => {
      const { api } = await import('/ui/js/archive.js');
      const { work } = await api('POST', '/api/starters/moby-dick');
      const target = '#reader/t-' + work.id.slice(2) + '-1';
      window.AX.store.set('lastPlace', target);
      const notes = await api('GET', '/api/notes/list');
      const health = await api('GET', '/api/health');
      return { target, notes: (notes.notes || []).length, anns: health?.counts?.annotations ?? 0 };
    });

    // Direct entry to Station 1 in a fresh tab (no back history), mark a sentence, then Escape in Station 2
    const tab = await ctx.newPage();
    await tab.goto(`${srv.baseUrl}/ui/index.html?nohint#pharos?station=1`);
    await tab.waitForSelector('.ph-s1 .ph-spread .ph-sent');
    await tab.keyboard.press('Enter');
    await tab.waitForSelector('.ph-s2 .ph-sky .ph-stone.is-lit', { timeout: 6000 });
    await tab.keyboard.press('Escape');
    await tab.waitForFunction(() => !document.body.classList.contains('in-pharos'));

    const after = await tab.evaluate(async () => {
      const { api } = await import('/ui/js/archive.js');
      const notes = await api('GET', '/api/notes/list');
      const health = await api('GET', '/api/health');
      return {
        lastPlace: window.AX?.store?.get('lastPlace', null),
        notes: (notes.notes || []).length,
        anns: health?.counts?.annotations ?? 0,
      };
    });
    if (after.anns !== before.anns || after.notes !== before.notes) {
      throw new Error(`Escape left permanent archive writes: before=${JSON.stringify(before)} after=${JSON.stringify(after)}`);
    }
    if (!String(after.lastPlace || '').startsWith('#reader/')) {
      throw new Error('Direct-entry Escape replaced saved Reader lastPlace: ' + after.lastPlace);
    }

    // Complete all three stations with starter Moby-Dick installed: highlight must appear on the exact sentence in Reader after reload
    await tab.goto(`${srv.baseUrl}/ui/index.html?nohint#pharos?station=1`);
    await tab.waitForSelector('.ph-s1 .ph-spread .ph-sent');
    await tab.keyboard.press('Enter'); // marks sentence 1 ("Some years ago...")
    await tab.waitForSelector('.ph-s2 .ph-sky .ph-stone.is-lit', { timeout: 6000 });
    await tab.keyboard.press('Enter');
    await tab.waitForSelector('.ph-stone-card .ph-card-next');
    await tab.locator('.ph-card-next').click();
    await tab.waitForSelector('.ph-s3 .ph-editor');
    await tab.locator('.ph-continue').click();
    await tab.waitForSelector('.ph-sunrise .ph-sunrise-next', { timeout: 6000 });
    await tab.locator('.ph-sunrise-next').click();
    await tab.waitForSelector('.ph-setup .ph-open-lib', { timeout: 6000 });
    await tab.locator('.ph-open-lib').click();
    await tab.waitForFunction(() => !document.body.classList.contains('in-pharos'), { timeout: 6000 });

    await tab.goto(`${srv.baseUrl}/ui/index.html?nohint${before.target}`);
    await tab.reload();
    await tab.waitForSelector('mark.hl', { timeout: 10000 });
    const expected = 'Some years ago\u2014never mind how long precisely\u2014having little or no money in my purse, and nothing particular to interest me on shore, I thought I would sail about a little and see the watery part of the world.';
    const hlText = await tab.evaluate(() => [...document.querySelectorAll('mark.hl')].map((m) => m.textContent).join('').replace(/\u00AD/g, '').replace(/\u00A0/g, ' ').trim());
    if (hlText !== expected) throw new Error('Completed mark mismatch in Reader: ' + hlText);
    await ctx.close();
  });

  await runner.check('Phone viewport and desktop-to-phone resize keep opened quotation clear of all stones and cursor visible', async () => {
    const ctx = await browser.newContext({ viewport: { width: 1280, height: 800 }, reducedMotion: 'reduce' });
    await authenticateContext(ctx, srv);
    const page = await ctx.newPage();
    page.setDefaultTimeout(process.env.CI ? 20000 : 10000);

    // Open Station 2 card at desktop width, then resize to phone width without reloading
    await page.goto(`${srv.baseUrl}/ui/index.html?fresh&nohint#pharos?station=2&opened=1`);
    await page.waitForSelector('.ph-stone-card');
    await page.setViewportSize({ width: 390, height: 844 });
    await page.waitForTimeout(150);
    const phoneCheck = await page.evaluate(() => {
      const cr = document.querySelector('.ph-stone-card').getBoundingClientRect();
      const overlaps = [...document.querySelectorAll('.ph-stone')].filter((el) => {
        const r = el.getBoundingClientRect();
        return !(cr.right < r.left || cr.left > r.right || cr.bottom < r.top || cr.top > r.bottom);
      }).map((el) => el.textContent.trim());
      return { ov: document.documentElement.scrollWidth > window.innerWidth + 1, overlaps };
    });
    if (phoneCheck.ov || phoneCheck.overlaps.length) throw new Error('Resized phone station 2 check failed: ' + JSON.stringify(phoneCheck));

    await page.goto(`${srv.baseUrl}/ui/index.html?nohint#pharos?station=1`);
    await page.waitForSelector('.ph-s1 .ph-spread .ph-sent');
    for (let i = 0; i < 14; i++) await page.keyboard.press('ArrowDown');
    const aimedVisible = await page.evaluate(() => {
      const a = document.querySelector('.ph-sent.is-aim');
      return Boolean(a && a.offsetParent !== null);
    });
    if (!aimedVisible) throw new Error('Phone keyboard cursor moved onto a hidden sentence');

    await page.goto(`${srv.baseUrl}/ui/index.html?nohint#pharos?station=3`);
    await page.waitForSelector('.ph-s3 .ph-editor');
    if (await page.evaluate(() => document.documentElement.scrollWidth > window.innerWidth + 1)) throw new Error('Phone station 3 overflow');
    await ctx.close();
  });

  await runner.check('Compact desktop (1024x677) keeps Station 2 stars & Continue visible, and Station 3 quit keeps note and reopens empty', async () => {
    const ctx = await browser.newContext({ viewport: { width: 1024, height: 677 }, reducedMotion: 'reduce' });
    await authenticateContext(ctx, srv);
    const page = await ctx.newPage();
    page.setDefaultTimeout(process.env.CI ? 20000 : 10000);

    await page.goto(`${srv.baseUrl}/ui/index.html?fresh&nohint#pharos?station=2&opened=1`);
    await page.waitForSelector('.ph-stone-card .ph-card-next');
    const s2Compact = await page.evaluate(() => {
      const card = document.querySelector('.ph-stone-card')?.getBoundingClientRect();
      const foot = document.querySelector('.ph-stone-foot')?.getBoundingClientRect();
      const moby = document.querySelector('.ph-stone.is-lit .ph-gem')?.getBoundingClientRect();
      const dante = [...document.querySelectorAll('.ph-stone:not(.is-lit)')].find((el) => /Divine Comedy/i.test(el.textContent || ''))?.getBoundingClientRect();
      const overlapDante = Boolean(moby && dante && !(moby.right < dante.left || moby.left > dante.right || moby.bottom < dante.top || moby.top > dante.bottom));
      const horizonY = window.innerHeight * 0.74;
      const cardOverlaps = [...document.querySelectorAll('.ph-stone:not(.is-lit)')].filter((el) => {
        const r = el.getBoundingClientRect();
        return Boolean(card && !(card.right < r.left || card.left > r.right || card.bottom < r.top || card.top > r.bottom));
      }).map((el) => el.textContent.trim());
      const belowHorizon = [...document.querySelectorAll('.ph-stone')].filter((el) => el.getBoundingClientRect().bottom > horizonY).map((el) => el.textContent.trim());
      return {
        footInsideCard: Boolean(card && foot && foot.top >= card.top && foot.bottom <= card.bottom + 1),
        footInView: Boolean(foot && foot.bottom <= window.innerHeight + 1),
        overlapDante,
        cardOverlaps,
        belowHorizon,
      };
    });
    if (!s2Compact.footInsideCard || !s2Compact.footInView || s2Compact.overlapDante || s2Compact.cardOverlaps.length || s2Compact.belowHorizon.length) {
      throw new Error('Compact 1024x677 Station 2 check failed: ' + JSON.stringify(s2Compact));
    }

    // Station 3: editor marks itself kept for clean quit; closing the window keeps the quoted + typed words as a real note,
    // and reopening The Pharos in a new window starts with an empty sheet so it never replays over a note later.
    await page.locator('.ph-card-next').click();
    await page.waitForSelector('.ph-s3 .ph-editor');
    await page.locator('.ph-quote-btn').click();
    const half = 'Ishmael goes to sea whenever November';
    await page.locator('.ph-editor').fill(half);
    const keptAttr = await page.locator('.ph-editor').getAttribute('data-kept');
    if (keptAttr !== '1') throw new Error('Station 3 editor missing data-kept="1": ' + JSON.stringify(keptAttr));
    await page.close({ runBeforeUnload: true });

    const tab2 = await ctx.newPage();
    await tab2.goto(`${srv.baseUrl}/ui/index.html?nohint#pharos?station=3`);
    await tab2.waitForSelector('.ph-s3 .ph-editor');
    const savedOnQuit = await tab2.evaluate(async (expected) => {
      const deadline = Date.now() + 8000;
      while (Date.now() < deadline) {
        const res = await fetch('/api/notes/list');
        const list = (await res.json()).notes || [];
        for (const n of list) {
          const full = await (await fetch('/api/notes/file?path=' + encodeURIComponent(n.path))).json();
          if (full?.note?.content?.includes(expected)) return full.note.content;
        }
        await new Promise((r) => setTimeout(r, 150));
      }
      return '';
    }, half);
    if (!savedOnQuit.includes(half) || !savedOnQuit.includes('Moby-Dick')) {
      throw new Error('Station 3 quoted draft was not saved as a note on quit: ' + JSON.stringify(savedOnQuit));
    }
    const reopened = await tab2.evaluate(() => ({
      val: document.querySelector('.ph-s3 .ph-editor')?.value || '',
      quoted: !document.querySelector('.ph-sheet-quote')?.hidden,
      carryHidden: Boolean(document.querySelector('.ph-carry')?.hidden),
    }));
    if (reopened.val !== '' || reopened.quoted || reopened.carryHidden) {
      throw new Error('Station 3 reopened after quit should start empty: ' + JSON.stringify(reopened));
    }
    await ctx.close();
  });

  await runner.check('Empty archive: deferred mark lands in Moby-Dick Loomings when ten books arrive later, opens at Loomings, and quote-only note avoids Untitled', async () => {
    const emptySrv = await startRealServer();
    try {
      const ctx = await browser.newContext({ viewport: { width: 1280, height: 800 }, reducedMotion: 'reduce' });
      await authenticateContext(ctx, emptySrv);
      const page = await ctx.newPage();
      page.setDefaultTimeout(process.env.CI ? 30000 : 15000);
      await page.route('**/api/import/found', (r) => r.fulfill({ status: 200, contentType: 'application/json', body: '{"obsidian":[],"calibre":[],"zotero":[],"books":[]}' }));

      // Start in an empty archive, mark sentence 1 ("Some years ago..."), quote it with no own text yet, then bring ten books in on Setup
      await page.goto(`${emptySrv.baseUrl}/ui/index.html?fresh&nohint#pharos?station=1`);
      await page.waitForSelector('.ph-s1 .ph-spread .ph-sent');
      const navLabels = await page.evaluate(() => ({
        skip: document.querySelector('.ph-skip')?.textContent?.trim(),
        leave: document.querySelector('.ph-leave')?.textContent?.trim(),
      }));
      if (navLabels.skip !== 'Next' || navLabels.leave !== 'Skip welcome') {
        throw new Error('Unexpected Pharos nav labels: ' + JSON.stringify(navLabels));
      }
      await page.keyboard.press('Enter');
      await page.waitForSelector('.ph-s2 .ph-sky .ph-stone.is-lit', { timeout: 6000 });
      await page.keyboard.press('Enter');
      await page.waitForSelector('.ph-stone-card .ph-card-next');
      await page.locator('.ph-card-next').click();
      await page.waitForSelector('.ph-s3 .ph-editor');
      await page.locator('.ph-quote-btn').click();
      await page.locator('.ph-continue').click();
      await page.waitForSelector('.ph-sunrise .ph-sunrise-next', { timeout: 6000 });
      await page.locator('.ph-sunrise-next').click();
      await page.waitForSelector('.ph-setup .ph-bring', { timeout: 10000 });
      await page.locator('.ph-bring', { hasText: 'Bring them in' }).click();
      await page.waitForSelector('.ph-ten-done .ph-ten-shown', { timeout: 25000 });

      // Quote-only note must never be titled Untitled or the quotation itself, and Moby-Dick becomes the opening book for Reader and Library
      const noteInfo = await page.evaluate(async () => {
        const { api } = await import('/ui/js/archive.js');
        const list = await api('GET', '/api/notes/list');
        const first = (list.notes || [])[0];
        const moby = (window.ALEXANDRIA?.works || []).find((w) => /moby[- ]dick/i.test(w.title || ''));
        return {
          title: first?.title || null,
          mobyId: moby?.id || null,
          lastReader: window.AX?.store?.get('last.reader', null),
          libSel: window.AX?.store?.get('libSel', null),
        };
      });
      if (!noteInfo.title || /^untitled/i.test(noteInfo.title) || /Some years ago/i.test(noteInfo.title)) {
        throw new Error('Quote-only note had bad title: ' + JSON.stringify(noteInfo));
      }
      if (!noteInfo.mobyId) throw new Error('Moby-Dick missing after Bring them in');
      if (noteInfo.libSel !== noteInfo.mobyId || !String(noteInfo.lastReader || '').includes(noteInfo.mobyId.slice(2))) {
        throw new Error('Moby-Dick should be selected for Library and Reader after Pharos Bring them in: ' + JSON.stringify(noteInfo));
      }

      // Opening Moby-Dick by workId (not chapter id) lands directly on Loomings with the marked sentence highlighted
      await page.evaluate((id) => window.AX.go('#reader/' + id), noteInfo.mobyId);
      await page.waitForSelector('mark.hl', { timeout: 12000 });
      const opened = await page.evaluate(() => {
        const clean = (s) => String(s || '').replace(/\u00AD/g, '').replace(/\u00A0/g, ' ').replace(/\s+/g, ' ').trim();
        const hostText = clean(document.querySelector('.reading-host, .page.reader, #main')?.textContent);
        const hl = clean([...document.querySelectorAll('mark.hl')].map((m) => m.textContent).join(''));
        return { hostText, hl };
      });
      const expected = 'Some years ago\u2014never mind how long precisely\u2014having little or no money in my purse, and nothing particular to interest me on shore, I thought I would sail about a little and see the watery part of the world.';
      if (!/Call\s*me\s*Ishmael/i.test(opened.hostText) || !/Loomings/i.test(opened.hostText) || opened.hl !== expected) {
        throw new Error('Moby-Dick did not open at Loomings with deferred mark: ' + JSON.stringify({ hl: opened.hl, sample: opened.hostText.slice(0, 120) }));
      }
      await ctx.close();
    } finally {
      await emptySrv.stop(true).catch(() => {});
    }
  });
} finally {
  await browser?.close().catch(() => {});
  await srv?.stop(true).catch(() => {});
}

process.exit(runner.finish() ? 1 : 0);
