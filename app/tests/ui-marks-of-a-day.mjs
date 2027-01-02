#!/usr/bin/env node
// Your marks and notes in a book on an earlier day: found from the book and from the list of all pages, read one by one, brought back, undone.
import fs from 'node:fs';
import path from 'node:path';
import { authenticateContext, createRunner, launchBrowser, startRealServer } from './ui-harness.mjs';
import { captureArchiveSnapshot } from '../server/history/engine.mjs';
import { isExcluded, setExclusion } from '../server/memory/privacy.mjs';
import { marksApart, marksIn } from '../ui/js/marks.js';

const runner = createRunner(), errors = [];
const must = (ok, what) => { if (!ok) throw new Error(what); };
const mark = (id, block, quote, note = '', more = {}) => JSON.stringify({ id, date: '2026-05-01', kind: note ? 'note' : 'mark', workId: 'w-pilots', textId: 't-pilots-' + block[0], target: 't-pilots-' + block, quote, start: 0, end: quote.length, note, uids: ['u-' + id], ...more });
let srv = null, browser = null;
try {
  await runner.check('two days of marks are set against each other in the order of the book, also when an id has changed', () => {
    const now = [mark('a-3', '2:1', 'The lamp'), mark('a-1', '1:2', 'The bar', 'It moved.')].join('\n'), then = ['not a mark', mark('a-9', '1:2', 'The bar', 'It stood.', { uids: ['u-a-1'] }), mark('a-2', '1:10', 'The post')].join('\r\n');
    const apart = marksApart(now, then, ['t-pilots-1', 't-pilots-2']);
    const got = apart.map(x => (x.same ? '=' + x.same.quote : `${x.mine?.note || x.mine?.quote || '-'}|${x.theirs?.note || x.theirs?.quote || '-'}`));
    must(got.join() === 'It moved.|It stood.,-|The post,The lamp|-', got.join());
    must(apart.map(x => x.target).join() === 't-pilots-1:2,t-pilots-1:10,t-pilots-2:1', 'targets: ' + apart.map(x => x.target).join());
    must(marksIn('\uFEFF' + now).length === 2 && marksIn(null).length === 0, 'the marks in a file');
  });

  srv = await startRealServer();
  const at = rel => path.join(srv.archiveDir, rel), put = (rel, words) => { fs.mkdirSync(path.dirname(at(rel)), { recursive: true }); fs.writeFileSync(at(rel), words); };
  const day = n => new Date(Date.now() - n * 864e5).toISOString().slice(0, 10), take = n => captureArchiveSnapshot(srv.archiveDir, { auto: true, day: day(n) });
  const file = 'notes/w-pilots.jsonl', line = n => `On night ${n} the pilots stood in the harbour, and it was a long winter before the lamp came back.`;
  put('books/w-pilots/meta.json', JSON.stringify({ id: 'w-pilots', title: 'The Pilots', author: 'A. Pell', year: 1900, textIds: ['t-pilots-1', 't-pilots-2'] }));
  for (const [c, title] of [[1, 'The Bar'], [2, 'The Lamp']]) put(`books/w-pilots/text/00${c}.json`, JSON.stringify({ id: 't-pilots-' + c, workId: 'w-pilots', title, blocks: [1, 2, 3, 4, 5, 6].map(n => ({ id: `t-pilots-${c}:${n}`, n, kind: 'p', text: line(n) })) }));
  const q = n => `On night ${n} the pilots stood`, kept = [3, 4, 5, 6].map(n => mark('a-1' + n, '1:' + n, q(n), n === 3 ? 'Count them.' : ''));
  put(file, [mark('a-01', '1:1', q(1), 'Who went first?')].join('\n') + '\n'); await take(9);
  const then = [mark('a-01', '1:1', q(1), 'Who went first, then?'), ...kept, mark('a-02', '2:2', q(2), 'The winter again.')].join('\n') + '\n';
  put(file, then); const four = await take(4);
  const now = [mark('a-01', '1:1', q(1), 'The keeper went first.'), ...kept, mark('a-03', '2:3', q(3))].join('\n') + '\n';
  put(file, now);

  browser = await launchBrowser();
  const ctx = await browser.newContext({ viewport: { width: 1280, height: 800 }, reducedMotion: 'reduce' });
  await authenticateContext(ctx, srv);
  const page = await ctx.newPage();
  page.setDefaultTimeout(process.env.CI ? 20000 : 9000);
  page.on('pageerror', e => errors.push(e.message));
  const button = name => page.getByRole('button', { name, exact: true }), shows = words => page.waitForFunction(w => document.querySelector('.tw-text')?.innerText.includes(w), words);
  const sides = () => page.locator('.tw-side').evaluateAll(all => all.map(x => x.innerText.trim().replace(/\s*\n+\s*/g, ' / ')));

  await runner.check('your notes in a book lead to the same notes on earlier days', async () => {
    await page.goto(`${srv.baseUrl}/ui/index.html?fresh&nohint&theme=mordant#reader/t-pilots-1`);
    await page.waitForSelector('.reading-host');
    await page.waitForFunction(() => document.querySelector('.reading-host')?.textContent.includes('pilots stood'));
    await page.keyboard.press('c');
    must(!(await page.getByRole('link', { name: 'Earlier days' }).isVisible()), 'beside the contents too');
    await page.locator('.pp-tabs button', { hasText: 'Notes' }).click();
    await page.getByRole('link', { name: 'Earlier days' }).press('Enter');
    await shows('Who went first, then?');
    must((await page.textContent('.tw-head h1')) === 'The Pilots', 'its name: ' + await page.textContent('.tw-head h1'));
    const on = await page.locator('#places [aria-current]').allTextContents(); must(on.join() === 'Reader', 'marked in the bar: ' + on);
  });
  await runner.check('each mark stands with its passage and your note, by chapter; what is the same is folded', async () => {
    must((await sides()).join(' | ') === `${q(1)} / The keeper went first. | ${q(1)} / Who went first, then? |  | ${q(2)} / The winter again. | ${q(3)} | `, (await sides()).join(' | '));
    must((await page.locator('.tw-chapter').allTextContents()).join() === 'The Bar,The Lamp', 'the chapters: ' + await page.locator('.tw-chapter').allTextContents());
    must(!/[{}]|uids/.test(await page.innerText('.tw-text')), 'data is shown');
    must((await button('Keep beside').count()) === 0, 'a file of marks cannot be kept beside itself');
    await button('4 more').press('Enter'); await shows('Count them.');
    must((await page.locator('.tw-mark').count()) === 4, 'unfolded: ' + await page.locator('.tw-mark').count());
  });
  await runner.check('the day before is one key away', async () => {
    await page.locator('.eg-list').focus(); await page.keyboard.press('ArrowDown'); await shows('Who went first?');
    must(!/The winter again/.test(await page.innerText('.tw-text')), 'a mark that was not made yet');
    await page.keyboard.press('ArrowUp'); await shows('The winter again.');
  });
  await runner.check('they are brought back as they were, and Undo gives you today’s again', async () => {
    await button('Bring back').press('Enter');
    await page.waitForFunction(() => location.hash.startsWith('#reader/'));
    must(fs.readFileSync(at(file), 'utf8') === then, 'the file: ' + fs.readFileSync(at(file), 'utf8'));
    await page.locator('#toast button').click();
    await page.waitForFunction(() => document.querySelector('#toast')?.textContent.includes('As it was'));
    must(fs.readFileSync(at(file), 'utf8') === now, 'not as it was: ' + fs.readFileSync(at(file), 'utf8'));
  });
  await runner.check('among all pages of a day the book leads there; when no mark is left, they stand alone', async () => {
    fs.unlinkSync(at(file));
    await page.evaluate(id => { location.hash = '#days?v=' + id; }, encodeURIComponent(four.id || four.snapshot.id));
    await page.locator('a.ad-row', { hasText: 'The Pilots' }).press('Enter');
    await shows('Count them.');
    must((await page.locator('.tw-side').count()) === 0 && (await page.locator('.tw-mark').count()) === 6, 'marks: ' + await page.locator('.tw-mark').count());
    await button('Bring back').press('Enter');
    await page.waitForFunction(() => location.hash.startsWith('#reader/'));
    must(fs.readFileSync(at(file), 'utf8') === then, 'not brought back');
  });
  const api = (method, url, body) => fetch(srv.baseUrl + url, { method, headers: { ...srv.headers, 'Content-Type': 'application/json' }, body: JSON.stringify(body) }).then(async r => ({ status: r.status, ...(await r.json()) }));
  const revNow = async v => (await fetch(`${srv.baseUrl}/api/history/page/version?path=${file}&versionId=${v}`, { headers: srv.headers }).then(r => r.json())).currentRev;
  const fourth = 'snap:' + (four.id || four.snapshot.id), back = async rev => api('POST', '/api/history/page/restore', { path: file, versionId: fourth, mode: 'replace', expectedCurrentRev: rev });
  await runner.check('a note you write at that very moment is not written over, whichever comes first', async () => {
    for (const wait of [0, 5, 15, 40]) {
      put(file, now); const rev = await revNow(fourth), words = 'Just now, ' + wait;
      const write = () => api('POST', '/api/annotations', { textId: 't-pilots-2', block: '4', quote: q(4), start: 0, end: q(4).length, note: words, kind: 'note' });
      const [done, made] = await Promise.all(wait ? [back(rev), new Promise(r => setTimeout(r, wait)).then(write)] : [write().then(x => x), back(rev)].reverse());
      must(made.status === 201 && [200, 409].includes(done.status), `${made.status} and ${done.status}`);
      must(fs.readFileSync(at(file), 'utf8').includes(words), `written ${wait} ms after, and gone (brought back: ${done.status})`);
    }
  });
  await runner.check('a private mark that had another id on that day is private under that one too; the others are not', async () => {
    put(file, [mark('a-01-abcdef', '1:1', q(1), 'The keeper went first.', { uids: ['u-a-01'] }), ...kept].join('\n') + '\n'); await setExclusion(srv.archiveDir, 'a-01-abcdef');
    must((await back(await revNow(fourth))).status === 200, 'not brought back');
    must(await isExcluded(srv.archiveDir, 'a-01'), 'it is open'); must(!(await isExcluded(srv.archiveDir, 'a-02')) && !(await isExcluded(srv.archiveDir, 'a-13')), 'too much is private');
  });
  await runner.check('of a long passage that is the same, two lines stand above what differs, and they open to all of it', async () => {
    const passage = Array.from({ length: 8 }, (_, i) => line(i + 1)).join(' '), note = words => Array.from({ length: 20 }, (_, i) => (i === 16 ? words : 'Line ' + (i + 1) + ' of the note.')).join('\n'); let of = null;
    const stands = async (was, is, n) => { put(file, mark('a-01', '1:1', passage, was) + '\n'); of = await take(n); put(file, mark('a-01', '1:1', passage, is) + '\n'); await page.goto('about:blank'); await page.goto(`${srv.baseUrl}/ui/index.html?fresh&nohint&theme=mordant#days/${file}?v=snap:${encodeURIComponent(of.id || of.snapshot.id)}`); await shows(is.split('\n').pop()); };
    await stands('It stood.', 'It moved.', 3);
    const long = page.locator('.tw-long'), tall = () => long.evaluateAll(all => all.map(x => Math.round(x.getBoundingClientRect().height)));
    const [one, two] = await tall(); must(one === two && one < 90 && (await long.count()) === 2, 'the passage: ' + await tall());
    must(await page.locator('.tw-said mark').first().evaluate(m => m.getBoundingClientRect().bottom < innerHeight), 'what differs is out of sight');
    await long.first().press('Enter'); const [left, right] = await tall(); must(left === right && left > 2 * one, 'unfolded: ' + [left, right]);
    await stands(note('It stood.'), note('It moved.'), 2);
    const seen = await page.evaluate(() => { const box = document.querySelector('.tw.scroller').getBoundingClientRect(); return [...document.querySelectorAll('.tw-said mark')].map(m => m.getBoundingClientRect()).every(r => r.top > box.top && r.bottom < box.bottom); }); must(seen, 'what differs in a long note is out of sight');
  });
  await runner.check('marks that went when you brought a day back are not taken for lost ones, also when the app stops the next moment', async () => {
    put(file, now); must((await back(await revNow(fourth))).status === 200, 'not brought back');
    const known = () => { try { return JSON.parse(fs.readFileSync(at('.alexandria/check.json'), 'utf8')).written[file][3].join(); } catch { return null; } }, ids = marksIn(then).map(m => m.id).join();
    for (let i = 0; i < 200 && known() !== ids; i++) await new Promise(r => setTimeout(r, 25));
    must(known() === ids, 'known as written: ' + known());
    await api('POST', '/api/archive/check', {}); const { items } = await fetch(srv.baseUrl + '/api/archive/check', { headers: srv.headers }).then(r => r.json());
    must(!items.some(i => i.file === file), 'listed: ' + JSON.stringify(items));
  });
  await runner.check('marks in two found chapters of one stored text stand under their own chapter headings on earlier days', async () => {
    const diaryProse = (tag) => Array.from({ length: 6 }, (_, i) => `Along the breakwater of ${tag} entry ${i + 1}, the harbour watch kept the lantern lit above the wet stones and noted each turn of the tide in the logbook.`);
    const diaryLines = [
      'April 7, 1928', 'The first barometer stood by the window on April seventh.', ...diaryProse('apr7'),
      'June 2, 1910', 'The silver compass lay on the cedar chart table in June.', ...diaryProse('jun2'),
      'April 6, 1928', ...diaryProse('apr6'),
      'April 8, 1928', 'The lantern glass was cleaned before dusk on April eighth.', ...diaryProse('apr8'),
    ];
    const diaryId = 'w-dated-days', diaryFile = 'notes/w-dated-days.jsonl';
    put(`books/${diaryId}/meta.json`, JSON.stringify({ id: diaryId, title: 'Harbour Diary', author: 'E. Lind', year: 1928, textIds: ['t-dd-1'] }));
    put(`books/${diaryId}/text/001.json`, JSON.stringify({
      id: 't-dd-1', workId: diaryId, n: 1, title: 'Section 1', short: 'Section 1',
      blocks: diaryLines.map((text, i) => ({ id: `t-dd-1:${i + 1}`, n: i + 1, kind: 'p', text, page: 1 + Math.floor(i / 4) })),
    }));
    const dMark = (id, block, quote, note = '') => JSON.stringify({
      id, date: '2026-05-01', kind: note ? 'note' : 'mark', workId: diaryId, textId: 't-dd-1', target: block, quote, start: 0, end: quote.length, note, uids: ['u-' + id],
    });
    // April 7 block is t-dd-1:2; June 2 block is t-dd-1:10; April 8 block is t-dd-1:25
    const bApr7 = 't-dd-1:2', bJun2 = `t-dd-1:${diaryLines.indexOf('The silver compass lay on the cedar chart table in June.') + 1}`, bApr8 = `t-dd-1:${diaryLines.indexOf('The lantern glass was cleaned before dusk on April eighth.') + 1}`;
    put(diaryFile, dMark('ad-1', bApr7, 'The first barometer stood', 'April note') + '\n');
    const diarySnap = await take(1);
    put(diaryFile, [
      dMark('ad-1', bApr7, 'The first barometer stood', 'April note'),
      dMark('ad-2', bJun2, 'The silver compass lay', 'June note'),
      dMark('ad-3', bApr8, 'The lantern glass was cleaned', 'Later April note'),
    ].join('\n') + '\n');
    await page.goto('about:blank');
    await page.goto(`${srv.baseUrl}/ui/index.html?fresh&nohint&theme=mordant#days/${diaryFile}?v=snap:${encodeURIComponent(diarySnap.id || diarySnap.snapshot.id)}`);
    await shows('Later April note');
    const headings = await page.locator('.tw-chapter').allTextContents();
    must(headings.join('|') === 'April 7, 1928|June 2, 1910|April 8, 1928', 'diary chapters on earlier day: ' + JSON.stringify(headings));
  });
  await runner.check('cold load: Days, Library flap/Continue, left bar, Morning, and Search resolve a chapter across page ranges and a trailing Epilogue without opening the Reader', async () => {
    const longP = (tag, n) => Array.from({ length: n }, (_, i) => `Across the wet breakwater of ${tag} paragraph ${i + 1}, the harbour watch kept the brass lamp lit above the quay and recorded each sounding before dusk.`);
    const rangeId = 'w-range-cold', rangeFile = 'notes/w-range-cold.jsonl';
    const r1Lines = [
      'ALPHA', 'The iron bell sounded along the north quay in Alpha.', ...longP('alpha', 6),
      'BETA', 'Beta opened beside the narrow stone stairs.', ...longP('beta1', 4),
    ];
    const r2Lines = [
      'The copper lantern hung over Beta after the range break.', ...longP('beta2', 5),
      'GAMMA', 'Gamma began with the frost along the outer wall.', ...longP('gamma', 6),
    ];
    const epLines = [
      'The harbour ledger closed in the Epilogue.', ...longP('epilogue', 3),
    ];
    const makePageBlocks = (tid, lines, startPg) => lines.map((text, i) => ({
      id: `${tid}:${i + 1}`, n: i + 1, kind: 'p', text, page: startPg + Math.floor(i / 2),
    }));
    put(`books/${rangeId}/meta.json`, JSON.stringify({
      id: rangeId, title: 'Harbour Reaches', short: 'Harbour Reaches', author: 'E. Marsh', year: 1924,
      textIds: ['t-rc-1', 't-rc-2', 't-rc-3'],
      toc: [
        { label: 'Pages 1-40', textId: 't-rc-1' },
        { label: 'Pages 41-80', textId: 't-rc-2' },
        { label: 'Epilogue', textId: 't-rc-3' },
      ],
    }));
    put(`books/${rangeId}/text/001.json`, JSON.stringify({
      id: 't-rc-1', workId: rangeId, n: 1, title: 'Pages 1-40', short: 'Pages 1-40',
      blocks: makePageBlocks('t-rc-1', r1Lines, 1),
    }));
    put(`books/${rangeId}/text/002.json`, JSON.stringify({
      id: 't-rc-2', workId: rangeId, n: 2, title: 'Pages 41-80', short: 'Pages 41-80',
      blocks: makePageBlocks('t-rc-2', r2Lines, 41),
    }));
    put(`books/${rangeId}/text/003.json`, JSON.stringify({
      id: 't-rc-3', workId: rangeId, n: 3, title: 'Epilogue', short: 'Epilogue',
      blocks: makePageBlocks('t-rc-3', epLines, 81),
    }));
    const rMark = (id, textId, block, quote, note) => JSON.stringify({
      id, date: '2026-05-02', kind: 'note', workId: rangeId, textId, target: block, quote, start: 0, end: quote.length, note, uids: ['u-' + id],
    });
    const bAlpha = 't-rc-1:2';
    const bBeta2 = 't-rc-2:1';
    const bGamma = `t-rc-2:${r2Lines.indexOf('Gamma began with the frost along the outer wall.') + 1}`;
    const bEpilogue = 't-rc-3:1';
    put(rangeFile, rMark('arc-1', 't-rc-1', bAlpha, 'The iron bell sounded', 'Alpha cold note') + '\n');
    const rangeSnap = await take(1);
    put(rangeFile, [
      rMark('arc-1', 't-rc-1', bAlpha, 'The iron bell sounded', 'Alpha cold note'),
      rMark('arc-2', 't-rc-2', bBeta2, 'The copper lantern hung over Beta', 'Beta across range note'),
      rMark('arc-3', 't-rc-2', bGamma, 'Gamma began with the frost', 'Gamma cold note'),
      rMark('arc-4', 't-rc-3', bEpilogue, 'The harbour ledger closed', 'Epilogue cold note'),
    ].join('\n') + '\n');

    // Save reading place in Beta after the range break (t-rc-2:1) before opening any page cold.
    for (const [key, value] of [
      ['last.reader', 't-rc-2'],
      [`last.${rangeId}`, 't-rc-2'],
      [`place.${rangeId}`, { textId: 't-rc-2', block: bBeta2, at: 0, book: 0.45 }],
      [`bookmarks.${rangeId}`, [{ textId: 't-rc-2', block: bBeta2, at: 0, quote: 'The copper lantern hung over Beta', frac: 0.05, date: '2026-05-02' }]],
    ]) {
      const r = await api('PUT', '/api/state', { key, value });
      must(r.status === 200, `PUT /api/state ${key}: ${r.status}`);
    }

    // 1. Open Days completely cold (new page, Reader never opened for Harbour Reaches).
    const coldPage = await ctx.newPage();
    coldPage.setDefaultTimeout(process.env.CI ? 20000 : 9000);
    coldPage.on('pageerror', e => errors.push(e.message));
    try {
      await coldPage.goto(`${srv.baseUrl}/ui/index.html?nohint&theme=mordant#days/${rangeFile}?v=snap:${encodeURIComponent(rangeSnap.id || rangeSnap.snapshot.id)}`);
      await coldPage.waitForFunction(() => document.querySelector('.tw-text')?.innerText.includes('Epilogue cold note'));
      const coldDays = await coldPage.evaluate(async (wid) => {
        const { A } = await import('/ui/js/archive.js');
        const w = A.get(wid);
        const sections = [];
        let cur = '';
        for (const el of document.querySelectorAll('.tw-text > *')) {
          if (el.matches('h2.tw-chapter')) cur = el.textContent.trim();
          else if (el.matches('.tw-fork, .tw-mark')) sections.push(`${cur}:${el.innerText.replace(/\s+/g, ' ').trim()}`);
        }
        return {
          loadedAnchors: w?.anchorTexts?.length || 0,
          headings: [...document.querySelectorAll('.tw-chapter')].map(e => e.textContent.trim()),
          sections,
        };
      }, rangeId);
      must(coldDays.loadedAnchors === 1, 'Days check must run cold (only 1 anchorText loaded), got ' + coldDays.loadedAnchors);
      must(coldDays.headings.join('|') === 'Alpha|Beta|Gamma|Epilogue', 'cold Days headings: ' + JSON.stringify(coldDays.headings));
      must(coldDays.sections.some(s => s.startsWith('Beta:') && s.includes('Beta across range note')), 'Beta mark under Beta: ' + JSON.stringify(coldDays.sections));
      must(coldDays.sections.some(s => s.startsWith('Epilogue:') && s.includes('Epilogue cold note')), 'Epilogue mark under Epilogue: ' + JSON.stringify(coldDays.sections));

      // 2. Continue label and left-bar headingIndexAt while strictly cold (still only 1 anchorText loaded).
      const coldApi = await coldPage.evaluate(async (wid) => {
        const { A } = await import('/ui/js/archive.js');
        const { openLabel } = await import('/ui/js/router.js');
        const { headingIndexAt } = await import('/ui/js/found-headings.js');
        const w = A.get(wid);
        const betaLabel = openLabel(w);
        const betaRailIdx = headingIndexAt(w, { textId: 't-rc-2', block: 't-rc-2:1' });
        const epilogueRailIdx = headingIndexAt(w, { textId: 't-rc-3', block: 't-rc-3:1' });
        window.AX.store.set('place.' + wid, { textId: 't-rc-3', block: 't-rc-3:1', at: 0, book: 0.95 });
        const epilogueLabel = openLabel(w);
        window.AX.store.set('place.' + wid, { textId: 't-rc-2', block: 't-rc-2:1', at: 0, book: 0.45 });
        return { loadedAnchors: w?.anchorTexts?.length || 0, betaLabel, epilogueLabel, betaRailIdx, epilogueRailIdx };
      }, rangeId);
      must(coldApi.loadedAnchors === 1, 'Continue/rail check must stay cold, got ' + coldApi.loadedAnchors);
      must(coldApi.betaLabel === 'Continue, Beta', 'cold Continue label in Beta: ' + JSON.stringify(coldApi));
      must(coldApi.epilogueLabel === 'Continue, Epilogue', 'cold Continue label in Epilogue: ' + JSON.stringify(coldApi));
      must(coldApi.betaRailIdx === 1 && coldApi.epilogueRailIdx === -1, 'cold left-bar headingIndexAt: ' + JSON.stringify(coldApi));

      // 3. Search strictly cold (only 1 anchorText loaded, Reader never opened): finds Beta across range break and Epilogue.
      await coldPage.keyboard.press('Control+k');
      await coldPage.waitForSelector('#finder:not([hidden]) input');
      await coldPage.fill('#finder input', 'copper lantern hung over Beta');
      await coldPage.waitForFunction(() => document.querySelectorAll('#finder .fi-hit').length > 0);
      const searchBeta = await coldPage.evaluate(() => [...document.querySelectorAll('#finder .fi-hit')].map(e => e.textContent.replace(/\s+/g, ' ').trim()));
      must(searchBeta.some(s => s.includes('Beta')) && !searchBeta.some(s => /Pages 41/i.test(s)), 'cold Search Beta: ' + JSON.stringify(searchBeta));
      await coldPage.fill('#finder input', 'harbour ledger closed');
      await coldPage.waitForFunction(() => [...document.querySelectorAll('#finder .fi-hit')].some(e => e.textContent.includes('Epilogue')));
      const searchEp = await coldPage.evaluate(() => [...document.querySelectorAll('#finder .fi-hit')].map(e => e.textContent.replace(/\s+/g, ' ').trim()));
      must(searchEp.some(s => s.includes('Epilogue')), 'cold Search Epilogue: ' + JSON.stringify(searchEp));
      await coldPage.keyboard.press('Escape');

      // 4. Library flap cold (Reader never opened): highlights Beta in the flap chapter list.
      await coldPage.goto(`${srv.baseUrl}/ui/index.html?nohint&theme=mordant#library/${rangeId}`);
      await coldPage.waitForSelector('.lib-flap:not([hidden]) .lib-flap-chapters');
      const hereChap = await coldPage.evaluate(() => document.querySelector('.lib-flap .lib-flap-ch.here .lib-flap-ch-name')?.textContent?.trim() || '');
      must(hereChap === 'Beta', 'cold Library flap highlights Beta, got: ' + JSON.stringify(hereChap));

      // 5. Morning page cold (Reader never opened): shows Beta, never Pages 41-80.
      await coldPage.goto(`${srv.baseUrl}/ui/index.html?nohint&theme=mordant#morning`);
      await coldPage.waitForFunction(() => (document.querySelector('#main')?.textContent || '').includes('Harbour Reaches'));
      const coldMorning = await coldPage.evaluate(() => document.querySelector('#main')?.textContent || '');
      must(coldMorning.includes('Beta') && !/Pages 41-80/i.test(coldMorning), 'cold Morning page chapter name: ' + coldMorning.slice(0, 600));
    } finally {
      await coldPage.close();
    }
  });
  await runner.check('the marks of a book that you removed come back without opening another book', async () => {
    must((await api('DELETE', '/api/works/w-pilots')).status === 200, 'not removed'); put(file, now); await page.goto(`${srv.baseUrl}/ui/index.html?fresh&nohint&theme=mordant#days/${file}?v=${encodeURIComponent(fourth)}`); await shows('The winter again.'); must((await page.textContent('.tw-head h1')) === 'The Pilots', 'called ' + await page.textContent('.tw-head h1'));
    await button('Bring back').press('Enter'); await page.waitForFunction(() => /^#days(\?|$)/.test(location.hash)); must(fs.readFileSync(at(file), 'utf8') === then, 'not brought back');
  });
  await runner.check('nothing failed on the page', () => must(!errors.length, errors.join('; ')));
} catch (e) {
  await runner.check('the page could be driven', () => { throw e; });
} finally {
  if (browser) await browser.close();
  if (srv) await (srv.close ? srv.close() : srv.stop());
}
process.exit(runner.finish() ? 1 : 0);
