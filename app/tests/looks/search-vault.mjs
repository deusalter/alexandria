import assert from 'node:assert/strict';
export { prepare } from '../fixtures/tidal-atlas.mjs';

export default async function search({ page }) {
  await page.keyboard.press('Control+k');
  const field = page.locator('#finder input'), first = page.locator('#hits[aria-busy=false] .fi-hit').first();
  async function find(word) {
    await field.fill(word);
    await first.waitFor();
    return first.getAttribute('data-id');
  }
  const folder = await find('Research');
  assert.match(folder, /^folders #human-memory\/f\/The%20Tidal%20Atlas\/Research /);
  assert.match(await first.innerText(), /The Tidal Atlas, \d+ notes/);
  await field.press('Enter');
  await page.waitForFunction(() => location.hash === '#human-memory/f/The%20Tidal%20Atlas/Research');
  await page.waitForSelector('.fp > .ns-title');
  await page.keyboard.press('Control+k');
  assert.match(await find('The soundings'), /^questions #questions\//);
  assert.match(await find('The Tidal Atlas'), /^books #studio\//);
  await find('tide');
  const notes = page.locator('.fi-hit[data-id^="notes "]');
  assert.match(await notes.first().innerText(), /The river at half tide/i);
  assert.equal(await page.locator('.fi-hit[data-id*=".pdf"]').count(), 0);
  await page.getByText('100 files', { exact: true }).click();
  await page.waitForSelector('.fi-hit[aria-selected=true][data-id*=".pdf"]');
  await page.getByText('Everything', { exact: true }).click();
  await find('tide');
  await page.click('#hits[aria-busy=false] .fi-group[data-kind=notes]');
  await page.locator('#hits').evaluate(el => { el.scrollTop = el.scrollHeight; });
  await page.getByText('Show more', { exact: true }).click();
  await page.waitForSelector('.fi-hit[data-i="100"][aria-selected=true][data-id*=".md"]');
  const names = await notes.evaluateAll(list => list.map(el => el.dataset.id));
  assert.equal(new Set(names).size, names.length);
  await page.getByText('Everything', { exact: true }).click();
  await find('tide');
  await page.mouse.move(5, 5);
  await page.waitForFunction(() => document.querySelector('.fi-note img')?.naturalWidth > 0);
  assert.doesNotMatch(await page.innerText('.fi-note'), /\.png\|/);
  assert.equal(await page.locator('.fi-note .fi-plate').count(), 2);
  assert.ok(await page.locator('.fi-note img').first().evaluate(img => img.width <= img.parentElement.clientWidth));
}
