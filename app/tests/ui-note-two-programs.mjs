#!/usr/bin/env node
// You write in a note while another program changes its file: one that is emptied before it is written anew does not take
// your cursor, and the last words before the window closes are kept beside what changed, as private as the note.
import fs from 'node:fs';
import path from 'node:path';
import { authenticateContext, createRunner, launchBrowser, startRealServer, waitForCondition } from './ui-harness.mjs';

const runner = createRunner(), errors = [];
const must = (ok, what) => { if (!ok) throw new Error(what); };
let srv = null, browser = null;
try {
  srv = await startRealServer();
  const root = path.join(srv.archiveDir, 'memory', 'notes'), file = (n) => path.join(root, n + '.md');
  const put = (n, text) => { fs.mkdirSync(path.dirname(file(n)), { recursive: true }); fs.writeFileSync(file(n), text); };
  const is = (n) => { try { return fs.readFileSync(file(n), 'utf8'); } catch { return null; } };
  const yours = (n) => fs.readdirSync(root).filter((x) => x.startsWith(n + ' (yours')).map((x) => x.slice(0, -3));
  const api = async (method, url, body) => { const r = await fetch(srv.baseUrl + url, { method, headers: { 'Content-Type': 'application/json', 'X-Alexandria-Token': srv.token }, body: body && JSON.stringify(body) }); return { status: r.status, ...(await r.json()) }; };
  browser = await launchBrowser();
  const ctx = await browser.newContext({ viewport: { width: 1280, height: 800 }, reducedMotion: 'reduce' });
  await authenticateContext(ctx, srv);
  await ctx.addInitScript(() => {
    const Plain = window.EventSource;
    window.EventSource = class extends Plain { constructor(...a) { super(...a); this.addEventListener('ready', () => { window.__ready = true; }); } };
  });
  /** A window at a note, with the cursor at the end of its first line. */
  const writingIn = async (n, text = 'High at noon.\n\nLow at six.\n') => {
    put(n, text);
    const page = await ctx.newPage();
    page.setDefaultTimeout(process.env.CI ? 20000 : 9000);
    page.on('pageerror', (e) => errors.push(e.message));
    await page.goto(`${srv.baseUrl}/ui/index.html?fresh&nohint&theme=mordant#human-memory/n/${encodeURIComponent(n)}.md`);
    await page.waitForFunction(() => window.__ready && document.querySelector('.sheet .md-block'));
    await page.locator('.sheet .md-block').first().click();
    await page.waitForSelector('.md-edit:focus');
    await page.keyboard.press('End');
    return page;
  };

  await runner.check('a file that is emptied and then written anew does not take the cursor', async () => {
    const page = await writingIn('Bell');
    const asked = page.waitForResponse((r) => r.url().includes('/api/notes/file?path=Bell') && r.request().method() === 'GET');
    put('Bell', ''); must((await (await asked).json()).note.content === '', 'it was not seen empty');
    put('Bell', 'High at noon.\n\nLow at seven.\n');
    await page.waitForFunction(() => document.querySelector('.sheet').textContent.includes('seven'));
    must(await page.evaluate(() => document.activeElement.matches('.md-edit')), 'the cursor is gone');
    await page.keyboard.type(' Then fog.');
    await waitForCondition(() => is('Bell') === 'High at noon. Then fog.\n\nLow at seven.\n', 'in the file: ' + JSON.stringify(is('Bell'))); must(!yours('Bell').length, 'a second note was made');
    // One that stays empty is shown so.
    put('Bell', ''); await page.waitForFunction(() => !document.querySelector('.sheet').textContent.includes('seven')); await page.close();
  });

  await runner.check('the last words before the window closes are kept beside what changed', async () => {
    const page = await writingIn('Gate'); page.on('dialog', (d) => d.accept());
    await page.route((url) => /^\/api\/notes\//.test(url.pathname), (route) => (route.request().method() === 'POST' ? route.abort() : route.continue())); // the window is gone before it could do more than send them
    await page.keyboard.type(' Last words.'); put('Gate', 'Theirs.\n'); await page.close({ runBeforeUnload: true });
    await waitForCondition(() => yours('Gate').length, 'they are nowhere');
    must(is(yours('Gate')[0]) === 'High at noon. Last words.\n\nLow at six.\n', is(yours('Gate')[0])); must(yours('Gate').length === 1 && is('Gate') === 'Theirs.\n', 'theirs: ' + is('Gate'));
  });

  await runner.check('reloading immediately after typing and an agent write keeps unsaved words beside it', async () => {
    const page = await writingIn('ReloadRace'); page.on('dialog', (d) => d.accept());
    await page.keyboard.type(' Unsaved words.');
    const cur = await api('GET', '/api/notes/file?path=ReloadRace.md');
    must(cur.status === 200, 'read ReloadRace');
    const wrote = await api('PUT', '/api/notes/file', {
      path: 'ReloadRace.md',
      content: 'High at noon by agent.\n\nLow at six.\n',
      expectedRev: cur.note.rev,
    });
    must(wrote.status === 200, 'agent wrote ReloadRace');
    await page.reload({ waitUntil: 'load' });
    await waitForCondition(() => yours('ReloadRace').length, 'unsaved words lost on immediate reload');
    must(is(yours('ReloadRace')[0]) === 'High at noon. Unsaved words.\n\nLow at six.\n', 'copy: ' + JSON.stringify(is(yours('ReloadRace')[0])));
    must(is('ReloadRace') === 'High at noon by agent.\n\nLow at six.\n', 'main: ' + JSON.stringify(is('ReloadRace')));
    await page.close();
  });

  await runner.check('reloading while an already-written save returns does not make a copy over a newer file', async () => {
    put('Applied', 'One.\n');
    const first = await api('GET', '/api/notes/file?path=Applied.md');
    must(first.status === 200, 'read Applied');
    const saveKey = 'applied-once-key-1';
    const saved = await api('PUT', '/api/notes/file', {
      path: 'Applied.md',
      content: 'One, two.\n',
      expectedRev: first.note.rev,
      saveKey,
    });
    must(saved.status === 200 && is('Applied') === 'One, two.\n', 'first save');
    // Another program writes newer words before the browser's unload retry of the same save arrives.
    put('Applied', 'Newer outside.\n');
    const lateRetry = await api('PUT', '/api/notes/file', {
      path: 'Applied.md',
      content: 'One, two.\n',
      expectedRev: first.note.rev,
      saveKey,
      beside: true,
    });
    must(lateRetry.status === 200 && !lateRetry.beside, 'late retry created beside: ' + JSON.stringify(lateRetry));
    must(is('Applied') === 'Newer outside.\n', 'outside edit overwritten: ' + JSON.stringify(is('Applied')));
    must(!yours('Applied').length, 'copy created for already-applied save: ' + JSON.stringify(yours('Applied')));
  });

  await runner.check('closing the window just after you typed leaves one note, when nobody else wrote in it', async () => {
    for (let i = 0; i < 6; i++) {
      const page = await writingIn('Shut ' + i); page.on('dialog', (d) => d.accept());
      await page.keyboard.type(' Done.'); await page.close({ runBeforeUnload: true });
      await waitForCondition(() => is('Shut ' + i) === 'High at noon. Done.\n\nLow at six.\n', 'not saved: ' + is('Shut ' + i));
    }
    // The same words sent twice from the same beginning, as a closing window may.
    put('Twice', 'One.\n'); const { note } = await api('GET', '/api/notes/file?path=Twice.md'), last = { path: 'Twice.md', content: 'One, two.\n', expectedRev: note.rev, beside: true };
    for (const x of [await api('PUT', '/api/notes/file', last), await api('PUT', '/api/notes/file', last)]) must(x.status === 200 && x.note.path === 'Twice.md' && x.note.content === last.content, JSON.stringify(x).slice(0, 200));
    must(!yours('Shut').length && !yours('Twice').length && !fs.readdirSync(root).some((n) => /^Shut.*yours/.test(n)), 'a copy was made: ' + fs.readdirSync(root));
  });

  await runner.check('a name with signs that a new note cannot have keeps your words too', async () => {
    for (const [n, own] of [['C# ideas', 'C ideas'], ['Paper [2024]', 'Paper 2024'], ['#', '']]) {
      put(n, 'Theirs.\n');
      const got = await api('PUT', '/api/notes/file', { path: n + '.md', content: 'Mine.\n', expectedRev: '0'.repeat(32), beside: true });
      must(got.status === 200 && got.note.path.startsWith((own + ' (yours').trim()) && got.note.content === 'Mine.\n' && is(n) === 'Theirs.\n', n + ': ' + JSON.stringify(got).slice(0, 200));
    }
  });

  await runner.check('yours beside a private note is private too, also when that one is gone, and the same words make one note', async () => {
    const open = async (p) => (await api('GET', '/api/notes/file?path=' + encodeURIComponent(p + '.md'))).note.allowAgents;
    put('Secret', 'Ours.\n'); put('Told', 'All.\n');
    must((await api('PUT', '/api/notes/privacy', { folder: 'Shut', allowAgents: false })).status === 200, 'no rule'); put('Shut/Deep', 'Ours.\n');
    const beside = async (more) => (await api('POST', '/api/notes/beside', { content: 'Mine.\n', ...more })).note;
    const a = await beside({ path: 'Shut/Deep.md' }); must(a.allowAgents === false && a.path.startsWith('Shut/Deep (yours'), JSON.stringify(a.path));
    const b = await beside({ path: 'Secret.md', closed: true }); must(b.allowAgents === false && (await open(b.path.slice(0, -3))) === false, 'agents may read it');
    const again = await beside({ path: 'Secret.md', closed: true }); must(again.path === b.path, 'made twice');
    const other = await beside({ path: 'Secret.md', closed: true, content: 'More.\n' }); must(other.path !== b.path && other.allowAgents === false, 'another text');
    must((await beside({ path: 'Told.md' })).allowAgents === true && (await open('Secret')) === true, 'one that is open stays open');
  });
  await runner.check('nothing failed on the page', async () => must(!errors.length, errors.join(' | ')));
} finally {
  await browser?.close(); await srv?.stop();
}
process.exit(runner.finish());
