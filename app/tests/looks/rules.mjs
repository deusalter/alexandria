import fs from 'node:fs';
import path from 'node:path';
export function prepare(dir) {
  const at = path.join(dir, 'memory/notes/The Estuary');
  fs.mkdirSync(at, { recursive: true });
  fs.writeFileSync(path.join(at, 'Style.md'), 'The tide sets the pace. Short sentences at the ebb, longer ones while the boats come home.\n\n## At sea\n\nCall a boat by its name. Let the fog lift before you say who is aboard.\n');
  fs.writeFileSync(path.join(at, 'Constitution.md'), 'Every chapter starts at a different hour.');
  fs.writeFileSync(path.join(at, 'The ferryman.md'), 'He lives at the mouth of the river.');
}
export default async function show({ page }) {
  await page.locator('.ns-head [aria-label="This note"]').click();
  await page.getByText('Make a folder rule', { exact: true }).click();
  await page.locator('.ns-rule').waitFor();
  await page.locator('.project-rules > button').click();
  await page.getByRole('button', { name: 'Add Constitution as a rule' }).waitFor();
}
