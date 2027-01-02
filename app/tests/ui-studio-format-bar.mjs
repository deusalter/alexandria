// The Studio's format bar: four letters in their own dress, active state, keyboard-only use,
// plain and turned/facing pages, Only the page, scroll/type dismissal, and Settings toggle + Search.
import { openStudio, equal, ok } from './helpers/studio.mjs';

const t = await openStudio(), { check } = t.runner;
const BAR = '.desk-host .selbar';
const CHAPTER = [
  '## The Harbour',
  '',
  'The harbour bell rang twice before dawn, and along the stone quay the watchmen turned their lanterns down against the mist. Nobody had yet come out from the chandlery.',
  '',
  'At the weighbridge the carts stood ready, *loaded with salt* and covered in tarred canvas. The horses shifted in the cold air while the harbourmaster checked his ledger.',
  '',
  'Short line.',
  '',
  'Salt went out of the water,\nand it lay a year\nand a day.',
  '',
  'Farther out, beyond the **inner mole**, a single red light blinked at the entrance to the channel. Two men leaned on the iron rail and watched it without speaking.',
].join('\n');

const LONG = {
  title: 'The Salt Road',
  chapters: [{ n: 1, title: 'The Weighbridge', text: CHAPTER }],
};

async function open(a, { theme = 'proof', light = 'night', width = 1920, height = 1080 } = {}) {
  const ctx = await t.context({ viewport: { width, height }, colorScheme: light === 'night' ? 'dark' : 'light' });
  const p = t.watch(await ctx.newPage());
  await p.route('**/api/agents', (r) => r.fulfill({ json: ['claude', 'codex', 'antigravity'].map((id) => ({ id, installed: true, version: '1' })) }));
  await p.goto(`${a.base}/ui/index.html?theme=${theme}&light=${light}&nohint#studio/${t.MS}/01`, { timeout: 45000 });
  await p.waitForFunction(() => window.AX?.state.page?.view);
  await p.evaluate(() => document.fonts.ready);
  return { p, ctx };
}

async function pick(p, startText, endText = null) {
  await p.evaluate(([a, b]) => {
    const v = AX.state.page.view, d = v.state.doc.toString();
    const from = d.indexOf(a);
    if (from < 0) throw new Error('missing: ' + a);
    const to = b ? d.indexOf(b, from) + b.length : from + a.length;
    v.focus();
    v.dispatch({ selection: { anchor: from, head: from } });
    v.dispatch({ selection: { anchor: from, head: to }, scrollIntoView: true });
  }, [startText, endText]);
}

const body = (p) => p.evaluate(() => AX.state.page.view.state.doc.toString());

await check('bar shows four dressed letters at 36px+, toggles each, reflects state, and undoes in one step', async () => {
  const a = await t.archive(LONG);
  const { p, ctx } = await open(a, { theme: 'proof', light: 'night', width: 1920, height: 1080 });
  try {
    await pick(p, 'loaded with salt');
    await p.waitForSelector(BAR + ':not([hidden])');

    const shape = await p.evaluate((sel) => {
      const b = document.querySelector(sel);
      const btns = [...b.querySelectorAll('button')];
      const fmts = [...b.querySelectorAll('.sel-fmt')].map((el) => {
        const r = el.getBoundingClientRect(), s = getComputedStyle(el);
        return { label: el.getAttribute('aria-label'), pressed: el.getAttribute('aria-pressed'), w: Math.round(r.width), h: Math.round(r.height), style: s.fontStyle, weight: Number(s.fontWeight), deco: s.textDecorationLine };
      });
      return { place: b.dataset.place, labels: btns.map((x) => x.textContent), fmts };
    }, BAR);

    equal(shape.labels, ['I', 'B', 'U', 'M', 'Ask', 'Note', 'Copy'], 'button order');
    equal(shape.place, 'right', 'right half selection uses right margin at 1920');
    ok(shape.fmts.every((x) => x.w >= 36 && x.h >= 36), 'format targets at least 36px square: ' + JSON.stringify(shape.fmts));
    equal(shape.fmts[0].style, 'italic', 'I is slanted');
    ok(shape.fmts[1].weight >= 700, 'B is bold');
    ok(shape.fmts[2].deco.includes('underline'), 'U is underlined');
    equal(shape.fmts.map((x) => x.pressed), ['true', 'false', 'false', 'false'], 'active italic shown');

    // Toggle Bold, Underline, Mark from the bar; bar stays open and updates pressed state.
    await p.click(BAR + ' button[aria-label="Bold"]');
    await p.click(BAR + ' button[aria-label="Underline"]');
    await p.click(BAR + ' button[aria-label="Mark"]');
    ok(await p.isVisible(BAR), 'bar stays open while toggling dress');
    equal(
      await p.locator(BAR + ' .sel-fmt').evaluateAll((els) => els.map((x) => x.getAttribute('aria-pressed'))),
      ['true', 'true', 'true', 'true'],
      'all four pressed',
    );
    ok((await body(p)).includes('***<u>==loaded with salt==</u>***'), 'all four signs written');

    // Pressing again takes Mark off; one Ctrl+Z restores it.
    await p.click(BAR + ' button[aria-label="Mark"]');
    equal(await p.getAttribute(BAR + ' button[aria-label="Mark"]', 'aria-pressed'), 'false', 'Mark toggled off');
    ok(!(await body(p)).includes('==loaded with salt=='), '== removed');
    await p.keyboard.press('Control+z');
    ok((await body(p)).includes('==loaded with salt=='), 'one Ctrl+Z restores Mark');

    // Selection wholly in left half of a line chooses the nearer left margin.
    await pick(p, 'At the');
    await p.waitForSelector(BAR + ':not([hidden])');
    equal(await p.getAttribute(BAR, 'data-place'), 'left', 'left half selection uses nearer left margin');

    // Scrolling dismisses the bar immediately.
    await p.mouse.move(960, 500);
    await p.mouse.wheel(0, 120);
    await p.waitForSelector(BAR, { state: 'hidden' });

    // Formatting a heading, verse, and multiple paragraphs via keyboard shortcuts with one-step undo.
    await pick(p, 'Harbour');
    await p.waitForSelector(BAR + ':not([hidden])');
    await p.keyboard.press('Control+u');
    ok((await body(p)).includes('## The <u>Harbour</u>'), 'heading underlined');
    await p.keyboard.press('Control+z');
    ok((await body(p)).includes('## The Harbour'), 'heading undone in one step');

    await pick(p, 'Salt went', 'a day.');
    await p.keyboard.press('Control+Shift+H');
    ok((await body(p)).includes('==Salt went out of the water,==\n==and it lay a year==\n==and a day.=='), 'verse marked per line');
    await p.keyboard.press('Control+z');
    ok((await body(p)).includes('Salt went out of the water,\nand it lay a year\nand a day.'), 'verse undone in one step');

    // Partial-word mixed overlap widens to whole words with zero exposed signs when the caret moves away.
    await pick(p, 'quay');
    await p.keyboard.press('Control+i');
    await pick(p, 'uay*', 'th');
    await p.keyboard.press('Control+b');
    ok((await body(p)).includes('stone ***quay*** **the** watchmen'), 'partial-word bold over italic widens cleanly to whole words');
    await p.keyboard.press('Control+End');
    ok(await p.evaluate(() => {
      const line = [...document.querySelectorAll('.cm-line')].find((el) => el.textContent.includes('quay'));
      return !!line && !line.textContent.includes('*') && !!line.querySelector('.ed-em') && !!line.querySelector('.ed-strong');
    }), 'rendered line shows italic+bold with no exposed stars');
    await p.keyboard.press('Control+z');
    await p.keyboard.press('Control+z');
    ok((await body(p)).includes('stone quay the watchmen'), 'two undos restore plain prose');
  } finally {
    await ctx.close();
  }
});

await check('keyboard-only flow, Only the page suppression, tight/free-end placement, and turned/facing spread', async () => {
  const a = await t.archive(LONG);
  const { p, ctx } = await open(a, { theme: 'mordant', light: 'day', width: 1280, height: 800 });
  try {
    // Keyboard-only: select with Shift+ArrowRight, Tab to bar, navigate with arrows, Enter toggles, Esc returns.
    await p.evaluate(() => {
      const v = AX.state.page.view, at = v.state.doc.toString().indexOf('watchmen');
      v.focus(); v.dispatch({ selection: { anchor: at, head: at }, scrollIntoView: true });
    });
    await p.keyboard.down('Shift');
    for (let i = 0; i < 8; i++) await p.keyboard.press('ArrowRight');
    await p.keyboard.up('Shift');
    await p.waitForSelector(BAR + ':not([hidden])');
    await p.keyboard.press('Tab');
    equal(await p.evaluate(() => document.activeElement.getAttribute('aria-label')), 'Italic', 'Tab reaches Italic');
    await p.keyboard.press('ArrowRight');
    await p.keyboard.press('ArrowRight');
    equal(await p.evaluate(() => document.activeElement.getAttribute('aria-label')), 'Underline', 'arrows reach Underline');
    await p.keyboard.press('Enter');
    equal(await p.getAttribute(BAR + ' button[aria-label="Underline"]', 'aria-pressed'), 'true', 'Enter toggles Underline on');
    ok((await body(p)).includes('<u>watchmen</u>'), 'underline applied by keyboard');
    await p.keyboard.press('Escape');
    await p.waitForSelector(BAR, { state: 'hidden' });
    equal(await p.evaluate(() => AX.state.page.view.hasFocus), true, 'Escape returns focus to editor');

    // Only the page (Alt+P): bar stays away on selection, while formatting keys still work.
    await p.keyboard.press('Alt+p');
    await p.waitForSelector('.desk-host.only');
    await pick(p, 'lanterns');
    await p.waitForTimeout(360);
    equal(await p.isVisible(BAR), false, 'bar stays away in Only the page');
    await p.keyboard.press('Control+b');
    ok((await body(p)).includes('**lanterns**'), 'Ctrl+B still works in Only the page');
    await p.keyboard.press('Escape');
    await p.waitForFunction(() => !document.querySelector('.desk-host.only'));

    // With Beside open (no margin room): short line prefers its own free end; never covers chosen words or line above.
    await p.keyboard.press('Alt+b');
    await p.waitForSelector('.desk-beside:not([hidden])');
    await p.evaluate(() => new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r))));
    await pick(p, 'Short line.');
    await p.waitForSelector(BAR + ':not([hidden])');
    const shortCheck = await p.evaluate((sel) => {
      const b = document.querySelector(sel).getBoundingClientRect();
      const v = AX.state.page.view, { from, to } = v.state.selection.main;
      const s = v.coordsAtPos(from), e = v.coordsAtPos(to);
      const box = v.scrollDOM.getBoundingClientRect();
      const host = document.querySelector('.desk-host')?.getBoundingClientRect();
      const beside = document.querySelector('.desk-beside')?.getBoundingClientRect();
      const r = (x) => x && [Math.round(x.left), Math.round(x.top), Math.round(x.right), Math.round(x.bottom), Math.round(x.width)];
      return {
        place: document.querySelector(sel).dataset.place,
        clear: b.left >= e.right || b.right <= s.left || b.top >= e.bottom || b.bottom <= s.top,
        b: r(b), s: r(s), e: r(e), box: r(box), host: r(host), beside: r(beside),
        rail: document.documentElement.dataset.railFolded,
      };
    }, BAR);
    ok(shortCheck.place === 'end' && shortCheck.clear, 'short line uses its own free end: ' + JSON.stringify(shortCheck));
    await p.keyboard.press('Alt+b');
    await p.waitForSelector('.desk-beside', { state: 'hidden' });

    // Turned / two-column facing layout: bar never overlaps the facing column, chosen words, or the line above.
    await p.evaluate(() => {
      const sc = AX.state.page.view.scrollDOM;
      sc.style.columnCount = '2';
      sc.style.columnGap = '48px';
      AX.state.page.view.contentDOM.style.width = '100%';
    });
    await pick(p, 'harbour bell');
    await p.waitForSelector(BAR + ':not([hidden])');
    const turnedOk = await p.evaluate((sel) => {
      const b = document.querySelector(sel).getBoundingClientRect();
      const v = AX.state.page.view, { from, to } = v.state.selection.main;
      const r = document.createRange(), a = v.domAtPos(from), z = v.domAtPos(to);
      r.setStart(a.node, a.offset); r.setEnd(z.node, z.offset);
      const rects = [...r.getClientRects()].filter((x) => x.width > 0.5 && x.height > 0.5);
      const overlaps = (x, y) => x.left < y.right && x.right > y.left && x.top < y.bottom && x.bottom > y.top;
      return rects.every((sr) => !overlaps(b, sr));
    }, BAR);
    equal(turnedOk, true, 'turned facing layout keeps bar clear of chosen words');
  } finally {
    await ctx.close();
  }
});

await check('Settings toggle turns the bar off while keys still work, and Search finds the setting', async () => {
  const a = await t.archive(LONG);
  const { p, ctx } = await open(a, { theme: 'legenda', light: 'night', width: 1280, height: 800 });
  try {
    // Search finds "Bar beside chosen words" under Settings and navigates to #settings/look.
    await p.keyboard.press('Control+k');
    await p.waitForSelector('#finder:not([hidden]) input');
    await p.fill('#finder input', 'Bar beside chosen words');
    await p.waitForFunction(() => [...document.querySelectorAll('#finder .fi-hit')].some((el) => /Bar beside chosen words/.test(el.textContent)));
    await p.keyboard.press('Enter');
    await p.waitForSelector('.set-look .looks');
    equal(await p.getAttribute('.set-look [aria-label="Bar beside chosen words"] [data-id="on"]', 'aria-checked'), 'true', 'on by default');

    // Turn it Off.
    await p.click('.set-look [aria-label="Bar beside chosen words"] [data-id="off"]');
    equal(await p.getAttribute('.set-look [aria-label="Bar beside chosen words"] [data-id="off"]', 'aria-checked'), 'true', 'turned off');

    // Return to Studio: bar never appears on selection, keys still work.
    await p.evaluate((ms) => { location.hash = `#studio/${ms}/01`; }, t.MS);
    await p.waitForFunction(() => window.AX?.state.page?.view);
    await pick(p, 'chandlery');
    await p.waitForTimeout(360);
    equal(await p.isVisible(BAR), false, 'bar does not appear when turned off');
    await p.keyboard.press('Control+i');
    ok((await body(p)).includes('*chandlery*'), 'Ctrl+I still works with bar off');
    await p.keyboard.press('Control+Shift+H');
    ok((await body(p)).includes('==chandlery=='), 'Ctrl+Shift+H still works with bar off');

    // Settings -> Keys lists Italic, Bold, Underline, Mark under Studio.
    await p.evaluate(() => { location.hash = '#settings/keys'; });
    await p.waitForSelector('.set-sheet');
    const studioKeys = await p.locator('.set-sheet section[aria-label="Studio"] dt').allTextContents();
    for (const name of ['Italic', 'Bold', 'Underline', 'Mark']) {
      ok(studioKeys.includes(name), name + ' listed in Studio keys');
    }
  } finally {
    await ctx.close();
  }
});

await check('jumping from Search marks the landed phrase without opening the selection bar', async () => {
  const a = await t.archive(LONG);
  const { ctx, p } = await open(a);
  try {
    await p.evaluate((ms) => { location.hash = `#studio/${ms}/01?at=chandlery`; }, t.MS);
    await p.waitForSelector('.writing-page .ed-hit.here.ed-land');
    equal(await p.locator('.writing-page .ed-hit.here.ed-land').textContent(), 'chandlery', 'landed phrase is marked');
    await p.waitForTimeout(360);
    equal(await p.isVisible(BAR), false, 'selection bar stays hidden after a Search jump');
    equal(await p.evaluate(() => AX.state.page.view.state.selection.main.empty), true, 'caret is collapsed at the landed phrase');

    // Moving the caret clears the temporary landing mark
    await p.keyboard.press('ArrowRight');
    await p.waitForSelector('.writing-page .ed-land', { state: 'detached' });
  } finally {
    await ctx.close();
  }
});

await t.finish();
