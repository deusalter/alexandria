// Books that were read in: how far, by the place the Reader keeps in each.
import fs from 'node:fs';
import path from 'node:path';

const FAR = { 'moby': .46, 'walden': .71, 'frankenstein': .985, 'comedy': .12, 'emerson': .3, 'origin': .06 };
export async function prepare(dir) {
  const file = path.join(dir, 'state.json'), state = fs.existsSync(file) ? JSON.parse(fs.readFileSync(file, 'utf8')) : {};
  for (const id of fs.readdirSync(path.join(dir, 'books'))) {
    const far = Object.entries(FAR).find(([k]) => id.includes(k))?.[1]; if (!far) continue;
    const text = path.join(dir, 'books', id, 'text'), all = fs.readdirSync(text).sort((a, b) => a.localeCompare(b, 'en', { numeric: true })).map((f) => JSON.parse(fs.readFileSync(path.join(text, f), 'utf8'))), t = all[Math.floor(all.length * far)];
    state['place.' + id] = { textId: t.id, block: t.blocks[0].id, at: 0, book: far };
  }
  fs.writeFileSync(file, JSON.stringify(state));
}
export default async ({ page, shot }) => { await page.waitForTimeout(400); await shot('shelf'); };
