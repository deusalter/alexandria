import fs from 'node:fs/promises';
import path from 'node:path';
import { runCheck } from '../../server/check/index.mjs';

export async function prepare(dir) {
  const put = async (name, body, hour) => {
    const file = path.join(dir, name);
    await fs.mkdir(path.dirname(file), { recursive: true });
    await fs.writeFile(file, body);
    const when = new Date(2026, 2, 7, hour, 14);
    await fs.utimes(file, when, when);
  };
  await put('state.json', '{}', 10);
  await put('.state.json.99999999.deadbeef0001.tmp', '{"place":"harbour"}', 11);
  await put('memory/notes/.Harbour.md.99999999.deadbeef0002.tmp', 'The bell rang.', 14);
  await put('memory/notes/Low tide.md', 'Three boats.', 15);
  await put('memory/notes/.Low tide.md.99999999.deadbeef0003.tmp', 'Two boats.', 12);
  await runCheck(dir, { retryMs: 0 });
}

export default async ({ page, base, headers }) => {
  await fetch(base + '/api/archive/check', { method: 'POST', headers: { ...headers, 'Content-Type': 'application/json' }, body: '{}' });
  await page.getByRole('button', { name: 'Use this copy' }).waitFor();
};
