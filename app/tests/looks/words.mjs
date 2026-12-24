// The words you looked up: forty or so, out of the real books, over three months.
import fs from 'node:fs';
import path from 'node:path';
import { keepWord } from '../../server/words.mjs';

const RARE = 'spleen hypos circumambulate mole reveries pallor truckle ostler dromedary tapestry sexton perdition larboard harpoon cannibal monkey-jacket blubber leviathan scrupulous mortification impertinent felicity supercilious complacency solicitude countenance chagrin querulous hermitage husbandry sublime penury superfluous impute chanticleer apothecary parapet abhorrence benevolent loathsome odious ardent physiognomy syndic daemon phial quadrille gryphon treacle porpoise antipathies languid waistcoat prudence temperance ambition equity fortitude providence tribune legions augury concord'.split(' ');
export async function prepare(dir) {
  const books = path.join(dir, 'books'), found = [];
  for (const id of fs.readdirSync(books)) {
    const at = path.join(books, id, 'text'); if (!fs.existsSync(at)) continue; let mine = 0;
    for (const file of fs.readdirSync(at).filter((f) => f.endsWith('.json')).slice(0, 14)) for (const b of JSON.parse(fs.readFileSync(path.join(at, file), 'utf8')).blocks || []) for (const w of RARE) {
      if (mine >= 7 || b.kind === 'h' || found.some((x) => x.w === w)) continue; const m = new RegExp(`\\b${w}\\b`).exec(b.text || ''); if (m) { found.push({ w, ask: { workId: id, textId: b.id.slice(0, b.id.lastIndexOf(':')), block: b.id, start: m.index, end: m.index + w.length } }); mine++; }
    }
  }
  for (const [i, f] of found.sort((a, b) => (a.ask.start * 7919) % 101 - (b.ask.start * 7919) % 101).entries()) { try { await keepWord(dir, f.ask); } catch (e) { console.log(f.w, e.message); } }
  const file = path.join(dir, 'memory', 'yours', 'words.jsonl'), lines = fs.readFileSync(file, 'utf8').trim().split('\n').map((l) => JSON.parse(l));
  fs.writeFileSync(file, lines.map((l, i) => JSON.stringify({ ...l, date: new Date(Date.UTC(2026, 11, 22, 12) - (lines.length - 1 - i) * 1.7 * 864e5).toISOString() })).join('\n') + '\n');
}
export default async ({ page, shot }) => {
  await page.waitForSelector(".wd-word"); const n = await page.locator(".wd-word").count();
  for (let i = 1; i < Math.min(n, 14); i++) { await page.locator(".wd-word").nth(i).click(); await page.waitForSelector(".wd-means"); if (await page.locator(".wd-means .lw-more").count()) break; await page.locator(".wd-word").nth(i).click(); }
  await page.locator(".wd-means .lw-more").last().click(); await shot("more");
  await page.locator(".wd-foot button").nth(1).click(); await shot("next");
};
