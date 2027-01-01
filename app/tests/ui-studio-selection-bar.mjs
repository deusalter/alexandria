// The chapter selection bar in the Studio, with an invented draft and a stand-in.
import { equal, ok } from './helpers/bare.mjs';
import { change, stage, within } from './helpers/team.mjs';

const { open, run, check } = await stage('alex-selection-');
const ready = p => p.waitForFunction(() => window.AX?.state.page?.view);
const bar = '.desk-host .selbar';
async function choose(p, text, start = false) {
  await p.evaluate(([text, start]) => {
    const v = AX.state.page.view, anchor = v.state.doc.toString().indexOf(text);
    if (anchor < 0) throw Error('No ' + text);
    v.focus();
    v.dispatch({ selection: { anchor, head: start ? anchor : anchor + text.length }, scrollIntoView: true });
  }, [text, start]);
}
await run([
  () => check('Ask points only at the selected words, and the change can be taken back', async () => {
    const a = await open({ ready, answer: [...change(2, 'carts', 'wagons'), ...change(2, 'The horse ate a hat.', 'It slept.'), 'end'] });
    const { p } = a;
    await choose(p, 'carts');
    await p.waitForSelector(bar);
    equal(await p.locator(bar + ' button').allTextContents(), ['I', 'B', 'U', 'M', 'Ask', 'Note', 'Copy'], 'the seven actions');
    ok(await p.evaluate(() => {
      const v = AX.state.page.view, { from, to } = v.state.selection.main;
      const b = document.querySelector('.desk-host .selbar').getBoundingClientRect();
      const start = v.coordsAtPos(from), end = v.coordsAtPos(to);
      const clearOfSel = b.right <= start.left || b.left >= end.right || b.bottom <= start.top || b.top >= end.bottom;
      return clearOfSel && [...v.contentDOM.querySelectorAll('.ed-opening')].every(el => {
        const r = el.getBoundingClientRect();
        return b.right <= r.left || b.left >= r.right || b.top >= r.bottom || b.bottom <= r.top;
      });
    }), 'clear of the title and the chosen words');
    await p.click(bar + ' >> text=Ask');
    await p.waitForSelector('.thr-with button');
    equal(await p.textContent('.thr-asking .thr-name'), '“carts”', 'the place');
    equal(await p.textContent('.thr-with button'), 'reads chapters 1, 2', 'context is for reading');
    await p.fill('.thr-ask', 'Change it.');
    await p.press('.thr-ask', 'Enter');
    await within(() => a.text(2).includes('wagons'), 'the edit');
    equal(a.record().about.part.words, 'carts', 'the request identifies the passage');
    ok(a.text(2).includes('The horse ate a hat.'), 'the rest of the chapter stands');
    // The answer card close button × is visible without hovering or focusing the card
    await p.mouse.move(900, 100);
    await p.evaluate(() => AX.state.page.view.focus());
    const closeOpacity = await p.evaluate(() => parseFloat(getComputedStyle(document.querySelector('.thr:not(.thr-asking) > .thr-close')).opacity));
    ok(closeOpacity >= 0.4, `answer card × must be visible without hover (opacity=${closeOpacity})`);
    await p.click('.thr-act >> text=Step back');
    await within(() => a.text(2).includes('The carts stood ready.'), 'the original words');
  }),
  ...['Answer', 'Ask another'].map(action => () => check(action + ' follows the replacement without widening the selection', async () => {
    const a = await open({ ready, answer: [...change(2, 'carts', 'wagons'), 'end'] }), { p } = a;
    await choose(p, 'carts');
    await p.click(bar + ' >> text=Ask');
    await p.waitForSelector('.thr-with button');
    await p.fill('.thr-ask', 'Replace this.');
    await p.press('.thr-ask', 'Enter');
    await within(() => a.text(2).includes('wagons'), 'the first replacement');
    await p.click('.thr-act >> text=' + action);
    await p.waitForSelector('.thr-with button');
    equal(await p.textContent('.thr-asking .thr-name'), '“wagons”', 'the revised passage');
    a.said.answer = [...change(2, 'wagons', 'carriages'), ...change(2, 'The horse ate a hat.', 'It slept.'), 'end'];
    await p.fill('.thr-ask', 'Try again.');
    await p.press('.thr-ask', 'Enter');
    await within(() => a.text(2).includes('carriages'), 'the second replacement');
    equal(a.record(2).about.part.words, 'wagons', 'the question points at the new words');
    ok(a.text(2).includes('The horse ate a hat.'), 'another sentence still waits');
  })),
  () => check('moving focus to the margin dismisses the bar', async () => {
    const { p } = await open({ ready });
    await choose(p, 'carts');
    await p.waitForSelector(bar);
    await p.keyboard.press('Alt+k');
    await p.waitForSelector('.thr-ask:focus');
    equal(await p.isVisible(bar), false, 'only the question is open');
  }),
  () => check('Shift, keyboard access, copy and a note at the end of the selection', async () => {
    const { p } = await open({ ready });
    await p.clock.install();
    await choose(p, 'stood', true);
    await p.keyboard.down('Shift');
    for (let i = 0; i < 5; i++) await p.keyboard.press('ArrowRight');
    await p.clock.runFor(500);
    equal(await p.isVisible(bar), false, 'still extending');
    await p.keyboard.up('Shift');
    await p.waitForSelector(bar);
    await p.keyboard.press('Tab');
    await p.keyboard.press('ArrowLeft');
    equal(await p.evaluate(() => document.activeElement.textContent), 'Copy', 'wraps to Copy');
    await p.evaluate(() => document.addEventListener('copy', e => { window.copied = e.clipboardData.getData('text/plain'); }, { once: true }));
    await p.keyboard.press('Enter');
    equal(await p.evaluate(() => window.copied), 'stood', 'the editor copied the words');
    await choose(p, 'ready');
    await p.waitForSelector(bar);
    await p.keyboard.press('Tab');
    await p.keyboard.press('ArrowLeft');
    await p.keyboard.press('ArrowLeft');
    equal(await p.evaluate(() => document.activeElement.textContent), 'Note', 'reaches Note by arrow keys');
    await p.keyboard.press('Enter');
    await p.waitForSelector('.note .nt:focus');
    await p.keyboard.type('Which day?');
    await within(() => p.evaluate(() => AX.state.page.view.state.doc.toString().includes('Which day?')), 'the note');
  }),
  () => check('only the page has no bar, and it is there again with the rest', async () => {
    const { p } = await open({ ready });
    await p.evaluate(() => { const b = document.querySelector('.desk-host .selbar'); new MutationObserver(() => { if (!b.hidden && b.closest('.only')) window.flashed = true; }).observe(b, { attributes: true }); });
    await choose(p, 'stood');
    await p.waitForSelector(bar);
    await p.keyboard.press('Alt+p');
    await p.waitForSelector('.desk-host.only');
    equal(await p.isVisible(bar), false, 'it goes with the rest');
    await choose(p, 'horse');
    await p.waitForTimeout(500);
    equal(await p.evaluate(() => !!window.flashed), false, 'chosen words bring none');
    await p.keyboard.press('Escape');
    await p.waitForSelector('.desk-host:not(.only)');
    await p.waitForSelector(bar);
  }),
  () => check('immediate typing after a double click never shows a bar', async () => {
    const { p } = await open({ ready });
    await choose(p, 'stood', true);
    const point = await p.evaluate(() => {
      const v = AX.state.page.view, at = v.coordsAtPos(v.state.selection.main.head + 2);
      const b = document.querySelector('.desk-host .selbar');
      new MutationObserver(() => { if (!b.hidden) window.flashed = true; }).observe(b, { attributes: true });
      return [at.left, (at.top + at.bottom) / 2];
    });
    await p.mouse.dblclick(...point);
    await p.keyboard.type('were');
    await p.waitForFunction(() => AX.state.page.view.state.doc.toString().includes('carts were'));
    await choose(p, 'horse');
    equal(await p.evaluate(() => !!window.flashed), false, 'the replacement went straight in');
    await p.waitForSelector(bar);
    await p.keyboard.type('mare');
    equal(await p.isVisible(bar), false, 'typing dismisses the bar');
  }),
  () => check('Ask strips inline Markdown signs from quoted prose in the margin heading', async () => {
    const italic = 'The harbourmaster laid his *brass divider* and **iron tally** beside the ledger.\n';
    const a = await open({ ready, texts: ['Chapter one stands here.\n', italic], answer: [...change(2, 'The harbourmaster laid his *brass divider* and **iron tally** beside the ledger.', 'The harbourmaster set his *brass divider* beside the ledger.'), 'end'] });
    const { p } = a;
    await choose(p, 'The harbourmaster laid his *brass divider* and **iron tally** beside the ledger.');
    await p.waitForSelector(bar);
    await p.click(bar + ' >> text=Ask');
    await p.waitForSelector('.thr-with button');
    const askHeading = await p.textContent('.thr-asking .thr-name');
    ok(askHeading.includes('brass divider') && !askHeading.includes('*'), `no raw asterisks while asking (even when truncated mid-bold): ${askHeading}`);
    await p.fill('.thr-ask', 'Tighten it.');
    await p.press('.thr-ask', 'Enter');
    await within(() => a.text(2).includes('set his *brass divider*'), 'the edit');
    await p.waitForSelector('.thr:not(.thr-asking) .thr-name');
    const heading = await p.textContent('.thr:not(.thr-asking) .thr-name');
    ok(heading.includes('brass divider') && !heading.includes('*'), `no raw asterisks in answer heading: ${heading}`);
  }),
]);
