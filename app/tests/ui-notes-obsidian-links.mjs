#!/usr/bin/env node
// UI test: Comments (%% and <!-- -->) hide only the comment itself while keeping words before, between, and after;
// comment-only notes show a clickable cue to edit; unresolved [[links]] look distinct and focus the body on click.
import fs from 'node:fs';
import path from 'node:path';
import { authenticateContext, createRunner, launchBrowser, startRealServer, waitForCondition } from './ui-harness.mjs';

const runner = createRunner();
const errors = [];
const must = (ok, what) => { if (!ok) throw new Error(what); };
let srv = null, browser = null;

try {
  srv = await startRealServer();
  const root = path.join(srv.archiveDir, 'memory', 'notes');
  const put = (rel, text) => {
    const abs = path.join(root, rel);
    fs.mkdirSync(path.dirname(abs), { recursive: true });
    fs.writeFileSync(abs, text);
  };

  put('Harbour/Existing.md', '# Existing\n\nAlready written.\n');
  put('Harbour/Index.md', '# Index\n\nReal [[Existing]] and missing [[New Shoal]]. Inline %%inline secret%% stays out.\n\n%%\nMultiline Obsidian comment\nmust stay hidden in reading.\n%%\n\nVisible closing line.\n');

  const mixedSrc = [
    '%% check this %% The night the ferry sank, nobody rang the bell.',
    '%%alpha%% between obsidian %%beta%%',
    'Before obsidian %%mid obs%% after obsidian.',
    '%%\nhidden obs line one\n\nhidden obs line two\n%% After multiline obsidian.',
    'Lead before obs\n%%\nwrapped obs secret\n\nsecond obs secret\n%%\nTrail after obs.',
    '<!-- check html --> The lantern stayed lit on the pier.',
    '<!--gamma--> between html <!--delta-->',
    'Before html <!--mid html--> after html.',
    '<!--\nhidden html line one\n\nhidden html line two\n--> After multiline html.',
    'Lead before html\n<!--\nwrapped html secret\n\nsecond html secret\n-->\nTrail after html.',
    '<!--\nStandalone html comment\n-->',
    '%%a%% %%b%%',
  ].join('\n\n') + '\n';
  put('Harbour/Comments.md', mixedSrc);
  put('Harbour/OnlyObs.md', '%% private reminder only %%\n');
  put('Harbour/OnlyHtml.md', '<!-- html reminder only -->\n');

  must((await fetch(`${srv.baseUrl}/api/notes/tree?sync=1`, { headers: srv.headers })).ok, 'tree sync failed');

  browser = await launchBrowser();
  const ctx = await browser.newContext({ viewport: { width: 1280, height: 800 }, reducedMotion: 'reduce' });
  await authenticateContext(ctx, srv);
  const page = await ctx.newPage();
  page.setDefaultTimeout(process.env.CI ? 20000 : 10000);
  page.on('pageerror', e => errors.push(e.message));

  await runner.check('multiline %% comments are hidden in reading while preserved on disk, and missing links look distinct and focus the body on click', async () => {
    await page.goto(`${srv.baseUrl}/ui/index.html?fresh&nohint&theme=proof&light=night#human-memory/n/${encodeURIComponent('Harbour/Index.md')}`);
    await page.waitForSelector('.sheet a.wl.new');

    const info = await page.evaluate(() => {
      const sheet = document.querySelector('.sheet');
      const real = [...sheet.querySelectorAll('a.wl')].find(a => a.textContent.trim() === 'Existing');
      const miss = sheet.querySelector('a.wl.new');
      return {
        visibleText: sheet.innerText,
        realColor: getComputedStyle(real).color,
        missColor: getComputedStyle(miss).color,
        missStyle: getComputedStyle(miss).textDecorationStyle,
      };
    });
    must(!info.visibleText.includes('inline secret'), 'inline comment leaked');
    must(!info.visibleText.includes('Multiline Obsidian comment'), 'multiline %% comment leaked into reading: ' + info.visibleText);
    must(info.visibleText.includes('Visible closing line.'), 'visible text missing');
    must(info.realColor !== info.missColor && info.missStyle === 'dashed', 'unresolved link not visually distinct: ' + JSON.stringify(info));

    await page.locator('.sheet a.wl.new').click();
    await page.waitForFunction(() => decodeURIComponent(location.hash).includes('#human-memory/new/Harbour?name=New Shoal'));
    await page.waitForSelector('.md-edit:focus');
    must(!fs.existsSync(path.join(root, 'Harbour/New Shoal.md')), 'clicking unresolved link must not create empty file before typing');
    await page.keyboard.type('First sounding on the new shoal.');
    await waitForCondition(
      () => fs.existsSync(path.join(root, 'Harbour/New Shoal.md')) && fs.readFileSync(path.join(root, 'Harbour/New Shoal.md'), 'utf8').includes('First sounding on the new shoal.'),
      'typing right after clicking unresolved link did not save into new note',
    );
    await page.waitForFunction(() => decodeURIComponent(location.hash).endsWith('/Harbour/New Shoal.md'));
    must(fs.readFileSync(path.join(root, 'Harbour/Index.md'), 'utf8').includes('Multiline Obsidian comment'), 'multiline comment stripped from file');
  });

  await runner.check('words before, between, and after %% and <!-- --> comments stay visible over one and several lines', async () => {
    await page.goto(`${srv.baseUrl}/ui/index.html?fresh&nohint&theme=mordant&light=day#human-memory/n/${encodeURIComponent('Harbour/Comments.md')}`);
    await page.waitForSelector('.sheet .md-block');

    const text = await page.locator('.sheet').innerText();
    const expectedVisible = [
      'The night the ferry sank, nobody rang the bell.',
      'between obsidian',
      'Before obsidian',
      'after obsidian.',
      'After multiline obsidian.',
      'Lead before obs',
      'Trail after obs.',
      'The lantern stayed lit on the pier.',
      'between html',
      'Before html',
      'after html.',
      'After multiline html.',
      'Lead before html',
      'Trail after html.',
    ];
    for (const phrase of expectedVisible) {
      must(text.includes(phrase), `visible words missing: "${phrase}"\ngot:\n${text}`);
    }
    const expectedHidden = [
      'check this',
      'alpha',
      'beta',
      'mid obs',
      'hidden obs line one',
      'hidden obs line two',
      'wrapped obs secret',
      'second obs secret',
      'check html',
      'gamma',
      'delta',
      'mid html',
      'hidden html line one',
      'hidden html line two',
      'wrapped html secret',
      'second html secret',
      'Standalone html comment',
    ];
    for (const secret of expectedHidden) {
      must(!text.includes(secret), `comment leaked: "${secret}"\ngot:\n${text}`);
    }
    must(await page.locator('.md-comment-cue').isHidden(), 'comment cue must stay hidden when visible words exist');

    // Clicking the sentence after a leading %% opens the full raw block for editing.
    await page.locator('.sheet .md-block', { hasText: 'The night the ferry sank' }).click();
    await page.waitForSelector('.sheet .md-edit:focus');
    const rawVal = await page.locator('.sheet .md-edit').inputValue();
    must(rawVal === '%% check this %% The night the ferry sank, nobody rang the bell.', 'unexpected raw edit value: ' + rawVal);
    await page.keyboard.press('Escape');
    must(fs.readFileSync(path.join(root, 'Harbour/Comments.md'), 'utf8') === mixedSrc, 'file bytes changed during read');
  });

  await runner.check('a note that contains only a comment shows a clickable cue to edit it', async () => {
    for (const [rel, expectedRaw] of [
      ['Harbour/OnlyObs.md', '%% private reminder only %%'],
      ['Harbour/OnlyHtml.md', '<!-- html reminder only -->'],
    ]) {
      await page.goto(`${srv.baseUrl}/ui/index.html?fresh&nohint&theme=mordant&light=day#human-memory/n/${encodeURIComponent(rel)}`);
      const cue = page.locator('.sheet .md-comment-cue');
      await cue.waitFor({ state: 'visible', timeout: 5000 });
      await cue.click();
      await page.waitForSelector('.sheet .md-edit:focus');
      const val = await page.locator('.sheet .md-edit').inputValue();
      must(val === expectedRaw, `expected raw "${expectedRaw}", got "${val}"`);
      await page.keyboard.press('Escape');
    }
  });

  await runner.check('no page errors', async () => must(!errors.length, errors.join(' | ')));
} finally {
  if (browser) await browser.close();
  if (srv) await srv.stop();
}
process.exit(runner.finish() ? 1 : 0);
