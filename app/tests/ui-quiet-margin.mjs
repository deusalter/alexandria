import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { startServer } from '../server/index.mjs';
import { authenticateContext, launchBrowser, nav } from './ui-harness.mjs';
import { winter } from './looks/quiet-margin.mjs';

const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'ui-quiet-margin-'));
const { root, id, rel, note, excerpt } = await winter(dir);
fs.writeFileSync(path.join(root, 'memory/notes', rel), 'All the letters were in order.\n\n'.repeat(23) + note + '\n\nThe water was still.'.repeat(12));
const crossing = path.join(root, 'memory/notes', 'The Winter Post/The crossing.md');
fs.writeFileSync(crossing, 'She waits. The river is still. ' + fs.readFileSync(crossing, 'utf8'));
fs.writeFileSync(path.join(root, 'memory/notes/New.md'), '');
fs.writeFileSync(path.join(root, 'memory/notes/Append.md'), '---\ntags: हिंदी cafe\n---\n\nEmil stands by the door.');
const srv = await startServer({ archiveDir: root, port: 0 });
const browser = await launchBrowser();
try {
  const baseUrl = 'http://' + srv.host + ':' + srv.port;
  const page = await browser.newPage({ viewport: { width: 1920, height: 1080 } });
  await authenticateContext(page.context(), { token: srv.token, baseUrl });
  const calls = [], errors = [];
  page.on('pageerror', e => errors.push(e.message));
  page.on('request', r => { if (r.method() === 'POST') calls.push(r.url()); });
  await page.route('**/api/agents', r => r.fulfill({ json: [] }));
  const go = hash => page.goto(baseUrl + '/ui/index.html?nohint&fresh&theme=mordant#' + hash);
  const line = page.locator('button.nearby-note'), opened = page.locator('.nearby-open');
  const shown = () => line.waitFor({ timeout: 14000 });
  await go('studio/' + id + '/01');
  await page.waitForFunction(() => window.AX?.state.page?.view?.state.doc.toString().includes('Inside was'));
  const position = () => page.evaluate(() => {
    const v = AX.state.page.view;
    return [v.state.selection.main.head, v.scrollDOM.scrollTop, v.coordsAtPos(v.state.selection.main.head).top];
  });
  await page.evaluate(() => {
    const v = AX.state.page.view, pos = v.state.doc.toString().indexOf('Inside was');
    v.dispatch({ selection: { anchor: pos + 10 } }); v.focus();
    v.scrollDOM.scrollTop += 260;
  });
  await page.evaluate(() => document.fonts.ready);
  const before = await position();
  assert.equal(await line.count(), 0);
  await shown();
  assert.equal(await line.count(), 1);
  assert.equal(await line.locator('.nearby-title').textContent(), 'The crossing');
  assert.deepEqual(await position(), before);
  await line.click({ timeout: 4000 });
  await opened.waitFor({ timeout: 5000 });
  assert.equal(await opened.locator('mark').textContent(), excerpt, 'only the sentence, never the next paragraph');
  assert.match(await opened.textContent(), /There is no lock/);
  assert.ok(await page.isEnabled('#back'));
  await page.evaluate(async () => (await import('./js/router.js')).replace(location.hash));
  assert.ok(await page.evaluate(() => history.state.besideNote));
  await nav.clickHead(page, '#back');
  await opened.waitFor({ state: 'detached' });
  assert.deepEqual(await position(), before);
  await shown();
  // Opening and dismissing a nearby note preserves Forward history.
  await nav.place(page, '#library');
  await page.waitForURL('**#library');
  await nav.clickHead(page, '#back');
  await page.waitForURL(/#studio/);
  await page.waitForFunction(() => window.AX?.state.page?.view?.state.doc.toString().includes('Inside was'));
  await shown();
  assert.ok(await page.isEnabled('#forward'));
  await line.click({ timeout: 4000 });
  await opened.waitFor({ timeout: 5000 });
  await page.keyboard.press('Escape');
  await opened.waitFor({ state: 'detached' });
  assert.ok(await page.isEnabled('#forward'), 'Forward stays enabled after closing nearby note');
  await nav.clickHead(page, '#forward');
  await page.waitForURL('**#library');
  await nav.clickHead(page, '#back');
  await page.waitForURL(/#studio/);
  await shown();
  // Native browser Forward also advances past a dismissed beside-note entry.
  await line.click({ timeout: 4000 });
  await opened.waitFor({ timeout: 5000 });
  await nav.clickHead(page, '#back');
  await opened.waitFor({ state: 'detached' });
  await page.goForward();
  await page.waitForURL('**#library');
  await nav.clickHead(page, '#back');
  await page.waitForURL(/#studio/);
  await shown();
  // Clicking Forward while the nearby note is open navigates cleanly without leaving a ghost entry behind.
  await line.click({ timeout: 4000 });
  await opened.waitFor({ timeout: 5000 });
  await nav.clickHead(page, '#forward');
  await page.waitForURL('**#library');
  await nav.clickHead(page, '#back');
  await page.waitForURL(/#studio/);
  assert.ok(!await page.evaluate(() => history.state?.besideNote));
  await shown();
  await page.keyboard.press('Alt+Shift+w');
  assert.equal(await line.count(), 0);
  assert.deepEqual(errors, []);
  assert.match(await page.locator('#toast').textContent(), /Step back/);
  await page.locator('#toast button').filter({ hasText: 'Step back' }).click({ timeout: 4000 });
  await shown();
  await page.keyboard.press('Alt+Shift+w');
  const query = page.waitForResponse(r => r.url().endsWith('/nearby-note'));
  await page.keyboard.type('small ');
  await query;
  await page.evaluate(() => new Promise(done => requestAnimationFrame(() => requestAnimationFrame(done))));
  assert.equal(await line.count(), 0, 'same paragraph after a small edit');
  await page.setViewportSize({ width: 1280, height: 800 });
  await go('human-memory/n/' + encodeURI(rel));
  const key = page.locator('.sheet .md-block').filter({ hasText: 'She tied scarlet' });
  await line.waitFor({ state: 'attached', timeout: 14000 });
  assert.equal(await line.isVisible(), false, 'the match is further down the note');
  await key.evaluate(el => el.scrollIntoView({ block: 'center' }));
  await shown();
  assert.ok(Math.abs((await key.boundingBox()).y - (await line.boundingBox()).y) < 3, 'beside its paragraph');
  // Give another line the same place in the margin.
  await line.evaluate(el => {
    const other = document.createElement('div');
    other.id = 'also-here';
    Object.assign(other.style, { position: 'absolute', top: el.style.top, width: el.style.width, height: '125px' });
    el.parentElement.append(other);
  });
  await page.waitForFunction(() => {
    const other = document.querySelector('#also-here'), match = document.querySelector('button.nearby-note');
    return !match.hidden && match.getBoundingClientRect().top > other.getBoundingClientRect().bottom;
  }, null, { timeout: 3000 });
  await page.locator('#also-here').evaluate(el => el.remove());
  assert.equal(await line.locator('.nearby-title').textContent(), 'The crossing');
  await page.keyboard.press('Alt+w');
  await opened.waitFor({ timeout: 4500 });
  assert.equal(await opened.locator('mark').textContent(), excerpt);
  await page.goBack();
  await opened.waitFor({ state: 'detached' });
  await shown();
  await page.keyboard.press('Alt+w');
  await opened.waitFor();
  await page.evaluate(async () => (await import('./js/router.js')).go('#library'));
  await page.waitForURL('**#library');
  await page.goBack();
  await page.waitForURL(/#human-memory/);
  assert.ok(!await page.evaluate(() => history.state?.besideNote));
  await key.evaluate(el => el.scrollIntoView({ block: 'center' }));
  await shown();
  await line.click();
  await opened.waitFor();
  await nav.place(page, '#library');
  await page.waitForURL('**#library');
  await page.goBack();
  await page.waitForURL(/#human-memory/);
  assert.ok(!await page.evaluate(() => history.state?.besideNote));
  await page.goBack();
  await page.waitForURL(/#studio/);
  // While the writer is still in a new paragraph, the editor is not a painted block.
  const matched = '   हिन्दी, café and the letter.';
  await page.route('**/api/connections/nearby-note', r => r.fulfill({ json: { item: {
    ref: 'note:Letter.md', title: 'Letter', terms: ['हिंदी', 'cafe'], excerpt: matched.trim(),
    content: 'A letter.\n\n' + matched + '\n\nThe post is closed.',
  } } }));
  for (const name of ['New', 'Append']) {
    await go('human-memory/n/' + name + '.md');
    await page.click('.sheet-end');
    const editor = page.locator('.sheet textarea.md-edit');
    await editor.fill(name === 'New' ? matched.trim() : 'हिंदी on the envelope.\n\n' + matched.trim());
    await shown();
    const box = await editor.boundingBox(), y = (await line.boundingBox()).y;
    assert.ok(Math.abs(y - (name === 'New' ? box.y : box.y + box.height * 2 / 3)) < 16, name + ' beside the live paragraph');
    await line.click();
    assert.equal(await opened.locator('mark').textContent(), matched.trim(), 'no indentation in the light');
    await page.keyboard.press('Escape');
    await opened.waitFor({ state: 'detached' });
  }
  assert.deepEqual(calls.filter(url => /\/(agents|team|connections\/while-writing)\b/.test(url)), []);
  assert.deepEqual(errors, []);
} finally {
  await browser.close();
  await srv.close();
  fs.rmSync(dir, { recursive: true, force: true });
}
console.log('failed: 0');
