// Look script: Ask opened from the left bar while reading (facing & scrolled, 1 agent installed).
// For look-on-github.mjs, from app/:
//   node scripts/look-on-github.mjs reader/t-moby-dick-1 proof mordant legenda day night 1920 1280 do=tests/looks/ask-from-bar.mjs out=...
export default async ({ page, shot, place }) => {
  await page.route('**/api/agents', (route) =>
    route.fulfill({
      status: 200,
      contentType: 'application/json',
      body: JSON.stringify([
        {
          id: 'claude',
          installed: true,
          signedIn: true,
          version: '2.1.4',
          models: [
            { id: 'haiku', label: 'Haiku' },
            { id: 'sonnet', label: 'Sonnet' },
            { id: 'opus', label: 'Opus' },
          ],
        },
        { id: 'codex', installed: false, signedIn: false, version: null, models: [] },
        { id: 'antigravity', installed: false, signedIn: false, version: null, models: [] },
      ]),
    }),
  );

  await page.waitForSelector('.book .blk');
  await page.evaluate(() => {
    window.AX?.store?.set('agents.yours', ['claude']);
  });
  if (!place.includes('scrolled')) {
    if (!(await page.locator('.book.turned.spread').count())) {
      await page.click('.read-foot button:text-is("Pages")');
      await page.waitForSelector('.book.turned.spread');
    }
  }
  await page.evaluate(() => document.fonts.ready);
  await page.evaluate(async () => {
    const { peekRail } = await import('/ui/js/rail.js');
    peekRail(true, { hold: true });
  });
  await page.waitForSelector('html[data-rail-peek="true"] #ask');
  await page.locator('#ask').click();
  await page.waitForSelector('.dlg .dl-line:focus');
  await page.waitForTimeout(180);
  await shot();
};
