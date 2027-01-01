// A selection is counted once, in the book's words. Exercise the actual archive as well as
// every destination of the bar (with a stand-in at the other end, never a live agent).
import fs from 'node:fs';
import path from 'node:path';
import { openReader, ensurePages, equal, ok, keepsNothing } from './helpers/reader.mjs';
import { until } from './helpers/reader-notes.mjs';
import { prepare, chooseEnd, ending, id, workId } from './looks/note-passage.mjs';

const t = await openReader([]), { check } = t.runner;
prepare(t.dir, true);
await t.restart();
const file = path.join(t.dir, 'notes', workId + '.jsonl');
const saved = () => fs.existsSync(file) ? fs.readFileSync(file, 'utf8').split('\n').filter(Boolean).map(line => JSON.parse(line)) : [];
const open = async turned => {
  const p = await t.page('#reader/' + id, { w: 1920, h: 1080, query: '?theme=proof&light=night&nohint', init: keepsNothing, scroll: !turned });
  if (turned) await ensurePages(p, true, { spread: true });
  else await p.waitForSelector('.book.scrolled');
  return p;
};

await check('through the last line of a chapter on facing pages, one note survives editing, reloading, removing and stepping back', async () => {
  const p = await open(true);
  await chooseEnd(p);
  ok(await p.evaluate(() => {
    const bar = document.querySelector('.selbar').getBoundingClientRect(), line = getSelection().getRangeAt(0).getClientRects()[0];
    return bar.right <= line.left || bar.left >= line.right || bar.top >= line.bottom || bar.bottom <= line.top - AX.state.page.flow.geo.line;
  }), 'first line and the line above are free');
  await p.click('.selbar button:text-is("Note")');
  await p.keyboard.insertText('Before the bridge.');
  await p.keyboard.press('Escape');
  await until(() => saved().length === 1, 'one annotation');
  const a = saved()[0];
  equal([a.quote, a.note, a.further.length], [ending.join('\n\n'), 'Before the bridge.', 2]);
  await p.reload();
  const note = p.locator('.note .nt');
  await note.waitFor();
  await note.hover();
  await until(async () => await p.locator('.blk:has(mark.lit)').count() === 3, 'hover lights all three');
  equal(await p.evaluate(id => ALEXANDRIA.annotationsOn(id).map(a => a.quote), a.further[1].block), [a.quote]);
  await note.fill('After the bridge.');
  await p.keyboard.press('Escape');
  await until(() => saved()[0]?.note === 'After the bridge.', 'edited');
  await note.hover(); await p.click('.note-acts button:text-is("Remove")');
  await until(() => !saved().length, 'removed');
  equal(await p.locator('mark.hl').count(), 0);
  await p.keyboard.press('Control+z');
  await until(() => saved().length === 1, 'back');
  equal([saved()[0].quote, saved()[0].further, saved()[0].note], [a.quote, a.further, 'After the bridge.']);
  await until(async () => await p.locator('.blk:has(mark.hl)').count() === 3, 'restored on the page');
  await note.hover(); await p.click('.note-acts button:text-is("Remove")');
  await until(() => !saved().length, 'clear');
});

await check('Ctrl+A keeps the words on both pages, including a heading, a table, a picture caption and italics', async () => {
  const p = await open(true);
  await p.evaluate(() => AX.state.page.col.focus({ preventScroll: true }));
  await p.keyboard.press('Control+a');
  await p.click('.selbar button:text-is("Note")');
  await p.keyboard.insertText('All the soundings.');
  await p.keyboard.press('Escape');
  await until(() => saved().some(x => x.note === 'All the soundings.'), 'whole chapter');
  const a = saved().find(x => x.note === 'All the soundings.');
  ok(a.quote.startsWith('The ferry') && a.quote.includes('The reckoning\n\nTuesday\tFour feet\nFriday\tSeven feet\n\nThe old landing') && a.quote.endsWith(ending.at(-1)), 'whole quotation: ' + a.quote);
  await p.reload();
  await p.waitForSelector('.note .nt');
  equal(await p.locator('.blk:has(mark.hl)').count(), 11, 'all eleven blocks');
  equal(await p.locator('.table td mark.hl').count(), 4);
  equal(await p.locator('figcaption mark.hl').count(), 1);
  ok(await p.evaluate(async () => {
    const { finder, allMarks } = await import('/ui/js/mind/marks.js');
    return allMarks().filter(finder('soundings ferrymen')).length === 1;
  }), 'find by a word in the note and one in a later paragraph');
  await p.hover('.note .nt'); await p.click('.note-acts button:text-is("Remove")');
  await until(() => !saved().length, 'clear');
  await chooseEnd(p);
  await p.click('.selbar .sel-more'); await p.click('.selbar button:text-is("Copy cited")');
  await p.waitForSelector('.read-status >> text=Copied with citation.');
  const copied = await p.evaluate(() => navigator.clipboard.readText());
  ok(ending.every(para => copied.includes(para)), copied);
});

for (const turned of [false, true]) await check((turned ? 'turn' : 'scroll') + ': all seven actions take the same words', async () => {
  const p = await open(turned);
  const all = await p.evaluate(() => [...AX.state.page.col.querySelectorAll('.blk')].map(b => b._text).filter(Boolean).join('\n\n'));
  const last = ending.join('\n\n'), sentence = 'We waited for the turn of the tide.';
  ok(all.includes('The reckoning\n\nTuesday\tFour feet\nFriday\tSeven feet\n\nThe old landing'));
  for (const [how, wanted] of [['word', 'waited'], ['sentence', sentence], ['several', ending.slice(0, 2).join('\n\n')], ['end', last],
    ['past', last], ['backwards', last], ['triple', sentence], ['shift', 'waited'], ['all', all]]) {
    console.log('choosing', how, turned ? 'turned' : 'scrolled');
    await p.evaluate(async how => {
      const { rangeOf } = await import('/ui/reader/offsets.js'), P = AX.state.page, s = getSelection();
      s.removeAllRanges(); P.col.focus({ preventScroll: true });
      const ps = [...P.col.querySelectorAll('p.blk')], a = ps.at(-4), b = ps.at(-3), z = ps.at(how === 'several' ? -2 : -1);
      const one = ['word', 'sentence', 'triple', 'shift', 'all'].includes(how);
      const r = one ? rangeOf(a, ...(['word', 'shift'].includes(how) ? [3, 9] : [0, a._text.length])) : rangeOf(b, 0, 1);
      P.flow.reveal(P, r);
      if (how === 'triple' || how === 'all') return;
      if (!one) {
        const end = rangeOf(z, 0, z._text.length);
        if (how === 'past') r.setEnd(P.col, P.col.childNodes.length);
        else r.setEnd(end.endContainer, end.endOffset);
      }
      if (how === 'shift') r.setEnd(r.startContainer, r.startOffset + 1);
      if (how === 'backwards') s.setBaseAndExtent(r.endContainer, r.endOffset, r.startContainer, r.startOffset);
      else s.addRange(r);
    }, how);
    if (how === 'all') await p.keyboard.press('Control+a');
    if (how === 'shift') for (let i = 0; i < 5; i++) await p.keyboard.press('Shift+ArrowRight');
    if (how === 'triple') await p.locator('p.blk').filter({ hasText: 'We waited' }).click({ clickCount: 3, position: { x: 40, y: 10 } });
    await p.waitForSelector('.selbar:not([hidden])', { timeout: 4000 }).catch(async () => {
      throw Error(how + ': no bar over ' + await p.evaluate(() => JSON.stringify([getSelection().toString().slice(0, 100), document.activeElement.className])));
    });
    const got = await p.evaluate(async () => {
      const { makeNotes } = await import('/ui/reader/notes.js'), page = AX.state.page, flow = page.flow;
      const got = {}, host = document.createElement('div'), scroller = page.col.closest('.page-run');
      const existing = new Set(page.chapter.marks);
      const ctx = {
        ask: s => { got.Ask = s.quote; },
        selectionActions: () => ['Copy cited', 'Evidence'].map(label => ({ label, run: ({ sel }) => { got[label] = sel.quote; } })),
        api: async (method, url, body) => ({ annotation: { ...body, id: 'test-' + Math.random() } }),
      };
      const notes = makeNotes({ host, scroller, flow: () => flow, ctx, say() {}, hush() {} });
      const original = getSelection().getRangeAt(0).cloneRange();
      const act = label => {
        document.dispatchEvent(new Event('selectionchange'));
        const button = [...host.querySelectorAll('button')].find(b => b.textContent === label);
        if (!button) throw Error('missing ' + label);
        button.click();
      };
      Object.defineProperty(navigator, 'clipboard', { configurable: true, value: { writeText: async s => { got.Copy = s; } } });
      act('Copy'); act('Copy cited'); act('Evidence'); act('Ask');
      ctx.quote = q => { got.Quote = q.text; }; act('Quote');
      getSelection().addRange(original);
      const sel = notes.current();
      act('Note');
      const m = page.chapter.marks.at(-1);
      got.Note = m.quote;
      if (m.further?.length !== sel.parts.length - 1 && sel.parts.length > 1) throw Error('missing ranges');
      await notes.unmark(page, m);
      const parts = sel.parts.map(p => ({ ...p, el: page.blocks.get(p.block).el }));
      await notes.mark({ ...sel, parts });
      const made = page.chapter.marks.filter(m => !existing.has(m));
      got.Mark = made.map(m => m.quote).join('\n\n');
      for (const m of made) await notes.unmark(page, m);
      notes.destroy();
      return got;
    });
    equal(Object.keys(got).length, 7, how);
    for (const [action, words] of Object.entries(got)) equal(words, wanted, how + ' / ' + action);
  }
});
await t.finish();
