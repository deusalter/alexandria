// Studio switcher, quick cross-project thought, notes-only projects, living-first notes, progressive loadAll, and ax:save error state.
import { openStudio, equal, ok } from './helpers/studio.mjs';

const t = await openStudio();
const { check } = t.runner;

await check('front page renders immediately without waiting on /api/studio/notes', async () => {
  const a = await t.archive({
    title: 'Fast Opening',
    chapters: [
      { n: 1, title: 'Low Water', text: 'Ines measured the ditch at dawn.' },
      { n: 2, title: 'The Tally', text: '' },
    ],
  });
  await a.api('POST', '/api/notes/file', { folder: 'Fast Opening/Characters', title: 'Ines', content: '# Ines\n\nAssessor.' });
  await a.api('PUT', `/api/manuscripts/${t.MS}/belongs`, { folders: ['Fast Opening'], showFirst: false });

  const p = t.watch(await (await t.context()).newPage());
  await p.setViewportSize({ width: 1920, height: 1080 });
  await p.goto(`${a.base}/ui/index.html?theme=mordant&nohint#studio/${t.MS}/home`, { timeout: 45000 });
  await p.waitForSelector('.page.studio-front .sf-sheet');
  ok((await p.locator('.sf-page-now .sf-prose').textContent()).includes('Ines measured the ditch at dawn.'), 'front page shows drafted prose immediately');
  await p.close();
});

await check('project-name switcher, Alt+P from Home, only the page while you write, quick cross-project thought, living-first notes, shared rules mount, notes-only project, and ax:save failure', async () => {
  const a = await t.archive({
    title: 'Volume I · Low Water',
    chapters: [
      { n: 1, title: 'Low Water', text: 'Ines checked the salt tally beside the weir.' },
      { n: 2, title: 'The Press', text: '' },
    ],
  });
  for (const [folder, title, content] of [
    ['The Salt Assize/Characters', 'Ines', '# Ines\n\nDeputy assessor.'],
    ['The Salt Assize/Research', 'Tides', '# Tides\n\nSpring tide tables.'],
    ['The Salt Assize/Archive/superseded-2025', 'Ines', '# Ines\n\nOld superseded draft about Ines.'],
    ['The Salt Assize/Reports', '2025-11-04-audit', '# Audit\n\nDated report.'],
    ['Essays', 'Notebook', '# Notebook\n\nWorking essay notes.'],
    ['Glass Islands/Characters', 'Sera', '# Sera\n\nKeeps the beacon lit across the strait.'],
    ['Glass Islands/Archive', 'Old Sera', '# Old Sera\n\nEarlier beacon sketch.'],
  ]) await a.api('POST', '/api/notes/file', { folder, title, content });

  await a.api('POST', '/api/notes/file', { folder: 'Volume I Notes', title: 'DraftNote', content: 'Volume-only note.' });
  await a.api('PUT', `/api/manuscripts/${t.MS}/belongs`, { folders: ['Volume I Notes', 'The Salt Assize'], showFirst: false });
  const vol2 = (await a.api('POST', '/api/manuscripts', { title: 'Volume II · Spring Tide', kind: 'novel' })).manuscript.id;
  await a.api('PUT', `/api/manuscripts/${vol2}/belongs`, { folders: ['The Salt Assize'], showFirst: false });
  const essayId = (await a.api('POST', '/api/manuscripts', { title: 'The Essay', kind: 'essay' })).manuscript.id;
  await a.api('PUT', `/api/manuscripts/${essayId}/belongs`, { folders: ['Essays'], showFirst: false });
  const soloId = (await a.api('POST', '/api/manuscripts', { title: 'Folderless Solo', kind: 'novel' })).manuscript.id;
  const sd0 = await a.api('GET', `/api/manuscripts/${soloId}/draft`);
  await a.api('PUT', `/api/manuscripts/${soloId}/draft`, { base: {}, orderRev: sd0.orderRev, order: [{ n: 1, title: 'Opening' }], texts: { '01': '' } });
  await a.api('PUT', `/api/manuscripts/${soloId}/plans/1`, { status: 'thought', questions: ['Existing Q1', 'Existing Q2'] });

  const p = t.watch(await (await t.context()).newPage());
  await p.setViewportSize({ width: 1920, height: 1080 });
  const ruleUrls = [];
  p.on('request', (req) => { if (req.url().includes('/api/project-rules')) ruleUrls.push(req.url()); });
  await p.goto(`${a.base}/ui/index.html?theme=mordant&nohint#studio/${t.MS}/home`, { timeout: 45000 });
  await p.evaluate(() => document.fonts.ready);
  await p.waitForSelector('.page.studio-front .sf-sheet');
  const ALT = process.platform === 'darwin' ? 'Control+Meta' : 'Alt';
  // 3. Alt+P opens project switcher menu; Note a thought keeps a thought for The Essay without leaving Volume I
  await p.keyboard.press(`${ALT}+p`);
  await p.waitForSelector('.tb-switcher-menu:not([hidden])');
  const essayItem = p.locator('.tb-switcher-menu .sh-works-item', { has: p.locator('.sh-works-name', { hasText: 'Volume II' }) });
  equal(await essayItem.count(), 1, 'the other piece of this project stands in the menu');
  equal(await p.locator('.tb-switcher-menu .sh-works-new').textContent(), 'New');
  equal(await p.locator('.tb-switcher-menu .sh-works-bring').textContent(), 'Bring in');
  await p.click('.sh-works-thought');
  await p.waitForSelector('.sp-quick-form');
  await p.selectOption('.sp-quick-select', 'folder:essays');
  await p.fill('.sp-quick-input', 'Remember the glass lens metaphor');
  await p.click('.sp-quick-save');
  await p.waitForSelector('.tb-quick-thought', { state: 'hidden' });
  ok(p.url().includes(`#studio/${t.MS}/home`), 'stayed in current project after keeping quick thought');
  const essayNotes = await a.api('GET', '/api/notes/list?folder=Essays');
  ok((essayNotes.notes || []).some((n) => /glass lens/i.test(n.title + ' ' + n.opening)), 'quick thought saved into target project folder');

  // 4. While you write Alt+P is still “Only the page”; the projects have a page of their own. A quick thought survives resize & error on All Projects
  await p.click('.sf-write');
  await p.waitForSelector('.page.writing-page .cm-content');
  await p.keyboard.press(`${ALT}+p`);
  await p.waitForFunction(() => document.body.classList.contains('only-page'));
  await p.keyboard.press(`${ALT}+p`);
  await p.waitForFunction(() => !document.body.classList.contains('only-page'));
  ok(p.url().includes(`#studio/${t.MS}`) && !p.url().includes('/projects'), 'the key leaves you where you write');
  await p.evaluate(() => { location.hash = '#studio/projects'; });
  await p.waitForSelector('.page.studio.studio-projects .sp-list .sp-row');
  await p.locator('.sp-name:has-text("Glass Islands")').waitFor(); // it has notes only, and stands among the projects all the same

  await p.click('.sp-divider-thought');
  await p.waitForSelector('.sp-quick-form');
  await p.selectOption('.sp-quick-select', `work:${soloId}`);
  await p.fill('.sp-quick-input', 'Draft thought across resize');
  await p.setViewportSize({ width: 1280, height: 800 });
  await p.setViewportSize({ width: 1920, height: 1080 });
  equal(await p.locator('.sp-quick-input').inputValue(), 'Draft thought across resize', 'unsaved thought survives viewport resize');
  equal(await p.locator('.sp-quick-select').inputValue(), `work:${soloId}`, 'selected project survives viewport resize');
  // Failing GET /plans on folderless project must NOT erase existing questions and must show error alongside typed text
  await p.route(`**/api/manuscripts/${soloId}/plans`, (r) => r.fulfill({ status: 500, contentType: 'application/json', body: '{"error":"Read failed"}' }));
  await p.click('.sp-quick-save');
  await p.waitForSelector('.sp-quick-err:not([hidden])');
  equal(await p.locator('.sp-quick-input').inputValue(), 'Draft thought across resize', 'typed thought stays visible on error');
  await p.unroute(`**/api/manuscripts/${soloId}/plans`);
  const soloAfterFail = (await a.api('GET', `/api/manuscripts/${soloId}/plans`)).plans['01'];
  equal(soloAfterFail?.questions?.length, 2, 'failed plans read never erases existing questions');
  await p.click('.sp-quick-cancel');

  // 5. Open notes-only Glass Islands -> living folder before Old paper -> Begin a draft creates a bound manuscript
  await p.click('.sp-name:has-text("Glass Islands")');
  await p.waitForSelector('.page.studio-home.is-notes-only .sh-solo-sheet');
  ok(ruleUrls.some((u) => u.includes('folder=Glass+Islands') || u.includes('folder=Glass%20Islands')), 'notes-only project passes { folder } to renderProjectRules');
  const glassFolders = await p.locator('.sh-folder-lines .sh-folder-name').allTextContents();
  equal(glassFolders[0], 'Characters', 'notes-only project puts living Characters first');
  equal(glassFolders.at(-1), 'Old paper', 'notes-only project collapses archive to Old paper');
  await p.click('.sh-continue-btn:has-text("Begin a draft")');
  await p.waitForSelector('.page.writing-page .cm-content');
  const newMsId = new URL(p.url()).hash.split('/')[1];
  const bound = await a.api('GET', `/api/manuscripts/${newMsId}/belongs`);
  ok((bound.folders || []).includes('Glass Islands'), 'Begin a draft on notes-only project binds folder in belongs.json');

  // 6. Closing and reopening Note a thought while a first quick-thought POST is still in flight does not dismiss the second form
  await p.goto(`${a.base}/ui/index.html?theme=mordant&nohint#studio/${t.MS}/home`, { timeout: 45000 });
  await p.waitForSelector('.page.studio-front .sf-sheet');
  let relQuick = null, startQuick = null;
  const waitQuick = new Promise((r) => { startQuick = r; });
  let holdQuick = true;
  await p.route('**/api/notes/file', async (r) => {
    if (r.request().method() === 'POST' && holdQuick) {
      holdQuick = false;
      startQuick?.();
      await new Promise((res) => { relQuick = res; });
    }
    return r.continue();
  });
  await p.keyboard.press(`${ALT}+p`);
  await p.click('.sh-works-item:has-text("Note a thought")');
  await p.selectOption('.sp-quick-select', { label: 'The Essay' });
  await p.fill('.sp-quick-input', 'First delayed thought');
  await p.click('.sp-quick-save');
  await waitQuick;
  await p.click('.sp-quick-cancel');
  await p.keyboard.press(`${ALT}+p`);
  await p.click('.sh-works-item:has-text("Note a thought")');
  await p.fill('.sp-quick-input', 'Second thought in new form');
  relQuick?.(); relQuick = null;
  await p.waitForTimeout(250);
  equal(await p.locator('.sp-quick-input').inputValue(), 'Second thought in new form', 'first completed quick thought never dismisses or clears a newly opened form');
  await p.unroute('**/api/notes/file');
  await p.close();
});

// The switcher on the front page, with as many other books as asked for.
async function withBooks(n, { theme = 'mordant', size = { width: 1280, height: 800 } } = {}) {
  const a = await t.archive({ title: 'Long Tide', chapters: [{ n: 1, title: 'Low Water', text: 'The stake stood clear of the water.' }] });
  for (let i = 1; i < n; i++) {
    const id = (await a.api('POST', '/api/manuscripts', { title: `Book ${i}`, kind: 'novel' })).manuscript.id;
    const d = await a.api('GET', `/api/manuscripts/${id}/draft`);
    await a.api('PUT', `/api/manuscripts/${id}/draft`, { base: {}, orderRev: d.orderRev, order: [{ n: 1, title: 'One' }], texts: { '01': `The last words of book ${i}.` } });
  }
  const p = t.watch(await (await t.context()).newPage());
  await p.setViewportSize(size);
  await p.goto(`${a.base}/ui/index.html?theme=${theme}&light=day&nohint#studio/${t.MS}/home`, { timeout: 45000 });
  await p.waitForSelector('.page.studio-front .sf-switch');
  await p.waitForTimeout(600); // the other projects are asked for after the page is drawn
  await p.click('.sf-switch');
  await p.waitForSelector('.tb-switcher-menu:not([hidden])');
  return p;
}

await check('with one project the menu holds its words and no other text', async () => {
  const p = await withBooks(1);
  const said = (await p.locator('.tb-switcher-menu').innerText()).split('\n').map((x) => x.trim()).filter(Boolean);
  equal(said, ['Note a thought', 'New', 'Bring in'], 'the menu');
  ok(!(await p.locator('.tb-switcher-menu').textContent()).includes('null'), 'no "null"');
  await p.close();
});

await check('with thirty projects the menu ends inside the window, the projects scroll and the words under them stay in reach; arrows and Esc', async () => {
  const p = await withBooks(30);
  await p.waitForFunction(() => document.querySelectorAll('.sh-works-list .sh-works-item').length === 29);
  const box = await p.evaluate(() => {
    const menu = document.querySelector('.tb-switcher-menu'), list = menu.querySelector('.sh-works-list');
    return { bottom: menu.getBoundingClientRect().bottom, scrolls: list.scrollHeight > list.clientHeight + 2,
      reach: ['.sh-works-all', '.sh-works-thought', '.sh-works-new', '.sh-works-bring'].map((s) => { const el = menu.querySelector(s), r = el.getBoundingClientRect(); return document.elementFromPoint(r.left + r.width / 2, r.top + r.height / 2)?.closest(s) === el; }),
      lines: [...menu.querySelectorAll('*')].filter((el) => getComputedStyle(el).borderTopStyle !== 'none' && parseFloat(getComputedStyle(el).borderTopWidth)).length };
  });
  ok(box.bottom <= 800, `ends inside the window: ${box.bottom}`);
  ok(box.scrolls, 'the projects scroll');
  equal(box.reach, [true, true, true, true], 'All projects, Note a thought, New and Bring in can be pressed');
  equal(box.lines, 1, 'one divider');
  const at = () => p.evaluate(() => document.activeElement?.textContent?.trim().slice(0, 30));
  await p.focus('.sf-switch');
  await p.keyboard.press('ArrowDown');
  ok(await p.evaluate(() => Boolean(document.activeElement.closest('.sh-works-list'))), 'arrow down goes into the menu: ' + await p.evaluate(() => [document.activeElement.className, document.querySelector('.tb-switcher-menu').hidden, document.querySelector('.sf-switch').getAttribute('aria-expanded')].join(' | ')));
  await p.keyboard.press('End');
  equal(await at(), 'Bring in');
  await p.keyboard.press('ArrowUp');
  equal(await at(), 'New');
  await p.keyboard.press('Home');
  await p.keyboard.press('ArrowUp');
  equal(await at(), 'Bring in');
  equal(await p.getAttribute('.sf-switch', 'aria-expanded'), 'true');
  await p.keyboard.press('Escape');
  await p.waitForSelector('.tb-switcher-menu', { state: 'hidden' });
  equal(await p.getAttribute('.sf-switch', 'aria-expanded'), 'false');
  ok(await p.evaluate(() => document.activeElement?.classList.contains('sf-switch')), 'Esc gives the keyboard back');
  await p.keyboard.press('ArrowDown');
  await p.waitForSelector('.tb-switcher-menu:not([hidden])');
  ok(await p.evaluate(() => Boolean(document.activeElement.closest('.sh-works-list'))), 'arrow down opens it again, on the first project');
  await p.close();
});

await check('the words of the menu can be read in every theme, day and night', async () => {
  const p = await withBooks(3);
  await p.waitForFunction(() => document.querySelectorAll('.sh-works-list .sh-works-item').length === 2);
  const { checked, bad } = await p.evaluate(async () => {
    const { dress } = await import('/ui/js/loader.js');
    const themes = [...document.querySelectorAll('link[data-lazy^="themes/"], link[href^="themes/"]')]
      .map((l) => /themes\/([\w-]+)\//.exec(l.getAttribute('href') || l.dataset.lazy || '')?.[1]).filter((x, i, a) => x && a.indexOf(x) === i);
    const cv = document.createElement('canvas'); cv.width = cv.height = 1;
    const c = cv.getContext('2d');
    const rgb = (...colours) => { c.clearRect(0, 0, 1, 1); for (const x of colours) { c.fillStyle = x; c.fillRect(0, 0, 1, 1); } return [...c.getImageData(0, 0, 1, 1).data.slice(0, 3)]; };
    const lum = (v) => v.map((x) => { x /= 255; return x <= 0.03928 ? x / 12.92 : ((x + 0.055) / 1.055) ** 2.4; }).reduce((s, x, i) => s + x * [0.2126, 0.7152, 0.0722][i], 0);
    const ratio = (a, b) => { const x = lum(a), y = lum(b); return (Math.max(x, y) + 0.05) / (Math.min(x, y) + 0.05); };
    const bad = [];
    let checked = 0;
    for (const th of themes) {
      await dress(th);
      for (const light of ['day', 'night']) {
        document.documentElement.dataset.theme = th;
        document.documentElement.dataset.light = light;
        await new Promise((r) => setTimeout(r, 250));
        document.activeElement?.blur();
        const ground = getComputedStyle(document.querySelector('.tb-switcher-menu')).backgroundColor;
        for (const sel of ['.sh-works-name', '.sh-works-words', '.sh-works-all', '.sh-works-thought', '.sh-works-new', '.sh-works-bring']) {
          const el = document.querySelector('.tb-switcher-menu ' + sel);
          checked++;
          const cr = ratio(rgb(ground, getComputedStyle(el).color), rgb(ground));
          if (cr < 4.5) bad.push(`${th}/${light} ${sel}: ${cr.toFixed(2)}`);
        }
      }
    }
    return { checked, bad };
  });
  ok(checked >= 132, `all themes, day and night (${checked})`);
  equal(bad.length, 0, `4.5:1: ${bad.join('; ')}`);
  await p.close();
});

await check('keys with a modifier held are not the menu’s, the ring stays inside the list, and a shorter window keeps the menu inside it', async () => {
  const p = await withBooks(30);
  await p.waitForFunction(() => document.querySelectorAll('.sh-works-list .sh-works-item').length === 29);
  await p.focus('.sh-works-list .sh-works-item');
  await p.keyboard.press('ArrowDown');
  await p.keyboard.press('ArrowUp'); // by keyboard, so the ring is drawn
  const first = () => p.evaluate(() => document.activeElement === document.querySelector('.sh-works-list .sh-works-item'));
  ok(await first(), 'on the first project');
  for (const key of ['Control+ArrowDown', 'Control+End', 'Meta+ArrowDown', 'Alt+End']) {
    await p.keyboard.press(key);
    ok(await first(), `${key} does not move in the menu`);
  }
  // A key the menu leaves alone may scroll the list, gently: once that has come to rest, the row is brought back into it.
  await p.evaluate(() => new Promise((done) => {
    const list = document.querySelector('.sh-works-list');
    let was = -1, still = 0;
    const look = () => { still = list.scrollTop === was ? still + 1 : 0; was = list.scrollTop; if (still < 12) return requestAnimationFrame(look); document.activeElement.scrollIntoView({ block: 'nearest', behavior: 'instant' }); done(); };
    look();
  }));
  const ring = await p.evaluate(() => {
    const el = document.activeElement, c = getComputedStyle(el), out = c.outlineStyle === 'none' ? 0 : parseFloat(c.outlineOffset) + parseFloat(c.outlineWidth);
    const r = el.getBoundingClientRect(), list = el.closest('.sh-works-list').getBoundingClientRect();
    return { out, above: r.top - list.top, left: r.left - list.left };
  });
  ok(ring.out <= ring.above + 0.5 && ring.out <= ring.left + 0.5, `the ring is not cut by the list: ${JSON.stringify(ring)}`);
  await p.setViewportSize({ width: 1280, height: 520 });
  await p.waitForFunction(() => document.querySelector('.tb-switcher-menu').getBoundingClientRect().bottom <= 520, null, { timeout: 5000 });
  ok(await p.evaluate(() => { const el = document.querySelector('.sh-works-bring'), r = el.getBoundingClientRect(); return document.elementFromPoint(r.left + 5, r.top + r.height / 2)?.closest('.sh-works-bring') === el; }), 'Bring in is still in reach');
  await p.close();
});

await t.finish();
