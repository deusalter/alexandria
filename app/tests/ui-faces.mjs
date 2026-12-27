#!/usr/bin/env node
// The faces of scripts our own fonts do not have: which language a paragraph is in by its letters, no word set in two
// faces in any theme, no slant made by machine, and no small capitals or larger first line where a script has none.
import fs from 'node:fs';
import { openStudio, equal, ok } from './helpers/studio.mjs';
import { dressAll } from './ui-harness.mjs';
import { languageOf } from '../ui/js/script.js';

const WORDS = { ar: 'المترجم أيًّا', fa: 'هیچ‌کدام گفت', he: 'המתרגם שְׁלוֹמִי', hi: 'अनुवादक घरों', ja: '無鉄砲で小供の 立っている', zh: '译者站在两座房子之间', 'zh-Hant': '譯者站在兩座房子之間 屬於', ko: '번역가는 사이에', ru: 'Переводчик Ёжик', uk: 'їжак ґанок', el: 'μεταφραστὴς ἀνάμεσα Ὠδὴ πολύ ἔργον Ωμέγα', th: 'ผู้แปลยืน', en: 'naïve œuvre Émigré' };
WORDS['zh-Hans'] = 'it’s O’Brien';   // English words in a Chinese paragraph
const t = await openStudio(), { check } = t.runner;
async function open(a, hash, wait, theme = 'mordant') { const p = t.watch(await (await t.context()).newPage()); await p.goto(`${a.base}/ui/index.html?theme=${theme}&light=day&nohint${hash}`, { timeout: 45000 }); await p.waitForSelector(wait); await dressAll(p); // a theme put on here is read at once
  return p; }

await Promise.all([
  () => check('a name in capitals is never set in black letter, and any other name stands in the face of the theme, or of its agent', async () => {
    const a = await t.archive(null), p = await open(a, '#library', '.page'), { got, small, yours, kept, wrong } = await p.evaluate(async () => {
      const [{ wear, themeOrder }, { setOpening, setBlock }, { inHand }, { capitals }, { waiting }, { graphCard }, { makeTable }] = await Promise.all(['/ui/js/themes.js', '/ui/reader/set.js', '/ui/js/places/library.js', '/ui/js/script.js', '/ui/reader/index.js', '/ui/js/mind/graph-card.js', '/ui/desk/table.js'].map((x) => import(x))), got = [], box = document.body.appendChild(document.createElement('div')); box.className = 'book mind';
      // A card of the Graph, with a book and with a link between two; and the table of what your books say to your questions.
      const card = (name, put) => { const at = document.createElement('div'); put(graphCard(at, () => {})); return at; }, thing = (title) => ({ id: 'w-' + title.length, title, kind: 'work', by: 'book', year: 1900, ties: [] });
      const table = async (title) => { const host = document.createElement('div'); box.append(host); (await makeTable({ host, url: '', title: '', works: [], at: {}, ways: [], called: () => null, agentName: (x) => x, keep() {}, hear: () => () => {}, api: async () => ({ rows: [{ rowKey: 'w-x', title, author: '' }], columns: [{ questionId: 'q', title: 'Q' }], cells: {} }) })); return host; };
      for (const theme of themeOrder) for (const name of ['INFERNO', 'THE AMERICAN SCHOLAR, 1837', 'I', 'GEOGRAPHICAL DISTRIBUTION—continued', 'Inferno: Canto XVIII']) {
        wear(theme, 'day'); box.replaceChildren(setOpening({ title: name }), setBlock({ kind: 'h', text: name }), inHand({ id: 'w-x', title: name, author: '', chapters: [] }, () => {})[0], waiting(name), card(name, (c) => c.node(thing(name))), card(name, (c) => c.link({ source: thing(name), target: thing(name), kind: 'echoes', by: 'book' }))); await table(name);
        for (const at of ['.text-title', '.blk-h', '.lib-title', '.wait-name', '.gc-head h2', '.gc-name', '.rt-book']) { const e = box.querySelector(at); got.push({ theme, name, at, words: e.title || e.textContent, black: /Jacquard/.test(getComputedStyle(e).fontFamily) }); }
      }
      wear('selvedge', 'day'); box.innerHTML = '<h2 class="fi-title voice" data-agent="codex">ONE</h2><h2 class="fi-title voice" data-agent="codex" data-capitals>TWO</h2>'; const [one, two] = [...box.children].map((e) => getComputedStyle(e).fontFamily);
      box.innerHTML = '<span class="rt-q"></span><span class="rt-book"></span><input class="rt-add"><input class="ev-new"><button class="ev-row ev-q"></button><div class="gd-names"><button data-kind="work" data-by="book"></button><button data-kind="work" data-by="human"></button></div><div class="rt-corner"><h1></h1></div><div class="desk-days"><svg><g class="days-names"></g></svg></div><h1 class="mn-day"></h1>';
      const small = ['.rt-q', '.rt-book', '.rt-add', '.ev-new', '.ev-q', '.gd-names button', '.gd-names button + button', '.rt-corner h1', '.days-names', '.mn-day'].filter((at) => /Jacquard/.test(getComputedStyle(box.querySelector(at)).fontFamily));
      const face = (at) => getComputedStyle(box.querySelector(at)).fontFamily, yours = ['.rt-corner h1', '.gd-names button + button'].filter((at) => face(at) !== face('.rt-q'));
      return { got, small, yours, kept: one === two, wrong: ['AI في الأدب', 'NASA と月', 'A Tale', '1984', ''].filter((n) => capitals(n)['data-capitals'] !== null) };
    });
    equal(got.filter((x) => x.words !== x.name), [], 'the letters themselves are as they were'); equal(got.filter((x) => x.black && !x.name.startsWith('Inferno')).map((x) => [x.theme, x.at, x.name].join(' ')), [], 'capitals in black letter');
    equal(got.filter((x) => x.black).map((x) => x.theme + ' ' + x.at), ['.text-title', '.blk-h', '.lib-title', '.wait-name', '.gc-head h2', '.gc-name'].map((at) => 'selvedge ' + at), 'where black letter stands');
    ok(kept, 'what an agent names keeps the face of the agent'); equal(small, [], 'small names in black letter'); equal(yours, [], 'what you wrote, not in your hand'); equal(wrong, [], 'taken for capitals');
  }),
  () => check('the language of a paragraph is that of most of its letters, and the one it is said to be in stands when they agree', () => {
    for (const [text, known, lang] of [[WORDS.ar, null, 'ar'], [WORDS.fa, null, 'fa'], ['کیا یہ گھر ہے', null, 'ur'], [WORDS.he, null, 'he'], [WORDS.hi, null, 'hi'], [WORDS.ja, null, 'ja'], [WORDS.zh, null, 'zh-Hans'], [WORDS['zh-Hant'], null, 'zh-Hant'], ['山水', null, 'zh'], ['山水', 'ja', 'ja'], ['吾輩は猫である', 'zh', 'ja'], [WORDS.ko, null, 'ko'], [WORDS.ru, null, 'ru'], [WORDS.ru, 'bg', 'bg'], [WORDS.uk, null, 'uk'], [WORDS.el, 'grc', 'grc'], [WORDS.th, null, 'th'], [WORDS.ar + ' https://a.example/a-long-way/to-the-page-that-is-meant-here/and-further?than=that', null, 'ar'], ['www.a.example/' + 'way/'.repeat(30) + ' ' + WORDS.he, null, 'he'], ['https://a.example/way', 'ar', null], [WORDS.en, null, null], ['The word λόγος, said of speech and of reason.', null, null], ['', 'ja', null], ['1234', 'ar', null]]) equal(languageOf(text, known), lang, JSON.stringify(text) + (known ? ', said to be ' + known : ''));
  }),
  () => check('in every theme each word is set in one face, upright and set apart, and no letters are slanted by machine', async () => {
    const a = await t.archive(null), p = await open(a, '#library', '.page'), s = await p.context().newCDPSession(p); await s.send('DOM.enable'); await s.send('CSS.enable');
    const mixed = [], slanted = [];
    for (const theme of await p.evaluate(async () => (await import('/ui/js/themes.js')).themeOrder)) {
      await p.evaluate(async ([theme, words]) => {
        (await import('/ui/js/themes.js')).wear(theme, 'day'); document.getElementById('words')?.remove(); const box = document.createElement('div'); box.id = 'words';
        for (const [lang, all] of Object.entries(words)) for (const w of all.split(' ')) for (const face of ['text', 'you', 'display', 'label', 'mono']) for (const style of ['normal', 'italic']) { const e = document.createElement('p'); e.style.cssText = `font-family:var(--f-${face});font-style:${style};font-size:40px;position:absolute`; e.lang = lang; e.textContent = w; e.dataset.k = [lang, face, style, w].join(' '); box.append(e); }
        document.body.append(box); await Promise.all([...box.children].map((e) => document.fonts.load(((s) => `${s.fontStyle} ${s.fontWeight} ${s.fontSize} ${s.fontFamily}`)(getComputedStyle(e)), e.textContent).catch(() => null))); await document.fonts.ready;
      }, [theme, WORDS]);
      const { root } = await s.send('DOM.getDocument', { depth: -1 }), { nodeIds } = await s.send('DOM.querySelectorAll', { nodeId: root.nodeId, selector: '#words p' });
      const all = await Promise.all(nodeIds.map(async (nodeId) => { const [{ fonts }, { attributes: at }] = await Promise.all([s.send('CSS.getPlatformFontsForNode', { nodeId }), s.send('DOM.getAttributes', { nodeId })]); return [at[at.indexOf('data-k') + 1], [...new Set(fonts.map((f) => f.familyName))]]; }));
      ok(all.length > 150, 'words were set'); for (const [k, faces] of all) if (faces.length > 1) mixed.push(`${theme}: ${k} in ${faces.join(' and ')}`);
      slanted.push(...await p.evaluate((theme) => [...document.querySelectorAll('#words p')].filter((e) => ['ar', 'fa', 'he', 'hi', 'ja', 'zh', 'zh-Hant', 'ko', 'th'].includes(e.lang) && getComputedStyle(e).fontSynthesisStyle !== 'none').map((e) => theme + ': ' + e.dataset.k), theme));
    }
    ok(!mixed.length, `${mixed.length} words in two faces: ${mixed.slice(0, 6).join('; ')}`); ok(!slanted.length, `${slanted.length} words slanted: ${slanted.slice(0, 6).join('; ')}`);
    // And as it is drawn: asked for in italics, it looks as it does upright.
    await p.evaluate((words) => { document.getElementById('words').remove(); for (const style of ['normal', 'italic']) { const box = document.createElement('div'); box.id = style; box.style.cssText = `position:fixed;left:0;top:0;width:600px;padding:20px;background:#fff;color:#000;z-index:9999;font:${style} 40px var(--f-text);display:none`; for (const lang of ['ar', 'he', 'hi', 'ja', 'zh', 'ko', 'th']) { const e = document.createElement('p'); e.lang = lang; e.textContent = words[lang]; box.append(e); } document.body.append(box); } }, WORDS);
    const drawn = []; for (const style of ['normal', 'italic']) { await p.evaluate((s) => { for (const x of ['normal', 'italic']) document.getElementById(x).style.display = x === s ? 'block' : 'none'; }, style); drawn.push((await p.locator('#' + style).screenshot()).toString('base64')); } 
    const part = await p.evaluate(async (two) => { const [a, b] = await Promise.all(two.map(async (x) => { const i = await createImageBitmap(new Blob([Uint8Array.from(atob(x), (c) => c.charCodeAt(0))])), c = new OffscreenCanvas(i.width, i.height).getContext('2d'); c.drawImage(i, 0, 0); return c.getImageData(0, 0, i.width, i.height).data; })); let ink = 0, off = 0; for (let i = 0; i < a.length; i += 4) { if (a[i] < 128) ink++; if (Math.abs(a[i] - b[i]) > 128) off++; } return off / ink; }, drawn);
    ok(part < .05, `italics are drawn as upright letters: ${part.toFixed(3)} of the ink is elsewhere`);
  }),
  () => check('no sign is asked for that no face of the app has: arrows of menus are drawn', () => {
    const at = new URL('../ui/', import.meta.url), found = [];
    for (const f of fs.readdirSync(at, { recursive: true })) { const file = String(f).replace(/\\/g, '/'); if (!/\.(js|css)$/.test(file) || /(^|\/)vendor\/|^graphs\//.test(file)) continue; if (/[▴▸▾◂▲▶▼◀]/.test(fs.readFileSync(new URL(file, at), 'utf8'))) found.push(file); }
    equal(found.join(', '), '', 'files that write one');
  }),
  () => check('in the Studio a script without capitals has no larger first line, no small capitals and no spread letters, and the same characters take the shapes of their language', async () => {
    const a = await t.archive({ title: 'Between', chapters: [{ n: 1, title: 'One', text: [WORDS.ja + '。', WORDS.zh + '。', 'المترجم *رجل* يقف.', 'The translator stands.', '山水'].join('\n\n') }] });
    for (const theme of ['mordant', 'glossa']) {
      const p = await open(a, `#studio/${t.MS}/01`, '.writing-page .cm-line', theme), got = await p.evaluate(() => [...document.querySelectorAll('.writing-page .cm-line:not(.ed-hidden)')].filter((l) => l.textContent.trim()).map((l) => { const s = getComputedStyle(l), f = getComputedStyle(l, '::first-line'), em = l.querySelector('.ed-em'); return { t: l.textContent, lang: l.lang, same: f.fontSize === s.fontSize && f.fontVariantCaps === 'normal', spread: s.letterSpacing, em: em && getComputedStyle(em).fontWeight, face: s.fontFamily }; }));
      const at = (w) => got.find((x) => x.t.includes(w)); equal([WORDS.ja, WORDS.zh, 'المترجم', '山水'].map((w) => at(w).lang).join(' '), 'ja zh-Hans ar zh-Hans', theme + ': the languages, characters alone with those around them');
      for (const w of [WORDS.ja, WORDS.zh, 'المترجم']) ok(at(w).same, `${theme}: the first line of ${w}`); ok(['normal', '0px'].includes(at('المترجم').spread), 'joined letters are not spread'); ok(+at('المترجم').em >= 600, 'set apart by weight');
      ok(at(WORDS.ja).face.indexOf('the ja') < at(WORDS.ja).face.indexOf('the zh') && at(WORDS.zh).face.indexOf('the zh') < at(WORDS.zh).face.indexOf('the ja'), theme + ': whose shapes come first'); await p.close();
    }
  }),
].map((f) => f()));
await t.finish();
