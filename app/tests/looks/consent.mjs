export default async ({ page }) => {
  await page.route('**/api/agents', r => r.fulfill({ json: { agents: ['claude', 'codex', 'antigravity'].map(id => ({ id, installed: true, version: '1' })) } }));
  await page.route('**/api/compositions/ask', () => {});
  page.setDefaultTimeout(120000);
  await page.reload();
  await page.evaluate(() => (location.hash = '#graph/pictures'));
  await page.waitForSelector('.pictures[data-ready]');
  await page.waitForFunction(() => document.querySelectorAll('.sh-who button').length === 3);
  await page.evaluate(() => document.activeElement.blur());
  await page.keyboard.press('Home');
  await page.evaluate(() => [...document.querySelectorAll('.sh-blank .choice button')].find(b => b.textContent === 'Cloisonné').click());
  await page.waitForFunction(() => document.querySelector('.sh-under').naturalWidth > 0, null, { timeout: 240000 }).catch(() => {});
  await page.evaluate(() => { const l = document.querySelector('.sh-blank input.sh-title'); l.value = 'a cold morning at the coast'; l.dispatchEvent(new Event('input', { bubbles: true })); });
  await page.evaluate(() => document.querySelector('.sh-who button[data-agent=claude]').click());
  await page.waitForFunction(() => /will be sent/.test(document.querySelector('.sh-who').textContent), null, { timeout: 120000 }).catch(() => {});
  await page.waitForTimeout(1500);
};
