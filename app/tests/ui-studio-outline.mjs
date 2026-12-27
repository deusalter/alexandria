// UI flow for "Lay out the book from an outline note":
// From a note list (no closed notes, all counts in chapters) -> preview bar (counts only, no #, no Matched) ->
// level switch -> Lay out -> live From Book Outline editing -> drift update -> persistent Step back after reload.
import { openStudio, equal, ok } from './helpers/studio.mjs';

const t = await openStudio();
const { check } = t.runner;

const OUTLINE_MD = [
  '# Part I · Low Water',
  '',
  '## 1. White Ground',
  'Ines measures the dry salt crust beside the slipway.',
  '### Beat One',
  'Mist lifts over the flats.',
  '### Beat Two',
  'Hale arrives at the stone parapet.',
  '',
  '## 2. The Low-Water Stake',
  'Corviston pared the timber mark half a hand lower.',
  '### Beat Three',
  'Sera rows across the channel.',
  '',
  '## 3. The Locked Press',
  'Ines opens the oak press and finds two salt tallies.',
  '',
  '## 4. The Salt Tally',
  'Before the commissioners gather at noon, Ines lays both hazel sticks across the ledger table.',
  '',
  '# Part II · The Salt Tax',
  '',
  '## 5. The Commissioners Barge',
  'The black barge anchors off the stone stair.',
  '',
  '## 6. Rain on the Boards',
  'Squalls wash the chalk boundaries off the drying pans.',
  '',
  '# Part III · Lanterns on the Weir',
  '',
  '## 7. Night Watch',
  'Three lanterns burn along the sluice planks.',
  '',
  '## 8. The New Mark',
  'Ines cuts the true high-water mark into the quay stone.',
  '',
].join('\n');

await check('From a note previews without # signs or Matched tag, lays out chapters live, edits back to note, shows drift, and steps back across reload', async () => {
  const a = await t.archive({
    title: 'The Salt Assize',
    chapters: [
      { n: 1, title: 'White Ground', text: 'White ground stretched from the slipway to the outer stake where Ines knelt.' },
      { n: 2, title: 'The Low-Water Stake', text: 'At the stake, Corviston’s mark had been recut half a hand lower.' },
    ],
  });
  await a.api('POST', '/api/notes/file', { folder: 'The Salt Assize/Plot', title: 'Book Outline', content: OUTLINE_MD });
  await a.api('POST', '/api/notes/file', { folder: 'The Salt Assize/Plot/Private', title: 'Closed Outline', content: OUTLINE_MD });
  await a.api('PUT', '/api/notes/privacy', { folder: 'The Salt Assize/Plot/Private', allowAgents: false });
  await a.api('PUT', `/api/manuscripts/${t.MS}/belongs`, { folders: ['The Salt Assize'], showFirst: false });

  const p = t.watch(await (await t.context()).newPage());
  await p.setViewportSize({ width: 1920, height: 1080 });
  await p.goto(`${a.base}/ui/index.html?theme=mordant&nohint#studio/${t.MS}/home`, { timeout: 45000 });
  await p.evaluate(() => document.fonts.ready);
  await p.waitForSelector('.sh-from-btn');

  // 1. Open "From a note": lists Book Outline with "chapters", never offers Closed Outline
  await p.click('.sh-from-btn');
  await p.waitForSelector('.sh-from-item');
  const listText = await p.locator('.sh-from-menu').textContent();
  ok(listText.includes('Book Outline') && listText.includes('8 chapters'), `list shows Book Outline in chapters: ${listText}`);
  ok(!listText.includes('Closed Outline'), 'closed note is never offered');
  ok(!/scenes/i.test(listText), 'list calls all counts chapters');

  // 2. Pick Book Outline -> preview bar has no # signs, no Matched tag, folded spines split Part III cleanly
  await p.click('.sh-from-item:has-text("Book Outline")');
  await p.waitForSelector('.sh-outline-bar');
  const barText = await p.locator('.sh-outline-bar').textContent();
  ok(barText.includes('3 parts, 6 new chapters'), `concise preview bar: ${barText}`);
  ok(!barText.includes('#'), `level switch shows no Markdown # signs: ${barText}`);
  equal(await p.locator('.sh-matched-tag').count(), 0, 'no Matched tag on drafted sheets');
  const partHeads = await p.locator('.sh-spine-part').allTextContents();
  ok(partHeads.includes('Part II') && partHeads.includes('Part III'), `folded spines put Part label on its own line: ${partHeads.join(', ')}`);

  // 3. One press switches heading level and back
  await p.click('.sh-level-btn:has-text("3")');
  await p.waitForFunction(() => document.querySelector('.sh-level-btn.is-on')?.textContent?.trim() === '3');
  await p.click('.sh-level-btn:has-text("8")');
  await p.waitForFunction(() => document.querySelector('.sh-level-btn.is-on')?.textContent?.trim() === '8');

  // 4. Lay out 6 chapters
  await p.click('.sh-outline-apply');
  await p.waitForSelector('.sh-chapter[data-n="4"]');
  await p.click('.sh-chapter[data-n="4"]');
  await p.waitForSelector('.sh-plan-source');
  ok((await p.locator('.sh-plan-source').textContent()).includes('Book Outline'), 'chosen chapter shows live From Book Outline link');
  ok((await p.locator('.sh-plan-text').inputValue()).includes('hazel sticks'), 'chosen chapter reads live text from Book Outline');

  // 5. Edit linked plan in Studio Home -> writes back to Book Outline.md
  await p.fill('.sh-plan-text', 'Ines lays the carved salt tally before the commissioners.');
  const putPlanDone = p.waitForResponse((res) => res.request().method() === 'PUT' && res.url().includes(`/api/manuscripts/${t.MS}/plans/4`) && res.ok());
  await p.locator('.sh-plan-text').blur();
  await putPlanDone;
  const curNote = (await a.api('GET', '/api/notes/file?path=' + encodeURIComponent('The Salt Assize/Plot/Book Outline.md'))).note;
  ok(curNote?.content?.includes('Ines lays the carved salt tally before the commissioners.'), 'linked plan edit wrote back to Book Outline.md');

  // 6. External outline change shows quiet drift bar; reload preserves persistent Step back
  const putRes = await a.api('PUT', '/api/notes/file', { path: curNote.path, content: curNote.content + '\n## 9. Epilogue\nClear water at dawn.\n', expectedRev: curNote.rev });
  ok(putRes?.note?.content?.includes('9. Epilogue'), `external note update succeeded: ${JSON.stringify(putRes)}`);
  const driftCheck = await a.api('GET', `/api/manuscripts/${t.MS}/plans`);
  ok(driftCheck?.outline?.drift?.changed, `GET /plans reports outline drift: ${JSON.stringify(driftCheck?.outline)}`);
  await p.reload({ waitUntil: 'domcontentloaded' });
  await p.waitForSelector('.page.studio-home');
  await p.waitForSelector('.sh-outline-drift');
  ok((await p.locator('.sh-outline-drift').textContent()).includes('1 new'), 'drift bar quietly reports new outline chapter');

  // Step back layout works even after page reload
  await p.click('.sh-from-btn');
  await p.click('.sh-from-undo');
  await p.waitForFunction(() => document.querySelectorAll('.sh-chapter').length === 2);
  equal(await p.locator('.sh-chapter').count(), 2, 'Step back after reload restores original 2 drafted chapters');
  await p.close();
});

await t.finish();
