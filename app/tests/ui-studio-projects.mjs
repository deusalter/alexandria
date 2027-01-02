// All projects (#studio/projects):
// - one project alone passes through to its front page
// - several are each their name, the last words you wrote in it and the whole work in strokes, all to one scale
// - a press on the strokes, or Left, Right and Enter, opens that chapter
// - what rests and what is finished lies folded beneath, and unfolded where there is nothing else
// - with no project at all it is the Studio’s blank first page
import fs from 'node:fs';
import path from 'node:path';
import { anchor } from '../ui/desk/passage.js';
import { openStudio, equal, ok } from './helpers/studio.mjs';

const t = await openStudio();
const { check } = t.runner;

async function open(a, hash = '#studio/projects', theme = 'mordant') {
  const p = t.watch(await (await t.context()).newPage());
  await p.setViewportSize({ width: 1920, height: 1080 });
  await p.goto(`${a.base}/ui/index.html?theme=${theme}&nohint${hash}`, { timeout: 45000 });
  await p.evaluate(() => document.fonts.ready);
  return p;
}

await check('1 project passes through to the front page showing the stopped chapter and whole book strip', async () => {
  const a = await t.archive({
    title: 'Volume I · Low Water',
    parts: [{ n: 1, title: 'Low Water' }],
    chapters: [
      { n: 1, title: 'Prologue', part: null, text: 'Before the first tide.' },
      { n: 2, title: 'White Ground', part: 1, text: 'Ines stood beside the low-water stake.' },
    ],
  });
  for (let i = 1; i <= 40; i++) {
    await a.api('POST', '/api/notes/file', { folder: 'Volume I · Low Water/Research', title: `Roll ${i}`, content: `Marsh tally record ${i}.` });
  }
  await a.api('PUT', `/api/manuscripts/${t.MS}/belongs`, { folders: ['Volume I · Low Water'], showFirst: false });

  const p = await open(a, '#studio/projects');
  await p.waitForSelector('.page.studio-front .sf-sheet');
  equal(await p.locator('.sf-title').textContent(), 'Volume I · Low Water', 'single project passes through to its front page');
  equal(await p.locator('.sf-gait-options [role="option"]').count(), 2, 'both prologue and Part 1 chapter stand in the gait strip');
  ok((await p.locator('.sf-page-now .sf-prose').textContent()).includes('Ines stood beside the low-water stake.'), 'stopped chapter prose shown on the right page');
  await p.close();
});

await check('several projects are a line each with the last words you wrote, resting and finished ones folded, readable in all 11 themes, long titles wrapping', async () => {
  const LONG = 'Superlongunbrokenmanuscripttitlewithoutanyspacesatall'.repeat(2);
  const a = await t.archive({
    title: 'Volume I · Low Water',
    chapters: [
      { n: 1, title: 'The Quay', text: 'Ines stood at the quay while Hale tallied the barrels.' },
      { n: 2, title: 'White Ground', text: 'White ground stretched to the *low-water stake* where Ines measured the ditch. <!-- ask Does Hale arrive before dusk? -->' },
    ],
  });
  async function addWork({ title, kind = 'novel', stage = 'active', text = '' }) {
    const id = (await a.api('POST', '/api/manuscripts', { title, kind })).manuscript.id;
    const d0 = await a.api('GET', `/api/manuscripts/${id}/draft`);
    const base = Object.fromEntries(Object.entries(d0.texts || {}).map(([k, v]) => [k, v.rev]));
    await a.api('PUT', `/api/manuscripts/${id}/draft`, { base, orderRev: d0.orderRev, order: [{ n: 1, title: 'One' }], texts: { '01': text } });
    if (stage !== 'active') await a.api('PATCH', `/api/manuscripts/${id}`, { stage });
    return id;
  }
  await addWork({ title: LONG, text: 'So the notebooks that lasted were rooms you could walk back into in the dark.' });
  await addWork({ title: 'Winter Ferry' });
  await addWork({ title: 'Old Harbour', stage: 'resting', text: 'The harbour slept under the frost.' });
  await addWork({ title: 'Salt Letters', stage: 'finished', text: 'And that was the last of the letters.' });

  const p = await open(a, '#studio/projects', 'proof');
  await p.waitForSelector('.page.studio-projects .sp-list .sp-row');
  const names = () => p.locator('.page.studio-projects > .sp-list .sp-name').allTextContents();
  equal((await names()).length, 3, `three active projects, a line each: ${await names()}`);
  const words = await p.locator('.sp-row', { hasText: 'Volume I' }).locator('.sp-words').textContent();
  ok(words.includes('measured the ditch') && !/ask|<!--|\*/.test(words), `last words of the chapter you were in, as you would read them: ${words}`);
  ok((await p.locator('.sp-row', { hasText: 'Superlong' }).locator('.sp-words').textContent()).includes('in the dark.'), 'each line ends where your writing ends');
  equal(await p.locator('.sp-bar a[href="#studio/new"]').textContent(), 'New');
  equal(await p.locator('.sp-bar a[href="#bring-in"]').textContent(), 'Bring in');

  // Folded: shut until you open it, and it stays open when the page is drawn again
  const fold = p.locator('.sp-quiet > summary');
  equal(await fold.textContent(), 'Resting and finished');
  equal(await p.locator('.sp-quiet .sp-row:visible').count(), 0, 'resting and finished lie folded');
  await fold.focus();
  await p.keyboard.press('Enter');
  equal(await p.locator('.sp-quiet .sp-row:visible').count(), 2, 'the keyboard opens the fold');
  await p.click('.sp-divider-thought');
  await p.waitForSelector('.sp-quick-form');
  equal(await p.locator('.sp-quiet .sp-row:visible').count(), 2, 'what you unfolded stays unfolded');
  await p.click('.sp-quick-cancel');

  const wide = await p.evaluate(() => {
    const page = document.querySelector('.page.studio-projects');
    const name = [...page.querySelectorAll('.sp-row')].find((r) => r.textContent.includes('Superlong'));
    return { over: page.scrollWidth - page.clientWidth, right: name.querySelector('.sp-name').getBoundingClientRect().right, next: name.querySelector('.sp-words').getBoundingClientRect().left };
  });
  ok(wide.over <= 1 && wide.right <= wide.next, `an unbroken title wraps in its own column: ${JSON.stringify(wide)}`);

  const { checked, bad } = await p.evaluate(async () => {
    const { dress } = await import('/ui/js/loader.js');
    const themes = [...document.querySelectorAll('link[data-lazy^="themes/"], link[href^="themes/"]')]
      .map((l) => /themes\/([\w-]+)\//.exec(l.getAttribute('href') || l.dataset.lazy || '')?.[1])
      .filter((x, i, a) => x && a.indexOf(x) === i);
    const cv = document.createElement('canvas'); cv.width = cv.height = 1;
    const ctx2 = cv.getContext('2d');
    const rgb = (c) => { ctx2.clearRect(0, 0, 1, 1); ctx2.fillStyle = c; ctx2.fillRect(0, 0, 1, 1); return [...ctx2.getImageData(0, 0, 1, 1).data.slice(0, 3)]; };
    const lum = ([r, g, b]) => [r, g, b].map((v) => { v /= 255; return v <= 0.03928 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4; }).reduce((s, v, i) => s + v * [0.2126, 0.7152, 0.0722][i], 0);
    const ratio = (a, b) => { const l1 = lum(rgb(a)), l2 = lum(rgb(b)); return (Math.max(l1, l2) + 0.05) / (Math.min(l1, l2) + 0.05); };
    const bad = [];
    let checked = 0;
    for (const th of themes) {
      await dress(th);
      for (const lt of ['day', 'night']) {
        document.documentElement.dataset.theme = th;
        document.documentElement.dataset.light = lt;
        await new Promise((r) => setTimeout(r, 250));
        const ground = getComputedStyle(document.body).backgroundColor;
        for (const sel of ['.sp-name', '.sp-words', '.sp-quiet > summary', '.sp-quiet .sp-name', '.sp-bar-btn']) {
          const el = document.querySelector(sel);
          if (!el) { bad.push(`${th}/${lt} missing ${sel}`); continue; }
          checked++;
          const cr = ratio(getComputedStyle(el).color, ground);
          if (cr < 4.5) bad.push(`${th}/${lt} ${sel}: ${cr.toFixed(2)}`);
        }
      }
    }
    return { checked, bad };
  });
  ok(checked >= 110, `checked all 11 themes, day and night (${checked})`);
  equal(bad.length, 0, `4.5:1 everywhere: ${bad.join('; ')}`);

  // A line leads to that project's page
  await p.locator('.sp-row', { hasText: 'Winter Ferry' }).focus();
  await p.keyboard.press('Enter');
  await p.waitForSelector('.page.studio-front .sf-title');
  equal(await p.locator('.sf-title').textContent(), 'Winter Ferry');
  await p.close();
});

await check('strokes stand to one scale under a title where the front page has its own, and lead to their chapter', async () => {
  const text = (n) => Array.from({ length: n }, (_, i) => `The tide came ${'in and '.repeat(i % 4)}in.`).join(' ');
  const a = await t.archive({ title: 'Long Work', chapters: [{ n: 1, title: 'The Quay', text: text(1100) }, { n: 2, title: 'White Ground', text: text(1100) }, { n: 3, title: 'Later', text: '' }] });
  const id = (await a.api('POST', '/api/manuscripts', { title: 'Short Essay', kind: 'essay' })).manuscript.id;
  const d0 = await a.api('GET', `/api/manuscripts/${id}/draft`);
  await a.api('PUT', `/api/manuscripts/${id}/draft`, { base: Object.fromEntries(Object.entries(d0.texts || {}).map(([k, v]) => [k, v.rev])), orderRev: d0.orderRev, order: [{ n: 1, title: 'One' }], texts: { '01': text(20) } });

  const p = await open(a, `#studio/${t.MS}/home`, 'proof');
  const box = (sel) => p.locator(sel).first().boundingBox();
  await p.waitForSelector('.page.studio-front .sf-title');
  const there = await box('.page.studio-front .sf-title');
  await p.evaluate(() => { location.hash = '#studio/projects'; });
  await p.waitForSelector('.sp-item[data-drawn="strokes"]');
  const here = await box('.page.studio-projects .sf-title');
  equal(await p.locator('.page.studio-projects .sf-title').textContent(), 'Projects');
  ok(Math.abs(here.x - there.x) < 1.5 && Math.abs(here.y - there.y) < 1.5, `the title stands where the front page’s does: ${JSON.stringify([here, there])}`);

  // How far each canvas is painted: the long work fills the width, the essay is a small part of it.
  await p.waitForFunction(() => document.querySelectorAll('.sp-item[data-drawn="strokes"]').length === 2);
  const reach = await p.evaluate(() => [...document.querySelectorAll('.sp-item')].map((li) => {
    const c = li.querySelector('canvas'), d = c.getContext('2d').getImageData(0, 0, c.width, c.height).data;
    let far = 0;
    for (let i = 3; i < d.length; i += 4) if (d[i]) far = Math.max(far, ((i - 3) / 4) % c.width);
    return { name: li.querySelector('.sp-name').textContent, far: far / c.width };
  }));
  const of = (name) => reach.find((r) => r.name === name).far;
  ok(of('Long Work') > 0.9 && of('Short Essay') < 0.15, `one scale: ${JSON.stringify(reach)}`);

  const long = p.locator('.sp-item', { hasText: 'Long Work' });
  const strip = await long.locator('.sp-strokes').boundingBox();
  await p.mouse.move(strip.x + 8, strip.y + strip.height / 2);
  equal(await long.locator('.sp-words').textContent(), '1 · The Quay');
  await p.mouse.click(strip.x + 8, strip.y + strip.height / 2);
  await p.waitForSelector('.writing-page .cm-content');
  await p.waitForFunction((h) => location.hash === h, `#studio/${t.MS}/01`);

  await p.evaluate(() => { location.hash = '#studio/projects'; });
  await p.waitForSelector('.sp-item[data-drawn="strokes"]');
  await long.locator('.sp-row').focus();
  await p.keyboard.press('ArrowRight');
  await p.keyboard.press('ArrowRight');
  await p.keyboard.press('ArrowRight');
  equal(await long.locator('.sp-words').textContent(), '3 · Later', 'Right goes along the chapters and stops at the last');
  await p.keyboard.press('ArrowLeft');
  await p.keyboard.press('Enter');
  await p.waitForFunction((h) => location.hash === h, `#studio/${t.MS}/02`);
  await p.close();
});

await check('with only resting and finished ones they are unfolded, and with none it is the blank first page', async () => {
  const a = await t.archive({ title: 'Old Harbour', chapters: [{ n: 1, title: 'One', text: 'The harbour slept.' }] });
  await a.api('PATCH', `/api/manuscripts/${t.MS}`, { stage: 'resting' });
  const id = (await a.api('POST', '/api/manuscripts', { title: 'Salt Letters', kind: 'novel' })).manuscript.id;
  await a.api('PATCH', `/api/manuscripts/${id}`, { stage: 'finished' });
  const p = await open(a);
  await p.waitForSelector('.sp-quiet .sp-row:visible');
  equal(await p.locator('.sp-quiet .sp-row:visible').count(), 2, 'nothing else to show, so they are open');
  await p.close();

  const empty = await t.archive(null);
  const q = await open(empty);
  await q.waitForSelector('.blank-sheet');
  equal(await q.evaluate(() => location.hash), '#studio');
  equal(await q.locator('.page.studio-projects').count(), 0);
  await q.close();
});

// A second work beside the archive's own, with these chapters' texts.
async function another(a, title, texts) {
  const id = (await a.api('POST', '/api/manuscripts', { title })).manuscript.id;
  const d0 = await a.api('GET', `/api/manuscripts/${id}/draft`);
  await a.api('PUT', `/api/manuscripts/${id}/draft`, { base: Object.fromEntries(Object.entries(d0.texts || {}).map(([k, v]) => [k, v.rev])), orderRev: d0.orderRev, order: texts.map((_, i) => ({ n: i + 1, title: `Chapter ${i + 1}` })), texts: Object.fromEntries(texts.map((x, i) => [String(i + 1).padStart(2, '0'), x])) });
  return id;
}
const sentences = (n) => Array.from({ length: n }, (_, i) => `The tide came ${'in and '.repeat(i % 4)}in.`).join(' ');
// What is painted in a work's canvas: how far right and how far down it begins, in the page's pixels.
const painted = (p, title) => p.locator('.sp-item', { hasText: title }).evaluate((li) => {
  const c = li.querySelector('canvas'), d = c.getContext('2d').getImageData(0, 0, c.width, c.height).data, dpr = c.width / c.clientWidth;
  let far = 0, top = c.height;
  for (let i = 3; i < d.length; i += 4) if (d[i]) { far = Math.max(far, ((i - 3) / 4) % c.width); top = Math.min(top, Math.floor((i - 3) / 4 / c.width)); }
  const strip = li.querySelector('.sp-strokes').getBoundingClientRect(), name = li.querySelector('.sp-row').getBoundingClientRect();
  return { wide: (far + 1) / dpr - 12, far: far / c.width, gap: strip.top + top / dpr - name.bottom, height: strip.height };
});

await check('the strokes of a very short work stand under its own title, not at the foot of a tall strip', async () => {
  const a = await t.archive({ title: 'Long Work', chapters: [{ n: 1, title: 'The Quay', text: sentences(900) }] });
  await another(a, 'Short Essay', ['One sentence.']);
  const p = await open(a);
  await p.waitForFunction(() => document.querySelectorAll('.sp-item[data-drawn="strokes"]').length === 2);
  const essay = await painted(p, 'Short Essay'), long = await painted(p, 'Long Work');
  ok(essay.gap >= 0 && essay.gap < 16 && essay.height < 40 && essay.wide >= 8, `the essay: ${JSON.stringify(essay)}`);
  ok(long.gap >= 0 && long.gap < 16 && long.height > 120, `the long one keeps its height: ${JSON.stringify(long)}`);
  await p.close();
});

await check('a letter’s new remarks show on the page without a change to the text, while it stands and on coming back', async () => {
  const a = await t.archive({ title: 'Long Work', chapters: [{ n: 1, title: 'The Quay', text: 'Ines counted the barrels twice. Hale did not wait for her.' }] });
  await another(a, 'Winter Ferry', ['The ferry was late.']);
  const p = await open(a);
  // A remark's mark is the only bar seven pixels high.
  await p.evaluate(() => {
    const proto = Object.getPrototypeOf(document.createElement('canvas').getContext('2d')), fill = proto.fillRect;
    window.marks = new Set();
    proto.fillRect = function (x, y, w, h) { if (h === 7) window.marks.add(this.canvas.closest('.sp-item').querySelector('.sp-name').textContent); return fill.call(this, x, y, w, h); };
  });
  await p.waitForFunction(() => document.querySelectorAll('.sp-item[data-drawn="strokes"]').length === 2);
  equal(await p.evaluate(() => window.marks.size), 0, 'no letter yet');
  const letter = (id) => {
    fs.mkdirSync(path.join(a.at, 'letters'), { recursive: true });
    const raw = fs.readFileSync(a.file(1), 'utf8');
    fs.writeFileSync(path.join(a.at, 'letters', `${id}.json`), JSON.stringify({ id, date: id.slice(2, 12), at: new Date().toISOString(), ended: new Date().toISOString(), agent: 'claude', state: 'done', about: { chapters: [1] }, cold: false, seen: true, letter: 'The count is right.', read: {}, reading: { remarks: [{ id: 'r1', kind: 'fails', state: 'open', says: 'Twice?', n: 1, place: anchor(raw, 0, 5, false) }], laws: [], dropped: [] } }));
  };
  letter('l-2026-12-30-1a2b3c');
  await p.waitForFunction(() => window.marks.has('Long Work'));
  await p.evaluate(() => { location.hash = '#studio/new'; });
  await p.waitForSelector('.page.studio-projects', { state: 'detached' });
  await p.evaluate(() => { window.marks.clear(); location.hash = '#studio/projects'; });
  await p.waitForFunction(() => window.marks.has('Long Work'));
  await p.close();
});

await check('a work of three hundred chapters gives up its gaps, and does not press the others to nothing', async () => {
  const a = await t.archive({ title: 'Many Small', chapters: Array.from({ length: 300 }, (_, i) => ({ n: i + 1, title: `${i + 1}`, text: sentences(12) })) });
  await another(a, 'A Normal Novel', Array.from({ length: 5 }, () => sentences(600)));
  const p = await open(a);
  await p.setViewportSize({ width: 1280, height: 800 });
  await p.waitForFunction(() => document.querySelectorAll('.sp-item[data-drawn="strokes"]').length === 2, null, { timeout: 30000 });
  const many = await painted(p, 'Many Small'), normal = await painted(p, 'A Normal Novel');
  ok(normal.far > 0.5, `the novel keeps its length: ${JSON.stringify(normal)}`);
  ok(many.far > 0.5 && many.far <= 1, `the three hundred fit: ${JSON.stringify(many)}`);
  // The last chapter is drawn inside the page, not past its edge.
  await p.locator(".sp-item", { hasText: "Many Small" }).locator(".sp-row").focus();
  for (let i = 0; i < 300; i += 1) await p.keyboard.press('ArrowRight');
  equal(await p.locator('.sp-item', { hasText: 'Many Small' }).locator('.sp-words').textContent(), '300 · 300');
  ok((await p.evaluate(() => { const r = document.querySelector('.page.studio-projects'); return r.scrollWidth - r.clientWidth; })) <= 1, 'no sideways scroll');
  await p.close();
});

await t.finish();
