/** Says how the shelf measures itself before and after the hand opens. */
export default async ({ page }) => {
  const see = (when) => page.evaluate((when) => {
    const all = [...document.querySelectorAll('.shelf.stand')], el = all[0], x = [...el.querySelectorAll('.st-book')].slice(0, 6).map((b) => Math.round(b.getBoundingClientRect().left));
    return [when, 'shelves ' + all.length, 'main ' + document.getElementById('main').getBoundingClientRect().right, 'shelf ' + el.clientWidth + 'x' + el.clientHeight, el.dataset.mode + '/' + el.dataset.scrolls, 'live ' + el.classList.contains('live'), 'x ' + x.join(',')].join(' ');
  }, when);
  const said = [await see('at first')];
  await page.evaluate(() => { window.alexandria.direct([{ agent: 'claude', verb: 'library.order', params: { by: 'author' }, reason: 'By author, as you asked.' }]); });
  said.push(await see('ordered')); await page.evaluate(() => document.activeElement?.blur()); await page.keyboard.press('h'); await page.waitForSelector('#hand:not([hidden])', { timeout: 6000 });
  said.push(await see('open')); await page.waitForTimeout(400); said.push(await see('open 400 ms')); await page.waitForTimeout(1600); said.push(await see('open 2 s'));
  throw new Error(said.join(' | '));
};
