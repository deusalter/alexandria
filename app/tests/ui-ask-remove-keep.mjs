#!/usr/bin/env node
// UI test: removing Ask and Explain answers with one Step back, and keeping an Ask answer as a note.
import { createServer } from 'node:http';
import path from 'node:path';
import { getConversation, handleSummon, withMemory } from '../server/agents.mjs';
import { hearAnswer, stopAnswer } from '../server/agents/going-on.mjs';
import { createSampleEpub, startRealServer, launchBrowser, authenticateContext, createRunner } from './ui-harness.mjs';

const runner = createRunner();
const errors = [];
let srv = null, browser = null, agents = null;
const must = (ok, what) => { if (!ok) throw new Error(what); };

let next = { text: 'A concise answer about the passage.' };
let onSummonDone = null;
const standin = async ({ prompt, onDelta, signal }) => {
  if (prompt.includes('Compare their two answers')) return JSON.stringify({ crux: null });
  if (next.wait) await next.wait;
  if (next.fail) throw new Error(next.fail);
  onDelta(next.text || 'An answer.');
  if (next.hold) {
    await new Promise((done) => signal.addEventListener('abort', done, { once: true }));
  }
};

const startStandin = () => new Promise((resolve) => {
  agents = createServer((req, res) => {
    res.setHeader('Access-Control-Allow-Origin', '*').setHeader('Access-Control-Allow-Headers', '*');
    if (req.method === 'OPTIONS') return res.writeHead(204).end();
    const [, name, stops] = /\/api\/answers\/([\w-]+)(\/stop)?$/.exec(req.url) || [];
    if (stops) return res.writeHead(200, { 'Content-Type': 'application/json' }).end(JSON.stringify(stopAnswer(srv.archiveDir, name)));
    if (name) return hearAnswer(srv.archiveDir, name, res) || res.writeHead(404, { 'Content-Type': 'application/json' }).end('{"error":"not running"}');
    if (req.method === 'GET') {
      return getConversation(srv.archiveDir, path.basename(req.url)).then(c => withMemory(srv.archiveDir, c)).then(conversation =>
        res.writeHead(conversation ? 200 : 404, { 'Content-Type': 'application/json' }).end(JSON.stringify({ conversation })),
      );
    }
    let raw = '';
    req.on('data', c => (raw += c));
    req.on('end', () => {
      Promise.resolve(handleSummon(req, res, srv.archiveDir, JSON.parse(raw), { runner: standin })).finally(() => {
        const cb = onSummonDone;
        onSummonDone = null;
        cb?.();
      });
    });
  }).listen(0, '127.0.0.1', () => resolve(agents.address().port));
});

try {
  const port = await startStandin();
  srv = await startRealServer();
  const imp = await fetch(`${srv.baseUrl}/api/import`, {
    method: 'POST',
    headers: { ...srv.headers, 'Content-Type': 'application/epub+zip', 'x-filename': 'one.epub' },
    body: createSampleEpub(),
  });
  must(imp.ok, 'import sample epub');
  await fetch(`${srv.baseUrl}/api/state`, {
    method: 'PATCH',
    headers: { ...srv.headers, 'Content-Type': 'application/json' },
    body: JSON.stringify({ type: { turned: false, size: 18 }, takenAgents: ['claude'], lastAgent: 'claude' }),
  });

  browser = await launchBrowser();
  const ctx = await browser.newContext({ viewport: { width: 1280, height: 800 }, reducedMotion: 'reduce', bypassCSP: true });
  await authenticateContext(ctx, srv);
  await ctx.addInitScript((p) => {
    const real = window.fetch;
    window.fetch = (url, o) => {
      const u = String(url);
      const [, kept] = ((!o?.method || o.method === 'GET') && /(\/api\/conversations\/s-\d+)$/.exec(u)) || /(\/api\/answers\/(?!left$).+)$/.exec(u) || [];
      return real(kept ? `http://127.0.0.1:${p}${kept}` : u.endsWith('/api/summon') ? `http://127.0.0.1:${p}/` : url, o);
    };
  }, port);

  const page = await ctx.newPage();
  page.setDefaultTimeout(process.env.CI ? 20000 : 10000);
  page.on('pageerror', e => errors.push(e.message));
  await page.route('**/api/agents', r => r.fulfill({ json: [{ id: 'claude', installed: true }] }));

  await page.goto(`${srv.baseUrl}/ui/index.html?fresh&nohint&theme=mordant#library`);
  await page.waitForFunction(() => window.ALEXANDRIA?.texts?.length > 0);
  const textId = await page.evaluate(() => window.ALEXANDRIA.texts[0].id);

  await page.goto(`${srv.baseUrl}/ui/index.html?nohint&theme=mordant#reader/${textId}`);
  await page.waitForSelector('.book .column [data-block]');

  await runner.check('Ask answer can be kept as a note, removed, and restored with one Step back', async () => {
    await page.keyboard.press('a');
    await page.waitForSelector('.dl-line');
    next = { text: 'The opening scene establishes the narrator’s quiet resolve.' };
    await page.locator('.dl-line').fill('What does this opening establish?');
    await page.locator('.dl-line').press('Enter');
    await page.waitForSelector('.dl-keep');

    const beforeNotes = (await (await fetch(`${srv.baseUrl}/api/notes/list`, { headers: srv.headers })).json()).total;
    await page.locator('.dl-keep').click();
    await page.waitForFunction(() => document.querySelector('.dl-keep')?.textContent?.trim() === 'Kept');
    const afterNotes = (await (await fetch(`${srv.baseUrl}/api/notes/list`, { headers: srv.headers })).json()).total;
    must(afterNotes === beforeNotes + 1, `expected standalone notes ${beforeNotes + 1}, got ${afterNotes}`);

    await page.locator('.dl-remove').click();
    await page.waitForSelector('#toast:not([hidden]) button');
    must(await page.locator('.margin .gloss').count() === 0, 'gloss should be gone from margin after Remove');

    await page.locator('#toast button', { hasText: 'Step back' }).click();
    await page.waitForFunction(() => document.querySelectorAll('.margin .gloss').length === 1);
  });

  await runner.check('Follow-up re-enables Keep as note, updates the single note without touching user edits, survives reopen, and recreates if deleted', async () => {
    const listNotes = async () => (await fetch(`${srv.baseUrl}/api/notes/list`, { headers: srv.headers })).json();
    const readNote = async (p) => (await fetch(`${srv.baseUrl}/api/notes/file?path=${encodeURIComponent(p)}`, { headers: srv.headers })).json();
    const writeNote = async (p, content, expectedRev) => (await fetch(`${srv.baseUrl}/api/notes/file`, {
      method: 'PUT',
      headers: { ...srv.headers, 'Content-Type': 'application/json' },
      body: JSON.stringify({ path: p, content, expectedRev }),
    })).json();

    // Reopen the kept conversation from Check 1 -> must still show Kept (no duplicate "(2)" note).
    await page.locator('.margin .gloss').first().click();
    await page.waitForSelector('.dl-keep');
    await page.waitForFunction(() => {
      const b = document.querySelector('.dl-keep');
      return b && b.textContent.trim() === 'Kept' && b.disabled;
    });

    const initialList = await listNotes();
    const notePath = initialList.notes[0].path;
    const initialCount = initialList.total;

    // Ask follow-up Q2 -> Keep as note must become enabled again.
    next = { text: 'The basalt ledges frame the stillness before the tide turns.' };
    await page.locator('.dl-line').fill('What role do the basalt ledges play?');
    await page.locator('.dl-line').press('Enter');
    await page.waitForFunction(() => (document.querySelector('.dlg .dl-said')?.textContent || '').includes('basalt ledges frame'));
    await page.waitForFunction(() => {
      const b = document.querySelector('.dl-keep');
      return b && b.textContent.trim() === 'Keep as note' && !b.disabled;
    });

    // Person writes a remark right behind the signature line, a line under it, and text at top and bottom before keeping again.
    const beforeEdit = (await readNote(notePath)).note;
    const withPersonWords = `My opening reflection.\n\n${beforeEdit.content.replace('— Claude Code', '— Claude Code — I doubt this.\nMy own line right under it.')}\n\nMy closing reflection.\n`;
    await writeNote(notePath, withPersonWords, beforeEdit.rev);

    // Keep again -> adds Q2+A2 at the very END of the SAME note, never splitting the signature line or moving user remarks.
    await page.locator('.dl-keep').click();
    await page.waitForFunction(() => {
      const b = document.querySelector('.dl-keep');
      return b && b.textContent.trim() === 'Kept' && b.disabled;
    });
    const afterFollowUpList = await listNotes();
    must(afterFollowUpList.total === initialCount, `Must remain one note (got ${afterFollowUpList.total} vs ${initialCount})`);
    const afterFollowUp = (await readNote(notePath)).note;
    must(afterFollowUp.content.includes('My opening reflection.'), 'Person opening text must remain intact');
    must(afterFollowUp.content.includes('— Claude Code — I doubt this.\nMy own line right under it.'), 'Remark behind signature line and line under it must stay intact on the earlier answer');
    must(afterFollowUp.content.includes('My closing reflection.'), 'Person closing text must remain intact');
    must(afterFollowUp.content.includes('What role do the basalt ledges play?') && afterFollowUp.content.includes('basalt ledges frame'), 'Follow-up exchange must be added to the same note');
    const idxClosing = afterFollowUp.content.indexOf('My closing reflection.');
    const idx2 = afterFollowUp.content.indexOf('What role do the basalt ledges play?');
    must(idxClosing >= 0 && idx2 > idxClosing, 'Newer exchange must always be added at the very end of the note');

    // Close and reopen -> still says Kept, never offers a duplicate "(2)" note.
    await page.keyboard.press('Escape');
    await page.waitForSelector('.dlg', { state: 'detached' });
    await page.locator('.margin .gloss').first().click();
    await page.waitForSelector('.dl-keep');
    await page.waitForFunction(() => {
      const b = document.querySelector('.dl-keep');
      return b && b.textContent.trim() === 'Kept' && b.disabled;
    });

    // Ask follow-up Q3, and simulate the person editing Q2's text in the note -> Q3+A3 appends at end without touching edits.
    next = { text: 'The brass tripod anchors the surveyor’s horizon.' };
    await page.locator('.dl-line').fill('Why mention the brass tripod?');
    await page.locator('.dl-line').press('Enter');
    await page.waitForFunction(() => (document.querySelector('.dlg .dl-said')?.textContent || '').includes('brass tripod anchors'));
    await page.waitForFunction(() => {
      const b = document.querySelector('.dl-keep');
      return b && b.textContent.trim() === 'Keep as note' && !b.disabled;
    });
    const editedContent = afterFollowUp.content.replace('basalt ledges frame', 'edited basalt note');
    await writeNote(notePath, editedContent, afterFollowUp.rev);

    await page.locator('.dl-keep').click();
    await page.waitForFunction(() => {
      const b = document.querySelector('.dl-keep');
      return b && b.textContent.trim() === 'Kept' && b.disabled;
    });
    const afterEditedAppend = (await readNote(notePath)).note;
    must(afterEditedAppend.content.includes('edited basalt note'), 'Person edits to older exchange must never be overwritten');
    must(afterEditedAppend.content.indexOf('edited basalt note') < afterEditedAppend.content.indexOf('Why mention the brass tripod?'), 'Newer exchange appends at the very end after prior content');

    // Delete Conv 1's note, then let a second conversation take the freed filename -> Conv 1 must NOT append into Conv 2's note.
    const delRes = await fetch(`${srv.baseUrl}/api/notes/file?path=${encodeURIComponent(notePath)}`, {
      method: 'DELETE',
      headers: srv.headers,
    });
    must(delRes.ok, 'delete note should succeed');
    await page.keyboard.press('Escape');
    await page.waitForSelector('.dlg', { state: 'detached' });

    // Start Conv 2 on a DIFFERENT passage with the EXACT SAME first question as Conv 1, and keep it so it claims the freed path.
    await page.evaluate(() => {
      const blocks = document.querySelectorAll('.book .column [data-block]');
      const b = blocks[1] || blocks[0];
      const w = document.createTreeWalker(b, NodeFilter.SHOW_TEXT);
      let n = null;
      while (w.nextNode()) {
        if (!w.currentNode.parentElement?.closest('.pn') && w.currentNode.nodeValue.trim().length > 10) { n = w.currentNode; break; }
      }
      const r = document.createRange();
      r.setStart(n, 0);
      r.setEnd(n, Math.min(20, n.length));
      const s = getSelection();
      s.removeAllRanges();
      s.addRange(r);
    });
    await page.keyboard.press('a');
    await page.waitForSelector('.dl-line');
    next = { text: 'A completely separate answer about the second passage so the opening letters differ from the first conversation.' };
    await page.locator('.dl-line').fill('What does this opening establish?');
    await page.locator('.dl-line').press('Enter');
    await page.waitForFunction(() => (document.querySelector('.dlg .dl-said')?.textContent || '').includes('completely separate answer'));
    await page.locator('.dl-keep').click();
    await page.waitForFunction(() => {
      const b = document.querySelector('.dl-keep');
      return b && b.textContent.trim() === 'Kept' && b.disabled;
    });
    const conv2Before = (await readNote(notePath)).note;
    must(
      conv2Before.content.includes('What does this opening establish?')
        && conv2Before.content.includes('completely separate answer'),
      'Second conversation with the same question should have claimed the freed note path',
    );
    await page.keyboard.press('Escape');
    await page.waitForSelector('.dlg', { state: 'detached' });

    // Reopen Conv 1 from the margin: must NOT say Kept even though the freed path holds a note with the same first question.
    const conv1Gloss = page.locator('.margin .gloss').filter({ hasNotText: 'completely separate answer' }).first();
    await conv1Gloss.click();
    await page.waitForSelector('.dl-keep');
    await page.waitForFunction(() => {
      const b = document.querySelector('.dl-keep');
      return b && b.textContent.trim() === 'Keep as note' && !b.disabled;
    });
    // Ask follow-up Q4 in Conv 1 and keep -> must leave Conv 2's note untouched and create a new note with all Conv 1 exchanges.
    next = { text: 'The beacon marks the channel.' };
    await page.locator('.dl-line').fill('What does the beacon mark?');
    await page.locator('.dl-line').press('Enter');
    await page.waitForFunction(() => (document.querySelector('.dlg .dl-said')?.textContent || '').includes('beacon marks the channel'));
    await page.locator('.dl-keep').click();
    await page.waitForFunction(() => {
      const b = document.querySelector('.dl-keep');
      return b && b.textContent.trim() === 'Kept' && b.disabled;
    });
    const conv2After = (await readNote(notePath)).note;
    must(conv2After.content === conv2Before.content, `Conv 2 note must stay untouched when Conv 1 keeps after same-question path reuse: ${conv2After.content}`);
    const afterReuseList = await listNotes();
    must(afterReuseList.total === initialCount + 1, `Expected two separate notes (${initialCount + 1}), got ${afterReuseList.total}`);
    const conv1NewNoteInfo = afterReuseList.notes.find((n) => n.path !== notePath);
    must(conv1NewNoteInfo, 'Missing newly created note for Conv 1');
    const conv1New = (await readNote(conv1NewNoteInfo.path)).note;
    must(
      conv1New.content.includes('What does this opening establish?')
        && conv1New.content.includes('quiet resolve.')
        && conv1New.content.includes('What role do the basalt ledges play?')
        && conv1New.content.includes('Why mention the brass tripod?')
        && conv1New.content.includes('What does the beacon mark?')
        && !conv1New.content.includes('completely separate answer'),
      'Conv 1 new note must contain every finished exchange of Conv 1 and nothing from Conv 2',
    );
    await page.keyboard.press('Escape');
    await page.waitForSelector('.dlg', { state: 'detached' });
  });

  await runner.check('Quick Ask matching a longer conversation offers Open conversation instead of Remove', async () => {
    // Select the first paragraph words matching the multi-turn Ask conversation from Check 1+2.
    await page.evaluate(() => {
      const b = document.querySelector('.book .column [data-block]');
      const w = document.createTreeWalker(b, NodeFilter.SHOW_TEXT);
      const n = w.nextNode();
      const r = document.createRange();
      r.setStart(n, 0);
      r.setEnd(n, Math.min(24, n.length));
      const s = getSelection();
      s.removeAllRanges();
      s.addRange(r);
    });
    await page.keyboard.press('a');
    await page.waitForSelector('.dl-line');
    next = { text: 'First quick-match answer.' };
    await page.locator('.dl-line').fill('Multi-turn anchor question?');
    await page.locator('.dl-line').press('Enter');
    await page.waitForFunction(() => (document.querySelector('.dlg .dl-said')?.textContent || '').includes('First quick-match answer.') && document.querySelector('.dl-form') && !document.querySelector('.dl-form').hidden);
    next = { text: 'Second hidden follow-up answer.' };
    await page.locator('.dl-line').fill('Hidden follow-up question?');
    await page.locator('.dl-line').press('Enter');
    await page.waitForFunction(() => (document.querySelector('.dlg .dl-said')?.textContent || '').includes('Second hidden follow-up answer.') && document.querySelector('.dl-form') && !document.querySelector('.dl-form').hidden);
    await page.keyboard.press('Escape');
    await page.waitForSelector('.dlg', { state: 'detached' });

    // Re-select the same 24 chars and ask the first question via Quick Ask.
    await page.evaluate(() => {
      const b = document.querySelector('.book .column [data-block]');
      const w = document.createTreeWalker(b, NodeFilter.SHOW_TEXT);
      const n = w.nextNode();
      const r = document.createRange();
      r.setStart(n, 0);
      r.setEnd(n, Math.min(24, n.length));
      const s = getSelection();
      s.removeAllRanges();
      s.addRange(r);
    });
    await page.keyboard.press('Shift+A');
    await page.waitForSelector('.qk-leaf .qk-line:focus');
    await page.locator('.qk-leaf .qk-line').fill('Multi-turn anchor question?');
    await page.locator('.qk-leaf .qk-line').press('Enter');
    await page.waitForSelector('.qk-leaf .qk-open-thread');
    must(await page.locator('.qk-leaf .qk-remove').count() === 0, 'Quick Ask on a longer conversation must not offer Remove');

    // Clicking Open conversation opens the whole Ask thread with both exchanges intact.
    await page.locator('.qk-leaf .qk-open-thread').click();
    await page.waitForSelector('.qk-leaf', { state: 'detached' });
    await page.waitForSelector('.dlg');
    await page.waitForFunction(() => (document.querySelector('.dlg .dl-said')?.textContent || '').includes('Hidden follow-up question?'));
    await page.keyboard.press('Escape');
    await page.waitForSelector('.dlg', { state: 'detached' });
  });

  await runner.check('Proof night keeps Open out, Keep as note, and Remove on one line above the foot at 1280x800 and 1920x1080 (size 20)', async () => {
    for (const cfg of [{ w: 1280, h: 800, size: 18 }, { w: 1920, h: 1080, size: 20 }]) {
      const pctx = await browser.newContext({ viewport: { width: cfg.w, height: cfg.h }, reducedMotion: 'reduce', bypassCSP: true });
      await authenticateContext(pctx, srv);
      const pp = await pctx.newPage();
      pp.on('pageerror', e => errors.push(e.message));
      await pp.route('**/api/agents', r => r.fulfill({ json: [{ id: 'claude', installed: true }] }));
      await pp.goto(`${srv.baseUrl}/ui/index.html?theme=proof&light=night&nohint#reader/${textId}`, { waitUntil: 'load' });
      await pp.waitForSelector('.book .column [data-block]');
      await pp.evaluate(async (sz) => {
        const { store } = await import('/ui/js/store.js');
        store.set('read.size', sz, { immediate: true });
      }, cfg.size);
      await pp.reload({ waitUntil: 'load' });
      await pp.waitForSelector('.book .column [data-block]');
      if (await pp.locator('.book.turned').count()) {
        await pp.click('.read-foot button:text-is("Pages")');
        await pp.waitForSelector('.book.scrolled .blk');
      }
      await pp.waitForSelector('.margin.left .gloss');
      await pp.locator('.margin.left .gloss').first().click();
      await pp.waitForSelector('.dlg .dl-remove');
      await pp.evaluate(() => document.fonts?.ready);
      const geo = await pp.evaluate(() => {
        const box = sel => {
          const el = document.querySelector(sel);
          if (!el) return null;
          const r = el.getBoundingClientRect();
          return { top: Math.round(r.top), bottom: Math.round(r.bottom) };
        };
        return { open: box('.dlg .dl-open'), keep: box('.dlg .dl-keep'), remove: box('.dlg .dl-remove'), errand: box('.dlg .dl-errand'), foot: box('.read-foot') };
      });
      must(geo.open && geo.keep && geo.remove, `Proof ${cfg.w}x${cfg.h}: expected Open out, Keep as note, Remove (${JSON.stringify(geo)})`);
      must(Math.abs(geo.keep.top - geo.open.top) <= 2 && Math.abs(geo.remove.top - geo.open.top) <= 2, `Proof ${cfg.w}x${cfg.h}: Remove must share one line with Open out and Keep as note (${JSON.stringify(geo)})`);
      if (geo.errand && geo.foot) {
        must(geo.errand.bottom <= geo.foot.top - 4, `Proof ${cfg.w}x${cfg.h}: errand must stay clear above foot (${JSON.stringify(geo)})`);
      }
      await pctx.close();
    }
  });

  await runner.check('Explain can be removed and restored with one Step back', async () => {
    // Select first paragraph text and press E
    await page.evaluate(() => {
      const b = document.querySelector('.book .column [data-block]');
      const w = document.createTreeWalker(b, NodeFilter.SHOW_TEXT);
      const n = w.nextNode();
      const r = document.createRange();
      r.setStart(n, 0);
      r.setEnd(n, Math.min(20, n.length));
      const s = getSelection();
      s.removeAllRanges();
      s.addRange(r);
    });
    next = { text: 'A brief explanation of the opening phrase.' };
    await page.keyboard.press('e');
    await page.waitForSelector('.ex-remove');

    await page.locator('.ex-remove').click();
    await page.waitForSelector('#toast:not([hidden]) button');
    must(await page.locator('.margin .ex-sign').count() === 0, 'ex-sign should be gone after Remove');

    await page.locator('#toast button', { hasText: 'Step back' }).click();
    await page.waitForFunction(() => document.querySelectorAll('.margin .ex-sign').length === 1);
  });

  await runner.check('failed Ask conversation shows Try again first and can be removed', async () => {
    await page.keyboard.press('a');
    await page.waitForSelector('.dl-line');
    next = { fail: 'Connection dropped.' };
    await page.locator('.dl-line').fill('Will this fail?');
    await page.locator('.dl-line').press('Enter');
    await page.waitForSelector('.dl-failed');
    await page.waitForSelector('.dl-remove');
    const order = await page.evaluate(() => {
      const again = document.querySelector('.dl-again button');
      const rem = document.querySelector('.dl-remove');
      return {
        againText: again?.textContent?.trim(),
        tryFirst: Boolean(again && rem && (again.compareDocumentPosition(rem) & Node.DOCUMENT_POSITION_FOLLOWING)),
      };
    });
    must(order.againText === 'Try again' && order.tryFirst, `Failed Ask must show Try again before Remove: ${JSON.stringify(order)}`);
    await page.locator('.dl-remove').click();
    await page.waitForSelector('#toast:not([hidden]) button');
    must(await page.locator('.dlg').count() === 0, 'failed Ask dialogue should close on Remove');
  });

  await runner.check('stopped Ask conversation can be removed', async () => {
    await page.keyboard.press('a');
    await page.waitForSelector('.dl-line');
    const doneStop = new Promise((r) => { onSummonDone = r; });
    next = { text: 'Partial stopped reply.', hold: true };
    await page.locator('.dl-line').fill('Stop mid-stream?');
    await page.locator('.dl-line').press('Enter');
    await page.waitForFunction(() => (document.querySelector('.dlg .ans-body')?.textContent || '').includes('Partial stopped reply.'));
    await page.locator('.dl-foot button:text-is("Stop")').click();
    await doneStop;
    await page.waitForSelector('.dl-remove');
    await page.locator('.dl-remove').click();
    await page.waitForSelector('.dlg', { state: 'detached' });
    await page.waitForSelector('#toast:not([hidden]) button');
  });

  await runner.check('Quick Ask Keep -> Remove -> Step back restores gloss, and failed Quick Ask shows Try again first then Remove', async () => {
    await page.evaluate(() => {
      const b = document.querySelectorAll('.book .column [data-block]')[1] || document.querySelector('.book .column [data-block]');
      const w = document.createTreeWalker(b, NodeFilter.SHOW_TEXT);
      let n = null;
      while (w.nextNode()) {
        if (!w.currentNode.parentElement?.closest('.pn') && w.currentNode.nodeValue.trim().length > 10) { n = w.currentNode; break; }
      }
      const r = document.createRange();
      r.setStart(n, 0);
      r.setEnd(n, Math.min(24, n.length));
      const s = getSelection();
      s.removeAllRanges();
      s.addRange(r);
    });
    next = { text: 'A quick margin answer.' };
    await page.keyboard.press('Shift+A');
    await page.waitForSelector('.qk-leaf .qk-line:focus');
    await page.locator('.qk-leaf .qk-line').fill('Quick meaning?');
    await page.locator('.qk-leaf .qk-line').press('Enter');
    await page.waitForSelector('.qk-leaf .qk-keep');
    const glossesBefore = await page.locator('.margin .gloss').count();
    await page.locator('.qk-leaf .qk-keep').click();
    await page.waitForFunction(() => document.querySelector('.qk-leaf .qk-keep')?.textContent?.trim() === 'Kept');
    await page.waitForFunction((n) => document.querySelectorAll('.margin .gloss').length === n + 1, glossesBefore);

    await page.locator('.qk-leaf .qk-remove').click();
    await page.waitForSelector('.qk-leaf', { state: 'detached' });
    await page.waitForSelector('#toast:not([hidden]) button');
    const afterRemove = await page.evaluate(() => [...document.querySelectorAll('.margin .gloss')].map(e => ({ cls: e.className, text: e.textContent.slice(0, 60) })));
    must(afterRemove.length === glossesBefore, `Quick Ask gloss should be gone after Remove (before=${glossesBefore}, after=${JSON.stringify(afterRemove)})`);

    await page.locator('#toast button', { hasText: 'Step back' }).click();
    await page.waitForFunction((n) => document.querySelectorAll('.margin .gloss').length === n + 1, glossesBefore);

    // Failed Quick Ask: Try again is first, followed by Remove.
    next = { fail: 'Quick network drop.' };
    await page.keyboard.press('Shift+A');
    await page.waitForSelector('.qk-leaf .qk-line:focus');
    await page.locator('.qk-leaf .qk-line').fill('Will quick fail?');
    await page.locator('.qk-leaf .qk-line').press('Enter');
    await page.waitForSelector('.qk-leaf .qk-retry .qk-remove');
    const qkBtns = await page.locator('.qk-leaf .qk-retry button').allTextContents();
    must(qkBtns[0] === 'Try again' && qkBtns.includes('Remove'), `Failed Quick Ask must put Try again first and offer Remove: ${JSON.stringify(qkBtns)}`);
    await page.locator('.qk-leaf .qk-retry .qk-remove').click();
    await page.waitForSelector('.qk-leaf', { state: 'detached' });
  });

  await runner.check('failed Explain shows Try again first and can be removed', async () => {
    await page.evaluate(() => {
      const b = document.querySelectorAll('.book .column [data-block]')[2] || document.querySelector('.book .column [data-block]');
      const w = document.createTreeWalker(b, NodeFilter.SHOW_TEXT);
      let n = null;
      while (w.nextNode()) {
        if (!w.currentNode.parentElement?.closest('.pn') && w.currentNode.nodeValue.trim().length > 10) { n = w.currentNode; break; }
      }
      const r = document.createRange();
      r.setStart(n, 0);
      r.setEnd(n, Math.min(20, n.length));
      const s = getSelection();
      s.removeAllRanges();
      s.addRange(r);
      document.querySelector('.book .column')?.focus();
    });
    next = { fail: 'Explain dropped.' };
    await page.keyboard.press('e');
    await page.waitForSelector(':is(.ex-card, .ex-leaf) .ex-retry');
    await page.waitForSelector(':is(.ex-card, .ex-leaf) .ex-remove');
    const exOrder = await page.evaluate(() => {
      const retry = document.querySelector(':is(.ex-card, .ex-leaf) .ex-retry');
      const rem = document.querySelector(':is(.ex-card, .ex-leaf) .ex-remove');
      return {
        retryText: retry?.textContent?.trim(),
        tryFirst: Boolean(retry && rem && (retry.compareDocumentPosition(rem) & Node.DOCUMENT_POSITION_FOLLOWING)),
      };
    });
    must(exOrder.retryText === 'Try again' && exOrder.tryFirst, `Failed Explain must put Try again before Remove: ${JSON.stringify(exOrder)}`);
    await page.locator(':is(.ex-card, .ex-leaf) .ex-remove').click();
    await page.waitForSelector(':is(.ex-card, .ex-leaf)', { state: 'detached' });
  });

  must(errors.length === 0, 'page errors: ' + errors.join('; '));
  await ctx.close();
} finally {
  if (browser) await browser.close().catch(() => {});
  if (srv) await srv.stop?.().catch(() => {});
  if (agents) await new Promise(r => agents.close(r));
}

runner.finish();
