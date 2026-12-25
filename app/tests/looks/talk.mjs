export default async ({ page, shot }) => {
  await page.route('**/api/agents', r => r.fulfill({ json: { agents: ['claude', 'codex', 'antigravity'].map(id => ({ id, installed: true, version: '1' })) } }));
  page.setDefaultTimeout(60000);
  await page.reload();
  await page.waitForSelector('.reading-body p');
  await page.waitForTimeout(2500);
  await shot('before');
  await page.keyboard.press('a');
  await page.waitForSelector('.margin > .dlg');
  await page.waitForTimeout(1200);
  await shot('asking');
  await page.evaluate(() => { const d = document.querySelector('.margin > .dlg'); let e = d.parentElement; while (e && !(e.scrollHeight > e.clientHeight + 50 && /auto|scroll/.test(getComputedStyle(e).overflowY))) e = e.parentElement; e?.scrollBy(0, 330); });
  await page.waitForTimeout(1200);
  await shot('further');
};
