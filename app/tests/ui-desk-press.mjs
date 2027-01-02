// Getting work out, in the running app: the real pages, turned and looked at closely, a few choices, and a saved file.
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { authenticateContext, createRunner, launchBrowser, startRealServer, waitForCondition } from './ui-harness.mjs';
import { equal, ok } from './helpers/bare.mjs';
import { closing, openedContext, openedServer } from './helpers/opened.mjs';

const MS = 'ms-the-long-water', root = fs.mkdtempSync(path.join(os.tmpdir(), 'alex-press-')), browser = await launchBrowser(), { check, finish } = closing(createRunner()), errors = [], servers = [];
// Every check has an archive and a server of its own, so that they can run beside each other.
async function archive(ms) {
  const dir = fs.mkdtempSync(path.join(root, 'a-')), at = path.join(dir, 'manuscripts', MS), file = (c) => `${String(c.n).padStart(2, '0')}.md`; fs.mkdirSync(at, { recursive: true }); for (const c of ms.chapters) fs.writeFileSync(path.join(at, file(c)), c.text);
  fs.writeFileSync(path.join(at, 'manuscript.json'), JSON.stringify({ id: MS, title: ms.title, kind: ms.kind || 'novel', parts: [], chapters: ms.chapters.map((c) => ({ ...(c.part && { part: c.part }), id: `${MS}/${String(c.n).padStart(2, '0')}`, n: c.n, title: c.title, file: file(c) })) }));
  const server = await startRealServer({ archiveDir: dir, keepArchive: true }); openedServer(servers, server); return { server, dir, base: server.baseUrl, meta: () => JSON.parse(fs.readFileSync(path.join(at, 'manuscript.json'), 'utf8')) };
}
const TEXT = 'The river ran on past the mill, and nobody at the mill was awake to hear it go. '.repeat(9);
const LONG = { title: 'The Long Water', chapters: ['Rain', 'Mill', 'Weir'].map((title, i) => ({ n: i + 1, title, text: Array.from({ length: 14 }, () => TEXT).join('\n\n') })) };
const ready = (p, format) => p.waitForFunction((f) => { const x = document.querySelector('.press-frame:not(.coming)'); return x && !document.querySelector('.press-frame.coming') && x.src.includes('format=' + f) && AX.state.place.press.info; }, format);
async function open(ms = LONG, how = {}, hash) { const a = await archive(ms), c = await browser.newContext({ viewport: { width: 1280, height: 800 }, reducedMotion: 'reduce', ...how }); openedContext(c); await authenticateContext(c, a.server); const p = await c.newPage(); p.setDefaultTimeout(15000); p.on('pageerror', (e) => errors.push(e.message)); await p.goto(`${a.base}/ui/index.html?theme=mordant&nohint${hash || '#export/' + MS}`, { timeout: 45000 }); return { a, p }; }
const press = (p) => p.evaluate(() => { const { at, info } = AX.state.place.press; return { at, count: info.count, starts: info.starts.map((s) => s.title), over: info.over }; });
const saved = async (p) => { const [d] = await Promise.all([p.waitForEvent('download', { timeout: 60000 }), p.click('.press-do .primary')]); return { name: d.suggestedFilename(), head: fs.readFileSync(await d.path()).subarray(0, 5).toString('latin1') }; };

const checks = [
  () => check('Skip to the page lands on the first of the choices, not on Save', async () => {
    const { p } = await open(LONG, {}, '#export/' + MS); await ready(p, 'pdf');
    await p.focus('#skip'); await p.keyboard.press('Enter');
    equal(await p.evaluate(() => [document.activeElement.getAttribute('role'), document.activeElement.getAttribute('aria-checked'), !!document.activeElement.closest('.press-kinds')]), ['radio', 'true', true], 'the chosen kind of file');
    await p.keyboard.press('ArrowDown'); equal(await p.evaluate(() => document.activeElement.dataset.id), 'epub', 'and the arrows choose');
    await p.close();
  }),
  () => check('the chapter you came from, the beginning in one press, then the same place even across formats and a fresh visit', async () => {
    const { p } = await open(LONG, {}, '#studio/' + MS + '/02');
    await p.waitForSelector('.cm-content:focus'); await p.keyboard.press('Control+e'); await ready(p, 'pdf');
    const select = async id => { await p.click('.press-kinds [data-id=' + id + ']'); await ready(p, id); };
    const chapter = () => p.evaluate(() => { const { info, at } = AX.state.place.press; return info.starts.findLast(s => s.page <= at)?.files; });
    for (const id of ['pdf', 'epub', 'docx', 'markdown']) {
      await select(id); equal(await chapter(), ['02.md'], 'the Studio chapter in ' + id);
      equal(await p.locator('.press-return:visible').textContent(), 'Beginning', 'one press to the start in ' + id);
      await p.focus('.press-return'); await p.keyboard.press('Enter');
      equal((await press(p)).at, 1, id + ' begins at the beginning');
      await p.click('.press-return');
    }
    for (const id of ['markdown', 'docx', 'epub', 'pdf']) {
      await select(id); equal(await chapter(), ['02.md'], 'brought along to ' + id);
    }
    await p.click('.press-ask:has-text("Face") button'); await p.click('.press-ask [role=menuitemradio]:has-text("Literata")');
    await p.waitForFunction(() => document.querySelector('.press-frame:not(.coming)')?.src.includes('Literata'));
    equal(await chapter(), ['02.md'], 'another face');
    await p.focus('.press-hold'); await p.keyboard.press('End'); await select('docx'); equal(await chapter(), ['03.md'], 'the latest place');
    await p.evaluate(async () => (await import('/ui/js/store.js')).store.settled());
    await p.reload(); await ready(p, 'docx'); equal(await chapter(), ['03.md'], 'the last page read');
    await p.click('.press-return'); equal(await chapter(), ['02.md'], 'one press back to the chapter being written');
  }),
  () => check('only a finished desktop download shows the chosen name and reveals the corresponding file', async () => {
    const { p } = await open(); await ready(p, 'pdf'); await p.click('.press-kinds [data-id=markdown]'); await ready(p, 'markdown');
    await p.evaluate(() => {
      window.alexandriaDesktop = {
        onExportFinished(url, done) { window.pending = { url, done }; return () => { window.pending = null; }; },
        async revealExport(url) { window.shown = url; return true; },
      };
    });
    await saved(p); equal(await p.locator('.press-say button').count(), 0, 'no button while choosing');
    await p.evaluate(() => window.pending.done(null));
    equal(await p.locator('.press-say button').count(), 0, 'no button after cancelling');
    await saved(p); await p.evaluate(() => window.pending.done('Water (2).md'));
    equal(await p.locator('.press-say button').textContent(), 'Water (2).md', 'as saved');
    await p.focus('.press-say button'); await p.keyboard.press('Enter');
    ok(await p.evaluate(() => window.shown === window.pending.url && window.shown.startsWith('blob:')), 'the completed download');
  }),
  () => check('the book lies open at its first chapter, and turns by key, by hand and along its length', async () => {
    const { p } = await open(); await ready(p, 'pdf'); let x = await press(p); equal(x.starts, ['Rain', 'Mill', 'Weir'], 'chapters'); equal(x.over, 0, 'nothing runs off a page'); equal(await p.textContent('.press-where'), 'Rain', 'where'); const was = x.at;
    await p.keyboard.press('ArrowRight'); equal((await press(p)).at, was + 1, 'on'); await p.keyboard.press('End'); equal((await press(p)).at, x.count, 'the end'); await p.keyboard.press('Home'); equal((await press(p)).at, 1, 'the start');
    const box = await p.locator('.press-hold').boundingBox(); await p.mouse.click(box.x + box.width * .8, box.y + 200); equal((await press(p)).at, 2, 'a page pressed'); const r = await p.locator('.press-track').boundingBox(); await p.mouse.click(r.x + r.width - 1, r.y + r.height / 2); equal((await press(p)).at, x.count, 'along it');
    const seen = () => p.evaluate(() => document.querySelector('.press-frame').checkVisibility({ opacityProperty: true })); await p.keyboard.press('z'); equal([await p.textContent('.press-near'), await seen()], ['Whole', true], 'closer, and there to be seen'); await p.keyboard.press('Escape'); equal(await p.textContent('.press-near'), 'Enlarge', 'Esc steps back'); ok(await p.evaluate(() => location.hash.startsWith('#export')), 'and stays');
  }),
  () => check('the length of the book is one line in the hand of the theme: it swells where a chapter begins, and the one you are at has the colour', async () => {
    const { p } = await open(); await ready(p, 'pdf'); await p.waitForSelector('.press-own path', { state: 'attached' }); await p.waitForSelector('.press-kinds [data-id=pdf] path', { state: 'attached' });
    const lit = () => p.evaluate(() => { const { info } = AX.state.place.press, s = getComputedStyle(document.querySelector('.press-track')), near = (x, k) => { const by = (x.page - 1) / (info.count - 1) - s.getPropertyValue(k); return by > 0 && by < .05; }, at = info.starts.findIndex((x) => near(x, '--from')), next = info.starts[at + 1]; return [info.starts[at]?.title, next ? near(next, '--to') : s.getPropertyValue('--to') > 1]; });
    equal(await lit(), ['Rain', true], 'the first'); await p.keyboard.press('End'); equal(await lit(), ['Weir', true], 'the last, to the end of the book'); await p.keyboard.press('Home'); equal(await lit(), [undefined, false], 'before the first none has it');
    const wide = await p.evaluate(() => { const a = document.querySelector('.press-track').getBoundingClientRect(), b = document.querySelector('.press-hold').getBoundingClientRect(); return [Math.abs(a.left - b.left) < 1, Math.abs(a.right - b.right) < 1]; }); equal(wide, [true, true], 'as long as the table the book lies on');
    const drawn = () => p.evaluate(() => [document.querySelector('.press-own').innerHTML, document.querySelector('.press-kinds [aria-checked=true] svg').innerHTML, document.querySelector('.press-at').innerHTML]), was = await drawn(); await p.evaluate(async () => (await import('/ui/js/themes.js')).setTheme('tacet'));
    await waitForCondition(async () => { const now = await drawn(); return now.every((x, i) => x && x !== was[i]); }, 'another theme keeps the hand of the last one'); await p.evaluate(async () => (await import('/ui/js/themes.js')).setTheme('mordant'));
    await p.click('.press-kinds [data-id=epub]'); await ready(p, 'epub'); await p.waitForSelector('.press-kinds [data-id=epub] path', { state: 'attached' }); equal(await p.locator('.press-kinds svg').count(), 1, 'only what you chose has a line');
    await p.click('.press-kinds [data-id=pdf]'); await ready(p, 'pdf'); await p.click('.press-ask:has-text("Face") button'); const faces = await p.locator('.press-ask [role=menuitemradio] span').evaluateAll((all) => all.map((x) => [x.textContent, getComputedStyle(x).fontFamily.split(',')[0].replaceAll('"', '')])); ok(faces.length === 7 && faces.every(([name, family]) => family.startsWith(name)), 'a typeface is not named in itself: ' + JSON.stringify(faces));
  }),
  () => check('many chapters: each keeps its mark on the line while there is room for all, else those that begin a part, and nothing runs into anything', async () => {
    const { p } = await open({ title: 'The Long Water', chapters: Array.from({ length: 36 }, (_, i) => ({ n: i + 1, title: 'Reach ' + (i + 1), part: Math.floor(i / 12) + 1, text: TEXT })) }); await ready(p, 'pdf'); await p.waitForSelector('.press-own path', { state: 'attached' });
    const kept = (n, parts, gap) => p.evaluate(async ([n, parts, gap]) => (await import('/ui/desk/press.js')).leaved(Array.from({ length: n }, (_, i) => ({ f: i / n, part: parts.includes(i) })), gap), [n, parts, gap]);
    equal(await kept(5, [], .05), [0, 1, 2, 3, 4], 'few'); equal(await kept(40, [0, 13, 26], .06), [0, 4, 7, 13, 17, 20, 26, 30, 33, 36, 39], 'many'); equal((await kept(40, [13, 14, 26], .06)).filter((i) => i > 11 && i < 16), [13], 'two parts in one place'); equal(await kept(0, [], .05), [], 'none');
    const parts = await p.evaluate(() => { return ALEXANDRIA.get(location.hash.slice(8)).chapters.filter((c, i, x) => c.part !== x[i - 1]?.part).map((c) => c.title); }); equal(parts, ['Reach 1', 'Reach 13', 'Reach 25'], 'its parts');
    const tall = () => p.evaluate(() => { const track = document.querySelector('.press-own').getBoundingClientRect(), { info } = AX.state.place.press; return info.starts.filter((_, i) => [0, 12, 24].includes(i)).map((s) => { const x = track.left + track.width * (s.page - 1) / (info.count - 1); return [...document.querySelectorAll('.press-own path')].some((e) => { const r = e.getBoundingClientRect(); return r.width < 90 && r.width > 0 && Math.abs((r.left + r.right) / 2 - x) < 24; }); }); });
    equal(await tall(), [true, true, true], 'a part has nothing on the line'); await p.setViewportSize({ width: 900, height: 800 }); await waitForCondition(async () => (await tall()).every(Boolean) && await p.evaluate(() => { const a = document.querySelector('.press-own svg').getBoundingClientRect(), b = document.querySelector('.press-track').getBoundingClientRect(); return Math.abs(a.width - b.width) < 80; }), 'in another window the line is as long as it was');
    // The colour of the chapter you are at ends beside a leaf and never in it, all through the book.
    const seen = new Map(), split = []; await p.focus('.press-track'); await p.keyboard.press('Home');
    for (let i = 0; i < 120; i++) {
      const now = await p.evaluate(async () => { const { leaved } = await import('/ui/desk/press.js'), { press } = AX.state.place, { info } = press, track = document.querySelector('.press-track'), s = getComputedStyle(track), W = track.clientWidth, u = parseFloat(getComputedStyle(document.documentElement).getPropertyValue('--ax-scale')) || 1, x = (n) => (n - 1) / (info.count - 1) * W;
        const starts = info.starts.map((c, i) => ({ f: x(c.page), part: i % 12 === 0 })), lit = ['--from', '--to'].map((k) => s.getPropertyValue(k) * W), cut = leaved(starts, 58 * u).filter((i) => lit.some((e) => Math.abs(e - starts[i].f) < 20 * u)); return { at: press.at, end: press.at >= info.count - 1, title: document.querySelector('.press-where').textContent, lit, cut }; });
      if (now.title && !seen.has(now.title)) { seen.set(now.title, now.lit); if (now.cut.length || now.lit[1] - now.lit[0] < 8) split.push(JSON.stringify(now)); } if (now.end) break; await p.keyboard.press('PageDown'); await p.waitForFunction((was) => AX.state.place.press.at !== was, now.at);
    }
    ok(seen.size > 30, 'chapters gone through: ' + seen.size); equal(split, [], 'a leaf of two colours, or a chapter without any');
    // In high contrast the line is still a line: nothing solid lies on it.
    await p.emulateMedia({ forcedColors: 'active' }); const solid = await p.evaluate(() => [...document.querySelectorAll('.press-track, .press-track *')].filter((e) => !e.closest('svg') && !/^(rgba\(.*, 0\)|transparent)$/.test(getComputedStyle(e).backgroundColor)).map((e) => e.className)); equal([...new Set(solid)], [], 'blocks on the line');
    ok(await p.evaluate(() => getComputedStyle(document.querySelector('.press-lit')).color !== getComputedStyle(document.querySelector('.press-own')).color), 'the chapter you are at looks like the others');
  }),
  () => check('another size sets the book again, at the same chapter, and is remembered', async () => {
    const { p } = await open(); await ready(p, 'pdf'); const a = await press(p); 
    await p.focus('.press-track'); while (await p.textContent('.press-where') !== 'Mill') await p.keyboard.press('ArrowRight'); await p.click('.press-ask:has-text("Size") button'); await p.click('.press-ask [role=menuitemradio]:has-text("5 × 8 in")'); await p.waitForFunction((n) => AX.state.place.press.info.count > n, a.count);
    equal(await p.textContent('.press-where'), 'Mill', 'the same chapter'); await p.reload(); await ready(p, 'pdf'); ok((await p.textContent('.press-asks')).includes('5 × 8 in'), 'remembered');
  }),
  () => check('another light, another format and a way out and back: the same page, as near as it was', async () => {
    const { p } = await open(); await ready(p, 'pdf'); await p.focus('.press-track'); while (await p.textContent('.press-where') !== 'Weir') await p.keyboard.press('ArrowRight'); for (let i = 0; i < 3; i++) await p.keyboard.press('ArrowRight'); await p.keyboard.press('z'); await p.keyboard.press('ArrowLeft'); await p.keyboard.press('ArrowDown'); await p.keyboard.press('ArrowDown');
    const now = () => p.evaluate(() => { const f = document.querySelector('.press-frame:not(.coming)'), r = f.contentDocument.querySelector('#open .left').getBoundingClientRect(); return [AX.state.place.press.at, document.querySelector('.press-where').textContent, document.querySelector('.press-near').textContent, r.right > r.width * .5 ? 'left page' : 'right page', Math.round(r.top)]; }), was = await now(); equal(was.slice(1, 4), ['Weir', 'Whole', 'left page'], 'close up in the last chapter'); ok(was[4] < -100, 'and down the page: ' + was[4]);
    await p.keyboard.press('Alt+d'); await p.waitForFunction(() => document.querySelector('.press-frame:not(.coming)')?.src.includes('night=1')); await ready(p, 'pdf'); equal(await now(), was, 'by night');
    await p.click('.press-kinds [data-id=epub]'); await ready(p, 'epub'); await p.click('.press-kinds [data-id=pdf]'); await ready(p, 'pdf'); equal(await now(), was, 'after the e-book');
    await p.evaluate(() => { location.hash = '#library'; }); await p.waitForSelector('.press', { state: 'detached' }); await p.evaluate((id) => { location.hash = '#export/' + id; }, MS); await ready(p, 'pdf'); equal(await now(), was, 'and on coming back');
  }),
  () => check('keys pressed while other pages are drawn do no harm, and pages that could not be drawn come back where you were', async () => {
    const { p, a } = await open(), pages = '**/api/export/preview/**', where = () => p.textContent('.press-where'); await ready(p, 'pdf'); await p.focus('.press-track'); while (await where() !== 'Weir') await p.keyboard.press('ArrowRight');
    let go; const held = new Promise((r) => { go = r; }); await p.route(pages, async (r) => { await held; await r.continue(); }); await p.click('.press-kinds [data-id=epub]'); await p.waitForSelector('.press-frame.coming', { state: 'attached' }); await p.focus('.press-hold'); for (const k of ['ArrowRight', 'ArrowDown', 'z', 'End']) await p.keyboard.press(k); go(); await ready(p, 'epub'); equal(errors, [], 'no harm'); await p.unroute(pages);
    const size = async (name) => { await p.click('.press-ask:has-text("Size") button'); await p.click(`.press-ask [role=menuitemradio]:has-text("${name}")`); }; await p.click('.press-kinds [data-id=pdf]'); await ready(p, 'pdf'); equal(await where(), 'Weir', 'back in the pages');
    await p.route(pages, (r) => r.fulfill({ status: 500, json: { error: 'No.' } })); await size('5 × 8 in'); await p.waitForSelector('.press.failed'); await p.unroute(pages); await size('6 × 9 in'); await p.waitForSelector('.press:not(.failed)'); await ready(p, 'pdf'); equal(await where(), 'Weir', 'where you were');
    // A chapter that comes in before it does not put you in its neighbour.
    await p.evaluate(() => { location.hash = '#library'; }); await p.waitForSelector('.press', { state: 'detached' }); const m = a.meta(), at = path.join(a.dir, 'manuscripts', MS); fs.writeFileSync(path.join(at, '04.md'), TEXT);
    fs.writeFileSync(path.join(at, 'manuscript.json'), JSON.stringify({ ...m, chapters: [{ id: `${MS}/04`, n: 1, title: 'Dawn', file: '04.md' }, ...m.chapters.map((c) => ({ ...c, n: c.n + 1 }))] })); await p.evaluate((id) => { location.hash = '#export/' + id; }, MS); await ready(p, 'pdf'); equal([(await press(p)).starts, await where()], [['Dawn', 'Rain', 'Mill', 'Weir'], 'Weir'], 'the same chapter');
  }),
  () => check('you come back to the very chapter you were in, when others have its name or none has one', async () => {
    const names = ['', 'Interlude', 'Rain', 'Interlude', 'Mill', 'Interlude'], { p, a } = await open({ title: 'The Long Water', chapters: names.map((title, i) => ({ n: i + 1, title, text: TEXT + '\n\n' + TEXT })) }), at = path.join(a.dir, 'manuscripts', MS);
    const id = () => p.evaluate(() => { const { at, info } = AX.state.place.press; return info.starts.findLast((s) => s.page <= at)?.files[0]; }), to = async (file) => { await p.focus('.press-hold'); await p.keyboard.press('Home'); for (let i = 0; i < 40 && await id() !== file; i++) await p.keyboard.press('ArrowRight'); equal(await id(), file, 'in it'); };
    await ready(p, 'pdf'); await p.focus('.press-hold'); await p.keyboard.press('End'); equal(await id(), '06.md', 'in the last'); await p.click('.press-kinds [data-id=epub]'); await ready(p, 'epub'); equal(await id(), '06.md', 'the third of its name in the e-book'); await to('01.md'); await p.evaluate(() => { location.hash = '#library'; }); await p.waitForSelector('.press', { state: 'detached' });
    const m = a.meta(); fs.writeFileSync(path.join(at, '07.md'), TEXT); fs.writeFileSync(path.join(at, 'manuscript.json'), JSON.stringify({ ...m, chapters: [{ id: `${MS}/07`, n: 7, title: '', file: '07.md' }, ...m.chapters] }));
    await p.evaluate((x) => { location.hash = '#export/' + x; }, MS); await ready(p, 'epub'); equal(await id(), '01.md', 'the first that had no name, not the new one'); await p.click('.press-kinds [data-id=pdf]'); await ready(p, 'pdf'); equal(await id(), '01.md', 'the new place follows into the book');
  }),
  () => check('an essay whose parts share a page: you come back to the part you were in', async () => {
    const { p, a } = await open({ title: 'Notes on Water', kind: 'essay', chapters: ['Alpha', 'Beta', 'Gamma'].map((title, i) => ({ n: i + 1, title, text: Array.from({ length: 6 }, () => TEXT).join('\n\n') })) }), at = path.join(a.dir, 'manuscripts', MS), where = () => p.textContent('.press-where');
    await ready(p, 'pdf'); await p.focus('.press-hold'); await p.keyboard.press('Home'); for (let i = 0; i < 20 && await where() !== 'Beta'; i++) await p.keyboard.press('ArrowRight'); equal(await where(), 'Beta', 'in it'); await p.evaluate(() => { location.hash = '#library'; }); await p.waitForSelector('.press', { state: 'detached' });
    const m = a.meta(); fs.writeFileSync(path.join(at, '04.md'), 'A few words before it.'); fs.writeFileSync(path.join(at, 'manuscript.json'), JSON.stringify({ ...m, chapters: [{ id: `${MS}/04`, n: 4, title: 'Prelude', file: '04.md' }, ...m.chapters] }));
    await p.evaluate((x) => { location.hash = '#export/' + x; }, MS); await ready(p, 'pdf'); equal([await where(), await p.evaluate(() => AX.state.place.press.info.starts.map((s) => s.files))], ['Beta', [['04.md', '01.md'], ['02.md'], ['03.md']]], 'the same part');
  }),
  () => check('Esc steps back from the page wherever the keyboard is, and that holds for the format you leave and the one on its way', async () => {
    const { p } = await open(LONG, {}, '#library'), pages = '**/api/export/preview/**', near = () => p.textContent('.press-near'), here = () => p.evaluate(() => location.hash.startsWith('#export')); await p.evaluate((x) => { location.hash = '#export/' + x; }, MS); await ready(p, 'pdf'); await p.focus('.press-hold'); await p.keyboard.press('ArrowRight'); await p.keyboard.press('z'); equal(await near(), 'Whole', 'close');
    const wide = () => p.evaluate(() => { const r = document.querySelector('.press-frame:not(.coming)').contentDocument.querySelector('#open .right').getBoundingClientRect(); return r.width; }), was = await wide(); let go; const held = new Promise((r) => { go = r; }); await p.route(pages, async (r) => { await held; await r.continue().catch(() => {}); });   // the one that is given up is not asked for any more
    await p.click('.press-kinds [data-id=epub]'); await p.waitForSelector('.press-frame.coming', { state: 'attached' }); equal(await p.evaluate(() => document.activeElement.dataset.id), 'epub', 'the keyboard is on the format'); await p.keyboard.press('Escape'); equal([await here(), await near(), await wide() < was], [true, 'Enlarge', true], 'the pages you see step back at once');
    await p.click('.press-kinds [data-id=pdf]'); go(); await ready(p, 'pdf'); await p.unroute(pages); equal(await near(), 'Enlarge', 'and stay so when you go back to them'); await p.focus('.press-hold'); await p.keyboard.press('z'); await p.click('.press-ask:has-text("Size") button'); await p.click('.press-ask [role=menuitemradio]:has-text("5 × 8 in")'); await p.keyboard.press('Escape'); equal([await here(), await near()], [true, 'Enlarge'], 'from a choice');
    await ready(p, 'pdf'); equal(await near(), 'Enlarge', 'when the size has come'); await p.keyboard.press('Escape'); await p.waitForFunction(() => location.hash === '#library');   // and a second time it leaves
  }),
  () => check('close up, another window still shows a whole page, and what you do while pages are drawn is kept', async () => {
    const { p } = await open(LONG, { viewport: { width: 1920, height: 1080 } }), pages = '**/api/export/preview/**'; await ready(p, 'pdf'); await p.focus('.press-hold'); for (let i = 0; i < 4; i++) await p.keyboard.press('ArrowRight'); await p.keyboard.press('z');
    const seen = (which = 'right') => p.evaluate((x) => { const f = document.querySelector('.press-frame:not(.coming)'), r = f.contentDocument.querySelector('#open .' + x).getBoundingClientRect(), W = f.contentWindow.innerWidth; return (Math.min(W, r.right) - Math.max(0, r.left)) / Math.min(W, r.width); }, which), whole = async (what, which = 'right') => { let n = 0; await waitForCondition(async () => (n = await seen(which)) > .97, what).catch((e) => { throw new Error(e.message + ': ' + n); }); };
    ok(await seen() > .97, 'the right page'); await p.keyboard.press('ArrowDown'); await p.setViewportSize({ width: 1280, height: 800 }); await p.waitForFunction(() => document.querySelector('.press-frame').contentWindow.innerWidth < 1100); await whole('the right page in a smaller window, without leaving'); await p.setViewportSize({ width: 1920, height: 1080 }); await whole('and in the large one again'); await p.evaluate(() => { location.hash = '#library'; }); await p.waitForSelector('.press', { state: 'detached' }); await p.setViewportSize({ width: 1280, height: 800 }); await p.evaluate((x) => { location.hash = '#export/' + x; }, MS); await ready(p, 'pdf'); ok(await seen() > .97, 'and in a smaller window: ' + await seen());
    const held = async (act, meanwhile) => { let go; const wait = new Promise((r) => { go = r; }); await p.route(pages, async (r) => { await wait; await r.continue(); }); await act(); await p.waitForSelector('.press-frame.coming', { state: 'attached' }); await p.focus('.press-hold'); await meanwhile(); go(); };
    await held(async () => { await p.click('.press-ask:has-text("Size") button'); await p.click('.press-ask [role=menuitemradio]:has-text("5 × 8 in")'); }, () => p.keyboard.press('End')); await ready(p, 'pdf'); await p.unroute(pages); const x = await press(p); ok(x.count - x.at <= 1, 'the end, turned to meanwhile: ' + x.at + ' of ' + x.count);
    await held(() => p.click('.press-kinds [data-id=epub]'), () => p.keyboard.press('Escape')); await ready(p, 'epub'); equal([await p.evaluate(() => location.hash.startsWith('#export')), await p.textContent('.press-near')], [true, 'Enlarge'], 'Esc steps back from the page, not out');
    // Dragged over to the other page, that is the one you look at: another size shows it whole, and the arrows go on from it.
    await p.click('.press-kinds [data-id=pdf]'); await ready(p, 'pdf'); await p.focus('.press-hold'); await p.keyboard.press('Home'); for (let i = 0; i < 3; i++) await p.keyboard.press('ArrowRight'); await p.keyboard.press('z'); const r = await p.locator('.press-hold').boundingBox(), y = r.y + r.height / 2; await p.mouse.move(r.x + 40, y); await p.mouse.down(); await p.mouse.move(r.x + r.width - 40, y, { steps: 6 }); await p.mouse.up(); ok(await seen('left') > .97, 'dragged to the left page');
    const on = (await press(p)).at; await p.click('.press-ask:has-text("Size") button'); await p.click('.press-ask [role=menuitemradio]:has-text("6 × 9 in")'); await p.waitForFunction(() => /trimSize/.test(document.querySelector('.press-frame:not(.coming)').src) === false); await ready(p, 'pdf'); ok(await seen('left') > .97, 'still the left page: ' + await seen('left')); const now = (await press(p)).at; await p.focus('.press-hold'); await p.keyboard.press('ArrowRight'); ok((await press(p)).at === now && await seen() > .97, 'the arrow goes to the right one: ' + [on, now]);
  }),
  () => check('e-book, Word and Markdown show their own pages and are saved as files', async () => {
    const { p } = await open(); await ready(p, 'pdf'); for (const [id, ext, head] of [['epub', '.epub', 'PK'], ['docx', '.docx', 'PK'], ['markdown', '.md', '---']]) { await p.click(`.press-kinds [data-id=${id}]`); await ready(p, id); ok((await press(p)).count >= 1, id); const f = await saved(p); ok(f.name.endsWith(ext) && f.head.startsWith(head), f.name + ' ' + f.head); await p.waitForFunction((n) => document.querySelector('.press-say').textContent === 'Saved ' + n, f.name); }
  }),
  () => check('a piece that cites says how, and another style is the piece’s own from then on; one that does not is not asked', async () => {
    const { a, p } = await open({ title: 'The Slow Reader', kind: 'essay', chapters: [{ n: 1, title: 'The Slow Reader', text: 'It was so [@walden, 1].' }] }, {}, '#library'); fs.mkdirSync(path.join(a.dir, 'scholar', 'sources'), { recursive: true }); fs.writeFileSync(path.join(a.dir, 'scholar', 'sources', 'walden.json'), JSON.stringify({ id: 'walden', 'citation-key': 'walden', type: 'book', title: 'Walden', author: [{ family: 'Thoreau', given: 'Henry David' }], issued: { 'date-parts': [[1854]] } }));
    await p.evaluate((h) => { location.hash = h; }, '#export/' + MS); await ready(p, 'pdf'); const asks = () => p.$$eval('.press-ask > span:first-child', (els) => els.map((e) => e.textContent)), words = () => p.evaluate(() => document.querySelector('.press-frame:not(.coming)').contentDocument.body.textContent.replace(/\u00ad/g, '')), take = async (name, label) => { await p.locator('.press-ask', { hasText: name }).locator('button').first().click(); await p.getByRole('option', { name: label, exact: true }).or(p.getByRole('menuitemradio', { name: label, exact: true })).first().click(); };
    await p.waitForFunction(() => /Citations/.test(document.querySelector('.press-asks').textContent)); ok(/Bibliography/.test(await words()), 'as it was'); await take('Citations', 'MLA'); equal(await p.evaluate(() => /Citations/.test(document.activeElement.getAttribute('aria-label') || document.activeElement.closest('.press-ask')?.textContent)), true, 'the keyboard stays there'); await p.waitForFunction(() => /Works Cited/.test(document.querySelector('.press-frame:not(.coming)')?.contentDocument?.body?.textContent)); equal(a.meta().style, 'mla', 'kept with the piece');
    await p.getByRole('radio', { name: 'Word' }).click(); await ready(p, 'docx'); await take('Layout', 'Term paper'); await ready(p, 'docx'); await p.waitForFunction(() => /Works Cited/.test(document.querySelector('.press-frame:not(.coming)')?.contentDocument?.body?.textContent)); equal(await asks(), ['Layout', 'Paper', 'Face', 'Citations'], 'for every format'); ok(/Times/.test(await p.locator('.press-ask', { hasText: 'Face' }).textContent()), 'in Times');
    await p.route('**/api/manuscripts/' + MS, (r) => r.request().method() === 'PATCH' ? r.fulfill({ status: 500, contentType: 'application/json', body: '{"error":"The disk is full."}' }) : r.continue()); await take('Citations', 'APA'); await p.waitForFunction(() => /style could not be kept\. The disk is full/.test(document.querySelector('.press-say').textContent)); ok(/MLA/.test(await p.locator('.press-ask', { hasText: 'Citations' }).textContent()), 'the old one stands'); await p.unroute('**/api/manuscripts/' + MS); equal((await saved(p)).head.slice(0, 2), 'PK', 'and it can be saved');
    const now = () => p.locator('.press-ask', { hasText: 'Citations' }).textContent(), said = () => p.textContent('.press-say'), no = (r) => r.fulfill({ status: 500, contentType: 'application/json', body: '{"error":"The disk is full."}' }), held = []; let hold = true;
    await p.route('**/api/manuscripts/' + MS, (r) => r.request().method() !== 'PATCH' ? r.continue() : hold ? held.push(r) : no(r)); await take('Citations', 'APA'); await waitForCondition(() => held.length === 1, 'the first is not asked for'); await take('Citations', 'Chicago, notes'); hold = false; await no(held[0]); await p.waitForFunction(() => /MLA/.test([...document.querySelectorAll('.press-ask')].at(-1)?.textContent)); equal(a.meta().style, 'mla', 'two that fail leave the one on disk'); ok(/could not be kept/.test(await said()), 'and it is said');
    await p.unroute('**/api/manuscripts/' + MS); await take('Citations', 'APA'); await waitForCondition(() => a.meta().style === 'apa', 'the next one is not kept'); await waitForCondition(async () => !await said(), 'the old trouble is still said'); ok(/APA/.test(await now()), 'the one chosen');
    const own = path.join(a.dir, 'scholar', 'styles'); fs.mkdirSync(own, { recursive: true }); fs.writeFileSync(path.join(own, 'department.csl'), fs.readFileSync(new URL('../server/scholar/styles/mla.csl', import.meta.url), 'utf8').replace(/<title>[^<]*/, '<title>Philosophy Department House Style for Papers and Theses, Ninth Edition'));
    fs.writeFileSync(path.join(a.dir, 'manuscripts', MS, 'manuscript.json'), JSON.stringify({ ...a.meta(), style: 'gone' })); await p.reload(); await ready(p, 'docx'); await p.waitForFunction(() => /Chicago, notes/.test([...document.querySelectorAll('.press-ask')].at(-1)?.textContent)); await take('Citations', 'Philosophy Department House Style for Papers and Theses, Ninth Edition'); await waitForCondition(() => a.meta().style === 'department', 'yours is not kept');
    equal(await p.evaluate(() => { const s = document.querySelector('.press-side'); return s.scrollWidth - s.clientWidth; }), 0, 'a long name stays in the column');
    fs.writeFileSync(path.join(own, 'broken.csl'), '<style>broken'); fs.writeFileSync(path.join(a.dir, 'manuscripts', MS, 'manuscript.json'), JSON.stringify({ ...a.meta(), style: 'broken' })); await p.reload(); await p.waitForFunction(() => /Chicago, notes/.test([...document.querySelectorAll('.press-ask')].at(-1)?.textContent)); await take('Citations', 'Chicago, notes'); await waitForCondition(() => a.meta().style === 'chicago-note-bibliography', 'what only stood in cannot be chosen'); await ready(p, 'docx');
    await take('Citations', 'MLA'); await waitForCondition(() => a.meta().style === 'mla', 'MLA is not kept'); const wait = []; let n = 0; await p.route('**/api/manuscripts/' + MS, (r) => r.request().method() !== 'PATCH' ? r.continue() : n++ ? r.continue() : wait.push(r));
    for (const x of ['APA', 'Chicago, notes', 'APA']) await take('Citations', x); await waitForCondition(() => wait.length, 'nothing is asked for'); await no(wait[0]); await waitForCondition(() => a.meta().style === 'apa' && n === 3, 'the last one is not kept'); await waitForCondition(async () => /APA/.test(await now()), 'another one is shown than the piece has'); equal(await p.evaluate(() => document.activeElement.closest('.press-ask')?.textContent.startsWith('Citations')), true, 'the keyboard is still there');
    const none = await open(); await ready(none.p, 'pdf'); await none.p.waitForLoadState('networkidle'); equal(await none.p.$$eval('.press-ask > span:first-child', (els) => els.map((e) => e.textContent)), ['Chapters', 'Size', 'Face', 'Text'], 'nothing cited, nothing asked');
  }),
  () => check('Word names the face it uses, and the face follows the layout until you choose one', async () => {
    const { p } = await open(); await ready(p, 'pdf'); await p.click('.press-kinds [data-id=docx]'); const face = () => p.textContent('.press-ask:has-text("Face") button'), take = async (name, word) => { await p.click(`.press-ask:has-text("${name}") button`); await p.click(`.press-ask [role=menuitemradio]:has-text("${word}")`); };
    ok((await face()).includes('Times'), 'a manuscript in Times'); await take('Layout', 'Essay'); ok((await face()).includes('Georgia'), 'an essay in Georgia'); await take('Face', 'Garamond'); await take('Layout', 'Manuscript'); ok((await face()).includes('Garamond'), 'yours stays');
  }),
  () => check('the book is saved as a PDF, with the pages that were shown', async () => { const { p } = await open(); await ready(p, 'pdf'); const n = (await press(p)).count, [r, f] = await Promise.all([p.waitForResponse((x) => x.request().method() === 'POST' && x.url().includes('/api/export/manuscript/'), { timeout: 60000 }), saved(p)]); equal(f.head, '%PDF-', 'a PDF'); equal(Number(r.headers()['x-export-page-count']), n, 'pages'); }),
  () => check('your name is written once, is kept, and stands on the title page', async () => {
    const { a, p } = await open(); await ready(p, 'pdf'); await p.fill('.press-by', 'Ada Marsh'); await p.keyboard.press('Enter'); await p.waitForFunction(() => [...document.querySelectorAll('.press-frame:not(.coming)')].some((f) => f.contentDocument.documentElement.outerHTML.includes('Ada Marsh') || f.contentWindow.stage)); await waitForCondition(() => a.meta().byline === 'Ada Marsh', 'byline was not kept', 15_000); equal(a.meta().byline, 'Ada Marsh', 'kept');
    await p.keyboard.press('Home'); await p.waitForFunction(() => { const f = document.querySelector('.press-frame:not(.coming)'); if (!f || document.querySelector('.press-frame.coming')) return false; f.contentWindow.stage.show(3); return /Ada Marsh/i.test(f.contentDocument.getElementById('open').textContent); });
  }),
  () => check('a server that cannot: it says so, and the choices stay; a piece that is not there leads back', async () => {
    const { p } = await open(LONG, {}, '#export/ms-none'); await p.waitForSelector('.nothing a[href="#studio"]'); await p.route('**/api/export/manuscript/**', (r) => r.fulfill({ status: 500, contentType: 'application/json', body: '{"error":"The disk is full."}' })); await p.evaluate((id) => { location.hash = '#export/' + id; }, MS); await ready(p, 'pdf');
    await p.click('.press-do .primary'); await p.waitForFunction(() => /could not be saved\. The disk is full\./.test(document.querySelector('.press-say').textContent)); ok(await p.isEnabled('.press-do .primary'), 'again'); await p.route('**/api/export/preview/**', (r) => r.fulfill({ status: 500, contentType: 'application/json', body: '{"error":"No."}' })); await p.click('.press-kinds [data-id=epub]'); await p.waitForFunction(() => /could not be drawn/.test(document.querySelector('.press-say').textContent)); equal(await p.locator('.press-kinds button').count(), 4, 'the choices');
  }),
  () => check('a list of choices opens inside the column, and choosing gives the focus back', async () => {
    const { p } = await open(); await ready(p, 'pdf'); for (const name of ['Size', 'Face']) {
      const word = p.locator(`.press-ask:has-text("${name}") button`); ok((await word.boundingBox()).height >= 28, name + ' is tall enough to press'); await word.click();
      const x = await p.evaluate(() => { const s = document.querySelector('.press-side'), l = s.querySelector('[role=menu]').getBoundingClientRect(), r = s.getBoundingClientRect(); return { slid: s.scrollLeft, wide: s.scrollWidth - s.clientWidth, over: Math.max(l.right - r.right, r.left - l.left) }; }); equal([x.slid, x.wide], [0, 0], name + ' keeps the column still'); ok(x.over <= 0, name + ' is whole');
      await p.keyboard.press('ArrowDown'); await p.keyboard.press('Enter'); ok((await p.evaluate(() => document.activeElement.textContent)).startsWith(name), name + ' has the focus again');
    }
  }),
  () => check('close up, the arrows read the left page, then the right, then turn', async () => {
    const { p } = await open(); await ready(p, 'pdf'); await p.keyboard.press('ArrowRight'); const at = (await press(p)).at, x = () => p.evaluate(() => { const r = document.querySelector('.press-frame:not(.coming)').contentDocument.querySelector('#open .left').getBoundingClientRect(); return r.right > r.width * .5; });
    await p.keyboard.press('z'); equal(await x(), false, 'the right page first'); await p.keyboard.press('ArrowLeft'); equal([await x(), (await press(p)).at], [true, at], 'then the left, on the same opening'); await p.keyboard.press('ArrowRight'); equal([await x(), (await press(p)).at], [false, at], 'and back'); await p.keyboard.press('ArrowRight'); equal(await x(), true, 'the next opening begins at its left'); ok((await press(p)).at > at, 'turned');
    const seen = () => p.evaluate(() => { const f = document.querySelector('.press-frame:not(.coming)'); return [...f.contentDocument.querySelectorAll('#open .side')].some((s) => { const r = s.getBoundingClientRect(); return Math.min(r.right, f.clientWidth) - Math.max(r.left, 0) > f.clientWidth / 2; }); }); for (const key of ['Home', 'End', 'Home']) { await p.keyboard.press(key); ok(await seen(), key + ' shows a page'); }
  }),
  () => check('why the pages could not be drawn is told in the server’s own words', async () => {
    const { a, p } = await open(); await ready(p, 'pdf'); fs.rmSync(path.join(a.dir, 'manuscripts', MS), { recursive: true }); await p.click('.press-kinds [data-id=epub]'); await p.waitForFunction(() => /could not be drawn/.test(document.querySelector('.press-say').textContent)); ok(/not found/i.test(await p.textContent('.press-say')), await p.textContent('.press-say'));
  }),
  () => check('Markdown leaves quote links out by default and keeps them when Quote links is set to Kept', async () => {
    const MARKED = { title: 'Quoted Draft', chapters: [{ n: 1, title: 'One', text: 'He said “memory” [@plato, 275a]<!-- ax-quote id="q-1" work="w-plato" text="t-plato-1" block="t-plato-1:1" -->.\n' }] };
    const { p } = await open(MARKED); await ready(p, 'pdf'); await p.click('.press-kinds [data-id=markdown]'); await ready(p, 'markdown');
    const [d1] = await Promise.all([p.waitForEvent('download', { timeout: 30000 }), p.click('.press-do .primary')]);
    const cleanMd = fs.readFileSync(await d1.path(), 'utf8');
    ok(!cleanMd.includes('ax-quote'), 'default Markdown export strips ax-quote');
    await p.click('.press-ask:has-text("Quote links") button'); await p.click('.press-ask [role=menuitemradio]:has-text("Kept")'); await ready(p, 'markdown');
    const [d2] = await Promise.all([p.waitForEvent('download', { timeout: 30000 }), p.click('.press-do .primary')]);
    const keptMd = fs.readFileSync(await d2.path(), 'utf8');
    ok(keptMd.includes('<!-- ax-quote id="q-1"'), 'Quote links: Kept preserves ax-quote');
  }),
  () => check('Markdown by chapter shows each file on pages of its own', async () => {
    const { p } = await open({ title: 'Two Files', chapters: [{ n: 1, title: 'One', text: 'The first words.\n' }, { n: 2, title: 'Two', text: 'The second words.\n' }] }); await ready(p, 'pdf'); await p.click('.press-kinds [data-id=markdown]'); await ready(p, 'markdown'); equal((await press(p)).count, 1, 'one file'); await p.click('.press-ask:has-text("Files") button'); await p.click('.press-ask [role=menuitemradio]:has-text("By chapter")'); await ready(p, 'markdown');
    equal((await press(p)).count, 3, 'three files'); const frame = () => p.frames().find((f) => /format=markdown/.test(f.url()) && /layout=chapters/.test(f.url())), names = await frame().evaluate(async () => { const s = await window.stage.ready; return s.starts.map((x) => x.title); }); ok(names[0] === 'README.md' && names.length === 3 && names.slice(1).every((x) => /\.md$/.test(x)), 'named: ' + names);
  }),
  () => check('a name that could not be kept is said, once, and nothing is saved without it', async () => {
    const { p } = await open(); await ready(p, 'pdf'); let asked = 0, made = 0; await p.route('**/api/manuscripts/**', (r) => r.request().method() === 'PATCH' ? (asked++, r.fulfill({ status: 500, contentType: 'application/json', body: '{"error":"The disk is full."}' })) : r.continue()); p.on('request', (r) => { if (r.url().includes('/api/export/manuscript/')) made++; });
    await p.fill('.press-by', 'Ada Marsh'); await p.click('.press-do .primary'); await p.waitForFunction(() => /name could not be kept\. The disk is full/.test(document.querySelector('.press-say').textContent)); await p.waitForTimeout(200); equal([asked, made], [1, 0], 'asked once, nothing saved');
  }),
  () => check('a long chapter name under the preview ends with an ellipsis and stays clear of Enlarge and the sidebar', async () => {
    const LONG_NAME = 'An Account of the Soundings Under the Ice Sheet and Foghorn Acoustics in Freezing Weather';
    const { p } = await open({
      title: 'The Winter Estuary',
      chapters: [{ n: 1, title: LONG_NAME, text: 'The sounding lead came up coated with pale clay. '.repeat(35) }],
    });
    await ready(p, 'pdf');
    await p.waitForFunction(() => document.querySelector('.press-where')?.textContent?.includes('Soundings'));
    for (const [w, h, fsPx] of [[1024, 768, ''], [1280, 800, ''], [1280, 800, '20px'], [1280, 800, '24px']]) {
      await p.setViewportSize({ width: w, height: h });
      await p.evaluate((fsz) => { document.documentElement.style.fontSize = fsz; window.dispatchEvent(new Event('resize')); }, fsPx);
      await p.evaluate(() => new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r))));
      const r = await p.evaluate(() => {
        const line = document.querySelector('.press-line').getBoundingClientRect();
        const where = document.querySelector('.press-where');
        const wr = where.getBoundingClientRect();
        const near = document.querySelector('.press-near').getBoundingClientRect();
        const no = document.querySelector('.press-no').getBoundingClientRect();
        const side = document.querySelector('.press-side').getBoundingClientRect();
        const cs = getComputedStyle(where);
        return {
          whereRight: wr.right, nearLeft: near.left, nearRight: near.right, noLeft: no.left, noRight: no.right,
          lineRight: line.right, sideLeft: side.left,
          clipped: where.scrollWidth > where.clientWidth + 1,
          ellipsis: cs.textOverflow === 'ellipsis' && cs.overflowX === 'hidden',
        };
      });
      ok(r.whereRight <= r.nearLeft + 1, `${w}/${fsPx || '100%'}: press-where overlaps Enlarge (${Math.round(r.whereRight)} > ${Math.round(r.nearLeft)})`);
      ok(r.nearRight <= r.noLeft + 1, `${w}/${fsPx || '100%'}: Enlarge overlaps page count`);
      ok(r.noRight <= r.lineRight + 1 && r.lineRight <= r.sideLeft + 1, `${w}/${fsPx || '100%'}: press-line overflows into sidebar`);
      if (r.clipped) ok(r.ellipsis, `${w}/${fsPx || '100%'}: long chapter name clipped without ellipsis`);
    }
    await p.evaluate(() => { document.documentElement.style.fontSize = ''; });
  }),
  () => check('Ctrl+wheel in the export preview zooms the page there and blocks browser zoom', async () => {
    const { p } = await open();
    await ready(p, 'pdf');
    await p.focus('.press-hold');
    await p.keyboard.press('ArrowRight');
    const pageWidth = (side = 'left') => p.evaluate((s) => document.querySelector('.press-frame:not(.coming)').contentDocument.querySelector('#open .' + s).getBoundingClientRect().width, side);
    const wheel = (opts) => p.evaluate((o) => {
      const hold = document.querySelector('.press-hold'), r = hold.getBoundingClientRect();
      const ev = new WheelEvent('wheel', {
        bubbles: true,
        cancelable: true,
        ctrlKey: !!o.ctrlKey,
        metaKey: !!o.metaKey,
        deltaY: o.deltaY,
        clientX: r.left + r.width * (o.side === 'right' ? 0.75 : 0.25),
        clientY: r.top + r.height * 0.5,
      });
      hold.dispatchEvent(ev);
      return ev.defaultPrevented;
    }, opts);

    const wholeW = await pageWidth('left');
    equal(await p.textContent('.press-near'), 'Enlarge', 'starts at full spread');

    // Ctrl+wheel up over left page prevents default and enlarges preview
    equal(await wheel({ ctrlKey: true, deltaY: -120, side: 'left' }), true, 'Ctrl+wheel up calls preventDefault');
    equal([await p.textContent('.press-near'), await p.getAttribute('.press-near', 'aria-pressed')], ['Whole', 'true'], 'Ctrl+wheel up enlarges page');
    ok(await pageWidth('left') > wholeW * 1.15, 'left page grew when zoomed in with Ctrl+wheel');

    // Another Ctrl+wheel up while already enlarged still prevents browser zoom
    equal(await wheel({ ctrlKey: true, deltaY: -120, side: 'left' }), true, 'Ctrl+wheel up while enlarged still calls preventDefault');
    equal(await p.textContent('.press-near'), 'Whole', 'remains enlarged');

    // Ctrl+wheel down zooms back out to whole spread
    equal(await wheel({ ctrlKey: true, deltaY: 120, side: 'left' }), true, 'Ctrl+wheel down calls preventDefault');
    equal([await p.textContent('.press-near'), await p.getAttribute('.press-near', 'aria-pressed')], ['Enlarge', 'false'], 'Ctrl+wheel down returns to whole spread');
    ok(Math.abs(await pageWidth('left') - wholeW) < 4, 'page width returned to whole spread');

    // Meta+wheel up over right page also prevents default and enlarges
    equal(await wheel({ metaKey: true, deltaY: -120, side: 'right' }), true, 'Meta+wheel up calls preventDefault');
    equal(await p.textContent('.press-near'), 'Whole', 'Meta+wheel up enlarges page');
    equal(await wheel({ metaKey: true, deltaY: 120, side: 'right' }), true, 'Meta+wheel down calls preventDefault');
    equal(await p.textContent('.press-near'), 'Enlarge', 'Meta+wheel down returns to whole spread');
  }),
  () => check('in the Studio export overlay, Escape steps back one thing at a time: menu, enlarged page, then closed', async () => {
    const { p } = await open(LONG, {}, '#studio/' + MS + '/01');
    await p.waitForSelector('.cm-content:focus');
    await p.keyboard.press('Alt+c');
    const exportBtn = p.locator('.pp-drawer-foot button', { hasText: 'Export' });
    await exportBtn.waitFor({ state: 'visible' });
    await exportBtn.click();
    await p.waitForSelector('.desk-export .press-near', { state: 'visible' });
    await p.waitForFunction(() => document.querySelector('.desk-export .press-frame:not(.coming)') && !document.querySelector('.desk-export .press-under')?.hidden);

    // 1. Open Size menu -> Escape closes only the menu, Export stays open
    await p.click('.desk-export .press-ask:has-text("Size") button');
    await p.waitForSelector('.menu-list');
    await p.keyboard.press('Escape');
    await p.waitForFunction(() => !document.querySelector('.menu-list'));
    ok(await p.locator('.desk-export').isVisible(), 'Escape from menu keeps Studio Export open');

    // 2. Enlarge page -> Escape steps back from Whole to Enlarge, Export stays open
    await p.click('.desk-export .press-near');
    equal(await p.textContent('.desk-export .press-near'), 'Whole', 'enlarged in overlay');
    await p.keyboard.press('Escape');
    equal(await p.textContent('.desk-export .press-near'), 'Enlarge', 'first Escape steps back to preview');
    ok(await p.locator('.desk-export').isVisible(), 'Export overlay stays open after stepping back from enlarged page');

    // 3. Next Escape closes Export overlay
    await p.keyboard.press('Escape');
    await p.waitForFunction(() => !document.querySelector('.desk-export'));
  }),
];
await Promise.all([0, 1, 2].map(async () => { while (checks.length) await checks.shift()(); }));
if (errors.length) console.log('FAIL the page raised errors: ' + [...new Set(errors)].slice(0, 3).join(' | '));
await browser.close(); for (const s of servers) await s.stop(false); fs.rmSync(root, { recursive: true, force: true }); process.exit(finish() || errors.length ? 1 : 0);
