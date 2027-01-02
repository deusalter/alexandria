// All Projects desk (#studio/projects):
// - 1 project passes directly into Studio Home (and ungrouped prologue aligns with named Part 1)
// - Several active projects lie together on the desk (first is the one you were in last, never alone on top),
//   each showing its last lines (with italics), how far it is, what changed lately, and the next thing left open,
//   plus live work tabs, pinned thought slip, and calm hairline ledger for resting and finished projects.
import fs from 'node:fs';
import path from 'node:path';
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

await check('several projects lie together on one desk with last lines, progress, recent change, next open item, contrast across all 11 themes, and quiet ledger', async () => {
  const a = await t.archive({
    title: 'Volume I · Low Water',
    chapters: [
      { n: 1, title: 'The Quay', text: 'Ines stood at the quay while Hale tallied the barrels beside Corviston.' },
      { n: 2, title: 'White Ground', text: 'White ground stretched to the *low-water stake* where Ines measured the ditch. <!-- ask Does Hale arrive before dusk? -->' },
      { n: 3, title: 'The Tally', text: '' },
    ],
  });
  await a.api('PATCH', `/api/manuscripts/${t.MS}`, { targetWords: 12000 });
  await a.api('POST', '/api/notes/file', { folder: 'The Salt Assize', title: 'Ines', content: '# Ines\n\nDeputy assessor.' });
  await a.api('PUT', `/api/manuscripts/${t.MS}/belongs`, { folders: ['The Salt Assize'], showFirst: false });
  await a.api('PUT', `/api/manuscripts/${t.MS}/plans/3`, { status: 'planned', plan: 'Ines opens the locked press.' });

  async function addWork({ title, kind = 'novel', folder = null, stage = 'active', chTitle = 'One', text = '', plan = null }) {
    const id = (await a.api('POST', '/api/manuscripts', { title, kind })).manuscript.id;
    const d0 = await a.api('GET', `/api/manuscripts/${id}/draft`);
    const base = Object.fromEntries(Object.entries(d0.texts || {}).map(([k, v]) => [k, v.rev]));
    await a.api('PUT', `/api/manuscripts/${id}/draft`, { base, orderRev: d0.orderRev, order: [{ n: 1, title: chTitle }], texts: { '01': text } });
    if (plan) await a.api('PUT', `/api/manuscripts/${id}/plans/1`, plan);
    if (folder) await a.api('PUT', `/api/manuscripts/${id}/belongs`, { folders: [folder], showFirst: false });
    if (stage !== 'active') await a.api('PATCH', `/api/manuscripts/${id}`, { stage });
    return id;
  }

  await addWork({ title: 'Volume II · Spring Tide', kind: 'novel', folder: 'The Salt Assize', chTitle: 'The Melt', plan: { status: 'planned', plan: 'Ines returns.' } });
  await addWork({ title: 'The Salt Assize (Film)', kind: 'screenplay', folder: 'The Salt Assize', chTitle: 'Act I', text: 'EXT. QUAY. Ines watches the barge.' });
  await addWork({ title: 'Against Frictionless Reading', kind: 'essay', chTitle: 'Memory as Geography', text: 'So the notebooks that lasted were *rooms* you could walk back into in the dark.', plan: { status: 'drafted', questions: ['Is the library analogy too neat?'] } });
  await addWork({ title: 'Winter Ferry', kind: 'novel', chTitle: '', plan: { status: 'thought', questions: ['What stays on the pier when the last winter ferry leaves?'] } });

  // Touch Volume I last so The Salt Assize is the leading project on the desk
  const v1 = await a.api('GET', `/api/manuscripts/${t.MS}/draft`);
  const v1Base = Object.fromEntries(Object.entries(v1.texts || {}).map(([k, v]) => [k, v.rev]));
  await a.api('PUT', `/api/manuscripts/${t.MS}/draft`, {
    base: v1Base,
    orderRev: v1.orderRev,
    order: v1.manuscript.chapters.map((c) => ({ n: c.n, title: c.title })),
    texts: { '02': 'White ground stretched to the *low-water stake* where Ines and Hale measured the ditch beside Corviston. <!-- ask Does Hale arrive before dusk? -->' },
  });

  const p = await open(a, '#studio/projects');
  await p.waitForSelector('.page.studio.studio-projects .sp-desk .sp-folio');

  equal(await p.locator('.sp-head').count(), 0, 'no redundant Studio · N projects header');
  equal(await p.locator('.sp-hero').count(), 0, 'first project is never isolated alone in a hero band on top');
  ok((await p.locator('.sp-divider-new').textContent()).includes('New project'), 'New project sits on quiet top edge');

  // First project lies side by side with the second project on the desk (same top row)
  const layout = await p.evaluate(() => {
    const folios = [...document.querySelectorAll('.sp-desk .sp-folio')].map((el) => {
      const r = el.getBoundingClientRect();
      return { title: el.querySelector('.sp-folio-title')?.textContent?.trim(), isLast: el.classList.contains('is-last'), left: Math.round(r.left), top: Math.round(r.top), width: Math.round(r.width) };
    });
    return folios;
  });
  equal(layout.length, 3, 'three active projects lie on the desk');
  equal(layout[0].isLast, true, 'first folio is marked as the lead project');
  ok(Math.abs(layout[0].top - layout[1].top) <= 6 && layout[1].left > layout[0].left, `first and second projects lie side by side on the desk: ${JSON.stringify(layout)}`);

  // First project shows formatted italics, progress against target, latest change, and open mark
  const firstText = await p.locator('.sp-folio').first().textContent();
  ok(firstText.includes('of 12,000 words'), `how far line shows target progress: ${firstText}`);
  ok(firstText.includes('Lately'), `first folio shows what changed lately: ${firstText}`);
  ok(firstText.includes('Does Hale arrive before dusk?'), `first folio shows open ask mark: ${firstText}`);
  ok((await p.locator('.sp-folio').first().locator('.sp-leaf-prose em').count()) >= 1, 'last lines preserve formatted italics');

  // Multi-work tabs keep project order and switch live
  const tabs = await p.locator('.sp-work-tab').allTextContents();
  equal(tabs.length, 3, 'all 3 works of shared project shown');
  ok(tabs[0].includes('Volume I') && tabs[1].includes('Volume II') && tabs[1].includes('planned') && tabs[2].includes('Film'), `works keep project order: ${tabs.join(' | ')}`);
  await p.locator('.sp-work-tab').nth(1).click();
  ok((await p.locator('.sp-folio').first().textContent()).includes('Ines returns.'), 'clicking a work tab switches that project live');
  await p.locator('.sp-work-tab').nth(0).click();

  // Essay project shows real last lines and its open plan question; thought-only project shows pinned thought slip
  const essayFolio = p.locator('.sp-folio', { hasText: 'Against Frictionless Reading' });
  ok((await essayFolio.textContent()).includes('walk back into'), 'essay folio shows real last lines');
  ok((await essayFolio.textContent()).includes('library analogy'), 'essay folio shows open plan question');
  ok((await p.locator('.sp-thought-text').textContent()).includes('winter ferry'), 'thought-only project shows pinned thought slip');

  // Contrast check across all 11 themes, day and night: >= 4.5:1 on paper leaves, thought slips, titles, and ledger lines
  const { checked: contrastChecked, bad: contrastFailures } = await p.evaluate(async () => {
    const { dress } = await import('/ui/js/loader.js');
    const themes = [...document.querySelectorAll('link[data-lazy^="themes/"], link[href^="themes/"]')]
      .map((l) => /themes\/([\w-]+)\//.exec(l.getAttribute('href') || l.dataset.lazy || '')?.[1])
      .filter((x, i, a) => x && a.indexOf(x) === i);
    const cv = document.createElement('canvas'); cv.width = cv.height = 1;
    const ctx2 = cv.getContext('2d');
    const rgb = (c) => { ctx2.clearRect(0, 0, 1, 1); ctx2.fillStyle = c; ctx2.fillRect(0, 0, 1, 1); return [...ctx2.getImageData(0, 0, 1, 1).data.slice(0, 3)]; };
    const lum = ([r, g, b]) => [r, g, b].map((v) => { v /= 255; return v <= 0.03928 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4; }).reduce((s, v, i) => s + v * [0.2126, 0.7152, 0.0722][i], 0);
    const ratio = (a, b) => { const l1 = lum(rgb(a)), l2 = lum(rgb(b)); return (Math.max(l1, l2) + 0.05) / (Math.min(l1, l2) + 0.05); };
    const opaqueBg = (el, fallback) => {
      for (let cur = el; cur; cur = cur.parentElement) {
        const bg = getComputedStyle(cur).backgroundColor;
        if (bg && bg !== 'transparent' && bg !== 'rgba(0, 0, 0, 0)') return bg;
      }
      return fallback;
    };
    const bad = [];
    let checked = 0;
    for (const th of themes) {
      await dress(th);
      for (const lt of ['day', 'night']) {
        document.documentElement.dataset.theme = th;
        document.documentElement.dataset.light = lt;
        await new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r)));
        const ground = getComputedStyle(document.body).backgroundColor;
        const checks = [
          ['leaf-prose', '.sp-leaf-prose', '.sp-leaf-front'],
          ['leaf-head', '.sp-leaf-head', '.sp-leaf-front'],
          ['thought-text', '.sp-thought-text', '.sp-thought-slip'],
          ['folio-title', '.sp-folio-title', null],
          ['ledger-line', '.sp-line-body', null],
          ['meta-line', '.sp-far .sp-meta', null],
        ];
        for (const [name, fgSel, bgSel] of checks) {
          const fgEl = document.querySelector(fgSel), bgEl = bgSel ? document.querySelector(bgSel) : null;
          if (!fgEl) { bad.push(`${th}/${lt} missing ${name}`); continue; }
          const fg = getComputedStyle(fgEl).color;
          const bg = bgEl ? opaqueBg(bgEl, ground) : ground;
          checked++;
          const cr = ratio(fg, bg);
          if (cr < 4.5) bad.push(`${th}/${lt} ${name}: ${cr.toFixed(2)} (${fg} on ${bg})`);
        }
      }
    }
    document.documentElement.dataset.theme = 'mordant';
    document.documentElement.dataset.light = 'day';
    return { checked, bad };
  });
  ok(contrastChecked >= 132, `checked all 11 themes x day/night x 6 surfaces (${contrastChecked})`);
  equal(contrastFailures.length, 0, `all 11 themes day/night meet 4.5:1 contrast: ${contrastFailures.join('; ')}`);

  // Add 7 resting/finished projects to verify 10-project quiet ledger
  for (let i = 1; i <= 7; i++) {
    await addWork({ title: `Archive Piece ${i}`, kind: 'essay', stage: i <= 3 ? 'resting' : 'finished', text: 'Quiet archive text.' });
  }
  await p.evaluate(() => { location.hash = '#studio/projects?s=10'; });
  await p.waitForSelector('.sp-quiet-row');
  equal(await p.locator('.sp-quiet-row').count(), 7, '7 resting and finished rows in quiet ledger');
  equal(await p.locator('.sp-quiet-row .sp-micro').count(), 7, 'micro strips stay in Resting and finished ledger');
  await p.close();
});

await check('asked answers show say (not your question under the agent name), running work is phrased honestly, long unbroken titles wrap, and empty Chapter 1 appears once', async () => {
  const a = await t.archive({
    title: 'Superlongunbrokenmanuscripttitlewithoutanyspacesatall',
    chapters: [
      { n: 1, title: 'Low Water', text: 'Clara walked along the wet stone of the breakwater.' },
      { n: 2, title: 'White Ground', text: 'Hale checked the salt ledger before dusk.' },
    ],
  });

  // Second project with a genuinely empty first chapter (no prose, no plan, no thought)
  const emptyId = (await a.api('POST', '/api/manuscripts', { title: 'Empty Draft', kind: 'novel' })).manuscript.id;
  const ed0 = await a.api('GET', `/api/manuscripts/${emptyId}/draft`);
  const eBase = Object.fromEntries(Object.entries(ed0.texts || {}).map(([k, v]) => [k, v.rev]));
  await a.api('PUT', `/api/manuscripts/${emptyId}/draft`, { base: eBase, orderRev: ed0.orderRev, order: [{ n: 1, title: '' }], texts: { '01': '' } });

  // Write a real finished asked record for the first manuscript (newer than chapter edits)
  const askedDir = path.join(a.dir, 'manuscripts', t.MS, 'asked');
  fs.mkdirSync(askedDir, { recursive: true });
  const nowIso = new Date(Date.now() + 60_000).toISOString();
  fs.writeFileSync(path.join(askedDir, 'a-0001.json'), JSON.stringify({
    id: 'a-0001',
    agent: 'claude',
    asked: nowIso,
    ended: nowIso,
    state: 'done',
    ask: 'Does Hale know about the October page?',
    say: 'Hale cannot know yet: the page goes missing after his shift ends.',
    about: { n: 2 },
    changes: [],
    pages: [],
    gone: [],
  }));

  const p = await open(a, '#studio/projects', 'proof');
  await p.waitForSelector('.page.studio.studio-projects .sp-desk .sp-folio');

  // 1. Finished asked record displays Claude's `say` answer, never the user's question under Claude's name
  const firstLately = await p.locator('.sp-folio', { hasText: 'Superlongunbroken' }).locator('.sp-line.is-lately').textContent();
  ok(firstLately.includes('Claude · Hale cannot know yet'), `expected agent answer in Lately line, got: ${firstLately}`);
  ok(!firstLately.includes('Does Hale know'), `must not show user question under Claude's name: ${firstLately}`);

  // 2. Unbroken long word title stays inside its own column and never overlaps Continue or the neighbouring folio
  const geom = await p.evaluate(() => {
    const folios = [...document.querySelectorAll('.sp-desk .sp-folio')];
    const f0 = folios[0].getBoundingClientRect();
    const t0 = folios[0].querySelector('.sp-folio-title').getBoundingClientRect();
    const btn0 = folios[0].querySelector('.sp-continue-btn, .sp-continue-quiet').getBoundingClientRect();
    const f1 = folios[1].getBoundingClientRect();
    return {
      titleRight: Math.round(t0.right),
      folioRight: Math.round(f0.right),
      btnLeft: Math.round(btn0.left),
      nextLeft: Math.round(f1.left),
      titleLines: t0.height,
      overflowX: document.querySelector('.page.studio-projects').scrollWidth - document.querySelector('.page.studio-projects').clientWidth,
    };
  });
  ok(geom.titleRight <= geom.btnLeft + 1, `long unbroken title overlapped Continue button: ${JSON.stringify(geom)}`);
  ok(geom.titleRight <= geom.folioRight + 1 && geom.titleRight <= geom.nextLeft, `long unbroken title spilled into next project: ${JSON.stringify(geom)}`);
  ok(geom.overflowX <= 1, `long unbroken title caused horizontal overflow: ${JSON.stringify(geom)}`);

  // 3. Empty first chapter says "Chapter 1" once, not three times
  const emptyText = await p.locator('.sp-folio', { hasText: 'Empty Draft' }).textContent();
  const ch1Hits = (emptyText.match(/Chapter 1/g) || []).length;
  equal(ch1Hits, 1, `empty first chapter should mention "Chapter 1" once, got ${ch1Hits} in: ${emptyText}`);

  // 4. Running asked record is phrased honestly ("Claude is working on …"), never as Claude speaking your question
  await p.route('**/api/studio/projects*', async (route) => {
    const res = await route.fetch();
    const data = await res.json();
    const first = data.projects.find((x) => x.id === t.MS);
    if (first) {
      first.recentChange = { kind: 'running', who: 'Claude', agent: 'claude', n: 2, id: 'a-0002', text: 'Does Hale know about the October page?', atMs: Date.now(), at: new Date().toISOString() };
    }
    await route.fulfill({ response: res, json: data });
  });
  await p.evaluate(() => { location.hash = '#studio/projects?run=1'; });
  await p.waitForSelector('.sp-line.is-lately.is-running');
  const runningLine = await p.locator('.sp-line.is-lately.is-running').textContent();
  ok(runningLine.includes('Claude is working on “Does Hale know about the October page?”'), `running line must clearly distinguish work in progress from an answer: ${runningLine}`);
  ok(!runningLine.includes('Claude: Does Hale know'), `running line must not read as Claude speaking your question: ${runningLine}`);

  await p.close();
});

await t.finish();
