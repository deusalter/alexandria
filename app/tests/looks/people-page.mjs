// The people of a book, each a line through its chapters:  studio/ms-many/09?panel=people all night 1920x1080 do=tests/looks/people-page.mjs
import fs from 'node:fs';
import path from 'node:path';
import { prepare as book } from './letters.mjs';
const SAID = [
  'Captain Reyes came down to the quay before it was light. “You are late,” said Ines Duarte. Reyes had brought the lantern.\n\nMrs. Hale kept the inn. She never liked Reyes, and Reyes never asked why.',
  'Ines Duarte went to the inn. Mrs. Hale gave her bread. “Will he sail?” asked Ines. Nobody in Porto Vale could say. Tomas Weir said nothing, and when Mrs. Hale called, it was Tomas Weir who came.',
  'They sailed on a Tuesday. Aboard the Marigold there was salt and nothing else. “Captain Reyes,” said Ines, “wake up.” She set the lantern down. Ines Duarte would not wait. Then Reyes moved.',
  'In Porto Vale the bells rang. Mrs. Hale stood in the door with Tomas Weir. The Marigold came in without a light. Ines put the lantern on the table. “Where is he?” said Mrs. Hale.',
];
export async function prepare(dir) {
  await book(dir);
  const at = path.join(dir, 'manuscripts', 'ms-many'), { chapters } = JSON.parse(fs.readFileSync(path.join(at, 'manuscript.json'), 'utf8'));
  chapters.slice(0, 9).forEach((c, i) => { if (c.file && fs.existsSync(path.join(at, c.file))) fs.appendFileSync(path.join(at, c.file), '\n\n' + SAID[i % 4] + (i % 3 ? '\n\n' + SAID[(i + 2) % 4] : '') + '\n'); });
}
export default async function ({ page }) { await page.waitForSelector('.pl-name', { timeout: 15000 }); await page.evaluate(() => document.fonts.ready); await page.waitForTimeout(900); }
