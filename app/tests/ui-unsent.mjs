// Words the archive would not take are sent from wherever you are as soon as it does, and until then every place says so.
import fs from 'node:fs';
import { openStudio, equal, ok } from './helpers/studio.mjs';

const t = await openStudio(), { check } = t.runner, DRAFT = '**/api/manuscripts/*/draft';
async function open(a, c, hash) { const p = t.watch(await c.newPage()); await p.goto(`${a.base}/ui/index.html?theme=mordant&nohint#${hash}`, { timeout: 45000 }); await p.waitForFunction(() => window.AX?.state?.route); return p; }
const studio = (p) => p.waitForFunction(() => AX.state.route.surface === 'studio' && AX.state.page?.view);
const type = async (p, after, text) => { await p.evaluate((x) => { const v = AX.state.page.view; v.dispatch({ selection: { anchor: v.state.doc.toString().indexOf(x) + x.length } }); v.focus(); }, after); await p.keyboard.type(text); };
const refuse = (p, status = 500) => p.route(DRAFT, (r) => r.request().method() === 'PUT' ? r.fulfill({ status, contentType: 'application/json', body: '{"error":"No"}' }) : r.continue());
const leave = async (p) => { await p.evaluate(() => { location.hash = '#library'; }); await p.waitForSelector('.page.library'); };
const says = (p) => p.waitForFunction(() => { const e = document.getElementById('unsent'); return !e.hidden && e.getBoundingClientRect().width > 0 && e.textContent; }).then((x) => x.jsonValue()), quiet = (p) => p.waitForFunction(() => document.getElementById('unsent').hidden);
const nothingLeft = (p) => p.waitForFunction(() => !Object.keys(localStorage).some((k) => k.startsWith('alexandria.unsaved')));
/** What a screen reader is told from now on. */
const listen = (p) => p.evaluate(() => { const say = document.getElementById('say'); window.heard = []; new MutationObserver(() => { if (say.textContent) heard.push(say.textContent); }).observe(say, { childList: true, characterData: true, subtree: true }); });
const hears = (p, words, n = 1) => p.waitForFunction(([words, n]) => heard.filter((x) => x.startsWith(words)).length === n, [words, n]);
const within = async (what, name) => { for (let i = 0; i < 300; i++) { if (what()) return; await new Promise((r) => setTimeout(r, 50)); } throw new Error('never: ' + name); };

const checks = [
  () => check('the Studio left with words the archive would not take: the bar says so, and they arrive while you are elsewhere', async () => {
    const a = await t.archive(), p = await open(a, await t.context(), `studio/${t.MS}/01`); await studio(p); await refuse(p); await type(p, 'Nobody spoke.', ' Not a word.'); await p.waitForFunction(() => /Not saved/.test(document.querySelector('.read-status').textContent)); ok(await p.isHidden('#unsent'), 'said once: the Studio says it itself');
    await listen(p); await leave(p); equal(await says(p), 'Not saved', 'in the bar'); await hears(p, 'Not saved. '); equal(await p.getAttribute('#unsent', 'href'), '#studio/' + t.MS, 'and leads to it'); ok(!a.files()['01'].includes('Not a word'), 'not there yet');
    await p.unroute(DRAFT); await within(() => a.files()['01'].endsWith('Nobody spoke. Not a word.'), 'in the file'); await quiet(p); await nothingLeft(p); await hears(p, 'Saved.'); equal(await p.evaluate(() => heard.map((x) => x.split('.')[0]).join()), 'Library,Not saved,Saved', 'said aloud, each once'); equal(await p.evaluate(() => AX.state.route.surface), 'library', 'you are where you were');
  }),
  () => check('the window closed with them: they are sent when it opens again, in any place, and can still be undone', async () => {
    const a = await t.archive(), c = await t.context(); let p = await open(a, c, `studio/${t.MS}/01`); await studio(p); await refuse(p); await type(p, 'Nobody spoke.', ' Not a word.'); await p.waitForFunction(() => /Not saved/.test(document.querySelector('.read-status').textContent)); await leave(p); await says(p); await p.close();
    p = await open(a, c, 'library'); await within(() => a.files()['01'].endsWith('Not a word.'), 'in the file'); await nothingLeft(p); for (let i = 0; i < 300 && !(await a.api('GET', `/api/manuscripts/${t.MS}/draft`)).undo?.state; i++) await new Promise((r) => setTimeout(r, 50));   // how it was written follows the words, a moment later
    await p.evaluate((id) => { location.hash = `#studio/${id}/01`; }, t.MS); await studio(p); await p.evaluate(() => AX.state.page.view.focus()); await p.keyboard.press('Control+z'); await within(() => a.files()['01'].endsWith('Nobody spoke.'), 'undone');
  }),
  () => check('the chapter was changed elsewhere meanwhile: both are kept, and the bar says so until you have looked', async () => {
    const a = await t.archive(), p = await open(a, await t.context(), `studio/${t.MS}/01`); await studio(p); await refuse(p); await type(p, 'Nobody spoke.', ' Mine.'); await p.waitForFunction(() => /Not saved/.test(document.querySelector('.read-status').textContent)); await leave(p); await says(p); fs.writeFileSync(a.file(1), 'Theirs.'); await p.unroute(DRAFT);
    await within(() => a.files()['01'].endsWith('Mine.'), 'yours is in the file'); const v = (await a.api('GET', `/api/manuscripts/${t.MS}/versions`)).find((x) => x.name === 'Changed elsewhere'); equal((await a.api('GET', `/api/manuscripts/${t.MS}/versions/${v.id}`)).texts['01'].text, 'Theirs.', 'theirs is a version');
    await p.waitForFunction(() => document.getElementById('unsent').textContent === 'Both texts kept'); ok(/^.+: a chapter was changed somewhere else, and both texts are there$/.test(await p.getAttribute('#unsent', 'title')), 'in which draft'); await p.click('#unsent'); await studio(p); await quiet(p); await leave(p); ok(await p.isHidden('#unsent'), 'said once');
  }),
  () => check('words the archive refuses are not sent again and again; another window that has them open is left to it', async () => {
    const a = await t.archive(), c = await t.context(), p = await open(a, c, `studio/${t.MS}/01`); await studio(p); await refuse(p, 413); await type(p, 'Nobody spoke.', ' Too much.'); await p.waitForFunction(() => /Not saved/.test(document.querySelector('.read-status').textContent));
    let sent = 0; const q = t.watch(await c.newPage()); q.on('request', (r) => { if (/\/draft$/.test(r.url())) sent++; }); await q.goto(`${a.base}/ui/index.html?theme=mordant&nohint#library`); await q.waitForSelector('.page.library'); await q.waitForTimeout(2500); equal(sent, 0, 'the other window sends nothing'); await q.close();
    await leave(p); await says(p); let tries = 0; p.on('request', (r) => { if (/\/draft$/.test(r.url()) && r.method() === 'PUT') tries++; }); await p.waitForTimeout(3500); equal(tries, 0, 'not again'); equal(await says(p), 'Not saved', 'and it still says so');
  }),
  () => check('while the archive goes on refusing, each attempt sends the words once, and what was changed elsewhere becomes one version', async () => {
    const a = await t.archive(), p = await open(a, await t.context(), `studio/${t.MS}/01`); await studio(p); await refuse(p); await type(p, 'Nobody spoke.', ' Mine.'); await p.waitForFunction(() => /Not saved/.test(document.querySelector('.read-status').textContent)); await listen(p); await leave(p); await says(p); await hears(p, 'Not saved. '); fs.writeFileSync(a.file(1), 'Theirs.');
    const asked = []; p.on('request', (r) => { if (/\/draft$/.test(r.url())) asked.push(r.method()); }); for (let i = 1; i <= 3; i++) { await p.evaluate(() => dispatchEvent(new Event('online'))); await within(() => asked.filter((x) => x === 'PUT').length >= i, 'attempt ' + i); await p.waitForTimeout(300); }
    equal(await p.evaluate(() => heard.filter((x) => x.startsWith('Not saved')).length), 1, 'said once, not at every attempt');
    // An attempt asks, then sends. The first may have asked before we listened.
    ok(!/PUT,PUT/.test(asked), 'one PUT each time: ' + asked); equal((await a.api('GET', `/api/manuscripts/${t.MS}/versions`)).filter((x) => x.name === 'Changed elsewhere').length, 1, 'one version');
    await p.unroute(DRAFT); await p.evaluate(() => dispatchEvent(new Event('online'))); await within(() => a.files()['01'].endsWith('Mine.'), 'and yours arrives'); await p.waitForFunction(() => document.getElementById('unsent').textContent === 'Both texts kept'); await hears(p, 'Both texts kept. ');
  }),
];
const lane = async () => { for (let c; (c = checks.shift());) await c(); };
await Promise.all([lane(), lane(), lane()]); await t.finish();
