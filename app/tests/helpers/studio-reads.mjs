// What ui-studio-reads and -bare share: a manuscript whose chapters have properties, a callout and links, and what is seen of them on the page.
import fs from 'node:fs';
import path from 'node:path';
import { openStudio } from './studio.mjs';

export const PROPS = '---\ntype: chapter\nstatus: revised\npov: "[[Ilse Varnham]]"\n---\n\n';
export const ONE = `${PROPS}> [!note] Before revising\n> Check [[Flood chronology]] twice.\n\n[[Ilse Varnham|Ilse]] stood at the wall, as in [[People/Tam Reed]] and [the almanac](https://example.org/a).\n\nBroken [[ here and [[]] there.\n`;
export const DRAFT = { title: 'The Salt Road', chapters: [
  { n: 1, title: 'The wall', text: ONE },
  { n: 2, title: '', text: '---\ntype: chapter\n---\n\nאמר [[Ilse Varnham|אילזה]] לאיש בשער.\n' },
  { n: 3, title: 'The ferry', text: `${PROPS}# The ferry\n\nNobody rang for it.\n` },
] };

async function open(t, chapter, draft) {
  const a = await t.archive(draft);
  fs.mkdirSync(path.join(a.dir, 'memory', 'notes'), { recursive: true });
  fs.writeFileSync(path.join(a.dir, 'memory', 'notes', 'Ilse Varnham.md'), 'Keeps the sluice at the north wall.\n');
  const c = await t.context(), p = t.watch(await c.newPage());
  await p.goto(`${a.base}/ui/index.html?theme=mordant&nohint#studio/${t.MS}/0${chapter}`, { timeout: 45000 });
  await p.waitForFunction(() => AX.state.page?.view && document.querySelector('.writing-page .cm-line'));
  await p.evaluate(() => document.fonts.ready);
  return { a, p };
}
// The lines as they stand on the page, without the folded ones.
export const shown = (p) => p.evaluate(() => [...document.querySelectorAll('.writing-page .cm-line:not(.ed-hidden)')].map((l) => l.textContent));
export const line = async (p, has) => (await shown(p)).find((x) => x.includes(has)) ?? '';
export const put = (p, words, off = 0) => p.evaluate(([words, off]) => { const v = AX.state.page.view; v.dispatch({ selection: { anchor: v.state.doc.toString().indexOf(words) + off }, scrollIntoView: true, userEvent: 'select' }); v.focus(); }, [words, off]);
export const head = (p) => p.evaluate(() => AX.state.page.view.state.selection.main.head);
export const doc = (p) => p.evaluate(() => AX.state.page.view.state.doc.toString());
export const settle = (p) => p.evaluate(() => new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r))));

export const LINK = 'Ilse stood at the wall, as in Tam Reed and the almanac.';

/** list(what) gives the checks. Each has an archive and a window of its own: four at a time. */
export async function readsSuite(list) {
  const t = await openStudio(), checks = list({ check: t.runner.check, open: (chapter = 1, draft = DRAFT) => open(t, chapter, draft) });
  await Promise.all([0, 1, 2, 3].map(async () => { while (checks.length) await checks.shift()(); }));
  await t.finish();
}
