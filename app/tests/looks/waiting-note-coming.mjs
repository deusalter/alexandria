// A running question closed with Escape on a note, staying visible as a compact gloss at the right edge.
import fs from 'node:fs';
import path from 'node:path';

export async function prepare(dir) {
  const notes = path.join(dir, 'memory', 'notes');
  fs.mkdirSync(notes, { recursive: true });
  fs.writeFileSync(
    path.join(notes, 'Lamps.md'),
    'The keeper trimmed the wick before the fog rolled past the mole.\n\nNo lantern answered from the headland, though the tide had turned an hour before dusk.\n',
  );
}

export default async ({ page }) => {
  const agents = ['claude', 'codex'].map((id) => ({ id, installed: true }));
  await page.route('**/api/agents', (r) => r.fulfill({ json: agents }));
  await page.route('**/api/summon', () => new Promise(() => {}));
  await page.evaluate(async () => {
    const { store } = await import('/ui/js/store.js');
    const { invalidateAgents, fetchAgents } = await import('/ui/js/yours.js');
    store.set('agents.yours', ['claude', 'codex']);
    invalidateAgents();
    await fetchAgents({ force: true });
  });
  await page.waitForSelector('.ns-body');
  await page.keyboard.press('Alt+a');
  await page.waitForSelector('.dlg .dl-line:not([disabled])');
  await page.locator('.dlg .dl-line').fill('What does the wick mean in this note?');
  await page.locator('.dlg .dl-line').press('Enter');
  await page.waitForSelector('.dlg .dl-foot button:has-text("Stop")');
  await page.keyboard.press('Escape');
  await page.waitForSelector('.dl-coming .gloss');
};
