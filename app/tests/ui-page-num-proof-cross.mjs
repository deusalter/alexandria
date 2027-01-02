// 1) "p." and its number stay together (non-breaking space) everywhere a page number is written.
// 2) In Proof, corner registration crosses (.p-reg) keep clear of titles in small windows.
import fs from 'node:fs';
import path from 'node:path';
import { openReader, equal, ok } from './helpers/reader.mjs';

const t = await openReader([]);
const dir = path.join(t.dir, 'books', 'w-pond');
fs.mkdirSync(path.join(dir, 'text'), { recursive: true });
fs.writeFileSync(path.join(dir, 'meta.json'), JSON.stringify({
  id: 'w-pond',
  title: 'Walden',
  author: 'Henry David Thoreau',
  lang: 'en',
  year: 1854,
}));
const para = 'Our life is frittered away by detail. Simplify, simplify, simplify. I went to the woods because I wished to live deliberately, to front only the essential facts of life, and see if I could not learn what it had to teach, and not, when I came to die, discover that I had not lived. ';
fs.writeFileSync(path.join(dir, 'text', '001.json'), JSON.stringify({
  id: 't-pond-1', workId: 'w-pond', title: 'Where I Lived, and What I Lived For', n: 1,
  blocks: Array.from({ length: 18 }, (_, i) => ({
    kind: 'p', id: `t-pond-1:${i + 1}`, n: i + 1, text: para.repeat(3).trim(),
  })),
}));
await t.restart();

// Add a mark so the Book Details focus header displays "Where I Lived, and What I Lived For · p. <n>".
const setup = await t.page('#reader/t-pond-1');
await setup.evaluate(async (p) => {
  await fetch('/api/annotations', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      textId: 't-pond-1',
      block: 't-pond-1:10',
      start: 0,
      end: 37,
      quote: p.slice(0, 37),
      kind: 'note',
      note: 'A note whose chapter title is long enough to wrap near p. and its page number.',
    }),
  });
}, para);
await setup.context().close();

await t.runner.check('p. and its page number stay on the same line in Book Details at narrow widths', async () => {
  const p = await t.page('#library/w-pond/details', { w: 1000, h: 700, query: '?theme=proof&light=night', ready: '.bs-focus-where' });
  const check = await p.evaluate(() => {
    const els = [...document.querySelectorAll('.bs-focus-where, .bs-pg')];
    const failures = [];
    for (const el of els) {
      const txt = el.textContent || '';
      if (/\bp\. \d/.test(txt)) failures.push(`plain space in "${txt}"`);
      const walk = document.createTreeWalker(el, NodeFilter.SHOW_TEXT);
      for (let n; (n = walk.nextNode());) {
        const re = /\bp\.\u00a0\S+/g;
        for (let m; (m = re.exec(n.data));) {
          const checkLine = (w) => {
            const r = document.createRange();
            r.setStart(n, m.index);
            r.setEnd(n, m.index + m[0].length);
            const rects = [...r.getClientRects()].filter((q) => q.width > 0.5 && q.height > 0.5);
            const lines = new Set(rects.map((q) => Math.round(q.top / 4)));
            if (lines.size > 1) failures.push(`"${m[0]}" split across ${lines.size} lines at width ${w}`);
          };
          checkLine('natural');
          if (el.classList.contains('bs-focus-where')) {
            const host = n.parentElement;
            const prev = host.style.maxWidth;
            for (const w of [140, 120, 100, 85, 70]) {
              host.style.maxWidth = w + 'px';
              checkLine(w + 'px');
            }
            host.style.maxWidth = prev;
          }
        }
      }
    }
    return { count: els.length, failures };
  });
  ok(check.count >= 2, 'found page-number elements on Book Details: ' + check.count);
  equal(check.failures, [], 'no p. split from its number');
});

await t.runner.check('Proof corner registration crosses stay clear of titles in small windows (1000x700)', async () => {
  const routes = [
    ['#library', '.lib-lead'],
    ['#library/w-pond/details', '.bs-title'],
    ['#your-reading', '.yr-head'],
    ['#settings', '.page.settings'],
  ];
  for (const nav of ['top', 'left']) {
    const q = `?theme=proof&light=night${nav === 'left' ? '&nav=left' : ''}`;
    for (const [hash, ready] of routes) {
      const p = await t.page(hash, { w: 1000, h: 700, query: q, ready });
      const hits = await p.evaluate(() => {
        const regs = [...document.querySelectorAll('.p-reg')]
          .map((e) => e.getBoundingClientRect())
          .filter((r) => r.width > 0 && r.height > 0);
        const titles = [...document.querySelectorAll('h1, h2, .place-title, .bs-title, .bs-by, .lib-lead, .yr-head, .set-nav')]
          .map((e) => e.getBoundingClientRect())
          .filter((r) => r.width > 0 && r.height > 0);
        const bad = [];
        for (const a of regs) {
          for (const b of titles) {
            const pad = 6;
            if (a.right + pad > b.left && a.left - pad < b.right && a.bottom + pad > b.top && a.top - pad < b.bottom) {
              bad.push({ reg: [Math.round(a.left), Math.round(a.top)], title: [Math.round(b.left), Math.round(b.top)] });
            }
          }
        }
        return bad;
      });
      equal(hits, [], `${hash} (${nav}) at 1000x700: no .p-reg near title`);
      await p.context().close();
    }
  }
});

await t.runner.check('Proof keeps top registration crosses on wide windows (1280x800) clear of titles', async () => {
  const p = await t.page('#library/w-pond/details', { w: 1280, h: 800, query: '?theme=proof&light=night', ready: '.bs-title' });
  const res = await p.evaluate(() => {
    const regs = [...document.querySelectorAll('.p-reg.t')].map((e) => e.getBoundingClientRect()).filter((r) => r.width > 0);
    const title = document.querySelector('.bs-by, .bs-title').getBoundingClientRect();
    const minGap = Math.min(...regs.map((r) => (r.left < innerWidth / 2 ? title.left - r.right : innerWidth)));
    return { count: regs.length, minGap: Math.round(minGap) };
  });
  equal(res.count, 2, 'both top crosses shown at 1280x800');
  ok(res.minGap >= 16, 'cross keeps >=16px clear of title at 1280x800: ' + res.minGap);
});

await t.finish();
