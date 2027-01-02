// The dress of words: unclosed paragraph-opening emphasis, underline, highlight, inline HTML tags, strikethrough,
// small capitals, all surfaces reading through setting.js, file immutability, and 100,000-word typing speed.
import { openBare, equal, ok } from './helpers/bare.mjs';

const t = await openBare(['css/shell.css', 'css/scale.css', 'css/desk.css', 'css/mind.css', 'css/page.css']);

// 64+ invented verse & prose cases: [name, input, expectedVisibleLines, expectedClasses, caretRevealCheck?]
// expectedClasses: array of [selector, substringThatMustAppearInIt] or ['!' + selector, substringThatMustNOTAppearInIt]
const CASES = [
  // ---- 1. Unclosed paragraph-opening emphasis ----
  ['single-line unclosed star', '*Rain fell on the lantern', ['Rain fell on the lantern'], [['.ed-em', 'Rain fell on the lantern']], '*Rain fell'],
  ['multi-line unclosed star verse', '*Rain fell on the lantern,\nthe wick drew thin,\nand the harbour slept.', ['Rain fell on the lantern,', 'the wick drew thin,', 'and the harbour slept.'], [['.ed-em', 'Rain fell'], ['.ed-em', 'wick drew'], ['.ed-em', 'harbour slept']], '*Rain fell'],
  ['multi-line unclosed double star', '**Hold the mooring rope\nuntil the bell rings.', ['Hold the mooring rope', 'until the bell rings.'], [['.ed-strong', 'Hold the mooring'], ['.ed-strong', 'bell rings']], '**Hold'],
  ['multi-line unclosed triple star', '***Neither tide nor wind\nwould turn the barge.', ['Neither tide nor wind', 'would turn the barge.'], [['.ed-em', 'Neither tide'], ['.ed-strong', 'Neither tide'], ['.ed-em', 'turn the barge'], ['.ed-strong', 'turn the barge']], '***Neither'],
  ['multi-line unclosed underscore', '_Across the salt flat\nthe reeds leaned east.', ['Across the salt flat', 'the reeds leaned east.'], [['.ed-em', 'Across the salt'], ['.ed-em', 'reeds leaned']], '_Across'],
  ['single-line unclosed bold', '**Watch the shoal', ['Watch the shoal'], [['.ed-strong', 'Watch the shoal']]],
  ['single-line unclosed triple', '***Hard astern', ['Hard astern'], [['.ed-em', 'Hard astern'], ['.ed-strong', 'Hard astern']]],
  ['single-line unclosed underscore', '_Softly now', ['Softly now'], [['.ed-em', 'Softly now']]],
  ['unclosed star stops at blank line', '*First stanza line\nsecond line\n\nPlain prose after.', ['First stanza line', 'second line', 'Plain prose after.'], [['.ed-em', 'First stanza'], ['.ed-em', 'second line'], ['!.ed-em', 'Plain prose']]],
  ['unclosed bold stops at blank line', '**First bold line\nstill bold\n\nPlain prose after.', ['First bold line', 'still bold', 'Plain prose after.'], [['.ed-strong', 'still bold'], ['!.ed-strong', 'Plain prose']]],
  ['unclosed triple stops at blank line', '***Both here\nand here\n\nPlain prose after.', ['Both here', 'and here', 'Plain prose after.'], [['.ed-em', 'and here'], ['.ed-strong', 'and here'], ['!.ed-em', 'Plain prose'], ['!.ed-strong', 'Plain prose']]],
  ['unclosed underscore stops at blank line', '_One verse\ntwo verse\n\nPlain prose after.', ['One verse', 'two verse', 'Plain prose after.'], [['.ed-em', 'two verse'], ['!.ed-em', 'Plain prose']]],
  ['blockquote unclosed star verse', '> *Oars at rest,\n> the water grey.', ['Oars at rest,', 'the water grey.'], [['.ed-em', 'Oars at rest'], ['.ed-em', 'water grey']]],
  ['blockquote unclosed bold verse', '> **Stand clear\n> of the hawser.', ['Stand clear', 'of the hawser.'], [['.ed-strong', 'Stand clear'], ['.ed-strong', 'hawser']]],
  ['nested blockquote unclosed star', '> > *Deep in the hold\n> > the ballast shifted.', ['Deep in the hold', 'the ballast shifted.'], [['.ed-em', 'Deep in the hold'], ['.ed-em', 'ballast shifted']]],
  ['bullet list unclosed star', '- *First watch\n  and the bell.', ['• First watch', 'and the bell.'], [['.ed-em', 'First watch'], ['.ed-em', 'and the bell']]],
  ['numbered list unclosed star', '1. *North pier\n   beyond the wall.', ['1. North pier', 'beyond the wall.'], [['.ed-em', 'North pier'], ['.ed-em', 'beyond the wall']]],
  ['single-line bullet unclosed star', '- *Lantern oil', ['• Lantern oil'], [['.ed-em', 'Lantern oil']]],
  ['single-line quote unclosed star', '> *Still water', ['Still water'], [['.ed-em', 'Still water']]],
  ['unclosed star before opening quote', '*“Come aboard,” he said\nand raised the lamp.', ['“Come aboard,” he said', 'and raised the lamp.'], [['.ed-em', '“Come aboard,”'], ['.ed-em', 'raised the lamp']]],
  ['unclosed star before em-dash', '*—and then the fog\ncame in.', ['—and then the fog', 'came in.'], [['.ed-em', '—and then the fog'], ['.ed-em', 'came in']]],
  ['unclosed star with nested closed bold', '*The **red** beacon\nlit the quay.', ['The red beacon', 'lit the quay.'], [['.ed-em', 'The '], ['.ed-strong', 'red'], ['.ed-em', 'lit the quay']]],
  ['unclosed bold with nested closed italic', '**The *quiet* jetty\nstayed empty.', ['The quiet jetty', 'stayed empty.'], [['.ed-strong', 'The '], ['.ed-em', 'quiet'], ['.ed-strong', 'stayed empty']]],
  ['triple star partial close leaves bold', '***Very bright* yet steady\non the horizon.', ['Very bright yet steady', 'on the horizon.'], [['.ed-em', 'Very bright'], ['.ed-strong', 'Very bright'], ['.ed-strong', 'yet steady'], ['.ed-strong', 'horizon'], ['!.ed-em', 'horizon']]],
  ['unclosed star with underline and mark', '*Keep <u>this line</u> and ==that==\nuntil dawn.', ['Keep this line and that', 'until dawn.'], [['.ed-em', 'Keep '], ['.ed-u', 'this line'], ['.ed-hl', 'that'], ['.ed-em', 'until dawn']]],
  ['unclosed star with wikilink and ref', '*See [[Harbour|the quay]][^1]\nbefore dusk.\n\n[^1]: Note.', ['See the quay1', 'before dusk.'], [['.ed-em', 'See '], ['.ed-em', 'the quay'], ['.ed-em', 'before dusk']]],
  ['unclosed star with nested inner italic', '*She read *The Salt Log*\nby candlelight.', ['She read The Salt Log', 'by candlelight.'], [['.ed-em', 'She read '], ['.ed-em', 'The Salt Log'], ['.ed-em', 'by candlelight']]],

  // ---- 2. Things that MUST stay plain ----
  ['mid-sentence unclosed star', 'She said *nothing more at all.', ['She said *nothing more at all.'], [['!.ed-em', 'nothing']]],
  ['mid-sentence unclosed across lines', 'First *line runs\nto the next.', ['First *line runs', 'to the next.'], [['!.ed-em', 'line runs'], ['!.ed-em', 'next']]],
  ['second line unclosed star stays plain', 'First line plain\n*second line not opening.', ['First line plain', '*second line not opening.'], [['!.ed-em', 'second line']]],
  ['quote second line unclosed star stays plain', '> First quoted line\n> *second line plain.', ['First quoted line', '*second line plain.'], [['!.ed-em', 'second line']]],
  ['bullet star with space stays upright', '* see the ledger on page four.', ['• see the ledger on page four.'], [['!.ed-em', 'ledger']]],
  ['footnote star in prose stays literal', 'Note (* see the ledger on page four).', ['Note (* see the ledger on page four).'], [['!.ed-em', 'ledger']]],
  ['double star with space', '** see note at the end.', ['** see note at the end.'], [['!.ed-strong', 'note']]],
  ['underscore with space', '_ see the margin.', ['_ see the margin.'], [['!.ed-em', 'margin']]],
  ['multiplication with spaces', 'Five times three is 5 * 3.', ['Five times three is 5 * 3.'], [['!.ed-em', '3']]],
  ['chained multiplication with spaces', 'Volume is 2 * 3 * 4 cubic feet.', ['Volume is 2 * 3 * 4 cubic feet.'], [['!.ed-em', '3']]],
  ['tight multiplication single', 'Ratio 5*6 stayed fixed.', ['Ratio 5*6 stayed fixed.'], [['!.ed-em', '6']]],
  ['tight multiplication pair', 'Sum is 2*3 + 4*5 in all.', ['Sum is 2*3 + 4*5 in all.'], [['!.ed-em', '3 + 4']]],
  ['lone star line', '*', ['*'], [['!.ed-em', '*']]],
  ['lone double star line', '**', ['**'], [['!.ed-strong', '*']]],
  ['scene break triple star', '***', ['***'], [['!.ed-em', '*'], ['!.ed-strong', '*']]],
  ['scene break spaced stars', '* * *', ['* * *'], [['!.ed-em', '*']]],
  ['four stars at start', '****not emphasis at all', ['****not emphasis at all'], [['!.ed-em', 'not'], ['!.ed-strong', 'not']]],
  ['escaped opening star', '\\*Not slanted\nat all.', ['*Not slanted', 'at all.'], [['!.ed-em', 'Not slanted']]],
  ['escaped opening underscore', '\\_Not slanted either.', ['_Not slanted either.'], [['!.ed-em', 'Not slanted']]],
  ['lone star line before text', '*\nPlain second line.', ['*', 'Plain second line.'], [['!.ed-em', 'Plain']]],
  ['intraword underscores', 'Keep salt_water_tide intact.', ['Keep salt_water_tide intact.'], [['!.ed-em', 'water']]],
  ['closed at start then mid-sentence star', '*Closed* and then *open.', ['Closed and then *open.'], [['.ed-em', 'Closed'], ['!.ed-em', 'open']]],
  ['heading with unclosed star stays plain', '## *Unclosed heading', ['*Unclosed heading'], [['!.ed-em', 'Unclosed']]],

  // ---- 3. Underline, highlight, HTML inline tags, strikethrough, smallcaps ----
  ['underline tag', 'Keep <u>this phrase</u> steady.', ['Keep this phrase steady.'], [['.ed-u', 'this phrase']], '<u>this phrase</u>'],
  ['highlight double equals', 'Note ==the quiet harbour== here.', ['Note the quiet harbour here.'], [['.ed-hl', 'the quiet harbour']], '==the quiet harbour=='],
  ['html mark tag', 'Note <mark>the bright mark</mark> here.', ['Note the bright mark here.'], [['.ed-hl', 'the bright mark']], '<mark>the bright mark</mark>'],
  ['html i tag', 'She heard <i>a distant bell</i> ring.', ['She heard a distant bell ring.'], [['.ed-em', 'a distant bell']], '<i>a distant bell</i>'],
  ['html em tag', 'She heard <em>a low horn</em> blow.', ['She heard a low horn blow.'], [['.ed-em', 'a low horn']], '<em>a low horn</em>'],
  ['html b tag', 'Read <b>the first line</b> again.', ['Read the first line again.'], [['.ed-strong', 'the first line']], '<b>the first line</b>'],
  ['html strong tag', 'Read <strong>the whole page</strong> twice.', ['Read the whole page twice.'], [['.ed-strong', 'the whole page']], '<strong>the whole page</strong>'],
  ['strikethrough double tilde', 'He ~~walked~~ ran down the pier.', ['He walked ran down the pier.'], [['.ed-strike', 'walked']], '~~walked~~'],
  ['smallcaps span', 'In <span class="smallcaps">Chapter Four</span> we sailed.', ['In Chapter Four we sailed.'], [['.ed-sc', 'Chapter Four']], '<span class="smallcaps">Chapter Four</span>'],
  ['multi-line underline', 'He wrote <u>across the break\nto the next line</u> today.', ['He wrote across the break', 'to the next line today.'], [['.ed-u', 'across the break'], ['.ed-u', 'to the next line']]],
  ['multi-line highlight', 'She marked ==one line\nand the second== clearly.', ['She marked one line', 'and the second clearly.'], [['.ed-hl', 'one line'], ['.ed-hl', 'and the second']]],
  ['multi-line strikethrough', 'Cut ~~the old line\nand its tail~~ away.', ['Cut the old line', 'and its tail away.'], [['.ed-strike', 'the old line'], ['.ed-strike', 'and its tail']]],
  ['multi-line html em and strong', 'Both <em>slant\nover</em> and <strong>weight\nover</strong> work.', ['Both slant', 'over and weight', 'over work.'], [['.ed-em', 'slant'], ['.ed-em', 'over'], ['.ed-strong', 'weight'], ['.ed-strong', 'over']]],
  ['deeply nested all marks', 'Read <u>==*nested **bold** words*==</u> carefully.', ['Read nested bold words carefully.'], [['.ed-u', 'nested '], ['.ed-hl', 'nested '], ['.ed-em', 'nested '], ['.ed-strong', 'bold']]],
  ['nested underline and strike together', 'Keep <u>~~both lines~~</u> visible.', ['Keep both lines visible.'], [['.ed-u', 'both lines'], ['.ed-strike', 'both lines']]],
  ['multi-line underline and strike together', 'Keep <u>~~both lines\nmiddle line\nstill together~~</u> here.', ['Keep both lines', 'middle line', 'still together here.'], [['.ed-u', 'both lines'], ['.ed-strike', 'both lines'], ['.ed-u', 'middle line'], ['.ed-strike', 'middle line'], ['.ed-u', 'still together'], ['.ed-strike', 'still together']]],
  ['escaped html and marks stay literal', 'Raw \\<u>no</u> and \\==no== and \\~~no~~.', ['Raw <u>no</u> and ==no== and ~~no~~.'], [['!.ed-u', 'no'], ['!.ed-hl', 'no'], ['!.ed-strike', 'no']]],
  ['unclosed html tags stay literal', 'A <u>bare tag and 5 & <b>.', ['A <u>bare tag and 5 & <b>.'], [['!.ed-u', 'bare'], ['!.ed-strong', '5']]],
];

const p = await t.page({ body: '<div id="d" class="writing-page" style="--write:20px;--line:32px;--f-you:serif;--f-label:sans-serif;width:760px;height:680px;overflow:auto"></div>' });
await p.evaluate(async () => {
  window.M = await import('/ui/studio/text.js');
  window.E = await import('/ui/studio/editor.js');
  window.S = await import('/ui/studio/setting.js');
  window.T = await import('/ui/studio/to-html.js');
  window.H = await import('/ui/js/from-html.js');
  window.D = await import('/ui/studio/diff.js');
  window.HELD = await import('/ui/studio/held.js');
  window.LAID = await import('/ui/studio/laid.js');
  window.MD = await import('/ui/js/mind/markdown.js');
  window.SET = await import('/ui/reader/set.js');
  window.ALOUD = await import('/ui/aloud/draft.js');
  window.openDoc = (text) => {
    window.ed?.destroy();
    window.ed = E.makeEditor({ parent: document.getElementById('d'), doc: M.join([{ kind: 'chapter', n: 1, title: 'Harbour' }], { '01': text }) });
    window.v = ed.view;
    return v;
  };
  window.body = () => M.bodyOf(v.state, M.section(v.state, 0));
});

await t.runner.check(`all ${CASES.length} verse and prose cases draw as intended and never change the file`, async () => {
    const failures = await p.evaluate((cases) => {
      const fail = [];
      for (const [name, input, wantLines, wantCls, reveal] of cases) {
        openDoc(input);
        const s = M.section(v.state, 0);
        // Put caret on chapter title so no body signs are touched
        v.dispatch({ selection: { anchor: s.name } });
        const lineEls = [...v.contentDOM.querySelectorAll('.cm-line:not(.ed-hidden)')].slice(1);
        const gotLines = lineEls.map((l) => l.textContent.trim()).filter(Boolean);
        for (const w of wantLines) {
          if (!gotLines.some((l) => l === w)) fail.push(`${name}: missing line ${JSON.stringify(w)} in ${JSON.stringify(gotLines)}`);
        }
        // Collect text per line whose ancestor matches selector q (handles adjacent spans split by .ed-keep or nested marks)
        const textWith = (q) => lineEls.map((line) => {
          let s = '';
          const w = document.createTreeWalker(line, NodeFilter.SHOW_TEXT);
          for (let n; (n = w.nextNode());) if (n.parentElement?.closest(q)) s += n.nodeValue;
          return s;
        }).join('\n');
        for (const [sel, sub] of wantCls) {
          const neg = sel.startsWith('!'), q = neg ? sel.slice(1) : sel;
          const texts = textWith(q);
          if (neg ? texts.includes(sub) : !texts.includes(sub)) fail.push(`${name}: ${sel} check for ${JSON.stringify(sub)} got ${JSON.stringify(texts)}`);
        }
        // Caret inside (placed by you) reveals hidden signs; caret away hides them again
        if (reveal) {
          const idx = v.state.doc.toString().indexOf(reveal, s.body);
          v.dispatch({ selection: { anchor: idx + Math.min(4, Math.floor(reveal.length / 2)) }, userEvent: 'select' });
          const openText = [...v.contentDOM.querySelectorAll('.cm-line:not(.ed-hidden)')].slice(1).map((l) => l.textContent).join('\n');
          if (!openText.includes(reveal)) fail.push(`${name}: caret did not reveal ${JSON.stringify(reveal)} in ${JSON.stringify(openText)}`);
          v.dispatch({ selection: { anchor: s.name }, userEvent: 'select' });
          const closedText = [...v.contentDOM.querySelectorAll('.cm-line:not(.ed-hidden)')].slice(1).map((l) => l.textContent).join('\n');
          if (closedText.includes(reveal)) fail.push(`${name}: caret away did not hide ${JSON.stringify(reveal)} in ${JSON.stringify(closedText)}`);
        }
        // Exact file immutability check
        if (body() !== input) fail.push(`${name}: file changed! got ${JSON.stringify(body())}`);
      }
      return fail;
    }, CASES);
    equal(failures, [], 'cases');
  });

await t.runner.check('a chapter opens as prose with signs hidden even when paragraph one starts with emphasis, and pointerdown holds still until pointerup', async () => {
    const res = await p.evaluate(() => {
      const text = '*Rain fell on the brass lantern,\nthe wick drew thin.\n\nKeep <u>this phrase</u> and ==that mark== and \\*star steady.';
      openDoc(text);
      const s = M.section(v.state, 0);
      const shown = () => [...v.contentDOM.querySelectorAll('.cm-line:not(.ed-hidden)')].slice(1).map((l) => l.textContent).join('\n');

      // 1. App places caret at start of paragraph 1 (no userEvent): page opens as pure prose
      v.dispatch({ selection: { anchor: s.body } });
      const onOpen = shown();

      // 2. Clicking at offset 0 (same pos): hidden while button is down, revealed after pointerup
      v.contentDOM.dispatchEvent(new PointerEvent('pointerdown', { button: 0, bubbles: true }));
      const whileDownAt0 = shown();
      window.dispatchEvent(new PointerEvent('pointerup', { button: 0, bubbles: true }));
      return new Promise((resolve) => setTimeout(() => {
        const afterUpAt0 = shown();

        // 3. Pointer down inside <u>this phrase</u>: text stays still while button is down, reveals after pointerup
        const uAt = v.state.doc.toString().indexOf('this phrase', s.body);
        v.dispatch({ selection: { anchor: s.name }, userEvent: 'select' });
        v.contentDOM.dispatchEvent(new PointerEvent('pointerdown', { button: 0, bubbles: true }));
        v.dispatch({ selection: { anchor: uAt + 2 }, userEvent: 'select.pointer' });
        const whileDownInU = shown();
        window.dispatchEvent(new PointerEvent('pointerup', { button: 0, bubbles: true }));
        setTimeout(() => {
          const afterUpInU = shown();

          // 4. Escaped sign stays hidden when app lands on it, reveals when user places caret
          const escAt = v.state.doc.toString().indexOf('\\*star', s.body);
          v.dispatch({ selection: { anchor: escAt } });
          const appAtEsc = shown();
          v.dispatch({ selection: { anchor: escAt }, userEvent: 'select' });
          const userAtEsc = shown();

          resolve({
            onOpenClean: onOpen.startsWith('Rain fell') && !onOpen.includes('*Rain'),
            whileDownAt0Clean: !whileDownAt0.includes('*Rain'),
            afterUpAt0Revealed: afterUpAt0.includes('*Rain fell'),
            whileDownInUStill: !whileDownInU.includes('<u>'),
            afterUpInURevealed: afterUpInU.includes('<u>this phrase</u>'),
            appAtEscHidden: !appAtEsc.includes('\\*star'),
            userAtEscRevealed: userAtEsc.includes('\\*star'),
          });
        }, 20);
      }, 20));
    });
    equal(res, {
      onOpenClean: true,
      whileDownAt0Clean: true,
      afterUpAt0Revealed: true,
      whileDownInUStill: true,
      afterUpInURevealed: true,
      appAtEscHidden: true,
      userAtEscRevealed: true,
    }, 'resting and pointer stability');
  });

await t.runner.check('copy as rich text and paste from Word, Google Docs and web preserve italics, bold, underline, highlight, strike and smallcaps', async () => {
    const res = await p.evaluate(() => {
      const out = [];
      // Copy as rich text
      const md = '*Unclosed verse\nline two\n\nKeep <u>underlined</u>, ==marked==, <mark>tagged</mark>, ~~struck~~, <i>i</i>, <b>b</b>, <em>em</em>, <strong>strong</strong>, <span class="smallcaps">Small</span> and <u>==*nested*==</u>.';
      const html = T.htmlOf(md);
      out.push(
        html.includes('<i>Unclosed verse<br>line two</i>'),
        html.includes('<u>underlined</u>'),
        html.includes('<mark>marked</mark>'),
        html.includes('<mark>tagged</mark>'),
        html.includes('<s>struck</s>'),
        html.includes('<i>i</i>'),
        html.includes('<b>b</b>'),
        html.includes('<i>em</i>'),
        html.includes('<b>strong</b>'),
        html.includes('<span class="smallcaps">Small</span>'),
        html.includes('<u><mark><i>nested</i></mark></u>'),
      );
      // Round-trip through from-html (without OURS)
      const back = H.markdownOf(html.replace(T.OURS, ''));
      out.push(
        back.includes('<u>underlined</u>'),
        back.includes('==marked=='),
        back.includes('==tagged=='),
        back.includes('~~struck~~'),
        back.includes('<span class="smallcaps">Small</span>'),
        back.includes('==<u>*nested*</u>=='),
      );
      // Paste from Word, Google Docs, web (must keep underline & highlight, ignore white/transparent/block backgrounds)
      const word = `<p class=MsoNormal style='background:white'>A <span style='background:yellow;mso-highlight:yellow'>yellow word</span> and <u>under</u> and <span style='text-decoration:underline'>css under</span>.</p>`;
      const gdocs = `<p style="background-color:#ffffff"><span style="background-color:#fff2cc">doc mark</span> and <span style="background-color:transparent">plain</span> and <span style="text-decoration:underline">doc under</span>.</p>`;
      const web = `<article style="background:#f8f9fa"><p style="background-color:white">A <mark>web mark</mark>, <span style="background-color:#d9ead3">green</span>, <span style="background-color:#ffffff">white</span>, <a href="https://example.org" style="text-decoration:underline">link</a>.</p></article>`;
      out.push(
        H.markdownOf(word),
        H.markdownOf(gdocs),
        H.markdownOf(web),
      );
      return out;
    });
    equal(res.slice(0, 17), Array(17).fill(true), 'rich copy & roundtrip');
    equal(res[17], 'A ==yellow word== and <u>under</u> and <u>css under</u>.', 'Word paste');
    equal(res[18], '==doc mark== and plain and <u>doc under</u>.', 'Google Docs paste');
    equal(res[19], 'A ==web mark==, ==green==, white, link.', 'Web paste ignores white/block bg & link underline');
  });

await t.runner.check('held pages, Versions diff, Notes markdown, Reader setBlock and Read Aloud agree on every sign', async () => {
    const res = await p.evaluate(() => {
      // 1. held.js
      const chapter = { n: 1, title: 'Harbour', rawText: '*Unclosed verse\nline two\n\nKeep <u>under</u> and ==marked== and ~~struck~~ and <span class="smallcaps">Caps</span>.' };
      const pages = LAID.leaves(chapter.title, chapter.rawText);
      const heldEl = HELD.sheet(chapter, pages[0], () => '');
      const heldOk = heldEl.querySelectorAll('em').length >= 2 && heldEl.querySelector('u')?.textContent === 'under' && heldEl.querySelector('mark')?.textContent === 'marked' && heldEl.querySelector('s')?.textContent === 'struck' && heldEl.querySelector('.sc')?.textContent === 'Caps' && !heldEl.textContent.includes('*') && !heldEl.textContent.includes('==');

      // 2. diff.js (multi-line verse & unclosed verse & list continuation & underline & mark)
      const diff1 = D.compare('*Line one\nline two*', '*Line one\nline three*');
      const diff2 = D.compare('*Unclosed one\nline two', '*Unclosed one\nline two');
      const diff3 = D.compare('Keep <u>old</u> ==mark== ~~cut~~.', 'Keep <u>new</u> ==mark== ~~cut~~.');
      const diff4 = D.compare('- *First watch\n  before the mist.', '- *First watch\n  before the fog.');
      const diffOk =
        diff1.every((l) => l.parts.every((x) => x.c === 'em')) &&
        diff2.every((l) => l.parts.every((x) => x.c === 'em')) &&
        diff3[0].parts.some((x) => x.c === 'u' && x.op === -1 && x.text === 'old') &&
        diff3[0].parts.some((x) => x.c === 'u' && x.op === 1 && x.text === 'new') &&
        diff3[0].parts.some((x) => x.c === 'mark' && x.text === 'mark') &&
        diff3[0].parts.some((x) => x.c === 'strike' && x.text === 'cut') &&
        diff4.length === 2 && diff4[0].kind === 'li' && diff4[1].kind === 'p' &&
        diff4.every((l) => l.parts.every((x) => (!x.text.trim() || x.c === 'em') && !x.text.includes('*')));

      // 3. mind/markdown.js (Notes & draft leaves)
      const still = { link: (_, s) => s, embed: () => '', address: (_, s) => s, tag: (n) => '#' + n };
      const mkBlock = (src) => MD.draw(MD.blocksOf(src)[0], src, still);
      const mdVerse = mkBlock('*Unclosed verse\nwith **bold** inside');
      const mdBullet = mkBlock('* see footnote');
      const mdPlain = mkBlock('** see footnote');
      const mdNest = mkBlock('Read *a **bold** word* and <u>under</u> and ==mark== and <span class="smallcaps">Caps</span>.');
      const mdOk =
        mdVerse.querySelector('em')?.textContent === 'Unclosed versewith bold inside' &&
        mdVerse.querySelector('strong')?.textContent === 'bold' &&
        !mdBullet.querySelector('em') &&
        !mdPlain.querySelector('strong') && mdPlain.textContent === '** see footnote' &&
        mdNest.querySelector('em strong')?.textContent === 'bold' &&
        mdNest.querySelector('u')?.textContent === 'under' &&
        mdNest.querySelector('mark')?.textContent === 'mark' &&
        mdNest.querySelector('.sc')?.textContent === 'Caps' &&
        S.pieces('* see footnote', 0, [], { open: true }).length === 0;

      // 4. reader/set.js (u, mark, strike, sc on blocks; highlight on footnotes)
      const blk = SET.setBlock({ id: 'b1', kind: 'p', text: 'Under Marked Struck Caps', u: [[0, 5]], mark: [[6, 12]], strike: [[13, 19]], sc: [[20, 24]] });
      const fnEl = SET.setNote({ id: 'fn1', mark: '1', text: 'Note under marked', u: [[5, 10]], highlight: [[11, 17]] });
      const readerOk =
        blk.querySelector('u')?.textContent === 'Under' &&
        blk.querySelector('mark.tx-mark')?.textContent === 'Marked' &&
        blk.querySelector('s')?.textContent === 'Struck' &&
        blk.querySelector('span.sc')?.textContent === 'Caps' &&
        fnEl.querySelector('.fnmark')?.textContent.trim() === '1' &&
        fnEl.querySelector('u')?.textContent === 'under' &&
        fnEl.querySelector('mark.tx-mark')?.textContent === 'marked';

      // 5. aloud/draft.js
      const skip1 = ALOUD.unsaid('*Unclosed line', true);
      const skip2 = ALOUD.unsaid('Keep <u>under</u> and ==mark==.', true);
      const strip = (txt, sk) => {
        const off = new Set(); for (const r of sk) for (let i = r.start; i < r.end; i++) off.add(i);
        return [...txt].filter((_, i) => !off.has(i)).join('');
      };
      const aloudOk = strip('*Unclosed line', skip1) === 'Unclosed line' && strip('Keep <u>under</u> and ==mark==.', skip2) === 'Keep under and mark.';

      // 6. closed() & spoken()
      const closedOk =
        S.closed('*One\ntwo') === '*One*\n*two*' &&
        S.closed('*One  \ntwo') === '*One*  \n*two*' &&
        S.closed('- *First watch\n  before the mist.') === '- *First watch*\n  *before the mist.*' &&
        S.closed('<u>One\ntwo</u>') === '<u>One</u>\n<u>two</u>' &&
        S.closed('==One\ntwo==') === '==One==\n==two==' &&
        S.spoken('*Unclosed\nverse\n\nKeep <u>under</u> and ==mark== and ~~cut~~.') === 'Unclosed verse Keep under and mark and cut.';

      return { heldOk, diffOk, mdOk, readerOk, aloudOk, closedOk };
    });
    equal(res, { heldOk: true, diffOk: true, mdOk: true, readerOk: true, aloudOk: true, closedOk: true }, 'all surfaces');
  });

await t.runner.check('typing in a 100,000-word chapter stays fast and only re-parses the paragraph in hand', async () => {
    const bench = await p.evaluate(() => {
      const sample = [
        'The lighthouse keeper trimmed the *brass* wick and checked the ==oil level== before dark.',
        '*Salt drifted over the stone wall,\nand the **low** tide left shells along the steps.',
        'Every entry in the <u>harbour ledger</u> carried its date, weight, and <mark>bearing</mark>.',
        'A plain paragraph of ordinary prose with fifty words in it so the chapter grows to a real novel chapter length without repeating one tiny sentence over and over again, carrying weather, tides, timber, ropes, lanterns, bells, bread, salt, and quiet evenings along the northern quay as autumn drew in.',
      ];
      // Build ~100,000 words (~1,400 paragraphs, ~600KB)
      const paras = [];
      let words = 0;
      for (let i = 0; words < 100000; i++) {
        const text = `${sample[i % sample.length]} (${i})`;
        paras.push(text);
        words += text.split(/\s+/).length;
      }
      const bigText = paras.join('\n\n');
      openDoc(bigText);

      // Jump near the end of the 100,000-word chapter and let the viewport settle
      const targetPos = v.state.doc.length - 120;
      v.dispatch({ selection: { anchor: targetPos }, effects: v.constructor.scrollIntoView(targetPos, { y: 'center' }) });
      // Warm one pass so every visible paragraph is cached
      v.dispatch({ selection: { anchor: targetPos + 1 } });

      const beforeScans = S._scanStats().scans;
      const times = [];
      for (let k = 0; k < 20; k++) {
        const at = v.state.selection.main.head;
        const t0 = performance.now();
        v.dispatch({ changes: { from: at, insert: String.fromCharCode(97 + (k % 26)) }, selection: { anchor: at + 1 }, userEvent: 'input.type' });
        times.push(performance.now() - t0);
      }
      const afterScans = S._scanStats().scans;
      const avgMs = times.reduce((a, b) => a + b, 0) / times.length;
      const maxMs = Math.max(...times);
      const scansPerKey = (afterScans - beforeScans) / 20;

      // Verify exact word count and untouched text outside the edit
      const edited = body();
      const unchangedPrefix = edited.slice(0, 50000) === bigText.slice(0, 50000);
      return { words, chars: bigText.length, avgMs: Math.round(avgMs * 10) / 10, maxMs: Math.round(maxMs * 10) / 10, scansPerKey, unchangedPrefix };
    });
    ok(bench.words >= 100000, 'built 100k+ words: ' + bench.words);
    ok(bench.unchangedPrefix, 'rest of file untouched');
    ok(bench.scansPerKey <= 2, `only the paragraph in hand is re-parsed (${bench.scansPerKey} scans/keystroke)`);
    ok(bench.avgMs < 50, `fast typing in 100k-word chapter: avg ${bench.avgMs}ms, max ${bench.maxMs}ms`);
  });

  await t.runner.check('a space after a hidden closing sign does not sit at the start of a wrapped line', async () => {
    const wrapped = await p.evaluate(() => {
      const make = (span) => `Alpha beta gamma delta epsilon zeta eta theta iota ${span} while Hale set down the lantern near the wall.`;
      const spans = ['<u>winter tide</u>', '*winter tide*', '**winter tide**', '==winter tide==', '~~winter tide~~', '<span class="smallcaps">winter tide</span>', '[[Ref|winter tide]]'];
      openDoc(['Intro paragraph.', ...spans.map(make)].join('\n\n'));
      const s = M.section(v.state, 0);
      v.dispatch({ selection: { anchor: s.name } });
      const page = document.querySelector('.writing-page');
      const prevMeasure = page.style.getPropertyValue('--measure');
      const lines = [...v.contentDOM.querySelectorAll('.cm-line.ed-p')].slice(1);
      const padLeft = parseFloat(getComputedStyle(lines[0]).paddingLeft) || 0;
      const bad = [];
      try {
        for (let w = 420; w <= 680; w += 1) {
          page.style.setProperty('--measure', w + 'px');
          lines.forEach((el, idx) => {
            const walk = document.createTreeWalker(el, NodeFilter.SHOW_TEXT);
            let wn = null, wo = -1;
            for (let n; (n = walk.nextNode());) { const i = n.data.indexOf('while'); if (i >= 0) { wn = n; wo = i; break; } }
            if (!wn) return;
            const r = document.createRange(); r.setStart(wn, wo); r.setEnd(wn, wo + 5);
            const br = r.getBoundingClientRect(), lr = el.getBoundingClientRect();
            const x = br.left - lr.left, y = br.top - lr.top;
            if (y > 10 && x > padLeft + 1 && x < padLeft + 16) bad.push({ span: spans[idx], w, x: Math.round(x * 10) / 10 });
          });
        }
      } finally {
        if (prevMeasure) page.style.setProperty('--measure', prevMeasure);
        else page.style.removeProperty('--measure');
      }
      return bad;
    });
    equal(wrapped, [], 'no leading space on wrapped lines after hidden closing signs');
  });

await t.finish();
