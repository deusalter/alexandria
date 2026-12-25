// The page where you choose a manuscript: each of them laid out page by page, made from its own words.
import fs from 'node:fs';
import path from 'node:path';
import { openStudio, equal, ok } from './helpers/studio.mjs';

const t = await openStudio(), { check } = t.runner, SHEETS = '.laid-out', said = (p, n = 0) => p.locator('.begin-on').nth(n).textContent();
const P = 'The mole was built twice, the second time by people who had watched the first one go, and out of worse stone. ', many = (n) => Array.from({ length: n }, (_, i) => `Paragraph ${i + 1}. ${P}${P}`).join('\n\n') + '\n';
const LONG = { title: 'Harbours', chapters: [{ n: 1, title: 'The Weighbridge', text: many(30) }, { n: 2, title: 'What the *Pilots* Knew', text: many(22) }, { n: 3, title: '', text: 'Short.\n' }] };
/** Another manuscript beside the first, written as a file. */
function beside(a, title, texts) {
  const id = 'ms-' + title.toLowerCase(), at = path.join(a.dir, 'manuscripts', id); fs.mkdirSync(at, { recursive: true });
  texts.forEach((x, i) => fs.writeFileSync(path.join(at, `0${i + 1}-chapter.md`), x)); fs.writeFileSync(path.join(at, 'manuscript.json'), JSON.stringify({ id, title, kind: 'essay', parts: [], chapters: texts.map((_, i) => ({ id: `${id}/0${i + 1}`, n: i + 1, title: 'Part ' + (i + 1), file: `0${i + 1}-chapter.md` })) }, null, 2)); return id;
}
async function open(a, how = {}, theme = 'mordant') { const p = t.watch(await (await t.context(how)).newPage()); await p.goto(`${a.base}/ui/index.html?theme=${theme}&nohint#studio/new`, { timeout: 45000 }); await laid(p); return p; }
const laid = (p) => p.waitForFunction((s) => document.querySelector(s + ' [role=option] i') && document.querySelector(s + ' canvas').width > 40, SHEETS).then(() => p.evaluate(() => document.fonts.ready.then(() => new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r))))));
const writing = (p) => p.waitForFunction(() => window.AX?.state.page?.view && document.activeElement?.closest('.cm-content')), caret = (p) => p.evaluate(() => { const { state } = AX.state.page.view, m = state.selection.main; return { empty: m.empty, next: state.sliceDoc(m.head, m.head + 24), seen: (() => { const r = AX.state.page.view.coordsAtPos(m.head), b = document.querySelector('.writing-page').getBoundingClientRect(); return !!r && r.top >= b.top && r.bottom <= b.bottom; })() }; });
/** How much of the accent is drawn on the pages of one manuscript, and where: that is your place. */
const ribbon = (p, n = 0) => p.evaluate((n) => { const c = document.querySelectorAll('.laid-out canvas')[n], x = document.createElement('canvas').getContext('2d'), s = getComputedStyle(c); x.fillStyle = s.caretColor; x.fillRect(0, 0, 1, 1); const [r, g, b] = x.getImageData(0, 0, 1, 1).data, d = c.getContext('2d').getImageData(0, 0, c.width, c.height).data; let much = 0, left = 1e9, top = 1e9; for (let i = 0; i < d.length; i += 4) if (Math.abs(d[i] - r) + Math.abs(d[i + 1] - g) + Math.abs(d[i + 2] - b) < 6 && d[i + 3] > 250) { much++; left = Math.min(left, i / 4 % c.width); top = Math.min(top, Math.floor(i / 4 / c.width)); } const k = c.width / c.getBoundingClientRect().width; return much ? { x: left / k, y: top / k } : null; }, n);
const pages = (p, n = 0) => p.evaluate((n) => [...document.querySelectorAll('.laid-out')[n].querySelectorAll('[role=option]')].map((o) => ({ name: o.getAttribute('aria-label'), runs: [...o.children].map((i) => { const b = i.getBoundingClientRect(); return { x: b.x, y: b.y, w: b.width, h: b.height }; }) })), n);

const checks = [
  () => check('the words of a chapter become pages: every word once and in order, without your notes to yourself and footnotes, and each page knows where it begins', async () => {
    const a = await t.archive(LONG), p = await open(a), got = await p.evaluate(async () => {
      const { leaves } = await import(new URL('studio/laid.js', document.baseURI).href), text = '# A light\n\n' + Array.from({ length: 60 }, (_, i) => `Line ${i} of *many* words[^1], and some more of them to fill it.`).join('\n\n') + '\n\n<!-- not\n\nthis -->\n\n***\n\n> Said once.\n\n- one\n- two\n\n![A lamp](pictures/lamp.png)\n\n[^1]: A note at the foot.\n    And its second line.\n\nLast.\n', l = leaves('Name', text), lines = l.flatMap((x) => x.lines).filter(Boolean);
      return { most: Math.max(...l.map((x) => x.lines.length)), starts: l.slice(1).map((x) => /\S/.test(text[x.from]) && (x.from === 0 || /\s/.test(text[x.from - 1]))), rising: l.every((x, i) => !i || x.from > l[i - 1].from), letters: lines.flatMap((x) => x.words || []).reduce((n, k) => n + k, 0), want: text.replace(/<!--[\s\S]*?-->|\[\^1\]:.*\n.*\n|\[\^1\]|!\[.*?\)|[*>#]|^- /gm, '').replace(/\s/g, '').length, stars: lines.filter((x) => x.stars).length, pictures: lines.filter((x) => x.picture).length, empty: leaves('', '').length };
    });
    ok(got.most <= 31, 'a page is a page: ' + got.most); ok(got.starts.length > 1 && got.starts.every(Boolean) && got.rising, 'each begins at a word, after the one before'); equal(got.letters, got.want, 'every letter'); equal([got.stars, got.pictures, got.empty], [1, 1, 1], 'stars, a picture, and an empty chapter');
  }),
  () => check('a press on a page opens the manuscript there, with nothing chosen, and when you come back that page is marked', async () => {
    const a = await t.archive(LONG), was = a.files(), p = await open(a); equal(await ribbon(p), null, 'you have no place yet'); equal(await said(p), '', 'and nothing is said of one');
    const [, two] = await pages(p); ok(two.runs.length >= 1 && /^What the Pilots Knew, \d+ pages$/.test(two.name), two.name); const r = two.runs.at(-1), n = Number(/(\d+) pages/.exec(two.name)[1]), at = { x: r.x + r.w - 6, y: r.y + r.h / 2 };
    await p.mouse.move(at.x, at.y); await p.waitForFunction(() => document.querySelector('.begin-on').textContent === 'What the Pilots Knew'); ok(await p.locator(SHEETS + ' b').isVisible(), 'the page under the pointer is marked');
    const want = await p.evaluate(async ([text, n]) => { const { leaves } = await import(new URL('studio/laid.js', document.baseURI).href), l = leaves('What the *Pilots* Knew', text); return [l.length, text.slice(l.at(-1).from).slice(0, 24)]; }, [LONG.chapters[1].text.trimEnd(), n]); equal(want[0], n, 'as many as are said');
    await p.mouse.click(at.x, at.y); await writing(p); const c = await caret(p); equal([c.empty, c.next, c.seen], [true, want[1], true], 'you are where that page begins, and see it');
    await p.evaluate(() => { location.hash = '#studio/new'; }); await p.waitForSelector(SHEETS); await laid(p); equal(await said(p), 'What the Pilots Knew', 'your chapter'); const red = await ribbon(p), now = (await pages(p))[1].runs.at(-1), b = await p.locator(SHEETS + ' canvas').boundingBox();
    ok(red && b.x + red.x > now.x + now.w - now.h && b.x + red.x < now.x + now.w && Math.abs(b.y + red.y - now.y) < now.h / 2, 'the mark is on that page: ' + JSON.stringify([red, now])); equal(a.files(), was, 'no word is changed');
  }),
  () => check('by keyboard: from the name to its pages, through the chapters, and in', async () => {
    const a = await t.archive(LONG), p = await open(a); await p.focus('.begin-row a'); await p.keyboard.press('Tab'); equal(await p.evaluate(() => document.activeElement.className), 'laid-out', 'one stop for all pages'); equal(await said(p), 'The Weighbridge', 'where you are');
    ok(await p.evaluate(() => { const i = document.querySelector('.laid-out [aria-selected=true] i'); return getComputedStyle(i).outlineStyle === 'solid' && document.activeElement.getAttribute('aria-activedescendant') === i.parentElement.id; }), 'and it is seen');
    await p.keyboard.press('ArrowRight'); equal(await said(p), 'What the Pilots Knew'); await p.keyboard.press('End'); equal(await p.locator('.laid-out [aria-selected=true]').getAttribute('aria-label'), 'Chapter 3, 1 page', 'one without a name'); await p.keyboard.press('ArrowLeft'); await p.keyboard.press('Enter'); await writing(p);
    const c = await caret(p); equal([c.empty, c.next], [true, 'Paragraph 1. The mole wa'], 'at its first word'); equal(await p.evaluate(() => location.hash), `#studio/${t.MS}/02`);
  }),
  () => check('the one you were in comes first, long looks long, and what is written elsewhere is laid out while the title you type stays', async () => {
    const a = await t.archive(LONG), id = beside(a, 'Lamps', ['One.\n', 'Two.\n']), p = await open(a), names = () => p.locator('.begin-name').allTextContents(), size = async () => { const l = [await pages(p, 0), await pages(p, 1)]; return l.map((x) => Math.round(x[0].runs[0].h)); };
    const [h1, h2] = await size(); equal(h1, h2, 'pages of one size'); await p.evaluate((id) => { location.hash = `#studio/${id}/02`; }, id); await writing(p); await p.evaluate(() => { location.hash = '#studio/new'; }); await p.waitForSelector(SHEETS); await laid(p); equal(await names(), ['Lamps', 'Harbours'], 'the last one first'); equal(await said(p, 0), 'Part 2'); equal(await said(p, 1), '', 'the other has no place');
    await p.fill('.begin-title', 'Ropes'); await p.locator(SHEETS).nth(1).focus(); const before = (await pages(p, 1)).map((x) => x.name);
    await a.api('PATCH', '/api/manuscripts/' + t.MS, { title: 'Quays' }); await p.waitForFunction(() => document.querySelectorAll('.begin-name')[1]?.textContent === 'Quays'); fs.writeFileSync(a.file(3), many(12)); await p.waitForFunction((was) => { const o = document.querySelectorAll('.laid-out')[1]?.querySelectorAll('[role=option]')[2]; return o && o.getAttribute('aria-label') !== was; }, before[2]);
    equal(await p.evaluate(() => [document.activeElement === document.querySelectorAll('.laid-out')[1], document.querySelector('.begin-title').value]), [true, 'Ropes'], 'the keyboard and your title stay'); beside(a, 'Nets', ['New.\n']); await p.waitForFunction(() => document.querySelectorAll('.begin-ms').length === 3);
  }),
  () => check('in a narrow window, a wide one and by night they stay inside the page and can be told from it', async () => {
    const a = await t.archive(LONG); for (const [width, height, theme] of [[700, 800, 'mordant'], [1920, 1080, 'zwischenraum'], [1280, 800, 'tacet']]) {
      const p = await open(a, { viewport: { width, height }, colorScheme: width === 1280 ? 'dark' : 'light' }, theme), all = (await pages(p)).flatMap((x) => x.runs), box = await p.locator(SHEETS).boundingBox(); ok(all.every((r) => r.x >= box.x - 1 && r.x + r.w <= box.x + box.width + 1 && r.y + r.h <= box.y + box.height + 1), 'inside at ' + width);
      ok(await p.evaluate(() => { const d = document.querySelector('.desk-begin'); return d.scrollWidth <= d.clientWidth + 1; }), 'nothing to the side at ' + width); if (width < 1900) ok(box.y + box.height <= height + 1, 'a manuscript like this is seen whole at ' + width + ': ' + (box.y + box.height));
      const [ink, ground] = await p.evaluate(() => { const c = document.querySelector('.laid-out canvas'), d = c.getContext('2d').getImageData(0, 0, c.width, c.height).data, l = []; for (let i = 0; i < d.length; i += 4) if (d[i + 3] === 255) l.push(d[i] * .3 + d[i + 1] * .6 + d[i + 2] * .1); l.sort((a, b) => a - b); return [l[Math.floor(l.length * .01)], l[Math.floor(l.length * .9)]]; }); ok(Math.abs(ground - ink) > 60, `lines are seen in ${theme}: ${ink} ${ground}`);
      await p.setViewportSize({ width: width - 150, height }); await p.waitForFunction(() => { const s = document.querySelector('.laid-out'), w = s.clientWidth; return [...s.querySelectorAll('i')].every((i) => i.offsetLeft + i.offsetWidth <= w + 1); }); await p.close();
    }
  }),
];
await Promise.all([0, 1, 2].map(async () => { while (checks.length) await checks.shift()(); }));
await t.finish();
