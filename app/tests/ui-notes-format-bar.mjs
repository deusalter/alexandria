// Shared format bar and Ctrl I / B / U / Ctrl Shift H keys in Notes, Daybook, and Studio beside:
// open block, resting multi-paragraph and aliased-link selection, Today's box, older day entry,
// note beside Studio, private note hiding Ask, external edit, Settings toggle, and byte preservation.
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { setFoldersAgentAccess } from '../server/notes/privacy.mjs';
import { authenticateContext, createRunner, launchBrowser, startRealServer, waitForCondition } from './ui-harness.mjs';

const runner = createRunner();
const must = (ok, what) => { if (!ok) throw new Error(what); };
const equal = (a, b, what) => {
  if (JSON.stringify(a) !== JSON.stringify(b)) throw new Error(`${what}: ${JSON.stringify(a)} !== ${JSON.stringify(b)}`);
};

const BAR = '.selbar.fmt-bar';
const MS = 'ms-salt-ledger';
const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'alex-notes-fmtbar-'));
const notesDir = path.join(dir, 'memory', 'notes');
const privDir = path.join(notesDir, 'Private');
const yoursDir = path.join(dir, 'memory', 'yours');
const msDir = path.join(dir, 'manuscripts', MS);
fs.mkdirSync(privDir, { recursive: true });
fs.mkdirSync(yoursDir, { recursive: true });
fs.mkdirSync(msDir, { recursive: true });

const NOTE_BODY = [
  'The harbour bell rang twice before dawn and the watchmen turned their lanterns low.',
  '',
  'At the weighbridge the carts stood ready, *loaded with salt* and covered in canvas.',
  '',
  'Farther out beyond the pier a red light blinked across the water.',
].join('\n');
const CRLF_NOTE = '---\r\ntitle: Untouched\r\n---\r\n\r\nLine with\ttab and trailing space.  \r\n\r\nSecond paragraph.\r\n';
const MIXED_BLOCKS_NOTE = [
  'Alpha plain words.',
  '',
  '%%',
  'hidden thought, not for reading',
  '%%',
  '',
  'Some code:',
  '',
  '    total = a * b',
  '',
  '> [!tip]',
  '> ```py',
  '> n = 1',
  '> ```',
  '',
  'See this line. ^keep-me',
  '',
  'Omega last words.',
].join('\n') + '\n';
fs.writeFileSync(path.join(notesDir, 'Harbour.md'), NOTE_BODY + '\n\nSee [[Resting|**the other**]] now.');
fs.writeFileSync(path.join(notesDir, 'Resting.md'), NOTE_BODY + '\n\nSee [[Harbour|the other]] now.');
fs.writeFileSync(path.join(notesDir, 'Untouched.md'), CRLF_NOTE);
fs.writeFileSync(path.join(notesDir, 'Mixed.md'), MIXED_BLOCKS_NOTE);
fs.writeFileSync(path.join(notesDir, 'Beside.md'), 'The harbour bell rang twice before dawn.\n\nA steady swell rolled in.');
fs.writeFileSync(path.join(privDir, 'Locked.md'), 'A quiet lantern burned behind the shutters.\n');
fs.writeFileSync(
  path.join(yoursDir, '2025-03-04-estuary.md'),
  '---\nid: h-2025-03-04\ndate: 2025-03-04\ntitle: Estuary\nkind: journal\n---\n\nFog lay low on the river.\n',
);
fs.writeFileSync(path.join(msDir, '01-low-water.md'), 'A quiet morning at the quay.\n');
fs.writeFileSync(
  path.join(msDir, 'manuscript.json'),
  JSON.stringify({
    id: MS,
    title: 'The Salt Ledger',
    kind: 'novel',
    parts: [],
    chapters: [{ id: `${MS}/01`, n: 1, title: 'Low Water', file: '01-low-water.md' }],
  }, null, 2),
);
await setFoldersAgentAccess(dir, [{ folder: 'Private', allowAgents: false }]);

const srv = await startRealServer({ archiveDir: dir });
const browser = await launchBrowser();
const errors = [];

async function open(hash, { width = 1920, height = 1080, theme = 'proof', light = 'night' } = {}) {
  const ctx = await browser.newContext({ viewport: { width, height }, colorScheme: light === 'night' ? 'dark' : 'light' });
  await authenticateContext(ctx, srv);
  const p = await ctx.newPage();
  p.setDefaultTimeout(process.env.CI ? 20000 : 10000);
  p.on('pageerror', e => errors.push(e.message));
  await p.route('**/api/agents', r => r.fulfill({ json: [] }));
  await p.goto(`${srv.baseUrl}/ui/index.html?fresh&nohint&theme=${theme}&light=${light}${hash}`);
  await p.evaluate(() => document.fonts.ready);
  return { p, ctx };
}

try {
  await runner.check('Notes open block shows shared format bar, toggles all four signs, navigates by keyboard, keeps cursor on Escape, and hides on scroll', async () => {
    const { p, ctx } = await open('#human-memory/n/Harbour.md');
    try {
      await p.waitForSelector('.sheet .md-block:not([hidden])');
      await p.waitForSelector('.sheet .wl strong');
      equal(await p.locator('.sheet .wl strong').first().textContent(), 'the other', 'styled alias');
      await p.evaluate(() => {
        const tail = document.querySelector('.sheet .wl strong').closest('.md-block').lastChild;
        const i = tail.data.indexOf('now');
        getSelection().setBaseAndExtent(tail, i, tail, i + 3);
      });
      await p.waitForSelector(BAR + ':not([hidden])');
      await p.keyboard.press('Control+b');
      await p.waitForSelector('.sheet .md-block strong:text-is("now")');
      equal(await p.locator('.sheet .wl strong').first().textContent(), 'the other', 'formatting after a styled alias leaves it intact');
      await p.keyboard.press('Escape');
      // Opening an existing note does not auto-focus an editor.
      equal(await p.locator('.sheet .md-edit').count(), 0, 'no auto-open editor on load');

      // Click the second paragraph to edit it.
      await p.locator('.sheet .md-block').nth(1).click();
      const box = p.locator('.sheet .md-edit');
      await box.waitFor({ state: 'visible' });

      // Select "loaded with salt" inside the open textarea.
      await p.evaluate(() => {
        const el = document.querySelector('.sheet .md-edit');
        const i = el.value.indexOf('loaded with salt');
        el.focus();
        el.setSelectionRange(i, i + 'loaded with salt'.length);
        el.dispatchEvent(new Event('select', { bubbles: true }));
      });
      await p.waitForSelector(BAR + ':not([hidden])');

      const info = await p.evaluate(() => {
        const b = document.querySelector('.selbar.fmt-bar');
        const btns = [...b.querySelectorAll('button:not([hidden])')];
        const br = b.getBoundingClientRect();
        const ed = document.querySelector('.sheet .md-edit').getBoundingClientRect();
        return {
          labels: btns.map(x => x.textContent),
          pressed: btns.slice(0, 4).map(x => x.getAttribute('aria-pressed')),
          sizes: btns.slice(0, 4).map(x => ({ w: Math.round(x.getBoundingClientRect().width), h: Math.round(x.getBoundingClientRect().height) })),
          barRect: { left: br.left, top: br.top, right: br.right, bottom: br.bottom },
          edRect: { left: ed.left, top: ed.top, right: ed.right, bottom: ed.bottom },
        };
      });
      equal(info.labels, ['I', 'B', 'U', 'M', 'Ask', 'Copy'], 'shared Notes bar buttons');
      equal(info.pressed, ['true', 'false', 'false', 'false'], 'Italic active on *loaded with salt*');
      must(info.sizes.every(s => s.w >= 36 && s.h >= 36), 'at least 36px targets: ' + JSON.stringify(info.sizes));
      must(
        info.barRect.bottom <= info.edRect.top || info.barRect.top >= info.edRect.bottom
        || info.barRect.right <= info.edRect.left || info.barRect.left >= info.edRect.right,
        'bar does not overlap the open editing block: ' + JSON.stringify({ bar: info.barRect, ed: info.edRect }),
      );

      // Toggle Bold, Underline, Mark from the bar; bar stays open and updates pressed states.
      await p.click(BAR + ' button[aria-label="Bold"]');
      await p.click(BAR + ' button[aria-label="Underline"]');
      await p.click(BAR + ' button[aria-label="Mark"]');
      must(await p.isVisible(BAR), 'bar stays open while toggling');
      equal(
        await p.locator(BAR + ' .sel-fmt').evaluateAll(els => els.map(x => x.getAttribute('aria-pressed'))),
        ['true', 'true', 'true', 'true'],
        'all four active',
      );
      must((await box.inputValue()).includes('***<u>==loaded with salt==</u>***'), 'all four signs written');

      // Keyboard access: Tab reaches the bar without closing the open block, ArrowRight/Enter toggles Bold off, Escape returns to editor.
      await p.keyboard.press('Tab');
      equal(await p.evaluate(() => document.activeElement?.getAttribute('aria-label')), 'Italic', 'Tab lands on Italic');
      await p.keyboard.press('ArrowRight');
      equal(await p.evaluate(() => document.activeElement?.getAttribute('aria-label')), 'Bold', 'ArrowRight moves to Bold');
      for (let n = 0; n < 3; n++) await p.keyboard.press('Enter');
      equal(await p.evaluate(() => document.activeElement?.getAttribute('aria-label')), 'Bold', 'Enter stays on Bold');
      equal(await p.getAttribute(BAR + ' button[aria-label="Bold"]', 'aria-pressed'), 'false', 'Enter toggles Bold off');
      must((await box.inputValue()).includes('*<u>==loaded with salt==</u>*'), 'Bold removed cleanly');
      await p.keyboard.press('Escape');
      equal(await p.isVisible(BAR), false, 'Escape hides bar from toolbar');
      must(await p.evaluate(() => document.activeElement?.classList.contains('md-edit')), 'focus returns to open block');

      // Escape while focus is in the open block hides the bar without closing the block and keeps cursor/selection.
      await p.evaluate(() => {
        const el = document.querySelector('.sheet .md-edit');
        const i = el.value.indexOf('carts');
        el.setSelectionRange(i, i + 5);
        el.dispatchEvent(new Event('select', { bubbles: true }));
      });
      await p.waitForSelector(BAR + ':not([hidden])');
      await p.keyboard.press('Escape');
      equal(await p.isVisible(BAR), false, 'Escape from textarea hides bar');
      const afterEsc = await p.evaluate(() => {
        const el = document.querySelector('.sheet .md-edit');
        return el ? { focused: document.activeElement === el, sel: el.value.slice(el.selectionStart, el.selectionEnd) } : null;
      });
      equal(afterEsc, { focused: true, sel: 'carts' }, 'Escape leaves open block focused with selection intact');

      // Keyboard shortcuts (Ctrl+U / Ctrl+Shift+H) and wheel scroll dismissal.
      await p.evaluate(() => {
        const el = document.querySelector('.sheet .md-edit');
        const i = el.value.indexOf('carts');
        el.setSelectionRange(i, i + 5);
        el.dispatchEvent(new Event('select', { bubbles: true }));
      });
      await p.waitForSelector(BAR + ':not([hidden])');
      await p.keyboard.press('Control+u');
      must((await box.inputValue()).includes('<u>carts</u>'), 'Ctrl+U underlines in Notes');
      await p.keyboard.press('Control+Shift+H');
      must((await box.inputValue()).includes('<u>==carts==</u>'), 'Ctrl+Shift+H marks in Notes');
      await p.mouse.move(960, 500);
      await p.mouse.wheel(0, 120);
      await p.waitForSelector(BAR, { state: 'hidden' });
    } finally {
      await ctx.close();
    }
  });

  await runner.check('resting selection across rendered paragraphs and on an aliased link formats cleanly with one-step undo', async () => {
    const { p, ctx } = await open('#human-memory/n/Resting.md', { theme: 'mordant', light: 'day', width: 1280, height: 800 });
    try {
      await p.waitForSelector('.sheet .md-block:not([hidden])');
      await p.evaluate(() => {
        const blocks = document.querySelectorAll('.sheet .md-block');
        const a = blocks[0], b = blocks[2];
        const r = document.createRange();
        const walker = (el) => {
          const w = document.createTreeWalker(el, NodeFilter.SHOW_TEXT);
          return w.nextNode();
        };
        const t1 = walker(a), t2 = walker(b);
        r.setStart(t1, t1.data.indexOf('harbour'));
        r.setEnd(t2, t2.data.indexOf('pier') + 4);
        const s = getSelection();
        s.removeAllRanges();
        s.addRange(r);
      });
      await p.waitForSelector(BAR + ':not([hidden])');
      await p.click(BAR + ' button[aria-label="Mark"]');
      await p.waitForSelector('.sheet mark');
      must((await p.locator('.sheet mark').count()) >= 2, 'resting paragraphs rendered marked');
      await p.keyboard.press('Escape');
      await p.keyboard.press('Control+z');
      await waitForCondition(async () => (await p.locator('.sheet mark').count()) === 0, 'Ctrl+Z reverts resting mark');

      // Isolated aliased wikilink in resting mode keeps selection and bar open across repeated Bold toggles.
      await p.evaluate(() => {
        const link = document.querySelector('.sheet .wl');
        const r = document.createRange();
        r.selectNodeContents(link);
        const s = getSelection();
        s.removeAllRanges();
        s.addRange(r);
      });
      await p.waitForSelector(BAR + ':not([hidden])');
      await p.click(BAR + ' button[aria-label="Bold"]');
      await p.waitForSelector('.sheet .wl strong');
      equal(await p.locator('.sheet .wl strong').textContent(), 'the other', 'aliased wikilink bolded');
      must(await p.isVisible(BAR), 'bar stays visible after formatting isolated aliased wikilink');
      equal(await p.getAttribute(BAR + ' button[aria-label="Bold"]', 'aria-pressed'), 'true', 'Bold active on aliased link');
      await p.click(BAR + ' button[aria-label="Bold"]');
      await waitForCondition(async () => (await p.locator('.sheet .wl strong').count()) === 0, 'second click removes bold from aliased link');
      must(await p.isVisible(BAR), 'bar stays visible after unformatting aliased wikilink');
    } finally {
      await ctx.close();
    }
  });

  await runner.check('Daybook Today and older entries share the format bar and shortcuts', async () => {
    const { p, ctx } = await open('#human-memory/daybook', { theme: 'mordant', light: 'day', width: 1280, height: 800 });
    try {
      await p.waitForSelector('.today .db-write');
      await p.click('.today .db-write');
      await p.keyboard.type('Fresh wind off the bay.');
      await p.evaluate(() => {
        const el = document.querySelector('.today .db-write');
        const i = el.value.indexOf('wind');
        el.setSelectionRange(i, i + 4);
        el.dispatchEvent(new Event('select', { bubbles: true }));
      });
      await p.waitForSelector(BAR + ':not([hidden])');
      for (const key of ['Tab', 'ArrowRight', 'Enter', 'Enter', 'Enter', 'Enter']) await p.keyboard.press(key);
      equal(await p.locator('.today .db-write').inputValue(), 'Fresh wind off the bay.', 'repeated keyboard presses preserve text');
      await p.keyboard.press('Escape');
      await p.keyboard.press('Control+u');
      must((await p.locator('.today .db-write').inputValue()).includes('<u>wind</u>'), 'Today box underlined via shared bar');
      await p.keyboard.press('Control+Shift+H');
      must((await p.locator('.today .db-write').inputValue()).includes('<u>==wind==</u>'), 'Today box marked via Ctrl+Shift+H');

      // Older day entry opens into sheet() with the same bar.
      await p.locator('.db-day[data-id="h-2025-03-04"] .db-text p').click();
      const oldBox = p.locator('.db-day[data-id="h-2025-03-04"] .md-edit');
      await oldBox.waitFor({ state: 'visible' });
      await p.evaluate(() => {
        const el = document.querySelector('.db-day[data-id="h-2025-03-04"] .md-edit');
        const i = el.value.indexOf('river');
        el.setSelectionRange(i, i + 5);
        el.dispatchEvent(new Event('select', { bubbles: true }));
      });
      await p.waitForSelector(BAR + ':not([hidden])');
      await p.click(BAR + ':not([hidden]) button[aria-label="Bold"]');
      must((await oldBox.inputValue()).includes('**river**'), 'older day bolded via shared bar');
    } finally {
      await ctx.close();
    }
  });

  await runner.check('note open beside the Studio shows the shared format bar and formats cleanly', async () => {
    const { p, ctx } = await open(`#studio/${MS}/01`, { theme: 'legenda', light: 'night', width: 1920, height: 1080 });
    try {
      await p.waitForFunction(() => window.AX?.state?.page?.view);
      await p.keyboard.press('Alt+b');
      await p.waitForSelector('.desk-beside .beside-book');
      await p.locator('.desk-beside .beside-book', { hasText: 'Beside' }).click();
      await p.waitForSelector('.desk-beside .note-beside .sheet .md-block');

      await p.locator('.desk-beside .note-beside .sheet .md-block').first().click();
      const box = p.locator('.desk-beside .note-beside .sheet .md-edit');
      await box.waitFor({ state: 'visible' });
      await p.evaluate(() => {
        const el = document.querySelector('.desk-beside .note-beside .sheet .md-edit');
        const i = el.value.indexOf('harbour bell');
        el.focus();
        el.setSelectionRange(i, i + 'harbour bell'.length);
        el.dispatchEvent(new Event('select', { bubbles: true }));
      });
      const besideBar = '.desk-beside ' + BAR + ':not([hidden])';
      await p.waitForSelector(besideBar);
      const labels = await p.locator(besideBar + ' button:not([hidden])').evaluateAll(els => els.map(x => x.textContent));
      equal(labels, ['I', 'B', 'U', 'M', 'Copy'], 'beside note omits Ask and keeps format + Copy');
      await p.click(besideBar + ' button[aria-label="Bold"]');
      must((await box.inputValue()).includes('**harbour bell**'), 'beside note bolded via shared bar');
      await p.keyboard.press('Tab');
      equal(await p.evaluate(() => document.activeElement?.getAttribute('aria-label')), 'Italic', 'Tab reaches beside note format bar');
      await p.keyboard.press('Escape');
      equal(await p.isVisible(besideBar), false, 'Escape from toolbar hides bar in Studio beside note');
      must(await p.evaluate(() => document.activeElement?.classList.contains('md-edit') && document.activeElement?.closest('.note-beside') !== null), 'Escape from toolbar returns focus to beside note editor');
      await p.evaluate(() => {
        const el = document.querySelector('.desk-beside .note-beside .sheet .md-edit');
        const i = el.value.indexOf('harbour bell');
        el.setSelectionRange(i, i + 'harbour bell'.length);
        el.dispatchEvent(new Event('select', { bubbles: true }));
      });
      await p.waitForSelector(besideBar);
      await p.keyboard.press('Escape');
      equal(await p.isVisible(besideBar), false, 'Escape from textarea hides bar in Studio beside note');
      must(await p.evaluate(() => document.activeElement?.classList.contains('md-edit') && document.activeElement?.closest('.note-beside') !== null), 'focus stays in beside note editor');
    } finally {
      await ctx.close();
    }
  });

  await runner.check('private note hides Ask on the bar, and an external edit hides the bar without losing words', async () => {
    const { p, ctx } = await open('#human-memory/n/Private/Locked.md', { theme: 'proof', light: 'night', width: 1280, height: 800 });
    try {
      await p.waitForSelector('.sheet .md-block:not([hidden])');
      await p.locator('.sheet .md-block').first().click();
      const box = p.locator('.sheet .md-edit');
      await box.waitFor({ state: 'visible' });
      await p.evaluate(() => {
        const el = document.querySelector('.sheet .md-edit');
        const i = el.value.indexOf('quiet lantern');
        el.focus();
        el.setSelectionRange(i, i + 'quiet lantern'.length);
        el.dispatchEvent(new Event('select', { bubbles: true }));
      });
      await p.waitForSelector(BAR + ':not([hidden])');
      const labels = await p.locator(BAR + ' button:not([hidden])').evaluateAll(els => els.map(x => x.textContent));
      equal(labels, ['I', 'B', 'U', 'M', 'Copy'], 'Ask hidden on private note');

      // Keyboard navigation skips hidden Ask and toggles Italic cleanly.
      await p.keyboard.press('Tab');
      await p.keyboard.press('Enter');
      must((await box.inputValue()).includes('*quiet lantern*'), 'Italic toggled by keyboard on private note');
      await p.keyboard.press('End');
      equal(await p.evaluate(() => document.activeElement?.textContent), 'Copy', 'End reaches Copy without hidden Ask');
      await p.keyboard.press('ArrowLeft');
      equal(await p.evaluate(() => document.activeElement?.textContent), 'M', 'ArrowLeft from Copy skips hidden Ask to Mark');

      // Wait for save, then write an external paragraph to disk while the bar is visible.
      await waitForCondition(async () => fs.readFileSync(path.join(privDir, 'Locked.md'), 'utf8').includes('*quiet lantern*'), 'saved to disk');
      await p.evaluate(() => {
        const el = document.querySelector('.sheet .md-edit');
        const i = el.value.indexOf('quiet lantern');
        el.focus();
        el.setSelectionRange(i, i + 'quiet lantern'.length);
        el.dispatchEvent(new Event('select', { bubbles: true }));
      });
      await p.waitForSelector(BAR + ':not([hidden])');
      const current = fs.readFileSync(path.join(privDir, 'Locked.md'), 'utf8');
      fs.writeFileSync(path.join(privDir, 'Locked.md'), current.trimEnd() + '\n\nAnother watch began outside.\n');
      await p.waitForSelector(BAR, { state: 'hidden' });
      await waitForCondition(async () => (await p.locator('.sheet').textContent()).includes('Another watch began outside.'), 'external paragraph arrived');
      must((await box.inputValue()).includes('*quiet lantern*'), 'formatted words preserved across external edit');
    } finally {
      await ctx.close();
    }
  });

  await runner.check('Bar beside chosen words setting turns the bar off in Notes while keys still work, and untouched files stay byte-identical', async () => {
    const { p, ctx } = await open('#human-memory/n/Untouched.md', { theme: 'mordant', light: 'day', width: 1280, height: 800 });
    try {
      await p.waitForSelector('.sheet .md-block:not([hidden])');
      // Click through blocks and leave without typing -> file stays byte-for-byte identical.
      await p.locator('.sheet .md-block').nth(1).click();
      await p.waitForSelector('.sheet .md-edit');
      await p.keyboard.press('Escape');
      await p.locator('.sheet .md-block').nth(2).click();
      await p.waitForSelector('.sheet .md-edit');
      await p.keyboard.press('Escape');
      equal(fs.readFileSync(path.join(notesDir, 'Untouched.md'), 'utf8'), CRLF_NOTE, 'CRLF/tab/trailing spaces untouched');

      // Turn setting off; bar stays away while Ctrl+U still works.
      await p.evaluate(() => { window.AX.store.set('studio.selectionBar', false); });
      await p.locator('.sheet .md-block').nth(2).click();
      const box = p.locator('.sheet .md-edit');
      await box.waitFor({ state: 'visible' });
      await p.evaluate(() => {
        const el = document.querySelector('.sheet .md-edit');
        el.setSelectionRange(0, 6);
        el.dispatchEvent(new Event('select', { bubbles: true }));
      });
      await p.waitForTimeout(450);
      equal(await p.isVisible(BAR), false, 'bar stays hidden when setting is Off');
      await p.keyboard.press('Control+u');
      must((await box.inputValue()).startsWith('<u>Second</u>'), 'Ctrl+U still works with bar Off');
    } finally {
      await ctx.close();
    }
  });

  await runner.check('resting selection across comments, indented code, callout fence, and block id formats only running words and round-trips', async () => {
    const { p, ctx } = await open('#human-memory/n/Mixed.md', { theme: 'proof', light: 'night', width: 1280, height: 800 });
    try {
      await p.waitForSelector('.sheet .md-block:not([hidden])');
      await p.evaluate(() => {
        const blocks = [...document.querySelectorAll('.sheet .md-block:not([hidden])')];
        const first = document.createTreeWalker(blocks[0], NodeFilter.SHOW_TEXT).nextNode();
        const last = document.createTreeWalker(blocks.at(-1), NodeFilter.SHOW_TEXT).nextNode();
        const r = document.createRange();
        r.setStart(first, 0);
        r.setEnd(last, last.data.length);
        const s = getSelection();
        s.removeAllRanges();
        s.addRange(r);
      });
      await p.waitForSelector(BAR + ':not([hidden])');
      await p.click(BAR + ' button[aria-label="Bold"]');
      await waitForCondition(async () => fs.readFileSync(path.join(notesDir, 'Mixed.md'), 'utf8').includes('**Alpha plain words.**'), 'bold saved');
      const bolded = fs.readFileSync(path.join(notesDir, 'Mixed.md'), 'utf8');
      must(bolded.includes('%%\nhidden thought, not for reading\n%%'), 'hidden comment untouched');
      must(bolded.includes('    total = a * b'), 'indented code untouched');
      must(bolded.includes('> [!tip]\n> ```py\n> n = 1\n> ```'), 'callout code fence untouched');
      must(bolded.includes('**See this line.** ^keep-me'), 'block id kept at end of line');
      must(bolded.includes('**Omega last words.**'), 'trailing paragraph bolded');
      equal(await p.locator('.sheet .md-obs-comment:not([hidden])').count(), 0, 'comment stays hidden on page');

      await p.click(BAR + ' button[aria-label="Bold"]');
      await waitForCondition(async () => fs.readFileSync(path.join(notesDir, 'Mixed.md'), 'utf8') === MIXED_BLOCKS_NOTE, 'second click restores exact file');
    } finally {
      await ctx.close();
    }
  });

  equal(errors, [], 'no page errors');
} finally {
  await browser.close();
  await srv.stop();
  fs.rmSync(dir, { recursive: true, force: true });
}
process.exit(runner.finish() ? 1 : 0);
