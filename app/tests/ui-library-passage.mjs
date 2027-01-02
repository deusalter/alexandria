import { openReader, ok, equal } from './helpers/reader.mjs';
import { setExclusion } from '../server/memory/privacy.mjs';
import { prepare } from './looks/team-against.mjs';

const t = await openReader(), { check } = t.runner;
await prepare(t.dir);
await t.restart();
await check('a book and a manuscript share the shelf with their own words in the flap', async () => {
  const p = await t.page('#library/w-moby-dick', { ready: '.lib-flap-excerpt' });
  const link = p.locator('.lib-flap-excerpt'), draft = p.locator('#book-ms-the-salt-assize');
  ok((await link.innerText()).includes('Call me Ishmael.'), 'opening: ' + await link.getAttribute('href') + ' ' + (await link.innerText()).slice(0, 90));
  await p.waitForSelector('.lib-flap-kicker');
  equal((await p.locator('.lib-flap-kicker').first().innerText()).trim(), 'First lines', 'book opening marked as its own words');
  ok((await draft.innerText()).includes('The barge came in'), 'the manuscript has no opening');
  equal(await p.locator('.shelf .m-name').count(), 0, 'index letters for two books');
  await draft.click();
  await p.waitForSelector('.lib-flap-excerpt[href^="#studio/"]');
  const end = await link.innerText(), where = await link.getAttribute('href');
  ok(end.length && !end.includes('The barge came in') && /^#studio\/ms-the-salt-assize\/\d+\?line=\d+$/.test(where), 'draft ending');
  await link.click();
  await p.waitForSelector('.cm-content');
  await p.waitForFunction(() => AX.state.page?.view?.state.selection.main.head > 0);
  const line = await p.evaluate(() => { const s = AX.state.page.view.state; return s.doc.lineAt(s.selection.main.head).text; });
  ok(line.includes(end.trim().split(/\s+/).slice(0, 3).join(' ')), 'draft opened on another line: ' + line.slice(0, 70));
});

await check('the cover and passage use plain words from the original numbered lines', async () => {
  const p = await t.page('#library', { ready: '.shelf' });
  const result = await p.evaluate(async () => {
    const { firstLine, passage, shelfAccess } = await import('/ui/js/library-passage.js');
    const rawText = '# Tides\n<!-- skip\nthis -->\n> *The gulls went first,* and then **Ada**.\n- [[Soundings|The tide]] was `low` at [dawn](shore.md).[^1]\n[^1]: a note';
    const draft = { id: 'ms-tide', chapters: [{ id: 'ms-tide/01', rawText }] }, may = await shelfAccess();
    const end = await passage(draft, may);
    return [firstLine(draft, may), end.text, end.href, rawText === draft.chapters[0].rawText];
  });
  const first = 'The gulls went first, and then Ada.';
  equal(result, [first, first + '\nThe tide was low at dawn.', '#studio/ms-tide/01?line=4', true], 'draft words');
});

await check('emphasis spanning verse ends at its own mark and leaves literal stars alone', async () => {
  const p = await t.page('#library', { ready: '.shelf' });
  const got = await p.evaluate(async () => {
    const { firstLine, passage } = await import('/ui/js/library-passage.js'), may = () => true;
    return Promise.all(['*', '**', '_'].map(async sign => {
      const rawText = '# Boats\n\n' + sign + 'The gulls went first,\nand then the boats,\nand nobody counted them.' + sign + '\n\nCount 2 * 3 boats.*';
      const draft = { id: 'ms-boats', chapters: [{ id: 'ms-boats/01', rawText }] };
      const end = await passage(draft, may);
      return [firstLine(draft, may), end.text, end.href];
    }));
  });
  for (const result of got) equal(result, ['The gulls went first,', 'The gulls went first,\nand then the boats,\nand nobody counted them.\nCount 2 * 3 boats.*', '#studio/ms-boats/01?line=3'], 'verse');
});

await check('literal signs in verse and fenced code before it keep their places', async () => {
  const p = await t.page('#library', { ready: '.shelf' });
  const found = await p.evaluate(async () => {
    const { firstLine, passage } = await import('/ui/js/library-passage.js'), may = () => true;
    const rawText = ['```js', 'hidden()', '```', '*At the sea_wall,', 'count 2 * 3 boats.*', '', '\\*First', 'last\\*', '~~~~', 'code again', '~~~~'].join('\n');
    const draft = { id: 'ms-wave', chapters: [{ id: 'ms-wave/01', rawText }] };
    const end = await passage(draft, may);
    return [firstLine(draft, may), end.text, end.href];
  });
  equal(found, ['At the sea_wall,', 'At the sea_wall,\ncount 2 * 3 boats.\n*First\nlast*', '#studio/ms-wave/01?line=4'], 'literal signs');
});

await check('a late passage resolves cleanly without leaving an empty excerpt box', async () => {
  const p = await t.page('#library/w-moby-dick', { ready: '.lib-flap-excerpt' });
  await p.evaluate(async () => {
    window.ALEXANDRIA.loadText = () => new Promise(resolve => { window.noPassage = () => resolve(null); });
    (await import('/ui/js/router.js')).redraw();
  });
  await p.waitForFunction(() => window.noPassage && document.querySelector('.lib-flap-body[hidden]'));
  await p.evaluate(() => window.noPassage());
  await p.waitForTimeout(80);
  equal(await p.locator('.lib-flap-excerpt').count(), 0, 'no empty excerpt rendered');
});

await check('the sentence where you stopped links to its paragraph and offset', async () => {
  const p = await t.page('#library/w-moby-dick', { ready: '.lib-flap-excerpt' });
  const at = await p.evaluate(async () => {
    const { store } = await import('/ui/js/store.js');
    const t = await window.ALEXANDRIA.loadText('t-moby-dick-1'), b = t.blocks.find(b => b.text?.includes('Some years ago'));
    store.set('place.w-moby-dick', { book: .2, textId: t.id, block: b.id, at: b.text.indexOf('Some years ago') + 6 });
    (await import('/ui/js/router.js')).redraw();
    return [b.id, b.text.indexOf('Some years ago')];
  });
  const link = p.locator('.lib-flap-excerpt');
  await link.waitFor();
  ok((await link.innerText()).startsWith('Some years ago'), 'not the sentence at the saved place');
  const query = new URLSearchParams((await link.getAttribute('href')).split('?')[1]);
  equal([query.get('at'), Number(query.get('start'))], at, 'reading target');
  await link.click();
  await p.waitForSelector('.book .blk');
  ok(await p.locator('[data-block="' + at[0] + '"]').first().isVisible(), 'the book did not open there');
});

await check('last mark, last words, withheld draft lines, and no invented opening', async () => {
  const p = await t.page('#library', { ready: '.shelf' });
  const found = await p.evaluate(async () => {
    const { passage, firstLine, shelfAccess } = await import('/ui/js/library-passage.js'), A = window.ALEXANDRIA;
    const may = await shelfAccess();
    const book = { id: 'last', status: 'read', toc: [{ textId: 'last-1' }, { textId: 'credits', matter: 'back' }] };
    const draft = { id: 'ms-one', chapters: [{ id: 'ms-one/01', rawText: '# Title\n<!-- skip\nthis -->\n%% and\nthis %%\n[^1]: note\n   body\nAt dawn.\nAt dusk.\n%% secret %%' }] };
    A.loadText = async () => ({ workId: 'last', blocks: [{ id: 'one', kind: 'h', text: 'Chapter I.' }, { id: 'two', kind: 'p', text: 'A door opened. A door closed.' }] });
    const last = await passage(book, may);
    const { store } = await import('/ui/js/store.js');
    store.set('place.almost', { book: .98, block: 'one', textId: 'almost-1', at: 0 });
    const loader = A.loadText;
    A.loadText = async () => ({ ...await loader(), workId: 'almost' });
    const almost = await passage({ id: 'almost', status: 'read', progress: 1 }, may);
    A.loadText = loader;
    A.annotations.push({ id: 'a1', textId: 'last-1', workId: book.id, quote: 'Old. A door opened.' });
    const mark = await passage(book, may);
    A.loadText = async () => ({ workId: 'last', blocks: [{ kind: 'h', text: 'One.' }, { kind: 'epigraph', text: 'Motto.' }, { text: 'IV' }] });
    return [last.text, almost.text, mark.text, firstLine(draft, may), (await passage(draft, may)).text, (await passage(draft, may)).href, last.href.split('?')[0], !!await passage({ ...book, status: 'unread' }, may)];
  });
  equal(found, ['A door closed.', 'A door opened. A door closed.', 'A door opened.', 'At dawn.', 'At dawn.\nAt dusk.', '#studio/ms-one/01?line=8', '#reader/last-1', false], 'shelf words');
});
await check('the large line ends at a sentence or a phrase, also without spaces', async () => {
  const p = await t.page('#library/w-moby-dick', { ready: '.lib-flap-excerpt' });
  const got = await p.evaluate(async () => {
    const { setPassage } = await import('/ui/js/library-passage.js');
    const box = document.createElement('div');
    box.style.cssText = 'position:fixed;left:-9999px;width:480px;font:28px/1.2 serif';
    const head = document.createElement('strong'), rest = document.createElement('span');
    head.style.display = 'block';
    box.append(head, rest);
    document.body.append(box);
    try {
      return ['At dawn. A door opened.', 'At dawn, in May; ' + 'the river rose '.repeat(10) + '.',
        '水が流れ、' + '空が明るくなる'.repeat(10) + '。', '大'.repeat(64) + '。', 'A very long phrase '.repeat(12) + '.'].map(text => {
        setPassage(head, rest, text);
        return [head.textContent, rest.textContent === text.slice(head.textContent.length).trim()];
      });
    } finally { box.remove(); }
  });
  equal(got, [['At dawn.', true], ['At dawn, in May;', true], ['水が流れ、', true], ['', true], ['', true]], 'complete phrases');
});
await check('without a sentence the flap omits the excerpt section', async () => {
  const p = await t.page('#library/w-moby-dick', { ready: '.lib-flap-excerpt', query: '?theme=proof&fresh=1' });
  await p.evaluate(async () => {
    window.ALEXANDRIA.loadText = async () => ({ workId: 'w-moby-dick', blocks: [{ kind: 'h', text: 'Chapter I.' }] });
    (await import('/ui/js/router.js')).redraw();
  });
  await p.waitForSelector('.lib-flap-body[hidden]', { state: 'attached' });
  ok(!await p.locator('.lib-flap-excerpt').isVisible(), 'there are no words to show');
});
await check('the shelf follows the catalogue’s chapter and footnote references', async () => {
  const p = await t.page('#library', { ready: '.shelf' });
  await p.route('**/api/privacy/exclusions', route => route.fulfill({ json: {
    items: [{ ref: 't-wave:1' }], allow: [{ ref: 'ms-wave/01' }], alike: { 'ms-wave/01': 'ms-wave/02' },
  } }));
  const got = await p.evaluate(async () => {
    const { firstLine, passage, shelfAccess } = await import('/ui/js/library-passage.js'), A = window.ALEXANDRIA;
    const may = await shelfAccess(), book = { id: 'w-wave', status: 'read' };
    const draft = { id: 'ms-wave', chapters: [{ id: 'ms-wave/01', rawText: 'First.' }, { id: 'ms-wave/03', rawText: 'Third.' }] };
    A.loadText = async () => ({ workId: book.id, footnotes: [{ id: 't-wave:fn1', block: 't-wave:1' }, { id: 'custom', block: 't-wave:2' }, { id: 'loose' }, { id: 'other', block: 't-wave:1' }] });
    const note = { textId: 't-wave', workId: book.id, targetType: 'footnote' };
    A.annotations.push({ ...note, id: 'a-blue', target: 'custom', quote: 'Blue.' },
      { ...note, id: 'a-grey', target: 't-wave:fn1', quote: 'Grey.' }, { ...note, id: 'a-loose', target: 'loose', quote: 'Loose.' },
      { ...note, targetType: undefined, id: 'a-other', target: 'other', quote: 'Other.' });
    const mark = await passage(book, may);
    return [firstLine(draft, may), mark.text, mark.href];
  });
  equal(got, ['Third.', 'Blue.', '#reader/t-wave?at=a-blue'], 'shelf references');
});
await check('closed drafts, books, chapters, paragraphs and marks give no shelf words', async () => {
  for (const ref of ['ms-the-salt-assize', 'w-moby-dick', 'ms-other/01', 't-hidden', 't-end:1', 'a-held']) await setExclusion(t.dir, ref);
  const p = await t.page('#library/w-moby-dick', { ready: '.lib-flap-title' });
  const got = await p.evaluate(async () => {
    const { shelfAccess, passage, firstLine } = await import('/ui/js/library-passage.js'), A = window.ALEXANDRIA;
    const may = await shelfAccess(), book = { id: 'test', status: 'read', toc: [{ textId: 't-end' }] };
    const other = { id: 'ms-other', chapters: [{ id: 'ms-other/01', rawText: 'A closed page.' }] };
    A.loadText = async id => ({ workId: 'test', blocks: [{ id: id + ':1', text: 'A closed block.' }] });
    A.annotations.push({ id: 'a-held', workId: 'test', quote: 'A closed mark.', textId: 't-end' });
    return [firstLine(other, may), !!await passage(other, may), !!await passage(book, may),
      !!await passage({ ...book, toc: [{ textId: 't-hidden' }] }, may)];
  });
  equal(got, ['', false, false, false], 'closed words');
  equal(await p.locator('.lib-ink, .lib-flap-excerpt[href]').count(), 0, 'closed draft cover or book');
});
await t.finish();
