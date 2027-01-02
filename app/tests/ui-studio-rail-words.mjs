// Under the chapters the Studio's bar says a few words and no more. Sources and Questions only where the book has some.
import { equal, openStudio, ok } from './helpers/studio.mjs';

const t = await openStudio();
const { check } = t.runner;
const words = (p) => p.evaluate(() => [...document.querySelectorAll('#rail-here .rh-tools-grid .rh-item')].filter((x) => x.getClientRects().length).map((x) => x.textContent.trim()));
const BOOK = (text) => ({ title: 'Long Tide', parts: [], chapters: [{ n: 1, title: 'Low Water', text }] });

async function open(a, hash) {
  const p = t.watch(await (await t.context({ viewport: { width: 1280, height: 800 } })).newPage());
  await p.goto(`${a.base}/ui/index.html?nav=left&theme=proof&light=night&nohint#studio/${t.MS}/${hash}`, { timeout: 45000 });
  await p.waitForSelector(hash === 'home' ? '.page.studio-front' : '.writing-page .cm-content');
  if (await p.evaluate(() => document.documentElement.dataset.railFolded === 'true')) await p.click('#rail-edge');
  await p.waitForSelector('#rail-here.is-studio .rh-tools-grid .rh-item');
  return p;
}

await check('a book with no sources and no questions has Letters, People, Notes, History and Export, and no headings', async () => {
  const a = await t.archive(BOOK('The tide came in.'));
  const p = await open(a, 'home');
  await p.waitForTimeout(1200); // what is asked of the server has come by now: nothing more may appear
  equal(await words(p), ['Letters', 'People', 'Notes', 'History', 'Export'], 'the words');
  equal(await p.evaluate(() => [...document.querySelectorAll('#rail-here .rh-label, #rail-here .rh-proj-list')].length), 0, 'no headings, no other projects');
  await p.locator('#rail-here .rh-tools-grid .rh-item', { hasText: 'History' }).click();
  await p.waitForSelector('.desk-panel.history:not([hidden])');
});

await check('Sources stands there when the book cites one, Questions when the book has a question, Notes leads to its folder', async () => {
  const a = await t.archive(BOOK('The tide came in [@hull1900].'));
  const project = (await a.api('POST', '/api/scholar/projects', { title: 'Long Tide', manuscriptId: t.MS })).project;
  await a.api('POST', `/api/scholar/projects/${project.id}/notes`, { type: 'question', title: 'Who rang the bell?' });
  await a.api('POST', '/api/notes/folder', { path: 'Tide Notes' });
  await a.api('PUT', `/api/manuscripts/${t.MS}/belongs`, { folders: ['Tide Notes'] });
  const p = await open(a, 'home');
  await p.waitForFunction(() => document.querySelectorAll('#rail-here .rh-tools-grid .rh-item:not([hidden])').length === 7, null, { timeout: 8000 });
  equal(await words(p), ['Letters', 'People', 'Notes', 'History', 'Export', 'Sources', 'Questions'], 'the words');
  await p.waitForSelector('#rail-here .rh-studio-notes[href="#human-memory/f/Tide%20Notes"]');
  await p.click('#rail-here .rh-studio-notes');
  await p.waitForFunction(() => location.hash === '#human-memory/f/Tide%20Notes');
  ok(true);
});

await t.finish();
