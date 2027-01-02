// Behaviour checks for readable citations outside the editor (always from real sources on file,
// never guessed from keys), whole-sentence server tails, and hiding #reading-files outside Notes.
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { formatCitationText, invalidateSourcesIndex, replaceCitationsInText } from '../ui/js/cite-plain.js';
import { openStudio, ok } from './helpers/studio.mjs';

const t = await openStudio();
const { check } = t.runner;

const writeFile = (root, rel, text) => {
  const full = path.join(root, ...rel.split('/'));
  fs.mkdirSync(path.dirname(full), { recursive: true });
  fs.writeFileSync(full, text, 'utf8');
};

await check('cite-plain formats only keys with real sources on file, never guesses from keys, and skips code, escapes and wikilinks', async () => {
  invalidateSourcesIndex();
  const sources = [
    { id: 'thoreau-walden-1854', type: 'book', title: 'Walden', author: [{ family: 'Thoreau', given: 'Henry David' }], issued: { 'date-parts': [[1854]] } },
    { key: 'emerson-1836', id: 'emerson-1836', author: 'Ralph Waldo Emerson', year: '1836', title: 'Nature' },
  ];

  assert.equal(formatCitationText('[@thoreau-walden-1854, 31]', sources), '(Thoreau, 1854, 31)');
  assert.equal(formatCitationText('[-@thoreau-walden-1854, 31]', sources), '(1854, 31)');
  assert.equal(formatCitationText('[see @thoreau-walden-1854, ch. 2; @emerson-1836, 12]', sources), '(see Thoreau, 1854, ch. 2; Emerson, 1836, 12)');

  // Without sources or for unknown keys, never invent an author name from the key.
  assert.equal(formatCitationText('[@thoreau-walden-1854, 31]'), '[@thoreau-walden-1854, 31]');
  assert.equal(formatCitationText('[@todo]', sources), '[@todo]');
  assert.equal(formatCitationText('[ping @anna]', sources), '[ping @anna]');
  assert.equal(formatCitationText('[@doe99, 4]', sources), '[@doe99, 4]');

  // Inline code, escaped brackets, wikilinks and markdown links remain untouched.
  assert.equal(
    replaceCitationsInText(
      'Cost [@thoreau-walden-1854, 31], code `[@thoreau-walden-1854, 31]`, esc \\[@thoreau-walden-1854\\], wiki [[Note @thoreau-walden-1854]], link [who @x](https://a.b), unknown [@todo].',
      sources
    ),
    'Cost (Thoreau, 1854, 31), code `[@thoreau-walden-1854, 31]`, esc \\[@thoreau-walden-1854\\], wiki [[Note @thoreau-walden-1854]], link [who @x](https://a.b), unknown [@todo].'
  );
});

await check('Studio desk, All projects, and Search resolve real sources (thoreau-walden-1854 -> Thoreau, 1854, 31) and leave unknown keys alone', async () => {
  const ch1 = 'The cost of a thing is exchanged for it [@thoreau-walden-1854, 31], with a reminder [@todo] and [ping @anna].';
  const ch2 = 'Early winter brought ice from St. Petersburg across the outer reef, where the bailiffs walked the causeway before noon to measure every weir against the brass gauge in the vestry. Accounts are settled before winter [@thoreau-walden-1854, 31] and never invented for [@doe99, 4]. At last the tide dropped below the iron ring.';
  const a = await t.archive({
    title: 'Accounts of the Pond',
    chapters: [
      { n: 1, title: 'The Cost of a Thing', text: ch1 },
      { n: 2, title: 'Accounts', text: ch2 },
    ],
  });
  writeFile(a.dir, 'scholar/sources/thoreau-walden-1854.json', JSON.stringify({
    id: 'thoreau-walden-1854',
    type: 'book',
    title: 'Walden',
    author: [{ family: 'Thoreau', given: 'Henry David' }],
    issued: { 'date-parts': [[1854]] },
  }));

  const created = await a.api('POST', '/api/manuscripts', { title: 'Second Notebook', kind: 'novel' });
  const ms2 = created.manuscript.id;
  const d2 = await a.api('GET', `/api/manuscripts/${ms2}/draft`);
  await a.api('PUT', `/api/manuscripts/${ms2}/draft`, {
    base: Object.fromEntries(Object.entries(d2.texts || {}).map(([k, v]) => [k, v.rev])),
    orderRev: d2.orderRev,
    order: [{ n: 1, title: 'Opening' }],
    texts: { '01': '' },
  });
  // Citation only inside plan questions/scenes (not prose) must also load real sources on the server.
  await a.api('PUT', `/api/manuscripts/${ms2}/plans/1`, {
    status: 'planned',
    questions: ['Check [@thoreau-walden-1854, 12] against the ledger?'],
  });

  const projApi = await a.api('GET', '/api/studio/projects');
  const firstProj = projApi.projects.find((pr) => pr.works?.some((w) => w.id === t.MS));
  const secondProj = projApi.projects.find((pr) => pr.works?.some((w) => w.id === ms2));
  ok(firstProj && secondProj, 'both manuscripts present in /api/studio/projects');
  const apiText = JSON.stringify(firstProj.leadWork.lastPage) + JSON.stringify(firstProj.leadWork.gatherings);
  ok(apiText.includes('(Thoreau, 1854, 31)'), `API should format real author Thoreau, got: ${apiText}`);
  ok(!apiText.includes('Thoreau Walden'), `API must not add title word to author: ${apiText}`);
  ok(!apiText.includes('(Doe99'), `API must not invent author for unknown key @doe99: ${apiText}`);
  ok(!String(firstProj.leadWork.lastPage[0] || '').startsWith('Petersburg'), 'must not split on St. Petersburg');
  const secondApiText = JSON.stringify(secondProj.leadWork);
  ok(secondApiText.includes('(Thoreau, 1854, 12)'), `Plan-only citation must resolve real source: ${secondApiText}`);

  const p = t.watch(await (await t.context()).newPage());
  await p.setViewportSize({ width: 1920, height: 1080 });

  // 1. Studio desk resolves real source from /api/sources and never invents authors
  await p.goto(`${a.base}/ui/index.html?theme=mordant&light=day&nohint#studio/${t.MS}/table`, { timeout: 45000 });
  await p.waitForSelector('.page.studio');
  await p.waitForFunction(() => document.querySelector('.page.studio')?.textContent?.includes('(Thoreau, 1854, 31)'), null, { timeout: 8000 });
  const deskText = await p.locator('.page.studio').textContent();
  ok(!deskText.includes('Thoreau Walden'), `Studio desk must not show Thoreau Walden: ${deskText}`);
  ok(!deskText.includes('(Doe99'), `Studio desk must not invent author for @doe99: ${deskText}`);

  // 2. All projects desk formats real source
  await p.goto(`${a.base}/ui/index.html?theme=mordant&light=day&nohint#studio/projects`, { timeout: 45000 });
  await p.waitForSelector('.page.studio-projects .sp-leaf-prose');
  const allProjText = await p.locator('.page.studio-projects').textContent();
  ok(allProjText.includes('(Thoreau, 1854,'), 'All projects desk formats citations from real sources');
  ok(!allProjText.includes('Thoreau Walden'), `All projects desk must not show Thoreau Walden: ${allProjText}`);

  // 3. Search (Ctrl+K) resolves real source and leaves unknown [@todo] / [ping @anna] un-invented
  await p.keyboard.press('Control+k');
  const searchInput = p.locator('#finder input');
  await searchInput.waitFor({ state: 'visible' });
  await searchInput.fill('exchanged for it');
  await p.locator('#hits[aria-busy=false]').waitFor({ state: 'attached' });
  await p.waitForFunction(() => document.querySelector('#finder')?.textContent?.includes('(Thoreau, 1854, 31)'), null, { timeout: 8000 });
  const finderText = await p.locator('#finder').textContent();
  ok(!finderText.includes('Thoreau Walden'), `Search preview must not guess author from key: ${finderText}`);
  ok(!finderText.includes('(Todo)') && !finderText.includes('(ping Anna)'), `Search must not invent authors for unknown keys: ${finderText}`);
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
