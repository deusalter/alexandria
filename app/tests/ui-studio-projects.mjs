// All Projects page (#studio/projects):
// - 1 project passes directly into Studio Home (and ungrouped prologue aligns with named Part 1)
// - 3 projects: full-width hero sheets, no "Studio · N projects" bar, thread names at each tail,
//   works in project order with live tab switching, active leaves with no micro-bars, pinned thought slip
// - 10 projects: resting and finished projects appear in the calm hairline ledger with micro strips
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

await check('1 project opens Studio Home directly and aligns an ungrouped prologue with Part 1', async () => {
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
  await p.waitForSelector('.page.studio.studio-home .sh-chapter');
  equal(await p.locator('.page.studio.studio-projects').count(), 0, '1 project skips All Projects page');

  const ys = await p.evaluate(() => [...document.querySelectorAll('.sh-chapter .sh-sheet')].map((el) => Math.round(el.getBoundingClientRect().top)));
  equal(ys.length, 2, 'two chapter sheets rendered');
  ok(Math.abs(ys[0] - ys[1]) <= 1, `prologue sheet aligns with Part 1 sheet (${ys[0]} vs ${ys[1]})`);

  // Folder pagination: 40 notes shows 30 + "10 more" in place; Find with 40 matches shows 24 + "16 more" in place
  await p.click('.sh-folder-line:has-text("Research")');
  await p.waitForSelector('.sh-folder-contents .sh-note-card');
  equal(await p.locator('.sh-folder-contents .sh-note-card').count(), 30, 'folder initially shows 30 notes');
  equal((await p.locator('.sh-folder-contents .sh-more-notes').textContent()).trim(), '10 more', 'folder shows exact remaining count');
  await p.click('.sh-folder-contents .sh-more-notes');
  equal(await p.locator('.sh-folder-contents .sh-note-card').count(), 40, 'clicking more reveals remaining notes in place');
  equal(await p.locator('.sh-folder-contents .sh-more-notes').count(), 0, 'more line disappears when all shown');

  await p.fill('.sh-note-find', 'Roll');
  await p.waitForSelector('.sh-notes-list .sh-note-card');
  equal(await p.locator('.sh-notes-list .sh-note-card').count(), 24, 'Find initially shows 24 matches');
  equal((await p.locator('.sh-notes-list .sh-more-notes').textContent()).trim(), '16 more', 'Find shows exact remaining match count');
  await p.click('.sh-notes-list .sh-more-notes');
  equal(await p.locator('.sh-notes-list .sh-note-card').count(), 40, 'clicking more reveals remaining Find matches in place');
  const stickyPos = await p.evaluate(() => ({
    plan: getComputedStyle(document.querySelector('.sh-pane-plan')).position,
    findWrap: getComputedStyle(document.querySelector('.sh-notes-sticky')).position,
  }));
  equal(stickyPos.plan, 'sticky', 'chapter pane stays in sight while notes scroll');
  equal(stickyPos.findWrap, 'sticky', 'Find stays in sight while notes scroll');
  await p.close();
});

await check('3 and 10 projects render hero sheets with tail thread labels, ordered work tabs, active leaves, thought slip, and quiet ledger', async () => {
  const a = await t.archive({
    title: 'Volume I · Low Water',
    chapters: [
      { n: 1, title: 'The Quay', text: 'Ines stood at the quay while Hale tallied the barrels beside Corviston.' },
      { n: 2, title: 'White Ground', text: 'White ground stretched to the low-water stake where Ines measured the ditch.' },
      { n: 3, title: 'The Tally', text: '' },
    ],
  });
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
  await addWork({ title: 'Against Frictionless Reading', kind: 'essay', chTitle: 'Memory as Geography', text: 'So the notebooks that lasted were rooms you could walk back into in the dark' });
  await addWork({ title: 'Winter Ferry', kind: 'novel', chTitle: '', plan: { status: 'thought', questions: ['What stays on the pier when the last winter ferry leaves?'] } });

  // Touch Volume I last so The Salt Assize is the leading project and its threads are built
  const v1 = await a.api('GET', `/api/manuscripts/${t.MS}/draft`);
  const v1Base = Object.fromEntries(Object.entries(v1.texts || {}).map(([k, v]) => [k, v.rev]));
  await a.api('PUT', `/api/manuscripts/${t.MS}/draft`, {
    base: v1Base,
    orderRev: v1.orderRev,
    order: v1.manuscript.chapters.map((c) => ({ n: c.n, title: c.title })),
    texts: { '02': 'White ground stretched to the low-water stake where Ines and Hale measured the ditch beside Corviston.' },
  });
  await a.api('GET', `/api/manuscripts/${t.MS}/people?now=1`);

  const p = await open(a, '#studio/projects');
  await p.waitForSelector('.page.studio.studio-projects .sp-hero');
  await p.waitForSelector('.sp-sew-name');

  equal(await p.locator('.sp-head').count(), 0, 'no redundant Studio · N projects header');
  equal(await p.locator('.sp-hero-threads-key').count(), 0, 'no separate thread key');
  ok((await p.locator('.sp-divider-new').textContent()).includes('New project'), 'New project sits on divider line');
  ok((await p.locator('.sp-sew-name').count()) >= 1, 'thread names stand at the end of their own threads');

  const tabs = await p.locator('.sp-work-tab').allTextContents();
  equal(tabs.length, 3, 'all 3 works of shared project shown');
  ok(tabs[0].includes('Volume I') && tabs[1].includes('Volume II') && tabs[1].includes('planned') && tabs[2].includes('Film'), `works keep project order with honest labels: ${tabs.join(' | ')}`);

  // Clicking Volume II switches the hero sheets live, then return to Volume I (drafted sheets + sewn threads)
  await p.locator('.sp-work-tab').nth(1).click();
  ok((await p.locator('.sp-hero-strip').textContent()).includes('The Melt'), 'clicking a work tab switches hero sheets');
  await p.locator('.sp-work-tab').nth(0).click();
  await p.waitForSelector('.sp-sheet.form-draft .sp-stopped-mark');
  await p.waitForSelector('.sp-sew-name.is-first');

  // Contrast check across all 11 themes, day and night: leaf-paper words and first sewn thread name >= 4.5:1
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
          ['draft-body', '.sp-sheet.form-draft .sp-sheet-body', '.sp-sheet.form-draft', 'color'],
          ['draft-foot', '.sp-sheet.form-draft .sp-sheet-foot', '.sp-sheet.form-draft', 'color'],
          ['draft-here', '.sp-sheet.form-draft .sp-stopped-mark', '.sp-sheet.form-draft', 'color'],
          ['leaf-prose', '.sp-leaf-prose', '.sp-leaf-front', 'color'],
          ['thought-text', '.sp-thought-text', '.sp-thought-slip', 'color'],
          ['sew-first', '.sp-sew-name.is-first', null, 'fill'],
        ];
        for (const [name, fgSel, bgSel, prop] of checks) {
          const fgEl = document.querySelector(fgSel), bgEl = bgSel ? document.querySelector(bgSel) : null;
          if (!fgEl) { bad.push(`${th}/${lt} missing ${name}`); continue; }
          const fg = getComputedStyle(fgEl)[prop];
          const bg = bgEl ? getComputedStyle(bgEl).backgroundColor : ground;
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

  // Active projects below: no micro-bars, real leaf prose, pinned thought slip
  equal(await p.locator('.sp-active-grid .sp-micro').count(), 0, 'no tiny micro-bars under active project titles');
  ok((await p.locator('.sp-leaf-prose').textContent()).includes('walk back into'), 'active leaf shows real last sentences');
  ok((await p.locator('.sp-thought-text').textContent()).includes('winter ferry'), 'thought-only project shows pinned thought slip');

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

await check('saved chapter drives Continue/Here, stays visible in long strips at 1920 and 1280, and stage click before blur PUT keeps typed plan text', async () => {
  const chs = Array.from({ length: 10 }, (_, i) => ({ n: i + 1, title: `Chapter ${i + 1}`, text: `Draft prose for chapter ${i + 1}.` }));
  const a = await t.archive({ title: 'Long Novel', chapters: chs });
  const otherId = (await a.api('POST', '/api/manuscripts', { title: 'Side Essay', kind: 'essay' })).manuscript.id;
  const d0 = await a.api('GET', `/api/manuscripts/${otherId}/draft`);
  const base = Object.fromEntries(Object.entries(d0.texts || {}).map(([k, v]) => [k, v.rev]));
  await a.api('PUT', `/api/manuscripts/${otherId}/draft`, { base, orderRev: d0.orderRev, order: [{ n: 1, title: 'Note' }], texts: { '01': 'Short essay.' } });

  // Touch Long Novel last so it leads, and save place at chapter 9 (beyond first 8 sheets!)
  const v1 = await a.api('GET', `/api/manuscripts/${t.MS}/draft`);
  const v1Base = Object.fromEntries(Object.entries(v1.texts || {}).map(([k, v]) => [k, v.rev]));
  await a.api('PUT', `/api/manuscripts/${t.MS}/draft`, { base: v1Base, orderRev: v1.orderRev, order: chs.map((c) => ({ n: c.n, title: c.title })), texts: { '01': 'Updated chapter 1 prose.' } });

  const p = await open(a, '#studio/projects');
  await p.evaluate(async (msId) => {
    const { store } = await import('/ui/js/store.js');
    store.set('place.' + msId, { n: 9, kind: 'chapter', at: 0 });
    store.set('last.studio', `${msId}/09`);
    location.hash = '#studio/projects?p=9';
  }, t.MS);
  await p.waitForFunction(() => document.querySelector('.sp-continue-btn')?.textContent?.includes('Chapter 9'));
  equal(await p.locator('.sp-sheet-col.is-stopped .sp-sheet-no').textContent(), '9', 'stopped chapter 9 stays visible and marked Here at 1920px');

  await p.setViewportSize({ width: 1280, height: 800 });
  await p.waitForFunction(() => document.querySelectorAll('.sp-sheet-col').length === 6);
  equal(await p.locator('.sp-sheet-col.is-stopped .sp-sheet-no').textContent(), '9', 'stopped chapter 9 stays visible and marked Here at 1280px');

  // Stage click while blur PUT is still in flight preserves typed plan text across 409 conflict
  await p.evaluate((msId) => { location.hash = `#studio/${msId}/home?ch=1`; }, t.MS);
  await p.waitForSelector('.sh-plan-text');
  await p.locator('.sh-plan-text').focus();
  await a.api('PUT', `/api/manuscripts/${t.MS}/plans/1`, { status: 'planned', plan: 'Remote window text.' });
  await p.waitForTimeout(250);

  let putCount = 0;
  await p.route(`**/api/manuscripts/${t.MS}/plans/1`, async (route) => {
    if (route.request().method() === 'PUT' && ++putCount === 1) {
      await new Promise((r) => setTimeout(r, 140));
    }
    await route.continue();
  });

  await p.fill('.sh-plan-text', 'Unsaved local words before stage click.');
  await p.click('.sh-status-btn:has-text("Drafted")');
  await p.waitForSelector('.sh-plan-conflict');
  equal(await p.locator('.sh-plan-text').inputValue(), 'Unsaved local words before stage click.', 'typed words stay in textarea after overlapping blur+stage conflict');
  await p.unroute(`**/api/manuscripts/${t.MS}/plans/1`);
  await p.click('.sh-plan-conflict-btn:has-text("Keep mine")');
  await p.waitForFunction(() => !document.querySelector('.sh-plan-conflict'));
  const saved = (await a.api('GET', `/api/manuscripts/${t.MS}/plans`)).plans['01'];
  equal(saved.plan, 'Unsaved local words before stage click.', 'Keep mine saves typed words');
  equal(saved.status, 'drafted', 'Keep mine saves clicked stage');

  // Leaving Studio Home while a plan autosave PUT is in flight still flushes subsequent queued edits to disk
  await p.evaluate((msId) => { location.hash = `#studio/${msId}/home?ch=2`; }, t.MS);
  await p.waitForSelector('.sh-plan-text');
  let releaseFirst, markFirst, markBothSaved;
  const firstHeld = new Promise((r) => { markFirst = r; });
  const bothSaved = new Promise((r) => { markBothSaved = r; });
  let ch2Puts = 0, ch2Resp = 0;
  const onResp = (r) => {
    if (r.url().includes(`/api/manuscripts/${t.MS}/plans/2`) && r.request().method() === 'PUT') {
      if (++ch2Resp >= 2) markBothSaved();
    }
  };
  p.on('response', onResp);
  await p.route(`**/api/manuscripts/${t.MS}/plans/2`, async (route) => {
    if (route.request().method() === 'PUT' && ++ch2Puts === 1) {
      markFirst();
      await new Promise((r) => { releaseFirst = r; });
    }
    await route.continue();
  });

  await p.fill('.sh-plan-text', 'First');
  await firstHeld;
  await p.fill('.sh-plan-text', 'First and second');
  await p.click('.sh-continue-btn');
  await p.waitForSelector('.writing-page .cm-content');
  releaseFirst?.();
  await bothSaved;
  p.off('response', onResp);
  await p.unroute(`**/api/manuscripts/${t.MS}/plans/2`);
  const ch2AfterLeave = (await a.api('GET', `/api/manuscripts/${t.MS}/plans`)).plans['02'];
  equal(ch2AfterLeave?.plan, 'First and second', 'leaving Studio Home while first PUT is in flight still saves queued edit');
  await p.close();
});

await t.finish();
