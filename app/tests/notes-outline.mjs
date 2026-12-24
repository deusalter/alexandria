// The headings of a note in the column move its sections: each with all that is under it, by Alt and an arrow or with the
// mouse, and no word is lost or comes under another heading. The words are invented.
import { openBare, equal, ok } from './helpers/bare.mjs';
import { holds, moveSection, placesFor, sectionsOf, whereNow } from '../ui/js/mind/outline.js';

const BEDS = 'Four of them.\n\n## Soil\n\nHeavy.\n\n### Lime\n\nOne sack.\n\n### Sand\n\nNone.\n\n## Water\n\nTwo weeks.\n\n## Paths\n\nFirst.\n';

// Three thousand sections moved at random. → what went wrong, or ''
function trial() {
  let seed = 7;
  const rnd = (k) => { seed = (seed * 48271) % 2147483647; return seed % k; }, name = (src, x) => (x ? src.slice(x.from).split(/\r?\n/)[0] : ''), lines = (s) => s.split(/\r?\n/).filter(Boolean).sort().join('\n');
  const under = (src) => { const all = sectionsOf(src); return new Map(all.map((x) => [name(src, x), name(src, all.findLast((y) => y.from < x.from && y.to >= x.to))])); };
  for (let n = 0; n < 3000; n++) {
    const nl = rnd(5) ? '\n' : '\r\n', piece = (i) => (i || rnd(2) ? '#'.repeat(1 + rnd(4)) + ' h' + i + nl.repeat(1 + rnd(2)) : '') + (rnd(4) ? 'words ' + i + nl + (rnd(3) ? '' : '```' + nl + '# no heading' + nl + '```' + nl) : '');
    const src = Array.from({ length: 2 + rnd(9) }, (_, i) => piece(i)).join(rnd(3) ? nl : '') + (rnd(2) ? nl : '') + (rnd(6) ? '' : ['```', '$$', '%%'][rnd(3)] + nl + 'to the end' + nl), all = sectionsOf(src), me = all[rnd(all.length || 1)], to = me ? placesFor(src, me.i) : []; if (!to.length) continue;
    const at = to[rnd(to.length)]; if (!holds(src, me.i, at)) continue;
    const next = moveSection(src, me.i, at), told = JSON.stringify([src, name(src, me), at, next]); if (lines(src) !== lines(next) || src.length !== next.length) return 'not the same lines: ' + told;
    const was = under(src), is = under(next); for (const [k, v] of was) if (k !== name(src, me) && v !== is.get(k)) return k + ' came under another heading: ' + told;
    const own = name(src, me), i = sectionsOf(next).find((x) => name(next, x) === own).i; if (!was.get(own) && is.get(own)) continue;   // it stood alone above the first heading, and is under one now
    if (!placesFor(next, i).some((x) => moveSection(next, i, x) === src)) return 'it cannot go back: ' + told;
  }
  return '';
}
if (process.argv[2] === 'trial') { console.log(trial() || 'fine'); process.exit(0); }

const t = await openBare(['css/shell.css', 'css/scale.css', 'css/mind.css']);
const lay = async (text, called = '') => {
  const p = await t.page({ body: '<div class="mind" style="display:grid;grid-template-columns:260px 600px;gap:40px"><div id="l"><a class="nc-note on">Beds</a><a class="nc-note">Comfrey</a></div><div id="d" class="scroller" style="height:500px;overflow:auto;position:relative"></div></div>' });
  await p.evaluate(async ([text, called]) => {
    const { sheet } = await import('/ui/js/mind/sheet.js'), { outline } = await import('/ui/js/mind/outline.js'); window.now = text; window.called = called;
    window.s = sheet({ text, ctx: { link: (a, b) => b, tag: (x) => '#' + x, address: (u, k) => k, embed: (x) => x }, onChange: (x) => { window.now = x; } }); const d = document.getElementById('d'); d.append(s.el); window.o = outline(document.getElementById('l'), d, s, () => { const x = s.el.querySelector('.md-block'); x?.classList.toggle('is-name', x.localName === 'h2' && x.textContent === window.called); });
  }, [text, called]);
  return p;
};
const now = (p) => p.evaluate(() => now), rows = (p) => p.$$eval('.nc-heads button', (l) => l.map((b) => (b.classList.contains('deep') ? '- ' : '') + b.textContent + (b === document.activeElement ? ' <' : '')));

await Promise.all([
  t.runner.check('three thousand sections moved at random: every line is still there, under the heading it was under, and it can go back', async () => { const wrong = trial(); ok(!wrong, wrong); }),
  t.runner.check('a section is known again when the words round it are others, and none goes where another would lose its own', () => {
    const one = '### Notes\n\nOne.\n\n', two = '### Notes\n\nTwo.\n\n', src = one + '## Upper\n\n' + two, at = (s, words) => sectionsOf(s).find((x) => s.startsWith(words, x.from)).i;
    equal([whereNow(src, at(src, one), '### Notes\n\nNew.\n\n' + src), whereNow(src, at(src, two), src.replace('One.', 'One.\n\n### Notes'))], [2, 4], 'more of its name above it'); const moved = one + two + '## Upper\n\n'; equal(whereNow(src, at(src, two), moved), at(moved, two), 'moved itself'); equal(whereNow(src, at(src, two), one), null, 'gone');
    equal([whereNow(src, at(src, two), src.replace('Two.', 'Two!')), whereNow(one + two, at(one + two, one), two)], [at(src, two), null], 'other words under it, and gone from above one of its name');
    const bare = ['### Notes\n\n## A\n\n## B\n\n### Notes\n', '## A\n\n## B\n\n### Notes\n\n### Notes\n']; equal(whereNow(bare[1], 2, bare[0]), 0, 'back where it was, though another reads the same');
    const code = '## Same\n\n```\n## Same\n```\n\n## Open\n\n```\nto the end\n'; equal(sectionsOf(code).map((x) => holds(code, x.i, x.from ? 0 : code.length)), [false, false], 'code that ends and code that does not');
  }),
  t.runner.check('Alt and an arrow move a section with all that is under it, one by one, and one undo each', async () => {
    const p = await lay(BEDS); equal(await rows(p), ['Soil', '- Lime', '- Sand', 'Water', 'Paths'], 'the outline'); await p.click('.nc-heads button:nth-child(1)'); await p.keyboard.press('Alt+ArrowDown');
    equal(await now(p), 'Four of them.\n\n## Water\n\nTwo weeks.\n\n## Soil\n\nHeavy.\n\n### Lime\n\nOne sack.\n\n### Sand\n\nNone.\n\n## Paths\n\nFirst.\n', 'past the next'); equal(await rows(p), ['Water', 'Soil <', '- Lime', '- Sand', 'Paths'], 'and you are still on it');
    await p.keyboard.press('Alt+ArrowDown'); equal(await rows(p), ['Water', 'Paths', 'Soil <', '- Lime', '- Sand'], 'to the end'); ok((await now(p)).endsWith('First.\n\n## Soil\n\nHeavy.\n\n### Lime\n\nOne sack.\n\n### Sand\n\nNone.\n'), 'the last line ends as it did'); const last = await now(p); await p.keyboard.press('Alt+ArrowDown'); equal(await now(p), last, 'and no further');
    await p.keyboard.press('Control+z'); await p.keyboard.press('Control+z'); equal(await now(p), BEDS, 'undone'); await p.keyboard.press('Control+Shift+z'); ok((await now(p)) !== BEDS, 'and on again'); await p.keyboard.press('Control+z');
    await p.focus('.nc-heads button:nth-child(2)'); await p.keyboard.press('Alt+ArrowUp'); equal(await now(p), BEDS, 'the first under a heading does not leave it upwards'); await p.keyboard.press('Alt+ArrowDown'); await p.keyboard.press('Alt+ArrowDown'); equal(await rows(p), ['Soil', '- Sand', 'Water', '- Lime <', 'Paths'], 'downwards it goes on under the next');
  }),
  t.runner.check('with the mouse: a line shows where it lands, Esc leaves it, a press leads there, and what you write is in the outline', async () => {
    const p = await lay(BEDS), box = (i) => p.locator('.nc-heads button').nth(i).boundingBox(), a = await box(3), b = await box(0), carry = async () => { await p.mouse.move(a.x + 60, a.y + a.height / 2); await p.mouse.down(); await p.mouse.move(a.x + 62, a.y - 6, { steps: 3 }); await p.mouse.move(b.x + 60, b.y + 3, { steps: 4 }); };
    await carry(); ok(await p.evaluate(() => !document.querySelector('.nc-land').hidden), 'a line'); equal(await p.$$eval('.nc-heads .moving', (l) => l.map((x) => x.textContent)), ['Water'], 'what is carried'); await p.keyboard.press('Escape'); await p.mouse.up(); equal([await now(p), await p.locator('.nc-land').count()], [BEDS, 0], 'left');
    await carry(); await p.mouse.up(); equal(await rows(p), ['Water <', 'Soil', '- Lime', '- Sand', 'Paths'], 'landed'); await p.keyboard.press('Control+z'); equal(await now(p), BEDS, 'undone');
    const from = await box(0), low = await box(4); await p.mouse.move(from.x + 60, from.y + 6); await p.mouse.down(); await p.mouse.move(low.x + 60, low.y + low.height - 3, { steps: 5 }); equal(await p.$$eval('.nc-heads .moving', (l) => l.map((x) => x.textContent)), ['Soil', 'Lime', 'Sand'], 'what is under it goes along'); const flat = await p.locator('.nc-land').boundingBox(); await p.keyboard.press('Escape'); await p.mouse.up();
    const lime = await box(1); await p.mouse.move(lime.x + 60, lime.y + 6); await p.mouse.down(); await p.mouse.move(low.x + 60, low.y + low.height - 3, { steps: 5 }); const deep = await p.locator('.nc-land').boundingBox(); ok(deep.x > flat.x + 4, 'the line stands where the names of its level stand'); await p.keyboard.press('Escape'); await p.mouse.up(); equal(await now(p), BEDS, 'and nothing moved');
    await p.click('.nc-heads button:last-child'); equal(await now(p), BEDS, 'a press only leads there'); await p.click('.sheet h3:text("Water")'); await p.keyboard.press('End'); await p.keyboard.type(' and rain'); await p.keyboard.press('Escape'); await p.waitForFunction(() => document.querySelector('.nc-heads').textContent.includes('Water and rain'));
  }),
  t.runner.check('it moves what its row names, also when words were written above, under a name that stands twice, and out of a paragraph you are still in', async () => {
    const p = await lay(BEDS), carry = async (from, to, dy) => { const a = await p.locator('.nc-heads button').nth(from).boundingBox(), b = await p.locator('.nc-heads button').nth(to).boundingBox(); await p.mouse.move(a.x + 60, a.y + a.height / 2); await p.mouse.down(); await p.mouse.move(b.x + 60, b.y + dy, { steps: 5 }); await p.mouse.up(); };
    await p.click('.sheet > p'); await p.keyboard.press('End'); await p.keyboard.type(' Or five.'); await p.keyboard.press('Enter'); await p.keyboard.press('Enter'); await p.keyboard.type('More.'); await p.keyboard.press('Escape'); const MORE = BEDS.replace('Four of them.', 'Four of them. Or five.\n\nMore.'); equal(await now(p), MORE, 'two paragraphs above');
    await p.focus('.nc-heads button:nth-child(4)'); await p.keyboard.press('Alt+ArrowDown'); equal(await rows(p), ['Soil', '- Lime', '- Sand', 'Paths', 'Water <'], 'Water it is'); await p.keyboard.press('Control+z'); equal([await now(p), await rows(p)], [MORE, ['Soil', '- Lime', '- Sand', 'Water <', 'Paths']], 'back, and you with it');
    await p.click('.sheet > p >> nth=1'); await p.keyboard.press('End'); await p.keyboard.press('Enter'); await p.keyboard.press('Enter'); await p.keyboard.type('And more.'); await carry(3, 0, 3); equal(await now(p), MORE.replace('More.', 'More.\n\nAnd more.').replace('## Water\n\nTwo weeks.\n\n', '').replace('## Soil', '## Water\n\nTwo weeks.\n\n## Soil'), 'out of a paragraph you are in');
    const TWICE = '## Lower\n\n### Notes\n\nOne.\n\n## Upper\n\n### Notes\n\nTwo.\n\n## Paths\n\nFirst.\n', q = await lay(TWICE); await q.click('.sheet > h4 >> nth=1'); await q.keyboard.press('Escape'); await q.focus('.nc-heads button:nth-child(4)'); await q.keyboard.press('Alt+ArrowDown'); equal(await now(q), '## Lower\n\n### Notes\n\nOne.\n\n## Upper\n\n## Paths\n\nFirst.\n\n### Notes\n\nTwo.\n', 'the second of the name');
    const OPEN = '## Lower\n\nOne.\n\n## Upper\n\nTwo.\n\n## Paths\n\n```\nto the end\n', r = await lay(OPEN); await r.focus('.nc-heads button:nth-child(2)'); await r.keyboard.press('Alt+ArrowDown'); equal(await now(r), OPEN, 'no heading goes into code that has no end'); await r.keyboard.press('Alt+ArrowUp'); equal(await rows(r), ['Upper <', 'Lower', 'Paths'], 'upwards it goes');
    const a = await r.locator('.nc-heads button').nth(0).boundingBox(), b = await r.locator('.nc-heads button').nth(2).boundingBox(), line = () => r.evaluate(() => { const x = document.querySelector('.nc-land'); return x ? !x.hidden : null; }); await r.mouse.move(a.x + 60, a.y + a.height / 2); await r.mouse.down(); await r.mouse.move(b.x + 60, b.y + 3, { steps: 4 }); equal(await line(), true, 'a line where it can land'); await r.mouse.move(b.x + 60, b.y + b.height - 2, { steps: 3 }); equal(await line(), false, 'none where it cannot'); await r.mouse.up(); equal(await rows(r), ['Upper <', 'Lower', 'Paths'], 'left where it was');
  }),
  t.runner.check('it keeps to what you pressed when the outline changes at that moment', async () => {
    const p = await lay(BEDS), at = (i) => p.locator('.nc-heads button').nth(i).boundingBox(), a = await at(3), b = await at(0); await p.mouse.move(a.x + 60, a.y + a.height / 2); await p.mouse.down(); await p.mouse.move(b.x + 60, b.y + 3, { steps: 4 }); await p.evaluate(() => o.draw(document.getElementById('l'))); equal(await p.evaluate(() => [document.querySelectorAll('.nc-land:not([hidden])').length, [...document.querySelectorAll('.nc-heads .moving')].map((x) => x.textContent)]), [1, ['Water']], 'still in your hand'); await p.mouse.up(); equal(await rows(p), ['Water <', 'Soil', '- Lime', '- Sand', 'Paths'], 'and it lands'); await p.keyboard.press('Control+z');
    await p.click('.sheet h3:text("Soil")'); await p.keyboard.press('End'); await p.keyboard.type('s'); await p.click('.nc-heads button:text("Water")'); equal(await rows(p), ['Soils', '- Lime', '- Sand', 'Water <', 'Paths'], 'the keyboard goes along, out of a heading you were writing');
    const BOTH = 'Begin.\n\n## Lower\n\n### Notes\n\nOne.\n\n## Upper\n\n### Notes\n\nTwo.\n\n## Paths\n\nFirst.\n', q = await lay(BOTH); await q.click('.sheet > p'); await q.keyboard.press('End'); await q.keyboard.press('Enter'); await q.keyboard.press('Enter'); await q.keyboard.type('### Notes'); await q.focus('.nc-heads button:nth-child(2)'); await q.keyboard.press('Alt+ArrowDown'); const OTHER = BOTH.replace('Begin.', 'Begin.\n\n### Notes'); equal(await now(q), OTHER.replace('### Notes\n\nOne.\n\n## Upper\n\n', '## Upper\n\n### Notes\n\nOne.\n\n'), 'the one you pressed, not the new one of its name'); await q.keyboard.press('Control+z'); equal([await now(q), await rows(q)], [OTHER, ['- Notes', 'Lower', '- Notes <', 'Upper', '- Notes', 'Paths']], 'and back');
    for (const [what, keys, i] of [['one more above it', async (s) => { await s.keyboard.press('End'); await s.keyboard.press('Enter'); await s.keyboard.press('Enter'); await s.keyboard.type('## Clay'); }, 3], ['one less above it', async (s) => { await s.keyboard.press('Home'); for (let n = 0; n < 3; n++) await s.keyboard.press('Delete'); }, 3]]) {
      const s = await lay(BEDS); await s.evaluate(() => { document.getElementById('d').scrollTo = (x) => { window.led = x.top; }; }); await s.click('.sheet h3:text("Soil")'); await keys(s); const w = await s.locator('.nc-heads button').nth(i).boundingBox(); await s.mouse.move(w.x + 60, w.y + w.height / 2); await s.mouse.down(); await s.mouse.up();
      ok((await rows(s)).includes('Water <') && (await rows(s)).length !== 5, what + ': ' + (await rows(s)).join()); equal(await s.evaluate(() => window.led), await s.evaluate(() => [...document.querySelectorAll('.sheet h3')].find((x) => x.textContent === 'Water').offsetTop - 40), what + ', it leads to the one you pressed');
    }
    for (const [under, to] of [['One.', '## Upper\n\n### Notes\n\nTwo.'], ['#### Deep\n\nOne.', '## Upper\n\n### Notes\n\nTwo.']]) {
      const src = '## Lower\n\n### Notes\n\n' + under + '\n\n' + to + '\n\n## Paths\n\nFirst.\n', s = await lay(src); await s.click('.sheet h3:text("Lower")'); await s.keyboard.press('End'); await s.keyboard.press('Enter'); await s.keyboard.press('Enter'); await s.keyboard.type('### Notes'); await s.focus('.nc-heads button:nth-child(2)'); await s.keyboard.press('Alt+ArrowDown');
      equal(await now(s), '## Lower\n\n### Notes\n\n## Upper\n\n### Notes\n\n' + under + '\n\n### Notes\n\nTwo.\n\n## Paths\n\nFirst.\n', 'the one you pressed, not a new one of its name right above it');
    }
    const c = await lay('# Alpha\n\n## Notes\n\nOne.\n\n## Notes\n\nTwo.\n\n## Paths\n\nThree.\n', 'Alpha'), l = await c.locator('.nc-heads button').nth(1).boundingBox(), dim = () => c.$$eval('.nc-heads button', (all) => all.map((x) => x.classList.contains('moving')).join()); equal(await rows(c), ['Notes', 'Notes', 'Paths'], 'without the name'); await c.mouse.move(l.x + 60, l.y + l.height / 2); await c.mouse.down(); await c.mouse.move(l.x + 60, l.y + l.height + 6, { steps: 4 });
    await c.mouse.move(l.x + 60, l.y + l.height / 2 + 2, { steps: 4 }); await c.evaluate(() => { window.called = 'Beta'; o.draw(document.getElementById('l')); }); equal([await dim(), await c.locator('.nc-land').count()], ['false,false,true,false', 1], 'the one in your hand, though a heading came above it'); const e = await c.locator('.nc-heads button').nth(3).boundingBox(); await c.mouse.move(e.x + 60, e.y + e.height - 2, { steps: 4 }); await c.mouse.up();
    equal([await now(c), await dim()], ['# Alpha\n\n## Notes\n\nOne.\n\n## Paths\n\nThree.\n\n## Notes\n\nTwo.\n', 'false,false,false,false'], 'and that one lands');
    const n = await lay('# Beds\n\n' + BEDS, 'Beds'); equal((await rows(n))[0], 'Soil', 'the name of the note is not in it'); await n.evaluate(() => { window.seen = []; new MutationObserver(() => seen.push(document.querySelector('.nc-heads').textContent)).observe(document.getElementById('l'), { childList: true, subtree: true }); }); await n.click('.sheet h2'); await n.keyboard.press('Escape'); await n.click('.sheet > p'); await n.keyboard.press('Escape'); equal([(await n.evaluate(() => seen)).filter((x) => x.includes('Beds')), (await rows(n))[0]], [[], 'Soil'], 'also when you were in it');
  }),
]);
await t.finish();
