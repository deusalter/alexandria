#!/usr/bin/env node
// UI test: The Pharos three hand-driven stations (reading Moby-Dick, ten books in the sky,
// writing beside the waiting mark), keyboard + phone + reduced motion, real note saved silently.
import { authenticateContext, createRunner, launchBrowser, startRealServer } from './ui-harness.mjs';

const runner = createRunner();
let srv = null;
let browser = null;

try {
  srv = await startRealServer();
  browser = await launchBrowser();

  await runner.check('Three stations work by keyboard: mark real Moby-Dick, touch sky stone once without overlap, quote and save note', async () => {
    const ctx = await browser.newContext({ viewport: { width: 1280, height: 800 }, reducedMotion: 'no-preference' });
    await authenticateContext(ctx, srv);
    const page = await ctx.newPage();
    page.setDefaultTimeout(process.env.CI ? 20000 : 10000);
    const errors = [];
    page.on('pageerror', (e) => errors.push(e.message));

    await page.goto(`${srv.baseUrl}/ui/index.html?fresh&nohint&theme=legenda&light=night#library`);
    await page.waitForSelector('.page.library');

    await page.goto(`${srv.baseUrl}/ui/index.html?nohint&theme=legenda&light=night#pharos?step=2`);
    await page.waitForSelector('.page.pharos .ph-canvas');
    await page.keyboard.press('ArrowRight');

    // Station 1: real Moby-Dick Chapter 1 spread, zero invented text, large guidance
    await page.waitForSelector('.ph-s1 .ph-spread .ph-sent');
    const s1 = await page.evaluate(() => {
      const text = document.querySelector('.ph-spread')?.textContent || '';
      const cue = document.querySelector('.ph-cue')?.textContent?.trim() || '';
      const cuePx = parseFloat(getComputedStyle(document.querySelector('.ph-cue')).fontSize);
      const pages = document.querySelectorAll('.ph-page').length;
      const gutter = Boolean(document.querySelector('.ph-gutter'));
      return { text, cue, cuePx, pages, gutter };
    });
    if (!s1.text.includes('Call me Ishmael') || !s1.text.includes('Some years ago')) {
      throw new Error('Station 1 must show real Moby-Dick opening prose');
    }
    if (/Salt Assize|Ines Quarrie/i.test(s1.text)) throw new Error('Invented text found in Station 1');
    if (s1.cue !== 'Draw over a sentence.') throw new Error('Unexpected Station 1 cue: ' + s1.cue);
    if (s1.cuePx < 18) throw new Error('Station 1 cue too small: ' + s1.cuePx);
    if (s1.pages !== 2 || !s1.gutter) throw new Error('Station 1 must render two pages with a real gutter');

    // Keyboard arrows choose a sentence and Enter marks it -> rises automatically into Station 2
    await page.keyboard.press('ArrowDown');
    await page.keyboard.press('Enter');
    await page.waitForSelector('.ph-s1 .ph-sent.is-marked');
    await page.waitForSelector('.ph-s2 .ph-sky .ph-stone.is-lit', { timeout: 6000 });

    // Station 2: 10 starter books, zero connecting lines, only Moby-Dick burning
    const s2 = await page.evaluate(() => {
      const stones = [...document.querySelectorAll('.ph-stone')];
      const lit = stones.filter((el) => el.classList.contains('is-lit'));
      const lines = document.querySelectorAll('.ph-sky line, .ph-sky path').length;
      const cue = document.querySelector('.ph-cue')?.textContent?.trim() || '';
      return { count: stones.length, litCount: lit.length, litText: lit[0]?.textContent?.trim() || '', lines, cue };
    });
    if (s2.count !== 10) throw new Error(`Expected 10 starter books in sky, got ${s2.count}`);
    if (s2.litCount !== 1 || !/Moby-Dick/i.test(s2.litText)) throw new Error('Only Moby-Dick should burn: ' + JSON.stringify(s2));
    if (s2.lines !== 0) throw new Error('Station 2 must have zero connecting lines between books');
    if (s2.cue !== 'Touch it.') throw new Error('Unexpected Station 2 cue: ' + s2.cue);

    // Touch / Enter on burning Moby-Dick opens the marked sentence ONCE without overlapping any other book
    await page.keyboard.press('Enter');
    await page.waitForSelector('.ph-stone-card');
    const cardCheck = await page.evaluate(() => {
      const cards = [...document.querySelectorAll('.ph-stone-card')];
      const cr = cards[0].getBoundingClientRect();
      const overlaps = [...document.querySelectorAll('.ph-stone:not(.is-lit)')].filter((el) => {
        const r = el.getBoundingClientRect();
        return !(cr.right < r.left || cr.left > r.right || cr.bottom < r.top || cr.top > r.bottom);
      }).map((el) => el.textContent.trim());
      return { count: cards.length, text: cards[0].textContent.trim(), overlaps };
    });
    if (cardCheck.count !== 1) throw new Error('Marked sentence should open once, got ' + cardCheck.count);
    if (cardCheck.overlaps.length) throw new Error('Opened quote overlaps books: ' + cardCheck.overlaps.join(', '));

    // Station 3 opens after a calm breath
    await page.waitForSelector('.ph-s3 .ph-editor', { timeout: 6000 });
    const s3Cue = await page.locator('.ph-cue').textContent();
    if (s3Cue?.trim() !== 'Now write.') throw new Error('Unexpected Station 3 cue: ' + s3Cue);

    // Quoting inserts the real marked sentence + Moby-Dick source
    await page.locator('.ph-quote-btn').click();
    await page.locator('.ph-editor').type('Water as a cure for November.');
    const editorVal = await page.locator('.ph-editor').inputValue();
    if (!editorVal.includes('Moby-Dick') || !editorVal.includes('Water as a cure for November.')) {
      throw new Error('Quote and typed line missing from Station 3 editor: ' + editorVal);
    }

    // Continue silently saves the real note and leaves Pharos without changing theme or lastPlace
    await page.locator('.ph-continue').click();
    await page.waitForSelector('.page.library', { timeout: 6000 });

    const after = await page.evaluate(async () => {
      const { api } = await import('/ui/js/archive.js');
      const list = await api('GET', '/api/notes/list');
      return {
        theme: document.documentElement.dataset.theme,
        light: document.documentElement.dataset.light,
        lastPlace: window.AX?.store?.get('lastPlace', null),
        notesCount: (list.notes || []).length,
      };
    });
    if (after.theme !== 'legenda' || after.light !== 'night') throw new Error('Pharos altered theme/light: ' + JSON.stringify(after));
    if (after.lastPlace && String(after.lastPlace).startsWith('#pharos')) throw new Error('Pharos overwrote lastPlace: ' + after.lastPlace);
    if (after.notesCount < 1) throw new Error('Station 3 did not save the written note');

    // Skip from Station 1 leaves cleanly without saving another note
    await page.goto(`${srv.baseUrl}/ui/index.html?nohint&theme=legenda&light=night#pharos?station=1`);
    await page.waitForSelector('.ph-s1 .ph-spread');
    await page.locator('.ph-skip').click();
    await page.waitForSelector('.page.library');
    const afterSkip = await page.evaluate(async () => {
      const { api } = await import('/ui/js/archive.js');
      const list = await api('GET', '/api/notes/list');
      return (list.notes || []).length;
    });
    if (afterSkip !== after.notesCount) throw new Error('Skip must not save any note');

    if (errors.length) throw new Error('Page errors: ' + errors.join(' | '));
    await ctx.close();
  });

  await runner.check('Phone viewport and reduced motion render all three stations without overflow', async () => {
    const ctx = await browser.newContext({ viewport: { width: 390, height: 844 }, reducedMotion: 'reduce' });
    await authenticateContext(ctx, srv);
    const page = await ctx.newPage();
    page.setDefaultTimeout(process.env.CI ? 20000 : 10000);
    const errors = [];
    page.on('pageerror', (e) => errors.push(e.message));

    for (const st of [1, 2, 3]) {
      await page.goto(`${srv.baseUrl}/ui/index.html?fresh&nohint#pharos?station=${st}`);
      await page.waitForSelector(`.ph-s${st}`);
      const ov = await page.evaluate(() => document.documentElement.scrollWidth > window.innerWidth + 1);
      if (ov) throw new Error(`Phone horizontal overflow on station ${st}`);
    }
    if (errors.length) throw new Error('Page errors: ' + errors.join(' | '));
    await ctx.close();
  });
} finally {
  await browser?.close().catch(() => {});
  await srv?.stop(true).catch(() => {});
}

process.exit(runner.finish() ? 1 : 0);
