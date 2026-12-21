#!/usr/bin/env node
// UI test: Discoveries. Two passages and the thought between them: keep, contest, dismiss, undo; all of a kind;
// an agent's order; looking between two books; and an archive where nothing can be looked for yet.
// The endpoints are answered here, from two real imported books.
import { createSampleEpub, startRealServer, launchBrowser, createRunner } from './ui-harness.mjs';

const runner = createRunner();
const errors = [];
let srv = null,
  browser = null;
const must = (ok, what) => {
  if (!ok) throw new Error(what);
};

try {
  srv = await startRealServer();
  const second = {
    title: 'Letters from the Salt Marsh',
    author: 'Thomas Aldridge',
    year: '1908',
    chapters: [
      {
        title: 'Letter I. Winter Tides',
        body: [
          'Every coast begins with a benchmark cut into stone above the highest tide.',
          'The surveyors measured twice before trusting a single sounding.',
        ],
      },
      {
        title: 'Letter II. Bearings',
        body: ['A conscientious hydrographer leaves doubt visible on white paper rather than inventing a shoal.'],
      },
    ],
  };
  for (const [file, book] of [
    ['one.epub', undefined],
    ['two.epub', second],
  ]) {
    const res = await fetch(`${srv.baseUrl}/api/import`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/epub+zip', 'x-filename': file },
      body: createSampleEpub(book),
    });
    if (!res.ok) throw new Error(`import failed: ${await res.text()}`);
  }
  browser = await launchBrowser();
  const page = await (await browser.newContext({ viewport: { width: 1280, height: 800 }, reducedMotion: 'reduce' })).newPage();
  page.setDefaultTimeout(process.env.CI ? 20000 : 9000);
  page.on('pageerror', e => errors.push(e.message));
  const at = place => page.goto(`${srv.baseUrl}/ui/index.html?fresh&nohint&theme=mordant#${place}`).then(() => page.reload());

  await runner.check('an archive without discoveries says so, and offers nothing it cannot do', async () => {
    await at('discovery');
    must((await page.textContent('.finds h1')) === 'No discoveries yet', 'wrong words');
    must((await page.locator('.finds button, .finds a').count()) === 0, 'something is offered');
  });

  // Words that really are in the two books.
  const words = await page.evaluate(() => {
    const said = ALEXANDRIA.works.map(w => {
      const t = ALEXANDRIA.get(w.anchorTexts[0]),
        b = t.blocks.find(b => b.kind !== 'head' && b.text && b.text.length > 40);
      const quote = b.text.split(/(?<=\.)\s/)[0];
      return { ref: b.id, start: b.text.indexOf(quote), end: b.text.indexOf(quote) + quote.length, quote };
    });
    return said;
  });
  must(words.length === 2, 'two books are needed');
  const make = (n, more) => ({
    id: 'd-' + n,
    date: '2026-12-0' + n,
    agent: 'claude',
    title: 'Thought ' + n,
    kind: 'resonance',
    thesis: `What joins them, ${n}.`,
    explanation: 'Because.',
    strength: n / 10,
    status: 'new',
    wrongIf: 'If neither was written near the sea.',
    nodes: words,
    motifs: [],
    ...more,
  });
  let items = [make(1), make(2), make(3, { agent: 'codex' })];
  const told = [];
  await page.route(/\/api\/discoveries/, async route => {
    const req = route.request(),
      url = new URL(req.url()),
      json = body => route.fulfill({ json: body });
    const verdict = url.pathname.match(/discoveries\/([^/]+)\/verdict/);
    if (verdict) {
      const body = req.postDataJSON(),
        d = items.find(d => d.id === verdict[1]);
      told.push([d.id, body.verdict, body.reason || '']);
      Object.assign(d, { status: body.verdict, response: body.reason ? { text: body.reason } : null });
      return json({ discovery: d });
    }
    if (url.pathname.endsWith('/settings')) return json({ mode: 'ask', perDay: 3, agent: 'claude' });
    if (url.pathname.endsWith('/look')) {
      const found = make(4);
      items.push(found);
      const say = (event, data) => `event: ${event}\ndata: ${JSON.stringify(data)}\n\n`;
      return route.fulfill({
        contentType: 'text/event-stream',
        body: say('looking', { left: words[0], right: words[1] }) + say('found', { discovery: found }),
      });
    }
    return json({ items, nextCursor: null, total: items.length });
  });
  const title = () => page.textContent('.th-title');
  const pause = () => page.waitForTimeout(760); // letters closer together than this are somebody typing

  await runner.check('two pages of two books, with the thought between them', async () => {
    await at('discovery');
    await page.waitForSelector('.join');
    for (const [k, side] of ['.leaf.l', '.leaf.r'].entries()) {
      must((await page.textContent(`${side} .lf-words`)).trim() === words[k].quote, `${side} does not carry the words of the book`);
      must((await page.getAttribute(`${side} a.lf-head`, 'href')).startsWith('#'), `${side} does not lead to its book`);
    }
    must((await page.textContent('.th-say')).includes('What joins them, 1.'), 'the thought is missing');
    const level = await page.evaluate(() =>
      [...document.querySelectorAll('.lf-words')].map(w => w.getBoundingClientRect()).map(r => (r.top + r.bottom) / 2),
    );
    must(Math.abs(level[0] - level[1]) < 40, `the two passages should stand level: ${level}`);
    must((await page.locator('.threads path').count()) >= 2, 'no thread joins them');
  });

  await runner.check('keep, undo, contest with a reason, dismiss', async () => {
    await page.keyboard.press('k');
    await page.waitForSelector('.th-verdict');
    await page.click('text=Undo');
    await page.waitForSelector('.th-verdict', { state: 'detached' });
    await pause();
    await page.keyboard.press('c');
    await page.keyboard.type('Neither of them says that.');
    await page.keyboard.press('Enter');
    await page.waitForSelector('.th-reply');
    must((await page.textContent('.th-reply')) === 'Neither of them says that.', 'your words were changed');
    await page.click('.th-acts >> text=Next');
    must((await title()) === 'Thought 2', 'the next one did not come');
    await page.click('.th-acts >> text=Dismiss');
    await page.waitForSelector('.th-verdict');
    const want = [
      ['d-1', 'kept', ''],
      ['d-1', 'new', ''],
      ['d-1', 'contested', 'Neither of them says that.'],
      ['d-2', 'dismissed', ''],
    ];
    must(JSON.stringify(told) === JSON.stringify(want), `sent: ${JSON.stringify(told)}`);
  });

  await runner.check('all of a kind, found and opened by keyboard', async () => {
    items = Array.from({ length: 9 }, (_, i) => make(i + 1, { status: 'kept', agent: i % 2 ? 'codex' : 'claude' }));
    await at('discovery/kept');
    await page.waitForSelector('.ix-row');
    must((await page.locator('.ix-row').count()) === 9, 'not all of them are listed');
    await page.fill('.ix-find', 'thought 7');
    await page.waitForFunction(() => document.querySelectorAll('.ix-row').length === 1);
    await page.keyboard.press('ArrowDown');
    await page.keyboard.press('Enter');
    await page.waitForSelector('.join');
    must((await title()) === 'Thought 7', 'another one opened');
  });

  await runner.check('an agent can put them in another order', async () => {
    await page.evaluate(async () => {
      window.alexandria.direct([
        {
          agent: 'claude-code',
          verb: 'list.arrange',
          target: { surface: 'discovery' },
          params: { group: 'kept', order: 'strength' },
          reason: 'Strongest first.',
        },
      ]);
      location.hash = '#discovery/kept';
    });
    await page.waitForSelector('.ix-row');
    must((await page.textContent('.ix-row .ix-title')) === 'Thought 9', 'the strongest is not first');
  });

  await runner.check('looking between two books hands you what was found', async () => {
    await page.goto(page.url().replace(/#.*/, '#discovery/look'));
    await page.waitForSelector('.pick');
    await page.locator('.pick').nth(0).getByRole('radio').nth(1).click();
    await page.locator('.pick').nth(1).getByRole('radio').nth(1).click();
    await page.click('text=Look between them');
    must(/two different books/.test(await page.textContent('body')), 'one book was looked at against itself');
    await page.locator('.pick').nth(1).getByRole('radio').nth(2).click();
    await page.click('text=Look between them');
    await page.waitForSelector('.join .th-title');
    await page.waitForFunction(() => document.querySelector('.th-title')?.textContent === 'Thought 4');
  });

  await runner.check('nothing failed on the page', async () => must(!errors.length, errors.join(' | ')));
} finally {
  if (browser) await browser.close();
  if (srv) await srv.stop();
}
process.exit(runner.finish() ? 1 : 0);
