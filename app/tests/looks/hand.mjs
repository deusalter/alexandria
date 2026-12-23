/** The agents' hand open beside a place, after one change by an agent. */
export default async ({ page, place, headers, base }) => {
  if (place === 'library/details') {
    const id = await page.evaluate(() => (window.CORPUS?.works || window.corpus?.works || [])[0]?.id) || (await (await fetch(base + '/api/corpus.js', { headers })).text()).match(/"works":\[\{"id":"([^"]+)"/)?.[1];
    await page.evaluate((to) => { location.hash = `#library/${to}/details`; }, id);
    await page.waitForSelector('.det-fields', { timeout: 6000 });
  }
  await page.evaluate(() => { window.alexandria.direct([{ agent: 'claude', verb: 'library.order', params: { by: 'author' }, reason: 'By author, as you asked.' }]); });
  await page.evaluate(() => document.activeElement?.blur());
  await page.keyboard.press('h');
  await page.waitForSelector('#hand:not([hidden])', { timeout: 6000 });
  await page.waitForTimeout(700); // the shelf measures itself again
};
