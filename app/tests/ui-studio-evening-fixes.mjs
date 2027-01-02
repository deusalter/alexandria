// Checks for four Studio writing-evening issues:
// 1. Opening Chapter 2 from the dashboard leaves its "Chapter 2" label whole below the top edge.
// 2. Opening and closing Beside keeps the visible line steady (also with the left bar open and at a chapter opening).
// 3. Marking a word followed by 's italic and bold does not raise the foot word count.
// 4. [[ ]] wikilinks never appear raw in the chapter plan card, plan slip, or nearby note margin card.
// 5. Opening and reloading a scrolled-down chapter in Mordant at 1280x800 emits no negative SVG height errors.
import fs from 'node:fs';
import path from 'node:path';
import { openStudio, ok, equal } from './helpers/studio.mjs';

const para = (k) => `Paragraph ${k}: Bram stood by the harbour wall while the winter tide moved slowly over the stones and the ferry bell rang across the dark water.`;
const ch1 = Array.from({ length: 18 }, (_, i) => para(i + 1)).join('\n\n');
const ch2 = Array.from({ length: 18 }, (_, i) => para(100 + i + 1)).join('\n\n');
const ch3 = Array.from({ length: 18 }, (_, i) => para(200 + i + 1)).join('\n\n');

const t = await openStudio();
const { check } = t.runner;

await check('opening chapter 2 from the dashboard leaves its Chapter 2 label whole and opening Beside keeps the visible line steady', async () => {
  const a = await t.archive({
    title: 'Winter Harbour',
    parts: [],
    chapters: [
      { n: 1, title: 'The Salt Wharf', text: ch1 },
      { n: 2, title: 'Lanterns', text: ch2 },
      { n: 3, title: 'Dawn', text: ch3 },
    ],
  });
  const ctx = await t.context({ viewport: { width: 1280, height: 800 } });
  const p = t.watch(await ctx.newPage());

  // Open Chapter 2 from the Studio dashboard.
  await p.goto(`${a.base}/ui/index.html?theme=mordant&light=day&nohint#studio/${t.MS}/table`);
  await p.waitForSelector('.tb-sheet[data-n="2"] .tb-sheet-open');
  await p.click('.tb-sheet[data-n="2"] .tb-sheet-open');
  await p.waitForSelector('.writing-page .cm-content');
  await p.waitForFunction(() => {
    const ch2El = [...document.querySelectorAll('.cm-line.ed-opening')].find((l) => l.textContent.includes('Lanterns'));
    return Boolean(ch2El && ch2El.getBoundingClientRect().height > 0);
  });
  await p.waitForTimeout(350);

  const labelMetrics = await p.evaluate(() => {
    const sc = document.querySelector('.writing-page .cm-scroller');
    const scR = sc.getBoundingClientRect();
    const ch2El = [...document.querySelectorAll('.cm-line.ed-opening')].find((l) => l.textContent.includes('Lanterns'));
    const r = ch2El.getBoundingClientRect();
    const padTop = parseFloat(getComputedStyle(ch2El).paddingTop) || 0;
    return { scTop: scR.top, labelTop: r.top + padTop, labelText: ch2El.dataset.label };
  });
  equal(labelMetrics.labelText, 'Chapter 2');
  ok(labelMetrics.labelTop >= labelMetrics.scTop + 10, `Chapter 2 label should not be cut off at top edge: ${JSON.stringify(labelMetrics)}`);

  // Opening Beside while scrolled to the middle of Chapter 2 (even with left bar open) keeps the line in view.
  await p.evaluate(() => {
    const sc = document.querySelector('.writing-page .cm-scroller');
    sc.scrollTop += 900;
  });
  await p.waitForTimeout(250);
  // Type a word so the cached scroll anchor is cleared before Beside opens.
  await p.mouse.click(640, 260);
  await p.keyboard.type(' Quietly.');
  await p.waitForTimeout(200);

  const readTop = () => p.evaluate(() => {
    const sc = document.querySelector('.writing-page .cm-scroller');
    const r = sc.getBoundingClientRect();
    const probeY = r.top + Math.min(r.height * 0.25, 160);
    const lines = [...document.querySelectorAll('.writing-page .cm-line')];
    const hit = lines.find((l) => {
      const lr = l.getBoundingClientRect();
      return lr.bottom > probeY && lr.top <= probeY + 40;
    });
    return {
      text: hit?.textContent?.slice(0, 22) || '',
      top: hit ? Math.round(hit.getBoundingClientRect().top - r.top) : null,
      scrollTop: Math.round(sc.scrollTop),
    };
  });

  const beforeOpen = await readTop();
  ok(beforeOpen.text.startsWith('Paragraph 1'), `expected mid-chapter paragraph before Beside: ${JSON.stringify(beforeOpen)}`);
  await p.click('.read-foot button:has-text("Beside")');
  await p.waitForSelector('.desk-beside:not([hidden])');
  await p.waitForTimeout(450);
  const afterOpen = await readTop();
  equal(afterOpen.text, beforeOpen.text, `opening Beside drifted from ${JSON.stringify(beforeOpen)} to ${JSON.stringify(afterOpen)}`);
  ok(Math.abs(afterOpen.top - beforeOpen.top) <= 64, `opening Beside shifted visible line too far: ${beforeOpen.top} -> ${afterOpen.top}`);

  // Closing Beside also keeps the same paragraph in view.
  await p.click('.beside-shut');
  await p.waitForTimeout(450);
  const afterClose = await readTop();
  equal(afterClose.text, beforeOpen.text, `closing Beside drifted from ${JSON.stringify(beforeOpen)} to ${JSON.stringify(afterClose)}`);
  await ctx.close();
});

await check('marking a word italic and bold before an apostrophe keeps the Studio foot word count unchanged', async () => {
  const a = await t.archive({
    title: 'Word Count Test',
    parts: [],
    chapters: [{ n: 1, title: 'Wharf', text: "Bram's coat stood by the harbour." }],
  });
  const ctx = await t.context({ viewport: { width: 1280, height: 800 } });
  const p = t.watch(await ctx.newPage());
  await p.goto(`${a.base}/ui/index.html?theme=mordant&light=day&nohint#studio/${t.MS}/01`);
  await p.waitForSelector('.writing-page .cm-content');
  await p.waitForFunction(() => document.querySelector('.read-foot')?.textContent?.includes('6 words'));

  // Select "Bram" before "'s" and mark it italic then bold.
  await p.evaluate(() => {
    const view = AX.state.page.view;
    if (!view) throw new Error('missing editor view');
    const doc = view.state.doc.toString();
    const at = doc.indexOf("Bram's");
    view.focus();
    view.dispatch({ selection: { anchor: at, head: at + 4 } });
  });
  await p.keyboard.press('Control+i');
  await p.keyboard.press('Control+b');
  await p.waitForTimeout(250);

  const state = await p.evaluate(() => {
    const view = AX.state.page.view;
    return {
      doc: view?.state.doc.toString() || '',
      foot: document.querySelector('.read-foot')?.textContent || '',
    };
  });
  ok(state.doc.includes("***Bram***'s"), `expected bold+italic markup: ${state.doc}`);
  ok(state.foot.includes('6 words'), `foot word count should stay 6 words, got: ${state.foot}`);
  await ctx.close();
});

await check('wikilinks do not show raw brackets in chapter plan cards, plan slips, or nearby note cards', async () => {
  const a = await t.archive({
    title: 'Margin Wikilinks',
    parts: [],
    chapters: [
      { n: 1, title: 'Harbour', text: 'A telescope stood above the harbour lighthouse while the estuary fog rose over the pier.' },
    ],
  });
  const notesDir = path.join(a.dir, 'memory', 'notes');
  fs.mkdirSync(notesDir, { recursive: true });
  fs.writeFileSync(
    path.join(notesDir, 'Estuary Note.md'),
    '---\ntitle: Estuary Note\n---\n\nAt dusk [[Characters/Bram|Bram]] carried the telescope past [[Harbour Lighthouse]] above the estuary.\n'
  );

  // Save a chapter plan with wikilinks in summary, scene, line, and open question.
  await a.api('PUT', `/api/manuscripts/${t.MS}/plans/1`, {
    plan: 'Check [[Characters/Bram|Bram]] at the [[Harbour Lighthouse]].',
    scenes: ['Meet [[Bram]] beside the quay'],
    lines: ['Follow [[Salt Ledger|the ledger]] thread'],
    questions: ['What is [[Bram]] hiding?'],
  });

  const ctx = await t.context({ viewport: { width: 1280, height: 800 } });
  const p = t.watch(await ctx.newPage());

  // 1. Studio dashboard plan card in the margin beside the open chapter.
  await p.goto(`${a.base}/ui/index.html?theme=mordant&light=day&nohint#studio/${t.MS}/table`);
  await p.waitForSelector('.tb-plan-card .tb-card-readonly');
  const cardText = await p.locator('.tb-plan-card .tb-card-readonly').innerText();
  ok(cardText.includes('Bram') && cardText.includes('Harbour Lighthouse'), `expected clean wikilink labels in plan card: ${cardText}`);
  ok(!cardText.includes('[[') && !cardText.includes(']]'), `raw brackets found in dashboard plan card: ${cardText}`);

  // 2. Folded chapter plan slip above the chapter in Studio.
  await p.goto(`${a.base}/ui/index.html?theme=mordant&light=day&nohint#studio/${t.MS}/01`);
  await p.waitForSelector('.ch-plan-snippet');
  await p.waitForFunction(() => (document.querySelector('.ch-plan-snippet')?.textContent || '').trim().length > 0);
  const slipText = await p.locator('.ch-plan-snippet').innerText();
  ok(!slipText.includes('[[') && !slipText.includes(']]'), `raw brackets found in chapter plan slip: ${slipText}`);

  // 3. Nearby note card in the right margin (both collapsed shortMatch and opened article).
  const nearbyCheck = await p.evaluate(async () => {
    const { shortMatch, nearbyNote } = await import('/ui/js/nearby-note.js');
    const excerpt = 'At dusk [[Characters/Bram|Bram]] carried the telescope past [[Harbour Lighthouse]] above the estuary.';
    const collapsed = shortMatch({ excerpt, terms: ['telescope', 'harbour', 'estuary'] });
    const host = document.createElement('div');
    host.style.cssText = 'position:fixed;left:0;top:0;width:900px;height:600px;';
    document.body.append(host);
    const store = { get: (_k, d) => d, set() {} };
    const api = async (_m, _u, body) => ({
      item: body.open
        ? { ref: 'note:Estuary Note.md', title: 'Estuary Note', excerpt, terms: ['telescope', 'estuary'], content: `---\ntitle: Estuary Note\n---\n\n${excerpt}\n` }
        : { ref: 'note:Estuary Note.md', title: 'Estuary Note', excerpt, terms: ['telescope', 'estuary'] },
    });
    const inst = nearbyNote({ api, store, toast() {} }, host, () => ({ ref: 'ms-the-salt-road/01', text: 'telescope harbour estuary', at: 0 }), () => ({
      host, left: 500, width: 260, top: 80, start: 0, end: 520, taken: [],
    }));
    // Wait for PAUSE timer or trigger look by speeding? Wait 3.5s is fine in one isolated check.
    await new Promise((r) => setTimeout(r, 3400));
    const btn = host.querySelector('.nearby-note');
    const btnText = btn?.textContent || '';
    btn?.click();
    await new Promise((r) => setTimeout(r, 150));
    const openEl = host.querySelector('.nearby-note.nearby-open');
    const openText = openEl?.textContent || '';
    inst.destroy();
    host.remove();
    return { collapsed, btnText, openText };
  });
  ok(nearbyCheck.collapsed.includes('Bram') && nearbyCheck.collapsed.includes('Harbour Lighthouse'), `shortMatch should keep labels: ${nearbyCheck.collapsed}`);
  ok(!nearbyCheck.collapsed.includes('[[') && !nearbyCheck.collapsed.includes(']]'), `raw brackets in shortMatch: ${nearbyCheck.collapsed}`);
  ok(nearbyCheck.btnText.includes('Bram') && !nearbyCheck.btnText.includes('[['), `raw brackets in nearby-note button: ${nearbyCheck.btnText}`);
  ok(nearbyCheck.openText.includes('Bram') && !nearbyCheck.openText.includes('[['), `raw brackets in nearby-note open card: ${nearbyCheck.openText}`);
  await ctx.close();
});

await check('opening and reloading a scrolled-down chapter in Mordant at 1280x800 emits no negative SVG height errors', async () => {
  const a = await t.archive({
    title: 'Mordant Vine Check',
    parts: [],
    chapters: [
      { n: 1, title: 'The Salt Wharf', text: ch1 },
      { n: 2, title: 'Lanterns', text: ch2 },
    ],
  });
  const ctx = await t.context({ viewport: { width: 1280, height: 800 } });
  const p = t.watch(await ctx.newPage());
  const svgErrors = [];
  p.on('console', (m) => {
    const txt = m.text();
    if (/negative value|attribute height/i.test(txt)) svgErrors.push(txt);
  });

  await p.goto(`${a.base}/ui/index.html?theme=mordant&light=day&nohint#studio/${t.MS}/02`);
  await p.waitForSelector('.writing-page .cm-content');
  await p.waitForTimeout(350);
  await p.evaluate(() => {
    const sc = document.querySelector('.writing-page .cm-scroller');
    sc.scrollTop += 1200;
  });
  await p.waitForTimeout(300);
  await p.mouse.click(640, 260);
  await p.waitForTimeout(500);

  await p.reload();
  await p.waitForSelector('.writing-page .cm-content');
  await p.waitForTimeout(600);

  equal(svgErrors.length, 0, `unexpected SVG console errors: ${svgErrors.join(' | ')}`);
  const negHeights = await p.evaluate(() => [...document.querySelectorAll('svg')].map((s) => Number(s.getAttribute('height'))).filter((n) => Number.isFinite(n) && n < 0));
  equal(negHeights.length, 0, `found negative SVG heights: ${JSON.stringify(negHeights)}`);
  await ctx.close();
});

await t.finish();
