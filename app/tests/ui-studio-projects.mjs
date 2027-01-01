// All Projects desk (#studio/projects):
// - 1 project passes directly into Studio Home (and ungrouped prologue aligns with named Part 1)
// - Several active projects lie together on the desk (first is the one you were in last, never alone on top),
//   each showing its last lines (with italics), how far it is, what changed lately, and the next thing left open,
//   plus live work tabs, pinned thought slip, and calm hairline ledger for resting and finished projects.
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

await check('1 project opens the dashboard with the prologue, Part 1 and its notes', async () => {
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
  await p.waitForSelector('.tb-folio h3');
  equal(await p.locator('.tb-part-tab').count(), 2, 'the prologue and Part 1 both have tabs');
  equal(await p.locator('.tb-folio h3 small').textContent(), '40', 'all research notes counted');
  const shownNotes = await p.locator('.tb-folio > a:visible').count();
  ok(shownNotes >= 2 && shownNotes <= 5, `newest notes shown within room (${shownNotes})`);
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

await t.finish();
