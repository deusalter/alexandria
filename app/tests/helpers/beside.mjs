// Words of an agent in the left margin of the Reader: notes it proposed, which you took.
import fs from 'node:fs';
import path from 'node:path';

let n = 0;
export function besideThePage(archiveDir, agent, note, ...targets) {
  const dir = path.join(archiveDir, 'proposals');
  fs.mkdirSync(dir, { recursive: true });
  for (const target of targets) fs.appendFileSync(path.join(dir, 'notes.jsonl'), JSON.stringify({ id: 'pn-88' + ++n, status: 'accepted', by: agent, agent, target, note, date: '2026-12-20' }) + '\n');
}
