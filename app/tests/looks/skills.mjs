import fs from 'node:fs';
import path from 'node:path';
import { prepare as makeBook } from './rules.mjs';

export function prepare(dir) {
  makeBook(dir);
  for (const [name, description] of [
    ['voice', 'Tell speakers apart in dialogue.'], ['arrivals', 'Introduce someone in a scene.'],
    ['cadence', 'Listen for the turn in a sentence.'], ['crossings', 'Follow a journey from bank to bank.'],
    ['cuts', 'Find a place to leave the scene.'], ['letters', 'Read a letter in its own time.'],
    ['names', 'Check names against the parish register.'], ['silence', 'Find what goes unsaid.'],
    ['tides', 'Check the hour of the crossing.'], ['weather', 'Keep the wind in one quarter.'],
  ]) {
    const at = path.join(dir, 'memory/notes/The Estuary/skills', name);
    fs.mkdirSync(at, { recursive: true });
    fs.writeFileSync(path.join(at, 'SKILL.md'), '---\nname: ' + name + '\ndescription: ' + description + '\n---\n\nRead the first exchange aloud.\n');
  }
}
export default async function show({ page }) {
  await page.route('**/api/agents', r => r.fulfill({ json: [{ id: 'codex', installed: true }] }));
  await page.locator('textarea.ns-title').waitFor();
  await page.locator('.tool', { hasText: 'Ask' }).click();
  await page.locator('.dl-line').fill('Read the opening with /');
  await page.locator('.skill-list [role=option]').first().waitFor();
}
