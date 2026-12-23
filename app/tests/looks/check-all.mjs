// Pictures only: one of each kind of damage.
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { closeArchiveIndex } from '../../server/archive.mjs';
import { runCheck } from '../../server/check/index.mjs';
import { runScheduledBackupIfDue, updateBackupSettings } from '../../server/export/backup.mjs';
import { todayIso } from '../../server/fs-atomic.mjs';
import { captureArchiveSnapshot } from '../../server/history/engine.mjs';
const DAY = 864e5;
export async function prepare(dir) {
  const put = async (rel, body) => { const f = path.join(dir, rel); await fs.mkdir(path.dirname(f), { recursive: true }); await fs.writeFile(f, body); };
  const day = (ago) => captureArchiveSnapshot(dir, { auto: true, now: Date.now() - ago * DAY, day: todayIso(new Date(Date.now() - ago * DAY)) });
  const books = (await fs.readdir(path.join(dir, 'books'))).sort();
  await put('manuscripts/ms-door/manuscript.json', JSON.stringify({ id: 'ms-door', title: 'The Door', chapters: [{ n: 1, file: '01-one.md', title: 'The Threshold' }, { n: 2, file: '02-two.md', title: 'The Hinge' }, { n: 3, file: '03-three.md', title: 'The Key' }] }));
  await put('manuscripts/ms-door/01-one.md', 'The door stood open. Nobody had touched it.\n');
  await put('manuscripts/ms-door/03-three.md', 'The key was in the garden.\n');
  await put('memory/notes/Harbour.md', '# Harbour\n\nThe boats were still in.\n');
  await put(`notes/${books[2]}.jsonl`, [1, 2, 3].map((n) => `{"id":"a-00${n}","workId":"${books[2]}","note":"mark ${n}"}\n`).join(''));
  await day(9);
  const folder = await fs.mkdtemp(path.join(os.tmpdir(), 'look-backups-'));
  await updateBackupSettings(dir, { enabled: true, folder });
  const at = new Date(Date.now() - 6 * DAY);
  const made = await runScheduledBackupIfDue(dir, { now: at });
  await fs.utimes(made.backup.path, at, at);
  await put('manuscripts/ms-door/02-two.md', 'The hinge had been oiled that very morning, and it did not make a sound when the wind took it.\n');
  await put('memory/notes/Harbour.md', '# Harbour\n\nThe boats were already out.\n');
  await day(3);
  await put('memory/notes/Harbour.md', '# Harbour\n\nThe boats came back at noon.\n');
  await day(2);
  await runCheck(dir, { retryMs: 0, synced: false });
  for (const e of await fs.readdir(path.join(dir, 'history/objects'), { recursive: true, withFileTypes: true })) {
    const f = path.join(e.parentPath, e.name);
    if (e.isFile() && /hinge had been|already out/.test(await fs.readFile(f, 'latin1'))) await fs.writeFile(f, 'x');
  }
  await fs.rm(path.join(dir, 'manuscripts/ms-door/02-two.md'));
  await fs.rm(path.join(dir, 'books', books[1]), { recursive: true });
  await fs.rm(path.join(dir, 'books', books[3], 'source.epub'), { force: true });
  await put(`notes/${books[2]}.jsonl`, `{"id":"a-001","workId":"${books[2]}","note":"mark 1"}\n`);
  await put('manuscripts/ms-door/03-three.md', Buffer.from('The key was in the caf\xe9 garden.\n', 'latin1'));
  await closeArchiveIndex(dir);
}
export default async ({ page, base, headers }) => {
  await fetch(`${base}/api/archive/check`, { method: 'POST', headers: { ...headers, 'Content-Type': 'application/json' }, body: '{"full":true}' });
  await page.reload();
  await page.waitForSelector('.set-wrong .set-line');
};
