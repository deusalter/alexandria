// What the suites of the Studio in the running app share (ui-studio, -b and -c). Every check has its own archive.
import { openStudio } from './studio.mjs';
import { patient } from '../ui-harness.mjs';

/** list(what) gives the checks. Four at a time: each opens the whole app. */
export async function studioSuite(list) {
  const t = await openStudio(), { check } = t.runner;
  async function open(a, hash = '', c = null, how = {}) {
    const p = t.watch(await (c || await t.context(how)).newPage()); await p.goto(`${a.base}/ui/index.html?theme=mordant&nohint#studio${hash}`, { timeout: 45000 }); await p.waitForFunction(() => document.querySelector('.writing-page .cm-content, .begin-title, .desk-gone')); await p.evaluate(() => document.fonts.ready); return p;
}
  const here = (p) => p.waitForFunction(() => AX.state.page?.view);
  // What is on the page, chapter by chapter; and where the caret is.
  const words = (p) => p.evaluate(() => AX.state.page.view.state.doc.toString().split(/\uE000[^\uE001]*\uE001/).slice(1));
  const caret = (p) => p.evaluate(() => { const v = AX.state.page.view, h = v.state.selection.main.head; return v.state.sliceDoc(Math.max(0, h - 8), h); });
  const settle = (p) => p.evaluate(() => new Promise((r) => { let n = 6; const next = () => (n-- ? requestAnimationFrame(next) : r()); next(); }));
  // A file can be on its way to another name, or not listed yet, while it is looked at: then it is looked at again.
  const within = async (what, name) => { let why = ''; for (const end = Date.now() + patient(8000); Date.now() < end;) { try { if (await what()) return; why = ''; } catch (e) { why = ' (' + e.message + ')'; } await new Promise((r) => setTimeout(r, 50)); } throw new Error('never: ' + name + why); };
  const put = (p, text) => p.evaluate((text) => { const v = AX.state.page.view, at = v.state.doc.toString().indexOf(text) + text.length; v.dispatch({ selection: { anchor: at }, scrollIntoView: true }); v.focus(); }, text);

  const checks = list({ t, check, open, here, words, caret, settle, within, put });
  await Promise.all([0, 1, 2, 3].map(async () => { while (checks.length) await checks.shift()(); }));
  await t.finish();
}
