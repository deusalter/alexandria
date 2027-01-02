// Read aloud in the Studio: your own draft, without its signs and your notes, while you go on writing in it.
import { openStudio, equal, ok } from './helpers/studio.mjs';
import { voices } from './helpers/voices.mjs';
import { plain } from '../ui/aloud/words.js';
import { unsaid } from '../ui/aloud/draft.js';

const t = await openStudio(), { check } = t.runner, long = (c, n) => Array.from({ length: n }, (_, k) => `Line ${c} ${k} ` + 'said the ferryman to nobody at all, '.repeat(6) + 'and slept.').join('\n\n');
const DRAFT = { title: 'The Salt Road', parts: [{ n: 1, title: 'Out' }], chapters: [
  { n: 1, title: 'The Weighbridge', part: 1, text: 'The lorries came *down* before light. Nobody spoke.[^1]\n\n[^1]: Not said.\n\n<!-- ask about this -->Second paragraph stands here [@quill, p. 3]. It goes on.\n\n***\n\n![A bridge](files/bridge.png)\n\n> Third is quoted.' },
  { n: 2, title: 'Toll', part: 1, text: long(2, 14) }, { n: 3, title: '', part: 1, text: 'The last words.' }] };
async function open(chapter = 1, o = {}) {
  const a = await t.archive(DRAFT), c = await t.context(), p = t.watch(await c.newPage()); await p.addInitScript(voices(o)); await p.goto(`${a.base}/ui/index.html?theme=mordant&nohint#studio/${t.MS}/0${chapter}`, { timeout: 45000 }); await ready(p); return p;
}
const ready = async (p) => { await p.waitForFunction(() => AX.state.page?.view && [...document.querySelectorAll('.read-foot button')].some((b) => b.textContent === 'Listen' && !b.hidden || b.textContent === 'Pause')); await p.evaluate(() => document.fonts.ready); };
const until = (p, fn, arg) => p.waitForFunction(fn, arg, { polling: 20 }), count = (p, n) => until(p, (n) => window.__said.length >= n, n), said = (p) => p.evaluate(() => window.__said.map((s) => s.text.trim()));
const marked = (p, k = 'aloud-word') => p.evaluate((k) => [...(CSS.highlights.get(k) || [])].map((r) => r.toString()).join('|'), k), now = (p) => p.evaluate(async () => { const n = (await import('/ui/js/aloud.js')).voice.now; return n && { on: n.on, word: n.word, key: n.text.key, line: n.text.state.doc.lineAt(n.place.pos).text }; });
const put = (p, text, end = true) => p.evaluate(([text, end]) => { const v = AX.state.page.view; v.dispatch({ selection: { anchor: v.state.doc.toString().indexOf(text) + (end ? text.length : 0) }, scrollIntoView: true }); v.focus(); }, [text, end]);
const hold = (p, yes) => p.evaluate((yes) => { window.__hold = yes; }, yes), sight = (p) => p.evaluate(() => { const r = [...CSS.highlights.get('aloud-word')][0]?.getBoundingClientRect(); return !!r && r.top > 0 && r.bottom < innerHeight; }), head = (p) => p.evaluate(() => AX.state.page.view.state.selection.main.head);

const checks = [
  () => check('what of a line is not said', () => {
    const say = (s) => plain(s, 0, s.length, unsaid(s)).say; equal(['## A *dark* **night**', '> Quoted.', 'One<!-- x --> two[^1].', 'A \\* star', 'As [see @quill, p. 3] says, @quill too.', 'me@home.org', 'See [[Salt]] and [[salt-road|the road]].'].map(say), ['A dark night', 'Quoted.', 'One two.', 'A * star', 'As  says,  too.', 'me@home.org', 'See Salt and the road.'], 'signs, notes, sources');
  }),
  () => check('Listen reads the draft from its name on: no signs, notes, sources or pictures; then the next chapter', async () => {
    const p = await open(1, { pace: 5 }); await p.evaluate(() => { const v = AX.state.page.view; v.dispatch({ selection: { anchor: v.state.doc.toString().indexOf('The Weighbridge') } }); }); const at = await head(p), text = await p.evaluate(() => AX.state.page.view.state.doc.toString()); await p.keyboard.press('Alt+r'); await count(p, 8);
    equal((await said(p)).slice(0, 8).map((s) => s.replace(/\s+/g, ' ')), ['The Weighbridge', 'The lorries came down before light.', 'Nobody spoke.', 'Second paragraph stands here .', 'It goes on.', 'Third is quoted.', 'Toll', (await said(p))[7]], 'said'); ok((await said(p))[7].startsWith('Line 2 0'), 'the next chapter');
    equal([await head(p), await p.evaluate(() => AX.state.page.view.state.doc.toString()) === text], [at, true], 'the caret and the words are as they were');
  }),
  () => check('the sentence is lit; paused, and Listen goes on there as long as you have not moved', async () => {
    const p = await open(); await put(p, 'The lorries', false); await hold(p, true); await p.keyboard.press('Alt+r'); await until(p, () => [...CSS.highlights.get('aloud-word')][0]?.toString() === 'lorries'); equal([await marked(p, 'aloud'), await p.evaluate(() => document.activeElement.className.includes('cm-content'))], ['The lorries came down before light.', true], 'marked; you can write');
    equal(await p.evaluate(() => [...document.querySelectorAll('.read-foot .acts')].map((a) => [...a.children].map((b) => b.textContent))), [['Pause', 'Slower', 'Faster', '×'], ['Find', 'Insert', 'Type']], 'the foot');
    await p.keyboard.press('Alt+r'); equal((await now(p)).on, false, 'paused'); await p.keyboard.press('Alt+r'); await count(p, 2); equal((await said(p))[1], 'lorries came down before light.', 'the same word'); await p.click('.read-foot button:has-text("Pause")'); equal([(await now(p)).on, await marked(p), await marked(p, 'aloud')], [false, '', ''], 'paused');
    await p.evaluate(() => AX.state.page.view.focus()); await p.keyboard.press('Alt+r'); await count(p, 3); ok('lorries came down before light.'.endsWith((await said(p))[2]), 'on from there: ' + (await said(p))[2]); await p.click('.read-foot button:has-text("Pause")');
    await put(p, 'It goes on.'); await p.keyboard.press('Alt+r'); await count(p, 4); equal((await said(p))[3].replace(/\s+/g, ' '), 'Second paragraph stands here .', 'at the end of a paragraph: from its beginning'); await p.click('.read-foot button:has-text("Pause")'); await put(p, 'It goe'); await p.keyboard.press('Alt+r'); await count(p, 5); equal((await said(p))[4], 'It goes on.', 'inside one: from its sentence');
  }),
  () => check('Listen from the open book of your days: the book closes, and the words are there to follow', async () => {
    const p = await open(); await put(p, 'The lorries', false); await hold(p, true); await p.keyboard.press('Alt+j'); await p.waitForSelector('.desk-panel[aria-label="History"]:not([hidden])'); await p.keyboard.press('Alt+r'); await until(p, () => [...CSS.highlights.get('aloud-word')][0]?.toString() === 'lorries'); const shut = () => p.evaluate(() => document.querySelector('.desk-panel.history').hidden); ok(await shut(), 'closed');
    await p.keyboard.press('Alt+j'); await p.waitForSelector('.desk-panel[aria-label="History"]:not([hidden])'); await p.keyboard.press('Alt+r'); equal([(await now(p)).on, await shut()], [false, false], 'paused, and the book stays'); await p.keyboard.press('Alt+r'); equal([(await now(p)).on, await shut()], [true, true], 'gone on with');
    await p.keyboard.press('Alt+j'); await p.waitForSelector('.desk-panel[aria-label="History"]:not([hidden])'); await p.click('.read-foot button:has-text("Pause")'); await p.keyboard.press('Escape'); ok(await shut(), 'Esc from the foot');
    await p.keyboard.press('Alt+j'); await p.waitForSelector('.desk-panel[aria-label="History"]:not([hidden])'); await p.click('.read-foot button:has-text("Listen")'); equal([(await now(p)).on, await shut()], [true, true], 'gone on with by the pointer'); await hold(p, false);
    // Another text is being read: this one takes over, and is there to follow
    await hold(p, true); await p.evaluate(() => import('/ui/js/aloud.js').then(({ voice }) => { voice.read({ key: 'other', title: 'Another', lang: 'en', href: () => '#', get: async () => ({ text: 'Quite another text is read here.' }), next: async () => null }, { pos: 0 }); })); await until(p, () => window.__said.at(-1).text.startsWith('Quite another'));
    await p.keyboard.press('Alt+j'); await p.waitForSelector('.desk-panel[aria-label="History"]:not([hidden])'); await p.keyboard.press('Alt+r'); await until(p, () => !window.__said.at(-1).text.startsWith('Quite another')); equal([(await now(p)).on, await shut()], [true, true], 'begun while another text was read');
  }),
  // How wide its letters are decides when a theme lets words go. Whichever go have a key, and it still works.
  () => check('Days and Listen at the foot together: every word has its room, in a small window or with a book beside it', async () => {
    const p = await open(), lies = () => p.evaluate(() => { const f = document.querySelector('.desk-host .read-foot'), F = f.getBoundingClientRect(), b = [...f.querySelectorAll('.acts > button')].filter((x) => x.offsetWidth).map((x) => x.getBoundingClientRect()), m = f.querySelector('.middle'), N = f.querySelector('.read-n'); return { number: !m.offsetWidth || N.getBoundingClientRect().right <= m.getBoundingClientRect().right + 1, cut: b[0].left < F.left || b.at(-1).right > F.right, over: b.some((r, i) => i && r.left < b[i - 1].right - 1), gone: [...f.querySelectorAll('.acts > button:not([hidden])')].filter((x) => !x.offsetWidth).map((x) => (x.getAttribute('aria-keyshortcuts') ? '' : 'no key: ') + x.textContent).join() }; });
    for (const theme of ['mordant', 'proof', 'glossa', 'habitus', 'fairsheet']) { await p.evaluate((x) => AX.userSetTheme(x), theme); await p.waitForFunction((x) => document.documentElement.dataset.theme === x, theme); await p.evaluate(() => document.fonts.ready);
      for (const room of [1280, 980, 880, 717, 560]) { await p.evaluate((w) => { const r = document.querySelector('.desk-host'); r.style.marginInlineEnd = (r.parentNode.clientWidth - w) + 'px'; }, room); await p.evaluate(() => new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(() => requestAnimationFrame(r))))); const { gone, ...is } = await lies(); equal(is, { number: true, cut: false, over: false }, theme + ' ' + room); equal(gone, '', `${theme} ${room}: gone ${gone}`); }   // every foot control stays visible
      ok(!await p.isVisible('.read-foot button:has-text("People")'), 'People has gone'); await p.evaluate(() => AX.state.page.view.focus()); await p.keyboard.press('Alt+o'); await p.waitForSelector('.people-page:not([hidden])'); await p.keyboard.press('Alt+o'); await p.waitForSelector('.people-page', { state: 'hidden' }); }
    await put(p, 'It goes on.'); for (const [key, there] of [['m', '.nt[aria-label="Note to self"]:focus'], ['f', '.nt[aria-label="Footnote"]:focus']]) { await p.keyboard.press('Control+Alt+' + key); await p.waitForSelector(there); await p.evaluate(() => AX.state.page.view.focus()); }
  }),
  () => check('you write while it reads: the mark stays with its word, and what is still to come is said as it stands now', async () => {
    const p = await open(); await put(p, 'The lorries', false); await hold(p, true); await p.keyboard.press('Alt+r'); await until(p, () => [...CSS.highlights.get('aloud-word')][0]?.toString() === 'lorries');
    await p.keyboard.type('Early on. '); await until(p, () => [...CSS.highlights.get('aloud-word')][0]?.toString() === 'lorries'); equal((await said(p)).length, 1, 'not interrupted'); await put(p, 'Nobody spoke'); await p.keyboard.type(' a word'); await put(p, 'The Weigh'); await p.keyboard.type(' '); equal(await marked(p), 'lorries', 'also after a change above it');
    await hold(p, false); await count(p, 2); equal((await said(p))[1], 'Nobody spoke a word.', 'as it stands now');
    await count(p, 3); await hold(p, true); await p.evaluate(() => { const v = AX.state.page.view, d = v.state.doc.toString(), a = d.indexOf('<!-- ask'), b = d.indexOf('> Third'); v.dispatch({ changes: { from: a, to: b } }); }); await hold(p, false); await until(p, () => window.__said.some((s) => s.text === 'Third is quoted.')); equal((await said(p)).includes('It goes on.'), false, 'what you took away is not said');
  }),
  () => check('Back goes past a line that is not said; a sentence taken away leaves the next one whole; you write, stop, and it goes on there', async () => {
    const p = await open(), last = async () => (await said(p)).at(-1); await p.evaluate(() => { const v = AX.state.page.view, at = v.state.doc.toString().indexOf('Second paragraph'); v.dispatch({ changes: { from: v.state.doc.lineAt(at).from, insert: '[@quill, p. 9]\n\n[@quill, p. 10]\n\n' } }); }); await put(p, 'Second', false); await hold(p, true); await p.keyboard.press('Alt+r'); await count(p, 1); ok((await last()).startsWith('Second paragraph'), await last());
    await p.evaluate(async () => (await import('/ui/js/aloud.js')).voice.back()); await count(p, 2); equal(await last(), 'Nobody spoke.', 'back, past two lines'); await p.evaluate(async () => { const { voice } = await import('/ui/js/aloud.js'); voice.back(); }); await count(p, 3); equal(await last(), 'The lorries came down before light.', 'and back again');
    const paused = await open(); await put(paused, 'Second', false); await hold(paused, true); await paused.evaluate(() => { const v = AX.state.page.view, at = v.state.doc.toString().indexOf('<!-- ask'); v.dispatch({ changes: { from: at, insert: 'Before. <!-- Fix date. Check source. -->\n\n<!-- A note. -->\n\n' } }); }); await paused.keyboard.press('Alt+r'); await count(paused, 1); await paused.keyboard.press('Alt+r'); await until(paused, () => [...document.querySelectorAll('.read-foot button')].some((b) => b.textContent === 'Listen' && !b.hidden)); await paused.evaluate(async () => { const { voice } = await import('/ui/js/aloud.js'); voice.back(); voice.resume(); }); await count(paused, 2); equal((await said(paused))[1], 'Before.', 'one press, also while it is paused, and Go on right after it');
    await p.evaluate(() => { const v = AX.state.page.view, s = 'The lorries came *down* before light. ', from = v.state.doc.toString().indexOf(s); v.dispatch({ changes: { from, to: from + s.length }, userEvent: 'delete' }); }); await hold(p, false); await count(p, 4); equal((await said(p))[3], 'Nobody spoke.', 'whole'); await count(p, 5); await hold(p, true); await until(p, () => [...CSS.highlights.get('aloud-word')].length);
    await put(p, 'Third is quoted.'); await p.keyboard.type(' So.'); const at = (await now(p)).line; await p.evaluate(async () => (await import('/ui/js/aloud.js')).voice.stop()); const n = (await said(p)).length; await p.keyboard.press('Alt+r'); await count(p, n + 1); equal((await now(p)).line, at, 'where it stopped');
  }),
  () => check('a paragraph parted, two sentences made one, and a chapter moved while it is read', async () => {
    const p = await open(); await put(p, 'The lorries', false); await hold(p, true); await p.keyboard.press('Alt+r'); await until(p, () => [...CSS.highlights.get('aloud-word')][0]?.toString() === 'lorries');
    await p.evaluate(() => { const v = AX.state.page.view, d = v.state.doc.toString(), i = d.indexOf('. Nobody'); v.dispatch({ changes: { from: i, to: i + 3, insert: ' and n' } }); }); await hold(p, false); await count(p, 2); equal((await said(p))[1], 'and nobody spoke.', 'the rest of the sentence');
    await p.evaluate(async () => { window.__hold = true; const { voice } = await import('/ui/js/aloud.js'), v = AX.state.page.view; await voice.read(voice.now?.text || null, { pos: v.state.doc.toString().indexOf('Line 2 1 ') }, 0); }); await until(p, () => [...CSS.highlights.get('aloud-word')].length || AX.state.page.view); const n = (await said(p)).length;
    await p.evaluate(() => { const v = AX.state.page.view, d = v.state.doc.toString(), i = d.indexOf('ferryman', d.indexOf('Line 2 1 ')); v.dispatch({ changes: { from: i - 1, to: i, insert: '\n\n' } }); }); equal((await now(p)).line, 'Line 2 1 said the', 'still in the first half'); await hold(p, false); await count(p, n + 1); ok((await said(p))[n].startsWith('ferryman to nobody'), 'then the second');
  }),
  () => check('the page goes with the voice until you write or go elsewhere in it; Pause and Listen take you along again', async () => {
    const p = await open(2, { pace: 3 }); await put(p, 'Line 2 0', false); await p.keyboard.press('Alt+r'); await until(p, () => +/^Line 2 (\d+)/.exec(window.__said.at(-1).text)?.[1] >= 8); await until(p, () => { const r = [...CSS.highlights.get('aloud-word')][0]?.getBoundingClientRect(); return r && r.top > 0 && r.bottom < innerHeight; }); ok(await p.evaluate(() => AX.state.page.view.scrollDOM.scrollTop > 300), 'it went along');
    await p.evaluate(() => { window.__pace = 60; }); await put(p, 'Line 2 0'); await p.keyboard.type('x'); await p.waitForTimeout(150); const top = () => p.evaluate(() => AX.state.page.view.scrollDOM.scrollTop), was = await top(), n = (await said(p)).length; await count(p, n + 1); equal(await top(), was, 'left where you write'); await p.mouse.move(500, 500); await p.mouse.move(600, 520); await p.click('.read-foot button:has-text("Pause")'); await p.click('.read-foot button:has-text("Listen")'); await until(p, () => { const r = [...CSS.highlights.get('aloud-word')][0]?.getBoundingClientRect(); return r && r.top > 0 && r.bottom < innerHeight; }); ok(await top() !== was, 'with it again');
  }),
  () => check('it goes on when you leave the Studio; the title in the bar brings you to the words, coming by yourself to your own', async () => {
    const p = await open(2, { pace: 4 }); await put(p, 'Line 2 0', false); await p.keyboard.press('Alt+r'); await count(p, 2); const at = await head(p); await p.evaluate(() => AX.go('#library')); await p.waitForSelector('#heard:not([hidden])'); equal((await p.locator('#heard button').allTextContents())[0], 'The Salt Road', 'its title'); await until(p, () => +/^Line 2 (\d+)/.exec(window.__said.at(-1).text)?.[1] >= 9); await p.evaluate(() => { window.__pace = 80; });
    await p.evaluate((id) => AX.go('#studio/' + id), t.MS); await ready(p); await p.waitForTimeout(400); equal([await head(p), await sight(p), await p.locator('#heard').isVisible()], [at, false, false], 'where you were'); await p.evaluate(() => AX.go('#library')); await p.waitForSelector('#heard:not([hidden])'); await p.click('#heard .heard-name'); await ready(p); await until(p, () => { const r = [...(CSS.highlights.get('aloud-word') || [])][0]?.getBoundingClientRect(); return r && r.top > 0 && r.bottom < innerHeight; }); equal([await head(p), (await now(p)).on], [at, true], 'the caret has not moved');
  }),
  () => check('at the end of the draft it stops, and Listen begins again where you are; the voice stands where the type is set', async () => {
    const p = await open(3); await put(p, 'The last words.'); await p.keyboard.press('Alt+r'); await count(p, 1); await p.waitForSelector('.read-foot button:has-text("Listen")'); equal(await now(p), null, 'stopped'); await hold(p, true); await p.keyboard.press('Alt+r'); await count(p, 2); equal(await said(p), ['The last words.', 'The last words.'], 'twice'); await p.mouse.move(400, 400); await p.click('.read-foot button:has-text("Type")'); const dial = p.locator('.dial.voice'); equal([await dial.locator('.dial-v').textContent(), await dial.getAttribute('aria-valuemax')], ['David', '3'], 'nobody said in what language you write'); await p.keyboard.press('Escape'); equal([await dial.count() && await dial.isVisible(), (await now(p)).on], [false, true], 'closed, still reading');
  }),
  () => check('a voice without word marks keeps the sentence marked while you write, finds it again after edits, and clears when uncertain', async () => {
    const p = await open(1, { mute: true, pace: 20 });
    await put(p, 'The lorries', false);
    await hold(p, true);
    await p.keyboard.press('Alt+r');
    await until(p, () => [...(CSS.highlights.get('aloud') || [])].some((r) => r.toString().includes('lorries')));
    // Typing before the spoken sentence sets yours=true and shifts the sentence; without onboundary it stays marked in aloud-word
    await p.keyboard.type('Early on. ');
    await until(p, () => [...(CSS.highlights.get('aloud-word') || [])].map((r) => r.toString()).join('|') === 'The lorries came down before light.');
    equal(await marked(p, 'aloud-word'), 'The lorries came down before light.', 'sentence stays marked after edit before it');

    // Editing another part of the paragraph keeps the sentence marked
    await put(p, 'Nobody spoke');
    await p.keyboard.type(' a word');
    await until(p, () => [...(CSS.highlights.get('aloud-word') || [])].map((r) => r.toString()).join('|') === 'The lorries came down before light.'); // the line is drawn anew a moment after the key

    // Editing inside the spoken sentence makes its words uncertain -> no mark rather than a wrong one
    await put(p, 'lorries');
    await p.keyboard.type(' and carts');
    await until(p, () => [...(CSS.highlights.get('aloud-word') || [])].length === 0 && [...(CSS.highlights.get('aloud') || [])].length === 0);
    equal([await marked(p, 'aloud-word'), await marked(p, 'aloud')], ['', ''], 'uncertain sentence shows no mark');
    await hold(p, false);
  }),
];
const run = async () => { while (checks.length) await checks.shift()(); }; await Promise.all([run(), run(), run()]);
await t.finish();
