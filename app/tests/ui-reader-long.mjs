// A chapter as long as a whole book, with hundreds of notes beside it: it opens and scrolls like any other.
import fs from 'node:fs';
import path from 'node:path';
import { openReader, ok } from './helpers/reader.mjs';

const t = await openReader(['w-moby-dick']), check = t.runner.check, ID = 't-moby-dick-37';
// The words of sixty chapters as one, and a printed note in every sixth paragraph.
const dir = path.join(t.dir, 'books', 'w-moby-dick', 'text'), files = fs.readdirSync(dir).filter((f) => f.endsWith('.json')).sort(), read = (f) => JSON.parse(fs.readFileSync(path.join(dir, f), 'utf8'));
const at = files.find((f) => read(f).id === ID), long = read(at), words = files.map(read).flatMap((x) => x.blocks).filter((b) => (b.text || '').length > 80 && (b.kind || 'p') === 'p');
long.blocks = Array.from({ length: 2300 }, (_, i) => ({ id: `${ID}:${i + 1}`, n: i + 1, kind: 'p', text: words[i % words.length].text, ...(i % 6 === 3 ? { refs: [{ at: 60, id: `${ID}:fn${i}`, mark: '1' }] } : {}) }));
long.footnotes = long.blocks.filter((b) => b.refs).map((b) => ({ id: b.refs[0].id, mark: '1', block: b.id, paragraphs: ['See what is said of this in the chapter before, and compare the edition of that year.'] }));
fs.writeFileSync(path.join(dir, at), JSON.stringify(long));

// What the browser had to work out again, and who made it do so.
async function told(p, doing) {
  const file = path.join(t.dir, 'trace.json');
  await t.browser.startTracing(p, { path: file, categories: ['devtools.timeline', 'disabled-by-default-devtools.timeline', 'disabled-by-default-devtools.timeline.stack', 'disabled-by-default-devtools.timeline.invalidationTracking'] });
  const began = Date.now(); await doing(); const ms = Date.now() - began; await t.browser.stopTracing();
  const events = JSON.parse(fs.readFileSync(file, 'utf8')).traceEvents, by = new Map(), why = new Map(); let styled = 0, spent = 0;
  for (const e of events) {
    if (e.name === 'UpdateLayoutTree' && e.ph === 'X') { const n = e.args.elementCount || 0, k = (e.args.beginData?.stackTrace || []).slice(0, 3).map((f) => `${f.functionName || '-'}:${f.url.split('/').pop()}:${f.lineNumber}`).join(' < ') || 'a frame', x = by.get(k) || { ms: 0, times: 0, n: 0 }; x.ms += e.dur / 1000; x.times++; x.n += n; by.set(k, x); styled += n; spent += e.dur / 1000; }
    if (e.name === 'StyleRecalcInvalidationTracking') { const d = e.args.data, k = [d.reason, d.extraData, d.nodeName, d.stackTrace?.[0] ? `${d.stackTrace[0].functionName}:${d.stackTrace[0].lineNumber}` : ''].join(' | '); why.set(k, (why.get(k) || 0) + 1); }
  }
  const names = new Map(); for (const e of events) if (e.ph === 'X' && ['Layout', 'UpdateLayoutTree', 'FunctionCall', 'EvaluateScript', 'Paint', 'PrePaint', 'Layerize', 'Commit', 'RunTask', 'ParseHTML', 'MinorGC', 'MajorGC', 'HitTest', 'v8.run', 'FireAnimationFrame', 'IntersectionObserverController::computeIntersections'].includes(e.name)) { const x = names.get(e.name) || { ms: 0, n: 0 }; x.ms += (e.dur || 0) / 1000; x.n++; names.set(e.name, x); }
  console.log('  kinds: ' + [...names].sort((a, b) => b[1].ms - a[1].ms).map(([k, x]) => `${k} ${Math.round(x.ms)} ms/${x.n}`).join(', '));
  return { ms, styled, spent: Math.round(spent), by: [...by].sort((a, b) => b[1].ms - a[1].ms).slice(0, 10).map(([k, x]) => `${Math.round(x.ms)} ms, ${x.times} times, ${x.n} elements: ${k}`), why: [...why].sort((a, b) => b[1] - a[1]).slice(0, 14).map(([k, n]) => `${n} × ${k}`) };
}
const say = (name, r) => console.log(`${name}: ${r.ms} ms, ${r.styled} elements in ${r.spent} ms\n  ${r.by.join('\n  ')}\n  why: ${r.why.join('\n  why: ')}`);

const open = (p, id) => p.evaluate(async (id) => { const t = performance.now(); location.hash = '#reader/' + id; while (!(AX.state.page?.id === id && document.querySelector(`.book[data-text="${id}"] .blk`))) await new Promise((r) => setTimeout(r)); await new Promise((r) => requestAnimationFrame(() => setTimeout(r))); return Math.round(performance.now() - t); }, id);
const OLD = fs.readdirSync(new URL('./before/', import.meta.url));
async function fresh(old) {
  const p = await t.page('#library', { ready: '#main > *' }); p.setDefaultTimeout(60000);
  if (old) for (const f of OLD) { const at = f.slice(0, -4).replaceAll('~', '/'), body = fs.readFileSync(new URL('./before/' + f, import.meta.url), 'utf8'); await p.route('**/ui/' + at + '*', (r) => r.fulfill({ body, contentType: at.endsWith('.js') ? 'text/javascript' : 'text/css' })); }
  await p.goto(t.base + '/ui/index.html#reader/t-moby-dick-60'); await p.reload(); await p.waitForSelector('.book[data-text="t-moby-dick-61"] .blk'); await p.evaluate(() => document.fonts.ready); await p.waitForTimeout(700); return p;
}
const settled = async (p) => { await p.waitForSelector('.book[data-text="t-moby-dick-38"] .blk'); await p.waitForSelector('.book[data-text="t-moby-dick-36"] .blk'); await p.waitForTimeout(600); };
const scroll = (p, ms = 2000) => p.evaluate((ms) => new Promise((done) => { const s = document.querySelector('.page-run'), end = performance.now() + ms; let last = performance.now(), n = 0, worst = 0; const f = (now) => { worst = Math.max(worst, now - last); last = now; n++; s.scrollTop += 24; if (now < end) requestAnimationFrame(f); else done({ n, worst: Math.round(worst) }); }; requestAnimationFrame(f); }), ms);
await check('how long it takes, untraced', async () => {
  for (let i = 0; i < 1; i++) for (const old of [true, false]) { const p = await fresh(old), usual = await open(p, 't-moby-dick-42'), took = await open(p, ID); await settled(p); const f = await scroll(p); await p.evaluate(() => { const s = document.querySelector('.page-run'), P = document.querySelector('.book[data-text="t-moby-dick-37"]'); s.scrollTop = P.offsetTop + P.offsetHeight - 4000; }); await p.waitForTimeout(600); const e = await scroll(p); console.log(old ? 'BEFORE' : 'AFTER ', 'an ordinary chapter', usual, 'ms; the long one', took, 'ms; frames in 2 s', f.n, 'worst', f.worst, 'ms; near the end', e.n, 'worst', e.worst, 'ms'); await p.context().close(); }
});
await check('what the browser does', async () => {
  const p = await fresh(false);
  say('opening', await told(p, async () => { await open(p, ID); })); await settled(p);
  console.log('elements on the page', await p.evaluate(() => document.querySelectorAll('.page-run *').length)); say('scrolling', await told(p, () => scroll(p)));
  await p.evaluate(() => { const s = document.querySelector('.page-run'), P = document.querySelector('.book[data-text="t-moby-dick-37"]'); s.scrollTop = P.offsetTop + P.offsetHeight - 6000; }); await p.waitForTimeout(600); say('scrolling near the end', await told(p, () => scroll(p)));
  await p.evaluate(() => { const s = document.querySelector('.page-run'), P = document.querySelector('.book[data-text="t-moby-dick-37"]'); s.scrollTop = P.offsetTop + P.offsetHeight - 900; }); await p.waitForTimeout(600); say('over into the next', await told(p, () => scroll(p)));
});
await check('turned', async () => {
  for (const old of [true, false]) { const p = await fresh(old), took = await open(p, ID); await settled(p); const r = await p.evaluate(async () => { const f = AX.state.page.flow, t0 = performance.now(); f.setType({ turned: true }); await new Promise((r) => requestAnimationFrame(() => setTimeout(r))); const set = performance.now() - t0, turns = []; for (let i = 0; i < 8; i++) { const t = performance.now(); await f.turn(1); await new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(() => setTimeout(r)))); turns.push(Math.round(performance.now() - t)); } return { set: Math.round(set), turns, sheets: f.active.sheets }; }); console.log(old ? 'BEFORE' : 'AFTER ', JSON.stringify(r)); await p.context().close(); }
});
// Nothing looks different: the same places drawn by the old rules and the new.
const { createHash } = await import('node:crypto'), hash = (b) => createHash('sha256').update(b).digest('hex').slice(0, 10);
await check('it looks the same', async () => {
  const seen = {}; for (const old of [true, false]) {
    const p = await fresh(old), out = seen[old] = {}; await open(p, 't-moby-dick-42'); await p.waitForSelector('.book[data-text="t-moby-dick-43"] .blk');
    for (const theme of await p.evaluate(async () => (await import('/ui/js/themes.js')).themeOrder.slice())) for (const light of ['day', 'night']) {
      await p.evaluate(async ([x, l]) => { AX.userSetTheme(x); (await import('/ui/js/themes.js')).setLight(l); await document.fonts.ready; }, [theme, light]); await p.waitForTimeout(250);
      const where = theme + ' ' + light, el = await p.evaluate(async () => {
        const { rangeOf } = await import('/ui/reader/offsets.js'), b = [...document.querySelectorAll('.book[data-text="t-moby-dick-42"] .blk')], sel = getSelection(); sel.removeAllRanges(); sel.addRange(rangeOf(b[1], 10, 60));
        CSS.highlights.set('page-find', new Highlight(rangeOf(b[0], 5, 40))); CSS.highlights.set('page-line', new Highlight(rangeOf(b[0], 60, 200))); CSS.highlights.set('quoted', new Highlight(rangeOf(b[2], 5, 40)));
        AX.state.page.flow.reveal(AX.state.page.flow.active, b[0]); await new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r)));
        const cs = (e, pseudo) => { const c = getComputedStyle(e, pseudo); return [c.backgroundColor, c.color, c.visibility, c.opacity, c.pointerEvents, c.gridColumnStart].join(' '); };
        const main = document.querySelector('#main'), slip = document.createElement('section'); slip.className = 'page mind dl-out'; main.append(slip); const hidden = [...main.children].map((x) => cs(x)).join('|'); slip.remove();
        const plate = document.createElement('div'); plate.className = 'mn-plate is-set'; plate.innerHTML = '<div role="option"><i>a</i><b data-picture>b</b><u>c</u></div><div role="option"><i>a</i></div>'; main.append(plate); const plates = [...plate.querySelectorAll('i,b,u')].map((x) => cs(x)).join('|'); plate.remove();
        const desk = document.createElement('div'); desk.className = 'desk-host away'; desk.innerHTML = '<div class="page writing-page"><div class="margin left"><aside class="gloss">a</aside><aside class="note" tabindex="0">b</aside></div></div>'; main.append(desk); const d = []; for (const c of ['desk-host away', 'desk-host waking', 'desk-host away waking', 'desk-host']) { desk.className = c; d.push(...[...desk.querySelectorAll('aside')].map((x) => cs(x))); } desk.remove();
        return { hidden, plates, desk: d.join('|'), find: cs(b[0], '::highlight(page-find)') };
      }); for (const [k, v] of Object.entries(el)) out[where + ' ' + k] = v;
      out[where + ' marked words'] = hash(await p.screenshot());
      await p.evaluate(() => { document.body.classList.add('quiet'); }); await p.waitForTimeout(120); out[where + ' quiet'] = hash(await p.screenshot()); await p.evaluate(() => { document.body.classList.remove('quiet'); });
    }
    await p.context().close();
  }
  const keys = Object.keys(seen[true]), not = keys.filter((k) => seen[true][k] !== seen[false][k]); console.log('compared', keys.length, 'different', not.length); for (const k of not.slice(0, 24)) console.log('  ' + k + '\n     ' + String(seen[true][k]).slice(0, 230) + '\n     ' + String(seen[false][k]).slice(0, 230));
  ok(false, 'red on purpose, while measuring');
});
await t.finish();
