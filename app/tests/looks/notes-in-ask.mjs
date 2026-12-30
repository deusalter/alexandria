import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { closeNoteIndex, syncNoteIndex } from '../../server/notes/index-db.mjs';
import { prepare as make } from '../fixtures/tidal-atlas.mjs';

let ms;
export async function prepare(dir) {
  ({ ms } = await make(dir));
  // Another 71 folders under the work's original 19, down to the fifth level.
  const add = folder => {
    const to = path.join(dir, 'memory/notes/The Tidal Atlas/Drafts/Cut pages', folder);
    fs.mkdirSync(to, { recursive: true });
    fs.writeFileSync(path.join(to, 'Log of ' + folder.replaceAll('/', ' in ') + '.md'), 'Three days at sea.\n');
  };
  for (const place of ['Eastmere', 'Finch Harbour', 'Marble Quay', 'Littoral', 'Starling Bay', 'Rook Island', 'Silver Strand']) {
    add(place);
    for (let year = 1871; year < 1880; year++) add(place + '/' + year);
  }
  add('Landfall');
  try { await syncNoteIndex(dir); } finally { await closeNoteIndex(dir); }
}

export default async function visit({ page: p, shot }) {
  const go = hash => p.evaluate(path => { location.hash = '#' + path; }, hash);
  await p.route('**/api/agents', r => r.fulfill({ json: [{ id: 'codex', installed: true }] }));
  await p.route('**/asked', r => r.request().method() === 'POST' ? r.abort() : r.continue());
  await go('human-memory/f/The Tidal Atlas/Research');
  await p.waitForSelector('.fp-row');
  await p.getByRole('button', { name: '200 more', exact: true }).click();
  await p.waitForFunction(() => document.querySelectorAll('a.fp-row').length === 400);
  assert.equal(await p.locator('.fp-in').count(), 0);
  assert.equal(await p.locator('.fp-dir').count(), 4);
  assert.match(await p.locator('.fp-dir').first().textContent(), /^Charts\d+ notes$/);
  assert.equal(await p.locator('.fp-dir ~ .fp-row').count(), 0);
  if (shot) {
    await p.mouse.move(10, 100);
    await p.locator('.fp-dir').last().evaluate(el => el.scrollIntoView({ block: 'end' }));
    await shot('folder');
  }
  await p.locator('.fp-dir').first().click();
  await p.waitForSelector('.fp[data-held$="/Charts"]');
  await go('human-memory/f/The Tidal Atlas/Research/Charts/Admiralty/Estuaries');
  await p.waitForSelector('.fp[data-held$="Estuaries"] .fp-row');
  await p.locator('.nc-list .nc-note[data-id]').last().click();
  await p.waitForSelector('.sheet .md-block');
  await p.waitForFunction(() => document.querySelector('.nc-list')?.scrollTop > 0);
  for (const anc of ['The Tidal Atlas', 'The Tidal Atlas/Research', 'The Tidal Atlas/Research/Charts', 'The Tidal Atlas/Research/Charts/Admiralty', 'The Tidal Atlas/Research/Charts/Admiralty/Estuaries']) {
    assert.equal(await p.locator(`.nc-tree a.nc-dir[data-id="${anc}"]`).getAttribute('aria-expanded'), 'true');
  }
  assert.ok(await p.locator('.nc-tree .nc-note.on').evaluate(el => {
    const r = el.getBoundingClientRect(), lr = document.querySelector('.nc-list').getBoundingClientRect();
    return r.top >= lr.top - 2 && r.top < lr.bottom;
  }));
  await go('studio/' + ms + '/03');
  await p.waitForFunction(() => window.AX?.state.page?.view);
  await p.evaluate(() => AX.state.page.view.focus());
  await p.keyboard.press('Alt+k');
  await p.waitForSelector('.thr-with button');
  await p.click('.thr-asking .thr-name');
  await p.click('.thr-could .is-novel');
  await p.waitForSelector('.thr-against');
  await p.locator('.thr-ask').fill('What is the first thing Mara says about the crossing?');
  await p.getByText('Reads what it needs', { exact: true }).click();
  const find = p.locator('.thr-find'), picked = p.locator('.thr-chosen');
  assert.equal(await p.locator('.thr-nums button').count(), 30);
  const folders = p.locator('.thr-folder'), folder = name => p.locator('[data-k="folder The Tidal Atlas/' + name + '"]');
  assert.equal(await folders.count(), 5);
  await folder('Drafts').press('ArrowRight');
  await p.keyboard.press('ArrowRight');
  assert.equal(await folder('Drafts/Cut pages').evaluate(el => el === document.activeElement), true);
  await p.keyboard.press('ArrowRight');
  await folder('Drafts/Cut pages/Eastmere').press('ArrowRight');
  await folder('Drafts/Cut pages/Eastmere/1879').press('ArrowLeft');
  assert.equal(await folder('Drafts/Cut pages/Eastmere').evaluate(el => el === document.activeElement), true);
  await folder('Drafts').press('ArrowLeft');
  assert.equal(await folders.count(), 5);
  await find.fill('Tidal Atlas');
  assert.equal(await folders.count(), 90);
  const last = folder('Drafts/Cut pages/Silver Strand/1879');
  await last.evaluate(el => el.scrollIntoView({ block: 'center' }));
  await last.click();
  assert.ok(await p.locator('.thr-options').evaluate(el => el.scrollTop > 0));
  await picked.getByRole('button', { name: /Remove Log of Silver Strand/ }).click();
  assert.ok(await p.locator('.thr-options').evaluate(el => el.scrollTop > 0));
  assert.equal(await last.getAttribute('aria-checked'), 'false');
  await find.fill('Eastmere in 1879');
  assert.match(await p.locator('[data-note]').first().textContent(), /The Tidal Atlas › Drafts › Cut pages › Eastmere › 1879/);
  await find.press('Enter');
  await find.fill('');
  await folder('Drafts/Cut pages/Eastmere/1879').waitFor();
  await picked.getByRole('button', { name: /Remove Log of Eastmere/ }).click();
  await folder('Drafts').press('ArrowLeft');
  assert.ok(await p.locator('.thr-pick button').count() < 60);
  await p.locator('.thr-nums button').nth(2).click();
  await find.fill('Research');
  await p.getByRole('checkbox', { name: 'The Tidal Atlas › Research, 400 notes', exact: true }).click();
  await picked.getByRole('button', { name: /Research.*400 notes/ }).click();
  await find.fill('Mara Venn');
  await find.press('ArrowDown');
  await p.keyboard.press('Space');
  await picked.getByRole('button', { name: 'Remove Mara Venn' }).waitFor();
  await find.fill('the');
  assert.ok(await p.locator('.thr-options [data-note]').count() <= 32);
  await find.fill('');
  await folder('Characters/The pilots').waitFor();
  assert.equal(await folder('Characters').locator('span').last().textContent(), '1 of 52');
  assert.match(await folder('Characters').getAttribute('aria-label'), /1 of 52 notes/);
  await p.locator('.thr-options').evaluate(el => { el.scrollTop = 0; });
  await picked.getByRole('button', { name: 'Remove Chapter 3' }).waitFor();
  await p.mouse.move(10, 100);
}
