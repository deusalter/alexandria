import fs from 'node:fs';
import path from 'node:path';
import { readings } from './reading-year.mjs';

export function prepare(dir) {
  readings(dir, 1);
  const file = path.join(dir, 'reading', 'sessions', '2026-12.jsonl');
  const row = JSON.parse(fs.readFileSync(file, 'utf8'));
  const rows = [18, 19].map(h => {
    const t = Date.UTC(2026, 11, 26, h);
    return JSON.stringify({ ...row, id: 'opened-' + h, start: new Date(t).toISOString(), end: new Date(t + 13000).toISOString(),
      seconds: 13, words: 120, paceWords: 120, paceSeconds: 13, pages: .48, to: 120 });
  });
  fs.writeFileSync(file, rows.join('\n') + '\n');
}

export default async function ({ page, shot }) {
  await page.waitForSelector('.yr-page .nothing, .yr-page .yr-detail');
  await shot('opened-twice');
  await page.getByRole('button', { name: 'Edit', exact: true }).click();
  await page.waitForSelector('.yr-edit');
}
