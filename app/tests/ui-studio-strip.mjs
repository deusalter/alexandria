// The front page's strip of the whole book at 1280x800: every chapter is one column as wide as the others, the longest
// chapter makes the whole row smaller instead of breaking in two, and no chapter's name is cut.
import { openStudio, equal, ok } from './helpers/studio.mjs';

const t = await openStudio();
const { check } = t.runner;
const NAMES = ['The pour', 'Eleven days', 'The mould', 'Cinder wharf', 'Salt & ash', 'The ironmaster', 'Two barges', 'Night watch', 'The eighth vent', 'The ledger', 'Winter bell'];
const prose = (sentences) => Array.from({ length: sentences }, (_, i) => `The river ${'went on and '.repeat(i % 4)}went.`).join(' ');

await check('one column to a chapter, whole names, nothing past its own column', async () => {
  const a = await t.archive({ title: 'The Founder’s Daughter', chapters: NAMES.map((title, i) => ({ n: i + 1, title, text: i === 5 ? prose(150) : i < 9 ? prose(30 + i) : '' })) });
  const ctx = await t.context();
  // What was last drawn on the strip, as it was asked for.
  await ctx.addInitScript(() => {
    const seen = (window.strip = { bars: [], words: [] }), of = Object.getPrototypeOf(document.createElement('canvas').getContext('2d'));
    const mine = (g) => g.canvas.classList.contains('sf-gait-canvas');
    const keep = (name, take) => { const was = of[name]; of[name] = function (...args) { if (mine(this)) take(this, ...args); return was.apply(this, args); }; };
    keep('clearRect', () => { seen.bars.length = 0; seen.words.length = 0; });
    keep('fillRect', (g, x, y, w, h) => { if (h < 3) seen.bars.push({ x, y, w, h }); });
    keep('fillText', (g, text, x, y) => seen.words.push({ text, x, y, w: g.measureText(text).width }));
  });
  const p = t.watch(await ctx.newPage());
  await p.goto(`${a.base}/ui/index.html?theme=proof&light=night&nohint#studio/${t.MS}/home`, { timeout: 45000 });
  await p.evaluate(() => document.fonts.ready);
  await p.waitForFunction(() => window.strip.bars.length > 200 && window.strip.words.length > 11);
  const got = await p.evaluate(() => ({ ...window.strip, width: document.querySelector('.sf-gait-stage').clientWidth }));

  const columns = [...new Set(got.bars.map((b) => Math.round(b.x)))].sort((x, y) => x - y);
  equal(columns.length, 9, `nine chapters are written, and each is one column: ${columns}`);
  ok(Math.max(...got.bars.map((b) => b.y)) - Math.min(...got.bars.map((b) => b.y)) < 300, 'the strokes stay within the strip');

  const numbers = got.words.filter((w) => /^\d+$/.test(w.text)).sort((x, y) => x.x - y.x);
  equal(numbers.length, 11);
  for (const [i, n] of numbers.entries()) {
    const end = numbers[i + 1]?.x ?? got.width, own = got.words.filter((w) => w !== n && w.x >= n.x && w.x < end).sort((x, y) => x.y - y.y || x.x - y.x);
    equal(own.map((w) => w.text).join(' ').replace(/- /g, ''), NAMES[i], `the whole name of chapter ${i + 1}`);
    for (const w of own) ok(w.x + w.w <= end + 0.5, `“${w.text}” stays in its column: ${Math.round(w.x + w.w)} of ${Math.round(end)}`);
  }
  await p.close();
});

await t.finish();
