// A chapter as long as a whole book, with hundreds of notes beside it, and how much of it the browser styles while something is done.
import fs from 'node:fs';
import path from 'node:path';
import { openReader } from './reader.mjs';

export const ID = 't-moby-dick-37', EMPTY = 't-moby-dick-100';
export const still = (p) => p.evaluate(() => new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(() => setTimeout(r)))));
export async function openLong(paragraphs = 2300) {
  const t = await openReader(['w-moby-dick']);
  // The words of sixty chapters as one, and a printed note in every sixth paragraph.
  const dir = path.join(t.dir, 'books', 'w-moby-dick', 'text'), files = fs.readdirSync(dir).filter((f) => f.endsWith('.json')).sort(), read = (f) => JSON.parse(fs.readFileSync(path.join(dir, f), 'utf8'));
  const at = files.find((f) => read(f).id === ID), long = read(at), words = files.map(read).flatMap((x) => x.blocks).filter((b) => (b.text || '').length > 80 && (b.kind || 'p') === 'p');
  long.blocks = Array.from({ length: paragraphs }, (_, i) => ({ id: `${ID}:${i + 1}`, n: i + 1, kind: 'p', text: words[i % words.length].text, ...(i % 6 === 3 ? { refs: [{ at: 60, id: `${ID}:fn${i}`, mark: '1' }] } : {}) }));
  long.footnotes = long.blocks.filter((b) => b.refs).map((b) => ({ id: b.refs[0].id, mark: '1', block: b.id, paragraphs: ['See what is said of this in the chapter before, and compare the edition of that year.'] }));
  fs.writeFileSync(path.join(dir, at), JSON.stringify(long));
  const none = files.find((f) => read(f).id === EMPTY); fs.writeFileSync(path.join(dir, none), JSON.stringify({ ...read(none), blocks: [], footnotes: [] }));
  // How many elements the browser styled while something was done, and who made it.
  let n = 0; async function styled(p, doing) {
    const file = path.join(t.dir, `trace-${++n}.json`);
    await t.browser.startTracing(p, { path: file, categories: ['devtools.timeline', 'disabled-by-default-devtools.timeline', 'disabled-by-default-devtools.timeline.stack'] }); await doing(); await t.browser.stopTracing();
    const all = JSON.parse(fs.readFileSync(file, 'utf8')).traceEvents.filter((e) => e.name === 'UpdateLayoutTree' && e.ph === 'X').map((e) => ({ n: e.args.elementCount || 0, by: (e.args.beginData?.stackTrace || []).slice(0, 2).map((f) => `${f.functionName}:${f.url.split('/').pop()}:${f.lineNumber}`).join(' < ') })), sum = all.reduce((a, x) => a + x.n, 0);
    return { sum, why: `${sum} styled; most by ` + all.sort((a, b) => b.n - a.n).slice(0, 4).map((x) => `${x.n} ${x.by}`).join(' | ') };
  }
  return { t, styled };
}
