// All projects with forty works of sixty chapters: the names and lengths stand at once, sentences are counted only for
// what is in view, and no chapter's text is loaded.
import fs from 'node:fs';
import path from 'node:path';
import { openStudio, equal, ok } from './helpers/studio.mjs';

const t = await openStudio();
const { check } = t.runner;

await check('forty works of sixty chapters', async () => {
  const a = await t.archive(null);
  const text = Array.from({ length: 40 }, (_, i) => `The tide came ${'in and '.repeat(i % 4)}in.`).join(' ');
  for (let p = 0; p < 40; p++) {
    const id = `ms-many-${p}`, at = path.join(a.dir, 'manuscripts', id);
    fs.mkdirSync(at, { recursive: true });
    const chapters = Array.from({ length: 60 }, (_, i) => ({ id: `${id}/${String(i + 1).padStart(2, '0')}`, n: i + 1, title: `Chapter ${i + 1}`, file: `${String(i + 1).padStart(2, '0')}.md` }));
    for (const c of chapters) fs.writeFileSync(path.join(at, c.file), text);
    fs.writeFileSync(path.join(at, 'manuscript.json'), JSON.stringify({ id, title: `Work ${p}`, kind: 'novel', chapters }));
  }
  const p = t.watch(await (await t.context({ viewport: { width: 1920, height: 1080 } })).newPage());
  const asked = [];
  p.on('request', (r) => { const u = new URL(r.url()); if (u.pathname.startsWith('/api/')) asked.push(u.pathname); });
  const began = Date.now();
  await p.goto(`${a.base}/ui/index.html?theme=proof&nohint#studio/projects`, { timeout: 60000 });
  await p.waitForSelector('.sp-item[data-drawn]', { timeout: 60000 });
  const named = Date.now() - began;
  await p.waitForSelector('.sp-item[data-drawn="strokes"]', { timeout: 60000 });
  await p.waitForFunction(() => [...document.querySelectorAll('.sp-item')].filter((li) => li.getBoundingClientRect().top < innerHeight).every((li) => li.dataset.drawn === 'strokes'), null, { timeout: 60000 });
  const drawn = Date.now() - began;
  console.log(`     40 × 60: lengths after ${named} ms, strokes in view after ${drawn} ms, ${asked.filter((u) => u.endsWith('/gait')).length} works counted`);
  equal(await p.locator('.sp-item').count(), 40);
  equal(asked.filter((u) => u.endsWith('/draft')).length, 0, 'no work’s text is loaded');
  ok(asked.filter((u) => u.endsWith('/gait')).length < 30, 'only what is in or near the view is counted');
  ok(named < 15000 && drawn < 30000, `quick enough: ${named} and ${drawn} ms`);

  await p.locator('.sp-item').last().scrollIntoViewIfNeeded();
  await p.waitForSelector('.sp-item:last-child[data-drawn="strokes"]', { timeout: 60000 });
  await p.close();
});

await t.finish();
