#!/usr/bin/env node
// UI test: Open imported book in Reader, navigate chapters, mark & note passage,
// reload & restart server to confirm persistence, edit & delete note, verify Your notes in books.
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { createSampleEpub, startRealServer, launchBrowser, authenticateContext, createRunner } from './ui-harness.mjs';

const runner = createRunner();
const epubDir = fs.mkdtempSync(path.join(os.tmpdir(), 'alex-reader-'));
const epubPath = path.join(epubDir, 'northern-soundings.epub');
fs.writeFileSync(epubPath, createSampleEpub());

let srv = null;
let browser = null;
const pageErrors = [];

async function selectSubstringInBlock(page, blockSelector, needle) {
  const ok = await page.evaluate(({ sel, needle }) => {
    const blk = document.querySelector(sel);
    if (!blk) return false;
    const walker = document.createTreeWalker(blk, NodeFilter.SHOW_TEXT, {
      acceptNode(n) {
        if (n.parentElement && n.parentElement.closest('.pn, .speaker, .fnref, .fnmark')) return NodeFilter.FILTER_REJECT;
        return NodeFilter.FILTER_ACCEPT;
      },
    });
    let node;
    while ((node = walker.nextNode())) {
      const idx = node.data.indexOf(needle);
      if (idx >= 0) {
        const range = document.createRange();
        range.setStart(node, idx);
        range.setEnd(node, idx + needle.length);
        const s = getSelection();
        s.removeAllRanges();
        s.addRange(range);
        document.dispatchEvent(new Event('selectionchange'));
        return true;
      }
    }
    return false;
  }, { sel: blockSelector, needle });
  if (!ok) throw new Error(`Could not select "${needle}" in ${blockSelector}`);
}

try {
  srv = await startRealServer();
  // Import our sample EPUB via API so we start with a real 2-chapter book
  const importRes = await fetch(`${srv.baseUrl}/api/import`, {
    method: 'POST',
    headers: { ...srv.headers, 'Content-Type': 'application/epub+zip', 'x-filename': 'northern-soundings.epub' },
    body: fs.readFileSync(epubPath),
  });
  if (!importRes.ok) throw new Error('Setup import failed: ' + await importRes.text());
  const imported = await importRes.json();

  browser = await launchBrowser();
  const ctx = await browser.newContext({ viewport: { width: 1280, height: 800 } });
  await authenticateContext(ctx, srv);
  const page = await ctx.newPage();
  page.on('pageerror', e => pageErrors.push(e.message));

  await runner.check('open real book from Library into Reader', async () => {
    await page.goto(`${srv.baseUrl}/ui/index.html?theme=mordant&nohint#library`, { waitUntil: 'load' });
    await page.waitForSelector('.lib-go .primary', { timeout: 6000 });
    await page.locator('.lib-go .primary').click();
    await page.waitForSelector('.page.reader .blk', { timeout: 6000 });
    const text = await page.locator('.page.reader .column').innerText();
    if (!text.includes('mark cut into stone')) throw new Error('Chapter 1 text missing in Reader');
    if (text.includes('undefined')) throw new Error('Literal "undefined" printed in Reader');
  });

  await runner.check('chapter navigation switches to Chapter II and back', async () => {
    await page.waitForSelector('.live-chap-nav', { timeout: 5000 });
    const nextBtn = page.locator('.live-chap-nav').getByRole('button', { name: /Next/i }).or(page.locator('.live-chap-nav a', { hasText: /Next/i }));
    await nextBtn.first().click();
    await page.waitForFunction(() => document.querySelector('.page.reader .column')?.innerText.includes('nautical chart'), { timeout: 6000 });
    const prevBtn = page.locator('.live-chap-nav').getByRole('button', { name: /Prev/i }).or(page.locator('.live-chap-nav a', { hasText: /Prev/i }));
    await prevBtn.first().click();
    await page.waitForFunction(() => document.querySelector('.page.reader .column')?.innerText.includes('mark cut into stone'), { timeout: 6000 });
  });

  await runner.check('select passage and mark it via selection bar', async () => {
    await selectSubstringInBlock(page, '.column p.blk', 'mark cut into stone');
    await page.waitForSelector('.selbar:not([hidden])', { timeout: 4000 });
    await page.locator('.selbar button', { hasText: /Mark/i }).click();
    await page.waitForSelector('mark.hl', { timeout: 6000 });
    const hlText = await page.locator('mark.hl').first().innerText();
    if (!hlText.includes('mark cut into stone')) throw new Error('Unexpected highlight text: ' + hlText);
  });

  await runner.check('select passage and write a note via N key composer', async () => {
    await page.waitForFunction(() => performance.now() > 800);
    await selectSubstringInBlock(page, '.column p.blk:nth-of-type(2)', 'measuring twice across the grey channel');
    await page.keyboard.press('n');
    await page.waitForSelector('.note.writing textarea.note-input', { timeout: 5000 });
    await page.locator('.note.writing textarea.note-input').fill('Compare this with the Admiralty datum notes.');
    await page.locator('.note.writing textarea.note-input').press('Enter');
    await page.waitForSelector('.margin.right .note:not(.writing) .nt', { timeout: 6000 });
    const noteTxt = await page.locator('.margin.right .note:not(.writing) .nt').first().innerText();
    if (!noteTxt.includes('Admiralty datum notes')) throw new Error('Note text not rendered: ' + noteTxt);
  });

  await runner.check('mark and note persist after full page reload', async () => {
    await page.reload({ waitUntil: 'load' });
    await page.waitForSelector('.margin.right .note .nt', { timeout: 6000 });
    const noteTxt = await page.locator('.margin.right .note .nt').first().innerText();
    if (!noteTxt.includes('Admiralty datum notes')) throw new Error('Note missing after reload');
    const hlCount = await page.locator('mark.hl').count();
    if (hlCount < 2) throw new Error(`Expected >=2 highlights after reload, got ${hlCount}`);
  });

  await runner.check('note persists after full server restart', async () => {
    srv = await srv.restart();
    await authenticateContext(ctx, srv);
    await page.reload({ waitUntil: 'load' });
    await page.waitForSelector('.margin.right .note .nt', { timeout: 6000 });
    const noteTxt = await page.locator('.margin.right .note .nt').first().innerText();
    if (!noteTxt.includes('Admiralty datum notes')) throw new Error('Note missing after server restart');
  });

  await runner.check('note appears in Your memory -> Your notes in books', async () => {
    await page.goto(`${srv.baseUrl}/ui/index.html?theme=mordant&nohint#human-memory/notes`, { waitUntil: 'load' });
    await page.waitForSelector('.hn', { timeout: 6000 });
    const txt = await page.locator('.mem-pane').innerText();
    if (!txt.includes('Admiralty datum notes') || !txt.includes('Northern Soundings')) {
      throw new Error('Your notes in books missing saved note: ' + txt.slice(0, 200));
    }
  });

  await runner.check('edit note in Reader persists across reload', async () => {
    await page.goto(`${srv.baseUrl}/ui/index.html?theme=mordant&nohint#reader/${imported.texts[0]}`, { waitUntil: 'load' });
    await page.waitForSelector('.margin.right .note', { timeout: 6000 });
    const noteCard = page.locator('.margin.right .note').first();
    await noteCard.hover();
    await noteCard.getByRole('button', { name: /Edit/i }).click();
    const ta = page.locator('.margin.right .note textarea.note-input').first();
    await ta.fill('Updated: compare with the 1857 soundings ledger.');
    await ta.press('Enter');
    await page.waitForFunction(() => document.querySelector('.margin.right .note .nt')?.innerText.includes('1857 soundings ledger'), { timeout: 6000 });
    await page.reload({ waitUntil: 'load' });
    await page.waitForSelector('.margin.right .note .nt', { timeout: 6000 });
    const updated = await page.locator('.margin.right .note .nt').first().innerText();
    if (!updated.includes('1857 soundings ledger')) throw new Error('Edited note did not persist: ' + updated);
  });

  await runner.check('delete note removes it across reload', async () => {
    const noteCard = page.locator('.margin.right .note').first();
    await noteCard.hover();
    await noteCard.getByRole('button', { name: /Delete/i }).click();
    await page.waitForFunction(() => document.querySelectorAll('.margin.right .note').length === 0, { timeout: 6000 });
    await page.reload({ waitUntil: 'load' });
    await page.waitForSelector('.page.reader .blk', { timeout: 6000 });
    const remaining = await page.locator('.margin.right .note').count();
    if (remaining !== 0) throw new Error(`Expected 0 notes after delete+reload, got ${remaining}`);
  });

  await runner.check('zero uncaught page errors', async () => {
    if (pageErrors.length) throw new Error(pageErrors.join(' | '));
  });

  await ctx.close();
} finally {
  if (browser) await browser.close();
  if (srv) await srv.stop(true);
  fs.rmSync(epubDir, { recursive: true, force: true });
}

process.exit(runner.finish() ? 1 : 0);
