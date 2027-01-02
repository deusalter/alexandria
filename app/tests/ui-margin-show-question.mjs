#!/usr/bin/env node
// Margin questions:
// 1. Folded margin answers (crowded auto-fold and folded-left) show the question, not the agent label,
//    and screen-reader aria-label names the question.
// 2. Narrow-margin signs (Ask, Explain, two-agent) carry the question as their title (hover) and aria-label (screen reader).
import fs from 'node:fs';
import path from 'node:path';
import {
  authenticateContext,
  startRealServer,
  launchBrowser,
  createRunner,
  createSampleEpub,
  importEpubApi,
  waitForCondition,
} from './ui-harness.mjs';

const runner = createRunner();
const ok = (cond, msg) => { if (!cond) throw new Error(msg); };
const equal = (a, b, msg) => {
  const sa = JSON.stringify(a), sb = JSON.stringify(b);
  if (sa !== sb) throw new Error(`${msg}: expected ${sb}, got ${sa}`);
};

const SHOT_DIR = process.env.MARGIN_Q_SHOT_DIR || '';
if (SHOT_DIR) fs.mkdirSync(SHOT_DIR, { recursive: true });

const srv = await startRealServer({ env: { ALEXANDRIA_AGENTS: 'none' } });
const browser = await launchBrowser();
const pageErrors = [];

const put = (at, text) => {
  const file = path.join(srv.archiveDir, at);
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file, text);
};

const body = Array.from({ length: 18 }, (_, i) =>
  `Paragraph ${i + 1}. In the long quiet hours before dawn, the observatory dome swung slowly toward the meridian while the assistant recorded the barometric pressure, the chill of the iron rail, and the steady tick of the sidereal clock in the narrow linen-bound ledger beside the brass eyepiece.`);

const { work } = await importEpubApi(
  srv.baseUrl,
  createSampleEpub({
    title: 'Meridian Ledger',
    author: 'Clara Finch',
    year: '1898',
    chapters: [
      { title: 'Chapter 1. The Observatory Hill', body },
      { title: 'Chapter 2. The Transit Room', body },
    ],
  }),
  'meridian-margin-q.epub',
);

const meta = JSON.parse(fs.readFileSync(path.join(srv.archiveDir, 'books', work.id, 'meta.json'), 'utf8'));
const chId = meta.toc[0].textId;
const ch2Id = meta.toc[1].textId;

// Seed 6 questions on nearby early paragraphs in Chapter 1 so margin auto-folds in scrolled view,
// and 2 spaced questions in Chapter 2 so unfolded margin cards are checked cleanly.
const seedSummons = (s) => put(`summons/${s.id}.json`, JSON.stringify(s));
const questions = [
  { id: 's-m1', ch: chId, block: 1, agent: 'claude', prompt: 'Why did they swing the dome before dawn?', answer: 'Thermal equilibrium between inside and outside air keeps star images sharp before sunrise, avoiding shimmering distortion from daytime heat stored in the stone.' },
  { id: 's-m2', ch: chId, block: 1, agent: 'codex', prompt: 'What was the brass eyepiece calibrated for?', answer: 'Micrometer threads inside the focal plane measured angular separations in arc-seconds across meridian transits.' },
  { id: 's-m3', ch: chId, block: 2, agent: 'claude', prompt: 'Why record barometric pressure alongside transit times?', answer: 'Atmospheric refraction bends starlight near the horizon proportionally to air density, which depends on both barometer height and thermometer reading.' },
  { id: 's-m4', ch: chId, block: 2, agent: 'antigravity', prompt: 'How did a sidereal clock differ from mean solar time?', answer: 'A sidereal clock gains nearly four minutes each solar day so that its hands always match the right ascension crossing the local meridian.' },
  { id: 's-m5', ch: chId, block: 3, agent: 'claude', kind: 'explain', prompt: 'Explain this passage', quote: 'the steady tick of the sidereal clock', answer: 'Sidereal time tracks Earth’s rotation relative to distant stars rather than the Sun, making meridian transits repeat at the same dial reading each night.' },
  { id: 's-m6', ch: chId, block: 3, agent: 'claude', two: ['claude', 'codex'], prompt: 'Was the linen ledger archived annually?', answer: 'Bound transit ledgers were typically stored in the observatory library at year end.' },
  { id: 's-m7', ch: ch2Id, block: 2, agent: 'claude', prompt: 'Why note the chill of the iron rail?', answer: 'Tube and mounting contraction shift the collimation slightly as temperature drops through the night.' },
  { id: 's-m8', ch: ch2Id, block: 10, agent: 'claude', two: ['claude', 'codex'], prompt: 'Did two observers share one ledger?', answer: 'Usually one assistant entered the readings while the meridian observer called out the transit seconds.' },
];

for (const q of questions) {
  seedSummons({
    id: q.id,
    agent: q.agent,
    ...(q.two ? { two: q.two } : {}),
    ...(q.kind ? { kind: q.kind, explain: { depth: 'brief', wholePage: false } } : {}),
    date: '2026-12-21',
    prompt: q.prompt,
    response: [q.answer],
    anchor: {
      workId: work.id,
      textId: q.ch,
      block: `${q.ch}:${q.block}`,
      ref: `${q.ch}:${q.block}`,
      start: 0,
      quote: q.quote || `Paragraph ${q.block}. In the long quiet hours before dawn`,
    },
    place: 'reader',
    surface: 'reader',
  });
}

const context = await browser.newContext({ viewport: { width: 1920, height: 1080 } });
await authenticateContext(context, srv);
const page = await context.newPage();
page.on('pageerror', (e) => pageErrors.push(e.stack || e.message));

try {
  // 1. Scrolled Proof night 1920: crowded left margin auto-folds glosses -> folded answers show the question, NOT the agent label!
  await page.goto(`${srv.baseUrl}/ui/index.html?theme=proof&light=night&nohint#reader/${chId}`, { waitUntil: 'load' });
  await page.waitForSelector('.book .blk');
  if (await page.locator('.book.turned').count()) {
    await page.click('.read-foot button:text-is("Pages")');
    await page.waitForSelector('.book.scrolled .blk');
  }
  await page.waitForSelector('.book .margin .gloss');
  await page.waitForFunction(() => document.querySelectorAll('.book .margin .gloss').length >= 6);
  await waitForCondition(() => page.evaluate(() => document.querySelectorAll('.book .margin .gloss.folded').length > 0), 'expected folded glosses in crowded margin', 6000);

  await runner.check('Folded margin answers show the question, not the agent label, and name the question for screen readers', async () => {
    const info = await page.evaluate(() => [...document.querySelectorAll('.book .margin .gloss.folded')].map((el) => {
      const who = el.querySelector('.who');
      const asked = el.querySelector('.mk-asked');
      const gx = el.querySelector('.gx');
      return {
        isExplain: el.classList.contains('ex-sign'),
        aria: el.getAttribute('aria-label') || '',
        whoVisible: who ? getComputedStyle(who).display !== 'none' : false,
        askedVisible: asked ? getComputedStyle(asked).display !== 'none' && asked.getBoundingClientRect().height > 8 : false,
        askedText: asked?.textContent?.trim() || '',
        askedTop: asked?.getBoundingClientRect().top ?? 9999,
        gxTop: gx?.getBoundingClientRect().top ?? 9999,
      };
    }));
    ok(info.length > 0, 'no folded glosses found');
    for (const x of info) {
      equal(x.whoVisible, false, 'agent label must be hidden when folded: ' + JSON.stringify(x));
      equal(x.askedVisible, true, 'question must be visible when folded: ' + JSON.stringify(x));
      ok(x.askedTop <= x.gxTop + 1, 'question must appear above answer preview when folded: ' + JSON.stringify(x));
      ok(x.aria.includes(x.askedText), `folded aria-label should name the question, got: ${x.aria}`);
    }

    if (SHOT_DIR) {
      await page.locator('.book .blk').first().scrollIntoViewIfNeeded();
      await page.waitForTimeout(150);
      await page.screenshot({ path: path.join(SHOT_DIR, '01-proof-night-1920-folded-margin.png') });
    }
  });

  // 2. Narrow-margin facing pages at 1280x800 (Mordant day): Ask, Explain, and two-agent signs carry the question as title and aria-label!
  await runner.check('Narrow-margin signs carry the question in title (hover) and aria-label (screen reader)', async () => {
    await page.setViewportSize({ width: 1280, height: 800 });
    await page.goto(`${srv.baseUrl}/ui/index.html?theme=mordant&light=day&nohint#reader/${chId}`, { waitUntil: 'load' });
    await page.waitForSelector('.book .blk');
    if (!(await page.locator('.book.turned').count())) {
      await page.click('.read-foot button:text-is("Pages")');
      await page.waitForSelector('.book.turned.full-book.narrow .blk', { timeout: 10000 });
    }
    await waitForCondition(() => page.evaluate(() => document.querySelectorAll('.book .margin > .gloss:not([hidden])').length >= 4), 'narrow signs did not render', 6000);

    const signs = await page.evaluate(() => [...document.querySelectorAll('.book .margin > .gloss:not([hidden])')].map((el) => {
      const btn = el.querySelector(':scope > .ex-sign-btn, :scope > .edge-sign-btn, :scope > .gloss-toggle');
      return {
        kind: el.classList.contains('ex-sign') ? 'explain' : el.hasAttribute('data-two') ? 'two' : 'ask',
        title: btn?.getAttribute('title') || '',
        aria: btn?.getAttribute('aria-label') || '',
      };
    }));

    ok(signs.length >= 4, 'expected >= 4 narrow signs: ' + JSON.stringify(signs));
    const askSign = signs.find((s) => s.kind === 'ask');
    const explainSign = signs.find((s) => s.kind === 'explain');
    const twoSign = signs.find((s) => s.kind === 'two');

    ok(askSign && /Why|What|How/.test(askSign.title) && askSign.aria === askSign.title, 'Ask sign title/aria should be the question: ' + JSON.stringify(askSign));
    ok(explainSign && explainSign.title.includes('sidereal clock') && explainSign.aria === explainSign.title, 'Explain sign title/aria should name the explained words: ' + JSON.stringify(explainSign));
    ok(twoSign && twoSign.title.includes('linen ledger') && twoSign.aria === twoSign.title, 'Two-agent sign title/aria should be the question: ' + JSON.stringify(twoSign));

    if (SHOT_DIR) {
      await page.screenshot({ path: path.join(SHOT_DIR, '02-mordant-day-1280-narrow-signs.png') });
    }

    // Also capture Mordant day scrolled folded margin
    await page.click('.read-foot button:text-is("Pages")');
    await page.waitForSelector('.book.scrolled .blk');
    await waitForCondition(() => page.evaluate(() => document.querySelectorAll('.book .margin .gloss.folded').length > 0), 'folded glosses in Mordant day', 6000);
    if (SHOT_DIR) {
      await page.locator('.book .blk').first().scrollIntoViewIfNeeded();
      await page.waitForTimeout(150);
      await page.screenshot({ path: path.join(SHOT_DIR, '03-mordant-day-1280-folded-margin.png') });
    }
  });

  await runner.check('Unfolded margin answers put the question first, then the answer (Proof night, Mordant day, Legenda night)', async () => {
    for (const [theme, light] of [['proof', 'night'], ['mordant', 'day'], ['legenda', 'night']]) {
      await page.setViewportSize({ width: 1920, height: 1080 });
      await page.goto(`${srv.baseUrl}/ui/index.html?theme=${theme}&light=${light}&nohint#reader/${ch2Id}`, { waitUntil: 'load' });
      await page.waitForSelector('.book .blk');
      if (await page.locator('.book.turned').count()) {
        await page.click('.read-foot button:text-is("Pages")');
        await page.waitForSelector('.book.scrolled .blk');
      }
      await page.waitForFunction(() => document.querySelectorAll('.book .margin .gloss').length >= 2);
      await waitForCondition(() => page.evaluate(() =>
        [...document.querySelectorAll('.book .margin .gloss:not(.folded):not(.ex-sign)')].some((el) => /chill of the iron rail/i.test(el.textContent || ''))
      ), `expected unfolded Ask gloss in ${theme}/${light}`, 6000);

      const checkOrder = await page.evaluate(() => {
        const all = [...document.querySelectorAll('.book .margin .gloss:not(.folded):not(.ex-sign)')];
        const single = all.find((el) => /chill of the iron rail/i.test(el.textContent || ''));
        const two = all.find((el) => el.hasAttribute('data-two') && /share one ledger/i.test(el.textContent || ''));
        const measure = (el) => {
          if (!el) return null;
          const gq = el.querySelector('.gq');
          const asked = el.querySelector('.mk-asked');
          const who = el.querySelector('.who');
          const gx = el.querySelector('.gx');
          return {
            hasGq: Boolean(gq),
            askedTop: asked?.getBoundingClientRect().top ?? 9999,
            askedBottom: asked?.getBoundingClientRect().bottom ?? 9999,
            whoTop: who?.getBoundingClientRect().top ?? 9999,
            gxTop: gx?.getBoundingClientRect().top ?? 9999,
            align: gq ? getComputedStyle(gq).textAlign : '',
          };
        };
        return { single: measure(single), two: measure(two) };
      });
      ok(checkOrder.single?.hasGq, `${theme}/${light}: single-agent gloss renders .gq: ${JSON.stringify(checkOrder)}`);
      ok(checkOrder.single.askedTop < checkOrder.single.whoTop && checkOrder.single.whoTop < checkOrder.single.gxTop,
        `${theme}/${light}: single-agent gloss must read Question -> Agent -> Answer: ${JSON.stringify(checkOrder.single)}`);
      ok(checkOrder.single.align !== 'justify', `${theme}/${light}: question must not be justified: ${JSON.stringify(checkOrder.single)}`);
      ok(checkOrder.two?.hasGq && checkOrder.two.askedTop < checkOrder.two.whoTop,
        `${theme}/${light}: two-agent gloss must put question before agent names: ${JSON.stringify(checkOrder.two)}`);
    }
  });

  await runner.check('No page errors occurred', async () => {
    equal(pageErrors.length, 0, 'page errors: ' + pageErrors.join('; '));
  });
} finally {
  await browser.close();
  await srv.stop();
}

runner.finish();
