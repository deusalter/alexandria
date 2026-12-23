#!/usr/bin/env node
// The faces of scripts our own fonts do not have: which language a paragraph is in by its letters, no word set in two
// faces in any theme, no slant made by machine, and no small capitals or larger first line where a script has none.
import { openStudio, equal, ok } from './helpers/studio.mjs';
import { languageOf } from '../ui/js/script.js';

const WORDS = { ar: 'المترجم أيًّا', fa: 'هیچ‌کدام گفت', he: 'המתרגם שְׁלוֹמִי', hi: 'अनुवादक घरों', ja: '無鉄砲で小供の 立っている', zh: '译者站在两座房子之间', 'zh-Hant': '譯者站在兩座房子之間 屬於', ko: '번역가는 사이에', ru: 'Переводчик Ёжик', uk: 'їжак ґанок', el: 'μεταφραστὴς ἀνάμεσα Ὠδὴ πολύ ἔργον Ωμέγα', th: 'ผู้แปลยืน', en: 'naïve œuvre Émigré' };
const t = await openStudio(), { check } = t.runner;
async function open(a, hash, wait, theme = 'mordant') { const p = t.watch(await (await t.context()).newPage()); await p.goto(`${a.base}/ui/index.html?theme=${theme}&light=day&nohint${hash}`, { timeout: 45000 }); await p.waitForSelector(wait); return p; }

await Promise.all([
  () => check('the language of a paragraph is that of most of its letters, and the one it is said to be in stands when they agree', () => {
    for (const [text, known, lang] of [[WORDS.ar, null, 'ar'], [WORDS.fa, null, 'fa'], ['کیا یہ گھر ہے', null, 'ur'], [WORDS.he, null, 'he'], [WORDS.hi, null, 'hi'], [WORDS.ja, null, 'ja'], [WORDS.zh, null, 'zh-Hans'], [WORDS['zh-Hant'], null, 'zh-Hant'], ['山水', null, 'zh'], ['山水', 'ja', 'ja'], ['吾輩は猫である', 'zh', 'ja'], [WORDS.ko, null, 'ko'], [WORDS.ru, null, 'ru'], [WORDS.ru, 'bg', 'bg'], [WORDS.uk, null, 'uk'], [WORDS.el, 'grc', 'grc'], [WORDS.th, null, 'th'], [WORDS.en, null, null], ['The word λόγος, said of speech and of reason.', null, null], ['', 'ja', null], ['1234', 'ar', null]]) equal(languageOf(text, known), lang, JSON.stringify(text) + (known ? ', said to be ' + known : ''));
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
      // A slanted copy of an upright letter is as wide as it, and its ink is not: drawn on a canvas, both must be the same.
      slanted.push(...await p.evaluate((theme) => { const c = document.createElement('canvas').getContext('2d'), ink = (e) => { const s = getComputedStyle(e); c.font = `${s.fontStyle} ${s.fontWeight} ${s.fontSize} ${s.fontFamily}`; const m = c.measureText(e.textContent); return m.actualBoundingBoxLeft + m.actualBoundingBoxRight; };
        const out = []; for (const e of document.querySelectorAll('#words p')) { const [lang, face, style, w] = e.dataset.k.split(' '); if (style === 'italic' && ['ar', 'he', 'hi', 'ja', 'zh', 'ko', 'th'].includes(lang) && Math.abs(ink(e) - ink(e.previousSibling)) > 1) out.push(`${theme}: ${lang} ${face} ${w}`); } return out; }, theme));
    }
    ok(!mixed.length, `${mixed.length} words in two faces: ${mixed.slice(0, 6).join('; ')}`); ok(!slanted.length, `${slanted.length} words slanted: ${slanted.slice(0, 6).join('; ')}`);
  }),
  () => check('in the Studio a script without capitals has no larger first line, no small capitals and no spread letters, and the same characters take the shapes of their language', async () => {
    const a = await t.archive({ title: 'Between', chapters: [{ n: 1, title: 'One', text: [WORDS.ja + '。', WORDS.zh + '。', 'المترجم *رجل* يقف.', 'The translator stands.', '山水'].join('\n\n') }] });
    for (const theme of ['mordant', 'glossa']) {
      const p = await open(a, '#studio', '.writing-page .cm-line', theme), got = await p.evaluate(() => [...document.querySelectorAll('.writing-page .cm-line:not(.ed-hidden)')].filter((l) => l.textContent.trim()).map((l) => { const s = getComputedStyle(l), f = getComputedStyle(l, '::first-line'), em = l.querySelector('.ed-em'); return { t: l.textContent, lang: l.lang, same: f.fontSize === s.fontSize && f.fontVariantCaps === 'normal', spread: s.letterSpacing, em: em && getComputedStyle(em).fontWeight, face: s.fontFamily }; }));
      const at = (w) => got.find((x) => x.t.includes(w)); equal([WORDS.ja, WORDS.zh, 'المترجم', '山水'].map((w) => at(w).lang).join(' '), 'ja zh-Hans ar zh-Hans', theme + ': the languages, characters alone with those around them');
      for (const w of [WORDS.ja, WORDS.zh, 'المترجم']) ok(at(w).same, `${theme}: the first line of ${w}`); ok(['normal', '0px'].includes(at('المترجم').spread), 'joined letters are not spread'); ok(+at('المترجم').em >= 600, 'set apart by weight');
      ok(at(WORDS.ja).face.indexOf('the ja') < at(WORDS.ja).face.indexOf('the zh') && at(WORDS.zh).face.indexOf('the zh') < at(WORDS.zh).face.indexOf('the ja'), theme + ': whose shapes come first'); await p.close();
    }
  }),
].map((f) => f()));
await t.finish();
