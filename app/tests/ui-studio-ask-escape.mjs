// Ask about chosen words and press Escape: you are back in your manuscript, the words still chosen, and what you type goes there.
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { ensureArchiveLayout } from '../server/archive.mjs';
import { startServer } from '../server/index.mjs';
import { resetConversationRunner, setConversationRunner } from '../server/agents/cli.mjs';
import { equal, ok } from './helpers/bare.mjs';
import { authenticateContext, createRunner, launchBrowser } from './ui-harness.mjs';

setConversationRunner(async () => 'It reads well enough.');
const text = Array.from({ length: 206 }, (_, i) => `The tide came in on day ${i + 1} and the keeper wrote it down.`).join('\n\n');
const MS = 'ms-long-tide', root = fs.mkdtempSync(path.join(os.tmpdir(), 'alex-ask-esc-')), servers = [];
const browser = await launchBrowser(), runner = createRunner();
const here = (p) => p.waitForFunction(() => AX.state.page?.view);
async function archive() {
  const dir = fs.mkdtempSync(path.join(root, 'a-')), at = path.join(dir, 'manuscripts', MS); await ensureArchiveLayout(dir); fs.mkdirSync(at, { recursive: true });
  fs.writeFileSync(path.join(at, '01-night-one.md'), text);
  fs.writeFileSync(path.join(at, 'manuscript.json'), JSON.stringify({ id: MS, title: 'Long Tide', kind: 'novel', parts: [], chapters: [{ id: `${MS}/01`, n: 1, title: 'Night One', file: '01-night-one.md' }] }));
  const srv = await startServer({ archiveDir: dir, port: 0 }); servers.push(srv); return { srv, base: `http://${srv.host}:${srv.port}` };
}

const overlaps = (p) => p.evaluate(() => { const l = [...document.querySelectorAll('.desk-host .read-foot .acts button, .desk-host .read-foot .read-place > *')].map((e) => ({ e, r: e.getBoundingClientRect() })).filter(({ r }) => r.width && r.height); const o = []; l.forEach((x, i) => l.slice(i + 1).forEach((y) => { if (Math.min(x.r.right, y.r.right) - Math.max(x.r.left, y.r.left) > 1 && Math.min(x.r.bottom, y.r.bottom) - Math.max(x.r.top, y.r.top) > 1) o.push(x.e.textContent + '|' + y.e.textContent); })); return o; });
const where = (p) => p.evaluate(() => { const v = AX.state.page.view, s = v.state.selection.main; return { focus: v.hasFocus, active: document.activeElement?.className?.toString().slice(0, 60) || document.activeElement?.tagName, chosen: v.state.sliceDoc(s.from, s.to), ask: Boolean(document.querySelector('.thr-ask, .thr-leaf:not([hidden])')), foot: document.querySelector('.desk-host .read-n')?.textContent || '' }; });

for (const [width, height, theme, light] of [[1280, 800, "mordant", "day"], [760, 600, "proof", "night"]]) {
  await runner.check(`choose words, Tab to Ask, ask, Escape: back in the manuscript with the words chosen, ${width}x${height}`, async () => {
    const a = await archive();
    const c = await browser.newContext({ viewport: { width, height }, reducedMotion: "reduce" });
    await authenticateContext(c, { ...a.srv, baseUrl: a.base, headers: { "X-Alexandria-Token": a.srv.token } });
    const p = await c.newPage(); p.setDefaultTimeout(15000);
    await p.route("**/api/agents", (r) => r.fulfill({ json: ["claude", "codex"].map((id) => ({ id, installed: true })) }));
    await p.goto(`${a.base}/ui/index.html?theme=${theme}&light=${light}&nohint#studio/${MS}/01`, { timeout: 45000 });
    await here(p);
    await p.waitForSelector('.desk-host .cm-content');
    await p.evaluate(() => { const v = AX.state.page.view, at = v.state.doc.toString().indexOf('came in on day 2'); v.dispatch({ selection: { anchor: at, head: at + 7 }, scrollIntoView: true }); v.focus(); });
    const before = await where(p);
    equal(before.chosen, 'came in', 'chosen at the start');
    for (let i = 0; i < 12; i++) { await p.keyboard.press('Tab'); if (await p.evaluate(() => /^Ask/.test(document.activeElement?.textContent || ''))) break; }
    ok(await p.evaluate(() => /^Ask/.test(document.activeElement?.textContent || '')), 'Tab reaches Ask: ' + JSON.stringify(await where(p)));
    await p.keyboard.press('Enter');
    await p.waitForSelector('.thr-ask');
    await p.waitForFunction(() => document.activeElement?.classList.contains('thr-ask'));
    await p.keyboard.type('Is this plain?');
    await p.keyboard.press('Enter');
    await p.waitForFunction(() => document.body.textContent.includes('It reads well enough.'), null, { timeout: 20000 });
    await p.waitForTimeout(400);
    // The foot with an answer given: nothing runs under anything else.
    const over = await overlaps(p);
    await p.keyboard.press('Escape');
    await p.waitForTimeout(500);
    const after = await where(p);
    equal(over, [], 'nothing at the foot runs under anything else');
    ok(after.focus, 'the focus is back in the manuscript: ' + JSON.stringify(after));
    equal(after.chosen, 'came in', 'the words are still chosen');
    // Narrower still, with the words chosen: the numbers give way, they never run under a button.
    for (const w of [760, 640, 600, 560]) {
      await p.setViewportSize({ width: w, height: 600 });
      await p.waitForTimeout(300);
      await p.evaluate(() => { const v = AX.state.page.view, s = v.state.selection.main; v.dispatch({ selection: { anchor: s.from, head: s.from } }); v.dispatch({ selection: { anchor: s.from, head: s.to } }); });
      await p.waitForTimeout(300);
      equal(await overlaps(p), [], `nothing at the foot runs under anything else at ${w}`);
    }
    await p.setViewportSize({ width, height });
    await p.waitForTimeout(300);
    await p.evaluate(() => AX.state.page.view.focus());
    await p.keyboard.type('XX');
    ok(await p.evaluate(() => AX.state.page.view.state.doc.toString().includes('tide XX on day 2')), 'what you type goes into the words');
    await c.close();
  });
}
resetConversationRunner(); await browser.close(); for (const s of servers) await s.close(); fs.rmSync(root, { recursive: true, force: true, maxRetries: 5 });
process.exit(runner.finish() ? 1 : 0);
