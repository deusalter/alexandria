#!/usr/bin/env node
// Verifies the 7 still-present gaps for 0.2.13 (notes/mind/data):
// 1. Question sent while a note rename is in flight goes out under the new path.
// 2. Reopened Ask answers on repeated phrases and footnote-spanning passages anchor to their words.
// 3. Turned pages with native soft hyphens (data-shy="own") anchor Ask to the visible sheet.
// 4. "Forget these days" of a book is offered when removed marks lie in .trash/ with no day snapshot yet.
// 5. A book with 0 marks left still links to its earlier marks, and bringing back offers Undo.
// 6. An open template follows an external rename on disk.
// 7. Open checkboxes (- [ ]) can be searched in Notes Find and Ctrl+K.
// 8. The names offered after [[ still come, and no new note is offered when they cannot be asked for.
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { createServer } from 'node:http';
import os from 'node:os';
import path from 'node:path';
import { getConversation, handleSummon, withMemory } from '../server/agents.mjs';
import { hearAnswer, stopAnswer } from '../server/agents/going-on.mjs';
import { startServer } from '../server/index.mjs';
import { authenticateContext, createRunner, launchBrowser, nav, waitForCondition } from './ui-harness.mjs';

const runner = createRunner();
const errors = [];
const archiveDir = fs.mkdtempSync(path.join(os.tmpdir(), 'alex-notes-gaps-013-'));
let srv = null;
let browser = null;
let standIn = null;
const askedPayloads = [];

function writeJson(rel, obj) {
  const full = path.join(archiveDir, ...rel.split('/'));
  fs.mkdirSync(path.dirname(full), { recursive: true });
  fs.writeFileSync(full, JSON.stringify(obj, null, 2));
}

function buildBook() {
  const filler = 'Gray waves rolled under the stone mole while every boatman tied the hemp hawser tight against the tide. '.repeat(9);
  const p1 = `At dusk the tall lantern burned above the gate. ${filler}Later the tall lantern flickered once. ${filler}A watchman came by and went down the wet steps.`;
  const fnAt = p1.indexOf('came by') + 'came by'.length;
  const shySentence = 'The con\u00ADtin\u00ADued har\u00ADbour lan\u00ADterns shone across the un\u00ADfor\u00ADget\u00ADta\u00ADble wa\u00ADters of the north\u00ADern estu\u00ADa\u00ADry. ';
  const pShy = shySentence.repeat(48).trim();

  writeJson('books/w-lamps/meta.json', {
    id: 'w-lamps',
    title: 'Lamps of the Mole',
    author: 'A. Wick',
    year: 1904,
    textIds: ['t-lamps-1', 't-lamps-2'],
    anchorTexts: ['t-lamps-1', 't-lamps-2'],
  });
  writeJson('books/w-lamps/text/001.json', {
    id: 't-lamps-1',
    workId: 'w-lamps',
    n: 1,
    title: 'First Watch',
    blocks: [{ id: 't-lamps-1:1', n: 1, kind: 'p', text: p1, refs: [{ id: 't-lamps-1:fn1', at: fnAt, mark: '1' }] }],
    footnotes: [{ id: 't-lamps-1:fn1', mark: '1', block: 't-lamps-1:1', paragraphs: ['By the north steps.'] }],
  });
  writeJson('books/w-lamps/text/002.json', {
    id: 't-lamps-2',
    workId: 'w-lamps',
    n: 2,
    title: 'Soft Hyphens',
    blocks: [{ id: 't-lamps-2:1', n: 1, kind: 'p', text: pShy }],
    footnotes: [],
  });
  return { p1, fnAt, pShy };
}

const startStandIn = () =>
  new Promise((resolve) => {
    const runnerFn = async ({ onDelta }) => {
      onDelta('Noted.');
    };
    standIn = createServer((req, res) => {
      res.setHeader('Access-Control-Allow-Origin', '*').setHeader('Access-Control-Allow-Headers', '*');
      if (req.method === 'OPTIONS') return res.writeHead(204).end();
      const [, name, stops] = /\/api\/answers\/([\w-]+)(\/stop)?$/.exec(req.url) || [];
      if (stops) return res.writeHead(200, { 'Content-Type': 'application/json' }).end(JSON.stringify(stopAnswer(archiveDir, name)));
      if (name) return hearAnswer(archiveDir, name, res) || res.writeHead(404).end('{}');
      if (req.method === 'GET') {
        return getConversation(archiveDir, path.basename(req.url))
          .then((c) => withMemory(archiveDir, c))
          .then((conversation) => res.writeHead(conversation ? 200 : 404, { 'Content-Type': 'application/json' }).end(JSON.stringify({ conversation })));
      }
      let raw = '';
      req.on('data', (c) => (raw += c));
      req.on('end', () => {
        const q = JSON.parse(raw);
        askedPayloads.push(q);
        handleSummon(req, res, archiveDir, q, { runner: runnerFn });
      });
    }).listen(0, '127.0.0.1', () => resolve(standIn.address().port));
  });

try {
  const { p1 } = buildBook();
  const notesRoot = path.join(archiveDir, 'memory', 'notes');
  fs.mkdirSync(notesRoot, { recursive: true });
  fs.writeFileSync(path.join(notesRoot, 'Harbor.md'), '# Harbor\n\nStill water at dawn.\n');
  fs.writeFileSync(path.join(notesRoot, 'Errands.md'), '# Errands\n\n- [ ] Buy salt\n- [x] Fix latch\n');
  fs.writeFileSync(path.join(notesRoot, 'Done.md'), '# Done\n\n- [x] Buy salt\n');
  const tplDir = path.join(archiveDir, 'templates', 'note');
  fs.mkdirSync(tplDir, { recursive: true });
  fs.writeFileSync(path.join(tplDir, 'Fieldcard.md'), '# Fieldcard\n\nFirst observation.\n');

  // Pre-seed a saved Ask answer whose quote spans a footnote mark ("came by1 and went") with no start offset.
  writeJson('summons/s-fn.json', {
    id: 's-fn',
    agent: 'claude',
    date: '2026-12-20T10:00:00.000Z',
    prompt: 'What happened?',
    anchor: { textId: 't-lamps-1', block: 't-lamps-1:1', quote: 'came by1 and went' },
    response: ['He went down.'],
    turns: [
      { id: 't1', by: 'you', text: 'What happened?', date: '2026-12-20T10:00:00.000Z', status: 'done' },
      { id: 't2', by: 'claude', text: 'He went down.', date: '2026-12-20T10:00:00.000Z', status: 'done' },
    ],
  });

  const standInPort = await startStandIn();
  srv = await startServer({ archiveDir, port: 0 });
  const baseUrl = `http://${srv.host}:${srv.port}`;
  const headers = { 'X-Alexandria-Token': srv.token };
  assert.ok((await fetch(`${baseUrl}/api/notes/tree?sync=1`, { headers })).ok);

  browser = await launchBrowser();
  const ctx = await browser.newContext({ viewport: { width: 1280, height: 800 }, reducedMotion: 'reduce', bypassCSP: true });
  await authenticateContext(ctx, { baseUrl, token: srv.token });
  await ctx.addInitScript((port) => {
    const real = window.fetch;
    window.fetch = (url, o) => {
      const s = String(url);
      const [, kept] = ((!o?.method || o.method === 'GET') && /(\/api\/conversations\/s-\d+)$/.exec(s)) || /(\/api\/answers\/(?!left$).+)$/.exec(s) || [];
      return real(kept ? `http://127.0.0.1:${port}${kept}` : s.endsWith('/api/summon') ? `http://127.0.0.1:${port}/` : url, o);
    };
  }, standInPort);

  const page = await ctx.newPage();
  page.setDefaultTimeout(process.env.CI ? 20000 : 10000);
  page.on('pageerror', (e) => errors.push(e.message));
  await page.route('**/api/agents', (r) => r.fulfill({ json: [{ id: 'claude', installed: true }] }));

  await runner.check('1. question sent while a note rename is in flight goes out under the new path', async () => {
    let releaseMove = null;
    let moveStarted = false;
    await page.route('**/api/notes/move', async (route) => {
      moveStarted = true;
      await new Promise((r) => { releaseMove = r; });
      await route.continue();
    });

    await page.goto(`${baseUrl}/ui/index.html?fresh&nohint&theme=mordant&light=day#human-memory/n/Harbor.md`, { waitUntil: 'load' });
    await page.waitForSelector('textarea.ns-title');
    await nav.clickHead(page, '#ask');
    await page.waitForSelector('.dlg textarea.dl-line');
    await page.locator('.dlg textarea.dl-line').fill('What is here?');

    const title = page.locator('textarea.ns-title');
    await title.click();
    await title.fill('Quay');

    // Click Send while focused in title: blur triggers the delayed rename, then click fires send().
    const beforeCount = askedPayloads.length;
    await page.locator('.dlg .dl-send').click();
    await waitForCondition(() => moveStarted, 'delayed rename request should start');
    await page.waitForTimeout(120);
    assert.equal(askedPayloads.length, beforeCount, 'summon must wait while rename is in flight');

    releaseMove();
    await waitForCondition(() => askedPayloads.length > beforeCount, 'summon should send after rename finishes');
    const sent = askedPayloads.at(-1);
    assert.equal(sent.anchor?.ref, 'note:Quay.md', `expected new path note:Quay.md, got ${JSON.stringify(sent.anchor)}`);
    await page.unroute('**/api/notes/move');
  });

  await runner.check('2. reopened Ask answers on repeated phrase and footnote-spanning passage anchor to their words', async () => {
    const secondIdx = p1.indexOf('the tall lantern', p1.indexOf('the tall lantern') + 1);
    assert.ok(secondIdx > 100, 'fixture should have a second occurrence well below the first');

    await page.goto(`${baseUrl}/ui/index.html?fresh&nohint&theme=mordant&light=day#reader/t-lamps-1`, { waitUntil: 'load' });
    await page.waitForSelector('[data-block="t-lamps-1:1"]');
    await page.evaluate(async () => {
      const { flow } = AX.state.page;
      await flow.setType({ ...flow.type, turned: false });
    });

    // Select the SECOND occurrence of "the tall lantern" and ask about it.
    const beforeCount = askedPayloads.length;
    await page.evaluate(async (from) => {
      const { rangeOf } = await import('/ui/reader/offsets.js');
      const el = document.querySelector('[data-block="t-lamps-1:1"]');
      const r = rangeOf(el, from, from + 'the tall lantern'.length);
      const sel = getSelection();
      sel.removeAllRanges();
      sel.addRange(r);
    }, secondIdx);
    await page.keyboard.press('a');
    await page.waitForSelector('.dlg textarea.dl-line');
    await page.locator('.dlg textarea.dl-line').fill('Why twice?');
    await page.locator('.dlg .dl-send').click();
    await waitForCondition(() => askedPayloads.length > beforeCount, 'repeated-phrase summon should be sent');
    const sent = askedPayloads.at(-1);
    assert.equal(sent.anchor?.start, secondIdx, `anchor.start should be saved (${secondIdx}), got ${sent.anchor?.start}`);
    await page.waitForSelector('.dlg .dl-a .ans-body');
    await page.keyboard.press('Escape');

    // Reload the Reader and check both margin glosses (repeated 2nd occurrence and footnote-spanning s-fn).
    await page.waitForTimeout(150);
    await page.goto('about:blank');
    await page.goto(`${baseUrl}/ui/index.html?fresh&nohint&theme=mordant&light=day#reader/t-lamps-1`, { waitUntil: 'load' });
    await page.waitForSelector('[data-block="t-lamps-1:1"]');
    await page.evaluate(async () => {
      const { flow } = AX.state.page;
      await flow.setType({ ...flow.type, turned: false });
      await new Promise((r) => requestAnimationFrame(() => setTimeout(r, 80)));
    });
    await page.waitForFunction(() => document.querySelectorAll('.margin .gloss').length >= 2);

    const pos = await page.evaluate(async (idx2) => {
      const { rangeOf } = await import('/ui/reader/offsets.js');
      const P = AX.state.page;
      const el = P.blocks.get('t-lamps-1:1').el;
      const bodyTop = P.body.getBoundingClientRect().top;
      const y1 = rangeOf(el, el._text.indexOf('the tall lantern'), el._text.indexOf('the tall lantern') + 1).getClientRects()[0].top;
      const y2 = rangeOf(el, idx2, idx2 + 1).getClientRects()[0].top;
      const fnIdx = el._text.indexOf('came by');
      const yFn = rangeOf(el, fnIdx, fnIdx + 1).getClientRects()[0].top;
      const yHead = el.getBoundingClientRect().top;
      const fnItem = P.items.left.find((it) => it.said === 's-fn');
      const repItem = P.items.left.find((it) => it.said !== 's-fn' && it.quote === 'the tall lantern');
      return {
        y1, y2, yFn, yHead,
        repY: repItem ? repItem._y + bodyTop : null,
        fnY: fnItem ? fnItem._y + bodyTop : null,
      };
    }, secondIdx);

    assert.ok(pos.y2 - pos.y1 > 60, `expected second occurrence well below first (${pos.y1} vs ${pos.y2})`);
    assert.ok(pos.repY !== null && Math.abs(pos.repY - pos.y2) < Math.abs(pos.repY - pos.y1), `repeated phrase gloss anchored to first occurrence: ${JSON.stringify(pos)}`);
    assert.ok(pos.yFn - pos.yHead > 100, `expected footnote line well below head (${pos.yHead} vs ${pos.yFn})`);
    assert.ok(pos.fnY !== null && Math.abs(pos.fnY - pos.yFn) < 40, `footnote gloss anchored to paragraph head: ${JSON.stringify(pos)}`);

    // Reopen the repeated-phrase gloss and verify `.asked` highlights the SECOND occurrence.
    await page.evaluate(() => {
      const P = AX.state.page;
      const repItem = P.items.left.find((it) => it.said !== 's-fn' && it.quote === 'the tall lantern');
      repItem.el.querySelector('.gloss-toggle').click();
    });
    await page.waitForSelector('.dlg');
    const askedTop = await page.evaluate(() => document.querySelector('.asked')?.getBoundingClientRect().top ?? null);
    assert.ok(askedTop !== null && Math.abs(askedTop - pos.y2) < Math.abs(askedTop - pos.y1), `reopened .asked highlighted first occurrence: ${askedTop} vs ${pos.y2}`);
    await page.keyboard.press('Escape');
  });

  await runner.check('3. turned pages with native soft hyphens (data-shy="own") anchor Ask to the visible sheet', async () => {
    await page.goto(`${baseUrl}/ui/index.html?fresh&nohint&theme=mordant&light=day#reader/t-lamps-2`, { waitUntil: 'load' });
    await page.waitForSelector('[data-block="t-lamps-2:1"]');
    await page.evaluate(async () => {
      const { flow } = AX.state.page;
      await flow.setType({ ...flow.type, turned: true });
    });
    await page.waitForFunction(() => AX.state.page?.flow?.place()?.sheets > 1);
    const isOwnShy = await page.evaluate(() => document.querySelector('[data-block="t-lamps-2:1"]')?.dataset.shy === 'own');
    assert.equal(isOwnShy, true, 'chapter 2 block should carry data-shy="own"');

    // Turn to sheet 2 and press A with nothing selected.
    await page.keyboard.press('ArrowRight');
    await page.waitForFunction(() => AX.state.page.flow.place().sheet === 2);
    await page.keyboard.press('a');
    await page.waitForSelector('.dlg textarea.dl-line');

    const markCheck = await page.evaluate(() => {
      const P = AX.state.page;
      const col = P.col.getBoundingClientRect();
      const m = document.querySelector('.asked');
      const r = m?.getBoundingClientRect() || null;
      return { hasMark: Boolean(m), colLeft: col.left, colRight: col.right, markLeft: r?.left ?? null, markRight: r?.right ?? null };
    });
    assert.equal(markCheck.hasMark, true, 'Ask should mark words on sheet 2');
    assert.ok(markCheck.markLeft >= markCheck.colLeft - 2 && markCheck.markRight <= markCheck.colRight + 2, `Ask mark anchored off visible sheet: ${JSON.stringify(markCheck)}`);

    const beforeCount = askedPayloads.length;
    await page.locator('.dlg textarea.dl-line').fill('Which page?');
    await page.locator('.dlg .dl-send').click();
    await waitForCondition(() => askedPayloads.length > beforeCount, 'soft-hyphen summon should send');
    const sent = askedPayloads.at(-1);
    assert.ok(Number.isInteger(sent.anchor?.start) && sent.anchor.start > 0, `expected anchor.start > 0 on sheet 2, got ${JSON.stringify(sent.anchor)}`);
    assert.ok(sent.anchor?.quote && !sent.anchor.quote.includes('\u00AD'), `quote should be readable without soft hyphens: ${JSON.stringify(sent.anchor)}`);
    await page.keyboard.press('Escape');
  });

  await runner.check('4 & 5. book marks: Forget these days with removed marks only, link from 0-mark book, and Undo on restore', async () => {
    const createMark = async (quote, start, end) => {
      const r = await fetch(`${baseUrl}/api/annotations`, {
        method: 'POST',
        headers: { ...headers, 'Content-Type': 'application/json' },
        body: JSON.stringify({ workId: 'w-lamps', textId: 't-lamps-1', target: 't-lamps-1:1', start, end, quote, note: '' }),
      });
      assert.ok(r.ok, `create mark failed: ${r.status}`);
      return (await r.json()).annotation;
    };
    const m1 = await createMark('the tall lantern', 8, 24);
    const m2 = await createMark('burned above', 25, 37);

    // Delete m1 while m2 stays (no day snapshot exists): removed mark lies in .trash/.
    const del1 = await fetch(`${baseUrl}/api/annotations/${m1.id}`, { method: 'DELETE', headers });
    assert.ok(del1.ok);

    await page.goto(`${baseUrl}/ui/index.html?fresh&nohint&theme=mordant&light=day#days/notes/w-lamps.jsonl`, { waitUntil: 'load' });
    await page.waitForSelector('.dy-forget');
    assert.ok((await page.locator('.nothing').textContent()).includes('No earlier days yet'));
    await page.locator('.dy-forget').click();
    await page.locator('.dy-ask button', { hasText: 'Forget them' }).click();
    await page.waitForFunction(() => !document.querySelector('.dy-ask') && !document.querySelector('.dy-forget'));

    const trashAfterForget = fs.readdirSync(path.join(archiveDir, '.trash')).filter((f) => f.includes('notes__w-lamps__') && !f.includes('forgotten__removed.jsonl'));
    assert.equal(trashAfterForget.length, 0, `removed mark copy should be gone from .trash: ${trashAfterForget}`);

    // Now delete the last remaining mark (m2): 0 marks remain, full file moved to .trash/.
    const del2 = await fetch(`${baseUrl}/api/annotations/${m2.id}`, { method: 'DELETE', headers });
    assert.ok(del2.ok);
    const marksFile = path.join(archiveDir, 'notes', 'w-lamps.jsonl');
    assert.equal(fs.existsSync(marksFile), false, 'marks file should be absent after last mark removed');

    // Open Reader on w-lamps (fresh reload so A.annotations reflects the server delete): left-bar and folded Contents both offer "Earlier days".
    await page.goto('about:blank');
    await page.goto(`${baseUrl}/ui/index.html?fresh&nohint&theme=mordant&light=day#reader/t-lamps-1`, { waitUntil: 'load' });
    await page.waitForSelector('[data-block="t-lamps-1:1"]');
    if (await page.evaluate(() => document.documentElement.dataset.railFolded !== 'true')) {
      await page.locator('#rail-here .rh-links a', { hasText: 'Earlier days' }).waitFor({ state: 'visible' });
      await page.keyboard.press('Control+\\');
      await page.waitForFunction(() => document.documentElement.dataset.railFolded === 'true');
    }
    await page.keyboard.press('c');
    await page.waitForSelector('.page-panel:not([hidden])');
    const earlierLink = page.locator('.page-panel .pp-foot a', { hasText: 'Earlier days' });
    await earlierLink.waitFor({ state: 'visible' });
    assert.equal(await page.locator('.page-panel .pp-foot a', { hasText: 'As a page' }).isVisible(), false, '"As a page" stays hidden with 0 marks');

    // Follow "Earlier days", restore the trashed day, and click Undo in the toast.
    await earlierLink.click();
    await page.waitForSelector('.tw-keep');
    await page.locator('.tw-keep').click();
    await waitForCondition(() => fs.existsSync(marksFile), 'Bring back should restore marks file');
    const undoBtn = page.locator('#toast button', { hasText: 'Undo' });
    await undoBtn.waitFor({ state: 'visible' });
    await undoBtn.click();
    await waitForCondition(() => !fs.existsSync(marksFile), 'Undo should remove restored marks file back to trash');

    // Verify 409 guard when a mark is added after restore before trying to undo to absent.
    const hist = await fetch(`${baseUrl}/api/history/page?path=${encodeURIComponent('notes/w-lamps.jsonl')}`, { headers }).then((r) => r.json());
    assert.ok(hist.versions.length > 0);
    const restored = await fetch(`${baseUrl}/api/history/page/restore`, {
      method: 'POST',
      headers: { ...headers, 'Content-Type': 'application/json' },
      body: JSON.stringify({ path: 'notes/w-lamps.jsonl', versionId: hist.versions[0].id, mode: 'replace', expectedCurrentRev: null }),
    }).then((r) => r.json());
    assert.equal(restored.wasAbsent, true);
    await createMark('wet steps', 40, 49);
    const conflict = await fetch(`${baseUrl}/api/history/page/restore`, {
      method: 'POST',
      headers: { ...headers, 'Content-Type': 'application/json' },
      body: JSON.stringify({ path: 'notes/w-lamps.jsonl', versionId: 'absent', mode: 'replace', expectedCurrentRev: restored.newRev }),
    });
    assert.equal(conflict.status, 409, 'absent undo must refuse with 409 after newer edits');
  });

  await runner.check('6. an open template follows an external rename on disk', async () => {
    await page.goto(`${baseUrl}/ui/index.html?fresh&nohint&theme=mordant&light=day#human-memory/templates/note/Fieldcard.md`, { waitUntil: 'load' });
    await page.waitForSelector('textarea.ns-title');
    assert.equal(await page.locator('textarea.ns-title').inputValue(), 'Fieldcard');
    await page.waitForTimeout(150);

    fs.renameSync(path.join(tplDir, 'Fieldcard.md'), path.join(tplDir, 'Ledgercard.md'));
    await page.waitForFunction(
      () => document.querySelector('textarea.ns-title')?.value === 'Ledgercard' && location.hash.includes('Ledgercard.md'),
      { timeout: 10000 },
    );
    assert.equal(await page.locator('textarea.ns-title').getAttribute('placeholder'), 'Ledgercard');
  });

  await runner.check('7. open checkboxes (- [ ]) can be searched in Notes Find and Ctrl+K', async () => {
    await page.goto(`${baseUrl}/ui/index.html?fresh&nohint&theme=mordant&light=day#human-memory`, { waitUntil: 'load' });
    if (!(await page.locator('.nc-find').isVisible().catch(() => false))) {
      const openRail = page.locator('#rail-open');
      if (await openRail.isVisible().catch(() => false)) await openRail.click();
    }
    await page.waitForSelector('.nc-find', { state: 'visible' });
    const find = page.locator('.nc-find');
    await find.fill('- [ ]');
    await page.waitForFunction(() => [...document.querySelectorAll('.nc-hit')].some((el) => el.textContent.includes('Errands')));
    const findNames = await page.locator('.nc-hit .nc-t').allTextContents();
    assert.ok(findNames.includes('Errands'), `Notes Find should include Errands: ${findNames}`);
    assert.ok(!findNames.includes('Done'), `Notes Find should not include Done: ${findNames}`);

    await find.fill('- [ ] salt');
    await page.waitForFunction(() => [...document.querySelectorAll('.nc-hit')].some((el) => el.textContent.includes('Errands')));
    const filtered = await page.locator('.nc-hit .nc-t').allTextContents();
    assert.ok(filtered.includes('Errands') && !filtered.includes('Done'), `Notes Find "- [ ] salt" mismatch: ${filtered}`);
    await find.fill('');

    await page.keyboard.press('Control+k');
    await page.waitForSelector('#finder:not([hidden]) input');
    await page.locator('#finder input').fill('- [ ]');
    await page.waitForFunction(() => [...document.querySelectorAll('#finder .fi-hit')].some((el) => el.textContent.includes('Errands')));
    const searchHits = await page.locator('#finder .fi-hit').allTextContents();
    assert.ok(searchHits.some((t) => t.includes('Errands')), `Ctrl+K should list Errands: ${searchHits}`);
    assert.ok(!searchHits.some((t) => t.includes('Done')), `Ctrl+K should not list Done: ${searchHits}`);
    assert.equal(await page.locator('#finder .fi-hit.new').count(), 0, 'Ctrl+K must not offer "New note" for - [ ]');
  });

  await runner.check('8. the names offered after [[ come from the archive, and a new note only when none has the name', async () => {
    const noteNames = (q) => page.evaluate(async (said) => (await import("/ui/js/mind/link-names.js")).noteNames(said), q);
    const found = await noteNames('Errand');
    assert.ok(found.some((x) => x.insert.includes('Errands')) && !found.some((x) => x.isNew), JSON.stringify(found));
    const none = await noteNames('Nobody has this');
    assert.ok(none[0]?.isNew, JSON.stringify(none));
    await page.route('**/api/notes/list?*', (r) => r.fulfill({ status: 500, contentType: 'application/json', body: '{"error":"no"}' }));
    assert.deepEqual(await noteNames('Errand'), []);
    await page.unroute('**/api/notes/list?*');
  });

  assert.equal(errors.length, 0, `unexpected page errors: ${errors.join('; ')}`);
} finally {
  if (browser) await browser.close().catch(() => {});
  if (srv) await srv.close().catch(() => {});
  if (standIn) await new Promise((r) => standIn.close(r));
  fs.rmSync(archiveDir, { recursive: true, force: true });
}
runner.finish();
