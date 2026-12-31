#!/usr/bin/env node
// UI test: Reader margin notes & explanation polish (Draft B):
// 1. Wheel over an open long margin note in .at-leaf scrolls it instead of turning the page and closing it (#1923).
// 2. Moving pointer from a margin note down onto the next shifted note does not slide the next note back up (#1909).
// 3. Pressing A from an open explanation in scrolled reading asks about the explained sentence, not the top of view (#1667).
// 4. Clicking × on an explanation leaf that stepped aside for a note closes it on the first press (#1870).
// 5. Pressing Enter on a folded saved agent note then Escape returns keyboard focus to that folded note (#2002).
import { createServer } from 'node:http';
import path from 'node:path';
import { getConversation, handleSummon, withMemory } from '../server/agents.mjs';
import { hearAnswer, stopAnswer } from '../server/agents/going-on.mjs';
import { openReader, ok, equal, select, keepsNothing } from './helpers/reader.mjs';

const t = await openReader(['w-moby-dick']);
const { check } = t.runner;
const M1 = '#reader/t-moby-dick-1';

// Lightweight stand-in agent server (never invokes any real CLI).
let agentsSrv = null;
const standIn = async ({ prompt, onDelta }) => {
  if (prompt.includes('Compare their two answers')) return JSON.stringify({ crux: null });
  const reply = 'This passage introduces the narrator and his quiet urge to go to sea before winter settles over the wharf.';
  onDelta?.(reply);
  return { text: reply, model: 'stand-in' };
};
const agentPort = await new Promise((resolve) => {
  agentsSrv = createServer((req, res) => {
    res.setHeader('Access-Control-Allow-Origin', '*').setHeader('Access-Control-Allow-Headers', '*');
    if (req.method === 'OPTIONS') return res.writeHead(204).end();
    const [, name, stops] = /\/api\/answers\/([\w-]+)(\/stop)?$/.exec(req.url) || [];
    if (stops) return res.writeHead(200, { 'Content-Type': 'application/json' }).end(JSON.stringify(stopAnswer(t.dir, name)));
    if (name) return hearAnswer(t.dir, name, res) || res.writeHead(404, { 'Content-Type': 'application/json' }).end('{"error":"not running"}');
    if (req.method === 'GET' && req.url.startsWith('/api/conversations/')) {
      return getConversation(t.dir, path.basename(req.url)).then((c) => withMemory(t.dir, c)).then((conversation) =>
        res.writeHead(conversation ? 200 : 404, { 'Content-Type': 'application/json' }).end(JSON.stringify({ conversation })),
      );
    }
    let raw = '';
    req.on('data', (c) => { raw += c; });
    req.on('end', () => handleSummon(req, res, t.dir, JSON.parse(raw), { runner: standIn }));
  });
  agentsSrv.listen(0, '127.0.0.1', () => resolve(agentsSrv.address().port));
});

const stubAgents = async (page) => {
  await page.route('**/api/agents', (r) => r.fulfill({ json: [{ id: 'claude', installed: true }] }));
  await page.route('**/api/summon', (r) => r.continue({ url: `http://127.0.0.1:${agentPort}/api/summon` }));
  await page.route('**/api/answers/**', (r) => {
    const u = new URL(r.request().url());
    if (u.pathname === '/api/answers/left') return r.continue();
    return r.continue({ url: `http://127.0.0.1:${agentPort}${u.pathname}` });
  });
  await page.route('**/api/conversations/**', (r) => {
    const u = new URL(r.request().url());
    return r.continue({ url: `http://127.0.0.1:${agentPort}${u.pathname}` });
  });
};

const settle = (p) => p.evaluate(() => new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(() => setTimeout(r, 80)))));

try {
  await check('wheel over an open long margin note in a narrow spread scrolls the note instead of turning the page (#1923)', async () => {
    const p = await t.page(M1, { w: 1280, h: 800, query: '?fresh&nohint&theme=mordant&light=day', init: keepsNothing });
    await p.keyboard.press('Alt+p');
    await p.waitForSelector('.book.turned.spread');
    await settle(p);

    const blk = await p.evaluate(() => [...document.querySelectorAll('.book .blk')].find((b) => (b._text || '').length > 100)?.dataset.block);
    const words = await p.evaluate((id) => document.querySelector(`[data-block="${id}"]`)._text.slice(0, 24), blk);
    await select(p, blk, words);
    await p.keyboard.press('n');
    await p.waitForSelector('.at-leaf.reference-leaf .nt:focus');

    const longNote = Array.from({ length: 24 }, (_, i) => `Line ${i + 1} of a long margin note for scrolling.`).join('\n');
    await p.evaluate((txt) => {
      const nt = document.querySelector('.at-leaf.reference-leaf .nt');
      nt.innerText = txt;
      nt.dispatchEvent(new Event('input', { bubbles: true }));
    }, longNote);
    await settle(p);

    const before = await p.evaluate(() => {
      const body = document.querySelector('.at-leaf.reference-leaf .lf-body');
      body.scrollTop = 0;
      const r = body.getBoundingClientRect();
      return {
        sheet: AX.state.page.flow.sheetIndex,
        canScroll: body.scrollHeight > body.clientHeight + 4,
        cx: r.left + r.width / 2,
        cy: r.top + r.height / 2,
      };
    });
    ok(before.canScroll, `note leaf should overflow vertically: ${JSON.stringify(before)}`);

    await p.mouse.move(before.cx, before.cy);
    await p.mouse.wheel(0, 200);
    await settle(p);

    const after = await p.evaluate(() => ({
      sheet: AX.state.page.flow.sheetIndex,
      open: Boolean(document.querySelector('.at-leaf.reference-leaf')),
      scrollTop: document.querySelector('.at-leaf.reference-leaf .lf-body')?.scrollTop || 0,
    }));
    equal(after.open, true, 'wheel over open long note closed the leaf');
    equal(after.sheet, before.sheet, `wheel over open long note turned the page (${before.sheet} -> ${after.sheet})`);
    ok(after.scrollTop > 0, `wheel over open long note did not scroll it (scrollTop=${after.scrollTop})`);
    await p.close();
  });

  await check('moving pointer from one margin note down onto the next keeps the next note still under the pointer (#1909)', async () => {
    const p = await t.page(M1, { w: 1920, h: 1080, query: '?fresh&nohint&theme=mordant&light=day', init: keepsNothing });
    await settle(p);
    const blk = await p.evaluate(() => [...document.querySelectorAll('.book .blk')].find((b) => (b._text || '').length > 260)?.dataset.block);
    const [w1, w2] = await p.evaluate((id) => {
      const txt = document.querySelector(`[data-block="${id}"]`)._text;
      return [txt.slice(0, 18), txt.slice(60, 78)];
    }, blk);

    for (const [w, text] of [[w1, 'First note right above.'], [w2, 'Second note right below.']]) {
      await select(p, blk, w);
      await p.keyboard.press('n');
      await p.waitForSelector('.margin .note .nt:focus');
      await p.keyboard.type(text);
      await p.keyboard.press('Escape');
      await settle(p);
    }

    const boxes = await p.evaluate(() => {
      const notes = [...document.querySelectorAll('.margin.right .note')].sort((a, b) => a.getBoundingClientRect().top - b.getBoundingClientRect().top);
      return notes.map((n) => {
        const r = n.getBoundingClientRect();
        return { id: n.dataset.a, cx: r.left + r.width / 2, cy: r.top + r.height / 2, top: r.top };
      });
    });
    ok(boxes.length >= 2, `need 2 notes, got ${boxes.length}`);
    await p.mouse.move(boxes[0].cx, boxes[0].cy);
    await settle(p);
    const bWhileHoverA = await p.evaluate((id) => {
      const el = document.querySelector(`.margin.right .note[data-a="${id}"]`);
      const r = el.getBoundingClientRect();
      return { top: r.top, cx: r.left + r.width / 2, cy: r.top + r.height / 2, shift: el._actsShift || 0 };
    }, boxes[1].id);
    await p.mouse.move(bWhileHoverA.cx, bWhileHoverA.cy);
    await settle(p);
    const bAfterHoverB = await p.evaluate((id) => {
      const el = document.querySelector(`.margin.right .note[data-a="${id}"]`);
      return { top: el.getBoundingClientRect().top, shift: el._actsShift || 0 };
    }, boxes[1].id);
    ok(Math.abs(bAfterHoverB.top - bWhileHoverA.top) <= 2,
      `note 2 jumped under pointer when moving from note 1 (${bWhileHoverA.top} -> ${bAfterHoverB.top})`);
    await p.close();
  });

  await check('pressing A from an open explanation in scrolled reading asks about the explained sentence, not the top of view (#1667)', async () => {
    const p = await t.page(M1, { w: 1920, h: 1080, query: '?fresh&nohint&theme=mordant&light=day', init: keepsNothing });
    await stubAgents(p);
    await settle(p);

    const pick = await p.evaluate(() => {
      const blks = [...document.querySelectorAll('.book .blk')].filter((b) => (b._text || '').length > 80);
      const target = blks[Math.min(3, blks.length - 1)];
      target.scrollIntoView({ block: 'center' });
      const firstSentence = target._text.slice(0, 42).trim();
      return { id: target.dataset.block, words: firstSentence };
    });
    await settle(p);
    await select(p, pick.id, pick.words);
    await p.keyboard.press('e');
    await p.waitForSelector(':is(.ex-card, .at-leaf.ex-leaf) .ex-turn p', { timeout: 8000 });
    await p.evaluate(() => document.querySelector(':is(.ex-card, .at-leaf.ex-leaf)')?.focus());
    await p.keyboard.press('a');
    await p.waitForSelector('.dlg', { timeout: 6000 });
    const askedText = await p.evaluate(() => {
      const marked = [...document.querySelectorAll('.asked')].map((el) => el.textContent).join(' ');
      const sel = getSelection()?.toString() || '';
      return (marked || sel).replace(/\s+/g, ' ').trim();
    });
    ok(askedText.includes(pick.words.slice(0, 18)),
      `Ask did not stay on explained sentence (${JSON.stringify(pick.words)} vs ${JSON.stringify(askedText)})`);
    await p.close();
  });

  await check('clicking × on a dodged explanation leaf closes it on the first press (#1870)', async () => {
    const p = await t.page(M1, { w: 1920, h: 1080, query: '?fresh&nohint&theme=proof&light=night', init: keepsNothing });
    await stubAgents(p);
    await p.keyboard.press('Alt+p');
    await p.waitForSelector('.book.turned.spread');
    await settle(p);

    const picks = await p.evaluate(() => {
      const mid = innerWidth / 2;
      const blks = [...document.querySelectorAll('.book .blk')].filter((b) => {
        const r = b.getBoundingClientRect();
        return (b._text || '').length > 100 && r.left < mid - 20 && r.width > 10;
      });
      const b = blks[0];
      return { id: b.dataset.block, w1: b._text.slice(0, 24), w2: b._text.slice(45, 68) };
    });
    await select(p, picks.id, picks.w1);
    await p.keyboard.press('e');
    await p.waitForSelector(':is(.ex-card, .at-leaf.ex-leaf) .ex-turn p', { timeout: 8000 });
    // Now select other words on the same page (blurring the leaf as a drag does) and press Note.
    await select(p, picks.id, picks.w2);
    await p.evaluate(() => document.querySelector('.book .column')?.focus({ preventScroll: true }));
    await p.keyboard.press('n');
    await p.waitForSelector('.margin .note .nt:focus, .at-leaf.reference-leaf .nt:focus');
    await p.keyboard.type('Typing here while explanation steps aside');
    await settle(p);

    const closeSel = ':is(.ex-card, .at-leaf.ex-leaf) :is(.lf-close, .ex-close)';
    const closeCount = await p.locator(closeSel).count();
    ok(closeCount >= 1, 'explanation close button not found');
    const btnBox = await p.locator(closeSel).first().boundingBox();
    await p.mouse.move(btnBox.x + btnBox.width / 2, btnBox.y + btnBox.height / 2);
    await p.mouse.down();
    await p.waitForTimeout(60);
    await p.mouse.up();
    await settle(p);

    const stillOpen = await p.locator(':is(.ex-card, .at-leaf.ex-leaf)').count();
    equal(stillOpen, 0, 'first click on × of dodged explanation leaf was dropped instead of closing it');
    await p.close();
  });

  await check('Enter on a folded saved agent note then Escape returns keyboard focus to that folded note (#2002)', async () => {
    const p = await t.page(M1, { w: 1920, h: 1080, query: '?fresh&nohint&theme=proof&light=night', init: keepsNothing });
    await stubAgents(p);
    await settle(p);

    // Ask 6 close questions on the first paragraph so their saved glosses crowd and fold in the left margin.
    const blk = await p.evaluate(() => [...document.querySelectorAll('.book .blk')].find((b) => (b._text || '').length > 260)?.dataset.block);
    const txt = await p.evaluate((id) => document.querySelector(`[data-block="${id}"]`)._text, blk);
    for (let i = 0; i < 6; i++) {
      const w = txt.slice(i * 34, i * 34 + 20).trim();
      await select(p, blk, w);
      await p.keyboard.press('a');
      await p.waitForSelector('.dl-line:focus');
      await p.locator('.dl-line').fill(`Question ${i + 1}?`);
      await p.locator('.dl-line').press('Enter');
      await p.waitForFunction(() => document.querySelectorAll('.dl-a .ans-body p').length >= 1 && !document.querySelector('.dl-form')?.hidden, null, { timeout: 8000 });
      await p.keyboard.press('Escape');
      await p.waitForFunction(() => !document.querySelector('.dl-line'));
      await settle(p);
    }

    const foldedCount = await p.locator('.margin .gloss.folded').count();
    ok(foldedCount >= 1, `expected folded saved agent glosses in crowded margin, got ${foldedCount}`);
    const targetSummons = await p.evaluate(() => {
      const g = document.querySelector('.margin .gloss.folded');
      g.focus();
      return g.dataset.s || g.textContent.trim().slice(0, 24);
    });
    await p.keyboard.press('Enter');
    await p.waitForSelector('.dl-line', { timeout: 6000 });
    await p.keyboard.press('Escape');
    await p.waitForFunction(() => !document.querySelector('.dl-line'));
    await settle(p);

    const after = await p.evaluate(() => {
      const at = document.activeElement;
      return {
        isGloss: Boolean(at?.classList?.contains('gloss')),
        isFolded: Boolean(at?.classList?.contains('folded')),
        tag: at?.tagName,
        cls: at?.className || '',
        key: at?.dataset?.s || at?.textContent?.trim()?.slice(0, 24) || '',
      };
    });
    ok(after.isGloss && after.isFolded,
      `Escape after Enter on folded note left focus on ${JSON.stringify(after)} instead of folded note (${targetSummons})`);
    await p.close();
  });
} finally {
  agentsSrv?.close();
}

await t.finish();
