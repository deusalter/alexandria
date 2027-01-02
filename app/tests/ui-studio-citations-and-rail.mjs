// Behaviour checks for readable citations outside the editor, whole-sentence server tails,
// and hiding #reading-files outside Notes and once done >= total.
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { formatCitationText, replaceCitationsInText } from '../ui/studio/cite-plain.js';
import { openStudio, ok } from './helpers/studio.mjs';

const t = await openStudio();
const { check } = t.runner;

const writeFile = (root, rel, text) => {
  const full = path.join(root, ...rel.split('/'));
  fs.mkdirSync(path.dirname(full), { recursive: true });
  fs.writeFileSync(full, text, 'utf8');
};

await check('cite-plain formats author-year-page citations cleanly from keys, CSL sources, and picker rows', async () => {
  assert.equal(formatCitationText('[@thoreau-1854, 31]'), '(Thoreau, 1854, 31)');
  assert.equal(formatCitationText('[-@thoreau-1854, 31]'), '(1854, 31)');
  assert.equal(formatCitationText('[see @thoreau-1854, ch. 2; @emerson-1836, 12]'), '(see Thoreau, 1854, ch. 2; Emerson, 1836, 12)');
  assert.equal(
    formatCitationText('[@walden, 44]', [
      { id: 'walden', type: 'book', title: 'Walden', author: [{ family: 'Thoreau', given: 'Henry David' }], issued: { 'date-parts': [[1854]] } },
    ]),
    '(Thoreau, 1854, 44)'
  );
  assert.equal(
    formatCitationText('[@walden, 44]', [
      { key: 'walden', id: 'walden', author: 'Henry David Thoreau', year: '1854', title: 'Walden' },
    ]),
    '(Thoreau, 1854, 44)'
  );
  assert.equal(
    replaceCitationsInText('Cost of a thing [@thoreau-1854, 31] and [a note](https://example.org) and [who @x](https://a.b).'),
    'Cost of a thing (Thoreau, 1854, 31) and [a note](https://example.org) and [who @x](https://a.b).'
  );
});

await check('citations read as (Author, year, page) and server last-page tails respect sentence boundaries', async () => {
  const ch1 = 'The cost of a thing is the amount of life exchanged for it [@thoreau-1854, 31], and the ledger keeps the balance [@walden, 44].';
  const ch2 = 'Early winter brought ice from St. Petersburg across the outer reef, where the bailiffs walked the causeway before noon to measure every weir against the brass gauge in the vestry. Accounts are settled before winter [@thoreau-1854, 31] alongside earlier notes [@walden, 44]. At last the tide dropped below the iron ring.';
  const a = await t.archive({
    title: 'Accounts of the Pond',
    chapters: [
      { n: 1, title: 'The Cost of a Thing', text: ch1 },
      { n: 2, title: 'Accounts', text: ch2 },
    ],
  });
  writeFile(a.dir, 'scholar/sources/walden.json', JSON.stringify({
    id: 'walden',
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
    texts: { '01': 'Winter came early [@thoreau-1854, 12] across the frozen marsh.' },
  });

  const projApi = await a.api('GET', '/api/studio/projects');
  const firstProj = projApi.projects.find((pr) => pr.works?.some((w) => w.id === t.MS));
  ok(firstProj, 'first manuscript present in /api/studio/projects');
  const apiText = JSON.stringify(firstProj.leadWork.lastPage) + JSON.stringify(firstProj.leadWork.gatherings);
  ok(apiText.includes('(Thoreau, 1854, 31)'), `API should format [@thoreau-1854, 31], got: ${apiText}`);
  ok(apiText.includes('(Thoreau, 1854, 44)'), `API should resolve @walden via scholar sources, got: ${apiText}`);
  ok(!apiText.includes('[@'), `API leaked raw citation key: ${apiText}`);
  ok(!String(firstProj.leadWork.lastPage[0] || '').startsWith('Petersburg'), 'must not split on St. Petersburg');

  const p = t.watch(await (await t.context()).newPage());
  await p.setViewportSize({ width: 1920, height: 1080 });

  await p.goto(`${a.base}/ui/index.html?theme=mordant&light=day&nohint#studio/projects`, { timeout: 45000 });
  await p.waitForSelector('.page.studio-projects .sp-leaf-prose');
  const allProjText = await p.locator('.page.studio-projects').textContent();
  ok(allProjText.includes('(Thoreau, 1854,'), 'All projects desk formats citations');
  ok(!allProjText.includes('[@'), `All projects desk leaked raw citation syntax: ${allProjText}`);

  await p.keyboard.press('Control+k');
  const searchInput = p.locator('#finder input');
  await searchInput.waitFor({ state: 'visible' });
  await searchInput.fill('exchanged for it');
  await p.locator('#hits[aria-busy=false]').waitFor({ state: 'attached' });
  await p.waitForFunction(() => document.querySelector('#finder')?.textContent?.includes('exchanged for it'));
  const finderText = await p.locator('#finder').textContent();
  ok(finderText.includes('(Thoreau, 1854, 31)'), `Search preview should format citation, got: ${finderText}`);
  ok(!finderText.includes('[@'), `Search preview leaked raw citation syntax: ${finderText}`);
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
