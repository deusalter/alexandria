// What comes into the Studio from other programs. The samples are written the way Word, LibreOffice, Google Docs, a
// mail program, a web page and a program for code put things on the clipboard; the words in them are invented.
import { openBare, equal } from './helpers/bare.mjs';

const t = await openBare(['css/shell.css', 'css/scale.css']);
const p = await t.page({ body: '<div id="d" style="width:700px;height:600px;overflow:auto"></div>' });
await p.evaluate(async () => {
  window.H = await import('/ui/js/from-html.js'); window.M = await import('/ui/studio/text.js'); window.E = await import('/ui/studio/editor.js'); window.K = await import('/ui/vendor/codemirror/commands.js');
  window.fresh = (texts, title = 'C') => { window.ed?.destroy(); window.ed = E.makeEditor({ parent: document.getElementById('d'), doc: M.join(Object.keys(texts).map((k) => ({ kind: 'chapter', n: +k, title })), texts) }); window.v = ed.view; v.focus(); };
  window.all = () => Object.fromEntries(M.sections(v.state).map((s) => ['0' + s.n, M.bodyOf(v.state, s)]));
  window.paste = (html, plain) => { const c = new DataTransfer(); if (html) c.setData('text/html', html); c.setData('text/plain', plain); v.contentDOM.dispatchEvent(new ClipboardEvent('paste', { clipboardData: c, bubbles: true, cancelable: true })); };
});
const of = (html, plain = '', o) => p.evaluate(([html, plain, o]) => H.markdownOf(html, plain, o), [html, plain, o]);

const WORD = `<html xmlns:o="urn:schemas-microsoft-com:office:office" xmlns:w="urn:schemas-microsoft-com:office:word"><head><meta name=Generator content="Microsoft Word 15"><style><!-- p.MsoNormal {margin:0cm; font-size:12.0pt;} --></style><!--[if gte mso 9]><xml><w:WordDocument/></xml><![endif]--></head><body lang=EN-GB style='tab-interval:36.0pt'><!--StartFragment-->
<h2>The Lamp<o:p></o:p></h2>
<p class=MsoNormal><span lang=EN-US>She had <i>not</i> been <b>asked</b>, and
said so.<a style='mso-footnote-id:ftn1' href="#_ftn1" name="_ftnref1" title=""><span class=MsoFootnoteReference><span style='mso-special-character:footnote'><![if !supportFootnotes]><span class=MsoFootnoteReference><span style='font-size:12.0pt'>[1]</span></span><![endif]></span></span></a> Then she left.<o:p></o:p></span></p>
<p class=MsoNormal><o:p>&nbsp;</o:p></p>
<p class=MsoQuote>A light that is counted is a light that is kept.<o:p></o:p></p>
<p class=MsoNormal align=center style='text-align:center'>* * *<o:p></o:p></p>
<p class=MsoListParagraphCxSpFirst style='text-indent:-18.0pt;mso-list:l0 level1 lfo1'><![if !supportLists]><span style='font-family:Symbol'><span style='mso-list:Ignore'>·<span style='font:7.0pt "Times New Roman"'>&nbsp;&nbsp; </span></span></span><![endif]>oil<o:p></o:p></p>
<p class=MsoListParagraphCxSpLast style='text-indent:-18.0pt;mso-list:l0 level1 lfo1'><![if !supportLists]><span style='mso-list:Ignore'>·<span>&nbsp;</span></span><![endif]>wick<o:p></o:p></p>
<!--EndFragment--><div style='mso-element:footnote-list'><![if !supportFootnotes]><br clear=all><hr align=left size=1 width="33%"><![endif]><div style='mso-element:footnote' id=ftn1><p class=MsoFootnoteText><a style='mso-footnote-id:ftn1' href="#_ftnref1" name="_ftn1" title=""><span class=MsoFootnoteReference>[1]</span></a><span lang=EN-US> Letter of <i>May</i>.<o:p></o:p></span></p></div></div></body></html>`;

await Promise.all([
  t.runner.check('Word: a heading, italics, a quotation, a break, a list and a real footnote', async () => {
    equal(await of(WORD), '## The Lamp\n\nShe had *not* been **asked**, and said so.[^1] Then she left.\n\n> A light that is counted is a light that is kept.\n\n* * *\n\n- oil\n- wick\n\n[^1]: Letter of *May*.', 'as Markdown');
    equal(await of('<p class=MsoNormal>One<o:p></o:p></p><p class=MsoNormal>Two<o:p></o:p></p>', 'One\r\nTwo\r\n'), 'One\n\nTwo', 'paragraphs are paragraphs, not lines');
    equal(await of("<p class=MsoNormal>Said:</p><p class=MsoNormal style='margin-left:36.0pt'>Set apart.</p><p class=MsoNormal>On.</p>"), 'Said:\n\n> Set apart.\n\nOn.', 'a paragraph set in');
  }),
  t.runner.check('Word: what somebody said beside the text stands beside it with a name, and what was taken out stays out', async () => {
    const said = (n, who, words) => `<div style='mso-element:comment'><div id="_com_${n}" class=msocomtxt><span style='mso-comment-author:"${who}"'><a name="_msocom_${n}"></a></span><p class=MsoCommentText><span class=MsoCommentReference><span style='font-size:8.0pt'><span style='mso-special-character:comment'>&nbsp;<a class=msocomoff href="#_msoanchor_${n}">[X${n}]</a></span></span></span>${words}</p></div></div>`;
    const anchor = (n) => `<span class=MsoCommentReference><span style='font-size:8.0pt'><a class=msocomanchor id="_anchor_${n}" href="#_msocom_${n}" name="_msoanchor_${n}">[X${n}]</a><span style='mso-special-character:comment'>&nbsp;</span></span></span>`;
    equal(await of(`<p class=MsoNormal>He <a style='mso-comment-reference:X_1'>went home</a>${anchor(1)} at noon${anchor(2)}.</p><p class=MsoNormal>Nobody saw.</p><div style='mso-element:comment-list'><hr class=msocomoff>${said(1, 'Ada Holm', 'Is this <b>right</b>?</p><p class=MsoCommentText>Which --&gt; home?')}${said(2, 'Ada Holm', '')}</div>`),
      'He went home<!-- Ada Holm: Is this right? Which -- > home? --> at noon.\n\nNobody saw.', 'comments');
    equal(await of('<p class=MsoNormal>He <del cite="mailto:Ada" datetime="2026-01-02T10:00"><span>went</span></del><ins cite="mailto:Ada" datetime="2026-01-02T10:00">ran</ins> home.</p>'), 'He ran home.', 'taken out');
    equal(await of(`<p>Dark<del datetime="2026"> sea<a href="#_ftn1" name="_ftnref1">[1]</a></del> <i>was</i>.</p><div style='mso-element:footnote' id=ftn1><p><a href="#_ftnref1" name="_ftn1">[1]</a> Of old.</p></div>`), 'Dark *was*.', 'with its footnote');
    equal(await of('<p>He <del>went</del> <i>ran</i>.</p>'), 'He went *ran*.', 'words struck through on a page are words');
  }),
  t.runner.check('Word: a style of your own is what it looks like, and one of Word’s own is what it is called', async () => {
    const css = '<style><!-- p.MsoNormal, li.MsoNormal {margin:0cm; font-size:12pt} p.MsoQuote {margin-left:43pt; font-style:italic} p.MsoListParagraph {margin-left:36pt} span.Thought {mso-style-name:Thought; font-style:italic} span.Loud {font-weight:bold} p.Letter {margin-left:36pt} @import url("https://example.org/x.css"); --></style>';
    equal(await of(`<html><head>${css}</head><body><p class=MsoNormal>It was <span class=Thought>hers</span>, <span class=Loud>all</span> <span class=Thought>of <span style='font-style:normal'>it</span></span>.</p><p class=Letter>Dear you.</p><p class=MsoQuote>Said once.</p><p class=MsoListParagraph>On.</p></body></html>`), 'It was *hers*, **all** *of* it.\n\n> Dear you.\n\n> Said once.\n\nOn.', 'styles');
    equal(await of("<style>p.Mine {margin-left:36pt}</style><p class=Mine>One<a href='#_ftn1' name='_ftnref1'>[1]</a>.</p><p class=Mine>Two.</p><div style='mso-element:footnote' id=ftn1><p class=MsoFootnoteText><a href='#_ftnref1' name='_ftn1'>[1]</a> Of old.</p></div>"), 'One[^1].\n\nTwo.\n\n[^1]: Of old.', 'set in throughout is no quotation, also with a footnote');
  }),
  t.runner.check('scenes stay parted: by an ornament, and by an empty line where paragraphs have none between them', async () => {
    const line = 'The light went round and nobody counted it that night, not even she.', p1 = `<p class=MsoNormal>${line}</p>`, gap = '<p class=MsoNormal><o:p>&nbsp;</o:p></p>', all = (md) => md.split('\n\n').map((x) => (x === line ? 'p' : x)).join(' ');
    for (const sign of ['⁂', '* * * *', '~ ~ ~', '---', '# # #']) equal(await of(`<p>One</p><p align=center>${sign}</p><p>Two</p>`), 'One\n\n***\n\nTwo', sign);
    equal(all(await of(p1.repeat(4) + gap + p1.repeat(3) + gap + gap)), 'p p p p *** p p p', 'Word'); equal(all(await of(`<b style="font-weight:normal" id="docs-internal-guid-1">${p1.repeat(3)}<br>${p1.repeat(4)}</b>`)), 'p p p *** p p p p', 'Google Docs');
    equal(all(await of((p1 + gap).repeat(8))), 'p p p p p p p p', 'an empty line after every one is only room'); equal(all(await of(p1.repeat(6) + gap + '<h2>Next</h2>' + p1)), 'p p p p p p ## Next p', 'and so it is before a heading');
    equal(await of(`${'<p>A short line</p>'.repeat(6)}${gap}<p>Another</p>`), 'A short line\n\n'.repeat(6) + 'Another', 'verses have no scenes'); equal(all(await of(p1.repeat(4) + '<p><img src="x.png"></p>' + p1.repeat(4))), 'p p p p p p p p', 'nor has a picture');
  }),
  t.runner.check('LibreOffice, Google Docs and the web', async () => {
    equal(await of('<p>Dark<a class="sdfootnoteanc" name="sdfootnote1anc" href="#sdfootnote1sym"><sup>1</sup></a>.</p><div id="sdfootnote1"><p class="sdfootnote"><a class="sdfootnotesym" name="sdfootnote1sym" href="#sdfootnote1anc">1</a>Of the moon.</p></div>'), 'Dark[^1].\n\n[^1]: Of the moon.', 'LibreOffice');
    equal(await of('<meta charset="utf-8"><b style="font-weight:normal;" id="docs-internal-guid-1"><h1 dir="ltr"><span style="font-weight:400">Salt</span></h1><p dir="ltr"><span style="font-style:normal">It was </span><span style="font-style:italic">hers</span><span style="font-weight:700;font-style:normal">, all of it</span><span>.</span></p><br><p dir="ltr"><span>Next.</span></p></b><br class="Apple-interchange-newline">'), '# Salt\n\nIt was *hers*, all of it.\n\nNext.', 'Google Docs');
    equal(await of('<h3>Lights</h3><p>A <em>fixed</em> light<sup id="cite_ref-1"><a href="#cite_note-1">[1]</a></sup> and a <a href="https://example.org/a_(b)">list</a>.</p><blockquote><p>One line<br>and another</p><p>More</p></blockquote><ol start="3"><li>three</li><li>four<ul><li>deep</li></ul></li></ol><hr><table><tr><th>Name</th><th>Range</th></tr><tr><td>Low | High</td><td><i>12</i></td></tr></table><script>alert(1)</script><p style="display:none">hidden</p>'),
      '### Lights\n\nA *fixed* light[1] and a list.\n\n> One line\n> and another\n\n> More\n\n3. three\n4. four\n  - deep\n\n***\n\n| Name | Range |\n| --- | --- |\n| Low \\| High | *12* |', 'the web');
    equal(await of('<p>A <a href="https://example.org/a_(b)">list</a> of <i>ships</i></p>', '', { links: true }), 'A [list](https://example.org/a_%28b%29) of *ships*', 'links, where they are kept');
    equal(await of('<div>Dear you,</div><div><br></div><div>first line</div><div>second line</div><div><br></div><div>Bye</div>'), 'Dear you,\n\nfirst line\nsecond line\n\nBye', 'a mail');
    equal(await of('<p>So:</p><pre>one  line\nand another</pre>'), 'So:\n\none line\nand another', 'lines that are lines'); equal(await of('<ol><li><p>First</p><p>Second</p></li><li><p>Third</p></li></ol>'), '1. First Second\n2. Third', 'an item of two paragraphs has one number');
    equal(await of("<p>One</p><p style='margin-left:-24.0pt'>Hangs out.</p><p>Two</p><p style='margin-left:36.0pt'>Set apart.</p>"), 'One\n\nHangs out.\n\nTwo\n\n> Set apart.', 'a line that hangs out makes no quotation of the others');
  }),
  t.runner.check('signs that are seen in the other program are words, and the form around them stays', async () => {
    equal(await of('<div>Hello <i>friend</i>,</div><div><br></div><div>My <b>reply</b>.</div><blockquote><div>Earlier message</div></blockquote>', 'Hello friend,\n\nMy reply.\n\n> Earlier message'), 'Hello *friend*,\n\nMy **reply**.\n\n> Earlier message', 'an answer to a mail');
    equal(await of('<p class=MsoNormal># 1 <i>priority</i> (*see note*)</p><table><tr><td>Share</td><td>&gt; 50%</td></tr><tr><td><b>All</b></td><td>[[x]]</td></tr></table>', '# 1 priority (*see note*)\r\nShare\t> 50%\r\nAll\t[[x]]\r\n'), '\\# 1 *priority* (\\*see note\\*)\n\n| Share | > 50% |\n| --- | --- |\n| **All** | [[x]] |', 'Word');
    equal(await of('<p>He <i>left</i> [@holm1951, 12].</p>', 'He left [@holm1951, 12].'), 'He *left* [@holm1951, 12].', 'a citation written by hand is one here too');
  }),
  t.runner.check('a number that leads down the page is a footnote only when something there leads back to it', async () => {
    equal(await of('<p id="top"><a href="#top">Up</a></p><p>Two parts: <a href="#sec1">1</a> and <a href="#sec2">2</a>.</p><div id="sec1"><h2>One</h2><p>First.</p></div><div id="sec2"><p>Second.</p><p><a href="#top">Back to top</a></p></div>'), 'Up\n\nTwo parts: 1 and 2.\n\n## One\n\nFirst.\n\nSecond.\n\nBack to top', 'the parts of a page stay where they are');
    equal(await of('<p>Dark<sup id="cite_ref-1"><a href="#cite_note-1">[1]</a></sup>, and dark again<sup id="cite_ref-1b"><a href="#cite_note-1">[1]</a></sup>.</p><ol><li id="cite_note-1"><a href="#cite_ref-1">a</a> <a href="#cite_ref-1b">b</a> Of the moon.</li></ol>'), 'Dark[^1], and dark again[^1].\n\n[^1]: Of the moon.', 'one note with two numbers');
  }),
  t.runner.check('spaces stay outside the signs, a star that is only a star stays one, and what is Markdown or code already comes as it is', async () => {
    equal(await of('<p>so<i> it was </i>said, 5 *6 and _that_ <b><i>all</i></b> <i> </i>#1</p>'), 'so *it was* said, 5 \\*6 and \\_that_ ***all*** #1', 'signs'); for (const plain of ['', '# not a name\n> nor said\n***']) equal(await of('<p># not a name</p><p>&gt; nor said</p><p>***</p>', plain), '\\# not a name\n\n\\> nor said\n\n***', 'at the beginning of a line'); equal(await of('<p>One<br># two<br>&gt; three</p><p>x</p>'), 'One\n\\# two\n\\> three\n\nx', 'and after a break');
    equal(await of('<p><i><span>Hello</span> <span>world</span></i> <b>and</b> <b>on</b></p>'), '*Hello world* **and on**', 'a space between two of a kind'); equal(await of('<i> not </i>', ' not '), ' *not* ', 'the space that was chosen with a word'); equal(await of('<p><i>not</i></p>', 'not\r\n'), '*not*', 'and no other');
    for (const [html, plain] of [['<p>plain words</p>', 'plain words'], ['<span>plain</span>', 'plain'], ['', 'x'], ['<p>a <em>b</em></p>', 'a *b*'], ['<h2>T</h2><p>x</p>', '## T\n\nx'], ['<p>“<i>Salt</i>.” Holm, <i>The Dark Coast</i>, 12.</p>', '“Salt.” [@holm1951, 12]'], ['<p>“<i>Salt</i>.”</p>', '“Salt.” <!-- ax-quote id="q" -->'], ['<div style="font-family: Consolas, monospace;white-space: pre;"><div><span style="font-weight: bold;">let</span> x</div><div>y</div></div>', 'let x\ny']]) equal(await of(html, plain), null, plain);
  }),
  t.runner.check('in the Studio: it lands with its footnote under a free number, a name gets no signs, plain text comes as before, and one undo each', async () => {
    const got = await p.evaluate((WORD) => { const out = [], WAS = { '01': 'Here[^1].\n\nNext.\n\n[^1]: Mine.' }, one = (f) => { fresh(WAS); f(); out.push(all()['01']); K.undo(v); out.push(all()['01'] === WAS['01']); }, end = () => v.dispatch({ selection: { anchor: v.state.doc.toString().indexOf('Next.') + 5 } });
      one(() => { end(); paste('<p> She had <i>not</i><a href="#n1" id="r1"><sup>1</sup></a>.</p><ol><li id="n1">Never. <a href="#r1">↩</a></li></ol>', 'She had not1.'); }); one(() => { end(); paste('', ' *Plain*\nline.'); });
      fresh({ '01': '' }, ''); paste('<h1>Low Water</h1><p>It <i>was</i> out.</p>', 'Low Water\nIt was out.'); const s = M.section(v.state, 0); out.push([s.title, all()['01']]);
      for (const at of ['end', 'all']) { fresh({ '01': 'Was here.' }, 'Old Name'); const n = M.section(v.state, 0); v.dispatch({ selection: at === 'end' ? { anchor: n.head } : { anchor: n.name, head: n.head } }); paste('<h2>The Lamp</h2><p>She had <i>not</i> been asked.</p>', 'The Lamp\nShe had not been asked.'); out.push([M.section(v.state, 0).title, all()['01']]); } return out; }, WORD);
    equal(got, ['Here[^1].\n\nNext.She had *not*[^2].\n\n[^1]: Mine.\n[^2]: Never.', true, 'Here[^1].\n\nNext. *Plain*\nline.\n\n[^1]: Mine.', true, ['Low Water', 'It *was* out.'], ['Old Name', '## The Lamp\n\nShe had *not* been asked.\n\nWas here.'], ['The Lamp', 'She had *not* been asked.\n\nWas here.']], 'in the text');
  }),
  t.runner.check('a heading, a quotation or a list pasted into a paragraph stands on lines of its own, and one undo takes it back', async () => {
    const p2 = await t.page({ body: '<div id="d" style="width:700px;height:600px;overflow:auto"></div>' }), got = await p2.evaluate(async () => {
      const M = await import('/ui/studio/text.js'), E = await import('/ui/studio/editor.js'), K = await import('/ui/vendor/codemirror/commands.js'), out = [];
      for (const [at, html] of [[10, '<h2>Low</h2><p>It <i>was</i>.</p>'], [4, '<blockquote>Said.</blockquote>'], [4, '<ul><li>oil</li><li>wick</li></ul>'], [0, '<h2>Low</h2><p>On</p>'], [4, '<p>a <i>b</i></p>'], [4, '<p>* * *</p><p>x</p>'], [4, '<p>- said <i>he</i></p>'], [4, '<blockquote>Said<a href="#n1" id="r1"><sup>1</sup></a>.</blockquote><ol><li id="n1">Never. <a href="#r1">↩</a></li></ol>']]) {
        const { view: v } = E.makeEditor({ parent: document.getElementById('d'), doc: M.join([{ kind: 'chapter', n: 1, title: 'C' }], { '01': 'Was  here.' }) }), body = () => M.bodyOf(v.state, M.section(v.state, 0)); v.dispatch({ selection: { anchor: M.section(v.state, 0).body + at } });
        const c = new DataTransfer(); c.setData('text/html', html); c.setData('text/plain', 'x'); v.contentDOM.dispatchEvent(new ClipboardEvent('paste', { clipboardData: c, bubbles: true, cancelable: true })); out.push(body()); K.undo(v); if (body() !== 'Was  here.') out.push('not undone'); v.destroy();
      } return out; });
    equal(got, ['Was  here.\n\n## Low\n\nIt *was*.', 'Was \n\n> Said.\n\n here.', 'Was \n\n- oil\n- wick\n\n here.', '## Low\n\nOnWas  here.', 'Was a *b* here.', 'Was \n\n* * *\n\nx here.', 'Was - said *he* here.', 'Was \n\n> Said[^1].\n\n here.\n\n[^1]: Never.'], 'in the text');
  }),
  t.runner.check('what was said beside the name of a chapter stands at its first words, and never in the name', async () => {
    const p2 = await t.page({ body: '<div id="d" style="width:700px;height:600px;overflow:auto"></div>' }), got = await p2.evaluate(async () => {
      const M = await import('/ui/studio/text.js'), E = await import('/ui/studio/editor.js'), K = await import('/ui/vendor/codemirror/commands.js'), out = [];
      const said = `<a class=msocomanchor href="#_msocom_1" name="_msoanchor_1">[A1]</a>`, end = `<div style='mso-element:comment-list'><div style='mso-element:comment'><div id="_com_1"><span style='mso-comment-author:"Ada"'><a name="_msocom_1"></a></span><p class=MsoCommentText>Dull.</p></div></div></div>`;
      for (const [title, was, html, all] of [['', '', `<h1>The Lamp${said}</h1><p>It <i>was</i>.</p>`], ['', '', `<h1>The Lamp${said}</h1><h2>One</h2><p>On.</p>`], ['', 'Was here.', `<p>The <i>Lamp</i>${said}</p>`], ['Old', '## Was', `<h1>The Lamp${said}</h1>`, true], ['Old', 'Was here.', `<h1>The Lamp${said}</h1><p>On.</p>`], ['Old', 'Was here.', `<h1>The Lamp${said}</h1><p>It <i>was</i>.</p>`, 'and words'], ['Old', 'Was here.', `<h1>The Lamp${said}</h1>`, 'and words'],
        ['', '', `<p>It <i>was</i> dark${said}.</p><p>On.</p>`], ['', '---\nmood: grey\n---\n\nWas.', `<h1>The Lamp${said}</h1>`]]) {
        const { view: v } = E.makeEditor({ parent: document.getElementById('d'), doc: M.join([{ kind: 'chapter', n: 1, title }, { kind: 'chapter', n: 2, title: 'Next' }], { '01': was, '02': 'Then.' }) }), s = () => M.section(v.state, 0), now = () => [s().title, M.bodyOf(v.state, s())], first = JSON.stringify(now());
        v.dispatch({ selection: { anchor: all ? s().name : s().head, head: all === 'and words' ? s().end : s().head } }); const c = new DataTransfer(); c.setData('text/html', html + end); c.setData('text/plain', 'x'); v.contentDOM.dispatchEvent(new ClipboardEvent('paste', { clipboardData: c, bubbles: true, cancelable: true }));
        out.push(now()); K.undo(v); if (JSON.stringify(now()) !== first) out.push('not undone'); v.destroy();
      } return out; }), note = '<!-- Ada: Dull. -->';
    equal(got, [['The Lamp', note + 'It *was*.'], ['The Lamp', note + '\n\n## One\n\nOn.'], ['The *Lamp*', note + 'Was here.'], ['The Lamp', note + '\n\n## Was'], ['Old', '# The Lamp' + note + '\n\nOn.\n\nWas here.'], ['The Lamp', note + 'It *was*.'], ['The Lamp', note + '\n\n'], ['', `It *was* dark${note}.\n\nOn.`], ['The Lamp', `---\nmood: grey\n---\n${note}\n\n\nWas.`]], 'name and words');
  }),
  t.runner.check('a heading that goes on a name brings no sign, and several paragraphs in the name of a part bring no remark', async () => {
    const p2 = await t.page({ body: '<div id="d" style="width:700px;height:600px;overflow:auto"></div>' }), got = await p2.evaluate(async () => {
      const M = await import('/ui/studio/text.js'), E = await import('/ui/studio/editor.js'), K = await import('/ui/vendor/codemirror/commands.js'), out = [], remark = '<a class=msocomanchor href="#_msocom_1">[A1]</a>', end = '<div style="mso-element:comment-list"><div style="mso-element:comment"><a name="_msocom_1"></a><p>N</p></div></div>';
      const go = (order, texts, choose, html) => { const { view: v } = E.makeEditor({ parent: document.getElementById('d'), doc: M.join(order, texts) }), was = v.state.doc.toString(), l = M.sections(v.state); v.dispatch({ selection: choose(l) }); const c = new DataTransfer(); c.setData('text/html', html); c.setData('text/plain', 'x'); v.contentDOM.dispatchEvent(new ClipboardEvent('paste', { clipboardData: c, bubbles: true, cancelable: true })); out.push(M.sections(v.state).map((s) => s.title), (v.state.doc.toString().match(/<!-- N -->/g) || []).length); K.undo(v); out.push(v.state.doc.toString() === was); v.destroy(); };
      go([{ kind: 'chapter', n: 1, title: 'One: ' }], { '01': 'x' }, ([s]) => ({ anchor: s.head }), '<h1>The Lamp</h1>');
      go([{ kind: 'part', n: 1, title: 'One' }, { kind: 'part', n: 2, title: 'Two' }, { kind: 'chapter', n: 1, title: 'A' }], { '01': 'He went.' }, ([a, , c]) => ({ anchor: a.head, head: c.end }), `<p>It was dark${remark}.</p><p>x <i>y</i>${remark}</p>` + end); return out; });
    equal([got[0], got[1], got[2], got[3].some((x) => x.includes('<!--')), got[4], got[5]], [['One: The Lamp'], 0, true, false, 2, true], 'names, remarks, undone');
  }),
  t.runner.check('wherever it is pasted, no remark is in a name, none is lost, and one undo takes all of it back', async () => {
    const p2 = await t.page({ body: '<div id="d" style="width:700px;height:600px;overflow:auto"></div>' }), wrong = await p2.evaluate(async () => {
      const M = await import('/ui/studio/text.js'), E = await import('/ui/studio/editor.js'), K = await import('/ui/vendor/codemirror/commands.js'), wrong = []; let z = 11; const r = (n) => { z = (z * 1103515245 + 12345) & 0x7fffffff; return Math.floor(z / 0x7fffffff * n); }, pick = (l) => l[r(l.length)];
      const names = ['', 'Old', '# Sign'], bodies = ['', 'Was here.\n\nAnd there[^1].\n\n[^1]: Mine.', '---\nmood: grey\n---\n\nWas.', '## Head\n\nx'], c = (n) => `<a class=msocomanchor href="#_msocom_${n}" name="_a${n}">[A${n}]</a>`;
      const pastes = [[`<h1>The ${c(1)}Lamp${c(2)}</h1>`, 2], [`<h2>The Lamp${c(1)}</h2><p>It <i>was</i>${c(2)}.</p>`, 2], [`<p>It was dark${c(1)}, <i>and</i> late.</p><p>On.</p>`, 1], [`<p>Two<br>lines${c(1)}</p>`, 1], [`<ul><li>a${c(1)}</li><li>b</li></ul>`, 1]];
      for (let k = 0; k < 400; k++) {
        const { view: v } = E.makeEditor({ parent: document.getElementById('d'), doc: M.join([{ kind: 'part', n: 1, title: pick(names) }, { kind: 'chapter', n: 1, title: pick(names) }, { kind: 'chapter', n: 2, title: pick(names) }], { '01': pick(bodies), '02': pick(bodies) }) }), s = pick(M.sections(v.state)), [html, n] = pick(pastes), long = v.state.doc.length;
        const from = pick([s.name, s.head, r(long)]); v.dispatch({ selection: { anchor: from, head: pick([from, s.head, Math.min(long, s.head + r(20)), s.end]) } }); const was = v.state.doc.toString(), d = new DataTransfer(), said = (i) => `<div style='mso-element:comment'><div id="_com_${i}"><a name="_msocom_${i}"></a><p class=MsoCommentText>Said ${i}${k % 3 ? '' : ' at length'.repeat(15)}</p></div></div>`;
        d.setData('text/html', `${html}<div style='mso-element:comment-list'>${said(1)}${n > 1 ? said(2) : ''}</div>`); d.setData('text/plain', 'x'); v.contentDOM.dispatchEvent(new ClipboardEvent('paste', { clipboardData: d, bubbles: true, cancelable: true }));
        const now = v.state.doc.toString(), bad = M.sections(v.state).some((x) => x.title.includes('<!--')) ? 'in a name' : (now.match(/<!-- Said/g) || []).length !== n ? 'lost' : (K.undo(v), v.state.doc.toString() !== was) ? 'not undone' : ''; if (bad) wrong.push([bad, html, was.slice(0, 60)]); v.destroy();
      } return wrong.slice(0, 3); });
    equal(wrong, [], 'what went wrong');
  }),
  t.runner.check('a whole book out of Word is there at once', async () => {
    const ms = await p.evaluate(() => { const one = '<p class=MsoNormal><span lang=EN-US>' + 'The light went round and <i>nobody</i> counted it that night. '.repeat(12) + '<o:p></o:p></span></p>', html = one.repeat(1000); fresh({ '01': '' }); v.dispatch({ selection: { anchor: v.state.doc.length } }); const from = performance.now(); paste(html, 'x\ny'); const n = all()['01'].split('\n\n').length; if (n !== 1000) throw new Error(n + ' paragraphs'); return performance.now() - from; }); if (ms > 4000) throw new Error(`${Math.round(ms)} ms for 130,000 words`);
  }),
]);
await t.finish();
