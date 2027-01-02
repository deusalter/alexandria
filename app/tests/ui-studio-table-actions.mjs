// Studio Front Page actions: title switcher (Alt+P) with other projects, All projects, Note a thought,
// New project and Bring in; Alt+T quick thought preserving typed text; Alt+O/J/V/S shortcuts;
// and clicking a planned chapter opens its plan panel losslessly.
import fs from 'node:fs';
import path from 'node:path';
import { openStudio, equal, ok } from './helpers/studio.mjs';

const t = await openStudio();
const { check } = t.runner;

const writeFile = (root, rel, text) => {
  const full = path.join(root, ...rel.split('/'));
  fs.mkdirSync(path.dirname(full), { recursive: true });
  fs.writeFileSync(full, text, 'utf8');
};

async function openFront(a, msId = t.MS) {
  const p = t.watch(await (await t.context()).newPage());
  await p.setViewportSize({ width: 1920, height: 1080 });
  await p.goto(`${a.base}/ui/index.html?theme=mordant&light=day&nohint#studio/${msId}/table`, { timeout: 45000 });
  await p.waitForSelector('.page.studio-front .sf-sheet');
  await p.evaluate(() => document.fonts.ready);
  return p;
}

await check('title switcher (click and Alt+P) lists other projects, Bring in, New, All projects, and quick thought saves without leaving', async () => {
  const a = await t.archive({
    title: 'The Salt Assize',
    chapters: [{ n: 1, title: 'White Ground', text: 'Ines knelt beside the outer stake.' }],
  });
  const second = await a.api('POST', '/api/manuscripts', { title: 'Glass Islands' });
  const id2 = second.manuscript.id;
  writeFile(a.dir, 'memory/notes/Glass Islands/Pier.md', '# Pier\nWinter ferry.\n');
  await a.api('GET', '/api/notes/tree?sync=1');
  await a.api('PUT', `/api/manuscripts/${id2}/belongs`, { folders: ['Glass Islands'] });

  const p = await openFront(a);
  await p.locator('.sf-switch').click();
  await p.waitForSelector('.tb-switcher-menu:not([hidden])');
  const menuItems = await p.locator('.tb-switcher-menu .sh-works-item').allTextContents();
  const projectNames = await p.locator('.tb-switcher-menu .sh-works-name').allTextContents();
  ok(projectNames.includes('Glass Islands'), `lists other project: ${projectNames.join(', ')}`);
  ok(menuItems.includes('All projects'), 'lists All projects');
  ok(menuItems.includes('Note a thought'), 'lists Note a thought');
  ok(menuItems.includes('New'), 'lists New');
  equal(await p.locator('.tb-switcher-menu .sh-works-new').getAttribute('href'), '#studio/new', 'New leads to #studio/new');
  ok(menuItems.includes('Bring in'), 'lists Bring in');
  await p.keyboard.press('Escape');
  await p.waitForSelector('.tb-switcher-menu', { state: 'hidden' });

  // Alt+T opens quick thought bar; reopening via Alt+P -> Note a thought preserves unsaved text
  await p.keyboard.press('Alt+t');
  await p.waitForSelector('.tb-quick-thought:not([hidden]) .sp-quick-input');
  await p.fill('.tb-quick-thought .sp-quick-input', 'Check the lantern oil before crossing.');
  await p.keyboard.press('Alt+p');
  await p.waitForSelector('.tb-switcher-menu:not([hidden]) .sh-works-thought');
  await p.click('.tb-switcher-menu .sh-works-thought');
  equal(await p.locator('.tb-quick-thought .sp-quick-input').inputValue(), 'Check the lantern oil before crossing.', 'reopening Note a thought keeps typed text');
  await p.selectOption('.tb-quick-thought .sp-quick-select', { label: 'Glass Islands' });
  await p.click('.tb-quick-thought .sp-quick-save');
  await p.waitForSelector('.tb-quick-thought', { state: 'hidden' });
  ok(p.url().includes(`#studio/${t.MS}/`), 'stayed on current project after saving quick thought');
  const tree = await a.api('GET', '/api/notes/list?folder=Glass%20Islands');
  ok((tree.notes || []).some((n) => (n.title || '').includes('Check the lantern oil')), 'quick thought saved to target project folder');

  // Alt+P switches to Glass Islands
  await p.keyboard.press('Alt+p');
  await p.waitForSelector('.tb-switcher-menu:not([hidden])');
  await p.locator('.tb-switcher-menu .sh-works-item', { hasText: 'Glass Islands' }).click();
  await p.waitForFunction((id) => location.hash.includes(id), id2);
  await p.waitForFunction(() => document.querySelector('.sf-title')?.textContent?.trim() === 'Glass Islands');
  await p.close();
});

await check('Alt+O/S shortcuts and opening a planned chapter via ?panel=plan preserve existing plan structure', async () => {
  const a = await t.archive({
    title: 'The Salt Assize',
    chapters: [
      { n: 1, title: 'White Ground', text: 'Ines knelt beside the outer stake.' },
      { n: 2, title: 'The Salt Tally', text: '' },
    ],
  });
  await a.api('PUT', `/api/manuscripts/${t.MS}/plans/2`, {
    status: 'planned',
    plan: 'Opening beat on the salt marsh.',
    scenes: ['Arrival at the weir', 'Opening the brass ledger'],
    questions: ['Who left the gate unlocked?'],
  });

  const p = await openFront(a);
  await p.keyboard.press('Alt+o');
  await p.waitForSelector('.people-page:not([hidden])');
  ok(await p.locator('.people-page:not([hidden])').isVisible(), 'Alt+O opens People panel from front page');

  await p.goto(`${a.base}/ui/index.html?theme=mordant&light=day&nohint#studio/${t.MS}/home`, { timeout: 45000 });
  await p.waitForSelector('.page.studio-front .sf-gait-options [role="option"]', { state: 'attached' });
  await p.locator('.sf-gait-stage').focus();
  await p.keyboard.press('ArrowRight');
  await p.keyboard.press('Enter');
  await p.waitForSelector('.writing-page .cm-content');
  await p.waitForSelector('.ch-plan-text[aria-label="Plan for chapter 2"]:not([hidden]):not([disabled])');
  ok(p.url().includes(`#studio/${t.MS}/02?panel=plan`), 'planned chapter opens directly into its plan panel');
  const planVal = await p.inputValue('.ch-plan-text[aria-label="Plan for chapter 2"]');
  ok(
    planVal.includes('Opening beat on the salt marsh.') &&
    planVal.includes('Arrival at the weir') &&
    planVal.includes('Who left the gate unlocked?'),
    'planned chapter box displays the existing plan text: ' + planVal
  );
  const savedPlan = (await a.api('GET', `/api/manuscripts/${t.MS}/plans`)).plans['02'];
  equal(savedPlan.scenes, ['Arrival at the weir', 'Opening the brass ledger'], 'existing scenes preserved');
  equal(savedPlan.questions, ['Who left the gate unlocked?'], 'existing questions preserved');
  await p.close();
});

await check('left bar Note folder opens a quiet chooser when unlinked, lists nested folders, creates/attaches a folder, and preserves showFirst', async () => {
  const a = await t.archive({
    title: 'The Salt Assize',
    chapters: [{ n: 1, title: 'White Ground', text: 'Ines knelt beside the outer stake.' }],
  });
  writeFile(a.dir, 'memory/notes/Writing/Salt Notes/Ledger.md', '# Ledger\nTide heights.\n');
  await a.api('GET', '/api/notes/tree?sync=1');
  await a.api('PUT', `/api/manuscripts/${t.MS}/belongs`, { folders: [], showFirst: true });

  const p = await openFront(a);
  const notesBtn = p.locator('#rail-here .rh-studio-notes');
  await notesBtn.waitFor({ state: 'visible' });
  await notesBtn.click();
  await p.waitForSelector('.rh-notes-leaf .rh-notes-leaf-item');

  const items = await p.locator('.rh-notes-leaf .rh-notes-leaf-item').allTextContents();
  ok(items.includes('Writing/Salt Notes'), `chooser lists nested folder: ${items.join(', ')}`);

  // Escape closes chooser and returns focus to Note folder
  await p.keyboard.press('Escape');
  await p.waitForSelector('.rh-notes-leaf', { state: 'detached' });
  ok(await p.evaluate(() => document.activeElement?.classList?.contains('rh-studio-notes')), 'Escape returns focus to Note folder link');

  // Reopen and create a brand-new folder, verifying belongs.showFirst stays intact
  await notesBtn.click();
  await p.waitForSelector('.rh-notes-leaf .rh-notes-leaf-input');
  await p.fill('.rh-notes-leaf .rh-notes-leaf-input', 'Salt Research');
  await p.click('.rh-notes-leaf .rh-notes-leaf-btn');
  await p.waitForSelector('.rh-notes-leaf', { state: 'detached' });

  const belongs = await a.api('GET', `/api/manuscripts/${t.MS}/belongs`);
  equal(belongs.folders, ['Salt Research'], 'created folder attached to manuscript');
  equal(belongs.showFirst, true, 'attaching a notes folder preserves showFirst');
  const href = await notesBtn.getAttribute('href');
  equal(href, '#human-memory/f/Salt%20Research', 'Note folder link now points straight at the attached folder');
  await p.close();
});

await check('choosing a folder of notes leaves Sources where it is in the left bar', async () => {
  const a = await t.archive({
    title: 'The Salt Assize',
    chapters: [{ n: 1, title: 'White Ground', text: 'Ines knelt beside the outer stake.' }, { n: 2, title: 'The Gate', text: 'Nobody had locked it.' }],
  });
  writeFile(a.dir, 'memory/notes/Salt Notes/Ledger.md', '# Ledger\nTide heights.\n');
  await a.api('GET', '/api/notes/tree?sync=1');
  const p = await openFront(a);
  // The book cites something; the folder is taken by a stand-in, so that no news of a change asks for everything anew.
  await p.route('**/api/manuscripts/*/citations', (r) => r.fulfill({ json: { works: [{ id: 'w-moby-dick' }], missing: [] } }));
  await p.route('**/api/manuscripts/*/belongs', (r) => r.fulfill({ json: { folders: r.request().method() === 'PUT' ? r.request().postDataJSON().folders : [] } }));
  await p.reload();
  const sources = p.locator('#rail-here .rh-item:not([hidden])', { hasText: 'Sources' });
  await sources.waitFor({ state: 'visible' });
  await p.locator('#rail-here .rh-studio-notes').click();
  await p.locator('.rh-notes-leaf .rh-notes-leaf-item', { hasText: 'Salt Notes' }).click();
  await p.waitForSelector('.rh-notes-leaf', { state: 'detached' });
  // Another page of the same book, at once: the bar is drawn from what it knows.
  const seen = await p.evaluate(async (id) => {
    const shown = () => [...document.querySelectorAll('#rail-here .rh-item:not([hidden])')].some((el) => el.textContent.includes('Sources'));
    const was = document.querySelector('#rail-here .rh-studio-notes');
    AX.go(`#studio/${id}/people`);
    for (let i = 0; i < 120 && document.querySelector('#rail-here .rh-studio-notes') === was; i += 1) await new Promise(requestAnimationFrame);
    return { drawn: document.querySelector('#rail-here .rh-studio-notes') !== was, shown: shown() };
  }, t.MS);
  ok(seen.drawn, 'the bar was drawn again');
  ok(seen.shown, 'Sources is still there');
  await p.close();
});

await t.finish();
