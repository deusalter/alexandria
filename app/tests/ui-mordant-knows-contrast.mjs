#!/usr/bin/env node
// Verifies that Mordant day and night Ask context receipts (.dl-knows inside .mk-agent) maintain WCAG AA contrast (>= 4.5:1)
// against the bitten agent ground instead of inheriting dark light-paper --ink-soft.
import assert from 'node:assert/strict';
import { createServer } from 'node:http';
import path from 'node:path';
import { getConversation, handleSummon, withMemory } from '../server/agents.mjs';
import { hearAnswer, stopAnswer } from '../server/agents/going-on.mjs';
import { openReader } from './helpers/reader.mjs';

const t = await openReader(['w-moby-dick']);
const { check } = t.runner;

let agents = null;
const agentPort = await new Promise((resolve) => {
  agents = createServer((req, res) => {
    res.setHeader('Access-Control-Allow-Origin', '*').setHeader('Access-Control-Allow-Headers', '*');
    if (req.method === 'OPTIONS') return res.writeHead(204).end();
    const [, name, stops] = /\/api\/answers\/([\w-]+)(\/stop)?$/.exec(req.url) || [];
    if (stops) return res.writeHead(200, { 'Content-Type': 'application/json' }).end(JSON.stringify(stopAnswer(t.dir, name)));
    if (name) return hearAnswer(t.dir, name, res) || res.writeHead(404, { 'Content-Type': 'application/json' }).end('{"error":"Not running."}');
    if (req.method === 'GET') {
      return getConversation(t.dir, path.basename(req.url))
        .then((c) => withMemory(t.dir, c))
        .then((conversation) => res.writeHead(conversation ? 200 : 404, { 'Content-Type': 'application/json' }).end(JSON.stringify({ conversation })));
    }
    let raw = '';
    req.on('data', (c) => (raw += c));
    req.on('end', () => handleSummon(req, res, t.dir, JSON.parse(raw || '{}'), {
      runner: async ({ onDelta }) => { onDelta('The whiteness of the whale is an emblem of dread.'); },
    }));
  }).listen(0, '127.0.0.1', () => resolve(agents.address().port));
});

try {
  for (const light of ['day', 'night']) {
    await check(`Mordant ${light}: Ask .dl-knows meets >= 4.5:1 contrast over .mk-agent ground`, async () => {
      const p = await t.page('#reader/t-moby-dick-42', { w: 1920, h: 1080, query: `?nav=left&theme=mordant&light=${light}`, ready: '.book .blk' });
      await p.route('**/api/agents', (r) => r.fulfill({ json: [{ id: 'claude', name: 'Claude', installed: true }] }));
      await p.route('**/api/summon', (r) => r.continue({ url: `http://127.0.0.1:${agentPort}/api/summon` }));
      await p.route('**/api/conversations/**', (r) => {
        const u = new URL(r.request().url());
        return r.continue({ url: `http://127.0.0.1:${agentPort}${u.pathname}` });
      });
      await p.route('**/api/answers/**', (r) => {
        const u = new URL(r.request().url());
        if (u.pathname.endsWith('/left')) return r.continue();
        return r.continue({ url: `http://127.0.0.1:${agentPort}${u.pathname}` });
      });

      await p.evaluate(() => {
        const blk = [...document.querySelectorAll('.book .blk')][1];
        const w = document.createTreeWalker(blk, NodeFilter.SHOW_TEXT);
        let n = null;
        while ((n = w.nextNode())) if (n.textContent.length > 30) break;
        const r = document.createRange();
        r.setStart(n, 0);
        r.setEnd(n, 28);
        const sel = window.getSelection();
        sel.removeAllRanges();
        sel.addRange(r);
        blk.dispatchEvent(new MouseEvent('mouseup', { bubbles: true }));
        document.dispatchEvent(new Event('selectionchange'));
      });
      await p.keyboard.press('a');
      const box = p.locator('.dl-line:visible').first();
      await box.waitFor({ timeout: 5000 });
      await box.fill('Why whiteness?');
      await box.press('Enter');
      await p.waitForSelector('.dl-a .dl-knows', { timeout: 10000 });

      const metric = await p.evaluate(() => {
        const parse = (css) => {
          const c = document.createElement('canvas');
          c.width = c.height = 1;
          const g = c.getContext('2d');
          g.fillStyle = css;
          g.fillRect(0, 0, 1, 1);
          const [r, gr, b, a] = g.getImageData(0, 0, 1, 1).data;
          return [r, gr, b, a / 255];
        };
        const lum = ([r, g, b]) => {
          const s = [r, g, b].map((v) => {
            const c = v / 255;
            return c <= 0.03928 ? c / 12.92 : Math.pow((c + 0.055) / 1.055, 2.4);
          });
          return 0.2126 * s[0] + 0.7152 * s[1] + 0.0722 * s[2];
        };
        const ans = document.querySelector('.dl-a');
        const knows = document.querySelector('.dl-a .dl-knows');
        const bgCss = getComputedStyle(ans, '::before').backgroundColor;
        const fgCss = getComputedStyle(knows).color;
        const bg = parse(bgCss);
        const fgRaw = parse(fgCss);
        const alpha = fgRaw[3];
        const fg = [
          Math.round(fgRaw[0] * alpha + bg[0] * (1 - alpha)),
          Math.round(fgRaw[1] * alpha + bg[1] * (1 - alpha)),
          Math.round(fgRaw[2] * alpha + bg[2] * (1 - alpha)),
        ];
        const l1 = lum(fg), l2 = lum(bg);
        const ratio = (Math.max(l1, l2) + 0.05) / (Math.min(l1, l2) + 0.05);
        return { fgCss, bgCss, ratio: Math.round(ratio * 100) / 100 };
      });
      assert.ok(metric.ratio >= 4.5, `Mordant ${light} .dl-knows contrast must be >= 4.5:1, got ${JSON.stringify(metric)}`);
      await p.close();
    });
  }
} finally {
  agents?.close();
  await t.finish();
}
