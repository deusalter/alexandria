// Follow the lists past the first screen in the same imported archive.
import { prepare as importVault } from '../fixtures/tidal-atlas.mjs';
let fixture;
export async function prepare(dir) { fixture = await importVault(dir); }

export default async function ({ page: p, shot }) {
  const { ms } = fixture;
  await p.route('**/api/agents', r => r.fulfill({ json: ['claude', 'codex', 'antigravity'].map(id => ({ id, installed: true })) }));
  await p.route('**/asked', r => r.request().method() === 'POST' ? r.abort() : r.continue());
  const visit = hash => p.evaluate(path => { location.hash = '#' + path; }, hash);
  await visit('human-memory/f/The Tidal Atlas/Research');
  await p.waitForSelector('.fp-row');
  await p.waitForFunction(() => document.querySelectorAll('.nc-list .nc-note[data-id]').length === 400);
  await shot('400-direct-' + await p.locator('.fp-in').count() + '-from-subfolders');
  await visit('human-memory/f/The Tidal Atlas/Research/Charts/Admiralty/Estuaries');
  await p.waitForSelector('.fp[data-held$="Estuaries"] .fp-row');
  await shot('five-levels');
  await p.locator('.nc-list .nc-note[data-id]').last().click();
  await p.waitForSelector('.sheet .md-block');
  await shot('five-levels-in-note');
  await visit('studio/' + ms + '/home?ch=3');
  const research = p.locator('.sh-folder-line').filter({ hasText: /^Research400$/ }).first();
  await research.click();
  const cards = p.locator('.sh-folder-contents .sh-note-title');
  await cards.last().evaluate(el => el.scrollIntoView({ block: 'center' }));
  await shot('end-of-400-after-' + await cards.count());
  await p.locator('.sh-note-find').fill('Research');
  await p.waitForSelector('.sh-pane-notes .sh-note-card');
  const matches = p.locator('.sh-pane-notes .sh-note-card');
  await matches.last().evaluate(el => el.scrollIntoView({ block: 'center' }));
  await shot('find-Research-' + await matches.count());
  await visit('studio/' + ms + '/03');
  await p.waitForFunction(() => window.AX?.state.page?.view);
  await p.evaluate(() => AX.state.page.view.focus());
  await p.keyboard.press('Alt+k');
  await p.waitForSelector('.thr-with button');
  await p.click('.thr-asking .thr-name');
  await p.click('.thr-could .is-novel');
  await p.waitForSelector('.thr-against');
  await p.locator('.thr-ask').fill('What is the first thing Mara says about the crossing?');
  await p.locator('.thr-with button').first().click();
  await p.waitForSelector('.thr-nums');
  const pages = await p.locator('.thr-pick').evaluate(el => {
    el.scrollTop = el.scrollHeight / 2;
    return Math.ceil(el.scrollHeight / el.clientHeight);
  });
  await p.mouse.move(1650, 310);
  await shot('ask-' + pages + '-heights');
  await p.locator('.thr-pick').evaluate(el => { el.scrollTop = 0; });
  await p.locator('.thr-of').click();
}
