// A name looked up in a book: where you have met it so far, in the book's own words, and nothing of what comes later.
import fs from 'node:fs';
import path from 'node:path';
import { openBook } from '../ui/reader/book.js';
import { openReader, equal, ok, select } from './helpers/reader.mjs';

// A small book, for what the function says by itself.
const small = async (chapters, language = 'English') => {
  const texts = chapters.map((c, i) => ({ id: `t${i + 1}`, workId: 'w', title: `Day ${i + 1}`, blocks: c.map((text, j) => ({ id: `t${i + 1}:${j + 1}`, kind: 'p', text })) })), work = { id: 'w', language, anchorTexts: texts.map((t) => t.id) };
  const by = new Map([['w', work], ...texts.map((t) => [t.id, t])]), book = openBook({ A: { get: (id) => by.get(id), isWorkTextsLoaded: () => true, texts, annotationsOn: () => [] }, api: async () => ({ texts }) }, 'w');
  await book.words(); return Object.assign((name, textId, n, start) => book.met(name, { textId, block: n && `${textId}:${n}`, start }), { further: book.further });
};
const line = (x) => x.snippet.map(([s, on]) => (on ? `*${s}*` : s)).join('');

const t = await openReader(['w-moby-dick']);
const { check } = t.runner, panel = '.word-panel:not([hidden])', far = `${panel} .lw-far`;
const rows = (p, at = far) => p.locator(`${at} .pp-row`).evaluateAll((all) => all.map((r) => [r.querySelector('.lw-where').textContent, r.querySelector('.pp-line').textContent]));
const number = ([title]) => Number(/\d+/.exec(title)?.[0] || 0);
const lookUp = async (p, block, word) => { await select(p, block, word); await p.click('.selbar button:text-is("Look up")'); await p.waitForSelector(`${panel} :is(.lw-entry, .lw-none, .lw-far)`); };
const type = async (p, word) => { await p.keyboard.press('w'); await p.keyboard.type(word); await p.keyboard.press('Enter'); await p.waitForSelector(`${panel} :is(.lw-entry, .lw-none, .lw-far)`); };

try {
  await check('a name is told from a word by its capitals, up to the place and no further', async () => {
    const met = await small([
      ['“Rowan!” It was late when they called for Rowan again.', 'The rowan by the gate had lost its leaves, and nobody spoke of it.', 'Then Rowan, a baker from the hill, came in with the bread.', 'We thanked Rowan.'],
      ['It was said that Rowan slept.', 'Nobody saw old Rowan’s cart, or Rowan, that day. Rowan was my uncle by then.'],
      ['In the end Rowan drowned.']]);
    const at = met('Rowan’s', 't2', 2, 15); equal(at.name, 'Rowan'); equal(at.here, false, 'it had not stood in the paragraph before that');
    equal(at.before.map((x) => x.block), ['t1:1', 't1:3', 't1:4', 't2:1']); equal(at.few.map((x) => x.block), ['t1:1', 't1:3', 't1:4', 't2:1'].filter((b) => at.few.some((x) => x.block === b)), 'in the order of the book');
    ok(at.few.some((x) => line(x) === 'Then *Rowan*, a baker from the hill, came in with the bread.'), 'who it is, is among the few: ' + at.few.map(line));
    ok(!JSON.stringify(at).includes('drowned') && !JSON.stringify(at).includes('uncle'), 'something of what comes later is told');
    equal(met('Rowan', 't2', 2).here, true); equal(met('rowan', 't1', 1).before, []); equal(met('Rowan', 't3', null).before.length, 5, 'of a chapter with only its name in view nothing is told');
    const here = { textId: 't2', block: 't2:1' }, on = { textId: 't2', block: 't2:2' }, before = { textId: 't1', block: 't1:4' }; equal([met.further(here, on), met.further(on, here), met.further(before, here), met.further(here, before), met.further(here, null), met.further(here, { textId: 'gone', block: 'gone:1' }), met.further({ textId: 't2', block: null }, here)], [on, on, here, here, here, here, here]);
    equal([met('gate', 't3', 1), met('We', 't3', 1), met('Nobody', 't3', 1), met('Marigold', 't3', 1), met('R', 't3', 1), met('  ', 't3', 1)], [null, null, null, null, null, null]);
  });
  await check('a name with a small word before it, one in a long sentence, and one in letters without capitals', async () => {
    const met = await small([[`They saw ${'the long road and '.repeat(20)}there stood Ysolde de Winter with ${'a lamp and '.repeat(20)}nothing else.`, 'Here was de Winter.'], ['وصل سعيد إلى المدينة في المساء.']]);
    const [long] = met('Ysolde', 't2', 1).before; ok(line(long).length < 260 && line(long).startsWith('…') && line(long).endsWith('…') && line(long).includes('*Ysolde*'), line(long));
    equal(met('de Winter', 't2', 1).before.length, 2); equal(met('سعيد', 't2', 1), null);
    const talk = await small([['“Hallo! Marit’s here,” said the boy. He ran. “Come in, Marit. Sit down.” She did.', 'Then came Marit.'], ['End.']]); equal(talk('Marit', 't2', 1).before.map(line), ['“Hallo! *Marit*’s here,” said the boy.', 'Then came *Marit*.'], 'speech begins where it begins');
    const said = [['Er sah das Haus und sah Klara, die im Haus stand.', 'Das Haus war leer.']]; equal([(await small(said, 'German'))('Haus', 't1', 2), !!(await small(said, 'Dutch'))('Klara', 't1', 2)], [null, true], 'in German every noun has a capital');
  });

  await check('looked up on the page it shows who that is, from earlier chapters only, and other books beside', async () => {
    const at = path.join(t.dir, 'books', 'w-mates'); fs.mkdirSync(path.join(at, 'text'), { recursive: true });
    fs.writeFileSync(path.join(at, 'meta.json'), JSON.stringify({ id: 'w-mates', title: 'On Mates', author: 'Clara Fenwick', language: 'English' }));
    fs.writeFileSync(path.join(at, 'text', '001.json'), JSON.stringify({ id: 't-mates-1', workId: 'w-mates', title: 'One', blocks: [{ id: 't-mates-1:1', kind: 'p', text: 'Of all mates in books, Starbuck is the soberest.' }], footnotes: [] }));
    const p = await t.page('#reader/t-moby-dick-61'); await lookUp(p, 't-moby-dick-61:1', 'Starbuck'); await p.waitForSelector(`${far} .pp-row`);
    const few = await rows(p); equal(few.length, 4); ok(few.some(([, s]) => /^The chief mate of the Pequod was Starbuck/.test(s)), few.map(String).join('\n')); ok(few.every((r) => number(r) < 61), 'from a later chapter: ' + few.map(([c]) => c));
    equal(await p.locator(`${panel} .lw-none`).count(), 0, 'and it does not say that no dictionary has it');
    const other = await rows(p, `${panel} .lw-list >`); ok(other.every(([c]) => !/^Chapter|Moby/.test(c)), 'this book stands under Elsewhere: ' + other.map(([c]) => c)); ok(other.some(([, s]) => /soberest/.test(s)), 'the other book is not there: ' + other);
    const all = p.locator(`${far} .lw-all`), many = Number(/\d+/.exec(await all.textContent())[0]); await all.focus(); await p.keyboard.press('Enter');
    const every = await rows(p); equal(every.length, many); ok(many > 40 && every.every((r) => number(r) <= 61), 'all of them go too far'); equal(await all.count(), 0);
    equal(await p.evaluate(() => [...document.querySelectorAll('.lw-far .pp-row')].indexOf(document.activeElement)), 1, 'the keyboard is in the list');
    await p.keyboard.press('Shift+Tab'); await p.keyboard.press('Enter'); await p.waitForSelector('.way-back'); equal(await p.locator(panel).count(), 0);
    equal(await p.evaluate(() => window.AX.state.page.id), 't-moby-dick-21'); await p.waitForFunction(() => [...(CSS.highlights.get('page-find') || [])].some((r) => r.toString().replaceAll('\u00ad', '') === 'Starbuck'));
  });

  await check('at its first place, and before it', async () => {
    const p = await t.page('#reader/t-moby-dick-112'); await lookUp(p, 't-moby-dick-112:1', 'Perth'); equal(await p.locator(`${panel} .lw-none`).textContent(), 'First met here.'); equal(await p.locator(`${panel} .lw-all`).count(), 0);
    await p.waitForFunction(() => /First met here\.$/.test(document.getElementById('say').textContent)); await p.keyboard.press('Escape');   // Perth is a city too: the meaning first
    const q = await t.page('#reader/t-moby-dick-1'); await type(q, 'queequeg'); equal(await q.locator(far).textContent(), 'Not met yet.'); ok(!(await q.locator(panel).textContent()).includes('Chapter'), 'and something of him is told: ' + await q.locator(panel).textContent());
    // Looking back at a passage from further on, you have met whom you met.
    const r = await t.page('#reader/t-moby-dick-61'); await r.evaluate(() => { location.hash = '#reader/t-moby-dick-3?at=t-moby-dick-3:1'; }); await r.waitForFunction(() => window.AX.state.page.id === 't-moby-dick-3' && document.querySelector('.way-back')); await type(r, 'starbuck'); ok((await rows(r)).some(([, s]) => /^The chief mate/.test(s)), await r.locator(panel).textContent());
  });

  await check('a word is looked up as before: its meaning, and its places in the whole book', async () => {
    const p = await t.page('#reader/t-moby-dick-61'); for (const word of ['whale', 'Captain']) { await type(p, word); await p.waitForSelector(`${panel} .lw-entry`); equal(await p.locator(far).count(), 0, word); ok(await p.locator(`${panel} .pp-row`).count() > 0, word); await p.keyboard.press('Escape'); }
  });
} finally { await t.finish(); }
