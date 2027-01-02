#!/usr/bin/env node
// One word by keys: with a sentence chosen, . and , go through its words, and what works on the sentence works on the word.
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { authenticateContext, createRunner, launchBrowser, startRealServer } from './ui-harness.mjs';

const runner = createRunner();
const errors = [];
const must = (ok, what) => { if (!ok) throw new Error(what); };
const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'word-keys-'));
const write = (rel, value) => {
  const file = path.join(dir, ...rel.split('/'));
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file, JSON.stringify(value));
};
const filler = 'Grey water lay under the mole while the boats were tied against the tide. '.repeat(12);
const blocks = [
  'The lamp-keeper didn’t count 1,000 well-known co\u00ADoper\u00ADa\u00ADtive boats—not one. It rained after.',
  '私は本を読みます。',
  ...Array.from({ length: 40 }, (_, i) => `${i}. ${filler}`),
].map((text, i) => ({ id: `t-words-1:${i + 1}`, n: i + 1, kind: 'p', text, ...(i === 1 ? { lang: 'ja' } : {}) }));
write('books/w-words/meta.json', { id: 'w-words', title: 'Words on the Mole', author: 'A. Wick', year: 1904, textIds: ['t-words-1'], anchorTexts: ['t-words-1'] });
write('books/w-words/text/001.json', { id: 't-words-1', workId: 'w-words', n: 1, title: 'First Watch', blocks, footnotes: [] });

let srv = null, browser = null;
try {
  srv = await startRealServer({ archiveDir: dir });
  browser = await launchBrowser();
  const ctx = await browser.newContext({ viewport: { width: 1280, height: 800 }, reducedMotion: 'reduce' });
  await authenticateContext(ctx, srv);
  const page = await ctx.newPage();
  page.setDefaultTimeout(process.env.CI ? 20000 : 12000);
  page.on('pageerror', e => errors.push(e.message));
  const chosen = () => page.evaluate(() => getSelection().toString().replaceAll('\u00ad', ''));
  const now = async (key, want) => {
    await page.keyboard.press(key);
    await page.waitForFunction(w => getSelection().toString().replaceAll('\u00ad', '') === w, want)
      .catch(async () => must(false, `${key}: "${await chosen()}" is chosen, not "${want}"`));
  };
  const open = async () => {
    await page.goto('about:blank');
    await page.goto(`${srv.baseUrl}/ui/index.html?fresh&nohint&theme=mordant&light=day#reader/t-words-1`);
    await page.waitForSelector('.blk');
    await page.waitForFunction(() => document.fonts.status === 'loaded');
    await page.waitForTimeout(500);
  };
  const FIRST = 'The lamp-keeper didn’t count 1,000 well-known cooperative boats—not one.';
  const WORDS = ['The', 'lamp-keeper', 'didn’t', 'count', '1,000', 'well-known', 'cooperative', 'boats', 'not', 'one'];

  await runner.check('. and , go through the words of the chosen sentence, and a screen reader hears each', async () => {
    await open();
    await now('j', FIRST);
    for (const word of WORDS) {
      await now('.', word);
      await page.waitForFunction(w => [...document.querySelectorAll('[aria-live]')].some(e => e.textContent.trim() === w), word);
    }
    await now('.', 'one');
    await now(',', 'not');
  });

  await runner.check('Up, Down and Escape give the sentence back, J goes on, and a second Escape lets go', async () => {
    await open();
    await now('j', FIRST);
    await now(',', 'one');
    await now('Escape', FIRST);
    await now('.', 'The');
    await now('ArrowDown', FIRST);
    await now('.', 'The');
    await now('ArrowUp', FIRST);
    await now('.', 'The');
    await now('j', 'It rained after.');
    await now('Escape', '');
  });

  await runner.check('a language without spaces has words too', async () => {
    await open();
    await now('j', FIRST);
    await now('j', 'It rained after.');
    await now('j', '私は本を読みます。');
    await now('.', '私');
    await now('.', 'は');
    await now('.', '本');
  });

  await runner.check('M marks that one word', async () => {
    await open();
    await now('j', FIRST);
    await now('.', 'The');
    await now('.', 'lamp-keeper');
    await page.keyboard.press('m');
    const marks = path.join(dir, 'notes', 'w-words.jsonl');
    const found = () => fs.existsSync(marks) && fs.readFileSync(marks, 'utf8').includes('"lamp-keeper"');
    for (let i = 0; i < 100 && !found(); i++) await page.waitForTimeout(100);
    must(found(), 'no mark on the word alone was written');
  });

  await runner.check('Right still turns the page with a word chosen', async () => {
    await open();
    await now('j', FIRST);
    await now('.', 'The');
    const atTop = () => page.evaluate(() => {
      const r = document.querySelector('.blk').getBoundingClientRect();
      return `${Math.round(r.left)} ${Math.round(r.top)}`;
    });
    const before = await atTop();
    await page.keyboard.press('ArrowRight');
    await page.waitForFunction(was => {
      const r = document.querySelector('.blk').getBoundingClientRect();
      return `${Math.round(r.left)} ${Math.round(r.top)}` !== was;
    }, before).catch(() => must(false, 'the page did not turn'));
    must(!WORDS.slice(1).includes(await chosen()), 'Right moved through the words');
  });

  await runner.check('no page errors', async () => must(!errors.length, errors.join(' | ')));
} finally {
  if (browser) await browser.close();
  if (srv) await srv.stop();
  fs.rmSync(dir, { recursive: true, force: true });
}
process.exit(runner.finish() ? 1 : 0);
