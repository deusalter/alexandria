/** Says how the shelf measures itself before and after the hand opens. */
export default async ({ page }) => {
  const see = () => page.evaluate(() => {
    const all = [...document.querySelectorAll('.shelf.stand')], el = all.at(-1), x = [...el.querySelectorAll('.st-book')].slice(0, 5).map((b) => Math.round(b.getBoundingClientRect().left)), c = getComputedStyle(el), r = el._rows?.();
    return `n${all.length} w${el.clientWidth}-${parseInt(c.paddingLeft)}-${parseInt(c.paddingRight)} p${Math.round(r?.p.width || 0)}/${r?.p.rows[0].books.length} x${x.join(',')} d${window.__drew} e${window.__err}`;
  });
  await page.evaluate(() => { window.__drew = 0; window.__err = ''; addEventListener('error', (e) => { window.__err += e.message; }); addEventListener('unhandledrejection', (e) => { window.__err += e.reason; });
    window.alexandria.direct([{ agent: 'claude', verb: 'library.order', params: { by: 'author' }, reason: 'By author, as you asked.' }]); document.activeElement?.blur(); });
  await page.waitForTimeout(900);
  const said = [await see()];
  await page.evaluate(() => { new MutationObserver(() => { window.__drew++; }).observe([...document.querySelectorAll('.shelf.stand')].at(-1).querySelector('.st-stage'), { childList: true }); });
  await page.keyboard.press('h'); await page.waitForSelector('#hand:not([hidden])', { timeout: 6000 });
  await page.waitForTimeout(700); said.push(await see()); await page.evaluate(() => dispatchEvent(new Event('resize'))); await page.waitForTimeout(700); said.push(await see());
  throw new Error(said.join(' | '));
};
