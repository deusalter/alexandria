// The reading page as it is read: ?see=<paragraph> goes there, ?note=<paragraph> opens its first note, ?turn turns pages.
import fs from 'node:fs'; import path from 'node:path'; import { fileURLToPath } from 'node:url';
const here = path.join(path.dirname(fileURLToPath(import.meta.url)), 'extra');
export async function prepare(dir) { if (fs.existsSync(here)) fs.cpSync(here, path.join(dir, 'books'), { recursive: true }); }
export default async ({ page, place }) => {
  await page.waitForSelector('.book .blk', { timeout: 20000 }); await page.evaluate(() => document.fonts.ready); await page.waitForTimeout(600);
  const [, id, query = ''] = /^#?reader\/([^?]+)\??(.*)$/.exec(place) || [], q = new URLSearchParams(query);
  if (q.has('turn')) { await page.evaluate(() => AX.state.page.flow.setType({ turned: true })); await page.waitForTimeout(400); }
  const to = q.get('see') || q.get('note'); if (to) { await page.evaluate(([id, to]) => AX.state.page.flow.go(id, { block: id + ':' + to, at: 0, top: .3 }), [id, to]); await page.waitForTimeout(700); }
  if (q.has('note')) { const b = page.locator(`[data-block="${id}:${q.get('note')}"] :is(.fnref, .fn, sup, [data-fn], .ref)`).first(); await b.click({ timeout: 3000 }).catch((e) => console.log(e.message.split('\n')[0])); await page.waitForTimeout(700); }
  for (let i = 0; i < Number(q.get('on') || 0); i++) { await page.keyboard.press('PageDown'); await page.waitForTimeout(500); }
  for (const k of q.get('keys') || '') { await page.keyboard.press(k); await page.waitForTimeout(500); }
  for (const t of (q.get('via') || '').split(',').filter(Boolean)) for (const l of ['day', 'night']) { await page.evaluate(([a, b]) => { AX.userSetTheme(a); AX.setLight(b); }, [t, l]); await page.waitForTimeout(700); }
  if (q.has('via')) { await page.evaluate(() => { AX.userSetTheme('selvedge'); AX.setLight('day'); }); await page.waitForTimeout(1500); console.log(JSON.stringify(await page.evaluate(() => { const l = document.querySelector('.passage-line')?.getBoundingClientRect(), c = document.querySelector('.page-run'); return { line: l && [l.left, l.top, l.bottom, l.width], scroll: c.scrollTop, sel: getSelection().toString().slice(0, 40) }; }))); }
  await page.mouse.move(2, 2); await page.waitForTimeout(500);
};
