// How a page of a book is set: nothing added to the words, every place in them found again, nothing cut or covered.
// The modules run on an empty page, on chapters of real books.
import { openBare, chapters, equal, ok } from './helpers/bare.mjs';
import { ALL_THEMES } from './ui-harness.mjs';

const t = await openBare(['fonts/fonts.css', 'css/shell.css', 'css/scale.css', 'css/page.css']), HOST = '<div style="position:fixed;inset:0"><div class="page-run" style="position:absolute;inset:0;overflow:hidden auto;overflow-anchor:none"></div></div>';
const whale = chapters('w-moby-dick', ...[40, 41, 42, 43, 44, 45].map((n) => 't-moby-dick-' + n)), dante = chapters('w-divine-comedy-longfellow-s-translation-complete', 't-divine-comedy-longfellow-s-translation-complete-3');
const p = await t.page();
const check = (name, fn, want) => t.runner.check(name, async () => equal(await p.evaluate(fn), want, name));

await check('words are broken only where the language allows, and nothing is lost', async () => {
  const { hyphenatorFor, SHY } = await import('/ui/reader/hyphenate.js'); const hy = await hyphenatorFor('en'), s = 'An extraordinary consideration; Ahab, Nantucketer, hyphenation, water. ‘Nantucketer’ ’consideration’ The considerable';
  const soft = hy.soften(s); return [soft.replaceAll(SHY, '') === s, soft.replaceAll(SHY, '-').split(' ')];
}, [true, ['An', 'ex-tra-or-di-nary', 'con-sid-er-a-tion;', 'Ahab,', 'Nantuck-eter,', 'hy-phen-ation,', 'water.', '‘Nantuck-eter’', '’con-sid-er-a-tion’', 'The', 'considerable']]);

await check('a chapter whose title is its number is numbered once', async () => {
  const { saysTheSame } = await import('/ui/reader/book.js');
  return [['Chapter 12', 'CHAPTER XII'], ['Book 4', 'Book IV.'], ['Section 1', 'I'], ['Section 3', '3.'], ['Prologue', 'PROLOGUE'], ['Chapter 1', 'BOOK I'], ['Chapter 12', 'CHAPTER XIII'], ['Chapter 1', 'Loomings'], ['Chapter 5', 'V. Of the Schools'], ['Chapter 6', 'Mix'], ['Volume 1', 'Vol. I'], ['Stave 1', 'STAVE I'], ['Discourse 2', 'DISCOURSE II.'], ['Chapter 0', '0'], ['Chapter 99', 'Ill'], ['Chapter 1009', 'Mix'], ['Chapter 98', 'IIC'], ['Letter 3', 'Lecture III']].map(([l, t]) => saysTheSame(l, t));
}, [true, true, true, true, true, false, false, false, false, false, true, true, true, true, false, false, false, false]);

await check('each language is broken by its own rules, and a German noun like any other word', async () => {
  const { hyphenatorFor, SHY } = await import('/ui/reader/hyphenate.js'), said = { 'de-DE': 'Die Straßenbahnhaltestelle und der Schmetterling. Und dann', fr: 'L’homme s’entretenait aujourd’hui d’appartements. Et puis', es: 'Extraordinariamente la caballería, corazones. Ya está', it: 'Dell’architettura straordinaria. Così sia', pt: 'Os corações desenvolviam conversações. Fim ali', nl: 'Een buitengewone onafhankelijkheid. Tot dan', da: 'En usædvanlig selvstændighed. Slut her', pl: 'Nadzwyczajne opowiadała historie. No tak', el: 'Στις ανθρώπινες πολιτείες. Τέλος εδώ', la: 'Quousque tandem abutere patientia. Finis hic' }, out = {};
  for (const [lang, s] of Object.entries(said)) { const soft = (await hyphenatorFor(lang)).soften(s); out[lang] = soft.replaceAll(SHY, '') === s ? soft.replaceAll(SHY, '-') : 'lost: ' + soft; } return out;
}, { 'de-DE': 'Die Stra-ßen-bahn-hal-te-stelle und der Schmet-ter-ling. Und dann', fr: 'L’homme s’en-tre-te-nait au-jour-d’hui d’ap-par-te-ments. Et puis', es: 'Extra-or-di-na-ria-mente la ca-ba-lle-ría, co-ra-zo-nes. Ya está', it: 'Dell’ar-chi-tet-tura straor-di-na-ria. Così sia', pt: 'Os co-ra-ções de-sen-vol-viam con-ver-sa-ções. Fim ali', nl: 'Een bui-ten-ge-wone on-af-han-ke-lijk-heid. Tot dan', da: 'En usæd-van-lig selv-stæn-dig-hed. Slut her', pl: 'Nadzwy-czajne opo-wia-dała hi-sto-rie. No tak', el: 'Στις αν-θρώ-πι-νες πο-λι-τείες. Τέλος εδώ', la: 'Quousque tan-dem abu-tere pa-tien-tia. Finis hic' });

await check('a book that says its language by name is broken by the rules of that language', async () => {
  const { openBook } = await import('/ui/reader/book.js'), { hyphenatorFor } = await import('/ui/reader/hyphenate.js'), whole = [];
  for (const language of ['Danish', 'German', 'Greek', 'English', 'Spanish', 'French', 'Italian', 'Latin', 'Dutch', 'Polish', 'Portuguese']) {
    const work = { id: 'w', language }, text = { id: 't', workId: 'w', title: 'One' }, A = { get: (id) => ({ w: work, t: text })[id], isWorkTextsLoaded: () => true, texts: [text], annotationsOn: () => [] };
    const c = await openBook({ A, chapter: async () => ({ ...text, blocks: [{ id: 'b', kind: 'p', text: 'One.' }] }) }, 't').load('t'), hy = await hyphenatorFor(c.lang); if (c.lang.length !== 2 || (language !== 'Greek' && !hy.breaks('extraordinariamente').length)) whole.push(language + ' ' + c.lang);
  }
  return whole;
}, []);

await check('a paragraph that names its language in an unusual way is of that language', async () => {
  const { openBook } = await import('/ui/reader/book.js'), { hyphenatorFor } = await import('/ui/reader/hyphenate.js'), work = { id: 'w', language: 'English' }, text = { id: 't', workId: 'w', title: 'One' }, A = { get: (id) => ({ w: work, t: text })[id], isWorkTextsLoaded: () => true, texts: [text], annotationsOn: () => [] };
  const c = await openBook({ A, chapter: async () => ({ ...text, blocks: ['fra', 'de_DE', 'iw', 'AR ', 'fr', 'no such code', undefined].map((lang, i) => ({ id: 'b' + i, kind: 'p', text: 'One.', ...(lang && { lang }) })) }) }, 't').load('t');
  return [c.blocks.map((b) => b.lang ?? null), (await hyphenatorFor(c.blocks[0].lang)).breaks('appartements').length > 0];
}, [['fr', 'de-DE', 'he', 'ar', 'fr', 'no such code', null], true]);

await check('a dash ends a line and never begins one, and one that brings in a name goes with it', async () => {
  const { setBlock, setNote } = await import('/ui/reader/set.js'), box = document.createElement('div'); box.className = 'book'; box.style.cssText = 'position: absolute; font-size: 20px'; document.body.append(box); await document.fonts.ready;
  const top = (el, i) => { const w = document.createTreeWalker(el, NodeFilter.SHOW_TEXT); for (let n; (n = w.nextNode()); i -= n.data.length) if (i < n.data.length) { const r = document.createRange(); r.setStart(n, i); r.setEnd(n, i + 1); return r.getBoundingClientRect().top; } };
  // How often the two letters at i stand on two lines, at 153 widths: as it is set, and as it would be without the rule.
  const torn = (el, i) => { box.replaceChildren(el); return ['', 'normal'].map((ws) => { for (const x of el.querySelectorAll('.dash')) x.style.whiteSpace = ws; let n = 0; for (let w = 160; w < 620; w += 3) { box.style.width = w + 'px'; if (Math.abs(top(el, i) - top(el, i + 1)) > 5) n++; } return n; }); };
  const p = (text) => setBlock({ kind: 'p', text }, { lang: 'en' }), out = [], tell = (el, i) => { const [now, was] = torn(el, i); out.push([now, was > 0]); };
  const a = 'And the great whales wallow there upon the sea. —Hackluyt', b = 'What is true for you in your private heart is true for all men,—that is genius.', c = '“The great poet makes us feel our own wealth.”—EMERSON, The Over-Soul.', note = setNote({ id: 'n', mark: '1', text: c }, { lang: 'en' }).querySelector('.fpara'); note.querySelector('.fnmark').remove();
  tell(p(a), a.indexOf('—')); tell(p(b), b.indexOf('—') - 1); tell(note, c.indexOf('—'));
  // Also where a name in italics or small capitals begins right after the dash, a mark or the number of a note ends right before it, and from one year to another.
  const styled = (text, more, o) => setBlock({ kind: 'p', text, ...more }, { lang: 'en', ...o }), i = a.indexOf('—'), j = b.indexOf('—'), d = 'The house in which he had lived was his from the spring of 1854-55 to the end of it.';
  tell(styled(a, { em: [[i + 1, a.length]] }), i); tell(styled(a, { sc: [[i + 1, a.length]] }), i); tell(styled(b, {}, { marks: [{ id: 'm', start: 10, end: j }] }), j - 1); tell(styled(b, { em: [[j - 3, j]], refs: [{ at: j, id: '1', mark: '1' }] }), j); tell(styled(d), d.indexOf('-'));
  const all = styled(a, { em: [[i + 1, a.length]] }); box.remove(); if (all.querySelectorAll('.dash').length !== 1 || all.querySelector('.dash').textContent !== '—H' || all.textContent !== a) return all.outerHTML;
  return [out, p(b).textContent === b, ['a — b', '—Well, he said', 'Mr. —— said'].map((t) => !!p(t).querySelector('.dash'))];
}, [Array(8).fill([0, true]), true, [false, false, false]]);

await check('a chapter begins with a few words in small capitals: those the book has in capitals, or up to five, and no further than its first sentence or a part of it goes', async () => {
  const { begins, led, opening, setBlock } = await import('/ui/reader/set.js'), { hyphenatorFor, SHY } = await import('/ui/reader/hyphenate.js'), hy = await hyphenatorFor('en');
  const some = ['CERTAINLY that man', 'SIR THOMAS BROWNE (whose', 'IN the deep', '“HIST! Did', 'CLASSIFICATION, groups', 'A MAN who', 'WHEN I was', 'L’HOMME est'].map((t) => { const r = led(t); return r ? t.slice(...r) : null; }), none = ['Certainly that', 'IV. Of the sea', 'J. R. Smith said', 'I went', 'A man', 'INto', 'ALL OF IT IN CAPITALS', 'The WORD', '1. ONE', '', 'ΑΒ'].map(led);
  const say = (t) => { const r = begins(t); return r ? t.slice(...r) : null; }, five = ['Call me Ishmael. Some years ago', 'What the white whale was to Ahab', 'The phantoms, for so they then', 'I, Ishmael, was one', 'The pale Usher—threadbare', '“In vain it was to rake', '1. We have a great deal more', 'Mr. Bennet was so odd a man', 'J. R. Smith said it again', 'Hark! Who goes', 'and so it went on for years', 'Über allen Gipfeln ist Ruh und', 'CERTAINLY that man', 'Days', 'In connexion with the monstrous pictures', 'When on board H.M.S. Beagle, as', 'Already we are boldly launched', 'Transcendental analytic is the', 'Last night Mr. Robert Walton came'].map(say), nothing = ['ALL OF IT IN CAPITALS', '1866', '', '東京は夜の七時', 'Alexandriaは古い町', 'في البدء كان الكلمة'].map(say);
  const b = { id: 'b', kind: 'p', text: 'CERTAINLY that extraordinary man considered it.', refs: [{ at: 9, id: 'n1', mark: '1' }] }, set = (marks = []) => { const el = setBlock(b, { n: 1, marks, soften: (t) => hy.soften(t) }); opening(el, 'first'); el.querySelectorAll('[data-x]').forEach((x) => x.remove()); return el; };
  const a = set(), marked = set([{ id: 'm', start: 0, end: 4, kind: 'mark' }]), leds = (el) => [...el.querySelectorAll('.led')].map((x) => x.textContent);
  return [some, none.every((x) => x === null), five, nothing.every((x) => x === null), leds(a), a.textContent.replaceAll(SHY, '') === b.text, leds(marked), marked.querySelector('mark').textContent, marked.textContent.replaceAll(SHY, '') === b.text];
}, [['ERTAINLY', 'IR THOMAS BROWNE', 'N', 'IST', 'LASSIFICATION', ' MAN', 'HEN', '’HOMME'], true, ['all me Ishmael', 'hat the white whale was', 'he phantoms', ', Ishmael', 'he pale Usher', 'n vain it was to', 'e have a great deal', 'r. Bennet was so odd', '. R. Smith said it', 'ark', 'and so it went on', 'ber allen Gipfeln ist', 'ERTAINLY', 'ays', 'n connexion with the', 'hen on board', 'lready we are boldly', 'ranscendental analytic', 'ast night'], true, ['ERTAINLY'], true, ['ERT', 'AINLY'], 'CERT', true]);

await check('a language is the same however its code is written', async () => {
  const { openBook } = await import('/ui/reader/book.js'), out = [];
  for (const lang of ['AR', 'ar-eg', 'EN_us', 'zh-hant', 'iw', 'no such code', undefined]) { const work = { id: 'w' }, text = { id: 't', workId: 'w', title: 'One', lang }, A = { get: (id) => ({ w: work, t: text })[id], isWorkTextsLoaded: () => true, texts: [text], annotationsOn: () => [] }; const c = await openBook({ A, chapter: async () => ({ ...text, blocks: [{ id: 'b', kind: 'p', text: '12.' }] }) }, 't').load('t'); out.push([c.lang || null, c.dir]); }
  return out;
}, [['ar', 'rtl'], ['ar-EG', 'rtl'], ['en-US', null], ['zh-Hant', null], ['he', 'rtl'], ['no such code', null], ['en', null]]);

await check('words in small capitals are left whole', async () => {
  const { setBlock } = await import('/ui/reader/set.js'), { hyphenatorFor, SHY } = await import('/ui/reader/hyphenate.js'), el = setBlock({ kind: 'p', text: 'An extraordinary President considered the hyphenation there.', sc: [[17, 37]] }, { soften: (await hyphenatorFor('en')).soften });
  const letter = setBlock({ kind: 'letter', text: 'Administration Buildings, Wednesday afternoon\nGentlemen,\nAn extraordinary consideration there.\nPresident Extraordinary Representative', dateline: 'Administration Buildings, Wednesday afternoon', salutation: 'Gentlemen,', signature: 'President Extraordinary Representative' }, { soften: (await hyphenatorFor('en')).soften });
  return [el.querySelector('.sc').textContent, el.textContent.replaceAll(SHY, '-'), ...[...letter.querySelectorAll('.line')].map((l) => l.textContent.replaceAll(SHY, '-'))];
}, ['President considered', 'An ex-tra-or-di-nary President considered the hy-phen-ation there.', 'Administration Buildings, Wednesday afternoon', 'Gentlemen,', 'An ex-tra-or-di-nary con-sid-er-a-tion there.', 'President Extraordinary Representative']);

await check('in small capitals every letter is one, in German and Latin too', async () => {
  const box = document.createElement('div'), lower = []; document.body.append(box); box.className = 'book'; box.style.cssText = 'position: absolute; width: 900px; font-size: 40px; --f-sc: "EB Garamond"'; await document.fonts.load('40px "EB Garamond"', 'fuv');
  const wide = (lang, letter, first) => { box.lang = lang; box.innerHTML = `<p class="blk"><span class="${first ? 'led' : 'sc'}">${letter}</span></p>`; return box.querySelector('span').getBoundingClientRect().width; };
  for (const first of [false, true]) for (const [lang, letters] of [['de', 'f'], ['la', 'uv']]) for (const x of letters) { const a = wide(lang, x, first), b = wide('en', x, first); if (!a || Math.abs(a - b) > .1) lower.push([lang, x, first, a, b].join(' ')); }
  box.remove(); return lower;
}, []);

await check('a word whose accents are written apart is broken at the same places, never before an accent', async () => {
  const { hyphenatorFor, SHY } = await import('/ui/reader/hyphenate.js'), out = [];
  for (const [lang, w] of [['nl', 'coördinatie'], ['pl', 'przedsiębiorstwo'], ['fr', 'évidemment'], ['es', 'Educación'], ['es', 'Constitución']]) { const hy = await hyphenatorFor(lang), s = hy.soften(w.normalize('NFD') + ' en zo'), same = hy.soften(w + ' en zo'); if (s.normalize('NFC') !== same || (w !== 'Educación' && !same.includes(SHY)) || s.replaceAll(SHY, '') !== w.normalize('NFD') + ' en zo') out.push([lang, s, same]); }
  return out;
}, []);

await check('a language without patterns is left whole', async () => { const { hyphenatorFor } = await import('/ui/reader/hyphenate.js'); return (await hyphenatorFor('fi')).soften('kirjastonhoitaja'); }, 'kirjastonhoitaja');

await check('every offset in every kind of block goes to the page and back', async () => {
  const { setBlock, opening } = await import('/ui/reader/set.js'), { offsetAt, rangeOf } = await import('/ui/reader/offsets.js'), { hyphenatorFor } = await import('/ui/reader/hyphenate.js');
  const soften = (await hyphenatorFor('en')).soften, bad = [];
  const blocks = [
    { id: 'a', kind: 'p', text: 'Considerable extraordinary consideration of the hyphenation.', em: [[3, 20]], strong: [[10, 30]], sc: [[31, 44]], refs: [{ at: 26, id: 'f', mark: '*' }] },
    { id: 'b', kind: 'verse', lines: [{ text: 'Midway upon the journey of our life', indent: 0 }, { text: 'I found myself within a forest dark,', indent: 1 }] },
    { id: 'c', kind: 'speech', speaker: 'Socrates', text: 'Where do you come from, Phaedrus my friend?' },
    { id: 'd', kind: 'letter', dateline: 'London', salutation: 'Dear Sir,', text: 'First paragraph here.\nSecond paragraph here.', signature: 'J.' },
    { id: 'e', kind: 'p', text: 'A text with its own soft\u00ADhyphen\u00ADated words, counted.' },
    { id: 'g', kind: 'p', text: 'שלום considerable 😀 extraordinary' },
    { id: 'i', kind: 'letter', text: 'Its own soft\u00ADhyphen here\nconsiderable extraordinary' },
    { id: 'j', kind: 'letter', dateline: 'Lon\u00ADdon, a Wednes\u00ADday', signature: 'Your friend,\nElea\u00ADnor', text: 'Lon\u00ADdon, a Wednes\u00ADday\nWords here.\nYour friend,\nElea\u00ADnor' },
    { id: 'k', kind: 'p', first: true, text: 'A chapter opens with its own soft\u00ADhyphen\u00ADated words, considerable ones, and they are all count\u00ADed, as far as the line goes and be\u00ADyond it.', sc: [[0, 60]] },
    { id: 'l', kind: 'p', text: 'A stretch of small cap\u00ADitals with hy\u00ADphens of its own, and more.', sc: [[13, 41]], em: [[20, 34]] },
    { id: 'm', kind: 'letter', dateline: 'Edin\u00ADburgh', signature: 'J. Fen\u00ADwick', text: 'Words here, con\u00ADsiderable ones.' },
  ];
  for (const b of blocks) for (const keys of [null, () => '⌃⌘ C']) for (const marks of [[], [{ id: 'm', start: 5, end: 17, note: 'x' }, { id: 'n', start: 12, end: 25 }]]) {
    const el = setBlock(b, { soften, marks, keys, n: 7 }); if (el.querySelectorAll('[data-as]').length !== (keys && b.strong ? 1 : 0)) bad.push([b.id, 'a key is not drawn once']); if (b.first) opening(el, 'first'); document.body.append(el); if (['j', 'k', 'l'].includes(b.id) && !el.querySelector('span[hidden]') || el.querySelector('[hidden] [hidden]') || [...el.querySelectorAll('.sc, .sc *, .dateline, .signature')].some((x) => !x.hidden && [...x.childNodes].some((n) => n.nodeType === 3 && n.data.includes('\u00AD')))) bad.push([b.id, 'its hyphens can be seen in small capitals']); const s = el._text;
    for (let i = 0; i < s.length; i++) { const r = rangeOf(el, i, i + 1); if (offsetAt(el, r.startContainer, r.startOffset) !== i || (s[i] !== '\n' && r.toString().replaceAll(s.includes('\u00AD') ? '\u0000' : '\u00AD', '') !== s[i])) bad.push([b.id, i, r.toString()]); }
    el.remove();
  }
  return bad.slice(0, 5);
}, []);

await check('a speech keeps its speaker whatever else the block is called, a note mark stands at the start of a line, an empty line is a place', async () => {
  const { setBlock } = await import('/ui/reader/set.js'), { offsetAt, rangeOf } = await import('/ui/reader/offsets.js'), speech = setBlock({ type: 'speech', kind: 'p', speaker: 'Socrates', text: 'Where from?' });
  const v = setBlock({ kind: 'verse', lines: ['First line', 'Second line'], refs: [{ at: 11, id: 'f', mark: '1' }] }), e = setBlock({ kind: 'verse', text: 'abc\n\ndef' }), r = rangeOf(e, 4, 5);
  const letter = setBlock({ kind: 'letter', dateline: 'London', salutation: 'Dear Sir,', signature: 'J.', text: 'London\nDear Sir,\nWords.\nJ.' }), table = setBlock({ kind: 'table', text: 'a b', rows: [['a', 'b']] });
  const book = document.createElement('div'); book.className = 'book'; book.append(letter); document.body.append(book); const lines = [...letter.children].map((x) => x.getBoundingClientRect()), date = getComputedStyle(letter.children[0]).textAlign; book.remove(); if (date !== 'end' || !lines.every((x, i) => !i || x.top >= lines[i - 1].bottom - 1)) return 'lines of a letter run together';
  if (letter.textContent !== 'LondonDear Sir,Words.J.' || letter.children[0].className !== 'line dateline') return letter.outerHTML;
  // Both cells can be marked, in the offsets of the original block.
  if (table._text !== 'a\tb' || rangeOf(table, 2, 3).toString() !== 'b') return [table.outerHTML, table._text];
  return [speech.className, speech.querySelector('.speaker').textContent, v.children[1].firstElementChild.className, offsetAt(v, v.children[1], 0), offsetAt(v, v.children[0], v.children[0].childNodes.length), r.collapsed, offsetAt(e, r.startContainer, r.startOffset)];
}, ['blk speech', 'Socrates ', 'fnref', 11, 10, true, 5]);

await check('the marks of a typewriter are drawn as a printer sets them; the book keeps its own, and every place in it stays', async () => {
  const { printed, setBlock, setNote, setOpening } = await import('/ui/reader/set.js'), { runs, offsetAt, rangeOf } = await import('/ui/reader/offsets.js'), { hyphenatorFor, SHY } = await import('/ui/reader/hyphenate.js');
  const text = '"\'Tis so," she said, "and \'I know it\' too." He was 6\' 2" in the \'60s.', el = setBlock({ id: 'q', kind: 'p', text, em: [[1, 8]] }, { lang: 'en', soften: (await hyphenatorFor('en')).soften, marks: [{ id: 'm', start: 26, end: 40 }] }), r = runs(el), drawn = r.list.map((x) => x.node.data).join('').replaceAll(SHY, ''); document.body.append(el);
  let lost = 0; for (let i = 0; i < text.length; i++) { const g = rangeOf(el, i, i + 1); if (offsetAt(el, g.startContainer, g.startOffset) !== i) lost++; } el.remove();
  return [drawn, el._text === text, r.length === text.length, lost, setNote({ id: 'n', mark: '1', text: '"So."' }, { lang: 'en' }).textContent, setOpening({ title: "The Dogs' Year", lang: 'en' }).textContent, printed("L'eau d'une \"source\"", 'fr'), setBlock({ kind: 'p', text: '"As it is"' }).textContent, printed('Plato (429-347 B.C.), 1854-55, pp. 7-12; 2026-12-23, F-16, 3-ply, 1-800-5'),
    ['Pages 8-12, 98-104, 381-5, 955-1012 and 70-19 B.C.', 'Ring 555-1234 in 1999-05, 5-1.5 or 3-2', '"—and so on," he resumed', "'10' or '1984' or '5', in the '60s", '"He was 6\' 2" tall," she said, "in 1842" and "in 1843"', 'a lone " or \' between'].map((x) => printed(x)), ["l'eau dit 'bonjour' à 'Pierre'", "un po' di l'acqua"].map((x) => printed(x, 'fr'))];
}, ['“’Tis so,” she said, “and ‘I know it’ too.” He was 6\' 2" in the ’60s.', true, true, 0, '1 “So.”', 'The Dogs’ Year', 'L’eau d’une "source"', '"As it is"', 'Plato (429–347 B.C.), 1854–55, pp. 7–12; 2026-12-23, F-16, 3-ply, 1-800-5',
  ['Pages 8–12, 98–104, 381–5, 955–1012 and 70–19 B.C.', 'Ring 555-1234 in 1999-05, 5-1.5 or 3-2', '“—and so on,” he resumed', '‘10’ or ‘1984’ or ‘5’, in the ’60s', '“He was 6\' 2" tall,” she said, “in 1842” and “in 1843”', 'a lone " or \' between'], ["l’eau dit 'bonjour' à 'Pierre'", 'un po’ di l’acqua']]);

await t.runner.check('of the marks in real books, set straight and then drawn again, nearly every one comes back', async () => {
  let all = 0, wrong = 0; for (const c of [...whale, dante[0]]) { const [n, bad] = await p.evaluate(async (blocks) => { const { printed } = await import('/ui/reader/set.js'); let n = 0, bad = 0; for (const b of blocks) { const was = b.lines ? b.lines.map((l) => l.text ?? l).join('\n') : b.text || '', now = printed(was.replace(/[“”]/g, '"').replace(/[‘’]/g, "'")); [...was].forEach((x, i) => { if (/[“”‘’]/.test(x)) { n++; if ([...now][i] !== x) bad++; } }); } return [n, bad]; }, c.blocks); all += n; wrong += bad; }
  ok(all > 200 && wrong / all < .005, `${wrong} of ${all} are wrong`);
});

await check('every number of a note stands close to its word, closer over a point or a comma, and only a second number in a row stands off', async () => {
  const { setBlock } = await import('/ui/reader/set.js'), el = setBlock({ kind: 'p', text: 'Plato, and Milton is, that “they” set', refs: [[6, '1'], [17, '2'], [17, '3'], [21, '4'], [33, '5']].map(([at, id]) => ({ at, id, mark: id })) });
  const book = document.createElement('div'); book.className = 'book'; book.innerHTML = '<div class="column"></div>'; book.firstChild.append(el); document.body.append(book); const gaps = [...el.querySelectorAll('.fnref')].map((x) => { const s = getComputedStyle(x); return Math.round(100 * parseFloat(s.marginInlineStart) / parseFloat(s.fontSize)) / 100; }); book.remove(); return gaps;
}, [-.24, -.13, .1, -.24, -.13]);

await check('a name wholly in capitals is smaller, with room between its letters; every other name is left as it is', async () => {
  const { capitals, setOpening, setBlock } = await import('/ui/reader/set.js'), book = document.createElement('div'); document.documentElement.dataset.theme = 'none'; book.className = 'book'; document.body.append(book);
  const how = (title) => { const o = setOpening({ title }); book.append(o); const c = getComputedStyle(o.lastElementChild); return [parseFloat(c.fontSize), parseFloat(c.letterSpacing) > 0, o.textContent]; }, a = how('SELF-RELIANCE'), b = how('Self-Reliance'), h3 = setBlock({ id: 'h', kind: 'h', level: 3, text: 'BOOK II' }); book.remove(); delete document.documentElement.dataset.theme;
  return [['INFERNO', 'XIV', 'ON THE ORIGIN, 1859', 'A', 'I', 'O. Henry', 'McTEAGUE', 'NHK 日本', '2666', 'السيرة', 'ΑΡΧΗ ΤΟΥ ΛΟΓΟΥ'].map(capitals), a[0] < b[0], a[1], b[1], a[2], h3.className];
}, [[true, true, true, false, false, false, false, false, false, false, true], true, true, false, 'SELF-RELIANCE', 'blk blk-h capitals']);

await check('who speaks stands in small capitals, no word is changed, and it adds nothing to the height of its line', async () => {
  const { setBlock } = await import('/ui/reader/set.js'), book = document.createElement('div'); book.className = 'book'; document.body.append(book); const P = (text) => { const el = setBlock({ id: 's', kind: 'p', text }, { soften: (t) => t }); book.append(el); return el; };
  const said = P('SOCRATES: My dear Phaedrus, whence come you, and whither are you going?'), others = ['NASA said so: no', 'Socrates: My dear', 'I: he', 'II: the second', 'ON THE ORIGIN OF SPECIES'].map(P), n = said.querySelector('.says'), c = getComputedStyle(n), out = [n.textContent, c.fontVariantCaps, c.lineHeight, said.textContent === said._text, others.map((x) => !!x.querySelector('.says'))]; book.remove(); return out;
}, ['SOCRATES', 'all-small-caps', '0px', true, [false, false, false, false, false]]);

await check('words in small capitals carry no places to break them, and every place in the text is found again', async () => {
  const { setBlock } = await import('/ui/reader/set.js'), { offsetAt, rangeOf } = await import('/ui/reader/offsets.js'), { hyphenatorFor, SHY } = await import('/ui/reader/hyphenate.js'), text = 'Considerable president considerable.', el = setBlock({ id: 's', kind: 'p', text, sc: [[13, 22]] }, { soften: (await hyphenatorFor('en')).soften }); document.body.append(el);
  let lost = 0; for (let i = 0; i < text.length; i++) { const r = rangeOf(el, i, i + 1); if (offsetAt(el, r.startContainer, r.startOffset) !== i || r.toString().replaceAll(SHY, '') !== text[i]) lost++; } const all = el.textContent, sc = el.querySelector('.sc').textContent; el.remove(); return [sc, all.split(SHY).length > 2, lost];
}, ['president', true, 0]);

await check('a quotation mark that opens a line of verse stands out into the margin, a single one by less, and an apostrophe does not', async () => {
  const { setBlock } = await import('/ui/reader/set.js'), page = document.createElement('section'), el = setBlock({ id: 'v', kind: 'verse', text: 'Man is his own star,\n"Man is his own star,\n\'Man is his own star,\' he said,\n\'Mid the snow,\n  "Man is his own star."' }, { lang: 'en' }); page.className = 'page reading reader book'; page.innerHTML = '<article class="column"></article>'; page.firstChild.append(el); document.body.append(page);
  const size = parseFloat(getComputedStyle(el).fontSize), at = [...el.querySelectorAll('.line')].map((l) => { const n = l.firstChild, r = document.createRange(), i = n.data.search(/\S/); r.setStart(n, i); r.setEnd(n, i + 1); return r.getBoundingClientRect().left; });
  const by = at.map((x) => Math.round((at[0] - x) / size * 100) / 100); page.remove(); return [...by.slice(0, 4), el.textContent.slice(20, 42)];
}, [0, .34, .2, 0, '“Man is his own star,‘']);

await check('in Glossa the name over verse stands in the middle of the page', async () => {
  const { setOpening } = await import('/ui/reader/set.js'), css = Object.assign(document.createElement('link'), { rel: 'stylesheet', href: '/ui/themes/glossa/theme.css' }), page = document.createElement('section'), col = document.createElement('article'); await new Promise((r) => { css.onload = r; document.head.append(css); });
  document.documentElement.dataset.theme = 'glossa'; page.className = 'page reading reader book verse'; page.style.setProperty('--verse', '90px'); col.className = 'column'; col.style.width = '600px'; col.append(setOpening({ title: 'INFERNO' })); page.append(col); document.body.append(page);
  const g = document.createRange(); g.selectNodeContents(col.querySelector('.text-title')); const r = g.getBoundingClientRect(), c = col.getBoundingClientRect(), off = Math.abs((r.left + r.right) / 2 - (c.left + c.right) / 2); page.remove(); css.remove(); delete document.documentElement.dataset.theme; return off < 3 || off;
}, true);

await check('the date and the signature of a letter stand at its end, each once; a caption and a small picture in the middle', async () => {
  const { setBlock } = await import('/ui/reader/set.js'), book = document.createElement('div'); book.className = 'book'; book.style.width = '600px'; document.body.append(book);
  const letter = setBlock({ kind: 'letter', dateline: 'Leith', signature: 'Your friend,\nEleanor', text: 'Leith\nWords.\nYour friend,\nEleanor' }), beside = setBlock({ kind: 'letter', dateline: 'Leith', signature: 'Your friend,\nEleanor', text: 'Words.' }), quote = setBlock({ kind: 'quote', text: 'Words.', attribution: 'Eleanor' }), plate = setBlock({ kind: 'image', caption: 'The harbour', width: 40, height: 40 }); book.append(letter, beside, quote, plate);
  const at = (el) => { const r = document.createRange(); r.selectNodeContents(el); const a = r.getBoundingClientRect(), b = el.getBoundingClientRect(), left = a.left - b.left, right = b.right - a.right; return Math.abs(left - right) < 2 ? 'middle' : right < 2 ? 'end' : left < 2 ? 'start' : [left, right].join(' '); };
  const said = [letter, beside].map((x) => [...x.children].map((l) => l.textContent + ' ' + at(l))), others = [quote.querySelector('footer'), plate.querySelector('figcaption'), plate].map(at); book.remove(); return [...said, others];
}, [['Leith end', 'Words. start', 'Your friend, end', 'Eleanor end'], ['Leith end', 'Words. start', 'Your friend, end', 'Eleanor end'], ['end', 'middle', 'middle']]);

await check('words of a letter that are also its signature stay among the others, and a line after the signature moves nothing', async () => {
  const { setBlock } = await import('/ui/reader/set.js'), lines = (b) => [...setBlock({ kind: 'letter', ...b }).children].map((x) => x.className.replace('line ', '') + ': ' + x.textContent);
  return [lines({ dateline: 'Leith', signature: 'Your friend,\nEleanor', text: 'Leith\nWords.\nYour friend,\nI said, and Leith\nLeith\nYour friend,\nEleanor' }), lines({ signature: 'Eleanor', text: 'Words.\nEleanor\nDo come.' })];
}, [['dateline: Leith', 'para begins: Words.', 'para: Your friend,', 'para: I said, and Leith', 'para: Leith', 'signature: Your friend,', 'signature: Eleanor'], ['para begins: Words.', 'signature: Eleanor', 'para: Do come.']]);

await t.runner.check('in every theme only a paragraph within the text stands in, not the first one, a letter, a verse or a picture', async () => equal(await p.evaluate(async (themes) => {
  const { setBlock } = await import('/ui/reader/set.js'), root = document.documentElement, was = root.dataset.theme, book = document.createElement('div'), out = []; book.className = 'book'; document.body.append(book);
  const blocks = [{ kind: 'p', text: 'One.' }, { kind: 'p', text: 'Two.' }, { kind: 'letter', text: 'Three.\nFour.' }, { kind: 'verse', text: 'Five' }, { kind: 'quote', text: 'Six' }, { kind: 'image', caption: 'Seven' }, { kind: 'table', rows: [['8']] }].map((b) => setBlock(b)); blocks[0].classList.add('first'); book.append(...blocks);
  for (const id of themes) {
    const link = document.createElement('link'); link.rel = 'stylesheet'; link.href = '/ui/themes/' + id + '/theme.css'; const there = new Promise((ok) => { link.onload = link.onerror = ok; }); document.head.append(link); await there; root.dataset.theme = id;
    const got = blocks.map((b) => parseFloat(getComputedStyle(b).textIndent) > 0 ? 1 : 0).join(''); if (got !== '0100000') out.push(id + ' ' + got); link.remove();
  }
  if (was) root.dataset.theme = was; else delete root.dataset.theme; book.remove(); return out;
}, ALL_THEMES), [], 'stand in'));

await check('Search in a book finds a word that is printed with a hyphen, from its beginning only', async () => {
  const { pattern } = await import('/ui/reader/book.js'); const f = (q, s) => [...s.matchAll(pattern(q, { parted: true }))].map((m) => m[0]);
  return [f('today', 'To-day and today, to‑day; from day to day'), f('goodb', 'a good-bye'), f('sand', 'his-and-hers, a sandal'), f('tod', 'to-day'), f('to-day', 'to-day, today')];
}, [['To-day', 'today', 'to‑day'], ['good-b'], ['sand'], [], ['to-day']]);
await check('finding: plain typing finds curly quotes, accents, dashes and broken lines', async () => {
  const { pattern } = await import('/ui/reader/book.js'); const f = (q, s) => [...s.matchAll(pattern(q))].map((m) => m[0]);
  return [f("don't", 'I don’t'), f('cafe', 'the Café'), f('mast-head', 'the mast–head'), f('a b', 'a\nb'), f('c++ (x)', 'in C++ (x)'), pattern('   ')];
}, [['don’t'], ['Café'], ['mast–head'], ['a\nb'], ['C++ (x)'], null]);

await t.runner.check('no words of a chapter are changed, prose or verse', async () => {
  for (const c of [whale[2], dante[0]]) equal(await p.evaluate(async (blocks) => {
    const { runs } = await import('/ui/reader/offsets.js'), { setBlock } = await import('/ui/reader/set.js'), { hyphenatorFor } = await import('/ui/reader/hyphenate.js'), soften = (await hyphenatorFor('en')).soften;
    return blocks.filter((b) => { const el = setBlock(b, { soften, n: 1 }), want = b.lines ? b.lines.map((l) => l.text ?? l).join('\n') : b.text, r = runs(el); return r.length !== want.length || r.list.map((x) => x.node.data).join('').replaceAll('\u00AD', '') !== want.replaceAll('\n', ''); }).map((b) => b.id);
  }, c.blocks), [], c.id);
});

// ---- the run of chapters ----
const run = async (o = {}, set = {}, from = 2) => {
  const p = await t.page({ ...o, body: HOST });
  await p.evaluate(async ([cs, set, id]) => {
    const { makeFlow } = await import('/ui/reader/flow.js'); const by = new Map(cs.map((c) => [c.id, c]));
    window.flow = makeFlow(document.querySelector('.page-run'), { chapters: cs.map((c) => ({ id: c.id, title: c.title, chars: JSON.stringify(c.blocks).length })), load: async (id) => by.get(id), type: set, items: (P) => window.items?.(P), onPlace: (x) => { window.told = x; } });
    await document.fonts.ready; await flow.go(id); await document.fonts.ready; await new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r)));   // its own letters are here too, and the page is set in them
  }, [o.chapters || whale, set, (o.chapters || whale)[from].id]); return p;
};
const rest = (p) => p.evaluate(() => new Promise((r) => requestAnimationFrame(() => setTimeout(r, 60))));
const block = (p) => p.evaluate(() => flow.place().block);

await Promise.all([
  t.runner.check('a chapter opens with its name; the next one follows, and one far behind is let go without moving the page', async () => {
    const p = await run({}, {}, 0); ok(await p.evaluate(() => document.querySelector('.column').firstElementChild.matches('.text-head')), 'its name first');
    for (const n of [1, 2, 3]) { await p.evaluate((id) => flow.go(id), whale[n].id); await rest(p); }
    const line = () => p.evaluate(() => Math.round(flow.active.col.getBoundingClientRect().top)); await p.evaluate(() => { document.querySelector('.page-run').scrollBy(0, 200); }); await rest(p); const was = await line(); await rest(p);
    equal([await line(), await p.locator('.book').count() <= 5, await p.locator(`.book[data-text="${whale[0].id}"]`).count()], [was, true, 0], 'still');
  }),
  t.runner.check('the same words stay in place through every change of size, width, edge and way of turning', async () => {
    const p = await run(), id = whale[2].blocks[8].id; await p.evaluate(([t, b]) => flow.go(t, { block: b, top: .02 }), [whale[2].id, id]); await rest(p);
    for (const s of [{ size: 24 }, { turned: true }, { chars: 54 }, { edge: 'ragged' }, { size: 17, turned: false }]) { await p.evaluate((s) => flow.setType(s), s); await rest(p); equal(await block(p), id, JSON.stringify(s)); }
    await p.setViewportSize({ width: 700, height: 600 }); await rest(p); equal(await block(p), id, 'a small window');
  }),
  t.runner.check('what you did last stands: the page you scrolled or turned to stays when the window or a face changes in the same moment', async () => {
    const p = await run({ w: 1280, h: 800 }), b = whale[2].blocks[8].id; await p.evaluate(() => { const s = document.querySelector('.page-run'); window.size = (n) => { s.style.height = n ? `calc(100% - ${n}px)` : ''; }; window.face = () => document.fonts.dispatchEvent(new Event('loadingdone')); });
    const top = () => p.evaluate(() => document.querySelector('.page-run').scrollTop);
    const sized = async (w, h) => { await p.setViewportSize({ width: w, height: h }); await p.waitForFunction((want) => window.flow?.geo?.H === want, h); await rest(p); };
    const held = async () => { await p.evaluate(() => size(0)); await p.waitForFunction(() => window.flow?.geo?.H === document.querySelector('.page-run').clientHeight); await rest(p); await p.evaluate(([t, b]) => flow.go(t, { block: b, top: .02 }), [whale[2].id, b]); await rest(p); return top(); };
    for (const what of ['size', 'face']) for (const by of [-700, 900]) { const was = await held(); await p.evaluate(([what, by]) => { document.querySelector('.page-run').scrollTop += by; window[what](60); }, [what, by]); if (what === 'size') await p.waitForFunction(() => window.flow?.geo?.H === document.querySelector('.page-run').clientHeight); await rest(p); const now = await top(); ok(Math.abs(now - was - by) < 40, `${what}, scrolled by ${by}: ${now - was}`); }
    // Cut short by the browser it is not you who moved: the last words of a book, a window much higher and as high as before.
    const end = whale.at(-1), last = end.blocks.at(-1).id;
    const snap = () => p.evaluate(() => { const s = document.querySelector('.page-run'); return { top: s.scrollTop, sh: s.scrollHeight, ch: s.clientHeight, H: flow.geo.H, books: [...document.querySelectorAll('.book')].map((x) => [x.dataset.text, x.offsetHeight, x.querySelector('.text-head')?.getBoundingClientRect().height, x.querySelector('.text-head')?.style.marginBottom]) }; });
    await sized(1280, 500); await p.evaluate(([t, b]) => flow.go(t, { block: b, top: .02 }), [end.id, last]); await p.waitForFunction(() => document.querySelectorAll('.book').length >= 2); await rest(p); const s1 = await snap(), own = s1.top; await sized(1280, 1000); const s2 = await snap(); await sized(1280, 500); const s3 = await snap(), back = s3.top; ok(Math.abs(back - own) < 3, 'back at the same words: ' + [own, back] + ' ' + JSON.stringify({ s1, s2, s3 })); equal(await block(p), last, 'the last block stays held through clamp and resize');
    // Turned: a face makes the chapter's name a line lower, and the first words of the page stand at the foot of the one before.
    await sized(1280, 800); await p.evaluate(() => size(0)); await p.evaluate((t) => { flow.setType({ turned: true }); return flow.go(t); }, whale[2].id); await rest(p); const went = [];
    for (const d of [1, 1, -1]) { await p.evaluate((d) => flow.turn(d), d); for (let i = 0; i < 40 && (await p.evaluate(() => document.querySelector('.column').getAnimations().length)); i++) await rest(p); await p.waitForFunction(() => { const c = flow.active.col, x = c.scrollLeft; return new Promise((r) => setTimeout(() => r(c.scrollLeft === x), 60)); }); const at = await p.evaluate(() => flow.place().sheet); await p.evaluate(() => { const h = flow.active.col.querySelector('.text-title'); h.style.marginTop = h.style.marginTop ? '' : -2 * flow.geo.line + 'px'; face(); }); await rest(p); const now = await p.evaluate(() => { const q = flow.place(), el = flow.active.blocks.get(q.block)?.el, c = flow.active.col.getBoundingClientRect(); return [q.sheet, !!el && [...el.getClientRects()].some((r) => r.right > c.left + 1 && r.left < c.right - 1)]; }); went.push([at, ...now]); }
    equal(went, went.map(([at]) => [at, at, true]), 'the page you turned to stays open, and the words it tells are on it');
  }),
  t.runner.check('turned pages: two in a wide window, one in a small one, and no line cut', async () => {
    for (const [w, h, spread] of [[1920, 1080, true], [1280, 800, true], [700, 500, false]]) {
      const p = await run({ w, h }, { turned: true }); const r = await p.evaluate(async () => { const out = []; for (let i = 0; i < flow.active.sheets; i++) { const c = flow.active.col.getBoundingClientRect(); out.push([...flow.active.col.querySelectorAll('.blk')].flatMap((b) => [...b.getClientRects()]).filter((q) => q.left >= c.left - 1 && q.left < c.right && (q.bottom > c.bottom + 2 || q.right > c.right + 2)).length); await flow.turn(1); } return [flow.active.id, flow.geo.spread, out.reduce((a, b) => a + b, 0)]; });
      equal(r, [whale[3].id, spread, 0], w + ' wide'); await p.close();
    }
  }),
  t.runner.check('a small window: the text takes the middle at its full width, scrolled and turned', async () => {
    for (const w of [700, 900]) for (const turned of [false, true]) { const p = await run({ w, h: 800 }, { turned }); const [l, r, m] = await p.evaluate(() => { const c = flow.active.col.getBoundingClientRect(); return [c.left, innerWidth - c.right, c.width - flow.geo.measure]; }); ok(Math.abs(m) < 2 && Math.abs(l - r) < 20, [w, turned, l, r, m].join(' ')); await p.close(); }
  }),
  t.runner.check('pages that slide: the place told is the page arrived at, and going elsewhere ends the slide', async () => {
    const p = await run({ reduced: false }, { turned: true }), id = whale[2].id, there = async () => {  // when the page has stood still for a while, and its place has been told; a busy computer may take long over a frame
      const look = () => p.evaluate(() => { const x = flow.place(), step = (flow.geo.spread ? 2 : 1) * (flow.geo.measure + flow.geo.fold); return [told.block, told.sheet, x.block, x.sheet, Math.round(flow.active.col.scrollLeft / step) + 1]; });
      await p.waitForTimeout(300); let was = await look(); for (let i = 0; i < 150; i++) { await p.waitForTimeout(100); const now = await look(); if (now[0] === now[2] && now[1] === now[3] && '' + now === '' + was) return now; was = now; } return was;
    };
    await p.evaluate(() => flow.turn(1)); let r = await there(); ok(r[0] && r[0] === r[2] && r[1] === 2 && r[4] === 2, 'after a turn: ' + r);
    await p.evaluate(async ([id, b]) => { flow.turn(1); await new Promise((r) => setTimeout(r, 40)); await flow.go(id, { block: b }); }, [id, whale[2].blocks[25].id]); r = await there(); ok(r[0] === whale[2].blocks[25].id && r[1] === r[4] && r[1] > 5, 'gone elsewhere meanwhile: ' + r);
    await p.evaluate(async (b) => { flow.turn(-1); await new Promise((r) => setTimeout(r, 40)); flow.reveal(flow.active, flow.active.blocks.get(b).el); }, whale[2].blocks[2].id); r = await there(); ok(r[1] === r[4] && r[1] < 4, 'shown elsewhere meanwhile: ' + r);
  }),
  t.runner.check('a chapter written from right to left turns the other way', async () => {
    const far = { id: 'x-9', title: 'שיר', lang: 'he', dir: 'rtl', blocks: Array.from({ length: 30 }, (_, i) => ({ id: 'x-9:' + i, kind: 'p', text: 'שלום עולם '.repeat(60) })) }, p = await run({ chapters: [far] }, { turned: true }, 0);
    await p.evaluate(async () => { await document.fonts.ready; await flow.turn(1); await flow.turn(1); }); await rest(p); const r = await p.evaluate(() => [flow.place().sheet, flow.active.col.scrollLeft < -100, flow.place().block !== null]); equal(r, [3, true, true], 'third page');
    equal(await p.evaluate(async () => { await flow.turn(1); document.fonts.dispatchEvent(new Event('loadingdone')); return flow.place().sheet; }), 4, 'a letter that comes as the page rests'); await p.evaluate(() => flow.turn(-1)); await rest(p);
    equal(await p.evaluate(() => { const l = [...flow.active.blocks.values()].at(-1).el; flow.reveal(flow.active, l); const s = flow.place().sheet; document.fonts.dispatchEvent(new Event('loadingdone')); return [s > 3, flow.place().sheet === s]; }), [true, true], 'and as something is shown'); await p.evaluate(() => { flow.turn(-1); }); await rest(p);
    const b = await block(p); await p.evaluate(async (b) => { await flow.go('x-9'); await flow.go('x-9', { block: b, at: flow.place().at }); }, b); ok(await p.evaluate(() => flow.place().sheet >= 2), 'gone back to');
  }),
  t.runner.check('a paragraph the book names as French is broken as French is, in an English chapter and after a mark is made in it; a footnote whose mark has gone does no harm', async () => {
    const FR = 'L’homme s’entretenait aujourd’hui d’appartements. Et puis', c = { id: 'x-7', title: 'Two tongues', lang: 'en', blocks: [{ id: 'x-7:0', kind: 'p', text: 'The first line of a chapter is left whole.' }, { id: 'x-7:1', kind: 'p', text: FR, lang: 'FR' }, { id: 'x-7:2', kind: 'p', text: FR }, { id: 'x-7:3', kind: 'p', text: 'An extraordinary consideration there, said again.', refs: [{ id: 'n1', at: 10, mark: '1' }] }], footnotes: [{ id: 'n1', mark: '1', block: 'x-7:3', paragraphs: ['A note.'] }] };
    const p = await run({ chapters: [c] }, {}, 0), set = (n) => p.evaluate((n) => { const e = flow.active.blocks.get('x-7:' + n).el.cloneNode(true); e.querySelectorAll('[data-x]').forEach((x) => x.remove()); return e.textContent.replaceAll('\u00AD', '-'); }, n), french = 'L’homme s’en-tre-te-nait au-jour-d’hui d’ap-par-te-ments. Et puis';
    equal(await set(1), french, 'French'); ok(await set(2) !== french, 'not named: as the page is'); ok((await set(3)).includes('ex-tra-or-di-nary'), 'English: ' + await set(3));
    await p.evaluate(() => flow.replaceBlock(flow.active, 'x-7:1')); equal(await set(1), french, 'set again');
    equal(await p.evaluate(() => { const P = flow.active, b = P.blocks.get('x-7:3'); b.b = { ...b.b, refs: [] }; flow.replaceBlock(P, 'x-7:3'); flow.replaceBlock(P, 'x-7:3'); flow.settle(P); return [P.items.right.length, P.items.right[0].anchor, P.col.querySelectorAll('.fnref').length]; }), [1, null, 0], 'a mark that has gone');
  }),
  t.runner.check('a scan whose words turn out to run from the right turns from the right at once, at the words you are at, as when it is opened again', async () => {
    const words = (n) => ({ id: 'x-8:' + n, kind: 'p', n: n + 1, text: ('שלום עולם ' + n + ' ').repeat(60) }), was = { id: 'x-8', title: 'Scan', lang: 'en', dir: null, blocks: Array.from({ length: 30 }, (_, i) => words(i)) }, now = { ...was, dir: 'rtl', blocks: [...was.blocks, words(30)] };
    for (const [w, h] of [[1280, 800], [1920, 1080]]) {
      const p = await run({ w, h, chapters: [was] }, { turned: true }, 0), look = (p) => p.evaluate(() => { const P = flow.active, c = P.col.getBoundingClientRect(), b = [...P.blocks.values()].map((x) => [x.b.id, [...x.el.getClientRects()].filter((r) => r.right > c.left + 1 && r.left < c.right - 1).map((r) => [r.left, r.top].map(Math.round))]).filter((x) => x[1].length), s = getComputedStyle(P.col.querySelector('.text-head')); return { rtl: flow.rtl, sheet: flow.place().sheet, sheets: P.sheets, dir: P.page.dir, title: s.direction, b }; });
      await p.evaluate(async () => { await flow.turn(1); await flow.turn(1); }); await rest(p); const before = await look(p); equal([before.rtl, before.sheet], [false, 3], 'before');
      await p.evaluate((c) => flow.updateChapter(flow.active, c), now); await rest(p); const after = await look(p);
      equal([after.rtl, after.dir, after.title, after.sheet, after.b.map((x) => x[0])], [true, 'rtl', 'ltr', 3, before.b.map((x) => x[0])], 'after ' + w);
      const q = await run({ w, h, chapters: [now] }, { turned: true }, 0); await q.evaluate(async () => { await flow.turn(1); await flow.turn(1); }); await rest(q); equal(after, await look(q), 'as opened again ' + w);
      equal(await p.evaluate(async () => { await flow.turn(1); return [flow.place().sheet, flow.active.col.scrollLeft < -100]; }), [4, true], 'the next page lies to the left');
    }
    // While the page still slides, and while you scroll.
    const p = await run({ reduced: false, chapters: [was] }, { turned: true }, 0); await p.evaluate(async (c) => { await flow.turn(1); await flow.turn(1); flow.updateChapter(flow.active, c); }, now); await rest(p); equal(await p.evaluate(() => [flow.place().sheet, flow.active.col.scrollLeft < -100, flow.active.sheets > 3]), [3, true, true], 'as it slides');
    await p.evaluate(async (c) => { flow.setType({ turned: false }); flow.updateChapter(flow.active, c); await flow.go('x-8', { block: 'x-8:9' }); }, was); await rest(p); const top = () => p.evaluate(() => Math.round(flow.active.blocks.get('x-8:9').el.getBoundingClientRect().top)), stood = await top(); await p.evaluate((c) => flow.updateChapter(flow.active, c), now); await rest(p); ok(Math.abs(await top() - stood) <= 2, 'scrolled: ' + stood + ', ' + await top());
  }),
  t.runner.check('margins: beside the line, never over each other; many fold and keep their first words; under the line when narrow', async () => {
    const q = await run({}, {}, 0);
    await q.evaluate(async (id) => {
      window.items = (P) => { if (P.id !== id) return; const b = [...P.blocks.values()]; for (let i = 0; i < 9; i++) { const el = document.createElement('div'); el.className = 'gloss mk-agent'; el.innerHTML = '<div class="who">Agent</div><div class="gx">' + 'Words said about this line of the page. '.repeat(5) + '</div><div class="gf">asked</div>'; flow.add(P, 'left', { el, anchor: b[Math.floor(i / 3)].el, block: b[Math.floor(i / 3)].b.id, agent: 'claude', kind: 'agent' }); } };
      await flow.go(id);
    }, whale[4].id); await rest(q);
    const r = await q.evaluate(() => { const P = flow.active, e = [...P.left.children].map((x) => x.getBoundingClientRect()).sort((a, b) => a.top - b.top); return [e.length, e.every((x, i) => !i || x.top >= e[i - 1].bottom), e.every((x) => x.right < P.col.getBoundingClientRect().left), [...P.left.querySelectorAll('.folded')].every((x) => x.querySelector('.gx').offsetHeight > 10)]; }); equal(r, [9, true, true, true], 'nine');
    await q.evaluate(() => flow.setType({ turned: true })); await q.setViewportSize({ width: 1280, height: 480 }); await rest(q);
    await q.evaluate(async () => { const x = flow.active.blocks.values().next().value; for (let i = 0; i < 6; i++) { const el = flow.active.left.firstElementChild.cloneNode(true); flow.add(flow.active, 'left', { el, anchor: x.el, block: x.b.id, kind: 'agent' }); } await flow.go(flow.active.id); });
    equal(await q.evaluate(() => { const m = flow.active.left, e = [...m.children].filter((x) => x.checkVisibility()).map((x) => x.getBoundingClientRect()).sort((a, b) => a.top - b.top); return [e.length > 7, e.every((x, i) => !i || x.top >= e[i - 1].bottom), m.scrollHeight > m.clientHeight && getComputedStyle(m).overflowY === 'auto', Math.abs(e[0].top - m.getBoundingClientRect().top) < 1]; }), [true, true, true, true], 'more than a small page holds');
    await q.evaluate(() => flow.setType({ turned: false })); await q.setViewportSize({ width: 640, height: 800 }); await rest(q); equal(await q.evaluate(() => [...document.querySelectorAll('.gloss')].every((x) => x.classList.contains('under') && x.closest('.column') && !x.classList.contains('folded'))), true, 'under, and all of it');
    await q.evaluate(() => flow.setType({ turned: true })); await rest(q); equal(await q.evaluate(async () => { const id = flow.active.id; await flow.go(flow.near(id, 1)); await flow.turn(-1); return [flow.active.id === id, flow.place().sheet === flow.active.sheets]; }), [true, true], 'back to the last page of the chapter before');
  }),
  t.runner.check('the first page of a chapter ends on the line of the page facing it, there is more room under a page than over it, and a long verse is not broken', async () => {
    const id = dante[0].id, q = await run({ w: 1920, h: 1080, chapters: dante }, { turned: true }, 0); await rest(q);
    const look = () => q.evaluate(() => { const P = flow.active, col = P.col.getBoundingClientRect(), mid = (col.left + col.right) / 2, r = document.createRange(), ends = [0, 0]; let head = 1e9; for (const el of P.col.children) { r.selectNodeContents(el); for (const x of r.getClientRects()) if (x.width && x.left < col.right && x.left >= col.left - 9) { const i = x.left < mid ? 0 : 1; ends[i] = Math.max(ends[i], x.bottom); if (i) head = Math.min(head, x.top); } }
      return { ends: ends.map(Math.round), head: Math.round(head), foot: Math.round(P.page.getBoundingClientRect().bottom - Math.max(...ends)), broken: [...P.col.querySelectorAll('.stanza .line')].filter((l) => { const s = getComputedStyle(l); return l.getBoundingClientRect().height > parseFloat(s.lineHeight) * 1.5; }).length, sink: P.page.style.getPropertyValue('--sink') }; });
    const is = await look(); ok(Math.abs(is.ends[0] - is.ends[1]) < 4, 'level: ' + JSON.stringify(is)); equal(is.broken, 0, 'no verse is broken'); ok(is.foot > is.head, 'the foot: ' + JSON.stringify(is));
    let sunk = 0; for (const below of [30, 38, 42, 45, 60, 75]) { await q.addStyleTag({ content: `.book .text-head { margin-bottom: ${below}px !important; }` }); await q.evaluate(() => flow.setType({ size: 20 })); await rest(q); const now = await look(); ok(!now.sink || Math.abs(now.ends[0] - now.ends[1]) < 4, below + ' under the title: ' + JSON.stringify(now)); sunk += !!now.sink; } ok(sunk, 'and some of them are lowered');
    await q.evaluate(() => { const el = flow.active.col.querySelector('.stanza'); el.remove(); flow.setType({ size: 21 }); }); await rest(q); await q.evaluate(() => flow.setType({ turned: false })); await rest(q); equal((await look()).sink, '', 'where the text scrolls the title stands where it did');
  }),
  t.runner.check('after a motto the text begins with its first paragraph; without one, or in a poem, it begins where it did', async () => {
    const say = 'The whale went slowly by the ship, and nobody on the deck said a word about it until the evening came. '.repeat(4), p = (text) => ({ kind: 'p', text }), v = (text) => ({ kind: 'verse', text, lines: text.split('\n') }), chapter = (id, ...blocks) => ({ id, title: 'One', blocks: blocks.map((b, i) => ({ id: id + ':' + (i + 1), ...b })) });
    const all = [chapter('m-1', p('Know yourself.'), v('A line of verse\nand another'), p(say), p(say)), chapter('m-2', p(say), p(say)), chapter('m-3', v('A line of verse\nand another'), v('A third line\nand a fourth')), chapter('m-4', p('Know yourself.'), p('He did not.'), p(say))];
    const q = await run({ chapters: all }, {}, 0), out = []; for (const c of all) { await q.evaluate((id) => flow.go(id), c.id); await rest(q); out.push(await q.evaluate(() => [...flow.active.col.querySelectorAll('.first')].map((e) => e.dataset.block))); } equal(out, [['m-1:3'], ['m-2:1'], ['m-3:1'], ['m-4:1']], 'where each begins');
  }),
  t.runner.check('on a spread the book’s notes stand beside their own page, in order and never over each other; only what folding shortens is folded', async () => {
    const words = 'The whale went slowly by the ship, and nobody on the deck said a word about it until the evening came. ', at = 9, notes = [], blocks = Array.from({ length: 16 }, (_, i) => { const id = 'n-1:' + (i + 1); notes.push({ id: 'f' + i, at: id, text: i === 9 ? words.repeat(6) : i % 2 ? words : 'See the chapter before.' }); return { id, kind: 'p', text: words.repeat(3), refs: [{ at, id: 'f' + i, mark: String(i + 1) }] }; });
    const q = await run({ w: 1920, h: 1080, chapters: [{ id: 'n-1', title: 'Of Notes', blocks, footnotes: notes }] }, { turned: true }, 0); await rest(q);
    const look = () => q.evaluate(() => { const P = flow.active, box = (e) => e.getBoundingClientRect(), col = box(P.col), mid = (col.left + col.right) / 2, out = { wrong: [], over: [], cut: [], n: [0, 0] };
      for (const [i, side] of [P.left, P.right].entries()) { const seen = [...side.querySelectorAll('.fnote')].filter((e) => e.checkVisibility()).sort((a, b) => box(a).top - box(b).top); out.n[i] = seen.length;
        seen.forEach((e, k) => { const no = e.dataset.note, ref = box(P.col.querySelector(`.fnref[data-note="${no}"]`)); if (flow.geo.spread ? (ref.left < mid) !== !i : !i) out.wrong.push(no); if (k && (box(e).top < box(seen[k - 1]).bottom || +no.slice(1) < +seen[k - 1].dataset.note.slice(1))) out.over.push(no); if (e.classList.contains('folded') && (e.scrollHeight <= e.clientHeight + 1 || Math.abs(e.clientHeight / parseFloat(getComputedStyle(e).lineHeight) % 1 - .5) < .45)) out.cut.push(no); }); }
      return out; });
    const two = await look(); ok(two.n[0] > 2 && two.n[1] > 2, 'notes on both pages: ' + two.n); equal([two.wrong, two.over, two.cut], [[], [], []], 'two pages');
    equal(await q.evaluate(async (fnCount) => {
      const P = flow.active, col = P.col.getBoundingClientRect(), mid = (col.left + col.right) / 2, added = [];
      for (const n of [1, 2, 4]) { const b = P.blocks.get('n-1:' + n), el = document.createElement('div'); el.className = 'gloss mk-agent'; el.innerHTML = '<div class="who">Agent</div><div class="gx">Words said about this line of the page.</div>'; added.push([b.el, el]); flow.add(P, 'left', { el, anchor: b.el, block: b.b.id, agent: 'claude', kind: 'agent' }); }
      flow.settle(P);
      const sides = [P.left, P.right].map((m) => [...m.children].filter((x) => x.checkVisibility()).map((x) => x.getBoundingClientRect()).sort((a, b) => a.top - b.top));
      return [sides[0].length + sides[1].length === fnCount + 3, added.every(([b, el]) => (b.getBoundingClientRect().left < mid) === (el.parentNode === P.left)), sides.every((e) => e.every((x, i) => !i || x.top >= e[i - 1].bottom))];
    }, two.n[0] + two.n[1]), [true, true, true], 'with an agent’s words between them'); await q.evaluate(() => flow.turn(1)); await rest(q); const next = await look(); equal([next.wrong, next.over, next.cut], [[], [], []], 'the next two');
    await q.evaluate(() => flow.setType({ turned: false })); await rest(q); const one = await look(); equal([one.n[0], one.wrong, one.over, one.cut], [0, [], [], []], 'scrolled, all on their side again');
  }),
  t.runner.check('a long footnote is whole where the margin has room for it, and says as much as fits where it has not', async () => {
    const words = 'The whale went slowly by the ship, and nobody on the deck said a word about it until the evening came. ', page = (n, at, more = []) => [{ id: 'n-1', title: 'Of Notes', blocks: Array.from({ length: 12 }, (_, i) => ({ id: 'n-1:' + (i + 1), kind: 'p', text: words.repeat(4), refs: i === at ? [{ at: 9, id: 'f1', mark: '1' }] : more.includes(i) ? [{ at: 9, id: 'g' + i, mark: String(i) }] : [] })), footnotes: [{ id: 'f1', at: 'n-1:' + (at + 1), text: words.repeat(n) }, ...more.map((i) => ({ id: 'g' + i, at: 'n-1:' + (i + 1), text: 'See the chapter before.' }))] }];
    const look = (q) => q.evaluate(() => { const e = document.querySelector('.fnote[data-note="f1"]'), r = e.getBoundingClientRect(); return { folded: e.classList.contains('folded'), lines: Math.round(e.clientHeight / parseFloat(getComputedStyle(e).lineHeight)), foot: Math.round(r.bottom), ends: [...document.querySelectorAll('.fnote')].filter((x) => x !== e && x.checkVisibility()).every((x) => x.getBoundingClientRect().top >= r.bottom || x.getBoundingClientRect().bottom <= r.top) }; });
    let q = await run({ w: 1920, h: 1080, chapters: page(7, 1) }, { turned: true }, 0); await rest(q); let is = await look(q); ok(!is.folded && is.lines > 12 && is.foot < 1080, 'all of it: ' + JSON.stringify(is));
    q = await run({ w: 1920, h: 1080, chapters: page(30, 1) }, { turned: true }, 0); await rest(q); is = await look(q); ok(is.folded && is.lines > 12 && is.foot < 1080, 'longer than the page: ' + JSON.stringify(is)); equal(await q.evaluate(() => getComputedStyle(document.querySelector('.fnote')).cursor), 'pointer', 'it can be pressed');
    const seen = () => q.evaluate(() => document.querySelector('.fnote').checkVisibility()); await q.evaluate(() => flow.turn(1)); await rest(q); equal(await seen(), false, 'gone with its page'); await q.evaluate(() => flow.turn(-1)); await rest(q); equal(await seen(), true, 'and back with it');
    await q.click('.fnote.folded'); await rest(q); equal((await look(q)).folded, false, 'and all of it when you ask');
    const many = Array.from({ length: 24 }, (_, i) => ({ id: 'g' + i, at: 'n-1:' + (Math.floor(i / 2) + 1), text: words.repeat(7) })), full = [{ id: 'n-1', title: 'Of Notes', footnotes: many, blocks: Array.from({ length: 12 }, (_, i) => ({ id: 'n-1:' + (i + 1), kind: 'p', text: words.repeat(3), refs: [0, 1].map((k) => ({ at: 9 + 20 * k, id: 'g' + (2 * i + k), mark: String(2 * i + k + 1) })) })) }];
    q = await run({ w: 1280, h: 480, chapters: full }, { turned: true }, 0); await rest(q); await q.evaluate(() => { for (const x of flow.active.items.right) x.open = true; flow.settle(flow.active); });
    const brim = () => q.evaluate(() => { const m = flow.active.right; return [m.classList.contains('brim'), m.scrollTop]; }); await q.evaluate(() => { flow.active.right.scrollTop = 90; }); equal(await brim(), [true, 90], 'more than the page holds'); await q.evaluate(() => { flow.settle(flow.active); }); equal(await brim(), [true, 90], 'read on where you are'); await q.evaluate(() => flow.turn(1)); await rest(q); equal(await brim(), [true, 0], 'the next page begins with its first');
    q = await run({ w: 1920, h: 1080, chapters: page(30, 1, [2, 3]) }, { turned: false }, 0); await rest(q); is = await look(q); ok(is.folded && is.lines >= 5 && is.ends, 'scrolled, as far as the next one: ' + JSON.stringify(is));
  }),
  t.runner.check('a paragraph is set as a whole: its lines are fuller and fewer words are divided, and not a letter or a place of it is another', async () => {
    const q = await run({ w: 1920, h: 1080 }, { turned: true }); await rest(q);
    const look = () => q.evaluate(async () => {
      const { rangeOf } = await import('/ui/reader/offsets.js'), clean = (s) => s.replaceAll('\u00AD', ''), out = { holes: 0, ties: 0, lines: 0, wrong: [], held: 0, places: 0 };
      for (const { el } of flow.active.blocks.values()) {
        if (!el.matches('p.blk')) continue; const T = el._text, n = T.length, em = parseFloat(getComputedStyle(el).fontSize); out.held += el.textContent.split('\u00A0').length - T.split('\u00A0').length; out.places += el.textContent.split('\u00AD').length;
        for (const at of [0, n >> 1, n - 12]) if (at >= 0 && clean(rangeOf(el, at, at + 10).toString()).replaceAll('\u00A0', ' ') !== T.slice(at, at + 10).replaceAll('\u00A0', ' ')) out.wrong.push(T.slice(at, at + 10));
        if (el.classList.contains('first')) continue; const lines = [], walk = document.createTreeWalker(el, NodeFilter.SHOW_TEXT), r = document.createRange();
        for (let x; (x = walk.nextNode());) if (!x.parentElement.closest('[data-x]')) for (const m of x.data.matchAll(/[^\s\u00AD]+\u00AD?/g)) { r.setStart(x, m.index); r.setEnd(x, m.index + m[0].length); const c = [...r.getClientRects()].at(-1), a = lines.at(-1); if (a && c.left > a.x && Math.abs(c.top - a.y) < em / 2) { const gap = c.left - a.x; if (gap > em * .1) a.gaps.push(gap); a.x = c.right; a.tie = m[0].endsWith('\u00AD'); } else lines.push({ y: c.top, x: c.right, gaps: [], tie: m[0].endsWith('\u00AD') }); }
        for (const l of lines.slice(0, -1)) { out.lines++; out.ties += l.tie; if (l.gaps.sort((a, b) => a - b)[l.gaps.length >> 1] > em * .5) out.holes++; }
      }
      return out; });
    const whole = await look(); await q.evaluate(() => { for (const { el } of flow.active.blocks.values()) { for (const g of el._held || []) if (g.shy) g.node.insertData(g.at, '\u00AD'); else g.node.replaceData(g.at, 1, ' '); el._held = null; } }); const plain = await look();
    ok(whole.held > 20 && !plain.held && whole.lines > 150, 'spaces that hold: ' + JSON.stringify([whole, plain])); equal([whole.wrong, plain.wrong], [[], []], 'every place where it was'); ok(whole.holes * 2 <= plain.holes && whole.ties <= plain.ties, 'fuller: ' + JSON.stringify([whole, plain]));
    await q.evaluate(() => { flow.setType({ size: 21 }); }); await rest(q); ok((await look()).held > 20, 'in another size'); await q.evaluate(() => { flow.setType({ edge: 'ragged' }); }); await q.evaluate(() => flow.setType({ turned: false })); await rest(q); const free = await look(); await q.evaluate(() => flow.setType({ edge: 'even' })); await rest(q); const led = await q.evaluate(() => [...flow.active.col.querySelectorAll('p.blk')].reduce((n, el) => n + (el._held || []).filter((g) => g.shy).length, 0)); equal([free.held, free.places], [0, (await look()).places + led], 'with a ragged edge as the book has it');
    await q.evaluate((id) => { flow.setType({ edge: 'even', turned: true, size: 20 }); return flow.go(id); }, whale[5].id); await rest(q); const one = await q.evaluate(() => { const el = flow.active.col.querySelector('p.first.drop'); return [Array.isArray(el._held) && el._ends?.length > 0, [...el.querySelectorAll('.led')].map((x) => x.textContent).join('|'), el.textContent.includes('\u00AD')]; }); ok(one[0] && one[1] && one[2], 'the opening paragraph too, with a few words in small capitals: ' + one);
    await q.evaluate(() => { const el = flow.active.col.querySelector('p.first.drop'); flow.replaceBlock(flow.active, el.dataset.block); }); equal(await q.evaluate(() => { const el = flow.active.col.querySelector('p.first.drop'); return [Array.isArray(el._held) && el._ends?.length > 0, [...el.querySelectorAll('.led')].map((x) => x.textContent).join('|'), el.textContent.includes('\u00AD')]; }), one, 'also when it is marked');
  }),
  t.runner.check('every line ends where it was chosen to end, or the paragraph is chosen again or left to the browser; a paragraph with breaks of its own spoils no other', async () => {
    const q = await run({ w: 1920, h: 1080 }, { turned: true }); await rest(q);
    const got = await q.evaluate(async () => {
      const { makeLines } = await import('/ui/reader/lines.js'), { rangeOf, offsetAt } = await import('/ui/reader/offsets.js'), L = makeLines(), real = Range.prototype.getClientRects, col = flow.active.col, els = [...flow.active.blocks.values()].map((b) => b.el).filter((el) => el.matches('p.blk:not(.first)') && el._held);
      // Words set apart, every other one: a line may end before the first letter of them, or behind the last.
      for (const el of els) { L.free([el]); for (const n of [...el.childNodes]) if (n.nodeType === 3) for (let x = n; x.data.length > 60;) { const m = /^\s?\S+ /.exec(x.data); if (!m) break; const w = x.splitText(m[0].length), e = document.createElement('em'), end = w.data.search(/ |$/); x = w.splitText(end); w.replaceWith(e); e.append(w); } }
      const top = (el, at) => at < 0 || at >= el._text.length ? null : [...rangeOf(el, at, at + 1).getClientRects()].at(-1)?.top, out = { all: els.length, led: 0, off: [] };
      const look = (why) => els.forEach((el, i) => { if (!el._held) return; out.led++; el._ends.forEach(([n, at, skip], k) => { const o = offsetAt(el, n, at), a = top(el, o - 1), b = top(el, o + skip); if (a != null && b != null && Math.abs(a - b) < 4) out.off.push([why, i, k]); }); });
      for (let nth = 23; nth < 60; nth += 2) {   // one word in so many is nine points wider than it says
        Range.prototype.getClientRects = function () {
          const all = [...real.call(this)], node = this.commonAncestorContainer, box = node.parentElement?.closest('[data-x]'); if (!box) return all; const y = box.getBoundingClientRect().top, list = node.data.split('\n');
          return all.map((x) => { const i = Math.floor((x.top + x.height / 2 - y) / 80); return { top: x.top, height: x.height, width: x.width - (i % nth || !/\p{L}{4}/u.test(list[i]) ? 0 : 9) }; });
        };
        L.set(col, els, 'one in ' + nth); Range.prototype.getClientRects = real; look(nth); L.free(els);
      }
      const lines = () => els.map((el) => el._held && el._ends.map(([, at]) => at).join()); L.set(col, els, 'by itself'); const own = lines(); L.free(els);
      const odd = els[0].cloneNode(true); odd.append('and then\n\n', 'a verse\nof two lines and more'); col.prepend(odd); L.set(col, [odd, ...els], 'beside one with breaks'); out.same = String(lines()) === String(own); out.odd = !!odd._held; L.free(els); odd.remove();
      return out; });
    ok(got.all > 20 && got.led > 200, 'lines were led: ' + JSON.stringify(got)); equal([got.off, got.same, got.odd], [[], true, false], 'as chosen');
  }),
  t.runner.check('a paragraph folded to a line keeps every letter through other sizes, and is set like the others when it is opened', async () => {
    const q = await run({ w: 1280, h: 800 }, { turned: false }); await rest(q);
    const said = (type) => q.evaluate(async (type) => { if (type) { flow.setType(type); await new Promise((r) => setTimeout(r, 60)); } const all = [...flow.active.blocks.values()].map((b) => b.el).filter((el) => el.matches('p.blk')); return { words: all.map((el) => el.textContent.replaceAll('\u00AD', '').replaceAll('\u00A0', ' ')), raw: all.map((el) => el.textContent), held: all.map((el) => el._held?.length ?? -1), first: all[0].style.getPropertyValue('--open-by') }; }, type);
    const shut = (on) => q.evaluate((on) => { [...flow.active.blocks.values()].map((b) => b.el).filter((el) => el.matches('p.blk')).forEach((el, i) => { if (i % 3 === 2) return; el.classList.toggle('shut', on); el.style.fontSize = el.style.lineHeight = on ? '0' : ''; }); }, on);
    const as = await said({ size: 20, chars: 64 }), bigger = await said({ size: 22, chars: 52 }); equal((await said({ size: 20, chars: 64 })).raw, as.raw, 'the same as before'); ok(as.held.filter((n) => n > 0).length > 5, 'lines were led');
    await shut(true); equal((await said({ size: 20, chars: 64 })).raw, as.raw, 'nothing moves for being folded'); const then = await said({ size: 22, chars: 52 }); equal(then.words, as.words, 'every letter is there'); ok(then.raw.some((s, i) => s !== as.raw[i]) && then.raw.every((s, i) => i % 3 === 2 || s === as.raw[i]), 'the folded ones wait');
    await shut(false); await q.evaluate(() => flow.unfold(flow.active)); equal([(await said()).raw, (await said()).first], [bigger.raw, bigger.first], 'set like the others'); equal((await said({ size: 20, chars: 64 })).raw, as.raw, 'and back');
  }),
  t.runner.check('words that are marked while their paragraph is set again, and no longer marked when it is set once more, change nothing in it', async () => {
    const q = await run({ w: 900, h: 580 }, { turned: true }); await rest(q);
    const raw = () => q.evaluate(() => [...flow.active.blocks.values()].filter((b) => b.el.matches('p.blk')).map((b) => b.el.textContent)), size = async (type) => { await q.evaluate((t) => flow.setType(t), type); await rest(q); };
    const mark = () => q.evaluate(() => { const all = [...flow.active.blocks.values()].map((b) => b.el).filter((el) => el.matches('p.blk')); let n = 0; const cut = flow.active.kept.filter((k) => k.to > 60).map((k) => k.el); for (const el of all) { const g = (el._held || []).filter((g) => g.node === el._held[0].node && g.at > 60).at(-1), node = g?.node || (cut.includes(el) && [...el.childNodes].find((x) => x.nodeType === 3 && x.length > 60)); if (!node) continue; if (cut.includes(el)) window.cuts = (window.cuts || 0) + 1; const r = document.createRange(); r.setStart(node, 20); r.setEnd(node, 50); r.surroundContents(Object.assign(document.createElement('span'), { className: 'asked' })); n++; } return n; }), unmark = () => q.evaluate(() => { for (const m of document.querySelectorAll('.asked')) { const p = m.parentNode; m.replaceWith(...m.childNodes); p.normalize(); } });
    // Scrolled and with a ragged edge all of it is as the book has it.
    const as = { turned: false, edge: 'ragged' }, set = { turned: true, edge: 'even' }; let cuts = 0;
    for (const n of [18, 19, 20, 22]) {
      await size({ ...set, size: n }); const wide = await raw(); await size(as); const own = await raw(); ok(wide.join() !== own.join() && !/\u00A0/.test(own.join()), 'lines were led'); await size(set); equal(await raw(), wide, 'and are again');
      ok(await mark() > 3, 'some are marked'); cuts += await q.evaluate(() => window.cuts || 0); await size(as); equal(await raw(), own, 'given back while marked'); await size(set); await unmark(); await size(as); equal(await raw(), own, 'given back when no longer marked'); await size(set); equal(await raw(), wide, 'the same lines as before');
    }
    ok(cuts > 0, 'one of them went over the turn whole');
  }),
  t.runner.check('a page that begins in the middle of a long word is open again when the text was made larger and smaller', async () => {
    const words = 'incomprehensibilities notwithstanding counterrevolutionaries misunderstandings characteristically ', q = await run({ w: 1280, h: 700, chapters: [{ id: 'n-1', title: 'Of Words', blocks: Array.from({ length: 14 }, (_, i) => ({ id: 'n-1:' + (i + 1), kind: 'p', text: words.repeat(8 + i % 3) })) }] }, { turned: true }, 0); await rest(q);
    const r = await q.evaluate(async () => { const out = { moved: [], broken: 0 }, still = () => new Promise((r) => requestAnimationFrame(() => setTimeout(r, 30))); for (const size of [20, 21, 22]) { flow.setType({ size }); await still(); for (let s = 2; s <= Math.min(9, flow.place().sheets); s++) {
      await flow.go('n-1'); for (let i = 1; i < s; i++) flow.turn(1); for (let i = 0; i < 90 && flow.place().sheet !== s; i++) await still(); const a = flow.place(), text = flow.active.blocks.get(a.block)?.el._text || ''; if (/\p{L}{2}$/u.test(text.slice(0, a.at)) && /^\p{L}/u.test(text.slice(a.at))) out.broken++;
      for (const x of [size + 1, size]) { flow.setType({ size: x }); await still(); } if (flow.place().sheet !== s) out.moved.push([size, s, flow.place().sheet]); } } return out; });
    equal(r.moved, [], 'pages that were left'); ok(r.broken > 2, 'some begin in the middle of a word: ' + r.broken);
  }),
  t.runner.check('a chapter that stands ready is set again with the open one', async () => {
    const q = await run({}, {}, 0); await q.evaluate(async ([a, b]) => { window.items = (P) => { const el = document.createElement('div'); el.className = 'note'; el.textContent = 'Mine'; const x = P.blocks.values().next().value; flow.add(P, 'right', { el, anchor: x.el, block: x.b.id, kind: 'yours', id: 'n' + P.id }); }; await flow.go(a); }, [whale[4].id]); await rest(q);
    await q.setViewportSize({ width: 640, height: 800 }); await rest(q); equal(await q.evaluate(() => [...document.querySelectorAll('.book')].map((x) => !!x.querySelector('.note.under')?.offsetHeight)), [true, true, true], 'every chapter on the page');
  }),
  t.runner.check('odd chapters: none of these breaks the page', async () => {
    const odd = [{ id: 'x-1', title: '', blocks: [] }, { id: 'x-2', title: 'Of Whales in Paint; in Teeth; in Wood; in Sheet-Iron; in Stone; in Mountains; in Stars', blocks: [{ id: 'x-2:1', kind: 'p', text: '' }, { id: 'x-2:2', kind: 'nothing-known', text: 'Still words.' }, { id: 'x-2:3', kind: 'p', text: 'W'.repeat(400) }] }, { id: 'x-3', title: 'שיר', lang: 'he', dir: 'rtl', blocks: [{ id: 'x-3:1', kind: 'p', text: 'שלום '.repeat(80) }], footnotes: [{ id: 'gone', text: 'A note nobody points at.' }] }];
    for (const turned of [false, true]) { const p = await run({ chapters: odd }, { turned }, 0); for (const c of odd) { await p.evaluate((id) => flow.go(id), c.id); await rest(p); } equal(await p.evaluate(() => [flow.active.id, flow.active.col.textContent.includes('A note nobody points at.'), document.documentElement.scrollWidth <= innerWidth]), ['x-3', true, true], 'turned ' + turned); await p.close(); }
  }),
  t.runner.check('on pages that turn every paragraph shows its number, on the left page as on the right one, and from the right in Arabic', async () => {
    const arabic = 'كان الرجل يمشي في الطريق الطويل نحو البحر، ولم يكن يعرف أحدا في تلك المدينة البعيدة. '.repeat(6), east = { id: 'x-ar', title: 'الطريق', lang: 'ar', dir: 'rtl', blocks: Array.from({ length: 9 }, (_, i) => ({ id: 'x-ar:' + i, kind: 'p', text: arabic })) };
    // Of the paragraphs that begin on the open page: how many, those whose number is not to be seen, and what is drawn that belongs to none of them.
    const look = (p) => p.evaluate(() => {
      const P = flow.active, c = P.col.getBoundingClientRect(), near = (a, b) => Math.abs(a.left - b.left) < 1 && Math.abs(a.top - b.top) < 1, drawn = [...P.page.querySelectorAll('.beyond .pn')].map((e) => ({ no: e.textContent, r: e.getBoundingClientRect(), seen: getComputedStyle(e).opacity === '1' })), used = new Set();
      const here = [...P.blocks.values()].filter(({ el }) => { const r = el.getClientRects()[0]; return r && el.querySelector('.pn') && r.left > c.left - 5 && r.left < c.right - 5; });
      const lost = here.filter(({ el }) => { const no = el.querySelector('.pn'), r = no.getBoundingClientRect(); if (r.left >= c.left && r.right <= c.right) return false; const d = drawn.find((x) => x.seen && x.no === no.textContent && near(x.r, r)); used.add(d); return !d; }).map(({ n }) => n);
      return { here: here.length, lost, over: drawn.filter((d) => !used.has(d)).length, drawn: drawn.length };
    });
    for (const [chapters, w, h] of [[whale, 1280, 800], [whale, 1920, 1080], [[east], 1280, 800], [[east], 1920, 1080]]) {
      const p = await run({ w, h, chapters }, { turned: true, numbers: true }, 0); let drawn = 0;
      for (let i = 0; i < 3; i++) { const x = await look(p); ok(x.here, 'paragraphs begin here'); equal([x.lost, x.over], [[], 0], `${chapters[0].id} at ${w}, page ${i + 1}`); drawn += x.drawn; await p.evaluate(() => flow.turn(1)); await rest(p); }
      ok(drawn, 'some of them stand beyond the edge');
      await p.evaluate(() => flow.setType({ numbers: false })); await rest(p); equal((await look(p)).drawn, 0, 'none when you want none'); await p.evaluate(() => flow.setType({ numbers: true, turned: false })); await rest(p); equal((await look(p)).drawn, 0, 'and none twice where the text scrolls'); await p.close();
    }
  }),
  t.runner.check('a quotation that names its source is set as a whole like one that does not, and no word of it is divided over a turn', async () => {
    const said = 'The surveyors worked in calm weather, measuring twice across the grey channel before trusting a single considerable figure, and extraordinary circumstances notwithstanding they carried their instruments homeward through interminable afternoons of unremarkable drizzle. '.repeat(3).trim();
    const c = { id: 'x-9', title: 'Said', lang: 'en', blocks: Array.from({ length: 24 }, (_, i) => ({ id: 'x-9:' + i, kind: i % 2 ? 'quote' : 'p', text: said.slice(0, said.length - i * 7), ...(i % 4 === 1 && { attribution: i % 8 === 1 ? 'Clara Fenwick, Letters' : 'Clara Fenwick, in a letter to the keeper of the light on the outer skerries, written in the winter after the great storm' }) })) };
    for (const [w, h] of [[1280, 800], [1920, 1080]]) {
      const p = await run({ w, h, chapters: [c] }, { turned: true }, 0); const got = await p.evaluate(async () => {
        const { rangeOf } = await import('/ui/reader/offsets.js'), P = flow.active, all = [...P.blocks.values()].filter((x) => x.b.kind === 'quote'), one = flow.geo.measure + flow.geo.fold, x0 = P.col.getBoundingClientRect().left, leaf = (r) => Math.floor((r.left - x0 + flow.geo.fold / 2) / one), out = { loose: [], words: [], lines: [], cut: [] };
        for (const { el, b } of all) {
          if (!Array.isArray(el._held) || !el._ends?.length) out.loose.push(b.id); const by = el.querySelector('.attribution'); if (by && by.textContent !== b.attribution) out.words.push(b.id);
          for (const at of [0, 200, b.text.length - 12]) if (rangeOf(el, at, at + 10).toString().replaceAll('\u00AD', '').replaceAll('\u00A0', ' ') !== b.text.slice(at, at + 10)) out.words.push(b.id + ' ' + at);
          const boxes = el.getClientRects(), lines = Math.round(boxes[0].height / parseFloat(getComputedStyle(el).lineHeight)); if (boxes.length === 1 && lines !== el._lines) out.lines.push([b.id, lines, el._lines]);
          for (const m of b.text.matchAll(/\S+/g)) { const a = rangeOf(el, m.index, m.index + 1).getClientRects()[0], z = [...rangeOf(el, m.index + m[0].length - 1, m.index + m[0].length).getClientRects()].at(-1); if (leaf(a) >> (flow.geo.spread ? 1 : 0) !== leaf(z) >> (flow.geo.spread ? 1 : 0)) out.cut.push(b.id + ' ' + m[0]); }
        } return out; });
      equal(got, { loose: [], words: [], lines: [], cut: [] }, 'at ' + w); await p.close();
    }
  }),
  t.runner.check('the first page of a PDF opens with a large letter on pages that turn too, and its printed number stands over it, clear of the name', async () => {
    const text = 'The surveyors worked in calm weather, measuring twice across the grey channel before trusting a single figure. '.repeat(8), c = { id: 'x-10', title: 'Printed', lang: 'en', blocks: Array.from({ length: 12 }, (_, i) => ({ id: 'x-10:' + i, kind: 'p', text, page: 1 + (i >> 1), pageLabel: String(1 + (i >> 1)) })) };
    for (const [w, h] of [[1280, 800], [1920, 1080]]) for (const turned of [true, false]) {
      const p = await run({ w, h, chapters: [c] }, { turned }, 0); const got = await p.evaluate(async () => {
        const { rangeOf } = await import('/ui/reader/offsets.js'), P = flow.active, el = P.blocks.get('x-10:0').el, r = document.createRange(), box = (e) => { r.selectNodeContents(e); return r.getBoundingClientRect(); }, T = rangeOf(el, 0, 1).getBoundingClientRect(), no = el.querySelector('.leaf-no').getBoundingClientRect(), name = box(P.col.querySelector('.text-title')), first = rangeOf(el, 1, 4).getBoundingClientRect(), c = P.col.getBoundingClientRect();
        return { large: first.left - T.left > flow.geo.line, seen: !flow.type.turned || (no.left >= c.left - 1 && no.top >= name.bottom - 1 && no.bottom <= first.top + 6) }; });
      equal(got, { large: true, seen: true }, `at ${w}, turned ${turned}`); await p.close();
    }
  }),
  t.runner.check('preparing a long chapter never resizes its container or leaves measuring boxes, and splitting text mid-pass never throws', async () => {
    const p = await t.page({ w: 1920, h: 1080, body: HOST });
    const got = await p.evaluate(async ([cs, id]) => {
      const { makeFlow } = await import('/ui/reader/flow.js');
      const { makeLines } = await import('/ui/reader/lines.js');
      const scroller = document.querySelector('.page-run');
      const by = new Map(cs.map((c) => [c.id, c]));
      let resizes = 0, first = true;
      const ro = new ResizeObserver(() => { if (first) { first = false; return; } resizes++; });
      ro.observe(scroller);
      const flow = makeFlow(scroller, { chapters: cs.map((c) => ({ id: c.id, title: c.title, chars: JSON.stringify(c.blocks).length })), load: async (k) => by.get(k), type: { turned: true } });
      await document.fonts.ready;
      await flow.go(id);
      await new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r)));
      ro.disconnect();
      const P = flow.active, prose = [...P.blocks.values()].map((x) => x.el).filter((el) => el.matches('p.blk, .blk-quote'));
      const prepared = {
        resizes,
        settingReady: P.setting === flow.geo.letters + flow.geo.measure,
        allHeld: prose.every((el) => Array.isArray(el._held)),
        boxesLeft: P.col.querySelectorAll(':scope > [data-x]').length,
      };
      // Stopping lines.steps() while measuring boxes are attached cleans up every box and restores every paragraph.
      const L = makeLines();
      const snap = () => prose.map((el) => el.textContent.replaceAll('\u00AD', '').replaceAll('\u00A0', ' '));
      const orig = snap();
      const realNow = performance.now.bind(performance);
      let fakeNow = realNow();
      performance.now = () => (fakeNow += 20);
      let sawBoxes = false;
      try {
        const g1 = L.steps(P.col, prose, 'abort-check-' + Math.random());
        for (let i = 0; i < 500; i++) {
          const s = g1.next();
          if (P.col.querySelectorAll(':scope > [data-x]').length > 0) { sawBoxes = true; g1.return(); break; }
          if (s.done) break;
        }
      } finally {
        performance.now = realNow;
      }
      const aborted = {
        sawBoxes,
        boxesAfterReturn: P.col.querySelectorAll(':scope > [data-x]').length,
        allFreed: prose.every((el) => el._held === null),
        wordsKept: snap().every((s, i) => s === orig[i]),
      };
      // Splitting a text node while lines.steps() is paused never throws IndexSizeError and keeps every letter intact.
      const g2 = L.steps(P.col, prose, 'split-check-' + Math.random());
      let splitDone = false, threw = '';
      try {
        for (let step = 0; step < 500; step++) {
          const s = g2.next();
          if (!splitDone && step === 2) {
            const target = prose.find((el) => el._text.length > 200);
            const tn = [...target.childNodes].find((n) => n.nodeType === 3 && n.data.length > 80);
            if (tn) {
              const r = document.createRange();
              r.setStart(tn, 10); r.setEnd(tn, 40);
              r.surroundContents(Object.assign(document.createElement('span'), { className: 'asked' }));
              splitDone = true;
            }
          }
          if (s.done) break;
        }
      } catch (e) { threw = e.name + ': ' + e.message; }
      for (const m of P.col.querySelectorAll('.asked')) { const par = m.parentNode; m.replaceWith(...m.childNodes); par.normalize(); }
      L.free(prose);
      const splitResult = {
        splitDone,
        threw,
        boxesAfterSplit: P.col.querySelectorAll(':scope > [data-x]').length,
        wordsKept: snap().every((s, i) => s === orig[i]),
      };
      flow.destroy();
      return { prepared, aborted, splitResult };
    }, [whale, whale[2].id]);
    equal(got.prepared, { resizes: 0, settingReady: true, allHeld: true, boxesLeft: 0 }, 'prepare');
    equal(got.aborted, { sawBoxes: true, boxesAfterReturn: 0, allFreed: true, wordsKept: true }, 'abort cleanup');
    equal(got.splitResult, { splitDone: true, threw: '', boxesAfterSplit: 0, wordsKept: true }, 'text split safety');
    await p.close();
  }),
]);
await t.finish();
