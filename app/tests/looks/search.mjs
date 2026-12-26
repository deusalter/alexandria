// Search with something in it. For look-on-github.mjs, from app/:  library mordant day 1280x800 do=tests/looks/search.mjs
// A picture for each thing you may look for: words in books and in what you wrote, a slip of the finger, nothing.
import fs from 'node:fs';
import path from 'node:path';
import { prepare as week } from './week.mjs';

export async function prepare(dir) {
  await week(dir);
  const line = (id, kind, title, parentId, more = '') => fs.writeFileSync(path.join(dir, 'scholar/projects/proj-light/notes', id + '.md'), `---\nid: ${id}\nprojectId: proj-light\nkind: ${kind}\ntitle: ${title}\nstatus: ${more ? 'proposed' : 'open'}\nparentId: ${parentId}\n${more}---\n`);
  line('rn-1', 'claim', 'The boy lit it, whenever the keepers were at sea.', 'rn-2612060358260732'); line('rn-2', 'claim', 'Nobody did: the lamp was out from December to March.', 'rn-2612060358260732', 'proposedBy: claude\n');
  line('rn-3', 'evidence', 'His name is in the oil book on nine Sundays.', 'rn-1');
}

const LOOK = (process.env.LOOK_FOR || 'who lit,oil book,marsh,until 1890,noon').split(',');
export default async ({ page, shot }) => {
  for (const words of LOOK) {
    if (!(await page.locator('#finder').isVisible())) await page.keyboard.press('Control+k');
    await page.locator('#finder input').fill(words); await page.waitForTimeout(1500); await shot('search-' + (words.replace(/\W+/g, '-') || 'empty'));
  }
};
