// The first press on Studio, the title of a book, and Back.
import fs from 'node:fs';
import path from 'node:path';
import { openStudio, equal, ok } from './helpers/studio.mjs';
import { nav } from './ui-harness.mjs';
import { seedFolders } from './helpers/studio-folders.mjs';
import { noteLabel, planningIndex } from '../ui/studio/table-notes.js';

const t = await openStudio();
const { check } = t.runner;

await check('the last empty chapter stays small, and the book opens into its working folders', async () => {
  const a = await t.archive({ title: 'White Ground', chapters: [
    { n: 1, title: 'The Crossing', text: 'There was no wind on the river.' },
    { n: 2, title: 'Breakwater', text: '' },
  ] });
  seedFolders(a.dir);
  await a.api('GET', '/api/notes/tree?sync=1');
  await a.api('PUT', '/api/manuscripts/' + t.MS + '/belongs', { folders: ['White Ground'] });
  const p = t.watch(await (await t.context()).newPage());
  await p.setViewportSize({ width: 1920, height: 1080 });
  await p.goto(a.base + '/ui/index.html?theme=proof&light=night&nohint#studio/' + t.MS + '/02');
  await p.waitForSelector('.writing-page .cm-content');
  await nav.place(p, 'Library');
  await p.waitForSelector('.page.library');
  await nav.place(p, 'Studio');
  await p.waitForSelector('.tb-folio');
  equal(await p.locator('.tb-open-sheet').getAttribute('data-n'), '1', 'the open page has words');
  equal(await p.locator('.tb-sheet').count(), 1, 'the opening is shown once');
  equal(await p.locator('.tb-empty-act').allTextContents(), ['Write', 'Plan'], 'bare chapter has both actions');
  equal(await p.locator('.tb-folio h3 a').allTextContents(),
    ['Witnesses','Wharves','Dues','Boundaries','Weather','Letters','Logbook','Soundings','Bells','Estuary','Sketches','Old drafts'],
    'working folders first, dated runs stay together and retired material comes last');
  equal(await p.locator('.tb-folio small:first-of-type').first().textContent(), '31', 'the count belongs to the folder');
  equal(await p.locator('.tb-folio').first().locator(':scope > a').allTextContents().then(x => x.slice(0,2)), ['Ines Vale','Hale the younger'], 'file names are readable');
  const log = p.locator('.tb-folio', { hasText:'Logbook' });
  ok((await log.textContent()).includes('winter crossing'), 'date comes after the name');
  equal(await log.locator('a small').first().textContent(), '2024-04-01', 'the date remains visible');
  ok(!(await p.locator('.tb-changes').textContent()).includes('Options'), 'tool settings do not enter the ledger');
  await p.locator('.tb-folio h3 a').first().click();
  await p.waitForFunction(() => location.hash.startsWith('#human-memory/f/'));
  await p.goBack();
  await p.waitForSelector('.tb-open-sheet');
  await p.close();
});

await check('larger planning folders displace small groups even when the first level fills the page', async () => {
  equal(noteLabel('2024-04'), ['2024-04', ''], 'a date alone stays intact');
  equal(noteLabel('south_quay-boat-2'), ['south quay boat-2', ''], 'only separators between letters become spaces');
  equal(noteLabel('2026-12-29 — Clara Vane Continuity & Motivation Audit'), ['Clara Vane Continuity & Motivation Audit', '2026-12-29'], 'em-dash after date is stripped');
  equal(noteLabel('2026-12-29 – Harbour Tide-Table Check'), ['Harbour Tide-Table Check', '2026-12-29'], 'en-dash after date is stripped');
  equal(noteLabel('2026-12-29 · Act I Opening Pacing Note'), ['Act I Opening Pacing Note', '2026-12-29'], 'middle dot after date is stripped');
  equal(noteLabel('2026-12-29: Meeting Notes'), ['Meeting Notes', '2026-12-29'], 'colon after date is stripped');
  equal(noteLabel('2026-12-29 — '), ['2026-12-29 — ', ''], 'date with empty suffix stays intact');
  const notes = [];
  const add = (folder, n) => {
    for (let i=0; i<n; i++) notes.push({ folder, path: folder + '/' + i + '.md', title: folder + i, opening: 'A line', mtime_ms: notes.length });
  };
  for (const child of ['Crew','Harbours','Signals']) add('Book/Atlas/' + child, 12);
  for (let i=0; i<14; i++) add('Book/Scrap ' + i, 1);
  add('Book/Old sheets', 25);
  const { groups } = planningIndex(notes, ['Book']);
  equal(groups.length, 12, 'twelve groups');
  equal(groups.slice(0,3).map(g => g.path), ['Book/Atlas/Signals','Book/Atlas/Harbours','Book/Atlas/Crew'], 'size then recency');
});

await check('the book title leads home, Back keeps the caret, and only writing today resumes', async () => {
  const a = await t.archive();
  const p = t.watch(await (await t.context()).newPage());
  await p.goto(a.base + '/ui/index.html?nohint#studio');
  await p.click('.tb-write-btn');
  const editor = '.writing-page .cm-content';
  await p.waitForSelector(editor);
  await p.keyboard.press('Control+End');
  await p.keyboard.type(' Late light.');
  await p.keyboard.press('ArrowLeft');
  const head = () => p.evaluate(() => AX.state.page.view.state.selection.main.head);
  const at = await head();
  if (!(await p.locator('.pp-book-home').isVisible())) await p.keyboard.press('Alt+c');
  await p.click('.pp-book-home');
  await p.waitForSelector('.tb-open-sheet');
  await p.goBack();
  await p.waitForSelector(editor);
  equal(await head(), at, 'Back restores the same line and character');
  await nav.place(p, 'Library');
  await p.waitForSelector('.page.library');
  await nav.place(p, 'Studio');
  await p.waitForSelector(editor);
  equal(await head(), at, 'writing today resumes');
  await nav.place(p, 'Library');
  await p.waitForSelector('.page.library');
  await p.evaluate(async id => (await import('/ui/js/store.js')).store.set('writtenDay.' + id, 'yesterday'), t.MS);
  await nav.place(p, 'Studio');
  await p.waitForSelector('.tb-open-sheet');
  await p.close();
});

await check('long names stay whole or end in dots, and small buttons can be pressed: the dashboard, Contents and the notes beside a draft', async () => {
  const long = 'Soundings Under the Ice Sheet and the Longer Account of the Winter Crossing';
  const a = await t.archive({ title: 'White Ground', chapters: [
    { n: 1, title: 'The Crossing', text: 'There was no wind on the river.' },
    { n: 2, title: long, text: 'The ice was thin that year.' },
    { n: 3, title: 'Antidisestablishmentarianism at Breakwater', text: 'Nobody waited.' },
  ] });
  const folder = path.join(a.dir, 'memory', 'notes', 'White Ground');
  fs.mkdirSync(folder, { recursive: true });
  fs.writeFileSync(path.join(folder, long + '.md'), '# ' + long + '\n\nA line at the third sluice.\n');
  await a.api('GET', '/api/notes/tree?sync=1');
  await a.api('PUT', '/api/manuscripts/' + t.MS + '/belongs', { folders: ['White Ground'] });
  const p = t.watch(await (await t.context()).newPage()), wrong = [];
  for (const [w, h] of [[1280, 800], [1920, 1080]]) {
    await p.setViewportSize({ width: w, height: h });
    await p.goto(a.base + '/ui/index.html?theme=proof&light=night&nohint#studio/' + t.MS + '/home');
    await p.waitForSelector('.tb-open-sheet');
    wrong.push(...await p.evaluate(size => {
      const out = [], inRail = document.documentElement.dataset.nav === 'left' && document.documentElement.dataset.railFolded !== 'true';
      const ways = [...document.querySelectorAll(inRail ? '#rail-here.is-studio .rh-pinned .rh-item' : '.tb-ways .tb-way')];
      if (!ways.some(x => x.textContent.trim() === 'Note folder')) out.push(size + ' has no Note folder');
      for (const x of ways) { const high = x.getBoundingClientRect().height; if (high < 23.5) out.push(`${size} ${x.textContent.trim()} is ${Math.round(high)}px high`); }
      if (inRail) {
        const pinned = document.querySelector('#rail-here.is-studio .rh-pinned');
        if (pinned && pinned.scrollHeight > pinned.clientHeight + 1) {
          out.push(`${size} Studio left bar links overflow by ${Math.round(pinned.scrollHeight - pinned.clientHeight)}px`);
        }
        const allProj = ways.find(x => x.textContent.trim() === 'All projects');
        if (pinned && allProj) {
          const pr = pinned.getBoundingClientRect(), ar = allProj.getBoundingClientRect();
          if (ar.bottom > pr.bottom + 1) out.push(`${size} All projects clipped in Studio left bar`);
        }
      }
      for (const el of document.querySelectorAll('.tb-sheet-title')) {
        const css = getComputedStyle(el), text = el.textContent, words = document.createTreeWalker(el, NodeFilter.SHOW_TEXT), r = document.createRange();
        if (css.textOverflow !== 'ellipsis' || el.getBoundingClientRect().right > innerWidth) out.push(size + ' is cut without dots: ' + text);
        while (words.nextNode()) for (const m of words.currentNode.data.matchAll(/\S+/g)) {
          r.setStart(words.currentNode, m.index); r.setEnd(words.currentNode, m.index + m[0].length);
          if (m[0].length < 14 && new Set([...r.getClientRects()].map(x => Math.round(x.top))).size > 1) out.push(size + ' breaks inside a word: ' + m[0]);
        }
      }
      return out;
    }, w + '×' + h));
  }
  await p.setViewportSize({ width: 1024, height: 768 });
  await p.goto(a.base + '/ui/index.html?theme=proof&light=night&nohint#studio/' + t.MS + '/01');
  await p.waitForSelector('.writing-page .cm-content');
  await p.locator('.read-foot').getByRole('button', { name: 'Contents', exact: true }).click();
  await p.waitForSelector('.desk-panel:not([hidden]) .pp-row');
  wrong.push(...await p.evaluate(() => [...document.querySelectorAll('.pp-more')].map(b => b.getBoundingClientRect()).filter(r => r.width && (r.width < 23.5 || r.height < 23.5)).map(r => `Contents: a button of ${Math.round(r.width)}×${Math.round(r.height)}`)));
  await p.keyboard.press('Escape');
  await p.locator('.read-foot button', { hasText: /^Beside$|^Notes$/ }).click();
  await p.waitForSelector('.desk-beside:not([hidden]) .beside-book:has-text("Soundings Under the Ice Sheet")');
  wrong.push(...await p.evaluate(() => {
    const panel = document.querySelector('.desk-beside').getBoundingClientRect();
    return [...document.querySelectorAll('.beside-choose :is(.begin-name, .begin-n)')].filter(x => x.getBoundingClientRect().right > panel.right + 1).map(x => 'runs out of the panel: ' + x.textContent);
  }));

  await p.setViewportSize({ width: 1280, height: 800 });
  await p.goto(a.base + '/ui/index.html?theme=proof&light=night&nohint#studio/' + t.MS + '/01');
  await p.waitForSelector('.writing-page .cm-content');
  if (await p.evaluate(() => document.documentElement.dataset.railFolded === 'true')) await p.click('#rail-edge');
  await p.waitForSelector('#rail-here.is-studio .pp-end button');
  for (const [theme, light] of [['proof', 'night'], ['mordant', 'day'], ['legenda', 'day']]) {
    await p.evaluate(([th, lt]) => { AX.userSetTheme(th, { quiet: true }); AX.setLight(lt, { transient: true }); }, [theme, light]);
    await p.evaluate(() => document.fonts.ready);
    wrong.push(...await p.evaluate((label) => {
      const out = [];
      const toc = document.querySelector('#rail-here.is-studio .desk-panel.pp-toc.embedded');
      const list = toc?.querySelector('.pp-list');
      const end = toc?.querySelector('.pp-end');
      const pinned = document.querySelector('#rail-here.is-studio .rh-pinned');
      if (!toc || !list || !end) return [label + ': missing embedded toc/list/end'];
      if (list.contains(end)) out.push(label + ': .pp-end sits inside .pp-list and can be clipped/faded');
      const tr = toc.getBoundingClientRect(), lr = list.getBoundingClientRect(), pr = pinned?.getBoundingClientRect();
      for (const name of ['New chapter', 'New part']) {
        const btn = [...end.querySelectorAll('button')].find((b) => b.textContent.trim() === name);
        if (!btn) { out.push(`${label}: missing ${name}`); continue; }
        const br = btn.getBoundingClientRect();
        if (br.height < 24 || br.width < 40) out.push(`${label}: ${name} too small (${Math.round(br.width)}x${Math.round(br.height)})`);
        if (br.top < tr.top - 1 || br.bottom > tr.bottom + 1 || br.left < tr.left - 1 || br.right > tr.right + 1) {
          out.push(`${label}: ${name} clipped outside drawer (${Math.round(br.bottom)} > ${Math.round(tr.bottom)})`);
        }
        if (br.top < lr.bottom - 1) out.push(`${label}: ${name} overlaps .pp-list`);
        if (pr && br.bottom > pr.top + 1) out.push(`${label}: ${name} overlaps .rh-pinned (${Math.round(br.bottom)} > ${Math.round(pr.top)})`);
      }
      return out;
    }, `${theme}/${light} 1280×800`));
  }
  await p.locator('#rail-here.is-studio .pp-tab', { hasText: 'Notes' }).click();
  if (await p.locator('#rail-here.is-studio .pp-end').isVisible()) wrong.push('1280×800 Notes tab still shows New chapter/New part');
  await p.locator('#rail-here.is-studio .pp-tab', { hasText: 'Chapters' }).click();

  // Short windows (1280×650 and 1280×600): at least three whole chapter rows remain visible, and .pp-end falls back inside .pp-list when tight.
  for (const [w, h] of [[1280, 650], [1280, 600]]) {
    await p.setViewportSize({ width: w, height: h });
    await p.evaluate(() => new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r))));
    wrong.push(...await p.evaluate((label) => {
      const out = [];
      const toc = document.querySelector('#rail-here.is-studio .desk-panel.pp-toc.embedded');
      const list = toc?.querySelector('.pp-list');
      const end = toc?.querySelector('.pp-end');
      const rows = [...(list?.querySelectorAll('.pp-row.chapter') || [])];
      if (!list || !end || rows.length < 3) return [label + ': missing list/end/rows'];
      const lr = list.getBoundingClientRect();
      const wholeVisible = rows.filter((row) => {
        const r = row.getBoundingClientRect();
        return r.height > 0 && r.top >= lr.top - 1 && r.bottom <= lr.bottom + 1;
      }).length;
      if (wholeVisible < 3) out.push(`${label}: only ${wholeVisible} whole chapter rows visible (listH=${Math.round(lr.height)}, endInList=${list.contains(end)})`);
      return out;
    }, `mordant/day ${w}×${h}`));
  }
  // Growing back to 1280×800 pins .pp-end below .pp-list again.
  await p.setViewportSize({ width: 1280, height: 800 });
  await p.evaluate(() => new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r))));
  if (await p.evaluate(() => document.querySelector('#rail-here.is-studio .pp-list')?.contains(document.querySelector('#rail-here.is-studio .pp-end')))) {
    wrong.push('1280×800 after resize: .pp-end stayed inside .pp-list instead of pinning below it');
  }

  equal(wrong, []);
  await p.close();
});
await t.finish();
