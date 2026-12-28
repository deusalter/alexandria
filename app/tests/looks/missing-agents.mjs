// The first visit to Settings with no agents installed.
export default async ({ page }) => {
  const agents = ['claude', 'codex', 'antigravity'].map(id => ({ id, installed: false, connected: false }));
  await page.route('**/api/agents', r => r.fulfill({ json: agents }));
  await page.route('**/api/mcp/external', r => r.fulfill({ json: { agents, available: false, enabled: false } }));
  await page.evaluate(() => { location.hash = '#settings/agents'; });
  await page.getByText('Not installed', { exact: true }).nth(2).waitFor();
}
