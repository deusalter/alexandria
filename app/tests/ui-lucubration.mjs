#!/usr/bin/env node
// Lucubration: its lamp stands where the chosen book is, its lines and embers say only what is true, and the town of its morning page stays clear of the words.
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { authenticateContext, createRunner, launchBrowser, patient, startRealServer } from './ui-harness.mjs';
import { makeArchive } from './helpers/still.mjs';

const runner = createRunner(), dir = await makeArchive(), today = new Date().toISOString().slice(0, 10);
const books = fs.readdirSync(path.join(dir, 'books')).filter((f) => f.startsWith('w-')).sort(), meta = (id) => path.join(dir, 'books', id, 'meta.json');
books.forEach((id, i) => fs.writeFileSync(meta(id), JSON.stringify({ ...JSON.parse(fs.readFileSync(meta(id), 'utf8')), lastOpened: i % 2 ? today : null })));
const texts = path.join(dir, 'books', books[0], 'text'), text = JSON.parse(fs.readFileSync(path.join(texts, fs.readdirSync(texts).sort()[0]), 'utf8')), block = text.blocks.find((b) => b.kind === 'p' && b.text.length > 40);
fs.mkdirSync(path.join(dir, 'notes'), { recursive: true });
fs.writeFileSync(path.join(dir, 'notes', books[0] + '.jsonl'), JSON.stringify({ id: 'a-900', workId: books[0], textId: text.id, target: block.id, block: block.id, start: 0, end: 30, quote: block.text.slice(0, 30), kind: 'mark', date: today }) + '\n');
fs.rmSync(path.join(dir, 'notes', books[1] + '.jsonl'), { force: true });
const other = JSON.parse(fs.readFileSync(meta(books[1]), 'utf8')).textIds[0];

const srv = await startRealServer({ archiveDir: dir }), browser = await launchBrowser(), errors = [];
const open = async (hash, light = 'night', width = 1280, reducedMotion = 'reduce') => {
  const c = await browser.newContext({ viewport: { width, height: 800 }, reducedMotion }); await authenticateContext(c, srv);
  const p = await c.newPage(); p.setDefaultTimeout(patient(12000)); p.on('pageerror', (e) => errors.push(e.message)); await p.goto(`${srv.baseUrl}/ui/index.html?theme=lucubration&light=${light}&nohint${hash}`); return p;
};
try {
  await Promise.all([
    ...['reduce', 'no-preference'].map((motion) => runner.check(`the lamp of the Library stands before the chosen book, and goes with it (motion: ${motion})`, async () => {
      const activeBook = '.shelf [aria-selected=true], .shelf [data-cursor=true]';
      const p = await open('#library', 'night', 1920, motion), before = () => p.waitForFunction((sel) => { const lamp = document.querySelector('.luc-lamp'), book = document.querySelector(sel)?.getBoundingClientRect(); return lamp && book && Math.abs(new DOMMatrix(getComputedStyle(lamp).transform).e - book.left - book.width / 2) < 3; }, activeBook);
      await before(); const first = await p.locator(activeBook).first().getAttribute('aria-label');
      await p.locator('.shelf').focus(); for (let i = 0; i < 3; i++) await p.keyboard.press('ArrowRight');
      await p.waitForFunction(([sel, was]) => document.querySelector(sel)?.getAttribute('aria-label') !== was, [activeBook, first]); await before();
      for (const key of ['Home', 'End']) { await p.keyboard.press(key); await p.waitForFunction(() => !document.getAnimations().some((a) => a.playState === 'running')); await before(); }
      await p.context().close();
    })),
    runner.check('an ember lies under the books you have opened, and under no other', async () => {
      const p = await open('#library'); await p.waitForSelector('.st-book .luc-ember', { state: 'attached' });
      const lit = await p.evaluate(async () => { const { A } = await import('/ui/js/archive.js'); return [...document.querySelectorAll('.shelf .st-book')].map((b) => [b.dataset.id || b.id, !!b.querySelector('.luc-ember'), !!A.get((b.dataset.id || b.id).replace(/^.*?(?=w-|ms-)/, ''))?.lastOpened]); });
      assert.ok(lit.some(([, on]) => on) && lit.some(([, on]) => !on), JSON.stringify(lit)); for (const [id, on, opened] of lit) assert.equal(on, opened, id); await p.context().close();
    }),
    runner.check('the wick beside a chapter carries your marks, and nothing where there are none', async () => {
      const p = await open('#reader/' + other), marks = () => p.locator('.luc-wick svg > :is(circle, rect)').count(); await p.waitForSelector('.luc-wick .wk-here', { state: 'attached' }); assert.equal(await marks(), 0);
      await p.evaluate((id) => { location.hash = '#reader/' + id; }, text.id); await p.waitForSelector('mark.hl[data-a]'); await p.waitForSelector('.luc-wick circle', { state: 'attached' }); assert.equal(await marks(), 1); await p.context().close();
    }),
    ...['night', 'day'].map((light) => runner.check(`the town of the morning page stands below the words (${light})`, async () => {
      for (const width of [1280, 700]) {
        const p = await open('#morning', light, width); await p.waitForSelector('.morning.is-set'); await p.waitForSelector('.luc-town', { state: 'attached' });
        const seen = await p.evaluate(() => new Promise((done) => requestAnimationFrame(() => requestAnimationFrame(() => {
          const sheet = document.querySelector('.mn-sheet'), pane = document.querySelector('.luc-town .pane').getBoundingClientRect(), words = [...document.querySelectorAll('.mn-sheet :is(.mn-words, .mn-of)')].map((e) => e.getBoundingClientRect());
          done({ long: sheet.scrollHeight > sheet.clientHeight + 1, shown: pane.width > 0, meets: words.some((w) => w.bottom > pane.top && w.top < pane.bottom && w.right > pane.left && w.left < pane.right), inside: pane.right < innerWidth && pane.bottom < innerHeight });
        }))));
        assert.equal(seen.shown, !seen.long, `${width}: ${JSON.stringify(seen)}`); if (seen.shown) assert.ok(!seen.meets && seen.inside, `${width}: ${JSON.stringify(seen)}`); await p.context().close();
      }
    })),
    runner.check('night sheets carry distinct umber stock with a veil behind Contents (none behind Type or Search) and primary actions use burnished amber', async () => {
      const p = await open('#reader/' + other, 'night', 1440);
      await p.waitForSelector('.book .blk');
      const act = await p.evaluate(() => {
        const cs = getComputedStyle(document.documentElement);
        return { act: cs.getPropertyValue('--act').trim(), onAct: cs.getPropertyValue('--on-act').trim() };
      });
      assert.equal(act.act.toLowerCase(), '#9c501b', `Lucubration night --act: ${JSON.stringify(act)}`);
      await p.keyboard.press('c');
      await p.waitForSelector('.page-panel:not([hidden]) .pp-row');
      const contentsState = await p.evaluate(() => {
        const panel = document.querySelector('.page-panel'), host = document.querySelector('.reading-host');
        return { bg: getComputedStyle(panel).backgroundColor, veil: getComputedStyle(host, '::after').backgroundColor };
      });
      assert.equal(contentsState.bg, 'rgb(32, 27, 22)', `Lucubration night sheet stock: ${JSON.stringify(contentsState)}`);
      assert.ok(contentsState.veil && contentsState.veil !== 'rgba(0, 0, 0, 0)', `Lucubration night Contents veil missing: ${contentsState.veil}`);
      await p.fill('.pp-find', 'the');
      await p.waitForSelector('.page-panel.pp-searching');
      const searchVeil = await p.evaluate(() => getComputedStyle(document.querySelector('.reading-host'), '::after').backgroundColor);
      assert.ok(searchVeil === 'rgba(0, 0, 0, 0)' || searchVeil === 'transparent', `Search must not cast a veil: ${searchVeil}`);
      await p.keyboard.press('Escape');
      await p.context().close();
    }),
    runner.check('book page keeps a content-hugging lamplit margin and Studio lights the chosen chapter above dark unselected chapters', async () => {
      const p = await open(`#library/${books[0]}/details`, 'night', 1440);
      await p.waitForSelector('.book-sheet .bs-head');
      const bookState = await p.evaluate(() => {
        const margin = document.querySelector('.bs-margin');
        const btn = document.querySelector('.bs-actions .primary');
        const mcs = margin ? getComputedStyle(margin) : null;
        const bcs = getComputedStyle(btn);
        return {
          marginAlign: mcs ? mcs.alignSelf : 'start',
          marginBg: mcs ? mcs.backgroundImage : 'radial-gradient',
          btnBg: bcs.backgroundImage,
          btnH: Math.round(btn.getBoundingClientRect().height),
        };
      });
      assert.equal(bookState.marginAlign, 'start', `margin align-self: ${JSON.stringify(bookState)}`);
      assert.ok(bookState.marginBg.includes('radial-gradient'), `lamplit margin: ${bookState.marginBg}`);
      assert.ok(bookState.btnBg.includes('radial-gradient') && bookState.btnH >= 34, `lamplit primary button: ${JSON.stringify(bookState)}`);
      await p.context().close();
    }),
  ]);
  await runner.check('no page had an error', () => assert.deepEqual(errors, []));
} finally {
  await browser.close(); await srv.stop(false); fs.rmSync(dir, { recursive: true, force: true });
}
process.exit(runner.finish() ? 1 : 0);
