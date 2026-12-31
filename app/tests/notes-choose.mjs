// Choosing in a note as in one text: on into the next paragraph by keyboard and with the mouse, or all of it, and what is
// taken out, copied or written over is exactly that. Real keys and a real mouse; then many choices at random. The words are invented.
import { openBare, equal, ok } from './helpers/bare.mjs';
import { deeper } from '../ui/js/mind/indent.js';

const t = await openBare(['css/shell.css', 'css/scale.css', 'css/mind.css']);
const lay = async (text) => {
  const p = await t.page({ body: '<div class="mind"><div id="d" class="scroller" style="width:620px;height:640px;overflow:auto"></div></div>' });
  await p.evaluate(async (text) => {
    const { sheet } = await import('/ui/js/mind/sheet.js'), { h } = await import('/ui/js/dom.js');
    window.ctx = { link: (t, s) => h('span', { class: 'wl' }, s), tag: (t) => '#' + t, address: (u, kids) => h('a', { href: u }, kids), embed: (t) => h('span', { class: 'md-embed' }, 'E ' + t) };
    window.lay = (text) => { window.s?.destroy(); window.now = text; window.s = sheet({ text, ctx, onChange: (x) => { window.now = x; } }); document.getElementById('d').replaceChildren(s.el); };
    window.clip = (name, words) => { const data = new DataTransfer(); if (words) data.setData('text/plain', words); document.activeElement.dispatchEvent(new ClipboardEvent(name, { clipboardData: data, bubbles: true, cancelable: true })); return data.getData('text/plain'); };
    lay(text);
  }, text); return p;
};
const now = (p) => p.evaluate(() => now), chosen = (p) => p.evaluate(() => { const b = document.activeElement; return b.tagName === 'TEXTAREA' ? '«' + b.value.slice(b.selectionStart, b.selectionEnd) + '»' : getSelection().toString().trim().replace(/\s*\n\s*/g, ' / '); });
// Presses in the middle of a word, or drags from one to another.
const word = (p, s, end) => p.evaluate(async ([s, end]) => { for (let i = 0; i < 2; i++) await new Promise(requestAnimationFrame); /* a paragraph just drawn has its height by then */ const w = document.createTreeWalker(document.querySelector('.sheet'), NodeFilter.SHOW_TEXT); for (let x = w.nextNode(); x; x = w.nextNode()) { const i = x.data.indexOf(s); if (i < 0) continue; const r = document.createRange(); r.setStart(x, i); r.setEnd(x, i + s.length); const b = r.getBoundingClientRect(); return { x: end ? b.right : b.left, y: b.top + b.height / 2 }; } }, [s, end]);
const press = async (p, s, end = true) => { const at = await word(p, s, end); await p.mouse.click(at.x, at.y); };
const drag = async (p, a, b) => { const x = a.x ? a : await word(p, a), y = await word(p, b, true); await p.mouse.move(x.x, x.y); await p.mouse.down(); await p.mouse.move((x.x + y.x) / 2, (x.y + y.y) / 2, { steps: 4 }); await p.mouse.move(y.x, y.y, { steps: 4 }); await p.mouse.up(); };
const keys = async (p, ...l) => { for (const k of l) await p.keyboard.press(k); };
const WATER = '## Water\n\nThe butt holds **two weeks** in June.\n\n- fill it\n- cover it\n\nAsk [[Leaf mould|the heap]] in August.\n';

await Promise.all([
  t.runner.check('by keyboard: Shift and an arrow go on into the next paragraph, Delete takes what is chosen, and one undo brings it back', async () => {
    const p = await lay(WATER); await press(p, 'June'); equal(await chosen(p), '«»', 'you write in it');
    await keys(p, 'Shift+End', 'Shift+ArrowRight', ...Array(4).fill('Shift+ArrowRight')); equal(await chosen(p), '. / fill', 'over the edge, and a letter with each press'); await keys(p, 'Delete'); equal(await now(p), '## Water\n\nThe butt holds **two weeks** in June it\n- cover it\n\nAsk [[Leaf mould|the heap]] in August.\n', 'joined');
    await keys(p, 'Control+z'); equal(await now(p), WATER, 'undone');
    await press(p, 'August'); await keys(p, 'Shift+Control+ArrowLeft', 'Shift+ArrowUp', 'Shift+ArrowUp', 'Shift+ArrowUp', 'Shift+ArrowUp', 'Shift+ArrowUp', 'Shift+Control+Home'); equal(await chosen(p), 'Water / The butt holds two weeks in June. / fill it / cover it / Ask the heap in August', 'up to the top');
    await keys(p, 'Shift+Control+End'); equal(await chosen(p), '.', 'and down to the end from where it began'); await keys(p, 'ArrowRight'); await p.keyboard.type(' Or not.'); equal(await now(p), WATER.replace('August.', 'August. Or not.'), 'an arrow leaves it, and you write on there');
  }),
  t.runner.check('an arrow goes from line to line in a large heading, and leaves it only at its first and its last', async () => {
    const p = await lay('Above.\n\n## The water butt behind the shed holds two weeks of water when the summer is dry\n\nBelow.\n'); await p.addStyleTag({ content: '.mind .sheet h3, .mind .md-edit.is-head { font: 40px/1 serif !important; }' }); const where = () => p.evaluate(() => document.activeElement.value?.slice(0, 6)); await press(p, 'dry'); await keys(p, 'ArrowUp'); equal(await where(), '## The', 'up, still in it'); await keys(p, 'Control+Home', 'ArrowUp'); equal(await where(), 'Above.', 'and out'); await keys(p, 'ArrowDown'); equal(await where(), '## The', 'into it'); await keys(p, 'ArrowDown'); equal(await where(), '## The', 'down, still in it'); await keys(p, 'Control+End', 'ArrowDown'); equal(await where(), 'Below.', 'and out');
  }),
  t.runner.check('all of a note, and part of it, is written over by a letter, and stays as it was by one undo', async () => {
    const p = await lay('---\ntags: a\n---\n' + WATER); await press(p, 'June'); await keys(p, 'Control+a'); equal((await chosen(p)).replace(/ \/ /g, ' '), 'Water The butt holds two weeks in June. fill it cover it Ask the heap in August.', 'all of it');
    await p.keyboard.type('New'); equal(await now(p), '---\ntags: a\n---\nNew\n', 'what stands above the page stays'); await keys(p, 'Control+z', 'Control+z', 'Control+z', 'Control+z'); equal(await now(p), '---\ntags: a\n---\n' + WATER, 'undone');
    await press(p, 'two', false); await keys(p, 'Shift+ArrowDown', 'Shift+ArrowDown'); await p.keyboard.type('x'); ok(/^The butt holds (\*\*)?x/m.test(await now(p)) && !/fill/.test(await now(p)), 'from the middle: ' + (await now(p))); await keys(p, 'Control+z'); equal(await now(p), '---\ntags: a\n---\n' + WATER, 'undone too');
  }),
  t.runner.check('with the mouse: out of the paragraph you write in, or on the page as it stands; typing replaces it and Delete takes it', async () => {
    const p = await lay(WATER), butt = await word(p, 'butt'); await press(p, 'holds'); await drag(p, butt, 'cover'); equal(await chosen(p), 'butt holds two weeks in June. / fill it / cover', 'from one into another'); await keys(p, 'Backspace'); equal(await now(p), '## Water\n\nThe  it\n\nAsk [[Leaf mould|the heap]] in August.\n', 'taken'); await keys(p, 'Control+z'); equal(await now(p), WATER, 'undone'); await keys(p, 'Escape');
    await drag(p, 'Water', 'August'); await p.keyboard.type('x'); equal(await now(p), '## x.\n', 'typing over chosen words replaces them'); await keys(p, 'Control+z'); equal(await now(p), WATER, 'undone'); await keys(p, 'Escape');
    await drag(p, 'Water', 'August'); await keys(p, 'Delete'); equal(await now(p), '.\n', 'and Delete takes it'); await p.keyboard.type('So'); equal(await now(p), 'So.\n', 'you write where it was'); await keys(p, 'Control+z', 'Control+z', 'Control+z'); equal(await now(p), WATER, 'undone');
    const at = await word(p, 'holds', true); await press(p, 'butt', false); await p.keyboard.down('Shift'); await p.mouse.click(at.x, at.y); await p.keyboard.up('Shift'); equal(await chosen(p), '«butt holds»', 'Shift and a press, in the same one'); await keys(p, 'Escape'); await press(p, 'butt', false); const to = await word(p, 'fill', true); await p.keyboard.down('Shift'); await p.mouse.click(to.x, to.y); await p.keyboard.up('Shift'); equal(await chosen(p), 'butt holds two weeks in June. / fill', 'and in another');
  }),
  t.runner.check('cut, copy and paste carry the Markdown, whole signs and all', async () => {
    const p = await lay(WATER); await press(p, 'June'); await keys(p, 'Shift+Home', 'Shift+Control+ArrowLeft'); await keys(p, 'Escape'); await drag(p, 'weeks', 'fill');
    equal(await p.evaluate(() => clip('copy')), '**weeks** in June.\n\n- fill', 'bold stays bold'); equal(await p.evaluate(() => clip('cut')), '**weeks** in June.\n\n- fill', 'cut'); equal(await now(p), '## Water\n\nThe butt holds **two**  it\n- cover it\n\nAsk [[Leaf mould|the heap]] in August.\n', 'and gone'); await keys(p, 'Control+z');
    await drag(p, 'heap', 'August'); equal(await p.evaluate(() => clip('copy')), '[[Leaf mould|the heap]] in August', 'a link goes whole'); await p.evaluate(() => clip('paste', 'my\r\nneighbour')); equal(await now(p), WATER.replace('[[Leaf mould|the heap]] in August', 'my\nneighbour'), 'pasted over it');
    const T = 'One.\n\n| a | b |\n| --- | --- |\n| c | d |\n\nTwo.\n\n```\nx = 1\n```\n\nThree.'; await p.evaluate((t) => lay(t), T); await drag(p, 'One', 'c'); await keys(p, 'Delete'); equal(await now(p), 'Two.\n\n```\nx = 1\n```\n\nThree.', 'a table goes whole');
  }),
  t.runner.check('Tab sets an item of a list in and Shift Tab out, with what hangs on it; Escape and Tab leave the page', async () => {
    const p = await lay('1. one\n2. two\n   - deep\n3. three\n\nEnd'); await press(p, 'two'); await keys(p, 'Tab'); equal(await now(p), '1. one\n   1. two\n      - deep\n3. three\n\nEnd', 'in'); await p.keyboard.type('!'); await keys(p, 'Tab'); equal(await now(p), '1. one\n   1. two!\n      - deep\n3. three\n\nEnd', 'no further than under the one above, and the caret stays');
    await keys(p, 'Shift+Tab', 'Control+z', 'Control+z', 'Control+z'); equal(await now(p), '1. one\n2. two\n   - deep\n3. three\n\nEnd', 'each undone'); ok(await p.evaluate(() => document.activeElement.className.includes('md-edit')), 'and you are still in it'); await keys(p, 'Escape', 'Tab'); ok(await p.evaluate(() => !document.activeElement.className.includes('md-edit')), 'and out');
    await press(p, 'End'); await keys(p, 'Tab'); equal(await now(p), '1. one\n2. two\n   - deep\n3. three\n\nEnd', 'elsewhere Tab goes on');
  }),
  t.runner.check('the properties above a note are never chosen with its words, by keyboard or with the mouse', async () => {
    const T = '---\n# only a comment\n---\n\nFirst line.\n\nSecond line.\n', p = await lay(T); await press(p, 'Second', false); await keys(p, 'Shift+Control+Home'); equal(await chosen(p), 'First line.', 'up to the top'); await keys(p, 'Delete'); equal(await now(p), '---\n# only a comment\n---\n\nSecond line.\n', 'they stay'); await keys(p, 'Control+z'); equal(await now(p), T, 'undone'); await keys(p, 'Escape');
    await press(p, 'First'); await keys(p, 'Shift+ArrowUp', 'Shift+ArrowUp', 'Delete'); equal(await now(p), T.replace('First', ''), 'no further than the first line'); await p.evaluate((t) => lay(t), T.replace('# only a comment', 'tags: garden')); const from = await word(p, 'Second'), top = await p.locator('.sheet').boundingBox(); await press(p, 'Second', false);
    await p.mouse.move(from.x, from.y); await p.mouse.down(); await p.mouse.move(from.x, from.y - 20, { steps: 3 }); await p.mouse.move(top.x + 2, top.y + 2, { steps: 5 }); await p.mouse.up(); await keys(p, 'Delete'); equal(await now(p), '---\ntags: garden\n---\n\nSecond line.\n', 'with the mouse too');
    await press(p, 'Second', false); const up = await word(p, 'garden'); await p.keyboard.down('Shift'); await p.mouse.click(up.x + 3, up.y); await p.keyboard.up('Shift'); equal([await chosen(p), await now(p)], ['', '---\ntags: garden\n---\n\nSecond line.\n'], 'nor by Shift and a press on them, from where the words begin');
    const wrong = []; p.on('pageerror', (e) => wrong.push(e.message)); await p.evaluate(() => { lay('---\ntags: garden\nbed: four\n---\n'); const w = document.createTreeWalker(document.querySelector('.sheet'), NodeFilter.SHOW_TEXT); let x = w.nextNode(); while (!x.data.includes('garden')) x = w.nextNode(); s.el.focus(); getSelection().setBaseAndExtent(x, 1, x, 4); }); await keys(p, ...Array(4).fill('Shift+ArrowUp'), 'Shift+Control+Home', ...Array(4).fill('Shift+ArrowDown'), 'Shift+PageDown'); equal([wrong, await p.evaluate(() => s.el.contains(getSelection().focusNode))], [[], true], 'a note that is nothing else keeps the choice in it');
  }),
  t.runner.check('a formula and an embedded note go whole, also when they were drawn anew; a table alone in a note goes by Ctrl A; a link keeps its address', async () => {
    const T = 'Before $x^2 + y^2$ after.\n\nThen ![[Heap]] and on.\n', p = await lay(T), into = async (s, sel) => { const a = await word(p, s), b = await p.locator('.sheet ' + sel).boundingBox(); await p.mouse.move(a.x, a.y); await p.mouse.down(); await p.mouse.move(b.x + b.width / 2 - 2, b.y + b.height / 2, { steps: 5 }); await p.mouse.move(b.x + b.width / 2, b.y + b.height / 2); await p.mouse.up(); };
    await into('Before', '.md-math'); equal(await p.evaluate(() => clip('copy')), 'Before $x^2 + y^2$', 'into the middle of a formula'); await into('Then', '.md-embed'); equal(await p.evaluate(() => clip('copy')), 'Then ![[Heap]]', 'and of a note');
    await p.evaluate(() => { const x = document.createElement('div'); x.className = 'md-embed'; x.textContent = 'Two winters in the bin'; document.querySelector('.sheet .md-embed').replaceWith(x); getSelection().removeAllRanges(); }); await into('Then', '.md-embed'); equal(await p.evaluate(() => clip('copy')), 'Then ![[Heap]]', 'drawn anew'); await keys(p, 'Delete'); equal(await now(p), T.replace('Then ![[Heap]]', ''), 'taken');
    await p.evaluate(() => lay('| a | b |\n| --- | --- |\n| c | d |\n')); await p.evaluate(() => s.el.focus()); await keys(p, 'Control+a'); equal(await p.evaluate(() => clip('copy')), '| a | b |\n| --- | --- |\n| c | d |', 'a table'); await keys(p, 'Delete'); equal((await now(p)).trim(), '', 'gone');
    const L = 'See https://a.example [important](https://b.example/secret) end.'; await p.evaluate((t) => lay(t), L); await p.evaluate(() => { const [a, b] = document.querySelectorAll('.sheet a'), r = getSelection(); s.el.focus(); r.setBaseAndExtent(a.nextSibling, 0, b.previousSibling, b.previousSibling.length); }); await keys(p, 'Delete'); equal(await now(p), L.replace('example [', 'example['), 'the space goes, the address stays');
    await p.evaluate(() => { lay('So $x^2$ is not $y^2$.'); const [a, b] = document.querySelectorAll('.sheet .md-math'), r = getSelection(); s.el.focus(); r.setBaseAndExtent(a.nextSibling, 0, b.previousSibling, b.previousSibling.length); }); await keys(p, 'Delete'); equal(await now(p), 'So $x^2$ $y^2$.', 'two formulas stay two');
    await p.evaluate(() => { lay('One.\n\n---\n\nTwo.\n\n---'); const [one] = document.querySelectorAll('.sheet > p'), r = getSelection(); s.el.focus(); r.setBaseAndExtent(one.firstChild, 0, one.firstChild, 4); }); await keys(p, 'Delete', 'Escape'); equal([await now(p), await p.locator('.sheet > p').count()], ['\n---\n\nTwo.\n\n---', 1], 'a line across the page is no beginning of properties');
    for (const [src, left] of [['\uFEFFOne.\n\nTwo.', '\uFEFFTwo.'], ['\uFEFFOne.\n\n---\n\nTwo.', '\uFEFF\n---\n\nTwo.']]) { await p.evaluate((x) => { lay(x); const [one] = document.querySelectorAll('.sheet > p'), r = getSelection(); s.el.focus(); r.setBaseAndExtent(one.firstChild, 0, one.firstChild, 4); }, src); await keys(p, 'Delete', 'Escape'); equal(await now(p), left, 'the sign a file begins with is no paragraph'); }
    await p.evaluate(() => { lay('**one *two three* four** five'); const [em] = document.querySelectorAll('.sheet em'), b = em.nextSibling, r = getSelection(); s.el.focus(); r.setBaseAndExtent(em.firstChild, 4, b, b.length); }); await keys(p, 'Delete'); equal(await now(p), '**one *two***  five', 'signs in signs are closed in their order');
    const set = (text, at, back) => deeper(text, text.indexOf(at), text.indexOf(at), back).words; equal([set('- one\n- two\n\n  - child\n\nEnd', 'two'), set('- one\n  - two\n\t- deep', 'two', true)], ['  - two\n\n    - child', '- two\n  - deep'], 'what hangs on an item goes along, over an empty line and past a tab');
  }),
  t.runner.check('a link by a name leaves the words beside it, and what is left of a heading keeps the line under it', async () => {
    const L = 'First one has [a link][1] and trailing words.\n\nSecond one starts [here][1] now.\n\n[1]: https://example.org/one\n', p = await lay(L);
    await drag(p, 'trailing', 'Second'); await keys(p, 'Delete'); equal(await now(p), L.replace('trailing words.\n\nSecond', ''), 'above'); await keys(p, 'Control+z', 'Escape'); equal(await now(p), L, 'undone');
    await drag(p, 'words', 'starts'); await keys(p, 'Delete'); equal(await now(p), L.replace('words.\n\nSecond one starts', ''), 'below');
    for (const [text, a, b, want] of [['My Setext\n=========\n\nBody.\n', 'Setext', 'Setext', 'My \n=========\n\nBody.\n'], ['My Setext\n---\n\nBody.\n', 'My', 'Setext', 'Body.\n'], ['# Top line\n\nMy Setext\n===\n\nBody.\n', 'line', 'My', '# Top  Setext\n\nBody.\n'], ['> Its words\n>\n> My Setext\n> ===\n\nBody.\n', 'Setext', 'Setext', '> Its words\n>\n> My \n> ===\n\nBody.\n'], ['Top line.\n\nMy Setext\n===\n\nBody.\n', 'line', 'Setext', 'Top \n\nBody.\n']]) { await p.evaluate((t) => lay(t), text); await drag(p, a, b); await keys(p, 'Delete'); equal((await now(p)).replace(/^\n+/, '\n'), want, JSON.stringify([text, a])); }
  }),
  t.runner.check('what is copied from behind a heading leaves the line under it there', async () => {
    const p = await lay('');
    for (const line of ['===', '---']) equal(await p.evaluate(async (line) => { await lay('My Setext\n' + line + '\n\nThe body.\n'); const s = document.querySelector('.sheet'), [a, b] = ['h2, h3', 'p'].map((x) => { const w = document.createTreeWalker(s.querySelector(x), NodeFilter.SHOW_TEXT); return w.nextNode(); }), data = new DataTransfer(); s.focus(); getSelection().setBaseAndExtent(a, a.length, b, 3); s.dispatchEvent(new ClipboardEvent('copy', { clipboardData: data, bubbles: true, cancelable: true })); return data.getData('text/plain').trim(); }, line), 'The', line);
  }),
  t.runner.check('a heading with a line under it keeps that line, and what is cut is all there, however the choice begins behind it', async () => {
    const p = await lay(''), S = 'My Setext\n===\n\nThe body.\n', Q = '> My Setext\n> ===\n>\n> Quoted words.\n# Next heading\n\nBody.\n';
    // From the end of the words of one to the end of others: → what copy gives, what cut gives, and what is left.
    const all = (text, from, to, words) => p.evaluate(async ([text, from, to, words]) => {
      const find = (s) => { const w = document.createTreeWalker(document.querySelector('.sheet'), NodeFilter.SHOW_TEXT); for (let x = w.nextNode(); x; x = w.nextNode()) { const i = x.data.indexOf(s); if (i >= 0) return [x, i + s.length]; } }, out = [];
      for (const how of ['copy', 'cut', 'write']) { lay(text); s.el.focus(); getSelection().setBaseAndExtent(...find(from), ...find(to)); const data = new DataTransfer(); if (how === 'write') data.setData('text/plain', words); s.el.dispatchEvent(new ClipboardEvent(how === 'write' ? 'paste' : how, { clipboardData: data, bubbles: true, cancelable: true })); s.close(); if (how !== 'write') out.push(data.getData('text/plain')); if (how !== 'copy') out.push(now); }
      return out;
    }, [text, from, to, words || 'my\nneighbour']);
    for (const [text, from, to, copied, left, written] of [
      [S, 'Setext', 'body.', '\n\nThe body.', 'My Setext\n===\n', 'My Setextmy\n===\nneighbour\n'],
      [S, 'Setext', 'The', '\n\nThe', 'My Setext body.\n===\n', 'My Setextmy\n===\nneighbour body.\n'],
      [S, 'My', 'The', ' Setext\n===\n\nThe', 'My body.\n===\n', 'Mymy\n===\nneighbour body.\n'],
      [S.replace('\n', ' ^name\n'), 'Setext', 'The', '\n\nThe', 'My Setext body. ^name\n===\n', 'My Setextmy ^name\n===\nneighbour body.\n'],
      [S.replace('\n', ' <!-- mine -->\n'), 'Setext', 'The', '\n\nThe', 'My Setext body. <!-- mine -->\n===\n', 'My Setextmy <!-- mine -->\n===\nneighbour body.\n'],
      [Q, 'words.', 'heading', '\n# Next heading', '> My Setext\n> ===\n>\n> Quoted words.\n\nBody.\n', '> My Setext\n> ===\n>\n> Quoted words.my\nneighbour\n\nBody.\n'],
      [Q, 'words.', 'Body.', '\n# Next heading\n\nBody.', '> My Setext\n> ===\n>\n> Quoted words.\n', '> My Setext\n> ===\n>\n> Quoted words.my\nneighbour\n'],
      [Q, 'Setext', 'Quoted', '\n>\n> Quoted', '> My Setext words.\n> ===\n# Next heading\n\nBody.\n', '> My Setextmy\n> ===\nneighbour words.\n# Next heading\n\nBody.\n'],
      ['One two\n===\n\nThree four\n---\n\nEnd.\n', 'One', 'Three', ' two\n===\n\nThree', 'One four\n===\n\nEnd.\n', 'Onemy\n===\nneighbour four\n\nEnd.\n'],
      ['> One two\n> ===\n>\n> Three four\n> ---\n>\n> End.\n', 'One', 'Three', ' two\n>\n> Three', '> One four\n> ===\n>\n> End.\n', '> Onemy\n> ===\nneighbour four\n>\n> End.\n'],
      ['My Setext <!-- mine -->\n===\n\nThe body. ^name\n', 'Setext', 'The', '\n\nThe', 'My Setext body. <!-- mine --> ^name\n===\n', 'My Setextmy <!-- mine -->\n===\nneighbour body. ^name\n'],
      ['My Setext ^one\n===\n\nThe body. ^two\n', 'Setext', 'The', '\n\nThe', 'My Setext body. ^two\n===\n', 'My Setextmy ^one\n===\nneighbour body. ^two\n'],
      ['Top.\n\n> My Setext\n> ===\n>\n> Quoted words.\n', 'To', 'Setext', 'p.\n\n> My Setext\n> ===', 'To\n\n>\n> Quoted words.\n', 'Tomy\nneighbour\n\n>\n> Quoted words.\n'],
      ['**My Setext**\n===\n\nThe body.\n', 'My ', 'The', '**Setext**\n===\n\nThe', '**My**  body.\n===\n', '**My my**\n===\nneighbour body.\n'],
      ['My Setext <!-- mine -->\n===\n\nThe body.\n', 'My', 'The', ' Setext <!-- mine -->\n===\n\nThe', 'My body. <!-- mine -->\n===\n', 'Mymy <!-- mine -->\n===\nneighbour body.\n'],
    ]) equal(await all(text, from, to), [copied, copied, left, written], JSON.stringify([text, from, to]));
    // Its first words alone.
    for (const [text, left, written] of [
      [S, ' Setext\n===\n\nThe body.\n', 'Your Setext\n===\n\nThe body.\n'],
      ['**My** Setext\n---\n\nThe body.\n', ' Setext\n---\n\nThe body.\n', 'Your Setext\n---\n\nThe body.\n'],
      ['<!-- c --> My Setext\n===\n', '<!-- c -->  Setext\n===\n', '<!-- c --> Your Setext\n===\n'],
      ['Top.\n\n> My Setext\n> ===\n>\n> The body.\n', 'Top.\n\n>  Setext\n> ===\n>\n> The body.\n', 'Top.\n\n> Your Setext\n> ===\n>\n> The body.\n'],
    ]) equal(await p.evaluate(([text]) => ['cut', 'paste'].map((how) => { lay(text); const w = document.createTreeWalker(document.querySelector('.sheet'), NodeFilter.SHOW_TEXT); let x = w.nextNode(); while (!x.data.includes('My')) x = w.nextNode(); const i = x.data.indexOf('My'), data = new DataTransfer(); if (how === 'paste') data.setData('text/plain', 'Your'); s.el.focus(); getSelection().setBaseAndExtent(x, i, x, i + 2); s.el.dispatchEvent(new ClipboardEvent(how, { clipboardData: data, bubbles: true, cancelable: true })); s.close(); return now; }), [text]), [left, written], text);
    for (const text of ['My Setext <!-- mine -->\n===\n', 'Some words <!-- mine -->\n\nMore.\n']) equal(await p.evaluate((text) => { lay(text); const x = document.createTreeWalker(document.querySelector('.sheet'), NodeFilter.SHOW_TEXT).nextNode(); s.el.focus(); getSelection().setBaseAndExtent(x, x.data.trimEnd().length, x, x.length); s.el.dispatchEvent(new KeyboardEvent('keydown', { key: 'Delete', bubbles: true, cancelable: true })); s.close(); return now.includes('<!-- mine -->'); }, text), true, 'a remark that is not seen stays: ' + text);
    // A removal up to the end of a paragraph must not take a hidden %% comment %% standing at its end.
    for (const [text, startWord, endWord] of [
      ['First line. Second sentence. %% secret %%\n\nNext.\n', 'Second', 'sentence.'],
      ['Alpha.\n\nBeta end. %% keep me %%\n\nGamma.\n', 'Alpha.', 'end.'],
      ['Keep **gone** %% hidden %%\n', 'gone', 'gone'],
    ]) equal(await p.evaluate(([text, a, b]) => {
      lay(text);
      const find = (needle, end) => {
        const w = document.createTreeWalker(document.querySelector('.sheet'), NodeFilter.SHOW_TEXT);
        for (let n = w.nextNode(); n; n = w.nextNode()) {
          const i = n.data.indexOf(needle);
          if (i >= 0) return [n, end ? i + needle.length : i];
        }
      };
      const [n1, o1] = find(a, false), [n2, o2] = find(b, true);
      s.el.focus();
      getSelection().setBaseAndExtent(n1, o1, n2, o2);
      s.el.dispatchEvent(new KeyboardEvent('keydown', { key: 'Delete', bubbles: true, cancelable: true }));
      s.close();
      return now.includes('%%') && !now.includes(a);
    }, [text, startWord, endWord]), true, 'hidden %% comment stays on removal up to paragraph end: ' + text);
  }),
  t.runner.check('restoreRemoval three-way merges external and later edits, and falls back beside its neighbour on conflict', async () => {
    const p = await lay('');
    const res = await p.evaluate(async () => {
      const { restoreRemoval } = await import('/ui/js/mind/choose.js');
      const before = 'One.\n\nTwo.\n\nThree.\n\nFour.\n';
      const after = 'One.\n\nFour.\n';
      const rec = { before, after, removed: 'Two.\n\nThree.', anchorBefore: 'One.', anchorAfter: 'Four.', whole: true };
      const withExternal = restoreRemoval(rec, 'One.\n\nFour.\n\nFive from disk.\n');
      const withTyping = restoreRemoval(rec, 'One.\n\nFour with extra words.\n');
      // Overlapping edit on the exact same boundary / emptied note -> fallback places piece beside neighbour, never nothing
      const conflictRec = { before: 'Alpha.\n\nBeta.\n\nGamma.\n', after: 'Alpha.\n\nGamma.\n', removed: 'Beta.', anchorBefore: 'Alpha.', anchorAfter: 'Gamma.', whole: true };
      const onConflict = restoreRemoval(conflictRec, 'Alpha.\n\nInserted right here.\n\nGamma.\n');
      const crlfBom = restoreRemoval(
        { before: '\uFEFFOne.\r\n\r\nTwo.\r\n\r\nThree.\r\n', after: '\uFEFFOne.\r\n\r\nThree.\r\n', removed: 'Two.', anchorBefore: 'One.', anchorAfter: 'Three.', whole: true },
        '\uFEFFOne.\r\n\r\nThree.\r\n\r\nFour.\r\n',
      );
      // Cross-paragraph cut leaving a joined line: typing after, before, or inside the joined line still restores both paragraphs whole
      const pBefore = 'Morning came over the quay and the boats went out. The keeper slept.\n\nAt noon the wind turned and the boats came back. The lamps were lit.';
      const pAfter = 'Morning came over the quay came back. The lamps were lit.';
      const pRec = {
        before: pBefore,
        after: pAfter,
        removed: 'and the boats went out. The keeper slept.\n\nAt noon the wind turned and the boats ',
        anchorBefore: 'Morning came over the quay',
        anchorAfter: 'came back. The lamps were lit.',
        whole: false,
      };
      const typedAfter = restoreRemoval(pRec, pAfter + ' Then rain.');
      const typedBefore = restoreRemoval(pRec, 'Early ' + pAfter);
      const typedInside = restoreRemoval(pRec, 'Morning came over the old quay came back. The bright lamps were lit.');
      // Several cuts in a row: second cut restored, then first cut restored on top of that
      const multi0 = 'Alpha starts here and ends there.\n\nBeta follows soon. Gamma holds on.\n\nDelta closes cleanly.';
      const multi1 = 'Alpha starts here Gamma holds on.\n\nDelta closes cleanly.';
      const multi2 = 'Alpha starts here Gamma holds on.\n\nDelta cleanly.';
      const rec1 = { before: multi0, after: multi1, removed: 'and ends there.\n\nBeta follows soon. ', anchorBefore: 'Alpha starts here', anchorAfter: 'Gamma holds on.', whole: false };
      const rec2 = { before: multi1, after: multi2, removed: 'closes ', anchorBefore: 'Delta', anchorAfter: 'cleanly.', whole: false };
      const afterStep2 = restoreRemoval(rec2, multi2 + ' Tonight.');
      const afterStep1 = restoreRemoval(rec1, afterStep2);
      return { withExternal, withTyping, onConflict, crlfBom, typedAfter, typedBefore, typedInside, afterStep2, afterStep1 };
    });
    equal(res.withExternal, 'One.\n\nTwo.\n\nThree.\n\nFour.\n\nFive from disk.\n', 'external line kept alongside restored paragraphs');
    equal(res.withTyping, 'One.\n\nTwo.\n\nThree.\n\nFour with extra words.\n', 'later typed words kept alongside restored paragraphs');
    ok(res.onConflict.includes('Beta.') && res.onConflict.includes('Inserted right here.') && res.onConflict.includes('Alpha.') && res.onConflict.includes('Gamma.'), 'conflict fallback keeps both pieces: ' + JSON.stringify(res.onConflict));
    equal(res.crlfBom, '\uFEFFOne.\r\n\r\nTwo.\r\n\r\nThree.\r\n\r\nFour.\r\n', 'CRLF and UTF-8 BOM preserved');
    equal(
      res.typedAfter,
      'Morning came over the quay and the boats went out. The keeper slept.\n\nAt noon the wind turned and the boats came back. The lamps were lit. Then rain.',
      'typing after joined line restores both paragraphs whole',
    );
    equal(
      res.typedBefore,
      'Early Morning came over the quay and the boats went out. The keeper slept.\n\nAt noon the wind turned and the boats came back. The lamps were lit.',
      'typing before joined line restores both paragraphs whole',
    );
    equal(
      res.typedInside,
      'Morning came over the old quay and the boats went out. The keeper slept.\n\nAt noon the wind turned and the boats came back. The bright lamps were lit.',
      'typing inside joined line restores both paragraphs whole',
    );
    equal(res.afterStep2, 'Alpha starts here Gamma holds on.\n\nDelta closes cleanly. Tonight.', 'second cut restored with trailing words');
    equal(res.afterStep1, 'Alpha starts here and ends there.\n\nBeta follows soon. Gamma holds on.\n\nDelta closes cleanly. Tonight.', 'first cut restored after second cut');
  }),
  t.runner.check('two thousand choices at random: what goes is what was chosen, what is copied is the same, and undo is exact', async () => {
    const p = await lay(''), out = await p.evaluate(async ([seed, many]) => {
      const { sheet } = await import('/ui/js/mind/sheet.js'), { lettersIn } = await import('/ui/js/mind/places.js');
      const rnd = (n) => { seed = (seed + 0x6D2B79F5) | 0; let t = Math.imul(seed ^ (seed >>> 15), 1 | seed); t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t; return Math.floor(((t ^ (t >>> 14)) >>> 0) / 4294967296 * n); }, pick = (l) => l[rnd(l.length)];
      let w = 0; const word = () => { let n = ++w, s = ''; do { s += 'bdfgklmnprst'[n % 12] + 'aeiou'[n % 5]; n = Math.floor(n / 12); } while (n); return s; }, some = (n) => Array.from({ length: 1 + rnd(n) }, word).join(' ');
      const bit = () => pick([() => some(3), () => some(3), () => '**' + some(3) + '**', () => '*' + some(2) + '*', () => '==' + some(2) + '==', () => '~~' + some(2) + '~~', () => '**' + some(1) + ' *' + some(2) + '* ' + some(1) + '**', () => '`' + some(2) + '`', () => '[[' + word() + ']]', () => `[[F/${word()}|${some(2)}]]`, () => `[${some(2)}](https://a.b/c)`, () => 'https://www.a.b/' + word(), () => '#t' + word(), () => '![[' + word() + ']]', () => '$x^2$', () => `[${some(2)}][1]`, () => `<u>${some(2)}</u>`, () => `<b>${some(2)}</b>`, () => `<del>${some(1)}</del>`, () => '&amp;'])();
      const line = () => Array.from({ length: 1 + rnd(4) }, bit).join(' ');
      const block = () => pick([line, line, line, () => line() + '\n' + line(), () => '#'.repeat(1 + rnd(3)) + ' ' + some(3), () => some(3) + pick(['', '', ' ^' + word(), ' <!-- ' + word() + ' -->']) + '\n' + pick(['===', '---']), () => '> ' + some(2) + '\n> ===\n>\n> ' + line() + pick(['', '\n>\n> ' + some(2) + '\n> ---']), () => { let d = 0; return Array.from({ length: 1 + rnd(4) }, (_, i) => { d = i ? Math.max(0, Math.min(d + 1, d - 1 + rnd(3))) : 0; return '  '.repeat(d) + '- ' + pick(['', '', '[ ] ', '[x] ']) + line(); }).join('\n'); }, () => Array.from({ length: 2 + rnd(3) }, (_, i) => `${i + 1}. ${line()}`).join('\n'), () => '> ' + line() + '\n> ' + line(), () => '> [!note] ' + some(2) + '\n> ' + line(), () => '```\n' + some(3) + '\n' + some(2) + '\n```', () => '| a | b |\n| --- | --- |\n| ' + word() + ' | ' + word() + ' |', () => '---', () => '$$\nx\n$$'])();
      const d = document.getElementById('d'), log = [], BY = '[1]: https://a.b/d'; let ops = 0;
      while (ops < many && log.length < 3) {
        const src = Array.from({ length: 1 + rnd(6) }, block).join('\n\n').replace(/^(?=---\n[^]*\n---(\n|$))/, 'So:\n\n' /* or they are its properties */).replace(/^(?=[^]*\]\[1\])([^]*)$/, '$1\n\n' + BY) + pick(['', '\n']); let now = src; const s = sheet({ text: src, ctx, onChange: (x) => { now = x; } }); d.replaceChildren(s.el);
        for (let k = 0; k < 3; k++) {
          s.close(); const was = s.text(), all = lettersIn(s.el), nodes = [], walk = document.createTreeWalker(s.el, NodeFilter.SHOW_TEXT); for (let x = walk.nextNode(); x; x = walk.nextNode()) if (x.data.trim()) nodes.push(x); if (!nodes.length) break;
          const a = pick(nodes), b = pick(nodes), i = rnd(a.length + 1), j = rnd(b.length + 1); s.el.focus(); getSelection().setBaseAndExtent(a, i, b, j); dispatchEvent(new PointerEvent('pointerup')); if (getSelection().isCollapsed) continue;   // what can only go whole is chosen whole by then
          const r = getSelection().getRangeAt(0), at = (node, off) => { const c = document.createRange(); c.setStart(node, off); let n = 0; for (const x of all.runs) { if (x.node === node) return x.n + x.at.filter((y) => y < off).length; if (x.node.nodeType === 1 && x.node.contains(node)) return x.n + (off === 0 ? 0 : off === node.length ? 1 : NaN); /* never in the middle of one */ const text = x.node.nodeType === 3, up = text ? x.node : x.node.parentNode, after = text ? x.node.length : [...up.childNodes].indexOf(x.node) + 1; if (c.comparePoint(up, after) > 0) return n; n = x.n + x.at.length; } return n; };
          const n1 = at(r.startContainer, r.startOffset), n2 = at(r.endContainer, r.endOffset), data = new DataTransfer(); s.el.dispatchEvent(new ClipboardEvent('copy', { clipboardData: data, bubbles: true, cancelable: true })); const copied = data.getData('text/plain'), heads = () => [...s.el.querySelectorAll('h1, h2, h3, h4, h5, h6')].map((x) => x.tagName + lettersIn(x).text), own = heads().map((x) => [x, all.text.indexOf(x.slice(2))]).find(([x, i]) => (i < n1 && n1 <= i + x.length - 2) || (i === n1 && n2 < i + x.length - 2 && (r.startContainer.closest ? r.startContainer : r.startContainer.parentElement).closest('h1, h2, h3, h4, h5, h6')));
          s.el.dispatchEvent(new KeyboardEvent('keydown', { key: 'Delete', bubbles: true, cancelable: true })); ops++; const open = s.isOpen(); s.close(); const stays = !own || heads().some((x) => (own[1] < n1 ? x.startsWith(own[0].slice(0, 2 + n1 - own[1])) : x.endsWith(own[0].slice(2 + n2 - own[1]).trim()))); const got = lettersIn(s.el).text, res = s.text(); let why = '';
          if (res === was) { if (n2 > n1 && open) why = 'nothing went'; }
          else { const named = /\]\[1\]/, lost = named.test(was) && !res.includes('\n' + BY); /* without its address a link is words */ if (!lost && got !== all.text.slice(0, n1) + all.text.slice(n2) && !/[^\s(]https:\/\/www|https:\/\/www\.a\.b\/\w*[^\w\s]|\[!note\] *\n/.test(res)) why = 'other letters went'; /* joined to an address, words are part of it; and a note without a title is called by its kind */ const more = named.test(copied) && !copied.includes('\n' + BY) ? '\n\n' + BY : '', c = sheet({ text: copied + more, ctx, onChange() {} }), cl = lettersIn(c.el).text; c.destroy(); if (cl !== all.text.slice(n1, n2) + (more && BY.replace(' https://', ''))) why ||= 'copied otherwise'; if (!stays) why ||= 'a heading is none any more'; if (/\n{4}/.test(res)) why ||= 'a gap is left'; }
          if (res !== was) { s.el.dispatchEvent(new KeyboardEvent('keydown', { key: 'z', ctrlKey: true, bubbles: true, cancelable: true })); if (s.text() !== was || now !== was) why ||= 'undo'; }
          if (why) { log.push({ why, was, chosen: all.text.slice(n1, n2), copied, res }); break; }
        }
        s.destroy();
      }
      return { ops, log };
    }, [Number(process.env.SEED) || 1, Number(process.env.MANY) || 2000]);
    ok(!out.log.length, `after ${out.ops}: ` + out.log.map((l) => JSON.stringify(l)).join('\n'));
  }),
]);
await t.finish();
