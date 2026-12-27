// Which way words run, decided paragraph by paragraph from what is written: in the Studio, in Notes, in the daybook and
// in Search, for a person who writes in Arabic, Hebrew and English on one page.
import fs from 'node:fs';
import path from 'node:path';
import { saveDiscovery } from '../server/connections/store.mjs';
import { openStudio, equal, ok } from './helpers/studio.mjs';
import { createSampleEpub, importEpubApi } from './ui-harness.mjs';
import { directionOf } from '../ui/js/script.js';

const t = await openStudio(), { check } = t.runner;
const AR = 'المترجم رجل يقف بين بيتين', MIXED = 'قال الجاحظ in his Book of Animals إن الترجمة صعبة', EN = 'The translator weighs his words.', HE = 'ואף בעברית כך';
const TEXT = [AR + '.[^1]', EN, '> ' + HE, '1234', MIXED + '<!-- see page 4 -->', 'Last <!-- انظر الفصل -->words.', '![' + HE + '](pictures/house.png)', '[^1]: الحيوان، ص 76'].join('\n\n');
async function open(a, hash, wait, how = {}) { const p = t.watch(await (await t.context(how)).newPage()); await p.goto(`${a.base}/ui/index.html?theme=mordant&nohint${hash}`, { timeout: 45000 }); await p.waitForSelector(wait); return p; }
const ways = (p, sel) => p.evaluate((sel) => [...document.querySelectorAll(sel)].map((e) => [e.textContent.trim().slice(0, 12), getComputedStyle(e).direction]), sel);
const put = (p, text, end = true) => p.evaluate(([text, end]) => { const v = AX.state.page.view, i = v.state.doc.toString().indexOf(text); v.dispatch({ selection: { anchor: i + (end ? text.length : 0) }, scrollIntoView: true }); v.focus(); }, [text, end]);
const at = (p) => p.evaluate(() => { const v = AX.state.page.view, m = v.state.selection.main, l = v.state.doc.lineAt(m.head), c = v.coordsAtPos(m.head, m.assoc || 1); return { off: m.head - l.from, len: l.length, x: Math.round(c.left), chosen: Math.abs(m.head - m.anchor), dir: v.textDirectionAt(m.head) ? 'rtl' : 'ltr' }; });

const checks = [
  () => check('the way of a paragraph is that of its first letter, past everything that is not its own words', async () => {
    for (const [text, way] of [[AR, 'rtl'], [HE, 'rtl'], [EN, 'ltr'], ['陸羽《茶經》', 'ltr'], ['— «' + HE + '»', 'rtl'], ['12. ', null], ['', null], ['<!-- see --> ' + AR, 'rtl'], ['[^1]: ' + AR, 'rtl'], ['[see @smith2001, p. 4] ' + AR, 'rtl'],
      ['[!note] ' + HE, 'rtl'], ['[' + AR + '](http://a.example/b)', 'rtl'], ['`code` ' + AR, 'rtl'], ['- [x] ' + AR, 'rtl'], ['![[map.png]] ' + AR, 'rtl'], ['[[Folder/Page|' + AR + ']]', 'rtl'], ['[[' + EN + ']] ' + AR, 'ltr'], ['&nbsp;' + AR, 'rtl'], ['www.a.example ' + AR, 'rtl'], ['www.a.example/long/way', null], ['https://a.example ' + AR, 'rtl'], ['3 < 4 ' + AR, 'rtl'], ['\u200Fabc', 'rtl'], ['#idea ' + AR, 'rtl'], ['#فكرة and more', 'ltr'], ['#فكرة #idea', 'rtl'], ['![cat](a.png) ' + AR, 'rtl'], ['$x$ ' + AR, 'rtl'], ['$5 and $6 ' + AR, 'ltr'], ['𞤀𞤣𞤤𞤢𞤥', 'rtl']]) equal(directionOf(text), way, JSON.stringify(text));
  }),
  () => check('in the Studio every paragraph runs its own way, one without letters as the one before, and its notes with their words', async () => {
    const a = await t.archive({ title: 'Between', chapters: [{ n: 1, title: 'المترجم', text: TEXT }] }), p = await open(a, `#studio/${t.MS}/01`, '.writing-page .cm-line');
    const got = (await ways(p, '.writing-page .cm-line:not(.ed-hidden)')).map((x) => x[1]).join(' '); equal(got, 'rtl rtl ltr rtl rtl rtl ltr rtl', 'chapter name, Arabic, English, Hebrew quotation, a number, mixed, English, a picture with a Hebrew caption');
    await p.waitForSelector('.fnote'); equal((await ways(p, '.desk-sides .fnote'))[0][1], 'rtl', 'the footnote'); const notes = Object.fromEntries(await ways(p, '.desk-sides .note')); equal(JSON.stringify(notes), JSON.stringify({ 'see page 4': 'ltr', 'انظر الفصل': 'rtl' }), 'notes to self');
    await p.waitForSelector('.read-place .read-n'); const foot = await p.evaluate(() => ['.read-name', '.read-n'].map((s) => document.querySelector('.read-place ' + s).getBoundingClientRect())); ok(foot[1].left - foot[0].right > 6, 'the number stands clear of the title');
  }),
  () => check('in the Studio the caret goes where the arrows point, Home and End are the ends of the line, and a new paragraph runs on', async () => {
    const a = await t.archive({ title: 'Between', chapters: [{ n: 1, title: 'One', text: TEXT }] }), p = await open(a, `#studio/${t.MS}/01`, '.writing-page .cm-line');
    await put(p, MIXED, false); let was = await at(p); equal(was.dir, 'rtl', 'the line'); const right = was.x;
    for (let i = 0; i < MIXED.length; i++) { await p.keyboard.press('ArrowLeft'); const now = await at(p); ok(now.x <= was.x + 1, `ArrowLeft goes left: ${was.x} to ${now.x} after ${i + 1}`); was = now; }
    equal(was.off, MIXED.length, 'the end of the line, at its left'); const left = was.x;
    for (let i = 0; i < MIXED.length; i++) { await p.keyboard.press('ArrowRight'); const now = await at(p); ok(now.x >= was.x - 1, `ArrowRight goes right: ${was.x} to ${now.x} after ${i + 1}`); was = now; }
    equal(was.off, 0, 'and back'); const near = (x, y, what) => ok(Math.abs(x - y) <= 1, `${what}: ${x} instead of ${y}`);
    await p.keyboard.press('ArrowLeft'); await p.keyboard.press('ArrowLeft'); await p.keyboard.press('Home'); near((await at(p)).x, right, 'Home is at the right'); await put(p, AR); await p.keyboard.press('Home'); await p.keyboard.press('End'); const end = await at(p); ok(end.x < right - 40, 'End is at the left'); 
    await put(p, AR, false); await p.keyboard.press('Shift+ArrowLeft'); await p.keyboard.press('Shift+ArrowLeft'); equal(await p.evaluate(() => { const s = AX.state.page.view.state; return s.sliceDoc(s.selection.main.from, s.selection.main.to); }), AR.slice(0, 2), 'the first two letters are chosen');
    await p.keyboard.press('Control+Shift+ArrowLeft'); equal(await p.evaluate(() => { const s = AX.state.page.view.state; return s.sliceDoc(s.selection.main.from, s.selection.main.to); }), AR.split(' ')[0], 'and the word');
    await put(p, HE); await p.keyboard.press('Enter'); await p.keyboard.press('Enter'); await p.waitForFunction(() => AX.state.page.view.textDirectionAt(AX.state.page.view.state.selection.main.head) === 1); ok((await at(p)).x > right - 2, 'an empty paragraph waits at the right');
    await p.keyboard.type('Now English'); equal((await at(p)).dir, 'ltr', 'until it is English'); ok(left < right, 'sides');
  }),
  () => check('in Notes blocks, lists, tables and quotations run their own way, read and written; code runs from the left', async () => {
    const all = () => p.evaluate(() => document.querySelector('.md-edit').select()), a = await t.archive(null), file = path.join(a.dir, 'memory', 'notes', 'مكتبة.md'); fs.mkdirSync(path.dirname(file), { recursive: true });
    fs.writeFileSync(file, `${AR}\n\n- ${AR}\n- English item.\n\n123\n\n${EN}\n\n> ${HE}\n\n| ${AR} | 1 |\n|---|---|\n| b | 2 |\n\n\`\`\`\n${AR}\n\`\`\`\n`);
    const p = await open(a, '#human-memory/n/' + encodeURIComponent('مكتبة.md'), '.sheet > .md-block');
    equal((await ways(p, '.sheet > .md-block')).map((x) => x[1]).join(' '), 'rtl rtl rtl ltr rtl rtl ltr', 'text, list, number, English, quotation, table, code'); equal((await ways(p, '.sheet li > span')).map((x) => x[1]).join(' '), 'rtl ltr', 'the items');
    const box = (sel) => p.evaluate((sel) => { const r = document.querySelector(sel).getBoundingClientRect(); return [Math.round(r.left), Math.round(r.right)]; }, sel); const sheet = await box('.sheet'), item = await box('.sheet li'); ok(item[1] < sheet[1] - 10 && Math.abs(item[0] - sheet[0]) < 2, 'the list is set in from the right');
    equal(await p.evaluate(() => getComputedStyle(document.querySelector('.ns-title')).direction), 'rtl', 'its name');
    await p.click('.sheet > p.md-block'); await p.waitForSelector('.md-edit'); equal(await p.getAttribute('.md-edit', 'dir'), 'rtl', 'under your hands'); await all(); await p.keyboard.type('Now'); equal(await p.getAttribute('.md-edit', 'dir'), 'ltr', 'and as you change it');
    await all(); await p.keyboard.type(AR); await p.click('.sheet-end'); await p.waitForFunction(() => document.querySelector('.md-edit')?.value === ''); equal(await p.getAttribute('.md-edit', 'dir'), 'rtl', 'an empty one runs as the last that has words, not as the code');
    // Where the full stop of each paragraph in the box stands: a copy of it, set the same way.
    const stops = () => p.evaluate(() => { const box = document.querySelector('.md-edit'), s = getComputedStyle(box), d = document.createElement('div'); for (const k of s) d.style.setProperty(k, s.getPropertyValue(k)); d.style.whiteSpace = 'pre-wrap'; d.dir = box.dir; d.textContent = box.value; document.body.append(d); const n = d.firstChild, r = document.createRange(), at = (i) => { r.setStart(n, i); r.setEnd(n, i + 1); return r.getBoundingClientRect(); };
      const out = []; let from = 0; for (const l of box.value.split('\n')) { if (l.trim()) out.push(at(from + l.length - 1).left < at(from + l.search(/\p{L}/u)).left ? 'rtl' : 'ltr'); from += l.length + 1; } d.remove(); return out.join(' '); });
    await p.keyboard.type(EN + '\n\n' + AR + '.'); equal(await stops(), 'ltr rtl', 'an English paragraph and an Arabic one in one box'); await all(); await p.keyboard.type(AR + '.\n\n' + EN); equal(await stops(), 'rtl ltr', 'and the other way round');
    await all(); await p.keyboard.type(AR + '.\nand on.'); equal(await stops(), 'rtl ltr', 'a line begun with a single Enter runs its own way');
    await all(); await p.keyboard.press('Delete'); await p.keyboard.press('Escape'); await p.click('.sheet li'); await p.waitForSelector('.md-edit.is-list'); equal(await stops(), 'rtl ltr', 'the items of a list');
  }),
  () => check('a line begun with a single Enter stands at its own side once it is read, and a paragraph of one language is left alone', async () => {
    const a = await t.archive(null); await a.api('POST', '/api/notes/file', { folder: '', title: 'Verses', content: EN + '\n' + AR + '\n\n' + AR + '\n' + HE + '\n\n' + AR + '\n' + EN + '\n' });
    const p = await open(a, '#human-memory/n/Verses.md', '.sheet > .md-block');
    const sides = await p.$$eval('.sheet > p.md-block', (all) => all.map((el) => { const box = el.getBoundingClientRect(); return [...el.childNodes].filter((n) => n.nodeType === 3 && n.data.trim()).map((n) => { const r = document.createRange(); r.selectNodeContents(n); const at = r.getBoundingClientRect(); return Math.abs(at.left - box.left) < 3 ? 'left' : Math.abs(at.right - box.right) < 3 ? 'right' : 'neither'; }).join(' '); }));
    equal(sides.join(', '), 'left right, right right, right left', 'where the lines stand');
  }),
  () => check('the daybook and Search show each text its own way, a found line from its beginning, and names stay in their column', async () => {
    const a = await t.archive(null), long = Array.from({ length: 12 }, () => AR).join('، ') + '.'; await a.api('POST', '/api/memory', { date: '2026-03-02', title: 'قراءة', body: AR + '\n\n' + EN }); await a.api('POST', '/api/notes/file', { folder: '', title: 'مكتبة', content: EN + '\n\n' + long + '\n' }); await a.api('POST', '/api/notes/file', { folder: '', title: 'Short', content: AR + '\n' });
    const p = await open(a, '#human-memory', '.db-text .md-block'); equal((await ways(p, '.db-text .md-block')).map((x) => x[1]).join(' '), 'rtl ltr', 'the day');
    const left = (sel) => p.evaluate((sel) => { const e = document.querySelector(sel), r = document.createRange(); r.selectNodeContents(e); return Math.round(r.getBoundingClientRect().left - e.getBoundingClientRect().left); }, sel); await p.waitForSelector('.nc-list .nc-note'); ok(await left('.nc-list .nc-note') < 30, 'the name in the column');
    await p.keyboard.press('Control+k'); await p.keyboard.type('بيتين'); await p.waitForSelector('.fi-line mark'); equal((await ways(p, '.fi-line'))[0][1], 'rtl', 'a found line'); ok(await p.evaluate(() => { const e = document.querySelector('.fi-line'), r = document.createRange(), n = document.createTreeWalker(e, NodeFilter.SHOW_TEXT, (x) => x.data ? NodeFilter.FILTER_ACCEPT : NodeFilter.FILTER_SKIP).nextNode(); r.setStart(n, 0); r.setEnd(n, 1); const c = r.getBoundingClientRect(), b = e.getBoundingClientRect(); return c.right <= b.right + 1 && c.left >= b.left; }), 'its beginning shows');
    await p.waitForFunction(() => document.querySelectorAll('.fi-line[dir=rtl]').length > 2); equal(await p.evaluate(() => [...document.querySelectorAll('.fi-line[dir=rtl]')].map((x) => [x.scrollWidth > x.clientWidth + 2, getComputedStyle(x).maskImage !== 'none'].join()).sort().join(' ')), 'false,false false,false true,true', 'only a line that is cut fades');
  }),
  () => check('among all Discoveries a long quotation shows its beginning on both sides', async () => {
    const a = await t.archive(null), long = Array.from({ length: 9 }, () => AR).join('، '), { texts: [one] } = await importEpubApi(a.base, createSampleEpub({ title: 'Between', chapters: [{ title: 'One', body: [long + '.', long + '؟'] }] }), 'between.epub');
    await saveDiscovery(a.dir, { agent: 'claude', kind: 'resonance', title: 'Two houses', thesis: 'One man.', explanation: 'Because.', wrongIf: 'If not.', strength: .5, nodes: [{ ref: one + ':1', quote: long }, { ref: one + ':2', quote: long }] });
    for (const n of [2, 3, 4, 5]) await saveDiscovery(a.dir, { agent: 'claude', kind: 'resonance', title: 'House ' + n, thesis: 'One man.', explanation: 'Because.', wrongIf: 'If not.', strength: .4, nodes: [{ ref: one + ':1', quote: long }, { ref: one + ':2', quote: long.slice(0, -n) }] }); // more than stand there whole
    const p = await open(a, '#discovery/new', '.ix-words.r'), seen = await p.evaluate(() => [...document.querySelectorAll('.ix-row:first-child .ix-words')].map((e) => { const n = document.createTreeWalker(e, NodeFilter.SHOW_TEXT).nextNode(), r = document.createRange(), b = e.getBoundingClientRect(); r.setStart(n, 0); r.setEnd(n, 1); const c = r.getBoundingClientRect(); return e.scrollWidth > e.clientWidth && c.left > b.left + b.width / 2 && c.right <= b.right + 1; }));
    equal(JSON.stringify(seen), '[true,true]', 'its first letter shows, at the right');
  }),
];
await Promise.all([0, 1].map(async () => { while (checks.length) await checks.shift()(); }));
await t.finish();
