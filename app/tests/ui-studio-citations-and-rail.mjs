// Behaviour checks for readable citations outside the editor (always from structured server authorShort / CSL,
// never guessed from keys or display strings), live source updates without reload, whole-sentence server tails,
// and hiding #reading-files outside Notes.
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { formatSourcePickerRow } from '../server/scholar/sources.mjs';
import { formatCitationText, invalidateSourcesIndex, replaceCitationsInText } from '../ui/js/cite-plain.js';
import { openStudio, ok } from './helpers/studio.mjs';

const t = await openStudio();
const { check } = t.runner;

const writeFile = (root, rel, text) => {
  const full = path.join(root, ...rel.split('/'));
  fs.mkdirSync(path.dirname(full), { recursive: true });
  fs.writeFileSync(full, text, 'utf8');
};

const FIVE_SOURCES = [
  { id: 'who-2020', type: 'report', title: 'Global Health', author: [{ literal: 'World Health Organization' }], issued: { 'date-parts': [[2020]] } },
  { id: 'garcia-2020', type: 'book', title: 'Chronicle', author: [{ family: 'García Márquez', given: 'Gabriel' }], issued: { 'date-parts': [[2020]] } },
  { id: 'king-2020', type: 'book', title: 'Strength to Love', author: [{ family: 'King', given: 'Martin Luther', suffix: 'Jr.' }], issued: { 'date-parts': [[2020]] } },
  { id: 'vw-2020', type: 'book', title: 'Pastoral Notes', author: [{ family: 'Vaughan Williams', given: 'Ralph' }, { family: 'Thoreau', given: 'Henry David' }], issued: { 'date-parts': [[2020]] } },
  { id: 'ucp-2020', type: 'book', title: 'Style Manual', author: [{ literal: 'University of Chicago Press, Editorial Staff' }], issued: { 'date-parts': [[2020]] } },
];

const FIVE_EXPECTED = [
  ['who-2020', '(World Health Organization, 2020, 31)'],
  ['garcia-2020', '(García Márquez, 2020, 31)'],
  ['king-2020', '(King, 2020, 31)'],
  ['vw-2020', '(Vaughan Williams and Thoreau, 2020, 31)'],
  ['ucp-2020', '(University of Chicago Press, Editorial Staff, 2020, 31)'],
];

await check('formatSourcePickerRow + cite-plain preserve compound, suffixed, and institutional authors without guessing from display strings or keys', async () => {
  invalidateSourcesIndex();
  const pickerRows = FIVE_SOURCES.map(formatSourcePickerRow);

  for (const [key, expected] of FIVE_EXPECTED) {
    assert.equal(formatCitationText(`[@${key}, 31]`, FIVE_SOURCES), expected, `CSL ${key}`);
    assert.equal(formatCitationText(`[@${key}, 31]`, pickerRows), expected, `picker row ${key}`);
  }

  // Never split a display-only author string without structured CSL or authorShort.
  const displayOnly = [{ id: 'who-2020', author: 'World Health Organization', year: '2020', title: 'Global Health' }];
  assert.equal(formatCitationText('[@who-2020, 31]', displayOnly), '(Global Health, 2020, 31)');

  const thoreau = [{ id: 'thoreau-walden-1854', type: 'book', title: 'Walden', author: [{ family: 'Thoreau', given: 'Henry David' }], issued: { 'date-parts': [[1854]] } }];
  assert.equal(formatCitationText('[-@thoreau-walden-1854, 31]', thoreau), '(1854, 31)');
  assert.equal(formatCitationText('[@thoreau-walden-1854, 31]'), '[@thoreau-walden-1854, 31]');
  assert.equal(formatCitationText('[@todo]', thoreau), '[@todo]');
  assert.equal(formatCitationText('[ping @anna]', thoreau), '[ping @anna]');
  assert.equal(formatCitationText('[@doe99, 4]', thoreau), '[@doe99, 4]');

  assert.equal(
    replaceCitationsInText(
      'Cost [@thoreau-walden-1854, 31], code `[@thoreau-walden-1854, 31]`, esc \\[@thoreau-walden-1854\\], wiki [[Note @thoreau-walden-1854]], link [who @x](https://a.b), unknown [@todo].',
      thoreau
    ),
    'Cost (Thoreau, 1854, 31), code `[@thoreau-walden-1854, 31]`, esc \\[@thoreau-walden-1854\\], wiki [[Note @thoreau-walden-1854]], link [who @x](https://a.b), unknown [@todo].'
  );
});

await check('all plain-text citation screens agree on all five authors (Desk, All projects, Search, Days, Versions, Folder Home, Morning) and reflect edited sources without reload', async () => {
  const fiveLine = 'Notes cite [@who-2020, 31], [@garcia-2020, 31], [@king-2020, 31], [@vw-2020, 31], and [@ucp-2020, 31] beside [@todo] and [ping @anna].';
  const ch2 = `Early winter brought ice from St. Petersburg across the outer reef, where the bailiffs walked the causeway before noon. ${fiveLine} At last the tide dropped below the iron ring.`;
  const a = await t.archive({
    title: 'Accounts of the Pond',
    chapters: [
      { n: 1, title: 'The Cost of a Thing', text: fiveLine },
      { n: 2, title: 'Accounts', text: ch2 },
    ],
  });
  for (const src of FIVE_SOURCES) {
    writeFile(a.dir, `scholar/sources/${src.id}.json`, JSON.stringify(src, null, 2));
  }

  // Create a version snapshot (for Versions diff) and a writing day entry (for Days) containing all five citations.
  await a.api('POST', `/api/manuscripts/${t.MS}/versions`, { name: 'Before edit' });
  const d0 = await a.api('GET', `/api/manuscripts/${t.MS}/draft`);
  await a.api('PUT', `/api/manuscripts/${t.MS}/draft`, {
    base: Object.fromEntries(Object.entries(d0.texts || {}).map(([k, v]) => [k, v.rev])),
    orderRev: d0.orderRev,
    order: d0.manuscript.chapters.map((c) => ({ n: c.n, title: c.title })),
    texts: { '01': `${fiveLine}\n\nAdded after the version snapshot.`, '02': ch2 },
  });
  const today = new Date().toISOString().slice(0, 10);
  writeFile(
    a.dir,
    `manuscripts/${t.MS}/days/${today.slice(0, 4)}.jsonl`,
    JSON.stringify({
      id: `${today}-citecheck`,
      day: today,
      written: 42,
      out: 0,
      from: `${today}T08:00:00.000Z`,
      at: `${today}T08:20:00.000Z`,
      began: { n: 1, words: fiveLine },
    }) + '\n'
  );

  // Notes-only project folder containing all five citations for Folder Home.
  writeFile(a.dir, 'memory/notes/Field Citations/Five Authors.md', `# Five Authors\n\n${fiveLine}\n`);
  await a.api('GET', '/api/notes/tree?sync=1');

  // Second manuscript with plan-only citation so All projects shows multiple projects AND checks plan.questions.
  const ms2 = (await a.api('POST', '/api/manuscripts', { title: 'Second Notebook', kind: 'novel' })).manuscript.id;
  const d2 = await a.api('GET', `/api/manuscripts/${ms2}/draft`);
  await a.api('PUT', `/api/manuscripts/${ms2}/draft`, {
    base: Object.fromEntries(Object.entries(d2.texts || {}).map(([k, v]) => [k, v.rev])),
    orderRev: d2.orderRev,
    order: [{ n: 1, title: 'Opening' }],
    texts: { '01': '' },
  });
  await a.api('PUT', `/api/manuscripts/${ms2}/plans/1`, {
    status: 'planned',
    questions: ['Check [@garcia-2020, 31] against the ledger?'],
  });

  const assertAllFive = (text, where) => {
    for (const [, expected] of FIVE_EXPECTED) {
      ok(text.includes(expected), `${where}: missing ${expected} in: ${text.slice(0, 500)}`);
    }
    ok(!text.includes('(Organization,'), `${where}: wrong Organization author`);
    ok(!text.includes('(Márquez,'), `${where}: truncated García Márquez`);
    ok(!text.includes('(Jr.,'), `${where}: suffix Jr. mistaken for surname`);
    ok(!text.includes('(Williams and Thoreau'), `${where}: truncated Vaughan Williams`);
    ok(!text.includes('(Press and Staff'), `${where}: split literal institution`);
    ok(!text.includes('(Todo)') && !text.includes('(ping Anna)'), `${where}: invented author for unknown key`);
  };

  // Server API (/api/studio/projects)
  const projApi = await a.api('GET', '/api/studio/projects');
  const firstProj = projApi.projects.find((pr) => pr.works?.some((w) => w.id === t.MS));
  const secondProj = projApi.projects.find((pr) => pr.works?.some((w) => w.id === ms2));
  assertAllFive(JSON.stringify(firstProj.leadWork.lastPage), 'projects API lastPage');
  ok(!String(firstProj.leadWork.lastPage[0] || '').startsWith('Petersburg'), 'must not split on St. Petersburg');
  ok(JSON.stringify(secondProj.leadWork).includes('(García Márquez, 2020, 31)'), 'plan-only citation resolves real source');

  const p = t.watch(await (await t.context()).newPage());
  await p.setViewportSize({ width: 1920, height: 1080 });

  // 1. Studio Desk / Front page + Switcher (Alt+P)
  await p.goto(`${a.base}/ui/index.html?theme=mordant&light=day&nohint#studio/${t.MS}/table`, { timeout: 45000 });
  await p.waitForSelector('.page.studio');
  await p.waitForFunction(() => document.querySelector('.page.studio')?.textContent?.includes('(World Health Organization, 2020, 31)'), null, { timeout: 8000 });
  assertAllFive(await p.locator('.page.studio').textContent(), 'Studio Desk');

  await p.keyboard.press('Alt+p');
  const switcherMenu = p.locator('.tb-switcher-menu:not([hidden])');
  if (await switcherMenu.waitFor({ state: 'visible', timeout: 4000 }).then(() => true, () => false)) {
    const swText = await switcherMenu.textContent();
    ok(!swText.includes('[@garcia') && !swText.includes('[@who'), `Switcher leaked raw citation: ${swText}`);
    ok(swText.includes('(García Márquez, 2020, 31)'), `Switcher missing formatted citation: ${swText}`);
    await p.keyboard.press('Escape');
  }

  // 2. All projects
  await p.evaluate(() => { location.hash = '#studio/projects'; });
  // A line holds only where the writing ends: what is there is set as on the page.
  await p.waitForSelector('.page.studio-projects .sp-words');
  const lines = await p.locator('.page.studio-projects').textContent();
  ok(lines.includes('Added after the version snapshot') && !lines.includes('[@who') && !lines.includes('[@ucp'), `All projects: ${lines}`);

  // 3. Search (Ctrl+K)
  await p.keyboard.press('Control+k');
  const searchInput = p.locator('#finder input');
  await searchInput.waitFor({ state: 'visible' });
  await searchInput.fill('Notes cite');
  await p.locator('#hits[aria-busy=false]').waitFor({ state: 'attached' });
  await p.waitForFunction(() => document.querySelector('#finder')?.textContent?.includes('(World Health Organization, 2020, 31)'), null, { timeout: 8000 });
  const finderText = await p.locator('#finder').textContent();
  assertAllFive(finderText, 'Search');
  ok(!finderText.includes('[@who') && !finderText.includes('[@garcia') && !finderText.includes('[@king') && !finderText.includes('[@vw') && !finderText.includes('[@ucp'), `Search leaked raw citation: ${finderText.slice(0, 500)}`);
  await p.keyboard.press('Escape');

  // 4. Folder Home (notes-only project): opening card + expanded note both format citations instead of blanking them
  await p.evaluate(() => { location.hash = '#studio/folder/Field%20Citations'; });
  await p.waitForSelector('.page.studio-home.is-notes-only');
  await p.waitForFunction(() => document.querySelector('.sh-solo-sheet')?.textContent?.includes('(World Health Organization, 2020, 31)'), null, { timeout: 8000 });
  const cardText = await p.locator('.sh-solo-sheet').first().textContent();
  ok(!cardText.includes('[@who'), `Folder Home opening card leaked raw citation: ${cardText}`);
  const noteBtn = p.locator('.sh-folder-pane button', { hasText: 'Five Authors' }).first();
  if (!(await noteBtn.isVisible().catch(() => false))) {
    await p.locator('.sh-folder-pane .sh-folder-line').first().click();
  }
  await noteBtn.waitFor({ state: 'visible', timeout: 8000 });
  await noteBtn.click();
  await p.waitForFunction(() => document.querySelector('.sh-note-full')?.textContent?.includes('(World Health Organization, 2020, 31)'), null, { timeout: 8000 });
  assertAllFive(await p.locator('.sh-note-full').textContent(), 'Folder Home');

  // 5. Days & Versions (in Studio editor)
  await p.evaluate((id) => { location.hash = `#studio/${id}/01?panel=versions`; }, t.MS);
  await p.waitForSelector('.desk-panel[aria-label="Versions"]:not([hidden]), .desk-panel[aria-label="History"]:not([hidden])');
  await p.waitForFunction(() => document.querySelector('.desk-then')?.textContent?.includes('(World Health Organization, 2020, 31)'), null, { timeout: 8000 });
  assertAllFive(await p.locator('.desk-then').textContent(), 'Versions');
  await p.keyboard.press('Escape');

  await p.evaluate((id) => { location.hash = `#studio/${id}/01?panel=days`; }, t.MS);
  const daysEl = p.locator('.desk-days:not([hidden])');
  if (await daysEl.isVisible().catch(() => false) || await daysEl.waitFor({ state: 'visible', timeout: 5000 }).then(() => true, () => false)) {
    await p.waitForFunction(() => document.querySelector('.desk-days')?.textContent?.includes('(World Health Organization, 2020, 31)'), null, { timeout: 8000 });
    assertAllFive(await daysEl.textContent(), 'Days');
  }

  // 6. Morning page (verify replaceCitationsInText with cached index on Morning writing excerpt + runs() caret preservation)
  await p.evaluate(() => { location.hash = '#morning'; });
  await p.waitForSelector('.page.morning.is-set');
  const mRunRendered = await p.evaluate(async (sources) => {
    const { runs } = await import('/ui/js/morning.js');
    const { replaceCitationsInText } = await import('/ui/js/cite-plain.js');
    const mText = 'Notes cite [@who-2020, 31][^2] and *italics* [-@king-2020, 4].';
    return runs(mText, mText.indexOf('2020')).map((r) => (r.caret ? '|' : replaceCitationsInText(r.text, sources))).join('');
  }, FIVE_SOURCES);
  assert.equal(mRunRendered, 'Notes cite (World Health Organization, 2020, 31)| and italics (2020, 4).');
  const morningText = await p.locator('.page.morning').textContent();
  ok(!morningText.includes('[@who') && !morningText.includes('[@garcia') && !morningText.includes('[@king') && !morningText.includes('[@vw') && !morningText.includes('[@ucp'), `Morning leaked raw citation: ${morningText.slice(0, 500)}`);
  const morningHasFive = morningText.includes('Notes cite');
  if (morningHasFive) {
    assertAllFive(morningText, 'Morning');
  }

  // 7. Live source edit without reload: editing who-2020 via API updates Studio Desk and Search immediately
  await p.evaluate(async () => {
    const { api } = await import('/ui/js/archive.js');
    await api('PATCH', '/api/scholar/sources/who-2020', {
      id: 'who-2020',
      type: 'report',
      title: 'Global Health',
      author: [{ literal: 'International Maritime Organization' }],
      issued: { 'date-parts': [[2020]] },
    });
  });
  await p.evaluate((id) => { location.hash = `#studio/${id}/table`; }, t.MS);
  await p.waitForSelector('.page.studio');
  await p.waitForFunction(() => document.querySelector('.page.studio')?.textContent?.includes('(International Maritime Organization, 2020, 31)'), null, { timeout: 8000 });

  await p.keyboard.press('Control+k');
  await p.locator('#finder input').waitFor({ state: 'visible' });
  await p.locator('#finder input').fill('Notes cite');
  await p.waitForFunction(() => document.querySelector('#finder')?.textContent?.includes('(International Maritime Organization, 2020, 31)'), null, { timeout: 8000 });
  await p.close();
});

await check('reading-files never appears at the foot of the left bar outside Notes and hides once done >= total', async () => {
  const a = await t.archive({
    title: 'Quiet Rail',
    chapters: [{ n: 1, title: 'Opening', text: 'Calm morning on the quay.' }],
  });

  for (const [theme, light] of [['proof', 'day'], ['legenda', 'night'], ['habitus', 'day']]) {
    const p = t.watch(await (await t.context()).newPage());
    await p.setViewportSize({ width: 1920, height: 1080 });
    await p.goto(`${a.base}/ui/index.html?theme=${theme}&light=${light}&nohint#studio/${t.MS}/table`, { timeout: 45000 });
    await p.waitForSelector('.page.studio');

    for (const [done, total] of [[1309, 1309], [600, 1309]]) {
      await p.evaluate(([d, tot]) => {
        const slot = document.getElementById('reading-files');
        slot.hidden = false;
        if (d >= tot) slot.dataset.done = 'true';
        else slot.removeAttribute('data-done');
        slot.setAttribute('aria-valuenow', String(d));
        slot.setAttribute('aria-valuemax', String(tot));
        slot.textContent = d.toLocaleString('en-US') + ' of ' + tot.toLocaleString('en-US') + ' notes';
      }, [done, total]);
      const vis = await p.locator('#reading-files').isVisible();
      ok(!vis, `${theme} ${light} Studio: #reading-files must never be visible in the left bar (${done}/${total})`);
    }
    await p.close();
  }

  const p = t.watch(await (await t.context()).newPage());
  await p.setViewportSize({ width: 1920, height: 1080 });
  await p.goto(`${a.base}/ui/index.html?theme=proof&light=day&nohint#human-memory`, { timeout: 45000 });
  await p.waitForFunction(() => document.documentElement.dataset.surface === 'human-memory');
  await p.evaluate(() => {
    const slot = document.getElementById('reading-files');
    slot.hidden = false;
    slot.dataset.done = 'true';
    slot.textContent = '1,309 of 1,309 notes';
  });
  ok(!(await p.locator('#reading-files').isVisible()), 'Notes: completed 1,309 of 1,309 notes must not remain visible');
  await p.evaluate(() => {
    const slot = document.getElementById('reading-files');
    slot.hidden = false;
    slot.removeAttribute('data-done');
    slot.textContent = '600 of 1,309 notes';
  });
  ok(await p.locator('#reading-files').isVisible(), 'Notes: active reading progress (600 of 1,309) stays visible while indexing');
  await p.close();
});

await t.finish();
