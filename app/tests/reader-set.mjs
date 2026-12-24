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
    await p.evaluate(async () => { await document.fonts.ready; await flow.turn(1); await flow.turn(1); }); await rest(p); const r = await p.evaluate(() => [flow.place().sheet, flow.active.col.scrollLeft < -100, flow.place().block !== null]); equal(r, [3, true, true], 'third page');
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
    await q.evaluate((id) => { flow.setType({ edge: 'even', turned: true, size: 20 }); return flow.go(id); }, whale[5].id); await rest(q); const one = await q.evaluate(() => { const el = flow.active.col.querySelector('p.first.drop'); return [el._held.length, el.style.getPropertyValue('--open-by')]; }); ok(one[0] > 0, 'the opening paragraph too: ' + one);
    await q.evaluate(() => { const el = flow.active.col.querySelector('p.first.drop'); flow.replaceBlock(flow.active, el.dataset.block); }); equal(await q.evaluate(() => { const el = flow.active.col.querySelector('p.first.drop'); return [el._held.length, el.style.getPropertyValue('--open-by')]; }), one, 'also when it is marked');
  }),
  t.runner.check('every line ends where it was chosen to end, or the paragraph is chosen again or left to the browser; a paragraph with breaks of its own spoils no other', async () => {
    const q = await run({ w: 1920, h: 1080 }, { turned: true }); await rest(q);
    const got = await q.evaluate(async () => {
      const { makeLines } = await import('/ui/reader/lines.js'), L = makeLines(), real = Range.prototype.getClientRects, col = flow.active.col, els = [...flow.active.blocks.values()].map((b) => b.el).filter((el) => el.matches('p.blk:not(.first)') && el._held);
      const r = document.createRange(), top = (n, at) => { if (at < 0 || at >= n.length) return null; r.setStart(n, at); r.setEnd(n, at + 1); return [...r.getClientRects()].at(-1)?.top; }, out = { all: els.length, led: 0, off: [] };
      const look = (why) => els.forEach((el, i) => { if (!el._held) return; out.led++; el._ends.forEach(([n, at, skip], k) => { const a = top(n, at - 1), b = top(n, at + skip); if (a != null && b != null && Math.abs(a - b) < 4) out.off.push([why, i, k]); }); });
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
    const q = await run({ w: 1280, h: 800 }, { turned: true }); await rest(q);
    const raw = () => q.evaluate(() => [...flow.active.blocks.values()].filter((b) => b.el.matches('p.blk')).map((b) => b.el.textContent)), size = async (type) => { await q.evaluate((t) => flow.setType(t), type); await rest(q); };
    const mark = () => q.evaluate(() => { const all = [...flow.active.blocks.values()].map((b) => b.el).filter((el) => el.matches('p.blk')); let n = 0; const cut = flow.active.kept.filter((k) => k.to > 60).map((k) => k.el); for (const el of all) { const g = (el._held || []).filter((g) => g.node === el._held[0].node && g.at > 60).at(-1), node = g?.node || (cut.includes(el) && [...el.childNodes].find((x) => x.nodeType === 3 && x.length > 60)); if (!node) continue; if (cut.includes(el)) window.cuts = (window.cuts || 0) + 1; const r = document.createRange(); r.setStart(node, 20); r.setEnd(node, 50); r.surroundContents(Object.assign(document.createElement('span'), { className: 'asked' })); n++; } return n; }), unmark = () => q.evaluate(() => { for (const m of document.querySelectorAll('.asked')) { const p = m.parentNode; m.replaceWith(...m.childNodes); p.normalize(); } });
    // Scrolled and with a ragged edge all of it is as the book has it.
    const as = { turned: false, edge: 'ragged' }, set = { turned: true, edge: 'even' }; let cuts = 0;
    for (const n of [18, 20, 22]) {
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
]);
await t.finish();
