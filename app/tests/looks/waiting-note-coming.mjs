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
  await page.locator('.ns-body').waitFor({ timeout: 8000 }).catch((e) => { throw new Error('wait .ns-body: ' + e.message); });
  await page.evaluate(async () => {
    const { store } = await import('/ui/js/store.js');
    const { invalidateAgents, fetchAgents } = await import('/ui/js/yours.js');
    const { openAsk } = await import('/ui/js/ask.js');
    store.set('agents.yours', ['claude', 'codex']);
    invalidateAgents();
    await fetchAgents({ force: true });
    openAsk({ direct: true });
  });
  await page.locator('.dlg .dl-line:not([disabled])').waitFor({ timeout: 8000 }).catch((e) => { throw new Error('wait .dl-line: ' + e.message); });
  await page.locator('.dlg .dl-line').fill('What does the wick mean in this note?');
  await page.locator('.dlg .dl-line').press('Enter');
  await page.locator('.dlg .dl-foot button', { hasText: 'Stop' }).waitFor({ timeout: 8000 }).catch((e) => { throw new Error('wait Stop: ' + e.message); });
  await page.keyboard.press('Escape');
  await page.locator('.dl-coming .gloss').waitFor({ timeout: 8000 }).catch((e) => { throw new Error('wait .dl-coming: ' + e.message); });
};
