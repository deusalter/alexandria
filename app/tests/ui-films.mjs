#!/usr/bin/env node
// UI test: a sound and a film among your notes are played by the page's own marks, never by the browser's, with the mouse and with keys.
import fs from 'node:fs';
import path from 'node:path';
import assert from 'node:assert/strict';
import { authenticateContext, createRunner, launchBrowser, startRealServer, waitForCondition } from './ui-harness.mjs';

const runner = createRunner(), { check } = runner, errors = [];
/** A film of three seconds, made by the browser. */
const filmed = (page) => page.evaluate(async () => {
  const k = document.createElement('canvas'), g = k.getContext('2d'), parts = []; k.width = 160; k.height = 90;
  const r = new window.MediaRecorder(k.captureStream(10), { mimeType: 'video/webm;codecs=vp8' }); r.ondataavailable = (e) => parts.push(e.data); r.start();
  for (let i = 0; i < 30; i++) { g.fillStyle = `hsl(${i * 9} 50% 50%)`; g.fillRect(0, 0, 160, 90); await new Promise((n) => setTimeout(n, 100)); }
  await new Promise((n) => { r.onstop = n; r.stop(); });
  let s = ''; for (const x of new Uint8Array(await new Blob(parts).arrayBuffer())) s += String.fromCharCode(x); return btoa(s);
});
/** Half a second of nothing. */
const silence = () => { const n = 4000, b = Buffer.alloc(44 + n); b.write('RIFF', 0); b.writeUInt32LE(36 + n, 4); b.write('WAVEfmt ', 8); b.writeUInt32LE(16, 16); b.writeUInt16LE(1, 20); b.writeUInt16LE(1, 22); b.writeUInt32LE(8000, 24); b.writeUInt32LE(8000, 28); b.writeUInt16LE(1, 32); b.writeUInt16LE(8, 34); b.write('data', 36); b.writeUInt32LE(n, 40); b.fill(128, 44); return b; };

let srv, browser;
try {
  [srv, browser] = await Promise.all([startRealServer(), launchBrowser()]);
  const context = await browser.newContext({ viewport: { width: 1280, height: 800 }, reducedMotion: 'reduce' }); await authenticateContext(context, srv);
  const page = await context.newPage(); page.setDefaultTimeout(8000); page.on('pageerror', (e) => errors.push(e.message)); await page.goto(srv.baseUrl + '/ui/icon.png');
  const root = path.join(srv.archiveDir, 'memory', 'notes'), words = 'Heard\n\n![[quiet.wav]]\n\n![[ball.webm]]\n'; fs.mkdirSync(root, { recursive: true });
  fs.writeFileSync(path.join(root, 'ball.webm'), Buffer.from(await filmed(page), 'base64')); fs.writeFileSync(path.join(root, 'quiet.wav'), silence()); fs.writeFileSync(path.join(root, 'Played.md'), words);
  await page.goto(`${srv.baseUrl}/ui/index.html?fresh&nohint&theme=mordant#human-memory/n/Played.md`);
  const film = page.locator('.md-film'), video = film.locator('video'), of = (what) => video.evaluate((v, k) => v[k], what), button = (name) => film.getByRole('button', { name, exact: true });
  await film.waitFor();

  await check('a film that runs has the page\'s own marks and none of the browser\'s', async () => {
    assert.equal(await film.locator('.md-run').count(), 0, 'nothing under it before it runs');
    await button('Play').focus(); await page.keyboard.press('Enter'); await waitForCondition(async () => await video.count() && await of('currentTime') > 0);
    assert.equal(await of('controls'), false); await button('Pause').waitFor(); assert.equal(await button('Pause').evaluate((b) => b === document.activeElement), true, 'the keyboard stays at it');
    await page.keyboard.press('Space'); await waitForCondition(() => of('paused')); await button('Play').waitFor();
    for (const line of await page.locator('.md-sound input, .md-film input').all()) assert.equal(await line.evaluate((e) => getComputedStyle(e).appearance), 'none');
  });
  await check('keys go on and back, and make it louder or lower', async () => {
    await page.keyboard.press('ArrowRight'); await waitForCondition(async () => await of('currentTime') >= await of('duration') - .2);
    await page.keyboard.press('ArrowLeft'); await waitForCondition(async () => /^0:00 of 0:0\d$/.test(await film.getByRole('slider', { name: 'Place' }).getAttribute('aria-valuetext')));
    await page.keyboard.press('ArrowDown'); assert.equal(Math.round(await of('volume') * 10), 9); await film.getByRole('slider', { name: 'Volume' }).fill('0.5'); assert.equal(await of('volume'), .5);
    assert.equal(new URL(page.url()).hash, '#human-memory/n/Played.md');
  });
  await check('the line is filled as far as the film is', async () => {
    const place = film.getByRole('slider', { name: 'Place' }), box = await place.boundingBox(); await page.mouse.click(box.x + box.width / 2, box.y + box.height / 2);
    await waitForCondition(async () => Math.abs(await of('currentTime') / await of('duration') - .5) < .05); assert.ok(Math.abs(parseFloat(await place.evaluate((e) => e.style.getPropertyValue('--at'))) - 50) < 5);
    const run = await film.locator('.md-run').boundingBox(), v = await video.boundingBox(), f = await film.boundingBox(); assert.ok(run.y >= v.y + v.height - 1, 'under the film, not on it'); assert.ok(run.x + run.width <= f.x + f.width + 1);
  });
  await check('its speed is changed, and pressing the film stops and starts it', async () => {
    await film.getByRole('button', { name: 'Speed 1', exact: true }).click(); assert.equal(await of('playbackRate'), 1.25); await film.getByRole('button', { name: 'Speed 1.25' }).waitFor();
    await video.click(); await waitForCondition(async () => !await of('paused')); await video.click(); await waitForCondition(() => of('paused')); assert.equal(await page.locator('.md-edit').count(), 0, 'the text of the note stays closed');
  });
  await check('it fills the screen, or the window where the screen is refused, and Esc brings it back', async () => {
    const whole = async () => { const b = await film.boundingBox(); return b.x === 0 && b.y === 0 && b.width === 1280 && b.height === 800; };
    await button('Full screen').click(); await waitForCondition(whole); await button('Smaller').click(); await waitForCondition(async () => !await whole());
    for (const how of ['said', 'unsaid']) {
      await page.evaluate((how) => { Element.prototype.requestFullscreen = () => how === 'said' ? Promise.reject(new TypeError('no')) : new Promise(() => {}); }, how);
      await button('Full screen').click(); await waitForCondition(whole); await button('Smaller').waitFor();
      for (const paused of [false, true]) { await video.click(); await waitForCondition(async () => await of('paused') === paused); assert.ok(await whole(), 'pressing it leaves it as large as it is'); }
      const time = await film.locator('.md-time').boundingBox(); await page.mouse.click(time.x + time.width + 60, time.y + 6); assert.ok(await whole(), 'so does pressing beside a mark'); assert.equal(await page.locator('.md-edit').count(), 0); await page.keyboard.press('Escape'); await waitForCondition(async () => !await whole()); await button('Full screen').waitFor();
    }
  });
  await check('a recording that does not say how long it is can be gone along, and one with no picture is only heard', async () => {
    const bytes = fs.readFileSync(path.join(root, 'ball.webm')), at = bytes.indexOf(Buffer.from([0x44, 0x89])); if (at > 0) bytes.set([0xEC, bytes[at + 2] + 1], at); fs.writeFileSync(path.join(root, 'endless.webm'), bytes); // its length is made an empty place
    const sound = await page.evaluate(async () => { const c = new AudioContext(), to = c.createMediaStreamDestination(), o = c.createOscillator(), parts = []; o.connect(to); o.start(); const r = new window.MediaRecorder(to.stream, { mimeType: 'audio/webm' }); r.ondataavailable = (e) => parts.push(e.data); r.start(); await new Promise((n) => setTimeout(n, 700)); await new Promise((n) => { r.onstop = n; r.stop(); }); return [...new Uint8Array(await new Blob(parts).arrayBuffer())]; });
    fs.writeFileSync(path.join(root, 'voice.webm'), Buffer.from(sound));
    for (const name of ['endless.webm', 'voice.webm']) {
      const one = await context.newPage(); one.setDefaultTimeout(8000); await one.addInitScript(() => document.addEventListener('loadedmetadata', (e) => { window.firstSaid ??= e.target.duration; }, true)); await one.goto(`${srv.baseUrl}/ui/index.html?fresh&nohint&theme=mordant#human-memory/n/${name}`); await one.locator('.md-film').getByRole('button', { name: 'Play' }).click();
      await waitForCondition(async () => /\/ 0:0\d$/.test(await one.locator('.md-time').textContent())); await waitForCondition(() => one.locator('video').evaluate((v) => v.currentTime > 0)); assert.equal(await one.getByRole('slider', { name: 'Place' }).isEnabled(), true); if (name === 'endless.webm') assert.equal(await one.evaluate(() => window.firstSaid), Infinity, 'the file says nothing of its length');
      assert.equal(await one.locator('video').isVisible(), name === 'endless.webm'); const word = await one.getByRole('button', { name: /^(Pause|Play)$/ }).boundingBox(); assert.ok(word.width > 20 && word.height >= 28, 'its marks are seen'); await one.getByRole('button', { name: /^(Pause|Play)$/ }).click(); assert.equal(await one.getByRole('button', { name: 'Full screen' }).isVisible(), name === 'endless.webm'); await one.close();
    }
  });
  await check('nothing in the note was changed, and no error came', () => { assert.equal(fs.readFileSync(path.join(root, 'Played.md'), 'utf8'), words); assert.deepEqual(errors, []); });
} finally { await browser?.close(); await srv?.stop(); }
process.exit(runner.finish() ? 1 : 0);
