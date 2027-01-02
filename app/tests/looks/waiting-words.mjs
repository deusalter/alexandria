// Quiet waiting line in the Reader margin ("Claude Code reads ...") with Stop, no pulsing dot.
export default async ({ page }) => {
  const agents = ['claude', 'codex'].map((id) => ({ id, installed: true, signedIn: true }));
  await page.route('**/api/agents', (r) => r.fulfill({ json: agents }));
  await page.route('**/api/summon', () => new Promise(() => {}));
  await page.locator('.book [data-block]').first().waitFor({ timeout: 8000 });
  await page.evaluate(async () => {
    const { store } = await import('/ui/js/store.js');
    const { invalidateAgents, fetchAgents } = await import('/ui/js/yours.js');
    const { openAsk } = await import('/ui/js/ask.js');
    store.set('agents.yours', ['claude', 'codex']);
    invalidateAgents();
    await fetchAgents({ force: true });
    openAsk({ direct: true });
  });
  await page.locator('.dlg .dl-line:not([disabled])').waitFor({ timeout: 8000 });
  await page.locator('.dlg .dl-line').fill('What does this chapter open with?');
  await page.locator('.dlg .dl-line').press('Enter');
  await page.locator('.dlg .dl-wait').waitFor({ timeout: 8000 });
};
