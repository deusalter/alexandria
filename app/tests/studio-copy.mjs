// What leaves the Studio for other programs: Markdown as before, and beside it the same set in type, with real footnotes
// and with citations as they print. Your notes to self stay here. The words are invented.
import { openBare, equal } from './helpers/bare.mjs';

const t = await openBare(['css/shell.css', 'css/scale.css']);
const p = await t.page({ body: '<div id="d" style="width:700px;height:600px;overflow:auto"></div>' });
await p.evaluate(async () => {
  window.H = await import('/ui/js/from-html.js'); window.T = await import('/ui/studio/to-html.js'); window.M = await import('/ui/studio/text.js'); window.E = await import('/ui/studio/editor.js'); window.K = await import('/ui/vendor/codemirror/commands.js');
  window.fresh = (texts, more = {}) => { window.ed?.destroy(); window.ed = E.makeEditor({ parent: document.getElementById('d'), doc: M.join(Object.keys(texts).map((k) => ({ kind: 'chapter', n: +k, title: 'Name ' + +k })), texts), ...more }); window.v = ed.view; v.focus(); };
  window.all = () => Object.fromEntries(M.sections(v.state).map((s) => ['0' + s.n, M.bodyOf(v.state, s)]));
  window.at = (s) => { const i = v.state.doc.toString().indexOf(s); if (i < 0) throw new Error('not there: ' + s); return i; };
  window.take = (from, to, name = 'copy') => { v.dispatch({ selection: { anchor: from, head: to } }); const c = new DataTransfer(); v.contentDOM.dispatchEvent(name === 'dragstart' ? new DragEvent(name, { dataTransfer: c, bubbles: true, cancelable: true }) : new ClipboardEvent(name, { clipboardData: c, bubbles: true, cancelable: true })); return { plain: c.getData('text/plain').replace(/\r\n/g, '\n'), html: c.getData('text/html') }; };
  window.put = (pos, { plain, html }) => { v.dispatch({ selection: { anchor: pos } }); const c = new DataTransfer(); if (html) c.setData('text/html', html); c.setData('text/plain', plain); v.contentDOM.dispatchEvent(new ClipboardEvent('paste', { clipboardData: c, bubbles: true, cancelable: true })); };
  // What a person sees of it: the letters, without what only Word reads.
  window.seen = (html) => { const d = new DOMParser().parseFromString(html, 'text/html'); const list = d.querySelector('[style*="footnote-list"]'), of = (el) => el ? [...el.querySelectorAll('p, h1, h2, h3, li, td, th')].map((x) => x.textContent.trim()).join(' / ') || el.textContent.trim() : ''; list?.remove(); return [of(d.body), of(list)].filter(Boolean).join(' / '); };
});
const back = (md) => p.evaluate((md) => H.markdownOf((T.htmlOf(md) || '').replace(T.OURS, '')), md);

await Promise.all([
  t.runner.check('italics, headings, quotations, lists, tables, breaks and footnotes come back as they went', async () => {
    const md = '## The Lamp\n\nShe had *not* been **asked**, and ***never*** said so.[^1] Then 5 \\*6 & <b>.\n\n> One line\n> and *another*\n\n> More\n\n* * *\n\n- oil\n- wick\n  - spare\n\nCounted:\n\n3. three\n4. four\n\n| Name | Range |\n| --- | --- |\n| Low \\| High | *12* |\n\nRoses,\nin lines.[^2]\n\n[^1]: Letter of *May*.\n[^2]: Of two.\n\n    Paragraphs.';
    equal(await back(md), md, 'there and back'); equal(await back('One.\n\n- a\n\n- b\n\nTwo'), 'One.\n\n- a\n- b\n\nTwo', 'a list with gaps in it');
    equal(await back('Said it.[^x] Twice[^x].\n\nNo such[^9].\n\n[^x]: Once.'), 'Said it.[^1] Twice1.\n\nNo such\\[^9].\n\n[^1]: Once.', 'a footnote that two numbers show is written once');
  }),
  t.runner.check('a note to self and the mark of a quotation never leave with it', async () => {
    const [html, seen] = await p.evaluate(() => { const html = T.htmlOf('He *left*. <!-- why? --> She stayed <!-- did she --> on<!-- x -->.\n\n<!-- a whole\n\nparagraph -->\n\n“Salt.” <!-- ax-quote id="q-1" work="w" --> So.\n\nA \\<!-- stays.'); return [html, seen(html)]; });
    equal(seen, 'He left. She stayed on. / “Salt.” So. / A <!-- stays.', 'what is read'); for (const x of ['why', 'did she', 'whole', 'ax-quote']) if (html.includes(x)) throw new Error('it holds: ' + x);
    const [gaps, only] = await p.evaluate(() => { const gaps = seen(T.htmlOf('He <!-- n -->*left* and <!-- n -->“said” *so <!-- n -->*<!-- n -->.')); fresh({ '01': 'One.\n\n<!-- rewrite this -->\n\nTwo.' }); const c = take(at('<!--'), at('-->') + 3); return [gaps, [c.plain, c.html === T.OURS]]; });
    equal(gaps, 'He left and “said” so.', 'the words beside it stay apart'); equal(only, ['<!-- rewrite this -->', true], 'one that is copied alone goes to the Studio, and to no other program that takes type');
  }),
  t.runner.check('a citation leaves as it prints: in the line, or as a footnote after the point', async () => {
    const got = await p.evaluate(() => { const note = { raw: '[@holm, 12]', note: true, html: 'Holm, <i>The Dark Coast</i>, 12.' }, line = { raw: '[@holm, 12]', note: false, html: '(Holm 1951, 12)' }, md = 'Dark [@holm, 12]. So *it* was[^a].\n\nNo source [@gone].\n\n[^a]: See [@holm, 12].'; return [[note, { ...note, note: false, html: 'Holm, 12.', alone: true, foot: 'a' }], [line, { ...line, foot: 'a' }], []].map((l) => seen(T.htmlOf(md, l))); });
    equal(got, ['Dark.1 So it was2. / No source [@gone]. / 1 Holm, The Dark Coast, 12. / 2 See Holm, 12.', 'Dark (Holm 1951, 12). So it was1. / No source [@gone]. / 1 See (Holm 1951, 12).', 'Dark [@holm, 12]. So it was1. / No source [@gone]. / 1 See [@holm, 12].'], 'as read');
    const more = await p.evaluate(() => { const a = { raw: '[@a, 1]', note: true, html: 'A.' }, b = { raw: '[@b]', note: true, html: 'B.' }, lind = { raw: '@lind', note: true, html: 'Lind, <i>Salt</i>.', name: 'Lind' }; return [seen(T.htmlOf('Dark [@a, 1] [@b].', [a, b])), seen(T.htmlOf('As @lind argues, @lindgren not.', [lind])), seen(T.htmlOf('As @lind argues.', [{ ...lind, note: false, html: 'Lind (1923)' }]))]; });
    equal(more, ['Dark.1,2 / 1 A. / 2 B.', 'As Lind1 argues, @lindgren not. / 1 Lind, Salt.', 'As Lind (1923) argues.'], 'two side by side, and one in the sentence');
  }),
  t.runner.check('each citation is the one that stands there, though another is written with the same letters', async () => {
    const got = await p.evaluate(() => {
      // As the citations of a manuscript come from the desk: every one with its place, and those in a footnote known by it.
      const cites = (state) => [...state.doc.toString().matchAll(/\[@\w+(?:, \d+)?\]/g)].map((m, k) => { const foot = /^\[\^/.test(state.doc.lineAt(m.index).text); return { from: m.index, to: m.index + m[0].length, raw: m[0], note: !foot, alone: foot, name: '', html: '<i>Work</i> ' + (k + 1) + '.' }; }), out = [];
      fresh({ '01': 'Opening.[^1]\n\n[^1]: See [@holm, 12].', '02': 'Later [@holm, 12].[^1]\n\n[^1]: Or [@holm, 12] again.' }, { cites }); out.push(seen(take(0, v.state.doc.length).html)); const at2 = at('Later') + 2; out.push(seen(take(at2, at2).html)); out.push(seen(take(at('Opening'), at('Opening') + 12).html));
      fresh({ '01': 'First.[^1]\n\nSecond [@holm, 12].\n\n[^1]: See [@holm, 12]. Also [@lind, 4] in it.' }, { cites }); out.push(seen(take(at('First'), at('First') + 10).html), seen(take(at('Second'), at('Second') + 19).html)); return out;
    });
    equal(got, ['Name 1 / Opening.1 / Name 2 / Later.23 / 1 See Work 1. / 2 Work 2. / 3 Or Work 3 again.', 'Later.12 / 1 Work 2. / 2 Or Work 3 again.', 'Opening.1 / 1 See Work 1.', 'First.1 / 1 See Work 2. Also Work 3 in it.', 'Second.1 / 1 Work 1.'], 'as read');
  }),
  t.runner.check('where a paragraph ends, what a caption and an empty footnote look like', async () => {
    const got = await p.evaluate(() => [T.htmlOf('Counted:\n1. one\n2. two').replace(T.OURS, ''), T.htmlOf('In the year\n1951. It was *dark*.').replace(T.OURS, ''), seen(T.htmlOf('So:\n| a | b |\n| --- | --- |\n| c | d |')), T.htmlOf('![A *quiet* harbour](pictures/harbour.png)').replace(T.OURS, ''), seen(T.htmlOf('Word[^1].\n\n[^1]: <!-- secret -->')), (T.htmlOf('Word[^1].\n\n[^1]: <!-- secret -->').match(/MsoFootnoteText/g) || []).length]);
    equal(got, ['<p>Counted:</p>\n<ol><li>one</li><li>two</li></ol>', 'In the year<br>1951. It was <i>dark</i>.', 'So: / a / b / c / d', '<p><i>A </i>quiet<i> harbour</i></p>', 'Word1. / 1', 1], 'as written');
  }),
  t.runner.check('in the Studio: copy, cut and drag bring both; pasted back here it is exactly what it was, notes to self too', async () => {
    const got = await p.evaluate(() => {
      const out = [], A = 'It was *dark*[^1]. <!-- was it? --> So.\n\nPlain words here.\n\nLast.\n\n[^1]: Said Arne.'; const start = () => fresh({ '01': A, '02': 'Next.' });
      start(); let c = take(at('It was'), at('Plain')); out.push(c.plain, seen(c.html)); put(at('Next.'), c); out.push(all()['02']);
      start(); c = take(at('Plain'), at(' here')); out.push([c.plain, c.html]); c = take(at('was *'), at('. <!--')); out.push(/<p[^>]*>was/.test(c.html), c.html.includes('was <i>dark</i>'));
      start(); c = take(at('It was'), at('Plain'), 'cut'); out.push(seen(c.html), all()['01']);
      start(); c = take(at('Last'), v.state.doc.length); out.push(seen(c.html), /<h1>Name 2<\/h1>/.test(c.html), c.plain); return out;
    });
    equal(got, ['It was *dark*[^1]. <!-- was it? --> So.\n\n[^1]: Said Arne.\n\n', 'It was dark1. So. / 1 Said Arne.', 'It was *dark*[^1]. <!-- was it? --> So.\n\nNext.\n\n[^1]: Said Arne.', ['Plain words', ''], false, true, 'It was dark1. So. / 1 Said Arne.', 'Plain words here.\n\nLast.', 'Last. / Name 2 / Next.', true, 'Last.\n\nName 2\nNext.'], 'what left and what is here');
  }),
  t.runner.check('a whole novel is copied at once', async () => {
    const ms = await p.evaluate(() => { const one = 'The light went round and *nobody* counted it that night.[^1] '.repeat(1) + 'And so on, and so on, to the end of the watch. '.repeat(10), texts = {}; for (let i = 1; i <= 40; i++) texts[String(i).padStart(2, '0')] = Array(30).fill(one).join('\n\n') + '\n\n[^1]: Said Arne.'; fresh(texts); const from = performance.now(), c = take(0, v.state.doc.length); if ((c.html.match(/<h1>/g) || []).length !== 40) throw new Error('names: ' + (c.html.match(/<h1>/g) || []).length + ' ' + c.html.slice(0, 300) + ' … ' + c.plain.slice(0, 60)); return performance.now() - from; }); if (ms > 3000) throw new Error(`${Math.round(ms)} ms for 120,000 words`);
  }),
]);
await t.finish();
