// How a page of a book is set: nothing added to the words, every place in them found again, nothing cut or covered.
// The modules run on an empty page, on chapters of real books.
import { openBare, chapters, equal, ok } from './helpers/bare.mjs';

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

await check('the first words of a chapter that a book has in capitals stand in small ones, as its first line does', async () => {
  const { led, opening, setBlock } = await import('/ui/reader/set.js'), { hyphenatorFor, SHY } = await import('/ui/reader/hyphenate.js'), hy = await hyphenatorFor('en');
  const some = ['CERTAINLY that man', 'SIR THOMAS BROWNE (whose', 'IN the deep', '“HIST! Did', 'CLASSIFICATION, groups', 'A MAN who', 'WHEN I was', 'L’HOMME est'].map((t) => { const r = led(t); return r ? t.slice(...r) : null; }), none = ['Certainly that', 'IV. Of the sea', 'J. R. Smith said', 'I went', 'A man', 'INto', 'ALL OF IT IN CAPITALS', 'The WORD', '1. ONE', '', 'ΑΒ'].map(led);
  const b = { id: 'b', kind: 'p', text: 'CERTAINLY that extraordinary man considered it.', refs: [{ at: 9, id: 'n1', mark: '1' }] }, set = (marks = []) => { const el = setBlock(b, { n: 1, marks, soften: (t) => hy.soften(t) }); opening(el, 'first'); el.querySelectorAll('[data-x]').forEach((x) => x.remove()); return el; };
  const a = set(), marked = set([{ id: 'm', start: 0, end: 4, kind: 'mark' }]), leds = (el) => [...el.querySelectorAll('.led')].map((x) => x.textContent);
  return [some, none.every((x) => x === null), leds(a), a.textContent.replaceAll(SHY, '') === b.text, leds(marked), marked.querySelector('mark').textContent, marked.textContent.replaceAll(SHY, '') === b.text];
}, [['ERTAINLY', 'IR THOMAS BROWNE', 'N', 'IST', 'LASSIFICATION', ' MAN', 'HEN', '’HOMME'], true, ['ERTAINLY'], true, ['ERT', 'AINLY'], 'CERT', true]);

await check('words in small capitals are left whole', async () => {
  const { setBlock } = await import('/ui/reader/set.js'), { hyphenatorFor, SHY } = await import('/ui/reader/hyphenate.js'), el = setBlock({ kind: 'p', text: 'An extraordinary President considered the hyphenation there.', sc: [[17, 37]] }, { soften: (await hyphenatorFor('en')).soften });
  const letter = setBlock({ kind: 'letter', text: 'Administration Buildings, Wednesday afternoon\nGentlemen,\nAn extraordinary consideration there.\nPresident Extraordinary Representative', dateline: 'Administration Buildings, Wednesday afternoon', salutation: 'Gentlemen,', signature: 'President Extraordinary Representative' }, { soften: (await hyphenatorFor('en')).soften });
  return [el.querySelector('.sc').textContent, el.textContent.replaceAll(SHY, '-'), ...[...letter.querySelectorAll('.line')].map((l) => l.textContent.replaceAll(SHY, '-'))];
}, ['President considered', 'An ex-tra-or-di-nary President considered the hy-phen-ation there.', 'Administration Buildings, Wednesday afternoon', 'Gentlemen,', 'An ex-tra-or-di-nary con-sid-er-a-tion there.', 'President Extraordinary Representative']);

await check('in small capitals every letter is one, in German and Latin too', async () => {
  const box = document.createElement('div'), lower = []; document.body.append(box); box.className = 'book'; box.style.cssText = 'position: absolute; width: 900px; font-size: 40px; --f-sc: "EB Garamond"'; await document.fonts.load('40px "EB Garamond"', 'fuv');
  const wide = (lang, letter, first) => { box.lang = lang; box.innerHTML = `<p class="blk${first ? ' first' : ''}"><span class="${first ? '' : 'sc'}">${letter}</span></p>`; return box.querySelector('span').getBoundingClientRect().width; };
  for (const first of [false, true]) for (const [lang, letters] of [['de', 'f'], ['la', 'uv']]) for (const x of letters) { const a = wide(lang, x, first), b = wide('en', x, first); if (!a || Math.abs(a - b) > .1) lower.push([lang, x, first, a, b].join(' ')); }
  box.remove(); return lower;
}, []);

await check('a word whose accents are written apart is broken at the same places, never before an accent', async () => {
  const { hyphenatorFor, SHY } = await import('/ui/reader/hyphenate.js'), out = [];
  for (const [lang, w] of [['nl', 'coördinatie'], ['pl', 'przedsiębiorstwo'], ['fr', 'évidemment']]) { const hy = await hyphenatorFor(lang), s = hy.soften(w.normalize('NFD') + ' en zo'), same = hy.soften(w + ' en zo'); if (s.normalize('NFC') !== same || !same.includes(SHY) || s.replaceAll(SHY, '') !== w.normalize('NFD') + ' en zo') out.push([lang, s, same]); }
  return out;
}, []);

await check('a language without patterns is left whole', async () => { const { hyphenatorFor } = await import('/ui/reader/hyphenate.js'); return (await hyphenatorFor('fi')).soften('kirjastonhoitaja'); }, 'kirjastonhoitaja');

await check('every offset in every kind of block goes to the page and back', async () => {
  const { setBlock } = await import('/ui/reader/set.js'), { offsetAt, rangeOf } = await import('/ui/reader/offsets.js'), { hyphenatorFor } = await import('/ui/reader/hyphenate.js');
  const soften = (await hyphenatorFor('en')).soften, bad = [];
  const blocks = [
    { id: 'a', kind: 'p', text: 'Considerable extraordinary consideration of the hyphenation.', em: [[3, 20]], strong: [[10, 30]], sc: [[31, 44]], refs: [{ at: 26, id: 'f', mark: '*' }] },
    { id: 'b', kind: 'verse', lines: [{ text: 'Midway upon the journey of our life', indent: 0 }, { text: 'I found myself within a forest dark,', indent: 1 }] },
    { id: 'c', kind: 'speech', speaker: 'Socrates', text: 'Where do you come from, Phaedrus my friend?' },
    { id: 'd', kind: 'letter', dateline: 'London', salutation: 'Dear Sir,', text: 'First paragraph here.\nSecond paragraph here.', signature: 'J.' },
    { id: 'e', kind: 'p', text: 'A text with its own soft\u00ADhyphen\u00ADated words, counted.' },
    { id: 'g', kind: 'p', text: 'שלום considerable 😀 extraordinary' },
    { id: 'i', kind: 'letter', text: 'Its own soft\u00ADhyphen here\nconsiderable extraordinary' },
  ];
  for (const b of blocks) for (const keys of [null, () => '⌃⌘ C']) for (const marks of [[], [{ id: 'm', start: 5, end: 17, note: 'x' }, { id: 'n', start: 12, end: 25 }]]) {
    const el = setBlock(b, { soften, marks, keys, n: 7 }); if (el.querySelectorAll('[data-as]').length !== (keys && b.strong ? 1 : 0)) bad.push([b.id, 'a key is not drawn once']); document.body.append(el); const s = el._text;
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
  if (letter.textContent !== 'LondonDear Sir,Words.J.' || letter.children[0].className !== 'line dateline' || table._text !== '') return [letter.outerHTML, table._text];
  return [speech.className, speech.querySelector('.speaker').textContent, v.children[1].firstElementChild.className, offsetAt(v, v.children[1], 0), offsetAt(v, v.children[0], v.children[0].childNodes.length), r.collapsed, offsetAt(e, r.startContainer, r.startOffset)];
}, ['blk speech', 'Socrates ', 'fnref', 11, 10, true, 5]);

await check('the marks of a typewriter are drawn as a printer sets them; the book keeps its own, and every place in it stays', async () => {
  const { printed } = await import('/ui/reader/printed.js'), { setBlock, setNote, setOpening } = await import('/ui/reader/set.js'), { runs, offsetAt, rangeOf } = await import('/ui/reader/offsets.js'), { hyphenatorFor, SHY } = await import('/ui/reader/hyphenate.js');
  const text = '"\'Tis so," she said, "and \'I know it\' too." He was 6\' 2" in the \'60s.', el = setBlock({ id: 'q', kind: 'p', text, em: [[1, 8]] }, { lang: 'en', soften: (await hyphenatorFor('en')).soften, marks: [{ id: 'm', start: 26, end: 40 }] }), r = runs(el), drawn = r.list.map((x) => x.node.data).join('').replaceAll(SHY, ''); document.body.append(el);
  let lost = 0; for (let i = 0; i < text.length; i++) { const g = rangeOf(el, i, i + 1); if (offsetAt(el, g.startContainer, g.startOffset) !== i) lost++; } el.remove();
  return [drawn, el._text === text, r.length === text.length, lost, setNote({ id: 'n', mark: '1', text: '"So."' }, { lang: 'en' }).textContent, setOpening({ title: "The Dogs' Year", lang: 'en' }).textContent, printed("L'eau d'une \"source\"", 'fr'), setBlock({ kind: 'p', text: '"As it is"' }).textContent, printed('Plato (429-347 B.C.), 1854-55, pp. 7-12; 2026-12-23, F-16, 3-ply, 1-800-5'),
    ['Pages 8-12, 98-104, 381-5, 955-1012 and 70-19 B.C.', 'Ring 555-1234 in 1999-05, 5-1.5 or 3-2', '"—and so on," he resumed', "'10' or '1984' or '5', in the '60s", '"He was 6\' 2" tall," she said, "in 1842" and "in 1843"', 'a lone " or \' between'].map((x) => printed(x)), ["l'eau dit 'bonjour' à 'Pierre'", "un po' di l'acqua"].map((x) => printed(x, 'fr'))];
}, ['“’Tis so,” she said, “and ‘I know it’ too.” He was 6\' 2" in the ’60s.', true, true, 0, '1 “So.”', 'The Dogs’ Year', 'L’eau d’une "source"', '"As it is"', 'Plato (429–347 B.C.), 1854–55, pp. 7–12; 2026-12-23, F-16, 3-ply, 1-800-5',
  ['Pages 8–12, 98–104, 381–5, 955–1012 and 70–19 B.C.', 'Ring 555-1234 in 1999-05, 5-1.5 or 3-2', '“—and so on,” he resumed', '‘10’ or ‘1984’ or ‘5’, in the ’60s', '“He was 6\' 2" tall,” she said, “in 1842” and “in 1843”', 'a lone " or \' between'], ["l’eau dit 'bonjour' à 'Pierre'", 'un po’ di l’acqua']]);

await t.runner.check('of the marks in real books, set straight and then drawn again, nearly every one comes back', async () => {
  let all = 0, wrong = 0; for (const c of [...whale, dante[0]]) { const [n, bad] = await p.evaluate(async (blocks) => { const { printed } = await import('/ui/reader/printed.js'); let n = 0, bad = 0; for (const b of blocks) { const was = b.lines ? b.lines.map((l) => l.text ?? l).join('\n') : b.text || '', now = printed(was.replace(/[“”]/g, '"').replace(/[‘’]/g, "'")); [...was].forEach((x, i) => { if (/[“”‘’]/.test(x)) { n++; if ([...now][i] !== x) bad++; } }); } return [n, bad]; }, c.blocks); all += n; wrong += bad; }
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
    await document.fonts.ready; await flow.go(id);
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
  t.runner.check('turned pages: two in a wide window, one in a small one, and no line cut', async () => {
    for (const [w, h, spread] of [[1920, 1080, true], [1280, 800, false], [700, 500, false]]) {
      const p = await run({ w, h }, { turned: true }); const r = await p.evaluate(async () => { const out = []; for (let i = 0; i < flow.active.sheets; i++) { const c = flow.active.col.getBoundingClientRect(); out.push([...flow.active.col.querySelectorAll('.blk')].flatMap((b) => [...b.getClientRects()]).filter((q) => q.left >= c.left - 1 && q.left < c.right && (q.bottom > c.bottom + 2 || q.right > c.right + 2)).length); await flow.turn(1); } return [flow.active.id, flow.geo.spread, out.reduce((a, b) => a + b, 0)]; });
      equal(r, [whale[3].id, spread, 0], w + ' wide'); await p.close();
    }
  }),
  t.runner.check('a small window: the text takes the middle at its full width, scrolled and turned', async () => {
    for (const w of [700, 900]) for (const turned of [false, true]) { const p = await run({ w, h: 800 }, { turned }); const [l, r, m] = await p.evaluate(() => { const c = flow.active.col.getBoundingClientRect(); return [c.left, innerWidth - c.right, c.width - flow.geo.measure]; }); ok(Math.abs(m) < 2 && Math.abs(l - r) < 20, [w, turned, l, r, m].join(' ')); await p.close(); }
  }),
  t.runner.check('pages that slide: the place told is the page arrived at, and going elsewhere ends the slide', async () => {
    const p = await run({ reduced: false }, { turned: true }), id = whale[2].id, there = async () => {  // when the page has stood still for a while, and its place has been told; a busy computer may take long over a frame
      const look = () => p.evaluate(() => { const x = flow.place(); return [told.block, told.sheet, x.block, x.sheet, Math.round(flow.active.col.scrollLeft / (flow.geo.measure + flow.geo.fold)) + 1]; });
      await p.waitForTimeout(300); let was = await look(); for (let i = 0; i < 150; i++) { await p.waitForTimeout(100); const now = await look(); if (now[0] === now[2] && now[1] === now[3] && '' + now === '' + was) return now; was = now; } return was;
    };
    await p.evaluate(() => flow.turn(1)); let r = await there(); ok(r[0] && r[0] === r[2] && r[1] === 2 && r[4] === 2, 'after a turn: ' + r);
    await p.evaluate(async ([id, b]) => { flow.turn(1); await new Promise((r) => setTimeout(r, 40)); await flow.go(id, { block: b }); }, [id, whale[2].blocks[25].id]); r = await there(); ok(r[0] === whale[2].blocks[25].id && r[1] === r[4] && r[1] > 5, 'gone elsewhere meanwhile: ' + r);
    await p.evaluate(async (b) => { flow.turn(-1); await new Promise((r) => setTimeout(r, 40)); flow.reveal(flow.active, flow.active.blocks.get(b).el); }, whale[2].blocks[2].id); r = await there(); ok(r[1] === r[4] && r[1] < 4, 'shown elsewhere meanwhile: ' + r);
  }),
  t.runner.check('a chapter written from right to left turns the other way', async () => {
    const far = { id: 'x-9', title: 'שיר', lang: 'he', dir: 'rtl', blocks: Array.from({ length: 30 }, (_, i) => ({ id: 'x-9:' + i, kind: 'p', text: 'שלום עולם '.repeat(60) })) }, p = await run({ chapters: [far] }, { turned: true }, 0);
    await p.evaluate(async () => { await flow.turn(1); await flow.turn(1); }); await rest(p); const r = await p.evaluate(() => [flow.place().sheet, flow.active.col.scrollLeft < -100, flow.place().block !== null]); equal(r, [3, true, true], 'third page');
    equal(await p.evaluate(async () => { await flow.turn(1); document.fonts.dispatchEvent(new Event('loadingdone')); return flow.place().sheet; }), 4, 'a letter that comes as the page rests'); await p.evaluate(() => flow.turn(-1)); await rest(p);
    equal(await p.evaluate(() => { const l = [...flow.active.blocks.values()].at(-1).el; flow.reveal(flow.active, l); const s = flow.place().sheet; document.fonts.dispatchEvent(new Event('loadingdone')); return [s > 3, flow.place().sheet === s]; }), [true, true], 'and as something is shown'); await p.evaluate(() => { flow.turn(-1); }); await rest(p);
    const b = await block(p); await p.evaluate(async (b) => { await flow.go('x-9'); await flow.go('x-9', { block: b, at: flow.place().at }); }, b); ok(await p.evaluate(() => flow.place().sheet >= 2), 'gone back to');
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
    equal(await q.evaluate(() => { const m = flow.active.left, e = [...m.children].filter((x) => !x.hidden).map((x) => x.getBoundingClientRect()).sort((a, b) => a.top - b.top); return [e.length > 7, e.every((x, i) => !i || x.top >= e[i - 1].bottom), m.scrollHeight > m.clientHeight && getComputedStyle(m).overflowY === 'auto', Math.abs(e[0].top - m.getBoundingClientRect().top) < 1]; }), [true, true, true, true], 'more than a small page holds');
    await q.evaluate(() => flow.setType({ turned: false })); await q.setViewportSize({ width: 640, height: 800 }); await rest(q); equal(await q.evaluate(() => [...document.querySelectorAll('.gloss')].every((x) => x.classList.contains('under') && x.closest('.column') && !x.classList.contains('folded'))), true, 'under, and all of it');
    await q.evaluate(() => flow.setType({ turned: true })); await rest(q); equal(await q.evaluate(async () => { const id = flow.active.id; await flow.go(flow.near(id, 1)); await flow.turn(-1); return [flow.active.id === id, flow.place().sheet === flow.active.sheets]; }), [true, true], 'back to the last page of the chapter before');
  }),
  t.runner.check('a chapter that stands ready is set again with the open one', async () => {
    const q = await run({}, {}, 0); await q.evaluate(async ([a, b]) => { window.items = (P) => { const el = document.createElement('div'); el.className = 'note'; el.textContent = 'Mine'; const x = P.blocks.values().next().value; flow.add(P, 'right', { el, anchor: x.el, block: x.b.id, kind: 'yours', id: 'n' + P.id }); }; await flow.go(a); }, [whale[4].id]); await rest(q);
    await q.setViewportSize({ width: 640, height: 800 }); await rest(q); equal(await q.evaluate(() => [...document.querySelectorAll('.book')].map((x) => !!x.querySelector('.note.under')?.offsetHeight)), [true, true, true], 'every chapter on the page');
  }),
  t.runner.check('odd chapters: none of these breaks the page', async () => {
    const odd = [{ id: 'x-1', title: '', blocks: [] }, { id: 'x-2', title: 'Of Whales in Paint; in Teeth; in Wood; in Sheet-Iron; in Stone; in Mountains; in Stars', blocks: [{ id: 'x-2:1', kind: 'p', text: '' }, { id: 'x-2:2', kind: 'nothing-known', text: 'Still words.' }, { id: 'x-2:3', kind: 'p', text: 'W'.repeat(400) }] }, { id: 'x-3', title: 'שיר', lang: 'he', dir: 'rtl', blocks: [{ id: 'x-3:1', kind: 'p', text: 'שלום '.repeat(80) }], footnotes: [{ id: 'gone', text: 'A note nobody points at.' }] }];
    for (const turned of [false, true]) { const p = await run({ chapters: odd }, { turned }, 0); for (const c of odd) { await p.evaluate((id) => flow.go(id), c.id); await rest(p); } equal(await p.evaluate(() => [flow.active.id, flow.active.col.textContent.includes('A note nobody points at.'), document.documentElement.scrollWidth <= innerWidth]), ['x-3', true, true], 'turned ' + turned); await p.close(); }
  }),
]);
await t.finish();
