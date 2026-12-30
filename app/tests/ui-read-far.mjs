// The shelf knows what you are reading, and how far you are: from the place the Reader keeps, and from what you say in the details.
import { openReader, equal, ok } from './helpers/reader.mjs';
import { waitInPage, nav } from './ui-harness.mjs';

const t = await openReader(['w-moby-dick', 'w-phaedrus']), check = t.runner.check, BOOK = 'w-moby-dick';
const go = (p, hash) => p.evaluate((h) => { location.hash = h; }, hash), says = (p) => p.evaluate((id) => { const w = ALEXANDRIA.works.find((x) => x.id === id); return [w.status, Math.round(w.progress * 100)]; }, BOOK);
const shelf = async (p) => { await go(p, '#library'); await p.waitForSelector('.page.library .shelf [role=option]'); };
const railShelves = async (p) => {
  if (!(await nav.isLeft(p))) return null;
  await nav.show(p);
  const g = p.locator('#rail-here .rh-group').filter({ has: p.locator('.rh-label', { hasText: /^Shelves$/ }) });
  return (await g.count()) ? g : null;
};
const which = async (p) => {
  const g = await railShelves(p);
  if (g) return (await g.locator('.rh-item').allInnerTexts()).map((x) => x.trim());
  await p.getByRole('button', { name: /^Which books/ }).click();
  const names = await p.locator('.menu-list button').allInnerTexts();
  await p.keyboard.press('Escape');
  return names.map((x) => x.trim());
};
const pickShelf = async (p, name) => {
  const g = await railShelves(p);
  if (g) { await g.locator('.rh-item', { hasText: name }).first().click(); return; }
  await nav.libraryShow(p, name);
};

await check('a book you read in is being read, and the shelf can show those alone; one that you only opened is not', async () => {
  const p = await t.page('#reader/t-phaedrus-1'); await p.waitForFunction(() => AX.store.get('place.w-phaedrus', null)); await shelf(p); ok(!(await which(p)).includes('Being read'), 'nothing is read yet');
  await go(p, '#reader/t-moby-dick-62'); await p.waitForFunction((b) => AX.store.get('place.' + b, null)?.textId === 't-moby-dick-62', BOOK); const far = await p.evaluate((b) => Math.round(AX.store.get('place.' + b).book * 100), BOOK); ok(far > 30 && far < 70, 'at ' + far);
  await shelf(p); equal(await says(p), ['reading', far], 'the book'); ok((await which(p)).includes('Being read'), 'it is offered'); await pickShelf(p, 'Being read');
  await p.waitForFunction(() => document.querySelectorAll('.shelf [role=option]').length === 1); await pickShelf(p, 'All books'); await p.waitForFunction(() => document.querySelectorAll('.shelf [role=option]').length === 2); await p.close();
});
await check('the themes draw it: a ribbon in Legenda, as far as you are in Glossa, the note that sounds in Tacet', async () => {
  const p = await t.page('#library', { ready: '.shelf [role=option]' }), far = (await says(p))[1], wear = async (theme) => { await p.evaluate((x) => AX.userSetTheme(x, { quiet: true }), theme); await p.waitForFunction((x) => document.documentElement.dataset.theme === x && document.querySelector('.shelf [role=option]'), theme); };
  await wear('legenda'); await p.waitForFunction(() => document.querySelectorAll('.lg-ribbon').length === 1 && [...document.querySelectorAll('.lg-far')].some((x) => parseFloat(x.style.width) > 30)); // along the foot of a cover
  await wear('glossa'); await p.waitForFunction((far) => [...document.querySelectorAll('.gl-far')].some((x) => Math.round(parseFloat(x.style.width)) === far), far); await wear('tacet'); await p.waitForFunction(() => document.querySelectorAll('.t-note .now').length === 1); await wear('mordant'); await p.close();
});
await check('what you say in the details stands until you read on, also when the books are read again and after the window was closed', async () => {
  const p = await t.page(`#library/${BOOK}/details?edit=1`, { ready: '.det-fields' }), chosen = () => p.evaluate(() => document.querySelector('.det-row [role=radiogroup][aria-label=Reading] [aria-checked=true]')?.textContent.trim()), choose = async (name) => { await p.getByRole('radio', { name, exact: true }).click(); await waitInPage(p, async () => { const s = await (await fetch('/api/state')).json(); return JSON.stringify(s).includes('said.'); }); };
  equal(await chosen(), 'Reading', 'what it says before'); await choose('Read'); await p.waitForFunction((id) => ALEXANDRIA.works.find((x) => x.id === id).progress === 1, BOOK); equal(await says(p), ['read', 100], 'read');
  await p.evaluate(async () => { await (await import('/ui/js/archive.js')).refresh(); }); equal(await says(p), ['read', 100], 'read again from the disk'); await p.fill('#det-short', 'The Whale'); await p.waitForFunction(() => /Saved/.test(document.querySelector('.det-fields').textContent)); equal([await says(p), await chosen()], [['read', 100], 'Read'], 'another field written');
  await p.reload(); await p.waitForSelector('.det-fields'); equal([await says(p), await chosen()], [['read', 100], 'Read'], 'opened again');
  await go(p, '#reader/t-moby-dick-100'); await p.waitForFunction((b) => AX.store.get('place.' + b, null)?.textId === 't-moby-dick-100', BOOK); await shelf(p); equal((await says(p))[0], 'reading', 'you read on');
  // Said again, and in the Reader you go on and come back to that very page before you see the shelf: you have read on all the same.
  const reads = async (n) => { await go(p, '#reader/t-moby-dick-' + n); await p.waitForFunction(([b, n]) => AX.store.get('place.' + b, null)?.textId === 't-moby-dick-' + n, [BOOK, n]); };
  await go(p, `#library/${BOOK}/details?edit=1`); await p.waitForSelector('.det-fields'); await choose('Read'); await p.waitForFunction((id) => ALEXANDRIA.works.find((x) => x.id === id).progress === 1, BOOK); const at = await p.evaluate((b) => AX.store.get('place.' + b).book, BOOK);
  await reads(110); await reads(100); equal(await p.evaluate((b) => AX.store.get('place.' + b).book, BOOK), at, 'the same page'); await shelf(p); equal((await says(p))[0], 'reading', 'on and back'); await p.close();
});
await check('the shelf shows what you say also when you leave before it is written, and what was before when it cannot be', async () => {
  const p = await t.page(`#library/${BOOK}/details?edit=1`, { ready: '.det-fields' }), was = await says(p); equal(was[0], 'reading', 'before'); let let_go; const held = new Promise((r) => { let_go = r; });
  await p.route('**/api/works/*', async (r) => { if (r.request().method() !== 'PATCH') return r.fallback(); await held; return r.fulfill({ status: 507, json: { error: 'There is no room left on this disk.' } }); });
  await p.getByRole('radio', { name: 'Not begun', exact: true }).click(); await shelf(p); equal(await says(p), ['unread', 0], 'while it is being written');
  let_go(); await p.waitForFunction(([id, at]) => { const w = ALEXANDRIA.works.find((x) => x.id === id); return w.status === 'reading' && Math.round(w.progress * 100) === at; }, [BOOK, was[1]]); equal(await p.evaluate((id) => AX.store.get('said.' + id, null)?.status, BOOK), 'read', 'what you had said before'); await p.evaluate(() => AX.store.settled()); await p.close();
});
await check('a book that something else changes in this window is drawn as it is now', async () => {
  const p = await t.page('#library', { ready: '.shelf [role=option]' }); equal((await says(p))[0], 'reading', 'before');
  equal(await p.evaluate(async (id) => { const { tell } = await import('/ui/js/read.js'), w = ALEXANDRIA.works.find((x) => x.id === id), out = []; AX.store.set('place.' + id, null); AX.store.set('said.' + id, null); for (const has of [{ status: 'read', progress: 1 }, { status: 'abandoned', progress: .3 }, { status: '', progress: 0 }]) { Object.assign(w, has); tell(w); tell(w); out.push([w.status, w.progress]); } return out; }, BOOK), [['read', 1], ['abandoned', .3], ['unread', 0]], 'as it was given');
  equal(await p.evaluate(async (id) => { const { tell, youSay } = await import('/ui/js/read.js'), w = ALEXANDRIA.works.find((x) => x.id === id), is = () => [w.status, w.progress]; Object.assign(w, { status: 'reading', progress: .4 }); tell(w); const was = is(); w.status = 'unread'; const unsay = youSay(w, 'unread'), said = is(); unsay(); w.status = 'reading'; tell(w); return [was, said, is()]; }, BOOK), [['reading', .4], ['unread', 0], ['reading', .4]], 'what you say cannot be written'); await p.close();
});
await t.finish();
