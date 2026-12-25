#!/usr/bin/env node
// The Reader before you have a book (ui/js/places/first-book.js): the ten classics and the guide, each open at its own first
// words. In sight in every theme; the arrows go through them; Read puts one on your shelf and goes on from those very words.
import { ALL_THEMES, authenticateContext, createRunner, launchBrowser, patient, startRealServer, waitForCondition } from './ui-harness.mjs';

const runner = createRunner(), ok = (cond, msg) => { if (!cond) throw new Error(msg); }, equal = (a, b, msg) => ok(JSON.stringify(a) === JSON.stringify(b), `${msg}: ${JSON.stringify(a)}, not ${JSON.stringify(b)}`);
const browser = await launchBrowser(), errors = [];
/** An empty archive of its own with the Reader open in it. */
async function empty(check, { size = [1280, 800], before = null, ready = '.first-words' } = {}) {
  const srv = await startRealServer(), c = await browser.newContext({ viewport: { width: size[0], height: size[1] }, reducedMotion: 'reduce' });
  try {
    await authenticateContext(c, srv); const p = await c.newPage(); p.setDefaultTimeout(patient(15000)); p.on('pageerror', (e) => errors.push(e.message)); if (before) await before(p);
    await p.goto(`${srv.baseUrl}/ui/index.html?theme=mordant&light=day&nohint#reader`, { waitUntil: 'load' }); await p.waitForSelector(ready); await check(p, async (at) => (await fetch(srv.baseUrl + at, { headers: srv.headers })).json());
  } finally { await c.close(); await srv.stop(); }
}
const chosen = (p) => p.evaluate(() => [document.querySelector('.first-row[aria-selected=true]').textContent, document.querySelector('.first-title').textContent]);
/** Goes through all of them in every theme and says what is wrong: cut, out of sight, too faint, not in the theme's hand. */
const through = (p, themes, lights, fits) => p.evaluate(async ([themes, lights, fits]) => {
  const { setTheme, setLight } = await import('/ui/js/themes.js'), wrong = [], two = () => new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r))), hands = new Set(), c = document.createElement('canvas').getContext('2d', { willReadFrequently: true });
  const light = (v) => { c.fillStyle = v; c.fillRect(0, 0, 1, 1); return [...c.getImageData(0, 0, 1, 1).data].slice(0, 3).map((x) => ((x /= 255) <= .04045 ? x / 12.92 : ((x + .055) / 1.055) ** 2.4)).reduce((n, x, i) => n + x * [.2126, .7152, .0722][i], .05); }, against = (a, b) => { const x = [light(a), light(b)]; return Math.max(...x) / Math.min(...x); };
  for (const theme of themes) for (const by of lights) {
    setTheme(theme); setLight(by); const $ = (s) => document.querySelector(s), say = (what) => wrong.push(`${theme} by ${by}, ${$('.first-title').textContent}: ${what}`); for (let i = 0; i < 200 && document.documentElement.dataset.theme !== theme; i++) await two(); await document.fonts.ready; await two();
    for (let i = 0; i < 200 && !$('.first-line svg'); i++) await two(); hands.add($('.first-line svg')?.innerHTML);
    for (const row of document.querySelectorAll('.first-row')) {
      row.click(); const S = $('.first-sheet'), read = $('.first-sheet .primary').getBoundingClientRect(), name = row.querySelector('b'), leaf = getComputedStyle(S).backgroundColor;
      if (S.scrollWidth > S.clientWidth + 1 || $('.first-title').scrollWidth > $('.first-title').clientWidth + 1) say('wider than the page'); if (name.scrollWidth > name.clientWidth + 1) say('its name is cut');
      if (fits && (read.bottom > innerHeight - 8 || S.scrollHeight > S.clientHeight + 1)) say(`out of sight, ${Math.round(read.bottom)}, ${S.scrollHeight - S.clientHeight} too long`);
      const faint = [['.first-title', 4.5], ['.first-by', 4.5], ['.first-words', 7]].filter(([s, n]) => against(getComputedStyle($(s)).color, leaf) < n); if (faint.length) say('faint: ' + faint); const initial = against(getComputedStyle($('.first-words'), '::first-letter').color, leaf); if (initial < 3) say('its first letter is faint: ' + initial.toFixed(1));
    }
    document.querySelector('.first-row').click(); await two();
  }
  if (lights.length > 1 && hands.size < themes.length) wrong.push(`${hands.size} hands in ${themes.length} themes`); return wrong;
}, [themes, lights, fits]);

const half = Math.ceil(ALL_THEMES.length / 2);
await Promise.all([
  ...[ALL_THEMES.slice(0, half), ALL_THEMES.slice(half)].map((themes, i) => runner.check(`all of them are in sight in every theme, day and night, at 1280 by 800 (${i + 1} of 2)`, () => empty(async (p) => { equal(await through(p, themes, ['day', 'night'], true), [], 'wrong'); }))),
  runner.check('also at 900; in a window of 600 the page goes on below the names', async () => {
    await empty(async (p) => { equal(await through(p, ALL_THEMES, ['day'], true), [], 'at 900'); await p.setViewportSize({ width: 600, height: 800 }); equal(await through(p, ['mordant', 'habitus', 'selvedge'], ['day'], false), [], 'at 600'); await p.locator('.first-sheet .primary').scrollIntoViewIfNeeded(); ok(await p.locator('.first-sheet .primary').isVisible(), 'Read is not there'); }, { size: [900, 800] });
  }),
  runner.check('the arrows go through them, Enter opens one at the words you saw, and it is on your shelf', () => empty(async (p, get) => {
    const { books, guide } = await get('/api/starters'); equal(await p.locator('.first-row').count(), books.length + 1, 'the books'); equal(await chosen(p), ['The Guide', guide.title], 'first'); equal(await p.textContent('.first-words'), guide.opens.words, 'its words');
    ok(await p.evaluate(() => document.activeElement.classList.contains('first-list')), 'the keyboard is not on them'); await p.keyboard.press('ArrowUp'); equal((await chosen(p))[0], 'The Guide', 'above the first'); await p.keyboard.press('End'); equal((await chosen(p))[0], 'Heart of Darkness', 'End'); await p.keyboard.press('ArrowDown'); equal((await chosen(p))[0], 'Heart of Darkness', 'below the last'); await p.keyboard.press('Home'); equal((await chosen(p))[0], 'The Guide', 'Home');
    for (let i = 0; i < 6; i++) await p.keyboard.press('ArrowDown'); equal(await chosen(p), ['Moby-Dick', 'Moby-Dick; or, The Whale'], 'six on'); ok(/^Call me Ishmael\./.test(await p.textContent('.first-words')), 'its first words');
    equal(await p.getAttribute('.first-list', 'aria-activedescendant'), await p.getAttribute('.first-row[aria-selected=true]', 'id'), 'said'); equal((await get('/api/works')).works?.length ?? (await get('/api/works')).length, 0, 'nothing is added by looking');
    await p.keyboard.press('Enter'); await p.waitForSelector('.book .blk'); ok(/^#reader\/t-moby-dick-1\b/.test(await p.evaluate(() => location.hash)), 'another page: ' + await p.evaluate(() => location.hash));
    const words = p.locator('.book .blk', { hasText: 'Call me Ishmael.' }).first(); await words.waitFor(); const box = await words.boundingBox(); ok(box.y > 0 && box.y < 800, 'they are out of sight: ' + box.y);
    await p.keyboard.press('1'); await waitForCondition(async () => await p.locator('.shelf [role=option]').count() === 1, 'it is not on the shelf', 15000); await p.keyboard.press('2'); await p.waitForSelector('.book .blk'); equal(await p.locator('.first-book').count(), 0, 'the Reader has a book now');
  })),
  runner.check('by mouse: a name, then Read; what cannot be added says so and can be tried again', () => empty(async (p) => {
    let refuse = true; await p.route('**/api/starters/walden*', (r) => (refuse ? r.fulfill({ status: 507, json: { error: 'There is no room left on this disk.' } }) : r.continue()));
    await p.getByRole('option', { name: /^Walden/ }).click(); await p.getByRole('button', { name: 'Read Walden' }).click(); await waitForCondition(async () => /no room left/.test(await p.innerText('#toast')), 'it does not say why');
    equal([await p.innerText('.first-sheet .primary'), (await chosen(p))[0]], ['Read', 'Walden'], 'not as it was'); refuse = false; await p.getByRole('button', { name: 'Read Walden' }).click(); await p.locator('.book .blk', { hasText: 'When I wrote the following pages' }).first().waitFor();
  })),
  runner.check('the guide opens like the others, and your own book is asked for', () => empty(async (p) => {
    const asked = p.waitForEvent('filechooser'); await p.getByRole('button', { name: 'Add your own' }).click(); await asked;
    await p.getByRole('button', { name: 'Read The Guide' }).click(); await p.waitForSelector('.book .blk'); ok(/^#reader\/t-the-guide/.test(await p.evaluate(() => location.hash)), 'another book');
  })),
  runner.check('when they cannot be told, the Reader says that no book is open', () => empty(async (p) => { ok((await p.innerText('.page.reader')).includes('No book open'), 'it does not say so'); equal(await p.locator('.first-book').count(), 0, 'half a page'); }, { before: (p) => p.route('**/api/starters', (r) => r.fulfill({ status: 500, json: { error: 'no' } })), ready: '.page.reader:not(.first-book)' })),
]);
await runner.check('no page errors', () => ok(!errors.length, errors.join('; ')));
await browser.close();
process.exit(runner.finish() ? 1 : 0);
