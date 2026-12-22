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
const ready = async (p) => { await p.waitForFunction(() => AX.state.page?.view && [...document.querySelectorAll('.read-foot button')].some((b) => b.textContent === 'Listen' && !b.hidden || b.textContent === 'Pause' || b.textContent === 'Go on')); await p.evaluate(() => document.fonts.ready); };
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
  () => check('the word is marked; paused and gone on with; Stop, and Listen goes on there as long as you have not moved', async () => {
    const p = await open(); await put(p, 'The lorries', false); await hold(p, true); await p.keyboard.press('Alt+r'); await until(p, () => [...CSS.highlights.get('aloud-word')][0]?.toString() === 'lorries'); equal([await marked(p, 'aloud'), await p.evaluate(() => document.activeElement.className.includes('cm-content'))], ['The lorries', true], 'marked; you can write');
    equal(await p.evaluate(() => [...document.querySelectorAll('.read-foot .acts')].map((a) => [...a.children].map((b) => b.textContent))), [['Pause', 'Back', 'Forward'], ['Voice', 'Stop']], 'the foot');
    await p.keyboard.press('Alt+r'); equal((await now(p)).on, false, 'paused'); await p.keyboard.press('Alt+r'); await count(p, 2); equal((await said(p))[1], 'lorries came down before light.', 'the same word'); await p.click('.read-foot button:has-text("Stop")'); equal([await now(p), await marked(p)], [null, ''], 'stopped');
    await p.evaluate(() => AX.state.page.view.focus()); await p.keyboard.press('Alt+r'); await count(p, 3); ok('lorries came down before light.'.endsWith((await said(p))[2]), 'on from there: ' + (await said(p))[2]); await p.click('.read-foot button:has-text("Stop")');
    await put(p, 'It goes on.'); await p.keyboard.press('Alt+r'); await count(p, 4); equal((await said(p))[3].replace(/\s+/g, ' '), 'Second paragraph stands here .', 'at the end of a paragraph: from its beginning'); await p.click('.read-foot button:has-text("Stop")'); await put(p, 'It goe'); await p.keyboard.press('Alt+r'); await count(p, 5); equal((await said(p))[4], 'It goes on.', 'inside one: from its sentence');
  }),
  () => check('you write while it reads: the mark stays with its word, and what is still to come is said as it stands now', async () => {
    const p = await open(); await put(p, 'The lorries', false); await hold(p, true); await p.keyboard.press('Alt+r'); await until(p, () => [...CSS.highlights.get('aloud-word')][0]?.toString() === 'lorries');
    await p.keyboard.type('Early on. '); await until(p, () => [...CSS.highlights.get('aloud-word')][0]?.toString() === 'lorries'); equal((await said(p)).length, 1, 'not interrupted'); await put(p, 'Nobody spoke'); await p.keyboard.type(' a word'); await put(p, 'The Weigh'); await p.keyboard.type(' '); equal(await marked(p), 'lorries', 'also after a change above it');
    await hold(p, false); await count(p, 2); equal((await said(p))[1], 'Nobody spoke a word.', 'as it stands now');
    await count(p, 3); await hold(p, true); await p.evaluate(() => { const v = AX.state.page.view, d = v.state.doc.toString(), a = d.indexOf('<!-- ask'), b = d.indexOf('> Third'); v.dispatch({ changes: { from: a, to: b } }); }); await hold(p, false); await until(p, () => window.__said.some((s) => s.text === 'Third is quoted.')); equal((await said(p)).includes('It goes on.'), false, 'what you took away is not said');
  }),
  () => check('a paragraph parted, two sentences made one, and a chapter moved while it is read', async () => {
    const p = await open(); await put(p, 'The lorries', false); await hold(p, true); await p.keyboard.press('Alt+r'); await until(p, () => [...CSS.highlights.get('aloud-word')][0]?.toString() === 'lorries');
    await p.evaluate(() => { const v = AX.state.page.view, d = v.state.doc.toString(), i = d.indexOf('. Nobody'); v.dispatch({ changes: { from: i, to: i + 3, insert: ' and n' } }); }); await hold(p, false); await count(p, 2); equal((await said(p))[1], 'and nobody spoke.', 'the rest of the sentence');
    await p.evaluate(async () => { window.__hold = true; const { voice } = await import('/ui/js/aloud.js'), v = AX.state.page.view; await voice.read(voice.now?.text || null, { pos: v.state.doc.toString().indexOf('Line 2 1 ') }, 0); }); await until(p, () => [...CSS.highlights.get('aloud-word')].length || AX.state.page.view); const n = (await said(p)).length;
    await p.evaluate(() => { const v = AX.state.page.view, d = v.state.doc.toString(), i = d.indexOf('ferryman', d.indexOf('Line 2 1 ')); v.dispatch({ changes: { from: i - 1, to: i, insert: '\n\n' } }); }); equal((await now(p)).line, 'Line 2 1 said the', 'still in the first half'); await hold(p, false); await count(p, n + 1); ok((await said(p))[n].startsWith('ferryman to nobody'), 'then the second');
  }),
  () => check('the page goes with the voice until you write or go elsewhere in it; Forward takes you along again', async () => {
    const p = await open(2, { pace: 3 }); await put(p, 'Line 2 0', false); await p.keyboard.press('Alt+r'); await until(p, () => +/^Line 2 (\d+)/.exec(window.__said.at(-1).text)?.[1] >= 8); await until(p, () => { const r = [...CSS.highlights.get('aloud-word')][0]?.getBoundingClientRect(); return r && r.top > 0 && r.bottom < innerHeight; }); ok(await p.evaluate(() => AX.state.page.view.scrollDOM.scrollTop > 300), 'it went along');
    await p.evaluate(() => { window.__pace = 60; }); await put(p, 'Line 2 0'); await p.keyboard.type('x'); await p.waitForTimeout(150); const top = () => p.evaluate(() => AX.state.page.view.scrollDOM.scrollTop), was = await top(), n = (await said(p)).length; await count(p, n + 1); equal(await top(), was, 'left where you write'); await p.mouse.move(500, 500); await p.mouse.move(600, 520); await p.click('.read-foot button:has-text("Forward")'); await until(p, () => { const r = [...CSS.highlights.get('aloud-word')][0]?.getBoundingClientRect(); return r && r.top > 0 && r.bottom < innerHeight; }); ok(await top() !== was, 'with it again');
  }),
  () => check('it goes on when you leave the Studio; the title in the bar brings you to the words, coming by yourself to your own', async () => {
    const p = await open(2, { pace: 4 }); await put(p, 'Line 2 0', false); await p.keyboard.press('Alt+r'); await count(p, 2); const at = await head(p); await p.evaluate(() => AX.go('#library')); await p.waitForSelector('#heard:not([hidden])'); equal((await p.locator('#heard button').allTextContents())[0], 'The Salt Road', 'its title'); await until(p, () => +/^Line 2 (\d+)/.exec(window.__said.at(-1).text)?.[1] >= 9); await p.evaluate(() => { window.__pace = 80; });
    await p.evaluate((id) => AX.go('#studio/' + id), t.MS); await ready(p); await p.waitForTimeout(400); equal([await head(p), await sight(p), await p.locator('#heard').isVisible()], [at, false, false], 'where you were'); await p.evaluate(() => AX.go('#library')); await p.waitForSelector('#heard:not([hidden])'); await p.click('#heard .heard-name'); await ready(p); await until(p, () => { const r = [...(CSS.highlights.get('aloud-word') || [])][0]?.getBoundingClientRect(); return r && r.top > 0 && r.bottom < innerHeight; }); equal([await head(p), (await now(p)).on], [at, true], 'the caret has not moved');
  }),
  () => check('at the end of the draft it stops, and Listen begins again where you are; Voice opens above the foot and Escape closes it', async () => {
    const p = await open(3); await put(p, 'The last words.'); await p.keyboard.press('Alt+r'); await count(p, 1); await p.waitForSelector('.read-foot button:has-text("Listen")'); equal(await now(p), null, 'stopped'); await hold(p, true); await p.keyboard.press('Alt+r'); await count(p, 2); equal(await said(p), ['The last words.', 'The last words.'], 'twice'); await p.mouse.move(400, 400); await p.click('.read-foot button:has-text("Voice")'); equal(await p.locator('.voice-line [role=radio]').allTextContents(), ['David', 'Zira', 'Hortense'], 'nobody said in what language you write'); await p.keyboard.press('Escape'); equal([await p.locator('.voice-line').isVisible(), !!await now(p)], [false, true], 'closed');
  }),
];
const run = async () => { while (checks.length) await checks.shift()(); }; await Promise.all([run(), run(), run()]);
await t.finish();
