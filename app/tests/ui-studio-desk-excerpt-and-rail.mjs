// Studio desk excerpts, citations outside the editor, and left-bar note reading counter:
// 1. Project desk open chapter excerpt always starts at a whole sentence (never mid-sentence or after "St.").
// 2. Citations like [@thoreau-1854, 31] read as (Thoreau, 1854, 31) on the desk, chapter cards, All projects, and Search.
// 3. Left-over "1,309 of 1,309 notes" (#reading-files) never stands at the foot of the left bar outside Notes,
//    and never stays visible once done >= total.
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

await check('cite-plain formats author-year-page citations cleanly from keys and CSL sources', async () => {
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

await check('project desk excerpt starts at a whole sentence up to the caret without mid-sentence chopping', async () => {
  const s1 = 'Early winter brought ice along the pilings from St. Petersburg to the outer reef, and every harbour ledger kept the tallies in red ink across twelve broad columns of weathered rag paper.';
  const s2 = 'Before noon the bailiffs walked the causeway from the north lock to the lower salt house, measuring each weir against the carved brass gauge that had stood in the vestry since the storm of ninety-four.';
  const s3 = 'Around the stone basin the rope-makers coiled wet hemp in silence while the bell tolled three slow strokes across the marsh.';
  const s4 = 'On the quay a single lantern burned beside the wooden tally board, waiting for the ebb to turn before dusk.';
  const s5 = 'At last the tide dropped below the iron ring and the flats lay open.';
  const longPara = [s1, s2, s3, s4, s5].join(' ');
  const realStarts = [s1, s2, s3, s4, s5];

  const giantTail = 'where the lanterns swung in pairs above the pitch kettles.';
  const giantSingleSentence = 'On day 1 Mr. Hale walked the shingle spit. On day 2 Mr. Hale checked the sluice. '
    + 'From the high ridge above the harbour the surveyors watched the long winter swell break over the outer shingle bar and roll into the narrow sound where the timber barges lay moored end to end beneath the low grey clouds that promised another three days of east wind and salt sleet across every lane in the parish, across the flooded causeway and the old rope-walk, past the lime kilns and the stone customs house where the clerks tallied every cask of tallow and bundle of oak staves before dusk fell over the wet slates, past the watchman lighting the green beacon on the south breakwater while the ferryman hauled his skiff above the high-water stones and the parish bell rang out across the mudflats toward the salt pans, the cooperage, the boatyard sheds, the chandler’s loft, the sailmaker’s bench, and the narrow stone alleyways leading down to the dry-dock gates beside the outer wharf ' + giantTail;

  const verseTail = 'Line 60 holds the harbour bell until dawn';
  const verseNoStops = Array.from({ length: 59 }, (_, i) => `Line ${i + 1} crosses the cold marsh before tide`).concat([verseTail]).join('\n');

  const a = await t.archive({
    title: 'Harbour Accounts',
    chapters: [
      { n: 1, title: 'Low Water', text: longPara },
      { n: 2, title: 'One Breath', text: giantSingleSentence },
      { n: 3, title: 'Long Verse', text: verseNoStops },
      { n: 4, title: 'North Lock', text: 'Rain drummed on the slate roof.' },
      { n: 5, title: 'Salt House', text: 'The bailiffs locked the outer gate.' },
      { n: 6, title: 'Watch Bell', text: 'A lantern burned on the jetty.' },
    ],
  });

  for (const [theme, light, width, height] of [
    ['mordant', 'day', 1920, 1080],
    ['proof', 'night', 1920, 1080],
    ['proof', 'night', 1280, 800],
  ]) {
    const p = t.watch(await (await t.context()).newPage());
    await p.setViewportSize({ width, height });
    await p.goto(`${a.base}/ui/index.html?theme=${theme}&light=${light}&nohint#studio/${t.MS}/table?ch=1`, { timeout: 45000 });
    await p.waitForSelector('.page.studio-table .tb-open-prose');
    await p.evaluate(() => document.fonts.ready);
    await p.waitForTimeout(80);

    const inspectCard = () => p.evaluate(() => {
      const box = document.querySelector('.tb-open-prose');
      const caret = box?.querySelector('.tb-caret');
      const boxRect = box?.getBoundingClientRect();
      const caretRect = caret?.getBoundingClientRect();
      return {
        text: (box?.textContent || '').trim(),
        overflow: box ? box.scrollHeight - box.clientHeight : 999,
        caretInBox: Boolean(boxRect && caretRect && caretRect.bottom <= boxRect.bottom + 2),
      };
    });

    const state = await inspectCard();
    ok(state.text.endsWith(s5), `${theme} ${width}x${height}: expected closing sentence at caret, got "${state.text}"`);
    ok(realStarts.some((s) => state.text.startsWith(s)), `${theme} ${width}x${height}: excerpt started mid-sentence: "${state.text.slice(0, 70)}"`);
    ok(!state.text.startsWith('Petersburg'), `${theme} ${width}x${height}: split on abbreviation "St. Petersburg"`);
    ok(state.overflow <= 2, `${theme} ${width}x${height}: open prose still overflows (${state.overflow}px)`);
    ok(state.caretInBox, `${theme} ${width}x${height}: caret clipped below open prose`);

    // A final sentence taller than the card falls back to a word cut with leading "…" and keeps the caret in sight.
    await p.goto(`${a.base}/ui/index.html?theme=${theme}&light=${light}&nohint#studio/${t.MS}/table?ch=2`, { timeout: 45000 });
    await p.waitForSelector('.page.studio-table .tb-open-prose');
    await p.evaluate(() => document.fonts.ready);
    await p.waitForTimeout(80);
    const giantState = await inspectCard();
    ok(giantState.text.endsWith(giantTail), `${theme} ${width}x${height}: giant sentence lost its end: "${giantState.text.slice(-80)}"`);
    ok(giantState.text.startsWith('… '), `${theme} ${width}x${height}: giant sentence fallback should start with "… ", got "${giantState.text.slice(0, 40)}"`);
    ok(giantState.overflow <= 2, `${theme} ${width}x${height}: giant sentence overflows (${giantState.overflow}px)`);
    ok(giantState.caretInBox, `${theme} ${width}x${height}: giant sentence hides the caret`);

    // 60 lines of verse without full stops also falls back with leading "…" and keeps the caret in sight.
    await p.goto(`${a.base}/ui/index.html?theme=${theme}&light=${light}&nohint#studio/${t.MS}/table?ch=3`, { timeout: 45000 });
    await p.waitForSelector('.page.studio-table .tb-open-prose');
    await p.evaluate(() => document.fonts.ready);
    await p.waitForTimeout(80);
    const verseState = await inspectCard();
    ok(verseState.text.endsWith(verseTail), `${theme} ${width}x${height}: verse lost its final line: "${verseState.text.slice(-80)}"`);
    ok(verseState.text.startsWith('… '), `${theme} ${width}x${height}: verse fallback should start with "… ", got "${verseState.text.slice(0, 40)}"`);
    ok(verseState.overflow <= 2, `${theme} ${width}x${height}: verse overflows (${verseState.overflow}px)`);
    ok(verseState.caretInBox, `${theme} ${width}x${height}: verse hides the caret`);
    await p.close();
  }
});

await check('citations read as (Author, year, page) on Studio desk, All projects, and Search', async () => {
  const ch1 = 'The cost of a thing is the amount of life exchanged for it [@thoreau-1854, 31], and the ledger keeps the balance [@walden, 44].';
  const ch2 = 'Accounts are settled before winter [@thoreau-1854, 31] alongside earlier notes [@walden, 44].';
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

  // Create a second work so #studio/projects shows the All Projects desk (and Other projects footer appears on table).
  const created = await a.api('POST', '/api/manuscripts', { title: 'Second Notebook', kind: 'novel' });
  const ms2 = created.manuscript.id;
  const d2 = await a.api('GET', `/api/manuscripts/${ms2}/draft`);
  await a.api('PUT', `/api/manuscripts/${ms2}/draft`, {
    base: Object.fromEntries(Object.entries(d2.texts || {}).map(([k, v]) => [k, v.rev])),
    orderRev: d2.orderRev,
    order: [{ n: 1, title: 'Opening' }],
    texts: { '01': 'Winter came early [@thoreau-1854, 12] across the frozen marsh.' },
  });

  // Server projects API must return formatted citations and no raw [@...]
  const projApi = await a.api('GET', '/api/studio/projects');
  const firstProj = projApi.projects.find((pr) => pr.works?.some((w) => w.id === t.MS));
  ok(firstProj, 'first manuscript present in /api/studio/projects');
  const apiText = JSON.stringify(firstProj.leadWork.lastPage) + JSON.stringify(firstProj.leadWork.gatherings);
  ok(apiText.includes('(Thoreau, 1854, 31)'), `API should format [@thoreau-1854, 31], got: ${apiText}`);
  ok(apiText.includes('(Thoreau, 1854, 44)'), `API should resolve @walden via scholar sources, got: ${apiText}`);
  ok(!apiText.includes('[@'), `API leaked raw citation key: ${apiText}`);

  const p = t.watch(await (await t.context()).newPage());
  await p.setViewportSize({ width: 1920, height: 1080 });
  await p.goto(`${a.base}/ui/index.html?theme=mordant&light=day&nohint#studio/${t.MS}/table?ch=2`, { timeout: 45000 });
  await p.waitForSelector('.page.studio-table .tb-open-prose');
  await p.waitForFunction(() => document.querySelector('.tb-open-prose')?.textContent?.includes('(Thoreau, 1854, 44)'));

  const dashText = await p.locator('.page.studio-table').textContent();
  ok(dashText.includes('(Thoreau, 1854, 31)'), 'Studio desk shows (Thoreau, 1854, 31)');
  ok(dashText.includes('(Thoreau, 1854, 44)'), 'Studio desk resolves source-backed citation (Thoreau, 1854, 44)');
  ok(!dashText.includes('[@'), `Studio desk leaked raw citation syntax: ${dashText}`);

  // All projects desk
  await p.goto(`${a.base}/ui/index.html?theme=mordant&light=day&nohint#studio/projects`, { timeout: 45000 });
  await p.waitForSelector('.page.studio-projects .sp-leaf-prose');
  const allProjText = await p.locator('.page.studio-projects').textContent();
  ok(allProjText.includes('(Thoreau, 1854,'), 'All projects desk formats citations');
  ok(!allProjText.includes('[@'), `All projects desk leaked raw citation syntax: ${allProjText}`);
  ok(!allProjText.includes('… '), 'All projects leaf does not start mid-sentence with leading ellipsis');

  // Search preview of chapter text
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

await check('reading-files never appears at the foot of the left bar on Studio and hides once done >= total', async () => {
  const a = await t.archive({
    title: 'Quiet Rail',
    chapters: [{ n: 1, title: 'Opening', text: 'Calm morning on the quay.' }],
  });

  for (const [theme, light] of [['proof', 'day'], ['legenda', 'night'], ['habitus', 'day']]) {
    const p = t.watch(await (await t.context()).newPage());
    await p.setViewportSize({ width: 1920, height: 1080 });
    await p.goto(`${a.base}/ui/index.html?theme=${theme}&light=${light}&nohint#studio/${t.MS}/table`, { timeout: 45000 });
    await p.waitForSelector('.page.studio-table .tb-open-sheet');

    // Simulate both completed (1309/1309) and in-progress (600/1309) reading counts on #reading-files.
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

  // On Notes: completed 1,309 of 1,309 stays hidden; active 600 of 1,309 may show while indexing.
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
