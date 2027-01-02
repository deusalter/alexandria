import { fileURLToPath } from 'node:url';
import { at, equal, kept, ok, openReader, ensurePages } from './helpers/reader.mjs';
import { prepare } from './looks/team-against.mjs';

const t = await openReader(['w-moby-dick', 'w-leaves-of-grass']), { check } = t.runner;
await prepare(t.dir);
await t.restart();
const book = '#reader/t-moby-dick-1', face = '.type-line [data-k=face]';
const pick = (p, name) => p.locator('.faces').getByRole('button', { name, exact: true });
const letters = p => p.locator('.page-run .book .column').first().evaluate(el => getComputedStyle(el).fontFamily);
const adjustment = el => el.first().evaluate(x => getComputedStyle(x).fontSizeAdjust);
const open = async p => { await p.keyboard.press('Alt+y'); if (await p.locator('.desk-host').count()) await p.click(face); await p.waitForSelector('.faces-rule svg'); };

await check('preview is temporary, matches the page size and holds the top line, including after a reload', async () => {
  const p = await t.page(book, { w: 1920, h: 1080, scroll: true });
  const old = await letters(p);
  ok(!await p.evaluate(() => performance.getEntriesByType('resource').some(r => /open-dyslexic|atkinson-hyperlegible|source-sans-3/.test(r.name))), 'an unused face was fetched');
  await open(p);
  const row = p.locator('.face-option b').first();
  ok((await row.textContent()).includes('Some years ago'), 'the first sentence stands alone');
  equal(await row.evaluate(b => parseFloat(getComputedStyle(b).fontSize)), await p.evaluate(() => AX.state.page.flow.geo.read), 'the sample uses the page size');
  await pick(p, 'Literata').hover();
  ok((await letters(p)).includes('Page Literata'), 'the page did not change: ' + await letters(p));
  equal(await adjustment(pick(p, 'Literata').locator('b')), '0.47', 'fallback letters in the samples');
  await p.keyboard.press('Escape');
  equal(await letters(p), old, 'Escape restores the page');
  ok(await p.locator('.type-line').isHidden(), 'one Escape closes Type');
  await p.locator('.page-run').evaluate(el => { el.scrollTop = 1450; });
  await p.waitForFunction(() => AX.state.page.flow.place()?.block);
  const here = await at(p);
  await open(p);
  await pick(p, 'This book').click();
  await pick(p, 'OpenDyslexic').click();
  await p.waitForSelector('.book.ragged');
  equal(await adjustment(p.locator('.book .column')), '0.47', 'fallback letters in the book');
  const now = await at(p);
  equal([now.block, now.at], [here.block, here.at], 'same words after choosing');
  await p.getByRole('radio', { name: 'Even' }).click();
  await p.waitForSelector('.book:not(.ragged)');
  await kept(p, 'OpenDyslexic');
  await p.reload(); await p.waitForSelector('.book:not(.ragged) .blk');
  ok((await letters(p)).includes('OpenDyslexic'), 'the choice was lost');
  await p.evaluate(() => { location.hash = '#reader/t-leaves-of-grass-16'; });
  await p.waitForSelector('.book .stanza');
  equal(await letters(p), old, 'one book changed another');
});

await check('Type sheet samples stop at the first verse line or sentence on whole words', async () => {
  const p = await t.page('#reader/t-leaves-of-grass-16', { w: 1920, h: 1080, scroll: true });
  await p.waitForSelector('.book .stanza');
  await open(p);
  const sample = await p.locator('.face-option b').first().textContent();
  equal(sample, 'Me imperturbe, standing at ease in Nature,', 'verse sample ran into the next line: ' + JSON.stringify(sample));
  ok(!sample.includes('Master'), 'next verse line leaked into Type sheet sample');
  await p.keyboard.press('Escape');

  const cases = await p.evaluate(async () => {
    const { sampleLine } = await import('/ui/js/face-list.js');
    return {
      dante: sampleLine('Midway upon the journey of our life\nI found myself within a forest dark,\nFor the straightforward pathway had been lost.'),
      prose: sampleLine('The pale Usher—threadbare in coat, heart, body, and brain; I see him now. He was ever dusting his old lexicons.'),
      abbrev: sampleLine('In 1851, Dr. Melville wrote a book about a whale. Later he moved inland.'),
      ellipsis: sampleLine('They walked slowly down the corridor... then stopped at the iron gate. Another line follows.'),
      longLine: sampleLine('A very long opening clause without any period at all that keeps going past one hundred and twenty characters into the next word boundary cleanly'),
      cjk: sampleLine('国境の長いトンネルを抜けると雪国であった。夜の底が白くなった。'),
    };
  });
  equal(cases.dante, 'Midway upon the journey of our life', 'Dante verse stops before line 2');
  equal(cases.prose, 'The pale Usher—threadbare in coat, heart, body, and brain; I see him now.', 'prose stops after first sentence');
  equal(cases.abbrev, 'In 1851, Dr. Melville wrote a book about a whale.', 'abbreviation does not split sentence');
  equal(cases.ellipsis, 'They walked slowly down the corridor... then stopped at the iron gate.', 'ellipsis before lowercase does not split sentence');
  ok(cases.longLine.length <= 120 && !cases.longLine.endsWith(' ') && cases.longLine.endsWith('the'), 'long line cuts on a whole word: ' + JSON.stringify(cases.longLine));
  equal(cases.cjk, '国境の長いトンネルを抜けると雪国であった。', 'CJK stops at first sentence');

  // A chapter whose first block is a heading skips the heading and samples the reading block that follows.
  await p.evaluate(() => { location.hash = '#reader/t-moby-dick-pre-1'; });
  await p.waitForSelector('.book[data-text="t-moby-dick-pre-1"] .blk-h');
  await open(p);
  const usher = await p.locator('.face-option b').first().textContent();
  equal(usher, 'The pale Usher—threadbare in coat, heart, body, and brain; I see him now.', 'heading block was used instead of the prose after it: ' + JSON.stringify(usher));
  await p.keyboard.press('Escape');

  await p.evaluate(() => { location.hash = '#reader/t-leaves-of-grass-1'; });
  await p.waitForSelector('.book[data-text="t-leaves-of-grass-1"] .blk-h');
  await open(p);
  const whitman = await p.locator('.face-option b').first().textContent();
  equal(whitman, 'Come, said my soul,', 'heading block was used instead of the verse line after it: ' + JSON.stringify(whitman));
  await p.keyboard.press('Escape');
});

await check('Look keeps the spines, dismisses with Escape, and the bar fits even with wide faces', async () => {
  const p = await t.page('#settings/look', { ready: '.looks', w: 960, h: 640 });
  const which = p.locator('.set-face').last(), original = await which.innerText();
  ok(original && original !== 'As the theme', 'the face is named');
  ok(await which.evaluate(x => x.getBoundingClientRect().bottom <= innerHeight), 'Names and buttons below the fold');
  const font = () => p.evaluate(() => document.body.style.getPropertyValue('--f-label'));
  const beforeFace = await font();
  await which.click(); await pick(p, 'Courier Prime').focus();
  ok((await font()).includes('Courier Prime'), 'sampled in Settings');
  await p.locator('.set-nav a.on').focus();
  equal(await font(), beforeFace, 'leaving the list restores the interface face'); await p.keyboard.press('Escape');
  ok(await p.locator('.looks').isVisible() && await which.evaluate(x => x === document.activeElement), 'the spines or focus did not come back');
  for (const name of ['OpenDyslexic', 'Courier Prime', 'As the theme']) {
    await which.click(); await pick(p, name).click();
    await p.evaluate(() => document.fonts.ready);
    equal(await which.innerText(), name === 'As the theme' ? original : name, 'name');
    const bad = await p.locator('#head a, #head button').evaluateAll(all => all.filter(el => el.offsetWidth && el.getBoundingClientRect().right > innerWidth + 1).map(x => x.innerText));
    equal(bad, [], 'off the right edge with ' + name);
  }
});

await check('a draft changes its letters without changing a word', async () => {
  const p = await t.page('#studio/ms-the-salt-assize/07', { ready: '.cm-content' });
  const text = () => p.evaluate(() => AX.state.page.view.state.doc.toString());
  const before = await text(), title = p.locator('.writing-page .ed-opening'), original = await adjustment(title);
  await open(p);
  const font = () => p.locator('.cm-scroller').first().evaluate(el => getComputedStyle(el).fontFamily);
  const beforeFace = await font();
  await pick(p, 'Courier Prime').focus();
  ok((await font()).includes('Courier Prime'), 'sampled in the draft');
  await pick(p, 'On this computer').focus();
  equal(await font(), beforeFace, 'leaving the list restores the writing face');
  await pick(p, 'Courier Prime').click();
  ok(await p.locator('.cm-scroller').first().evaluate(el => getComputedStyle(el).fontFamily.includes('Courier Prime')), 'draft did not change face');
  equal(await adjustment(p.locator('.cm-scroller')), '0.47', 'fallback letters in the draft');
  equal(await adjustment(title), original, 'a chapter title changed size');
  equal(await text(), before, 'the text changed');
});

await check('private faces are requested on demand and only a device key is kept in the archive', async () => {
  const p = await t.page('#settings/look', { ready: '.looks', init: () => {
    window.calls = 0; window.queryLocalFonts = async () => { window.calls++; return [{ family: 'A Private Family' }, ...Array.from({ length: 26 }, (_, i) => ({ family: 'Another Family ' + i }))]; };
  } });
  const reading = p.locator('.set-face').first();
  await reading.click();
  equal(await p.evaluate(() => window.calls), 0, 'asked early');
  await pick(p, 'On this computer').click();
  await pick(p, 'More').click();
  ok(await p.locator('.face-option').nth(24).evaluate(x => x === document.activeElement), 'More lost focus');
  await p.fill('.faces input[type=text], .faces input[placeholder]', 'private');
  await pick(p, 'A Private Family').click();
  await kept(p, 'local:');
  ok(!await p.evaluate(async () => JSON.stringify(await (await fetch('/api/state')).json()).includes('Private Family')), 'private font name left the device');
  await p.reload(); await p.waitForSelector('.set-face:has-text("A Private Family")');
  equal(await p.evaluate(() => window.calls), 0, 'restoring a chosen name enumerated the computer');
  await reading.click();
  await p.locator('.faces input[type=file]').setInputFiles(fileURLToPath(new URL('../ui/fonts/open-dyslexic/OpenDyslexic-Regular.woff2', import.meta.url)));
  await p.waitForSelector('.set-face:has-text("OpenDyslexic-Regular")');
  await reading.click(); await pick(p, 'As the theme').click();
});

await check('Reader Type sheet opens within 100 ms in facing pages, with all specimens ready and no redundant re-layout on close', async () => {
  const p = await t.page('#reader/t-moby-dick-42', { w: 1920, h: 1080, query: '?fresh&theme=proof&light=night' });
  await ensurePages(p, true, { spread: true });
  await p.waitForTimeout(220);

  const measureOpen = () => p.evaluate(() => new Promise((res) => {
    const btn = [...document.querySelectorAll('.read-foot button')].find((b) => b.textContent === 'Type');
    const t0 = performance.now();
    btn.click();
    const clickMs = performance.now() - t0;
    requestAnimationFrame(() => {
      const rafMs = performance.now() - t0;
      const sheet = document.querySelector('.type-sheet');
      res({
        clickMs: Math.round(clickMs),
        rafMs: Math.round(rafMs),
        hidden: sheet?.hidden,
        dials: sheet?.querySelectorAll('.dial').length || 0,
        faces: sheet?.querySelectorAll('.face-option').length || 0,
        aliasStyle: !!document.getElementById('ax-page-faces'),
      });
    });
  }));

  const first = await measureOpen();
  equal([first.hidden, first.dials >= 3, first.faces >= 9, first.aliasStyle], [false, true, true, true], 'first open ready: ' + JSON.stringify(first));

  // Closing without previewing a face must not re-paginate the book.
  const setTypeCalls = await p.evaluate(() => {
    let calls = 0;
    const flow = AX.state.page.flow, orig = flow.setType;
    flow.setType = function (...a) { calls++; return orig.apply(this, a); };
    document.querySelector('.type-sheet .ov-close').click();
    flow.setType = orig;
    return calls;
  });
  equal(setTypeCalls, 0, 'closing Type without previewing a face skips redundant flow.setType');

  const samples = [first.rafMs];
  for (let i = 0; i < 2; i++) {
    const m = await measureOpen();
    equal([m.hidden, m.dials >= 3, m.faces >= 9], [false, true, true], `open ${i + 2} ready: ` + JSON.stringify(m));
    samples.push(m.rafMs);
    await p.keyboard.press('Escape');
    await p.waitForSelector('.type-sheet', { state: 'hidden' });
  }
  const sorted = [...samples].sort((a, b) => a - b);
  const medianMs = sorted[Math.floor(sorted.length / 2)];
  ok(medianMs < 100, `median Type open must finish within 100 ms (median ${medianMs} ms, samples [${samples.join(', ')}] ms, first click ${first.clickMs} ms)`);
});

await check('an agent can choose a bundled face and Step back restores the earlier one', async () => {
  const p = await t.page('#reader/t-moby-dick-1', { query: '?fresh' });
  const before = await letters(p);
  await p.evaluate(() => window.alexandria.direct([{ agent: 'codex', verb: 'tokens.tune', target: {}, params: { reading: 'Literata' }, reason: 'Read the page.' }]));
  await p.waitForFunction(() => getComputedStyle(document.querySelector('.book .column')).fontFamily.includes('Literata'));
  ok(await p.evaluate(() => window.alexandria.log.at(-1).said.includes('Literata')), 'no signature');
  await p.evaluate(() => window.alexandria.stepBack());
  await p.waitForFunction(name => getComputedStyle(document.querySelector('.book .column')).fontFamily === name, before);
});
await t.finish();
